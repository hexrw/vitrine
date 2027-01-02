//! The app's notifications at work: at each look at the server what is new is sent (notices.rs) and
//! the server told that this app does it, so that the session daemon does not; a press answers or
//! opens a page; and the main window's page may read how the system stands to them and have it ask
//! the person (docs/desktop.md, "Notifications").
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::ipc::CapabilityBuilder;
use tauri::{AppHandle, Manager, WebviewWindow};

#[cfg(target_os = "linux")]
use crate::notices_linux::Desktop as System;
#[cfg(target_os = "macos")]
use crate::notices_mac::Center as System;

use crate::notices::{self, Does, Lease, Notice, Notices, Permission, Press, Pressed, Sender};
use crate::service::{self, Word};
use crate::waiting::Seen;
use crate::{is_main_page, open_page, rules, Desk, MAIN};

/// How long the app waits, as it quits, for the server to hear that it is gone. What the
/// server does not hear it finds out within 75 seconds.
const PARTING: Duration = Duration::from_millis(500);

#[derive(Default)]
pub struct State {
    /// The system's side, from the app's start on.
    sender: OnceLock<Box<dyn Sender>>,
    notices: Mutex<Notices>,
    lease: Mutex<Lease>,
    /// Whether the system's question is up, and when a page last had it asked.
    asking: AtomicBool,
    asked: Mutex<Option<Instant>>,
    /// The last notice shown, for a test's `press`.
    #[cfg(debug_assertions)]
    pub last: Mutex<Option<String>>,
}

impl State {
    fn sender(&self) -> &dyn Sender {
        self.sender.get().map_or(&Nobody, |sender| sender.as_ref())
    }
}

/// Where nothing can notify.
struct Nobody;

impl Sender for Nobody {
    fn permission(&self) -> Permission {
        Permission::None
    }
    fn by_hand(&self) -> bool {
        false
    }
    fn ask(&self) -> Permission {
        Permission::None
    }
    fn show(&self, _notice: &Notice) {}
    fn withdraw(&self, _key: &str) {}
    fn clear(&self) {}
}

/// Under test nothing reaches the system: each notice is a line, and `press` on standard input is
/// the person's hand. It has not asked the person until the page has it asked.
struct Told {
    app: AppHandle,
    allowed: AtomicBool,
}

impl Told {
    fn say(&self, line: std::fmt::Arguments) {
        self.app.state::<Desk>().say(line);
    }
}

impl Sender for Told {
    fn permission(&self) -> Permission {
        match self.allowed.load(Ordering::SeqCst) {
            true => Permission::Allowed,
            false => Permission::NotAsked,
        }
    }

    /// As the system this runs on has it.
    fn by_hand(&self) -> bool {
        cfg!(target_os = "macos")
    }

    fn ask(&self) -> Permission {
        self.allowed.store(true, Ordering::SeqCst);
        self.say(format_args!("notices allowed"));
        self.permission()
    }

    fn show(&self, notice: &Notice) {
        #[cfg(debug_assertions)]
        {
            let desk = self.app.state::<Desk>();
            *desk.notifying.last.lock().unwrap() = Some(notice.key.clone());
        }
        let line = serde_json::to_string(notice).unwrap_or_default();
        self.say(format_args!("notice {line}"));
    }

    fn withdraw(&self, key: &str) {
        self.say(format_args!("notice gone {key}"));
    }

    fn clear(&self) {
        self.say(format_args!("notices cleared"));
    }
}

/// Finds the system's side, and takes back what an earlier run left there: whether it is still asked
/// nobody knew. Lets the main window's page call the two commands, on this install's origin.
pub fn start(app: &AppHandle) -> tauri::Result<()> {
    let desk = app.state::<Desk>();
    let sender: Box<dyn Sender> = if desk.test {
        Box::new(Told {
            app: app.clone(),
            allowed: AtomicBool::new(false),
        })
    } else {
        let hand = app.clone();
        let pressed: Pressed = Box::new(move |key, press, text| pressed(&hand, key, press, text));
        match System::new(pressed) {
            Some(system) => Box::new(system),
            None => Box::new(Nobody),
        }
    };
    sender.clear();
    desk.notifying.notices.lock().unwrap().by_hand = sender.by_hand();
    let _ = desk.notifying.sender.set(sender);
    app.add_capability(
        CapabilityBuilder::new("notices")
            .local(false)
            .remote(rules::install_origin(&desk.address))
            .window(MAIN)
            .permission("allow-notices-state")
            .permission("allow-ask-notices"),
    )
}

/// Milliseconds of the clock, as the server counts them.
fn clock() -> f64 {
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    now.unwrap_or_default().as_millis() as f64
}

/// After each look at the server: tells it whether the app notifies, then shows what is new and
/// takes back what is over.
pub fn step(app: &AppHandle, seen: &Seen) {
    let desk = app.state::<Desk>();
    let state = &desk.notifying;
    let now = clock();
    let notifies = notices::wanted(seen, state.sender().permission());
    let due = {
        let mut lease = state.lease.lock().unwrap();
        if *seen == Seen::Down {
            lease.forget();
        }
        lease.due(notifies, now)
    };
    if let Some(notifies) = due {
        if service::tell(
            &desk.address,
            desk.data.as_deref(),
            Word::Notifies(notifies),
            service::LIMIT,
        ) {
            let news = state.lease.lock().unwrap().told(notifies, now);
            if news {
                desk.say(format_args!("notifies {notifies}"));
            }
        }
    }
    let holds = notifies && state.lease.lock().unwrap().holds(now);
    // Before the lock below: the window library answers on the main thread.
    let here = in_front(app);
    let look = state
        .notices
        .lock()
        .unwrap()
        .look(seen, holds, here.as_deref(), now);
    for key in &look.withdraw {
        state.sender().withdraw(key);
    }
    for mut notice in look.show {
        notice.file = picture(app, &notice);
        state.sender().show(&notice);
    }
}

/// The notice's picture as a file, which is how the system takes one. One file for each group, so
/// that they do not pile up; None when there is none: the notice is then shown without.
fn picture(app: &AppHandle, notice: &Notice) -> Option<PathBuf> {
    let desk = app.state::<Desk>();
    let png = service::picture(&desk.address, notice.picture.as_deref()?)?;
    let group = notice.group.as_deref().unwrap_or_default();
    let plain = |c: char| if c.is_ascii_alphanumeric() { c } else { '-' };
    let name: String = group.chars().map(plain).take(80).collect();
    let cache = match desk.test {
        true => std::env::temp_dir().join(format!("vitrine-notices-{}", std::process::id())),
        false => app.path().app_cache_dir().ok()?,
    };
    let file = own_folder(&cache)?.join(format!("{name}.png"));
    std::fs::write(&file, png).ok()?;
    Some(file)
}

/// The folder for those files, which no other account of this computer writes in.
fn own_folder(cache: &Path) -> Option<PathBuf> {
    let folder = cache.join("notices");
    let mut made = std::fs::DirBuilder::new();
    made.recursive(true).mode(0o700).create(&folder).ok()?;
    std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o700)).ok()?;
    Some(folder)
}

/// The path of the page the person looks at in the main window; None when another program, or the
/// panel, has the keyboard.
fn in_front(app: &AppHandle) -> Option<String> {
    let window = app.get_webview_window(MAIN)?;
    if !window.is_focused().ok()? || !is_main_page(&window) {
        return None;
    }
    Some(window.url().ok()?.path().into())
}

/// A press on a notice. It comes from the system, on a thread of its own or on the main one, which
/// an answer must not hold up.
pub fn pressed(app: &AppHandle, key: String, press: Press, text: Option<String>) {
    let app = app.clone();
    std::thread::spawn(move || {
        let desk = app.state::<Desk>();
        let does = desk.notifying.notices.lock().unwrap().press(&key, press);
        desk.say(format_args!("notice {press:?} does {does:?}"));
        let page = match &does {
            Does::Nothing => return,
            Does::Page(page) => Some(page),
            Does::Answer {
                request,
                allow,
                whole,
                page,
            } => {
                let word = Word::Answers {
                    request,
                    allow: *allow,
                    whole,
                };
                let taken =
                    service::tell(&desk.address, desk.data.as_deref(), word, service::LIMIT);
                desk.say(format_args!("answer taken {taken}"));
                desk.look_now();
                // Something else is asked now, or nothing: the page shows what.
                (!taken).then_some(page)
            }
            Does::Act {
                id,
                action,
                shows,
                page,
            } => {
                let word = Word::Presses {
                    id,
                    action,
                    text: text.as_deref(),
                    shows: shows.as_deref(),
                };
                let taken =
                    service::tell(&desk.address, desk.data.as_deref(), word, service::LIMIT);
                desk.say(format_args!("answer taken {taken}"));
                desk.look_now();
                (!taken).then_some(page)
            }
        };
        if let Some(url) = page.and_then(|page| rules::page(&desk.address, page)) {
            open_page(&app, url);
        }
    });
}

/// The app quits: its notices go, and the session daemon speaks again.
pub fn stop(app: &AppHandle) {
    let desk = app.state::<Desk>();
    let state = &desk.notifying;
    state.sender().clear();
    service::tell(&desk.address, desk.data.as_deref(), Word::Leaves, PARTING);
}

/// How the system stands to the app's notifications, for the main window's page (Settings, Desktop
/// app); None for any other.
#[tauri::command(async)]
pub fn notices_state(window: WebviewWindow) -> Option<&'static str> {
    // The capability says the same; this holds without it.
    is_main_page(&window).then(|| {
        let desk = window.state::<Desk>();
        desk.notifying.sender().permission().word()
    })
}

/// Settings' **Turn on**: has the system ask the person whether Vitrine may notify, and answers how
/// things stand then. It takes nothing from the page, and does nothing for one the person is not in,
/// while the question is up, or twice within a second (rules::may_act).
#[tauri::command(async)]
pub fn ask_notices(window: WebviewWindow) -> Option<&'static str> {
    if !is_main_page(&window) {
        return None;
    }
    let desk = window.state::<Desk>();
    let state = &desk.notifying;
    let focused = window.is_focused().unwrap_or(false);
    let last = state.asked.lock().unwrap().map(|at| at.elapsed());
    if !rules::may_act(focused, last) || state.asking.swap(true, Ordering::SeqCst) {
        return Some(state.sender().permission().word());
    }
    *state.asked.lock().unwrap() = Some(Instant::now());
    let now = state.sender().ask();
    state.asking.store(false, Ordering::SeqCst);
    // The server hears at once that the app notifies from now on.
    desk.look_now();
    Some(now.word())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pictures_are_in_a_folder_of_this_account_alone() {
        let cache = std::env::temp_dir().join(format!("vitrine-pictures-{}", std::process::id()));
        let folder = own_folder(&cache).unwrap();
        // One that was there already, open to others, is closed again.
        std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(own_folder(&cache), Some(folder.clone()));
        let mode = std::fs::metadata(&folder).unwrap().permissions().mode();
        std::fs::remove_dir_all(&cache).unwrap();
        assert!(folder.starts_with(&cache));
        assert_eq!(mode & 0o777, 0o700);
    }
}

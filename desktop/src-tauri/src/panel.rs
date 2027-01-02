//! The app's two small windows (rules::Small), without a title bar and over the others: the "needs
//! you" panel shows the server's page `/panel`, and quick capture its page `/capture`, a box for a
//! prompt. One shows when the person asks for it (rules::By) and at no other time, and hides on its
//! shortcut, on Escape and when another window gets the keyboard.
use std::sync::Mutex;
use std::time::Instant;

use tauri::ipc::CapabilityBuilder;
use tauri::{AppHandle, LogicalPosition, Manager, WebviewUrl, WebviewWindowBuilder};

#[cfg(target_os = "macos")]
use crate::front::Program;
use crate::rules::{self, Area, By, Screen, Small, Turn, Why};
use crate::waiting::Seen;
use crate::{downloads, opens, show, start_script, take_keyboard, user_agent, waiting, Desk};

/// How a small window is.
#[derive(Clone, Copy)]
struct Now {
    /// Whether it is on the screen, and since when that is so.
    shown: bool,
    since: Instant,
    /// Why it hid; None while it shows, and before it ever did.
    hidden_by: Option<Why>,
}

pub struct State {
    now: Mutex<Now>,
    /// The program that had the keyboard as the window showed.
    #[cfg(target_os = "macos")]
    came_from: Mutex<Option<Program>>,
}

impl State {
    pub fn new() -> Self {
        State {
            now: Mutex::new(Now {
                shown: false,
                since: Instant::now(),
                hidden_by: None,
            }),
            #[cfg(target_os = "macos")]
            came_from: Mutex::new(None),
        }
    }

    fn get(&self) -> Now {
        *self.now.lock().unwrap()
    }

    /// Shown, or hidden for this reason. Says whether this changed anything.
    fn set(&self, hidden_by: Option<Why>) -> bool {
        let shown = hidden_by.is_none();
        let mut now = self.now.lock().unwrap();
        let changed = now.shown != shown;
        if changed {
            *now = Now {
                shown,
                since: Instant::now(),
                hidden_by,
            };
        }
        changed
    }
}

/// Lets each small window's page call the command that hides that window, the one a page of the
/// server may call there: on this install's origin, and nothing else.
pub fn allow_hiding(app: &AppHandle) -> tauri::Result<()> {
    let origin = rules::install_origin(&app.state::<Desk>().address);
    for small in Small::ALL {
        app.add_capability(
            CapabilityBuilder::new(small.label())
                .local(false)
                .remote(origin.clone())
                .window(small.label())
                .permission(format!("allow-{}", small.hides().replace('_', "-"))),
        )?;
    }
    Ok(())
}

/// Makes the window, hidden, with its page loading, once the server answers; one there stays. The
/// panel is there before it is asked for; the capture window is a web view's memory more, and is made
/// the first time somebody wants it.
pub fn make(app: &AppHandle, small: Small) -> tauri::Result<()> {
    if app.get_webview_window(small.label()).is_some() {
        return Ok(());
    }
    let desk = app.state::<Desk>();
    let page = small.page(&desk.address);
    let loads = app.clone();
    WebviewWindowBuilder::new(app, small.label(), WebviewUrl::External(page))
        .title(small.title())
        .inner_size(small.size().0, small.size().1)
        .visible(false)
        // Hidden, it takes no keyboard on Linux either way; made without, it would not get it the
        // first time it shows.
        .focused(cfg!(target_os = "linux"))
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .disable_drag_drop_handler()
        .user_agent(&user_agent(app))
        .initialization_script(start_script(app, Some(small))?)
        .on_navigation(move |url| {
            let desk = loads.state::<Desk>();
            let may = rules::small_may_load(small, url, &desk.address);
            if !may {
                desk.say(format_args!("{} refused {url}", small.label()));
            }
            may
        })
        .on_new_window(opens(app))
        .on_download(downloads)
        .on_page_load(move |window, load| {
            if load.event() == tauri::webview::PageLoadEvent::Finished {
                let desk = window.state::<Desk>();
                desk.say(format_args!("{} loaded {}", small.label(), load.url()));
            }
        })
        .build()?;
    Ok(())
}

/// Whether the window can show now: the server answers, and has its page.
fn is_up(app: &AppHandle, small: Small) -> bool {
    let seen = app.state::<Desk>().seen.lock().unwrap().clone();
    match small {
        Small::Panel => seen != Seen::Down && app.get_webview_window(small.label()).is_some(),
        Small::Capture => waiting::captures(&seen),
    }
}

/// Someone asks for a small window.
pub fn ask(app: &AppHandle, small: Small, by: By) {
    let desk = app.state::<Desk>();
    let Now {
        shown,
        since,
        hidden_by,
    } = desk.small(small).get();
    if cfg!(target_os = "linux") && rules::hidden_by_these_keys(by, hidden_by, since.elapsed()) {
        return desk.say(format_args!(
            "the shortcut's keys hid the {}",
            small.label()
        ));
    }
    match rules::turn(by, shown, since.elapsed(), is_up(app, small)) {
        Turn::Show { reload } => reveal(app, small, by, reload),
        Turn::Hide => conceal(app, small, Why::Shortcut),
        Turn::Window => show(app),
        Turn::Nothing => desk.say(format_args!(
            "no {} by {by:?}: the server is down",
            small.label()
        )),
    }
}

fn reveal(app: &AppHandle, small: Small, by: By, reload: bool) {
    let desk = app.state::<Desk>();
    let there = app.get_webview_window(small.label()).is_some();
    if let Err(error) = make(app, small) {
        desk.say(format_args!("no {} could be made: {error}", small.label()));
    }
    let Some(window) = app.get_webview_window(small.label()) else {
        return;
    };
    // One made just now loads its page as it is.
    let reload = reload && there;
    if desk.small(small).set(None) {
        // Before the window takes the keyboard.
        #[cfg(target_os = "macos")]
        {
            *desk.small(small).came_from.lock().unwrap() = Program::in_front();
        }
        if let Some((x, y)) = spot(app, small) {
            let _ = window.set_position(LogicalPosition::new(x, y));
        }
        if reload {
            // Its own address again, whatever became of the page while nobody looked.
            let _ = window.navigate(small.page(&desk.address));
        }
    }
    // A Mac's app that hid itself (conceal) shows none of its windows before this.
    #[cfg(target_os = "macos")]
    let _ = app.show();
    let _ = window.show();
    take_keyboard(&window);
    let url = window.url().map(String::from).unwrap_or_default();
    desk.say(format_args!(
        "{} shown by {by:?}, reload {reload}, at {url}",
        small.label()
    ));
}

/// Hides a small window, and gives the keyboard back to the program the person came from.
pub fn conceal(app: &AppHandle, small: Small, why: Why) {
    let desk = app.state::<Desk>();
    if !desk.small(small).set(Some(why)) {
        return;
    }
    if let Some(window) = app.get_webview_window(small.label()) {
        let _ = window.hide();
    }
    desk.say(format_args!("{} hidden by {why:?}", small.label()));
    #[cfg(target_os = "macos")]
    {
        let came_from = desk.small(small).came_from.lock().unwrap().take();
        let came_from = came_from.filter(Program::runs);
        let back = rules::gives_back(why, crate::main_on_screen(app), came_from.is_some());
        desk.say(format_args!("keyboard {back:?}"));
        match (back, came_from) {
            (rules::Back::HideApp, _) => {
                let _ = app.hide();
            }
            (rules::Back::Program, Some(program)) => program.activate(app),
            _ => {}
        }
    }
}

/// Where a small window goes now (rules::place). The window library measures the pointer by the first
/// screen's scale and each screen by its own; in points they agree.
fn spot(app: &AppHandle, small: Small) -> Option<(f64, f64)> {
    let screens: Vec<Screen> = app
        .available_monitors()
        .ok()?
        .iter()
        .map(|monitor| {
            let scale = monitor.scale_factor();
            let area = |x: i32, y: i32, width: u32, height: u32| Area {
                x: f64::from(x) / scale,
                y: f64::from(y) / scale,
                width: f64::from(width) / scale,
                height: f64::from(height) / scale,
            };
            let (at, size, free) = (monitor.position(), monitor.size(), monitor.work_area());
            Screen {
                whole: area(at.x, at.y, size.width, size.height),
                free: area(
                    free.position.x,
                    free.position.y,
                    free.size.width,
                    free.size.height,
                ),
            }
        })
        .collect();
    let first = app.primary_monitor().ok().flatten();
    let scale = first.map_or(1.0, |monitor| monitor.scale_factor());
    let pointer = app.cursor_position().ok();
    let pointer = pointer.map(|at| (at.x / scale, at.y / scale));
    rules::place(pointer, &screens, small.size())
}

/// What the panel's page calls on Escape (start.js): hides the panel, and can do nothing else.
#[tauri::command]
pub fn hide_panel(app: AppHandle) {
    conceal(&app, Small::Panel, Why::Escape);
}

/// The same for the capture window's page, which calls it once a prompt is sent too.
#[tauri::command]
pub fn hide_capture(app: AppHandle) {
    conceal(&app, Small::Capture, Why::Escape);
}

/// A small window's part of what happens to a window.
pub fn on_window_event(small: Small, window: &tauri::Window, event: &tauri::WindowEvent) {
    match event {
        tauri::WindowEvent::Focused(false) => conceal(window.app_handle(), small, Why::Focus),
        tauri::WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            conceal(window.app_handle(), small, Why::Closed);
        }
        _ => {}
    }
}

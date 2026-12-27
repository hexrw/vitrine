//! The "needs you" panel: a small window without a title bar, over the others, that shows the
//! server's page `/panel`. It shows when the person asks for it (rules::By) and at no other time,
//! and hides on the shortcut, on Escape and when another window gets the keyboard.
use std::sync::Mutex;
use std::time::Instant;

use tauri::ipc::CapabilityBuilder;
use tauri::{AppHandle, LogicalPosition, Manager, WebviewUrl, WebviewWindowBuilder};

#[cfg(target_os = "macos")]
use crate::front::Program;
use crate::rules::{self, Area, By, Screen, Turn, Why, PANEL_SIZE};
use crate::waiting::Seen;
use crate::{downloads, opens, show, start_script, take_keyboard, Desk, PANEL};

/// How the panel is.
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
    /// The program that had the keyboard as the panel showed.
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

/// Lets the panel's page call `hide_panel`, the one command a page of the server may call in this
/// window: on this install's origin, and nothing else.
pub fn allow_hiding(app: &AppHandle) -> tauri::Result<()> {
    app.add_capability(
        CapabilityBuilder::new("panel")
            .local(false)
            .remote(rules::install_origin(&app.state::<Desk>().address))
            .window(PANEL)
            .permission("allow-hide-panel"),
    )
}

/// Makes the window, hidden, with its page loading, once the server answers; one there stays.
pub fn make(app: &AppHandle) -> tauri::Result<()> {
    if app.get_webview_window(PANEL).is_some() {
        return Ok(());
    }
    let desk = app.state::<Desk>();
    let page = rules::panel_page(&desk.address);
    let loads = app.clone();
    WebviewWindowBuilder::new(app, PANEL, WebviewUrl::External(page))
        .title("Needs you")
        .inner_size(PANEL_SIZE.0, PANEL_SIZE.1)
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
        .initialization_script(start_script(app, true)?)
        .on_navigation(move |url| {
            let desk = loads.state::<Desk>();
            let may = rules::panel_may_load(url, &desk.address);
            if !may {
                desk.say(format_args!("panel refused {url}"));
            }
            may
        })
        .on_new_window(opens(app))
        .on_download(downloads)
        .on_page_load(|window, load| {
            if load.event() == tauri::webview::PageLoadEvent::Finished {
                let desk = window.state::<Desk>();
                desk.say(format_args!("panel loaded {}", load.url()));
            }
        })
        .build()?;
    Ok(())
}

/// Someone asks for the panel.
pub fn ask(app: &AppHandle, by: By) {
    let desk = app.state::<Desk>();
    let Now {
        shown,
        since,
        hidden_by,
    } = desk.panel.get();
    if cfg!(target_os = "linux") && rules::hidden_by_these_keys(by, hidden_by, since.elapsed()) {
        return desk.say(format_args!("the shortcut's keys hid the panel"));
    }
    let up = *desk.seen.lock().unwrap() != Seen::Down && app.get_webview_window(PANEL).is_some();
    match rules::turn(by, shown, since.elapsed(), up) {
        Turn::Show { reload } => reveal(app, by, reload),
        Turn::Hide => conceal(app, Why::Shortcut),
        Turn::Window => show(app),
        Turn::Nothing => desk.say(format_args!("no panel by {by:?}: the server is down")),
    }
}

fn reveal(app: &AppHandle, by: By, reload: bool) {
    let desk = app.state::<Desk>();
    let Some(window) = app.get_webview_window(PANEL) else {
        return;
    };
    if desk.panel.set(None) {
        // Before the panel takes the keyboard.
        #[cfg(target_os = "macos")]
        {
            *desk.panel.came_from.lock().unwrap() = Program::in_front();
        }
        if let Some((x, y)) = spot(app) {
            let _ = window.set_position(LogicalPosition::new(x, y));
        }
        if reload {
            // Its own address again, whatever became of the page while nobody looked.
            let _ = window.navigate(rules::panel_page(&desk.address));
        }
    }
    // A Mac's app that hid itself (conceal) shows none of its windows before this.
    #[cfg(target_os = "macos")]
    let _ = app.show();
    let _ = window.show();
    take_keyboard(&window);
    let url = window.url().map(String::from).unwrap_or_default();
    desk.say(format_args!(
        "panel shown by {by:?}, reload {reload}, at {url}"
    ));
}

/// Hides the panel, and gives the keyboard back to the program the person came from.
pub fn conceal(app: &AppHandle, why: Why) {
    let desk = app.state::<Desk>();
    if !desk.panel.set(Some(why)) {
        return;
    }
    if let Some(window) = app.get_webview_window(PANEL) {
        let _ = window.hide();
    }
    desk.say(format_args!("panel hidden by {why:?}"));
    #[cfg(target_os = "macos")]
    {
        let came_from = desk.panel.came_from.lock().unwrap().take();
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

/// Where the panel goes now (rules::place). The window library measures the pointer by the first
/// screen's scale and each screen by its own; in points they agree.
fn spot(app: &AppHandle) -> Option<(f64, f64)> {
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
    rules::place(pointer, &screens, PANEL_SIZE)
}

/// What the panel's page calls on Escape (start.js): hides the panel, and can do nothing else.
#[tauri::command]
pub fn hide_panel(app: AppHandle) {
    conceal(&app, Why::Escape);
}

/// The panel's part of what happens to a window.
pub fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    match event {
        tauri::WindowEvent::Focused(false) => conceal(window.app_handle(), Why::Focus),
        tauri::WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            conceal(window.app_handle(), Why::Closed);
        }
        _ => {}
    }
}

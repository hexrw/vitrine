//! The menu bar item, a tray icon on Linux: asks the server every few seconds what waits, shows the
//! number beside the icon and the rest in the menu (waiting.rs), and hands each look on to the
//! notifications (notifying.rs). Everything is in the menu, as Linux reports no click on the icon.
use std::sync::mpsc::Receiver;

use tauri::image::Image;
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder};
use tauri::tray::TrayIconBuilder;
use tauri::{include_image, AppHandle, Manager, Wry};

use crate::rules::{self, By, Small};
use crate::system::{self, work};
use crate::waiting::{self, Act, Row, Seen};
use crate::{login, notifying, open_page, panel, service, show, take_shortcut, Desk};

const TRAY: &str = "tray";

/// Black on nothing, which a Mac draws in the menu bar's own colour; elsewhere the app's icon.
#[cfg(target_os = "macos")]
const ICON: Image<'_> = include_image!("./icons/tray.png");
#[cfg(not(target_os = "macos"))]
const ICON: Image<'_> = include_image!("./icons/32x32.png");

/// Puts the item in the menu bar, and in it what the first look gave.
pub fn make(app: &AppHandle) -> tauri::Result<()> {
    let item = TrayIconBuilder::with_id(TRAY);
    #[cfg(target_os = "macos")]
    let item = item.icon_templated(ICON);
    #[cfg(not(target_os = "macos"))]
    let item = item.icon(ICON);
    item.tooltip("Vitrine")
        // On Linux an item without a menu does not show.
        .menu(&menu(app, &[])?)
        .build(app)?;
    tell(app);
    Ok(())
}

fn menu(app: &AppHandle, rows: &[Row]) -> tauri::Result<Menu<Wry>> {
    let mut menu = MenuBuilder::new(app);
    for (at, row) in rows.iter().enumerate() {
        menu = match row {
            Row::Split => menu.separator(),
            Row::Line { text, act, keys } => {
                let id = act
                    .as_ref()
                    .map_or_else(|| format!("tray:said {at}"), Act::id);
                let mut text = waiting::for_menu(text);
                // A Linux desktop draws the menu itself and is told of no keys, so they are words.
                let in_words = cfg!(target_os = "linux");
                if let Some(keys) = keys.as_deref().filter(|_| in_words) {
                    text = format!("{text} ({})", rules::shortcut_words(keys));
                }
                let mut item = MenuItemBuilder::with_id(id, text).enabled(act.is_some());
                if let Some(keys) = keys.as_deref().filter(|_| !in_words) {
                    item = item.accelerator(keys);
                }
                menu.item(&item.build(app)?)
            }
        };
    }
    menu.build()
}

/// Looks at the server now, and then again and again for as long as the app runs. A word on `nudge`
/// makes the next look come at once.
pub fn watch(app: &AppHandle, nudge: Receiver<()>) {
    let app = app.clone();
    std::thread::spawn(move || {
        let desk = app.state::<Desk>();
        loop {
            let wait = waiting::next_look(&desk.seen.lock().unwrap());
            // The sender lives as long as the app, so only the time runs out.
            let _ = nudge.recv_timeout(wait);
            while nudge.try_recv().is_ok() {}
            let seen = service::seen(service::status(&desk.address, desk.data.as_deref()));
            if seen != Seen::Down {
                if let Err(error) = panel::make(&app, Small::Panel) {
                    desk.say(format_args!("the panel could not be made: {error}"));
                }
            }
            for small in Small::ALL {
                take_shortcut(&app, small, waiting::shortcut(&seen, small));
            }
            *desk.seen.lock().unwrap() = seen.clone();
            system::menu::step(&app, &seen);
            tell(&app);
            notifying::step(&app, &seen);
            login::step(&app, &seen);
            work::step(&app, &seen);
        }
    });
}

/// Shows what the last look gave: the number, and the menu when a row of it changed.
pub fn tell(app: &AppHandle) {
    let desk = app.state::<Desk>();
    let seen = desk.seen.lock().unwrap().clone();
    let rows = waiting::rows(
        &seen,
        &desk.keys(Small::Panel),
        &desk.keys(Small::Capture),
        &desk.system.listed.lock().unwrap().actions,
    );
    let count = waiting::count(&seen);
    if std::mem::replace(&mut *desk.count.lock().unwrap(), count) != count {
        if let Some(tray) = app.tray_by_id(TRAY) {
            let _ = tray.set_title(count.map(|count| count.to_string()));
        }
        #[cfg(target_os = "macos")]
        if let Some(window) = app.get_webview_window(crate::MAIN) {
            let _ = window.set_badge_count(count.and_then(|count| i64::try_from(count).ok()));
        }
    }
    let before = std::mem::replace(&mut *desk.rows.lock().unwrap(), rows.clone());
    if before == rows {
        return;
    }
    if let Some(tray) = app.tray_by_id(TRAY) {
        match menu(app, &rows) {
            Ok(menu) => {
                let _ = tray.set_menu(Some(menu));
            }
            Err(error) => desk.say(format_args!("the menu could not be made: {error}")),
        }
    }
    if desk.test {
        desk.say(format_args!("menu {}", waiting::told(&seen, &rows)));
    }
}

/// What a click on a row does.
pub fn act(app: &AppHandle, act: Act) {
    app.state::<Desk>()
        .say(format_args!("menu does {}", act.id()));
    match act {
        Act::Page(path) => {
            if let Some(url) = rules::page(&app.state::<Desk>().address, &path) {
                open_page(app, url);
            }
        }
        Act::Panel => panel::ask(app, Small::Panel, By::Menu),
        Act::Capture => panel::ask(app, Small::Capture, By::Menu),
        Act::Run(id) => system::menu::run(app, id),
        Act::Open => show(app),
        Act::Quit => app.exit(0),
    }
}

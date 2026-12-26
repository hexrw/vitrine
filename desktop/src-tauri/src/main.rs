//! Vitrine's desktop app: one window onto the server that already runs on this computer. The page in
//! it is the server's own, as a browser shows it, and can ask the app nothing. The app starts no
//! server or daemon of its own and stops none (docs/desktop.md).
mod rules;
mod service;

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_window_state::StateFlags;

use rules::{NewWindow, Shown, Switches};
use service::Account;

/// The app's one window; capabilities/local.json names it too.
const MAIN: &str = "main";

struct Desk {
    address: Url,
    shown: Mutex<Shown>,
    /// Which wait for the server is the current one; an older one ends.
    wait: AtomicU64,
    /// A debug build under test (rules::switches).
    test: bool,
}

impl Desk {
    fn shown(&self) -> Shown {
        *self.shown.lock().unwrap()
    }

    /// One line about what the app did, only under test.
    fn say(&self, line: std::fmt::Arguments) {
        if self.test {
            println!("vitrine-desktop: {line}");
        }
    }
}

fn main() {
    for name in rules::REMOTE_CONTROL {
        std::env::remove_var(name);
    }
    let var = |name: &str| std::env::var_os(name).map(|value| value.to_string_lossy().into_owned());
    let switches = rules::switches(cfg!(debug_assertions), var);
    if !switches.test && rules::started_by_session(var) {
        eprintln!("{}", rules::FROM_A_SESSION);
        std::process::exit(1);
    }

    let mut context = tauri::generate_context!();
    if cfg!(debug_assertions) {
        // Its own lock and settings folder, so it never meets the installed app.
        context.config_mut().identifier.push_str(".debug");
    }
    let app = tauri::Builder::default()
        // First, so that a second launch ends here: it shows the first one's window. What it was
        // given is not looked at.
        .plugin(tauri_plugin_single_instance::init(
            |app, _arguments, _folder| {
                app.state::<Desk>().say(format_args!("second launch"));
                show(app);
            },
        ))
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::all() - StateFlags::VISIBLE - StateFlags::DECORATIONS)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![start_service, retry])
        .on_window_event(|window, event| {
            #[cfg(target_os = "macos")]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                hide(window);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (window, event);
        })
        .setup(move |app| Ok(set_up(app.handle(), switches)?))
        .build(context)
        .expect("the app could not start");
    app.run(|app, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            show(app);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app, event);
    });
}

fn set_up(app: &AppHandle, switches: Switches) -> tauri::Result<()> {
    let address = switches.address.unwrap_or_else(|| {
        let install = app
            .path()
            .app_config_dir()
            .map(|folder| folder.join("install.json"));
        let text = install
            .ok()
            .and_then(|file| std::fs::read_to_string(file).ok());
        rules::install_address(text.as_deref())
    });
    let answer = service::status(&address);
    let shown = if answer.is_some() {
        Shown::Server
    } else {
        Shown::Own
    };
    let desk = Desk {
        address,
        shown: Mutex::new(shown),
        wait: AtomicU64::new(0),
        test: switches.test,
    };
    desk.say(format_args!("address {}", desk.address));
    desk.say(format_args!("status {answer:?}"));
    app.manage(desk);
    #[cfg(target_os = "macos")]
    menu(app)?;
    open_window(app, shown)?;
    if shown == Shown::Own {
        wait_for_server(app);
    }
    Ok(())
}

/// start.js with what it needs to know: the app's version, as JSON, and the platform.
fn start_script(version: &str) -> String {
    include_str!("start.js")
        .replace("VERSION", version)
        .replace(
            "ON_MAC",
            if cfg!(target_os = "macos") {
                "true"
            } else {
                "false"
            },
        )
}

fn open_window(app: &AppHandle, shown: Shown) -> tauri::Result<()> {
    let page = match shown {
        Shown::Server => WebviewUrl::External(app.state::<Desk>().address.clone()),
        Shown::Own => WebviewUrl::App("index.html".into()),
    };
    let version = serde_json::to_string(&app.package_info().version.to_string())?;
    let (loads, opens) = (app.clone(), app.clone());
    WebviewWindowBuilder::new(app, MAIN, page)
        .title("Vitrine")
        .inner_size(1280.0, 860.0)
        .min_inner_size(420.0, 480.0)
        // Tauri's own handler would keep a dropped file from the page.
        .disable_drag_drop_handler()
        .initialization_script(start_script(&version))
        .on_navigation(move |url| {
            let desk = loads.state::<Desk>();
            let may = rules::may_load(url, &desk.address, desk.shown());
            if !may {
                desk.say(format_args!("refused {url}"));
            }
            may
        })
        .on_new_window(move |url, _features| {
            let desk = opens.state::<Desk>();
            match rules::new_window(&url, &desk.address) {
                NewWindow::Here => {
                    // Once the web view is done asking.
                    let app = opens.clone();
                    tauri::async_runtime::spawn(async move { go(&app, url) });
                }
                NewWindow::Outside if desk.test => desk.say(format_args!("outside {url}")),
                NewWindow::Outside => {
                    let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
                }
                NewWindow::Refuse => desk.say(format_args!("refused a window for {url}")),
            }
            NewWindowResponse::Deny
        })
        .on_download(|webview, event| {
            let DownloadEvent::Requested { url, destination } = event else {
                return true;
            };
            let Ok(folder) = webview.path().download_dir() else {
                return false;
            };
            *destination = rules::download_path(&folder, destination, |path| path.exists());
            let desk = webview.state::<Desk>();
            desk.say(format_args!("download {url} to {}", destination.display()));
            !desk.test
        })
        .on_document_title_changed(|window, title| {
            let title = if title.is_empty() {
                "Vitrine".into()
            } else {
                title
            };
            window.state::<Desk>().say(format_args!("title {title}"));
            let _ = window.set_title(&title);
        })
        .on_page_load(|window, load| {
            if load.event() == PageLoadEvent::Finished {
                let title = window.title().unwrap_or_default();
                window
                    .state::<Desk>()
                    .say(format_args!("loaded {} \"{title}\"", load.url()));
            }
        })
        .build()?;
    Ok(())
}

fn go(app: &AppHandle, url: Url) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.navigate(url);
    }
}

/// Puts one of the two pages in the window.
fn load(app: &AppHandle, shown: Shown) {
    let desk = app.state::<Desk>();
    *desk.shown.lock().unwrap() = shown;
    go(
        app,
        if shown == Shown::Own {
            rules::own_page()
        } else {
            desk.address.clone()
        },
    );
}

/// Brings the window to the front, from wherever it is.
fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Hides the window; one that fills a screen of its own leaves it first, or the screen stays black.
#[cfg(target_os = "macos")]
fn hide(window: &tauri::Window) {
    if !window.is_fullscreen().unwrap_or(false) {
        let _ = window.hide();
        return;
    }
    let _ = window.set_fullscreen(false);
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(1));
        let _ = window.hide();
    });
}

/// Looks for the server again and again while the app's own page is up, and opens it when it answers.
fn wait_for_server(app: &AppHandle) {
    let mine = app.state::<Desk>().wait.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    std::thread::spawn(move || {
        let desk = app.state::<Desk>();
        for nth in 0.. {
            std::thread::sleep(service::retry_after(nth));
            if desk.wait.load(Ordering::SeqCst) != mine || desk.shown() != Shown::Own {
                return;
            }
            if service::status(&desk.address).is_some() {
                return load(&app, Shown::Server);
            }
        }
    });
}

/// What the app's own page shows.
#[derive(Debug, serde::Serialize)]
struct Found {
    address: String,
    /// Whether the server is a service here, so that Start Vitrine has something to start.
    installed: bool,
}

/// Looks for the server now, and opens it when it answers.
#[tauri::command(async)]
fn retry(app: AppHandle) -> Found {
    let desk = app.state::<Desk>();
    if service::status(&desk.address).is_some() {
        load(&app, Shown::Server);
    }
    let found = Found {
        address: desk.address.as_str().trim_end_matches('/').into(),
        installed: Account::mine().installed(),
    };
    desk.say(format_args!("the own page asked: {found:?}"));
    found
}

/// Start Vitrine: asks the service manager to start what is down, then looks for the server.
#[tauri::command(async)]
fn start_service(app: AppHandle) -> Result<(), String> {
    if app.state::<Desk>().test {
        return Err("Not under test: this would start the real services.".into());
    }
    Account::mine().start()?;
    wait_for_server(&app);
    Ok(())
}

/// The page again, or the app's own page when the server is gone.
#[cfg(target_os = "macos")]
fn reload(app: &AppHandle) {
    let desk = app.state::<Desk>();
    match (service::status(&desk.address).is_some(), desk.shown()) {
        (true, Shown::Server) => {
            if let Some(window) = app.get_webview_window(MAIN) {
                let _ = window.reload();
            }
        }
        (true, Shown::Own) => load(app, Shown::Server),
        (false, _) => {
            load(app, Shown::Own);
            wait_for_server(app);
        }
    }
}

/// The menu bar: what a Mac app has, with Reload, Back and Forward for a window without a toolbar.
/// Copy and Paste need their entries here for their keys to work in the page.
#[cfg(target_os = "macos")]
fn menu(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
    let item = |id: &str, text: &str, keys: &str| {
        MenuItemBuilder::with_id(id, text)
            .accelerator(keys)
            .build(app)
    };
    let vitrine = SubmenuBuilder::new(app, "Vitrine")
        .about(None)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("reload", "Reload", "Cmd+R")?)
        .separator()
        .item(&item("back", "Back", "Cmd+[")?)
        .item(&item("forward", "Forward", "Cmd+]")?)
        .separator()
        .fullscreen()
        .build()?;
    let window = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .close_window()
        .build()?;
    app.set_menu(
        MenuBuilder::new(app)
            .items(&[&vitrine, &edit, &view, &window])
            .build()?,
    )?;
    app.on_menu_event(|app, event| match event.id().as_ref() {
        "reload" => {
            // It may wait two seconds for the server, which the menu must not.
            let app = app.clone();
            std::thread::spawn(move || reload(&app));
        }
        way @ ("back" | "forward") => {
            if let Some(window) = app.get_webview_window(MAIN) {
                let _ = window.eval(format!("history.{way}()"));
            }
        }
        _ => {}
    });
    Ok(())
}

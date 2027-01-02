//! Vitrine's desktop app: a window onto the server that already runs on this computer, an item in the
//! menu bar that says what waits (menubar.rs), and two small windows (panel.rs). The page in the
//! window is the server's own, as a browser shows it, and can ask the app for a folder the person
//! chooses (folder.rs), whether the system lets it notify (notifying.rs), and to open a session's
//! folder or file for the person (system/), and nothing else. The app starts no server or daemon of
//! its own and stops none (docs/desktop.md).
mod capture;
// Compiled for a Mac's tests too, as notices_linux.rs.
#[cfg(any(target_os = "linux", test))]
mod capture_linux;
#[cfg(target_os = "macos")]
mod capture_mac;
mod drops;
#[cfg(target_os = "linux")]
mod drops_linux;
#[cfg(target_os = "macos")]
mod drops_mac;
mod folder;
#[cfg(target_os = "macos")]
mod front;
mod login;
mod menubar;
mod notices;
// Compiled for a Mac's tests too, which run it against a stand-in for the desktop's side.
#[cfg(any(target_os = "linux", test))]
mod notices_linux;
#[cfg(target_os = "macos")]
mod notices_mac;
mod notifying;
mod panel;
mod proof;
mod rules;
mod service;
mod system;
mod waiting;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::Duration;

use tauri::webview::{DownloadEvent, NewWindowFeatures, NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry,
};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_window_state::StateFlags;

use rules::{By, Keys, Link, NewWindow, Shown, Small, Switches};
use service::Account;
use waiting::{Act, Row, Seen};

/// The app's main window; capabilities/local.json names it too.
const MAIN: &str = "main";

/// What the main window shows.
struct Board {
    shown: Shown,
    /// Whether a page of the server has loaded since the app last sent the window there.
    ready: bool,
    /// The page to open once one has.
    next: Option<Url>,
    /// The page the window last loaded, whatever address it shows since (rules::shows_install).
    document: Option<Url>,
}

struct Desk {
    address: Url,
    /// The install's data folder, where the key its server proves itself with is (proof.rs).
    data: Option<PathBuf>,
    board: Mutex<Board>,
    /// Which wait for the server is the current one; an older one ends.
    wait: AtomicU64,
    /// What the last look at the server gave, for the menu bar item.
    seen: Mutex<Seen>,
    /// The menu's rows and the number, as they are shown now.
    rows: Mutex<Vec<Row>>,
    count: Mutex<Option<usize>>,
    /// A word on it asks for the next look now.
    nudge: Sender<()>,
    /// Whether the item is there: without one a closed window could not be brought back on Linux.
    item: AtomicBool,
    /// How the small windows' shortcuts are with this app, and the windows, each at its place in
    /// `Small`.
    keys: [Mutex<Keys>; 2],
    small: [panel::State; 2],
    folder: folder::State,
    notifying: notifying::State,
    system: system::State,
    drops: drops::State,
    capture: capture::State,
    /// A debug build under test (rules::switches).
    test: bool,
}

impl Desk {
    fn shown(&self) -> Shown {
        self.board.lock().unwrap().shown
    }

    fn keys(&self, small: Small) -> Keys {
        self.keys[small as usize].lock().unwrap().clone()
    }

    fn small(&self, small: Small) -> &panel::State {
        &self.small[small as usize]
    }

    fn look_now(&self) {
        let _ = self.nudge.send(());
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

    let given = std::env::args_os().map(|word| word.to_string_lossy().into_owned());
    let hidden = login::hidden(&given.collect::<Vec<_>>());
    let mut context = tauri::generate_context!();
    if cfg!(debug_assertions) {
        // Its own lock and settings folder, so it never meets the installed app.
        context.config_mut().identifier.push_str(".debug");
    }
    let app = tauri::Builder::default();
    // Started at login, it takes the keyboard from nobody.
    #[cfg(target_os = "macos")]
    let app = app.activate_ignoring_other_apps(!hidden);
    let app = app
        // First, so that a second launch ends here: it hands over the link it was started with, or
        // shows the first one's window, unless it was started at login. Nothing else it was given is
        // looked at.
        .plugin(tauri_plugin_single_instance::init(
            |app, arguments, _folder| {
                app.state::<Desk>().say(format_args!("second launch"));
                match rules::handed_over(&arguments) {
                    Some(link) => follow(app, link),
                    None if login::hidden(&arguments) => {}
                    None => show(app),
                }
            },
        ))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(folder::dialogs())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::all() - StateFlags::VISIBLE - StateFlags::DECORATIONS)
                .with_denylist(&Small::ALL.map(Small::label))
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            start_service,
            retry,
            panel::hide_panel,
            panel::hide_capture,
            folder::choose_folder,
            notifying::notices_state,
            notifying::ask_notices,
            system::programs,
            system::open_session_folder,
            system::show_session_file,
            drops::dropped_files,
            capture::capture_window
        ])
        .on_window_event(|window, event| {
            if let Some(small) = Small::of(window.label()) {
                return panel::on_window_event(small, window, event);
            }
            let desk = window.state::<Desk>();
            match event {
                // The app and its item in the menu bar stay.
                WindowEvent::CloseRequested { api, .. }
                    if cfg!(target_os = "macos") || desk.item.load(Ordering::SeqCst) =>
                {
                    api.prevent_close();
                    hide(window);
                }
                WindowEvent::Focused(true) => desk.look_now(),
                _ => {}
            }
        })
        .setup(move |app| Ok(set_up(app.handle(), switches, hidden)?))
        .build(context)
        .expect("the app could not start");
    app.run(|app, event| match event {
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => show(app),
        tauri::RunEvent::Exit => notifying::stop(app),
        _ => {}
    });
}

fn set_up(app: &AppHandle, switches: Switches, hidden: bool) -> tauri::Result<()> {
    let install = app.path().app_config_dir().ok();
    let install = install.and_then(|at| std::fs::read_to_string(at.join("install.json")).ok());
    // Another server's address comes with its own data folder, or with none.
    let (address, data) = match switches.address {
        Some(address) => (address, switches.data),
        None => (
            rules::install_address(install.as_deref()),
            rules::install_data(install.as_deref()),
        ),
    };
    let answer = service::status(&address, data.as_deref());
    let said = format!("status {answer:?}");
    let shown = if answer.is_some() {
        Shown::Server
    } else {
        Shown::Own
    };
    let (nudge, nudges) = channel();
    let desk = Desk {
        address,
        data,
        board: Mutex::new(Board {
            shown,
            ready: false,
            next: None,
            document: None,
        }),
        wait: AtomicU64::new(0),
        seen: Mutex::new(service::seen(answer)),
        rows: Mutex::new(Vec::new()),
        count: Mutex::new(None),
        nudge,
        item: AtomicBool::new(false),
        keys: Default::default(),
        small: Small::ALL.map(|_| panel::State::new()),
        folder: folder::State::default(),
        notifying: notifying::State::default(),
        system: system::State::default(),
        drops: drops::State::default(),
        capture: capture::State::default(),
        test: switches.test,
    };
    desk.say(format_args!("address {}", desk.address));
    desk.say(format_args!("{said}"));
    app.manage(desk);
    app.on_menu_event(|app, event| on_menu(app, event.id().as_ref()));
    #[cfg(target_os = "macos")]
    menu(app)?;
    panel::allow_hiding(app)?;
    folder::allow(app)?;
    system::start(app)?;
    drops::allow(app)?;
    capture::allow(app)?;
    // Before the app is done starting: a click on a notice may be what started it.
    notifying::start(app)?;
    open_window(app, shown, !hidden)?;
    if shown == Shown::Server {
        panel::make(app, Small::Panel)?;
    } else {
        wait_for_server(app);
    }
    let desk = app.state::<Desk>();
    let seen = desk.seen.lock().unwrap().clone();
    // Until a server that is down says otherwise, the app's own.
    let wanted = waiting::shortcut(&seen, Small::Panel).unwrap_or(rules::SHORTCUT);
    take_shortcut(app, Small::Panel, Some(wanted));
    take_shortcut(
        app,
        Small::Capture,
        waiting::shortcut(&seen, Small::Capture),
    );
    match menubar::make(app) {
        Ok(()) => desk.item.store(true, Ordering::SeqCst),
        // The window works without it, and is then all there is.
        Err(error) => {
            desk.say(format_args!("no item in the menu bar: {error}"));
            if hidden {
                show(app);
            }
        }
    }
    menubar::watch(app, nudges);
    take_links(app);
    #[cfg(debug_assertions)]
    if switches.test {
        take_orders(app);
    }
    Ok(())
}

/// Registers a small window's shortcut in place of the one the app has, when another is wanted
/// (rules::registers) and the desktop gives a program one. Another program may have it: then the app
/// has none, and the menu says so.
fn take_shortcut(app: &AppHandle, small: Small, wanted: Option<&str>) {
    let desk = app.state::<Desk>();
    let before = desk.keys(small);
    if !rules::registers(wanted, &before) {
        return;
    }
    let Some((wanted, keys)) = wanted.and_then(|text| Some((text, rules::shortcut(text)?))) else {
        return;
    };
    let var = |name: &str| std::env::var_os(name).map(|value| value.to_string_lossy().into_owned());
    // The system's own calls wait for the main thread, which may want the lock on `keys`: so none
    // is held here.
    let (now, how): (Keys, String) = if !rules::has_shortcuts(var) {
        (Keys::Never, "never: Wayland".into())
    } else {
        let shortcuts = app.global_shortcut();
        if let Some(old) = before.ours().and_then(rules::shortcut) {
            if let Err(error) = shortcuts.unregister(old) {
                desk.say(format_args!("shortcut not let go: {error}"));
            }
        }
        let taken = shortcuts.on_shortcut(keys, move |app, _keys, event| {
            if event.state == ShortcutState::Pressed {
                panel::ask(app, small, By::Shortcut);
            }
        });
        match taken {
            Ok(()) => (Keys::Ours(wanted.into()), "registered".into()),
            Err(error) => (Keys::Taken(wanted.into()), format!("refused: {error}")),
        }
    };
    if now != before {
        let of = if small == Small::Panel {
            "shortcut"
        } else {
            "capture shortcut"
        };
        desk.say(format_args!("{of} wanted {wanted}, {how}"));
        *desk.keys[small as usize].lock().unwrap() = now;
    }
}

/// Follows the links other programs open, and the one this launch was started with.
fn take_links(app: &AppHandle) {
    let links = app.deep_link();
    let follower = app.clone();
    links.on_open_url(move |event| {
        for url in event.urls() {
            follow(&follower, url.as_str());
        }
    });
    for url in links.get_current().ok().flatten().unwrap_or_default() {
        follow(app, url.as_str());
    }
}

/// What a `vitrine://` link comes to: it shows something, or nothing happens.
fn follow(app: &AppHandle, text: &str) {
    let desk = app.state::<Desk>();
    let asks = rules::link(text);
    desk.say(format_args!("link {text} is {asks:?}"));
    match asks {
        Some(Link::Session(id)) => {
            if let Some(url) = rules::page(&desk.address, &rules::record_page(&id)) {
                open_page(app, url);
            }
        }
        Some(Link::Small(small)) => panel::ask(app, small, By::Link),
        Some(Link::Open) => show(app),
        None => {}
    }
}

/// Reads what a test asks for from standard input (rules::Order). Not in a release build.
#[cfg(debug_assertions)]
fn take_orders(app: &AppHandle) {
    use rules::Order;
    let app = app.clone();
    std::thread::spawn(move || {
        for line in std::io::stdin().lines() {
            let Ok(line) = line else { return };
            let desk = app.state::<Desk>();
            match rules::order(&line) {
                Some(Order::Small(small)) => panel::ask(&app, small, By::Shortcut),
                Some(Order::Menu(row)) => {
                    let rows = desk.rows.lock().unwrap().clone();
                    match row.checked_sub(1).and_then(|at| rows.get(at)) {
                        Some(Row::Line { act: Some(act), .. }) => menubar::act(&app, act.clone()),
                        _ => desk.say(format_args!("row {row} does nothing")),
                    }
                }
                Some(Order::Link(link)) => follow(&app, &link),
                Some(Order::Folder(path)) => *desk.folder.said.lock().unwrap() = path,
                Some(Order::Choose) => page_calls(&app, "chooseFolder()", "chose"),
                Some(Order::Programs) => page_calls(&app, "programs()", "programs"),
                Some(Order::Open { session, place }) => {
                    let call = format!("openSessionFolder({session:?}, {place:?})");
                    page_calls(&app, &call, "opened");
                }
                Some(Order::Show {
                    session,
                    place,
                    file,
                }) => {
                    let file = serde_json::json!(file);
                    let call = format!("showSessionFile({session:?}, {file}, {place:?})");
                    page_calls(&app, &call, "opened");
                }
                Some(Order::Drop { x, y, file }) => drops::act_out(&app, file, (x, y)),
                Some(Order::Picture) => {
                    let call = "captureWindow().then((picture) => picture.byteLength)";
                    page_calls(&app, call, "captured");
                }
                Some(Order::Notices) => page_calls(&app, "askNotices()", "notices"),
                Some(Order::Press(press)) => {
                    let last = desk.notifying.last.lock().unwrap().clone();
                    match last {
                        Some(key) => notifying::pressed(&app, key, press, None),
                        None => desk.say(format_args!("no notice to press")),
                    }
                }
                Some(Order::Close) => {
                    if let Some(window) = app.get_webview_window(MAIN) {
                        let _ = window.close();
                        desk.say(format_args!("closed the window"));
                    }
                }
                Some(Order::Quit) => app.exit(0),
                None => desk.say(format_args!("no such order: {line}")),
            }
        }
    });
}

/// The main window's page calls this of the app's, and has the answer as its title.
#[cfg(debug_assertions)]
fn page_calls(app: &AppHandle, call: &str, answered: &str) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.eval(format!(
            "window.__VITRINE_DESKTOP_BRIDGE__.{call}.then(
                (answer) => {{
                    const said = typeof answer === 'object' ? JSON.stringify(answer) : answer;
                    document.title = `{answered} ${{said}}`;
                }},
                (error) => {{ document.title = `refused: ${{error}}`; }},
            )"
        ));
    }
}

/// start.js with what it needs to know: the app's version, as JSON, the platform and the window.
fn start_script(app: &AppHandle, small: Option<Small>) -> tauri::Result<String> {
    let version = serde_json::to_string(&app.package_info().version.to_string())?;
    let hides = serde_json::to_string(&small.map(Small::hides))?;
    let word = |yes: bool| if yes { "true" } else { "false" };
    Ok(include_str!("start.js")
        .replace("VERSION", &version)
        .replace("ON_MAC", word(cfg!(target_os = "macos")))
        .replace("SMALL_HIDES", &hides))
}

/// How every window's page calls itself to the server (rules::user_agent).
fn user_agent(app: &AppHandle) -> String {
    let version = app.package_info().version.to_string();
    rules::user_agent(&version, cfg!(target_os = "macos"))
}

/// What becomes of a link that asks for a new window, in every window.
fn opens(
    app: &AppHandle,
) -> impl Fn(Url, NewWindowFeatures) -> NewWindowResponse<Wry> + Send + 'static {
    let app = app.clone();
    move |url, _features| {
        let desk = app.state::<Desk>();
        match rules::new_window(&url, &desk.address) {
            NewWindow::Here => {
                // Once the web view is done asking.
                let app = app.clone();
                tauri::async_runtime::spawn(async move { open_page(&app, url) });
            }
            NewWindow::Outside if desk.test => desk.say(format_args!("outside {url}")),
            NewWindow::Outside => {
                let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
            }
            NewWindow::Refuse => desk.say(format_args!("refused a window for {url}")),
        }
        NewWindowResponse::Deny
    }
}

/// Where a download goes, from either window.
fn downloads(webview: tauri::Webview, event: DownloadEvent<'_>) -> bool {
    let DownloadEvent::Requested { url, destination } = event else {
        return true;
    };
    let (named, home) = (webview.path().download_dir(), webview.path().home_dir());
    let Some(folder) = rules::downloads_folder(named.ok(), home.ok()) else {
        return false;
    };
    *destination = rules::download_path(&folder, destination, |path| path.exists());
    let desk = webview.state::<Desk>();
    desk.say(format_args!("download {url} to {}", destination.display()));
    if desk.test {
        return false;
    }
    if cfg!(target_os = "linux") {
        let _ = std::fs::create_dir_all(folder);
    }
    true
}

fn open_window(app: &AppHandle, shown: Shown, visible: bool) -> tauri::Result<()> {
    let page = match shown {
        Shown::Server => WebviewUrl::External(app.state::<Desk>().address.clone()),
        Shown::Own => WebviewUrl::App("index.html".into()),
    };
    let loads = app.clone();
    let window = WebviewWindowBuilder::new(app, MAIN, page)
        .title("Vitrine")
        .visible(visible)
        .inner_size(1280.0, 860.0)
        .min_inner_size(420.0, 480.0)
        // Tauri's own handler takes every drag for itself, a text or a picture out of another
        // program too, and the page hears of none. The app looks on in another way (drops.rs).
        .disable_drag_drop_handler()
        .user_agent(&user_agent(app))
        .initialization_script(start_script(app, None)?)
        .on_navigation(move |url| {
            let desk = loads.state::<Desk>();
            let may = rules::may_load(url, &desk.address, desk.shown());
            if !may {
                desk.say(format_args!("refused {url}"));
            }
            may
        })
        .on_new_window(opens(app))
        .on_download(downloads)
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
            if load.event() == PageLoadEvent::Started {
                // The page is in the window from here on, before any script of it runs.
                let desk = window.state::<Desk>();
                desk.board.lock().unwrap().document = Some(load.url().clone());
            }
            if load.event() == PageLoadEvent::Finished {
                let title = window.title().unwrap_or_default();
                let desk = window.state::<Desk>();
                desk.say(format_args!("loaded {} \"{title}\"", load.url()));
                if load.url().origin() == desk.address.origin() {
                    let next = {
                        let mut board = desk.board.lock().unwrap();
                        board.ready = true;
                        board.next.take()
                    };
                    if let Some(url) = next {
                        go(window.app_handle(), url);
                    }
                }
            }
        })
        .build()?;
    drops::watch(&window);
    Ok(())
}

fn go(app: &AppHandle, url: Url) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.navigate(url);
    }
}

/// Opens a page of the server in the main window and brings that to the front. The board's own page
/// comes first when the window is not on the server yet, so that the page asked for is reached from
/// inside, with a way back; with the server down it waits for it.
fn open_page(app: &AppHandle, url: Url) {
    let desk = app.state::<Desk>();
    desk.say(format_args!("opens {url}"));
    let shown = {
        let mut board = desk.board.lock().unwrap();
        if !board.ready {
            board.next = Some(url.clone());
        }
        (!board.ready).then_some(board.shown)
    };
    match shown {
        None => go(app, url),
        Some(Shown::Own) if *desk.seen.lock().unwrap() != Seen::Down => load(app, Shown::Server),
        // On its way there already, or the server is down.
        Some(_) => {}
    }
    show(app);
}

/// Puts one of the two pages in the window.
fn load(app: &AppHandle, shown: Shown) {
    let desk = app.state::<Desk>();
    {
        let mut board = desk.board.lock().unwrap();
        board.shown = shown;
        board.ready = false;
    }
    desk.look_now();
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
    // The app may have hidden itself with the panel, and then shows no window before this.
    #[cfg(target_os = "macos")]
    let _ = app.show();
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.show();
        let _ = window.unminimize();
        take_keyboard(&window);
    }
}

/// Gives a window that was just shown the keyboard, before the others.
#[cfg(not(target_os = "linux"))]
fn take_keyboard(window: &WebviewWindow) {
    let _ = window.set_focus();
}

/// The same on Linux, past the window library: that asks for the focus only when the window is on
/// the screen already, which one just shown is not yet, and with the time of the last key this app
/// got. A window manager that guards the keyboard takes such an old request for a program pushing
/// itself forward. The person has just asked for this window, so it is asked for as of now.
#[cfg(target_os = "linux")]
fn take_keyboard(window: &WebviewWindow) {
    use gtk::prelude::{Cast, GtkWindowExt, WidgetExt};
    let shown = window.clone();
    let ask = move || {
        let Ok(window) = shown.gtk_window() else {
            return;
        };
        let on_x11 = window
            .window()
            .and_then(|window| window.downcast::<gdkx11::X11Window>().ok());
        // A desktop that lets no program come forward by itself takes the last press on a notice for
        // the person's word.
        if let Some(token) = notices_linux::token() {
            window.set_startup_id(&token);
        }
        // 0 is GTK's own choice, all there is under Wayland.
        window.present_with_time(on_x11.map_or(0, |it| gdkx11::x11_get_server_time(&it)));
    };
    // Shown, moved and only then this: the shortcut and a second launch call from threads of their
    // own, so it goes behind their orders to the main thread, and there behind the window library's.
    let _ = window.run_on_main_thread(move || {
        gtk::glib::idle_add_local_once(ask);
    });
}

/// Whether this is the main window with a page of this install in it: the only page that may ask the
/// app for anything there. A capability says the same of each command, but by the origin alone, which
/// a stored page of a session's has too; each command looks here once more.
fn is_main_page(window: &WebviewWindow) -> bool {
    let desk = window.state::<Desk>();
    let document = desk.board.lock().unwrap().document.clone();
    window.label() == MAIN
        && window
            .url()
            .is_ok_and(|now| rules::shows_install(document.as_ref(), &now, &desk.address))
}

/// Whether the main window is on the screen now.
#[cfg(target_os = "macos")]
fn main_on_screen(app: &AppHandle) -> bool {
    app.get_webview_window(MAIN).is_some_and(|window| {
        window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false)
    })
}

/// Hides the window; on a Mac one that fills a screen of its own leaves it first, or the screen
/// stays black.
fn hide(window: &tauri::Window) {
    if cfg!(not(target_os = "macos")) || !window.is_fullscreen().unwrap_or(false) {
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
            if service::status(&desk.address, desk.data.as_deref()).is_some() {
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
    if service::status(&desk.address, desk.data.as_deref()).is_some() {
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
    match (
        service::status(&desk.address, desk.data.as_deref()).is_some(),
        desk.shown(),
    ) {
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

/// A click in the menu of the item (menubar.rs) or in the Mac's menu bar (menu).
fn on_menu(app: &AppHandle, id: &str) {
    match Act::of(id) {
        Some(act) => menubar::act(app, act),
        #[cfg(target_os = "macos")]
        None => on_mac_menu(app, id),
        #[cfg(not(target_os = "macos"))]
        None => {}
    }
}

/// A click on one of the rows this app adds to the Mac's menu bar.
#[cfg(target_os = "macos")]
fn on_mac_menu(app: &AppHandle, id: &str) {
    match id {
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
    Ok(())
}

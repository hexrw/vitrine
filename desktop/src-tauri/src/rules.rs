//! The app's rules, as plain functions of what they are given: which address it opens, which page may
//! load in its windows, where a link goes, what a `vitrine://` link may ask, when the panel shows and
//! where, which shortcut shows it, and when the app refuses to start. No window, no file and no process here, so the tests
//! below need none. What the menu bar item says is in waiting.rs.
use std::path::{Path, PathBuf};
use std::time::Duration;

use percent_encoding::percent_decode_str;
use tauri::Url;
use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut};

#[cfg(debug_assertions)]
use crate::notices::Press;

/// Where an install answers unless it was told otherwise (install.sh).
const DEFAULT_ADDRESS: &str = "http://localhost:4747";

/// What Claude Code sets for the programs a session starts.
pub const SESSION_MARKS: [&str; 2] = ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID"];

/// Variables that let another program drive a web view or look into it. Removed before there is one.
pub const REMOTE_CONTROL: [&str; 2] = ["TAURI_WEBVIEW_AUTOMATION", "WEBKIT_INSPECTOR_SERVER"];

/// What the app says when a session starts it.
pub const FROM_A_SESSION: &str =
    "Vitrine does not start from inside a Claude Code session. Start it from the Dock or your launcher.";

/// Whether a Claude Code session started this program. It stops an agent led astray, not a program
/// that means harm and clears the marks.
pub fn started_by_session(var: impl Fn(&str) -> Option<String>) -> bool {
    SESSION_MARKS
        .iter()
        .any(|name| var(name).is_some_and(|value| !value.is_empty()))
}

/// What a debug build reads from its environment, for the tests that run it.
#[derive(Debug, Default, PartialEq)]
pub struct Switches {
    /// `VITRINE_DESKTOP_URL`: the address to open instead of the install's; loopback only.
    pub address: Option<Url>,
    /// `VITRINE_DESKTOP_DATA`: that server's data folder, where its key is (proof.rs).
    pub data: Option<PathBuf>,
    /// `VITRINE_DESKTOP_TEST=1`: starts inside a session, prints what it does, and neither opens a
    /// program, saves a download nor starts a service.
    pub test: bool,
}

/// The switches; `debug` is `cfg!(debug_assertions)`. A release build looks at none of them.
pub fn switches(debug: bool, var: impl Fn(&str) -> Option<String>) -> Switches {
    if !debug {
        return Switches::default();
    }
    Switches {
        address: var("VITRINE_DESKTOP_URL").as_deref().and_then(loopback),
        data: var("VITRINE_DESKTOP_DATA").and_then(whole),
        test: var("VITRINE_DESKTOP_TEST").as_deref() == Some("1"),
    }
}

/// A path that says where it is by itself.
fn whole(path: String) -> Option<PathBuf> {
    Some(PathBuf::from(path)).filter(|path| path.is_absolute())
}

/// An address the app may open: plain http on this computer. The path and the rest are dropped.
pub fn loopback(address: &str) -> Option<Url> {
    let mut url = Url::parse(address.trim()).ok()?;
    let here = matches!(url.host_str()?, "localhost" | "127.0.0.1" | "[::1]");
    if url.scheme() != "http" || !here || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    url.set_path("/");
    url.set_query(None);
    url.set_fragment(None);
    Some(url)
}

/// The install's address, from the `install.json` that `desktop/build` writes; the default address
/// when the file is missing, cannot be read or names another computer.
pub fn install_address(install_json: Option<&str>) -> Url {
    install_json
        .and_then(|text| serde_json::from_str::<serde_json::Value>(text).ok())
        .and_then(|install| loopback(install.get("address")?.as_str()?))
        .unwrap_or_else(|| Url::parse(DEFAULT_ADDRESS).expect("the default address is one"))
}

/// The install's data folder, from the same file; None when an older `desktop/build` wrote it.
pub fn install_data(install_json: Option<&str>) -> Option<PathBuf> {
    let install: serde_json::Value = serde_json::from_str(install_json?).ok()?;
    whole(install.get("data")?.as_str()?.into())
}

/// Which page the app last put in its window.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shown {
    /// Its own page, "Vitrine is not running" (ui/), which may ask the app to start the services.
    Own,
    /// The page the server serves, which may ask the app for the few things start.js names.
    Server,
}

/// The address of the app's own page.
pub fn own_page() -> Url {
    Url::parse("tauri://localhost/").expect("the own page's address is one")
}

/// Whether a load goes ahead. Asked for the page in the window and for every frame inside it, with no
/// word on which it is. So a frame's own content (`about:blank`, `srcdoc`, `blob:`, `data:`) loads,
/// and another site never does, not even in a frame. The own page loads only when the app put it
/// there: no page can lead the window to it.
pub fn may_load(url: &Url, address: &Url, shown: Shown) -> bool {
    match url.scheme() {
        "http" => shown == Shown::Server && url.origin() == address.origin(),
        "tauri" => shown == Shown::Own && url.host_str() == Some("localhost"),
        "about" => matches!(url.path(), "blank" | "srcdoc"),
        "blob" | "data" => shown == Shown::Server,
        _ => false,
    }
}

/// Where a link that asks for a new window goes, from the main window or the panel.
#[derive(Debug, PartialEq)]
pub enum NewWindow {
    /// The same Vitrine: in the app's main window, in place.
    Here,
    /// The default browser, or the mail program: what a session wrote too, which the server only
    /// hands out.
    Outside,
    /// Nowhere.
    Refuse,
}

pub fn new_window(url: &Url, address: &Url) -> NewWindow {
    match url.scheme() {
        "http" if is_install(url, address) => NewWindow::Here,
        "http" | "https" | "mailto" => NewWindow::Outside,
        _ => NewWindow::Refuse,
    }
}

/// The folder downloads go to: the one the system names, else `Downloads` in the home folder. A Linux
/// desktop without the xdg-user-dirs program names none.
pub fn downloads_folder(named: Option<PathBuf>, home: Option<PathBuf>) -> Option<PathBuf> {
    named.or_else(|| home.map(|home| home.join("Downloads")))
}

/// Where a download is saved: in `folder`, under the name the page suggests and no path of its own,
/// numbered when the name is taken.
pub fn download_path(folder: &Path, suggested: &Path, taken: impl Fn(&Path) -> bool) -> PathBuf {
    let name = suggested.file_name().map_or("download".into(), |name| {
        name.to_string_lossy().trim_start_matches('.').to_string()
    });
    let name = if name.is_empty() { "download" } else { &name };
    let (base, end) = match name.split_once('.') {
        Some((base, end)) => (base, format!(".{end}")),
        None => (name, String::new()),
    };
    let mut path = folder.join(name);
    let mut count = 1;
    while taken(&path) {
        path = folder.join(format!("{base} ({count}){end}"));
        count += 1;
    }
    path
}

/// The program's name for its own links, as the bundle registers it (tauri.conf.json).
const LINK_SCHEME: &str = "vitrine";

/// What a `vitrine://` link may ask: to show something, never to do something.
#[derive(Debug, PartialEq)]
pub enum Link {
    /// `vitrine://sessions/<id>`: that session's page.
    Session(String),
    /// `vitrine://panel` and `vitrine://capture`: that small window, empty as its shortcut shows it.
    Small(Small),
    /// `vitrine://open`
    Open,
}

/// A link as another program gave it; None for one that is anything but those above. Nothing
/// may hang on it: no text, no user, no port, and no `..` that reading it would take away.
pub fn link(text: &str) -> Option<Link> {
    let url = Url::parse(text.trim()).ok()?;
    let bare = url.as_str() == text.trim()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none();
    if url.scheme() != LINK_SCHEME || !bare {
        return None;
    }
    match (url.host_str()?, url.path()) {
        ("panel", "" | "/") => Some(Link::Small(Small::Panel)),
        ("capture", "" | "/") => Some(Link::Small(Small::Capture)),
        ("open", "" | "/") => Some(Link::Open),
        ("sessions", path) => {
            let id = path.strip_prefix('/')?;
            is_id(id).then(|| Link::Session(id.into()))
        }
        _ => None,
    }
}

/// Whether this can be a session's id, as the server's own check has it: letters, digits, `_`, `.`
/// and `-`, and not a path's `.` or `..`.
pub fn is_id(text: &str) -> bool {
    (1..=128).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
        && text.bytes().any(|b| b != b'.')
}

/// The page a session's link opens: its record, which wakes nothing. `/sessions/<id>` would wake a
/// sleeping session as it opens, so a link never leads there.
pub fn record_page(id: &str) -> String {
    format!("/s/{id}")
}

/// What a second launch was given: the link, when that is all of it.
pub fn handed_over(arguments: &[String]) -> Option<&str> {
    match arguments {
        [_program, link] if link.starts_with("vitrine:") => Some(link),
        _ => None,
    }
}

/// A page of the server, from its path; None for a path that would leave it.
pub fn page(address: &Url, path: &str) -> Option<Url> {
    let url = address.join(path).ok()?;
    (url.origin() == address.origin()).then_some(url)
}

/// The app's two small windows without a title bar, over the others: what waits on the person, and a
/// box for a prompt. Each shows one page of the server.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Small {
    Panel,
    Capture,
}

impl Small {
    pub const ALL: [Small; 2] = [Small::Panel, Small::Capture];

    /// The window's name, by which a capability names it, and its page's.
    pub const fn label(self) -> &'static str {
        match self {
            Small::Panel => "panel",
            Small::Capture => "capture",
        }
    }

    pub fn of(label: &str) -> Option<Small> {
        Small::ALL.into_iter().find(|small| small.label() == label)
    }

    pub fn title(self) -> &'static str {
        match self {
            Small::Panel => "Needs you",
            Small::Capture => "Quick capture",
        }
    }

    /// In points.
    pub const fn size(self) -> (f64, f64) {
        match self {
            Small::Panel => (420.0, 560.0),
            Small::Capture => (560.0, 260.0),
        }
    }

    /// The one command its page may call, which hides it.
    pub fn hides(self) -> &'static str {
        match self {
            Small::Panel => "hide_panel",
            Small::Capture => "hide_capture",
        }
    }

    pub fn page(self, address: &Url) -> Url {
        let mut url = address.clone();
        url.set_path(self.label());
        url
    }
}

/// Whether a load in a small window goes ahead: its one page, and a frame's own content. A click
/// on a link to any other page of Vitrine asks for a new window instead (start.js), which opens in
/// the main one (new_window). A load says nothing of who asked, so one that is refused here opens
/// nothing elsewhere: a session's page in a frame could otherwise lead the main window about.
pub fn small_may_load(small: Small, url: &Url, address: &Url) -> bool {
    match url.scheme() {
        "http" => url.origin() == address.origin() && url.path() == small.page(address).path(),
        "about" => matches!(url.path(), "blank" | "srcdoc"),
        "blob" | "data" => true,
        _ => false,
    }
}

/// What the app's web views call themselves: what each system's own one says, and the app's word
/// after it, by which the server tells the app from a browser on this computer (docs/sent-from.md).
/// A web view takes its user agent whole or not at all, so the system's part is written out.
pub fn user_agent(version: &str, mac: bool) -> String {
    let engine = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
    if mac {
        format!("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) {engine} VitrineDesktop/{version}")
    } else {
        format!(
            "Mozilla/5.0 (X11; Linux x86_64) {engine} Version/18.0 Safari/605.1.15 VitrineDesktop/{version}"
        )
    }
}

/// The origin whose page may hide a small window and call the commands of the main window, as
/// the run-time capabilities name it: a URL pattern, in which the colons of `[::1]` would each
/// start a name.
pub fn install_origin(address: &Url) -> String {
    address
        .origin()
        .ascii_serialization()
        .replace("[::1]", r"[\:\:1]")
}

/// Whether an address is one of the server's pages. Under `/files/` and `/api/` it hands out what
/// sessions wrote, stored web pages among them, on the same origin: none of that is a page of
/// Vitrine's, however its address is spelled. Nor is a `blob:` that a page made on that origin.
pub fn is_install(page: &Url, address: &Url) -> bool {
    let path = percent_decode_str(page.path()).decode_utf8_lossy();
    let first = path.split('/').find(|part| !part.is_empty());
    page.scheme() == address.scheme()
        && page.origin() == address.origin()
        && !matches!(first, Some("files" | "api"))
}

/// Whether the main window shows a page of the server, which may ask the app for things. `document`:
/// what the window last loaded; `now`: the address it says it is at. The second alone would not do:
/// it is already the next page's while that is on its way and the old one still runs, and a page may
/// change it by itself.
pub fn shows_install(document: Option<&Url>, now: &Url, address: &Url) -> bool {
    document.is_some_and(|it| is_install(it, address)) && is_install(now, address)
}

/// What the page is told of the folder the person chose: its whole path. None for one that is not
/// whole or that no text can hold.
pub fn folder_answer(chosen: &Path) -> Option<String> {
    let path = chosen.to_str().filter(|_| chosen.is_absolute())?;
    Some(path.into())
}

/// The shortcut that shows and hides the panel, from any program, until the owner sets another
/// (`panelShortcut` in Settings). Spelled as the server spells one (src/shared/shortcut.ts).
pub const SHORTCUT: &str = "Ctrl+Option+Space";

/// A combination in the server's spelling, for the system: one to four modifiers, each once and not
/// Shift alone, then one key. None for any other text.
pub fn shortcut(text: &str) -> Option<Shortcut> {
    let (held, key) = text.rsplit_once('+')?;
    let mut modifiers = Modifiers::empty();
    for name in held.split('+') {
        let modifier = match name {
            "Ctrl" => Modifiers::CONTROL,
            "Option" => Modifiers::ALT,
            "Shift" => Modifiers::SHIFT,
            "Command" => Modifiers::SUPER,
            _ => return None,
        };
        if modifiers.contains(modifier) {
            return None;
        }
        modifiers.insert(modifier);
    }
    if modifiers == Modifiers::SHIFT {
        return None;
    }
    Some(Shortcut::new(Some(modifiers), key_code(key)?))
}

/// A key by its name in a combination.
fn key_code(name: &str) -> Option<Code> {
    Some(match name {
        "A" => Code::KeyA,
        "B" => Code::KeyB,
        "C" => Code::KeyC,
        "D" => Code::KeyD,
        "E" => Code::KeyE,
        "F" => Code::KeyF,
        "G" => Code::KeyG,
        "H" => Code::KeyH,
        "I" => Code::KeyI,
        "J" => Code::KeyJ,
        "K" => Code::KeyK,
        "L" => Code::KeyL,
        "M" => Code::KeyM,
        "N" => Code::KeyN,
        "O" => Code::KeyO,
        "P" => Code::KeyP,
        "Q" => Code::KeyQ,
        "R" => Code::KeyR,
        "S" => Code::KeyS,
        "T" => Code::KeyT,
        "U" => Code::KeyU,
        "V" => Code::KeyV,
        "W" => Code::KeyW,
        "X" => Code::KeyX,
        "Y" => Code::KeyY,
        "Z" => Code::KeyZ,
        "0" => Code::Digit0,
        "1" => Code::Digit1,
        "2" => Code::Digit2,
        "3" => Code::Digit3,
        "4" => Code::Digit4,
        "5" => Code::Digit5,
        "6" => Code::Digit6,
        "7" => Code::Digit7,
        "8" => Code::Digit8,
        "9" => Code::Digit9,
        "F1" => Code::F1,
        "F2" => Code::F2,
        "F3" => Code::F3,
        "F4" => Code::F4,
        "F5" => Code::F5,
        "F6" => Code::F6,
        "F7" => Code::F7,
        "F8" => Code::F8,
        "F9" => Code::F9,
        "F10" => Code::F10,
        "F11" => Code::F11,
        "F12" => Code::F12,
        "Space" => Code::Space,
        "Enter" => Code::Enter,
        "Up" => Code::ArrowUp,
        "Down" => Code::ArrowDown,
        "Left" => Code::ArrowLeft,
        "Right" => Code::ArrowRight,
        "Home" => Code::Home,
        "End" => Code::End,
        "PageUp" => Code::PageUp,
        "PageDown" => Code::PageDown,
        _ => return None,
    })
}

/// A combination in words for a Linux desktop, whose keys have other names.
pub fn shortcut_words(text: &str) -> String {
    text.replace("Option", "Alt").replace("Command", "Super")
}

/// How a small window's shortcut is with this app.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum Keys {
    /// Not asked for yet.
    #[default]
    Unasked,
    /// The app's, as the server spells it.
    Ours(String),
    /// The system did not give this one: another program has it.
    Taken(String),
    /// The desktop gives a program none (Wayland).
    Never,
}

impl Keys {
    /// The one the app has.
    pub fn ours(&self) -> Option<&str> {
        match self {
            Keys::Ours(text) => Some(text),
            _ => None,
        }
    }
}

/// Whether to register `wanted` now, the one the app has going first. One that was taken is asked
/// for again at each look, since the program that has it may quit. None wanted (the server is down)
/// leaves things as they are.
pub fn registers(wanted: Option<&str>, keys: &Keys) -> bool {
    wanted.is_some() && *keys != Keys::Never && keys.ours() != wanted
}

/// Whether the desktop hands a program its global shortcut. Wayland gives none, and an X11 program
/// under it would hold one that fires only over other X11 programs: worse than none.
pub fn has_shortcuts(var: impl Fn(&str) -> Option<String>) -> bool {
    let set = |name: &str| var(name).filter(|value| !value.is_empty());
    set("WAYLAND_DISPLAY").is_none() && set("XDG_SESSION_TYPE").as_deref() != Some("wayland")
}

/// Who asks for a small window. Nothing else ever shows one: no new request, no start.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum By {
    Shortcut,
    Menu,
    Link,
}

/// What comes of asking for the panel.
#[derive(Debug, PartialEq)]
pub enum Turn {
    /// It shows; `reload`: its list is old.
    Show {
        reload: bool,
    },
    Hide,
    /// There is no panel without the server: the main window comes up, which says so.
    Window,
    Nothing,
}

/// A panel hidden for longer than this loads its page again as it shows.
const PANEL_FRESH: Duration = Duration::from_secs(60);

/// `shown`: whether it is on the screen; `hidden_for`: how long it has not been; `up`: whether the
/// server answers. The shortcut does nothing but show and hide it.
pub fn turn(by: By, shown: bool, hidden_for: Duration, up: bool) -> Turn {
    match by {
        By::Shortcut if shown => Turn::Hide,
        _ if shown => Turn::Show { reload: false },
        By::Shortcut if !up => Turn::Nothing,
        _ if !up => Turn::Window,
        _ => Turn::Show {
            reload: hidden_for > PANEL_FRESH,
        },
    }
}

/// Why the panel hides.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Why {
    Shortcut,
    /// The page said so, on Escape.
    Escape,
    /// Another window has the keyboard.
    Focus,
    /// It was closed as a window is, with Cmd+W.
    Closed,
}

/// How soon after the panel hid the shortcut is heard, when its keys are what hid it.
const SAME_KEYS: Duration = Duration::from_millis(300);

/// Whether the shortcut that asks for the panel is the one that has just hidden it. X11 takes the
/// keyboard from the window in front to hand a global shortcut's keys to the program that has it. So
/// over the panel it first counts as a loss of the focus, which hides the panel, and is heard right
/// after that: to show it again then would make the shortcut one that never hides it.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn hidden_by_these_keys(by: By, hidden: Option<Why>, hidden_for: Duration) -> bool {
    by == By::Shortcut && hidden == Some(Why::Focus) && hidden_for < SAME_KEYS
}

/// Who gets the keyboard on a Mac as the panel hides. On Linux the window manager sees to it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Back {
    /// The whole app hides, and the system gives the keyboard to the program before it.
    HideApp,
    /// The program the person came from is brought to the front again.
    Program,
    /// Whoever has it, or the main window.
    Stay,
}

/// `main_on_screen`: whether the main window is, which would go with the app; `came_from`: whether
/// the person came from another program, which still runs. When it quit meanwhile and the main
/// window is there, that window gets the keyboard.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn gives_back(why: Why, main_on_screen: bool, came_from: bool) -> Back {
    match why {
        // Another window took it already.
        Why::Focus => Back::Stay,
        _ if !main_on_screen => Back::HideApp,
        _ if came_from => Back::Program,
        _ => Back::Stay,
    }
}

/// A rectangle in points, from the top left corner of the first screen.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// A screen: all of it, and what the menu bar and the Dock leave free.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Screen {
    pub whole: Area,
    pub free: Area,
}

/// Where a small window's top left corner goes: near the top, in the middle, of the screen the pointer
/// is on (the first one when it is on none); None without a screen.
pub fn place(
    pointer: Option<(f64, f64)>,
    screens: &[Screen],
    size: (f64, f64),
) -> Option<(f64, f64)> {
    let on = |screen: &&Screen| {
        let Area {
            x,
            y,
            width,
            height,
        } = screen.whole;
        pointer
            .is_some_and(|(px, py)| (x..x + width).contains(&px) && (y..y + height).contains(&py))
    };
    let free = screens.iter().find(on).or(screens.first())?.free;
    let beside = (free.width - size.0).max(0.0);
    let below = (free.height - size.1).max(0.0);
    Some((free.x + beside / 2.0, free.y + below * 0.2))
}

/// Whether a page may have the app do something the person sees outside the window: only while its
/// window has the keyboard, so on a press there, and once a second at most. `last`: how long ago it
/// last did.
pub fn may_act(focused: bool, last: Option<Duration>) -> bool {
    focused && last.is_none_or(|ago| ago >= Duration::from_secs(1))
}

/// What a test writes to a debug build's standard input, a line each: what a person would do with a
/// key, the menu or a link. A release build does not have this (main.rs reads no input there).
#[cfg(debug_assertions)]
#[derive(Debug, PartialEq)]
pub enum Order {
    /// `panel` and `capture`: as the shortcut does.
    Small(Small),
    /// `menu 3`: a click on the menu's third row, separators counted.
    Menu(usize),
    /// `link vitrine://open`: as another program opens it.
    Link(String),
    /// `folder /Users/me/shop` or `folder none`: what the person chooses in the folder dialog, which
    /// does not open under test.
    Folder(Option<PathBuf>),
    /// `choose`: the main window's page asks for a folder, and has the answer as its title.
    Choose,
    /// `notices`: the main window's page has the system asked whether the app may notify, which under
    /// test it may from then on, and has the answer as its title.
    Notices,
    /// `programs`: the page asks which editors and terminals are here.
    Programs,
    /// `open editor <session>`, `open terminal <session>`, `open files <session>`: the page has a
    /// session's folder opened, which under test is a line; the answer is its title.
    Open {
        session: String,
        place: String,
    },
    /// `show editor <session> <file>`, `show files <session> <file>`: the same with a file of it.
    Show {
        session: String,
        place: String,
        file: String,
    },
    /// `drop 400 600 /Users/me/notes.txt`: a file dropped on the main window, there on its page.
    Drop {
        x: f64,
        y: f64,
        file: PathBuf,
    },
    /// `picture`: the page has a window's picture taken, which under test is one pixel; its size is
    /// the title.
    Picture,
    /// `press allow`, `press deny`, `press open` or `press away`: on the last notice.
    Press(Press),
    /// `close`: the main window's close button.
    Close,
    Quit,
}

#[cfg(debug_assertions)]
pub fn order(line: &str) -> Option<Order> {
    let (word, rest) = line.trim().split_once(' ').unwrap_or((line.trim(), ""));
    match (word, rest.trim()) {
        ("panel" | "capture", "") => Small::of(word).map(Order::Small),
        ("choose", "") => Some(Order::Choose),
        ("notices", "") => Some(Order::Notices),
        ("picture", "") => Some(Order::Picture),
        ("programs", "") => Some(Order::Programs),
        ("open", rest) => {
            let (place, session) = rest.split_once(' ')?;
            is_id(session).then(|| Order::Open {
                session: session.into(),
                place: place.into(),
            })
        }
        ("show", rest) => {
            let mut words = rest.splitn(3, ' ');
            let (place, session, file) = (words.next()?, words.next()?, words.next()?);
            is_id(session).then(|| Order::Show {
                session: session.into(),
                place: place.into(),
                file: file.into(),
            })
        }
        ("drop", rest) => {
            let mut words = rest.splitn(3, ' ');
            let (x, y) = (words.next()?.parse().ok()?, words.next()?.parse().ok()?);
            let file = words.next().map(String::from).and_then(whole)?;
            Some(Order::Drop { x, y, file })
        }
        ("press", press) => Press::of(press).map(Order::Press),
        ("close", "") => Some(Order::Close),
        ("quit", "") => Some(Order::Quit),
        ("folder", "none") => Some(Order::Folder(None)),
        ("folder", path) if path.starts_with('/') => Some(Order::Folder(Some(path.into()))),
        ("menu", row) => row.parse().ok().map(Order::Menu),
        ("link", link) if !link.is_empty() => Some(Order::Link(link.into())),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    /// An environment that holds these variables.
    fn environment<'a>(held: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<String> + 'a {
        move |name| {
            let (_, value) = held.iter().find(|(held, _)| *held == name)?;
            Some(value.to_string())
        }
    }

    #[test]
    fn a_session_is_known_by_its_marks() {
        assert!(started_by_session(environment(&[("CLAUDECODE", "1")])));
        let id = "0b9d6c1e-1f2a-4c3b-8d4e-5f6a7b8c9d0e";
        assert!(started_by_session(environment(&[(
            "CLAUDE_CODE_SESSION_ID",
            id
        )])));
        assert!(!started_by_session(environment(&[])));
        assert!(!started_by_session(environment(&[
            ("CLAUDECODE", ""),
            ("HOME", "/Users/me")
        ])));
    }

    #[test]
    fn a_release_build_reads_no_switch() {
        // main() passes cfg!(debug_assertions), which is false in a release build: not one variable
        // is looked at, so none can send the app elsewhere or past the session rule.
        let asked = switches(false, |name| panic!("a release build read {name}"));
        assert_eq!(
            asked,
            Switches {
                address: None,
                data: None,
                test: false
            }
        );
    }

    #[test]
    fn a_debug_build_reads_all_three_and_still_opens_this_computer_only() {
        let held = [
            ("VITRINE_DESKTOP_URL", "http://localhost:4801"),
            ("VITRINE_DESKTOP_DATA", "/tmp/e2e/data"),
            ("VITRINE_DESKTOP_TEST", "1"),
        ];
        let asked = switches(true, environment(&held));
        assert_eq!(
            asked,
            Switches {
                address: Some(url("http://localhost:4801/")),
                data: Some("/tmp/e2e/data".into()),
                test: true
            }
        );
        let held = [
            ("VITRINE_DESKTOP_URL", "http://example.com"),
            ("VITRINE_DESKTOP_DATA", "data"),
            ("VITRINE_DESKTOP_TEST", "yes"),
        ];
        assert_eq!(switches(true, environment(&held)), Switches::default());
    }

    #[test]
    fn the_data_folder_is_the_install_s_whole_path_or_none() {
        let read = |text| install_data(Some(text));
        let data = r#"{"address":"http://localhost:4747","data":"/Users/me/vitrine/data"}"#;
        assert_eq!(read(data), Some("/Users/me/vitrine/data".into()));
        for text in [r#"{"data":"data"}"#, r#"{"data":7}"#, "{}", "", "[]"] {
            assert_eq!(read(text), None, "{text}");
        }
        assert_eq!(install_data(None), None);
    }

    #[test]
    fn only_this_computer_over_http_is_an_address() {
        for (given, kept) in [
            ("http://localhost:4747", "http://localhost:4747/"),
            (
                " http://127.0.0.1:5000/sessions?a=1#b ",
                "http://127.0.0.1:5000/",
            ),
            ("http://[::1]:4747", "http://[::1]:4747/"),
        ] {
            assert_eq!(loopback(given), Some(url(kept)), "{given}");
        }
        for given in [
            "",
            "localhost:4747",
            "https://localhost:4747",
            "http://mac.example.ts.net",
            "http://192.168.1.5:4747",
            "http://localhost.example.com",
            "http://localhost@example.com",
            "http://me@localhost:4747",
            "http://me:word@localhost:4747",
            "file:///Users/me/page.html",
            "vitrine://open",
        ] {
            assert_eq!(loopback(given), None, "{given}");
        }
    }

    #[test]
    fn the_install_s_address_or_the_default_one() {
        let default = url("http://localhost:4747/");
        let named = r#"{"address":"http://localhost:5000","root":"/Users/me/vitrine"}"#;
        assert_eq!(install_address(Some(named)), url("http://localhost:5000/"));
        assert_eq!(install_address(None), default);
        for broken in [
            "",
            "{",
            "[]",
            r#"{"address":5000}"#,
            r#"{"address":"http://example.com"}"#,
        ] {
            assert_eq!(install_address(Some(broken)), default, "{broken}");
        }
    }

    #[test]
    fn the_user_agent_ends_with_the_app_s_own_word() {
        let mac = user_agent("1.2.3", true);
        assert!(
            mac.contains("Macintosh") && !mac.contains("Safari/"),
            "{mac}"
        );
        let linux = user_agent("1.2.3", false);
        assert!(linux.contains("X11; Linux"), "{linux}");
        for said in [mac, linux] {
            assert!(said.ends_with(" VitrineDesktop/1.2.3"), "{said}");
        }
    }

    #[test]
    fn the_window_loads_one_origin() {
        let address = url("http://localhost:4747");
        let loads = |to: &str| may_load(&url(to), &address, Shown::Server);
        for to in [
            "http://localhost:4747/",
            "http://localhost:4747/sessions/abc?x=1",
            "http://localhost:4747/files/abc/page.html",
            "about:blank",
            "about:srcdoc",
            "blob:http://localhost:4747/0b9d6c1e",
            "data:text/html,frame",
        ] {
            assert!(loads(to), "{to}");
        }
        for to in [
            "http://localhost:4748/",
            "https://localhost:4747/",
            "http://127.0.0.1:4747/",
            "https://example.com/",
            "http://localhost.example.com:4747/",
            "file:///Users/me/.ssh/config",
            "vitrine://open",
            "javascript:alert(1)",
            "mailto:me@example.com",
            "about:config",
            "ipc://localhost/retry",
        ] {
            assert!(!loads(to), "{to}");
        }
    }

    #[test]
    fn only_the_app_brings_up_its_own_page() {
        let address = url("http://localhost:4747");
        assert!(may_load(&own_page(), &address, Shown::Own));
        assert!(!may_load(&own_page(), &address, Shown::Server));
        assert!(!may_load(&address, &address, Shown::Own));
        assert!(!may_load(&url("tauri://elsewhere/"), &address, Shown::Own));
        assert!(!may_load(&url("data:text/html,page"), &address, Shown::Own));
    }

    #[test]
    fn a_new_window_opens_here_in_the_browser_or_nowhere() {
        let address = url("http://localhost:4747");
        for (to, goes) in [
            ("http://localhost:4747/sessions/abc", NewWindow::Here),
            ("http://localhost:4747/s/files", NewWindow::Here),
            // What a session wrote is no page of the app's window.
            ("http://localhost:4747/files/abc/a.html", NewWindow::Outside),
            ("http://localhost:4747/%66iles/a.html", NewWindow::Outside),
            ("http://localhost:4747/api/chats/a", NewWindow::Outside),
            ("http://localhost:3000/", NewWindow::Outside),
            ("https://example.com/a?b=c", NewWindow::Outside),
            ("mailto:me@example.com", NewWindow::Outside),
            ("about:blank", NewWindow::Refuse),
            ("tauri://localhost/", NewWindow::Refuse),
            ("file:///Applications", NewWindow::Refuse),
            ("ssh://example.com", NewWindow::Refuse),
            ("javascript:alert(1)", NewWindow::Refuse),
        ] {
            assert_eq!(new_window(&url(to), &address), goes, "{to}");
        }
    }

    #[test]
    fn downloads_go_to_the_named_folder_or_to_the_usual_one() {
        let path = |text: &str| Some(PathBuf::from(text));
        let (named, home) = (path("/home/me/Stahování"), path("/home/me"));
        assert_eq!(downloads_folder(named.clone(), home.clone()), named);
        assert_eq!(downloads_folder(None, home), path("/home/me/Downloads"));
        assert_eq!(downloads_folder(None, None), None);
    }

    #[test]
    fn a_download_stays_in_its_folder_and_replaces_nothing() {
        let folder = Path::new("/Users/me/Downloads");
        let saved = |suggested: &str, there: &[&str]| {
            let path = download_path(folder, Path::new(suggested), |path| {
                there.iter().any(|name| path == folder.join(name))
            });
            path.strip_prefix(folder)
                .unwrap()
                .to_string_lossy()
                .to_string()
        };
        assert_eq!(saved("/tmp/report.pdf", &[]), "report.pdf");
        assert_eq!(saved("notes.tar.gz", &["notes.tar.gz"]), "notes (1).tar.gz");
        assert_eq!(saved("log", &["log", "log (1)"]), "log (2)");
        assert_eq!(saved("../../.zshrc", &[]), "zshrc");
        assert_eq!(saved("..", &[]), "download");
        assert_eq!(saved("...", &[]), "download");
    }

    #[test]
    fn a_link_shows_one_of_three_things() {
        let id = "0b9d6c1e-1f2a-4c3b-8d4e-5f6a7b8c9d0e";
        for (given, asks) in [
            (
                format!("vitrine://sessions/{id}"),
                Some(Link::Session(id.into())),
            ),
            (" vitrine://panel ".into(), Some(Link::Small(Small::Panel))),
            ("vitrine://panel/".into(), Some(Link::Small(Small::Panel))),
            ("vitrine://open".into(), Some(Link::Open)),
        ] {
            assert_eq!(link(&given), asks, "{given}");
        }
        for given in [
            "",
            "vitrine:",
            "vitrine://",
            "vitrine:panel",
            "vitrine://settings",
            "vitrine://panel/allow",
            "vitrine://panel?answer=yes",
            "vitrine://panel#allow",
            "vitrine://open?folder=/etc",
            "vitrine://me@panel",
            "vitrine://panel:80",
            "vitrine://sessions",
            "vitrine://sessions/",
            "vitrine://sessions/..",
            "vitrine://sessions/../abc",
            "vitrine://sessions/a/b",
            "vitrine://sessions/a%2Fb",
            "vitrine://sessions/a b",
            "vitrine://sessions/abc?prompt=go",
            "http://localhost:4747/s/abc",
            "file:///etc/hosts",
        ] {
            assert_eq!(link(given), None, "{given}");
        }
    }

    #[test]
    fn a_session_s_id_is_the_server_s_pattern() {
        for id in ["abc", "0b9d6c1e-1f2a", "a_b.c-d", &"a".repeat(128)] {
            assert!(is_id(id), "{id}");
        }
        for id in ["", ".", "..", "a/b", "a b", "a%20", "é", &"a".repeat(129)] {
            assert!(!is_id(id), "{id}");
        }
    }

    #[test]
    fn a_link_opens_the_record_which_wakes_nothing() {
        let address = url("http://localhost:4747");
        let opened = page(&address, &record_page("abc"));
        assert_eq!(opened, Some(url("http://localhost:4747/s/abc")));
        assert_eq!(page(&address, "//example.com/s/abc"), None);
        assert_eq!(page(&address, "https://example.com/"), None);
    }

    #[test]
    fn a_second_launch_hands_over_a_link_and_nothing_else() {
        let given = |arguments: &[&str]| {
            let arguments: Vec<String> = arguments.iter().map(|a| a.to_string()).collect();
            handed_over(&arguments).map(String::from)
        };
        let link = "vitrine://panel";
        assert_eq!(given(&["app", link]), Some(link.into()));
        assert_eq!(given(&["app"]), None);
        assert_eq!(given(&["app", "--panel"]), None);
        assert_eq!(given(&["app", link, "more"]), None);
        assert_eq!(given(&[]), None);
    }

    #[test]
    fn the_panel_s_window_loads_its_one_page() {
        let address = url("http://localhost:4747");
        assert_eq!(
            Small::Panel.page(&address),
            url("http://localhost:4747/panel")
        );
        for to in [
            "http://localhost:4747/panel",
            "http://localhost:4747/panel?from=1#a",
            "about:blank",
            "about:srcdoc",
            "data:text/html,frame",
        ] {
            assert!(small_may_load(Small::Panel, &url(to), &address), "{to}");
        }
        for to in [
            "http://localhost:4747/",
            "http://localhost:4747/s/abc",
            "http://localhost:4747/sessions/abc",
            "http://localhost:4747/panel/more",
            "http://localhost:4748/panel",
            "https://localhost:4747/panel",
            "https://example.com/panel",
            "tauri://localhost/",
            "vitrine://panel",
        ] {
            assert!(!small_may_load(Small::Panel, &url(to), &address), "{to}");
        }
    }

    #[test]
    fn a_command_is_allowed_to_one_origin() {
        use tauri::utils::url::UrlPattern;
        for (address, others) in [
            (
                "http://localhost:4747",
                [
                    "http://localhost:4748/panel",
                    "http://127.0.0.1:4747/panel",
                    "https://localhost:4747/panel",
                ],
            ),
            (
                "http://[::1]:4747",
                [
                    "http://[::1]:4748/panel",
                    "http://localhost:4747/panel",
                    "tauri://localhost/",
                ],
            ),
        ] {
            let address = url(address);
            let pattern: UrlPattern = install_origin(&address).parse().unwrap();
            let form = page(&address, "/sessions?new=1").unwrap();
            for own in [Small::Panel.page(&address), form] {
                assert!(pattern.test(&own), "{own}");
                assert!(is_install(&own, &address), "{own}");
            }
            // On the same origin, and still not the install's page: what sessions wrote, however
            // its address is spelled, and what a page made itself.
            for wrote in [
                "files/abc/a.html",
                "files/a.svg?x=1#y",
                "%66iles/a.html",
                "api/x",
            ] {
                let wrote = page(&address, &format!("/{wrote}")).unwrap();
                assert!(!is_install(&wrote, &address), "{wrote}");
            }
            assert!(!is_install(&url(&format!("blob:{address}1")), &address));
            for near in [
                "/s/files",
                "/sessions/api",
                "/filesystem",
                "/projects/a%20b",
            ] {
                assert!(
                    is_install(&page(&address, near).unwrap(), &address),
                    "{near}"
                );
            }
            for other in others {
                assert!(!pattern.test(&url(other)), "{address} and {other}");
                assert!(!is_install(&url(other), &address), "{address} and {other}");
            }
        }
    }

    #[test]
    fn a_page_answers_for_what_it_loaded_not_for_the_address_it_shows() {
        let address = url("http://localhost:4747");
        let at = |path: &str| page(&address, path).unwrap();
        let shows = |document: Option<&Url>, now: &str| shows_install(document, &at(now), &address);
        assert!(shows(Some(&at("/")), "/sessions/abc"));
        assert!(!shows(Some(&at("/files/a.html")), "/sessions/abc"));
        assert!(!shows(Some(&at("/")), "/files/a.html"));
        assert!(!shows(Some(&own_page()), "/"));
        assert!(!shows(None, "/"));
    }

    #[test]
    fn the_page_is_told_the_whole_path_of_the_folder_chosen() {
        let told = |path: &str| folder_answer(Path::new(path));
        let shop = "/Users/me/projects/shop é";
        assert_eq!(told(shop).as_deref(), Some(shop));
        assert_eq!(told("projects/shop"), None);
        assert_eq!(told(""), None);
    }

    #[test]
    fn wayland_gives_no_shortcut() {
        assert!(has_shortcuts(environment(&[])));
        assert!(has_shortcuts(environment(&[
            ("XDG_SESSION_TYPE", "x11"),
            ("WAYLAND_DISPLAY", "")
        ])));
        assert!(!has_shortcuts(environment(&[(
            "WAYLAND_DISPLAY",
            "wayland-0"
        )])));
        assert!(!has_shortcuts(environment(&[(
            "XDG_SESSION_TYPE",
            "wayland"
        )])));
    }

    #[test]
    fn a_combination_is_read_with_every_modifier() {
        let space = |modifiers| Some(Shortcut::new(Some(modifiers), Code::Space));
        assert_eq!(
            shortcut(SHORTCUT),
            space(Modifiers::CONTROL | Modifiers::ALT)
        );
        assert_eq!(shortcut("Ctrl+Space"), space(Modifiers::CONTROL));
        assert_eq!(shortcut("Option+Space"), space(Modifiers::ALT));
        assert_eq!(shortcut("Command+Space"), space(Modifiers::SUPER));
        assert_eq!(
            shortcut("Ctrl+Option+Shift+Command+Space"),
            space(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SHIFT | Modifiers::SUPER)
        );
    }

    /// The keys of `SHORTCUT_KEYS` in src/shared/shortcut.ts.
    fn keys_of_the_list() -> Vec<String> {
        let letters = ('A'..='Z').chain('0'..='9').map(String::from);
        let numbered = (1..=12).map(|n| format!("F{n}"));
        let named = [
            "Space", "Enter", "Up", "Down", "Left", "Right", "Home", "End", "PageUp", "PageDown",
        ];
        letters
            .chain(numbered)
            .chain(named.map(String::from))
            .collect()
    }

    #[test]
    fn a_combination_is_read_with_every_key_of_the_list() {
        let keys = keys_of_the_list();
        let mut ids: Vec<u32> = keys
            .iter()
            .map(|key| {
                let text = format!("Ctrl+{key}");
                let read = shortcut(&text).unwrap_or_else(|| panic!("{text}"));
                // The menu is given the text itself and reads it as this does.
                assert_eq!(text.parse::<Shortcut>().ok(), Some(read), "{text}");
                read.id()
            })
            .collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), keys.len());
    }

    #[test]
    fn anything_else_is_no_combination() {
        for text in [
            "",
            "+",
            "K",
            "Ctrl",
            "Ctrl+",
            "+K",
            "Shift+K",
            "Ctrl+Ctrl+K",
            "Ctrl+K+J",
            "ctrl+k",
            "Alt+K",
            "Ctrl+F13",
            "Ctrl+Escape",
            "Ctrl + K",
        ] {
            assert_eq!(shortcut(text), None, "{text}");
        }
    }

    #[test]
    fn a_linux_desktop_names_the_keys_its_own_way() {
        assert_eq!(shortcut_words(SHORTCUT), "Ctrl+Alt+Space");
        assert_eq!(shortcut_words("Shift+Command+K"), "Shift+Super+K");
    }

    #[test]
    fn a_shortcut_is_registered_when_another_one_is_wanted() {
        let ours = Keys::Ours("Ctrl+K".into());
        assert!(!registers(Some("Ctrl+K"), &ours));
        assert!(registers(Some("Ctrl+J"), &ours));
        assert!(registers(Some("Ctrl+K"), &Keys::Unasked));
        // Taken: at each look again.
        assert!(registers(Some("Ctrl+K"), &Keys::Taken("Ctrl+K".into())));
        // The server is down: the last one stays.
        assert!(!registers(None, &ours));
        assert!(!registers(None, &Keys::Unasked));
        assert!(!registers(Some("Ctrl+K"), &Keys::Never));
    }

    #[test]
    fn the_capture_window_loads_its_page_and_not_the_panel_s() {
        let address = url("http://localhost:4747/");
        for small in Small::ALL {
            assert_eq!(Small::of(small.label()), Some(small));
            for page in Small::ALL {
                let may = small_may_load(small, &page.page(&address), &address);
                assert_eq!(may, small == page, "{small:?} {page:?}");
            }
        }
        assert_eq!(Small::of("main"), None);
        assert_eq!(
            Small::Capture.page(&address),
            url("http://localhost:4747/capture")
        );
        let capture = Link::Small(Small::Capture);
        assert_eq!(link("vitrine://capture"), Some(capture));
        // It brings no text.
        for no in [
            "vitrine://capture?text=x",
            "vitrine://capture/x",
            "vitrine://capture#x",
        ] {
            assert_eq!(link(no), None, "{no}");
        }
        assert_eq!(order("capture\n"), Some(Order::Small(Small::Capture)));
    }

    #[test]
    fn the_shortcut_only_shows_and_hides_the_panel() {
        let (soon, late) = (Duration::from_secs(60), Duration::from_secs(61));
        let shows = |reload| Turn::Show { reload };
        assert_eq!(turn(By::Shortcut, false, soon, true), shows(false));
        assert_eq!(turn(By::Shortcut, false, late, true), shows(true));
        assert_eq!(turn(By::Shortcut, true, soon, true), Turn::Hide);
        assert_eq!(turn(By::Shortcut, true, soon, false), Turn::Hide);
        assert_eq!(turn(By::Shortcut, false, late, false), Turn::Nothing);
    }

    #[test]
    fn the_shortcut_whose_keys_hid_the_panel_does_not_show_it_again() {
        let (at_once, later) = (Duration::from_millis(5), Duration::from_millis(300));
        let focus = Some(Why::Focus);
        assert!(hidden_by_these_keys(By::Shortcut, focus, at_once));
        // Another press, or a click elsewhere a moment ago.
        assert!(!hidden_by_these_keys(By::Shortcut, focus, later));
        for hidden in [None, Some(Why::Shortcut), Some(Why::Escape)] {
            assert!(!hidden_by_these_keys(By::Shortcut, hidden, at_once));
        }
        for by in [By::Menu, By::Link] {
            assert!(!hidden_by_these_keys(by, focus, at_once));
        }
    }

    #[test]
    fn the_menu_and_a_link_show_the_panel_or_say_why_not() {
        let late = Duration::from_secs(61);
        for by in [By::Menu, By::Link] {
            assert_eq!(turn(by, false, late, true), Turn::Show { reload: true });
            // One that is up stays up, with its page as it is.
            assert_eq!(turn(by, true, late, true), Turn::Show { reload: false });
            assert_eq!(turn(by, false, late, false), Turn::Window);
        }
    }

    #[test]
    fn the_keyboard_goes_back_to_where_the_person_came_from() {
        for why in [Why::Shortcut, Why::Escape, Why::Closed] {
            assert_eq!(gives_back(why, true, true), Back::Program, "{why:?}");
            // From Vitrine's own window, or from a program that quit meanwhile.
            assert_eq!(gives_back(why, true, false), Back::Stay, "{why:?}");
            for came_from in [true, false] {
                assert_eq!(gives_back(why, false, came_from), Back::HideApp, "{why:?}");
            }
        }
        for main_on_screen in [true, false] {
            let back = gives_back(Why::Focus, main_on_screen, true);
            assert_eq!(back, Back::Stay);
        }
    }

    #[test]
    fn the_panel_goes_near_the_top_of_the_pointer_s_screen() {
        let area = |x, y, width, height| Area {
            x,
            y,
            width,
            height,
        };
        let first = Screen {
            whole: area(0.0, 0.0, 1440.0, 900.0),
            free: area(0.0, 25.0, 1440.0, 800.0),
        };
        // To the left of the first one, and higher.
        let second = Screen {
            whole: area(-1920.0, -200.0, 1920.0, 1080.0),
            free: area(-1920.0, -200.0, 1920.0, 1080.0),
        };
        let screens = [first, second];
        let at = |pointer| place(pointer, &screens, Small::Panel.size());
        assert_eq!(at(Some((10.0, 10.0))), Some((510.0, 73.0)));
        assert_eq!(at(Some((-5.0, 300.0))), Some((-1170.0, -96.0)));
        // Nowhere known: the first screen.
        assert_eq!(at(Some((9000.0, 0.0))), at(Some((0.0, 0.0))));
        assert_eq!(at(None), at(Some((0.0, 0.0))));
        assert_eq!(place(None, &[], Small::Panel.size()), None);
        // One too small for it: its free corner.
        let small = Screen {
            whole: area(0.0, 0.0, 400.0, 300.0),
            free: area(0.0, 20.0, 400.0, 280.0),
        };
        assert_eq!(
            place(None, &[small], Small::Panel.size()),
            Some((0.0, 20.0))
        );
    }

    #[test]
    fn a_page_acts_outside_its_window_only_at_a_press_there_and_not_again_at_once() {
        let ago = |ms| Some(Duration::from_millis(ms));
        assert!(may_act(true, None));
        assert!(may_act(true, ago(1000)));
        assert!(!may_act(true, ago(999)));
        assert!(!may_act(false, None));
        assert!(!may_act(false, ago(60_000)));
    }

    #[test]
    fn a_test_s_orders() {
        assert_eq!(order("panel\n"), Some(Order::Small(Small::Panel)));
        assert_eq!(order("menu 3"), Some(Order::Menu(3)));
        assert_eq!(
            order("link vitrine://open"),
            Some(Order::Link("vitrine://open".into()))
        );
        assert_eq!(order("close"), Some(Order::Close));
        assert_eq!(order("quit"), Some(Order::Quit));
        assert_eq!(order("choose"), Some(Order::Choose));
        assert_eq!(order("notices"), Some(Order::Notices));
        assert_eq!(order("picture"), Some(Order::Picture));
        assert_eq!(order("press allow"), Some(Order::Press(Press::Allow)));
        assert_eq!(order("press"), None);
        assert_eq!(order("press always"), None);
        assert_eq!(order("programs"), Some(Order::Programs));
        let file = "/Users/me/my notes.txt".into();
        let (x, y) = (400.0, 600.0);
        assert_eq!(
            order("drop 400 600 /Users/me/my notes.txt"),
            Some(Order::Drop { x, y, file })
        );
        assert_eq!(order("drop 400 600 notes.txt"), None);
        assert_eq!(order("drop /Users/me/notes.txt"), None);
        let (session, place) = ("s1".to_string(), "editor".to_string());
        assert_eq!(
            order("open editor s1"),
            Some(Order::Open {
                session: session.clone(),
                place: place.clone()
            })
        );
        assert_eq!(
            order("show editor s1 src/my cart.ts"),
            Some(Order::Show {
                session,
                place,
                file: "src/my cart.ts".into()
            })
        );
        for line in ["open", "open editor", "open editor ../s1", "show files s1"] {
            assert_eq!(order(line), None, "{line}");
        }
        assert_eq!(order("folder none"), Some(Order::Folder(None)));
        assert_eq!(
            order("folder /Users/me/my shop\n"),
            Some(Order::Folder(Some("/Users/me/my shop".into())))
        );
        for line in [
            "",
            "menu",
            "menu x",
            "link",
            "panel now",
            "allow",
            "folder",
            "folder shop",
            "choose /Users/me",
        ] {
            assert_eq!(order(line), None, "{line}");
        }
    }
}

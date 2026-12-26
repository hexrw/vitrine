//! The app's rules, as plain functions of what they are given: which address it opens, which page may
//! load in its window, where a link goes, and when it refuses to start. No window, no file and no
//! process here, so the tests below need none.
use std::path::{Path, PathBuf};

use tauri::Url;

/// Where an install answers unless it was told otherwise (install.sh).
const DEFAULT_ADDRESS: &str = "http://localhost:4747";

/// What Claude Code sets for the programs a session starts.
const SESSION_MARKS: [&str; 2] = ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID"];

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
    /// `VITRINE_DESKTOP_TEST=1`: starts inside a session, prints what it does, and neither opens a
    /// browser, saves a download nor starts a service.
    pub test: bool,
}

/// The switches; `debug` is `cfg!(debug_assertions)`. A release build looks at none of them.
pub fn switches(debug: bool, var: impl Fn(&str) -> Option<String>) -> Switches {
    if !debug {
        return Switches::default();
    }
    Switches {
        address: var("VITRINE_DESKTOP_URL").as_deref().and_then(loopback),
        test: var("VITRINE_DESKTOP_TEST").as_deref() == Some("1"),
    }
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

/// Which page the app last put in its window.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shown {
    /// Its own page, "Vitrine is not running" (ui/), which may ask the app to start the services.
    Own,
    /// The page the server serves, which may ask the app nothing.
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

/// Where a link that asks for a new window goes.
#[derive(Debug, PartialEq)]
pub enum NewWindow {
    /// The same Vitrine: in the app's one window, in place.
    Here,
    /// The default browser, or the mail program.
    Outside,
    /// Nowhere.
    Refuse,
}

pub fn new_window(url: &Url, address: &Url) -> NewWindow {
    match url.scheme() {
        "http" if url.origin() == address.origin() => NewWindow::Here,
        "http" | "https" | "mailto" => NewWindow::Outside,
        _ => NewWindow::Refuse,
    }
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
                test: false
            }
        );
    }

    #[test]
    fn a_debug_build_reads_both_and_still_opens_this_computer_only() {
        let held = [
            ("VITRINE_DESKTOP_URL", "http://localhost:4801"),
            ("VITRINE_DESKTOP_TEST", "1"),
        ];
        let asked = switches(true, environment(&held));
        assert_eq!(
            asked,
            Switches {
                address: Some(url("http://localhost:4801/")),
                test: true
            }
        );
        let held = [
            ("VITRINE_DESKTOP_URL", "http://example.com"),
            ("VITRINE_DESKTOP_TEST", "yes"),
        ];
        assert_eq!(switches(true, environment(&held)), Switches::default());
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
}

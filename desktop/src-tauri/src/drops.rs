//! The paths of files dropped on the main window. A web view hands a page a dropped file's content
//! and never its path, so the app notes the paths as the drop goes by, and the page, on its own
//! `drop` event, asks for those of the drop that just happened: once, and within a few seconds
//! (docs/desktop.md, "Dropped files"). The drop itself stays the page's, a text or a picture out of
//! another program too: the app only looks on (drops_mac.rs, drops_linux.rs), and when it saw
//! nothing the page has the copy, as in a browser.
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::ipc::CapabilityBuilder;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{is_main_page, rules, Desk, MAIN};

/// How long after a drop the page can ask about it: its own event comes a moment later.
const KEPT: Duration = Duration::from_secs(10);
/// The most files of one drop.
const FILES: usize = 100;

/// The last drop, until it was asked about.
#[derive(Default)]
pub struct State(Mutex<Option<(Instant, Vec<PathBuf>)>>);

impl State {
    fn keep(&self, mut files: Vec<PathBuf>, now: Instant) {
        files.truncate(FILES);
        // One without a file leaves nothing of the drop before it either.
        *self.0.lock().unwrap() = (!files.is_empty()).then_some((now, files));
    }

    fn take(&self, now: Instant) -> Vec<DroppedFile> {
        let last = self.0.lock().unwrap().take();
        let files = last.filter(|(at, _)| now.duration_since(*at) < KEPT);
        let files = files.map(|(_, files)| files).unwrap_or_default();
        files.iter().filter_map(|path| about(path)).collect()
    }
}

/// What the page is told of one: its name and size are how it finds the file it was handed.
#[derive(Debug, PartialEq, serde::Serialize)]
pub struct DroppedFile {
    name: String,
    path: String,
    size: u64,
    folder: bool,
}

/// None for one that is gone, that no text can name, or that is neither a file nor a folder.
fn about(path: &Path) -> Option<DroppedFile> {
    let is = std::fs::metadata(path).ok()?;
    if !path.is_absolute() || !(is.is_file() || is.is_dir()) {
        return None;
    }
    Some(DroppedFile {
        name: path.file_name()?.to_str()?.into(),
        path: path.to_str()?.into(),
        size: if is.is_file() { is.len() } else { 0 },
        folder: is.is_dir(),
    })
}

/// The files among the addresses a Linux program drags.
#[cfg(any(target_os = "linux", test))]
pub fn files_of<'a>(addresses: impl IntoIterator<Item = &'a str>) -> Vec<PathBuf> {
    addresses
        .into_iter()
        .filter_map(|text| tauri::Url::parse(text).ok())
        .filter(|url| url.scheme() == "file")
        .filter_map(|url| url.to_file_path().ok())
        .collect()
}

/// Lets the main window's page ask about a drop, on this install's origin.
pub fn allow(app: &AppHandle) -> tauri::Result<()> {
    app.add_capability(
        CapabilityBuilder::new("drops")
            .local(false)
            .remote(rules::install_origin(&app.state::<Desk>().address))
            .window(MAIN)
            .permission("allow-dropped-files"),
    )
}

/// Looks on at the drops on the main window. When it cannot, the page's copy is what there is.
pub fn watch(window: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    let watched = crate::drops_mac::watch(window);
    #[cfg(target_os = "linux")]
    let watched = crate::drops_linux::watch(window);
    if let Err(error) = watched {
        let desk = window.state::<Desk>();
        desk.say(format_args!("drops not watched: {error}"));
    }
}

/// Something was dropped on the main window: `files`, or none for a text and the like.
pub fn dropped(app: &AppHandle, files: Vec<PathBuf>) {
    let desk = app.state::<Desk>();
    desk.say(format_args!("dropped {}", files.len()));
    desk.drops.keep(files, Instant::now());
}

/// The files of the drop that just happened, once; none when there was none.
#[tauri::command(async)]
pub fn dropped_files(window: WebviewWindow) -> Vec<DroppedFile> {
    if !is_main_page(&window) {
        return Vec::new();
    }
    window.state::<Desk>().drops.take(Instant::now())
}

/// A test's drop (rules::Order): noted as a real one, and then the page's own event at that place,
/// with a file of that name and size.
#[cfg(debug_assertions)]
pub fn act_out(app: &AppHandle, file: PathBuf, (x, y): (f64, f64)) {
    let Some(it) = about(&file) else {
        return app.state::<Desk>().say(format_args!("no such file"));
    };
    dropped(app, vec![file]);
    if let Some(window) = app.get_webview_window(MAIN).filter(is_main_page) {
        let _ = window.eval(format!(
            "(({{ name, size }}) => {{
                const dataTransfer = new DataTransfer();
                dataTransfer.items.add(new File([new Uint8Array(size)], name));
                const drop = {{ dataTransfer, bubbles: true, cancelable: true }};
                document.elementFromPoint({x:.0}, {y:.0})?.dispatchEvent(new DragEvent('drop', drop));
            }})({})",
            serde_json::json!(it)
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Temp(PathBuf);

    impl Temp {
        fn new(name: &str) -> Self {
            let folder = format!("vitrine-drops-{}-{name}", std::process::id());
            let folder = std::env::temp_dir().join(folder);
            let _ = std::fs::remove_dir_all(&folder);
            std::fs::create_dir_all(folder.join("photos")).unwrap();
            std::fs::write(folder.join("my \"notes\".txt"), "four").unwrap();
            Temp(folder)
        }
        fn at(&self, name: &str) -> PathBuf {
            self.0.join(name)
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_drop_is_told_once_with_what_is_there_of_it() {
        let temp = Temp::new("told");
        let now = Instant::now();
        let drops = State::default();
        assert!(drops.take(now).is_empty());
        let notes = temp.at("my \"notes\".txt");
        let photos = temp.at("photos");
        drops.keep(vec![notes.clone(), temp.at("gone"), photos.clone()], now);
        let file = |name: &str, path: &Path, size, folder| DroppedFile {
            name: name.into(),
            path: path.to_str().unwrap().into(),
            size,
            folder,
        };
        let told = [
            file("my \"notes\".txt", &notes, 4, false),
            file("photos", &photos, 0, true),
        ];
        assert_eq!(drops.take(now), told);
        assert!(drops.take(now).is_empty());
    }

    #[test]
    fn only_the_last_drop_is_told_and_only_for_a_moment() {
        let temp = Temp::new("moment");
        let (now, second) = (Instant::now(), Duration::from_secs(1));
        let drops = State::default();
        let photos = || vec![temp.at("photos")];
        drops.keep(photos(), now);
        assert_eq!(drops.take(now + KEPT - second).len(), 1);
        drops.keep(photos(), now);
        assert!(drops.take(now + KEPT).is_empty());
        // A text dropped after a file: the file is no longer what was dropped.
        drops.keep(photos(), now);
        drops.keep(vec![], now);
        assert!(drops.take(now).is_empty());
        drops.keep(vec![temp.at("photos"); FILES + 9], now);
        assert_eq!(drops.take(now).len(), FILES);
    }

    #[test]
    fn the_files_among_addresses() {
        let dragged = [
            "file:///srv/my%20notes.txt",
            "https://example.com/a.txt",
            "file:///srv/caf%C3%A9",
            "srv/a",
            "",
        ];
        let files: [PathBuf; 2] = ["/srv/my notes.txt".into(), "/srv/café".into()];
        assert_eq!(files_of(dragged), files);
    }
}

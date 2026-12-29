//! Files dropped on the main window. The web view gives a page a dropped file's content and never
//! its path, so the app takes the drop itself, tells the page where on it something was dropped, and
//! the page asks what: the names and paths of that one drop, once, and the content of one of its
//! files for as long as the drop is kept (docs/desktop.md, "Dropped files"). What was not dropped by
//! the person's hand cannot be asked for.
//!
//! OFF but for a test's order `drop`: Tauri's handler, once on, answers that it took every drag, one
//! of text or a picture without a file too, so those never reach the page. The main window leaves it
//! off (`open_window` in main.rs), and a drop is the page's own there, as in a browser.
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::ipc::{CapabilityBuilder, Response};
use tauri::{AppHandle, DragDropEvent, Manager, WebviewWindow};

use crate::{is_main_page, rules, Desk, MAIN};

/// How long a drop can be asked about.
const KEPT: Duration = Duration::from_secs(60);
/// The most files of one drop.
const FILES: usize = 100;
/// The most of a file that is read: what a chat takes (ATTACHMENT_MAX in src/core/attachments.ts).
const BYTES: u64 = 10 << 20;
/// How often a drag over the window is told to the page.
const STEPS: Duration = Duration::from_millis(80);

/// The last drop.
#[derive(Default)]
struct Drops {
    /// Counts up, so that a file is asked of the drop the page means.
    count: u32,
    last: Option<(Instant, Vec<PathBuf>)>,
    /// Whether the page has asked what it was.
    told: bool,
}

impl Drops {
    fn keep(&mut self, files: Vec<PathBuf>, now: Instant) {
        self.count = self.count.wrapping_add(1);
        self.last = Some((now, files));
        self.told = false;
    }

    fn files(&self, now: Instant) -> Option<&[PathBuf]> {
        let (at, files) = self.last.as_ref()?;
        (now.duration_since(*at) < KEPT).then_some(files)
    }

    /// What was dropped, once.
    fn tell(&mut self, now: Instant) -> Option<Dropped> {
        if std::mem::replace(&mut self.told, true) {
            return None;
        }
        let files = self.files(now)?.iter().enumerate();
        Some(Dropped {
            drop: self.count,
            files: files.filter_map(|(n, path)| about(n, path)).collect(),
        })
    }

    /// One file of the drop the page was told of.
    fn one(&self, drop: u32, n: usize, now: Instant) -> Option<PathBuf> {
        let asked = self.told && drop == self.count;
        self.files(now).filter(|_| asked)?.get(n).cloned()
    }
}

#[derive(Default)]
pub struct State {
    drops: Mutex<Drops>,
    /// Whether files are dragged over the window, and when the page last heard where.
    dragged: Mutex<Option<Instant>>,
}

#[derive(Debug, PartialEq, serde::Serialize)]
struct DroppedFile {
    n: usize,
    name: String,
    path: String,
    size: u64,
    folder: bool,
}

/// What the page is told of a drop.
#[derive(Debug, PartialEq, serde::Serialize)]
pub struct Dropped {
    drop: u32,
    files: Vec<DroppedFile>,
}

/// None for one that is gone, that no text can name, or that is neither a file nor a folder.
fn about(n: usize, path: &Path) -> Option<DroppedFile> {
    let is = std::fs::metadata(path).ok()?;
    if !path.is_absolute() || !(is.is_file() || is.is_dir()) {
        return None;
    }
    Some(DroppedFile {
        n,
        name: path.file_name()?.to_str()?.into(),
        path: path.to_str()?.into(),
        size: if is.is_file() { is.len() } else { 0 },
        folder: is.is_dir(),
    })
}

/// A file's content, up to the limit; else a sentence for the person.
fn content(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    // Looked at first: opening a pipe would wait for its other end.
    if !std::fs::metadata(path).is_ok_and(|is| is.is_file()) {
        return Err("That is no file any more.".into());
    }
    let mut bytes = Vec::new();
    File::open(path)
        .and_then(|file| file.take(limit + 1).read_to_end(&mut bytes))
        .map_err(|error| format!("The file cannot be read: {error}"))?;
    if bytes.len() as u64 > limit {
        return Err("The file is larger than a chat takes.".into());
    }
    Ok(bytes)
}

/// Lets the main window's page ask about a drop, on this install's origin.
pub fn allow(app: &AppHandle) -> tauri::Result<()> {
    app.add_capability(
        CapabilityBuilder::new("drops")
            .local(false)
            .remote(rules::install_origin(&app.state::<Desk>().address))
            .window(MAIN)
            .permission("allow-dropped-files")
            .permission("allow-read-dropped"),
    )
}

/// Something is dragged over the main window, or dropped on it. The place is in the page's own
/// units on both systems, whatever the window library's type for it says.
pub fn on_drag(app: &AppHandle, event: &DragDropEvent) {
    let state = &app.state::<Desk>().drops;
    match event {
        DragDropEvent::Enter { paths, position } if !paths.is_empty() => {
            *state.dragged.lock().unwrap() = Some(Instant::now());
            tell(app, "vitrine-dragging", Some((position.x, position.y)));
        }
        DragDropEvent::Over { position } => {
            {
                let mut dragged = state.dragged.lock().unwrap();
                if !dragged.is_some_and(|last| last.elapsed() >= STEPS) {
                    return;
                }
                *dragged = Some(Instant::now());
            }
            tell(app, "vitrine-dragging", Some((position.x, position.y)));
        }
        DragDropEvent::Drop { paths, position } => {
            *state.dragged.lock().unwrap() = None;
            tell(app, "vitrine-dragging", None);
            dropped(app, paths.clone(), (position.x, position.y));
        }
        DragDropEvent::Leave => {
            *state.dragged.lock().unwrap() = None;
            tell(app, "vitrine-dragging", None);
        }
        _ => {}
    }
}

/// Keeps what was dropped, and tells the page that something was, and where on it.
pub fn dropped(app: &AppHandle, mut files: Vec<PathBuf>, at: (f64, f64)) {
    // Text and pictures dragged out of another program's page come without a file.
    if files.is_empty() {
        return;
    }
    files.truncate(FILES);
    let desk = app.state::<Desk>();
    desk.say(format_args!("dropped {} at {},{}", files.len(), at.0, at.1));
    desk.drops.drops.lock().unwrap().keep(files, Instant::now());
    tell(app, "vitrine-dropped", Some(at));
}

/// Two numbers are all that goes into the script.
fn tell(app: &AppHandle, event: &str, at: Option<(f64, f64)>) {
    let Some(window) = app.get_webview_window(MAIN).filter(is_main_page) else {
        return;
    };
    let place = at.map_or("null".into(), |(x, y)| {
        format!("{{ x: {x:.0}, y: {y:.0} }}")
    });
    let _ = window.eval(format!(
        "window.dispatchEvent(new CustomEvent('{event}', {{ detail: {place} }}))"
    ));
}

/// What was dropped on the window last, once; None when nothing was within the last minute.
#[tauri::command(async)]
pub fn dropped_files(window: WebviewWindow) -> Option<Dropped> {
    if !is_main_page(&window) {
        return None;
    }
    let desk = window.state::<Desk>();
    let mut drops = desk.drops.drops.lock().unwrap();
    drops.tell(Instant::now())
}

/// The content of one file of that drop.
#[tauri::command(async)]
pub fn read_dropped(window: WebviewWindow, drop: u32, n: usize) -> Result<Response, String> {
    if !is_main_page(&window) {
        return Err("Only Vitrine's own page can ask for that.".into());
    }
    let desk = window.state::<Desk>();
    let file = desk
        .drops
        .drops
        .lock()
        .unwrap()
        .one(drop, n, Instant::now());
    let file = file.ok_or("That was dropped too long ago: drop it again.")?;
    content(&file, BYTES).map(Response::new)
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
        let mut drops = Drops::default();
        assert_eq!(drops.tell(now), None);
        let notes = temp.at("my \"notes\".txt");
        let photos = temp.at("photos");
        drops.keep(vec![notes.clone(), temp.at("gone"), photos.clone()], now);
        let file = |n, name: &str, path: &Path, size, folder| DroppedFile {
            n,
            name: name.into(),
            path: path.to_str().unwrap().into(),
            size,
            folder,
        };
        let told = Dropped {
            drop: 1,
            files: vec![
                file(0, "my \"notes\".txt", &notes, 4, false),
                file(2, "photos", &photos, 0, true),
            ],
        };
        assert_eq!(drops.tell(now), Some(told));
        assert_eq!(drops.tell(now), None);
    }

    #[test]
    fn a_file_is_one_of_the_last_drop_for_a_minute_after_it_was_told() {
        let now = Instant::now();
        let second = Duration::from_secs(1);
        let mut drops = Drops::default();
        drops.keep(vec!["/a".into()], now);
        // The page has not heard of it yet.
        assert_eq!(drops.one(1, 0, now), None);
        drops.tell(now);
        assert_eq!(drops.one(1, 0, now + KEPT - second), Some("/a".into()));
        assert_eq!(drops.one(1, 1, now), None);
        assert_eq!(drops.one(1, 0, now + KEPT), None);
        drops.keep(vec!["/b".into()], now);
        drops.tell(now);
        assert_eq!(drops.one(1, 0, now), None);
        assert_eq!(drops.one(2, 0, now), Some("/b".into()));
        // Asked about too late, it is not told either.
        drops.keep(vec!["/c".into()], now);
        assert_eq!(drops.tell(now + KEPT), None);
    }

    #[test]
    fn a_file_is_read_whole_or_not_at_all() {
        let temp = Temp::new("read");
        let notes = temp.at("my \"notes\".txt");
        assert_eq!(content(&notes, 4), Ok(b"four".to_vec()));
        assert!(content(&notes, 3).unwrap_err().contains("larger"));
        assert!(content(&temp.at("photos"), 4).is_err());
        assert!(content(&temp.at("gone"), 4).is_err());
    }
}

//! What the person has the app do outside its window: a session's folder or file opened in their
//! editor, their terminal or the file manager, by commands the main window's page may call
//! (docs/desktop.md, "Opening a session's folder"). The page names a session and one of three
//! places. The folder and the programs chosen come from the server, with its proof (proof.rs), and a
//! program is one of a fixed list (programs.rs). What a session asked for and the person allowed goes
//! the same way (work.rs), and so do the person's saved actions (saved.rs). mac.rs and linux.rs carry
//! an action out; under test it is a line, and nothing opens or runs.
#[cfg(any(target_os = "linux", test))]
mod linux;
#[cfg(target_os = "macos")]
mod mac;
pub mod menu;
mod programs;
mod saved;
pub mod work;

use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use tauri::ipc::CapabilityBuilder;
use tauri::{AppHandle, Manager, Url, WebviewWindow};

use crate::{is_main_page, proof, rules, Desk, MAIN};
use programs::{Program, EDITORS, TERMINALS};

/// Everything the app can do out there: one of these, or nothing.
#[derive(Debug, PartialEq)]
pub enum Action<'a> {
    /// An `http` or `https` address, in the person's browser.
    Visit(&'a Url),
    /// A folder or a file, handed to a program of the list. Never opened by its own type: a
    /// `.command` or an `.app` would run.
    Open { path: &'a Path, with: &'a Program },
    /// A window of the file manager on a folder.
    Browse(&'a Path),
    /// A file, shown in its folder.
    Reveal(&'a Path),
}

/// A system that carries them out.
pub trait System: Send + Sync {
    /// Whether the program is on this computer.
    fn has(&self, program: &Program) -> bool;
    /// `quietly`: without taking the keyboard, where the system can. An error is a sentence for the
    /// person.
    fn carry_out(&self, action: &Action, quietly: bool) -> Result<(), String>;
    /// Runs a saved action to its end: what it answered, or a sentence.
    fn run(&self, plan: &saved::Plan) -> Result<String, String>;
}

/// Shows a file in its folder, through the opener plugin's Rust side: NSWorkspace on a Mac,
/// `org.freedesktop.FileManager1` on Linux, or else the desktop's portal.
fn reveal(file: &Path) -> Result<(), String> {
    tauri_plugin_opener::reveal_item_in_dir(file)
        .map_err(|error| format!("The file manager did not show it: {error}"))
}

/// Under test: an editor, another and a terminal are there, and an action is a line.
struct Told(AppHandle);

impl System for Told {
    fn has(&self, program: &Program) -> bool {
        ["vscode", "zed", "terminal"].contains(&program.id)
    }

    fn carry_out(&self, action: &Action, quietly: bool) -> Result<(), String> {
        let mut line = match action {
            Action::Visit(url) => serde_json::json!({ "address": url.as_str() }),
            Action::Open { path, with } => serde_json::json!({ "path": path, "with": with.id }),
            Action::Browse(path) => serde_json::json!({ "path": path, "with": "files" }),
            Action::Reveal(path) => {
                serde_json::json!({ "path": path, "with": "files", "shown": true })
            }
        };
        if quietly {
            line["quietly"] = true.into();
        }
        self.0
            .state::<Desk>()
            .say(format_args!("would open {line}"));
        Ok(())
    }

    fn run(&self, plan: &saved::Plan) -> Result<String, String> {
        let line = serde_json::to_string(plan).unwrap_or_default();
        self.0.state::<Desk>().say(format_args!("would run {line}"));
        Ok("Under test: nothing ran.".into())
    }
}

#[derive(Default)]
pub struct State {
    system: OnceLock<Box<dyn System>>,
    /// Whether an action is on its way, and when the last began.
    busy: AtomicBool,
    last: Mutex<Option<Instant>>,
    /// What sessions asked for, as far as this app did it.
    pub work: work::Done,
    /// The person's saved actions, for the menu.
    pub listed: Mutex<menu::Listed>,
}

/// Finds the system's side, and lets the main window's page call the three commands, on this
/// install's origin.
pub fn start(app: &AppHandle) -> tauri::Result<()> {
    let desk = app.state::<Desk>();
    let system: Box<dyn System> = if desk.test {
        Box::new(Told(app.clone()))
    } else {
        #[cfg(target_os = "macos")]
        let system = mac::Workspace;
        #[cfg(target_os = "linux")]
        let system = linux::Commands::here();
        Box::new(system)
    };
    let _ = desk.system.system.set(system);
    app.add_capability(
        CapabilityBuilder::new("system")
            .local(false)
            .remote(rules::install_origin(&desk.address))
            .window(MAIN)
            .permission("allow-programs")
            .permission("allow-open-session-folder")
            .permission("allow-show-session-file"),
    )
}

/// Where the page may ask for something to be opened.
#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum Place {
    Editor,
    Terminal,
    Files,
}

impl Place {
    fn of(word: &str) -> Option<Self> {
        match word {
            "editor" => Some(Place::Editor),
            "terminal" => Some(Place::Terminal),
            "files" => Some(Place::Files),
            _ => None,
        }
    }
}

/// What the server says of a session (`DesktopFolderResponse` in src/shared/types.ts).
#[derive(Debug, serde::Deserialize)]
struct Folder {
    folder: PathBuf,
    editor: String,
    terminal: String,
}

impl Folder {
    fn of(folder: &Path, editor: &str, terminal: &str) -> Self {
        Folder {
            folder: folder.into(),
            editor: editor.into(),
            terminal: terminal.into(),
        }
    }
}

/// The program to use: the one chosen in Settings when it is here, else the first of the list that
/// is. The page names it by the same rule (`chosen` in web/src/lib/open-with.ts).
fn chosen<'a>(list: &'a [Program], wanted: &str, system: &dyn System) -> Option<&'a Program> {
    let here = || list.iter().filter(|program| system.has(program));
    here()
        .find(|program| program.id == wanted)
        .or_else(|| here().next())
}

/// The action that opens a session's folder in one of the places.
fn folder_action<'a>(
    folder: &'a Folder,
    place: Place,
    system: &dyn System,
) -> Result<Action<'a>, String> {
    let path = folder.folder.as_path();
    if !path.is_absolute() || !path.is_dir() {
        return Err(format!(
            "Its folder is not there any more: {}",
            path.display()
        ));
    }
    let with = match place {
        Place::Files => return Ok(Action::Browse(path)),
        Place::Editor => chosen(&EDITORS, &folder.editor, system)
            .ok_or("None of the editors Vitrine knows is on this computer.")?,
        Place::Terminal => chosen(&TERMINALS, &folder.terminal, system)
            .ok_or("None of the terminals Vitrine knows is on this computer.")?,
    };
    Ok(Action::Open { path, with })
}

/// The action that opens a file of it in the editor, or shows it in its folder. `path`: from
/// `inside`.
fn file_action<'a>(
    folder: &Folder,
    path: &'a Path,
    place: Place,
    system: &dyn System,
) -> Result<Action<'a>, String> {
    match place {
        Place::Files => Ok(Action::Reveal(path)),
        Place::Editor => Ok(Action::Open {
            path,
            with: chosen(&EDITORS, &folder.editor, system)
                .ok_or("None of the editors Vitrine knows is on this computer.")?,
        }),
        Place::Terminal => Err("Vitrine cannot open it there.".into()),
    }
}

/// A file of a session's folder, by its path from there, with every link followed: a file and
/// nothing else, and inside the folder. None for one that is not there or leads out.
fn inside(folder: &Path, file: &str) -> Option<PathBuf> {
    let file = Path::new(file);
    let plain = |part: Component| matches!(part, Component::Normal(_));
    if !folder.is_absolute() || !file.components().all(plain) {
        return None;
    }
    let folder = folder.canonicalize().ok()?;
    let whole = folder.join(file).canonicalize().ok()?;
    (whole.starts_with(&folder) && whole.is_file()).then_some(whole)
}

/// What a command answers: done, or a sentence for the person.
#[derive(Debug, PartialEq, serde::Serialize)]
pub struct Outcome {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    say: Option<String>,
}

impl From<Result<(), String>> for Outcome {
    fn from(done: Result<(), String>) -> Self {
        Outcome {
            ok: done.is_ok(),
            say: done.err(),
        }
    }
}

/// Runs one, when the page may have it now: the main window's, while the person is in it, one at a
/// time and once a second at most (rules::may_act).
fn act(
    window: &WebviewWindow,
    session: &str,
    run: impl FnOnce(&dyn System, Folder) -> Result<(), String>,
) -> Outcome {
    let desk = window.state::<Desk>();
    let done = (|| {
        // The capability says the same; this holds without it.
        if !is_main_page(window) {
            return Err("Only Vitrine's own page can ask for that.".to_string());
        }
        let state = &desk.system;
        let last = state.last.lock().unwrap().map(|at| at.elapsed());
        if !window.is_focused().unwrap_or(false) {
            return Err("Vitrine opens something only while its window is in front.".into());
        }
        if !rules::may_act(true, last) || state.busy.swap(true, Ordering::SeqCst) {
            return Err("One at a time: try again in a second.".into());
        }
        *state.last.lock().unwrap() = Some(Instant::now());
        let done = asked(&desk, session).and_then(|folder| match state.system.get() {
            Some(system) => run(system.as_ref(), folder),
            None => Err("Nothing can be opened yet.".into()),
        });
        state.busy.store(false, Ordering::SeqCst);
        done
    })();
    if let Err(why) = &done {
        desk.say(format_args!("nothing opened: {why}"));
    }
    done.into()
}

/// A session's folder, asked of the server.
fn asked(desk: &Desk, session: &str) -> Result<Folder, String> {
    if !rules::is_id(session) {
        return Err("That is no session.".into());
    }
    let path = format!("/api/desktop/sessions/{session}/folder");
    proof::ask(&desk.address, desk.data.as_deref(), &path).map_err(|no| no.say().into())
}

#[derive(Debug, serde::Serialize)]
struct Named {
    id: &'static str,
    name: &'static str,
}

/// The programs of the list that are here.
#[derive(Debug, serde::Serialize)]
pub struct Programs {
    editors: Vec<Named>,
    terminals: Vec<Named>,
}

/// Which editors and terminals are on this computer, for the names in the page's menus and in
/// Settings. It takes nothing, and names none but those of the list.
#[tauri::command(async)]
pub fn programs(window: WebviewWindow) -> Option<Programs> {
    if !is_main_page(&window) {
        return None;
    }
    let desk = window.state::<Desk>();
    let system = desk.system.system.get()?;
    let here = |list: &'static [Program]| {
        list.iter()
            .filter(|program| system.has(program))
            .map(|&Program { id, name, .. }| Named { id, name })
            .collect()
    };
    Some(Programs {
        editors: here(&EDITORS),
        terminals: here(&TERMINALS),
    })
}

/// Opens a session's folder: `place` is `editor`, `terminal` or `files`.
#[tauri::command(async)]
pub fn open_session_folder(window: WebviewWindow, session: String, place: String) -> Outcome {
    act(&window, &session, |system, folder| {
        let place = Place::of(&place).ok_or("Vitrine cannot open it there.")?;
        system.carry_out(&folder_action(&folder, place, system)?, false)
    })
}

/// Opens a file of a session's folder in the editor, or shows it in its folder: `file` is its path
/// from there, `place` is `editor` or `files`.
#[tauri::command(async)]
pub fn show_session_file(
    window: WebviewWindow,
    session: String,
    file: String,
    place: String,
) -> Outcome {
    act(&window, &session, |system, folder| {
        let path = inside(&folder.folder, &file)
            .ok_or("That file is not in the session's folder any more.")?;
        let place = Place::of(&place).ok_or("Vitrine cannot open it there.")?;
        let action = file_action(&folder, &path, place, system)?;
        system.carry_out(&action, false)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A computer with these programs.
    struct Has(&'static [&'static str]);

    impl System for Has {
        fn has(&self, program: &Program) -> bool {
            self.0.contains(&program.id)
        }
        fn carry_out(&self, _action: &Action, _quietly: bool) -> Result<(), String> {
            Ok(())
        }
        fn run(&self, _plan: &saved::Plan) -> Result<String, String> {
            unreachable!("nothing here runs a saved action")
        }
    }

    struct Temp(PathBuf);

    impl Temp {
        fn new(name: &str) -> Self {
            let folder = format!("vitrine-inside-{}-{name}", std::process::id());
            let folder = std::env::temp_dir().join(folder);
            let _ = std::fs::remove_dir_all(&folder);
            std::fs::create_dir_all(folder.join("shop/src")).unwrap();
            Temp(folder.canonicalize().unwrap())
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn folder(at: &Path, editor: &str, terminal: &str) -> Folder {
        Folder::of(at, editor, terminal)
    }

    #[test]
    fn the_program_chosen_is_used_when_it_is_here_and_else_the_first_that_is() {
        let id = |wanted, has| chosen(&EDITORS, wanted, &Has(has)).map(|program| program.id);
        assert_eq!(id("zed", &["vscode", "zed"]), Some("zed"));
        assert_eq!(id("auto", &["zed", "vscode"]), Some("vscode"));
        assert_eq!(id("cursor", &["zed"]), Some("zed"));
        // A word that is no id of the list starts nothing.
        assert_eq!(id("/bin/sh", &["/bin/sh"]), None);
        assert_eq!(id("zed", &[]), None);
    }

    #[test]
    fn a_folder_opens_in_one_of_three_places() {
        let temp = Temp::new("places");
        let shop = temp.0.join("shop");
        let said = folder(&shop, "zed", "auto");
        let here = Has(&["vscode", "zed", "terminal", "kitty"]);
        let with = |place| match folder_action(&said, place, &here) {
            Ok(Action::Open { path, with }) if path == shop => Some(with.id),
            _ => None,
        };
        assert_eq!(with(Place::Editor), Some("zed"));
        assert_eq!(with(Place::Terminal), Some("terminal"));
        let files = folder_action(&said, Place::Files, &Has(&[]));
        assert_eq!(files, Ok(Action::Browse(&shop)));
        assert!(folder_action(&said, Place::Editor, &Has(&["kitty"])).is_err());
        for word in ["", "Editor", "vscode", "/bin/sh"] {
            assert_eq!(Place::of(word), None, "{word}");
        }
    }

    #[test]
    fn no_folder_that_is_gone_is_a_file_or_is_not_whole() {
        let temp = Temp::new("gone");
        let file = temp.0.join("shop/a.command");
        std::fs::write(&file, "echo").unwrap();
        for path in [temp.0.join("gone"), file, "shop".into(), PathBuf::new()] {
            let said = folder(&path, "auto", "auto");
            assert!(folder_action(&said, Place::Files, &Has(&[])).is_err());
        }
    }

    #[test]
    fn a_file_is_one_of_the_folder_with_its_links_followed() {
        let temp = Temp::new("files");
        let shop = temp.0.join("shop");
        std::fs::write(shop.join("src/my \"cart\".ts"), "").unwrap();
        std::fs::write(temp.0.join("secret"), "").unwrap();
        let link = |to: &Path, name: &str| std::os::unix::fs::symlink(to, shop.join(name)).unwrap();
        link(&temp.0.join("secret"), "out");
        link(&temp.0, "up");
        link(&shop.join("src"), "within");
        let found = shop.join("src/my \"cart\".ts");
        assert_eq!(inside(&shop, "src/my \"cart\".ts"), Some(found.clone()));
        assert_eq!(inside(&shop, "within/my \"cart\".ts"), Some(found.clone()));
        for file in [
            "out",
            "up/secret",
            "../secret",
            "src/../../secret",
            "./src/my \"cart\".ts",
            temp.0.join("secret").to_str().unwrap(),
            found.to_str().unwrap(),
            "src",
            "gone.ts",
            "",
        ] {
            assert_eq!(inside(&shop, file), None, "{file}");
        }
        assert_eq!(inside(Path::new("shop"), "src"), None);
    }

    #[test]
    fn an_outcome_is_done_or_a_sentence() {
        let json = |done: Result<(), String>| serde_json::to_string(&Outcome::from(done)).unwrap();
        assert_eq!(json(Ok(())), r#"{"ok":true}"#);
        assert_eq!(json(Err("Gone.".into())), r#"{"ok":false,"say":"Gone."}"#);
    }
}

//! What a session asked for and the server says is allowed, and the saved actions the person starts on
//! a page, done here in the app's own process (docs/desktop.md, "What a session may ask for"). The server's status only counts such work. The
//! app then takes one piece at a time, with the server's proof (proof.rs), reads it into the actions
//! of this file and refuses what it does not know, checks every argument again, does it without the
//! keyboard, and says what came of it. Nothing is done twice, whatever the server says.
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, Url};

use super::saved::{On, Saved};
use super::{file_action, folder_action, inside, Action, Folder, Place, System};
use crate::service::{self, Word};
use crate::waiting::Seen;
use crate::{proof, rules, Desk};

const CLAIM: &str = "/api/desktop/work/claim";
/// The most pieces done after one look at the server; the next look takes the rest.
const AT_ONCE: usize = 5;

/// One piece, as `DesktopWork` in src/shared/types.ts spells it. A field or an action this app does
/// not know makes it no work at all.
#[derive(Debug, PartialEq, serde::Deserialize)]
#[serde(tag = "action", rename_all = "kebab-case", deny_unknown_fields)]
enum Work {
    OpenUrl {
        id: String,
        address: String,
    },
    OpenFolder {
        id: String,
        place: Place,
        folder: PathBuf,
        editor: String,
        terminal: String,
    },
    ShowFile {
        id: String,
        place: Place,
        file: String,
        folder: PathBuf,
        editor: String,
        terminal: String,
    },
    /// A saved action, with its values beside its text.
    Run(Saved),
}

/// What came of a piece.
#[derive(Debug, PartialEq)]
enum End {
    /// With what a saved action answered.
    Done(Option<String>),
    /// A sentence for the person and the session.
    Failed(String),
    /// This app or this desktop has no such action.
    NotHere,
}

impl End {
    fn word(&self) -> &'static str {
        match self {
            End::Done(_) => "done",
            End::Failed(_) => "failed",
            End::NotHere => "not-here",
        }
    }

    fn say(&self) -> Option<&str> {
        match self {
            End::Done(_) => None,
            End::Failed(why) => Some(why),
            End::NotHere => Some("This desktop app does not know that action: update it."),
        }
    }

    fn output(&self) -> Option<&str> {
        match self {
            End::Done(output) => output.as_deref(),
            _ => None,
        }
    }
}

/// An address as it is opened: `http` or `https`, no user name, and never this install's own, where
/// a page would be the person's. The server checked the same.
fn address(text: &str, own: &Url) -> Result<Url, String> {
    let url = Url::parse(text).map_err(|_| "That is no whole address.".to_string())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none_or(str::is_empty) {
        return Err("Only an http or https address is opened.".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("An address with a user name is not opened.".into());
    }
    if url.port_or_known_default() == own.port_or_known_default() {
        return Err("Vitrine's own address is not opened for a session.".into());
    }
    Ok(url)
}

/// Does one, with every argument checked here once more.
fn run(work: &Work, own: &Url, system: &dyn System) -> Result<Option<String>, String> {
    let opened = match work {
        Work::Run(saved) => {
            let answer = system.run(&saved.plan(On::HERE)?)?;
            return Ok(Some(answer).filter(|answer| !answer.is_empty()));
        }
        Work::OpenUrl { address: text, .. } => {
            system.carry_out(&Action::Visit(&address(text, own)?), true)
        }
        Work::OpenFolder {
            place,
            folder,
            editor,
            terminal,
            ..
        } => {
            let folder = Folder::of(folder, editor, terminal);
            system.carry_out(&folder_action(&folder, *place, system)?, true)
        }
        Work::ShowFile {
            place,
            file,
            folder,
            editor,
            terminal,
            ..
        } => {
            let folder = Folder::of(folder, editor, terminal);
            let path = inside(&folder.folder, file)
                .ok_or("That file is not in the session's folder any more.")?;
            system.carry_out(&file_action(&folder, &path, *place, system)?, true)
        }
    };
    opened.map(|()| None)
}

#[derive(Default)]
pub struct Done {
    /// Whether pieces are being done now.
    busy: AtomicBool,
    /// The ids of all this app took since it started.
    taken: Mutex<HashSet<String>>,
}

impl Done {
    /// Whether this one is new here; it is not from then on.
    fn takes(&self, id: &str) -> bool {
        self.taken.lock().unwrap().insert(id.into())
    }

    /// A claimed piece, done, with its id; None when it is none, or was done before.
    fn carry_out(
        &self,
        work: &serde_json::Value,
        own: &Url,
        system: &dyn System,
    ) -> Option<(String, End)> {
        let id = work.get("id")?.as_str().filter(|id| rules::is_id(id))?;
        if !self.takes(id) {
            return None;
        }
        let end = match serde_json::from_value::<Work>(work.clone()) {
            Err(_) => End::NotHere,
            Ok(work) => match run(&work, own, system) {
                Ok(output) => End::Done(output),
                Err(why) => End::Failed(why),
            },
        };
        Some((id.into(), end))
    }
}

/// The server's answer to a claim (`DesktopWorkResponse`): one piece, or none.
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Claimed {
    work: Option<serde_json::Value>,
}

/// After each look at the server: when it says that something allowed waits, takes and does it, one
/// piece after the other, on a thread of its own so that a slow program holds up no look.
pub fn step(app: &AppHandle, seen: &Seen) {
    let Seen::Now(now) = seen else { return };
    let desk = app.state::<Desk>();
    if now.work == 0 || desk.system.work.busy.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    let count = now.work.min(AT_ONCE);
    std::thread::spawn(move || {
        let desk = app.state::<Desk>();
        for _ in 0..count {
            if !one(&app, &desk) {
                break;
            }
        }
        desk.system.work.busy.store(false, Ordering::SeqCst);
        desk.look_now();
    });
}

/// Takes and does one; false when there was none.
fn one(app: &AppHandle, desk: &Desk) -> bool {
    // Before the claim: what is claimed is never handed out again.
    let Some(system) = desk.system.system.get() else {
        return false;
    };
    let work = match proof::claim::<Claimed>(&desk.address, desk.data.as_deref(), CLAIM) {
        Ok(Claimed { work: Some(work) }) => work,
        Ok(Claimed { work: None }) => return false,
        Err(no) => {
            desk.say(format_args!("no work taken: {}", no.say()));
            return false;
        }
    };
    let keyboard = Keyboard::now(&work);
    let Some((id, end)) = desk
        .system
        .work
        .carry_out(&work, &desk.address, system.as_ref())
    else {
        desk.say(format_args!("work passed over"));
        return true;
    };
    keyboard.give_back(app);
    let word = Word::Did {
        id: &id,
        outcome: end.word(),
        say: end.say(),
        output: end.output(),
    };
    let told = service::tell(&desk.address, desk.data.as_deref(), word, service::LIMIT);
    desk.say(format_args!("work {} told {told}", end.word()));
    true
}

/// The program with the keyboard before Finder shows a file: the system has no way to show one that
/// leaves the keyboard where it is, so it is handed back.
struct Keyboard {
    #[cfg(target_os = "macos")]
    held: Option<crate::front::Program>,
}

impl Keyboard {
    #[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
    fn now(work: &serde_json::Value) -> Self {
        Keyboard {
            #[cfg(target_os = "macos")]
            held: (work["action"] == "show-file" && work["place"] == "files")
                .then(crate::front::Program::in_front)
                .flatten(),
        }
    }

    #[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
    fn give_back(self, app: &AppHandle) {
        #[cfg(target_os = "macos")]
        if let Some(program) = self.held.filter(|program| program.runs()) {
            // Finder comes forward a moment after it was asked.
            std::thread::sleep(std::time::Duration::from_millis(400));
            program.activate(app);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::super::programs::Program;
    use super::super::saved::Plan;
    use super::*;

    /// A computer with two editors and a terminal, which writes down what it is asked to do.
    #[derive(Default)]
    struct Told(Mutex<Vec<String>>);

    impl System for Told {
        fn has(&self, program: &Program) -> bool {
            ["vscode", "zed", "terminal"].contains(&program.id)
        }
        fn carry_out(&self, action: &Action, quietly: bool) -> Result<(), String> {
            assert!(quietly, "a session's request took the keyboard");
            let line = match action {
                Action::Visit(url) => format!("visit {url}"),
                Action::Open { path, with } => format!("{} {}", with.id, path.display()),
                Action::Browse(path) => format!("browse {}", path.display()),
                Action::Reveal(path) => format!("reveal {}", path.display()),
            };
            self.0.lock().unwrap().push(line);
            Ok(())
        }
        fn run(&self, plan: &Plan) -> Result<String, String> {
            let line = serde_json::to_string(plan).unwrap();
            self.0.lock().unwrap().push(format!("run {line}"));
            Ok("hello".into())
        }
    }

    fn own() -> Url {
        Url::parse("http://localhost:4747/").unwrap()
    }

    /// What came of these pieces, one after the other, and what was done.
    fn does(pieces: &[serde_json::Value]) -> (Vec<Option<End>>, Vec<String>) {
        let (done, system) = (Done::default(), Told::default());
        let ends = pieces
            .iter()
            .map(|work| Some(done.carry_out(work, &own(), &system)?.1))
            .collect();
        (ends, system.0.into_inner().unwrap())
    }

    struct Shop(PathBuf);

    impl Shop {
        fn new(name: &str) -> Self {
            let folder = format!("vitrine-work-{}-{name}", std::process::id());
            let folder = std::env::temp_dir().join(folder);
            let _ = std::fs::remove_dir_all(&folder);
            std::fs::create_dir_all(folder.join("shop")).unwrap();
            std::fs::write(folder.join("shop/cart.command"), "").unwrap();
            std::fs::write(folder.join("secret"), "").unwrap();
            Shop(folder.canonicalize().unwrap())
        }
        fn folder(&self) -> PathBuf {
            self.0.join("shop")
        }
    }

    impl Drop for Shop {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn page(id: &str, address: &str) -> serde_json::Value {
        serde_json::json!({ "id": id, "action": "open-url", "address": address })
    }

    #[test]
    fn a_piece_is_done_once_whatever_the_server_says() {
        let twice = [
            page("w1", "http://localhost:5173/"),
            page("w1", "http://localhost:5173/"),
        ];
        let (ends, did) = does(&twice);
        assert_eq!(ends, [Some(End::Done(None)), None]);
        assert_eq!(did, ["visit http://localhost:5173/"]);
    }

    #[test]
    fn a_folder_and_a_file_open_in_the_places_of_their_action() {
        let shop = Shop::new("places");
        let folder = shop.folder();
        let at = |id: &str, action: &str, place: &str| {
            serde_json::json!({ "id": id, "action": action, "place": place,
                "folder": folder, "editor": "zed", "terminal": "auto" })
        };
        let file = |id: &str, place: &str, file: &str| {
            let mut work = at(id, "show-file", place);
            work["file"] = file.into();
            work
        };
        let (ends, did) = does(&[
            at("a", "open-folder", "editor"),
            at("b", "open-folder", "terminal"),
            at("c", "open-folder", "files"),
            file("d", "editor", "cart.command"),
            file("e", "files", "cart.command"),
            file("f", "terminal", "cart.command"),
            file("g", "editor", "../secret"),
            file("h", "files", Path::new("/etc/hosts").to_str().unwrap()),
        ]);
        let done = |end: &Option<End>| *end == Some(End::Done(None));
        assert!(ends[..5].iter().all(done), "{ends:?}");
        assert!(!ends[5..].iter().any(done), "{ends:?}");
        let (whole, cart) = (folder.display(), folder.join("cart.command"));
        let cart = cart.display();
        assert_eq!(
            did,
            [
                format!("zed {whole}"),
                format!("terminal {whole}"),
                format!("browse {whole}"),
                format!("zed {cart}"),
                format!("reveal {cart}"),
            ]
        );
    }

    #[test]
    fn a_saved_action_is_run_once_and_its_answer_goes_back() {
        let saved = |session: bool, text: &str| {
            serde_json::json!({ "id": "r1", "action": "run", "kind": "command", "text": text,
                "args": [{ "name": "x", "type": "text", "value": "a b" }], "session": session })
        };
        let say = "/usr/bin/say\n{x}";
        let (ends, did) = does(&[saved(true, say), saved(true, say)]);
        assert_eq!(ends, [Some(End::Done(Some("hello".into()))), None]);
        assert_eq!(did, [r#"run {"program":"/usr/bin/say","words":["a b"]}"#]);
        // What types into other programs is the person's own business alone.
        let (ends, did) = does(&[saved(true, "xdotool\nkey\n{x}")]);
        assert!(matches!(ends[..], [Some(End::Failed(_))]), "{ends:?}");
        assert!(did.is_empty());
        assert_eq!(does(&[saved(false, "xdotool\nkey\n{x}")]).1.len(), 1);
        // One field too many, a kind or a type it does not know: nothing is run.
        for (field, value) in [
            ("shell", serde_json::json!(true)),
            ("kind", "bash".into()),
            ("session", serde_json::Value::Null),
            (
                "args",
                serde_json::json!([{ "name": "x", "type": "code", "value": "a" }]),
            ),
        ] {
            let mut odd = saved(false, "say\n{x}");
            odd[field] = value;
            assert_eq!(does(&[odd]), (vec![Some(End::NotHere)], vec![]), "{field}");
        }
    }

    #[test]
    fn what_this_app_does_not_know_is_not_done() {
        let page = |more: serde_json::Value| {
            let mut work = page("x", "http://localhost:5173/");
            for (key, value) in more.as_object().unwrap() {
                work[key] = value.clone();
            }
            work
        };
        for odd in [
            page(serde_json::json!({ "action": "run-script" })),
            page(serde_json::json!({ "action": "keystroke" })),
            page(serde_json::json!({ "with": "/bin/sh" })),
            page(serde_json::json!({ "address": 7 })),
            serde_json::json!({ "id": "x", "action": "open-folder", "place": "/bin/sh",
                "folder": "/", "editor": "auto", "terminal": "auto" }),
        ] {
            assert_eq!(does(&[odd]), (vec![Some(End::NotHere)], vec![]));
        }
        // Without an id there is nobody to tell.
        for none in [
            serde_json::json!({}),
            page(serde_json::json!({ "id": "../x" })),
        ] {
            assert_eq!(does(&[none]), (vec![None], vec![]));
        }
    }

    #[test]
    fn an_address_is_checked_here_too() {
        for no in [
            "file:///etc/hosts",
            "javascript:alert(1)",
            "vitrine://open",
            "https://me@example.com/",
            "https://me:pw@example.com/",
            "http://localhost:4747/",
            "http://127.0.0.1:4747/s/x",
            "http://any.example:4747/",
            "localhost",
        ] {
            assert!(address(no, &own()).is_err(), "{no}");
            let (ends, did) = does(&[page("n", no)]);
            assert!(matches!(ends[..], [Some(End::Failed(_))]), "{no}");
            assert!(did.is_empty(), "{no}");
        }
        assert!(address("https://example.com/a?b=c#d", &own()).is_ok());
    }
}

//! The person's saved actions (docs/desktop.md, "Saved actions"): an AppleScript, a JavaScript for
//! Automation, a Shortcut, a D-Bus call or a command, run in a program of its own. The text comes
//! from the server with its proof (work.rs), and the values beside it: a value is a word of the
//! program's own, a typed D-Bus value or a file, never a part of the text, and no shell reads any of
//! it. `Plan` says what will be started, and is all that the tests look at.
use std::ffi::{OsStr, OsString};
use std::fs::OpenOptions;
use std::io::{Read, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::Url;

/// How long one may run.
const LIMIT: Duration = Duration::from_secs(60);
/// The most of its answer that is kept.
const OUTPUT: usize = 64 * 1024;
/// How long a pipe is listened to once its program ended: another it started may hold it open.
const AFTER: Duration = Duration::from_millis(500);

/// What types or clicks in other programs is run for the person alone; the server offers none to a
/// session (src/core/saved-actions.ts has the same words).
const HANDS: [&str; 10] = [
    "keystroke",
    "key code",
    "keycode",
    "axpress",
    "cgevent",
    "cliclick",
    "xdotool",
    "ydotool",
    "wtype",
    "remotedesktop",
];
/// The same, only beside System Events.
const HANDS_BESIDE: [&str; 3] = ["click", "perform action", "actions["];

fn types_or_clicks(text: &str) -> bool {
    let text = text.to_lowercase();
    let has = |words: &[&str]| words.iter().any(|word| text.contains(word));
    has(&HANDS) || (text.contains("system events") && has(&HANDS_BESIDE))
}

#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Kind {
    Applescript,
    Jxa,
    Shortcut,
    Dbus,
    Command,
}

#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Type {
    Text,
    Number,
    YesNo,
    Path,
    FileUrl,
}

#[derive(Debug, PartialEq, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Arg {
    name: String,
    #[serde(rename = "type")]
    of: Type,
    value: String,
}

/// One to run, as `SavedWork` in src/shared/types.ts spells it.
#[derive(Debug, PartialEq, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Saved {
    #[allow(dead_code)]
    id: String,
    kind: Kind,
    text: String,
    args: Vec<Arg>,
    /// A session asked for it, and not the person.
    session: bool,
}

/// The computers there are.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum On {
    Mac,
    Linux,
}

impl On {
    pub const HERE: On = if cfg!(target_os = "macos") {
        On::Mac
    } else {
        On::Linux
    };
}

/// A program as it will be started.
#[derive(Debug, Default, PartialEq, serde::Serialize)]
pub struct Plan {
    program: String,
    words: Vec<String>,
    /// What it reads on standard input: a script.
    #[serde(skip_serializing_if = "Option::is_none")]
    input: Option<String>,
    /// It takes and gives by files (`-i`, `-o`), as `shortcuts` does; what the first one holds.
    #[serde(skip_serializing_if = "Option::is_none")]
    files: Option<Files>,
}

#[derive(Debug, Default, PartialEq, serde::Serialize)]
struct Files {
    #[serde(skip_serializing_if = "Option::is_none")]
    given: Option<String>,
}

impl Arg {
    /// The value as a word, checked here once more.
    fn word(&self) -> Result<String, String> {
        let value = self.value.as_str();
        let digits = value.strip_prefix('-').unwrap_or(value);
        let good = !value.contains('\0')
            && match self.of {
                Type::Text => true,
                Type::Number => {
                    (1..=15).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit())
                }
                Type::YesNo => matches!(value, "yes" | "no"),
                Type::Path | Type::FileUrl => Path::new(value).is_absolute(),
            };
        if !good {
            return Err(format!("Its input {} is not what it takes.", self.name));
        }
        if self.of != Type::FileUrl {
            return Ok(value.into());
        }
        Url::from_file_path(value)
            .map(String::from)
            .map_err(|()| format!("Its input {} is no path.", self.name))
    }

    /// The value as D-Bus's own text for one, whole and typed: a text can hold anything and is still
    /// one text.
    fn typed(&self) -> Result<String, String> {
        let word = self.word()?;
        match self.of {
            Type::YesNo => Ok((word == "yes").to_string()),
            Type::Number if word.starts_with('-') => {
                Err(format!("Its input {} cannot be below zero.", self.name))
            }
            Type::Number => Ok(word),
            Type::Text | Type::Path | Type::FileUrl => Ok(quoted(&word)),
        }
    }
}

/// A text as GVariant writes one.
fn quoted(text: &str) -> String {
    let mut out = String::from("'");
    for each in text.chars() {
        match each {
            '\'' | '\\' => out.extend(['\\', each]),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            '\r' => out.push_str("\\r"),
            each if each.is_control() => out.push_str(&format!("\\u{:04x}", each as u32)),
            each => out.push(each),
        }
    }
    out.push('\'');
    out
}

impl Saved {
    /// What will be started for it on such a computer, or a sentence why nothing is.
    pub fn plan(&self, on: On) -> Result<Plan, String> {
        if self.session && types_or_clicks(&self.text) {
            return Err(
                "It types or clicks in other programs, which is never done for a session.".into(),
            );
        }
        let only = |here: On, what: &str, wher: &str| {
            (on == here)
                .then_some(())
                .ok_or_else(|| format!("{what} runs on {wher} only."))
        };
        match self.kind {
            Kind::Applescript => {
                only(On::Mac, "An AppleScript", "a Mac")?;
                self.script(&["-"])
            }
            Kind::Jxa => {
                only(On::Mac, "A JavaScript for Automation", "a Mac")?;
                self.script(&["-l", "JavaScript", "-"])
            }
            Kind::Shortcut => {
                only(On::Mac, "A Shortcut", "a Mac")?;
                self.shortcut()
            }
            Kind::Dbus => {
                only(On::Linux, "A D-Bus call", "Linux")?;
                self.call()
            }
            Kind::Command => self.command(),
        }
    }

    /// The script on standard input. After the `-` that says so, nothing is an option.
    fn script(&self, before: &[&str]) -> Result<Plan, String> {
        let mut words: Vec<String> = before.iter().map(|word| word.to_string()).collect();
        for arg in &self.args {
            words.push(arg.word()?);
        }
        Ok(Plan {
            program: "/usr/bin/osascript".into(),
            words,
            input: Some(self.text.clone()),
            files: None,
        })
    }

    /// One input is the Shortcut's own; more come as a dictionary.
    fn shortcut(&self) -> Result<Plan, String> {
        let name = self.text.trim();
        if name.is_empty() || name.starts_with('-') || name.contains(char::is_control) {
            return Err("That is no name of a Shortcut.".into());
        }
        let given = match self.args.as_slice() {
            [] => None,
            [one] => Some(one.word()?),
            many => {
                let mut dictionary = serde_json::Map::new();
                for arg in many {
                    dictionary.insert(arg.name.clone(), arg.word()?.into());
                }
                Some(serde_json::Value::from(dictionary).to_string())
            }
        };
        Ok(Plan {
            program: "/usr/bin/shortcuts".into(),
            words: vec!["run".into(), name.into()],
            input: None,
            files: Some(Files { given }),
        })
    }

    /// The input a line is, when it is one and nothing else.
    fn input(&self, line: &str) -> Option<&Arg> {
        let name = line.strip_prefix('{')?.strip_suffix('}')?;
        self.args.iter().find(|arg| arg.name == name)
    }

    fn call(&self) -> Result<Plan, String> {
        let lines: Vec<&str> = self.text.lines().collect();
        let [bus @ ("session" | "system"), name, path, method, values @ ..] = lines.as_slice()
        else {
            return Err("That is no D-Bus call.".into());
        };
        if [name, path, method].iter().any(|it| it.starts_with('-')) {
            return Err("That is no D-Bus call.".into());
        }
        let mut words: Vec<String> = ["call", &format!("--{bus}"), "--timeout", "50"]
            .iter()
            .chain(&["--dest", name, "--object-path", path, "--method", method])
            .map(|word| word.to_string())
            .collect();
        for line in values {
            let listed = line
                .strip_prefix('[')
                .and_then(|line| line.strip_suffix(']'))
                .and_then(|line| self.input(line));
            words.push(match (self.input(line), listed) {
                (Some(arg), _) => arg.typed()?,
                (_, Some(arg)) => format!("[{}]", arg.typed()?),
                _ if line.starts_with('-') => return Err("That is no D-Bus value.".into()),
                _ => line.to_string(),
            });
        }
        Ok(Plan {
            program: "/usr/bin/gdbus".into(),
            words,
            ..Plan::default()
        })
    }

    fn command(&self) -> Result<Plan, String> {
        let mut lines = self.text.lines();
        let program = lines.next().unwrap_or_default();
        if program.is_empty() || self.input(program).is_some() {
            return Err("It names no program.".into());
        }
        if self.session && !program.starts_with('/') {
            // Which one a name leads to is not for a session to say.
            return Err("For a session a program is named by its whole path.".into());
        }
        let mut words = vec![];
        for line in lines {
            let Some(arg) = self.input(line) else {
                words.push(line.to_string());
                continue;
            };
            let word = arg.word()?;
            if word.starts_with('-') {
                // It would be an option of the program's.
                return Err(format!("Its input {} cannot begin with a minus.", arg.name));
            }
            words.push(word);
        }
        Ok(Plan {
            program: program.into(),
            words,
            ..Plan::default()
        })
    }
}

/// Where a command that is only a name is looked for: first where no program of this account can put
/// one, so that none takes the place of the system's; then this app's own PATH, which is short when
/// it was started from the Dock, and the usual places.
fn folders() -> Vec<PathBuf> {
    folders_in(
        &std::env::var_os("PATH").unwrap_or_default(),
        std::env::var_os("HOME"),
    )
}

fn folders_in(path: &OsStr, home: Option<OsString>) -> Vec<PathBuf> {
    let home = home.map(|home| PathBuf::from(home).join(".local/bin"));
    let systems = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"].map(PathBuf::from);
    let usual = ["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from);
    let mut found: Vec<PathBuf> = vec![];
    for folder in systems
        .into_iter()
        .chain(std::env::split_paths(path))
        .chain(home)
        .chain(usual)
    {
        if folder.is_absolute() && !found.contains(&folder) {
            found.push(folder);
        }
    }
    found
}

fn find(program: &str, folders: &[PathBuf]) -> Result<PathBuf, String> {
    let runs = |file: &PathBuf| {
        let about = std::fs::metadata(file);
        about.is_ok_and(|it| it.is_file() && it.permissions().mode() & 0o111 != 0)
    };
    let found = if program.contains('/') {
        Some(PathBuf::from(program)).filter(|file| file.is_absolute() && runs(file))
    } else {
        folders.iter().map(|folder| folder.join(program)).find(runs)
    };
    found.ok_or_else(|| format!("There is no program {program} here."))
}

/// What a program is told of its surroundings: what a desktop's programs need, and nothing of a
/// session, a token or another tool that happens to be in this app's own.
const KEPT: [&str; 20] = [
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "TMPDIR",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XAUTHORITY",
    "DBUS_SESSION_BUS_ADDRESS",
    "XDG_RUNTIME_DIR",
    "XDG_CURRENT_DESKTOP",
    "XDG_SESSION_TYPE",
    "XDG_DATA_HOME",
    "XDG_DATA_DIRS",
    "XDG_CONFIG_HOME",
    "XDG_CONFIG_DIRS",
    "__CF_USER_TEXT_ENCODING",
];

/// The variables handed on, from those there are.
fn surroundings(var: impl Fn(&str) -> Option<OsString>) -> Vec<(&'static str, OsString)> {
    let mut kept: Vec<_> = KEPT
        .into_iter()
        .filter_map(|name| Some((name, var(name)?)))
        .collect();
    // An app started from the Dock has no language, and a script's answer would lose its letters.
    if !kept
        .iter()
        .any(|(name, _)| name.starts_with('L') && *name != "LOGNAME")
    {
        kept.push(("LC_CTYPE", "UTF-8".into()));
    }
    kept
}

/// A folder of this app's own for the files of one run, gone with it.
struct Own(PathBuf);

impl Own {
    fn new() -> std::io::Result<Self> {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let name = format!(
            "vitrine-action-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        );
        let folder = std::env::temp_dir().join(name);
        // What one of an app that crashed left, whose number came round again.
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::DirBuilder::new().mode(0o700).create(&folder)?;
        Ok(Own(folder))
    }

    /// A file that only this account reads.
    fn file(&self, name: &str, holds: &str) -> std::io::Result<PathBuf> {
        let path = self.0.join(name);
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)?;
        file.write_all(holds.as_bytes())?;
        Ok(path)
    }
}

impl Drop for Own {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Reads one of a program's pipes to its end and keeps the first of it, so that a program that says
/// much is not held up.
struct Heard {
    said: Arc<Mutex<Vec<u8>>>,
    ended: Receiver<()>,
}

impl Heard {
    fn of(mut pipe: impl Read + Send + 'static) -> Self {
        let said = Arc::new(Mutex::new(Vec::new()));
        let (ends, ended) = channel();
        let keeps = said.clone();
        std::thread::spawn(move || {
            let mut part = [0; 4096];
            while let Ok(count @ 1..) = pipe.read(&mut part) {
                let mut kept = keeps.lock().unwrap();
                let room = OUTPUT - kept.len();
                kept.extend_from_slice(&part[..count.min(room)]);
            }
            let _ = ends.send(());
        });
        Heard { said, ended }
    }

    fn text(&self) -> String {
        let _ = self.ended.recv_timeout(AFTER);
        let said = self.said.lock().unwrap();
        String::from_utf8_lossy(&said).trim_end().to_string()
    }
}

/// Ends the program and all it started.
fn stop(child: &mut Child) {
    // SAFETY: a signal to the group that was made for this child, which is not waited for yet.
    unsafe { libc::kill(-(child.id() as i32), libc::SIGKILL) };
    let _ = child.kill();
    let _ = child.wait();
}

/// Why it failed, in a sentence, from what it said.
fn failure(said: &str, end: &str) -> String {
    if said.contains("(-1743)") {
        return "macOS did not let Vitrine control that program. Allow it in System Settings, Privacy & Security, Automation, and run it again.".into();
    }
    let line = said
        .lines()
        .rev()
        .find(|line| !line.trim().is_empty())
        .unwrap_or_default();
    // osascript puts where in the script before what went wrong.
    let line = line
        .rsplit_once("execution error: ")
        .map_or(line, |it| it.1);
    match line.trim() {
        "" => format!("It ended without a word ({end})."),
        line => line.chars().take(300).collect(),
    }
}

impl Plan {
    /// Starts it, waits for its end and says what it answered, or why it did not.
    pub fn start(&self) -> Result<String, String> {
        self.within(LIMIT, &folders())
    }

    fn within(&self, limit: Duration, folders: &[PathBuf]) -> Result<String, String> {
        let program = find(&self.program, folders)?;
        let sentence = |error: std::io::Error| format!("It did not start: {error}");
        let mut child = Command::new(program);
        child.args(&self.words);
        let own = self.files.as_ref().map(|_| Own::new()).transpose();
        let own = own.map_err(sentence)?;
        let mut answer = None;
        if let (Some(own), Some(files)) = (&own, &self.files) {
            if let Some(given) = &files.given {
                child
                    .arg("-i")
                    .arg(own.file("input.txt", given).map_err(sentence)?);
            }
            let path = own.0.join("answer.txt");
            child.arg("-o").arg(&path);
            answer = Some(path);
        }
        let home = std::env::var_os("HOME").map(PathBuf::from);
        child
            .current_dir(home.filter(|home| home.is_dir()).unwrap_or("/".into()))
            .env_clear()
            .envs(surroundings(|name| std::env::var_os(name)))
            .env("PATH", std::env::join_paths(folders).unwrap_or_default())
            .stdin(if self.input.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .process_group(0);
        let mut child = child.spawn().map_err(sentence)?;
        if let (Some(mut pipe), Some(input)) = (child.stdin.take(), self.input.clone()) {
            // One that reads none of it holds up nobody.
            std::thread::spawn(move || pipe.write_all(input.as_bytes()));
        }
        let out = child.stdout.take().map(Heard::of);
        let wrong = child.stderr.take().map(Heard::of);
        let until = Instant::now() + limit;
        let end = loop {
            match child.try_wait() {
                Ok(Some(end)) => break end,
                Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(30)),
                Ok(None) => {
                    stop(&mut child);
                    let seconds = limit.as_secs();
                    return Err(format!("It ran for {seconds} seconds and was stopped."));
                }
                Err(error) => {
                    stop(&mut child);
                    return Err(sentence(error));
                }
            }
        };
        let text = |heard: Option<Heard>| heard.map(|it| it.text()).unwrap_or_default();
        if !end.success() {
            return Err(failure(&text(wrong), &end.to_string()));
        }
        let Some(answer) = answer else {
            return Ok(text(out));
        };
        // A Shortcut that answers nothing leaves no file.
        let mut said = vec![];
        if let Ok(file) = std::fs::File::open(answer) {
            let _ = file.take(OUTPUT as u64).read_to_end(&mut said);
        }
        Ok(String::from_utf8_lossy(&said).trim_end().to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What no value may ever do is try to end the text it stands in.
    const NASTY: &str = "-e \"'\\ $(id)\n`id`; & {x} é";

    fn saved(kind: &str, text: &str, args: &[(&str, &str, &str)]) -> Saved {
        let args: Vec<_> = args
            .iter()
            .map(
                |(name, of, value)| serde_json::json!({ "name": name, "type": of, "value": value }),
            )
            .collect();
        serde_json::from_value(serde_json::json!({
            "id": "r1", "kind": kind, "text": text, "args": args, "session": false,
        }))
        .unwrap()
    }

    #[test]
    fn a_script_is_what_it_was_and_its_values_come_after_it() {
        let text = "on run argv\nreturn item 1 of argv\nend run";
        let plan = saved(
            "applescript",
            text,
            &[("x", "text", NASTY), ("n", "number", "-3")],
        )
        .plan(On::Mac)
        .unwrap();
        assert_eq!(plan.program, "/usr/bin/osascript");
        assert_eq!(plan.words, ["-", NASTY, "-3"]);
        assert_eq!(plan.input.as_deref(), Some(text));
        let plan = saved("jxa", "function run(argv) {}", &[("y", "yes-no", "yes")])
            .plan(On::Mac)
            .unwrap();
        assert_eq!(plan.words, ["-l", "JavaScript", "-", "yes"]);
    }

    #[test]
    fn a_shortcut_gets_its_input_by_a_file() {
        let plan = |args| {
            saved("shortcut", "Set a Focus", args)
                .plan(On::Mac)
                .unwrap()
        };
        let given = |plan: Plan| plan.files.unwrap().given;
        assert_eq!(plan(&[]).words, ["run", "Set a Focus"]);
        assert_eq!(given(plan(&[])), None);
        let one = plan(&[("x", "text", NASTY)]);
        assert_eq!(one.words, ["run", "Set a Focus"]);
        assert_eq!(given(one).as_deref(), Some(NASTY));
        let two = given(plan(&[("x", "text", NASTY), ("n", "number", "3")])).unwrap();
        let two: serde_json::Value = serde_json::from_str(&two).unwrap();
        assert_eq!(two, serde_json::json!({ "x": NASTY, "n": "3" }));
        assert!(saved("shortcut", "--help", &[]).plan(On::Mac).is_err());
    }

    #[test]
    fn a_dbus_call_gets_typed_values() {
        let text = "session\norg.x.Files\n/org/x\norg.x.Files.Show\n[{f}]\n{t}\n{n}\n{y}\n@as []\n{other}\nint32 -1";
        let args = [
            ("f", "file-url", "/tmp/a b'c"),
            ("t", "text", NASTY),
            ("n", "number", "3"),
            ("y", "yes-no", "no"),
        ];
        let plan = saved("dbus", text, &args).plan(On::Linux).unwrap();
        assert_eq!(plan.program, "/usr/bin/gdbus");
        assert_eq!(
            plan.words[..4],
            ["call", "--session", "--timeout", "50"].map(String::from)
        );
        assert_eq!(
            plan.words[4..10],
            [
                "--dest",
                "org.x.Files",
                "--object-path",
                "/org/x",
                "--method",
                "org.x.Files.Show"
            ]
            .map(String::from)
        );
        assert_eq!(
            plan.words[10..],
            [
                r"['file:///tmp/a%20b\'c']",
                r#"'-e "\'\\ $(id)\n`id`; & {x} é'"#,
                "3",
                "false",
                "@as []",
                "{other}",
                "int32 -1",
            ]
            .map(String::from)
        );
        assert_eq!(quoted("\u{7}\t"), r"'\u0007\t'");
        for no in [
            "starter\na.b\n/a\na.b.C",
            "session\n--help\n/a\na.b.C",
            "session\na.b\n/a",
            "session\na.b\n/a\na.b.C\n--gapplication",
        ] {
            assert!(saved("dbus", no, &[]).plan(On::Linux).is_err(), "{no}");
        }
        let below = [("n", "number", "-3")];
        let below = saved("dbus", "session\na.b\n/a\na.b.C\n{n}", &below);
        assert!(below.plan(On::Linux).is_err());
    }

    #[test]
    fn a_commands_input_is_one_word_and_never_an_option() {
        let text = "printf\n%s\n{x}\nliteral {x}";
        let with = |value| saved("command", text, &[("x", "text", value)]);
        for on in [On::Mac, On::Linux] {
            let plan = with("a b; $(id)").plan(on).unwrap();
            assert_eq!(plan.program, "printf");
            assert_eq!(plan.words, ["%s", "a b; $(id)", "literal {x}"]);
        }
        assert!(with("-rf").plan(On::Mac).is_err());
        assert!(saved("command", "{x}", &[("x", "text", "/bin/sh")])
            .plan(On::Mac)
            .is_err());
        assert!(saved("command", "", &[]).plan(On::Mac).is_err());
        for (text, runs) in [("/usr/bin/say\nhi", true), ("say\nhi", false)] {
            let mut one = saved("command", text, &[]);
            assert!(one.plan(On::Mac).is_ok());
            one.session = true;
            assert_eq!(one.plan(On::Mac).is_ok(), runs, "{text}");
        }
    }

    #[test]
    fn a_kind_runs_where_it_can_and_a_value_is_what_it_says() {
        for (kind, on) in [
            ("applescript", On::Linux),
            ("jxa", On::Linux),
            ("shortcut", On::Linux),
            ("dbus", On::Mac),
        ] {
            let why = saved(kind, "session\na.b\n/a\na.b.C", &[]).plan(on);
            assert!(why.unwrap_err().ends_with(" only."), "{kind}");
        }
        for (of, value) in [
            ("text", "a\0b"),
            ("number", "1.5"),
            ("number", "-"),
            ("yes-no", "true"),
            ("path", "a/b"),
            ("file-url", "file:///tmp"),
        ] {
            let one = saved("applescript", "on run argv", &[("x", of, value)]);
            assert!(one.plan(On::Mac).is_err(), "{of} {value}");
        }
    }

    #[test]
    fn what_types_or_clicks_runs_for_the_person_alone() {
        for text in [
            "tell application \"System Events\" to keystroke \"a\"",
            "tell application \"System Events\"\nclick button 1\nend tell",
            "Application('System Events').keyCode(36)",
        ] {
            let mut one = saved("applescript", text, &[]);
            assert!(one.plan(On::Mac).is_ok(), "{text}");
            one.session = true;
            assert!(one.plan(On::Mac).is_err(), "{text}");
        }
        assert!(!types_or_clicks("display dialog \"click OK\""));
    }

    fn command(words: &[&str]) -> Plan {
        Plan {
            program: words[0].into(),
            words: words[1..].iter().map(|word| word.to_string()).collect(),
            ..Plan::default()
        }
    }
    #[test]
    fn a_name_is_looked_for_where_only_the_system_writes_first() {
        let own = Own::new().unwrap();
        let fake = own.file("ls", "#!/bin/sh\n").unwrap();
        let runs = std::fs::Permissions::from_mode(0o755);
        std::fs::set_permissions(&fake, runs).unwrap();
        let path = std::env::join_paths([own.0.clone(), "/opt/homebrew/bin".into()]).unwrap();
        let folders = folders_in(&path, Some(own.0.clone().into()));
        assert!(folders.contains(&own.0));
        assert_ne!(find("ls", &folders).unwrap(), fake);
        // The app's own way to D-Bus is no name at all.
        let call = saved("dbus", "session\na.b\n/\na.b.C", &[]);
        assert_eq!(call.plan(On::Linux).unwrap().program, "/usr/bin/gdbus");
    }

    fn usual() -> Vec<PathBuf> {
        ["/usr/bin", "/bin"].map(PathBuf::from).to_vec()
    }

    #[test]
    fn a_program_answers_or_says_why_not() {
        let run = |plan: &Plan| plan.within(Duration::from_secs(20), &usual());
        assert_eq!(run(&command(&["printf", "%s\n", NASTY])), Ok(NASTY.into()));
        let reads = Plan {
            input: Some(NASTY.into()),
            ..command(&["cat"])
        };
        assert_eq!(run(&reads), Ok(NASTY.into()));
        // No standard input of this app's.
        assert_eq!(run(&command(&["cat"])), Ok(String::new()));
        assert_eq!(
            run(&command(&[
                "sh",
                "-c",
                "echo one >&2; echo two >&2; exit 3"
            ])),
            Err("two".into())
        );
        let quiet = run(&command(&["false"])).unwrap_err();
        assert!(quiet.contains("without a word"), "{quiet}");
        for gone in ["no-such-program", "./sh", "/etc/hosts"] {
            assert!(run(&command(&[gone])).unwrap_err().contains(gone));
        }
    }

    #[test]
    fn one_that_hangs_is_stopped_with_all_it_started_and_a_long_answer_is_cut() {
        let began = Instant::now();
        let hangs = command(&["sh", "-c", "sleep 30 & sleep 30"]);
        let why = hangs.within(Duration::from_secs(1), &usual()).unwrap_err();
        assert_eq!(why, "It ran for 1 seconds and was stopped.");
        assert!(began.elapsed() < Duration::from_secs(10));
        // One that leaves another behind has ended, whoever still holds its pipe.
        let leaves = command(&["sh", "-c", "sleep 5 & echo done"]);
        let began = Instant::now();
        assert_eq!(
            leaves.within(Duration::from_secs(20), &usual()),
            Ok("done".into())
        );
        assert!(began.elapsed() < Duration::from_secs(4));
        let long = command(&["head", "-c", "300000", "/dev/zero"]);
        let said = long.within(Duration::from_secs(20), &usual()).unwrap();
        assert_eq!(said.len(), OUTPUT);
    }

    #[test]
    fn files_are_the_accounts_own_and_are_gone_after() {
        let folder = std::env::temp_dir().join(format!("vitrine-saved-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        // Stands in for a program that takes -i and -o: says what it was given, and how it lies.
        let tool = folder.join("files-tool");
        std::fs::write(
            &tool,
            "#!/bin/sh\ncat \"$3\" > \"$5\"\nls -l \"$3\" | cut -c1-10 >> \"$5\"\necho \"$3\" >> \"$5\"\n",
        )
        .unwrap();
        std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o700)).unwrap();
        let plan = Plan {
            files: Some(Files {
                given: Some("in\n".into()),
            }),
            ..command(&[tool.to_str().unwrap(), "run"])
        };
        let said = plan.within(Duration::from_secs(20), &usual()).unwrap();
        let _ = std::fs::remove_dir_all(&folder);
        let lines: Vec<&str> = said.lines().collect();
        assert_eq!(lines[..2], ["in", "-rw-------"]);
        assert!(!Path::new(lines[2]).exists(), "{}", lines[2]);
        assert!(!Path::new(lines[2]).parent().unwrap().exists());
    }

    #[test]
    fn a_program_hears_nothing_of_a_session_or_a_token() {
        let names = |held: &[&str]| -> Vec<&str> {
            surroundings(|name| held.contains(&name).then(|| "x".into()))
                .into_iter()
                .map(|(name, _)| name)
                .collect()
        };
        let held = [
            "HOME",
            "LANG",
            "CLAUDECODE",
            "ANTHROPIC_API_KEY",
            "GH_TOKEN",
        ];
        assert_eq!(names(&held), ["HOME", "LANG"]);
        assert_eq!(names(&["HOME", "LOGNAME"]), ["HOME", "LOGNAME", "LC_CTYPE"]);
    }

    #[test]
    fn a_refusal_of_the_system_says_where_to_allow_it() {
        let said = "12:30: execution error: Not authorized to send Apple events to Safari. (-1743)";
        assert!(failure(said, "").contains("Automation"));
        let said = "0:5: execution error: Safari got an error: Can’t get document 1. (-1728)\n";
        assert_eq!(
            failure(said, ""),
            "Safari got an error: Can’t get document 1. (-1728)"
        );
    }
}

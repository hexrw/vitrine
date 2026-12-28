//! Starting at login (the setting `openAtLogin`, off until the person turns it on): the app writes
//! one file of its own where the system looks for what to start, and takes it away again
//! (docs/desktop.md, "Starting at login"). It is started with `--hidden`, to the menu bar alone.
//! Nothing is loaded or stopped now: the file counts from the next login on.
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

use crate::waiting::Seen;
use crate::{proof, Desk};

/// The one option the app takes, given at login only.
pub const HIDDEN: &str = "--hidden";

/// Whether the app was started with it: `arguments` as the system gives them, the program first.
pub fn hidden(arguments: &[String]) -> bool {
    arguments.get(1).is_some_and(|word| word == HIDDEN)
}

/// The file that starts the app, and the part of it that names this program.
#[derive(Debug, PartialEq)]
struct Entry {
    file: PathBuf,
    text: String,
    starts: String,
}

/// What is there of it now.
#[derive(Debug, PartialEq)]
enum Found {
    Nothing,
    /// It starts this program, or did until the person turned it off with the desktop's own tool.
    This,
    /// It starts another place's, from before the app moved.
    Another,
}

/// A launch agent, which launchd reads as the person logs in.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn launch_agent(home: &Path, id: &str, program: &str) -> Entry {
    let plain = |text: &str| {
        text.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
    };
    let starts = format!(
        "  <key>ProgramArguments</key>\n  <array>\n    <string>{}</string>\n    <string>{HIDDEN}</string>\n  </array>\n",
        plain(program)
    );
    let text = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{id}</string>
{starts}  <key>RunAtLoad</key>
  <true/>
  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>AssociatedBundleIdentifiers</key>
  <string>{id}</string>
</dict>
</plist>
"#
    );
    Entry {
        file: home
            .join("Library/LaunchAgents")
            .join(format!("{id}.plist")),
        text,
        starts,
    }
}

/// A desktop entry in the folder every Linux desktop starts from.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn autostart(config: &Path, id: &str, program: &str) -> Entry {
    let starts = format!("Exec={} {HIDDEN}\n", exec(program));
    let text = format!(
        "[Desktop Entry]\nType=Application\nName=Vitrine\nComment=Your Claude Code sessions\n{starts}Icon=vitrine-desktop\nX-GNOME-Autostart-enabled=true\n"
    );
    Entry {
        file: config.join("autostart").join(format!("{id}.desktop")),
        text,
        starts,
    }
}

/// A program's path as an entry's Exec has it: in quotes only when it must be, as some desktops take
/// them for a part of the name (`install_app` in desktop/build); each `%` twice.
fn exec(program: &str) -> String {
    let path = program.replace('%', "%%");
    let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '_' | '-');
    if program.chars().all(plain) {
        return path;
    }
    let mut quoted = String::from("\"");
    for c in path.chars() {
        if matches!(c, '"' | '`' | '$' | '\\') {
            quoted.push('\\');
        }
        quoted.push(c);
    }
    quoted.push('"');
    // The file's own escape, over the one for the quotes.
    quoted.replace('\\', r"\\")
}

impl Entry {
    fn found(&self) -> Found {
        match std::fs::read_to_string(&self.file) {
            Ok(text) if text.contains(&self.starts) => Found::This,
            Ok(_) => Found::Another,
            Err(_) if self.file.exists() => Found::Another,
            Err(_) => Found::Nothing,
        }
    }

    /// Whether something is to be done for it to be so.
    fn due(&self, wanted: bool) -> bool {
        match self.found() {
            Found::Nothing => wanted,
            Found::This => !wanted,
            Found::Another => true,
        }
    }

    fn set(&self, wanted: bool) -> std::io::Result<()> {
        if !wanted {
            return std::fs::remove_file(&self.file);
        }
        if let Some(folder) = self.file.parent() {
            std::fs::create_dir_all(folder)?;
        }
        std::fs::write(&self.file, &self.text)
    }
}

/// This app's; None when where it is or where the entry goes cannot be told. Under test everything
/// is in a temporary folder.
fn mine(app: &AppHandle, test: bool) -> Option<Entry> {
    let program = std::env::current_exe().ok()?;
    // No text of either kind of file can hold a line's end in a path.
    let program = program
        .to_str()
        .filter(|path| !path.contains(char::is_control))?;
    let id = &app.config().identifier;
    let temporary = || std::env::temp_dir().join(format!("vitrine-login-{}", std::process::id()));
    #[cfg(target_os = "macos")]
    let entry = {
        let home = app.path().home_dir().ok();
        launch_agent(&if test { temporary() } else { home? }, id, program)
    };
    #[cfg(target_os = "linux")]
    let entry = {
        let config = app.path().config_dir().ok();
        autostart(&if test { temporary() } else { config? }, id, program)
    };
    Some(entry)
}

/// What the server says of the setting (`DesktopLoginResponse` in src/shared/types.ts).
#[derive(serde::Deserialize)]
struct Login {
    open: bool,
}

/// After each look at the server: writes the entry or takes it away when the setting says otherwise
/// than what is there. The look has no proof, so before anything changes the server is asked once
/// more, with one (proof.rs). A server that is down, or older, changes nothing.
pub fn step(app: &AppHandle, seen: &Seen) {
    let Seen::Now(now) = seen else { return };
    let desk = app.state::<Desk>();
    let (Some(wanted), Some(entry)) = (now.login, mine(app, desk.test)) else {
        return;
    };
    if !entry.due(wanted) {
        return;
    }
    let asked = proof::ask::<Login>(&desk.address, desk.data.as_deref(), "/api/desktop/login");
    match asked {
        Ok(Login { open }) if open == wanted => {
            let done = entry.set(wanted);
            let at = entry.file.display();
            desk.say(format_args!("login entry {wanted} {at}: {done:?}"));
        }
        Ok(_) => desk.look_now(),
        Err(no) => desk.say(format_args!("login entry left: {no:?}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "app.vitrine.desktop";

    struct Temp(PathBuf);

    impl Temp {
        fn new(name: &str) -> Self {
            let folder = format!("vitrine-login-{}-{name}", std::process::id());
            let folder = std::env::temp_dir().join(folder);
            let _ = std::fs::remove_dir_all(&folder);
            Temp(folder)
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn it_opens_hidden_by_its_one_option_and_no_other_place_for_it() {
        let started = |given: &[&str]| {
            let given: Vec<String> = given.iter().map(|word| word.to_string()).collect();
            hidden(&given)
        };
        assert!(started(&["vitrine-desktop", "--hidden"]));
        for given in [
            &["vitrine-desktop"][..],
            &["--hidden"],
            &["vitrine-desktop", "vitrine://open", "--hidden"],
            &["vitrine-desktop", "--hidden=1"],
            &[],
        ] {
            assert!(!started(given), "{given:?}");
        }
    }

    #[test]
    fn the_entry_is_written_once_and_taken_away() {
        let temp = Temp::new("written");
        for entry in [
            launch_agent(
                &temp.0,
                ID,
                "/Applications/Vitrine.app/Contents/MacOS/vitrine-desktop",
            ),
            autostart(&temp.0, ID, "/home/me/.local/bin/vitrine-desktop"),
        ] {
            assert_eq!(entry.found(), Found::Nothing);
            assert!(entry.due(true) && !entry.due(false));
            entry.set(true).unwrap();
            assert_eq!(entry.found(), Found::This);
            assert!(!entry.due(true) && entry.due(false));
            entry.set(false).unwrap();
            assert_eq!(entry.found(), Found::Nothing);
        }
    }

    #[test]
    fn one_for_another_place_is_replaced_and_one_the_person_changed_is_left() {
        let temp = Temp::new("moved");
        let before = autostart(&temp.0, ID, "/opt/old/vitrine-desktop");
        before.set(true).unwrap();
        let entry = autostart(&temp.0, ID, "/home/me/.local/bin/vitrine-desktop");
        assert_eq!(entry.found(), Found::Another);
        assert!(entry.due(true) && entry.due(false));
        entry.set(true).unwrap();
        // GNOME's own tool turns one off in the file.
        let off = entry.text.replace("enabled=true", "enabled=false");
        std::fs::write(&entry.file, off).unwrap();
        assert!(!entry.due(true));
    }

    #[test]
    fn a_path_is_written_as_each_file_reads_it() {
        let agent = launch_agent(
            Path::new("/Users/me"),
            ID,
            "/Users/me/A & <B>/vitrine-desktop",
        );
        assert_eq!(
            agent.file,
            Path::new("/Users/me/Library/LaunchAgents/app.vitrine.desktop.plist")
        );
        let named = "<string>/Users/me/A &amp; &lt;B&gt;/vitrine-desktop</string>\n    <string>--hidden</string>";
        assert!(agent.text.contains(named), "{}", agent.text);
        assert!(agent.text.contains("<key>RunAtLoad</key>\n  <true/>"));

        let entry = autostart(
            Path::new("/home/me/.config"),
            ID,
            "/home/me/bin/vitrine-desktop",
        );
        assert_eq!(
            entry.file,
            Path::new("/home/me/.config/autostart/app.vitrine.desktop.desktop")
        );
        assert_eq!(entry.starts, "Exec=/home/me/bin/vitrine-desktop --hidden\n");
        for (path, written) in [
            ("/home/me/my bin/v", r#""/home/me/my bin/v""#),
            ("/home/me/50%/v", r#""/home/me/50%%/v""#),
            ("/home/$me/v", r#""/home/\\$me/v""#),
            (r"/home/a\b/v", r#""/home/a\\\\b/v""#),
        ] {
            assert_eq!(exec(path), written);
        }
    }
}

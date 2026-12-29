//! Opening for the person on Linux: a program of the list is a command, found on the PATH and where
//! Snap, Flatpak and JetBrains Toolbox put theirs, started without a shell. The file manager is the
//! desktop's own. Compiled for a Mac's tests too, which run it against commands of their own.
use std::ffi::OsString;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use super::programs::{words, Program};
use super::saved::Plan;
use super::{Action, System};
use crate::rules::SESSION_MARKS;

/// How long a program that fails at once has to do so. One that runs on is left alone.
const AT_ONCE: Duration = Duration::from_millis(1200);

pub struct Commands {
    folders: Vec<PathBuf>,
    /// How long one is waited for that may fail at once.
    at_once: Duration,
}

impl Commands {
    /// This account's.
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    pub fn here() -> Self {
        let path = std::env::var_os("PATH").unwrap_or_default();
        let home = std::env::var_os("HOME").map(PathBuf::from);
        let of_home = |folder: &str| home.as_ref().map(|home| home.join(folder));
        let others = [
            of_home(".local/bin"),
            of_home(".local/share/JetBrains/Toolbox/scripts"),
            of_home(".local/share/flatpak/exports/bin"),
            Some("/usr/local/bin".into()),
            Some("/usr/bin".into()),
            Some("/snap/bin".into()),
            Some("/var/lib/flatpak/exports/bin".into()),
        ];
        Commands {
            folders: std::env::split_paths(&path)
                .chain(others.into_iter().flatten())
                .filter(|folder| folder.is_absolute())
                .collect(),
            at_once: AT_ONCE,
        }
    }

    fn find(&self, program: &Program) -> Option<PathBuf> {
        let runs = |file: &PathBuf| {
            let about = std::fs::metadata(file);
            about.is_ok_and(|it| it.is_file() && it.permissions().mode() & 0o111 != 0)
        };
        program
            .commands
            .iter()
            .flat_map(|name| self.folders.iter().map(move |folder| folder.join(name)))
            .find(runs)
    }
}

impl System for Commands {
    fn has(&self, program: &Program) -> bool {
        self.find(program).is_some()
    }

    /// The desktop decides who has the keyboard: a program gets it by a token of the one that has
    /// it, and none is handed on here.
    fn carry_out(&self, action: &Action, _quietly: bool) -> Result<(), String> {
        match action {
            Action::Visit(url) => tauri_plugin_opener::open_url(url.as_str(), None::<&str>)
                .map_err(|error| format!("The browser did not open: {error}")),
            Action::Open { path, with } => {
                let command = self
                    .find(with)
                    .ok_or_else(|| format!("{} is not here any more.", with.name))?;
                // A terminal opens where it is started.
                let folder = if path.is_dir() {
                    Some(*path)
                } else {
                    path.parent()
                };
                start(&command, words(with.words, path), folder, self.at_once)
                    .map_err(|why| format!("{} did not open: {why}", with.name))
            }
            Action::Browse(folder) => tauri_plugin_opener::open_path(folder, None::<&str>)
                .map_err(|error| format!("The file manager did not open: {error}")),
            Action::Reveal(file) => super::reveal(file),
        }
    }

    fn run(&self, plan: &Plan) -> Result<String, String> {
        plan.start()
    }
}

/// Starts it as a program of its own, which outlives this app, and waits for one that fails at once.
fn start(
    command: &Path,
    words: Vec<OsString>,
    folder: Option<&Path>,
    at_once: Duration,
) -> Result<(), String> {
    let mut child = Command::new(command);
    child
        .args(words)
        .current_dir(folder.unwrap_or(Path::new("/")))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0);
    for mark in SESSION_MARKS {
        child.env_remove(mark);
    }
    let mut child = child.spawn().map_err(|error| error.to_string())?;
    let until = Instant::now() + at_once;
    while Instant::now() < until {
        match child.try_wait() {
            Ok(Some(end)) if end.success() => return Ok(()),
            Ok(Some(end)) => return Err(format!("it ended at once ({end}).")),
            Ok(None) => std::thread::sleep(Duration::from_millis(40)),
            Err(error) => return Err(error.to_string()),
        }
    }
    // Its end is taken note of whenever it comes, so that it leaves nothing behind.
    std::thread::spawn(move || child.wait());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::programs::{EDITORS, TERMINALS};
    use super::*;

    /// A folder of commands that write down where they were started and with what.
    struct Fake(PathBuf);

    impl Fake {
        fn new(name: &str, commands: &[(&str, &str)]) -> Self {
            let folder = format!("vitrine-system-{}-{name}", std::process::id());
            let folder = std::env::temp_dir().join(folder);
            let _ = std::fs::remove_dir_all(&folder);
            std::fs::create_dir_all(&folder).unwrap();
            for (command, then) in commands {
                let file = folder.join(command);
                let said = folder.join("said");
                let script = format!(
                    "#!/bin/sh\n{{ pwd; printf '%s\\n' \"$@\"; echo \"[$CLAUDECODE]\"; }} >'{}'\n{then}\n",
                    said.display()
                );
                std::fs::write(&file, script).unwrap();
                let mode = std::fs::Permissions::from_mode(0o755);
                std::fs::set_permissions(&file, mode).unwrap();
            }
            Fake(folder)
        }

        fn commands(&self) -> Commands {
            Commands {
                folders: vec!["/nowhere".into(), self.0.clone()],
                // A command just written can take a Mac seconds to start the first time.
                at_once: Duration::from_secs(30),
            }
        }

        fn said(&self) -> String {
            std::fs::read_to_string(self.0.join("said")).unwrap_or_default()
        }
    }

    impl Drop for Fake {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn known(id: &str) -> &'static Program {
        let mut all = EDITORS.iter().chain(&TERMINALS);
        all.find(|program| program.id == id).unwrap()
    }

    #[test]
    fn a_command_that_is_there_and_runs_is_a_program() {
        let fake = Fake::new("has", &[("codium", ""), ("kgx", "")]);
        std::fs::write(fake.0.join("zed"), "no program").unwrap();
        let here = fake.commands();
        assert!(here.has(known("vscodium")));
        assert!(here.has(known("gnome-console")));
        // Not to be run, not there, and not on Linux at all.
        for id in ["zed", "vscode", "nova"] {
            assert!(!here.has(known(id)), "{id}");
        }
    }

    #[test]
    fn a_folder_goes_to_it_as_one_word_and_no_shell_reads_it() {
        let fake = Fake::new("opens", &[("code", ""), ("foot", "")]);
        let odd = fake.0.join("my \"shop\" $(touch bad); 'é'");
        std::fs::create_dir(&odd).unwrap();
        let odd = odd.canonicalize().unwrap();
        let here = fake.commands();
        for (id, word) in [("vscode", ""), ("foot", "--working-directory=")] {
            let action = Action::Open {
                path: &odd,
                with: known(id),
            };
            assert_eq!(here.carry_out(&action, false), Ok(()));
            let at = odd.display();
            assert_eq!(fake.said(), format!("{at}\n{word}{at}\n[]\n"));
        }
        assert!(!odd.join("bad").exists());
    }

    #[test]
    fn one_that_fails_at_once_says_so_and_one_that_runs_on_is_left() {
        let fake = Fake::new("fails", &[("subl", "exit 3"), ("kitty", "sleep 3")]);
        let mut here = fake.commands();
        let open = |here: &Commands, id| {
            here.carry_out(
                &Action::Open {
                    path: &fake.0,
                    with: known(id),
                },
                false,
            )
        };
        let why = open(&here, "sublime").unwrap_err();
        assert!(why.starts_with("Sublime Text did not open: it ended at once"));
        let gone = open(&here, "konsole").unwrap_err();
        assert_eq!(gone, "Konsole is not here any more.");
        here.at_once = Duration::from_millis(100);
        assert_eq!(open(&here, "kitty"), Ok(()));
    }
}

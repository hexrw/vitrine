//! The programs a session's folder or file can be opened in: a fixed list, by the ids the settings
//! `editorProgram` and `terminalProgram` keep (src/shared/desktop-programs.ts has the same, in the
//! same order; tests/desktop-programs.test.ts compares them). Nothing a page or the server says
//! starts any other.
use std::ffi::OsString;
use std::path::Path;

/// Where the path goes in a program's words.
const PATH: &str = "{}";

#[derive(Debug, PartialEq)]
pub struct Program {
    pub id: &'static str,
    pub name: &'static str,
    /// On a Mac: its bundle ids, the newest first.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub bundles: &'static [&'static str],
    /// On a Mac, for one that opens no folder handed to it: the words a new one is started with.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub mac_words: &'static [&'static str],
    /// On Linux: its commands, and the id Flatpak names it by.
    #[cfg_attr(not(any(target_os = "linux", test)), allow(dead_code))]
    pub commands: &'static [&'static str],
    /// On Linux: the words it is started with. A terminal is started in the folder as well.
    #[cfg_attr(not(any(target_os = "linux", test)), allow(dead_code))]
    pub words: &'static [&'static str],
}

/// A program's words with the path in its place: one item each, for a program started without a
/// shell. The path is whole, so none can be taken for an option.
pub fn words(list: &[&str], path: &Path) -> Vec<OsString> {
    let filled = |word: &&str| match word.split_once(PATH) {
        None => OsString::from(word),
        Some((before, after)) => {
            let mut whole = OsString::from(before);
            whole.push(path);
            whole.push(after);
            whole
        }
    };
    list.iter().map(filled).collect()
}

const fn editor(
    id: &'static str,
    name: &'static str,
    bundles: &'static [&'static str],
    commands: &'static [&'static str],
) -> Program {
    Program {
        id,
        name,
        bundles,
        mac_words: &[],
        commands,
        words: &[PATH],
    }
}

pub static EDITORS: [Program; 17] = [
    editor(
        "vscode",
        "Visual Studio Code",
        &["com.microsoft.VSCode"],
        &["code", "com.visualstudio.code"],
    ),
    editor(
        "cursor",
        "Cursor",
        &["com.todesktop.230313mzl4w4u92"],
        &["cursor"],
    ),
    editor(
        "zed",
        "Zed",
        &["dev.zed.Zed"],
        &["zed", "zeditor", "dev.zed.Zed"],
    ),
    editor(
        "windsurf",
        "Windsurf",
        &["com.exafunction.windsurf"],
        &["windsurf"],
    ),
    editor(
        "vscodium",
        "VSCodium",
        &["com.vscodium"],
        &["codium", "com.vscodium.codium"],
    ),
    editor(
        "vscode-insiders",
        "Visual Studio Code Insiders",
        &["com.microsoft.VSCodeInsiders"],
        &["code-insiders"],
    ),
    editor(
        "sublime",
        "Sublime Text",
        &["com.sublimetext.4", "com.sublimetext.3"],
        &["subl", "com.sublimetext.three"],
    ),
    editor(
        "intellij",
        "IntelliJ IDEA",
        &["com.jetbrains.intellij", "com.jetbrains.intellij.ce"],
        &["idea", "intellij-idea-ultimate", "intellij-idea-community"],
    ),
    editor(
        "webstorm",
        "WebStorm",
        &["com.jetbrains.WebStorm"],
        &["webstorm"],
    ),
    editor(
        "pycharm",
        "PyCharm",
        &["com.jetbrains.pycharm", "com.jetbrains.pycharm.ce"],
        &["pycharm", "pycharm-professional", "pycharm-community"],
    ),
    editor("goland", "GoLand", &["com.jetbrains.goland"], &["goland"]),
    editor(
        "rustrover",
        "RustRover",
        &["com.jetbrains.rustrover"],
        &["rustrover"],
    ),
    editor(
        "phpstorm",
        "PhpStorm",
        &["com.jetbrains.PhpStorm"],
        &["phpstorm"],
    ),
    editor("nova", "Nova", &["com.panic.Nova"], &[]),
    editor("bbedit", "BBEdit", &["com.barebones.bbedit"], &[]),
    editor("textmate", "TextMate", &["com.macromates.TextMate"], &[]),
    editor("kate", "Kate", &["org.kde.kate"], &["kate", "org.kde.kate"]),
];

/// The first is the system's own: on Linux the desktop's default, which opens in the folder it is
/// started in.
pub static TERMINALS: [Program; 14] = [
    Program {
        id: "terminal",
        name: "Terminal",
        bundles: &["com.apple.Terminal"],
        mac_words: &[],
        commands: &["xdg-terminal-exec", "x-terminal-emulator"],
        words: &[],
    },
    Program {
        id: "iterm",
        name: "iTerm",
        bundles: &["com.googlecode.iterm2"],
        mac_words: &[],
        commands: &[],
        words: &[],
    },
    Program {
        id: "ghostty",
        name: "Ghostty",
        bundles: &["com.mitchellh.ghostty"],
        mac_words: &[],
        commands: &["ghostty"],
        words: &["--working-directory={}"],
    },
    Program {
        id: "warp",
        name: "Warp",
        bundles: &["dev.warp.Warp-Stable"],
        mac_words: &[],
        commands: &["warp-terminal"],
        words: &[],
    },
    Program {
        id: "wezterm",
        name: "WezTerm",
        bundles: &["com.github.wez.wezterm"],
        mac_words: &["start", "--cwd", PATH],
        commands: &["wezterm", "org.wezfurlong.wezterm"],
        words: &["start", "--cwd", PATH],
    },
    Program {
        id: "kitty",
        name: "kitty",
        bundles: &["net.kovidgoyal.kitty"],
        mac_words: &[],
        commands: &["kitty"],
        words: &["--directory={}"],
    },
    Program {
        id: "alacritty",
        name: "Alacritty",
        bundles: &["org.alacritty"],
        mac_words: &["--working-directory", PATH],
        commands: &["alacritty"],
        words: &["--working-directory", PATH],
    },
    Program {
        id: "gnome-terminal",
        name: "GNOME Terminal",
        bundles: &[],
        mac_words: &[],
        commands: &["gnome-terminal"],
        words: &["--working-directory={}"],
    },
    Program {
        id: "gnome-console",
        name: "GNOME Console",
        bundles: &[],
        mac_words: &[],
        commands: &["kgx"],
        words: &["--working-directory={}"],
    },
    Program {
        id: "ptyxis",
        name: "Ptyxis",
        bundles: &[],
        mac_words: &[],
        commands: &["ptyxis", "app.devsuite.Ptyxis"],
        words: &["--new-window", "--working-directory={}"],
    },
    Program {
        id: "konsole",
        name: "Konsole",
        bundles: &[],
        mac_words: &[],
        commands: &["konsole", "org.kde.konsole"],
        words: &["--workdir", PATH],
    },
    Program {
        id: "foot",
        name: "foot",
        bundles: &[],
        mac_words: &[],
        commands: &["foot"],
        words: &["--working-directory={}"],
    },
    Program {
        id: "xfce-terminal",
        name: "Xfce Terminal",
        bundles: &[],
        mac_words: &[],
        commands: &["xfce4-terminal"],
        words: &["--working-directory={}"],
    },
    Program {
        id: "tilix",
        name: "Tilix",
        bundles: &[],
        mac_words: &[],
        commands: &["tilix"],
        words: &["--working-directory={}"],
    },
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_stays_one_word_whatever_is_in_it() {
        let odd = Path::new("/Users/me/my \"shop\" $(id); {} 'é'");
        assert_eq!(words(&["{}"], odd), [odd.as_os_str()]);
        assert_eq!(
            words(&["start", "--cwd", "{}"], odd),
            ["start", "--cwd", odd.to_str().unwrap()]
        );
        assert_eq!(
            words(&["--working-directory={}"], odd),
            [format!("--working-directory={}", odd.display()).as_str()]
        );
        assert!(words(&[], odd).is_empty());
    }

    #[test]
    fn each_program_has_an_id_of_its_own_and_a_way_to_be_found() {
        for list in [&EDITORS[..], &TERMINALS[..]] {
            for (at, program) in list.iter().enumerate() {
                assert!(list[..at].iter().all(|before| before.id != program.id));
                assert!(!program.bundles.is_empty() || !program.commands.is_empty());
                // By a name alone: a command with a folder would be another program's word.
                assert!(program.commands.iter().all(|name| !name.contains('/')));
            }
        }
    }
}

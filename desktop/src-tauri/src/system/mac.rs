//! Opening for the person on a Mac, through NSWorkspace: a program is found by its bundle id and
//! handed the folder or the file, as a drop on its icon in the Dock would. No permission is needed
//! for it, and nothing is opened by its own type.
use std::path::Path;
use std::sync::mpsc::{channel, Receiver};
use std::time::Duration;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2_app_kit::{NSRunningApplication, NSWorkspace, NSWorkspaceOpenConfiguration};
use objc2_foundation::{NSArray, NSError, NSString, NSURL};

use super::programs::{words, Program};
use super::saved::Plan;
use super::{Action, System};

/// How long a program has to come up before it counts as on its way.
const COMES_UP: Duration = Duration::from_secs(10);

pub struct Workspace;

fn find(program: &Program) -> Option<Retained<NSURL>> {
    let space = NSWorkspace::sharedWorkspace();
    program
        .bundles
        .iter()
        .find_map(|id| space.URLForApplicationWithBundleIdentifier(&NSString::from_str(id)))
}

impl System for Workspace {
    fn has(&self, program: &Program) -> bool {
        find(program).is_some()
    }

    fn carry_out(&self, action: &Action, quietly: bool) -> Result<(), String> {
        match action {
            Action::Visit(url) => visit(url.as_str(), quietly),
            Action::Open { path, with } => open(path, with, quietly),
            // A folder that is a program would start, so Finder is only handed one that is none.
            Action::Browse(folder) if quietly && !is_package(folder)? => {
                open(folder, &FINDER, true)
            }
            Action::Browse(folder) => {
                // A window on the folder itself; never "open", which starts a folder that is a
                // program.
                let root = NSString::from_str(text(folder)?);
                let shown =
                    NSWorkspace::sharedWorkspace().selectFile_inFileViewerRootedAtPath(None, &root);
                shown
                    .then_some(())
                    .ok_or_else(|| "Finder did not show it.".into())
            }
            Action::Reveal(file) => super::reveal(file),
        }
    }

    fn run(&self, plan: &Plan) -> Result<String, String> {
        plan.start()
    }
}

fn text(path: &Path) -> Result<&str, String> {
    path.to_str()
        .ok_or_else(|| "Its path has a name no text can hold.".into())
}

/// Finder, for a folder shown without the keyboard: `selectFile` always takes it.
const FINDER: Program = Program {
    id: "finder",
    name: "Finder",
    bundles: &["com.apple.finder"],
    mac_words: &[],
    commands: &[],
    words: &[],
};

fn is_package(folder: &Path) -> Result<bool, String> {
    let path = NSString::from_str(text(folder)?);
    Ok(NSWorkspace::sharedWorkspace().isFilePackageAtPath(&path))
}

/// What the system says when it opened something, or did not.
type Opened = RcBlock<dyn Fn(*mut NSRunningApplication, *mut NSError)>;

/// How something is opened, and where its outcome is heard.
fn opening(
    quietly: bool,
) -> (
    Retained<NSWorkspaceOpenConfiguration>,
    Opened,
    Receiver<Option<String>>,
) {
    let how = NSWorkspaceOpenConfiguration::configuration();
    how.setActivates(!quietly);
    let (said, heard) = channel();
    let done = RcBlock::new(
        move |_program: *mut NSRunningApplication, error: *mut NSError| {
            // SAFETY: the system passes an error or nothing, good for as long as this runs.
            let error = unsafe { error.as_ref() };
            let _ = said.send(error.map(|error| error.localizedDescription().to_string()));
        },
    );
    (how, done, heard)
}

fn outcome(name: &str, heard: &Receiver<Option<String>>) -> Result<(), String> {
    match heard.recv_timeout(COMES_UP) {
        Ok(Some(why)) => Err(format!("{name} did not open: {why}")),
        Ok(None) | Err(_) => Ok(()),
    }
}

/// An address in the person's own browser.
fn visit(address: &str, quietly: bool) -> Result<(), String> {
    let url = NSURL::URLWithString(&NSString::from_str(address))
        .ok_or("It is no address the system takes.")?;
    let (how, done, heard) = opening(quietly);
    NSWorkspace::sharedWorkspace().openURL_configuration_completionHandler(&url, &how, Some(&done));
    outcome("The browser", &heard)
}

fn open(path: &Path, with: &Program, quietly: bool) -> Result<(), String> {
    let program = find(with).ok_or_else(|| format!("{} is not here any more.", with.name))?;
    let (how, done, heard) = opening(quietly);
    let space = NSWorkspace::sharedWorkspace();
    if with.mac_words.is_empty() {
        let url = if path.is_dir() {
            NSURL::from_directory_path(path)
        } else {
            NSURL::from_file_path(path)
        };
        let url = url.ok_or("Its path is none the system takes.")?;
        space.openURLs_withApplicationAtURL_configuration_completionHandler(
            &NSArray::from_retained_slice(&[url]),
            &program,
            &how,
            Some(&done),
        );
    } else {
        text(path)?;
        let words: Vec<_> = words(with.mac_words, path)
            .iter()
            .map(|word| NSString::from_str(&word.to_string_lossy()))
            .collect();
        // One that runs already would not read them.
        how.setCreatesNewApplicationInstance(true);
        how.setArguments(&NSArray::from_retained_slice(&words));
        space.openApplicationAtURL_configuration_completionHandler(&program, &how, Some(&done));
    }
    outcome(with.name, &heard)
}

#[cfg(test)]
mod tests {
    use super::super::programs::TERMINALS;
    use super::*;

    #[test]
    fn the_system_s_own_terminal_is_found_by_its_bundle_id() {
        assert!(Workspace.has(&TERMINALS[0]));
        let nowhere = Program {
            id: "none",
            name: "None",
            bundles: &["app.example.nowhere"],
            mac_words: &[],
            commands: &[],
            words: &[],
        };
        assert!(!Workspace.has(&nowhere));
        let action = Action::Open {
            path: Path::new("/"),
            with: &nowhere,
        };
        assert_eq!(
            Workspace.carry_out(&action, true).unwrap_err(),
            "None is not here any more."
        );
    }
}

//! New session's folder, chosen in the system's own dialog: the one command the server's page may
//! call in the main window. It takes nothing from the page, and answers the folder the person chose
//! in that dialog, or nothing (docs/desktop.md, "Choosing a folder").
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(debug_assertions)]
use std::sync::Mutex;

use tauri::ipc::CapabilityBuilder;
use tauri::plugin::{Plugin, TauriPlugin};
use tauri::{AppHandle, Manager, WebviewWindow, Wry};
use tauri_plugin_dialog::DialogExt;

use crate::{rules, Desk, MAIN};

/// Tauri's dialog plugin with its Rust side alone. As it comes it also answers commands of its own
/// and runs a script in every page that puts `alert` and `confirm` through them; a page of the
/// server gets neither, so its `confirm` stays the web view's.
pub struct Dialogs(TauriPlugin<Wry>);

pub fn dialogs() -> Dialogs {
    Dialogs(tauri_plugin_dialog::init())
}

impl Plugin<Wry> for Dialogs {
    fn name(&self) -> &'static str {
        self.0.name()
    }

    fn initialize(
        &mut self,
        app: &AppHandle,
        config: serde_json::Value,
    ) -> Result<(), Box<dyn std::error::Error>> {
        self.0.initialize(app, config)
    }
}

#[derive(Default)]
pub struct State {
    /// Whether the dialog is open: one at a time.
    open: AtomicBool,
    /// What a test says the person chooses (rules::Order::Folder).
    #[cfg(debug_assertions)]
    pub said: Mutex<Option<PathBuf>>,
}

/// Lets the main window's page call `choose_folder`, on this install's origin, and nothing else.
pub fn allow(app: &AppHandle) -> tauri::Result<()> {
    app.add_capability(
        CapabilityBuilder::new("folder")
            .local(false)
            .remote(rules::install_origin(&app.state::<Desk>().address))
            .window(MAIN)
            .permission("allow-choose-folder"),
    )
}

/// What the page's Choose… calls. It takes no argument, so a page can name no folder to start in
/// and no words for the dialog. A second call while the dialog is open answers nothing.
#[tauri::command(async)]
pub fn choose_folder(window: WebviewWindow) -> Option<String> {
    let desk = window.state::<Desk>();
    let at = window.url().ok()?;
    // The capability says the same; this holds without it.
    if window.label() != MAIN || !rules::is_install(&at, &desk.address) {
        desk.say(format_args!("no folder for {at}"));
        return None;
    }
    if desk.folder.open.swap(true, Ordering::SeqCst) {
        return None;
    }
    let chosen = ask(&window).and_then(|path| rules::folder_answer(&path));
    desk.folder.open.store(false, Ordering::SeqCst);
    desk.say(format_args!("folder chosen {chosen:?}"));
    chosen
}

/// The dialog, over the window. Under test none opens: a line on standard input said the answer.
fn ask(window: &WebviewWindow) -> Option<PathBuf> {
    #[cfg(debug_assertions)]
    {
        let desk = window.state::<Desk>();
        if desk.test {
            return desk.folder.said.lock().unwrap().clone();
        }
    }
    let dialog = window.dialog().file().set_parent(window);
    dialog.blocking_pick_folder()?.into_path().ok()
}

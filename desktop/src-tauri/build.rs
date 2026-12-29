//! Names the app's own commands, so that each needs a permission: only a page a capability names may
//! call them. The app's own page may call the first two (capabilities/local.json), the two small
//! windows' pages each the one that hides it (panel.rs), and the main window's page of the server the rest (folder.rs,
//! notifying.rs, system/, drops.rs, capture.rs).
fn main() {
    let commands = tauri_build::AppManifest::new().commands(&[
        "start_service",
        "retry",
        "hide_panel",
        "hide_capture",
        "choose_folder",
        "notices_state",
        "ask_notices",
        "programs",
        "open_session_folder",
        "show_session_file",
        "dropped_files",
        "capture_window",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("the app's configuration could not be read");
}

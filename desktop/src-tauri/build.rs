//! Names the app's own commands, so that each needs a permission: only a page a capability names may
//! call them. The app's own page may call the first two (capabilities/local.json), the panel's page
//! `hide_panel` (panel.rs), and the main window's page of the server `choose_folder` (folder.rs).
fn main() {
    let commands = tauri_build::AppManifest::new().commands(&[
        "start_service",
        "retry",
        "hide_panel",
        "choose_folder",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("the app's configuration could not be read");
}

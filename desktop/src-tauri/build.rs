//! Names the app's own commands, so that each needs a permission: only a page a capability names may
//! call them (capabilities/local.json: the app's own page, never the server's).
fn main() {
    let commands = tauri_build::AppManifest::new().commands(&["start_service", "retry"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("the app's configuration could not be read");
}

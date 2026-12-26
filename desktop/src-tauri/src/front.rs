//! A Mac's program in front, the one with the keyboard: remembered as the panel shows, and handed
//! the keyboard back as it hides while the main window stays on the screen (rules::gives_back).
use objc2::rc::Retained;
use objc2::MainThreadMarker;
use objc2_app_kit::{
    NSApplication, NSApplicationActivationOptions, NSRunningApplication, NSWorkspace,
};
use tauri::AppHandle;

/// Another program that had the keyboard. It is held by the system's own object for it, not by a
/// process id, which a later program could have got.
pub struct Program(Retained<NSRunningApplication>);

impl Program {
    /// The program in front now; None when it is this app.
    pub fn in_front() -> Option<Self> {
        let program = NSWorkspace::sharedWorkspace().frontmostApplication()?;
        (program != NSRunningApplication::currentApplication()).then_some(Program(program))
    }

    pub fn runs(&self) -> bool {
        !self.0.isTerminated()
    }

    /// Hands the keyboard over, as macOS 14 asks for it: this app, which is in front, yields, and
    /// the other is activated from it. Should that program quit just now, nothing happens.
    pub fn activate(self, app: &AppHandle) {
        let _ = app.run_on_main_thread(move || {
            let Some(main) = MainThreadMarker::new() else {
                return;
            };
            NSApplication::sharedApplication(main).yieldActivationToApplication(&self.0);
            self.0.activateFromApplication_options(
                &NSRunningApplication::currentApplication(),
                NSApplicationActivationOptions::empty(),
            );
        });
    }
}

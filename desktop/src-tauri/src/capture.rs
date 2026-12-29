//! A picture of a window for the chat's message box, at the person's press there: the system's own
//! picker shows, the person chooses, and the page gets that one picture or nothing (docs/desktop.md,
//! "A picture of a window"). No session can ask for one, and the page cannot say what is taken.
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::ipc::{CapabilityBuilder, Response};
use tauri::{AppHandle, Manager, WebviewWindow};

#[cfg(target_os = "linux")]
use crate::capture_linux as system;
#[cfg(target_os = "macos")]
use crate::capture_mac as system;
use crate::{is_main_page, rules, Desk, MAIN};

/// How long the person has to choose.
pub const PERSON: Duration = Duration::from_secs(120);
/// The longest side of a picture, in pixels: more than Claude looks at only makes it larger.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const LONGEST: f64 = 2000.0;
/// What a test gets: a picture of one pixel.
const ONE_PIXEL: &[u8] = b"\x89PNG\x0d\x0a\x1a\x0a\0\0\0\x0dIHDR\0\0\0\x01\0\0\0\x01\x08\0\0\0\0:~\x9bU\0\0\0\x0aIDATx\xdac\xf8\x0f\0\x01\x01\x01\0\x1c\xb0\x8c\x99\0\0\0\0IEND\xaeB`\x82";

/// A picture, None when the person chose nothing, or a sentence for them.
pub type Picked = Result<Option<Vec<u8>>, String>;

/// Whether the picker is open: one at a time.
#[derive(Default)]
pub struct State(AtomicBool);

/// Lets the main window's page call `capture_window`, on this install's origin.
pub fn allow(app: &AppHandle) -> tauri::Result<()> {
    app.add_capability(
        CapabilityBuilder::new("capture-window")
            .local(false)
            .remote(rules::install_origin(&app.state::<Desk>().address))
            .window(MAIN)
            .permission("allow-capture-window"),
    )
}

/// How large a window's picture is, from its size in points and how many pixels one has.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn size(width: f64, height: f64, scale: f64) -> (usize, usize) {
    let shrink = (LONGEST / (width.max(height) * scale)).min(1.0);
    let pixels = |side: f64| ((side * scale * shrink).round() as usize).max(1);
    (pixels(width), pixels(height))
}

/// The bytes of a PNG; none when the person chose nothing. It takes nothing from the page.
#[tauri::command(async)]
pub fn capture_window(window: WebviewWindow) -> Result<Response, String> {
    let desk = window.state::<Desk>();
    // The capability says the same; this holds without it.
    if !is_main_page(&window) {
        return Err("Only Vitrine's own page can ask for that.".into());
    }
    if !window.is_focused().unwrap_or(false) {
        return Err("Vitrine takes a picture only while its window is in front.".into());
    }
    if desk.capture.0.swap(true, Ordering::SeqCst) {
        return Err("One at a time: the picker is open.".into());
    }
    let picked = if desk.test {
        Ok(Some(ONE_PIXEL.to_vec()))
    } else {
        system::pick(&window)
    };
    desk.capture.0.store(false, Ordering::SeqCst);
    let bytes = picked?.unwrap_or_default();
    desk.say(format_args!("captured {} bytes", bytes.len()));
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_is_no_larger_than_what_is_looked_at() {
        assert_eq!(size(800.0, 600.0, 2.0), (1600, 1200));
        assert_eq!(size(1500.0, 750.0, 2.0), (2000, 1000));
        assert_eq!(size(500.0, 4000.0, 1.0), (250, 2000));
        assert_eq!(size(0.0, 0.0, 2.0), (1, 1));
    }
}

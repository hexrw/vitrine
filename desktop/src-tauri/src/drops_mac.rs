//! Looks on at drops on a Mac. Tauri's own handler cannot be used for it: once on, it answers that it
//! took every drag, and the web view's own handling never runs, so no page hears of a text or a
//! picture either. So that handler stays off, and the one method by which AppKit tells the web view
//! of a drop, `performDragOperation:`, is wrapped: it notes the paths, then calls what was there
//! before and answers what that answers.
use std::path::PathBuf;
use std::sync::OnceLock;

use objc2::runtime::{AnyObject, Bool, Imp, ProtocolObject, Sel};
use objc2::{sel, ClassType};
use objc2_app_kit::NSDraggingInfo;
use objc2_foundation::{NSArray, NSURL};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::{drops, Desk};

type Perform =
    unsafe extern "C-unwind" fn(&AnyObject, Sel, &ProtocolObject<dyn NSDraggingInfo>) -> Bool;

struct Watched {
    app: AppHandle,
    /// Where the main window's web view is. The panel's and quick capture's are of the same class.
    view: usize,
    before: Perform,
}

static WATCHED: OnceLock<Watched> = OnceLock::new();

pub fn watch(window: &WebviewWindow) -> tauri::Result<()> {
    let app = window.app_handle().clone();
    window.with_webview(move |webview| {
        let view = webview.inner();
        // SAFETY: Tauri hands out its living WKWebView, on the main thread.
        let Some(object) = (unsafe { view.cast::<AnyObject>().as_ref() }) else {
            return;
        };
        let selector = sel!(performDragOperation:);
        let Some(method) = object.class().instance_method(selector) else {
            return app.state::<Desk>().say(format_args!("no drops to watch"));
        };
        // SAFETY: the type is the one AppKit declares for this method: an object that is an
        // NSDraggingInfo in, a BOOL out.
        let before = unsafe { std::mem::transmute::<Imp, Perform>(method.implementation()) };
        let view = view as usize;
        if WATCHED.set(Watched { app, view, before }).is_err() {
            return;
        }
        // SAFETY: `perform` has that same type and hands every call on to what was there, and AppKit
        // calls it on this thread alone.
        unsafe { method.set_implementation(std::mem::transmute::<Perform, Imp>(perform)) };
    })
}

unsafe extern "C-unwind" fn perform(
    view: &AnyObject,
    selector: Sel,
    drag: &ProtocolObject<dyn NSDraggingInfo>,
) -> Bool {
    let Some(watched) = WATCHED.get() else {
        return Bool::NO;
    };
    if std::ptr::from_ref(view) as usize == watched.view {
        drops::dropped(&watched.app, files(drag));
    }
    // SAFETY: what AppKit gave, to the method it was meant for.
    unsafe { (watched.before)(view, selector, drag) }
}

fn files(drag: &ProtocolObject<dyn NSDraggingInfo>) -> Vec<PathBuf> {
    let classes = NSArray::from_slice(&[NSURL::class()]);
    // SAFETY: a list of one class that can be read from a pasteboard, and no options.
    let read = unsafe {
        drag.draggingPasteboard()
            .readObjectsForClasses_options(&classes, None)
    };
    let Some(read) = read else {
        return Vec::new();
    };
    read.iter()
        .filter_map(|item| {
            let url = item.downcast_ref::<NSURL>().filter(|url| url.isFileURL())?;
            // Finder may drag a file by its number (file:///.file/id=...).
            Some(PathBuf::from(url.filePathURL()?.path()?.to_string()))
        })
        .collect()
}

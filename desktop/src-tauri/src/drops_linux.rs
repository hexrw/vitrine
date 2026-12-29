//! Looks on at drops on Linux, beside WebKit's own handlers of the same GTK signals: those run after
//! these, which take nothing. Tauri's handler listens here too, but ends the drag itself, so it stays
//! off (docs/desktop.md, "Dropped files").
use std::cell::RefCell;
use std::path::PathBuf;
use std::rc::Rc;

use gtk::glib;
use gtk::prelude::WidgetExt;
use tauri::{Manager, WebviewWindow};

use crate::drops;

/// WebKit's own number for a list of addresses among what it asks a drag for.
const ADDRESSES: u32 = 2;

pub fn watch(window: &WebviewWindow) -> tauri::Result<()> {
    let app = window.app_handle().clone();
    window.with_webview(move |webview| {
        let view = webview.inner();
        // What is dragged over the window now: WebKit asks for it as the drag comes in.
        let over = Rc::new(RefCell::new(Vec::<PathBuf>::new()));
        let comes = over.clone();
        view.connect_drag_data_received(move |_, _, _, _, data, info, _| {
            if info == ADDRESSES {
                let addresses = data.uris();
                *comes.borrow_mut() = drops::files_of(addresses.iter().map(|uri| uri.as_str()));
            }
        });
        let goes = over.clone();
        view.connect_drag_leave(move |_, _, _| {
            // GTK says that a drag leaves right before it says that it was dropped.
            let goes = goes.clone();
            glib::idle_add_local_once(move || goes.borrow_mut().clear());
        });
        view.connect_drag_drop(move |_, _, _, _, _| {
            drops::dropped(&app, over.take());
            false
        });
    })
}

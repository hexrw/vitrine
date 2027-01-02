//! A picture on Linux, through the desktop's Screenshot portal: its own dialog, in which the person
//! chooses a window, a part of the screen or all of it, or nothing.
use std::collections::HashMap;
use std::sync::mpsc::channel;

use zbus::blocking::{Connection, Proxy};
use zbus::zvariant::{OwnedObjectPath, OwnedValue, Value};

use crate::capture::{Picked, PERSON};
use crate::drops::files_of;

const PORTAL: &str = "org.freedesktop.portal.Desktop";
const PATH: &str = "/org/freedesktop/portal/desktop";
/// The last part of the path the answer comes on. One is open at a time.
const TOKEN: &str = "vitrine_picture";

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn pick(_window: &tauri::WebviewWindow) -> Picked {
    asked().unwrap_or_else(|error| {
        Err(format!(
            "This desktop has no picker for pictures of the screen: {error}"
        ))
    })
}

fn asked() -> zbus::Result<Picked> {
    let bus = Connection::session()?;
    let me = bus.unique_name().map(|name| name.replace('.', "_"));
    let me = me.unwrap_or_default();
    let path = format!("{PATH}/request/{}/{TOKEN}", me.trim_start_matches(':'));
    // Listened to first: the answer may come before the call has returned.
    let request = Proxy::new(&bus, PORTAL, path, "org.freedesktop.portal.Request")?;
    let mut answers = request.receive_signal("Response")?;
    let options = HashMap::from([
        ("handle_token", Value::from(TOKEN)),
        ("interactive", Value::from(true)),
    ]);
    let portal = Proxy::new(&bus, PORTAL, PATH, "org.freedesktop.portal.Screenshot")?;
    let _: OwnedObjectPath = portal.call("Screenshot", &("", options))?;
    let (say, said) = channel();
    std::thread::spawn(move || say.send(answers.next()));
    let Ok(Some(answer)) = said.recv_timeout(PERSON) else {
        return Ok(Ok(None));
    };
    let body = answer.body();
    let (code, mut results): (u32, HashMap<String, OwnedValue>) = body.deserialize()?;
    let address = results
        .remove("uri")
        .and_then(|it| String::try_from(it).ok());
    Ok(match (code, address) {
        (0, Some(address)) => read(&address),
        // Closed, or nothing chosen.
        _ => Ok(None),
    })
}

/// The picture the desktop wrote; the file stays where it keeps such pictures.
fn read(address: &str) -> Picked {
    let file = files_of([address])
        .pop()
        .ok_or("The desktop named no file.")?;
    std::fs::read(file)
        .map(Some)
        .map_err(|error| format!("The picture cannot be read: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_picture_is_read_where_the_desktop_put_it() {
        let file = std::env::temp_dir().join(format!("vitrine picture {}", std::process::id()));
        std::fs::write(&file, "png").unwrap();
        let address = tauri::Url::from_file_path(&file).unwrap();
        assert_eq!(read(address.as_str()), Ok(Some(b"png".to_vec())));
        std::fs::remove_file(&file).unwrap();
        assert!(read(address.as_str()).is_err());
        assert!(read("https://example.com/a.png").is_err());
    }
}

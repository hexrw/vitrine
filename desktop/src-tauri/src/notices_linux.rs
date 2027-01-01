//! A Linux desktop's notifications, over D-Bus (`org.freedesktop.Notifications`). The desktop asks
//! nobody whether a program may notify; one without such a service shows none.
//!
//! Whoever holds that name says what was pressed: some such services press a button when a command
//! tells them to, and where none runs any program of the account may take the name. So a notice here
//! offers no Allow and no Deny, and all it can do is open the page, where the answer is given.
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use zbus::blocking::{connection, Connection, Proxy};
use zbus::zvariant::Value;

use crate::notices::{Notice, Permission, Press, Pressed, Sender};

const NAME: &str = "org.freedesktop.Notifications";
const PATH: &str = "/org/freedesktop/Notifications";
/// How long the desktop has for an answer.
const ANSWERS: Duration = Duration::from_secs(2);
/// The app's menu entry and its icon (desktop/build), by which a desktop knows whose a notice is.
const ENTRY: &str = "vitrine-desktop";

/// What the desktop gave with the last press, by which it lets a window come to the front.
static TOKEN: Mutex<Option<String>> = Mutex::new(None);

/// Takes that token, for the window that is about to show.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn token() -> Option<String> {
    TOKEN.lock().unwrap().take()
}

/// The notices on the screen or in the desktop's list, by its number for each.
type Shown = Arc<Mutex<HashMap<u32, String>>>;

pub struct Desktop {
    service: Proxy<'static>,
    shown: Shown,
}

impl Desktop {
    /// None without a session bus.
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    pub fn new(pressed: Pressed) -> Option<Self> {
        let bus = connection::Builder::session().ok()?;
        Self::on(bus.method_timeout(ANSWERS).build().ok()?, pressed).ok()
    }

    fn on(bus: Connection, pressed: Pressed) -> zbus::Result<Self> {
        let service = Proxy::new_owned(bus, NAME, PATH, NAME)?;
        let shown = Shown::default();
        let signals = service.receive_all_signals()?;
        let known = shown.clone();
        std::thread::spawn(move || {
            for signal in signals {
                heard(&signal, &known, &pressed);
            }
        });
        Ok(Desktop { service, shown })
    }

    /// What the desktop's notifications can do; None when it has none.
    fn can(&self) -> Option<Vec<String>> {
        self.service.call("GetCapabilities", &()).ok()
    }

    fn close(&self, number: u32) {
        let _: zbus::Result<()> = self.service.call("CloseNotification", &number);
    }
}

/// A word from the desktop: what was pressed, or that a notice is gone. Of another program's
/// notices, which some desktops tell of too, it knows nothing.
fn heard(signal: &zbus::Message, shown: &Shown, pressed: &Pressed) {
    let header = signal.header();
    let body = signal.body();
    let (number, press) = match header.member().map(|name| name.as_str()) {
        Some("ActivationToken") => {
            if let Ok((number, token)) = body.deserialize::<(u32, String)>() {
                if shown.lock().unwrap().contains_key(&number) {
                    *TOKEN.lock().unwrap() = Some(token);
                }
            }
            return;
        }
        Some("ActionInvoked") => match body.deserialize::<(u32, String)>() {
            // Whatever it says was pressed.
            Ok((number, _name)) => (number, Press::Open),
            Err(_) => return,
        },
        Some("NotificationClosed") => match body.deserialize::<(u32, u32)>() {
            Ok((number, _why)) => (number, Press::Away),
            Err(_) => return,
        },
        _ => return,
    };
    let key = shown.lock().unwrap().remove(&number);
    if let Some(key) = key {
        pressed(key, press, None);
    }
}

/// A text as a desktop that reads markup in one shows it unchanged, so that no part of a command
/// can hide.
fn plain(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

impl Sender for Desktop {
    fn permission(&self) -> Permission {
        match self.can() {
            Some(_) => Permission::Allowed,
            None => Permission::None,
        }
    }

    fn by_hand(&self) -> bool {
        false
    }

    fn ask(&self) -> Permission {
        self.permission()
    }

    fn show(&self, notice: &Notice) {
        let can = self.can().unwrap_or_default();
        let can = |what: &str| can.iter().any(|it| it == what);
        // A name and what the button says; `default` is the notice itself.
        let actions: &[&str] = match can("actions") {
            false => &[],
            true => &["default", "Open"],
        };
        // There is no second line for the project here.
        let mut body = notice.body.clone();
        if let Some(project) = &notice.project {
            body = match body.is_empty() {
                true => project.clone(),
                false => format!("{body}\n{project}"),
            };
        }
        if can("body-markup") {
            body = plain(&body);
        }
        let mut hints = HashMap::from([("desktop-entry", Value::from(ENTRY))]);
        if let Some(file) = &notice.file {
            hints.insert(
                "image-path",
                Value::from(format!("file://{}", file.display())),
            );
        }
        let says = (
            "Vitrine",
            0u32,
            ENTRY,
            notice.title.as_str(),
            body.as_str(),
            actions,
            hints,
            -1i32,
        );
        // Held until the number is known: the press may come before this thread goes on.
        let mut shown = self.shown.lock().unwrap();
        if let Ok(number) = self.service.call::<_, _, u32>("Notify", &says) {
            shown.insert(number, notice.key.clone());
        }
    }

    fn withdraw(&self, key: &str) {
        let number = {
            let mut shown = self.shown.lock().unwrap();
            let number = shown.iter().find(|(_, it)| *it == key).map(|(n, _)| *n);
            number.inspect(|number| {
                shown.remove(number);
            })
        };
        if let Some(number) = number {
            self.close(number);
        }
    }

    fn clear(&self) {
        let numbers = std::mem::take(&mut *self.shown.lock().unwrap());
        for number in numbers.into_keys() {
            self.close(number);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::net::UnixStream;
    use std::sync::mpsc::{channel, Receiver, Sender as Say};

    /// A stand-in for the desktop's side, which says what it was asked to show and to close.
    struct Fake {
        can: Vec<String>,
        shows: Say<(String, String, Vec<String>)>,
        closes: Say<u32>,
        next: u32,
    }

    #[zbus::interface(name = "org.freedesktop.Notifications")]
    impl Fake {
        fn get_capabilities(&self) -> Vec<String> {
            self.can.clone()
        }

        #[allow(clippy::too_many_arguments)]
        fn notify(
            &mut self,
            _app: String,
            _replaces: u32,
            _icon: String,
            title: String,
            body: String,
            actions: Vec<String>,
            _hints: HashMap<String, zbus::zvariant::OwnedValue>,
            _expires: i32,
        ) -> u32 {
            self.shows.send((title, body, actions)).unwrap();
            self.next += 1;
            self.next
        }

        fn close_notification(&self, number: u32) {
            self.closes.send(number).unwrap();
        }
    }

    struct Pair {
        desktop: Desktop,
        /// The stand-in's end of the line.
        fake: Connection,
        shown: Receiver<(String, String, Vec<String>)>,
        closed: Receiver<u32>,
        pressed: Receiver<(String, Press)>,
    }

    fn pair(can: &[&str]) -> Pair {
        let (ours, theirs) = UnixStream::pair().unwrap();
        let (shows, shown) = channel();
        let (closes, closed) = channel();
        let (press, pressed) = channel();
        let can = can.iter().map(|it| it.to_string()).collect();
        // Each end waits for the other as they meet.
        let fake = std::thread::spawn(move || {
            let service = Fake {
                can,
                shows,
                closes,
                next: 6,
            };
            connection::Builder::async_io_unix_stream(theirs)
                .server(zbus::Guid::generate())
                .unwrap()
                .p2p()
                .serve_at(PATH, service)
                .unwrap()
                .build()
                .unwrap()
        });
        let bus = connection::Builder::async_io_unix_stream(ours).p2p();
        let bus = bus.method_timeout(ANSWERS).build().unwrap();
        let tell = Box::new(move |key, how, _| press.send((key, how)).unwrap());
        Pair {
            desktop: Desktop::on(bus, tell).unwrap(),
            fake: fake.join().unwrap(),
            shown,
            closed,
            pressed,
        }
    }

    fn notice(key: &str, answers: bool) -> Notice {
        Notice {
            key: key.into(),
            title: "Bake needs you".into(),
            project: Some("Shop".into()),
            body: "Bash: a && b <i>".into(),
            answers,
            ..Notice::default()
        }
    }

    const WAIT: Duration = Duration::from_secs(5);

    #[test]
    fn a_notice_offers_no_answer_and_every_press_on_it_opens_the_page() {
        let pair = pair(&["actions", "body", "body-markup"]);
        assert_eq!(pair.desktop.permission(), Permission::Allowed);
        let says = |name: &str, number: u32, what: &str| {
            pair.fake
                .emit_signal(None::<&str>, PATH, NAME, name, &(number, what))
                .unwrap();
        };
        // Whatever button is said to be pressed, and on a notice that could be answered too: any
        // program of the account can hold the service's name and say so, so it only opens the page.
        for (at, name) in ["allow", "deny", "open", "default"].into_iter().enumerate() {
            let number = 7 + at as u32;
            pair.desktop.show(&notice(name, true));
            let (title, body, actions) = pair.shown.recv_timeout(WAIT).unwrap();
            assert_eq!(title, "Bake needs you");
            assert_eq!(body, "Bash: a &amp;&amp; b &lt;i&gt;\nShop");
            let names: Vec<_> = actions.iter().step_by(2).collect();
            assert_eq!(names, ["default"]);
            // Another program's comes to nothing.
            says("ActionInvoked", 99, "allow");
            says("ActivationToken", 99, "not ours");
            says("ActivationToken", number, name);
            says("ActionInvoked", number, name);
            // Pressed twice, it counts once.
            says("ActionInvoked", number, name);
            let came = pair.pressed.recv_timeout(WAIT).unwrap();
            assert_eq!(came, (name.to_string(), Press::Open));
            assert_eq!(token().as_deref(), Some(name));
        }
        pair.desktop.show(&notice("away", false));
        assert_eq!(pair.shown.recv_timeout(WAIT).unwrap().2.len(), 2);
        pair.fake
            .emit_signal(
                None::<&str>,
                PATH,
                NAME,
                "NotificationClosed",
                &(11u32, 2u32),
            )
            .unwrap();
        let came = pair.pressed.recv_timeout(WAIT).unwrap();
        assert_eq!(came, ("away".to_string(), Press::Away));
    }

    #[test]
    fn a_desktop_without_buttons_or_markup_gets_none_and_one_taken_back_is_closed() {
        let pair = pair(&["body"]);
        pair.desktop.show(&notice("a", true));
        let (_, body, actions) = pair.shown.recv_timeout(WAIT).unwrap();
        assert_eq!(body, "Bash: a && b <i>\nShop");
        assert!(actions.is_empty());
        pair.desktop.show(&notice("b", true));
        pair.desktop.show(&notice("c", true));
        pair.desktop.withdraw("b");
        assert_eq!(pair.closed.recv_timeout(WAIT).unwrap(), 8);
        pair.desktop.withdraw("b");
        pair.desktop.clear();
        let mut rest = [(); 2].map(|()| pair.closed.recv_timeout(WAIT).unwrap());
        rest.sort();
        assert_eq!(rest, [7, 9]);
    }
}

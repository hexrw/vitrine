//! The person's saved actions in the menu bar item (docs/desktop.md, "Saved actions"): their names,
//! asked of the server when its status says that they are others than before, and a click on one.
//! The app runs nothing at the click itself: it tells the server, which hands the action back as
//! work with its proof (work.rs), as for Run on a page.
use tauri::{AppHandle, Manager};

use crate::service::{self, Word};
use crate::waiting::{Saved, Seen};
use crate::{proof, rules, Desk};

/// The list as the server last gave it, and the word its status had for it.
#[derive(Default)]
pub struct Listed {
    mark: Option<String>,
    pub actions: Vec<Saved>,
}

impl Listed {
    /// Whether the server is to be asked for the list. A server that is down changes nothing; one
    /// that has none, or knows of none, empties it here.
    fn due(&mut self, seen: &Seen) -> Option<String> {
        let mark = match seen {
            Seen::Down => return None,
            Seen::Older => None,
            Seen::Now(now) => now.saved.clone(),
        };
        if mark.is_none() {
            *self = Listed::default();
        }
        mark.filter(|mark| self.mark.as_ref() != Some(mark))
    }
}

/// What the server answers (`DesktopActionsResponse` in src/shared/types.ts).
#[derive(serde::Deserialize)]
struct Answer {
    actions: Vec<Saved>,
}

/// After each look at the server, before the menu is drawn.
pub fn step(app: &AppHandle, seen: &Seen) {
    let desk = app.state::<Desk>();
    let Some(mark) = desk.system.listed.lock().unwrap().due(seen) else {
        return;
    };
    let path = "/api/desktop/actions";
    match proof::ask::<Answer>(&desk.address, desk.data.as_deref(), path) {
        Ok(Answer { actions }) => {
            *desk.system.listed.lock().unwrap() = Listed {
                mark: Some(mark),
                actions,
            };
        }
        Err(no) => desk.say(format_args!("saved actions left: {no:?}")),
    }
}

/// The person clicked on one.
pub fn run(app: &AppHandle, id: String) {
    if !rules::is_id(&id) {
        return;
    }
    // It may wait two seconds for the server, which the menu must not.
    let app = app.clone();
    std::thread::spawn(move || {
        let desk = app.state::<Desk>();
        let told = service::tell(
            &desk.address,
            desk.data.as_deref(),
            Word::Runs { id: &id },
            service::LIMIT,
        );
        desk.say(format_args!("runs {id} told {told}"));
        desk.look_now();
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::waiting::Waiting;

    #[test]
    fn the_list_is_asked_for_once_for_each_word() {
        let now = |mark: Option<&str>| {
            Seen::Now(Waiting {
                saved: mark.map(String::from),
                ..Waiting::default()
            })
        };
        let action = Saved {
            id: "a1".into(),
            name: "Say it".into(),
            asks: false,
            failed: None,
        };
        let mut listed = Listed::default();
        assert_eq!(listed.due(&now(None)), None);
        // Again and again until the server has answered.
        assert_eq!(listed.due(&now(Some("m1"))).as_deref(), Some("m1"));
        assert_eq!(listed.due(&now(Some("m1"))).as_deref(), Some("m1"));
        listed.mark = Some("m1".into());
        listed.actions = vec![action];
        assert_eq!(listed.due(&now(Some("m1"))), None);
        assert_eq!(listed.due(&Seen::Down), None);
        assert_eq!(listed.actions.len(), 1);
        assert_eq!(listed.due(&now(Some("m2"))).as_deref(), Some("m2"));
        assert_eq!(listed.due(&now(None)), None);
        assert!(listed.actions.is_empty());
    }
}

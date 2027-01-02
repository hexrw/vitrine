//! The app's notifications, as plain functions of what the server said: what is new between two
//! looks at it, how many go out, what a press on one does, and when the app tells the server that
//! it notifies. Nothing here sends anything: the system's side is a `Sender`.
//!
//! A server that makes the notifications itself (`Making` in waiting.rs) is followed: what is new,
//! the limits and the words are its own, and the app shows each once. The rest is for an older one.
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::time::Duration;

use serde::Serialize;

use crate::rules;
use crate::waiting::{self, Action, Asking, Made, Making, Seen, Session, Waiting};

/// How the system stands to the app's notifications.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Permission {
    Allowed,
    Denied,
    /// It asks the person when the app does (`Sender::ask`).
    NotAsked,
    /// There is no way to notify here.
    None,
}

impl Permission {
    /// As the page reads it (`noticesState` in web/src/lib/desktop-app.ts).
    pub fn word(self) -> &'static str {
        match self {
            Permission::Allowed => "allowed",
            Permission::Denied => "denied",
            Permission::NotAsked => "not-asked",
            Permission::None => "none",
        }
    }
}

/// The system's side of notifications: a Mac's (notices_mac.rs), a Linux desktop's
/// (notices_linux.rs), and under test one that only says what it was given.
pub trait Sender: Send + Sync {
    fn permission(&self) -> Permission;
    /// Whether a press can only be the person's own. Where another program can say that one was
    /// made, no notice offers an answer, and whatever is pressed opens the page.
    fn by_hand(&self) -> bool;
    /// Has the system ask the person, where it does, and waits for the answer.
    fn ask(&self) -> Permission;
    fn show(&self, notice: &Notice);
    /// Takes one back, from the screen and from the list of those that came.
    fn withdraw(&self, key: &str);
    /// Takes all of the app's back.
    fn clear(&self);
}

/// Where a sender brings what the person pressed on a notice, and what they typed in it.
pub type Pressed = Box<dyn Fn(String, Press, Option<String>) + Send + Sync>;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Press {
    /// The notice itself, or its Open.
    Open,
    Allow,
    Deny,
    /// One of a question's choices, by its number.
    Choice(u8),
    /// The field for a text, sent.
    Reply,
    /// Put away without an answer.
    Away,
}

impl Press {
    /// A button's name in the system, and in a test's order.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub fn of(word: &str) -> Option<Press> {
        match word {
            "open" => Some(Press::Open),
            "allow" => Some(Press::Allow),
            "deny" => Some(Press::Deny),
            "away" => Some(Press::Away),
            "reply" => Some(Press::Reply),
            _ => word
                .strip_prefix("choice:")
                .and_then(|number| number.parse().ok())
                .map(Press::Choice),
        }
    }

    /// The button's name as the server gave it; None for what is no answer.
    fn action(self) -> Option<String> {
        match self {
            Press::Allow => Some("allow".into()),
            Press::Deny => Some("deny".into()),
            Press::Reply => Some("reply".into()),
            Press::Choice(number) => Some(format!("choice:{number}")),
            Press::Open | Press::Away => None,
        }
    }
}

/// One notification.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Notice {
    /// Its name in the system: the page it leads to and a number of its own, so that a press on one
    /// from before the app was started again still opens the right page.
    pub key: String,
    pub title: String,
    /// The second line: the kind and the project, or the project alone.
    pub project: Option<String>,
    pub body: String,
    /// It has Allow, Deny and Open; one without has no button and opens on a click.
    pub answers: bool,
    /// What the server put on one it made, beside Open. Empty on any other.
    pub buttons: Vec<Action>,
    /// The server made it: it has Open, whatever else it has.
    pub made: bool,
    /// Those of one group stack.
    pub group: Option<String>,
    pub sound: bool,
    /// The session's picture: its path on the server, and the file it was written to.
    pub picture: Option<String>,
    #[serde(skip)]
    pub file: Option<PathBuf>,
}

/// What a press comes to.
#[derive(Clone, Debug, PartialEq)]
pub enum Does {
    Page(String),
    /// Tells the server; `page` opens when it does not take the answer.
    Answer {
        request: String,
        allow: bool,
        whole: String,
        page: String,
    },
    /// The same for a notice the server made; `shows`: its name for what that one showed.
    Act {
        id: String,
        action: String,
        shows: Option<String>,
        page: String,
    },
    Nothing,
}

/// One look's outcome.
#[derive(Debug, Default, PartialEq)]
pub struct Step {
    pub withdraw: Vec<String>,
    pub show: Vec<Notice>,
}

/// A session gets at most one notice in this long, and all together at most so many a minute; as
/// the session daemon has it (src/daemon/notify.ts).
const PER_SESSION: Duration = Duration::from_secs(30);
const PER_MINUTE: usize = 6;
/// A turn that took less is no news when it ends (NOTIFY_AFTER_MS in src/daemon/daemon.ts).
const WORKED: Duration = Duration::from_secs(45);
/// How long after a session was last seen at work its rest is still the end of that work: two looks
/// of a quiet server. The server learns that a session works and that it rests from two places,
/// which may differ for one look.
const LATELY: Duration = Duration::from_secs(35);
/// The most of a session's title in a notice, and of what may be answered from one (`WHOLE` in
/// src/core/desktop.ts).
const TITLE: usize = 48;
const WHOLE: usize = 120;

/// What a session asked at the last look.
#[derive(Clone, Debug, PartialEq)]
struct Asked {
    request: Option<String>,
    since: Option<f64>,
}

impl Asked {
    fn of(asking: &Asking) -> Self {
        Asked {
            request: asking.request.as_ref().map(|request| request.id.clone()),
            since: asking.session.since,
        }
    }

    /// Whether it still asks the same. The request may be known a look later than that it asks.
    fn same(&self, now: &Asked) -> bool {
        match (&self.request, &now.request) {
            (Some(before), Some(now)) => before == now,
            _ => self.since == now.since,
        }
    }
}

struct Worked {
    /// As the server last named it.
    session: Session,
    /// Since when, and when last seen at work, in milliseconds of the clock.
    since: f64,
    seen: f64,
}

/// A notice on the screen or in the system's list.
struct Shown {
    session: String,
    page: String,
    /// What it was about; None for a finished turn.
    asked: Option<Asked>,
    /// The request its Allow and Deny answer, and what it showed of it.
    answers: Option<(String, String)>,
    /// Of one the server made: its name there, whether it is over with its answer, its buttons.
    made: Option<(String, bool, Vec<String>)>,
    /// And the server's name for what it shows.
    shows: Option<String>,
}

#[derive(Default)]
pub struct Notices {
    /// `Sender::by_hand` of the system's side; until that is known, no notice offers an answer.
    pub by_hand: bool,
    /// Whether the last look was one of an app that notifies: until then nothing is new.
    going: bool,
    asked: HashMap<String, Asked>,
    working: HashMap<String, Worked>,
    shown: HashMap<String, Shown>,
    /// When each notice of the last minute went out, and to which session.
    sent: Vec<(f64, String)>,
    made: u64,
    /// The server's that were looked at, by their names there.
    known: HashSet<String>,
}

impl Notices {
    /// What to show and to take back after this look. `notifies`: the server knows that this app
    /// does. `here`: the path of the page the person looks at. `now`: milliseconds of the clock.
    ///
    /// The first look of an app that notifies shows nothing: what asked before was the session
    /// daemon's to say. After a server that was down it is the first again, for the same reason.
    pub fn look(&mut self, seen: &Seen, notifies: bool, here: Option<&str>, now: f64) -> Step {
        let Seen::Now(server) = seen else {
            self.going = false;
            return Step::default();
        };
        if let Some(making) = &server.notices {
            return self.follow(making, notifies, here);
        }
        let asked: HashMap<String, Asked> = server
            .asking
            .iter()
            .map(|asking| (asking.session.id.clone(), Asked::of(asking)))
            .collect();
        let mut step = Step {
            withdraw: self.answered(&asked),
            show: Vec::new(),
        };
        let finished = self.rested(server, &asked, now);
        let before = std::mem::replace(&mut self.asked, asked);
        let going = std::mem::replace(&mut self.going, notifies);
        if !notifies || !going {
            return step;
        }
        let hide = server.notify.as_ref().is_some_and(|notify| notify.hide);
        self.sent.retain(|(at, _)| now - at < 60_000.0);
        for asking in &server.asking {
            let asks = Asked::of(asking);
            let id = &asking.session.id;
            let old = before.get(id).is_some_and(|before| before.same(&asks));
            if old || !ours(&asking.session) || is_here(&asking.session, here) {
                continue;
            }
            if !self.may_send(id, now) {
                // Still to be said: the next look takes it as new again.
                self.asked.remove(id);
                continue;
            }
            let whole = asking
                .request
                .as_ref()
                .and_then(|request| Some(format!("{}: {}", request.tool, request.whole.as_ref()?)));
            let body = whole.unwrap_or_else(|| asking.text.clone());
            let wanted = self.by_hand
                && server.notify.as_ref().is_some_and(|notify| notify.answers)
                && !hide;
            let answers = asking
                .request
                .as_ref()
                .filter(|request| wanted && request.kind == "permission")
                .and_then(|request| Some((request.id.clone(), request.whole.clone()?)))
                .filter(|(_, whole)| is_whole(whole));
            let made = self.make(&asking.session, "needs you", body, Some(asks), answers, now);
            step.show.extend(made);
        }
        for (session, worked) in finished {
            if is_here(&session, here) || !self.may_send(&session.id, now) {
                continue;
            }
            let body = format!("after {}", how_long(worked));
            let made = self.make(&session, "finished", body, None, None, now);
            step.show.extend(made);
        }
        if hide {
            // The title alone.
            for notice in &mut step.show {
                notice.body.clear();
                notice.project = None;
            }
        }
        // A session has one notice at a time.
        for notice in &step.show {
            let session = self.shown[&notice.key].session.clone();
            let older = self
                .shown
                .iter()
                .filter(|(key, shown)| **key != notice.key && shown.session == session);
            step.withdraw.extend(older.map(|(key, _)| key.clone()));
        }
        for key in &step.withdraw {
            self.shown.remove(key);
        }
        step
    }

    /// The server's own notices: each is shown once, and taken back when what it asked is over. The
    /// first look shows nothing, as for the app's own.
    fn follow(&mut self, making: &Making, notifies: bool, here: Option<&str>) -> Step {
        let going = std::mem::replace(&mut self.going, notifies);
        let mut step = Step::default();
        if let Some(open) = &making.open {
            let over = |shown: &Shown| {
                let made = shown.made.as_ref();
                made.is_some_and(|(id, waits, _)| *waits && !open.contains(id))
            };
            let keys = self.shown.iter().filter(|(_, shown)| over(shown));
            step.withdraw = keys.map(|(key, _)| key.clone()).collect();
            for key in &step.withdraw {
                self.shown.remove(key);
            }
        }
        for made in &making.show {
            if !self.known.insert(made.id.clone()) || !notifies || !going {
                continue;
            }
            if here != Some(made.to.as_str()) {
                step.show.push(self.take(made));
            }
        }
        self.known
            .retain(|id| making.show.iter().any(|made| &made.id == id));
        step
    }

    fn take(&mut self, made: &Made) -> Notice {
        // The same name as the older one it takes the place of, and the page a press opens. The
        // server gives each request it puts buttons on a name of its own.
        let key = format!("{}#{}", made.to, made.replaces.replace('#', "-"));
        let buttons = match self.by_hand {
            true => made.actions.clone(),
            false => Vec::new(),
        };
        let names = buttons.iter().map(|button| button.id.clone()).collect();
        let shown = Shown {
            session: made.group.clone(),
            page: made.to.clone(),
            asked: None,
            answers: None,
            made: Some((made.id.clone(), made.urgent, names)),
            shows: made.shows.clone(),
        };
        self.shown.insert(key.clone(), shown);
        Notice {
            key,
            title: made.title.clone(),
            project: Some(made.subtitle.clone()).filter(|text| !text.is_empty()),
            body: made.body.clone(),
            answers: !buttons.is_empty(),
            buttons,
            made: true,
            group: Some(made.group.clone()),
            sound: made.sound,
            picture: made.picture.clone(),
            file: None,
        }
    }

    /// The notices whose question is no longer asked: answered elsewhere, or the session moved on.
    fn answered(&mut self, asked: &HashMap<String, Asked>) -> Vec<String> {
        let over = |shown: &Shown| {
            let now = asked.get(&shown.session);
            shown
                .asked
                .as_ref()
                .is_some_and(|before| !now.is_some_and(|now| before.same(now)))
        };
        let keys: Vec<String> = self
            .shown
            .iter()
            .filter(|(_, shown)| over(shown))
            .map(|(key, _)| key.clone())
            .collect();
        for key in &keys {
            self.shown.remove(key);
        }
        keys
    }

    /// Keeps who works since when, and answers who has come to rest after long enough, with how
    /// long that was. The server names the latest ten at work: one of more is not taken for ended.
    fn rested(
        &mut self,
        server: &Waiting,
        asked: &HashMap<String, Asked>,
        now: f64,
    ) -> Vec<(Session, Duration)> {
        let work = &server.working;
        for session in &work.sessions {
            let since = session.since.unwrap_or_else(|| {
                self.working
                    .get(&session.id)
                    .map_or(now, |worked| worked.since)
            });
            let worked = Worked {
                session: session.clone(),
                since,
                seen: now,
            };
            self.working.insert(session.id.clone(), worked);
        }
        if work.total > work.sessions.len() {
            for worked in self.working.values_mut() {
                worked.seen = now;
            }
        }
        let mut finished = Vec::new();
        self.working.retain(|id, worked| {
            if work.sessions.iter().any(|session| &session.id == id) {
                return true;
            }
            if asked.contains_key(id) || now - worked.seen > millis(LATELY) {
                return false;
            }
            if !server.resting.contains(id) {
                return true;
            }
            let took = Duration::from_millis((now - worked.since).max(0.0) as u64);
            if took >= WORKED && ours(&worked.session) {
                finished.push((worked.session.clone(), took));
            }
            false
        });
        finished
    }

    fn may_send(&self, session: &str, now: f64) -> bool {
        let lately = |(at, to): &(f64, String)| to == session && now - at < millis(PER_SESSION);
        self.sent.len() < PER_MINUTE && !self.sent.iter().any(lately)
    }

    fn make(
        &mut self,
        session: &Session,
        what: &str,
        body: String,
        asked: Option<Asked>,
        answers: Option<(String, String)>,
        now: f64,
    ) -> Option<Notice> {
        let page = waiting::page_of(session)?;
        self.made += 1;
        // The clock's time too, as the number starts again with the app.
        let key = format!("{page}#{}-{}", now as u64, self.made);
        self.sent.push((now, session.id.clone()));
        let notice = Notice {
            key: key.clone(),
            title: format!("{} {what}", waiting::cut(&session.title, TITLE)),
            project: session.project.clone().filter(|name| !name.is_empty()),
            body,
            answers: answers.is_some(),
            ..Notice::default()
        };
        let shown = Shown {
            session: session.id.clone(),
            page,
            asked,
            answers,
            made: None,
            shows: None,
        };
        self.shown.insert(key, shown);
        Some(notice)
    }

    /// What a press on a notice does. Allow and Deny answer only what that very notice showed; on
    /// one this app does not know (it was started again since) they open the page, as a click does.
    pub fn press(&mut self, key: &str, press: Press) -> Does {
        let shown = self.shown.remove(key);
        if press == Press::Away {
            return Does::Nothing;
        }
        let page = match &shown {
            Some(shown) => Some(shown.page.clone()),
            None => page_in(key),
        };
        let Some(page) = page else {
            return Does::Nothing;
        };
        if let Some((id, _, names)) = shown.as_ref().and_then(|shown| shown.made.clone()) {
            return match press.action().filter(|action| names.contains(action)) {
                Some(action) => Does::Act {
                    id,
                    action,
                    shows: shown.and_then(|shown| shown.shows),
                    page,
                },
                None => Does::Page(page),
            };
        }
        match (shown.and_then(|shown| shown.answers), press) {
            (Some((request, whole)), Press::Allow | Press::Deny) => Does::Answer {
                request,
                allow: press == Press::Allow,
                whole,
                page,
            },
            _ => Does::Page(page),
        }
    }
}

/// The page a notice's key names, when it is one a notice leads to.
fn page_in(key: &str) -> Option<String> {
    let (page, _) = key.rsplit_once('#')?;
    let id = page
        .strip_prefix("/sessions/")
        .or(page.strip_prefix("/s/"))?;
    rules::is_id(id).then(|| page.into())
}

/// Vitrine runs it: the daemon's notifications are about these alone.
fn ours(session: &Session) -> bool {
    session.hosted_id.is_some()
}

/// Whether the person looks at the session's page.
fn is_here(session: &Session, here: Option<&str>) -> bool {
    let Some(here) = here else { return false };
    let mut parts = here.trim_start_matches('/').split('/');
    match (parts.next(), parts.next()) {
        (Some("sessions"), Some(id)) => session.hosted_id.as_deref() == Some(id),
        (Some("s"), Some(id)) => session.id == id,
        _ => false,
    }
}

/// Whether a text is one a notice shows in full: the server's own rule, looked at once more.
fn is_whole(text: &str) -> bool {
    !text.trim().is_empty()
        && text.encode_utf16().count() <= WHOLE
        && !text.chars().any(char::is_control)
}

fn millis(time: Duration) -> f64 {
    time.as_millis() as f64
}

/// As the session daemon says it (`minutes` in src/daemon/daemon.ts).
fn how_long(time: Duration) -> String {
    match (time.as_secs() + 30) / 60 {
        0 => format!("{} s", time.as_secs()),
        minutes => format!("{minutes} min"),
    }
}

/// How often the server hears that the app notifies; it holds that for 75 seconds.
const LEASE_EVERY: Duration = Duration::from_secs(30);
const LEASE_HOLDS: Duration = Duration::from_secs(75);

/// What the server was last told of the app's notifications, and when. Said either way, it tells the
/// server that the app runs.
#[derive(Default)]
pub struct Lease(Option<(bool, f64)>);

impl Lease {
    /// What to tell it now, if anything: whether the app notifies, at once when that changed and
    /// again every 30 seconds.
    pub fn due(&self, notifies: bool, now: f64) -> Option<bool> {
        let fresh = self
            .0
            .is_some_and(|(said, at)| said == notifies && now - at < millis(LEASE_EVERY));
        (!fresh).then_some(notifies)
    }

    /// The server took it; whether it was news.
    pub fn told(&mut self, notifies: bool, now: f64) -> bool {
        let before = self.0.replace((notifies, now));
        before.is_none_or(|(said, _)| said != notifies)
    }

    /// Whether the server takes the app for the one that notifies: until then the session daemon
    /// does, and one of them is enough.
    pub fn holds(&self, now: f64) -> bool {
        self.0
            .is_some_and(|(said, at)| said && now - at < millis(LEASE_HOLDS))
    }

    /// The server was down: the one that answers next has heard nothing.
    pub fn forget(&mut self) {
        self.0 = None;
    }
}

/// Whether the app is to notify: the system lets it, and the owner wants it. A server from before
/// the app's notifications says nothing of the latter, and its daemon goes on.
pub fn wanted(seen: &Seen, permission: Permission) -> bool {
    let on = matches!(seen, Seen::Now(now) if now.notify.as_ref().is_some_and(|notify| notify.on));
    on && permission == Permission::Allowed
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::waiting::{Notify, Request, Working};

    /// A clock's time to start from.
    const T: f64 = 1_800_000_000_000.0;
    const S: f64 = 1000.0;

    fn session(id: &str, since: f64) -> Session {
        Session {
            id: id.into(),
            hosted_id: Some(format!("h-{id}")),
            project: Some("Shop".into()),
            title: format!("Bake {id}"),
            since: Some(since),
        }
    }

    /// One that asks to run a command, held as this request.
    fn asks(id: &str, since: f64, request: &str, whole: Option<&str>) -> Asking {
        Asking {
            session: session(id, since),
            text: "Bash: npm test".into(),
            request: Some(Request {
                id: request.into(),
                kind: "permission".into(),
                tool: "Bash".into(),
                whole: whole.map(String::from),
            }),
        }
    }

    fn server(asking: Vec<Asking>, working: Vec<Session>, resting: &[&str]) -> Waiting {
        Waiting {
            count: asking.len(),
            asking,
            working: Working {
                total: working.len(),
                sessions: working,
            },
            resting: resting.iter().map(|id| id.to_string()).collect(),
            notify: Some(Notify {
                on: true,
                answers: true,
                hide: false,
            }),
            shortcut: None,
            capture: None,
            login: None,
            work: 0,
            saved: None,
            notices: None,
        }
    }

    /// A server that made these, and says that those that wait are `open`.
    fn made(show: Vec<Made>, open: Option<&[&str]>) -> Seen {
        let open = open.map(|ids| ids.iter().map(|id| id.to_string()).collect());
        let mut says = server(vec![], vec![], &[]);
        says.notices = Some(Making { show, open });
        Seen::Now(says)
    }

    fn one(id: &str, actions: &[&str]) -> Made {
        let button = |id: &&str| Action {
            id: id.to_string(),
            label: id.to_uppercase(),
        };
        Made {
            id: id.into(),
            title: "Fix the cart".into(),
            subtitle: "Asks for permission · shop".into(),
            body: "Bash: npm test".into(),
            picture: Some("/api/sessions/a/icon.png?size=256".into()),
            group: "session:a".into(),
            replaces: "session:a:permission".into(),
            urgent: true,
            sound: false,
            to: "/sessions/h-a".into(),
            actions: actions.iter().map(button).collect(),
            shows: (!actions.is_empty()).then(|| format!("shows-{id}")),
        }
    }

    #[test]
    fn what_the_server_made_is_shown_once_as_it_says_and_goes_with_its_answer() {
        let mut notices = going();
        let look = |notices: &mut Notices, show, open: Option<&[&str]>, here| {
            notices.look(&made(show, open), true, here, T)
        };
        let step = look(
            &mut notices,
            vec![one("n1", &["allow"])],
            Some(&["n1"]),
            None,
        );
        let [notice] = &step.show[..] else {
            panic!("{step:?}")
        };
        assert_eq!(notice.title, "Fix the cart");
        assert_eq!(
            notice.project.as_deref(),
            Some("Asks for permission · shop")
        );
        assert_eq!(notice.group.as_deref(), Some("session:a"));
        assert_eq!(notice.buttons.len(), 1);
        let same = look(
            &mut notices,
            vec![one("n1", &["allow"])],
            Some(&["n1"]),
            None,
        );
        assert_eq!(same, Step::default());
        // The server starts again and does not know yet: nothing is taken back.
        assert_eq!(look(&mut notices, vec![], None, None), Step::default());
        // The next takes its place under the same name.
        let next = look(
            &mut notices,
            vec![one("n2", &[])],
            Some(&["n1", "n2"]),
            None,
        );
        assert_eq!(next.show[0].key, notice.key);
        assert_eq!(next.withdraw, Vec::<String>::new());
        let over = look(&mut notices, vec![], Some(&[]), None);
        assert_eq!(over.withdraw, [notice.key.clone()]);
        // Not for the page in front.
        let front = look(
            &mut notices,
            vec![one("n3", &[])],
            Some(&["n3"]),
            Some("/sessions/h-a"),
        );
        assert_eq!(front, Step::default());
    }

    #[test]
    fn a_press_on_one_the_server_made_says_which_button_or_opens_the_page() {
        let page = Does::Page("/sessions/h-a".into());
        let press = |by_hand: bool, press: Press| {
            let mut notices = going();
            notices.by_hand = by_hand;
            let seen = made(vec![one("n1", &["choice:0", "choice:1"])], Some(&["n1"]));
            let key = notices.look(&seen, true, None, T).show.remove(0).key;
            (notices.press(&key, press), notices.press(&key, press))
        };
        let act = Does::Act {
            id: "n1".into(),
            action: "choice:1".into(),
            shows: Some("shows-n1".into()),
            page: "/sessions/h-a".into(),
        };
        assert_eq!(press(true, Press::Choice(1)), (act, page.clone()));
        assert_eq!(press(true, Press::Choice(2)).0, page);
        assert_eq!(press(true, Press::Allow).0, page);
        assert_eq!(press(true, Press::Open).0, page);
        assert_eq!(press(true, Press::Away).0, Does::Nothing);
        // Where a program can press, no answer stands on one.
        assert_eq!(press(false, Press::Choice(1)).0, page);
        assert_eq!(Press::of("choice:1"), Some(Press::Choice(1)));
        assert_eq!(Press::of("choice:x"), None);
    }

    #[test]
    fn a_press_on_one_whose_request_was_followed_by_another_answers_neither() {
        let asks = |id: &str| Made {
            replaces: format!("session:a:permission:{id}"),
            ..one(id, &["allow"])
        };
        let mut notices = going();
        let first = notices.look(&made(vec![asks("n1")], Some(&["n1"])), true, None, T);
        // Seen by the app, and not on the screen yet: the first may still be there.
        let next = notices.look(&made(vec![asks("n2")], Some(&["n2"])), true, None, T);
        assert_eq!(next.withdraw, [first.show[0].key.clone()]);
        assert_ne!(next.show[0].key, first.show[0].key);
        let page = Does::Page("/sessions/h-a".into());
        assert_eq!(notices.press(&first.show[0].key, Press::Allow), page);
        let act = Does::Act {
            id: "n2".into(),
            action: "allow".into(),
            shows: Some("shows-n2".into()),
            page: "/sessions/h-a".into(),
        };
        assert_eq!(notices.press(&next.show[0].key, Press::Allow), act);
    }

    fn quiet() -> Seen {
        Seen::Now(server(vec![], vec![], &[]))
    }

    fn asking(asking: Vec<Asking>) -> Seen {
        Seen::Now(server(asking, vec![], &[]))
    }

    /// One that notifies already, and saw nothing until now.
    fn going() -> Notices {
        let mut notices = Notices {
            by_hand: true,
            ..Notices::default()
        };
        assert_eq!(notices.look(&quiet(), true, None, T), Step::default());
        notices
    }

    fn titles(step: &Step) -> Vec<&str> {
        step.show.iter().map(|it| it.title.as_str()).collect()
    }

    #[test]
    fn a_session_that_newly_asks_is_shown_once_with_what_it_asks() {
        let mut notices = going();
        let seen = asking(vec![asks("a", T, "r1", Some("npm test"))]);
        let step = notices.look(&seen, true, None, T + 5.0 * S);
        let [notice] = &step.show[..] else {
            panic!("{step:?}");
        };
        assert_eq!(notice.title, "Bake a needs you");
        assert_eq!(notice.project.as_deref(), Some("Shop"));
        assert_eq!(notice.body, "Bash: npm test");
        assert!(notice.answers);
        for later in [10.0, 60.0, 600.0] {
            let step = notices.look(&seen, true, None, T + later * S);
            assert_eq!(step, Step::default());
        }
    }

    #[test]
    fn what_asked_before_the_app_notified_is_not_news() {
        let mut notices = Notices::default();
        let seen = asking(vec![asks("a", T, "r1", None)]);
        // The first look, one before the server took its word, one after it was down.
        for (seen, notifies) in [
            (&seen, true),
            (&quiet(), true),
            (&seen, false),
            (&seen, true),
            (&quiet(), true),
            (&Seen::Down, true),
            (&seen, true),
        ] {
            assert_eq!(notices.look(seen, notifies, None, T), Step::default());
        }
        let next = asking(vec![asks("a", T + S, "r2", None)]);
        assert_eq!(notices.look(&next, true, None, T + S).show.len(), 1);
    }

    #[test]
    fn the_next_question_of_a_session_is_new_and_takes_the_place_of_the_last() {
        let mut notices = going();
        let at = |request: &str| asking(vec![asks("a", T, request, Some("npm test"))]);
        let first = notices.look(&at("r1"), true, None, T).show.remove(0);
        let step = notices.look(&at("r2"), true, None, T + 40.0 * S);
        assert_eq!(step.withdraw, [first.key]);
        assert_eq!(step.show.len(), 1);
    }

    #[test]
    fn a_request_known_a_look_later_is_the_same_question() {
        let mut notices = going();
        let bare = Asking {
            request: None,
            ..asks("a", T, "", None)
        };
        assert_eq!(
            notices.look(&asking(vec![bare]), true, None, T).show.len(),
            1
        );
        let held = asking(vec![asks("a", T, "r1", Some("npm test"))]);
        let step = notices.look(&held, true, None, T + 40.0 * S);
        assert_eq!(step, Step::default());
    }

    #[test]
    fn a_question_answered_elsewhere_takes_its_notice_away() {
        let mut notices = going();
        let both = asking(vec![asks("a", T, "r1", None), asks("b", T, "r2", None)]);
        let shown = notices.look(&both, true, None, T).show;
        let left = asking(vec![asks("b", T, "r2", None)]);
        let step = notices.look(&left, true, None, T + 5.0 * S);
        assert_eq!(step.withdraw, [shown[0].key.clone()]);
        // Even when it no longer notifies, and after the server was away for a while.
        notices.look(&Seen::Down, false, None, T + 10.0 * S);
        let step = notices.look(&quiet(), false, None, T + 15.0 * S);
        assert_eq!(step.withdraw, [shown[1].key.clone()]);
        assert_eq!(notices.press(&shown[1].key, Press::Away), Does::Nothing);
    }

    #[test]
    fn a_long_turn_that_ends_is_news_and_a_short_one_or_an_ended_session_is_not() {
        let works = |ids: &[&str]| {
            let working = ids.iter().map(|id| session(id, T)).collect();
            Seen::Now(server(vec![], working, &[]))
        };
        let rests = |ids: &[&str]| Seen::Now(server(vec![], vec![], ids));
        let mut notices = going();
        notices.look(&works(&["a", "gone"]), true, None, T + 170.0 * S);
        let step = notices.look(&rests(&["a", "other"]), true, None, T + 175.0 * S);
        assert_eq!(titles(&step), ["Bake a finished"]);
        assert_eq!(step.show[0].body, "after 3 min");
        assert!(!step.show[0].answers);
        let step = notices.look(&rests(&["a", "other"]), true, None, T + 180.0 * S);
        assert_eq!(step, Step::default());
        // One that ended was never seen to rest; opened again much later, that is no news either.
        let step = notices.look(&rests(&["gone"]), true, None, T + 900.0 * S);
        assert_eq!(step, Step::default());

        let mut notices = going();
        notices.look(&works(&["a"]), true, None, T + 40.0 * S);
        let step = notices.look(&rests(&["a"]), true, None, T + 44.0 * S);
        assert_eq!(step, Step::default());
    }

    #[test]
    fn one_at_work_beyond_the_ten_named_is_not_taken_for_ended() {
        let mut notices = going();
        let mut many = server(vec![], vec![session("a", T)], &[]);
        notices.look(&Seen::Now(many.clone()), true, None, T);
        many.working.sessions = vec![session("b", T)];
        many.working.total = 11;
        for n in 1..=20 {
            let at = T + f64::from(n) * 10.0 * S;
            let step = notices.look(&Seen::Now(many.clone()), true, None, at);
            assert_eq!(step, Step::default());
        }
        many.resting = vec!["a".into()];
        let step = notices.look(&Seen::Now(many), true, None, T + 205.0 * S);
        assert_eq!(titles(&step), ["Bake a finished"]);
    }

    #[test]
    fn a_session_whose_page_is_in_front_and_one_run_elsewhere_get_none() {
        for here in ["/sessions/h-a", "/sessions/h-a/", "/s/a", "/s/a/files"] {
            let seen = asking(vec![asks("a", T, "r1", None)]);
            assert_eq!(going().look(&seen, true, Some(here), T), Step::default());
        }
        for here in ["/sessions", "/sessions/h-ab", "/todo", "/s/h-a", "/"] {
            let seen = asking(vec![asks("a", T, "r1", None)]);
            assert_eq!(going().look(&seen, true, Some(here), T).show.len(), 1);
        }
        let mut elsewhere = asks("a", T, "r1", None);
        elsewhere.session.hosted_id = None;
        let step = going().look(&asking(vec![elsewhere]), true, None, T);
        assert_eq!(step, Step::default());
    }

    #[test]
    fn one_a_session_in_thirty_seconds_and_a_question_held_back_comes_after() {
        let mut notices = going();
        let at = |request: &str| asking(vec![asks("a", T, request, None)]);
        assert_eq!(notices.look(&at("r1"), true, None, T).show.len(), 1);
        let step = notices.look(&at("r2"), true, None, T + 20.0 * S);
        assert!(step.show.is_empty());
        let step = notices.look(&at("r2"), true, None, T + 30.0 * S);
        assert_eq!(step.show.len(), 1);
    }

    #[test]
    fn six_a_minute_in_all() {
        let mut notices = going();
        let many = (0..8)
            .map(|n| asks(&format!("s{n}"), T, &format!("r{n}"), None))
            .collect();
        let seen = asking(many);
        assert_eq!(notices.look(&seen, true, None, T).show.len(), 6);
        assert_eq!(
            notices.look(&seen, true, None, T + 59.0 * S),
            Step::default()
        );
        assert_eq!(notices.look(&seen, true, None, T + 60.0 * S).show.len(), 2);
    }

    #[test]
    fn hidden_it_names_the_session_alone_and_answers_nothing() {
        let mut hidden = server(vec![asks("a", T, "r1", Some("npm test"))], vec![], &[]);
        hidden.notify.as_mut().unwrap().hide = true;
        let step = going().look(&Seen::Now(hidden), true, None, T);
        assert_eq!(titles(&step), ["Bake a needs you"]);
        assert_eq!(
            (step.show[0].body.as_str(), &step.show[0].project),
            ("", &None)
        );
        assert!(!step.show[0].answers);
    }

    #[test]
    fn it_answers_only_a_permission_shown_whole() {
        let answers = |change: &dyn Fn(&mut Waiting)| {
            let mut says = server(vec![asks("a", T, "r1", Some("npm test"))], vec![], &[]);
            change(&mut says);
            going().look(&Seen::Now(says), true, None, T).show[0].answers
        };
        fn request(says: &mut Waiting) -> &mut Request {
            says.asking[0].request.as_mut().unwrap()
        }
        assert!(answers(&|_| {}));
        assert!(!answers(
            &|says| says.notify.as_mut().unwrap().answers = false
        ));
        assert!(!answers(&|says| request(says).kind = "plan".into()));
        // A server that forgets its own rule is not followed.
        for whole in [None, Some(""), Some("npm test\nnpm publish")] {
            assert!(!answers(
                &|says| request(says).whole = whole.map(String::from)
            ));
        }
        assert!(answers(&|says| request(says).whole = Some("a".repeat(120))));
        assert!(!answers(&|says| request(says).whole = Some("a".repeat(121))));
    }

    #[test]
    fn a_press_answers_what_was_shown_or_opens_the_page_and_does_so_once() {
        let mut notices = going();
        let mut show = |request: &str, whole: Option<&str>, at: f64| {
            let seen = asking(vec![asks("a", T, request, whole)]);
            notices.look(&seen, true, None, at).show.remove(0).key
        };
        let keys = [
            show("r1", Some("npm test"), T),
            show("r2", Some("npm test"), T + 40.0 * S),
        ];
        let page = Does::Page("/sessions/h-a".into());
        // The first was replaced: what is asked now is not what it showed.
        assert_eq!(notices.press(&keys[0], Press::Allow), page);
        let answer = Does::Answer {
            request: "r2".into(),
            allow: true,
            whole: "npm test".into(),
            page: "/sessions/h-a".into(),
        };
        assert_eq!(notices.press(&keys[1], Press::Allow), answer);
        assert_eq!(notices.press(&keys[1], Press::Allow), page);

        let one = |whole: Option<&str>, press: Press| {
            let mut notices = going();
            let seen = asking(vec![asks("a", T, "r1", whole)]);
            let key = notices.look(&seen, true, None, T).show.remove(0).key;
            notices.press(&key, press)
        };
        assert!(matches!(
            one(Some("npm test"), Press::Deny),
            Does::Answer { allow: false, .. }
        ));
        assert_eq!(one(Some("npm test"), Press::Open), page);
        assert_eq!(one(None, Press::Allow), page);
        assert_eq!(one(Some("npm test"), Press::Away), Does::Nothing);
    }

    #[test]
    fn where_a_program_can_press_nothing_is_answered() {
        let mut notices = going();
        notices.by_hand = false;
        let seen = asking(vec![asks("a", T, "r1", Some("npm test"))]);
        let notice = notices.look(&seen, true, None, T).show.remove(0);
        assert_eq!(notice.body, "Bash: npm test");
        assert!(!notice.answers);
        let page = Does::Page("/sessions/h-a".into());
        assert_eq!(notices.press(&notice.key, Press::Allow), page);
    }

    #[test]
    fn a_notice_of_an_earlier_run_opens_its_page_and_no_other_key_does_a_thing() {
        let mut notices = Notices::default();
        for (key, page) in [
            ("/sessions/abc#1800000000000-1", Some("/sessions/abc")),
            ("/s/abc#1800000000000-1", Some("/s/abc")),
            ("/sessions/../settings#1-1", None),
            ("/settings#1-1", None),
            ("https://example.com/s/abc#1-1", None),
            ("/sessions/abc", None),
            ("", None),
        ] {
            let does = page.map_or(Does::Nothing, |page| Does::Page(page.into()));
            assert_eq!(notices.press(key, Press::Allow), does, "{key}");
        }
    }

    #[test]
    fn the_server_hears_every_thirty_seconds_and_once_when_it_ends() {
        let mut lease = Lease::default();
        assert_eq!(lease.due(false, T), Some(false));
        assert_eq!(lease.due(true, T), Some(true));
        // Not taken yet: said again at the next look, and nothing is shown until it is.
        assert_eq!(lease.due(true, T + 5.0 * S), Some(true));
        assert!(!lease.holds(T + 5.0 * S));
        assert!(lease.told(true, T + 5.0 * S));
        assert!(lease.holds(T + 5.0 * S));
        assert_eq!(lease.due(true, T + 34.0 * S), None);
        assert_eq!(lease.due(true, T + 35.0 * S), Some(true));
        assert!(!lease.told(true, T + 35.0 * S));
        assert!(!lease.holds(T + 110.0 * S));
        // That it no longer does is said at once, and then again: the app still runs.
        assert_eq!(lease.due(false, T + 36.0 * S), Some(false));
        assert!(lease.told(false, T + 36.0 * S));
        assert!(!lease.holds(T + 36.0 * S));
        assert_eq!(lease.due(false, T + 65.0 * S), None);
        assert_eq!(lease.due(false, T + 66.0 * S), Some(false));
        lease.told(true, T + 90.0 * S);
        lease.forget();
        assert_eq!(lease.due(true, T + 91.0 * S), Some(true));
    }

    #[test]
    fn it_notifies_when_the_system_and_the_owner_both_let_it() {
        let mut says = server(vec![], vec![], &[]);
        assert!(wanted(&Seen::Now(says.clone()), Permission::Allowed));
        for no in [Permission::Denied, Permission::NotAsked, Permission::None] {
            assert!(!wanted(&Seen::Now(says.clone()), no));
        }
        says.notify.as_mut().unwrap().on = false;
        assert!(!wanted(&Seen::Now(says.clone()), Permission::Allowed));
        says.notify = None;
        for seen in [Seen::Now(says), Seen::Older, Seen::Down] {
            assert!(!wanted(&seen, Permission::Allowed));
        }
    }
}

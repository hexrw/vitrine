//! What the menu bar item shows, as plain functions of what the server said: the number beside the
//! icon, the menu's rows, what a click on one does, and how soon to ask again.
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::rules::{self, is_id, record_page, Keys, Small};

/// A session as the server names it (`DesktopSession` in src/shared/types.ts).
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Session {
    pub id: String,
    pub hosted_id: Option<String>,
    pub project: Option<String>,
    pub title: String,
    /// Since when it asks or works, in milliseconds of the clock.
    pub since: Option<f64>,
}

/// One that asks, with what it asks in one line.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Asking {
    #[serde(flatten)]
    pub session: Session,
    pub text: String,
    /// What is held for the person's answer; None when Vitrine holds nothing for this session, and
    /// from a server older than the app's notifications.
    pub request: Option<Request>,
}

/// A held permission request, question or plan.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Request {
    pub id: String,
    pub kind: String,
    pub tool: String,
    /// All that is asked, when a notification may answer it (`wholeOf` in src/core/desktop.ts).
    pub whole: Option<String>,
}

/// What the owner wants of the app's notifications (Settings, Notifications).
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Notify {
    pub on: bool,
    /// Allow and Deny may stand on one.
    pub answers: bool,
    /// One names the session alone.
    pub hide: bool,
}

/// A notification as the server made it (`SystemNotice` in src/shared/types.ts).
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Made {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub body: String,
    /// The path of the session's picture on the server.
    pub picture: Option<String>,
    /// Those of one group stack.
    pub group: String,
    /// A newer one with the same word takes the older one's place.
    pub replaces: String,
    /// It waits for an answer, and is over with it.
    pub urgent: bool,
    pub sound: bool,
    /// The page a click opens.
    pub to: String,
    pub actions: Vec<Action>,
    /// The server's name for what it asks and shows, which a press says; None without buttons, and
    /// from a server that gives none.
    pub shows: Option<String>,
}

/// A button the server put on one.
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct Action {
    pub id: String,
    pub label: String,
}

/// The notifications the server made for this app, and which still wait for an answer
/// (`DesktopNotices`).
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
pub struct Making {
    pub show: Vec<Made>,
    /// None while the server does not know yet.
    pub open: Option<Vec<String>>,
}

/// The sessions at work: all of them counted, the latest active named.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
pub struct Working {
    pub total: usize,
    pub sessions: Vec<Session>,
}

/// The part of the server's answer (`GET /api/desktop/status`) that the menu and the notifications
/// (notices.rs) are made of.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
pub struct Waiting {
    /// Everything that waits on the person: the sessions that ask, and what To do holds.
    pub count: usize,
    pub asking: Vec<Asking>,
    pub working: Working,
    /// The sessions Vitrine runs that rest now, by their ids.
    #[serde(default)]
    pub resting: Vec<String>,
    /// None from a server older than the app's notifications.
    pub notify: Option<Notify>,
    /// None from a server that makes none: the app then works out its own (notices.rs).
    pub notices: Option<Making>,
    /// The shortcut the owner set for the panel; None for the app's own, and from an older server.
    #[serde(rename = "panelShortcut")]
    pub shortcut: Option<String>,
    /// The shortcut for quick capture, the owner's or Vitrine's own; None from a server without that
    /// page.
    #[serde(rename = "captureShortcut")]
    pub capture: Option<String>,
    /// Whether the app is to start at login (login.rs); None from an older server.
    #[serde(rename = "openAtLogin")]
    pub login: Option<bool>,
    /// How many allowed requests of sessions wait to be done here (system/work.rs).
    #[serde(default)]
    pub work: usize,
    /// Another word once the person's saved actions are others (system/menu.rs); None for none.
    #[serde(default)]
    pub saved: Option<String>,
}

/// One of the person's saved actions (`DesktopAction` in src/shared/types.ts).
#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Saved {
    pub id: String,
    pub name: String,
    /// It has inputs, which a page asks for.
    pub asks: bool,
    /// Why its last run failed; None when it did not.
    pub failed: Option<String>,
}

/// What the last look at the server gave.
#[derive(Clone, Debug, PartialEq)]
pub enum Seen {
    /// Nothing answered.
    Down,
    /// A Vitrine from before the menu bar item, which does not say what waits.
    Older,
    Now(Waiting),
}

/// How long until the next look: sooner while a session asks or works, or has something to do here.
pub fn next_look(seen: &Seen) -> Duration {
    let lively = matches!(seen, Seen::Now(now) if !now.asking.is_empty() || now.working.total > 0 || now.work > 0);
    Duration::from_secs(if lively { 5 } else { 15 })
}

/// Whether the server has the page of quick capture.
pub fn captures(seen: &Seen) -> bool {
    matches!(seen, Seen::Now(now) if now.capture.is_some())
}

/// The shortcut this answer asks for. The panel's: the owner's, else the app's own, which also stands
/// in for one this app cannot read. Quick capture's: what the server says, unless the panel has the
/// same. None when nothing answered.
pub fn shortcut(seen: &Seen, small: Small) -> Option<&str> {
    let known = |text: &&str| rules::shortcut(text).is_some();
    let panel = match seen {
        Seen::Down => return None,
        Seen::Older => rules::SHORTCUT,
        Seen::Now(now) => now
            .shortcut
            .as_deref()
            .filter(known)
            .unwrap_or(rules::SHORTCUT),
    };
    match (small, seen) {
        (Small::Panel, _) => Some(panel),
        (Small::Capture, Seen::Now(now)) => now
            .capture
            .as_deref()
            .filter(known)
            .filter(|text| *text != panel),
        (Small::Capture, _) => None,
    }
}

/// The number beside the icon and on the Dock's; None for none.
pub fn count(seen: &Seen) -> Option<usize> {
    match seen {
        Seen::Now(now) if now.count > 0 => Some(now.count),
        _ => None,
    }
}

/// What a click on a row does. All but one of these show something or quit the app; nothing answers
/// a session.
#[derive(Clone, Debug, PartialEq)]
pub enum Act {
    /// Opens this page of the server in the main window.
    Page(String),
    Panel,
    Capture,
    /// Runs the person's saved action of this id.
    Run(String),
    Open,
    Quit,
}

impl Act {
    /// The name the menu knows the row by. It says the whole act, so a click on a menu that was
    /// replaced a moment ago still does what the row said.
    pub fn id(&self) -> String {
        match self {
            Act::Page(path) => format!("tray:{path}"),
            Act::Panel => "tray:panel".into(),
            Act::Capture => "tray:capture".into(),
            Act::Run(id) => format!("tray:run:{id}"),
            Act::Open => "tray:open".into(),
            Act::Quit => "tray:quit".into(),
        }
    }

    /// None for a row of another menu.
    pub fn of(id: &str) -> Option<Act> {
        match id.strip_prefix("tray:")? {
            "panel" => Some(Act::Panel),
            "capture" => Some(Act::Capture),
            "open" => Some(Act::Open),
            "quit" => Some(Act::Quit),
            path if path.starts_with('/') => Some(Act::Page(path.into())),
            other => {
                let id = other.strip_prefix("run:").filter(|id| is_id(id))?;
                Some(Act::Run(id.into()))
            }
        }
    }
}

/// A row of the menu.
#[derive(Clone, Debug, PartialEq)]
pub enum Row {
    /// `act`: what a click does; None for a line that only says something. `keys`: the shortcut that
    /// stands beside it.
    Line {
        text: String,
        act: Option<Act>,
        keys: Option<String>,
    },
    Split,
}

/// The most sessions that ask, and that work, by name; the menu says how many more there are.
const ASKING: usize = 10;
const WORKING: usize = 5;
/// The most saved actions; the server names no more.
const SAVED: usize = 5;
/// The most of a title and of a project's name, in characters: a menu is as wide as its widest row.
const TITLE: usize = 48;
const PROJECT: usize = 24;

/// Said under a small window's row when there is no shortcut to show beside it.
const TAKEN: &str = "The shortcut is taken by another program";
const NEVER: &str = "Wayland gives programs no shortcut";

/// The menu's rows. `panel`, `capture`: how the shortcut of each is with this app. `saved`: the
/// person's saved actions.
pub fn rows(seen: &Seen, panel: &Keys, capture: &Keys, saved: &[Saved]) -> Vec<Row> {
    let mut rows = match seen {
        Seen::Down => vec![said("Vitrine is not running")],
        Seen::Older => vec![said("Update Vitrine to see here what waits on you")],
        Seen::Now(now) => status(now),
    };
    rows.push(Row::Split);
    // There is no panel without the server, and Open Vitrine offers to start it.
    let act = (*seen != Seen::Down).then_some(Act::Panel);
    rows.extend(small("Needs you panel", act, panel));
    if captures(seen) {
        rows.extend(small("Quick capture", Some(Act::Capture), capture));
    }
    // The server hands out what is run, so there is none without it.
    if matches!(seen, Seen::Now(_)) && !saved.is_empty() {
        rows.push(Row::Split);
        rows.push(said("Actions"));
        rows.extend(saved.iter().take(SAVED).flat_map(runs));
        rows.push(Row::Split);
    }
    rows.push(does("Open Vitrine".into(), Act::Open));
    rows.push(does("Quit Vitrine".into(), Act::Quit));
    rows
}

/// A small window's row, and why it has no shortcut when it has none.
fn small(text: &str, act: Option<Act>, keys: &Keys) -> Vec<Row> {
    let mut rows = vec![Row::Line {
        text: text.into(),
        act,
        keys: keys.ours().map(String::from),
    }];
    match keys {
        Keys::Taken(_) => rows.push(said(TAKEN)),
        Keys::Never => rows.push(said(NEVER)),
        Keys::Ours(_) | Keys::Unasked => {}
    }
    rows
}

fn status(now: &Waiting) -> Vec<Row> {
    let mut rows: Vec<Row> = now
        .asking
        .iter()
        .take(ASKING)
        .map(|asks| leads_to(&asks.session, Some(&asks.text)))
        .collect();
    let rest = now.count.saturating_sub(rows.len());
    if rest > 0 {
        let more = if rows.is_empty() { "" } else { "more " };
        rows.push(does(
            format!("{rest} {more}in To do"),
            Act::Page("/todo".into()),
        ));
    }
    if rows.is_empty() {
        rows.push(said("Nothing waits on you"));
    }
    rows.push(Row::Split);
    rows.push(said(&format!("Working: {}", now.working.total)));
    let working = now.working.sessions.iter().take(WORKING);
    rows.extend(working.map(|session| leads_to(session, None)));
    rows
}

/// A saved action's row, and under it why its last run failed. One with inputs opens the page that
/// asks for them, which the dots say.
fn runs(action: &Saved) -> Vec<Row> {
    let name = cut(&action.name, TITLE);
    let (text, act) = if action.asks {
        let page = format!("/settings?group=desktop&run={}", action.id);
        (format!("{name}…"), Act::Page(page))
    } else {
        (name, Act::Run(action.id.clone()))
    };
    let mut rows = vec![Row::Line {
        text,
        act: is_id(&action.id).then_some(act),
        keys: None,
    }];
    if let Some(why) = &action.failed {
        rows.push(said(&format!("Failed: {}", cut(why, TITLE))));
    }
    rows
}

fn said(text: &str) -> Row {
    Row::Line {
        text: text.into(),
        act: None,
        keys: None,
    }
}

fn does(text: String, act: Act) -> Row {
    Row::Line {
        text,
        act: Some(act),
        keys: None,
    }
}

/// A session's row: "Shop · Checkout: Which colour?", which opens it.
fn leads_to(session: &Session, asks: Option<&str>) -> Row {
    let mut text = cut(&session.title, TITLE);
    if let Some(project) = session.project.as_deref().filter(|name| !name.is_empty()) {
        text = format!("{} · {text}", cut(project, PROJECT));
    }
    if let Some(asks) = asks.filter(|asks| !asks.is_empty()) {
        text = format!("{text}: {asks}");
    }
    Row::Line {
        text,
        act: page_of(session).map(Act::Page),
        keys: None,
    }
}

/// Where a session is opened from the menu and a notification: on the Sessions page when Vitrine runs it, where it can
/// be answered, else its record. One that asks or works is awake, so this wakes none.
pub fn page_of(session: &Session) -> Option<String> {
    match &session.hosted_id {
        Some(id) if is_id(id) => Some(format!("/sessions/{id}")),
        _ if is_id(&session.id) => Some(record_page(&session.id)),
        _ => None,
    }
}

/// The start of a text, in at most this many characters, with an ellipsis when some is left out.
pub fn cut(text: &str, most: usize) -> String {
    if text.chars().count() <= most {
        return text.into();
    }
    let start: String = text.chars().take(most - 1).collect();
    format!("{}…", start.trim_end())
}

/// A text as a menu takes it, where a single `&` marks a key and is not shown.
pub fn for_menu(text: &str) -> String {
    text.replace('&', "&&")
}

/// The menu in one line of JSON, for a test to read: the count, and each row under its number as
/// `menu <number>` takes it (rules::order).
pub fn told(seen: &Seen, rows: &[Row]) -> String {
    #[derive(Serialize)]
    struct Told<'a> {
        row: usize,
        text: &'a str,
        does: Option<String>,
        shortcut: Option<&'a str>,
    }
    let rows: Vec<Told> = rows
        .iter()
        .enumerate()
        .filter_map(|(at, row)| match row {
            Row::Line { text, act, keys } => Some(Told {
                row: at + 1,
                text,
                does: act.as_ref().map(Act::id),
                shortcut: keys.as_deref(),
            }),
            Row::Split => None,
        })
        .collect();
    let up = *seen != Seen::Down;
    serde_json::json!({ "up": up, "count": count(seen), "rows": rows }).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(id: &str, hosted: Option<&str>, project: &str, title: &str) -> Session {
        Session {
            id: id.into(),
            hosted_id: hosted.map(String::from),
            project: Some(project.into()),
            title: title.into(),
            since: None,
        }
    }

    fn asking(session: Session, text: &str) -> Asking {
        Asking {
            session,
            text: text.into(),
            request: None,
        }
    }

    fn now(count: usize, asking: Vec<Asking>, working: Vec<Session>) -> Seen {
        let total = working.len();
        Seen::Now(Waiting {
            count,
            asking,
            working: Working {
                total,
                sessions: working,
            },
            ..Waiting::default()
        })
    }

    fn ours() -> Keys {
        Keys::Ours("Ctrl+Option+K".into())
    }

    fn rows(seen: &Seen, panel: &Keys, capture: &Keys) -> Vec<Row> {
        super::rows(seen, panel, capture, &[])
    }

    /// The rows as text and act; "-" for a separator.
    fn read(rows: &[Row]) -> Vec<(String, Option<String>)> {
        rows.iter()
            .map(|row| match row {
                Row::Line { text, act, .. } => (text.clone(), act.as_ref().map(Act::id)),
                Row::Split => ("-".into(), None),
            })
            .collect()
    }

    fn line(text: &str, act: Option<&str>) -> (String, Option<String>) {
        (text.into(), act.map(String::from))
    }

    /// What every menu ends with; `panel`: whether there is one.
    fn tail(panel: bool) -> Vec<(String, Option<String>)> {
        vec![
            line("-", None),
            line("Needs you panel", panel.then_some("tray:panel")),
            line("Open Vitrine", Some("tray:open")),
            line("Quit Vitrine", Some("tray:quit")),
        ]
    }

    #[test]
    fn the_server_s_answer_is_read_and_what_is_new_in_it_left_alone() {
        let said = r#"{"version":"1.2.3","daemon":true,"count":2,
            "asking":[{"id":"a","hostedId":"h","project":null,"title":"Checkout",
                       "kind":"question","text":"Blue?","since":5,"later":1}],
            "working":{"total":1,"sessions":[{"id":"b","hostedId":null,"project":"Shop","title":"Tax"}]}}"#;
        let read: Waiting = serde_json::from_str(said).unwrap();
        assert_eq!(read.count, 2);
        assert_eq!(read.asking[0].session.hosted_id.as_deref(), Some("h"));
        assert_eq!(read.asking[0].text, "Blue?");
        assert_eq!(read.working.sessions[0], session("b", None, "Shop", "Tax"));
        assert_eq!(read.shortcut, None);
        // Without them it is an older server's.
        let older = r#"{"version":"1.2.3","daemon":true}"#;
        assert!(serde_json::from_str::<Waiting>(older).is_err());
    }

    #[test]
    fn who_asks_who_works_and_what_can_be_opened() {
        let seen = now(
            3,
            vec![
                asking(
                    session("a", Some("h"), "Shop", "Checkout"),
                    "Blue or green?",
                ),
                asking(session("b", None, "", "Tax rules"), "Bash: make all"),
            ],
            vec![session("c", Some("w"), "Shop", "Search")],
        );
        let mut wanted = vec![
            line("Shop · Checkout: Blue or green?", Some("tray:/sessions/h")),
            line("Tax rules: Bash: make all", Some("tray:/s/b")),
            line("1 more in To do", Some("tray:/todo")),
            line("-", None),
            line("Working: 1", None),
            line("Shop · Search", Some("tray:/sessions/w")),
        ];
        wanted.extend(tail(true));
        assert_eq!(read(&rows(&seen, &ours(), &Keys::Unasked)), wanted);
    }

    #[test]
    fn nothing_waits_or_only_to_do_does() {
        let quiet = read(&rows(
            &now(0, vec![], vec![]),
            &Keys::Unasked,
            &Keys::Unasked,
        ));
        assert_eq!(quiet[0], line("Nothing waits on you", None));
        assert_eq!(quiet[2], line("Working: 0", None));
        assert_eq!(quiet[3..], tail(true));
        let items = read(&rows(
            &now(4, vec![], vec![]),
            &Keys::Unasked,
            &Keys::Unasked,
        ));
        assert_eq!(items[0], line("4 in To do", Some("tray:/todo")));
        assert_eq!(items[1], line("-", None));
    }

    #[test]
    fn a_long_list_is_cut_and_says_how_many_more() {
        let many = |n: usize| -> Vec<Session> {
            (0..n)
                .map(|at| session(&format!("s{at}"), None, "Shop", "Title"))
                .collect()
        };
        let asks = many(14).into_iter().map(|s| asking(s, "Yes?")).collect();
        let shown = read(&rows(
            &now(14, asks, many(9)),
            &Keys::Unasked,
            &Keys::Unasked,
        ));
        assert_eq!(shown[9].1.as_deref(), Some("tray:/s/s9"));
        assert_eq!(shown[10], line("4 more in To do", Some("tray:/todo")));
        assert_eq!(shown[12], line("Working: 9", None));
        assert_eq!(shown[17].1.as_deref(), Some("tray:/s/s4"));
        assert_eq!(shown[18..], tail(true));
    }

    #[test]
    fn a_server_that_is_down_or_older_says_so_and_counts_nothing() {
        let mut down = vec![line("Vitrine is not running", None)];
        down.extend(tail(false));
        assert_eq!(read(&rows(&Seen::Down, &ours(), &Keys::Unasked)), down);
        let older = read(&rows(&Seen::Older, &ours(), &Keys::Unasked));
        assert!(older[0].0.starts_with("Update Vitrine"));
        assert_eq!(older[1..], tail(true));
        assert_eq!(count(&Seen::Down), None);
        assert_eq!(count(&Seen::Older), None);
        assert_eq!(count(&now(0, vec![], vec![])), None);
        assert_eq!(count(&now(3, vec![], vec![])), Some(3));
    }

    #[test]
    fn the_shortcut_stands_beside_the_panel_only_when_it_is_ours() {
        let quiet = now(0, vec![], vec![]);
        let beside = |keys: &Keys| -> Vec<Option<String>> {
            let rows = rows(&quiet, keys, &Keys::Unasked).into_iter();
            rows.filter_map(|row| match row {
                Row::Line { keys, .. } => Some(keys),
                Row::Split => None,
            })
            .collect()
        };
        let set = Some("Ctrl+Option+K".to_string());
        assert_eq!(beside(&ours()), [None, None, set, None, None]);
        assert_eq!(beside(&Keys::Unasked), vec![None; 5]);
        let taken = Keys::Taken("Ctrl+Option+K".into());
        assert_eq!(beside(&taken), vec![None; 6]);
    }

    #[test]
    fn a_line_under_the_panel_says_why_it_has_no_shortcut() {
        for seen in [now(0, vec![], vec![]), Seen::Down] {
            for (keys, says) in [
                (Keys::Taken("Ctrl+Option+K".into()), TAKEN),
                (Keys::Never, NEVER),
            ] {
                let shown = read(&rows(&seen, &keys, &Keys::Unasked));
                let panel = shown.iter().position(|row| row.0 == "Needs you panel");
                assert_eq!(shown[panel.unwrap() + 1], line(says, None));
            }
        }
    }

    #[test]
    fn the_server_says_which_shortcut_and_a_silent_one_changes_nothing() {
        let set = |text: Option<&str>| {
            Seen::Now(Waiting {
                shortcut: text.map(String::from),
                ..Waiting::default()
            })
        };
        assert_eq!(
            shortcut(&set(Some("Command+F5")), Small::Panel),
            Some("Command+F5")
        );
        assert_eq!(shortcut(&set(None), Small::Panel), Some(rules::SHORTCUT));
        assert_eq!(
            shortcut(&set(Some("Hyper+F5")), Small::Panel),
            Some(rules::SHORTCUT)
        );
        assert_eq!(shortcut(&Seen::Older, Small::Panel), Some(rules::SHORTCUT));
        assert_eq!(shortcut(&Seen::Down, Small::Panel), None);
        let said = r#"{"count":0,"asking":[],"working":{"total":0,"sessions":[]},
            "panelShortcut":"Ctrl+Option+K"}"#;
        let read: Waiting = serde_json::from_str(said).unwrap();
        assert_eq!(read.shortcut.as_deref(), Some("Ctrl+Option+K"));
        assert_eq!((read.resting, read.notify), (vec![], None));
    }

    #[test]
    fn quick_capture_is_there_when_the_server_has_its_page() {
        let set = |panel: Option<&str>, capture: Option<&str>| {
            Seen::Now(Waiting {
                shortcut: panel.map(String::from),
                capture: capture.map(String::from),
                ..Waiting::default()
            })
        };
        let of = |seen: &Seen| shortcut(seen, Small::Capture).map(String::from);
        let there = set(None, Some("Ctrl+Option+N"));
        assert_eq!(of(&there).as_deref(), Some("Ctrl+Option+N"));
        // The panel's own keys stay the panel's, its usual ones too.
        assert_eq!(of(&set(Some("Ctrl+Option+N"), Some("Ctrl+Option+N"))), None);
        assert_eq!(of(&set(None, Some(rules::SHORTCUT))), None);
        assert_eq!(of(&set(None, Some("Hyper+N"))), None);
        for older in [set(None, None), Seen::Older, Seen::Down] {
            assert_eq!(of(&older), None);
            assert!(!captures(&older));
            let shown = read(&rows(&older, &ours(), &Keys::Never));
            assert!(shown.iter().all(|row| row.0 != "Quick capture"));
        }
        let shown = read(&rows(&there, &ours(), &Keys::Never));
        let at = shown.iter().position(|row| row.0 == "Quick capture");
        assert_eq!(shown[at.unwrap()].1.as_deref(), Some("tray:capture"));
        assert_eq!(shown[at.unwrap() + 1], line(NEVER, None));
        assert_eq!(Act::of("tray:capture"), Some(Act::Capture));
        let said = r#"{"count":0,"asking":[],"working":{"total":0,"sessions":[]},
            "captureShortcut":"Ctrl+Option+N"}"#;
        assert!(captures(&Seen::Now(serde_json::from_str(said).unwrap())));
    }

    #[test]
    fn the_saved_actions_run_at_a_click_or_ask_on_a_page_first() {
        let action = |id: &str, name: &str, asks, failed: Option<&str>| Saved {
            id: id.into(),
            name: name.into(),
            asks,
            failed: failed.map(String::from),
        };
        let mut saved = vec![
            action("a1", "Say the address", false, Some("Safari is not open.")),
            action("a2", "Show a folder", true, None),
            action("../x", "Odd", false, None),
        ];
        let quiet = now(0, vec![], vec![]);
        let shown = |seen: &Seen, saved: &[Saved]| {
            read(&super::rows(seen, &Keys::Unasked, &Keys::Unasked, saved))
        };
        let menu = shown(&quiet, &saved);
        let from = menu.iter().position(|row| row.0 == "Actions").unwrap();
        let wanted = [
            line("Actions", None),
            line("Say the address", Some("tray:run:a1")),
            line("Failed: Safari is not open.", None),
            line(
                "Show a folder…",
                Some("tray:/settings?group=desktop&run=a2"),
            ),
            line("Odd", None),
            line("-", None),
            line("Open Vitrine", Some("tray:open")),
        ];
        assert_eq!(menu[from..from + wanted.len()], wanted);
        assert_eq!(menu[from - 1], line("-", None));
        // Nothing runs without the server, nor from one that does not list them.
        for seen in [Seen::Down, Seen::Older] {
            assert!(shown(&seen, &saved).iter().all(|row| row.0 != "Actions"));
        }
        saved.extend((0..9).map(|n| action(&format!("b{n}"), "More", false, None)));
        let menu = shown(&quiet, &saved);
        assert_eq!(menu.iter().filter(|row| row.0 == "More").count(), 2);
    }

    #[test]
    fn what_the_notifications_need_is_read_beside_it() {
        let said = r#"{"count":1,
            "asking":[{"id":"a","hostedId":"h","project":null,"title":"Bake","kind":"permission",
                "text":"Bash: npm test","since":1800000000000,
                "request":{"id":"r1","kind":"permission","tool":"Bash","whole":"npm test"}}],
            "working":{"total":1,"sessions":[{"id":"b","hostedId":null,"project":"Shop",
                "title":"Mix","since":null}]},
            "resting":["c"],"notify":{"on":true,"answers":false,"hide":true}}"#;
        let read: Waiting = serde_json::from_str(said).unwrap();
        assert_eq!(read.asking[0].session.since, Some(1.8e12));
        let request = read.asking[0].request.as_ref().unwrap();
        assert_eq!(
            (request.id.as_str(), request.whole.as_deref()),
            ("r1", Some("npm test"))
        );
        assert_eq!(read.working.sessions[0].since, None);
        assert_eq!(read.resting, ["c"]);
        let notify = read.notify.unwrap();
        assert_eq!(
            (notify.on, notify.answers, notify.hide),
            (true, false, true)
        );
    }

    #[test]
    fn an_id_that_is_none_leads_nowhere() {
        let odd = now(
            1,
            vec![asking(session("../x", None, "Shop", "Odd"), "?")],
            vec![],
        );
        assert_eq!(
            read(&rows(&odd, &Keys::Unasked, &Keys::Unasked))[0],
            line("Shop · Odd: ?", None)
        );
        let half = session("a", Some("../x"), "Shop", "Odd");
        assert_eq!(page_of(&half).as_deref(), Some("/s/a"));
    }

    #[test]
    fn a_row_is_known_by_what_it_does() {
        for act in [
            Act::Page("/sessions/abc".into()),
            Act::Panel,
            Act::Run("abc".into()),
            Act::Open,
            Act::Quit,
        ] {
            assert_eq!(Act::of(&act.id()), Some(act));
        }
        for id in [
            "reload",
            "back",
            "tray:",
            "tray:allow",
            "panel",
            "tray:run:",
            "tray:run:../x",
        ] {
            assert_eq!(Act::of(id), None, "{id}");
        }
    }

    #[test]
    fn it_looks_sooner_while_something_goes_on() {
        let one = || vec![session("a", None, "Shop", "Title")];
        let asks = vec![asking(session("a", None, "Shop", "Title"), "Yes?")];
        let secs = |seen: Seen| next_look(&seen).as_secs();
        assert_eq!(secs(now(1, asks, vec![])), 5);
        assert_eq!(secs(now(0, vec![], one())), 5);
        assert_eq!(secs(now(2, vec![], vec![])), 15);
        assert_eq!(secs(Seen::Older), 15);
        assert_eq!(secs(Seen::Down), 15);
    }

    #[test]
    fn a_text_fits_and_shows_its_ampersands() {
        assert_eq!(cut("short", 5), "short");
        assert_eq!(cut("a longer title", 9), "a longer…");
        assert_eq!(cut("žluťoučký kůň", 10), "žluťoučký…");
        assert_eq!(for_menu("make a && make b"), "make a &&&& make b");
    }

    #[test]
    fn a_test_reads_the_menu_as_one_line() {
        let seen = now(
            1,
            vec![asking(session("a", None, "Shop", "Title"), "Yes?")],
            vec![],
        );
        let told: serde_json::Value =
            serde_json::from_str(&told(&seen, &rows(&seen, &ours(), &Keys::Unasked))).unwrap();
        assert_eq!(told["count"], 1);
        assert_eq!(told["up"], true);
        assert_eq!(told["rows"][0]["does"], "tray:/s/a");
        assert_eq!(told["rows"][0]["row"], 1);
        // The separator after it is counted, not told.
        assert_eq!(told["rows"][1]["row"], 3);
        assert_eq!(told["rows"][1]["shortcut"], serde_json::Value::Null);
        assert_eq!(told["rows"][2]["shortcut"], "Ctrl+Option+K");
    }
}

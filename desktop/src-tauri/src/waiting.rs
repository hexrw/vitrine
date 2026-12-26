//! What the menu bar item shows, as plain functions of what the server said: the number beside the
//! icon, the menu's rows, what a click on one does, and how soon to ask again.
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::rules::{is_id, record_page};

/// A session as the server names it (`DesktopSession` in src/shared/types.ts).
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Session {
    pub id: String,
    pub hosted_id: Option<String>,
    pub project: Option<String>,
    pub title: String,
}

/// One that asks, with what it asks in one line.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Asking {
    #[serde(flatten)]
    pub session: Session,
    pub text: String,
}

/// The sessions at work: all of them counted, the latest active named.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
pub struct Working {
    pub total: usize,
    pub sessions: Vec<Session>,
}

/// The part of the server's answer (`GET /api/desktop/status`) that the menu shows.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
pub struct Waiting {
    /// Everything that waits on the person: the sessions that ask, and what To do holds.
    pub count: usize,
    pub asking: Vec<Asking>,
    pub working: Working,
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

/// How long until the next look: sooner while a session asks or works.
pub fn next_look(seen: &Seen) -> Duration {
    let lively = matches!(seen, Seen::Now(now) if !now.asking.is_empty() || now.working.total > 0);
    Duration::from_secs(if lively { 5 } else { 15 })
}

/// The number beside the icon and on the Dock's; None for none.
pub fn count(seen: &Seen) -> Option<usize> {
    match seen {
        Seen::Now(now) if now.count > 0 => Some(now.count),
        _ => None,
    }
}

/// What a click on a row does. Everything here shows something or quits the app; nothing answers.
#[derive(Clone, Debug, PartialEq)]
pub enum Act {
    /// Opens this page of the server in the main window.
    Page(String),
    Panel,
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
            Act::Open => "tray:open".into(),
            Act::Quit => "tray:quit".into(),
        }
    }

    /// None for a row of another menu.
    pub fn of(id: &str) -> Option<Act> {
        match id.strip_prefix("tray:")? {
            "panel" => Some(Act::Panel),
            "open" => Some(Act::Open),
            "quit" => Some(Act::Quit),
            path if path.starts_with('/') => Some(Act::Page(path.into())),
            _ => None,
        }
    }
}

/// A row of the menu.
#[derive(Clone, Debug, PartialEq)]
pub enum Row {
    /// `act`: what a click does; None for a line that only says something. `keys`: whether the
    /// panel's shortcut stands beside it.
    Line {
        text: String,
        act: Option<Act>,
        keys: bool,
    },
    Split,
}

/// The most sessions that ask, and that work, by name; the menu says how many more there are.
const ASKING: usize = 10;
const WORKING: usize = 5;
/// The most of a title and of a project's name, in characters: a menu is as wide as its widest row.
const TITLE: usize = 48;
const PROJECT: usize = 24;

/// The menu's rows. `keys`: whether the panel's shortcut is this app's.
pub fn rows(seen: &Seen, keys: bool) -> Vec<Row> {
    let mut rows = match seen {
        Seen::Down => vec![said("Vitrine is not running")],
        Seen::Older => vec![said("Update Vitrine to see here what waits on you")],
        Seen::Now(now) => status(now),
    };
    rows.push(Row::Split);
    rows.push(Row::Line {
        text: "Needs you panel".into(),
        // There is none without the server, and Open Vitrine offers to start it.
        act: (*seen != Seen::Down).then_some(Act::Panel),
        keys,
    });
    rows.push(does("Open Vitrine".into(), Act::Open));
    rows.push(does("Quit Vitrine".into(), Act::Quit));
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

fn said(text: &str) -> Row {
    Row::Line {
        text: text.into(),
        act: None,
        keys: false,
    }
}

fn does(text: String, act: Act) -> Row {
    Row::Line {
        text,
        act: Some(act),
        keys: false,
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
        keys: false,
    }
}

/// Where a session is opened from the menu: on the Sessions page when Vitrine runs it, where it can
/// be answered, else its record. One that asks or works is awake, so this wakes none.
fn page_of(session: &Session) -> Option<String> {
    match &session.hosted_id {
        Some(id) if is_id(id) => Some(format!("/sessions/{id}")),
        _ if is_id(&session.id) => Some(record_page(&session.id)),
        _ => None,
    }
}

/// The start of a text, in at most this many characters, with an ellipsis when some is left out.
fn cut(text: &str, most: usize) -> String {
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
        shortcut: bool,
    }
    let rows: Vec<Told> = rows
        .iter()
        .enumerate()
        .filter_map(|(at, row)| match row {
            Row::Line { text, act, keys } => Some(Told {
                row: at + 1,
                text,
                does: act.as_ref().map(Act::id),
                shortcut: *keys,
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
        }
    }

    fn asking(session: Session, text: &str) -> Asking {
        Asking {
            session,
            text: text.into(),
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
        })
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
        assert_eq!(read(&rows(&seen, true)), wanted);
    }

    #[test]
    fn nothing_waits_or_only_to_do_does() {
        let quiet = read(&rows(&now(0, vec![], vec![]), false));
        assert_eq!(quiet[0], line("Nothing waits on you", None));
        assert_eq!(quiet[2], line("Working: 0", None));
        assert_eq!(quiet[3..], tail(true));
        let items = read(&rows(&now(4, vec![], vec![]), false));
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
        let shown = read(&rows(&now(14, asks, many(9)), false));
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
        assert_eq!(read(&rows(&Seen::Down, true)), down);
        let older = read(&rows(&Seen::Older, true));
        assert!(older[0].0.starts_with("Update Vitrine"));
        assert_eq!(older[1..], tail(true));
        assert_eq!(count(&Seen::Down), None);
        assert_eq!(count(&Seen::Older), None);
        assert_eq!(count(&now(0, vec![], vec![])), None);
        assert_eq!(count(&now(3, vec![], vec![])), Some(3));
    }

    #[test]
    fn the_shortcut_stands_beside_the_panel_only_when_it_is_ours() {
        for keys in [true, false] {
            let beside: Vec<bool> = rows(&now(0, vec![], vec![]), keys)
                .iter()
                .filter_map(|row| match row {
                    Row::Line { keys, .. } => Some(*keys),
                    Row::Split => None,
                })
                .collect();
            assert_eq!(beside, [false, false, keys, false, false]);
        }
    }

    #[test]
    fn an_id_that_is_none_leads_nowhere() {
        let odd = now(
            1,
            vec![asking(session("../x", None, "Shop", "Odd"), "?")],
            vec![],
        );
        assert_eq!(read(&rows(&odd, false))[0], line("Shop · Odd: ?", None));
        let half = session("a", Some("../x"), "Shop", "Odd");
        assert_eq!(page_of(&half).as_deref(), Some("/s/a"));
    }

    #[test]
    fn a_row_is_known_by_what_it_does() {
        for act in [
            Act::Page("/sessions/abc".into()),
            Act::Panel,
            Act::Open,
            Act::Quit,
        ] {
            assert_eq!(Act::of(&act.id()), Some(act));
        }
        for id in ["reload", "back", "tray:", "tray:allow", "panel"] {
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
            serde_json::from_str(&told(&seen, &rows(&seen, true))).unwrap();
        assert_eq!(told["count"], 1);
        assert_eq!(told["up"], true);
        assert_eq!(told["rows"][0]["does"], "tray:/s/a");
        assert_eq!(told["rows"][0]["row"], 1);
        // The separator after it is counted, not told.
        assert_eq!(told["rows"][1]["row"], 3);
    }
}

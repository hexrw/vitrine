//! The two services `install.sh` set up: whether the server answers, whether it is installed, and
//! asking the service manager to start what is down. The service manager is the parent of what it
//! starts, so the app's end changes nothing. Nothing here stops or restarts anything. And the few
//! things the app tells the server (`Word`), and how it asks for what it acts on (`ask`).
use std::ffi::OsString;
use std::io::{Error, ErrorKind, Read, Result, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use tauri::Url;

use crate::proof::{self, Signed};
use crate::waiting::{Seen, Waiting};

/// How long the server has to answer.
pub const LIMIT: Duration = Duration::from_secs(2);

/// The most of an answer that is read.
const ANSWER_BYTES: usize = 256 * 1024;

/// What the server said about itself (`GET /api/desktop/status`).
#[derive(Debug, PartialEq)]
pub struct Answer {
    pub code: u16,
    pub version: Option<String>,
    /// Whether the session daemon answers.
    pub daemon: Option<bool>,
    /// What waits and what works; None from a server older than the menu bar item.
    pub waiting: Option<Waiting>,
}

/// Asks the server; None when nothing answers there. Any answer counts as running: a Vitrine from
/// before this route says 404. `data`: the install's data folder, for the proof that the app asks:
/// without it the server leaves out what a notification could answer.
pub fn status(address: &Url, data: Option<&Path>) -> Option<Answer> {
    let path = "/api/desktop/status";
    let signed = proof::sign(data, "GET", path, "").headers();
    let asked = send(address, LIMIT, |host| {
        format!(
            "GET {path} HTTP/1.1\r\nHost: {host}\r\nAccept: application/json\r\n{signed}Connection: close\r\n\r\n"
        )
    });
    parse(&asked.ok()?)
}

/// An answer the app acts on, with the proof that came with it (proof.rs).
pub struct Said {
    pub code: u16,
    pub proof: Option<String>,
    pub body: Vec<u8>,
}

/// Asks for something the app acts on: the server puts a proof made with the nonce beside it. None
/// when nothing answers.
pub fn ask(address: &Url, method: &str, path: &str, signed: &Signed) -> Option<Said> {
    let length = if method == "GET" {
        ""
    } else {
        "Content-Length: 0\r\n"
    };
    let signed = signed.headers();
    let said = send(address, LIMIT, |host| {
        format!(
            "{method} {path} HTTP/1.1\r\nHost: {host}\r\nAccept: application/json\r\n{signed}{length}Connection: close\r\n\r\n"
        )
    });
    let (code, head, body) = read(&said.ok()?)?;
    let proof = head.lines().find_map(|line| {
        let (name, value) = line.split_once(':')?;
        (name.eq_ignore_ascii_case("x-vitrine-proof")).then(|| value.trim().to_string())
    });
    Some(Said { code, proof, body })
}

/// What the app tells the server. Beside these it takes a piece of work (system/work.rs), and there
/// is nothing else it writes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Word<'a> {
    /// Whether it sends the system notifications; said at all, that it runs.
    Notifies(bool),
    /// That it quits.
    Leaves,
    /// The button pressed on a notification: the request it was about, and what it showed of it.
    Answers {
        request: &'a str,
        allow: bool,
        whole: &'a str,
    },
    /// The button pressed on a notification the server made, what was typed in it, and the server's
    /// name for what it showed.
    Presses {
        id: &'a str,
        action: &'a str,
        text: Option<&'a str>,
        shows: Option<&'a str>,
    },
    /// What came of a piece of work it took: `done`, `failed` or `not-here`, why, and what a saved
    /// action answered.
    Did {
        id: &'a str,
        outcome: &'static str,
        say: Option<&'a str>,
        output: Option<&'a str>,
    },
    /// The person's click on one of their saved actions in the menu.
    Runs { id: &'a str },
}

impl Word<'_> {
    fn path(&self) -> String {
        match self {
            Word::Notifies(_) | Word::Leaves => "/api/desktop/lease".into(),
            Word::Answers { .. } => "/api/desktop/answer".into(),
            Word::Presses { id, .. } => format!("/api/desktop/notices/{id}/press"),
            Word::Did { id, .. } => format!("/api/desktop/work/{id}/outcome"),
            Word::Runs { id } => format!("/api/desktop/actions/{id}/run"),
        }
    }

    fn body(&self) -> String {
        match self {
            // `notices`: this app shows those the server makes.
            Word::Notifies(notifying) => {
                serde_json::json!({ "notifying": notifying, "notices": true })
            }
            // `shows` is said of one without any too: an app that leaves it out is an older one.
            Word::Presses {
                action,
                text,
                shows,
                ..
            } => serde_json::json!({ "action": action, "text": text, "shows": shows }),
            Word::Leaves => serde_json::json!({ "notifying": false, "closing": true }),
            Word::Runs { .. } => serde_json::json!({}),
            Word::Did {
                outcome,
                say,
                output,
                ..
            } => serde_json::json!({ "outcome": outcome, "say": say, "output": output }),
            Word::Answers {
                request,
                allow,
                whole,
            } => serde_json::json!({
                "request": request,
                "answer": if *allow { "allow" } else { "deny" },
                "whole": whole,
            }),
        }
        .to_string()
    }

    fn request(&self, host: &str, data: Option<&Path>) -> String {
        let (path, body) = (self.path(), self.body());
        let signed = proof::sign(data, "POST", &path, &body).headers();
        format!(
            "POST {path} HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n{signed}Connection: close\r\n\r\n{body}",
            body.len()
        )
    }
}

/// Tells the server, with the proof that the app does; whether it took it.
pub fn tell(address: &Url, data: Option<&Path>, word: Word, limit: Duration) -> bool {
    let said = send(address, limit, |host| word.request(host, data));
    let code = said.ok().and_then(|said| parse(&said)).map(|it| it.code);
    code.is_some_and(|code| (200..300).contains(&code))
}

/// A session's picture for its notification; None when the server has none. It is shown and nothing
/// else, so it needs no proof.
pub fn picture(address: &Url, path: &str) -> Option<Vec<u8>> {
    let plain = |b: u8| b.is_ascii_alphanumeric() || b"/_.-?=%".contains(&b);
    if !path.starts_with("/api/sessions/") || !path.bytes().all(plain) {
        return None;
    }
    let said = send(address, LIMIT, |host| {
        format!(
            "GET {path} HTTP/1.1\r\nHost: {host}\r\nAccept: image/png\r\nConnection: close\r\n\r\n"
        )
    });
    let (code, _, body) = read(&said.ok()?)?;
    (code == 200 && body.starts_with(b"\x89PNG\r\n")).then_some(body)
}

/// What an answer says for the menu bar item.
pub fn seen(answer: Option<Answer>) -> Seen {
    match answer {
        None => Seen::Down,
        Some(Answer { waiting: None, .. }) => Seen::Older,
        Some(Answer {
            waiting: Some(waiting),
            ..
        }) => Seen::Now(waiting),
    }
}

/// Sends the request `made` for a host and answers all that comes back.
fn send(address: &Url, limit: Duration, made: impl Fn(&str) -> String) -> Result<Vec<u8>> {
    let until = Instant::now() + limit;
    let left = || match until.saturating_duration_since(Instant::now()) {
        Duration::ZERO => Err(Error::from(ErrorKind::TimedOut)),
        left => Ok(left),
    };
    let host = address.host_str().unwrap_or("localhost");
    let port = address.port_or_known_default().unwrap_or(80);
    // `localhost` is two addresses, and the server may listen on one of them.
    let mut found = Err(Error::from(ErrorKind::AddrNotAvailable));
    for at in (host.trim_matches(['[', ']']), port).to_socket_addrs()? {
        found = TcpStream::connect_timeout(&at, left()?);
        if found.is_ok() {
            break;
        }
    }
    let mut stream = found?;
    stream.set_write_timeout(Some(left()?))?;
    // One write: a server may read a request that comes in pieces before all of it is there.
    stream.write_all(made(&format!("{host}:{port}")).as_bytes())?;
    let mut said = Vec::new();
    let mut part = [0; 4096];
    while said.len() < ANSWER_BYTES {
        stream.set_read_timeout(Some(left()?))?;
        match stream.read(&mut part) {
            Ok(0) => break,
            Ok(count) => said.extend_from_slice(&part[..count]),
            // What came before the line went dead is still an answer.
            Err(error) if said.is_empty() => return Err(error),
            Err(_) => break,
        }
    }
    Ok(said)
}

/// The body of an answer that came in chunks: each one's size as a line of hex digits, then it.
fn joined(mut chunks: &[u8]) -> Vec<u8> {
    let mut body = Vec::new();
    while let Some(end) = chunks.windows(2).position(|two| two == b"\r\n") {
        let size = String::from_utf8_lossy(&chunks[..end]);
        let size = size.split(';').next().unwrap_or_default().trim();
        let Ok(size) = usize::from_str_radix(size, 16) else {
            break;
        };
        let rest = &chunks[end + 2..];
        let size = size.min(rest.len());
        body.extend_from_slice(&rest[..size]);
        // Past the line's end that closes the chunk.
        chunks = rest.get(size + 2..).unwrap_or_default();
    }
    body
}

/// An answer's status, its head and its body, whichever way that came.
fn read(said: &[u8]) -> Option<(u16, String, Vec<u8>)> {
    let split = said.windows(4).position(|four| four == b"\r\n\r\n");
    let (head, body) = match split {
        Some(at) => (&said[..at], &said[at + 4..]),
        None => (said, &said[said.len()..]),
    };
    let head = String::from_utf8_lossy(head).into_owned();
    let code = head
        .strip_prefix("HTTP/1.")?
        .split_whitespace()
        .nth(1)?
        .parse()
        .ok()?;
    let chunked = head
        .to_ascii_lowercase()
        .lines()
        .any(|line| line.starts_with("transfer-encoding:") && line.contains("chunked"));
    let body = if chunked { joined(body) } else { body.to_vec() };
    Some((code, head, body))
}

fn parse(said: &[u8]) -> Option<Answer> {
    let (code, _, body) = read(said)?;
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap_or_default();
    Some(Answer {
        code,
        version: json
            .get("version")
            .and_then(|v| v.as_str())
            .map(String::from),
        daemon: json.get("daemon").and_then(|v| v.as_bool()),
        waiting: serde_json::from_value(json).ok(),
    })
}

/// How long to wait before looking for the server again, for the nth time (from 0).
pub fn retry_after(nth: usize) -> Duration {
    Duration::from_secs([3, 6, 12].get(nth).copied().unwrap_or(20))
}

/// What runs the services: launchd on macOS, systemd's user manager on Linux.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Manager {
    Launchd,
    Systemd,
}

/// One of the services, under the names `install.sh` gives them.
struct Service {
    launchd: &'static str,
    systemd: &'static str,
}

const SERVER: Service = Service {
    launchd: "com.vitrine.server",
    systemd: "vitrine.service",
};
const SESSIONS: Service = Service {
    launchd: "com.vitrine.sessions",
    systemd: "vitrine-sessions.service",
};

/// The account whose services these are.
pub struct Account {
    home: PathBuf,
    uid: u32,
    manager: Manager,
    /// Where `launchctl` and `systemctl` are looked for; this program's PATH when not given.
    path: Option<OsString>,
}

impl Account {
    /// The one that runs the app.
    pub fn mine() -> Self {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_default();
        // SAFETY: getuid reads the process's user id and cannot fail.
        let uid = unsafe { libc::getuid() };
        let manager = if cfg!(target_os = "macos") {
            Manager::Launchd
        } else {
            Manager::Systemd
        };
        Account {
            home,
            uid,
            manager,
            path: None,
        }
    }

    /// The file that describes a service to the service manager.
    fn file(&self, service: &Service) -> PathBuf {
        match self.manager {
            Manager::Launchd => self
                .home
                .join("Library/LaunchAgents")
                .join(format!("{}.plist", service.launchd)),
            // Where install.sh writes them: under XDG_CONFIG_HOME when that is set.
            Manager::Systemd => std::env::var_os("XDG_CONFIG_HOME")
                .map(PathBuf::from)
                .filter(|config| config.is_absolute())
                .map(|config| config.join("systemd/user").join(service.systemd))
                .filter(|unit| unit.is_file())
                .unwrap_or_else(|| self.home.join(".config/systemd/user").join(service.systemd)),
        }
    }

    /// Whether the server is installed as a service, so that it can be started.
    pub fn installed(&self) -> bool {
        self.file(&SERVER).is_file()
    }

    /// Starts what is down of the server and the session daemon; what runs is left alone. An error
    /// is in the service manager's words.
    pub fn start(&self) -> std::result::Result<(), String> {
        if !self.installed() {
            return Err("Vitrine is not installed as a service on this computer.".into());
        }
        // The daemon first, so that the server finds it; its trouble does not keep the server down.
        let sessions = match self.file(&SESSIONS).is_file() {
            true => self.start_one(&SESSIONS),
            false => Ok(()),
        };
        self.start_one(&SERVER).and(sessions)
    }

    fn start_one(&self, service: &Service) -> std::result::Result<(), String> {
        match self.manager {
            // Starting one that runs does nothing.
            Manager::Systemd => self.run("systemctl", &["--user", "start", service.systemd]),
            Manager::Launchd => {
                let domain = format!("gui/{}", self.uid);
                let target = format!("{domain}/{}", service.launchd);
                match self.run("launchctl", &["print", &target]) {
                    Ok(seen) if seen.lines().any(|line| line.trim() == "state = running") => {
                        Ok(seen)
                    }
                    // Never with -k, which would end the one that runs.
                    Ok(_) => self.run("launchctl", &["kickstart", &target]),
                    Err(_) => {
                        let file = self.file(service).to_string_lossy().into_owned();
                        self.run("launchctl", &["bootstrap", &domain, &file])
                    }
                }
            }
        }
        .map(|_| ())
    }

    /// What a command printed, or why it failed.
    fn run(&self, program: &str, args: &[&str]) -> std::result::Result<String, String> {
        let mut command = Command::new(program);
        command.args(args);
        if let Some(path) = &self.path {
            command.env("PATH", path);
        }
        let done = command
            .output()
            .map_err(|error| format!("{program}: {error}"))?;
        if done.status.success() {
            return Ok(String::from_utf8_lossy(&done.stdout).into_owned());
        }
        let words = String::from_utf8_lossy(&done.stderr).trim().to_string();
        Err(if words.is_empty() {
            format!("{program}: {}", done.status)
        } else {
            words
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::net::TcpListener;
    use std::os::unix::fs::PermissionsExt;

    /// A home folder of a test's own, with fakes of the service managers first on its PATH; removed
    /// at the end. No test asks the real ones.
    struct Fake {
        dir: PathBuf,
        account: Account,
    }

    impl Fake {
        /// `script`: what the fake `launchctl` and `systemctl` do after noting what they were asked.
        fn new(name: &str, manager: Manager, script: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("vitrine-desktop-{}-{name}", std::process::id()));
            let bin = dir.join("bin");
            fs::create_dir_all(&bin).unwrap();
            for program in ["launchctl", "systemctl"] {
                let log = dir.join("asked");
                let text = format!(
                    "#!/bin/sh\necho \"{program} $*\" >> '{}'\n{script}\n",
                    log.display()
                );
                fs::write(bin.join(program), text).unwrap();
                fs::set_permissions(bin.join(program), fs::Permissions::from_mode(0o755)).unwrap();
            }
            let path = Some(format!("{}:/usr/bin:/bin", bin.display()).into());
            Fake {
                account: Account {
                    home: dir.join("home"),
                    uid: 501,
                    manager,
                    path,
                },
                dir,
            }
        }

        fn install(self, services: &[&Service]) -> Self {
            for service in services {
                let file = self.account.file(service);
                fs::create_dir_all(file.parent().unwrap()).unwrap();
                fs::write(file, "").unwrap();
            }
            self
        }

        fn asked(&self) -> Vec<String> {
            let log = fs::read_to_string(self.dir.join("asked")).unwrap_or_default();
            log.lines()
                .map(|line| line.replace(&*self.dir.to_string_lossy(), ""))
                .collect()
        }
    }

    impl Drop for Fake {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(Path::new(&self.dir));
        }
    }

    #[test]
    fn nothing_installed_nothing_asked() {
        let fake = Fake::new("none", Manager::Launchd, "exit 0");
        assert!(!fake.account.installed());
        assert!(fake.account.start().unwrap_err().contains("not installed"));
        assert!(fake.asked().is_empty());
    }

    #[test]
    fn launchd_starts_what_is_loaded_and_down() {
        let script = "[ \"$1\" != print ] || echo '\tstate = not running'";
        let fake = Fake::new("down", Manager::Launchd, script).install(&[&SERVER, &SESSIONS]);
        assert!(fake.account.installed());
        assert_eq!(fake.account.start(), Ok(()));
        assert_eq!(
            fake.asked(),
            [
                "launchctl print gui/501/com.vitrine.sessions",
                "launchctl kickstart gui/501/com.vitrine.sessions",
                "launchctl print gui/501/com.vitrine.server",
                "launchctl kickstart gui/501/com.vitrine.server",
            ]
        );
    }

    #[test]
    fn launchd_is_given_the_file_of_a_service_it_does_not_know() {
        let script = "[ \"$1\" != print ]";
        let fake = Fake::new("unknown", Manager::Launchd, script).install(&[&SERVER]);
        assert_eq!(fake.account.start(), Ok(()));
        assert_eq!(
            fake.asked(),
            [
                "launchctl print gui/501/com.vitrine.server",
                "launchctl bootstrap gui/501 /home/Library/LaunchAgents/com.vitrine.server.plist",
            ]
        );
    }

    #[test]
    fn what_runs_is_left_alone() {
        let script = "printf '\\tactive count = 1\\n\\tstate = running\\n'";
        let fake = Fake::new("running", Manager::Launchd, script).install(&[&SERVER, &SESSIONS]);
        assert_eq!(fake.account.start(), Ok(()));
        assert!(fake
            .asked()
            .iter()
            .all(|line| line.starts_with("launchctl print ")));
    }

    #[test]
    fn systemd_starts_both_units() {
        let fake = Fake::new("systemd", Manager::Systemd, "exit 0").install(&[&SERVER, &SESSIONS]);
        assert_eq!(fake.account.start(), Ok(()));
        assert_eq!(
            fake.asked(),
            [
                "systemctl --user start vitrine-sessions.service",
                "systemctl --user start vitrine.service",
            ]
        );
    }

    #[test]
    fn a_refusal_is_told_in_the_service_manager_s_words() {
        let script = "echo 'Bootstrap failed: 5: Input/output error' >&2; exit 5";
        let fake = Fake::new("refused", Manager::Launchd, script).install(&[&SERVER]);
        let refused = fake.account.start().unwrap_err();
        assert_eq!(refused, "Bootstrap failed: 5: Input/output error");
    }

    #[test]
    fn the_waits_grow_to_twenty_seconds() {
        let waits: Vec<u64> = (0..6).map(|nth| retry_after(nth).as_secs()).collect();
        assert_eq!(waits, [3, 6, 12, 20, 20, 20]);
    }

    #[test]
    fn an_answer_is_read_whole_in_chunks_or_without_a_body() {
        let whole = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"version\":\"1.2.3\",\"daemon\":true}";
        let read = Answer {
            code: 200,
            version: Some("1.2.3".into()),
            daemon: Some(true),
            waiting: None,
        };
        assert_eq!(parse(whole.as_bytes()), Some(read));
        // Cut in the middle of a word, and of the two bytes of a letter.
        let body = "{\"version\":\"é\",\"daemon\":false}".as_bytes();
        let mut chunked = b"HTTP/1.1 200 OK\r\ntransfer-encoding: Chunked\r\n\r\n".to_vec();
        for part in [&body[..13], &body[13..20], &body[20..]] {
            chunked.extend(format!("{:x}\r\n", part.len()).bytes());
            chunked.extend(part);
            chunked.extend(b"\r\n");
        }
        chunked.extend(b"0\r\n\r\n");
        let read = parse(&chunked).unwrap();
        assert_eq!(read.version.as_deref(), Some("é"));
        assert_eq!(read.daemon, Some(false));
        let older = "HTTP/1.1 404 Not Found\r\n\r\n";
        assert_eq!(
            parse(older.as_bytes()),
            Some(Answer {
                code: 404,
                version: None,
                daemon: None,
                waiting: None
            })
        );
        assert_eq!(parse(b"SSH-2.0-OpenSSH_9.9"), None);
        assert_eq!(parse(b""), None);
    }

    #[test]
    fn what_waits_is_read_from_the_answer() {
        let says = |body: &str| seen(parse(format!("HTTP/1.1 200 OK\r\n\r\n{body}").as_bytes()));
        let now = r#"{"version":"1","daemon":true,"count":3,"asking":[],"working":{"total":0,"sessions":[]}}"#;
        assert_eq!(
            says(now),
            Seen::Now(Waiting {
                count: 3,
                ..Waiting::default()
            })
        );
        assert_eq!(says(r#"{"version":"1","daemon":true}"#), Seen::Older);
        assert_eq!(says("not json"), Seen::Older);
        assert_eq!(seen(None), Seen::Down);
    }

    #[test]
    fn the_server_is_asked_by_its_name_and_a_silent_port_is_none() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let address = Url::parse(&format!("http://localhost:{port}/")).unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0; 1024];
            let count = stream.read(&mut request).unwrap();
            stream
                .write_all(b"HTTP/1.1 200 OK\r\n\r\n{\"version\":\"9\",\"daemon\":true}")
                .unwrap();
            String::from_utf8_lossy(&request[..count]).into_owned()
        });
        assert_eq!(
            status(&address, None).unwrap().version.as_deref(),
            Some("9")
        );
        let request = server.join().unwrap();
        assert!(request.starts_with("GET /api/desktop/status HTTP/1.1\r\n"));
        assert!(request.contains(&format!("\r\nHost: localhost:{port}\r\n")));
        // The listener went with its thread.
        assert_eq!(status(&address, None), None);
    }

    #[test]
    fn a_server_that_says_nothing_is_given_up_on() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let address = Url::parse(&format!("http://127.0.0.1:{port}/")).unwrap();
        let from = Instant::now();
        assert!(send(&address, Duration::from_millis(200), |host| host.into()).is_err());
        assert!(from.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn the_app_says_five_things_and_no_others() {
        let answers = |allow| Word::Answers {
            request: "r1",
            allow,
            whole: "echo \"é\"",
        };
        // One arm each, so that a third is a decision made here too.
        let did = Word::Did {
            id: "w1",
            outcome: "failed",
            say: Some("No."),
            output: None,
        };
        let words = [
            Word::Notifies(true),
            Word::Leaves,
            answers(true),
            answers(false),
            Word::Presses {
                id: "ask:s1:1",
                action: "reply",
                text: Some("Red."),
                shows: None,
            },
            did,
            Word::Runs { id: "a1" },
        ];
        for word in words {
            let (path, body) = match word {
                Word::Notifies(_) => ("/api/desktop/lease", r#"{"notices":true,"notifying":true}"#),
                Word::Presses { .. } => (
                    "/api/desktop/notices/ask:s1:1/press",
                    r#"{"action":"reply","shows":null,"text":"Red."}"#,
                ),
                Word::Leaves => (
                    "/api/desktop/lease",
                    r#"{"closing":true,"notifying":false}"#,
                ),
                Word::Did { .. } => (
                    "/api/desktop/work/w1/outcome",
                    r#"{"outcome":"failed","output":null,"say":"No."}"#,
                ),
                Word::Runs { .. } => ("/api/desktop/actions/a1/run", "{}"),
                Word::Answers { allow: true, .. } => (
                    "/api/desktop/answer",
                    r#"{"answer":"allow","request":"r1","whole":"echo \"é\""}"#,
                ),
                Word::Answers { allow: false, .. } => (
                    "/api/desktop/answer",
                    r#"{"answer":"deny","request":"r1","whole":"echo \"é\""}"#,
                ),
            };
            let request = word.request("localhost:4747", None);
            let (head, sent) = request.split_once("\r\n\r\n").unwrap();
            assert!(head.starts_with(&format!("POST {path} HTTP/1.1\r\nHost: localhost:4747\r\n")));
            assert!(head.contains(&format!("\r\nContent-Length: {}\r\n", sent.len())));
            let json = |text: &str| serde_json::from_str::<serde_json::Value>(text).unwrap();
            assert_eq!(json(sent), json(body));
        }
    }

    #[test]
    fn a_word_is_taken_when_the_server_says_so() {
        for (answer, taken) in [
            ("204 No Content", true),
            ("200 OK", true),
            ("409 Conflict", false),
            ("404 Not Found", false),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            let address = Url::parse(&format!("http://127.0.0.1:{port}/")).unwrap();
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                let _ = stream.read(&mut [0; 1024]).unwrap();
                let _ = stream.write_all(format!("HTTP/1.1 {answer}\r\n\r\n").as_bytes());
            });
            assert_eq!(tell(&address, None, Word::Notifies(true), LIMIT), taken);
            server.join().unwrap();
            assert!(!tell(&address, None, Word::Notifies(true), LIMIT));
        }
    }
}

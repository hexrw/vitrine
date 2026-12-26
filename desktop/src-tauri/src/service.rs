//! The two services `install.sh` set up: whether the server answers, whether it is installed, and
//! asking the service manager to start what is down. The service manager is the parent of what it
//! starts, so the app's end changes nothing. Nothing here stops or restarts anything.
use std::ffi::OsString;
use std::io::{Error, ErrorKind, Read, Result, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::process::Command;
use std::time::{Duration, Instant};

use tauri::Url;

/// How long the server has to answer.
const LIMIT: Duration = Duration::from_secs(2);

/// The most of an answer that is read.
const ANSWER_BYTES: usize = 64 * 1024;

/// What the server said about itself (`GET /api/desktop/status`).
#[derive(Debug, PartialEq)]
pub struct Answer {
    pub code: u16,
    pub version: Option<String>,
    /// Whether the session daemon answers.
    pub daemon: Option<bool>,
}

/// Asks the server; None when nothing answers there. Any answer counts as running: a Vitrine from
/// before this route says 404.
pub fn status(address: &Url) -> Option<Answer> {
    parse(&ask(address, LIMIT).ok()?)
}

fn ask(address: &Url, limit: Duration) -> Result<String> {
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
    let request = format!(
        "GET /api/desktop/status HTTP/1.1\r\nHost: {host}:{port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(request.as_bytes())?;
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
    Ok(String::from_utf8_lossy(&said).into_owned())
}

fn parse(said: &str) -> Option<Answer> {
    let code = said
        .strip_prefix("HTTP/1.")?
        .split_whitespace()
        .nth(1)?
        .parse()
        .ok()?;
    // From the first brace to the last, so that a body sent in chunks reads the same.
    let body = said.split_once("\r\n\r\n").map_or("", |(_, body)| body);
    let json = body
        .find('{')
        .zip(body.rfind('}'))
        .and_then(|(from, to)| body.get(from..=to));
    let json: serde_json::Value = json
        .and_then(|text| serde_json::from_str(text).ok())
        .unwrap_or_default();
    Some(Answer {
        code,
        version: json
            .get("version")
            .and_then(|v| v.as_str())
            .map(String::from),
        daemon: json.get("daemon").and_then(|v| v.as_bool()),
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
            Manager::Systemd => self.home.join(".config/systemd/user").join(service.systemd),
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
    use std::path::Path;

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
        };
        assert_eq!(parse(whole), Some(read));
        let chunked =
            "HTTP/1.1 200 OK\r\n\r\n22\r\n{\"version\":\"1.2.3\",\"daemon\":false}\r\n0\r\n\r\n";
        assert_eq!(parse(chunked).unwrap().daemon, Some(false));
        let older = "HTTP/1.1 404 Not Found\r\n\r\n";
        assert_eq!(
            parse(older),
            Some(Answer {
                code: 404,
                version: None,
                daemon: None
            })
        );
        assert_eq!(parse("SSH-2.0-OpenSSH_9.9"), None);
        assert_eq!(parse(""), None);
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
        assert_eq!(status(&address).unwrap().version.as_deref(), Some("9"));
        let request = server.join().unwrap();
        assert!(request.starts_with("GET /api/desktop/status HTTP/1.1\r\n"));
        assert!(request.contains(&format!("\r\nHost: localhost:{port}\r\n")));
        // The listener went with its thread.
        assert_eq!(status(&address), None);
    }

    #[test]
    fn a_server_that_says_nothing_is_given_up_on() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let address = Url::parse(&format!("http://127.0.0.1:{port}/")).unwrap();
        let from = Instant::now();
        assert!(ask(&address, Duration::from_millis(200)).is_err());
        assert!(from.elapsed() < Duration::from_secs(2));
    }
}

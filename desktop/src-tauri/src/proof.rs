//! What the server says and the app acts on, believed only with the server's proof: an HMAC over
//! what the app made up for this one request, the path asked for and the body, with the key the
//! install keeps in its data folder (src/server/desktop-key.ts). While the server is down another
//! program can take its port, and would otherwise say what the app opens. And what the app asks and
//! says itself, with the same proof beside it, so that no other program says it in its name.
use std::fmt::Write;
use std::io::Read;
use std::path::Path;

use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;
use tauri::Url;

use crate::service;

/// Why nothing the server said can be acted on.
#[derive(Debug, PartialEq)]
pub enum No {
    /// Nothing answered.
    Down,
    /// It knows no such session, or is older than this app.
    Refused,
    /// No proof, or one that does not hold.
    Unproven,
    /// The app was not told where the install keeps its key.
    NoKey,
}

impl No {
    pub fn say(&self) -> &'static str {
        match self {
            No::Down => "Vitrine does not answer.",
            No::Refused => "Vitrine does not know that session's folder.",
            No::Unproven => {
                "What answered did not prove that it is this computer's Vitrine, so nothing was opened."
            }
            No::NoKey => {
                "The desktop app does not know where Vitrine keeps its data: run ./install.sh --desktop again."
            }
        }
    }
}

/// The install's key, 32 bytes in hex.
fn key(data: &Path) -> Option<Vec<u8>> {
    let text = std::fs::read_to_string(data.join("desktop/key")).ok()?;
    let key = unhex(text.trim())?;
    (key.len() == 32).then_some(key)
}

fn unhex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let byte = |at| u8::from_str_radix(&text[at..at + 2], 16).ok();
    (0..text.len()).step_by(2).map(byte).collect()
}

/// 16 bytes nobody can guess, in hex.
fn nonce() -> Option<String> {
    let mut bytes = [0; 16];
    let mut system = std::fs::File::open("/dev/urandom").ok()?;
    system.read_exact(&mut bytes).ok()?;
    Some(hex(&bytes))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().fold(String::new(), |mut text, byte| {
        let _ = write!(text, "{byte:02x}");
        text
    })
}

/// What stands beside a request of the app's own.
#[derive(Default)]
pub struct Signed {
    nonce: String,
    proof: String,
}

impl Signed {
    /// As lines of a request's head; none for what is not there.
    pub fn headers(&self) -> String {
        [
            ("X-Vitrine-Nonce", &self.nonce),
            ("X-Vitrine-Proof", &self.proof),
        ]
        .iter()
        .filter(|(_, value)| !value.is_empty())
        .map(|(name, value)| format!("{name}: {value}\r\n"))
        .collect()
    }
}

/// Signs a request. Before the server has made its key there is none to sign with: the server
/// refuses that request and makes the key, and the next one has it.
pub fn sign(data: Option<&Path>, method: &str, path: &str, body: &str) -> Signed {
    let Some(nonce) = nonce() else {
        return Signed::default();
    };
    let proof = data.and_then(key).and_then(|key| {
        let mut mac = Hmac::<Sha256>::new_from_slice(&key).ok()?;
        mac.update(format!("{nonce}\n{method} {path}\n{body}").as_bytes());
        Some(hex(&mac.finalize().into_bytes()))
    });
    Signed {
        nonce,
        proof: proof.unwrap_or_default(),
    }
}

/// Whether the proof is this body's, said to this nonce for this path. Compared in constant time.
fn holds(key: &[u8], nonce: &str, path: &str, body: &[u8], proof: &str) -> bool {
    let (Ok(mut mac), Some(proof)) = (Hmac::<Sha256>::new_from_slice(key), unhex(proof)) else {
        return false;
    };
    mac.update(format!("{nonce}\n{path}\n").as_bytes());
    mac.update(body);
    mac.verify_slice(&proof).is_ok()
}

/// Asks the server for something the app acts on. `data`: the install's data folder.
pub fn ask<T: serde::de::DeserializeOwned>(
    address: &Url,
    data: Option<&Path>,
    path: &str,
) -> Result<T, No> {
    proven(address, data, "GET", path)
}

/// Takes something the app is to do, which the server hands out once.
pub fn claim<T: serde::de::DeserializeOwned>(
    address: &Url,
    data: Option<&Path>,
    path: &str,
) -> Result<T, No> {
    proven(address, data, "POST", path)
}

fn proven<T: serde::de::DeserializeOwned>(
    address: &Url,
    data: Option<&Path>,
    method: &str,
    path: &str,
) -> Result<T, No> {
    let data = data.ok_or(No::NoKey)?;
    let signed = sign(Some(data), method, path, "");
    let said = service::ask(address, method, path, &signed).ok_or(No::Down)?;
    if said.code != 200 {
        return Err(No::Refused);
    }
    // After the answer: the first one makes the key.
    let key = key(data).ok_or(No::Unproven)?;
    let proof = said.proof.as_deref().unwrap_or_default();
    if signed.nonce.is_empty() || !holds(&key, &signed.nonce, path, &said.body, proof) {
        return Err(No::Unproven);
    }
    serde_json::from_slice(&said.body).map_err(|_| No::Refused)
}

#[cfg(test)]
mod tests {
    use std::io::Write;
    use std::net::TcpListener;
    use std::path::PathBuf;

    use super::*;

    const KEY: [u8; 32] = [7; 32];
    const PATH: &str = "/api/desktop/sessions/s1/folder";

    fn proof(key: &[u8], nonce: &str, path: &str, body: &str) -> String {
        let mut mac = Hmac::<Sha256>::new_from_slice(key).unwrap();
        mac.update(format!("{nonce}\n{path}\n{body}").as_bytes());
        hex(&mac.finalize().into_bytes())
    }

    #[test]
    fn a_proof_is_the_server_s_own_spelling() {
        // As src/server/desktop-key.ts makes it (tests/desktop-programs.test.ts has the same one).
        let nonce = "a1".repeat(16);
        let body = r#"{"folder":"/Users/me/shop"}"#;
        let made = proof(&KEY, &nonce, PATH, body);
        assert_eq!(made, PROOF_OF_THE_SERVER);
        assert!(holds(&KEY, &nonce, PATH, body.as_bytes(), &made));
    }

    const PROOF_OF_THE_SERVER: &str =
        "204b6742d61393629472363fe5e65b5c3ac6f2422c7dd64b0966fd57867d9639";

    #[test]
    fn a_request_is_signed_as_the_server_reads_it() {
        // tests/desktop-programs.test.ts has the server make the same one.
        let nonce = "a1".repeat(16);
        let of = |path: &str, body: &str| proof(&KEY, &nonce, path, body);
        let made = of("POST /api/desktop/lease", r#"{"notifying":true}"#);
        assert_eq!(made, PROOF_OF_A_REQUEST);

        let data = std::env::temp_dir().join(format!("vitrine-sign-{}", std::process::id()));
        std::fs::create_dir_all(data.join("desktop")).unwrap();
        // No key yet: said without a proof, and with none at all where no folder is known.
        for data in [Some(data.as_path()), None] {
            let signed = sign(data, "GET", PATH, "");
            assert_eq!(
                signed.headers(),
                format!("X-Vitrine-Nonce: {}\r\n", signed.nonce)
            );
        }
        std::fs::write(data.join("desktop/key"), "07".repeat(32)).unwrap();
        let signed = sign(Some(&data), "POST", PATH, "{}");
        let wanted = proof(&KEY, &signed.nonce, &format!("POST {PATH}"), "{}");
        assert_eq!(
            signed.headers(),
            format!(
                "X-Vitrine-Nonce: {}\r\nX-Vitrine-Proof: {wanted}\r\n",
                signed.nonce
            )
        );
        assert_eq!(Signed::default().headers(), "");
        let _ = std::fs::remove_dir_all(&data);
    }

    const PROOF_OF_A_REQUEST: &str =
        "61a1fd8b8bf289e08c4f645fa269516b72f2402e568a2fd0abf7e40ab958cace";

    #[test]
    fn it_holds_for_one_answer_to_one_question_by_one_key() {
        let made = proof(&KEY, "n1", PATH, "{}");
        assert!(holds(&KEY, "n1", PATH, b"{}", &made));
        assert!(!holds(&KEY, "n2", PATH, b"{}", &made));
        assert!(!holds(
            &KEY,
            "n1",
            "/api/desktop/sessions/s2/folder",
            b"{}",
            &made
        ));
        assert!(!holds(&KEY, "n1", PATH, b"{ }", &made));
        assert!(!holds(&[8; 32], "n1", PATH, b"{}", &made));
        for other in ["", "7", "zz", &made[..62]] {
            assert!(!holds(&KEY, "n1", PATH, b"{}", other), "{other}");
        }
    }

    #[test]
    fn a_nonce_is_new_each_time() {
        let (one, two) = (nonce().unwrap(), nonce().unwrap());
        assert_eq!(one.len(), 32);
        assert_ne!(one, two);
    }

    /// Answers one request with this body, and the proof made of the nonce it came with.
    fn server(status: &'static str, body: &'static str, by: Option<[u8; 32]>) -> Url {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0; 1024];
            let count = stream.read(&mut request).unwrap();
            let request = String::from_utf8_lossy(&request[..count]).into_owned();
            assert!(request.starts_with(&format!("GET {PATH} HTTP/1.1\r\n")));
            let nonce = request.split("X-Vitrine-Nonce: ").nth(1).unwrap();
            let nonce = nonce.split("\r\n").next().unwrap();
            let proof =
                by.map(|key| format!("x-vitrine-proof: {}\r\n", proof(&key, nonce, PATH, body)));
            let head = format!("HTTP/1.1 {status}\r\n{}", proof.unwrap_or_default());
            let _ = stream.write_all(format!("{head}\r\n{body}").as_bytes());
        });
        Url::parse(&format!("http://127.0.0.1:{port}/")).unwrap()
    }

    #[test]
    fn nothing_is_believed_without_the_install_s_key() {
        let data: PathBuf =
            std::env::temp_dir().join(format!("vitrine-proof-{}", std::process::id()));
        std::fs::create_dir_all(data.join("desktop")).unwrap();
        std::fs::write(data.join("desktop/key"), format!("{}\n", "07".repeat(32))).unwrap();
        let said = |status, by, data: Option<&Path>| {
            ask::<Vec<u8>>(&server(status, "[1,2]", by), data, PATH)
        };
        assert_eq!(said("200 OK", Some(KEY), Some(&data)), Ok(vec![1, 2]));
        assert_eq!(said("200 OK", None, Some(&data)), Err(No::Unproven));
        assert_eq!(
            said("200 OK", Some([8; 32]), Some(&data)),
            Err(No::Unproven)
        );
        assert_eq!(
            said("404 Not Found", Some(KEY), Some(&data)),
            Err(No::Refused)
        );
        let empty = data.join("elsewhere");
        assert_eq!(said("200 OK", Some(KEY), Some(&empty)), Err(No::Unproven));
        let nobody = Url::parse("http://127.0.0.1:9/").unwrap();
        assert_eq!(ask::<Vec<u8>>(&nobody, None, PATH), Err(No::NoKey));
        assert_eq!(ask::<Vec<u8>>(&nobody, Some(&data), PATH), Err(No::Down));
        let _ = std::fs::remove_dir_all(&data);
    }
}

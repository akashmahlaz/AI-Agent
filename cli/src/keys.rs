//! Where keys rest. On a Mac that is the Keychain, asked through Apple's own
//! `security`, as the GitHub CLI's keyring library does: the entry belongs to
//! it, so a new build of love never has to ask for leave. Elsewhere, and when
//! the Keychain says no, it is love's settings file, which only you can read.

use std::io::Write;
use std::process::{Command, Stdio};

const TOOL: &str = "/usr/bin/security";
const SERVICE: &str = "lovecode";
/// `security -i` reads no longer line whole.
const LONGEST: usize = 4095;

/// Whether the Keychain is there to use.
pub fn keychain() -> bool {
    cfg!(target_os = "macos") && std::path::Path::new(TOOL).exists()
}

/// Letters that mean nothing to `security -i`, so a key stays one word.
fn simple(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.+/=:~".contains(c))
}

/// Puts a key into the Keychain. False: it has to rest elsewhere.
pub fn put(name: &str, key: &str) -> bool {
    // The key goes in through a pipe: arguments can be seen by others.
    let line = format!("add-generic-password -U -s {SERVICE} -a {name} -w {key}\n");
    if !keychain() || !simple(name) || !simple(key) || line.len() > LONGEST {
        return false;
    }
    let said = Command::new(TOOL).arg("-i").stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().and_then(|mut c| {
        if let Some(mut pipe) = c.stdin.take() {
            pipe.write_all(line.as_bytes())?;
        }
        c.wait()
    });
    // It can end well though the line in it failed, so it is read back.
    said.is_ok_and(|s| s.success()) && get(name).as_deref() == Some(key)
}

pub fn get(name: &str) -> Option<String> {
    if !keychain() || !simple(name) {
        return None;
    }
    let out = Command::new(TOOL).args(["find-generic-password", "-s", SERVICE, "-wa", name]).stdin(Stdio::null()).output().ok()?;
    let key = String::from_utf8(out.stdout).ok()?.trim().to_owned();
    (out.status.success() && !key.is_empty()).then_some(key)
}

pub fn drop(name: &str) {
    if keychain() && simple(name) {
        let _ = Command::new(TOOL).args(["delete-generic-password", "-s", SERVICE, "-a", name]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
}

//! git, as the person's own git sees the folder. lovecode runs the `git`
//! that is on the Mac, so hooks, signing and credentials work as they do in
//! the terminal.

use std::collections::HashMap;
use std::path::Path;
use std::process::{Command, Stdio};

use crate::bridge::{GitState, Mark};

fn git(root: &Path, args: &[&str]) -> Option<String> {
    let out = Command::new("git").arg("-C").arg(root).args(args).stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

pub fn branch(root: &Path) -> String {
    git(root, &["rev-parse", "--abbrev-ref", "HEAD"]).map(|b| b.trim().to_owned()).unwrap_or_default()
}

/// Every changed file, by its path from the root.
pub fn marks(root: &Path) -> HashMap<String, Mark> {
    let mut out = HashMap::new();
    let Some(s) = git(root, &["status", "--porcelain=v1", "-z", "--untracked-files=all"]) else { return out };
    let mut parts = s.split('\0');
    while let Some(p) = parts.next() {
        if p.len() < 4 {
            continue;
        }
        let (code, path) = (&p[..2], &p[3..]);
        let mark = match code {
            "??" => Mark::New,
            c if c.contains('A') => Mark::New,
            c if c.contains('D') => Mark::Gone,
            c if c.contains('R') => {
                parts.next();
                Mark::Changed
            }
            _ => Mark::Changed,
        };
        out.insert(path.to_owned(), mark);
    }
    out
}

pub fn state(root: &Path, changed: usize) -> GitState {
    let branch = branch(root);
    let can_push = !branch.is_empty() && git(root, &["remote"]).is_some_and(|r| !r.trim().is_empty());
    GitState { branch, changed: changed as u32, can_push }
}

/// Commits everything and pushes it. Gives whether it worked, and git's words.
pub fn commit_and_push(root: &Path, message: &str) -> (bool, String) {
    let run = |args: &[&str]| -> (bool, String) {
        match Command::new("git").arg("-C").arg(root).args(args).stdin(Stdio::null()).output() {
            Ok(o) => (o.status.success(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)).trim().to_owned()),
            Err(e) => (false, e.to_string()),
        }
    };
    let (ok, said) = run(&["add", "-A"]);
    if !ok {
        return (false, said);
    }
    let (ok, said) = run(&["commit", "-m", message]);
    if !ok {
        return (false, said);
    }
    if git(root, &["remote"]).is_some_and(|r| !r.trim().is_empty()) {
        let (ok, pushed) = run(&["push"]);
        if !ok {
            let (ok, up) = run(&["push", "-u", "origin", &branch(root)]);
            return (ok, if ok { up } else { pushed });
        }
        return (true, pushed);
    }
    (true, said)
}

/// Clones a repository into `into`.
pub fn clone(url: &str, into: &Path) -> Result<(), String> {
    let o = Command::new("git").arg("clone").arg("--").arg(url).arg(into).stdin(Stdio::null()).output().map_err(|e| e.to_string())?;
    if o.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&o.stderr).trim().to_owned()) }
}

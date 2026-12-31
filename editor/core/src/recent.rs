//! The projects opened before, and where the person stopped in each.

use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::bridge::Recent;

const MOST: usize = 16;

#[derive(Serialize, Deserialize, Clone)]
struct Kept {
    path: String,
    file: Option<String>,
    line: u64,
    at: i64,
}

fn place() -> PathBuf {
    crate::config::data_dir().join("editor").join("recent.json")
}

fn load() -> Vec<Kept> {
    std::fs::read(place()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn store(all: &[Kept]) {
    if let Ok(b) = serde_json::to_vec(all) {
        let _ = crate::config::write_whole(&place(), &b);
    }
}

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

pub fn list() -> Vec<Recent> {
    load()
        .into_iter()
        .filter(|k| std::path::Path::new(&k.path).is_dir())
        .map(|k| {
            let name = std::path::Path::new(&k.path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| k.path.clone());
            Recent { path: k.path, name, file: k.file, line: k.line, at: k.at }
        })
        .collect()
}

/// Puts it first, with where the person is now. `file` None keeps the last one.
pub fn touch(path: &str, file: Option<&str>, line: u64) {
    let mut all = load();
    let had = all.iter().position(|k| k.path == path).map(|i| all.remove(i));
    let (file, line) = match (file, had) {
        (Some(f), _) => (Some(f.to_owned()), line),
        (None, Some(h)) => (h.file, h.line),
        (None, None) => (None, 0),
    };
    all.insert(0, Kept { path: path.to_owned(), file, line, at: now() });
    all.truncate(MOST);
    store(&all);
}

pub fn forget(path: &str) {
    let mut all = load();
    all.retain(|k| k.path != path);
    store(&all);
}

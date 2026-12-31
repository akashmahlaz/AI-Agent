//! Finding things: the project's files by name, and text inside them.
//!
//! The names are walked once, on their own thread, the way git sees the
//! folder (ignored files left out), and kept as one list of paths. A search
//! is the agent's own, so the person and the agent find the same things.

use std::path::Path;
use std::sync::{Arc, RwLock};

use serde_json::json;

use crate::agent::files::{self, Workspace};
use crate::bridge::Hit;

/// More are left out of the list rather than held.
const MOST_FILES: usize = 200_000;

#[derive(Default)]
pub struct Names {
    all: RwLock<Arc<Vec<String>>>,
}

impl Names {
    /// Walks the folder again, on a thread of its own.
    pub fn refresh(self: &Arc<Self>, root: &Path) {
        let (me, root) = (self.clone(), root.to_path_buf());
        std::thread::spawn(move || {
            let mut all = Vec::new();
            for e in files::walk(&root).build().flatten() {
                if e.file_type().is_some_and(|t| t.is_file()) {
                    if let Ok(rel) = e.path().strip_prefix(&root) {
                        all.push(rel.to_string_lossy().replace('\\', "/"));
                    }
                }
                if all.len() >= MOST_FILES {
                    break;
                }
            }
            all.sort_unstable();
            *me.all.write().unwrap_or_else(|e| e.into_inner()) = Arc::new(all);
        });
    }

    pub fn list(&self) -> Arc<Vec<String>> {
        self.all.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// The best matches for what was typed: its letters in order, the more of
    /// them together and in the file's own name, the better.
    pub fn best(&self, query: &str, most: usize) -> Vec<String> {
        let all = self.list();
        let q: Vec<char> = query.to_lowercase().chars().filter(|c| !c.is_whitespace()).collect();
        if q.is_empty() {
            return all.iter().take(most).cloned().collect();
        }
        let mut scored: Vec<(i32, &String)> = all.iter().filter_map(|p| score(p, &q).map(|s| (s, p))).collect();
        scored.sort_unstable_by(|a, b| b.0.cmp(&a.0).then(a.1.len().cmp(&b.1.len())));
        scored.into_iter().take(most).map(|(_, p)| p.clone()).collect()
    }
}

fn score(path: &str, q: &[char]) -> Option<i32> {
    let lower = path.to_lowercase();
    let name_at = lower.rfind('/').map_or(0, |i| i + 1);
    let mut s = 0i32;
    let mut qi = 0;
    let mut last: Option<usize> = None;
    for (i, c) in lower.chars().enumerate() {
        if qi < q.len() && c == q[qi] {
            s += 1;
            if last == Some(i.wrapping_sub(1)) {
                s += 4;
            }
            if i >= name_at {
                s += 2;
            }
            if i == name_at {
                s += 6;
            }
            last = Some(i);
            qi += 1;
        }
    }
    (qi == q.len()).then_some(s - (path.len() as i32 / 16))
}

/// Text in the project's files, as the agent's search finds it.
pub fn search(root: &Path, query: &str) -> Vec<Hit> {
    let Ok(ws) = Workspace::new(root.to_path_buf()) else { return vec![] };
    let Ok(found) = files::search(&ws, &json!({ "query": query, "ignore_case": true })) else { return vec![] };
    found["hits"]
        .as_array()
        .map(|hits| {
            hits.iter()
                .map(|h| Hit { path: h["path"].as_str().unwrap_or("").to_owned(), line: h["line"].as_u64().unwrap_or(0), preview: h["preview"].as_str().unwrap_or("").trim().to_owned() })
                .collect()
        })
        .unwrap_or_default()
}

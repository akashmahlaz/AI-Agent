//! Looks around while you still write. The words in your line are searched
//! for in the project on this computer, so when you press enter the model
//! already sees where they are, and needs a step or two less. Nothing leaves
//! the computer before you send.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use regex::Regex;

/// A word found in more places than this says nothing about where to look.
const COMMON: usize = 40;
const LONGEST: u64 = 300_000;
const TIME: Duration = Duration::from_millis(400);

struct Hit {
    file: usize,
    line: usize,
    text: String,
}

#[derive(Default)]
struct Seen {
    files: Arc<Vec<String>>,
    /// Where each word is. None: it is everywhere.
    words: HashMap<String, Option<Vec<Hit>>>,
}

pub struct Scout {
    seen: Arc<Mutex<Seen>>,
    write: Sender<String>,
}

fn open(m: &Mutex<Seen>) -> MutexGuard<'_, Seen> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// The words worth looking for.
fn words(text: &str) -> Vec<String> {
    const PLAIN: [&str; 64] = [
        "this", "that", "with", "from", "have", "what", "when", "where", "which", "make", "need", "want", "should", "would", "could", "there", "their", "then", "them", "they", "your", "please", "file", "files", "code",
        "add", "fix", "the", "and", "for", "not", "all", "new", "use", "using", "into", "like", "also", "some", "just", "only", "more", "work", "working", "does", "change", "update", "create", "remove", "write", "show",
        "karo", "kardo", "banao", "nahi", "hona", "chahiye", "karna", "wala", "mein", "yaar", "kaise", "kyun", "after",
    ];
    let mut all: Vec<String> = text
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .filter(|w| w.chars().count() >= 3 && w.len() <= 60 && !w.chars().all(|c| c.is_ascii_digit()))
        .map(str::to_lowercase)
        .filter(|w| !PLAIN.contains(&w.as_str()))
        .collect();
    all.sort();
    all.dedup();
    all.truncate(24);
    all
}

/// Files whose words are not for a model unless it is asked to look.
pub fn private(path: &str) -> bool {
    const ENDS: [&str; 14] = [".pem", ".key", ".p12", ".pfx", ".jks", ".keystore", ".kdbx", ".tfstate", ".tfvars", ".lock", ".svg", ".min.js", ".map", ".log"];
    const HOLD: [&str; 5] = ["secret", "credential", "password", "id_rsa", "id_ed25519"];
    const CODE: [&str; 14] = [".rs", ".ts", ".tsx", ".js", ".jsx", ".py", ".go", ".java", ".rb", ".php", ".swift", ".kt", ".css", ".md"];
    let low = path.to_lowercase();
    let name = low.rsplit('/').next().unwrap_or(&low);
    name.starts_with(".env")
        || matches!(name, "package-lock.json" | ".npmrc" | ".netrc" | ".pypirc" | ".htpasswd" | ".pgpass" | ".git-credentials" | "service-account.json")
        || low.split('/').any(|p| matches!(p, ".ssh" | ".aws" | ".gnupg"))
        || ENDS.iter().any(|e| name.ends_with(e))
        // Code about secrets is code; anything else by that name may hold one.
        || (HOLD.iter().any(|h| name.contains(h)) && !CODE.iter().any(|c| name.ends_with(c)))
}

fn look(root: &Path, files: &[String], words: &[String]) -> HashMap<String, Option<Vec<Hit>>> {
    let list = words.iter().map(|w| regex::escape(w)).collect::<Vec<_>>().join("|");
    let Ok(re) = Regex::new(&format!("(?i){list}")) else { return HashMap::new() };
    let (until, next) = (Instant::now() + TIME, std::sync::atomic::AtomicUsize::new(0));
    let found: Vec<(String, Hit)> = std::thread::scope(|s| {
        let workers: Vec<_> = (0..4)
            .map(|_| {
                s.spawn(|| {
                    let mut mine = Vec::new();
                    while Instant::now() < until {
                        let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        let Some(path) = files.get(i) else { break };
                        let full = root.join(path);
                        if private(path) || std::fs::metadata(&full).map_or(true, |m| m.len() > LONGEST) {
                            continue;
                        }
                        let Ok(text) = std::fs::read_to_string(&full) else { continue };
                        let (mut line, mut from) = (1, 0);
                        for m in re.find_iter(&text).take(60) {
                            line += text[from..m.start()].matches('\n').count();
                            from = m.start();
                            let row = text[..from].rfind('\n').map_or(0, |n| n + 1);
                            let shown = text[row..].lines().next().unwrap_or("").trim().chars().take(140).collect();
                            mine.push((m.as_str().to_lowercase(), Hit { file: i, line, text: shown }));
                        }
                    }
                    mine
                })
            })
            .collect();
        workers.into_iter().flat_map(|w| w.join().unwrap_or_default()).collect()
    });
    let mut out: HashMap<String, Option<Vec<Hit>>> = words.iter().map(|w| (w.clone(), Some(vec![]))).collect();
    for (word, hit) in found {
        if let Some(slot) = out.get_mut(&word) {
            if slot.as_ref().is_some_and(|h| h.len() >= COMMON) {
                *slot = None;
            } else if let Some(h) = slot {
                h.push(hit);
            }
        }
    }
    out
}

impl Scout {
    pub fn new(root: PathBuf) -> Self {
        let seen: Arc<Mutex<Seen>> = Arc::default();
        let (write, read): (_, Receiver<String>) = channel();
        let own = seen.clone();
        std::thread::spawn(move || {
            while let Ok(mut text) = read.recv() {
                // Until the fingers rest for a moment.
                loop {
                    match read.recv_timeout(Duration::from_millis(120)) {
                        Ok(t) => text = t,
                        Err(RecvTimeoutError::Timeout) => break,
                        Err(RecvTimeoutError::Disconnected) => return,
                    }
                }
                let (files, new) = {
                    let s = open(&own);
                    (s.files.clone(), words(&text).into_iter().filter(|w| !s.words.contains_key(w)).collect::<Vec<_>>())
                };
                if !new.is_empty() && !files.is_empty() {
                    let found = look(&root, &files, &new);
                    let mut s = open(&own);
                    if s.words.len() > 2_000 {
                        s.words.clear();
                    }
                    s.words.extend(found);
                }
            }
        });
        Scout { seen, write }
    }

    pub fn files(&self, files: Arc<Vec<String>>) {
        *open(&self.seen) = Seen { files, words: HashMap::new() };
    }

    pub fn write(&self, text: &str) {
        if !text.starts_with(['/', '!']) && text.len() < 4_000 {
            let _ = self.write.send(text.to_owned());
        }
    }

    /// The files have changed; what was found may stand elsewhere now.
    pub fn forget(&self) {
        open(&self.seen).words.clear();
    }

    /// What is known about these words by now. It never waits.
    pub fn found(&self, text: &str) -> Option<String> {
        let s = open(&self.seen);
        let mut score: HashMap<usize, (f32, Vec<(usize, &str)>)> = HashMap::new();
        for w in words(text) {
            for (i, f) in s.files.iter().enumerate().filter(|(_, f)| w.len() >= 4 && !private(f) && f.to_lowercase().contains(&w)).take(COMMON) {
                score.entry(i).or_default().0 += if f.to_lowercase().rsplit('/').next().is_some_and(|n| n.contains(&w)) { 3.0 } else { 0.5 };
            }
            let Some(Some(hits)) = s.words.get(&w) else { continue };
            for h in hits {
                let e = score.entry(h.file).or_default();
                e.0 += 4.0 / hits.len() as f32;
                e.1.push((h.line, &h.text));
            }
        }
        let mut best: Vec<_> = score.into_iter().filter(|(_, (n, _))| *n >= 1.0).collect();
        best.sort_by(|a, b| b.1.0.total_cmp(&a.1.0).then(a.0.cmp(&b.0)));
        let mut out = String::new();
        for (file, (_, mut lines)) in best.into_iter().take(7) {
            lines.sort_unstable();
            lines.dedup();
            out.push_str(&format!("\n{}", s.files.get(file)?));
            for (n, t) in lines.into_iter().take(4) {
                out.push_str(&format!("\n  {n}: {t}"));
            }
            if out.len() > 2_600 {
                break;
            }
        }
        (!out.is_empty()).then(|| format!("Places in the project with the words above, found by a plain search; some may be beside the point:{out}"))
    }
}

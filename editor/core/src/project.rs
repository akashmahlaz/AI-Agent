//! One open project: its folder, its open files, its names, git and agent.
//! Swift holds one `Project` per window.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;

use crate::bridge::*;
use crate::doc::{self, Doc};
use crate::find::{self, Names};
use crate::work::Agent;
use crate::{account, git, recent};

/// A file is written this long after its last keystroke.
const SAVE_AFTER: Duration = Duration::from_millis(700);

#[derive(uniffi::Object)]
pub struct Project {
    root: PathBuf,
    listener: Arc<dyn Listener>,
    docs: Mutex<HashMap<u64, Doc>>,
    next: AtomicU64,
    names: Arc<Names>,
    marks: Mutex<HashMap<String, Mark>>,
    agent: Mutex<Option<Agent>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Project {
    fn doc<R>(&self, id: u64, f: impl FnOnce(&mut Doc) -> R) -> Result<R, CoreError> {
        lock(&self.docs).get_mut(&id).map(f).ok_or_else(|| failed("That file isn't open."))
    }

    /// Writes every file that waits to be written.
    fn flush(&self) {
        for d in lock(&self.docs).values_mut() {
            if d.dirty.is_some() {
                let _ = d.save();
            }
        }
    }

    /// Someone else changed a file: an open one is read again.
    fn changed_on_disk(&self, rel: &str) {
        let mut reloaded = false;
        for d in lock(&self.docs).values_mut() {
            if d.path == rel && d.reload().is_ok() {
                reloaded = true;
            }
        }
        if reloaded {
            self.listener.heard(Event::Reloaded { path: rel.to_owned() });
        }
    }

    fn agent<R>(self: &Arc<Self>, resume: bool, f: impl FnOnce(&Agent) -> R) -> Result<R, CoreError> {
        let mut slot = lock(&self.agent);
        if slot.is_none() {
            let me: Weak<Project> = Arc::downgrade(self);
            let on_edit: Arc<dyn Fn(&str) + Send + Sync> = Arc::new(move |rel: &str| {
                if let Some(p) = me.upgrade() {
                    p.changed_on_disk(rel);
                }
            });
            *slot = Some(Agent::start(self.root.clone(), self.listener.clone(), on_edit, resume)?);
        }
        Ok(f(slot.as_ref().expect("just started")))
    }
}

#[uniffi::export]
impl Project {
    /// Opens a folder. Its names are walked on a thread of their own.
    #[uniffi::constructor]
    pub fn open(path: String, listener: Arc<dyn Listener>) -> Result<Arc<Project>, CoreError> {
        crate::ready();
        let root = std::fs::canonicalize(&path).map_err(|_| failed(format!("{path} isn't there.")))?;
        if !root.is_dir() {
            return Err(failed(format!("{path} isn't a folder.")));
        }
        let names = Arc::new(Names::default());
        names.refresh(&root);
        recent::touch(&root.to_string_lossy(), None, 0);
        let p = Arc::new(Project { marks: Mutex::new(git::marks(&root)), root, listener, docs: Mutex::default(), next: AtomicU64::new(1), names, agent: Mutex::default() });
        // Writes what was typed a little after the typing stops.
        let me = Arc::downgrade(&p);
        std::thread::Builder::new().name("lovecode-save".into()).spawn(move || {
            loop {
                std::thread::sleep(Duration::from_millis(250));
                let Some(p) = me.upgrade() else { break };
                for d in lock(&p.docs).values_mut() {
                    if d.dirty.is_some_and(|t| t.elapsed() >= SAVE_AFTER) {
                        if let Err(e) = d.save() {
                            p.listener.heard(Event::Fault { what: format!("{} couldn't be saved.", d.path), help: e.to_string() });
                        }
                    }
                }
            }
        })?;
        Ok(p)
    }

    pub fn root(&self) -> String {
        self.root.to_string_lossy().into_owned()
    }

    pub fn name(&self) -> String {
        self.root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| self.root())
    }

    /* ---------- the tree ---------- */

    /// What a folder holds, folders first. `dir` is from the root; "" is the root.
    pub fn children(&self, dir: String) -> Vec<Entry> {
        let abs = self.root.join(&dir);
        let marks = lock(&self.marks);
        let mut out: Vec<Entry> = ignore::WalkBuilder::new(&abs)
            .max_depth(Some(1))
            .hidden(false)
            .filter_entry(|e| e.file_name() != ".git")
            .build()
            .flatten()
            .filter(|e| e.depth() == 1)
            .filter_map(|e| {
                let rel = e.path().strip_prefix(&self.root).ok()?.to_string_lossy().replace('\\', "/");
                let is_dir = e.file_type().is_some_and(|t| t.is_dir());
                let mark = if is_dir {
                    let prefix = format!("{rel}/");
                    marks.iter().find(|(k, _)| k.starts_with(&prefix)).map_or(Mark::Clean, |_| Mark::Changed)
                } else {
                    marks.get(&rel).copied().unwrap_or(Mark::Clean)
                };
                Some(Entry { name: e.file_name().to_string_lossy().into_owned(), path: rel, is_dir, mark })
            })
            .collect();
        out.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        out
    }

    /// Files whose names fit what was typed, best first.
    pub fn find_files(&self, query: String, most: u32) -> Vec<String> {
        self.names.best(&query, most as usize)
    }

    /// Text in the project.
    pub fn search(&self, query: String) -> Vec<Hit> {
        if query.trim().is_empty() {
            return vec![];
        }
        self.flush();
        find::search(&self.root, &query)
    }

    /* ---------- git ---------- */

    pub fn git(&self) -> GitState {
        let marks = git::marks(&self.root);
        let n = marks.len();
        *lock(&self.marks) = marks;
        git::state(&self.root, n)
    }

    /// Commits everything and pushes, on a thread of its own: `Pushed` tells how it went.
    pub fn commit_and_push(self: Arc<Self>, message: String) {
        self.flush();
        std::thread::spawn(move || {
            let (ok, said) = git::commit_and_push(&self.root, &message);
            *lock(&self.marks) = git::marks(&self.root);
            self.listener.heard(Event::Pushed { ok, said });
        });
    }

    /* ---------- files ---------- */

    pub fn open_file(&self, path: String) -> Result<DocInfo, CoreError> {
        if let Some((id, d)) = lock(&self.docs).iter().find(|(_, d)| d.path == path) {
            return Ok(DocInfo { id: *id, path: d.path.clone(), lines: d.lines(), lang: d.lang.name().into() });
        }
        let d = Doc::open(&self.root, &path)?;
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let info = DocInfo { id, path: d.path.clone(), lines: d.lines(), lang: d.lang.name().into() };
        lock(&self.docs).insert(id, d);
        Ok(info)
    }

    pub fn line_count(&self, id: u64) -> Result<u64, CoreError> {
        self.doc(id, |d| d.lines())
    }

    /// The lines from `first`, colored. Swift asks only for what it draws.
    pub fn lines(&self, id: u64, first: u64, count: u32) -> Result<Vec<Line>, CoreError> {
        self.doc(id, |d| d.read_lines(first, count))
    }

    /// Puts `text` where `from..to` was. Gives the line count after it.
    pub fn edit(&self, id: u64, from: Pos, to: Pos, text: String) -> Result<u64, CoreError> {
        self.doc(id, |d| d.edit(from, to, &text))
    }

    pub fn text_in(&self, id: u64, from: Pos, to: Pos) -> Result<String, CoreError> {
        self.doc(id, |d| d.range(from, to))
    }

    pub fn save(&self, id: u64) -> Result<(), CoreError> {
        self.doc(id, |d| d.save())?
    }

    pub fn close_file(&self, id: u64) {
        if let Some(mut d) = lock(&self.docs).remove(&id) {
            if d.dirty.is_some() {
                let _ = d.save();
            }
        }
    }

    /// Where the person is, for the start window next time.
    pub fn set_place(&self, path: String, line: u64) {
        recent::touch(&self.root(), Some(&path), line);
    }

    /// The folder's last chat with the agent.
    pub fn last_chat(&self) -> Option<Chat> {
        last_chat(self.root())
    }

    /* ---------- the agent ---------- */

    /// Gives the agent a task, or more to a task it is working on.
    pub fn ask(self: Arc<Self>, text: String) -> Result<(), CoreError> {
        self.flush();
        self.agent(false, |a| a.ask(text))
    }

    /// Goes on with the folder's last chat.
    pub fn resume(self: Arc<Self>) -> Result<(), CoreError> {
        self.agent(true, |_| ())
    }

    pub fn working(&self) -> bool {
        lock(&self.agent).as_ref().is_some_and(|a| a.working.load(Ordering::SeqCst))
    }

    pub fn stop(&self) {
        if let Some(a) = lock(&self.agent).as_ref() {
            a.stop();
        }
    }

    pub fn answer(&self, answer: Answer) {
        if let Some(a) = lock(&self.agent).as_ref() {
            a.answer(answer);
        }
    }

    pub fn freedom(self: Arc<Self>, freedom: Freedom) -> Result<(), CoreError> {
        self.agent(false, |a| a.freedom(freedom))
    }

    pub fn undo(&self) {
        if let Some(a) = lock(&self.agent).as_ref() {
            a.undo();
        }
    }

    pub fn new_chat(&self) {
        if let Some(a) = lock(&self.agent).as_ref() {
            a.fresh();
        }
    }

    /// After a sign-in: the agent looks again at who thinks.
    pub fn rethink(&self) {
        if let Some(a) = lock(&self.agent).as_ref() {
            a.rethink();
        }
    }

    /// Ends the agent and writes what is left. The window is closing.
    pub fn close(&self) {
        self.flush();
        lock(&self.agent).take();
    }
}

/* ---------- for the start window ---------- */

#[uniffi::export]
pub fn recent_projects() -> Vec<Recent> {
    recent::list()
}

#[uniffi::export]
pub fn forget_project(path: String) {
    recent::forget(&path);
}

/// A few lines around where the person stopped, colored.
#[uniffi::export]
pub fn peek(root: String, file: String, line: u64, count: u32) -> Vec<Line> {
    doc::peek(&Path::new(&root).join(file), line, count)
}

#[uniffi::export]
pub fn last_chat(root: String) -> Option<Chat> {
    let at = |t: std::time::SystemTime| t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    crate::session::list(Path::new(&root)).into_iter().next().map(|o| Chat { title: crate::text::plain(&o.title), at: at(o.at) })
}

#[uniffi::export]
pub fn account() -> Account {
    account::now()
}

#[uniffi::export]
pub fn sign_in(listener: Arc<dyn Listener>) {
    crate::ready();
    account::sign_in(listener);
}

#[uniffi::export]
pub fn sign_out() {
    account::sign_out();
}

/// Clones a repository into ~/lovecode/<name>, on a thread: `Cloned` or `Fault` tells.
#[uniffi::export]
pub fn clone_repository(url: String, listener: Arc<dyn Listener>) {
    std::thread::spawn(move || {
        let name = url.trim_end_matches('/').trim_end_matches(".git").rsplit(['/', ':']).next().unwrap_or("project").to_owned();
        let into = crate::config::home().join("lovecode").join(&name);
        if into.exists() {
            return listener.heard(Event::Cloned { path: into.to_string_lossy().into_owned() });
        }
        let _ = std::fs::create_dir_all(into.parent().unwrap_or(Path::new("/")));
        match git::clone(&url, &into) {
            Ok(()) => listener.heard(Event::Cloned { path: into.to_string_lossy().into_owned() }),
            Err(why) => listener.heard(Event::Fault { what: format!("{url} couldn't be cloned."), help: why }),
        }
    });
}

/// A new, empty project for an idea: ~/lovecode/<a name from it>.
#[uniffi::export]
pub fn new_project(idea: String) -> Result<String, CoreError> {
    let words: Vec<String> = idea.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).take(3).map(str::to_lowercase).collect();
    let base = if words.is_empty() { "new-project".to_owned() } else { words.join("-") };
    let home = crate::config::home().join("lovecode");
    let mut into = home.join(&base);
    let mut n = 2;
    while into.exists() {
        into = home.join(format!("{base}-{n}"));
        n += 1;
    }
    std::fs::create_dir_all(&into)?;
    Ok(into.to_string_lossy().into_owned())
}

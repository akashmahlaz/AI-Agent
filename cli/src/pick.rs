//! One list for everything there is to choose from.

use std::time::SystemTime;

use crate::cloud::Task;
use crate::config::Effort;
use crate::input::Input;
use crate::session::Old;
use crate::text::{self, DIM, END, WARM};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Command,
    File,
    Model,
    Provider,
    Chat,
}

impl Kind {
    /// It stands under the line you write in, and follows it.
    pub fn inline(self) -> bool {
        matches!(self, Kind::Command | Kind::File)
    }
}

#[derive(Clone, Debug)]
pub struct Item {
    pub id: String,
    pub name: String,
    pub note: String,
    /// It wants words of yours after it.
    pub asks: bool,
    pub at: Option<SystemTime>,
}

pub struct Pick {
    pub kind: Kind,
    pub title: &'static str,
    pub all: Vec<Item>,
    pub search: Input,
    pub at: usize,
    /// What a second ctrl+x takes away.
    pub sure: Option<String>,
}

const COMMANDS: [(&str, &str); 15] = [
    ("new", "start a new chat"),
    ("sessions", "open a chat from before, here or in the cloud"),
    ("model", "choose the model, and how long it thinks"),
    ("connect", "add a provider, or take one out"),
    ("diff", "show what changed"),
    ("undo", "put every file back"),
    ("commit", "commit what changed, with a message if you write one"),
    ("review", "look over the changes that aren't committed"),
    ("cloud", "let the work go on in the cloud"),
    ("init", "write AGENTS.md, the notes it reads each time"),
    ("login", "sign in to lovecode"),
    ("logout", "sign out of lovecode"),
    ("help", "every key and command"),
    ("copy", "copy the last answer"),
    ("exit", "leave"),
];

/// How well a name fits what was typed: less is better. None: not at all.
fn fits(name: &str, typed: &str) -> Option<usize> {
    let (name, typed) = (name.to_lowercase(), typed.to_lowercase());
    if typed.is_empty() {
        return Some(0);
    }
    let last = name.rfind('/').map_or(0, |i| i + 1);
    if name[last..].starts_with(&typed) {
        return Some(name.len());
    }
    if let Some(i) = name.find(&typed) {
        return Some(1_000 + i + name.len());
    }
    // Every word, or every letter in its order.
    if typed.contains(' ') {
        return typed.split_whitespace().all(|w| name.contains(w)).then_some(3_000 + name.len());
    }
    let mut left = name.chars();
    typed.chars().all(|c| left.any(|n| n == c)).then_some(5_000 + name.len())
}

impl Pick {
    pub fn new(kind: Kind, title: &'static str, all: Vec<Item>) -> Self {
        Pick { kind, title, all, search: Input::default(), at: 0, sure: None }
    }

    pub fn command(name: &str) -> bool {
        COMMANDS.iter().any(|c| c.0 == name)
    }

    pub fn commands(typed: &str) -> Self {
        // `/resume` and the like are what others call it.
        let typed = match typed {
            "resume" | "session" | "tasks" | "history" => "sessions",
            "provider" | "providers" | "key" => "connect",
            "clear" => "new",
            "quit" => "exit",
            t => t,
        };
        let mut found: Vec<(usize, Item)> = COMMANDS
            .iter()
            .filter(|c| c.0.starts_with(typed) || (typed.len() > 1 && c.0.contains(typed)))
            .enumerate()
            .map(|(i, c)| (i + if c.0.starts_with(typed) { 0 } else { 100 }, Item { id: c.0.into(), name: c.0.into(), note: c.1.into(), asks: false, at: None }))
            .collect();
        found.sort_by_key(|f| f.0);
        Pick::new(Kind::Command, "", found.into_iter().map(|f| f.1).collect())
    }

    pub fn files(files: &[String], typed: &str) -> Self {
        let mut found: Vec<(usize, &String)> = files.iter().filter_map(|f| Some((fits(f, typed)?, f))).collect();
        found.sort();
        Pick::new(Kind::File, "", found.into_iter().take(60).map(|(_, f)| Item { id: f.clone(), name: f.clone(), note: String::new(), asks: false, at: None }).collect())
    }

    pub fn chats(old: Vec<Old>) -> Self {
        let all = old.into_iter().map(|o| Item { id: o.path.to_string_lossy().into_owned(), name: text::plain(&o.title), note: String::new(), asks: false, at: Some(o.at) }).collect();
        Pick::new(Kind::Chat, "Chats", all)
    }

    /// The tasks in the cloud stand among the chats, by their time.
    pub fn cloud(&mut self, tasks: Vec<Task>) {
        let now = self.chosen().map(|c| c.id.clone());
        self.all.retain(|i| !i.id.starts_with("https://"));
        self.all.extend(tasks.into_iter().map(|t| Item {
            id: t.url,
            name: text::plain(&t.title).replace('\n', " "),
            note: format!("cloud, {}{}", t.state, if t.repo.is_empty() { String::new() } else { format!(", {}", text::plain(&t.repo)) }),
            asks: false,
            at: Some(t.at),
        }));
        self.all.sort_by_key(|i| std::cmp::Reverse(i.at));
        self.at = now.and_then(|id| self.shown().iter().position(|i| i.id == id)).filter(|_| self.at > 0).unwrap_or(0);
    }

    pub fn any(&self) -> bool {
        !self.all.is_empty()
    }

    fn shown(&self) -> Vec<&Item> {
        if self.kind.inline() || self.search.text.is_empty() {
            return self.all.iter().collect();
        }
        let typed = self.search.text.trim();
        let mut found: Vec<(usize, usize, &Item)> = self.all.iter().enumerate().filter_map(|(n, i)| Some((fits(&i.name, typed).or_else(|| fits(&i.id, typed).filter(|f| *f < 5_000 && self.kind == Kind::Model))? / 1_000, n, i))).collect();
        found.sort_by_key(|f| (f.0, f.1));
        found.into_iter().map(|f| f.2).collect()
    }

    pub fn chosen(&self) -> Option<&Item> {
        self.shown().get(self.at).copied()
    }

    pub fn step(&mut self, down: bool) {
        let n = self.shown().len();
        if n > 0 {
            self.at = if down { (self.at + 1) % n } else { (self.at + n - 1) % n };
        }
        self.sure = None;
    }

    pub fn remove(&mut self, id: &str) {
        self.all.retain(|i| i.id != id);
        self.at = self.at.min(self.shown().len().saturating_sub(1));
        self.sure = None;
    }

    pub fn help(&self, effort: Effort) -> String {
        match self.kind {
            Kind::Model => format!("‹ {} ›  left and right: how long it thinks", effort.name()),
            Kind::Provider => "enter connects   ctrl+x takes one out   or paste a key".into(),
            Kind::Chat if self.sure.is_some() => "ctrl+x again deletes this chat".into(),
            Kind::Chat => "enter opens   ctrl+x deletes   type to search".into(),
            _ => String::new(),
        }
    }

    pub fn rows(&self, room: usize, most: usize) -> Vec<String> {
        let shown = self.shown();
        if shown.is_empty() {
            return vec![format!("  {DIM}{}{END}", if self.all.is_empty() { "Looking…" } else { "Nothing by that name." })];
        }
        let most = most.clamp(3, 10).min(shown.len());
        let from = self.at.saturating_sub(most - 1);
        let wide = shown.iter().skip(from).take(most).map(|i| crate::term::width(&i.name)).max().unwrap_or(0).min(room * 3 / 5).max(10);
        let mut rows: Vec<String> = shown
            .iter()
            .enumerate()
            .skip(from)
            .take(most)
            .map(|(n, i)| {
                let name = text::cut(&i.name, wide);
                let when = i.at.and_then(|t| t.elapsed().ok()).map(|d| text::ago(d.as_secs())).unwrap_or_default();
                let note = if i.note.is_empty() { when } else if when.is_empty() { i.note.clone() } else { format!("{when}, {}", i.note) };
                let note = text::cut(&note, room.saturating_sub(wide + 2));
                let pad = " ".repeat(wide - crate::term::width(&name) + 2);
                if n == self.at { format!("{WARM}❯{END} {name}{pad}{DIM}{note}{END}") } else { format!("  {name}{pad}{DIM}{note}{END}") }
            })
            .collect();
        if shown.len() > from + most {
            rows.push(format!("  {DIM}{} more{END}", shown.len() - from - most));
        }
        rows
    }
}


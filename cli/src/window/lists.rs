//! What a list can offer: commands, files, models, branches, and how freely
//! the agent works. One list does them all: the names on the left, what the
//! one under your light means on the right.

use super::{Foot, Key, Window, cut, f, is_key, wide, wrap};
use crate::config::{Choice, Config, Effort};
use crate::light::Theme;
use crate::providers;
use crate::screen::Click;

/// Words in the row under your line: where, who, how freely, and with what.
pub const CHIPS: usize = 4;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Command,
    File,
    Model,
    Mode,
    Branch,
}

struct Command {
    name: &'static str,
    big: &'static str,
    text: &'static str,
    /// Other names it answers to.
    also: &'static str,
}

/// The ones that work. Each new screen adds its own.
const COMMANDS: [Command; 8] = [
    Command { name: "connect", big: "Bring a *model.*", text: "Add OpenRouter, Anthropic, OpenAI, a model on this computer, or an address of your own.", also: "provider add" },
    Command { name: "model", big: "Choose who *thinks.*", text: "Change the model, and how hard it thinks, even in the middle of work.", also: "effort" },
    Command { name: "new", big: "Start *fresh.*", text: "Begin a new task. What was changed so far stays in your files.", also: "clear" },
    Command { name: "permissions", big: "What it may *do.*", text: "Choose what it does alone, and what it asks you about first.", also: "allow" },
    Command { name: "review", big: "Look it *over.*", text: "A second look at your changes that aren’t committed yet.", also: "" },
    Command { name: "cloud", big: "Carry on up *there.*", text: "Send this work up, and close your laptop.", also: "up" },
    Command { name: "init", big: "Teach it your *rules.*", text: "Write the notes about this project that it reads every time.", also: "agents" },
    Command { name: "copy", big: "Take it *with* you.", text: "Copy the last answer.", also: "" },
];

/// How freely it works: its name, the name set large, what it means, and a
/// short name.
pub const FREELY: [(&str, &str, &str, &str); 3] = [
    ("Asks first", "Asks *first.*", "It asks before it changes a file or runs anything.", "Asks first"),
    ("Free in this folder", "Free in this *folder.*", "It works alone in this folder, with no internet, and asks before it needs more.", "Free here"),
    ("Free everywhere", "Free *everywhere.*", "It never asks. It can change anything on this computer.", "Free everywhere"),
];

const EFFORT: [&str; 3] = ["Answers quickly.", "Thinks when the work needs it.", "Thinks longest. Slower, and it costs more."];

const REVIEW: &str = "Look over the changes in this folder that aren't committed yet: `git status`, `git diff HEAD`, and the new files. Look for real faults: wrong behaviour, missed cases, security, broken callers, missing tests. Read the code around each change before you judge it. Don't change any file. Answer with what you found, the worst first, each with its file and line and what goes wrong; when there is nothing, say so.";
const INIT: &str = "Write AGENTS.md in this folder's root: the notes a coding agent reads before every task here. Look at the project first. Say what it is, how it is laid out, the exact commands to build, run, test and lint it, and the conventions its code follows that aren't obvious. Only what you saw, under 80 lines. If there is an AGENTS.md already, improve it and keep what the person wrote.";

pub struct Item {
    name: String,
    big: String,
    text: String,
    also: &'static str,
    /// Its place in the list it came from.
    id: usize,
    /// A branch that isn't there yet.
    make: bool,
}

pub struct Pick {
    pub kind: Kind,
    pub i: usize,
    items: Vec<Item>,
    /// What stood in your line, and where you wrote.
    keep: (Vec<char>, usize),
    /// Where the @ stands.
    from: usize,
    /// Only the models of this provider, chosen on its own card.
    only: Option<&'static str>,
    /// A file's first lines.
    peek: Option<(String, Vec<String>)>,
}

/// Those with a word that begins like that, else those that hold it.
fn fits<T>(all: &[T], q: &str, name: impl Fn(&T) -> String) -> Vec<usize> {
    let q = q.trim().to_lowercase();
    if q.is_empty() {
        return (0..all.len()).collect();
    }
    let names: Vec<String> = all.iter().map(|a| name(a).to_lowercase()).collect();
    let begins: Vec<usize> = (0..all.len()).filter(|i| names[*i].split([' ', '/', '-']).any(|w| w.starts_with(&q)) || names[*i].starts_with(&q)).collect();
    if begins.is_empty() { (0..all.len()).filter(|i| names[*i].contains(&q)).collect() } else { begins }
}

impl Window {
    /// Opens a list.
    pub(super) fn offer(&mut self, kind: Kind) {
        if kind == Kind::Branch {
            if self.branches.is_empty() && self.branch.is_none() {
                return self.say("This folder has no git.");
            }
            self.reach.branches();
        }
        if kind == Kind::Model && self.config.have.is_empty() {
            return self.connect_first();
        }
        let keep = (self.input.clone(), self.at);
        let from = self.at;
        match kind {
            Kind::Command => self.write_in("/"),
            Kind::File => {
                // From the row it may stand right behind a word.
                let space = self.at > 0 && !self.input[self.at - 1].is_whitespace();
                self.insert(if space { " @" } else { "@" });
            }
            _ => self.write_in(""),
        }
        self.pick = Some(Pick { kind, i: 0, items: vec![], keep, from: if kind == Kind::File { self.at - 1 } else { from }, only: None, peek: None });
        self.chip = None;
        self.sift();
        let now = match kind {
            Kind::Mode => Some(self.mode),
            Kind::Branch => self.pick.as_ref().and_then(|p| p.items.iter().position(|i| Some(&i.name) == self.branch.as_ref())),
            Kind::Model => self.choice.clone().and_then(|c| self.models.iter().position(|m| m.provider == c.provider && m.id == c.model)).and_then(|k| self.pick.as_ref()?.items.iter().position(|i| i.id == k + 1)),
            _ => None,
        };
        if let (Some(p), Some(i)) = (&mut self.pick, now) {
            p.i = i;
        }
    }

    /// The models of one provider, from its card.
    pub(super) fn offer_from(&mut self, provider: &'static str) {
        self.offer(Kind::Model);
        if let Some(p) = &mut self.pick {
            p.only = Some(provider);
        }
        self.sift();
    }

    /// What was typed for the list.
    fn asked(&self) -> String {
        match &self.pick {
            Some(p) if p.kind == Kind::Command => self.input.iter().skip(1).collect(),
            Some(p) if p.kind == Kind::File => self.input.iter().take(self.at).skip(p.from + 1).collect(),
            Some(_) => self.typed(),
            None => String::new(),
        }
    }

    /// Fills the list with what fits what was typed.
    pub(super) fn sift(&mut self) {
        let q = self.asked();
        let Some(p) = &self.pick else { return };
        let plain = |name: &str, big: &str, text: &str, id: usize| Item { name: name.to_owned(), big: big.to_owned(), text: text.to_owned(), also: "", id, make: false };
        let items: Vec<Item> = match p.kind {
            Kind::Command => {
                let found = fits(&COMMANDS, &q, |c| format!("{} {}", c.name, c.also));
                found.into_iter().map(|i| Item { also: COMMANDS[i].also, ..plain(&format!("/{}", COMMANDS[i].name), COMMANDS[i].big, COMMANDS[i].text, i) }).collect()
            }
            Kind::Mode => (0..FREELY.len()).map(|i| plain(FREELY[i].0, FREELY[i].1, FREELY[i].2, i)).collect(),
            Kind::File => {
                let mut found = fits(&self.files, &q, Clone::clone);
                let low = q.to_lowercase();
                let name = |i: usize| self.files[i].rsplit('/').next().unwrap_or("").to_lowercase();
                // Files named so come before folders named so.
                found.sort_by_key(|i| (!name(*i).starts_with(&low), self.files[*i].len()));
                found.into_iter().take(400).map(|i| plain(self.files[i].rsplit('/').next().unwrap_or(""), "", "", i)).collect()
            }
            Kind::Model => {
                let usual = self.config.first().map_or_else(String::new, |c| c.name);
                let mut all: Vec<Item> = Vec::new();
                if p.only.is_none() && fits(&["auto"], &q, |s| (*s).to_owned()).len() == 1 {
                    all.push(plain("Auto", "*Auto*", &format!("Your usual model, {usual}."), 0));
                }
                let first = self.config.usual.provider.clone();
                let mut found = fits(&self.models, &q, |m| format!("{} {}", m.name, m.id));
                found.retain(|i| self.models[*i].tools && p.only.is_none_or(|o| o == self.models[*i].provider));
                found.sort_by_key(|i| self.models[*i].provider != first);
                all.extend(found.into_iter().map(|i| {
                    let m = &self.models[i];
                    plain(&m.name, &providers::big(&m.name), &m.text(), i + 1)
                }));
                all
            }
            Kind::Branch => {
                let found = fits(&self.branches, &q, |b| b.name.clone());
                let mut all: Vec<Item> = found.into_iter().map(|i| plain(&self.branches[i].name, &self.branches[i].name, &self.branches[i].text, i)).collect();
                let new = q.trim();
                let fine = !new.is_empty() && !new.starts_with('-') && !new.contains("..") && new.chars().all(|c| c.is_alphanumeric() || "-_./".contains(c));
                if fine && !self.branches.iter().any(|b| b.name == new) {
                    let from = self.branch.clone().unwrap_or_else(|| "here".to_owned());
                    all.push(Item { make: true, ..plain(new, new, &format!("A new branch, from {from}."), 0) });
                }
                all
            }
        };
        if let Some(p) = &mut self.pick {
            p.items = items;
            p.i = p.i.min(p.items.len().saturating_sub(1));
        }
    }

    /* ---------- drawing ---------- */

    pub(super) fn draw_list(&mut self, bottom: i32) {
        let Some(mut p) = self.pick.take() else { return };
        let (c, x, side, tall) = (self.theme, self.pad(), !self.slim(), self.tall());
        let top = if tall { 3 } else { 1 };
        let Some(it) = p.items.get(p.i) else {
            let none = match p.kind {
                Kind::Model if self.models.is_empty() => "Asking for the models.",
                Kind::File if self.files.is_empty() => "Looking at your folder.",
                _ => "Nothing fits that.",
            };
            self.scr.put(x, top, none, c.soft);
            self.pick = Some(p);
            return;
        };
        let most = (bottom - top - if side { 0 } else { 9 }).clamp(1, if side { 14 } else { 9 });
        let n = (p.items.len() as i32).min(most);
        let from = (p.i as i32 - (n as f32 * 0.6) as i32).clamp(0, p.items.len() as i32 - n);
        let least = if p.kind == Kind::Command { 13 } else { 0 };
        let widest = p.items.iter().skip(from as usize).take(n as usize).map(|i| wide(&i.name)).max().unwrap_or(0).max(least);
        let w = widest.min(if side { self.scr.cols * 2 / 5 } else { self.scr.cols - x * 2 }) + 2;
        let y0 = if side { top.max(bottom - n.max(12)) } else { bottom - n };
        for j in 0..n {
            let (i, y) = ((from + j) as usize, y0 + j);
            let (name, on) = (cut(&p.items[i].name, w - 2), i == p.i);
            self.scr.write(x, y, &name, if on { c.ink } else { c.soft }, on);
            if on {
                self.lamp = Some((x as f32 + wide(&name) as f32 / 2.0, y as f32, w as f32));
            }
            self.scr.hit(0, y, x + w + 1, 1, Click::Row(i));
        }
        let rest = p.items.len() as i32 - from - n;
        if rest > 0 {
            self.scr.put(x, y0 + n, &format!("{rest} more"), c.faint);
        }
        if p.kind == Kind::File {
            let path = self.files[it.id].clone();
            if p.peek.as_ref().is_none_or(|k| k.0 != path) {
                p.peek = Some((path.clone(), first_lines(&self.root.join(&path))));
            }
            let lines = p.peek.as_ref().map(|k| k.1.clone()).unwrap_or_default();
            let (px, py, h) = if side { (x + w + 4, y0, n.max(12) + 1) } else { (x, top, bottom - n - top - 2) };
            self.peek(&path, &lines, px, py, h);
            self.pick = Some(p);
            return;
        }
        let xr = if side { x + w + if self.wide() { 8 } else { 3 } } else { x };
        let room = self.scr.cols - xr - x;
        let words = self.measure(&it.big, self.em().2, room);
        let yr = if side { y0 } else { (y0 - words.rows() - if p.kind == Kind::Model { 8 } else { 5 }).max(1) };
        self.show(&words, xr, yr, -9.0, 1e3, 1.0);
        let mut y = yr + words.rows() + i32::from(tall);
        for l in wrap(&it.text, room.min(56)) {
            self.scr.put(xr, y, &l, c.soft);
            y += 1;
        }
        if side && !it.also.is_empty() {
            let also: Vec<String> = it.also.split(' ').map(|a| format!("/{a}")).collect();
            self.scr.put(xr, y + 1, &format!("Also {}", also.join(", ")), c.faint);
        }
        if p.kind == Kind::Model {
            y += 1;
            let mut a = xr;
            for (i, e) in Effort::ALL.iter().enumerate() {
                let (name, on) = (e.name(), *e == self.config.effort);
                self.scr.hit(a - 1, y, wide(name) + 2, 1, Click::Effort(i));
                let end = self.scr.write(a, y, name, if on { c.ink } else { c.soft }, on);
                if on {
                    self.scr.put(a, y + 1, &"▔".repeat((end - a) as usize), c.hot);
                }
                a = end + 4;
            }
            self.scr.put(xr, y + 2, &cut(EFFORT[self.config.effort as usize], room), c.soft);
        }
        self.pick = Some(p);
    }

    /// A file shows its first lines, so you know it's the right one.
    fn peek(&mut self, path: &str, lines: &[String], x: i32, y: i32, h: i32) {
        let c: &Theme = self.theme;
        let room = self.scr.cols - x - self.pad();
        self.scr.put(x, y, &cut(path, room), c.soft);
        for (j, line) in lines.iter().take((h - 1).max(0) as usize).enumerate() {
            let line: Vec<char> = cut(line, room).chars().collect();
            let letter = |c: char| c.is_ascii_alphabetic() || c == '_';
            let (mut at, mut i) = (x, 0);
            while i < line.len() {
                let end = (i + 1..line.len()).find(|k| letter(line[*k]) != letter(line[i])).unwrap_or(line.len());
                let key = letter(line[i]) && is_key(&line[i..end], path);
                let word: String = line[i..end].iter().collect();
                at = self.scr.write(at, y + 2 + j as i32, &word, if key { c.ink } else { c.code }, key);
                i = end;
            }
        }
    }

    pub(super) fn chips(&mut self, y: i32) {
        let (c, slim, roomy) = (self.theme, self.slim(), self.wide());
        let branch = self.branch.clone().unwrap_or_default();
        let who = self.current().map_or_else(|| "No model".to_owned(), |c| c.name);
        let effort = self.config.effort.name().to_lowercase();
        let words = [
            (Kind::Branch, if slim && !branch.is_empty() { cut(&branch, 14) } else { format!("{}  {}", cut(&self.folder, 24), cut(&branch, 28)).trim_end().to_owned() }),
            (Kind::Model, if slim { cut(&who, 14) } else { format!("{}, {effort}{}", cut(&who, 26), if roomy { " effort" } else { "" }) }),
            (Kind::Mode, if slim { FREELY[self.mode].3 } else { FREELY[self.mode].0 }.to_owned()),
            (Kind::File, if slim { "+" } else if roomy { "Add a file" } else { "+ file" }.to_owned()),
        ];
        let (mut x, gap) = (self.pad(), if roomy { 5 } else { 3 });
        for (i, (kind, text)) in words.iter().enumerate() {
            let n = wide(text);
            if x + n > self.scr.cols - 1 {
                break;
            }
            let held = self.chip == Some(i) || self.pick.as_ref().is_some_and(|p| p.kind == *kind);
            let tone = if held { c.ink } else if *kind == Kind::Mode && self.mode == 2 { c.hot } else { c.soft };
            self.scr.write(x, y, text, tone, held);
            if self.chip == Some(i) {
                self.lamp = Some((x as f32 + n as f32 / 2.0, y as f32, n as f32));
            }
            self.scr.hit(x - 1, y, n + 2, 1, Click::Chip(i));
            x += n + gap;
        }
    }

    pub(super) fn pick_hint(&self) -> Option<&'static str> {
        match self.pick.as_ref()?.kind {
            Kind::Model => Some("Find a model"),
            Kind::Branch => Some("Find a branch, or name a new one"),
            Kind::Mode => Some("How freely may it work?"),
            Kind::Command | Kind::File => None,
        }
    }

    pub(super) fn pick_foot(&self) -> Vec<Foot> {
        let Some(p) = &self.pick else { return vec![] };
        let mut all = vec![f("↑ ↓", "Move", Key::Down)];
        if p.kind == Kind::Model {
            all.push(f("← →", "Effort", Key::Right));
        }
        let does = match p.kind {
            Kind::Command => "Open",
            Kind::File => "Point at it",
            Kind::Branch if p.items.get(p.i).is_some_and(|i| i.make) => "Make it",
            _ => "Choose",
        };
        all.push(f("enter", does, Key::Enter));
        all.push(f("esc", "Back", Key::Esc));
        match p.kind {
            Kind::Branch => all.push(("type", "Find or make a branch".into(), None)),
            Kind::Command | Kind::File | Kind::Model => all.push(("type", "Find".into(), None)),
            Kind::Mode => {}
        }
        all
    }

    /* ---------- keys ---------- */

    pub(super) fn press_chip(&mut self, i: usize) {
        let kind = [Kind::Branch, Kind::Model, Kind::Mode, Kind::File][i.min(CHIPS - 1)];
        let open = self.pick.as_ref().is_some_and(|p| p.kind == kind);
        if self.pick.is_some() {
            self.close_list();
        }
        self.chip = None;
        if !open {
            self.offer(kind);
        }
    }

    /// A click on a row brings your light there; one more takes it.
    pub(super) fn pick_row(&mut self, i: usize) {
        let Some(p) = &mut self.pick else { return };
        if p.i == i {
            self.take();
        } else {
            p.i = i;
        }
    }

    /// Your line stands as it was.
    fn close_list(&mut self) {
        if let Some(p) = self.pick.take()
            && p.kind != Kind::File {
                (self.input, self.at) = p.keep;
            }
    }

    /// The list has the keys while it is open.
    pub(super) fn press_list(&mut self, k: Key) {
        let Some(p) = &mut self.pick else { return };
        let (n, kind) = (p.items.len(), p.kind);
        match k {
            Key::Esc => return self.close_list(),
            Key::Enter | Key::Tab => return self.take(),
            Key::Down if n > 0 => return p.i = (p.i + 1) % n,
            Key::Up if n > 0 => return p.i = (p.i + n - 1) % n,
            Key::Down | Key::Up => return,
            Key::Left | Key::Right if kind == Kind::Model => {
                let e = self.config.effort as usize;
                return self.set_effort(Effort::ALL[if k == Key::Right { (e + 1).min(2) } else { e.saturating_sub(1) }]);
            }
            Key::Char(' ') if kind == Kind::File => {
                self.pick = None;
                return self.type_in(k);
            }
            Key::Char(_) | Key::Back | Key::Word | Key::Clear if kind != Kind::Mode => {}
            _ => return,
        }
        self.type_in(k);
        // Rubbing out the / or the @ closes the list.
        let gone = match kind {
            Kind::Command => self.input.first() != Some(&'/'),
            Kind::File => self.pick.as_ref().is_some_and(|p| self.at <= p.from || self.input.get(p.from) != Some(&'@')),
            _ => false,
        };
        if gone {
            self.pick = None;
            return;
        }
        if let Some(p) = &mut self.pick {
            p.i = 0;
        }
        self.sift();
    }

    /// Enter on the list.
    fn take(&mut self) {
        let Some(mut p) = self.pick.take() else { return };
        self.key = self.t;
        if p.i >= p.items.len() {
            // Nothing fits: a file's name stays as it was typed.
            if p.kind != Kind::File {
                self.pick = Some(p);
            }
            return;
        }
        let it = p.items.swap_remove(p.i);
        if p.kind != Kind::File {
            (self.input, self.at) = std::mem::take(&mut p.keep);
        }
        match p.kind {
            Kind::Mode => self.set_mode(it.id),
            Kind::File => {
                let path = format!("@{} ", self.files[it.id]);
                self.input.drain(p.from..self.at);
                self.at = p.from;
                self.insert(&path);
            }
            Kind::Branch => {
                if self.branch.as_ref() == Some(&it.name) {
                    return self.say("You are on it already.");
                }
                let working = self.view == super::View::Work && !self.world.done && !self.stop;
                if working {
                    return self.say("Stop me first, with esc. Then the branch can change.");
                }
                self.reach.switch(it.name, it.make);
            }
            Kind::Model => self.take_model(it.id, p.only),
            Kind::Command => self.run(COMMANDS[it.id].name),
        }
    }

    fn take_model(&mut self, id: usize, only: Option<&'static str>) {
        let picked = id.checked_sub(1).and_then(|i| self.models.get(i)).map(|m| Choice { provider: m.provider.to_owned(), model: m.id.clone(), name: m.name.clone() });
        let effort = self.config.effort.name();
        // Chosen on its provider's card, it is the one that provider brings.
        if let (Some(c), Some(id)) = (&picked, only) {
            let c = c.clone();
            if let Ok(new) = Config::change(|s| {
                if let Some(h) = s.have.get_mut(id) {
                    (h.model, h.name) = (c.model.clone(), c.name.clone());
                }
                if s.usual.provider == id {
                    s.usual = c.clone();
                }
            }) {
                self.config = new;
            }
        }
        let name = picked.as_ref().map_or_else(|| "Your usual model".to_owned(), |c| c.name.clone());
        self.choice = picked;
        self.set_mind();
        self.say(format!("{name} thinks from here on. {effort} effort."));
    }

    /// What a command does.
    fn run(&mut self, name: &str) {
        let working = self.view == super::View::Work && !self.world.done;
        match name {
            "connect" => self.connect_all(),
            "model" => self.offer(Kind::Model),
            "permissions" => self.offer(Kind::Mode),
            "cloud" => self.send_up(),
            "new" => {
                if working {
                    self.wire.stop(true);
                }
                let left = self.unkept();
                self.fresh();
                self.say(if left { "A fresh start. What I changed is still in your files." } else { "A fresh start." });
            }
            "copy" => match self.world.long.clone().or_else(|| Some(crate::letters::plain(&self.world.said))).filter(|t| !t.is_empty()) {
                Some(text) => {
                    crate::clip::copy(&text);
                    self.say("Copied the last answer.");
                }
                None => self.say("There is no answer to copy yet."),
            },
            "review" | "init" if working => self.say("I am in the middle of something. Stop me first, with esc."),
            "review" => self.begin_as("Look over my changes", REVIEW.to_owned()),
            "init" => self.begin_as("Write down how this project works", INIT.to_owned()),
            _ => {}
        }
    }
}

/// The first lines of a file, as cells can hold them.
fn first_lines(path: &std::path::Path) -> Vec<String> {
    use std::io::Read;
    let mut head = Vec::new();
    if std::fs::File::open(path).and_then(|f| f.take(16 * 1024).read_to_end(&mut head)).is_err() {
        return vec!["I can’t read this one.".to_owned()];
    }
    if head.contains(&0) {
        return vec!["This is not text.".to_owned()];
    }
    String::from_utf8_lossy(&head).lines().take(40).map(|l| l.replace('\t', "    ").chars().filter(|c| !c.is_control()).collect()).collect()
}

//! What happens, as the light shows it: the agent's light goes through your
//! real files, reads, writes, tests, gets it wrong and gets it right. The
//! agent is often quicker than the eye, so what it did waits here in line and
//! is played one thing after another, faster when much is waiting.

use std::collections::VecDeque;
use std::sync::LazyLock;

use regex::Regex;
use unicode_width::UnicodeWidthChar;

/// How far apart files stand, at least.
pub const COL: i32 = 76;
/// The widest a file is shown.
const WIDEST: i32 = 124;
/// Lines of a file that are kept to show.
const MOST_LINES: usize = 12_000;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mark {
    Same,
    Add,
    Del,
}

pub struct Line {
    pub text: Vec<char>,
    pub mark: Mark,
    pub on: bool,
    /// Characters written so far.
    pub n: usize,
    /// How much of the light it remembers.
    pub mem: f32,
    /// Just written.
    pub heat: f32,
    /// Going away.
    pub gone: f32,
    /// Written in this task, so taking it back takes nothing from the person.
    own: bool,
}

impl Line {
    fn new(text: &str, mark: Mark, on: bool) -> Self {
        let text = shown_text(text);
        Line { n: if on { text.len() } else { 0 }, text, mark, on, mem: 0.0, heat: 0.0, gone: 0.0, own: mark == Mark::Add }
    }

    fn seen(&self) -> bool {
        self.on || self.gone > 0.0
    }
}

/// A line as cells can hold it: tabs opened, control characters left out.
fn shown_text(line: &str) -> Vec<char> {
    let mut out = Vec::new();
    for c in line.trim_end_matches(['\n', '\r']).chars().take(400) {
        match c {
            '\t' => out.extend(std::iter::repeat_n(' ', 4 - out.len() % 4)),
            c if c.width().unwrap_or(0) == 0 => {}
            c => out.push(c),
        }
    }
    out
}

pub struct File {
    pub path: String,
    pub name: String,
    pub lines: Vec<Line>,
    pub x: i32,
    pub wide: i32,
    /// 0 to 1: lit once its tests pass.
    pub lamp: f32,
    pub lit: bool,
    pub touched: bool,
    pub add: usize,
    pub del: usize,
    /// What the agent says of its change.
    pub says: Option<String>,
}

impl File {
    fn new(path: &str, text: &str) -> Self {
        let lines: Vec<Line> = text.lines().take(MOST_LINES).map(|l| Line::new(l, Mark::Same, true)).collect();
        let name = path.rsplit('/').next().unwrap_or(path).to_owned();
        let mut f = File { path: path.to_owned(), name, lines, x: 0, wide: COL, lamp: 0.0, lit: false, touched: false, add: 0, del: 0, says: None };
        f.measure();
        f
    }

    fn measure(&mut self) {
        let longest = self.lines.iter().map(|l| l.text.len()).max().unwrap_or(0) as i32;
        self.wide = (longest + 6).clamp(COL, WIDEST);
    }

    pub fn rows(&self) -> impl Iterator<Item = &Line> {
        self.lines.iter().filter(|l| l.seen())
    }

    pub fn count(&self) -> usize {
        self.rows().count()
    }

    /// The row a line stands on.
    fn row_of(&self, i: usize) -> usize {
        self.lines.iter().take(i).filter(|l| l.seen()).count()
    }

    /// The text as it stands, for comparing with a new one.
    fn text(&self) -> Vec<String> {
        self.lines.iter().filter(|l| l.on).map(|l| l.text.iter().collect()).collect()
    }

    /// Puts a new text in place without showing it being written.
    fn sync(&mut self, text: &str) {
        let new: Vec<String> = text.lines().take(MOST_LINES).map(|l| shown_text(l).into_iter().collect()).collect();
        if self.text() == new {
            return;
        }
        let work = self.merge(&new);
        for i in work {
            let l = &mut self.lines[i];
            l.on = l.mark != Mark::Del;
            l.n = l.text.len();
            l.mark = if l.mark == Mark::Del { Mark::Del } else { Mark::Same };
            l.own = false;
        }
        self.lines.retain(|l| l.on);
        self.measure();
    }

    /// Weaves a new text into the lines. New lines are there but dark, and
    /// old ones still stand; returns the ones to write or take away, in order.
    fn merge(&mut self, new: &[String]) -> Vec<usize> {
        self.lines.retain(|l| l.on);
        let old = self.text();
        let (a, b): (Vec<&str>, Vec<&str>) = (old.iter().map(String::as_str).collect(), new.iter().map(String::as_str).collect());
        let diff = similar::TextDiff::from_slices(&a, &b);
        let mut had = std::mem::take(&mut self.lines).into_iter();
        let mut work = Vec::new();
        for c in diff.iter_all_changes() {
            match c.tag() {
                similar::ChangeTag::Equal => self.lines.extend(had.next()),
                similar::ChangeTag::Delete => {
                    if let Some(l) = had.next() {
                        work.push(self.lines.len());
                        if l.own {
                            self.add = self.add.saturating_sub(1);
                        }
                        self.lines.push(Line { mark: Mark::Del, ..l });
                    }
                }
                similar::ChangeTag::Insert => {
                    work.push(self.lines.len());
                    self.lines.push(Line::new(c.value(), Mark::Add, false));
                }
            }
        }
        work
    }

    pub fn first_change(&self) -> usize {
        self.rows().position(|l| l.mark == Mark::Add).unwrap_or(0)
    }
}

/// The small line under the sentence.
#[derive(Clone, Default, PartialEq, Debug)]
pub enum Fact {
    #[default]
    None,
    /// A file, with its lines added and removed.
    File(usize),
    /// A command, and what came of it.
    Command { command: String, end: String, bad: bool },
    /// Anything else, such as why something waits.
    Text(String),
}

/// What the agent did, told to the window as it happens.
#[derive(Debug)]
pub enum Act {
    Say(String),
    Read { path: String, text: String, from: usize, to: usize, say: Option<String> },
    /// It is about to write here.
    Near { path: String, text: String, say: Option<String> },
    Write { path: String, before: String, after: String, say: Option<String> },
    Run { command: String, test: bool, say: Option<String> },
    Ran { test: bool, counts: Option<(i32, i32)>, ok: bool, at: Option<(String, usize, String)> },
    Ask { question: String, command: Vec<String>, aside: String },
    Done { headline: String, says: Vec<(String, String)>, long: Option<String> },
    /// What came of a command the person ran.
    Own { ok: bool, long: String },
    /// It can't go on, or waits for the model.
    Trouble { headline: String, why: String, waits: bool },
}

pub struct Tests {
    pub passed: i32,
    pub failed: i32,
}

pub struct Ask {
    pub command: Vec<String>,
    pub aside: String,
}

pub struct Light {
    pub x: f32,
    pub y: f32,
    pub tx: f32,
    pub ty: f32,
    pub mood: f32,
}

/// One thing being shown.
enum Scene {
    Read { file: usize, from: f32, to: f32, secs: f32 },
    Write { file: usize, work: Vec<usize>, next: usize, secs: f32, total: f32, spent: f32 },
    /// A moment to take something in.
    Rest { secs: f32 },
    /// Tests failed: the light is red for a while.
    Red,
    Green { files: Vec<usize>, lit: usize },
    /// A command runs until the agent says it ended.
    Running,
}

pub struct World {
    pub files: Vec<File>,
    pub light: Light,
    pub said: String,
    pub said_at: f32,
    /// What was said before, by the agent and by you.
    pub log: Vec<(bool, String)>,
    pub fact: Fact,
    pub t: f32,
    /// How quickly the light's heart beats.
    pub beat: f32,
    pub hush: bool,
    pub ring: Option<f32>,
    pub ask: Option<Ask>,
    pub done: bool,
    /// Words too long for one sentence.
    pub long: Option<String>,
    pub secs: f32,
    pub file: Option<usize>,
    pub tests: Option<Tests>,
    line: VecDeque<Act>,
    now: Option<(Scene, f32)>,
    /// What follows from the scene that just ended.
    then: Option<Scene>,
    last_test: Option<String>,
    /// A new file as the model writes it.
    live: Option<(String, String)>,
    /// That file, until it is really on the disk.
    unsaved: Option<usize>,
    wander: f32,
}

impl World {
    pub fn new(files: Vec<(String, String)>) -> Self {
        let mut w = World {
            files: files.iter().map(|(p, t)| File::new(p, t)).collect(),
            light: Light { x: 18.0, y: 4.0, tx: 18.0, ty: 4.0, mood: 0.0 },
            said: String::new(),
            said_at: 0.0,
            log: vec![],
            fact: Fact::None,
            t: 0.0,
            beat: 1.0,
            hush: false,
            ring: None,
            ask: None,
            done: false,
            long: None,
            secs: 0.0,
            file: None,
            tests: None,
            line: VecDeque::new(),
            now: None,
            then: None,
            last_test: None,
            live: None,
            unsaved: None,
            wander: 0.0,
        };
        w.place();
        if w.files.len() > 1 {
            let x = w.files[1].x as f32 + 18.0;
            (w.light.x, w.light.tx) = (x, x);
            w.file = Some(1);
        }
        w
    }

    /// Stands the files next to each other.
    fn place(&mut self) {
        let mut x = 0;
        for f in &mut self.files {
            f.x = x;
            x += f.wide;
        }
    }

    pub fn act(&mut self, a: Act) {
        self.line.push_back(a);
    }

    pub fn live(&mut self, path: String, text: String) {
        self.live = Some((path, text));
    }

    /// The person spoke or the work goes on: what was finished no longer is.
    pub fn again(&mut self, words: &str) {
        (self.done, self.long, self.ask) = (false, None, None);
        self.fact = Fact::None;
        if !self.said.is_empty() {
            let was = std::mem::take(&mut self.said);
            self.log.push((false, was));
        }
        self.heard(words);
        self.say("Let me *look.*".to_owned());
    }

    /// The person's own words, among what was said.
    pub fn heard(&mut self, text: &str) {
        self.log.push((true, text.to_owned()));
        if self.log.len() > 60 {
            self.log.remove(0);
        }
    }

    /// Forgets what was still to be shown (the person stopped the agent).
    pub fn quiet(&mut self) {
        self.live = None;
        self.unwrite();
        self.hush = false;
        self.beat = 1.0;
        self.line.retain(|a| !matches!(a, Act::Run { .. } | Act::Ran { .. }));
        if matches!(self.now, Some((Scene::Running, _))) {
            self.now = None;
        }
    }

    /// A file that was being written but never saved goes again.
    fn unwrite(&mut self) {
        if let Some(i) = self.unsaved.take() {
            let f = &mut self.files[i];
            f.lines.clear();
            (f.touched, f.add, f.del) = (false, 0, 0);
        }
    }

    pub fn touched(&self) -> Vec<usize> {
        (0..self.files.len()).filter(|i| self.files[*i].touched).collect()
    }

    fn find(&mut self, path: &str, text: &str) -> usize {
        let i = match self.files.iter().position(|f| f.path == path) {
            Some(i) => i,
            None => {
                self.files.push(File::new(path, text));
                self.files.len() - 1
            }
        };
        self.place();
        i
    }

    fn say(&mut self, text: String) {
        if text != self.said {
            if !self.said.is_empty() {
                let was = std::mem::take(&mut self.said);
                self.log.push((false, was));
            }
            self.said = text;
            self.said_at = self.t;
        }
    }

    fn tell(&mut self, text: Option<String>) {
        if let Some(t) = text {
            self.say(t);
        }
    }

    fn look(&mut self, file: usize, row: f32, x: f32) {
        self.file = Some(file);
        self.light.tx = self.files[file].x as f32 + x;
        self.light.ty = row;
    }

    /// Quicker when much is waiting to be shown.
    fn hurry(&self) -> f32 {
        1.0 + 0.55 * (self.line.len() as f32).min(12.0)
    }

    pub fn step(&mut self, dt: f32) {
        self.t += dt;
        if self.ask.is_none() && !self.done {
            self.secs += dt;
        }
        self.play(dt);

        let k = 1.0 - (-dt * 5.5).exp();
        self.light.x += (self.light.tx - self.light.x) * k;
        self.light.y += (self.light.ty - self.light.y) * k;
        let writing = match &self.now {
            Some((Scene::Write { file, .. }, _)) => Some(*file),
            _ => None,
        };
        let (lx, ly, hush) = (self.light.x, self.light.y, self.hush);
        for (n, f) in self.files.iter_mut().enumerate() {
            f.lamp += (f32::from(u8::from(f.lit)) - f.lamp) * (1.0 - (-dt * 4.0).exp());
            let near = (lx - f.x as f32 - 20.0).abs() < 60.0 && !hush;
            let (lit, lamp) = (f.lit, f.lamp);
            let mut row = 0;
            for l in &mut f.lines {
                if !l.seen() {
                    continue;
                }
                if l.gone > 0.0 {
                    l.gone = (l.gone - dt * 2.2).max(0.0);
                }
                l.heat = (l.heat - dt * 0.5).max(0.0);
                if near {
                    let d = (row as f32 - ly).abs();
                    if d < 7.0 {
                        l.mem = l.mem.max(0.38 * (1.0 - d / 7.0));
                    }
                }
                if lit {
                    l.mem = l.mem.max(0.34 * lamp);
                }
                row += 1;
            }
            if writing != Some(n) && f.lines.iter().any(|l| l.mark == Mark::Del && !l.seen()) {
                f.lines.retain(|l| l.mark != Mark::Del || l.seen());
            }
        }
        if let Some(r) = &mut self.ring {
            *r += dt;
            if *r > 2.6 {
                self.ring = None;
            }
        }
    }

    fn play(&mut self, mut dt: f32) {
        // A few things can end in one frame when they are short.
        for _ in 0..12 {
            let Some((mut scene, mut t)) = self.now.take() else {
                let Some(next) = self.line.pop_front() else { return self.idle(dt) };
                self.start(next);
                continue;
            };
            t += dt;
            if self.on(&mut scene, t) {
                self.now = Some((scene, t));
                return;
            }
            self.now = self.then.take().map(|s| (s, 0.0));
            dt = 0.0;
        }
    }

    /// Begins to show one thing the agent did.
    fn start(&mut self, a: Act) {
        let hurry = self.hurry();
        if let Some(f) = self.unsaved.map(|i| &self.files[i].path)
            && !matches!(&a, Act::Write { path, .. } | Act::Near { path, .. } if path == f) {
                self.unwrite();
            }
        match a {
            Act::Say(s) => {
                self.say(s);
                self.now = Some((Scene::Rest { secs: 0.7 / hurry }, 0.0));
            }
            Act::Read { path, text, from, to, say } => {
                let i = self.find(&path, &text);
                self.files[i].sync_unless_touched(&text);
                self.place();
                self.tell(say);
                self.fact = Fact::File(i);
                let rows = self.files[i].count().max(1);
                let from = from.saturating_sub(1).min(rows - 1);
                let to = to.max(from + 1).min(rows).min(from + 90);
                self.now = Some((Scene::Read { file: i, from: from as f32, to: to as f32, secs: (0.9 + (to - from) as f32 * 0.03).min(2.4) / hurry }, 0.0));
            }
            Act::Near { path, text, say } => {
                let i = self.find(&path, &text);
                self.tell(say);
                self.fact = Fact::File(i);
                let row = self.files[i].first_change() as f32;
                self.look(i, row.max(1.0), 14.0);
                self.now = Some((Scene::Rest { secs: 0.4 / hurry }, 0.0));
            }
            Act::Write { path, before, after, say } => {
                self.live = None;
                self.unsaved = None;
                let i = self.find(&path, &before);
                self.files[i].sync_unless_touched(&before);
                self.tell(say);
                let new: Vec<String> = after.lines().take(MOST_LINES).map(|l| shown_text(l).into_iter().collect()).collect();
                let f = &mut self.files[i];
                f.touched = true;
                f.lit = false;
                let work = f.merge(&new);
                f.measure();
                self.place();
                self.fact = Fact::File(i);
                let f = &self.files[i];
                let total: f32 = work.iter().map(|w| weight(&f.lines[*w])).sum();
                if let Some(first) = work.first() {
                    let row = f.row_of(*first) as f32 - 2.0;
                    self.look(i, row.max(0.0), 14.0);
                }
                let secs = (total / 190.0).clamp(0.5, 4.2) / hurry;
                self.now = Some((Scene::Write { file: i, work, next: 0, secs, total: total.max(1.0), spent: 0.0 }, -0.5 / hurry));
            }
            Act::Run { command, test, say } => {
                self.tell(say);
                self.fact = Fact::Command { command, end: String::new(), bad: false };
                if test {
                    self.hush = true;
                    self.beat = 2.3;
                } else {
                    self.beat = 1.5;
                }
                self.now = Some((Scene::Running, 0.0));
            }
            // Only met here when the person stopped the command.
            Act::Ran { .. } => {}
            Act::Ask { question, command, aside } => {
                self.say(question);
                self.ask = Some(Ask { command, aside });
            }
            Act::Done { headline, says, long } => {
                for (path, s) in says {
                    if let Some(f) = self.files.iter_mut().find(|f| f.path == path) {
                        f.says = Some(s);
                    }
                }
                self.say(headline);
                self.long = long;
                self.done = true;
                (self.hush, self.beat) = (false, 1.0);
                // The change stands in the light: the file with most of it.
                if let Some(i) = self.touched().into_iter().max_by_key(|i| self.files[*i].add + self.files[*i].del) {
                    self.file = Some(i);
                }
                self.fact = match self.tests_fact() {
                    Some(f) => f,
                    None if self.touched().is_empty() => Fact::None,
                    None => Fact::Text("No tests ran on this.".to_owned()),
                };
            }
            Act::Own { ok, long } => {
                self.say(if ok { "There you *are.*" } else { "It did not *work.*" }.to_owned());
                self.long = Some(long);
                self.done = true;
            }
            Act::Trouble { headline, why, waits } => {
                self.say(headline);
                self.fact = Fact::Text(why);
                (self.hush, self.beat) = (false, 1.0);
                self.done = !waits;
            }
        }
    }

    fn tests_fact(&self) -> Option<Fact> {
        let t = self.tests.as_ref()?;
        let end = format!("{} of {} pass", t.passed, t.passed + t.failed);
        Some(match &self.last_test {
            Some(c) => Fact::Command { command: c.clone(), end, bad: t.failed > 0 },
            None => Fact::Text(end),
        })
    }

    /// Shows a moment more of it. False: it is over.
    fn on(&mut self, scene: &mut Scene, t: f32) -> bool {
        match scene {
            Scene::Rest { secs } => t < *secs,
            Scene::Read { file, from, to, secs } => {
                let p = (t / *secs).clamp(0.0, 1.0);
                let k = p * 13.0;
                self.look(*file, 1.0 + *from + (*to - *from - 2.0).max(0.0) * p, 12.0 + 14.0 * (k * 1.3).sin());
                t < *secs
            }
            Scene::Write { file, work, next, secs, total, spent } => {
                if t < 0.0 {
                    return true;
                }
                let upto = (t / *secs).min(1.0) * *total;
                while *next < work.len() {
                    let i = work[*next];
                    let f = &mut self.files[*file];
                    let w = weight(&f.lines[i]);
                    let l = &mut f.lines[i];
                    if l.mark == Mark::Del {
                        if *spent > upto {
                            break;
                        }
                        if !l.own {
                            f.del += 1;
                        }
                        (l.on, l.gone, l.heat) = (false, 1.0, 0.0);
                        let row = f.row_of(i) as f32;
                        self.look(*file, row, 16.0);
                    } else {
                        if !l.on {
                            if *spent > upto {
                                break;
                            }
                            (l.on, l.mem, l.heat) = (true, 0.8, 1.0);
                            f.add += 1;
                        }
                        let l = &mut f.lines[i];
                        let part = ((upto - *spent) / w).clamp(0.0, 1.0);
                        l.n = ((l.text.len() as f32) * part).ceil() as usize;
                        let (n, row) = (l.n, f.row_of(i) as f32);
                        self.look(*file, row, n as f32 + 2.0);
                        if part < 1.0 {
                            break;
                        }
                    }
                    *spent += w;
                    *next += 1;
                }
                // A breath after the last line.
                *next < work.len() || t < *secs + 0.3 / self.hurry()
            }
            Scene::Running => self.running(t),
            Scene::Red => {
                if t < 2.6 {
                    return true;
                }
                self.light.mood = 0.0;
                false
            }
            Scene::Green { files, lit } => {
                while *lit < files.len() && t >= *lit as f32 * 0.16 {
                    self.files[files[*lit]].lit = true;
                    *lit += 1;
                }
                *lit < files.len() || t < files.len() as f32 * 0.16 + 1.8 / self.hurry()
            }
        }
    }

    /// A command runs. What it came to is next in line when it ended.
    fn running(&mut self, t: f32) -> bool {
        // Long enough to be seen, however quick it was.
        if t < 0.9 {
            return true;
        }
        let Some(i) = self.line.iter().position(|a| matches!(a, Act::Ran { .. })) else { return true };
        let Some(Act::Ran { test, counts, ok, at }) = self.line.remove(i) else { return false };
        (self.hush, self.beat) = (false, 1.0);
        if let Fact::Command { end, bad, command } = &mut self.fact {
            if let Some((p, f)) = counts {
                *end = format!("{p} of {} pass", p + f);
                self.last_test = Some(command.clone());
            } else if test {
                *end = if ok { "passes" } else { "fails" }.to_owned();
            }
            *bad = !ok;
        }
        if let Some((passed, failed)) = counts {
            self.tests = Some(Tests { passed, failed });
        }
        if !test {
            return false;
        }
        if !ok {
            let n = counts.map_or(0, |c| c.1);
            self.say(match n {
                0 => "Not yet. It does not *pass.*".to_owned(),
                1 => "Not yet. One test *fails.*".to_owned(),
                n => format!("Not yet. {} tests *fail.*", number(n)),
            });
            if let Some((path, row, text)) = at {
                let i = self.find(&path, &text);
                self.look(i, row.saturating_sub(1) as f32, 20.0);
            }
            self.light.mood = 1.0;
            self.then = Some(Scene::Red);
            return false;
        }
        if counts.is_some() {
            self.say("There it is. All of it *works.*".to_owned());
            self.ring = Some(0.0);
            let files = self.touched();
            self.then = Some(Scene::Green { files, lit: 0 });
        }
        false
    }

    /// Nothing waits to be shown: the light follows what is being written,
    /// or looks around where it is.
    fn idle(&mut self, dt: f32) {
        if let Some((path, text)) = self.live.take() {
            let i = self.find(&path, "");
            let f = &mut self.files[i];
            if !f.touched && f.lines.iter().any(|l| l.mark == Mark::Same) {
                return;
            }
            f.touched = true;
            self.unsaved = Some(i);
            let new: Vec<&str> = text.lines().take(MOST_LINES).collect();
            // The model began again.
            if new.len() < f.lines.len() {
                f.add = f.add.saturating_sub(f.lines.len() - new.len());
                f.lines.truncate(new.len());
            }
            for (n, l) in new.iter().enumerate() {
                match f.lines.get_mut(n) {
                    Some(had) if had.n < had.text.len() || n + 2 > new.len() => {
                        had.text = shown_text(l);
                        had.n = had.text.len();
                    }
                    Some(_) => {}
                    None => {
                        let mut l = Line::new(l, Mark::Add, true);
                        (l.mem, l.heat) = (0.8, 1.0);
                        f.lines.push(l);
                        f.add += 1;
                    }
                }
            }
            let (row, x) = (f.lines.len().saturating_sub(1) as f32, f.lines.last().map_or(0, |l| l.n) as f32 + 2.0);
            self.fact = Fact::File(i);
            self.look(i, row, x);
            return;
        }
        if self.done || self.ask.is_some() {
            return;
        }
        // Thinking: it drifts over the lines around it.
        self.wander += dt;
        if self.wander > 1.7 {
            self.wander = 0.0;
            if let Some(i) = self.file {
                let rows = self.files[i].count() as f32;
                let to = 6.0 * (self.t * 2.3).sin() + 3.0 * (self.t * 0.9).cos();
                self.look(i, (self.light.ty + to).clamp(0.0, (rows - 1.0).max(0.0)), 16.0 + 12.0 * (self.t * 1.7).sin());
            }
        }
    }
}

impl File {
    /// What is on the disk, unless this file's changes are being shown.
    fn sync_unless_touched(&mut self, text: &str) {
        if !self.touched {
            self.sync(text);
        }
    }
}

fn weight(l: &Line) -> f32 {
    if l.mark == Mark::Del { 4.0 } else { l.text.len() as f32 + 6.0 }
}

fn number(n: i32) -> String {
    const WORDS: [&str; 13] = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
    WORDS.get(n as usize).map_or_else(|| n.to_string(), |w| (*w).to_owned())
}

/// Places in files a command named: `src/a.ts:12`, `a.rs:3:4`.
pub fn places(output: &str) -> Vec<(String, usize)> {
    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"([A-Za-z0-9_@.\-/\[\]()]+\.[A-Za-z]{1,6})(?::|\()(\d{1,6})").expect("place regex"));
    RE.captures_iter(output).take(400).filter_map(|c| Some((c[1].trim_start_matches("./").trim_start_matches('(').to_owned(), c[2].parse().ok()?))).collect()
}

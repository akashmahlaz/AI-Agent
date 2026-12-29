//! The main window: two lights over your code. The warm one is you, the blue
//! one is the agent.

mod connect;
mod lists;

use std::rc::Rc;
use std::sync::Arc;

use unicode_width::{UnicodeWidthChar, UnicodeWidthStr};

use crate::config::{Choice, Config, Effort};
use crate::letters::{Letter, letter, plain};
use crate::light::{DARK, LIGHT, Lamp, Pulse, Scene, Theme, lerp, shine, smooth};
use crate::providers::Model;
use crate::reach::Reach;
use crate::screen::{Click, Screen, mix};
use crate::told::{Branch, Job, Reply, Shown, Told, Wire};
use crate::world::{COL, Fact, Line, Mark, World};
use connect::Con;
use lists::{FREELY, Kind, Pick};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Key {
    Enter,
    Esc,
    Back,
    Del,
    Word,
    Clear,
    Left,
    Right,
    Up,
    Down,
    Home,
    End,
    Tab,
    Mode,
    Cloud,
    Undo,
    Paste,
    Page,
    Char(char),
}

#[derive(Clone, Copy, PartialEq)]
enum View {
    /// Waiting for what you want.
    Open,
    /// The lights meet over your words.
    Meet,
    Work,
    /// It went to the cloud, or the work is kept.
    Away,
    /// Bringing a model.
    Connect,
}

/// Longer messages are cut here.
const MOST_INPUT: usize = 20_000;
/// Pictures that go along with one message.
const MOST_SHOWN: usize = 3;

struct Away {
    t: f32,
    up: bool,
    text: String,
    sub: String,
    label: &'static str,
    /// The cloud's work is finished and has been seen.
    seen: bool,
}

/// A walk through the change with your own light.
struct Tour {
    file: usize,
    y: f32,
}

/// Words set large: real letters over the cells, or bold ones where the
/// terminal can't show a picture, or the serif can't write them.
enum Words {
    Big(Rc<Letter>),
    Small(Vec<String>),
}

impl Words {
    fn rows(&self) -> i32 {
        match self {
            Words::Big(l) => l.rows,
            Words::Small(l) => l.len() as i32,
        }
    }

    fn small(&self) -> bool {
        matches!(self, Words::Small(_))
    }
}

/// Where things stand while it works.
struct Layout {
    /// Your line, the row under it, the fact, and the sentence.
    iy: i32,
    cy: i32,
    fy: i32,
    sy: i32,
    trail: usize,
    floor: i32,
}

/// A key and what it does, at the foot of the window.
type Foot = (&'static str, String, Option<Key>);

fn f(key: &'static str, label: impl Into<String>, does: Key) -> Foot {
    (key, label.into(), Some(does))
}

pub struct Window {
    pub scr: Screen,
    pub theme: &'static Theme,
    /// No motion: for people who asked for none.
    pub still: bool,
    pub folder: String,
    /// Every file of the folder, to point at.
    files: Vec<String>,
    root: std::path::PathBuf,
    home: Vec<(String, String)>,
    wire: Arc<Wire>,
    reach: Reach,
    config: Config,
    t: f32,
    view: View,
    input: Vec<char>,
    /// Where in it you write.
    at: usize,
    key: f32,
    pulses: Vec<Pulse>,
    world: World,
    born: f32,
    sent: f32,
    words: String,
    mode: usize,
    /// Who thinks in this window. None: the usual one.
    choice: Option<Choice>,
    models: Vec<Model>,
    branch: Option<String>,
    branches: Vec<Branch>,
    shown: Vec<Shown>,
    pick: Option<Pick>,
    /// The word of the row under the input that has the keys.
    chip: Option<usize>,
    /// Where your light sits on a list: its middle, row and width.
    lamp: Option<(f32, f32, f32)>,
    con: Con,
    /// The models of servers on this computer that run now.
    near: std::collections::BTreeMap<&'static str, Vec<Model>>,
    me: Lamp,
    ag: Lamp,
    cam: (f32, f32),
    bloom: f32,
    mood: f32,
    caret: (i32, i32),
    toast: Option<(String, f32)>,
    away: Option<Away>,
    tour: Option<Tour>,
    /// How far a long answer is scrolled.
    scroll: i32,
    stop: bool,
    /// Something is being put back, kept or sent up.
    busy: bool,
    /// The person wants to leave; asked once while work is under way.
    leaving: f32,
    pub over: bool,
}

pub fn wide(s: &str) -> i32 {
    s.width() as i32
}

fn cut(s: &str, n: i32) -> String {
    if wide(s) <= n {
        return s.to_owned();
    }
    let mut out = String::new();
    for c in s.chars() {
        if wide(&out) + c.width().unwrap_or(0) as i32 > n - 1 {
            break;
        }
        out.push(c);
    }
    if n > 0 { out + "…" } else { out }
}

/// Text in lines of at most `n` cells, broken between words where it can be.
pub fn wrap(text: &str, n: i32) -> Vec<String> {
    let n = n.max(4);
    let mut out = Vec::new();
    for part in text.lines() {
        let indent: String = part.chars().take_while(|c| *c == ' ').take(8).collect();
        let mut row = indent.clone();
        for word in part.trim_start().split_inclusive(' ') {
            if wide(&row) + wide(word.trim_end()) > n && row.trim() != "" {
                out.push(std::mem::replace(&mut row, indent.clone()));
            }
            for c in word.chars() {
                if wide(&row) + c.width().unwrap_or(0) as i32 > n {
                    out.push(std::mem::take(&mut row));
                }
                row.push(c);
            }
        }
        out.push(row.trim_end().to_owned());
    }
    out
}

fn hello() -> &'static str {
    match crate::hour() {
        0..5 => "Still up?",
        5..12 => "Good morning.",
        12..17 => "Good afternoon.",
        _ => "Good evening.",
    }
}

fn beat(t: f32, rate: f32) -> f32 {
    let p = (t * rate).rem_euclid(1.0);
    (-(p - 0.08).powi(2) * 260.0).exp() + 0.6 * (-(p - 0.28).powi(2) * 260.0).exp()
}

fn ease(v: &mut f32, to: f32, speed: f32, dt: f32) {
    *v += (to - *v) * (1.0 - (-dt * speed).exp());
}

/// The words of a language that are set bold.
fn is_key(word: &[char], path: &str) -> bool {
    let w: String = word.iter().collect();
    const COMMON: [&str; 12] = ["import", "export", "from", "const", "return", "function", "type", "async", "await", "if", "new", "interface"];
    if COMMON.contains(&w.as_str()) {
        return true;
    }
    let more: &[&str] = match path.rsplit('.').next().unwrap_or("") {
        "rs" => &["use", "pub", "fn", "struct", "enum", "impl", "match", "let", "mod", "trait"],
        "py" => &["def", "class", "with", "lambda", "raise"],
        "go" => &["package", "func", "struct", "defer", "go"],
        "kt" | "swift" | "java" => &["fun", "func", "class", "val", "var", "let", "struct", "package", "public", "private"],
        "rb" | "php" => &["def", "class", "module", "require"],
        "css" | "html" | "json" | "md" => &[],
        _ => &["class"],
    };
    more.contains(&w.as_str())
}

/// The word that matters, and the rest: `*word*` is lit.
fn runs(text: &str) -> impl Iterator<Item = (&str, bool)> {
    text.split('*').enumerate().map(|(i, s)| (s, i % 2 == 1)).filter(|(s, _)| !s.is_empty())
}

impl Window {
    #[allow(clippy::too_many_arguments)]
    pub fn new(scr: Screen, light: bool, still: bool, root: std::path::PathBuf, wire: Arc<Wire>, reach: Reach, config: Config) -> Self {
        let (c, r) = (scr.cols as f32, scr.rows as f32);
        let mut w = Window {
            scr,
            theme: if light { &LIGHT } else { &DARK },
            still,
            folder: root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            files: vec![],
            root,
            home: vec![],
            wire,
            reach,
            config,
            t: 0.0,
            view: View::Open,
            input: vec![],
            at: 0,
            key: -9.0,
            pulses: vec![],
            world: World::new(vec![]),
            born: 0.0,
            sent: 0.0,
            words: String::new(),
            mode: 1,
            choice: None,
            models: vec![],
            branch: None,
            branches: vec![],
            shown: vec![],
            pick: None,
            chip: None,
            lamp: None,
            con: Con::default(),
            near: Default::default(),
            me: Lamp { x: 10.0, y: r * 0.8, a: 0.0, r: 14.0 },
            ag: Lamp { x: c * 0.9, y: r * 0.1, a: 0.0, r: 16.0 },
            cam: (0.0, 0.0),
            bloom: 0.0,
            mood: 0.0,
            caret: (10, (r * 0.8) as i32),
            toast: None,
            away: None,
            tour: None,
            scroll: 0,
            stop: false,
            busy: false,
            leaving: -9.0,
            over: false,
        };
        w.reach.branches();
        w.reach.all_near();
        w.reach.models(&w.config);
        w.set_mind();
        if w.config.have.is_empty() {
            w.connect_first();
        }
        w
    }

    /// Words given with the command: they begin at once, or wait in your line
    /// until there is someone to hear them.
    pub fn begin_with(&mut self, text: &str) {
        if self.view == View::Open {
            self.paste(text);
            self.press(Key::Enter);
        } else {
            self.con.after = text.to_owned();
        }
    }

    /// Your own files stand around the first words.
    pub fn surround(&mut self, files: Vec<(String, String)>, all: Vec<String>) {
        self.files = all;
        self.home = files;
        if matches!(self.view, View::Open | View::Connect) {
            self.world = World::new(self.home.clone());
            self.cam.0 = self.home_x();
        }
        if self.pick.as_ref().is_some_and(|p| p.kind == Kind::File) {
            self.sift();
        }
    }

    fn home_x(&self) -> f32 {
        let fs = &self.world.files;
        fs.get(6.min(fs.len().saturating_sub(1))).map_or(0.0, |f| f.x as f32 - 20.0)
    }

    pub fn say(&mut self, text: impl Into<String>) {
        self.toast = Some((text.into(), self.t + 4.0));
    }

    /// Whether something moves that is worth every frame.
    pub fn lively(&self) -> bool {
        matches!(self.view, View::Meet) || (self.view == View::Connect && self.t - self.con.at < 12.0) || (self.view == View::Work && !self.world.done && !self.stop) || self.t - self.key < 20.0
    }

    /* ---------- who thinks ---------- */

    fn current(&self) -> Option<Choice> {
        self.choice.clone().filter(|c| self.config.have.contains_key(&c.provider)).or_else(|| self.config.first())
    }

    /// Tells the agent who thinks from here on.
    fn set_mind(&mut self) {
        let mind = self.current().and_then(|c| self.config.mind(&c, self.config.effort));
        if mind.is_none() && !self.config.have.is_empty() {
            self.say("I can’t find the key of your model. Set it again with /connect.");
        }
        self.wire.think(mind);
    }

    fn set_effort(&mut self, e: Effort) {
        self.config.effort = e;
        let _ = Config::change(|c| c.effort = e);
        self.set_mind();
    }

    /* ---------- what the agent tells ---------- */

    pub fn told(&mut self, told: Told) {
        match told {
            // What a task that was left still had to tell.
            Told::Act(_) | Told::Live { .. } if matches!(self.view, View::Open | View::Connect) => {}
            Told::Act(a) => self.world.act(a),
            Told::Live { path, text } => self.world.live(path, text),
            Told::Toast(s) => {
                self.busy = false;
                self.say(s);
            }
            Told::Kept(sub) => {
                self.busy = false;
                self.leave(false, "Good work *today.*", sub, "Make something else");
            }
            Told::Undone(left) => {
                self.busy = false;
                self.fresh();
                self.say(match left {
                    0 => "Your files are exactly as they were.".to_owned(),
                    1 => "Your files are as they were, but for one you changed since.".to_owned(),
                    n => format!("Your files are as they were, but for {n} you changed since."),
                });
            }
            Told::Up => {
                self.busy = false;
                self.stop = true;
                self.world.quiet();
                self.leave(true, "I have it from *here.*", "It carries on in the cloud. Close your laptop. Type love to see it again.".to_owned(), "Come back");
            }
            Told::Cloud { headline, sub, done } => {
                if self.view == View::Open && self.input.is_empty() && self.pick.is_none() {
                    self.leave(true, &headline, sub, if done { "Make something else" } else { "Work here" });
                    if let Some(a) = &mut self.away {
                        a.seen = done;
                    }
                }
            }
            Told::Near(id, models) => self.near(id, models),
            Told::Models(id, all) => {
                self.models.retain(|m| m.provider != id);
                self.models.extend(all);
                if self.pick.as_ref().is_some_and(|p| p.kind == Kind::Model) {
                    self.sift();
                }
            }
            Told::Tried(n, got) => self.tried(n, got),
            Told::Key(n, got) => self.key_came(n, got),
            Told::Branches { now, all } => {
                (self.branch, self.branches) = (now, all);
                if self.pick.as_ref().is_some_and(|p| p.kind == Kind::Branch) {
                    self.sift();
                }
            }
            Told::Switched(name, done) => {
                match done {
                    Ok(true) => self.say(format!("Made {name}. The work goes there.")),
                    Ok(false) => self.say(format!("The work goes on {name}.")),
                    Err(why) => self.say(format!("Git didn’t go there: {why}")),
                }
                self.reach.branches();
            }
            Told::Picture(p) => {
                if matches!(self.view, View::Open | View::Work) {
                    if self.shown.len() >= MOST_SHOWN {
                        self.shown.remove(0);
                    }
                    self.shown.push(p);
                    self.key = self.t;
                }
            }
            Told::Pasted(text) => self.paste(&text),
        }
    }

    /// Your code. It is only as visible as the light on it, and it remembers
    /// a little.
    fn code(&mut self, floor: i32, dim: f32, mask: impl Fn(f32, i32) -> f32) {
        let (scr, c) = (&mut self.scr, self.theme);
        let (cx, cy) = (self.cam.0.round() as i32, self.cam.1.round() as i32);
        for f in &self.world.files {
            let x0 = f.x - cx;
            if x0 > scr.cols || x0 + f.wide < 0 {
                continue;
            }
            let skip = cy.max(0) as usize;
            for (j, l) in f.rows().enumerate().skip(skip) {
                let y = j as i32 - cy;
                if y > floor {
                    break;
                }
                let edge = smooth(floor as f32 + 1.0, floor as f32 - 5.0, y as f32) * dim;
                if edge <= 0.0 {
                    continue;
                }
                let seen = |x: i32| mask(x as f32 / scr.cols as f32, y);
                if l.mark == Mark::Add && l.on && x0 >= 2 && x0 - 2 < scr.cols {
                    let a = ((0.2 + l.mem * 0.5 + scr.lit(x0 - 2, y) * 0.5) * edge * seen(x0 - 2)).clamp(0.0, 1.0);
                    if scr.cell(x0 - 2, y).is_some_and(|c| c.ch == '\0') {
                        scr.faint(x0 - 2, y, '+', c.add, a, false);
                    }
                }
                Self::line(scr, c, &f.path, l, x0, y, f.wide - 4, edge, &mask);
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn line(scr: &mut Screen, c: &Theme, path: &str, l: &Line, x0: i32, y: i32, room: i32, edge: f32, mask: &impl Fn(f32, i32) -> f32) {
        let shown = if l.on { l.n } else { l.text.len() };
        let letter = |c: char| c.is_ascii_alphabetic() || c == '_';
        let (mut x, mut i) = (x0, 0);
        while i < shown {
            let mut end = i + 1;
            while end < l.text.len() && letter(l.text[end]) == letter(l.text[i]) {
                end += 1;
            }
            let word = &l.text[i..end];
            let bold = letter(word[0]) && is_key(word, path);
            for &ch in &word[..end.min(shown) - i] {
                let w = ch.width().unwrap_or(1) as i32;
                if x - x0 + w > room || x >= scr.cols {
                    return;
                }
                if ch != ' ' && x >= 0 && scr.cell(x, y).is_some_and(|c| c.ch == '\0') {
                    let lit = scr.lit(x, y);
                    let seen = edge * mask(x as f32 / scr.cols as f32, y);
                    let mut a = (0.075 + l.mem * 0.62 + lit * 0.95) * seen;
                    let mut fg = mix(c.code, c.ink, lit);
                    if l.heat > 0.0 {
                        fg = mix(fg, c.hot, l.heat);
                        a = a.max((0.5 + l.heat * 0.5) * seen);
                    }
                    if l.gone > 0.0 {
                        (fg, a) = (c.bad, l.gone * edge);
                    }
                    scr.faint(x, y, ch, fg, a.clamp(0.0, 1.0), bold);
                }
                x += w;
            }
            i = end;
        }
    }


    /* ---------- words ---------- */

    fn pad(&self) -> i32 {
        match self.scr.cols {
            100.. => 6,
            70.. => 4,
            _ => 2,
        }
    }

    fn tall(&self) -> bool {
        self.scr.rows >= 30
    }

    fn wide(&self) -> bool {
        self.scr.cols >= 100
    }

    fn slim(&self) -> bool {
        self.scr.cols < 70
    }

    /// Sizes of the first words, of a moment, and beside a list.
    fn em(&self) -> (i32, i32, i32) {
        match self.scr.cols {
            100.. => (28, 21, 24),
            70.. => (20, 17, 17),
            _ => (18, 16, 16),
        }
    }

    fn measure(&self, text: &str, em: i32, room: i32) -> Words {
        let big = if self.scr.over.is_some() { letter(text, em, room, self.scr.tall()) } else { None };
        big.map_or_else(|| Words::Small(wrap(&plain(text), room.min(60))), Words::Big)
    }

    /// As large as it can be and still leave `spare` rows of the window.
    fn fit(&self, text: &str, em: i32, room: i32, spare: i32) -> Words {
        let mut em = em;
        loop {
            let w = self.measure(text, em, room);
            if w.small() || em <= 11 || w.rows() + spare <= self.scr.rows {
                return w;
            }
            em -= 1;
        }
    }

    /// Writes big words, one after another since `since`.
    fn show(&mut self, words: &Words, x: i32, y: i32, since: f32, speed: f32, a: f32) {
        let seen = if self.still { 1e9 } else { (self.t - since) * speed };
        let ink = self.theme.ink;
        match words {
            Words::Big(l) => self.scr.big(x, y, l, ink, seen, a),
            Words::Small(lines) => {
                let mut n = 0.0;
                for (j, line) in lines.iter().enumerate() {
                    let mut at = x;
                    for word in line.split(' ') {
                        for ch in word.chars() {
                            at += if seen > n { self.scr.set(at, y + j as i32, ch, ink, a * (seen - n).clamp(0.0, 1.0), true) } else { ch.width().unwrap_or(0) as i32 };
                        }
                        at += 1;
                        n += 1.0;
                    }
                }
            }
        }
    }

    /* ---------- your line ---------- */

    fn typed(&self) -> String {
        self.input.iter().collect()
    }

    fn write_in(&mut self, text: &str) {
        self.input = text.chars().collect();
        self.at = self.input.len();
    }

    /// The rows your words take, as places in them, and the row and cell you
    /// write at.
    fn folded(&self) -> (Vec<(usize, usize)>, usize, i32) {
        let room = (self.scr.cols - self.pad() * 2 - 1).max(4);
        let w = |c: &char| c.width().unwrap_or(0) as i32;
        let (mut rows, mut start, mut space, mut wide) = (vec![], 0, None, 0);
        for (i, ch) in self.input.iter().enumerate() {
            if *ch == '\n' || (*ch == ' ' && wide >= room) {
                rows.push((start, i));
                (start, space, wide) = (i + 1, None, 0);
                continue;
            }
            if wide + w(ch) > room {
                let next = match space {
                    Some(s) => {
                        rows.push((start, s));
                        s + 1
                    }
                    None => {
                        rows.push((start, i));
                        i
                    }
                };
                (start, space) = (next, None);
                wide = self.input[start..i].iter().map(w).sum();
            }
            if *ch == ' ' {
                space = Some(i);
            }
            wide += w(ch);
        }
        rows.push((start, self.input.len()));
        let row = rows.iter().rposition(|r| r.0 <= self.at).unwrap_or(0);
        let col = self.input[rows[row].0..self.at.min(rows[row].1)].iter().map(w).sum();
        let most = if self.tall() { 5 } else { 3 };
        let from = rows.len().saturating_sub(most).min(row);
        let end = (from + most).min(rows.len());
        (rows[from..end].to_vec(), row - from, col)
    }

    /// Your line, which grows upwards. Returns its first row.
    fn line_in(&mut self, y: i32, hint: &str, secret: Option<String>) -> i32 {
        let (c, x) = (self.theme, self.pad());
        let (rows, row, col) = if secret.is_some() { (vec![(0, 0)], 0, 0) } else { self.folded() };
        let top = y - rows.len() as i32 + 1;
        let mut end = (x + col, top + row as i32);
        if let Some(s) = secret {
            end.0 = self.scr.put(x, y, &s, c.ink);
        } else if self.input.is_empty() {
            self.scr.put(x + 2, y, &cut(hint, self.scr.cols - x * 2 - 3), c.soft);
        } else {
            for (i, r) in rows.iter().enumerate() {
                let text: String = self.input[r.0..r.1].iter().collect();
                self.scr.put(x, top + i as i32, &text, c.ink);
            }
            if rows[0].0 == 0 && matches!(self.input[0], '/' | '!') {
                self.scr.set(x, top, self.input[0], c.hot, 1.0, true);
            }
        }
        self.caret = end;
        if self.chip.is_none() && (self.still || self.t % 1.1 < 0.72 || self.t - self.key < 0.5) {
            let under = self.scr.cell(end.0, end.1).map(|c| c.ch).filter(|c| *c != '\0');
            self.scr.set(end.0, end.1, under.unwrap_or('\u{a0}'), c.base, 1.0, false);
            if let Some(cell) = self.scr.cell(end.0, end.1) {
                cell.bg = Some(c.ink);
            }
        }
        self.scr.hit(0, top - 1, self.scr.cols, y - top + 2, Click::Input);
        top
    }

    fn foot(&mut self, list: &[Foot]) {
        let (c, y, x0) = (self.theme, self.scr.rows - 2, self.pad());
        if let Some((text, _)) = self.toast.as_ref().filter(|t| t.1 > self.t) {
            let text = cut(text, self.scr.cols - x0 * 2);
            self.scr.put(x0, y, &text, c.ink);
            return;
        }
        let mut x = x0;
        for (k, label, does) in list {
            let n = wide(k) + 1 + wide(label);
            if x + n > self.scr.cols - 2 {
                break;
            }
            let from = x;
            x = self.scr.put(x, y, k, c.ink);
            x = self.scr.put(x + 1, y, label, c.soft);
            if let Some(key) = does {
                self.scr.hit(from, y, n, 1, Click::Key(*key));
            }
            x += 3;
        }
    }

    /// Files as lamps: each one stays lit once its tests pass.
    fn lamps(&mut self, top: i32, floor: i32) {
        if !self.wide() {
            return;
        }
        let c = self.theme;
        let all: Vec<usize> = self.world.touched();
        let room = (floor - top - 1).max(0) as usize;
        let from = all.len().saturating_sub(room);
        for (n, &i) in all[from..].iter().enumerate() {
            let y = top + n as i32;
            let (name, lamp) = (cut(&self.world.files[i].name, 32), self.world.files[i].lamp);
            let right = self.scr.cols - self.pad();
            let x = right - 2 - wide(&name);
            self.scr.put(x, y, &name, mix(c.faint, c.ink, lamp));
            self.scr.set(right - 1, y, '●', mix(c.faint, c.good, lamp), 0.5 + lamp * 0.5, false);
            self.scr.hit(x, y, wide(&name) + 2, 1, Click::File(i));
        }
    }

    /* ---------- what you show ---------- */

    /// Rows your pictures take: a picture is a picture, where it can be.
    fn thumb(&self) -> i32 {
        match self.shown.len() {
            0 => 0,
            _ if self.scr.over.is_some() && self.wide() => 6,
            _ => 1,
        }
    }

    fn draw_shown(&mut self, y: i32) {
        let (c, h, tall) = (self.theme, self.thumb(), self.scr.tall());
        let mut x = self.pad();
        for (i, s) in self.shown.clone().iter().enumerate() {
            let last = i + 1 == self.shown.len();
            let (name, size) = (cut(&s.name, 28), s.size.map_or_else(|| format!("{} KB", s.bytes.len().div_ceil(1024)), |(w, h)| format!("{w} × {h}")));
            let w = match s.size {
                Some((w, high)) if h > 1 && s.mime == "image/png" && high > 0 => ((h as f32 * tall * w as f32 / high as f32).round() as i32).clamp(5, 26),
                _ => 0,
            };
            if x + wide(&name) + w + 2 > self.scr.cols - self.pad() {
                break;
            }
            if w > 0 {
                self.scr.quiet(x, y, w, h, 1.0);
                // The picture keeps its shape inside those cells.
                let (pw, ph) = s.size.unwrap_or((1, 1));
                let rows = ((w as f32 * ph as f32 / pw as f32 / tall).round() as i32).clamp(1, h);
                if let Some(o) = &mut self.scr.over {
                    o.file(Arc::as_ptr(&s.bytes) as u64, &s.bytes, x, y, w, rows);
                }
                self.scr.put(x + w + 2, y, &name, c.ink);
                self.scr.put(x + w + 2, y + 1, &size, c.soft);
                if last && self.input.is_empty() {
                    self.scr.put(x + w + 2, y + 3, "backspace", c.ink);
                    self.scr.put(x + w + 12, y + 3, "Take it out", c.soft);
                }
                x += w + 26;
            } else {
                self.scr.put(x, y, "▣", c.hot);
                x = self.scr.put(x + 2, y, &name, c.ink);
                x = self.scr.put(x + 2, y, &size, c.soft) + 4;
            }
        }
    }

    /// Dropped files: a picture is shown, another file is pointed at.
    fn drop_files(&mut self, all: &[std::path::PathBuf]) {
        for p in all {
            match crate::clip::read(p) {
                Some(t) => self.told(t),
                None => {
                    let name = p.strip_prefix(&self.root).map_or_else(|_| p.display().to_string(), |r| format!("@{}", r.display()));
                    self.insert(&format!("{name} "));
                }
            }
        }
    }

    /* ---------- the views ---------- */

    fn draw_open(&mut self) {
        let (x, rows, tall, pics) = (self.pad(), self.scr.rows, self.tall(), self.thumb());
        let top = ((rows as f32 * if tall { 0.2 } else { 0.1 }).round() as i32 - if pics > 1 { 2 } else { 0 }).max(1);
        let held = if pics > 0 { pics + 1 } else { 0 };
        let n = self.folded().0.len() as i32;
        let (hero, moment, _) = self.em();
        let words = self.fit(&format!("{}\nWhat are we *making?*", hello()), if pics > 1 { moment } else { hero }, self.scr.cols - x * 2, top + held + n + 5);
        let small = words.small() && tall;
        let y = (rows - if tall { 6 } else { 5 }).min(top + words.rows() + if tall { 2 } else { 1 } + held + if small { 6 } else { 0 } + n - 1);
        let listed = self.pick.is_some();
        let (roomy, slim) = (self.wide(), self.slim());
        if listed {
            self.code(rows, 0.5, move |u, _| if slim { 0.0 } else { smooth(0.68, 0.95, u) });
        } else {
            self.code(rows, 0.9, |u, v| {
                if roomy {
                    smooth(0.5, 0.86, u + if v < top - 1 { 0.25 } else { 0.0 })
                } else if v < top {
                    smooth(0.1, 0.6, u)
                } else {
                    0.0
                }
            });
        }
        let hint = self.pick_hint().unwrap_or("Tell me, in your own words");
        let it = self.line_in(y, hint, None);
        if listed {
            self.draw_list(it - 2);
        } else {
            let t = if small { y - words.rows() - 1 - n - held } else { top };
            self.show(&words, x, t, self.born + 0.25, 7.0, 1.0);
            self.draw_shown(it - pics - 1);
        }
        self.chips(y + if tall { 2 } else { 1 });
        let foot = if listed {
            self.pick_foot()
        } else if self.chip.is_some() {
            row_foot()
        } else if self.input.first() == Some(&'!') {
            own_foot()
        } else if !self.input.is_empty() {
            vec![f("enter", "Begin", Key::Enter), ("@", "Point at a file".into(), None), f("ctrl+v", "Paste a picture", Key::Paste)]
        } else {
            vec![f("/", "Commands", Key::Char('/')), f("@", "Files", Key::Char('@')), f("tab", "Change the row", Key::Tab), f("ctrl+v", "Paste a picture", Key::Paste)]
        };
        self.foot(&foot);
    }

    /// The moment you are heard: your own words, set large, while the lights
    /// meet.
    fn draw_meet(&mut self) {
        let p = (self.t - self.sent) / 2.4;
        let said = cut(&self.words.replace(['\n', '*'], " "), 64);
        let words = self.fit(&said, self.em().0, self.scr.cols - self.pad() * 2, 2);
        let y = ((self.scr.rows - words.rows()) as f32 * 0.45).round() as i32;
        self.code(self.scr.rows, 0.5 * smooth(0.7, 1.0, p), |_, _| 1.0);
        let a = if self.still { 1.0 } else { smooth(0.0, 0.16, p) * smooth(1.0, 0.8, p) };
        self.show(&words, self.pad(), y, -9.0, 1e3, a);
    }

    fn layout(&self) -> Layout {
        let (r, t) = (self.scr.rows, self.tall());
        let iy = r - if t { 6 } else { 5 };
        let top = iy - self.folded().0.len() as i32 + 1;
        let held = if self.shown.is_empty() { 0 } else { 2 };
        let trail = if t { 4 } else if self.slim() { 3 } else { 2 };
        Layout { iy, cy: iy + if t { 2 } else { 1 }, fy: top - 2 - held, sy: top - 3 - held, trail, floor: top - held - if t { 9 } else { 7 } }
    }

    fn draw_work(&mut self) {
        let (c, x, cols) = (self.theme, self.pad(), self.scr.cols);
        let (l, room, listed) = (self.layout(), cols - self.pad() * 2, self.pick.is_some());

        // A command that waits for a yes is shown whole, however long.
        let asked: Vec<String> = match &self.world.ask {
            Some(a) => {
                let mut l: Vec<String> = a.command.iter().flat_map(|s| wrap(s, room)).collect();
                match l.last_mut() {
                    Some(last) if wide(last) + 2 + wide(&a.aside) <= room - 8 => {
                        if !a.aside.is_empty() {
                            *last = format!("{last}  {}", a.aside);
                        }
                    }
                    _ => l.push(a.aside.clone()),
                }
                l
            }
            None => vec![],
        };
        let fy = l.fy - (asked.len() as i32 - 1).max(0);
        // A question and an ending are moments; the rest is a line that goes by.
        let moment = self.tour.is_none() && (self.world.ask.is_some() || self.world.done);
        let text = self.sentence();
        let words = moment.then(|| self.fit(&text, self.em().1, room, self.scr.rows - fy + 2));
        let floor = if listed { self.scr.rows } else { words.as_ref().map_or(l.floor, |w| fy - w.rows() - 1) };
        let long = self.world.long.clone().filter(|_| self.tour.is_none() && !listed);
        if long.is_none() {
            let slim = self.slim();
            if listed {
                self.code(floor, 0.5, move |u, _| if slim { 0.0 } else { smooth(0.68, 0.95, u) });
            } else {
                let lamps = if self.wide() { self.world.touched().len() as i32 } else { 0 };
                let lx = (cols - x - 24) as f32 / cols as f32;
                self.code(floor, 1.0, |u, y| if lamps > 0 && y < lamps + 4 { smooth(lx + 0.02, lx - 0.1, u) } else { 1.0 });
            }
        }

        let hint = self.pick_hint().unwrap_or(if self.stop {
            "Go on, or tell me what to change"
        } else if self.world.ask.is_some() {
            "Yes, or tell me another way"
        } else if self.world.done {
            "What next?"
        } else {
            "Add to this while I work"
        });
        let it = self.line_in(l.iy, hint, None);
        if listed {
            self.draw_list(it - 2);
        } else {
            self.draw_shown(it - 1 - self.shown.len().min(1) as i32);
            if let Some(long) = &long {
                self.answer(long, floor);
            } else {
                self.lamps(if self.tall() { 2 } else { 1 }, floor);
            }
            if let Some(w) = &words {
                let since = self.world.said_at + (self.t - self.world.t);
                self.show(w, x, (fy - w.rows()).max(0), since, 9.0, 1.0);
            } else {
                self.trail(&l, &text);
            }
            if asked.is_empty() {
                self.fact(fy, room);
            }
            for (i, l) in asked.iter().enumerate() {
                self.scr.put(x, fy + i as i32, l, c.ink);
            }
            if !self.slim() && asked.len() < 2 {
                let s = self.world.secs.round() as i64;
                let clock = format!("{}:{:02}", s / 60, s % 60);
                self.scr.put(cols - x - wide(&clock), fy, &clock, c.faint);
            }
        }
        self.chips(l.cy);

        let mine = !self.world.touched().is_empty();
        let foot = if listed {
            self.pick_foot()
        } else if self.chip.is_some() {
            row_foot()
        } else if self.input.first() == Some(&'!') {
            own_foot()
        } else if !self.input.is_empty() && !self.world.done {
            vec![f("enter", if self.world.ask.is_some() { "Answer" } else { "Add it" }, Key::Enter), f("esc", "Clear", Key::Esc)]
        } else if self.world.ask.is_some() {
            vec![f("enter", "Yes", Key::Enter), f("n", "No", Key::Char('n'))]
        } else if self.world.done && mine {
            vec![f("enter", "Keep it", Key::Enter), f("← →", "Walk through it", Key::Right), f("ctrl+z", "Undo", Key::Undo)]
        } else if self.world.done {
            vec![f("enter", "Start over", Key::Enter), f("/", "Commands", Key::Char('/'))]
        } else if self.stop {
            vec![f("enter", "Go on", Key::Enter), f("ctrl+z", "Undo", Key::Undo)]
        } else {
            vec![f("esc", "Stop", Key::Esc), f("ctrl+g", "Send to the cloud", Key::Cloud), f("/", "Commands", Key::Char('/'))]
        };
        self.foot(&foot);
    }

    /// What it says now, bold, and the last things said above it.
    fn trail(&mut self, l: &Layout, text: &str) {
        let (c, x, cols) = (self.theme, self.pad(), self.scr.cols);
        if self.tour.is_none() {
            let log = &self.world.log[self.world.log.len().saturating_sub(l.trail)..];
            let n = log.len() as i32;
            let rows: Vec<(bool, String)> = log.iter().map(|(me, s)| (*me, cut(&plain(s).replace('\n', " "), (cols - x * 2).min(90)))).collect();
            for (i, (me, s)) in rows.iter().enumerate() {
                let tone = if *me { if c.dark { c.me } else { c.hot } } else if i == 0 && n > 2 { c.faint } else { c.soft };
                self.scr.put(x, l.sy - n + i as i32, s, tone);
            }
        }
        let mut at = x;
        for (s, lit) in runs(text) {
            let s = cut(s, (cols - at - x).max(0));
            at = self.scr.write(at, l.sy, &s, if lit { c.hot } else { c.ink }, true);
        }
    }

    fn sentence(&self) -> String {
        match &self.tour {
            Some(t) => {
                let f = &self.world.files[t.file];
                f.says.clone().unwrap_or_else(|| f.name.replace('*', ""))
            }
            None => self.world.said.clone(),
        }
    }

    /// The small line under the sentence.
    fn fact(&mut self, y: i32, room: i32) {
        let (c, x) = (self.theme, self.pad());
        let fact = self.tour.as_ref().map_or_else(|| self.world.fact.clone(), |t| Fact::File(t.file));
        let room = room - 8;
        match fact {
            Fact::None => {}
            Fact::Text(s) => {
                self.scr.put(x, y, &cut(&s, room), c.soft);
            }
            Fact::File(i) => {
                let (path, add, del) = (self.world.files[i].path.clone(), self.world.files[i].add, self.world.files[i].del);
                let mut p = self.scr.put(x, y, &cut(&path, room - 12), c.soft);
                if self.world.files[i].touched {
                    p = self.scr.put(p + 2, y, &format!("+{add}"), c.add);
                    if del > 0 {
                        self.scr.put(p + 1, y, &format!("−{del}"), c.del);
                    }
                }
            }
            Fact::Command { command, end, bad } => {
                let p = self.scr.put(x, y, &cut(&format!("$ {command}"), room - wide(&end) - 2), c.soft);
                self.scr.put(p + 2, y, &end, if bad { c.del } else { c.soft });
            }
        }
    }

    /// An answer in words, where the code would be.
    fn answer(&mut self, text: &str, floor: i32) {
        let (c, x) = (self.theme, self.pad());
        let lines = wrap(text, (self.scr.cols - x * 2).min(96));
        let (top, room) = (1, (floor - 2).max(1));
        self.scroll = self.scroll.clamp(0, (lines.len() as i32 - room).max(0));
        for (j, l) in lines.iter().skip(self.scroll as usize).take(room as usize).enumerate() {
            let y = top + j as i32;
            let last = j as i32 == room - 1 && (self.scroll + room) < lines.len() as i32;
            let mut at = x;
            for ch in l.chars() {
                let a = (0.62 + self.scr.lit(at, y) * 0.6).min(1.0) * if last { 0.4 } else { 1.0 };
                at += if ch == ' ' { 1 } else { self.scr.set(at, y, ch, c.ink, a, false) };
            }
        }
    }

    fn draw_away(&mut self) {
        let Some(a) = &self.away else { return };
        let (c, x) = (self.theme, self.pad());
        let (text, sub, since, label) = (a.text.clone(), a.sub.clone(), a.t, a.label);
        let words = self.fit(&text, self.em().0, self.scr.cols - x * 2, 8);
        let y = (((self.scr.rows - words.rows()) as f32 * 0.36).round() as i32).max(1);
        self.show(&words, x, y, since + 0.9, 5.0, 1.0);
        for (i, l) in wrap(&sub, (self.scr.cols - x * 2).min(60)).iter().enumerate() {
            self.scr.put(x, y + words.rows() + 1 + i as i32, l, c.soft);
        }
        self.foot(&[f("enter", label, Key::Enter)]);
    }

    /* ---------- time ---------- */

    pub fn step(&mut self, dt: f32) {
        self.t += dt;
        let (cols, rows) = (self.scr.cols as f32, self.scr.rows as f32);
        let (w, typing) = (cols / 120.0, self.t - self.key < 1.2);
        let working = self.view == View::Work;
        let b = if self.still { 0.3 } else { beat(self.t, if working { self.world.beat * 0.95 } else { 0.85 }) };
        if working && !self.stop {
            self.world.step(dt);
        }
        if self.view == View::Connect {
            self.go_on();
        }
        let now = self.t;
        self.pulses.retain(|p| now - p.t < 0.9);

        let c = (self.caret.0 as f32, self.caret.1 as f32);
        let mut me = Lamp { x: c.0, y: c.1, a: 0.5, r: 13.0 + 9.0 * w };
        let mut ag = Lamp { x: cols * 0.84, y: rows * 0.24, a: 0.5 + b * 0.16, r: 24.0 * w.max(0.6) };
        let (mut bloom, mut speed, mut mood) = (0.0, 3.0, if working { self.world.light.mood } else { 0.0 });
        let mut cam = (self.home_x() + (self.t * 0.05).sin() * 6.0, 0.0);
        match self.view {
            View::Open => {
                me.a = 0.42;
                if !self.input.is_empty() {
                    me.a = 0.62 + (self.input.len() as f32 * 0.008).min(0.3);
                    me.r += 6.0 * w;
                    ag.x = lerp(ag.x, cols * 0.66, 0.7);
                    ag.y = lerp(ag.y, c.1 - 6.0, 0.55);
                    ag.a += 0.14;
                }
            }
            View::Connect => {
                let g = self.glow(&mut me, &mut ag, w, b);
                (bloom, speed, mood) = (g.0, g.1, g.2);
            }
            View::Meet => {
                let p = (self.t - self.sent) / 2.4;
                let k = smooth(0.0, 0.5, p);
                me = Lamp { x: lerp(c.0, cols * 0.46, k), y: lerp(c.1, rows * 0.42, k), a: 1.0, r: 26.0 * w + 8.0 };
                ag = Lamp { x: cols * 0.54, y: rows * 0.42, a: 1.0, r: 26.0 * w + 8.0 };
                bloom = (p.clamp(0.0, 1.0) * std::f32::consts::PI).sin().max(0.0).powf(0.8);
                speed = 5.0;
                cam = (self.world.light.x - cols * 0.36, (self.world.light.y - rows * 0.25).max(0.0));
                if p >= 1.0 {
                    self.view = View::Work;
                    self.world.said_at = self.world.t;
                }
            }
            View::Work => {
                let l = &self.world.light;
                let file = self.world.file.map(|i| (self.world.files[i].x as f32, self.world.files[i].count() as f32, self.world.files[i].first_change() as f32));
                let most = file.map_or(60.0, |f| f.1).max(-2.0);
                let pad = self.pad() as f32;
                let side = cols * match self.scr.cols {
                    100.. => 0.36,
                    70.. => 0.4,
                    _ => 0.5,
                };
                // The middle of the room above the sentence.
                let cy = (self.layout().floor as f32 * 0.55).max(6.0);
                let small = w.max(0.62);
                cam = (l.x - side, (l.y - cy).clamp(-2.0, most));
                if let Some((fx, ..)) = file {
                    cam.0 = if self.scr.cols < 70 { fx - 2.0 } else { lerp(cam.0, fx - pad, 0.8) };
                }
                let hush = self.world.hush;
                ag = Lamp {
                    x: l.x - self.cam.0,
                    y: l.y - self.cam.1,
                    a: if hush { 0.5 + b * 0.5 } else { 0.82 + b * 0.12 },
                    r: if hush { 11.0 } else { 21.0 } * small,
                };
                speed = 9.0;
                me.a = if typing || !self.input.is_empty() { 0.55 } else { 0.2 };
                me.r *= 0.8;
                if self.world.ask.is_some() {
                    ag = Lamp { x: c.0 + 25.0 * small, y: c.1 - 2.0, a: 0.85 + b * 0.2, r: 20.0 * small };
                    me.a = 0.7;
                    speed = 2.6;
                }
                if self.world.done {
                    bloom = 0.62;
                    ag = Lamp { x: cols * 0.8, y: rows * 0.62, a: 0.4, r: 26.0 * small };
                    me.a = 0.5;
                    speed = 2.2;
                    if let Some(t) = &self.tour {
                        let fx = self.world.files[t.file].x as f32;
                        bloom = 0.3;
                        me = Lamp { x: fx + 24.0 - self.cam.0, y: t.y - self.cam.1, a: 0.85, r: 26.0 * small };
                        cam = (fx - pad, (t.y - cy).clamp(-2.0, self.world.files[t.file].count() as f32));
                        speed = 6.0;
                    } else if let Some((fx, _, first)) = file {
                        cam = (fx - pad, (first - 4.0).max(-1.0));
                    }
                }
                if self.stop {
                    ag.a *= 0.55;
                }
            }
            View::Away => {
                let (since, up) = self.away.as_ref().map_or((0.0, false), |a| (self.t - a.t, a.up));
                ag = if up {
                    Lamp { x: cols * 0.7, y: lerp(rows * 0.3, -rows * 0.02, smooth(0.0, 2.2, since)), a: 0.95 + b * 0.1, r: 30.0 * w + 8.0 }
                } else {
                    Lamp { x: cols * 0.75, y: rows * 0.5, a: 0.5, r: 24.0 }
                };
                bloom = if up { 0.0 } else { 0.75 * (1.4 - since * 0.1).clamp(0.55, 1.0) };
                me = Lamp { x: self.pad() as f32 + 6.0, y: rows * 0.75, a: 0.3, r: 20.0 };
                speed = 1.6;
            }
        }

        if let Some((x, y, n)) = self.lamp.filter(|_| (self.pick.is_some() || self.chip.is_some()) && matches!(self.view, View::Open | View::Work)) {
            me = Lamp { x, y: y + 0.5, a: 0.95, r: 9.0 + n * 0.5 };
            ag.a *= 0.55;
            (ag.x, ag.y) = (cols * 0.86, rows * 0.2);
            bloom *= 0.5;
        }
        let at = |v: f32| if self.still { 99.0 } else { v };
        let (mine, its, pan, tilt, glow) = (at(7.0), at(speed), at(2.7), at(3.0), at(3.4));
        for (l, to, k) in [(&mut self.me, me, mine), (&mut self.ag, ag, its)] {
            ease(&mut l.x, to.x, k, dt);
            ease(&mut l.y, to.y, k, dt);
            ease(&mut l.a, to.a, k, dt);
            ease(&mut l.r, to.r, k, dt);
        }
        ease(&mut self.cam.0, cam.0, pan, dt);
        ease(&mut self.cam.1, cam.1, tilt, dt);
        ease(&mut self.bloom, bloom, glow, dt);
        ease(&mut self.mood, mood, 7.0, dt);
        if let Some(r) = &mut self.con.ring {
            *r += dt;
            if *r > 2.6 {
                self.con.ring = None;
            }
        }
    }

    pub fn draw(&mut self) -> std::io::Result<()> {
        self.scr.clear();
        self.lamp = None;
        shine(
            &mut self.scr,
            &Scene {
                theme: self.theme,
                t: if self.still { 4.0 } else { self.t },
                me: self.me,
                ag: self.ag,
                bloom: self.bloom,
                mood: self.mood,
                ring: match self.view {
                    View::Work => self.world.ring,
                    View::Connect => self.con.ring,
                    _ => None,
                },
                pulses: &self.pulses,
                now: self.t,
            },
        );
        match self.view {
            View::Open => self.draw_open(),
            View::Meet => self.draw_meet(),
            View::Work => self.draw_work(),
            View::Away => self.draw_away(),
            View::Connect => self.draw_connect(),
        }
        self.scr.settle(self.theme.dark, self.theme.base);
        self.scr.paint()
    }

    /* ---------- you ---------- */

    fn open(&mut self) {
        self.view = View::Open;
        self.world = World::new(self.home.clone());
        self.write_in("");
        self.shown.clear();
        self.born = self.t;
        (self.tour, self.stop, self.scroll, self.pick, self.chip) = (None, false, 0, None, None);
    }

    /// A new task: the agent forgets the last one.
    fn fresh(&mut self) {
        // Work under way ends first; the next task lets it go on.
        let working = matches!(self.view, View::Work | View::Meet) && !self.world.done;
        self.open();
        self.wire.stop(working);
        self.wire.job(Job::Fresh);
    }

    /// Says it to the agent, and lets the lights meet over it.
    fn begin(&mut self) {
        let words = self.typed().trim().to_owned();
        self.begin_as(&words.clone(), words);
    }

    /// The same, when what the agent is told is longer than what you said.
    fn begin_as(&mut self, words: &str, task: String) {
        if self.current().is_none() {
            return self.connect_first();
        }
        let shown = std::mem::take(&mut self.shown);
        self.words = words.to_owned();
        self.write_in("");
        self.sent = self.t;
        (self.tour, self.stop, self.scroll, self.pick, self.chip) = (None, false, 0, None, None);
        let with: String = shown.iter().map(|s| format!("  ▣ {}", s.name)).collect();
        self.world.again(&format!("{words}{with}"));
        self.world.secs = 0.0;
        self.wire.stop(false);
        self.wire.job(Job::Task(task, shown));
        self.view = if self.still { View::Work } else { View::Meet };
    }

    /// `!command`: you run it yourself, and the agent sees what came out.
    fn run_own(&mut self) {
        let command = self.typed()[1..].trim().to_owned();
        if command.is_empty() {
            return;
        }
        if self.view == View::Work && !self.world.done {
            return self.say("I am in the middle of something. Stop me first, with esc.");
        }
        self.write_in("");
        self.world.again(&format!("! {command}"));
        self.view = View::Work;
        self.stop = false;
        self.wire.stop(false);
        self.wire.job(Job::Own(command));
    }

    fn go(&mut self, step: i32) {
        let all = self.world.touched();
        if all.is_empty() {
            return;
        }
        let n = all.len() as i32;
        let k = match &self.tour {
            Some(t) => all.iter().position(|i| *i == t.file).map_or(0, |p| (p as i32 + step).rem_euclid(n)),
            None => 0,
        };
        self.visit(all[k as usize]);
    }

    fn visit(&mut self, file: usize) {
        self.tour = Some(Tour { file, y: self.world.files[file].first_change().max(3) as f32 });
    }

    fn leave(&mut self, up: bool, text: &str, sub: String, label: &'static str) {
        self.toast = None;
        self.away = Some(Away { t: self.t, up, text: text.to_owned(), sub, label, seen: false });
        self.view = View::Away;
        self.write_in("");
    }

    pub fn click(&mut self, x: i32, y: i32) {
        let Some(c) = self.scr.hit_at(x, y) else { return };
        match c {
            Click::Key(k) => self.press(k),
            Click::File(i) if self.view == View::Work && self.world.done => self.visit(i),
            Click::File(_) => {}
            Click::Row(i) if self.view == View::Connect => self.connect_row(i),
            Click::Row(i) => self.pick_row(i),
            Click::Chip(i) => self.press_chip(i),
            Click::Effort(i) => self.set_effort(Effort::ALL[i.min(2)]),
            Click::Input => self.chip = None,
        }
    }

    pub fn wheel(&mut self, down: bool) {
        let by = if down { 3 } else { -3 };
        if self.pick.is_some() || self.view == View::Connect {
            return self.press(if down { Key::Down } else { Key::Up });
        }
        self.scroll += by;
        if self.tour.is_some() {
            self.stroll(by as f32);
        }
    }

    fn stroll(&mut self, by: f32) {
        if let Some(t) = &mut self.tour {
            t.y = (t.y + by).clamp(0.0, (self.world.files[t.file].count() as f32 - 1.0).max(0.0));
        }
    }

    fn insert(&mut self, text: &str) {
        let room = MOST_INPUT.saturating_sub(self.input.len());
        let new: Vec<char> = text.replace("\r\n", "\n").replace('\r', "\n").chars().filter(|c| *c == '\n' || !c.is_control()).take(room).collect();
        let n = new.len();
        self.input.splice(self.at..self.at, new);
        self.at += n;
        self.key = self.t;
    }

    pub fn paste(&mut self, text: &str) {
        match self.view {
            View::Meet | View::Away => return,
            View::Connect => {
                // A key has no spaces and no lines.
                let one: String = text.chars().filter(|c| !c.is_whitespace() && !c.is_control()).collect();
                if self.con.takes_text() {
                    self.insert(&one);
                    self.con.i = 0;
                }
                return;
            }
            View::Open | View::Work => {}
        }
        if self.pick.is_some() {
            text.chars().take(120).filter(|c| !c.is_control()).for_each(|c| self.press(Key::Char(c)));
            return;
        }
        match crate::clip::dropped(text) {
            Some(files) => self.drop_files(&files),
            None => self.insert(text),
        }
    }

    /// Ctrl+C: leaves, but not by accident while it works.
    pub fn quit(&mut self) {
        let working = matches!(self.view, View::Work | View::Meet) && !self.world.done && !self.stop;
        if working && self.t - self.leaving > 4.0 {
            self.leaving = self.t;
            self.say("I am still working. Press ctrl+c again to leave.");
        } else {
            self.over = true;
        }
    }

    pub fn press(&mut self, k: Key) {
        if self.busy && self.toast.is_some() && k != Key::Mode {
            return;
        }
        self.toast = None;
        if k == Key::Mode {
            self.set_mode((self.mode + 1) % 3);
            return;
        }
        match self.view {
            View::Meet => return,
            View::Away => return self.press_away(k),
            View::Connect => return self.press_connect(k),
            View::Open | View::Work => {}
        }
        if self.pick.is_some() {
            return self.press_list(k);
        }
        if k == Key::Paste {
            return self.reach.paste();
        }
        if k == Key::Tab {
            self.chip = match self.chip {
                None => Some(0),
                Some(i) if i + 1 < lists::CHIPS => Some(i + 1),
                Some(_) => None,
            };
            return;
        }
        if let Some(i) = self.chip {
            match k {
                Key::Enter | Key::Up | Key::Down => {
                    self.chip = None;
                    return self.press_chip(i);
                }
                Key::Right => return self.chip = Some((i + 1) % lists::CHIPS),
                Key::Left => return self.chip = Some((i + lists::CHIPS - 1) % lists::CHIPS),
                Key::Esc => return self.chip = None,
                _ => self.chip = None,
            }
        }
        if k == Key::Char('/') && self.input.is_empty() {
            return self.offer(Kind::Command);
        }
        if k == Key::Char('@') && (self.at == 0 || self.input[self.at - 1].is_whitespace()) {
            return self.offer(Kind::File);
        }
        if k == Key::Back && self.input.is_empty() && self.shown.pop().is_some() {
            return;
        }
        if k == Key::Enter && self.input.first() == Some(&'!') {
            return self.run_own();
        }
        if self.view == View::Work {
            return self.press_work(k);
        }
        match k {
            Key::Enter if !self.typed().trim().is_empty() => self.begin(),
            Key::Enter => {}
            Key::Cloud => self.say("There is no work to send up yet."),
            Key::Undo => self.say("There is nothing to undo here."),
            Key::Esc => self.write_in(""),
            k => self.type_in(k),
        }
    }

    fn set_mode(&mut self, m: usize) {
        self.mode = m;
        self.wire.mode(m as u8);
        self.say(FREELY[m].2);
    }

    fn press_away(&mut self, k: Key) {
        if !matches!(k, Key::Enter | Key::Esc) {
            return;
        }
        // Sent up from here: the work is still on this screen.
        let away = self.away.take();
        if away.as_ref().is_some_and(|a| a.label == "Come back") {
            self.view = View::Work;
        } else {
            if away.is_some_and(|a| a.seen) {
                self.wire.job(Job::ForgetCloud);
            }
            self.fresh();
        }
    }

    /// Something that ends on its own holds the keys until then.
    fn hold(&mut self, text: &str, j: Job) {
        self.busy = true;
        self.toast = Some((text.to_owned(), self.t + 90.0));
        self.wire.job(j);
    }

    fn send_up(&mut self) {
        if self.view != View::Work {
            return self.say("There is no work to send up yet.");
        }
        if self.world.done {
            return self.say("It is already finished.");
        }
        self.stop = true;
        self.world.quiet();
        self.world.ask = None;
        self.wire.stop(true);
        self.hold("Sending it up.", Job::Up);
    }

    fn press_work(&mut self, k: Key) {
        match k {
            Key::Cloud => return self.send_up(),
            Key::Undo if self.world.done || self.stop => return self.hold("Putting everything back.", Job::Undo),
            Key::Undo => return self.say("Stop me first, with esc."),
            _ => {}
        }
        if self.input.is_empty() {
            if self.world.ask.is_some() {
                match k {
                    Key::Enter | Key::Char('y') => {
                        self.world.ask = None;
                        return self.wire.answer(Reply::Yes);
                    }
                    Key::Char('n') => {
                        self.world.ask = None;
                        self.wire.answer(Reply::No(None));
                        return self.say("All right. I will find another way.");
                    }
                    _ => {}
                }
            }
            if self.world.done {
                match k {
                    Key::Enter if self.world.touched().is_empty() => return self.fresh(),
                    Key::Enter => return self.hold("Keeping it.", Job::Keep),
                    Key::Right => return self.go(1),
                    Key::Left => return self.go(-1),
                    Key::Down | Key::Up => {
                        let by = if k == Key::Down { 3 } else { -3 };
                        self.scroll += by;
                        return self.stroll(by as f32);
                    }
                    Key::Esc => {
                        self.tour = None;
                        self.world.said_at = self.world.t;
                        return;
                    }
                    _ => {}
                }
            } else if k == Key::Esc {
                self.stop = !self.stop;
                self.wire.stop(self.stop);
                if self.stop {
                    self.world.quiet();
                    self.world.ask = None;
                }
                return self.say(if self.stop { "Stopped. I will wait here." } else { "Going on." });
            } else if k == Key::Enter {
                if self.stop {
                    self.stop = false;
                    self.wire.stop(false);
                }
                return;
            }
        }
        match k {
            Key::Esc => self.write_in(""),
            Key::Enter => {
                self.ripple();
                let own = self.typed().trim().to_owned();
                if own.is_empty() {
                    self.write_in("");
                } else if self.world.done {
                    self.begin();
                } else {
                    self.write_in("");
                    let shown = std::mem::take(&mut self.shown);
                    self.world.heard(&own);
                    if self.world.ask.take().is_some() {
                        self.wire.answer(Reply::No(Some(own)));
                    } else {
                        self.wire.say(own, shown);
                    }
                    self.stop = false;
                    self.wire.stop(false);
                    self.say("I heard you. I will work that in.");
                }
            }
            k => self.type_in(k),
        }
    }

    /// Three rings from where you write: it was heard.
    fn ripple(&mut self) {
        for i in 0..3 {
            self.pulses.push(Pulse { x: self.caret.0 as f32, y: self.caret.1 as f32, t: self.t + i as f32 * 0.12, a: 1.6 });
        }
    }

    fn type_in(&mut self, k: Key) {
        let before = |s: &Self| {
            let words = s.input[..s.at].iter().rposition(|c| !c.is_whitespace()).unwrap_or(0);
            s.input[..words].iter().rposition(|c| c.is_whitespace()).map_or(0, |i| i + 1)
        };
        match k {
            Key::Back if self.at > 0 => {
                self.at -= 1;
                self.input.remove(self.at);
            }
            Key::Del if self.at < self.input.len() => {
                self.input.remove(self.at);
            }
            Key::Word => {
                let from = before(self);
                self.input.drain(from..self.at);
                self.at = from;
            }
            Key::Clear => {
                self.input.drain(..self.at);
                self.at = 0;
            }
            Key::Left => self.at = self.at.saturating_sub(1),
            Key::Right => self.at = (self.at + 1).min(self.input.len()),
            Key::Home => self.at = self.input[..self.at].iter().rposition(|c| *c == '\n').map_or(0, |i| i + 1),
            Key::End => self.at += self.input[self.at..].iter().position(|c| *c == '\n').unwrap_or(self.input.len() - self.at),
            Key::Up | Key::Down => self.climb(k == Key::Down),
            Key::Char(c) if self.input.len() < MOST_INPUT => {
                self.input.insert(self.at, c);
                self.at += 1;
            }
            _ => return,
        }
        self.key = self.t;
        if !self.still && matches!(k, Key::Char(_) | Key::Back | Key::Word) {
            self.pulses.push(Pulse { x: self.caret.0 as f32 + 1.0, y: self.caret.1 as f32, t: self.t, a: 1.0 });
            if self.pulses.len() > 7 {
                self.pulses.remove(0);
            }
        }
    }

    /// Up and down through the rows of a long message.
    fn climb(&mut self, down: bool) {
        let (rows, row, col) = self.folded();
        let Some(r) = (if down { row.checked_add(1) } else { row.checked_sub(1) }).and_then(|i| rows.get(i)) else { return };
        let mut wide = 0;
        self.at = (r.0..r.1)
            .find(|i| {
                wide += self.input[*i].width().unwrap_or(0) as i32;
                wide > col
            })
            .unwrap_or(r.1);
    }

    /// Whether changes are on the disk that were neither kept nor put back.
    pub fn unkept(&self) -> bool {
        let kept = self.view == View::Away && self.away.as_ref().is_some_and(|a| !a.up);
        !kept && !self.world.touched().is_empty()
    }
}

fn row_foot() -> Vec<Foot> {
    vec![f("enter", "Change it", Key::Enter), f("← →", "Move", Key::Right), f("esc", "Back", Key::Esc)]
}

fn own_foot() -> Vec<Foot> {
    vec![f("enter", "Run it yourself", Key::Enter), f("esc", "Clear", Key::Esc)]
}

/// Files keep at least the design's distance.
const _: () = assert!(COL >= 60);

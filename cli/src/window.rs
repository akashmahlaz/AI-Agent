//! The main window: two lights over your code. The warm one is you, the blue
//! one is the agent.

use crate::letters::{Letter, letter, plain};
use crate::light::{DARK, LIGHT, Lamp, Pulse, Scene, Theme, lerp, shine, smooth};
use crate::screen::{Click, Rgb, Screen, mix};
use crate::told::{Job, Reply, Told, Wire};
use crate::world::{COL, Fact, Line, Mark, World};

use std::rc::Rc;
use std::sync::Arc;

use unicode_width::{UnicodeWidthChar, UnicodeWidthStr};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Key {
    Enter,
    Esc,
    Back,
    Word,
    Clear,
    Left,
    Right,
    Up,
    Down,
    Mode,
    Cloud,
    Undo,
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
}

const MODES: [&str; 3] = ["Asks first", "Free in this folder", "Free everywhere"];
const PROMISES: [&str; 3] = [
    "I will ask before I change or run anything.",
    "I work freely here, and ask before I leave this folder.",
    "I can do anything on this computer without asking.",
];
/// Longer messages are cut here.
const MOST_INPUT: usize = 20_000;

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
    at: f32,
}

/// Words set large, or small when the serif can't write them.
enum Words {
    Big(Rc<Letter>),
    Small(Vec<String>),
}

impl Words {
    fn rows(&self) -> i32 {
        match self {
            Words::Big(l) => l.rows,
            Words::Small(l) => l.len() as i32 + 1,
        }
    }
}

type FootItem = (&'static str, &'static str, Option<Key>);

pub struct Window {
    pub scr: Screen,
    pub theme: &'static Theme,
    /// No motion: for people who asked for none.
    pub still: bool,
    pub folder: String,
    pub files: usize,
    home: Vec<(String, String)>,
    wire: Arc<Wire>,
    t: f32,
    view: View,
    input: String,
    key: f32,
    pulses: Vec<Pulse>,
    world: World,
    born: f32,
    sent: f32,
    words: String,
    mode: usize,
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
    out + "…"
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

impl Window {
    pub fn new(scr: Screen, light: bool, still: bool, folder: String, wire: Arc<Wire>) -> Self {
        let (c, r) = (scr.cols as f32, scr.rows as f32);
        Window {
            scr,
            theme: if light { &LIGHT } else { &DARK },
            still,
            folder,
            files: 0,
            home: vec![],
            wire,
            t: 0.0,
            view: View::Open,
            input: String::new(),
            key: -9.0,
            pulses: vec![],
            world: World::new(vec![]),
            born: 0.0,
            sent: 0.0,
            words: String::new(),
            mode: 1,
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
        }
    }

    /// Your own files stand around the first words.
    pub fn surround(&mut self, files: Vec<(String, String)>, count: usize) {
        self.files = count;
        self.home = files;
        if self.view == View::Open {
            self.world = World::new(self.home.clone());
            self.cam.0 = self.home_x();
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
        matches!(self.view, View::Meet) || (self.view == View::Work && !self.world.done && !self.stop) || self.t - self.key < 20.0
    }

    /* ---------- what the agent tells ---------- */

    pub fn told(&mut self, told: Told) {
        match told {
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
                self.open();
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
                if self.view == View::Open && self.input.is_empty() {
                    self.leave(true, &headline, sub, if done { "Make something else" } else { "Work here" });
                    if let Some(a) = &mut self.away {
                        a.seen = done;
                    }
                }
            }
        }
    }

    /* ---------- code ---------- */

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
                    if scr.cell(x0 - 2, y).is_some_and(|c| c.bits == 0) {
                        scr.set(x0 - 2, y, '+', c.add, a, false);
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
                if ch != ' ' && x >= 0 && scr.cell(x, y).is_some_and(|c| c.bits == 0) {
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
                    scr.set(x, y, ch, fg, a.clamp(0.0, 1.0), bold);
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

    /// Sizes of the first words and of a sentence.
    fn em(&self) -> (i32, i32) {
        match self.scr.cols {
            100.. => (28, 20),
            70.. => (20, 17),
            _ => (18, 15),
        }
    }

    fn words(&self, text: &str, em: i32, room: i32) -> Words {
        match letter(text, em, room, self.scr.dots) {
            Some(l) => Words::Big(l),
            None => Words::Small(wrap(&plain(text), room)),
        }
    }

    fn write(&mut self, words: &Words, x: i32, y: i32, a: f32, reveal: f32) {
        let c = self.theme;
        let tone = move |lit: f32| -> Rgb { mix(c.ink, mix(c.ink, c.hot, 0.5), if c.dark { lit * 0.5 } else { 0.0 }) };
        match words {
            Words::Big(l) => self.scr.big(x - 1, y, l, tone, a, reveal),
            Words::Small(lines) => {
                for (j, line) in lines.iter().enumerate() {
                    let mut at = x;
                    for (k, ch) in line.chars().enumerate() {
                        let seen = a * ((reveal - k as f32) / 6.0).clamp(0.0, 1.0);
                        at += if ch == ' ' { 1 } else { self.scr.set(at, y + j as i32, ch, c.ink, seen, true) };
                    }
                }
            }
        }
    }

    fn reveal(&self, since: f32, speed: f32) -> f32 {
        if self.still { 1e9 } else { (self.t - since) * speed }
    }

    /// Your line. What you type is lit by your own light.
    fn line_in(&mut self, y: i32, hint: &str) {
        let (c, x, w) = (self.theme, self.pad(), self.scr.cols - self.pad() * 2);
        let text = self.input.replace('\n', " ");
        let shown = if wide(&text) > w - 2 {
            // The end of a long message is where you are typing.
            let mut tail: Vec<char> = Vec::new();
            let mut n = 0;
            for ch in text.chars().rev() {
                n += ch.width().unwrap_or(0) as i32;
                if n > w - 3 {
                    break;
                }
                tail.push(ch);
            }
            std::iter::once('…').chain(tail.into_iter().rev()).collect()
        } else {
            text
        };
        let end = if shown.is_empty() {
            self.scr.put(x + 2, y, &cut(hint, w - 3), c.soft);
            x
        } else {
            self.scr.put(x, y, &shown, c.ink)
        };
        self.caret = (end, y);
        if self.still || self.t % 1.1 < 0.72 || self.t - self.key < 0.5 {
            if let Some(cell) = self.scr.cell(end, y) {
                (cell.ch, cell.bg, cell.bits) = (' ', Some(c.ink), 0);
            }
        }
    }

    fn foot(&mut self, list: &[FootItem]) {
        let (c, y, x0) = (self.theme, self.scr.rows - 2, self.pad());
        if let Some((text, until)) = &self.toast {
            if *until > self.t {
                let text = cut(text, self.scr.cols - x0 * 2);
                self.scr.put(x0, y, &text, c.ink);
                return;
            }
        }
        let m = MODES[self.mode];
        let mx = self.scr.cols - x0 - wide(m);
        let roomy = self.scr.cols >= 70;
        let end = if roomy { mx - 3 } else { self.scr.cols - 1 };
        let mut x = x0;
        for (k, label, does) in list {
            let n = wide(k) + 1 + wide(label);
            if x + n > end {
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
        if roomy {
            let tone = if self.mode != 2 { c.soft } else if c.dark { c.me } else { c.hot };
            self.scr.put(mx, y, m, tone);
            self.scr.hit(mx, y, wide(m), 1, Click::Key(Key::Mode));
        }
    }

    /// Files as lamps: each one stays lit once its tests pass. Returns how
    /// many rows they take.
    fn lamps(&mut self, top: i32, floor: i32) -> i32 {
        if self.scr.cols < 100 {
            return 0;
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
            let mut at = x;
            for ch in name.chars() {
                at += self.scr.set(at, y, ch, mix(c.faint, c.ink, lamp), 0.75 + lamp * 0.25, false);
            }
            self.scr.set(right - 1, y, '●', mix(c.faint, c.good, lamp), 0.5 + lamp * 0.5, false);
            self.scr.hit(x, y, wide(&name) + 2, 1, Click::File(i));
        }
        all.len().min(room) as i32
    }

    /* ---------- the views ---------- */

    fn draw_open(&mut self) {
        let ((hero, _), x, rows) = (self.em(), self.pad(), self.scr.rows);
        let tall = rows >= 30;
        let top = ((rows as f32 * if tall { 0.24 } else { 0.12 }).round() as i32).max(1);
        let words = self.words(&format!("{}\nWhat are we *making?*", hello()), hero, self.scr.cols - x - 1);
        let roomy = self.scr.cols >= 100;
        self.code(rows - 4, 0.9, |u, y| {
            if roomy {
                smooth(0.52, 0.86, u + if y < top - 1 { 0.25 } else { 0.0 })
            } else if y < top {
                smooth(0.1, 0.6, u)
            } else {
                0.0
            }
        });
        let reveal = self.reveal(self.born + 0.25, 80.0);
        self.write(&words, x, top, 1.0, reveal);
        let y = (rows - 5).min(top + words.rows() + if tall { 2 } else { 0 });
        self.scr.blank(0, y - 1, self.scr.cols, 3);
        self.scr.blank(0, rows - 3, self.scr.cols, 3);
        self.line_in(y, "Tell me, in your own words");
        if self.input.is_empty() {
            let (c, y) = (self.theme, rows - 2);
            let (folder, files) = (cut(&self.folder, 30), self.files);
            self.foot(&[]);
            if self.toast.as_ref().is_none_or(|t| t.1 <= self.t) {
                let x = self.scr.put(x, y, &folder, c.ink);
                if files > 0 {
                    self.scr.put(x + 1, y, &format!("{files} file{}", if files == 1 { "" } else { "s" }), c.soft);
                }
            }
        } else {
            self.foot(&[("enter", "Begin", Some(Key::Enter))]);
        }
    }

    /// The moment you are heard: your own words, set large, while the lights
    /// meet.
    fn draw_meet(&mut self) {
        let p = (self.t - self.sent) / 2.4;
        let said = cut(&self.words.replace(['\n', '*'], " "), 64);
        let words = self.words(&said, self.em().0, self.scr.cols - self.pad() * 2);
        let y = ((self.scr.rows - words.rows()) as f32 * 0.45).round() as i32;
        let end = y + words.rows() + 1;
        self.code(self.scr.rows, 0.5 * smooth(0.7, 1.0, p), |_, v| if v > y - 2 && v < end { 0.0 } else { 1.0 });
        let a = if self.still { 1.0 } else { smooth(0.0, 0.16, p) * smooth(1.0, 0.8, p) };
        self.write(&words, self.pad(), y, a, 1e9);
    }

    fn draw_work(&mut self) {
        let (c, x, rows, cols) = (self.theme, self.pad(), self.scr.rows, self.scr.cols);
        let (tall, room) = (rows >= 30, cols - self.pad() * 2);
        let (iy, mut fy) = (rows - 4, rows - if tall { 6 } else { 5 });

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
        fy -= (asked.len() as i32 - 1).max(0);

        let text = self.sentence();
        let words = self.words(&text, self.em().1, cols - x - 2);
        let sy = (fy - words.rows()).max(0);
        let floor = sy - 1;
        let since = self.tour.as_ref().map_or(self.world.said_at + (self.t - self.world.t), |t| t.at);
        if let (Some(long), None) = (self.world.long.clone(), &self.tour) {
            self.answer(&long, floor);
        } else {
            let top = if tall { 2 } else { 1 };
            let lamps = if cols >= 100 { (self.world.touched().len() as i32).min((floor - top - 1).max(0)) } else { 0 };
            let lx = (cols - x - 24) as f32 / cols as f32;
            self.code(floor, 1.0, |u, y| if lamps > 0 && y < lamps + 4 { smooth(lx + 0.02, lx - 0.1, u) } else { 1.0 });
            self.lamps(top, floor);
        }
        let reveal = self.reveal(since, 120.0);
        self.write(&words, x, sy, 1.0, reveal);

        if asked.is_empty() {
            self.fact(fy, room);
        }
        for (i, l) in asked.iter().enumerate() {
            self.scr.put(x, fy + i as i32, l, c.ink);
        }
        if cols >= 70 && asked.len() < 2 {
            let s = self.world.secs.round() as i64;
            let clock = format!("{}:{:02}", s / 60, s % 60);
            self.scr.put(cols - x - wide(&clock), fy, &clock, c.faint);
        }

        let mine = !self.world.touched().is_empty();
        let hint = if self.world.ask.is_some() {
            "Yes, or tell me another way"
        } else if self.world.done {
            "What next?"
        } else {
            "Say anything, any time"
        };
        self.line_in(iy, hint);
        if self.world.ask.is_some() {
            self.foot(&[("enter", "Yes", Some(Key::Enter)), ("n", "No", Some(Key::Char('n')))]);
        } else if self.world.done && mine {
            self.foot(&[("enter", "Keep it", Some(Key::Enter)), ("← →", "Walk through it", Some(Key::Right)), ("ctrl+z", "Undo", Some(Key::Undo))]);
        } else if self.world.done {
            self.foot(&[("enter", "Start over", Some(Key::Enter))]);
        } else if self.stop {
            self.foot(&[("enter", "Go on", Some(Key::Enter))]);
        } else {
            self.foot(&[("esc", "Stop", Some(Key::Esc)), ("ctrl+g", "Send to the cloud", Some(Key::Cloud))]);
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
        let words = self.words(&text, self.em().0, self.scr.cols - x - 4);
        let y = (((self.scr.rows - words.rows()) as f32 * 0.36).round() as i32).max(1);
        let reveal = self.reveal(since + 0.9, 70.0);
        self.write(&words, x, y, 1.0, reveal);
        for (i, l) in wrap(&sub, self.scr.cols - x * 2).iter().enumerate() {
            self.scr.put(x, y + words.rows() + 1 + i as i32, l, c.soft);
        }
        self.foot(&[("enter", label, Some(Key::Enter))]);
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
        let now = self.t;
        self.pulses.retain(|p| now - p.t < 0.9);

        let c = (self.caret.0 as f32, self.caret.1 as f32);
        let mut me = Lamp { x: c.0, y: c.1, a: 0.5, r: 13.0 + 9.0 * w };
        let mut ag = Lamp { x: cols * 0.84, y: rows * 0.24, a: 0.5 + b * 0.16, r: 24.0 * w.max(0.6) };
        let (mut bloom, mut speed) = (0.0, 3.0);
        let mut cam = (self.home_x() + (self.t * 0.05).sin() * 6.0, 0.0);
        match self.view {
            View::Open => {
                me.a = 0.42;
                if !self.input.is_empty() {
                    me.a = 0.62 + (self.input.chars().count() as f32 * 0.008).min(0.3);
                    me.r += 6.0 * w;
                    ag.x = lerp(ag.x, cols * 0.66, 0.7);
                    ag.y = lerp(ag.y, c.1 - 6.0, 0.55);
                    ag.a += 0.14;
                }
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
                let cy = (rows - if self.scr.rows >= 30 { 14.0 } else { 11.0 }).max(2.0) * 0.5;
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
        ease(&mut self.mood, if self.view == View::Work { self.world.light.mood } else { 0.0 }, 7.0, dt);
    }

    pub fn draw(&mut self) -> std::io::Result<()> {
        self.scr.clear();
        shine(
            &mut self.scr,
            &Scene {
                theme: self.theme,
                t: if self.still { 4.0 } else { self.t },
                me: self.me,
                ag: self.ag,
                bloom: self.bloom,
                mood: self.mood,
                ring: self.world.ring.filter(|_| self.view == View::Work),
                pulses: &self.pulses,
                now: self.t,
            },
        );
        match self.view {
            View::Open => self.draw_open(),
            View::Meet => self.draw_meet(),
            View::Work => self.draw_work(),
            View::Away => self.draw_away(),
        }
        // Small words get brighter where there is light behind them, so they
        // always read.
        let c = self.theme;
        for i in 0..self.scr.cells.len() {
            let lum = self.scr.lum[i];
            let cell = &mut self.scr.cells[i];
            if cell.ch != '\0' && (cell.fg == c.soft || cell.fg == c.faint) {
                cell.fg = mix(cell.fg, c.ink, (lum * 1.5).clamp(0.0, 1.0));
            }
        }
        self.scr.paint()
    }

    /* ---------- you ---------- */

    fn open(&mut self) {
        self.view = View::Open;
        self.world = World::new(self.home.clone());
        self.input.clear();
        self.born = self.t;
        (self.tour, self.stop, self.scroll) = (None, false, 0);
        self.wire.job(Job::Fresh);
    }

    /// Says it to the agent, and lets the lights meet over it.
    fn begin(&mut self) {
        self.words = std::mem::take(&mut self.input).trim().to_owned();
        self.sent = self.t;
        (self.tour, self.stop, self.scroll) = (None, false, 0);
        self.world.again();
        self.world.secs = 0.0;
        self.wire.stop(false);
        self.wire.job(Job::Task(self.words.clone()));
        self.view = if self.still { View::Work } else { View::Meet };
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
        self.tour = Some(Tour { file, y: self.world.files[file].first_change().max(3) as f32, at: self.t });
    }

    fn leave(&mut self, up: bool, text: &str, sub: String, label: &'static str) {
        self.toast = None;
        self.away = Some(Away { t: self.t, up, text: text.to_owned(), sub, label, seen: false });
        self.view = View::Away;
        self.input.clear();
    }

    pub fn click(&mut self, x: i32, y: i32) {
        match self.scr.hit_at(x, y) {
            Some(Click::Key(k)) => self.press(k),
            Some(Click::File(i)) if self.view == View::Work && self.world.done => self.visit(i),
            _ => {}
        }
    }

    pub fn wheel(&mut self, down: bool) {
        self.scroll += if down { 3 } else { -3 };
        if self.tour.is_some() {
            self.stroll(if down { 3.0 } else { -3.0 });
        }
    }

    fn stroll(&mut self, by: f32) {
        if let Some(t) = &mut self.tour {
            t.y = (t.y + by).clamp(0.0, (self.world.files[t.file].count() as f32 - 1.0).max(0.0));
        }
    }

    pub fn paste(&mut self, text: &str) {
        let clean: String = text.replace("\r\n", "\n").replace('\r', "\n").chars().filter(|c| *c == '\n' || !c.is_control()).collect();
        let room = MOST_INPUT.saturating_sub(self.input.chars().count());
        self.input.extend(clean.chars().take(room));
        self.key = self.t;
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
        if k == Key::Mode {
            self.mode = (self.mode + 1) % 3;
            self.wire.mode(self.mode as u8);
            self.say(PROMISES[self.mode]);
            return;
        }
        if self.busy {
            return;
        }
        match self.view {
            View::Meet => {}
            View::Away => {
                if matches!(k, Key::Enter | Key::Esc) {
                    self.toast = None;
                    // Sent up from here: the work is still on this screen.
                    let away = self.away.take();
                    if away.as_ref().is_some_and(|a| a.label == "Come back") {
                        self.view = View::Work;
                    } else {
                        if away.is_some_and(|a| a.seen) {
                            self.wire.job(Job::ForgetCloud);
                        }
                        self.open();
                    }
                }
            }
            View::Open => match k {
                Key::Enter if !self.input.trim().is_empty() => self.begin(),
                Key::Enter => {}
                Key::Esc => self.input.clear(),
                k => self.type_in(k),
            },
            View::Work => self.press_work(k),
        }
    }

    fn press_work(&mut self, k: Key) {
        match k {
            Key::Cloud if self.world.done => return self.say("It is already finished."),
            Key::Cloud => {
                self.busy = true;
                self.say("Sending it up.");
                self.toast = self.toast.take().map(|(s, _)| (s, self.t + 90.0));
                self.stop = true;
                self.world.quiet();
                self.world.ask = None;
                self.wire.stop(true);
                self.wire.job(Job::Up);
                return;
            }
            Key::Undo => {
                if self.world.done || self.stop {
                    self.busy = true;
                    self.say("Putting everything back.");
                    self.toast = self.toast.take().map(|(s, _)| (s, self.t + 90.0));
                    self.wire.job(Job::Undo);
                } else {
                    self.say("Stop me first, with esc.");
                }
                return;
            }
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
                    Key::Enter if self.world.touched().is_empty() => return self.open(),
                    Key::Enter => {
                        self.busy = true;
                        return self.wire.job(Job::Keep);
                    }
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
            Key::Esc => self.input.clear(),
            Key::Enter => {
                for i in 0..3 {
                    self.pulses.push(Pulse { x: self.caret.0 as f32, y: self.caret.1 as f32, t: self.t + i as f32 * 0.12, a: 1.6 });
                }
                let own = self.input.trim().to_owned();
                if own.is_empty() {
                    self.input.clear();
                } else if self.world.done {
                    self.begin();
                } else {
                    self.input.clear();
                    if self.world.ask.take().is_some() {
                        self.wire.answer(Reply::No(Some(own)));
                    } else {
                        self.wire.say(own);
                    }
                    self.stop = false;
                    self.wire.stop(false);
                    self.say("I heard you. I will work that in.");
                }
            }
            k => self.type_in(k),
        }
    }

    fn type_in(&mut self, k: Key) {
        match k {
            Key::Back => {
                self.input.pop();
            }
            Key::Word => {
                let cut = self.input.trim_end().rfind(char::is_whitespace).map_or(0, |i| i + self.input[i..].chars().next().map_or(1, char::len_utf8));
                self.input.truncate(cut);
            }
            Key::Clear => self.input.clear(),
            Key::Char(c) if self.input.chars().count() < MOST_INPUT => self.input.push(c),
            _ => return,
        }
        self.key = self.t;
        if !self.still {
            self.pulses.push(Pulse { x: self.caret.0 as f32 + 1.0, y: self.caret.1 as f32, t: self.t, a: 1.0 });
            if self.pulses.len() > 7 {
                self.pulses.remove(0);
            }
        }
    }

    /// Whether changes are on the disk that were neither kept nor put back.
    pub fn unkept(&self) -> bool {
        let kept = self.view == View::Away && self.away.as_ref().is_some_and(|a| !a.up);
        !kept && !self.world.touched().is_empty()
    }
}

/// Files keep at least the design's distance.
const _: () = assert!(COL >= 60);

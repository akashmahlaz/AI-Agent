//! Bringing a model. Before one is connected there is only your own light in
//! the window. The other one is lit here, for the first time.

use tokio::task::AbortHandle;

use super::{Foot, Key, View, Window, f, wide, wrap};
use crate::config::{self, Choice, Config, Rest};
use crate::keys;
use crate::light::{Lamp, lerp, smooth};
use crate::providers::{self, Fault, How, Model, PROVIDERS, Pass, Provider};
use crate::screen::Click;

#[derive(Clone, Copy, PartialEq, Debug, Default)]
enum Step {
    /// Nobody is connected.
    #[default]
    First,
    /// Everyone.
    List,
    Key,
    Browser,
    Try,
    Here,
    Wrong,
    Empty,
    /// A server on this computer that isn't running.
    Asleep,
    /// Its models.
    Local,
    Own,
    /// One that is connected.
    Card,
    Gone,
}

pub struct Con {
    step: Step,
    pub i: usize,
    pub at: f32,
    p: &'static Provider,
    /// A key in the shell: its variable, and the key.
    found: Option<(&'static str, String)>,
    /// An address of one's own, and that it speaks like Anthropic.
    url: String,
    anthropic: bool,
    /// The key being tried.
    key: String,
    /// Which try this is: an older one's answer comes too late.
    n: u32,
    got: Option<(f32, Result<Vec<Model>, Fault>)>,
    /// The model that was picked, for a server on this computer.
    model: Option<Model>,
    /// Where a try goes back to.
    back: Step,
    pass: Option<Pass>,
    /// The page to say yes on, and whether it opened here.
    page: (String, bool),
    waits: Option<AbortHandle>,
    looked: f32,
    /// The first start came by here, so going back leads to it.
    pub ring: Option<f32>,
    /// Words that wait until there is someone to hear them.
    pub after: String,
}

impl Default for Con {
    fn default() -> Self {
        Con {
            step: Step::First,
            i: 0,
            at: 0.0,
            p: &PROVIDERS[0],
            found: None,
            url: String::new(),
            anthropic: false,
            key: String::new(),
            n: 0,
            got: None,
            model: None,
            back: Step::First,
            pass: None,
            page: (String::new(), false),
            waits: None,
            looked: 0.0,
            ring: None,
            after: String::new(),
        }
    }
}

impl Con {
    pub fn takes_text(&self) -> bool {
        matches!(self.step, Step::First | Step::List | Step::Local | Step::Key | Step::Browser | Step::Own)
    }
}

/// A key is never shown: its first letters and its last four are enough.
fn hide(key: &str, most: usize) -> String {
    let k: Vec<char> = key.chars().collect();
    if k.len() < 12 {
        return "•".repeat(k.len());
    }
    let (a, b): (String, String) = (k[..7].iter().collect(), k[k.len() - 4..].iter().collect());
    format!("{a}{}{b}", "•".repeat((k.len() - 11).min(most)))
}

/// Where keys rest on this computer.
fn place() -> &'static str {
    if keys::keychain() { "your Keychain" } else { "a file only you can read" }
}

/// One line of the first list.
struct First {
    p: Option<&'static Provider>,
    name: &'static str,
    note: String,
    short: &'static str,
    /// It was already on this computer.
    warm: bool,
    act: &'static str,
}

/// One line of a list: name, large name, what it means, and what it is.
struct Row {
    name: String,
    big: String,
    text: String,
    p: Option<&'static Provider>,
    model: Option<Model>,
    go: &'static str,
}

fn count(n: usize) -> String {
    format!("{n} model{}", if n == 1 { "" } else { "s" })
}

impl Window {
    fn step_to(&mut self, step: Step) {
        // A wait in the browser ends when you go elsewhere.
        if step != Step::Browser
            && let Some(w) = self.con.waits.take() {
                w.abort();
            }
        self.view = View::Connect;
        self.pick = None;
        self.chip = None;
        self.write_in("");
        self.toast = None;
        (self.con.step, self.con.at) = (step, self.t);
    }

    pub(super) fn connect_first(&mut self) {
        self.reach.all_near();
        self.born = self.t;
        self.con.i = 0;
        self.step_to(Step::First);
        // What was found here is the shortest way in.
        self.con.i = self.firsts().iter().position(|r| r.warm).unwrap_or(0);
    }

    pub(super) fn connect_all(&mut self) {
        self.reach.all_near();
        self.con.i = 0;
        self.step_to(Step::List);
    }

    /// Nobody is connected yet.
    fn alone(&self) -> bool {
        self.config.have.is_empty()
    }

    fn near_models(&self, id: &str) -> Option<&Vec<Model>> {
        self.near.get(id)
    }

    /// What was already on this computer, so most people never paste anything.
    fn firsts(&self) -> Vec<First> {
        let mut all = Vec::new();
        for p in &PROVIDERS {
            let row = |note: String, short, warm, act| First { p: Some(p), name: p.name, note, short, warm, act };
            if p.found().is_some() {
                all.push(row("I found a key in your shell".into(), "I found a key", true, "Use it"));
            } else if let Some(n) = self.near_models(p.id).map(Vec::len).filter(|n| *n > 0) {
                all.push(row(format!("Running on this computer, {}", count(n)), "Running here", true, "See them"));
            } else if p.how == How::Browser {
                all.push(row(p.act().into(), "Sign in", false, "Sign in"));
            } else if p.id == "anthropic" {
                all.push(row(p.act().into(), "Paste a key", false, "Connect"));
            }
        }
        all.truncate(5);
        let more = PROVIDERS.len() - all.len() - 1;
        all.push(First { p: None, name: "Someone else", note: format!("{more} more, or your own address"), short: "More", warm: false, act: "Show all" });
        all
    }

    fn rows(&self) -> Vec<Row> {
        let c = &self.con;
        let q = self.typed().trim().to_lowercase();
        match c.step {
            Step::Local => {
                let all = self.near_models(c.p.id).cloned().unwrap_or_default();
                all.into_iter()
                    .filter(|m| q.is_empty() || m.id.to_lowercase().contains(&q) || m.name.to_lowercase().contains(&q))
                    .map(|m| {
                        let size = m.size.map(|s| if s >= 1_000_000_000 { format!("{} GB. ", (s as f64 / 1e9).round()) } else { format!("{} MB. ", s / 1_000_000) }).unwrap_or_default();
                        let can = if m.tools { "It can work on your code." } else { "It can talk, but it can’t use tools, so it can’t change files." };
                        Row { name: m.id.clone(), big: providers::big(&m.name), text: format!("{size}{can}"), p: None, model: Some(m), go: "" }
                    })
                    .collect()
            }
            Step::Card => {
                let Some(h) = self.config.have.get(c.p.id) else { return vec![] };
                let usual = self.config.usual.provider == c.p.id;
                let row = |name: &str, big: &str, text: String, go| Row { name: name.into(), big: big.into(), text, p: None, model: None, go };
                let mut all = vec![
                    row(if c.p.how == How::Local { "Its models" } else { "Choose the model" }, "Choose who *thinks.*", format!("{} from {}. It thinks with {}.", count(h.models), c.p.name, h.name), "model"),
                    row(if usual { "Your usual one" } else { "Make it the usual one" }, if usual { "Already your *usual* one." } else { "Make it your *usual* one." }, "New tasks start with it. You can still change it in any task.".into(), "usual"),
                ];
                if c.p.how != How::Local {
                    all.push(row("Change the key", "A new *key.*", "The old one is replaced once the new one works.".into(), "key"));
                }
                all.push(row("Take it out", "Let it *go.*", if h.tail.is_empty() { "It leaves this list.".into() } else { "Its key leaves this computer.".into() }, "gone"));
                all
            }
            _ => {
                let fits = |p: &&Provider| q.is_empty() || p.name.to_lowercase().split(' ').any(|w| w.starts_with(&q)) || p.id.starts_with(&q);
                let mut all: Vec<&'static Provider> = PROVIDERS.iter().filter(fits).collect();
                if all.is_empty() {
                    all = PROVIDERS.iter().collect();
                }
                all.into_iter().map(|p| Row { name: p.name.into(), big: p.big(), text: p.text().into(), p: Some(p), model: None, go: "" }).collect()
            }
        }
    }

    /* ---------- words for each step ---------- */

    /// A step's large words, small ones, the hint of its line, and its keys.
    fn words_of(&self) -> (String, String, Option<&'static str>, Vec<Foot>) {
        let c = &self.con;
        let (name, back) = (c.p.name, f("esc", "Back", Key::Esc));
        match c.step {
            Step::Key => match &c.found {
                Some((var, key)) => {
                    let tail: String = key.chars().skip(key.chars().count().saturating_sub(4)).collect();
                    (
                        "Use the key I *found?*".into(),
                        format!("It is in your shell as {var}, and ends in {tail}. I will use it from there and not copy it."),
                        Some("Or paste another one"),
                        vec![f("enter", "Use it", Key::Enter), f("ctrl+o", "Get a key", Key::Page), back],
                    )
                }
                None => (
                    format!("Paste your *{name}* key."),
                    format!("It stays on this computer, in {}. It never goes to lovecode.", place()),
                    Some("Paste it here"),
                    vec![f("enter", "Try it", Key::Enter), f("ctrl+o", "Get a key", Key::Page), back],
                ),
            },
            Step::Browser if c.page.1 => (
                "Say *yes* in your browser.".into(),
                format!("{name} is open there, and I wait here. No browser on this computer? Type the code it shows you."),
                Some("The code, if there is one"),
                vec![f("ctrl+o", "Open it again", Key::Page), back],
            ),
            Step::Browser => (
                "Say *yes* in your browser.".into(),
                "I copied a link for you. Open it on any computer, say yes there, and type the code it shows you.".into(),
                Some("The code"),
                vec![f("enter", "That’s it", Key::Enter), f("ctrl+o", "Copy it again", Key::Page), back],
            ),
            Step::Try => {
                let sub = match &c.got {
                    Some((at, Ok(all))) if self.t - at > 0.8 => format!("{} are there.", count(all.len())),
                    Some((_, Ok(_))) => if c.p.how == How::Local { "It is awake.".into() } else { "It knows the key.".into() },
                    _ => format!("Asking {name}."),
                };
                ("Let me *try* it.".into(), sub, None, vec![f("esc", "Stop", Key::Esc)])
            }
            Step::Here => {
                let have = self.config.have.get(c.p.id);
                let rest = match have.map(|h| &h.key) {
                    Some(Rest::Keychain) => "The key is in your Keychain.",
                    Some(Rest::File(_)) => "The key is in a file only you can read.",
                    Some(Rest::Shell(_)) => "The key stays in your shell.",
                    _ if c.p.how == How::Local => "Nothing leaves this computer.",
                    _ => "It asked for no key.",
                };
                let who = have.map_or("", |h| h.name.as_str());
                let sub = format!("{who} from {} does the thinking. {rest}", if c.p.how == How::Own { "your own address" } else { name });
                ("Hello. I am *here.*".into(), sub, None, vec![f("enter", "Start", Key::Enter), f("m", "Another model", Key::Char('m')), f("a", "Add one more provider", Key::Char('a'))])
            }
            Step::Wrong => (
                "That key *doesn’t* open it.".into(),
                format!("{name} doesn’t know this key. It may be deleted, or a piece is missing. I kept nothing."),
                None,
                vec![f("enter", "Paste it again", Key::Enter), f("ctrl+o", "Get a new one", Key::Page), back],
            ),
            Step::Empty => (
                "It opens, but it is *empty.*".into(),
                format!("The key is right, and the account at {name} has no credit left. Add some there, and I will try again."),
                None,
                vec![f("enter", "Try again", Key::Enter), f("ctrl+o", "Add credit", Key::Page), f("esc", "Someone else", Key::Esc)],
            ),
            Step::Asleep => (format!("{name} is *asleep.*"), "Start its server, and I will see it by myself. Nothing to press here.".into(), None, vec![f("ctrl+o", "Get it", Key::Page), back]),
            Step::Own if !c.url.is_empty() => (
                "Does it want a *key?*".into(),
                c.url.clone(),
                Some("Paste it, or leave it empty"),
                vec![f("enter", if self.input.is_empty() { "No key, try it" } else { "Try it" }, Key::Enter), f("tab", if c.anthropic { "Speaks like Anthropic" } else { "Speaks like OpenAI" }, Key::Tab), back],
            ),
            Step::Own => (
                "Where does it *live?*".into(),
                "The address of a gateway or a server that speaks like OpenAI or Anthropic.".into(),
                Some("https://models.yourcompany.com/v1"),
                vec![f("enter", "Next", Key::Enter), back],
            ),
            Step::Gone => {
                let tail = self.config.have.get(c.p.id).map_or("", |h| h.tail.as_str());
                let what = match self.config.have.get(c.p.id).map(|h| &h.key) {
                    Some(Rest::Keychain) => format!("The key ending in {tail} leaves your Keychain."),
                    Some(Rest::File(_)) => format!("The key ending in {tail} leaves this computer."),
                    Some(Rest::Shell(v)) => format!("I stop using it. Your shell keeps {v}."),
                    _ => "It leaves this list.".into(),
                };
                let rest = if self.config.have.len() > 1 { "The others stay." } else { "After that there is no model left here." };
                (format!("Let {name} *go?*"), format!("{what} {rest}"), None, vec![f("enter", "Let it go", Key::Enter), f("esc", "Keep it", Key::Esc)])
            }
            Step::First | Step::List | Step::Local | Step::Card => (String::new(), String::new(), None, vec![]),
        }
    }

    /* ---------- drawing ---------- */

    pub(super) fn draw_connect(&mut self) {
        let (c, x, rows, tall, slim) = (self.theme, self.pad(), self.scr.rows, self.tall(), self.slim());
        let (step, age) = (self.con.step, self.t - self.con.at);
        let top = ((rows as f32 * if tall { 0.2 } else { 0.1 }).round() as i32).max(1);
        let here = step == Step::Here;
        let near = if here { smooth(0.3, 2.2, age) } else if self.alone() { 0.3 } else { 0.5 };
        self.code(rows, near, move |u, _| {
            if slim {
                0.5
            } else if here {
                smooth(0.3, 0.8, u)
            } else {
                smooth(0.62, 0.95, u)
            }
        });
        if matches!(step, Step::List | Step::Local | Step::Card) {
            return self.draw_rows();
        }
        let hero = self.em().0;
        if step == Step::First {
            return self.draw_first(top, hero);
        }
        let (big, sub, hint, foot) = self.words_of();
        let words = self.fit(&big, hero, self.scr.cols - x * 2, top + 9);
        let t = if words.small() && tall { top + 7 } else { top };
        let (since, speed) = if here { (0.9, 3.2) } else { (0.1, 7.0) };
        self.show(&words, x, t, self.con.at + since, speed, 1.0);
        let mut y = t + words.rows() + i32::from(tall);
        if !here || age > 2.1 || self.still {
            for l in wrap(&sub, (self.scr.cols - x * 2).min(62)) {
                self.scr.put(x, y, &l, c.soft);
                y += 1;
            }
        }
        if step == Step::Browser && !self.con.page.1 {
            for l in wrap(&self.con.page.0.clone(), self.scr.cols - x * 2) {
                self.scr.put(x, y, &l, c.hot);
                y += 1;
            }
        }
        self.caret = (x + 4, y);
        if let Some(hint) = hint {
            let plain = step == Step::Browser || (step == Step::Own && self.con.url.is_empty());
            let secret = self.secret().filter(|_| !plain);
            self.line_in(y + 1, hint, secret);
        }
        let typed = self.typed();
        if let Some(p) = providers::whose(&typed).filter(|p| step == Step::Key && p.id != self.con.p.id) {
            self.scr.put(x, y + 3, &format!("This one is from {}. I will connect that instead.", p.name), c.hot);
        }
        self.foot(&foot);
    }

    /// The key in your line, as far as it may be seen.
    fn secret(&self) -> Option<String> {
        (!self.input.is_empty()).then(|| hide(&self.typed(), if self.slim() { 14 } else { 36 }))
    }

    fn draw_first(&mut self, top: i32, hero: i32) {
        let (c, x, tall) = (self.theme, self.pad(), self.tall());
        let all = self.firsts();
        let words = self.fit("It’s only *you* here.", hero, self.scr.cols - x * 2, top + all.len() as i32 + 8);
        let t = if words.small() && tall { top + 5 } else { top };
        self.show(&words, x, t, self.born + 0.4, 5.0, 1.0);
        let mut y = t + words.rows() + i32::from(tall);
        self.scr.put(x, y, "Bring a model, and we can start.", c.soft);
        y += 2;
        self.con.i = self.con.i.min(all.len() - 1);
        for (i, r) in all.iter().enumerate() {
            let on = self.con.i == i;
            let at = y + i as i32;
            self.scr.write(x, at, r.name, if on { c.ink } else { c.soft }, on);
            if on {
                self.lamp = Some((x as f32 + wide(r.name) as f32 / 2.0, at as f32, 14.0));
            }
            self.scr.put(x + 16, at, if self.slim() { r.short } else { &r.note }, if r.warm { c.hot } else { c.soft });
            self.scr.hit(0, at, self.scr.cols, 1, Click::Row(i));
        }
        let hint = if self.slim() { "Or paste any key here" } else { "Or paste any key here. I will know whose it is." };
        let secret = self.secret();
        self.line_in(y + all.len() as i32 + 1, hint, secret);
        let foot = if self.input.is_empty() {
            vec![f("↑ ↓", "Move", Key::Down), f("enter", all[self.con.i].act, Key::Enter), ("ctrl+c", "Leave".into(), None)]
        } else {
            vec![f("enter", "Try it", Key::Enter), f("esc", "Clear", Key::Esc)]
        };
        self.foot(&foot);
    }

    /// One list for all of them: the lit ones are connected.
    fn draw_rows(&mut self) {
        let (c, x, tall, side) = (self.theme, self.pad(), self.tall(), !self.slim());
        let (step, all) = (self.con.step, self.rows());
        let (first, bottom) = (if tall { 5 } else { 2 }, self.scr.rows - if tall { 6 } else { 5 });
        if !all.is_empty() {
            self.con.i = self.con.i.min(all.len() - 1);
            let most = (bottom - first - if side { i32::from(!tall) } else { 11 }).clamp(1, if side { 19 } else { 9 });
            let n = (all.len() as i32).min(most);
            let it = &all[self.con.i];
            let from = (self.con.i as i32 - (n as f32 * 0.6) as i32).clamp(0, all.len() as i32 - n);
            let w = all.iter().map(|r| wide(&r.name)).max().unwrap_or(0).min(if side { self.scr.cols * 2 / 5 } else { self.scr.cols - x * 2 - 3 }) + 3;
            let y0 = if side { first } else { bottom - n - 1 };
            for j in 0..n {
                let (i, y) = ((from + j) as usize, y0 + j);
                let (name, on) = (super::cut(&all[i].name, w - 3), i == self.con.i);
                self.scr.write(x, y, &name, if on { c.ink } else { c.soft }, on);
                if let Some(p) = all[i].p {
                    if self.config.have.contains_key(p.id) {
                        self.scr.put(x + w - 1, y, "●", c.good);
                    } else if p.found().is_some() || self.near_models(p.id).is_some() {
                        self.scr.put(x + w - 1, y, "○", c.hot);
                    }
                }
                if on {
                    self.lamp = Some((x as f32 + wide(&name) as f32 / 2.0, y as f32, w as f32));
                }
                self.scr.hit(0, y, x + w + 2, 1, Click::Row(i));
            }
            let rest = all.len() as i32 - from - n;
            if rest > 0 {
                self.scr.put(x, y0 + n, &format!("{rest} more"), c.faint);
            }
            let xr = if side { x + w + if self.wide() { 9 } else { 4 } } else { x };
            let room = self.scr.cols - xr - x;
            let words = self.measure(&it.big, self.em().2, room);
            let yr = if side { y0 } else { (y0 - words.rows() - 7).max(1) };
            self.show(&words, xr, yr, -9.0, 1e3, 1.0);
            let mut y = yr + words.rows() + i32::from(tall);
            for l in wrap(&it.text, room.min(52)) {
                self.scr.put(xr, y, &l, c.soft);
                y += 1;
            }
            if let Some(p) = it.p {
                let (state, tone) = if let Some(h) = self.config.have.get(p.id) {
                    let usual = if self.config.usual.provider == p.id { ", and your usual one" } else { "" };
                    let more = if h.tail.is_empty() { format!("{}.", count(h.models)) } else { format!("Key ends in {}.", h.tail) };
                    (format!("Connected{usual}. {more}"), c.good)
                } else if p.found().is_some() {
                    ("I found a key in your shell.".to_owned(), c.hot)
                } else if let Some(m) = self.near_models(p.id) {
                    (format!("It is running now, with {}.", count(m.len())), c.hot)
                } else {
                    (format!("{}.", p.act()), c.ink)
                };
                for l in wrap(&state, room) {
                    y += 1;
                    self.scr.put(xr, y, &l, tone);
                }
            }
        } else if step == Step::Local {
            self.scr.put(x, first, if self.input.is_empty() { "It has no models yet. Get one with: ollama pull qwen3-coder" } else { "None is called that." }, c.soft);
        }
        if step == Step::Card && side
            && let Some(h) = self.config.have.get(self.con.p.id) {
                let key = if h.tail.is_empty() { String::new() } else { format!(" Key ends in {}.", h.tail) };
                self.scr.put(x, if tall { 2 } else { 0 }, &format!("{}, connected on {}.{key}", self.con.p.name, h.since), c.soft);
            }
        let owner = providers::whose(&self.typed()).filter(|_| step == Step::List);
        if step != Step::Card {
            let secret = owner.and_then(|_| self.secret());
            let hint = if step == Step::Local { "Find a model" } else { "Find one, or paste any key" };
            self.line_in(self.scr.rows - if tall { 5 } else { 4 }, hint, secret);
        }
        let foot = if let Some(p) = owner {
            vec![f("enter", format!("Try it with {}", p.name), Key::Enter), f("esc", "Clear", Key::Esc)]
        } else {
            let does = match (step, all.get(self.con.i).and_then(|r| r.p)) {
                (Step::Local, _) => "Use it",
                (Step::Card, _) => "Do it",
                (_, Some(p)) if self.config.have.contains_key(p.id) => "Open",
                (_, Some(p)) if p.how == How::Browser => "Sign in",
                _ => "Connect",
            };
            vec![f("↑ ↓", "Move", Key::Down), f("enter", does, Key::Enter), f("esc", "Back", Key::Esc)]
        };
        self.foot(&foot);
    }

    /* ---------- the light ---------- */

    /// No model, no second light. It kindles while the key comes in, flickers
    /// while it is tried, and then it is there. Gives the bloom, how quickly
    /// the light moves, and its mood.
    pub(super) fn glow(&mut self, me: &mut Lamp, ag: &mut Lamp, w: f32, b: f32) -> (f32, f32, f32) {
        let (c, age, k) = (&self.con, self.t - self.con.at, self.input.len() as f32);
        let (cols, rows, small, on) = (self.scr.cols as f32, self.scr.rows as f32, w.max(0.6), !self.alone());
        let (mut bloom, mut speed, mut mood) = (0.0, 3.0, 0.0);
        *ag = Lamp { x: cols * 0.8, y: rows * 0.3, a: if on { 0.42 + b * 0.12 } else { 0.0 }, r: 22.0 * small };
        (me.a, me.r) = (0.75, 24.0 * small);
        if let Some((x, y, n)) = self.lamp.filter(|_| self.input.is_empty() && matches!(c.step, Step::First | Step::List | Step::Local | Step::Card)) {
            *me = Lamp { x, y: y + 0.5, a: 0.95, r: 10.0 + n * 0.55 };
        }
        if k > 0.0 {
            me.a = 0.8;
            ag.a = ag.a.max((k * 0.008).min(0.34));
            ag.x = cols * 0.62;
            ag.r *= 0.7;
        }
        match c.step {
            Step::Key if c.found.is_some() => ag.a = ag.a.max(0.22 + b * 0.1),
            Step::Browser => {
                *me = Lamp { x: cols * 0.62, y: lerp(rows * 0.6, rows * 0.04, smooth(0.0, 1.8, age)), a: 0.9 + b * 0.1, r: 26.0 * small };
                speed = 2.0;
            }
            Step::Try => {
                let flick = if self.still { 1.0 } else { 0.5 + 0.5 * (self.t * 23.0).sin() * (self.t * 7.3).sin() };
                let g = smooth(0.0, 2.7, age);
                *ag = Lamp { x: cols * 0.66, y: rows * 0.42, a: (0.12 + 0.62 * g) * (0.35 + 0.65 * flick), r: (12.0 + 9.0 * g) * small };
                (me.x, me.y) = (cols * 0.34, rows * 0.5);
                speed = 22.0;
            }
            Step::Here => {
                let g = smooth(0.0, 1.6, age);
                *ag = Lamp { x: cols * lerp(0.62, 0.74, g), y: rows * lerp(0.42, 0.34, g), a: 0.75 + 0.35 * (-age * 1.2).exp() + b * 0.14, r: (18.0 + 22.0 * g) * small };
                *me = Lamp { x: cols * 0.16, y: rows * 0.74, a: 0.72, r: 26.0 * small };
                bloom = 0.95 * (-(age - 0.9).powi(2) * 0.9).exp() + 0.3 * g;
                speed = 4.0;
            }
            Step::Wrong => {
                *ag = Lamp { x: cols * 0.66, y: rows * 0.4, a: lerp(0.95, 0.34, smooth(0.0, 2.4, age)), r: 24.0 * small };
                (mood, speed) = (1.0, 7.0);
            }
            Step::Empty => *ag = Lamp { x: cols * 0.7, y: rows * 0.36, a: 0.2 + b * 0.05, r: 13.0 * small },
            Step::Asleep => *ag = Lamp { x: cols * 0.74, y: rows * 0.4, a: 0.14 + 0.1 * (self.t * 1.1).sin(), r: 15.0 * small },
            Step::Local => ag.a = ag.a.max(0.3 + b * 0.08),
            Step::Gone => *ag = Lamp { x: cols * 0.74, y: rows * 0.4, a: 0.5 + b * 0.1, r: 17.0 * small },
            _ => {}
        }
        (bloom, speed, mood)
    }

    /* ---------- what moves on by itself ---------- */

    pub(super) fn go_on(&mut self) {
        match self.con.step {
            // A server that was asleep is looked for until it wakes.
            Step::Asleep if self.t - self.con.looked > 1.5 => {
                self.con.looked = self.t;
                self.reach.near(self.con.p);
            }
            Step::Try => {
                let age = self.t - self.con.at;
                let ready = self.con.got.as_ref().is_some_and(|(at, r)| age > 0.95 && (self.still || r.is_err() || self.t - at > 1.7));
                if ready {
                    match self.con.got.take().map(|g| g.1) {
                        Some(Ok(all)) => self.arrive(all),
                        Some(Err(Fault::Wrong)) => self.step_to(Step::Wrong),
                        Some(Err(Fault::Empty)) => self.step_to(Step::Empty),
                        Some(Err(Fault::Quiet(why))) => {
                            let back = self.con.back;
                            self.step_to(back);
                            self.say(why);
                        }
                        None => {}
                    }
                }
            }
            _ => {}
        }
    }

    /// Someone answered. They are remembered, and think from here on.
    fn arrive(&mut self, all: Vec<Model>) {
        let c = &self.con;
        let Some(m) = c.model.clone().or_else(|| providers::best(&all).cloned()) else {
            let back = self.con.back;
            self.step_to(back);
            return self.say("None of its models can use tools, and work on code needs that.");
        };
        let choice = Choice { provider: c.p.id.to_owned(), model: m.id, name: m.name };
        let shell = c.found.as_ref().filter(|f| f.1 == c.key).map(|f| f.0);
        match config::connected(c.p, &c.key, shell, &c.url, c.anthropic, all.len(), &choice) {
            Ok(new) => self.config = new,
            Err(e) => {
                let back = self.con.back;
                self.step_to(back);
                return self.say(format!("I couldn’t save it: {e:#}"));
            }
        }
        self.con.key.clear();
        self.models.retain(|m| m.provider != self.con.p.id);
        self.models.extend(all);
        self.choice = None;
        self.set_mind();
        self.pulses.clear();
        self.con.ring = Some(0.0);
        self.step_to(Step::Here);
    }

    /* ---------- answers from outside ---------- */

    pub(super) fn near(&mut self, id: &'static str, models: Option<Vec<Model>>) {
        match models {
            Some(m) => self.near.insert(id, m),
            None => self.near.remove(id),
        };
        let awake = self.near.contains_key(id);
        if self.view == View::Connect && self.con.step == Step::Asleep && self.con.p.id == id && awake {
            self.con.i = 0;
            self.step_to(Step::Local);
        }
    }

    pub(super) fn tried(&mut self, n: u32, got: Result<Vec<Model>, Fault>) {
        if self.view == View::Connect && self.con.step == Step::Try && n == self.con.n {
            self.con.got = Some((self.t, got));
        }
    }

    pub(super) fn key_came(&mut self, n: u32, got: Option<Result<String, Fault>>) {
        if self.view != View::Connect || self.con.step != Step::Browser || n != self.con.n {
            return;
        }
        match got {
            Some(Ok(key)) => self.attempt(key, self.con.p),
            Some(Err(Fault::Quiet(why))) => self.say(why),
            Some(Err(_)) => self.say("That code doesn’t fit, or it is too old. Open the page again with ctrl+o."),
            None => {
                self.leave_step();
                self.say("You said no in the browser, so nothing was connected.");
            }
        }
    }

    /* ---------- keys ---------- */

    /// Tries a key; whose it is shows in how it begins.
    fn attempt(&mut self, key: String, p: &'static Provider) {
        let p = providers::whose(&key).filter(|_| p.how != How::Own).unwrap_or(p);
        self.con.back = match self.con.step {
            Step::Browser if p.how == How::Browser => if self.alone() { Step::First } else { Step::List },
            Step::Try | Step::Empty | Step::Wrong => self.con.back,
            s => s,
        };
        if p.how != How::Own {
            self.con.url.clear();
            self.con.anthropic = false;
        }
        let base = if self.con.url.is_empty() { p.base() } else { self.con.url.clone() };
        self.con.p = p;
        self.con.n += 1;
        self.con.got = None;
        self.reach.attempt(self.con.n, p, key.clone(), base, self.con.anthropic || p.id == "anthropic");
        self.con.key = key;
        self.step_to(Step::Try);
    }

    /// The first step towards a provider.
    fn start(&mut self, p: &'static Provider) {
        let c = &mut self.con;
        (c.p, c.found, c.model, c.got) = (p, p.found(), None, None);
        c.url.clear();
        c.anthropic = false;
        if self.config.have.contains_key(p.id) {
            self.con.i = 0;
            return self.step_to(Step::Card);
        }
        match p.how {
            How::Browser if self.con.found.is_none() => self.sign_in(),
            How::Local => {
                self.con.i = 0;
                self.step_to(if self.near.contains_key(p.id) { Step::Local } else { Step::Asleep });
            }
            How::Own => self.step_to(Step::Own),
            _ => self.step_to(Step::Key),
        }
    }

    fn sign_in(&mut self) {
        self.step_to(Step::Browser);
        if let Some(w) = self.con.waits.take() {
            w.abort();
        }
        self.con.n += 1;
        let pass = Pass::new();
        let (page, opened, waits) = self.reach.sign_in(self.con.n, &pass);
        if !opened {
            crate::clip::copy(&page);
        }
        (self.con.page, self.con.waits, self.con.pass) = ((page, opened), waits, Some(pass));
    }

    fn leave_step(&mut self) {
        let p = self.con.p;
        self.con.i = PROVIDERS.iter().position(|q| q.id == p.id).unwrap_or(0);
        match self.con.step {
            Step::List if self.alone() => self.connect_first(),
            Step::List => self.open(),
            Step::Gone => {
                self.con.i = 0;
                self.step_to(Step::Card);
            }
            _ if self.alone() && self.con.back == Step::First => self.connect_first(),
            _ => self.step_to(Step::List),
        }
    }

    pub(super) fn connect_row(&mut self, i: usize) {
        if self.con.i == i {
            self.press_connect(Key::Enter);
        } else {
            self.con.i = i;
        }
    }

    pub(super) fn press_connect(&mut self, k: Key) {
        let step = self.con.step;
        if k == Key::Paste {
            return if self.con.takes_text() { self.reach.paste() };
        }
        if k == Key::Page {
            return self.open_page();
        }
        match step {
            Step::First | Step::List | Step::Local | Step::Card => return self.press_rows(k),
            Step::Here => {
                match k {
                    Key::Enter => self.start_work(),
                    Key::Char('m') => {
                        self.open();
                        self.offer(super::Kind::Model);
                    }
                    Key::Char('a') => self.connect_all(),
                    _ => {}
                }
                return;
            }
            _ => {}
        }
        match k {
            Key::Esc if !self.input.is_empty() => self.write_in(""),
            Key::Esc if step == Step::Own && !self.con.url.is_empty() => {
                self.con.url.clear();
                self.step_to(Step::Own);
            }
            Key::Esc if step == Step::Try => {
                self.con.n += 1;
                self.leave_step();
            }
            Key::Esc => self.leave_step(),
            Key::Tab if step == Step::Own => self.con.anthropic = !self.con.anthropic,
            Key::Enter => self.enter(step),
            k if self.con.takes_text() => self.type_in(k),
            _ => {}
        }
    }

    fn enter(&mut self, step: Step) {
        let typed = self.typed().trim().to_owned();
        match step {
            Step::Wrong if self.con.p.how == How::Own => self.step_to(Step::Own),
            Step::Wrong => {
                self.con.found = None;
                self.step_to(Step::Key);
            }
            Step::Empty => {
                let key = self.con.key.clone();
                self.attempt(key, self.con.p);
            }
            Step::Gone => self.let_go(),
            Step::Browser if !typed.is_empty() => {
                if let Some(pass) = self.con.pass.clone() {
                    self.reach.code(self.con.n, &pass, typed);
                    self.write_in("");
                    self.say("Asking OpenRouter for your key.");
                }
            }
            Step::Own if self.con.url.is_empty() => match url::Url::parse(&typed).ok().filter(|u| matches!(u.scheme(), "http" | "https") && u.host().is_some()) {
                Some(_) => {
                    // Its last part is added by whoever asks.
                    let u = ["/chat/completions", "/messages", "/models"].iter().fold(typed.trim_end_matches('/'), |u, end| u.strip_suffix(end).unwrap_or(u)).to_owned();
                    self.con.url = u;
                    self.step_to(Step::Own);
                }
                None => self.say("It starts with https:// or http://"),
            },
            Step::Own => self.attempt(typed, self.con.p),
            Step::Key if typed.is_empty() => match self.con.found.clone() {
                Some((_, key)) => self.attempt(key, self.con.p),
                None => self.say("Paste the key first."),
            },
            Step::Key => self.attempt(typed, self.con.p),
            _ => {}
        }
    }

    fn press_rows(&mut self, k: Key) {
        let step = self.con.step;
        let n = if step == Step::First { self.firsts().len() } else { self.rows().len() };
        match k {
            Key::Down if n > 0 => self.con.i = (self.con.i + 1) % n,
            Key::Up if n > 0 => self.con.i = (self.con.i + n - 1) % n,
            Key::Esc if !self.input.is_empty() => self.write_in(""),
            Key::Esc if step == Step::First => {}
            Key::Esc => self.leave_step(),
            Key::Enter => self.take_row(step),
            _ if step == Step::Card => {}
            k => {
                self.type_in(k);
                self.con.i = 0;
            }
        }
    }

    fn take_row(&mut self, step: Step) {
        let typed = self.typed().trim().to_owned();
        if matches!(step, Step::First | Step::List) && !typed.is_empty() {
            if let Some(p) = providers::whose(&typed) {
                self.con.found = None;
                self.con.model = None;
                return self.attempt(typed, p);
            }
            if step == Step::First {
                return self.say("I don’t know whose key this is. Pick the provider first.");
            }
        }
        if step == Step::First {
            self.con.back = Step::First;
            return match self.firsts().get(self.con.i).and_then(|r| r.p) {
                Some(p) => self.start(p),
                None => self.connect_all(),
            };
        }
        let Some(r) = self.rows().into_iter().nth(self.con.i) else { return };
        if step == Step::List {
            self.con.back = Step::List;
            return if let Some(p) = r.p { self.start(p) };
        }
        if let Some(m) = r.model {
            if !m.tools {
                return self.say("This one can’t use tools. Pick another for work on code.");
            }
            self.con.model = Some(m);
            return self.attempt(String::new(), self.con.p);
        }
        let p = self.con.p;
        match r.go {
            "model" => {
                self.open();
                self.offer_from(p.id);
            }
            "usual" => {
                let new = Config::change(|c| {
                    if let Some(h) = c.have.get(p.id) {
                        c.usual = Choice { provider: p.id.to_owned(), model: h.model.clone(), name: h.name.clone() };
                    }
                });
                if let Ok(c) = new {
                    self.config = c;
                    self.choice = None;
                    self.set_mind();
                    self.say(format!("{} is your usual one now.", p.name));
                }
            }
            "key" => {
                self.con.found = None;
                self.con.model = None;
                match p.how {
                    How::Browser => self.sign_in(),
                    How::Own => self.step_to(Step::Own),
                    _ => self.step_to(Step::Key),
                }
            }
            "gone" => self.step_to(Step::Gone),
            _ => {}
        }
    }

    fn let_go(&mut self) {
        let p = self.con.p;
        keys::drop(p.id);
        let new = Config::change(|c| {
            c.have.remove(p.id);
            if c.usual.provider == p.id {
                c.usual = c.have.iter().next().map(|(k, h)| Choice { provider: k.clone(), model: h.model.clone(), name: h.name.clone() }).unwrap_or_default();
            }
        });
        match new {
            Ok(c) => self.config = c,
            Err(e) => return self.say(format!("I couldn’t save that: {e:#}")),
        }
        self.models.retain(|m| m.provider != p.id);
        self.set_mind();
        if self.alone() { self.connect_first() } else { self.connect_all() }
        self.say(format!("{} is gone.", p.name));
    }

    /// Where a key is made, or the page to say yes on, once more.
    fn open_page(&mut self) {
        let p = self.con.p;
        match self.con.step {
            Step::Browser if self.con.page.1 => {
                self.sign_in();
                self.say(format!("Opened {} in your browser.", p.name));
            }
            Step::Browser => {
                crate::clip::copy(&self.con.page.0);
                self.say("Copied the link.");
            }
            Step::Key | Step::Wrong | Step::Empty | Step::Asleep if !p.keys.is_empty() => {
                let page = if p.id == "openrouter" && self.con.step == Step::Empty { "https://openrouter.ai/settings/credits" } else { p.keys };
                if providers::open_page(page) {
                    self.say(format!("Opened {} in your browser.", p.site()));
                } else {
                    crate::clip::copy(page);
                    self.say(format!("I copied the link: {page}"));
                }
            }
            _ => {}
        }
    }

    /// The first task can begin.
    fn start_work(&mut self) {
        self.open();
        let words = std::mem::take(&mut self.con.after);
        if !words.is_empty() {
            self.write_in(&words);
        }
    }
}

//! The window: rows that were said and done, one row for what happens now,
//! and the line you write in.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::Result;
use crossterm::event::{Event, KeyCode, KeyEvent, KeyEventKind, KeyModifiers};
use tokio::runtime::Handle;

use crate::clip;
use crate::config::{Config, Effort};
use crate::connect::{Place, Prompt, Trying};
use crate::input::Input;
use crate::providers::Account;
use crate::pick::{Item, Kind, Pick};
use crate::providers::{Model, Pass};
use crate::scout::Scout;
use crate::session::{self, Session};
use crate::term::Term;
use crate::text::{self, BLUE, BOLD, CODE, DIM, END, GREEN, HEART, Markdown, RED, WARM};
use crate::told::{ANYTHING, ASKS, Change, FOLDER, Job, Look, Reply, Shown, Told, Wire};

const REVIEW: &str = "Look over the changes in this folder that aren't committed yet: `git status`, `git diff HEAD`, and the new files. Look for real faults: wrong behaviour, missed cases, security, broken callers, missing tests. Read the code around each change before you judge it. Don't change any file. Answer with what you found, the worst first, each with its file and line and what goes wrong; when there is nothing, say so.";
const INIT: &str = "Write AGENTS.md in this folder's root: the notes a coding agent reads before every task here. Look at the project first. Say what it is, how it is laid out, the exact commands to build, run, test and lint it, and the conventions its code follows that aren't obvious. Only what you saw, under 80 lines. If there is an AGENTS.md already, improve it and keep what the person wrote.";

/// Rows of a question that are shown at once.
const SHOWN: usize = 24;
/// Rows of a change that stand in the chat; /diff shows the rest.
const CHANGED: usize = 14;
/// Rows of a thought, and of a command's output, while they come.
const THOUGHT: usize = 4;
const OUTPUT: usize = 4;
/// Bars of the pulse while it works, and of a whole turn.
const BARS: usize = 12;
/// Of what comes live, this much is kept.
const KEPT: usize = 4_000;
/// The sign that something moves, and how fast it does.
const SPIN: [&str; 8] = ["♥", "♥", "♡", "♥", "♥", "♡", "♡", "♡"];
const TURN: u128 = 120;

/// What happens right now.
enum Now {
    /// The model was asked and is silent.
    Asked,
    Thinking,
    /// A call is being written, or a thing is being done: its verb, and what
    /// it is about.
    Doing(String, String),
    /// It has to wait: why, what the provider says, and until when.
    Held(String, String, Instant),
}

/// A question the agent waits on.
struct Ask {
    question: String,
    shown: Vec<String>,
    always: Option<String>,
    at: usize,
    since: Instant,
}

pub struct App {
    pub term: Term,
    /// Rows that are finished and not printed yet.
    done: Vec<String>,
    /// The last printed row was an empty one.
    gap: bool,
    pub input: Input,
    /// What was written before, and where the arrows are in it.
    past: Vec<String>,
    back: usize,
    draft: String,
    shown: Vec<Shown>,
    /// The line of the answer that is still being written.
    line: String,
    markdown: Markdown,
    /// The answer has begun: its dot is there.
    begun: bool,
    looks: Vec<Look>,
    /// Those looks are back.
    seen: bool,
    /// What happens now, and since when.
    now: Option<(Now, Instant)>,
    /// The thought that comes, and the last one that is whole.
    thought: String,
    thoughts: String,
    /// What the running command has printed last.
    output: String,
    /// How much of the model's room the chat takes, in percent.
    context: usize,
    /// How many letters came in each moment of this turn.
    came: Vec<u32>,
    /// Nothing was sent yet.
    fresh: bool,
    pub working: Option<Instant>,
    ask: Option<Ask>,
    pub pick: Option<Pick>,
    pub prompt: Option<Prompt>,
    /// Why the last try in a list or a prompt didn't do.
    pub fault: Option<String>,
    pub config: Config,
    pub effort: Effort,
    pub models: Vec<Model>,
    pub files: Arc<Vec<String>>,
    branch: String,
    mode: u8,
    pub root: PathBuf,
    pub wire: Arc<Wire>,
    pub runtime: Handle,
    pub scout: Scout,
    /// The try that counts: an answer to an earlier one is late.
    pub n: u32,
    pub waits: Option<tokio::task::AbortHandle>,
    pub pass: Pass,
    pub trying: Trying,
    /// The last whole answer, for /copy.
    last: String,
    /// The first screen stands, since then: nobody thinks yet.
    pub welcome: Option<Instant>,
    /// It will soon look again whether the plan has a model.
    pub looks_again: bool,
    /// love was only opened to sign in.
    pub only_login: bool,
    /// Asked to go on with the last chat: done once they are signed in.
    pub goes_on: bool,
    /// The lovecode plan, as last heard.
    pub account: Option<Account>,
    /// How much was used when it was last said that it runs out.
    pub warned: u8,
    /// /usage waits for the plan.
    pub asks_usage: bool,
    leaving: Option<Instant>,
    /// A word on what was just pressed, where the settings stand.
    hint: Option<(Instant, &'static str)>,
    pub over: bool,
}

impl App {
    pub fn new(term: Term, root: PathBuf, wire: Arc<Wire>, runtime: Handle, config: Config) -> Self {
        App {
            term,
            done: vec![],
            gap: true,
            input: Input::default(),
            past: vec![],
            back: 0,
            draft: String::new(),
            shown: vec![],
            line: String::new(),
            markdown: Markdown::default(),
            begun: false,
            looks: vec![],
            seen: false,
            now: None,
            thought: String::new(),
            thoughts: String::new(),
            output: String::new(),
            context: 0,
            came: Vec::new(),
            fresh: true,
            working: None,
            ask: None,
            pick: None,
            prompt: None,
            fault: None,
            effort: config.effort,
            config,
            models: vec![],
            files: Arc::default(),
            branch: String::new(),
            mode: FOLDER,
            scout: Scout::new(root.clone()),
            root,
            wire,
            runtime,
            n: 0,
            waits: None,
            pass: Pass::new(),
            trying: Trying::default(),
            last: String::new(),
            welcome: None,
            looks_again: false,
            only_login: false,
            goes_on: false,
            account: None,
            warned: 0,
            asks_usage: false,
            leaving: None,
            hint: None,
            over: false,
        }
    }

    /* ---------- rows ---------- */

    fn room(&self) -> usize {
        self.term.cols.saturating_sub(3).min(110)
    }

    pub fn row(&mut self, s: String) {
        self.gap = s.is_empty();
        self.done.push(s);
    }

    /// An empty row, and never two.
    pub fn space(&mut self) {
        if !self.gap {
            self.row(String::new());
        }
    }

    /// Quiet words of love itself.
    pub fn say(&mut self, s: &str) {
        self.flush();
        for r in text::wrap(&text::plain(s), self.room(), DIM) {
            self.row(format!("  {r}"));
        }
    }

    pub fn wrong(&mut self, s: &str) {
        self.flush();
        for r in text::wrap(&text::plain(s), self.room(), RED) {
            self.row(format!("  {r}"));
        }
    }

    /// The answer, row by row as its lines are finished.
    fn write(&mut self, d: &str) {
        self.thought_out();
        self.looked();
        self.now = None;
        if self.line.is_empty() && !self.begun {
            self.last.clear();
            self.line.push_str(text::plain(d).trim_start());
        } else {
            self.line.push_str(&text::plain(d));
        }
        self.last.push_str(d);
        while let Some(i) = self.line.find('\n') {
            let rest = self.line.split_off(i + 1);
            let line = std::mem::replace(&mut self.line, rest);
            self.answer(line.trim_end());
        }
    }

    fn answer(&mut self, line: &str) {
        if !self.begun && line.is_empty() {
            return;
        }
        if !self.begun {
            self.space();
        }
        if line.is_empty() && !self.markdown.in_code() {
            let rows = self.markdown.end(self.room());
            self.told_rows(rows);
            return self.space();
        }
        let rows = self.markdown.line(line, self.room());
        self.told_rows(rows);
    }

    fn told_rows(&mut self, rows: Vec<String>) {
        for r in rows {
            let lead = if self.begun { "  " } else { "● " };
            self.row(format!("{lead}{r}"));
            self.begun = true;
        }
    }

    /// Whatever is half said or half shown becomes rows.
    fn flush(&mut self) {
        self.thought_out();
        self.looked();
        self.said();
    }

    /// The answer so far is all there is of it.
    fn said(&mut self) {
        let line = std::mem::take(&mut self.line);
        if !line.trim().is_empty() {
            self.answer(line.trim_end());
        }
        let rows = self.markdown.end(self.room());
        self.told_rows(rows);
        (self.begun, self.markdown) = (false, Markdown::default());
    }

    /// The thought is over. A long one leaves a row.
    fn thought_out(&mut self) {
        if self.thought.trim().is_empty() {
            return;
        }
        self.thoughts = std::mem::take(&mut self.thought);
        let took = match &self.now {
            Some((Now::Thinking, since)) => since.elapsed(),
            _ => Duration::ZERO,
        };
        if took >= Duration::from_secs(3) {
            self.looked();
            self.said();
            self.space();
            let from = format!("Thought for {}", clock(took));
            // Its first words say what it was about.
            let about = self.thoughts.split(['.', '\n', ':']).map(str::trim).find(|s| !s.is_empty()).unwrap_or("");
            let about = text::cut(about, self.room().saturating_sub(from.len() + 12));
            self.row(format!("  {DIM}{from} · {about} · ctrl+o{END}"));
        }
    }

    /// One thing that was done, and what it was about. The dot tells how it
    /// went.
    fn step(&mut self, ok: Option<bool>, verb: &str, about: &str) {
        self.space();
        self.row(did(ok, verb, about));
    }

    /// What came of it, under it.
    fn under(&mut self, s: String) {
        self.row(format!("  {DIM}⎿{END}  {s}"));
    }

    /// Everything that was looked at in a row is one row.
    fn looked(&mut self) {
        if !self.looks.is_empty() {
            let looks = std::mem::take(&mut self.looks);
            self.space();
            self.row(quiet(looks_of(&looks, true, self.room())));
        }
    }

    fn change(&mut self, c: &Change) {
        self.flush();
        let path = text::cut(&c.path, self.room().saturating_sub(12));
        self.step(Some(true), if c.new { "Write" } else { "Update" }, &path);
        let lines = |n: usize| format!("{BOLD}{n}{END} line{}", if n == 1 { "" } else { "s" });
        self.under(match (c.added, c.gone) {
            (a, 0) if c.new => format!("Wrote {}", lines(a)),
            (a, 0) => format!("Added {}", lines(a)),
            (0, g) => format!("Removed {}", lines(g)),
            (a, g) => format!("Added {}, removed {}", lines(a), lines(g)),
        });
        let (rows, left) = text::changes(&c.diff, self.room().saturating_sub(5), if c.new { CHANGED / 2 } else { CHANGED });
        for r in rows {
            self.row(format!("     {r}"));
        }
        if left > 0 {
            self.row(format!("     {DIM}… +{left} lines (/diff to see all){END}"));
        }
    }

    /* ---------- the window ---------- */

    pub fn draw(&mut self) -> Result<()> {
        let room = self.room();
        // The chat's end, which still moves.
        let mut flow: Vec<String> = Vec::new();
        let mut markdown = self.markdown.clone();
        let mut rows = if self.line.trim().is_empty() { vec![] } else { markdown.line(self.line.trim_end(), room) };
        rows.extend(markdown.end(room));
        if !rows.is_empty() && !self.begun && !self.gap {
            flow.push(String::new());
        }
        for (i, r) in rows.into_iter().enumerate() {
            flow.push(format!("{}{r}", if i == 0 && !self.begun { "● " } else { "  " }));
        }
        // More may be looked at yet, so its row isn't finished.
        if self.seen && !self.looks.is_empty() {
            if !self.gap || !flow.is_empty() {
                flow.push(String::new());
            }
            flow.push(quiet(looks_of(&self.looks, true, room)));
        }
        // The line needs air above it, also when the chat fills the window.
        let mut passing = Vec::new();
        if let Some(since) = self.working.filter(|_| self.ask.is_none()) {
            if !flow.is_empty() || !self.gap {
                passing.push(String::new());
            }
            passing.extend(self.moving(since, room));
        }
        let (bottom, at) = self.bottom(room);
        self.term.paint(&mut self.done, &flow, &passing, &[String::new()], bottom, at)?;
        Ok(())
    }

    /// So many letters came just now.
    fn beat(&mut self, letters: usize) {
        if let Some(since) = self.working {
            // An hour of moments is enough.
            let now = ((since.elapsed().as_millis() / TURN) as usize).min(30_000);
            if self.came.len() <= now {
                self.came.resize(now + 1, 0);
            }
            self.came[now] = self.came[now].saturating_add(letters as u32);
        }
    }

    /// The last moments. It ends now, so silence shows at once.
    fn pulse(&self, since: Instant) -> String {
        let now = (since.elapsed().as_millis() / TURN) as usize;
        let last: Vec<u32> = (0..BARS).map(|i| (now + i + 1).checked_sub(BARS).and_then(|at| self.came.get(at)).copied().unwrap_or(0)).collect();
        text::pulse(&last)
    }

    /// What happens right now, and right under it the last of what comes of
    /// it: a thought, a command and its words.
    fn moving(&self, since: Instant, room: usize) -> Vec<String> {
        let from = self.now.as_ref().map_or(since, |n| n.1);
        let small = self.term.rows < 16;
        let quiet = |s: &str| format!("  {DIM}│ {s}{END}");
        let mut under: Vec<String> = Vec::new();
        let verb: String = match &self.now {
            Some((Now::Asked, _)) => format!("Waiting for {}", text::cut(&self.thinker(), room.saturating_sub(34))),
            Some((Now::Thinking, _)) => {
                let said = text::wrap(&self.thought.split_whitespace().collect::<Vec<_>>().join(" "), room.saturating_sub(4), "");
                under = said[said.len().saturating_sub(THOUGHT)..].iter().map(|r| quiet(&text::printed(r))).collect();
                "Thinking".into()
            }
            Some((Now::Doing(verb, what), _)) if matches!(verb.as_str(), "Running" | "Preparing") => {
                if !what.is_empty() {
                    under.push(format!("  {DIM}│{END} $ {}", text::cut(what, room.saturating_sub(6))));
                }
                let said = text::printed(&self.output);
                let said: Vec<&str> = said.lines().filter(|l| !l.trim().is_empty()).collect();
                under.extend(said[said.len().saturating_sub(OUTPUT)..].iter().map(|l| quiet(&text::cut(l, room.saturating_sub(4)))));
                verb.clone()
            }
            Some((Now::Doing(verb, what), _)) => if what.is_empty() { verb.clone() } else { format!("{verb} {}", text::printed(what)) },
            Some((Now::Held(why, said, until), _)) => {
                let left = until.saturating_duration_since(Instant::now()).as_secs() + 1;
                let mut rows = vec![format!("{} {WARM}{}{END}  {DIM}going on in {left}s{END}", spin(since), text::cut(why, room.saturating_sub(24)))];
                rows.extend(text::wrap(said, room.saturating_sub(4), "").into_iter().take(3).map(|r| quiet(&text::printed(&r))));
                return rows;
            }
            None if !self.looks.is_empty() && !self.seen => {
                let (verb, rest) = looks_of(&self.looks, false, room.saturating_sub(24));
                format!("{verb} {}", text::printed(&rest))
            }
            None if self.begun || !self.line.trim().is_empty() => "Answering".into(),
            None => "Working".into(),
        };
        let step = (since.elapsed().as_millis() / TURN) as usize;
        let beat = if room > 50 { format!("  {HEART}{}{END}", self.pulse(since)) } else { String::new() };
        let mut rows = vec![format!("{} {BOLD}{}{beat}  {DIM}{}{END}", spin(since), text::glow(&verb, step), clock(from.elapsed()))];
        if !small {
            rows.extend(under);
        }
        rows
    }

    /// The name of who thinks.
    fn thinker(&self) -> String {
        self.config.first().map_or_else(|| "the model".into(), |c| text::plain(&c.name))
    }

    /// What stands under the chat: the question or the list that is open,
    /// then the line you write in, which keeps its place.
    fn bottom(&self, room: usize) -> (Vec<String>, (usize, usize)) {
        let mut rows = Vec::new();
        let own = self.pick.as_ref().filter(|p| !p.kind.inline());
        let mut help = None;
        let title = |t: &str| {
            // Where you are, from the outside in: only the last is bright.
            let (way, last) = t.rsplit_once(" › ").map_or((String::new(), t), |(w, l)| (format!("{DIM}{w} ›{END} "), l));
            format!("  {way}{BOLD}{last}{END}")
        };
        if let Some(a) = &self.ask {
            rows.push(format!("{CODE}{}{END}", "─".repeat(self.term.cols)));
            let rail = |l: String| format!("  {l}");
            rows.extend(text::wrap(&a.question, room, BOLD).into_iter().map(rail));
            let most = SHOWN.min(self.term.rows.saturating_sub(12)).max(3);
            for l in a.shown.iter().take(most) {
                rows.extend(text::diff(&text::cut(l, room.saturating_sub(2))).into_iter().map(rail));
            }
            if a.shown.len() > most {
                rows.push(rail(format!("{DIM}… {} more lines{END}", a.shown.len() - most)));
            }
            rows.push(String::new());
            let mut all = vec!["Yes".to_owned()];
            all.extend(a.always.iter().map(|w| text::cut(&format!("Yes, and don't ask again for {w}"), room.saturating_sub(5))));
            all.push("No".into());
            let chosen = self.input.text.is_empty();
            for (i, o) in all.iter().enumerate() {
                rows.push(if chosen && i == a.at { format!("  {CODE}❯ {}. {o}{END}", i + 1) } else { format!("    {}. {o}", i + 1) });
            }
            help = Some(if chosen { "enter to choose · esc to interrupt · or write what to do instead" } else { "enter says no, and this instead" }.to_owned());
        } else if let Some(p) = &self.prompt {
            rows.push(title(&p.title));
            rows.extend(text::wrap(&p.label, room, "").into_iter().map(|r| format!("  {r}")));
            if let Some(page) = &p.page {
                // Whole, and from edge to edge, so it can be opened and copied.
                rows.extend(crate::term::whole(page, self.term.cols));
            }
            help = Some(p.help.to_owned());
        } else if !self.trying.what.is_empty() {
            rows.push(title(&self.trying.title));
            rows.push(format!("  {} {}", spin(self.trying.since), self.trying.what));
            help = Some("esc goes back".into());
        } else if let Some(p) = &self.pick {
            if own.is_some() {
                if p.kind != Kind::Welcome {
                    rows.push(title(&p.title));
                }
                help = Some(p.help(self.effort));
            }
            rows.extend(p.rows(room, self.term.rows.saturating_sub(9)));
        }
        if let Some(f) = self.fault.as_ref().filter(|_| self.prompt.is_some() || own.is_some()) {
            rows.extend(text::wrap(f, room, RED).into_iter().map(|r| format!("  {r}")));
        }
        if self.ask.is_none() {
            rows.extend(self.shown.iter().map(|s| format!("  {DIM}{}{END}", s.name)));
        }

        // The first screen is a whole one, from the top.
        if let Some(since) = self.welcome {
            let choosing = self.pick.as_ref().is_some_and(|p| p.kind == Kind::Welcome) && self.prompt.is_none() && self.trying.what.is_empty();
            let more = if choosing { 2 } else { 5 };
            let mut all = self.greeting(since.elapsed().as_millis(), room, self.term.rows.saturating_sub(rows.len() + more + 1));
            let above = all.len();
            all.append(&mut rows);
            if choosing {
                let at = above + self.pick.as_ref().map_or(0, |p| p.at * 3);
                all.push(format!("  {DIM}{}{END}", text::cut(&help.unwrap_or_default(), room)));
                all.resize(all.len().max(self.term.rows - 1), String::new());
                return (all, (at.min(self.term.rows.saturating_sub(2)), 2));
            }
            rows = all;
        }

        let rule = format!("{DIM}{}{END}", "─".repeat(self.term.cols));
        rows.push(rule.clone());
        let (input, secret) = match (&self.prompt, own) {
            (Some(p), _) => (&p.input, p.secret),
            (None, Some(p)) => (&p.search, false),
            _ => (&self.input, false),
        };
        let (lines, at) = input.rows(room, secret);
        // A long message shows the part around the cursor.
        let most = (self.term.rows / 3).clamp(1, 12);
        let from = (at.0 + 1).saturating_sub(most);
        let cursor = (rows.len() + at.0 - from, at.1 + 2);
        for (i, r) in lines.iter().enumerate().skip(from).take(most) {
            rows.push(if i == 0 && self.hinting() { format!("{HEART}❯{END} {DIM}What shall we build?{END}") } else if i == 0 { format!("{HEART}❯{END} {r}") } else { format!("  {r}") });
        }
        rows.push(rule);
        rows.push(String::new());
        rows.push(match help {
            Some(h) if self.leaving.is_none() => format!("  {DIM}{}{END}", text::cut(&h, room)),
            _ => self.status(),
        });
        if self.welcome.is_some() {
            rows.resize(rows.len().max(self.term.rows - 1), String::new());
        }
        (rows, cursor)
    }

    /// The head of the first screen, in so many rows as there are.
    fn greeting(&self, age: u128, room: usize, most: usize) -> Vec<String> {
        let name = format!("{BOLD}Welcome to {END}{}", text::glow("lovecode", 0));
        let what = "A coding agent that stays until the work is done.";
        if most < 10 {
            return if most < 3 { vec![] } else { vec![String::new(), format!("  {name}"), String::new()] };
        }
        let mut rows = vec![String::new()];
        let beside = [name.clone(), String::new(), what.to_owned(), String::new(), format!("{DIM}v{} · {}{END}", env!("CARGO_PKG_VERSION"), text::cut(&self.place(), room.saturating_sub(42)))];
        let wide = room >= 74;
        for (i, r) in text::heart(age).into_iter().enumerate() {
            let said = beside.get(i.wrapping_sub(1)).filter(|s| wide && !s.is_empty());
            let gap = " ".repeat(26usize.saturating_sub(crate::term::width(&r)));
            rows.push(said.map_or_else(|| format!("  {r}"), |s| format!("  {r}{gap}{s}")));
        }
        rows.push(String::new());
        if !wide {
            rows.push(format!("  {name}"));
        }
        rows.push(String::new());
        rows
    }

    /// The folder, as you would write it.
    fn place(&self) -> String {
        let home = crate::config::home();
        text::plain(&self.root.strip_prefix(&home).map_or_else(|_| self.root.display().to_string(), |p| format!("~/{}", p.display())))
    }

    /// A chat that hasn't begun, and a line with nothing in it.
    fn hinting(&self) -> bool {
        self.fresh && self.input.text.is_empty() && self.working.is_none() && self.pick.is_none() && self.prompt.is_none() && self.trying.what.is_empty()
    }

    /// How freely it works on the left; who thinks on the right.
    fn status(&self) -> String {
        let room = self.term.cols.saturating_sub(3);
        if self.leaving.is_some_and(|l| l.elapsed() < Duration::from_secs(2)) {
            return format!("  {DIM}ctrl+c again leaves{END}");
        }
        if let Some((_, h)) = self.hint {
            return format!("  {WARM}{}{END}", text::cut(h, room));
        }
        let (mode, colour) = match self.mode {
            ASKS => ("⏸ asks before every change", BLUE),
            ANYTHING => ("⏵⏵ does anything without asking", RED),
            _ => ("⏵⏵ free in this folder", WARM),
        };
        let mode = text::cut(mode, room);
        let mut left = room - crate::term::width(&mode);
        let mut said = format!("  {colour}{mode}{END}");
        // What doesn't fit is left out, the least first.
        let who = self.config.first().map_or_else(|| "no model yet, /connect".to_owned(), |c| text::plain(&format!("{} · {}", c.name, self.effort.name())));
        // The plan counts only while its models think.
        let used = self.account.as_ref().filter(|_| self.config.first().is_some_and(|c| c.provider == crate::providers::CLOUD));
        let warm = used.is_some_and(|a| a.used() >= 80);
        let used = used.map(|a| if a.limited { format!(" · {} {}% used", text::plain(&a.plan_name), a.used()) } else { format!(" · {}", text::plain(&a.plan_name)) }).unwrap_or_default();
        let full = if self.context > 0 { format!(" · {}% context", self.context.min(100)) } else { String::new() };
        let mut add = |s: &str, keep: usize| {
            let w = crate::term::width(s);
            let fits = w + keep <= left;
            if fits {
                left -= w;
            }
            fits
        };
        if self.working.is_some() && add(" · esc to interrupt", 0) {
            said.push_str(&format!("{DIM} · esc to interrupt{END}"));
        }
        let right = if !used.is_empty() && add(&format!("{who}{used}{full}"), 2) {
            format!("{DIM}{who}{END}{}{used}{END}{}{full}{END}", if warm { WARM } else { DIM }, if self.context >= 80 { WARM } else { DIM })
        } else if add(&format!("{who}{full}"), 2) {
            format!("{DIM}{who}{END}{}{full}{END}", if self.context >= 80 { WARM } else { DIM })
        } else if add(&who, 2) {
            format!("{DIM}{who}{END}")
        } else {
            return said;
        };
        if add(" (shift+tab to cycle)", 2) {
            said = said.replacen(END, &format!("{END}{DIM} (shift+tab to cycle){END}"), 1);
        }
        format!("{said}{}{right}", " ".repeat(left))
    }

    /// How long nothing has to be drawn when nothing happens.
    pub fn rest(&self) -> Option<Duration> {
        if self.leaving.is_some() || self.hint.is_some() {
            return Some(if self.working.is_some() { Duration::from_millis(TURN as u64) } else { Duration::from_secs(3) });
        }
        // The heart is written, beats a few times, and rests; it beats on
        // while the browser is waited for.
        if let Some(age) = self.welcome.map(|w| w.elapsed().as_millis()) {
            if age < text::WRITTEN {
                return Some(Duration::from_millis(30));
            }
            if age < text::WRITTEN + 3 * text::BEAT || self.waits.is_some() {
                return Some(Duration::from_millis(60));
            }
        }
        // Until the sign turns again.
        let since = if self.trying.what.is_empty() { self.working.filter(|_| self.ask.is_none())? } else { self.trying.since };
        Some(Duration::from_millis((TURN - since.elapsed().as_millis() % TURN) as u64 + 1))
    }

    pub fn tick(&mut self) {
        if self.leaving.is_some_and(|l| l.elapsed() >= Duration::from_secs(2)) {
            self.leaving = None;
        }
        if self.hint.is_some_and(|h| h.0.elapsed() >= Duration::from_secs(3)) {
            self.hint = None;
        }
    }

    /// Says it without a row of the chat, which may be in mid-sentence.
    fn hint(&mut self, s: &'static str) {
        self.hint = Some((Instant::now(), s));
    }

    /* ---------- what is told ---------- */

    pub fn told(&mut self, t: Told) {
        match t {
            Told::Term(e) => self.event(e),
            Told::Text(d) => {
                self.beat(d.chars().count());
                self.write(&d);
            }
            Told::Asked => {
                self.thought_out();
                self.said();
                self.now = Some((Now::Asked, Instant::now()));
            }
            Told::Thought(d) => {
                if !matches!(self.now, Some((Now::Thinking, _))) {
                    self.said();
                    self.thought.clear();
                    self.now = Some((Now::Thinking, Instant::now()));
                }
                self.beat(d.chars().count());
                self.thought.push_str(&text::plain(&d));
            }
            Told::Calling { verb, what, lines } => {
                self.beat(24);
                self.thought_out();
                self.said();
                if verb == "Writing" || verb == "Editing" {
                    self.looked();
                }
                // The clock goes on while the same thing is written.
                let from = match self.now.take() {
                    Some((Now::Doing(v, _), from)) if v == verb => from,
                    _ => Instant::now(),
                };
                self.output.clear();
                let what = text::cut(&what, self.room().saturating_sub(40));
                self.now = Some((Now::Doing(verb.into(), format!("{what}{}", if lines > 1 { format!("  {GREEN}+{lines}{END}") } else { String::new() })), from));
            }
            Told::Context(n) => self.context = n,
            Told::Looking(looks) => {
                self.thought_out();
                self.said();
                (self.now, self.seen) = (None, false);
                for l in looks {
                    if !self.looks.contains(&l) {
                        self.looks.push(l);
                    }
                }
            }
            Told::Looked => self.seen = true,
            Told::Edited(c) => {
                self.change(&c);
                self.now = None;
                self.scout.forget();
            }
            Told::Running(command) => {
                self.flush();
                self.working.get_or_insert_with(Instant::now);
                self.output.clear();
                self.now = Some((Now::Doing("Running".into(), text::cut(&command, self.room().saturating_sub(6))), Instant::now()));
            }
            Told::Output(d) => {
                self.beat(d.len());
                self.output.push_str(&d);
                if self.output.len() > 2 * KEPT {
                    let from = crate::agent::files::floor_char_boundary(&self.output, self.output.len() - KEPT);
                    self.output.drain(..from);
                }
            }
            Told::Ran { command, ok, note, end, took } => {
                self.flush();
                self.now = None;
                self.output.clear();
                let note = text::cut(&note, 60);
                let note = match (ok, note.is_empty()) {
                    (_, true) if ok => String::new(),
                    (true, _) => note,
                    (false, true) => format!("{RED}Failed{END}"),
                    (false, _) => format!("{RED}{note}{END}"),
                };
                let time = if took >= Duration::from_millis(500) { format!("{DIM}{}{}{END}", if note.is_empty() { "" } else { " · " }, text::took(took)) } else { String::new() };
                let command = text::cut(&command, self.room().saturating_sub(6));
                self.step(Some(ok), "Bash", &command);
                let said = format!("{note}{time}");
                self.under(if said.is_empty() { format!("{DIM}Done{END}") } else { said });
                for l in end {
                    self.row(format!("     {DIM}{}{END}", text::cut(&l, self.room().saturating_sub(5))));
                }
            }
            Told::Used { what, ok, end, took } => {
                self.flush();
                self.now = None;
                let (server, tool) = what.split_once(" · ").unwrap_or(("", &what));
                self.step(Some(ok), server, &text::cut(tool, self.room().saturating_sub(server.len() + 4)));
                let time = if took >= Duration::from_millis(500) { format!(" · {}", text::took(took)) } else { String::new() };
                self.under(if ok { format!("{DIM}Done{time}{END}") } else { format!("{RED}Failed{END}{DIM}{time} · {}{END}", text::cut(&end, self.room().saturating_sub(24))) });
            }
            Told::Ask { question, shown, always } => {
                self.flush();
                self.now = None;
                self.ask = Some(Ask { question, shown, always, at: 0, since: Instant::now() });
            }
            Told::Waiting { why, said, wait } => {
                self.flush();
                self.now = Some((Now::Held(why, text::plain(&said), Instant::now() + wait), Instant::now()));
            }
            Told::Fault { what, help, whole } => {
                self.flush();
                self.space();
                self.wrong(&what);
                if whole.is_empty() {
                    // Said just now by lovecode itself.
                    self.warned = 100;
                }
                self.say(if whole.is_empty() { help } else { format!("{help}\n{}", text::cut(&whole, 600)) }.as_str());
                self.rest_now();
                self.used();
            }
            Told::Done { files } => {
                self.flush();
                if let Some(since) = self.working {
                    let mut said = format!("Worked for {}", clock(since.elapsed()));
                    if self.room() > 60 && self.came.len() > BARS {
                        said.push_str(&format!("  {END}{HEART}{}{END}{DIM} ", text::pulse_of(&self.came, BARS)));
                    }
                    self.came.clear();
                    if !files.is_empty() {
                        let (added, gone) = files.iter().fold((0, 0), |(a, g), c| (a + c.added, g + c.gone));
                        said.push_str(&format!(" · {} file{} {}{DIM}", files.len(), if files.len() == 1 { "" } else { "s" }, counts(added, gone)));
                    }
                    // On a narrow window the time of day is what can go.
                    let done = format!(" · done {}", crate::now());
                    if crate::term::width(&said) + crate::term::width(&done) + 4 <= self.term.cols {
                        said.push_str(&done);
                    }
                    if !files.is_empty() && self.room() > 80 {
                        said.push_str(" · /diff /undo /commit");
                    }
                    self.space();
                    self.row(format!("{HEART}♥{END} {DIM}{said}{END}"));
                }
                self.rest_now();
                self.used();
            }
            Told::Stopped => {
                self.flush();
                self.under(format!("{RED}Interrupted{END}{DIM} · what should it do instead?{END}"));
                self.space();
                self.rest_now();
            }
            Told::Say(s) => {
                self.space();
                self.say(&s);
            }
            Told::Print(s) => self.print(&s),
            Told::Files(f) => {
                self.scout.files(f.clone());
                self.files = f;
            }
            Told::Branch(b) => self.branch = b,
            Told::Picture(p) => self.shown.push(p),
            Told::Pasted(t) => self.paste(&t),
            Told::Models(id, all) => {
                if !all.is_empty() {
                    self.models.retain(|m| m.provider != id);
                    self.models.extend(all);
                }
                if let Some(p) = self.pick.as_mut().filter(|p| p.kind == Kind::Model) {
                    p.waits = p.waits.saturating_sub(1);
                    self.fill_models();
                }
            }
            Told::LookAgain => self.looked_again(),
            Told::Account(r) => {
                self.accounted(r);
                if self.pick.as_ref().is_some_and(|p| p.kind == Kind::Model) {
                    self.fill_models();
                }
            }
            Told::Cloud(tasks) => {
                if let Some(p) = self.pick.as_mut().filter(|p| p.kind == Kind::Chat) {
                    p.cloud(tasks);
                }
            }
            Told::Tried(n, r) if n == self.n => self.tried(r),
            Told::Key(n, k) if n == self.n => self.came_back(k),
            Told::Signed(n, r) if n == self.n => self.signed(r),
            Told::Connected(n, key) if n == self.n => {
                if let Some(p) = self.trying.provider {
                    self.attempt(p, key, String::new(), false, None, Place::Ways(p));
                }
            }
            Told::Connected(..) | Told::Tried(..) | Told::Key(..) | Told::Signed(..) => {}
        }
    }

    fn rest_now(&mut self) {
        (self.working, self.now, self.ask) = (None, None, None);
    }

    /// Long text, as it is. Of very long text the middle is left out.
    fn print(&mut self, s: &str) {
        const ENDS: usize = 150;
        self.flush();
        self.space();
        let s = text::plain(s);
        let rows = if s.starts_with("--- ") { text::diff(&s) } else { s.lines().map(str::to_owned).collect() };
        let n = rows.len();
        for (i, r) in rows.into_iter().enumerate() {
            if n > 2 * ENDS && (ENDS..n - ENDS).contains(&i) {
                if i == ENDS {
                    self.row(format!("  {DIM}… {} lines left out …{END}", n - 2 * ENDS));
                }
                continue;
            }
            self.row(format!("  {r}"));
        }
        self.space();
    }

    /* ---------- keys ---------- */

    fn event(&mut self, e: Event) {
        match e {
            Event::Key(k) if k.kind != KeyEventKind::Release => self.key(k),
            Event::Paste(t) => self.paste(&t),
            Event::Resize(c, r) => self.term.size(c, r),
            _ => {}
        }
    }

    /// The line that keys go to.
    fn typing(&mut self) -> &mut Input {
        match (&mut self.prompt, &mut self.pick) {
            (Some(p), _) => &mut p.input,
            (None, Some(p)) if !p.kind.inline() => &mut p.search,
            _ => &mut self.input,
        }
    }

    fn paste(&mut self, t: &str) {
        if self.prompt.is_none()
            && let Some(files) = clip::dropped(t)
        {
            for f in files {
                match clip::read(&f) {
                    Some(Told::Picture(p)) => self.shown.push(p),
                    Some(Told::Say(s)) => self.say(&s),
                    _ => {
                        let name = f.strip_prefix(&self.root).unwrap_or(&f).to_string_lossy().into_owned();
                        self.input.put(&format!("{name} "));
                    }
                }
            }
            return;
        }
        let t = text::plain(t);
        let one = self.prompt.is_some();
        if !self.trying.what.is_empty() {
            return;
        }
        // Before signing in only lovecode's own key opens the door.
        if !one && self.welcome.is_some() && !self.config.signed_in() {
            if crate::cloud::is_key(t.trim()) {
                self.sign_in(t.trim().to_owned());
            } else {
                self.fault = Some("Sign in to lovecode first. After that, /connect takes a key of your own.".into());
            }
            return;
        }
        // A key on the first screen says whose it is.
        if !one && self.pick.as_ref().is_some_and(|p| p.kind == Kind::Welcome) {
            match crate::providers::whose(t.trim()) {
                Some(who) => self.attempt(who, t.trim().to_owned(), String::new(), false, None, Place::Chat),
                None => self.fault = Some("I don't know whose key that is. Choose 2 and pick the provider.".into()),
            }
            return;
        }
        self.typing().put(if one { t.trim() } else { &t });
        self.typed();
    }

    /// Something was written or taken away.
    fn typed(&mut self) {
        self.fault = None;
        if self.prompt.is_some() {
            return;
        }
        if let Some(p) = self.pick.as_mut().filter(|p| !p.kind.inline()) {
            p.at = 0;
            return;
        }
        self.pick = None;
        let before = &self.input.text[..self.input.at];
        let word = before.rsplit(char::is_whitespace).next().unwrap_or("");
        if self.input.text.starts_with('/') && !before.contains(char::is_whitespace) {
            self.pick = Some(Pick::commands(&before[1..])).filter(Pick::any);
        } else if let Some(name) = word.strip_prefix('@') {
            self.pick = Some(Pick::files(&self.files, name)).filter(Pick::any);
        }
        self.wire.write();
        self.scout.write(&self.input.text);
    }

    fn key(&mut self, k: KeyEvent) {
        let ctrl = k.modifiers.contains(KeyModifiers::CONTROL);
        let alt = k.modifiers.contains(KeyModifiers::ALT);
        let shift = k.modifiers.contains(KeyModifiers::SHIFT);
        if ctrl && k.code == KeyCode::Char('c') {
            return self.leave();
        }
        self.leaving = None;
        // While something is tried there is only the way back.
        if !self.trying.what.is_empty() && self.ask.is_none() {
            if k.code == KeyCode::Esc {
                self.escape();
            }
            return;
        }
        if self.ask.is_some() && self.asked(k.code, ctrl || alt || shift) {
            return;
        }
        if self.prompt.is_none() && self.pick.as_ref().is_some_and(|p| p.kind == Kind::Welcome) {
            match k.code {
                KeyCode::Up | KeyCode::Down => self.arrow(k.code == KeyCode::Down),
                KeyCode::Char('k' | 'j') if !ctrl && !alt => self.arrow(k.code == KeyCode::Char('j')),
                KeyCode::Enter => self.choose(false),
                KeyCode::Esc if self.config.signed_in() => self.greeted(),
                KeyCode::Char(c @ '1'..='3') if !ctrl && !alt => {
                    let n = c as usize - '1' as usize;
                    if let Some(p) = self.pick.as_mut().filter(|p| n < p.all.len()) {
                        p.at = n;
                        self.choose(false);
                    }
                }
                _ => {}
            }
            return;
        }
        let before = self.typing().text.clone();
        match k.code {
            KeyCode::Enter if (alt || shift) && self.prompt.is_none() => self.typing().put("\n"),
            KeyCode::Char('j') if ctrl && self.prompt.is_none() => self.typing().put("\n"),
            KeyCode::Enter => return self.enter(),
            KeyCode::Esc => return self.escape(),
            KeyCode::BackTab => return self.next_mode(),
            KeyCode::Tab if shift => return self.next_mode(),
            KeyCode::Tab if self.pick.as_ref().is_some_and(|p| p.kind.inline()) => return self.choose(true),
            KeyCode::Up | KeyCode::Down => return self.arrow(k.code == KeyCode::Down),
            KeyCode::Left | KeyCode::Right if self.pick.as_ref().is_some_and(|p| p.kind == Kind::Model) => {
                let i = Effort::ALL.iter().position(|e| *e == self.effort).unwrap_or(1);
                self.effort = Effort::ALL[if k.code == KeyCode::Right { (i + 1).min(2) } else { i.saturating_sub(1) }];
                return;
            }
            KeyCode::Left if ctrl || alt => self.typing().word_left(),
            KeyCode::Right if ctrl || alt => self.typing().word_right(),
            KeyCode::Char('b') if alt => self.typing().word_left(),
            KeyCode::Char('f') if alt => self.typing().word_right(),
            KeyCode::Left => self.typing().left(),
            KeyCode::Right => self.typing().right(),
            KeyCode::Home => self.typing().home(),
            KeyCode::End => self.typing().end(),
            KeyCode::Char('a') if ctrl => self.typing().home(),
            KeyCode::Char('e') if ctrl => self.typing().end(),
            KeyCode::Backspace if ctrl || alt => self.typing().back_word(),
            KeyCode::Backspace if before.is_empty() => {
                self.shown.pop();
            }
            KeyCode::Backspace => self.typing().back(),
            KeyCode::Delete => self.typing().delete(),
            KeyCode::Char('d') if ctrl && before.is_empty() => return self.leave(),
            KeyCode::Char('w') if ctrl => self.typing().back_word(),
            KeyCode::Char('u') if ctrl => self.typing().back_line(),
            KeyCode::Char('k') if ctrl => self.typing().rest_of_line(),
            KeyCode::Char('x') if ctrl => return self.take_out(),
            KeyCode::Char('o') if ctrl => return if self.prompt.is_some() { self.open_page() } else { self.show_thought() },
            KeyCode::Char('y') if ctrl => return self.copy_page(),
            KeyCode::Char('v') if ctrl => {
                let tell = self.wire.tell.clone();
                self.runtime.spawn_blocking(move || tell.send(clip::paste()));
                return;
            }
            KeyCode::Char(c) if !ctrl && !alt => self.typing().put(c.encode_utf8(&mut [0; 4])),
            _ => return,
        }
        if self.typing().text != before {
            self.typed();
        }
    }

    /// Keys while a question stands. False: it is for the line.
    fn asked(&mut self, k: KeyCode, held: bool) -> bool {
        let Some(a) = &mut self.ask else { return false };
        // A key meant for something else a moment ago is no yes.
        let ready = a.since.elapsed() > Duration::from_millis(350);
        let last = if a.always.is_some() { 2 } else { 1 };
        if !self.input.text.is_empty() {
            if k == KeyCode::Enter && !held {
                let rather = self.input.take();
                self.echo(&rather);
                self.answer_with(Reply::No(Some(rather)));
                return true;
            }
            return false;
        }
        // 1, 2 and 3 choose at once.
        let k = match k {
            KeyCode::Char(c @ '1'..='3') if ready && c as usize - '1' as usize <= last => {
                a.at = c as usize - '1' as usize;
                KeyCode::Enter
            }
            k => k,
        };
        match k {
            KeyCode::Up => a.at = a.at.saturating_sub(1),
            KeyCode::Down => a.at = (a.at + 1).min(last),
            KeyCode::Enter if ready && !held => {
                let r = if a.at == last { Reply::No(None) } else if a.at == 0 { Reply::Yes } else { Reply::Always };
                self.answer_with(r);
            }
            KeyCode::Enter => {}
            KeyCode::Esc => {
                self.answer_with(Reply::No(None));
                self.wire.stop(true);
            }
            _ => return false,
        }
        true
    }

    fn answer_with(&mut self, r: Reply) {
        // A yes shows in what comes of it.
        if let Some(a) = self.ask.take().filter(|_| matches!(r, Reply::No(_))) {
            let what = a.shown.first().filter(|s| s.starts_with("$ ")).cloned().unwrap_or(a.question);
            let what = text::cut(&what, self.room().saturating_sub(8));
            self.row(format!("  {DIM}No: {what}{END}"));
        }
        self.wire.answer(r);
    }

    fn arrow(&mut self, down: bool) {
        if let Some(p) = &mut self.pick {
            return p.step(down);
        }
        if self.prompt.is_some() || self.input.vertical(down) {
            return;
        }
        // Further up is what was written before.
        if !down && self.back < self.past.len() {
            if self.back == 0 {
                self.draft = self.input.text.clone();
            }
            self.back += 1;
        } else if down && self.back > 0 {
            self.back -= 1;
        } else {
            return;
        }
        let text = if self.back == 0 { std::mem::take(&mut self.draft) } else { self.past[self.past.len() - self.back].clone() };
        self.input.set(text);
    }

    fn escape(&mut self) {
        if self.go_back() {
        } else if self.working.is_some() {
            self.wire.stop(true);
        } else {
            self.input.take();
            self.shown.clear();
        }
    }

    pub fn stop_waiting(&mut self) {
        self.n += 1;
        if let Some(w) = self.waits.take() {
            w.abort();
        }
    }

    fn leave(&mut self) {
        let empty = self.typing().text.is_empty() && self.working.is_none();
        if self.leaving.is_some() || (empty && self.prompt.is_some()) || (self.welcome.is_some() && self.trying.what.is_empty()) {
            self.over = true;
        } else if !self.trying.what.is_empty() {
            self.escape();
        } else if self.working.is_some() {
            self.wire.stop(true);
        } else {
            self.typing().take();
            self.pick = None;
        }
        self.leaving = Some(Instant::now());
    }

    fn next_mode(&mut self) {
        self.mode = (self.mode + 1) % 3;
        self.wire.mode(self.mode);
    }

    /* ---------- the line ---------- */

    /// Sends what love was opened with.
    pub fn begin(&mut self) {
        self.enter();
    }

    fn enter(&mut self) {
        if self.prompt.is_some() {
            return self.given();
        }
        if self.pick.is_some() {
            return self.choose(false);
        }
        let text = self.input.text.trim().to_owned();
        if text.is_empty() && self.shown.is_empty() {
            return;
        }
        if let Some(rest) = text.strip_prefix('/') {
            let (name, rest) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
            // A path begins with a slash too.
            if Pick::command(name) {
                self.input.take();
                self.remember(&text);
                return self.command(name, rest.trim());
            }
        }
        if let Some(command) = text.strip_prefix('!').map(str::trim).filter(|c| !c.is_empty()) {
            if self.working.is_some() {
                return self.hint("Something is running. esc stops it.");
            }
            self.input.take();
            self.remember(&text);
            self.echo(&text);
            self.working = Some(Instant::now());
            return self.wire.job(Job::Own(command.to_owned()));
        }
        if self.config.first().is_none() {
            self.connect();
            return;
        }
        self.input.take();
        self.remember(&text);
        self.send(&text, &text);
    }

    fn remember(&mut self, text: &str) {
        if self.past.last().is_none_or(|p| p != text) {
            self.past.push(text.to_owned());
        }
        self.back = 0;
    }

    fn echo(&mut self, text: &str) {
        self.fresh = false;
        if self.working.is_none() {
            self.came.clear();
        }
        self.flush();
        self.space();
        for (i, r) in text::wrap(&text::plain(text), self.room(), "").into_iter().enumerate() {
            self.row(format!("{}{} {r}", crate::term::BAR, if i == 0 { "\x1b[38;5;211m❯\x1b[38;5;255m" } else { " " }));
        }
        for s in std::mem::take(&mut self.shown) {
            self.row(format!("  {DIM}{}{END}", s.name));
        }
        self.space();
    }

    /// Sends a message: `shown` is what stands in the window.
    pub fn send(&mut self, shown: &str, text: &str) {
        let pictures = self.shown.clone();
        self.echo(shown);
        // What was found while it was written goes along.
        let text = match self.scout.found(text).filter(|_| shown == text) {
            Some(f) => format!("{text}\n\n{}{f}</note>", crate::agent::context::NOTE),
            None => text.to_owned(),
        };
        if self.working.is_some() {
            self.wire.say(text, pictures);
        } else {
            self.working = Some(Instant::now());
            self.wire.job(Job::Task(text, pictures));
        }
    }

    /// Takes the chosen thing of a list. `tab`: only write it down.
    fn choose(&mut self, tab: bool) {
        let Some(p) = &self.pick else { return };
        let kind = p.kind;
        let Some(item) = p.chosen().cloned() else {
            // A key typed where a name was asked for says whose it is.
            if kind == Kind::Provider {
                let key = p.search.text.trim().to_owned();
                if let Some(who) = crate::providers::whose(&key) {
                    self.attempt(who, key, String::new(), false, None, Place::Providers);
                }
            }
            return;
        };
        match kind {
            Kind::Command => {
                self.pick = None;
                if tab || item.asks {
                    return self.input.set(format!("/{} ", item.name));
                }
                self.input.take();
                self.remember(&format!("/{}", item.name));
                self.command(&item.id, "");
            }
            Kind::File => {
                self.pick = None;
                let from = self.input.text[..self.input.at].rfind('@').unwrap_or(self.input.at);
                self.input.text.replace_range(from..self.input.at, &format!("{} ", item.id));
                self.input.at = from + item.id.len() + 1;
            }
            Kind::Model => self.pick_model(&item.id),
            Kind::Provider => self.pick_provider(&item.id),
            Kind::Way => self.pick_way(&item.id),
            // open.rs asks for it before there is an app.
            Kind::Folder => {}
            Kind::Welcome => match item.id.as_str() {
                "browser" => self.enter_lovecode(),
                "code" => self.login_by(true),
                _ => self.connect(),
            },
            Kind::Chat => {
                self.pick = None;
                if item.id.starts_with("http") {
                    crate::providers::open_page(&item.id);
                    self.space();
                    self.say(&format!("{}: {}", item.name, item.id));
                } else {
                    self.open_chat(&PathBuf::from(&item.id));
                }
            }
        }
    }

    fn take_out(&mut self) {
        let Some(p) = &mut self.pick else { return };
        let Some(item) = p.chosen().cloned() else { return };
        match p.kind {
            // lovecode's own go with the sign-in: /logout.
            Kind::Provider if item.id == crate::providers::CLOUD || !self.config.have.contains_key(&item.id) => {}
            Kind::Provider if p.sure.as_deref() == Some(item.id.as_str()) => self.forget_provider(&item.id),
            Kind::Provider => p.sure = Some(item.id),
            Kind::Chat if !item.id.starts_with("http") => {
                if p.sure.as_deref() == Some(item.id.as_str()) {
                    let _ = std::fs::remove_file(&item.id);
                    p.remove(&item.id);
                } else {
                    p.sure = Some(item.id);
                }
            }
            _ => {}
        }
    }

    /* ---------- commands ---------- */

    pub fn command(&mut self, name: &str, rest: &str) {
        let busy = self.working.is_some();
        if busy && !matches!(name, "model" | "connect" | "usage" | "away" | "help" | "copy" | "exit") {
            return self.hint("I'm in the middle of something. esc stops me.");
        }
        match name {
            "connect" => self.connect(),
            "model" => self.choose_model(),
            "new" => {
                self.wire.job(Job::Fresh);
                self.space();
                self.say("A new chat.");
            }
            "sessions" => self.chats(),
            "diff" => self.wire.job(Job::Diff),
            "mcp" => self.wire.job(Job::Mcp(rest.trim().to_owned())),
            "undo" => self.wire.job(Job::Undo),
            "commit" => self.wire.job(Job::Commit(rest.to_owned())),
            "review" => self.send("/review", REVIEW),
            "init" => self.send("/init", INIT),
            "away" | "back" if !self.config.signed_in() => {
                self.space();
                self.say("The cloud needs your lovecode account: /login.");
            }
            "away" => {
                // At work: it puts that down here and goes on there.
                if busy {
                    self.wire.stop(true);
                }
                self.working.get_or_insert_with(Instant::now);
                self.wire.job(Job::Up(rest.to_owned()));
            }
            "back" => {
                self.working = Some(Instant::now());
                self.wire.job(Job::Back(rest.to_owned()));
            }
            "copy" => {
                let last = self.last.trim().to_owned();
                self.space();
                if last.is_empty() {
                    self.say("There is no answer to copy yet.");
                } else {
                    clip::copy(&last);
                    self.say("Copied the last answer.");
                }
            }
            "usage" if !self.config.signed_in() => {
                self.space();
                self.say("You aren't signed in to lovecode. /login brings your plan's models.");
            }
            "usage" => {
                self.asks_usage = true;
                self.ask_account();
            }
            "login" => self.login(),
            "logout" => match crate::config::signed(None) {
                Ok(c) => {
                    self.config = c;
                    self.account = None;
                    self.models.retain(|m| m.provider != crate::providers::CLOUD);
                    self.think();
                    self.space();
                    self.say("Signed out of lovecode on this computer.");
                    self.sign_in_first(None);
                }
                Err(_) => {
                    self.space();
                    self.say("I couldn't change love's settings file.");
                }
            },
            "help" => {
                self.space();
                for l in crate::HELP.lines() {
                    self.row(format!("  {l}"));
                }
                self.space();
            }
            "exit" => self.over = true,
            _ => {}
        }
    }

    fn chats(&mut self) {
        let old = session::list(&self.root);
        if self.config.signed_in() {
            let (config, tell) = (self.config.clone(), self.wire.tell.clone());
            self.runtime.spawn(async move {
                let c = config.clone();
                let key = tokio::task::spawn_blocking(move || c.cloud_token()).await.ok().flatten();
                if let Some(key) = key {
                    let _ = match crate::cloud::tasks(&config, &key).await {
                        Ok(t) => tell.send(Told::Cloud(t)),
                        Err(e) => tell.send(Told::Say(format!("{e:#}"))),
                    };
                }
            });
        } else if old.is_empty() {
            self.space();
            return self.say("No chats in this folder yet.");
        }
        self.pick = Some(Pick::chats(old));
    }

    pub fn open_chat(&mut self, path: &std::path::Path) {
        let (session, all) = match Session::open(&self.root, path) {
            Ok(s) => s,
            Err(e) => return self.wrong(&format!("{e:#}.")),
        };
        self.space();
        // The end of it, so you know where you were.
        let turns: Vec<usize> = all.iter().enumerate().filter(|(_, m)| session::asked(m).is_some()).map(|(i, _)| i).collect();
        let from = turns.iter().rev().nth(2).copied().unwrap_or(0);
        if from > 0 {
            self.say(&format!("… {} earlier messages", turns.iter().filter(|i| **i < from).count()));
        }
        for m in &all[from..] {
            if let Some(t) = session::asked(m) {
                self.echo(t);
                self.past.push(t.to_owned());
            } else if let Some(t) = m.text_content().filter(|t| m.role == "assistant" && !t.starts_with('[')) {
                self.write(t);
                self.flush();
            }
        }
        self.wire.job(Job::Open(session, all));
    }

    /// The last chat of this folder.
    pub fn go_on(&mut self) {
        match session::list(&self.root).first() {
            Some(o) => self.open_chat(&o.path.clone()),
            None => self.say("No chats in this folder yet, so this is a new one."),
        }
    }

    /// love is for who has a lovecode account: nobody else gets past the first
    /// screen, with a key of their own or without.
    pub fn hello(&mut self) {
        if (self.config.first().is_none() || !self.config.signed_in()) && !self.only_login {
            self.welcome = Some(Instant::now());
            self.looked_again();
            return self.greet();
        }
        self.head();
        if std::mem::take(&mut self.goes_on) {
            self.go_on();
        }
    }

    /// Back to the first screen: they signed out, or lovecode ended it.
    pub fn sign_in_first(&mut self, why: Option<&str>) {
        if self.working.is_some() {
            self.wire.stop(true);
        }
        self.wire.job(Job::Fresh);
        self.welcome = Some(Instant::now());
        self.greet();
        self.fault = why.map(str::to_owned);
    }

    /// The choices of the first screen.
    pub fn greet(&mut self) {
        let item = |id: &str, name: &str, note: String| Item { id: id.into(), name: name.into(), note, asks: false, at: None, group: "" };
        let ways = if self.config.signed_in() {
            // On a plan that has no model yet. That is lovecode's to put
            // right, not theirs: it looks again by itself.
            vec![
                item("browser", "Look again", format!("Signed in as {}.", text::plain(&self.config.cloud_user))),
                item("own", "Use a key of your own meanwhile", "Only if you have one: Claude, GPT, OpenRouter, or Ollama on this computer.".into()),
            ]
        } else {
            vec![
                item("browser", "Sign in with lovecode", "Opens your browser. New here? Make a free account there.".into()),
                item("code", "Sign in from another device", "For a server or SSH: open a link anywhere, paste the code here.".into()),
            ]
        };
        let mut pick = Pick::new(Kind::Welcome, "", ways);
        // Over SSH no browser opens here.
        pick.at = usize::from(!self.config.signed_in() && !crate::providers::has_browser());
        (self.prompt, self.fault, self.pick) = (None, None, Some(pick));
    }

    /// The first screen has done its work.
    pub fn greeted(&mut self) {
        if self.welcome.take().is_some() {
            (self.pick, self.prompt, self.fault) = (None, None, None);
            self.head();
            if std::mem::take(&mut self.goes_on) {
                self.go_on();
            }
        }
    }

    /// The first rows: nothing but what is needed.
    fn head(&mut self) {
        let place = text::cut(&self.place(), self.room().saturating_sub(10));
        let who = self.config.first().map_or_else(|| "no model yet".to_owned(), |c| text::plain(&format!("{} · {}", c.name, self.effort.name())));
        self.space();
        // The heart is the o.
        const MARK: [&str; 3] = ["█   ▄██▄██▄ █   █ █▀▀▀", "█   ▀█████▀ ▀▄ ▄▀ █▀▀ ", "▀▀▀   ▀█▀     ▀   ▀▀▀▀"];
        let beside = [format!("{BOLD}v{}{END}", env!("CARGO_PKG_VERSION")), format!("{DIM}{}{END}", text::cut(&who, self.room().saturating_sub(28))), format!("{DIM}{}{END}", text::cut(&place, self.room().saturating_sub(28)))];
        let wide = self.room() > 56;
        for (mark, said) in MARK.iter().zip(&beside) {
            self.row(format!(" {}{}", text::glow(mark, 0), if wide { format!("    {said}") } else { String::new() }));
        }
        if !wide {
            for said in &beside[1..] {
                self.row(format!(" {said}"));
            }
        }
        self.space();
        if self.room() > 60 {
            self.row(format!("  {DIM}/ for commands · @ for files · ! to run a command yourself{END}"));
        }
        self.space();
    }

    pub fn ask_for(&mut self, prompt: Prompt) {
        (self.pick, self.fault) = (None, None);
        self.prompt = Some(prompt);
    }

    /// The whole last thought, for who wants to know.
    fn show_thought(&mut self) {
        let thought = if self.thought.trim().is_empty() { self.thoughts.clone() } else { self.thought.clone() };
        if thought.trim().is_empty() {
            return self.hint("This model has shown no thoughts yet.");
        }
        self.looked();
        self.said();
        self.space();
        for r in text::wrap(thought.trim(), self.room().saturating_sub(2), DIM) {
            self.row(format!("  {DIM}│{END} {r}"));
        }
        self.space();
    }

    /// Rows that are left when the window closes.
    pub fn close(&mut self) -> Result<()> {
        self.flush();
        (self.pick, self.prompt, self.ask, self.now, self.working) = (None, None, None, None, None);
        self.trying = Trying::default();
        self.draw()?;
        self.term.close()?;
        Ok(())
    }
}

/// Something that is done, with a dot for how it went.
fn did(ok: Option<bool>, verb: &str, about: &str) -> String {
    let colour = match ok {
        Some(true) => GREEN,
        Some(false) => RED,
        None => DIM,
    };
    format!("{colour}●{END} {BOLD}{verb}{END}({about})")
}

/// Looking around, which matters little afterwards.
fn quiet((verb, rest): (&str, String)) -> String {
    format!("  {DIM}{verb} {}{END}", rest.replace(END, &format!("{END}{DIM}")))
}

fn clock(d: Duration) -> String {
    let s = d.as_secs();
    if s < 60 { format!("{s}s") } else { format!("{}m {}s", s / 60, s % 60) }
}

/// The sign that turns while something happens.
fn spin(since: Instant) -> String {
    format!("{HEART}{}{END}", SPIN[(since.elapsed().as_millis() / TURN) as usize % SPIN.len()])
}

fn counts(added: usize, gone: usize) -> String {
    match (added, gone) {
        (a, 0) => format!("{GREEN}+{a}{END}"),
        (0, g) => format!("{RED}−{g}{END}"),
        (a, g) => format!("{GREEN}+{a}{END} {RED}−{g}{END}"),
    }
}

/// What was looked at, as one row: its verb, and the rest.
fn looks_of(looks: &[Look], past: bool, room: usize) -> (&'static str, String) {
    let name = |p: &str| p.rsplit('/').next().unwrap_or(p).to_owned();
    let read: Vec<String> = looks.iter().filter_map(|l| if let Look::Read(p) = l { Some(name(p)) } else { None }).collect();
    let found: Vec<String> = looks.iter().filter_map(|l| if let Look::Search(q) = l { Some(format!("{CODE}{}{END}", text::cut(q, 30))) } else { None }).collect();
    let some = |all: &[String], most: usize| {
        let more = all.len().saturating_sub(most);
        format!("{}{}", all[..all.len().min(most)].join(", "), if more > 0 { format!(" and {more} more") } else { String::new() })
    };
    let most = (room / 22).clamp(1, 4);
    let searched = if past { "Searched" } else { "Searching" };
    match (read.is_empty(), found.is_empty()) {
        (false, true) => (if past { "Read" } else { "Reading" }, some(&read, most)),
        (true, false) => (searched, some(&found, most)),
        (false, false) => (if past { "Read" } else { "Reading" }, format!("{}  {BOLD}{searched}{END} {}", some(&read, most.min(3)), some(&found, most.min(2)))),
        _ => (if past { "Looked through" } else { "Looking through" }, "the folder".into()),
    }
}

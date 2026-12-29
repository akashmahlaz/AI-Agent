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
use crate::connect::{Prompt, Trying, Want};
use crate::input::Input;
use crate::pick::{Kind, Pick};
use crate::providers::{Model, Pass};
use crate::scout::Scout;
use crate::session::{self, Session};
use crate::term::Term;
use crate::text::{self, BLUE, BOLD, CODE, DIM, END, GREEN, RED, WARM};
use crate::told::{ANYTHING, ASKS, Change, FOLDER, Job, Look, Reply, Shown, Told, Wire};

const REVIEW: &str = "Look over the changes in this folder that aren't committed yet: `git status`, `git diff HEAD`, and the new files. Look for real faults: wrong behaviour, missed cases, security, broken callers, missing tests. Read the code around each change before you judge it. Don't change any file. Answer with what you found, the worst first, each with its file and line and what goes wrong; when there is nothing, say so.";
const INIT: &str = "Write AGENTS.md in this folder's root: the notes a coding agent reads before every task here. Look at the project first. Say what it is, how it is laid out, the exact commands to build, run, test and lint it, and the conventions its code follows that aren't obvious. Only what you saw, under 80 lines. If there is an AGENTS.md already, improve it and keep what the person wrote.";

/// Rows of a question that are shown at once.
const SHOWN: usize = 24;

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
    code: bool,
    /// The answer has begun: its dot is there.
    begun: bool,
    looks: Vec<Look>,
    /// Those looks are back.
    seen: bool,
    /// What happens now, and since when.
    now: Option<(String, Instant)>,
    pub working: Option<Instant>,
    ask: Option<Ask>,
    pub pick: Option<Pick>,
    pub prompt: Option<Prompt>,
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
    /// love was only opened to sign in.
    pub only_login: bool,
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
            code: false,
            begun: false,
            looks: vec![],
            seen: false,
            now: None,
            working: None,
            ask: None,
            pick: None,
            prompt: None,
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
            only_login: false,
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
        let (first, mut code) = (!self.begun, self.code);
        if first && line.is_empty() {
            return;
        }
        if first {
            self.space();
        }
        if line.is_empty() && !code {
            return self.space();
        }
        for (i, r) in text::markdown(line, self.room(), &mut code).into_iter().enumerate() {
            let lead = if first && i == 0 { format!("{BLUE}●{END} ") } else { "  ".into() };
            self.row(format!("{lead}{r}"));
            self.begun = true;
        }
        self.code = code;
    }

    /// Whatever is half said or half shown becomes rows.
    fn flush(&mut self) {
        self.looked();
        let line = std::mem::take(&mut self.line);
        if !line.trim().is_empty() {
            self.answer(line.trim_end());
        }
        (self.begun, self.code) = (false, false);
    }

    /// Everything that was looked at in a row is one row.
    fn looked(&mut self) {
        if !self.looks.is_empty() {
            let looks = std::mem::take(&mut self.looks);
            let s = looks_of(&looks, true, self.room());
            self.row(format!("  {s}"));
        }
    }

    fn change(&mut self, c: &Change) {
        self.flush();
        let verb = if c.new { "Wrote" } else { "Edited" };
        let path = text::cut(&c.path, self.room().saturating_sub(24));
        self.row(format!("  {DIM}{verb}{END} {path}  {}", counts(c.added, c.gone)));
    }

    /* ---------- the window ---------- */

    pub fn draw(&mut self) -> Result<()> {
        let room = self.room();
        // The chat's end, which still moves.
        let mut flow: Vec<String> = Vec::new();
        if !self.line.trim().is_empty() {
            if !self.begun && !self.gap {
                flow.push(String::new());
            }
            let mut code = self.code;
            for (i, r) in text::markdown(self.line.trim_end(), room, &mut code).into_iter().enumerate() {
                flow.push(format!("{}{r}", if i == 0 && !self.begun { format!("{BLUE}●{END} ") } else { "  ".into() }));
            }
        }
        // More may be looked at yet, so its row isn't finished.
        if self.seen && !self.looks.is_empty() {
            flow.push(format!("  {}", looks_of(&self.looks, true, room)));
        }
        if let Some(since) = self.working.filter(|_| self.ask.is_none()) {
            let (what, from) = match &self.now {
                Some((w, t)) => (w.clone(), *t),
                None if !self.looks.is_empty() && !self.seen => (looks_of(&self.looks, false, room.saturating_sub(18)), since),
                None => (String::new(), since),
            };
            let secs = from.elapsed().as_secs();
            let clock = if secs >= 2 { format!("  {}", if secs < 60 { format!("{secs} s") } else { format!("{} min {} s", secs / 60, secs % 60) }) } else { String::new() };
            flow.push(format!("  {}{DIM}{clock}  esc stops{END}", if what.is_empty() { format!("{DIM}Working{END}") } else { what }));
        }
        if !flow.is_empty() || !self.gap {
            flow.push(String::new());
        }
        let (bottom, at) = self.bottom(room);
        let passing = usize::from(self.working.is_some() && self.ask.is_none());
        self.term.paint(&mut self.done, &flow, passing, bottom, at)?;
        Ok(())
    }

    /// What stands under the chat: the question or the list that is open,
    /// then the line you write in, which keeps its place.
    fn bottom(&self, room: usize) -> (Vec<String>, (usize, usize)) {
        let mut rows = Vec::new();
        let own = self.pick.as_ref().filter(|p| !p.kind.inline());
        let mut help = None;
        if let Some(a) = &self.ask {
            rows.extend(text::wrap(&a.question, room, BOLD).into_iter().map(|r| format!("  {r}")));
            let most = SHOWN.min(self.term.rows.saturating_sub(12)).max(3);
            for l in a.shown.iter().take(most) {
                rows.extend(text::diff(&text::cut(l, room)).into_iter().map(|l| format!("  {l}")));
            }
            if a.shown.len() > most {
                rows.push(format!("  {DIM}… {} more lines{END}", a.shown.len() - most));
            }
            let mut all = vec!["Yes".to_owned()];
            all.extend(a.always.iter().map(|w| format!("Yes, and don't ask again for {w}")));
            all.push("No".into());
            let chosen = self.input.text.is_empty();
            for (i, o) in all.iter().enumerate() {
                rows.push(if chosen && i == a.at { format!("{WARM}❯{END} {o}") } else { format!("  {DIM}{o}{END}") });
            }
            help = Some(if chosen { "enter chooses, or write what to do instead" } else { "enter says no, and this instead" }.to_owned());
        } else if let Some(p) = &self.prompt {
            rows.extend(text::wrap(&p.label, room, "").into_iter().map(|r| format!("  {r}")));
            help = Some(p.help.to_owned());
        } else if let Some(p) = &self.pick {
            if own.is_some() {
                rows.push(format!("  {BOLD}{}{END}", p.title));
                help = Some(p.help(self.effort));
            }
            rows.extend(p.rows(room, self.term.rows.saturating_sub(9)));
        }
        if self.ask.is_none() {
            rows.extend(self.shown.iter().map(|s| format!("  {DIM}{}{END}", s.name)));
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
            rows.push(if i == 0 { format!("{WARM}❯{END} {r}") } else { format!("  {r}") });
        }
        rows.push(rule);
        rows.push(match help {
            Some(h) if self.leaving.is_none() => format!("  {DIM}{}{END}", text::cut(&h, room)),
            _ => self.status(room),
        });
        (rows, cursor)
    }

    fn status(&self, room: usize) -> String {
        if self.leaving.is_some_and(|l| l.elapsed() < Duration::from_secs(2)) {
            return format!("  {DIM}ctrl+c again leaves{END}");
        }
        if let Some((_, h)) = self.hint {
            return format!("  {WARM}{}{END}", text::cut(h, room));
        }
        let mode = match self.mode {
            ASKS => "asks before every change",
            ANYTHING => "does anything without asking",
            _ => "free in this folder",
        };
        let who = self.config.first().map_or_else(|| "no model yet, /connect".to_owned(), |c| format!("{} {}", c.name, self.effort.name()));
        let place = self.root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let place = if self.branch.is_empty() { place } else { format!("{place} on {}", self.branch) };
        let s = text::cut(&text::plain(&format!("{who}, {mode}, {place}")), room);
        if self.mode == ANYTHING { format!("  {RED}{s}{END}") } else { format!("  {DIM}{s}{END}") }
    }

    /// How long nothing has to be drawn when nothing happens.
    pub fn rest(&self) -> Option<Duration> {
        if self.leaving.is_some() || self.hint.is_some() {
            return Some(Duration::from_secs(if self.working.is_some() { 1 } else { 3 }));
        }
        let since = self.now.as_ref().map(|n| n.1).or(self.working)?;
        // Until the clock's next second.
        self.ask.is_none().then(|| Duration::from_millis(1_005 - u64::from(since.elapsed().subsec_millis())))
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
            Told::Text(d) => self.write(&d),
            Told::Thinking => {
                let line = std::mem::take(&mut self.line);
                if !line.trim().is_empty() {
                    self.answer(line.trim_end());
                }
                (self.begun, self.code) = (false, false);
                self.now = None;
            }
            Told::Writing { path, lines } => {
                self.flush();
                let from = self.now.take().map_or_else(Instant::now, |n| n.1);
                self.now = Some((format!("{DIM}Writing{END} {path}{}", if lines > 1 { format!("  {GREEN}+{lines}{END}") } else { String::new() }), from));
            }
            Told::Looking(looks) => {
                let line = std::mem::take(&mut self.line);
                if !line.trim().is_empty() {
                    self.answer(line.trim_end());
                }
                self.begun = false;
                (self.now, self.seen) = (None, false);
                for l in looks {
                    if !self.looks.contains(&l) {
                        self.looks.push(l);
                    }
                }
            }
            Told::Looked => self.seen = true,
            Told::Edited(c) => {
                self.now = None;
                self.change(&c);
                self.scout.forget();
            }
            Told::Running(command) => {
                self.flush();
                self.working.get_or_insert_with(Instant::now);
                self.now = Some((format!("{DIM}Running{END} {}", text::cut(&command, self.room().saturating_sub(28))), Instant::now()));
            }
            Told::Ran { command, ok, note, took } => {
                self.now = None;
                self.flush();
                let note = text::cut(&note, 60);
                let note = match (ok, note.is_empty()) {
                    (_, true) if ok => String::new(),
                    (true, _) => format!("  {GREEN}{note}{END}"),
                    (false, true) => format!("  {RED}failed{END}"),
                    (false, _) => format!("  {RED}{note}{END}"),
                };
                let time = if took >= Duration::from_millis(500) { format!("  {DIM}{}{END}", text::took(took)) } else { String::new() };
                let command = text::cut(&command, self.room().saturating_sub(crate::term::width(&note) + 16).max(20));
                self.row(format!("  {DIM}Ran{END} {command}{note}{time}"));
            }
            Told::Ask { question, shown, always } => {
                self.flush();
                self.now = None;
                self.ask = Some(Ask { question, shown, always, at: 0, since: Instant::now() });
            }
            Told::Waiting { why, wait } => {
                self.flush();
                self.now = Some((format!("{RED}{why}{END}{DIM}, trying again in {} s{END}", wait.as_secs().max(1)), Instant::now()));
            }
            Told::Fault { what, help, whole } => {
                self.flush();
                self.space();
                self.wrong(&what);
                self.say(&format!("{help}\n{}", text::cut(&whole, 600)));
                self.rest_now();
            }
            Told::Done { files } => {
                self.flush();
                if !files.is_empty() {
                    let (added, gone) = files.iter().fold((0, 0), |(a, g), c| (a + c.added, g + c.gone));
                    let time = self.working.map(|w| text::took(w.elapsed())).unwrap_or_default();
                    self.space();
                    self.row(format!("  {} file{}  {}  {DIM}{time}   /diff  /undo  /commit{END}", files.len(), if files.len() == 1 { "" } else { "s" }, counts(added, gone)));
                }
                self.rest_now();
            }
            Told::Stopped => {
                self.say("Stopped.");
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
                self.models.retain(|m| m.provider != id);
                self.models.extend(all);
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
                    self.attempt(p, key, String::new(), false, None);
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
        self.typing().put(if one { t.trim() } else { &t });
        self.typed();
    }

    /// Something was written or taken away.
    fn typed(&mut self) {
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
        if self.ask.is_some() && self.asked(k.code, ctrl || alt || shift) {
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
            KeyCode::Char('o') if ctrl => return self.open_keys(),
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
        if self.prompt.take().is_some() {
            self.stop_waiting();
            if self.only_login {
                self.over = true;
            }
        } else if self.pick.take().is_some() {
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
        if self.leaving.is_some() || (empty && self.prompt.is_some()) {
            self.over = true;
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
        self.flush();
        self.space();
        for (i, r) in text::wrap(&text::plain(text), self.room(), "").into_iter().enumerate() {
            self.row(if i == 0 { format!("{WARM}❯{END} {r}") } else { format!("  {r}") });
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
                    self.pick = None;
                    self.attempt(who, key, String::new(), false, None);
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
            Kind::Provider => self.forget_provider(&item.id),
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
        if busy && !matches!(name, "model" | "connect" | "help" | "copy" | "exit") {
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
            "undo" => self.wire.job(Job::Undo),
            "commit" => self.wire.job(Job::Commit(rest.to_owned())),
            "review" => self.send("/review", REVIEW),
            "init" => self.send("/init", INIT),
            "cloud" => {
                self.working = Some(Instant::now());
                self.wire.job(Job::Up);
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
            "login" => self.login(),
            "logout" => {
                let said = match crate::config::signed(None) {
                    Ok(c) => {
                        self.config = c;
                        "Signed out of lovecode on this computer."
                    }
                    Err(_) => "I couldn't change love's settings file.",
                };
                self.space();
                self.say(said);
            }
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

    /// The first rows: nothing but what is needed.
    pub fn hello(&mut self) {
        self.row(format!("{BLUE}●{END} {BOLD}love{END}  {DIM}/ commands   @ files   ! runs a command{END}"));
        self.space();
        if self.config.first().is_none() && !self.only_login {
            self.connect();
        }
    }

    pub fn ask_for(&mut self, label: String, help: &'static str, secret: bool, want: Want) {
        self.pick = None;
        self.prompt = Some(Prompt { label, help, secret, want, input: Input::default() });
    }

    /// Rows that are left when the window closes.
    pub fn close(&mut self) -> Result<()> {
        self.flush();
        (self.pick, self.prompt, self.ask, self.now, self.working) = (None, None, None, None, None);
        self.draw()?;
        self.term.close()?;
        Ok(())
    }
}

fn counts(added: usize, gone: usize) -> String {
    match (added, gone) {
        (a, 0) => format!("{GREEN}+{a}{END}"),
        (0, g) => format!("{RED}−{g}{END}"),
        (a, g) => format!("{GREEN}+{a}{END} {RED}−{g}{END}"),
    }
}

/// `Read a.rs, b.rs  Searched "pay"`.
fn looks_of(looks: &[Look], past: bool, room: usize) -> String {
    let name = |p: &str| p.rsplit('/').next().unwrap_or(p).to_owned();
    let read: Vec<String> = looks.iter().filter_map(|l| if let Look::Read(p) = l { Some(name(p)) } else { None }).collect();
    let found: Vec<String> = looks.iter().filter_map(|l| if let Look::Search(q) = l { Some(format!("{CODE}{}{END}", text::cut(q, 30))) } else { None }).collect();
    let listed = looks.iter().filter(|l| matches!(l, Look::List(_))).count();
    let some = |all: &[String], most: usize| {
        let more = all.len().saturating_sub(most);
        format!("{}{}", all[..all.len().min(most)].join(", "), if more > 0 { format!(" and {more} more") } else { String::new() })
    };
    let mut parts = Vec::new();
    let most = (room / 22).clamp(1, 4);
    if !read.is_empty() {
        parts.push(format!("{DIM}{}{END} {}", if past { "Read" } else { "Reading" }, some(&read, most)));
    }
    if !found.is_empty() {
        parts.push(format!("{DIM}{}{END} {}", if past { "Searched" } else { "Searching" }, some(&found, most.min(2))));
    }
    if parts.is_empty() && listed > 0 {
        parts.push(format!("{DIM}{} the folder{END}", if past { "Looked through" } else { "Looking through" }));
    }
    parts.join("  ")
}

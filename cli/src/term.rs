//! What stands in the terminal. The line you write in stays at the bottom;
//! the chat flows above it. Rows that leave at the top go into the
//! terminal's own scrollback, once each, so its scrolling, its search and its
//! copying work on the whole chat. love knows what stands in every row, and
//! sends only what changed: mostly one letter.

use std::collections::VecDeque;
use std::io::{self, Write};

use unicode_width::UnicodeWidthChar;

/// The rows the bottom takes when nothing is open there: a rule, the line, a
/// rule, room, and how love is set. Only what doesn't fit above these goes into
/// the scrollback; a list that is open merely hides rows for a while.
const BASE: usize = 5;
/// Finished rows that are remembered for a window that changes its size.
const REMEMBERED: usize = 400;

/// How wide a row is, without its colours.
pub fn width(s: &str) -> usize {
    let (mut n, mut code) = (0, false);
    for c in s.chars() {
        match c {
            '\x1b' => code = true,
            'm' if code => code = false,
            _ if code => {}
            c => n += c.width().unwrap_or(0),
        }
    }
    n
}

/// The sign of a row at the bottom that goes on from the one above.
const ON: char = '\u{1}';

/// A long address as rows for the bottom, which the terminal still knows as
/// one line.
pub fn whole(line: &str, cols: usize) -> Vec<String> {
    split(line, cols).into_iter().map(|r| if r.on { format!("{ON}{}", r.text) } else { r.text }).collect()
}

/// The sign of a row on a ground of its own, from edge to edge.
pub const BAR: char = '\u{2}';
const GROUND: &str = "\x1b[48;5;237m\x1b[38;5;255m";

/// One row of the screen.
#[derive(Clone, Default, PartialEq)]
struct Row {
    text: String,
    /// It goes on from the row above: written in one go, the terminal knows
    /// the two as one line, and copies them so.
    on: bool,
}

/// A long line as the rows it takes.
fn split(line: &str, cols: usize) -> Vec<Row> {
    if let Some(line) = line.strip_prefix(BAR) {
        let mut rows = split(line, cols);
        for r in &mut rows {
            r.text = format!("{GROUND}{}{}{}", r.text, " ".repeat(cols.saturating_sub(width(&r.text))), crate::text::END);
        }
        return rows;
    }
    if line.len() <= cols {
        return vec![Row { text: line.to_owned(), on: false }];
    }
    let mut rows = vec![Row::default()];
    let (mut n, mut style, mut code) = (0, String::new(), None::<String>);
    for c in line.chars() {
        let row = rows.last_mut().expect("there is always a row");
        if let Some(s) = &mut code {
            s.push(c);
            if c == 'm' {
                row.text.push_str(s);
                if s == crate::text::END { style.clear() } else { style.push_str(s) }
                code = None;
            }
            continue;
        }
        if c == '\x1b' {
            code = Some(c.into());
            continue;
        }
        let w = c.width().unwrap_or(0);
        if n + w > cols {
            if !style.is_empty() {
                row.text.push_str(crate::text::END);
            }
            rows.push(Row { text: format!("{style}{c}"), on: true });
            n = w;
        } else {
            row.text.push(c);
            n += w;
        }
    }
    rows
}

#[derive(Default)]
pub struct Term {
    pub cols: usize,
    pub rows: usize,
    /// The last finished lines, as they came.
    past: VecDeque<String>,
    /// Finished rows that aren't in the scrollback yet.
    body: VecDeque<Row>,
    /// Rows have gone into the scrollback, so the chat fills the window.
    full: bool,
    screen: Vec<Row>,
    /// How many rows the bottom took last.
    bottom: usize,
    at: (usize, usize),
    /// Nothing is known about the screen.
    lost: bool,
    b: String,
    /// Where writing left the cursor.
    pen: Option<(usize, usize)>,
}

impl Term {
    pub fn new(size: (u16, u16)) -> Self {
        let mut t = Term { ..Term::default() };
        t.size(size.0, size.1);
        // What stood there before goes up into the scrollback, untouched.
        t.b = "\r\n".repeat(t.rows);
        t.lost = false;
        t
    }

    pub fn size(&mut self, cols: u16, rows: u16) {
        (self.cols, self.rows) = (usize::from(cols).max(20), usize::from(rows).max(8));
        self.screen = vec![Row::default(); self.rows];
        self.lost = true;
    }

    /// The rows above the bottom when nothing is open there.
    fn room(&self) -> usize {
        self.rows - BASE
    }

    fn put(&mut self, i: usize, row: &Row) {
        if self.screen[i] == *row && !self.lost {
            return;
        }
        let w = width(&row.text);
        let old = &self.screen[i];
        // Mostly a letter more at the end.
        match row.text.strip_prefix(old.text.as_str()).filter(|_| !self.lost && !old.text.is_empty() && !row.on && !old.on) {
            Some(more) => {
                let from = (i, width(&old.text));
                if self.pen != Some(from) {
                    self.b.push_str(&format!("\x1b[{};{}H", from.0 + 1, from.1 + 1));
                }
                self.b.push_str(more);
            }
            None => {
                let joined = row.on && i > 0 && self.pen == Some((i - 1, self.cols));
                if !joined {
                    self.b.push_str(&format!("\x1b[{};1H", i + 1));
                }
                self.b.push_str(&row.text);
                // Not after the last column: it would take the last letter.
                if w < self.cols {
                    self.b.push_str("\x1b[K");
                }
            }
        }
        self.pen = Some((i, w));
        self.screen[i] = row.clone();
    }

    /// Prints what is `done`; `flow` is the chat's end that still moves, and
    /// `passing` what is only there for now, so no row leaves for it. `low`
    /// passes too, and stands right above the `bottom`: that is what stands
    /// under everything, with the cursor `at` a row and column.
    pub fn paint(&mut self, done: &mut Vec<String>, flow: &[String], passing: &[String], low: &[String], mut bottom: Vec<String>, at: (usize, usize)) -> io::Result<()> {
        // The line you write in is at the end: what is too much goes on top.
        let over = bottom.len().saturating_sub(self.rows - 1);
        bottom.drain(..over);
        let at = (at.0.saturating_sub(over), at.1);
        self.pen = (!self.lost).then_some(self.at);

        for d in done.drain(..) {
            self.body.extend(split(&d, self.cols));
            self.past.push_back(d);
        }
        self.past.drain(..self.past.len().saturating_sub(REMEMBERED));
        if self.lost {
            // The terminal folded everything its own way: the end of the chat
            // is written anew.
            let all: Vec<Row> = self.past.iter().flat_map(|l| split(l, self.cols)).collect();
            let from = if self.full { all.len().saturating_sub(self.room()) } else { 0 };
            self.body = all.into_iter().skip(from).collect();
        }
        let rows = |l: &[String]| -> Vec<Row> { l.iter().flat_map(|l| split(l, self.cols)).collect() };
        let (mut flow, passes, low) = (rows(flow), rows(passing), rows(low));
        // One row of air above the line is always there.
        let passing = passes.len() + low.len().saturating_sub(1);
        flow.extend(passes);

        let mut leave = (self.body.len() + flow.len() + low.len()).saturating_sub(self.room() + passing).min(self.body.len());
        // As Codex does it: only the part above the bottom scrolls, and what
        // leaves it at the top row goes into the scrollback. Zellij keeps
        // nothing of such a part, so there the whole window scrolls.
        let part = if self.lost || std::env::var_os("ZELLIJ").is_some() { self.rows } else { self.rows - self.bottom.max(bottom.len()) };
        while leave > 0 {
            let n = leave.min(part);
            for i in 0..n {
                let row = self.body[i].clone();
                self.put(i, &row);
            }
            let (set, free) = if part < self.rows { (format!("\x1b[1;{part}r"), "\x1b[r") } else { (String::new(), "") };
            self.b.push_str(&format!("{set}\x1b[{part};1H{}{free}", "\n".repeat(n)));
            self.pen = None;
            self.screen[..part].rotate_left(n);
            self.screen[part - n..part].fill(Row::default());
            if self.lost {
                // The rows that came up are still unknown.
                self.b.push_str(&format!("\x1b[{};1H\x1b[J", self.rows - n + 1));
            }
            self.body.drain(..n);
            self.full = true;
            leave -= n;
        }

        let room = self.rows - bottom.len();
        let have = self.body.len() + flow.len();
        self.bottom = bottom.len();

        let mut want: Vec<Row> = Vec::with_capacity(self.rows);
        // The chat begins at the top; what is low waits above the line.
        let chat = room.saturating_sub(low.len());
        want.extend(self.body.iter().chain(&flow).skip(have.saturating_sub(chat)).cloned());
        want.resize(chat, Row::default());
        want.extend(low);
        want.truncate(room);
        want.extend(bottom.into_iter().map(|text| match text.strip_prefix(ON) {
            Some(t) => Row { text: t.to_owned(), on: true },
            None => Row { text, on: false },
        }));

        let mut changed = 0;
        for (i, row) in want.iter().enumerate() {
            // A row that goes on is written together with the one before it.
            let next = want.get(i + 1).is_some_and(|n| n.on && self.screen[i + 1] != *n);
            if next && self.screen[i] == *row {
                self.screen[i] = Row { text: "\0".into(), on: true };
            }
            if self.lost || self.screen[i] != *row {
                changed += 1;
                self.put(i, row);
            }
        }
        self.lost = false;

        let to = (self.rows - self.bottom + at.0, at.1);
        if self.pen != Some(to) {
            self.b.push_str(&format!("\x1b[{};{}H", to.0 + 1, to.1 + 1));
        }
        self.at = to;
        if self.b.is_empty() {
            return Ok(());
        }
        let b = std::mem::take(&mut self.b);
        let mut out = io::stdout().lock();
        if changed > 1 {
            write!(out, "\x1b[?2026h\x1b[?25l{b}\x1b[?25h\x1b[?2026l")?;
        } else {
            out.write_all(b.as_bytes())?;
        }
        out.flush()
    }

    /// Takes everything off the screen.
    pub fn wipe(&mut self) -> io::Result<()> {
        let mut out = io::stdout().lock();
        out.write_all(b"\x1b[H\x1b[J")?;
        out.flush()
    }

    /// Leaves the chat where it stands, and the cursor under it.
    pub fn close(&mut self) -> io::Result<()> {
        let mut out = io::stdout().lock();
        write!(out, "\x1b[{};1H\x1b[J", self.rows - self.bottom + 1)?;
        out.flush()
    }
}

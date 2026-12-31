//! An open file: its text in a rope, and what colors its lines start with.
//!
//! A rope keeps an edit cheap anywhere in a big file, and nothing here holds
//! a second copy of the text. Colors are worked out only for the lines that
//! are drawn; a file remembers, per line, whether it starts in a comment.

use std::path::{Path, PathBuf};
use std::time::Instant;

use ropey::Rope;

use crate::bridge::{CoreError, Line, Pos, failed};
use crate::paint::{self, Lang};

/// Bigger files are refused rather than read whole into memory.
pub const MOST_BYTES: u64 = 64 * 1024 * 1024;
/// A jump this far past the last line with a known start is guessed.
const GUESS_AFTER: usize = 20_000;

pub struct Doc {
    pub path: String,
    pub abs: PathBuf,
    pub rope: Rope,
    pub lang: Lang,
    /// Changed since it was written to disk, and when.
    pub dirty: Option<Instant>,
    /// `starts[i]`: whether line i starts inside a block comment.
    starts: Vec<bool>,
}

impl Doc {
    pub fn open(root: &Path, rel: &str) -> Result<Doc, CoreError> {
        let abs = root.join(rel);
        let meta = std::fs::metadata(&abs)?;
        if meta.len() > MOST_BYTES {
            return Err(failed(format!("{rel} is {} MB, more than lovecode opens for now.", meta.len() / 1_048_576)));
        }
        let rope = read(&abs)?;
        Ok(Doc { path: rel.to_owned(), abs, rope, lang: Lang::of(rel), dirty: None, starts: vec![false] })
    }

    /// Reads it again from disk, after someone else changed it.
    pub fn reload(&mut self) -> Result<(), CoreError> {
        self.rope = read(&self.abs)?;
        self.dirty = None;
        self.starts.truncate(1);
        Ok(())
    }

    pub fn lines(&self) -> u64 {
        self.rope.len_lines() as u64
    }

    /// The line's text without its line break.
    fn text_of(&self, i: usize) -> String {
        let mut s = self.rope.line(i).to_string();
        while s.ends_with('\n') || s.ends_with('\r') {
            s.pop();
        }
        s
    }

    fn start_of(&mut self, i: usize) -> bool {
        if self.lang == Lang::Plain {
            return false;
        }
        if i < self.starts.len() {
            return self.starts[i];
        }
        if i - self.starts.len() > GUESS_AFTER {
            return false;
        }
        while self.starts.len() <= i {
            let n = self.starts.len() - 1;
            let state = self.starts[n];
            let (_, next) = paint::line(self.lang, &self.text_of(n), state);
            self.starts.push(next);
        }
        self.starts[i]
    }

    /// The lines from `first`, colored.
    pub fn read_lines(&mut self, first: u64, count: u32) -> Vec<Line> {
        let total = self.rope.len_lines();
        let first = (first as usize).min(total);
        let last = (first + count as usize).min(total);
        let mut state = self.start_of(first);
        let mut out = Vec::with_capacity(last - first);
        for i in first..last {
            let text = self.text_of(i);
            let (tokens, next) = paint::line(self.lang, &text, state);
            if i + 1 == self.starts.len() {
                self.starts.push(next);
            }
            state = next;
            out.push(Line { number: i as u64, text, tokens });
        }
        out
    }

    fn char_at(&self, p: Pos) -> usize {
        let line = (p.line as usize).min(self.rope.len_lines().saturating_sub(1));
        let start = self.rope.line_to_char(line);
        let slice = self.rope.line(line);
        let col = (p.col as usize).min(slice.len_utf16_cu());
        start + slice.utf16_cu_to_char(col).min(self.text_of(line).chars().count())
    }

    /// Puts `text` where `from..to` was. Gives the line count after it.
    pub fn edit(&mut self, from: Pos, to: Pos, text: &str) -> u64 {
        let (a, b) = (self.char_at(from), self.char_at(to));
        let (a, b) = (a.min(b), a.max(b));
        if b > a {
            self.rope.remove(a..b);
        }
        if !text.is_empty() {
            self.rope.insert(a, text);
        }
        self.dirty = Some(Instant::now());
        self.starts.truncate((from.line.min(to.line) as usize + 1).max(1));
        self.lines()
    }

    pub fn range(&self, from: Pos, to: Pos) -> String {
        let (a, b) = (self.char_at(from), self.char_at(to));
        self.rope.slice(a.min(b)..a.max(b)).to_string()
    }

    pub fn save(&mut self) -> Result<(), CoreError> {
        let mut bytes = Vec::with_capacity(self.rope.len_bytes());
        self.rope.write_to(&mut bytes)?;
        crate::config::write_whole(&self.abs, &bytes)?;
        self.dirty = None;
        Ok(())
    }
}

fn read(abs: &Path) -> Result<Rope, CoreError> {
    let f = std::fs::File::open(abs)?;
    Rope::from_reader(std::io::BufReader::new(f)).map_err(|_| failed("That file isn't text lovecode can show."))
}

/// A few lines of a file, colored, without opening it: for the start window.
pub fn peek(abs: &Path, around: u64, count: u32) -> Vec<Line> {
    use std::io::BufRead;
    let Ok(f) = std::fs::File::open(abs) else { return vec![] };
    let lang = Lang::of(&abs.to_string_lossy());
    let first = around.saturating_sub(count as u64 / 2);
    let mut state = false;
    let mut out = Vec::new();
    for (i, line) in std::io::BufReader::new(f).lines().enumerate().take((first + count as u64) as usize) {
        let Ok(text) = line else { break };
        let (tokens, next) = paint::line(lang, &text, state);
        state = next;
        if i as u64 >= first {
            out.push(Line { number: i as u64, text, tokens });
        }
    }
    out
}

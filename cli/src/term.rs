//! What stands in the terminal. Finished rows are printed once and belong to
//! the terminal from then on: its scrollback, its search, its copying. Only
//! the few rows at the bottom are love's own, and of those only the ones that
//! changed are sent again.

use std::io::{self, Write};

use unicode_width::UnicodeWidthChar;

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

#[derive(Default)]
pub struct Term {
    pub cols: usize,
    pub rows: usize,
    live: Vec<String>,
    /// Where the cursor stands in them: row and column.
    at: (usize, usize),
    /// The window changed its size: everything is drawn anew.
    moved: bool,
}

impl Term {
    pub fn new(size: (u16, u16)) -> Self {
        Term { cols: usize::from(size.0).max(20), rows: usize::from(size.1).max(6), ..Term::default() }
    }

    pub fn size(&mut self, cols: u16, rows: u16) {
        (self.cols, self.rows) = (usize::from(cols).max(20), usize::from(rows).max(6));
        // A row that no longer fits was folded by the terminal.
        let folds = |w: usize| w.saturating_sub(1) / self.cols;
        self.at.0 += self.live.iter().take(self.at.0).map(|r| folds(width(r))).sum::<usize>() + self.at.1 / self.cols;
        self.moved = true;
    }

    /// Prints what is finished, and shows what is still moving under it.
    pub fn paint(&mut self, done: &mut Vec<String>, live: Vec<String>, at: (usize, usize)) -> io::Result<()> {
        let mut b = String::new();
        let mut row = self.at.0;
        if done.is_empty() && !self.moved && live.len() == self.live.len() {
            let changed = live.iter().zip(&self.live).filter(|(a, b)| a != b).count();
            if changed == 0 && at == self.at {
                return Ok(());
            }
            for (i, (new, old)) in live.iter().zip(&self.live).enumerate() {
                if new == old {
                    continue;
                }
                go(&mut b, row, i);
                row = i;
                // Mostly a letter more at the end.
                match new.strip_prefix(old.as_str()).filter(|_| !old.is_empty()) {
                    Some(more) => b.push_str(&format!("\x1b[{}G{more}", width(old) + 1)),
                    None => b.push_str(&format!("\r{new}\x1b[K")),
                }
            }
            if changed > 1 {
                b = format!("\x1b[?2026h\x1b[?25l{b}");
            }
        } else {
            b.push_str("\x1b[?2026h\x1b[?25l");
            go(&mut b, row, 0);
            b.push_str("\r\x1b[J");
            for d in done.drain(..) {
                b.push_str(&d);
                b.push_str("\r\n");
            }
            b.push_str(&live.join("\r\n"));
            row = live.len().saturating_sub(1);
        }
        go(&mut b, row, at.0);
        b.push_str(&format!("\x1b[{}G", at.1 + 1));
        if b.starts_with("\x1b[?2026h") {
            b.push_str("\x1b[?25h\x1b[?2026l");
        }
        (self.live, self.at, self.moved) = (live, at, false);
        let mut out = io::stdout().lock();
        out.write_all(b.as_bytes())?;
        out.flush()
    }
}

fn go(b: &mut String, from: usize, to: usize) {
    match to.cmp(&from) {
        std::cmp::Ordering::Less => b.push_str(&format!("\x1b[{}A", from - to)),
        std::cmp::Ordering::Greater => b.push_str(&format!("\x1b[{}B", to - from)),
        std::cmp::Ordering::Equal => {}
    }
}

//! The terminal as a sheet of cells. A cell has one character, one text
//! colour and one background; an empty cell can show two colours (▀), and big
//! letters are cut from block characters, two colours a cell. Each frame only
//! the cells that changed are sent.

use std::io::{self, Write};
use std::time::{Duration, Instant};

use unicode_width::UnicodeWidthChar;

use crate::glyphs::Dots;
use crate::letters::Letter;
use crate::light::grain;

pub type Rgb = [f32; 3];

pub const fn hex(h: u32) -> Rgb {
    [((h >> 16) & 255) as f32, ((h >> 8) & 255) as f32, (h & 255) as f32]
}

pub fn mix(a: Rgb, b: Rgb, t: f32) -> Rgb {
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

/// How many colours the terminal has.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Depth {
    True,
    /// 256 colours: the light comes in soft steps, dithered.
    Few,
}

#[derive(Clone, Copy)]
pub struct Cell {
    /// NUL: no character, only light.
    pub ch: char,
    pub fg: Rgb,
    pub bold: bool,
    pub a: f32,
    pub bg: Option<Rgb>,
    /// A piece of a big letter.
    pub bits: u8,
    pub big: Rgb,
    /// The right half of a wide character.
    tail: bool,
}

const EMPTY: Cell = Cell { ch: '\0', fg: [0.0; 3], bold: false, a: 1.0, bg: None, bits: 0, big: [0.0; 3], tail: false };

/// What a cell looks like on the terminal.
#[derive(Clone, Copy, PartialEq)]
struct Shown {
    ch: char,
    fg: [u8; 3],
    bg: [u8; 3],
    bold: bool,
}

const NOTHING: Shown = Shown { ch: '\0', fg: [0; 3], bg: [0; 3], bold: false };

/// What a click on some cells does.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Click {
    Key(super::window::Key),
    File(usize),
}

pub struct Screen {
    pub cols: i32,
    pub rows: i32,
    pub dots: Dots,
    depth: Depth,
    /// The light, two samples a cell: its upper half, then its lower.
    pub glow: Vec<Rgb>,
    /// How brightly each cell is lit, for the words in it.
    pub lum: Vec<f32>,
    pub cells: Vec<Cell>,
    pub hits: Vec<(i32, i32, i32, i32, Click)>,
    shown: Vec<Shown>,
    out: Vec<u8>,
    /// How far a colour may be from what is on screen before it is sent
    /// again. Slow terminals get a little more room.
    slack: i16,
    slow: f32,
}

impl Screen {
    pub fn new(cols: u16, rows: u16, dots: Dots, depth: Depth) -> Self {
        let mut s = Screen { cols: 0, rows: 0, dots, depth, glow: vec![], lum: vec![], cells: vec![], hits: vec![], shown: vec![], out: vec![], slack: 1, slow: 0.0 };
        s.size(cols, rows);
        s
    }

    pub fn size(&mut self, cols: u16, rows: u16) {
        (self.cols, self.rows) = (i32::from(cols.max(1)), i32::from(rows.max(1)));
        let n = (self.cols * self.rows) as usize;
        self.glow = vec![[0.0; 3]; n * 2];
        self.lum = vec![0.0; n];
        self.cells = vec![EMPTY; n];
        self.shown = vec![NOTHING; n];
    }

    pub fn clear(&mut self) {
        self.cells.fill(EMPTY);
        self.hits.clear();
    }

    fn at(&self, x: i32, y: i32) -> Option<usize> {
        (x >= 0 && y >= 0 && x < self.cols && y < self.rows).then(|| (y * self.cols + x) as usize)
    }

    pub fn cell(&mut self, x: i32, y: i32) -> Option<&mut Cell> {
        self.at(x, y).map(|i| &mut self.cells[i])
    }

    pub fn lit(&self, x: i32, y: i32) -> f32 {
        self.at(x, y).map_or(0.0, |i| self.lum[i])
    }

    /// Writes one character and says how many cells it took.
    pub fn set(&mut self, x: i32, y: i32, ch: char, fg: Rgb, a: f32, bold: bool) -> i32 {
        let w = ch.width().unwrap_or(0) as i32;
        if w == 0 || (w == 2 && self.at(x + 1, y).is_none()) {
            return w;
        }
        if let Some(c) = self.cell(x, y) {
            *c = Cell { ch, fg, a, bold, ..EMPTY };
        }
        if w == 2 {
            if let Some(c) = self.cell(x + 1, y) {
                *c = Cell { tail: true, ..EMPTY };
            }
        }
        w
    }

    /// Writes text and returns where it ended.
    pub fn put(&mut self, mut x: i32, y: i32, text: &str, fg: Rgb) -> i32 {
        for ch in text.chars() {
            x += if ch == ' ' { 1 } else { self.set(x, y, ch, fg, 1.0, false) };
        }
        x
    }

    pub fn hit(&mut self, x: i32, y: i32, w: i32, h: i32, does: Click) {
        self.hits.push((x, y, w, h, does));
    }

    pub fn hit_at(&self, x: i32, y: i32) -> Option<Click> {
        self.hits.iter().rev().find(|h| x >= h.0 && x < h.0 + h.2 && y >= h.1 && y < h.1 + h.3).map(|h| h.4)
    }

    /// Big letters. `reveal` is how far they have been written.
    pub fn big(&mut self, x: i32, y: i32, map: &Letter, fg: impl Fn(f32) -> Rgb, a: f32, reveal: f32) {
        for j in 0..map.rows {
            for i in 0..map.cols {
                let k = (j * map.cols + i) as usize;
                if map.bits[k] == 0 || map.col[k] > reveal {
                    continue;
                }
                let lit = self.lit(x + i, y + j);
                if let Some(c) = self.cell(x + i, y + j) {
                    *c = Cell { bits: map.bits[k], big: fg(lit), a: a * ((reveal - map.col[k]) / 6.0).clamp(0.0, 1.0), ..EMPTY };
                }
            }
        }
    }

    /// Clears the code from behind words, so they can be read.
    pub fn blank(&mut self, x: i32, y: i32, w: i32, h: i32) {
        for j in y..y + h {
            for i in x..x + w {
                if let Some(c) = self.cell(i, j) {
                    if c.bits == 0 {
                        *c = EMPTY;
                    }
                }
            }
        }
    }

    fn show(&self, i: usize) -> Shown {
        let c = &self.cells[i];
        let (top, low) = (self.glow[i * 2], self.glow[i * 2 + 1]);
        let one = c.bg.unwrap_or_else(|| mix(top, low, 0.5));
        let (x, y) = (i as i32 % self.cols, i as i32 / self.cols);
        let to = |c: Rgb, s: i32| self.colour(c, x, y * 2 + s);
        if c.bits != 0 {
            Shown { ch: self.dots.glyph(c.bits), fg: to(mix(one, c.big, c.a), 0), bg: to(one, 0), bold: false }
        } else if c.ch != '\0' {
            let fg = if c.a < 1.0 { mix(one, c.fg, c.a) } else { c.fg };
            Shown { ch: c.ch, fg: to(fg, 0), bg: to(one, 0), bold: c.bold }
        } else if c.bg.is_some() {
            Shown { ch: ' ', fg: [0; 3], bg: to(one, 0), bold: false }
        } else {
            Shown { ch: '▀', fg: to(top, 0), bg: to(low, 1), bold: false }
        }
    }

    /// A colour as the terminal takes it; with few of them, the number of
    /// the nearest, pushed a little either way so the steps blend.
    fn colour(&self, c: Rgb, x: i32, y: i32) -> [u8; 3] {
        let b = |v: f32| v.clamp(0.0, 255.0) as u8;
        if self.depth == Depth::True {
            return [b(c[0]), b(c[1]), b(c[2])];
        }
        let push = grain(x, y) * 22.0;
        let c = [c[0] + push, c[1] + push, c[2] + push];
        const STEPS: [f32; 6] = [0.0, 95.0, 135.0, 175.0, 215.0, 255.0];
        let near = |v: f32| (0..6).min_by(|&i, &j| (STEPS[i] - v).abs().total_cmp(&(STEPS[j] - v).abs())).unwrap_or(0);
        let cube = c.map(near);
        let far = |o: Rgb| (0..3).map(|i| (o[i] - c[i]).powi(2)).sum::<f32>();
        let mean = (c[0] + c[1] + c[2]) / 3.0;
        let grey = ((mean - 8.0) / 10.0).round().clamp(0.0, 23.0);
        let level = 8.0 + grey * 10.0;
        let n = if far([level; 3]) < far(cube.map(|i| STEPS[i])) { 232 + grey as usize } else { 16 + 36 * cube[0] + 6 * cube[1] + cube[2] };
        [n as u8, 0, 0]
    }

    fn sgr(&mut self, kind: u8, c: [u8; 3]) {
        let _ = match self.depth {
            Depth::True => write!(self.out, "\x1b[{kind}8;2;{};{};{}m", c[0], c[1], c[2]),
            Depth::Few => write!(self.out, "\x1b[{kind}8;5;{}m", c[0]),
        };
    }

    /// Sends what changed, as one update.
    pub fn paint(&mut self) -> io::Result<()> {
        self.out.clear();
        // Synchronized output (mode 2026): the terminal shows a frame whole.
        self.out.extend_from_slice(b"\x1b[?2026h");
        let begun = self.out.len();
        let slack = if self.depth == Depth::True { self.slack } else { 0 };
        let near = |a: [u8; 3], b: [u8; 3]| (0..3).all(|i| (i16::from(a[i]) - i16::from(b[i])).abs() <= slack);
        let (mut fg, mut bg, mut bold) = (None, None, false);
        let mut pen: Option<usize> = None;
        for i in 0..self.cells.len() {
            if self.cells[i].tail {
                // The wide character on its left covers this one.
                self.shown[i] = NOTHING;
                continue;
            }
            let (now, was) = (self.show(i), self.shown[i]);
            let wide = self.cells.get(i + 1).is_some_and(|c| c.tail) && (i as i32 + 1) % self.cols != 0;
            let uncovered = wide && self.shown[i + 1] != NOTHING;
            if now.ch == was.ch && now.bold == was.bold && near(now.fg, was.fg) && near(now.bg, was.bg) && !uncovered {
                continue;
            }
            let (x, y) = (i as i32 % self.cols, i as i32 / self.cols);
            if pen != Some(i) || x == 0 {
                let _ = write!(self.out, "\x1b[{};{}H", y + 1, x + 1);
            }
            if now.bold != bold {
                self.out.extend_from_slice(if now.bold { b"\x1b[1m" } else { b"\x1b[22m" });
                bold = now.bold;
            }
            if fg != Some(now.fg) && now.ch != ' ' {
                self.sgr(3, now.fg);
                fg = Some(now.fg);
            }
            if bg != Some(now.bg) {
                self.sgr(4, now.bg);
                bg = Some(now.bg);
            }
            let mut buf = [0u8; 4];
            self.out.extend_from_slice(now.ch.encode_utf8(&mut buf).as_bytes());
            self.shown[i] = now;
            pen = Some(i + if wide { 2 } else { 1 });
        }
        if self.out.len() == begun {
            return Ok(());
        }
        self.out.extend_from_slice(b"\x1b[0m\x1b[?2026l");
        let began = Instant::now();
        let mut term = io::stdout().lock();
        term.write_all(&self.out)?;
        term.flush()?;
        // A terminal that can't keep up makes the write wait.
        self.slow = self.slow * 0.9 + began.elapsed().as_secs_f32() * 0.1;
        self.slack = if self.slow > 0.020 { 5 } else if self.slow > 0.008 { 3 } else { 1 };
        Ok(())
    }

    /// The time between two frames this terminal can take.
    pub fn pace(&self) -> Duration {
        Duration::from_millis(if self.slow > 0.030 { 80 } else if self.slow > 0.015 { 50 } else { 33 })
    }

    /// Everything is sent again at the next frame.
    pub fn forget(&mut self) {
        self.shown.fill(NOTHING);
    }
}

//! Words set in a real serif (Instrument Serif), then cut into block
//! characters. The outline is filled and given a hair of stroke, exactly as
//! the design does it, and each dot is on when enough of it is ink.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use tiny_skia::{FillRule, LineJoin, Mask, Path, PathBuilder, Stroke, Transform};
use ttf_parser::{Face, OutlineBuilder};

use crate::glyphs::Dots;

/// Samples across one dot of the 2 × 4 grid.
const SS: i32 = 4;

pub struct Letter {
    pub cols: i32,
    pub rows: i32,
    pub bits: Vec<u8>,
    /// When each cell is written, left to right and line by line.
    pub col: Vec<f32>,
}

struct Pen(PathBuilder);

impl OutlineBuilder for Pen {
    fn move_to(&mut self, x: f32, y: f32) {
        self.0.move_to(x, y);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.0.line_to(x, y);
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        self.0.quad_to(x1, y1, x, y);
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        self.0.cubic_to(x1, y1, x2, y2, x, y);
    }
    fn close(&mut self) {
        self.0.close();
    }
}

fn face(italic: bool) -> &'static Face<'static> {
    static FACES: std::sync::LazyLock<[Face<'static>; 2]> = std::sync::LazyLock::new(|| {
        [&include_bytes!("../fonts/instrument_serif_regular.ttf")[..], &include_bytes!("../fonts/instrument_serif_italic.ttf")[..]].map(|b| Face::parse(b, 0).expect("the built-in font"))
    });
    &FACES[usize::from(italic)]
}

/// The same words, without the marks around the italic ones.
pub fn plain(text: &str) -> String {
    text.replace('*', "").replace('\n', " ")
}

/// A word as runs of letters, each upright or italic.
type Word = Vec<(String, bool)>;

/// `*word*` is italic; a line break starts a new line (None).
fn words(text: &str) -> Vec<Option<Word>> {
    let (mut out, mut word, mut run, mut slant) = (Vec::new(), Word::new(), String::new(), false);
    let end = |word: &mut Word, run: &mut String, slant: bool| {
        if !run.is_empty() {
            word.push((std::mem::take(run), slant));
        }
    };
    for ch in text.chars() {
        match ch {
            '*' => {
                end(&mut word, &mut run, slant);
                slant = !slant;
            }
            // Words slanted together stay together.
            ' ' if slant && !run.is_empty() => run.push(' '),
            c if c.is_whitespace() => {
                end(&mut word, &mut run, slant);
                if !word.is_empty() {
                    out.push(Some(std::mem::take(&mut word)));
                }
                if c == '\n' {
                    out.push(None);
                }
            }
            c => run.push(c),
        }
    }
    end(&mut word, &mut run, slant);
    if !word.is_empty() {
        out.push(Some(word));
    }
    out
}

/// How far the pen moves for a letter: whole dots, so stems stay even.
fn step(ch: char, italic: bool, em: i32) -> i32 {
    let f = face(italic && em > 18);
    let wide = f.glyph_index(ch).and_then(|g| f.glyph_hor_advance(g)).unwrap_or(0) as f32 / f32::from(f.units_per_em());
    let air = if italic { 0.8 } else if em < 19 { 0.45 } else { 0.1 };
    (wide * em as f32 + air + 0.5).floor() as i32 * SS
}

fn outline(ch: char, italic: bool, em: i32) -> Option<Path> {
    let f = face(italic && em > 18);
    let mut pen = Pen(PathBuilder::new());
    f.outline_glyph(f.glyph_index(ch)?, &mut pen)?;
    let scale = (em * SS) as f32 / f32::from(f.units_per_em());
    pen.0.finish()?.transform(Transform::from_scale(scale, -scale))
}

/// Words cut into cells. `em` is the size in dots of the 2 × 4 grid. None
/// when the serif can't write them (Hindi, say): then they are set small.
pub fn letter(text: &str, em: i32, max_cols: i32, dots: Dots) -> Option<Rc<Letter>> {
    type Cut = Option<Rc<Letter>>;
    thread_local!(static CACHE: RefCell<HashMap<(String, i32, i32), Cut>> = RefCell::new(HashMap::new()));
    let id = (text.to_owned(), em, max_cols);
    if let Some(hit) = CACHE.with(|c| c.borrow().get(&id).cloned()) {
        return hit;
    }
    let made = cut(text, em, max_cols, dots).map(Rc::new);
    CACHE.with(|c| {
        let mut c = c.borrow_mut();
        if c.len() > 60 {
            c.clear();
        }
        c.insert(id, made.clone());
    });
    made
}

fn cut(text: &str, em: i32, max_cols: i32, dots: Dots) -> Option<Letter> {
    if max_cols < 4 || text.chars().any(|c| !c.is_whitespace() && c != '*' && face(false).glyph_index(c).is_none()) {
        return None;
    }
    let wide = |w: &Word| w.iter().map(|(s, it)| s.chars().map(|c| step(c, *it, em)).sum::<i32>()).sum::<i32>();
    let gap = (em as f32 * 0.24 + 0.5).floor() as i32 * SS;
    let mut lines: Vec<Vec<(Word, i32)>> = vec![vec![]];
    let mut w = 0;
    for word in words(text) {
        let Some(word) = word else {
            lines.push(vec![]);
            w = 0;
            continue;
        };
        let n = wide(&word);
        if w > 0 && w + gap + n > max_cols * 2 * SS {
            lines.push(vec![]);
            w = 0;
        }
        let x = if w > 0 { w + gap } else { 0 };
        if let Some(line) = lines.last_mut() {
            line.push((word, x));
        }
        w = x + n;
    }
    let up4 = |v: f32| (v / 4.0).ceil() as i32 * 4;
    let lh = up4(em as f32 * 0.98);
    let (tall, across) = (lh * lines.len() as i32 + up4(em as f32 * 0.3), max_cols * 2);
    let mut ink = Mask::new((across * SS) as u32, (tall * SS) as u32)?;
    let hair = Stroke { width: SS as f32 * 0.36, line_join: LineJoin::Round, ..Stroke::default() };
    let mut widest = 0;
    for (i, line) in lines.iter().enumerate() {
        let y = (i as i32 * lh + (em as f32 * 0.82 + 0.5).floor() as i32) * SS;
        for (word, x) in line {
            let mut x = *x;
            for (run, italic) in word {
                for ch in run.chars() {
                    if let Some(path) = outline(ch, *italic, em).and_then(|p| p.transform(Transform::from_translate((x + SS) as f32, y as f32))) {
                        ink.fill_path(&path, FillRule::Winding, true, Transform::identity());
                        if let Some(edge) = path.stroke(&hair, 1.0) {
                            ink.fill_path(&edge, FillRule::Winding, true, Transform::identity());
                        }
                    }
                    x += step(ch, *italic, em);
                }
            }
            widest = widest.max(x);
        }
    }

    let (cols, rows) = (max_cols.min((widest as f32 / (SS * 2) as f32).ceil() as i32 + 1), tall / 4);
    let (data, row) = (ink.data(), across * SS);
    // A cell is 2 dots by 4 on the drawing, however many the terminal has.
    let down = dots.down() as i32;
    let mut out = Letter { cols, rows, bits: Vec::with_capacity((cols * rows) as usize), col: Vec::with_capacity((cols * rows) as usize) };
    for y in 0..rows {
        for x in 0..cols {
            let mut bits = 0u8;
            for s in 0..down {
                let (from, to) = (4 * SS * s / down, 4 * SS * (s + 1) / down);
                for q in 0..2 {
                    let mut sum = 0u32;
                    for j in from..to {
                        let at = ((y * 4 * SS + j) * row + (x * 2 + q) * SS) as usize;
                        sum += data[at..at + SS as usize].iter().map(|v| u32::from(*v)).sum::<u32>();
                    }
                    if sum as f32 / (255 * (to - from) * SS) as f32 > dots.least() {
                        bits |= 1 << (s * 2 + q);
                    }
                }
            }
            out.bits.push(bits);
            out.col.push(x as f32 + (y / (lh / 4)) as f32 * cols as f32 * 0.8);
        }
    }
    Some(out)
}

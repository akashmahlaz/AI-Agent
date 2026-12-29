//! Words set in a real serif (Instrument Serif), as pictures the terminal
//! lays over its cells. Each word is a picture of its own, so a sentence can
//! arrive word by word.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use rustybuzz::ttf_parser::{GlyphId, OutlineBuilder};
use rustybuzz::{Face, UnicodeBuffer};
use tiny_skia::{Color, FillRule, Paint, Path, PathBuilder, Pixmap, Transform};

use crate::screen::Rgb;

pub struct Word {
    pub text: String,
    pub italic: bool,
    /// Where it begins, in cells from the left, and its line.
    pub x: f32,
    pub line: i32,
    pub wide: f32,
}

pub struct Letter {
    /// The size, in quarter rows.
    pub em: i32,
    /// Rows a line takes.
    pub lh: i32,
    pub words: Vec<Word>,
    /// How wide each line is, in cells.
    pub lines: Vec<f32>,
    pub rows: i32,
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
        [&include_bytes!("../fonts/instrument_serif_regular.ttf")[..], &include_bytes!("../fonts/instrument_serif_italic.ttf")[..]].map(|b| Face::from_slice(b, 0).expect("the built-in font"))
    });
    &FACES[usize::from(italic)]
}

/// The same words, without the marks around the italic ones.
pub fn plain(text: &str) -> String {
    text.replace('*', "")
}

/// The letters of a word with their places, kerned, in the font's units; and
/// how wide the word is.
fn shape(text: &str, italic: bool) -> (Vec<(GlyphId, i32, i32)>, i32) {
    let mut line = UnicodeBuffer::new();
    line.push_str(text);
    line.guess_segment_properties();
    let set = rustybuzz::shape(face(italic), &[], line);
    let mut x = 0;
    let glyphs = set
        .glyph_infos()
        .iter()
        .zip(set.glyph_positions())
        .map(|(i, p)| {
            let at = (GlyphId(i.glyph_id as u16), x + p.x_offset, p.y_offset);
            x += p.x_advance;
            at
        })
        .collect();
    (glyphs, x)
}

/// How wide a word is, in ems.
fn wide(text: &str, italic: bool) -> f32 {
    shape(text, italic).1 as f32 / face(italic).units_per_em() as f32
}

/// Sets words in lines of at most `room` cells. `*word*` is italic and a line
/// break is one. `tall` is how many times taller than wide a cell is. None
/// when the serif can't write them (Hindi, say): then they are set in the
/// terminal's own letters.
pub fn letter(text: &str, em: i32, room: i32, tall: f32) -> Option<Rc<Letter>> {
    type Set = Option<Rc<Letter>>;
    type Id = (String, i32, i32, u32);
    thread_local!(static CACHE: RefCell<HashMap<Id, Set>> = RefCell::new(HashMap::new()));
    let id = (text.to_owned(), em, room, tall.to_bits());
    if let Some(hit) = CACHE.with(|c| c.borrow().get(&id).cloned()) {
        return hit;
    }
    let made = balanced(text, em, room, tall).map(Rc::new);
    CACHE.with(|c| {
        let mut c = c.borrow_mut();
        if c.len() > 200 {
            c.clear();
        }
        c.insert(id, made.clone());
    });
    made
}

/// Lines of about the same length, never one word alone at the end.
fn balanced(text: &str, em: i32, room: i32, tall: f32) -> Option<Letter> {
    if room < 4 || text.chars().any(|c| !c.is_whitespace() && c != '*' && face(false).glyph_index(c).is_none()) {
        return None;
    }
    let most = room as f32;
    let first = set(text, em, most, tall);
    if first.lines.len() > 1 {
        let mut w = (most * 0.5).ceil();
        while w < most {
            let t = set(text, em, w, tall);
            if t.lines.len() == first.lines.len() && t.lines.iter().all(|l| *l <= most) {
                return Some(t);
            }
            w += 2.0;
        }
    }
    Some(first)
}

fn set(text: &str, em: i32, room: f32, tall: f32) -> Letter {
    // An em in cells across: quarter rows, each `tall` cells wide.
    let one = em as f32 / 4.0 * tall;
    let lh = ((em as f32 * 1.02 / 4.0).round() as i32).max(1);
    let (mut words, mut lines) = (Vec::new(), vec![0.0f32]);
    let (mut x, mut slant) = (0.0f32, false);
    for (n, row) in text.split('\n').enumerate() {
        if n > 0 {
            lines.push(0.0);
            x = 0.0;
        }
        for w in row.split_whitespace() {
            let mut runs: Vec<(String, bool, f32)> = Vec::new();
            for (k, part) in w.split('*').enumerate() {
                if k > 0 {
                    slant = !slant;
                }
                if !part.is_empty() {
                    runs.push((part.to_owned(), slant, wide(part, slant) * one));
                }
            }
            let n: f32 = runs.iter().map(|r| r.2).sum();
            if x > 0.0 && x + n > room {
                lines.push(0.0);
                x = 0.0;
            }
            for (text, italic, n) in runs {
                words.push(Word { text, italic, x, line: lines.len() as i32 - 1, wide: n });
                x += n;
            }
            if let Some(l) = lines.last_mut() {
                *l = x;
            }
            x += one * 0.22;
        }
    }
    let rows = lines.len() as i32 * lh + 1;
    Letter { em, lh, words, lines, rows }
}

fn outline(id: GlyphId, italic: bool) -> Option<Path> {
    let mut pen = Pen(PathBuilder::new());
    face(italic).outline_glyph(id, &mut pen)?;
    pen.0.finish()
}

/// A word as a PNG that covers `cols` × `rows` cells of `cell` pixels. It
/// begins `dx` cells from the picture's left edge.
#[allow(clippy::too_many_arguments)]
pub fn picture(text: &str, italic: bool, em: i32, dx: f32, cols: i32, rows: i32, cell: (u32, u32), ink: Rgb, a: f32) -> Option<Vec<u8>> {
    let (cw, ch) = cell;
    let mut map = Pixmap::new(cols as u32 * cw, rows as u32 * ch)?;
    let px = em as f32 * ch as f32 / 4.0;
    let scale = px / face(italic).units_per_em() as f32;
    let base = px * 0.8;
    let mut paint = Paint { anti_alias: true, ..Paint::default() };
    let c = |i: usize| (ink[i] / 255.0).clamp(0.0, 1.0);
    paint.set_color(Color::from_rgba(c(0), c(1), c(2), a.clamp(0.0, 1.0))?);
    for (id, x, y) in shape(text, italic).0 {
        let Some(path) = outline(id, italic) else { continue };
        let at = Transform::from_row(scale, 0.0, 0.0, -scale, dx * cw as f32 + x as f32 * scale, base - y as f32 * scale);
        map.fill_path(&path, &paint, FillRule::Winding, at, None);
    }
    map.encode_png().ok()
}

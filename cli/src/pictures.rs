//! Pictures over the cells, by the Kitty graphics protocol: big letters, and
//! what you show the agent. Ghostty, Kitty, WezTerm, iTerm2 and others know
//! it. https://sw.kovidgoyal.net/kitty/graphics-protocol/

use std::collections::HashMap;
use std::io::Write as _;
use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;

use crate::letters::{Letter, Word, picture};
use crate::screen::Rgb;

/// Pictures the terminal is asked to keep.
const MOST: usize = 180;
/// Steps in which a word appears.
const STEPS: f32 = 5.0;

#[derive(Clone, PartialEq, Eq, Hash)]
enum Id {
    Word { text: String, italic: bool, em: i32, dx: i32, a: u8, ink: [u8; 3] },
    /// A file, by a number of its own.
    File(u64),
}

/// A picture on the screen: which one, how often it is there already, and the
/// cells it covers.
#[derive(Clone, Copy, PartialEq)]
struct Place {
    id: u32,
    nth: u32,
    x: i32,
    y: i32,
    cols: i32,
    rows: i32,
}

pub struct Pictures {
    /// Pixels of a cell, across and down.
    pub cell: (u32, u32),
    /// The terminal keeps a picture when the cells under it are written anew.
    stays: bool,
    known: HashMap<Id, (u32, u64)>,
    next: u32,
    frame: u64,
    /// Sent before the frame that shows them.
    fresh: Vec<(u32, Arc<Vec<u8>>)>,
    old: Vec<u32>,
    want: Vec<Place>,
    there: Vec<Place>,
    wiped: Vec<bool>,
    cols: i32,
    again: bool,
}

/// Asks the terminal whether it can show pictures, as the protocol says to:
/// a query, then one every terminal answers. Only in raw mode, before
/// anything else reads the keyboard.
fn answers() -> bool {
    let mut out = std::io::stdout().lock();
    if out.write_all(b"\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\\x1b[c").and_then(|()| out.flush()).is_err() {
        return false;
    }
    let (began, mut heard) = (Instant::now(), Vec::new());
    while began.elapsed() < Duration::from_millis(700) && heard.len() < 4096 {
        let mut fd = libc::pollfd { fd: libc::STDIN_FILENO, events: libc::POLLIN, revents: 0 };
        // SAFETY: one valid pollfd, and a buffer of the length given.
        let n = unsafe {
            if libc::poll(&mut fd, 1, 60) <= 0 {
                continue;
            }
            let mut buf = [0u8; 256];
            let n = libc::read(libc::STDIN_FILENO, buf.as_mut_ptr().cast(), buf.len());
            heard.extend_from_slice(&buf[..n.max(0) as usize]);
            n
        };
        // The device attributes end with a c: everything has been answered.
        let said = String::from_utf8_lossy(&heard);
        if n <= 0 || said.rfind("\x1b[?").is_some_and(|i| said[i..].contains('c')) {
            break;
        }
    }
    String::from_utf8_lossy(&heard).contains("_Gi=31;OK")
}

/// The pixels of a cell, from the window's own size.
fn cell_of(cols: u16, rows: u16) -> (u32, u32) {
    match crossterm::terminal::window_size() {
        Ok(s) if s.width >= cols && s.height >= rows && cols > 0 && rows > 0 => (u32::from(s.width / cols), u32::from(s.height / rows)),
        _ => (12, 25),
    }
}

impl Pictures {
    /// What this terminal can do. `LOVE_LETTERS=plain` keeps to its own font.
    pub fn new() -> Option<Self> {
        let set = |k: &str| std::env::var_os(k).is_some();
        let is = |k: &str, v: &str| std::env::var(k).is_ok_and(|x| x.to_ascii_lowercase().contains(v));
        if is("LOVE_LETTERS", "plain") || !answers() {
            return None;
        }
        let stays = is("TERM", "kitty") || is("TERM", "ghostty") || is("TERM_PROGRAM", "ghostty") || set("KITTY_WINDOW_ID") || set("GHOSTTY_RESOURCES_DIR");
        Some(Pictures { cell: (12, 25), stays, known: HashMap::new(), next: 0x4c4f_5600, frame: 0, fresh: vec![], old: vec![], want: vec![], there: vec![], wiped: vec![], cols: 0, again: true })
    }

    /// The window has another size: everything is drawn anew.
    pub fn resized(&mut self, cols: u16, rows: u16) {
        self.cell = cell_of(cols, rows);
        self.cols = i32::from(cols);
        self.old.extend(self.known.drain().map(|(_, (id, _))| id));
        self.wiped = vec![false; usize::from(cols) * usize::from(rows)];
        self.there.clear();
        self.fresh.clear();
        self.again = true;
    }

    pub fn begin(&mut self) {
        self.frame += 1;
        self.want.clear();
        self.wiped.fill(false);
    }

    /// The number the terminal knows a picture by; it is made when it is new.
    fn known(&mut self, id: Id, make: impl FnOnce() -> Option<Arc<Vec<u8>>>) -> Option<u32> {
        if let Some((n, used)) = self.known.get_mut(&id) {
            *used = self.frame;
            return Some(*n);
        }
        let png = make()?;
        if self.known.len() >= MOST {
            // The half that was not seen for longest makes room.
            let mut all: Vec<(u64, Id)> = self.known.iter().map(|(k, v)| (v.1, k.clone())).collect();
            all.sort_by_key(|a| a.0);
            for (used, k) in all.into_iter().take(MOST / 2) {
                if used + 1 < self.frame {
                    self.old.extend(self.known.remove(&k).map(|v| v.0));
                }
            }
        }
        self.next += 1;
        self.known.insert(id, (self.next, self.frame));
        self.fresh.push((self.next, png));
        Some(self.next)
    }

    fn put(&mut self, id: u32, x: i32, y: i32, cols: i32, rows: i32) {
        let nth = self.want.iter().filter(|p| p.id == id).count() as u32 + 1;
        self.want.push(Place { id, nth, x, y, cols, rows });
    }

    /// One word of a sentence that stands at `x`, `y`.
    #[allow(clippy::too_many_arguments)]
    pub fn word(&mut self, w: &Word, l: &Letter, x: i32, y: i32, ink: Rgb, a: f32, screen: (i32, i32)) {
        // A cell of air on the left: italic letters lean out of their place.
        let left = w.x.floor();
        let dx = ((w.x - left) * 8.0).round() / 8.0 + 1.0;
        let (at, top) = (x + left as i32 - 1, y + w.line * l.lh);
        let (cols, rows) = ((dx + w.wide).ceil() as i32 + 1, l.lh + 1);
        if at < 0 || at >= screen.0 || top < 0 || top >= screen.1 {
            return;
        }
        let (cell, em) = (self.cell, l.em);
        let step = (a * STEPS).ceil().clamp(1.0, STEPS);
        let id = Id::Word { text: w.text.clone(), italic: w.italic, em, dx: (dx * 8.0) as i32, a: step as u8, ink: ink.map(|v| v as u8) };
        if let Some(n) = self.known(id, || picture(&w.text, w.italic, em, dx, cols, rows, cell, ink, step / STEPS).map(Arc::new)) {
            self.put(n, at, top, cols, rows);
        }
    }

    /// A PNG file over some cells.
    pub fn file(&mut self, id: u64, png: &Arc<Vec<u8>>, x: i32, y: i32, cols: i32, rows: i32) {
        if let Some(n) = self.known(Id::File(id), || Some(png.clone())) {
            self.put(n, x, y, cols, rows);
        }
    }

    /// A cell was written.
    pub fn wiped(&mut self, x: i32, y: i32) {
        if let Some(w) = self.wiped.get_mut((y * self.cols + x) as usize) {
            *w = true;
        }
    }

    /// Lays what this frame wants over the cells, and takes the rest away.
    pub fn lay(&mut self, out: &mut Vec<u8>) {
        if std::mem::take(&mut self.again) {
            out.extend_from_slice(b"\x1b_Ga=d,d=a,q=2\x1b\\");
        }
        for id in self.old.drain(..) {
            let _ = write!(out, "\x1b_Ga=d,d=I,i={id},q=2\x1b\\");
        }
        for (id, png) in self.fresh.drain(..) {
            let data = STANDARD.encode(png.as_slice());
            let mut parts = data.as_bytes().chunks(4096).peekable();
            let mut first = true;
            while let Some(p) = parts.next() {
                let more = u8::from(parts.peek().is_some());
                let _ = if std::mem::take(&mut first) { write!(out, "\x1b_Ga=t,f=100,t=d,i={id},q=2,m={more};") } else { write!(out, "\x1b_Gm={more},q=2;") };
                out.extend_from_slice(p);
                out.extend_from_slice(b"\x1b\\");
            }
        }
        for p in &self.there {
            if !self.want.iter().any(|w| (w.id, w.nth) == (p.id, p.nth)) {
                let _ = write!(out, "\x1b_Ga=d,d=i,i={},p={},q=2\x1b\\", p.id, p.nth);
            }
        }
        for p in &self.want {
            let lost = || !self.stays && self.under(p);
            if !self.there.contains(p) || lost() {
                let _ = write!(out, "\x1b[{};{}H\x1b_Ga=p,i={},p={},c={},r={},C=1,q=2\x1b\\", p.y + 1, p.x + 1, p.id, p.nth, p.cols, p.rows);
            }
        }
        self.there = std::mem::take(&mut self.want);
    }

    fn under(&self, p: &Place) -> bool {
        (p.y..p.y + p.rows).any(|y| (p.x..(p.x + p.cols).min(self.cols)).any(|x| self.wiped.get((y * self.cols + x) as usize).copied().unwrap_or(false)))
    }
}

/// Takes every picture away, for when the window closes.
pub fn gone() -> &'static [u8] {
    b"\x1b_Ga=d,d=A,q=2\x1b\\"
}

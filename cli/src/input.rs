//! The line you write in.

use unicode_width::UnicodeWidthChar;

#[derive(Default, Clone)]
pub struct Input {
    pub text: String,
    /// Where the cursor stands, in bytes.
    pub at: usize,
}

impl Input {
    pub fn set(&mut self, text: impl Into<String>) {
        self.text = text.into();
        self.at = self.text.len();
    }

    pub fn take(&mut self) -> String {
        self.at = 0;
        std::mem::take(&mut self.text)
    }

    pub fn put(&mut self, s: &str) {
        self.text.insert_str(self.at, s);
        self.at += s.len();
    }

    fn before(&self) -> usize {
        self.text[..self.at].chars().next_back().map_or(self.at, |c| self.at - c.len_utf8())
    }

    pub fn left(&mut self) {
        self.at = self.before();
    }

    pub fn right(&mut self) {
        self.at += self.text[self.at..].chars().next().map_or(0, char::len_utf8);
    }

    fn word_start(&self) -> usize {
        let t = self.text[..self.at].trim_end();
        t.rfind(char::is_whitespace).map_or(0, |i| i + t[i..].chars().next().map_or(1, char::len_utf8))
    }

    pub fn word_left(&mut self) {
        self.at = self.word_start();
    }

    pub fn word_right(&mut self) {
        let rest = &self.text[self.at..];
        let gap = rest.len() - rest.trim_start().len();
        self.at += gap + rest[gap..].find(char::is_whitespace).unwrap_or(rest.len() - gap);
    }

    fn line(&self) -> (usize, usize) {
        let from = self.text[..self.at].rfind('\n').map_or(0, |i| i + 1);
        (from, self.text[self.at..].find('\n').map_or(self.text.len(), |i| self.at + i))
    }

    pub fn home(&mut self) {
        self.at = self.line().0;
    }

    pub fn end(&mut self) {
        self.at = self.line().1;
    }

    fn drain(&mut self, from: usize, to: usize) {
        self.text.replace_range(from..to, "");
        self.at = from;
    }

    pub fn back(&mut self) {
        self.drain(self.before(), self.at);
    }

    pub fn delete(&mut self) {
        let at = self.at;
        self.right();
        self.drain(at, self.at);
    }

    pub fn back_word(&mut self) {
        self.drain(self.word_start(), self.at);
    }

    pub fn back_line(&mut self) {
        self.drain(self.line().0, self.at);
    }

    pub fn rest_of_line(&mut self) {
        self.drain(self.at, self.line().1);
    }

    /// A row up or down among the text's own lines. False: there is none.
    pub fn vertical(&mut self, down: bool) -> bool {
        let (from, to) = self.line();
        let column = self.text[from..self.at].chars().count();
        let (a, b) = if down {
            if to == self.text.len() {
                return false;
            }
            (to + 1, self.text[to + 1..].find('\n').map_or(self.text.len(), |i| to + 1 + i))
        } else {
            if from == 0 {
                return false;
            }
            (self.text[..from - 1].rfind('\n').map_or(0, |i| i + 1), from - 1)
        };
        self.at = a + self.text[a..b].chars().take(column).map(char::len_utf8).sum::<usize>();
        true
    }

    /// The rows it takes, and the cursor's row and column.
    pub fn rows(&self, room: usize, secret: bool) -> (Vec<String>, (usize, usize)) {
        let room = room.max(4);
        let (mut rows, mut w, mut at) = (vec![String::new()], 0, (0, 0));
        for (i, c) in self.text.char_indices().chain([(self.text.len(), '\n')]) {
            let c = if secret && c != '\n' { '•' } else { c };
            let cw = c.width().unwrap_or(0);
            if c != '\n' && w + cw > room {
                rows.push(String::new());
                w = 0;
            }
            if i == self.at {
                at = (rows.len() - 1, w);
            }
            if i == self.text.len() {
                break;
            }
            if c == '\n' {
                rows.push(String::new());
                w = 0;
            } else {
                rows.last_mut().expect("there is always a row").push(c);
                w += cw;
            }
        }
        (rows, at)
    }
}

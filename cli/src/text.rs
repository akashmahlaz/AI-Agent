//! Words as rows: folded at spaces, with the little Markdown models write.

use unicode_width::UnicodeWidthChar;

pub const BOLD: &str = "\x1b[1m";
pub const DIM: &str = "\x1b[2m";
/// Code, paths, and what is chosen.
pub const CODE: &str = "\x1b[38;5;105m";
pub const RED: &str = "\x1b[31m";
pub const GREEN: &str = "\x1b[32m";
/// love.
pub const HEART: &str = "\x1b[38;5;204m";
/// What wants to be seen.
pub const WARM: &str = "\x1b[38;5;214m";
pub const BLUE: &str = "\x1b[38;5;75m";
/// Lines that came and went, on their own ground.
const CAME: &str = "\x1b[48;5;22m\x1b[38;5;255m";
const WENT: &str = "\x1b[48;5;52m\x1b[38;5;255m";
const ITALIC: &str = "\x1b[3m";
const LINE: &str = "\x1b[4m";
/// Words of a language, in code.
const WORD: &str = "\x1b[35m";
pub const END: &str = "\x1b[0m";

/// The colours of love, from warm to cool and back. All terminals know them.
const GLOW: [u8; 14] = [209, 210, 211, 205, 206, 207, 177, 141, 177, 207, 206, 205, 211, 210];

/// Letters with the colours running over them; `at` moves them on.
pub fn glow(s: &str, at: usize) -> String {
    let (mut out, mut last) = (String::new(), 0);
    for (i, c) in s.chars().enumerate() {
        let colour = GLOW[(i / 2 + GLOW.len() - at % GLOW.len()) % GLOW.len()];
        if colour != last && c != ' ' {
            out.push_str(&format!("\x1b[38;5;{colour}m"));
            last = colour;
        }
        out.push(c);
    }
    out + END
}

/// The heart, which is five lines of code: where each begins and ends, and its colour.
const LINES: [&[(usize, usize, &str)]; 4] = [&[(1, 9, HEART), (13, 21, HEART)], &[(0, 22, "\x1b[38;5;209m")], &[(2, 20, "")], &[(7, 15, HEART)]];
/// It is written in this many milliseconds, and beats this often.
pub const WRITTEN: u128 = 900;
pub const BEAT: u128 = 1_400;

/// The big heart, `age` milliseconds after it began: it is typed line by
/// line, then it beats. 24 wide and 7 high.
pub fn heart(age: u128) -> Vec<String> {
    let cells: usize = LINES.iter().flat_map(|l| l.iter()).map(|b| b.1 - b.0).sum();
    let mut left = if age >= WRITTEN { usize::MAX } else { cells * age as usize / WRITTEN as usize };
    let beat = age >= WRITTEN && matches!((age - WRITTEN) % BEAT, 500..620 | 760..880);
    let mut rows = Vec::new();
    for (i, line) in LINES.iter().enumerate() {
        if i > 0 {
            rows.push(String::new());
        }
        let (mut row, mut at) = (String::new(), 0);
        for (from, to, colour) in line.iter() {
            // A beat makes every line a little longer.
            let (from, to) = if beat { (*from, to + 2) } else { (from + 1, to + 1) };
            if left == 0 {
                break;
            }
            let n = (to - from).min(left);
            let whole = n == to - from;
            left = left.saturating_sub(n);
            row.push_str(&format!("{}{colour}▐{}{}{END}", " ".repeat(from - at), "█".repeat(n.saturating_sub(2)), if whole { "▌" } else { "█" }));
            at = from + n.max(2);
        }
        rows.push(row);
    }
    rows
}

/// The pulse: how much came in each moment, as bars of one row. Silence is a
/// flat line.
pub fn pulse(came: &[u32]) -> String {
    came.iter().map(|n| match n { 0 => '▁', 1..=5 => '▂', 6..=14 => '▃', 15..=29 => '▄', 30..=59 => '▅', 60..=119 => '▆', _ => '▇' }).collect()
}

/// A whole turn in so many bars, the busiest moment the highest.
pub fn pulse_of(came: &[u32], bars: usize) -> String {
    let n = came.len().min(bars).max(1);
    let sums: Vec<u64> = (0..n).map(|i| came[i * came.len() / n..(i + 1) * came.len() / n].iter().map(|c| u64::from(*c)).sum()).collect();
    let most = sums.iter().max().copied().unwrap_or(0).max(1);
    sums.iter().map(|s| ['▁', '▂', '▃', '▄', '▅', '▆', '▇'][(s * 6).div_ceil(most) as usize]).collect()
}

/// Text with nothing in it that a terminal, or an eye, reads as something
/// else. Tabs become spaces; new lines stay.
pub fn plain(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\n' => out.push(c),
            '\t' => out.push_str("    "),
            '\r' => {}
            c if c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}') => {}
            c => out.push(c),
        }
    }
    out
}

/// What a command printed, without its colours and cursor moves. Of a line
/// that was written over, only the last state is left.
pub fn printed(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut c = s.chars().peekable();
    while let Some(x) = c.next() {
        if x != '\x1b' {
            out.push(x);
            continue;
        }
        match c.next() {
            Some('[') => while c.next().is_some_and(|x| !('@'..='~').contains(&x)) {},
            // A title or a link: up to its end.
            Some(']') => while c.next().is_some_and(|x| x != '\x07' && !(x == '\x1b' && c.next_if_eq(&'\\').is_some())) {},
            _ => {}
        }
    }
    let over = out.split('\n').map(|l| l.trim_end_matches('\r').rsplit('\r').next().unwrap_or("")).collect::<Vec<_>>().join("\n");
    plain(&over)
}

/// Cut to a width, with a sign that there was more.
pub fn cut(s: &str, most: usize) -> String {
    let mut n = 0;
    let mut out = String::new();
    for c in s.chars() {
        n += c.width().unwrap_or(0);
        if n > most {
            out.pop();
            out.push('…');
            break;
        }
        out.push(c);
    }
    out
}

/// Letters, each in its own style ("" is the terminal's own).
type Styled = Vec<(char, &'static str)>;

/// `**bold**`, `*italic*`, `code` and `[links](to)`. What isn't closed yet
/// stays as it is written.
fn inline(s: &str, base: &'static str) -> Styled {
    let mut out: Styled = Vec::with_capacity(s.len());
    let mut rest = s;
    let mut before = ' ';
    while let Some(c) = rest.chars().next() {
        let marked = [("**", BOLD), ("`", CODE), ("*", ITALIC)].into_iter().find_map(|(m, style)| {
            let inside = rest.strip_prefix(m)?;
            let end = inside.find(m).filter(|e| *e > 0)?;
            // `2 * 3 * 4` is no italic.
            if m == "*" && (before.is_alphanumeric() || inside.starts_with([' ', '*']) || inside[..end].ends_with(' ')) {
                return None;
            }
            Some((&inside[..end], &inside[end + m.len()..], style))
        });
        if let Some((inside, after, style)) = marked {
            out.extend(inside.chars().filter(|c| style == CODE || *c != '`').map(|c| (c, style)));
            rest = after;
            before = 'x';
            continue;
        }
        let link = rest.strip_prefix('[').and_then(|r| {
            let (name, r) = r.split_once("](")?;
            let (to, after) = r.split_once(')')?;
            (!name.is_empty() && !name.contains(['[', ']', '\n']) && !to.is_empty() && !to.contains(' ')).then_some((name, to, after))
        });
        if let Some((name, to, after)) = link {
            out.extend(name.chars().filter(|c| *c != '`').map(|c| (c, LINE)));
            if to != name {
                out.extend(format!(" ({to})").chars().map(|c| (c, DIM)));
            }
            rest = after;
            before = 'x';
            continue;
        }
        out.push((c, base));
        before = c;
        rest = &rest[c.len_utf8()..];
    }
    out
}

/// Folds at spaces; a word longer than the row is folded anywhere.
fn fold(s: &Styled, room: usize) -> Vec<Styled> {
    let room = room.max(8);
    let mut rows: Vec<Styled> = vec![vec![]];
    let (mut w, mut space) = (0, None);
    for &(c, style) in s {
        let cw = c.width().unwrap_or(0);
        if w + cw > room && !(c == ' ' && w > 0) {
            let row = rows.last_mut().expect("there is always a row");
            // The word that no longer fits goes along to the next row.
            let next = match space.filter(|s| *s > 0) {
                Some(s) => {
                    let word = row.split_off(s + 1);
                    row.pop();
                    word
                }
                None => vec![],
            };
            w = next.iter().map(|(c, _)| c.width().unwrap_or(0)).sum();
            rows.push(next);
            space = None;
        } else if w + cw > room {
            rows.push(vec![]);
            (w, space) = (0, None);
            continue;
        }
        let row = rows.last_mut().expect("there is always a row");
        if c == ' ' {
            space = Some(row.len());
        }
        row.push((c, style));
        w += cw;
    }
    rows
}

fn set(row: &Styled) -> String {
    let (mut out, mut now) = (String::new(), "");
    for &(c, style) in row {
        if style != now {
            if !now.is_empty() {
                out.push_str(END);
            }
            out.push_str(style);
            now = style;
        }
        out.push(c);
    }
    if !now.is_empty() {
        out.push_str(END);
    }
    out
}

/// Plain words as rows, all in one style.
pub fn wrap(s: &str, room: usize, style: &'static str) -> Vec<String> {
    s.split('\n').flat_map(|l| fold(&l.chars().map(|c| (c, style)).collect(), room)).map(|r| set(&r)).collect()
}

/// An answer's Markdown, line by line as it comes.
#[derive(Default, Clone)]
pub struct Markdown {
    /// It stands in a code block, of this language.
    code: Option<String>,
    /// A table's lines so far: how wide it is shows only at its end.
    table: Vec<String>,
}

impl Markdown {
    /// One whole line as rows.
    pub fn line(&mut self, line: &str, room: usize) -> Vec<String> {
        let bare = line.trim_start();
        if bare.starts_with("```") {
            let mut rows = self.end(room);
            self.code = match self.code {
                Some(_) => None,
                None => {
                    let lang = bare.trim_start_matches('`').split_whitespace().next().unwrap_or("").to_lowercase();
                    if !lang.is_empty() {
                        rows.push(format!("  {DIM}{lang}{END}"));
                    }
                    Some(lang)
                }
            };
            return rows;
        }
        if let Some(lang) = &self.code {
            // As it is, so it can be copied: the terminal folds it.
            return vec![format!("  {}", code(line, lang))];
        }
        if bare.starts_with('|') && bare.len() > 1 {
            self.table.push(bare.to_owned());
            return vec![];
        }
        let mut rows = self.end(room);
        rows.extend(words(line, room));
        rows
    }

    /// Whether the next line stands in a code block.
    pub fn in_code(&self) -> bool {
        self.code.is_some()
    }

    /// What still waits for its end: a table.
    pub fn end(&mut self, room: usize) -> Vec<String> {
        table(&std::mem::take(&mut self.table), room)
    }
}

/// A line that is neither code nor a table.
fn words(line: &str, room: usize) -> Vec<String> {
    let bare = line.trim_start();
    if let Some(head) = bare.strip_prefix('#').map(|h| h.trim_start_matches('#')).filter(|h| h.starts_with(' ')) {
        return fold(&inline(head.trim(), BOLD), room).iter().map(set).collect();
    }
    if bare.len() >= 3 && ["-", "*", "_"].iter().any(|m| bare.trim_end().chars().all(|c| m.starts_with(c))) {
        return vec![format!("{DIM}{}{END}", "─".repeat(room.min(40)))];
    }
    if let Some(said) = bare.strip_prefix('>') {
        return fold(&inline(said.trim_start(), ""), room.saturating_sub(2)).iter().map(|r| format!("{DIM}│{END} {}", set(r))).collect();
    }
    // The rows after the first stand under the words, not under the dash.
    let lead = line.len() - bare.len();
    let mark = match bare.split_once(' ') {
        Some(("-" | "*" | "+", _)) => 2,
        Some((n, _)) if n.len() <= 3 && n.ends_with(['.', ')']) && n[..n.len() - 1].chars().all(|c| c.is_ascii_digit()) && n.len() > 1 => n.len() + 1,
        _ => 0,
    };
    let lead = lead.min(12);
    let text = &bare[mark..];
    let sign = match mark {
        0 => String::new(),
        2 => "- ".to_owned(),
        _ => bare[..mark].to_owned(),
    };
    fold(&inline(text, ""), room.saturating_sub(lead + mark))
        .iter()
        .enumerate()
        .map(|(i, r)| format!("{}{}{}", " ".repeat(lead), if i == 0 { sign.clone() } else { " ".repeat(mark) }, set(r)))
        .collect()
}

/// A table with its columns under each other. One that is too wide gives its
/// widest columns less, and folds what stands in them.
fn table(lines: &[String], room: usize) -> Vec<String> {
    let split = |l: &str| -> Vec<Styled> {
        let l = l.trim().trim_start_matches('|');
        let l = l.strip_suffix('|').unwrap_or(l);
        l.replace("\\|", "\u{1}").split('|').map(|c| inline(&c.trim().replace('\u{1}', "|"), "")).collect()
    };
    let rule = |l: &String| l.contains('-') && l.chars().all(|c| matches!(c, '|' | '-' | ':' | ' '));
    // Without its second line it is no table, only words between bars.
    if lines.len() < 2 || !rule(&lines[1]) {
        return lines.iter().flat_map(|l| fold(&inline(l, ""), room)).map(|r| set(&r)).collect();
    }
    let mut cells: Vec<Vec<Styled>> = lines.iter().enumerate().filter(|(i, _)| *i != 1).map(|(_, l)| split(l)).collect();
    let columns = cells[0].len();
    cells.iter_mut().for_each(|r| r.resize(columns, vec![]));
    cells[0].iter_mut().flatten().filter(|c| c.1.is_empty()).for_each(|c| c.1 = BOLD);
    let long = |s: &Styled| s.iter().map(|(c, _)| c.width().unwrap_or(0)).sum::<usize>();
    let mut wide: Vec<usize> = (0..columns).map(|i| cells.iter().map(|r| long(&r[i])).max().unwrap_or(0).max(1)).collect();
    let most = room.saturating_sub(3 * columns + 1);
    while wide.iter().sum::<usize>() > most {
        match wide.iter_mut().max().filter(|w| **w > 8) {
            Some(w) => *w -= 1,
            None => break,
        }
    }
    let edge = |a: &str, b: &str, c: &str| format!("{a}{}{c}", wide.iter().map(|w| "─".repeat(w + 2)).collect::<Vec<_>>().join(b));
    let mut rows = vec![edge("┌", "┬", "┐")];
    for (n, r) in cells.iter().enumerate() {
        if n > 0 {
            rows.push(edge("├", "┼", "┤"));
        }
        let folded: Vec<Vec<Styled>> = r.iter().zip(&wide).map(|(c, w)| fold(c, *w)).collect();
        for i in 0..folded.iter().map(Vec::len).max().unwrap_or(0) {
            let mut row = String::from("│");
            for (c, w) in folded.iter().zip(&wide) {
                let part = c.get(i).cloned().unwrap_or_default();
                let free = w.saturating_sub(long(&part));
                // The names of the columns stand in the middle.
                let before = if n == 0 { free / 2 } else { 0 };
                row.push_str(&format!(" {}{}{} │", " ".repeat(before), set(&part), " ".repeat(free - before)));
            }
            rows.push(row);
        }
    }
    rows.push(edge("└", "┴", "┘"));
    rows
}

/// A line of code with a little colour: its words, its texts, its remarks.
/// It knows no language well, so it colours only what is the same in most.
fn code(line: &str, lang: &str) -> String {
    const KNOWN: [&str; 52] = [
        "as", "async", "await", "break", "case", "class", "const", "continue", "def", "default", "do", "elif", "else", "enum", "export", "extends", "false", "fn", "for", "from", "func", "function", "if", "impl", "import", "in",
        "interface", "let", "loop", "match", "mod", "mut", "new", "None", "null", "pub", "raise", "return", "self", "static", "struct", "switch", "this", "throw", "trait", "true", "try", "type", "use", "var", "while", "with",
    ];
    if matches!(lang, "" | "text" | "txt" | "plain" | "output" | "md" | "markdown") {
        return line.to_owned();
    }
    if matches!(lang, "diff" | "patch") {
        return diff(line).pop().unwrap_or_default();
    }
    let hash = matches!(lang, "sh" | "bash" | "zsh" | "shell" | "console" | "python" | "py" | "ruby" | "rb" | "yaml" | "yml" | "toml" | "dockerfile" | "makefile" | "ini" | "env");
    let quotes: &[char] = if matches!(lang, "rust" | "rs") { &['"'] } else { &['"', '\'', '`'] };
    let all: Vec<char> = line.chars().collect();
    let mut out: Styled = Vec::with_capacity(all.len());
    let mut i = 0;
    while i < all.len() {
        let c = all[i];
        let remark = if hash { c == '#' && (i == 0 || all[i - 1] == ' ') } else { c == '/' && all.get(i + 1) == Some(&'/') && (i == 0 || all[i - 1] != ':') };
        let (to, style) = if remark || (lang == "sql" && c == '-' && all.get(i + 1) == Some(&'-')) {
            (all.len(), DIM)
        } else if quotes.contains(&c) {
            let mut j = i + 1;
            while j < all.len() && all[j] != c {
                j += if all[j] == '\\' { 2 } else { 1 };
            }
            // One that isn't closed is an apostrophe.
            if j < all.len() { (j + 1, GREEN) } else { (i + 1, "") }
        } else if c.is_alphanumeric() || c == '_' {
            let j = (i..all.len()).find(|j| !(all[*j].is_alphanumeric() || all[*j] == '_')).unwrap_or(all.len());
            let word: String = all[i..j].iter().collect();
            let known = KNOWN.contains(&word.as_str()) || matches!(word.as_str(), "True" | "False") || (lang == "sql" && word.len() > 1 && word.chars().all(|c| c.is_ascii_uppercase()));
            (j, if known { WORD } else if c.is_ascii_digit() { CODE } else { "" })
        } else {
            (i + 1, "")
        };
        out.extend(all[i..to].iter().map(|c| (*c, style)));
        i = to;
    }
    set(&out)
}

/// A diff in the colours people know.
pub fn diff(d: &str) -> Vec<String> {
    d.lines()
        .map(|l| match l.as_bytes().first() {
            _ if l.starts_with("+++ ") || l.starts_with("--- ") => format!("{BOLD}{l}{END}"),
            Some(b'+') => format!("{GREEN}{l}{END}"),
            Some(b'-') => format!("{RED}{l}{END}"),
            Some(b'@') => format!("{DIM}{l}{END}"),
            _ => l.to_owned(),
        })
        .collect()
}

/// The changed lines of one file's diff with their numbers, `most` rows at
/// the most, and how many were left out.
pub fn changes(d: &str, room: usize, most: usize) -> (Vec<String>, usize) {
    let (mut rows, mut old, mut new, mut apart) = (Vec::new(), 0usize, 0usize, false);
    let last = d.lines().filter_map(|l| l.strip_prefix("@@ ")).filter_map(|h| h.split(['+', ',', ' ']).filter_map(|n| n.parse::<usize>().ok()).max()).max().unwrap_or(0) + d.lines().count();
    let wide = last.to_string().len();
    for l in d.lines() {
        if let Some(h) = l.strip_prefix("@@ ") {
            let from = |sign: char| h.split_whitespace().find_map(|p| p.strip_prefix(sign)).and_then(|p| p.split(',').next()).and_then(|n| n.parse().ok()).unwrap_or(1);
            (old, new) = (from('-'), from('+'));
            apart = !rows.is_empty();
            continue;
        }
        let (n, sign, colour) = match l.as_bytes().first() {
            _ if old == 0 && new == 0 => continue,
            Some(b'+') => (&mut new, '+', CAME),
            Some(b'-') => (&mut old, '-', WENT),
            Some(b'\\') => continue,
            _ => {
                old += 1;
                new += 1;
                apart = !rows.is_empty();
                continue;
            }
        };
        if std::mem::take(&mut apart) {
            rows.push(format!("{DIM}{:>wide$} ⋮{END}", ""));
        }
        let said = cut(&plain(&l[1..]), room.saturating_sub(wide + 4));
        let pad = room.saturating_sub(wide + 3 + said.chars().map(|c| c.width().unwrap_or(0)).sum::<usize>());
        rows.push(format!("{colour}{n:>wide$} {sign} {said}{}{END}", " ".repeat(pad)));
        *n += 1;
    }
    let over = if rows.len() > most + 1 { rows.len() - most } else { 0 };
    rows.truncate(rows.len() - over);
    (rows, over)
}

/// A time as people say it.
pub fn took(d: std::time::Duration) -> String {
    let s = d.as_secs_f32();
    match s {
        s if s < 10.0 => format!("{s:.1} s"),
        s if s < 60.0 => format!("{} s", s as u32),
        s => format!("{} min {} s", s as u32 / 60, s as u32 % 60),
    }
}

/// How long ago, in a few letters.
pub fn ago(secs: u64) -> String {
    match secs {
        0..60 => "now".to_owned(),
        60..3_600 => format!("{} min ago", secs / 60),
        3_600..86_400 => format!("{} h ago", secs / 3_600),
        _ => format!("{} d ago", secs / 86_400),
    }
}

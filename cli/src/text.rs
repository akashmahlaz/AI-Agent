//! Words as rows: folded at spaces, with the little Markdown models write.

use unicode_width::UnicodeWidthChar;

pub const BOLD: &str = "\x1b[1m";
pub const DIM: &str = "\x1b[2m";
pub const CODE: &str = "\x1b[36m";
pub const RED: &str = "\x1b[31m";
pub const GREEN: &str = "\x1b[32m";
/// You.
pub const WARM: &str = "\x1b[38;5;208m";
/// love.
pub const BLUE: &str = "\x1b[38;5;75m";
pub const END: &str = "\x1b[0m";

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

/// `**bold**` and `code`. What isn't closed yet stays as it is written.
fn inline(s: &str, base: &'static str) -> Styled {
    let mut out: Styled = Vec::with_capacity(s.len());
    let mut rest = s;
    while let Some(c) = rest.chars().next() {
        let marked = [("**", BOLD), ("`", CODE)].into_iter().find_map(|(m, style)| {
            let inside = rest.strip_prefix(m)?;
            let end = inside.find(m).filter(|e| *e > 0)?;
            Some((&inside[..end], &inside[end + m.len()..], style))
        });
        match marked {
            Some((inside, after, style)) => {
                out.extend(inside.chars().filter(|c| style == CODE || *c != '`').map(|c| (c, style)));
                rest = after;
            }
            None => {
                out.push((c, base));
                rest = &rest[c.len_utf8()..];
            }
        }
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

/// One line of an answer as rows. `code`: whether it stands in a code block,
/// which the line itself can open or close.
pub fn markdown(line: &str, room: usize, code: &mut bool) -> Vec<String> {
    let bare = line.trim_start();
    if bare.starts_with("```") {
        *code = !*code;
        return vec![];
    }
    if *code {
        // As it is, so it can be copied: the terminal folds it.
        return vec![format!("  {CODE}{line}{END}")];
    }
    if let Some(head) = bare.strip_prefix('#').map(|h| h.trim_start_matches('#')).filter(|h| h.starts_with(' ')) {
        return fold(&inline(head.trim(), BOLD), room).iter().map(set).collect();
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

/// A diff in the colours people know.
pub fn diff(d: &str) -> Vec<String> {
    d.lines()
        .map(|l| match l.as_bytes().first() {
            _ if l.starts_with("+++") || l.starts_with("---") => format!("{BOLD}{l}{END}"),
            Some(b'+') => format!("{GREEN}{l}{END}"),
            Some(b'-') => format!("{RED}{l}{END}"),
            Some(b'@') => format!("{DIM}{l}{END}"),
            _ => l.to_owned(),
        })
        .collect()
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

//! The clipboard and pictures: what you paste, drop, or take with you.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;

use crate::told::{Shown, Told};

/// The biggest picture that is sent. Providers take 5 MB, written as text.
const MOST: usize = 3_700_000;

fn out(cmd: &str, args: &[&str]) -> Option<Vec<u8>> {
    let o = Command::new(cmd).args(args).stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
    (o.status.success() && !o.stdout.is_empty()).then_some(o.stdout)
}

/// Copies text: with the Mac's own tool, else through the terminal (OSC 52),
/// which also reaches you from a server far away.
pub fn copy(text: &str) {
    if cfg!(target_os = "macos") && std::env::var_os("SSH_CONNECTION").is_none() {
        let done = Command::new("/usr/bin/pbcopy").env("LC_CTYPE", "UTF-8").stdin(Stdio::piped()).spawn().and_then(|mut c| {
            if let Some(mut p) = c.stdin.take() {
                p.write_all(text.as_bytes())?;
            }
            c.wait()
        });
        if done.is_ok_and(|s| s.success()) {
            return;
        }
    }
    let mut term = std::io::stdout().lock();
    let _ = write!(term, "\x1b]52;c;{}\x07", STANDARD.encode(text)).and_then(|()| term.flush());
}

/// What is in the clipboard: a picture, or else its text.
pub fn paste() -> Told {
    let nothing = || Told::Toast("There is nothing to paste.".into());
    if cfg!(target_os = "macos") {
        let file = std::env::temp_dir().join(format!("love-{}.png", std::process::id()));
        let _ = std::fs::remove_file(&file);
        let to = format!("set f to open for access POSIX file \"{}\" with write permission", file.display());
        let got = out("/usr/bin/osascript", &["-e", "set p to (the clipboard as «class PNGf»)", "-e", &to, "-e", "write p to f", "-e", "close access f", "-e", "return 1"]);
        let bytes = got.and_then(|_| std::fs::read(&file).ok());
        let _ = std::fs::remove_file(&file);
        return match bytes {
            Some(b) => picture("picture.png", b),
            None => out("/usr/bin/pbpaste", &[]).map_or_else(nothing, |t| Told::Pasted(String::from_utf8_lossy(&t).into_owned())),
        };
    }
    let png = || out("wl-paste", &["--type", "image/png"]).or_else(|| out("xclip", &["-selection", "clipboard", "-t", "image/png", "-o"]));
    let text = || out("wl-paste", &["--no-newline"]).or_else(|| out("xclip", &["-selection", "clipboard", "-o"]));
    match png() {
        Some(b) if kind(&b).is_some() => picture("picture.png", b),
        _ => text().map_or_else(nothing, |t| Told::Pasted(String::from_utf8_lossy(&t).into_owned())),
    }
}

/// What a file is, by how it begins.
fn kind(b: &[u8]) -> Option<&'static str> {
    match b {
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [b'G', b'I', b'F', b'8', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => None,
    }
}

fn size(b: &[u8], mime: &str) -> Option<(u32, u32)> {
    let be = |i: usize| b.get(i..i + 2).map(|x| u32::from(u16::from_be_bytes([x[0], x[1]])));
    match mime {
        "image/png" => Some((be(16)? << 16 | be(18)?, be(20)? << 16 | be(22)?)),
        "image/gif" => b.get(6..10).map(|x| (u32::from(u16::from_le_bytes([x[0], x[1]])), u32::from(u16::from_le_bytes([x[2], x[3]])))),
        "image/jpeg" => {
            let mut i = 2;
            while *b.get(i)? == 0xff {
                let mark = *b.get(i + 1)?;
                // The frame header holds the size.
                if matches!(mark, 0xc0..=0xcf) && !matches!(mark, 0xc4 | 0xc8 | 0xcc) {
                    return Some((be(i + 7)?, be(i + 5)?));
                }
                i += 2 + be(i + 2)? as usize;
            }
            None
        }
        _ => None,
    }
}

fn picture(name: &str, bytes: Vec<u8>) -> Told {
    let Some(mime) = kind(&bytes) else { return Told::Toast("I can look at PNG, JPEG, GIF and WebP.".into()) };
    if bytes.len() > MOST {
        return Told::Toast("That picture is too big. Up to 3.5 MB works.".into());
    }
    Told::Picture(Shown { name: name.to_owned(), mime, size: size(&bytes, mime), bytes: Arc::new(bytes) })
}

/// The files a terminal wrote down when they were dropped on it: whole
/// paths, quoted or with their spaces escaped. None: it is text.
pub fn dropped(text: &str) -> Option<Vec<PathBuf>> {
    let text = text.trim();
    if text.len() > 4096 || text.contains('\n') || !text.starts_with(['/', '~', '\'', '"', 'f']) {
        return None;
    }
    let (mut all, mut one, mut quote, mut chars) = (vec![], String::new(), None, text.chars());
    while let Some(c) = chars.next() {
        match (c, quote) {
            ('\\', None) => one.extend(chars.next()),
            ('\'' | '"', None) => quote = Some(c),
            (c, Some(q)) if c == q => quote = None,
            (' ', None) => all.push(std::mem::take(&mut one)),
            (c, _) => one.push(c),
        }
    }
    all.push(one);
    let found: Vec<PathBuf> = all.iter().filter(|p| !p.is_empty()).map(|p| if let Some(u) = p.strip_prefix("file://") { PathBuf::from(u) } else if let Some(h) = p.strip_prefix("~/") { crate::config::home().join(h) } else { PathBuf::from(p) }).collect();
    (!found.is_empty() && found.iter().all(|p| p.is_absolute() && p.is_file())).then_some(found)
}

/// Whether a dropped file is a picture; it is read, then.
pub fn read(path: &Path) -> Option<Told> {
    use std::io::Read as _;
    let mut head = [0u8; 12];
    std::fs::File::open(path).ok()?.read_exact(&mut head).ok()?;
    kind(&head)?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if std::fs::metadata(path).ok()?.len() as usize > MOST {
        return Some(Told::Toast("That picture is too big. Up to 3.5 MB works.".into()));
    }
    Some(picture(&name, std::fs::read(path).ok()?))
}

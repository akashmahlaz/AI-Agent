//! How the agent changes files: patches and exact replacements.
//!
//! A patch is placed by its text, never by its line numbers alone: models
//! often count lines wrong, and a patch put on the wrong lines breaks a file
//! without anyone noticing. Each hunk's old lines must be in the file, first
//! exactly, then ignoring trailing space, then ignoring indentation. When
//! they aren't, nothing is written and the error shows what the file has
//! there now, so the next try can be right without reading it again.
//!
//! Two formats are read: unified diffs, and the `*** Begin Patch` format
//! some models are trained on.

use std::collections::HashMap;

use anyhow::{Context, Result, bail};

use super::tools::Workspace;

#[derive(Debug, PartialEq)]
enum Op {
    Keep(String),
    Add(String),
    Remove(String),
}

#[derive(Debug, Default)]
struct Hunk {
    /// The line the header names, from 1.
    start: Option<usize>,
    /// A line to find first (`@@ fn main`), in the second format.
    anchor: Option<String>,
    ops: Vec<Op>,
}

#[derive(Debug, PartialEq)]
enum Kind {
    Create,
    Delete,
    Update,
}

#[derive(Debug)]
struct FilePatch {
    path: String,
    /// Where the file moves to, when the patch renames it.
    to: Option<String>,
    kind: Kind,
    hunks: Vec<Hunk>,
}

/// What one edit did to one file.
#[derive(Debug, Clone)]
pub struct Change {
    pub path: String,
    pub added: usize,
    pub removed: usize,
    /// The change as a unified diff, for people.
    pub diff: String,
}

const MAX_DIFF: usize = 60_000;

pub fn change(path: &str, before: &str, after: &str) -> Change {
    let d = similar::TextDiff::from_lines(before, after);
    let (mut added, mut removed) = (0, 0);
    for c in d.iter_all_changes() {
        match c.tag() {
            similar::ChangeTag::Insert => added += 1,
            similar::ChangeTag::Delete => removed += 1,
            similar::ChangeTag::Equal => {}
        }
    }
    let mut diff = d.unified_diff().context_radius(3).header(&format!("a/{path}"), &format!("b/{path}")).to_string();
    if diff.len() > MAX_DIFF {
        let mut cut = MAX_DIFF;
        while !diff.is_char_boundary(cut) {
            cut -= 1;
        }
        diff.truncate(cut);
        diff.push_str("\n… (cut)");
    }
    Change { path: path.to_owned(), added, removed, diff }
}

/// Applies a patch to the workspace: all of it, or none of it.
pub async fn apply_patch(ws: &Workspace, text: &str) -> Result<Vec<Change>> {
    let files = parse(text)?;
    // What each path will hold: None once it is deleted. A path the patch
    // touches twice builds on its own first change.
    let mut next: HashMap<String, Option<String>> = HashMap::new();
    let mut order: Vec<(String, String)> = Vec::new();
    for f in &files {
        let path = ws.resolve(&f.path)?;
        let current = match next.get(&f.path) {
            Some(c) => c.clone(),
            None => match tokio::fs::read_to_string(&path).await {
                Ok(t) => Some(t),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                Err(e) => return Err(e).with_context(|| format!("reading {}", f.path)),
            },
        };
        let before = current.clone().unwrap_or_default();
        let after = match (&f.kind, current) {
            (Kind::Create, Some(c)) if !c.is_empty() => bail!("{} already exists; patch it as an existing file, or replace it with write_file. Nothing was changed.", f.path),
            (Kind::Create, _) => {
                let mut out = String::new();
                for op in f.hunks.iter().flat_map(|h| &h.ops) {
                    if let Op::Add(l) | Op::Keep(l) = op {
                        out.push_str(l);
                        out.push('\n');
                    }
                }
                Some(out)
            }
            (_, None) => bail!("{} doesn't exist in the workspace. Nothing was changed.", f.path),
            (Kind::Delete, _) => None,
            (Kind::Update, Some(c)) => Some(apply_hunks(&f.path, &c, &f.hunks)?),
        };
        if !order.iter().any(|(p, _)| p == &f.path) {
            order.push((f.path.clone(), before));
        }
        match &f.to {
            Some(to) => {
                let target = ws.resolve(to)?;
                if target.exists() && !next.contains_key(to) {
                    bail!("{to} already exists, so {} can't be moved there. Nothing was changed.", f.path);
                }
                order.push((to.clone(), String::new()));
                next.insert(f.path.clone(), None);
                next.insert(to.clone(), after);
            }
            None => {
                next.insert(f.path.clone(), after);
            }
        }
    }
    let mut changes = Vec::new();
    for (rel, before) in order {
        let path = ws.resolve(&rel)?;
        let after = next.get(&rel).cloned().flatten();
        match &after {
            Some(text) => {
                if let Some(dir) = path.parent() {
                    tokio::fs::create_dir_all(dir).await.with_context(|| format!("creating the folder of {rel}"))?;
                }
                tokio::fs::write(&path, text).await.with_context(|| format!("writing {rel}"))?;
            }
            None => tokio::fs::remove_file(&path).await.with_context(|| format!("removing {rel}"))?,
        }
        changes.push(change(&rel, &before, after.as_deref().unwrap_or("")));
    }
    Ok(changes)
}

/// Replaces `old` with `new` in one file. `old` must be there once, unless
/// `all` is set.
pub async fn replace(ws: &Workspace, rel: &str, old: &str, new: &str, all: bool) -> Result<Change> {
    let path = ws.resolve(rel)?;
    let before = match tokio::fs::read_to_string(&path).await {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => bail!("{rel} doesn't exist; make a new file with write_file"),
        Err(e) => return Err(e).with_context(|| format!("reading {rel}")),
    };
    let after = replaced(rel, &before, old, new, all)?;
    tokio::fs::write(&path, &after).await.with_context(|| format!("writing {rel}"))?;
    Ok(change(rel, &before, &after))
}

fn replaced(rel: &str, text: &str, old: &str, new: &str, all: bool) -> Result<String> {
    if old.is_empty() {
        bail!("old_text is empty; give the exact text to replace");
    }
    if old == new {
        bail!("old_text and new_text are the same, so there is nothing to change");
    }
    // A file with Windows line ends is matched with them.
    let crlf = text.contains("\r\n") && !old.contains("\r\n");
    let (old, new) = if crlf { (old.replace('\n', "\r\n"), new.replace("\r\n", "\n").replace('\n', "\r\n")) } else { (old.to_owned(), new.to_owned()) };
    let at: Vec<usize> = text.match_indices(old.as_str()).map(|(i, _)| i).collect();
    match at.len() {
        1 => return Ok(text.replacen(&old, &new, 1)),
        0 => {}
        _ if all => return Ok(text.replace(&old, &new)),
        n => {
            let lines: Vec<String> = at.iter().take(8).map(|i| (text[..*i].matches('\n').count() + 1).to_string()).collect();
            bail!("old_text is in {rel} {n} times (lines {}). Add lines around it so it matches one place, or set replace_all. Nothing was changed.", lines.join(", "));
        }
    }
    // Not there to the letter: whole lines, forgiving about spaces.
    let ops = |s: &str, f: fn(String) -> Op| s.trim_matches('\n').lines().map(|l| f(l.to_owned())).collect::<Vec<_>>();
    let mut h = Hunk { ops: ops(&old, Op::Remove), ..Default::default() };
    if !new.trim().is_empty() {
        h.ops.extend(ops(&new, Op::Add));
    }
    let file = split(text);
    let wanted = old_side(&h);
    if places(&file, &wanted).map(|(p, _)| p.len()).unwrap_or(0) > 1 {
        bail!("old_text doesn't match {rel} exactly and is close to several places in it. Copy the lines as they are in the file. Nothing was changed.");
    }
    apply_hunks(rel, text, &[h])
}

/// The files a patch names, for people and for the shared thread. Works on a
/// patch that is still being written.
pub fn paths(patch: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for l in patch.lines() {
        let p = l.strip_prefix("+++ ").map(clean_path).or_else(|| ["*** Update File:", "*** Add File:", "*** Delete File:"].iter().find_map(|h| l.strip_prefix(h)).map(|p| p.trim().to_owned()));
        if let Some(p) = p.filter(|p| !p.is_empty() && p != "/dev/null" && !out.contains(p)) {
            out.push(p);
        }
    }
    out
}

// ── Reading a patch ────────────────────────────────────────────────────

fn parse(text: &str) -> Result<Vec<FilePatch>> {
    let files = if text.lines().any(|l| l.starts_with("*** Update File:") || l.starts_with("*** Add File:") || l.starts_with("*** Delete File:")) {
        parse_envelope(text)?
    } else {
        parse_unified(text)?
    };
    if files.is_empty() {
        bail!("no file changes found in the patch. Start each file with `--- a/path` and `+++ b/path`, or use edit_file.");
    }
    if let Some(f) = files.iter().find(|f| f.kind == Kind::Update && f.to.is_none() && f.hunks.is_empty()) {
        bail!("the patch for {} has no `@@` part. Nothing was changed.", f.path);
    }
    Ok(files)
}

fn clean_path(p: &str) -> String {
    let p = p.split('\t').next().unwrap_or(p).trim().trim_matches('"');
    p.strip_prefix("a/").or_else(|| p.strip_prefix("b/")).unwrap_or(p).to_owned()
}

/// One line of a hunk. A line with no mark is context whose leading space
/// the model left out.
fn op(line: &str) -> Op {
    match line.as_bytes().first() {
        Some(b'+') => Op::Add(line[1..].to_owned()),
        Some(b'-') => Op::Remove(line[1..].to_owned()),
        Some(b' ') => Op::Keep(line[1..].to_owned()),
        _ => Op::Keep(line.to_owned()),
    }
}

fn parse_unified(text: &str) -> Result<Vec<FilePatch>> {
    let lines: Vec<&str> = text.trim_end().split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect();
    let mut files: Vec<FilePatch> = Vec::new();
    let mut in_hunk = false;
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        // A header is the two lines together: a removed "-- note" line also
        // starts with "--- ".
        if line.starts_with("--- ") && lines.get(i + 1).is_some_and(|n| n.starts_with("+++ ")) {
            let (from, to) = (line[4..].trim(), lines[i + 1][4..].trim());
            let (from_null, to_null) = (from.starts_with("/dev/null"), to.starts_with("/dev/null"));
            let (from, to) = (clean_path(from), clean_path(to));
            files.push(match (from_null, to_null) {
                (true, true) => bail!("a file in the patch goes from /dev/null to /dev/null"),
                (true, false) => FilePatch { path: to, to: None, kind: Kind::Create, hunks: vec![] },
                (false, true) => FilePatch { path: from, to: None, kind: Kind::Delete, hunks: vec![] },
                (false, false) => FilePatch { to: (from != to).then(|| to.clone()), path: from, kind: Kind::Update, hunks: vec![] },
            });
            in_hunk = false;
            i += 2;
            continue;
        }
        if line.starts_with("@@") {
            let Some(f) = files.last_mut() else { bail!("the patch has an `@@` part before any `+++ b/path` line") };
            f.hunks.push(Hunk { start: header_start(line), ..Default::default() });
            in_hunk = true;
        } else if line.starts_with("diff --git ") || (line.starts_with("index ") && !in_hunk) {
            in_hunk = false;
        } else if in_hunk && !line.starts_with("\\ No newline") && !line.starts_with("```") {
            if let Some(h) = files.last_mut().and_then(|f| f.hunks.last_mut()) {
                h.ops.push(op(line));
            }
        }
        i += 1;
    }
    Ok(files)
}

/// The old start line in `@@ -12,7 +12,8 @@`.
fn header_start(line: &str) -> Option<usize> {
    let rest = line.trim_start_matches('@').trim_start().strip_prefix('-')?;
    rest.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()
}

fn parse_envelope(text: &str) -> Result<Vec<FilePatch>> {
    let mut files: Vec<FilePatch> = Vec::new();
    for raw in text.trim_end().split('\n') {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        let head = |p: &str| line.strip_prefix(p).map(|r| r.trim().to_owned());
        if let Some(path) = head("*** Update File:") {
            files.push(FilePatch { path, to: None, kind: Kind::Update, hunks: vec![] });
        } else if let Some(path) = head("*** Add File:") {
            files.push(FilePatch { path, to: None, kind: Kind::Create, hunks: vec![Hunk::default()] });
        } else if let Some(path) = head("*** Delete File:") {
            files.push(FilePatch { path, to: None, kind: Kind::Delete, hunks: vec![] });
        } else if let Some(to) = head("*** Move to:") {
            if let Some(f) = files.last_mut() {
                f.to = Some(to);
            }
        } else if line.starts_with("*** ") {
            // Begin Patch, End Patch, End of File.
        } else if let Some(f) = files.last_mut() {
            if line.starts_with("@@") && f.kind == Kind::Update {
                let anchor = line.trim_matches('@').trim();
                let start = header_start(line);
                f.hunks.push(Hunk { start, anchor: (start.is_none() && !anchor.is_empty()).then(|| anchor.to_owned()), ops: vec![] });
            } else if f.kind != Kind::Delete {
                if f.hunks.is_empty() {
                    f.hunks.push(Hunk::default());
                }
                if let Some(h) = f.hunks.last_mut() {
                    h.ops.push(op(line));
                }
            }
        }
    }
    Ok(files)
}

// ── Placing a hunk ─────────────────────────────────────────────────────

/// A file's lines, each with its own line end.
fn split(text: &str) -> Vec<&str> {
    text.split_inclusive('\n').collect()
}

fn bare(line: &str) -> &str {
    line.trim_end_matches(['\n', '\r'])
}

fn old_side(h: &Hunk) -> Vec<&str> {
    h.ops
        .iter()
        .filter_map(|o| match o {
            Op::Keep(l) | Op::Remove(l) => Some(l.as_str()),
            Op::Add(_) => None,
        })
        .collect()
}

/// Every place the lines are in the file, by the strictest rule that finds
/// any, and whether that rule ignored indentation.
fn places(file: &[&str], wanted: &[&str]) -> Option<(Vec<usize>, bool)> {
    if wanted.is_empty() || wanted.len() > file.len() || wanted.iter().all(|l| l.trim().is_empty()) {
        return None;
    }
    let rules: [(fn(&str, &str) -> bool, bool); 3] = [
        (|a, b| a == b, false),
        (|a, b| a.trim_end() == b.trim_end(), false),
        (|a, b| a.trim() == b.trim(), true),
    ];
    for (same, loose) in rules {
        let found: Vec<usize> = (0..=file.len() - wanted.len()).filter(|&i| wanted.iter().enumerate().all(|(k, w)| same(bare(file[i + k]), w))).collect();
        if !found.is_empty() {
            return Some((found, loose));
        }
    }
    None
}

fn indent(line: &str) -> &str {
    &line[..line.len() - line.trim_start().len()]
}

fn apply_hunks(rel: &str, text: &str, hunks: &[Hunk]) -> Result<String> {
    let file = split(text);
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut out = String::with_capacity(text.len() + 256);
    let mut cursor = 0usize;
    // How far earlier hunks were from where their headers said.
    let mut drift = 0isize;
    for (n, h) in hunks.iter().enumerate() {
        let floor = match &h.anchor {
            Some(a) => file[cursor..].iter().position(|l| l.trim() == a || l.trim().contains(a.as_str())).map(|p| cursor + p).unwrap_or(cursor),
            None => cursor,
        };
        let mut ops: &[Op] = &h.ops;
        // Blank lines a model leaves around a hunk aren't part of it.
        let mut found = None;
        loop {
            let wanted: Vec<&str> = ops
                .iter()
                .filter_map(|o| match o {
                    Op::Keep(l) | Op::Remove(l) => Some(l.as_str()),
                    Op::Add(_) => None,
                })
                .collect();
            if wanted.is_empty() {
                // Only new lines: after the line the header names, or at the end.
                let at = match h.start {
                    Some(s) => (s as isize + drift).clamp(cursor as isize, file.len() as isize) as usize,
                    None if h.anchor.is_some() => (floor + 1).min(file.len()),
                    None => file.len(),
                };
                found = Some((at, false));
                break;
            }
            if let Some((spots, loose)) = places(&file[floor..], &wanted) {
                let spots: Vec<usize> = spots.into_iter().map(|p| p + floor).collect();
                let at = match h.start {
                    Some(s) => {
                        let want = s as isize - 1 + drift;
                        spots.iter().copied().min_by_key(|p| (*p as isize - want).abs()).unwrap_or(spots[0])
                    }
                    None if spots.len() > 1 && h.anchor.is_none() && hunks.len() == 1 => {
                        let lines: Vec<String> = spots.iter().take(8).map(|p| (p + 1).to_string()).collect();
                        bail!("the lines to change are in {rel} {} times (lines {}). Add more context lines, or use line numbers in the `@@` header. Nothing was changed.", spots.len(), lines.join(", "));
                    }
                    None => spots[0],
                };
                found = Some((at, loose));
                break;
            }
            match ops {
                [rest @ .., Op::Keep(l)] if l.trim().is_empty() => ops = rest,
                [Op::Keep(l), rest @ ..] if l.trim().is_empty() => ops = rest,
                _ => break,
            }
        }
        let Some((at, loose)) = found else {
            bail!("{}", not_found(rel, &file, h, n, hunks.len()));
        };
        if let Some(s) = h.start {
            drift = at as isize - (s as isize - 1);
        }
        // Matched without its indentation: new lines get the file's.
        let shift: Option<(String, String)> = loose
            .then(|| {
                let first = ops.iter().filter_map(|o| if let Op::Keep(l) | Op::Remove(l) = o { Some(l.as_str()) } else { None }).enumerate().find(|(_, l)| !l.trim().is_empty())?;
                Some((indent(first.1).to_owned(), indent(bare(file[at + first.0])).to_owned()))
            })
            .flatten();
        for l in &file[cursor..at] {
            out.push_str(l);
        }
        cursor = at;
        for o in ops {
            match o {
                Op::Keep(_) => {
                    out.push_str(file[cursor]);
                    cursor += 1;
                }
                Op::Remove(_) => cursor += 1,
                Op::Add(l) => {
                    if !out.is_empty() && !out.ends_with('\n') {
                        out.push_str(eol);
                    }
                    match &shift {
                        Some((from, to)) if !l.trim().is_empty() => match l.strip_prefix(from.as_str()) {
                            Some(rest) => {
                                out.push_str(to);
                                out.push_str(rest);
                            }
                            None => out.push_str(l),
                        },
                        _ => out.push_str(l),
                    }
                    out.push_str(eol);
                }
            }
        }
    }
    let ended = text.is_empty() || text.ends_with('\n');
    let rest = &file[cursor..];
    if !rest.is_empty() && !out.is_empty() && !out.ends_with('\n') {
        out.push_str(eol);
    }
    for l in rest {
        out.push_str(l);
    }
    // A file with no line end on its last line keeps it that way.
    if !ended && rest.is_empty() && out.ends_with('\n') {
        out.truncate(out.trim_end_matches(['\n', '\r']).len());
    }
    Ok(out)
}

/// Says which lines weren't found and shows the closest part of the file.
fn not_found(rel: &str, file: &[&str], h: &Hunk, n: usize, of: usize) -> String {
    let wanted = old_side(h);
    let part = if of > 1 { format!("part {} of {of} for {rel}", n + 1) } else { format!("the change to {rel}") };
    let mut best = (0usize, h.start.map(|s| s.saturating_sub(1)).unwrap_or(0).min(file.len().saturating_sub(1)));
    if file.len() * wanted.len() < 20_000_000 {
        for i in 0..file.len() {
            let score = wanted.iter().enumerate().filter(|(k, w)| !w.trim().is_empty() && file.get(i + k).is_some_and(|l| l.trim() == w.trim())).count();
            if score > best.0 {
                best = (score, i);
            }
        }
    }
    let missing = wanted
        .iter()
        .find(|w| !w.trim().is_empty() && !file.iter().any(|l| l.trim() == w.trim()))
        .map(|w| format!(" This line isn't in the file: `{}`.", w.trim().chars().take(160).collect::<String>()))
        .unwrap_or_default();
    let from = best.1.saturating_sub(3);
    let to = (best.1 + wanted.len() + 3).min(from + 40).min(file.len());
    let now: String = file[from..to].iter().map(|l| format!("{}\n", bare(l).chars().take(240).collect::<String>())).collect();
    format!("{part} doesn't match the file, so nothing was changed.{missing} Lines {}-{} of {rel} are now:\n{now}", from + 1, to)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(text: &str, patch: &str) -> Result<String> {
        let f = parse(patch)?;
        apply_hunks(&f[0].path, text, &f[0].hunks)
    }

    #[test]
    fn a_patch_with_wrong_line_numbers_lands_on_its_text() {
        let file = "a\nb\nc\nd\ne\nf\ng\nh\n";
        let p = "--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n e\n-f\n+F\n g\n";
        assert_eq!(one(file, p).unwrap(), "a\nb\nc\nd\ne\nF\ng\nh\n");
    }

    #[test]
    fn a_patch_that_does_not_match_changes_nothing_and_shows_the_file() {
        let e = one("fn a() {\n    one();\n}\n", "--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n fn a() {\n-    two();\n+    three();\n }\n").unwrap_err().to_string();
        assert!(e.contains("nothing was changed") && e.contains("two();") && e.contains("    one();"), "{e}");
    }

    #[test]
    fn the_nearest_of_equal_places_wins() {
        let file = "x\ny\n1\n2\n3\n4\nx\ny\n";
        let p = "--- a/x\n+++ b/x\n@@ -7,2 +7,2 @@\n x\n-y\n+z\n";
        assert_eq!(one(file, p).unwrap(), "x\ny\n1\n2\n3\n4\nx\nz\n");
    }

    #[test]
    fn several_hunks_keep_their_order() {
        let file = "a\nb\nc\nd\ne\nf\n";
        let p = "--- a/x\n+++ b/x\n@@ -1,2 +1,3 @@\n a\n+a2\n b\n@@ -5,2 +6,1 @@\n-e\n f\n";
        assert_eq!(one(file, p).unwrap(), "a\na2\nb\nc\nd\nf\n");
    }

    #[test]
    fn indentation_the_model_got_wrong_follows_the_file() {
        let file = "class A:\n    def f(self):\n        return 1\n";
        let p = "--- a/x\n+++ b/x\n@@ -2,2 +2,3 @@\n def f(self):\n-    return 1\n+    x = 2\n+    return x\n";
        assert_eq!(one(file, p).unwrap(), "class A:\n    def f(self):\n        x = 2\n        return x\n");
    }

    #[test]
    fn windows_line_ends_and_a_missing_last_one_are_kept() {
        assert_eq!(one("a\r\nb\r\n", "--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n").unwrap(), "a\r\nc\r\n");
        assert_eq!(one("a\nb", "--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n").unwrap(), "a\nc");
        assert_eq!(one("a\nb", "--- a/x\n+++ b/x\n@@ -1,1 +1,2 @@\n a\n+n\n b\n").unwrap(), "a\nn\nb");
    }

    #[test]
    fn removed_lines_that_look_like_headers_are_lines() {
        let file = "select 1;\n-- note\nselect 2;\n";
        let p = "--- a/q.sql\n+++ b/q.sql\n@@ -1,3 +1,2 @@\n select 1;\n--- note\n select 2;\n";
        assert_eq!(one(file, p).unwrap(), "select 1;\nselect 2;\n");
    }

    #[test]
    fn blank_lines_around_a_hunk_are_forgiven() {
        assert_eq!(one("a\nb\n", "--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n\n\n--- a/y\n+++ b/y\n@@ -1 +1 @@\n-q\n+r\n").unwrap(), "a\nc\n");
    }

    #[test]
    fn the_begin_patch_format_is_read() {
        let p = "*** Begin Patch\n*** Update File: src/a.rs\n@@ fn two\n-    1\n+    2\n*** Add File: b.txt\n+hello\n*** Delete File: c.txt\n*** End Patch";
        let f = parse(p).unwrap();
        assert_eq!((f.len(), &f[1].kind, &f[2].kind), (3, &Kind::Create, &Kind::Delete));
        assert_eq!(apply_hunks("a", "fn one {\n    1\n}\nfn two {\n    1\n}\n", &f[0].hunks).unwrap(), "fn one {\n    1\n}\nfn two {\n    2\n}\n");
    }

    #[test]
    fn a_replacement_needs_one_place() {
        assert_eq!(replaced("x", "a b c", "b", "B", false).unwrap(), "a B c");
        assert_eq!(replaced("x", "b b", "b", "B", true).unwrap(), "B B");
        let e = replaced("x", "b\nb\n", "b", "B", false).unwrap_err().to_string();
        assert!(e.contains("2 times (lines 1, 2)"), "{e}");
        assert_eq!(replaced("x", "  if a:\n    b\n", "if a:\n  b", "if a:\n  c", false).unwrap(), "  if a:\n    c\n");
        assert!(replaced("x", "a\n", "zzz", "y", false).unwrap_err().to_string().contains("nothing was changed"));
        assert_eq!(replaced("x", "a\r\nb\r\n", "a\nb", "a\nc", false).unwrap(), "a\r\nc\r\n");
    }

    #[tokio::test]
    async fn a_patch_over_two_files_is_all_or_nothing() {
        let root = std::env::temp_dir().join(format!("edit-{}", uuid::Uuid::now_v7()));
        let ws = Workspace::new(root.clone()).unwrap();
        std::fs::write(root.join("a"), "1\n").unwrap();
        std::fs::write(root.join("b"), "1\n").unwrap();
        let bad = "--- a/a\n+++ b/a\n@@ -1 +1 @@\n-1\n+2\n--- a/b\n+++ b/b\n@@ -1 +1 @@\n-9\n+2\n";
        assert!(apply_patch(&ws, bad).await.is_err());
        assert_eq!(std::fs::read_to_string(root.join("a")).unwrap(), "1\n");
        let good = "--- a/a\n+++ /dev/null\n@@ -1 +0,0 @@\n-1\n--- a/b\n+++ b/sub/c\n@@ -1 +1 @@\n-1\n+2\n--- /dev/null\n+++ b/d\n@@ -0,0 +1 @@\n+new\n";
        let done = apply_patch(&ws, good).await.unwrap();
        assert_eq!(done.len(), 4);
        assert!(!root.join("a").exists() && !root.join("b").exists());
        assert_eq!(std::fs::read_to_string(root.join("sub/c")).unwrap(), "2\n");
        assert_eq!(std::fs::read_to_string(root.join("d")).unwrap(), "new\n");
        std::fs::remove_dir_all(root).ok();
    }
}

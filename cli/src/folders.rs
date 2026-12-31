//! Which projects there are, for a love that was opened outside of one.

use std::path::{Path, PathBuf};

/// What isn't a project of yours, right in your home folder. macOS asks before
/// a program looks into some of these, so love looks only when told to.
const NOT: [&str; 11] = ["Applications", "Desktop", "Documents", "Downloads", "Library", "Movies", "Music", "Pictures", "Public", "Templates", "Videos"];

#[derive(Debug, PartialEq)]
pub enum Choice {
    /// Worked in before.
    Before(PathBuf),
    There(PathBuf),
    New(PathBuf),
}

impl Choice {
    pub fn path(&self) -> &Path {
        let (Choice::Before(p) | Choice::There(p) | Choice::New(p)) = self;
        p
    }
}

/// Too much to work in: it holds everything you have, your keys too.
pub fn too_wide(folder: &Path, home: &Path) -> bool {
    home.starts_with(folder)
}

/// A folder as it is written from home.
pub fn short(p: &Path, home: &Path) -> String {
    p.strip_prefix(home).map_or_else(|_| p.display().to_string(), |r| format!("~/{}", r.display()))
}

/// The folders in a folder, by name, without the hidden ones.
fn inside(p: &Path) -> Vec<PathBuf> {
    let mut all: Vec<PathBuf> = std::fs::read_dir(p)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    all.sort_by_key(|p| p.to_string_lossy().to_lowercase());
    all
}

/// Where the words point: from home, unless they say otherwise.
fn meant(typed: &str, home: &Path) -> PathBuf {
    match typed.strip_prefix('~') {
        Some(rest) => home.join(rest.trim_start_matches('/')),
        None => home.join(typed),
    }
}

/// What there is to choose from, `before` being the projects worked in, the
/// last one first.
pub fn choices(home: &Path, before: &[PathBuf], typed: &str) -> Vec<Choice> {
    let typed = typed.trim();
    let known = |p: PathBuf| if before.contains(&p) { Choice::Before(p) } else { Choice::There(p) };
    let mut all: Vec<Choice> = Vec::new();
    let mut add = |c: Choice| {
        if !too_wide(c.path(), home) && all.iter().all(|a| a.path() != c.path()) {
            all.push(c);
        }
    };
    let own = || inside(home).into_iter().filter(|p| !NOT.iter().any(|n| p.ends_with(n)));
    if typed.is_empty() {
        before.iter().cloned().chain(own()).for_each(|p| add(known(p)));
        return all;
    }
    let path = meant(typed, home);
    let there = path.is_dir();
    if there {
        add(known(path.components().collect()));
    }
    let name = typed.rsplit('/').next().unwrap_or("").to_lowercase();
    let fits = |p: &PathBuf| p.file_name().is_some_and(|n| n.to_string_lossy().to_lowercase().contains(&name));
    if typed.contains('/') || typed == "~" {
        let within = if typed.ends_with('/') || typed == "~" { Some(path.as_path()) } else { path.parent() };
        let name_is = |p: &PathBuf| typed == "~" || fits(p);
        within.map(inside).unwrap_or_default().into_iter().filter(name_is).for_each(|p| add(known(p)));
    } else {
        before.iter().cloned().chain(own()).filter(fits).for_each(|p| add(known(p)));
    }
    if !path.exists() && !name.trim_matches('.').is_empty() {
        add(Choice::New(path));
    }
    all
}

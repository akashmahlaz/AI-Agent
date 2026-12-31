//! love opened at home, where every new terminal begins: it asks which
//! project you mean, and works in that one alone.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use crossterm::event::{self, Event, KeyCode, KeyEventKind, KeyModifiers};
use crossterm::terminal;

use crate::folders::{self, Choice};
use crate::input::Input;
use crate::pick::{Item, Kind, Pick};
use crate::term::Term;
use crate::text::{self, BOLD, CODE, DIM, END, RED};

fn list(home: &Path, before: &[PathBuf], typed: &str) -> Pick {
    let item = |c: Choice| {
        let (group, note) = match &c {
            Choice::Before(_) => ("Worked in before", ""),
            Choice::There(_) => ("Your folders", ""),
            Choice::New(_) => ("", "makes this folder"),
        };
        let name = text::plain(&folders::short(c.path(), home)).replace('\n', " ");
        // While you search, the kinds are mixed.
        Item { id: c.path().to_string_lossy().into_owned(), name, note: note.into(), asks: false, at: None, group: if typed.is_empty() { group } else { "" } }
    };
    Pick::new(Kind::Folder, "", folders::choices(home, before, typed).into_iter().map(item).collect())
}

fn enter(folder: &str) -> Result<PathBuf> {
    std::fs::create_dir_all(folder).with_context(|| format!("Can't make {folder}"))?;
    let folder = Path::new(folder).canonicalize()?;
    std::env::set_current_dir(&folder).with_context(|| format!("Can't open {}", folder.display()))?;
    Ok(folder)
}

/// Asks for the project and goes there. None: you left.
pub fn ask(home: &Path) -> Result<Option<PathBuf>> {
    let before = crate::session::folders();
    let mut term = Term::new(terminal::size()?);
    let (mut input, mut wrong) = (Input::default(), String::new());
    let mut pick = list(home, &before, "");
    let why = text::wrap("love works inside one folder, and this is your whole home.", term.cols.saturating_sub(3), DIM);
    let mut done = vec![String::new(), format!("  {BOLD}Which project?{END}")];
    done.extend(why.into_iter().map(|r| format!("  {r}")));
    done.push(String::new());
    loop {
        let room = term.cols.saturating_sub(3).min(110);
        let mut rows = if pick.any() { pick.rows(room, term.rows.saturating_sub(12)) } else { vec![format!("  {DIM}Write a name, and love makes the folder.{END}")] };
        if !wrong.is_empty() {
            rows.extend([String::new(), format!("  {RED}{}{END}", text::cut(&wrong, room))]);
        }
        let rule = format!("{DIM}{}{END}", "─".repeat(term.cols));
        let (typed, at) = input.rows(room, false);
        let mut bottom = vec![rule.clone()];
        bottom.extend(typed.iter().enumerate().map(|(i, r)| match (i, input.text.is_empty()) {
            (0, true) => format!("{CODE}❯{END} {DIM}Search, or name a new project{END}"),
            (0, _) => format!("{CODE}❯{END} {r}"),
            _ => format!("  {r}"),
        }));
        bottom.extend([rule, format!("  {DIM}{}{END}", text::cut("enter opens   tab looks inside   esc leaves", room))]);
        term.paint(&mut done, &[], &rows, &[], bottom, (at.0 + 1, at.1 + 2))?;

        let was = input.text.clone();
        match event::read()? {
            Event::Resize(c, r) => term.size(c, r),
            Event::Paste(s) => input.put(&text::plain(s.trim()).replace('\n', " ")),
            Event::Key(k) if k.kind != KeyEventKind::Release => {
                let ctrl = k.modifiers.contains(KeyModifiers::CONTROL);
                match k.code {
                    KeyCode::Char('c' | 'd') if ctrl => return leave(&mut term),
                    KeyCode::Esc if input.text.is_empty() => return leave(&mut term),
                    KeyCode::Esc => drop(input.take()),
                    KeyCode::Up => pick.step(false),
                    KeyCode::Down => pick.step(true),
                    KeyCode::Char('p') if ctrl => pick.step(false),
                    KeyCode::Char('n') if ctrl => pick.step(true),
                    KeyCode::Tab => {
                        if let Some(i) = pick.chosen() {
                            input.set(format!("{}/", i.name));
                        }
                    }
                    KeyCode::Enter => {
                        if let Some(i) = pick.chosen() {
                            match enter(&i.id) {
                                Ok(p) => {
                                    term.wipe()?;
                                    return Ok(Some(p));
                                }
                                Err(e) => wrong = format!("{e:#}"),
                            }
                        }
                    }
                    KeyCode::Left => input.left(),
                    KeyCode::Right => input.right(),
                    KeyCode::Home => input.home(),
                    KeyCode::End => input.end(),
                    KeyCode::Backspace => input.back(),
                    KeyCode::Delete => input.delete(),
                    KeyCode::Char('u') if ctrl => input.back_line(),
                    KeyCode::Char('w') if ctrl => input.back_word(),
                    KeyCode::Char(c) if !ctrl => input.put(c.encode_utf8(&mut [0; 4])),
                    _ => {}
                }
            }
            _ => {}
        }
        if input.text != was {
            wrong.clear();
            pick = list(home, &before, &input.text);
        }
    }
}

fn leave(term: &mut Term) -> Result<Option<PathBuf>> {
    term.wipe()?;
    Ok(None)
}

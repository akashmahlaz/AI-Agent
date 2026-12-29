//! `love`: a coding agent in your terminal. One window, two lights: the warm
//! one is you, the blue one is the agent.

mod agent;
mod clip;
mod cloud;
mod config;
mod keys;
mod letters;
mod light;
mod pictures;
mod providers;
mod reach;
mod screen;
mod told;
mod window;
mod world;

/// Names the shared sandbox file uses for the server's relay, which `love`
/// never starts.
mod env {
    pub mod proxy {
        pub const RELAY_ARG: &str = "__setup-relay";
        pub const SERVE_ARG: &str = "__serve-relay";
    }
}

use std::io::{self, IsTerminal, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use crossterm::event::{
    self, DisableBracketedPaste, DisableFocusChange, DisableMouseCapture, EnableBracketedPaste, EnableFocusChange, EnableMouseCapture, Event, KeyCode, KeyEvent, KeyEventKind, KeyModifiers, MouseButton, MouseEventKind,
};
use crossterm::{cursor, execute, terminal};

use config::Config;
use pictures::Pictures;
use reach::Reach;
use screen::{Depth, Screen};
use window::{Key, Window};

const HELP: &str = "\
love, a coding agent in your terminal

  love                open it in this folder
  love \"what to do\"   open it and begin
  love cloud          connect the cloud, for ctrl+g

  --light, --dark     choose the background (it follows your terminal)
  --still             no motion
  --version

Inside, / shows every command and @ points at a file. !command runs it
yourself. The first start brings you a model; /connect adds more.

Keys: enter begins · esc stops and goes on · shift+tab how freely it works
      tab the row under your line · ctrl+v a picture · alt+enter a new line
      ctrl+g sends the work to the cloud · ctrl+z undoes · ctrl+c leaves";

/// This computer's clock.
fn clock() -> libc::tm {
    // SAFETY: both calls only write to the values handed to them.
    unsafe {
        let now = libc::time(std::ptr::null_mut());
        let mut tm: libc::tm = std::mem::zeroed();
        libc::localtime_r(&now, &mut tm);
        tm
    }
}

pub fn hour() -> i32 {
    clock().tm_hour
}

/// The day, as in Dec 29.
pub fn today() -> String {
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let t = clock();
    format!("{} {}", MONTHS[t.tm_mon.clamp(0, 11) as usize], t.tm_mday)
}

fn var(k: &str) -> String {
    std::env::var(k).unwrap_or_default()
}

fn depth() -> Depth {
    let (color, term, program) = (var("COLORTERM"), var("TERM"), var("TERM_PROGRAM"));
    // Apple's Terminal has 24-bit colour from macOS 26 on.
    let apple = program == "Apple_Terminal" && var("TERM_PROGRAM_VERSION").split('.').next().and_then(|v| v.parse::<u32>().ok()).unwrap_or(0) >= 460;
    let known = ["direct", "truecolor", "ghostty", "kitty", "alacritty", "foot"].iter().any(|t| term.contains(t)) || matches!(program.as_str(), "iTerm.app" | "WezTerm" | "vscode" | "ghostty") || std::env::var_os("WT_SESSION").is_some();
    if matches!(color.as_str(), "truecolor" | "24bit") || known || apple { Depth::True } else { Depth::Few }
}

/// Whether pictures were laid over the window, to be taken away again.
static PICTURES: AtomicBool = AtomicBool::new(false);

/// Gives the terminal back as it was, whatever happens.
struct Stage;

impl Stage {
    fn enter() -> Result<Self> {
        terminal::enable_raw_mode()?;
        let stage = Stage;
        execute!(io::stdout(), terminal::EnterAlternateScreen, terminal::DisableLineWrap, cursor::Hide, EnableMouseCapture, EnableBracketedPaste, EnableFocusChange, terminal::SetTitle("love"))?;
        Ok(stage)
    }

    fn leave() {
        if PICTURES.load(Ordering::Relaxed) {
            let _ = io::stdout().write_all(pictures::gone());
        }
        let _ = execute!(io::stdout(), DisableFocusChange, DisableBracketedPaste, DisableMouseCapture, cursor::Show, terminal::EnableLineWrap, terminal::LeaveAlternateScreen);
        let _ = terminal::disable_raw_mode();
    }
}

impl Drop for Stage {
    fn drop(&mut self) {
        Self::leave();
    }
}

/// The folder's code around the first words: what was worked on last, and
/// all its files by name.
fn surroundings(root: &Path) -> (Vec<(String, String)>, Vec<String>) {
    const CODE: [&str; 34] = [
        "rs", "ts", "tsx", "js", "jsx", "mjs", "py", "go", "rb", "php", "java", "kt", "swift", "c", "h", "cc", "cpp", "hpp", "cs", "scala", "ex", "exs", "clj", "hs", "ml", "lua", "dart", "vue", "svelte", "css", "scss", "html", "sql", "sh",
    ];
    let mut all = Vec::new();
    let mut found = Vec::new();
    let walk = ignore::WalkBuilder::new(root).hidden(false).require_git(false).filter_entry(|e| e.file_name() != ".git" && e.file_name() != "node_modules").build();
    for e in walk.flatten().filter(|e| e.file_type().is_some_and(|t| t.is_file())).take(50_000) {
        all.push(e.path().strip_prefix(root).unwrap_or(e.path()).to_string_lossy().into_owned());
        let code = e.path().extension().and_then(|x| x.to_str()).is_some_and(|x| CODE.contains(&x));
        if let Some(m) = e.metadata().ok().filter(|m| code && (200..120_000).contains(&m.len())) {
            found.push((m.modified().ok(), e.into_path()));
        }
    }
    found.sort_by_key(|f| std::cmp::Reverse(f.0));
    let files = found.iter().filter_map(|(_, p)| Some((p.strip_prefix(root).ok()?.to_string_lossy().into_owned(), std::fs::read_to_string(p).ok()?))).take(9).collect();
    all.sort();
    (files, all)
}

fn key_of(k: KeyEvent) -> Option<Key> {
    let ctrl = k.modifiers.contains(KeyModifiers::CONTROL);
    let alt = k.modifiers.contains(KeyModifiers::ALT);
    Some(match k.code {
        KeyCode::Enter if alt || k.modifiers.contains(KeyModifiers::SHIFT) => Key::Char('\n'),
        KeyCode::Enter => Key::Enter,
        KeyCode::Esc => Key::Esc,
        KeyCode::Backspace if ctrl || alt => Key::Word,
        KeyCode::Backspace => Key::Back,
        KeyCode::Left => Key::Left,
        KeyCode::Right => Key::Right,
        KeyCode::Up => Key::Up,
        KeyCode::Down => Key::Down,
        KeyCode::Home => Key::Home,
        KeyCode::End => Key::End,
        KeyCode::Delete => Key::Del,
        KeyCode::BackTab => Key::Mode,
        KeyCode::Tab if k.modifiers.contains(KeyModifiers::SHIFT) => Key::Mode,
        KeyCode::Tab => Key::Tab,
        KeyCode::Char('a') if ctrl => Key::Home,
        KeyCode::Char('e') if ctrl => Key::End,
        KeyCode::Char('o') if ctrl => Key::Page,
        KeyCode::Char('v') if ctrl => Key::Paste,
        KeyCode::Char('g') if ctrl => Key::Cloud,
        KeyCode::Char('z') if ctrl => Key::Undo,
        KeyCode::Char('w') if ctrl => Key::Word,
        KeyCode::Char('u') if ctrl => Key::Clear,
        KeyCode::Char('j') if ctrl => Key::Char('\n'),
        KeyCode::Char(c) if !ctrl && !alt => Key::Char(c),
        _ => return None,
    })
}

fn run(config: Config, light: Option<bool>, still: bool, first: Option<String>) -> Result<()> {
    let root = std::env::current_dir()?.canonicalize()?;
    if root == config::home() || root.parent().is_none() {
        bail!("Open love inside a project: cd into its folder first.");
    }
    // Asked before the window opens, while the terminal still answers.
    let light = light.unwrap_or_else(|| matches!(terminal_colorsaurus::theme_mode(terminal_colorsaurus::QueryOptions::default()), Ok(terminal_colorsaurus::ThemeMode::Light)));

    let (wire, jobs) = told::Wire::new();
    let wire = Arc::new(wire);
    let (tell, told) = mpsc::channel();
    let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build()?;
    let brain = agent::brain::Brain::new(config.clone(), root.clone(), wire.clone(), tell.clone())?;
    let reach = Reach::new(runtime.handle().clone(), tell, root.clone());
    let working = runtime.spawn(brain.live(jobs));

    let hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |p| {
        Stage::leave();
        hook(p);
    }));
    let stage = Stage::enter()?;
    let over = Pictures::new();
    PICTURES.store(over.is_some(), Ordering::Relaxed);
    let (cols, rows) = terminal::size()?;
    let mut w = Window::new(Screen::new(cols, rows, over, depth()), light, still, root.clone(), wire, reach, config);
    let (found_tx, found) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = found_tx.send(surroundings(&root));
    });

    if let Some(text) = first {
        w.begin_with(&text);
    }
    let (mut last, mut focused) = (Instant::now(), true);
    while !w.over {
        if let Ok((files, all)) = found.try_recv() {
            w.surround(files, all);
        }
        while let Ok(t) = told.try_recv() {
            w.told(t);
        }
        // The agent's own thread is gone: say so rather than wait for ever.
        if working.is_finished() {
            drop(stage);
            bail!("love stopped by itself. Your files are as the last step left them.");
        }
        let now = Instant::now();
        w.step((now - last).as_secs_f32().min(0.25));
        last = now;
        w.draw()?;

        let pace = match (w.lively(), focused) {
            (true, true) => w.scr.pace(),
            (true, false) => Duration::from_millis(100),
            (false, true) => Duration::from_millis(66),
            (false, false) => Duration::from_millis(250),
        };
        let until = now + pace;
        loop {
            let left = until.saturating_duration_since(Instant::now());
            if !event::poll(left)? {
                break;
            }
            match event::read()? {
                Event::Key(k) if k.kind != KeyEventKind::Release => {
                    if matches!(k.code, KeyCode::Char('c')) && k.modifiers.contains(KeyModifiers::CONTROL) {
                        w.quit();
                    } else if let Some(k) = key_of(k) {
                        w.press(k);
                    }
                }
                Event::Mouse(m) => match m.kind {
                    MouseEventKind::Up(MouseButton::Left) => w.click(i32::from(m.column), i32::from(m.row)),
                    MouseEventKind::ScrollDown => w.wheel(true),
                    MouseEventKind::ScrollUp => w.wheel(false),
                    _ => {}
                },
                Event::Paste(text) => w.paste(&text),
                Event::Resize(c, r) => w.scr.size(c, r),
                Event::FocusGained => {
                    focused = true;
                    w.scr.forget();
                }
                Event::FocusLost => focused = false,
                _ => {}
            }
            if w.over {
                break;
            }
        }
    }
    drop(stage);
    if w.unkept() {
        println!("The changes are still in your files, not committed.");
    }
    // A command that still runs ends with love.
    working.abort();
    runtime.shutdown_timeout(Duration::from_millis(400));
    Ok(())
}

fn main() {
    if let Err(e) = start() {
        let _ = writeln!(io::stderr(), "{e:#}");
        std::process::exit(1);
    }
}

fn start() -> Result<()> {
    let (mut light, mut still, mut words) = (None, !var("LOVE_STILL").is_empty(), Vec::new());
    for a in std::env::args().skip(1) {
        match a.as_str() {
            "--light" => light = Some(true),
            "--dark" => light = Some(false),
            "--still" => still = true,
            "--help" | "-h" => {
                println!("{HELP}");
                return Ok(());
            }
            "--version" | "-V" => {
                println!("love {}", env!("CARGO_PKG_VERSION"));
                return Ok(());
            }
            a if a.starts_with("--") => bail!("I don't know {a}. See love --help"),
            _ => words.push(a),
        }
    }
    if let ["cloud"] = words.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
        println!("Make a key at {}/settings, under Your API keys, and paste it here.\n", Config::load().cloud());
        let key = rpassword::prompt_password("Key: ")?.trim().to_owned();
        if !key.starts_with("lcp_") && !key.starts_with("lcsa_") {
            bail!("That isn't a lovecode key, so nothing was set.");
        }
        Config::change(|c| c.cloud_key = key).context("I couldn't save it")?;
        println!("Connected. While love works, ctrl+g sends the work up.");
        return Ok(());
    }
    if !io::stdin().is_terminal() || !io::stdout().is_terminal() || var("TERM") == "dumb" {
        bail!("love opens a window in your terminal, and this isn't one.");
    }
    let first = Some(words.join(" ")).filter(|w| !w.trim().is_empty());
    run(Config::load(), light, still, first)
}

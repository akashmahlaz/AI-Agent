//! `love`: a coding agent in your terminal. One window, two lights: the warm
//! one is you, the blue one is the agent.

mod agent;
mod cloud;
mod config;
mod glyphs;
mod letters;
mod light;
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
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

use anyhow::{Result, bail};
use crossterm::event::{
    self, DisableBracketedPaste, DisableFocusChange, DisableMouseCapture, EnableBracketedPaste, EnableFocusChange, EnableMouseCapture, Event, KeyCode, KeyEvent, KeyEventKind, KeyModifiers, MouseButton, MouseEventKind,
};
use crossterm::{cursor, execute, terminal};

use config::Config;
use glyphs::Dots;
use screen::{Depth, Screen};
use window::{Key, Window};

const HELP: &str = "\
love, a coding agent in your terminal

  love                open it in this folder
  love \"what to do\"   open it and begin
  love key            set the key of the model it thinks with
  love model <name>   think with another model
  love cloud          connect the cloud, for ctrl+g

  --light, --dark     choose the background (it follows your terminal)
  --still             no motion
  --version

Keys: enter begins · esc stops and goes on · shift+tab how freely it works
      ctrl+g sends the work to the cloud · ctrl+z undoes · ctrl+c leaves";

/// The hour on this computer's clock.
pub fn hour() -> i32 {
    // SAFETY: both calls only write to the values handed to them.
    unsafe {
        let now = libc::time(std::ptr::null_mut());
        let mut tm: libc::tm = std::mem::zeroed();
        libc::localtime_r(&now, &mut tm);
        tm.tm_hour
    }
}

fn var(k: &str) -> String {
    std::env::var(k).unwrap_or_default()
}

/// Which block characters this terminal draws itself, so they meet without
/// gaps. `LOVE_LETTERS` decides when it is set.
fn dots() -> Dots {
    match var("LOVE_LETTERS").as_str() {
        "octant" | "octants" => return Dots::Octants,
        "sextant" | "sextants" => return Dots::Sextants,
        "quadrant" | "quadrants" => return Dots::Quadrants,
        _ => {}
    }
    let (term, program) = (var("TERM"), var("TERM_PROGRAM").to_ascii_lowercase());
    let set = |k: &str| std::env::var_os(k).is_some();
    let vte = var("VTE_VERSION").parse::<u32>().unwrap_or(0);
    if program == "ghostty" || set("GHOSTTY_RESOURCES_DIR") || term.contains("ghostty") || term.contains("kitty") || set("KITTY_WINDOW_ID") || term.starts_with("foot") || vte >= 8000 {
        Dots::Octants
    } else if program == "wezterm" || program == "vscode" || term.contains("alacritty") || set("ALACRITTY_WINDOW_ID") || set("WT_SESSION") || vte >= 5700 {
        Dots::Sextants
    } else {
        Dots::Quadrants
    }
}

fn depth() -> Depth {
    let (color, term, program) = (var("COLORTERM"), var("TERM"), var("TERM_PROGRAM"));
    // Apple's Terminal has 24-bit colour from macOS 26 on.
    let apple = program == "Apple_Terminal" && var("TERM_PROGRAM_VERSION").split('.').next().and_then(|v| v.parse::<u32>().ok()).unwrap_or(0) >= 460;
    let known = ["direct", "truecolor", "ghostty", "kitty", "alacritty", "foot"].iter().any(|t| term.contains(t)) || matches!(program.as_str(), "iTerm.app" | "WezTerm" | "vscode" | "ghostty") || std::env::var_os("WT_SESSION").is_some();
    if matches!(color.as_str(), "truecolor" | "24bit") || known || apple { Depth::True } else { Depth::Few }
}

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
        let _ = execute!(io::stdout(), DisableFocusChange, DisableBracketedPaste, DisableMouseCapture, cursor::Show, terminal::EnableLineWrap, terminal::LeaveAlternateScreen);
        let _ = terminal::disable_raw_mode();
    }
}

impl Drop for Stage {
    fn drop(&mut self) {
        Self::leave();
    }
}

/// The folder's code around the first words: what was worked on last, and how
/// many files there are.
fn surroundings(root: &Path) -> (Vec<(String, String)>, usize) {
    const CODE: [&str; 34] = [
        "rs", "ts", "tsx", "js", "jsx", "mjs", "py", "go", "rb", "php", "java", "kt", "swift", "c", "h", "cc", "cpp", "hpp", "cs", "scala", "ex", "exs", "clj", "hs", "ml", "lua", "dart", "vue", "svelte", "css", "scss", "html", "sql", "sh",
    ];
    let mut count = 0;
    let mut found = Vec::new();
    let walk = ignore::WalkBuilder::new(root).hidden(false).require_git(false).filter_entry(|e| e.file_name() != ".git" && e.file_name() != "node_modules").build();
    for e in walk.flatten().filter(|e| e.file_type().is_some_and(|t| t.is_file())).take(50_000) {
        count += 1;
        let code = e.path().extension().and_then(|x| x.to_str()).is_some_and(|x| CODE.contains(&x));
        if let Some(m) = e.metadata().ok().filter(|m| code && (200..120_000).contains(&m.len())) {
            found.push((m.modified().ok(), e.into_path()));
        }
    }
    found.sort_by_key(|f| std::cmp::Reverse(f.0));
    let files = found.iter().filter_map(|(_, p)| Some((p.strip_prefix(root).ok()?.to_string_lossy().into_owned(), std::fs::read_to_string(p).ok()?))).take(9).collect();
    (files, count)
}

/// Asks for a key without showing it.
fn ask_key(config: &mut Config) -> Result<()> {
    println!("love thinks with a model of your choice. Paste an API key from");
    println!("OpenRouter, Anthropic or OpenAI. It stays on this computer.\n");
    loop {
        let key = rpassword::prompt_password("Key: ")?;
        if key.trim().is_empty() {
            bail!("No key, so nothing was set.");
        }
        match config.take_key(&key) {
            Ok(()) => break,
            Err(e) => println!("{e}"),
        }
    }
    config.save()?;
    Ok(())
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
        KeyCode::BackTab => Key::Mode,
        KeyCode::Tab if k.modifiers.contains(KeyModifiers::SHIFT) => Key::Mode,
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
    let brain = agent::brain::Brain::new(config, root.clone(), wire.clone(), tell)?;
    let working = runtime.spawn(brain.live(jobs));

    let hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |p| {
        Stage::leave();
        hook(p);
    }));
    let (cols, rows) = terminal::size()?;
    let folder = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut w = Window::new(Screen::new(cols, rows, dots(), depth()), light, still, folder, wire);
    let (found_tx, found) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = found_tx.send(surroundings(&root));
    });

    let stage = Stage::enter()?;
    if let Some(text) = first {
        w.paste(&text);
        w.press(Key::Enter);
    }
    let (mut last, mut focused) = (Instant::now(), true);
    while !w.over {
        if let Ok((files, count)) = found.try_recv() {
            w.surround(files, count);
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
    let mut config = Config::load();
    match words.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
        ["key"] => {
            ask_key(&mut config)?;
            println!("Saved. It thinks with {}.", config.with_env().model);
            return Ok(());
        }
        ["model"] => {
            println!("{}", config.with_env().model);
            return Ok(());
        }
        ["model", name] => {
            config.model = (*name).to_owned();
            config.save()?;
            println!("It thinks with {name} now.");
            return Ok(());
        }
        ["cloud"] => {
            println!("Make a key at {}/settings, under Your API keys, and paste it here.\n", config.cloud());
            let key = rpassword::prompt_password("Key: ")?.trim().to_owned();
            if !key.starts_with("lcp_") && !key.starts_with("lcsa_") {
                bail!("That isn't a lovecode key, so nothing was set.");
            }
            config.cloud_key = key;
            config.save()?;
            println!("Connected. While love works, ctrl+g sends the work up.");
            return Ok(());
        }
        _ => {}
    }
    if !io::stdin().is_terminal() || !io::stdout().is_terminal() || var("TERM") == "dumb" {
        bail!("love opens a window in your terminal, and this isn't one.");
    }
    if config.clone().with_env().key.is_empty() {
        ask_key(&mut config)?;
    }
    let first = Some(words.join(" ")).filter(|w| !w.trim().is_empty());
    run(config.with_env(), light, still, first)
}

//! `love`: a coding agent in your terminal. One line to write in, and only
//! the progress that matters.

mod agent;
mod app;
mod clip;
mod cloud;
mod config;
mod connect;
mod folders;
mod input;
mod keys;
mod open;
mod pick;
mod providers;
mod scout;
mod script;
mod session;
mod term;
mod text;
mod told;
mod update;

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
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, mpsc::Sender};
use std::time::Duration;

use anyhow::{Result, bail};
use crossterm::event::{self, DisableBracketedPaste, EnableBracketedPaste, KeyboardEnhancementFlags, PopKeyboardEnhancementFlags, PushKeyboardEnhancementFlags};
use crossterm::{execute, terminal};

use app::App;
use config::Config;
use told::Told;

const HELP: &str = "\
love                open it in this folder, or choose a project when you are at home
love \"what to do\"   open it and begin
love -c             go on with the last chat here
love -p \"what to do\" do it with no window and print the answer, for scripts and CI
                    (- reads the task from a pipe, --yes allows everything)
love login          sign in to lovecode, which love needs; a free account is enough
love mcp            tools from elsewhere: love mcp add linear https://…
love update         get the newest one now; it also does so by itself, once a day

/ shows every command, @ points at a file, !command runs it yourself.

enter               send, also while it works
esc                 stop, or go one step back
ctrl+o              the model's last thought
shift+tab           how freely it works
alt+enter, ctrl+j   a new line
up, down            what you wrote before
ctrl+v, or a drop   show it a picture
ctrl+c twice        leave";

/// This moment, where the person is.
fn here() -> libc::tm {
    // SAFETY: both calls only write to the values handed to them.
    unsafe {
        let now = libc::time(std::ptr::null_mut());
        let mut tm: libc::tm = std::mem::zeroed();
        libc::localtime_r(&now, &mut tm);
        tm
    }
}

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/// The day, as in Dec 29.
pub fn today() -> String {
    let t = here();
    format!("{} {}", MONTHS[t.tm_mon.clamp(0, 11) as usize], t.tm_mday)
}

/// The time, as in 8:41 AM.
pub fn now() -> String {
    let t = here();
    format!("{}:{:02} {}", (t.tm_hour + 11) % 12 + 1, t.tm_min, if t.tm_hour < 12 { "AM" } else { "PM" })
}

/// Gives the terminal back as it was, whatever happens.
struct Stage;

impl Stage {
    fn enter() -> Result<Self> {
        terminal::enable_raw_mode()?;
        let stage = Stage;
        // Terminals that know it tell shift+enter from enter; others ignore it.
        execute!(io::stdout(), EnableBracketedPaste, PushKeyboardEnhancementFlags(KeyboardEnhancementFlags::DISAMBIGUATE_ESCAPE_CODES))?;
        Ok(stage)
    }

    fn leave() {
        let _ = execute!(io::stdout(), PopKeyboardEnhancementFlags, DisableBracketedPaste, crossterm::cursor::Show);
        let _ = terminal::disable_raw_mode();
    }
}

impl Drop for Stage {
    fn drop(&mut self) {
        Self::leave();
    }
}

/// Every file of the folder by name, and the branch it is on.
fn surroundings(root: &Path, tell: &Sender<Told>) {
    let git = std::process::Command::new("git").arg("-C").arg(root).args(["branch", "--show-current"]).stdin(std::process::Stdio::null()).stderr(std::process::Stdio::null()).output();
    if let Some(b) = git.ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned()).filter(|b| !b.is_empty()) {
        let _ = tell.send(Told::Branch(b));
    }
    let mut all: Vec<String> = agent::files::walk(root)
        .build()
        .flatten()
        .filter(|e| e.file_type().is_some_and(|t| t.is_file()))
        .take(60_000)
        .map(|e| e.path().strip_prefix(root).unwrap_or(e.path()).to_string_lossy().into_owned())
        .filter(|p| !p.split('/').any(|d| d == "node_modules"))
        .collect();
    all.sort();
    let _ = tell.send(Told::Files(Arc::new(all)));
}

struct Start {
    first: Option<String>,
    go_on: bool,
    login: bool,
}

fn run(config: Config, start: Start) -> Result<()> {
    let hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |p| {
        Stage::leave();
        println!();
        hook(p);
    }));
    let stage = Stage::enter()?;
    let mut root = std::env::current_dir()?.canonicalize()?;
    let home = config::home();
    let home = home.canonicalize().unwrap_or(home);
    if !start.login && folders::too_wide(&root, &home) {
        match open::ask(&home)? {
            Some(p) => root = p,
            None => return Ok(()),
        }
    }
    let (tell, told) = mpsc::channel();
    let (wire, jobs) = told::Wire::new(tell.clone());
    let wire = Arc::new(wire);
    // One thread waits for the network and the commands; what is hard work
    // goes to threads of its own.
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    let handle = runtime.handle().clone();
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let waiting = std::thread::spawn(move || {
        let _ = runtime.block_on(stopped);
        // A command that still runs ends with love.
        runtime.shutdown_timeout(Duration::from_millis(200));
    });

    let mut app = App::new(term::Term::new(terminal::size()?), root.clone(), wire.clone(), handle.clone(), config);
    app.only_login = start.login;
    app.goes_on = start.go_on;
    app.hello();
    app.draw()?;

    // Everything that takes a moment begins once the line is there.
    let keys = tell.clone();
    std::thread::spawn(move || {
        while let Ok(e) = event::read() {
            if keys.send(Told::Term(e)).is_err() {
                break;
            }
        }
    });
    if start.login {
        app.login();
    } else {
        app.think();
        app.ask_account();
        let brain = agent::brain::Brain::new(root.clone(), wire, session::Session::new(&root))?;
        handle.spawn(brain.live(jobs));
        let news = tell.clone();
        handle.spawn(async move {
            if let Some(v) = update::quietly().await {
                let _ = news.send(Told::Say(format!("love {v} is here. It opens the next time you start love.")));
            }
        });
        std::thread::spawn(move || surroundings(&root, &tell));
        if let Some(text) = start.first {
            app.input.set(text);
            if app.welcome.is_none() {
                app.begin();
            }
        }
    }

    while !app.over {
        app.draw()?;
        let first = match app.rest() {
            Some(d) => match told.recv_timeout(d) {
                Ok(t) => Some(t),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => break,
            },
            None => told.recv().ok(),
        };
        app.tick();
        // All that is there already is drawn at once.
        let mut next = first;
        while let Some(t) = next {
            app.told(t);
            next = told.try_recv().ok();
        }
    }
    app.close()?;
    drop(stage);
    drop(stop);
    let _ = waiting.join();
    Ok(())
}

fn main() {
    // It is called old for not knowing the newest key exchanges; it does what
    // every provider speaks, in a third of the size.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    if let Err(e) = begin() {
        let _ = writeln!(io::stderr(), "{e:#}");
        std::process::exit(1);
    }
}

/// `love -p`: the task from the words, or from a pipe when they are `-`.
fn without_window(words: &[String], go_on: bool, yes: bool) -> Result<()> {
    let mut task = words.join(" ");
    if task == "-" {
        task = io::read_to_string(io::stdin())?;
    }
    if task.trim().is_empty() {
        bail!("Say what to do: love -p \"fix the failing test\"");
    }
    let root = std::env::current_dir()?.canonicalize()?;
    let home = config::home();
    if folders::too_wide(&root, &home.canonicalize().unwrap_or(home)) {
        bail!("love doesn't work on your whole home. Go into a project first.");
    }
    std::process::exit(script::run(&Config::load(), &root, task, go_on, yes)?);
}

fn begin() -> Result<()> {
    // Its words are for a server, and may begin with dashes.
    let all: Vec<String> = std::env::args().skip(1).collect();
    if all.first().is_some_and(|w| w == "mcp") {
        println!("{}", agent::mcp::asked(&all[1..], &std::env::current_dir()?.canonicalize()?)?);
        return Ok(());
    }
    let (mut start, mut words) = (Start { first: None, go_on: false, login: false }, Vec::new());
    let (mut script, mut yes) = (false, false);
    for a in std::env::args().skip(1) {
        match a.as_str() {
            "-c" | "--continue" => start.go_on = true,
            "-p" | "--print" => script = true,
            "--yes" => yes = true,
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
    if script {
        return without_window(&words, start.go_on, yes);
    }
    if yes {
        bail!("--yes goes with -p. In the window, shift+tab chooses how freely love works.");
    }
    match words.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
        ["login"] => start.login = true,
        ["logout"] => {
            config::signed(None)?;
            println!("Signed out of lovecode on this computer.");
            return Ok(());
        }
        ["update"] => {
            println!("{}", tokio::runtime::Builder::new_current_thread().enable_all().build()?.block_on(update::asked())?);
            return Ok(());
        }
        _ => start.first = Some(words.join(" ")).filter(|w| !w.trim().is_empty()),
    }
    if !io::stdin().is_terminal() || !io::stdout().is_terminal() {
        bail!("love works in a terminal, and this isn't one. For a script there is love -p \"what to do\".");
    }
    run(Config::load(), start)
}

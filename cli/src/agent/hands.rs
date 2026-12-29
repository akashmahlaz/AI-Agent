//! What the agent may do on this computer, and how it is shown.
//!
//! Three ways to work, as the window says them:
//! - **Asks first:** nothing is changed or run without a yes. Looking (`ls`,
//!   `git diff`) is free, closed in.
//! - **Free in this folder:** files in the folder change freely, and commands
//!   run in the same sandbox as on the server: they can write only in the
//!   folder and have no network. What needs more asks.
//! - **Free everywhere:** nothing asks.
//!
//! Without a working sandbox nothing holds a command in, so every one asks.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::mpsc::Sender;

use anyhow::{Result, bail};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::process::Command;
use uuid::Uuid;

use super::files::{self, Workspace};
use super::keep_going::{is_check, only_looks};
use super::snapshot::Snapshot;
use super::{counts, edit, redact, sandbox, voice};
use crate::told::{Reply, Told, Wire};
use crate::world::{Act, places};

/// A command longer than this can't be read before a yes.
const READABLE: usize = 1_200;
/// Files bigger than this are not drawn.
const DRAWN: u64 = 1_500_000;

pub struct Hands {
    pub ws: Workspace,
    wire: Arc<Wire>,
    tell: Sender<Told>,
    pub snapshot: Option<Snapshot>,
    /// Why there is no undo, when there is none.
    pub no_undo: Option<String>,
    pub closed_in: bool,
    /// Said yes to, in this task: files, and commands word for word.
    files_ok: HashSet<String>,
    commands_ok: HashSet<(String, bool)>,
    /// The folder before a command that was stopped halfway.
    halfway: Option<String>,
    /// The last tests: how many passed and failed.
    pub tests: Option<(i32, i32)>,
    pub run: Uuid,
}

fn text_of(path: &Path) -> String {
    match std::fs::metadata(path) {
        Ok(m) if m.is_file() && m.len() <= DRAWN => std::fs::read(path).ok().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default(),
        _ => String::new(),
    }
}

/// Looks and can't do anything else: no redirection, no command in a command,
/// and only programs without a way to write or run.
fn harmless(command: &str) -> bool {
    const SAFE: [&str; 10] = ["ls", "cat", "head", "tail", "pwd", "wc", "which", "stat", "file", "grep"];
    only_looks(command)
        && !command.contains(['>', '<', '$', '`', '(', ')', '{', '}', '\\'])
        && command.split(['\n', ';', '|', '&']).map(str::trim).filter(|p| !p.is_empty()).all(|p| {
            let mut w = p.split_whitespace();
            match w.next() {
                Some("git") => matches!(w.next(), Some("status" | "diff" | "log" | "show")) && !p.contains("--output") && !p.contains("--ext-diff"),
                Some(c) => SAFE.contains(&c),
                None => true,
            }
        })
}

impl Hands {
    pub fn new(root: PathBuf, wire: Arc<Wire>, tell: Sender<Told>, run: Uuid) -> Result<Self> {
        let ws = Workspace::new(root)?;
        ws.set_extra(extra(ws.root()));
        Ok(Hands { ws, wire, tell, snapshot: None, no_undo: None, closed_in: sandbox::available(), files_ok: HashSet::new(), commands_ok: HashSet::new(), halfway: None, tests: None, run })
    }

    pub fn tell(&self, a: Act) {
        let _ = self.tell.send(Told::Act(a));
    }

    /// A new task: yeses were for the last one.
    pub fn fresh(&mut self) {
        self.files_ok.clear();
        self.commands_ok.clear();
        self.tests = None;
        self.halfway = None;
        self.snapshot = None;
        self.no_undo = None;
    }

    pub fn file(&self, path: &str) -> String {
        self.ws.resolve(path).map(|p| text_of(&p)).unwrap_or_default()
    }

    /// The folder is remembered before the first change.
    async fn remember(&mut self) {
        if self.snapshot.is_none() && self.no_undo.is_none() {
            match Snapshot::take(self.ws.root()).await {
                Ok(s) => self.snapshot = Some(s),
                Err(e) => self.no_undo = Some(format!("{e:#}")),
            }
        }
    }

    async fn ask(&self, question: String, command: Vec<String>, aside: &str) -> Result<()> {
        let answer = self.wire.ask();
        self.tell(Act::Ask { question, command, aside: aside.to_owned() });
        match answer.await {
            Ok(Reply::Yes) => Ok(()),
            Ok(Reply::No(None)) => bail!("The person said no. Don't try the same another way; find one that doesn't need it, or finish without it and say so."),
            Ok(Reply::No(Some(rather))) => bail!("The person said no, and this instead: {rather}"),
            Err(_) => bail!("Nobody answered."),
        }
    }

    /// Does one thing the model asked for. `say` is the sentence that goes
    /// with it.
    pub async fn call(&mut self, tool: &str, args: &Value, say: Option<String>) -> Result<Value> {
        self.settle().await;
        let mut out = match tool {
            "read_file" => self.read(args, say).await,
            "search" => self.search(args, say).await,
            "list_dir" => {
                if let Some(s) = say.or_else(|| voice::instead(tool, "")) {
                    self.tell(Act::Say(s));
                }
                files::off_thread(&self.ws, args, files::list_dir).await
            }
            "edit_file" | "write_file" | "apply_patch" => self.change(tool, args, say).await,
            "exec" => self.exec(args, say).await,
            other => bail!("unknown tool: {other}"),
        }?;
        redact::value(Some(self.run), &mut out);
        Ok(out)
    }

    /// What a stopped command had already changed is the agent's too.
    pub async fn settle(&mut self) {
        if let Some(before) = self.halfway.take() {
            self.changed_by_command(&before).await;
        }
    }

    async fn read(&self, args: &Value, say: Option<String>) -> Result<Value> {
        let out = files::read_file(&self.ws, args).await?;
        let path = clean(args["path"].as_str().unwrap_or(""));
        let at = |k: &str| out[k].as_u64().unwrap_or(1) as usize;
        let say = say.or_else(|| voice::instead("read_file", &path));
        self.tell(Act::Read { text: self.file(&path), from: at("start_line"), to: at("end_line"), path, say });
        Ok(out)
    }

    async fn search(&self, args: &Value, say: Option<String>) -> Result<Value> {
        let out = files::off_thread(&self.ws, args, files::search).await?;
        let say = say.or_else(|| voice::instead("search", ""));
        // The light goes to the first place it found.
        match out.pointer("/hits/0").and_then(|h| Some((h["path"].as_str()?.to_owned(), h["line"].as_u64()? as usize))) {
            Some((path, line)) => self.tell(Act::Read { text: self.file(&path), from: line.saturating_sub(4).max(1), to: line + 4, path, say }),
            None => {
                if let Some(s) = say {
                    self.tell(Act::Say(s));
                }
            }
        }
        Ok(out)
    }

    async fn change(&mut self, tool: &str, args: &Value, say: Option<String>) -> Result<Value> {
        let paths: Vec<String> = if tool == "apply_patch" { edit::paths(args["diff"].as_str().unwrap_or("")) } else { vec![args["path"].as_str().unwrap_or("").to_owned()] };
        let paths: Vec<String> = paths.iter().map(|p| clean(p)).filter(|p| !p.is_empty()).collect();
        if paths.is_empty() {
            bail!("say which file to change");
        }
        // Git's own files decide what runs later, outside the folder's rules.
        if paths.iter().any(|p| p.split('/').any(|part| part.eq_ignore_ascii_case(".git"))) {
            bail!("Git's own files are not yours to change.");
        }
        if self.wire.now_mode() == 0 && !paths.iter().all(|p| self.files_ok.contains(p)) {
            if let Some(s) = &say {
                self.tell(Act::Say(s.clone()));
            }
            let name = paths[0].rsplit('/').next().unwrap_or(&paths[0]).replace('*', "");
            let question = if paths.len() == 1 { format!("May I change *{name}?*") } else { format!("May I change *{} files?*", paths.len()) };
            self.ask(question, vec![paths.join("  ")], "").await?;
            self.files_ok.extend(paths.iter().cloned());
        }
        self.remember().await;
        let before: Vec<String> = paths.iter().map(|p| self.file(p)).collect();
        let out = match tool {
            "edit_file" => files::edit_file(&self.ws, args).await,
            "write_file" => files::write_file(&self.ws, args).await,
            _ => files::apply_patch(&self.ws, args).await,
        }?;
        let mut say = say;
        for (path, before) in paths.into_iter().zip(before) {
            if let Some(s) = &mut self.snapshot {
                s.note(&path);
            }
            let after = self.file(&path);
            if before != after {
                self.tell(Act::Write { path, before, after, say: say.take() });
            }
        }
        Ok(out)
    }

    async fn exec(&mut self, args: &Value, say: Option<String>) -> Result<Value> {
        let command = args["command"].as_str().unwrap_or("").trim().to_owned();
        if command.is_empty() {
            bail!("empty command");
        }
        let mode = self.wire.now_mode();
        let outside = args["outside"].as_bool().unwrap_or(false);
        let look = harmless(&command) && self.closed_in && !outside;
        let known = self.commands_ok.contains(&(command.clone(), outside));
        let asks = !known
            && match mode {
                2 => false,
                1 => outside || !self.closed_in,
                _ => !look,
            };
        if asks {
            if command.chars().count() > READABLE {
                bail!("The person has to read this command before a yes, and it is too long for that. Put it in a script file in the folder, or split it.");
            }
            let question = args["ask"].as_str().and_then(voice::sentence).filter(|q| q.contains('?')).unwrap_or_else(|| {
                if outside { "May I run this *outside* your folder?" } else { "May I run *this?*" }.to_owned()
            });
            // Shown as it is: control characters can't hide a part of it.
            let shown: Vec<String> = command.lines().enumerate().map(|(i, l)| format!("{}{}", if i == 0 { "$ " } else { "  " }, visible(l))).collect();
            self.ask(question, shown, if outside { "outside this folder" } else { "" }).await?;
            self.commands_ok.insert((command.clone(), outside));
        }
        let cwd = self.ws.resolve(args["cwd"].as_str().unwrap_or("."))?;
        let free = mode == 2 || outside || !self.closed_in;
        let cmd = if free { open_shell(&command, &cwd) } else { sandbox::shell_in(&command, self.ws.root(), &cwd, &self.ws.extra()) };

        let test = is_check(&command);
        let quiet = only_looks(&command);
        if !quiet {
            self.remember().await;
        }
        self.halfway = match &self.snapshot {
            Some(s) if !quiet => s.tree().await.ok(),
            _ => None,
        };
        let say = say.or_else(|| (!quiet).then(|| if test { "Let’s *see.*" } else { "Trying it *out.*" }.to_owned()));
        let line: String = visible(&command.lines().collect::<Vec<_>>().join(" ")).chars().take(400).collect();
        self.tell(Act::Run { command: line, test, say });
        let out = files::run(cmd, &command, args["timeout_secs"].as_u64()).await;
        let Ok(out) = out else {
            self.tell(Act::Ran { test, counts: None, ok: false, at: None });
            self.settle().await;
            return out;
        };

        let printed = format!("{}\n{}", out["stdout"].as_str().unwrap_or(""), out["stderr"].as_str().unwrap_or(""));
        let seen = counts::read(&printed).map(|c| (c.passed, c.failed));
        let ok = !counts::failed(&out);
        if seen.is_some() {
            self.tests = seen;
        }
        let at = if ok || !test { None } else { self.fault(&printed) };
        self.tell(Act::Ran { test, counts: seen, ok, at });
        self.settle().await;
        Ok(out)
    }

    /// Where a failure points: a file it changed first, else any of the
    /// folder's own.
    fn fault(&self, printed: &str) -> Option<(String, usize, String)> {
        let mine = self.snapshot.as_ref().map(Snapshot::files).unwrap_or_default();
        let root = self.ws.root().to_string_lossy().into_owned();
        let found: Vec<(String, usize)> = places(printed)
            .into_iter()
            .map(|(p, n)| (clean(p.strip_prefix(&root).unwrap_or(&p).trim_start_matches('/')), n))
            .filter(|(p, _)| !p.contains("node_modules") && self.ws.resolve(p).is_ok_and(|f| f.is_file()))
            .collect();
        let (path, line) = found.iter().find(|f| mine.contains(&f.0)).or(found.first())?.clone();
        Some((path.clone(), line, self.file(&path)))
    }

    /// A command can change files too: a formatter, a generator.
    async fn changed_by_command(&mut self, before: &str) {
        let Some(s) = &self.snapshot else { return };
        let Ok(after) = s.tree().await else { return };
        let Ok(changed) = s.changed(before, &after).await else { return };
        let mut acts = Vec::new();
        for path in changed.iter().take(40) {
            let was = s.text(before, path).await.unwrap_or_default();
            acts.push(Act::Write { path: path.clone(), before: was, after: self.file(path), say: None });
        }
        if let Some(s) = &mut self.snapshot {
            changed.iter().for_each(|p| s.note(p));
        }
        acts.into_iter().for_each(|a| self.tell(a));
    }
}

/// A path as the window knows it.
fn clean(path: &str) -> String {
    path.trim().trim_start_matches("./").to_owned()
}

/// Text with nothing in it that a terminal, or an eye, reads as something else.
fn visible(s: &str) -> String {
    s.chars().map(|c| if c == '\t' { ' ' } else if c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}') { '\u{fffd}' } else { c }).collect()
}

/// The person's own shell environment, for what they said yes to.
pub fn open_shell(command: &str, cwd: &Path) -> Command {
    let mut c = Command::new("/bin/sh");
    c.arg("-c").arg(command).current_dir(cwd).env("TERM", "dumb").env("NO_COLOR", "1").env("GIT_TERMINAL_PROMPT", "0").env("PAGER", "cat");
    c
}

/// What a closed-in command gets of this computer: the toolchains in the home
/// folder to read, a place of its own for caches, and git's files locked.
fn extra(root: &Path) -> sandbox::Extra {
    let home = crate::config::home();
    let id: String = Sha256::digest(root.to_string_lossy().as_bytes()).iter().take(8).map(|b| format!("{b:02x}")).collect();
    let cache = crate::config::cache_dir().join(id);
    let _ = std::fs::create_dir_all(cache.join("home"));
    let mut read: Vec<PathBuf> = Vec::new();
    // On a Mac the sandbox knows the toolchains itself.
    if !cfg!(target_os = "macos") {
        const TOOLS: [&str; 18] = [
            ".cargo/bin", ".cargo/registry", ".cargo/git", ".rustup", ".nvm", ".bun", ".deno", ".volta", ".pyenv", ".rbenv", ".sdkman", ".asdf", ".local/bin", ".local/share/uv", ".local/share/mise",
            ".local/share/pnpm", ".local/share/fnm", "go",
        ];
        read.extend(TOOLS.iter().map(|t| home.join(t)));
        read.extend(["/opt", "/nix", "/etc/passwd", "/etc/group", "/etc/nsswitch.conf", "/etc/hosts", "/etc/localtime", "/etc/pki", "/etc/ca-certificates", "/etc/java"].map(PathBuf::from));
        read.retain(|p| p.exists());
    }
    // A folder inside a repository, or a worktree: git keeps its files elsewhere.
    let mut locked = vec![root.join(".git")];
    if let Some(top) = root.ancestors().skip(1).map(|a| a.join(".git")).find(|g| g.is_dir()) {
        read.push(top);
    } else if let Ok(link) = std::fs::read_to_string(root.join(".git")) {
        if let Some(dir) = link.trim().strip_prefix("gitdir:").map(|d| root.join(d.trim())) {
            read.push(dir.ancestors().nth(2).filter(|p| p.ends_with(".git")).map_or(dir.clone(), Path::to_path_buf));
        }
    }
    locked.retain(|p| p.exists());

    let mut env: Vec<(String, String)> = Vec::new();
    let inside = if cfg!(target_os = "macos") { cache.join("home") } else { PathBuf::from("/cache/home") };
    env.push(("HOME".into(), inside.to_string_lossy().into_owned()));
    env.push(("NO_COLOR".into(), "1".into()));
    if home.join(".cargo/registry").exists() {
        env.push(("CARGO_HOME".into(), home.join(".cargo").to_string_lossy().into_owned()));
        env.push(("CARGO_NET_OFFLINE".into(), "true".into()));
    }
    if home.join(".rustup").exists() {
        env.push(("RUSTUP_HOME".into(), home.join(".rustup").to_string_lossy().into_owned()));
    }
    if !cfg!(target_os = "macos") {
        let seen = |d: &PathBuf| d.is_absolute() && (d.starts_with("/usr") || d.starts_with("/bin") || d.starts_with(root) || read.iter().any(|r| d.starts_with(r)));
        let dirs: Vec<PathBuf> = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).filter(seen).chain(["/usr/local/bin", "/usr/bin", "/bin"].map(PathBuf::from)).collect();
        if let Ok(path) = std::env::join_paths(dirs) {
            env.push(("PATH".into(), path.to_string_lossy().into_owned()));
        }
    }
    sandbox::Extra { env, cache: Some(cache), cache_writable: true, read, locked, ..sandbox::Extra::default() }
}

/// What the model is told when a call can't run.
pub fn failed(e: &anyhow::Error) -> Value {
    json!({ "error": format!("{e:#}") })
}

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

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use anyhow::{Result, bail};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::process::Command;
use tokio::task::JoinHandle;
use uuid::Uuid;

use super::files::{self, Workspace};
use super::keep_going::only_looks;
use super::snapshot::Snapshot;
use super::{counts, edit, redact, sandbox};
use crate::told::{ANYTHING, ASKS, Change, Look, Reply, Told, Wire};

/// A command longer than this can't be read before a yes.
const READABLE: usize = 1_200;
/// Files bigger than this are not drawn.
const DRAWN: u64 = 1_500_000;

pub struct Hands {
    pub ws: Workspace,
    wire: Arc<Wire>,
    pub snapshot: Option<Snapshot>,
    /// The folder being remembered, begun with the first look.
    taking: Option<JoinHandle<Result<Snapshot>>>,
    /// Why there is no undo, when there is none.
    pub no_undo: Option<String>,
    pub closed_in: bool,
    /// Said yes to, in this chat: files, commands word for word, and how
    /// others begin.
    files_ok: HashSet<String>,
    all_files_ok: bool,
    commands_ok: HashSet<(String, bool)>,
    begins_ok: HashSet<(String, bool)>,
    /// The folder before a command that was stopped halfway.
    halfway: Option<String>,
    /// Every file changed since the last commit or undo, as it was before.
    pub before: BTreeMap<String, String>,
    /// Something changed in this turn.
    pub touched: bool,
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

/// How a command begins, when a yes may hold for others that begin the same:
/// one plain program with its subcommand, and none that runs anything at all.
pub fn begins(command: &str) -> Option<String> {
    const ANY: [&str; 25] = [
        "sh", "bash", "zsh", "fish", "env", "sudo", "su", "eval", "exec", "xargs", "python", "python3", "node", "ruby", "perl", "php", "osascript", "rm", "curl", "wget", "ssh", "npx", "bunx", "uvx", "make",
    ];
    let words: Vec<&str> = command.split_whitespace().collect();
    if words.len() < 2 || ANY.contains(&words[0]) || words[0].contains(['/', '=']) || command.contains(['\n', ';', '&', '|', '<', '>', '$', '`', '(', ')', '\\']) {
        return None;
    }
    let sub = words[1];
    if !sub.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == ':') || sub.starts_with('-') || (words[0] == "git" && matches!(sub, "push" | "config" | "reset" | "clean")) || matches!(sub, "exec" | "x" | "dlx") {
        return None;
    }
    // A script's own name belongs to it: `npm run build`, not all of `npm run`.
    match words.get(2).filter(|_| sub == "run") {
        Some(name) => Some(format!("{} run {name}", words[0])),
        None if sub == "run" => None,
        None => Some(format!("{} {sub}", words[0])),
    }
}

impl Hands {
    pub fn new(root: PathBuf, wire: Arc<Wire>, run: Uuid) -> Result<Self> {
        let ws = Workspace::new(root)?;
        ws.set_extra(extra(ws.root()));
        Ok(Hands {
            ws,
            wire,
            snapshot: None,
            taking: None,
            no_undo: None,
            closed_in: sandbox::available(),
            files_ok: HashSet::new(),
            all_files_ok: false,
            commands_ok: HashSet::new(),
            begins_ok: HashSet::new(),
            halfway: None,
            before: BTreeMap::new(),
            touched: false,
            tests: None,
            run,
        })
    }

    /// A new chat: yeses were for the last one. What was changed can still be
    /// undone.
    pub fn fresh(&mut self) {
        self.files_ok.clear();
        self.all_files_ok = false;
        self.commands_ok.clear();
        self.begins_ok.clear();
    }

    /// The change was kept or undone: the next one is counted from here.
    pub fn settled(&mut self) {
        self.snapshot = None;
        self.no_undo = None;
        self.before.clear();
        self.tests = None;
    }

    pub fn file(&self, path: &str) -> String {
        self.ws.resolve(path).map(|p| text_of(&p)).unwrap_or_default()
    }

    /// Begins to remember the folder, on the side: a look comes before most
    /// changes, and by the change it is done.
    fn begin(&mut self) {
        if self.snapshot.is_none() && self.no_undo.is_none() && self.taking.is_none() {
            let root = self.ws.root().to_path_buf();
            self.taking = Some(tokio::spawn(async move { Snapshot::take(&root).await }));
        }
    }

    /// The folder is remembered before the first change.
    async fn remember(&mut self) {
        self.begin();
        if let Some(t) = self.taking.take() {
            match t.await.unwrap_or_else(|e| Err(e.into())) {
                Ok(s) => self.snapshot = Some(s),
                Err(e) => self.no_undo = Some(format!("{e:#}")),
            }
        }
    }

    /// Everything that changed since the last commit or undo.
    pub fn changes(&self) -> Vec<Change> {
        self.before
            .iter()
            .filter_map(|(path, was)| {
                let now = self.file(path);
                let c = edit::change(path, was, &now);
                (now != *was).then(|| Change { path: path.clone(), added: c.added, gone: c.removed, new: was.is_empty() })
            })
            .collect()
    }

    pub fn diff(&self) -> String {
        self.before.iter().map(|(p, was)| (p, was, self.file(p))).filter(|(_, was, now)| **was != *now).map(|(p, was, now)| edit::change(p, was, &now).diff).collect()
    }

    /// Waits for the person's yes.
    async fn ask(&self, question: String, shown: Vec<String>, always: Option<String>) -> Result<bool> {
        let answer = self.wire.ask();
        self.wire.tell(Told::Ask { question, shown, always });
        match answer.await {
            Ok(Reply::Yes) => Ok(false),
            Ok(Reply::Always) => Ok(true),
            Ok(Reply::No(None)) => bail!("The person said no. Don't try the same another way; find one that doesn't need it, or finish without it and say so."),
            Ok(Reply::No(Some(rather))) => bail!("The person said no, and this instead: {rather}"),
            Err(_) => bail!("Nobody answered."),
        }
    }

    /// Whether a tool only looks. Such calls run side by side.
    pub fn looks(tool: &str) -> bool {
        matches!(tool, "read_file" | "search" | "list_dir")
    }

    /// Does everything that only looks, all at once.
    pub async fn look(&mut self, calls: Vec<(&str, Value)>) -> Vec<Result<Value>> {
        self.settle().await;
        self.begin();
        let text = |v: &Value, k: &str| clean(&visible(v[k].as_str().unwrap_or("")));
        let shown = calls.iter().map(|(tool, args)| match *tool {
            "read_file" => Look::Read(text(args, "path")),
            "search" => Look::Search(text(args, "query")),
            _ => Look::List(Some(text(args, "path")).filter(|p| !p.is_empty()).unwrap_or_else(|| ".".into())),
        });
        self.wire.tell(Told::Looking(shown.collect()));
        let ws = &self.ws;
        let all = futures::future::join_all(calls.iter().map(|(tool, args)| async move {
            match *tool {
                "read_file" => files::read_file(ws, args).await,
                "search" => files::off_thread(ws, args, files::search).await,
                _ => files::off_thread(ws, args, files::list_dir).await,
            }
        }))
        .await;
        self.wire.tell(Told::Looked);
        all.into_iter()
            .map(|r| {
                r.map(|mut v| {
                    redact::value(Some(self.run), &mut v);
                    v
                })
            })
            .collect()
    }

    /// Does one thing that can change something.
    pub async fn call(&mut self, tool: &str, args: &Value) -> Result<Value> {
        self.settle().await;
        let mut out = match tool {
            "edit_file" | "write_file" | "apply_patch" => self.change(tool, args).await,
            "exec" => self.exec(args).await,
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

    fn changed(&mut self, path: String, before: String) {
        if let Some(s) = &mut self.snapshot {
            s.note(&path);
        }
        let after = self.file(&path);
        if before != after {
            let c = edit::change(&path, &before, &after);
            self.touched = true;
            self.wire.tell(Told::Edited(Change { path: path.clone(), added: c.added, gone: c.removed, new: before.is_empty() }));
        }
        self.before.entry(path).or_insert(before);
    }

    async fn change(&mut self, tool: &str, args: &Value) -> Result<Value> {
        let paths: Vec<String> = if tool == "apply_patch" { edit::paths(args["diff"].as_str().unwrap_or("")) } else { vec![args["path"].as_str().unwrap_or("").to_owned()] };
        let paths: Vec<String> = paths.iter().map(|p| clean(p)).filter(|p| !p.is_empty()).collect();
        if paths.is_empty() {
            bail!("say which file to change");
        }
        // Git's own files decide what runs later, outside the folder's rules.
        if paths.iter().any(|p| p.split('/').any(|part| part.eq_ignore_ascii_case(".git"))) {
            bail!("Git's own files are not yours to change.");
        }
        if self.wire.now_mode() == ASKS && !self.all_files_ok && !paths.iter().all(|p| self.files_ok.contains(p)) {
            let text = |k: &str| args[k].as_str().unwrap_or("");
            let shown = match tool {
                "edit_file" => edit::change(&paths[0], text("old_text"), text("new_text")).diff,
                "write_file" => edit::change(&paths[0], &self.file(&paths[0]), text("contents")).diff,
                _ => text("diff").to_owned(),
            };
            let shown = shown.lines().filter(|l| !l.starts_with("---") && !l.starts_with("+++")).map(visible).collect();
            let question = if paths.len() == 1 { format!("Change {}?", visible(&paths[0])) } else { format!("Change {} files?", paths.len()) };
            self.all_files_ok |= self.ask(question, shown, Some("any file in this chat".into())).await?;
            self.files_ok.extend(paths.iter().cloned());
        }
        self.remember().await;
        let before: Vec<String> = paths.iter().map(|p| self.file(p)).collect();
        let mut out = match tool {
            "edit_file" => files::edit_file(&self.ws, args).await,
            "write_file" => files::write_file(&self.ws, args).await,
            _ => files::apply_patch(&self.ws, args).await,
        }?;
        for (path, before) in paths.into_iter().zip(before) {
            self.changed(path, before);
        }
        // The model wrote it, and doesn't need to read it again.
        if let Some(o) = out.as_object_mut() {
            o.remove("diff");
        }
        Ok(out)
    }

    async fn exec(&mut self, args: &Value) -> Result<Value> {
        let command = args["command"].as_str().unwrap_or("").trim().to_owned();
        if command.is_empty() {
            bail!("empty command");
        }
        let mode = self.wire.now_mode();
        let outside = args["outside"].as_bool().unwrap_or(false);
        let look = harmless(&command) && self.closed_in && !outside;
        let begin = begins(&command);
        let known = self.commands_ok.contains(&(command.clone(), outside)) || begin.as_ref().is_some_and(|b| self.begins_ok.contains(&(b.clone(), outside)));
        let asks = !known
            && match mode {
                ANYTHING => false,
                ASKS => !look,
                _ => outside || !self.closed_in,
            };
        if asks {
            if command.chars().count() > READABLE {
                bail!("The person has to read this command before a yes, and it is too long for that. Put it in a script file in the folder, or split it.");
            }
            let question = if outside { "Run this with the internet and outside this folder?" } else { "Run this?" }.to_owned();
            // Shown as it is: control characters can't hide a part of it.
            let shown: Vec<String> = command.lines().enumerate().map(|(i, l)| format!("{}{}", if i == 0 { "$ " } else { "  " }, visible(l))).collect();
            if self.ask(question, shown, begin.as_ref().map(|b| format!("{b} …"))).await?
                && let Some(b) = begin
            {
                self.begins_ok.insert((b, outside));
            }
            self.commands_ok.insert((command.clone(), outside));
        }
        let cwd = self.ws.resolve(args["cwd"].as_str().unwrap_or("."))?;
        let free = mode == ANYTHING || outside || !self.closed_in;
        let cmd = if free { open_shell(&command, &cwd) } else { sandbox::shell_in(&command, self.ws.root(), &cwd, &self.ws.extra()) };

        let quiet = only_looks(&command);
        if !quiet {
            self.remember().await;
        }
        self.halfway = match &self.snapshot {
            Some(s) if !quiet => s.tree().await.ok(),
            _ => None,
        };
        let line: String = visible(&command.lines().collect::<Vec<_>>().join(" ")).chars().take(300).collect();
        self.wire.tell(Told::Running(line.clone()));
        let started = std::time::Instant::now();
        let out = files::run(cmd, &command, args["timeout_secs"].as_u64()).await;
        let took = started.elapsed();
        let Ok(out) = out else {
            self.wire.tell(Told::Ran { command: line, ok: false, note: String::new(), took });
            self.settle().await;
            return out;
        };
        let printed = format!("{}\n{}", out["stdout"].as_str().unwrap_or(""), out["stderr"].as_str().unwrap_or(""));
        let seen = counts::read(&printed).map(|c| (c.passed, c.failed));
        let ok = !counts::failed(&out);
        if seen.is_some() {
            self.tests = seen;
        }
        let note = match seen {
            Some((p, 0)) => format!("{p} passed"),
            Some((p, f)) => format!("{f} of {} failed", p + f),
            None if ok => String::new(),
            None if out["timed_out"] == true => "took too long".into(),
            None => printed.lines().rev().map(str::trim).find(|l| !l.is_empty()).map(|l| visible(l).chars().take(120).collect()).unwrap_or_default(),
        };
        self.wire.tell(Told::Ran { command: line, ok, note, took });
        self.settle().await;
        Ok(out)
    }

    /// A command can change files too: a formatter, a generator.
    async fn changed_by_command(&mut self, before: &str) {
        let Some(s) = &self.snapshot else { return };
        let Ok(after) = s.tree().await else { return };
        let Ok(changed) = s.changed(before, &after).await else { return };
        let mut was = Vec::new();
        for path in changed.into_iter().take(200) {
            was.push((s.text(before, &path).await.unwrap_or_default(), path));
        }
        for (before, path) in was {
            self.changed(path, before);
        }
    }
}

/// A path as it is shown.
fn clean(path: &str) -> String {
    path.trim().trim_start_matches("./").to_owned()
}

/// Text with nothing in it that a terminal, or an eye, reads as something else.
pub fn visible(s: &str) -> String {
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

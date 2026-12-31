//! The agent's loop on a person's own computer: ask the model, do what it
//! asks for, look at what came of it, and go on until the work is done and
//! checked. The rules for when it may end, how long to wait for a provider
//! and how to fit a long task in are the server's (keep_going.rs,
//! context.rs).

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{Result, bail};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use futures::{Stream, StreamExt};
use serde_json::{Value, json};
use tokio::sync::{mpsc, watch};
use uuid::Uuid;

use super::context::{self, Cut};
use super::files;
use super::hands::{Hands, failed, open_shell, visible, written};
use super::keep_going::{Did, Ending, Patience, Stale, Watch};
use super::openai::{self, ChatMessage, OpenAiEvent, ToolCall};
use super::{anthropic, counts, mcp, model_facts, redact, relay, render, snapshot, voice};
use crate::config::{Config, Effort, Mind};
use crate::session::Session;
use crate::told::{ANYTHING, ASKS, Job, Look, Shown, Told, Wire};

/// Times in a row a reply may come back empty or cut off.
const MOST_EMPTY: u8 = 5;
/// So long the first message waits for tools from elsewhere.
const FIRST: Duration = Duration::from_secs(10);
/// How often a file that is being written is counted again.
const LIVE: Duration = Duration::from_millis(250);
/// A connection is kept open this long without use.
const OPEN: Duration = Duration::from_secs(90);

struct Turn {
    text: String,
    reasoning: String,
    calls: Vec<ToolCall>,
    cut_off: bool,
}

pub struct Brain {
    /// Who thinks now.
    mind: Mind,
    root: PathBuf,
    http: reqwest::Client,
    hands: Hands,
    wire: Arc<Wire>,
    session: Session,
    messages: Vec<ChatMessage>,
    tools: Vec<Value>,
    /// The person knows how the servers of other tools fared.
    met: bool,
    /// What the person asked for, all of it since the last fresh start.
    asked: Vec<String>,
    /// What happened since the last message, for the model to know with the
    /// next one.
    aside: Vec<String>,
    /// When the provider was last spoken to.
    warm: Option<Instant>,
    limit: Option<usize>,
    scale: f64,
    think_less: bool,
    /// The files that went along with a message, as they were.
    brought: HashMap<String, String>,
}

/// So many bytes of files go along with a message at the most.
const BROUGHT: u64 = 24_000;
/// In a project with more files than this, none is looked up by its name.
const MOST_LISTED: usize = 20_000;

fn message(role: &str, text: String) -> ChatMessage {
    ChatMessage { role: role.to_owned(), content: Some(Value::String(text)), name: None, tool_call_id: None, tool_calls: None, reasoning: None }
}

/// The person's words, with the pictures they show.
fn spoken(text: String, shown: &[Shown]) -> ChatMessage {
    if shown.is_empty() {
        return message("user", text);
    }
    let pictures = shown.iter().map(|s| json!({ "type": "image_url", "image_url": { "url": format!("data:{};base64,{}", s.mime, STANDARD.encode(s.bytes.as_slice())) } }));
    let mut m = message("user", String::new());
    m.content = Some(pictures.chain([json!({ "type": "text", "text": text })]).collect());
    m
}

/// A call's arguments. None: they came broken.
fn arguments(call: &ToolCall) -> Option<Value> {
    match call.function.arguments.trim() {
        "" => Some(json!({})),
        a => serde_json::from_str::<Value>(a).ok().filter(Value::is_object),
    }
}

fn note(text: &str) -> ChatMessage {
    message("user", format!("{}{text}</note>", context::NOTE))
}

/// Waits until the person stops the agent.
async fn stopped(rx: &mut watch::Receiver<bool>) {
    let _ = rx.wait_for(|s| *s).await;
}

/// The project's own notes for agents.
fn project_notes(root: &std::path::Path) -> Option<String> {
    ["AGENTS.md", "CLAUDE.md"].iter().find_map(|n| {
        let meta = std::fs::symlink_metadata(root.join(n)).ok()?;
        (meta.is_file() && meta.len() <= 64 * 1024).then(|| std::fs::read_to_string(root.join(n)).ok()).flatten().filter(|t| !t.trim().is_empty())
    })
}

/// A text field of a call's arguments while they are still being written.
fn partial(args: &str, key: &str) -> Option<String> {
    let from = args.find(&format!("\"{key}\""))? + key.len() + 2;
    let mut chars = args[from..].trim_start().strip_prefix(':')?.trim_start().strip_prefix('"')?.chars();
    let mut out = String::new();
    while let Some(c) = chars.next() {
        match c {
            '"' => break,
            '\\' => match chars.next() {
                Some('n') => out.push('\n'),
                Some('t') => out.push('\t'),
                Some('r' | 'b' | 'f') => {}
                Some('u') => {
                    let hex: String = chars.by_ref().take(4).collect();
                    if hex.len() < 4 {
                        break;
                    }
                    out.push(u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32).unwrap_or('\u{fffd}'));
                }
                Some(c) => out.push(c),
                None => break,
            },
            c => out.push(c),
        }
    }
    Some(out)
}

/// A provider's error in the person's words, and what helps.
fn in_words(e: &str) -> (&'static str, &'static str) {
    match relay::status_of(e) {
        401 | 403 => ("The model didn't take the key.", "Set it again with /connect."),
        402 => ("The model is out of credit.", "Add credit with your provider, or pick another with /model."),
        404 => ("The provider doesn't have this model.", "Pick another with /model."),
        0 => ("I couldn't finish.", "Say go on to try again."),
        _ => ("The model answered with an error.", "Say go on to try again, or pick another with /model."),
    }
}

/// lovecode's own words for a plan that doesn't have a model, or is used up.
fn plan_says(e: &str) -> Option<String> {
    (relay::status_of(e) == 402).then_some(())?;
    let v: serde_json::Value = serde_json::from_str(&e[e.find('{')?..=e.rfind('}')?]).ok()?;
    let said = v.pointer("/error/message")?.as_str()?;
    // The key goes in here, not in the web's settings.
    Some(visible(said.split(", or add your own").next()?.split("; until then").next()?.trim_end_matches('.')) + ".")
}

/// What a call is going to do, from as much of it as is written: its verb,
/// what it is about, and the lines so far.
fn about(tool: &str, args: &str) -> Option<(&'static str, String, usize)> {
    let text = |k: &str| partial(args, k).unwrap_or_default();
    let path = || visible(text("path").trim_start_matches("./"));
    Some(match tool {
        "read_file" => ("Reading", path(), 0),
        "list_dir" => ("Looking through", path(), 0),
        "search" => ("Searching", visible(&text("query")), 0),
        "exec" => ("Preparing", visible(text("command").lines().next().unwrap_or("")), 0),
        "write_file" => ("Writing", path(), text("contents").lines().count()),
        "edit_file" => ("Editing", path(), text("new_text").lines().count()),
        "apply_patch" => {
            let diff = text("diff");
            let file = diff.lines().rev().find_map(|l| l.strip_prefix("+++ ")).map(|p| visible(p.trim_start_matches("b/").trim())).unwrap_or_default();
            ("Editing", file, diff.lines().filter(|l| l.starts_with('+') && !l.starts_with("+++")).count())
        }
        t if t.starts_with("mcp__") => ("Preparing", visible(&t[5..].replacen("__", " · ", 1)), 0),
        _ => return None,
    })
}

/// The command an edit asks to be checked with.
fn check_of(call: &ToolCall) -> Option<String> {
    matches!(call.function.name.as_str(), "edit_file" | "write_file" | "apply_patch").then_some(())?;
    let c = arguments(call)?["check"].as_str()?.trim().to_owned();
    (!c.is_empty()).then_some(c)
}

/// Whether a file is only read by people.
fn prose(path: &str) -> bool {
    [".md", ".txt", ".rst", ".adoc"].iter().any(|e| path.to_ascii_lowercase().ends_with(e))
}

impl Brain {
    pub fn new(root: PathBuf, wire: Arc<Wire>, session: Session) -> Result<Self> {
        let hands = Hands::new(root, wire.clone(), Uuid::now_v7())?;
        let root = hands.ws.root().to_path_buf();
        // As the server's: long streams are fine as long as something comes.
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(3600))
            .read_timeout(Duration::from_secs(360))
            .connect_timeout(Duration::from_secs(15))
            .tcp_keepalive(Duration::from_secs(30))
            .tcp_nodelay(true)
            .pool_idle_timeout(OPEN)
            .build()?;
        Ok(Brain { mind: Mind::default(), root, http, hands, wire, session, messages: vec![], tools: voice::tools(), met: true, asked: vec![], aside: vec![], warm: None, limit: None, scale: 1.0, think_less: false, brought: HashMap::new() })
    }

    /// Every message goes into the chat's file as it comes.
    fn push(&mut self, m: ChatMessage) {
        self.session.add(&m);
        self.messages.push(m);
    }

    /// Puts what a new chat begins with in front.
    async fn begin(&mut self) {
        if self.messages.first().is_none_or(|m| m.role != "system") {
            let system = voice::system(&self.root, project_notes(&self.root).as_deref(), self.hands.closed_in).await;
            self.messages.insert(0, message("system", system));
        }
    }

    fn fresh(&mut self, session: Session, messages: Vec<ChatMessage>) {
        self.session = session;
        self.asked = messages.iter().filter_map(crate::session::asked).map(str::to_owned).collect();
        self.messages = messages;
        (self.limit, self.scale, self.think_less) = (None, 1.0, false);
        self.brought.clear();
        self.hands.fresh();
        self.wire.heard();
    }

    /// Lives as long as the window does.
    pub async fn live(mut self, mut jobs: mpsc::UnboundedReceiver<Job>) {
        // Ready before the first message is written.
        self.meet(false);
        self.begin().await;
        loop {
            let wire = self.wire.clone();
            let job = tokio::select! {
                biased;
                j = jobs.recv() => j,
                () = wire.writing() => {
                    self.warm_up();
                    self.hands.soon();
                    continue;
                }
            };
            self.wire.stop(false);
            match job {
                None => return,
                Some(Job::Task(text, shown)) => {
                    self.begin().await;
                    self.hear(text, &shown);
                    self.work().await;
                }
                Some(Job::Own(command)) => self.own(command).await,
                Some(Job::Fresh) => {
                    let session = Session::new(&self.root);
                    self.fresh(session, vec![]);
                    self.begin().await;
                }
                Some(Job::Open(session, messages)) => {
                    self.fresh(session, messages);
                    self.begin().await;
                }
                Some(Job::Commit(title)) => self.commit(title).await,
                Some(Job::Undo) => self.undo().await,
                Some(Job::Diff) => {
                    let d = self.hands.diff();
                    self.wire.tell(if d.is_empty() { Told::Say("Nothing changed since the last commit or undo.".into()) } else { Told::Print(d) });
                }
                Some(Job::Mcp(what)) => {
                    if what == "allow" {
                        match mcp::allow(&self.root) {
                            Ok(()) => self.meet(true),
                            Err(e) => self.wire.tell(Told::Say(format!("{e:#}"))),
                        }
                    }
                    self.hands.mcp.ready(FIRST).await;
                    self.wire.tell(Told::Print(self.hands.mcp.shown()));
                }
                Some(Job::Up(more)) => self.up(more).await,
                Some(Job::Back(which)) => self.back(which).await,
            }
        }
    }

    /// Starts the servers whose tools the person or the project wants.
    fn meet(&mut self, told: bool) {
        self.hands.mcp = mcp::Mcp::start(&self.root, self.wire.now_mode() == ANYTHING && self.wire.alone());
        self.met = told || self.hands.mcp.none();
    }

    /// The tools there are for the next step. A slow server joins in later.
    async fn gather(&mut self) {
        if self.hands.mcp.none() {
            return;
        }
        if !std::mem::replace(&mut self.met, true) {
            self.hands.mcp.ready(FIRST).await;
            for n in self.hands.mcp.news() {
                self.wire.tell(Told::Say(n));
            }
        }
        self.tools = voice::tools();
        self.tools.extend(self.hands.mcp.tools());
    }

    /// Opens the line to the provider while the person still writes, so the
    /// message itself doesn't wait for it. It says nothing about them.
    fn warm_up(&mut self) {
        let Some(Some(m)) = self.wire.mind() else { return };
        if self.warm.is_some_and(|w| w.elapsed() < OPEN - Duration::from_secs(20)) {
            return;
        }
        self.warm = Some(Instant::now());
        let http = self.http.clone();
        tokio::spawn(async move {
            let Ok(mut u) = url::Url::parse(&m.base) else { return };
            u.set_path("/");
            let hello = http.head(u).timeout(Duration::from_secs(10)).send();
            let _ = tokio::join!(hello, model_facts::refresh(&http, &m.base));
        });
    }

    /// What will surely be read goes along with the message: a small project
    /// whole, and in any other the files the message names. A round trip less.
    fn bring(&mut self, text: &str) {
        // A greeting needs no files.
        if text.split_whitespace().nth(2).is_none() {
            return;
        }
        let small = !self.messages.iter().any(|m| m.role == "user");
        let (mut paths, mut size) = (Vec::new(), 0);
        let until = Instant::now() + Duration::from_millis(150);
        let w = files::walk(&self.root);
        for e in w.build().flatten().filter(|e| e.file_type().is_some_and(|t| t.is_file())) {
            let path = e.path().strip_prefix(&self.root).unwrap_or(e.path()).to_string_lossy().into_owned();
            if crate::scout::private(&path) {
                continue;
            }
            size += e.metadata().map_or(BROUGHT, |m| m.len());
            paths.push(path);
            // A folder this big is searched instead.
            if paths.len() > MOST_LISTED || Instant::now() > until {
                size = u64::MAX;
                break;
            }
        }
        if !(small && size <= BROUGHT && paths.len() <= 30) {
            let named: HashSet<&str> = text.split(|c: char| c.is_whitespace() || "`'\"(),;:?!<>".contains(c)).map(|w| w.trim_start_matches(['@', '.', '/']).trim_end_matches('.')).filter(|w| w.contains('.') && w.len() > 3).collect();
            let mut found: Vec<String> = Vec::new();
            for n in named {
                // A name that many files have says nothing.
                let mut fits = paths.iter().filter(|p| p.as_str() == n || p.ends_with(&format!("/{n}")));
                if let (Some(p), None) = (fits.next(), fits.next()) {
                    found.push(p.clone());
                }
            }
            paths = found;
        }
        paths.sort();
        let (mut whole, mut shown) = (String::new(), Vec::new());
        for p in paths {
            let said = self.hands.file(&p);
            if said.trim().is_empty() || said.contains('\0') || whole.len() + said.len() > BROUGHT as usize || self.brought.get(&p) == Some(&said) {
                continue;
            }
            whole.push_str(&format!("\n\n{p}, lines 1 to {n} of {n}\n{said}", n = said.lines().count()));
            shown.push(Look::Read(visible(&p)));
            self.brought.insert(p, said);
        }
        if !shown.is_empty() {
            self.wire.tell(Told::Looking(shown));
            self.wire.tell(Told::Looked);
            self.aside.push(format!("These files are whole and as they are now; don't read them again:{}", redact::text(Some(self.hands.run), &whole)));
        }
    }

    fn hear(&mut self, text: String, shown: &[Shown]) {
        if let Some(first) = crate::session::asked(&message("user", text.clone())) {
            self.asked.push(first.to_owned());
        }
        self.bring(&text);
        let aside: String = self.aside.drain(..).map(|a| format!("\n\n{}{a}</note>", context::NOTE)).collect();
        self.push(spoken(text + &aside, shown));
    }

    /* ---------- the work ---------- */

    async fn work(&mut self) {
        self.hands.touched = false;
        self.hands.work();
        let end = self.steps().await;
        self.hands.settle().await;
        match end {
            Ok(true) => self.wire.tell(Told::Done { files: if self.hands.touched { self.hands.changes() } else { vec![] } }),
            Ok(false) => {
                self.push(message("assistant", "[The person stopped me here. A command that was running did not finish.]".into()));
                self.wire.tell(Told::Stopped);
            }
            Err(e) => {
                let said = format!("{e:#}");
                tracing::warn!(error = %said, "the work ended with an error");
                let (what, help) = in_words(&said);
                let whole = redact::text(Some(self.hands.run), &said).into_owned();
                // lovecode says itself what the plan has and what helps.
                let cloud = self.wire.mind().flatten().is_some_and(|m| m.choice.provider == crate::providers::CLOUD);
                if let Some(why) = plan_says(&said).filter(|_| cloud) {
                    self.wire.tell(Told::Fault { what: why, help: "/usage shows your plan, /model picks another, and /connect adds a key of your own.".into(), whole: String::new() });
                    self.wire.stop(false);
                    return;
                }
                self.wire.tell(Told::Fault { what: what.into(), help: help.into(), whole });
            }
        }
        self.wire.stop(false);
    }

    /// Goes on until it is done. False: the person stopped it.
    async fn steps(&mut self) -> Result<bool> {
        let mut stop = self.wire.stopped();
        let mut watch = Watch::default();
        let mut empty = 0u8;
        loop {
            for (said, shown) in self.wire.heard() {
                self.hear(said, &shown);
            }
            if *stop.borrow() {
                return Ok(false);
            }
            let turn = tokio::select! {
                biased;
                () = stopped(&mut stop) => return Ok(false),
                t = self.think() => t?,
            };

            let calls = turn.calls;
            let said_text = turn.text.trim().to_owned();
            if !said_text.is_empty() || !calls.is_empty() {
                self.push(ChatMessage {
                    role: "assistant".into(),
                    content: (!turn.text.is_empty()).then(|| Value::String(turn.text.clone())),
                    name: None,
                    tool_call_id: None,
                    tool_calls: (!calls.is_empty()).then(|| calls.clone()),
                    reasoning: Some(turn.reasoning).filter(|r| !r.is_empty()),
                });
            }

            if calls.is_empty() {
                if turn.cut_off || said_text.is_empty() {
                    empty += 1;
                    if empty > MOST_EMPTY {
                        bail!("the model keeps stopping without an answer; try another with /model");
                    }
                    self.think_less |= turn.cut_off;
                    // Two messages of the person's side in a row are refused by some.
                    if said_text.is_empty() {
                        self.push(message("assistant", "[no answer]".into()));
                    }
                    self.push(note(if turn.cut_off {
                        "Your last reply reached its length limit before it was finished. Carry on from there, with shorter steps: one tool call at a time, one file at a time."
                    } else {
                        "You stopped without a word or a tool call. Carry on, or answer if everything is done."
                    }));
                    continue;
                }
                // Something more was said meanwhile: that comes first.
                if self.wire.waits() {
                    continue;
                }
                let asked = self.asked.last().cloned().unwrap_or_default();
                let can_run = self.wire.now_mode() != ASKS;
                if let Some(back) = watch.may_finish(&Ending { asked: &asked, said: &said_text, plan: &[] }, can_run) {
                    self.push(note(&format!("{back} When it is done, answer again: the person reads your last message.")));
                    continue;
                }
                return Ok(true);
            }
            empty = 0;

            let mut results: Vec<Value> = Vec::with_capacity(calls.len());
            let mut left = calls.as_slice();
            // An edit of this reply that didn't work: what was to check it
            // would only waste time.
            let mut broken = false;
            while let Some(first) = left.first() {
                // What only looks and stands side by side runs side by side.
                let together = if Hands::looks(&first.function.name) { left.iter().take_while(|c| Hands::looks(&c.function.name)).count() } else { 1 };
                let (now, rest) = left.split_at(together);
                left = rest;
                if *stop.borrow() {
                    results.extend(now.iter().map(|_| json!({ "error": "not run: the person stopped you" })));
                    continue;
                }
                if broken && first.function.name == "exec" {
                    results.push(json!({ "error": "not run: an edit before it failed. Make the edit work, then run this." }));
                    continue;
                }
                let args: Vec<Option<Value>> = now.iter().map(arguments).collect();
                let good: Vec<(&str, Value)> = now.iter().zip(&args).filter_map(|(c, a)| Some((c.function.name.as_str(), a.clone()?))).collect();
                let looks = Hands::looks(&first.function.name);
                let mut done = tokio::select! {
                    biased;
                    () = stopped(&mut stop) => good.iter().map(|_| Err(anyhow::anyhow!("The person stopped you before this ended."))).collect(),
                    r = async {
                        match good.first() {
                            _ if looks && !good.is_empty() => self.hands.look(good.clone()).await,
                            Some((name, args)) => vec![self.hands.call(name, args).await],
                            None => vec![],
                        }
                    } => r,
                }
                .into_iter();
                for (call, args) in now.iter().zip(args) {
                    let name = call.function.name.as_str();
                    let Some(args) = args else {
                        results.push(json!({ "error": "The arguments were cut off or not valid JSON. Call it again, with shorter arguments." }));
                        continue;
                    };
                    let done = done.next().unwrap_or_else(|| Err(anyhow::anyhow!("not run")));
                    let key = {
                        use std::hash::{DefaultHasher, Hash, Hasher};
                        let mut h = DefaultHasher::new();
                        (name, call.function.arguments.as_str(), done.as_ref().map(Value::to_string).unwrap_or_default()).hash(&mut h);
                        h.finish()
                    };
                    watch.tool(key, if looks { Did::Looked } else { Did::Worked }, done.is_ok());
                    match (&done, name) {
                        // Words need no check to run, so none is asked for.
                        (Ok(_), "edit_file" | "write_file") if args["path"].as_str().is_some_and(prose) => {}
                        (Ok(_), "edit_file" | "write_file" | "apply_patch") => watch.edited(),
                        (Err(_), "edit_file" | "write_file" | "apply_patch") => broken = true,
                        (Ok(v), "exec") => watch.ran(args["command"].as_str().unwrap_or(""), counts::failed(v)),
                        _ => {}
                    }
                    results.push(done.unwrap_or_else(|e| failed(&e)));
                }
            }
            // The check that came with an edit: a round trip less.
            let mut checked = None;
            if !*stop.borrow()
                && !calls.iter().any(|c| c.function.name == "exec")
                && let Some((at, command)) = calls.iter().enumerate().rev().find_map(|(i, c)| Some((i, check_of(c)?)))
            {
                checked = Some((at, if broken {
                    "The check wasn't run: an edit failed.".to_owned()
                } else {
                    let args = json!({ "command": command });
                    let r = tokio::select! {
                        biased;
                        () = stopped(&mut stop) => Err(anyhow::anyhow!("The person stopped you before this ended.")),
                        r = self.hands.call("exec", &args) => r,
                    };
                    let key = {
                        use std::hash::{DefaultHasher, Hash, Hasher};
                        let mut h = DefaultHasher::new();
                        ("check", &command, r.as_ref().map(Value::to_string).unwrap_or_default()).hash(&mut h);
                        h.finish()
                    };
                    watch.tool(key, Did::Worked, r.is_ok());
                    if let Ok(v) = &r {
                        watch.ran(&command, counts::failed(v));
                    }
                    format!("The check `{command}`:\n{}", written("exec", &r.unwrap_or_else(|e| failed(&e))))
                }));
            }
            for (i, (call, result)) in calls.iter().zip(results).enumerate() {
                let mut said = written(&call.function.name, &result);
                if let Some((_, c)) = checked.as_ref().filter(|c| c.0 == i) {
                    said.push_str("\n\n");
                    said.push_str(c);
                }
                self.push(ChatMessage { role: "tool".into(), content: Some(Value::String(said)), name: None, tool_call_id: Some(call.id.clone()), tool_calls: None, reasoning: None });
            }
            match watch.step() {
                Stale::No => {}
                Stale::Tell => self.push(note("The last steps brought nothing new. Stop and look at what you know: what is really in the way? Then take another road, or answer and say plainly what is missing.")),
                Stale::Stop => bail!("the model is going round in circles; say in other words what you want"),
            }
        }
    }

    /* ---------- the model ---------- */

    /// The person may have picked someone else to think, even halfway.
    async fn change_mind(&mut self) -> Result<()> {
        let Some(m) = self.wire.ready().await else { bail!("no key: nobody is connected (error 401)") };
        if (&m.choice, &m.key, &m.base) != (&self.mind.choice, &self.mind.key, &self.mind.base) {
            redact::register(self.hands.run, [m.key.clone()]);
            // One model's thoughts are not another's.
            self.messages.iter_mut().for_each(|m| m.reasoning = None);
            (self.limit, self.scale, self.think_less) = (None, 1.0, false);
        }
        self.mind = m;
        Ok(())
    }

    /// One reply of the model, however often it takes to get it.
    async fn think(&mut self) -> Result<Turn> {
        let mut patience = Patience::default();
        let mut cuts = 0u8;
        self.change_mind().await?;
        self.gather().await;
        self.warm = Some(Instant::now());
        loop {
            let limit = self.limit.or(self.mind.choice.context).unwrap_or_else(|| context::model_context_limit(&self.mind.choice.provider, &self.mind.choice.model));
            let cut = context::trim(&mut self.messages, &self.tools, limit, self.scale);
            if cut != Cut::No {
                self.brought.clear();
                self.hands.forget();
                self.wire.tell(Told::Say("The chat got long, so older output was taken out of the model's sight.".into()));
            }
            if cut == Cut::NeedsMore {
                context::drop_old(&mut self.messages, &self.tools, limit, self.scale, None);
            }
            let sent = context::estimate(&self.messages, &self.tools);
            self.wire.tell(Told::Context((sent as f64 * self.scale * 100.0 / limit as f64) as usize));
            let e = match self.reply(sent).await {
                Ok(t) => return Ok(t),
                Err(e) => format!("{e:#}"),
            };
            if context::too_long(&e) && cuts < 3 {
                cuts += 1;
                self.limit = Some((limit.min((sent as f64 * self.scale) as usize) * 2 / 3).max(8_000));
                continue;
            }
            // Some refuse to be handed their own earlier thoughts.
            if matches!(relay::status_of(&e), 400 | 422) && e.contains("reasoning") && self.messages.iter().any(|m| m.reasoning.is_some()) {
                self.messages.iter_mut().for_each(|m| m.reasoning = None);
                continue;
            }
            let Some(wait) = patience.wait(&e) else { bail!("{e}") };
            if patience.tries() > 1 {
                let why = if relay::status_of(&e) == 0 { "Can't reach the model" } else { "The model is busy" };
                self.wire.tell(Told::Waiting { why: why.into(), said: String::new(), wait });
            }
            tokio::time::sleep(wait).await;
        }
    }

    async fn open(&self) -> Result<Pin<Box<dyn Stream<Item = Result<OpenAiEvent>> + Send>>> {
        let (c, model) = (&self.mind, &self.mind.choice.model);
        let maker = c.choice.provider.as_str();
        let effort = if self.think_less { Effort::Fast } else { c.effort };
        // The ones known to take an effort get it. Others keep their own way,
        // unless they are asked to think longest.
        let takes = c.anthropic || maker == "openrouter" || (maker == "openai" && !model.starts_with("gpt-4") && !model.starts_with("gpt-3"));
        let effort = (takes || effort == Effort::High).then(|| effort.level());
        Ok(match maker {
            _ if c.anthropic => Box::pin(anthropic::stream_chat_at(&self.http, Some(c.base.as_str()), None, &c.key, model, &self.messages, &self.tools, effort).await?),
            "openai" if openai::requires_responses_api(model) => Box::pin(openai::stream_responses(&self.http, &c.key, &c.base, model, &self.messages, &self.tools, effort).await?),
            _ => Box::pin(openai::stream_chat_with(&self.http, &c.key, None, &c.base, model, &self.messages, &self.tools, effort).await?),
        })
    }

    async fn reply(&mut self, sent: usize) -> Result<Turn> {
        self.wire.tell(Told::Asked);
        let mut stream = super::states::HEARS.scope(self.wire.clone(), self.open()).await?;
        let mut turn = Turn { text: String::new(), reasoning: String::new(), calls: vec![], cut_off: false };
        // Calls as they are written: each one, its tool, when it was shown.
        let mut writing: Vec<(String, String, Option<Instant>)> = Vec::new();
        let mut ended = false;
        while let Some(event) = stream.next().await {
            match event? {
                OpenAiEvent::TextDelta(d) => {
                    self.wire.tell(Told::Text(redact::text(Some(self.hands.run), &d).into_owned()));
                    turn.text.push_str(&d);
                }
                OpenAiEvent::ReasoningDelta(d) => {
                    self.wire.tell(Told::Thought(redact::text(Some(self.hands.run), &d).into_owned()));
                    turn.reasoning.push_str(&d);
                }
                OpenAiEvent::ToolCallBegin { id, name, .. } => {
                    if let Some((verb, what, lines)) = about(&name, "") {
                        self.wire.tell(Told::Calling { verb, what, lines });
                    }
                    writing.push((id, name, None));
                }
                OpenAiEvent::ToolCallInputDelta { id, arguments } => {
                    let Some(w) = writing.iter_mut().find(|w| w.0 == id) else { continue };
                    if w.2.is_some_and(|t| t.elapsed() < LIVE) {
                        continue;
                    }
                    w.2 = Some(Instant::now());
                    if let Some((verb, what, lines)) = about(&w.1, &arguments) {
                        let what = redact::text(Some(self.hands.run), &what).into_owned();
                        self.wire.tell(Told::Calling { verb, what, lines });
                    }
                }
                OpenAiEvent::Usage { prompt_tokens, .. } if prompt_tokens > 0 && sent > 0 => {
                    self.scale = (prompt_tokens as f64 / sent as f64).clamp(0.7, 2.5);
                }
                OpenAiEvent::Finished { finish_reason, tool_calls } => {
                    turn.cut_off = finish_reason == "length";
                    turn.calls = tool_calls;
                    ended = true;
                }
                OpenAiEvent::StreamInterrupted { message, .. } => bail!("{message}"),
                _ => {}
            }
        }
        self.warm = Some(Instant::now());
        if !ended && turn.text.is_empty() {
            bail!("the reply broke off before it was finished");
        }
        Ok(turn)
    }

    /// A command the person runs themselves, as in any shell. The agent is
    /// told of it, so they can talk about what came out.
    async fn own(&mut self, command: String) {
        self.wire.tell(Told::Running(command.clone()));
        let started = Instant::now();
        let mut stop = self.wire.stopped();
        let done = tokio::select! {
            biased;
            () = stopped(&mut stop) => None,
            r = files::run_live(open_shell(&command, &self.root), &command, Some(1800), Some(self.hands.live())) => Some(r),
        };
        self.wire.stop(false);
        let (ok, printed) = match done {
            None => (false, "You stopped it.".to_owned()),
            Some(Err(e)) => (false, format!("{e:#}")),
            Some(Ok(v)) => {
                let text = |k: &str| v[k].as_str().unwrap_or("").trim_end().to_owned();
                (!counts::failed(&v), [text("stdout"), text("stderr")].into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n"))
            }
        };
        let told = redact::text(Some(self.hands.run), &render::middle_cut(&printed, 12_000)).into_owned();
        self.aside.push(format!("The person ran this themselves: `{command}`\n{told}"));
        if !printed.trim().is_empty() {
            self.wire.tell(Told::Print(printed));
        }
        if !ok {
            self.wire.tell(Told::Ran { command, ok, note: String::new(), end: vec![], took: started.elapsed() });
        }
        self.wire.tell(Told::Done { files: vec![] });
    }

    /* ---------- afterwards ---------- */

    fn changed(&self) -> Vec<String> {
        self.hands.changes().into_iter().map(|c| c.path).collect()
    }

    async fn commit(&mut self, title: String) {
        self.hands.settle().await;
        let files = self.changed();
        let first = || self.asked.last().map(|a| a.lines().next().unwrap_or("").chars().take(68).collect::<String>()).filter(|t| !t.trim().is_empty());
        let title = Some(title).filter(|t| !t.trim().is_empty()).or_else(first).unwrap_or_else(|| "Changes made with love".into());
        let said = match snapshot::commit(&self.root, &files, title.trim()).await {
            Ok(Some(hash)) => {
                self.hands.settled();
                format!("Committed {hash}: {}", title.trim())
            }
            Ok(None) => "There is nothing of mine to commit.".into(),
            Err(e) => format!("Git didn't take it: {e:#}"),
        };
        self.wire.tell(Told::Say(said));
    }

    async fn undo(&mut self) {
        self.hands.settle().await;
        let n = self.changed().len();
        let s = |n: usize| if n == 1 { "" } else { "s" };
        let said = match &mut self.hands.snapshot {
            None => self.hands.no_undo.as_ref().map_or_else(|| "There is nothing to undo.".to_owned(), |why| format!("I can't undo here: {why}")),
            Some(shot) => match shot.undo().await {
                Ok(left) => {
                    self.hands.settled();
                    if n > left {
                        self.aside.push("The person undid all your changes. The files are as they were before.".into());
                    }
                    match left {
                        0 => format!("{n} file{} back as before.", s(n)),
                        l => format!("{} back as before. {l} file{} you changed since stay as they are.", n.saturating_sub(l), s(l)),
                    }
                }
                Err(e) => format!("I couldn't put everything back: {e:#}"),
            },
        };
        self.wire.tell(Told::Say(said));
    }

    /// The chat as the cloud takes it: what was said, and in a line what was
    /// done. What files and commands gave stays here; the files themselves
    /// are on the branch.
    fn told(&self) -> Vec<Value> {
        let mut all: Vec<(&str, String)> = Vec::new();
        let mut add = |role: &'static str, text: String| {
            if text.trim().is_empty() {
                return;
            }
            match all.last_mut() {
                Some((r, t)) if *r == role => t.push_str(&format!("\n\n{text}")),
                _ => all.push((role, text)),
            }
        };
        let mut first = true;
        for m in self.messages.iter().filter(|m| m.role != "system") {
            if m.role == "user" {
                match crate::session::asked(m) {
                    Some(t) => add("user", t.to_owned()),
                    // A long chat begins with what became of its first part.
                    None if first => add("assistant", m.text_content().unwrap_or("").replace(context::NOTE, "").replace("</note>", "")),
                    None => {}
                }
                first = false;
            } else if m.role == "assistant" {
                add("assistant", m.text_content().unwrap_or("").trim().to_owned());
                let did: Vec<String> = m
                    .tool_calls
                    .iter()
                    .flatten()
                    .filter_map(|c| {
                        let a = arguments(c)?;
                        let text = |k: &str| a[k].as_str().unwrap_or("").to_owned();
                        match c.function.name.as_str() {
                            "edit_file" | "write_file" => Some(format!("edited {}", text("path"))),
                            "apply_patch" => Some(format!("edited {}", super::edit::paths(&text("diff")).join(", "))),
                            "exec" => Some(format!("ran `{}`", text("command").lines().next().unwrap_or("").chars().take(200).collect::<String>())),
                            _ => None,
                        }
                    })
                    .collect();
                if !did.is_empty() {
                    add("assistant", format!("[{}]", did.join("; ")));
                }
            }
        }
        let clean = |t: String| redact::text(Some(self.hands.run), &t).into_owned();
        all.into_iter().map(|(role, text)| serde_json::json!({ "role": role, "text": clean(text) })).collect()
    }

    /// What the cloud is to do, and how far the work is.
    fn onward(&self, more: &str) -> String {
        let mut s = if more.is_empty() { "Go on from here and finish the work.".to_owned() } else { more.to_owned() };
        let files = self.changed();
        if self.messages.iter().any(|m| m.role == "user") {
            s.push_str("\n\nThis chat comes from a terminal, and this branch holds the work so far.");
        }
        if !files.is_empty() {
            s.push_str(&format!(" Changed files: {}.", files.join(", ")));
        }
        match self.hands.tests {
            Some((p, 0)) => s.push_str(&format!(" The last test run passed ({p} tests).")),
            Some((p, f)) => s.push_str(&format!(" In the last test run {f} of {} tests failed.", p + f)),
            None => {}
        }
        s
    }

    async fn up(&mut self, more: String) {
        self.hands.settle().await;
        if more.is_empty() && self.asked.is_empty() {
            self.wire.tell(Told::Say("There is nothing to take along yet. /away and what to do starts it in the cloud.".into()));
            return self.wire.tell(Told::Done { files: vec![] });
        }
        self.wire.tell(Told::Running("the way to the cloud".into()));
        let load = crate::cloud::Load { history: self.told(), prompt: self.onward(&more), files: self.changed() };
        let said = match crate::cloud::up(&self.root, &Config::load(), &load).await {
            Ok((url, away)) => {
                self.session.mark(away);
                format!("It goes on in the cloud, with this whole chat. Open it on your phone or anywhere:\n{url}\n/back brings it here again.")
            }
            Err(e) => format!("{e:#}"),
        };
        self.wire.tell(Told::Say(said));
        self.wire.tell(Told::Done { files: vec![] });
    }

    /// Brings a task from the cloud into this chat and this folder.
    async fn back(&mut self, which: String) {
        self.hands.settle().await;
        let (which, now) = match which.trim().strip_suffix("now") {
            Some(w) => (w.trim().to_owned(), true),
            None => (which.trim().to_owned(), false),
        };
        let task = if which.is_empty() { self.session.away.as_ref().map(|a| a.task) } else { crate::cloud::task_of(&which) };
        self.wire.tell(Told::Running("the way back from the cloud".into()));
        let mut files = vec![];
        let said = match task {
            None if which.is_empty() => "This chat isn't in the cloud. /back and the link of a task brings that one here; /sessions lists them.".into(),
            None => "That isn't the link of a task.".into(),
            Some(task) => match self.bring_back(task, now).await {
                Ok((said, all)) => {
                    files = all;
                    said
                }
                Err(e) => format!("{e:#}"),
            },
        };
        self.wire.tell(Told::Say(said));
        self.wire.tell(Told::Done { files });
    }

    async fn bring_back(&mut self, task: Uuid, now: bool) -> Result<(String, Vec<crate::told::Change>)> {
        let b = crate::cloud::back(&self.root, &Config::load(), task, self.session.away.as_ref(), now).await?;
        // From a folder inside the project, the rest of it is out of reach.
        let inside = snapshot::said(snapshot::theirs(&self.root, &["rev-parse", "--show-prefix"])).await?;
        if b.files.iter().any(|f| !f.starts_with(&inside)) {
            anyhow::bail!("The work goes beyond this folder. Open love at the top of the project and say /back {task}.");
        }
        let had: Vec<String> = self.changed();
        let n = b.files.len();
        let some = |n: usize| format!("{n} file{}", if n == 1 { "" } else { "s" });
        let said = if n == 0 {
            "No file changed there.".to_owned()
        } else if self.hands.take_in(b.diff).await? {
            format!("{} changed there, and here now. /diff shows them, /undo puts them back.", some(n))
        } else {
            let branch = crate::cloud::aside(&self.root, &b.away).await?;
            format!("You changed the same places here, so your files stay as they are. The cloud's work ({}) is on the branch {branch}: commit yours, then git merge {branch}.", some(n))
        };
        // The chat goes on with what was said there.
        for (role, text) in &b.said {
            if role == "user" {
                self.asked.push(text.clone());
            }
            self.push(message(role, text.clone()));
        }
        if let Some((_, last)) = b.said.iter().rev().find(|m| m.0 == "assistant") {
            self.wire.tell(Told::Text(last.clone()));
        }
        self.brought.clear();
        self.aside.push(format!("The work went on in the cloud and is back here. {said} Files changed there: {}. Read them again before you change them.", if n == 0 { "none".into() } else { b.files.join(", ") }));
        self.session.mark(b.away);
        let files = self.hands.changes().into_iter().filter(|c| b.files.iter().any(|f| f[inside.len()..] == c.path) || !had.contains(&c.path)).collect();
        Ok((format!("Back from the cloud: {}. {said}", crate::text::plain(&b.title)), files))
    }
}

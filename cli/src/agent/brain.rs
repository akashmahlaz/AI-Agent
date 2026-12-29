//! The agent's loop on a person's own computer: ask the model, do what it
//! asks for, look at what came of it, and go on until the work is done and
//! checked. The rules for when it may end, how long to wait for a provider
//! and how to fit a long task in are the server's (keep_going.rs,
//! context.rs).

use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::mpsc::Sender;
use std::time::{Duration, Instant};

use anyhow::{Result, anyhow, bail};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use futures::{Stream, StreamExt};
use serde_json::{Value, json};
use tokio::sync::{mpsc, watch};
use uuid::Uuid;

use super::context::{self, Cut};
use super::files;
use super::hands::{Hands, failed, open_shell};
use super::keep_going::{Did, Ending, Patience, Stale, Watch};
use super::openai::{self, ChatMessage, OpenAiEvent, ToolCall};
use super::{anthropic, counts, model_facts, redact, relay, render, sandbox, snapshot, voice};
use crate::config::{Config, Effort, Mind};
use crate::told::{Job, Shown, Told, Wire};
use crate::world::Act;

/// Times in a row a reply may come back empty or cut off.
const MOST_EMPTY: u8 = 5;
/// How often a half-written file is shown.
const LIVE: Duration = Duration::from_millis(90);

struct Turn {
    text: String,
    reasoning: String,
    calls: Vec<ToolCall>,
    cut_off: bool,
    /// The sentence was already said while the reply came.
    said: bool,
}

pub struct Brain {
    config: Config,
    /// Who thinks now.
    mind: Mind,
    root: PathBuf,
    http: reqwest::Client,
    hands: Hands,
    wire: Arc<Wire>,
    tell: Sender<Told>,
    messages: Vec<ChatMessage>,
    tools: Vec<Value>,
    /// What the person asked for, all of it since the last fresh start.
    asked: Vec<String>,
    commit: String,
    paused: bool,
    limit: Option<usize>,
    scale: f64,
    think_less: bool,
}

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

fn note(text: &str) -> ChatMessage {
    message("user", format!("{}{text}</note>", context::NOTE))
}

/// Waits until the person stops the agent.
async fn stopped(rx: &mut watch::Receiver<bool>) {
    let _ = rx.wait_for(|s| *s).await;
}

async fn going(rx: &mut watch::Receiver<bool>) {
    let _ = rx.wait_for(|s| !*s).await;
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

/// A provider's error in the person's words.
fn in_words(e: &str) -> (String, String) {
    let (head, why) = match relay::status_of(e) {
        401 | 403 => ("The model didn’t take the *key.*", "Set it again with /connect"),
        402 => ("The model is out of *credit.*", "Add credit with your provider, or pick another with /model"),
        404 => ("I can’t find that *model.*", "Pick another with /model"),
        0 => ("I can’t reach the *model.*", "Check the connection, then say go on"),
        _ => ("The model won’t *answer.*", "Say go on to try again"),
    };
    (head.to_owned(), why.to_owned())
}

impl Brain {
    pub fn new(config: Config, root: PathBuf, wire: Arc<Wire>, tell: Sender<Told>) -> Result<Self> {
        let run = Uuid::now_v7();
        redact::register(run, [config.cloud_key.clone()]);
        let hands = Hands::new(root, wire.clone(), tell.clone(), run)?;
        let root = hands.ws.root().to_path_buf();
        // As the server's: long streams are fine as long as something comes.
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(3600))
            .read_timeout(Duration::from_secs(360))
            .connect_timeout(Duration::from_secs(15))
            .tcp_keepalive(Duration::from_secs(30))
            .pool_idle_timeout(Duration::from_secs(90))
            .build()?;
        let mut b = Brain {
            config,
            mind: Mind::default(),
            root,
            http,
            hands,
            wire,
            tell,
            messages: vec![],
            tools: voice::tools(),
            asked: vec![],
            commit: String::new(),
            paused: false,
            limit: None,
            scale: 1.0,
            think_less: false,
        };
        b.fresh();
        Ok(b)
    }

    fn fresh(&mut self) {
        let system = voice::system(&self.root, project_notes(&self.root).as_deref(), sandbox::available());
        self.messages = vec![message("system", system)];
        self.asked.clear();
        self.commit.clear();
        self.paused = false;
        self.hands.fresh();
        self.wire.heard();
    }

    fn act(&self, a: Act) {
        let _ = self.tell.send(Told::Act(a));
    }

    fn toast(&self, s: impl Into<String>) {
        let _ = self.tell.send(Told::Toast(s.into()));
    }

    /// Lives as long as the window does.
    pub async fn live(mut self, mut jobs: mpsc::UnboundedReceiver<Job>) {
        self.see_cloud().await;
        let mut stop = self.wire.stopped();
        loop {
            let job = tokio::select! {
                biased;
                j = jobs.recv() => j,
                () = going(&mut stop), if self.paused => {
                    self.paused = false;
                    self.messages.push(note("The person stopped you for a moment and now lets you go on. A command that was running then did not finish."));
                    self.work().await;
                    continue;
                }
            };
            match job {
                None => return,
                Some(Job::Task(text, shown)) => {
                    self.paused = false;
                    self.asked.push(text.clone());
                    self.messages.push(spoken(text, &shown));
                    self.work().await;
                }
                Some(Job::Own(command)) => self.own(command).await,
                Some(Job::Fresh) => self.fresh(),
                Some(Job::Keep) => self.keep().await,
                Some(Job::Undo) => self.undo().await,
                Some(Job::Up) => self.up().await,
                Some(Job::ForgetCloud) => {
                    let here = self.root.to_string_lossy().into_owned();
                    let _ = Config::change(|c| {
                        c.cloud_tasks.remove(&here);
                    });
                }
            }
        }
    }

    /* ---------- the work ---------- */

    async fn work(&mut self) {
        if let Err(e) = self.steps().await {
            let said = format!("{e:#}");
            tracing::warn!(error = %said, "the work ended with an error");
            let (headline, why) = in_words(&said);
            let long = redact::text(Some(self.hands.run), &said).into_owned();
            self.act(Act::Trouble { headline, why, waits: false });
            // What the provider said, whole, where an answer would stand.
            if self.hands.snapshot.is_none() {
                self.act(Act::Done { headline: in_words(&said).0, says: vec![], long: Some(format!("{}\n\n{long}", in_words(&said).1)) });
            }
        }
    }

    async fn steps(&mut self) -> Result<()> {
        let mut stop = self.wire.stopped();
        let mut watch = Watch::default();
        let mut empty = 0u8;
        loop {
            for (said, shown) in self.wire.heard() {
                self.asked.push(said.clone());
                self.messages.push(spoken(said, &shown));
            }
            if *stop.borrow() {
                self.paused = true;
                return Ok(());
            }
            let turn = tokio::select! {
                biased;
                () = stopped(&mut stop) => continue,
                t = self.think() => t?,
            };

            let calls = turn.calls;
            let said_text = turn.text.trim().to_owned();
            if !said_text.is_empty() || !calls.is_empty() {
                self.messages.push(ChatMessage {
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
                        self.messages.push(message("assistant", "[no answer]".into()));
                    }
                    self.messages.push(note(if turn.cut_off {
                        "Your last reply reached its length limit before it was finished. Carry on from there, with shorter steps: one tool call at a time, one file at a time."
                    } else {
                        "You stopped without a word or a tool call. Carry on, or call `finish` if everything is done."
                    }));
                    continue;
                }
                // It ended in plain words: that is the answer, once the work
                // may end.
                let asked = self.asked.last().cloned().unwrap_or_default();
                if let Some(back) = watch.may_finish(&Ending { asked: &asked, said: &said_text, plan: &[] }, true) {
                    self.messages.push(note(&back));
                    continue;
                }
                let headline = voice::sentence(&said_text).unwrap_or_else(|| "That is *all.*".into());
                let long = (said_text.chars().count() > headline.chars().count() + 4).then(|| said_text.replace("**", "").replace('`', ""));
                self.act(Act::Done { headline, says: vec![], long });
                return Ok(());
            }
            empty = 0;

            let mut say = if turn.said { None } else { voice::sentence(&said_text) };
            let mut over = false;
            for call in &calls {
                let name = call.function.name.as_str();
                let args = serde_json::from_str::<Value>(call.function.arguments.trim()).ok().filter(Value::is_object);
                let args = if call.function.arguments.trim().is_empty() { Some(json!({})) } else { args };
                let result = match args {
                    _ if over => json!({ "error": "not run: the task had ended" }),
                    _ if *stop.borrow() => json!({ "error": "not run: the person stopped you" }),
                    None => json!({ "error": "The arguments were cut off or not valid JSON. Call it again, with shorter arguments." }),
                    Some(args) if name == "finish" => {
                        let text = |k: &str| args[k].as_str().unwrap_or("").trim().to_owned();
                        let (headline, answer) = (text("headline"), text("answer"));
                        let asked = self.asked.last().cloned().unwrap_or_default();
                        match watch.may_finish(&Ending { asked: &asked, said: if answer.is_empty() { &headline } else { &answer }, plan: &[] }, true) {
                            Some(back) => json!({ "not_yet": back }),
                            None => {
                                over = true;
                                self.commit = text("commit");
                                let says = args["files"].as_array().into_iter().flatten().filter_map(|f| Some((f["path"].as_str()?.trim_start_matches("./").to_owned(), voice::sentence(f["says"].as_str()?)?))).collect();
                                let headline = voice::sentence(&headline).unwrap_or_else(|| "It is *done.*".into());
                                self.act(Act::Done { headline, says, long: Some(answer.replace("**", "").replace('`', "")).filter(|a| !a.is_empty()) });
                                json!({ "ok": true })
                            }
                        }
                    }
                    Some(args) => {
                        let sentence = say.take();
                        let done = tokio::select! {
                            biased;
                            () = stopped(&mut stop) => Err(anyhow!("The person stopped you before this ended.")),
                            r = self.hands.call(name, &args, sentence) => r,
                        };
                        let key = {
                            use std::hash::{DefaultHasher, Hash, Hasher};
                            let mut h = DefaultHasher::new();
                            (name, call.function.arguments.as_str(), done.as_ref().map(Value::to_string).unwrap_or_default()).hash(&mut h);
                            h.finish()
                        };
                        let looked = matches!(name, "read_file" | "search" | "list_dir");
                        watch.tool(key, if looked { Did::Looked } else { Did::Worked }, done.is_ok());
                        match (&done, name) {
                            (Ok(_), "edit_file" | "write_file" | "apply_patch") => watch.edited(),
                            (Ok(v), "exec") => watch.ran(args["command"].as_str().unwrap_or(""), counts::failed(v)),
                            _ => {}
                        }
                        done.unwrap_or_else(|e| failed(&e))
                    }
                };
                self.messages.push(ChatMessage {
                    role: "tool".into(),
                    content: Some(Value::String(result.to_string())),
                    name: None,
                    tool_call_id: Some(call.id.clone()),
                    tool_calls: None,
                    reasoning: None,
                });
            }
            if over {
                return Ok(());
            }
            match watch.step() {
                Stale::No => {}
                Stale::Tell => self.messages.push(note("The last steps brought nothing new. Stop and look at what you know: what is really in the way? Then take another road, or finish and say plainly what is missing.")),
                Stale::Stop => bail!("the model is going round in circles; say in other words what you want"),
            }
        }
    }

    /* ---------- the model ---------- */

    /// The person may have picked someone else to think, even halfway.
    fn change_mind(&mut self) -> Result<()> {
        let Some(m) = self.wire.mind() else { bail!("no key: nobody is connected (error 401)") };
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
        self.change_mind()?;
        model_facts::refresh(&self.http, &self.mind.base).await;
        loop {
            let limit = self.limit.unwrap_or_else(|| context::model_context_limit(&self.mind.choice.provider, &self.mind.choice.model));
            if context::trim(&mut self.messages, &self.tools, limit, self.scale) == Cut::NeedsMore {
                context::drop_old(&mut self.messages, &self.tools, limit, self.scale, None);
            }
            let sent = context::estimate(&self.messages, &self.tools);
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
                self.act(Act::Trouble { headline: "The model is *busy.* I am waiting.".into(), why: format!("Trying again in {} s", wait.as_secs().max(1)), waits: true });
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
        let mut stream = self.open().await?;
        let mut turn = Turn { text: String::new(), reasoning: String::new(), calls: vec![], cut_off: false, said: false };
        // Calls as they are written: id, tool, and whether the light is there.
        let mut writing: Vec<(String, String, bool)> = Vec::new();
        let mut shown = Instant::now();
        let mut ended = false;
        while let Some(event) = stream.next().await {
            match event? {
                OpenAiEvent::TextDelta(d) => turn.text.push_str(&d),
                OpenAiEvent::ReasoningDelta(d) => turn.reasoning.push_str(&d),
                OpenAiEvent::ToolCallBegin { id, name, .. } => writing.push((id, name, false)),
                OpenAiEvent::ToolCallInputDelta { id, arguments } => {
                    let Some(w) = writing.iter_mut().find(|w| w.0 == id) else { continue };
                    // The light goes to a file as soon as the model starts to
                    // write it, unless the person is asked first.
                    if self.wire.now_mode() == 0 || !matches!(w.1.as_str(), "write_file" | "edit_file") {
                        continue;
                    }
                    let next = if w.1 == "write_file" { "\"contents\"" } else { "\"old_text\"" };
                    if !arguments.contains(next) || (w.2 && (w.1 != "write_file" || shown.elapsed() < LIVE)) {
                        continue;
                    }
                    let Some(path) = partial(&arguments, "path").map(|p| p.trim_start_matches("./").to_owned()) else { continue };
                    let new = self.hands.ws.resolve(&path).is_ok_and(|p| !p.exists());
                    if !w.2 {
                        w.2 = true;
                        let say = if turn.said { None } else { voice::sentence(&turn.text) };
                        turn.said |= say.is_some();
                        self.act(Act::Near { text: self.hands.file(&path), path: path.clone(), say });
                    }
                    if w.1 == "write_file" && new {
                        shown = Instant::now();
                        if let Some(text) = partial(&arguments, "contents") {
                            let _ = self.tell.send(Told::Live { path, text });
                        }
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
        if !ended && turn.text.is_empty() {
            bail!("the reply broke off before it was finished");
        }
        Ok(turn)
    }

    /// A command the person runs themselves, as in any shell. The agent is
    /// told of it, so they can talk about what came out.
    async fn own(&mut self, command: String) {
        self.hands.settle().await;
        self.act(Act::Run { command: command.clone(), test: false, say: Some("As you *say.*".to_owned()) });
        let mut stop = self.wire.stopped();
        let run = open_shell(&command, &self.root);
        let done = tokio::select! {
            biased;
            () = stopped(&mut stop) => None,
            r = files::run(run, &command, Some(1800)) => Some(r),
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
        self.act(Act::Ran { test: false, counts: None, ok, at: None });
        let told = redact::text(Some(self.hands.run), &render::middle_cut(&printed, 12_000)).into_owned();
        self.messages.push(note(&format!("The person ran this themselves: `{command}`\n{told}")));
        let long = if printed.trim().is_empty() { "It printed nothing.".to_owned() } else { printed };
        self.act(Act::Own { ok, long });
    }

    /* ---------- afterwards ---------- */

    fn changed(&self) -> Vec<String> {
        self.hands.snapshot.as_ref().map(snapshot::Snapshot::files).unwrap_or_default()
    }

    async fn keep(&mut self) {
        self.hands.settle().await;
        let files = self.changed();
        let first = self.asked.first().map(|a| a.lines().next().unwrap_or("").chars().take(68).collect::<String>()).unwrap_or_default();
        let title = if self.commit.is_empty() { first } else { self.commit.clone() };
        let count = format!("{} file{}", files.len(), if files.len() == 1 { "" } else { "s" });
        let tests = match self.hands.tests {
            Some((p, 0)) => format!(", {p} tests pass"),
            _ => String::new(),
        };
        match snapshot::commit(&self.root, &files, if title.trim().is_empty() { "Changes made with love" } else { &title }).await {
            Ok(hash) => {
                let how = hash.map_or_else(|| "Your files are ready.".to_owned(), |h| format!("Saved as {h}."));
                self.hands.snapshot = None;
                let _ = self.tell.send(Told::Kept(format!("{how} {count}{tests}.")));
            }
            Err(e) => self.toast(format!("Git didn’t take it: {e:#}")),
        }
    }

    async fn undo(&mut self) {
        self.hands.settle().await;
        match &mut self.hands.snapshot {
            None => match self.hands.no_undo.take() {
                Some(why) => self.toast(format!("I can’t undo here: {why}")),
                None => {
                    let _ = self.tell.send(Told::Undone(0));
                }
            },
            Some(s) => match s.undo().await {
                Ok(left) => {
                    let _ = self.tell.send(Told::Undone(left));
                }
                Err(e) => self.toast(format!("I couldn’t put everything back: {e:#}")),
            },
        }
    }

    /// What the cloud is told: the whole ask, and how far the work is.
    fn brief(&self) -> String {
        let files = self.changed();
        let mut s = self.asked.join("\n\n");
        s.push_str("\n\nThis work began on a person's own computer and carries on with you. This branch holds what was done so far.");
        if !files.is_empty() {
            s.push_str(&format!(" Changed files: {}.", files.join(", ")));
        }
        match self.hands.tests {
            Some((p, 0)) => s.push_str(&format!(" The last test run passed ({p} tests).")),
            Some((p, f)) => s.push_str(&format!(" In the last test run {f} of {} tests failed.", p + f)),
            None => s.push_str(" No tests have run on it yet."),
        }
        let last: Vec<&str> = self.messages.iter().rev().filter(|m| m.role == "assistant").filter_map(ChatMessage::text_content).take(6).collect();
        if !last.is_empty() {
            s.push_str("\nThe last notes on the way, oldest first:");
            last.iter().rev().for_each(|l| s.push_str(&format!("\n- {}", l.trim().replace('\n', " "))));
        }
        s.push_str("\nLook at the branch's last commit to see the change, then finish the work.");
        s
    }

    async fn up(&mut self) {
        self.hands.settle().await;
        self.config = Config::load();
        match crate::cloud::up(&self.root, &self.config, &self.changed(), &self.brief()).await {
            Ok(id) => {
                let here = self.root.to_string_lossy().into_owned();
                let _ = Config::change(|c| {
                    c.cloud_tasks.insert(here, id);
                });
                let _ = self.tell.send(Told::Up);
            }
            Err(e) => self.toast(format!("{e:#}")),
        }
    }

    /// Work sent up from this folder earlier.
    async fn see_cloud(&self) {
        if let Some(id) = self.config.cloud_tasks.get(&*self.root.to_string_lossy()) {
            // The first task doesn't wait long for this.
            if let Ok(Ok(t)) = tokio::time::timeout(Duration::from_secs(4), crate::cloud::look(&self.config, id)).await {
                let _ = self.tell.send(t);
            }
        }
    }
}

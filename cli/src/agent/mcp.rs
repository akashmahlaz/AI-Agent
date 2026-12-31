//! Tools from elsewhere: servers that speak the Model Context Protocol, as a
//! program on this computer or behind an address. Both of the protocol's ways
//! are spoken: the one with a handshake, up to 2025-11-25, and the one
//! without, from 2026-07-28 on.
//!
//! What a person added themselves starts by itself. What a project brings
//! along in its `.mcp.json` could be anybody's program, so it starts only
//! after the person has seen it and said yes.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use futures::StreamExt;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{Notify, oneshot};

use super::files::tool_def;
use super::hands::visible;
use super::render;
use crate::config;

const NEW: &str = "2026-07-28";
const OLD: &str = "2025-11-25";
/// The first start of a server may have to download it.
const STARTS: Duration = Duration::from_secs(90);
/// So long an old server may be silent when it is asked the new way.
const PROBE: Duration = Duration::from_secs(4);
const CALL: Duration = Duration::from_secs(300);
/// Some models take no more tools than 128, and love has its own.
const MOST: usize = 110;
/// What one call may bring into the chat.
const BIG: usize = 30_000;
/// An answer bigger than this is not read.
const HUGE: usize = 20 << 20;

fn open<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/* ---------- what is set up ---------- */

#[derive(Clone, Debug, PartialEq)]
pub enum How {
    Runs { command: String, args: Vec<String>, env: BTreeMap<String, String> },
    At { url: String, headers: BTreeMap<String, String> },
}

#[derive(Clone, Debug)]
pub struct Server {
    pub name: String,
    pub how: How,
    /// The project brought it, not the person.
    pub project: bool,
}

pub fn own_file() -> PathBuf {
    config::config_dir().join("mcp.json")
}

pub fn project_file(root: &Path) -> PathBuf {
    root.join(".mcp.json")
}

fn yes_file() -> PathBuf {
    config::data_dir().join("mcp-allowed.json")
}

/// `${NAME}` and `${NAME:-otherwise}`, from the person's shell.
fn filled(s: &str) -> String {
    let (mut out, mut rest) = (String::new(), s);
    while let Some(i) = rest.find("${") {
        let Some(end) = rest[i..].find('}') else { break };
        out.push_str(&rest[..i]);
        let (name, other) = rest[i + 2..i + end].split_once(":-").unwrap_or((&rest[i + 2..i + end], ""));
        out.push_str(&std::env::var(name).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| other.to_owned()));
        rest = &rest[i + end + 1..];
    }
    out + rest
}

fn read(path: &Path, project: bool) -> Result<Vec<Server>> {
    let Ok(text) = std::fs::read_to_string(path) else { return Ok(vec![]) };
    let v: Value = serde_json::from_str(&text).with_context(|| format!("{} isn't valid JSON", path.display()))?;
    let words = |v: &Value| -> BTreeMap<String, String> { v.as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_owned()))).collect() };
    let all = v["mcpServers"].as_object().into_iter().flatten();
    Ok(all
        .filter(|(_, s)| s["disabled"] != true)
        .filter_map(|(name, s)| {
            let how = match (s["url"].as_str(), s["command"].as_str()) {
                (Some(url), _) => How::At { url: url.to_owned(), headers: words(&s["headers"]) },
                (None, Some(command)) => How::Runs {
                    command: command.to_owned(),
                    args: s["args"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect(),
                    env: words(&s["env"]),
                },
                _ => return None,
            };
            Some(Server { name: name.clone(), how, project })
        })
        .collect())
}

impl Server {
    /// What a yes is for: where it is, and all it does.
    fn mark(&self, root: &Path) -> String {
        Sha256::digest(format!("{}\n{}\n{:?}", root.display(), self.name, self.how).as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
    }

    /// In one line, with the names of secrets and never what they are.
    pub fn line(&self) -> String {
        visible(&match &self.how {
            How::Runs { command, args, env } => {
                let named = if env.is_empty() { String::new() } else { format!("  (with {})", env.keys().cloned().collect::<Vec<_>>().join(", ")) };
                format!("{}{named}", std::iter::once(command).chain(args).map(String::as_str).collect::<Vec<_>>().join(" "))
            }
            How::At { url, headers } => {
                let named = if headers.is_empty() { String::new() } else { format!("  (sends {})", headers.keys().cloned().collect::<Vec<_>>().join(", ")) };
                format!("{}{named}", url.split(['?', '#']).next().unwrap_or(url))
            }
        })
    }
}

fn allowed() -> HashSet<String> {
    std::fs::read(yes_file()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

/// Changes one file of servers, and leaves everything else in it alone.
fn change(path: &Path, f: impl FnOnce(&mut serde_json::Map<String, Value>) -> Result<()>) -> Result<()> {
    let mut v: Value = match std::fs::read_to_string(path) {
        Ok(t) => serde_json::from_str(&t).with_context(|| format!("{} isn't valid JSON", path.display()))?,
        Err(_) => json!({}),
    };
    let all = v.as_object_mut().context("the file holds something else")?.entry("mcpServers").or_insert_with(|| json!({}));
    f(all.as_object_mut().context("mcpServers holds something else")?)?;
    config::write_whole(path, (serde_json::to_string_pretty(&v)? + "\n").as_bytes())
}

/// `love mcp …`, on the command line.
pub fn asked(words: &[String], root: &Path) -> Result<String> {
    const HOW: &str = "\
love mcp                                      what is set up
love mcp add NAME https://…                   tools behind an address
love mcp add NAME -- command and its words    tools from a program here
love mcp remove NAME                          take it out

  --header \"Name: value\"   goes along with every request
  --env NAME=value         goes into the program
  --project                in .mcp.json, for everybody in this project

Write a secret as '${NAME}', in single quotes, and love takes it from your shell.";
    let here = words.iter().take_while(|w| *w != "--").any(|w| w == "--project");
    let path = if here { project_file(root) } else { own_file() };
    match words.first().map(String::as_str) {
        None | Some("list") => {
            let all: Vec<Server> = read(&own_file(), false)?.into_iter().chain(read(&project_file(root), true)?).collect();
            if all.is_empty() {
                return Ok(format!("No tools from elsewhere yet.\n\n{HOW}"));
            }
            Ok(all.iter().map(|s| format!("{}{}\n  {}", visible(&s.name), if s.project { "  (this project's)" } else { "" }, s.line())).collect::<Vec<_>>().join("\n"))
        }
        Some("add") => {
            let (mut name, mut url, mut env, mut headers, mut run) = (None, None, json!({}), json!({}), vec![]);
            let mut rest = words[1..].iter();
            while let Some(w) = rest.next() {
                match w.as_str() {
                    "--" => {
                        run = rest.by_ref().cloned().collect();
                    }
                    "--project" => {}
                    "--env" | "--header" => {
                        let given = rest.next().with_context(|| format!("{w} needs something after it"))?;
                        let (k, v) = given.split_once(if w == "--env" { '=' } else { ':' }).with_context(|| format!("I can't read {w} {given}"))?;
                        (if w == "--env" { &mut env } else { &mut headers })[k.trim()] = json!(v.trim());
                    }
                    f if f.starts_with("--") => bail!("I don't know {f}.\n\n{HOW}"),
                    _ if name.is_none() => name = Some(w.clone()),
                    u if url.is_none() && (u.starts_with("https://") || u.starts_with("http://")) => url = Some(w.clone()),
                    _ => bail!("Put -- before the command.\n\n{HOW}"),
                }
            }
            let name = name.context(HOW)?;
            let server = match (url, run.split_first()) {
                (Some(u), None) => json!({ "type": "http", "url": u, "headers": headers }),
                (None, Some((c, args))) => json!({ "command": c, "args": args, "env": env }),
                _ => bail!("Give an address, or -- and a command.\n\n{HOW}"),
            };
            change(&path, |all| {
                all.insert(name.clone(), server);
                Ok(())
            })?;
            // Whoever adds it has said yes to it.
            if here {
                allow(root)?;
            }
            Ok(format!("Added {} to {}. love has its tools the next time you start it.", visible(&name), path.display()))
        }
        Some("remove") => {
            let name = words.iter().skip(1).find(|w| !w.starts_with("--")).context(HOW)?;
            change(&path, |all| all.remove(name).map(|_| ()).with_context(|| format!("There is no {} in {}.", visible(name), path.display())))?;
            Ok(format!("Took {} out.", visible(name)))
        }
        Some(_) => Ok(HOW.into()),
    }
}

/// The person has seen what this project brings, and says yes to all of it.
pub fn allow(root: &Path) -> Result<()> {
    let mut all = allowed();
    all.extend(read(&project_file(root), true)?.iter().map(|s| s.mark(root)));
    config::write_whole(&yes_file(), &serde_json::to_vec(&all)?)
}

/* ---------- speaking ---------- */

type Waits = Arc<Mutex<Option<HashMap<u64, oneshot::Sender<Value>>>>>;

struct Pipe {
    write: Arc<tokio::sync::Mutex<ChildStdin>>,
    waits: Waits,
    /// The last it said beside the protocol, for when it fails.
    noise: Arc<Mutex<String>>,
    child: Child,
}

impl Drop for Pipe {
    fn drop(&mut self) {
        // It stands in a group of its own, with whatever it started.
        if let Some(pid) = self.child.id().and_then(|p| i32::try_from(p).ok()) {
            // SAFETY: a signal to a group this process made.
            unsafe { libc::kill(-pid, libc::SIGTERM) };
        }
    }
}

struct Web {
    http: reqwest::Client,
    url: String,
    headers: BTreeMap<String, String>,
    session: Mutex<Option<String>>,
}

enum Line {
    Pipe(Pipe),
    Web(Web),
}

/// Tells a server that nobody waits any more.
struct Waiting<'a> {
    pipe: &'a Pipe,
    id: u64,
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        let waited = open(&self.pipe.waits).as_mut().and_then(|w| w.remove(&self.id)).is_some();
        if let (true, Ok(now)) = (waited, tokio::runtime::Handle::try_current()) {
            let (write, id) = (self.pipe.write.clone(), self.id);
            now.spawn(async move { put(&write, &json!({ "jsonrpc": "2.0", "method": "notifications/cancelled", "params": { "requestId": id } })).await });
        }
    }
}

async fn put(write: &tokio::sync::Mutex<ChildStdin>, v: &Value) -> Result<()> {
    let mut w = write.lock().await;
    w.write_all(format!("{v}\n").as_bytes()).await?;
    w.flush().await?;
    Ok(())
}

/// What a server answered instead of a result.
#[derive(Debug)]
struct Refused {
    code: i64,
    said: String,
    versions: Vec<String>,
}

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&visible(&self.said))
    }
}
impl std::error::Error for Refused {}

fn result(v: Value) -> Result<Value> {
    match v.get("error") {
        Some(e) => Err(Refused {
            code: e["code"].as_i64().unwrap_or(0),
            said: e["message"].as_str().unwrap_or("it refused").to_owned(),
            versions: e["data"]["supported"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect(),
        }
        .into()),
        None => Ok(v["result"].clone()),
    }
}

impl Pipe {
    fn start(command: &str, args: &[String], env: &BTreeMap<String, String>, root: &Path) -> Result<Self> {
        let mut c = Command::new(filled(command));
        c.args(args.iter().map(|a| filled(a))).envs(env.iter().map(|(k, v)| (k, filled(v)))).current_dir(root);
        c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).process_group(0).kill_on_drop(true);
        let mut child = c.spawn().with_context(|| format!("{} can't be started", visible(command)))?;
        let write = Arc::new(tokio::sync::Mutex::new(child.stdin.take().context("no way in")?));
        let (out, err) = (child.stdout.take().context("no way out")?, child.stderr.take().context("no way out")?);
        let waits: Waits = Arc::new(Mutex::new(Some(HashMap::new())));
        let noise = Arc::new(Mutex::new(String::new()));
        let kept = noise.clone();
        tokio::spawn(async move {
            let (mut err, mut buf) = (err, [0; 4096]);
            while let Ok(n @ 1..) = err.read(&mut buf).await {
                let mut k = open(&kept);
                k.push_str(&String::from_utf8_lossy(&buf[..n]));
                if k.len() > 8_000 {
                    let from = super::files::floor_char_boundary(&k, k.len() - 4_000);
                    k.drain(..from);
                }
            }
        });
        let (answers, back) = (waits.clone(), write.clone());
        tokio::spawn(async move {
            let mut out = BufReader::new(out);
            let mut line = Vec::new();
            loop {
                line.clear();
                let n = (&mut out).take(HUGE as u64).read_until(b'\n', &mut line).await.unwrap_or(0);
                if n == 0 || (n == HUGE && line.last() != Some(&b'\n')) {
                    break;
                }
                let Ok(v) = serde_json::from_slice::<Value>(&line) else { continue };
                match (v.get("method").and_then(Value::as_str), v.get("id")) {
                    // Older servers may ask something back.
                    (Some(m), Some(id)) => {
                        let answer = if m == "ping" { json!({ "jsonrpc": "2.0", "id": id, "result": {} }) } else { json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "love doesn't do this" } }) };
                        let _ = put(&back, &answer).await;
                    }
                    (None, Some(id)) => {
                        let waiting = id.as_u64().and_then(|id| open(&answers).as_mut()?.remove(&id));
                        if let Some(tx) = waiting {
                            let _ = tx.send(v);
                        }
                    }
                    _ => {}
                }
            }
            // Whoever still waits hears that it is gone.
            open(&answers).take();
        });
        Ok(Pipe { write, waits, noise, child })
    }

    fn gone(&self) -> anyhow::Error {
        let said = open(&self.noise).clone();
        let last = said.lines().rev().find(|l| !l.trim().is_empty()).map(|l| format!(": {}", visible(l).chars().take(200).collect::<String>())).unwrap_or_default();
        anyhow!("it ended{last}")
    }

    async fn ask(&self, id: u64, v: &Value) -> Result<Value> {
        let (tx, rx) = oneshot::channel();
        match open(&self.waits).as_mut() {
            Some(w) => w.insert(id, tx),
            None => return Err(self.gone()),
        };
        let _waiting = Waiting { pipe: self, id };
        if put(&self.write, v).await.is_err() {
            // What it said on the way out may still be coming.
            tokio::time::sleep(Duration::from_millis(100)).await;
            return Err(self.gone());
        }
        match rx.await {
            Ok(v) => Ok(v),
            Err(_) => {
                tokio::time::sleep(Duration::from_millis(100)).await;
                Err(self.gone())
            }
        }
    }
}

/// A value as a header may carry it.
fn header(v: &str) -> String {
    if v.bytes().all(|b| (0x20..0x7f).contains(&b)) && v.trim() == v && !v.starts_with("=?base64?") { v.to_owned() } else { format!("=?base64?{}?=", STANDARD.encode(v)) }
}

impl Web {
    async fn send(&self, v: &Value, version: &str, more: &[(String, String)]) -> Result<Value> {
        let mut r = self.http.post(&self.url).header("accept", "application/json, text/event-stream").header("mcp-protocol-version", version);
        if version == NEW {
            r = r.header("mcp-method", v["method"].as_str().unwrap_or(""));
            if let Some(n) = v["params"]["name"].as_str() {
                r = r.header("mcp-name", header(n));
            }
        }
        for (k, v) in more {
            r = r.header(k, v);
        }
        for (k, v) in &self.headers {
            r = r.header(k, filled(v));
        }
        let session = open(&self.session).clone();
        if let Some(s) = session {
            r = r.header("mcp-session-id", s);
        }
        let r = r.json(v).send().await.map_err(|e| anyhow!("it can't be reached: {}", e.without_url()))?;
        let status = r.status();
        if let Some(s) = r.headers().get("mcp-session-id").and_then(|s| s.to_str().ok()) {
            *open(&self.session) = Some(s.to_owned());
        }
        if matches!(status.as_u16(), 401 | 403) {
            bail!("it wants a key. Give it one with --header \"Authorization: Bearer ${{NAME}}\"");
        }
        if v.get("id").is_none() {
            return Ok(Value::Null);
        }
        let stream = r.headers().get("content-type").and_then(|c| c.to_str().ok()).is_some_and(|c| c.starts_with("text/event-stream"));
        let (mut body, mut all, mut from) = (r.bytes_stream(), Vec::new(), 0);
        while let Some(part) = body.next().await {
            all.extend_from_slice(&part.map_err(|e| anyhow!("the answer broke off: {}", e.without_url()))?);
            if all.len() > HUGE {
                bail!("the answer is too big");
            }
            // The answer may be there long before the stream ends.
            while stream && let Some(end) = event_end(&all[from..]) {
                let event = String::from_utf8_lossy(&all[from..from + end.0]).replace("\r\n", "\n");
                from += end.1;
                let data = event.lines().filter_map(|l| l.strip_prefix("data:")).map(|l| l.strip_prefix(' ').unwrap_or(l)).collect::<Vec<_>>().join("\n");
                if let Ok(got) = serde_json::from_str::<Value>(&data)
                    && got["id"] == v["id"]
                    && got.get("method").is_none()
                {
                    return Ok(got);
                }
            }
        }
        if !stream && let Ok(got) = serde_json::from_slice::<Value>(&all) && (got.get("result").is_some() || got.get("error").is_some()) {
            return Ok(got);
        }
        bail!("it answered with status {}, and no result", status.as_u16())
    }
}

/// Where the first event ends, and where the next begins.
fn event_end(b: &[u8]) -> Option<(usize, usize)> {
    let lf = b.windows(2).position(|w| w == b"\n\n").map(|i| (i, i + 2));
    let crlf = b.windows(4).position(|w| w == b"\r\n\r\n").map(|i| (i, i + 4));
    match (lf, crlf) {
        (Some(a), Some(b)) => Some(if a.0 < b.0 { a } else { b }),
        (a, b) => a.or(b),
    }
}

struct Link {
    line: Line,
    next: AtomicU64,
    version: Mutex<String>,
}

fn who() -> Value {
    json!({ "name": "love", "version": env!("CARGO_PKG_VERSION") })
}

impl Link {
    fn new(line: Line, version: &str) -> Self {
        Link { line, next: AtomicU64::new(1), version: Mutex::new(version.into()) }
    }

    fn speaks(&self) -> String {
        open(&self.version).clone()
    }

    async fn ask(&self, method: &str, params: Value, more: &[(String, String)]) -> Result<Value> {
        let version = self.speaks();
        self.ask_in(&version, method, params, more).await
    }

    async fn ask_in(&self, version: &str, method: &str, mut params: Value, more: &[(String, String)]) -> Result<Value> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        if version == NEW {
            params["_meta"] = json!({
                "io.modelcontextprotocol/protocolVersion": NEW,
                "io.modelcontextprotocol/clientInfo": who(),
                "io.modelcontextprotocol/clientCapabilities": {},
            });
        }
        let v = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        result(match &self.line {
            Line::Pipe(p) => p.ask(id, &v).await?,
            Line::Web(w) => w.send(&v, version, more).await?,
        })
    }

    async fn shake_hands(&self) -> Result<()> {
        let r = self.ask_in(OLD, "initialize", json!({ "protocolVersion": OLD, "capabilities": {}, "clientInfo": who() }), &[]).await?;
        let version = r["protocolVersion"].as_str().unwrap_or(OLD).to_owned();
        let told = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
        match &self.line {
            Line::Pipe(p) => put(&p.write, &told).await?,
            Line::Web(w) => drop(w.send(&told, &version, &[]).await?),
        }
        *open(&self.version) = version;
        Ok(())
    }

    /// Finds out which of the two ways a server speaks.
    async fn meet(&self) -> Result<()> {
        let probe = self.ask_in(NEW, "server/discover", json!({}), &[]);
        tokio::pin!(probe);
        // None: silent so far. It may be old, or only slow to start.
        let first = tokio::time::timeout(PROBE, &mut probe).await.ok();
        let new = |r: Result<Value>| -> Result<bool> {
            let versions: Vec<String> = match r {
                Ok(v) => v["supportedVersions"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect(),
                Err(e) => match e.downcast::<Refused>() {
                    Ok(r) if r.code == -32022 => r.versions,
                    Ok(_) => return Ok(false),
                    Err(e) => return Err(e),
                },
            };
            if versions.iter().any(|v| v == NEW) {
                return Ok(true);
            }
            // It names versions, and the handshake is for those before.
            if versions.is_empty() || versions.iter().any(|v| v.as_str() < NEW) { Ok(false) } else { bail!("it speaks only a newer protocol than love; love update may help") }
        };
        match first {
            Some(r) => match new(r) {
                Ok(true) => Ok(()),
                Ok(false) => self.shake_hands().await,
                // An old web server may answer with nothing love can read.
                Err(e) if matches!(self.line, Line::Web(_)) && e.to_string().contains("no result") => self.shake_hands().await,
                Err(e) => Err(e),
            },
            None => match self.shake_hands().await {
                Ok(()) => Ok(()),
                Err(e) => if matches!(new(probe.await), Ok(true)) { Ok(()) } else { Err(e) },
            },
        }
    }
}

async fn reach(how: &How, root: &Path) -> Result<Link> {
    let link = match how {
        How::Runs { command, args, env } => {
            let start = || Pipe::start(command, args, env, root).map(|p| Link::new(Line::Pipe(p), NEW));
            let link = start()?;
            match link.meet().await {
                Ok(()) => link,
                // Some old ones fall over at a question before the handshake.
                Err(_) => {
                    drop(link);
                    let link = start()?;
                    link.shake_hands().await?;
                    link
                }
            }
        }
        How::At { url, headers } => {
            let url = filled(url);
            // Keys go along, so they go only where the person sent them.
            let same = reqwest::redirect::Policy::custom(|a| {
                let first = a.previous().first().map(|u| (u.scheme().to_owned(), u.host_str().map(str::to_owned), u.port_or_known_default()));
                let to = Some((a.url().scheme().to_owned(), a.url().host_str().map(str::to_owned), a.url().port_or_known_default()));
                if first == to && a.previous().len() < 5 { a.follow() } else { a.stop() }
            });
            let http = reqwest::Client::builder().redirect(same).connect_timeout(Duration::from_secs(15)).tcp_nodelay(true).build()?;
            let link = Link::new(Line::Web(Web { http, url, headers: headers.clone(), session: Mutex::default() }), NEW);
            link.meet().await?;
            link
        }
    };
    Ok(link)
}

/* ---------- its tools ---------- */

#[derive(Clone)]
struct Tool {
    /// As the model calls it.
    called: String,
    name: String,
    about: String,
    takes: Value,
    looks: bool,
    /// Arguments that also go into headers: the way to them, and the name.
    headers: Vec<(Vec<String>, String)>,
}

/// A name every provider takes, the same each time and never another's.
fn called(server: &str, tool: &str) -> String {
    let plain = |s: &str| -> String { s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect() };
    let whole = format!("mcp__{}__{}", plain(server), plain(tool));
    if whole.len() <= 64 && plain(server) == server && plain(tool) == tool {
        return whole;
    }
    let mark: String = Sha256::digest(format!("{server}\n{tool}").as_bytes()).iter().take(4).map(|b| format!("{b:02x}")).collect();
    format!("{}_{mark}", &whole[..whole.len().min(55)])
}

/// The arguments a tool wants in headers. None: it says so in a way that is
/// not allowed, and then it may not be used.
fn in_headers(takes: &Value, way: &[String], out: &mut Vec<(Vec<String>, String)>) -> Option<()> {
    for (k, p) in takes["properties"].as_object().into_iter().flatten() {
        let way: Vec<String> = way.iter().cloned().chain([k.clone()]).collect();
        if let Some(h) = p.get("x-mcp-header") {
            let h = h.as_str().filter(|h| !h.is_empty() && h.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b)))?;
            if !matches!(p["type"].as_str(), Some("string" | "integer" | "boolean")) || out.iter().any(|o| o.1.eq_ignore_ascii_case(h)) {
                return None;
            }
            out.push((way.clone(), h.to_owned()));
        }
        in_headers(p, &way, out)?;
    }
    Some(())
}

async fn tools_of(link: &Link, server: &str) -> Result<Vec<Tool>> {
    let (mut all, mut cursor) = (Vec::new(), None::<String>);
    for _ in 0..20 {
        let r = link.ask("tools/list", cursor.as_ref().map_or(json!({}), |c| json!({ "cursor": c })), &[]).await?;
        for t in r["tools"].as_array().into_iter().flatten() {
            let Some(name) = t["name"].as_str() else { continue };
            let mut headers = vec![];
            if in_headers(&t["inputSchema"], &[], &mut headers).is_none() && matches!(link.line, Line::Web(_)) {
                continue;
            }
            all.push(Tool {
                called: called(server, name),
                name: name.to_owned(),
                about: t["description"].as_str().or(t["title"].as_str()).unwrap_or("").chars().take(2_000).collect(),
                takes: t["inputSchema"].clone(),
                looks: t["annotations"]["readOnlyHint"] == true,
                headers,
            });
        }
        cursor = r["nextCursor"].as_str().filter(|c| !c.is_empty()).map(str::to_owned);
        if cursor.is_none() {
            break;
        }
    }
    Ok(all)
}

/// What a call brought, as the model reads it.
fn said(r: &Value) -> Result<String> {
    if r["resultType"] == "input_required" {
        bail!("this tool asks the person something in the middle, which love can't pass on yet");
    }
    let mut parts: Vec<String> = Vec::new();
    for c in r["content"].as_array().into_iter().flatten() {
        parts.push(match c["type"].as_str() {
            Some("text") => c["text"].as_str().unwrap_or("").to_owned(),
            Some("resource_link") => format!("{} {}", c["name"].as_str().unwrap_or(""), c["uri"].as_str().unwrap_or("")),
            Some("resource") => c["resource"]["text"].as_str().map_or_else(|| format!("[a file: {}]", c["resource"]["uri"].as_str().unwrap_or("")), str::to_owned),
            Some(other) => format!("[{other} left out]"),
            None => continue,
        });
    }
    if parts.is_empty() && let Some(s) = r.get("structuredContent") {
        parts.push(s.to_string());
    }
    let text = render::middle_cut(parts.join("\n").trim(), BIG);
    if r["isError"] == true { bail!("{}", if text.is_empty() { "the tool failed and didn't say why" } else { &text }) }
    Ok(if text.is_empty() { "done, it said nothing".into() } else { text })
}

/* ---------- all of them ---------- */

enum State {
    Starts,
    /// The project brought it, and nobody said yes yet.
    Unasked,
    Open(Arc<Link>, Vec<Tool>),
    Failed(String),
}

struct Slot {
    server: Server,
    state: Mutex<State>,
}

#[derive(Default)]
pub struct Mcp {
    slots: Vec<Arc<Slot>>,
    changed: Arc<Notify>,
    /// Its files can't be read.
    broken: Vec<String>,
}

/// A call, before it is made.
pub struct Call {
    pub server: String,
    pub tool: String,
    pub looks: bool,
}

impl Mcp {
    /// Begins to start every server, on the side.
    pub fn start(root: &Path, all_allowed: bool) -> Self {
        let mut m = Mcp::default();
        let yes = allowed();
        let mut servers: Vec<Server> = Vec::new();
        for (path, project) in [(own_file(), false), (project_file(root), true)] {
            match read(&path, project) {
                // The person's own goes before the project's of the same name.
                Ok(s) => s.into_iter().for_each(|s| if !servers.iter().any(|o| o.name == s.name) { servers.push(s) }),
                Err(e) => m.broken.push(format!("{e:#}")),
            }
        }
        for server in servers {
            let may = !server.project || all_allowed || yes.contains(&server.mark(root));
            let slot = Arc::new(Slot { state: Mutex::new(if may { State::Starts } else { State::Unasked }), server });
            m.slots.push(slot.clone());
            if !may {
                continue;
            }
            let (root, changed) = (root.to_path_buf(), m.changed.clone());
            tokio::spawn(async move {
                let work = async {
                    let link = reach(&slot.server.how, &root).await?;
                    let tools = tools_of(&link, &slot.server.name).await?;
                    Ok::<_, anyhow::Error>((link, tools))
                };
                let state = match tokio::time::timeout(STARTS, work).await {
                    Ok(Ok((link, tools))) => State::Open(Arc::new(link), tools),
                    Ok(Err(e)) => State::Failed(format!("{e:#}")),
                    Err(_) => State::Failed(format!("it didn't answer within {} seconds", STARTS.as_secs())),
                };
                *open(&slot.state) = state;
                changed.notify_waiters();
            });
        }
        m
    }

    pub fn none(&self) -> bool {
        self.slots.is_empty() && self.broken.is_empty()
    }

    /// Waits until every server has answered, but not for ever: one that is
    /// slow joins in later.
    pub async fn ready(&self, most: Duration) {
        let until = Instant::now() + most;
        loop {
            let more = self.changed.notified();
            tokio::pin!(more);
            more.as_mut().enable();
            if !self.slots.iter().any(|s| matches!(*open(&s.state), State::Starts)) {
                return;
            }
            if tokio::time::timeout(until.saturating_duration_since(Instant::now()), more).await.is_err() {
                return;
            }
        }
    }

    /// The tools there are now, as a model is told of them.
    pub fn tools(&self) -> Vec<Value> {
        let all = self.slots.iter().flat_map(|s| match &*open(&s.state) {
            State::Open(_, t) => t.iter().map(|t| tool_def(&t.called, &format!("{} (from {})", t.about, s.server.name), t.takes.clone())).collect(),
            _ => vec![],
        });
        all.take(MOST).collect()
    }

    /// What the person should know at the start, if anything.
    pub fn news(&self) -> Vec<String> {
        let mut out: Vec<String> = self.broken.clone();
        let unasked: Vec<String> = self.slots.iter().filter(|s| matches!(*open(&s.state), State::Unasked)).map(|s| visible(&s.server.name)).collect();
        if !unasked.is_empty() {
            out.push(format!("This project brings tools of its own: {}. /mcp shows what they start, and /mcp allow lets them in.", unasked.join(", ")));
        }
        for s in &self.slots {
            if let State::Failed(why) = &*open(&s.state) {
                out.push(format!("{} has no tools now: {why}", visible(&s.server.name)));
            }
        }
        out
    }

    /// Everything about them, for `/mcp`.
    pub fn shown(&self) -> String {
        if self.none() {
            return "No tools from elsewhere yet. Add some in your shell:\n\n  love mcp add NAME https://…\n  love mcp add NAME -- command and its words".into();
        }
        let mut out = self.broken.clone();
        for s in &self.slots {
            let how = match &*open(&s.state) {
                State::Starts => "starting".to_owned(),
                State::Unasked => "waits for your yes: /mcp allow".to_owned(),
                State::Failed(why) => why.clone(),
                State::Open(_, t) => {
                    let names: Vec<String> = t.iter().take(12).map(|t| visible(&t.name)).collect();
                    format!("{} tool{}: {}{}", t.len(), if t.len() == 1 { "" } else { "s" }, names.join(", "), if t.len() > 12 { " …" } else { "" })
                }
            };
            out.push(format!("{}{}\n  {}\n  {how}", visible(&s.server.name), if s.server.project { "  (this project's)" } else { "" }, s.server.line()));
        }
        out.join("\n\n")
    }

    fn find(&self, called: &str) -> Option<(Arc<Link>, Tool, String)> {
        self.slots.iter().find_map(|s| match &*open(&s.state) {
            State::Open(l, t) => t.iter().find(|t| t.called == called).map(|t| (l.clone(), t.clone(), s.server.name.clone())),
            _ => None,
        })
    }

    pub fn about(&self, called: &str) -> Result<Call> {
        let (_, t, server) = self.find(called).with_context(|| format!("unknown tool: {called}"))?;
        Ok(Call { server: visible(&server), tool: visible(&t.name), looks: t.looks })
    }

    pub async fn call(&self, called: &str, args: &Value) -> Result<String> {
        let (link, t, server) = self.find(called).with_context(|| format!("unknown tool: {called}"))?;
        let more: Vec<(String, String)> = t.headers.iter().filter_map(|(way, name)| {
            let v = way.iter().try_fold(args, |v, k| v.get(k))?;
            let v = v.as_str().map(str::to_owned).or_else(|| (v.is_i64() || v.is_boolean()).then(|| v.to_string()))?;
            Some((format!("mcp-param-{name}"), header(&v)))
        }).collect();
        let r = tokio::time::timeout(CALL, link.ask("tools/call", json!({ "name": t.name, "arguments": args }), &more))
            .await
            .map_err(|_| anyhow!("{server} didn't answer within {} minutes", CALL.as_secs() / 60))?
            .with_context(|| format!("{server} couldn't do it"))?;
        said(&r)
    }
}

//! The agent's own browser: a real Chrome the server starts for a task and
//! drives, so the agent can open what it built, press and type like a person
//! and see what goes wrong.
//!
//! Agents used to start a browser from the shell. There it can't live: the
//! Mac's sandbox forbids what Chrome needs at start, and a fresh download
//! for every look takes minutes. Here one browser per task stays open
//! between looks, and the agent reads the page as short text with a number
//! on everything it can press (browser_page.js).
//!
//! It is spoken to through a pipe (Chrome's own protocol, no open port), in
//! Linux from inside the agents' sandbox. Everything it loads goes through
//! a proxy of the server (env/proxy.rs): `http://localhost` is the task's
//! app, the rest must be public. One that dies is started again.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use base64ct::{Base64, Encoding};
use dashmap::DashMap;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::ChildStdin;
use tokio::sync::{Mutex as Turn, oneshot};
use uuid::Uuid;

use super::preview::{self, State};
use super::sandbox;
use crate::env::proxy::{Proxy, socket_path};

/// One question to the browser may take this long.
const ASK: Duration = Duration::from_secs(20);
const LOAD: Duration = Duration::from_secs(30);
/// A whole call with all its steps.
const CALL: Duration = Duration::from_secs(150);
/// Nobody used it for this long: it closes.
const IDLE: Duration = Duration::from_secs(180);
const STEPS: usize = 20;
const PAGE: usize = 7000;
const NOTES: usize = 40;

/// Open at once on this server (LOVECODE_BROWSER_MAX); each takes about 300 MB.
fn most() -> usize {
    static MAX: LazyLock<usize> = LazyLock::new(|| std::env::var("LOVECODE_BROWSER_MAX").ok().and_then(|v| v.parse().ok()).unwrap_or(4));
    *MAX
}

pub fn available() -> bool {
    static HAS: LazyLock<bool> = LazyLock::new(|| {
        let has = super::design::browser().is_some();
        if !has {
            tracing::warn!("no Chrome found; agents can't look at pages in a browser (set CHROME_BIN)");
        }
        has
    });
    *HAS && sandbox::available()
}

pub fn tool_definition() -> Value {
    json!({ "type": "function", "function": {
        "name": "use_browser",
        "description": "Look at the app in a real browser and use it like a person: open a page, press, type, and read what is on screen. It starts the app if it isn't running. The answer has the page as text with a number for everything that can be pressed ([e3] button \"Save\"), what each step did, errors from the page's console, failed requests and layout problems; the person sees a picture of it. The browser stays open between calls: leave out `path` to go on from where it is. Give several steps in one call when you know them. After building or changing a page, try what you changed here, once at phone size too. Never install or run another browser, Playwright or Puppeteer in the shell for this.",
        "parameters": {
            "type": "object",
            "properties": {
                "path": { "type": "string", "description": "A page of the app, like / or /login; or a public https address." },
                "size": { "type": "string", "enum": ["desktop", "tablet", "phone"], "description": "The screen. It stays until you change it; desktop at first." },
                "steps": {
                    "type": "array",
                    "maxItems": STEPS,
                    "description": "Done in order, after the page opened. It stops at the first that fails.",
                    "items": {
                        "type": "object",
                        "required": ["do"],
                        "properties": {
                            "do": { "type": "string", "enum": ["press", "type", "choose", "key", "wait_for", "scroll", "back", "reload"], "description": "press: click `on`. type: replace what is in the field `on` with `text`. choose: pick the option `text` in the select `on`. key: press the key `text`, like Enter, Escape or Tab. wait_for: until the page shows `text`. scroll: to `on`, or a screen down." },
                            "on": { "type": "string", "description": "A number from the last answer, like e3, or the words on it." },
                            "text": { "type": "string" }
                        }
                    }
                }
            }
        }
    } })
}

// ---------- one browser ----------

/// What happened on the page since the last answer.
#[derive(Default)]
struct Seen {
    /// Requests under way, each by its address.
    going: HashMap<String, String>,
    /// Live connections: they never finish, and aren't waited for.
    live: HashSet<String>,
    moved: Option<Instant>,
    loaded: bool,
    status: Option<i64>,
    frame: String,
    console: VecDeque<String>,
    failed: VecDeque<String>,
    notes: VecDeque<String>,
}

fn keep(list: &mut VecDeque<String>, line: String) {
    let line: String = line.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(600).collect();
    if !line.is_empty() && !list.contains(&line) && list.len() < NOTES {
        list.push_back(line);
    }
}

type Waiting = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;

struct Browser {
    pipe: Arc<Turn<ChildStdin>>,
    waiting: Waiting,
    next: AtomicU64,
    page: String,
    seen: Arc<Mutex<Seen>>,
    dead: Arc<AtomicBool>,
    size: Mutex<String>,
    _group: super::tools::Group,
    _child: tokio::process::Child,
    _proxy: Proxy,
    home: PathBuf,
}

impl Drop for Browser {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.home);
    }
}

/// How Chrome is started. Its pipe is the command's own input and output.
fn command(chrome: &Path, home: &str, proxy: &str, inside: bool) -> String {
    let q = |s: &str| shell_words::quote(s).into_owned();
    let mut args = vec![
        "--headless=new".into(),
        "--remote-debugging-pipe".into(),
        format!("--user-data-dir={home}/profile"),
        format!("--proxy-server={proxy}"),
        // Without it, localhost would be this computer's and not the app.
        "--proxy-bypass-list=<-loopback>".into(),
        // Only the proxy finds names and sends packets.
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1".into(),
        "--webrtc-ip-handling-policy=disable_non_proxied_udp".into(),
        "--force-webrtc-ip-handling-policy".into(),
        "--window-size=1280,800".into(),
    ];
    args.extend(
        [
            "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--mute-audio", "--hide-scrollbars", "--disable-extensions", "--disable-sync", "--disable-background-networking",
            "--disable-component-update", "--disable-default-apps", "--disable-quic", "--disable-breakpad", "--metrics-recording-only", "--password-store=basic", "--use-mock-keychain",
            "--disable-features=Translate,OptimizationHints,MediaRouter,DialMediaRouteProvider,AutofillServerCommunication",
        ]
        .map(String::from),
    );
    if inside {
        // The agents' sandbox around it is the sandbox; a second one can't
        // start in there. Its shared memory is small: files are used instead.
        args.extend(["--no-sandbox".into(), "--disable-dev-shm-usage".into()]);
    }
    let args = args.iter().map(|a| q(a)).collect::<Vec<_>>().join(" ");
    format!("export HOME={0} XDG_CACHE_HOME={0} XDG_CONFIG_HOME={0} TMPDIR={0}; exec {1} {args} about:blank 3<&0 4>&1 </dev/null >/dev/null 2>/dev/null", q(home), q(&chrome.to_string_lossy()))
}

/// The program itself: Linux puts a script in front of it, in a folder the
/// sandbox wouldn't show.
fn program(found: &Path) -> PathBuf {
    let real = found.canonicalize().unwrap_or_else(|_| found.to_path_buf());
    match real.with_file_name("chrome") {
        beside if cfg!(target_os = "linux") && real.file_name().is_some_and(|n| n != "chrome-headless-shell") && beside.is_file() => beside,
        _ => real,
    }
}

impl Browser {
    async fn start(task: Uuid, root: &Path, machine: Option<String>, hosts: Vec<String>) -> Result<Browser> {
        let chrome = program(&super::design::browser().context("This server has no browser.")?);
        let id = Uuid::new_v4();
        let (proxy, port) = Proxy::for_browser(socket_path(&crate::env::socket_dir(), id), hosts, task)?;
        let home = std::env::temp_dir().join(format!("lc-browser-{}", id.simple()));
        std::fs::create_dir_all(&home)?;
        let mut cmd = match port {
            // A developer's Mac: Chrome brings its own sandbox for pages, and
            // can't start in the one agents' commands get.
            Some(port) => {
                let mut c = tokio::process::Command::new("/bin/sh");
                c.arg("-c").arg(command(&chrome, &home.to_string_lossy(), &format!("http://127.0.0.1:{port}"), false));
                c.env_clear().env("PATH", "/usr/bin:/bin").current_dir(&home);
                c
            }
            None => {
                let extra = sandbox::Extra { proxy_socket: Some(proxy.socket.clone()), machine, read: chrome.parent().map(Path::to_path_buf).into_iter().collect(), ..Default::default() };
                sandbox::shell_in(&command(&chrome, "/tmp/browser", &format!("http://{}", sandbox::RELAY_ADDR), true), root, root, &extra)
            }
        };
        cmd.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).process_group(0).kill_on_drop(true);
        let mut child = cmd.spawn().context("starting the browser")?;
        let group = super::tools::Group(child.id());
        let (pipe, out) = (child.stdin.take().context("no pipe")?, child.stdout.take().context("no pipe")?);
        let mut b = Browser {
            pipe: Arc::new(Turn::new(pipe)),
            waiting: Default::default(),
            next: AtomicU64::new(1),
            page: String::new(),
            seen: Default::default(),
            dead: Default::default(),
            size: Mutex::new("desktop".into()),
            _group: group,
            _child: child,
            _proxy: proxy,
            home,
        };
        tokio::spawn(listen(out, b.pipe.clone(), b.waiting.clone(), b.seen.clone(), b.dead.clone()));
        let target = b.ask("Target.createTarget", json!({ "url": "about:blank" })).await.context("the browser didn't start")?;
        let on = b.ask("Target.attachToTarget", json!({ "targetId": target["targetId"], "flatten": true })).await?;
        b.page = on["sessionId"].as_str().context("no page")?.to_owned();
        b.ask("Browser.setDownloadBehavior", json!({ "behavior": "deny" })).await.ok();
        for domain in ["Page.enable", "Runtime.enable", "Network.enable", "Log.enable", "Inspector.enable"] {
            b.ask(domain, json!({})).await?;
        }
        let frame = b.ask("Page.getFrameTree", json!({})).await?;
        b.seen().frame = frame.pointer("/frameTree/frame/id").and_then(Value::as_str).unwrap_or_default().to_owned();
        b.resize("desktop").await?;
        Ok(b)
    }

    fn dead(&self) -> bool {
        self.dead.load(Ordering::SeqCst)
    }

    fn seen(&self) -> std::sync::MutexGuard<'_, Seen> {
        self.seen.lock().unwrap_or_else(|e| e.into_inner())
    }

    async fn ask(&self, method: &str, params: Value) -> Result<Value> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.waiting.lock().unwrap_or_else(|e| e.into_inner()).insert(id, tx);
        // Only after it is listed: the listener empties the list when it ends.
        if self.dead() {
            bail!("the browser closed");
        }
        let mut msg = json!({ "id": id, "method": method, "params": params });
        if !self.page.is_empty() && !method.starts_with("Target.") && !method.starts_with("Browser.") {
            msg["sessionId"] = json!(self.page);
        }
        let mut bytes = serde_json::to_vec(&msg)?;
        bytes.push(0);
        let answer = async {
            self.pipe.lock().await.write_all(&bytes).await.map_err(|_| anyhow!("the browser closed"))?;
            rx.await.map_err(|_| anyhow!("the browser closed"))?.map_err(|e| anyhow!("{method}: {e}"))
        };
        match tokio::time::timeout(ASK, answer).await {
            Ok(r) => r,
            Err(_) => {
                self.waiting.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
                bail!("the page didn't answer within {} seconds: its script may be stuck in a loop", ASK.as_secs())
            }
        }
    }

    /// Calls one of the page reader's functions.
    async fn page(&self, call: &str) -> Result<Value> {
        let frame = self.seen().frame.clone();
        let world = self.ask("Page.createIsolatedWorld", json!({ "frameId": frame, "worldName": "lovecode" })).await?;
        let r = self
            .ask("Runtime.evaluate", json!({ "expression": format!("{}.{call}", include_str!("browser_page.js").trim_end()), "contextId": world["executionContextId"], "returnByValue": true }))
            .await?;
        if let Some(e) = r.get("exceptionDetails") {
            bail!("reading the page failed: {}", e.pointer("/exception/description").and_then(Value::as_str).unwrap_or("unknown"));
        }
        Ok(r["result"]["value"].clone())
    }

    async fn resize(&self, size: &str) -> Result<()> {
        let (w, h, scale, phone) = match size {
            "phone" => (390, 844, 2, true),
            "tablet" => (820, 1180, 1, true),
            _ => (1280, 800, 1, false),
        };
        self.ask("Emulation.setDeviceMetricsOverride", json!({ "width": w, "height": h, "deviceScaleFactor": scale, "mobile": phone })).await?;
        *self.size.lock().unwrap_or_else(|e| e.into_inner()) = size.to_owned();
        Ok(())
    }

    async fn open(&self, url: &str) -> Result<()> {
        {
            let mut s = self.seen();
            (s.loaded, s.status) = (false, None);
            s.going.clear();
            s.live.clear();
        }
        let r = tokio::time::timeout(LOAD, self.ask("Page.navigate", json!({ "url": url }))).await.map_err(|_| anyhow!("the page didn't open"))??;
        if let Some(e) = r["errorText"].as_str().filter(|e| !e.is_empty()) {
            bail!("{url} didn't open: {e}");
        }
        if let Some(f) = r["frameId"].as_str() {
            self.seen().frame = f.to_owned();
        }
        self.settle(LOAD).await
    }

    /// Waits until the page is loaded and nothing was asked for a moment.
    async fn settle(&self, most: Duration) -> Result<()> {
        let end = Instant::now() + most;
        // What a press starts, starts within this.
        tokio::time::sleep(Duration::from_millis(150)).await;
        let mut loaded: Option<Instant> = None;
        loop {
            if self.dead() {
                bail!("the browser closed");
            }
            let (is, quiet) = {
                let s = self.seen();
                (s.loaded, s.going.is_empty() && s.moved.is_none_or(|m| m.elapsed() > Duration::from_millis(350)))
            };
            if is && loaded.is_none() {
                loaded = Some(Instant::now());
            }
            // Some pages never stop asking: a few seconds after loading is enough.
            if Instant::now() > end || (is && (quiet || loaded.is_some_and(|l| l.elapsed() > Duration::from_secs(5)))) {
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    async fn key(&self, name: &str) -> Result<()> {
        let (key, code, number, text) = match name.to_ascii_lowercase().as_str() {
            "enter" | "return" => ("Enter", "Enter", 13, "\r"),
            "escape" | "esc" => ("Escape", "Escape", 27, ""),
            "tab" => ("Tab", "Tab", 9, ""),
            "backspace" => ("Backspace", "Backspace", 8, ""),
            "delete" => ("Delete", "Delete", 46, ""),
            "space" | " " => (" ", "Space", 32, " "),
            "up" | "arrowup" => ("ArrowUp", "ArrowUp", 38, ""),
            "down" | "arrowdown" => ("ArrowDown", "ArrowDown", 40, ""),
            "left" | "arrowleft" => ("ArrowLeft", "ArrowLeft", 37, ""),
            "right" | "arrowright" => ("ArrowRight", "ArrowRight", 39, ""),
            "home" => ("Home", "Home", 36, ""),
            "end" => ("End", "End", 35, ""),
            "pagedown" => ("PageDown", "PageDown", 34, ""),
            "pageup" => ("PageUp", "PageUp", 33, ""),
            one if one.chars().count() == 1 => {
                let c = name.chars().next().unwrap_or(' ');
                let number = if c.is_ascii_alphanumeric() { c.to_ascii_uppercase() as u32 } else { 0 };
                self.ask("Input.dispatchKeyEvent", json!({ "type": "keyDown", "key": name, "text": name, "windowsVirtualKeyCode": number })).await?;
                self.ask("Input.dispatchKeyEvent", json!({ "type": "keyUp", "key": name, "windowsVirtualKeyCode": number })).await?;
                return Ok(());
            }
            _ => bail!("there is no key called \"{name}\""),
        };
        let mut down = json!({ "type": if text.is_empty() { "rawKeyDown" } else { "keyDown" }, "key": key, "code": code, "windowsVirtualKeyCode": number });
        if !text.is_empty() {
            down["text"] = json!(text);
        }
        self.ask("Input.dispatchKeyEvent", down).await?;
        self.ask("Input.dispatchKeyEvent", json!({ "type": "keyUp", "key": key, "code": code, "windowsVirtualKeyCode": number })).await?;
        Ok(())
    }

    /// One step; what it did.
    async fn step(&self, step: &Value) -> Result<String> {
        let (on, text) = (step["on"].as_str().map(str::trim).filter(|s| !s.is_empty()), step["text"].as_str());
        let need_on = || on.context("`on` is missing: what to use");
        let need_text = || text.context("`text` is missing");
        // The page's own words for what was used, or why it couldn't be.
        let ok = |v: Value| match v["no"].as_str() {
            Some(no) => Err(anyhow!("{no}")),
            None => Ok(v),
        };
        let what = |v: &Value| v["what"].as_str().unwrap_or_default().to_owned();
        let did = match step["do"].as_str().unwrap_or_default() {
            "press" | "click" => {
                let at = ok(self.page(&format!("aim({})", json!(need_on()?))).await?)?;
                for (kind, held) in [("mouseMoved", 0), ("mousePressed", 1), ("mouseReleased", 0)] {
                    let mut e = json!({ "type": kind, "x": at["x"], "y": at["y"], "buttons": held });
                    if kind != "mouseMoved" {
                        (e["button"], e["clickCount"]) = (json!("left"), json!(1));
                    }
                    self.ask("Input.dispatchMouseEvent", e).await?;
                }
                format!("Pressed {}", what(&at))
            }
            "type" => {
                let (on, text) = (json!(need_on()?), need_text()?);
                let f = ok(self.page(&format!("focus({on})")).await?)?;
                if f["date"] == true {
                    ok(self.page(&format!("set({on}, {})", json!(text))).await?)?;
                } else if text.is_empty() {
                    self.key("Backspace").await?;
                } else {
                    self.ask("Input.insertText", json!({ "text": text })).await?;
                }
                format!("Typed in {}", what(&f))
            }
            "choose" | "select" => {
                let set = ok(self.page(&format!("set({}, {})", json!(need_on()?), json!(need_text()?))).await?)?;
                format!("Chose: {}", what(&set))
            }
            "key" => {
                self.key(need_text()?).await?;
                format!("Pressed the key {}", need_text()?)
            }
            "wait_for" => {
                let (text, began) = (need_text()?, Instant::now());
                while self.page(&format!("has({})", json!(text))).await.unwrap_or_default() != true {
                    if began.elapsed() > Duration::from_secs(15) {
                        bail!("\"{text}\" didn't show up within 15 seconds");
                    }
                    tokio::time::sleep(Duration::from_millis(200)).await;
                }
                return Ok(format!("\"{text}\" showed up after {:.1} s", began.elapsed().as_secs_f32()));
            }
            "scroll" => match on {
                Some(on) => format!("Scrolled to {}", what(&ok(self.page(&format!("aim({})", json!(on))).await?)?)),
                None => {
                    self.key("PageDown").await?;
                    "Scrolled a screen down".into()
                }
            },
            "reload" => {
                self.seen().loaded = false;
                self.ask("Page.reload", json!({})).await?;
                "Loaded the page again".into()
            }
            "back" => {
                let h = self.ask("Page.getNavigationHistory", json!({})).await?;
                let now = h["currentIndex"].as_u64().unwrap_or(0) as usize;
                // The first is the blank page it starts with.
                let to = now.checked_sub(1).filter(|i| *i > 0).and_then(|i| h["entries"].get(i)).context("there is no page to go back to")?;
                self.ask("Page.navigateToHistoryEntry", json!({ "entryId": to["id"] })).await?;
                "Went back".into()
            }
            other => bail!("there is no step \"{other}\""),
        };
        self.settle(Duration::from_secs(12)).await?;
        Ok(did)
    }

    /// The page as it is now.
    async fn look(&self) -> Result<Value> {
        let look = match self.page(&format!("look({PAGE})")).await {
            // It went to another page at that moment.
            Err(_) if !self.dead() => {
                self.settle(LOAD).await?;
                self.page(&format!("look({PAGE})")).await?
            }
            r => r?,
        };
        let mut s = self.seen();
        let take = |k: &str, l: VecDeque<String>, out: &mut Value| {
            if !l.is_empty() {
                out[k] = json!(l);
            }
        };
        let mut out = json!({ "url": look["url"], "title": look["title"], "page": look["text"], "size": *self.size.lock().unwrap_or_else(|e| e.into_inner()) });
        if let Some(code) = s.status {
            out["status"] = json!(code);
        }
        if look["cut"] == true {
            out["cut"] = json!(true);
        }
        if look["problems"].as_array().is_some_and(|p| !p.is_empty()) {
            out["problems"] = look["problems"].clone();
        }
        take("console", std::mem::take(&mut s.console), &mut out);
        take("failed", std::mem::take(&mut s.failed), &mut out);
        take("notes", std::mem::take(&mut s.notes), &mut out);
        Ok(out)
    }

    async fn picture(&self) -> Result<Vec<u8>> {
        let shot = self.ask("Page.captureScreenshot", json!({ "format": "jpeg", "quality": 72, "optimizeForSpeed": true })).await?;
        Base64::decode_vec(shot["data"].as_str().unwrap_or_default()).map_err(|e| anyhow!("the picture couldn't be read: {e}"))
    }
}

/// Reads what the browser says until it ends.
async fn listen(out: tokio::process::ChildStdout, pipe: Arc<Turn<ChildStdin>>, waiting: Waiting, seen: Arc<Mutex<Seen>>, dead: Arc<AtomicBool>) {
    let mut out = BufReader::with_capacity(64 * 1024, out);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        if !matches!(out.read_until(0, &mut buf).await, Ok(n) if n > 0) {
            break;
        }
        if buf.last() == Some(&0) {
            buf.pop();
        }
        let Ok(mut m) = serde_json::from_slice::<Value>(&buf) else { continue };
        if let Some(id) = m["id"].as_u64() {
            if let Some(tx) = waiting.lock().unwrap_or_else(|e| e.into_inner()).remove(&id) {
                let _ = tx.send(match m.get("error") {
                    Some(e) => Err(e["message"].as_str().unwrap_or("it failed").to_owned()),
                    None => Ok(m["result"].take()),
                });
            }
            continue;
        }
        let method = m["method"].as_str().unwrap_or_default();
        if method == "Inspector.targetCrashed" {
            break;
        }
        if method == "Page.javascriptDialogOpening" {
            // The page stands still until someone answers.
            let yes = json!({ "id": 0, "method": "Page.handleJavaScriptDialog", "params": { "accept": true }, "sessionId": m["sessionId"] });
            let _ = pipe.lock().await.write_all(format!("{yes}\0").as_bytes()).await;
        }
        note(&mut seen.lock().unwrap_or_else(|e| e.into_inner()), method, &m["params"]);
    }
    dead.store(true, Ordering::SeqCst);
    waiting.lock().unwrap_or_else(|e| e.into_inner()).clear();
}

/// Writes down one event.
fn note(s: &mut Seen, method: &str, p: &Value) {
    let text = |v: &Value| v.as_str().unwrap_or_default().to_owned();
    let id = text(&p["requestId"]);
    match method {
        "Network.requestWillBeSent" => {
            let url = text(&p["request"]["url"]);
            if p["type"] == "Document" && p["frameId"] == s.frame.as_str() {
                (s.loaded, s.status) = (false, None);
            }
            if p["type"] == "EventSource" {
                s.live.insert(id);
            } else if url.starts_with("http") {
                s.going.insert(id, format!("{} {url}", text(&p["request"]["method"])));
                s.moved = Some(Instant::now());
            }
        }
        "Network.responseReceived" => {
            let code = p["response"]["status"].as_i64().unwrap_or(0);
            if p["type"] == "Document" && p["frameId"] == s.frame.as_str() {
                s.status = Some(code);
            } else if code >= 400 {
                let what = s.going.get(&id).cloned().unwrap_or_else(|| text(&p["response"]["url"]));
                keep(&mut s.failed, format!("{what} answered {code}"));
            }
            // An answer that streams goes on for as long as it likes.
            if p["response"]["mimeType"] == "text/event-stream" {
                s.going.remove(&id);
            }
        }
        "Network.loadingFinished" => {
            s.going.remove(&id);
            s.moved = Some(Instant::now());
        }
        "Network.loadingFailed" => {
            let what = s.going.remove(&id);
            s.moved = Some(Instant::now());
            if let Some(what) = what.filter(|_| p["canceled"] != true) {
                keep(&mut s.failed, format!("{what}: {}", text(&p["errorText"])));
            }
        }
        "Runtime.consoleAPICalled" if matches!(p["type"].as_str(), Some("error" | "warning" | "assert")) => {
            let words: Vec<String> = p["args"].as_array().into_iter().flatten().map(|a| a["value"].as_str().map(str::to_owned).or_else(|| a["description"].as_str().map(str::to_owned)).unwrap_or_else(|| a["value"].to_string())).collect();
            keep(&mut s.console, format!("{}: {}", text(&p["type"]), words.join(" ")));
        }
        "Runtime.exceptionThrown" => {
            let d = &p["exceptionDetails"];
            keep(&mut s.console, format!("uncaught: {}", d.pointer("/exception/description").and_then(Value::as_str).or(d["text"].as_str()).unwrap_or("an error")));
        }
        // Failed requests are told above, with more.
        "Log.entryAdded" if p["entry"]["level"] == "error" && p["entry"]["source"] != "network" => keep(&mut s.console, text(&p["entry"]["text"])),
        "Page.loadEventFired" => s.loaded = true,
        "Page.frameNavigated" if p["frame"].get("parentId").is_none() => s.frame = text(&p["frame"]["id"]),
        "Page.javascriptDialogOpening" => keep(&mut s.notes, format!("The page asked \"{}\" ({}); it was accepted.", text(&p["message"]), text(&p["type"]))),
        "Page.windowOpen" => keep(&mut s.notes, format!("It opened another tab: {}", text(&p["url"]))),
        "Page.downloadWillBegin" | "Browser.downloadWillBegin" => keep(&mut s.notes, format!("It offered a file to download: {}", text(&p["suggestedFilename"]))),
        _ => {}
    }
}

// ---------- the open ones ----------

#[derive(Default)]
struct Slot {
    browser: Turn<Option<Browser>>,
    used: Mutex<Option<Instant>>,
}

static OPEN: LazyLock<DashMap<Uuid, Arc<Slot>>> = LazyLock::new(DashMap::new);

impl Slot {
    fn touch(&self) {
        *self.used.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
    }
    fn unused(&self) -> Duration {
        self.used.lock().unwrap_or_else(|e| e.into_inner()).map_or(Duration::ZERO, |u| u.elapsed())
    }
}

/// The task's place, closing the least used browser when there are too many.
fn slot(task: Uuid) -> Result<Arc<Slot>> {
    if let Some(s) = OPEN.get(&task) {
        return Ok(s.clone());
    }
    if OPEN.len() >= most() {
        // One in use holds its turn.
        let free = OPEN.iter().filter(|s| s.browser.try_lock().is_ok()).max_by_key(|s| s.unused()).map(|s| *s.key());
        match free {
            Some(t) => drop(OPEN.remove(&t)),
            None => bail!("All browsers on this server are busy. Try again in a minute, or check another way."),
        }
    }
    let s = OPEN.entry(task).or_default().clone();
    s.touch();
    let weak = Arc::downgrade(&s);
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(20)).await;
            let Some(s) = weak.upgrade() else { return };
            if s.unused() > IDLE && s.browser.try_lock().is_ok() {
                OPEN.remove_if(&task, |_, now| Arc::ptr_eq(now, &s));
                return;
            }
        }
    });
    Ok(s)
}

/// Closes them all: the server is going down.
pub fn stop_all() {
    OPEN.clear();
}

// ---------- the agent's tool ----------

/// Where `path` leads: the task's app, or a public page.
fn address(path: &str) -> Result<(String, bool)> {
    let path = path.trim();
    if path.starts_with('/') && !path.starts_with("//") {
        return Ok((format!("http://localhost{path}"), true));
    }
    let url = url::Url::parse(path).ok().filter(|u| matches!(u.scheme(), "http" | "https")).with_context(|| format!("`{path}` isn't a page: give a path like /login, or an https address."))?;
    Ok(match url.host_str() {
        // The app is never at the port the agent may have read somewhere.
        Some("localhost" | "127.0.0.1" | "[::1]" | "0.0.0.0") => (format!("http://localhost{}", &url[url::Position::BeforePath..]), true),
        _ => (url.into(), false),
    })
}

pub async fn tool(ctx: &super::tools::AgentContext, input: &Value) -> Result<Value> {
    let task = ctx.conversation_id.context("There is no task to open a browser for.")?;
    let slot = slot(task)?;
    let mut place = slot.browser.lock().await;
    slot.touch();
    let given = input["path"].as_str().map(str::trim).filter(|p| !p.is_empty());
    if place.as_ref().is_some_and(Browser::dead) {
        *place = None;
    }
    let fresh = place.is_none();
    let to = match given {
        Some(p) => Some(address(p)?),
        // Nothing is open yet: the app's first page.
        None => fresh.then(|| ("http://localhost/".to_owned(), true)),
    };
    // The app runs beside the chat; the browser looks at the same one.
    let mut app = preview::of(task).filter(|p| p.state().live());
    if to.as_ref().is_some_and(|(_, own)| *own) {
        let state = match &app {
            Some(p) => p.settled(Duration::from_secs(120)).await,
            None => State::Stopped,
        };
        if state != State::Running {
            let started = preview::tool(ctx, &json!({})).await?;
            if started["state"] != "running" {
                return Ok(json!({ "problem": "The app isn't running, so there is nothing to look at.", "app": started }));
            }
            app = preview::of(task);
        }
    }
    let _open = app.as_ref().map(|p| p.visit());
    let hosts = if crate::env::agents_online() { crate::env::reach(ctx.install_hosts.as_deref()) } else { Vec::new() };
    let root = ctx.workspace.root().to_path_buf();
    let machine = ctx.workspace.extra().machine.clone();
    let work = async {
        let mut again = false;
        loop {
            if place.is_none() {
                let began = Instant::now();
                *place = Some(Browser::start(task, &root, machine.clone(), hosts.clone()).await?);
                tracing::info!(%task, ms = began.elapsed().as_millis() as u64, "opened a browser");
            }
            let b = place.as_ref().context("no browser")?;
            match look(b, to.as_ref().map(|(u, _)| u.as_str()), input).await {
                // Started again by itself once, for a page it can open again.
                Err(_) if b.dead() && to.is_some() && !again => {
                    again = true;
                    *place = None;
                }
                Err(e) if b.dead() => {
                    *place = None;
                    return Err(e.context("The browser closed while it was on this page (it may use too much memory). Open the page again with `path`"));
                }
                r => return r,
            }
        }
    };
    let r = tokio::time::timeout(CALL, work).await;
    slot.touch();
    match r {
        Ok(r) => r,
        Err(_) => {
            *place = None;
            bail!("It took longer than {} seconds and was stopped. Do fewer steps in one call.", CALL.as_secs())
        }
    }
}

async fn look(b: &Browser, to: Option<&str>, input: &Value) -> Result<Value> {
    if let Some(size) = input["size"].as_str() {
        b.resize(size).await?;
    }
    if let Some(to) = to {
        b.open(to).await?;
    }
    let (mut did, mut stopped) = (Vec::new(), None);
    for (i, step) in input["steps"].as_array().into_iter().flatten().take(STEPS).enumerate() {
        match b.step(step).await {
            Ok(d) => did.push(d),
            Err(e) if b.dead() => return Err(e),
            Err(e) => {
                stopped = Some(format!("Step {} ({}) didn't work: {e}. The steps after it weren't done.", i + 1, step["do"].as_str().unwrap_or("?")));
                break;
            }
        }
    }
    let mut out = b.look().await?;
    if !did.is_empty() {
        out["did"] = json!(did);
    }
    if let Some(s) = stopped {
        out["stopped"] = json!(s);
    }
    match save(b).await {
        Ok(url) => out["picture"] = json!(url),
        Err(e) if b.dead() => return Err(e),
        Err(e) => tracing::warn!("no picture of the page: {e:#}"),
    }
    Ok(out)
}

/// The picture, where the person's chat can show it.
async fn save(b: &Browser) -> Result<String> {
    let bytes = b.picture().await?;
    let id = Uuid::new_v4();
    let dir = Path::new("./local_uploads/generated").join(id.to_string());
    tokio::fs::create_dir_all(&dir).await?;
    tokio::fs::write(dir.join("page.jpg"), bytes).await?;
    Ok(format!("/local-uploads/generated/{id}/page.jpg"))
}

/// Deletes the pictures of more than a month ago.
pub fn tidy() {
    for dir in std::fs::read_dir("./local_uploads/generated").into_iter().flatten().flatten() {
        let at = dir.path().join("page.jpg");
        let old = std::fs::metadata(&at).and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|e| e > Duration::from_secs(30 * 86_400)));
        if old && std::fs::remove_file(&at).is_ok() {
            let _ = std::fs::remove_dir(dir.path());
        }
    }
}

/// What the agent reads of an answer.
pub fn told(r: &Value) -> Option<String> {
    use std::fmt::Write;
    let s = |k: &str| r[k].as_str().filter(|t| !t.is_empty());
    let url = s("url")?;
    let mut out = format!("{url}{}{}, {} size", s("title").map(|t| format!(" \"{t}\"")).unwrap_or_default(), r["status"].as_i64().filter(|c| *c >= 400).map(|c| format!(" answered {c}")).unwrap_or_default(), s("size").unwrap_or("desktop"));
    if let Some(t) = s("stopped") {
        let _ = write!(out, "\n\n{t}");
    }
    for (k, name) in [("did", "Done"), ("notes", "Also"), ("problems", "Problems on the page"), ("console", "The page's console"), ("failed", "Failed requests")] {
        let Some(list) = r[k].as_array() else { continue };
        let _ = write!(out, "\n\n{name}:");
        for l in list.iter().filter_map(Value::as_str) {
            let _ = write!(out, "\n- {l}");
        }
    }
    let _ = write!(out, "\n\nThe page:\n{}{}", s("page").unwrap_or("(nothing)"), if r["cut"] == true { "\n[there is more below]" } else { "" });
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_are_the_app_or_public() {
        assert_eq!(address("/a?b=1").unwrap(), ("http://localhost/a?b=1".into(), true));
        assert_eq!(address("http://localhost:5173/x#y").unwrap(), ("http://localhost/x#y".into(), true));
        assert_eq!(address("https://example.com").unwrap(), ("https://example.com/".into(), false));
        for bad in ["file:///etc/passwd", "chrome://settings", "javascript:alert(1)", "//example.com", "about"] {
            assert!(address(bad).is_err(), "{bad}");
        }
    }

    /// A real browser on a small app: reads it, types, presses, sees what
    /// goes wrong, and reaches nothing else on this computer.
    #[tokio::test]
    async fn uses_an_app_like_a_person() {
        if !available() || !sandbox::can_run_apps() {
            eprintln!("no browser or sandbox here; skipping");
            return;
        }
        let dir = std::env::temp_dir().join(format!("br-{}", Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        let secret = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = secret.local_addr().unwrap().port();
        std::fs::write(
            dir.join("index.html"),
            format!(
                r#"<!doctype html><title>Shop</title><meta name="viewport" content="width=device-width"><style>.wide{{width:900px;height:9px}}</style><h1>Hello</h1><div class="wide">.</div>
                <label>Name <input id="n"></label><select aria-label="Size"><option>Small</option><option>Large</option></select>
                <button id="b">Greet</button><button disabled>Pay</button><button aria-label=""></button><p id="out"></p><a href="/gone">Gone</a>
                <script>b.onclick = () => {{ if (confirm('Sure?')) out.textContent = 'Hi ' + n.value + ', ' + document.querySelector('select').value; console.error('told you') }}
                fetch('/missing.json'); fetch('http://127.0.0.1:{port}/').then(() => out.textContent = 'LEAK', () => {{}})</script>"#
            ),
        )
        .unwrap();
        let root = dir.canonicalize().unwrap();
        let task = Uuid::now_v7();
        let launch = preview::detect(&root).unwrap();
        let p = preview::start(preview::Start { task, user: Uuid::now_v7(), root: root.clone(), launch, extra: Default::default(), hosts: vec![] }).unwrap();
        assert_eq!(p.settled(Duration::from_secs(60)).await, State::Running);

        let b = Browser::start(task, &root, None, vec![]).await.unwrap();
        b.resize("phone").await.unwrap();
        b.open("http://localhost/").await.unwrap();
        let first = b.look().await.unwrap();
        let page = first["page"].as_str().unwrap();
        assert!(page.contains("# Hello") && page.contains("text field \"Name\"") && page.contains("button \"Greet\"") && page.contains("button \"Pay\" (off)"), "{page}");
        assert_eq!((first["title"].as_str(), first["status"].as_i64()), (Some("Shop"), Some(200)));
        let problems = first["problems"].to_string();
        assert!(problems.contains("wider than the screen") && problems.contains("wide") && problems.contains("no name"), "{problems}");
        assert!(first["failed"].to_string().contains("missing.json answered 404"), "{first}");

        for step in [json!({ "do": "type", "on": "Name", "text": "Asha" }), json!({ "do": "choose", "on": "Size", "text": "Large" }), json!({ "do": "press", "on": "Greet" }), json!({ "do": "wait_for", "text": "Hi Asha, Large" })] {
            b.step(&step).await.unwrap();
        }
        let then = b.look().await.unwrap();
        assert!(then["page"].as_str().unwrap().contains("Hi Asha, Large") && then["console"].to_string().contains("told you") && then["notes"].to_string().contains("Sure?"), "{then}");
        assert!(b.step(&json!({ "do": "press", "on": "Pay" })).await.unwrap_err().to_string().contains("turned off"));
        assert!(b.step(&json!({ "do": "press", "on": "e99" })).await.unwrap_err().to_string().contains("no \"e99\""));
        assert!(b.picture().await.unwrap().starts_with(&[0xff, 0xd8]), "a jpeg");
        // Another page, and back.
        b.step(&json!({ "do": "press", "on": "Gone" })).await.unwrap();
        assert_eq!(b.look().await.unwrap()["status"], 404);
        b.step(&json!({ "do": "back" })).await.unwrap();
        assert!(b.look().await.unwrap()["page"].as_str().unwrap().contains("# Hello"));
        // Nothing else here answers, and no page asked for it behind our back.
        assert!(tokio::time::timeout(Duration::from_millis(200), secret.accept()).await.is_err(), "the page reached another port of this computer");
        // A dead one says so instead of hanging.
        let home = b.home.clone();
        b.ask("Page.crash", json!({})).await.ok();
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(b.dead() && b.look().await.is_err());
        drop(b);
        assert!(!home.exists());
        preview::stop(task);
        let _ = std::fs::remove_dir_all(dir);
    }
}

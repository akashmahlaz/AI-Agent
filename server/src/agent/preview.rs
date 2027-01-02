//! A task's app, running: started in the task's own sandbox on a port of its
//! own, and shown to people beside the chat (http/preview.rs passes their
//! requests to it).
//!
//! One per task. It runs with what the agents get (the project's test
//! secrets, never the live ones), stops after a while without visitors, and
//! ends with this server: the shell around it watches a pipe only the server
//! holds, so nothing stays behind even when the server is killed.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use dashmap::DashMap;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, BufReader};
use tokio::sync::Notify;
use uuid::Uuid;

use super::sandbox::{self, Extra, Serve};

/// Installing packages, and opening the first page, may take this long.
const INSTALL_LIMIT: Duration = Duration::from_secs(10 * 60);
const START_LIMIT: Duration = Duration::from_secs(120);
/// Without a visitor for this long it stops; a page left open keeps it for
/// longer, but not for good.
const IDLE: u64 = 30 * 60;
const IDLE_OPEN: u64 = 4 * 3600;
const LINES: usize = 400;
const LINE_MAX: usize = 1000;
/// Running at once for one person; the one unused longest makes room.
const PER_PERSON: usize = 3;

/// All previews on this server at once (LOVECODE_PREVIEW_MAX).
fn most() -> usize {
    static MAX: LazyLock<usize> = LazyLock::new(|| std::env::var("LOVECODE_PREVIEW_MAX").ok().and_then(|v| v.parse().ok()).unwrap_or(20));
    *MAX
}

// ---------- what to run ----------

/// How an app is started.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Launch {
    pub command: String,
    /// Inside the workspace; "" is its root.
    pub dir: String,
    /// Plain files: a change shows on a reload, no dev server does it.
    pub plain: bool,
}

const FILES: &str = "exec python3 -m http.server $PORT --bind 127.0.0.1";

const OJ: &str = "exec oj dev --port $PORT --host=127.0.0.1";

/// Works out how to start what is in the folder: a package's dev or start
/// script, else a plain page. Looks at the root, then one folder down.
pub fn detect(root: &Path) -> Option<Launch> {
    let mut dirs = vec![String::new()];
    let mut below: Vec<String> = std::fs::read_dir(root)
        .ok()?
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| !n.starts_with('.') && n != "node_modules")
        .collect();
    // The usual names of a web part first, then by name.
    let rank = |n: &str| ["web", "frontend", "client", "app", "site", "website", "public", "dist", "build"].iter().position(|x| *x == n).unwrap_or(99);
    below.sort_by(|a, b| rank(a).cmp(&rank(b)).then(a.cmp(b)));
    dirs.extend(below);
    for d in &dirs {
        if let Some(command) = script(&root.join(d)) {
            return Some(Launch { command, dir: d.clone(), plain: false });
        }
    }
    dirs.into_iter().find(|d| root.join(d).join("index.html").is_file()).map(|dir| Launch { command: FILES.into(), dir, plain: true })
}

/// The command for a folder's package.json, told which port to use.
fn script(dir: &Path) -> Option<String> {
    let path = dir.join("package.json");
    if std::fs::metadata(&path).ok()?.len() > 1 << 20 {
        return None;
    }
    let pkg: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    let name = ["dev", "start"].into_iter().find(|s| pkg["scripts"][*s].is_string())?;
    let line = pkg["scripts"][name].as_str()?;
    // The kit runs it without Node, and sooner.
    if sandbox::kit().is_some() && name == "dev" && line.trim() == "vite dev" && pkg["dependencies"]["@tanstack/react-start"].is_string() {
        return Some(OJ.into());
    }
    let runs = |tool: &str| line.split_whitespace().any(|w| w == tool);
    // Only a script that is one command can take more arguments at its end.
    let single = !line.contains(['&', '|', ';']);
    let args = if !single {
        ""
    } else if runs("vite") {
        " -- --port $PORT --strictPort --host 127.0.0.1"
    } else if runs("next") {
        " -- -p $PORT -H 127.0.0.1"
    } else if runs("astro") || runs("nuxt") || runs("nuxi") || runs("ng") {
        " -- --port $PORT --host 127.0.0.1"
    } else {
        // Most others read PORT.
        ""
    };
    Some(format!("npm run {name}{args}"))
}

/// The command that installs a folder's packages, when they are missing.
pub(super) fn install(dir: &Path) -> Option<&'static str> {
    let pkg: Value = serde_json::from_slice(&std::fs::read(dir.join("package.json")).ok()?).ok()?;
    let any = ["dependencies", "devDependencies"].iter().any(|k| pkg[*k].as_object().is_some_and(|o| !o.is_empty()));
    if !any || dir.join("node_modules").exists() {
        return None;
    }
    // No lockfile is made or changed here: that is the agent's to do.
    Some(if dir.join("pnpm-lock.yaml").exists() {
        "if command -v pnpm >/dev/null; then pnpm install --frozen-lockfile; else npm install --no-package-lock --no-audit --no-fund; fi"
    } else if dir.join("yarn.lock").exists() {
        "if command -v yarn >/dev/null; then yarn install --frozen-lockfile; else npm install --no-package-lock --no-audit --no-fund; fi"
    } else if dir.join("package-lock.json").exists() {
        "npm ci --no-audit --no-fund || npm install --no-package-lock --no-audit --no-fund"
    } else {
        "npm install --no-package-lock --no-audit --no-fund"
    })
}

// ---------- the running ones ----------

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    Installing,
    Starting,
    Running,
    /// Why it isn't running, for the person and the agent.
    Failed(String),
    /// Stopped by someone, or unused.
    Stopped,
}

impl State {
    pub fn key(&self) -> &'static str {
        match self {
            State::Installing => "installing",
            State::Starting => "starting",
            State::Running => "running",
            State::Failed(_) => "failed",
            State::Stopped => "off",
        }
    }
    pub fn live(&self) -> bool {
        matches!(self, State::Installing | State::Starting | State::Running)
    }
}

/// Where the app listens.
enum Door {
    Port(u16),
    /// Linux: the sandbox has its own network, reached through a socket the
    /// server opened and handed in (env/proxy.rs).
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    Socket(PathBuf),
}

impl Drop for Door {
    fn drop(&mut self) {
        if let Door::Socket(p) = self {
            let _ = std::fs::remove_file(p);
        }
    }
}

pub trait Io: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Io for T {}

/// Kinds of what can go wrong in a page.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Error,
    Console,
    Request,
    Layout,
}

struct Fault {
    line: String,
    page: String,
    /// While its page opened: it comes again with the next time it opens.
    early: bool,
    at: Instant,
    times: u32,
}

#[derive(Default)]
struct Wrong {
    list: VecDeque<Fault>,
    /// When a page that can tell last opened.
    opened: Option<Instant>,
}

const FAULTS: usize = 30;
/// After a change the page has this long to show what is wrong with it.
const CALM: Duration = Duration::from_millis(2500);

pub struct Preview {
    /// Part of its address, and what lets someone open it.
    pub token: String,
    pub task: Uuid,
    pub launch: Launch,
    user: Uuid,
    root: PathBuf,
    /// Its output's name for hiding secrets (agent/redact.rs).
    seal: Uuid,
    door: Door,
    state: Mutex<State>,
    changed: Notify,
    log: Mutex<VecDeque<String>>,
    began: Instant,
    used: AtomicU64,
    /// What went wrong in people's browsers that the agent hasn't read.
    wrong: Mutex<Wrong>,
    open: AtomicUsize,
    stopping: AtomicBool,
    stop: Notify,
}

static BY_TASK: LazyLock<DashMap<Uuid, Arc<Preview>>> = LazyLock::new(DashMap::new);
static BY_TOKEN: LazyLock<DashMap<String, Arc<Preview>>> = LazyLock::new(DashMap::new);

/// The task's preview, also one that failed (its output says why).
pub fn of(task: Uuid) -> Option<Arc<Preview>> {
    BY_TASK.get(&task).map(|p| p.clone())
}

/// The preview at an address, while it runs.
pub fn at(token: &str) -> Option<Arc<Preview>> {
    BY_TOKEN.get(token).map(|p| p.clone())
}

impl Fault {
    fn told(&self) -> String {
        if self.times > 1 { format!("{} ({} times)", self.line, self.times) } else { self.line.clone() }
    }
}

/// What went wrong in the task's preview that no agent has read yet.
pub fn untold(task: Uuid) -> Vec<String> {
    of(task).map(|p| p.take_wrong(None)).unwrap_or_default()
}

/// What went wrong since the agent's last change, when its page is open.
pub async fn after(task: Uuid, changed: Instant) -> Vec<String> {
    let Some(p) = of(task).filter(|p| matches!(p.state(), State::Running)) else { return Vec::new() };
    p.calm(changed).await;
    p.take_wrong(Some(changed))
}

/// A page kept open (a dev server's live connection).
pub struct Visit(Arc<Preview>);

impl Drop for Visit {
    fn drop(&mut self) {
        self.0.open.fetch_sub(1, Ordering::Relaxed);
        self.0.touch();
    }
}

impl Preview {
    pub fn state(&self) -> State {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Moves on, unless it was already over.
    fn set(&self, to: State) {
        let mut s = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if s.live() {
            *s = to;
        }
        drop(s);
        self.changed.notify_waiters();
    }

    pub fn lines(&self, most: usize) -> Vec<String> {
        let log = self.log.lock().unwrap_or_else(|e| e.into_inner());
        log.iter().skip(log.len().saturating_sub(most)).cloned().collect()
    }

    fn say(&self, line: &str) {
        let line = crate::env::setup::strip_ansi(line);
        let line: String = super::redact::text(Some(self.seal), &line).chars().take(LINE_MAX).collect();
        let mut log = self.log.lock().unwrap_or_else(|e| e.into_inner());
        if log.len() == LINES {
            log.pop_front();
        }
        log.push_back(line);
    }

    pub fn touch(&self) {
        self.used.store(self.began.elapsed().as_secs(), Ordering::Relaxed);
    }

    pub fn visit(self: &Arc<Self>) -> Visit {
        self.open.fetch_add(1, Ordering::Relaxed);
        Visit(self.clone())
    }

    fn unused(&self) -> u64 {
        self.began.elapsed().as_secs().saturating_sub(self.used.load(Ordering::Relaxed))
    }

    pub fn end(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        self.stop.notify_one();
    }

    /// A new connection to the app.
    pub async fn connect(&self) -> std::io::Result<Box<dyn Io>> {
        match &self.door {
            // Some servers listen on ::1 only.
            Door::Port(p) => match tokio::net::TcpStream::connect(("127.0.0.1", *p)).await {
                Ok(s) => {
                    s.set_nodelay(true).ok();
                    Ok(Box::new(s))
                }
                Err(_) => Ok(Box::new(tokio::net::TcpStream::connect(("::1", *p)).await?)),
            },
            Door::Socket(p) => Ok(Box::new(tokio::net::UnixStream::connect(p).await?)),
        }
    }

    /// Someone opened a page: what went wrong as it opened before is over, or
    /// will be told again.
    pub fn opened(&self, page: &str) {
        let mut w = self.wrong.lock().unwrap_or_else(|e| e.into_inner());
        w.opened = Some(Instant::now());
        // The app's answers to this very page come just before this.
        w.list.retain(|f| !(f.early && f.page == page && f.at.elapsed() > Duration::from_secs(5)));
    }

    /// Something went wrong in a page. The words are the page's, so nobody's
    /// orders, and may hold a secret.
    pub fn went_wrong(&self, kind: Kind, page: &str, text: &str, early: bool) {
        let what = match kind {
            Kind::Error => "Error",
            Kind::Console => "Console",
            Kind::Request => "Request",
            Kind::Layout => "Layout",
        };
        let text: String = super::redact::text(Some(self.seal), text.trim()).chars().take(LINE_MAX).collect();
        let page: String = page.chars().take(200).collect();
        let line = format!("{what} on {page}: {text}");
        let mut w = self.wrong.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(f) = w.list.iter_mut().find(|f| f.line == line) {
            (f.at, f.times) = (Instant::now(), f.times.saturating_add(1));
            return;
        }
        // The first ones are the cause more often than the last.
        if w.list.len() < FAULTS {
            w.list.push_back(Fault { line, page, early, at: Instant::now(), times: 1 });
        }
    }

    /// What is wrong, for the person's panel.
    pub fn faults(&self) -> Vec<String> {
        self.wrong.lock().unwrap_or_else(|e| e.into_inner()).list.iter().map(Fault::told).collect()
    }

    /// Hands it over: all, or only what happened after `since`.
    fn take_wrong(&self, since: Option<Instant>) -> Vec<String> {
        let mut w = self.wrong.lock().unwrap_or_else(|e| e.into_inner());
        let (now, before): (VecDeque<Fault>, VecDeque<Fault>) = std::mem::take(&mut w.list).into_iter().partition(|f| since.is_none_or(|s| f.at > s));
        w.list = before;
        now.iter().map(Fault::told).collect()
    }

    /// Gives an open page time to say what a change did to it.
    async fn calm(&self, changed: Instant) {
        let least = Duration::from_millis(300);
        let told = self.wrong.lock().unwrap_or_else(|e| e.into_inner()).opened.is_some();
        let looks = told && (self.open.load(Ordering::Relaxed) > 0 || self.launch.plain);
        tokio::time::sleep(if looks { CALM } else { least }.saturating_sub(changed.elapsed())).await;
    }

    /// Waits until it runs or is over.
    pub async fn settled(&self, most: Duration) -> State {
        let end = tokio::time::Instant::now() + most;
        loop {
            let next = self.changed.notified();
            tokio::pin!(next);
            next.as_mut().enable();
            let s = self.state();
            if matches!(s, State::Running) || !s.live() || tokio::time::timeout_at(end, next).await.is_err() {
                return self.state();
            }
        }
    }

    /// Asks for one page: its status and the start of its body.
    pub async fn page(&self, path: &str) -> Result<(u16, String)> {
        match self.ask_page(path).await {
            // A server that has only just started can drop its first connection.
            Err(e) if e.downcast_ref::<std::io::Error>().is_some() => {
                tokio::time::sleep(Duration::from_millis(300)).await;
                self.ask_page(path).await
            }
            r => r,
        }
    }

    async fn ask_page(&self, path: &str) -> Result<(u16, String)> {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let ask = async {
            let mut s = self.connect().await?;
            s.write_all(format!("GET {path} HTTP/1.0\r\nHost: localhost\r\nAccept: text/html,*/*\r\nConnection: close\r\n\r\n").as_bytes()).await?;
            let mut out = Vec::new();
            s.take(200_000).read_to_end(&mut out).await?;
            anyhow::Ok(out)
        };
        let out = tokio::time::timeout(Duration::from_secs(60), ask).await.context("the page didn't answer within a minute")??;
        let text = String::from_utf8_lossy(&out);
        let status = text.strip_prefix("HTTP/1.").and_then(|t| t.get(2..5)).and_then(|t| t.parse().ok()).context("it didn't answer like a web server")?;
        Ok((status, text.split_once("\r\n\r\n").map(|(_, b)| b.to_owned()).unwrap_or_default()))
    }
}

/// What a preview needs to start.
pub struct Start {
    pub task: Uuid,
    pub user: Uuid,
    pub root: PathBuf,
    pub launch: Launch,
    /// The agents' secrets and cache.
    pub extra: Extra,
    /// Hosts reachable while packages install, where the sandbox has no
    /// network. Empty: none.
    pub hosts: Vec<String>,
}

/// The hosts an app and its packages may reach: what the agent itself may.
/// Where agents have no way out, the repository's own list, or npm for a task
/// without one, within the workspace's rules.
pub async fn install_hosts(db: &sqlx::PgPool, workspace: Uuid, repo: Option<&str>, policy: Option<&[String]>) -> Result<Vec<String>> {
    if crate::env::agents_online() {
        return Ok(crate::env::reach(policy));
    }
    let recipe = match repo {
        Some(repo) => crate::env::recipe(db, workspace, repo).await?,
        None => Some(crate::env::Recipe { hosts: vec!["registry.npmjs.org".into()], ..Default::default() }),
    };
    Ok(recipe.map(|r| r.within_policy(policy).hosts).unwrap_or_default())
}

/// Starts (or starts again) a task's app. Comes back at once; the state
/// tells how it goes.
pub fn start(s: Start) -> Result<Arc<Preview>> {
    if !sandbox::available() {
        bail!("This server has no sandbox to run the app in.");
    }
    let old = of(s.task);
    // The agent and a person asking at the same moment want the same one.
    if let Some(p) = old.as_ref().filter(|p| p.state().live() && p.launch == s.launch && p.began.elapsed() < Duration::from_secs(1)) {
        return Ok(p.clone());
    }
    if let Some(old) = &old {
        old.end();
    }
    // Room for it: this person's least used one goes first.
    let mut theirs: Vec<Arc<Preview>> = BY_TOKEN.iter().filter(|p| p.user == s.user && p.task != s.task).map(|p| p.clone()).collect();
    theirs.sort_by_key(|p| std::cmp::Reverse(p.unused()));
    let over = (theirs.len() + 1).saturating_sub(PER_PERSON);
    theirs.iter().take(over).for_each(|p| p.end());
    // Then whoever has nobody looking at theirs.
    let mut room = over;
    if BY_TOKEN.len() >= most() + room {
        let idle = BY_TOKEN.iter().filter(|p| p.task != s.task && p.user != s.user && p.open.load(Ordering::Relaxed) == 0 && p.unused() > 60).map(|p| p.clone()).max_by_key(|p| p.unused());
        if let Some(p) = idle {
            p.end();
            room += 1;
        }
    }
    if BY_TOKEN.len() >= most() + room {
        bail!("Too many previews are running on this server. Try again in a few minutes.");
    }
    let token = format!("{}{}", Uuid::new_v4().simple(), &Uuid::new_v4().simple().to_string()[..8]);
    let (door, serve) = door(&token)?;
    let seal = Uuid::now_v7();
    super::redact::register(seal, s.extra.env.iter().map(|(_, v)| v.clone()));
    let p = Arc::new(Preview {
        token: token.clone(),
        task: s.task,
        launch: s.launch.clone(),
        user: s.user,
        root: s.root.clone(),
        seal,
        door,
        state: Mutex::new(State::Starting),
        changed: Notify::new(),
        log: Mutex::new(VecDeque::new()),
        began: Instant::now(),
        used: AtomicU64::new(0),
        wrong: Default::default(),
        open: AtomicUsize::new(0),
        stopping: AtomicBool::new(false),
        stop: Notify::new(),
    });
    BY_TASK.insert(s.task, p.clone());
    BY_TOKEN.insert(token.clone(), p.clone());
    let me = p.clone();
    tokio::spawn(async move {
        // Two of the same app at once trip over each other's files.
        for _ in 0..50 {
            if old.as_ref().is_none_or(|o| !o.state().live()) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let end = run(&me, s, serve).await;
        me.set(match end {
            Ok(()) => State::Stopped,
            Err(why) => State::Failed(why),
        });
        BY_TOKEN.remove(&token);
        super::redact::forget(me.seal);
        // What it said stays readable for a while.
        tokio::time::sleep(Duration::from_secs(IDLE)).await;
        BY_TASK.remove_if(&me.task, |_, now| Arc::ptr_eq(now, &me));
    });
    Ok(p)
}

/// A way in for the app to answer on.
fn door(_token: &str) -> Result<(Door, Serve)> {
    #[cfg(target_os = "macos")]
    {
        // A port that is free now; the app takes it a moment later.
        let port = std::net::TcpListener::bind("127.0.0.1:0")?.local_addr()?.port();
        Ok((Door::Port(port), Serve { port, listener: None }))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let path = crate::env::socket_dir().join(format!("pv-{}.sock", &_token[..16]));
        let _ = std::fs::remove_file(&path);
        let listener = std::os::unix::net::UnixListener::bind(&path)?;
        Ok((Door::Socket(path), Serve { port: 4173, listener: Some(Arc::new(listener)) }))
    }
}

/// Stops a task's app and forgets it.
pub fn stop(task: Uuid) {
    if let Some((_, p)) = BY_TASK.remove(&task) {
        p.end();
    }
}

/// Stops them all: the server is going down.
pub fn stop_all() {
    BY_TOKEN.iter().for_each(|p| p.end());
}

/// The app's shell also ends when the server does: `cat` waits on a pipe
/// only the server holds.
fn tied(command: &str) -> String {
    format!("exec 3<&0 </dev/null\n(cat <&3 >/dev/null 2>&1; kill -KILL 0) >/dev/null 2>&1 &\nexec 3<&-\n{command}")
}

fn spawn(p: &Arc<Preview>, command: &str, extra: &Extra) -> Result<(tokio::process::Child, super::tools::Group), String> {
    let cwd = p.root.join(&p.launch.dir);
    let mut c = sandbox::shell_in(&tied(command), &p.root, &cwd, extra);
    c.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).kill_on_drop(true);
    c.process_group(0);
    let mut child = c.spawn().map_err(|e| format!("It couldn't be started: {e}"))?;
    let group = super::tools::Group(child.id());
    fn read<R: AsyncRead + Unpin + Send + 'static>(from: R, p: Arc<Preview>) {
        tokio::spawn(async move {
            // By bytes: one line that isn't UTF-8 must not end the log.
            let (mut r, mut buf) = (BufReader::new(from), Vec::new());
            while r.read_until(b'\n', &mut buf).await.is_ok_and(|n| n > 0) {
                p.say(String::from_utf8_lossy(&buf).trim_end());
                buf.clear();
            }
        });
    }
    if let Some(out) = child.stdout.take() {
        read(out, p.clone());
    }
    if let Some(err) = child.stderr.take() {
        read(err, p.clone());
    }
    Ok((child, group))
}

/// The whole life of one: Ok when it was stopped, Err with why it failed.
async fn run(p: &Arc<Preview>, s: Start, serve: Serve) -> Result<(), String> {
    let cwd = s.root.join(&s.launch.dir);
    // Its own way out, for as long as it runs.
    let mut proxy = None;
    if !sandbox::network() && !s.hosts.is_empty() {
        let (tx, mut refused) = tokio::sync::mpsc::unbounded_channel::<String>();
        let at = crate::env::proxy::socket_path(&crate::env::socket_dir(), p.seal);
        proxy = Some(crate::env::proxy::Proxy::start(at, s.hosts.clone(), tx).map_err(|e| e.to_string())?);
        let me = p.clone();
        tokio::spawn(async move {
            while let Some(h) = refused.recv().await {
                me.say(&format!("Refused {h} (not on the allowlist)"));
            }
        });
    }
    let way_out = proxy.as_ref().map(|p| p.socket.clone());
    // Running, it has one where the sandbox's network is its own: on a Mac
    // two apps would ask for the relay's one port.
    if super::template::link(&cwd).unwrap_or(false) {
        p.say("Its packages were here already.");
    }
    if let Some(cmd) = install(&cwd) {
        p.set(State::Installing);
        p.say(&format!("$ {}", cmd.split(" || ").next().unwrap_or(cmd)));
        // Packages run their own scripts while installing: no secrets here.
        let downloads = crate::env::Downloads::new(None).await.map_err(|e| e.to_string())?;
        let extra = Extra { machine: s.extra.machine.clone(), cache: Some(downloads.dir()), cache_writable: true, proxy_socket: way_out.clone(), ..Extra::default() };
        let (mut child, group) = spawn(p, cmd, &extra)?;
        let _tie = child.stdin.take();
        let done = tokio::select! {
            r = child.wait() => r.is_ok_and(|s| s.success()),
            _ = p.stop.notified() => return Ok(()),
            _ = tokio::time::sleep(INSTALL_LIMIT) => return Err("Installing its packages took too long.".into()),
        };
        drop(group);
        if !done {
            return Err("Its packages couldn't be installed.".into());
        }
    }
    if p.stopping.load(Ordering::SeqCst) {
        return Ok(());
    }
    p.set(State::Starting);
    let port = serve.port;
    // An agent's own way out and downloads end with its run.
    let mut extra = s.extra;
    extra.proxy_socket = way_out.filter(|_| cfg!(target_os = "linux"));
    if extra.cache_writable {
        (extra.cache, extra.cache_writable) = (None, false);
    }
    for (k, v) in [("PORT", port.to_string()), ("HOST", "127.0.0.1".into()), ("BROWSER", "none".into()), ("NO_COLOR", "1".into())] {
        extra.env.retain(|(n, _)| n != k);
        extra.env.push((k.into(), v));
    }
    extra.serve = Some(serve);
    p.say(&format!("$ {}", s.launch.command.trim_start_matches("exec ")));
    let (mut child, _group) = spawn(p, &s.launch.command, &extra)?;
    let _tie = child.stdin.take();
    // The app holds it now (Linux): closed here, a dead app is seen at once.
    drop(extra);
    let began = Instant::now();
    let mut tick = tokio::time::interval(Duration::from_millis(250));
    let mut up = false;
    loop {
        tokio::select! {
            r = child.wait() => {
                // Its last words may still be on the way.
                tokio::time::sleep(Duration::from_millis(200)).await;
                let code = r.ok().and_then(|s| s.code());
                return Err(match (up, code) {
                    (true, _) => "The app stopped by itself.".into(),
                    (false, Some(0)) => "The command finished without starting a server.".into(),
                    (false, _) => "The app couldn't start.".into(),
                });
            }
            _ = p.stop.notified() => return Ok(()),
            _ = tick.tick() => {
                if !up && answers(p).await {
                    up = true;
                    p.touch();
                    p.set(State::Running);
                    tick = tokio::time::interval(Duration::from_secs(15));
                } else if !up && began.elapsed() > START_LIMIT {
                    return Err(match other_port(p, port) {
                        Some(o) => format!("The app opened port {o}, not the one it was given in $PORT."),
                        None => "The app didn't open its port ($PORT) within two minutes.".into(),
                    });
                } else if up && p.unused() > if p.open.load(Ordering::Relaxed) > 0 { IDLE_OPEN } else { IDLE } {
                    p.say("Stopped: nobody has looked at it for a while.");
                    return Ok(());
                }
            }
        }
    }
}

/// Whether something answers on its port. Through the Linux relay a
/// connection always opens, so only bytes back count.
async fn answers(p: &Preview) -> bool {
    match &p.door {
        Door::Port(_) => p.connect().await.is_ok(),
        Door::Socket(_) => {
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            let ask = async {
                let mut s = p.connect().await.ok()?;
                s.write_all(b"HEAD / HTTP/1.0\r\nHost: localhost\r\n\r\n").await.ok()?;
                let mut b = [0u8; 1];
                (s.read(&mut b).await.ok()? > 0).then_some(())
            };
            tokio::time::timeout(Duration::from_secs(20), ask).await.ok().flatten().is_some()
        }
    }
}

/// A port the app says it listens on instead.
fn other_port(p: &Preview, given: u16) -> Option<u16> {
    static RE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})").expect("port pattern"));
    p.lines(LINES).iter().rev().find_map(|l| RE.captures(l)?.get(1)?.as_str().parse().ok()).filter(|o| *o != given)
}

// ---------- the agent's tool ----------

pub fn tool_definition() -> Value {
    json!({ "type": "function", "function": {
        "name": "show_preview",
        "description": "Start the app and show it running beside the chat, then check that its page opens. Use it whenever you built or changed something with a web page, before you say it is done: it reports the page's status, what the server printed and what goes wrong in the person's browser while they have it open: errors, failed requests, a page wider than its screen. There is no browser on the server. Call it again to check after a change; it restarts only if `command` changes or `restart` is true. The person sees the app update as files change.",
        "parameters": {
            "type": "object",
            "properties": {
                "command": { "type": "string", "description": "How to start it, only if the default (the package.json dev or start script, else the folder's index.html) is wrong. It must keep running and listen on 127.0.0.1 at the port in $PORT, like `python app.py --port $PORT`." },
                "dir": { "type": "string", "description": "The folder to start it in, relative to the workspace. Default: found by itself." },
                "path": { "type": "string", "description": "The page to check, like /about. Default /." },
                "restart": { "type": "boolean", "description": "Start it afresh, for example after installing a package or changing its configuration." }
            }
        }
    } })
}

/// The folder of a task's app, while it runs and someone has it open, if its
/// dev server shows a changed file without loading the page again.
pub fn watched(task: Uuid) -> Option<PathBuf> {
    let p = of(task)?;
    (p.launch.command == OJ && p.open.load(Ordering::Relaxed) > 0 && matches!(p.state(), State::Running)).then(|| p.root.join(&p.launch.dir))
}

/// Starts what is in `dir` for the agent's task, without waiting for it.
pub async fn open(ctx: &super::tools::AgentContext, dir: &str) -> Result<()> {
    let Some(task) = ctx.conversation_id else { return Ok(()) };
    let root = ctx.workspace.root().to_path_buf();
    let mut launch = detect(&root.join(dir)).context("nothing says how to start it")?;
    launch.dir = [dir, launch.dir.as_str()].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("/");
    begin(ctx, task, root, launch).await.map(|_| ())
}

async fn begin(ctx: &super::tools::AgentContext, task: Uuid, root: PathBuf, launch: Launch) -> Result<Arc<Preview>> {
    let hosts = match ctx.workspace_id {
        Some(ws) => install_hosts(&ctx.db, ws, ctx.repo.as_deref(), ctx.install_hosts.as_deref()).await?,
        None => Vec::new(),
    };
    start(Start { task, user: ctx.user_id, root, launch, extra: (*ctx.workspace.extra()).clone(), hosts })
}

pub async fn tool(ctx: &super::tools::AgentContext, input: &Value) -> Result<Value> {
    let Some(task) = ctx.conversation_id else { bail!("There is no task to show this in.") };
    let text = |k: &str| input[k].as_str().map(str::trim).filter(|s| !s.is_empty());
    let root = ctx.workspace.root().to_path_buf();
    let now = of(task).filter(|p| p.state().live());
    let dir = text("dir").map(|d| d.trim_matches('/').trim_start_matches("./").to_owned()).map(|d| if d == "." { String::new() } else { d });
    if let Some(d) = &dir {
        if !ctx.workspace.resolve(if d.is_empty() { "." } else { d })?.is_dir() {
            bail!("There is no folder `{d}`.");
        }
    }
    let launch = match (text("command"), &now) {
        (Some(c), _) => Launch { command: c.chars().take(1000).collect(), dir: dir.clone().unwrap_or_default(), plain: false },
        (None, Some(p)) if dir.as_ref().is_none_or(|d| *d == p.launch.dir) => p.launch.clone(),
        (None, _) => match saved(&ctx.db, task).await?.filter(|l| dir.as_ref().is_none_or(|d| *d == l.dir)) {
            Some(l) => l,
            None => {
                let at = dir.clone().unwrap_or_default();
                let mut l = detect(&root.join(&at)).context("Nothing here says how to start it. Pass `command`, listening on $PORT.")?;
                l.dir = [at.as_str(), l.dir.as_str()].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("/");
                l
            }
        },
    };
    let given = text("command").is_some();
    let p = match now {
        Some(p) if p.launch.command == launch.command && p.launch.dir == launch.dir && input["restart"] != true => p,
        _ => begin(ctx, task, root, launch).await?,
    };
    let state = p.settled(INSTALL_LIMIT).await;
    let mut out = json!({ "state": state.key(), "command": p.launch.command, "dir": p.launch.dir });
    match state {
        State::Running => {
            if given {
                save(&ctx.db, task, &p.launch).await?;
            }
            let path = text("path").filter(|x| x.starts_with('/') && !x.contains(char::is_whitespace)).unwrap_or("/");
            out["path"] = json!(path);
            match p.page(path).await {
                Ok((status, body)) => {
                    out["status"] = json!(status);
                    static TITLE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"(?is)<title[^>]*>(.*?)</title>").expect("title pattern"));
                    if let Some(t) = TITLE.captures(&body).and_then(|c| c.get(1)) {
                        out["title"] = json!(t.as_str().trim().chars().take(200).collect::<String>());
                    }
                    if status >= 400 {
                        out["body"] = json!(super::render::middle_cut(&body, 4000));
                    }
                }
                Err(e) => out["problem"] = json!(e.to_string()),
            }
            // What the page's first build printed, and what an open page says.
            p.calm(Instant::now()).await;
            let said = p.take_wrong(None);
            if !said.is_empty() {
                out["browser"] = json!(said.join("\n"));
            }
        }
        State::Failed(why) => out["problem"] = json!(why),
        _ => out["problem"] = json!("It was stopped before it ran."),
    }
    out["output"] = json!(p.lines(60).join("\n"));
    Ok(out)
}

/// How an agent last started this task's app; for a new task on the same
/// repository, how another task's did.
pub async fn saved(db: &sqlx::PgPool, task: Uuid) -> Result<Option<Launch>> {
    let row: Option<(String, String)> = sqlx::query_as(
        "select p.command, p.dir from task_previews p join conversations c on c.id = p.conversation_id
           join conversations me on me.id = $1
          where c.id = me.id or (coalesce(me.repo, '') <> '' and lower(c.repo) = lower(me.repo) and c.workspace_id = me.workspace_id)
          order by (c.id = me.id) desc, p.updated_at desc limit 1",
    )
    .bind(task)
    .fetch_optional(db)
    .await?;
    Ok(row.map(|(command, dir)| Launch { command, dir, plain: false }))
}

async fn save(db: &sqlx::PgPool, task: Uuid, l: &Launch) -> Result<()> {
    sqlx::query("insert into task_previews (conversation_id, command, dir) values ($1, $2, $3) on conflict (conversation_id) do update set command = $2, dir = $3, updated_at = now()")
        .bind(task)
        .bind(&l.command)
        .bind(&l.dir)
        .execute(db)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(files: &[(&str, &str)]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pv-{}", Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        for (p, text) in files {
            let p = dir.join(p);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, text).unwrap();
        }
        dir.canonicalize().unwrap()
    }

    fn begin(root: &Path, launch: Launch, env: Vec<(String, String)>) -> Arc<Preview> {
        start(Start { task: Uuid::now_v7(), user: Uuid::now_v7(), root: root.to_path_buf(), launch, extra: Extra { env, ..Extra::default() }, hosts: vec![] }).unwrap()
    }

    #[test]
    fn finds_how_to_start_an_app() {
        let cases: &[(&[(&str, &str)], Option<(&str, &str)>)] = &[
            (&[("package.json", r#"{"scripts":{"dev":"vite","start":"node x"}}"#)], Some(("npm run dev -- --port $PORT --strictPort --host 127.0.0.1", ""))),
            (&[("package.json", r#"{"scripts":{"dev":"next dev --turbo"}}"#)], Some(("npm run dev -- -p $PORT -H 127.0.0.1", ""))),
            (&[("package.json", r#"{"scripts":{"dev":"tsc && vite"}}"#)], Some(("npm run dev", ""))),
            (&[("package.json", r#"{"scripts":{"start":"node server.js"}}"#), ("index.html", "x")], Some(("npm run start", ""))),
            (&[("package.json", r#"{"scripts":{"test":"x"}}"#), ("web/package.json", r#"{"scripts":{"dev":"node s"}}"#), ("api/package.json", r#"{"scripts":{"dev":"node s"}}"#)], Some(("npm run dev", "web"))),
            (&[("index.html", "x")], Some((FILES, ""))),
            (&[("docs/index.html", "x"), ("public/index.html", "x")], Some((FILES, "public"))),
            (&[(".lovecode/designs/a/index.html", "x"), ("main.rs", "")], None),
        ];
        for (files, want) in cases {
            let dir = folder(files);
            let got = detect(&dir);
            assert_eq!(got.as_ref().map(|l| (l.command.as_str(), l.dir.as_str())), *want, "{files:?}");
            std::fs::remove_dir_all(dir).ok();
        }
    }

    /// The whole way of a new app: the agent asks for it, it runs, and what
    /// is being typed shows by itself. Needs the kit (ops/kit.sh,
    /// LOVECODE_KIT_DIR).
    #[tokio::test]
    async fn a_new_app_follows_what_is_typed() {
        if sandbox::kit().is_none() || !sandbox::can_run_apps() {
            eprintln!("no kit or no sandbox; skipping");
            return;
        }
        let dir = folder(&[]);
        let ws = crate::agent::files::Workspace::new(dir.clone()).unwrap();
        let db = sqlx::postgres::PgPoolOptions::new().connect_lazy("postgres://localhost/none").unwrap();
        let mut ctx = crate::agent::tools::AgentContext::new(ws.clone(), reqwest::Client::new(), None, "coding".into(), Uuid::now_v7(), db);
        let task = Uuid::now_v7();
        ctx.conversation_id = Some(task);
        crate::agent::template::tool(&ctx, &json!({})).await.unwrap();
        let p = of(task).expect("it starts by itself");
        assert_eq!(p.settled(Duration::from_secs(90)).await, State::Running, "{:?}", p.lines(80));
        let (status, body) = p.page("/").await.unwrap();
        assert!(status == 200 && body.contains("Welcome to TanStack Start"), "{status} {body} {:?}", p.lines(80));
        let was = std::fs::read_to_string(dir.join("src/pages/home.tsx")).unwrap();
        // Nobody looks: nothing is touched.
        assert!(watched(task).is_none());
        let _eyes = p.visit();
        let mut live = crate::agent::live::Live::new(&ws, task, Uuid::now_v7(), false);
        let typed = r#"{"path":"src/pages/home.tsx","contents":"export function Home() {\n  return (\n    <main>\n      <h1>Open for bread every morning"#;
        let mut shown = false;
        for _ in 0..50 {
            live.feed("call", "write_file", typed);
            tokio::time::sleep(Duration::from_millis(200)).await;
            shown = p.page("/").await.is_ok_and(|(_, b)| b.contains("Open for bread every morning</h1>"));
            if shown {
                break;
            }
        }
        assert!(shown, "what is typed never showed: {:?}", p.lines(80));
        assert!(live.settle().await.is_some(), "the worktree from before is kept for undo");
        live.give_back("call");
        assert_eq!(std::fs::read_to_string(dir.join("src/pages/home.tsx")).unwrap(), was);
        stop(task);
        std::fs::remove_dir_all(dir).ok();
    }

    #[tokio::test]
    async fn a_page_runs_and_stops() {
        if !sandbox::can_run_apps() {
            eprintln!("no sandbox; skipping");
            return;
        }
        let dir = folder(&[("index.html", "<title>Chai</title>hello")]);
        let p = begin(&dir, detect(&dir).unwrap(), vec![]);
        assert_eq!(p.settled(Duration::from_secs(30)).await, State::Running, "{:?}", p.lines(50));
        let (status, body) = p.page("/").await.unwrap();
        assert!(status == 200 && body.contains("hello"), "{status} {body}");
        assert!(at(&p.token).is_some());
        // What an open page tells reaches the agent once, and only what came
        // after its last change when it is about to end.
        p.went_wrong(Kind::Error, "/", "old", false);
        let changed = Instant::now();
        p.opened("/");
        for _ in 0..2 {
            p.went_wrong(Kind::Console, "/", "new", false);
        }
        assert_eq!(after(p.task, changed).await, ["Console on /: new (2 times)"]);
        assert!(changed.elapsed() >= CALM, "the page gets time to show what the change did");
        assert_eq!(untold(p.task), ["Error on /: old"]);
        assert!(untold(p.task).is_empty());
        for i in 0..100 {
            p.went_wrong(Kind::Error, "/", &i.to_string(), false);
        }
        assert_eq!(p.faults().len(), FAULTS);
        stop(p.task);
        for _ in 0..50 {
            if !p.state().live() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert_eq!(p.state(), State::Stopped);
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(p.connect().await.is_err(), "nothing listens any more");
        std::fs::remove_dir_all(dir).ok();
    }

    #[tokio::test]
    async fn a_failure_says_why_and_hides_secrets() {
        if !sandbox::can_run_apps() {
            eprintln!("no sandbox; skipping");
            return;
        }
        let dir = folder(&[("a", "")]);
        let run = |c: &str| Launch { command: c.into(), dir: String::new(), plain: false };
        let p = begin(&dir, run("echo key=$MY_KEY port=$PORT; echo broken >&2; exit 3"), vec![("MY_KEY".into(), "very-secret-value".into())]);
        assert_eq!(p.settled(Duration::from_secs(20)).await, State::Failed("The app couldn't start.".into()));
        let out = p.lines(50).join("\n");
        assert!(out.contains("key=[sealed] port=") && out.contains("broken") && !out.contains("very-secret"), "{out}");
        assert!(at(&p.token).is_none());
        std::fs::remove_dir_all(dir).ok();
    }

    /// The pipe closing is how the app learns the server is gone.
    #[tokio::test]
    async fn the_app_ends_when_the_server_does() {
        if !sandbox::can_run_apps() {
            eprintln!("no sandbox; skipping");
            return;
        }
        let dir = folder(&[("a", "")]);
        let mut c = sandbox::shell_in(&tied("sleep 60"), &dir, &dir, &Extra::default());
        c.stdin(std::process::Stdio::piped()).process_group(0);
        let mut child = c.spawn().unwrap();
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(child.try_wait().unwrap().is_none(), "it runs while the pipe is open");
        drop(child.stdin.take());
        tokio::time::timeout(Duration::from_secs(5), child.wait()).await.expect("it ended").unwrap();
        std::fs::remove_dir_all(dir).ok();
    }
}

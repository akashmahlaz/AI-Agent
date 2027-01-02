//! The setup phase: a fresh sandbox runs the repository's setup commands
//! with the network open to its allowlist only (through the proxy), the
//! dependency cache restored by lockfile, and the setup-time secrets. Then
//! that network closes and the agents start, with a way out of their own. Every step and line is
//! streamed live (`subscribe`) and stored on the setup run for the replay.

use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use anyhow::Result;
use dashmap::DashMap;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::{broadcast, mpsc};
use uuid::Uuid;

use super::{Phase, Recipe, proxy::Proxy};
use crate::agent::sandbox::{self, Extra};
use crate::http::uses::{self, Use};

/// One command may run this long; a whole setup this long.
const COMMAND_LIMIT: Duration = Duration::from_secs(20 * 60);
const SETUP_LIMIT: Duration = Duration::from_secs(45 * 60);
/// Lines kept per step for the replay, and the longest line kept.
const LINES_KEPT: usize = 300;
const LINE_MAX: usize = 400;
/// Test runs at once on this server (each clones and builds).
static TESTS: LazyLock<tokio::sync::Semaphore> = LazyLock::new(|| tokio::sync::Semaphore::new(2));

/// Secrets never override the sandbox's own settings.
const RESERVED: [&str; 12] = ["PATH", "HOME", "LANG", "TERM", "CI", "HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "GIT_TERMINAL_PROMPT"];

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Task,
    Test,
}

impl Kind {
    fn key(self) -> &'static str {
        match self {
            Kind::Task => "task",
            Kind::Test => "test",
        }
    }
}

pub struct Input {
    pub run_id: Uuid,
    pub workspace_id: Uuid,
    pub repo: String,
    pub kind: Kind,
    pub conversation_id: Option<Uuid>,
    pub title: String,
    pub started_by: Option<Uuid>,
    pub root: PathBuf,
    pub recipe: Recipe,
}

#[derive(Debug, Clone)]
pub struct Outcome {
    pub ok: bool,
    pub total_secs: f64,
    pub failed_step: Option<String>,
    pub failed_host: Option<String>,
    pub cache: &'static str,
}

impl Outcome {
    /// The design's sentence for a stopped setup.
    pub fn failure_text(&self) -> String {
        let step = self.failed_step.as_deref().unwrap_or("setup");
        match &self.failed_host {
            Some(h) => format!("Setup stopped at “{step}”. It couldn't reach {h}, which isn't on the allowlist. No agent started, and no credits were used."),
            None => format!("Setup stopped at “{step}”. No agent started, and no credits were used."),
        }
    }
}

// ---------- live streams ----------

struct Live {
    backlog: Mutex<Vec<Arc<str>>>,
    tx: broadcast::Sender<Arc<str>>,
}

static LIVE: LazyLock<DashMap<Uuid, Arc<Live>>> = LazyLock::new(DashMap::new);

/// Everything a running setup has sent so far, and a receiver for the rest,
/// with no gap between them. None once it has finished (read it stored).
pub fn subscribe(run: Uuid) -> Option<(Vec<Arc<str>>, broadcast::Receiver<Arc<str>>)> {
    let live = LIVE.get(&run)?.clone();
    let backlog = live.backlog.lock().ok()?;
    Some((backlog.clone(), live.tx.subscribe()))
}

/// Builds the run's steps and sends each event as it happens.
struct Recorder {
    run: Uuid,
    live: Arc<Live>,
    start: Instant,
    steps: Vec<Value>,
    cur: Option<(String, Option<String>, Instant, Vec<Value>, usize)>,
    progress: Option<mpsc::UnboundedSender<String>>,
}

impl Recorder {
    fn new(run: Uuid, progress: Option<mpsc::UnboundedSender<String>>) -> Recorder {
        let (tx, _) = broadcast::channel(512);
        let live = Arc::new(Live { backlog: Mutex::new(Vec::new()), tx });
        LIVE.insert(run, live.clone());
        Recorder { run, live, start: Instant::now(), steps: Vec::new(), cur: None, progress }
    }

    fn at(&self) -> f64 {
        (self.start.elapsed().as_secs_f64() * 10.0).round() / 10.0
    }

    fn send(&self, v: Value) {
        let text: Arc<str> = v.to_string().into();
        if let Ok(mut b) = self.live.backlog.lock() {
            // A runaway log can't grow memory without bound.
            if b.len() < 20_000 {
                b.push(text.clone());
            }
        }
        let _ = self.live.tx.send(text);
    }

    fn begin(&mut self, name: &str, cmd: Option<&str>) {
        let i = self.steps.len();
        self.send(json!({ "t": "step", "i": i, "n": name, "cmd": cmd }));
        if let Some(p) = &self.progress {
            let _ = p.send(name.to_owned());
        }
        self.cur = Some((name.to_owned(), cmd.map(str::to_owned), Instant::now(), Vec::new(), 0));
    }

    fn line(&mut self, kind: &str, text: &str) {
        let text: String = text.chars().take(LINE_MAX).collect();
        let at = self.at();
        self.send(json!({ "t": "line", "k": kind, "x": text, "at": at }));
        if let Some(cur) = self.cur.as_mut() {
            if cur.3.len() < LINES_KEPT {
                cur.3.push(json!([kind, text, at]));
            } else {
                cur.4 += 1;
            }
        }
    }

    fn end(&mut self, fail: bool, gate: bool) {
        let Some((n, cmd, began, mut lines, dropped)) = self.cur.take() else { return };
        if dropped > 0 {
            let at = self.at();
            lines.push(json!(["o", format!("… {dropped} more lines"), at]));
        }
        let d = (began.elapsed().as_secs_f64() * 10.0).round() / 10.0;
        let i = self.steps.len();
        self.send(json!({ "t": "end", "i": i, "d": d, "fail": fail }));
        self.steps.push(json!({ "n": n, "d": d, "cmd": cmd, "fail": fail, "gate": gate, "lines": lines }));
    }

    fn finish(&self, o: &Outcome) {
        self.send(json!({ "t": "done", "ok": o.ok, "total": o.total_secs, "cache": o.cache, "step": o.failed_step, "host": o.failed_host }));
        let run = self.run;
        // Late viewers read the stored run instead.
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(30)).await;
            LIVE.remove(&run);
        });
    }
}

// ---------- the setup ----------

/// The label the first step shows for the image and machine.
fn machine_label(size: &str) -> &'static str {
    match size {
        "s" => "2 CPU · 4 GB",
        "l" => "8 CPU · 16 GB",
        _ => "4 CPU · 8 GB",
    }
}

/// The lockfile the cache is keyed on: the recipe's, or the first found.
fn lockfile(root: &Path, r: &Recipe) -> Option<String> {
    if let Some(l) = r.lockfile.as_deref().filter(|l| root.join(l).is_file()) {
        return Some(l.to_owned());
    }
    ["pnpm-lock.yaml", "yarn.lock", "package-lock.json", "bun.lockb", "go.sum", "Cargo.lock", "uv.lock", "poetry.lock", "requirements-dev.txt", "requirements.txt"]
        .into_iter()
        .find(|l| root.join(l).is_file())
        .map(str::to_owned)
}

pub fn dir_size(p: &Path) -> u64 {
    let mut total = 0;
    let mut stack = vec![p.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            match e.file_type() {
                Ok(t) if t.is_dir() => stack.push(e.path()),
                Ok(t) if t.is_file() => total += e.metadata().map(|m| m.len()).unwrap_or(0),
                _ => {}
            }
        }
    }
    total
}

pub fn fmt_bytes(b: u64) -> String {
    match b {
        b if b >= 1 << 30 => format!("{:.1} GB", b as f64 / (1u64 << 30) as f64),
        b if b >= 1 << 20 => format!("{} MB", b >> 20),
        b if b >= 1 << 10 => format!("{} KB", b >> 10),
        b => format!("{b} B"),
    }
}

fn fmt_secs(s: f64) -> String {
    if s >= 60.0 { format!("{}m {:02}s", (s / 60.0) as u64, (s % 60.0).round() as u64) } else { format!("{s:.1}s") }
}

/// Runs the setup and stores it. `progress` gets each step's name (the
/// task thread shows them). Never fails on a setup error: that's the
/// outcome; only the database can make it fail.
pub async fn run(db: &PgPool, input: Input, progress: Option<mpsc::UnboundedSender<String>>) -> Result<Outcome> {
    let Input { run_id, workspace_id, repo, kind, conversation_id, title, started_by, root, recipe } = input;
    sqlx::query(
        "insert into setup_runs (id, workspace_id, repo, kind, conversation_id, title, started_by, cache)
         values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (id) do nothing",
    )
    .bind(run_id)
    .bind(workspace_id)
    .bind(&repo)
    .bind(kind.key())
    .bind(conversation_id)
    .bind(&title)
    .bind(started_by)
    .bind(if recipe.cache_enabled { "miss" } else { "off" })
    .execute(db)
    .await?;
    let mut rec = Recorder::new(run_id, progress);
    let name = repo.rsplit('/').next().unwrap_or(&repo).to_owned();

    rec.begin("Start sandbox", None);
    rec.line("c", &format!("Starting {} image · {}", if recipe.image == "slim" { "slim" } else { "standard" }, machine_label(&recipe.machine_size)));
    if !sandbox::available() {
        rec.line("e", "The sandbox isn't available on this runner");
        rec.end(true, false);
        return finish(db, &rec, run_id, workspace_id, &repo, kind, Outcome { ok: false, total_secs: rec.at(), failed_step: Some("Start sandbox".into()), failed_host: None, cache: "off" }, &Default::default(), None).await;
    }
    rec.line("k", &format!("Sandbox ready in /workspace/{name}"));
    rec.end(false, false);

    // The dependency cache, keyed on the lockfile.
    let mut cache = "off";
    let mut cache_note: Option<(String, Option<String>)> = None;
    let cache_dir = super::cache_dir(workspace_id, &repo);
    if recipe.cache_enabled {
        rec.begin("Restore cache", None);
        let lock = lockfile(&root, &recipe);
        if let (Some(l), None) = (&lock, &recipe.lockfile) {
            // The page's "Rebuilt when <lockfile> changes" names the one found.
            sqlx::query("update environments set lockfile = $3 where workspace_id = $1 and repo = $2 and lockfile is null").bind(workspace_id).bind(&repo).bind(l).execute(db).await?;
        }
        let key = match &lock {
            Some(l) => {
                let bytes = tokio::fs::read(root.join(l)).await.unwrap_or_default();
                let h = Sha256::digest(&bytes);
                format!("{l}@{}", h.iter().take(4).map(|b| format!("{b:02x}")).collect::<String>().get(..7).unwrap_or(""))
            }
            None => "no lockfile".to_owned(),
        };
        rec.line("c", &format!("Cache key {key}"));
        let stored = sqlx::query("select key, size_bytes, cleared_at is not null and (rebuilt_at is null or cleared_at > rebuilt_at) as cleared from env_caches where workspace_id = $1 and repo = $2")
            .bind(workspace_id)
            .bind(&repo)
            .fetch_optional(db)
            .await?;
        let (old_key, size, cleared) = match &stored {
            Some(r) => (r.try_get::<String, _>("key")?, r.try_get::<i64, _>("size_bytes")?, r.try_get::<bool, _>("cleared")?),
            None => (String::new(), 0, false),
        };
        if !cleared && old_key == key && cache_dir.is_dir() && size > 0 {
            let t = Instant::now();
            cache = "hit";
            rec.line("k", &format!("Hit. Restored {} in {:.1}s", fmt_bytes(size as u64), t.elapsed().as_secs_f64().max(0.1)));
        } else {
            let why = if cleared {
                "Miss. Cache was cleared, so this run rebuilds it"
            } else if old_key.is_empty() {
                "Miss. First run, so this run builds it"
            } else {
                "Miss. The lockfile changed, so this run rebuilds it"
            };
            let _ = tokio::fs::remove_dir_all(&cache_dir).await;
            cache = "miss";
            rec.line("w", why);
            cache_note = Some((key, Some(if cleared { "cleared" } else if old_key.is_empty() { "first run" } else { "the lockfile changed" }.to_owned())));
        }
        tokio::fs::create_dir_all(&cache_dir).await?;
        rec.end(false, false);
    }

    if !recipe.services.is_empty() {
        rec.begin("Services", None);
        for s in &recipe.services {
            rec.line("w", &format!("{s} isn't available on this runner yet (no container runtime); it was not started"));
        }
        rec.end(false, false);
    }

    // The commands, with the network open to the allowlist only.
    let mut env: Vec<(String, String)> = super::secrets_for(db, workspace_id, &repo, Phase::Setup)
        .await?
        .into_iter()
        .filter(|(k, _)| !RESERVED.contains(&k.as_str()))
        .collect();
    uses::note(db, Use { workspace: workspace_id, kind: uses::Kind::Setup, task: conversation_id, deploy: None, user: started_by, repo: Some(&repo) }, &env).await?;
    env.push(("LOVECODE_SETUP".into(), "1".into()));
    let (refusals_tx, mut refusals) = mpsc::unbounded_channel::<String>();
    let proxy = Proxy::start(super::proxy::socket_path(&super::socket_dir(), run_id), recipe.hosts.clone(), refusals_tx)?;
    let extra = Extra {
        env,
        cache: recipe.cache_enabled.then(|| cache_dir.clone()),
        cache_writable: true,
        proxy_socket: Some(proxy.socket.clone()),
        machine: Some(recipe.machine_size.clone()),
        ..Extra::default()
    };
    let deadline = Instant::now() + SETUP_LIMIT;
    let mut failed: Option<(String, Option<String>)> = None;
    for cmd in &recipe.commands {
        let step = cmd.split_whitespace().take(2).filter(|w| *w != "&&").collect::<Vec<_>>().join(" ");
        rec.begin(&step, Some(cmd));
        rec.line("c", &format!("$ {cmd}"));
        let began = Instant::now();
        let mut first_refused: Option<String> = None;
        let code = run_command(cmd, &root, &extra, deadline, &mut rec, &mut refusals, &mut first_refused).await;
        match code {
            Ok(0) => {
                rec.line("k", &format!("Finished in {}", fmt_secs(began.elapsed().as_secs_f64())));
                rec.end(false, false);
            }
            Ok(c) => {
                rec.line("e", &format!("{step}: exit code {c}"));
                rec.end(true, false);
                failed = Some((cmd.clone(), first_refused));
                break;
            }
            Err(e) => {
                rec.line("e", &e);
                rec.end(true, false);
                failed = Some((cmd.clone(), first_refused));
                break;
            }
        }
    }
    let traffic = proxy.traffic();
    // The network closes: the socket goes away with the proxy.
    drop(proxy);

    let outcome = match failed {
        Some((step, host)) => Outcome { ok: false, total_secs: rec.at(), failed_step: Some(step), failed_host: host, cache },
        None => {
            rec.begin("Network closes", None);
            let (a, r) = (recipe.hosts.len(), traffic.refused.len());
            rec.line(
                "c",
                &format!(
                    "→ Closing the network. {a} address{} allowed during setup{}.",
                    if a == 1 { "" } else { "es" },
                    if r > 0 { format!(", {r} refused") } else { String::new() }
                ),
            );
            rec.line("k", "Setup is done. The agent is starting");
            rec.end(false, true);
            Outcome { ok: true, total_secs: rec.at(), failed_step: None, failed_host: None, cache }
        }
    };
    finish(db, &rec, run_id, workspace_id, &repo, kind, outcome, &traffic, cache_note.filter(|_| recipe.cache_enabled).map(|n| (n, cache_dir))).await
}

/// One command, its output streamed line by line. The exit code, or why
/// it didn't finish.
async fn run_command(
    cmd: &str,
    root: &Path,
    extra: &Extra,
    deadline: Instant,
    rec: &mut Recorder,
    refusals: &mut mpsc::UnboundedReceiver<String>,
    first_refused: &mut Option<String>,
) -> Result<i32, String> {
    let mut c = sandbox::shell_in(cmd, root, root, extra);
    c.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).kill_on_drop(true);
    let mut child = c.spawn().map_err(|e| format!("couldn't start the command: {e}"))?;
    let mut out = BufReader::new(child.stdout.take().expect("piped")).lines();
    let mut err = BufReader::new(child.stderr.take().expect("piped")).lines();
    let limit = tokio::time::sleep_until((Instant::now() + COMMAND_LIMIT).min(deadline).into());
    tokio::pin!(limit);
    let (mut out_open, mut err_open) = (true, true);
    loop {
        tokio::select! {
            l = out.next_line(), if out_open => match l {
                Ok(Some(l)) => rec.line("o", &strip_ansi(&l)),
                _ => out_open = false,
            },
            l = err.next_line(), if err_open => match l {
                Ok(Some(l)) => rec.line("o", &strip_ansi(&l)),
                _ => err_open = false,
            },
            Some(h) = refusals.recv() => {
                rec.line("w", &format!("Refused {h} (not on the allowlist)"));
                first_refused.get_or_insert(h);
            }
            status = child.wait(), if !out_open && !err_open => {
                return status.map(|s| s.code().unwrap_or(1)).map_err(|e| e.to_string());
            }
            _ = &mut limit => {
                let _ = child.kill().await;
                return Err(format!("{cmd}: stopped after {} minutes", COMMAND_LIMIT.as_secs() / 60));
            }
        }
    }
}

pub(crate) fn strip_ansi(s: &str) -> String {
    static RE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"\x1b\[[0-9;?]*[ -/]*[@-~]").unwrap());
    let s = RE.replace_all(s, "");
    // A progress bar's carriage returns: keep what it ended on.
    s.rsplit('\r').next().unwrap_or("").to_owned()
}

#[allow(clippy::too_many_arguments)]
async fn finish(
    db: &PgPool,
    rec: &Recorder,
    run_id: Uuid,
    workspace_id: Uuid,
    repo: &str,
    kind: Kind,
    o: Outcome,
    traffic: &super::proxy::Traffic,
    rebuilt: Option<((String, Option<String>), PathBuf)>,
) -> Result<Outcome> {
    let map = |m: &std::collections::BTreeMap<String, u32>| Value::Object(m.iter().map(|(k, v)| (k.clone(), json!(v))).collect());
    let mut tx = db.begin().await?;
    sqlx::query(
        "update setup_runs set status = $2, finished_at = now(), duration_ms = $3, cache = $4, steps = $5,
                failed_step = $6, failed_host = $7, hosts_allowed = $8, hosts_refused = $9 where id = $1",
    )
    .bind(run_id)
    .bind(if o.ok { "ok" } else { "fail" })
    .bind((o.total_secs * 1000.0) as i32)
    .bind(o.cache)
    .bind(Value::Array(rec.steps.clone()))
    .bind(&o.failed_step)
    .bind(&o.failed_host)
    .bind(map(&traffic.allowed))
    .bind(map(&traffic.refused))
    .execute(&mut *tx)
    .await?;
    // A test or a task's setup decides whether the repository is ready;
    // a draft stays a draft.
    sqlx::query("update environments set status = $3 where workspace_id = $1 and repo = $2 and status <> 'draft'")
        .bind(workspace_id)
        .bind(repo)
        .bind(if o.ok { "ok" } else { "fail" })
        .execute(&mut *tx)
        .await?;
    for (host, n) in &traffic.refused {
        sqlx::query(
            "insert into env_blocked_hosts (workspace_id, repo, host, requests, last_run_id)
             select $1, $2, $3, $4, $5 where exists (select 1 from environments where workspace_id = $1 and repo = $2)
                and not exists (select 1 from environment_hosts where workspace_id = $1 and repo = $2 and host = $3)
             on conflict (workspace_id, repo, host) do update
               set requests = env_blocked_hosts.requests + excluded.requests, last_run_id = excluded.last_run_id, last_at = now()",
        )
        .bind(workspace_id)
        .bind(repo)
        .bind(host)
        .bind(*n as i32)
        .bind(run_id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    rec.finish(&o);
    if let Some(((key, reason), dir)) = rebuilt {
        // Measuring a big cache walks it: off the request path.
        let db = db.clone();
        let repo = repo.to_owned();
        tokio::spawn(async move {
            let size = tokio::task::spawn_blocking(move || dir_size(&dir)).await.unwrap_or(0);
            let _ = sqlx::query(
                "insert into env_caches (workspace_id, repo, key, size_bytes, rebuilt_at, reason)
                 select $1, $2, $3, $4, now(), $5 where exists (select 1 from environments where workspace_id = $1 and repo = $2)
                 on conflict (workspace_id, repo) do update set key = excluded.key, size_bytes = excluded.size_bytes,
                   rebuilt_at = now(), reason = excluded.reason",
            )
            .bind(workspace_id)
            .bind(&repo)
            .bind(&key)
            .bind(size as i64)
            .bind(reason)
            .execute(&db)
            .await;
        });
    }
    let _ = kind;
    Ok(o)
}

/// A test run: clones the repository into scratch space, runs the setup,
/// throws the checkout away. Nothing reaches the repository.
pub async fn test(db: PgPool, input: Input, token: String) {
    let _permit = TESTS.acquire().await;
    let root = input.root.clone();
    let run_id = input.run_id;
    let repo = input.repo.clone();
    let cloned = async {
        tokio::fs::create_dir_all(&root).await?;
        crate::agent::git::ensure_checkout(&root, &repo, None, &token).await
    }
    .await;
    if let Err(e) = cloned {
        tracing::warn!(%run_id, error = %e, "test run could not clone");
        let _ = sqlx::query("insert into setup_runs (id, workspace_id, repo, kind, title, started_by, status, finished_at, failed_step, steps)
                             values ($1, $2, $3, 'test', $4, $5, 'fail', now(), 'Start sandbox', $6) on conflict (id) do nothing")
            .bind(run_id)
            .bind(input.workspace_id)
            .bind(&repo)
            .bind(&input.title)
            .bind(input.started_by)
            .bind(json!([{ "n": "Start sandbox", "d": 0, "fail": true, "lines": [["e", format!("Couldn't clone {repo}: {e}"), 0]] }]))
            .execute(&db)
            .await;
        let _ = tokio::fs::remove_dir_all(&root).await;
        crate::agent::limits::remove(&root);
        return;
    }
    if let Err(e) = run(&db, input, None).await {
        tracing::warn!(%run_id, error = %e, "test run failed to store");
    }
    let _ = tokio::fs::remove_dir_all(&root).await;
    crate::agent::limits::remove(&root);
}

/// What the agents' sandboxes get: the "Setup and agents" secrets and the
/// dependency cache, read-only.
pub async fn agent_extra(db: &PgPool, workspace_id: Uuid, repo: &str, cache_enabled: bool, machine: Option<&str>) -> Result<Extra> {
    let env = super::secrets_for(db, workspace_id, repo, Phase::Agents)
        .await?
        .into_iter()
        .filter(|(k, _)| !RESERVED.contains(&k.as_str()))
        .collect();
    let dir = super::cache_dir(workspace_id, repo);
    Ok(Extra { env, cache: (cache_enabled && dir.is_dir()).then_some(dir), cache_writable: false, proxy_socket: None, machine: machine.map(str::to_owned), ..Extra::default() })
}

/// The same for a task without a repository: its project's test values.
pub async fn task_extra(db: &PgPool, workspace_id: Uuid, conversation: Uuid) -> Result<Extra> {
    let env = super::secrets_for_task(db, workspace_id, conversation).await?.into_iter().filter(|(k, _)| !RESERVED.contains(&k.as_str())).collect();
    Ok(Extra { env, ..Extra::default() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ansi_and_progress_bars_are_cleaned() {
        assert_eq!(strip_ansi("\x1b[32mok\x1b[0m"), "ok");
        assert_eq!(strip_ansi("10%\r50%\r100% done"), "100% done");
        assert_eq!(fmt_bytes(1_503_238_553), "1.4 GB");
        assert_eq!(fmt_secs(70.2), "1m 10s");
    }

    #[test]
    fn failure_sentence_names_the_host() {
        let o = Outcome { ok: false, total_secs: 1.0, failed_step: Some("go mod download".into()), failed_host: Some("proxy.golang.org".into()), cache: "hit" };
        assert_eq!(o.failure_text(), "Setup stopped at “go mod download”. It couldn't reach proxy.golang.org, which isn't on the allowlist. No agent started, and no credits were used.");
    }
}

/// Before a task's agents start: on a fresh checkout, the repository's
/// setup runs (its steps show in the thread); every run then gets the
/// agents' secrets and the cache. A failed setup stops the task before any
/// agent starts.
#[allow(clippy::too_many_arguments)]
pub async fn before_agents(
    db: &PgPool,
    handle: &crate::agent::runner::RunHandle,
    ws: &crate::agent::tools::Workspace,
    workspace_id: Uuid,
    repo: &str,
    conversation_id: Uuid,
    user_id: Uuid,
    fresh: bool,
    policy_hosts: Option<&[String]>,
) -> Result<()> {
    use crate::agent::events;
    let given = Use { workspace: workspace_id, kind: uses::Kind::Task, task: Some(conversation_id), deploy: None, user: Some(user_id), repo: Some(repo) };
    let Some(recipe) = super::recipe(db, workspace_id, repo).await?.map(|r| r.within_policy(policy_hosts)) else {
        // No environment: agents still get the secrets meant for them.
        let extra = agent_extra(db, workspace_id, &repo.to_ascii_lowercase(), false, None).await?;
        uses::note(db, given, &extra.env).await?;
        ws.set_extra(extra);
        return Ok(());
    };
    if fresh && recipe.status != "draft" && (!recipe.commands.is_empty() || !recipe.services.is_empty()) {
        let title: String = sqlx::query_scalar("select coalesce(title, '') from conversations where id = $1").bind(conversation_id).fetch_optional(db).await?.unwrap_or_default();
        let (ptx, mut prx) = mpsc::unbounded_channel::<String>();
        let h = handle.clone();
        let fwd = tokio::spawn(async move {
            while let Some(step) = prx.recv().await {
                let _ = h.emit(&events::progress(&format!("Setting up: {step}"))).await;
            }
        });
        let input = Input {
            run_id: Uuid::now_v7(),
            workspace_id,
            repo: recipe.repo.clone(),
            kind: Kind::Task,
            conversation_id: Some(conversation_id),
            title,
            started_by: Some(user_id),
            root: ws.root().to_path_buf(),
            recipe: recipe.clone(),
        };
        let o = run(db, input, Some(ptx)).await?;
        let _ = fwd.await;
        if !o.ok {
            anyhow::bail!(o.failure_text());
        }
        handle.emit(&events::progress_done(&format!("The environment is ready. Setup took {}.", fmt_secs(o.total_secs)))).await?;
    }
    let extra = agent_extra(db, workspace_id, &recipe.repo, recipe.cache_enabled, Some(&recipe.machine_size)).await?;
    uses::note(db, given, &extra.env).await?;
    ws.set_extra(extra);
    Ok(())
}

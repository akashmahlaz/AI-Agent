//! The coding agent's benchmark: run a suite of real tasks on one model and
//! record, for every attempt, whether its hidden check passed, how long each
//! part took, the tokens and the cost.
//!
//!   GET  /bench/suites               the built-in suite and the person's own
//!   GET  /bench/suites/{name}        a suite's tasks (hidden checks left out)
//!   PUT  /bench/suites/{name}        {tasks}: save an own suite
//!   POST /bench/runs                 {model, suite, tasks?, repeats, concurrency, mode, reasoning, label}
//!   GET  /bench/runs                 the person's runs with their scores
//!   GET  /bench/runs/{id}            one run: summary, per task scores, every attempt
//!   POST /bench/runs/{id}/cancel     stop it
//!
//! Each attempt is an ordinary task in its own folder: the task's files are
//! written there, the agent works it with the person's own provider, then
//! the hidden files (the real tests) are written over whatever the agent left
//! and the check command runs in the sandbox. The agent never sees the
//! hidden tests, so passing them means the work is right, not that the
//! agent edited the tests. The attempt's task is deleted afterwards so the
//! person's task list stays theirs; its numbers stay here.

use std::collections::{BTreeMap, HashMap};
use std::path::{Component, Path as FsPath, PathBuf};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};

use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::Row;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use super::perm::{self, Authed};
use crate::{
    agent::types::RunRequest,
    http::error::{AppError, AppResult},
    state::AppState,
};

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BenchTask {
    pub id: String,
    pub title: String,
    pub prompt: String,
    /// What the agent starts with: path -> contents.
    #[serde(default)]
    pub files: BTreeMap<String, String>,
    /// Written after the agent is done, just before the check.
    #[serde(default)]
    pub hidden: BTreeMap<String, String>,
    /// Shell command whose exit code 0 means the task passed.
    pub check: String,
    #[serde(default = "default_timeout")]
    pub timeout_s: u64,
    #[serde(default)]
    pub tags: Vec<String>,
}

fn default_timeout() -> u64 {
    900
}

#[derive(Deserialize)]
struct SuiteFile {
    tasks: Vec<BenchTask>,
}

const BUILT_IN: &str = "core";
static CORE: LazyLock<Vec<BenchTask>> = LazyLock::new(|| {
    serde_json::from_str::<SuiteFile>(include_str!("../../bench/core.json"))
        .map(|s| s.tasks)
        .unwrap_or_default()
});

/// Running benchmarks, so they can be stopped.
static RUNNING: LazyLock<DashMap<Uuid, CancellationToken>> = LazyLock::new(DashMap::new);

const CHECK_TIMEOUT: Duration = Duration::from_secs(300);
const POLL: Duration = Duration::from_millis(1500);
const MAX_ATTEMPTS: usize = 200;
const OUTPUT_KEEP: usize = 4000;

fn internal<E: std::fmt::Display>(e: E) -> AppError {
    AppError::Internal(e.to_string())
}

fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 40 && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

/// A path inside the task's folder: relative, no `..`, not absolute.
fn safe_rel(path: &str) -> Option<PathBuf> {
    let p = FsPath::new(path);
    if path.is_empty() || path.len() > 200 || p.is_absolute() {
        return None;
    }
    p.components().all(|c| matches!(c, Component::Normal(_))).then(|| p.to_path_buf())
}

fn check_tasks(tasks: &[BenchTask]) -> AppResult<()> {
    if tasks.is_empty() || tasks.len() > 100 {
        return Err(AppError::BadRequest("a suite has 1 to 100 tasks".into()));
    }
    let mut ids = std::collections::HashSet::new();
    for t in tasks {
        if !valid_name(&t.id) || !ids.insert(t.id.as_str()) {
            return Err(AppError::BadRequest(format!("task id {:?} must be unique letters, digits, - or _", t.id)));
        }
        if t.prompt.trim().is_empty() || t.check.trim().is_empty() {
            return Err(AppError::BadRequest(format!("task {} needs a prompt and a check", t.id)));
        }
        if t.timeout_s < 30 || t.timeout_s > 7200 {
            return Err(AppError::BadRequest(format!("task {}: timeout_s is 30 to 7200", t.id)));
        }
        for path in t.files.keys().chain(t.hidden.keys()) {
            if safe_rel(path).is_none() {
                return Err(AppError::BadRequest(format!("task {}: bad path {path:?}", t.id)));
            }
        }
        let size: usize = t.files.values().chain(t.hidden.values()).map(String::len).sum();
        if size > 2_000_000 {
            return Err(AppError::BadRequest(format!("task {}: files are over 2 MB", t.id)));
        }
    }
    Ok(())
}

async fn load_suite(state: &AppState, user: Uuid, name: &str) -> AppResult<Vec<BenchTask>> {
    if name == BUILT_IN {
        return Ok(CORE.clone());
    }
    let tasks: Option<Value> = sqlx::query_scalar("select tasks from bench_suites where user_id = $1 and name = $2")
        .bind(user)
        .bind(name)
        .fetch_optional(&state.db)
        .await?;
    let tasks = tasks.ok_or_else(|| AppError::NotFound(format!("no suite called {name}")))?;
    serde_json::from_value(tasks).map_err(internal)
}

fn public(t: &BenchTask) -> Value {
    json!({ "id": t.id, "title": t.title, "prompt": t.prompt, "files": t.files.keys().collect::<Vec<_>>(), "hiddenFiles": t.hidden.len(), "check": t.check, "timeoutS": t.timeout_s, "tags": t.tags })
}

pub async fn suites(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let rows = sqlx::query("select name, jsonb_array_length(tasks) n, updated_at from bench_suites where user_id = $1 order by name")
        .bind(auth.user_id)
        .fetch_all(&state.db)
        .await?;
    let mut out = vec![json!({ "name": BUILT_IN, "tasks": CORE.len(), "builtIn": true })];
    for r in rows {
        out.push(json!({ "name": r.try_get::<String, _>("name")?, "tasks": r.try_get::<i32, _>("n")?, "builtIn": false, "updatedAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("updated_at")? }));
    }
    Ok(Json(json!({ "suites": out })))
}

pub async fn suite(State(state): State<AppState>, Path(name): Path<String>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let tasks = load_suite(&state, auth.user_id, &name).await?;
    Ok(Json(json!({ "name": name, "builtIn": name == BUILT_IN, "tasks": tasks.iter().map(public).collect::<Vec<_>>() })))
}

#[derive(Deserialize)]
pub struct SaveSuite {
    tasks: Vec<BenchTask>,
}

pub async fn save_suite(State(state): State<AppState>, Path(name): Path<String>, headers: HeaderMap, Json(body): Json<SaveSuite>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    if name == BUILT_IN || !valid_name(&name) {
        return Err(AppError::BadRequest("pick another suite name (letters, digits, - and _)".into()));
    }
    check_tasks(&body.tasks)?;
    sqlx::query("insert into bench_suites (user_id, name, tasks) values ($1, $2, $3) on conflict (user_id, name) do update set tasks = excluded.tasks, updated_at = now()")
        .bind(auth.user_id)
        .bind(&name)
        .bind(serde_json::to_value(&body.tasks).map_err(internal)?)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "name": name, "tasks": body.tasks.len() })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartBench {
    /// `provider/model`, as a task takes it.
    model: String,
    #[serde(default = "core_name")]
    suite: String,
    /// Only these tasks of the suite.
    #[serde(default)]
    tasks: Option<Vec<String>>,
    #[serde(default = "one")]
    repeats: u32,
    #[serde(default = "one")]
    concurrency: u32,
    /// `solo` (one agent) or `team` (the workspace's team).
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    reasoning: Option<String>,
    #[serde(default)]
    label: Option<String>,
    /// Keep each attempt's task (and its transcript) instead of deleting it.
    #[serde(default)]
    keep: bool,
    /// `new` (the agent now) or `baseline` (as it was, for comparison).
    #[serde(default)]
    variant: Option<String>,
}

fn core_name() -> String {
    BUILT_IN.into()
}
fn one() -> u32 {
    1
}

pub async fn start(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<StartBench>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let model = body.model.trim().to_owned();
    if !model.contains('/') || model.len() > 200 {
        return Err(AppError::BadRequest("model is provider/model, like the model picker's".into()));
    }
    let mut tasks = load_suite(&state, auth.user_id, &body.suite).await?;
    if let Some(only) = &body.tasks {
        tasks.retain(|t| only.contains(&t.id));
        if tasks.is_empty() {
            return Err(AppError::BadRequest("none of those tasks are in the suite".into()));
        }
    }
    let repeats = body.repeats.clamp(1, 10) as usize;
    if tasks.len() * repeats > MAX_ATTEMPTS {
        return Err(AppError::BadRequest(format!("at most {MAX_ATTEMPTS} attempts in one run")));
    }
    let concurrency = body.concurrency.clamp(1, 4) as usize;
    let mode = match body.mode.as_deref() {
        None | Some("solo") => "solo",
        Some("team") => "team",
        Some(_) => return Err(AppError::BadRequest("mode is solo or team".into())),
    };
    let variant = match body.variant.as_deref() {
        None | Some("new") => "new",
        Some("baseline") => "baseline",
        Some(_) => return Err(AppError::BadRequest("variant is new or baseline".into())),
    };
    let busy: bool = sqlx::query_scalar("select exists(select 1 from bench_runs where user_id = $1 and status in ('running', 'queued'))")
        .bind(auth.user_id)
        .fetch_one(&state.db)
        .await?;
    if busy {
        return Err(AppError::Conflict("a benchmark is already running; stop it or wait for it".into()));
    }
    let id = Uuid::now_v7();
    let label = body.label.as_deref().map(str::trim).filter(|l| !l.is_empty()).map(|l| l.chars().take(80).collect::<String>());
    sqlx::query("insert into bench_runs (id, user_id, suite, model, mode, reasoning, repeats, concurrency, label, status, variant) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'running', $10)")
        .bind(id)
        .bind(auth.user_id)
        .bind(&body.suite)
        .bind(&model)
        .bind(mode)
        .bind(body.reasoning.as_deref())
        .bind(repeats as i32)
        .bind(concurrency as i32)
        .bind(label.as_deref())
        .bind(variant)
        .execute(&state.db)
        .await?;
    let attempts = tasks.len() * repeats;
    let launch = Launch { model, mode, reasoning: body.reasoning, keep: body.keep, variant };
    launch.start(&state, auth, id, tasks, repeats, concurrency).await?;
    Ok(Json(json!({ "id": id, "attempts": attempts, "status": "running" })))
}

/// How a benchmark runs, once it is in the table.
struct Launch {
    model: String,
    mode: &'static str,
    reasoning: Option<String>,
    keep: bool,
    variant: &'static str,
}

impl Launch {
    async fn start(self, state: &AppState, auth: Authed, id: Uuid, tasks: Vec<BenchTask>, repeats: usize, concurrency: usize) -> AppResult<()> {
    for t in &tasks {
        for attempt in 1..=repeats {
            sqlx::query("insert into bench_results (id, bench_id, task_id, attempt, status) values ($1, $2, $3, $4, 'waiting')")
                .bind(Uuid::now_v7())
                .bind(id)
                .bind(&t.id)
                .bind(attempt as i32)
                .execute(&state.db)
                .await?;
        }
    }
    let cancel = CancellationToken::new();
    RUNNING.insert(id, cancel.clone());
    let job = Job { state: state.clone(), auth, bench: id, model: self.model, mode: self.mode, reasoning: self.reasoning, keep: self.keep, variant: self.variant, cancel };
    tokio::spawn(drive(Arc::new(job), tasks, repeats, concurrency));
    Ok(())
    }
}

struct Job {
    state: AppState,
    auth: Authed,
    bench: Uuid,
    model: String,
    mode: &'static str,
    reasoning: Option<String>,
    keep: bool,
    variant: &'static str,
    cancel: CancellationToken,
}

async fn drive(job: Arc<Job>, tasks: Vec<BenchTask>, repeats: usize, concurrency: usize) {
    let gate = Arc::new(tokio::sync::Semaphore::new(concurrency));
    let mut handles = Vec::new();
    // Attempt 1 of every task first, then attempt 2, so a stopped run still
    // has one score per task.
    for attempt in 1..=repeats {
        for task in &tasks {
            let Ok(permit) = gate.clone().acquire_owned().await else { break };
            if job.cancel.is_cancelled() {
                break;
            }
            let job = job.clone();
            let task = task.clone();
            handles.push(tokio::spawn(async move {
                let _permit = permit;
                if let Err(e) = attempt_one(&job, &task, attempt).await {
                    tracing::warn!(bench = %job.bench, task = %task.id, error = %e, "benchmark attempt failed");
                    let _ = sqlx::query("update bench_results set status = 'error', error = $4, finished_at = now() where bench_id = $1 and task_id = $2 and attempt = $3 and status in ('waiting', 'running')")
                        .bind(job.bench)
                        .bind(&task.id)
                        .bind(attempt as i32)
                        .bind(e.to_string().chars().take(500).collect::<String>())
                        .execute(&job.state.db)
                        .await;
                }
            }));
        }
    }
    for h in handles {
        let _ = h.await;
    }
    let status = if job.cancel.is_cancelled() { "cancelled" } else { "done" };
    let db = &job.state.db;
    let _ = sqlx::query("update bench_results set status = 'cancelled', finished_at = now() where bench_id = $1 and status in ('waiting', 'running')")
        .bind(job.bench)
        .execute(db)
        .await;
    let _ = sqlx::query("update bench_runs set status = $2, finished_at = now() where id = $1 and status = 'running'")
        .bind(job.bench)
        .bind(status)
        .execute(db)
        .await;
    RUNNING.remove(&job.bench);
}

async fn attempt_one(job: &Job, task: &BenchTask, attempt: usize) -> anyhow::Result<()> {
    let db = &job.state.db;
    let short = job.bench.simple().to_string();
    let folder = format!("bench-{}-{}-{}", &short[short.len() - 10..], task.id.chars().take(36).collect::<String>(), attempt);
    let root = job.state.config.workspace_root.join(job.auth.user_id.to_string()).join(&folder);
    if root.exists() {
        tokio::fs::remove_dir_all(&root).await?;
    }
    tokio::fs::create_dir_all(&root).await?;
    write_files(&root, &task.files).await?;

    sqlx::query("update bench_results set status = 'running', started_at = now() where bench_id = $1 and task_id = $2 and attempt = $3")
        .bind(job.bench)
        .bind(&task.id)
        .bind(attempt as i32)
        .execute(db)
        .await?;

    let request: RunRequest = serde_json::from_value(json!({
        "prompt": task.prompt,
        "model": job.model,
        "channel": "coding",
        "workspace": folder,
        "solo": job.mode == "solo",
        "reasoningLevel": job.reasoning,
        "variant": job.variant,
    }))?;
    let started = Instant::now();
    let created = super::agent::start_run(&job.state, &job.auth, request, None, None)
        .await
        .map_err(|e| anyhow::anyhow!("{e}"))?;
    let run_id = created.run_id;
    let conversation = created.conversation_id;
    sqlx::query("update bench_results set run_id = $4 where bench_id = $1 and task_id = $2 and attempt = $3")
        .bind(job.bench)
        .bind(&task.id)
        .bind(attempt as i32)
        .bind(run_id)
        .execute(db)
        .await?;

    // Wait for the agent: done, failed, stopped, waiting on a person, or out of time.
    let deadline = started + Duration::from_secs(task.timeout_s);
    let mut outcome: Option<&'static str> = None;
    let run_status = loop {
        tokio::select! {
            _ = tokio::time::sleep(POLL) => {}
            _ = job.cancel.cancelled() => { outcome = Some("cancelled"); break stop(job, run_id).await; }
        }
        let status: Option<String> = sqlx::query_scalar("select status from runs where id = $1").bind(run_id).fetch_optional(db).await?;
        match status.as_deref() {
            Some(s @ ("completed" | "failed" | "cancelled")) => break s.to_owned(),
            Some("paused") => {
                // The agent asked a person something; a benchmark has nobody to answer.
                outcome = Some("error");
                stop(job, run_id).await;
                break "paused".to_owned();
            }
            None => break "missing".to_owned(),
            _ if Instant::now() >= deadline => {
                outcome = Some("timeout");
                break stop(job, run_id).await;
            }
            _ => {}
        }
    };
    let wall_ms = started.elapsed().as_millis() as i64;

    // The real check, on the agent's work with the hidden files in place.
    let (passed, check_ms, output) = if outcome.is_none() || outcome == Some("timeout") {
        write_files(&root, &task.hidden).await?;
        let check_started = Instant::now();
        let (ok, out) = run_check(&task.check, &root).await;
        (ok, check_started.elapsed().as_millis() as i64, out)
    } else {
        (false, 0, String::new())
    };
    let status = match outcome {
        Some(o) => o,
        None if passed => "passed",
        None => "failed",
    };

    let m = measure(db, run_id, conversation).await?;
    sqlx::query(
        "update bench_results set status = $4, run_status = $5, duration_ms = $6, queue_ms = $7, first_event_ms = $8, model_ms = $9, tool_ms = $10,
                check_ms = $11, model_calls = $12, tool_calls = $13, prompt_tokens = $14, completion_tokens = $15, cost_micros = $16,
                tools = $17, check_output = $18, answer = $19, error = $20, cached_tokens = $21, ttft_ms = $22, finished_at = now()
          where bench_id = $1 and task_id = $2 and attempt = $3",
    )
    .bind(job.bench)
    .bind(&task.id)
    .bind(attempt as i32)
    .bind(status)
    .bind(&run_status)
    .bind(m.duration_ms.unwrap_or(wall_ms))
    .bind(m.queue_ms)
    .bind(m.first_event_ms)
    .bind(m.model_ms)
    .bind(m.tool_ms)
    .bind(check_ms)
    .bind(m.model_calls)
    .bind(m.tool_calls)
    .bind(m.prompt_tokens)
    .bind(m.completion_tokens)
    .bind(m.cost_micros)
    .bind(&m.tools)
    .bind(tail(&output))
    .bind(m.answer.as_deref().map(tail))
    .bind(m.error.as_deref())
    .bind(m.cached_tokens)
    .bind(m.ttft_ms)
    .execute(db)
    .await?;

    if !job.keep {
        let _ = sqlx::query("delete from conversations where id = $1 and user_id = $2").bind(conversation).bind(job.auth.user_id).execute(db).await;
        let _ = tokio::fs::remove_dir_all(&root).await;
    }
    Ok(())
}

/// Stops the attempt's run and says what it was left at.
async fn stop(job: &Job, run_id: Uuid) -> String {
    if let Some(handle) = job.state.agents.get(&run_id) {
        handle.cancel();
    }
    let _ = sqlx::query("update runs set status = 'cancelled', completed_at = now(), updated_at = now() where id = $1 and status in ('queued', 'paused')")
        .bind(run_id)
        .execute(&job.state.db)
        .await;
    // Give the run a moment to wind down and store its last events.
    for _ in 0..20 {
        tokio::time::sleep(Duration::from_millis(250)).await;
        if job.state.agents.get(&run_id).is_none() {
            break;
        }
    }
    "cancelled".to_owned()
}

async fn write_files(root: &FsPath, files: &BTreeMap<String, String>) -> anyhow::Result<()> {
    for (path, body) in files {
        let rel = safe_rel(path).ok_or_else(|| anyhow::anyhow!("bad path {path}"))?;
        let full = root.join(rel);
        if let Some(parent) = full.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        // A link the agent left must not send the hidden files elsewhere.
        if tokio::fs::symlink_metadata(&full).await.map(|m| m.file_type().is_symlink()).unwrap_or(false) {
            tokio::fs::remove_file(&full).await?;
        }
        tokio::fs::write(&full, body).await?;
    }
    Ok(())
}

async fn run_check(check: &str, root: &FsPath) -> (bool, String) {
    let mut cmd = if crate::agent::sandbox::available() {
        crate::agent::sandbox::shell(check, root, root)
    } else {
        let mut c = tokio::process::Command::new("sh");
        c.arg("-c")
            .arg(check)
            .current_dir(root)
            .env_clear()
            .env("PATH", "/usr/local/bin:/usr/bin:/bin")
            .env("HOME", root)
            .env("LANG", "C.UTF-8");
        c
    };
    cmd.stdin(std::process::Stdio::null()).kill_on_drop(true);
    match tokio::time::timeout(CHECK_TIMEOUT, cmd.output()).await {
        Ok(Ok(out)) => {
            let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
            text.push_str(&String::from_utf8_lossy(&out.stderr));
            (out.status.success(), text)
        }
        Ok(Err(e)) => (false, format!("the check could not start: {e}")),
        Err(_) => (false, "the check ran past 5 minutes".into()),
    }
}

fn tail(s: &str) -> String {
    let n = s.chars().count();
    if n <= OUTPUT_KEEP {
        s.to_owned()
    } else {
        s.chars().skip(n - OUTPUT_KEEP).collect()
    }
}

#[derive(Default)]
struct Measured {
    duration_ms: Option<i64>,
    queue_ms: Option<i64>,
    first_event_ms: Option<i64>,
    model_ms: i64,
    tool_ms: i64,
    model_calls: i32,
    tool_calls: i32,
    prompt_tokens: i64,
    completion_tokens: i64,
    cost_micros: Option<i64>,
    cached_tokens: i64,
    ttft_ms: Option<i64>,
    tools: Value,
    answer: Option<String>,
    error: Option<String>,
}

/// Where the time and tokens of one run went.
async fn measure(db: &sqlx::PgPool, run_id: Uuid, conversation: Uuid) -> anyhow::Result<Measured> {
    let mut m = Measured::default();
    if let Some(r) = sqlx::query(
        "select (extract(epoch from (coalesce(completed_at, now()) - coalesce(started_at, created_at))) * 1000)::bigint run_ms,
                (extract(epoch from (coalesce(started_at, created_at) - created_at)) * 1000)::bigint queue_ms,
                last_error
           from runs where id = $1",
    )
    .bind(run_id)
    .fetch_optional(db)
    .await?
    {
        m.duration_ms = r.try_get("run_ms")?;
        m.queue_ms = r.try_get("queue_ms")?;
        m.error = r.try_get::<Option<String>, _>("last_error")?.map(|e| e.chars().take(500).collect());
    }
    let r = sqlx::query(
        "select coalesce(sum(latency_ms), 0)::bigint ms, count(*)::int calls, coalesce(sum(prompt_tokens), 0)::bigint pt,
                coalesce(sum(completion_tokens), 0)::bigint ct, sum(cost_micros)::bigint cost,
                coalesce(sum(cached_tokens), 0)::bigint cached, (percentile_cont(0.5) within group (order by ttft_ms))::bigint ttft
           from provider_requests where run_id = $1",
    )
    .bind(run_id)
    .fetch_one(db)
    .await?;
    m.model_ms = r.try_get("ms")?;
    m.model_calls = r.try_get("calls")?;
    m.prompt_tokens = r.try_get("pt")?;
    m.completion_tokens = r.try_get("ct")?;
    m.cost_micros = r.try_get("cost")?;
    m.cached_tokens = r.try_get("cached")?;
    m.ttft_ms = r.try_get("ttft")?;

    m.first_event_ms = sqlx::query_scalar(
        "select (extract(epoch from (min(e.created_at) - coalesce(r.started_at, r.created_at))) * 1000)::bigint
           from run_events e join runs r on r.id = e.run_id
          where e.run_id = $1 and e.payload->>'type' in ('text-delta', 'reasoning-delta', 'tool-call-start')
          group by r.started_at, r.created_at",
    )
    .bind(run_id)
    .fetch_optional(db)
    .await?
    .flatten();

    // Each tool call's time, start to end, summed per tool.
    let rows = sqlx::query(
        "select payload->>'type' kind, payload->'data'->>'toolCallId' call, payload->'data'->>'toolName' name, created_at
           from run_events where run_id = $1 and payload->>'type' in ('tool-call-start', 'tool-call-end') order by sequence",
    )
    .bind(run_id)
    .fetch_all(db)
    .await?;
    let mut open: HashMap<String, (String, chrono::DateTime<chrono::Utc>)> = HashMap::new();
    let mut per: BTreeMap<String, (i64, i64)> = BTreeMap::new();
    for r in rows {
        let kind: String = r.try_get("kind")?;
        let Some(call) = r.try_get::<Option<String>, _>("call")? else { continue };
        let at: chrono::DateTime<chrono::Utc> = r.try_get("created_at")?;
        if kind == "tool-call-start" {
            let name = r.try_get::<Option<String>, _>("name")?.unwrap_or_else(|| "tool".into());
            open.insert(call, (name, at));
        } else if let Some((name, from)) = open.remove(&call) {
            let ms = (at - from).num_milliseconds().max(0);
            let e = per.entry(name).or_default();
            e.0 += 1;
            e.1 += ms;
            m.tool_ms += ms;
            m.tool_calls += 1;
        }
    }
    // Calls that never ended still count as calls.
    for (name, _) in open.into_values() {
        per.entry(name).or_default().0 += 1;
        m.tool_calls += 1;
    }
    m.tools = Value::Object(per.into_iter().map(|(k, (n, ms))| (k, json!({ "calls": n, "ms": ms }))).collect());

    m.answer = sqlx::query_scalar("select content from messages where conversation_id = $1 and role = 'assistant' order by created_at desc limit 1")
        .bind(conversation)
        .fetch_optional(db)
        .await?;
    Ok(m)
}

pub async fn cancel(State(state): State<AppState>, Path(id): Path<Uuid>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let found: bool = sqlx::query_scalar("select exists(select 1 from bench_runs where id = $1 and user_id = $2)")
        .bind(id)
        .bind(auth.user_id)
        .fetch_one(&state.db)
        .await?;
    if !found {
        return Err(AppError::NotFound("no such benchmark".into()));
    }
    match RUNNING.get(&id) {
        Some(token) => token.cancel(),
        // Not running here (the server restarted): close it.
        None => {
            sqlx::query("update bench_runs set status = 'interrupted', finished_at = now() where id = $1 and status = 'running'")
                .bind(id)
                .execute(&state.db)
                .await?;
        }
    }
    Ok(Json(json!({ "ok": true })))
}

/// A run's score: attempts passed, pass@1, time and tokens.
const SUMMARY: &str = "count(*)::int attempts,
    count(*) filter (where res.status = 'passed')::int passed,
    count(*) filter (where res.status in ('passed', 'failed', 'error', 'timeout'))::int finished,
    count(*) filter (where res.status = 'timeout')::int timeouts,
    (percentile_cont(0.5) within group (order by res.duration_ms) filter (where res.duration_ms is not null))::bigint median_ms,
    (percentile_cont(0.9) within group (order by res.duration_ms) filter (where res.duration_ms is not null))::bigint p90_ms,
    coalesce(sum(res.prompt_tokens), 0)::bigint prompt_tokens,
    coalesce(sum(res.completion_tokens), 0)::bigint completion_tokens,
    coalesce(sum(res.cached_tokens), 0)::bigint cached_tokens,
    (percentile_cont(0.5) within group (order by res.ttft_ms) filter (where res.ttft_ms is not null))::bigint ttft_ms,
    sum(res.cost_micros)::bigint cost_micros,
    coalesce(sum(res.model_ms), 0)::bigint model_ms,
    coalesce(sum(res.tool_ms), 0)::bigint tool_ms,
    coalesce(sum(res.model_calls), 0)::bigint model_calls";

fn summary(r: &sqlx::postgres::PgRow) -> AppResult<Value> {
    let attempts: i32 = r.try_get("attempts")?;
    let passed: i32 = r.try_get("passed")?;
    let finished: i32 = r.try_get("finished")?;
    Ok(json!({
        "attempts": attempts,
        "finished": finished,
        "passed": passed,
        "passRate": if finished > 0 { Some(passed as f64 / finished as f64) } else { None },
        "timeouts": r.try_get::<i32, _>("timeouts")?,
        "medianMs": r.try_get::<Option<i64>, _>("median_ms")?,
        "p90Ms": r.try_get::<Option<i64>, _>("p90_ms")?,
        "promptTokens": r.try_get::<i64, _>("prompt_tokens")?,
        "completionTokens": r.try_get::<i64, _>("completion_tokens")?,
        "cachedTokens": r.try_get::<i64, _>("cached_tokens")?,
        "medianFirstTokenMs": r.try_get::<Option<i64>, _>("ttft_ms")?,
        "costMicros": r.try_get::<Option<i64>, _>("cost_micros")?,
        "modelMs": r.try_get::<i64, _>("model_ms")?,
        "toolMs": r.try_get::<i64, _>("tool_ms")?,
        "modelCalls": r.try_get::<i64, _>("model_calls")?,
    }))
}

fn head(r: &sqlx::postgres::PgRow) -> AppResult<Value> {
    Ok(json!({
        "id": r.try_get::<Uuid, _>("id")?,
        "suite": r.try_get::<String, _>("suite")?,
        "model": r.try_get::<String, _>("model")?,
        "mode": r.try_get::<String, _>("mode")?,
        "reasoning": r.try_get::<Option<String>, _>("reasoning")?,
        "repeats": r.try_get::<i32, _>("repeats")?,
        "concurrency": r.try_get::<i32, _>("concurrency")?,
        "label": r.try_get::<Option<String>, _>("label")?,
        "status": r.try_get::<String, _>("status")?,
        "variant": r.try_get::<String, _>("variant")?,
        "createdAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("created_at")?,
        "finishedAt": r.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("finished_at")?,
    }))
}

pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select b.*, {SUMMARY} from bench_runs b left join bench_results res on res.bench_id = b.id
          where b.user_id = $1 group by b.id order by b.created_at desc limit 100"
    )))
    .bind(auth.user_id)
    .fetch_all(&state.db)
    .await?;
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let mut v = head(r)?;
        v["summary"] = summary(r)?;
        out.push(v);
    }
    Ok(Json(json!({ "runs": out })))
}

pub async fn show(State(state): State<AppState>, Path(id): Path<Uuid>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let r = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select b.*, {SUMMARY} from bench_runs b left join bench_results res on res.bench_id = b.id
          where b.id = $1 and b.user_id = $2 group by b.id"
    )))
    .bind(id)
    .bind(auth.user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("no such benchmark".into()))?;
    let mut out = head(&r)?;
    out["summary"] = summary(&r)?;
    // The server restarted under it: say so instead of "running" forever.
    if out["status"] == "running" && !RUNNING.contains_key(&id) && STARTED.get().is_some() {
        out["status"] = json!("interrupted");
    }

    let per_task = sqlx::query(sqlx::AssertSqlSafe(format!("select res.task_id, {SUMMARY} from bench_results res where res.bench_id = $1 group by res.task_id order by res.task_id")))
        .bind(id)
        .fetch_all(&state.db)
        .await?;
    let mut tasks = Vec::new();
    for t in &per_task {
        let mut v = summary(t)?;
        v["task"] = json!(t.try_get::<String, _>("task_id")?);
        tasks.push(v);
    }
    out["tasks"] = json!(tasks);

    let rows = sqlx::query("select * from bench_results where bench_id = $1 order by task_id, attempt").bind(id).fetch_all(&state.db).await?;
    let mut attempts = Vec::with_capacity(rows.len());
    for a in &rows {
        attempts.push(json!({
            "task": a.try_get::<String, _>("task_id")?,
            "attempt": a.try_get::<i32, _>("attempt")?,
            "status": a.try_get::<String, _>("status")?,
            "runId": a.try_get::<Option<Uuid>, _>("run_id")?,
            "runStatus": a.try_get::<Option<String>, _>("run_status")?,
            "durationMs": a.try_get::<Option<i64>, _>("duration_ms")?,
            "queueMs": a.try_get::<Option<i64>, _>("queue_ms")?,
            "firstEventMs": a.try_get::<Option<i64>, _>("first_event_ms")?,
            "modelMs": a.try_get::<Option<i64>, _>("model_ms")?,
            "toolMs": a.try_get::<Option<i64>, _>("tool_ms")?,
            "checkMs": a.try_get::<Option<i64>, _>("check_ms")?,
            "modelCalls": a.try_get::<Option<i32>, _>("model_calls")?,
            "toolCalls": a.try_get::<Option<i32>, _>("tool_calls")?,
            "promptTokens": a.try_get::<Option<i64>, _>("prompt_tokens")?,
            "completionTokens": a.try_get::<Option<i64>, _>("completion_tokens")?,
            "costMicros": a.try_get::<Option<i64>, _>("cost_micros")?,
            "cachedTokens": a.try_get::<Option<i64>, _>("cached_tokens")?,
            "firstTokenMs": a.try_get::<Option<i64>, _>("ttft_ms")?,
            "tools": a.try_get::<Option<Value>, _>("tools")?,
            "checkOutput": a.try_get::<Option<String>, _>("check_output")?,
            "answer": a.try_get::<Option<String>, _>("answer")?,
            "error": a.try_get::<Option<String>, _>("error")?,
        }));
    }
    out["attempts"] = json!(attempts);
    Ok(Json(out))
}

/// After a restart nothing drives the benchmarks that were running.
pub async fn recover(db: &sqlx::PgPool) {
    let _ = sqlx::query("update bench_runs set status = 'interrupted', finished_at = now() where status = 'running'").execute(db).await;
    let _ = sqlx::query("update bench_results set status = 'cancelled', finished_at = now() where status in ('waiting', 'running')").execute(db).await;
}

/// Set once this process drives benchmarks (the server, not the command line).
static STARTED: std::sync::OnceLock<()> = std::sync::OnceLock::new();

/// Starts benchmarks queued from the command line, one at a time.
pub fn spawn_queue(state: AppState) {
    let _ = STARTED.set(());
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(15)).await;
            if let Err(e) = start_queued(&state).await {
                tracing::warn!(error = %e, "starting a queued benchmark failed");
            }
        }
    });
}

async fn start_queued(state: &AppState) -> anyhow::Result<()> {
    // One benchmark at a time on this server: they share its machine.
    if !RUNNING.is_empty() {
        return Ok(());
    }
    let Some(r) = sqlx::query(
        "update bench_runs set status = 'running' where id = (select id from bench_runs where status = 'queued' order by created_at limit 1 for update skip locked)
         returning id, user_id, suite, model, mode, reasoning, repeats, concurrency, variant, tasks",
    )
    .fetch_optional(&state.db)
    .await?
    else {
        return Ok(());
    };
    let id: Uuid = r.try_get("id")?;
    let user: Uuid = r.try_get("user_id")?;
    let suite: String = r.try_get("suite")?;
    let only: Option<Vec<String>> = r.try_get::<Option<Value>, _>("tasks")?.and_then(|v| serde_json::from_value(v).ok());
    let result: anyhow::Result<()> = async {
        let mut tasks = load_suite(state, user, &suite).await.map_err(|e| anyhow::anyhow!("{e}"))?;
        if let Some(only) = &only {
            tasks.retain(|t| only.contains(&t.id));
        }
        anyhow::ensure!(!tasks.is_empty(), "no tasks to run");
        let mode = if r.try_get::<String, _>("mode")? == "team" { "team" } else { "solo" };
        let variant = if r.try_get::<String, _>("variant")? == "baseline" { "baseline" } else { "new" };
        let launch = Launch { model: r.try_get("model")?, mode, reasoning: r.try_get("reasoning")?, keep: false, variant };
        let repeats = r.try_get::<i32, _>("repeats")?.clamp(1, 10) as usize;
        let concurrency = r.try_get::<i32, _>("concurrency")?.clamp(1, 4) as usize;
        launch.start(state, Authed { user_id: user, session_id: None }, id, tasks, repeats, concurrency).await.map_err(|e| anyhow::anyhow!("{e}"))
    }
    .await;
    if let Err(e) = result {
        sqlx::query("update bench_runs set status = 'failed', error = $2, finished_at = now() where id = $1")
            .bind(id)
            .bind(e.to_string())
            .execute(&state.db)
            .await?;
    }
    Ok(())
}

/// The server's command line, for the person who runs it:
///
///   server bench-queue PROVIDER MODEL|- VARIANT|both REPEATS [TASK,TASK]
///     queues a benchmark of the core suite for the one account that has a
///     provider matching PROVIDER (its id or address), on MODEL or the
///     provider's default model; the running server starts it.
///   server bench-report ID...
///     prints each benchmark's score; exits 3 while any still runs.
pub async fn cli(args: &[String]) -> anyhow::Result<i32> {
    let url = std::env::var("DATABASE_URL").map_err(|_| anyhow::anyhow!("DATABASE_URL is not set"))?;
    let db = sqlx::postgres::PgPoolOptions::new().max_connections(2).connect(&url).await?;
    match args.first().map(String::as_str) {
        Some("bench-queue") => {
            let provider = args.get(1).ok_or_else(|| anyhow::anyhow!("PROVIDER is missing"))?;
            let rows = sqlx::query(
                "select user_id, provider, default_model, models from provider_profiles
                  where provider = $1 or provider ilike '%' || $1 || '%' or coalesce(base_url, '') ilike '%' || $1 || '%'",
            )
            .bind(provider)
            .fetch_all(&db)
            .await?;
            anyhow::ensure!(rows.len() == 1, "{} saved providers match {provider:?}; it has to be exactly one", rows.len());
            let row = &rows[0];
            let user: Uuid = row.try_get("user_id")?;
            let pid: String = row.try_get("provider")?;
            let model = match args.get(2).map(String::as_str) {
                Some(m) if m != "-" && !m.is_empty() => m.to_owned(),
                _ => row
                    .try_get::<Option<String>, _>("default_model")?
                    .filter(|m| !m.is_empty())
                    .or_else(|| {
                        let models: Value = row.try_get("models").ok()?;
                        models.as_array()?.first().and_then(|m| m.as_str().map(str::to_owned).or_else(|| m.get("id")?.as_str().map(str::to_owned)))
                    })
                    .ok_or_else(|| anyhow::anyhow!("the provider has no default model; name one"))?,
            };
            let model = if model.starts_with(&format!("{pid}/")) { model } else { format!("{pid}/{model}") };
            let variants: &[&str] = match args.get(3).map(String::as_str) {
                Some("baseline") => &["baseline"],
                Some("both") => &["baseline", "new"],
                _ => &["new"],
            };
            let repeats: i32 = args.get(4).and_then(|r| r.parse().ok()).unwrap_or(1).clamp(1, 10);
            let only: Option<Value> = args.get(5).filter(|t| !t.is_empty()).map(|t| json!(t.split(',').map(str::trim).collect::<Vec<_>>()));
            for v in variants {
                let id = Uuid::now_v7();
                sqlx::query("insert into bench_runs (id, user_id, suite, model, mode, repeats, concurrency, label, status, variant, tasks) values ($1, $2, $3, $4, 'solo', $5, 1, $6, 'queued', $7, $8)")
                    .bind(id)
                    .bind(user)
                    .bind(BUILT_IN)
                    .bind(&model)
                    .bind(repeats)
                    .bind(format!("{v} (command line)"))
                    .bind(*v)
                    .bind(&only)
                    .execute(&db)
                    .await?;
                println!("{id} {v} {model}");
            }
            Ok(0)
        }
        Some("bench-report") => {
            let mut running = false;
            for id in &args[1..] {
                let id: Uuid = id.parse()?;
                let Some(b) = sqlx::query("select status, model, variant from bench_runs where id = $1").bind(id).fetch_optional(&db).await? else {
                    println!("{id}: not found");
                    continue;
                };
                let status: String = b.try_get("status")?;
                running |= matches!(status.as_str(), "queued" | "running");
                let r = sqlx::query(sqlx::AssertSqlSafe(format!("select {SUMMARY} from bench_results res where res.bench_id = $1"))).bind(id).fetch_one(&db).await?;
                let sum = summary(&r).map_err(|e| anyhow::anyhow!("{e}"))?;
                println!(
                    "{} {} [{}] {}: passed {}/{} of {}, median {}s, p90 {}s, first token {}ms, tokens {} in ({} cached) + {} out, {} model calls",
                    b.try_get::<String, _>("variant")?,
                    b.try_get::<String, _>("model")?,
                    status,
                    id,
                    sum["passed"],
                    sum["finished"],
                    sum["attempts"],
                    sum["medianMs"].as_i64().unwrap_or(0) / 1000,
                    sum["p90Ms"].as_i64().unwrap_or(0) / 1000,
                    sum["medianFirstTokenMs"].as_i64().unwrap_or(0),
                    sum["promptTokens"],
                    sum["cachedTokens"],
                    sum["completionTokens"],
                    sum["modelCalls"],
                );
                for a in sqlx::query("select task_id, attempt, status, duration_ms, model_calls, tool_calls, prompt_tokens, completion_tokens, coalesce(error, '') error, coalesce(right(check_output, 300), '') out from bench_results where bench_id = $1 order by task_id, attempt").bind(id).fetch_all(&db).await? {
                    let st: String = a.try_get("status")?;
                    println!(
                        "  {:<8} {:<22} #{} {:>5}s calls {:>3} tools {:>3} tokens {:>8}{}",
                        st,
                        a.try_get::<String, _>("task_id")?,
                        a.try_get::<i32, _>("attempt")?,
                        a.try_get::<Option<i64>, _>("duration_ms")?.unwrap_or(0) / 1000,
                        a.try_get::<Option<i32>, _>("model_calls")?.unwrap_or(0),
                        a.try_get::<Option<i32>, _>("tool_calls")?.unwrap_or(0),
                        a.try_get::<Option<i64>, _>("prompt_tokens")?.unwrap_or(0) + a.try_get::<Option<i64>, _>("completion_tokens")?.unwrap_or(0),
                        {
                            let e: String = a.try_get("error")?;
                            let o: String = a.try_get("out")?;
                            if st == "passed" { String::new() } else if !e.is_empty() { format!("  error: {}", e.replace('\n', " ")) } else { format!("  check: {}", o.lines().rev().take(3).collect::<Vec<_>>().join(" | ")) }
                        }
                    );
                }
            }
            Ok(if running { 3 } else { 0 })
        }
        _ => anyhow::bail!("commands: bench-queue, bench-report"),
    }
}

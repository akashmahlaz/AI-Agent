//! The public status page. A checker probes every component every 30
//! seconds and rolls the results up per day; a timing layer records how long
//! API requests take in half-hour histograms; admins open incidents and plan
//! maintenance, and subscribers hear about each change by email.
//!
//! Everything public is served from memory or a short cache, so a busy
//! footer pill costs the database nothing.

use std::{
    sync::{LazyLock, Mutex, RwLock},
    time::{Duration, Instant},
};

use axum::{
    Json, Router,
    extract::{Path, Query, Request, State},
    http::{HeaderMap, HeaderValue, header},
    middleware::Next,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::error::{AppError, AppResult};
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/status/summary", get(summary))
        .route("/status/components", get(components))
        .route("/status/latency", get(latency))
        .route("/status/incidents", get(incidents))
        .route("/status/maintenance", get(maintenance))
        .route("/status/heartbeat", get(heartbeat))
        .route("/admin/status/incidents", post(open_incident))
        .route("/admin/status/incidents/{id}/updates", post(add_update))
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

/// Every component the page lists: key, group, name, what it covers.
pub const COMPONENTS: [(&str, &str, &str, &str); 8] = [
    ("web", "Product", "Web app and API", "Sign-in, tasks, review"),
    ("database", "Product", "Database", "Tasks, threads and settings"),
    ("agents", "Agents", "Agent runtime", "The agent that works your tasks"),
    ("models", "Agents", "Model provider gateway", "Reaching your providers"),
    ("sandbox", "Workspaces", "Workspace sandbox", "Commands with no network"),
    ("storage", "Workspaces", "Uploads and storage", "Files, screenshots and logs"),
    ("github", "Integrations", "GitHub App and webhooks", "Repositories, branches, pull requests"),
    ("email", "Integrations", "Email", "Invites, codes and alerts"),
];

/// What a subscriber's choice on the page covers.
pub fn topic_components(topic: &str) -> &'static [&'static str] {
    match topic {
        "agents" => &["agents", "models", "sandbox", "storage"],
        "github" => &["github"],
        "api" => &["web", "database", "email"],
        _ => &[],
    }
}

/// Levels, best first.
const LEVELS: [&str; 5] = ["ok", "mnt", "deg", "part", "maj"];
fn rank(level: &str) -> usize {
    LEVELS.iter().position(|l| *l == level).unwrap_or(0)
}
fn worst<'a>(a: &'a str, b: &'a str) -> &'a str {
    if rank(b) > rank(a) { b } else { a }
}
fn headline(level: &str) -> &'static str {
    match level {
        "deg" => "Some systems are slow",
        "part" => "Partial outage",
        "maj" => "Major outage",
        "mnt" => "Maintenance in progress",
        _ => "All systems working",
    }
}

// ---------------------------------------------------------------------------
// Request timing
// ---------------------------------------------------------------------------

/// Upper bounds (ms) of the histogram buckets; one more holds the rest.
pub const BOUNDS: [u32; 26] = [1, 2, 3, 5, 7, 10, 15, 20, 30, 40, 50, 70, 100, 130, 170, 220, 300, 400, 500, 700, 1000, 1500, 2000, 3000, 5000, 10000];
const N: usize = BOUNDS.len() + 1;
const SLOT: i64 = 1800;

#[derive(Clone, Copy)]
struct Counts {
    buckets: [u32; N],
    total: u32,
    errors: u32,
}
impl Counts {
    const ZERO: Counts = Counts { buckets: [0; N], total: 0, errors: 0 };
    fn minus(&self, o: &Counts) -> Counts {
        let mut c = Counts::ZERO;
        for i in 0..N {
            c.buckets[i] = self.buckets[i] - o.buckets[i];
        }
        c.total = self.total - o.total;
        c.errors = self.errors - o.errors;
        c
    }
}

struct Timing {
    slot: i64,
    now: Counts,
    flushed: Counts,
    /// Finished slots not written yet.
    pending: Vec<(i64, Counts)>,
    /// The last five minutes: (minute, total, errors, slow over 2 s).
    minutes: [(i64, u32, u32, u32); 5],
}

static TIMING: LazyLock<Mutex<Timing>> =
    LazyLock::new(|| Mutex::new(Timing { slot: 0, now: Counts::ZERO, flushed: Counts::ZERO, pending: Vec::new(), minutes: [(0, 0, 0, 0); 5] }));

fn bucket(ms: u32) -> usize {
    BOUNDS.iter().position(|b| ms <= *b).unwrap_or(BOUNDS.len())
}

/// Counts one request that took `ms`.
pub fn record(ms: u32, error: bool, unix: i64) {
    let slot = unix - unix.rem_euclid(SLOT);
    let Ok(mut t) = TIMING.lock() else { return };
    if t.slot != slot {
        let left = t.now.minus(&t.flushed);
        if left.total > 0 {
            let old = t.slot;
            t.pending.push((old, left));
        }
        t.slot = slot;
        t.now = Counts::ZERO;
        t.flushed = Counts::ZERO;
    }
    t.now.buckets[bucket(ms)] += 1;
    t.now.total += 1;
    t.now.errors += error as u32;
    let minute = unix / 60;
    let i = (minute % 5) as usize;
    if t.minutes[i].0 != minute {
        t.minutes[i] = (minute, 0, 0, 0);
    }
    t.minutes[i].1 += 1;
    t.minutes[i].2 += error as u32;
    t.minutes[i].3 += (ms > 2000) as u32;
}

/// The timing layer on every API route. Streams are left out: they answer
/// at once and then stay open, which says nothing about speed.
pub async fn timing(req: Request, next: Next) -> Response {
    let started = Instant::now();
    let res = next.run(req).await;
    let stream = res.headers().get(header::CONTENT_TYPE).is_some_and(|v| v.as_bytes().starts_with(b"text/event-stream"));
    if !stream && res.status() != axum::http::StatusCode::SWITCHING_PROTOCOLS {
        let ms = started.elapsed().as_millis().min(u32::MAX as u128) as u32;
        record(ms, res.status().is_server_error(), Utc::now().timestamp());
    }
    res
}

/// Requests, errors and slow ones over the last five minutes.
fn recent(unix: i64) -> (u32, u32, u32) {
    let Ok(t) = TIMING.lock() else { return (0, 0, 0) };
    let now = unix / 60;
    t.minutes.iter().filter(|m| now - m.0 < 5).fold((0, 0, 0), |a, m| (a.0 + m.1, a.1 + m.2, a.2 + m.3))
}

/// Writes what was counted since the last write.
async fn flush_timing(db: &PgPool) -> anyhow::Result<()> {
    let batch: Vec<(i64, Counts)> = {
        let Ok(mut t) = TIMING.lock() else { return Ok(()) };
        let mut out = std::mem::take(&mut t.pending);
        let d = t.now.minus(&t.flushed);
        if d.total > 0 {
            out.push((t.slot, d));
            t.flushed = t.now;
        }
        out
    };
    for (slot, c) in batch {
        let counts: Vec<i32> = c.buckets.iter().map(|v| *v as i32).collect();
        sqlx::query(
            "insert into status_latency (slot, counts, total, errors) values (to_timestamp($1), $2, $3, $4)
             on conflict (slot) do update set
               counts = (select array_agg(coalesce(a, 0) + coalesce(b, 0) order by i)
                           from unnest(status_latency.counts, excluded.counts) with ordinality as t(a, b, i)),
               total = status_latency.total + excluded.total,
               errors = status_latency.errors + excluded.errors",
        )
        .bind(slot as f64)
        .bind(&counts)
        .bind(c.total as i32)
        .bind(c.errors as i32)
        .execute(db)
        .await?;
    }
    Ok(())
}

/// The `q` quantile (0..1) of a histogram, in ms, read off linearly
/// within its bucket.
pub fn quantile(buckets: &[i64], q: f64) -> Option<f64> {
    let total: i64 = buckets.iter().sum();
    if total == 0 {
        return None;
    }
    let want = q * total as f64;
    let mut seen = 0f64;
    for (i, n) in buckets.iter().enumerate() {
        let n = *n as f64;
        if n > 0.0 && seen + n >= want {
            let lo = if i == 0 { 0.0 } else { BOUNDS[i - 1] as f64 };
            let hi = if i < BOUNDS.len() { BOUNDS[i] as f64 } else { lo * 2.0 };
            return Some(lo + (hi - lo) * ((want - seen) / n).clamp(0.0, 1.0));
        }
        seen += n;
    }
    None
}

// ---------------------------------------------------------------------------
// The checker
// ---------------------------------------------------------------------------

pub const EVERY: Duration = Duration::from_secs(30);

#[derive(Debug, Clone)]
pub struct Check {
    pub component: &'static str,
    pub level: &'static str,
    pub ms: Option<i32>,
    pub detail: Option<String>,
}

static PROBE_HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .connect_timeout(Duration::from_secs(4))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("lovecode-status/1")
        .build()
        .expect("http client")
});

/// Reachable when anything answers, even an error page; down when nothing does.
async fn reach(url: &str) -> (bool, u128) {
    let t = Instant::now();
    let ok = PROBE_HTTP.head(url).send().await.is_ok();
    (ok, t.elapsed().as_millis())
}

/// Hosts the checker reaches. LOVECODE_STATUS_GITHUB and
/// LOVECODE_STATUS_PROVIDERS (comma-separated) replace them; "off" skips.
fn probe_urls(var: &str, default: &[&str]) -> Option<Vec<String>> {
    match std::env::var(var) {
        Ok(v) if v.trim() == "off" => None,
        Ok(v) if !v.trim().is_empty() => Some(v.split(',').map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()).collect()),
        _ => Some(default.iter().map(|s| s.to_string()).collect()),
    }
}

const PROVIDERS: [&str; 4] = ["https://api.openai.com/v1/models", "https://api.anthropic.com/v1/models", "https://openrouter.ai/api/v1/models", "https://generativelanguage.googleapis.com/"];

/// Probes everything once.
pub async fn check_all(state: &AppState) -> Vec<Check> {
    let unix = Utc::now().timestamp();
    let db = async {
        let t = Instant::now();
        let r = tokio::time::timeout(Duration::from_secs(3), sqlx::query_scalar::<_, i32>("select 1").fetch_one(&state.db)).await;
        let ms = t.elapsed().as_millis() as i32;
        match r {
            Ok(Ok(_)) if ms > 500 => Check { component: "database", level: "deg", ms: Some(ms), detail: Some("slow".into()) },
            Ok(Ok(_)) => Check { component: "database", level: "ok", ms: Some(ms), detail: None },
            Ok(Err(e)) => Check { component: "database", level: "maj", ms: Some(ms), detail: Some(e.to_string()) },
            Err(_) => Check { component: "database", level: "maj", ms: Some(ms), detail: Some("timed out".into()) },
        }
    };
    let github = async {
        match probe_urls("LOVECODE_STATUS_GITHUB", &["https://github.com/"]) {
            None => Check { component: "github", level: "ok", ms: None, detail: Some("not checked".into()) },
            Some(urls) => {
                let (ok, ms) = reach(urls.first().map(String::as_str).unwrap_or("https://github.com/")).await;
                let level = if !ok { "maj" } else if ms > 3000 { "deg" } else { "ok" };
                Check { component: "github", level, ms: Some(ms as i32), detail: (!ok).then(|| "GitHub could not be reached".into()) }
            }
        }
    };
    let models = async {
        match probe_urls("LOVECODE_STATUS_PROVIDERS", &PROVIDERS) {
            None => Check { component: "models", level: "ok", ms: None, detail: Some("not checked".into()) },
            Some(urls) if urls.is_empty() => Check { component: "models", level: "ok", ms: None, detail: None },
            Some(urls) => {
                let res = futures::future::join_all(urls.iter().map(|u| reach(u))).await;
                let down = res.iter().filter(|r| !r.0).count();
                let ms = res.iter().map(|r| r.1).max().unwrap_or(0) as i32;
                Check { component: "models", level: provider_level(down, urls.len()), ms: Some(ms), detail: (down > 0).then(|| format!("{down} of {} providers unreachable", urls.len())) }
            }
        }
    };
    let sandbox = async {
        let t = Instant::now();
        let ok = crate::agent::sandbox::probe().await;
        Check { component: "sandbox", level: if ok { "ok" } else { "maj" }, ms: Some(t.elapsed().as_millis() as i32), detail: (!ok).then(|| "the sandbox can't start, so agents can't run commands".into()) }
    };
    let email = email_check(&state.db);
    let storage = storage_check(state.config.workspace_root.clone());
    let (db, github, models, sandbox, email, storage) = tokio::join!(db, github, models, sandbox, email, storage);
    let (total, errors, slow) = recent(unix);
    let web = Check { component: "web", level: web_level(total, errors, slow), ms: None, detail: (errors > 0).then(|| format!("{errors} of {total} requests failed in 5 minutes")) };
    let draining = crate::agent::runner::DRAINING.load(std::sync::atomic::Ordering::Relaxed);
    let agents = Check {
        component: "agents",
        level: if draining { "mnt" } else if sandbox.level != "ok" { "deg" } else { "ok" },
        ms: None,
        detail: draining.then(|| "restarting for an update".into()),
    };
    vec![web, db, agents, models, sandbox, storage, github, email]
}

pub fn provider_level(down: usize, of: usize) -> &'static str {
    match down {
        0 => "ok",
        d if d >= of => "maj",
        d if d * 2 >= of => "part",
        _ => "deg",
    }
}

pub fn web_level(total: u32, errors: u32, slow: u32) -> &'static str {
    if total < 20 {
        return "ok";
    }
    let e = errors as f64 / total as f64;
    let s = slow as f64 / total as f64;
    if e > 0.25 {
        "part"
    } else if e > 0.05 || s > 0.10 {
        "deg"
    } else {
        "ok"
    }
}

async fn email_check(db: &PgPool) -> Check {
    let r = sqlx::query(
        "select extract(epoch from now() - (select min(created_at) from sent_emails where status in ('queued', 'sending') and next_attempt_at <= now()))::float8 as waiting,
                (select count(*) from sent_emails where status = 'failed' and created_at > now() - interval '1 hour') as failed",
    )
    .fetch_one(db)
    .await;
    match r {
        Ok(r) => {
            let waiting: Option<f64> = r.try_get("waiting").ok().flatten();
            let failed: i64 = r.try_get("failed").unwrap_or(0);
            let level = match (waiting.unwrap_or(0.0), failed) {
                (w, _) if w > 1800.0 => "part",
                (w, f) if w > 300.0 || f >= 5 => "deg",
                _ => "ok",
            };
            Check { component: "email", level, ms: None, detail: (level != "ok").then(|| format!("{failed} failed in the last hour")) }
        }
        Err(e) => Check { component: "email", level: "deg", ms: None, detail: Some(e.to_string()) },
    }
}

/// Uploads and workspaces need a disk that takes writes.
async fn storage_check(root: std::path::PathBuf) -> Check {
    let t = Instant::now();
    let res = tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        for dir in [root, std::path::PathBuf::from(super::uploads::LOCAL_UPLOADS_DIR)] {
            std::fs::create_dir_all(&dir)?;
            let p = dir.join(".status-probe");
            std::fs::write(&p, b"ok")?;
            std::fs::remove_file(&p)?;
        }
        Ok(())
    })
    .await;
    let ms = t.elapsed().as_millis() as i32;
    match res {
        Ok(Ok(())) => Check { component: "storage", level: if ms > 2000 { "deg" } else { "ok" }, ms: Some(ms), detail: None },
        Ok(Err(e)) => Check { component: "storage", level: "maj", ms: Some(ms), detail: Some(e.to_string()) },
        Err(e) => Check { component: "storage", level: "maj", ms: Some(ms), detail: Some(e.to_string()) },
    }
}

/// Open incidents and maintenance now in progress, per component.
async fn overrides(db: &PgPool) -> sqlx::Result<Vec<(String, Vec<String>, bool)>> {
    let rows = sqlx::query(
        "select level, components, kind = 'maintenance' as mnt from status_incidents
          where ends_at is null and starts_at <= now() and (planned_end is null or kind = 'incident' or planned_end > now())",
    )
    .fetch_all(db)
    .await?;
    rows.into_iter().map(|r| Ok((r.try_get("level")?, r.try_get("components")?, r.try_get("mnt")?))).collect()
}

/// Saves one round of checks and refreshes the summary.
pub async fn save(state: &AppState, checks: &[Check]) -> anyhow::Result<()> {
    let db = &state.db;
    let over = overrides(db).await.unwrap_or_default();
    // Under planned maintenance a failing check isn't counted as down.
    let in_mnt = |c: &str| over.iter().any(|(_, comps, mnt)| *mnt && (comps.is_empty() || comps.iter().any(|x| x == c)));
    let mut comps = Vec::new();
    let mut levels = Vec::new();
    let mut down = Vec::new();
    let mut ms = Vec::new();
    let mut detail = Vec::new();
    for c in checks {
        let level = if c.level != "ok" && in_mnt(c.component) { "mnt" } else { c.level };
        comps.push(c.component.to_owned());
        levels.push(level.to_owned());
        down.push(if matches!(level, "ok" | "mnt") { 0f32 } else { EVERY.as_secs_f32() / 60.0 });
        ms.push(c.ms);
        detail.push(c.detail.clone());
    }
    let mut tx = db.begin().await?;
    sqlx::query("insert into status_checks (component, level, latency_ms, detail) select * from unnest($1::text[], $2::text[], $3::int4[], $4::text[])")
        .bind(&comps)
        .bind(&levels)
        .bind(&ms)
        .bind(&detail)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "insert into status_daily (component, day, level, down_minutes, checks)
         select c, (now() at time zone 'utc')::date, l, d, 1 from unnest($1::text[], $2::text[], $3::float4[]) as t(c, l, d)
         on conflict (component, day) do update set
           level = case when array_position(array['ok','mnt','deg','part','maj'], excluded.level) > array_position(array['ok','mnt','deg','part','maj'], status_daily.level)
                        then excluded.level else status_daily.level end,
           down_minutes = status_daily.down_minutes + excluded.down_minutes,
           checks = status_daily.checks + 1",
    )
    .bind(&comps)
    .bind(&levels)
    .bind(&down)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    // The summary every footer reads.
    let mut now_levels: Vec<(&str, &str)> = Vec::new();
    for (key, ..) in COMPONENTS.iter() {
        let mut l = checks.iter().position(|c| c.component == *key).map(|j| levels[j].as_str()).unwrap_or("ok");
        for (level, comps, mnt) in &over {
            if comps.is_empty() || comps.iter().any(|c| c == key) {
                l = worst(l, if *mnt { "mnt" } else { level.as_str() });
            }
        }
        now_levels.push((key, l));
    }
    let overall = now_levels.iter().fold("ok", |a, (_, l)| worst(a, l));
    let running: i64 = sqlx::query_scalar("select count(*) from runs where status = 'running'").fetch_one(db).await.unwrap_or(0);
    let uptime = uptime_90(db).await.ok().flatten();
    let body = json!({
        "state": overall,
        "text": headline(overall),
        "checkedAt": Utc::now().timestamp_millis(),
        "every": EVERY.as_secs(),
        "running": running,
        "uptime": uptime,
        "components": now_levels.iter().map(|(k, l)| json!({ "key": k, "state": l })).collect::<Vec<_>>(),
    });
    if let Ok(mut s) = SUMMARY.write() {
        *s = Some(body.to_string());
    }
    forget_caches();
    Ok(())
}

/// Average uptime over every component's days with data, two decimals.
async fn uptime_90(db: &PgPool) -> sqlx::Result<Option<String>> {
    let r = sqlx::query(
        "select sum(down_minutes)::float8 as down, count(*)::float8 as days
           from status_daily where day > (now() at time zone 'utc')::date - 90",
    )
    .fetch_one(db)
    .await?;
    let down: Option<f64> = r.try_get("down")?;
    let days: f64 = r.try_get::<Option<f64>, _>("days")?.unwrap_or(0.0);
    if days == 0.0 {
        return Ok(None);
    }
    Ok(Some(format!("{:.2}", 100.0 - down.unwrap_or(0.0) / (days * 1440.0) * 100.0)))
}

/// Every 30 seconds: probe, save, write the timings; hourly, drop old checks.
pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(EVERY);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        let mut n: u64 = 0;
        loop {
            tick.tick().await;
            let checks = check_all(&state).await;
            if let Err(err) = save(&state, &checks).await {
                tracing::warn!("status check could not be saved: {err:#}");
            }
            if let Err(err) = flush_timing(&state.db).await {
                tracing::warn!("request timings could not be saved: {err:#}");
            }
            if n % 120 == 0 {
                let r = sqlx::query("delete from status_checks where checked_at < now() - interval '2 days'").execute(&state.db).await;
                let l = sqlx::query("delete from status_latency where slot < now() - interval '8 days'").execute(&state.db).await;
                let d = sqlx::query("delete from status_daily where day < (now() at time zone 'utc')::date - 100").execute(&state.db).await;
                if let Err(err) = r.and(l).and(d) {
                    tracing::warn!("old status checks could not be cleared: {err}");
                }
            }
            n += 1;
        }
    });
}

// ---------------------------------------------------------------------------
// Public reads
// ---------------------------------------------------------------------------

static SUMMARY: RwLock<Option<String>> = RwLock::new(None);

/// Short caches for the other reads: key → (made, body).
static CACHE: LazyLock<dashmap::DashMap<String, (Instant, String)>> = LazyLock::new(dashmap::DashMap::new);
const FRESH: Duration = Duration::from_secs(20);

fn forget_caches() {
    CACHE.clear();
}

fn json_response(body: String, max_age: u32) -> Response {
    let mut res = ([(header::CONTENT_TYPE, HeaderValue::from_static("application/json"))], body).into_response();
    if let Ok(v) = HeaderValue::from_str(&format!("public, max-age={max_age}")) {
        res.headers_mut().insert(header::CACHE_CONTROL, v);
    }
    res
}

async fn cached<F, Fut>(key: &str, max_age: u32, make: F) -> AppResult<Response>
where
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = AppResult<Value>>,
{
    if let Some(hit) = CACHE.get(key).filter(|e| e.0.elapsed() < FRESH) {
        return Ok(json_response(hit.1.clone(), max_age));
    }
    let body = make().await?.to_string();
    CACHE.insert(key.to_owned(), (Instant::now(), body.clone()));
    Ok(json_response(body, max_age))
}

/// GET /status/summary: the overall state, for the footer pill and the
/// page's banner. Before the first check, it says it hasn't checked yet.
pub async fn summary() -> Response {
    let body = SUMMARY.read().ok().and_then(|s| s.clone()).unwrap_or_else(|| {
        json!({ "state": "ok", "text": headline("ok"), "checkedAt": null, "every": EVERY.as_secs(), "running": 0, "uptime": null, "components": [] }).to_string()
    });
    json_response(body, 15)
}

const DAYS: i64 = 90;

/// GET /status/components: each component's state and its last 90 days, as
/// the days that weren't all clear (`events`) and the first day with data.
pub async fn components(State(state): State<AppState>) -> AppResult<Response> {
    cached("components", 30, || async move {
        let today = Utc::now().date_naive();
        let from = today - chrono::Days::new(DAYS as u64 - 1);
        let rows = sqlx::query("select component, day, level, down_minutes::float8 as down from status_daily where day >= $1 order by day")
            .bind(from)
            .fetch_all(&state.db)
            .await?;
        let incs = sqlx::query(
            "select title, level, kind, components, starts_at, coalesce(ends_at, least(now(), coalesce(planned_end, now()))) as until
               from status_incidents where starts_at <= now() and coalesce(ends_at, now()) >= $1",
        )
        .bind(from.and_hms_opt(0, 0, 0).map(|d| d.and_utc()))
        .fetch_all(&state.db)
        .await?;
        let summary: Value = SUMMARY.read().ok().and_then(|s| s.clone()).and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null);
        let mut groups: Vec<(String, Vec<Value>)> = Vec::new();
        for (key, group, name, about) in COMPONENTS {
            let mut events = serde_json::Map::new();
            let mut since: Option<NaiveDate> = None;
            let (mut down, mut days_seen) = (0f64, 0f64);
            for r in rows.iter().filter(|r| r.try_get::<String, _>("component").map(|c| c == key).unwrap_or(false)) {
                let day: NaiveDate = r.try_get("day")?;
                let level: String = r.try_get("level")?;
                let d: f64 = r.try_get("down")?;
                since = since.or(Some(day));
                days_seen += 1.0;
                down += d;
                if level != "ok" {
                    let title = match level.as_str() {
                        "mnt" => "Planned maintenance",
                        "deg" => "Slower than usual",
                        _ => "Checks failed",
                    };
                    events.insert(day.to_string(), json!([level, d.round() as i64, title]));
                }
            }
            for r in &incs {
                let comps: Vec<String> = r.try_get("components")?;
                if !comps.is_empty() && !comps.iter().any(|c| c == key) {
                    continue;
                }
                let title: String = r.try_get("title")?;
                let level: String = r.try_get("level")?;
                let start: DateTime<Utc> = r.try_get("starts_at")?;
                let until: DateTime<Utc> = r.try_get("until")?;
                let mut day = start.date_naive().max(from);
                while day <= until.date_naive().min(today) {
                    let a = start.max(day.and_hms_opt(0, 0, 0).unwrap().and_utc());
                    let b = until.min((day + chrono::Days::new(1)).and_hms_opt(0, 0, 0).unwrap().and_utc());
                    let mins = (b - a).num_minutes().max(1);
                    let prev = events.get(&day.to_string()).cloned();
                    let prev_level = prev.as_ref().and_then(|p| p[0].as_str()).unwrap_or("ok").to_owned();
                    let prev_mins = prev.as_ref().and_then(|p| p[1].as_i64()).unwrap_or(0);
                    events.insert(day.to_string(), json!([worst(&prev_level, &level), mins.max(prev_mins), title]));
                    day = day + chrono::Days::new(1);
                }
            }
            let uptime = (days_seen > 0.0).then(|| format!("{:.2}", 100.0 - down / (days_seen * 1440.0) * 100.0));
            let st = summary["components"].as_array().and_then(|a| a.iter().find(|c| c["key"] == key)).and_then(|c| c["state"].as_str()).unwrap_or("ok");
            let c = json!({ "key": key, "name": name, "about": about, "state": st, "since": since.map(|d| d.to_string()), "uptime": uptime, "events": events });
            match groups.iter_mut().find(|g| g.0 == group) {
                Some(g) => g.1.push(c),
                None => groups.push((group.to_owned(), vec![c])),
            }
        }
        Ok(json!({
            "end": today.to_string(),
            "days": DAYS,
            "groups": groups.into_iter().map(|(t, c)| json!({ "title": t, "components": c })).collect::<Vec<_>>(),
        }))
    })
    .await
}

/// GET /status/latency: median and 95th percentile over 24 hours, and the
/// median of each half hour (48 points, oldest first; null when quiet).
pub async fn latency(State(state): State<AppState>) -> AppResult<Response> {
    cached("latency", 30, || async move {
        let now = Utc::now().timestamp();
        let last = now - now.rem_euclid(SLOT);
        let first = last - 47 * SLOT;
        let rows = sqlx::query("select extract(epoch from slot)::int8 as s, counts from status_latency where slot >= to_timestamp($1) order by slot")
            .bind(first as f64)
            .fetch_all(&state.db)
            .await?;
        let mut all = vec![0i64; N];
        let mut points: Vec<Value> = vec![Value::Null; 48];
        for r in rows {
            let s: i64 = r.try_get("s")?;
            let counts: Vec<i32> = r.try_get("counts")?;
            let c: Vec<i64> = counts.iter().map(|v| *v as i64).collect();
            for (i, v) in c.iter().enumerate().take(N) {
                all[i] += v;
            }
            let i = ((s - first) / SLOT) as usize;
            if i < 48 {
                points[i] = quantile(&c, 0.5).map(|v| json!((v * 10.0).round() / 10.0)).unwrap_or(Value::Null);
            }
        }
        let samples: i64 = all.iter().sum();
        Ok(json!({
            "p50": quantile(&all, 0.5).map(|v| v.round() as i64),
            "p95": quantile(&all, 0.95).map(|v| v.round() as i64),
            "samples": samples,
            "points": points,
        }))
    })
    .await
}

#[derive(Deserialize)]
pub struct DaysQuery {
    days: Option<i64>,
}

fn incident_json(r: &sqlx::postgres::PgRow, updates: Vec<Value>) -> sqlx::Result<Value> {
    Ok(json!({
        "id": r.try_get::<Uuid, _>("id")?,
        "kind": r.try_get::<String, _>("kind")?,
        "title": r.try_get::<String, _>("title")?,
        "level": r.try_get::<String, _>("level")?,
        "components": r.try_get::<Vec<String>, _>("components")?,
        "startsAt": r.try_get::<DateTime<Utc>, _>("starts_at")?,
        "plannedEnd": r.try_get::<Option<DateTime<Utc>>, _>("planned_end")?,
        "endsAt": r.try_get::<Option<DateTime<Utc>>, _>("ends_at")?,
        "impact": r.try_get::<Option<String>, _>("impact")?,
        "updates": updates,
    }))
}

/// Incidents (and past maintenance) with their updates, newest first.
async fn incident_list(db: &PgPool, days: i64, upcoming: bool) -> AppResult<Vec<Value>> {
    let rows = if upcoming {
        sqlx::query(
            "select * from status_incidents where kind = 'maintenance' and ends_at is null and coalesce(planned_end, starts_at + interval '1 day') > now()
              order by starts_at limit 5",
        )
        .fetch_all(db)
        .await?
    } else {
        sqlx::query(
            "select * from status_incidents where starts_at > now() - make_interval(days => $1) and starts_at <= now()
                and (kind = 'incident' or ends_at is not null or planned_end <= now())
              order by starts_at desc limit 200",
        )
        .bind(days as i32)
        .fetch_all(db)
        .await?
    };
    let ids: Vec<Uuid> = rows.iter().filter_map(|r| r.try_get("id").ok()).collect();
    let ups = sqlx::query("select incident_id, label, body, created_at from status_incident_updates where incident_id = any($1) order by created_at desc")
        .bind(&ids)
        .fetch_all(db)
        .await?;
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let id: Uuid = r.try_get("id")?;
        let updates = ups
            .iter()
            .filter(|u| u.try_get::<Uuid, _>("incident_id").map(|x| x == id).unwrap_or(false))
            .map(|u| Ok(json!({ "label": u.try_get::<String, _>("label")?, "text": u.try_get::<String, _>("body")?, "at": u.try_get::<DateTime<Utc>, _>("created_at")? })))
            .collect::<sqlx::Result<Vec<_>>>()?;
        out.push(incident_json(r, updates)?);
    }
    Ok(out)
}

/// GET /status/incidents?days=90
pub async fn incidents(State(state): State<AppState>, Query(q): Query<DaysQuery>) -> AppResult<Response> {
    let days = q.days.unwrap_or(90).clamp(1, 90);
    cached(&format!("incidents:{days}"), 30, || async move {
        Ok(json!({ "days": days, "now": Utc::now(), "incidents": incident_list(&state.db, days, false).await? }))
    })
    .await
}

/// GET /status/maintenance: planned and ongoing maintenance, soonest first.
pub async fn maintenance(State(state): State<AppState>) -> AppResult<Response> {
    cached("maintenance", 30, || async move { Ok(json!({ "maintenance": incident_list(&state.db, 0, true).await? })) }).await
}

/// GET /status/heartbeat: when agent steps finished over the last two
/// minutes (unix ms), for the beating line. Only times; nothing else.
pub async fn heartbeat(State(state): State<AppState>) -> AppResult<Response> {
    if let Some(hit) = CACHE.get("heartbeat").filter(|e| e.0.elapsed() < Duration::from_secs(5)) {
        return Ok(json_response(hit.1.clone(), 5));
    }
    let steps: Vec<i64> = sqlx::query_scalar(
        "select (extract(epoch from e.created_at) * 1000)::int8 from runs r join run_events e on e.run_id = r.id
          where (r.status = 'running' or (r.status in ('completed', 'failed', 'cancelled') and r.updated_at > now() - interval '2 minutes'))
            and e.event_type in ('tool-call-end', 'message-end') and e.created_at > now() - interval '2 minutes'
          order by 1 limit 400",
    )
    .fetch_all(&state.db)
    .await?;
    let body = json!({ "now": Utc::now().timestamp_millis(), "window": 120_000, "steps": steps }).to_string();
    CACHE.insert("heartbeat".into(), (Instant::now(), body.clone()));
    Ok(json_response(body, 5))
}

// ---------------------------------------------------------------------------
// Admin: incidents and maintenance
// ---------------------------------------------------------------------------

/// People who run the status page: LOVECODE_STATUS_ADMINS, a comma-separated
/// list of email addresses.
pub(crate) async fn require_admin(state: &AppState, headers: &HeaderMap) -> AppResult<Uuid> {
    let auth = super::perm::authed(state, headers).await?;
    let (email, admin): (String, bool) = sqlx::query_as("select email, role = 'admin' from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    let admins = std::env::var("LOVECODE_STATUS_ADMINS").unwrap_or_default();
    if admin || admins.split(',').any(|a| a.trim().eq_ignore_ascii_case(&email)) {
        Ok(auth.user_id)
    } else {
        Err(AppError::Forbidden("only the people who run the status page can do this".into()))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewIncident {
    #[serde(default = "incident_kind")]
    kind: String,
    title: String,
    level: String,
    #[serde(default)]
    components: Vec<String>,
    /// The first update's words.
    body: String,
    #[serde(default)]
    label: Option<String>,
    #[serde(default)]
    starts_at: Option<DateTime<Utc>>,
    #[serde(default)]
    planned_end: Option<DateTime<Utc>>,
    #[serde(default)]
    impact: Option<String>,
}
fn incident_kind() -> String {
    "incident".into()
}

const LABELS: [&str; 8] = ["Scheduled", "Investigating", "Identified", "Monitoring", "Resolved", "Started", "Completed", "Update"];

fn check_components(c: &[String]) -> AppResult<()> {
    match c.iter().find(|k| !COMPONENTS.iter().any(|(key, ..)| key == k)) {
        Some(bad) => Err(AppError::BadRequest(format!("unknown component {bad}"))),
        None => Ok(()),
    }
}

/// POST /admin/status/incidents: opens an incident, or plans maintenance.
pub async fn open_incident(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<NewIncident>) -> AppResult<Json<Value>> {
    let by = require_admin(&state, &headers).await?;
    if !matches!(b.kind.as_str(), "incident" | "maintenance") {
        return Err(AppError::BadRequest("kind is incident or maintenance".into()));
    }
    if !matches!(b.level.as_str(), "deg" | "part" | "maj" | "mnt") {
        return Err(AppError::BadRequest("level is deg, part, maj or mnt".into()));
    }
    check_components(&b.components)?;
    let title = b.title.trim();
    if title.len() < 3 || title.len() > 140 || b.body.trim().is_empty() {
        return Err(AppError::BadRequest("a title (3 to 140 characters) and some words are needed".into()));
    }
    let label = b.label.clone().unwrap_or_else(|| if b.kind == "maintenance" { "Scheduled".into() } else { "Investigating".into() });
    if !LABELS.contains(&label.as_str()) {
        return Err(AppError::BadRequest("unknown update label".into()));
    }
    if let (Some(s), Some(e)) = (b.starts_at, b.planned_end) {
        if e <= s {
            return Err(AppError::BadRequest("the maintenance has to end after it starts".into()));
        }
    }
    let id = Uuid::now_v7();
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "insert into status_incidents (id, kind, title, level, components, starts_at, planned_end, impact, created_by)
         values ($1, $2, $3, $4, $5, coalesce($6, now()), $7, $8, $9)",
    )
    .bind(id)
    .bind(&b.kind)
    .bind(title)
    .bind(&b.level)
    .bind(&b.components)
    .bind(b.starts_at)
    .bind(b.planned_end)
    .bind(b.impact.as_deref().map(str::trim).filter(|s| !s.is_empty()))
    .bind(by)
    .execute(&mut *tx)
    .await?;
    sqlx::query("insert into status_incident_updates (id, incident_id, label, body, created_by) values ($1, $2, $3, $4, $5)")
        .bind(Uuid::now_v7())
        .bind(id)
        .bind(&label)
        .bind(b.body.trim())
        .bind(by)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    forget_caches();
    super::subscribe::notify_status(&state, id, &label, b.body.trim());
    Ok(Json(json!({ "id": id })))
}

#[derive(Deserialize)]
pub struct NewUpdate {
    label: String,
    body: String,
    #[serde(default)]
    level: Option<String>,
}

/// POST /admin/status/incidents/{id}/updates: a new update. "Resolved" and
/// "Completed" close it.
pub async fn add_update(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<NewUpdate>) -> AppResult<Json<Value>> {
    let by = require_admin(&state, &headers).await?;
    if !LABELS.contains(&b.label.as_str()) || b.body.trim().is_empty() {
        return Err(AppError::BadRequest("a known label and some words are needed".into()));
    }
    if let Some(l) = &b.level {
        if !matches!(l.as_str(), "deg" | "part" | "maj" | "mnt") {
            return Err(AppError::BadRequest("level is deg, part, maj or mnt".into()));
        }
    }
    let closes = matches!(b.label.as_str(), "Resolved" | "Completed");
    let mut tx = state.db.begin().await?;
    let found = sqlx::query(
        "update status_incidents set updated_at = now(), level = coalesce($2, level),
                ends_at = case when $3 then coalesce(ends_at, now()) else ends_at end,
                starts_at = case when $4 and starts_at > now() then now() else starts_at end
          where id = $1",
    )
    .bind(id)
    .bind(b.level.as_deref())
    .bind(closes)
    .bind(b.label == "Started")
    .execute(&mut *tx)
    .await?;
    if found.rows_affected() == 0 {
        return Err(AppError::NotFound("no such incident".into()));
    }
    sqlx::query("insert into status_incident_updates (id, incident_id, label, body, created_by) values ($1, $2, $3, $4, $5)")
        .bind(Uuid::now_v7())
        .bind(id)
        .bind(&b.label)
        .bind(b.body.trim())
        .bind(by)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    forget_caches();
    super::subscribe::notify_status(&state, id, &b.label, b.body.trim());
    Ok(Json(json!({ "ok": true, "closed": closes })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quantiles_read_inside_buckets() {
        let mut b = vec![0i64; N];
        assert_eq!(quantile(&b, 0.5), None);
        b[bucket(100)] = 100; // all between 70 and 100 ms
        let p50 = quantile(&b, 0.5).unwrap();
        assert!(p50 > 70.0 && p50 <= 100.0, "{p50}");
        b[bucket(900)] = 10;
        let p95 = quantile(&b, 0.95).unwrap();
        assert!(p95 > 700.0 && p95 <= 1000.0, "{p95}");
        assert_eq!(bucket(0), 0);
        assert_eq!(bucket(99_999), BOUNDS.len());
    }

    #[test]
    fn levels_and_headlines() {
        assert_eq!(worst("ok", "deg"), "deg");
        assert_eq!(worst("maj", "mnt"), "maj");
        assert_eq!(worst("ok", "mnt"), "mnt");
        assert_eq!(provider_level(0, 4), "ok");
        assert_eq!(provider_level(1, 4), "deg");
        assert_eq!(provider_level(2, 4), "part");
        assert_eq!(provider_level(4, 4), "maj");
        assert_eq!(web_level(10, 10, 0), "ok"); // too few to judge
        assert_eq!(web_level(100, 3, 0), "ok");
        assert_eq!(web_level(100, 10, 0), "deg");
        assert_eq!(web_level(100, 30, 0), "part");
        assert_eq!(web_level(100, 0, 20), "deg");
        assert_eq!(headline("part"), "Partial outage");
        assert_eq!(topic_components("github"), &["github"]);
    }

    #[test]
    fn timings_roll_over_into_pending() {
        record(12, false, 1_800_000_000);
        record(12, true, 1_800_000_010);
        record(5000, false, 1_800_000_000 + SLOT);
        let t = TIMING.lock().unwrap();
        assert!(t.pending.iter().any(|(s, c)| *s == 1_800_000_000 - 1_800_000_000 % SLOT && c.total >= 2 && c.errors >= 1));
    }
}

//! Company runners (runners.html → /admin/runners), the server's side.
//! A pool is a group of runners in the company's own cloud; a runner joins
//! with a single-use token that lasts 24 hours (only its hash is kept),
//! then reports every 15 seconds with its own secret. Pools can drain
//! (no new tasks) and be removed (tokens stop working, runners are
//! disconnected). Each repository says where its tasks may run; a
//! repository set to "company runners only" waits rather than run on
//! lovecode's cloud.
//!
//! The runner program itself (and its installers) is a separate product
//! that isn't built yet, so no task runs on a company runner today; the
//! data-flow trace below is drawn from real run events on lovecode's cloud.

use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::HeaderMap,
    routing::{get, post, put},
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::Digest;
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Kind, Member, Perm},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

/// A runner that hasn't reported for this long is silent.
pub const SILENT_AFTER: chrono::Duration = chrono::Duration::seconds(45);
pub const HEARTBEAT_SECONDS: u64 = 15;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/runners", get(overview))
        .route("/workspaces/{id}/runners/pools", post(create_pool))
        .route("/workspaces/{id}/runners/pools/{pid}", axum::routing::delete(remove_pool))
        .route("/workspaces/{id}/runners/pools/{pid}/restore", post(restore_pool))
        .route("/workspaces/{id}/runners/pools/{pid}/tokens", post(new_token))
        .route("/workspaces/{id}/runners/pools/{pid}/drain", post(drain))
        .route("/workspaces/{id}/runners/pools/{pid}/resume", post(resume))
        .route("/workspaces/{id}/runners/pools/{pid}/ping", post(ping))
        .route("/workspaces/{id}/runners/placement", put(set_placement))
        .route("/workspaces/{id}/runners/settings", put(set_settings))
        .route("/workspaces/{id}/runners/trace", get(trace))
        .route("/workspaces/{id}/region", get(region))
        .route("/runners/register", post(register))
        .route("/runners/heartbeat", post(heartbeat))
}

async fn admin(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(perm::Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require_admin()?;
    Ok((auth, m))
}

async fn changer(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(perm::Authed, Member)> {
    let (auth, m) = admin(state, headers, ws).await?;
    m.require(Perm::PolicyEdit)?;
    if m.kind != Kind::Team {
        return Err(AppError::BadRequest("Runners belong to team workspaces.".into()));
    }
    Ok((auth, m))
}

fn hash(s: &str) -> String {
    sha2::Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

fn mint(prefix: &str) -> String {
    format!("{prefix}{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

pub fn valid_pool_name(n: &str) -> bool {
    (3..=30).contains(&n.len()) && n.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') && !n.starts_with('-') && !n.ends_with('-')
}

/// The data region this server keeps everything in.
fn current_region() -> Value {
    let id = std::env::var("DATA_REGION").ok().filter(|v| !v.is_empty()).unwrap_or_else(|| "ap-south-1".into());
    let name = match id.as_str() {
        "eu-central-1" => "European Union · Frankfurt",
        "us-east-1" => "United States · Virginia",
        "ap-southeast-2" => "Australia · Sydney",
        _ => "India · Mumbai",
    };
    json!({ "id": id, "name": name })
}

/// GET /workspaces/{id}/region: where the data lives. Moving it is not
/// offered: there is one region today.
pub async fn region(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    Ok(Json(json!({ "current": current_region(), "move": null, "moveAvailable": false })))
}

/// GET /workspaces/{id}/runners: pools with their runners and live stats,
/// placement per repository, the settings and the region.
pub async fn overview(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let pools = sqlx::query(
        "select p.id, p.name, p.cloud, p.region, p.min_runners, p.max_runners, p.standby, p.state, p.created_at, coalesce(nullif(u.display_name, ''), u.email) as added_by
           from runner_pools p left join users u on u.id = p.added_by where p.workspace_id = $1 and p.removed_at is null order by p.created_at",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let ids: Vec<Uuid> = pools.iter().filter_map(|p| p.try_get("id").ok()).collect();
    let runners = sqlx::query(
        "select id, pool_id, name, address, version, cpus, memory_gb, slots, tasks, cpu_pct, mem_pct, state, last_seen_at, created_at
           from runners where pool_id = any($1) and removed_at is null order by name",
    )
    .bind(&ids)
    .fetch_all(&state.db)
    .await?;
    let now = Utc::now();
    let waiting = sqlx::query("select count(*) as n, min(created_at) as oldest from runs where workspace_id = $1 and wait_reason like 'Waiting for a company runner%'")
        .bind(ws)
        .fetch_one(&state.db)
        .await?;
    let queued: i64 = waiting.try_get("n")?;
    let oldest: Option<DateTime<Utc>> = waiting.try_get("oldest")?;
    let mut list = Vec::new();
    for p in &pools {
        let pid: Uuid = p.try_get("id")?;
        let mine: Vec<&sqlx::postgres::PgRow> = runners.iter().filter(|r| r.try_get::<Uuid, _>("pool_id").ok() == Some(pid)).collect();
        let mut slots = 0i64;
        let mut busy = 0i64;
        let mut online = 0i64;
        let mut last: Option<DateTime<Utc>> = None;
        let rs: Vec<Value> = mine
            .iter()
            .map(|r| {
                let seen: DateTime<Utc> = r.try_get("last_seen_at")?;
                last = Some(last.map_or(seen, |l: DateTime<Utc>| l.max(seen)));
                let silent = now - seen > SILENT_AFTER;
                if !silent {
                    online += 1;
                    slots += r.try_get::<i32, _>("slots")? as i64;
                    busy += r.try_get::<i32, _>("tasks")? as i64;
                }
                Ok::<_, AppError>(json!({
                    "id": r.try_get::<Uuid, _>("id")?, "name": r.try_get::<String, _>("name")?, "address": r.try_get::<Option<String>, _>("address")?,
                    "version": r.try_get::<Option<String>, _>("version")?, "cpus": r.try_get::<Option<i32>, _>("cpus")?, "memoryGb": r.try_get::<Option<i32>, _>("memory_gb")?,
                    "slots": r.try_get::<i32, _>("slots")?, "tasks": r.try_get::<i32, _>("tasks")?, "cpu": r.try_get::<Option<i32>, _>("cpu_pct")?, "mem": r.try_get::<Option<i32>, _>("mem_pct")?,
                    "health": if silent { "silent" } else { r.try_get::<&str, _>("state")? }, "lastSeen": seen, "secondsAgo": (now - seen).num_seconds(),
                }))
            })
            .collect::<AppResult<_>>()?;
        let health = if mine.is_empty() || online == 0 {
            if p.try_get::<bool, _>("standby")? && mine.is_empty() { "standby" } else { "silent" }
        } else {
            "healthy"
        };
        list.push(json!({
            "id": pid, "name": p.try_get::<String, _>("name")?, "cloud": p.try_get::<String, _>("cloud")?, "region": p.try_get::<String, _>("region")?,
            "min": p.try_get::<i32, _>("min_runners")?, "max": p.try_get::<i32, _>("max_runners")?, "standby": p.try_get::<bool, _>("standby")?,
            "state": p.try_get::<String, _>("state")?, "addedBy": p.try_get::<Option<String>, _>("added_by")?, "addedOn": p.try_get::<DateTime<Utc>, _>("created_at")?,
            "health": health, "online": online, "slots": slots, "busy": busy, "lastHeartbeat": last, "runners": rs,
        }));
    }
    let placement = sqlx::query(
        "select r.repo, coalesce(p.mode, 'cloud') as mode,
                coalesce((select array_agg(g.name order by g.name) from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = r.workspace_id and lower(gr.repo) = lower(r.repo)), '{}') as groups,
                (select count(*) from runs x join conversations c on c.id = x.conversation_id where x.workspace_id = r.workspace_id and lower(c.repo) = lower(r.repo) and x.wait_reason like 'Waiting for a company runner%') as queued
           from workspace_repos r left join runner_placement p on p.workspace_id = r.workspace_id and lower(p.repo) = lower(r.repo)
          where r.workspace_id = $1 order by r.repo",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let placement: Vec<Value> = placement
        .iter()
        .map(|r| Ok::<_, AppError>(json!({ "repo": r.try_get::<String, _>("repo")?, "mode": r.try_get::<String, _>("mode")?, "groups": r.try_get::<Vec<String>, _>("groups")?, "queued": r.try_get::<i64, _>("queued")? })))
        .collect::<AppResult<_>>()?;
    let show: Option<bool> = sqlx::query_scalar("select show_file_names from runner_settings where workspace_id = $1").bind(ws).fetch_optional(&state.db).await?;
    Ok(Json(json!({
        "pools": list,
        "queued": queued, "oldestWait": oldest,
        "placement": placement,
        "settings": { "showFileNames": show.unwrap_or(false) },
        "region": current_region(),
        "heartbeatSeconds": HEARTBEAT_SECONDS,
        "runnerProgram": { "available": false, "why": "The runner program and its installers are a separate product that isn't built yet." },
    })))
}

#[derive(Deserialize)]
pub struct PoolBody {
    name: String,
    cloud: String,
    region: String,
    #[serde(default)]
    standby: bool,
}

async fn issue_token(state: &AppState, pool: Uuid, by: Uuid) -> AppResult<(String, DateTime<Utc>)> {
    let token = mint("lcrj_");
    let expires = Utc::now() + chrono::Duration::hours(24);
    sqlx::query("insert into runner_tokens (id, pool_id, token_hash, expires_at, created_by) values ($1, $2, $3, $4, $5)")
        .bind(Uuid::now_v7())
        .bind(pool)
        .bind(hash(&token))
        .bind(expires)
        .bind(by)
        .execute(&state.db)
        .await?;
    Ok((token, expires))
}

/// POST /workspaces/{id}/runners/pools: a pool and its join token, shown once.
pub async fn create_pool(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<PoolBody>) -> AppResult<Json<Value>> {
    let (auth, _) = changer(&state, &headers, ws).await?;
    let name = b.name.trim();
    if !valid_pool_name(name) {
        return Err(AppError::BadRequest("Use 3 to 30 lowercase letters, numbers and dashes, not already taken.".into()));
    }
    if !matches!(b.cloud.as_str(), "aws" | "gcp" | "azure" | "own") || b.region.trim().is_empty() {
        return Err(AppError::BadRequest("Pick where the pool runs.".into()));
    }
    let id = Uuid::now_v7();
    let r = sqlx::query("insert into runner_pools (id, workspace_id, name, cloud, region, standby, min_runners, added_by) values ($1, $2, $3, $4, $5, $6, $7, $8)")
        .bind(id)
        .bind(ws)
        .bind(name)
        .bind(&b.cloud)
        .bind(b.region.trim())
        .bind(b.standby)
        .bind(if b.cloud == "own" { 1 } else if b.standby { 0 } else { 1 })
        .bind(auth.user_id)
        .execute(&state.db)
        .await;
    match r {
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => return Err(AppError::Conflict("Use 3 to 30 lowercase letters, numbers and dashes, not already taken.".into())),
        r => {
            r?;
        }
    }
    let (token, expires) = issue_token(&state, id, auth.user_id).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "runner.pool_created").workspace(ws).target("runner_pool", id, Some(name)).after(json!({ "cloud": b.cloud, "region": b.region })).req(&headers)).await?;
    Ok(Json(json!({ "id": id, "token": token, "expiresAt": expires })))
}

/// POST …/pools/{pid}/tokens: a fresh join token for adding runners.
pub async fn new_token(State(state): State<AppState>, headers: HeaderMap, Path((ws, pid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _) = changer(&state, &headers, ws).await?;
    pool_name(&state, ws, pid).await?;
    let (token, expires) = issue_token(&state, pid, auth.user_id).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "runner.token_created").workspace(ws).target("runner_pool", pid, None).req(&headers)).await?;
    Ok(Json(json!({ "token": token, "expiresAt": expires })))
}

async fn pool_name(state: &AppState, ws: Uuid, pid: Uuid) -> AppResult<String> {
    sqlx::query_scalar("select name from runner_pools where id = $1 and workspace_id = $2 and removed_at is null")
        .bind(pid)
        .bind(ws)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such pool".into()))
}

async fn set_state(state: &AppState, headers: &HeaderMap, ws: Uuid, pid: Uuid, to: &str) -> AppResult<Json<Value>> {
    let (auth, _) = changer(state, headers, ws).await?;
    let name = pool_name(state, ws, pid).await?;
    sqlx::query("update runner_pools set state = $2 where id = $1").bind(pid).bind(to).execute(&state.db).await?;
    let busy: Option<i64> = sqlx::query_scalar("select sum(tasks)::int8 from runners where pool_id = $1 and removed_at is null").bind(pid).fetch_one(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, if to == "draining" { "runner.pool_draining" } else { "runner.pool_resumed" }).workspace(ws).target("runner_pool", pid, Some(&name)).req(headers)).await?;
    Ok(Json(json!({ "state": to, "running": busy.unwrap_or(0) })))
}

pub async fn drain(State(state): State<AppState>, headers: HeaderMap, Path((ws, pid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    set_state(&state, &headers, ws, pid, "draining").await
}

pub async fn resume(State(state): State<AppState>, headers: HeaderMap, Path((ws, pid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    set_state(&state, &headers, ws, pid, "active").await
}

/// DELETE …/pools/{pid}: its tokens stop working and its runners are told
/// to disconnect at their next heartbeat. Undo within 10 minutes.
pub async fn remove_pool(State(state): State<AppState>, headers: HeaderMap, Path((ws, pid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _) = changer(&state, &headers, ws).await?;
    let name = pool_name(&state, ws, pid).await?;
    let mut tx = state.db.begin().await?;
    sqlx::query("update runner_pools set removed_at = now() where id = $1").bind(pid).execute(&mut *tx).await?;
    sqlx::query("update runner_tokens set revoked_at = now() where pool_id = $1 and revoked_at is null").bind(pid).execute(&mut *tx).await?;
    sqlx::query("update runners set removed_at = now() where pool_id = $1 and removed_at is null").bind(pid).execute(&mut *tx).await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "runner.pool_removed").workspace(ws).target("runner_pool", pid, Some(&name)).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "undoSeconds": 600 })))
}

/// POST …/pools/{pid}/restore: the undo. Its runners join again with a new token.
pub async fn restore_pool(State(state): State<AppState>, headers: HeaderMap, Path((ws, pid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _) = changer(&state, &headers, ws).await?;
    let n = sqlx::query("update runner_pools set removed_at = null where id = $1 and workspace_id = $2 and removed_at > now() - interval '10 minutes'")
        .bind(pid)
        .bind(ws)
        .execute(&state.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::NotFound("that pool is gone for good".into()));
    }
    audit::write(&state.db, Audit::person(auth.user_id, "runner.pool_restored").workspace(ws).target("runner_pool", pid, None).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// POST …/pools/{pid}/ping: the pool's runners as their last heartbeats
/// left them.
pub async fn ping(State(state): State<AppState>, headers: HeaderMap, Path((ws, pid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let name = pool_name(&state, ws, pid).await?;
    let r = sqlx::query("select count(*) as n, count(*) filter (where last_seen_at > now() - interval '45 seconds') as online, max(last_seen_at) as last from runners where pool_id = $1 and removed_at is null")
        .bind(pid)
        .fetch_one(&state.db)
        .await?;
    let n: i64 = r.try_get("n")?;
    let online: i64 = r.try_get("online")?;
    Ok(Json(json!({ "pool": name, "runners": n, "online": online, "lastHeartbeat": r.try_get::<Option<DateTime<Utc>>, _>("last")?, "allReporting": n > 0 && n == online })))
}

#[derive(Deserialize)]
pub struct PlacementBody {
    repo: String,
    mode: String,
}

/// PUT /workspaces/{id}/runners/placement {repo, mode}
pub async fn set_placement(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<PlacementBody>) -> AppResult<Json<Value>> {
    let (auth, _) = changer(&state, &headers, ws).await?;
    if !matches!(b.mode.as_str(), "only" | "first" | "cloud") {
        return Err(AppError::BadRequest("Pick where its tasks run.".into()));
    }
    let repo = b.repo.trim().to_ascii_lowercase();
    if b.mode != "cloud" {
        let pools: i64 = sqlx::query_scalar("select count(*) from runner_pools where workspace_id = $1 and removed_at is null").bind(ws).fetch_one(&state.db).await?;
        if pools == 0 {
            return Err(AppError::BadRequest("Connect a runner pool first.".into()));
        }
    }
    let before: Option<String> = sqlx::query_scalar("select mode from runner_placement where workspace_id = $1 and repo = $2").bind(ws).bind(&repo).fetch_optional(&state.db).await?;
    sqlx::query("insert into runner_placement (workspace_id, repo, mode, updated_by) values ($1, $2, $3, $4) on conflict (workspace_id, repo) do update set mode = excluded.mode, updated_by = excluded.updated_by, updated_at = now()")
        .bind(ws)
        .bind(&repo)
        .bind(&b.mode)
        .bind(auth.user_id)
        .execute(&state.db)
        .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "runner.placement_changed").workspace(ws).target_named("repo", &repo).before(json!({ "mode": before.unwrap_or_else(|| "cloud".into()) })).after(json!({ "mode": b.mode })).req(&headers)).await?;
    super::run_gate::slot_freed();
    Ok(Json(json!({ "repo": repo, "mode": b.mode })))
}

/// Where a repository's tasks may run, for the run gate: Some(reason) when
/// a task has to wait for a company runner.
pub async fn placement_wait(state: &AppState, ws: Uuid, repo: Option<&str>) -> AppResult<Option<String>> {
    let Some(repo) = repo else { return Ok(None) };
    let mode: Option<String> = sqlx::query_scalar("select mode from runner_placement where workspace_id = $1 and repo = lower($2)").bind(ws).bind(repo).fetch_optional(&state.db).await?;
    // "Company first" runs on lovecode's cloud while no company runner can take it.
    Ok((mode.as_deref() == Some("only")).then(|| format!("Waiting for a company runner: {repo} runs only on company runners, and none can take tasks yet.")))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsBody {
    show_file_names: bool,
}

pub async fn set_settings(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<SettingsBody>) -> AppResult<Json<Value>> {
    let (auth, _) = changer(&state, &headers, ws).await?;
    sqlx::query("insert into runner_settings (workspace_id, show_file_names) values ($1, $2) on conflict (workspace_id) do update set show_file_names = excluded.show_file_names, updated_at = now()")
        .bind(ws)
        .bind(b.show_file_names)
        .execute(&state.db)
        .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "runner.settings_changed").workspace(ws).after(json!({ "showFileNames": b.show_file_names })).req(&headers)).await?;
    Ok(Json(json!({ "showFileNames": b.show_file_names })))
}

// ---------------------------------------------------------------------------
// The runner's own endpoints
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterBody {
    token: String,
    name: String,
    #[serde(default)]
    version: Option<String>,
    #[serde(default)]
    cpus: Option<i32>,
    #[serde(default)]
    memory_gb: Option<i32>,
    #[serde(default)]
    slots: Option<i32>,
    #[serde(default)]
    address: Option<String>,
    /// What the runner's self-test reached: {github, providers, control, sandbox}.
    #[serde(default)]
    self_test: Option<Value>,
}

/// POST /runners/register: a runner joins its pool with a join token, once,
/// and gets its own secret for heartbeats.
pub async fn register(State(state): State<AppState>, Json(b): Json<RegisterBody>) -> AppResult<Json<Value>> {
    let tok = sqlx::query(
        "update runner_tokens t set used_at = now() from runner_pools p
          where t.token_hash = $1 and t.used_at is null and t.revoked_at is null and t.expires_at > now() and p.id = t.pool_id and p.removed_at is null
         returning t.pool_id, p.workspace_id, p.name",
    )
    .bind(hash(b.token.trim()))
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::Unauthorized)?;
    let pool: Uuid = tok.try_get("pool_id")?;
    let ws: Uuid = tok.try_get("workspace_id")?;
    let name: String = b.name.trim().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(40).collect();
    if name.is_empty() {
        return Err(AppError::BadRequest("the runner needs a name".into()));
    }
    let secret = mint("lcrs_");
    let id = Uuid::now_v7();
    sqlx::query("insert into runners (id, pool_id, name, secret_hash, address, version, cpus, memory_gb, slots, self_test) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)")
        .bind(id)
        .bind(pool)
        .bind(&name)
        .bind(hash(&secret))
        .bind(b.address.as_deref())
        .bind(b.version.as_deref())
        .bind(b.cpus)
        .bind(b.memory_gb)
        .bind(b.slots.unwrap_or(2).clamp(1, 64))
        .bind(b.self_test.clone())
        .execute(&state.db)
        .await?;
    audit::write(&state.db, Audit::system("runner.registered").workspace(ws).target("runner", id, Some(&name)).after(json!({ "pool": tok.try_get::<String, _>("name")?, "version": b.version, "address": b.address }))).await?;
    Ok(Json(json!({ "runnerId": id, "secret": secret, "heartbeatSeconds": HEARTBEAT_SECONDS })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeartbeatBody {
    #[serde(default)]
    tasks: Option<i32>,
    #[serde(default)]
    cpu_pct: Option<i32>,
    #[serde(default)]
    mem_pct: Option<i32>,
    #[serde(default)]
    version: Option<String>,
    #[serde(default)]
    updating: bool,
}

/// POST /runners/heartbeat (Authorization: Bearer <runner secret>): every
/// 15 seconds. The answer says whether to stop taking tasks or disconnect.
pub async fn heartbeat(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<HeartbeatBody>) -> AppResult<Json<Value>> {
    let secret = super::token_from_request(&headers).ok_or(AppError::Unauthorized)?;
    let r = sqlx::query(
        "update runners r set last_seen_at = now(), tasks = coalesce($2, r.tasks), cpu_pct = coalesce($3, r.cpu_pct), mem_pct = coalesce($4, r.mem_pct),
                version = coalesce($5, r.version), state = case when $6 then 'updating' else 'healthy' end
           from runner_pools p where r.secret_hash = $1 and p.id = r.pool_id
         returning r.removed_at, p.removed_at as pool_removed, p.state",
    )
    .bind(hash(secret))
    .bind(b.tasks.map(|t| t.max(0)))
    .bind(b.cpu_pct.map(|v| v.clamp(0, 100)))
    .bind(b.mem_pct.map(|v| v.clamp(0, 100)))
    .bind(b.version.as_deref())
    .bind(b.updating)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::Unauthorized)?;
    let removed = r.try_get::<Option<DateTime<Utc>>, _>("removed_at")?.is_some() || r.try_get::<Option<DateTime<Utc>>, _>("pool_removed")?.is_some();
    Ok(Json(json!({ "disconnect": removed, "drain": r.try_get::<String, _>("state")? == "draining", "nextSeconds": HEARTBEAT_SECONDS })))
}

// ---------------------------------------------------------------------------
// What crossed the wall, from a real run
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct TraceQuery {
    #[serde(default)]
    run: Option<Uuid>,
}

/// GET /workspaces/{id}/runners/trace?run=: one real task's data flow from
/// its stored events: the clone, the files read, the status updates sent,
/// the edits and checks, the model requests and the push, with sizes.
pub async fn trace(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(q): Query<TraceQuery>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let run: Option<Uuid> = match q.run {
        Some(r) => Some(r),
        None => sqlx::query_scalar("select r.id from runs r join conversations c on c.id = r.conversation_id where r.workspace_id = $1 and r.parent_run_id is null and c.repo is not null and r.status = 'completed' order by r.completed_at desc limit 1")
            .bind(ws)
            .fetch_optional(&state.db)
            .await?,
    };
    let Some(run) = run else { return Ok(Json(json!({ "run": null, "steps": [] }))) };
    let c = sqlx::query(
        "select c.id, c.title, c.repo, c.work_branch, c.diff_added, c.diff_removed, c.diff_files, c.pr_number, c.pr_url, coalesce(nullif(u.display_name, ''), u.email) as starter
           from runs r join conversations c on c.id = r.conversation_id join users u on u.id = c.user_id where r.id = $1 and r.workspace_id = $2",
    )
    .bind(run)
    .bind(ws)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("no such run".into()))?;
    let task: Uuid = c.try_get("id")?;
    let ev = sqlx::query(
        "select e.event_type, count(*) as n, sum(pg_column_size(e.payload))::int8 as bytes,
                count(*) filter (where e.payload->'data'->>'toolName' in ('read_file', 'list_files', 'search', 'grep')) as reads,
                count(*) filter (where e.payload->'data'->>'toolName' in ('write_file', 'edit_file', 'apply_patch')) as edits,
                count(*) filter (where e.payload->'data'->>'toolName' in ('run_command', 'shell', 'bash')) as commands,
                count(*) filter (where e.payload->'data'->>'toolName' = 'publish_changes') as pushes
           from run_events e join runs r on r.id = e.run_id where r.conversation_id = $1 group by 1",
    )
    .bind(task)
    .fetch_all(&state.db)
    .await?;
    let mut total_events = 0i64;
    let mut status_bytes = 0i64;
    let (mut reads, mut edits, mut commands, mut pushes) = (0i64, 0i64, 0i64, 0i64);
    for r in &ev {
        let n: i64 = r.try_get("n")?;
        total_events += n;
        status_bytes += r.try_get::<Option<i64>, _>("bytes")?.unwrap_or(0);
        if r.try_get::<String, _>("event_type")? == "tool-call-start" {
            reads += r.try_get::<i64, _>("reads")?;
            edits += r.try_get::<i64, _>("edits")?;
            commands += r.try_get::<i64, _>("commands")?;
            pushes += r.try_get::<i64, _>("pushes")?;
        }
    }
    let model = sqlx::query("select count(*) as n, coalesce(sum(prompt_tokens), 0)::int8 as p, coalesce(sum(completion_tokens), 0)::int8 as c, bool_or(key_id is not null and exists (select 1 from company_provider_keys k where k.id = key_id and k.provider = 'endpoint')) as endpoint from provider_requests where run_id in (select id from runs where conversation_id = $1)")
        .bind(task)
        .fetch_one(&state.db)
        .await?;
    let repo: Option<String> = c.try_get("repo")?;
    let added: i32 = c.try_get("diff_added")?;
    let removed: i32 = c.try_get("diff_removed")?;
    let pr: Option<i32> = c.try_get("pr_number")?;
    // Tokens are about four bytes each.
    let model_bytes = (model.try_get::<i64, _>("p")? + model.try_get::<i64, _>("c")?) * 4;
    let to_endpoint = model.try_get::<Option<bool>, _>("endpoint")?.unwrap_or(false);
    let steps = json!([
        { "n": 1, "what": "clone", "text": format!("Clone {} into the task's sandbox", repo.clone().unwrap_or_default()), "from": "github", "to": "sandbox", "side": "inside" },
        { "n": 2, "what": "read", "text": format!("The agents read the code: {reads} file reads and searches"), "from": "sandbox", "to": "sandbox", "side": "inside" },
        { "n": 3, "what": "status", "text": format!("{total_events} status updates to lovecode: step names, timings, line counts"), "from": "sandbox", "to": "lovecode", "bytes": status_bytes, "side": "left" },
        { "n": 4, "what": "work", "text": format!("{edits} edits and {commands} commands run in the sandbox"), "from": "sandbox", "to": "sandbox", "side": "inside" },
        { "n": 5, "what": "model", "text": format!("{} model requests", model.try_get::<i64, _>("n")?), "from": "sandbox", "to": if to_endpoint { "endpoint" } else { "provider" }, "bytes": model_bytes, "side": if to_endpoint { "inside" } else { "left" } },
        { "n": 6, "what": "diff", "text": format!("The change: +{added} −{removed} in {} files", c.try_get::<i32, _>("diff_files")?), "from": "sandbox", "to": "lovecode", "side": "left" },
        { "n": 7, "what": "push", "text": match pr { Some(n) => format!("Branch {} pushed, pull request #{n} opened", c.try_get::<Option<String>, _>("work_branch")?.unwrap_or_default()), None => format!("{pushes} pushes to GitHub") }, "from": "sandbox", "to": "github", "side": "inside" },
    ]);
    Ok(Json(json!({
        "run": run, "task": task, "title": c.try_get::<String, _>("title")?, "repo": repo, "startedBy": c.try_get::<String, _>("starter")?,
        "where": "lovecode cloud", "region": current_region(), "steps": steps, "prUrl": c.try_get::<Option<String>, _>("pr_url")?,
    })))
}

pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(3600));
        loop {
            tick.tick().await;
            // Join tokens past their day are no use; keep the table small.
            if let Err(e) = sqlx::query("delete from runner_tokens where expires_at < now() - interval '7 days'").execute(&state.db).await {
                tracing::warn!("tidying runner tokens failed: {e}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pool_names() {
        assert!(valid_pool_name("mumbai-prod"));
        assert!(!valid_pool_name("Mumbai"));
        assert!(!valid_pool_name("ab"));
        assert!(!valid_pool_name("-x-"));
    }
}

//! Automations (automations.html): tasks that start on their own when
//! something happens in the team's tools, each stopping at a pull request a
//! person approves.
//!
//!   GET    /automations                   the list, its runs and the week's numbers
//!   POST   /automations                   new (a `hook` trigger gets its secret once)
//!   PUT    /automations/{id}              save the builder's sentence and limits
//!   PATCH  /automations/{id}              {enabled}
//!   DELETE /automations/{id}
//!   POST   /automations/{id}/duplicate    a paused copy
//!   POST   /automations/{id}/run          start it now (schedules)
//!   POST   /automations/dry-run           a real event from the last 7 days, and what the week would have cost
//!
//! Events arrive from the GitHub App's webhook (issues labelled, "@lovecode
//! fix this" on a pull request, CI failing), from Slack, Linear and Jira
//! (their own signed webhooks), from a generic signed webhook
//! (`POST /webhooks/automations/{id}`) and from the scheduler. Each run goes
//! through the same starter: paused automations skip, the daily limit and
//! duplicate guard skip with a reason, the hours cap stops a run, and the
//! approver hears when it is ready.

use std::time::Duration;

use axum::{
    Json, Router,
    body::Bytes,
    extract::{Path, State},
    http::HeaderMap,
    routing::{get, patch, post},
};
use chrono::{DateTime, Datelike, Duration as CDuration, NaiveTime, Utc, Weekday};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Kind, Member, Perm},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/automations", get(list).post(create))
        .route("/automations/dry-run", post(dry_run))
        .route("/automations/{id}", patch(toggle).put(save).delete(remove))
        .route("/automations/{id}/duplicate", post(duplicate))
        .route("/automations/{id}/run", post(run_now))
        .route("/webhooks/automations/{id}", post(generic_hook))
        .route("/webhooks/slack", post(slack_hook))
        .route("/webhooks/linear", post(linear_hook))
        .route("/webhooks/jira", post(jira_hook))
}

const TRIGS: [&str; 8] = ["label", "comment", "ci", "slack", "linear", "jira", "cron", "hook"];
const AGENT_SETS: [&str; 5] = ["PCTR", "PCT", "CTR", "CT", "P"];
/// The handle a pull request comment mentions.
fn mention() -> String {
    std::env::var("OPERON_MENTION").ok().filter(|m| !m.is_empty()).unwrap_or_else(|| "@lovecode".into()).to_ascii_lowercase()
}

async fn me(state: &AppState, headers: &HeaderMap) -> AppResult<(perm::Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::current(state, &auth).await?;
    Ok((auth, m))
}

/// Who may change automations: whoever can start tasks and edit a
/// repository's setup (admins and owners, or a custom role with both).
fn can_edit(m: &Member) -> bool {
    m.is_admin() || (m.can(Perm::TaskStart) && m.can(Perm::RepoEnv)) || m.kind == Kind::Personal
}

// ── schedules ──────────────────────────────────────────────────────────

/// Fixed-offset time zones the schedule offers (no daylight saving, so the
/// next run is exact without a time zone database).
/// Offsets the database told us for any IANA zone (daylight saving
/// included), with when they were read.
static ZONES: std::sync::LazyLock<dashmap::DashMap<String, (i32, std::time::Instant)>> = std::sync::LazyLock::new(dashmap::DashMap::new);

/// Reads a zone's offset now from Postgres (which knows every IANA zone)
/// into the cache, at most every ten minutes. Unknown names are left out.
pub(crate) async fn learn_zone(db: &sqlx::PgPool, tz: &str) {
    if tz.len() > 64 || ZONES.get(tz).is_some_and(|z| z.1.elapsed() < std::time::Duration::from_secs(600)) {
        return;
    }
    let known: bool = sqlx::query_scalar("select exists(select 1 from pg_timezone_names where name = $1)").bind(tz).fetch_one(db).await.unwrap_or(false);
    if !known {
        return;
    }
    let off: Option<f64> = sqlx::query_scalar("select (extract(epoch from (now() at time zone $1)) - extract(epoch from (now() at time zone 'UTC'))) / 60.0").bind(tz).fetch_one(db).await.ok();
    if let Some(m) = off {
        ZONES.insert(tz.to_owned(), (m.round() as i32, std::time::Instant::now()));
    }
}

pub(crate) fn tz_offset(tz: &str) -> Option<i32> {
    if let Some(z) = ZONES.get(tz) {
        return Some(z.0);
    }
    Some(match tz {
        "Asia/Kolkata" => 330,
        "UTC" | "Etc/UTC" => 0,
        "Asia/Dubai" => 240,
        "Asia/Karachi" => 300,
        "Asia/Dhaka" => 360,
        "Asia/Singapore" | "Asia/Shanghai" | "Asia/Hong_Kong" => 480,
        "Asia/Tokyo" => 540,
        _ => return None,
    })
}

/// "Monday at 07:00", "day at 09:30", "weekday at 08:00": the days and time.
pub fn parse_schedule(p: &str) -> Option<(Vec<Weekday>, NaiveTime)> {
    let p = p.trim().to_ascii_lowercase();
    let (days, time) = p.split_once(" at ")?;
    let time = NaiveTime::parse_from_str(time.trim(), "%H:%M").ok()?;
    let all = [Weekday::Mon, Weekday::Tue, Weekday::Wed, Weekday::Thu, Weekday::Fri, Weekday::Sat, Weekday::Sun];
    let days = match days.trim() {
        "day" | "every day" => all.to_vec(),
        "weekday" => all[..5].to_vec(),
        d => {
            let w: Weekday = d.trim_end_matches('s').parse().ok()?;
            vec![w]
        }
    };
    Some((days, time))
}

/// The next time after `after` (UTC) the schedule fires.
pub fn next_run(p: &str, tz: &str, after: DateTime<Utc>) -> Option<DateTime<Utc>> {
    let (days, time) = parse_schedule(p)?;
    let off = CDuration::minutes(tz_offset(tz)? as i64);
    let local = after + off;
    for i in 0..8 {
        let day = local.date_naive() + CDuration::days(i);
        if !days.contains(&day.weekday()) {
            continue;
        }
        let at = day.and_time(time).and_utc() - off;
        if at > after {
            return Some(at);
        }
    }
    None
}

// ── the list ───────────────────────────────────────────────────────────

fn auto_json(r: &sqlx::postgres::PgRow) -> Value {
    json!({
        "id": r.get::<Uuid, _>("id"), "trig": r.get::<String, _>("trig"), "p": r.get::<String, _>("param"),
        "repo": r.get::<String, _>("repo"), "br": r.get::<String, _>("branch"), "ag": r.get::<String, _>("agents"),
        "appr": r.get::<String, _>("approver"), "on": r.get::<bool, _>("enabled"), "attn": r.get::<Option<String>, _>("attention"),
        "max": r.get::<i32, _>("max_per_day"), "hrs": r.get::<i32, _>("max_hours"), "dup": r.get::<bool, _>("skip_duplicates"),
        "instr": r.get::<String, _>("instructions"), "by": r.get::<String, _>("by"), "at": r.get::<DateTime<Utc>, _>("created_at"),
        "pausedAt": r.get::<Option<DateTime<Utc>>, _>("paused_at"), "nextRunAt": r.get::<Option<DateTime<Utc>>, _>("next_run_at"),
        "tz": r.get::<String, _>("time_zone"),
    })
}

/// GET /automations — every automation with its last 12 runs, its four most
/// recent in detail, its runs this week; the week's numbers; who can approve.
pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let (_, m) = me(&state, &headers).await?;
    m.require(Perm::TaskRead)?;
    let db = &state.db;
    let autos = sqlx::query(
        "select a.*, coalesce(u.display_name, u.email, '') as by from automations a left join users u on u.id = a.created_by
          where a.workspace_id = $1 order by a.created_at desc",
    )
    .bind(m.workspace_id)
    .fetch_all(db)
    .await?;
    let runs = sqlx::query(
        "select * from (select r.automation_id, r.title, r.actor, r.result, r.skip_reason, r.conversation_id, r.started_at,
                               row_number() over (partition by r.automation_id order by r.started_at desc) as n
                          from automation_runs r join automations a on a.id = r.automation_id where a.workspace_id = $1) x
          where n <= 12 order by automation_id, started_at",
    )
    .bind(m.workspace_id)
    .fetch_all(db)
    .await?;
    let week = sqlx::query(
        "select r.automation_id, count(*) filter (where r.result <> 'skip') as runs, count(*) filter (where r.result = 'skip') as skipped,
                count(*) filter (where r.result = 'ok') as prs, count(distinct r.actor) filter (where r.result = 'ok') as people
           from automation_runs r join automations a on a.id = r.automation_id
          where a.workspace_id = $1 and r.started_at > now() - interval '7 days' group by r.automation_id",
    )
    .bind(m.workspace_id)
    .fetch_all(db)
    .await?;
    let approvers = sqlx::query(
        "select u.id, coalesce(u.display_name, u.email) as name, m.role,
                (select g.name from group_members gm join groups g on g.id = gm.group_id where gm.user_id = u.id and g.workspace_id = $1 order by g.name limit 1) as grp
           from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and m.status = 'active' and m.role in ('owner', 'admin', 'member') order by name limit 200",
    )
    .bind(m.workspace_id)
    .fetch_all(db)
    .await?;
    let mut out = Vec::with_capacity(autos.len());
    let (mut total_runs, mut total_skip, mut total_prs, mut people) = (0i64, 0i64, 0i64, 0i64);
    for a in &autos {
        let id: Uuid = a.get("id");
        let mine: Vec<&sqlx::postgres::PgRow> = runs.iter().filter(|r| r.get::<Uuid, _>("automation_id") == id).collect();
        let w = week.iter().find(|r| r.get::<Uuid, _>("automation_id") == id);
        let n = |k: &str| w.map(|r| r.get::<i64, _>(k)).unwrap_or(0);
        total_runs += n("runs");
        total_skip += n("skipped");
        total_prs += n("prs");
        people += n("people");
        let mut v = auto_json(a);
        v["runs"] = json!(mine.iter().map(|r| r.get::<String, _>("result")).collect::<Vec<_>>());
        v["week"] = json!(n("runs"));
        v["recent"] = json!(mine.iter().rev().take(4).map(|r| json!({
            "at": r.get::<DateTime<Utc>, _>("started_at"), "title": r.get::<String, _>("title"), "actor": r.get::<String, _>("actor"),
            "result": r.get::<String, _>("result"), "why": r.get::<Option<String>, _>("skip_reason"), "task": r.get::<Option<Uuid>, _>("conversation_id"),
        })).collect::<Vec<_>>());
        out.push(v);
    }
    // The workspace's hours this month against its pool, as billing counts them.
    let pool = super::billing::seats(db, m.workspace_id).await? * super::billing::HOURS_PER_SEAT;
    let used: f64 = sqlx::query_scalar(
        "select coalesce(sum(extract(epoch from coalesce(completed_at, now()) - started_at - make_interval(secs => paused_ms / 1000.0)) * hours_factor) / 3600.0, 0)::float8
           from runs where workspace_id = $1 and started_at >= date_trunc('month', now())",
    )
    .bind(m.workspace_id)
    .fetch_one(db)
    .await?;
    Ok(Json(json!({
        "automations": out,
        "stats": { "runs": total_runs, "skipped": total_skip, "prs": total_prs, "people": people, "hours": (used * 10.0).round() / 10.0, "pool": pool },
        "approvers": approvers.iter().map(|r| json!({ "id": r.get::<Uuid, _>("id"), "name": r.get::<String, _>("name"), "role": r.get::<String, _>("role"), "group": r.get::<Option<String>, _>("grp") })).collect::<Vec<_>>(),
        "canEdit": can_edit(&m),
        "mention": mention(),
    })))
}

// ── saving ─────────────────────────────────────────────────────────────

#[derive(Deserialize, Clone)]
pub struct AutoBody {
    pub trig: String,
    #[serde(default)]
    pub p: String,
    pub repo: String,
    #[serde(default = "main_branch")]
    pub br: String,
    #[serde(default = "team")]
    pub ag: String,
    #[serde(default = "trig_appr")]
    pub appr: String,
    pub instr: String,
    #[serde(default = "ten")]
    pub max: i32,
    #[serde(default = "two")]
    pub hrs: i32,
    #[serde(default = "yes")]
    pub dup: bool,
    #[serde(default)]
    pub on: Option<bool>,
    #[serde(default)]
    pub tz: Option<String>,
}
fn main_branch() -> String {
    "main".into()
}
fn team() -> String {
    "PCTR".into()
}
fn trig_appr() -> String {
    "trig".into()
}
fn ten() -> i32 {
    10
}
fn two() -> i32 {
    2
}
fn yes() -> bool {
    true
}

/// The builder's checks, repeated here, and the repository as stored.
async fn check(state: &AppState, m: &Member, b: &AutoBody) -> AppResult<(String, String, Option<DateTime<Utc>>)> {
    if !TRIGS.contains(&b.trig.as_str()) {
        return Err(AppError::BadRequest("Pick what starts it.".into()));
    }
    if !AGENT_SETS.contains(&b.ag.as_str()) {
        return Err(AppError::BadRequest("Pick which agents work it.".into()));
    }
    let needs_param = matches!(b.trig.as_str(), "label" | "ci" | "slack" | "linear" | "jira" | "cron");
    if needs_param && b.p.trim().is_empty() {
        return Err(AppError::BadRequest("This can't be empty.".into()));
    }
    if b.instr.trim().is_empty() {
        return Err(AppError::BadRequest("Tell the agents what to do. One or two sentences is enough.".into()));
    }
    if b.instr.len() > 8000 || b.p.len() > 200 {
        return Err(AppError::BadRequest("That's too long.".into()));
    }
    if !(1..=50).contains(&b.max) || !(1..=8).contains(&b.hrs) {
        return Err(AppError::BadRequest("Use 1 to 50 runs a day and 1 to 8 hours a run.".into()));
    }
    let tz = b.tz.clone().unwrap_or_else(|| "Asia/Kolkata".into());
    learn_zone(&state.db, &tz).await;
    let next = if b.trig == "cron" {
        if tz_offset(&tz).is_none() {
            return Err(AppError::BadRequest("That isn't a time zone we know.".into()));
        }
        Some(next_run(&b.p, &tz, Utc::now()).ok_or_else(|| AppError::BadRequest("Write it like “Monday at 07:00”, “day at 09:30” or “weekday at 08:00”.".into()))?)
    } else {
        None
    };
    // Any repository, or one the workspace has.
    let repo = if b.repo.trim() == "*" || b.repo.trim().eq_ignore_ascii_case("any repository") {
        if matches!(b.trig.as_str(), "cron" | "slack" | "linear" | "jira" | "hook") {
            return Err(AppError::BadRequest("Pick the repository this one works in.".into()));
        }
        "*".to_owned()
    } else {
        let r = b.repo.trim().to_ascii_lowercase();
        let known: Option<String> = sqlx::query_scalar(
            "select repo from (select lower(repo) as repo from workspace_repos where workspace_id = $1
               union select lower(gr.repo) from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = $1
               union select repo from environments where workspace_id = $1
               union select lower(repo) from conversations where workspace_id = $1 and repo is not null) x
              where repo = $2 or split_part(repo, '/', 2) = $2 limit 1",
        )
        .bind(m.workspace_id)
        .bind(&r)
        .fetch_optional(&state.db)
        .await?;
        match known {
            Some(k) => k,
            None if r.contains('/') && m.kind == Kind::Personal && super::agent::valid_repo(&r) => r,
            None => return Err(AppError::BadRequest(format!("{r} isn't a repository in this workspace."))),
        }
    };
    let appr = b.appr.trim();
    if !matches!(appr, "trig" | "oncall" | "lead") {
        let id: Uuid = appr.parse().map_err(|_| AppError::BadRequest("Pick who approves it.".into()))?;
        let ok: bool = sqlx::query_scalar("select exists(select 1 from workspace_members where workspace_id = $1 and user_id = $2 and status = 'active' and role <> 'viewer')")
            .bind(m.workspace_id)
            .bind(id)
            .fetch_one(&state.db)
            .await?;
        if !ok {
            return Err(AppError::BadRequest("The approver has to be a member who can open pull requests.".into()));
        }
    }
    Ok((repo, tz, next))
}

fn random_secret() -> String {
    let mut b = [0u8; 24];
    let _ = aws_lc_rs::rand::fill(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// POST /automations
pub async fn create(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<AutoBody>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    if !can_edit(&m) {
        return Err(AppError::Forbidden("Only people who can start tasks and edit setup can make automations.".into()));
    }
    let (repo, tz, next) = check(&state, &m, &b).await?;
    let id = Uuid::now_v7();
    let secret = (b.trig == "hook").then(random_secret);
    let sealed = secret.as_deref().map(crate::tools::crypto::encrypt_token).transpose().map_err(|e| AppError::Internal(e.to_string()))?;
    let on = b.on.unwrap_or(true);
    sqlx::query(
        "insert into automations (id, workspace_id, trig, param, repo, branch, agents, approver, instructions, max_per_day, max_hours, skip_duplicates, enabled, paused_at, next_run_at, time_zone, hook_secret_ciphertext, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, case when $13 then null else now() end, $14, $15, $16, $17)",
    )
    .bind(id)
    .bind(m.workspace_id)
    .bind(&b.trig)
    .bind(b.p.trim())
    .bind(&repo)
    .bind(b.br.trim())
    .bind(&b.ag)
    .bind(b.appr.trim())
    .bind(b.instr.trim())
    .bind(b.max)
    .bind(b.hrs)
    .bind(b.dup)
    .bind(on)
    .bind(next)
    .bind(&tz)
    .bind(sealed)
    .bind(auth.user_id)
    .execute(&state.db)
    .await?;
    audit::write_logged(&state.db, Audit::person(auth.user_id, "automation.created").workspace(m.workspace_id).target("automation", id, Some(&b.trig)).repo(Some(&repo)).after(json!({ "trig": b.trig, "param": b.p, "on": on })).req(&headers)).await;
    Ok(Json(json!({ "id": id, "secret": secret, "hookUrl": (b.trig == "hook").then(|| format!("/webhooks/automations/{id}")) })))
}

async fn owned(state: &AppState, m: &Member, id: Uuid) -> AppResult<sqlx::postgres::PgRow> {
    sqlx::query("select a.*, coalesce(u.display_name, u.email, '') as by from automations a left join users u on u.id = a.created_by where a.id = $1 and a.workspace_id = $2")
        .bind(id)
        .bind(m.workspace_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such automation".into()))
}

/// PUT /automations/{id}
pub async fn save(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<AutoBody>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    if !can_edit(&m) {
        return Err(AppError::Forbidden("Only people who can start tasks and edit setup can change automations.".into()));
    }
    let before = owned(&state, &m, id).await?;
    let (repo, tz, next) = check(&state, &m, &b).await?;
    sqlx::query(
        "update automations set trig = $2, param = $3, repo = $4, branch = $5, agents = $6, approver = $7, instructions = $8,
                max_per_day = $9, max_hours = $10, skip_duplicates = $11, next_run_at = $12, time_zone = $13, updated_at = now()
          where id = $1",
    )
    .bind(id)
    .bind(&b.trig)
    .bind(b.p.trim())
    .bind(&repo)
    .bind(b.br.trim())
    .bind(&b.ag)
    .bind(b.appr.trim())
    .bind(b.instr.trim())
    .bind(b.max)
    .bind(b.hrs)
    .bind(b.dup)
    .bind(next)
    .bind(&tz)
    .execute(&state.db)
    .await?;
    audit::write_logged(&state.db, Audit::person(auth.user_id, "automation.updated").workspace(m.workspace_id).target("automation", id, Some(&b.trig)).repo(Some(&repo)).before(auto_json(&before)).after(json!({ "trig": b.trig, "param": b.p, "repo": repo })).req(&headers)).await;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct ToggleBody {
    pub enabled: bool,
}

/// PATCH /automations/{id} — on or paused (events while paused are skipped, not queued).
pub async fn toggle(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<ToggleBody>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    if !can_edit(&m) {
        return Err(AppError::Forbidden("Only people who can start tasks and edit setup can change automations.".into()));
    }
    let a = owned(&state, &m, id).await?;
    learn_zone(&state.db, &a.get::<String, _>("time_zone")).await;
    let next = if b.enabled && a.get::<String, _>("trig") == "cron" { next_run(&a.get::<String, _>("param"), &a.get::<String, _>("time_zone"), Utc::now()) } else { None };
    sqlx::query("update automations set enabled = $2, paused_at = case when $2 then null else now() end, next_run_at = coalesce($3, next_run_at), updated_at = now() where id = $1")
        .bind(id)
        .bind(b.enabled)
        .bind(next)
        .execute(&state.db)
        .await?;
    audit::write_logged(&state.db, Audit::person(auth.user_id, if b.enabled { "automation.turned_on" } else { "automation.paused" }).workspace(m.workspace_id).target("automation", id, None).req(&headers)).await;
    Ok(Json(json!({ "ok": true })))
}

/// DELETE /automations/{id} — it stops listening at once; tasks it started keep running.
pub async fn remove(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    if !can_edit(&m) {
        return Err(AppError::Forbidden("Only people who can start tasks and edit setup can delete automations.".into()));
    }
    let a = owned(&state, &m, id).await?;
    sqlx::query("delete from automations where id = $1").bind(id).execute(&state.db).await?;
    audit::write_logged(&state.db, Audit::person(auth.user_id, "automation.deleted").workspace(m.workspace_id).target("automation", id, None).before(auto_json(&a)).req(&headers)).await;
    Ok(Json(json!({ "ok": true })))
}

/// POST /automations/{id}/duplicate — a paused copy.
pub async fn duplicate(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    if !can_edit(&m) {
        return Err(AppError::Forbidden("Only people who can start tasks and edit setup can make automations.".into()));
    }
    owned(&state, &m, id).await?;
    let copy = Uuid::now_v7();
    sqlx::query(
        "insert into automations (id, workspace_id, trig, param, repo, branch, agents, approver, instructions, max_per_day, max_hours, skip_duplicates, enabled, paused_at, time_zone, created_by)
         select $2, workspace_id, trig, param, repo, branch, agents, approver, instructions, max_per_day, max_hours, skip_duplicates, false, now(), time_zone, $3
           from automations where id = $1 and trig <> 'hook'",
    )
    .bind(id)
    .bind(copy)
    .bind(auth.user_id)
    .execute(&state.db)
    .await?;
    audit::write_logged(&state.db, Audit::person(auth.user_id, "automation.created").workspace(m.workspace_id).target("automation", copy, None).after(json!({ "copyOf": id })).req(&headers)).await;
    Ok(Json(json!({ "id": copy })))
}

/// POST /automations/{id}/run — starts it now with its own instructions.
pub async fn run_now(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::TaskStart)?;
    let a = owned(&state, &m, id).await?;
    let who = sqlx::query_scalar::<_, String>("select coalesce(display_name, email) from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    let ev = Event { source: "manual", kind: "run", repo: None, account: None, key: format!("manual:{}", Uuid::now_v7()), title: a.get::<String, _>("instructions").chars().take(80).collect(), actor: format!("Started by {who}"), detail: String::new(), branch: None };
    let out = fire(&state, &a, &ev, true).await?;
    Ok(Json(out))
}

// ── events and the starter ─────────────────────────────────────────────

/// One event from a tool, in the shape the starter needs.
#[derive(Debug, Clone)]
pub struct Event {
    pub source: &'static str,
    pub kind: &'static str,
    pub repo: Option<String>,
    pub account: Option<String>,
    pub key: String,
    pub title: String,
    pub actor: String,
    pub detail: String,
    /// A pull request comment's branch.
    pub branch: Option<String>,
}

async fn store_event(db: &PgPool, ev: &Event, param_hint: &str) {
    let _ = sqlx::query(
        "insert into automation_events (id, source, kind, repo, account, item_key, title, actor, detail) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(Uuid::now_v7())
    .bind(ev.source)
    .bind(ev.kind)
    .bind(ev.repo.as_deref().map(str::to_ascii_lowercase))
    .bind(&ev.account)
    .bind(&ev.key)
    .bind(&ev.title)
    .bind(&ev.actor)
    .bind(json!({ "param": param_hint, "branch": ev.branch, "text": ev.detail.chars().take(2000).collect::<String>() }))
    .execute(db)
    .await;
}

/// Starts (or skips, with its reason) one run of an automation for an event.
pub async fn fire(state: &AppState, a: &sqlx::postgres::PgRow, ev: &Event, manual: bool) -> AppResult<Value> {
    let id: Uuid = a.get("id");
    if !manual && !a.get::<bool, _>("enabled") {
        return Ok(json!({ "skipped": "paused" }));
    }
    let skip = |why: &'static str| async move {
        sqlx::query("insert into automation_runs (id, automation_id, item_key, title, actor, result, skip_reason, finished_at) values ($1, $2, $3, $4, $5, 'skip', $6, now())")
            .bind(Uuid::now_v7())
            .bind(id)
            .bind(&ev.key)
            .bind(&ev.title)
            .bind(&ev.actor)
            .bind(why)
            .execute(&state.db)
            .await
            .map(|_| json!({ "skipped": why }))
    };
    let today: i64 = sqlx::query_scalar("select count(*) from automation_runs where automation_id = $1 and result <> 'skip' and started_at > now() - interval '24 hours'")
        .bind(id)
        .fetch_one(&state.db)
        .await?;
    if today >= a.get::<i32, _>("max_per_day") as i64 {
        return Ok(skip("daily limit").await?);
    }
    if a.get::<bool, _>("skip_duplicates") {
        let open: bool = sqlx::query_scalar(
            "select exists(select 1 from automation_runs r join conversations c on c.id = r.conversation_id
                            where r.automation_id = $1 and r.item_key = $2 and c.task_state in ('running', 'needs_you', 'ready_for_review', 'pr_open'))",
        )
        .bind(id)
        .bind(&ev.key)
        .fetch_one(&state.db)
        .await?;
        if open {
            return Ok(skip("a task is already open").await?);
        }
    }
    let Some(owner) = a.get::<Option<Uuid>, _>("created_by") else { return Ok(skip("its maker left").await?) };
    let repo = match a.get::<String, _>("repo").as_str() {
        "*" => ev.repo.clone(),
        r => Some(r.to_owned()),
    };
    let branch = match (a.get::<String, _>("branch").as_str(), &ev.branch) {
        (b, Some(pr)) if b.contains("pull request") => Some(pr.clone()),
        (b, _) if b.contains("pull request") => None,
        (b, _) => Some(b.to_owned()),
    };
    let instr: String = a.get("instructions");
    let mut prompt = instr.clone();
    prompt.push_str(&format!("\n\n<event source=\"{}\">\n{}\n{}\n{}\n</event>", ev.source, ev.title, ev.actor, ev.detail.chars().take(6000).collect::<String>()));
    let agents: String = a.get("agents");
    let payload: crate::agent::types::RunRequest = serde_json::from_value(json!({
        "prompt": prompt, "channel": "coding", "repo": repo, "branch": branch,
        // The Planner alone: one agent writes a plan and no code.
        "agent": if agents == "P" { Some("P") } else { None },
    }))
    .map_err(|e| AppError::Internal(e.to_string()))?;
    let auth = perm::Authed { user_id: owner, session_id: None };
    let started = super::agent::start_run(state, &auth, payload, None, None).await;
    let run_row = Uuid::now_v7();
    match started {
        Ok(r) => {
            sqlx::query("insert into automation_runs (id, automation_id, item_key, title, actor, result, conversation_id) values ($1, $2, $3, $4, $5, 'run', $6)")
                .bind(run_row)
                .bind(id)
                .bind(&ev.key)
                .bind(&ev.title)
                .bind(&ev.actor)
                .bind(r.conversation_id)
                .execute(&state.db)
                .await?;
            // The hours cap: whatever is still running then is stopped.
            let hours = a.get::<i32, _>("max_hours") as u64;
            let agents = state.agents.clone();
            let db = state.db.clone();
            let task = r.conversation_id;
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_secs(hours * 3600)).await;
                let live: Vec<Uuid> = sqlx::query_scalar("select id from runs where conversation_id = $1 and status in ('queued', 'running')").bind(task).fetch_all(&db).await.unwrap_or_default();
                for run in live {
                    if let Some(h) = agents.get(&run) {
                        h.cancel();
                    }
                }
            });
            Ok(json!({ "runId": r.run_id, "task": r.conversation_id }))
        }
        Err(e) => {
            let why = e.to_string();
            sqlx::query("insert into automation_runs (id, automation_id, item_key, title, actor, result, skip_reason, finished_at) values ($1, $2, $3, $4, $5, 'fail', $6, now())")
                .bind(run_row)
                .bind(id)
                .bind(&ev.key)
                .bind(&ev.title)
                .bind(&ev.actor)
                .bind(why.chars().take(300).collect::<String>())
                .execute(&state.db)
                .await?;
            Ok(json!({ "failed": why }))
        }
    }
}

/// The automations listening for this trigger on this repository.
async fn listening(db: &PgPool, trig: &str, repo: Option<&str>, workspace: Option<Uuid>) -> AppResult<Vec<sqlx::postgres::PgRow>> {
    Ok(sqlx::query(
        "select a.* from automations a join workspaces w on w.id = a.workspace_id
          where a.enabled and a.trig = $1 and ($3::uuid is null or a.workspace_id = $3)
            and ($2::text is null or a.repo = lower($2) or (a.repo = '*' and (w.kind = 'personal'
                 or exists (select 1 from workspace_repos wr where wr.workspace_id = a.workspace_id and lower(wr.repo) = lower($2))
                 or exists (select 1 from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = a.workspace_id and lower(gr.repo) = lower($2)))))",
    )
    .bind(trig)
    .bind(repo)
    .bind(workspace)
    .fetch_all(db)
    .await?)
}

/// What the GitHub App's webhook says, for automations. Never fails the
/// webhook: problems are logged.
pub(crate) async fn on_github_event(state: &AppState, event: &str, v: &Value) {
    let Some(repo) = v.pointer("/repository/full_name").and_then(Value::as_str).map(str::to_owned) else { return };
    let action = v.get("action").and_then(Value::as_str).unwrap_or("");
    let sender = v.pointer("/sender/login").and_then(Value::as_str).unwrap_or("").to_owned();
    let (trig, param, ev) = match (event, action) {
        ("issues", "labeled") => {
            let n = v.pointer("/issue/number").and_then(Value::as_i64).unwrap_or(0);
            let label = v.pointer("/label/name").and_then(Value::as_str).unwrap_or("").to_owned();
            let title = format!("#{n} {}", v.pointer("/issue/title").and_then(Value::as_str).unwrap_or(""));
            ("label", label, Event { source: "github", kind: "label", repo: Some(repo.clone()), account: None, key: format!("{repo}#{n}"), title, actor: format!("Labelled by {sender}"), detail: v.pointer("/issue/body").and_then(Value::as_str).unwrap_or("").to_owned(), branch: None })
        }
        ("issue_comment", "created") if v.pointer("/issue/pull_request").is_some() => {
            let body = v.pointer("/comment/body").and_then(Value::as_str).unwrap_or("");
            if !body.to_ascii_lowercase().contains(&format!("{} fix this", mention())) {
                return;
            }
            let n = v.pointer("/issue/number").and_then(Value::as_i64).unwrap_or(0);
            let cid = v.pointer("/comment/id").and_then(Value::as_i64).unwrap_or(0);
            let title = format!("#{n} {}", v.pointer("/issue/title").and_then(Value::as_str).unwrap_or(""));
            ("comment", String::new(), Event { source: "github", kind: "comment", repo: Some(repo.clone()), account: None, key: format!("{repo}#{n}:{cid}"), title, actor: format!("{sender} commented"), detail: body.to_owned(), branch: None })
        }
        ("check_suite", "completed") | ("workflow_run", "completed") => {
            let obj = if event == "check_suite" { &v["check_suite"] } else { &v["workflow_run"] };
            if obj.get("conclusion").and_then(Value::as_str) != Some("failure") {
                return;
            }
            let branch = obj.get("head_branch").and_then(Value::as_str).unwrap_or("").to_owned();
            let sha = obj.get("head_sha").and_then(Value::as_str).unwrap_or("");
            let who = obj.pointer("/head_commit/author/name").and_then(Value::as_str).unwrap_or(&sender).to_owned();
            let name = obj.get("name").and_then(Value::as_str).unwrap_or("CI");
            ("ci", branch.clone(), Event { source: "github", kind: "ci", repo: Some(repo.clone()), account: None, key: format!("{repo}:{sha}"), title: format!("{name} failed on {branch}"), actor: format!("Commit {} by {who}", sha.get(..7).unwrap_or(sha)), detail: String::new(), branch: None })
        }
        _ => return,
    };
    store_event(&state.db, &ev, &param).await;
    let autos = match listening(&state.db, trig, Some(&repo), None).await {
        Ok(a) => a,
        Err(e) => return tracing::warn!(error = %e, "matching automations"),
    };
    for a in autos {
        let p: String = a.get("param");
        let matches = match trig {
            "label" => p.eq_ignore_ascii_case(&param),
            "ci" => p == param,
            _ => true,
        };
        if !matches {
            continue;
        }
        let mut ev = ev.clone();
        // A pull request comment works on that pull request's branch.
        if trig == "comment" {
            if let (Some(owner), Some(n)) = (a.get::<Option<Uuid>, _>("created_by"), v.pointer("/issue/number").and_then(Value::as_i64)) {
                if let Ok(Some(token)) = super::github_app::token_for_user(state, owner).await {
                    let (o, r) = repo.split_once('/').unwrap_or(("", ""));
                    if let Ok(pr) = crate::agent::github::get_pull(crate::agent::net_guard::client(), &token, o, r, n).await {
                        ev.branch = pr.pointer("/head/ref").and_then(Value::as_str).map(str::to_owned);
                    }
                }
            }
        }
        if let Err(e) = fire(state, &a, &ev, false).await {
            tracing::warn!(error = %e, "starting an automation");
        }
    }
}

/// A task an automation started moved on: its run's result follows, and
/// the approver hears when it's ready.
pub(crate) async fn task_moved(db: &PgPool, conversation: Uuid, task_state: &str) {
    let result = match task_state {
        "ready_for_review" => "wait",
        "pr_open" | "merged" => "ok",
        "failed" => "fail",
        _ => return,
    };
    let row = match sqlx::query(
        "update automation_runs r set result = $2, finished_at = case when $2 in ('ok', 'fail') then now() else finished_at end
          from automations a where r.conversation_id = $1 and a.id = r.automation_id and r.result <> 'skip'
          returning a.approver, a.workspace_id, a.created_by, r.title",
    )
    .bind(conversation)
    .bind(result)
    .fetch_optional(db)
    .await
    {
        Ok(Some(r)) => r,
        _ => return,
    };
    if result != "wait" {
        return;
    }
    // The approver (when it's a person other than the task's owner) gets it in their inbox.
    let appr: String = row.get("approver");
    let Ok(approver) = appr.parse::<Uuid>() else { return };
    if Some(approver) == row.get::<Option<Uuid>, _>("created_by") {
        return;
    }
    let ws: Uuid = row.get("workspace_id");
    let id = Uuid::now_v7();
    let ok = sqlx::query(
        "insert into inbox_items (id, workspace_id, user_id, kind, conversation_id, agent_key, body, options)
         values ($1, $2, $3, 'approval', $4, 'R', $5, $6)",
    )
    .bind(id)
    .bind(ws)
    .bind(approver)
    .bind(conversation)
    .bind(format!("An automation's task is ready for your approval: “{}”.", row.get::<String, _>("title")))
    .bind(json!([{ "label": "Open review", "say": null, "to": format!("/review/{conversation}") }]))
    .execute(db)
    .await
    .is_ok();
    if ok {
        crate::live::publish_to(ws, approver, "inbox.created", json!({ "id": id, "userId": approver, "kind": "approval" }));
    }
}

// ── the dry run ────────────────────────────────────────────────────────

#[derive(Deserialize)]
pub struct DryBody {
    pub trig: String,
    #[serde(default)]
    pub p: String,
    pub repo: String,
}

/// POST /automations/dry-run — the newest matching event of the last 7 days,
/// how many there were, and about how many workspace hours they'd have used.
pub async fn dry_run(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<DryBody>) -> AppResult<Json<Value>> {
    let (_, m) = me(&state, &headers).await?;
    m.require(Perm::TaskRead)?;
    if b.trig == "cron" {
        let next = next_run(&b.p, "Asia/Kolkata", Utc::now());
        let per_week = parse_schedule(&b.p).map(|(d, _)| d.len()).unwrap_or(0);
        return Ok(Json(json!({ "event": null, "week": [per_week, per_week as f64 * 1.4], "next": next })));
    }
    let repo = b.repo.trim().to_ascii_lowercase();
    let repos: Vec<String> = if repo == "*" || repo == "any repository" {
        sqlx::query_scalar(
            "select lower(repo) from workspace_repos where workspace_id = $1 union select lower(gr.repo) from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = $1
             union select lower(repo) from conversations where workspace_id = $1 and repo is not null",
        )
        .bind(m.workspace_id)
        .fetch_all(&state.db)
        .await?
    } else {
        sqlx::query_scalar(
            "select repo from (select lower(repo) as repo from workspace_repos where workspace_id = $1 union select lower(gr.repo) from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = $1
               union select repo from environments where workspace_id = $1 union select lower(repo) from conversations where workspace_id = $1 and repo is not null) x where repo = $2 or split_part(repo, '/', 2) = $2",
        )
        .bind(m.workspace_id)
        .bind(&repo)
        .fetch_all(&state.db)
        .await?
    };
    let accounts: Vec<String> = sqlx::query_scalar("select config->>'team' from workspace_integrations where workspace_id = $1 and config ? 'team'").bind(m.workspace_id).fetch_all(&state.db).await?;
    let rows = sqlx::query(
        "select title, actor, detail, received_at from automation_events
          where kind = $1 and received_at > now() - interval '7 days'
            and ((repo = any($2)) or (account = any($3)))
            and ($4 = '' or lower(detail->>'param') = lower($4))
          order by received_at desc limit 200",
    )
    .bind(&b.trig)
    .bind(&repos)
    .bind(&accounts)
    .bind(if b.trig == "comment" { "" } else { b.p.trim() })
    .fetch_all(&state.db)
    .await?;
    // Hours per run from this workspace's finished automation runs (else an estimate of 1.2).
    let avg: Option<f64> = sqlx::query_scalar(
        "select (avg(extract(epoch from (r.finished_at - r.started_at))) / 3600)::float8 from automation_runs r join automations a on a.id = r.automation_id
          where a.workspace_id = $1 and r.finished_at is not null and r.result in ('ok', 'wait') and r.started_at > now() - interval '30 days'",
    )
    .bind(m.workspace_id)
    .fetch_one(&state.db)
    .await?;
    let per = avg.filter(|h| *h > 0.0).unwrap_or(1.2);
    let n = rows.len();
    Ok(Json(json!({
        "event": rows.first().map(|r| json!({ "t": r.get::<String, _>("title"), "s": r.get::<String, _>("actor"), "l": r.get::<Value, _>("detail")["param"], "at": r.get::<DateTime<Utc>, _>("received_at") })),
        "week": [n, ((n as f64 * per) * 10.0).round() / 10.0],
    })))
}

// ── receivers ──────────────────────────────────────────────────────────

/// POST /webhooks/automations/{id} — a generic event, signed with the
/// automation's secret: `X-Lovecode-Signature: sha256=<hex HMAC of the body>`.
/// Body: {"title", "key"?, "detail"?, "actor"?}.
pub async fn generic_hook(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, body: Bytes) -> AppResult<Json<Value>> {
    let a = sqlx::query("select * from automations where id = $1 and trig = 'hook'").bind(id).fetch_optional(&state.db).await?.ok_or_else(|| AppError::NotFound("no such automation".into()))?;
    let secret = a.get::<Option<String>, _>("hook_secret_ciphertext").and_then(|s| crate::tools::crypto::decrypt_token(&s).ok()).ok_or(AppError::Unauthorized)?;
    if !super::board::signature_ok(&secret, &body, headers.get("x-lovecode-signature").and_then(|v| v.to_str().ok())) {
        return Err(AppError::Unauthorized);
    }
    let v: Value = serde_json::from_slice(&body).map_err(|_| AppError::BadRequest("not JSON".into()))?;
    let title = v.get("title").and_then(Value::as_str).filter(|t| !t.trim().is_empty()).ok_or_else(|| AppError::BadRequest("title is required".into()))?;
    let ev = Event {
        source: "webhook",
        kind: "hook",
        repo: Some(a.get("repo")),
        account: None,
        key: v.get("key").and_then(Value::as_str).map(str::to_owned).unwrap_or_else(|| format!("hook:{}", Uuid::now_v7())),
        title: title.chars().take(200).collect(),
        actor: v.get("actor").and_then(Value::as_str).unwrap_or("Webhook").chars().take(100).collect(),
        detail: v.get("detail").and_then(Value::as_str).unwrap_or("").chars().take(6000).collect(),
        branch: None,
    };
    store_event(&state.db, &ev, "").await;
    Ok(Json(fire(&state, &a, &ev, false).await?))
}

fn hex_hmac(secret: &str, data: &[u8]) -> String {
    use hmac::{KeyInit, Mac};
    let mut mac = hmac::Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(data);
    mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

/// Compares two strings in constant time.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Slack's request signature: `v0=` + HMAC of `v0:<timestamp>:<body>` with
/// the app's signing secret, and a timestamp within five minutes.
pub fn slack_ok(secret: &str, ts: &str, body: &[u8], sig: &str, now: i64) -> bool {
    let Ok(t) = ts.parse::<i64>() else { return false };
    if (now - t).abs() > 300 {
        return false;
    }
    let mut base = format!("v0:{ts}:").into_bytes();
    base.extend_from_slice(body);
    same(&format!("v0={}", hex_hmac(secret, &base)), sig)
}

/// The workspaces that connected this Slack team, Linear organization or Jira site.
async fn workspaces_for(db: &PgPool, provider: &str, account: &str) -> AppResult<Vec<Uuid>> {
    Ok(sqlx::query_scalar("select workspace_id from workspace_integrations where provider = $1 and config->>'team' = $2").bind(provider).bind(account).fetch_all(db).await?)
}

/// POST /webhooks/slack — the Slack app's Events API (reaction_added).
pub async fn slack_hook(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> AppResult<Json<Value>> {
    let secret = std::env::var("SLACK_SIGNING_SECRET").ok().filter(|s| !s.is_empty()).ok_or_else(|| AppError::NotFound("Slack isn't set up on this server".into()))?;
    let h = |k: &str| headers.get(k).and_then(|v| v.to_str().ok()).unwrap_or("");
    if !slack_ok(&secret, h("x-slack-request-timestamp"), &body, h("x-slack-signature"), Utc::now().timestamp()) {
        return Err(AppError::Unauthorized);
    }
    let v: Value = serde_json::from_slice(&body).map_err(|_| AppError::BadRequest("not JSON".into()))?;
    if v["type"] == "url_verification" {
        return Ok(Json(json!({ "challenge": v["challenge"] })));
    }
    let e = &v["event"];
    if v["type"] != "event_callback" || e["type"] != "reaction_added" || !matches!(e["reaction"].as_str(), Some("bug" | "beetle" | "lady_beetle")) || e["item"]["type"] != "message" {
        return Ok(Json(json!({ "ok": true })));
    }
    let team = v["team_id"].as_str().unwrap_or("").to_owned();
    let channel = e["item"]["channel"].as_str().unwrap_or("").to_owned();
    let ts = e["item"]["ts"].as_str().unwrap_or("").to_owned();
    for ws in workspaces_for(&state.db, "slack", &team).await? {
        // The bot token reads the message and the channel's name.
        let sealed = sqlx::query_scalar::<_, Option<String>>("select token_ciphertext from workspace_integrations where workspace_id = $1 and provider = 'slack'").bind(ws).fetch_one(&state.db).await?;
        let token = match sealed {
            Some(t) => crate::http::kms::open(&state.db, &t).await.ok(),
            None => None,
        };
        let (mut text, mut name) = (String::new(), channel.clone());
        if let Some(tok) = &token {
            let http = crate::agent::net_guard::client();
            if let Ok(r) = http.get("https://slack.com/api/conversations.history").bearer_auth(tok).query(&[("channel", channel.as_str()), ("latest", ts.as_str()), ("inclusive", "true"), ("limit", "1")]).send().await {
                if let Ok(j) = r.json::<Value>().await {
                    text = j["messages"][0]["text"].as_str().unwrap_or("").to_owned();
                }
            }
            if let Ok(r) = http.get("https://slack.com/api/conversations.info").bearer_auth(tok).query(&[("channel", channel.as_str())]).send().await {
                if let Ok(j) = r.json::<Value>().await {
                    if let Some(n) = j["channel"]["name"].as_str() {
                        name = format!("#{n}");
                    }
                }
            }
        }
        let ev = Event { source: "slack", kind: "slack", repo: None, account: Some(team.clone()), key: format!("slack:{team}:{channel}:{ts}"), title: if text.is_empty() { format!("A message in {name}") } else { text.chars().take(120).collect() }, actor: format!("Reacted by {}", e["user"].as_str().unwrap_or("someone")), detail: text.clone(), branch: None };
        store_event(&state.db, &ev, &name).await;
        for a in listening(&state.db, "slack", None, Some(ws)).await? {
            let p: String = a.get("param");
            let p = p.trim_start_matches('#').to_ascii_lowercase();
            if p == channel.to_ascii_lowercase() || p == name.trim_start_matches('#').to_ascii_lowercase() {
                let _ = fire(&state, &a, &ev, false).await;
            }
        }
    }
    Ok(Json(json!({ "ok": true })))
}

/// POST /webhooks/linear — Linear's webhook (`Linear-Signature`: hex HMAC of the body).
pub async fn linear_hook(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> AppResult<Json<Value>> {
    let secret = std::env::var("LINEAR_WEBHOOK_SECRET").ok().filter(|s| !s.is_empty()).ok_or_else(|| AppError::NotFound("Linear isn't set up on this server".into()))?;
    let sig = headers.get("linear-signature").and_then(|v| v.to_str().ok()).unwrap_or("");
    if !same(&hex_hmac(&secret, &body), sig) {
        return Err(AppError::Unauthorized);
    }
    let v: Value = serde_json::from_slice(&body).map_err(|_| AppError::BadRequest("not JSON".into()))?;
    if v["type"] != "Issue" || v["action"] != "update" || v.pointer("/updatedFrom/stateId").is_none() {
        return Ok(Json(json!({ "ok": true })));
    }
    let org = v["organizationId"].as_str().unwrap_or("").to_owned();
    let d = &v["data"];
    let st = d.pointer("/state/name").and_then(Value::as_str).unwrap_or("").to_owned();
    let ev = Event {
        source: "linear", kind: "linear", repo: None, account: Some(org.clone()),
        key: format!("linear:{}", d["id"].as_str().unwrap_or("")),
        title: format!("{} {}", d["identifier"].as_str().unwrap_or(""), d["title"].as_str().unwrap_or("")).trim().to_owned(),
        actor: format!("Moved by {}", v.pointer("/actor/name").and_then(Value::as_str).unwrap_or("someone")),
        detail: d["description"].as_str().unwrap_or("").to_owned(), branch: None,
    };
    store_event(&state.db, &ev, &st).await;
    for ws in workspaces_for(&state.db, "linear", &org).await? {
        for a in listening(&state.db, "linear", None, Some(ws)).await? {
            if a.get::<String, _>("param").eq_ignore_ascii_case(&st) {
                let _ = fire(&state, &a, &ev, false).await;
            }
        }
    }
    Ok(Json(json!({ "ok": true })))
}

/// POST /webhooks/jira — a Jira Cloud webhook with a secret (`X-Hub-Signature: sha256=…`).
pub async fn jira_hook(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> AppResult<Json<Value>> {
    let secret = std::env::var("JIRA_WEBHOOK_SECRET").ok().filter(|s| !s.is_empty()).ok_or_else(|| AppError::NotFound("Jira isn't set up on this server".into()))?;
    if !super::board::signature_ok(&secret, &body, headers.get("x-hub-signature").and_then(|v| v.to_str().ok())) {
        return Err(AppError::Unauthorized);
    }
    let v: Value = serde_json::from_slice(&body).map_err(|_| AppError::BadRequest("not JSON".into()))?;
    if v["webhookEvent"] != "jira:issue_updated" {
        return Ok(Json(json!({ "ok": true })));
    }
    let added: Vec<String> = v.pointer("/changelog/items").and_then(Value::as_array).into_iter().flatten()
        .filter(|i| i["field"] == "labels")
        .flat_map(|i| {
            let before: Vec<&str> = i["fromString"].as_str().unwrap_or("").split_whitespace().collect();
            i["toString"].as_str().unwrap_or("").split_whitespace().filter(|l| !before.contains(l)).map(str::to_owned).collect::<Vec<_>>()
        })
        .collect();
    if added.is_empty() {
        return Ok(Json(json!({ "ok": true })));
    }
    let site = v.pointer("/issue/self").and_then(Value::as_str).and_then(|s| url::Url::parse(s).ok()).and_then(|u| u.host_str().map(str::to_owned)).unwrap_or_default();
    let key = v.pointer("/issue/key").and_then(Value::as_str).unwrap_or("").to_owned();
    let ev = Event {
        source: "jira", kind: "jira", repo: None, account: Some(site.clone()), key: format!("jira:{site}:{key}"),
        title: format!("{key} {}", v.pointer("/issue/fields/summary").and_then(Value::as_str).unwrap_or("")),
        actor: format!("Labelled by {}", v.pointer("/user/displayName").and_then(Value::as_str).unwrap_or("someone")),
        detail: v.pointer("/issue/fields/description").and_then(Value::as_str).unwrap_or("").to_owned(), branch: None,
    };
    for label in &added {
        store_event(&state.db, &ev, label).await;
    }
    for ws in workspaces_for(&state.db, "jira", &site).await? {
        for a in listening(&state.db, "jira", None, Some(ws)).await? {
            if added.iter().any(|l| l.eq_ignore_ascii_case(&a.get::<String, _>("param"))) {
                let _ = fire(&state, &a, &ev, false).await;
            }
        }
    }
    Ok(Json(json!({ "ok": true })))
}

// ── the scheduler ──────────────────────────────────────────────────────

/// Starts the schedules that are due, each once even with several servers.
pub async fn run_due(state: &AppState) -> anyhow::Result<usize> {
    // Planned maintenance: what falls due inside it runs a quarter of an hour after.
    if let Some(end) = super::maintenance::until() {
        sqlx::query("update automations set next_run_at = $1 where enabled and trig = 'cron' and next_run_at <= now()")
            .bind(end + chrono::Duration::minutes(15))
            .execute(&state.db)
            .await?;
        return Ok(0);
    }
    // Every zone a schedule runs in, daylight saving included.
    let zones: Vec<String> = sqlx::query_scalar("select distinct time_zone from automations where enabled and trig = 'cron'").fetch_all(&state.db).await?;
    for z in &zones {
        learn_zone(&state.db, z).await;
    }
    let due = sqlx::query(
        "select a.* from automations a where a.enabled and a.trig = 'cron' and a.next_run_at <= now()
          order by a.next_run_at limit 20 for update skip locked",
    );
    let mut tx = state.db.begin().await?;
    let rows = due.fetch_all(&mut *tx).await?;
    for a in &rows {
        let next = next_run(&a.get::<String, _>("param"), &a.get::<String, _>("time_zone"), Utc::now());
        sqlx::query("update automations set next_run_at = $2 where id = $1").bind(a.get::<Uuid, _>("id")).bind(next).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    for a in &rows {
        let at = a.get::<Option<DateTime<Utc>>, _>("next_run_at").unwrap_or_else(Utc::now);
        let ev = Event { source: "schedule", kind: "cron", repo: None, account: None, key: format!("cron:{}:{}", a.get::<Uuid, _>("id"), at.timestamp()), title: "Scheduled run".into(), actor: format!("Every {}", a.get::<String, _>("param")), detail: String::new(), branch: None };
        if let Err(e) = fire(state, a, &ev, false).await {
            tracing::warn!(error = %e, "starting a scheduled automation");
        }
    }
    // Events older than two weeks aren't needed for dry runs.
    sqlx::query("delete from automation_events where received_at < now() - interval '14 days'").execute(&state.db).await?;
    Ok(rows.len())
}

pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(30));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tick.tick().await;
            if let Err(e) = run_due(&state).await {
                tracing::warn!(error = %e, "automation scheduler");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schedules_parse_and_find_the_next_time() {
        assert!(parse_schedule("Monday at 07:00").is_some());
        assert!(parse_schedule("weekday at 08:30").is_some());
        assert!(parse_schedule("Fortnight at 07:00").is_none());
        assert!(parse_schedule("Monday at 7am").is_none());
        // Friday 2026-12-25 10:00 UTC; Monday 07:00 IST is 01:30 UTC on the 28th.
        let after = "2026-12-25T10:00:00Z".parse::<DateTime<Utc>>().unwrap();
        assert_eq!(next_run("Monday at 07:00", "Asia/Kolkata", after).unwrap().to_rfc3339(), "2026-12-28T01:30:00+00:00");
        // Every day at 16:00 IST is 10:30 UTC the same day.
        assert_eq!(next_run("day at 16:00", "Asia/Kolkata", after).unwrap().to_rfc3339(), "2026-12-25T10:30:00+00:00");
        assert!(next_run("Monday at 07:00", "Europe/London", after).is_none());
    }

    #[test]
    fn slack_signatures() {
        // Slack's documented example request.
        let body = b"token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c";
        let sig = "v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503";
        assert!(slack_ok("8f742231b10e8888abcd99yyyzzz85a5", "1531420618", body, sig, 1531420618 + 10));
        assert!(!slack_ok("8f742231b10e8888abcd99yyyzzz85a5", "1531420618", body, sig, 1531420618 + 1000));
        assert!(!slack_ok("wrong", "1531420618", body, sig, 1531420618));
    }
}

//! Compliance (compliance.html → /admin/compliance): deletion requests
//! against a deadline, legal holds that stop their clocks and keep held
//! data out of retention and deletion, exports with a single-use 24-hour
//! link (files on this server's disk, under COMPLIANCE_EXPORT_DIR), and
//! four reports built from live data.
//!
//! A deletion runs inside one workspace: the person's tasks (transcripts,
//! runs and their logs), comments, inbox items and tokens there go, their
//! name and email are removed from other transcripts that mention them,
//! and their membership ends. Their account and other workspaces stay.

use std::path::PathBuf;
use std::time::Duration;

use axum::{
    Json, Router,
    body::Body,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, header},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::Digest;
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Member, Perm},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/compliance", get(overview))
        .route("/workspaces/{id}/compliance/requests", post(log_request))
        .route("/workspaces/{id}/compliance/requests/{rid}/scope", get(scope))
        .route("/workspaces/{id}/compliance/requests/{rid}/matches", get(matches))
        .route("/workspaces/{id}/compliance/requests/{rid}/review", post(review))
        .route("/workspaces/{id}/compliance/requests/{rid}/run", post(run_deletion))
        .route("/workspaces/{id}/compliance/requests/{rid}/receipt.csv", get(receipt))
        .route("/workspaces/{id}/compliance/holds", post(place_hold))
        .route("/workspaces/{id}/compliance/holds/{hid}", delete(lift_hold))
        .route("/workspaces/{id}/compliance/export/estimate", get(estimate))
        .route("/workspaces/{id}/compliance/exports", post(start_export))
        .route("/workspaces/{id}/compliance/exports/{eid}", get(export_status))
        .route("/exports/{token}", get(download))
        .route("/workspaces/{id}/compliance/reports/{name}", get(report))
}

async fn admin(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(perm::Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require_admin()?;
    m.require(Perm::AuditRead)?;
    Ok((auth, m))
}

fn export_dir() -> PathBuf {
    std::env::var("COMPLIANCE_EXPORT_DIR").ok().filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join("lovecode-exports"))
}

fn hash(token: &str) -> String {
    let d = sha2::Sha256::digest(token.as_bytes());
    d.iter().map(|b| format!("{b:02x}")).collect()
}

// ---------------------------------------------------------------------------
// Clocks
// ---------------------------------------------------------------------------

/// A request's deadline: received + days + days paused, plus the running
/// pause while a hold is on.
pub fn due(received: NaiveDate, days: i32, paused_days: i32) -> NaiveDate {
    received + chrono::Duration::days((days + paused_days) as i64)
}

/// Whole days a pause lasted; any pause counts as at least one.
pub fn pause_days(since: DateTime<Utc>, now: DateTime<Utc>) -> i32 {
    ((now - since).num_seconds().max(0) / 86_400).max(1) as i32
}

/// Whether a hold covers a request (by person: their account or name).
async fn holds_for(state: &AppState, ws: Uuid, user: Option<Uuid>, who: &str) -> AppResult<Vec<(Uuid, String)>> {
    let rows = sqlx::query("select id, matter from legal_holds where workspace_id = $1 and lifted_at is null and kind = 'person' and (($2::uuid is not null and user_id = $2) or lower(subject) = lower($3))")
        .bind(ws)
        .bind(user)
        .bind(who)
        .fetch_all(&state.db)
        .await?;
    rows.iter().map(|r| Ok((r.try_get("id")?, r.try_get("matter")?))).collect()
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

fn request_json(r: &sqlx::postgres::PgRow) -> AppResult<Value> {
    let received: NaiveDate = r.try_get("received_on")?;
    let days: i32 = r.try_get("days")?;
    let paused_days: i32 = r.try_get("paused_days")?;
    let paused_at: Option<DateTime<Utc>> = r.try_get("paused_at")?;
    let running = paused_at.map(|p| pause_days(p, Utc::now())).unwrap_or(0);
    let done: Option<DateTime<Utc>> = r.try_get("done_at")?;
    let due_on = due(received, days, paused_days + running);
    Ok(json!({
        "id": r.try_get::<Uuid, _>("id")?, "who": r.try_get::<String, _>("who")?, "userId": r.try_get::<Option<Uuid>, _>("user_id")?, "email": r.try_get::<Option<String>, _>("email")?,
        "ask": r.try_get::<String, _>("ask")?, "source": r.try_get::<String, _>("source")?, "received": received, "days": days, "pausedDays": paused_days,
        "pausedAt": paused_at, "due": due_on, "status": r.try_get::<String, _>("status")?, "found": r.try_get::<Value, _>("found")?,
        "receipt": r.try_get::<Option<String>, _>("receipt")?, "doneAt": done, "backupsClear": r.try_get::<Option<NaiveDate>, _>("backups_clear_on")?,
        "daysLeft": if done.is_some() { Value::Null } else { json!((due_on - Utc::now().date_naive()).num_days()) },
    }))
}

const REQUEST_COLS: &str = "id, who, user_id, email, ask, source, received_on, days, paused_days, paused_at, status, found, receipt, done_at, backups_clear_on";

/// GET /workspaces/{id}/compliance: the strip, requests, holds, lifetimes,
/// people (former members too) and repositories.
pub async fn overview(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let reqs = sqlx::query(sqlx::AssertSqlSafe(format!("select {REQUEST_COLS} from deletion_requests where workspace_id = $1 order by created_at desc limit 200")))
        .bind(ws)
        .fetch_all(&state.db)
        .await?;
    let requests: Vec<Value> = reqs.iter().map(request_json).collect::<AppResult<_>>()?;
    let holds = sqlx::query(
        "select h.id, h.kind, h.user_id, h.subject, h.repo, h.matter, h.review_on, h.created_at, coalesce(nullif(u.display_name, ''), u.email) as by,
                case when h.kind = 'person' then (select count(*) from conversations c where c.workspace_id = h.workspace_id and c.user_id = h.user_id)
                     else (select count(*) from conversations c where c.workspace_id = h.workspace_id and lower(c.repo) = lower(h.repo)) end as tasks,
                case when h.kind = 'person' then (select count(*) from audit_logs a where a.workspace_id = h.workspace_id and a.user_id = h.user_id)
                     else (select count(*) from audit_logs a where a.workspace_id = h.workspace_id and lower(a.repo) = lower(h.repo)) end as events
           from legal_holds h left join users u on u.id = h.placed_by
          where h.workspace_id = $1 and h.lifted_at is null order by h.created_at desc",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let holds: Vec<Value> = holds
        .iter()
        .map(|r| {
            Ok::<_, AppError>(json!({
                "id": r.try_get::<Uuid, _>("id")?, "kind": r.try_get::<String, _>("kind")?, "userId": r.try_get::<Option<Uuid>, _>("user_id")?,
                "subject": r.try_get::<String, _>("subject")?, "repo": r.try_get::<Option<String>, _>("repo")?, "matter": r.try_get::<String, _>("matter")?,
                "reviewOn": r.try_get::<Option<NaiveDate>, _>("review_on")?, "placedOn": r.try_get::<DateTime<Utc>, _>("created_at")?, "by": r.try_get::<Option<String>, _>("by")?,
                "keeps": { "tasks": r.try_get::<i64, _>("tasks")?, "events": r.try_get::<i64, _>("events")? },
            }))
        })
        .collect::<AppResult<_>>()?;
    let pol = super::policy::load(&state.db, ws).await?;
    let retention = pol.ws.get("retention").and_then(Value::as_str).unwrap_or("90").to_owned();
    let narrower: Vec<Value> = pol.groups.iter().filter_map(|g| g.own.get("retention").and_then(Value::as_str).map(|v| json!({ "group": g.name, "days": v }))).collect();
    let audit: i64 = sqlx::query_scalar("select count(*) from audit_logs where workspace_id = $1").bind(ws).fetch_one(&state.db).await?;
    let people = sqlx::query(
        "select u.id, coalesce(nullif(u.display_name, ''), u.email) as name, u.email, m.status from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and not u.is_service order by m.status = 'removed', lower(coalesce(nullif(u.display_name, ''), u.email))",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let people: Vec<Value> = people
        .iter()
        .map(|r| Ok::<_, AppError>(json!({ "id": r.try_get::<Uuid, _>("id")?, "name": r.try_get::<String, _>("name")?, "email": r.try_get::<String, _>("email")?, "former": r.try_get::<String, _>("status")? == "removed" })))
        .collect::<AppResult<_>>()?;
    Ok(Json(json!({
        "requests": requests,
        "holds": holds,
        "retention": { "days": retention, "groups": narrower },
        "audit": { "kept": "1 year", "events": audit },
        "people": people,
        "repos": strs(pol.ws.get("repos")),
    })))
}

fn strs(v: Option<&Value>) -> Vec<String> {
    super::policy::strs(v)
}

#[derive(Deserialize)]
pub struct NewRequest {
    who: String,
    #[serde(default)]
    ask: Option<String>,
    #[serde(default)]
    source: Option<String>,
    /// today, yesterday, or a date.
    #[serde(default)]
    received: Option<String>,
    days: i32,
}

/// POST /workspaces/{id}/compliance/requests: starts the clock and the search.
pub async fn log_request(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<NewRequest>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let who = b.who.trim();
    if who.is_empty() {
        return Err(AppError::BadRequest("Say whose data this is.".into()));
    }
    if !matches!(b.days, 14 | 30 | 45) {
        return Err(AppError::BadRequest("Pick a deadline: 14, 30 or 45 days.".into()));
    }
    let today = Utc::now().date_naive();
    let received = match b.received.as_deref().unwrap_or("today") {
        "today" => today,
        "yesterday" => today - chrono::Duration::days(1),
        d => NaiveDate::parse_from_str(d, "%Y-%m-%d").map_err(|_| AppError::BadRequest("Pick when it arrived.".into()))?,
    };
    if received > today {
        return Err(AppError::BadRequest("It can't have arrived in the future.".into()));
    }
    // The person, by email or name, among people who are or were here.
    let found = sqlx::query(
        "select u.id, u.email from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and (lower(u.email) = lower($2) or lower(coalesce(u.display_name, '')) = lower($2)) limit 1",
    )
    .bind(ws)
    .bind(who)
    .fetch_optional(&state.db)
    .await?;
    let (user, email): (Option<Uuid>, Option<String>) = match &found {
        Some(r) => (Some(r.try_get("id")?), Some(r.try_get("email")?)),
        None => (None, who.contains('@').then(|| who.to_ascii_lowercase())),
    };
    let held = !holds_for(&state, ws, user, who).await?.is_empty();
    let id = Uuid::now_v7();
    sqlx::query(
        "insert into deletion_requests (id, workspace_id, who, user_id, email, ask, source, received_on, days, status, paused_at, logged_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
    )
    .bind(id)
    .bind(ws)
    .bind(who)
    .bind(user)
    .bind(email.as_deref())
    .bind(b.ask.as_deref().map(str::trim).filter(|a| !a.is_empty()).unwrap_or("Erase my personal data"))
    .bind(b.source.as_deref().unwrap_or("").trim())
    .bind(received)
    .bind(b.days)
    .bind(if held { "held" } else { "finding" })
    .bind(held.then(Utc::now))
    .bind(auth.user_id)
    .execute(&state.db)
    .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "compliance.request_logged").workspace(ws).target("deletion_request", id, Some(who)).after(json!({ "days": b.days, "received": received })).req(&headers)).await?;
    // The search runs in the background; the page sees "Finding data" until it's done.
    let st = state.clone();
    tokio::spawn(async move {
        if let Err(e) = search(&st, ws, id).await {
            tracing::warn!(request = %id, "deletion search failed: {e}");
        }
    });
    let r = sqlx::query(sqlx::AssertSqlSafe(format!("select {REQUEST_COLS} from deletion_requests where id = $1"))).bind(id).fetch_one(&state.db).await?;
    Ok(Json(request_json(&r)?))
}

/// What there is of one person in a workspace.
async fn counts(state: &AppState, ws: Uuid, user: Option<Uuid>, who: &str, email: Option<&str>) -> AppResult<Value> {
    let r = sqlx::query(
        "select
           (select count(*) from conversations c where c.workspace_id = $1 and c.user_id = $2) as transcripts,
           (select count(*) from task_comments t where t.workspace_id = $1 and t.user_id = $2) +
           (select count(*) from review_comments rc join conversations c on c.id = rc.conversation_id where c.workspace_id = $1 and rc.user_id = $2) as comments,
           (select count(*) from api_tokens a where a.workspace_id = $1 and a.user_id = $2 and a.status <> 'revoked') as tokens,
           (select count(*) from workspace_members m where m.workspace_id = $1 and m.user_id = $2) as profile,
           (select count(*) from messages m join conversations c on c.id = m.conversation_id
             where c.workspace_id = $1 and c.user_id is distinct from $2 and length($3) > 2
               and (m.content ilike '%' || $3 || '%' or ($4::text is not null and m.content ilike '%' || $4 || '%'))) as mentions",
    )
    .bind(ws)
    .bind(user)
    .bind(who)
    .bind(email)
    .fetch_one(&state.db)
    .await?;
    Ok(json!({
        "profile": r.try_get::<i64, _>("profile")? > 0, "transcripts": r.try_get::<i64, _>("transcripts")?, "comments": r.try_get::<i64, _>("comments")?,
        "tokens": r.try_get::<i64, _>("tokens")?, "mentions": r.try_get::<i64, _>("mentions")?, "exports": 0,
    }))
}

/// The background search for a new request: what was found, and whether
/// there are mentions a person has to check first.
pub async fn search(state: &AppState, ws: Uuid, id: Uuid) -> AppResult<()> {
    let r = sqlx::query("select who, user_id, email from deletion_requests where id = $1").bind(id).fetch_one(&state.db).await?;
    let who: String = r.try_get("who")?;
    let mut found = counts(state, ws, r.try_get("user_id")?, &who, r.try_get::<Option<String>, _>("email")?.as_deref()).await?;
    let mentions = found["mentions"].as_i64().unwrap_or(0);
    found["reviewed"] = json!(mentions == 0);
    // Meanwhile a hold may have been placed, or the matches checked: what the
    // request is now decides, not what it was when the search began.
    sqlx::query(
        "update deletion_requests set found = $2 || case when found->>'reviewed' = 'true' then '{\"reviewed\": true}'::jsonb else '{}'::jsonb end,
                status = case when status = 'finding' and ($3 or found->>'reviewed' = 'true') then 'ready' else status end
          where id = $1",
    )
    .bind(id)
    .bind(found)
    .bind(mentions == 0)
    .execute(&state.db)
    .await?;
    Ok(())
}

async fn request_row(state: &AppState, ws: Uuid, rid: Uuid) -> AppResult<sqlx::postgres::PgRow> {
    sqlx::query(sqlx::AssertSqlSafe(format!("select {REQUEST_COLS} from deletion_requests where id = $1 and workspace_id = $2")))
        .bind(rid)
        .bind(ws)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such request".into()))
}

/// GET …/requests/{rid}/scope: what a deletion would take, counted now.
pub async fn scope(State(state): State<AppState>, headers: HeaderMap, Path((ws, rid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let r = request_row(&state, ws, rid).await?;
    let who: String = r.try_get("who")?;
    Ok(Json(counts(&state, ws, r.try_get("user_id")?, &who, r.try_get::<Option<String>, _>("email")?.as_deref()).await?))
}

/// GET …/requests/{rid}/matches: transcript lines that mention the person.
pub async fn matches(State(state): State<AppState>, headers: HeaderMap, Path((ws, rid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let r = request_row(&state, ws, rid).await?;
    let who: String = r.try_get("who")?;
    let email: Option<String> = r.try_get("email")?;
    let rows = sqlx::query(
        "select m.id, c.title, left(m.content, 400) as text, m.created_at from messages m join conversations c on c.id = m.conversation_id
          where c.workspace_id = $1 and c.user_id is distinct from $2 and length($3) > 2
            and (m.content ilike '%' || $3 || '%' or ($4::text is not null and m.content ilike '%' || $4 || '%')) order by m.created_at limit 100",
    )
    .bind(ws)
    .bind(r.try_get::<Option<Uuid>, _>("user_id")?)
    .bind(&who)
    .bind(email.as_deref())
    .fetch_all(&state.db)
    .await?;
    let list: Vec<Value> = rows
        .iter()
        .map(|m| Ok::<_, AppError>(json!({ "id": m.try_get::<Uuid, _>("id")?, "task": m.try_get::<String, _>("title")?, "text": crate::agent::redact::text(None, &m.try_get::<String, _>("text")?), "at": m.try_get::<DateTime<Utc>, _>("created_at")? })))
        .collect::<AppResult<_>>()?;
    Ok(Json(json!({ "matches": list })))
}

/// POST …/requests/{rid}/review: an admin checked the mentions; the
/// deletion will remove the matched text from them.
pub async fn review(State(state): State<AppState>, headers: HeaderMap, Path((ws, rid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    request_row(&state, ws, rid).await?;
    sqlx::query("update deletion_requests set found = found || '{\"reviewed\": true}'::jsonb, status = case when status = 'finding' then 'ready' else status end where id = $1")
        .bind(rid)
        .execute(&state.db)
        .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "compliance.matches_reviewed").workspace(ws).target("deletion_request", rid, None).req(&headers)).await?;
    let r = request_row(&state, ws, rid).await?;
    Ok(Json(request_json(&r)?))
}

#[derive(Deserialize)]
pub struct RunBody {
    confirm: String,
}

/// POST …/requests/{rid}/run {confirm: "delete"}: deletes for good and
/// gives a receipt. Refused while a hold covers the person.
pub async fn run_deletion(State(state): State<AppState>, headers: HeaderMap, Path((ws, rid)): Path<(Uuid, Uuid)>, Json(b): Json<RunBody>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    if b.confirm.trim() != "delete" {
        return Err(AppError::BadRequest("Type delete to confirm.".into()));
    }
    let r = request_row(&state, ws, rid).await?;
    let status: String = r.try_get("status")?;
    let who: String = r.try_get("who")?;
    let user: Option<Uuid> = r.try_get("user_id")?;
    let email: Option<String> = r.try_get("email")?;
    match status.as_str() {
        "deleted" => return Err(AppError::Conflict("This request is done already.".into())),
        "finding" => return Err(AppError::Conflict("Check the matches first.".into())),
        _ => {}
    }
    if !holds_for(&state, ws, user, &who).await?.is_empty() {
        return Err(AppError::Conflict(format!("{who} is under a legal hold. Nothing is deleted until it's lifted.")));
    }
    let receipt = format!("del_{}", &Uuid::new_v4().simple().to_string()[..8]);
    let mut tx = state.db.begin().await?;
    let mut gone = json!({});
    if let Some(u) = user {
        // Their tasks, outside repositories under a hold.
        let tasks = sqlx::query(
            "delete from conversations c where c.workspace_id = $1 and c.user_id = $2
               and not exists (select 1 from legal_holds h where h.workspace_id = c.workspace_id and h.lifted_at is null and h.kind = 'repo' and lower(h.repo) = lower(c.repo))",
        )
        .bind(ws)
        .bind(u)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        let comments = sqlx::query("delete from task_comments where workspace_id = $1 and user_id = $2").bind(ws).bind(u).execute(&mut *tx).await?.rows_affected()
            + sqlx::query("delete from review_comments rc using conversations c where c.id = rc.conversation_id and c.workspace_id = $1 and rc.user_id = $2").bind(ws).bind(u).execute(&mut *tx).await?.rows_affected();
        let tokens = sqlx::query("update api_tokens set status = 'revoked' where workspace_id = $1 and user_id = $2 and status <> 'revoked'").bind(ws).bind(u).execute(&mut *tx).await?.rows_affected();
        sqlx::query("delete from inbox_items where workspace_id = $1 and user_id = $2").bind(ws).bind(u).execute(&mut *tx).await?;
        sqlx::query("delete from group_members gm using groups g where g.id = gm.group_id and g.workspace_id = $1 and gm.user_id = $2").bind(ws).bind(u).execute(&mut *tx).await?;
        sqlx::query("update workspace_members set status = 'removed', status_changed_at = now() where workspace_id = $1 and user_id = $2 and role <> 'owner'").bind(ws).bind(u).execute(&mut *tx).await?;
        sqlx::query("delete from policy_exceptions where workspace_id = $1 and user_id = $2").bind(ws).bind(u).execute(&mut *tx).await?;
        gone = json!({ "transcripts": tasks, "comments": comments, "tokens": tokens });
    }
    // Their name and email, out of everyone else's transcripts here.
    let mut mentions = 0u64;
    for needle in std::iter::once(who.as_str()).chain(email.as_deref()).filter(|n| n.len() > 2) {
        mentions += sqlx::query(
            "update messages m set content = regexp_replace(m.content, $3, '[removed]', 'gi')
               from conversations c where c.id = m.conversation_id and c.workspace_id = $1 and c.user_id is distinct from $2 and m.content ilike '%' || $4 || '%'",
        )
        .bind(ws)
        .bind(user)
        .bind(regex::escape(needle))
        .bind(needle)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    }
    gone["mentions"] = json!(mentions);
    let backups = Utc::now().date_naive() + chrono::Duration::days(30);
    sqlx::query("update deletion_requests set status = 'deleted', receipt = $2, done_at = now(), backups_clear_on = $3, found = found || $4 where id = $1")
        .bind(rid)
        .bind(&receipt)
        .bind(backups)
        .bind(json!({ "deleted": gone }))
        .execute(&mut *tx)
        .await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "compliance.deleted").workspace(ws).target("deletion_request", rid, Some(&who)).after(json!({ "receipt": receipt, "deleted": gone })).req(&headers)).await?;
    tx.commit().await?;
    perm::changed();
    let r = request_row(&state, ws, rid).await?;
    Ok(Json(request_json(&r)?))
}

/// GET …/requests/{rid}/receipt.csv
pub async fn receipt(State(state): State<AppState>, headers: HeaderMap, Path((ws, rid)): Path<(Uuid, Uuid)>) -> AppResult<Response> {
    admin(&state, &headers, ws).await?;
    let r = request_row(&state, ws, rid).await?;
    let receipt: Option<String> = r.try_get("receipt")?;
    let receipt = receipt.ok_or_else(|| AppError::Conflict("Nothing was deleted yet.".into()))?;
    let who: String = r.try_get("who")?;
    let mut out = csv_row(&["receipt", "person", "requested", "deleted", "backups clear by"]);
    out.push_str(&csv_row(&[
        &receipt,
        &who,
        &r.try_get::<NaiveDate, _>("received_on")?.to_string(),
        &r.try_get::<Option<DateTime<Utc>>, _>("done_at")?.map(|d| d.to_rfc3339()).unwrap_or_default(),
        &r.try_get::<Option<NaiveDate>, _>("backups_clear_on")?.map(|d| d.to_string()).unwrap_or_default(),
    ]));
    Ok(csv(&format!("deletion-receipt-{}.csv", slug(&who)), out))
}

fn slug(s: &str) -> String {
    let s: String = s.to_ascii_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    s.split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HoldBody {
    kind: String,
    #[serde(default)]
    person: Option<Uuid>,
    /// For someone without an account here (a shopper).
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    repo: Option<String>,
    matter: String,
    #[serde(default)]
    review_on: Option<NaiveDate>,
}

/// POST /workspaces/{id}/compliance/holds: stops the clock of every open
/// request it covers. The person isn't told.
pub async fn place_hold(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<HoldBody>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let matter = b.matter.trim();
    if matter.is_empty() {
        return Err(AppError::BadRequest("Name the matter, so whoever lifts it knows why it's there.".into()));
    }
    let (subject, user, repo) = match b.kind.as_str() {
        "person" => match b.person {
            Some(p) => {
                let name: String = sqlx::query_scalar("select coalesce(nullif(u.display_name, ''), u.email) from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.user_id = $2")
                    .bind(ws)
                    .bind(p)
                    .fetch_optional(&state.db)
                    .await?
                    .ok_or_else(|| AppError::BadRequest("That person was never in this workspace.".into()))?;
                (name, Some(p), None)
            }
            None => (b.name.as_deref().map(str::trim).filter(|n| !n.is_empty()).ok_or_else(|| AppError::BadRequest("Pick who it covers.".into()))?.to_owned(), None, None),
        },
        "repo" => {
            let r = b.repo.as_deref().map(str::trim).filter(|r| super::agent::valid_repo(r)).ok_or_else(|| AppError::BadRequest("Pick a repository.".into()))?.to_ascii_lowercase();
            (r.clone(), None, Some(r))
        }
        _ => return Err(AppError::BadRequest("A hold is on a person or a repository.".into())),
    };
    // One hold per subject.
    let clash: Option<String> = sqlx::query_scalar(
        "select matter from legal_holds where workspace_id = $1 and lifted_at is null and kind = $2 and (($3::uuid is not null and user_id = $3) or lower(subject) = lower($4))",
    )
    .bind(ws)
    .bind(&b.kind)
    .bind(user)
    .bind(&subject)
    .fetch_optional(&state.db)
    .await?;
    if let Some(m) = clash {
        return Err(AppError::Conflict(format!("{subject} is already under a hold ({m}).")));
    }
    let id = Uuid::now_v7();
    let mut tx = state.db.begin().await?;
    sqlx::query("insert into legal_holds (id, workspace_id, kind, user_id, subject, repo, matter, review_on, placed_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)")
        .bind(id)
        .bind(ws)
        .bind(&b.kind)
        .bind(user)
        .bind(&subject)
        .bind(repo.as_deref())
        .bind(matter)
        .bind(b.review_on)
        .bind(auth.user_id)
        .execute(&mut *tx)
        .await?;
    // A person's open requests stop where they are.
    let frozen: Vec<Uuid> = if b.kind == "person" {
        sqlx::query_scalar(
            "update deletion_requests set status = 'held', paused_at = now() where workspace_id = $1 and status in ('finding', 'ready')
               and (($2::uuid is not null and user_id = $2) or lower(who) = lower($3)) returning id",
        )
        .bind(ws)
        .bind(user)
        .bind(&subject)
        .fetch_all(&mut *tx)
        .await?
    } else {
        vec![]
    };
    audit::write(&mut *tx, Audit::person(auth.user_id, "compliance.hold_placed").workspace(ws).target("legal_hold", id, Some(&subject)).after(json!({ "kind": b.kind, "matter": matter, "reviewOn": b.review_on, "frozen": frozen })).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id, "frozen": frozen })))
}

/// DELETE /workspaces/{id}/compliance/holds/{hid}: the covered requests'
/// clocks run again with the paused days added to their deadline.
pub async fn lift_hold(State(state): State<AppState>, headers: HeaderMap, Path((ws, hid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let mut tx = state.db.begin().await?;
    let h = sqlx::query("update legal_holds set lifted_at = now(), lifted_by = $3 where id = $1 and workspace_id = $2 and lifted_at is null returning kind, user_id, subject")
        .bind(hid)
        .bind(ws)
        .bind(auth.user_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::NotFound("no such hold".into()))?;
    let kind: String = h.try_get("kind")?;
    let user: Option<Uuid> = h.try_get("user_id")?;
    let subject: String = h.try_get("subject")?;
    let thawed: Vec<Uuid> = if kind == "person" {
        sqlx::query_scalar(
            "update deletion_requests set status = case when (found->>'reviewed')::boolean is false then 'finding' else 'ready' end,
                    paused_days = paused_days + greatest(1, floor(extract(epoch from now() - paused_at) / 86400.0))::int, paused_at = null
              where workspace_id = $1 and status = 'held' and (($2::uuid is not null and user_id = $2) or lower(who) = lower($3))
                and not exists (select 1 from legal_holds o where o.workspace_id = $1 and o.lifted_at is null and o.kind = 'person' and o.id <> $4
                                  and ((o.user_id is not null and o.user_id = deletion_requests.user_id) or lower(o.subject) = lower(deletion_requests.who)))
              returning id",
        )
        .bind(ws)
        .bind(user)
        .bind(&subject)
        .bind(hid)
        .fetch_all(&mut *tx)
        .await?
    } else {
        vec![]
    };
    audit::write(&mut *tx, Audit::person(auth.user_id, "compliance.hold_lifted").workspace(ws).target("legal_hold", hid, Some(&subject)).after(json!({ "thawed": thawed })).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "thawed": thawed })))
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

const PARTS: [&str; 6] = ["tasks", "audit", "people", "policies", "usage", "automations"];

#[derive(Deserialize)]
pub struct EstimateQuery {
    #[serde(default)]
    person: Option<Uuid>,
}

/// GET /workspaces/{id}/compliance/export/estimate?person=: sizes in bytes.
pub async fn estimate(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(q): Query<EstimateQuery>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let r = sqlx::query(
        "select
           (select coalesce(sum(pg_column_size(m.content) + pg_column_size(m.parts)), 0)::int8 from messages m join conversations c on c.id = m.conversation_id
             where c.workspace_id = $1 and ($2::uuid is null or c.user_id = $2)) as tasks,
           (select coalesce(sum(pg_column_size(a.*)), 0)::int8 from audit_logs a where a.workspace_id = $1 and ($2::uuid is null or a.user_id = $2)) as audit,
           (select count(*) * 200 from workspace_members where workspace_id = $1)::int8 as people,
           (select coalesce(sum(pg_column_size(p.value)), 0)::int8 + 2000 from policies p where p.workspace_id = $1) as policies,
           (select count(*) * 120 from runs where workspace_id = $1 and ($2::uuid is null or user_id = $2))::int8 as usage",
    )
    .bind(ws)
    .bind(q.person)
    .fetch_one(&state.db)
    .await?;
    let sizes = json!({
        "tasks": r.try_get::<i64, _>("tasks")?, "audit": r.try_get::<i64, _>("audit")?, "people": r.try_get::<i64, _>("people")?,
        "policies": r.try_get::<i64, _>("policies")?, "usage": r.try_get::<i64, _>("usage")?, "automations": 1000,
    });
    let total: i64 = PARTS.iter().map(|p| sizes[p].as_i64().unwrap_or(0)).sum();
    Ok(Json(json!({ "sizes": sizes, "total": total })))
}

#[derive(Deserialize)]
pub struct ExportBody {
    /// workspace or person.
    scope: String,
    #[serde(default)]
    person: Option<Uuid>,
    include: Vec<String>,
    /// json (JSON and CSV) or csv (CSV only).
    format: String,
}

/// POST /workspaces/{id}/compliance/exports: builds the export in the
/// background; secrets are replaced by "[sealed]".
pub async fn start_export(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<ExportBody>) -> AppResult<Json<Value>> {
    let (auth, m) = admin(&state, &headers, ws).await?;
    m.require(Perm::AuditExport)?;
    if b.include.is_empty() {
        return Err(AppError::BadRequest("Pick at least one thing to include.".into()));
    }
    if b.include.iter().any(|i| !PARTS.contains(&i.as_str())) || !matches!(b.format.as_str(), "json" | "csv") || !matches!(b.scope.as_str(), "workspace" | "person") {
        return Err(AppError::BadRequest("Pick what to export from the list.".into()));
    }
    if b.scope == "person" && b.person.is_none() {
        return Err(AppError::BadRequest("Pick whose data to export.".into()));
    }
    let id = Uuid::now_v7();
    sqlx::query("insert into compliance_exports (id, workspace_id, scope, user_id, include, format, requested_by) values ($1, $2, $3, $4, $5, $6, $7)")
        .bind(id)
        .bind(ws)
        .bind(&b.scope)
        .bind(b.person)
        .bind(&b.include)
        .bind(&b.format)
        .bind(auth.user_id)
        .execute(&state.db)
        .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "compliance.export_started").workspace(ws).target("export", id, None).after(json!({ "scope": b.scope, "include": b.include, "format": b.format })).req(&headers)).await?;
    let st = state.clone();
    tokio::spawn(async move {
        if let Err(e) = build_export(&st, ws, id).await {
            tracing::warn!(export = %id, "export failed: {e}");
            let _ = sqlx::query("update compliance_exports set status = 'failed', error = $2 where id = $1").bind(id).bind(e.to_string()).execute(&st.db).await;
        }
    });
    Ok(Json(json!({ "id": id, "status": "queued" })))
}

/// GET /workspaces/{id}/compliance/exports/{eid}: progress, then the
/// one-time link once (it is shown only to whoever asked, once).
pub async fn export_status(State(state): State<AppState>, headers: HeaderMap, Path((ws, eid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let r = sqlx::query("select status, step, file_name, bytes, link_expires_at, used_at, error, requested_by from compliance_exports where id = $1 and workspace_id = $2")
        .bind(eid)
        .bind(ws)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such export".into()))?;
    let status: String = r.try_get("status")?;
    // The link's token is made when someone who asked for it first sees it ready.
    let mut link = Value::Null;
    if status == "ready" && r.try_get::<Option<Uuid>, _>("requested_by")? == Some(auth.user_id) {
        let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let n = sqlx::query("update compliance_exports set token_hash = $2 where id = $1 and token_hash is null").bind(eid).bind(hash(&token)).execute(&state.db).await?.rows_affected();
        if n == 1 {
            link = json!(format!("/exports/{token}"));
        }
    }
    Ok(Json(json!({
        "id": eid, "status": status, "step": r.try_get::<i32, _>("step")?, "file": r.try_get::<Option<String>, _>("file_name")?, "bytes": r.try_get::<Option<i64>, _>("bytes")?,
        "expiresAt": r.try_get::<Option<DateTime<Utc>>, _>("link_expires_at")?, "usedAt": r.try_get::<Option<DateTime<Utc>>, _>("used_at")?, "error": r.try_get::<Option<String>, _>("error")?,
        "link": link,
    })))
}

/// GET /exports/{token}: the file, once, within 24 hours.
pub async fn download(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<Response> {
    let r = sqlx::query(
        "update compliance_exports set status = 'used', used_at = now() where token_hash = $1 and status = 'ready' and link_expires_at > now()
         returning id, workspace_id, file_name, requested_by",
    )
    .bind(hash(&token))
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("This link has been used or has expired.".into()))?;
    let id: Uuid = r.try_get("id")?;
    let name: String = r.try_get::<Option<String>, _>("file_name")?.unwrap_or_else(|| "export.zip".into());
    let path = export_dir().join(format!("{id}.zip"));
    let file = tokio::fs::File::open(&path).await.map_err(|_| AppError::NotFound("The export file is gone.".into()))?;
    let len = file.metadata().await.map(|m| m.len()).unwrap_or(0);
    audit::write(&state.db, Audit::new(audit::Actor::Person, r.try_get("requested_by")?, "compliance.export_downloaded").workspace(r.try_get("workspace_id")?).target("export", id, Some(&name))).await?;
    let body = Body::from_stream(tokio_util::io::ReaderStream::new(file));
    let mut res = body.into_response();
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/zip"));
    h.insert(header::CONTENT_LENGTH, HeaderValue::from(len));
    if let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{name}\"")) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(res)
}

/// A ZIP archive with stored (uncompressed) entries, per PKWARE's APPNOTE:
/// a local header before each file, then the central directory.
pub struct Zip<W: std::io::Write> {
    out: W,
    offset: u32,
    entries: Vec<(String, u32, u32, u32)>,
}

pub fn crc32(data: &[u8]) -> u32 {
    static TABLE: std::sync::LazyLock<[u32; 256]> = std::sync::LazyLock::new(|| {
        let mut t = [0u32; 256];
        for (i, slot) in t.iter_mut().enumerate() {
            let mut c = i as u32;
            for _ in 0..8 {
                c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
            }
            *slot = c;
        }
        t
    });
    let mut c = !0u32;
    for b in data {
        c = TABLE[((c ^ *b as u32) & 0xff) as usize] ^ (c >> 8);
    }
    !c
}

impl<W: std::io::Write> Zip<W> {
    pub fn new(out: W) -> Self {
        Zip { out, offset: 0, entries: Vec::new() }
    }

    pub fn add(&mut self, name: &str, data: &[u8]) -> std::io::Result<()> {
        let size = u32::try_from(data.len()).map_err(|_| std::io::Error::other("a file in the export is over 4 GB"))?;
        let crc = crc32(data);
        let n = name.as_bytes();
        let mut h = Vec::with_capacity(30 + n.len());
        h.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        h.extend_from_slice(&20u16.to_le_bytes()); // version needed
        h.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 names
        h.extend_from_slice(&0u16.to_le_bytes()); // stored
        h.extend_from_slice(&0u16.to_le_bytes()); // time
        h.extend_from_slice(&0x21u16.to_le_bytes()); // date: 1980-01-01
        h.extend_from_slice(&crc.to_le_bytes());
        h.extend_from_slice(&size.to_le_bytes());
        h.extend_from_slice(&size.to_le_bytes());
        h.extend_from_slice(&(n.len() as u16).to_le_bytes());
        h.extend_from_slice(&0u16.to_le_bytes());
        h.extend_from_slice(n);
        self.out.write_all(&h)?;
        self.out.write_all(data)?;
        self.entries.push((name.to_owned(), crc, size, self.offset));
        self.offset = self.offset.checked_add(h.len() as u32 + size).ok_or_else(|| std::io::Error::other("the export is over 4 GB"))?;
        Ok(())
    }

    pub fn finish(mut self) -> std::io::Result<W> {
        let start = self.offset;
        let mut size = 0u32;
        for (name, crc, len, off) in &self.entries {
            let n = name.as_bytes();
            let mut c = Vec::with_capacity(46 + n.len());
            c.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
            c.extend_from_slice(&20u16.to_le_bytes()); // made by
            c.extend_from_slice(&20u16.to_le_bytes()); // needed
            c.extend_from_slice(&0x0800u16.to_le_bytes());
            c.extend_from_slice(&0u16.to_le_bytes());
            c.extend_from_slice(&0u16.to_le_bytes());
            c.extend_from_slice(&0x21u16.to_le_bytes());
            c.extend_from_slice(&crc.to_le_bytes());
            c.extend_from_slice(&len.to_le_bytes());
            c.extend_from_slice(&len.to_le_bytes());
            c.extend_from_slice(&(n.len() as u16).to_le_bytes());
            c.extend_from_slice(&[0u8; 8]); // extra, comment, disk start, internal attributes
            c.extend_from_slice(&0u32.to_le_bytes()); // external attributes
            c.extend_from_slice(&off.to_le_bytes());
            c.extend_from_slice(n);
            self.out.write_all(&c)?;
            size += c.len() as u32;
        }
        let count = self.entries.len() as u16;
        let mut e = Vec::with_capacity(22);
        e.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
        e.extend_from_slice(&[0u8; 4]);
        e.extend_from_slice(&count.to_le_bytes());
        e.extend_from_slice(&count.to_le_bytes());
        e.extend_from_slice(&size.to_le_bytes());
        e.extend_from_slice(&start.to_le_bytes());
        e.extend_from_slice(&0u16.to_le_bytes());
        self.out.write_all(&e)?;
        self.out.flush()?;
        Ok(self.out)
    }
}

fn csv_cell(s: &str) -> String {
    if s.contains([',', '"', '\n', '\r']) { format!("\"{}\"", s.replace('"', "\"\"")) } else { s.to_owned() }
}

pub fn csv_row(cells: &[&str]) -> String {
    let mut s = cells.iter().map(|c| csv_cell(c)).collect::<Vec<_>>().join(",");
    s.push('\n');
    s
}

fn csv(name: &str, body: String) -> Response {
    let mut res = body.into_response();
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/csv; charset=utf-8"));
    if let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{name}\"")) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    res
}

async fn step(state: &AppState, id: Uuid, n: i32) -> AppResult<()> {
    sqlx::query("update compliance_exports set status = 'running', step = $2 where id = $1").bind(id).bind(n).execute(&state.db).await?;
    Ok(())
}

/// Gathers the parts asked for, takes secret values out, packs one ZIP on
/// disk and opens a 24-hour window for its single-use link.
pub async fn build_export(state: &AppState, ws: Uuid, id: Uuid) -> AppResult<()> {
    let e = sqlx::query("select scope, user_id, include, format from compliance_exports where id = $1").bind(id).fetch_one(&state.db).await?;
    let person: Option<Uuid> = e.try_get("user_id")?;
    let include: Vec<String> = e.try_get("include")?;
    let json_too = e.try_get::<String, _>("format")? == "json";
    step(state, id, 1).await?;
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    if include.iter().any(|i| i == "tasks") {
        let rows = sqlx::query(
            "select c.id, c.title, c.repo, c.created_at, m.role, m.content, m.created_at as said_at from conversations c join messages m on m.conversation_id = c.id
              where c.workspace_id = $1 and ($2::uuid is null or c.user_id = $2) order by c.created_at, m.created_at",
        )
        .bind(ws)
        .bind(person)
        .fetch_all(&state.db)
        .await?;
        let mut out = csv_row(&["task", "title", "repo", "role", "said at", "text"]);
        let mut list = Vec::new();
        for r in &rows {
            let text: String = r.try_get("content")?;
            let id: Uuid = r.try_get("id")?;
            let title: String = r.try_get("title")?;
            let repo: Option<String> = r.try_get("repo")?;
            let role: String = r.try_get("role")?;
            let at: DateTime<Utc> = r.try_get("said_at")?;
            out.push_str(&csv_row(&[&id.to_string(), &title, repo.as_deref().unwrap_or(""), &role, &at.to_rfc3339(), &text]));
            if json_too {
                list.push(json!({ "task": id, "title": title, "repo": repo, "role": role, "at": at, "text": text }));
            }
        }
        files.push(("tasks.csv".into(), out.into_bytes()));
        if json_too {
            files.push(("tasks.json".into(), serde_json::to_vec_pretty(&list).unwrap_or_default()));
        }
    }
    if include.iter().any(|i| i == "audit") {
        let rows = sqlx::query(
            "select a.created_at, a.action, a.actor_kind, coalesce(a.actor_label, u.display_name, u.email) as actor, a.target_label, a.repo, a.outcome, a.reason
               from audit_logs a left join users u on u.id = a.user_id where a.workspace_id = $1 and ($2::uuid is null or a.user_id = $2) order by a.created_at",
        )
        .bind(ws)
        .bind(person)
        .fetch_all(&state.db)
        .await?;
        let mut out = csv_row(&["when", "action", "actor kind", "actor", "target", "repo", "outcome", "reason"]);
        for r in &rows {
            out.push_str(&csv_row(&[
                &r.try_get::<DateTime<Utc>, _>("created_at")?.to_rfc3339(),
                &r.try_get::<String, _>("action")?,
                &r.try_get::<String, _>("actor_kind")?,
                &r.try_get::<Option<String>, _>("actor")?.unwrap_or_default(),
                &r.try_get::<Option<String>, _>("target_label")?.unwrap_or_default(),
                &r.try_get::<Option<String>, _>("repo")?.unwrap_or_default(),
                &r.try_get::<Option<String>, _>("outcome")?.unwrap_or_default(),
                &r.try_get::<Option<String>, _>("reason")?.unwrap_or_default(),
            ]));
        }
        files.push(("audit-log.csv".into(), out.into_bytes()));
    }
    if include.iter().any(|i| i == "people") {
        files.push(("members.csv".into(), access_review(state, ws).await?.into_bytes()));
    }
    if include.iter().any(|i| i == "policies") {
        let pol = super::policy::load(&state.db, ws).await?;
        let v = json!({ "version": pol.version, "workspace": pol.ws, "review": pol.review, "groups": pol.groups.iter().map(|g| json!({ "name": g.name, "rules": g.own })).collect::<Vec<_>>() });
        let mut out = csv_row(&["scope", "rule", "value"]);
        for (k, val) in &pol.ws {
            out.push_str(&csv_row(&["Workspace", k, &val.to_string()]));
        }
        for g in &pol.groups {
            for (k, val) in &g.own {
                out.push_str(&csv_row(&[&g.name, k, &val.to_string()]));
            }
        }
        files.push(("policies.csv".into(), out.into_bytes()));
        if json_too {
            files.push(("policies.json".into(), serde_json::to_vec_pretty(&v).unwrap_or_default()));
        }
    }
    if include.iter().any(|i| i == "usage") {
        let rows = sqlx::query(
            "select r.id, r.created_at, coalesce(nullif(u.display_name, ''), u.email) as who, c.repo, r.status,
                    extract(epoch from coalesce(r.completed_at, r.updated_at) - r.started_at)::float8 / 3600.0 as hours
               from runs r join users u on u.id = r.user_id join conversations c on c.id = r.conversation_id
              where r.workspace_id = $1 and ($2::uuid is null or r.user_id = $2) and r.started_at is not null order by r.created_at",
        )
        .bind(ws)
        .bind(person)
        .fetch_all(&state.db)
        .await?;
        let mut out = csv_row(&["run", "started", "by", "repo", "status", "hours"]);
        for r in &rows {
            out.push_str(&csv_row(&[
                &r.try_get::<Uuid, _>("id")?.to_string(),
                &r.try_get::<DateTime<Utc>, _>("created_at")?.to_rfc3339(),
                &r.try_get::<String, _>("who")?,
                &r.try_get::<Option<String>, _>("repo")?.unwrap_or_default(),
                &r.try_get::<String, _>("status")?,
                &format!("{:.3}", r.try_get::<Option<f64>, _>("hours")?.unwrap_or(0.0)),
            ]));
        }
        files.push(("usage.csv".into(), out.into_bytes()));
        let inv = sqlx::query("select number, period, seats, total_cents, status from invoices where workspace_id = $1 order by period").bind(ws).fetch_all(&state.db).await?;
        let mut out = csv_row(&["number", "period", "seats", "total", "status"]);
        for r in &inv {
            out.push_str(&csv_row(&[
                &r.try_get::<String, _>("number")?,
                &r.try_get::<NaiveDate, _>("period")?.to_string(),
                &r.try_get::<i32, _>("seats")?.to_string(),
                &format!("{:.2}", r.try_get::<i32, _>("total_cents")? as f64 / 100.0),
                &r.try_get::<String, _>("status")?,
            ]));
        }
        files.push(("invoices.csv".into(), out.into_bytes()));
    }
    if include.iter().any(|i| i == "automations") {
        // Automations live in their own table once that page has one.
        let has: bool = sqlx::query_scalar("select to_regclass('public.automations') is not null").fetch_one(&state.db).await?;
        let mut out = String::from("name,detail\n");
        if has {
            let rows = sqlx::query("select to_jsonb(a.*) as row from automations a where a.workspace_id = $1").bind(ws).fetch_all(&state.db).await.unwrap_or_default();
            for r in &rows {
                let v: Value = r.try_get("row")?;
                out.push_str(&csv_row(&[v["name"].as_str().unwrap_or(""), &v.to_string()]));
            }
        }
        files.push(("automations.csv".into(), out.into_bytes()));
    }
    step(state, id, 2).await?;
    // Secret values never leave: keys and tokens become [sealed].
    for (_, data) in files.iter_mut() {
        if let Ok(text) = std::str::from_utf8(data) {
            if let std::borrow::Cow::Owned(o) = crate::agent::redact::text(None, text) {
                *data = o.into_bytes();
            }
        }
    }
    step(state, id, 3).await?;
    let dir = export_dir();
    tokio::fs::create_dir_all(&dir).await.map_err(|e| AppError::Internal(format!("export folder: {e}")))?;
    let path = dir.join(format!("{id}.zip"));
    let bytes = tokio::task::spawn_blocking(move || -> std::io::Result<u64> {
        let f = std::io::BufWriter::new(std::fs::File::create(&path)?);
        let mut z = Zip::new(f);
        for (name, data) in &files {
            z.add(name, data)?;
        }
        let w = z.finish()?;
        let f = w.into_inner().map_err(|e| e.into_error())?;
        f.sync_all()?;
        Ok(f.metadata()?.len())
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
    .map_err(|e| AppError::Internal(format!("writing the export: {e}")))?;
    step(state, id, 4).await?;
    let name: String = sqlx::query_scalar("select coalesce(slug, lower(regexp_replace(name, '[^A-Za-z0-9]+', '-', 'g'))) from workspaces where id = $1").bind(ws).fetch_one(&state.db).await?;
    sqlx::query("update compliance_exports set status = 'ready', bytes = $2, file_name = $3, link_expires_at = now() + interval '24 hours' where id = $1")
        .bind(id)
        .bind(bytes as i64)
        .bind(format!("{name}-export-{}.zip", Utc::now().date_naive()))
        .execute(&state.db)
        .await?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

async fn access_review(state: &AppState, ws: Uuid) -> AppResult<String> {
    let rows = sqlx::query(
        "select coalesce(nullif(u.display_name, ''), u.email) as name, u.email, m.role, m.status, u.password_hash is not null as pw,
                coalesce((select string_agg(g.name, '; ' order by g.name) from group_members gm join groups g on g.id = gm.group_id where g.workspace_id = m.workspace_id and gm.user_id = u.id), '') as groups,
                coalesce((select array_agg(distinct o.provider) from oauth_accounts o where o.user_id = u.id), '{}') as providers
           from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.status <> 'removed' and not u.is_service
          order by lower(coalesce(nullif(u.display_name, ''), u.email))",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let sso: bool = sqlx::query_scalar("select exists (select 1 from sso_connections where workspace_id = $1 and enabled)").bind(ws).fetch_one(&state.db).await.unwrap_or(false);
    let mut out = csv_row(&["name", "email", "role", "groups", "signs in with", "status"]);
    for r in &rows {
        let providers: Vec<String> = r.try_get("providers")?;
        let how = if sso {
            "Single sign-on"
        } else if providers.iter().any(|p| p == "google") {
            "Google"
        } else if r.try_get::<bool, _>("pw")? {
            "Password"
        } else if providers.iter().any(|p| p.starts_with("github")) {
            "GitHub"
        } else {
            "Password"
        };
        out.push_str(&csv_row(&[&r.try_get::<String, _>("name")?, &r.try_get::<String, _>("email")?, &r.try_get::<String, _>("role")?, &r.try_get::<String, _>("groups")?, how, &r.try_get::<String, _>("status")?]));
    }
    Ok(out)
}

/// GET /workspaces/{id}/compliance/reports/{name}.csv: access-review,
/// audit-summary, data-inventory or deletion-log, from live data.
pub async fn report(State(state): State<AppState>, headers: HeaderMap, Path((ws, name)): Path<(Uuid, String)>) -> AppResult<Response> {
    admin(&state, &headers, ws).await?;
    let base = name.trim_end_matches(".csv");
    let slug: String = sqlx::query_scalar("select coalesce(slug, 'workspace') from workspaces where id = $1").bind(ws).fetch_one(&state.db).await?;
    let today = Utc::now().date_naive();
    let body = match base {
        "access-review" => access_review(&state, ws).await?,
        "audit-summary" => {
            let rows = sqlx::query(
                "select to_char(date_trunc('month', created_at), 'YYYY-MM') as month,
                        count(*) filter (where action like 'auth.%' or action like 'session.%') as signins,
                        count(*) filter (where action like 'member.role%' or action like 'role.%') as roles,
                        count(*) filter (where action like 'policy.%') as policies,
                        count(*) filter (where action like 'provider.%' or action like 'token.%' or action like 'service_account.%' or action like 'key.%') as keys
                   from audit_logs where workspace_id = $1 and created_at >= date_trunc('month', now()) - interval '11 months' group by 1 order by 1",
            )
            .bind(ws)
            .fetch_all(&state.db)
            .await?;
            let mut out = csv_row(&["month", "sign-ins", "role changes", "policy changes", "keys and tokens"]);
            for r in &rows {
                out.push_str(&csv_row(&[
                    &r.try_get::<String, _>("month")?,
                    &r.try_get::<i64, _>("signins")?.to_string(),
                    &r.try_get::<i64, _>("roles")?.to_string(),
                    &r.try_get::<i64, _>("policies")?.to_string(),
                    &r.try_get::<i64, _>("keys")?.to_string(),
                ]));
            }
            out
        }
        "data-inventory" => {
            let pol = super::policy::load(&state.db, ws).await?;
            let days = pol.ws.get("retention").and_then(Value::as_str).unwrap_or("90").to_owned();
            let narrower: Vec<String> = pol.groups.iter().filter_map(|g| g.own.get("retention").and_then(Value::as_str).map(|v| format!("{} for {}", v, g.name))).collect();
            let mut out = csv_row(&["what", "kept", "notes"]);
            out.push_str(&csv_row(&["Task transcripts and logs", &format!("{days} days"), &if narrower.is_empty() { "Workspace rule".to_owned() } else { format!("{} days", narrower.join(", ")) }]));
            out.push_str(&csv_row(&["Sandboxes", "Until the task ends", "Wiped after the pull request"]));
            out.push_str(&csv_row(&["Audit log", "1 year", "Every action by people and agents"]));
            out.push_str(&csv_row(&["Exports", "7 days", "Single-use link, 24 hours"]));
            out.push_str(&csv_row(&["Repository secrets", "Until removed", "Never exported, only their names"]));
            out.push_str(&csv_row(&["Diffs", "With the pull request in GitHub", "Kept by GitHub"]));
            out.push_str(&csv_row(&["Invoices", "As long as tax law asks", ""]));
            let holds: i64 = sqlx::query_scalar("select count(*) from legal_holds where workspace_id = $1 and lifted_at is null").bind(ws).fetch_one(&state.db).await?;
            if holds > 0 {
                out.push_str(&csv_row(&["Data under legal holds", "Until lifted", &format!("{holds} holds in force")]));
            }
            out
        }
        "deletion-log" => {
            let mut out = csv_row(&["kind", "who or what", "date", "status", "receipt or matter"]);
            let reqs = sqlx::query("select who, received_on, status, receipt, done_at from deletion_requests where workspace_id = $1 order by created_at").bind(ws).fetch_all(&state.db).await?;
            for r in &reqs {
                let done: Option<DateTime<Utc>> = r.try_get("done_at")?;
                out.push_str(&csv_row(&[
                    "Deletion request",
                    &r.try_get::<String, _>("who")?,
                    &done.map(|d| d.date_naive()).unwrap_or(r.try_get::<NaiveDate, _>("received_on")?).to_string(),
                    &r.try_get::<String, _>("status")?,
                    &r.try_get::<Option<String>, _>("receipt")?.unwrap_or_default(),
                ]));
            }
            let holds = sqlx::query("select subject, matter, created_at, lifted_at from legal_holds where workspace_id = $1 order by created_at").bind(ws).fetch_all(&state.db).await?;
            for h in &holds {
                let lifted: Option<DateTime<Utc>> = h.try_get("lifted_at")?;
                out.push_str(&csv_row(&[
                    "Legal hold",
                    &h.try_get::<String, _>("subject")?,
                    &h.try_get::<DateTime<Utc>, _>("created_at")?.date_naive().to_string(),
                    if lifted.is_some() { "lifted" } else { "in force" },
                    &h.try_get::<String, _>("matter")?,
                ]));
            }
            out
        }
        _ => return Err(AppError::NotFound("no such report".into())),
    };
    Ok(csv(&format!("{base}-{slug}-{today}.csv"), body))
}

// ---------------------------------------------------------------------------
// Jobs: expired links, old exports, hold reminders
// ---------------------------------------------------------------------------

pub async fn tidy(state: &AppState) -> AppResult<()> {
    sqlx::query("update compliance_exports set status = 'expired' where status = 'ready' and link_expires_at < now()").execute(&state.db).await?;
    // Export files are kept 7 days.
    let old: Vec<Uuid> = sqlx::query_scalar("select id from compliance_exports where created_at < now() - interval '7 days' and bytes is not null").fetch_all(&state.db).await?;
    for id in old {
        let _ = tokio::fs::remove_file(export_dir().join(format!("{id}.zip"))).await;
        sqlx::query("update compliance_exports set bytes = null, status = case when status in ('ready', 'used') then 'expired' else status end where id = $1").bind(id).execute(&state.db).await?;
    }
    // Holds due for a look: the person who placed it is reminded. It never lifts on its own.
    let due = sqlx::query("update legal_holds set reminded_at = now() where lifted_at is null and review_on <= current_date and reminded_at is null returning id, workspace_id, placed_by, subject, matter")
        .fetch_all(&state.db)
        .await?;
    for h in due {
        let ws: Uuid = h.try_get("workspace_id")?;
        let subject: String = h.try_get("subject")?;
        let matter: String = h.try_get("matter")?;
        let body = format!("The legal hold on {subject} ({matter}) is due for review. It stays in force until you lift it.");
        if let Some(by) = h.try_get::<Option<Uuid>, _>("placed_by")? {
            let _ = super::board::notify(state, ws, by, "alert", None, None, &body, json!([{ "label": "Open compliance", "say": null, "to": "/admin/compliance" }])).await;
            if let Some(email) = sqlx::query_scalar::<_, String>("select email from users where id = $1").bind(by).fetch_optional(&state.db).await? {
                let link = format!("{}/admin/compliance", state.config.web_origin);
                let _ = state.mailer.send(&state.db, crate::email::simple("hold_review", &email, "A legal hold is due for review".into(), &[body], ("Open compliance", &link), Some(ws))).await;
            }
        }
    }
    Ok(())
}

pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(900));
        loop {
            tick.tick().await;
            if let Err(err) = tidy(&state).await {
                tracing::warn!("compliance tidy failed: {err}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clocks_stop_and_add_back() {
        let r = NaiveDate::from_ymd_opt(2026, 12, 2).unwrap();
        assert_eq!(due(r, 30, 0), NaiveDate::from_ymd_opt(2027, 1, 1).unwrap());
        assert_eq!(due(r, 30, 5), NaiveDate::from_ymd_opt(2027, 1, 6).unwrap());
        let t = Utc::now();
        assert_eq!(pause_days(t - chrono::Duration::hours(1), t), 1);
        assert_eq!(pause_days(t - chrono::Duration::days(3), t), 3);
    }

    #[test]
    fn zip_files_open() {
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
        let mut z = Zip::new(Vec::new());
        z.add("a.csv", b"x,y\n1,2\n").unwrap();
        z.add("b.json", b"{}").unwrap();
        let out = z.finish().unwrap();
        assert_eq!(&out[..4], &[0x50, 0x4b, 0x03, 0x04]);
        let eocd = &out[out.len() - 22..];
        assert_eq!(&eocd[..4], &[0x50, 0x4b, 0x05, 0x06]);
        assert_eq!(u16::from_le_bytes([eocd[10], eocd[11]]), 2);
        assert_eq!(csv_row(&["a,b", "c\"d", "e"]), "\"a,b\",\"c\"\"d\",e\n");
    }
}

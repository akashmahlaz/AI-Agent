//! Settings: the workspace's usage this month and last (from its runs),
//! and the danger zone: pause every agent, export the workspace, and delete
//! it with 14 days to undo. Owners only for the danger zone; usage needs the
//! usage permission.

use std::collections::HashMap;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use chrono::{Datelike, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::credits::num;

use super::{
    audit::{self, Audit},
    error::{AppError, AppResult},
    perm::{self, Kind, Perm},
};
use crate::state::AppState;

/// Days a deleted workspace can still be restored.
pub const RESTORE_DAYS: i32 = 14;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/me/usage", get(usage))
        .route("/workspaces/{id}/danger", get(danger_state))
        .route("/workspaces/{id}/pause", post(pause))
        .route("/workspaces/{id}/resume", post(resume))
        .route("/workspaces/{id}/export", get(export))
        .route("/workspaces/{id}/delete", post(delete))
        .route("/workspaces/{id}/restore", post(restore))
}

async fn owner(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(Uuid, perm::Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require(Perm::Ownership)?;
    Ok((auth.user_id, m))
}

/// GET /workspaces/{id}/danger: paused or not, and when deletion is due.
pub async fn danger_state(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    perm::member(&state.db, ws, auth.user_id).await?;
    let r = sqlx::query("select paused_at, deletion_scheduled_at from workspaces where id = $1").bind(ws).fetch_one(&state.db).await?;
    Ok(Json(json!({ "pausedAt": r.try_get::<Option<chrono::DateTime<Utc>>, _>("paused_at")?, "deleteOn": r.try_get::<Option<chrono::DateTime<Utc>>, _>("deletion_scheduled_at")? })))
}

/// Refuses a new run while its workspace is paused or being deleted.
pub async fn refuse_if_paused(state: &AppState, user: Uuid, conversation: Option<Uuid>) -> AppResult<()> {
    let ws = match conversation {
        Some(id) => sqlx::query_scalar::<_, Option<Uuid>>("select workspace_id from conversations where id = $1").bind(id).fetch_optional(&state.db).await?.flatten(),
        None => Some(perm::current_workspace(state, user).await?),
    };
    let Some(ws) = ws else { return Ok(()) };
    let r = sqlx::query("select paused_at is not null as paused, deletion_scheduled_at is not null as deleting from workspaces where id = $1").bind(ws).fetch_optional(&state.db).await?;
    if let Some(r) = r {
        if r.try_get::<bool, _>("deleting")? {
            return Err(AppError::Detail(StatusCode::CONFLICT, "workspace_deleting", "This workspace is set to be deleted. Its owner can undo that in Settings.".into(), json!({})));
        }
        if r.try_get::<bool, _>("paused")? {
            return Err(AppError::Detail(StatusCode::CONFLICT, "workspace_paused", "Agents are paused in this workspace. Its owner can resume them in Settings.".into(), json!({})));
        }
    }
    Ok(())
}

/// Stops every running run in a workspace; their work so far is kept.
async fn stop_runs(state: &AppState, ws: Uuid) -> AppResult<usize> {
    let ids: Vec<Uuid> = sqlx::query_scalar("select id from runs where workspace_id = $1 and status in ('queued', 'running', 'paused')").bind(ws).fetch_all(&state.db).await?;
    for id in &ids {
        if let Some(h) = state.agents.get(id) {
            h.cancel();
        }
        state.agents.remove(id);
    }
    sqlx::query("update runs set status = 'cancelled', completed_at = now(), updated_at = now() where id = any($1) and status in ('queued', 'running', 'paused')").bind(&ids).execute(&state.db).await?;
    Ok(ids.len())
}

/// POST /workspaces/{id}/pause: running tasks stop and keep their work;
/// nobody starts a new one until it's resumed.
pub async fn pause(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (by, _) = owner(&state, &headers, ws).await?;
    sqlx::query("update workspaces set paused_at = coalesce(paused_at, now()), paused_by = $2 where id = $1").bind(ws).bind(by).execute(&state.db).await?;
    let stopped = stop_runs(&state, ws).await?;
    audit::write(&state.db, Audit::person(by, "workspace.paused").workspace(ws).after(json!({ "stopped": stopped })).req(&headers)).await?;
    Ok(Json(json!({ "paused": true, "stopped": stopped })))
}

pub async fn resume(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (by, _) = owner(&state, &headers, ws).await?;
    sqlx::query("update workspaces set paused_at = null, paused_by = null where id = $1").bind(ws).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(by, "workspace.resumed").workspace(ws).req(&headers)).await?;
    Ok(Json(json!({ "paused": false })))
}

/// GET /workspaces/{id}/export: tasks, conversations, members, groups and
/// settings as one JSON file. Keys and secrets are never in it.
pub async fn export(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Response> {
    let (by, _) = owner(&state, &headers, ws).await?;
    super::limit::check(&[(&format!("ws-export:{ws}"), 5, std::time::Duration::from_secs(3600))])?;
    let db = &state.db;
    let w = sqlx::query("select name, kind, slug, plan, created_at, rules from workspaces where id = $1").bind(ws).fetch_one(db).await?;
    let members = sqlx::query("select u.email, u.display_name, m.role, m.status, m.joined_at from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1").bind(ws).fetch_all(db).await?;
    let groups = sqlx::query("select id, name from groups where workspace_id = $1").bind(ws).fetch_all(db).await.unwrap_or_default();
    let convs = sqlx::query("select c.id, c.title, c.repo, c.branch, c.work_branch, c.pr_url, c.created_at, u.email from conversations c join users u on u.id = c.user_id where c.workspace_id = $1 order by c.created_at").bind(ws).fetch_all(db).await?;
    let ids: Vec<Uuid> = convs.iter().filter_map(|r| r.try_get("id").ok()).collect();
    let msgs = sqlx::query("select conversation_id, role, content, created_at from messages where conversation_id = any($1) order by created_at").bind(&ids).fetch_all(db).await?;
    let runs = sqlx::query("select conversation_id, status, agent_role, started_at, completed_at from runs where workspace_id = $1 order by created_at").bind(ws).fetch_all(db).await?;
    let s = |r: &sqlx::postgres::PgRow, c: &str| r.try_get::<Option<String>, _>(c).ok().flatten();
    let t = |r: &sqlx::postgres::PgRow, c: &str| r.try_get::<Option<chrono::DateTime<Utc>>, _>(c).ok().flatten();
    fn of(rows: &[sqlx::postgres::PgRow], id: Uuid) -> Vec<&sqlx::postgres::PgRow> {
        rows.iter().filter(|r| r.try_get::<Uuid, _>("conversation_id").map(|c| c == id).unwrap_or(false)).collect()
    }
    let tasks: Vec<Value> = convs
        .iter()
        .map(|c| {
            let id: Uuid = c.try_get("id").unwrap_or_default();
            json!({
                "id": id, "title": s(c, "title"), "startedBy": s(c, "email"), "repo": s(c, "repo"), "branch": s(c, "branch"), "workBranch": s(c, "work_branch"), "pullRequest": s(c, "pr_url"), "createdAt": t(c, "created_at"),
                "messages": of(&msgs, id).iter().map(|m| json!({ "role": s(m, "role"), "content": s(m, "content"), "at": t(m, "created_at") })).collect::<Vec<_>>(),
                "runs": of(&runs, id).iter().map(|r| json!({ "status": s(r, "status"), "agent": s(r, "agent_role"), "startedAt": t(r, "started_at"), "completedAt": t(r, "completed_at") })).collect::<Vec<_>>(),
            })
        })
        .collect();
    let body = json!({
        "exportedAt": Utc::now(),
        "workspace": { "name": s(&w, "name"), "kind": s(&w, "kind"), "slug": s(&w, "slug"), "plan": s(&w, "plan"), "createdAt": t(&w, "created_at"), "rules": w.try_get::<Value, _>("rules").unwrap_or(Value::Null) },
        "members": members.iter().map(|m| json!({ "email": s(m, "email"), "name": s(m, "display_name"), "role": s(m, "role"), "status": s(m, "status"), "joinedAt": t(m, "joined_at") })).collect::<Vec<_>>(),
        "groups": groups.iter().map(|g| json!({ "name": s(g, "name") })).collect::<Vec<_>>(),
        "tasks": tasks,
        "note": "Keys, tokens and secrets are never included.",
    });
    audit::write(&state.db, Audit::person(by, "workspace.exported").workspace(ws).after(json!({ "tasks": ids.len() })).req(&headers)).await?;
    let mut res = Json(body).into_response();
    if let Ok(v) = HeaderValue::from_str("attachment; filename=\"workspace-export.json\"") {
        res.headers_mut().insert(header::CONTENT_DISPOSITION, v);
    }
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(res)
}

#[derive(Deserialize)]
pub struct DeleteBody {
    /// "delete <name>", typed again.
    confirm: String,
}

/// POST /workspaces/{id}/delete: a team workspace is deleted after 14 days;
/// agents stop now and every member is told. A personal workspace goes with
/// its account (POST /account/delete).
pub async fn delete(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<DeleteBody>) -> AppResult<Json<Value>> {
    let (by, m) = owner(&state, &headers, ws).await?;
    if m.kind == Kind::Personal {
        return Err(AppError::BadRequest("Your personal workspace goes when you close your account.".into()));
    }
    let name: String = sqlx::query_scalar("select coalesce(slug, name) from workspaces where id = $1").bind(ws).fetch_one(&state.db).await?;
    if b.confirm.trim().to_lowercase() != format!("delete {}", name.to_lowercase()) {
        return Err(AppError::BadRequest(format!("Type delete {name} to confirm.")));
    }
    let at: chrono::DateTime<Utc> = sqlx::query_scalar("update workspaces set deletion_scheduled_at = now() + make_interval(days => $2) where id = $1 returning deletion_scheduled_at")
        .bind(ws)
        .bind(RESTORE_DAYS)
        .fetch_one(&state.db)
        .await?;
    stop_runs(&state, ws).await?;
    let emails: Vec<String> = sqlx::query_scalar("select u.email from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.status = 'active' and not u.is_service").bind(ws).fetch_all(&state.db).await?;
    let day = at.format("%B %-d, %Y").to_string();
    for to in emails {
        let mail = crate::email::templates::simple(
            "workspace_deleting",
            &to,
            format!("{name} will be deleted on {day}"),
            &[format!("The owner set the {name} workspace to be deleted on {day}. Its tasks, keys and members go then; repositories on GitHub are not touched."), "Until then the owner can undo it in Settings.".into()],
            ("Open settings", &format!("{}/settings?section=danger", state.config.web_origin.trim_end_matches('/'))),
            Some(ws),
        );
        state.mailer.send(&state.db, mail).await.map_err(|e| AppError::Internal(e.to_string()))?;
    }
    audit::write(&state.db, Audit::person(by, "workspace.deletion_scheduled").workspace(ws).after(json!({ "deleteOn": at })).req(&headers)).await?;
    Ok(Json(json!({ "deleteOn": at })))
}

pub async fn restore(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (by, _) = owner(&state, &headers, ws).await?;
    sqlx::query("update workspaces set deletion_scheduled_at = null where id = $1").bind(ws).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(by, "workspace.restored").workspace(ws).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// Deletes workspaces whose 14 days have passed, hourly.
pub fn spawn_jobs(db: sqlx::PgPool) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(3600));
        loop {
            tick.tick().await;
            match sqlx::query("delete from workspaces where kind = 'team' and deletion_scheduled_at < now()").execute(&db).await {
                Ok(r) if r.rows_affected() > 0 => tracing::info!(deleted = r.rows_affected(), "deleted workspaces scheduled 14 days ago"),
                Ok(_) => {}
                Err(err) => tracing::warn!("could not delete scheduled workspaces: {err}"),
            }
        }
    });
}

// ---------------------------------------------------------------------------
// Usage
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct UsageQuery {
    /// "2026-12"; this month when absent.
    month: Option<String>,
}

/// The first day of a "YYYY-MM" month, and of the next.
pub fn month_range(m: &str) -> Option<(NaiveDate, NaiveDate)> {
    let (y, mo) = m.split_once('-')?;
    let first = NaiveDate::from_ymd_opt(y.parse().ok()?, mo.parse().ok()?, 1)?;
    let next = if first.month() == 12 { NaiveDate::from_ymd_opt(first.year() + 1, 1, 1)? } else { NaiveDate::from_ymd_opt(first.year(), first.month() + 1, 1)? };
    Some((first, next))
}

/// GET /me/usage?month=YYYY-MM: the credits the current workspace used, by
/// day, repository and agent, and the tasks that used most. Also its tasks,
/// pull requests, tokens and the hours its agents worked.
pub async fn usage(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<UsageQuery>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require(Perm::BillingUsage)?;
    let month = q.month.unwrap_or_else(|| Utc::now().format("%Y-%m").to_string());
    let (first, next) = month_range(&month).ok_or_else(|| AppError::BadRequest("month looks like 2026-12".into()))?;
    let (from, to) = (first.and_hms_opt(0, 0, 0).unwrap().and_utc(), next.and_hms_opt(0, 0, 0).unwrap().and_utc());
    let rows = sqlx::query(
        "select (p.created_at at time zone 'utc')::date as day, coalesce(c.repo, '') as repo, coalesce(a.name, 'lovecode') as agent, c.id, c.title, sum(p.cost_micros)::int8 as micros
           from provider_requests p left join runs r on r.id = p.run_id left join conversations c on c.id = r.conversation_id
                left join agents a on a.workspace_id = p.workspace_id and a.key = r.agent_key and not a.builtin
          where p.workspace_id = $1 and p.provider = 'lovecode' and p.counted and p.cost_micros > 0 and p.created_at >= $2 and p.created_at < $3
          group by 1, 2, 3, 4, 5",
    )
    .bind(m.workspace_id)
    .bind(from)
    .bind(to)
    .fetch_all(&state.db);
    let counts = sqlx::query(
        "select (select count(distinct r.conversation_id) from runs r where r.workspace_id = $1 and r.created_at >= $2 and r.created_at < $3) as tasks,
                (select count(*) from conversations c where c.workspace_id = $1 and c.pr_number is not null and c.created_at >= $2 and c.created_at < $3) as prs,
                (select coalesce(sum(prompt_tokens + completion_tokens), 0)::int8 from provider_requests where workspace_id = $1 and created_at >= $2 and created_at < $3) as tokens,
                (select coalesce(sum(extract(epoch from coalesce(completed_at, now()) - started_at) - paused_ms / 1000.0), 0)::float8 / 3600
                   from runs where workspace_id = $1 and parent_run_id is null and started_at >= $2 and started_at < $3) as hours",
    )
    .bind(m.workspace_id)
    .bind(from)
    .bind(to)
    .fetch_one(&state.db);
    let (rows, counts) = tokio::try_join!(rows, counts)?;
    let today = Utc::now().date_naive();
    let last = if today >= first && today < next { today.day() } else { (next - chrono::Days::new(1)).day() };
    let mut days = vec![0i64; if today < first { 0 } else { last as usize }];
    let (mut by_repo, mut by_agent, mut by_task): (HashMap<String, i64>, HashMap<String, i64>, HashMap<Option<Uuid>, (String, i64)>) = Default::default();
    for r in rows {
        let n: i64 = r.try_get("micros")?;
        if let Some(d) = days.get_mut(r.try_get::<NaiveDate, _>("day")?.day0() as usize) {
            *d += n;
        }
        let repo: String = r.try_get("repo")?;
        if !repo.is_empty() {
            *by_repo.entry(repo.rsplit('/').next().unwrap_or(&repo).to_owned()).or_default() += n;
        }
        *by_agent.entry(r.try_get("agent")?).or_default() += n;
        // What `love` and deleted tasks used has no task to name.
        let title = r.try_get::<Option<String>, _>("title")?.unwrap_or_else(|| "The terminal, and deleted tasks".into());
        by_task.entry(r.try_get("id")?).or_insert_with(|| (title, 0)).1 += n;
    }
    fn most<T, U: Ord>(v: impl IntoIterator<Item = T>, by: impl Fn(&T) -> U) -> Vec<T> {
        let mut v: Vec<T> = v.into_iter().collect();
        v.sort_by_key(|x| std::cmp::Reverse(by(x)));
        v.truncate(8);
        v
    }
    let pairs = |m: HashMap<String, i64>| most(m, |x| x.1).into_iter().map(|(k, v)| json!([k, num(v)])).collect::<Vec<_>>();
    Ok(Json(json!({
        "month": month,
        "days": days.iter().map(|d| num(*d)).collect::<Vec<_>>(),
        "daysInMonth": (next - first).num_days(),
        "tasks": counts.try_get::<i64, _>("tasks")?,
        "prs": counts.try_get::<i64, _>("prs")?,
        "tokens": counts.try_get::<i64, _>("tokens")?,
        "hours": (counts.try_get::<f64, _>("hours")? * 10.0).round() / 10.0,
        "byRepo": pairs(by_repo),
        "byAgent": pairs(by_agent),
        "byTask": most(by_task, |t| t.1.1).into_iter().map(|(id, (title, n))| json!({ "id": id, "title": title, "credits": num(n) })).collect::<Vec<_>>(),
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn months() {
        let (a, b) = month_range("2026-12").unwrap();
        assert_eq!(a.to_string(), "2026-12-01");
        assert_eq!(b.to_string(), "2027-01-01");
        assert!(month_range("2026-13").is_none());
        assert!(month_range("nope").is_none());
    }
}

//! The public API (docs.html → API reference, settings.html → API keys):
//! tasks over the same conversations and runs the app uses, for an API
//! token (service account or personal) or a signed-in session. A token's
//! scopes decide what it may call (tokens.rs `scope_for`); nothing here
//! opens a pull request, which stays a person's step.
//!
//! POST /v1/tasks · GET /v1/tasks/{id} · GET /v1/tasks/{id}/events ·
//! POST /v1/tasks/{id}/messages · DELETE /v1/tasks/{id}

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, TaskAccess},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/v1/tasks", post(create))
        .route("/v1/tasks/{id}", get(show).delete(remove))
        .route("/v1/tasks/{id}/events", get(events))
        .route("/v1/tasks/{id}/messages", post(message))
}

#[derive(Deserialize)]
pub struct CreateBody {
    repo: String,
    /// The branch to start from (the repository's default when left out).
    #[serde(default)]
    branch: Option<String>,
    prompt: String,
    /// Agents' effort: "fast", "auto" or "deep".
    #[serde(default)]
    mode: Option<String>,
}

fn effort(mode: Option<&str>) -> Option<&'static str> {
    match mode {
        Some("fast") => Some("low"),
        Some("deep") => Some("high"),
        _ => None,
    }
}

/// The task as the API shows it.
async fn task_json(state: &AppState, id: Uuid) -> AppResult<Value> {
    let r = sqlx::query(
        "select c.id, c.title, c.repo, c.branch, c.work_branch, c.task_state, c.current_step, c.pr_number, c.pr_url, c.pr_state,
                c.diff_added, c.diff_removed, c.diff_files, c.created_at, c.updated_at,
                (select x.id from runs x where x.conversation_id = c.id order by x.created_at desc limit 1) as run_id,
                (select x.status from runs x where x.conversation_id = c.id order by x.created_at desc limit 1) as run_status
           from conversations c where c.id = $1",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("no such task".into()))?;
    let pr = match r.try_get::<Option<i32>, _>("pr_number")? {
        Some(n) => json!({ "number": n, "url": r.try_get::<Option<String>, _>("pr_url")?, "state": r.try_get::<Option<String>, _>("pr_state")? }),
        None => Value::Null,
    };
    Ok(json!({
        "id": format!("task_{}", id.simple()),
        "taskId": id,
        "title": r.try_get::<String, _>("title")?,
        "repo": r.try_get::<Option<String>, _>("repo")?,
        "branch": r.try_get::<Option<String>, _>("branch")?,
        "workBranch": r.try_get::<Option<String>, _>("work_branch")?,
        "status": r.try_get::<String, _>("task_state")?,
        "step": r.try_get::<Option<String>, _>("current_step")?,
        "run": { "id": r.try_get::<Option<Uuid>, _>("run_id")?, "status": r.try_get::<Option<String>, _>("run_status")? },
        "changes": { "files": r.try_get::<i32, _>("diff_files")?, "added": r.try_get::<i32, _>("diff_added")?, "removed": r.try_get::<i32, _>("diff_removed")? },
        "workspace": { "network": "none" },
        "agents": ["planner", "coder", "tester", "reviewer"],
        "pull_request": pr,
        "url": format!("{}/chat/{id}", state.config.web_origin),
        "createdAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("created_at")?,
        "updatedAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("updated_at")?,
    }))
}

/// `task_…` or a plain id.
fn task_id(s: &str) -> AppResult<Uuid> {
    let raw = s.strip_prefix("task_").unwrap_or(s);
    Uuid::parse_str(raw).map_err(|_| AppError::NotFound("no such task".into()))
}

/// The API's own error codes for what the task start refuses.
fn api_error(e: AppError) -> AppError {
    match e {
        AppError::Forbidden(m) if m.to_ascii_lowercase().contains("repositor") => AppError::Detail(StatusCode::FORBIDDEN, "repo_not_installed", m, json!({})),
        AppError::Unauthorized => AppError::Detail(StatusCode::UNAUTHORIZED, "invalid_token", "The token is missing, revoked or past its end date.".into(), json!({})),
        other => other,
    }
}

/// POST /v1/tasks {repo, branch?, prompt, mode?}: starts a task. 201 with the task.
pub async fn create(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<CreateBody>) -> Result<Response, AppError> {
    let auth = perm::authed(&state, &headers).await.map_err(api_error)?;
    let repo = b.repo.trim();
    if !super::agent::valid_repo(repo) {
        return Err(AppError::BadRequest("repo must look like owner/name".into()));
    }
    let prompt = b.prompt.trim();
    if prompt.is_empty() {
        return Err(AppError::BadRequest("Say what the task should do in prompt.".into()));
    }
    let payload: crate::agent::types::RunRequest = serde_json::from_value(json!({
        "prompt": prompt,
        "channel": "coding",
        "repo": repo,
        "branch": b.branch.as_deref().map(str::trim).filter(|s| !s.is_empty()),
        "reasoning_level": effort(b.mode.as_deref()),
    }))
    .map_err(|e| AppError::BadRequest(e.to_string()))?;
    let started = super::agent::start_run(&state, &auth, payload, Some(&headers), None).await.map_err(api_error)?;
    let body = task_json(&state, started.conversation_id).await?;
    Ok((StatusCode::CREATED, Json(body)).into_response())
}

/// GET /v1/tasks/{id}
pub async fn show(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await.map_err(api_error)?;
    let id = task_id(&id)?;
    perm::task(&state, &auth, id, TaskAccess::Read).await?;
    Ok(Json(task_json(&state, id).await?))
}

#[derive(Deserialize)]
pub struct MessageBody {
    text: String,
}

/// POST /v1/tasks/{id}/messages {text}: a follow-up for the agents; 409
/// while they're still working on the last one.
pub async fn message(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<MessageBody>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await.map_err(api_error)?;
    let id = task_id(&id)?;
    perm::task(&state, &auth, id, TaskAccess::Write).await?;
    let text = b.text.trim();
    if text.is_empty() {
        return Err(AppError::BadRequest("Write the message in text.".into()));
    }
    let busy: bool = sqlx::query_scalar("select exists(select 1 from runs where conversation_id = $1 and status in ('queued', 'running', 'paused'))").bind(id).fetch_one(&state.db).await?;
    if busy {
        return Err(AppError::Detail(StatusCode::CONFLICT, "task_busy", "The agents are still working on this task. Send it when they finish.".into(), json!({})));
    }
    let payload: crate::agent::types::RunRequest =
        serde_json::from_value(json!({ "prompt": text, "channel": "coding", "conversation_id": id })).map_err(|e| AppError::BadRequest(e.to_string()))?;
    super::agent::start_run(&state, &auth, payload, Some(&headers), None).await.map_err(api_error)?;
    Ok(Json(task_json(&state, id).await?))
}

/// DELETE /v1/tasks/{id}: stops its run and closes the task. Its history stays.
pub async fn remove(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await.map_err(api_error)?;
    let id = task_id(&id)?;
    let task = perm::task(&state, &auth, id, TaskAccess::Stop).await?;
    let runs: Vec<Uuid> = sqlx::query_scalar("select id from runs where conversation_id = $1 and status in ('queued', 'running', 'paused')").bind(id).fetch_all(&state.db).await?;
    for r in &runs {
        if let Some(handle) = state.agents.get(r) {
            handle.cancel();
        }
        state.agents.remove(r);
    }
    sqlx::query("update runs set status = 'cancelled', wait_reason = null, completed_at = now(), updated_at = now() where conversation_id = $1 and status in ('queued', 'running', 'paused')")
        .bind(id)
        .execute(&state.db)
        .await?;
    crate::agent::team::set_state(&state.db, id, "closed", Some("Closed through the API")).await.map_err(|e| AppError::Internal(e.to_string()))?;
    audit::write(&state.db, Audit::person(auth.user_id, "task.closed").workspace(task.workspace_id).target("task", id, None).after(json!({ "runs": runs, "via": "api" })).req(&headers)).await?;
    Ok(Json(task_json(&state, id).await?))
}

#[derive(Deserialize)]
pub struct EventsQuery {
    #[serde(default)]
    last_seq: Option<i64>,
}

/// GET /v1/tasks/{id}/events: the latest run's events as SSE with the API's
/// names (agent.message, test.run, task.status, agent.event); reconnect
/// with Last-Event-ID.
pub async fn events(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Query(q): Query<EventsQuery>) -> Result<Response, Response> {
    let auth = perm::authed(&state, &headers).await.map_err(|e| api_error(e).into_response())?;
    let id = task_id(&id).map_err(IntoResponse::into_response)?;
    perm::task(&state, &auth, id, TaskAccess::Read).await.map_err(IntoResponse::into_response)?;
    let run: Option<Uuid> = sqlx::query_scalar("select id from runs where conversation_id = $1 and parent_run_id is null order by created_at desc limit 1")
        .bind(id)
        .fetch_optional(&state.db)
        .await
        .map_err(|e| AppError::from(e).into_response())?;
    let run = run.ok_or_else(|| AppError::NotFound("this task hasn't run yet".into()).into_response())?;
    let sse = super::agent::sse_run(State(state), Path(run), Query(super::agent::SseQuery::named(q.last_seq)), headers).await?;
    Ok(sse.into_response())
}

//! A task's state card and its recovery (states.html):
//!
//!   GET  /agent/conversations/{id}/state      the card (failed, conflict, GitHub, provider, rate, restart) and checkpoints
//!   POST /agent/conversations/{id}/retry      {fix}: restore the last checkpoint and run again, with the fix or as is
//!   GET  /agent/conversations/{id}/conflicts  has the base branch moved under this task's files?
//!   POST /agent/conversations/{id}/rebase     put the new base under the work and let the agents resolve it

use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::perm::{self, TaskAccess};
use crate::{
    agent::{states, tools::Workspace},
    http::error::{AppError, AppResult},
    state::AppState,
};

fn internal(e: anyhow::Error) -> AppError {
    AppError::Internal(e.to_string())
}

/// GET /agent/conversations/{id}/state
pub async fn get(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::Read).await?;
    let card = states::get(&state.db, id).await.map_err(internal)?;
    let checkpoints = sqlx::query("select n, label, files, added, removed, minutes, tree is not null as restorable, created_at from run_checkpoints where conversation_id = $1 order by n")
        .bind(id)
        .fetch_all(&state.db)
        .await?;
    Ok(Json(json!({
        "state": card,
        "checkpoints": checkpoints.iter().map(|c| json!({
            "n": c.get::<i32, _>("n"), "label": c.get::<String, _>("label"), "files": c.get::<i32, _>("files"),
            "added": c.get::<i32, _>("added"), "removed": c.get::<i32, _>("removed"), "minutes": c.get::<i32, _>("minutes"),
            "restorable": c.get::<bool, _>("restorable"), "at": c.get::<chrono::DateTime<chrono::Utc>, _>("created_at"),
        })).collect::<Vec<_>>(),
        "canRetry": task.is_mine() && task.member.can(perm::Perm::TaskStart),
    })))
}

/// The model the task's lead last ran with.
async fn last_model(state: &AppState, id: Uuid) -> AppResult<Option<String>> {
    Ok(sqlx::query_scalar("select model from runs where conversation_id = $1 and parent_run_id is null order by created_at desc limit 1")
        .bind(id)
        .fetch_optional(&state.db)
        .await?)
}

async fn no_live_run(state: &AppState, id: Uuid) -> AppResult<()> {
    let live: Vec<Uuid> = sqlx::query_scalar("select id from runs where conversation_id = $1 and status in ('queued', 'running')").bind(id).fetch_all(&state.db).await?;
    if live.iter().any(|r| state.agents.get(r).is_some()) {
        return Err(AppError::Conflict("The agents are still working on this task.".into()));
    }
    Ok(())
}

async fn run_again(state: &AppState, auth: perm::Authed, headers: &HeaderMap, id: Uuid, prompt: String) -> AppResult<Value> {
    let payload: crate::agent::types::RunRequest = serde_json::from_value(json!({
        "prompt": prompt, "conversation_id": id, "channel": "coding", "model": last_model(state, id).await?,
    }))
    .map_err(|e| AppError::Internal(e.to_string()))?;
    let r = super::agent::start_run(state, &auth, payload, Some(headers), None).await?;
    Ok(json!({ "runId": r.run_id, "conversationId": r.conversation_id }))
}

#[derive(Deserialize, Default)]
pub struct RetryBody {
    #[serde(default)]
    pub fix: bool,
}

/// POST /agent/conversations/{id}/retry — puts the files back as they were
/// at the last checkpoint, then runs again from the stopped step.
pub async fn retry(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, body: Option<Json<RetryBody>>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::Write).await?;
    no_live_run(&state, id).await?;
    let fix = body.map(|b| b.0.fix).unwrap_or(false);
    let (prompt, tree, card) = states::retry_plan(&state.db, id, fix).await.map_err(|e| AppError::Conflict(e.to_string()))?;
    if let Some(tree) = tree {
        let root = super::agent::workspace_path_for(&state, &task.owner_id, &id, None)?;
        states::restore(&root, &tree).await.map_err(internal)?;
    }
    let before = states::get(&state.db, id).await.map_err(internal)?;
    states::set(&state.db, id, Some(card)).await.map_err(internal)?;
    match run_again(&state, auth, &headers, id, prompt).await {
        Ok(r) => Ok(Json(r)),
        Err(e) => {
            let _ = states::set(&state.db, id, before).await;
            Err(e)
        }
    }
}

/// GET /agent/conversations/{id}/conflicts — checks the base branch on
/// GitHub against this task's files; stores the conflict card (or clears it).
pub async fn conflicts(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::Read).await?;
    let repo = task.repo.clone().ok_or_else(|| AppError::BadRequest("This task has no repository.".into()))?;
    let token = super::github_app::token_for_repo(&state, task.owner_id, &repo).await?.ok_or_else(|| AppError::BadRequest("Connect GitHub first.".into()))?;
    let root = super::agent::workspace_path_for(&state, &task.owner_id, &id, None)?;
    let found = check(&state, id, &repo, &token, &root).await?;
    Ok(Json(json!({ "conflict": found })))
}

/// The check, storing its card; used before a pull request opens too.
pub(crate) async fn check(state: &AppState, id: Uuid, repo: &str, token: &str, root: &std::path::Path) -> AppResult<Option<Value>> {
    if !root.join(".git").exists() {
        return Ok(None);
    }
    let found = states::conflict_check(crate::agent::net_guard::client(), token, repo, root).await.map_err(|e| {
        tracing::warn!(error = %e, "conflict check");
        AppError::ServiceUnavailable("GitHub didn't answer while checking the base branch.".into())
    })?;
    let current = states::get(&state.db, id).await.map_err(internal)?;
    match (&found, &current) {
        (Some(c), _) => states::set(&state.db, id, Some(c.clone())).await.map_err(internal)?,
        (None, Some(cur)) if cur["kind"] == "conflict" && cur["resolved"] != true => {
            let mut cur = cur.clone();
            cur["resolved"] = json!(true);
            cur["resolvedAt"] = json!(chrono::Utc::now().to_rfc3339());
            states::set(&state.db, id, Some(cur)).await.map_err(internal)?
        }
        _ => {}
    }
    Ok(found)
}

/// POST /agent/conversations/{id}/rebase — fetches the base branch as it is
/// now, puts it under the agents' work in the sandbox, and starts the team
/// on the files that conflict.
pub async fn rebase(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::Write).await?;
    no_live_run(&state, id).await?;
    let repo = task.repo.clone().ok_or_else(|| AppError::BadRequest("This task has no repository.".into()))?;
    let token = super::github_app::token_for_repo(&state, auth.user_id, &repo).await?.ok_or_else(|| AppError::BadRequest("Connect GitHub first.".into()))?;
    let root = super::agent::workspace_path_for(&state, &task.owner_id, &id, None)?;
    let ws = Workspace::new(root.clone()).map_err(internal)?;
    let card = states::get(&state.db, id).await.map_err(internal)?.filter(|c| c["kind"] == "conflict");
    let (base, old) = states::base_of(ws.root()).await.map_err(internal)?;
    crate::agent::git::fetch_base_bundle(ws.root(), &repo, &token, &base, &old).await.map_err(|e| {
        tracing::warn!(error = %e, "fetching the base branch");
        AppError::ServiceUnavailable(format!("Couldn't fetch {base} from GitHub."))
    })?;
    let out = crate::agent::sandbox::shell(states::REBASE_SCRIPT, ws.root(), ws.root()).output().await.map_err(|e| AppError::Internal(e.to_string()))?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    if !out.status.success() {
        return Err(AppError::Internal(format!("rebasing failed: {}", String::from_utf8_lossy(&out.stderr).trim())));
    }
    let mut lines = text.lines();
    let clean = lines.next() == Some("clean");
    let marked: Vec<String> = lines.map(str::to_owned).filter(|l| !l.is_empty()).collect();
    let pr = card.as_ref().and_then(|c| c["pr"]["number"].as_i64()).map(|n| format!(" (pull request #{n})")).unwrap_or_default();
    let prompt = if clean {
        format!("{base} moved on GitHub{pr}, so the server put the latest {base} under your work. It applied cleanly. Run the checks again on top of it, fix anything the new {base} breaks, and review the result.")
    } else {
        format!(
            "{base} moved on GitHub{pr} and changed some of the same files, so the server put the latest {base} under your work. These files have conflict markers (<<<<<<< / >>>>>>>) to resolve, keeping both what {base} changed and what this task does: {}. Read what changed upstream, resolve every marker, run the checks, and review the result.",
            marked.join(", ")
        )
    };
    if let Some(mut c) = card {
        c["rebasing"] = json!(true);
        c["marked"] = json!(marked);
        states::set(&state.db, id, Some(c)).await.map_err(internal)?;
    }
    let r = run_again(&state, auth, &headers, id, prompt).await?;
    Ok(Json(json!({ "clean": clean, "marked": marked, "run": r })))
}

/// The GitHub App was uninstalled or suspended (its webhook): every open
/// task of the people linked through that installation shows the GitHub
/// card; their pushes and pull requests wait until it's back.
pub(crate) async fn github_cut(state: &AppState, v: &Value) -> AppResult<usize> {
    let Some(installation) = v.pointer("/installation/id").and_then(Value::as_i64) else { return Ok(0) };
    let account = v.pointer("/installation/account/login").and_then(Value::as_str).unwrap_or("");
    let by = v.pointer("/sender/login").and_then(Value::as_str).unwrap_or("");
    let action = v.get("action").and_then(Value::as_str).unwrap_or("");
    let tasks: Vec<Uuid> = sqlx::query_scalar(
        "select c.id from conversations c
          where c.user_id in (select user_id from oauth_accounts where provider = 'github_app' and split_part(provider_account_id, ':', 1) = $1)
            and c.repo is not null and c.task_state in ('running', 'needs_you', 'ready_for_review', 'idle')
            and c.updated_at > now() - interval '30 days'",
    )
    .bind(installation.to_string())
    .fetch_all(&state.db)
    .await?;
    let card = json!({
        "kind": "github", "cause": "app", "action": action, "account": account, "by": by,
        "at": chrono::Utc::now().to_rfc3339(), "tasks": tasks.len(),
    });
    for t in &tasks {
        states::set(&state.db, *t, Some(card.clone())).await.map_err(internal)?;
    }
    Ok(tasks.len())
}

/// GitHub is connected again: the GitHub cards turn green.
pub(crate) async fn github_back(state: &AppState, user_id: Uuid) {
    let tasks: Vec<(Uuid, Value)> = match sqlx::query("select id, run_state from conversations where user_id = $1 and run_state->>'kind' = 'github' and coalesce(run_state->>'resolved', 'false') <> 'true'")
        .bind(user_id)
        .fetch_all(&state.db)
        .await
    {
        Ok(rows) => rows.iter().map(|r| (r.get("id"), r.get("run_state"))).collect(),
        Err(_) => return,
    };
    for (id, mut card) in tasks {
        card["resolved"] = json!(true);
        card["resolvedAt"] = json!(chrono::Utc::now().to_rfc3339());
        let _ = states::set(&state.db, id, Some(card)).await;
    }
}

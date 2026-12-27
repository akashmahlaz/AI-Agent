//! The chat's files, for the code editor: list the workspace, read and save
//! one file, and show what changed since the repository was cloned.
//!
//! Every path goes through `Workspace::resolve`, which refuses absolute
//! paths, `..` and symlinks that lead outside the workspace. Git only ever
//! runs inside the sandbox here, never on the host, because the workspace
//! (its hooks and config included) is the agent's to change.

use std::time::Duration;

use axum::{
    Json,
    extract::{Path, Query, State},
    http::HeaderMap,
};
use ignore::WalkBuilder;
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::TaskAccess,
};
use crate::{
    agent::{sandbox, tools::Workspace},
    http::error::{AppError, AppResult},
    state::AppState,
};

const MAX_FILES: usize = 5_000;
const MAX_EDIT_BYTES: usize = 2_000_000;
const MAX_DIFF_BYTES: usize = 2_000_000;

#[derive(Deserialize)]
pub struct PathQuery {
    path: String,
}

#[derive(Deserialize)]
pub struct SaveFile {
    path: String,
    content: String,
}

/// The task's files, for someone the task check lets in: its starter, or a
/// teammate who may see it (reads only).
async fn workspace_for(state: &AppState, headers: &HeaderMap, id: Uuid, access: TaskAccess) -> AppResult<(Workspace, super::perm::Task)> {
    let auth = super::perm::authed(state, headers).await?;
    let task = super::perm::task(state, &auth, id, access).await?;
    let root = super::agent::workspace_path_for(state, &task.owner_id, &id, None)?;
    Ok((Workspace::new(root).map_err(|err| AppError::Internal(err.to_string()))?, task))
}

async fn workspace(state: &AppState, headers: &HeaderMap, id: Uuid) -> AppResult<Workspace> {
    Ok(workspace_for(state, headers, id, TaskAccess::Read).await?.0)
}

fn bad(err: impl std::fmt::Display) -> AppError {
    AppError::BadRequest(err.to_string())
}

/// GET /agent/conversations/{id}/files — every file in the workspace that
/// git would not ignore, sorted, as paths relative to its root.
pub async fn list_files(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> AppResult<Json<Value>> {
    let ws = workspace(&state, &headers, id).await?;
    let root = ws.root().to_path_buf();
    let (files, truncated) = tokio::task::spawn_blocking(move || {
        let mut files = Vec::new();
        let walker = WalkBuilder::new(&root)
            .hidden(false)
            .git_ignore(true)
            .require_git(false)
            .filter_entry(|e| e.file_name() != ".git")
            .build();
        for entry in walker.flatten() {
            if !entry.file_type().is_some_and(|t| t.is_file()) {
                continue;
            }
            if let Ok(rel) = entry.path().strip_prefix(&root) {
                files.push(rel.to_string_lossy().replace('\\', "/"));
            }
            if files.len() >= MAX_FILES {
                return (files, true);
            }
        }
        files.sort_unstable();
        (files, false)
    })
    .await
    .map_err(|err| AppError::Internal(err.to_string()))?;
    Ok(Json(json!({ "files": files, "truncated": truncated })))
}

/// GET /agent/conversations/{id}/files/content?path= — one text file.
pub async fn read_file(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Query(query): Query<PathQuery>,
    headers: HeaderMap,
) -> AppResult<Json<Value>> {
    let ws = workspace(&state, &headers, id).await?;
    let path = ws.resolve(&query.path).map_err(bad)?;
    let meta = tokio::fs::metadata(&path).await.map_err(|_| bad("no such file"))?;
    if !meta.is_file() {
        return Err(bad("not a file"));
    }
    if meta.len() as usize > MAX_EDIT_BYTES {
        return Err(bad("file is too large to open in the editor"));
    }
    let bytes = tokio::fs::read(&path).await.map_err(bad)?;
    let content = String::from_utf8(bytes).map_err(|_| bad("binary file"))?;
    Ok(Json(json!({ "path": query.path, "content": content })))
}

/// PUT /agent/conversations/{id}/files/content — save one text file.
pub async fn save_file(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(body): Json<SaveFile>,
) -> AppResult<Json<Value>> {
    let (ws, task) = workspace_for(&state, &headers, id, TaskAccess::Edit).await?;
    if body.content.len() > MAX_EDIT_BYTES {
        return Err(bad("file is too large"));
    }
    if body.path.split('/').any(|part| part == ".git") {
        return Err(bad("the .git folder can't be edited"));
    }
    let path = ws.resolve(&body.path).map_err(bad)?;
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent).await.map_err(bad)?;
    }
    // Check again now that the folders exist, so a link made in between
    // can't send the write outside the workspace.
    let path = ws.resolve(&body.path).map_err(bad)?;
    tokio::fs::write(&path, body.content.as_bytes()).await.map_err(bad)?;
    // A person's edit wins over the agent's: a running agent must read the
    // file again before it writes it, and the thread hears of the edit.
    crate::delta::human_saved(&state, id, task.workspace_id, task.member.user_id, &body.path).await;
    audit::write(&state.db, Audit::person(task.member.user_id, "task.file_saved").workspace(task.workspace_id).target("task", id, Some(&body.path)).after(json!({ "bytes": body.content.len() })).req(&headers)).await?;
    Ok(Json(json!({ "path": body.path, "bytes": body.content.len() })))
}

/// GET /agent/conversations/{id}/changes — the diff against the commit the
/// repository was cloned at, plus new files, run inside the sandbox.
pub async fn changes(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> AppResult<Json<Value>> {
    let ws = workspace(&state, &headers, id).await?;
    if !ws.root().join(".git").exists() {
        return Ok(Json(json!({ "repo": false, "diff": "", "untracked": [] })));
    }
    if !sandbox::available() {
        return Err(AppError::ServiceUnavailable("changes need the sandbox".into()));
    }
    let script = "base=$(git config operon.base || echo HEAD); \
        git -c core.hooksPath=/dev/null -c core.fsmonitor=false diff --no-color --no-ext-diff --no-textconv \"$base\" -- ; \
        printf '\\0'; \
        git -c core.fsmonitor=false ls-files --others --exclude-standard -z";
    let mut cmd = sandbox::shell(script, ws.root(), ws.root());
    cmd.kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(20), cmd.output())
        .await
        .map_err(|_| AppError::ServiceUnavailable("diff timed out".into()))?
        .map_err(|err| AppError::Internal(err.to_string()))?;
    let stdout = out.stdout;
    let split = stdout.iter().position(|b| *b == 0).unwrap_or(stdout.len());
    let (diff, rest) = stdout.split_at(split);
    let truncated = diff.len() > MAX_DIFF_BYTES;
    let diff = String::from_utf8_lossy(&diff[..diff.len().min(MAX_DIFF_BYTES)]).into_owned();
    let untracked: Vec<String> = rest
        .split(|b| *b == 0)
        .filter(|s| !s.is_empty())
        .take(MAX_FILES)
        .map(|s| String::from_utf8_lossy(s).into_owned())
        .collect();
    Ok(Json(json!({ "repo": true, "diff": diff, "truncated": truncated, "untracked": untracked })))
}

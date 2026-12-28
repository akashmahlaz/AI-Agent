//! A project's automatic checks: its GitHub Actions runs, and the machines
//! that run them.
//!
//!   GET  /projects/{id}/actions               {runs, runners, why, runnersWhy}
//!   POST /projects/{id}/actions/{run}/again   the failed jobs once more

use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{get, post},
};
use serde_json::{Value, json};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    error::{AppError, AppResult},
    github_app,
    perm::{self, Perm},
    projects,
};
use crate::{
    agent::{github, net_guard},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new().route("/projects/{id}/actions", get(show)).route("/projects/{id}/actions/{run}/again", post(again))
}

/// How a run went, in one word.
fn state_of(run: &Value) -> &'static str {
    match (run["status"].as_str(), run["conclusion"].as_str()) {
        (Some("completed"), Some("success")) => "passed",
        (Some("completed"), Some("skipped" | "cancelled" | "neutral" | "stale")) => "stopped",
        (Some("completed"), _) => "failed",
        _ => "running",
    }
}

pub async fn show(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, m, repo) = projects::repo_of(&state, &headers, id).await?;
    let empty = |why: &str| Ok(Json(json!({ "runs": [], "runners": [], "why": why, "runnersWhy": null, "canRun": false })));
    let Some(repo) = repo else { return empty("no_repo") };
    let Ok(Some(token)) = github_app::token_for_repo(&state, auth.user_id, &repo).await else { return empty("connect_github") };
    let Some((owner, name)) = repo.split_once('/') else { return empty("no_repo") };
    let http = net_guard::client();
    let both = async { tokio::join!(github::workflow_runs(http, &token, owner, name, None), github::runners(http, &token, owner, name)) };
    let Ok((runs, runners)) = tokio::time::timeout(Duration::from_secs(12), both).await else { return empty("github") };
    let mut why = None;
    let runs: Vec<Value> = match runs {
        Ok(v) => v["runs"].as_array().into_iter().flatten().take(6).map(|r| {
            let mut r = r.clone();
            r["state"] = json!(state_of(&r));
            r
        }).collect(),
        Err(e) => {
            why = Some(e.to_string());
            Vec::new()
        }
    };
    let (runners, runners_why) = match runners {
        Ok(v) => (v["runners"].clone(), None),
        Err(e) => (json!([]), Some(e.to_string())),
    };
    Ok(Json(json!({ "runs": runs, "runners": runners, "why": why, "runnersWhy": runners_why, "canRun": m.can(Perm::TaskStart) })))
}

pub async fn again(State(state): State<AppState>, headers: HeaderMap, Path((id, run)): Path<(Uuid, u64)>) -> AppResult<Json<Value>> {
    let (auth, m, repo) = projects::repo_of(&state, &headers, id).await?;
    m.require(Perm::TaskStart)?;
    let repo = repo.ok_or_else(|| AppError::BadRequest("This project has no repository.".into()))?;
    perm::repo_allowed(&state, &m, &repo).await?;
    let token = github_app::token_for_repo(&state, auth.user_id, &repo).await?.ok_or_else(|| AppError::BadRequest("Connect GitHub first.".into()))?;
    let (owner, name) = repo.split_once('/').ok_or_else(|| AppError::BadRequest("This project has no repository.".into()))?;
    github::rerun_workflow(net_guard::client(), &token, owner, name, run, false).await.map_err(|e| AppError::BadRequest(e.to_string()))?;
    audit::write(&state.db, Audit::person(auth.user_id, "project.checks_rerun").workspace(m.workspace_id).target("project", id, Some(&repo)).after(json!({ "run": run })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_run_is_one_word() {
        let of = |s: &str, c: Value| state_of(&json!({ "status": s, "conclusion": c }));
        assert_eq!((of("completed", json!("success")), of("completed", json!("timed_out")), of("completed", json!("cancelled")), of("queued", json!(null))), ("passed", "failed", "stopped", "running"));
    }
}

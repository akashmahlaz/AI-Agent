//! Each repository's AGENTS.md, from the Agents page.
//!
//!   GET  /repos/{owner}/{name}/agents-md   the file on the default branch
//!   POST /repos/{owner}/{name}/agents-md   a branch, one commit and a pull
//!                                          request that change it; nothing
//!                                          changes for the agents until
//!                                          someone merges it
//!
//! Everything goes through the GitHub API with the person's App token; no
//! git runs on the server.

use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Perm},
};
use crate::{
    agent::github,
    http::error::{AppError, AppResult},
    state::AppState,
};

async fn access(state: &AppState, headers: &HeaderMap, owner: &str, name: &str) -> AppResult<(perm::Member, String, String)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::current(state, &auth).await?;
    m.require(Perm::TaskRead)?;
    let repo = format!("{owner}/{name}");
    if !super::agent::valid_repo(&repo) {
        return Err(AppError::BadRequest("repo must look like owner/name".into()));
    }
    perm::repo_allowed(state, &m, &repo).await?;
    let token = super::github_app::token_for_repo(state, auth.user_id, &repo).await?.ok_or_else(|| AppError::BadRequest("Connect GitHub first.".into()))?;
    Ok((m, repo, token))
}

fn gh(what: &str, e: anyhow::Error) -> AppError {
    tracing::warn!(error = %e, "{what}");
    AppError::ServiceUnavailable(format!("GitHub didn't answer while {what}."))
}

/// GET /repos/{owner}/{name}/agents-md
pub async fn get(State(state): State<AppState>, headers: HeaderMap, Path((owner, name)): Path<(String, String)>) -> AppResult<Json<Value>> {
    let (_, repo, token) = access(&state, &headers, &owner, &name).await?;
    let http = crate::agent::net_guard::client();
    match github::read_file(http, &token, &owner, &name, "AGENTS.md", None).await {
        Ok(v) => Ok(Json(json!({ "repo": repo, "state": "ok", "text": v["contents"], "sha": v["sha"], "url": v["html_url"] }))),
        Err(e) if e.to_string().contains("404") => Ok(Json(json!({ "repo": repo, "state": "none", "text": "" }))),
        Err(e) => Err(gh("reading AGENTS.md", e)),
    }
}

#[derive(Deserialize)]
pub struct SaveBody {
    pub text: String,
    #[serde(default)]
    pub title: Option<String>,
}

/// POST /repos/{owner}/{name}/agents-md — opens a pull request with the new
/// AGENTS.md.
pub async fn save(State(state): State<AppState>, headers: HeaderMap, Path((owner, name)): Path<(String, String)>, Json(b): Json<SaveBody>) -> AppResult<Json<Value>> {
    let (m, repo, token) = access(&state, &headers, &owner, &name).await?;
    m.require(Perm::PrOpen)?;
    if b.text.trim().is_empty() || b.text.len() > 64 * 1024 {
        return Err(AppError::BadRequest("AGENTS.md needs some rules, and at most 64 KB".into()));
    }
    let http = crate::agent::net_guard::client();
    let info = github::get_repo(http, &token, &owner, &name).await.map_err(|e| gh("reading the repository", e))?;
    let base = info.get("default_branch").and_then(Value::as_str).unwrap_or("main").to_owned();
    let base_sha = github::branch_sha(http, &token, &owner, &name, &base)
        .await
        .map_err(|e| gh("reading the default branch", e))?
        .ok_or_else(|| AppError::BadRequest(format!("{repo} has no branch {base}")))?;
    let branch = format!("lc/agents-md-{}", &Uuid::now_v7().simple().to_string()[24..]);
    github::create_branch(http, &token, &owner, &name, &branch, &base_sha).await.map_err(|e| gh("making the branch", e))?;
    let current = github::read_file(http, &token, &owner, &name, "AGENTS.md", Some(&base)).await.ok();
    let sha = current.as_ref().and_then(|c| c["sha"].as_str()).map(str::to_owned);
    let message = b.title.as_deref().map(str::trim).filter(|t| !t.is_empty()).unwrap_or("Update AGENTS.md").chars().take(200).collect::<String>();
    github::put_file(http, &token, &owner, &name, "AGENTS.md", &branch, &message, &b.text, sha.as_deref()).await.map_err(|e| gh("committing AGENTS.md", e))?;
    let pr = github::create_pull_request(http, &token, &owner, &name, &message, &branch, &base, Some("Changes the rules the agents read in AGENTS.md. Nothing changes for the agents until this is merged."), false)
        .await
        .map_err(|e| gh("opening the pull request", e))?;
    let number = pr.get("number").and_then(Value::as_u64);
    let url = pr.get("html_url").and_then(Value::as_str).unwrap_or_default().to_owned();
    audit::write(&state.db, Audit::person(m.user_id, "agents_md.proposed").workspace(m.workspace_id).target_named("repo", &repo).after(json!({ "pr": number, "branch": branch })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "number": number, "url": url, "branch": branch, "base": base })))
}

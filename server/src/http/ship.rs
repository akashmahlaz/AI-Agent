//! Where a repository task's work stands on its way out:
//!
//!   GET  /agent/conversations/{id}/ship  what is not on GitHub yet, and the
//!        checks and deploy of what is
//!   POST /agent/conversations/{id}/ship  {message}: push to the branch the
//!        task works on: the one the person picked, or its own
//!
//! Hosts (Vercel, Netlify, Cloudflare, Render and others) that build from a
//! repository report each deploy to GitHub, so which host it is, and whether
//! it went live, is read there; nobody has to set anything up here.

use std::time::Duration;

use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    error::{AppError, AppResult},
    github_app,
    perm::{self, TaskAccess},
};
use crate::{
    agent::{github, net_guard, publish, sandbox, states},
    state::AppState,
};

/// The host's name from the account that reported the deploy.
pub(super) fn host_of(d: &Value) -> String {
    let who = d.pointer("/creator/login").and_then(Value::as_str).unwrap_or_default().trim_end_matches("[bot]");
    let low = who.to_ascii_lowercase();
    for (key, name) in [("vercel", "Vercel"), ("netlify", "Netlify"), ("cloudflare", "Cloudflare"), ("render", "Render"), ("railway", "Railway"), ("fly", "Fly.io"), ("aws", "AWS"), ("heroku", "Heroku"), ("github-pages", "GitHub Pages")] {
        if low.contains(key) {
            return name.into();
        }
    }
    if d["environment"] == "github-pages" { "GitHub Pages".into() } else { "GitHub Actions".into() }
}

pub(super) fn web(v: &Value) -> Option<&str> {
    v.as_str().filter(|u| u.starts_with("https://"))
}

pub(super) fn is_production(d: &Value) -> bool {
    d["production_environment"] == true || d["environment"].as_str().is_some_and(|e| e.to_ascii_lowercase().starts_with("production") || e == "github-pages")
}

/// A deploy in the words the button uses.
pub(super) fn deploy_state(s: &str) -> &'static str {
    match s {
        "success" | "inactive" => "live",
        "failure" | "error" => "failed",
        _ => "pending",
    }
}

/// Checks and statuses together: counts, and the names of the failed ones.
fn checks_of(runs: Option<&Value>, status: Option<&Value>) -> Value {
    let mut sum = runs.map(super::board::summarise_checks).unwrap_or_else(|| json!({ "passed": 0, "failed": 0, "pending": 0 }));
    let mut bad: Vec<Value> = runs
        .and_then(|r| r["check_runs"].as_array())
        .into_iter()
        .flatten()
        .filter(|c| c["status"] == "completed" && !matches!(c["conclusion"].as_str(), Some("success" | "neutral" | "skipped")))
        .map(|c| json!({ "name": c["name"], "url": web(&c["html_url"]) }))
        .collect();
    for s in status.and_then(|s| s["statuses"].as_array()).into_iter().flatten() {
        let key = match s["state"].as_str() {
            Some("success") => "passed",
            Some("pending") => "pending",
            _ => {
                bad.push(json!({ "name": s["context"], "url": web(&s["target_url"]) }));
                "failed"
            }
        };
        sum[key] = json!(sum[key].as_i64().unwrap_or(0) + 1);
    }
    sum["failures"] = json!(bad);
    sum
}

/// What the workspace holds that the last push didn't: None when there is
/// no checkout to ask (it is made again with the next message).
async fn waiting(root: &std::path::Path, sha: Option<&str>) -> Option<bool> {
    if !root.join(".git").exists() || !sandbox::available() {
        return None;
    }
    let script = "b=$(git config lovecode.base) || exit 1; git -c core.fsmonitor=false status --porcelain | head -n 1; echo; git rev-parse HEAD; git rev-list --count \"origin/$b..HEAD\"";
    let mut cmd = sandbox::shell(script, root, root);
    cmd.kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(15), cmd.output()).await.ok()?.ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    let mut last = text.lines().rev();
    let (ahead, head) = (last.next()?.trim().parse::<u64>().ok()?, last.next()?.trim());
    let dirty = last.any(|l| !l.trim().is_empty());
    Some(dirty || (ahead > 0 && sha != Some(head)))
}

pub async fn get(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::Read).await?;
    let Some(repo) = task.repo.clone().filter(|r| !r.is_empty()) else { return Ok(Json(json!({ "repo": null }))) };
    let row = sqlx::query("select branch, work_branch, shipped_to, shipped_sha, shipped_at, pr_number, pr_url, pr_state from conversations where id = $1").bind(id).fetch_one(&state.db).await?;
    let sha: Option<String> = row.try_get("shipped_sha")?;
    let to: Option<String> = row.try_get("shipped_to")?;
    let root = super::agent::workspace_path_for(&state, &task.owner_id, &id, None)?;
    let pending = waiting(&root, sha.as_deref()).await;
    let base = match row.try_get::<Option<String>, _>("branch")?.filter(|b| !b.is_empty()) {
        Some(b) => Some(b),
        None if root.join(".git").exists() => states::base_of(&root).await.ok().map(|b| b.0),
        None => None,
    };
    // GitHub's side. A part it doesn't answer (or doesn't allow) is left out.
    let (mut checks, mut deploy, mut site) = (Value::Null, Value::Null, Value::Null);
    if let Ok(Some(token)) = github_app::token_for_repo(&state, task.owner_id, &repo).await {
        let http = net_guard::client();
        let ask = async {
            let (list, runs, status) = tokio::join!(
                github::deployments(http, &token, &repo),
                async { match &sha { Some(s) => github::check_runs(http, &token, &repo, s).await.ok(), None => None } },
                async { match &sha { Some(s) => github::commit_status(http, &token, &repo, s).await.ok(), None => None } },
            );
            if runs.is_some() || status.is_some() {
                checks = checks_of(runs.as_ref(), status.as_ref());
            }
            let list = list.ok().and_then(|v| v.as_array().cloned()).unwrap_or_default();
            let mine = list.iter().filter(|d| sha.is_some() && d["sha"].as_str() == sha.as_deref()).max_by_key(|d| is_production(d));
            if let Some(d) = mine {
                let s = github::deployment_status(http, &token, &repo, d["id"].as_u64().unwrap_or(0)).await.unwrap_or(Value::Null);
                let s = &s[0];
                deploy = json!({ "state": deploy_state(s["state"].as_str().unwrap_or("pending")), "host": host_of(d), "url": web(&s["environment_url"]), "log": web(&s["log_url"]), "production": is_production(d) });
            }
            // The site that is live already: a push to its branch updates it.
            if let Some(d) = list.iter().find(|d| is_production(d)) {
                let s = github::deployment_status(http, &token, &repo, d["id"].as_u64().unwrap_or(0)).await.unwrap_or(Value::Null);
                site = json!({ "host": host_of(d), "url": web(&s[0]["environment_url"]) });
            }
        };
        let _ = tokio::time::timeout(Duration::from_secs(10), ask).await;
    }
    Ok(Json(json!({
        "repo": repo,
        "base": base,
        // Where Push goes: the branch the task's chip shows.
        "target": row.try_get::<Option<String>, _>("work_branch")?.filter(|b| !b.is_empty()).or_else(|| base.clone()),
        "pending": pending,
        "canPush": task.is_mine() && task.member.can(perm::Perm::PrOpen),
        // In a team a person presses the button; the agent only commits.
        "agentPushes": task.member.kind == perm::Kind::Personal,
        "shipped": sha.as_ref().map(|s| json!({ "to": to, "sha": s, "at": row.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("shipped_at").ok().flatten(), "direct": to.is_some() && to == base, "url": format!("https://github.com/{repo}/commit/{s}") })),
        "pr": row.try_get::<Option<i32>, _>("pr_number")?.map(|n| json!({ "number": n, "url": row.try_get::<Option<String>, _>("pr_url").ok().flatten(), "state": row.try_get::<Option<String>, _>("pr_state").ok().flatten() })),
        "checks": checks,
        "deploy": deploy,
        "site": site,
    })))
}

#[derive(Deserialize)]
pub struct Push {
    pub message: String,
}

/// The person pressed "Push to …": the branch the task works on. The same rules as opening a pull
/// request: only the task's starter, the workspace's policy and sign-off,
/// and never while the agent works.
pub async fn push(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(body): Json<Push>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::OpenPr).await?;
    let Some(repo) = task.repo.clone().filter(|r| !r.is_empty()) else {
        return Err(AppError::BadRequest("This task has no repository yet.".into()));
    };
    perm::repo_allowed(&state, &task.member, &repo).await?;
    let message = body.message.trim();
    if message.is_empty() || message.len() > 200 {
        return Err(AppError::BadRequest("Say in a few words what changed (up to 200 characters).".into()));
    }
    if let Some(approval) = super::policy::may_open_pr(&state, &task.member, id, &repo, message).await? {
        return Err(AppError::Detail(StatusCode::CONFLICT, "needs_review", "This change needs a person's sign-off first. The request is in the reviewers' inbox; you can push once they approve.".into(), json!({ "approval": approval })));
    }
    let live: bool = sqlx::query_scalar("select exists(select 1 from runs where conversation_id = $1 and status in ('queued', 'running'))").bind(id).fetch_one(&state.db).await?;
    if live {
        return Err(AppError::Conflict("The agent is still working on this task. Push once it has finished.".into()));
    }
    let token = github_app::token_for_repo(&state, auth.user_id, &repo).await?.ok_or_else(|| AppError::Detail(StatusCode::CONFLICT, "connect_github", "Connect GitHub first.".into(), json!({})))?;
    let root = super::agent::workspace_path_for(&state, &task.owner_id, &id, None)?;
    if !root.join(".git").exists() {
        return Err(AppError::Conflict("There is nothing new to push.".into()));
    }
    let own = publish::load(&state.db, id, auth.user_id).await.map_err(|e| AppError::Internal(e.to_string()))?.is_some_and(|t| t.work.is_some());
    if own {
        let done = publish::push(&state.db, net_guard::client(), &token, &root, id, auth.user_id, message).await.map_err(|e| AppError::BadRequest(e.to_string()))?;
        return pushed(&state, &headers, auth.user_id, task.workspace_id, id, &done.repo, &done.branch, &done.sha, "task.pushed").await;
    }
    let done = match publish::push_direct(&state.db, net_guard::client(), &token, &root, id, auth.user_id, message).await {
        Ok(d) => d,
        Err(e) => {
            if let Some(publish::Moved(card)) = e.downcast_ref::<publish::Moved>() {
                states::set(&state.db, id, Some(card.clone())).await.map_err(|e| AppError::Internal(e.to_string()))?;
                return Err(AppError::Detail(StatusCode::CONFLICT, "conflict", format!("{e}. The agent can fit your work on top of it."), card.clone()));
            }
            return Err(AppError::BadRequest(e.to_string()));
        }
    };
    pushed(&state, &headers, auth.user_id, task.workspace_id, id, &done.repo, &done.base, &done.sha, "task.pushed_to_base").await
}

/// Notes a push in the task and the audit log.
#[allow(clippy::too_many_arguments)]
async fn pushed(state: &AppState, headers: &HeaderMap, user: Uuid, workspace: Uuid, id: Uuid, repo: &str, branch: &str, sha: &str, what: &'static str) -> AppResult<Json<Value>> {
    let url = format!("https://github.com/{repo}/commit/{sha}");
    let note = format!("Pushed to `{branch}`: [{}]({url})", &sha[..sha.len().min(7)]);
    sqlx::query("insert into messages (id, conversation_id, user_id, role, content, parts) values ($1, $2, $3, 'assistant', $4, $5)")
        .bind(Uuid::now_v7())
        .bind(id)
        .bind(user)
        .bind(&note)
        .bind(json!([{ "type": "text", "text": note }]))
        .execute(&state.db)
        .await?;
    // Not "merged": that would clear the working copy, and people go on.
    crate::agent::team::set_state(&state.db, id, "idle", None).await.map_err(super::team::internal)?;
    audit::write(&state.db, Audit::person(user, what).workspace(workspace).target("task", id, Some(repo)).after(json!({ "branch": branch, "sha": sha })).req(headers)).await?;
    Ok(Json(json!({ "branch": branch, "sha": sha, "url": url })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_hosts_and_checks_report() {
        let d = json!({ "creator": { "login": "vercel[bot]" }, "environment": "Production" });
        assert_eq!(host_of(&d), "Vercel");
        assert!(is_production(&d) && !is_production(&json!({ "environment": "Preview" })));
        assert_eq!(host_of(&json!({ "creator": { "login": "octocat" }, "environment": "github-pages" })), "GitHub Pages");
        assert_eq!((deploy_state("success"), deploy_state("error"), deploy_state("in_progress")), ("live", "failed", "pending"));
        let c = checks_of(
            Some(&json!({ "check_runs": [{ "name": "test", "status": "completed", "conclusion": "failure", "html_url": "javascript:x" }, { "name": "lint", "status": "queued" }] })),
            Some(&json!({ "statuses": [{ "context": "Vercel", "state": "success" }] })),
        );
        assert_eq!((c["passed"].as_i64(), c["failed"].as_i64(), c["pending"].as_i64()), (Some(1), Some(1), Some(1)));
        assert_eq!(c["failures"][0], json!({ "name": "test", "url": null }));
    }
}

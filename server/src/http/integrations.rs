use axum::{Json, extract::{Path, State}, http::HeaderMap};
use serde::Deserialize;
use serde_json::json;

use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

#[derive(Deserialize)]
pub struct IntegrationAction {
    #[serde(default)]
    action: Option<String>,
    #[serde(default, rename = "phoneType")]
    phone_type: Option<String>,
    #[serde(default, rename = "dmPolicy")]
    dm_policy: Option<String>,
    #[serde(default, rename = "allowFrom")]
    allow_from: Vec<String>,
}

pub async fn whatsapp_status(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<serde_json::Value>> {
    super::perm::authed(&state, &headers).await?;
    Ok(Json(json!({ "connected": false })))
}

pub async fn telegram_status(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<serde_json::Value>> {
    super::perm::authed(&state, &headers).await?;
    Ok(Json(json!({ "connected": false })))
}

pub async fn whatsapp_onboarding(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<serde_json::Value>> {
    super::perm::authed(&state, &headers).await?;
    Ok(Json(json!({
        "phoneType": null,
        "dmPolicy": "pairing",
        "allowFrom": []
    })))
}

pub async fn whatsapp_action(State(state): State<AppState>, headers: HeaderMap, Json(payload): Json<IntegrationAction>) -> AppResult<Json<serde_json::Value>> {
    super::perm::authed(&state, &headers).await?;
    let action = payload.action.as_deref().unwrap_or("status");
    let response = match action {
        "qr" => json!({
            "sessionId": "local-rust-session",
            "qrDataUrl": null,
            "message": "WhatsApp pairing is handled by the Rust backend. Configure the adapter process to enable QR pairing."
        }),
        "disconnect" => json!({ "ok": true, "connected": false }),
        "onboarding" => json!({
            "ok": true,
            "phoneType": payload.phone_type,
            "dmPolicy": payload.dm_policy.unwrap_or_else(|| "pairing".to_owned()),
            "allowFrom": payload.allow_from
        }),
        _ => json!({ "ok": true, "connected": false }),
    };
    Ok(Json(response))
}

pub async fn github_status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<serde_json::Value>> {
    let user_id = super::perm::authed(&state, &headers).await?.user_id;
    Ok(Json(super::github_app::status(&state, user_id).await?))
}

#[derive(Deserialize, Default)]
pub struct ReposQuery {
    /// Every repository the GitHub account reaches, for someone who may
    /// connect new ones (creating a workspace, choosing a group's repos).
    #[serde(default)]
    pub all: Option<String>,
    /// Read from GitHub now: they just changed what the app may reach.
    #[serde(default)]
    pub fresh: Option<String>,
}

/// The user's repositories for the repo picker, the ones they are busy with
/// first: by their last task here or its last push. In a team workspace, only
/// those their groups can open.
pub async fn github_repos(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(q): axum::extract::Query<ReposQuery>,
) -> AppResult<Json<serde_json::Value>> {
    let auth = super::perm::authed(&state, &headers).await?;
    let member = super::perm::current(&state, &auth).await?;
    let yes = |v: &Option<String>| matches!(v.as_deref(), Some("1" | "true"));
    let allowed = if yes(&q.all) && (member.can(super::perm::Perm::RepoConnect) || member.kind == super::perm::Kind::Personal) {
        None
    } else {
        super::perm::allowed_repos(&state, &member).await?
    };
    let (list, coming) = super::repo_list::of(&state, auth.user_id, yes(&q.fresh)).await?;
    let used: Vec<(String, i64, chrono::DateTime<chrono::Utc>)> = sqlx::query_as(
        "select lower(repo), count(*), max(updated_at) from conversations where workspace_id = $1 and user_id = $2 and repo is not null group by 1",
    )
    .bind(member.workspace_id)
    .bind(auth.user_id)
    .fetch_all(&state.db)
    .await?;
    let used: std::collections::HashMap<_, _> = used.into_iter().map(|(r, n, at)| (r, (n, at))).collect();
    let mut rows: Vec<_> = list
        .repos
        .iter()
        .filter(|r| super::perm::repo_in(&allowed, &r.full_name))
        .map(|r| {
            let (tasks, at) = used.get(&r.full_name.to_ascii_lowercase()).map_or((0, None), |u| (u.0, Some(u.1)));
            let pushed = r.pushed_at.as_deref().and_then(|p| chrono::DateTime::parse_from_rfc3339(p).ok()).map(|p| p.to_utc());
            (r, tasks, at, at.max(pushed))
        })
        .collect();
    rows.sort_by_key(|r| (r.0.archived, std::cmp::Reverse(r.3)));
    let repos: Vec<_> = rows
        .into_iter()
        .map(|(r, tasks, last_task, active)| {
            let mut v = serde_json::to_value(r).unwrap_or_default();
            v["tasks"] = json!(tasks);
            v["last_task_at"] = json!(last_task);
            v["active_at"] = json!(active);
            v
        })
        .collect();
    // refreshing: this is the list from before, and a newer one is coming.
    Ok(Json(json!({ "repos": repos, "repositorySelection": list.selection, "refreshing": coming })))
}

#[derive(Deserialize)]
pub struct BranchesQuery {
    pub repo: String,
}

pub async fn github_branches(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(q): axum::extract::Query<BranchesQuery>,
) -> AppResult<Json<serde_json::Value>> {
    let user_id = super::perm::authed(&state, &headers).await?.user_id;
    let repo = q.repo.trim();
    let ok = repo.split_once('/').is_some_and(|(o, n)| {
        let part = |s: &str| !s.is_empty() && s.len() <= 100 && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
        part(o) && part(n) && !n.contains('/') && n != "." && n != ".."
    });
    if !ok {
        return Err(AppError::BadRequest("repo must look like owner/name".into()));
    }
    let auth = super::perm::Authed { user_id, session_id: None };
    let member = super::perm::current(&state, &auth).await?;
    super::perm::repo_allowed(&state, &member, repo).await?;
    Ok(Json(super::repo_list::branches(&state, user_id, repo).await?))
}

/// DELETE /integrations/github/repos/{owner}/{name}: the agents lose the
/// repository (it leaves the GitHub App's installation).
pub async fn github_remove_repo(State(state): State<AppState>, headers: HeaderMap, Path((owner, name)): Path<(String, String)>) -> AppResult<Json<serde_json::Value>> {
    let auth = super::perm::authed(&state, &headers).await?;
    let member = super::perm::current(&state, &auth).await?;
    if member.kind != super::perm::Kind::Personal {
        member.require(super::perm::Perm::RepoConnect)?;
    }
    let repo = format!("{owner}/{name}");
    if !super::agent::valid_repo(&repo) {
        return Err(AppError::BadRequest("that isn't a repository".into()));
    }
    super::github_app::remove_repo(&state, auth.user_id, &repo).await?;
    super::repo_list::forget(auth.user_id);
    super::audit::write(&state.db, super::audit::Audit::person(auth.user_id, "integration.github_repo_removed").workspace(member.workspace_id).target_named("repo", &repo).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "repo": repo })))
}

#[derive(Deserialize)]
pub struct Unlink {
    /// One account of several; without it, all of them.
    #[serde(default)]
    pub installation: Option<i64>,
}

pub async fn github_disconnect(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(q): axum::extract::Query<Unlink>,
) -> AppResult<Json<serde_json::Value>> {
    let user_id = super::perm::authed(&state, &headers).await?.user_id;
    let gone = super::github_app::unlink(&state.db, user_id, q.installation).await?;
    super::audit::write(&state.db, super::audit::Audit::person(user_id, "integration.github_disconnected").target_named("integration", "github").before(json!({ "accounts": gone })).req(&headers)).await?;
    let left = super::github_app::linked(&state.db, user_id).await?.len();
    Ok(Json(json!({ "ok": true, "connected": left > 0, "left": left })))
}

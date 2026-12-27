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
}

/// The user's repositories, most recently updated first, for the repo
/// picker. In a team workspace, only those their groups can open.
pub async fn github_repos(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Query(q): axum::extract::Query<ReposQuery>,
) -> AppResult<Json<serde_json::Value>> {
    let auth = super::perm::authed(&state, &headers).await?;
    let member = super::perm::current(&state, &auth).await?;
    let mut out = super::github_app::repos(&state, auth.user_id).await?;
    let want_all = matches!(q.all.as_deref(), Some("1" | "true"));
    let allowed = if want_all && (member.can(super::perm::Perm::RepoConnect) || member.kind == super::perm::Kind::Personal) {
        None
    } else {
        super::perm::allowed_repos(&state, &member).await?
    };
    if allowed.is_some() {
        if let Some(list) = out.get_mut("repos").and_then(|v| v.as_array_mut()) {
            list.retain(|r| r.get("full_name").and_then(|n| n.as_str()).is_some_and(|n| super::perm::repo_in(&allowed, n)));
        }
    }
    Ok(Json(out))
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
    Ok(Json(super::github_app::branches(&state, user_id, repo).await?))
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
    super::audit::write(&state.db, super::audit::Audit::person(auth.user_id, "integration.github_repo_removed").workspace(member.workspace_id).target_named("repo", &repo).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "repo": repo })))
}

pub async fn github_disconnect(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<serde_json::Value>> {
    let user_id = super::perm::authed(&state, &headers).await?.user_id;

    sqlx::query("delete from oauth_accounts where user_id = $1 and provider in ('github', 'github_app')")
        .bind(user_id)
        .execute(&state.db)
        .await?;
    super::audit::write(&state.db, super::audit::Audit::person(user_id, "integration.github_disconnected").target_named("integration", "github").req(&headers)).await?;

    Ok(Json(json!({ "ok": true, "connected": false })))
}

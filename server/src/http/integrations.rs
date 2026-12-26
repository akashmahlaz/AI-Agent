use axum::{Json, extract::State, http::HeaderMap};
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

pub async fn whatsapp_status() -> AppResult<Json<serde_json::Value>> {
    Ok(Json(json!({ "connected": false })))
}

pub async fn telegram_status() -> AppResult<Json<serde_json::Value>> {
    Ok(Json(json!({ "connected": false })))
}

pub async fn whatsapp_onboarding() -> AppResult<Json<serde_json::Value>> {
    Ok(Json(json!({
        "phoneType": null,
        "dmPolicy": "pairing",
        "allowFrom": []
    })))
}

pub async fn whatsapp_action(Json(payload): Json<IntegrationAction>) -> AppResult<Json<serde_json::Value>> {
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
    let token = super::token_from_request(&headers).ok_or(AppError::Unauthorized)?;
    let user_id = super::decode_claims_public(&state, token)?;
    Ok(Json(super::github_app::status(&state, user_id).await?))
}

/// The user's repositories, most recently updated first, for the repo picker.
pub async fn github_repos(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<serde_json::Value>> {
    let token = super::token_from_request(&headers).ok_or(AppError::Unauthorized)?;
    let user_id = super::decode_claims_public(&state, token)?;
    Ok(Json(super::github_app::repos(&state, user_id).await?))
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
    let token = super::token_from_request(&headers).ok_or(AppError::Unauthorized)?;
    let user_id = super::decode_claims_public(&state, token)?;
    let repo = q.repo.trim();
    let ok = repo.split_once('/').is_some_and(|(o, n)| {
        let part = |s: &str| !s.is_empty() && s.len() <= 100 && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
        part(o) && part(n) && !n.contains('/') && n != "." && n != ".."
    });
    if !ok {
        return Err(AppError::BadRequest("repo must look like owner/name".into()));
    }
    Ok(Json(super::github_app::branches(&state, user_id, repo).await?))
}

pub async fn github_disconnect(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<serde_json::Value>> {
    let token = super::token_from_request(&headers).ok_or(AppError::Unauthorized)?;
    let user_id = super::decode_claims_public(&state, token)?;

    sqlx::query("delete from oauth_accounts where user_id = $1 and provider in ('github', 'github_app')")
        .bind(user_id)
        .execute(&state.db)
        .await?;

    Ok(Json(json!({ "ok": true, "connected": false })))
}

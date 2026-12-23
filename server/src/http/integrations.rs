use axum::{Json, extract::State, http::HeaderMap};
use serde::Deserialize;
use serde_json::json;
use sqlx::Row;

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
    let row = sqlx::query(
        "select provider_account_id, scopes, updated_at from oauth_accounts
             where user_id = $1 and provider = 'github'
             order by updated_at desc limit 1",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?;
    // Whether this server can link GitHub with OAuth (a GitHub App or OAuth
    // app is configured), or only takes a pasted token.
    let oauth = state.config.github_client_id.is_some() && state.config.github_client_secret.is_some();
    match row {
        None => Ok(Json(json!({ "connected": false, "oauth": oauth }))),
        Some(row) => {
            let account_id: String = row.try_get("provider_account_id")?;
            // Best-effort fetch of login from GitHub. Cheap call, cached on
            // their CDN. We swallow errors and just return the id.
            let login = fetch_github_login(&state, user_id).await.ok().flatten();
            Ok(Json(json!({
                "connected": true,
                "accountId": account_id,
                "login": login,
                "oauth": oauth,
            })))
        }
    }
}

/// One pooled client for GitHub calls made by these endpoints, so each
/// request reuses the connection instead of a fresh TLS handshake.
fn github_http() -> &'static reqwest::Client {
    static CLIENT: std::sync::LazyLock<reqwest::Client> = std::sync::LazyLock::new(|| {
        reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(20))
            .user_agent("operonx")
            .build()
            .expect("building GitHub HTTP client")
    });
    &CLIENT
}

async fn github_token(state: &AppState, user_id: uuid::Uuid) -> AppResult<Option<String>> {
    let row = sqlx::query(
        "select access_token_ciphertext from oauth_accounts
             where user_id = $1 and provider = 'github'
             order by updated_at desc limit 1",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?;
    Ok(row
        .and_then(|r| r.try_get::<Option<String>, _>("access_token_ciphertext").ok().flatten())
        .filter(|t| !t.is_empty()))
}

/// The user's repositories, most recently updated first, for the repo picker.
pub async fn github_repos(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<serde_json::Value>> {
    let token = super::token_from_request(&headers).ok_or(AppError::Unauthorized)?;
    let user_id = super::decode_claims_public(&state, token)?;
    let Some(gh) = github_token(&state, user_id).await? else {
        return Ok(Json(json!({ "repos": [] })));
    };
    let repos = crate::agent::github::list_repos(github_http(), &gh, None, 100)
        .await
        .map_err(|err| AppError::ServiceUnavailable(format!("github repos: {err}")))?;
    Ok(Json(repos))
}

async fn fetch_github_login(state: &AppState, user_id: uuid::Uuid) -> AppResult<Option<String>> {
    let Some(token) = github_token(state, user_id).await? else {
        return Ok(None);
    };
    let resp = github_http()
        .get("https://api.github.com/user")
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|err| AppError::ServiceUnavailable(format!("github user: {err}")))?;
    if !resp.status().is_success() {
        return Ok(None);
    }
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|err| AppError::ServiceUnavailable(format!("github user: {err}")))?;
    Ok(body
        .get("login")
        .and_then(|v| v.as_str())
        .map(str::to_owned))
}

#[derive(Deserialize)]
pub struct ConnectTokenPayload {
    pub token: String,
}

pub async fn github_connect_token(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<ConnectTokenPayload>,
) -> AppResult<Json<serde_json::Value>> {
    let token = super::token_from_request(&headers).ok_or(AppError::Unauthorized)?;
    let user_id = super::decode_claims_public(&state, token)?;
    let raw_token = payload.token.trim();
    if raw_token.is_empty() {
        return Err(AppError::BadRequest("Token cannot be empty".into()));
    }

    let http_client = reqwest::Client::new();
    let resp = http_client
        .get("https://api.github.com/user")
        .header(reqwest::header::USER_AGENT, "operonx")
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .bearer_auth(raw_token)
        .send()
        .await
        .map_err(|err| AppError::ServiceUnavailable(format!("GitHub API request failed: {err}")))?;

    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        return Err(AppError::BadRequest("Invalid GitHub token or token has expired".into()));
    }
    if !resp.status().is_success() {
        return Err(AppError::ServiceUnavailable(format!(
            "GitHub API responded with status {}",
            resp.status()
        )));
    }

    let scopes_header = resp
        .headers()
        .get("x-oauth-scopes")
        .and_then(|h| h.to_str().ok())
        .unwrap_or("repo,read:user,user:email");
    let scopes: Vec<String> = scopes_header
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|err| AppError::ServiceUnavailable(format!("Failed to parse GitHub profile: {err}")))?;

    let account_id = body
        .get("id")
        .and_then(|v| v.as_i64().map(|n| n.to_string()).or_else(|| v.as_str().map(str::to_owned)))
        .ok_or_else(|| AppError::Internal("Missing GitHub user ID".into()))?;
    let login = body
        .get("login")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
        .to_string();
    let name = body.get("name").and_then(|v| v.as_str());

    sqlx::query(
        "insert into oauth_accounts (id, user_id, provider, provider_account_id, access_token_ciphertext, scopes)
             values ($1, $2, 'github', $3, $4, $5)
             on conflict (provider, provider_account_id) do update
                 set user_id = excluded.user_id,
                     access_token_ciphertext = excluded.access_token_ciphertext,
                     scopes = excluded.scopes,
                     updated_at = now()",
    )
    .bind(uuid::Uuid::now_v7())
    .bind(user_id)
    .bind(&account_id)
    .bind(raw_token)
    .bind(&scopes)
    .execute(&state.db)
    .await?;

    if let Some(display_name) = name {
        let _ = sqlx::query(
            "update users set display_name = coalesce(display_name, $1), updated_at = now() where id = $2",
        )
        .bind(display_name)
        .bind(user_id)
        .execute(&state.db)
        .await;
    }

    Ok(Json(json!({
        "ok": true,
        "connected": true,
        "login": login,
        "accountId": account_id
    })))
}

pub async fn github_disconnect(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<serde_json::Value>> {
    let token = super::token_from_request(&headers).ok_or(AppError::Unauthorized)?;
    let user_id = super::decode_claims_public(&state, token)?;

    sqlx::query("delete from oauth_accounts where user_id = $1 and provider = 'github'")
        .bind(user_id)
        .execute(&state.db)
        .await?;

    Ok(Json(json!({ "ok": true, "connected": false })))
}

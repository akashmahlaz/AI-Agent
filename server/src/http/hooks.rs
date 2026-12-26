//! Outbound webhooks (integrations.html, Webhooks): task events sent to an
//! HTTPS endpoint the workspace owns, signed so the receiver can check them,
//! and retried for 24 hours when the endpoint is down.
//!
//! Each delivery carries `X-Lovecode-Event`, `X-Lovecode-Delivery` and
//! `X-Lovecode-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`
//! made with the webhook's secret (shown once when it is made).
//!
//!   GET    /webhooks                list
//!   POST   /webhooks                {url, events} → the secret, once
//!   POST   /webhooks/{id}/test      send a signed test event now; its status
//!   DELETE /webhooks/{id}

use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{delete, get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Member},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

/// The events the page offers, by their wire names.
pub const EVENTS: [(&str, &str); 4] = [("task.started", "Task started"), ("task.ready_for_review", "Ready for review"), ("pull_request.opened", "Pull request opened"), ("task.failed", "Task failed")];
/// Gaps between tries; past 24 hours a delivery gives up.
const BACKOFF: [u64; 8] = [60, 300, 900, 1800, 3600, 7200, 14400, 28800];

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/webhooks", get(list).post(create))
        .route("/webhooks/{id}", delete(remove))
        .route("/webhooks/{id}/test", post(test))
}

async fn admin(state: &AppState, headers: &HeaderMap) -> AppResult<(perm::Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::current(state, &auth).await?;
    m.require_admin()?;
    Ok((auth, m))
}

pub fn sign(secret: &str, t: i64, body: &str) -> String {
    use hmac::{KeyInit, Mac};
    let mut mac = hmac::Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(format!("{t}.{body}").as_bytes());
    let tag = mac.finalize().into_bytes();
    format!("t={t},v1={}", tag.iter().map(|b| format!("{b:02x}")).collect::<String>())
}

/// An https URL to a public host (never the server's own network).
fn check_url(url: &str) -> AppResult<String> {
    let u = url.trim();
    if u.is_empty() {
        return Err(AppError::BadRequest("Add the address that should receive events.".into()));
    }
    if !u.starts_with("https://") {
        return Err(AppError::BadRequest("Use a full https:// address. Plain http is refused.".into()));
    }
    crate::agent::net_guard::check_url(u).map_err(|_| AppError::BadRequest("That address can't be reached from here: private and local addresses are refused.".into()))?;
    Ok(u.to_owned())
}

fn random_secret() -> String {
    let mut b = [0u8; 24];
    let _ = aws_lc_rs::rand::fill(&mut b);
    format!("whsec_{}", b.iter().map(|x| format!("{x:02x}")).collect::<String>())
}

/// GET /webhooks
pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let (_, m) = admin(&state, &headers).await?;
    let rows = sqlx::query("select id, url, events, enabled, last_status, last_at, created_at from webhooks where workspace_id = $1 order by created_at")
        .bind(m.workspace_id)
        .fetch_all(&state.db)
        .await?;
    Ok(Json(json!({ "webhooks": rows.iter().map(|r| json!({
        "id": r.get::<Uuid, _>("id"), "url": r.get::<String, _>("url"), "events": r.get::<Vec<String>, _>("events"),
        "enabled": r.get::<bool, _>("enabled"), "lastStatus": r.get::<Option<i32>, _>("last_status"),
        "lastAt": r.get::<Option<chrono::DateTime<chrono::Utc>>, _>("last_at"),
    })).collect::<Vec<_>>(), "events": EVENTS.iter().map(|(k, l)| json!({ "key": k, "label": l })).collect::<Vec<_>>() })))
}

#[derive(Deserialize)]
pub struct NewHook {
    pub url: String,
    pub events: Vec<String>,
}

/// POST /webhooks — the secret is in the answer once and never again.
pub async fn create(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<NewHook>) -> AppResult<Json<Value>> {
    let (auth, m) = admin(&state, &headers).await?;
    let url = check_url(&b.url)?;
    let events: Vec<String> = b.events.into_iter().filter(|e| EVENTS.iter().any(|(k, _)| k == e)).collect();
    if events.is_empty() {
        return Err(AppError::BadRequest("Choose at least one event.".into()));
    }
    let secret = random_secret();
    let id = Uuid::now_v7();
    let sealed = crate::tools::crypto::encrypt_token(&secret).map_err(|e| AppError::Internal(e.to_string()))?;
    sqlx::query("insert into webhooks (id, workspace_id, url, events, secret_ciphertext, created_by) values ($1, $2, $3, $4, $5, $6)")
        .bind(id)
        .bind(m.workspace_id)
        .bind(&url)
        .bind(&events)
        .bind(&sealed)
        .bind(auth.user_id)
        .execute(&state.db)
        .await?;
    audit::write_logged(&state.db, Audit::person(auth.user_id, "integration.webhook_created").workspace(m.workspace_id).target("webhook", id, Some(&url)).after(json!({ "events": events })).req(&headers)).await;
    Ok(Json(json!({ "id": id, "secret": secret, "url": url, "events": events })))
}

/// DELETE /webhooks/{id}
pub async fn remove(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, m) = admin(&state, &headers).await?;
    let n = sqlx::query("delete from webhooks where id = $1 and workspace_id = $2").bind(id).bind(m.workspace_id).execute(&state.db).await?.rows_affected();
    if n == 0 {
        return Err(AppError::NotFound("no such webhook".into()));
    }
    audit::write_logged(&state.db, Audit::person(auth.user_id, "integration.webhook_deleted").workspace(m.workspace_id).target("webhook", id, None).req(&headers)).await;
    Ok(Json(json!({ "ok": true })))
}

/// One signed POST; the status code, or why it didn't arrive.
async fn deliver(url: &str, secret: &str, event: &str, delivery: Uuid, body: &str) -> Result<u16, String> {
    let t = chrono::Utc::now().timestamp();
    let res = crate::agent::net_guard::client()
        .post(url)
        .timeout(Duration::from_secs(10))
        .header("content-type", "application/json")
        .header("user-agent", "lovecode-webhooks/1")
        .header("x-lovecode-event", event)
        .header("x-lovecode-delivery", delivery.to_string())
        .header("x-lovecode-signature", sign(secret, t, body))
        .body(body.to_owned())
        .send()
        .await
        .map_err(|e| e.to_string())?;
    Ok(res.status().as_u16())
}

/// POST /webhooks/{id}/test — sends a test event at once.
pub async fn test(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (_, m) = admin(&state, &headers).await?;
    let r = sqlx::query("select url, secret_ciphertext from webhooks where id = $1 and workspace_id = $2").bind(id).bind(m.workspace_id).fetch_optional(&state.db).await?.ok_or_else(|| AppError::NotFound("no such webhook".into()))?;
    let secret = crate::tools::crypto::decrypt_token(&r.get::<String, _>("secret_ciphertext")).map_err(|e| AppError::Internal(e.to_string()))?;
    let delivery = Uuid::now_v7();
    let body = json!({ "id": delivery, "type": "ping", "workspace": m.workspace_id, "created": chrono::Utc::now().to_rfc3339(), "data": { "test": true } }).to_string();
    let out = deliver(&r.get::<String, _>("url"), &secret, "ping", delivery, &body).await;
    let code = out.as_ref().ok().map(|c| *c as i32);
    sqlx::query("update webhooks set last_status = $2, last_at = now() where id = $1").bind(id).bind(code).execute(&state.db).await?;
    Ok(Json(match out {
        Ok(c) => json!({ "ok": (200..300).contains(&c), "status": c }),
        Err(e) => json!({ "ok": false, "error": e }),
    }))
}

/// A task event: queued for each of the workspace's webhooks that wants it.
/// One insert; the worker sends it.
pub async fn emit(db: &PgPool, workspace_id: Uuid, event: &str, data: Value) {
    let payload = json!({ "type": event, "workspace": workspace_id, "created": chrono::Utc::now().to_rfc3339(), "data": data });
    let res = sqlx::query(
        "insert into webhook_deliveries (id, webhook_id, event, payload)
         select gen_random_uuid(), w.id, $2, $3 from webhooks w where w.workspace_id = $1 and w.enabled and $2 = any(w.events)",
    )
    .bind(workspace_id)
    .bind(event)
    .bind(&payload)
    .execute(db)
    .await;
    if let Err(e) = res {
        tracing::warn!(error = %e, "queuing webhook deliveries failed");
    }
}

/// Sends what's due, a batch at a time, safely alongside other servers.
pub async fn deliver_due(db: &PgPool) -> anyhow::Result<usize> {
    let rows = sqlx::query(
        "update webhook_deliveries d set attempts = attempts + 1, next_at = now() + interval '5 minutes'
          where d.id in (select id from webhook_deliveries where status = 'pending' and next_at <= now() order by next_at limit 50 for update skip locked)
          returning d.id, d.webhook_id, d.event, d.payload, d.attempts, d.created_at,
                    (select url from webhooks w where w.id = d.webhook_id) as url,
                    (select secret_ciphertext from webhooks w where w.id = d.webhook_id) as secret",
    )
    .fetch_all(db)
    .await?;
    let n = rows.len();
    let jobs = rows.into_iter().map(|r| async move {
        let id: Uuid = r.get("id");
        let attempts: i32 = r.get("attempts");
        let created: chrono::DateTime<chrono::Utc> = r.get("created_at");
        let (Some(url), Some(secret)) = (r.get::<Option<String>, _>("url"), r.get::<Option<String>, _>("secret")) else { return };
        let Ok(secret) = crate::tools::crypto::decrypt_token(&secret) else { return };
        let mut payload: Value = r.get("payload");
        payload["id"] = json!(id);
        let body = payload.to_string();
        let out = deliver(&url, &secret, &r.get::<String, _>("event"), id, &body).await;
        let ok = matches!(out, Ok(c) if (200..300).contains(&c));
        let gap = BACKOFF.get((attempts as usize).saturating_sub(1)).copied().unwrap_or(28800);
        let give_up = !ok && chrono::Utc::now() + chrono::Duration::seconds(gap as i64) > created + chrono::Duration::hours(24);
        let _ = sqlx::query(
            "update webhook_deliveries set status = $2, response_code = $3, last_error = $4,
                    next_at = now() + make_interval(secs => $5), delivered_at = case when $2 = 'delivered' then now() else null end
              where id = $1",
        )
        .bind(id)
        .bind(if ok { "delivered" } else if give_up { "gave_up" } else { "pending" })
        .bind(out.as_ref().ok().map(|c| *c as i32))
        .bind(out.as_ref().err())
        .bind(gap as f64)
        .execute(db)
        .await;
        let _ = sqlx::query("update webhooks set last_status = $2, last_at = now() where id = $1").bind(r.get::<Uuid, _>("webhook_id")).bind(out.as_ref().ok().map(|c| *c as i32)).execute(db).await;
    });
    futures::future::join_all(jobs).await;
    Ok(n)
}

pub fn spawn_worker(db: PgPool) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(5));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tick.tick().await;
            if let Err(e) = deliver_due(&db).await {
                tracing::warn!(error = %e, "webhook deliveries");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn signature_is_hmac_of_time_and_body() {
        // HMAC-SHA256("key", "1.{}") computed independently.
        let s = super::sign("key", 1, "{}");
        assert_eq!(s, "t=1,v1=1ba6b8171186efc613e8bcc0cbdab2748f24984d7c5a84faa2637afa0e40d224");
        assert_ne!(super::sign("key", 2, "{}"), s);
    }
}

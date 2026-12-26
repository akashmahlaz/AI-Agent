//! Resend (https://resend.com/docs/api-reference/emails/send-email): one
//! POST per email with an Idempotency-Key, so a retry after a timeout
//! never sends twice (keys last 24 hours). Rate limits, quota resets, 5xx
//! answers and network errors are retried by the outbox; a bad request or
//! an unverified sender isn't.
//!
//! Its webhooks are signed the Svix way: HMAC-SHA256 over
//! "{svix-id}.{svix-timestamp}.{raw body}" with the base64 part of the
//! whsec_ secret, base64 in svix-signature as "v1,<sig>" (several, space
//! separated). Bounces and complaints mark the email's row, and an invite
//! whose email bounced shows as bounced on the members page.

use std::{sync::LazyLock, time::Duration};

use axum::{
    Json,
    body::Bytes,
    extract::State,
    http::{HeaderMap, StatusCode},
};
use base64ct::{Base64, Encoding};
use futures::future::BoxFuture;
use hmac::{KeyInit, Mac};
use serde_json::{Value, json};

use super::{Backend, Email, SendError};
use crate::state::AppState;

const ENDPOINT: &str = "https://api.resend.com/emails";

static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .connect_timeout(Duration::from_secs(5))
        .pool_idle_timeout(Duration::from_secs(90))
        .build()
        .expect("building the email HTTP client")
});

pub struct Resend {
    key: String,
    from: String,
}

impl Resend {
    pub fn new(key: String, from: String) -> Self {
        Resend { key, from }
    }
}

/// The JSON body Resend's send-email endpoint takes.
pub fn body(email: &Email, from: &str) -> Value {
    let mut b = json!({
        "from": from,
        "to": [email.to],
        "subject": email.subject,
        "text": email.text,
        // Tags: ASCII letters, numbers, _ and - only.
        "tags": [{ "name": "kind", "value": email.kind }],
    });
    if let Some(h) = &email.html {
        b["html"] = Value::String(h.clone());
    }
    if let Some(u) = &email.list_unsubscribe {
        b["headers"] = json!({ "List-Unsubscribe": format!("<{u}>"), "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    }
    b
}

/// Whether trying again later can help, from the status and error name.
pub fn retryable(status: u16, name: &str) -> bool {
    match status {
        // rate_limit_exceeded and daily_quota_exceeded clear with time;
        // a monthly quota needs a plan change.
        429 => name != "monthly_quota_exceeded",
        // Another request with the same key is still in progress.
        409 => name == "concurrent_idempotent_requests" || name == "resource_locked",
        500..=599 => true,
        _ => false,
    }
}

impl Backend for Resend {
    fn name(&self) -> &'static str {
        "resend"
    }

    fn deliver<'a>(&'a self, email: &'a Email, key: &'a str) -> BoxFuture<'a, Result<Option<String>, SendError>> {
        Box::pin(async move {
            let res = HTTP
                .post(ENDPOINT)
                .bearer_auth(&self.key)
                .header("Idempotency-Key", key)
                .json(&body(email, &self.from))
                .send()
                .await
                .map_err(|e| SendError::retry(format!("could not reach Resend: {e}")))?;
            let status = res.status().as_u16();
            let v: Value = res.json().await.unwrap_or(Value::Null);
            if (200..300).contains(&status) {
                return Ok(v["id"].as_str().map(str::to_owned));
            }
            let name = v["name"].as_str().unwrap_or_default();
            let msg = format!("Resend {status} {name}: {}", v["message"].as_str().unwrap_or_default());
            Err(if retryable(status, name) { SendError::retry(msg) } else { SendError::fatal(msg) })
        })
    }
}

/// Checks a webhook's Svix signature; `now` in unix seconds. Signatures
/// older or newer than 5 minutes are refused.
pub fn verify(secret: &str, id: &str, timestamp: &str, signatures: &str, body: &[u8], now: i64) -> bool {
    let Ok(ts) = timestamp.parse::<i64>() else { return false };
    if (now - ts).abs() > 300 {
        return false;
    }
    let Ok(key) = Base64::decode_vec(secret.strip_prefix("whsec_").unwrap_or(secret)) else { return false };
    signatures.split(' ').filter_map(|s| s.strip_prefix("v1,")).filter_map(|s| Base64::decode_vec(s).ok()).any(|sig| {
        let mut mac = hmac::Hmac::<sha2::Sha256>::new_from_slice(&key).expect("any key length");
        mac.update(id.as_bytes());
        mac.update(b".");
        mac.update(timestamp.as_bytes());
        mac.update(b".");
        mac.update(body);
        // Constant-time comparison.
        mac.verify_slice(&sig).is_ok()
    })
}

/// POST /webhooks/resend: delivery reports from Resend.
pub async fn webhook(State(state): State<AppState>, headers: HeaderMap, raw: Bytes) -> Result<Json<Value>, StatusCode> {
    let Some(secret) = state.mailer.webhook_secret.as_deref() else { return Err(StatusCode::NOT_FOUND) };
    let h = |k: &str| headers.get(k).and_then(|v| v.to_str().ok()).unwrap_or_default();
    if !verify(secret, h("svix-id"), h("svix-timestamp"), h("svix-signature"), &raw, chrono::Utc::now().timestamp()) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let v: Value = serde_json::from_slice(&raw).map_err(|_| StatusCode::BAD_REQUEST)?;
    let Some(email_id) = v["data"]["email_id"].as_str() else { return Ok(Json(json!({ "ok": true }))) };
    let result = match v["type"].as_str().unwrap_or_default() {
        // A reply to a support email (Resend's inbound receiving).
        "email.received" => {
            if let Err(err) = crate::http::support::inbound(&state, &v["data"]).await {
                tracing::warn!("could not take in a support reply: {err:#}");
            }
            Ok(())
        }
        "email.delivered" => sqlx::query("update sent_emails set delivered_at = coalesce(delivered_at, now()) where provider_id = $1").bind(email_id).execute(&state.db).await.map(|_| ()),
        kind @ ("email.bounced" | "email.complained" | "email.suppressed") => {
            // A temporary bounce isn't final; Resend keeps trying.
            let bounce_type = v["data"]["bounce"]["type"].as_str().unwrap_or("Permanent");
            if kind == "email.bounced" && bounce_type.eq_ignore_ascii_case("transient") {
                return Ok(Json(json!({ "ok": true })));
            }
            let status = if kind == "email.complained" { "complained" } else { "bounced" };
            let why = v["data"]["bounce"]["message"].as_str().map(str::to_owned);
            mark(&state, email_id, status, why).await
        }
        _ => Ok(()),
    };
    result.map_err(|err| {
        tracing::warn!("could not record a Resend event: {err}");
        StatusCode::INTERNAL_SERVER_ERROR
    })?;
    Ok(Json(json!({ "ok": true })))
}

async fn mark(state: &AppState, email_id: &str, status: &str, why: Option<String>) -> Result<(), sqlx::Error> {
    let row: Option<(String, String, Option<uuid::Uuid>)> = sqlx::query_as(
        "update sent_emails set status = $2, bounced_at = now(), last_error = coalesce($3, last_error) where provider_id = $1
         returning kind, to_address, workspace_id",
    )
    .bind(email_id)
    .bind(status)
    .bind(why)
    .fetch_optional(&state.db)
    .await?;
    // An invite that couldn't be delivered shows as bounced to its admins.
    if let Some((kind, to, Some(ws))) = row {
        if kind == "invite" {
            sqlx::query("update workspace_invites set status = 'bounced' where workspace_id = $1 and lower(email) = lower($2) and status = 'pending'").bind(ws).bind(to).execute(&state.db).await?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signatures_are_checked_the_svix_way() {
        let secret = format!("whsec_{}", Base64::encode_string(b"a test signing key of some length"));
        let body = br#"{"type":"email.bounced","data":{"email_id":"x"}}"#;
        let mut mac = hmac::Hmac::<sha2::Sha256>::new_from_slice(b"a test signing key of some length").unwrap();
        mac.update(b"msg_1.1700000000.");
        mac.update(body);
        let sig = Base64::encode_string(&mac.finalize().into_bytes());
        let header = format!("v1,bogus v1,{sig}");
        assert!(verify(&secret, "msg_1", "1700000000", &header, body, 1700000100));
        // Too old, other body, other id, no v1 signature.
        assert!(!verify(&secret, "msg_1", "1700000000", &header, body, 1700000400));
        assert!(!verify(&secret, "msg_1", "1700000000", &header, b"{}", 1700000100));
        assert!(!verify(&secret, "msg_2", "1700000000", &header, body, 1700000100));
        assert!(!verify(&secret, "msg_1", "1700000000", &format!("v2,{sig}"), body, 1700000100));
    }

    #[test]
    fn retries_only_what_time_can_fix() {
        assert!(retryable(429, "rate_limit_exceeded") && retryable(429, "daily_quota_exceeded") && !retryable(429, "monthly_quota_exceeded"));
        assert!(retryable(409, "concurrent_idempotent_requests") && !retryable(409, "invalid_idempotent_request"));
        assert!(retryable(500, "application_error") && retryable(503, "service_unavailable"));
        assert!(!retryable(403, "validation_error") && !retryable(422, "missing_required_field") && !retryable(401, "missing_api_key"));
    }

    #[test]
    fn the_body_has_what_resend_needs() {
        let e = Email { kind: "verify", to: "a@b.example".into(), subject: "S".into(), text: "T".into(), html: Some("<p>H</p>".into()), workspace_id: None, list_unsubscribe: None };
        let b = body(&e, "lovecode <hi@mail.example>");
        assert_eq!(b["to"], json!(["a@b.example"]));
        assert_eq!(b["from"], "lovecode <hi@mail.example>");
        assert_eq!(b["html"], "<p>H</p>");
        assert_eq!(b["tags"][0]["value"], "verify");
        assert!(b.get("headers").is_none());
        let e = Email { list_unsubscribe: Some("https://api.example/email/unsubscribe?t=x".into()), ..e };
        let b = body(&e, "x <hi@mail.example>");
        assert_eq!(b["headers"]["List-Unsubscribe"], "<https://api.example/email/unsubscribe?t=x>");
        assert_eq!(b["headers"]["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
    }
}

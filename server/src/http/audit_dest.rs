//! Streaming the audit log out (audit.html, Export → Stream to a
//! destination): Datadog (its HTTP logs intake), Amazon S3 (one JSON-lines
//! file per hour, written with a role the workspace's AWS account lets us
//! assume) or an HTTPS endpoint (one POST per event, signed with HMAC-SHA256).
//! A worker delivers what's new every 30 seconds; a failing destination
//! keeps its place and retries, and events still undelivered after 72 hours
//! are dropped and counted.

use std::{
    net::{IpAddr, SocketAddr},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{get, post, put},
};
use chrono::{DateTime, Timelike, Utc};
use hmac::{KeyInit, Mac};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    audit_read::{self, Bound},
    perm::{self, Member, Perm},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
    tools::crypto,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/audit/destinations", get(list).post(create))
        .route("/workspaces/{id}/audit/destinations/test", post(test))
        .route("/workspaces/{id}/audit/destinations/{did}", put(update).delete(stop))
        .route("/workspaces/{id}/audit/destinations/{did}/restore", post(restore))
}

/// How long undelivered events keep being retried.
const RETRY_HOURS: i64 = 72;
/// Events per delivery round, per destination.
const BATCH: i64 = 500;

/// Tests deliver to a server on this machine; nothing else may.
pub(crate) static ALLOW_LOCAL: AtomicBool = AtomicBool::new(false);

async fn admin(state: &AppState, headers: &HeaderMap, ws: Uuid, p: Perm) -> AppResult<Member> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require(Perm::AuditRead)?;
    m.require(p)?;
    Ok(m)
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

#[derive(Deserialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Body {
    #[serde(default)]
    kind: String,
    #[serde(default)]
    config: Value,
    /// Datadog's API key (kept sealed; never shown again).
    api_key: Option<String>,
    /// HTTPS: make a new signing secret.
    #[serde(default)]
    rotate_secret: bool,
    /// HTTPS: the signing secret the page made and showed (whsec_…); the
    /// server makes one when it isn't given.
    secret: Option<String>,
    /// Test: a saved destination to test as it is.
    id: Option<Uuid>,
}

/// A destination checked and ready to deliver to.
#[derive(Debug, Clone)]
pub enum Dest {
    Datadog { site: String, tags: String, key: String },
    S3 { bucket: String, region: String, role: String },
    Https { url: url::Url, secret: String },
}

fn site_host(site: &str) -> Option<&'static str> {
    // Datadog's logs intake per site (docs.datadoghq.com/api/latest/logs).
    match site {
        "US1" => Some("http-intake.logs.datadoghq.com"),
        "EU1" => Some("http-intake.logs.datadoghq.eu"),
        "AP1" => Some("http-intake.logs.ap1.datadoghq.com"),
        _ => None,
    }
}

fn str_in(v: &Value, k: &str) -> String {
    v.get(k).and_then(Value::as_str).map(str::trim).unwrap_or("").to_owned()
}

/// Checks a kind and its fields, the same checks the dialog makes.
fn check(kind: &str, config: &Value, secret: Option<String>) -> AppResult<(Value, Dest)> {
    let bad = |m: &str| AppError::BadRequest(m.into());
    match kind {
        "datadog" => {
            let site = str_in(config, "site").to_uppercase();
            site_host(&site).ok_or_else(|| bad("Pick a Datadog site: US1, EU1 or AP1."))?;
            let key = secret.ok_or_else(|| bad("Paste the API key from Datadog."))?;
            if key.len() != 32 || !key.chars().all(|c| c.is_ascii_alphanumeric()) {
                return Err(bad("Paste the API key from Datadog: 32 letters and numbers."));
            }
            let tags = str_in(config, "tags");
            let tags = if tags.is_empty() { "source:lovecode".to_owned() } else { tags.chars().take(500).collect() };
            Ok((json!({ "site": site, "tags": tags, "keyLast4": &key[28..] }), Dest::Datadog { site, tags, key }))
        }
        "s3" => {
            let bucket = str_in(config, "bucket");
            let ok_bucket = (3..=63).contains(&bucket.len())
                && bucket.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '.')
                && bucket.starts_with(|c: char| c.is_ascii_alphanumeric())
                && bucket.ends_with(|c: char| c.is_ascii_alphanumeric());
            if !ok_bucket {
                return Err(bad("Use the bucket's name: 3 to 63 lowercase letters, numbers, dots and dashes."));
            }
            let region = str_in(config, "region");
            if region.is_empty() || region.len() > 32 || !region.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
                return Err(bad("Pick the bucket's region, like ap-south-1."));
            }
            let role = str_in(config, "roleArn");
            if !role_arn_ok(&role) {
                return Err(bad("Use a role ARN like arn:aws:iam::123456789012:role/audit-writer."));
            }
            Ok((json!({ "bucket": bucket, "region": region, "roleArn": role }), Dest::S3 { bucket, region, role }))
        }
        "https" => {
            let raw = str_in(config, "url");
            let url = url::Url::parse(&raw).map_err(|_| bad("Use an https:// address."))?;
            let local_test = ALLOW_LOCAL.load(Ordering::Relaxed) && url.scheme() == "http";
            if (url.scheme() != "https" && !local_test) || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() {
                return Err(bad("Use an https:// address."));
            }
            let secret = secret.ok_or_else(|| AppError::Internal("no signing secret".into()))?;
            Ok((json!({ "url": url.as_str() }), Dest::Https { url, secret }))
        }
        _ => Err(bad("Pick Datadog, Amazon S3 or an HTTPS endpoint.")),
    }
}

fn role_arn_ok(arn: &str) -> bool {
    let Some(rest) = arn.strip_prefix("arn:aws:iam::") else { return false };
    let Some((account, role)) = rest.split_once(":role/") else { return false };
    account.len() == 12
        && account.chars().all(|c| c.is_ascii_digit())
        && !role.is_empty()
        && role.len() <= 512
        && role.chars().all(|c| c.is_ascii_alphanumeric() || "+=,.@_/-".contains(c))
}

fn new_secret() -> AppResult<String> {
    Ok(format!("whsec_{}", super::workspaces::random_token()?))
}

/// The page's secret when it's a strong one, else a new one.
fn secret_from(given: &Option<String>) -> AppResult<String> {
    match given.as_deref().and_then(|s| s.strip_prefix("whsec_")) {
        Some(rest) if rest.len() >= 43 && rest.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') => Ok(format!("whsec_{rest}")),
        _ => new_secret(),
    }
}

fn seal(s: &str) -> AppResult<String> {
    crypto::encrypt_token(s).map_err(|e| AppError::Internal(e.to_string()))
}

fn unseal(s: &str) -> AppResult<String> {
    crypto::decrypt_token(s).map_err(|e| AppError::Internal(e.to_string()))
}

fn label(kind: &str, config: &Value) -> String {
    match kind {
        "datadog" => format!("Datadog \u{b7} {}", str_in(config, "site")),
        "s3" => format!("Amazon S3 \u{b7} {}", str_in(config, "bucket")),
        _ => url::Url::parse(&str_in(config, "url")).ok().and_then(|u| u.host_str().map(str::to_owned)).unwrap_or_else(|| "HTTPS endpoint".into()),
    }
}

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

async fn row_json(db: &PgPool, r: &sqlx::postgres::PgRow) -> AppResult<Value> {
    let ws: Uuid = r.try_get("workspace_id")?;
    let kind: String = r.try_get("kind")?;
    let config: Value = r.try_get("config")?;
    let through: Option<Uuid> = r.try_get("delivered_through")?;
    let created: DateTime<Utc> = r.try_get("created_at")?;
    // Waiting: the workspace's events after the last delivered one (at most 10,000 counted).
    let queued: i64 = sqlx::query_scalar(
        "select count(*) from (select 1 from audit_logs a
          where a.workspace_id = $1 and ($2::uuid is null or a.id > $2) and a.created_at >= $3 limit 10000) x",
    )
    .bind(ws)
    .bind(through)
    .bind(created)
    .fetch_one(db)
    .await?;
    Ok(json!({
        "id": r.try_get::<Uuid, _>("id")?,
        "kind": kind,
        "label": label(&kind, &config),
        "config": config,
        "lastDeliveryAt": r.try_get::<Option<DateTime<Utc>>, _>("last_delivery_at")?,
        "lastError": r.try_get::<Option<String>, _>("last_error")?,
        "failingSince": r.try_get::<Option<DateTime<Utc>>, _>("failing_since")?,
        "dropped": r.try_get::<i32, _>("dropped")?,
        "queued": queued,
        "createdAt": created,
    }))
}

/// GET /workspaces/{id}/audit/destinations: where events stream, with the
/// last delivery, any error and how many wait.
pub async fn list(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws, Perm::AuditRead).await?;
    let rows = sqlx::query("select * from audit_destinations where workspace_id = $1 and stopped_at is null order by created_at").bind(ws).fetch_all(&state.db).await?;
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        out.push(row_json(&state.db, r).await?);
    }
    Ok(Json(json!({ "destinations": out })))
}

/// POST /workspaces/{id}/audit/destinations: start streaming. An HTTPS
/// endpoint's signing secret comes back this once.
pub async fn create(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<Body>) -> AppResult<Json<Value>> {
    let m = admin(&state, &headers, ws, Perm::AuditExport).await?;
    let secret = match b.kind.as_str() {
        "https" => Some(secret_from(&b.secret)?),
        "datadog" => b.api_key.clone().map(|k| k.trim().to_owned()),
        _ => None,
    };
    let (config, _) = check(&b.kind, &b.config, secret.clone())?;
    let id = Uuid::now_v7();
    let sealed = secret.as_deref().map(seal).transpose()?;
    // Streaming starts with the events from now on.
    let row = sqlx::query(
        "insert into audit_destinations (id, workspace_id, kind, config, secret_sealed, delivered_through, created_by)
         values ($1, $2, $3, $4, $5, (select id from audit_logs where workspace_id = $2 order by id desc limit 1), $6) returning *",
    )
    .bind(id)
    .bind(ws)
    .bind(&b.kind)
    .bind(&config)
    .bind(sealed)
    .bind(m.user_id)
    .fetch_one(&state.db)
    .await?;
    let lbl = label(&b.kind, &config);
    audit::write(&state.db, Audit::person(m.user_id, "audit.destination_added").workspace(ws).target("audit_destination", id, Some(&lbl)).after(config.clone()).req(&headers)).await?;
    let mut out = row_json(&state.db, &row).await?;
    if b.kind == "https" {
        out["secret"] = json!(secret);
    }
    Ok(Json(out))
}

/// PUT /workspaces/{id}/audit/destinations/{did}: change its fields (a new
/// Datadog key, a new address); `rotateSecret` makes a new signing secret.
pub async fn update(State(state): State<AppState>, headers: HeaderMap, Path((ws, did)): Path<(Uuid, Uuid)>, Json(b): Json<Body>) -> AppResult<Json<Value>> {
    let m = admin(&state, &headers, ws, Perm::AuditExport).await?;
    let old = sqlx::query("select kind, config, secret_sealed from audit_destinations where id = $1 and workspace_id = $2 and stopped_at is null")
        .bind(did)
        .bind(ws)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such destination".into()))?;
    let kind: String = old.try_get("kind")?;
    let before: Value = old.try_get("config")?;
    let kept = old.try_get::<Option<String>, _>("secret_sealed")?.map(|s| unseal(&s)).transpose()?;
    let fresh = match kind.as_str() {
        "https" if b.rotate_secret => Some(secret_from(&b.secret)?),
        "datadog" => b.api_key.clone().map(|k| k.trim().to_owned()).filter(|k| !k.is_empty()),
        _ => None,
    };
    let secret = fresh.clone().or(kept);
    let config = if b.config.is_null() { before.clone() } else { b.config.clone() };
    let (config, _) = check(&kind, &config, secret.clone())?;
    let row = sqlx::query(
        "update audit_destinations set config = $3, secret_sealed = $4, last_error = null, failing_since = null, updated_at = now()
          where id = $1 and workspace_id = $2 returning *",
    )
    .bind(did)
    .bind(ws)
    .bind(&config)
    .bind(secret.as_deref().map(seal).transpose()?)
    .fetch_one(&state.db)
    .await?;
    audit::write(
        &state.db,
        Audit::person(m.user_id, "audit.destination_changed")
            .workspace(ws)
            .target("audit_destination", did, Some(&label(&kind, &config)))
            .before(before)
            .after(json!({ "config": config, "newSecret": fresh.is_some() }))
            .req(&headers),
    )
    .await?;
    let mut out = row_json(&state.db, &row).await?;
    if kind == "https" && fresh.is_some() {
        out["secret"] = json!(fresh);
    }
    Ok(Json(out))
}

/// DELETE /workspaces/{id}/audit/destinations/{did}: stop streaming.
pub async fn stop(State(state): State<AppState>, headers: HeaderMap, Path((ws, did)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let m = admin(&state, &headers, ws, Perm::AuditExport).await?;
    let r = sqlx::query("update audit_destinations set stopped_at = now() where id = $1 and workspace_id = $2 and stopped_at is null returning kind, config")
        .bind(did)
        .bind(ws)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such destination".into()))?;
    let lbl = label(&r.try_get::<String, _>("kind")?, &r.try_get("config")?);
    audit::write(&state.db, Audit::person(m.user_id, "audit.destination_stopped").workspace(ws).target("audit_destination", did, Some(&lbl)).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// POST /workspaces/{id}/audit/destinations/{did}/restore: Undo a stop;
/// it carries on from the last event it delivered.
pub async fn restore(State(state): State<AppState>, headers: HeaderMap, Path((ws, did)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let m = admin(&state, &headers, ws, Perm::AuditExport).await?;
    let row = sqlx::query("update audit_destinations set stopped_at = null where id = $1 and workspace_id = $2 and stopped_at is not null returning *")
        .bind(did)
        .bind(ws)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such stopped destination".into()))?;
    let lbl = label(&row.try_get::<String, _>("kind")?, &row.try_get("config")?);
    audit::write(&state.db, Audit::person(m.user_id, "audit.destination_added").workspace(ws).target("audit_destination", did, Some(&lbl)).after(json!({ "restored": true })).req(&headers)).await?;
    Ok(Json(row_json(&state.db, &row).await?))
}

/// POST /workspaces/{id}/audit/destinations/test: sends one `audit.test`
/// event to a saved destination (`id`) or to the fields given, and says how
/// long it took or what the other side answered.
pub async fn test(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<Body>) -> AppResult<Json<Value>> {
    let m = admin(&state, &headers, ws, Perm::AuditExport).await?;
    let dest = match b.id {
        Some(did) => {
            let r = sqlx::query("select kind, config, secret_sealed from audit_destinations where id = $1 and workspace_id = $2 and stopped_at is null")
                .bind(did)
                .bind(ws)
                .fetch_optional(&state.db)
                .await?
                .ok_or_else(|| AppError::NotFound("no such destination".into()))?;
            let secret = r.try_get::<Option<String>, _>("secret_sealed")?.map(|s| unseal(&s)).transpose()?;
            check(&r.try_get::<String, _>("kind")?, &r.try_get("config")?, secret)?.1
        }
        None => {
            let secret = match b.kind.as_str() {
                // An unsaved endpoint is tested with a throwaway secret.
                "https" => Some(new_secret()?),
                _ => b.api_key.clone().map(|k| k.trim().to_owned()),
            };
            check(&b.kind, &b.config, secret)?.1
        }
    };
    let now = Utc::now();
    let event = json!({
        "id": Uuid::now_v7(), "at": now, "type": "ws", "action": "audit.test", "text": "sent a test event",
        "actor": { "kind": "person", "id": m.user_id }, "outcome": "success", "changes": [],
    });
    let started = Instant::now();
    let res = deliver(&dest, ws, &[event]).await;
    let ms = started.elapsed().as_millis() as u64;
    Ok(Json(match res {
        Ok(()) => json!({ "ok": true, "ms": ms }),
        Err(e) => json!({ "ok": false, "ms": ms, "error": e.to_string() }),
    }))
}

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------

/// Is this an address on the public internet (not this machine, a private
/// network or a cloud metadata service)?
pub fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || v4.is_documentation()
                || o[0] == 0
                || (o[0] == 100 && (64..128).contains(&o[1]))
                || (o[0] == 192 && o[1] == 0 && o[2] == 0)
                || o[0] >= 240)
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return public_ip(IpAddr::V4(v4));
            }
            let s = v6.segments();
            !(v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() || (s[0] & 0xfe00) == 0xfc00 || (s[0] & 0xffc0) == 0xfe80 || s[0] == 0x2001 && s[1] == 0x0db8)
        }
    }
}

/// A client that only talks to `url`'s host at an address checked to be
/// public, and never follows a redirect.
async fn pinned_client(url: &url::Url) -> anyhow::Result<reqwest::Client> {
    let host = url.host_str().ok_or_else(|| anyhow::anyhow!("no host"))?.to_owned();
    let port = url.port_or_known_default().unwrap_or(443);
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.trim_matches(['[', ']']), port)).await?.collect();
    let local = ALLOW_LOCAL.load(Ordering::Relaxed);
    let addr = addrs.iter().copied().find(|a| local || public_ip(a.ip())).ok_or_else(|| anyhow::anyhow!("{host} doesn't point to a public address"))?;
    if !local && addrs.iter().any(|a| !public_ip(a.ip())) {
        anyhow::bail!("{host} points to a private address");
    }
    Ok(reqwest::Client::builder().resolve(&host, addr).redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(10)).build()?)
}

/// The value of the signature header for one body at one time.
pub fn signature(secret: &str, unix: i64, body: &str) -> String {
    let mut mac = hmac::Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(format!("{unix}.{body}").as_bytes());
    let sig = mac.finalize().into_bytes();
    format!("t={unix},v1={}", sig.iter().map(|b| format!("{b:02x}")).collect::<String>())
}

fn status_err(status: reqwest::StatusCode) -> anyhow::Error {
    anyhow::anyhow!("{} {}", status.as_u16(), status.canonical_reason().unwrap_or(""))
}

/// Delivers events (oldest first) to one destination.
pub async fn deliver(dest: &Dest, ws: Uuid, events: &[Value]) -> anyhow::Result<()> {
    if events.is_empty() {
        return Ok(());
    }
    match dest {
        Dest::Https { url, secret } => {
            let client = pinned_client(url).await?;
            for e in events {
                let body = e.to_string();
                let sig = signature(secret, Utc::now().timestamp(), &body);
                let res = client
                    .post(url.clone())
                    .header("content-type", "application/json")
                    .header("lovecode-signature", sig)
                    .header("lovecode-event-id", e["id"].as_str().unwrap_or(""))
                    .body(body)
                    .send()
                    .await?;
                if !res.status().is_success() {
                    return Err(status_err(res.status()));
                }
            }
            Ok(())
        }
        Dest::Datadog { site, tags, key } => {
            let host = site_host(site).ok_or_else(|| anyhow::anyhow!("unknown Datadog site"))?;
            let client = reqwest::Client::builder().timeout(Duration::from_secs(15)).build()?;
            // At most 1,000 logs per request (Datadog's limit).
            for chunk in events.chunks(1000) {
                let logs: Vec<Value> = chunk
                    .iter()
                    .map(|e| {
                        json!({
                            "ddsource": "lovecode", "ddtags": tags, "hostname": "lovecode", "service": "lovecode-audit",
                            "message": format!("{} {}", e["actor"]["name"].as_str().unwrap_or(""), e["text"].as_str().unwrap_or("")).trim().to_owned(),
                            "audit": e,
                        })
                    })
                    .collect();
                let res = client
                    .post(format!("https://{host}/api/v2/logs"))
                    .header("DD-API-KEY", key)
                    .json(&logs)
                    .send()
                    .await?;
                if !res.status().is_success() {
                    return Err(status_err(res.status()));
                }
            }
            Ok(())
        }
        Dest::S3 { bucket, region, role } => {
            let client = s3_client(ws, region, role).await?;
            // One file per hour of events.
            let mut start = 0;
            while start < events.len() {
                let hour = |e: &Value| e["at"].as_str().and_then(|t| t.parse::<DateTime<Utc>>().ok()).map(|t| t.with_minute(0).and_then(|t| t.with_second(0)).unwrap_or(t));
                let h = hour(&events[start]).unwrap_or_else(Utc::now);
                let end = events[start..].iter().position(|e| hour(e).is_some_and(|x| x != h)).map_or(events.len(), |p| start + p);
                let mut body = String::new();
                for e in &events[start..end] {
                    body.push_str(&e.to_string());
                    body.push('\n');
                }
                let key = format!("lovecode-audit/{ws}/{}/{}.jsonl", h.format("%Y/%m/%d/%H"), events[start]["id"].as_str().unwrap_or("events"));
                client
                    .put_object()
                    .bucket(bucket)
                    .key(key)
                    .content_type("application/x-ndjson")
                    .body(aws_sdk_s3::primitives::ByteStream::from(body.into_bytes()))
                    .send()
                    .await
                    .map_err(|e| anyhow::anyhow!("{}", aws_sdk_s3::error::DisplayErrorContext(e)))?;
                start = end;
            }
            Ok(())
        }
    }
}

/// An S3 client acting as the workspace's role, assumed with this server's
/// own AWS credentials and the workspace id as the external id.
async fn s3_client(ws: Uuid, region: &str, role: &str) -> anyhow::Result<aws_sdk_s3::Client> {
    let (Ok(access), Ok(secret)) = (std::env::var("AWS_ACCESS_KEY_ID").or_else(|_| std::env::var("AWS_ACCESS_KEY")), std::env::var("AWS_SECRET_ACCESS_KEY").or_else(|_| std::env::var("AWS_SECRET_KEY"))) else {
        anyhow::bail!("this server has no AWS credentials to assume the role with");
    };
    let region = aws_config::Region::new(region.to_owned());
    let base = aws_config::defaults(aws_config::BehaviorVersion::latest())
        .region(region.clone())
        .credentials_provider(aws_sdk_s3::config::Credentials::new(access, secret, None, None, "env"))
        .load()
        .await;
    let provider = aws_config::sts::AssumeRoleProvider::builder(role)
        .session_name("lovecode-audit")
        .external_id(ws.to_string())
        .region(region.clone())
        .configure(&base)
        .build()
        .await;
    let conf = aws_sdk_s3::Config::builder().region(region).credentials_provider(provider).behavior_version_latest().build();
    Ok(aws_sdk_s3::Client::from_conf(conf))
}

/// One round for every destination: what's new since its last delivery.
pub async fn deliver_all(db: &PgPool) -> anyhow::Result<()> {
    let rows = sqlx::query("select id, workspace_id, kind, config, secret_sealed, delivered_through, created_at from audit_destinations where stopped_at is null").fetch_all(db).await?;
    for r in rows {
        let id: Uuid = r.try_get("id")?;
        if let Err(err) = deliver_one(db, &r).await {
            tracing::warn!(destination = %id, "audit delivery failed: {err}");
        }
    }
    Ok(())
}

async fn deliver_one(db: &PgPool, r: &sqlx::postgres::PgRow) -> anyhow::Result<()> {
    let id: Uuid = r.try_get("id")?;
    let ws: Uuid = r.try_get("workspace_id")?;
    let kind: String = r.try_get("kind")?;
    let through: Option<Uuid> = r.try_get("delivered_through")?;
    let created: DateTime<Utc> = r.try_get("created_at")?;
    let secret = r.try_get::<Option<String>, _>("secret_sealed")?.map(|s| crypto::decrypt_token(&s)).transpose()?;
    let dest = check(&kind, &r.try_get("config")?, secret).map_err(|e| anyhow::anyhow!("{e}"))?.1;

    // Events after the last delivered one, oldest first. S3 waits for each
    // hour to end so every hour is one file.
    let until = if kind == "s3" { Utc::now().with_minute(0).and_then(|t| t.with_second(0)).and_then(|t| t.with_nanosecond(0)).unwrap_or_else(Utc::now) } else { Utc::now() + chrono::Duration::minutes(1) };
    // Sign-ins of the workspace's people come too. The newest seconds wait
    // a round so a slow transaction can't land behind the cursor.
    let until = until.min(Utc::now() - chrono::Duration::seconds(5));
    let ids: Vec<(Uuid, DateTime<Utc>)> = sqlx::query_as(
        "select id, created_at from (
            select a.id, a.created_at from audit_logs a
             where a.workspace_id = $1 and ($2::uuid is null or a.id > $2) and a.created_at >= $3 and a.created_at < $4
            union all
            select a.id, a.created_at from workspace_members m
              join audit_logs a on a.user_id = m.user_id and a.workspace_id is null
             where m.workspace_id = $1 and a.category = 'signin' and ($2::uuid is null or a.id > $2)
               and a.created_at >= greatest($3, m.joined_at) and a.created_at < $4
         ) x order by id limit $5",
    )
    .bind(ws)
    .bind(through)
    .bind(created - chrono::Duration::minutes(1))
    .bind(until)
    .bind(BATCH)
    .fetch_all(db)
    .await?;
    if ids.is_empty() {
        return Ok(());
    }
    // Past the retry window: drop and count them.
    let cutoff = Utc::now() - chrono::Duration::hours(RETRY_HOURS);
    let stale = ids.iter().take_while(|(_, at)| *at < cutoff).count();
    if stale > 0 {
        let last = ids[stale - 1].0;
        sqlx::query("update audit_destinations set delivered_through = $2, dropped = dropped + $3 where id = $1").bind(id).bind(last).bind(stale as i32).execute(db).await?;
        if stale == ids.len() {
            return Ok(());
        }
    }
    let ids = &ids[stale..];
    let b = Bound { from: ids[0].1 - chrono::Duration::seconds(1), to: ids[ids.len() - 1].1 + chrono::Duration::seconds(1), ..Default::default() };
    let mut rows = audit_read::query(db, ws, &b, BATCH * 2).await?;
    rows.reverse();
    let wanted: std::collections::HashSet<Uuid> = ids.iter().map(|x| x.0).collect();
    let events: Vec<Value> = rows
        .iter()
        .filter(|r| r.try_get::<Uuid, _>("id").is_ok_and(|i| wanted.contains(&i)))
        .filter_map(|r| audit_read::event_json(r).ok())
        .collect();
    match deliver(&dest, ws, &events).await {
        Ok(()) => {
            let last = ids[ids.len() - 1].0;
            sqlx::query("update audit_destinations set delivered_through = $2, last_delivery_at = now(), last_error = null, failing_since = null where id = $1")
                .bind(id)
                .bind(last)
                .execute(db)
                .await?;
        }
        Err(err) => {
            sqlx::query("update audit_destinations set last_error = $2, failing_since = coalesce(failing_since, now()) where id = $1")
                .bind(id)
                .bind(err.to_string().chars().take(300).collect::<String>())
                .execute(db)
                .await?;
        }
    }
    Ok(())
}

/// Delivers every 30 seconds.
pub fn spawn_worker(db: PgPool) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(30));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            tick.tick().await;
            if let Err(err) = deliver_all(&db).await {
                tracing::warn!("audit delivery round failed: {err}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_each_kind_like_the_dialog() {
        assert!(check("datadog", &json!({ "site": "EU1" }), Some("a".repeat(32))).is_ok());
        assert!(check("datadog", &json!({ "site": "EU1" }), Some("short".into())).is_err());
        assert!(check("datadog", &json!({ "site": "XX" }), Some("a".repeat(32))).is_err());
        assert!(check("s3", &json!({ "bucket": "kirana-audit", "region": "ap-south-1", "roleArn": "arn:aws:iam::123456789012:role/audit-writer" }), None).is_ok());
        assert!(check("s3", &json!({ "bucket": "Kirana", "region": "ap-south-1", "roleArn": "arn:aws:iam::123456789012:role/x" }), None).is_err());
        assert!(check("s3", &json!({ "bucket": "kirana-audit", "region": "ap-south-1", "roleArn": "arn:aws:iam::123:role/x" }), None).is_err());
        assert!(check("https", &json!({ "url": "http://x.example/hook" }), Some("s".into())).is_err());
        assert!(check("https", &json!({ "url": "https://x.example/hook" }), Some("s".into())).is_ok());
        assert_eq!(label("datadog", &json!({ "site": "EU1" })), "Datadog \u{b7} EU1");
    }

    #[test]
    fn only_public_addresses_and_signed_bodies() {
        for ip in ["127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.1", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"] {
            assert!(!public_ip(ip.parse().unwrap()), "{ip}");
        }
        assert!(public_ip("1.1.1.1".parse().unwrap()));
        assert!(public_ip("2606:4700::1111".parse().unwrap()));
        let sig = signature("whsec_x", 1_700_000_000, "{}");
        assert!(sig.starts_with("t=1700000000,v1="));
        assert_eq!(sig.len(), "t=1700000000,v1=".len() + 64);
    }
}

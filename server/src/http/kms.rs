//! Customer-managed encryption keys (/admin/security → "Customer-managed
//! encryption key"). A workspace connects a key in AWS KMS; we ask it for a
//! data key (GenerateDataKey, AES-256) and keep only the wrapped copy. The
//! data key is unlocked with Decrypt when the server needs it and held in
//! memory, and every store that holds the workspace's secrets is sealed
//! with it: company provider keys, environment secrets and connected
//! integrations' tokens. Every call carries the workspace as its encryption
//! context, so the key policy can allow this workspace and no other.
//!
//!   GET    /workspaces/{id}/kms          the key, its rotation and last test
//!   POST   /workspaces/{id}/kms          connect a key (tests it, re-seals)
//!   POST   /workspaces/{id}/kms/test     lock and unlock a test value
//!   POST   /workspaces/{id}/kms/rotate   new key material and a new data key
//!   DELETE /workspaces/{id}/kms          back to our keys (re-seals first)
//!
//! A job tests every connected key each hour. A key that refuses pauses new
//! model calls (the gateway asks `locked`), drops the data key from memory,
//! and sets off the "Encryption key test fails" alert.

use std::sync::LazyLock;
use std::time::{Duration, Instant};

use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{get, post},
};
use base64ct::{Base64, Encoding};
use chrono::{DateTime, Utc};
use dashmap::DashMap;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::audit::{self, Audit};
use super::error::{AppError, AppResult};
use super::perm;
use crate::agent::cloud;
use crate::state::AppState;
use crate::tools::crypto;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/kms", get(show).post(connect).delete(disconnect))
        .route("/workspaces/{id}/kms/test", post(test))
        .route("/workspaces/{id}/kms/rotate", post(rotate))
}

static ARN: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^arn:aws[a-z-]*:kms:([a-z0-9-]+):(\d{12}):(key|alias)/[A-Za-z0-9/_-]{1,256}$").expect("kms arn"));

/// The region and account of a key ARN.
fn parse_arn(arn: &str) -> Option<(String, String)> {
    let c = ARN.captures(arn.trim())?;
    Some((c[1].to_owned(), c[2].to_owned()))
}

/// Workspaces whose key failed its last test, briefly.
static LOCKED: LazyLock<DashMap<Uuid, (Instant, bool)>> = LazyLock::new(DashMap::new);

/// Whether the workspace's own key isn't answering (new work waits).
pub async fn locked(db: &PgPool, ws: Uuid) -> bool {
    if let Some(hit) = LOCKED.get(&ws).filter(|h| h.0.elapsed() < Duration::from_secs(15)) {
        return hit.1;
    }
    let v: bool = sqlx::query_scalar("select exists (select 1 from workspace_kms where workspace_id = $1 and status = 'failing')").bind(ws).fetch_one(db).await.unwrap_or(false);
    LOCKED.insert(ws, (Instant::now(), v));
    v
}

fn context(ws: Uuid) -> Value {
    json!({ "workspace": ws.to_string() })
}

/// Unlocks the workspace's data key into memory when it has a customer
/// key and it isn't there yet.
pub async fn unlock(db: &PgPool, ws: Uuid) -> anyhow::Result<()> {
    if crypto::has_dek(ws) {
        return Ok(());
    }
    let row = sqlx::query("select key_arn, region, wrapped_dek from workspace_kms where workspace_id = $1").bind(ws).fetch_optional(db).await?;
    let Some(r) = row else { return Ok(()) };
    let (arn, region, wrapped): (String, String, String) = (r.try_get("key_arn")?, r.try_get("region")?, r.try_get("wrapped_dek")?);
    let key = decrypt_dek(ws, &arn, &region, &wrapped).await.map_err(|(k, m)| anyhow::anyhow!("AWS KMS said {k}: {m}"))?;
    crypto::put_dek(ws, key);
    Ok(())
}

/// Seals a secret for a workspace: with its data key when it has a
/// customer key, else with the server's.
pub async fn seal(db: &PgPool, ws: Uuid, plain: &str) -> anyhow::Result<String> {
    let has_key: bool = sqlx::query_scalar("select exists (select 1 from workspace_kms where workspace_id = $1)").bind(ws).fetch_one(db).await?;
    if has_key {
        unlock(db, ws).await?;
    }
    crypto::encrypt_for(ws, plain)
}

/// Opens a sealed secret, unlocking its workspace's data key first.
pub async fn open(db: &PgPool, stored: &str) -> anyhow::Result<String> {
    if let Some(ws) = crypto::sealed_for(stored) {
        unlock(db, ws).await?;
    }
    crypto::decrypt_token(stored)
}

async fn creds() -> Result<cloud::Creds, (String, String)> {
    cloud::server_creds().map_err(|e| ("NoCredentials".to_owned(), e.to_string()))
}

async fn decrypt_dek(ws: Uuid, arn: &str, region: &str, wrapped: &str) -> Result<[u8; 32], (String, String)> {
    let c = creds().await?;
    let v = cloud::aws_json(&c, region, "kms", "TrentService.Decrypt", &json!({ "KeyId": arn, "CiphertextBlob": wrapped, "EncryptionContext": context(ws) })).await?;
    let plain = v["Plaintext"].as_str().and_then(|p| Base64::decode_vec(p).ok()).ok_or_else(|| ("BadAnswer".to_owned(), "KMS answered without the key".to_owned()))?;
    plain.try_into().map_err(|_| ("BadAnswer".to_owned(), "KMS answered with a key of the wrong size".to_owned()))
}

/// A new data key: (plain, wrapped).
async fn new_dek(ws: Uuid, arn: &str, region: &str) -> Result<([u8; 32], String), (String, String)> {
    let c = creds().await?;
    let v = cloud::aws_json(&c, region, "kms", "TrentService.GenerateDataKey", &json!({ "KeyId": arn, "KeySpec": "AES_256", "EncryptionContext": context(ws) })).await?;
    let plain = v["Plaintext"].as_str().and_then(|p| Base64::decode_vec(p).ok()).ok_or_else(|| ("BadAnswer".to_owned(), "KMS answered without the key".to_owned()))?;
    let wrapped = v["CiphertextBlob"].as_str().ok_or_else(|| ("BadAnswer".to_owned(), "KMS answered without the key".to_owned()))?.to_owned();
    let plain: [u8; 32] = plain.try_into().map_err(|_| ("BadAnswer".to_owned(), "KMS answered with a key of the wrong size".to_owned()))?;
    Ok((plain, wrapped))
}

/// The round trip the page draws: lock a test value with the key, store
/// it, unlock it. Times in ms for each, or the step that failed and why.
async fn round_trip(db: &PgPool, ws: Uuid, arn: &str, region: &str) -> Result<[i64; 3], (usize, String, String)> {
    let c = creds().await.map_err(|(k, m)| (0, k, m))?;
    let t = Instant::now();
    let enc = cloud::aws_json(&c, region, "kms", "TrentService.Encrypt", &json!({ "KeyId": arn, "Plaintext": Base64::encode_string(b"kirana"), "EncryptionContext": context(ws) })).await.map_err(|(k, m)| (0, k, m))?;
    let locked_ms = t.elapsed().as_millis() as i64;
    let blob = enc["CiphertextBlob"].as_str().unwrap_or("").to_owned();
    let t = Instant::now();
    sqlx::query("update workspace_kms set test_blob = $2 where workspace_id = $1").bind(ws).bind(&blob).execute(db).await.map_err(|e| (1, "StoreFailed".to_owned(), e.to_string()))?;
    let stored_ms = t.elapsed().as_millis() as i64;
    let t = Instant::now();
    let dec = cloud::aws_json(&c, region, "kms", "TrentService.Decrypt", &json!({ "KeyId": arn, "CiphertextBlob": blob, "EncryptionContext": context(ws) })).await.map_err(|(k, m)| (2, k, m))?;
    let unlocked_ms = t.elapsed().as_millis() as i64;
    if dec["Plaintext"].as_str().and_then(|p| Base64::decode_vec(p).ok()).as_deref() != Some(b"kirana") {
        return Err((2, "Mismatch".into(), "the value came back different".into()));
    }
    Ok([locked_ms, stored_ms, unlocked_ms])
}

/// Reads the key's rotation from KMS into the row (best effort).
async fn read_rotation(db: &PgPool, ws: Uuid, arn: &str, region: &str) {
    let Ok(c) = creds().await else { return };
    let Ok(v) = cloud::aws_json(&c, region, "kms", "TrentService.GetKeyRotationStatus", &json!({ "KeyId": arn })).await else { return };
    let when = |x: &Value| -> Option<DateTime<Utc>> {
        x.as_f64().and_then(|s| DateTime::from_timestamp(s as i64, 0)).or_else(|| x.as_str().and_then(|s| DateTime::parse_from_rfc3339(s).ok()).map(|d| d.with_timezone(&Utc)))
    };
    let _ = sqlx::query("update workspace_kms set rotation_enabled = $2, rotation_days = $3, next_rotation = $4 where workspace_id = $1")
        .bind(ws)
        .bind(v["KeyRotationEnabled"].as_bool().unwrap_or(false))
        .bind(v["RotationPeriodInDays"].as_i64().map(|d| d as i32))
        .bind(when(&v["NextRotationDate"]))
        .execute(db)
        .await;
}

/// Stores a test's outcome; a failure pauses new work, forgets the data
/// key and sets off the alert.
async fn save_test(state: &AppState, ws: Uuid, outcome: &Result<[i64; 3], (usize, String, String)>) -> AppResult<()> {
    let was_failing: bool = sqlx::query_scalar("select status = 'failing' from workspace_kms where workspace_id = $1").bind(ws).fetch_optional(&state.db).await?.unwrap_or(false);
    match outcome {
        Ok(ms) => {
            sqlx::query("update workspace_kms set status = 'ok', last_test_at = now(), last_test_ok = true, last_test_ms = $2, last_error = null, failed_at = null where workspace_id = $1")
                .bind(ws)
                .bind((ms[0] + ms[1] + ms[2]) as i32)
                .execute(&state.db)
                .await?;
        }
        Err((_, kind, msg)) => {
            let err = format!("{kind}: {msg}").chars().take(300).collect::<String>();
            sqlx::query("update workspace_kms set status = 'failing', last_test_at = now(), last_test_ok = false, last_error = $2, failed_at = coalesce(failed_at, now()) where workspace_id = $1")
                .bind(ws)
                .bind(&err)
                .execute(&state.db)
                .await?;
            crypto::drop_dek(ws);
            if !was_failing {
                audit::write(&state.db, Audit::system("kms.test_failed").workspace(ws).after(json!({ "error": kind }))).await?;
                super::security::fire(state, ws, "key_test", "Encryption key test failed", &format!("AWS KMS said {kind}. New tasks are paused until it answers."), None, "1 hour").await?;
            }
        }
    }
    LOCKED.remove(&ws);
    Ok(())
}

/// Seals every secret of the workspace again: with its data key when it
/// has one in memory, else with the server's. Returns how many.
async fn reseal(db: &PgPool, ws: Uuid) -> anyhow::Result<u64> {
    let mut n = 0u64;
    for (table, col, key) in [("company_provider_keys", "secret_sealed", "id"), ("secrets", "ciphertext", "id"), ("workspace_integrations", "token_ciphertext", "provider")] {
        let rows = sqlx::query(sqlx::AssertSqlSafe(format!("select {key}::text as k, {col} as v from {table} where workspace_id = $1 and {col} is not null"))).bind(ws).fetch_all(db).await?;
        for r in rows {
            let (k, v): (String, String) = (r.try_get("k")?, r.try_get("v")?);
            let Ok(plain) = crypto::decrypt_token(&v) else {
                tracing::warn!(workspace = %ws, "a sealed secret can't be opened to re-seal; left as it is");
                continue;
            };
            let next = crypto::encrypt_for(ws, &plain)?;
            let done = sqlx::query(sqlx::AssertSqlSafe(format!("update {table} set {col} = $3 where workspace_id = $1 and {key}::text = $2 and {col} = $4"))).bind(ws).bind(&k).bind(&next).bind(&v).execute(db).await?;
            n += done.rows_affected();
        }
    }
    crate::agent::relay::forget(ws);
    Ok(n)
}

async fn admin(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(perm::Authed, perm::Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require_admin()?;
    m.require(perm::Perm::PolicySso)?;
    if m.kind != perm::Kind::Team {
        return Err(AppError::BadRequest("Customer-managed keys belong to team workspaces.".into()));
    }
    Ok((auth, m))
}

/// The key policy statement the page asks the admin to paste.
fn policy(ws: Uuid) -> Value {
    let principal = cloud::server_account().map(|a| format!("arn:aws:iam::{a}:root"));
    json!({ "principal": principal, "context": ws.to_string() })
}

/// GET /workspaces/{id}/kms
pub async fn show(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let row = sqlx::query(
        "select k.key_arn, k.region, k.status, k.connected_at, coalesce(u.display_name, u.email) as by_name, k.rotated_at, k.rotation_enabled, k.rotation_days, k.next_rotation,
                k.last_test_at, k.last_test_ok, k.last_test_ms, k.last_error, k.failed_at,
                (select count(*) from kms_tests t where t.workspace_id = k.workspace_id and t.ok and t.created_at > now() - interval '7 days') as passed_week
           from workspace_kms k left join users u on u.id = k.connected_by where k.workspace_id = $1",
    )
    .bind(ws)
    .fetch_optional(&state.db)
    .await?;
    let Some(r) = row else { return Ok(Json(json!({ "connected": false, "policy": policy(ws) }))) };
    let arn: String = r.try_get("key_arn")?;
    Ok(Json(json!({
        "connected": true,
        "provider": "aws",
        "keyArn": mask(&arn),
        "region": r.try_get::<String, _>("region")?,
        "status": r.try_get::<String, _>("status")?,
        "connectedAt": r.try_get::<DateTime<Utc>, _>("connected_at")?,
        "connectedBy": r.try_get::<Option<String>, _>("by_name")?,
        "rotatedAt": r.try_get::<Option<DateTime<Utc>>, _>("rotated_at")?,
        "rotation": { "enabled": r.try_get::<bool, _>("rotation_enabled")?, "days": r.try_get::<Option<i32>, _>("rotation_days")?, "next": r.try_get::<Option<DateTime<Utc>>, _>("next_rotation")? },
        "lastTest": { "at": r.try_get::<Option<DateTime<Utc>>, _>("last_test_at")?, "ok": r.try_get::<Option<bool>, _>("last_test_ok")?, "ms": r.try_get::<Option<i32>, _>("last_test_ms")?, "error": r.try_get::<Option<String>, _>("last_error")?, "failedAt": r.try_get::<Option<DateTime<Utc>>, _>("failed_at")? },
        "passedThisWeek": r.try_get::<i64, _>("passed_week")?,
        "policy": policy(ws),
    })))
}

/// "arn:aws:kms:ap-south-1:4821••••••:key/9f1c••••-••••-7a2e"
fn mask(arn: &str) -> String {
    let Some(c) = ARN.captures(arn) else { return arn.to_owned() };
    let acct = &c[2];
    let tail = arn.rsplit('/').next().unwrap_or("");
    let id = if tail.len() > 8 { format!("{}••••-••••-{}", &tail[..4], &tail[tail.len() - 4..]) } else { tail.to_owned() };
    format!("arn:aws:kms:{}:{}••••••:{}/{id}", &c[1], &acct[..4], &c[3])
}

fn test_json(outcome: &Result<[i64; 3], (usize, String, String)>) -> Value {
    match outcome {
        Ok(ms) => json!({ "ok": true, "ms": ms, "total": ms.iter().sum::<i64>() }),
        Err((step, kind, msg)) => json!({ "ok": false, "step": step, "error": kind, "message": msg }),
    }
}

#[derive(Deserialize)]
pub struct ConnectBody {
    #[serde(default)]
    provider: Option<String>,
    #[serde(rename = "keyArn")]
    key_arn: String,
}

/// POST /workspaces/{id}/kms
pub async fn connect(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<ConnectBody>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    if b.provider.as_deref().is_some_and(|p| p != "aws") {
        return Err(AppError::BadRequest("Only keys in AWS KMS can be connected for now.".into()));
    }
    // Secrets sealed with a key stay readable only through it: moving to
    // another key goes back to ours first.
    let already: bool = sqlx::query_scalar("select exists (select 1 from workspace_kms where workspace_id = $1)").bind(ws).fetch_one(&state.db).await?;
    if already {
        return Err(AppError::Conflict("A key is already connected. Stop using it first, then connect the new one.".into()));
    }
    let arn = b.key_arn.trim().to_owned();
    let Some((region, _)) = parse_arn(&arn) else { return Err(AppError::BadRequest("Paste the full key ID from your cloud console.".into())) };
    let (plain, wrapped) = match new_dek(ws, &arn, &region).await {
        Ok(d) => d,
        Err((kind, msg)) => return Ok(Json(json!({ "connected": false, "test": { "ok": false, "step": 0, "error": kind, "message": msg } }))),
    };
    sqlx::query(
        "insert into workspace_kms (workspace_id, key_arn, region, wrapped_dek, connected_by) values ($1, $2, $3, $4, $5)
         on conflict (workspace_id) do update set key_arn = excluded.key_arn, region = excluded.region, wrapped_dek = excluded.wrapped_dek, connected_by = excluded.connected_by, connected_at = now(), status = 'ok', failed_at = null",
    )
    .bind(ws)
    .bind(&arn)
    .bind(&region)
    .bind(&wrapped)
    .bind(auth.user_id)
    .execute(&state.db)
    .await?;
    let outcome = round_trip(&state.db, ws, &arn, &region).await;
    if outcome.is_err() {
        // The key gave a data key but won't round-trip: don't keep it.
        sqlx::query("delete from workspace_kms where workspace_id = $1").bind(ws).execute(&state.db).await?;
        return Ok(Json(json!({ "connected": false, "test": test_json(&outcome) })));
    }
    crypto::put_dek(ws, plain);
    record_test(&state.db, ws, &outcome).await;
    save_test(&state, ws, &outcome).await?;
    read_rotation(&state.db, ws, &arn, &region).await;
    let resealed = reseal(&state.db, ws).await.map_err(|e| AppError::Internal(e.to_string()))?;
    audit::write(&state.db, Audit::person(auth.user_id, "kms.connected").workspace(ws).target_named("kms_key", &mask(&arn)).after(json!({ "region": region, "resealed": resealed })).req(&headers)).await?;
    Ok(Json(json!({ "connected": true, "test": test_json(&outcome), "resealed": resealed })))
}

async fn record_test(db: &PgPool, ws: Uuid, outcome: &Result<[i64; 3], (usize, String, String)>) {
    let _ = sqlx::query("insert into kms_tests (id, workspace_id, ok, ms, error) values ($1, $2, $3, $4, $5)")
        .bind(Uuid::now_v7())
        .bind(ws)
        .bind(outcome.is_ok())
        .bind(outcome.as_ref().ok().map(|m| (m[0] + m[1] + m[2]) as i32))
        .bind(outcome.as_ref().err().map(|e| e.1.clone()))
        .execute(db)
        .await;
}

async fn key_of(db: &PgPool, ws: Uuid) -> AppResult<(String, String)> {
    let r = sqlx::query("select key_arn, region from workspace_kms where workspace_id = $1").bind(ws).fetch_optional(db).await?.ok_or_else(|| AppError::NotFound("no customer key is connected".into()))?;
    Ok((r.try_get("key_arn")?, r.try_get("region")?))
}

/// POST /workspaces/{id}/kms/test
pub async fn test(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let (arn, region) = key_of(&state.db, ws).await?;
    let outcome = round_trip(&state.db, ws, &arn, &region).await;
    record_test(&state.db, ws, &outcome).await;
    save_test(&state, ws, &outcome).await?;
    if outcome.is_ok() {
        // A key that answers again unlocks the data again.
        let _ = unlock(&state.db, ws).await;
    }
    audit::write(&state.db, Audit::person(auth.user_id, "kms.tested").workspace(ws).after(json!({ "ok": outcome.is_ok() })).req(&headers)).await?;
    Ok(Json(test_json(&outcome)))
}

/// POST /workspaces/{id}/kms/rotate: new key material in KMS, a new data
/// key wrapped with it, and every secret sealed again with the new one.
pub async fn rotate(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let (arn, region) = key_of(&state.db, ws).await?;
    let c = cloud::server_creds().map_err(|e| AppError::ServiceUnavailable(e.to_string()))?;
    if let Err((kind, msg)) = cloud::aws_json(&c, &region, "kms", "TrentService.RotateKeyOnDemand", &json!({ "KeyId": arn })).await {
        return Err(AppError::BadRequest(format!("AWS KMS refused: {kind}. {msg}")));
    }
    // Every secret must be readable before the data key changes.
    unlock(&state.db, ws).await.map_err(|e| AppError::ServiceUnavailable(e.to_string()))?;
    let (plain, wrapped) = new_dek(ws, &arn, &region).await.map_err(|(k, m)| AppError::ServiceUnavailable(format!("AWS KMS said {k}: {m}")))?;
    // Open with the old data key, seal with the new.
    let old: Vec<(String, String, String, String)> = {
        let mut out = vec![];
        for (table, col, key) in [("company_provider_keys", "secret_sealed", "id"), ("secrets", "ciphertext", "id"), ("workspace_integrations", "token_ciphertext", "provider")] {
            let rows = sqlx::query(sqlx::AssertSqlSafe(format!("select {key}::text as k, {col} as v from {table} where workspace_id = $1 and {col} is not null"))).bind(ws).fetch_all(&state.db).await?;
            for r in rows {
                let v: String = r.try_get("v")?;
                if let Ok(p) = crypto::decrypt_token(&v) {
                    out.push((format!("{table}|{col}|{key}"), r.try_get("k")?, v, p));
                }
            }
        }
        out
    };
    crypto::put_dek(ws, plain);
    let sealed = async {
    let mut tx = state.db.begin().await?;
    for (where_, k, v, p) in &old {
        let mut it = where_.split('|');
        let (table, col, key) = (it.next().unwrap_or(""), it.next().unwrap_or(""), it.next().unwrap_or(""));
        let next = crypto::encrypt_for(ws, p).map_err(|e| AppError::Internal(e.to_string()))?;
        sqlx::query(sqlx::AssertSqlSafe(format!("update {table} set {col} = $3 where workspace_id = $1 and {key}::text = $2 and {col} = $4"))).bind(ws).bind(k).bind(&next).bind(v).execute(&mut *tx).await?;
    }
    sqlx::query("update workspace_kms set wrapped_dek = $2, rotated_at = now() where workspace_id = $1").bind(ws).bind(&wrapped).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok::<(), AppError>(())
    }
    .await;
    if let Err(e) = sealed {
        // Nothing changed in the database: the old data key comes back
        // from its wrapped copy at the next unlock.
        crypto::drop_dek(ws);
        return Err(e);
    }
    crate::agent::relay::forget(ws);
    read_rotation(&state.db, ws, &arn, &region).await;
    audit::write(&state.db, Audit::person(auth.user_id, "kms.rotated").workspace(ws).after(json!({ "resealed": old.len() })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "resealed": old.len() })))
}

/// DELETE /workspaces/{id}/kms: every secret sealed with our keys again,
/// then the key is forgotten.
pub async fn disconnect(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    key_of(&state.db, ws).await?;
    unlock(&state.db, ws).await.map_err(|e| AppError::ServiceUnavailable(format!("Your key has to answer once more so we can re-lock everything with ours: {e}")))?;
    // Open with the workspace's data key, then seal with the server's.
    let mut opened = vec![];
    for (table, col, key) in [("company_provider_keys", "secret_sealed", "id"), ("secrets", "ciphertext", "id"), ("workspace_integrations", "token_ciphertext", "provider")] {
        let rows = sqlx::query(sqlx::AssertSqlSafe(format!("select {key}::text as k, {col} as v from {table} where workspace_id = $1 and {col} like 'v2:%'"))).bind(ws).fetch_all(&state.db).await?;
        for r in rows {
            let v: String = r.try_get("v")?;
            let p = crypto::decrypt_token(&v).map_err(|e| AppError::Internal(e.to_string()))?;
            opened.push((table, col, key, r.try_get::<String, _>("k")?, v, p));
        }
    }
    let mut tx = state.db.begin().await?;
    for (table, col, key, k, v, p) in &opened {
        let next = crypto::encrypt_token(p).map_err(|e| AppError::Internal(e.to_string()))?;
        sqlx::query(sqlx::AssertSqlSafe(format!("update {table} set {col} = $3 where workspace_id = $1 and {key}::text = $2 and {col} = $4"))).bind(ws).bind(k).bind(&next).bind(v).execute(&mut *tx).await?;
    }
    sqlx::query("delete from workspace_kms where workspace_id = $1").bind(ws).execute(&mut *tx).await?;
    tx.commit().await?;
    crypto::drop_dek(ws);
    LOCKED.remove(&ws);
    crate::agent::relay::forget(ws);
    audit::write(&state.db, Audit::person(auth.user_id, "kms.disconnected").workspace(ws).after(json!({ "resealed": opened.len() })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "resealed": opened.len() })))
}

/// The hourly key test, for every connected key.
pub async fn test_all(state: &AppState) -> AppResult<()> {
    let rows = sqlx::query("select workspace_id, key_arn, region from workspace_kms").fetch_all(&state.db).await?;
    for r in rows {
        let (ws, arn, region): (Uuid, String, String) = (r.try_get("workspace_id")?, r.try_get("key_arn")?, r.try_get("region")?);
        let outcome = round_trip(&state.db, ws, &arn, &region).await;
        record_test(&state.db, ws, &outcome).await;
        save_test(state, ws, &outcome).await?;
        if outcome.is_ok() {
            if let Err(e) = unlock(&state.db, ws).await {
                tracing::warn!(workspace = %ws, "the workspace's data key could not be unlocked: {e}");
            }
            read_rotation(&state.db, ws, &arn, &region).await;
        }
    }
    sqlx::query("delete from kms_tests where created_at < now() - interval '30 days'").execute(&state.db).await?;
    Ok(())
}

/// Starts the hourly key test.
pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(3600));
        loop {
            tick.tick().await;
            if let Err(e) = test_all(&state).await {
                tracing::warn!("key tests failed: {e}");
            }
        }
    });
}


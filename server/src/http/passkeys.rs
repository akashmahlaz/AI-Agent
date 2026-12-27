//! Passkeys and security keys (WebAuthn): add one in Settings → Account,
//! then sign in with it from the email field's suggestions on the sign-in
//! page, with no password and no code.
//!
//! The browser hands over the new credential's public key as DER
//! `SubjectPublicKeyInfo` (`AuthenticatorAttestationResponse.getPublicKey()`)
//! and the raw authenticator data, so no CBOR or attestation parsing is
//! needed: attestation is "none", as for nearly every relying party.
//! Signatures are checked with aws-lc-rs (ES256, EdDSA and RS256), which the
//! server already carries. Every challenge is random, kept five minutes and
//! used once. Sign-in asks the device to verify the person (Face ID, PIN),
//! so a passkey stands in for both the password and the second step.

use std::time::Duration;

use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use base64ct::{Base64UrlUnpadded, Encoding};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::Row;
use uuid::Uuid;

use super::{
    AppState,
    audit::{self, Audit},
    error::{AppError, AppResult},
    perm,
};

/// COSE algorithm identifiers the server verifies, most preferred first.
const ES256: i32 = -7;
const EDDSA: i32 = -8;
const RS256: i32 = -257;
const CHALLENGE_SECS: i64 = 300;

/// Authenticator data flags.
const UP: u8 = 0x01;
const UV: u8 = 0x04;
const BS: u8 = 0x10;
const AT: u8 = 0x40;

fn said(status: StatusCode, code: &'static str, message: &str) -> AppError {
    AppError::Detail(status, code, message.to_owned(), json!({}))
}

fn bad(message: &str) -> AppError {
    said(StatusCode::BAD_REQUEST, "passkey_invalid", message)
}

fn b64(bytes: &[u8]) -> String {
    Base64UrlUnpadded::encode_string(bytes)
}

fn unb64(s: &str, what: &str) -> AppResult<Vec<u8>> {
    Base64UrlUnpadded::decode_vec(s.trim_end_matches('=')).map_err(|_| bad(&format!("The {what} isn't readable.")))
}

/// The relying party: the web app's host is the ID, its origin is what
/// the browser must report.
fn relying_party(state: &AppState) -> AppResult<(String, String)> {
    let web = url::Url::parse(&state.config.web_origin).map_err(|_| AppError::Internal("the web origin isn't a URL".into()))?;
    let host = web.host_str().ok_or_else(|| AppError::Internal("the web origin has no host".into()))?.to_owned();
    Ok((host, web.origin().ascii_serialization()))
}

async fn new_challenge(state: &AppState, user: Option<Uuid>, kind: &str) -> AppResult<Vec<u8>> {
    let mut c = vec![0u8; 32];
    aws_lc_rs::rand::fill(&mut c).map_err(|_| AppError::Internal("no randomness available".into()))?;
    sqlx::query("insert into webauthn_challenges (challenge, user_id, kind, expires_at) values ($1, $2, $3, now() + make_interval(secs => $4))")
        .bind(&c)
        .bind(user)
        .bind(kind)
        .bind(CHALLENGE_SECS as f64)
        .execute(&state.db)
        .await?;
    Ok(c)
}

/// Checks `clientDataJSON` against the ceremony and spends its challenge
/// (once only). Returns the challenge's user, for registration.
async fn spend_client_data(state: &AppState, client_data: &[u8], ceremony: &str, kind: &str) -> AppResult<Option<Uuid>> {
    let cd: Value = serde_json::from_slice(client_data).map_err(|_| bad("The browser's reply isn't readable."))?;
    if cd.get("type").and_then(Value::as_str) != Some(ceremony) {
        return Err(bad("The browser answered a different request."));
    }
    let (_, origin) = relying_party(state)?;
    if cd.get("origin").and_then(Value::as_str) != Some(origin.as_str()) || cd.get("crossOrigin").and_then(Value::as_bool) == Some(true) {
        return Err(bad("That passkey answered for another site."));
    }
    let challenge = unb64(cd.get("challenge").and_then(Value::as_str).unwrap_or(""), "challenge")?;
    let row = sqlx::query("delete from webauthn_challenges where challenge = $1 and kind = $2 returning user_id, expires_at > now() as live")
        .bind(&challenge)
        .bind(kind)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| said(StatusCode::BAD_REQUEST, "passkey_expired", "That took too long. Try again."))?;
    if !row.get::<bool, _>("live") {
        return Err(said(StatusCode::BAD_REQUEST, "passkey_expired", "That took too long. Try again."));
    }
    Ok(row.get("user_id"))
}

/// The fixed head of authenticator data: rpIdHash (32), flags (1) and
/// signCount (4, big-endian).
struct AuthData<'a> {
    flags: u8,
    sign_count: u32,
    rest: &'a [u8],
}

fn auth_data<'a>(state: &AppState, raw: &'a [u8]) -> AppResult<AuthData<'a>> {
    if raw.len() < 37 {
        return Err(bad("The device's reply is too short."));
    }
    let (rp_id, _) = relying_party(state)?;
    if raw[..32] != Sha256::digest(rp_id.as_bytes())[..] {
        return Err(bad("That passkey belongs to another site."));
    }
    let flags = raw[32];
    if flags & UP == 0 {
        return Err(bad("The device didn't confirm you were there."));
    }
    if flags & UV == 0 {
        return Err(bad("The device didn't check it was you (Face ID, fingerprint or PIN)."));
    }
    Ok(AuthData { flags, sign_count: u32::from_be_bytes([raw[33], raw[34], raw[35], raw[36]]), rest: &raw[37..] })
}

fn algorithm(alg: i32) -> Option<&'static dyn aws_lc_rs::signature::VerificationAlgorithm> {
    match alg {
        ES256 => Some(&aws_lc_rs::signature::ECDSA_P256_SHA256_ASN1),
        EDDSA => Some(&aws_lc_rs::signature::ED25519),
        RS256 => Some(&aws_lc_rs::signature::RSA_PKCS1_2048_8192_SHA256),
        _ => None,
    }
}

/// GET /auth/passkeys: the signed-in person's passkeys.
pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let rows = sqlx::query("select id, name, created_at, last_used_at, backed_up from passkeys where user_id = $1 order by created_at")
        .bind(auth.user_id)
        .fetch_all(&state.db)
        .await?;
    let keys: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<Uuid, _>("id"),
                "name": r.get::<String, _>("name"),
                "createdAt": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at"),
                "lastUsedAt": r.get::<Option<chrono::DateTime<chrono::Utc>>, _>("last_used_at"),
                "synced": r.get::<bool, _>("backed_up"),
            })
        })
        .collect();
    Ok(Json(json!({ "passkeys": keys })))
}

/// POST /auth/passkeys/options: what the browser needs to make a new
/// passkey for the signed-in person.
pub async fn register_options(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    super::limit::check(&[(&format!("passkey-add:{}", auth.user_id), 20, Duration::from_secs(600))])?;
    let user = sqlx::query("select email, coalesce(nullif(display_name, ''), email) as name from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    let existing: Vec<(Vec<u8>, Vec<String>)> = sqlx::query_as("select credential_id, transports from passkeys where user_id = $1").bind(auth.user_id).fetch_all(&state.db).await?;
    let (rp_id, _) = relying_party(&state)?;
    let challenge = new_challenge(&state, Some(auth.user_id), "register").await?;
    let params: Vec<Value> = [ES256, EDDSA, RS256].iter().map(|a| json!({ "type": "public-key", "alg": a })).collect();
    let exclude: Vec<Value> = existing.iter().map(|(id, t)| json!({ "type": "public-key", "id": b64(id), "transports": t })).collect();
    Ok(Json(json!({
        "challenge": b64(&challenge),
        "rp": { "id": rp_id, "name": "lovecode" },
        "user": { "id": b64(auth.user_id.as_bytes()), "name": user.get::<String, _>("email"), "displayName": user.get::<String, _>("name") },
        "pubKeyCredParams": params,
        "excludeCredentials": exclude,
        "authenticatorSelection": { "residentKey": "required", "requireResidentKey": true, "userVerification": "required" },
        "attestation": "none",
        "timeout": CHALLENGE_SECS * 1000,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Registration {
    /// The credential's raw ID, base64url.
    id: String,
    client_data_json: String,
    authenticator_data: String,
    /// `getPublicKey()`: DER SubjectPublicKeyInfo, base64url.
    public_key: String,
    public_key_algorithm: i32,
    #[serde(default)]
    transports: Vec<String>,
}

/// POST /auth/passkeys: keeps the passkey the browser just made.
pub async fn register(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<Registration>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let client_data = unb64(&b.client_data_json, "browser's reply")?;
    let owner = spend_client_data(&state, &client_data, "webauthn.create", "register").await?;
    if owner != Some(auth.user_id) {
        return Err(bad("That passkey was started by someone else."));
    }
    let raw = unb64(&b.authenticator_data, "device's reply")?;
    let ad = auth_data(&state, &raw)?;
    if ad.flags & AT == 0 || ad.rest.len() < 18 {
        return Err(bad("The device didn't send its new key."));
    }
    // Attested credential data: AAGUID (16), ID length (2, big-endian), ID.
    let len = u16::from_be_bytes([ad.rest[16], ad.rest[17]]) as usize;
    let cred = ad.rest.get(18..18 + len).ok_or_else(|| bad("The device's reply is cut short."))?;
    let id = unb64(&b.id, "passkey ID")?;
    if cred != id.as_slice() || id.is_empty() || id.len() > 1023 {
        return Err(bad("The device's reply doesn't match the passkey."));
    }
    if algorithm(b.public_key_algorithm).is_none() {
        return Err(bad("This device makes a kind of key we can't check yet. Try another device or a security key."));
    }
    let public_key = unb64(&b.public_key, "public key")?;
    if public_key.is_empty() || public_key.len() > 2048 {
        return Err(bad("The public key isn't readable."));
    }
    let transports: Vec<String> = b.transports.into_iter().filter(|t| t.len() <= 16 && t.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).take(8).collect();
    let name = super::session::device(super::session::user_agent(&headers).as_deref());
    let pk_id = Uuid::now_v7();
    let done = sqlx::query(
        "insert into passkeys (id, user_id, credential_id, public_key, algorithm, sign_count, name, transports, backed_up)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict (credential_id) do nothing",
    )
    .bind(pk_id)
    .bind(auth.user_id)
    .bind(&id)
    .bind(&public_key)
    .bind(b.public_key_algorithm)
    .bind(ad.sign_count as i64)
    .bind(&name)
    .bind(&transports)
    .bind(ad.flags & BS != 0)
    .execute(&state.db)
    .await?;
    if done.rows_affected() == 0 {
        return Err(said(StatusCode::CONFLICT, "passkey_exists", "This passkey is already on your account."));
    }
    audit::write(&state.db, Audit::person(auth.user_id, "auth.passkey_added").target("passkey", pk_id, Some(&name)).req(&headers)).await?;
    Ok(Json(json!({ "id": pk_id, "name": name, "createdAt": chrono::Utc::now() })))
}

/// DELETE /auth/passkeys/{id}: forgets one of the person's passkeys.
pub async fn remove(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let name: Option<String> = sqlx::query_scalar("delete from passkeys where id = $1 and user_id = $2 returning name").bind(id).bind(auth.user_id).fetch_optional(&state.db).await?;
    let name = name.ok_or_else(|| AppError::NotFound("no such passkey".into()))?;
    audit::write(&state.db, Audit::person(auth.user_id, "auth.passkey_removed").target("passkey", id, Some(&name)).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// POST /auth/passkey/options: a challenge for signing in with any passkey
/// on this device (the browser offers them with the email suggestions).
pub async fn sign_in_options(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let ip = super::limit::ip_key(&headers);
    super::limit::check(&[(&format!("passkey-options:{ip}"), 60, Duration::from_secs(600))])?;
    let (rp_id, _) = relying_party(&state)?;
    let challenge = new_challenge(&state, None, "sign_in").await?;
    Ok(Json(json!({ "challenge": b64(&challenge), "rpId": rp_id, "userVerification": "required", "timeout": CHALLENGE_SECS * 1000 })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Assertion {
    id: String,
    client_data_json: String,
    authenticator_data: String,
    signature: String,
}

/// POST /auth/passkey/sign-in: a session for the passkey's owner, once its
/// signature over the challenge checks out.
pub async fn sign_in(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<Assertion>) -> AppResult<(HeaderMap, Json<super::auth::AuthResponse>)> {
    let ip = super::limit::ip_key(&headers);
    super::limit::check(&[(&format!("login:{ip}"), 30, Duration::from_secs(600))])?;
    let id = unb64(&b.id, "passkey ID")?;
    let key = sqlx::query("select id, user_id, public_key, algorithm, sign_count from passkeys where credential_id = $1")
        .bind(&id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| said(StatusCode::UNAUTHORIZED, "passkey_unknown", "This passkey isn't on any account here. Sign in another way, then add it in Settings."))?;
    let client_data = unb64(&b.client_data_json, "browser's reply")?;
    spend_client_data(&state, &client_data, "webauthn.get", "sign_in").await?;
    let raw = unb64(&b.authenticator_data, "device's reply")?;
    let ad = auth_data(&state, &raw)?;
    let (pk_id, user_id): (Uuid, Uuid) = (key.get("id"), key.get("user_id"));
    let alg = algorithm(key.get("algorithm")).ok_or_else(|| bad("This passkey's kind of key can't be checked."))?;
    // Signed: authenticator data, then the SHA-256 of clientDataJSON.
    let mut message = raw.clone();
    message.extend_from_slice(&Sha256::digest(&client_data));
    let signature = unb64(&b.signature, "signature")?;
    let public_key: Vec<u8> = key.get("public_key");
    if aws_lc_rs::signature::UnparsedPublicKey::new(alg, &public_key).verify(&message, &signature).is_err() {
        audit::write(&state.db, Audit::person(user_id, "auth.sign_in_failed").failed().after(json!({ "why": "passkey signature didn't match" })).req(&headers)).await?;
        return Err(said(StatusCode::UNAUTHORIZED, "passkey_failed", "That passkey didn't check out. Try again or sign in another way."));
    }
    // A counter that goes backwards means a copied key: refuse it.
    let stored: i64 = key.get("sign_count");
    if (ad.sign_count != 0 || stored != 0) && i64::from(ad.sign_count) <= stored {
        audit::write(&state.db, Audit::person(user_id, "auth.sign_in_failed").failed().after(json!({ "why": "passkey counter went backwards" })).req(&headers)).await?;
        return Err(said(StatusCode::UNAUTHORIZED, "passkey_cloned", "This passkey looks copied, so we refused it. Sign in another way and remove it in Settings."));
    }
    sqlx::query("update passkeys set sign_count = $2, last_used_at = now(), backed_up = $3 where id = $1")
        .bind(pk_id)
        .bind(i64::from(ad.sign_count))
        .bind(ad.flags & BS != 0)
        .execute(&state.db)
        .await?;
    super::auth::passkey_session(&state, &headers, user_id).await
}

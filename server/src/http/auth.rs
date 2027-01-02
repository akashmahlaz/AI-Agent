use argon2::{Argon2, PasswordHasher, PasswordVerifier};
use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, header},
    response::Redirect,
};
use base64ct::{Base64UrlUnpadded, Encoding};
use chrono::{Duration, Utc};
use hmac::{Hmac, KeyInit, Mac};
use oauth2::{
    AuthUrl, AuthorizationCode, ClientId, ClientSecret, CsrfToken,
    EndpointNotSet, EndpointSet,
    RedirectUrl, Scope,
    TokenResponse, TokenUrl, basic::BasicClient,
};

type GoogleClient = oauth2::Client<
    oauth2::basic::BasicErrorResponse,
    oauth2::basic::BasicTokenResponse,
    oauth2::basic::BasicTokenIntrospectionResponse,
    oauth2::StandardRevocableToken,
    oauth2::basic::BasicRevocationErrorResponse,
    EndpointSet,
    EndpointNotSet,
    EndpointNotSet,
    EndpointNotSet,
    EndpointSet,
>;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use sqlx::{Error as SqlxError, Row};
use uuid::Uuid;

use super::audit::{self, Audit};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

const ACCESS_COOKIE: &str = "lovecode_access_token";
/// Its name over HTTPS. A browser takes a `__Host-` cookie only from this
/// very host, so a preview at an address beside it can't plant one.
const HOST_COOKIE: &str = "__Host-lovecode_access_token";
const TOKEN_VERSION: &str = "v1";

type HmacSha256 = Hmac<Sha256>;

/// One shared client for OAuth token exchanges. Redirects are off, as the
/// oauth2 crate asks, so a token endpoint can't bounce us elsewhere.
pub(crate) static OAUTH_HTTP: std::sync::LazyLock<reqwest::Client> = std::sync::LazyLock::new(|| {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .expect("building OAuth HTTP client")
});

/// Adapter so oauth2's `request_async` can use reqwest 0.13 (oauth2 5.0's
/// built-in client feature targets reqwest 0.12).
pub(crate) async fn oauth_http(request: oauth2::HttpRequest) -> Result<oauth2::HttpResponse, reqwest::Error> {
    let request = reqwest::Request::try_from(request)?;
    let response = OAUTH_HTTP.execute(request).await?;
    let mut builder = oauth2::http::Response::builder().status(response.status());
    for (name, value) in response.headers() {
        builder = builder.header(name, value);
    }
    let body = response.bytes().await?.to_vec();
    Ok(builder.body(body).expect("status and headers came from a valid response"))
}

#[derive(Deserialize)]
pub struct SignupRequest {
    email: String,
    password: String,
    display_name: Option<String>,
    /// "By creating an account you agree to the Terms": sent as true by the
    /// page; only an explicit false refuses.
    #[serde(default, alias = "acceptTerms")]
    accept_terms: Option<bool>,
}

#[derive(Deserialize)]
pub struct LoginRequest {
    email: String,
    password: String,
}

#[derive(Serialize)]
pub struct AuthResponse {
    user: UserResponse,
    access_token: String,
    expires_at: i64,
}

#[derive(Serialize)]
pub struct UserResponse {
    id: Uuid,
    email: String,
    display_name: Option<String>,
    name: Option<String>,
    image: Option<String>,
    /// Whether the email is verified (on GET /auth/me).
    #[serde(skip_serializing_if = "Option::is_none")]
    email_verified: Option<bool>,
    /// GET /auth/me only: setup finished, when they joined, profile extras.
    #[serde(skip_serializing_if = "Option::is_none")]
    onboarded: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none", rename = "joinedAt")]
    joined_at: Option<chrono::DateTime<Utc>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", rename = "avatarColor")]
    avatar_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", rename = "hasPassword")]
    has_password: Option<bool>,
    /// "admin" for the people who run lovecode (GET /auth/me).
    #[serde(skip_serializing_if = "Option::is_none")]
    role: Option<String>,
}

#[derive(Deserialize)]
pub struct OAuthCallbackQuery {
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    state: Option<String>,
}

/// Google's OpenID Connect userinfo answer. `sub` is the account's
/// lasting id; the email can change and is only trusted when verified.
#[derive(Deserialize)]
struct GoogleUserInfo {
    sub: String,
    email: String,
    #[serde(default)]
    email_verified: bool,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    picture: Option<String>,
}

/// Cookie that ties a Google sign-in to the browser that started it.
const GOOGLE_COOKIE: &str = "lovecode_google_state";
/// How long a started Google sign-in may take.
const GOOGLE_STATE_SECS: i64 = 10 * 60;

#[derive(Serialize, Deserialize)]
struct OAuthState {
    /// Which sign-in the state belongs to, so one flow's value can't stand
    /// in for another's.
    purpose: String,
    exp: i64,
    nonce: String,
}

/// A signed, short-lived state value: `payload.signature`, both base64url.
fn encode_oauth_state(secret: &str, purpose: &str, now: i64) -> AppResult<String> {
    let payload = OAuthState {
        purpose: purpose.to_owned(),
        exp: now + GOOGLE_STATE_SECS,
        nonce: Uuid::new_v4().simple().to_string(),
    };
    let json = serde_json::to_vec(&payload).map_err(|_| AppError::Internal("internal error".into()))?;
    let b64 = Base64UrlUnpadded::encode_string(&json);
    Ok(format!("{b64}.{}", sign(secret, format!("oauth-state.{b64}").as_bytes())?))
}

/// Whether `raw` is a state this server signed for `purpose` that hasn't
/// expired.
fn check_oauth_state(secret: &str, purpose: &str, raw: &str, now: i64) -> bool {
    let Some((b64, sig)) = raw.split_once('.') else { return false };
    let Ok(expected) = sign(secret, format!("oauth-state.{b64}").as_bytes()) else { return false };
    if !constant_time_eq(expected.as_bytes(), sig.as_bytes()) {
        return false;
    }
    let Some(payload) = Base64UrlUnpadded::decode_vec(b64)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<OAuthState>(&bytes).ok())
    else {
        return false;
    };
    payload.purpose == purpose && payload.exp >= now
}

fn google_cookie(value: &str, max_age: i64, secure: bool) -> AppResult<header::HeaderValue> {
    let secure = if secure { "; Secure" } else { "" };
    format!("{GOOGLE_COOKIE}={value}; HttpOnly; SameSite=Lax; Path=/auth/oauth/google; Max-Age={max_age}{secure}")
        .parse()
        .map_err(|_| AppError::Internal("internal error".into()))
}

fn cookie_named<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(k, _)| *k == name)
        .map(|(_, v)| v)
}

/// What a Google sign-in may do with the account that has its email.
#[derive(Debug, PartialEq, Eq)]
enum GoogleMatch {
    /// This Google account is already linked to an account here.
    Linked,
    /// An account here has the same email and has verified it: link it.
    VerifiedEmail,
    /// An account here has the same email but never verified it, so whoever
    /// registered it may not own the address: refuse.
    UnverifiedEmail,
    /// No account here has the email: make one.
    New,
}

fn google_match(linked: bool, existing_email_verified: Option<bool>) -> GoogleMatch {
    match (linked, existing_email_verified) {
        (true, _) => GoogleMatch::Linked,
        (false, Some(true)) => GoogleMatch::VerifiedEmail,
        (false, Some(false)) => GoogleMatch::UnverifiedEmail,
        (false, None) => GoogleMatch::New,
    }
}

#[derive(Serialize, Deserialize)]
pub(crate) struct Claims {
    pub(crate) sub: Uuid,
    email: String,
    iss: String,
    aud: String,
    exp: usize,
    pub(crate) iat: usize,
    /// The sign-in session (auth_sessions.id). Tokens made before sessions
    /// existed have none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) sid: Option<Uuid>,
}

struct UserRecord {
    id: Uuid,
    email: String,
    display_name: Option<String>,
    avatar_url: Option<String>,
    password_hash: Option<String>,
}

pub async fn signup(
    State(state): State<AppState>,
    req_headers: HeaderMap,
    Json(payload): Json<SignupRequest>,
) -> AppResult<(HeaderMap, Json<AuthResponse>)> {
    validate_email_password(&payload.email, &payload.password)?;
    if payload.accept_terms == Some(false) {
        return Err(AppError::BadRequest("Accept the Terms to create an account.".into()));
    }
    // Ten new accounts an hour from one address, three tries per email.
    let ip = super::limit::ip_key(&req_headers);
    super::limit::check(&[
        (&format!("signup:{ip}"), 10, std::time::Duration::from_secs(3600)),
        (&format!("signup:{}", payload.email.trim().to_lowercase()), 3, std::time::Duration::from_secs(3600)),
    ])?;

    let user_id = Uuid::now_v7();
    let password_hash = hash_password(&payload.password)?;

    let result = sqlx::query(
        "insert into users (id, email, display_name, password_hash, terms_version, terms_accepted_at) values ($1, lower($2), $3, $4, $5, now()) returning id, email, display_name, avatar_url, password_hash",
    )
    .bind(user_id)
    .bind(payload.email.trim())
    .bind(payload.display_name.as_deref().map(str::trim).filter(|value| !value.is_empty()))
    .bind(password_hash)
    .bind(super::account::TERMS_VERSION)
    .fetch_one(&state.db)
    .await;

    let row = match result {
        Ok(row) => row,
        Err(SqlxError::Database(error)) if error.constraint() == Some("users_email_key") => {
            return Err(AppError::Conflict("email already exists".to_owned()));
        }
        Err(error) => return Err(error.into()),
    };

    let user = user_from_row(row)?;
    let id = user.id;
    let to = user.email.clone();
    let out = issue_auth_response(&state, user, &req_headers, "password").await?;
    audit::write(&state.db, Audit::person(id, "auth.signed_up").after(serde_json::json!({ "method": "password" })).req(&req_headers)).await?;
    // The page goes on to /verify, where this code is entered.
    send_code(&state, id, &to).await?;
    Ok(out)
}

pub async fn login(
    State(state): State<AppState>,
    req_headers: HeaderMap,
    Json(payload): Json<LoginRequest>,
) -> AppResult<(HeaderMap, Json<AuthResponse>)> {
    validate_email(&payload.email)?;
    // Thirty tries in ten minutes from one address.
    let ip = super::limit::ip_key(&req_headers);
    super::limit::check(&[(&format!("login:{ip}"), 30, std::time::Duration::from_secs(600))])?;

    let user = find_user_by_email(&state, &payload.email).await?;
    let password_hash = user
        .password_hash
        .as_deref()
        .ok_or(AppError::Unauthorized)?;
    // An account with ten wrong passwords in 15 minutes waits 15 minutes.
    let locked: Option<f64> = sqlx::query_scalar("select extract(epoch from locked_until - now())::float8 from users where id = $1 and locked_until > now()")
        .bind(user.id)
        .fetch_optional(&state.db)
        .await?
        .flatten();
    if let Some(left) = locked {
        return Err(super::limit::too_many(left.ceil().max(1.0) as u64));
    }
    if let Err(e) = verify_password(password_hash, &payload.password) {
        // Counted for the "10 failed sign-ins in 10 minutes" alert.
        audit::write(&state.db, Audit::person(user.id, "auth.sign_in_failed").failed().after(serde_json::json!({ "why": "wrong password" })).req(&req_headers)).await?;
        failed_sign_in(&state, &user).await?;
        return Err(e);
    }
    sqlx::query("update users set failed_logins = 0, locked_until = null where id = $1 and (failed_logins > 0 or locked_until is not null)").bind(user.id).execute(&state.db).await?;
    // Two-step sign-in: a short ticket now, the session after the code.
    if super::security::is_on(&state.db, user.id).await? {
        let exp = Utc::now().timestamp() + 300;
        let ticket = format!("{}.{exp}.{}", user.id, ticket_sig(&state, user.id, exp));
        return Err(AppError::Detail(axum::http::StatusCode::UNAUTHORIZED, "two_step", "Enter the code from your authenticator app.".into(), serde_json::json!({ "ticket": ticket })));
    }

    let id = user.id;
    let out = issue_auth_response(&state, user, &req_headers, "password").await?;
    audit::write(&state.db, Audit::person(id, "auth.signed_in").after(serde_json::json!({ "method": "password" })).req(&req_headers)).await?;
    Ok(out)
}

/// Wrong passwords in a row lock the account for 15 minutes at the tenth;
/// its owner hears about it once.
pub const LOCK_AFTER: i32 = 10;
async fn failed_sign_in(state: &AppState, user: &UserRecord) -> AppResult<()> {
    let r = sqlx::query(
        "update users set
            failed_logins = case when last_failed_login_at > now() - interval '15 minutes' then failed_logins + 1 else 1 end,
            last_failed_login_at = now(),
            locked_until = case when (case when last_failed_login_at > now() - interval '15 minutes' then failed_logins + 1 else 1 end) >= $2
                                then now() + interval '15 minutes' else locked_until end
          where id = $1 returning failed_logins",
    )
    .bind(user.id)
    .bind(LOCK_AFTER)
    .fetch_one(&state.db)
    .await?;
    let n: i32 = r.try_get("failed_logins")?;
    if n == LOCK_AFTER {
        let mail = crate::email::templates::simple(
            "account_locked",
            &user.email,
            "Sign-ins to your account are paused".into(),
            &[
                format!("Someone entered the wrong password for your account {LOCK_AFTER} times in a row, so we paused password sign-ins for 15 minutes."),
                "If it was you, wait and try again, or reset your password. If it wasn't, reset your password now.".into(),
            ],
            ("Reset my password", &format!("{}/forgot", web(state))),
            None,
        );
        state.mailer.send(&state.db, mail).await.map_err(|e| AppError::Internal(e.to_string()))?;
        audit::write(&state.db, Audit::person(user.id, "auth.locked").after(serde_json::json!({ "minutes": 15 }))).await?;
    }
    Ok(())
}

/// GET /auth/methods: which sign-in buttons this server can honour, so the
/// app never shows one that would fail.
pub async fn methods(State(state): State<AppState>) -> Json<serde_json::Value> {
    let c = &state.config;
    Json(serde_json::json!({
        "google": c.google_client_id.is_some() && c.google_client_secret.is_some(),
        "github": super::github_app::app_config().is_some(),
    }))
}

pub async fn logout(State(state): State<AppState>, req_headers: HeaderMap) -> AppResult<(HeaderMap, Json<serde_json::Value>)> {
    // Ends this session for good, so the token can't be used again.
    if let Some(claims) = token_from_headers(&req_headers).and_then(|t| decode_claims(&state, t).ok()) {
        if let Some(sid) = claims.sid {
            super::session::revoke(&state, claims.sub, sid).await?;
        }
        audit::write(&state.db, Audit::person(claims.sub, "auth.signed_out").req(&req_headers)).await?;
    }
    let mut headers = HeaderMap::new();
    for gone in clear_cookies() {
        headers.append(header::SET_COOKIE, axum::http::HeaderValue::from_static(gone));
    }

    Ok((headers, Json(serde_json::json!({ "ok": true }))))
}

pub async fn google_oauth_start(State(state): State<AppState>) -> AppResult<(HeaderMap, Redirect)> {
    let client = google_oauth_client(&state)?;
    let signed = encode_oauth_state(&state.config.jwt_secret, "google", Utc::now().timestamp())?;
    let state_value = signed.clone();
    let (auth_url, _csrf_token) = client
        .authorize_url(move || CsrfToken::new(state_value))
        .add_scope(Scope::new("openid".to_owned()))
        .add_scope(Scope::new("email".to_owned()))
        .add_scope(Scope::new("profile".to_owned()))
        .url();
    let mut headers = HeaderMap::new();
    headers.insert(header::SET_COOKIE, google_cookie(&signed, GOOGLE_STATE_SECS, state.config.cookie_secure)?);
    Ok((headers, Redirect::temporary(auth_url.as_str())))
}

pub async fn google_oauth_callback(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<OAuthCallbackQuery>,
) -> AppResult<(HeaderMap, Redirect)> {
    let web = state.config.web_origin.trim_end_matches('/').to_owned();
    // Every answer clears the cookie: a state value is good for one try.
    let mut out = HeaderMap::new();
    out.insert(header::SET_COOKIE, google_cookie("", 0, state.config.cookie_secure)?);
    let to_login = |outcome: &str| Redirect::temporary(&format!("{web}/login?google={outcome}"));

    // The state Google sends back must be the one this browser was given
    // when it started, and one this server signed. Otherwise the callback
    // could have been forged to sign this browser in to someone else's
    // account.
    let now = Utc::now().timestamp();
    let started = cookie_named(&headers, GOOGLE_COOKIE).filter(|c| !c.is_empty());
    let state_ok = match (started, query.state.as_deref()) {
        (Some(cookie), Some(returned)) => {
            constant_time_eq(cookie.as_bytes(), returned.as_bytes())
                && check_oauth_state(&state.config.jwt_secret, "google", returned, now)
        }
        _ => false,
    };
    if !state_ok {
        return Ok((out, to_login("error")));
    }
    // No code: the person said no on Google's screen, or Google refused.
    let Some(code) = query.code else { return Ok((out, to_login("error"))) };

    let client = google_oauth_client(&state)?;
    let token = match client.exchange_code(AuthorizationCode::new(code)).request_async(&oauth_http).await {
        Ok(token) => token,
        Err(err) => {
            tracing::warn!("google oauth code exchange failed: {err}");
            return Ok((out, to_login("error")));
        }
    };
    let access_token = token.access_token().secret();
    let profile = async {
        OAUTH_HTTP
            .get("https://openidconnect.googleapis.com/v1/userinfo")
            .bearer_auth(access_token)
            .send()
            .await?
            .error_for_status()?
            .json::<GoogleUserInfo>()
            .await
    }
    .await;
    let profile = match profile {
        Ok(p) => p,
        Err(err) => {
            tracing::warn!("google userinfo failed: {}", err.without_url());
            return Ok((out, to_login("error")));
        }
    };

    if profile.sub.is_empty() || validate_email(&profile.email).is_err() {
        return Ok((out, to_login("error")));
    }
    // An address Google hasn't verified proves nothing about who owns it.
    if !profile.email_verified {
        return Ok((out, to_login("unverified")));
    }
    match google_sign_in(&state, &profile, &headers).await? {
        Some(url) => Ok((out, Redirect::temporary(&url))),
        None => Ok((out, to_login("exists"))),
    }
}

/// Signs in, or creates, the account tied to one Google account (by its
/// `sub`). An existing account with the same email is joined only when it
/// has verified that email; password sign-up doesn't, so someone else
/// could have registered the address first. Gives back `None` when the
/// email belongs to an account that can't be joined.
async fn google_sign_in(state: &AppState, profile: &GoogleUserInfo, headers: &HeaderMap) -> AppResult<Option<String>> {
    let linked = sqlx::query(
        "select u.id, u.email, u.display_name, u.avatar_url, u.password_hash
             from oauth_accounts o join users u on u.id = o.user_id
             where o.provider = 'google' and o.provider_account_id = $1
             order by o.created_at limit 1",
    )
    .bind(&profile.sub)
    .fetch_optional(&state.db)
    .await?;
    let existing = if linked.is_some() {
        None
    } else {
        sqlx::query("select id, email, display_name, avatar_url, password_hash, email_verified_at from users where email = lower($1)")
            .bind(profile.email.trim())
            .fetch_optional(&state.db)
            .await?
    };
    let existing_verified = existing
        .as_ref()
        .map(|r| r.try_get::<Option<chrono::DateTime<Utc>>, _>("email_verified_at").map(|v| v.is_some()))
        .transpose()?;
    let name = profile.name.as_deref().map(str::trim).filter(|v| !v.is_empty());
    let picture = profile.picture.as_deref().map(str::trim).filter(|v| !v.is_empty());

    let user = match google_match(linked.is_some(), existing_verified) {
        GoogleMatch::Linked => user_from_row(linked.expect("linked row"))?,
        GoogleMatch::UnverifiedEmail => return Ok(None),
        GoogleMatch::VerifiedEmail => {
            let user = user_from_row(existing.expect("existing row"))?;
            link_google(&state.db, user.id, &profile.sub).await?;
            user
        }
        GoogleMatch::New => {
            let mut tx = state.db.begin().await?;
            // Google verified the address, so the new account starts verified.
            let row = sqlx::query(
                "insert into users (id, email, display_name, avatar_url, email_verified_at, terms_version, terms_accepted_at) values ($1, lower($2), $3, $4, now(), $5, now())
                     on conflict (email) do nothing
                     returning id, email, display_name, avatar_url, password_hash",
            )
            .bind(Uuid::now_v7())
            .bind(profile.email.trim())
            .bind(name)
            .bind(picture)
            .bind(super::account::TERMS_VERSION)
            .fetch_optional(&mut *tx)
            .await?;
            // Someone registered the email in the meantime.
            let Some(row) = row else { return Ok(None) };
            let user = user_from_row(row)?;
            link_google(&mut *tx, user.id, &profile.sub).await?;
            tx.commit().await?;
            user
        }
    };
    let id = user.id;
    let auth = issue_bearer_token(state, user, Some(headers), "google").await?;
    audit::write(&state.db, Audit::person(id, "auth.signed_in").after(serde_json::json!({ "method": "google" })).req(headers)).await?;
    Ok(Some(web_callback(state, &auth)))
}

async fn link_google<'e, E>(db: E, user_id: Uuid, sub: &str) -> AppResult<()>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    sqlx::query(
        "insert into oauth_accounts (id, user_id, provider, provider_account_id)
             values ($1, $2, 'google', $3)
             on conflict (provider, provider_account_id) do nothing",
    )
    .bind(Uuid::now_v7())
    .bind(user_id)
    .bind(sub)
    .execute(db)
    .await?;
    Ok(())
}

/// The web app's sign-in landing link, carrying the new session.
fn web_callback(state: &AppState, auth: &AuthResponse) -> String {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("token", &auth.access_token)
        .append_pair("expires_at", &auth.expires_at.to_string())
        .append_pair("user_id", &auth.user.id.to_string())
        .append_pair("email", &auth.user.email)
        .append_pair("name", auth.user.display_name.as_deref().unwrap_or(""))
        .append_pair("image", auth.user.image.as_deref().unwrap_or(""))
        .finish();
    format!("{}/auth/callback?{}", state.config.web_origin.trim_end_matches('/'), query)
}

/// Someone signed in to an account and to a GitHub account that has verified
/// the same address: it is theirs, so no code has to be sent.
pub(crate) async fn confirm_by_github(db: &sqlx::PgPool, user_id: Uuid, verified: &[String]) -> AppResult<()> {
    let all: Vec<String> = verified.iter().map(|e| e.trim().to_lowercase()).collect();
    sqlx::query("update users set email_verified_at = now() where id = $1 and email_verified_at is null and lower(email) = any($2)").bind(user_id).bind(&all).execute(db).await?;
    Ok(())
}

/// Signs in, or creates, the account tied to one GitHub user. It never
/// joins an existing account by email, because sign-up here doesn't check
/// emails and someone else could have registered the address first. Gives
/// back `None` when the email already belongs to another account.
pub(crate) async fn github_sign_in(
    state: &AppState,
    headers: &HeaderMap,
    github_id: i64,
    login: &str,
    name: Option<&str>,
    avatar: Option<&str>,
    // One GitHub has verified, or none.
    email: Option<&str>,
) -> AppResult<Option<(Uuid, String)>> {
    let account = github_id.to_string();
    let linked = sqlx::query(
        "select u.id, u.email, u.display_name, u.avatar_url, u.password_hash
             from oauth_accounts o join users u on u.id = o.user_id
             where o.provider = 'github_user' and o.provider_account_id = $1
             order by o.created_at limit 1",
    )
    .bind(&account)
    .fetch_optional(&state.db)
    .await?;
    let user = match linked {
        Some(row) => user_from_row(row)?,
        None => {
            let known = email.filter(|e| validate_email(e).is_ok());
            let email = known
                .map(str::to_owned)
                .unwrap_or_else(|| format!("{github_id}+{login}@users.noreply.github.com"));
            let mut tx = state.db.begin().await?;
            let row = sqlx::query(
                "insert into users (id, email, display_name, avatar_url, terms_version, terms_accepted_at, email_verified_at) values ($1, lower($2), $3, $4, $5, now(), case when $6 then now() end)
                     on conflict (email) do nothing
                     returning id, email, display_name, avatar_url, password_hash",
            )
            .bind(Uuid::now_v7())
            .bind(&email)
            .bind(name.map(str::trim).filter(|n| !n.is_empty()).unwrap_or(login))
            .bind(avatar)
            .bind(super::account::TERMS_VERSION)
            .bind(known.is_some())
            .fetch_optional(&mut *tx)
            .await?;
            let Some(row) = row else { return Ok(None) };
            let user = user_from_row(row)?;
            sqlx::query(
                "insert into oauth_accounts (id, user_id, provider, provider_account_id, scopes)
                     values ($1, $2, 'github_user', $3, $4)",
            )
            .bind(Uuid::now_v7())
            .bind(user.id)
            .bind(&account)
            .bind(vec![login.to_owned()])
            .execute(&mut *tx)
            .await?;
            tx.commit().await?;
            user
        }
    };
    let id = user.id;
    if let Some(e) = email {
        confirm_by_github(&state.db, id, &[e.to_owned()]).await?;
    }
    let auth = issue_bearer_token(state, user, Some(headers), "github").await?;
    audit::write(&state.db, Audit::person(id, "auth.signed_in").after(serde_json::json!({ "method": "github" })).req(headers)).await?;
    Ok(Some((id, web_callback(state, &auth))))
}

// ---------------------------------------------------------------------------
// GitHub OAuth — links a GitHub account to an already-authenticated user.
// `state` query param carries a short-lived signed payload {user_id, exp, nonce}.
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct GithubOAuthStartQuery {
    /// Lovecode JWT — required because the user must already be signed in to
    /// link a GitHub account to their Lovecode profile.
    #[serde(default)]
    pub token: Option<String>,
}

/// GET /auth/oauth/github: the older start link, kept so bookmarked links
/// still work. New clients call /integrations/github/connect instead, which
/// keeps the session out of the URL.
pub async fn github_oauth_start(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<GithubOAuthStartQuery>,
) -> AppResult<Redirect> {
    let token = query
        .token
        .as_deref()
        .or_else(|| token_from_headers(&headers))
        .ok_or(AppError::Unauthorized)?;
    let user_id = super::session::check(&state, token).await?.user_id;
    Ok(Redirect::temporary(&super::github_app::start(&state, user_id, None, false)?))
}

#[derive(Deserialize)]
pub struct InternalExchangeRequest {
    pub email: String,
    #[serde(default)]
    pub display_name: Option<String>,
}

/// Trusted server-to-server endpoint: the Next.js app exchanges an
/// authenticated NextAuth session for an lovecode JWT. Auto-provisions a
/// password-less user row on first call. Gated by `LOVECODE_INTERNAL_SECRET`.
pub async fn internal_exchange(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<InternalExchangeRequest>,
) -> AppResult<Json<AuthResponse>> {
    let configured = state
        .config
        .internal_secret
        .as_deref()
        .ok_or(AppError::Unauthorized)?;
    let provided = headers
        .get("x-lovecode-internal-secret")
        .and_then(|v| v.to_str().ok())
        .ok_or(AppError::Unauthorized)?;
    if !constant_time_eq(provided.as_bytes(), configured.as_bytes()) {
        return Err(AppError::Unauthorized);
    }

    validate_email(&payload.email)?;

    let display_name = payload
        .display_name
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty());

    let row = sqlx::query(
        "insert into users (id, email, display_name) values ($1, lower($2), $3)
             on conflict (email) do update
                 set display_name = coalesce(excluded.display_name, users.display_name),
                     updated_at = now()
             returning id, email, display_name, avatar_url, password_hash",
    )
    .bind(Uuid::now_v7())
    .bind(payload.email.trim())
    .bind(display_name)
    .fetch_one(&state.db)
    .await?;

    let user = user_from_row(row)?;
    let id = user.id;
    let out = issue_bearer_token(&state, user, Some(&headers), "internal").await?;
    audit::write(&state.db, Audit::new(audit::Actor::System, Some(id), "auth.signed_in").after(serde_json::json!({ "method": "internal" })).req(&headers)).await?;
    Ok(Json(out))
}

fn google_oauth_client(state: &AppState) -> AppResult<GoogleClient> {
    let client_id = state
        .config
        .google_client_id
        .clone()
        .ok_or_else(|| AppError::ServiceUnavailable("GOOGLE_CLIENT_ID not configured".into()))?;
    let client_secret = state
        .config
        .google_client_secret
        .clone()
        .ok_or_else(|| AppError::ServiceUnavailable("GOOGLE_CLIENT_SECRET not configured".into()))?;
    let redirect = format!(
        "{}/auth/oauth/google/callback",
        state.config.oauth_redirect_base.trim_end_matches('/')
    );
    let redirect_url = RedirectUrl::new(redirect).map_err(|_| AppError::Internal("internal error".into()))?;
    Ok(BasicClient::new(ClientId::new(client_id))
        .set_client_secret(ClientSecret::new(client_secret))
        .set_auth_uri(AuthUrl::new("https://accounts.google.com/o/oauth2/v2/auth".to_owned()).map_err(|_| AppError::Internal("internal error".into()))?)
        .set_token_uri(TokenUrl::new("https://oauth2.googleapis.com/token".to_owned()).map_err(|_| AppError::Internal("internal error".into()))?)
        .set_redirect_uri(redirect_url))
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub async fn me(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<UserResponse>> {
    let auth = super::perm::authed(&state, &headers).await?;

    let row = sqlx::query(
        "select id, email, display_name, avatar_url, password_hash, email_verified_at is not null as verified,
                onboarded_at is not null as onboarded, created_at, username, avatar_color, role
           from users where id = $1",
    )
    .bind(auth.user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::Unauthorized)?;
    let verified: bool = row.try_get("verified")?;
    let onboarded: bool = row.try_get("onboarded")?;
    let joined: chrono::DateTime<Utc> = row.try_get("created_at")?;
    let username: Option<String> = row.try_get("username")?;
    let avatar_color: Option<String> = row.try_get("avatar_color")?;
    let role: String = row.try_get("role")?;
    let user = user_from_row(row)?;
    let has_password = user.password_hash.is_some();
    let mut out = user_response(user);
    out.role = Some(role);
    out.email_verified = Some(verified);
    out.onboarded = Some(onboarded);
    out.joined_at = Some(joined);
    out.username = username;
    out.avatar_color = avatar_color;
    out.has_password = Some(has_password);
    Ok(Json(out))
}

fn validate_email_password(email: &str, password: &str) -> AppResult<()> {
    validate_email(email)?;
    if password.len() < 12 {
        return Err(AppError::BadRequest(
            "password must be at least 12 characters".to_owned(),
        ));
    }
    Ok(())
}

fn validate_email(email: &str) -> AppResult<()> {
    let email = email.trim();
    if email.len() < 3 || !email.contains('@') {
        return Err(AppError::BadRequest("valid email is required".to_owned()));
    }
    Ok(())
}

pub(crate) fn hash_password(password: &str) -> AppResult<String> {
    // argon2 0.6 draws a fresh random salt from the OS for every hash.
    Ok(Argon2::default()
        .hash_password(password.as_bytes())?
        .to_string())
}

fn verify_password(password_hash: &str, password: &str) -> AppResult<()> {
    Argon2::default()
        .verify_password(password.as_bytes(), password_hash)
        .map_err(|_| AppError::Unauthorized)
}

async fn find_user_by_email(state: &AppState, email: &str) -> AppResult<UserRecord> {
    let row = sqlx::query(
        "select id, email, display_name, avatar_url, password_hash from users where email = lower($1)",
    )
    .bind(email.trim())
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::Unauthorized)?;

    user_from_row(row)
}

fn user_from_row(row: sqlx::postgres::PgRow) -> AppResult<UserRecord> {
    Ok(UserRecord {
        id: row.try_get("id")?,
        email: row.try_get("email")?,
        display_name: row.try_get("display_name")?,
        avatar_url: row.try_get("avatar_url")?,
        password_hash: row.try_get("password_hash")?,
    })
}

/// Starts a session for a sign-in: the person's personal workspace (made if
/// missing), an auth_sessions row, and a token that names that session.
async fn issue_bearer_token(state: &AppState, user: UserRecord, headers: Option<&HeaderMap>, method: &str) -> AppResult<AuthResponse> {
    // A closed account comes back only from the restore link we emailed.
    let closing: Option<chrono::DateTime<Utc>> = sqlx::query_scalar("select deletion_scheduled_at from users where id = $1").bind(user.id).fetch_optional(&state.db).await?.flatten();
    if let Some(at) = closing {
        return Err(AppError::Detail(
            axum::http::StatusCode::FORBIDDEN,
            "account_closed",
            format!("This account was closed and will be deleted on {}. Restore it from the link in the email we sent.", at.format("%-d %B %Y")),
            serde_json::json!({ "deleteOn": at }),
        ));
    }
    super::workspaces::ensure_personal(&state.db, user.id).await?;
    let sid = super::session::create(state, user.id, headers, method, state.config.access_token_ttl_seconds).await?;
    if let Some(h) = headers {
        let (st, uid, to, agent, ip, m) = (state.clone(), user.id, user.email.clone(), super::session::user_agent(h), super::session::client_ip(h), method.to_owned());
        tokio::spawn(async move {
            if let Err(err) = new_device_alert(&st, uid, sid, &to, agent, ip, &m).await {
                tracing::warn!("could not check for a new device: {err}");
            }
        });
    }
    let now = Utc::now();
    let expires_at = now + Duration::seconds(state.config.access_token_ttl_seconds);
    let claims = Claims {
        sub: user.id,
        email: user.email.clone(),
        iss: "lovecode".to_owned(),
        aud: state.config.jwt_audience.clone(),
        iat: now.timestamp() as usize,
        exp: expires_at.timestamp() as usize,
        sid: Some(sid),
    };
    let token = encode_claims(&state.config.jwt_secret, &claims)?;
    Ok(AuthResponse {
        user: user_response(user),
        access_token: token,
        expires_at: expires_at.timestamp(),
    })
}

async fn issue_auth_response(
    state: &AppState,
    user: UserRecord,
    req_headers: &HeaderMap,
    method: &str,
) -> AppResult<(HeaderMap, Json<AuthResponse>)> {
    let auth = issue_bearer_token(state, user, Some(req_headers), method).await?;
    let mut headers = HeaderMap::new();
    headers.insert(
        header::SET_COOKIE,
        access_cookie_header(
            &auth.access_token,
            state.config.access_token_ttl_seconds,
            state.config.cookie_secure,
        )?
        .parse()
        .map_err(|_| AppError::Internal("internal error".into()))?,
    );
    Ok((headers, Json(auth)))
}

fn user_response(user: UserRecord) -> UserResponse {
    UserResponse {
        id: user.id,
        email: user.email,
        name: user.display_name.clone(),
        display_name: user.display_name,
        image: user.avatar_url,
        email_verified: None,
        onboarded: None,
        joined_at: None,
        username: None,
        avatar_color: None,
        has_password: None,
        role: None,
    }
}

pub(crate) fn decode_claims(state: &AppState, token: &str) -> AppResult<Claims> {
    let (version, claims_part, signature_part) = parse_token(token)?;
    if version != TOKEN_VERSION {
        return Err(AppError::Unauthorized);
    }

    let signed_payload = format!("{version}.{claims_part}");
    let expected_signature = sign(&state.config.jwt_secret, signed_payload.as_bytes())?;
    if !constant_time_eq(expected_signature.as_bytes(), signature_part.as_bytes()) {
        return Err(AppError::Unauthorized);
    }

    let claims_bytes =
        Base64UrlUnpadded::decode_vec(claims_part).map_err(|_| AppError::Unauthorized)?;
    let claims: Claims =
        serde_json::from_slice(&claims_bytes).map_err(|_| AppError::Unauthorized)?;
    if claims.exp < Utc::now().timestamp() as usize {
        return Err(AppError::Unauthorized);
    }
    if claims.iss != "lovecode" {
        return Err(AppError::Unauthorized);
    }
    if claims.aud != state.config.jwt_audience {
        return Err(AppError::Unauthorized);
    }

    Ok(claims)
}

fn encode_claims(secret: &str, claims: &Claims) -> AppResult<String> {
    let claims_json = serde_json::to_vec(claims).map_err(|_| AppError::Internal("internal error".into()))?;
    let claims_part = Base64UrlUnpadded::encode_string(&claims_json);
    let signed_payload = format!("{TOKEN_VERSION}.{claims_part}");
    let signature = sign(secret, signed_payload.as_bytes())?;

    Ok(format!("{signed_payload}.{signature}"))
}

fn sign(secret: &str, payload: &[u8]) -> AppResult<String> {
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).map_err(|_| AppError::Internal("internal error".into()))?;
    mac.update(payload);
    Ok(Base64UrlUnpadded::encode_string(
        &mac.finalize().into_bytes(),
    ))
}

fn parse_token(token: &str) -> AppResult<(&str, &str, &str)> {
    let mut parts = token.split('.');
    let version = parts.next().ok_or(AppError::Unauthorized)?;
    let claims = parts.next().ok_or(AppError::Unauthorized)?;
    let signature = parts.next().ok_or(AppError::Unauthorized)?;

    if parts.next().is_some() {
        return Err(AppError::Unauthorized);
    }

    Ok((version, claims, signature))
}

/// Bearer header → cookie (no query-string fallback for security).
pub fn token_from_request(headers: &HeaderMap) -> Option<&str> {
    token_from_headers(headers)
}

fn token_from_headers(headers: &HeaderMap) -> Option<&str> {
    if let Some(header_value) = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
    {
        if let Some(token) = header_value.strip_prefix("Bearer ") {
            return Some(token.trim());
        }
    }

    cookie(headers, HOST_COOKIE).or_else(|| cookie(headers, ACCESS_COOKIE))
}

fn cookie<'a>(headers: &'a HeaderMap, wanted: &str) -> Option<&'a str> {
    headers.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(';')).find_map(|c| {
        let (name, value) = c.trim().split_once('=')?;
        (name == wanted).then_some(value)
    })
}

/// Whether a request that brings the sign-in cookie comes from another site's
/// page. Apps in previews live at addresses beside this one, and browsers
/// send them this site's cookies: they may not act with them.
pub fn from_elsewhere(headers: &HeaderMap, web_origin: &str) -> bool {
    let with_cookie = cookie(headers, HOST_COOKIE).or_else(|| cookie(headers, ACCESS_COOKIE)).is_some();
    let Some(origin) = headers.get(header::ORIGIN).filter(|_| with_cookie) else { return false };
    let origin = origin.to_str().unwrap_or("null").trim_end_matches('/');
    let own = headers.get(header::HOST).and_then(|h| h.to_str().ok());
    let same = origin.split_once("://").is_some_and(|(_, host)| Some(host) == own);
    !same && !origin.eq_ignore_ascii_case(web_origin.trim_end_matches('/'))
}

fn access_cookie_header(token: &str, max_age_seconds: i64, secure: bool) -> AppResult<String> {
    let (name, secure) = if secure { (HOST_COOKIE, "; Secure") } else { (ACCESS_COOKIE, "") };
    Ok(format!(
        "{name}={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={max_age_seconds}{secure}"
    ))
}

/// Both names: someone may have signed in before the new one.
fn clear_cookies() -> [&'static str; 2] {
    ["lovecode_access_token=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0", "__Host-lovecode_access_token=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure"]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn another_sites_page_cant_act_with_the_cookie() {
        let of = |pairs: &[(header::HeaderName, &'static str)]| {
            let mut h = HeaderMap::new();
            for (k, v) in pairs {
                h.append(k.clone(), axum::http::HeaderValue::from_static(v));
            }
            h
        };
        let app = "https://lovecode.in";
        let mine = (header::COOKIE, "a=1; __Host-lovecode_access_token=x");
        let from = |origin| from_elsewhere(&of(&[mine.clone(), (header::HOST, "lovecode.in"), (header::ORIGIN, origin)]), app);
        assert!(from("https://p-1.lovecode.in") && from("null") && from("https://lovecode.in.evil.com"));
        assert!(!from("https://lovecode.in"));
        // Through a dev server the page's own origin is the site's.
        assert!(!from_elsewhere(&of(&[mine.clone(), (header::HOST, "127.0.0.1:8080"), (header::ORIGIN, "http://localhost:3000")]), "http://localhost:3000"));
        // Without the cookie there is nothing to misuse: an identity
        // provider posts its answer from its own page.
        assert!(!from_elsewhere(&of(&[(header::HOST, "lovecode.in"), (header::ORIGIN, "https://idp.example")]), app));
        assert!(!from_elsewhere(&of(&[mine, (header::HOST, "lovecode.in")]), app));
        // The host's own cookie wins over one that a neighbour could plant.
        let both = of(&[(header::COOKIE, "lovecode_access_token=planted; __Host-lovecode_access_token=own")]);
        assert_eq!(token_from_headers(&both), Some("own"));
        assert_eq!(token_from_headers(&of(&[(header::COOKIE, "lovecode_access_token=old")])), Some("old"));
    }

    #[test]
    fn oauth_state_checks_signature_purpose_and_expiry() {
        let now = 1_000_000;
        let raw = encode_oauth_state("secret", "google", now).unwrap();
        assert!(check_oauth_state("secret", "google", &raw, now));
        assert!(check_oauth_state("secret", "google", &raw, now + GOOGLE_STATE_SECS));
        // Expired, signed with another key, meant for another flow.
        assert!(!check_oauth_state("secret", "google", &raw, now + GOOGLE_STATE_SECS + 1));
        assert!(!check_oauth_state("other", "google", &raw, now));
        assert!(!check_oauth_state("secret", "github", &raw, now));
        // Forged or broken values.
        let (b64, sig) = raw.split_once('.').unwrap();
        let forged = Base64UrlUnpadded::encode_string(br#"{"purpose":"google","exp":9999999999,"nonce":"x"}"#);
        assert!(!check_oauth_state("secret", "google", &format!("{forged}.{sig}"), now));
        assert!(!check_oauth_state("secret", "google", b64, now));
        assert!(!check_oauth_state("secret", "google", "", now));
        // Each start gets its own value.
        assert_ne!(raw, encode_oauth_state("secret", "google", now).unwrap());
    }

    #[test]
    fn google_joins_only_verified_accounts() {
        assert_eq!(google_match(true, None), GoogleMatch::Linked);
        assert_eq!(google_match(false, Some(true)), GoogleMatch::VerifiedEmail);
        assert_eq!(google_match(false, Some(false)), GoogleMatch::UnverifiedEmail);
        assert_eq!(google_match(false, None), GoogleMatch::New);
    }

    #[test]
    fn reads_the_state_cookie() {
        let mut h = HeaderMap::new();
        h.insert(header::COOKIE, "a=1; lovecode_google_state=abc.def; b=2".parse().unwrap());
        assert_eq!(cookie_named(&h, GOOGLE_COOKIE), Some("abc.def"));
        assert_eq!(cookie_named(&h, "missing"), None);
    }
}


// ---------------------------------------------------------------------------
// Account emails: the sign-up code, password reset and new-device alerts
// ---------------------------------------------------------------------------

/// A detailed error the pages show as is.
fn said(status: axum::http::StatusCode, code: &'static str, message: &str) -> AppError {
    AppError::Detail(status, code, message.to_owned(), serde_json::json!({}))
}

fn web(state: &AppState) -> String {
    state.config.web_origin.trim_end_matches('/').to_owned()
}

/// Six random digits, evenly spread.
fn six_digits() -> AppResult<String> {
    loop {
        let mut b = [0u8; 4];
        aws_lc_rs::rand::fill(&mut b).map_err(|_| AppError::Internal("no randomness available".into()))?;
        let n = u32::from_le_bytes(b);
        // Drop the top sliver so every code is equally likely.
        if n < u32::MAX - (u32::MAX % 1_000_000) {
            return Ok(format!("{:06}", n % 1_000_000));
        }
    }
}

fn code_hash(user_id: Uuid, code: &str) -> String {
    super::workspaces::hash_token(&format!("{user_id}:{code}"))
}

/// Makes a new sign-up code (the older ones stop working) and emails it.
async fn send_code(state: &AppState, user_id: Uuid, to: &str) -> AppResult<()> {
    let code = six_digits()?;
    let mut tx = state.db.begin().await?;
    sqlx::query("update email_codes set expires_at = least(expires_at, now()) where user_id = $1 and purpose = 'verify' and used_at is null").bind(user_id).execute(&mut *tx).await?;
    sqlx::query("insert into email_codes (id, user_id, purpose, code_hash, expires_at) values ($1, $2, 'verify', $3, now() + interval '10 minutes')")
        .bind(Uuid::now_v7())
        .bind(user_id)
        .bind(code_hash(user_id, &code))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let mail = crate::email::templates::verify(to, &code, &format!("{}/verify", web(state)));
    state.mailer.send(&state.db, mail).await.map_err(|e| AppError::Internal(format!("could not send the code: {e}")))
}

#[derive(Deserialize)]
pub struct VerifyEmailRequest {
    code: String,
}

/// The most wrong codes one code takes before it stops working.
const CODE_TRIES: i32 = 5;

/// POST /auth/verify-email {code}: checks the newest code; on a match the
/// account's email is verified.
pub async fn verify_email(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<VerifyEmailRequest>) -> AppResult<Json<serde_json::Value>> {
    use axum::http::StatusCode;
    let auth = super::perm::authed(&state, &headers).await?;
    let verified: bool = sqlx::query_scalar("select email_verified_at is not null from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    if verified {
        return Ok(Json(serde_json::json!({ "verified": true })));
    }
    let code: String = b.code.chars().filter(char::is_ascii_digit).collect();
    let row = sqlx::query("select id, code_hash, attempts, expires_at > now() as live from email_codes where user_id = $1 and purpose = 'verify' and used_at is null order by created_at desc limit 1")
        .bind(auth.user_id)
        .fetch_optional(&state.db)
        .await?;
    let Some(row) = row else { return Err(said(StatusCode::BAD_REQUEST, "expired", "That code has expired. Resend for a new one.")) };
    let id: Uuid = row.try_get("id")?;
    if !row.try_get::<bool, _>("live")? {
        return Err(said(StatusCode::BAD_REQUEST, "expired", "That code has expired. Resend for a new one."));
    }
    if row.try_get::<i32, _>("attempts")? >= CODE_TRIES {
        return Err(said(StatusCode::TOO_MANY_REQUESTS, "too_many", "Too many wrong tries. Resend for a new code."));
    }
    let want: String = row.try_get("code_hash")?;
    // Both sides are hashes of the same length; compare without leaking where they differ.
    let got = code_hash(auth.user_id, &code);
    let same = want.len() == got.len() && want.bytes().zip(got.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0;
    if code.len() != 6 || !same {
        sqlx::query("update email_codes set attempts = attempts + 1 where id = $1").bind(id).execute(&state.db).await?;
        audit::write(&state.db, Audit::person(auth.user_id, "auth.sign_in_failed").failed().after(serde_json::json!({ "why": "wrong email code" })).req(&headers)).await?;
        return Err(said(StatusCode::BAD_REQUEST, "wrong_code", "That code doesn't match. Check the latest email, or resend."));
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("update email_codes set used_at = now() where id = $1").bind(id).execute(&mut *tx).await?;
    sqlx::query("update users set email_verified_at = now() where id = $1").bind(auth.user_id).execute(&mut *tx).await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "auth.email_verified").req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(serde_json::json!({ "verified": true })))
}

/// POST /auth/verify-email/resend: a fresh code, at most every 30 seconds
/// (the page's countdown).
pub async fn resend_code(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<serde_json::Value>> {
    let auth = super::perm::authed(&state, &headers).await?;
    let row = sqlx::query(
        "select u.email, u.email_verified_at is not null as verified,
                (select extract(epoch from now() - max(c.created_at))::float8 from email_codes c where c.user_id = u.id and c.purpose = 'verify') as since
           from users u where u.id = $1",
    )
    .bind(auth.user_id)
    .fetch_one(&state.db)
    .await?;
    if row.try_get::<bool, _>("verified")? {
        return Ok(Json(serde_json::json!({ "verified": true })));
    }
    let since: Option<f64> = row.try_get("since")?;
    if let Some(s) = since.filter(|s| *s < 30.0) {
        let wait = (30.0 - s).ceil() as i64;
        return Err(AppError::Detail(axum::http::StatusCode::TOO_MANY_REQUESTS, "wait", format!("Wait {wait} seconds for a new code."), serde_json::json!({ "wait": wait })));
    }
    send_code(&state, auth.user_id, &row.try_get::<String, _>("email")?).await?;
    Ok(Json(serde_json::json!({ "sent": true })))
}

#[derive(Deserialize)]
pub struct ResetRequest {
    email: String,
}

/// POST /auth/password-reset {email}: the same answer whether or not the
/// account exists. An account that has one gets a link that works once,
/// for 30 minutes. One link per address every 30 seconds, and 20 an hour
/// from one network address.
pub async fn password_reset(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<ResetRequest>) -> AppResult<Json<serde_json::Value>> {
    validate_email(&b.email)?;
    let ip = super::session::client_ip(&headers).map(|i| i.to_string());
    let row = sqlx::query(
        "select u.id, u.email,
                exists (select 1 from password_resets r where r.user_id = u.id and r.created_at > now() - interval '30 seconds') as recent,
                (select count(*) from password_resets r where $2::inet is not null and r.ip = $2::inet and r.created_at > now() - interval '1 hour') as from_ip
           from users u where u.email = lower($1) and not u.is_service",
    )
    .bind(b.email.trim())
    .bind(ip.as_deref())
    .fetch_optional(&state.db)
    .await?;
    if let Some(r) = row {
        let recent: bool = r.try_get("recent")?;
        let from_ip: i64 = r.try_get("from_ip")?;
        if !recent && from_ip < 20 {
            let uid: Uuid = r.try_get("id")?;
            let token = super::workspaces::random_token()?;
            sqlx::query("insert into password_resets (id, user_id, token_hash, expires_at, ip) values ($1, $2, $3, now() + interval '30 minutes', $4::inet)")
                .bind(Uuid::now_v7())
                .bind(uid)
                .bind(super::workspaces::hash_token(&token))
                .bind(ip.as_deref())
                .execute(&state.db)
                .await?;
            let mail = crate::email::templates::password_reset(&r.try_get::<String, _>("email")?, &format!("{}/reset?token={token}", web(&state)));
            state.mailer.send(&state.db, mail).await.map_err(|e| AppError::Internal(format!("could not send the link: {e}")))?;
            audit::write(&state.db, Audit::person(uid, "auth.password_reset_requested").req(&headers)).await?;
        }
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct ResetConfirm {
    token: String,
    password: String,
}

/// POST /auth/password-reset/confirm {token, password}: sets the new
/// password, uses up the link, signs out every other session and signs in
/// here. The account's owner gets an email about it.
pub async fn password_reset_confirm(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<ResetConfirm>) -> AppResult<(HeaderMap, Json<AuthResponse>)> {
    use axum::http::StatusCode;
    if b.password.len() < 12 {
        return Err(said(StatusCode::BAD_REQUEST, "weak", "Use at least 12 characters."));
    }
    let hash = hash_password(&b.password)?;
    let mut tx = state.db.begin().await?;
    let uid: Option<Uuid> = sqlx::query_scalar("update password_resets set used_at = now() where token_hash = $1 and used_at is null and expires_at > now() returning user_id")
        .bind(super::workspaces::hash_token(b.token.trim()))
        .fetch_optional(&mut *tx)
        .await?;
    let Some(uid) = uid else { return Err(said(StatusCode::BAD_REQUEST, "expired", "This link has expired or was already used. Ask for a new one.")) };
    // Any other link for the account stops working too.
    sqlx::query("update password_resets set used_at = now() where user_id = $1 and used_at is null").bind(uid).execute(&mut *tx).await?;
    // Opening the link proves the email, so it's verified now as well.
    let row = sqlx::query("update users set password_hash = $2, email_verified_at = coalesce(email_verified_at, now()) where id = $1 returning id, email, display_name, avatar_url, password_hash")
        .bind(uid)
        .bind(hash)
        .fetch_one(&mut *tx)
        .await?;
    audit::write(&mut *tx, Audit::person(uid, "auth.password_reset").req(&headers)).await?;
    tx.commit().await?;
    super::session::revoke_all(&state, uid, None).await?;
    let user = user_from_row(row)?;
    let to = user.email.clone();
    let out = issue_auth_response(&state, user, &headers, "password").await?;
    let mail = crate::email::templates::password_changed(&to, &format!("{}/settings?section=account", web(&state)));
    if let Err(err) = state.mailer.send(&state.db, mail).await {
        tracing::warn!("could not send the password-changed email: {err}");
    }
    Ok(out)
}

/// Emails the person when a sign-in comes from a device they haven't used
/// before (not on their very first sign-in).
async fn new_device_alert(state: &AppState, user_id: Uuid, sid: Uuid, to: &str, agent: Option<String>, ip: Option<std::net::IpAddr>, method: &str) -> AppResult<()> {
    let earlier: Vec<Option<String>> = sqlx::query_scalar("select user_agent from auth_sessions where user_id = $1 and id <> $2 order by created_at desc limit 50")
        .bind(user_id)
        .bind(sid)
        .fetch_all(&state.db)
        .await?;
    if earlier.is_empty() {
        return Ok(());
    }
    let device = super::session::device(agent.as_deref());
    if earlier.iter().any(|a| super::session::device(a.as_deref()) == device) {
        return Ok(());
    }
    // A device they confirmed ("Yes, it was me") isn't asked about again.
    let trusted: bool = sqlx::query_scalar("select exists(select 1 from trusted_devices where user_id = $1 and device = $2)").bind(user_id).bind(&device).fetch_one(&state.db).await?;
    if trusted {
        return Ok(());
    }
    let method = match method {
        "google" => "Google",
        "github" => "GitHub",
        "oidc" => "Single sign-on",
        _ => "A password",
    };
    let when = Utc::now().format("%B %-d at %H:%M UTC").to_string();
    let ip = ip.map(|i| i.to_string()).unwrap_or_else(|| "Unknown".into());
    let link = format!("{}/settings?section=account", web(state));
    let (not_me, was_me) = super::notices::device_links(state, user_id, sid, &device).map_err(|e| AppError::Internal(e.to_string()))?;
    let mail = crate::email::templates::device(&crate::email::templates::Device { to, device: &device, ip: &ip, when: &when, method, settings_link: &link, not_me_link: &not_me, was_me_link: &was_me });
    state.mailer.send(&state.db, mail).await.map_err(|e| AppError::Internal(e.to_string()))
}

/// Clears used and old codes and reset links every hour.
pub fn spawn_jobs(db: sqlx::PgPool) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(3600));
        loop {
            tick.tick().await;
            let a = sqlx::query("delete from email_codes where expires_at < now() - interval '1 day'").execute(&db).await;
            let b = sqlx::query("delete from password_resets where expires_at < now() - interval '1 day'").execute(&db).await;
            let c = sqlx::query("delete from webauthn_challenges where expires_at < now()").execute(&db).await;
            if let Err(err) = a.and(b).and(c) {
                tracing::warn!("could not clear old codes: {err}");
            }
        }
    });
}


fn ticket_sig(state: &AppState, user: Uuid, exp: i64) -> String {
    let mut mac = HmacSha256::new_from_slice(state.config.jwt_secret.as_bytes()).expect("any key length");
    mac.update(format!("two-step:{user}:{exp}").as_bytes());
    Base64UrlUnpadded::encode_string(&mac.finalize().into_bytes())
}

#[derive(Deserialize)]
pub struct TwoStepLogin {
    ticket: String,
    code: String,
}

/// POST /auth/login/two-step {ticket, code}: the second step of a password
/// sign-in, with a code from the app or a recovery code.
pub async fn login_two_step(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<TwoStepLogin>) -> AppResult<(HeaderMap, Json<AuthResponse>)> {
    let mut parts = b.ticket.splitn(3, '.');
    let (Some(uid), Some(exp), Some(sig)) = (parts.next(), parts.next(), parts.next()) else { return Err(AppError::Unauthorized) };
    let (Ok(uid), Ok(exp)) = (uid.parse::<Uuid>(), exp.parse::<i64>()) else { return Err(AppError::Unauthorized) };
    let want = ticket_sig(&state, uid, exp);
    let same = want.len() == sig.len() && want.bytes().zip(sig.bytes()).fold(0u8, |a, (x, y)| a | (x ^ y)) == 0;
    if !same || exp < Utc::now().timestamp() {
        return Err(said(axum::http::StatusCode::UNAUTHORIZED, "expired", "That took too long. Sign in again."));
    }
    if !super::security::check_code(&state.db, uid, &b.code).await? {
        audit::write(&state.db, Audit::person(uid, "auth.sign_in_failed").failed().after(serde_json::json!({ "why": "wrong two-step code" })).req(&headers)).await?;
        return Err(said(axum::http::StatusCode::UNAUTHORIZED, "wrong_code", "That code doesn't match. Try the newest one."));
    }
    let row = sqlx::query("select id, email, display_name, avatar_url, password_hash from users where id = $1").bind(uid).fetch_one(&state.db).await?;
    let out = issue_auth_response(&state, user_from_row(row)?, &headers, "password").await?;
    audit::write(&state.db, Audit::person(uid, "auth.signed_in").after(serde_json::json!({ "method": "password", "twoStep": true })).req(&headers)).await?;
    Ok(out)
}


/// A session for someone a passkey just vouched for (it verified the
/// person on the device, so it stands in for password and code).
pub(crate) async fn passkey_session(state: &AppState, headers: &HeaderMap, user_id: Uuid) -> AppResult<(HeaderMap, Json<AuthResponse>)> {
    let row = sqlx::query("select id, email, display_name, avatar_url, password_hash from users where id = $1").bind(user_id).fetch_one(&state.db).await?;
    let out = issue_auth_response(state, user_from_row(row)?, headers, "passkey").await?;
    audit::write(&state.db, Audit::person(user_id, "auth.signed_in").after(serde_json::json!({ "method": "passkey" })).req(headers)).await?;
    Ok(out)
}

/// Signs in someone their company's identity provider vouched for: the
/// account for that email (made, verified, if it's new), a session marked
/// single sign-on, and the web app's landing link.
pub(crate) async fn sso_session(state: &AppState, headers: &HeaderMap, email: &str, name: Option<&str>, workspace_id: Uuid) -> AppResult<String> {
    let row = sqlx::query(
        "insert into users (id, email, display_name, email_verified_at) values ($1, lower($2), $3, now())
         on conflict (email) do update set email_verified_at = coalesce(users.email_verified_at, now())
         returning id, email, display_name, avatar_url, password_hash",
    )
    .bind(Uuid::now_v7())
    .bind(email.trim())
    .bind(name.map(str::trim).filter(|n| !n.is_empty()))
    .fetch_one(&state.db)
    .await?;
    let user = user_from_row(row)?;
    let id = user.id;
    let auth = issue_bearer_token(state, user, Some(headers), "oidc").await?;
    audit::write(&state.db, Audit::person(id, "auth.signed_in").workspace(workspace_id).after(serde_json::json!({ "method": "oidc" })).req(headers)).await?;
    Ok(web_callback(state, &auth))
}

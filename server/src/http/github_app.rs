//! Connecting GitHub through a GitHub App, the way Codex does it: the user
//! installs the app on the repositories they choose, and the server works
//! with short-lived installation tokens it mints itself. Nobody pastes a
//! token, and access ends when they uninstall the app or remove a repo.
//!
//! Flow: `GET /integrations/github/connect` returns GitHub's authorize URL,
//! with the signed-in user in its `state`, signed with the server's secret.
//! GitHub sends the browser back to `/auth/oauth/github/callback` with a
//! code, and that on to the web app, which finishes signed in with `POST
//! /integrations/github/finish`. The server trades the code for a user token,
//! asks GitHub which installations of this app the user can reach (an
//! `installation_id` in a URL can be forged), and keeps them, with the token
//! sealed. With no installation yet, the browser goes on to install the app;
//! GitHub then returns the same way.
//!
//! A person can link as many GitHub accounts and organisations as they like:
//! one `oauth_accounts` row each. Work on a repository goes through the
//! installation in its owner's account ([`pick`]).

use std::{collections::HashMap, sync::Mutex, time::Duration};

use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, HeaderValue, header},
    response::Redirect,
};
use base64ct::{Base64, Base64UrlUnpadded, Encoding};
use chrono::Utc;
use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::Sha256;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

const LINK_COOKIE: &str = "lovecode_gh_link";
pub(crate) use crate::agent::github::{API_BASE as API, WEB_BASE as WEB};

pub(crate) fn http() -> &'static reqwest::Client {
    static CLIENT: std::sync::LazyLock<reqwest::Client> = std::sync::LazyLock::new(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .user_agent("lovecode")
            .build()
            .expect("building GitHub HTTP client")
    });
    &CLIENT
}

/// The GitHub App's settings, when all of them are configured.
pub struct AppConfig {
    pub app_id: String,
    /// The app's name in GitHub's addresses, as the server was told. GitHub's
    /// own word comes first ([`slug`]): renaming the app changes it.
    slug: Option<String>,
    pub client_id: String,
    pub client_secret: String,
    key: aws_lc_rs::signature::RsaKeyPair,
}

pub fn app_config() -> Option<&'static AppConfig> {
    static CONFIG: std::sync::LazyLock<Option<AppConfig>> = std::sync::LazyLock::new(|| {
        let var = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
        let (app_id, client_id, client_secret, pem) = (
            var("LOVECODE_GITHUB_APP_ID")?,
            var("GITHUB_CLIENT_ID")?,
            var("GITHUB_CLIENT_SECRET")?,
            var("LOVECODE_GITHUB_APP_PRIVATE_KEY")?,
        );
        match parse_private_key(&pem) {
            Ok(key) => Some(AppConfig { app_id, slug: var("LOVECODE_GITHUB_APP_SLUG"), client_id, client_secret, key }),
            Err(err) => {
                tracing::error!(error = %err, "LOVECODE_GITHUB_APP_PRIVATE_KEY could not be read; GitHub App disabled");
                None
            }
        }
    });
    CONFIG.as_ref()
}

/// GitHub hands out PKCS#1 PEM keys ("RSA PRIVATE KEY"); PKCS#8 also works.
/// Escaped newlines are accepted, for keys stored on one line, and so is
/// the whole PEM base64-encoded.
fn parse_private_key(pem: &str) -> Result<aws_lc_rs::signature::RsaKeyPair, String> {
    // Also accepted base64-encoded whole, which is how the deploy passes it
    // (an environment file can't hold a multi-line value).
    let pem = if pem.contains("-----BEGIN") {
        pem.to_owned()
    } else {
        String::from_utf8(Base64::decode_vec(pem.trim()).map_err(|_| "not a PEM key".to_owned())?).map_err(|_| "not a PEM key".to_owned())?
    };
    let pem = pem.replace("\\n", "\n");
    let body: String = pem.lines().filter(|l| !l.starts_with("-----")).map(str::trim).collect();
    let der = Base64::decode_vec(&body).map_err(|_| "not base64 PEM".to_owned())?;
    if pem.contains("BEGIN RSA PRIVATE KEY") {
        aws_lc_rs::signature::RsaKeyPair::from_der(&der).map_err(|e| e.to_string())
    } else {
        aws_lc_rs::signature::RsaKeyPair::from_pkcs8(&der).map_err(|e| e.to_string())
    }
}

/// A JWT that authenticates as the app itself (RS256, at most 10 minutes).
fn app_jwt(cfg: &AppConfig) -> AppResult<String> {
    let now = Utc::now().timestamp();
    let header = Base64UrlUnpadded::encode_string(br#"{"alg":"RS256","typ":"JWT"}"#);
    // Backdated a minute for clock drift, as GitHub recommends.
    let claims = json!({ "iat": now - 60, "exp": now + 540, "iss": cfg.app_id });
    let claims = Base64UrlUnpadded::encode_string(claims.to_string().as_bytes());
    let signing_input = format!("{header}.{claims}");
    let mut sig = vec![0u8; cfg.key.public_modulus_len()];
    cfg.key
        .sign(
            &aws_lc_rs::signature::RSA_PKCS1_SHA256,
            &aws_lc_rs::rand::SystemRandom::new(),
            signing_input.as_bytes(),
            &mut sig,
        )
        .map_err(|_| AppError::Internal("signing GitHub App token".into()))?;
    Ok(format!("{signing_input}.{}", Base64UrlUnpadded::encode_string(&sig)))
}

/// An installation token (valid an hour), cached until 5 minutes before it
/// expires so each run doesn't ask GitHub again.
async fn installation_token(cfg: &AppConfig, installation_id: i64) -> AppResult<String> {
    scoped_token(cfg, installation_id, None).await
}

/// An installation token that reaches only one repository (its name, no
/// owner) when `repo` is given: the GitHub API's `repositories` list.
async fn scoped_token(cfg: &AppConfig, installation_id: i64, repo: Option<&str>) -> AppResult<String> {
    static CACHE: std::sync::LazyLock<Mutex<HashMap<(i64, String), (String, i64)>>> =
        std::sync::LazyLock::new(|| Mutex::new(HashMap::new()));
    let now = Utc::now().timestamp();
    let key = (installation_id, repo.unwrap_or("").to_ascii_lowercase());
    if let Some((token, exp)) = CACHE.lock().expect("token cache").get(&key) {
        if *exp - 300 > now {
            return Ok(token.clone());
        }
    }
    let body = match repo {
        Some(r) => json!({ "repositories": [r] }),
        None => json!({}),
    };
    #[derive(Deserialize)]
    struct Minted {
        token: String,
        expires_at: chrono::DateTime<Utc>,
    }
    let resp = http()
        .post(format!("{API}/app/installations/{installation_id}/access_tokens"))
        .header(header::ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .bearer_auth(app_jwt(cfg)?)
        .json(&body)
        .send()
        .await
        .map_err(|e| AppError::ServiceUnavailable(format!("github app token: {e}")))?;
    if !resp.status().is_success() {
        let status = resp.status();
        return Err(AppError::ServiceUnavailable(format!("github app token: GitHub answered {status}")));
    }
    let minted: Minted = resp
        .json()
        .await
        .map_err(|e| AppError::ServiceUnavailable(format!("github app token: {e}")))?;
    CACHE
        .lock()
        .expect("token cache")
        .insert(key, (minted.token.clone(), minted.expires_at.timestamp()));
    Ok(minted.token)
}

/// The app's name in GitHub's addresses, asked of GitHub: it changes when the
/// app is renamed there, and links made with the old one are not found.
async fn slug(cfg: &AppConfig) -> Option<String> {
    static KEPT: tokio::sync::Mutex<Option<(std::time::Instant, String)>> = tokio::sync::Mutex::const_new(None);
    let mut kept = KEPT.lock().await;
    if let Some((_, s)) = kept.as_ref().filter(|(at, _)| at.elapsed() < Duration::from_secs(600)) {
        return Some(s.clone());
    }
    let asked = async { github_get(&app_jwt(cfg)?, "/app").await };
    match tokio::time::timeout(Duration::from_secs(5), asked).await {
        Ok(Ok(v)) => {
            if let Some(s) = v["slug"].as_str() {
                *kept = Some((std::time::Instant::now(), s.to_owned()));
            }
        }
        Ok(Err(e)) => tracing::warn!(error = %e, "could not ask GitHub for the app's name"),
        Err(_) => tracing::warn!("GitHub took too long to say the app's name"),
    }
    kept.as_ref().map(|(_, s)| s.clone()).or_else(|| cfg.slug.clone())
}

/// Where people install the app, or change what it may reach.
async fn install_url(cfg: &AppConfig, signed: Option<&str>) -> AppResult<String> {
    let slug = slug(cfg).await.ok_or_else(|| AppError::ServiceUnavailable("GitHub didn't answer. Try again in a minute.".into()))?;
    let state = signed.map(|s| format!("?state={}", urlencoding::encode(s))).unwrap_or_default();
    Ok(format!("{WEB}/apps/{slug}/installations/new{state}"))
}

/// What GitHub says about an installation, kept for a few minutes. Null: the
/// app isn't there any more. None: GitHub didn't answer.
async fn about(cfg: &AppConfig, installation: i64) -> Option<Value> {
    static KEPT: std::sync::LazyLock<dashmap::DashMap<i64, (std::time::Instant, Value)>> = std::sync::LazyLock::new(Default::default);
    if let Some(k) = KEPT.get(&installation).filter(|k| k.0.elapsed() < Duration::from_secs(300)) {
        return Some(k.1.clone());
    }
    let jwt = app_jwt(cfg).ok()?;
    let asked = http().get(format!("{API}/app/installations/{installation}")).header(header::ACCEPT, "application/vnd.github+json").bearer_auth(jwt).timeout(Duration::from_secs(5)).send().await.ok()?;
    let v: Value = match asked.status().as_u16() {
        200 => asked.json().await.ok()?,
        404 => Value::Null,
        _ => return None,
    };
    KEPT.insert(installation, (std::time::Instant::now(), v.clone()));
    Some(v)
}

/// One GitHub account or organisation a person linked.
#[derive(Clone, Debug)]
pub(crate) struct Linked {
    row: Uuid,
    pub id: i64,
    pub login: String,
    /// Which GitHub person linked it: they share one token.
    person: Option<String>,
}

/// Every account the person linked, the first one first.
pub(crate) async fn linked(db: &PgPool, user_id: Uuid) -> AppResult<Vec<Linked>> {
    if app_config().is_none() {
        return Ok(vec![]);
    }
    let rows = sqlx::query("select id, provider_account_id, scopes, person from oauth_accounts where user_id = $1 and provider = 'github_app' order by created_at, id").bind(user_id).fetch_all(db).await?;
    Ok(rows
        .iter()
        .filter_map(|r| {
            let account: String = r.try_get("provider_account_id").ok()?;
            let scopes: Vec<String> = r.try_get("scopes").unwrap_or_default();
            Some(Linked {
                row: r.try_get("id").ok()?,
                id: account.split(':').next()?.parse().ok()?,
                login: scopes.into_iter().next().unwrap_or_default(),
                person: r.try_get("person").ok().flatten(),
            })
        })
        .collect())
}

/// The account a repository (`owner/name`), or an owner, is in. One nobody
/// linked goes to the first, which may still reach it.
fn pick<'a>(all: &'a [Linked], of: Option<&str>) -> Option<&'a Linked> {
    let owner = of.and_then(|o| o.split('/').next()).unwrap_or_default();
    all.iter().find(|l| l.login.eq_ignore_ascii_case(owner)).or(all.first())
}

/// The token for the user's GitHub work in general: a fresh installation token
/// of their first account when the app is linked, else a token linked the
/// older way (kept so existing accounts keep working). Work on a repository
/// takes [`token_for_repo`]: it can be in another account.
pub async fn token_for_user(state: &AppState, user_id: Uuid) -> AppResult<Option<String>> {
    token_for_account_in(&state.db, user_id, None).await
}

/// The token for work in one account (its name, or a repository in it), for
/// the agent's tools, which have only the database.
pub async fn token_for_account_in(db: &PgPool, user_id: Uuid, of: Option<&str>) -> AppResult<Option<String>> {
    if let (Some(cfg), Some(l)) = (app_config(), pick(&linked(db, user_id).await?, of)) {
        return installation_token(cfg, l.id).await.map(Some);
    }
    let row = sqlx::query(
        "select access_token_ciphertext from oauth_accounts
             where user_id = $1 and provider = 'github' order by updated_at desc limit 1",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;
    Ok(row
        .and_then(|r| r.try_get::<Option<String>, _>("access_token_ciphertext").ok().flatten())
        .filter(|t| !t.is_empty()))
}

/// The token for one task's GitHub work: through the app, it reaches only
/// the task's repository (owner/name); a token linked the older way is
/// what it is.
pub async fn token_for_repo(state: &AppState, user_id: Uuid, repo: &str) -> AppResult<Option<String>> {
    token_for_repo_in(&state.db, user_id, repo).await
}

/// [`token_for_repo`], for the agent's tools, which have only the database.
pub async fn token_for_repo_in(db: &PgPool, user_id: Uuid, repo: &str) -> AppResult<Option<String>> {
    let name = repo.rsplit('/').next().unwrap_or(repo);
    if let (Some(cfg), Some(l)) = (app_config(), pick(&linked(db, user_id).await?, Some(repo))) {
        if !name.is_empty() {
            return scoped_token(cfg, l.id, Some(name)).await.map(Some);
        }
    }
    token_for_account_in(db, user_id, Some(repo)).await
}

/// Whether the user has GitHub linked, and through what.
pub async fn status(state: &AppState, user_id: Uuid) -> AppResult<Value> {
    status_in(&state.db, user_id).await
}

/// [`status`], for the agent's tools, which have only the database.
pub async fn status_in(db: &PgPool, user_id: Uuid) -> AppResult<Value> {
    let configured = app_config().is_some();
    let all = linked(db, user_id).await?;
    if let (Some(cfg), false) = (app_config(), all.is_empty()) {
        let (more, facts) = tokio::join!(install_url(cfg, None), futures::future::join_all(all.iter().map(|l| about(cfg, l.id))));
        let more = more.ok();
        let mut accounts = Vec::new();
        for (l, v) in all.iter().zip(facts) {
            let gone = v.as_ref().is_some_and(Value::is_null);
            let v = v.unwrap_or_default();
            // They renamed the account on GitHub.
            let login = v["account"]["login"].as_str().unwrap_or(&l.login);
            if login != l.login {
                sqlx::query("update oauth_accounts set scopes = $2 where id = $1").bind(l.row).bind(vec![login]).execute(db).await?;
            }
            accounts.push(json!({
                "installationId": l.id, "login": login,
                "organization": v["account"]["type"] == "Organization",
                "avatar": v["account"]["avatar_url"],
                // "all" or "selected": what they chose on GitHub.
                "selection": v["repository_selection"],
                "manageUrl": v["html_url"].as_str().map(str::to_owned).or_else(|| more.clone()),
                "problem": if gone { Some("The app was removed on GitHub.") } else if !v["suspended_at"].is_null() { Some("The app is suspended on GitHub.") } else { None },
            }));
        }
        return Ok(json!({
            "connected": true,
            "app": true,
            // The first account, for places that show one.
            "login": accounts[0]["login"],
            "installationId": accounts[0]["installationId"],
            "manageUrl": if accounts.len() == 1 { accounts[0]["manageUrl"].clone() } else { json!(more) },
            "accounts": accounts,
        }));
    }
    let legacy = sqlx::query_scalar::<_, i64>("select count(*) from oauth_accounts where user_id = $1 and provider = 'github'")
        .bind(user_id)
        .fetch_one(db)
        .await?;
    Ok(json!({ "connected": legacy > 0, "app": configured, "accounts": [] }))
}

/// Forgets one linked account, or all of them. Gives the names of those left
/// out; nothing changes on GitHub.
pub async fn unlink(db: &PgPool, user_id: Uuid, installation: Option<i64>) -> AppResult<Vec<String>> {
    let gone: Vec<Vec<String>> = match installation {
        Some(i) => sqlx::query_scalar("delete from oauth_accounts where user_id = $1 and provider = 'github_app' and provider_account_id = $2 returning scopes").bind(user_id).bind(format!("{i}:{user_id}")).fetch_all(db).await?,
        None => sqlx::query_scalar("delete from oauth_accounts where user_id = $1 and provider in ('github', 'github_app') returning scopes").bind(user_id).fetch_all(db).await?,
    };
    super::repo_list::forget(user_id);
    Ok(gone.into_iter().filter_map(|s| s.into_iter().next()).collect())
}

#[derive(Serialize, Deserialize)]
struct LinkState {
    /// Who is linking GitHub; empty when GitHub is being used to sign in.
    #[serde(default)]
    user_id: Option<Uuid>,
    exp: i64,
    nonce: String,
    /// The page they started from.
    #[serde(default)]
    back: Option<String>,
    /// They have GitHub and are adding another account.
    #[serde(default)]
    add: bool,
}

pub(super) fn sign(secret: &str, payload: &[u8]) -> AppResult<String> {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).map_err(|_| AppError::Internal("internal error".into()))?;
    mac.update(payload);
    Ok(Base64UrlUnpadded::encode_string(&mac.finalize().into_bytes()))
}

fn encode_state(secret: &str, user_id: Option<Uuid>, back: Option<String>, add: bool) -> AppResult<String> {
    let payload = LinkState {
        user_id,
        // Installing the app can take a few minutes of choosing repositories.
        exp: Utc::now().timestamp() + 30 * 60,
        nonce: Uuid::new_v4().simple().to_string(),
        back,
        add,
    };
    let json = serde_json::to_vec(&payload).map_err(|_| AppError::Internal("internal error".into()))?;
    let b64 = Base64UrlUnpadded::encode_string(&json);
    Ok(format!("{b64}.{}", sign(secret, b64.as_bytes())?))
}

fn decode_state(secret: &str, raw: &str) -> Option<LinkState> {
    let (b64, sig) = raw.split_once('.')?;
    if sign(secret, b64.as_bytes()).ok()? != sig {
        return None;
    }
    let payload: LinkState = serde_json::from_slice(&Base64UrlUnpadded::decode_vec(b64).ok()?).ok()?;
    (payload.exp >= Utc::now().timestamp()).then_some(payload)
}

fn cookie_value<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(k, _)| *k == name)
        .map(|(_, v)| v)
}

fn link_cookie(value: &str, max_age: i64, secure: bool) -> AppResult<HeaderValue> {
    let secure = if secure { "; Secure" } else { "" };
    format!("{LINK_COOKIE}={value}; HttpOnly; SameSite=Lax; Path=/auth/oauth/github; Max-Age={max_age}{secure}")
        .parse()
        .map_err(|_| AppError::Internal("internal error".into()))
}

fn not_configured() -> AppError {
    AppError::ServiceUnavailable("the GitHub App is not set up on this server".into())
}

/// Where to send the browser to link GitHub to `user_id`'s account, and the
/// page to come back to.
pub fn start(state: &AppState, user_id: Uuid, back: Option<String>, add: bool) -> AppResult<String> {
    let back = back.filter(|b| b.starts_with('/') && !b.starts_with("//") && !b.contains('\\') && b.len() < 500);
    authorize(state, &encode_state(&state.config.jwt_secret, Some(user_id), back, add)?, add)
}

/// GET /auth/oauth/github/login: sign in, or sign up, with GitHub. The cookie
/// ties GitHub's answer to this browser, as nobody is signed in yet.
pub async fn login(State(state): State<AppState>) -> AppResult<(HeaderMap, Redirect)> {
    let signed = encode_state(&state.config.jwt_secret, None, None, false)?;
    let mut headers = HeaderMap::new();
    headers.insert(header::SET_COOKIE, link_cookie(&signed, 30 * 60, state.config.cookie_secure)?);
    Ok((headers, Redirect::temporary(&authorize(&state, &signed, false)?)))
}

fn authorize(state: &AppState, signed: &str, choose: bool) -> AppResult<String> {
    let cfg = app_config().ok_or_else(not_configured)?;
    let redirect = format!("{}/auth/oauth/github/callback", state.config.oauth_redirect_base.trim_end_matches('/'));
    let mut url = reqwest::Url::parse_with_params(
        &format!("{WEB}/login/oauth/authorize"),
        &[("client_id", cfg.client_id.as_str()), ("redirect_uri", redirect.as_str()), ("state", signed)],
    )
    .map_err(|_| AppError::Internal("internal error".into()))?;
    if choose {
        // Otherwise GitHub goes on with whoever is signed in there.
        url.query_pairs_mut().append_pair("prompt", "select_account");
    }
    Ok(url.to_string())
}

#[derive(Deserialize)]
pub struct ConnectQuery {
    #[serde(default)]
    back: Option<String>,
    /// Adding another account to the ones they have.
    #[serde(default)]
    add: bool,
}

/// GET /integrations/github/connect
pub async fn connect_url(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<ConnectQuery>) -> AppResult<Json<Value>> {
    let user_id = super::perm::authed(&state, &headers).await?.user_id;
    Ok(Json(json!({ "url": start(&state, user_id, q.back, q.add)? })))
}

#[derive(Deserialize)]
pub struct CallbackQuery {
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    state: Option<String>,
    #[serde(default)]
    installation_id: Option<String>,
}

#[derive(Deserialize)]
struct Exchanged {
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_in: Option<i64>,
}

async fn exchange(cfg: &AppConfig, code: &str) -> AppResult<Exchanged> {
    http()
        .post(format!("{WEB}/login/oauth/access_token"))
        .header(header::ACCEPT, "application/json")
        .form(&[("client_id", cfg.client_id.as_str()), ("client_secret", cfg.client_secret.as_str()), ("code", code)])
        .send()
        .await
        .map_err(|e| AppError::ServiceUnavailable(format!("github oauth: {e}")))?
        .json()
        .await
        .map_err(|e| AppError::ServiceUnavailable(format!("github oauth: {e}")))
}

/// GET /auth/oauth/github/callback
///
/// Linking GitHub to an account is finished by the web app, signed in
/// ([`finish`]): a cookie wouldn't come back where the web app and the API
/// have different host names. Signing in with GitHub is finished here.
pub async fn callback(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<CallbackQuery>,
) -> AppResult<(HeaderMap, Redirect)> {
    let web = state.config.web_origin.trim_end_matches('/').to_owned();
    let cookie = cookie_value(&headers, LINK_COOKIE);
    // GitHub sends no state back when the app is installed from its own page.
    let raw = query.state.as_deref().or(cookie);
    let signing_in = raw.and_then(|r| decode_state(&state.config.jwt_secret, r)).is_some_and(|s| s.user_id.is_none());
    if !signing_in {
        let e = |s: &Option<String>| urlencoding::encode(s.as_deref().unwrap_or_default()).into_owned();
        let to = format!("{web}/connected/github#code={}&state={}&installation={}", e(&query.code), e(&query.state), e(&query.installation_id));
        return Ok((HeaderMap::new(), Redirect::temporary(&to)));
    }
    let done = |to: &str| -> AppResult<(HeaderMap, Redirect)> {
        let mut h = HeaderMap::new();
        h.insert(header::SET_COOKIE, link_cookie("", 0, state.config.cookie_secure)?);
        Ok((h, Redirect::temporary(to)))
    };
    let failed = format!("{web}/login?github=error");
    // The cookie proves this browser started it.
    if cookie.is_none() || cookie != raw {
        return done(&failed);
    }
    let (Some(cfg), Some(code)) = (app_config(), query.code.as_deref()) else { return done(&failed) };
    let got = exchange(cfg, code).await?;
    let Some(user_token) = got.access_token.clone() else { return done(&failed) };

    // Find or make the account first, then link the app's installation to
    // it if there is one.
    let me: Value = github_get(&user_token, "/user").await?;
    let (Some(id), Some(login)) = (me.get("id").and_then(Value::as_i64), me.get("login").and_then(Value::as_str)) else { return done(&failed) };
    // Only an address GitHub has verified, and only when the app may
    // read it; otherwise GitHub's private no-reply address.
    let email = github_get(&user_token, "/user/emails").await.ok().and_then(|v: Value| {
        v.as_array()?
            .iter()
            .find(|e| e["primary"].as_bool() == Some(true) && e["verified"].as_bool() == Some(true))
            .and_then(|e| e["email"].as_str().map(str::to_owned))
    });
    let signed_in = super::auth::github_sign_in(
        &state,
        &headers,
        id,
        login,
        me.get("name").and_then(Value::as_str),
        me.get("avatar_url").and_then(Value::as_str),
        email.as_deref(),
    )
    .await?;
    let Some((user_id, url)) = signed_in else { return done(&format!("{web}/login?github=exists")) };
    // With the app not installed yet, they connect it from the chat. Signing
    // in never brings back an account they took out.
    link(&state, &headers, user_id, &got, &id.to_string(), None, false).await?;
    done(&url)
}

#[derive(Deserialize)]
pub struct Finish {
    #[serde(default)]
    code: String,
    #[serde(default)]
    state: String,
    #[serde(default)]
    installation: String,
}

/// POST /integrations/github/finish. Only the person who started it can
/// finish it, so nobody can be led into working with someone else's GitHub.
pub async fn finish(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<Finish>) -> AppResult<Json<Value>> {
    let user_id = super::perm::authed(&state, &headers).await?.user_id;
    let cfg = app_config().ok_or_else(not_configured)?;
    let began = decode_state(&state.config.jwt_secret, &b.state)
        .filter(|s| s.user_id == Some(user_id))
        .ok_or_else(|| AppError::BadRequest("This connection wasn't started here, or it took too long. Start it once more.".into()))?;
    if b.code.is_empty() {
        return Err(AppError::BadRequest("GitHub wasn't connected. Start it once more.".into()));
    }
    let got = exchange(cfg, &b.code).await?;
    let Some(user_token) = &got.access_token else {
        return Err(AppError::BadRequest("GitHub didn't accept this. Start it once more.".into()));
    };
    // The app may not be allowed to read addresses; then nothing changes.
    if let Ok(v) = github_get(user_token, "/user/emails").await {
        let verified: Vec<String> = v.as_array().into_iter().flatten().filter(|e| e["verified"].as_bool() == Some(true)).filter_map(|e| e["email"].as_str().map(str::to_owned)).collect();
        super::auth::confirm_by_github(&state.db, user_id, &verified).await?;
    }
    let person = github_get(user_token, "/user").await?["id"].as_i64().unwrap_or_default().to_string();
    let wanted: Option<i64> = b.installation.parse().ok();
    let back = began.back.unwrap_or_else(|| "/chat".into());
    let done = link(&state, &headers, user_id, &got, &person, wanted, true).await?;
    // Not installed yet, or nothing new to add: they install it in an account,
    // and GitHub comes back once more.
    if done.added.is_empty() && (done.had.is_empty() || (began.add && wanted.is_none())) {
        return Ok(Json(json!({ "back": back, "already": done.had, "install": install_url(cfg, Some(&b.state)).await? })));
    }
    Ok(Json(json!({ "back": back, "login": done.added.first().or(done.had.first()), "added": done.added, "already": done.had })))
}

/// What came of linking: the accounts that are new, and the ones they had.
#[derive(Default)]
struct Done {
    added: Vec<String>,
    had: Vec<String>,
}

/// Which installations to add, of those GitHub says this person reaches:
/// the one they just installed, or else every one they haven't got.
fn to_add(list: &[(i64, String)], before: &[i64], wanted: Option<i64>, more: bool) -> Vec<(i64, String)> {
    if !before.is_empty() && !more {
        return vec![];
    }
    let wanted = wanted.filter(|w| !before.is_empty() && list.iter().any(|(id, _)| id == w));
    list.iter().filter(|(id, _)| !before.contains(id) && wanted.is_none_or(|w| w == *id)).cloned().collect()
}

/// Keeps the installations of the app that this GitHub person reaches, next to
/// the ones linked before. `more`: they asked for it, and didn't just sign in.
async fn link(state: &AppState, headers: &HeaderMap, user_id: Uuid, got: &Exchanged, person: &str, wanted: Option<i64>, more: bool) -> AppResult<Done> {
    let user_token = got.access_token.as_deref().unwrap_or_default();
    // Only installations GitHub says this user can reach count.
    let installs = github_get(user_token, "/user/installations?per_page=100").await?;
    let list: Vec<(i64, String)> = installs["installations"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|i| Some((i["id"].as_i64()?, i["account"]["login"].as_str().unwrap_or_default().to_owned())))
        .collect();
    let before = linked(&state.db, user_id).await?;
    let ids: Vec<i64> = before.iter().map(|l| l.id).collect();
    let add = to_add(&list, &ids, wanted, more);
    let had: Vec<String> = list.iter().filter(|(id, _)| ids.contains(id)).map(|(_, l)| l.clone()).collect();

    // The person's own GitHub token, sealed: it makes repositories in their
    // account, and lets them take one away from the app from Settings.
    let access = crate::tools::encrypt_token(user_token).ok();
    let refresh = got.refresh_token.as_deref().and_then(|t| crate::tools::encrypt_token(t).ok());
    let expires = got.expires_in.map(|s| Utc::now() + chrono::Duration::seconds(s));
    let mut tx = state.db.begin().await?;
    for l in &before {
        let here = list.iter().any(|(id, _)| *id == l.id);
        if l.person.as_deref() == Some(person) && !here {
            // They don't reach it any more, or the app was removed there.
            sqlx::query("delete from oauth_accounts where id = $1").bind(l.row).execute(&mut *tx).await?;
        } else if here && l.person.as_deref().is_none_or(|p| p == person) {
            sqlx::query("update oauth_accounts set person = $2, access_token_ciphertext = $3, refresh_token_ciphertext = $4, expires_at = $5, updated_at = now() where id = $1")
                .bind(l.row)
                .bind(person)
                .bind(&access)
                .bind(&refresh)
                .bind(expires)
                .execute(&mut *tx)
                .await?;
        }
    }
    if !list.is_empty() {
        // A token from before the app does less than the app.
        sqlx::query("delete from oauth_accounts where user_id = $1 and provider = 'github'").bind(user_id).execute(&mut *tx).await?;
    }
    for (installation, login) in &add {
        sqlx::query(
            "insert into oauth_accounts (id, user_id, provider, provider_account_id, scopes, person, access_token_ciphertext, refresh_token_ciphertext, expires_at)
                 values ($1, $2, 'github_app', $3, $4, $5, $6, $7, $8)
                 on conflict (provider, provider_account_id) do nothing",
        )
        .bind(Uuid::now_v7())
        .bind(user_id)
        // With the user in it, so two people on one organisation's install
        // don't overwrite each other.
        .bind(format!("{installation}:{user_id}"))
        .bind(vec![login])
        .bind(person)
        .bind(&access)
        .bind(&refresh)
        .bind(expires)
        .execute(&mut *tx)
        .await?;
        super::audit::write(&mut *tx, super::audit::Audit::person(user_id, "integration.github_connected").target_named("integration", "github").after(json!({ "installation": installation, "login": login })).req(headers)).await?;
    }
    tx.commit().await?;
    super::repo_list::forget(user_id);
    if !list.is_empty() {
        super::run_states::github_back(state, user_id).await;
    }
    Ok(Done { added: add.into_iter().map(|a| a.1).collect(), had })
}

/// Whether the app may make repositories in an account (its name).
pub(crate) async fn may_create(db: &PgPool, user_id: Uuid, owner: &str) -> bool {
    let (Some(cfg), Ok(all)) = (app_config(), linked(db, user_id).await) else { return false };
    let Some(l) = pick(&all, Some(owner)) else { return false };
    about(cfg, l.id).await.is_some_and(|v| v["permissions"]["administration"] == "write")
}

/// The person's own GitHub token for the account `of` is in (an owner, or a
/// repository), refreshed when it has expired: (installation, token). None: they linked before
/// tokens were kept, or the refresh was refused; they connect again.
pub(crate) async fn user_token_in(db: &PgPool, user_id: Uuid, of: Option<&str>) -> AppResult<Option<(i64, String)>> {
    // A refresh token works once: two at the same time would lose the link.
    static ONE: std::sync::LazyLock<dashmap::DashMap<Uuid, std::sync::Arc<tokio::sync::Mutex<()>>>> = std::sync::LazyLock::new(Default::default);
    let Some(cfg) = app_config() else { return Ok(None) };
    let lock = ONE.entry(user_id).or_default().clone();
    let _one = lock.lock().await;
    let all = linked(db, user_id).await?;
    let Some(l) = pick(&all, of) else { return Ok(None) };
    let row = sqlx::query("select access_token_ciphertext, refresh_token_ciphertext, expires_at from oauth_accounts where id = $1")
        .bind(l.row)
        .fetch_optional(db)
        .await?;
    let Some(r) = row else { return Ok(None) };
    let installation = l.id;
    let open = |v: Option<String>| v.and_then(|t| crate::tools::decrypt_token(&t).ok());
    let token = open(r.try_get("access_token_ciphertext")?);
    let expires: Option<chrono::DateTime<Utc>> = r.try_get("expires_at")?;
    if let Some(t) = token.as_ref().filter(|_| expires.is_none_or(|e| e - Utc::now() > chrono::Duration::minutes(2))) {
        return Ok(Some((installation, t.clone())));
    }
    let Some(refresh) = open(r.try_get("refresh_token_ciphertext")?) else { return Ok(None) };
    #[derive(Deserialize)]
    struct Refreshed {
        access_token: Option<String>,
        refresh_token: Option<String>,
        expires_in: Option<i64>,
    }
    let got: Refreshed = http()
        .post(format!("{WEB}/login/oauth/access_token"))
        .header(header::ACCEPT, "application/json")
        .form(&[("client_id", cfg.client_id.as_str()), ("client_secret", cfg.client_secret.as_str()), ("grant_type", "refresh_token"), ("refresh_token", refresh.as_str())])
        .send()
        .await
        .map_err(|e| AppError::ServiceUnavailable(format!("github oauth: {e}")))?
        .json()
        .await
        .map_err(|e| AppError::ServiceUnavailable(format!("github oauth: {e}")))?;
    let Some(fresh) = got.access_token else { return Ok(None) };
    sqlx::query("update oauth_accounts set access_token_ciphertext = $2, refresh_token_ciphertext = coalesce($3, refresh_token_ciphertext), expires_at = $4, updated_at = now() where id = $1 or (user_id = $5 and provider = 'github_app' and person = $6)")
        .bind(l.row)
        .bind(crate::tools::encrypt_token(&fresh).ok())
        .bind(got.refresh_token.as_deref().and_then(|t| crate::tools::encrypt_token(t).ok()))
        .bind(got.expires_in.map(|s| Utc::now() + chrono::Duration::seconds(s)))
        // The same GitHub person's other accounts: the old token is used up.
        .bind(user_id)
        .bind(&l.person)
        .execute(db)
        .await?;
    Ok(Some((installation, fresh)))
}

/// Best-effort: grants a "selected repositories" GitHub App installation access
/// to a newly created repository so immediate reads/pushes succeed seamlessly.
pub(crate) async fn add_repo_to_installation(installation: i64, user_token: &str, repo_id: i64) {
    if installation <= 0 || repo_id <= 0 {
        return;
    }
    let _ = http()
        .put(format!("{API}/user/installations/{installation}/repositories/{repo_id}"))
        .header(header::ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .bearer_auth(user_token)
        .send()
        .await;
}

/// Takes one repository (owner/name) away from the person's installation:
/// GitHub's "remove a repository from an app installation", which needs
/// their own token and an installation set to selected repositories.
pub async fn remove_repo(state: &AppState, user_id: Uuid, repo: &str) -> AppResult<()> {
    let Some(cfg) = app_config() else { return Err(AppError::BadRequest("The GitHub App isn't set up on this server yet.".into())) };
    let Some((installation, token)) = user_token_in(&state.db, user_id, Some(repo)).await? else {
        return Err(AppError::Conflict("Connect GitHub again so we can change the app's repositories for you.".into()));
    };
    // The repository's id, read through the app.
    let app = installation_token(cfg, installation).await?;
    let info: Value = http()
        .get(format!("{API}/repos/{repo}"))
        .header(header::ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .bearer_auth(&app)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| AppError::NotFound(format!("the app can't see {repo}: {e}")))?
        .json()
        .await
        .map_err(|e| AppError::ServiceUnavailable(format!("github: {e}")))?;
    let id = info["id"].as_i64().ok_or_else(|| AppError::NotFound(format!("the app can't see {repo}")))?;
    let resp = http()
        .delete(format!("{API}/user/installations/{installation}/repositories/{id}"))
        .header(header::ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| AppError::ServiceUnavailable(format!("github: {e}")))?;
    match resp.status().as_u16() {
        204 => Ok(()),
        422 => Err(AppError::BadRequest("GitHub only removes repositories when the app is set to Only selected, and keeps at least one. Change it on GitHub.".into())),
        403 | 404 => Err(AppError::Forbidden("GitHub didn't let your account change this installation. An owner of the organisation can.".into())),
        s => Err(AppError::ServiceUnavailable(format!("GitHub answered {s}"))),
    }
}

async fn github_get(user_token: &str, path: &str) -> AppResult<Value> {
    http()
        .get(format!("{API}{path}"))
        .header(header::ACCEPT, "application/vnd.github+json")
        .bearer_auth(user_token)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| AppError::ServiceUnavailable(format!("github: {e}")))?
        .json()
        .await
        .map_err(|e| AppError::ServiceUnavailable(format!("github: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use aws_lc_rs::signature::{KeyPair, RSA_PKCS1_2048_8192_SHA256, UnparsedPublicKey};

    #[test]
    fn signs_an_app_jwt_with_a_github_style_key() {
        // GitHub gives out PKCS#1 PEM keys; make one the same way.
        let out = match std::process::Command::new("openssl").args(["genrsa", "-traditional", "2048"]).output() {
            Ok(o) if o.status.success() => o.stdout,
            _ => return eprintln!("openssl not available; skipping"),
        };
        let pem = String::from_utf8(out).unwrap();
        assert!(pem.contains("BEGIN RSA PRIVATE KEY"));
        // Stored on one line with escaped newlines, as a secret often is.
        let key = parse_private_key(&pem.replace('\n', "\\n")).unwrap();
        assert!(parse_private_key(&Base64::encode_string(pem.as_bytes())).is_ok());
        let public = key.public_key().as_ref().to_vec();
        let cfg = AppConfig { app_id: "123".into(), slug: None, client_id: "c".into(), client_secret: "x".into(), key };
        let jwt = app_jwt(&cfg).unwrap();
        let (input, sig) = jwt.rsplit_once('.').unwrap();
        let sig = Base64UrlUnpadded::decode_vec(sig).unwrap();
        UnparsedPublicKey::new(&RSA_PKCS1_2048_8192_SHA256, &public).verify(input.as_bytes(), &sig).unwrap();
        let claims: Value = serde_json::from_slice(&Base64UrlUnpadded::decode_vec(input.split('.').nth(1).unwrap()).unwrap()).unwrap();
        assert_eq!(claims["iss"], "123");
        assert!(claims["exp"].as_i64().unwrap() - claims["iat"].as_i64().unwrap() <= 600);
    }

    #[test]
    fn link_state_round_trips_and_rejects_tampering() {
        let id = Uuid::now_v7();
        let s = encode_state("secret", Some(id), Some("/projects".into()), true).unwrap();
        let got = decode_state("secret", &s).unwrap();
        assert_eq!((got.user_id, got.back.as_deref(), got.add), (Some(id), Some("/projects"), true));
        // Signing in with GitHub carries no user yet.
        let s2 = encode_state("secret", None, None, false).unwrap();
        assert_eq!(decode_state("secret", &s2).unwrap().user_id, None);
        assert!(decode_state("other", &s).is_none());
        let (b, sig) = s.split_once('.').unwrap();
        assert!(decode_state("secret", &format!("{b}x.{sig}")).is_none());
    }

    #[test]
    fn each_repository_goes_through_its_owners_account() {
        let l = |id, login: &str| Linked { row: Uuid::nil(), id, login: login.into(), person: None };
        let all = [l(1, "asha"), l(2, "Kirana-Labs")];
        assert_eq!(pick(&all, Some("kirana-labs/web")).unwrap().id, 2);
        assert_eq!(pick(&all, Some("kirana-labs")).unwrap().id, 2);
        assert_eq!(pick(&all, Some("someone/else")).unwrap().id, 1);
        assert_eq!(pick(&all, None).unwrap().id, 1);
        assert!(pick(&[], Some("asha/web")).is_none());
    }

    #[test]
    fn connecting_adds_what_is_new_and_signing_in_adds_nothing() {
        let list = [(1, "asha".to_owned()), (2, "kirana".to_owned()), (3, "dukaan".to_owned())];
        let ids = |v: Vec<(i64, String)>| v.into_iter().map(|x| x.0).collect::<Vec<_>>();
        // The first time, everything they reach.
        assert_eq!(ids(to_add(&list, &[], None, false)), [1, 2, 3]);
        assert_eq!(ids(to_add(&list, &[], Some(2), true)), [1, 2, 3]);
        // Later, what they just installed, or what they haven't got.
        assert_eq!(ids(to_add(&list, &[1], Some(2), true)), [2]);
        assert_eq!(ids(to_add(&list, &[1], None, true)), [2, 3]);
        assert_eq!(ids(to_add(&list, &[1, 2, 3], Some(2), true)), [] as [i64; 0]);
        // A number that GitHub doesn't confirm is nobody's.
        assert_eq!(ids(to_add(&list, &[1], Some(99), true)), [2, 3]);
        assert_eq!(ids(to_add(&list, &[1], None, false)), [] as [i64; 0]);
    }
}

//! Publishing an app from here (agent/hosts does the work).
//!
//!   GET    /hosts                               the hosts and which are connected
//!   PUT    /hosts/{host}                        connect: the key is checked with the host, then sealed
//!   DELETE /hosts/{host}?account=…              forget one account's key, or all of that host's; sites stay live
//!   GET    /agent/conversations/{id}/publish    what publishing this task would do, and its last deploy
//!   POST   /agent/conversations/{id}/publish    {host}
//!   PUT    /projects/{id}/hook                  {url}: a deploy hook of any other host
//!   DELETE /projects/{id}/hook
//!   POST   /hosts/vercel/start                  {back}: Vercel's own page to agree on; it comes back to
//!   GET    /auth/oauth/vercel/callback          which hands the answer to our page, and that to
//!   POST   /hosts/vercel/finish                 {code, state}: connects it, without a key to copy
//!   GET    /projects/{id}/domains               its own domains and the records each needs
//!   POST   /projects/{id}/domains               {name}
//!   DELETE /projects/{id}/domains/{name}
//!   PUT    /projects/{id}/address               {address}: on lovecode's hosting
//!   DELETE /projects/{id}/site                  takes it off lovecode's hosting

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::Redirect,
    routing::{delete, get, post, put},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{Row, postgres::PgRow};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    error::{AppError, AppResult},
    github_app, kms,
    perm::{self, Perm, TaskAccess},
    projects,
};
use crate::{
    agent::{hosts, preview},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/hosts", get(list))
        .route("/hosts/custom", get(list_custom).post(create_custom))
        .route("/hosts/custom/{id}", put(update_custom).delete(delete_custom))
        .route("/hosts/{host}", put(connect).delete(disconnect))
        .route("/agent/conversations/{id}/publish", get(show).post(publish))
        .route("/projects/{id}/hook", put(set_hook).delete(delete_hook))
        .route("/hosts/vercel/start", post(vercel_start))
        .route("/hosts/vercel/finish", post(vercel_finish))
        .route("/hosts/netlify/start", post(netlify_start))
        .route("/hosts/netlify/finish", post(netlify_finish))
        .route("/projects/{id}/domains", get(domains).post(add_domain))
        .route("/projects/{id}/domains/{name}", delete(remove_domain))
        .route("/projects/{id}/address", put(set_address))
        .route("/projects/{id}/site", delete(take_down))
}

fn internal(e: impl std::fmt::Display) -> AppError {
    AppError::Internal(e.to_string())
}

fn known(host: &str) -> AppResult<()> {
    if hosts::HOSTS.contains(&host) { Ok(()) } else { Err(AppError::NotFound("no such host".into())) }
}

/// The hosts, without anything of their keys.
async fn all(state: &AppState, workspace: Uuid) -> AppResult<Vec<Value>> {
    let rows = sqlx::query(
        "select i.id, i.host, i.status, i.attention_reason, i.name, i.connected_at, coalesce(u.display_name, u.email) as by
           from host_accounts i left join users u on u.id = i.connected_by where i.workspace_id = $1 and i.token_ciphertext is not null order by i.connected_at, i.id",
    )
    .bind(workspace)
    .fetch_all(&state.db)
    .await?;
    Ok(hosts::HOSTS
        .iter()
        .map(|h| {
            let rows: Vec<_> = rows.iter().filter(|r| r.get::<String, _>("host") == *h).collect();
            let why = |r: &PgRow| (r.get::<String, _>("status") == "attention").then(|| r.get::<Option<String>, _>("attention_reason")).flatten();
            let accounts: Vec<Value> = rows
                .iter()
                .map(|r| {
                    let id: Uuid = r.get("id");
                    json!({
                        "id": id, "name": r.get::<String, _>("name"), "by": r.get::<Option<String>, _>("by"),
                        "at": r.get::<chrono::DateTime<chrono::Utc>, _>("connected_at"), "attention": why(r),
                        // What stands for it where a project is published.
                        "target": if rows.len() == 1 { (*h).to_owned() } else { format!("{h}:{id}") },
                    })
                })
                .collect();
            let r = rows.first();
            json!({
                // Connecting without a key to copy: Vercel/Netlify OAuth, or the link
                // that makes a role in their AWS account.
                "oauth": (*h == "vercel" && vercel_app().is_some()) || (*h == "netlify" && netlify_app().is_some()),
                "roleLink": if *h == "aws" { hosts::role_link(&workspace.to_string()) } else { None },
                "id": h, "name": hosts::label(h), "connected": r.is_some(),
                "accounts": accounts,
                "account": r.map(|r| r.get::<String, _>("name")),
                "by": r.and_then(|r| r.get::<Option<String>, _>("by")),
                "at": r.map(|r| r.get::<chrono::DateTime<chrono::Utc>, _>("connected_at")),
                "attention": rows.iter().find_map(|r| why(r)),
            })
        })
        .collect())
}

async fn custom_rows(state: &AppState, workspace: Uuid, project: Option<Uuid>) -> AppResult<Vec<Value>> {
    let rows = sqlx::query(
        "select c.id, c.project_id, c.name, c.provider_hint, c.method, c.headers_ciphertext is not null as has_headers, c.live_url, c.updated_at, coalesce(u.display_name, u.email) as by
           from custom_hosts c left join users u on u.id = c.connected_by
          where c.workspace_id = $1 and ($2::uuid is null or c.project_id is null or c.project_id = $2)
          order by c.updated_at desc",
    )
    .bind(workspace)
    .bind(project)
    .fetch_all(&state.db)
    .await?;
    Ok(rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get("id");
            json!({
                "id": id,
                "target": format!("custom:{id}"),
                "projectId": r.get::<Option<Uuid>, _>("project_id"),
                "name": r.get::<String, _>("name"),
                "provider": r.get::<String, _>("provider_hint"),
                "method": r.get::<String, _>("method"),
                "hasHeaders": r.get::<bool, _>("has_headers"),
                "liveUrl": r.get::<Option<String>, _>("live_url"),
                "by": r.get::<Option<String>, _>("by"),
                "at": r.get::<chrono::DateTime<chrono::Utc>, _>("updated_at"),
            })
        })
        .collect())
}

pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require(Perm::TaskRead)?;
    Ok(Json(json!({
        "hosts": all(&state, m.workspace_id).await?,
        "customHosts": custom_rows(&state, m.workspace_id, None).await?,
        "canEdit": m.is_admin(),
    })))
}

#[derive(Deserialize)]
pub struct CustomHostBody {
    pub name: String,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub method: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub headers: Option<serde_json::Map<String, Value>>,
    #[serde(default, rename = "liveUrl")]
    pub live_url: Option<String>,
    #[serde(default, rename = "projectId")]
    pub project_id: Option<Uuid>,
}

fn clean_live_url(raw: Option<String>) -> AppResult<Option<String>> {
    let Some(s) = raw.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()) else { return Ok(None) };
    let parsed = url::Url::parse(&s).map_err(|_| AppError::BadRequest("Live URL must start with https:// or http://.".into()))?;
    if !matches!(parsed.scheme(), "https" | "http") {
        return Err(AppError::BadRequest("Live URL must start with https:// or http://.".into()));
    }
    Ok(Some(s))
}

pub async fn list_custom(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require(Perm::TaskRead)?;
    Ok(Json(json!({ "customHosts": custom_rows(&state, m.workspace_id, None).await?, "canEdit": m.is_admin() })))
}

pub async fn create_custom(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<CustomHostBody>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require_admin()?;
    let name = b.name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(AppError::BadRequest("Give this host a name (1 to 80 characters).".into()));
    }
    let url = b.url.as_deref().map(str::trim).filter(|s| !s.is_empty()).ok_or_else(|| AppError::BadRequest("Paste the https deploy webhook URL.".into()))?;
    if crate::agent::net_guard::check_url(url).map_err(said)?.scheme() != "https" {
        return Err(AppError::BadRequest("Deploy webhook URL must start with https://.".into()));
    }
    let method = match b.method.as_deref().map(str::trim) {
        Some(m) if m.eq_ignore_ascii_case("GET") => "GET",
        _ => "POST",
    };
    let provider = b.provider.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("custom").chars().take(40).collect::<String>();
    let live_url = clean_live_url(b.live_url)?;
    let url_ct = kms::seal(&state.db, m.workspace_id, url).await.map_err(internal)?;
    let headers_ct = match b.headers.filter(|h| !h.is_empty()) {
        Some(map) => Some(kms::seal(&state.db, m.workspace_id, &Value::Object(map).to_string()).await.map_err(internal)?),
        None => None,
    };
    let id = Uuid::now_v7();
    sqlx::query(
        "insert into custom_hosts (id, workspace_id, project_id, name, provider_hint, method, url_ciphertext, headers_ciphertext, live_url, connected_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    )
    .bind(id)
    .bind(m.workspace_id)
    .bind(b.project_id)
    .bind(name)
    .bind(&provider)
    .bind(method)
    .bind(url_ct)
    .bind(headers_ct)
    .bind(&live_url)
    .bind(auth.user_id)
    .execute(&state.db)
    .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "custom_host.created").workspace(m.workspace_id).target("custom_host", id, Some(name)).after(json!({ "provider": provider, "method": method })).req(&headers)).await?;
    Ok(Json(json!({ "id": id, "target": format!("custom:{id}"), "name": name })))
}

pub async fn update_custom(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<CustomHostBody>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require_admin()?;
    let name = b.name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(AppError::BadRequest("Give this host a name (1 to 80 characters).".into()));
    }
    let method = match b.method.as_deref().map(str::trim) {
        Some(m) if m.eq_ignore_ascii_case("GET") => "GET",
        _ => "POST",
    };
    let provider = b.provider.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("custom").chars().take(40).collect::<String>();
    let live_url = clean_live_url(b.live_url)?;
    let url_ct = match b.url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(u) => {
            if crate::agent::net_guard::check_url(u).map_err(said)?.scheme() != "https" {
                return Err(AppError::BadRequest("Deploy webhook URL must start with https://.".into()));
            }
            Some(kms::seal(&state.db, m.workspace_id, u).await.map_err(internal)?)
        }
        None => None,
    };
    let headers_ct = match b.headers {
        Some(map) if map.is_empty() => Some(None),
        Some(map) => Some(Some(kms::seal(&state.db, m.workspace_id, &Value::Object(map).to_string()).await.map_err(internal)?)),
        None => None,
    };
    let updated = sqlx::query(
        "update custom_hosts
            set name = $3,
                provider_hint = $4,
                method = $5,
                live_url = $6,
                url_ciphertext = coalesce($7, url_ciphertext),
                headers_ciphertext = case when $8 then $9 else headers_ciphertext end,
                updated_at = now()
          where id = $1 and workspace_id = $2",
    )
    .bind(id)
    .bind(m.workspace_id)
    .bind(name)
    .bind(&provider)
    .bind(method)
    .bind(&live_url)
    .bind(url_ct)
    .bind(headers_ct.is_some())
    .bind(headers_ct.flatten())
    .execute(&state.db)
    .await?;
    if updated.rows_affected() == 0 {
        return Err(AppError::NotFound("no such custom host".into()));
    }
    audit::write(&state.db, Audit::person(auth.user_id, "custom_host.updated").workspace(m.workspace_id).target("custom_host", id, Some(name)).after(json!({ "provider": provider, "method": method })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "id": id, "name": name })))
}

pub async fn delete_custom(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require_admin()?;
    let r = sqlx::query("delete from custom_hosts where id = $1 and workspace_id = $2").bind(id).bind(m.workspace_id).execute(&state.db).await?;
    if r.rows_affected() == 0 {
        return Err(AppError::NotFound("no such custom host".into()));
    }
    audit::write(&state.db, Audit::person(auth.user_id, "custom_host.deleted").workspace(m.workspace_id).target("custom_host", id, None).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// The key goes to its host to be checked, then into the database sealed. It
/// is never sent back, logged, or shown to the agent.
pub async fn connect(State(state): State<AppState>, headers: HeaderMap, Path(host): Path<String>, Json(given): Json<Value>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require_admin()?;
    known(&host)?;
    let found = hosts::check(&host, &given, m.workspace_id).await.map_err(|f| {
        AppError::BadRequest(if f.key_refused() { format!("{} didn’t accept this key. Check that you copied all of it and that it hasn’t expired. ({})", hosts::label(&host), f.why) } else { f.why })
    })?;
    let already = save(&state, m.workspace_id, auth.user_id, &host, &found).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "integration.connected").workspace(m.workspace_id).target_named("integration", &host).after(json!({ "account": found.name })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "account": found.name, "already": already })))
}

/// Keeps an account, its key sealed. True: it was connected already, and has
/// the newer key now.
async fn save(state: &AppState, workspace: Uuid, user: Uuid, host: &str, found: &hosts::Account) -> AppResult<bool> {
    let sealed = kms::seal(&state.db, workspace, &found.key.to_string()).await.map_err(internal)?;
    let mut tx = state.db.begin().await?;
    // One from before the host's own id was kept is known by its name.
    sqlx::query(
        "update host_accounts a set identity = $3 where a.workspace_id = $1 and a.host = $2 and a.identity = 'before' and a.name in ($4, $5)
            and not exists (select 1 from host_accounts b where b.workspace_id = $1 and b.host = $2 and b.identity = $3)",
    )
    .bind(workspace)
    .bind(host)
    .bind(&found.identity)
    .bind(&found.name)
    .bind(found.once.as_deref().unwrap_or(&found.name))
    .execute(&mut *tx)
    .await?;
    let already: bool = sqlx::query_scalar("select exists(select 1 from host_accounts where workspace_id = $1 and host = $2 and identity = $3 and token_ciphertext is not null)").bind(workspace).bind(host).bind(&found.identity).fetch_one(&mut *tx).await?;
    sqlx::query(
        "insert into host_accounts (id, workspace_id, host, identity, name, token_ciphertext, connected_by) values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (workspace_id, host, identity) do update set name = excluded.name, token_ciphertext = excluded.token_ciphertext, connected_by = excluded.connected_by,
           status = 'connected', attention_reason = null, updated_at = now(),
           connected_at = case when host_accounts.token_ciphertext is null then now() else host_accounts.connected_at end",
    )
    .bind(Uuid::now_v7())
    .bind(workspace)
    .bind(host)
    .bind(&found.identity)
    .bind(&found.name)
    .bind(sealed)
    .bind(user)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(already)
}

// ---------- Vercel, without a key to copy ----------

struct VercelApp {
    slug: String,
    id: String,
    secret: String,
}

/// Our integration on Vercel, when this server has one.
fn vercel_app() -> Option<VercelApp> {
    let var = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
    Some(VercelApp { slug: var("VERCEL_INTEGRATION_SLUG")?, id: var("VERCEL_CLIENT_ID")?, secret: var("VERCEL_CLIENT_SECRET")? })
}

/// Who started, for which workspace, and the page to come back to.
#[derive(serde::Serialize, Deserialize)]
struct Began {
    user: Uuid,
    workspace: Uuid,
    back: String,
    exp: i64,
    nonce: Uuid,
}

fn seal_state(secret: &str, b: &Began) -> AppResult<String> {
    use base64ct::{Base64UrlUnpadded, Encoding};
    let body = Base64UrlUnpadded::encode_string(&serde_json::to_vec(b).map_err(internal)?);
    // Its own purpose, so no other signed state passes for it.
    Ok(format!("{body}.{}", github_app::sign(secret, format!("vercel:{body}").as_bytes())?))
}

fn open_state(secret: &str, raw: &str) -> Option<Began> {
    use base64ct::{Base64UrlUnpadded, Encoding};
    let (body, sig) = raw.split_once('.')?;
    let ours = github_app::sign(secret, format!("vercel:{body}").as_bytes()).ok()?;
    if aws_lc_rs::constant_time::verify_slices_are_equal(ours.as_bytes(), sig.as_bytes()).is_err() {
        return None;
    }
    let b: Began = serde_json::from_slice(&Base64UrlUnpadded::decode_vec(body).ok()?).ok()?;
    (b.exp >= chrono::Utc::now().timestamp()).then_some(b)
}

#[derive(Deserialize)]
pub struct Back {
    pub back: String,
}

pub async fn vercel_start(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<Back>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require_admin()?;
    let app = vercel_app().ok_or_else(|| AppError::BadRequest("This server has no Vercel integration. Paste a token instead.".into()))?;
    // Only a page of ours.
    let back = if b.back.starts_with('/') && !b.back.starts_with("//") && !b.back.contains('\\') && b.back.len() < 500 { b.back } else { "/integrations".into() };
    let sealed = seal_state(&state.config.jwt_secret, &Began { user: auth.user_id, workspace: m.workspace_id, back, exp: chrono::Utc::now().timestamp() + 30 * 60, nonce: Uuid::new_v4() })?;
    Ok(Json(json!({ "url": format!("https://vercel.com/integrations/{}/new?state={}", urlencoding::encode(&app.slug), urlencoding::encode(&sealed)) })))
}

#[derive(Deserialize)]
pub struct Returned {
    #[serde(default)]
    code: String,
    #[serde(default)]
    state: String,
}

/// Vercel sent the person back. Nothing is connected here: this request
/// doesn't say who they are. Our page takes the answer on, signed in.
pub async fn vercel_back(State(state): State<AppState>, Query(q): Query<Returned>) -> Redirect {
    let e = |s: &str| urlencoding::encode(s).into_owned();
    Redirect::to(&format!("{}/connected/vercel#code={}&state={}", state.config.web_origin.trim_end_matches('/'), e(&q.code), e(&q.state)))
}

/// Only the person who started it can finish it, so nobody can be led into
/// giving their Vercel account to someone else's workspace.
pub async fn vercel_finish(State(state): State<AppState>, headers: HeaderMap, Json(q): Json<Returned>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let b = open_state(&state.config.jwt_secret, &q.state)
        .filter(|b| b.user == auth.user_id)
        .ok_or_else(|| AppError::BadRequest("This connection wasn't started here, or it took too long. Start it once more.".into()))?;
    let app = vercel_app().ok_or_else(|| AppError::BadRequest("This server has no Vercel integration.".into()))?;
    if q.code.is_empty() {
        return Err(AppError::BadRequest("Vercel wasn't connected. Start it once more.".into()));
    }
    perm::member(&state.db, b.workspace, b.user).await?.require_admin()?;
    let redirect = format!("{}/auth/oauth/vercel/callback", state.config.oauth_redirect_base.trim_end_matches('/'));
    let found = hosts::vercel_exchange(&app.id, &app.secret, &q.code, &redirect).await.map_err(|f| AppError::BadRequest(f.why))?;
    let already = save(&state, b.workspace, b.user, "vercel", &found).await?;
    audit::write(&state.db, Audit::person(b.user, "integration.connected").workspace(b.workspace).target_named("integration", "vercel").after(json!({ "account": found.name })).req(&headers)).await?;
    Ok(Json(json!({ "back": b.back, "account": found.name, "already": already })))
}

// ---------- Netlify, without a key to copy ----------

struct NetlifyApp {
    id: String,
    secret: String,
}

fn netlify_app() -> Option<NetlifyApp> {
    let var = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
    Some(NetlifyApp { id: var("NETLIFY_CLIENT_ID")?, secret: var("NETLIFY_CLIENT_SECRET")? })
}

pub async fn netlify_start(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<Back>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require_admin()?;
    let app = netlify_app().ok_or_else(|| AppError::BadRequest("This server has no Netlify OAuth app configured. Paste a token instead.".into()))?;
    let back = if b.back.starts_with('/') && !b.back.starts_with("//") && !b.back.contains('\\') && b.back.len() < 500 { b.back } else { "/integrations".into() };
    let sealed = seal_state(&state.config.jwt_secret, &Began { user: auth.user_id, workspace: m.workspace_id, back, exp: chrono::Utc::now().timestamp() + 30 * 60, nonce: Uuid::new_v4() })?;
    let redirect = format!("{}/auth/oauth/netlify/callback", state.config.oauth_redirect_base.trim_end_matches('/'));
    Ok(Json(json!({
        "url": format!(
            "https://app.netlify.com/authorize?client_id={}&response_type=code&redirect_uri={}&state={}",
            urlencoding::encode(&app.id),
            urlencoding::encode(&redirect),
            urlencoding::encode(&sealed)
        )
    })))
}

pub async fn netlify_back(State(state): State<AppState>, Query(q): Query<Returned>) -> Redirect {
    let e = |s: &str| urlencoding::encode(s).into_owned();
    Redirect::to(&format!("{}/connected/netlify#code={}&state={}", state.config.web_origin.trim_end_matches('/'), e(&q.code), e(&q.state)))
}

pub async fn netlify_finish(State(state): State<AppState>, headers: HeaderMap, Json(q): Json<Returned>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let b = open_state(&state.config.jwt_secret, &q.state)
        .filter(|b| b.user == auth.user_id)
        .ok_or_else(|| AppError::BadRequest("This connection wasn't started here, or it took too long. Start it once more.".into()))?;
    let app = netlify_app().ok_or_else(|| AppError::BadRequest("This server has no Netlify OAuth app configured.".into()))?;
    if q.code.is_empty() {
        return Err(AppError::BadRequest("Netlify wasn't connected. Start it once more.".into()));
    }
    perm::member(&state.db, b.workspace, b.user).await?.require_admin()?;
    let redirect = format!("{}/auth/oauth/netlify/callback", state.config.oauth_redirect_base.trim_end_matches('/'));
    let found = hosts::netlify_exchange(&app.id, &app.secret, &q.code, &redirect).await.map_err(|f| AppError::BadRequest(f.why))?;
    let already = save(&state, b.workspace, b.user, "netlify", &found).await?;
    audit::write(&state.db, Audit::person(b.user, "integration.connected").workspace(b.workspace).target_named("integration", "netlify").after(json!({ "account": found.name })).req(&headers)).await?;
    Ok(Json(json!({ "back": b.back, "account": found.name, "already": already })))
}

// ---------- domains and the site's own address ----------

fn said(e: impl std::fmt::Display) -> AppError {
    AppError::BadRequest(e.to_string())
}

async fn its_ref(state: &AppState, m: &perm::Member, id: Uuid) -> AppResult<projects::Ref> {
    let r = sqlx::query("select name, repo from projects where id = $1 and workspace_id = $2").bind(id).bind(m.workspace_id).fetch_one(&state.db).await?;
    Ok(projects::Ref { id, workspace: m.workspace_id, name: r.get("name"), repo: r.get("repo"), team: false })
}

async fn all_domains(state: &AppState, id: Uuid, can_edit: bool) -> AppResult<Json<Value>> {
    let db = &state.db;
    let address: Option<(String, bool)> = sqlx::query_as("select address, deploy_id is not null from sites where project_id = $1").bind(id).fetch_optional(db).await?;
    let ours = hosts::ours::place().zip(address.as_ref()).map(|(p, (a, on))| json!({ "address": a, "domain": p.domain, "url": p.url(a), "online": on }));
    Ok(Json(json!({
        "domains": hosts::domains::list(db, id).await.map_err(internal)?,
        "host": hosts::domains::host_of(db, id).await?.map(|h| hosts::label(&h)),
        "whyNot": hosts::domains::why_not(db, id).await.map_err(internal)?,
        "ours": ours,
        "canEdit": can_edit,
    })))
}

pub async fn domains(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let can = projects::reader(&state, &headers, id).await?;
    all_domains(&state, id, can).await
}

#[derive(Deserialize)]
pub struct NewDomain {
    pub name: String,
}

pub async fn add_domain(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<NewDomain>) -> AppResult<Json<Value>> {
    let (auth, m) = projects::secret_editor(&state, &headers, id).await?;
    let project = its_ref(&state, &m, id).await?;
    let d = hosts::domains::add(&state.db, &project, auth.user_id, &b.name).await.map_err(said)?;
    audit::write(&state.db, Audit::person(auth.user_id, "project.domain_added").workspace(m.workspace_id).target("project", id, Some(&project.name)).after(json!({ "domain": d["name"] })).req(&headers)).await?;
    all_domains(&state, id, true).await
}

pub async fn remove_domain(State(state): State<AppState>, headers: HeaderMap, Path((id, name)): Path<(Uuid, String)>) -> AppResult<Json<Value>> {
    let (auth, m) = projects::secret_editor(&state, &headers, id).await?;
    let project = its_ref(&state, &m, id).await?;
    hosts::domains::remove(&state.db, &project, &name).await.map_err(said)?;
    audit::write(&state.db, Audit::person(auth.user_id, "project.domain_removed").workspace(m.workspace_id).target("project", id, Some(&project.name)).before(json!({ "domain": name })).req(&headers)).await?;
    all_domains(&state, id, true).await
}

#[derive(Deserialize)]
pub struct Address {
    pub address: String,
}

pub async fn set_address(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<Address>) -> AppResult<Json<Value>> {
    let (auth, m) = projects::secret_editor(&state, &headers, id).await?;
    let url = hosts::ours::rename(&state.db, id, &b.address).await.map_err(said)?;
    audit::write(&state.db, Audit::person(auth.user_id, "project.address_set").workspace(m.workspace_id).target("project", id, None).after(json!({ "url": url })).req(&headers)).await?;
    all_domains(&state, id, true).await
}

pub async fn take_down(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, m) = projects::secret_editor(&state, &headers, id).await?;
    hosts::ours::take_down(&state.db, id).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "project.taken_down").workspace(m.workspace_id).target("project", id, None).req(&headers)).await?;
    all_domains(&state, id, true).await
}

#[derive(Deserialize, Default)]
pub struct One {
    /// One account of several; without it, all of them.
    #[serde(default)]
    pub account: Option<Uuid>,
}

pub async fn disconnect(State(state): State<AppState>, headers: HeaderMap, Path(host): Path<String>, Query(q): Query<One>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require_admin()?;
    known(&host)?;
    // The row stays without its key: the same account finds its projects again.
    let gone: Vec<String> = sqlx::query_scalar("update host_accounts set token_ciphertext = null, status = 'connected', attention_reason = null, updated_at = now() where workspace_id = $1 and host = $2 and ($3::uuid is null or id = $3) and token_ciphertext is not null returning name")
        .bind(m.workspace_id)
        .bind(&host)
        .bind(q.account)
        .fetch_all(&state.db)
        .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "integration.disconnected").workspace(m.workspace_id).target_named("integration", &host).before(json!({ "accounts": gone })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn show(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::Read).await?;
    let root = super::agent::workspace_path_for(&state, &task.owner_id, &id, None)?;
    let at = root.clone();
    let (app, files) = tokio::task::spawn_blocking(move || {
        let app = hosts::pack::app(&root);
        let files = app.as_ref().is_none_or(|a| a.is_files(&root));
        (app, files)
    })
    .await
    .map_err(internal)?;
    let Some(p) = projects::of_task(&state.db, id).await? else { return Ok(Json(json!({ "project": null }))) };
    let deploys = hosts::recent(&state.db, p.id, 1).await.map_err(internal)?;
    super::launch::note(&state.db, p.id, &at).await?;
    let values = super::launch::values(&state.db, p.id).await?;
    let names = |live: bool| values.iter().filter(|v| if live { !v["live"].is_null() } else { v["left"] == true }).map(|v| v["name"].clone()).collect::<Vec<_>>();
    let secrets = json!({ "live": names(true), "missing": names(false) });
    let choices = hosts::choices(&state.db, p.workspace, Some(p.id)).await.map_err(internal)?;
    // An app with its own server can't go where only files are served. Those
    // are told apart, not left out: a connected host that isn't shown looks
    // like one that got lost.
    let (choices, never): (Vec<String>, Vec<String>) = choices.into_iter().partition(|h| files || hosts::runs_servers(h));
    let place = projects::find(&state, &auth, &task.member, p.id).await.ok();
    let used: Vec<String> = sqlx::query_scalar("select distinct host from deploys where project_id = $1").bind(p.id).fetch_all(&state.db).await?;
    Ok(Json(json!({
        "project": { "id": p.id, "name": projects::better_name(&state.db, &p, &at).await? },
        "repo": p.repo,
        // Folders the runner dropped come back when it is published.
        "app": app.is_some() || !used.is_empty(),
        "builds": app.as_ref().is_some_and(|a| a.kind != hosts::pack::Kind::Plain),
        "hosts": all(&state, p.workspace).await?,
        "customHosts": custom_rows(&state, p.workspace, Some(p.id)).await?,
        "choices": choices,
        "cannot": never,
        "needsServer": !files,
        "used": used,
        "site": projects::site(&state.db, p.id).await?,
        "last": deploys.first(),
        "secrets": secrets,
        "values": values,
        "canSecrets": place.as_ref().is_some_and(|x| x.can_edit(&task.member, Perm::RepoSecrets)),
        "canLive": place.as_ref().is_some_and(|x| x.can_edit(&task.member, Perm::RepoLive)),
        "canShare": task.member.can(Perm::RepoSecrets) && task.member.can(Perm::RepoLive),
        "agentPublishes": !p.team,
        "canPublish": task.is_mine() && task.member.can(Perm::PrOpen),
        "canConnect": task.member.is_admin(),
    })))
}

#[derive(Deserialize)]
pub struct Publish {
    pub host: String,
    /// What to call it, asked before it goes live for the first time.
    #[serde(default)]
    pub name: Option<String>,
}

/// The person pressed Publish. The same rules as a push to the live branch:
/// only the task's starter, the workspace's policy and sign-off, and never
/// while the agent works.
pub async fn publish(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<Publish>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::OpenPr).await?;
    let project = projects::of_task(&state.db, id).await?.ok_or_else(|| AppError::BadRequest("There is nothing to publish yet.".into()))?;
    let title: String = sqlx::query_scalar("select title from conversations where id = $1").bind(id).fetch_one(&state.db).await?;
    if let Some(repo) = &project.repo {
        perm::repo_allowed(&state, &task.member, repo).await?;
        if let Some(approval) = super::policy::may_open_pr(&state, &task.member, id, repo, &title).await? {
            return Err(AppError::Detail(StatusCode::CONFLICT, "needs_review", "This change needs a person's sign-off first. The request is in the reviewers' inbox; you can publish once they approve.".into(), json!({ "approval": approval })));
        }
    }
    let busy: bool = sqlx::query_scalar("select exists(select 1 from runs where conversation_id = $1 and status in ('queued', 'running'))").bind(id).fetch_one(&state.db).await?;
    if busy {
        return Err(AppError::Conflict("The agent is still working on this task. Publish once it has finished.".into()));
    }
    if !hosts::choices(&state.db, project.workspace, Some(project.id)).await.map_err(internal)?.iter().any(|c| *c == b.host || c.split(':').next() == Some(b.host.as_str())) {
        return Err(AppError::BadRequest("Connect this host first.".into()));
    }
    let root = super::agent::workspace_path_for(&state, &task.owner_id, &id, None)?;
    crate::agent::task_files::ensure(&state.db, id, &root).await.map_err(internal)?;
    let policy = super::policy::install_hosts(&state, &task.member).await?;
    let installs = preview::install_hosts(&state.db, project.workspace, project.repo.as_deref(), policy.as_deref()).await.map_err(internal)?;
    let (workspace, project_id) = (project.workspace, project.id);
    let deploy = hosts::start(hosts::Start { db: state.db.clone(), project, task: id, user: auth.user_id, by_agent: false, host: b.host.clone(), title, name: b.name.clone(), root, installs })
        .await
        .map_err(|e| AppError::BadRequest(e.to_string()))?;
    let name: String = sqlx::query_scalar("select name from projects where id = $1").bind(project_id).fetch_one(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "project.published").workspace(workspace).target("project", project_id, Some(&name)).after(json!({ "host": hosts::label(&b.host) })).req(&headers)).await?;
    Ok(Json(hosts::one(&state.db, deploy).await.map_err(internal)?))
}

#[derive(Deserialize)]
pub struct Hook {
    pub url: String,
}

pub async fn set_hook(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<Hook>) -> AppResult<Json<Value>> {
    let (auth, m) = projects::secret_editor(&state, &headers, id).await?;
    hosts::set_hook(&state.db, m.workspace_id, id, Some(b.url.trim())).await.map_err(|e| AppError::BadRequest(e.to_string()))?;
    audit::write(&state.db, Audit::person(auth.user_id, "project.hook_set").workspace(m.workspace_id).target("project", id, None).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn delete_hook(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, m) = projects::secret_editor(&state, &headers, id).await?;
    hosts::set_hook(&state.db, m.workspace_id, id, None).await.map_err(internal)?;
    audit::write(&state.db, Audit::person(auth.user_id, "project.hook_deleted").workspace(m.workspace_id).target("project", id, None).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

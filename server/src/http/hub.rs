//! The Integrations page (integrations.html): the tools a workspace
//! connects, what each lets the offline agents do (the gate's permissions,
//! scope and fixed "never" rules), the gate's own log and its last 7 days,
//! connecting through each tool's OAuth app, and asks for new ones.
//!
//!   GET    /integrations                      every tool, its state, permissions, scope, stats and dependants
//!   PUT    /integrations/{provider}           {permissions, scope}
//!   DELETE /integrations/{provider}           disconnect; automations that need it need attention
//!   GET    /integrations/{provider}/connect   the tool's OAuth page (Slack, Linear, Jira) when its app is set up
//!   GET    /integrations/{provider}/callback  back from the tool
//!   GET    /integrations/gate/log             the newest gate decisions
//!   POST   /integrations/notify               "Tell me when" for one coming soon
//!   POST   /integrations/requests             "Ask for an integration"
//!
//! The OAuth apps are the operator's to create (one per tool, with
//! `<TOOL>_CLIENT_ID`/`<TOOL>_CLIENT_SECRET`); until then their Connect says so.

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::HeaderMap,
    response::Redirect,
    routing::{get, post, put},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Member, Perm},
};
use crate::{
    agent::gate,
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/integrations", get(list))
        .route("/integrations/gate/log", get(gate_log))
        .route("/integrations/notify", post(notify))
        .route("/integrations/requests", post(request))
        .route("/integrations/{provider}", put(save).delete(disconnect))
        .route("/integrations/{provider}/connect", get(connect))
        .route("/integrations/{provider}/callback", get(callback))
}

/// The tools with a server side here; the rest are listed by the page.
const PROVIDERS: [&str; 5] = ["github", "slack", "linear", "jira", "webhooks"];
/// The automations trigger each tool feeds.
fn trig_of(provider: &str) -> &'static [&'static str] {
    match provider {
        "github" => &["label", "comment", "ci"],
        "slack" => &["slack"],
        "linear" => &["linear"],
        "jira" => &["jira"],
        _ => &[],
    }
}

/// An OAuth app's endpoints, scopes and environment names.
struct OAuthApp {
    authorize: &'static str,
    token: &'static str,
    scope: &'static str,
    env: &'static str,
}

fn oauth(provider: &str) -> Option<OAuthApp> {
    Some(match provider {
        "slack" => OAuthApp { authorize: "https://slack.com/oauth/v2/authorize", token: "https://slack.com/api/oauth.v2.access", scope: "channels:history,channels:read,chat:write,reactions:read", env: "SLACK" },
        "linear" => OAuthApp { authorize: "https://linear.app/oauth/authorize", token: "https://api.linear.app/oauth/token", scope: "read,write", env: "LINEAR" },
        "jira" => OAuthApp { authorize: "https://auth.atlassian.com/authorize", token: "https://auth.atlassian.com/oauth/token", scope: "read:jira-work write:jira-work offline_access", env: "JIRA" },
        _ => return None,
    })
}

fn creds(app: &OAuthApp) -> Option<(String, String)> {
    let id = std::env::var(format!("{}_CLIENT_ID", app.env)).ok().filter(|s| !s.is_empty())?;
    let secret = std::env::var(format!("{}_CLIENT_SECRET", app.env)).ok().filter(|s| !s.is_empty())?;
    Some((id, secret))
}

async fn me(state: &AppState, headers: &HeaderMap) -> AppResult<(perm::Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::current(state, &auth).await?;
    Ok((auth, m))
}

/// GET /integrations
pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::TaskRead)?;
    let db = &state.db;
    let rows = sqlx::query(
        "select i.*, coalesce(u.display_name, u.email, '') as by from workspace_integrations i left join users u on u.id = i.connected_by where i.workspace_id = $1",
    )
    .bind(m.workspace_id)
    .fetch_all(db)
    .await?;
    let stats = sqlx::query(
        "select provider, count(*) filter (where direction = 'in' and verdict = 'allowed') as reads,
                count(*) filter (where direction = 'out' and verdict = 'allowed') as acts, count(*) filter (where verdict = 'refused') as refused
           from gate_requests where workspace_id = $1 and at > now() - interval '7 days' group by provider",
    )
    .bind(m.workspace_id)
    .fetch_all(db)
    .await?;
    let autos = sqlx::query("select trig, param, repo from automations where workspace_id = $1").bind(m.workspace_id).fetch_all(db).await?;
    let hooks: i64 = sqlx::query_scalar("select count(*) from webhooks where workspace_id = $1 and enabled").bind(m.workspace_id).fetch_one(db).await?;
    let gh = super::github_app::status(&state, auth.user_id).await?;
    let repos: Vec<String> = sqlx::query_scalar("select lower(repo) from workspace_repos where workspace_id = $1 order by repo").bind(m.workspace_id).fetch_all(db).await?;
    let mut out = Vec::new();
    for p in PROVIDERS {
        let r = rows.iter().find(|r| r.get::<String, _>("provider") == p);
        let s = stats.iter().find(|r| r.get::<String, _>("provider") == p);
        let connected = match p {
            "github" => gh["connected"].as_bool().unwrap_or(false),
            "webhooks" => hooks > 0,
            _ => r.is_some(),
        };
        let perms = r.map(|r| r.get::<Value, _>("permissions")).unwrap_or(json!({}));
        let deps: Vec<String> = autos
            .iter()
            .filter(|a| trig_of(p).contains(&a.get::<String, _>("trig").as_str()))
            .map(|a| format!("{}:{}", a.get::<String, _>("trig"), a.get::<String, _>("param")))
            .collect();
        out.push(json!({
            "id": p,
            "status": if !connected { "off" } else if r.map(|r| r.get::<String, _>("status")) == Some("attention".into()) { "attn" } else { "on" },
            "by": r.map(|r| r.get::<String, _>("by")),
            "at": r.map(|r| r.get::<chrono::DateTime<chrono::Utc>, _>("connected_at")),
            "attention": r.and_then(|r| r.get::<Option<String>, _>("attention_reason")),
            "account": if p == "github" { gh["login"].clone() } else { r.map(|r| r.get::<Value, _>("config")["name"].clone()).unwrap_or(Value::Null) },
            "scope": if p == "github" && r.is_none() { repos.clone() } else { r.map(|r| r.get::<Vec<String>, _>("scope")).unwrap_or_default() },
            "perms": gate::catalogue(p).iter().map(|d| json!({
                "key": d.key, "d": d.dir, "t": d.title, "s": d.note, "lock": d.lock,
                "on": d.lock.is_some() || perms.get(d.key).and_then(Value::as_bool).unwrap_or(d.on),
            })).collect::<Vec<_>>(),
            "never": gate::never(p),
            "stats": s.map(|s| json!([s.get::<i64, _>("reads"), s.get::<i64, _>("acts"), s.get::<i64, _>("refused")])).unwrap_or(json!([0, 0, 0])),
            "deps": deps,
            "connectable": match p { "github" => true, "webhooks" => true, other => oauth(other).and_then(|a| creds(&a)).is_some() },
        }));
    }
    let waiting: Vec<String> = sqlx::query_scalar("select provider from integration_waitlist where workspace_id = $1 and user_id = $2").bind(m.workspace_id).bind(auth.user_id).fetch_all(db).await?;
    Ok(Json(json!({ "integrations": out, "canEdit": m.is_admin(), "waiting": waiting })))
}

#[derive(Deserialize)]
pub struct SaveBody {
    #[serde(default)]
    pub permissions: Option<serde_json::Map<String, Value>>,
    #[serde(default)]
    pub scope: Option<Vec<String>>,
}

/// PUT /integrations/{provider} — permissions (locked ones can't change) and scope.
pub async fn save(State(state): State<AppState>, headers: HeaderMap, Path(provider): Path<String>, Json(b): Json<SaveBody>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require_admin()?;
    if !PROVIDERS.contains(&provider.as_str()) {
        return Err(AppError::NotFound("no such integration".into()));
    }
    let cat = gate::catalogue(&provider);
    let mut perms = serde_json::Map::new();
    for (k, v) in b.permissions.unwrap_or_default() {
        let def = cat.iter().find(|d| d.key == k).ok_or_else(|| AppError::BadRequest(format!("{k} isn't a permission of {}", gate::label(&provider))))?;
        if def.lock.is_some() {
            continue;
        }
        perms.insert(k, json!(v.as_bool().unwrap_or(def.on)));
    }
    let scope: Option<Vec<String>> = b.scope.map(|s| s.into_iter().map(|x| x.trim().to_owned()).filter(|x| !x.is_empty()).take(500).collect());
    if provider != "github" && provider != "webhooks" {
        let exists: bool = sqlx::query_scalar("select exists(select 1 from workspace_integrations where workspace_id = $1 and provider = $2)").bind(m.workspace_id).bind(&provider).fetch_one(&state.db).await?;
        if !exists {
            return Err(AppError::BadRequest(format!("Connect {} first.", gate::label(&provider))));
        }
    }
    sqlx::query(
        "insert into workspace_integrations (workspace_id, provider, permissions, scope, connected_by) values ($1, $2, $3, coalesce($4, '{}'), $5)
         on conflict (workspace_id, provider) do update set permissions = workspace_integrations.permissions || excluded.permissions,
           scope = coalesce($4, workspace_integrations.scope), updated_at = now()",
    )
    .bind(m.workspace_id)
    .bind(&provider)
    .bind(Value::Object(perms.clone()))
    .bind(&scope)
    .bind(auth.user_id)
    .execute(&state.db)
    .await?;
    audit::write_logged(&state.db, Audit::person(auth.user_id, "integration.permissions_changed").workspace(m.workspace_id).target_named("integration", &provider).after(json!({ "permissions": perms, "scope": scope })).req(&headers)).await;
    Ok(Json(json!({ "ok": true })))
}

/// DELETE /integrations/{provider} — agents lose it at once; automations that
/// use it are marked as needing attention.
pub async fn disconnect(State(state): State<AppState>, headers: HeaderMap, Path(provider): Path<String>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require_admin()?;
    if !PROVIDERS.contains(&provider.as_str()) {
        return Err(AppError::NotFound("no such integration".into()));
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("delete from workspace_integrations where workspace_id = $1 and provider = $2").bind(m.workspace_id).bind(&provider).execute(&mut *tx).await?;
    if provider == "webhooks" {
        sqlx::query("update webhooks set enabled = false where workspace_id = $1").bind(m.workspace_id).execute(&mut *tx).await?;
    }
    let stopped: Vec<Uuid> = sqlx::query_scalar("update automations set attention = $3 where workspace_id = $1 and trig = any($2) returning id")
        .bind(m.workspace_id)
        .bind(trig_of(&provider).iter().map(|s| s.to_string()).collect::<Vec<_>>())
        .bind(format!("{} was disconnected", gate::label(&provider)))
        .fetch_all(&mut *tx)
        .await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "integration.disconnected").workspace(m.workspace_id).target_named("integration", &provider).after(json!({ "automations": stopped.len() })).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "automations": stopped.len() })))
}

/// GET /integrations/gate/log?limit=
pub async fn gate_log(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<std::collections::HashMap<String, String>>) -> AppResult<Json<Value>> {
    let (_, m) = me(&state, &headers).await?;
    m.require(Perm::TaskRead)?;
    let limit = q.get("limit").and_then(|l| l.parse::<i64>().ok()).unwrap_or(20).clamp(1, 100);
    let rows = sqlx::query("select id, agent_key, provider, action, verdict, reason, at from gate_requests where workspace_id = $1 order by at desc limit $2")
        .bind(m.workspace_id)
        .bind(limit)
        .fetch_all(&state.db)
        .await?;
    Ok(Json(json!({ "log": rows.iter().map(|r| json!({
        "id": r.get::<Uuid, _>("id"), "agent": r.get::<Option<String>, _>("agent_key"), "provider": r.get::<String, _>("provider"),
        "text": r.get::<String, _>("action"), "ok": r.get::<String, _>("verdict") == "allowed", "why": r.get::<String, _>("reason"),
        "at": r.get::<chrono::DateTime<chrono::Utc>, _>("at"),
    })).collect::<Vec<_>>() })))
}

#[derive(Deserialize)]
pub struct NotifyBody {
    pub provider: String,
}

/// POST /integrations/notify — "Tell me when".
pub async fn notify(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<NotifyBody>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    let p: String = b.provider.trim().to_ascii_lowercase().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(40).collect();
    if p.is_empty() {
        return Err(AppError::BadRequest("Which tool?".into()));
    }
    sqlx::query("insert into integration_waitlist (workspace_id, user_id, provider) values ($1, $2, $3) on conflict do nothing").bind(m.workspace_id).bind(auth.user_id).bind(&p).execute(&state.db).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct RequestBody {
    pub tool: String,
    pub what: String,
}

/// POST /integrations/requests — stored, and mailed to the team that builds them when one is set.
pub async fn request(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<RequestBody>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    let (tool, what) = (b.tool.trim(), b.what.trim());
    if tool.is_empty() {
        return Err(AppError::BadRequest("Which tool should we connect?".into()));
    }
    if what.len() < 8 {
        return Err(AppError::BadRequest("A sentence helps us build the right permissions.".into()));
    }
    let id = Uuid::now_v7();
    sqlx::query("insert into integration_requests (id, workspace_id, user_id, tool, what) values ($1, $2, $3, $4, $5)")
        .bind(id)
        .bind(m.workspace_id)
        .bind(auth.user_id)
        .bind(tool.chars().take(80).collect::<String>())
        .bind(what.chars().take(2000).collect::<String>())
        .execute(&state.db)
        .await?;
    if let Some(to) = std::env::var("LOVECODE_INTEGRATIONS_EMAIL").ok().filter(|e| e.contains('@')) {
        let mail = crate::email::templates::simple("integration_request", &to, format!("Integration request: {tool}"), &[format!("A workspace asked for {tool}."), what.to_owned()], ("Open integrations", &format!("{}/integrations", state.config.web_origin)), Some(m.workspace_id));
        let _ = state.mailer.send(&state.db, mail).await;
    }
    Ok(Json(json!({ "ok": true, "id": id })))
}

// ── OAuth ──────────────────────────────────────────────────────────────

fn redirect_uri(state: &AppState, provider: &str) -> String {
    format!("{}/integrations/{provider}/callback", state.config.oauth_redirect_base.trim_end_matches('/'))
}

/// GET /integrations/{provider}/connect — owners and admins only; returns the URL to send the browser to.
pub async fn connect(State(state): State<AppState>, headers: HeaderMap, Path(provider): Path<String>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require_admin()?;
    let app = oauth(&provider).ok_or_else(|| AppError::NotFound("no such integration".into()))?;
    let (client_id, _) = creds(&app).ok_or_else(|| {
        AppError::ServiceUnavailable(format!("{} isn't set up on this server yet: its OAuth app needs to be created and {}_CLIENT_ID and {}_CLIENT_SECRET set.", gate::label(&provider), app.env, app.env))
    })?;
    let exp = chrono::Utc::now().timestamp() + 600;
    let st = crate::tools::crypto::encrypt_token(&json!({ "w": m.workspace_id, "u": auth.user_id, "p": provider, "e": exp }).to_string()).map_err(|e| AppError::Internal(e.to_string()))?;
    let mut url = url::Url::parse(app.authorize).map_err(|e| AppError::Internal(e.to_string()))?;
    {
        let mut q = url.query_pairs_mut();
        if provider == "jira" {
            q.append_pair("audience", "api.atlassian.com").append_pair("prompt", "consent");
        }
        q.append_pair("client_id", &client_id).append_pair("scope", app.scope).append_pair("redirect_uri", &redirect_uri(&state, &provider)).append_pair("state", &st).append_pair("response_type", "code");
    }
    Ok(Json(json!({ "url": url.to_string() })))
}

#[derive(Deserialize)]
pub struct CallbackQuery {
    pub code: Option<String>,
    pub state: Option<String>,
    pub error: Option<String>,
}

/// GET /integrations/{provider}/callback — exchanges the code, stores the token
/// (encrypted) and the account it belongs to, and goes back to the page.
pub async fn callback(State(state): State<AppState>, Path(provider): Path<String>, Query(q): Query<CallbackQuery>) -> AppResult<Redirect> {
    let back = |r: &str| Redirect::temporary(&format!("{}/integrations?{r}", state.config.web_origin.trim_end_matches('/')));
    let app = oauth(&provider).ok_or_else(|| AppError::NotFound("no such integration".into()))?;
    if q.error.is_some() {
        return Ok(back(&format!("error={provider}")));
    }
    let st: Value = q.state.as_deref().and_then(|s| crate::tools::crypto::decrypt_token(s).ok()).and_then(|s| serde_json::from_str(&s).ok()).ok_or(AppError::Unauthorized)?;
    if st["p"] != provider.as_str() || st["e"].as_i64().unwrap_or(0) < chrono::Utc::now().timestamp() {
        return Err(AppError::Unauthorized);
    }
    let (ws, user): (Uuid, Uuid) = (st["w"].as_str().and_then(|s| s.parse().ok()).ok_or(AppError::Unauthorized)?, st["u"].as_str().and_then(|s| s.parse().ok()).ok_or(AppError::Unauthorized)?);
    // Still an admin there.
    let m = perm::member(&state.db, ws, user).await?;
    m.require_admin()?;
    let (client_id, secret) = creds(&app).ok_or_else(|| AppError::ServiceUnavailable("not set up".into()))?;
    let code = q.code.ok_or_else(|| AppError::BadRequest("no code".into()))?;
    let http = crate::agent::net_guard::client();
    let redirect = redirect_uri(&state, &provider);
    let token: Value = if provider == "jira" {
        http.post(app.token).json(&json!({ "grant_type": "authorization_code", "client_id": client_id, "client_secret": secret, "code": code, "redirect_uri": redirect })).send().await
    } else {
        let mut form = vec![("client_id", client_id.as_str()), ("client_secret", secret.as_str()), ("code", code.as_str()), ("redirect_uri", redirect.as_str())];
        if provider == "linear" {
            form.push(("grant_type", "authorization_code"));
        }
        http.post(app.token).form(&form).send().await
    }
    .map_err(|e| AppError::ServiceUnavailable(e.to_string()))?
    .json()
    .await
    .map_err(|e| AppError::ServiceUnavailable(e.to_string()))?;
    let access = token["access_token"].as_str().filter(|t| !t.is_empty()).ok_or_else(|| AppError::ServiceUnavailable(format!("{} didn't give a token", gate::label(&provider))))?.to_owned();
    // Which account it is: the key automations' events are matched by.
    let (team, name) = match provider.as_str() {
        "slack" => (token["team"]["id"].as_str().unwrap_or("").to_owned(), token["team"]["name"].as_str().unwrap_or("").to_owned()),
        "linear" => {
            let v: Value = http.post("https://api.linear.app/graphql").bearer_auth(&access).json(&json!({ "query": "{ organization { id name } }" })).send().await.map_err(|e| AppError::ServiceUnavailable(e.to_string()))?.json().await.unwrap_or_default();
            (v.pointer("/data/organization/id").and_then(Value::as_str).unwrap_or("").to_owned(), v.pointer("/data/organization/name").and_then(Value::as_str).unwrap_or("").to_owned())
        }
        _ => {
            let v: Value = http.get("https://api.atlassian.com/oauth/token/accessible-resources").bearer_auth(&access).send().await.map_err(|e| AppError::ServiceUnavailable(e.to_string()))?.json().await.unwrap_or_default();
            let site = v[0]["url"].as_str().and_then(|u| url::Url::parse(u).ok()).and_then(|u| u.host_str().map(str::to_owned)).unwrap_or_default();
            (site, v[0]["name"].as_str().unwrap_or("").to_owned())
        }
    };
    let sealed = crate::http::kms::seal(&state.db, ws, &access).await.map_err(|e| AppError::Internal(e.to_string()))?;
    sqlx::query(
        "insert into workspace_integrations (workspace_id, provider, status, config, token_ciphertext, connected_by) values ($1, $2, 'connected', $3, $4, $5)
         on conflict (workspace_id, provider) do update set status = 'connected', attention_reason = null, config = excluded.config,
           token_ciphertext = excluded.token_ciphertext, connected_by = excluded.connected_by, connected_at = now(), updated_at = now()",
    )
    .bind(ws)
    .bind(&provider)
    .bind(json!({ "team": team, "name": name }))
    .bind(&sealed)
    .bind(user)
    .execute(&state.db)
    .await?;
    sqlx::query("update automations set attention = null where workspace_id = $1 and trig = any($2)").bind(ws).bind(trig_of(&provider).iter().map(|s| s.to_string()).collect::<Vec<_>>()).execute(&state.db).await?;
    audit::write_logged(&state.db, Audit::person(user, "integration.connected").workspace(ws).target_named("integration", &provider).after(json!({ "account": name }))).await;
    Ok(back(&format!("connected={provider}")))
}

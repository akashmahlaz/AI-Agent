//! API tokens (tokens.html): service accounts with a role, a few
//! repositories, scopes and an end date; personal tokens people make for
//! their own scripts; and token sign-in on the API.
//!
//! A token is made on the server, shown once and stored only as its
//! SHA-256 (plus its last four characters and a fingerprint). Every request
//! that carries one goes through `guard`: the token must be live, the route
//! must be one its scopes allow, and it only works in its own workspace.
//! Opening pull requests and pushing are never allowed. Calls are counted
//! per day and per place they came from.

use std::{
    sync::LazyLock,
    time::{Duration, Instant},
};

use axum::{
    Json, Router,
    extract::{MatchedPath, Path, Query, Request, State},
    http::{HeaderMap, Method},
    middleware::Next,
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use chrono::{DateTime, Utc};
use dashmap::DashMap;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::{
    audit::{self, Actor, Audit},
    perm::{self, Authed, BaseRole, Member, Perm},
};
use crate::{
    email,
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/service-accounts", get(list_accounts).post(create_account))
        .route("/workspaces/{id}/service-accounts/{sid}", delete(revoke_account))
        .route("/workspaces/{id}/service-accounts/{sid}/rotate", post(rotate))
        .route("/workspaces/{id}/personal-tokens", get(list_personal))
        .route("/workspaces/{id}/personal-tokens/revoke-unused", post(revoke_unused))
        .route("/workspaces/{id}/personal-tokens/{tid}", delete(revoke_personal))
        .route("/me/tokens", get(my_tokens).post(create_mine))
        .route("/me/tokens/{tid}", delete(revoke_mine))
        .route("/me/cli", post(allow_cli))
        .route("/cli/token", post(cli_token))
}

/// What a token may do, in the design's words.
pub const SCOPES: [(&str, &str); 6] = [
    ("start", "Start tasks"),
    ("read", "Read tasks and transcripts"),
    ("comment", "Comment on tasks"),
    ("prstatus", "Read pull request status"),
    ("usage", "Read usage"),
    ("audit", "Read the audit log"),
];
/// The policy's longest life for a token, and the longest rotation overlap.
pub const MAX_DAYS: i64 = 365;
pub const MAX_OVERLAP_HOURS: i64 = 168;
const SA_PREFIX: &str = "lcsa_";
const PERSONAL_PREFIX: &str = "lcp_";

pub fn is_api_token(token: &str) -> bool {
    token.starts_with(SA_PREFIX) || token.starts_with(PERSONAL_PREFIX)
}

// ---------------------------------------------------------------------------
// Making and checking tokens
// ---------------------------------------------------------------------------

/// A new token, its stored hash and its fingerprint.
pub struct Minted {
    pub token: String,
    pub hash: String,
    pub last4: String,
    pub fingerprint: String,
}

pub fn mint(prefix: &str) -> AppResult<Minted> {
    let token = format!("{prefix}{}", super::workspaces::random_token()?);
    let digest = Sha256::digest(token.as_bytes());
    Ok(Minted {
        hash: super::workspaces::hash_token(&token),
        last4: token[token.len() - 4..].to_owned(),
        // The first 16 bytes of the SHA-256, as the sealed box shows it.
        fingerprint: digest[..16].iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(":"),
        token,
    })
}

/// A live token's grant.
#[derive(Clone, Debug)]
pub struct Grant {
    pub token_id: Uuid,
    pub user_id: Uuid,
    pub workspace_id: Uuid,
    pub account: Option<Uuid>,
    pub scopes: Vec<String>,
}

static CACHE: LazyLock<DashMap<String, (Grant, Instant)>> = LazyLock::new(DashMap::new);
const FRESH: Duration = Duration::from_secs(30);

/// Forget cached checks (after a revoke or rotation).
pub fn forget() {
    CACHE.clear();
}

/// Checks a token: 401 when it's unknown, revoked, past its overlap or end
/// date, its account is revoked, or its person is no longer active there.
pub async fn check(db: &PgPool, token: &str) -> AppResult<Grant> {
    let hash = super::workspaces::hash_token(token);
    if let Some(hit) = CACHE.get(&hash) {
        if hit.1.elapsed() < FRESH {
            return Ok(hit.0.clone());
        }
    }
    let row = sqlx::query(
        "select t.id, t.kind, t.workspace_id, t.user_id, t.service_account_id, coalesce(sa.scopes, t.scopes) as scopes
           from api_tokens t
           left join service_accounts sa on sa.id = t.service_account_id
           left join workspace_members m on m.workspace_id = t.workspace_id and m.user_id = t.user_id
          where t.hash = $1 and t.expires_at > now()
            and (t.status = 'live' or (t.status = 'grace' and t.grace_until > now()))
            and (t.kind = 'personal' or (sa.revoked_at is null and sa.expires_at > now()))
            and (t.kind = 'service' or m.status = 'active')",
    )
    .bind(&hash)
    .fetch_optional(db)
    .await?;
    let Some(r) = row else {
        CACHE.remove(&hash);
        return Err(AppError::Unauthorized);
    };
    let g = Grant {
        token_id: r.try_get("id")?,
        user_id: r.try_get("user_id")?,
        workspace_id: r.try_get("workspace_id")?,
        account: r.try_get("service_account_id")?,
        scopes: r.try_get("scopes")?,
    };
    CACHE.insert(hash, (g.clone(), Instant::now()));
    Ok(g)
}

/// The scope a route needs from a token; `None`: tokens can't use it.
/// Opening pull requests (and anything that pushes) is never on the list.
pub fn scope_for(method: &Method, path: &str) -> Option<&'static str> {
    let get = method == Method::GET;
    let post = method == Method::POST;
    Some(match path {
        "/auth/me" if get => "",
        "/agent/conversations" if get => "read",
        "/agent/conversations" if post => "start",
        "/agent/conversations/{id}" | "/agent/conversations/{id}/files" | "/agent/conversations/{id}/files/content" | "/agent/conversations/{id}/changes" if get => "read",
        "/agent/runs/{id}/sse" if get => "read",
        "/agent/runs" | "/agent/runs/{id}/cancel" if post => "start",
        "/agent/conversations/{id}/messages" if post => "comment",
        "/admin/usage" if get => "usage",
        // The public API. Pull requests stay a person's step.
        // lovecode's own models, for love in the terminal.
        "/v1/models" if get => "start",
        "/v1/chat/completions" if post => "start",
        "/v1/tasks" if post => "start",
        "/v1/tasks/{id}" | "/v1/tasks/{id}/events" | "/v1/tasks/{id}/work" if get => "read",
        "/v1/tasks/{id}" if method == Method::DELETE => "start",
        "/v1/tasks/{id}/messages" if post => "comment",
        "/workspaces/{id}/audit" | "/workspaces/{id}/audit/events" | "/workspaces/{id}/audit/events/{eid}" | "/workspaces/{id}/audit/histogram" | "/workspaces/{id}/audit/actors" if get => "audit",
        _ => return None,
    })
}

/// Where a call came from, for "where it's used": the caller's own label
/// (`lovecode-source` header) or what its user agent says.
pub fn source(headers: &HeaderMap) -> String {
    if let Some(s) = headers.get("lovecode-source").and_then(|v| v.to_str().ok()).map(str::trim).filter(|s| !s.is_empty()) {
        return s.chars().take(80).collect();
    }
    let ua = super::session::user_agent(headers).unwrap_or_default();
    let l = ua.to_ascii_lowercase();
    if l.contains("github-actions") || l.contains("github actions") {
        "GitHub Actions".into()
    } else if l.starts_with("curl/") {
        "curl".into()
    } else if l.contains("python") {
        "Python script".into()
    } else if l.starts_with("node") || l.contains("undici") || l.contains("axios") {
        "Node script".into()
    } else if l.starts_with("go-http-client") {
        "Go program".into()
    } else if ua.is_empty() {
        "Unknown client".into()
    } else {
        super::session::device(Some(&ua))
    }
}

/// Calls waiting to be written: (token, source) → (count, last address).
static CALLS: LazyLock<DashMap<(Uuid, String), (i32, Option<String>)>> = LazyLock::new(DashMap::new);

/// Writes the counted calls (every 30 seconds, and in tests).
pub async fn flush_calls(db: &PgPool) -> AppResult<()> {
    let keys: Vec<(Uuid, String)> = CALLS.iter().map(|e| e.key().clone()).collect();
    for k in keys {
        let Some((_, (n, ip))) = CALLS.remove(&k) else { continue };
        sqlx::query(
            "insert into api_token_calls (token_id, day, source, calls, last_at, last_ip) values ($1, current_date, $2, $3, now(), $4::inet)
             on conflict (token_id, day, source) do update set calls = api_token_calls.calls + excluded.calls, last_at = now(), last_ip = excluded.last_ip",
        )
        .bind(k.0)
        .bind(&k.1)
        .bind(n)
        .bind(ip.as_deref())
        .execute(db)
        .await?;
        sqlx::query("update api_tokens set last_used_at = now(), last_ip = $2::inet, last_source = $3 where id = $1").bind(k.0).bind(ip.as_deref()).bind(&k.1).execute(db).await?;
    }
    Ok(())
}

/// Writes the refusal to the audit log and answers 403.
async fn refused(db: PgPool, g: Grant, headers: HeaderMap, method: String, path: String, why: String) -> Response {
    let actor = if g.account.is_some() { Actor::ServiceAccount } else { Actor::Person };
    audit::write_logged(
        &db,
        Audit::new(actor, Some(g.user_id), "api.refused").workspace(g.workspace_id).failed().after(json!({ "method": method, "path": path, "why": why })).req(&headers),
    )
    .await;
    AppError::Forbidden(why).into_response()
}

/// What a token's request may do: `Err` is the reason it may not.
fn allowed(g: &Grant, method: &Method, path: &str, uri_path: &str) -> Result<(), String> {
    let Some(scope) = scope_for(method, path) else {
        return Err(if path.contains("pull-request") { "a token can never open a pull request; a person does".into() } else { "API tokens can't use this".into() });
    };
    if !scope.is_empty() && !g.scopes.iter().any(|s| s == scope) {
        let label = SCOPES.iter().find(|s| s.0 == scope).map(|s| s.1).unwrap_or(scope);
        return Err(format!("this token may not: {label}"));
    }
    // Only in its own workspace.
    if path.starts_with("/workspaces/{id}") && uri_path.split('/').nth(2).and_then(|s| s.parse::<Uuid>().ok()) != Some(g.workspace_id) {
        return Err("this token works in its own workspace only".into());
    }
    Ok(())
}

/// The middleware every route runs behind. Requests without an API token
/// pass straight through.
pub async fn guard(State(state): State<AppState>, req: Request, next: Next) -> Response {
    let token = match super::token_from_request(req.headers()) {
        Some(t) if is_api_token(t) => t.to_owned(),
        _ => return next.run(req).await,
    };
    let grant = match check(&state.db, &token).await {
        Ok(g) => g,
        Err(e) => return e.into_response(),
    };
    let path = req.extensions().get::<MatchedPath>().map(|p| p.as_str().to_owned()).unwrap_or_default();
    let method = req.method().clone();
    if let Err(why) = allowed(&grant, &method, &path, req.uri().path()) {
        return refused(state.db.clone(), grant, req.headers().clone(), method.to_string(), path, why).await;
    }
    let ip = super::session::client_ip(req.headers()).map(|i| i.to_string());
    let src = source(req.headers());
    {
        let mut e = CALLS.entry((grant.token_id, src)).or_insert((0, None));
        e.0 += 1;
        e.1 = ip;
    }
    let (headers, method_s, uri) = (req.headers().clone(), method.to_string(), req.uri().path().to_owned());
    let res = perm::PINNED.scope(grant.workspace_id, next.run(req)).await;
    if res.status() != axum::http::StatusCode::FORBIDDEN {
        return res;
    }
    // A refusal further in (a repository it can't open, a task that isn't
    // its own) goes in the log as well. Such answers are a few bytes.
    let (parts, body) = res.into_parts();
    let bytes = axum::body::to_bytes(body, 64 * 1024).await.unwrap_or_default();
    let why = serde_json::from_slice::<Value>(&bytes).ok().and_then(|v| v["message"].as_str().map(str::to_owned)).unwrap_or_else(|| "refused".into());
    let actor = if grant.account.is_some() { Actor::ServiceAccount } else { Actor::Person };
    audit::write_logged(
        &state.db,
        Audit::new(actor, Some(grant.user_id), "api.refused").workspace(grant.workspace_id).failed().after(json!({ "method": method_s, "path": uri, "why": why })).req(&headers),
    )
    .await;
    Response::from_parts(parts, axum::body::Body::from(bytes))
}

/// The signed-in caller for a token (perm::authed).
pub async fn authed(state: &AppState, token: &str) -> AppResult<Authed> {
    let g = check(&state.db, token).await?;
    Ok(Authed { user_id: g.user_id, session_id: None })
}

/// Is this user a service account's own user? (They can't push.)
pub async fn is_service_user(db: &PgPool, user_id: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar("select is_service from users where id = $1").bind(user_id).fetch_optional(db).await?.unwrap_or(false))
}

// ---------------------------------------------------------------------------
// Service accounts
// ---------------------------------------------------------------------------

async fn manager(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<Member> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require(Perm::MemberTokens)?;
    Ok(m)
}

fn check_scopes(scopes: &[String]) -> AppResult<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for s in scopes {
        let s = s.trim();
        if !SCOPES.iter().any(|x| x.0 == s) {
            return Err(AppError::BadRequest(if s.contains("pull") || s == "pr.open" { "Open pull requests is always a person.".into() } else { format!("unknown scope {s}") }));
        }
        if !out.iter().any(|x| x == s) {
            out.push(s.to_owned());
        }
    }
    if out.is_empty() {
        return Err(AppError::BadRequest("Tick at least one thing it may do.".into()));
    }
    Ok(out)
}

fn check_days(days: i64) -> AppResult<i64> {
    if !(1..=MAX_DAYS).contains(&days) {
        return Err(AppError::BadRequest(format!("Your policy caps tokens at one year ({MAX_DAYS} days).")));
    }
    Ok(days)
}

fn check_name(name: &str) -> AppResult<String> {
    let n = name.trim();
    if n.is_empty() {
        return Err(AppError::BadRequest("Give it a name, like nightly-tests.".into()));
    }
    let ok = (3..=31).contains(&n.len()) && n.starts_with(|c: char| c.is_ascii_lowercase() || c.is_ascii_digit()) && n.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !ok {
        return Err(AppError::BadRequest("Use 3 to 31 lowercase letters, numbers or dashes, starting with a letter or number.".into()));
    }
    Ok(n.to_owned())
}

/// Accounts with their tokens, 14-day call counts, places used and recent
/// audit rows, in as few queries as the list needs (no per-row queries).
async fn accounts(db: &PgPool, ws: Uuid, only: Option<Uuid>) -> AppResult<Vec<Value>> {
    let rows = sqlx::query(
        "select sa.id, sa.user_id, sa.name, sa.description, sa.group_id, g.name as group_name, sa.role, sa.role_id, r.name as role_name,
                sa.repos, sa.scopes, sa.expires_at, sa.created_at, u.display_name as creator_name, u.email as creator_email
           from service_accounts sa
           left join groups g on g.id = sa.group_id
           left join roles r on r.id = sa.role_id
           left join users u on u.id = sa.created_by
          where sa.workspace_id = $1 and sa.revoked_at is null and ($2::uuid is null or sa.id = $2)
          order by sa.created_at desc",
    )
    .bind(ws)
    .bind(only)
    .fetch_all(db)
    .await?;
    if rows.is_empty() {
        return Ok(vec![]);
    }
    let ids: Vec<Uuid> = rows.iter().map(|r| r.try_get("id")).collect::<Result<_, _>>()?;
    let users: Vec<Uuid> = rows.iter().map(|r| r.try_get("user_id")).collect::<Result<_, _>>()?;
    let tokens = sqlx::query(
        "select id, service_account_id, name, last4, created_at, last_used_at, host(last_ip) as ip, last_source, status, grace_until
           from api_tokens where service_account_id = any($1) and (status = 'live' or (status = 'grace' and grace_until > now()))
          order by created_at desc",
    )
    .bind(&ids)
    .fetch_all(db)
    .await?;
    let calls = sqlx::query(
        "select t.service_account_id, c.day, c.source, sum(c.calls)::bigint as n, max(c.last_at) as last_at
           from api_token_calls c join api_tokens t on t.id = c.token_id
          where t.service_account_id = any($1) and c.day > current_date - 14
          group by 1, 2, 3",
    )
    .bind(&ids)
    .fetch_all(db)
    .await?;
    let recent = sqlx::query(
        "select * from (
            select a.user_id, a.action, a.target_label, a.after, a.outcome, host(a.ip_address) as ip, a.created_at,
                   row_number() over (partition by a.user_id order by a.created_at desc) as n
              from audit_logs a where a.workspace_id = $1 and a.user_id = any($2)
         ) x where n <= 4 order by created_at desc",
    )
    .bind(ws)
    .bind(&users)
    .fetch_all(db)
    .await?;
    let today = Utc::now().date_naive();
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let id: Uuid = r.try_get("id")?;
        let uid: Uuid = r.try_get("user_id")?;
        let mut spark = [0i64; 14];
        let mut places: std::collections::BTreeMap<String, (i64, DateTime<Utc>)> = Default::default();
        for c in calls.iter().filter(|c| c.try_get::<Uuid, _>("service_account_id").is_ok_and(|x| x == id)) {
            let day: chrono::NaiveDate = c.try_get("day")?;
            let n: i64 = c.try_get("n")?;
            let ago = (today - day).num_days();
            if (0..14).contains(&ago) {
                spark[13 - ago as usize] += n;
            }
            if ago < 7 {
                let at: DateTime<Utc> = c.try_get("last_at")?;
                let e = places.entry(c.try_get("source")?).or_insert((0, at));
                e.0 += n;
                e.1 = e.1.max(at);
            }
        }
        let toks: Vec<Value> = tokens
            .iter()
            .filter(|t| t.try_get::<Uuid, _>("service_account_id").is_ok_and(|x| x == id))
            .map(|t| {
                Ok(json!({
                    "id": t.try_get::<Uuid, _>("id")?, "name": t.try_get::<String, _>("name")?, "last4": t.try_get::<String, _>("last4")?,
                    "createdAt": t.try_get::<DateTime<Utc>, _>("created_at")?, "lastUsedAt": t.try_get::<Option<DateTime<Utc>>, _>("last_used_at")?,
                    "lastIp": t.try_get::<Option<String>, _>("ip")?, "lastSource": t.try_get::<Option<String>, _>("last_source")?,
                    "status": t.try_get::<String, _>("status")?, "graceUntil": t.try_get::<Option<DateTime<Utc>>, _>("grace_until")?,
                }))
            })
            .collect::<AppResult<_>>()?;
        let last = toks.iter().filter_map(|t| t["lastUsedAt"].as_str().map(|s| (s.to_owned(), t.clone()))).max_by(|a, b| a.0.cmp(&b.0));
        let log: Vec<Value> = recent
            .iter()
            .filter(|a| a.try_get::<Option<Uuid>, _>("user_id").ok().flatten() == Some(uid))
            .map(|a| {
                let action: String = a.try_get("action")?;
                let after: Option<Value> = a.try_get("after")?;
                Ok(json!({
                    "at": a.try_get::<DateTime<Utc>, _>("created_at")?, "action": &action,
                    "text": super::audit_read::describe(&action, a.try_get::<Option<String>, _>("target_label")?.as_deref(), &None, &after),
                    "failed": a.try_get::<String, _>("outcome")? == "failure", "ip": a.try_get::<Option<String>, _>("ip")?,
                }))
            })
            .collect::<AppResult<_>>()?;
        let role: String = r.try_get("role")?;
        out.push(json!({
            "id": id,
            "name": r.try_get::<String, _>("name")?,
            "description": r.try_get::<String, _>("description")?,
            "group": { "id": r.try_get::<Option<Uuid>, _>("group_id")?, "name": r.try_get::<Option<String>, _>("group_name")? },
            "role": { "key": &role, "id": r.try_get::<Option<Uuid>, _>("role_id")?,
                      "name": r.try_get::<Option<String>, _>("role_name")?.unwrap_or_else(|| BaseRole::parse(&role).map(|b| b.label().to_owned()).unwrap_or(role.clone())) },
            "repos": r.try_get::<Vec<String>, _>("repos")?,
            "scopes": r.try_get::<Vec<String>, _>("scopes")?,
            "expiresAt": r.try_get::<DateTime<Utc>, _>("expires_at")?,
            "createdAt": r.try_get::<DateTime<Utc>, _>("created_at")?,
            "createdBy": r.try_get::<Option<String>, _>("creator_name")?.or(r.try_get::<Option<String>, _>("creator_email")?),
            "tokens": toks,
            "lastUsedAt": last.as_ref().map(|l| l.1["lastUsedAt"].clone()),
            "lastIp": last.as_ref().map(|l| l.1["lastIp"].clone()),
            "lastSource": last.as_ref().map(|l| l.1["lastSource"].clone()),
            "calls": spark,
            "uses": places.into_iter().map(|(k, (n, at))| json!({ "source": k, "calls": n, "lastAt": at })).collect::<Vec<_>>(),
            "recent": log,
        }));
    }
    Ok(out)
}

/// GET /workspaces/{id}/service-accounts
pub async fn list_accounts(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    manager(&state, &headers, ws).await?;
    Ok(Json(json!({
        "accounts": accounts(&state.db, ws, None).await?,
        "policy": { "maxDays": MAX_DAYS, "maxOverlapHours": MAX_OVERLAP_HOURS },
        "scopes": SCOPES.iter().map(|s| json!({ "key": s.0, "label": s.1 })).collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewAccount {
    name: String,
    #[serde(default)]
    description: String,
    group_id: Uuid,
    /// "member", "viewer" or a custom role's id.
    role: String,
    repos: Vec<String>,
    scopes: Vec<String>,
    expires_in_days: i64,
}

/// POST /workspaces/{id}/service-accounts: the account and its first token,
/// shown this once.
pub async fn create_account(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<NewAccount>) -> AppResult<Json<Value>> {
    let m = manager(&state, &headers, ws).await?;
    if m.kind != perm::Kind::Team {
        return Err(AppError::BadRequest("Service accounts belong to team workspaces.".into()));
    }
    let name = check_name(&b.name)?;
    let scopes = check_scopes(&b.scopes)?;
    let days = check_days(b.expires_in_days)?;
    let (role, role_id) = match BaseRole::parse(&b.role) {
        Some(r @ (BaseRole::Member | BaseRole::Viewer)) => (r.key().to_owned(), None),
        Some(_) => return Err(AppError::BadRequest("A service account is a Member, a Viewer or a custom role.".into())),
        None => {
            let id: Uuid = b.role.parse().map_err(|_| AppError::BadRequest("unknown role".into()))?;
            let ok: Option<Uuid> = sqlx::query_scalar("select id from roles where id = $1 and workspace_id = $2").bind(id).bind(ws).fetch_optional(&state.db).await?;
            ok.ok_or_else(|| AppError::BadRequest("unknown role".into()))?;
            ("member".to_owned(), Some(id))
        }
    };
    // Its repositories come from its group's.
    let group_repos: Vec<String> = sqlx::query_scalar("select lower(gr.repo) from group_repos gr join groups g on g.id = gr.group_id where g.id = $1 and g.workspace_id = $2")
        .bind(b.group_id)
        .bind(ws)
        .fetch_all(&state.db)
        .await?;
    let gname: Option<String> = sqlx::query_scalar("select name from groups where id = $1 and workspace_id = $2").bind(b.group_id).bind(ws).fetch_optional(&state.db).await?;
    let gname = gname.ok_or_else(|| AppError::BadRequest("unknown group".into()))?;
    let mut repos: Vec<String> = Vec::new();
    for r in &b.repos {
        let l = r.trim().to_lowercase();
        let found = group_repos.iter().find(|g| **g == l || g.rsplit('/').next() == Some(l.as_str()));
        match found {
            Some(full) if !repos.contains(full) => repos.push(full.clone()),
            Some(_) => {}
            None => return Err(AppError::BadRequest(format!("{r} isn't one of {gname}'s repositories."))),
        }
    }
    if repos.is_empty() {
        return Err(AppError::BadRequest("Pick at least one repository.".into()));
    }
    let id = Uuid::now_v7();
    let uid = Uuid::now_v7();
    let tok = mint(SA_PREFIX)?;
    let mut tx = state.db.begin().await?;
    sqlx::query("insert into users (id, email, display_name, is_service, current_workspace_id) values ($1, $2, $3, true, $4)")
        .bind(uid)
        .bind(format!("sa-{}@service-accounts.lovecode.invalid", id.simple()))
        .bind(&name)
        .bind(ws)
        .execute(&mut *tx)
        .await?;
    let made = sqlx::query(
        "insert into service_accounts (id, workspace_id, user_id, name, description, group_id, role, role_id, repos, scopes, expires_at, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() + make_interval(days => $11::int), $12)",
    )
    .bind(id)
    .bind(ws)
    .bind(uid)
    .bind(&name)
    .bind(b.description.trim().chars().take(200).collect::<String>())
    .bind(b.group_id)
    .bind(&role)
    .bind(role_id)
    .bind(&repos)
    .bind(&scopes)
    .bind(days as i32)
    .bind(m.user_id)
    .execute(&mut *tx)
    .await;
    match made {
        Err(sqlx::Error::Database(e)) if e.constraint() == Some("service_accounts_name_idx") => {
            return Err(AppError::Conflict(format!("There's already a service account called {name}.")));
        }
        other => {
            other?;
        }
    }
    insert_token(&mut tx, &tok, "service", ws, uid, Some(id), "main", &[], days, m.user_id).await?;
    audit::write(
        &mut *tx,
        Audit::person(m.user_id, "service_account.created")
            .workspace(ws)
            .target("service_account", id, Some(&name))
            .after(json!({ "group": gname, "role": role, "roleId": role_id, "repos": repos, "scopes": scopes, "days": days, "tokenLast4": tok.last4 }))
            .req(&headers),
    )
    .await?;
    tx.commit().await?;
    let account = accounts(&state.db, ws, Some(id)).await?.pop();
    Ok(Json(json!({ "account": account, "token": tok.token, "fingerprint": tok.fingerprint })))
}

#[allow(clippy::too_many_arguments)]
async fn insert_token(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tok: &Minted,
    kind: &str,
    ws: Uuid,
    user: Uuid,
    account: Option<Uuid>,
    name: &str,
    scopes: &[String],
    days: i64,
    by: Uuid,
) -> AppResult<Uuid> {
    let id = Uuid::now_v7();
    sqlx::query(
        "insert into api_tokens (id, kind, workspace_id, user_id, service_account_id, name, last4, hash, fingerprint, scopes, expires_at, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                 -- A service account's token ends with the account.
                 coalesce((select expires_at from service_accounts where id = $5), now() + make_interval(days => $11::int)), $12)",
    )
    .bind(id)
    .bind(kind)
    .bind(ws)
    .bind(user)
    .bind(account)
    .bind(name)
    .bind(&tok.last4)
    .bind(&tok.hash)
    .bind(&tok.fingerprint)
    .bind(scopes)
    .bind(days as i32)
    .bind(by)
    .execute(&mut **tx)
    .await?;
    Ok(id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rotate {
    /// 0 (stop now), 1, 24 or 168.
    overlap_hours: i64,
}

/// POST /workspaces/{id}/service-accounts/{sid}/rotate: a new main token
/// now; the old one keeps working for the overlap, then stops.
pub async fn rotate(State(state): State<AppState>, headers: HeaderMap, Path((ws, sid)): Path<(Uuid, Uuid)>, Json(b): Json<Rotate>) -> AppResult<Json<Value>> {
    let m = manager(&state, &headers, ws).await?;
    if !(0..=MAX_OVERLAP_HOURS).contains(&b.overlap_hours) {
        return Err(AppError::BadRequest("The longest overlap allowed is 7 days.".into()));
    }
    let acc = sqlx::query("select user_id, name, expires_at from service_accounts where id = $1 and workspace_id = $2 and revoked_at is null")
        .bind(sid)
        .bind(ws)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such service account".into()))?;
    let uid: Uuid = acc.try_get("user_id")?;
    let name: String = acc.try_get("name")?;
    let tok = mint(SA_PREFIX)?;
    let mut tx = state.db.begin().await?;
    // Earlier overlaps end now; the current main token gets the new overlap.
    sqlx::query("update api_tokens set status = 'revoked', revoked_at = now(), revoked_by = $2 where service_account_id = $1 and status = 'grace'").bind(sid).bind(m.user_id).execute(&mut *tx).await?;
    let until: Option<DateTime<Utc>> = if b.overlap_hours == 0 {
        sqlx::query("update api_tokens set status = 'revoked', revoked_at = now(), revoked_by = $2, name = 'previous' where service_account_id = $1 and status = 'live'").bind(sid).bind(m.user_id).execute(&mut *tx).await?;
        None
    } else {
        sqlx::query_scalar(
            "update api_tokens set status = 'grace', grace_until = now() + make_interval(hours => $2::int), name = 'previous'
              where service_account_id = $1 and status = 'live' returning grace_until",
        )
        .bind(sid)
        .bind(b.overlap_hours as i32)
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .max()
    };
    insert_token(&mut tx, &tok, "service", ws, uid, Some(sid), "main", &[], MAX_DAYS, m.user_id).await?;
    audit::write(
        &mut *tx,
        Audit::person(m.user_id, "service_account.rotated").workspace(ws).target("service_account", sid, Some(&name)).after(json!({ "overlapHours": b.overlap_hours, "oldStopsAt": until, "tokenLast4": tok.last4 })).req(&headers),
    )
    .await?;
    tx.commit().await?;
    forget();
    Ok(Json(json!({ "token": tok.token, "fingerprint": tok.fingerprint, "oldStopsAt": until, "account": accounts(&state.db, ws, Some(sid)).await?.pop() })))
}

#[derive(Deserialize, Default)]
pub struct Confirm {
    #[serde(default)]
    confirm: String,
}

/// DELETE /workspaces/{id}/service-accounts/{sid} {confirm: its name}:
/// every token stops at once; running tasks finish, new calls get a 401.
pub async fn revoke_account(State(state): State<AppState>, headers: HeaderMap, Path((ws, sid)): Path<(Uuid, Uuid)>, body: Option<Json<Confirm>>) -> AppResult<Json<Value>> {
    let m = manager(&state, &headers, ws).await?;
    let name: Option<String> = sqlx::query_scalar("select name from service_accounts where id = $1 and workspace_id = $2 and revoked_at is null").bind(sid).bind(ws).fetch_optional(&state.db).await?;
    let name = name.ok_or_else(|| AppError::NotFound("no such service account".into()))?;
    if body.map(|b| b.0.confirm).unwrap_or_default().trim() != name {
        return Err(AppError::BadRequest(format!("Type {name} to confirm.")));
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("update service_accounts set revoked_at = now(), revoked_by = $2 where id = $1").bind(sid).bind(m.user_id).execute(&mut *tx).await?;
    let n = sqlx::query("update api_tokens set status = 'revoked', revoked_at = now(), revoked_by = $2 where service_account_id = $1 and status <> 'revoked'")
        .bind(sid)
        .bind(m.user_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    audit::write(&mut *tx, Audit::person(m.user_id, "service_account.revoked").workspace(ws).target("service_account", sid, Some(&name)).after(json!({ "tokens": n })).req(&headers)).await?;
    tx.commit().await?;
    forget();
    Ok(Json(json!({ "ok": true, "tokens": n })))
}

// ---------------------------------------------------------------------------
// Personal tokens
// ---------------------------------------------------------------------------

const PERSONAL_COLUMNS: &str = "t.id, t.user_id, u.display_name, u.email, t.name, t.last4, t.scopes, t.created_at, t.last_used_at, t.expires_at, t.status,
    case when t.status = 'revoked' then 'revoked' when m.status is distinct from 'active' then 'stopped' when t.expires_at <= now() then 'ended' else 'live' end as state,
    m.status as member_status";

fn personal_json(r: &sqlx::postgres::PgRow) -> AppResult<Value> {
    let email: String = r.try_get("email")?;
    Ok(json!({
        "id": r.try_get::<Uuid, _>("id")?,
        "user": { "id": r.try_get::<Uuid, _>("user_id")?, "name": r.try_get::<Option<String>, _>("display_name")?.unwrap_or_else(|| email.clone()), "email": email },
        "name": r.try_get::<String, _>("name")?,
        "last4": r.try_get::<String, _>("last4")?,
        "scopes": r.try_get::<Vec<String>, _>("scopes")?,
        "createdAt": r.try_get::<DateTime<Utc>, _>("created_at")?,
        "lastUsedAt": r.try_get::<Option<DateTime<Utc>>, _>("last_used_at")?,
        "expiresAt": r.try_get::<DateTime<Utc>, _>("expires_at")?,
        "state": r.try_get::<String, _>("state")?,
        "memberStatus": r.try_get::<Option<String>, _>("member_status")?,
    }))
}

/// GET /workspaces/{id}/personal-tokens: every person's tokens (not revoked).
pub async fn list_personal(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    manager(&state, &headers, ws).await?;
    let sql = format!(
        "select {PERSONAL_COLUMNS} from api_tokens t join users u on u.id = t.user_id
           left join workspace_members m on m.workspace_id = t.workspace_id and m.user_id = t.user_id
          where t.workspace_id = $1 and t.kind = 'personal' and t.status <> 'revoked' order by t.created_at desc limit 500"
    );
    let rows = sqlx::query(sqlx::AssertSqlSafe(sql)).bind(ws).fetch_all(&state.db).await?;
    Ok(Json(json!({ "tokens": rows.iter().map(personal_json).collect::<AppResult<Vec<_>>>()? })))
}

async fn tell_owner(state: &AppState, ws: Uuid, email_to: &str, token_name: &str, by: &str) {
    let mail = email::simple(
        "token_revoked",
        email_to,
        format!("Your API token \u{201c}{token_name}\u{201d} was revoked"),
        &[format!("{by} revoked your personal API token \u{201c}{token_name}\u{201d}. Scripts that use it get a 401 from now on."), "You can make a new one in your settings.".to_owned()],
        ("Open settings", &format!("{}/settings", state.config.web_origin.trim_end_matches('/'))),
        Some(ws),
    );
    if let Err(err) = state.mailer.send(&state.db, mail).await {
        tracing::warn!("could not send the token email: {err}");
    }
}

/// Revokes personal tokens by id (in this workspace); gives back who owned them.
async fn revoke_personal_ids(state: &AppState, ws: Uuid, ids: &[Uuid], by: Uuid, headers: &HeaderMap, kind: &str) -> AppResult<Vec<(String, String, Uuid)>> {
    let rows = sqlx::query(
        "update api_tokens t set status = 'revoked', revoked_at = now(), revoked_by = $3
           from users u where u.id = t.user_id and t.workspace_id = $1 and t.id = any($2) and t.kind = 'personal' and t.status <> 'revoked'
         returning t.id, t.name, u.email",
    )
    .bind(ws)
    .bind(ids)
    .bind(by)
    .fetch_all(&state.db)
    .await?;
    forget();
    let out: Vec<(String, String, Uuid)> = rows.iter().map(|r| Ok((r.try_get("email")?, r.try_get("name")?, r.try_get("id")?))).collect::<AppResult<_>>()?;
    for (email, name, id) in &out {
        audit::write(&state.db, Audit::person(by, kind).workspace(ws).target("token", *id, Some(name)).after(json!({ "owner": email })).req(headers)).await?;
    }
    Ok(out)
}

async fn name_of(db: &PgPool, user: Uuid) -> String {
    sqlx::query_scalar::<_, Option<String>>("select coalesce(display_name, email) from users where id = $1").bind(user).fetch_one(db).await.ok().flatten().unwrap_or_else(|| "An admin".into())
}

/// DELETE /workspaces/{id}/personal-tokens/{tid}: revoke one; its owner
/// gets an email. A revoke can't be undone.
pub async fn revoke_personal(State(state): State<AppState>, headers: HeaderMap, Path((ws, tid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let m = manager(&state, &headers, ws).await?;
    let done = revoke_personal_ids(&state, ws, &[tid], m.user_id, &headers, "token.revoked").await?;
    if done.is_empty() {
        return Err(AppError::NotFound("no such token".into()));
    }
    let by = name_of(&state.db, m.user_id).await;
    for (email, name, _) in &done {
        tell_owner(&state, ws, email, name, &by).await;
    }
    Ok(Json(json!({ "ok": true })))
}

/// POST /workspaces/{id}/personal-tokens/revoke-unused: every token nobody
/// used in 30 days; their owners get an email.
pub async fn revoke_unused(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let m = manager(&state, &headers, ws).await?;
    let ids: Vec<Uuid> = sqlx::query_scalar(
        "select id from api_tokens where workspace_id = $1 and kind = 'personal' and status <> 'revoked'
            and coalesce(last_used_at, created_at) < now() - interval '30 days'",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let done = revoke_personal_ids(&state, ws, &ids, m.user_id, &headers, "token.revoked_unused").await?;
    let by = name_of(&state.db, m.user_id).await;
    for (email, name, _) in &done {
        tell_owner(&state, ws, email, name, &by).await;
    }
    Ok(Json(json!({ "revoked": done.len() })))
}

#[derive(Deserialize)]
pub struct MineQuery {
    workspace: Option<Uuid>,
}

/// GET /me/tokens?workspace=: the person's own tokens.
pub async fn my_tokens(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<MineQuery>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let sql = format!(
        "select {PERSONAL_COLUMNS} from api_tokens t join users u on u.id = t.user_id
           left join workspace_members m on m.workspace_id = t.workspace_id and m.user_id = t.user_id
          where t.user_id = $1 and t.kind = 'personal' and t.status <> 'revoked' and ($2::uuid is null or t.workspace_id = $2)
          order by t.created_at desc"
    );
    let rows = sqlx::query(sqlx::AssertSqlSafe(sql)).bind(auth.user_id).bind(q.workspace).fetch_all(&state.db).await?;
    Ok(Json(json!({ "tokens": rows.iter().map(personal_json).collect::<AppResult<Vec<_>>>()? })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewPersonal {
    workspace_id: Uuid,
    name: String,
    scopes: Vec<String>,
    expires_in_days: i64,
}

/// POST /me/tokens: a personal token that acts as the person in one
/// workspace, shown this once. It stops when they're suspended or removed.
pub async fn create_mine(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<NewPersonal>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    if auth.session_id.is_none() && super::token_from_request(&headers).is_some_and(is_api_token) {
        return Err(AppError::Forbidden("a token can't make tokens".into()));
    }
    let m = perm::member(&state.db, b.workspace_id, auth.user_id).await?;
    let name = b.name.trim();
    if name.is_empty() || name.len() > 60 {
        return Err(AppError::BadRequest("Give it a name of up to 60 characters.".into()));
    }
    let scopes = check_scopes(&b.scopes)?;
    // A token can't do more than its person.
    for (s, p) in [("start", Perm::TaskStart), ("read", Perm::TaskRead), ("usage", Perm::BillingUsage), ("audit", Perm::AuditRead)] {
        if scopes.iter().any(|x| x == s) && !m.can(p) {
            return Err(AppError::Forbidden(format!("your role here doesn't allow {s}")));
        }
    }
    let days = check_days(b.expires_in_days)?;
    let tok = mint(PERSONAL_PREFIX)?;
    let mut tx = state.db.begin().await?;
    let id = insert_token(&mut tx, &tok, "personal", b.workspace_id, auth.user_id, None, name, &scopes, days, auth.user_id).await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "token.created").workspace(b.workspace_id).target("token", id, Some(name)).after(json!({ "scopes": scopes, "days": days, "last4": tok.last4 })).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id, "token": tok.token, "fingerprint": tok.fingerprint, "last4": tok.last4 })))
}

// ---------------------------------------------------------------------------
// `love login`
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AllowCli {
    workspace_id: Uuid,
    /// The computer, as it calls itself.
    name: String,
    /// S256 of the verifier only that terminal knows.
    challenge: String,
}

/// POST /me/cli: the person said yes in the browser. Gives a code the
/// terminal changes for a token of its own (`/cli/token`).
pub async fn allow_cli(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<AllowCli>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    if super::token_from_request(&headers).is_some_and(is_api_token) {
        return Err(AppError::Forbidden("a token can't make tokens".into()));
    }
    perm::member(&state.db, b.workspace_id, auth.user_id).await?;
    if b.challenge.len() != 43 || !b.challenge.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
        return Err(AppError::BadRequest("Start again with love login: this link isn't whole.".into()));
    }
    let name: String = b.name.chars().filter(|c| !c.is_control()).take(40).collect();
    let name = if name.trim().is_empty() { "a terminal" } else { name.trim() };
    let code = super::workspaces::random_token()?;
    sqlx::query("delete from cli_logins where expires_at < now()").execute(&state.db).await?;
    sqlx::query("insert into cli_logins (code_hash, challenge, user_id, workspace_id, name) values ($1, $2, $3, $4, $5)")
        .bind(super::workspaces::hash_token(&code))
        .bind(&b.challenge)
        .bind(auth.user_id)
        .bind(b.workspace_id)
        .bind(name)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "code": code })))
}

#[derive(Deserialize)]
pub struct CliCode {
    code: String,
    verifier: String,
}

/// POST /cli/token {code, verifier}: the terminal's own token, named after
/// the computer and revoked in Settings like any other. No sign-in: the code
/// and the verifier are the proof.
pub async fn cli_token(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<CliCode>) -> AppResult<Json<Value>> {
    use base64ct::{Base64UrlUnpadded, Encoding};
    super::limit::check(&[(&format!("cli:{}", super::limit::ip_key(&headers)), 30, Duration::from_secs(600))])?;
    let refused = || AppError::BadRequest("That code didn't work. It is good once, for ten minutes.".into());
    // Taken away whatever comes next: a code is good for one try.
    let r = sqlx::query("delete from cli_logins where code_hash = $1 returning challenge, user_id, workspace_id, name, expires_at > now() as live")
        .bind(super::workspaces::hash_token(b.code.trim()))
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(refused)?;
    let proof = Base64UrlUnpadded::encode_string(&Sha256::digest(b.verifier.as_bytes()));
    if !r.try_get::<bool, _>("live")? || proof != r.try_get::<String, _>("challenge")? {
        return Err(refused());
    }
    let (user, ws): (Uuid, Uuid) = (r.try_get("user_id")?, r.try_get("workspace_id")?);
    let m = perm::member(&state.db, ws, user).await?;
    // What love does up there, as far as the person may.
    let scopes: Vec<String> = [("start", Perm::TaskStart), ("read", Perm::TaskRead), ("comment", Perm::TaskRead)].into_iter().filter(|(_, p)| m.can(*p)).map(|(s, _)| s.to_owned()).collect();
    let name = format!("love on {}", r.try_get::<String, _>("name")?);
    let tok = mint(PERSONAL_PREFIX)?;
    let mut tx = state.db.begin().await?;
    let id = insert_token(&mut tx, &tok, "personal", ws, user, None, &name, &scopes, MAX_DAYS, user).await?;
    audit::write(&mut *tx, Audit::person(user, "token.created").workspace(ws).target("token", id, Some(&name)).after(json!({ "scopes": scopes, "days": MAX_DAYS, "last4": tok.last4, "via": "love login" })).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "token": tok.token, "workspaceId": ws })))
}

/// DELETE /me/tokens/{tid}: the person revokes one of their own.
pub async fn revoke_mine(State(state): State<AppState>, headers: HeaderMap, Path(tid): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let r = sqlx::query("update api_tokens set status = 'revoked', revoked_at = now(), revoked_by = $2 where id = $1 and user_id = $2 and kind = 'personal' and status <> 'revoked' returning workspace_id, name")
        .bind(tid)
        .bind(auth.user_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such token".into()))?;
    forget();
    let name: String = r.try_get("name")?;
    audit::write(&state.db, Audit::person(auth.user_id, "token.revoked").workspace(r.try_get("workspace_id")?).target("token", tid, Some(&name)).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

/// Ends overlaps that ran out and reminds owners 14 days before an end.
pub async fn daily(state: &AppState) -> AppResult<()> {
    sqlx::query("update api_tokens set status = 'revoked', revoked_at = grace_until where status = 'grace' and grace_until <= now()").execute(&state.db).await?;
    // Service accounts: the owning group's lead (else whoever made it).
    let due = sqlx::query(
        "update service_accounts sa set reminded_at = now()
           from users u where u.id = coalesce((select g.lead_id from groups g where g.id = sa.group_id), sa.created_by)
            and sa.revoked_at is null and sa.reminded_at is null and sa.expires_at between now() and now() + interval '14 days'
         returning sa.workspace_id, sa.name, sa.expires_at, u.email",
    )
    .fetch_all(&state.db)
    .await?;
    let personal = sqlx::query(
        "update api_tokens t set reminded_at = now()
           from users u where u.id = t.user_id and t.kind = 'personal' and t.status = 'live' and t.reminded_at is null
            and t.expires_at between now() and now() + interval '14 days'
         returning t.workspace_id, t.name, t.expires_at, u.email",
    )
    .fetch_all(&state.db)
    .await?;
    let web = state.config.web_origin.trim_end_matches('/').to_owned();
    for (r, what, link) in due.iter().map(|r| (r, "service account", format!("{web}/admin/tokens"))).chain(personal.iter().map(|r| (r, "API token", format!("{web}/settings")))) {
        let name: String = r.try_get("name")?;
        let at: DateTime<Utc> = r.try_get("expires_at")?;
        let mail = email::simple(
            "token_ending",
            &r.try_get::<String, _>("email")?,
            format!("The {what} \u{201c}{name}\u{201d} stops working on {}", at.format("%B %-d")),
            &[format!("The {what} \u{201c}{name}\u{201d} stops working on {}. Rotate it before then, or anything that uses it gets a 401.", at.format("%B %-d, %Y"))],
            ("Look at it", &link),
            Some(r.try_get("workspace_id")?),
        );
        if let Err(err) = state.mailer.send(&state.db, mail).await {
            tracing::warn!("could not send the expiry reminder: {err}");
        }
    }
    Ok(())
}

pub fn spawn_jobs(state: AppState) {
    let db = state.db.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(30));
        loop {
            tick.tick().await;
            if let Err(err) = flush_calls(&db).await {
                tracing::warn!("could not write token call counts: {err}");
            }
        }
    });
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(3600));
        loop {
            tick.tick().await;
            if let Err(err) = daily(&state).await {
                tracing::warn!("token job failed: {err}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_prefixed_hashed_and_fingerprinted() {
        let t = mint(SA_PREFIX).unwrap();
        assert!(t.token.starts_with("lcsa_") && t.token.len() > 40);
        assert_eq!(t.last4, &t.token[t.token.len() - 4..]);
        assert_eq!(t.fingerprint.split(':').count(), 16);
        assert_ne!(t.hash, t.token);
        assert!(is_api_token(&t.token) && is_api_token("lcp_x") && !is_api_token("v1.abc"));
    }

    #[test]
    fn routes_need_scopes_and_never_open_pull_requests() {
        assert_eq!(scope_for(&Method::POST, "/agent/conversations"), Some("start"));
        assert_eq!(scope_for(&Method::GET, "/agent/conversations/{id}"), Some("read"));
        assert_eq!(scope_for(&Method::POST, "/agent/conversations/{id}/messages"), Some("comment"));
        assert_eq!(scope_for(&Method::POST, "/agent/conversations/{id}/pull-request"), None);
        assert_eq!(scope_for(&Method::DELETE, "/agent/conversations/{id}"), None);
        assert_eq!(scope_for(&Method::POST, "/workspaces/{id}/service-accounts"), None);
        assert!(check_name("nightly-tests").is_ok() && check_name("Nightly").is_err() && check_name("ab").is_err());
        assert!(check_scopes(&["start".into(), "pr.open".into()]).is_err());
        assert!(check_days(366).is_err() && check_days(90).is_ok());
    }
}

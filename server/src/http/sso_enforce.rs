//! Enforcing company sign-in (sso.html → Enforce): who would be signed
//! out, a rollout with a warning period and reminders, enforcing now, and
//! the gate that keeps everyone with a verified address on single sign-on
//! once it's enforced. The owner stays the way in if the identity provider
//! is down (every such use is in the audit log).

use std::collections::HashMap;
use std::sync::{LazyLock, RwLock};
use std::time::{Duration, Instant};

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Authed, BaseRole, Member},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/sso/enforcement", get(show).put(save))
        .route("/workspaces/{id}/sso/enforce", post(enforce_now))
        .route("/workspaces/{id}/members/{uid}/sso-reminder", post(remind))
}

async fn admin(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require_admin()?;
    m.require(perm::Perm::PolicySso)?;
    Ok((auth, m))
}

/// Workspaces where it's enforced now: their verified domains and whether
/// outside collaborators keep other sign-ins. Read every 30 seconds.
type Enforced = HashMap<Uuid, (Vec<String>, bool)>;
static ENFORCED: LazyLock<RwLock<(Enforced, Option<Instant>)>> = LazyLock::new(|| RwLock::new((HashMap::new(), None)));
/// Each session's sign-in method, briefly.
static METHODS: LazyLock<dashmap::DashMap<Uuid, (Option<String>, Instant)>> = LazyLock::new(dashmap::DashMap::new);

async fn enforced(db: &PgPool) -> AppResult<Enforced> {
    if let Ok(g) = ENFORCED.read() {
        if g.1.is_some_and(|t| t.elapsed() < Duration::from_secs(30)) {
            return Ok(g.0.clone());
        }
    }
    let rows = sqlx::query(
        "select e.workspace_id, e.allow_external,
                coalesce((select array_agg(lower(d.domain)) from workspace_domains d where d.workspace_id = e.workspace_id and d.verified_at is not null), '{}') as domains
           from sso_enforcement e where e.enforced_at is not null",
    )
    .fetch_all(db)
    .await?;
    let mut map = HashMap::new();
    for r in rows {
        map.insert(r.try_get("workspace_id")?, (r.try_get("domains")?, r.try_get("allow_external")?));
    }
    if let Ok(mut g) = ENFORCED.write() {
        *g = (map.clone(), Some(Instant::now()));
    }
    Ok(map)
}

fn forget() {
    if let Ok(mut g) = ENFORCED.write() {
        g.1 = None;
    }
}

fn affected(email: &str, domains: &[String], allow_external: bool) -> bool {
    let d = email.rsplit('@').next().unwrap_or("").to_ascii_lowercase();
    domains.contains(&d) || !allow_external
}

/// The gate: in a workspace where single sign-on is enforced, someone with
/// a verified address (or anyone, when outside collaborators don't keep
/// their sign-in) must have signed in through it. API tokens and the
/// owner (the break-glass way in) pass.
pub async fn gate(state: &AppState, m: &Member, auth: &Authed) -> AppResult<()> {
    if m.role == BaseRole::Owner {
        return Ok(());
    }
    let Some(sid) = auth.session_id else { return Ok(()) };
    let map = enforced(&state.db).await?;
    let Some((domains, ext)) = map.get(&m.workspace_id) else { return Ok(()) };
    let method = match METHODS.get(&sid).filter(|x| x.1.elapsed() < Duration::from_secs(60)).map(|x| x.0.clone()) {
        Some(x) => x,
        None => {
            let x: Option<String> = sqlx::query_scalar("select method from auth_sessions where id = $1").bind(sid).fetch_optional(&state.db).await?.flatten();
            METHODS.insert(sid, (x.clone(), Instant::now()));
            x
        }
    };
    if method.as_deref() == Some("oidc") {
        return Ok(());
    }
    let email: String = sqlx::query_scalar("select email from users where id = $1").bind(m.user_id).fetch_one(&state.db).await?;
    if !affected(&email, domains, *ext) {
        return Ok(());
    }
    let slug: Option<String> = sqlx::query_scalar("select slug from workspaces where id = $1").bind(m.workspace_id).fetch_optional(&state.db).await?.flatten();
    Err(AppError::Detail(
        StatusCode::FORBIDDEN,
        "sso_required",
        "This workspace asks you to sign in through single sign-on.".into(),
        json!({ "start": slug.map(|s| format!("{}/sso/{s}/oidc/start", state.config.oauth_redirect_base.trim_end_matches('/'))) }),
    ))
}

/// Everyone in the workspace and how they last signed in.
async fn people(db: &PgPool, ws: Uuid) -> AppResult<Vec<Value>> {
    let domains: Vec<String> = sqlx::query_scalar("select lower(domain) from workspace_domains where workspace_id = $1 and verified_at is not null").bind(ws).fetch_all(db).await?;
    let rows = sqlx::query(
        "select u.id, coalesce(nullif(u.display_name, ''), u.email) as name, u.email, m.status, m.role,
                (select s.method from auth_sessions s where s.user_id = u.id order by s.created_at desc limit 1) as method,
                (select max(coalesce(s.last_seen_at, s.created_at)) from auth_sessions s where s.user_id = u.id) as seen
           from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and m.status <> 'removed' order by lower(coalesce(nullif(u.display_name, ''), u.email)) limit 1000",
    )
    .bind(ws)
    .fetch_all(db)
    .await?;
    rows.iter()
        .map(|r| {
            let email: String = r.try_get("email")?;
            let d = email.rsplit('@').next().unwrap_or("").to_ascii_lowercase();
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?,
                "n": r.try_get::<String, _>("name")?,
                "e": email,
                "method": r.try_get::<Option<String>, _>("method")?.unwrap_or_else(|| "none".into()),
                "seen": r.try_get::<Option<DateTime<Utc>>, _>("seen")?,
                "outside": !domains.contains(&d),
                "suspended": r.try_get::<String, _>("status")? == "suspended",
                "owner": r.try_get::<String, _>("role")? == "owner",
            }))
        })
        .collect()
}

/// GET /workspaces/{id}/sso/enforcement
pub async fn show(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    perm::member(&state.db, ws, auth.user_id).await?.require_admin()?;
    let e = sqlx::query("select grace_days, saved_at, enforce_at, enforced_at, allow_external, reminded_at from sso_enforcement where workspace_id = $1").bind(ws).fetch_optional(&state.db).await?;
    let domain: Option<String> = sqlx::query_scalar("select domain from workspace_domains where workspace_id = $1 and verified_at is not null order by verified_at limit 1").bind(ws).fetch_optional(&state.db).await?;
    let base = json!({ "domain": domain, "people": people(&state.db, ws).await? });
    let mut out = match e {
        Some(r) => json!({
            "graceDays": r.try_get::<i32, _>("grace_days")?,
            "savedAt": r.try_get::<Option<DateTime<Utc>>, _>("saved_at")?,
            "enforceAt": r.try_get::<Option<DateTime<Utc>>, _>("enforce_at")?,
            "enforcedAt": r.try_get::<Option<DateTime<Utc>>, _>("enforced_at")?,
            "allowExternal": r.try_get::<bool, _>("allow_external")?,
            "remindedAt": r.try_get::<Option<DateTime<Utc>>, _>("reminded_at")?,
        }),
        None => json!({ "graceDays": 0, "savedAt": null, "enforceAt": null, "enforcedAt": null, "allowExternal": true, "remindedAt": null }),
    };
    if let (Some(o), Value::Object(b)) = (out.as_object_mut(), base) {
        o.extend(b);
    }
    Ok(Json(out))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveBody {
    grace_days: i32,
    allow_external: bool,
}

/// PUT /workspaces/{id}/sso/enforcement {graceDays, allowExternal}: saves
/// the rollout. With a warning period it becomes required on its own at the
/// end, and the people it would sign out hear about it now.
pub async fn save(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<SaveBody>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    if !(0..=90).contains(&b.grace_days) {
        return Err(AppError::BadRequest("Pick a warning period of up to 90 days.".into()));
    }
    ready(&state.db, ws).await?;
    sqlx::query(
        "insert into sso_enforcement (workspace_id, grace_days, saved_at, enforce_at, allow_external, saved_by)
         values ($1, $2, now(), case when $2 > 0 then now() + make_interval(days => $2) end, $3, $4)
         on conflict (workspace_id) do update set grace_days = excluded.grace_days, saved_at = now(), enforce_at = excluded.enforce_at,
             allow_external = excluded.allow_external, saved_by = excluded.saved_by, second_reminder_at = null
           where sso_enforcement.enforced_at is null",
    )
    .bind(ws)
    .bind(b.grace_days)
    .bind(b.allow_external)
    .bind(auth.user_id)
    .execute(&state.db)
    .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "sso.rollout_saved").workspace(ws).target_named("sso", "Enforcement").after(json!({ "graceDays": b.grace_days, "allowExternal": b.allow_external })).req(&headers)).await?;
    forget();
    if b.grace_days > 0 {
        let n = remind_all(&state, ws, false).await?;
        sqlx::query("update sso_enforcement set reminded_at = now() where workspace_id = $1").bind(ws).execute(&state.db).await?;
        tracing::info!(%ws, reminded = n, "single sign-on rollout saved");
    }
    show(State(state), headers, Path(ws)).await
}

/// Single sign-on must be on and a domain verified first.
async fn ready(db: &PgPool, ws: Uuid) -> AppResult<String> {
    let on: bool = sqlx::query_scalar("select exists(select 1 from sso_connections where workspace_id = $1 and enabled)").bind(ws).fetch_one(db).await?;
    let domain: Option<String> = sqlx::query_scalar("select domain from workspace_domains where workspace_id = $1 and verified_at is not null order by verified_at limit 1").bind(ws).fetch_optional(db).await?;
    match (on, domain) {
        (true, Some(d)) => Ok(d),
        (_, None) => Err(AppError::BadRequest("Verify a domain and connect single sign-on before you enforce it.".into())),
        (false, _) => Err(AppError::BadRequest("Connect single sign-on before you enforce it.".into())),
    }
}

#[derive(Deserialize)]
pub struct EnforceBody {
    confirm: String,
}

/// Makes it required now: affected people's other sessions end (their
/// running tasks keep going), admins are told.
async fn enforce(state: &AppState, ws: Uuid, by: Option<Uuid>) -> AppResult<u64> {
    sqlx::query(
        "insert into sso_enforcement (workspace_id, grace_days, saved_at, enforce_at, enforced_at, allow_external, saved_by)
         values ($1, 0, now(), now(), now(), true, $2)
         on conflict (workspace_id) do update set enforced_at = now(), enforce_at = coalesce(sso_enforcement.enforce_at, now())",
    )
    .bind(ws)
    .bind(by)
    .execute(&state.db)
    .await?;
    forget();
    let allow_external: bool = sqlx::query_scalar("select allow_external from sso_enforcement where workspace_id = $1").bind(ws).fetch_one(&state.db).await?;
    let domains: Vec<String> = sqlx::query_scalar("select lower(domain) from workspace_domains where workspace_id = $1 and verified_at is not null").bind(ws).fetch_all(&state.db).await?;
    let ended = sqlx::query(
        "update auth_sessions s set revoked_at = now()
           from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and m.status = 'active' and m.role <> 'owner' and s.user_id = m.user_id
            and s.revoked_at is null and coalesce(s.method, '') <> 'oidc'
            and (lower(split_part(u.email, '@', 2)) = any($2) or not $3)",
    )
    .bind(ws)
    .bind(&domains)
    .bind(allow_external)
    .execute(&state.db)
    .await?
    .rows_affected();
    METHODS.clear();
    let a = match by {
        Some(u) => Audit::person(u, "sso.enforced"),
        None => Audit::system("sso.enforced"),
    };
    audit::write(&state.db, a.workspace(ws).target_named("sso", "Enforcement").after(json!({ "signedOut": ended }))).await?;
    Ok(ended)
}

/// POST /workspaces/{id}/sso/enforce {confirm: the domain}
pub async fn enforce_now(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<EnforceBody>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let domain = ready(&state.db, ws).await?;
    if !b.confirm.trim().eq_ignore_ascii_case(&domain) {
        return Err(AppError::BadRequest("That doesn't match the domain.".into()));
    }
    let n = enforce(&state, ws, Some(auth.user_id)).await?;
    Ok(Json(json!({ "enforced": true, "signedOut": n })))
}

/// The email asking someone to sign in through single sign-on.
async fn remind_one(state: &AppState, ws: Uuid, to: &str, when: Option<DateTime<Utc>>) -> AppResult<()> {
    let r = sqlx::query("select w.name, w.slug from workspaces w where w.id = $1").bind(ws).fetch_one(&state.db).await?;
    let name: String = r.try_get("name")?;
    let slug: Option<String> = r.try_get("slug")?;
    let link = match slug {
        Some(s) => format!("{}/sso/{s}/oidc/start", state.config.oauth_redirect_base.trim_end_matches('/')),
        None => format!("{}/login", state.config.web_origin.trim_end_matches('/')),
    };
    let line = match when {
        Some(t) => format!("{name} signs everyone in through your company's single sign-on from {}. Sign in that way once now and nothing changes for you.", t.format("%B %-d")),
        None => format!("{name} asks you to sign in through your company's single sign-on. Sign in that way once and you're ready."),
    };
    state
        .mailer
        .send(&state.db, crate::email::simple("sso_reminder", to, format!("Sign in to {name} with single sign-on"), &[line], ("Sign in with single sign-on", &link), Some(ws)))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))
}

/// Reminds everyone who would be signed out. Gives back how many.
async fn remind_all(state: &AppState, ws: Uuid, second: bool) -> AppResult<usize> {
    let e = sqlx::query("select enforce_at, allow_external from sso_enforcement where workspace_id = $1").bind(ws).fetch_optional(&state.db).await?;
    let (when, ext) = match e {
        Some(r) => (r.try_get::<Option<DateTime<Utc>>, _>("enforce_at")?, r.try_get::<bool, _>("allow_external")?),
        None => (None, true),
    };
    let ps = people(&state.db, ws).await?;
    let mut n = 0;
    for p in ps.iter().filter(|p| p["method"] != "oidc" && p["suspended"] != true && p["owner"] != true && (p["outside"] != true || !ext)) {
        if let Some(e) = p["e"].as_str() {
            remind_one(state, ws, e, when).await?;
            n += 1;
        }
    }
    if second {
        sqlx::query("update sso_enforcement set second_reminder_at = now() where workspace_id = $1").bind(ws).execute(&state.db).await?;
    }
    Ok(n)
}

/// POST /workspaces/{id}/members/{uid}/sso-reminder
pub async fn remind(State(state): State<AppState>, headers: HeaderMap, Path((ws, uid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let email: Option<String> = sqlx::query_scalar("select u.email from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.user_id = $2 and m.status <> 'removed'")
        .bind(ws)
        .bind(uid)
        .fetch_optional(&state.db)
        .await?;
    let email = email.ok_or_else(|| AppError::NotFound("they aren't in this workspace".into()))?;
    let when: Option<DateTime<Utc>> = sqlx::query_scalar("select enforce_at from sso_enforcement where workspace_id = $1").bind(ws).fetch_optional(&state.db).await?.flatten();
    remind_one(&state, ws, &email, when).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "sso.reminded").workspace(ws).target("member", uid, Some(&email)).req(&headers)).await?;
    Ok(Json(json!({ "sent": true })))
}

/// Every ten minutes: rollouts whose day came are enforced; a second
/// reminder goes four days before the end of a period longer than five.
pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(600));
        loop {
            tick.tick().await;
            let due: Vec<Uuid> = sqlx::query_scalar("select workspace_id from sso_enforcement where enforced_at is null and enforce_at <= now()").fetch_all(&state.db).await.unwrap_or_default();
            for ws in due {
                if let Err(err) = enforce(&state, ws, None).await {
                    tracing::warn!(%ws, "enforcing single sign-on failed: {err}");
                }
            }
            let second: Vec<Uuid> = sqlx::query_scalar(
                "select workspace_id from sso_enforcement where enforced_at is null and grace_days > 5 and second_reminder_at is null and enforce_at - interval '4 days' <= now()",
            )
            .fetch_all(&state.db)
            .await
            .unwrap_or_default();
            for ws in second {
                if let Err(err) = remind_all(&state, ws, true).await {
                    tracing::warn!(%ws, "single sign-on reminders failed: {err}");
                }
            }
        }
    });
}

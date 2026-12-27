//! Security settings (org-security.html → /admin/security): sign-in length
//! and idle time (saved on the workspace, enforced by session.rs), the
//! network addresses people may use the workspace from, every signed-in
//! session with sign-out one or everywhere, device rules, two-step sign-in
//! with an authenticator app and recovery codes, and security alerts.
//!
//! The address list is checked on every request that touches the
//! workspace (perm::member and perm::current call `ip_gate`). Turning it on,
//! or removing a range, is refused if it would shut out the admin making
//! the change.

use std::{
    net::IpAddr,
    sync::LazyLock,
    time::{Duration, Instant},
};

use axum::{
    Json, Router,
    extract::{Path, Request, State},
    http::{HeaderMap, StatusCode},
    middleware::Next,
    response::Response,
    routing::{delete, get, patch, post, put},
};
use chrono::{DateTime, Utc};
use dashmap::DashMap;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Member, Perm},
    session,
};
use crate::{
    email,
    http::error::{AppError, AppResult},
    state::AppState,
    tools::crypto,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/security", get(overview))
        .route("/workspaces/{id}/security/ip-allowlist", put(set_allowlist))
        .route("/workspaces/{id}/security/ip-allowlist/ranges", post(add_range))
        .route("/workspaces/{id}/security/ip-allowlist/ranges/{rid}", delete(remove_range))
        .route("/workspaces/{id}/security/devices", put(set_devices))
        .route("/workspaces/{id}/security/two-step", put(set_two_step))
        .route("/workspaces/{id}/security/two-step/remind", post(remind))
        .route("/workspaces/{id}/security/alerts/{rule}", patch(set_alert))
        .route("/workspaces/{id}/security/days", get(days))
        .route("/workspaces/{id}/sessions", get(sessions))
        .route("/workspaces/{id}/sessions/revoke-all", post(revoke_all))
        .route("/workspaces/{id}/sessions/{sid}", delete(revoke_one))
        .route("/me/ip", get(my_ip))
        .route("/me/two-step", get(my_two_step))
        .route("/me/two-step/setup", post(setup))
        .route("/me/two-step/enable", post(enable))
        .route("/me/two-step/disable", post(disable))
        .route("/me/two-step/recovery-codes", post(recovery_codes))
}

// ---------------------------------------------------------------------------
// Addresses: a range type, the per-request address and the gate
// ---------------------------------------------------------------------------

/// An address range like 203.0.113.0/24 or 2001:db8::/32.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Range {
    base: IpAddr,
    bits: u8,
}

impl Range {
    pub fn parse(s: &str) -> Option<Range> {
        let s = s.trim();
        let (a, b) = s.split_once('/').map_or((s, None), |(a, b)| (a, Some(b)));
        let base: IpAddr = a.parse().ok()?;
        let max = if base.is_ipv4() { 32 } else { 128 };
        let bits = match b {
            Some(b) => b.parse::<u8>().ok().filter(|n| *n <= max)?,
            None => max,
        };
        Some(Range { base: Self::mask(base, bits), bits })
    }

    fn mask(ip: IpAddr, bits: u8) -> IpAddr {
        match ip {
            IpAddr::V4(v) => {
                let m = if bits == 0 { 0 } else { u32::MAX << (32 - bits as u32) };
                IpAddr::V4((u32::from(v) & m).into())
            }
            IpAddr::V6(v) => {
                let m = if bits == 0 { 0 } else { u128::MAX << (128 - bits as u32) };
                IpAddr::V6((u128::from(v) & m).into())
            }
        }
    }

    pub fn contains(&self, ip: IpAddr) -> bool {
        // An IPv4 address that arrives mapped into IPv6 still matches.
        let ip = match ip {
            IpAddr::V6(v) => v.to_ipv4_mapped().map(IpAddr::V4).unwrap_or(ip),
            v4 => v4,
        };
        ip.is_ipv4() == self.base.is_ipv4() && Self::mask(ip, self.bits) == self.base
    }

    pub fn text(&self) -> String {
        format!("{}/{}", self.base, self.bits)
    }
}

tokio::task_local! {
    /// The caller's address for this request, as client_ip reads it, and
    /// the pool the gate reads lists with.
    pub static CLIENT_IP: (Option<IpAddr>, PgPool);
}

/// Middleware: keeps the caller's address for the request, so the gate can
/// check it wherever a workspace is reached.
pub async fn remember_ip(State(state): State<AppState>, req: Request, next: Next) -> Response {
    let ip = session::client_ip(req.headers());
    CLIENT_IP.scope((ip, state.db.clone()), next.run(req)).await
}

/// Each workspace's list while it's on, for a short while.
static LISTS: LazyLock<DashMap<Uuid, (Option<Vec<Range>>, Instant)>> = LazyLock::new(DashMap::new);
const FRESH: Duration = Duration::from_secs(30);

fn forget(ws: Uuid) {
    LISTS.remove(&ws);
}

async fn list_for(db: &PgPool, ws: Uuid) -> AppResult<Option<Vec<Range>>> {
    if let Some(hit) = LISTS.get(&ws) {
        if hit.1.elapsed() < FRESH {
            return Ok(hit.0.clone());
        }
    }
    let row = sqlx::query(
        "select w.ip_allowlist_enabled as on, coalesce(array_agg(a.cidr::text) filter (where a.id is not null), '{}') as ranges
           from workspaces w left join ip_allowlist a on a.workspace_id = w.id where w.id = $1 group by w.id",
    )
    .bind(ws)
    .fetch_optional(db)
    .await?;
    let list = match row {
        Some(r) if r.try_get::<bool, _>("on")? => Some(r.try_get::<Vec<String>, _>("ranges")?.iter().filter_map(|s| Range::parse(s)).collect()),
        _ => None,
    };
    LISTS.insert(ws, (list.clone(), Instant::now()));
    Ok(list)
}

/// `ip_gate` for callers that hold only a transaction (perm::member):
/// the request's own pool; nothing to check outside a request.
pub async fn ip_gate_pool(ws: Uuid, user_id: Uuid) -> AppResult<()> {
    match CLIENT_IP.try_with(|c| c.1.clone()) {
        Ok(db) => ip_gate(&db, ws, user_id).await,
        Err(_) => Ok(()),
    }
}

/// Blocks noted in the log, at most one per person, address and hour.
static NOTED: LazyLock<DashMap<(Uuid, Uuid, Option<IpAddr>), Instant>> = LazyLock::new(DashMap::new);

/// Refuses a request into `ws` from an address its list doesn't cover.
/// Outside a request (jobs, tests calling handlers) there's no address to
/// check, and nothing is refused.
pub async fn ip_gate(db: &PgPool, ws: Uuid, user_id: Uuid) -> AppResult<()> {
    let Ok(ip) = CLIENT_IP.try_with(|c| c.0) else { return Ok(()) };
    let Some(list) = list_for(db, ws).await? else { return Ok(()) };
    if ip.is_some_and(|ip| list.iter().any(|r| r.contains(ip))) {
        return Ok(());
    }
    let key = (ws, user_id, ip);
    let note = NOTED.get(&key).is_none_or(|t| t.elapsed() > Duration::from_secs(3600));
    if note {
        NOTED.insert(key, Instant::now());
        audit::write_logged(
            db,
            Audit::person(user_id, "security.ip_blocked").workspace(ws).failed().after(json!({ "ip": ip.map(|i| i.to_string()), "why": "not on the address list" })),
        )
        .await;
    }
    Err(AppError::Detail(
        StatusCode::FORBIDDEN,
        "ip_blocked",
        format!("This workspace only allows sign-ins from its listed addresses, and {} isn't one.", ip.map(|i| i.to_string()).unwrap_or_else(|| "yours".into())),
        json!({ "ip": ip.map(|i| i.to_string()) }),
    ))
}

// ---------------------------------------------------------------------------
// Reading it all
// ---------------------------------------------------------------------------

/// The nine alert rules, in the design's order: key, title, detail, default channels, on by default.
pub const RULES: [(&str, &str, &str, &[&str], bool); 9] = [
    ("new_country", "Sign-in from a new country", "For anyone in the workspace.", &["email", "slack"], true),
    ("failed_signins", "10 failed sign-ins in 10 minutes", "For one person, or from one address.", &["email", "slack"], true),
    ("ip_blocked", "Sign-in blocked by the address list", "A daily summary, not each one.", &["email"], false),
    ("two_step_off", "Two-step turned off or a method removed", "By an admin, or by the person themselves.", &["email", "slack", "pagerduty"], false),
    ("admin_made", "Someone made an Owner or Admin", "", &["email", "slack"], false),
    ("provider_key", "A company provider key added, rotated or removed", "", &["email", "slack"], false),
    ("key_test", "Encryption key test fails", "We test it every hour.", &["email", "slack", "pagerduty"], false),
    ("revoke_all", "Sign out everywhere used", "", &["email", "slack"], false),
    ("audit_export", "Audit log exported", "", &["email"], false),
];

async fn admin(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(perm::Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require_admin()?;
    Ok((auth, m))
}

async fn changer(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(perm::Authed, Member)> {
    let (auth, m) = admin(state, headers, ws).await?;
    m.require(Perm::PolicySso)?;
    if m.kind != perm::Kind::Team {
        return Err(AppError::BadRequest("Security settings belong to team workspaces.".into()));
    }
    Ok((auth, m))
}

/// GET /workspaces/{id}/security/days: "A day under these rules" from real
/// activity. The three people most active in the last two weeks, each with
/// every action they took in the 24 hours up to their latest one (time,
/// what, the device). The page lays them out on its strip in the viewer's
/// own time zone.
pub async fn days(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let people = sqlx::query(
        "select a.user_id, count(*) as n, max(a.created_at) as last,
                coalesce(u.display_name, u.email) as name, m.role,
                (select string_agg(g.name, ', ' order by g.name) from group_members gm join groups g on g.id = gm.group_id
                  where gm.user_id = a.user_id and g.workspace_id = $1) as groups
           from audit_logs a
           join workspace_members m on m.workspace_id = a.workspace_id and m.user_id = a.user_id and m.status = 'active'
           join users u on u.id = a.user_id
          where a.workspace_id = $1 and a.actor_kind = 'person' and a.created_at > now() - interval '14 days'
          group by a.user_id, u.display_name, u.email, m.role
          order by n desc
          limit 3",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let mut out = Vec::with_capacity(people.len());
    for p in &people {
        let uid: Uuid = p.try_get("user_id")?;
        let last: DateTime<Utc> = p.try_get("last")?;
        let acts = sqlx::query(
            "select created_at, action, device from audit_logs
              where workspace_id = $1 and user_id = $2 and created_at > $3 - interval '24 hours' and created_at <= $3
              order by created_at
              limit 400",
        )
        .bind(ws)
        .bind(uid)
        .bind(last)
        .fetch_all(&state.db)
        .await?;
        let acts = acts
            .iter()
            .map(|r| {
                Ok(json!({
                    "at": r.try_get::<DateTime<Utc>, _>("created_at")?,
                    "action": r.try_get::<String, _>("action")?,
                    "device": r.try_get::<Option<String>, _>("device")?,
                }))
            })
            .collect::<AppResult<Vec<_>>>()?;
        out.push(json!({
            "id": uid,
            "name": p.try_get::<String, _>("name")?,
            "role": p.try_get::<String, _>("role")?,
            "groups": p.try_get::<Option<String>, _>("groups")?,
            "acts": acts,
        }));
    }
    Ok(Json(json!({ "people": out })))
}

/// GET /workspaces/{id}/security: everything the page shows.
pub async fn overview(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let w = sqlx::query("select name, session_max_hours, session_idle_minutes, ip_allowlist_enabled, two_step_required, two_step_methods, device_rules from workspaces where id = $1")
        .bind(ws)
        .fetch_one(&state.db)
        .await?;
    // Ranges with this week's sign-ins from them by people here.
    let ranges = sqlx::query(
        "select a.id, a.cidr::text as cidr, a.label, a.created_at, coalesce(u.display_name, u.email) as by,
                (select count(*) from auth_sessions s join workspace_members m on m.user_id = s.user_id and m.workspace_id = a.workspace_id and m.status = 'active'
                  where s.created_at > now() - interval '7 days' and s.ip_address <<= a.cidr) as signins
           from ip_allowlist a left join users u on u.id = a.added_by where a.workspace_id = $1 order by a.created_at",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let blocked = sqlx::query("select count(*) as n, count(distinct after->>'ip') as ips from audit_logs where workspace_id = $1 and action = 'security.ip_blocked' and created_at > now() - interval '7 days'")
        .bind(ws)
        .fetch_one(&state.db)
        .await?;
    // Two-step coverage among people here.
    let cov = sqlx::query(
        "select count(*) as people, count(t.enabled_at) as on,
                coalesce(array_agg(coalesce(u.display_name, u.email) order by u.display_name) filter (where t.enabled_at is null), '{}') as missing
           from workspace_members m join users u on u.id = m.user_id left join user_two_step t on t.user_id = m.user_id
          where m.workspace_id = $1 and m.status = 'active'",
    )
    .bind(ws)
    .fetch_one(&state.db)
    .await?;
    let methods = sqlx::query("select coalesce(s.method, 'password') as method, count(distinct m.user_id) as n from workspace_members m left join lateral (select method from auth_sessions where user_id = m.user_id order by created_at desc limit 1) s on true where m.workspace_id = $1 and m.status = 'active' group by 1")
        .bind(ws)
        .fetch_all(&state.db)
        .await?;
    let saved = sqlx::query("select rule, enabled, channels from security_alert_rules where workspace_id = $1").bind(ws).fetch_all(&state.db).await?;
    let rules: Vec<Value> = RULES
        .iter()
        .map(|(k, t, d, ch, on)| {
            let s = saved.iter().find(|r| r.try_get::<String, _>("rule").is_ok_and(|x| x == *k));
            let (enabled, channels) = match s {
                Some(r) => (r.try_get::<bool, _>("enabled").unwrap_or(*on), r.try_get::<Vec<String>, _>("channels").unwrap_or_default()),
                None => (*on, ch.iter().map(|c| (*c).to_owned()).collect()),
            };
            json!({ "rule": k, "title": t, "detail": d, "enabled": enabled, "channels": channels, "canFire": !matches!(*k, "new_country" | "key_test") })
        })
        .collect();
    let recent = sqlx::query("select rule, tone, title, detail, created_at from security_alerts where workspace_id = $1 and created_at > now() - interval '7 days' order by created_at desc limit 20")
        .bind(ws)
        .fetch_all(&state.db)
        .await?;
    let admins: i64 = sqlx::query_scalar("select count(*) from workspace_members where workspace_id = $1 and status = 'active' and role in ('owner', 'admin')").bind(ws).fetch_one(&state.db).await?;
    Ok(Json(json!({
        "workspace": w.try_get::<String, _>("name")?,
        "sessions": { "maxHours": w.try_get::<Option<i32>, _>("session_max_hours")?, "idleMinutes": w.try_get::<Option<i32>, _>("session_idle_minutes")? },
        "allowlist": {
            "enabled": w.try_get::<bool, _>("ip_allowlist_enabled")?,
            "yourIp": session::client_ip(&headers).map(|i| i.to_string()),
            "ranges": ranges.iter().map(|r| Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?, "cidr": r.try_get::<String, _>("cidr")?, "label": r.try_get::<String, _>("label")?,
                "addedBy": r.try_get::<Option<String>, _>("by")?, "addedAt": r.try_get::<DateTime<Utc>, _>("created_at")?, "signins": r.try_get::<i64, _>("signins")?,
            }))).collect::<AppResult<Vec<_>>>()?,
            "blockedThisWeek": blocked.try_get::<i64, _>("n")?,
            "blockedAddresses": blocked.try_get::<i64, _>("ips")?,
        },
        "devices": w.try_get::<Value, _>("device_rules")?,
        "twoStep": {
            "required": w.try_get::<bool, _>("two_step_required")?,
            "methods": w.try_get::<Vec<String>, _>("two_step_methods")?,
            "people": cov.try_get::<i64, _>("people")?,
            "on": cov.try_get::<i64, _>("on")?,
            "missing": cov.try_get::<Vec<String>, _>("missing")?,
            "signInMethods": methods.iter().map(|r| Ok(json!({ "method": r.try_get::<String, _>("method")?, "people": r.try_get::<i64, _>("n")? }))).collect::<AppResult<Vec<_>>>()?,
        },
        "alerts": {
            "rules": rules,
            "admins": admins,
            "recent": recent.iter().map(|r| Ok(json!({
                "rule": r.try_get::<String, _>("rule")?, "tone": r.try_get::<String, _>("tone")?, "title": r.try_get::<String, _>("title")?,
                "detail": r.try_get::<String, _>("detail")?, "at": r.try_get::<DateTime<Utc>, _>("created_at")?,
            }))).collect::<AppResult<Vec<_>>>()?,
        },
    })))
}

/// GET /me/ip: the caller's address as the server sees it.
pub async fn my_ip(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    perm::authed(&state, &headers).await?;
    Ok(Json(json!({ "ip": session::client_ip(&headers).map(|i| i.to_string()) })))
}

// ---------------------------------------------------------------------------
// The address list
// ---------------------------------------------------------------------------

/// Whether the caller would still get in with these ranges.
fn covers(headers: &HeaderMap, ranges: &[Range]) -> Result<(), AppError> {
    match session::client_ip(headers) {
        Some(ip) if ranges.iter().any(|r| r.contains(ip)) => Ok(()),
        Some(ip) => Err(AppError::Detail(
            StatusCode::CONFLICT,
            "lockout",
            format!("That would lock you out: your address {ip} isn't in the list. Add it first."),
            json!({ "ip": ip.to_string() }),
        )),
        None => Err(AppError::Detail(StatusCode::CONFLICT, "lockout", "We can't see your address, so we can't be sure you'd still get in.".into(), json!({}))),
    }
}

async fn ranges_of(db: &PgPool, ws: Uuid) -> AppResult<Vec<(Uuid, Range)>> {
    let rows = sqlx::query("select id, cidr::text as cidr from ip_allowlist where workspace_id = $1").bind(ws).fetch_all(db).await?;
    Ok(rows.iter().filter_map(|r| Some((r.try_get("id").ok()?, Range::parse(&r.try_get::<String, _>("cidr").ok()?)?))).collect())
}

#[derive(Deserialize)]
pub struct OnOff {
    enabled: bool,
}

/// PUT /workspaces/{id}/security/ip-allowlist {enabled}
pub async fn set_allowlist(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<OnOff>) -> AppResult<Json<Value>> {
    let (auth, _) = changer(&state, &headers, ws).await?;
    if b.enabled {
        let list: Vec<Range> = ranges_of(&state.db, ws).await?.into_iter().map(|r| r.1).collect();
        if list.is_empty() {
            return Err(AppError::Detail(StatusCode::BAD_REQUEST, "empty", "Add at least one range first.".into(), json!({})));
        }
        covers(&headers, &list)?;
    }
    sqlx::query("update workspaces set ip_allowlist_enabled = $2 where id = $1").bind(ws).bind(b.enabled).execute(&state.db).await?;
    forget(ws);
    audit::write(&state.db, Audit::person(auth.user_id, if b.enabled { "security.allowlist_on" } else { "security.allowlist_off" }).workspace(ws).req(&headers)).await?;
    Ok(Json(json!({ "enabled": b.enabled })))
}

#[derive(Deserialize)]
pub struct NewRange {
    cidr: String,
    #[serde(default)]
    label: String,
}

/// POST /workspaces/{id}/security/ip-allowlist/ranges {cidr, label}
pub async fn add_range(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<NewRange>) -> AppResult<Json<Value>> {
    let (auth, _) = changer(&state, &headers, ws).await?;
    let r = Range::parse(&b.cidr).ok_or_else(|| AppError::Detail(StatusCode::BAD_REQUEST, "bad_range", "Use an address like 203.0.113.7 or a range like 203.0.113.0/24.".into(), json!({})))?;
    let label = b.label.trim().chars().take(60).collect::<String>();
    let id = Uuid::now_v7();
    let done = sqlx::query("insert into ip_allowlist (id, workspace_id, cidr, label, added_by) values ($1, $2, $3::cidr, $4, $5) on conflict (workspace_id, cidr) do nothing")
        .bind(id)
        .bind(ws)
        .bind(r.text())
        .bind(&label)
        .bind(auth.user_id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if done == 0 {
        return Err(AppError::Conflict(format!("{} is already on the list.", r.text())));
    }
    forget(ws);
    audit::write(&state.db, Audit::person(auth.user_id, "security.range_added").workspace(ws).target("ip_range", id, Some(&r.text())).after(json!({ "label": label })).req(&headers)).await?;
    Ok(Json(json!({ "id": id, "cidr": r.text(), "label": label })))
}

/// DELETE /workspaces/{id}/security/ip-allowlist/ranges/{rid}
pub async fn remove_range(State(state): State<AppState>, headers: HeaderMap, Path((ws, rid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _) = changer(&state, &headers, ws).await?;
    let all = ranges_of(&state.db, ws).await?;
    let Some(gone) = all.iter().find(|r| r.0 == rid).map(|r| r.1) else { return Err(AppError::NotFound("no such range".into())) };
    let on: bool = sqlx::query_scalar("select ip_allowlist_enabled from workspaces where id = $1").bind(ws).fetch_one(&state.db).await?;
    if on {
        let left: Vec<Range> = all.iter().filter(|r| r.0 != rid).map(|r| r.1).collect();
        if left.is_empty() {
            return Err(AppError::Detail(StatusCode::CONFLICT, "lockout", "That's the last range. Turn the list off first.".into(), json!({})));
        }
        covers(&headers, &left)?;
    }
    sqlx::query("delete from ip_allowlist where id = $1 and workspace_id = $2").bind(rid).bind(ws).execute(&state.db).await?;
    forget(ws);
    audit::write(&state.db, Audit::person(auth.user_id, "security.range_removed").workspace(ws).target("ip_range", rid, Some(&gone.text())).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------------------
// Sessions and devices
// ---------------------------------------------------------------------------

/// "mac", "win" or "ph" for the page's device icon.
fn kind(agent: Option<&str>) -> &'static str {
    let a = agent.unwrap_or_default();
    if a.contains("iPhone") || a.contains("iPad") || a.contains("Android") || a.contains("lovecode-mobile") {
        "ph"
    } else if a.contains("Mac OS X") || a.contains("Macintosh") {
        "mac"
    } else {
        "win"
    }
}

/// GET /workspaces/{id}/sessions: every live session of people here.
pub async fn sessions(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let rows = sqlx::query(
        "select s.id, s.user_id, coalesce(u.display_name, u.email) as name, u.email, s.user_agent, host(s.ip_address) as ip, s.method, s.created_at,
                coalesce(s.last_seen_at, s.created_at) as seen,
                -- New: the person's first session from this browser string in the last week.
                not exists (select 1 from auth_sessions o where o.user_id = s.user_id and o.id <> s.id and o.user_agent is not distinct from s.user_agent and o.created_at < s.created_at) as first_of_kind
           from auth_sessions s
           join workspace_members m on m.user_id = s.user_id and m.workspace_id = $1 and m.status = 'active'
           join users u on u.id = s.user_id
          where s.revoked_at is null and s.expires_at > now()
          order by seen desc limit 500",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let week = Utc::now() - chrono::Duration::days(7);
    let out = rows
        .iter()
        .map(|r| {
            let agent: Option<String> = r.try_get("user_agent")?;
            let created: DateTime<Utc> = r.try_get("created_at")?;
            let id: Uuid = r.try_get("id")?;
            Ok(json!({
                "id": id,
                "user": { "id": r.try_get::<Uuid, _>("user_id")?, "name": r.try_get::<Option<String>, _>("name")?, "email": r.try_get::<String, _>("email")? },
                "device": session::device(agent.as_deref()),
                "kind": kind(agent.as_deref()),
                "ip": r.try_get::<Option<String>, _>("ip")?,
                "method": r.try_get::<Option<String>, _>("method")?,
                "createdAt": created,
                "lastSeenAt": r.try_get::<DateTime<Utc>, _>("seen")?,
                "new": created > week && r.try_get::<bool, _>("first_of_kind")?,
                "me": auth.session_id == Some(id),
            }))
        })
        .collect::<AppResult<Vec<_>>>()?;
    Ok(Json(json!({ "sessions": out })))
}

/// DELETE /workspaces/{id}/sessions/{sid}: signs one session out.
pub async fn revoke_one(State(state): State<AppState>, headers: HeaderMap, Path((ws, sid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, m) = changer(&state, &headers, ws).await?;
    m.require(Perm::MemberRemove)?;
    let row = sqlx::query(
        "select s.user_id, m.role, coalesce(u.display_name, u.email) as name from auth_sessions s
           join workspace_members m on m.user_id = s.user_id and m.workspace_id = $1 and m.status = 'active'
           join users u on u.id = s.user_id where s.id = $2 and s.revoked_at is null",
    )
    .bind(ws)
    .bind(sid)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("no such session".into()))?;
    let uid: Uuid = row.try_get("user_id")?;
    if row.try_get::<String, _>("role")? == "owner" && uid != auth.user_id {
        return Err(AppError::Forbidden("only the owner signs the owner out".into()));
    }
    session::revoke(&state, uid, sid).await?;
    let name: Option<String> = row.try_get("name")?;
    audit::write(&state.db, Audit::person(auth.user_id, "session.revoked").workspace(ws).target("session", sid, name.as_deref()).after(json!({ "user": uid })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RevokeAll {
    #[serde(default)]
    include_me: bool,
}

/// POST /workspaces/{id}/sessions/revoke-all {includeMe}: everyone here
/// signs in again (the Owner's sessions only when the Owner asks).
pub async fn revoke_all(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, body: Option<Json<RevokeAll>>) -> AppResult<Json<Value>> {
    let (auth, m) = changer(&state, &headers, ws).await?;
    m.require(Perm::MemberRemove)?;
    let include_me = body.map(|b| b.0.include_me).unwrap_or(false);
    let people: Vec<(Uuid, String)> = sqlx::query_as("select user_id, role from workspace_members where workspace_id = $1 and status = 'active'").bind(ws).fetch_all(&state.db).await?;
    let mut ended = 0;
    for (uid, role) in &people {
        if role == "owner" && *uid != auth.user_id {
            continue;
        }
        let keep = if *uid == auth.user_id && !include_me { auth.session_id } else { None };
        if *uid == auth.user_id && !include_me && keep.is_none() {
            continue;
        }
        ended += session::revoke_all(&state, *uid, keep).await?;
    }
    audit::write(&state.db, Audit::person(auth.user_id, "security.signed_out_everyone").workspace(ws).after(json!({ "sessions": ended, "includeMe": include_me })).req(&headers)).await?;
    Ok(Json(json!({ "ended": ended })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Devices {
    managed_only: Option<bool>,
    view_only_unmanaged: Option<bool>,
    new_device_email: Option<bool>,
    phone_lock: Option<bool>,
}

/// PUT /workspaces/{id}/security/devices: the device rules.
pub async fn set_devices(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<Devices>) -> AppResult<Json<Value>> {
    let (auth, _) = changer(&state, &headers, ws).await?;
    // Nothing tells us yet whether a device is managed, so the two rules
    // that depend on it can't be turned on.
    if b.managed_only == Some(true) || b.view_only_unmanaged == Some(true) {
        return Err(AppError::Detail(
            StatusCode::CONFLICT,
            "no_device_signal",
            "These need your identity provider to tell us which devices are managed. Connect single sign-on first.".into(),
            json!({}),
        ));
    }
    let mut patch = serde_json::Map::new();
    for (k, v) in [("managedOnly", b.managed_only), ("viewOnlyUnmanaged", b.view_only_unmanaged), ("newDeviceEmail", b.new_device_email), ("phoneLock", b.phone_lock)] {
        if let Some(v) = v {
            patch.insert(k.into(), Value::Bool(v));
        }
    }
    let rules: Value = sqlx::query_scalar("update workspaces set device_rules = device_rules || $2 where id = $1 returning device_rules").bind(ws).bind(Value::Object(patch.clone())).fetch_one(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "security.devices_changed").workspace(ws).after(Value::Object(patch)).req(&headers)).await?;
    Ok(Json(rules))
}

// ---------------------------------------------------------------------------
// Two-step sign-in
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct TwoStepPolicy {
    required: Option<bool>,
    methods: Option<Vec<String>>,
}

/// PUT /workspaces/{id}/security/two-step {required, methods}
pub async fn set_two_step(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<TwoStepPolicy>) -> AppResult<Json<Value>> {
    let (auth, _) = changer(&state, &headers, ws).await?;
    // Requiring it waits for the screens where people set it up and enter
    // the code at sign-in; until then it would only lock people out.
    if b.required == Some(true) {
        return Err(AppError::Detail(
            StatusCode::CONFLICT,
            "not_yet",
            "Two-step sign-in can't be required yet: people can't set it up from their settings. Remind them instead.".into(),
            json!({}),
        ));
    }
    if let Some(m) = &b.methods {
        // Authenticator apps are what the server checks today.
        if m.iter().any(|x| x != "totp") {
            return Err(AppError::Detail(StatusCode::BAD_REQUEST, "unsupported", "Only authenticator apps can be used for now.".into(), json!({})));
        }
    }
    let row = sqlx::query("update workspaces set two_step_required = coalesce($2, two_step_required), two_step_methods = coalesce($3, two_step_methods) where id = $1 returning two_step_required, two_step_methods")
        .bind(ws)
        .bind(b.required)
        .bind(b.methods)
        .fetch_one(&state.db)
        .await?;
    let required: bool = row.try_get("two_step_required")?;
    let methods: Vec<String> = row.try_get("two_step_methods")?;
    audit::write(&state.db, Audit::person(auth.user_id, "security.two_step_policy").workspace(ws).after(json!({ "required": required, "methods": methods })).req(&headers)).await?;
    Ok(Json(json!({ "required": required, "methods": methods })))
}

/// POST /workspaces/{id}/security/two-step/remind: emails everyone here
/// who hasn't turned on two-step sign-in.
pub async fn remind(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, _) = changer(&state, &headers, ws).await?;
    let rows: Vec<(String, String)> = sqlx::query_as(
        "select u.email, w.name from workspace_members m join users u on u.id = m.user_id join workspaces w on w.id = m.workspace_id
           left join user_two_step t on t.user_id = m.user_id
          where m.workspace_id = $1 and m.status = 'active' and t.enabled_at is null and not u.is_service",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let link = format!("{}/settings?section=account", state.config.web_origin.trim_end_matches('/'));
    for (to, name) in &rows {
        let mail = email::simple(
            "security_alert",
            to,
            format!("{name} asks you to turn on two-step sign-in"),
            &[format!("{name} protects its code with two-step sign-in. Add an authenticator app to your account: it takes a minute."), "You'll be asked for a code from the app when you sign in on a new device.".into()],
            ("Turn it on", &link),
            Some(ws),
        );
        state.mailer.send(&state.db, mail).await.map_err(|e| AppError::Internal(e.to_string()))?;
    }
    audit::write(&state.db, Audit::person(auth.user_id, "security.two_step_reminded").workspace(ws).after(json!({ "people": rows.len() })).req(&headers)).await?;
    Ok(Json(json!({ "reminded": rows.len() })))
}

/// RFC 4648 base32 without padding, as authenticator apps read secrets.
fn base32(bytes: &[u8]) -> String {
    const A: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let mut out = String::new();
    let (mut buf, mut bits) = (0u32, 0u32);
    for b in bytes {
        buf = (buf << 8) | *b as u32;
        bits += 8;
        while bits >= 5 {
            out.push(A[((buf >> (bits - 5)) & 31) as usize] as char);
            bits -= 5;
        }
    }
    if bits > 0 {
        out.push(A[((buf << (5 - bits)) & 31) as usize] as char);
    }
    out
}

/// The 6-digit code for one 30-second step (RFC 6238, HMAC-SHA1).
pub fn totp(secret: &[u8], step: u64) -> String {
    use aws_lc_rs::hmac;
    let key = hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, secret);
    let tag = hmac::sign(&key, &step.to_be_bytes());
    let h = tag.as_ref();
    let o = (h[h.len() - 1] & 0x0f) as usize;
    let n = u32::from_be_bytes([h[o] & 0x7f, h[o + 1], h[o + 2], h[o + 3]]) % 1_000_000;
    format!("{n:06}")
}

fn now_step() -> u64 {
    (Utc::now().timestamp() as u64) / 30
}

async fn secret_of(db: &PgPool, user: Uuid) -> AppResult<Option<(Vec<u8>, bool, i64)>> {
    let Some(r) = sqlx::query("select secret_sealed, enabled_at is not null as on, last_step from user_two_step where user_id = $1").bind(user).fetch_optional(db).await? else { return Ok(None) };
    let sealed: String = r.try_get("secret_sealed")?;
    let hex = crypto::decrypt_token(&sealed).map_err(|e| AppError::Internal(e.to_string()))?;
    let bytes = (0..hex.len()).step_by(2).filter_map(|i| u8::from_str_radix(hex.get(i..i + 2)?, 16).ok()).collect();
    Ok(Some((bytes, r.try_get("on")?, r.try_get("last_step")?)))
}

/// Checks a code from the app (one step either side, never the same step
/// twice) or an unused recovery code. Used by sign-in too.
pub async fn check_code(db: &PgPool, user: Uuid, code: &str) -> AppResult<bool> {
    let digits: String = code.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_lowercase();
    if digits.len() == 6 && digits.chars().all(|c| c.is_ascii_digit()) {
        let Some((secret, _, last)) = secret_of(db, user).await? else { return Ok(false) };
        let now = now_step();
        for step in [now - 1, now, now + 1] {
            if step as i64 > last && totp(&secret, step) == digits {
                let moved = sqlx::query("update user_two_step set last_step = $2 where user_id = $1 and last_step < $2").bind(user).bind(step as i64).execute(db).await?.rows_affected();
                return Ok(moved == 1);
            }
        }
        return Ok(false);
    }
    // A recovery code: 10 letters and digits, once each.
    let used = sqlx::query("update two_step_recovery set used_at = now() where user_id = $1 and code_hash = $2 and used_at is null")
        .bind(user)
        .bind(super::workspaces::hash_token(&format!("{user}:{digits}")))
        .execute(db)
        .await?
        .rows_affected();
    Ok(used == 1)
}

/// Whether the person has two-step sign-in turned on.
pub async fn is_on(db: &PgPool, user: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar::<_, bool>("select enabled_at is not null from user_two_step where user_id = $1").bind(user).fetch_optional(db).await?.unwrap_or(false))
}

/// GET /me/two-step
pub async fn my_two_step(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let left: i64 = sqlx::query_scalar("select count(*) from two_step_recovery where user_id = $1 and used_at is null").bind(auth.user_id).fetch_one(&state.db).await?;
    Ok(Json(json!({ "enabled": is_on(&state.db, auth.user_id).await?, "recoveryCodesLeft": left })))
}

/// POST /me/two-step/setup: a new secret for the app (not on until a code
/// from it is entered).
pub async fn setup(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    if is_on(&state.db, auth.user_id).await? {
        return Err(AppError::Conflict("Two-step sign-in is already on. Turn it off first to use a new app.".into()));
    }
    let mut secret = [0u8; 20];
    aws_lc_rs::rand::fill(&mut secret).map_err(|_| AppError::Internal("no randomness available".into()))?;
    let hex: String = secret.iter().map(|b| format!("{b:02x}")).collect();
    let sealed = crypto::encrypt_token(&hex).map_err(|e| AppError::Internal(e.to_string()))?;
    sqlx::query("insert into user_two_step (user_id, secret_sealed) values ($1, $2) on conflict (user_id) do update set secret_sealed = excluded.secret_sealed, enabled_at = null, last_step = 0")
        .bind(auth.user_id)
        .bind(sealed)
        .execute(&state.db)
        .await?;
    let email: String = sqlx::query_scalar("select email from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    let b32 = base32(&secret);
    let uri = format!("otpauth://totp/lovecode:{}?secret={b32}&issuer=lovecode&algorithm=SHA1&digits=6&period=30", urlencoding::encode(&email));
    Ok(Json(json!({ "secret": b32, "uri": uri })))
}

#[derive(Deserialize)]
pub struct Code {
    code: String,
}

/// POST /me/two-step/enable {code}: turns it on with a code from the app;
/// gives back ten recovery codes, shown once.
pub async fn enable(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<Code>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    if secret_of(&state.db, auth.user_id).await?.is_none() {
        return Err(AppError::BadRequest("Start the setup first.".into()));
    }
    if !check_code(&state.db, auth.user_id, &b.code).await? {
        return Err(AppError::Detail(StatusCode::BAD_REQUEST, "wrong_code", "That code doesn't match. Check the time on your phone and try the newest one.".into(), json!({})));
    }
    let mut tx = state.db.begin().await?;
    let codes = new_recovery_codes(&mut tx, auth.user_id).await?;
    sqlx::query("update user_two_step set enabled_at = now() where user_id = $1").bind(auth.user_id).execute(&mut *tx).await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "auth.two_step_enabled").req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "enabled": true, "recoveryCodes": codes })))
}

/// Ten new recovery codes (the old ones stop working), shown once.
async fn new_recovery_codes(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, user: Uuid) -> AppResult<Vec<String>> {
    let mut codes = Vec::with_capacity(10);
    sqlx::query("delete from two_step_recovery where user_id = $1").bind(user).execute(&mut **tx).await?;
    for _ in 0..10 {
        let mut raw = [0u8; 7];
        aws_lc_rs::rand::fill(&mut raw).map_err(|_| AppError::Internal("no randomness available".into()))?;
        let code: String = base32(&raw).to_lowercase().chars().take(10).collect();
        sqlx::query("insert into two_step_recovery (id, user_id, code_hash) values ($1, $2, $3)")
            .bind(Uuid::now_v7())
            .bind(user)
            .bind(super::workspaces::hash_token(&format!("{user}:{code}")))
            .execute(&mut **tx)
            .await?;
        codes.push(format!("{}-{}", &code[..5], &code[5..]));
    }
    Ok(codes)
}

/// POST /me/two-step/recovery-codes {code}: ten new recovery codes for the
/// break-glass sign-in (a current code proves it's them); the old ones stop.
pub async fn recovery_codes(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<Code>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    if !is_on(&state.db, auth.user_id).await? {
        return Err(AppError::BadRequest("Turn on two-step sign-in first.".into()));
    }
    if !check_code(&state.db, auth.user_id, &b.code).await? {
        return Err(AppError::Detail(StatusCode::BAD_REQUEST, "wrong_code", "That code doesn't match. Check the time on your phone and try the newest one.".into(), json!({})));
    }
    let mut tx = state.db.begin().await?;
    let codes = new_recovery_codes(&mut tx, auth.user_id).await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "auth.recovery_codes_renewed").req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "recoveryCodes": codes })))
}

/// POST /me/two-step/disable {code}: turns it off (a current code or a
/// recovery code proves it's them).
pub async fn disable(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<Code>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    if !is_on(&state.db, auth.user_id).await? {
        return Ok(Json(json!({ "enabled": false })));
    }
    if !check_code(&state.db, auth.user_id, &b.code).await? {
        return Err(AppError::Detail(StatusCode::BAD_REQUEST, "wrong_code", "That code doesn't match.".into(), json!({})));
    }
    sqlx::query("delete from user_two_step where user_id = $1").bind(auth.user_id).execute(&state.db).await?;
    sqlx::query("delete from two_step_recovery where user_id = $1").bind(auth.user_id).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "auth.two_step_disabled").req(&headers)).await?;
    Ok(Json(json!({ "enabled": false })))
}

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct AlertRule {
    enabled: Option<bool>,
    channels: Option<Vec<String>>,
}

/// PATCH /workspaces/{id}/security/alerts/{rule} {enabled, channels}
pub async fn set_alert(State(state): State<AppState>, headers: HeaderMap, Path((ws, rule)): Path<(Uuid, String)>, Json(b): Json<AlertRule>) -> AppResult<Json<Value>> {
    let (auth, _) = changer(&state, &headers, ws).await?;
    let Some(def) = RULES.iter().find(|r| r.0 == rule) else { return Err(AppError::NotFound("no such alert".into())) };
    if let Some(ch) = &b.channels {
        if ch.iter().any(|c| !matches!(c.as_str(), "email" | "slack" | "pagerduty")) {
            return Err(AppError::BadRequest("unknown channel".into()));
        }
    }
    let defaults: Vec<String> = def.3.iter().map(|c| (*c).to_owned()).collect();
    let row = sqlx::query(
        "insert into security_alert_rules (workspace_id, rule, enabled, channels) values ($1, $2, coalesce($3, $5), coalesce($4, $6))
         on conflict (workspace_id, rule) do update set enabled = coalesce($3, security_alert_rules.enabled), channels = coalesce($4, security_alert_rules.channels)
         returning enabled, channels",
    )
    .bind(ws)
    .bind(&rule)
    .bind(b.enabled)
    .bind(b.channels)
    .bind(def.4)
    .bind(defaults)
    .fetch_one(&state.db)
    .await?;
    let enabled: bool = row.try_get("enabled")?;
    let channels: Vec<String> = row.try_get("channels")?;
    audit::write(&state.db, Audit::person(auth.user_id, "security.alert_changed").workspace(ws).target("alert", Uuid::nil(), Some(def.1)).after(json!({ "enabled": enabled, "channels": channels })).req(&headers)).await?;
    Ok(Json(json!({ "rule": rule, "enabled": enabled, "channels": channels })))
}

/// Which rule an audit event can set off.
fn rule_for(action: &str, after: &Option<Value>) -> Option<&'static str> {
    Some(match action {
        "auth.sign_in_failed" => "failed_signins",
        "security.ip_blocked" => "ip_blocked",
        "auth.two_step_disabled" => "two_step_off",
        "member.role_changed" if after.as_ref().and_then(|a| a["role"].as_str()).is_some_and(|r| matches!(r, "owner" | "admin" | "Owner" | "Admin")) => "admin_made",
        "provider.connected" | "provider.removed" | "provider.key_added" | "provider.key_rotated" | "provider.key_removed" => "provider_key",
        "security.signed_out_everyone" => "revoke_all",
        "audit.exported" => "audit_export",
        _ => return None,
    })
}

/// Looks at new audit events and sends the alerts their rules ask for:
/// one alert per rule and subject an hour (the address list: one a day).
pub async fn scan(state: &AppState, since: DateTime<Utc>) -> AppResult<DateTime<Utc>> {
    let rows = sqlx::query(
        "select a.created_at, a.action, a.workspace_id, a.user_id, a.after, a.target_label, coalesce(u.display_name, u.email) as who
           from audit_logs a left join users u on u.id = a.user_id
          where a.created_at > $1 and a.action = any($2) order by a.created_at limit 500",
    )
    .bind(since)
    .bind(&["auth.sign_in_failed", "security.ip_blocked", "auth.two_step_disabled", "member.role_changed", "provider.connected", "provider.removed", "provider.key_added", "provider.key_rotated", "provider.key_removed", "security.signed_out_everyone", "audit.exported"][..])
    .fetch_all(&state.db)
    .await?;
    let mut until = since;
    for r in rows {
        let at: DateTime<Utc> = r.try_get("created_at")?;
        until = until.max(at);
        let action: String = r.try_get("action")?;
        let after: Option<Value> = r.try_get("after")?;
        let Some(rule) = rule_for(&action, &after) else { continue };
        let who: String = r.try_get::<Option<String>, _>("who")?.unwrap_or_else(|| "Someone".into());
        let user: Option<Uuid> = r.try_get("user_id")?;
        // A person's own events count in each team workspace they're in.
        let spaces: Vec<Uuid> = match r.try_get::<Option<Uuid>, _>("workspace_id")? {
            Some(ws) => vec![ws],
            None => match user {
                Some(u) => sqlx::query_scalar("select m.workspace_id from workspace_members m join workspaces w on w.id = m.workspace_id where m.user_id = $1 and m.status = 'active' and w.kind = 'team'").bind(u).fetch_all(&state.db).await?,
                None => vec![],
            },
        };
        for ws in spaces {
            let (title, detail, subject, window) = match rule {
                "failed_signins" => {
                    let n: i64 = sqlx::query_scalar("select count(*) from audit_logs where action = 'auth.sign_in_failed' and user_id = $1 and created_at > $2 - interval '10 minutes' and created_at <= $2").bind(user).bind(at).fetch_one(&state.db).await?;
                    if n < 10 {
                        continue;
                    }
                    (format!("{n} failed sign-ins for {who}"), "In the last 10 minutes.".to_owned(), user.map(|u| u.to_string()), "1 hour")
                }
                "ip_blocked" => {
                    let n: i64 = sqlx::query_scalar("select count(*) from audit_logs where action = 'security.ip_blocked' and workspace_id = $1 and created_at > now() - interval '1 day'").bind(ws).fetch_one(&state.db).await?;
                    (format!("{n} sign-ins blocked by the address list"), "In the last day.".to_owned(), None, "1 day")
                }
                "two_step_off" => (format!("{who} turned off two-step sign-in"), String::new(), user.map(|u| u.to_string()), "1 minute"),
                "admin_made" => (format!("{} made {}", r.try_get::<Option<String>, _>("target_label")?.unwrap_or_default(), after.as_ref().and_then(|a| a["role"].as_str()).unwrap_or("Admin")), format!("By {who}."), None, "1 minute"),
                "provider_key" => (format!("A company provider key was {}", if action.ends_with("removed") { "removed" } else if action.ends_with("rotated") { "rotated" } else { "added" }), format!("By {who}."), None, "1 minute"),
                "revoke_all" => ("Sign out everywhere".to_owned(), format!("Used by {who}. {} sessions ended.", after.as_ref().map(|a| a["sessions"].to_string()).unwrap_or_default()), None, "1 minute"),
                _ => ("Audit log exported".to_owned(), format!("By {who}."), None, "1 minute"),
            };
            fire(state, ws, rule, &title, &detail, subject.as_deref(), window).await?;
        }
    }
    Ok(until)
}

/// Writes an alert and emails the admins, if the rule is on and the same
/// alert wasn't sent within `window`.
pub(crate) async fn fire(state: &AppState, ws: Uuid, rule: &str, title: &str, detail: &str, subject: Option<&str>, window: &str) -> AppResult<()> {
    let Some(def) = RULES.iter().find(|r| r.0 == rule) else { return Ok(()) };
    let saved = sqlx::query("select enabled, channels from security_alert_rules where workspace_id = $1 and rule = $2").bind(ws).bind(rule).fetch_optional(&state.db).await?;
    let (enabled, channels): (bool, Vec<String>) = match saved {
        Some(r) => (r.try_get("enabled")?, r.try_get("channels")?),
        None => (def.4, def.3.iter().map(|c| (*c).to_owned()).collect()),
    };
    if !enabled {
        return Ok(());
    }
    // `window` is one of a few fixed strings.
    let recent: bool = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select exists (select 1 from security_alerts where workspace_id = $1 and rule = $2 and subject is not distinct from $3 and created_at > now() - interval '{window}')"
    )))
    .bind(ws)
    .bind(rule)
    .bind(subject)
    .fetch_one(&state.db)
    .await?;
    if recent && window != "1 minute" {
        return Ok(());
    }
    sqlx::query("insert into security_alerts (id, workspace_id, rule, tone, title, detail, subject) values ($1, $2, $3, 'w', $4, $5, $6)")
        .bind(Uuid::now_v7())
        .bind(ws)
        .bind(rule)
        .bind(title)
        .bind(detail)
        .bind(subject)
        .execute(&state.db)
        .await?;
    if channels.iter().any(|c| c == "email") {
        let to: Vec<(String, String)> = sqlx::query_as("select u.email, w.name from workspace_members m join users u on u.id = m.user_id join workspaces w on w.id = m.workspace_id where m.workspace_id = $1 and m.status = 'active' and m.role in ('owner', 'admin')")
            .bind(ws)
            .fetch_all(&state.db)
            .await?;
        let link = format!("{}/admin/security#alerts", state.config.web_origin.trim_end_matches('/'));
        for (addr, name) in to {
            let lines: Vec<String> = [Some(format!("{title}.")), (!detail.is_empty()).then(|| detail.to_owned()), Some(format!("You get this because {name} has the alert \u{201c}{}\u{201d} on.", def.1))].into_iter().flatten().collect();
            let mail = email::simple("security_alert", &addr, format!("Security alert in {name}: {title}"), &lines, ("Open security", &link), Some(ws));
            state.mailer.send(&state.db, mail).await.map_err(|e| AppError::Internal(e.to_string()))?;
        }
    }
    Ok(())
}

/// Scans the audit log for alert events every 15 seconds.
pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut since = Utc::now();
        let mut tick = tokio::time::interval(Duration::from_secs(15));
        loop {
            tick.tick().await;
            match scan(&state, since).await {
                Ok(t) => since = t,
                Err(err) => tracing::warn!("security alert scan failed: {err}"),
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges_parse_and_match() {
        let r = Range::parse("203.0.113.9/24").unwrap();
        assert_eq!(r.text(), "203.0.113.0/24");
        assert!(r.contains("203.0.113.200".parse().unwrap()));
        assert!(!r.contains("203.0.114.1".parse().unwrap()));
        assert!(r.contains("::ffff:203.0.113.7".parse().unwrap()));
        assert_eq!(Range::parse("198.51.100.7").unwrap().text(), "198.51.100.7/32");
        assert!(Range::parse("2001:db8::/32").unwrap().contains("2001:db8:1::5".parse().unwrap()));
        assert!(Range::parse("300.1.1.1").is_none() && Range::parse("1.2.3.4/33").is_none() && Range::parse("nope").is_none());
    }

    #[test]
    fn totp_matches_the_rfc_vectors() {
        // RFC 6238 appendix B, SHA-1, the last six digits.
        let secret = b"12345678901234567890";
        assert_eq!(totp(secret, 59 / 30), "287082");
        assert_eq!(totp(secret, 1111111109 / 30), "081804");
        assert_eq!(totp(secret, 1234567890 / 30), "005924");
        assert_eq!(totp(secret, 2000000000 / 30), "279037");
        assert_eq!(base32(b"12345678901234567890"), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    }
}

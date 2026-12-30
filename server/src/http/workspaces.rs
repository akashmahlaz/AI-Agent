//! Workspaces and the people in them: the switcher's list, creating a team
//! workspace, members (roles, suspend, remove, sign-out), groups and the
//! repositories they open, custom roles, ownership transfer, the overview's
//! numbers, recent audit events and the enterprise account above
//! workspaces. Every handler checks the caller's permission in perm.rs and
//! writes an audit row for every change.

use std::collections::{HashMap, HashSet};

use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, header},
    response::{IntoResponse, Response},
};
use base64ct::{Base64UrlUnpadded, Encoding};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgExecutor, Row};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Authed, BaseRole, Kind, Member, Perm, Perms},
    session,
};
use crate::{
    email,
    http::error::{AppError, AppResult},
    state::AppState,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// A random, URL-safe secret (32 bytes).
pub(crate) fn random_token() -> AppResult<String> {
    let mut bytes = [0u8; 32];
    aws_lc_rs::rand::fill(&mut bytes).map_err(|_| AppError::Internal("no randomness available".into()))?;
    Ok(Base64UrlUnpadded::encode_string(&bytes))
}

/// How a secret is stored: its SHA-256.
pub(crate) fn hash_token(token: &str) -> String {
    Base64UrlUnpadded::encode_string(&Sha256::digest(token.as_bytes()))
}

/// The signed-in person and their place in the workspace in the path.
async fn in_ws(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    Ok((auth, m))
}

fn team_only(m: &Member) -> AppResult<()> {
    if m.kind == Kind::Team {
        Ok(())
    } else {
        Err(AppError::BadRequest("a personal workspace has only you in it".into()))
    }
}

/// Makes sure the person has a personal workspace and gives back its id.
pub async fn ensure_personal(db: &sqlx::PgPool, user_id: Uuid) -> AppResult<Uuid> {
    sqlx::query(
        "insert into workspaces (id, kind, name, plan, created_by, opened_at)
         values ($1, 'personal', 'Personal', 'free', $2, now())
         on conflict (created_by) where kind = 'personal' do nothing",
    )
    .bind(Uuid::now_v7())
    .bind(user_id)
    .execute(db)
    .await?;
    let id: Uuid = sqlx::query("select id from workspaces where created_by = $1 and kind = 'personal'")
        .bind(user_id)
        .fetch_one(db)
        .await?
        .try_get("id")?;
    sqlx::query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner') on conflict do nothing")
        .bind(id)
        .bind(user_id)
        .execute(db)
        .await?;
    sqlx::query("update users set current_workspace_id = $2 where id = $1 and current_workspace_id is null")
        .bind(user_id)
        .bind(id)
        .execute(db)
        .await?;
    Ok(id)
}

const RESERVED: [&str; 24] = [
    "admin", "api", "app", "auth", "billing", "blog", "chat", "docs", "help", "invite", "login", "new", "pricing", "root", "security",
    "settings", "share", "signup", "status", "support", "team", "test", "workspace", "www",
];

/// Why a workspace address can't be used, or None.
fn slug_problem(slug: &str) -> Option<&'static str> {
    if slug.len() < 3 {
        return Some("Use at least 3 characters.");
    }
    if slug.len() > 32 || !slug.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') || slug.starts_with('-') || slug.ends_with('-') {
        return Some("Use lower-case letters, numbers and dashes.");
    }
    if RESERVED.contains(&slug) {
        return Some("That address is reserved.");
    }
    None
}

pub(crate) fn valid_email(e: &str) -> bool {
    let e = e.trim();
    let Some((local, domain)) = e.split_once('@') else { return false };
    !local.is_empty() && domain.contains('.') && !domain.starts_with('.') && !domain.ends_with('.') && !e.contains(char::is_whitespace) && e.len() <= 254
}

fn clean_domain(d: Option<&str>) -> Option<String> {
    d.map(|d| d.trim().trim_start_matches('@').to_ascii_lowercase()).filter(|d| !d.is_empty())
}

fn valid_colour(c: &str) -> bool {
    c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|ch| ch.is_ascii_hexdigit())
}

/// Hours of agent time this month: by person in a workspace.
async fn hours_by_member(db: &sqlx::PgPool, ws: Uuid) -> AppResult<HashMap<Uuid, f64>> {
    let rows = sqlx::query(
        "select user_id, (sum(extract(epoch from coalesce(completed_at, now()) - started_at - make_interval(secs => paused_ms / 1000.0)) * hours_factor) / 3600.0)::float8 as hrs
           from runs
          where workspace_id = $1 and created_at >= date_trunc('month', now()) and started_at is not null
          group by user_id",
    )
    .bind(ws)
    .fetch_all(db)
    .await?;
    rows.iter()
        .map(|r| Ok((r.try_get::<Uuid, _>("user_id")?, r.try_get::<Option<f64>, _>("hrs")?.unwrap_or(0.0))))
        .collect()
}

// ---------------------------------------------------------------------------
// The switcher: list, current, switch
// ---------------------------------------------------------------------------

/// GET /workspaces: every workspace the person is in, and the current one.
pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let current = perm::current_workspace(&state, auth.user_id).await?;
    let rows = sqlx::query(
        "select w.id, w.kind, w.name, w.slug, w.plan, m.role, w.enterprise_id,
                (select count(*) from workspace_members x where x.workspace_id = w.id and x.status <> 'removed') as members
           from workspace_members m join workspaces w on w.id = m.workspace_id
          where m.user_id = $1 and m.status = 'active'
          order by (w.kind = 'personal') desc, w.created_at",
    )
    .bind(auth.user_id)
    .fetch_all(&state.db)
    .await?;
    let list = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.try_get("id")?;
            Ok(json!({
                "id": id,
                "kind": r.try_get::<String, _>("kind")?,
                "name": r.try_get::<String, _>("name")?,
                "slug": r.try_get::<Option<String>, _>("slug")?,
                "plan": r.try_get::<String, _>("plan")?,
                "role": r.try_get::<String, _>("role")?,
                "members": r.try_get::<i64, _>("members")?,
                "enterpriseId": r.try_get::<Option<Uuid>, _>("enterprise_id")?,
                "current": id == current,
            }))
        })
        .collect::<AppResult<Vec<_>>>()?;
    Ok(Json(json!({ "workspaces": list, "currentId": current })))
}

/// POST /workspaces/{id}/switch: makes it the current workspace.
pub async fn switch(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, _m) = in_ws(&state, &headers, ws).await?;
    sqlx::query("update users set current_workspace_id = $2 where id = $1").bind(auth.user_id).bind(ws).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "workspace.switched").workspace(ws).req(&headers)).await?;
    perm::changed();
    Ok(Json(json!({ "ok": true, "currentId": ws })))
}

/// The person's role and permissions in one workspace.
fn me_json(m: &Member) -> Value {
    json!({
        "role": m.role.key(),
        "customRole": m.custom_role.as_ref().map(|(id, name)| json!({ "id": id, "name": name })),
        "permissions": m.perms.keys(),
        "admin": m.is_admin(),
        "kind": if m.kind == Kind::Team { "team" } else { "personal" },
    })
}

/// GET /workspaces/{id}/me
pub async fn me(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (_auth, m) = in_ws(&state, &headers, ws).await?;
    Ok(Json(me_json(&m)))
}

/// GET /workspaces/{id}: the workspace, its counts and the caller's place.
pub async fn get(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (_auth, m) = in_ws(&state, &headers, ws).await?;
    Ok(Json(summary(&state, &m).await?))
}

async fn summary(state: &AppState, m: &Member) -> AppResult<Value> {
    let r = sqlx::query(
        "select w.id, w.kind, w.name, w.slug, w.plan, w.billing_period, w.billing_email, w.email_domain, w.trial_ends_at,
                w.location, w.session_idle_minutes, w.session_max_hours, w.rules, w.opened_at, w.created_at,
                e.id as enterprise_id, e.name as enterprise_name,
                (select count(*) from workspace_members x where x.workspace_id = w.id and x.status <> 'removed') as members,
                (select count(*) from workspace_members x where x.workspace_id = w.id and x.status = 'suspended') as suspended,
                (select count(*) from groups g where g.workspace_id = w.id) as groups,
                (select count(*) from workspace_invites i where i.workspace_id = w.id and i.status = 'pending' and i.expires_at > now()) as pending,
                (select u.display_name from workspace_members o join users u on u.id = o.user_id where o.workspace_id = w.id and o.role = 'owner') as owner_name
           from workspaces w left join enterprises e on e.id = w.enterprise_id
          where w.id = $1",
    )
    .bind(m.workspace_id)
    .fetch_one(&state.db)
    .await?;
    let enterprise_id: Option<Uuid> = r.try_get("enterprise_id")?;
    Ok(json!({
        "id": r.try_get::<Uuid, _>("id")?,
        "kind": r.try_get::<String, _>("kind")?,
        "name": r.try_get::<String, _>("name")?,
        "slug": r.try_get::<Option<String>, _>("slug")?,
        "plan": r.try_get::<String, _>("plan")?,
        "billingPeriod": r.try_get::<Option<String>, _>("billing_period")?,
        "billingEmail": if m.is_admin() { r.try_get::<Option<String>, _>("billing_email")? } else { None },
        "emailDomain": r.try_get::<Option<String>, _>("email_domain")?,
        "trialEndsAt": r.try_get::<Option<DateTime<Utc>>, _>("trial_ends_at")?,
        "location": r.try_get::<Option<String>, _>("location")?,
        "sessionIdleMinutes": r.try_get::<Option<i32>, _>("session_idle_minutes")?,
        "sessionMaxHours": r.try_get::<Option<i32>, _>("session_max_hours")?,
        "rules": r.try_get::<Value, _>("rules")?,
        "openedAt": r.try_get::<Option<DateTime<Utc>>, _>("opened_at")?,
        "createdAt": r.try_get::<DateTime<Utc>, _>("created_at")?,
        "enterprise": enterprise_id.map(|id| Ok::<_, AppError>(json!({ "id": id, "name": r.try_get::<String, _>("enterprise_name")? }))).transpose()?,
        "members": r.try_get::<i64, _>("members")?,
        "suspended": r.try_get::<i64, _>("suspended")?,
        "groups": r.try_get::<i64, _>("groups")?,
        "pendingInvites": r.try_get::<i64, _>("pending")?,
        "ownerName": r.try_get::<Option<String>, _>("owner_name")?,
        "me": me_json(m),
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchWorkspace {
    name: Option<String>,
    email_domain: Option<String>,
    billing_email: Option<String>,
    location: Option<String>,
    /// 0 clears the limit.
    session_idle_minutes: Option<i32>,
    session_max_hours: Option<i32>,
}

/// PATCH /workspaces/{id}: owners and admins change its details and the
/// sign-in limits (idle time and longest session).
pub async fn update(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(p): Json<PatchWorkspace>) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(&state, &headers, ws).await?;
    team_only(&m)?;
    m.require_admin()?;
    if p.session_idle_minutes.is_some() || p.session_max_hours.is_some() {
        m.require(Perm::PolicySso)?;
    }
    if let Some(n) = &p.name {
        let n = n.trim();
        if n.is_empty() || n.chars().count() > 40 {
            return Err(AppError::BadRequest("Give your workspace a name (40 characters at most).".into()));
        }
    }
    if let Some(e) = p.billing_email.as_deref().filter(|e| !e.trim().is_empty()) {
        if !valid_email(e) {
            return Err(AppError::BadRequest("Enter an email address for invoices.".into()));
        }
    }
    let limit = |v: Option<i32>, max: i32| match v {
        Some(n) if n < 0 || n > max => Err(AppError::BadRequest("that sign-in limit is out of range".into())),
        other => Ok(other),
    };
    let idle = limit(p.session_idle_minutes, 60 * 24 * 30)?;
    let longest = limit(p.session_max_hours, 24 * 365)?;
    let before = summary(&state, &m).await?;
    sqlx::query(
        "update workspaces set
            name = coalesce($2, name),
            email_domain = case when $3::text is null then email_domain else nullif($3, '') end,
            billing_email = case when $4::text is null then billing_email else nullif($4, '') end,
            location = case when $5::text is null then location else nullif($5, '') end,
            session_idle_minutes = case when $6::int is null then session_idle_minutes else nullif($6, 0) end,
            session_max_hours = case when $7::int is null then session_max_hours else nullif($7, 0) end,
            updated_at = now()
          where id = $1",
    )
    .bind(ws)
    .bind(p.name.as_deref().map(str::trim))
    .bind(p.email_domain.as_deref().map(|d| clean_domain(Some(d)).unwrap_or_default()))
    .bind(p.billing_email.as_deref().map(str::trim))
    .bind(p.location.as_deref().map(str::trim))
    .bind(idle)
    .bind(longest)
    .execute(&state.db)
    .await?;
    let after = summary(&state, &m).await?;
    if idle.is_some() || longest.is_some() {
        // Members' cached checks pick up the new limits on their next request.
        let ids: Vec<Uuid> = sqlx::query("select user_id from workspace_members where workspace_id = $1")
            .bind(ws)
            .fetch_all(&state.db)
            .await?
            .iter()
            .map(|r| r.try_get("user_id"))
            .collect::<Result<_, _>>()?;
        for id in ids {
            session::forget_user(id, None);
        }
    }
    let pick = |v: &Value| json!({ "name": v["name"], "emailDomain": v["emailDomain"], "billingEmail": v["billingEmail"], "location": v["location"], "sessionIdleMinutes": v["sessionIdleMinutes"], "sessionMaxHours": v["sessionMaxHours"] });
    audit::write(&state.db, Audit::person(auth.user_id, "workspace.updated").workspace(ws).target("workspace", ws, after["name"].as_str()).before(pick(&before)).after(pick(&after)).req(&headers)).await?;
    Ok(Json(after))
}

#[derive(Deserialize)]
pub struct SlugQuery {
    slug: String,
}

/// GET /workspaces/slug-available?slug=
pub async fn slug_available(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<SlugQuery>) -> AppResult<Json<Value>> {
    perm::authed(&state, &headers).await?;
    let slug = q.slug.trim().to_ascii_lowercase();
    if let Some(problem) = slug_problem(&slug) {
        return Ok(Json(json!({ "slug": slug, "available": false, "reason": problem })));
    }
    let taken = sqlx::query("select 1 from workspaces where slug = $1").bind(&slug).fetch_optional(&state.db).await?.is_some();
    Ok(Json(json!({ "slug": slug, "available": !taken, "reason": if taken { Some("Taken") } else { None } })))
}

// ---------------------------------------------------------------------------
// Creating a team workspace (workspace-new)
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewGroup {
    name: String,
    #[serde(default)]
    colour: Option<String>,
    #[serde(default)]
    emails: Vec<String>,
    /// Repositories (owner/name) this group's agents may open.
    #[serde(default)]
    repos: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewWorkspace {
    name: String,
    slug: String,
    #[serde(default)]
    email_domain: Option<String>,
    #[serde(default)]
    groups: Vec<NewGroup>,
    #[serde(default)]
    repos: Vec<String>,
    /// "team" or "trial".
    #[serde(default)]
    plan: Option<String>,
    #[serde(default)]
    period: Option<String>,
    #[serde(default)]
    billing_email: Option<String>,
    #[serde(default)]
    rules: Option<Value>,
    #[serde(default)]
    enterprise_id: Option<Uuid>,
}

/// POST /workspaces: makes a team workspace in one go: its groups, their
/// repositories and the first invites, held until the owner opens it.
pub async fn create(State(state): State<AppState>, headers: HeaderMap, Json(p): Json<NewWorkspace>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let name = p.name.trim().to_owned();
    if name.is_empty() || name.chars().count() > 40 {
        return Err(AppError::BadRequest("Give your workspace a name.".into()));
    }
    let slug = p.slug.trim().to_ascii_lowercase();
    if let Some(problem) = slug_problem(&slug) {
        return Err(AppError::BadRequest(problem.into()));
    }
    let domain = clean_domain(p.email_domain.as_deref());
    let trial = p.plan.as_deref() == Some("trial");
    let period = match p.period.as_deref() {
        None | Some("monthly") => "monthly",
        Some("yearly") => "yearly",
        Some(_) => return Err(AppError::BadRequest("period must be monthly or yearly".into())),
    };
    let billing_email = p.billing_email.as_deref().map(str::trim).filter(|e| !e.is_empty()).map(str::to_owned);
    if !trial && billing_email.as_deref().is_none_or(|e| !valid_email(e)) {
        return Err(AppError::BadRequest("Enter an email address for invoices.".into()));
    }
    let mut seen_groups = HashSet::new();
    for g in &p.groups {
        let n = g.name.trim();
        if n.is_empty() || n.chars().count() > 24 {
            return Err(AppError::BadRequest("Each group needs a name (24 characters at most).".into()));
        }
        if !seen_groups.insert(n.to_lowercase()) {
            return Err(AppError::BadRequest(format!("There's already a group called {n}.")));
        }
        if let Some(e) = g.emails.iter().map(|e| e.trim()).find(|e| !e.is_empty() && !valid_email(e)) {
            return Err(AppError::BadRequest(format!("{e} doesn't look like an email address.")));
        }
        if let Some(c) = g.colour.as_deref().filter(|c| !valid_colour(c)) {
            return Err(AppError::BadRequest(format!("{c} isn't a colour")));
        }
    }
    let all_repos: Vec<String> = p.repos.iter().chain(p.groups.iter().flat_map(|g| g.repos.iter())).map(|r| r.trim().to_owned()).collect();
    if let Some(bad) = all_repos.iter().find(|r| !super::agent::valid_repo(r)) {
        return Err(AppError::BadRequest(format!("{bad} doesn't look like owner/name")));
    }
    if let Some(e) = p.enterprise_id {
        // Only someone who runs a workspace in that company account adds one to it.
        let ok = sqlx::query(
            "select 1 from workspaces w join workspace_members m on m.workspace_id = w.id
              where w.enterprise_id = $1 and m.user_id = $2 and m.status = 'active' and m.role in ('owner', 'admin') limit 1",
        )
        .bind(e)
        .bind(auth.user_id)
        .fetch_optional(&state.db)
        .await?
        .is_some();
        if !ok {
            return Err(AppError::Forbidden("only an owner or admin in that company account can add a workspace to it".into()));
        }
    }

    let me: (String, Option<String>) = {
        let r = sqlx::query("select email, display_name from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
        (r.try_get("email")?, r.try_get("display_name")?)
    };
    let mut tx = state.db.begin().await?;
    let ws = Uuid::now_v7();
    let inserted = sqlx::query(
        "insert into workspaces (id, kind, name, slug, enterprise_id, email_domain, plan, billing_period, billing_email, trial_ends_at, rules, created_by)
         values ($1, 'team', $2, $3, $4, $5, $6, $7, $8, case when $9 then now() + interval '14 days' end, $10, $11)
         on conflict (slug) do nothing",
    )
    .bind(ws)
    .bind(&name)
    .bind(&slug)
    .bind(p.enterprise_id)
    .bind(domain.as_deref())
    // With payments on, a team starts on the trial until its owner pays.
    .bind(if trial || super::paypal::on() { "trial" } else { "team" })
    .bind(period)
    .bind(billing_email.as_deref())
    .bind(trial || super::paypal::on())
    .bind(p.rules.clone().unwrap_or_else(|| json!({})))
    .bind(auth.user_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if inserted == 0 {
        return Err(AppError::Conflict(format!("lovecode.app/{slug} belongs to another workspace.")));
    }
    sqlx::query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')").bind(ws).bind(auth.user_id).execute(&mut *tx).await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "workspace.created").workspace(ws).target("workspace", ws, Some(&name)).after(json!({ "slug": slug, "plan": if trial { "trial" } else { "team" }, "period": period })).req(&headers)).await?;

    for r in &all_repos {
        sqlx::query("insert into workspace_repos (workspace_id, repo, connected_by) values ($1, $2, $3) on conflict do nothing")
            .bind(ws)
            .bind(r)
            .bind(auth.user_id)
            .execute(&mut *tx)
            .await?;
    }

    // Groups; the creator leads each and is in each, so their agents can
    // open every repository straight away.
    const SPARE: [&str; 8] = ["#ff8a5c", "#ff5c8a", "#7a8cff", "#ffb35c", "#3fb27f", "#8a63d2", "#2bb3c0", "#9aa0ad"];
    let mut invites: Vec<(String, Vec<Uuid>)> = Vec::new();
    let mut groups_out = Vec::new();
    for (i, g) in p.groups.iter().enumerate() {
        let gid = Uuid::now_v7();
        let colour = g.colour.clone().unwrap_or_else(|| SPARE[i % SPARE.len()].to_owned());
        sqlx::query("insert into groups (id, workspace_id, name, colour, lead_id) values ($1, $2, $3, $4, $5)")
            .bind(gid)
            .bind(ws)
            .bind(g.name.trim())
            .bind(&colour)
            .bind(auth.user_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("insert into group_members (group_id, user_id) values ($1, $2)").bind(gid).bind(auth.user_id).execute(&mut *tx).await?;
        for r in &g.repos {
            sqlx::query("insert into group_repos (group_id, repo) values ($1, $2) on conflict do nothing").bind(gid).bind(r.trim()).execute(&mut *tx).await?;
        }
        audit::write(&mut *tx, Audit::person(auth.user_id, "group.created").workspace(ws).target("group", gid, Some(g.name.trim())).after(json!({ "colour": colour, "repos": g.repos })).req(&headers)).await?;
        for e in g.emails.iter().map(|e| e.trim().to_lowercase()).filter(|e| !e.is_empty() && *e != me.0.to_lowercase()) {
            match invites.iter_mut().find(|(x, _)| *x == e) {
                Some((_, gs)) => gs.push(gid),
                None => invites.push((e, vec![gid])),
            }
        }
        groups_out.push(json!({ "id": gid, "name": g.name.trim(), "colour": colour }));
    }
    // A Team trial is for up to 10 members, the owner included.
    if let Some(max) = super::plans::Plan::Trial.max_members().filter(|_| trial) {
        if invites.len() as i64 + 1 > max {
            return Err(AppError::BadRequest(format!("The Team trial is for up to {max} members. Invite {} people or fewer for now.", max - 1)));
        }
    }
    // Invites wait until the owner opens the workspace. Addresses outside
    // the company domain join as viewers until an admin changes that.
    for (e, gs) in &invites {
        let outside = domain.as_deref().is_some_and(|d| !e.ends_with(&format!("@{d}")));
        let role = if outside { "viewer" } else { "member" };
        super::invites::insert(&mut tx, ws, e, role, gs, auth.user_id, true).await?;
        audit::write(&mut *tx, Audit::person(auth.user_id, "invite.created").workspace(ws).target_named("invite", e).after(json!({ "role": role, "held": true })).req(&headers)).await?;
    }
    tx.commit().await?;
    Ok(Json(json!({
        "id": ws,
        "name": name,
        "slug": slug,
        "groups": groups_out,
        "invites": invites.len(),
        "repos": all_repos.iter().collect::<HashSet<_>>().len(),
        "owner": me.1.unwrap_or(me.0),
    })))
}

/// POST /workspaces/{id}/open: the owner opens a new workspace: its held
/// invites go out and it becomes the current workspace.
pub async fn open(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(&state, &headers, ws).await?;
    team_only(&m)?;
    m.require(Perm::MemberInvite)?;
    let first = sqlx::query("update workspaces set opened_at = now() where id = $1 and opened_at is null").bind(ws).execute(&state.db).await?.rows_affected() > 0;
    let held: Vec<Uuid> = sqlx::query("update workspace_invites set held = false, sent_at = now(), expires_at = now() + interval '7 days' where workspace_id = $1 and held and status = 'pending' returning id")
        .bind(ws)
        .fetch_all(&state.db)
        .await?
        .iter()
        .map(|r| r.try_get("id"))
        .collect::<Result<_, _>>()?;
    for id in &held {
        super::invites::send_email(&state, *id).await?;
    }
    sqlx::query("update users set current_workspace_id = $2 where id = $1").bind(auth.user_id).bind(ws).execute(&state.db).await?;
    if first {
        audit::write(&state.db, Audit::person(auth.user_id, "workspace.opened").workspace(ws).after(json!({ "invitesSent": held.len() })).req(&headers)).await?;
    }
    perm::changed();
    Ok(Json(json!({ "ok": true, "invitesSent": held.len(), "currentId": ws })))
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

#[derive(Deserialize, Default)]
pub struct MembersQuery {
    #[serde(default)]
    q: Option<String>,
}

async fn member_rows(state: &AppState, ws: Uuid, q: Option<&str>) -> AppResult<Vec<Value>> {
    let rows = sqlx::query(
        "select u.id, u.email, u.display_name, u.avatar_url, u.last_active_at, u.password_hash is not null as has_password,
                m.role, m.status, m.joined_at, m.status_changed_at, r.id as custom_id, r.name as custom_name, ra.expires_at as custom_expires,
                coalesce((select array_agg(gm.group_id) from group_members gm join groups g on g.id = gm.group_id
                           where g.workspace_id = m.workspace_id and gm.user_id = m.user_id), '{}') as groups,
                coalesce((select array_agg(distinct o.provider) from oauth_accounts o where o.user_id = u.id), '{}') as providers,
                (select count(*) from auth_sessions s where s.user_id = u.id and s.revoked_at is null and s.expires_at > now()) as sessions,
                (select count(*) from conversations c where c.workspace_id = m.workspace_id and c.user_id = u.id
                   and c.created_at >= date_trunc('month', now())) as tasks,
                (select count(*) from conversations c where c.workspace_id = m.workspace_id and coalesce(c.assignee_id, c.user_id) = u.id
                   and c.merged_at >= date_trunc('month', now())) as merged,
                m.scim_external_id is not null as provisioned
           from workspace_members m join users u on u.id = m.user_id
           left join role_assignments ra on ra.workspace_id = m.workspace_id and ra.user_id = m.user_id
                 and (ra.expires_at is null or ra.expires_at > now())
           left join roles r on r.id = ra.role_id
          where m.workspace_id = $1 and m.status <> 'removed'
            and ($2::text is null or u.email ilike '%' || $2 || '%' or u.display_name ilike '%' || $2 || '%')
          order by (m.role = 'owner') desc, lower(coalesce(u.display_name, u.email))",
    )
    .bind(ws)
    .bind(q.map(str::trim).filter(|s| !s.is_empty()))
    .fetch_all(&state.db)
    .await?;
    let hours = hours_by_member(&state.db, ws).await?;
    rows.iter()
        .map(|r| {
            let id: Uuid = r.try_get("id")?;
            let providers: Vec<String> = r.try_get("providers")?;
            let has_password: bool = r.try_get("has_password")?;
            let sign_in = if providers.iter().any(|p| p == "google") {
                "google"
            } else if has_password {
                "password"
            } else if providers.iter().any(|p| p == "github_user") {
                "github"
            } else {
                "password"
            };
            let custom: Option<Uuid> = r.try_get("custom_id")?;
            let email: String = r.try_get("email")?;
            Ok(json!({
                "id": id,
                "email": email,
                "name": r.try_get::<Option<String>, _>("display_name")?.unwrap_or_else(|| email.split('@').next().unwrap_or("").to_owned()),
                "avatar": r.try_get::<Option<String>, _>("avatar_url")?,
                "role": r.try_get::<String, _>("role")?,
                "customRole": custom.map(|id| Ok::<_, AppError>(json!({ "id": id, "name": r.try_get::<String, _>("custom_name")?, "expiresAt": r.try_get::<Option<DateTime<Utc>>, _>("custom_expires")? }))).transpose()?,
                "status": r.try_get::<String, _>("status")?,
                "joinedAt": r.try_get::<DateTime<Utc>, _>("joined_at")?,
                "lastActiveAt": r.try_get::<Option<DateTime<Utc>>, _>("last_active_at")?,
                "groups": r.try_get::<Vec<Uuid>, _>("groups")?,
                "signIn": sign_in,
                "sessions": r.try_get::<i64, _>("sessions")?,
                "tasks": r.try_get::<i64, _>("tasks")?,
                "merged": r.try_get::<i64, _>("merged")?,
                "provisioned": r.try_get::<bool, _>("provisioned")?,
                "hours": (hours.get(&id).copied().unwrap_or(0.0) * 10.0).round() / 10.0,
            }))
        })
        .collect()
}

/// GET /workspaces/{id}/members (owners and admins)
pub async fn members(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(q): Query<MembersQuery>) -> AppResult<Json<Value>> {
    let (_auth, m) = in_ws(&state, &headers, ws).await?;
    m.require_admin()?;
    Ok(Json(json!({ "members": member_rows(&state, ws, q.q.as_deref()).await? })))
}

fn csv_field(s: &str) -> String {
    // Leading = + - @ would run as a formula in a spreadsheet.
    let s = if s.starts_with(['=', '+', '-', '@']) { format!("'{s}") } else { s.to_owned() };
    if s.contains([',', '"', '\n', '\r']) { format!("\"{}\"", s.replace('"', "\"\"")) } else { s }
}

/// GET /workspaces/{id}/members.csv (owners and admins)
pub async fn members_csv(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Response> {
    let (auth, m) = in_ws(&state, &headers, ws).await?;
    m.require_admin()?;
    let rows = member_rows(&state, ws, None).await?;
    let groups: HashMap<Uuid, String> = sqlx::query("select id, name from groups where workspace_id = $1")
        .bind(ws)
        .fetch_all(&state.db)
        .await?
        .iter()
        .map(|r| Ok((r.try_get("id")?, r.try_get("name")?)))
        .collect::<AppResult<_>>()?;
    let mut out = String::from("Name,Email,Role,Status,Groups,Sign-in,Last active,Joined,Tasks this month,Hours this month\n");
    for r in &rows {
        let role = r["customRole"]["name"].as_str().map(str::to_owned).unwrap_or_else(|| BaseRole::parse(r["role"].as_str().unwrap_or("")).map(|x| x.label().to_owned()).unwrap_or_default());
        let gs: Vec<&str> = r["groups"].as_array().into_iter().flatten().filter_map(|g| g.as_str()).filter_map(|g| Uuid::parse_str(g).ok()).filter_map(|g| groups.get(&g).map(String::as_str)).collect();
        let cells = [
            r["name"].as_str().unwrap_or("").to_owned(),
            r["email"].as_str().unwrap_or("").to_owned(),
            role,
            r["status"].as_str().unwrap_or("").to_owned(),
            gs.join("; "),
            r["signIn"].as_str().unwrap_or("").to_owned(),
            r["lastActiveAt"].as_str().unwrap_or("").to_owned(),
            r["joinedAt"].as_str().unwrap_or("").to_owned(),
            r["tasks"].to_string(),
            r["hours"].to_string(),
        ];
        out.push_str(&cells.iter().map(|c| csv_field(c)).collect::<Vec<_>>().join(","));
        out.push('\n');
    }
    let slug: Option<String> = sqlx::query("select slug from workspaces where id = $1").bind(ws).fetch_one(&state.db).await?.try_get("slug")?;
    audit::write(&state.db, Audit::person(auth.user_id, "member.exported").workspace(ws).after(json!({ "rows": rows.len() })).req(&headers)).await?;
    let file = format!("{}-members.csv", slug.unwrap_or_else(|| "workspace".into()));
    let mut res = out.into_response();
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/csv; charset=utf-8"));
    h.insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!("attachment; filename=\"{file}\"")).map_err(|_| AppError::Internal("bad file name".into()))?,
    );
    Ok(res)
}

/// The people (by id) in a workspace, with their role and status, for a
/// bulk change. Refuses ids that aren't members.
async fn targets<'e, E: PgExecutor<'e>>(db: E, ws: Uuid, ids: &[Uuid]) -> AppResult<Vec<(Uuid, BaseRole, String, String)>> {
    if ids.is_empty() {
        return Err(AppError::BadRequest("pick at least one person".into()));
    }
    let rows = sqlx::query(
        "select m.user_id, m.role, m.status, coalesce(u.display_name, u.email) as name
           from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and m.user_id = any($2)",
    )
    .bind(ws)
    .bind(ids)
    .fetch_all(db)
    .await?;
    if rows.len() != ids.iter().collect::<HashSet<_>>().len() {
        return Err(AppError::NotFound("someone picked isn't in this workspace".into()));
    }
    rows.iter()
        .map(|r| Ok((r.try_get("user_id")?, BaseRole::parse(&r.try_get::<String, _>("role")?).unwrap_or(BaseRole::Viewer), r.try_get("status")?, r.try_get("name")?)))
        .collect()
}

#[derive(Deserialize)]
pub struct Ids {
    ids: Vec<Uuid>,
}

#[derive(Deserialize)]
pub struct RoleChange {
    #[serde(default)]
    ids: Vec<Uuid>,
    role: String,
}

async fn change_roles(state: &AppState, headers: &HeaderMap, ws: Uuid, ids: &[Uuid], role: &str) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(state, headers, ws).await?;
    team_only(&m)?;
    m.require(Perm::MemberRoles)?;
    let to = match BaseRole::parse(role) {
        Some(BaseRole::Owner) => return Err(AppError::BadRequest("there is one owner; the owner hands it over from their own profile".into())),
        Some(r) => r,
        None => return Err(AppError::BadRequest("role must be admin, member or viewer".into())),
    };
    let mut tx = state.db.begin().await?;
    let people = targets(&mut *tx, ws, ids).await?;
    if people.iter().any(|p| p.1 == BaseRole::Owner) {
        return Err(AppError::BadRequest("the owner's role can't be changed".into()));
    }
    // An admin can't make someone more than they are.
    if to == BaseRole::Admin && !m.is_admin() {
        return Err(AppError::Forbidden("only owners and admins can make someone an admin".into()));
    }
    for (id, from, _status, name) in &people {
        sqlx::query("update workspace_members set role = $3 where workspace_id = $1 and user_id = $2").bind(ws).bind(id).bind(to.key()).execute(&mut *tx).await?;
        let had_custom = sqlx::query("delete from role_assignments where workspace_id = $1 and user_id = $2 returning role_id").bind(ws).bind(id).fetch_optional(&mut *tx).await?;
        let before = match had_custom {
            Some(r) => json!({ "role": from.key(), "customRoleId": r.try_get::<Uuid, _>("role_id")? }),
            None => json!({ "role": from.key() }),
        };
        audit::write(&mut *tx, Audit::person(auth.user_id, "member.role_changed").workspace(ws).target("member", *id, Some(name)).before(before).after(json!({ "role": to.key() })).req(headers)).await?;
    }
    tx.commit().await?;
    perm::changed();
    Ok(Json(json!({ "ok": true, "role": to.key(), "changed": people.len() })))
}

#[derive(Deserialize)]
pub struct OneRole {
    role: String,
}

/// PATCH /workspaces/{id}/members/{uid} {role}
pub async fn set_role(State(state): State<AppState>, headers: HeaderMap, Path((ws, uid)): Path<(Uuid, Uuid)>, Json(p): Json<OneRole>) -> AppResult<Json<Value>> {
    change_roles(&state, &headers, ws, &[uid], &p.role).await
}

/// POST /workspaces/{id}/members/role {ids, role}
pub async fn set_roles(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(p): Json<RoleChange>) -> AppResult<Json<Value>> {
    change_roles(&state, &headers, ws, &p.ids, &p.role).await
}

/// Stops the running tasks of these people in a workspace.
async fn stop_runs(state: &AppState, ws: Uuid, ids: &[Uuid]) -> AppResult<u64> {
    let runs: Vec<Uuid> = sqlx::query(
        "update runs set status = 'cancelled', completed_at = now(), updated_at = now()
          where workspace_id = $1 and user_id = any($2) and status in ('queued', 'running', 'paused')
          returning id",
    )
    .bind(ws)
    .bind(ids)
    .fetch_all(&state.db)
    .await?
    .iter()
    .map(|r| r.try_get("id"))
    .collect::<Result<_, _>>()?;
    for id in &runs {
        if let Some(handle) = state.agents.get(id) {
            handle.cancel();
        }
        state.agents.remove(id);
    }
    Ok(runs.len() as u64)
}

/// Sets people's status: suspended, removed, or active again (the Undo of
/// either). The owner and the caller are never changed this way.
async fn set_status(state: &AppState, headers: &HeaderMap, ws: Uuid, ids: &[Uuid], to: &str) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(state, headers, ws).await?;
    team_only(&m)?;
    m.require(Perm::MemberRemove)?;
    if ids.contains(&auth.user_id) {
        return Err(AppError::BadRequest("you can't change your own access here".into()));
    }
    let mut tx = state.db.begin().await?;
    let people = targets(&mut *tx, ws, ids).await?;
    if people.iter().any(|p| p.1 == BaseRole::Owner) {
        return Err(AppError::BadRequest("the owner can't be suspended or removed".into()));
    }
    if to != "active" && people.iter().any(|p| p.1 == BaseRole::Admin) && !m.is_admin() {
        return Err(AppError::Forbidden("only owners and admins can suspend or remove an admin".into()));
    }
    for (id, _role, from, name) in &people {
        if from == to {
            continue;
        }
        sqlx::query("update workspace_members set status = $3, status_changed_at = now() where workspace_id = $1 and user_id = $2")
            .bind(ws)
            .bind(id)
            .bind(to)
            .execute(&mut *tx)
            .await?;
        let kind = match (from.as_str(), to) {
            (_, "suspended") => "member.suspended",
            (_, "removed") => "member.removed",
            ("suspended", _) => "member.restored",
            _ => "member.readded",
        };
        audit::write(&mut *tx, Audit::person(auth.user_id, kind).workspace(ws).target("member", *id, Some(name)).before(json!({ "status": from })).after(json!({ "status": to })).req(headers)).await?;
    }
    tx.commit().await?;
    perm::changed();
    let stopped = if to == "active" { 0 } else { stop_runs(state, ws, ids).await? };
    Ok(Json(json!({ "ok": true, "status": to, "changed": people.len(), "runsStopped": stopped })))
}

/// POST /workspaces/{id}/members/suspend {ids}
pub async fn suspend(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(p): Json<Ids>) -> AppResult<Json<Value>> {
    set_status(&state, &headers, ws, &p.ids, "suspended").await
}

/// POST /workspaces/{id}/members/restore {ids}: undoes a suspend or a remove.
pub async fn restore(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(p): Json<Ids>) -> AppResult<Json<Value>> {
    set_status(&state, &headers, ws, &p.ids, "active").await
}

/// POST /workspaces/{id}/members/remove {ids}
pub async fn remove(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(p): Json<Ids>) -> AppResult<Json<Value>> {
    set_status(&state, &headers, ws, &p.ids, "removed").await
}

/// DELETE /workspaces/{id}/members/{uid}
pub async fn remove_one(State(state): State<AppState>, headers: HeaderMap, Path((ws, uid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    set_status(&state, &headers, ws, &[uid], "removed").await
}

/// POST /workspaces/{id}/members/{uid}/sessions/revoke: signs someone out on
/// every device.
pub async fn revoke_sessions(State(state): State<AppState>, headers: HeaderMap, Path((ws, uid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(&state, &headers, ws).await?;
    team_only(&m)?;
    m.require(Perm::MemberRemove)?;
    let person = targets(&state.db, ws, &[uid]).await?.remove(0);
    if person.1 == BaseRole::Owner && auth.user_id != uid {
        return Err(AppError::Forbidden("only the owner signs the owner out".into()));
    }
    let keep = (auth.user_id == uid).then_some(auth.session_id).flatten();
    let n = session::revoke_all(&state, uid, keep).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "member.signed_out").workspace(ws).target("member", uid, Some(&person.3)).after(json!({ "sessions": n })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "signedOut": n })))
}

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

/// GET /workspaces/{id}/groups
pub async fn groups(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (_auth, m) = in_ws(&state, &headers, ws).await?;
    m.require_admin()?;
    Ok(Json(json!({ "groups": group_rows(&state, ws).await?, "repos": workspace_repo_list(&state.db, ws).await? })))
}

async fn group_rows(state: &AppState, ws: Uuid) -> AppResult<Vec<Value>> {
    let rows = sqlx::query(
        "select g.id, g.name, g.colour, g.description, g.lead_id, g.idp_group,
                coalesce((select array_agg(gm.user_id order by gm.added_at) from group_members gm
                           join workspace_members m on m.workspace_id = g.workspace_id and m.user_id = gm.user_id and m.status <> 'removed'
                          where gm.group_id = g.id), '{}') as members,
                coalesce((select array_agg(gr.repo order by gr.repo) from group_repos gr where gr.group_id = g.id), '{}') as repos
           from groups g where g.workspace_id = $1 order by g.created_at",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let hours = hours_by_member(&state.db, ws).await?;
    // Someone in two groups counts half in each, as the design splits it.
    let mut per_person_groups: HashMap<Uuid, usize> = HashMap::new();
    for r in &rows {
        for u in r.try_get::<Vec<Uuid>, _>("members")? {
            *per_person_groups.entry(u).or_default() += 1;
        }
    }
    rows.iter()
        .map(|r| {
            let members: Vec<Uuid> = r.try_get("members")?;
            let hrs: f64 = members.iter().map(|u| hours.get(u).copied().unwrap_or(0.0) / per_person_groups.get(u).copied().unwrap_or(1) as f64).sum();
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?,
                "name": r.try_get::<String, _>("name")?,
                "colour": r.try_get::<String, _>("colour")?,
                "description": r.try_get::<String, _>("description")?,
                "leadId": r.try_get::<Option<Uuid>, _>("lead_id")?,
                "idpGroup": r.try_get::<Option<String>, _>("idp_group")?,
                "members": members,
                "repos": r.try_get::<Vec<String>, _>("repos")?,
                "hours": hrs.round(),
            }))
        })
        .collect()
}

/// Every repository the workspace knows: brought in, or opened by a group.
async fn workspace_repo_list(db: &sqlx::PgPool, ws: Uuid) -> AppResult<Vec<String>> {
    let rows = sqlx::query(
        "select repo from workspace_repos where workspace_id = $1
         union
         select gr.repo from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = $1
         order by 1",
    )
    .bind(ws)
    .fetch_all(db)
    .await?;
    rows.iter().map(|r| r.try_get("repo").map_err(Into::into)).collect()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupBody {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    colour: Option<String>,
    #[serde(default)]
    description: Option<String>,
    /// Some(None) clears the lead.
    #[serde(default, with = "double_option")]
    lead_id: Option<Option<Uuid>>,
    #[serde(default)]
    repos: Option<Vec<String>>,
}

mod double_option {
    use serde::{Deserialize, Deserializer};
    pub fn deserialize<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> {
        Option::<T>::deserialize(d).map(Some)
    }
}

async fn check_group_body(state: &AppState, ws: Uuid, g: &GroupBody, except: Option<Uuid>) -> AppResult<()> {
    if let Some(n) = &g.name {
        let n = n.trim();
        if n.is_empty() {
            return Err(AppError::BadRequest("Give the group a name.".into()));
        }
        if n.chars().count() > 40 {
            return Err(AppError::BadRequest("Group names are 40 characters at most.".into()));
        }
        let taken = sqlx::query("select 1 from groups where workspace_id = $1 and lower(name) = lower($2) and ($3::uuid is null or id <> $3)")
            .bind(ws)
            .bind(n)
            .bind(except)
            .fetch_optional(&state.db)
            .await?
            .is_some();
        if taken {
            return Err(AppError::Conflict(format!("There's already a group called {n}.")));
        }
    }
    if let Some(c) = g.colour.as_deref().filter(|c| !valid_colour(c)) {
        return Err(AppError::BadRequest(format!("{c} isn't a colour")));
    }
    if let Some(Some(lead)) = g.lead_id {
        let ok = sqlx::query("select 1 from workspace_members where workspace_id = $1 and user_id = $2 and status = 'active' and role <> 'viewer'")
            .bind(ws)
            .bind(lead)
            .fetch_optional(&state.db)
            .await?
            .is_some();
        if !ok {
            return Err(AppError::BadRequest("the lead must be an active member who isn't a viewer".into()));
        }
    }
    if let Some(bad) = g.repos.iter().flatten().find(|r| !super::agent::valid_repo(r.trim())) {
        return Err(AppError::BadRequest(format!("{bad} doesn't look like owner/name")));
    }
    Ok(())
}

/// POST /workspaces/{id}/groups
pub async fn create_group(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(g): Json<GroupBody>) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(&state, &headers, ws).await?;
    team_only(&m)?;
    m.require(Perm::MemberRoles)?;
    if g.name.as_deref().is_none_or(|n| n.trim().is_empty()) {
        return Err(AppError::BadRequest("Give the group a name.".into()));
    }
    check_group_body(&state, ws, &g, None).await?;
    let id = Uuid::now_v7();
    let name = g.name.as_deref().unwrap_or_default().trim().to_owned();
    let mut tx = state.db.begin().await?;
    sqlx::query("insert into groups (id, workspace_id, name, colour, description, lead_id) values ($1, $2, $3, coalesce($4, '#9aa0ad'), coalesce($5, ''), $6)")
        .bind(id)
        .bind(ws)
        .bind(&name)
        .bind(g.colour.as_deref())
        .bind(g.description.as_deref().map(str::trim))
        .bind(g.lead_id.flatten())
        .execute(&mut *tx)
        .await?;
    // The lead is in the group they lead.
    if let Some(lead) = g.lead_id.flatten() {
        sqlx::query("insert into group_members (group_id, user_id) values ($1, $2) on conflict do nothing").bind(id).bind(lead).execute(&mut *tx).await?;
    }
    for r in g.repos.iter().flatten() {
        sqlx::query("insert into group_repos (group_id, repo) values ($1, $2) on conflict do nothing").bind(id).bind(r.trim()).execute(&mut *tx).await?;
    }
    audit::write(&mut *tx, Audit::person(auth.user_id, "group.created").workspace(ws).target("group", id, Some(&name)).after(json!({ "lead": g.lead_id.flatten(), "repos": g.repos })).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id, "name": name })))
}

/// PATCH /workspaces/{id}/groups/{gid}
pub async fn update_group(State(state): State<AppState>, headers: HeaderMap, Path((ws, gid)): Path<(Uuid, Uuid)>, Json(g): Json<GroupBody>) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(&state, &headers, ws).await?;
    team_only(&m)?;
    m.require(Perm::MemberRoles)?;
    let before = group_snapshot(&state.db, ws, gid).await?;
    check_group_body(&state, ws, &g, Some(gid)).await?;
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "update groups set name = coalesce($3, name), colour = coalesce($4, colour), description = coalesce($5, description),
                lead_id = case when $6 then $7 else lead_id end, updated_at = now()
          where id = $1 and workspace_id = $2",
    )
    .bind(gid)
    .bind(ws)
    .bind(g.name.as_deref().map(str::trim))
    .bind(g.colour.as_deref())
    .bind(g.description.as_deref().map(str::trim))
    .bind(g.lead_id.is_some())
    .bind(g.lead_id.flatten())
    .execute(&mut *tx)
    .await?;
    if let Some(lead) = g.lead_id.flatten() {
        sqlx::query("insert into group_members (group_id, user_id) values ($1, $2) on conflict do nothing").bind(gid).bind(lead).execute(&mut *tx).await?;
    }
    if let Some(repos) = &g.repos {
        let repos: Vec<String> = repos.iter().map(|r| r.trim().to_owned()).collect();
        sqlx::query("delete from group_repos where group_id = $1 and not (repo = any($2))").bind(gid).bind(&repos).execute(&mut *tx).await?;
        for r in &repos {
            sqlx::query("insert into group_repos (group_id, repo) values ($1, $2) on conflict do nothing").bind(gid).bind(r).execute(&mut *tx).await?;
        }
    }
    let after = group_snapshot(&mut *tx, ws, gid).await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "group.updated").workspace(ws).target("group", gid, after["name"].as_str()).before(before).after(after.clone()).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(after))
}

async fn group_snapshot<'e, E: PgExecutor<'e>>(db: E, ws: Uuid, gid: Uuid) -> AppResult<Value> {
    let r = sqlx::query(
        "select name, colour, description, lead_id,
                coalesce((select array_agg(repo order by repo) from group_repos where group_id = g.id), '{}') as repos
           from groups g where id = $1 and workspace_id = $2",
    )
    .bind(gid)
    .bind(ws)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| AppError::NotFound("no such group".into()))?;
    Ok(json!({
        "name": r.try_get::<String, _>("name")?,
        "colour": r.try_get::<String, _>("colour")?,
        "description": r.try_get::<String, _>("description")?,
        "leadId": r.try_get::<Option<Uuid>, _>("lead_id")?,
        "repos": r.try_get::<Vec<String>, _>("repos")?,
    }))
}

/// POST /workspaces/{id}/groups/{gid}/members {ids}
pub async fn add_to_group(State(state): State<AppState>, headers: HeaderMap, Path((ws, gid)): Path<(Uuid, Uuid)>, Json(p): Json<Ids>) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(&state, &headers, ws).await?;
    team_only(&m)?;
    m.require(Perm::MemberRoles)?;
    let g = group_snapshot(&state.db, ws, gid).await?;
    let mut tx = state.db.begin().await?;
    let people = targets(&mut *tx, ws, &p.ids).await?;
    let mut added = Vec::new();
    for (id, _, _, name) in &people {
        let n = sqlx::query("insert into group_members (group_id, user_id) values ($1, $2) on conflict do nothing").bind(gid).bind(id).execute(&mut *tx).await?.rows_affected();
        if n > 0 {
            added.push(*id);
            audit::write(&mut *tx, Audit::person(auth.user_id, "group.member_added").workspace(ws).target("member", *id, Some(name)).after(json!({ "group": gid, "groupName": g["name"] })).req(&headers)).await?;
        }
    }
    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "added": added, "repos": g["repos"] })))
}

async fn remove_from_group(state: &AppState, headers: &HeaderMap, ws: Uuid, gid: Uuid, ids: &[Uuid]) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(state, headers, ws).await?;
    team_only(&m)?;
    m.require(Perm::MemberRoles)?;
    let g = group_snapshot(&state.db, ws, gid).await?;
    let mut tx = state.db.begin().await?;
    let people = targets(&mut *tx, ws, ids).await?;
    for (id, _, _, name) in &people {
        // Everyone keeps at least one group.
        let others: i64 = sqlx::query(
            "select count(*) as n from group_members gm join groups g on g.id = gm.group_id
              where g.workspace_id = $1 and gm.user_id = $2 and gm.group_id <> $3",
        )
        .bind(ws)
        .bind(id)
        .bind(gid)
        .fetch_one(&mut *tx)
        .await?
        .try_get("n")?;
        if others == 0 {
            return Err(AppError::Conflict(format!("Everyone needs at least one group, and {name} would have none.")));
        }
        let n = sqlx::query("delete from group_members where group_id = $1 and user_id = $2").bind(gid).bind(id).execute(&mut *tx).await?.rows_affected();
        if n > 0 {
            audit::write(&mut *tx, Audit::person(auth.user_id, "group.member_removed").workspace(ws).target("member", *id, Some(name)).before(json!({ "group": gid, "groupName": g["name"] })).req(headers)).await?;
        }
    }
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

/// DELETE /workspaces/{id}/groups/{gid}/members/{uid}
pub async fn leave_group(State(state): State<AppState>, headers: HeaderMap, Path((ws, gid, uid)): Path<(Uuid, Uuid, Uuid)>) -> AppResult<Json<Value>> {
    remove_from_group(&state, &headers, ws, gid, &[uid]).await
}

/// POST /workspaces/{id}/groups/{gid}/members/remove {ids} (the Undo of an add)
pub async fn remove_group_members(State(state): State<AppState>, headers: HeaderMap, Path((ws, gid)): Path<(Uuid, Uuid)>, Json(p): Json<Ids>) -> AppResult<Json<Value>> {
    remove_from_group(&state, &headers, ws, gid, &p.ids).await
}

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------

fn catalogue() -> Value {
    Value::Array(
        perm::ALL_PERMS
            .iter()
            .map(|p| json!({ "key": p.key(), "area": p.area(), "risk": p.risk() }))
            .collect(),
    )
}

/// GET /workspaces/{id}/roles: the permission catalogue, the four built-in
/// roles and the custom ones, each with its people.
pub async fn roles(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (_auth, m) = in_ws(&state, &headers, ws).await?;
    m.require_admin()?;
    let people = sqlx::query(
        "select m.user_id, m.role, ra.role_id from workspace_members m
           left join role_assignments ra on ra.workspace_id = m.workspace_id and ra.user_id = m.user_id
                 and (ra.expires_at is null or ra.expires_at > now())
          where m.workspace_id = $1 and m.status <> 'removed'",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let mut by_base: HashMap<String, Vec<Uuid>> = HashMap::new();
    let mut by_custom: HashMap<Uuid, Vec<Uuid>> = HashMap::new();
    for r in &people {
        let uid: Uuid = r.try_get("user_id")?;
        match r.try_get::<Option<Uuid>, _>("role_id")? {
            Some(rid) => by_custom.entry(rid).or_default().push(uid),
            None => by_base.entry(r.try_get("role")?).or_default().push(uid),
        }
    }
    let mut out: Vec<Value> = BaseRole::ALL
        .iter()
        .map(|b| json!({ "id": b.key(), "name": b.label(), "builtIn": true, "permissions": b.perms().keys(), "people": by_base.get(b.key()).cloned().unwrap_or_default() }))
        .collect();
    let custom = sqlx::query("select id, name, colour, description, permissions, access_ends_days, sign_in, updated_at from roles where workspace_id = $1 order by created_at")
        .bind(ws)
        .fetch_all(&state.db)
        .await?;
    for r in &custom {
        let id: Uuid = r.try_get("id")?;
        out.push(role_json(r, by_custom.get(&id).cloned().unwrap_or_default())?);
    }
    Ok(Json(json!({ "catalogue": catalogue(), "roles": out })))
}

fn role_json(r: &sqlx::postgres::PgRow, people: Vec<Uuid>) -> AppResult<Value> {
    Ok(json!({
        "id": r.try_get::<Uuid, _>("id")?,
        "name": r.try_get::<String, _>("name")?,
        "colour": r.try_get::<String, _>("colour")?,
        "description": r.try_get::<String, _>("description")?,
        "builtIn": false,
        "permissions": r.try_get::<Vec<String>, _>("permissions")?,
        "accessEndsDays": r.try_get::<Option<i32>, _>("access_ends_days")?,
        "signIn": r.try_get::<String, _>("sign_in")?,
        "updatedAt": r.try_get::<DateTime<Utc>, _>("updated_at")?,
        "people": people,
    }))
}

/// GET /workspaces/{id}/roles/{rid}
pub async fn role(State(state): State<AppState>, headers: HeaderMap, Path((ws, rid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (_auth, m) = in_ws(&state, &headers, ws).await?;
    m.require_admin()?;
    Ok(Json(load_role(&state.db, ws, rid).await?))
}

async fn load_role<'e, E: PgExecutor<'e>>(db: E, ws: Uuid, rid: Uuid) -> AppResult<Value> {
    let r = sqlx::query(
        "select id, name, colour, description, permissions, access_ends_days, sign_in, updated_at,
                coalesce((select array_agg(user_id) from role_assignments a
                           where a.role_id = r.id and (a.expires_at is null or a.expires_at > now())), '{}') as people
           from roles r where id = $1 and workspace_id = $2",
    )
    .bind(rid)
    .bind(ws)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| AppError::NotFound("no such role".into()))?;
    let people: Vec<Uuid> = r.try_get("people")?;
    role_json(&r, people)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoleBody {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    colour: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    permissions: Option<Vec<String>>,
    /// 0 (never), 30, 90 or 180.
    #[serde(default)]
    access_ends_days: Option<i32>,
    /// "sso" or "sso_or_github".
    #[serde(default)]
    sign_in: Option<String>,
    /// When set, the people who should have it (as PUT …/members).
    #[serde(default)]
    people: Option<Vec<Uuid>>,
}

async fn check_role_body(db: &sqlx::PgPool, ws: Uuid, b: &RoleBody, except: Option<Uuid>) -> AppResult<()> {
    if let Some(n) = &b.name {
        let n = n.trim();
        if n.is_empty() {
            return Err(AppError::BadRequest("Give the role a name, like Release manager.".into()));
        }
        if n.chars().count() > 40 {
            return Err(AppError::BadRequest("Role names are 40 characters at most.".into()));
        }
        let built_in = BaseRole::ALL.iter().any(|r| r.label().eq_ignore_ascii_case(n));
        let taken = built_in
            || sqlx::query("select 1 from roles where workspace_id = $1 and lower(name) = lower($2) and ($3::uuid is null or id <> $3)")
                .bind(ws)
                .bind(n)
                .bind(except)
                .fetch_optional(db)
                .await?
                .is_some();
        if taken {
            return Err(AppError::Conflict(format!("There's already a role called {n}.")));
        }
    }
    if let Some(p) = &b.permissions {
        if let Some(bad) = p.iter().find(|k| Perm::from_key(k).is_none()) {
            return Err(AppError::BadRequest(format!("{bad} isn't a permission")));
        }
        if p.iter().any(|k| k == Perm::Ownership.key()) {
            return Err(AppError::BadRequest("Transfer ownership stays with the Owner; no custom role has it".into()));
        }
        if p.is_empty() {
            return Err(AppError::BadRequest("Turn on at least one permission.".into()));
        }
    }
    if let Some(d) = b.access_ends_days {
        if ![0, 30, 90, 180].contains(&d) {
            return Err(AppError::BadRequest("access ends after 30, 90 or 180 days, or never".into()));
        }
    }
    if let Some(s) = &b.sign_in {
        if s != "sso" && s != "sso_or_github" {
            return Err(AppError::BadRequest("sign-in must be sso or sso_or_github".into()));
        }
    }
    if let Some(c) = b.colour.as_deref().filter(|c| !valid_colour(c)) {
        return Err(AppError::BadRequest(format!("{c} isn't a colour")));
    }
    Ok(())
}

/// Gives a custom role to exactly these people (others who had it go back
/// to their built-in role). Writes one audit row per change.
async fn assign_role(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, headers: &HeaderMap, by: Uuid, ws: Uuid, rid: Uuid, role_name: &str, ends_days: Option<i32>, ids: &[Uuid]) -> AppResult<usize> {
    let people = if ids.is_empty() { Vec::new() } else { targets(&mut **tx, ws, ids).await? };
    if people.iter().any(|p| p.1 == BaseRole::Owner) {
        return Err(AppError::BadRequest("the owner keeps the Owner role".into()));
    }
    let gone = sqlx::query("delete from role_assignments where role_id = $1 and not (user_id = any($2)) returning user_id")
        .bind(rid)
        .bind(ids)
        .fetch_all(&mut **tx)
        .await?;
    for r in &gone {
        let uid: Uuid = r.try_get("user_id")?;
        audit::write(&mut **tx, Audit::person(by, "role.unassigned").workspace(ws).target("member", uid, None).before(json!({ "role": rid, "roleName": role_name })).req(headers)).await?;
    }
    let mut changed = gone.len();
    for (uid, base, _, name) in &people {
        let prev = sqlx::query("select role_id from role_assignments where workspace_id = $1 and user_id = $2").bind(ws).bind(uid).fetch_optional(&mut **tx).await?;
        let prev: Option<Uuid> = prev.map(|r| r.try_get("role_id")).transpose()?;
        if prev == Some(rid) {
            continue;
        }
        sqlx::query(
            "insert into role_assignments (workspace_id, user_id, role_id, granted_by, expires_at)
             values ($1, $2, $3, $4, case when $5::int > 0 then now() + make_interval(days => $5) end)
             on conflict (workspace_id, user_id) do update set role_id = excluded.role_id, granted_by = excluded.granted_by,
                 granted_at = now(), expires_at = excluded.expires_at",
        )
        .bind(ws)
        .bind(uid)
        .bind(rid)
        .bind(by)
        .bind(ends_days.unwrap_or(0))
        .execute(&mut **tx)
        .await?;
        audit::write(
            &mut **tx,
            Audit::person(by, "role.assigned").workspace(ws).target("member", *uid, Some(name)).before(json!({ "role": prev.map(|p| p.to_string()).unwrap_or_else(|| base.key().to_owned()) })).after(json!({ "role": rid, "roleName": role_name })).req(headers),
        )
        .await?;
        changed += 1;
    }
    Ok(changed)
}

/// POST /workspaces/{id}/roles
pub async fn create_role(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<RoleBody>) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(&state, &headers, ws).await?;
    team_only(&m)?;
    m.require(Perm::MemberRoles)?;
    if b.name.is_none() || b.permissions.is_none() {
        return Err(AppError::BadRequest("a role needs a name and its permissions".into()));
    }
    check_role_body(&state.db, ws, &b, None).await?;
    let perms = b.permissions.clone().unwrap_or_default();
    // Nobody hands out more than they have.
    if !m.is_admin() && Perms::from_keys(&perms).keys().iter().any(|k| !m.perms.keys().contains(k)) {
        return Err(AppError::Forbidden("a role can't allow more than you can do".into()));
    }
    let id = Uuid::now_v7();
    let name = b.name.as_deref().unwrap_or_default().trim().to_owned();
    let ends = b.access_ends_days.filter(|d| *d > 0);
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "insert into roles (id, workspace_id, name, colour, description, permissions, access_ends_days, sign_in, created_by)
         values ($1, $2, $3, coalesce($4, '#ff5c8a'), coalesce($5, ''), $6, $7, coalesce($8, 'sso'), $9)",
    )
    .bind(id)
    .bind(ws)
    .bind(&name)
    .bind(b.colour.as_deref())
    .bind(b.description.as_deref().map(str::trim))
    .bind(&perms)
    .bind(ends)
    .bind(b.sign_in.as_deref())
    .bind(auth.user_id)
    .execute(&mut *tx)
    .await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "role.created").workspace(ws).target("role", id, Some(&name)).after(json!({ "permissions": perms, "accessEndsDays": ends, "signIn": b.sign_in })).req(&headers)).await?;
    let given = match &b.people {
        Some(ids) => assign_role(&mut tx, &headers, auth.user_id, ws, id, &name, ends, ids).await?,
        None => 0,
    };
    tx.commit().await?;
    perm::changed();
    let mut out = load_role(&state.db, ws, id).await?;
    out["given"] = json!(given);
    Ok(Json(out))
}

/// PATCH /workspaces/{id}/roles/{rid}
pub async fn update_role(State(state): State<AppState>, headers: HeaderMap, Path((ws, rid)): Path<(Uuid, Uuid)>, Json(b): Json<RoleBody>) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(&state, &headers, ws).await?;
    team_only(&m)?;
    m.require(Perm::MemberRoles)?;
    let before = load_role(&state.db, ws, rid).await?;
    check_role_body(&state.db, ws, &b, Some(rid)).await?;
    if let Some(p) = &b.permissions {
        if !m.is_admin() && Perms::from_keys(p).keys().iter().any(|k| !m.perms.keys().contains(k)) {
            return Err(AppError::Forbidden("a role can't allow more than you can do".into()));
        }
    }
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "update roles set name = coalesce($3, name), colour = coalesce($4, colour), description = coalesce($5, description),
                permissions = coalesce($6, permissions),
                access_ends_days = case when $7::int is null then access_ends_days else nullif($7, 0) end,
                sign_in = coalesce($8, sign_in), updated_at = now()
          where id = $1 and workspace_id = $2",
    )
    .bind(rid)
    .bind(ws)
    .bind(b.name.as_deref().map(str::trim))
    .bind(b.colour.as_deref())
    .bind(b.description.as_deref().map(str::trim))
    .bind(b.permissions.as_deref())
    .bind(b.access_ends_days)
    .bind(b.sign_in.as_deref())
    .execute(&mut *tx)
    .await?;
    let after = load_role(&mut *tx, ws, rid).await?;
    let pick = |v: &Value| json!({ "name": v["name"], "permissions": v["permissions"], "accessEndsDays": v["accessEndsDays"], "signIn": v["signIn"] });
    audit::write(&mut *tx, Audit::person(auth.user_id, "role.updated").workspace(ws).target("role", rid, after["name"].as_str()).before(pick(&before)).after(pick(&after)).req(&headers)).await?;
    let given = match &b.people {
        Some(ids) => {
            let ends = after["accessEndsDays"].as_i64().map(|d| d as i32);
            assign_role(&mut tx, &headers, auth.user_id, ws, rid, after["name"].as_str().unwrap_or(""), ends, ids).await?
        }
        None => 0,
    };
    tx.commit().await?;
    perm::changed();
    let mut out = load_role(&state.db, ws, rid).await?;
    out["given"] = json!(given);
    Ok(Json(out))
}

/// PUT /workspaces/{id}/roles/{rid}/members {ids}
pub async fn set_role_members(State(state): State<AppState>, headers: HeaderMap, Path((ws, rid)): Path<(Uuid, Uuid)>, Json(p): Json<Ids>) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(&state, &headers, ws).await?;
    team_only(&m)?;
    m.require(Perm::MemberRoles)?;
    let role = load_role(&state.db, ws, rid).await?;
    let ends = role["accessEndsDays"].as_i64().map(|d| d as i32);
    let mut tx = state.db.begin().await?;
    let n = assign_role(&mut tx, &headers, auth.user_id, ws, rid, role["name"].as_str().unwrap_or(""), ends, &p.ids).await?;
    tx.commit().await?;
    perm::changed();
    Ok(Json(json!({ "ok": true, "changed": n })))
}

// ---------------------------------------------------------------------------
// Ownership
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct TransferBody {
    to: Uuid,
}

/// POST /workspaces/{id}/ownership/transfer {to}: the owner asks to hand the
/// workspace to an admin; an email to the owner confirms it.
pub async fn transfer(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<TransferBody>) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(&state, &headers, ws).await?;
    team_only(&m)?;
    m.require(Perm::Ownership)?;
    let to = targets(&state.db, ws, &[b.to]).await?.remove(0);
    if to.1 != BaseRole::Admin || to.2 != "active" {
        return Err(AppError::BadRequest("ownership goes to an active admin; make them an admin first".into()));
    }
    let token = random_token()?;
    sqlx::query("delete from ownership_transfers where workspace_id = $1 and confirmed_at is null").bind(ws).execute(&state.db).await?;
    sqlx::query("insert into ownership_transfers (id, workspace_id, from_user, to_user, token_hash, expires_at) values ($1, $2, $3, $4, $5, now() + interval '1 day')")
        .bind(Uuid::now_v7())
        .bind(ws)
        .bind(auth.user_id)
        .bind(b.to)
        .bind(hash_token(&token))
        .execute(&state.db)
        .await?;
    let owner = sqlx::query("select u.email, w.name from users u, workspaces w where u.id = $1 and w.id = $2").bind(auth.user_id).bind(ws).fetch_one(&state.db).await?;
    let ws_name: String = owner.try_get("name")?;
    let link = format!("{}/admin/members?transfer={}", state.config.web_origin.trim_end_matches('/'), token);
    let mail = email::simple(
        "ownership_transfer",
        &owner.try_get::<String, _>("email")?,
        format!("Confirm: hand {ws_name} to {}", to.3),
        &[
            format!("You asked to make {} the owner of {ws_name}. You'll stay on as an admin.", to.3),
            "Billing and deleting the workspace move to them. This link works for one day.".into(),
        ],
        ("Confirm the handover", &link),
        Some(ws),
    );
    state.mailer.send(&state.db, mail).await.map_err(|e| AppError::Internal(format!("could not send the email: {e}")))?;
    audit::write(&state.db, Audit::person(auth.user_id, "workspace.ownership_requested").workspace(ws).target("member", b.to, Some(&to.3)).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "emailed": true })))
}

#[derive(Deserialize)]
pub struct ConfirmBody {
    token: String,
}

/// POST /ownership/confirm {token}: the owner's click in the email.
pub async fn confirm_transfer(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<ConfirmBody>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let mut tx = state.db.begin().await?;
    let t = sqlx::query(
        "select id, workspace_id, from_user, to_user, expires_at, confirmed_at from ownership_transfers where token_hash = $1 for update",
    )
    .bind(hash_token(b.token.trim()))
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::NotFound("that link doesn't work".into()))?;
    let ws: Uuid = t.try_get("workspace_id")?;
    let from: Uuid = t.try_get("from_user")?;
    let to: Uuid = t.try_get("to_user")?;
    if from != auth.user_id {
        return Err(AppError::Forbidden("only the owner who asked can confirm".into()));
    }
    if t.try_get::<Option<DateTime<Utc>>, _>("confirmed_at")?.is_some() || t.try_get::<DateTime<Utc>, _>("expires_at")? < Utc::now() {
        return Err(AppError::Detail(axum::http::StatusCode::GONE, "gone", "That link has expired. Ask again from the members page.".into(), json!({})));
    }
    let m = perm::member(&mut *tx, ws, auth.user_id).await?;
    m.require(Perm::Ownership)?;
    let target = targets(&mut *tx, ws, &[to]).await?.remove(0);
    if target.1 != BaseRole::Admin || target.2 != "active" {
        return Err(AppError::Conflict(format!("{} isn't an active admin any more", target.3)));
    }
    sqlx::query("update workspace_members set role = 'admin' where workspace_id = $1 and user_id = $2").bind(ws).bind(from).execute(&mut *tx).await?;
    sqlx::query("update workspace_members set role = 'owner' where workspace_id = $1 and user_id = $2").bind(ws).bind(to).execute(&mut *tx).await?;
    sqlx::query("delete from role_assignments where workspace_id = $1 and user_id = $2").bind(ws).bind(to).execute(&mut *tx).await?;
    sqlx::query("update ownership_transfers set confirmed_at = now() where id = $1").bind(t.try_get::<Uuid, _>("id")?).execute(&mut *tx).await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "workspace.ownership_transferred").workspace(ws).target("member", to, Some(&target.3)).before(json!({ "owner": from })).after(json!({ "owner": to })).req(&headers)).await?;
    tx.commit().await?;
    perm::changed();
    Ok(Json(json!({ "ok": true, "owner": to, "ownerName": target.3, "workspaceId": ws })))
}

// ---------------------------------------------------------------------------
// The overview's numbers and recent events
// ---------------------------------------------------------------------------

/// GET /workspaces/{id}/overview: what the admin overview's tiles can say
/// from these tables: seats, invites, hours this month, tasks running and
/// ready, and the latest audit events.
pub async fn overview(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (_auth, m) = in_ws(&state, &headers, ws).await?;
    m.require_admin()?;
    let s = summary(&state, &m).await?;
    let hours: f64 = hours_by_member(&state.db, ws).await?.values().sum();
    let runs = sqlx::query("select count(*) filter (where status in ('queued', 'running', 'paused')) as running from runs where workspace_id = $1 and created_at > now() - interval '2 days'")
        .bind(ws)
        .fetch_one(&state.db)
        .await?;
    let invites = super::invites::rows(&state, ws, true).await?;
    let mut out = json!({
        "workspace": s,
        "hoursUsed": hours.round(),
        "running": runs.try_get::<i64, _>("running")?,
        "pendingInvites": invites,
        "events": recent_events(&state.db, ws, None, 6).await?,
    });
    // The live board, what needs an admin and the cards' lines.
    if let (Some(o), Value::Object(more)) = (out.as_object_mut(), super::overview::live_parts(&state, ws).await?) {
        o.extend(more);
    }
    Ok(Json(out))
}

#[derive(Deserialize, Default)]
pub struct AuditQuery {
    #[serde(default)]
    actor: Option<Uuid>,
    #[serde(default)]
    limit: Option<i64>,
}

/// GET /workspaces/{id}/audit?actor=&limit= (the latest events; the full
/// audit page with filters and paging comes later)
pub async fn audit_recent(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(q): Query<AuditQuery>) -> AppResult<Json<Value>> {
    let (_auth, m) = in_ws(&state, &headers, ws).await?;
    m.require(Perm::AuditRead)?;
    let limit = q.limit.unwrap_or(20).clamp(1, 100);
    Ok(Json(json!({ "events": recent_events(&state.db, ws, q.actor, limit).await? })))
}

async fn recent_events(db: &sqlx::PgPool, ws: Uuid, actor: Option<Uuid>, limit: i64) -> AppResult<Vec<Value>> {
    let rows = sqlx::query(
        "select a.id, a.action, a.actor_kind, a.user_id, coalesce(a.actor_label, u.display_name, u.email) as actor_name,
                a.subject_type, a.subject_id, a.target_label, a.before, a.after, a.created_at
           from audit_logs a left join users u on u.id = a.user_id
          where a.workspace_id = $1 and ($2::uuid is null or a.user_id = $2) and a.action <> 'workspace.switched'
          order by a.created_at desc limit $3",
    )
    .bind(ws)
    .bind(actor)
    .bind(limit)
    .fetch_all(db)
    .await?;
    rows.iter()
        .map(|r| {
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?,
                "kind": r.try_get::<String, _>("action")?,
                "actorKind": r.try_get::<String, _>("actor_kind")?,
                "actorId": r.try_get::<Option<Uuid>, _>("user_id")?,
                "actorName": r.try_get::<Option<String>, _>("actor_name")?,
                "targetType": r.try_get::<Option<String>, _>("subject_type")?,
                "targetId": r.try_get::<Option<Uuid>, _>("subject_id")?,
                "targetLabel": r.try_get::<Option<String>, _>("target_label")?,
                "before": r.try_get::<Option<Value>, _>("before")?,
                "after": r.try_get::<Option<Value>, _>("after")?,
                "createdAt": r.try_get::<DateTime<Utc>, _>("created_at")?,
            }))
        })
        .collect()
}

// ---------------------------------------------------------------------------
// The enterprise account
// ---------------------------------------------------------------------------

/// GET /enterprise: the company account above the current workspace and
/// its workspaces, with what each one's tables can say.
pub async fn enterprise(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require_admin()?;
    let e = sqlx::query("select e.id, e.name from workspaces w join enterprises e on e.id = w.enterprise_id where w.id = $1")
        .bind(m.workspace_id)
        .fetch_optional(&state.db)
        .await?;
    let (eid, ename) = match &e {
        Some(r) => (Some(r.try_get::<Uuid, _>("id")?), Some(r.try_get::<String, _>("name")?)),
        None => (None, None),
    };
    // A company account is for its own admins; one workspace alone is for its admins.
    if let Some(id) = eid {
        if !super::enterprise::is_admin(&state.db, id, auth.user_id).await? {
            return Err(AppError::Forbidden("Only the company account's admins can open it.".into()));
        }
    }
    let rows = sqlx::query(
        "select w.id, w.name, w.slug, w.location, w.plan,
                (select count(*) from workspace_members x where x.workspace_id = w.id and x.status <> 'removed') as members,
                (select count(*) from groups g where g.workspace_id = w.id) as groups,
                (select count(*) from (select repo from workspace_repos where workspace_id = w.id
                                        union select gr.repo from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = w.id) r) as repos,
                (select coalesce(u.display_name, u.email) from workspace_members o join users u on u.id = o.user_id where o.workspace_id = w.id and o.role = 'owner') as owner_name,
                (select (sum(extract(epoch from coalesce(r.completed_at, now()) - r.started_at - make_interval(secs => r.paused_ms / 1000.0)) * r.hours_factor) / 3600.0)::float8 from runs r
                  where r.workspace_id = w.id and r.created_at >= date_trunc('month', now()) and r.started_at is not null) as hours,
                (select mm.role from workspace_members mm where mm.workspace_id = w.id and mm.user_id = $3 and mm.status = 'active') as my_role
           from workspaces w
          where ($1::uuid is not null and w.enterprise_id = $1) or w.id = $2
          order by w.created_at",
    )
    .bind(eid)
    .bind(m.workspace_id)
    .bind(auth.user_id)
    .fetch_all(&state.db)
    .await?;
    let list = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.try_get("id")?;
            let my_role: Option<String> = r.try_get("my_role")?;
            Ok(json!({
                "id": id,
                "name": r.try_get::<String, _>("name")?,
                "slug": r.try_get::<Option<String>, _>("slug")?,
                "location": r.try_get::<Option<String>, _>("location")?,
                "plan": r.try_get::<String, _>("plan")?,
                "members": r.try_get::<i64, _>("members")?,
                "groups": r.try_get::<i64, _>("groups")?,
                "repos": r.try_get::<i64, _>("repos")?,
                "ownerName": r.try_get::<Option<String>, _>("owner_name")?,
                "hours": r.try_get::<Option<f64>, _>("hours")?.unwrap_or(0.0).round(),
                "current": id == m.workspace_id,
                "myRole": my_role,
                "canOpen": matches!(my_role.as_deref(), Some("owner" | "admin")),
            }))
        })
        .collect::<AppResult<Vec<_>>>()?;
    Ok(Json(json!({ "enterprise": eid.map(|id| json!({ "id": id, "name": ename })), "workspaces": list })))
}

#[derive(Deserialize)]
pub struct NewEnterprise {
    name: String,
}

/// GET /workspaces/{id}/github: how agents use GitHub here.
pub async fn github_settings(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    perm::member(&state.db, ws, auth.user_id).await?;
    let r = sqlx::query("select branch_prefix, draft_prs, keep_agents_on_prs, delete_merged_branches from workspaces where id = $1").bind(ws).fetch_one(&state.db).await?;
    Ok(Json(json!({
        "branchPrefix": r.try_get::<String, _>("branch_prefix")?,
        "draftPrs": r.try_get::<bool, _>("draft_prs")?,
        "keepAgentsOnPrs": r.try_get::<bool, _>("keep_agents_on_prs")?,
        "deleteMergedBranches": r.try_get::<bool, _>("delete_merged_branches")?,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubSettings {
    branch_prefix: Option<String>,
    draft_prs: Option<bool>,
    keep_agents_on_prs: Option<bool>,
    delete_merged_branches: Option<bool>,
}

/// A branch prefix: up to 20 letters, digits, `-`, `_`, `.` or `/`, ending
/// in `/` or `-`, that makes a valid branch name.
pub fn prefix_problem(p: &str) -> Option<&'static str> {
    if p.is_empty() || p.len() > 20 {
        return Some("Use 1 to 20 characters.");
    }
    if !p.chars().all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c)) {
        return Some("Use letters, numbers, dashes, dots and slashes.");
    }
    if !(p.ends_with('/') || p.ends_with('-')) {
        return Some("End it with / or -.");
    }
    if !crate::agent::publish::valid_branch(&format!("{p}a1b2c3d4")) {
        return Some("That doesn't make a valid branch name.");
    }
    None
}

/// PATCH /workspaces/{id}/github: admins change how agents use GitHub.
pub async fn set_github_settings(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<GithubSettings>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require_admin()?;
    let prefix = b.branch_prefix.as_deref().map(str::trim);
    if let Some(p) = prefix {
        if let Some(why) = prefix_problem(p) {
            return Err(AppError::BadRequest(why.into()));
        }
    }
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "update workspaces set branch_prefix = coalesce($2, branch_prefix), draft_prs = coalesce($3, draft_prs),
                keep_agents_on_prs = coalesce($4, keep_agents_on_prs), delete_merged_branches = coalesce($5, delete_merged_branches), updated_at = now()
          where id = $1",
    )
    .bind(ws)
    .bind(prefix)
    .bind(b.draft_prs)
    .bind(b.keep_agents_on_prs)
    .bind(b.delete_merged_branches)
    .execute(&mut *tx)
    .await?;
    audit::write(
        &mut *tx,
        Audit::person(auth.user_id, "workspace.github_settings")
            .workspace(ws)
            .target_named("workspace", "GitHub")
            .after(json!({ "branchPrefix": prefix, "draftPrs": b.draft_prs, "keepAgentsOnPrs": b.keep_agents_on_prs, "deleteMergedBranches": b.delete_merged_branches }))
            .req(&headers),
    )
    .await?;
    tx.commit().await?;
    github_settings(State(state), headers, Path(ws)).await
}

/// POST /enterprise {name}: the owner of the current workspace starts a
/// company account around it.
pub async fn create_enterprise(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<NewEnterprise>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    team_only(&m)?;
    m.require(Perm::Ownership)?;
    let name = b.name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err(AppError::BadRequest("Give the company account a name.".into()));
    }
    let mut tx = state.db.begin().await?;
    let has = sqlx::query("select enterprise_id from workspaces where id = $1 for update").bind(m.workspace_id).fetch_one(&mut *tx).await?;
    if has.try_get::<Option<Uuid>, _>("enterprise_id")?.is_some() {
        return Err(AppError::Conflict("this workspace already belongs to a company account".into()));
    }
    let id = Uuid::now_v7();
    sqlx::query("insert into enterprises (id, name, created_by) values ($1, $2, $3)").bind(id).bind(name).bind(auth.user_id).execute(&mut *tx).await?;
    sqlx::query("update workspaces set enterprise_id = $2 where id = $1").bind(m.workspace_id).bind(id).execute(&mut *tx).await?;
    sqlx::query("insert into enterprise_admins (enterprise_id, user_id, added_by) values ($1, $2, $2)").bind(id).bind(auth.user_id).execute(&mut *tx).await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "enterprise.created").workspace(m.workspace_id).target("enterprise", id, Some(name)).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": id, "name": name })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_addresses() {
        assert_eq!(slug_problem("ab"), Some("Use at least 3 characters."));
        assert_eq!(slug_problem("admin"), Some("That address is reserved."));
        assert!(slug_problem("Kirana").is_some());
        assert!(slug_problem("-kirana").is_some());
        assert_eq!(slug_problem("kirana-labs"), None);
    }

    #[test]
    fn checks_emails_and_csv() {
        assert!(valid_email("neha.k@kirana.example"));
        assert!(!valid_email("neha.k@kirana"));
        assert!(!valid_email("not an email"));
        assert_eq!(csv_field("a,b"), "\"a,b\"");
        assert_eq!(csv_field("=cmd()"), "'=cmd()");
        assert_eq!(csv_field("say \"hi\""), "\"say \"\"hi\"\"\"");
    }

    #[test]
    fn tokens_are_random_and_hashed() {
        let a = random_token().unwrap();
        assert_ne!(a, random_token().unwrap());
        assert_eq!(hash_token(&a), hash_token(&a));
        assert_ne!(hash_token(&a), a);
    }
}

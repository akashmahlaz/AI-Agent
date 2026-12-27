//! Invites to a team workspace: made by admins (many addresses at once,
//! with a role and groups), sent by email, resent, fixed, revoked and
//! restored; opened at /invite/$token, where the invited address accepts.
//! A link lasts seven days. Only a hash finds an invite; a sealed copy of
//! the link lets an admin copy it again.

use std::collections::HashSet;

use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, BaseRole, Kind, Perm},
    workspaces::{hash_token, random_token},
};
use crate::{
    email,
    http::error::{AppError, AppResult},
    state::AppState,
    tools::crypto,
};

const LIFETIME_DAYS: i32 = 7;

fn link(state: &AppState, token: &str) -> String {
    format!("{}/invite/{}", state.config.web_origin.trim_end_matches('/'), token)
}

fn valid_email(e: &str) -> bool {
    let Some((local, domain)) = e.split_once('@') else { return false };
    !local.is_empty() && domain.contains('.') && !domain.starts_with('.') && !domain.ends_with('.') && !e.contains(char::is_whitespace) && e.len() <= 254
}

/// Writes one invite and gives back its id.
pub async fn insert(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, ws: Uuid, email: &str, role: &str, groups: &[Uuid], by: Uuid, held: bool) -> AppResult<Uuid> {
    let token = random_token()?;
    let sealed = crypto::encrypt_token(&token).map_err(|e| AppError::Internal(e.to_string()))?;
    let id = Uuid::now_v7();
    sqlx::query(
        "insert into workspace_invites (id, workspace_id, email, role, group_ids, invited_by, token_hash, token_sealed, held, sent_at, expires_at)
         values ($1, $2, lower($3), $4, $5, $6, $7, $8, $9, case when $9 then null else now() end, now() + make_interval(days => $10))",
    )
    .bind(id)
    .bind(ws)
    .bind(email)
    .bind(role)
    .bind(groups)
    .bind(by)
    .bind(hash_token(&token))
    .bind(sealed)
    .bind(held)
    .bind(LIFETIME_DAYS)
    .execute(&mut **tx)
    .await?;
    Ok(id)
}

/// Emails an invite's link to its address (the design's invite email).
pub async fn send_email(state: &AppState, id: Uuid) -> AppResult<()> {
    let r = sqlx::query(
        "select i.email, i.token_sealed, i.role, i.expires_at, w.id as ws, w.name as ws_name,
                coalesce(u.display_name, u.email) as inviter, u.email as inviter_email,
                coalesce((select array_agg(g.name order by g.name) from groups g where g.id = any(i.group_ids)), '{}') as groups,
                coalesce((select array_agg(distinct gr.repo order by gr.repo) from group_repos gr where gr.group_id = any(i.group_ids)), '{}') as repos,
                coalesce((select array_agg(coalesce(nullif(pu.display_name, ''), pu.email) order by m.joined_at) from (
                    select m.user_id, m.joined_at from workspace_members m where m.workspace_id = w.id and m.status = 'active' order by m.joined_at limit 5
                 ) m join users pu on pu.id = m.user_id), '{}') as people,
                (select count(*) from workspace_members m where m.workspace_id = w.id and m.status = 'active') as people_count
           from workspace_invites i join workspaces w on w.id = i.workspace_id
           left join users u on u.id = i.invited_by
          where i.id = $1",
    )
    .bind(id)
    .fetch_one(&state.db)
    .await?;
    let token = crypto::decrypt_token(&r.try_get::<String, _>("token_sealed")?).map_err(|e| AppError::Internal(e.to_string()))?;
    let ws_name: String = r.try_get("ws_name")?;
    let inviter: Option<String> = r.try_get("inviter")?;
    let inviter = inviter.unwrap_or_else(|| "Someone".into());
    let expires: DateTime<Utc> = r.try_get("expires_at")?;
    let to: String = r.try_get("email")?;
    let role: String = r.try_get("role")?;
    let groups: Vec<String> = r.try_get("groups")?;
    let repos: Vec<String> = r.try_get::<Vec<String>, _>("repos")?.into_iter().map(|x| x.rsplit('/').next().unwrap_or(&x).to_owned()).collect();
    // Initials and a colour from each name, as the design's avatar stack.
    const COLOURS: [&str; 5] = ["#d9668f", "#6b7fe0", "#4f9e6e", "#c79a3c", "#8a6fd1"];
    let people: Vec<(String, String)> = r
        .try_get::<Vec<String>, _>("people")?
        .iter()
        .enumerate()
        .map(|(i, n)| (n.split(|c: char| c.is_whitespace() || c == '@' || c == '.').filter(|w| !w.is_empty()).take(2).filter_map(|w| w.chars().next()).flat_map(char::to_uppercase).collect(), COLOURS[i % 5].to_owned()))
        .collect();
    let role_label = super::perm::BaseRole::parse(&role).map(|b| b.label().to_owned()).unwrap_or(role);
    let link = link(state, &token);
    let mail = email::templates::invite(&email::templates::Invite {
        to: &to,
        inviter: &inviter,
        inviter_email: r.try_get::<Option<String>, _>("inviter_email")?.as_deref(),
        workspace: &ws_name,
        role: &role_label,
        groups: &groups,
        repos: &repos,
        people: &people,
        people_count: r.try_get("people_count")?,
        expires: &expires.format("%-d %B").to_string(),
        link: &link,
        workspace_id: r.try_get("ws")?,
    });
    state.mailer.send(&state.db, mail).await.map_err(|e| AppError::Internal(format!("could not send the invite: {e}")))
}

/// Invites as the members page lists them (pending, bounced and expired).
pub async fn rows(state: &AppState, ws: Uuid, pending_only: bool) -> AppResult<Vec<Value>> {
    let rows = sqlx::query(
        "select i.id, i.email, i.role, i.group_ids, i.invited_by, coalesce(u.display_name, u.email) as by_name, i.status,
                i.sent_at, i.created_at, i.expires_at, i.expires_at < now() as expired,
                w.email_domain
           from workspace_invites i join workspaces w on w.id = i.workspace_id
           left join users u on u.id = i.invited_by
          where i.workspace_id = $1 and i.status in ('pending', 'bounced') and not i.held
            and (not $2 or (i.status = 'pending' and i.expires_at > now()))
          order by coalesce(i.sent_at, i.created_at) desc",
    )
    .bind(ws)
    .bind(pending_only)
    .fetch_all(&state.db)
    .await?;
    rows.iter()
        .map(|r| {
            let email: String = r.try_get("email")?;
            let domain: Option<String> = r.try_get("email_domain")?;
            let status: String = r.try_get("status")?;
            let expired: bool = r.try_get("expired")?;
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?,
                "email": email,
                "role": r.try_get::<String, _>("role")?,
                "groups": r.try_get::<Vec<Uuid>, _>("group_ids")?,
                "invitedBy": { "id": r.try_get::<Option<Uuid>, _>("invited_by")?, "name": r.try_get::<Option<String>, _>("by_name")? },
                "status": if status == "pending" && expired { "expired".to_owned() } else { status },
                "sentAt": r.try_get::<Option<DateTime<Utc>>, _>("sent_at")?.unwrap_or(r.try_get("created_at")?),
                "expiresAt": r.try_get::<DateTime<Utc>, _>("expires_at")?,
                "external": domain.is_some_and(|d| !email.ends_with(&format!("@{d}"))),
            }))
        })
        .collect()
}

async fn admin(state: &AppState, headers: &HeaderMap, ws: Uuid, p: Perm) -> AppResult<(perm::Authed, perm::Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    if m.kind != Kind::Team {
        return Err(AppError::BadRequest("a personal workspace has only you in it".into()));
    }
    m.require(p)?;
    Ok((auth, m))
}

/// GET /workspaces/{id}/invites
pub async fn list(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    perm::member(&state.db, ws, auth.user_id).await?.require_admin()?;
    Ok(Json(json!({ "invites": rows(&state, ws, false).await? })))
}

#[derive(Deserialize)]
pub struct CreateInvites {
    emails: Vec<String>,
    #[serde(default)]
    role: Option<String>,
    #[serde(default)]
    groups: Vec<Uuid>,
}

/// POST /workspaces/{id}/invites {emails, role, groups}: new addresses get
/// an invite, open ones a fresh link, and the rest come back with why.
pub async fn create(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<CreateInvites>) -> AppResult<Json<Value>> {
    let (auth, m) = admin(&state, &headers, ws, Perm::MemberInvite).await?;
    let role = match b.role.as_deref().map(BaseRole::parse) {
        None => BaseRole::Member,
        Some(Some(BaseRole::Owner)) | Some(None) => return Err(AppError::BadRequest("invite as admin, member or viewer".into())),
        Some(Some(r)) => r,
    };
    if role == BaseRole::Admin && !m.is_admin() {
        return Err(AppError::Forbidden("only owners and admins invite admins".into()));
    }
    if b.groups.is_empty() {
        return Err(AppError::BadRequest("Pick at least one group.".into()));
    }
    let groups: Vec<Uuid> = b.groups.iter().copied().collect::<HashSet<_>>().into_iter().collect();
    let found: i64 = sqlx::query("select count(*) as n from groups where workspace_id = $1 and id = any($2)").bind(ws).bind(&groups).fetch_one(&state.db).await?.try_get("n")?;
    if found as usize != groups.len() {
        return Err(AppError::BadRequest("one of those groups isn't in this workspace".into()));
    }
    if b.emails.len() > 500 {
        return Err(AppError::BadRequest("invite up to 500 people at a time".into()));
    }

    let mut skipped = Vec::new();
    let mut seen = HashSet::new();
    let mut wanted = Vec::new();
    for raw in &b.emails {
        let e = raw.trim().trim_matches(|c| matches!(c, '<' | '>' | '"' | '\'' | '(' | ')')).to_lowercase();
        if e.is_empty() {
            continue;
        }
        if !valid_email(&e) {
            skipped.push(json!({ "email": e, "reason": "not an email" }));
        } else if !seen.insert(e.clone()) {
            skipped.push(json!({ "email": e, "reason": "listed twice" }));
        } else {
            wanted.push(e);
        }
    }
    let members: HashSet<String> = sqlx::query(
        "select lower(u.email) as email from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and m.status <> 'removed' and lower(u.email) = any($2)",
    )
    .bind(ws)
    .bind(&wanted)
    .fetch_all(&state.db)
    .await?
    .iter()
    .map(|r| r.try_get("email"))
    .collect::<Result<_, _>>()?;
    let open: Vec<(Uuid, String)> = sqlx::query("select id, email from workspace_invites where workspace_id = $1 and status in ('pending', 'bounced') and email = any($2)")
        .bind(ws)
        .bind(&wanted)
        .fetch_all(&state.db)
        .await?
        .iter()
        .map(|r| Ok((r.try_get("id")?, r.try_get("email")?)))
        .collect::<AppResult<_>>()?;

    // The plan's member limit (a Team trial is for up to 10), invites included.
    let new_people = wanted.iter().filter(|e| !members.contains(*e) && !open.iter().any(|(_, x)| x == *e)).count() as i64;
    if new_people > 0 {
        if let Some(why) = super::plans::member_room(&state.db, ws, new_people).await? {
            return Err(AppError::Forbidden(why));
        }
    }
    let mut sent = Vec::new();
    let mut refreshed = Vec::new();
    let mut tx = state.db.begin().await?;
    for e in &wanted {
        if members.contains(e) {
            skipped.push(json!({ "email": e, "reason": "already a member" }));
        } else if let Some((id, _)) = open.iter().find(|(_, x)| x == e) {
            sqlx::query(
                "update workspace_invites set status = 'pending', held = false, role = $2, group_ids = $3, invited_by = $4,
                        sent_at = now(), expires_at = now() + make_interval(days => $5)
                  where id = $1",
            )
            .bind(id)
            .bind(role.key())
            .bind(&groups)
            .bind(auth.user_id)
            .bind(LIFETIME_DAYS)
            .execute(&mut *tx)
            .await?;
            audit::write(&mut *tx, Audit::person(auth.user_id, "invite.resent").workspace(ws).target("invite", *id, Some(e)).after(json!({ "role": role.key(), "groups": groups })).req(&headers)).await?;
            refreshed.push(*id);
        } else {
            let id = insert(&mut tx, ws, e, role.key(), &groups, auth.user_id, false).await?;
            audit::write(&mut *tx, Audit::person(auth.user_id, "invite.created").workspace(ws).target("invite", id, Some(e)).after(json!({ "role": role.key(), "groups": groups })).req(&headers)).await?;
            sent.push(id);
        }
    }
    tx.commit().await?;
    for id in sent.iter().chain(refreshed.iter()) {
        send_email(&state, *id).await?;
    }
    Ok(Json(json!({ "sent": sent.len(), "refreshed": refreshed.len(), "skipped": skipped, "invites": rows(&state, ws, false).await? })))
}

async fn one(state: &AppState, ws: Uuid, id: Uuid) -> AppResult<(String, String)> {
    let r = sqlx::query("select email, status from workspace_invites where id = $1 and workspace_id = $2 and not held")
        .bind(id)
        .bind(ws)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such invite".into()))?;
    Ok((r.try_get("email")?, r.try_get("status")?))
}

/// POST /workspaces/{id}/invites/{iid}/resend: seven more days, sent again.
pub async fn resend(State(state): State<AppState>, headers: HeaderMap, Path((ws, id)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _m) = admin(&state, &headers, ws, Perm::MemberInvite).await?;
    let (e, status) = one(&state, ws, id).await?;
    if status != "pending" && status != "bounced" {
        return Err(AppError::Conflict("that invite is closed".into()));
    }
    sqlx::query("update workspace_invites set status = 'pending', sent_at = now(), expires_at = now() + make_interval(days => $2) where id = $1")
        .bind(id)
        .bind(LIFETIME_DAYS)
        .execute(&state.db)
        .await?;
    send_email(&state, id).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "invite.resent").workspace(ws).target("invite", id, Some(&e)).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// POST /workspaces/{id}/invites/resend: every pending invite again.
pub async fn resend_all(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, _m) = admin(&state, &headers, ws, Perm::MemberInvite).await?;
    let ids: Vec<Uuid> = sqlx::query(
        "update workspace_invites set sent_at = now(), expires_at = now() + make_interval(days => $2)
          where workspace_id = $1 and status = 'pending' and not held returning id",
    )
    .bind(ws)
    .bind(LIFETIME_DAYS)
    .fetch_all(&state.db)
    .await?
    .iter()
    .map(|r| r.try_get("id"))
    .collect::<Result<_, _>>()?;
    for id in &ids {
        send_email(&state, *id).await?;
    }
    audit::write(&state.db, Audit::person(auth.user_id, "invite.resent_all").workspace(ws).after(json!({ "count": ids.len() })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "resent": ids.len() })))
}

#[derive(Deserialize)]
pub struct FixEmail {
    email: String,
}

/// PATCH /workspaces/{id}/invites/{iid} {email}: fixes a mistyped address
/// and sends a new link to it (the old link stops working).
pub async fn fix(State(state): State<AppState>, headers: HeaderMap, Path((ws, id)): Path<(Uuid, Uuid)>, Json(b): Json<FixEmail>) -> AppResult<Json<Value>> {
    let (auth, _m) = admin(&state, &headers, ws, Perm::MemberInvite).await?;
    let (old, status) = one(&state, ws, id).await?;
    if status != "pending" && status != "bounced" {
        return Err(AppError::Conflict("that invite is closed".into()));
    }
    let e = b.email.trim().to_lowercase();
    if !valid_email(&e) {
        return Err(AppError::BadRequest(format!("{e} doesn't look like an email address.")));
    }
    let member = sqlx::query("select 1 from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.status <> 'removed' and lower(u.email) = $2")
        .bind(ws)
        .bind(&e)
        .fetch_optional(&state.db)
        .await?
        .is_some();
    if member {
        return Err(AppError::Conflict(format!("{e} is already a member")));
    }
    let token = random_token()?;
    let sealed = crypto::encrypt_token(&token).map_err(|err| AppError::Internal(err.to_string()))?;
    let done = sqlx::query(
        "update workspace_invites set email = $2, status = 'pending', token_hash = $3, token_sealed = $4, sent_at = now(),
                expires_at = now() + make_interval(days => $5)
          where id = $1",
    )
    .bind(id)
    .bind(&e)
    .bind(hash_token(&token))
    .bind(sealed)
    .bind(LIFETIME_DAYS)
    .execute(&state.db)
    .await;
    match done {
        Err(sqlx::Error::Database(d)) if d.constraint() == Some("workspace_invites_open_email_idx") => {
            return Err(AppError::Conflict(format!("{e} already has an invite")));
        }
        other => {
            other?;
        }
    }
    send_email(&state, id).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "invite.email_fixed").workspace(ws).target("invite", id, Some(&e)).before(json!({ "email": old })).after(json!({ "email": e })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "email": e })))
}

/// DELETE /workspaces/{id}/invites/{iid}: the link stops working.
pub async fn revoke(State(state): State<AppState>, headers: HeaderMap, Path((ws, id)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _m) = admin(&state, &headers, ws, Perm::MemberInvite).await?;
    let (e, _) = one(&state, ws, id).await?;
    let n = sqlx::query("update workspace_invites set status = 'revoked', revoked_at = now() where id = $1 and status in ('pending', 'bounced')").bind(id).execute(&state.db).await?.rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("that invite is already closed".into()));
    }
    audit::write(&state.db, Audit::person(auth.user_id, "invite.revoked").workspace(ws).target("invite", id, Some(&e)).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// POST /workspaces/{id}/invites/{iid}/restore: the Undo of a revoke.
pub async fn restore(State(state): State<AppState>, headers: HeaderMap, Path((ws, id)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _m) = admin(&state, &headers, ws, Perm::MemberInvite).await?;
    let (e, status) = one(&state, ws, id).await?;
    if status != "revoked" {
        return Err(AppError::Conflict("that invite isn't revoked".into()));
    }
    let done = sqlx::query("update workspace_invites set status = 'pending', revoked_at = null where id = $1").bind(id).execute(&state.db).await;
    match done {
        Err(sqlx::Error::Database(d)) if d.constraint() == Some("workspace_invites_open_email_idx") => {
            return Err(AppError::Conflict(format!("{e} has a newer invite")));
        }
        other => {
            other?;
        }
    }
    audit::write(&state.db, Audit::person(auth.user_id, "invite.restored").workspace(ws).target("invite", id, Some(&e)).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// GET /workspaces/{id}/invites/{iid}/link: the link, to copy.
pub async fn copy_link(State(state): State<AppState>, headers: HeaderMap, Path((ws, id)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _m) = admin(&state, &headers, ws, Perm::MemberInvite).await?;
    let r = sqlx::query("select email, token_sealed from workspace_invites where id = $1 and workspace_id = $2 and status = 'pending' and not held")
        .bind(id)
        .bind(ws)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no open invite".into()))?;
    let token = crypto::decrypt_token(&r.try_get::<String, _>("token_sealed")?).map_err(|e| AppError::Internal(e.to_string()))?;
    let e: String = r.try_get("email")?;
    audit::write(&state.db, Audit::person(auth.user_id, "invite.link_copied").workspace(ws).target("invite", id, Some(&e)).req(&headers)).await?;
    Ok(Json(json!({ "url": link(&state, &token), "email": e })))
}

// ---------------------------------------------------------------------------
// The invite page (public until accepting)
// ---------------------------------------------------------------------------

struct Found {
    id: Uuid,
    ws: Uuid,
    email: String,
    role: String,
    groups: Vec<Uuid>,
    invited_by: Option<Uuid>,
    status: String,
    expired: bool,
}

async fn by_token(state: &AppState, token: &str) -> AppResult<Found> {
    let r = sqlx::query(
        "select id, workspace_id, email, role, group_ids, invited_by, status, expires_at < now() as expired
           from workspace_invites where token_hash = $1 and not held",
    )
    .bind(hash_token(token.trim()))
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("This invite link doesn't work.".into()))?;
    let status: String = r.try_get("status")?;
    if status == "revoked" {
        return Err(AppError::NotFound("This invite link doesn't work.".into()));
    }
    Ok(Found {
        id: r.try_get("id")?,
        ws: r.try_get("workspace_id")?,
        email: r.try_get("email")?,
        role: r.try_get("role")?,
        groups: r.try_get("group_ids")?,
        invited_by: r.try_get("invited_by")?,
        status,
        expired: r.try_get("expired")?,
    })
}

async fn details(state: &AppState, f: &Found) -> AppResult<Value> {
    let w = sqlx::query(
        "select w.name, w.plan, w.kind, w.email_domain,
                (select count(*) from workspace_members x where x.workspace_id = w.id and x.status <> 'removed') as members,
                i.sent_at, i.created_at, i.expires_at,
                coalesce(u.display_name, u.email) as inviter, m.role as inviter_role
           from workspace_invites i join workspaces w on w.id = i.workspace_id
           left join users u on u.id = i.invited_by
           left join workspace_members m on m.workspace_id = i.workspace_id and m.user_id = i.invited_by
          where i.id = $1",
    )
    .bind(f.id)
    .fetch_one(&state.db)
    .await?;
    let groups = sqlx::query(
        "select g.id, g.name, g.colour, coalesce(u.display_name, u.email) as lead,
                coalesce((select array_agg(repo order by repo) from group_repos where group_id = g.id), '{}') as repos
           from groups g left join users u on u.id = g.lead_id
          where g.id = any($1) order by g.name",
    )
    .bind(&f.groups)
    .fetch_all(&state.db)
    .await?;
    let mine: HashSet<String> = groups.iter().flat_map(|g| g.try_get::<Vec<String>, _>("repos").unwrap_or_default()).collect();
    // Every repository in the workspace and the groups that open it.
    let all = sqlx::query(
        "select r.repo, coalesce(array_agg(g.name order by g.name) filter (where g.name is not null), '{}') as owners
           from (select repo from workspace_repos where workspace_id = $1
                 union select gr.repo from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = $1) r
           left join group_repos gr on gr.repo = r.repo
           left join groups g on g.id = gr.group_id and g.workspace_id = $1
          group by r.repo order by r.repo",
    )
    .bind(f.ws)
    .fetch_all(&state.db)
    .await?;
    let inviter_role: Option<String> = w.try_get("inviter_role")?;
    // Company sign-in, when the workspace has it on: the provider, the date
    // other sign-ins stop (if set), and whether the invited address's domain
    // is one the workspace verified.
    let sso = sqlx::query(
        "select c.provider, w.slug, e.enforce_at, e.enforced_at,
                exists (select 1 from workspace_domains d where d.workspace_id = c.workspace_id and d.domain = split_part(lower($2), '@', 2) and d.verified_at is not null) as domain_ok
           from sso_connections c join workspaces w on w.id = c.workspace_id
           left join sso_enforcement e on e.workspace_id = c.workspace_id
          where c.workspace_id = $1 and c.enabled and w.slug is not null",
    )
    .bind(f.ws)
    .bind(&f.email)
    .fetch_optional(&state.db)
    .await?;
    let sso = match sso {
        Some(r) => json!({
            "slug": r.try_get::<String, _>("slug")?,
            "provider": provider_label(&r.try_get::<String, _>("provider")?),
            "requiredFrom": r.try_get::<Option<DateTime<Utc>>, _>("enforced_at")?.or(r.try_get::<Option<DateTime<Utc>>, _>("enforce_at")?),
            "domainVerified": r.try_get::<bool, _>("domain_ok")?,
        }),
        None => Value::Null,
    };
    Ok(json!({
        "sso": sso,
        "email": f.email,
        "role": f.role,
        "sentAt": w.try_get::<Option<DateTime<Utc>>, _>("sent_at")?.unwrap_or(w.try_get("created_at")?),
        "expiresAt": w.try_get::<DateTime<Utc>, _>("expires_at")?,
        "lifetimeDays": LIFETIME_DAYS,
        "inviter": { "id": f.invited_by, "name": w.try_get::<Option<String>, _>("inviter")?, "role": inviter_role.as_deref().and_then(BaseRole::parse).map(|r| r.label()) },
        "workspace": {
            "id": f.ws,
            "name": w.try_get::<String, _>("name")?,
            "plan": w.try_get::<String, _>("plan")?,
            "members": w.try_get::<i64, _>("members")?,
            "emailDomain": w.try_get::<Option<String>, _>("email_domain")?,
        },
        "groups": groups.iter().map(|g| Ok(json!({
            "id": g.try_get::<Uuid, _>("id")?,
            "name": g.try_get::<String, _>("name")?,
            "colour": g.try_get::<String, _>("colour")?,
            "lead": g.try_get::<Option<String>, _>("lead")?,
            "repos": g.try_get::<Vec<String>, _>("repos")?,
        }))).collect::<AppResult<Vec<_>>>()?,
        "repos": all.iter().map(|r| {
            let repo: String = r.try_get("repo")?;
            Ok(json!({ "repo": repo, "usable": mine.contains(&repo), "groups": r.try_get::<Vec<String>, _>("owners")? }))
        }).collect::<AppResult<Vec<_>>>()?,
    }))
}

/// GET /invites/{token}: what the invite page shows. 404 for a link that
/// doesn't work; 410 with who sent it once it has expired or been used.
pub async fn show(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<Json<Value>> {
    let f = by_token(&state, &token).await?;
    let d = details(&state, &f).await?;
    if f.status == "accepted" {
        return Err(AppError::Detail(StatusCode::GONE, "used", "This invite has already been used.".into(), d));
    }
    if f.expired {
        return Err(AppError::Detail(StatusCode::GONE, "expired", "This invite has expired.".into(), d));
    }
    Ok(Json(d))
}

/// POST /invites/{token}/accept: the signed-in person joins, if they are
/// the invited address.
pub async fn accept(State(state): State<AppState>, headers: HeaderMap, Path(token): Path<String>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let f = by_token(&state, &token).await?;
    if f.status == "accepted" {
        return Err(AppError::Detail(StatusCode::GONE, "used", "This invite has already been used.".into(), json!({})));
    }
    if f.expired {
        return Err(AppError::Detail(StatusCode::GONE, "expired", "This invite has expired.".into(), json!({})));
    }
    let me = sqlx::query("select email, coalesce(display_name, email) as name from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    let my_email: String = me.try_get("email")?;
    if !my_email.eq_ignore_ascii_case(&f.email) {
        return Err(AppError::Detail(
            StatusCode::CONFLICT,
            "wrong_account",
            "This invite is for another account.".into(),
            json!({ "invitedEmail": f.email, "signedInEmail": my_email }),
        ));
    }
    let name: String = me.try_get("name")?;
    let mut tx = state.db.begin().await?;
    let claimed = sqlx::query("update workspace_invites set status = 'accepted', accepted_at = now(), accepted_by = $2 where id = $1 and status in ('pending', 'bounced') and expires_at > now()")
        .bind(f.id)
        .bind(auth.user_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if claimed == 0 {
        return Err(AppError::Detail(StatusCode::GONE, "used", "This invite has already been used.".into(), json!({})));
    }
    let prior = sqlx::query("select status from workspace_members where workspace_id = $1 and user_id = $2 for update").bind(f.ws).bind(auth.user_id).fetch_optional(&mut *tx).await?;
    match prior.map(|r| r.try_get::<String, _>("status")).transpose()? {
        None => {
            sqlx::query("insert into workspace_members (workspace_id, user_id, role, invited_by) values ($1, $2, $3, $4)")
                .bind(f.ws)
                .bind(auth.user_id)
                .bind(&f.role)
                .bind(f.invited_by)
                .execute(&mut *tx)
                .await?;
        }
        Some(s) if s == "removed" => {
            // Back after being removed: they start over with the invite's role.
            sqlx::query("update workspace_members set role = $3, status = 'active', invited_by = $4, joined_at = now(), status_changed_at = now() where workspace_id = $1 and user_id = $2")
                .bind(f.ws)
                .bind(auth.user_id)
                .bind(&f.role)
                .bind(f.invited_by)
                .execute(&mut *tx)
                .await?;
            sqlx::query("delete from role_assignments where workspace_id = $1 and user_id = $2").bind(f.ws).bind(auth.user_id).execute(&mut *tx).await?;
        }
        Some(s) if s == "suspended" => return Err(AppError::Forbidden("your access to this workspace is suspended; ask an admin".into())),
        Some(_) => {}
    }
    for g in &f.groups {
        sqlx::query("insert into group_members (group_id, user_id) select $1, $2 where exists (select 1 from groups where id = $1 and workspace_id = $3) on conflict do nothing")
            .bind(g)
            .bind(auth.user_id)
            .bind(f.ws)
            .execute(&mut *tx)
            .await?;
    }
    sqlx::query("update users set current_workspace_id = $2 where id = $1").bind(auth.user_id).bind(f.ws).execute(&mut *tx).await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "member.joined").workspace(f.ws).target("member", auth.user_id, Some(&name)).after(json!({ "role": f.role, "groups": f.groups, "invitedBy": f.invited_by, "invite": f.id })).req(&headers)).await?;
    tx.commit().await?;
    perm::changed();
    let d = details(&state, &f).await?;
    Ok(Json(json!({ "ok": true, "workspaceId": f.ws, "name": name, "invite": d })))
}

/// POST /invites/{token}/request-new: someone with an expired link asks the
/// sender for a new one (once per invite).
pub async fn request_new(State(state): State<AppState>, headers: HeaderMap, Path(token): Path<String>) -> AppResult<Json<Value>> {
    let f = by_token(&state, &token).await?;
    if !f.expired || f.status != "pending" {
        return Err(AppError::Conflict("this invite still works".into()));
    }
    let n = sqlx::query("update workspace_invites set new_link_requested_at = now() where id = $1 and new_link_requested_at is null").bind(f.id).execute(&state.db).await?.rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("A new invite has already been asked for.".into()));
    }
    let r = sqlx::query("select w.name, u.email as inviter_email from workspaces w left join users u on u.id = $2 where w.id = $1")
        .bind(f.ws)
        .bind(f.invited_by)
        .fetch_one(&state.db)
        .await?;
    let ws_name: String = r.try_get("name")?;
    // An inviter who has left: the owner gets it.
    let to: Option<String> = match r.try_get::<Option<String>, _>("inviter_email")? {
        Some(e) => Some(e),
        None => sqlx::query("select u.email from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.role = 'owner'")
            .bind(f.ws)
            .fetch_optional(&state.db)
            .await?
            .map(|r| r.try_get("email"))
            .transpose()?,
    };
    if let Some(to) = to {
        let page = format!("{}/admin/members#invites", state.config.web_origin.trim_end_matches('/'));
        let mail = email::simple(
            "invite_request",
            &to,
            format!("{} asked for a new invite to {ws_name}", f.email),
            &[format!("The invite you sent {} expired before they used it. One click sends them a fresh link that lasts seven days.", f.email)],
            ("Send a new invite", &page),
            Some(f.ws),
        );
        state.mailer.send(&state.db, mail).await.map_err(|e| AppError::Internal(format!("could not send the email: {e}")))?;
    }
    audit::write(&state.db, Audit::new(audit::Actor::Person, None, "invite.new_link_requested").label(f.email.clone()).workspace(f.ws).target("invite", f.id, Some(&f.email)).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "email": f.email })))
}

/// How the invite page names an identity provider (as Admin → SSO does).
fn provider_label(p: &str) -> &'static str {
    match p {
        "okta" => "Okta",
        "google" => "Google Workspace",
        "entra" => "Microsoft Entra ID",
        _ => "your identity provider",
    }
}

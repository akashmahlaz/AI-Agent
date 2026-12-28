//! The shared thread's API, under /agent/conversations/{id}/thread.
//!
//! Roles: the task's starter owns the thread; editors steer, edit files
//! and comment; viewers read and comment; anyone else who may read the
//! task (their groups have its repository, or they see every task) reads
//! and comments too, and joins when the owner opens the thread to the
//! workspace.

use std::{
    sync::LazyLock,
    time::{Duration, Instant},
};

use axum::{
    Json,
    extract::{Path, Query, State},
    http::HeaderMap,
};
use chrono::{DateTime, Utc};
use dashmap::DashMap;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use crate::{
    agent::tools::Workspace,
    http::{
        audit::{self, Audit},
        error::{AppError, AppResult},
        perm::{self, Perm, TaskAccess},
    },
    state::AppState,
};

/// Longest message, draft or comment.
const BODY_MAX: usize = 8000;
/// Largest file read to place comments.
const FILE_MAX: u64 = 2_000_000;
/// Someone is "here" when their page said so this recently.
const HERE_FOR: Duration = Duration::from_secs(70);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Role {
    Owner,
    Editor,
    Viewer,
    /// May read the task, not a member of its thread.
    Reader,
}

impl Role {
    fn key(self) -> &'static str {
        match self {
            Role::Owner => "owner",
            Role::Editor => "editor",
            Role::Viewer => "viewer",
            Role::Reader => "reader",
        }
    }
}

struct Here {
    auth: perm::Authed,
    task: perm::Task,
    role: Role,
}

async fn here(state: &AppState, headers: &HeaderMap, id: Uuid) -> AppResult<Here> {
    let auth = perm::authed(state, headers).await?;
    let task = perm::task(state, &auth, id, TaskAccess::Read).await?;
    let role = if task.is_mine() {
        Role::Owner
    } else {
        let r: Option<String> = sqlx::query_scalar("select role from thread_members where conversation_id = $1 and user_id = $2")
            .bind(id)
            .bind(auth.user_id)
            .fetch_optional(&state.db)
            .await?;
        match r.as_deref() {
            Some("editor") => Role::Editor,
            Some(_) => Role::Viewer,
            None => Role::Reader,
        }
    };
    Ok(Here { auth, task, role })
}

/// An editor still able to edit (their role and groups may have changed
/// since they were invited); the owner always.
async fn may_steer(state: &AppState, h: &Here, id: Uuid) -> AppResult<bool> {
    match h.role {
        Role::Owner => Ok(h.task.member.can(Perm::TaskStart)),
        Role::Editor => Ok(perm::task(state, &h.auth, id, TaskAccess::Edit).await.is_ok()),
        _ => Ok(false),
    }
}

async fn member_steers(state: &AppState, id: Uuid, user: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar("select coalesce((select steers from thread_members where conversation_id = $1 and user_id = $2 and role = 'editor'), false)")
        .bind(id)
        .bind(user)
        .fetch_one(&state.db)
        .await?)
}

fn owner_only(h: &Here) -> AppResult<()> {
    if h.role == Role::Owner {
        Ok(())
    } else {
        Err(AppError::Forbidden("only the task's owner can change who is in its thread".into()))
    }
}

async fn name_of(state: &AppState, user: Uuid) -> AppResult<String> {
    Ok(sqlx::query_scalar("select coalesce(nullif(display_name, ''), split_part(email, '@', 1)) from users where id = $1")
        .bind(user)
        .fetch_optional(&state.db)
        .await?
        .unwrap_or_else(|| "Someone".into()))
}

async fn running(state: &AppState, id: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar("select exists(select 1 from runs where conversation_id = $1 and status in ('queued', 'running', 'paused'))")
        .bind(id)
        .fetch_one(&state.db)
        .await?)
}

fn body_ok(s: &str) -> AppResult<&str> {
    let s = s.trim();
    if s.is_empty() || s.len() > BODY_MAX {
        return Err(AppError::BadRequest(format!("write 1 to {BODY_MAX} characters")));
    }
    Ok(s)
}

/// Whether someone may edit the task's files and steer: they may start
/// tasks, and on its repository.
async fn could_edit(state: &AppState, ws: Uuid, user: Uuid, repo: Option<&str>) -> AppResult<bool> {
    let m = match perm::member(&state.db, ws, user).await {
        Ok(m) => m,
        Err(_) => return Ok(false),
    };
    if !m.can(Perm::TaskStart) {
        return Ok(false);
    }
    match repo {
        None => Ok(true),
        Some(_) if m.can(Perm::TaskAll) => Ok(true),
        Some(r) => Ok(perm::repo_in(&Some(perm::group_repos(&state.db, ws, user).await?), r)),
    }
}

// ── Presence (in memory: it only matters while people are here) ────────

static PRESENCE: LazyLock<DashMap<(Uuid, Uuid), (Instant, Option<Value>)>> = LazyLock::new(DashMap::new);

fn present(id: Uuid, user: Uuid) -> Option<Option<Value>> {
    PRESENCE.get(&(id, user)).filter(|p| p.0.elapsed() < HERE_FOR).map(|p| p.1.clone())
}

// ── The thread ─────────────────────────────────────────────────────────

/// GET /agent/conversations/{id}/thread — who is in it, their drafts, what
/// waits for the agent, and where the log is.
pub async fn get(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    let conv = sqlx::query("select user_id, thread_access, thread_steer from conversations where id = $1")
        .bind(id)
        .fetch_one(&state.db)
        .await?;
    let owner: Uuid = conv.try_get("user_id")?;
    let access: String = conv.try_get("thread_access")?;
    let steer: String = conv.try_get("thread_steer")?;
    let members = sqlx::query(
        "select m.user_id, m.role, m.steers, m.verdict, m.verdict_at, m.last_seen_at, coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)) as name
           from thread_members m join users u on u.id = m.user_id where m.conversation_id = $1 order by m.created_at",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let mut people = vec![json!({
        "userId": owner, "name": name_of(&state, owner).await?, "role": "owner", "steers": true,
        "here": present(id, owner).is_some(), "focus": present(id, owner).flatten(),
    })];
    for m in &members {
        let u: Uuid = m.try_get("user_id")?;
        let p = present(id, u);
        people.push(json!({
            "userId": u, "name": m.try_get::<String, _>("name")?, "role": m.try_get::<String, _>("role")?,
            "steers": m.try_get::<String, _>("role")? == "editor" && (m.try_get::<bool, _>("steers")? || steer == "editors"),
            "verdict": m.try_get::<Option<String>, _>("verdict")?, "verdictAt": m.try_get::<Option<DateTime<Utc>>, _>("verdict_at")?,
            "lastSeen": m.try_get::<Option<DateTime<Utc>>, _>("last_seen_at")?, "here": p.is_some(), "focus": p.flatten(),
        }));
    }
    let drafts = sqlx::query(
        "select d.user_id, d.body, d.updated_at, coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)) as name
           from thread_drafts d join users u on u.id = d.user_id where d.conversation_id = $1 order by d.updated_at",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?
    .iter()
    .map(|r| Ok(json!({ "userId": r.try_get::<Uuid, _>("user_id")?, "name": r.try_get::<String, _>("name")?, "body": r.try_get::<String, _>("body")?, "at": r.try_get::<DateTime<Utc>, _>("updated_at")? })))
    .collect::<AppResult<Vec<_>>>()?;
    let queued = sqlx::query(
        "select e.seq, e.user_id, e.body, e.created_at, coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)) as name
           from thread_events e left join users u on u.id = e.user_id where e.conversation_id = $1 and e.pending order by e.seq",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?
    .iter()
    .map(queued_json)
    .collect::<AppResult<Vec<_>>>()?;
    let suggestions = sqlx::query(
        "select e.seq, e.user_id, e.body, e.created_at, coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)) as name
           from thread_events e left join users u on u.id = e.user_id
          where e.conversation_id = $1 and e.kind = 'suggestion' order by e.seq",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?
    .iter()
    .map(queued_json)
    .collect::<AppResult<Vec<_>>>()?;
    let seq: Option<i64> = sqlx::query_scalar("select max(seq) from thread_events where conversation_id = $1").bind(id).fetch_one(&state.db).await?;
    let steers = may_steer(&state, &h, id).await?;
    let my_steer = h.role == Role::Owner || (h.role == Role::Editor && (steer == "editors" || member_steers(&state, id, h.auth.user_id).await?));
    let edits = steers || (h.role == Role::Editor && perm::task(&state, &h.auth, id, TaskAccess::Edit).await.is_ok());
    Ok(Json(json!({
        "workspaceId": h.task.workspace_id,
        "me": {
            "userId": h.auth.user_id, "role": h.role.key(), "canSend": steers, "canEdit": edits,
            "steers": my_steer,
            "canJoin": h.role == Role::Reader && access == "workspace",
        },
        "access": access, "steer": steer, "people": people, "drafts": drafts, "queued": queued, "suggestions": suggestions,
        "seq": seq.unwrap_or(0), "running": running(&state, id).await?,
    })))
}

fn queued_json(r: &sqlx::postgres::PgRow) -> AppResult<Value> {
    let body: Value = r.try_get("body")?;
    Ok(json!({
        "seq": r.try_get::<i64, _>("seq")?, "userId": r.try_get::<Option<Uuid>, _>("user_id")?,
        "name": r.try_get::<Option<String>, _>("name")?, "text": body.get("text"), "as": body.get("as"),
        "at": r.try_get::<DateTime<Utc>, _>("created_at")?,
    }))
}

#[derive(Deserialize)]
pub struct Settings {
    #[serde(default)]
    access: Option<String>,
    #[serde(default)]
    steer: Option<String>,
}

/// PATCH /agent/conversations/{id}/thread — who may join, who steers.
pub async fn settings(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<Settings>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    owner_only(&h)?;
    if b.access.as_deref().is_some_and(|a| !matches!(a, "invited" | "workspace")) || b.steer.as_deref().is_some_and(|s| !matches!(s, "owner" | "editors")) {
        return Err(AppError::BadRequest("access is invited or workspace; steer is owner or editors".into()));
    }
    let row = sqlx::query(
        "update conversations set thread_access = coalesce($2, thread_access), thread_steer = coalesce($3, thread_steer) where id = $1
         returning thread_access, thread_steer",
    )
    .bind(id)
    .bind(b.access.as_deref())
    .bind(b.steer.as_deref())
    .fetch_one(&state.db)
    .await?;
    let (access, steer): (String, String) = (row.try_get("thread_access")?, row.try_get("thread_steer")?);
    super::record(&state.db, Some(h.task.workspace_id), id, "settings", Some(h.auth.user_id), None, json!({ "access": access, "steer": steer }), false).await?;
    audit::write(&state.db, Audit::person(h.auth.user_id, "thread.settings_changed").workspace(h.task.workspace_id).target("task", id, None).after(json!({ "access": access, "steer": steer })).req(&headers)).await?;
    Ok(Json(json!({ "access": access, "steer": steer })))
}

// ── Members ────────────────────────────────────────────────────────────

#[derive(Deserialize, Default)]
pub struct PeopleQuery {
    #[serde(default)]
    q: Option<String>,
}

/// GET /agent/conversations/{id}/thread/people — workspace members the
/// owner can add.
pub async fn people(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Query(q): Query<PeopleQuery>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    owner_only(&h)?;
    let like = format!("%{}%", q.q.unwrap_or_default().trim().replace(['%', '_'], ""));
    let rows = sqlx::query(
        "select u.id, coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)) as name, u.email from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and m.status = 'active' and u.id <> $2
            and not exists (select 1 from thread_members t where t.conversation_id = $3 and t.user_id = u.id)
            and (u.display_name ilike $4 or u.email ilike $4)
          order by name limit 30",
    )
    .bind(h.task.workspace_id)
    .bind(h.task.owner_id)
    .bind(id)
    .bind(&like)
    .fetch_all(&state.db)
    .await?;
    let list = rows
        .iter()
        .map(|r| Ok(json!({ "userId": r.try_get::<Uuid, _>("id")?, "name": r.try_get::<String, _>("name")?, "email": r.try_get::<String, _>("email")? })))
        .collect::<AppResult<Vec<_>>>()?;
    Ok(Json(json!({ "people": list })))
}

#[derive(Deserialize)]
pub struct MemberBody {
    #[serde(alias = "userId")]
    user_id: Uuid,
    /// editor, viewer, or steer (an editor whose messages steer).
    role: String,
}

/// Adds or changes a member. An editor who can't work on the task's
/// repository joins as a viewer (they read and comment, never steer).
async fn put_member(state: &AppState, headers: &HeaderMap, h: &Here, id: Uuid, user: Uuid, role: &str) -> AppResult<Value> {
    if !matches!(role, "editor" | "viewer" | "steer") {
        return Err(AppError::BadRequest("role is editor, viewer or steer".into()));
    }
    let mut steers = role == "steer";
    let role = if steers { "editor" } else { role };
    if user == h.task.owner_id {
        return Err(AppError::BadRequest("the owner is already in the thread".into()));
    }
    let m = perm::member(&state.db, h.task.workspace_id, user)
        .await
        .map_err(|_| AppError::BadRequest("they aren't an active member of this workspace".into()))?;
    if !m.can(Perm::TaskRead) {
        return Err(AppError::BadRequest("their role here can't read tasks".into()));
    }
    let mut role = role;
    let mut note = None;
    if role == "editor" && !could_edit(state, h.task.workspace_id, user, h.task.repo.as_deref()).await? {
        role = "viewer";
        steers = false;
        note = Some("They can't work on this repository, so they joined as a viewer: they can read and comment, not steer or edit.");
    }
    sqlx::query(
        "insert into thread_members (conversation_id, user_id, role, added_by, steers) values ($1, $2, $3, $4, $5)
         on conflict (conversation_id, user_id) do update set role = excluded.role, steers = excluded.steers",
    )
    .bind(id)
    .bind(user)
    .bind(role)
    .bind(h.auth.user_id)
    .bind(steers)
    .execute(&state.db)
    .await?;
    let name = name_of(state, user).await?;
    super::record(&state.db, Some(h.task.workspace_id), id, "member.added", Some(h.auth.user_id), None, json!({ "userId": user, "name": name, "role": role, "steers": steers }), false).await?;
    audit::write(&state.db, Audit::person(h.auth.user_id, "thread.member_added").workspace(h.task.workspace_id).target("task", id, None).after(json!({ "user": user, "role": role })).req(headers)).await?;
    Ok(json!({ "userId": user, "name": name, "role": role, "steers": steers, "note": note }))
}

/// POST /agent/conversations/{id}/thread/members — the owner adds someone.
pub async fn add_member(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<MemberBody>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    owner_only(&h)?;
    let out = put_member(&state, &headers, &h, id, b.user_id, &b.role).await?;
    let me = name_of(&state, h.auth.user_id).await?;
    let title: String = sqlx::query_scalar("select title from conversations where id = $1").bind(id).fetch_one(&state.db).await?;
    crate::http::board::notify(
        &state,
        h.task.workspace_id,
        b.user_id,
        "mention",
        Some(id),
        Some(h.auth.user_id),
        &format!("{me} added you to the thread on “{title}”."),
        json!([{ "label": "Open task", "say": null, "to": format!("/chat/{id}") }]),
    )
    .await?;
    Ok(Json(out))
}

#[derive(Deserialize)]
pub struct RoleBody {
    role: String,
}

/// PATCH /agent/conversations/{id}/thread/members/{uid} — a new role.
pub async fn set_role(State(state): State<AppState>, headers: HeaderMap, Path((id, uid)): Path<(Uuid, Uuid)>, Json(b): Json<RoleBody>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    owner_only(&h)?;
    if !super::is_member(&state.db, id, uid).await? {
        return Err(AppError::NotFound("they aren't in this thread".into()));
    }
    Ok(Json(put_member(&state, &headers, &h, id, uid, &b.role).await?))
}

/// DELETE /agent/conversations/{id}/thread/members/{uid} — the owner
/// removes someone, or someone leaves.
pub async fn remove_member(State(state): State<AppState>, headers: HeaderMap, Path((id, uid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    if h.role != Role::Owner && uid != h.auth.user_id {
        return Err(AppError::Forbidden("only the owner removes people; you can leave".into()));
    }
    let gone = sqlx::query("delete from thread_members where conversation_id = $1 and user_id = $2").bind(id).bind(uid).execute(&state.db).await?.rows_affected();
    if gone == 0 {
        return Err(AppError::NotFound("they aren't in this thread".into()));
    }
    sqlx::query("delete from thread_drafts where conversation_id = $1 and user_id = $2").bind(id).bind(uid).execute(&state.db).await?;
    PRESENCE.remove(&(id, uid));
    let kind = if uid == h.auth.user_id { "member.left" } else { "member.removed" };
    super::record(&state.db, Some(h.task.workspace_id), id, kind, Some(h.auth.user_id), None, json!({ "userId": uid }), false).await?;
    audit::write(&state.db, Audit::person(h.auth.user_id, "thread.member_removed").workspace(h.task.workspace_id).target("task", id, None).after(json!({ "user": uid })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// POST /agent/conversations/{id}/thread/join — someone who may read the
/// task joins a thread open to the workspace: as an editor when they can
/// work on its repository, otherwise as a viewer.
pub async fn join(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    if h.role != Role::Reader {
        return Ok(Json(json!({ "role": h.role.key() })));
    }
    let access: String = sqlx::query_scalar("select thread_access from conversations where id = $1").bind(id).fetch_one(&state.db).await?;
    if access != "workspace" {
        return Err(AppError::Forbidden("this thread is for people its owner invites".into()));
    }
    let role = if could_edit(&state, h.task.workspace_id, h.auth.user_id, h.task.repo.as_deref()).await? { "editor" } else { "viewer" };
    sqlx::query("insert into thread_members (conversation_id, user_id, role) values ($1, $2, $3) on conflict do nothing")
        .bind(id)
        .bind(h.auth.user_id)
        .bind(role)
        .execute(&state.db)
        .await?;
    let name = name_of(&state, h.auth.user_id).await?;
    super::record(&state.db, Some(h.task.workspace_id), id, "member.joined", Some(h.auth.user_id), None, json!({ "userId": h.auth.user_id, "name": name, "role": role }), false).await?;
    Ok(Json(json!({ "role": role })))
}

// ── The log ────────────────────────────────────────────────────────────

#[derive(Deserialize, Default)]
pub struct EventsQuery {
    #[serde(default)]
    after: Option<i64>,
    #[serde(default)]
    limit: Option<i64>,
}

/// GET /agent/conversations/{id}/thread/events?after= — the log from where
/// the reader left (a late joiner, or a page back after a drop).
pub async fn events(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Query(q): Query<EventsQuery>) -> AppResult<Json<Value>> {
    here(&state, &headers, id).await?;
    let limit = q.limit.unwrap_or(200).clamp(1, 500);
    let rows = sqlx::query(
        "select e.seq, e.kind, e.user_id, e.agent_key, e.body, e.pending, e.handed_run_id, e.created_at,
                coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)) as name
           from thread_events e left join users u on u.id = e.user_id
          where e.conversation_id = $1 and e.seq > $2 order by e.seq limit $3",
    )
    .bind(id)
    .bind(q.after.unwrap_or(0))
    .bind(limit + 1)
    .fetch_all(&state.db)
    .await?;
    let more = rows.len() as i64 > limit;
    let list = rows
        .iter()
        .take(limit as usize)
        .map(|r| {
            Ok(json!({
                "seq": r.try_get::<i64, _>("seq")?, "kind": r.try_get::<String, _>("kind")?, "userId": r.try_get::<Option<Uuid>, _>("user_id")?,
                "name": r.try_get::<Option<String>, _>("name")?, "agent": r.try_get::<Option<String>, _>("agent_key")?,
                "body": r.try_get::<Value, _>("body")?, "pending": r.try_get::<bool, _>("pending")?,
                "run": r.try_get::<Option<Uuid>, _>("handed_run_id")?, "at": r.try_get::<DateTime<Utc>, _>("created_at")?,
            }))
        })
        .collect::<AppResult<Vec<_>>>()?;
    Ok(Json(json!({ "events": list, "more": more })))
}

// ── Drafts and sending ─────────────────────────────────────────────────

#[derive(Deserialize)]
pub struct DraftBody {
    #[serde(default)]
    body: String,
}

/// PUT /agent/conversations/{id}/thread/draft — the person's draft, seen
/// by everyone in the thread. Empty clears it.
pub async fn draft(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<DraftBody>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    if !matches!(h.role, Role::Owner | Role::Editor) {
        return Err(AppError::Forbidden("viewers comment; only editors write to the agent".into()));
    }
    let text = b.body.trim();
    if text.len() > BODY_MAX {
        return Err(AppError::BadRequest(format!("a draft holds at most {BODY_MAX} characters")));
    }
    if text.is_empty() {
        sqlx::query("delete from thread_drafts where conversation_id = $1 and user_id = $2").bind(id).bind(h.auth.user_id).execute(&state.db).await?;
    } else {
        sqlx::query(
            "insert into thread_drafts (conversation_id, user_id, body) values ($1, $2, $3)
             on conflict (conversation_id, user_id) do update set body = excluded.body, updated_at = now()",
        )
        .bind(id)
        .bind(h.auth.user_id)
        .bind(text)
        .execute(&state.db)
        .await?;
    }
    super::publish(&state.db, Some(h.task.workspace_id), id, "thread.draft", json!({ "userId": h.auth.user_id, "name": name_of(&state, h.auth.user_id).await?, "body": text })).await;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct SendBody {
    #[serde(default)]
    text: Option<String>,
    /// Submit everyone's waiting drafts too (Delta's one send).
    #[serde(default)]
    drafts: bool,
}

/// POST /agent/conversations/{id}/thread/send — the sender's words and,
/// with `drafts`, every waiting draft, each signed by its author, wait for
/// the agent: a running agent reads them when its step ends; otherwise the
/// owner's next run starts with them (and the owner hears of them).
pub async fn send(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<SendBody>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    if !may_steer(&state, &h, id).await? {
        return Err(AppError::Forbidden("you can comment here; only the owner and editors write to the agent".into()));
    }
    let steer_mode: String = sqlx::query_scalar("select thread_steer from conversations where id = $1").bind(id).fetch_one(&state.db).await?;
    let steerers: Vec<Uuid> = sqlx::query_scalar("select user_id from thread_members where conversation_id = $1 and role = 'editor' and steers")
        .bind(id)
        .fetch_all(&state.db)
        .await?;
    let as_of = |user: Uuid| -> (&'static str, bool) {
        let owner = user == h.task.owner_id;
        (if owner || steer_mode == "editors" || steerers.contains(&user) { "steer" } else { "suggestion" }, owner)
    };
    // Others' drafts first (they were written before this send), then the sender's words.
    let mut out: Vec<(Uuid, String)> = Vec::new();
    if b.drafts {
        let rows = sqlx::query(
            "delete from thread_drafts d using thread_members m
              where d.conversation_id = $1 and d.user_id <> $2
                and (d.user_id = (select user_id from conversations where id = $1) or (m.conversation_id = d.conversation_id and m.user_id = d.user_id and m.role = 'editor'))
             returning d.user_id, d.body, d.updated_at",
        )
        .bind(id)
        .bind(h.auth.user_id)
        .fetch_all(&state.db)
        .await?;
        let mut rows: Vec<(Uuid, String, DateTime<Utc>)> = rows
            .iter()
            .map(|r| Ok((r.try_get("user_id")?, r.try_get("body")?, r.try_get("updated_at")?)))
            .collect::<AppResult<_>>()?;
        rows.sort_by_key(|r| r.2);
        rows.dedup_by_key(|r| r.0);
        out.extend(rows.into_iter().map(|r| (r.0, r.1)));
    }
    if let Some(t) = b.text.as_deref().filter(|t| !t.trim().is_empty()) {
        out.push((h.auth.user_id, body_ok(t)?.to_owned()));
    }
    sqlx::query("delete from thread_drafts where conversation_id = $1 and user_id = $2").bind(id).bind(h.auth.user_id).execute(&state.db).await?;
    if out.is_empty() {
        return Ok(Json(json!({ "queued": [], "running": running(&state, id).await? })));
    }
    let mut seqs = Vec::with_capacity(out.len());
    let mut suggested = false;
    for (user, text) in &out {
        let (as_, owner) = as_of(*user);
        // A suggestion waits for the owner, who lets it steer (as it is, or
        // edited) or dismisses it; only then does the agent read it.
        let seq = if as_ == "suggestion" {
            suggested = true;
            super::record(&state.db, Some(h.task.workspace_id), id, "suggestion", Some(*user), None, json!({ "text": text, "as": "suggestion", "sentBy": h.auth.user_id }), false).await?
        } else {
            super::record(&state.db, Some(h.task.workspace_id), id, "message", Some(*user), None, json!({ "text": text, "as": as_, "owner": owner, "sentBy": h.auth.user_id }), true).await?
        };
        seqs.push(seq);
        super::publish(&state.db, Some(h.task.workspace_id), id, "thread.draft", json!({ "userId": user, "body": "" })).await;
    }
    let busy = running(&state, id).await?;
    if suggested {
        let me = name_of(&state, h.auth.user_id).await?;
        let title: String = sqlx::query_scalar("select title from conversations where id = $1").bind(id).fetch_one(&state.db).await?;
        crate::http::board::notify(
            &state,
            h.task.workspace_id,
            h.task.owner_id,
            "mention",
            Some(id),
            Some(h.auth.user_id),
            &format!("{me} suggested something on “{title}”. It waits for you to let it steer or dismiss it."),
            json!([{ "label": "Open task", "say": null, "to": format!("/chat/{id}") }]),
        )
        .await?;
    }
    // Nobody works on it now: the owner hears that words wait for their next run.
    if !busy && h.role != Role::Owner && !suggested {
        let me = name_of(&state, h.auth.user_id).await?;
        let title: String = sqlx::query_scalar("select title from conversations where id = $1").bind(id).fetch_one(&state.db).await?;
        let first: String = out.last().map(|o| o.1.chars().take(180).collect()).unwrap_or_default();
        crate::http::board::notify(
            &state,
            h.task.workspace_id,
            h.task.owner_id,
            "mention",
            Some(id),
            Some(h.auth.user_id),
            &format!("{me} wrote to the agent on “{title}”: {first}. It reaches the agent when you send your next message."),
            json!([{ "label": "Open task", "say": null, "to": format!("/chat/{id}") }]),
        )
        .await?;
    }
    audit::write(&state.db, Audit::person(h.auth.user_id, "thread.message_sent").workspace(h.task.workspace_id).target("task", id, None).after(json!({ "count": seqs.len() })).req(&headers)).await?;
    Ok(Json(json!({ "queued": seqs, "running": busy })))
}

/// DELETE /agent/conversations/{id}/thread/queue/{seq} — takes back a
/// message the agent hasn't read yet (its author, or the owner).
pub async fn withdraw(State(state): State<AppState>, headers: HeaderMap, Path((id, seq)): Path<(Uuid, i64)>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    let done = sqlx::query(
        "update thread_events set pending = false, kind = 'message.withdrawn'
          where conversation_id = $1 and seq = $2 and pending and (user_id = $3 or $4)",
    )
    .bind(id)
    .bind(seq)
    .bind(h.auth.user_id)
    .bind(h.role == Role::Owner)
    .execute(&state.db)
    .await?
    .rows_affected();
    if done == 0 {
        return Err(AppError::Conflict("the agent already read it, or it isn't yours to take back".into()));
    }
    super::publish(&state.db, Some(h.task.workspace_id), id, "thread.withdrawn", json!({ "seq": seq })).await;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize, Default)]
pub struct PresenceBody {
    /// Where they look: `{ path, line }` or `{ message }`.
    #[serde(default)]
    focus: Option<Value>,
}

/// POST /agent/conversations/{id}/thread/presence — "I'm here", every half
/// minute while the page is open, with where they look (for Follow).
pub async fn presence(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<PresenceBody>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    let focus = b.focus.filter(|f| f.is_object() && f.to_string().len() <= 512);
    let key = (id, h.auth.user_id);
    let changed = PRESENCE.get(&key).is_none_or(|p| p.0.elapsed() >= HERE_FOR || p.1 != focus);
    PRESENCE.insert(key, (Instant::now(), focus.clone()));
    if PRESENCE.len() > 50_000 {
        PRESENCE.retain(|_, p| p.0.elapsed() < HERE_FOR);
    }
    if matches!(h.role, Role::Editor | Role::Viewer) {
        sqlx::query("update thread_members set last_seen_at = now(), focus = $3 where conversation_id = $1 and user_id = $2")
            .bind(id)
            .bind(h.auth.user_id)
            .bind(&focus)
            .execute(&state.db)
            .await?;
    }
    if changed {
        super::publish(&state.db, Some(h.task.workspace_id), id, "thread.presence", json!({ "userId": h.auth.user_id, "focus": focus })).await;
    }
    Ok(Json(json!({ "ok": true })))
}

// ── Comments ───────────────────────────────────────────────────────────

async fn file_text(state: &AppState, owner: Uuid, id: Uuid, path: &str) -> Option<String> {
    let root = crate::http::agent::workspace_path_for(state, &owner, &id, None).ok()?;
    let ws = Workspace::new(root).ok()?;
    let full = ws.resolve(path).ok()?;
    let meta = tokio::fs::metadata(&full).await.ok()?;
    if !meta.is_file() || meta.len() > FILE_MAX {
        return None;
    }
    String::from_utf8(tokio::fs::read(&full).await.ok()?).ok()
}

fn path_ok(p: &str) -> bool {
    !p.is_empty() && p.len() < 1024 && !p.starts_with('/') && !p.split('/').any(|s| s == ".." || s == ".git")
}

/// GET /agent/conversations/{id}/thread/comments — every comment, file
/// comments placed where their line is now (or outdated, with the code
/// they were about).
pub async fn comments(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    let rows = sqlx::query(
        "select c.id, c.parent_id, c.user_id, c.agent_key, c.target, c.path, c.line, c.anchor, c.message_id, c.quote, c.body, c.state,
                c.handed_run_id, c.created_at, coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)) as name
           from thread_comments c left join users u on u.id = c.user_id where c.conversation_id = $1 order by c.created_at limit 1000",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    // Each file read once, however many comments it has.
    let mut files: std::collections::HashMap<String, Option<String>> = std::collections::HashMap::new();
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let target: String = r.try_get("target")?;
        let parent: Option<Uuid> = r.try_get("parent_id")?;
        let mut place = json!({});
        if target == "file" && parent.is_none() {
            let path: String = r.try_get::<Option<String>, _>("path")?.unwrap_or_default();
            let was = r.try_get::<Option<i32>, _>("line")?.unwrap_or(1).max(1) as usize;
            let anchor: Value = r.try_get::<Option<Value>, _>("anchor")?.unwrap_or(Value::Null);
            if !files.contains_key(&path) {
                let text = file_text(&state, h.task.owner_id, id, &path).await;
                files.insert(path.clone(), text);
            }
            let now = files.get(&path).and_then(|t| t.as_deref()).and_then(|t| super::locate(t, was, &anchor));
            place = json!({
                "line": now.map(|n| n.0), "edited": now.is_some_and(|n| !n.1), "outdated": now.is_none(), "code": anchor.get("text"),
                "context": { "before": anchor.get("before"), "after": anchor.get("after") }, "wasLine": was,
            });
        }
        out.push(json!({
            "id": r.try_get::<Uuid, _>("id")?, "short": super::short(r.try_get::<Uuid, _>("id")?), "parentId": parent,
            "userId": r.try_get::<Option<Uuid>, _>("user_id")?, "name": r.try_get::<Option<String>, _>("name")?,
            "agent": r.try_get::<Option<String>, _>("agent_key")?, "target": target, "path": r.try_get::<Option<String>, _>("path")?,
            "messageId": r.try_get::<Option<Uuid>, _>("message_id")?, "quote": r.try_get::<Option<String>, _>("quote")?,
            "body": r.try_get::<String, _>("body")?, "state": r.try_get::<String, _>("state")?,
            "delivered": r.try_get::<Option<Uuid>, _>("handed_run_id")?.is_some(), "at": r.try_get::<DateTime<Utc>, _>("created_at")?,
            "place": place,
        }));
    }
    Ok(Json(json!({ "comments": out })))
}

#[derive(Deserialize)]
pub struct CommentBody {
    #[serde(default, alias = "parentId")]
    parent_id: Option<Uuid>,
    #[serde(default)]
    target: Option<String>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    line: Option<i32>,
    #[serde(default, alias = "messageId")]
    message_id: Option<Uuid>,
    #[serde(default)]
    quote: Option<String>,
    body: String,
}

/// POST /agent/conversations/{id}/thread/comments — a comment on a line of
/// a file, on words in a message, or a reply. Anyone who may read the task.
/// It reaches the agent at the end of its current step, or at the next run.
pub async fn add_comment(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<CommentBody>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    let body = body_ok(&b.body)?;
    let cid = Uuid::now_v7();
    if let Some(parent) = b.parent_id {
        // A reply goes under the root, with the root's place.
        let done = sqlx::query(
            "insert into thread_comments (id, conversation_id, parent_id, user_id, target, path, line, anchor, message_id, quote, body)
             select $1, conversation_id, coalesce(parent_id, id), $3, target, path, line, anchor, message_id, quote, $4
               from thread_comments where id = $2 and conversation_id = $5",
        )
        .bind(cid)
        .bind(parent)
        .bind(h.auth.user_id)
        .bind(body)
        .bind(id)
        .execute(&state.db)
        .await?
        .rows_affected();
        if done == 0 {
            return Err(AppError::NotFound("no such comment".into()));
        }
        // A reply opens the conversation again.
        sqlx::query("update thread_comments set state = 'open', updated_at = now() where id = (select parent_id from thread_comments where id = $1)").bind(cid).execute(&state.db).await?;
    } else {
        match b.target.as_deref() {
            Some("file") => {
                let path = b.path.as_deref().map(str::trim).unwrap_or("");
                let line = b.line.unwrap_or(0);
                if !path_ok(path) || line < 1 {
                    return Err(AppError::BadRequest("a file comment needs the file and a line".into()));
                }
                let text = file_text(&state, h.task.owner_id, id, path).await.ok_or_else(|| AppError::BadRequest("that file can't be read".into()))?;
                let anchor = super::anchor_of(&text, line as usize).ok_or_else(|| AppError::BadRequest("that line isn't in the file".into()))?;
                sqlx::query("insert into thread_comments (id, conversation_id, user_id, target, path, line, anchor, body) values ($1, $2, $3, 'file', $4, $5, $6, $7)")
                    .bind(cid)
                    .bind(id)
                    .bind(h.auth.user_id)
                    .bind(path)
                    .bind(line)
                    .bind(&anchor)
                    .bind(body)
                    .execute(&state.db)
                    .await?;
            }
            Some("message") => {
                let quote = b.quote.as_deref().map(str::trim).unwrap_or("");
                if quote.is_empty() || quote.len() > 1000 {
                    return Err(AppError::BadRequest("select up to 1000 characters of one message".into()));
                }
                // The words are matched with spacing ignored, since the page
                // shows the message's Markdown as text: first in the message
                // the page named, then in the task's latest messages.
                let flat = |s: &str| s.replace("\\n", " ").split_whitespace().collect::<Vec<_>>().join(" ");
                let want = flat(quote);
                let rows = sqlx::query(
                    "select id, content || ' ' || parts::text as text from messages where conversation_id = $1
                      order by (id = $2) desc, created_at desc limit 300",
                )
                .bind(id)
                .bind(b.message_id)
                .fetch_all(&state.db)
                .await?;
                let mut found = None;
                for r in &rows {
                    if flat(&r.try_get::<String, _>("text")?).contains(&want) {
                        found = Some(r.try_get::<Uuid, _>("id")?);
                        break;
                    }
                }
                let mid = found.ok_or_else(|| AppError::BadRequest("those words aren't in one message of this task".into()))?;
                sqlx::query("insert into thread_comments (id, conversation_id, user_id, target, message_id, quote, body) values ($1, $2, $3, 'message', $4, $5, $6)")
                    .bind(cid)
                    .bind(id)
                    .bind(h.auth.user_id)
                    .bind(mid)
                    .bind(quote)
                    .bind(body)
                    .execute(&state.db)
                    .await?;
            }
            _ => return Err(AppError::BadRequest("target is file or message".into())),
        }
    }
    super::record(&state.db, Some(h.task.workspace_id), id, "comment", Some(h.auth.user_id), None, json!({ "id": cid, "short": super::short(cid), "parentId": b.parent_id }), false).await?;
    Ok(Json(json!({ "id": cid, "short": super::short(cid) })))
}

#[derive(Deserialize)]
pub struct CommentPatch {
    #[serde(default)]
    state: Option<String>,
    #[serde(default)]
    body: Option<String>,
}

/// PATCH /agent/conversations/{id}/thread/comments/{cid} — resolve or
/// reopen (anyone in the thread), or change the words (their author, until
/// the agent read them).
pub async fn patch_comment(State(state): State<AppState>, headers: HeaderMap, Path((id, cid)): Path<(Uuid, Uuid)>, Json(b): Json<CommentPatch>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    if b.state.as_deref().is_some_and(|s| !matches!(s, "open" | "resolved")) {
        return Err(AppError::BadRequest("state is open or resolved".into()));
    }
    let body = match b.body.as_deref() {
        Some(t) => Some(body_ok(t)?.to_owned()),
        None => None,
    };
    let row = sqlx::query(
        "update thread_comments set state = coalesce($3, state),
                body = case when $4::text is not null and user_id = $5 and handed_run_id is null then $4 else body end, updated_at = now()
          where id = $2 and conversation_id = $1 returning state, body",
    )
    .bind(id)
    .bind(cid)
    .bind(b.state.as_deref())
    .bind(body.as_deref())
    .bind(h.auth.user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("no such comment".into()))?;
    let st: String = row.try_get("state")?;
    super::publish(&state.db, Some(h.task.workspace_id), id, "thread.comment", json!({ "id": cid, "state": st })).await;
    Ok(Json(json!({ "id": cid, "state": st, "body": row.try_get::<String, _>("body")? })))
}

// ── Review verdicts ────────────────────────────────────────────────────

#[derive(Deserialize)]
pub struct VerdictBody {
    verdict: String,
    #[serde(default)]
    note: Option<String>,
}

/// POST /agent/conversations/{id}/thread/verdict — a member approves or
/// asks for changes; a note with "changes" reaches the agent too.
pub async fn verdict(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<VerdictBody>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    if !matches!(h.role, Role::Editor | Role::Viewer) {
        return Err(AppError::Forbidden("join the thread to give a verdict".into()));
    }
    if !matches!(b.verdict.as_str(), "approve" | "changes") {
        return Err(AppError::BadRequest("verdict is approve or changes".into()));
    }
    sqlx::query("update thread_members set verdict = $3, verdict_at = now() where conversation_id = $1 and user_id = $2")
        .bind(id)
        .bind(h.auth.user_id)
        .bind(&b.verdict)
        .execute(&state.db)
        .await?;
    let note = b.note.as_deref().map(str::trim).filter(|n| !n.is_empty());
    if let Some(n) = note {
        body_ok(n)?;
    }
    super::record(&state.db, Some(h.task.workspace_id), id, "verdict", Some(h.auth.user_id), None, json!({ "verdict": b.verdict, "note": note }), false).await?;
    if let (Some(n), "changes") = (note, b.verdict.as_str()) {
        super::record(&state.db, Some(h.task.workspace_id), id, "message", Some(h.auth.user_id), None, json!({ "text": format!("Changes requested in review: {n}"), "as": "suggestion", "owner": false }), true).await?;
    }
    let me = name_of(&state, h.auth.user_id).await?;
    let title: String = sqlx::query_scalar("select title from conversations where id = $1").bind(id).fetch_one(&state.db).await?;
    let said = if b.verdict == "approve" { "approved" } else { "asked for changes on" };
    crate::http::board::notify(&state, h.task.workspace_id, h.task.owner_id, "review", Some(id), Some(h.auth.user_id), &format!("{me} {said} “{title}”."), json!([{ "label": "Open task", "say": null, "to": format!("/chat/{id}") }])).await?;
    Ok(Json(json!({ "verdict": b.verdict })))
}

// ── Steps and undo ─────────────────────────────────────────────────────

/// GET /agent/conversations/{id}/thread/steps — agent steps that changed files.
pub async fn steps(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    here(&state, &headers, id).await?;
    let rows = sqlx::query(
        "select s.id, s.run_id, s.agent_key, s.step, s.files, s.note, s.asked, s.created_at, s.undone_at, coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)) as undone_by
           from thread_steps s left join users u on u.id = s.undone_by where s.conversation_id = $1 order by s.created_at desc limit 200",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let list = rows
        .iter()
        .map(|r| {
            let key: Option<String> = r.try_get("agent_key")?;
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?, "run": r.try_get::<Uuid, _>("run_id")?, "agent": key,
                "agentName": key.as_deref().filter(|k| crate::agent::team::is_main(k)).map(|_| "lovecode"),
                "step": r.try_get::<i32, _>("step")?, "files": r.try_get::<Value, _>("files")?, "at": r.try_get::<DateTime<Utc>, _>("created_at")?,
                "note": r.try_get::<Option<String>, _>("note")?, "asked": r.try_get::<Value, _>("asked")?,
                "undoneAt": r.try_get::<Option<DateTime<Utc>>, _>("undone_at")?, "undoneBy": r.try_get::<Option<String>, _>("undone_by")?,
            }))
        })
        .collect::<AppResult<Vec<_>>>()?;
    Ok(Json(json!({ "steps": list })))
}

/// POST /agent/conversations/{id}/thread/steps/{sid}/undo — takes one agent
/// step's changes out of the worktree and keeps every later change. Only
/// while no agent works on the task.
pub async fn undo(State(state): State<AppState>, headers: HeaderMap, Path((id, sid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    perm::task(&state, &h.auth, id, TaskAccess::Edit).await?;
    if running(&state, id).await? {
        return Err(AppError::Conflict("wait for the agent to finish this step's run, or stop it, then undo".into()));
    }
    let row = sqlx::query("select prev_tree, tree, step, agent_key, undone_at from thread_steps where id = $1 and conversation_id = $2")
        .bind(sid)
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such step".into()))?;
    if row.try_get::<Option<DateTime<Utc>>, _>("undone_at")?.is_some() {
        return Err(AppError::Conflict("that step is already undone".into()));
    }
    let root = crate::http::agent::workspace_path_for(&state, &h.task.owner_id, &id, None)?;
    crate::agent::task_files::ensure(&state.db, id, &root).await.map_err(|e| AppError::Internal(e.to_string()))?;
    let files = super::undo(&root, &row.try_get::<String, _>("prev_tree")?, &row.try_get::<String, _>("tree")?)
        .await
        .map_err(AppError::Conflict)?;
    sqlx::query("update thread_steps set undone_at = now(), undone_by = $2 where id = $1").bind(sid).bind(h.auth.user_id).execute(&state.db).await?;
    crate::agent::task_files::save_soon(&state.db, id, &root);
    let list = files.join(", ");
    super::record(&state.db, Some(h.task.workspace_id), id, "step.undone", Some(h.auth.user_id), None, json!({ "step": sid, "files": files }), false).await?;
    // The agent hears of it before its next edit.
    super::record(
        &state.db,
        Some(h.task.workspace_id),
        id,
        "message",
        Some(h.auth.user_id),
        None,
        json!({ "text": format!("I undid one of your earlier steps, which changed {list}. Read those files again before you edit them, and don't redo that change unless I ask."), "as": if h.role == Role::Owner { "steer" } else { "suggestion" }, "owner": h.role == Role::Owner }),
        true,
    )
    .await?;
    audit::write(&state.db, Audit::person(h.auth.user_id, "thread.step_undone").workspace(h.task.workspace_id).target("task", id, None).after(json!({ "step": sid, "files": files })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "files": files })))
}

/// GET /agent/conversations/{id}/thread/credits — who the pull request
/// credits (people whose words or edits shaped the change, and the agents)
/// and the text its description adds.
pub async fn credits(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    let people: Vec<Value> = sqlx::query(
        "select u.id, coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)) as name from users u
          where u.id = $2
             or u.id in (select user_id from thread_events where conversation_id = $1 and kind in ('message', 'file.edited', 'suggestion.taken') and user_id is not null)
             or u.id in (select user_id from thread_comments where conversation_id = $1 and user_id is not null)
          order by (u.id = $2) desc, name",
    )
    .bind(id)
    .bind(h.task.owner_id)
    .fetch_all(&state.db)
    .await?
    .iter()
    .map(|r| Ok(json!({ "userId": r.try_get::<Uuid, _>("id")?, "name": r.try_get::<String, _>("name")? })))
    .collect::<AppResult<_>>()?;
    let agents: Vec<String> = sqlx::query_scalar("select distinct agent_key from messages where conversation_id = $1 and agent_key is not null")
        .bind(id)
        .fetch_all(&state.db)
        .await?;
    Ok(Json(json!({ "people": people, "agents": agents, "text": super::credits(&state.db, id).await })))
}

// ── Suggestions that wait for the owner ────────────────────────────────

#[derive(Deserialize)]
pub struct SuggestionBody {
    /// steer: the agent reads it (as written, or `text` edited); dismiss.
    action: String,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    reason: Option<String>,
}

/// POST /agent/conversations/{id}/thread/suggestions/{seq} — the owner lets
/// a teammate's suggestion steer, edits it first, or dismisses it (the
/// teammate sees which).
pub async fn suggestion(State(state): State<AppState>, headers: HeaderMap, Path((id, seq)): Path<(Uuid, i64)>, Json(b): Json<SuggestionBody>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    if h.role != Role::Owner {
        return Err(AppError::Forbidden("only the task's owner decides on suggestions".into()));
    }
    let next = match b.action.as_str() {
        "steer" => "suggestion.taken",
        "dismiss" => "suggestion.dismissed",
        _ => return Err(AppError::BadRequest("action is steer or dismiss".into())),
    };
    let row = sqlx::query("update thread_events set kind = $3 where conversation_id = $1 and seq = $2 and kind = 'suggestion' returning user_id, body")
        .bind(id)
        .bind(seq)
        .bind(next)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::Conflict("someone already decided on it".into()))?;
    let author: Option<Uuid> = row.try_get("user_id")?;
    let body: Value = row.try_get("body")?;
    let original = body.get("text").and_then(Value::as_str).unwrap_or("").to_owned();
    if b.action == "steer" {
        let text = match b.text.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
            Some(t) => body_ok(t)?.to_owned(),
            None => original.clone(),
        };
        let edited = text != original;
        super::record(
            &state.db,
            Some(h.task.workspace_id),
            id,
            "message",
            author,
            None,
            json!({ "text": text, "as": "steer", "owner": false, "approvedBy": h.auth.user_id, "edited": edited, "suggestion": seq }),
            true,
        )
        .await?;
    } else {
        let reason = b.reason.as_deref().map(str::trim).filter(|r| !r.is_empty()).map(|r| r.chars().take(500).collect::<String>());
        super::record(&state.db, Some(h.task.workspace_id), id, "suggestion.dismissed", Some(h.auth.user_id), None, json!({ "suggestion": seq, "author": author, "reason": reason }), false).await?;
    }
    Ok(Json(json!({ "ok": true, "action": b.action })))
}

// ── Who wrote each line, and why ───────────────────────────────────────

#[derive(Deserialize)]
pub struct BlameQuery {
    path: String,
    /// Show the file as it was after this many of its steps (replay).
    #[serde(default)]
    upto: Option<usize>,
}

/// GET /agent/conversations/{id}/thread/blame?path=&upto= — the file's lines
/// with who wrote each (an agent's step, a person, or the repository as
/// cloned), the steps that touched the file with what each said and whose
/// words it acted on, and the file as it was after `upto` steps.
pub async fn blame(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Query(q): Query<BlameQuery>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    let path = q.path.trim().trim_start_matches("./").to_owned();
    if !path_ok(&path) {
        return Err(AppError::BadRequest("which file?".into()));
    }
    let rows = sqlx::query(
        "select s.id, s.agent_key, s.prev_tree, s.tree, s.note, s.asked, s.created_at, s.undone_at
           from thread_steps s where s.conversation_id = $1 and s.files ? $2 order by s.created_at",
    )
    .bind(id)
    .bind(&path)
    .fetch_all(&state.db)
    .await?;
    let edits = sqlx::query("select user_id, created_at from thread_events where conversation_id = $1 and kind = 'file.edited' and body->>'path' = $2 order by seq")
        .bind(id)
        .bind(&path)
        .fetch_all(&state.db)
        .await?;
    let edits: Vec<(Option<Uuid>, DateTime<Utc>)> = edits.iter().map(|r| Ok((r.try_get("user_id")?, r.try_get("created_at")?))).collect::<AppResult<_>>()?;
    // The person who last saved the file in a window of time, if one did.
    let hand_between = |from: Option<DateTime<Utc>>, to: Option<DateTime<Utc>>| {
        edits.iter().rev().find(|(_, at)| from.is_none_or(|f| *at > f) && to.is_none_or(|t| *at <= t)).map(|e| e.0)
    };
    let mut steps = Vec::with_capacity(rows.len());
    let mut trees: Vec<(String, super::Hand)> = Vec::new();
    let mut prev_at: Option<DateTime<Utc>> = None;
    let upto = q.upto.unwrap_or(usize::MAX);
    for (k, r) in rows.iter().enumerate() {
        let at: DateTime<Utc> = r.try_get("created_at")?;
        let key: Option<String> = r.try_get("agent_key")?;
        steps.push(json!({
            "id": r.try_get::<Uuid, _>("id")?, "index": k + 1, "agent": key,
            "agentName": key.as_deref().filter(|k| crate::agent::team::is_main(k)).map(|_| "lovecode"),
            "note": r.try_get::<Option<String>, _>("note")?, "asked": r.try_get::<Value, _>("asked")?, "at": at,
            "undone": r.try_get::<Option<DateTime<Utc>>, _>("undone_at")?.is_some(),
        }));
        if k >= upto {
            continue;
        }
        // Between the last step and this one, a person may have changed it.
        trees.push((r.try_get("prev_tree")?, super::Hand::Person(hand_between(prev_at, Some(at)).flatten())));
        trees.push((r.try_get("tree")?, super::Hand::Step(k)));
        prev_at = Some(at);
    }
    let root = crate::http::agent::workspace_path_for(&state, &h.task.owner_id, &id, None)?;
    let mut chain = super::versions(&root, &path, true, &trees).await.unwrap_or_default();
    // Live: the file as it is now, with edits made since the last step.
    if upto >= rows.len() {
        let now = file_text(&state, h.task.owner_id, id, &path).await;
        chain.push((super::Hand::Person(hand_between(prev_at, None).flatten()), now));
    }
    let lines = super::blame(&chain);
    let names: std::collections::HashMap<Uuid, String> = sqlx::query("select id, coalesce(nullif(display_name, ''), split_part(email, '@', 1)) as name from users where id = any($1)")
        .bind(edits.iter().filter_map(|e| e.0).collect::<Vec<_>>())
        .fetch_all(&state.db)
        .await?
        .iter()
        .map(|r| Ok((r.try_get("id")?, r.try_get("name")?)))
        .collect::<AppResult<_>>()?;
    let out: Vec<Value> = lines
        .iter()
        .take(20_000)
        .map(|(text, hand)| {
            let text = text.strip_suffix('\n').unwrap_or(text);
            let text = text.strip_suffix('\r').unwrap_or(text);
            match hand {
                super::Hand::Base => json!({ "t": text }),
                super::Hand::Step(k) => json!({ "t": text, "step": k + 1 }),
                super::Hand::Person(u) => json!({ "t": text, "person": u, "name": u.and_then(|u| names.get(&u).cloned()) }),
            }
        })
        .collect();
    Ok(Json(json!({ "path": path, "lines": out, "steps": steps, "upto": q.upto.map(|u| u.min(rows.len())).unwrap_or(rows.len()) })))
}

/// POST /agent/conversations/{id}/thread/steps/{sid}/redo — brings an undone
/// step back.
pub async fn redo(State(state): State<AppState>, headers: HeaderMap, Path((id, sid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let h = here(&state, &headers, id).await?;
    perm::task(&state, &h.auth, id, TaskAccess::Edit).await?;
    if running(&state, id).await? {
        return Err(AppError::Conflict("wait for the agent to finish, or stop it, then bring the step back".into()));
    }
    let row = sqlx::query("select prev_tree, tree, undone_at from thread_steps where id = $1 and conversation_id = $2")
        .bind(sid)
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such step".into()))?;
    if row.try_get::<Option<DateTime<Utc>>, _>("undone_at")?.is_none() {
        return Err(AppError::Conflict("that step isn't undone".into()));
    }
    let root = crate::http::agent::workspace_path_for(&state, &h.task.owner_id, &id, None)?;
    let files = super::redo(&root, &row.try_get::<String, _>("prev_tree")?, &row.try_get::<String, _>("tree")?)
        .await
        .map_err(AppError::Conflict)?;
    sqlx::query("update thread_steps set undone_at = null, undone_by = null where id = $1").bind(sid).execute(&state.db).await?;
    crate::agent::task_files::save_soon(&state.db, id, &root);
    super::record(&state.db, Some(h.task.workspace_id), id, "step.redone", Some(h.auth.user_id), None, json!({ "step": sid, "files": files }), false).await?;
    super::record(
        &state.db,
        Some(h.task.workspace_id),
        id,
        "message",
        Some(h.auth.user_id),
        None,
        json!({ "text": format!("I brought back one of your earlier steps, which changed {}. Read those files again before you edit them.", files.join(", ")), "as": if h.role == Role::Owner { "steer" } else { "suggestion" }, "owner": h.role == Role::Owner }),
        true,
    )
    .await?;
    Ok(Json(json!({ "ok": true, "files": files })))
}

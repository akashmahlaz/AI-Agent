//! The design canvas's routes (agent/design.rs keeps the files):
//!
//!   GET   /agent/conversations/{id}/designs                         every design + the repo's design system
//!   POST  /agent/conversations/{id}/design-system                   scan the repository again
//!   GET   /agent/conversations/{id}/designs/{slug}                  one design with its pages and versions
//!   PATCH /agent/conversations/{id}/designs/{slug}                  artboards, tweaks, comments, the pick
//!   PUT   /agent/conversations/{id}/designs/{slug}/artboards/{aid}  save one artboard edited on the canvas
//!   POST  /agent/conversations/{id}/designs/{slug}/comments         a comment on an element
//!   POST  /agent/conversations/{id}/designs/{slug}/restore          bring back an earlier version
//!   GET   /agent/conversations/{id}/designs/{slug}/link             the design's public link, if it has one
//!   PUT   /agent/conversations/{id}/designs/{slug}/link             make it public
//!   DELETE /agent/conversations/{id}/designs/{slug}/link            stop it: the old link never works again
//!   GET   /design-links/{token}                                     the design for anyone with the link, no sign-in
//!
//! Anyone who may see the task sees its designs and may comment; changing
//! them is its starter's, like the task's files.

use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, header},
};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, TaskAccess},
};
use crate::{
    agent::{design, tools::Workspace},
    http::error::{AppError, AppResult},
    state::AppState,
};

fn bad(err: impl std::fmt::Display) -> AppError {
    AppError::BadRequest(err.to_string())
}

fn workspace(state: &AppState, owner: &Uuid, id: &Uuid) -> AppResult<Workspace> {
    let root = super::agent::workspace_path_for(state, owner, id, None)?;
    Workspace::new(root).map_err(|err| AppError::Internal(err.to_string()))
}

/// The task's workspace and the signed-in person's name.
async fn open(state: &AppState, headers: &HeaderMap, id: Uuid, access: TaskAccess) -> AppResult<(Workspace, String)> {
    let auth = super::perm::authed(state, headers).await?;
    let task = super::perm::task(state, &auth, id, access).await?;
    let ws = workspace(state, &task.owner_id, &id)?;
    let name: Option<String> = sqlx::query("select coalesce(display_name, email) as n from users where id = $1")
        .bind(auth.user_id)
        .fetch_optional(&state.db)
        .await?
        .and_then(|r| r.try_get("n").ok());
    Ok((ws, name.unwrap_or_else(|| "Someone".into())))
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> anyhow::Result<T> + Send + 'static) -> AppResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| AppError::Internal(e.to_string()))?.map_err(bad)
}

pub async fn list(State(state): State<AppState>, Path(id): Path<Uuid>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let (ws, _) = open(&state, &headers, id, TaskAccess::Read).await?;
    blocking(move || {
        let system = ws
            .resolve(design::SYSTEM_FILE)
            .ok()
            .and_then(|p| std::fs::read(p).ok())
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok());
        Ok(Json(json!({ "designs": design::list(&ws), "system": system })))
    })
    .await
}

pub async fn rescan(State(state): State<AppState>, Path(id): Path<Uuid>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let (ws, _) = open(&state, &headers, id, TaskAccess::Write).await?;
    let v = design::dispatch(&ws, "design_system", &json!({ "refresh": true })).await.map_err(bad)?;
    Ok(Json(v))
}

pub async fn get(State(state): State<AppState>, Path((id, slug)): Path<(Uuid, String)>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let (ws, _) = open(&state, &headers, id, TaskAccess::Read).await?;
    blocking(move || {
        let m = design::read_manifest(&ws, &slug)?;
        let pages: serde_json::Map<String, Value> = m
            .artboards
            .iter()
            .filter_map(|a| Some((a.id.clone(), Value::String(design::read_artboard(&ws, &slug, &a.id).ok()?))))
            .collect();
        Ok(Json(json!({ "design": m, "pages": pages, "versions": design::versions(&ws, &slug) })))
    })
    .await
}

pub async fn patch(
    State(state): State<AppState>,
    Path((id, slug)): Path<(Uuid, String)>,
    headers: HeaderMap,
    Json(body): Json<design::Patch>,
) -> AppResult<Json<Value>> {
    let (ws, who) = open(&state, &headers, id, TaskAccess::Write).await?;
    blocking(move || Ok(Json(json!({ "design": design::patch(&ws, &slug, body, &who)? })))).await
}

#[derive(Deserialize)]
pub struct Page {
    html: String,
}

pub async fn save_artboard(
    State(state): State<AppState>,
    Path((id, slug, aid)): Path<(Uuid, String, String)>,
    headers: HeaderMap,
    Json(body): Json<Page>,
) -> AppResult<Json<Value>> {
    let (ws, who) = open(&state, &headers, id, TaskAccess::Write).await?;
    blocking(move || Ok(Json(json!({ "design": design::save_artboard(&ws, &slug, &aid, &body.html, &who)? })))).await
}

#[derive(Deserialize)]
pub struct NewComment {
    artboard: String,
    #[serde(default)]
    selector: String,
    #[serde(default)]
    target: String,
    text: String,
    #[serde(default)]
    x: f64,
    #[serde(default)]
    y: f64,
    #[serde(default)]
    all: bool,
}

/// Teammates who may only see the task can still comment on its design.
pub async fn comment(
    State(state): State<AppState>,
    Path((id, slug)): Path<(Uuid, String)>,
    headers: HeaderMap,
    Json(body): Json<NewComment>,
) -> AppResult<Json<Value>> {
    let (ws, who) = open(&state, &headers, id, TaskAccess::Read).await?;
    let text = body.text.trim().to_owned();
    if text.is_empty() || text.len() > 4_000 {
        return Err(bad("a comment is 1 to 4,000 characters"));
    }
    blocking(move || {
        let mut m = design::read_manifest(&ws, &slug)?;
        if !m.artboards.iter().any(|a| a.id == body.artboard) {
            anyhow::bail!("no artboard {}", body.artboard);
        }
        let c = design::Comment {
            id: Uuid::new_v4().simple().to_string()[..12].to_owned(),
            artboard: body.artboard,
            selector: body.selector.chars().take(400).collect(),
            target: body.target.chars().take(120).collect(),
            text,
            author: who,
            at: Utc::now().to_rfc3339(),
            state: "open".into(),
            x: body.x.clamp(0.0, 1.0),
            y: body.y.clamp(0.0, 1.0),
            all: body.all,
        };
        m.comments.push(c);
        let m = design::patch(&ws, &slug, design::Patch { comments: Some(m.comments), ..Default::default() }, "comment")?;
        Ok(Json(json!({ "design": m })))
    })
    .await
}

#[derive(Deserialize)]
pub struct Restore {
    version: u32,
}

pub async fn restore(
    State(state): State<AppState>,
    Path((id, slug)): Path<(Uuid, String)>,
    headers: HeaderMap,
    Json(body): Json<Restore>,
) -> AppResult<Json<Value>> {
    let (ws, who) = open(&state, &headers, id, TaskAccess::Write).await?;
    blocking(move || Ok(Json(json!({ "design": design::restore(&ws, &slug, body.version, &who)? })))).await
}

/// The design's public link, for people who may see the task.
pub async fn link(State(state): State<AppState>, Path((id, slug)): Path<(Uuid, String)>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::Read).await?;
    let token: Option<String> =
        sqlx::query_scalar("select token from design_links where conversation_id = $1 and slug = $2").bind(id).bind(&slug).fetch_optional(&state.db).await?;
    Ok(Json(json!({ "token": token, "mine": task.is_mine() })))
}

/// Makes the design public. Only the task's starter may, and only where the
/// workspace's policy lets links leave it.
pub async fn publish(State(state): State<AppState>, Path((id, slug)): Path<(Uuid, String)>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::Write).await?;
    super::policy::may_publish(&state, &task.member, id).await?;
    let ws = workspace(&state, &task.owner_id, &id)?;
    let s = slug.clone();
    blocking(move || design::read_manifest(&ws, &s)).await?;
    let fresh = format!("{}{}", Uuid::new_v4().simple(), &Uuid::new_v4().simple().to_string()[..8]);
    // Asked for twice, the design keeps the link it has.
    let token: String = sqlx::query_scalar(
        "insert into design_links (token, conversation_id, slug, created_by) values ($1, $2, $3, $4)
         on conflict (conversation_id, slug) do update set slug = excluded.slug returning token",
    )
    .bind(&fresh)
    .bind(id)
    .bind(&slug)
    .bind(auth.user_id)
    .fetch_one(&state.db)
    .await?;
    if token == fresh {
        audit::write(&state.db, Audit::person(auth.user_id, "design.link_created").workspace(task.workspace_id).target("task", id, None).after(json!({ "design": slug })).req(&headers)).await?;
    }
    Ok(Json(json!({ "token": token, "mine": true })))
}

pub async fn unpublish(State(state): State<AppState>, Path((id, slug)): Path<(Uuid, String)>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::Write).await?;
    let gone = sqlx::query("delete from design_links where conversation_id = $1 and slug = $2").bind(id).bind(&slug).execute(&state.db).await?.rows_affected();
    if gone > 0 {
        audit::write(&state.db, Audit::person(auth.user_id, "design.link_removed").workspace(task.workspace_id).target("task", id, None).after(json!({ "design": slug })).req(&headers)).await?;
    }
    Ok(Json(json!({ "token": null, "mine": true })))
}

/// The design for anyone with its link: the screens as they are now and
/// nothing else (no brief, notes, comments, names or task). A link stops
/// working when its owner leaves or the policy closes.
pub async fn public(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<([(header::HeaderName, &'static str); 2], Json<Value>)> {
    let none = || AppError::NotFound("This design isn't shared any more.".into());
    let row = sqlx::query("select l.conversation_id, l.slug, c.user_id, c.workspace_id from design_links l join conversations c on c.id = l.conversation_id where l.token = $1")
        .bind(&token)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(none)?;
    let (id, slug, owner): (Uuid, String, Uuid) = (row.try_get("conversation_id")?, row.try_get("slug")?, row.try_get("user_id")?);
    let wid = match row.try_get::<Option<Uuid>, _>("workspace_id")? {
        Some(w) => w,
        None => perm::current_workspace(&state, owner).await?,
    };
    let member = match perm::member(&state.db, wid, owner).await {
        Ok(m) => m,
        Err(AppError::Forbidden(_)) => return Err(none()),
        Err(e) => return Err(e),
    };
    match super::policy::may_publish(&state, &member, id).await {
        Err(AppError::Forbidden(_)) => return Err(none()),
        other => other?,
    }
    let ws = workspace(&state, &owner, &id)?;
    let v = tokio::task::spawn_blocking(move || -> anyhow::Result<Value> {
        let m = design::read_manifest(&ws, &slug)?;
        let mut pages = serde_json::Map::new();
        for a in &m.artboards {
            if let Ok(html) = design::read_artboard(&ws, &slug, &a.id) {
                pages.insert(a.id.clone(), Value::String(html));
            }
        }
        let boards: Vec<Value> = m
            .artboards
            .iter()
            .map(|a| json!({ "id": a.id, "name": a.name, "device": a.device, "width": a.width, "height": a.height, "group": a.group, "links": a.links }))
            .collect();
        Ok(json!({ "title": m.title, "updatedAt": m.updated_at, "artboards": boards, "tweaks": m.tweaks, "pages": pages }))
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
    .map_err(|_| none())?;
    // Turning a link off works at once, and search engines keep out.
    Ok(([(header::CACHE_CONTROL, "no-store"), (header::HeaderName::from_static("x-robots-tag"), "noindex")], Json(v)))
}

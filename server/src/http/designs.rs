//! The design canvas's routes (agent/design.rs keeps the files):
//!
//!   GET   /agent/conversations/{id}/designs                         every design + the repo's design system
//!   POST  /agent/conversations/{id}/design-system                   scan the repository again
//!   GET   /agent/conversations/{id}/designs/{slug}                  one design with its pages and versions
//!   PATCH /agent/conversations/{id}/designs/{slug}                  artboards, tweaks, comments, the pick
//!   PUT   /agent/conversations/{id}/designs/{slug}/artboards/{aid}  save one artboard edited on the canvas
//!   POST  /agent/conversations/{id}/designs/{slug}/comments         a comment on an element
//!   POST  /agent/conversations/{id}/designs/{slug}/restore          bring back an earlier version
//!
//! Anyone who may see the task sees its designs and may comment; changing
//! them is its starter's, like the task's files.

use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::perm::TaskAccess;
use crate::{
    agent::{design, tools::Workspace},
    http::error::{AppError, AppResult},
    state::AppState,
};

fn bad(err: impl std::fmt::Display) -> AppError {
    AppError::BadRequest(err.to_string())
}

/// The task's workspace and the signed-in person's name.
async fn open(state: &AppState, headers: &HeaderMap, id: Uuid, access: TaskAccess) -> AppResult<(Workspace, String)> {
    let auth = super::perm::authed(state, headers).await?;
    let task = super::perm::task(state, &auth, id, access).await?;
    let root = super::agent::workspace_path_for(state, &task.owner_id, &id, None)?;
    let ws = Workspace::new(root).map_err(|err| AppError::Internal(err.to_string()))?;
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

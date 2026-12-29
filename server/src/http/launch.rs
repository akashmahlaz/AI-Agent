//! What stands between a project and going live: the values its code reads
//! from its environment, and which of them it has.
//!
//!   PUT /projects/{id}/secrets/{name}/shared   {on}: its live site gets the workspace's value
//!   PUT /projects/{id}/secrets/{name}/skip     {on}: it can go live without this one
//!
//! The names are found in the code (agent/hosts/needs.rs) when a run ends and
//! when Publish is opened. They are a help, never a lock: a person can always
//! publish without a value.

use std::path::Path as FsPath;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::put,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::Perm,
    projects,
};
use crate::{
    agent::hosts::needs,
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new().route("/projects/{id}/secrets/{name}/shared", put(set_shared)).route("/projects/{id}/secrets/{name}/skip", put(set_skip))
}

/// The workspace's values a project's live site gets: chosen by a person,
/// still shared with it, and not set by the project itself. $1: the project.
pub(crate) const SHARED_LIVE: &str = "select s.name, s.ciphertext from project_shared_secrets l join projects p on p.id = l.project_id join secrets s on s.workspace_id = p.workspace_id and s.name = l.name
    where p.id = $1 and secret_reaches(s, p.repo)
      and not exists (select 1 from project_secrets o where o.project_id = p.id and o.name = s.name and o.env = 'live') order by s.name";

/// Every value the project has or needs. Never a value itself.
pub(crate) async fn values(db: &PgPool, project: Uuid) -> sqlx::Result<Vec<Value>> {
    let rows = sqlx::query(
        "with p as (select * from projects where id = $1),
              need as (select n->>'name' as name, n->>'file' as file, (n->>'line')::int as line from p, jsonb_array_elements(coalesce(p.needs, '[]'::jsonb)) n),
              own as (select name, bool_or(env = 'test') as test, bool_or(env = 'live') as live, max(updated_at) as at from project_secrets where project_id = $1 group by name),
              ws as (select s.name, s.exposure = 'agents' as agents, s.updated_at, exists (select 1 from project_shared_secrets l where l.project_id = p.id and l.name = s.name) as linked from p join secrets s on s.workspace_id = p.workspace_id where secret_reaches(s, p.repo))
         select name, need.file, need.line, coalesce(own.test, false) as test, coalesce(own.live, false) as live, own.at, own.name is not null as own,
                ws.name is not null as shared, coalesce(ws.agents, false) as agents, coalesce(ws.linked, false) as linked, need.name is not null as needed,
                name = any((select needs_skipped from p)::text[]) as skipped,
                (select max(x.last_at) from secret_uses x where x.project_id = $1 and x.name = name) as used
           from need full join own using (name) full join ws using (name)
          where need.name is not null or own.name is not null or ws.linked or ws.agents
          order by name",
    )
    .bind(project)
    .fetch_all(db)
    .await?;
    Ok(rows
        .iter()
        .map(|r| {
            let is = |c: &str| r.get::<bool, _>(c);
            let live = if is("live") {
                Some("own")
            } else if is("shared") && is("linked") {
                Some("shared")
            } else {
                None
            };
            json!({
                "name": r.get::<String, _>("name"),
                "file": r.get::<Option<String>, _>("file"), "line": r.get::<Option<i32>, _>("line"),
                "test": if is("test") { Some("own") } else if is("agents") { Some("shared") } else { None },
                "live": live,
                "used": r.get::<Option<chrono::DateTime<chrono::Utc>>, _>("used"),
                "at": r.get::<Option<chrono::DateTime<chrono::Utc>>, _>("at"),
                "own": is("own"), "shared": is("shared"), "needed": is("needed"), "skipped": is("skipped"),
                // Still to do before it goes live.
                "left": live.is_none() && !is("skipped") && (is("needed") || is("test")),
            })
        })
        .collect())
}

/// Looks at the app's code and keeps what it needs.
pub(crate) async fn note(db: &PgPool, project: Uuid, root: &FsPath) -> sqlx::Result<()> {
    let root = root.to_path_buf();
    // No app in this folder says nothing about the project.
    let Some(found) = tokio::task::spawn_blocking(move || needs::of_app(&root)).await.ok().flatten() else { return Ok(()) };
    let found = json!(found);
    sqlx::query("update projects set needs = $2 where id = $1 and needs is distinct from $2").bind(project).bind(&found).execute(db).await?;
    Ok(())
}

/// The same for the project a task works on, when it has one.
pub(crate) async fn look(db: &PgPool, task: Uuid, root: &FsPath) -> sqlx::Result<()> {
    let id: Option<Uuid> = sqlx::query_scalar(
        "select p.id from conversations c join projects p on p.workspace_id = c.workspace_id and (p.conversation_id = c.id or p.repo = nullif(lower(c.repo), '')) where c.id = $1 order by p.repo is null limit 1",
    )
    .bind(task)
    .fetch_optional(db)
    .await?;
    match id {
        Some(id) => note(db, id, root).await,
        None => Ok(()),
    }
}

/// Whether the project's code was ever looked at; does it now if it wasn't
/// and one of its newest tasks still has its folder.
pub(crate) async fn looked(state: &AppState, project: Uuid, tasks: impl Iterator<Item = (Uuid, Uuid)>) -> AppResult<bool> {
    let known = "select needs is not null from projects where id = $1";
    if sqlx::query_scalar(known).bind(project).fetch_one(&state.db).await? {
        return Ok(true);
    }
    for (owner, task) in tasks {
        note(&state.db, project, &super::agent::workspace_path_for(state, &owner, &task, None)?).await?;
        if sqlx::query_scalar(known).bind(project).fetch_one(&state.db).await? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// The names that still have no live value.
pub(crate) async fn left(db: &PgPool, project: &projects::Ref, root: &FsPath) -> sqlx::Result<Vec<String>> {
    note(db, project.id, root).await?;
    Ok(values(db, project.id).await?.iter().filter(|v| v["left"] == true).filter_map(|v| v["name"].as_str().map(str::to_owned)).collect())
}

#[derive(Deserialize)]
pub struct Switch {
    pub on: bool,
}

/// PUT …/shared — only for who may handle the workspace's own secrets: a
/// site's code can show whatever it is given.
pub async fn set_shared(State(state): State<AppState>, headers: HeaderMap, Path((id, name)): Path<(Uuid, String)>, Json(b): Json<Switch>) -> AppResult<Json<Value>> {
    let (auth, m) = projects::me(&state, &headers).await?;
    projects::find(&state, &auth, &m, id).await?;
    m.require(Perm::RepoSecrets)?;
    m.require(Perm::RepoLive)?;
    let mut tx = state.db.begin().await?;
    let changed = if b.on {
        let there: bool = sqlx::query_scalar("select exists(select 1 from projects p join secrets s on s.workspace_id = p.workspace_id where p.id = $1 and s.name = $2 and secret_reaches(s, p.repo))").bind(id).bind(&name).fetch_one(&mut *tx).await?;
        if !there {
            return Err(AppError::NotFound(format!("The workspace shares no secret called {name} with this project.")));
        }
        sqlx::query("insert into project_shared_secrets (project_id, name, added_by) values ($1, $2, $3) on conflict do nothing").bind(id).bind(&name).bind(auth.user_id).execute(&mut *tx).await?
    } else {
        sqlx::query("delete from project_shared_secrets where project_id = $1 and name = $2").bind(id).bind(&name).execute(&mut *tx).await?
    };
    if changed.rows_affected() > 0 {
        let what = if b.on { "project.shared_secret_added" } else { "project.shared_secret_removed" };
        audit::write(&mut *tx, Audit::person(auth.user_id, what).workspace(m.workspace_id).target("project", id, Some(&name)).after(json!({ "name": name })).req(&headers)).await?;
    }
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

/// PUT …/skip
pub async fn set_skip(State(state): State<AppState>, headers: HeaderMap, Path((id, name)): Path<(Uuid, String)>, Json(b): Json<Switch>) -> AppResult<Json<Value>> {
    projects::secret_editor(&state, &headers, id).await?;
    if !crate::env::valid_secret_name(&name) {
        return Err(AppError::BadRequest("That isn't the name of a secret.".into()));
    }
    sqlx::query("update projects set needs_skipped = case when $3 then array_append(array_remove(needs_skipped, $2), $2) else array_remove(needs_skipped, $2) end where id = $1").bind(id).bind(&name).bind(b.on).execute(&state.db).await?;
    Ok(Json(json!({ "ok": true })))
}

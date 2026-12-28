//! Publishing an app from here (agent/hosts does the work).
//!
//!   GET    /hosts                               the hosts and which are connected
//!   PUT    /hosts/{host}                        connect: the key is checked with the host, then sealed
//!   DELETE /hosts/{host}                        forget its key; sites stay live
//!   GET    /agent/conversations/{id}/publish    what publishing this task would do, and its last deploy
//!   POST   /agent/conversations/{id}/publish    {host}
//!   PUT    /projects/{id}/hook                  {url}: a deploy hook of any other host
//!   DELETE /projects/{id}/hook

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, put},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    error::{AppError, AppResult},
    kms,
    perm::{self, Perm, TaskAccess},
    projects,
};
use crate::{
    agent::{hosts, preview},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/hosts", get(list))
        .route("/hosts/{host}", put(connect).delete(disconnect))
        .route("/agent/conversations/{id}/publish", get(show).post(publish))
        .route("/projects/{id}/hook", put(set_hook).delete(delete_hook))
}

fn internal(e: impl std::fmt::Display) -> AppError {
    AppError::Internal(e.to_string())
}

fn known(host: &str) -> AppResult<()> {
    if hosts::HOSTS.contains(&host) { Ok(()) } else { Err(AppError::NotFound("no such host".into())) }
}

/// The hosts, without anything of their keys.
async fn all(state: &AppState, workspace: Uuid) -> AppResult<Vec<Value>> {
    let rows = sqlx::query(
        "select i.provider, i.status, i.attention_reason, i.config->>'name' as name, i.connected_at, coalesce(u.display_name, u.email) as by
           from workspace_integrations i left join users u on u.id = i.connected_by where i.workspace_id = $1 and i.token_ciphertext is not null",
    )
    .bind(workspace)
    .fetch_all(&state.db)
    .await?;
    Ok(hosts::HOSTS
        .iter()
        .map(|h| {
            let r = rows.iter().find(|r| r.get::<String, _>("provider") == *h);
            json!({
                "id": h, "name": hosts::label(h), "connected": r.is_some(),
                "account": r.and_then(|r| r.get::<Option<String>, _>("name")),
                "by": r.and_then(|r| r.get::<Option<String>, _>("by")),
                "at": r.map(|r| r.get::<chrono::DateTime<chrono::Utc>, _>("connected_at")),
                "attention": r.filter(|r| r.get::<String, _>("status") == "attention").map(|r| r.get::<Option<String>, _>("attention_reason")),
            })
        })
        .collect())
}

pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require(Perm::TaskRead)?;
    Ok(Json(json!({ "hosts": all(&state, m.workspace_id).await?, "canEdit": m.is_admin() })))
}

/// The key goes to its host to be checked, then into the database sealed. It
/// is never sent back, logged, or shown to the agent.
pub async fn connect(State(state): State<AppState>, headers: HeaderMap, Path(host): Path<String>, Json(given): Json<Value>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require_admin()?;
    known(&host)?;
    let (key, name) = hosts::check(&host, &given).await.map_err(|f| {
        AppError::BadRequest(if f.key_refused() { format!("{} didn’t accept this key. Check that you copied all of it and that it hasn’t expired. ({})", hosts::label(&host), f.why) } else { f.why })
    })?;
    let sealed = kms::seal(&state.db, m.workspace_id, &key.to_string()).await.map_err(internal)?;
    sqlx::query(
        "insert into workspace_integrations (workspace_id, provider, config, token_ciphertext, connected_by) values ($1, $2, $3, $4, $5)
         on conflict (workspace_id, provider) do update set config = excluded.config, token_ciphertext = excluded.token_ciphertext, connected_by = excluded.connected_by,
           status = 'connected', attention_reason = null, connected_at = now(), updated_at = now()",
    )
    .bind(m.workspace_id)
    .bind(&host)
    .bind(json!({ "name": name }))
    .bind(sealed)
    .bind(auth.user_id)
    .execute(&state.db)
    .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "integration.connected").workspace(m.workspace_id).target_named("integration", &host).after(json!({ "account": name })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "account": name })))
}

pub async fn disconnect(State(state): State<AppState>, headers: HeaderMap, Path(host): Path<String>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require_admin()?;
    known(&host)?;
    sqlx::query("delete from workspace_integrations where workspace_id = $1 and provider = $2").bind(m.workspace_id).bind(&host).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "integration.disconnected").workspace(m.workspace_id).target_named("integration", &host).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn show(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::Read).await?;
    let root = super::agent::workspace_path_for(&state, &task.owner_id, &id, None)?;
    let app = tokio::task::spawn_blocking(move || hosts::pack::app(&root)).await.map_err(internal)?;
    let Some(p) = projects::of_task(&state.db, id).await? else { return Ok(Json(json!({ "project": null }))) };
    let deploys = hosts::recent(&state.db, p.id, 1).await.map_err(internal)?;
    let live: Vec<String> = sqlx::query_scalar("select name from project_secrets where project_id = $1 and env = 'live' order by name").bind(p.id).fetch_all(&state.db).await?;
    let missing: Vec<String> = sqlx::query_scalar("select name from project_secrets where project_id = $1 group by name having not bool_or(env = 'live') order by name").bind(p.id).fetch_all(&state.db).await?;
    let choices = hosts::choices(&state.db, p.workspace, Some(p.id)).await.map_err(internal)?;
    let used: Vec<String> = sqlx::query_scalar("select distinct host from deploys where project_id = $1").bind(p.id).fetch_all(&state.db).await?;
    Ok(Json(json!({
        "project": { "id": p.id, "name": p.name },
        "repo": p.repo,
        // Folders the runner dropped come back when it is published.
        "app": app.is_some() || !used.is_empty(),
        "builds": app.as_ref().is_some_and(|a| a.kind != hosts::pack::Kind::Plain),
        "hosts": all(&state, p.workspace).await?,
        "choices": choices,
        "used": used,
        "site": projects::site(&state.db, p.id).await?,
        "last": deploys.first(),
        "secrets": { "live": live, "missing": missing },
        "agentPublishes": !p.team,
        "canPublish": task.is_mine() && task.member.can(Perm::PrOpen),
        "canConnect": task.member.is_admin(),
    })))
}

#[derive(Deserialize)]
pub struct Publish {
    pub host: String,
}

/// The person pressed Publish. The same rules as a push to the live branch:
/// only the task's starter, the workspace's policy and sign-off, and never
/// while the agent works.
pub async fn publish(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<Publish>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::OpenPr).await?;
    let project = projects::of_task(&state.db, id).await?.ok_or_else(|| AppError::BadRequest("There is nothing to publish yet.".into()))?;
    let title: String = sqlx::query_scalar("select title from conversations where id = $1").bind(id).fetch_one(&state.db).await?;
    if let Some(repo) = &project.repo {
        perm::repo_allowed(&state, &task.member, repo).await?;
        if let Some(approval) = super::policy::may_open_pr(&state, &task.member, id, repo, &title).await? {
            return Err(AppError::Detail(StatusCode::CONFLICT, "needs_review", "This change needs a person's sign-off first. The request is in the reviewers' inbox; you can publish once they approve.".into(), json!({ "approval": approval })));
        }
    }
    let busy: bool = sqlx::query_scalar("select exists(select 1 from runs where conversation_id = $1 and status in ('queued', 'running'))").bind(id).fetch_one(&state.db).await?;
    if busy {
        return Err(AppError::Conflict("The agent is still working on this task. Publish once it has finished.".into()));
    }
    if !hosts::choices(&state.db, project.workspace, Some(project.id)).await.map_err(internal)?.contains(&b.host) {
        return Err(AppError::BadRequest("Connect this host first.".into()));
    }
    let root = super::agent::workspace_path_for(&state, &task.owner_id, &id, None)?;
    crate::agent::task_files::ensure(&state.db, id, &root).await.map_err(internal)?;
    let policy = super::policy::install_hosts(&state, &task.member).await?;
    let installs = preview::install_hosts(&state.db, project.workspace, project.repo.as_deref(), policy.as_deref()).await.map_err(internal)?;
    let (workspace, project_id, name) = (project.workspace, project.id, project.name.clone());
    let deploy = hosts::start(hosts::Start { db: state.db.clone(), project, task: id, user: auth.user_id, by_agent: false, host: b.host.clone(), title, root, installs })
        .await
        .map_err(|e| AppError::BadRequest(e.to_string()))?;
    audit::write(&state.db, Audit::person(auth.user_id, "project.published").workspace(workspace).target("project", project_id, Some(&name)).after(json!({ "host": hosts::label(&b.host) })).req(&headers)).await?;
    Ok(Json(hosts::one(&state.db, deploy).await.map_err(internal)?))
}

#[derive(Deserialize)]
pub struct Hook {
    pub url: String,
}

pub async fn set_hook(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<Hook>) -> AppResult<Json<Value>> {
    let (auth, m) = projects::secret_editor(&state, &headers, id).await?;
    hosts::set_hook(&state.db, m.workspace_id, id, Some(b.url.trim())).await.map_err(|e| AppError::BadRequest(e.to_string()))?;
    audit::write(&state.db, Audit::person(auth.user_id, "project.hook_set").workspace(m.workspace_id).target("project", id, None).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn delete_hook(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, m) = projects::secret_editor(&state, &headers, id).await?;
    hosts::set_hook(&state.db, m.workspace_id, id, None).await.map_err(internal)?;
    audit::write(&state.db, Audit::person(auth.user_id, "project.hook_deleted").workspace(m.workspace_id).target("project", id, None).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

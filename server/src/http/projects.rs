//! Projects: one app's tasks, deploys, secrets and connections together.
//!
//!   GET    /projects                       the workspace's projects
//!   GET    /projects/{id}                  one project's page
//!   PATCH  /projects/{id}                  {name}
//!   GET    /projects/{id}/deploys          its deploys, as its host reported them to GitHub
//!   PUT    /projects/{id}/secrets/{name}   {test?, live?} encrypted at once, never readable again
//!   DELETE /projects/{id}/secrets/{name}
//!
//! Nobody makes a project: every repository the workspace works in is one,
//! and so is every task that wrote code without a repository. When that code
//! is put on GitHub the project keeps its name and secrets (`moved_to_repo`).

use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{get, put},
};
use futures::future::join_all;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row, postgres::PgRow};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    github_app,
    perm::{self, Member, Perm},
    ship,
};
use crate::{
    agent::{github, hosts, net_guard},
    http::error::{AppError, AppResult},
    state::AppState,
};

type When = chrono::DateTime<chrono::Utc>;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/projects", get(list))
        .route("/projects/{id}", get(home).patch(rename))
        .route("/projects/{id}/deploys", get(deploys))
        .route("/projects/{id}/secrets/{name}", put(set_secret).delete(delete_secret))
}

pub(super) async fn me(state: &AppState, headers: &HeaderMap) -> AppResult<(perm::Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::current(state, &auth).await?;
    m.require(Perm::TaskRead)?;
    Ok((auth, m))
}

/// "acme/todo-app" → "todo-app".
fn short(repo: &str) -> &str {
    repo.rsplit('/').next().unwrap_or(repo)
}

/// Every repository, and every task with code of its own, has its project.
/// A design alone isn't an app yet.
async fn sync(state: &AppState, m: &Member) -> AppResult<Vec<String>> {
    let repos = super::repos::connected(state, m).await?;
    let ids: Vec<Uuid> = repos.iter().map(|_| Uuid::now_v7()).collect();
    let names: Vec<&str> = repos.iter().map(|r| short(r)).collect();
    sqlx::query("insert into projects (id, workspace_id, name, repo) select i, $1, n, r from unnest($2::uuid[], $3::text[], $4::text[]) t(i, n, r) on conflict do nothing")
        .bind(m.workspace_id)
        .bind(&ids)
        .bind(&names)
        .bind(&repos)
        .execute(&state.db)
        .await?;
    sqlx::query(
        "insert into projects (id, workspace_id, name, conversation_id)
         select gen_random_uuid(), c.workspace_id, left(c.title, 80), c.id from conversations c
          where c.workspace_id = $1 and c.user_id = $2 and coalesce(c.repo, '') = ''
            and exists (select 1 from task_files f where f.conversation_id = c.id and f.path not like '.lovecode/%')
         on conflict do nothing",
    )
    .bind(m.workspace_id)
    .bind(m.user_id)
    .execute(&state.db)
    .await?;
    Ok(repos)
}

pub(super) struct Project {
    name: String,
    pub(super) repo: Option<String>,
    task: Option<Uuid>,
    /// The project is a task of the person asking.
    mine: bool,
    site: Value,
}

impl Project {
    pub(super) fn can_edit(&self, m: &Member, p: Perm) -> bool {
        m.can(p) || (self.mine && m.can(Perm::TaskStart))
    }
}

fn site_of(r: &PgRow) -> Value {
    match (r.get::<Option<String>, _>("site_url"), r.get::<Option<String>, _>("site_host")) {
        (None, None) => Value::Null,
        (url, host) => json!({ "url": url, "host": host }),
    }
}

/// A project the person may see: a repository's, as its own page is; a
/// task's, for whoever may read the task.
pub(super) async fn find(state: &AppState, auth: &perm::Authed, m: &Member, id: Uuid) -> AppResult<Project> {
    let none = || AppError::NotFound("no such project".into());
    let r = sqlx::query("select * from projects where id = $1 and workspace_id = $2").bind(id).bind(m.workspace_id).fetch_optional(&state.db).await?.ok_or_else(none)?;
    let repo: Option<String> = r.get("repo");
    let task: Option<Uuid> = r.get("conversation_id");
    let mine = match (&repo, task) {
        (Some(repo), _) => {
            if !super::repos::connected(state, m).await?.contains(repo) {
                return Err(none());
            }
            false
        }
        (None, Some(t)) => perm::task(state, auth, t, perm::TaskAccess::Read).await.map_err(|_| none())?.is_mine(),
        (None, None) => return Err(none()),
    };
    Ok(Project { name: r.get("name"), repo, task, mine, site: site_of(&r) })
}

/// GET /projects — the newest work first.
pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    let repos = sync(&state, &m).await?;
    // The first message isn't a name.
    let raw: Vec<(Uuid, String)> = sqlx::query_as("select p.id, c.title from projects p join conversations c on c.id = p.conversation_id where p.workspace_id = $1 and c.user_id = $2 and p.repo is null and p.name = left(c.title, 80)").bind(m.workspace_id).bind(auth.user_id).fetch_all(&state.db).await?;
    let short: Vec<(Uuid, String)> = raw.into_iter().map(|(id, t)| (id, hosts::naming::of_request(&t), t)).filter(|(_, s, t)| s != t).map(|(id, s, _)| (id, s)).collect();
    if !short.is_empty() {
        let (ids, names): (Vec<Uuid>, Vec<String>) = short.into_iter().unzip();
        sqlx::query("update projects p set name = n.name from unnest($1::uuid[], $2::text[]) n(id, name) where p.id = n.id").bind(&ids).bind(&names).execute(&state.db).await?;
    }
    let rows = sqlx::query(
        "select p.*, t.n, t.busy, t.ready, t.title as last_title, coalesce(t.at, p.created_at) as at
           from projects p
           left join lateral (
             select count(*) as n, count(*) filter (where c.task_state in ('running', 'needs_you')) as busy,
                    count(*) filter (where c.task_state = 'ready_for_review') as ready,
                    max(c.updated_at) as at, (array_agg(c.title order by c.updated_at desc))[1] as title
               from conversations c
              where c.id = p.conversation_id or (p.repo is not null and c.workspace_id = p.workspace_id and lower(c.repo) = p.repo)
           ) t on true
          where p.workspace_id = $1
            and (p.repo = any($2) or exists (select 1 from conversations c where c.id = p.conversation_id and (c.user_id = $3 or $4)))
          order by at desc",
    )
    .bind(m.workspace_id)
    .bind(&repos)
    .bind(auth.user_id)
    .bind(m.can(Perm::TaskAll))
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({ "projects": rows.iter().map(|r| json!({
        "id": r.get::<Uuid, _>("id"), "name": r.get::<String, _>("name"), "repo": r.get::<Option<String>, _>("repo"), "task": r.get::<Option<Uuid>, _>("conversation_id"),
        "tasks": r.get::<i64, _>("n"), "busy": r.get::<i64, _>("busy"), "ready": r.get::<i64, _>("ready"),
        "last": r.get::<Option<String>, _>("last_title"), "at": r.get::<When, _>("at"), "site": site_of(r),
    })).collect::<Vec<_>>() })))
}

/// GET /projects/{id} — all that is known here, without asking GitHub.
pub async fn home(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    let p = find(&state, &auth, &m, id).await?;
    let db = &state.db;
    let tasks = sqlx::query(
        "select c.id, c.title, c.task_state, c.diff_added, c.diff_removed, c.updated_at, c.pr_number, c.shipped_sha, c.user_id, coalesce(u.display_name, u.email) as who
           from conversations c join users u on u.id = c.user_id
          where c.id = $1 or ($2::text is not null and c.workspace_id = $3 and lower(c.repo) = $2) order by c.updated_at desc limit 50",
    )
    .bind(p.task)
    .bind(&p.repo)
    .bind(m.workspace_id)
    .fetch_all(db)
    .await?;
    let looked = super::launch::looked(&state, id, tasks.iter().take(3).map(|r| (r.get("user_id"), r.get("id")))).await?;
    let own = sqlx::query(
        "select name, bool_or(env = 'test') as test, bool_or(env = 'live') as live, max(updated_at) as at from project_secrets where project_id = $1 group by name order by name",
    )
    .bind(id)
    .fetch_all(db)
    .await?;
    // The workspace's shared secrets that its agents get too.
    let shared: Vec<String> = sqlx::query_scalar(
        "select s.name from secrets s join projects p on p.id = $1 where s.workspace_id = p.workspace_id and s.exposure = 'agents' and secret_reaches(s, p.repo)
           and not exists (select 1 from project_secrets o where o.project_id = p.id and o.name = s.name and o.env = 'test') order by s.name",
    )
    .bind(id)
    .fetch_all(db)
    .await?;
    let env: Option<String> = sqlx::query_scalar("select status from environments where workspace_id = $1 and repo = $2").bind(m.workspace_id).bind(&p.repo).fetch_optional(db).await?;
    let runner: Option<String> = sqlx::query_scalar("select mode from runner_placement where workspace_id = $1 and repo = $2").bind(m.workspace_id).bind(&p.repo).fetch_optional(db).await?;
    let can_start = m.can(Perm::TaskStart)
        && match &p.repo {
            Some(r) => perm::repo_in(&perm::allowed_repos(&state, &m).await?, r),
            None => p.mine,
        };
    Ok(Json(json!({
        "id": id, "name": p.name, "repo": p.repo, "task": p.task, "site": p.site,
        "tasks": tasks.iter().map(|r| json!({
            "id": r.get::<Uuid, _>("id"), "title": r.get::<String, _>("title"), "state": r.get::<String, _>("task_state"), "who": r.get::<String, _>("who"),
            "mine": r.get::<Uuid, _>("user_id") == auth.user_id, "added": r.get::<i32, _>("diff_added"), "removed": r.get::<i32, _>("diff_removed"),
            "at": r.get::<When, _>("updated_at"), "pr": r.get::<Option<i32>, _>("pr_number"), "pushed": r.get::<Option<String>, _>("shipped_sha").is_some(),
        })).collect::<Vec<_>>(),
        "secrets": own.iter().map(|r| json!({ "name": r.get::<String, _>("name"), "test": r.get::<bool, _>("test"), "live": r.get::<bool, _>("live"), "at": r.get::<When, _>("at") })).collect::<Vec<_>>(),
        "shared": shared,
        "values": super::launch::values(db, id).await?,
        "looked": looked,
        "canShare": m.can(Perm::RepoSecrets) && m.can(Perm::RepoLive),
        "canLive": p.can_edit(&m, Perm::RepoLive),
        "environment": env.unwrap_or_else(|| "none".into()),
        "runner": runner.unwrap_or_else(|| "cloud".into()),
        "hosts": hosts::choices(db, m.workspace_id, Some(id)).await.map_err(|e| AppError::Internal(e.to_string()))?,
        "canStart": can_start,
        "canRename": p.can_edit(&m, Perm::RepoEnv),
        "canSecrets": p.can_edit(&m, Perm::RepoSecrets),
    })))
}

#[derive(Deserialize)]
pub struct Rename {
    pub name: String,
}

pub async fn rename(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<Rename>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    let p = find(&state, &auth, &m, id).await?;
    if !p.can_edit(&m, Perm::RepoEnv) {
        m.require(Perm::RepoEnv)?;
    }
    let name = b.name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(AppError::BadRequest("A project's name has 1 to 80 characters.".into()));
    }
    sqlx::query("update projects set name = $2 where id = $1").bind(id).bind(name).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "project.renamed").workspace(m.workspace_id).target("project", id, Some(name)).before(json!({ "name": p.name })).after(json!({ "name": name })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "name": name })))
}

/// GET /projects/{id}/deploys — the ones made here, and the ones the hosts
/// that build from the repository report to GitHub, the newest first.
pub async fn deploys(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    let p = find(&state, &auth, &m, id).await?;
    let mut ours = hosts::recent(&state.db, id, 12).await.map_err(|e| AppError::Internal(e.to_string()))?;
    for d in &mut ours {
        d["production"] = json!(true);
        if d["state"] == "building" {
            d["state"] = json!("pending");
        }
    }
    let mut out = from_github(&state, &auth, &m, &p).await?;
    let when = |d: &Value| d["at"].as_str().and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok());
    let theirs = out["deploys"].as_array().cloned().unwrap_or_default();
    let went_live = |list: &[Value]| list.iter().filter(|d| d["production"] == true && d["state"] == "live").filter_map(when).max();
    // The site is where it went live last.
    if let Some(d) = ours.iter().find(|d| d["state"] == "live").filter(|_| went_live(&ours) > went_live(&theirs)) {
        let url = hosts::domains::front(&state.db, id, d["hostId"].as_str().unwrap_or_default(), d["accountId"].as_str().and_then(|a| a.parse().ok()), d["url"].as_str().unwrap_or_default()).await?;
        out["site"] = json!({ "url": url, "host": d["host"] });
    }
    if out["site"] != p.site && !out["site"].is_null() {
        sqlx::query("update projects set site_url = $2, site_host = $3 where id = $1").bind(id).bind(out["site"]["url"].as_str()).bind(out["site"]["host"].as_str()).execute(&state.db).await?;
    }
    // Only the last that went live on a host is what it serves now.
    let mut seen: Vec<Value> = Vec::new();
    for d in ours.iter_mut().filter(|d| d["state"] == "live") {
        if seen.contains(&d["host"]) {
            d["state"] = json!("replaced");
        } else {
            seen.push(d["host"].clone());
        }
    }
    ours.extend(theirs);
    ours.sort_by_key(|d| std::cmp::Reverse(when(d)));
    out["deploys"] = json!(ours);
    Ok(Json(out))
}

async fn from_github(state: &AppState, auth: &perm::Authed, m: &Member, p: &Project) -> AppResult<Value> {
    let empty = |why: &str| Ok(json!({ "deploys": [], "site": p.site, "why": why }));
    let Some(repo) = &p.repo else { return empty("no_repo") };
    let Ok(Some(token)) = github_app::token_for_repo(state, auth.user_id, repo).await else { return empty("connect_github") };
    let http = net_guard::client();
    let ask = async {
        let (list, commits) = tokio::join!(github::deployments(http, &token, repo), github::commits(http, &token, repo));
        let list: Vec<Value> = list.ok()?.as_array()?.iter().take(12).cloned().collect();
        let status = join_all(list.iter().map(|d| github::deployment_status(http, &token, repo, d["id"].as_u64().unwrap_or(0)))).await;
        Some((list, status, commits.unwrap_or(Value::Null)))
    };
    let Some((list, status, commits)) = tokio::time::timeout(Duration::from_secs(12), ask).await.ok().flatten() else { return empty("github") };
    // Which task a deploy came from.
    let shas: Vec<&str> = list.iter().filter_map(|d| d["sha"].as_str()).collect();
    let from = sqlx::query("select id, title, shipped_sha from conversations where workspace_id = $1 and lower(repo) = $2 and shipped_sha = any($3)").bind(m.workspace_id).bind(repo).bind(&shas).fetch_all(&state.db).await?;
    let said = |sha: &str| commits.as_array()?.iter().find(|c| c["sha"] == sha)?.pointer("/commit/message")?.as_str()?.lines().next().map(str::to_owned);
    let mut live = false;
    let mut site = Value::Null;
    let out: Vec<Value> = list
        .iter()
        .zip(&status)
        .map(|(d, s)| {
            let s = s.as_ref().map(|s| s[0].clone()).unwrap_or(Value::Null);
            let sha = d["sha"].as_str().unwrap_or_default();
            let task = from.iter().find(|r| r.get::<Option<String>, _>("shipped_sha").as_deref() == Some(sha));
            let (production, mut st) = (ship::is_production(d), ship::deploy_state(s["state"].as_str().unwrap_or("pending")));
            // Newest first: only the first that went live is the site now.
            if production && st == "live" {
                if live {
                    st = "replaced";
                } else {
                    site = json!({ "url": ship::web(&s["environment_url"]), "host": ship::host_of(d) });
                }
                live = true;
            }
            json!({
                "sha": sha, "title": said(sha).or_else(|| task.map(|t| t.get("title"))).unwrap_or_else(|| sha.chars().take(7).collect()),
                "state": st, "production": production, "host": ship::host_of(d), "url": ship::web(&s["environment_url"]), "log": ship::web(&s["log_url"]),
                "at": d["created_at"], "task": task.map(|t| t.get::<Uuid, _>("id")), "commit": format!("https://github.com/{repo}/commit/{sha}"),
            })
        })
        .collect();
    Ok(json!({ "deploys": out, "site": if site.is_null() { p.site.clone() } else { site }, "why": null }))
}

#[derive(Deserialize)]
pub struct SecretBody {
    #[serde(default)]
    pub test: Option<String>,
    #[serde(default)]
    pub live: Option<String>,
}

pub(super) async fn secret_editor(state: &AppState, headers: &HeaderMap, id: Uuid) -> AppResult<(perm::Authed, Member)> {
    editor(state, headers, id, &[Perm::RepoSecrets]).await
}

/// Someone who may do all of this in the project.
async fn editor(state: &AppState, headers: &HeaderMap, id: Uuid, needs: &[Perm]) -> AppResult<(perm::Authed, Member)> {
    let (auth, m) = me(state, headers).await?;
    let p = find(state, &auth, &m, id).await?;
    for need in needs {
        if !p.can_edit(&m, *need) {
            if *need == Perm::RepoLive && !m.can(*need) {
                return Err(AppError::Forbidden("Your role here changes test values only, not the live ones.".into()));
            }
            m.require(*need)?;
        }
    }
    Ok((auth, m))
}

/// Someone who may see the project.
pub(super) async fn seen(state: &AppState, headers: &HeaderMap, id: Uuid) -> AppResult<(perm::Authed, Member)> {
    editor(state, headers, id, &[]).await
}

/// The permission each kind of value takes: test ones are for the agents,
/// live ones for the site people use.
fn needed(env: &str) -> Perm {
    if env == "live" { Perm::RepoLive } else { Perm::RepoSecrets }
}

/// A project's repository, for someone who may see it.
pub(super) async fn repo_of(state: &AppState, headers: &HeaderMap, id: Uuid) -> AppResult<(perm::Authed, Member, Option<String>)> {
    let (auth, m) = me(state, headers).await?;
    let repo = find(state, &auth, &m, id).await?.repo;
    Ok((auth, m, repo))
}

/// Someone who may see the project; says whether they may change it.
pub(super) async fn reader(state: &AppState, headers: &HeaderMap, id: Uuid) -> AppResult<bool> {
    let (auth, m) = me(state, headers).await?;
    Ok(find(state, &auth, &m, id).await?.can_edit(&m, Perm::RepoSecrets))
}

/// A value left out stays as it is.
pub async fn set_secret(State(state): State<AppState>, headers: HeaderMap, Path((id, name)): Path<(Uuid, String)>, Json(b): Json<SecretBody>) -> AppResult<Json<Value>> {
    let given: Vec<Perm> = [("test", &b.test), ("live", &b.live)].into_iter().filter(|(_, v)| v.as_ref().is_some_and(|v| !v.is_empty())).map(|(e, _)| needed(e)).collect();
    let (auth, m) = editor(&state, &headers, id, &given).await?;
    if !crate::env::valid_secret_name(&name) {
        return Err(AppError::BadRequest("Start with a letter, then use capital letters, numbers and underscores.".into()));
    }
    let values: Vec<(&str, &String)> = [("test", &b.test), ("live", &b.live)].into_iter().filter_map(|(e, v)| v.as_ref().filter(|v| !v.is_empty()).map(|v| (e, v))).collect();
    if values.is_empty() {
        return Err(AppError::BadRequest("Paste a value to store.".into()));
    }
    if values.iter().any(|(_, v)| v.len() > 32 * 1024) {
        return Err(AppError::BadRequest("A secret holds at most 32 KB.".into()));
    }
    let mut sealed = Vec::new();
    for (env, v) in &values {
        sealed.push((*env, super::kms::seal(&state.db, m.workspace_id, v).await.map_err(|e| AppError::Internal(e.to_string()))?));
    }
    let mut tx = state.db.begin().await?;
    for (env, v) in &sealed {
        sqlx::query(
            "insert into project_secrets (id, workspace_id, project_id, name, env, ciphertext, updated_by) values ($1, $2, $3, $4, $5, $6, $7)
             on conflict (project_id, name, env) do update set ciphertext = excluded.ciphertext, updated_by = excluded.updated_by, updated_at = now()",
        )
        .bind(Uuid::now_v7())
        .bind(m.workspace_id)
        .bind(id)
        .bind(&name)
        .bind(env)
        .bind(v)
        .bind(auth.user_id)
        .execute(&mut *tx)
        .await?;
    }
    let set: Vec<&str> = sealed.iter().map(|s| s.0).collect();
    audit::write(&mut *tx, Audit::person(auth.user_id, "project.secret_set").workspace(m.workspace_id).target("project", id, Some(&name)).after(json!({ "name": name, "set": set })).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn delete_secret(State(state): State<AppState>, headers: HeaderMap, Path((id, name)): Path<(Uuid, String)>) -> AppResult<Json<Value>> {
    let (auth, m) = seen(&state, &headers, id).await?;
    let mut tx = state.db.begin().await?;
    let gone: Vec<String> = sqlx::query_scalar("delete from project_secrets where project_id = $1 and name = $2 returning env").bind(id).bind(&name).fetch_all(&mut *tx).await?;
    // Nothing is gone unless they may change every value it had.
    editor(&state, &headers, id, &gone.iter().map(|e| needed(e)).collect::<Vec<_>>()).await?;
    if gone.is_empty() {
        return Err(AppError::NotFound(format!("no secret called {name}")));
    }
    audit::write(&mut *tx, Audit::person(auth.user_id, "project.secret_deleted").workspace(m.workspace_id).target("project", id, Some(&name)).before(json!({ "name": name })).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

/// A project, for publishing it.
#[derive(Debug, Clone)]
pub struct Ref {
    pub id: Uuid,
    pub workspace: Uuid,
    pub name: String,
    pub repo: Option<String>,
    /// In a team's workspace: people publish there, not the agent.
    pub team: bool,
}

/// The project a task works on, made when there is none yet. None: the task
/// has neither a repository nor a workspace.
pub async fn of_task(db: &PgPool, task: Uuid) -> sqlx::Result<Option<Ref>> {
    sqlx::query(
        "insert into projects (id, workspace_id, name, repo, conversation_id)
         select gen_random_uuid(), c.workspace_id, case when r.repo is null then left(c.title, 80) else split_part(r.repo, '/', 2) end, r.repo, case when r.repo is null then c.id end
           from conversations c, lateral (select nullif(lower(c.repo), '') as repo) r where c.id = $1 and c.workspace_id is not null
         on conflict do nothing",
    )
    .bind(task)
    .execute(db)
    .await?;
    let row = sqlx::query(
        "select p.id, p.workspace_id, p.name, p.repo, w.kind = 'team' as team from conversations c
           join projects p on p.workspace_id = c.workspace_id and (p.conversation_id = c.id or p.repo = nullif(lower(c.repo), ''))
           join workspaces w on w.id = p.workspace_id
          where c.id = $1 order by p.repo is null limit 1",
    )
    .bind(task)
    .fetch_optional(db)
    .await?;
    Ok(row.map(|r| Ref { id: r.get("id"), workspace: r.get("workspace_id"), name: r.get("name"), repo: r.get("repo"), team: r.get("team") }))
}

/// What to call a project: the name somebody gave it or, while it still has
/// the first message for a name, what the app calls itself.
pub async fn better_name(db: &PgPool, p: &Ref, root: &std::path::Path) -> sqlx::Result<String> {
    let title: Option<String> = sqlx::query_scalar("select c.title from projects p join conversations c on c.id = p.conversation_id where p.id = $1 and p.repo is null").bind(p.id).fetch_optional(db).await?;
    let Some(title) = title else { return Ok(p.name.clone()) };
    let short = hosts::naming::of_request(&title);
    if p.name != title.chars().take(80).collect::<String>() && p.name != short {
        return Ok(p.name.clone());
    }
    let root = root.to_path_buf();
    Ok(tokio::task::spawn_blocking(move || hosts::naming::of_app(&root)).await.ok().flatten().unwrap_or(short))
}

/// Gives the project its name before it goes live.
pub async fn settle_name(db: &PgPool, p: &Ref, root: &std::path::Path, given: Option<&str>) -> sqlx::Result<String> {
    let name = match given.map(str::trim).filter(|n| !n.is_empty()) {
        Some(n) => n.chars().take(80).collect(),
        None => better_name(db, p, root).await?,
    };
    if name != p.name {
        sqlx::query("update projects set name = $2 where id = $1").bind(p.id).bind(&name).execute(db).await?;
    }
    Ok(name)
}

/// Where a project is live, as last seen.
pub async fn site(db: &PgPool, id: Uuid) -> sqlx::Result<Value> {
    Ok(site_of(&sqlx::query("select site_url, site_host from projects where id = $1").bind(id).fetch_one(db).await?))
}

/// A task's code went to a repository: its project is the repository's now,
/// with the same name and secrets.
pub async fn moved_to_repo(db: &PgPool, task: Uuid, repo: &str) -> sqlx::Result<()> {
    let repo = repo.to_ascii_lowercase();
    let mut tx = db.begin().await?;
    // The empty repository may have been connected, and so listed, before.
    sqlx::query(
        "insert into project_secrets (id, workspace_id, project_id, name, env, ciphertext, updated_by, updated_at)
         select gen_random_uuid(), s.workspace_id, s.project_id, s.name, s.env, s.ciphertext, s.updated_by, s.updated_at from (
           select a.id as project_id, o.workspace_id, o.name, o.env, o.ciphertext, o.updated_by, o.updated_at
             from projects a join projects b on b.workspace_id = a.workspace_id and b.repo = $2 join project_secrets o on o.project_id = b.id where a.conversation_id = $1) s
         on conflict do nothing",
    )
    .bind(task)
    .bind(&repo)
    .execute(&mut *tx)
    .await?;
    sqlx::query("insert into project_shared_secrets (project_id, name, added_by) select a.id, l.name, l.added_by from projects a join projects b on b.workspace_id = a.workspace_id and b.repo = $2 join project_shared_secrets l on l.project_id = b.id where a.conversation_id = $1 on conflict do nothing").bind(task).bind(&repo).execute(&mut *tx).await?;
    sqlx::query("delete from projects b using projects a where a.conversation_id = $1 and b.workspace_id = a.workspace_id and b.repo = $2").bind(task).bind(&repo).execute(&mut *tx).await?;
    sqlx::query("update projects set repo = $2, conversation_id = null where conversation_id = $1").bind(task).bind(&repo).execute(&mut *tx).await?;
    tx.commit().await
}

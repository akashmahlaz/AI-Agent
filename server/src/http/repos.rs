//! Repositories (repos.html): every repository the agents can work in, who
//! can start tasks there, its environment's health, its tasks and pull
//! requests, and asks for access with their answers.
//!
//!   GET    /repos                                   connected and not-yet-connected repositories
//!   POST   /repos                                   {repo, groups} connect one (owners and admins)
//!   GET    /repos/{owner}/{name}                    one repository's home
//!   DELETE /repos/{owner}/{name}                    disconnect it (its running tasks stop)
//!   POST   /repos/{owner}/{name}/access-requests    {why} ask to start tasks there
//!   DELETE /access-requests/{id}                    withdraw it
//!   POST   /access-requests/{id}/approve            {days} a time-limited grant (admins, or a lead of its groups)
//!   POST   /access-requests/{id}/decline

use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{delete, get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Kind, Member, Perm},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/repos", get(list).post(connect))
        .route("/repos/{owner}/{name}", get(home).delete(disconnect))
        .route("/repos/{owner}/{name}/access-requests", post(ask))
        .route("/access-requests/{id}", delete(withdraw))
        .route("/access-requests/{id}/approve", post(approve))
        .route("/access-requests/{id}/decline", post(decline))
}

async fn me(state: &AppState, headers: &HeaderMap) -> AppResult<(perm::Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::current(state, &auth).await?;
    Ok((auth, m))
}

/// The repositories the workspace works in (lower-case owner/name).
pub(super) async fn connected(state: &AppState, m: &Member) -> AppResult<Vec<String>> {
    Ok(sqlx::query_scalar(
        "select repo from (select lower(repo) as repo from workspace_repos where workspace_id = $1
           union select lower(gr.repo) from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = $1
           union select repo from environments where workspace_id = $1 and $2
           union select lower(repo) from conversations where workspace_id = $1 and repo is not null and repo <> '' and $2) x order by repo",
    )
    .bind(m.workspace_id)
    .bind(m.kind == Kind::Personal)
    .fetch_all(&state.db)
    .await?)
}

fn review_rule(rules: &Value) -> &'static str {
    match rules.get("review") {
        Some(Value::Bool(false)) => "none",
        Some(Value::String(s)) if ["one", "lead", "two", "none"].contains(&s.as_str()) => match s.as_str() {
            "lead" => "lead",
            "two" => "two",
            "none" => "none",
            _ => "one",
        },
        _ => "one",
    }
}

/// GET /repos
pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::TaskRead)?;
    let db = &state.db;
    let repos = connected(&state, &m).await?;
    let groups = sqlx::query(
        "select lower(gr.repo) as repo, g.id, g.name, g.colour, coalesce(l.display_name, l.email) as lead
           from group_repos gr join groups g on g.id = gr.group_id left join users l on l.id = g.lead_id where g.workspace_id = $1 order by g.name",
    )
        .bind(m.workspace_id)
        .fetch_all(db)
        .await?;
    let envs = sqlx::query(
        "select e.repo, e.status, (select started_at from setup_runs r where r.workspace_id = e.workspace_id and r.repo = e.repo and r.status <> 'running' order by started_at desc limit 1) as at,
                (select failed_host from setup_runs r where r.workspace_id = e.workspace_id and r.repo = e.repo and r.status <> 'running' order by started_at desc limit 1) as host
           from environments e where e.workspace_id = $1",
    )
    .bind(m.workspace_id)
    .fetch_all(db)
    .await?;
    let days = sqlx::query(
        "select lower(repo) as repo, (current_date - created_at::date) as ago, count(*) as n from conversations
          where workspace_id = $1 and repo is not null and created_at > now() - interval '30 days' group by 1, 2",
    )
    .bind(m.workspace_id)
    .fetch_all(db)
    .await?;
    let month = sqlx::query("select lower(repo) as repo, count(*) as n from conversations where workspace_id = $1 and repo is not null and created_at >= date_trunc('month', now()) group by 1")
        .bind(m.workspace_id)
        .fetch_all(db)
        .await?;
    let last = sqlx::query("select distinct on (lower(repo)) lower(repo) as repo, title, updated_at from conversations where workspace_id = $1 and repo is not null order by lower(repo), updated_at desc")
        .bind(m.workspace_id)
        .fetch_all(db)
        .await?;
    let mine = sqlx::query("select repo from access_requests where workspace_id = $1 and user_id = $2 and state = 'pending'").bind(m.workspace_id).bind(auth.user_id).fetch_all(db).await?;
    let rules: Value = sqlx::query_scalar("select rules from workspaces where id = $1").bind(m.workspace_id).fetch_one(db).await?;
    let allowed = perm::allowed_repos(&state, &m).await?;
    // What the GitHub App can see but the workspace hasn't connected.
    let (seen, gh_error) = match super::github_app::repos(&state, auth.user_id).await {
        Ok(v) => (v["repos"].as_array().cloned().unwrap_or_default(), false),
        Err(_) => (Vec::new(), true),
    };
    let gh_of = |r: &str| seen.iter().find(|g| g["full_name"].as_str().is_some_and(|f| f.eq_ignore_ascii_case(r)));
    let my_groups: Vec<String> = sqlx::query_scalar("select g.name from group_members gm join groups g on g.id = gm.group_id where gm.user_id = $1 and g.workspace_id = $2 order by g.name")
        .bind(auth.user_id)
        .bind(m.workspace_id)
        .fetch_all(db)
        .await?;
    let review = review_rule(&rules);
    let out: Vec<Value> = repos
        .iter()
        .map(|r| {
            let mut sp = vec![0i64; 30];
            for d in days.iter().filter(|d| d.get::<String, _>("repo") == *r) {
                let ago = d.get::<i32, _>("ago").clamp(0, 29) as usize;
                sp[29 - ago] = d.get::<i64, _>("n");
            }
            let e = envs.iter().find(|e| e.get::<String, _>("repo") == *r);
            let l = last.iter().find(|x| x.get::<String, _>("repo") == *r);
            json!({
                "repo": r, "name": r.rsplit('/').next().unwrap_or(r),
                "groups": groups.iter().filter(|g| g.get::<String, _>("repo") == *r).map(|g| json!({ "id": g.get::<Uuid, _>("id"), "n": g.get::<String, _>("name"), "c": g.get::<String, _>("colour"), "lead": g.get::<Option<String>, _>("lead") })).collect::<Vec<_>>(),
                "lang": gh_of(r).and_then(|g| g["language"].as_str()), "d": gh_of(r).and_then(|g| g["description"].as_str()),
                "env": match e.map(|e| e.get::<String, _>("status")) { Some(s) if s == "ok" || s == "fail" => s, _ => "none".to_owned() },
                "envAt": e.and_then(|e| e.get::<Option<chrono::DateTime<chrono::Utc>>, _>("at")),
                "envHost": e.and_then(|e| e.get::<Option<String>, _>("host")),
                "sp": sp,
                "month": month.iter().find(|x| x.get::<String, _>("repo") == *r).map(|x| x.get::<i64, _>("n")).unwrap_or(0),
                "last": l.map(|l| json!({ "title": l.get::<String, _>("title"), "at": l.get::<chrono::DateTime<chrono::Utc>, _>("updated_at") })),
                "review": review,
                "canStart": m.can(Perm::TaskStart) && perm::repo_in(&allowed, r),
                "requested": mine.iter().any(|x| x.get::<String, _>("repo") == *r),
            })
        })
        .collect();
    let not_connected: Vec<Value> = seen
        .iter()
        .filter(|g| g["full_name"].as_str().is_some_and(|f| !repos.contains(&f.to_ascii_lowercase())))
        .take(100)
        .map(|g| json!({ "repo": g["full_name"], "name": g["name"], "d": g["description"], "lang": g["language"], "archived": g["archived"].as_bool().unwrap_or(false) }))
        .collect();
    let gh = super::github_app::status(&state, auth.user_id).await.unwrap_or(json!({}));
    Ok(Json(json!({
        "repos": out, "notConnected": not_connected, "githubError": gh_error, "myGroups": my_groups,
        "github": { "account": gh["login"], "manageUrl": gh["manageUrl"], "connected": gh["connected"] },
        "canConnect": m.can(Perm::RepoConnect) && m.kind == Kind::Team,
        "fetchedAt": chrono::Utc::now(),
    })))
}

#[derive(Deserialize)]
pub struct ConnectBody {
    pub repo: String,
    #[serde(default)]
    pub groups: Vec<Uuid>,
}

/// POST /repos — owners and admins; the groups chosen can start tasks there.
pub async fn connect(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<ConnectBody>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::RepoConnect)?;
    if m.kind != Kind::Team {
        return Err(AppError::BadRequest("A personal workspace works in every repository your GitHub account reaches.".into()));
    }
    let repo = b.repo.trim().to_ascii_lowercase();
    if !super::agent::valid_repo(&repo) {
        return Err(AppError::BadRequest("repo must look like owner/name".into()));
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("insert into workspace_repos (workspace_id, repo, connected_by) values ($1, $2, $3) on conflict do nothing").bind(m.workspace_id).bind(&repo).bind(auth.user_id).execute(&mut *tx).await?;
    for g in &b.groups {
        sqlx::query("insert into group_repos (group_id, repo) select id, $2 from groups where id = $1 and workspace_id = $3 on conflict do nothing").bind(g).bind(&repo).bind(m.workspace_id).execute(&mut *tx).await?;
    }
    audit::write(&mut *tx, Audit::person(auth.user_id, "repo.connected").workspace(m.workspace_id).repo(Some(&repo)).target_named("repository", &repo).after(json!({ "groups": b.groups })).req(&headers)).await?;
    tx.commit().await?;
    perm::changed();
    Ok(Json(json!({ "ok": true, "repo": repo })))
}

/// DELETE /repos/{owner}/{name} — no group can start tasks there any more;
/// its running tasks stop. Its environment and secrets stay, so reconnecting
/// (Undo) finds them.
pub async fn disconnect(State(state): State<AppState>, headers: HeaderMap, Path((owner, name)): Path<(String, String)>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::RepoConnect)?;
    let repo = format!("{owner}/{name}").to_ascii_lowercase();
    let mut tx = state.db.begin().await?;
    let n = sqlx::query("delete from workspace_repos where workspace_id = $1 and lower(repo) = $2").bind(m.workspace_id).bind(&repo).execute(&mut *tx).await?.rows_affected();
    let groups: Vec<Uuid> = sqlx::query_scalar("delete from group_repos gr using groups g where g.id = gr.group_id and g.workspace_id = $1 and lower(gr.repo) = $2 returning gr.group_id")
        .bind(m.workspace_id)
        .bind(&repo)
        .fetch_all(&mut *tx)
        .await?;
    if n == 0 && groups.is_empty() {
        return Err(AppError::NotFound(format!("{repo} isn't connected")));
    }
    audit::write(&mut *tx, Audit::person(auth.user_id, "repo.disconnected").workspace(m.workspace_id).repo(Some(&repo)).target_named("repository", &repo).before(json!({ "groups": groups })).req(&headers)).await?;
    tx.commit().await?;
    perm::changed();
    let live: Vec<Uuid> = sqlx::query_scalar("select r.id from runs r join conversations c on c.id = r.conversation_id where c.workspace_id = $1 and lower(c.repo) = $2 and r.status in ('queued', 'running')")
        .bind(m.workspace_id)
        .bind(&repo)
        .fetch_all(&state.db)
        .await?;
    for r in &live {
        if let Some(h) = state.agents.get(r) {
            h.cancel();
        }
    }
    Ok(Json(json!({ "ok": true, "stopped": live.len(), "groups": groups })))
}

/// GET /repos/{owner}/{name} — the repository's home.
pub async fn home(State(state): State<AppState>, headers: HeaderMap, Path((owner, name)): Path<(String, String)>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::TaskRead)?;
    let repo = format!("{owner}/{name}").to_ascii_lowercase();
    if !connected(&state, &m).await?.contains(&repo) {
        return Err(AppError::NotFound(format!("{repo} isn't connected to this workspace")));
    }
    let db = &state.db;
    let tasks = sqlx::query(
        "select c.id, c.title, c.task_state, c.diff_added, c.diff_removed, c.updated_at, c.created_at, c.pr_number, c.pr_state, c.pr_url, c.merged_at,
                coalesce(u.display_name, u.email) as who, c.team_state
           from conversations c join users u on u.id = c.user_id
          where c.workspace_id = $1 and lower(c.repo) = $2 order by c.updated_at desc limit 60",
    )
    .bind(m.workspace_id)
    .bind(&repo)
    .fetch_all(db)
    .await?;
    let t = |r: &sqlx::postgres::PgRow| {
        json!({
            "id": r.get::<Uuid, _>("id"), "title": r.get::<String, _>("title"), "state": r.get::<String, _>("task_state"),
            "who": r.get::<String, _>("who"), "added": r.get::<i32, _>("diff_added"), "removed": r.get::<i32, _>("diff_removed"),
            "at": r.get::<chrono::DateTime<chrono::Utc>, _>("updated_at"), "started": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at"),
            "team": r.get::<Value, _>("team_state"),
        })
    };
    let by = |s: &[&str]| tasks.iter().filter(|r| s.contains(&r.get::<String, _>("task_state").as_str())).map(t).collect::<Vec<_>>();
    let prs: Vec<Value> = tasks
        .iter()
        .filter(|r| r.get::<Option<i32>, _>("pr_number").is_some())
        .map(|r| json!({
            "number": r.get::<Option<i32>, _>("pr_number"), "title": r.get::<String, _>("title"), "state": r.get::<Option<String>, _>("pr_state"),
            "url": r.get::<Option<String>, _>("pr_url"), "mergedAt": r.get::<Option<chrono::DateTime<chrono::Utc>>, _>("merged_at"),
            "who": r.get::<String, _>("who"), "added": r.get::<i32, _>("diff_added"), "removed": r.get::<i32, _>("diff_removed"), "task": r.get::<Uuid, _>("id"),
        }))
        .collect();
    let month: i64 = sqlx::query_scalar("select count(*) from conversations where workspace_id = $1 and lower(repo) = $2 and created_at >= date_trunc('month', now())").bind(m.workspace_id).bind(&repo).fetch_one(db).await?;
    let env = sqlx::query("select e.status, e.cache_enabled, c.size_bytes from environments e left join env_caches c on c.workspace_id = e.workspace_id and c.repo = e.repo where e.workspace_id = $1 and e.repo = $2")
        .bind(m.workspace_id)
        .bind(&repo)
        .fetch_optional(db)
        .await?;
    let builds = sqlx::query("select status, cache, started_at, failed_host, failed_step from setup_runs where workspace_id = $1 and repo = $2 and status <> 'running' order by started_at desc limit 24")
        .bind(m.workspace_id)
        .bind(&repo)
        .fetch_all(db)
        .await?;
    let groups = sqlx::query(
        "select g.id, g.name, g.colour, coalesce(l.display_name, l.email) as lead, g.lead_id,
                (select count(*) from group_members gm where gm.group_id = g.id) as people,
                (select array_agg(n) from (select coalesce(u.display_name, u.email) as n from group_members gm join users u on u.id = gm.user_id where gm.group_id = g.id order by gm.added_at limit 5) x) as faces
           from group_repos gr join groups g on g.id = gr.group_id left join users l on l.id = g.lead_id
          where g.workspace_id = $1 and lower(gr.repo) = $2 order by g.name",
    )
    .bind(m.workspace_id)
    .bind(&repo)
    .fetch_all(db)
    .await?;
    let is_lead = groups.iter().any(|g| g.get::<Option<Uuid>, _>("lead_id") == Some(auth.user_id));
    let reqs = if m.is_admin() || is_lead {
        sqlx::query(
            "select a.id, a.why, a.days, a.created_at, coalesce(u.display_name, u.email) as who,
                    (select g.name from group_members gm join groups g on g.id = gm.group_id where gm.user_id = a.user_id and g.workspace_id = a.workspace_id order by g.name limit 1) as grp
               from access_requests a join users u on u.id = a.user_id where a.workspace_id = $1 and a.repo = $2 and a.state = 'pending' order by a.created_at",
        )
        .bind(m.workspace_id)
        .bind(&repo)
        .fetch_all(db)
        .await?
    } else {
        Vec::new()
    };
    let token = super::github_app::token_for_user(&state, auth.user_id).await.ok().flatten();
    // The repository and its rules file, read from GitHub side by side.
    let (gh, rules) = match token {
        Some(tok) => {
            let c = crate::agent::net_guard::client();
            let (g, f) = tokio::join!(crate::agent::github::get_repo(c, &tok, &owner, &name), crate::agent::github::read_file(c, &tok, &owner, &name, "AGENTS.md", None));
            (g.ok(), f.ok().and_then(|f| f["contents"].as_str().map(|t| t.chars().take(8000).collect::<String>())))
        }
        None => (None, None),
    };
    let default_branch = gh.as_ref().and_then(|g| g["default_branch"].as_str()).unwrap_or("main").to_owned();
    let mut prot = vec![(default_branch.clone(), "Workspace")];
    for b in ["release/*", "hotfix/*", "production"] {
        if b != default_branch {
            prot.push((b.to_owned(), "Workspace"));
        }
    }
    let mine: bool = sqlx::query_scalar("select exists(select 1 from access_requests where workspace_id = $1 and repo = $2 and user_id = $3 and state = 'pending')").bind(m.workspace_id).bind(&repo).bind(auth.user_id).fetch_one(db).await?;
    let allowed = perm::allowed_repos(&state, &m).await?;
    Ok(Json(json!({
        "repo": repo, "name": name,
        "github": gh.as_ref().map(|g| json!({ "url": g["html_url"], "lang": g["language"], "d": g["description"], "defaultBranch": default_branch })),
        "githubError": gh.is_none(),
        "rules": rules,
        "month": month,
        "running": by(&["running", "needs_you"]), "ready": by(&["ready_for_review"]), "done": by(&["pr_open", "merged", "closed"]).into_iter().take(5).collect::<Vec<_>>(),
        "prs": prs,
        "env": env.as_ref().map(|e| json!({ "status": e.get::<String, _>("status"), "cacheOn": e.get::<bool, _>("cache_enabled"), "sizeBytes": e.get::<Option<i64>, _>("size_bytes") })),
        "builds": builds.iter().map(|b| json!({ "ok": b.get::<String, _>("status") == "ok", "cache": b.get::<String, _>("cache"), "at": b.get::<chrono::DateTime<chrono::Utc>, _>("started_at"), "host": b.get::<Option<String>, _>("failed_host"), "step": b.get::<Option<String>, _>("failed_step") })).collect::<Vec<_>>(),
        "groups": groups.iter().map(|g| json!({
            "id": g.get::<Uuid, _>("id"), "n": g.get::<String, _>("name"), "c": g.get::<String, _>("colour"), "lead": g.get::<Option<String>, _>("lead"),
            "people": g.get::<i64, _>("people"), "faces": g.get::<Option<Vec<String>>, _>("faces").unwrap_or_default(),
        })).collect::<Vec<_>>(),
        "requests": reqs.iter().map(|r| json!({ "id": r.get::<Uuid, _>("id"), "who": r.get::<String, _>("who"), "group": r.get::<Option<String>, _>("grp"), "why": r.get::<String, _>("why"), "days": r.get::<i32, _>("days"), "at": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at") })).collect::<Vec<_>>(),
        "protected": prot.iter().map(|(b, s)| json!([b, s])).collect::<Vec<_>>(),
        "canStart": m.can(Perm::TaskStart) && perm::repo_in(&allowed, &repo),
        "canDecide": m.is_admin() || is_lead,
        "canConnect": m.can(Perm::RepoConnect),
        "requested": mine,
    })))
}

#[derive(Deserialize, Default)]
pub struct AskBody {
    #[serde(default)]
    pub why: String,
    /// 7, 30, or 0 for until removed; 30 when left out.
    #[serde(default)]
    pub days: Option<i32>,
}

/// A grant "until removed" lasts a century: an ordinary row the same
/// index and expiry checks read.
const FOREVER_DAYS: i64 = 36_500;

/// POST /repos/{owner}/{name}/access-requests — goes to the leads of the
/// repository's groups (or the admins when it has none) in their inbox.
pub async fn ask(State(state): State<AppState>, headers: HeaderMap, Path((owner, name)): Path<(String, String)>, Json(b): Json<AskBody>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::TaskRead)?;
    let repo = format!("{owner}/{name}").to_ascii_lowercase();
    if perm::repo_in(&perm::allowed_repos(&state, &m).await?, &repo) {
        return Err(AppError::Conflict("You can already start tasks here.".into()));
    }
    if !connected(&state, &m).await?.contains(&repo) {
        return Err(AppError::NotFound(format!("{repo} isn't connected to this workspace")));
    }
    let id = Uuid::now_v7();
    let n = sqlx::query("insert into access_requests (id, workspace_id, repo, user_id, why, days) values ($1, $2, $3, $4, $5, $6) on conflict do nothing")
        .bind(id)
        .bind(m.workspace_id)
        .bind(&repo)
        .bind(auth.user_id)
        .bind(b.why.trim().chars().take(500).collect::<String>())
        .bind(b.days.unwrap_or(30).clamp(0, 365))
        .execute(&state.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict("You already asked; it's waiting for an answer.".into()));
    }
    let deciders: Vec<Uuid> = sqlx::query_scalar(
        "select distinct g.lead_id from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = $1 and lower(gr.repo) = $2 and g.lead_id is not null
         union select user_id from workspace_members where workspace_id = $1 and role in ('owner', 'admin') and status = 'active'
               and not exists (select 1 from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = $1 and lower(gr.repo) = $2 and g.lead_id is not null)",
    )
    .bind(m.workspace_id)
    .bind(&repo)
    .fetch_all(&state.db)
    .await?;
    let who: String = sqlx::query_scalar("select coalesce(display_name, email) from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    for d in &deciders {
        let item = Uuid::now_v7();
        sqlx::query("insert into inbox_items (id, workspace_id, user_id, kind, from_user, body, options) values ($1, $2, $3, 'approval', $4, $5, $6)")
            .bind(item)
            .bind(m.workspace_id)
            .bind(d)
            .bind(auth.user_id)
            .bind(format!("{who} asked to start tasks in {repo}.{}", if b.why.trim().is_empty() { String::new() } else { format!(" “{}”", b.why.trim()) }))
            .bind(json!([{ "label": "Open repository", "say": null, "to": format!("/repos/{name}") }]))
            .execute(&state.db)
            .await?;
        crate::live::publish_to(m.workspace_id, *d, "inbox.created", json!({ "id": item, "userId": d, "kind": "approval" }));
    }
    audit::write_logged(&state.db, Audit::person(auth.user_id, "repo.access_requested").workspace(m.workspace_id).repo(Some(&repo)).target("access_request", id, Some(&repo)).req(&headers)).await;
    Ok(Json(json!({ "id": id, "to": deciders.len() })))
}

async fn request_row(state: &AppState, m: &Member, id: Uuid) -> AppResult<sqlx::postgres::PgRow> {
    sqlx::query("select * from access_requests where id = $1 and workspace_id = $2 and state = 'pending'")
        .bind(id)
        .bind(m.workspace_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such request waiting".into()))
}

/// Admins, or a lead of one of the repository's groups.
async fn may_decide(state: &AppState, m: &Member, repo: &str) -> AppResult<()> {
    if m.is_admin() {
        return Ok(());
    }
    let lead: bool = sqlx::query_scalar("select exists(select 1 from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = $1 and lower(gr.repo) = $2 and g.lead_id = $3)")
        .bind(m.workspace_id)
        .bind(repo)
        .bind(m.user_id)
        .fetch_one(&state.db)
        .await?;
    if lead { Ok(()) } else { Err(AppError::Forbidden("Only an admin or a lead of its groups can answer this.".into())) }
}

/// DELETE /access-requests/{id} — the person who asked takes it back.
pub async fn withdraw(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    let r = request_row(&state, &m, id).await?;
    if r.get::<Uuid, _>("user_id") != auth.user_id {
        return Err(AppError::Forbidden("Only the person who asked can withdraw it.".into()));
    }
    sqlx::query("update access_requests set state = 'withdrawn', decided_at = now() where id = $1").bind(id).execute(&state.db).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize, Default)]
pub struct ApproveBody {
    #[serde(default)]
    pub days: Option<i64>,
}

/// POST /access-requests/{id}/approve — they can start tasks there for N days (30 by default).
pub async fn approve(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, body: Option<Json<ApproveBody>>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    let r = request_row(&state, &m, id).await?;
    let repo: String = r.get("repo");
    may_decide(&state, &m, &repo).await?;
    let asked: i32 = r.get("days");
    let days = match body.and_then(|b| b.0.days) {
        Some(d) => d.clamp(0, 365),
        None => i64::from(asked),
    };
    let days = if days == 0 { FOREVER_DAYS } else { days };
    let who: Uuid = r.get("user_id");
    let mut tx = state.db.begin().await?;
    let until: chrono::DateTime<chrono::Utc> = sqlx::query_scalar(
        "insert into repo_grants (workspace_id, user_id, repo, granted_by, expires_at) values ($1, $2, $3, $4, now() + make_interval(days => $5::int))
         on conflict (workspace_id, user_id, repo) do update set expires_at = excluded.expires_at, granted_by = excluded.granted_by returning expires_at",
    )
    .bind(m.workspace_id)
    .bind(who)
    .bind(&repo)
    .bind(auth.user_id)
    .bind(days as i32)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query("update access_requests set state = 'approved', decided_by = $2, decided_at = now() where id = $1").bind(id).bind(auth.user_id).execute(&mut *tx).await?;
    sqlx::query("insert into inbox_items (id, workspace_id, user_id, kind, from_user, body) values ($1, $2, $3, 'alert', $4, $5)")
        .bind(Uuid::now_v7())
        .bind(m.workspace_id)
        .bind(who)
        .bind(auth.user_id)
        .bind(if days == FOREVER_DAYS { format!("You can start tasks in {repo} until someone removes it.") } else { format!("You can start tasks in {repo} until {}.", until.format("%B %-d")) })
        .execute(&mut *tx)
        .await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "repo.access_granted").workspace(m.workspace_id).repo(Some(&repo)).target("access_request", id, Some(&repo)).after(json!({ "user": who, "until": until })).req(&headers)).await?;
    tx.commit().await?;
    perm::changed();
    Ok(Json(json!({ "ok": true, "until": until })))
}

/// POST /access-requests/{id}/decline — they get a note in their inbox.
pub async fn decline(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    let r = request_row(&state, &m, id).await?;
    let repo: String = r.get("repo");
    may_decide(&state, &m, &repo).await?;
    let who: Uuid = r.get("user_id");
    let mut tx = state.db.begin().await?;
    sqlx::query("update access_requests set state = 'declined', decided_by = $2, decided_at = now() where id = $1").bind(id).bind(auth.user_id).execute(&mut *tx).await?;
    sqlx::query("insert into inbox_items (id, workspace_id, user_id, kind, from_user, body) values ($1, $2, $3, 'alert', $4, $5)")
        .bind(Uuid::now_v7())
        .bind(m.workspace_id)
        .bind(who)
        .bind(auth.user_id)
        .bind(format!("Your request to start tasks in {repo} was declined."))
        .execute(&mut *tx)
        .await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "repo.access_declined").workspace(m.workspace_id).repo(Some(&repo)).target("access_request", id, Some(&repo)).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

//! Where the values of secrets went: which task, setup, preview or publish
//! got which name, and for whom. Names only, never a value.
//!
//!   GET /projects/{id}/secrets/{name}/uses   for one project
//!   GET /secrets/{name}/uses                 for a secret the workspace shares

use axum::{
    extract::{Path, State},
    http::HeaderMap,
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};
use sqlx::{postgres::PgRow, PgPool, Row};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    environments,
    perm::Perm,
    projects,
};
use crate::{http::error::AppResult, state::AppState};

pub fn routes() -> Router<AppState> {
    Router::new().route("/projects/{id}/secrets/{name}/uses", get(of_project)).route("/secrets/{name}/uses", get(of_workspace))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Task,
    Setup,
    Preview,
    Publish,
}

impl Kind {
    const fn key(self) -> &'static str {
        match self {
            Kind::Task => "task",
            Kind::Setup => "setup",
            Kind::Preview => "preview",
            Kind::Publish => "publish",
        }
    }
}

/// What the values were given to.
#[derive(Debug, Clone, Copy)]
pub struct Use<'a> {
    pub workspace: Uuid,
    pub kind: Kind,
    pub task: Option<Uuid>,
    pub deploy: Option<Uuid>,
    pub user: Option<Uuid>,
    pub repo: Option<&'a str>,
}

/// Notes that these values were handed over. The first time for a task or a
/// publish is in the audit log too.
pub async fn note(db: &PgPool, u: Use<'_>, values: &[(String, String)]) -> anyhow::Result<()> {
    if values.is_empty() {
        return Ok(());
    }
    let names: Vec<&str> = values.iter().map(|v| v.0.as_str()).collect();
    // Only a publish gets live values.
    let env = if u.kind == Kind::Publish { "live" } else { "test" };
    let mut tx = db.begin().await?;
    let rows = sqlx::query(
        "with p as (select p.id from projects p
                     where p.workspace_id = $1 and (p.id = (select project_id from deploys where id = $4)
                        or ($4::uuid is null and (p.conversation_id = $3 or p.repo = lower($6::text))))
                     order by p.repo is null limit 1)
         insert into secret_uses (workspace_id, project_id, name, source, env, kind, conversation_id, deploy_id, user_id)
         select $1, (select id from p), n,
                case when exists (select 1 from project_secrets o where o.project_id = (select id from p) and o.name = n and o.env = $8) then 'project' else 'workspace' end,
                $8, $2, $3, $4, $5
           from unnest($7::text[]) n order by n
         on conflict (coalesce(deploy_id, conversation_id), kind, source, name) do update set last_at = now(), times = secret_uses.times + 1, user_id = excluded.user_id
         returning name, times = 1 as fresh",
    )
    .bind(u.workspace)
    .bind(u.kind.key())
    .bind(u.task)
    .bind(u.deploy)
    .bind(u.user)
    .bind(u.repo)
    .bind(&names)
    .bind(env)
    .fetch_all(&mut *tx)
    .await?;
    let fresh: Vec<String> = rows.iter().filter(|r| r.get("fresh")).map(|r| r.get("name")).collect();
    if !fresh.is_empty() {
        let mut row = match u.user {
            Some(user) if u.kind == Kind::Task => Audit::agent(user, "secret.used"),
            Some(user) => Audit::person(user, "secret.used"),
            None => Audit::system("secret.used"),
        }
        .workspace(u.workspace)
        .repo(u.repo)
        .after(json!({ "names": fresh, "values": env, "for": u.kind.key() }));
        row = match (u.deploy, u.task) {
            (Some(d), _) => row.target("deploy", d, None),
            (None, Some(t)) => row.target("task", t, None),
            _ => row,
        };
        row.thread_id = u.task;
        audit::write(&mut *tx, row).await.map_err(|e| anyhow::anyhow!("{e}"))?;
    }
    tx.commit().await?;
    Ok(())
}

/// $1: the workspace, $2: the name.
const NEWEST: &str = "select x.kind, x.env, x.source, x.times, x.last_at, x.user_id, x.conversation_id, c.title, c.user_id as owner, d.host, p.name as project,
        coalesce(u.display_name, u.email) as who
   from secret_uses x left join conversations c on c.id = x.conversation_id left join deploys d on d.id = x.deploy_id
   left join projects p on p.id = x.project_id left join users u on u.id = x.user_id
  where x.workspace_id = $1 and x.name = $2";

fn shown(r: &PgRow, titles: impl Fn(Option<Uuid>) -> bool) -> Value {
    let open = titles(r.get("owner"));
    json!({
        "kind": r.get::<String, _>("kind"), "env": r.get::<String, _>("env"), "source": r.get::<String, _>("source"),
        "times": r.get::<i32, _>("times"), "at": r.get::<chrono::DateTime<chrono::Utc>, _>("last_at"),
        "who": r.get::<Option<String>, _>("who"), "project": r.get::<Option<String>, _>("project"),
        "host": r.get::<Option<String>, _>("host").map(|h| crate::agent::hosts::label(&h)),
        "task": if open { r.get::<Option<Uuid>, _>("conversation_id") } else { None },
        "title": if open { r.get::<Option<String>, _>("title") } else { None },
    })
}

async fn of_project(State(state): State<AppState>, headers: HeaderMap, Path((id, name)): Path<(Uuid, String)>) -> AppResult<Json<Value>> {
    // Whoever sees the project sees its tasks.
    let (_, m) = projects::seen(&state, &headers, id).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!("{NEWEST} and x.project_id = $3 order by x.last_at desc limit 50"))).bind(m.workspace_id).bind(&name).bind(id).fetch_all(&state.db).await?;
    Ok(Json(json!({ "uses": rows.iter().map(|r| shown(r, |_| true)).collect::<Vec<_>>() })))
}

async fn of_workspace(State(state): State<AppState>, headers: HeaderMap, Path(name): Path<String>) -> AppResult<Json<Value>> {
    let (auth, m) = environments::secret_reader(&state, &headers).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!("{NEWEST} and x.source = 'workspace' order by x.last_at desc limit 50"))).bind(m.workspace_id).bind(&name).fetch_all(&state.db).await?;
    // The names of others' tasks are for those who see every task.
    let titles = |owner: Option<Uuid>| m.can(Perm::TaskAll) || owner == Some(auth.user_id);
    Ok(Json(json!({ "uses": rows.iter().map(|r| shown(r, titles)).collect::<Vec<_>>() })))
}

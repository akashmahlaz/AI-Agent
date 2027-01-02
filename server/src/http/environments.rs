//! The Environments page (environments.html): each repository's recipe, its
//! setup allowlist and refused hosts, its dependency cache, its setup runs
//! (stored and live) and the workspace's write-only secrets.
//!
//!   GET    /environments                                every repository, with its recipe and last setup
//!   PUT    /environments/{owner}/{name}                 save the recipe (any of its fields)
//!   POST   /environments/{owner}/{name}/test            a test run; returns its id
//!   POST   /environments/{owner}/{name}/suggest         a draft recipe from the repository's files
//!   DELETE /environments/{owner}/{name}/cache           clear the dependency cache
//!   POST   /environments/{owner}/{name}/hosts           allow a host during setup
//!   DELETE /environments/{owner}/{name}/hosts/{host}    stop allowing it
//!   POST   /environments/{owner}/{name}/blocked/{host}/dismiss   keep it blocked
//!   GET    /environments/runs/{id}                      a stored setup run
//!   GET    /environments/runs/{id}/sse                  a setup run, live
//!   GET    /secrets, POST /secrets, PUT|DELETE /secrets/{name}

use std::convert::Infallible;
use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    response::sse::{Event, KeepAlive, Sse},
    routing::{delete, get, post, put},
};
use futures::{Stream, StreamExt};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Kind, Member, Perm},
};
use crate::{
    env,
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/environments", get(list))
        .route("/environments/runs/{id}", get(run))
        .route("/environments/runs/{id}/sse", get(run_sse))
        .route("/environments/{owner}/{name}", put(save))
        .route("/environments/{owner}/{name}/test", post(test))
        .route("/environments/{owner}/{name}/suggest", post(suggest))
        .route("/environments/{owner}/{name}/cache", delete(clear_cache))
        .route("/environments/{owner}/{name}/hosts", post(add_host))
        .route("/environments/{owner}/{name}/hosts/{host}", delete(remove_host))
        .route("/environments/{owner}/{name}/blocked/{host}/dismiss", post(dismiss_blocked))
        .route("/secrets", get(secrets).post(add_secret))
        .route("/secrets/{name}", put(replace_secret).delete(delete_secret))
}

async fn me(state: &AppState, headers: &HeaderMap) -> AppResult<(perm::Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::current(state, &auth).await?;
    Ok((auth, m))
}

/// The repository, checked: owner/name, lower-case, and one this workspace
/// has (a team's connected or group repositories; anything in a personal one).
async fn repo_of(state: &AppState, m: &Member, owner: &str, name: &str) -> AppResult<String> {
    let repo = format!("{owner}/{name}").to_ascii_lowercase();
    if !super::agent::valid_repo(&repo) {
        return Err(AppError::BadRequest("repo must look like owner/name".into()));
    }
    if m.kind == Kind::Team {
        let known: bool = sqlx::query_scalar(
            "select exists (select 1 from workspace_repos where workspace_id = $1 and lower(repo) = $2)
                 or exists (select 1 from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = $1 and lower(gr.repo) = $2)
                 or exists (select 1 from environments where workspace_id = $1 and repo = $2)",
        )
        .bind(m.workspace_id)
        .bind(&repo)
        .fetch_one(&state.db)
        .await?;
        if !known {
            return Err(AppError::NotFound(format!("{repo} isn't connected to this workspace")));
        }
    }
    Ok(repo)
}

/// Makes the row a change needs, as a draft the first time.
async fn ensure_env(state: &AppState, ws: Uuid, repo: &str, by: Uuid) -> AppResult<()> {
    sqlx::query("insert into environments (workspace_id, repo, status, updated_by) values ($1, $2, 'draft', $3) on conflict do nothing")
        .bind(ws)
        .bind(repo)
        .bind(by)
        .execute(&state.db)
        .await?;
    Ok(())
}

fn ago(at: Option<chrono::DateTime<chrono::Utc>>) -> Option<String> {
    at.map(|t| t.to_rfc3339())
}

// ── reading ────────────────────────────────────────────────────────────

/// GET /environments — every repository the workspace has, each with its
/// recipe, allowlist, refused hosts, cache, hit rate and last setup run.
/// Six queries whatever the number of repositories.
pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let (_, m) = me(&state, &headers).await?;
    m.require(Perm::TaskRead)?;
    let ws = m.workspace_id;
    let db = &state.db;
    let repos: Vec<String> = sqlx::query_scalar(
        "select repo from (
            select lower(repo) as repo from workspace_repos where workspace_id = $1
            union select lower(gr.repo) from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = $1
            union select repo from environments where workspace_id = $1
            union select lower(repo) from conversations where workspace_id = $1 and repo is not null and repo <> '' and $2
         ) r order by repo",
    )
    .bind(ws)
    .bind(m.kind == Kind::Personal)
    .fetch_all(db)
    .await?;
    let envs = sqlx::query(
        "select e.*, c.size_bytes, c.rebuilt_at, c.reason, c.cleared_at,
                (c.cleared_at is not null and (c.rebuilt_at is null or c.cleared_at > c.rebuilt_at)) as cleared
           from environments e left join env_caches c on c.workspace_id = e.workspace_id and c.repo = e.repo
          where e.workspace_id = $1",
    )
    .bind(ws)
    .fetch_all(db)
    .await?;
    // Each host's connections this week, from the proxy's counts.
    let hosts = sqlx::query(
        "select h.repo, h.host, h.reason, h.added_at,
                coalesce((select sum((r.hosts_allowed ->> h.host)::int) from setup_runs r
                           where r.workspace_id = h.workspace_id and r.repo = h.repo
                             and r.started_at > now() - interval '7 days' and r.hosts_allowed ? h.host), 0)::int as uses
           from environment_hosts h where h.workspace_id = $1 order by h.added_at",
    )
    .bind(ws)
    .fetch_all(db)
    .await?;
    let blocked = sqlx::query("select repo, host, requests from env_blocked_hosts where workspace_id = $1 and not dismissed order by last_at desc")
        .bind(ws)
        .fetch_all(db)
        .await?;
    let last = sqlx::query(
        "select distinct on (repo) id, repo, kind, title, status, started_at, duration_ms, cache, steps, failed_step, failed_host
           from setup_runs where workspace_id = $1 and status <> 'running' order by repo, started_at desc",
    )
    .bind(ws)
    .fetch_all(db)
    .await?;
    // The last 40 runs per repository: cache hits and misses, and the time a hit saves.
    let strips = sqlx::query(
        "select repo, array_agg(cache = 'miss' order by started_at) as misses,
                (avg(duration_ms) filter (where cache = 'hit'))::float8 as hit_ms, (avg(duration_ms) filter (where cache = 'miss'))::float8 as miss_ms
           from (select repo, cache, duration_ms, started_at,
                        row_number() over (partition by repo order by started_at desc) as n
                   from setup_runs where workspace_id = $1 and status = 'ok' and cache <> 'off') x
          where n <= 40 group by repo",
    )
    .bind(ws)
    .fetch_all(db)
    .await?;

    let mut out = Vec::with_capacity(repos.len());
    for repo in &repos {
        let name = repo.rsplit('/').next().unwrap_or(repo);
        let e = envs.iter().find(|r| r.get::<String, _>("repo") == *repo);
        let l = last.iter().find(|r| r.get::<String, _>("repo") == *repo);
        let s = strips.iter().find(|r| r.get::<String, _>("repo") == *repo);
        let Some(e) = e else {
            out.push(json!({ "repo": repo, "name": name, "status": "none" }));
            continue;
        };
        let misses: Vec<bool> = s.and_then(|s| s.try_get("misses").ok()).unwrap_or_default();
        let hit = (!misses.is_empty()).then(|| (misses.iter().filter(|m| !**m).count() * 100 / misses.len()) as i64);
        let saves = s.and_then(|s| {
            let h: Option<f64> = s.try_get("hit_ms").ok().flatten();
            let mi: Option<f64> = s.try_get("miss_ms").ok().flatten();
            Some(((mi? - h?) / 1000.0).max(0.0))
        });
        out.push(json!({
            "repo": repo,
            "name": name,
            "status": e.get::<String, _>("status"),
            "cmds": e.get::<Vec<String>, _>("setup_commands"),
            "services": e.get::<Vec<String>, _>("services"),
            "cacheOn": e.get::<bool, _>("cache_enabled"),
            "image": e.get::<String, _>("image"),
            "dockerfile": e.get::<String, _>("dockerfile_path"),
            "versions": e.get::<Value, _>("versions"),
            "mach": e.get::<String, _>("machine_size"),
            "lang": e.get::<Option<String>, _>("lang"),
            "lock": e.get::<Option<String>, _>("lockfile"),
            "sizeBytes": e.get::<Option<i64>, _>("size_bytes"),
            "rebuiltAt": ago(e.get("rebuilt_at")),
            "rebuiltWhy": e.get::<Option<String>, _>("reason"),
            "cleared": e.get::<Option<bool>, _>("cleared").unwrap_or(false),
            "hit": hit,
            "misses": misses,
            "savesSecs": saves,
            "hosts": hosts.iter().filter(|h| h.get::<String, _>("repo") == *repo).map(|h| json!({
                "h": h.get::<String, _>("host"), "why": h.get::<String, _>("reason"), "uses": h.get::<i32, _>("uses"),
            })).collect::<Vec<_>>(),
            "blocked": blocked.iter().filter(|b| b.get::<String, _>("repo") == *repo).map(|b| {
                let host: String = b.get("host");
                let why = env::suggest::known_reason(&host).map(|w| format!("{w}.")).unwrap_or_else(|| format!("Asked for {} time{} by setup.", b.get::<i32, _>("requests"), if b.get::<i32, _>("requests") == 1 { "" } else { "s" }));
                // Telemetry and analytics hosts are safe to leave blocked.
                let keep = ["telemetry", "analytics", "sentry", "segment", "stats"].iter().any(|t| host.contains(t));
                json!({ "h": host, "why": if keep { "Telemetry. Safe to leave blocked.".to_owned() } else { why }, "keep": keep })
            }).collect::<Vec<_>>(),
            "last": l.map(run_json),
        }));
    }
    Ok(Json(json!({ "repos": out, "canEdit": m.can(Perm::RepoEnv), "canSecrets": m.can(Perm::RepoSecrets) })))
}

fn run_json(r: &sqlx::postgres::PgRow) -> Value {
    json!({
        "id": r.get::<Uuid, _>("id"),
        "kind": r.get::<String, _>("kind"),
        "title": r.get::<String, _>("title"),
        "status": r.get::<String, _>("status"),
        "startedAt": r.get::<chrono::DateTime<chrono::Utc>, _>("started_at"),
        "durationMs": r.get::<Option<i32>, _>("duration_ms"),
        "cache": r.get::<String, _>("cache"),
        "steps": r.get::<Value, _>("steps"),
        "failedStep": r.get::<Option<String>, _>("failed_step"),
        "failedHost": r.get::<Option<String>, _>("failed_host"),
    })
}

async fn find_run(state: &AppState, m: &Member, id: Uuid) -> AppResult<Option<sqlx::postgres::PgRow>> {
    let r = sqlx::query("select * from setup_runs where id = $1 and workspace_id = $2").bind(id).bind(m.workspace_id).fetch_optional(&state.db).await?;
    Ok(r)
}

/// GET /environments/runs/{id}
pub async fn run(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (_, m) = me(&state, &headers).await?;
    m.require(Perm::TaskRead)?;
    let r = find_run(&state, &m, id).await?.ok_or_else(|| AppError::NotFound("no such setup run".into()))?;
    Ok(Json(run_json(&r)))
}

/// GET /environments/runs/{id}/sse — what the run has done so far, then each
/// step and line as it happens, ending with `done`. A finished run sends its
/// stored steps as the same events.
pub async fn run_sse(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Sse<impl Stream<Item = Result<Event, Infallible>>>> {
    let (_, m) = me(&state, &headers).await?;
    m.require(Perm::TaskRead)?;
    // The run row exists from its first moment; a test still cloning has none yet.
    let mut tries = 0;
    let live = loop {
        if let Some(l) = env::setup::subscribe(id) {
            break Some(l);
        }
        match find_run(&state, &m, id).await? {
            Some(r) if r.get::<String, _>("status") != "running" => break None,
            Some(_) | None if tries < 120 => {
                tries += 1;
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
            Some(_) => break None,
            None => return Err(AppError::NotFound("no such setup run".into())),
        }
    };
    let stream: futures::stream::BoxStream<'static, Result<Event, Infallible>> = match live {
        Some((backlog, rx)) => {
            let first = futures::stream::iter(backlog.into_iter().map(|t| Ok(Event::default().data(&*t))));
            let rest = tokio_stream::wrappers::BroadcastStream::new(rx)
                .take_while(|i| std::future::ready(i.is_ok()))
                .filter_map(|i| std::future::ready(i.ok().map(|t| Ok(Event::default().data(&*t)))));
            first.chain(rest).boxed()
        }
        None => {
            let r = find_run(&state, &m, id).await?.ok_or_else(|| AppError::NotFound("no such setup run".into()))?;
            futures::stream::iter(stored_events(&r).into_iter().map(|v| Ok(Event::default().data(v.to_string())))).boxed()
        }
    };
    Ok(Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15)).text("ping")))
}

/// A stored run as the live events it would have sent.
fn stored_events(r: &sqlx::postgres::PgRow) -> Vec<Value> {
    let steps: Value = r.get("steps");
    let mut out = Vec::new();
    for (i, s) in steps.as_array().into_iter().flatten().enumerate() {
        out.push(json!({ "t": "step", "i": i, "n": s["n"], "cmd": s["cmd"] }));
        for l in s["lines"].as_array().into_iter().flatten() {
            out.push(json!({ "t": "line", "k": l[0], "x": l[1], "at": l[2] }));
        }
        out.push(json!({ "t": "end", "i": i, "d": s["d"], "fail": s["fail"] }));
    }
    out.push(json!({
        "t": "done", "ok": r.get::<String, _>("status") == "ok",
        "total": r.get::<Option<i32>, _>("duration_ms").unwrap_or(0) as f64 / 1000.0,
        "cache": r.get::<String, _>("cache"), "step": r.get::<Option<String>, _>("failed_step"), "host": r.get::<Option<String>, _>("failed_host"),
    }));
    out
}

// ── the recipe ─────────────────────────────────────────────────────────

#[derive(Deserialize, Default)]
pub struct SaveBody {
    pub commands: Option<Vec<String>>,
    pub services: Option<Vec<String>>,
    pub cache_enabled: Option<bool>,
    pub image: Option<String>,
    pub dockerfile_path: Option<String>,
    pub versions: Option<Value>,
    pub machine_size: Option<String>,
    pub lang: Option<String>,
    pub lockfile: Option<String>,
    /// Hosts a suggested recipe brings (with their reasons), saved with it.
    pub hosts: Option<Vec<(String, String)>>,
}

const SERVICES: [&str; 5] = ["Postgres 16", "MySQL 8", "Redis 7", "MongoDB 7", "Elasticsearch 8"];

/// PUT /environments/{owner}/{name}
pub async fn save(State(state): State<AppState>, headers: HeaderMap, Path((owner, name)): Path<(String, String)>, Json(b): Json<SaveBody>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::RepoEnv)?;
    let repo = repo_of(&state, &m, &owner, &name).await?;
    let commands = match &b.commands {
        Some(c) => {
            if c.iter().any(|x| x.trim().is_empty()) {
                return Err(AppError::BadRequest("One step is empty.".into()));
            }
            if c.len() > 40 || c.iter().any(|x| x.len() > 2000) {
                return Err(AppError::BadRequest("A recipe has at most 40 commands of 2,000 characters.".into()));
            }
            Some(c.iter().map(|x| x.trim().to_owned()).collect::<Vec<_>>())
        }
        None => None,
    };
    if let Some(s) = &b.services {
        if let Some(bad) = s.iter().find(|x| !SERVICES.contains(&x.as_str())) {
            return Err(AppError::BadRequest(format!("{bad} isn't a service the sandbox offers")));
        }
    }
    if b.image.as_deref().is_some_and(|i| !["standard", "slim", "docker"].contains(&i)) {
        return Err(AppError::BadRequest("image must be standard, slim or docker".into()));
    }
    if b.machine_size.as_deref().is_some_and(|i| !["s", "m", "l"].contains(&i)) {
        return Err(AppError::BadRequest("machine size must be s, m or l".into()));
    }
    if b.dockerfile_path.as_deref().is_some_and(|p| p.is_empty() || p.starts_with('/') || p.contains("..") || p.len() > 200) {
        return Err(AppError::BadRequest("The Dockerfile path is a path inside the repository.".into()));
    }
    if b.versions.as_ref().is_some_and(|v| !v.is_object() || v.to_string().len() > 2000) {
        return Err(AppError::BadRequest("versions must be an object".into()));
    }
    let mut tx = state.db.begin().await?;
    let before = sqlx::query("select setup_commands, services, cache_enabled, image, machine_size from environments where workspace_id = $1 and repo = $2 for update")
        .bind(m.workspace_id)
        .bind(&repo)
        .fetch_optional(&mut *tx)
        .await?;
    sqlx::query(
        "insert into environments (workspace_id, repo, status, setup_commands, services, cache_enabled, image, dockerfile_path, versions, machine_size, lang, lockfile, updated_by)
         values ($1, $2, 'ok', coalesce($3, '{}'), coalesce($4, '{}'), coalesce($5, true), coalesce($6, 'standard'), coalesce($7, '.lovecode/Dockerfile'),
                 coalesce($8, '{}'::jsonb), coalesce($9, 'm'), $10, $11, $12)
         on conflict (workspace_id, repo) do update set
           setup_commands = coalesce($3, environments.setup_commands), services = coalesce($4, environments.services),
           cache_enabled = coalesce($5, environments.cache_enabled), image = coalesce($6, environments.image),
           dockerfile_path = coalesce($7, environments.dockerfile_path), versions = coalesce($8, environments.versions),
           machine_size = coalesce($9, environments.machine_size), lang = coalesce($10, environments.lang),
           lockfile = coalesce($11, environments.lockfile), updated_by = $12, updated_at = now(),
           -- Saving a draft or a new recipe makes it the one tasks build with.
           status = case when environments.status in ('none', 'draft') and $3 is not null then 'ok' else environments.status end",
    )
    .bind(m.workspace_id)
    .bind(&repo)
    .bind(&commands)
    .bind(&b.services)
    .bind(b.cache_enabled)
    .bind(&b.image)
    .bind(&b.dockerfile_path)
    .bind(&b.versions)
    .bind(&b.machine_size)
    .bind(&b.lang)
    .bind(&b.lockfile)
    .bind(auth.user_id)
    .execute(&mut *tx)
    .await?;
    for (host, why) in b.hosts.iter().flatten() {
        let host = env::normalize_host(host).map_err(|e| AppError::BadRequest(e.into()))?;
        sqlx::query("insert into environment_hosts (workspace_id, repo, host, reason, added_by) values ($1, $2, $3, $4, $5) on conflict do nothing")
            .bind(m.workspace_id)
            .bind(&repo)
            .bind(&host)
            .bind(why.chars().take(120).collect::<String>())
            .bind(auth.user_id)
            .execute(&mut *tx)
            .await?;
    }
    let what = if b.commands.is_some() || b.services.is_some() {
        "environment.recipe_saved"
    } else if b.cache_enabled.is_some() {
        "environment.cache_changed"
    } else {
        "environment.settings_changed"
    };
    let after = json!({ "commands": commands, "services": b.services, "cache_enabled": b.cache_enabled, "image": b.image, "machine_size": b.machine_size, "versions": b.versions });
    audit::write(
        &mut *tx,
        Audit::person(auth.user_id, what)
            .workspace(m.workspace_id)
            .repo(Some(&repo))
            .target_named("environment", &repo)
            .before(before.map(|r| json!({ "commands": r.get::<Vec<String>, _>("setup_commands"), "services": r.get::<Vec<String>, _>("services") })).unwrap_or(Value::Null))
            .after(after)
            .req(&headers),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

/// POST /environments/{owner}/{name}/test — boots a sandbox, runs the
/// recipe and streams it (`/environments/runs/{id}/sse`). Nothing reaches
/// the repository.
pub async fn test(State(state): State<AppState>, headers: HeaderMap, Path((owner, name)): Path<(String, String)>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::RepoEnv)?;
    let repo = repo_of(&state, &m, &owner, &name).await?;
    let recipe = env::recipe(&state.db, m.workspace_id, &repo).await.map_err(|e| AppError::Internal(e.to_string()))?.ok_or_else(|| AppError::BadRequest("Set up this environment first".into()))?;
    let recipe = recipe.within_policy(super::policy::install_hosts(&state, &m).await?.as_deref());
    let running: bool = sqlx::query_scalar("select exists (select 1 from setup_runs where workspace_id = $1 and repo = $2 and kind = 'test' and status = 'running' and started_at > now() - interval '1 hour')")
        .bind(m.workspace_id)
        .bind(&repo)
        .fetch_one(&state.db)
        .await?;
    if running {
        return Err(AppError::Conflict("A test of this environment is already running.".into()));
    }
    let token = super::github_app::token_for_repo(&state, auth.user_id, &repo).await?.ok_or_else(|| AppError::BadRequest("Connect GitHub first.".into()))?;
    let run_id = Uuid::now_v7();
    let input = env::setup::Input {
        run_id,
        workspace_id: m.workspace_id,
        repo: repo.clone(),
        kind: env::setup::Kind::Test,
        conversation_id: None,
        title: "Test run".into(),
        started_by: Some(auth.user_id),
        root: env::test_dir(run_id),
        recipe,
    };
    tokio::spawn(env::setup::test(state.db.clone(), input, token));
    audit::write_logged(&state.db, Audit::person(auth.user_id, "environment.tested").workspace(m.workspace_id).repo(Some(&repo)).target_named("environment", &repo).req(&headers)).await;
    Ok(Json(json!({ "run_id": run_id })))
}

/// POST /environments/{owner}/{name}/suggest — reads the repository's root
/// files through GitHub and returns a draft recipe. Saves nothing.
pub async fn suggest(State(state): State<AppState>, headers: HeaderMap, Path((owner, name)): Path<(String, String)>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::RepoEnv)?;
    let repo = repo_of(&state, &m, &owner, &name).await?;
    let token = super::github_app::token_for_repo(&state, auth.user_id, &repo).await?.ok_or_else(|| AppError::BadRequest("Connect GitHub first.".into()))?;
    let http = crate::agent::net_guard::client();
    let (o, n) = repo.split_once('/').unwrap_or((&owner, &name));
    let listing = crate::agent::github::list_contents(http, &token, o, n, "", None).await.map_err(|e| {
        tracing::warn!(error = %e, "listing repository files");
        AppError::ServiceUnavailable("GitHub didn't answer while reading the repository.".into())
    })?;
    let present: Vec<String> = listing.as_array().into_iter().flatten().filter_map(|f| f["name"].as_str().map(str::to_owned)).collect();
    let wanted: Vec<&str> = env::suggest::WANTED.iter().copied().filter(|w| present.iter().any(|p| p == w)).collect();
    // Lockfiles are only looked for; manifests and compose files are read.
    let reads = wanted.iter().map(|f| async {
        let read = matches!(*f, "package.json" | "pyproject.toml" | "requirements.txt" | "requirements-dev.txt" | "go.mod" | "Cargo.toml" | "docker-compose.yml" | "docker-compose.yaml" | "compose.yaml");
        let text = if read {
            crate::agent::github::read_file(http, &token, o, n, f, None).await.ok().and_then(|v| v["contents"].as_str().map(|s| s.chars().take(200_000).collect())).unwrap_or_default()
        } else {
            String::new()
        };
        ((*f).to_owned(), text)
    });
    let files: Vec<(String, String)> = futures::future::join_all(reads).await;
    let s = env::suggest::from_files(&files);
    Ok(Json(json!({
        "lang": s.lang, "lock": s.lockfile, "cmds": s.commands, "services": s.services,
        "hosts": s.hosts.iter().map(|(h, w)| json!({ "h": h, "why": w, "uses": 0 })).collect::<Vec<_>>(),
        "read": s.read,
    })))
}

/// DELETE /environments/{owner}/{name}/cache
pub async fn clear_cache(State(state): State<AppState>, headers: HeaderMap, Path((owner, name)): Path<(String, String)>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::RepoEnv)?;
    let repo = repo_of(&state, &m, &owner, &name).await?;
    ensure_env(&state, m.workspace_id, &repo, auth.user_id).await?;
    sqlx::query(
        "insert into env_caches (workspace_id, repo, size_bytes, cleared_at) values ($1, $2, 0, now())
         on conflict (workspace_id, repo) do update set size_bytes = 0, cleared_at = now()",
    )
    .bind(m.workspace_id)
    .bind(&repo)
    .execute(&state.db)
    .await?;
    let dir = env::cache_dir(m.workspace_id, &repo);
    tokio::spawn(async move {
        let _ = tokio::fs::remove_dir_all(dir).await;
    });
    audit::write_logged(&state.db, Audit::person(auth.user_id, "environment.cache_cleared").workspace(m.workspace_id).repo(Some(&repo)).target_named("environment", &repo).req(&headers)).await;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct HostBody {
    pub host: String,
    #[serde(default)]
    pub reason: Option<String>,
}

/// POST /environments/{owner}/{name}/hosts
pub async fn add_host(State(state): State<AppState>, headers: HeaderMap, Path((owner, name)): Path<(String, String)>, Json(b): Json<HostBody>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::RepoEnv)?;
    let repo = repo_of(&state, &m, &owner, &name).await?;
    let host = env::normalize_host(&b.host).map_err(|e| AppError::BadRequest(e.into()))?;
    ensure_env(&state, m.workspace_id, &repo, auth.user_id).await?;
    let reason = b.reason.filter(|r| !r.trim().is_empty()).map(|r| r.chars().take(120).collect()).unwrap_or_else(|| env::default_reason(&host));
    let mut tx = state.db.begin().await?;
    let added = sqlx::query("insert into environment_hosts (workspace_id, repo, host, reason, added_by) values ($1, $2, $3, $4, $5) on conflict do nothing")
        .bind(m.workspace_id)
        .bind(&repo)
        .bind(&host)
        .bind(&reason)
        .bind(auth.user_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if added == 0 {
        return Err(AppError::Conflict(format!("{host} is already allowed.")));
    }
    sqlx::query("delete from env_blocked_hosts where workspace_id = $1 and repo = $2 and host = $3").bind(m.workspace_id).bind(&repo).bind(&host).execute(&mut *tx).await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "environment.host_allowed").workspace(m.workspace_id).repo(Some(&repo)).target_named("host", &host).after(json!({ "host": host, "reason": reason })).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "host": host, "why": reason })))
}

/// DELETE /environments/{owner}/{name}/hosts/{host}
pub async fn remove_host(State(state): State<AppState>, headers: HeaderMap, Path((owner, name, host)): Path<(String, String, String)>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::RepoEnv)?;
    let repo = repo_of(&state, &m, &owner, &name).await?;
    let host = host.to_ascii_lowercase();
    let n = sqlx::query("delete from environment_hosts where workspace_id = $1 and repo = $2 and host = $3").bind(m.workspace_id).bind(&repo).bind(&host).execute(&state.db).await?.rows_affected();
    if n == 0 {
        return Err(AppError::NotFound(format!("{host} isn't on the allowlist")));
    }
    audit::write_logged(&state.db, Audit::person(auth.user_id, "environment.host_removed").workspace(m.workspace_id).repo(Some(&repo)).target_named("host", &host).req(&headers)).await;
    Ok(Json(json!({ "ok": true })))
}

/// POST /environments/{owner}/{name}/blocked/{host}/dismiss — keep it blocked
/// and stop listing it (until setup asks for it again after a new refusal).
pub async fn dismiss_blocked(State(state): State<AppState>, headers: HeaderMap, Path((owner, name, host)): Path<(String, String, String)>) -> AppResult<Json<Value>> {
    let (_, m) = me(&state, &headers).await?;
    m.require(Perm::RepoEnv)?;
    let repo = repo_of(&state, &m, &owner, &name).await?;
    sqlx::query("update env_blocked_hosts set dismissed = true where workspace_id = $1 and repo = $2 and host = $3")
        .bind(m.workspace_id)
        .bind(&repo)
        .bind(host.to_ascii_lowercase())
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "ok": true })))
}

// ── secrets ────────────────────────────────────────────────────────────

/// Someone who may see which secrets the workspace shares.
pub(super) async fn secret_reader(state: &AppState, headers: &HeaderMap) -> AppResult<(perm::Authed, Member)> {
    let (auth, m) = me(state, headers).await?;
    if !m.can(Perm::RepoEnv) {
        m.require(Perm::RepoSecrets)?;
    }
    Ok((auth, m))
}

/// A shared secret that live sites get changes with their permission only.
async fn on_live(state: &AppState, m: &Member, name: &str) -> AppResult<()> {
    let live: bool = sqlx::query_scalar("select exists(select 1 from project_shared_secrets l join projects p on p.id = l.project_id where p.workspace_id = $1 and l.name = $2)").bind(m.workspace_id).bind(name).fetch_one(&state.db).await?;
    if live && !m.can(Perm::RepoLive) {
        return Err(AppError::Forbidden(format!("Live sites use {name}. Your role here doesn't allow changing what they get.")));
    }
    Ok(())
}

/// GET /secrets — names, where they can be used and who changed them last.
/// Never a value.
pub async fn secrets(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let (_, m) = secret_reader(&state, &headers).await?;
    let rows = sqlx::query(
        "select s.name, s.exposure, s.scope, s.updated_at,
                coalesce(u.display_name, u.email, '') as by,
                case when s.scope = 'groups' then coalesce((select array_agg(g.name order by g.name) from groups g where g.id::text = any(s.scope_list)), '{}')
                     else s.scope_list end as list,
                (select max(x.last_at) from secret_uses x where x.workspace_id = s.workspace_id and x.name = s.name and x.source = 'workspace') as used,
                (select count(*) from project_shared_secrets l join projects p on p.id = l.project_id where p.workspace_id = s.workspace_id and l.name = s.name) as sites
           from secrets s left join users u on u.id = s.updated_by
          where s.workspace_id = $1 order by s.updated_at desc",
    )
    .bind(m.workspace_id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({
        "secrets": rows.iter().map(|r| json!({
            "n": r.get::<String, _>("name"), "x": r.get::<String, _>("exposure"), "scope": r.get::<String, _>("scope"),
            "list": r.get::<Vec<String>, _>("list"), "by": r.get::<String, _>("by"), "at": r.get::<chrono::DateTime<chrono::Utc>, _>("updated_at"),
            "used": r.get::<Option<chrono::DateTime<chrono::Utc>>, _>("used"), "sites": r.get::<i64, _>("sites"),
        })).collect::<Vec<_>>(),
        "canEdit": m.can(Perm::RepoSecrets),
        "canLive": m.can(Perm::RepoLive),
    })))
}

#[derive(Deserialize)]
pub struct SecretBody {
    #[serde(default)]
    pub name: Option<String>,
    pub value: String,
    pub exposure: String,
    pub scope: String,
    #[serde(default)]
    pub list: Vec<String>,
}

/// The scope list as stored: repositories as owner/name, groups by id.
async fn scope_list(state: &AppState, m: &Member, scope: &str, list: &[String]) -> AppResult<Vec<String>> {
    match scope {
        "all" => Ok(Vec::new()),
        _ if list.is_empty() => Err(AppError::BadRequest("Choose at least one.".into())),
        "repos" => {
            let known: Vec<String> = sqlx::query_scalar(
                "select distinct repo from (select lower(repo) as repo from workspace_repos where workspace_id = $1
                   union select lower(gr.repo) from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = $1
                   union select repo from environments where workspace_id = $1
                   union select lower(repo) from conversations where workspace_id = $1 and repo is not null) r",
            )
            .bind(m.workspace_id)
            .fetch_all(&state.db)
            .await?;
            list.iter()
                .map(|r| {
                    let r = r.to_ascii_lowercase();
                    // The page shows short names; match them to full ones.
                    known.iter().find(|k| **k == r || k.rsplit('/').next() == Some(r.as_str())).cloned().ok_or_else(|| AppError::BadRequest(format!("{r} isn't a repository here")))
                })
                .collect()
        }
        "groups" => {
            let rows = sqlx::query("select id::text as id, lower(name) as name from groups where workspace_id = $1").bind(m.workspace_id).fetch_all(&state.db).await?;
            list.iter()
                .map(|g| {
                    let g = g.to_ascii_lowercase();
                    rows.iter().find(|r| r.get::<String, _>("id") == g || r.get::<String, _>("name") == g).map(|r| r.get::<String, _>("id")).ok_or_else(|| AppError::BadRequest(format!("{g} isn't a group here")))
                })
                .collect()
        }
        _ => Err(AppError::BadRequest("scope must be all, repos or groups".into())),
    }
}

fn check_secret(b: &SecretBody) -> AppResult<()> {
    if b.value.is_empty() {
        return Err(AppError::BadRequest("Paste a value to store.".into()));
    }
    if b.value.len() > 32 * 1024 {
        return Err(AppError::BadRequest("A secret holds at most 32 KB.".into()));
    }
    if !["setup", "agents"].contains(&b.exposure.as_str()) {
        return Err(AppError::BadRequest("exposure must be setup or agents".into()));
    }
    Ok(())
}

/// POST /secrets — encrypted the moment it arrives; never readable again.
pub async fn add_secret(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<SecretBody>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::RepoSecrets)?;
    let name = b.name.clone().unwrap_or_default();
    if name.is_empty() {
        return Err(AppError::BadRequest("Give it a name.".into()));
    }
    if !env::valid_secret_name(&name) {
        return Err(AppError::BadRequest("Start with a letter, then use capital letters, numbers and underscores.".into()));
    }
    check_secret(&b)?;
    let list = scope_list(&state, &m, &b.scope, &b.list).await?;
    let sealed = crate::http::kms::seal(&state.db, m.workspace_id, &b.value).await.map_err(|e| AppError::Internal(e.to_string()))?;
    let mut tx = state.db.begin().await?;
    let n = sqlx::query(
        "insert into secrets (id, workspace_id, name, ciphertext, exposure, scope, scope_list, updated_by) values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (workspace_id, name) do nothing",
    )
    .bind(Uuid::now_v7())
    .bind(m.workspace_id)
    .bind(&name)
    .bind(&sealed)
    .bind(&b.exposure)
    .bind(&b.scope)
    .bind(&list)
    .bind(auth.user_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict(format!("{name} already exists. Replace it from the list instead.")));
    }
    audit::write(&mut *tx, Audit::person(auth.user_id, "secret.created").workspace(m.workspace_id).target_named("secret", &name).after(json!({ "exposure": b.exposure, "scope": b.scope, "list": b.list })).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true, "n": name })))
}

/// PUT /secrets/{name} — a new value (the old one is destroyed) and where it may be used.
pub async fn replace_secret(State(state): State<AppState>, headers: HeaderMap, Path(name): Path<String>, Json(b): Json<SecretBody>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::RepoSecrets)?;
    on_live(&state, &m, &name).await?;
    check_secret(&b)?;
    let list = scope_list(&state, &m, &b.scope, &b.list).await?;
    let sealed = crate::http::kms::seal(&state.db, m.workspace_id, &b.value).await.map_err(|e| AppError::Internal(e.to_string()))?;
    let mut tx = state.db.begin().await?;
    let n = sqlx::query("update secrets set ciphertext = $3, exposure = $4, scope = $5, scope_list = $6, updated_by = $7, updated_at = now() where workspace_id = $1 and name = $2")
        .bind(m.workspace_id)
        .bind(&name)
        .bind(&sealed)
        .bind(&b.exposure)
        .bind(&b.scope)
        .bind(&list)
        .bind(auth.user_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::NotFound(format!("no secret called {name}")));
    }
    audit::write(&mut *tx, Audit::person(auth.user_id, "secret.replaced").workspace(m.workspace_id).target_named("secret", &name).after(json!({ "exposure": b.exposure, "scope": b.scope, "list": b.list })).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

/// DELETE /secrets/{name}
pub async fn delete_secret(State(state): State<AppState>, headers: HeaderMap, Path(name): Path<String>) -> AppResult<Json<Value>> {
    let (auth, m) = me(&state, &headers).await?;
    m.require(Perm::RepoSecrets)?;
    on_live(&state, &m, &name).await?;
    let mut tx = state.db.begin().await?;
    let n = sqlx::query("delete from secrets where workspace_id = $1 and name = $2").bind(m.workspace_id).bind(&name).execute(&mut *tx).await?.rows_affected();
    if n == 0 {
        return Err(AppError::NotFound(format!("no secret called {name}")));
    }
    audit::write(&mut *tx, Audit::person(auth.user_id, "secret.deleted").workspace(m.workspace_id).target_named("secret", &name).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

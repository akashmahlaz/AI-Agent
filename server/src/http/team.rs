//! The team's settings and the endpoints that talk to running agents.
//!
//!   GET    /agents                     the team, custom agents, policy, mode
//!   POST   /agents                     add a custom agent
//!   PUT    /agents/{key}               change an agent (route, effort, guard…)
//!   DELETE /agents/{key}               remove a custom agent
//!   POST   /agents/mode                team or one agent alone
//!   POST   /agent/runs/{id}/respond    answer an agent's question
//!   GET    /agent/conversations/{id}/team          plan, agents, checks, review, PR
//!   PUT    /agent/conversations/{id}/plan          the person edits the plan
//!   POST   /agent/conversations/{id}/plan/approve  the person approves it
//!   GET/POST /agent/conversations/{id}/review-comments, PATCH …/{cid}

use std::collections::HashMap;

use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Perm, TaskAccess},
};
use crate::{
    agent::team::{self, AgentSlot, Guards, Route, TeamConfig},
    http::error::{AppError, AppResult},
    state::AppState,
};

pub(crate) fn internal(e: anyhow::Error) -> AppError {
    AppError::Internal(e.to_string())
}

/// The workspace policy every agent follows, until the workspace sets its own.
const DEFAULT_POLICY: [&str; 2] = [
    "Never commit secrets, keys or customer data, even in tests.",
    "Every change needs a test, or a sentence in the pull request saying why not.",
];

/// A built-in agent's settings before anyone changes them: route, effort,
/// guard (on, number).
fn built_in_defaults(key: &str) -> (&'static str, &'static str, bool, Option<i64>) {
    match key {
        "P" => ("Auto", "High", true, Some(400)),
        "C" => ("Auto", "High", true, Some(40)),
        "T" => ("Balanced", "Medium", false, None),
        _ => ("Deep", "High", true, None),
    }
}

const ROUTES: [&str; 5] = ["Auto", "Deep", "Balanced", "Fast", "Your provider key"];

/// How hard an agent thinks, for the provider's reasoning setting.
fn reasoning(route: &str, effort: &str) -> String {
    match route {
        "Fast" => "low".into(),
        "Deep" => "high".into(),
        "Balanced" => "medium".into(),
        _ => effort.to_ascii_lowercase(),
    }
}

struct Row_ {
    key: String,
    builtin: bool,
    name: String,
    kind: Option<String>,
    colour: Option<String>,
    when: String,
    globs: String,
    repos: Vec<String>,
    route: String,
    provider: Option<String>,
    effort: String,
    guard: Value,
    extra: String,
    instructions: String,
    enabled: bool,
    by: Option<String>,
}

async fn rows(state: &AppState, ws: Uuid) -> AppResult<Vec<Row_>> {
    let rs = sqlx::query(
        "select a.key, a.builtin, a.name, a.kind, a.colour, a.when_mode, a.globs, a.repos, a.route, a.provider, a.effort, a.guard,
                a.extra, a.system_prompt, a.enabled, coalesce(u.display_name, u.email) as by
           from agents a left join users u on u.id = a.created_by
          where a.workspace_id = $1 order by a.builtin desc, a.created_at",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    rs.iter()
        .map(|r| {
            Ok(Row_ {
                key: r.try_get::<Option<String>, _>("key")?.unwrap_or_default(),
                builtin: r.try_get("builtin")?,
                name: r.try_get("name")?,
                kind: r.try_get("kind")?,
                colour: r.try_get("colour")?,
                when: r.try_get("when_mode")?,
                globs: r.try_get("globs")?,
                repos: r.try_get("repos")?,
                route: r.try_get("route")?,
                provider: r.try_get("provider")?,
                effort: r.try_get("effort")?,
                guard: r.try_get("guard")?,
                extra: r.try_get("extra")?,
                instructions: r.try_get("system_prompt")?,
                enabled: r.try_get("enabled")?,
                by: r.try_get("by")?,
            })
        })
        .collect()
}

async fn mode(state: &AppState, ws: Uuid) -> AppResult<String> {
    Ok(sqlx::query_scalar("select agent_mode from workspaces where id = $1")
        .bind(ws)
        .fetch_optional(&state.db)
        .await?
        .unwrap_or_else(|| "single".to_owned()))
}

async fn policy(state: &AppState, ws: Uuid) -> AppResult<Vec<String>> {
    let rules: Option<Value> = sqlx::query_scalar("select rules->'agentPolicy' from workspaces where id = $1")
        .bind(ws)
        .fetch_optional(&state.db)
        .await?
        .flatten();
    Ok(match rules.as_ref().and_then(Value::as_array) {
        Some(list) => list.iter().filter_map(Value::as_str).map(str::to_owned).collect(),
        None => DEFAULT_POLICY.iter().map(|s| (*s).to_owned()).collect(),
    })
}

/// The team for a run in this workspace, or None when the workspace has
/// one agent work alone.
pub async fn config(state: &AppState, ws: Uuid, user_id: Uuid) -> AppResult<Option<TeamConfig>> {
    if mode(state, ws).await? == "single" {
        return Ok(None);
    }
    config_any(state, ws, user_id).await.map(Some)
}

/// The team whatever the mode (an @mention reaches one agent even when the
/// workspace has one agent work alone).
pub async fn config_any(state: &AppState, ws: Uuid, user_id: Uuid) -> AppResult<TeamConfig> {
    let rows = rows(state, ws).await?;
    let mut cfg = TeamConfig { policy: policy(state, ws).await?, ..Default::default() };
    let mut guards = Guards::default();
    let mut settings: Vec<(String, String, String, Option<String>)> = Vec::new();
    for (key, _, _, _) in team::BUILT_IN {
        let (route, effort, on, num) = built_in_defaults(key);
        let row = rows.iter().find(|r| r.builtin && r.key == key);
        let mut slot = AgentSlot::built_in(key).expect("built-in agent");
        let guard_on = row.and_then(|r| r.guard.get("on").and_then(Value::as_bool)).unwrap_or(on);
        let guard_num = row.and_then(|r| r.guard.get("num").and_then(Value::as_i64)).or(num);
        if guard_on {
            match key {
                "P" => guards.plan_lines = guard_num.map(|n| n.max(1) as u32),
                "C" => guards.max_files = guard_num.map(|n| n.max(1) as u32),
                "T" => guards.full_suite = true,
                _ => guards.reviewer_must_approve = true,
            }
        }
        if let Some(r) = row {
            slot.instructions = r.extra.clone();
        }
        settings.push((
            key.to_owned(),
            row.map(|r| r.route.clone()).unwrap_or_else(|| route.into()),
            row.map(|r| r.effort.clone()).unwrap_or_else(|| effort.into()),
            row.and_then(|r| r.provider.clone()),
        ));
        cfg.agents.push(slot);
    }
    for r in rows.iter().filter(|r| !r.builtin && r.enabled && !r.key.is_empty()) {
        cfg.agents.push(AgentSlot {
            key: r.key.clone(),
            role: team::role_of_kind(r.kind.as_deref().unwrap_or("code")).to_owned(),
            name: r.name.clone(),
            tone: r.colour.clone().unwrap_or_else(|| "p5".into()),
            custom: true,
            instructions: r.instructions.clone(),
            when: r.when.clone(),
            globs: r.globs.clone(),
        });
        settings.push((r.key.clone(), r.route.clone(), r.effort.clone(), r.provider.clone()));
    }
    cfg.guards = guards;
    // Routes: an agent wired to a provider thinks with that provider's
    // model; the rest keep the task's own model at their effort.
    let mut keys: HashMap<String, Option<(String, String, bool, String)>> = HashMap::new();
    for (key, route, effort, provider) in settings {
        let level = reasoning(&route, &effort);
        cfg.efforts.insert(key.clone(), level.clone());
        let Some(provider) = provider.filter(|p| !p.is_empty()) else { continue };
        if !keys.contains_key(&provider) {
            let access = super::agent::provider_access(state, user_id, &provider).await.ok().flatten();
            let model = match &access {
                Some(_) => provider_model(state, user_id, &provider).await?,
                None => None,
            };
            keys.insert(provider.clone(), access.zip(model).map(|((k, u, c), m)| (k, u, c, m)));
        }
        if let Some(Some((api_key, base_url, custom_endpoint, model))) = keys.get(&provider) {
            // A provider with a model per effort tier: a Fast agent thinks
            // with its Fast model, as the lead does.
            let model = if level == "low" {
                let fast: Option<String> = sqlx::query_scalar("select tier_models->>'fast' from provider_profiles where user_id = $1 and provider = $2").bind(user_id).bind(&provider).fetch_optional(&state.db).await?.flatten();
                fast.filter(|m| !m.is_empty()).unwrap_or_else(|| model.clone())
            } else {
                model.clone()
            };
            cfg.routes.insert(
                key,
                Route {
                    provider: provider.clone(),
                    model,
                    api_key: api_key.clone(),
                    base_url: base_url.clone(),
                    custom_endpoint: *custom_endpoint,
                    reasoning: Some(level),
                },
            );
        }
    }
    // Free has the Planner and Coder; the Tester and Reviewer come with Pro.
    if !super::plans::of(&state.db, ws).await?.full_team() {
        cfg.agents.retain(|a| !matches!(a.role.as_str(), "tester" | "reviewer"));
        cfg.guards.full_suite = false;
        cfg.guards.reviewer_must_approve = false;
    }
    Ok(cfg)
}

/// The model a provider's profile uses: its default, or its first model.
async fn provider_model(state: &AppState, user_id: Uuid, provider: &str) -> AppResult<Option<String>> {
    let row = sqlx::query("select default_model, models from provider_profiles where user_id = $1 and provider = $2")
        .bind(user_id)
        .bind(provider)
        .fetch_optional(&state.db)
        .await?;
    let Some(r) = row else { return Ok(None) };
    let default: Option<String> = r.try_get("default_model")?;
    if let Some(m) = default.and_then(|d| d.strip_prefix(&format!("{provider}/")).map(str::to_owned)) {
        return Ok(Some(m));
    }
    let models: Value = r.try_get("models")?;
    Ok(models.as_array().and_then(|a| a.first()).and_then(Value::as_str).map(str::to_owned))
}

/// Tasks each agent worked on this month.
async fn task_counts(state: &AppState, ws: Uuid) -> AppResult<HashMap<String, i64>> {
    let rows = sqlx::query(
        "select agent_key, count(distinct conversation_id) as n from runs
          where workspace_id = $1 and created_at >= date_trunc('month', now()) and agent_key is not null
          group by agent_key",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    rows.iter().map(|r| Ok((r.try_get("agent_key")?, r.try_get("n")?))).collect()
}

/// GET /agents
pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require(Perm::TaskRead)?;
    let rows = rows(&state, m.workspace_id).await?;
    let counts = task_counts(&state, m.workspace_id).await?;
    let team: Vec<Value> = team::BUILT_IN
        .iter()
        .map(|(key, role, name, tone)| {
            let (route, effort, on, num) = built_in_defaults(key);
            let row = rows.iter().find(|r| r.builtin && r.key == *key);
            json!({
                "k": key, "n": name, "c": tone, "roleKey": role,
                "route": row.map(|r| r.route.as_str()).unwrap_or(route),
                "eff": row.map(|r| r.effort.as_str()).unwrap_or(effort),
                "provider": row.and_then(|r| r.provider.clone()),
                "tasks": counts.get(*key).copied().unwrap_or(0),
                "opt": {
                    "on": row.and_then(|r| r.guard.get("on").and_then(Value::as_bool)).unwrap_or(on),
                    "num": row.and_then(|r| r.guard.get("num").and_then(Value::as_i64)).or(num),
                },
                "extra": row.map(|r| r.extra.as_str()).unwrap_or(""),
            })
        })
        .collect();
    let customs: Vec<Value> = rows
        .iter()
        .filter(|r| !r.builtin)
        .map(|r| {
            json!({
                "k": r.key, "n": r.name, "c": r.colour.clone().unwrap_or_else(|| "p5".into()),
                "kind": r.kind.clone().unwrap_or_else(|| "code".into()),
                "when": r.when, "glob": r.globs, "repos": r.repos,
                "route": r.route, "eff": r.effort, "provider": r.provider,
                "on": r.enabled, "by": r.by.clone().unwrap_or_default(),
                "tasks": counts.get(&r.key).copied().unwrap_or(0),
                "ins": r.instructions,
            })
        })
        .collect();
    Ok(Json(json!({
        "mode": mode(&state, m.workspace_id).await?,
        "team": team,
        "customs": customs,
        "policy": policy(&state, m.workspace_id).await?,
        "canEdit": m.can(Perm::PolicyEdit),
    })))
}

#[derive(Deserialize, Default)]
pub struct AgentBody {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub colour: Option<String>,
    #[serde(default)]
    pub when: Option<String>,
    #[serde(default)]
    pub glob: Option<String>,
    #[serde(default)]
    pub repos: Option<Vec<String>>,
    #[serde(default)]
    pub route: Option<String>,
    /// The provider it thinks with; "" goes back to the task's own model.
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default)]
    pub on: Option<bool>,
    #[serde(default)]
    pub opt: Option<Value>,
    #[serde(default)]
    pub extra: Option<String>,
    #[serde(default)]
    pub instructions: Option<String>,
}

fn check(b: &AgentBody) -> AppResult<()> {
    if let Some(r) = &b.route {
        if !ROUTES.contains(&r.as_str()) {
            return Err(AppError::BadRequest("route must be Auto, Deep, Balanced, Fast or Your provider key".into()));
        }
    }
    if let Some(e) = &b.effort {
        if !matches!(e.as_str(), "Low" | "Medium" | "High") {
            return Err(AppError::BadRequest("effort must be Low, Medium or High".into()));
        }
    }
    if let Some(k) = &b.kind {
        if !matches!(k.as_str(), "review" | "code" | "test" | "plan") {
            return Err(AppError::BadRequest("kind must be review, code, test or plan".into()));
        }
    }
    if let Some(w) = &b.when {
        if !matches!(w.as_str(), "all" | "glob" | "mention") {
            return Err(AppError::BadRequest("when must be all, glob or mention".into()));
        }
    }
    if let Some(p) = &b.provider {
        if p.len() > 40 || !p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            return Err(AppError::BadRequest("unknown provider".into()));
        }
    }
    if b.name.as_ref().is_some_and(|n| n.trim().is_empty() || n.chars().count() > 40) {
        return Err(AppError::BadRequest("the name needs 1 to 40 characters".into()));
    }
    if b.instructions.as_ref().is_some_and(|t| t.len() > 8000) || b.extra.as_ref().is_some_and(|t| t.len() > 2000) {
        return Err(AppError::BadRequest("that's too long".into()));
    }
    Ok(())
}

async fn editor(state: &AppState, headers: &HeaderMap) -> AppResult<perm::Member> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::current(state, &auth).await?;
    m.require(Perm::PolicyEdit)?;
    Ok(m)
}

/// PUT /agents/{key}
pub async fn update(State(state): State<AppState>, headers: HeaderMap, Path(key): Path<String>, Json(b): Json<AgentBody>) -> AppResult<Json<Value>> {
    let m = editor(&state, &headers).await?;
    check(&b)?;
    let builtin = team::BUILT_IN.iter().find(|x| x.0 == key);
    if let Some((k, _, name, tone)) = builtin {
        let (route, effort, on, num) = built_in_defaults(k);
        let guard = b.opt.clone().map(|o| json!({ "on": o.get("on").and_then(Value::as_bool).unwrap_or(on), "num": o.get("num").and_then(Value::as_i64).or(num) }));
        sqlx::query(
            "insert into agents (id, user_id, workspace_id, key, builtin, name, colour, route, provider, effort, guard, extra, created_by)
             values ($1, $2, $3, $4, true, $5, $6, coalesce($7, $8), nullif($9, ''), coalesce($10, $11), coalesce($12, $13), coalesce($14, ''), $2)
             on conflict (workspace_id, key) where workspace_id is not null do update set
                route = coalesce($7, agents.route),
                provider = case when $9::text is null then agents.provider else nullif($9, '') end,
                effort = coalesce($10, agents.effort),
                guard = coalesce($12, agents.guard),
                extra = coalesce($14, agents.extra),
                updated_at = now()",
        )
        .bind(Uuid::now_v7())
        .bind(m.user_id)
        .bind(m.workspace_id)
        .bind(k)
        .bind(name)
        .bind(tone)
        .bind(b.route.as_deref())
        .bind(route)
        .bind(b.provider.as_deref())
        .bind(b.effort.as_deref())
        .bind(effort)
        .bind(guard)
        .bind(json!({ "on": on, "num": num }))
        .bind(b.extra.as_deref())
        .execute(&state.db)
        .await?;
    } else {
        let done = sqlx::query(
            "update agents set name = coalesce($3, name), kind = coalesce($4, kind), colour = coalesce($5, colour),
                    when_mode = coalesce($6, when_mode), globs = coalesce($7, globs), repos = coalesce($8, repos),
                    route = coalesce($9, route), provider = case when $10::text is null then provider else nullif($10, '') end,
                    effort = coalesce($11, effort), enabled = coalesce($12, enabled), system_prompt = coalesce($13, system_prompt),
                    updated_at = now()
              where workspace_id = $1 and key = $2 and not builtin",
        )
        .bind(m.workspace_id)
        .bind(&key)
        .bind(b.name.as_deref().map(str::trim))
        .bind(b.kind.as_deref())
        .bind(b.colour.as_deref())
        .bind(b.when.as_deref())
        .bind(b.glob.as_deref())
        .bind(b.repos.as_deref())
        .bind(b.route.as_deref())
        .bind(b.provider.as_deref())
        .bind(b.effort.as_deref())
        .bind(b.on)
        .bind(b.instructions.as_deref())
        .execute(&state.db)
        .await?
        .rows_affected();
        if done == 0 {
            return Err(AppError::NotFound("no such agent".into()));
        }
    }
    audit::write(&state.db, Audit::person(m.user_id, "agent.changed").workspace(m.workspace_id).target_named("agent", &key).after(json!({ "route": b.route, "effort": b.effort, "provider": b.provider, "on": b.on, "opt": b.opt })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "key": key })))
}

/// The letter for a new agent: the first letter of its name that no other
/// agent uses, else the first free letter.
fn free_letter(name: &str, taken: &[String]) -> Option<String> {
    let free = |c: char| !taken.iter().any(|t| t.eq_ignore_ascii_case(&c.to_string()));
    name.chars()
        .filter(char::is_ascii_alphabetic)
        .map(|c| c.to_ascii_uppercase())
        .find(|c| free(*c))
        .or_else(|| ('A'..='Z').find(|c| free(*c)))
        .map(|c| c.to_string())
}

/// POST /agents
pub async fn create(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<AgentBody>) -> AppResult<Json<Value>> {
    let m = editor(&state, &headers).await?;
    check(&b)?;
    let name = b.name.as_deref().map(str::trim).filter(|n| !n.is_empty()).ok_or_else(|| AppError::BadRequest("the agent needs a name".into()))?;
    let mut taken: Vec<String> = sqlx::query_scalar("select key from agents where workspace_id = $1 and key is not null")
        .bind(m.workspace_id)
        .fetch_all(&state.db)
        .await?;
    taken.extend(team::BUILT_IN.iter().map(|b| b.0.to_owned()));
    let key = free_letter(name, &taken).ok_or_else(|| AppError::Conflict("every letter is taken; remove an agent first".into()))?;
    sqlx::query(
        "insert into agents (id, user_id, workspace_id, key, builtin, name, kind, colour, when_mode, globs, repos, route, provider, effort, system_prompt, enabled, created_by)
         values ($1, $2, $3, $4, false, $5, $6, $7, $8, $9, $10, $11, nullif($12, ''), $13, $14, true, $2)",
    )
    .bind(Uuid::now_v7())
    .bind(m.user_id)
    .bind(m.workspace_id)
    .bind(&key)
    .bind(name)
    .bind(b.kind.as_deref().unwrap_or("review"))
    .bind(b.colour.as_deref().unwrap_or("p5"))
    .bind(b.when.as_deref().unwrap_or("mention"))
    .bind(b.glob.as_deref().unwrap_or(""))
    .bind(b.repos.clone().unwrap_or_default())
    .bind(b.route.as_deref().unwrap_or("Auto"))
    .bind(b.provider.as_deref())
    .bind(b.effort.as_deref().unwrap_or("High"))
    .bind(b.instructions.as_deref().unwrap_or(""))
    .execute(&state.db)
    .await?;
    audit::write(&state.db, Audit::person(m.user_id, "agent.created").workspace(m.workspace_id).target_named("agent", name).after(json!({ "key": key, "kind": b.kind, "when": b.when })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "key": key, "handle": format!("@{}", team::handle(name)) })))
}

/// DELETE /agents/{key}
pub async fn remove(State(state): State<AppState>, headers: HeaderMap, Path(key): Path<String>) -> AppResult<Json<Value>> {
    let m = editor(&state, &headers).await?;
    let gone = sqlx::query("delete from agents where workspace_id = $1 and key = $2 and not builtin")
        .bind(m.workspace_id)
        .bind(&key)
        .execute(&state.db)
        .await?
        .rows_affected();
    if gone == 0 {
        return Err(AppError::NotFound("no such custom agent".into()));
    }
    audit::write(&state.db, Audit::person(m.user_id, "agent.removed").workspace(m.workspace_id).target_named("agent", &key).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct ModeBody {
    pub mode: String,
}

/// POST /agents/mode
pub async fn set_mode(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<ModeBody>) -> AppResult<Json<Value>> {
    let m = editor(&state, &headers).await?;
    if !matches!(b.mode.as_str(), "team" | "single") {
        return Err(AppError::BadRequest("mode must be team or single".into()));
    }
    sqlx::query("update workspaces set agent_mode = $2, updated_at = now() where id = $1")
        .bind(m.workspace_id)
        .bind(&b.mode)
        .execute(&state.db)
        .await?;
    audit::write(&state.db, Audit::person(m.user_id, "agent.mode_changed").workspace(m.workspace_id).after(json!({ "mode": b.mode })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "mode": b.mode })))
}

// ── Questions ──────────────────────────────────────────────────────────

#[derive(Deserialize)]
pub struct RespondBody {
    #[serde(default, alias = "questionId")]
    pub question_id: Option<Uuid>,
    pub answer: String,
}

/// Who may answer a task's question: its starter, or an owner or admin.
pub(crate) async fn may_answer(state: &AppState, auth: &perm::Authed, conversation: Uuid) -> AppResult<perm::Task> {
    match perm::task(state, auth, conversation, TaskAccess::Write).await {
        Ok(t) => Ok(t),
        Err(e) => {
            let t = perm::task(state, auth, conversation, TaskAccess::Read).await.map_err(|_| e)?;
            t.member.require_admin()?;
            Ok(t)
        }
    }
}

/// Delivers an answer: to the waiting run when there is one, else starts
/// a new run in the task with the answer as the message. Returns whether a
/// waiting run took it.
pub(crate) async fn deliver(state: &AppState, headers: &HeaderMap, auth: &perm::Authed, question: Uuid, answer: &str) -> AppResult<bool> {
    let row = sqlx::query("select q.conversation_id, q.question from run_questions q where q.id = $1")
        .bind(question)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such question".into()))?;
    let conversation: Uuid = row.try_get("conversation_id")?;
    if team::deliver(question, answer.to_owned()) {
        return Ok(true);
    }
    // The run that asked is gone (a restart): carry on in a new run.
    let asked: String = row.try_get("question")?;
    let payload: crate::agent::types::RunRequest = serde_json::from_value(json!({
        "prompt": format!("You asked: {asked}\nMy answer: {answer}"),
        "conversation_id": conversation,
    }))
    .map_err(|e| AppError::Internal(e.to_string()))?;
    let _ = auth;
    let _ = super::agent::create_run(State(state.clone()), headers.clone(), Json(payload)).await?;
    Ok(false)
}

/// POST /agent/runs/{id}/respond — the question card's answer.
pub async fn respond(State(state): State<AppState>, headers: HeaderMap, Path(run_id): Path<Uuid>, Json(b): Json<RespondBody>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let answer = b.answer.trim();
    if answer.is_empty() || answer.len() > 4000 {
        return Err(AppError::BadRequest("the answer needs 1 to 4000 characters".into()));
    }
    // The question: the one named, else the open one of this run or the
    // agents it handed work to.
    let row = sqlx::query(
        "select q.id, q.conversation_id from run_questions q join runs r on r.id = q.run_id
          where ($2::uuid is not null and q.id = $2 and (r.id = $1 or r.parent_run_id = $1 or q.conversation_id = (select conversation_id from runs where id = $1)))
             or ($2::uuid is null and q.answered_at is null and (r.id = $1 or r.parent_run_id = $1))
          order by q.created_at desc limit 1",
    )
    .bind(run_id)
    .bind(b.question_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("no question is waiting on this run".into()))?;
    let question: Uuid = row.try_get("id")?;
    let conversation: Uuid = row.try_get("conversation_id")?;
    let task = may_answer(&state, &auth, conversation).await?;
    if !team::record_answer(&state.db, question, answer, Some(auth.user_id)).await.map_err(internal)? {
        return Err(AppError::Conflict("that question was already answered".into()));
    }
    let resumed = deliver(&state, &headers, &auth, question, answer).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "task.answered").workspace(task.workspace_id).target("task", conversation, None).after(json!({ "question": question, "answer": answer })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "questionId": question, "resumed": resumed })))
}

// ── The task's team view ───────────────────────────────────────────────

/// The task's team state, for the main window, review page and board.
pub(crate) async fn team_view(state: &AppState, conversation: Uuid) -> AppResult<Value> {
    let r = sqlx::query(
        "select task_state, current_step, team_state, plan, diff_added, diff_removed, diff_files, changed_files, checks, review, summary,
                pr_number, pr_url, pr_state, pr_checks, merged_at, closed_at, state_changed_at
           from conversations where id = $1",
    )
    .bind(conversation)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("no such task".into()))?;
    let question = sqlx::query(
        "select q.id, q.run_id, q.agent_key, q.question, q.options, q.context, q.created_at, coalesce(r.parent_run_id, r.id) as lead
           from run_questions q join runs r on r.id = q.run_id
          where q.conversation_id = $1 and q.answered_at is null order by q.created_at desc limit 1",
    )
    .bind(conversation)
    .fetch_optional(&state.db)
    .await?;
    let question = match question {
        Some(q) => json!({
            "id": q.try_get::<Uuid, _>("id")?, "runId": q.try_get::<Uuid, _>("lead")?, "agent": q.try_get::<Option<String>, _>("agent_key")?,
            "question": q.try_get::<String, _>("question")?, "options": q.try_get::<Value, _>("options")?,
            "context": q.try_get::<Value, _>("context")?, "createdAt": q.try_get::<chrono::DateTime<chrono::Utc>, _>("created_at")?,
        }),
        None => Value::Null,
    };
    let checks = sqlx::query(
        "select command, status, passed, failed, duration_ms, summary, output_tail, created_at from run_checks
          where conversation_id = $1 order by created_at desc limit 20",
    )
    .bind(conversation)
    .fetch_all(&state.db)
    .await?
    .iter()
    .map(|c| {
        Ok(json!({
            "command": c.try_get::<String, _>("command")?, "status": c.try_get::<String, _>("status")?,
            "passed": c.try_get::<i32, _>("passed")?, "failed": c.try_get::<i32, _>("failed")?,
            "durationMs": c.try_get::<Option<i64>, _>("duration_ms")?, "summary": c.try_get::<String, _>("summary")?,
            "outputTail": c.try_get::<String, _>("output_tail")?, "at": c.try_get::<chrono::DateTime<chrono::Utc>, _>("created_at")?,
        }))
    })
    .collect::<AppResult<Vec<Value>>>()?;
    let breaks = sqlx::query("select title, how, test_name, broke, fixed from break_attempts where conversation_id = $1 order by created_at limit 50")
        .bind(conversation)
        .fetch_all(&state.db)
        .await?
        .iter()
        .map(|b| {
            Ok(json!({
                "title": b.try_get::<String, _>("title")?, "how": b.try_get::<String, _>("how")?, "test": b.try_get::<Option<String>, _>("test_name")?,
                "broke": b.try_get::<bool, _>("broke")?, "fixed": b.try_get::<bool, _>("fixed")?,
            }))
        })
        .collect::<AppResult<Vec<Value>>>()?;
    let runs = sqlx::query(
        "select id, agent_key, agent_role, status, started_at, completed_at, parent_run_id from runs
          where conversation_id = $1 order by created_at desc limit 40",
    )
    .bind(conversation)
    .fetch_all(&state.db)
    .await?
    .iter()
    .map(|x| {
        let started: Option<chrono::DateTime<chrono::Utc>> = x.try_get("started_at")?;
        let ended: Option<chrono::DateTime<chrono::Utc>> = x.try_get("completed_at")?;
        Ok(json!({
            "id": x.try_get::<Uuid, _>("id")?, "agent": x.try_get::<Option<String>, _>("agent_key")?,
            "role": x.try_get::<Option<String>, _>("agent_role")?, "status": x.try_get::<String, _>("status")?,
            "parentRunId": x.try_get::<Option<Uuid>, _>("parent_run_id")?, "startedAt": started, "completedAt": ended,
            "ms": match (started, ended) { (Some(a), Some(b)) => Some((b - a).num_milliseconds()), _ => None },
        }))
    })
    .collect::<AppResult<Vec<Value>>>()?;
    Ok(json!({
        "state": r.try_get::<String, _>("task_state")?,
        "stateChangedAt": r.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("state_changed_at")?,
        "step": r.try_get::<Option<String>, _>("current_step")?,
        "agents": r.try_get::<Value, _>("team_state")?,
        "plan": r.try_get::<Option<Value>, _>("plan")?,
        "diff": { "added": r.try_get::<i32, _>("diff_added")?, "removed": r.try_get::<i32, _>("diff_removed")?, "files": r.try_get::<i32, _>("diff_files")?, "top": r.try_get::<Value, _>("changed_files")? },
        "checks": r.try_get::<Option<Value>, _>("checks")?,
        "checkRuns": checks,
        "breaks": breaks,
        "review": r.try_get::<Option<Value>, _>("review")?,
        "summary": r.try_get::<Value, _>("summary")?,
        "pr": { "number": r.try_get::<Option<i32>, _>("pr_number")?, "url": r.try_get::<Option<String>, _>("pr_url")?, "state": r.try_get::<Option<String>, _>("pr_state")?, "checks": r.try_get::<Option<Value>, _>("pr_checks")?, "mergedAt": r.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("merged_at")? },
        "question": question,
        "runs": runs,
    }))
}

/// GET /agent/conversations/{id}/team
pub async fn get_team(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    perm::task(&state, &auth, id, TaskAccess::Read).await?;
    Ok(Json(team_view(&state, id).await?))
}

#[derive(Deserialize)]
pub struct PlanBody {
    pub steps: Vec<Value>,
}

/// PUT /agent/conversations/{id}/plan — the person edits the plan. The
/// Planner reads the edit the next time an agent reports back.
pub async fn edit_plan(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<PlanBody>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = may_answer(&state, &auth, id).await?;
    let steps: Vec<Value> = b
        .steps
        .iter()
        .take(30)
        .filter_map(|s| {
            let text = s.get("text").and_then(Value::as_str)?.trim();
            (!text.is_empty()).then(|| {
                let status = match s.get("status").and_then(Value::as_str) {
                    Some("active") => "active",
                    Some("done") => "done",
                    _ => "pending",
                };
                json!({ "text": text.chars().take(300).collect::<String>(), "agent": s.get("agent").and_then(Value::as_str).unwrap_or("C"), "status": status })
            })
        })
        .collect();
    if steps.is_empty() {
        return Err(AppError::BadRequest("the plan needs at least one step".into()));
    }
    let plan: Value = sqlx::query_scalar(
        "update conversations set plan = coalesce(plan, '{}'::jsonb) || jsonb_build_object('steps', $2::jsonb, 'editedBy', $3::text, 'updatedAt', now())
          where id = $1 returning plan",
    )
    .bind(id)
    .bind(Value::Array(steps))
    .bind(auth.user_id.to_string())
    .fetch_one(&state.db)
    .await?;
    crate::live::publish_task(&state.db, task.workspace_id, id, "task.plan", json!({ "id": id, "plan": plan })).await;
    audit::write(&state.db, Audit::person(auth.user_id, "task.plan_edited").workspace(task.workspace_id).target("task", id, None).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "plan": plan })))
}

/// POST /agent/conversations/{id}/plan/approve — also answers the
/// Planner's approval question when one waits.
pub async fn approve_plan(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = may_answer(&state, &auth, id).await?;
    let plan: Option<Value> = sqlx::query_scalar(
        "update conversations set plan = coalesce(plan, '{}'::jsonb) || jsonb_build_object('approved', true, 'approvedBy', $2::text)
          where id = $1 returning plan",
    )
    .bind(id)
    .bind(auth.user_id.to_string())
    .fetch_optional(&state.db)
    .await?;
    crate::live::publish_task(&state.db, task.workspace_id, id, "task.plan", json!({ "id": id, "plan": plan })).await;
    // A waiting approval question gets the answer.
    let waiting: Option<Uuid> = sqlx::query_scalar(
        "select id from run_questions where conversation_id = $1 and answered_at is null and agent_key = 'P' order by created_at desc limit 1",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?;
    let mut resumed = false;
    if let Some(q) = waiting {
        if team::record_answer(&state.db, q, "Approve the plan", Some(auth.user_id)).await.map_err(internal)? {
            resumed = deliver(&state, &headers, &auth, q, "Approve the plan").await?;
        }
    }
    audit::write(&state.db, Audit::person(auth.user_id, "task.plan_approved").workspace(task.workspace_id).target("task", id, None).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "plan": plan, "resumed": resumed })))
}

// ── Review notes ───────────────────────────────────────────────────────

fn note_json(r: &sqlx::postgres::PgRow) -> AppResult<Value> {
    Ok(json!({
        "id": r.try_get::<Uuid, _>("id")?, "path": r.try_get::<String, _>("path")?, "side": r.try_get::<String, _>("side")?,
        "line": r.try_get::<i32, _>("line")?, "author": r.try_get::<String, _>("author_kind")?,
        "agent": r.try_get::<Option<String>, _>("agent_key")?, "userId": r.try_get::<Option<Uuid>, _>("user_id")?,
        "name": r.try_get::<Option<String>, _>("name")?,
        "body": r.try_get::<String, _>("body")?, "severity": r.try_get::<String, _>("severity")?,
        "state": r.try_get::<String, _>("state")?, "createdAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("created_at")?,
    }))
}

macro_rules! note_select {
    ($tail:literal) => {
        concat!(
            "select c.id, c.path, c.side, c.line, c.author_kind, c.agent_key, c.user_id, c.body, c.severity, c.state, c.created_at,
                    coalesce(u.display_name, u.email) as name
               from review_comments c left join users u on u.id = c.user_id ",
            $tail
        )
    };
}

/// GET /agent/conversations/{id}/review-comments
pub async fn list_notes(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    perm::task(&state, &auth, id, TaskAccess::Read).await?;
    let rows = sqlx::query(note_select!("where c.conversation_id = $1 order by c.created_at"))
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let notes = rows.iter().map(note_json).collect::<AppResult<Vec<_>>>()?;
    Ok(Json(json!({ "comments": notes })))
}

#[derive(Deserialize)]
pub struct NoteBody {
    pub path: String,
    pub line: i32,
    #[serde(default)]
    pub side: Option<String>,
    pub body: String,
}

/// POST /agent/conversations/{id}/review-comments — a person's note.
pub async fn add_note(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<NoteBody>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::Read).await?;
    let body = b.body.trim();
    if body.is_empty() || body.len() > 8000 || b.line < 1 || b.path.is_empty() || b.path.contains("..") || b.path.starts_with('/') {
        return Err(AppError::BadRequest("a note needs a file, a line and some words".into()));
    }
    let side = if b.side.as_deref() == Some("LEFT") { "LEFT" } else { "RIGHT" };
    let nid = Uuid::now_v7();
    sqlx::query(
        "insert into review_comments (id, conversation_id, path, side, line, author_kind, user_id, body) values ($1, $2, $3, $4, $5, 'person', $6, $7)",
    )
    .bind(nid)
    .bind(id)
    .bind(&b.path)
    .bind(side)
    .bind(b.line)
    .bind(auth.user_id)
    .bind(body)
    .execute(&state.db)
    .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "review.note_added").workspace(task.workspace_id).target("task", id, Some(&b.path)).req(&headers)).await?;
    let row = sqlx::query(note_select!("where c.id = $1"))
        .bind(nid)
        .fetch_one(&state.db)
        .await?;
    Ok(Json(note_json(&row)?))
}

#[derive(Deserialize)]
pub struct NotePatch {
    #[serde(default)]
    pub state: Option<String>,
    #[serde(default)]
    pub body: Option<String>,
}

/// PATCH /agent/conversations/{id}/review-comments/{cid}
pub async fn patch_note(State(state): State<AppState>, headers: HeaderMap, Path((id, cid)): Path<(Uuid, Uuid)>, Json(b): Json<NotePatch>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::Read).await?;
    if let Some(s) = &b.state {
        if !matches!(s.as_str(), "open" | "resolved" | "fixed" | "pending") {
            return Err(AppError::BadRequest("state must be open, resolved, fixed or pending".into()));
        }
    }
    // Words: only the person who wrote them. State: anyone who reads the task.
    let done = sqlx::query(
        "update review_comments set state = coalesce($3, state),
                body = case when $4::text is not null and user_id = $5 then $4 else body end, updated_at = now()
          where id = $2 and conversation_id = $1",
    )
    .bind(id)
    .bind(cid)
    .bind(b.state.as_deref())
    .bind(b.body.as_deref().map(str::trim))
    .bind(auth.user_id)
    .execute(&state.db)
    .await?
    .rows_affected();
    if done == 0 {
        return Err(AppError::NotFound("no such note".into()));
    }
    audit::write(&state.db, Audit::person(auth.user_id, "review.note_changed").workspace(task.workspace_id).target("task", id, None).after(json!({ "state": b.state })).req(&headers)).await?;
    let row = sqlx::query(note_select!("where c.id = $1"))
        .bind(cid)
        .fetch_one(&state.db)
        .await?;
    Ok(Json(note_json(&row)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_agents_get_a_free_letter_from_their_name() {
        let taken: Vec<String> = ["P", "C", "T", "R"].iter().map(|s| s.to_string()).collect();
        assert_eq!(free_letter("Accessibility", &taken).unwrap(), "A");
        assert_eq!(free_letter("Copy editor", &taken).unwrap(), "O");
        assert_eq!(free_letter("PCT", &taken).unwrap(), "A");
    }

    #[test]
    fn routes_and_effort_become_reasoning() {
        assert_eq!(reasoning("Fast", "High"), "low");
        assert_eq!(reasoning("Deep", "Low"), "high");
        assert_eq!(reasoning("Auto", "Medium"), "medium");
        assert_eq!(reasoning("Your provider key", "High"), "high");
    }
}

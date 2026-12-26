use axum::{extract::State, http::HeaderMap, Json};
use serde_json::json;
use sqlx::Row;
use uuid::Uuid;

use crate::{
    http::error::AppResult,
    state::AppState,
};

async fn require_user(state: &AppState, headers: &HeaderMap) -> AppResult<Uuid> {
    Ok(super::perm::authed(state, headers).await?.user_id)
}

pub async fn list_agent_skills(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<serde_json::Value>> {
    let user_id = require_user(&state, &headers).await?;
    tracing::debug!(user_id = %user_id, "agent_skills_list_start");

    let rows = sqlx::query(
        r#"
        select id, name, description, trigger, tags, steps,
               invocation_count, success_count, failure_count,
               last_used_at, created_at, updated_at
        from agent_skills
        where user_id = $1
        order by updated_at desc
        limit 200
        "#,
    )
    .bind(user_id)
    .fetch_all(&state.db)
    .await?;

    let skills = rows
        .into_iter()
        .map(|row| {
            let id: Uuid = row.try_get("id")?;
            let name: String = row.try_get("name")?;
            let description: Option<String> = row.try_get("description")?;
            let trigger: Option<String> = row.try_get("trigger")?;
            let tags: Option<Vec<String>> = row.try_get("tags")?;
            let steps: serde_json::Value = row.try_get("steps")?;
            let invocation_count: i32 = row.try_get("invocation_count")?;
            let success_count: i32 = row.try_get("success_count")?;
            let failure_count: i32 = row.try_get("failure_count")?;
            let last_used_at: Option<chrono::DateTime<chrono::Utc>> = row.try_get("last_used_at")?;
            let created_at: chrono::DateTime<chrono::Utc> = row.try_get("created_at")?;
            let updated_at: chrono::DateTime<chrono::Utc> = row.try_get("updated_at")?;

            Ok::<_, sqlx::Error>(json!({
                "id": id,
                "name": name,
                "description": description.unwrap_or_default(),
                "trigger": trigger.unwrap_or_default(),
                "tags": tags.unwrap_or_default(),
                "steps": steps.as_array().cloned().unwrap_or_default(),
                "invocationCount": invocation_count,
                "successCount": success_count,
                "failureCount": failure_count,
                "lastUsedAt": last_used_at.map(|dt| dt.to_rfc3339()),
                "createdAt": created_at.to_rfc3339(),
                "updatedAt": updated_at.to_rfc3339(),
            }))
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;

    tracing::debug!(user_id = %user_id, count = skills.len(), "agent_skills_list_done");
    Ok(Json(json!({ "skills": skills })))
}

// ---------------------------------------------------------------------------
// The current workspace's skills (the agents page): list, add, turn on/off.
// ---------------------------------------------------------------------------

use axum::extract::Path;
use super::perm::{self, Perm};
use crate::http::error::AppError;

/// Agent keys a skill can name.
const AGENT_KEYS: [&str; 4] = ["P", "C", "T", "R"];

fn skill_json(r: &sqlx::postgres::PgRow) -> Result<serde_json::Value, sqlx::Error> {
    Ok(json!({
        "id": r.try_get::<Uuid, _>("id")?,
        "name": r.try_get::<String, _>("name")?,
        "trigger": r.try_get::<Option<String>, _>("trigger")?.unwrap_or_default(),
        "steps": r.try_get::<serde_json::Value, _>("steps")?,
        "agents": r.try_get::<Vec<String>, _>("agents")?,
        "enabled": r.try_get::<bool, _>("enabled")?,
        "uses": r.try_get::<i32, _>("invocation_count")?,
        "lastUsedAt": r.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("last_used_at")?,
        "by": r.try_get::<Option<String>, _>("by")?,
    }))
}

/// GET /skills: the current workspace's skills, newest first.
pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<serde_json::Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require(Perm::TaskRead)?;
    let rows = sqlx::query(
        "select s.id, s.name, s.trigger, s.steps, s.agents, s.enabled, s.invocation_count, s.last_used_at,
                coalesce(u.display_name, u.email) as by
           from agent_skills s left join users u on u.id = s.user_id
          where s.workspace_id = $1 order by s.updated_at desc limit 200",
    )
    .bind(m.workspace_id)
    .fetch_all(&state.db)
    .await?;
    let skills = rows.iter().map(skill_json).collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!({ "skills": skills })))
}

#[derive(serde::Deserialize)]
pub struct NewSkill {
    name: String,
    trigger: String,
    steps: Vec<String>,
    agents: Vec<String>,
}

/// POST /skills: a new skill for the workspace's agents.
pub async fn create(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<NewSkill>) -> AppResult<Json<serde_json::Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require(Perm::PolicyEdit)?;
    let name = b.name.trim();
    let trigger = b.trigger.trim();
    let steps: Vec<&str> = b.steps.iter().map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(AppError::BadRequest("Give it a short name.".into()));
    }
    if trigger.is_empty() || trigger.chars().count() > 400 {
        return Err(AppError::BadRequest("Say when an agent should reach for it.".into()));
    }
    if steps.is_empty() || steps.len() > 50 {
        return Err(AppError::BadRequest("Add the steps, one per line.".into()));
    }
    let agents: Vec<&str> = b.agents.iter().map(String::as_str).filter(|a| AGENT_KEYS.contains(a)).collect();
    let row = sqlx::query(
        "insert into agent_skills (user_id, workspace_id, name, description, trigger, steps, agents)
         values ($1, $2, $3, $4, $4, $5, $6)
         on conflict (user_id, name) do nothing
         returning id, name, trigger, steps, agents, enabled, invocation_count, last_used_at, null::text as by",
    )
    .bind(auth.user_id)
    .bind(m.workspace_id)
    .bind(name)
    .bind(trigger)
    .bind(json!(steps))
    .bind(&agents)
    .fetch_optional(&state.db)
    .await?;
    let Some(row) = row else {
        return Err(AppError::Conflict("You already have a skill with that name.".into()));
    };
    super::audit::write(&state.db, super::audit::Audit::person(auth.user_id, "skill.created").workspace(m.workspace_id).target("skill", row.try_get("id")?, Some(name)).req(&headers)).await?;
    Ok(Json(skill_json(&row)?))
}

#[derive(serde::Deserialize)]
pub struct SkillPatch {
    enabled: bool,
}

/// PATCH /skills/{id}: turn a skill on or off.
pub async fn set_enabled(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<SkillPatch>) -> AppResult<Json<serde_json::Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    m.require(Perm::PolicyEdit)?;
    let name: Option<String> = sqlx::query_scalar("update agent_skills set enabled = $3, updated_at = now() where id = $1 and workspace_id = $2 returning name")
        .bind(id)
        .bind(m.workspace_id)
        .bind(b.enabled)
        .fetch_optional(&state.db)
        .await?;
    let Some(name) = name else { return Err(AppError::NotFound("No such skill in this workspace.".into())) };
    super::audit::write(&state.db, super::audit::Audit::person(auth.user_id, if b.enabled { "skill.enabled" } else { "skill.disabled" }).workspace(m.workspace_id).target("skill", id, Some(&name)).req(&headers)).await?;
    Ok(Json(json!({ "enabled": b.enabled })))
}

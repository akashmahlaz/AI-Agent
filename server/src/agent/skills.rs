//! Skills on demand: the workspace's skills (the agents page) reach the
//! agent as one line each, name and when to use it. `use_skill` loads a
//! skill's steps only when the agent picks it, so a workspace with many
//! skills costs a few tokens per skill, not their whole text, on every step.

use anyhow::{Result, anyhow};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

/// The skills one agent may load, as a prompt block (None when there are none).
pub async fn catalog(db: &PgPool, workspace: Option<Uuid>, agent: Option<&str>) -> Option<String> {
    let ws = workspace?;
    let rows = sqlx::query(
        "select name, coalesce(nullif(trigger, ''), description, '') as when_ from agent_skills
          where workspace_id = $1 and enabled and (cardinality(agents) = 0 or $2::text = any(agents))
          order by name limit 100",
    )
    .bind(ws)
    .bind(agent)
    .fetch_all(db)
    .await
    .ok()?;
    if rows.is_empty() {
        return None;
    }
    let mut text = String::from("\n\n<skills>\nYour team saved these skills. When one fits the work, load its steps with use_skill and follow them.\n");
    for r in &rows {
        let name: String = r.try_get("name").ok()?;
        let when: String = r.try_get("when_").unwrap_or_default();
        let when: String = when.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(160).collect();
        text.push_str(&format!("- {name}: {when}\n"));
    }
    text.push_str("</skills>");
    Some(text)
}

pub fn tool_definition() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": "use_skill",
            "description": "Load the steps of one of the team's saved skills (listed under <skills>).",
            "parameters": {
                "type": "object",
                "additionalProperties": false,
                "required": ["name"],
                "properties": { "name": { "type": "string", "description": "The skill's name as listed." } }
            }
        }
    })
}

pub async fn load(db: &PgPool, workspace: Option<Uuid>, agent: Option<&str>, input: &Value) -> Result<Value> {
    let ws = workspace.ok_or_else(|| anyhow!("this task has no workspace, so no skills"))?;
    let name = input.get("name").and_then(Value::as_str).unwrap_or("").trim();
    let row = sqlx::query(
        "update agent_skills set invocation_count = invocation_count + 1, last_used_at = now()
          where id = (select id from agent_skills where workspace_id = $1 and enabled and lower(name) = lower($2)
                        and (cardinality(agents) = 0 or $3::text = any(agents)) limit 1)
          returning name, description, steps",
    )
    .bind(ws)
    .bind(name)
    .bind(agent)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| anyhow!("no skill called {name:?} here; use a name from the <skills> list"))?;
    Ok(json!({
        "skill": row.try_get::<String, _>("name")?,
        "about": row.try_get::<Option<String>, _>("description")?,
        "steps": row.try_get::<Value, _>("steps")?,
    }))
}

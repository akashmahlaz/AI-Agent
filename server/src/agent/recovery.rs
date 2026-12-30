//! Runs left unfinished by a server restart.
//!
//! A run lives in the process that started it. If that process stops in the
//! middle (a deploy, a crash), its row stays "running" and any client
//! watching it would wait forever. At startup, before serving, each such run
//! is closed: the part of the reply it had streamed is saved as a message
//! (its events are already in `run_events`), followed by a note that it was
//! cut off, and the run gets terminal events so a replay ends cleanly.

use anyhow::Result;
use serde_json::{Value, json};
use sqlx::{Pool, Postgres, Row};
use uuid::Uuid;

const NOTE: &str = "This reply stopped because the server restarted. Press retry to run it again.";
/// When the task picks up again by itself.
const NOTE_RESUMING: &str = "The server restarted while the agents worked. They pick up from here by themselves.";

/// How the message that continues a task after a restart begins.
pub const RESUME_PROMPT: &str = "The server restarted while you were working.";

/// A task whose lead run a restart cut off, to continue once the server is up.
#[derive(Debug, Clone)]
pub struct Interrupted {
    pub run_id: Uuid,
    pub conversation_id: Uuid,
    pub user_id: Uuid,
}

/// Whether runs cut off by a restart continue by themselves (the default;
/// `LOVECODE_RESUME_AFTER_RESTART=0` turns it off).
pub fn resume_enabled() -> bool {
    !matches!(std::env::var("LOVECODE_RESUME_AFTER_RESTART").as_deref(), Ok("0" | "false" | "off"))
}

/// Event types worth keeping in the saved message; the rest (usage,
/// progress, provider ids) only mattered while it streamed.
fn keep(kind: &str) -> bool {
    kind.starts_with("text-")
        || kind.starts_with("reasoning-")
        || kind.starts_with("tool-call-")
        || kind == "warning"
}

pub async fn recover_interrupted_runs(db: &Pool<Postgres>) -> Result<Vec<Interrupted>> {
    recover(db, None).await
}

/// `only`: one task's runs (tests share a database with live runs).
pub(crate) async fn recover(db: &Pool<Postgres>, only: Option<Uuid>) -> Result<Vec<Interrupted>> {
    let resume = resume_enabled();
    let runs = sqlx::query(
        "update runs set status = 'failed', last_error = 'interrupted: the server restarted',
                completed_at = now(), updated_at = now()
          where status in ('queued', 'running', 'paused') and wait_reason is null and ($1::uuid is null or conversation_id = $1)
          returning id, conversation_id, user_id, model, parent_run_id, greatest(created_at, (select max(e.created_at) from run_events e where e.run_id = runs.id and e.sequence = (select max(sequence) from run_events where run_id = runs.id))) > now() - interval '24 hours'
              and (select count(*) from runs again where again.conversation_id = runs.conversation_id and again.resumes_run_id is not null and again.created_at > now() - interval '30 minutes') < 5 as recent",
    )
    .bind(only)
    .fetch_all(db)
    .await?;

    // Tasks those runs were working on aren't running any more.
    let _ = sqlx::query(
        "update conversations set task_state = 'idle', team_state = '{}'::jsonb
          where id = any($1) and (task_state = 'running' or (task_state = 'needs_you'
                and not exists (select 1 from run_questions q where q.conversation_id = conversations.id and q.answered_at is null)))",
    )
    .bind(runs.iter().filter_map(|r| r.try_get::<Uuid, _>("conversation_id").ok()).collect::<Vec<Uuid>>())
    .execute(db)
    .await;
    let mut out = Vec::new();
    for run in &runs {
        let run_id: Uuid = run.try_get("id")?;
        let conversation_id: Uuid = run.try_get("conversation_id")?;
        let user_id: Uuid = run.try_get("user_id")?;
        let model: String = run.try_get("model")?;
        let parent: Option<Uuid> = run.try_get("parent_run_id")?;
        let again = resume && parent.is_none() && run.try_get::<bool, _>("recent")?;
        let note = if again { NOTE_RESUMING } else { NOTE };
        if again {
            out.push(Interrupted { run_id, conversation_id, user_id });
        }

        // A subagent's output belongs to its parent's reply, so only a
        // top-level run gets a message of its own.
        if parent.is_none() {
            // Steps saved before the restart are already messages; keep only
            // the events after the last step-saved marker.
            let rows = sqlx::query(
                "select payload from run_events
                  where run_id = $1 and sequence > coalesce(
                    (select max(sequence) from run_events where run_id = $1 and event_type = 'step-saved'), 0)
                  order by sequence",
            )
            .bind(run_id)
            .fetch_all(db)
            .await?;
            let mut text = String::new();
            let mut parts: Vec<Value> = Vec::new();
            for row in rows {
                let frame: Value = row.try_get("payload")?;
                let kind = frame.get("type").and_then(Value::as_str).unwrap_or_default();
                // The step started over: what came before it was thrown away.
                if kind == "step-retry" {
                    text.clear();
                    parts.clear();
                }
                if !keep(kind) {
                    continue;
                }
                if kind == "text-delta" {
                    if let Some(t) = frame.pointer("/data/text").and_then(Value::as_str) {
                        text.push_str(t);
                    }
                }
                parts.push(frame);
            }
            parts.push(json!({ "type": "stream-error", "message": note }));
            sqlx::query(
                "insert into messages (id, conversation_id, user_id, role, content, parts, model)
                 values ($1, $2, $3, 'assistant', $4, $5, $6)",
            )
            .bind(Uuid::now_v7())
            .bind(conversation_id)
            .bind(user_id)
            .bind(&text)
            .bind(Value::Array(parts))
            .bind(&model)
            .execute(db)
            .await?;
        }

        // End the event log, so anyone replaying the run gets a clean finish.
        let last: i64 =
            sqlx::query_scalar("select coalesce(max(sequence), 0) from run_events where run_id = $1")
                .bind(run_id)
                .fetch_one(db)
                .await?;
        for (offset, frame) in [
            json!({ "type": "stream-error", "data": { "message": note } }),
            json!({ "type": "message-end", "data": {} }),
        ]
        .into_iter()
        .enumerate()
        {
            let kind = frame["type"].as_str().unwrap_or_default().to_owned();
            sqlx::query(
                "insert into run_events (id, run_id, sequence, event_type, payload)
                 values ($1, $2, $3, $4, $5) on conflict (run_id, sequence) do nothing",
            )
            .bind(Uuid::now_v7())
            .bind(run_id)
            .bind(last + 1 + offset as i64)
            .bind(kind)
            .bind(frame)
            .execute(db)
            .await?;
        }
    }
    Ok(out)
}

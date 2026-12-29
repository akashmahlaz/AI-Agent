//! What a test run said. The main agent runs tests with `exec` like any
//! command; its result is read here and stored as the task's checks, so the
//! board, the review page and the emails can say "212 tests passed" without
//! the model spending a call to report it.

use anyhow::Result;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

pub use super::counts::{failed, read};

/// Stores what a command said about the tests, when it was a test run.
pub async fn record(db: &PgPool, conversation: Uuid, run: Uuid, workspace: Option<Uuid>, input: &Value, result: &Value) -> Result<()> {
    let text = |k: &str| result.get(k).and_then(Value::as_str).unwrap_or("");
    let output = format!("{}\n{}", text("stdout"), text("stderr"));
    let Some(c) = read(&output) else { return Ok(()) };
    let exit = result.get("exit_code").and_then(Value::as_i64);
    let status = if c.failed > 0 || exit.is_some_and(|e| e != 0) { "failed" } else { "passed" };
    let command: String = input.get("command").and_then(Value::as_str).unwrap_or("").chars().take(400).collect();
    let ms = result.get("duration_ms").and_then(Value::as_i64);
    let summary = if c.failed > 0 { format!("{} passed, {} failed", c.passed, c.failed) } else { format!("{} passed", c.passed) };
    let output = output.trim();
    let tail: String = output.chars().skip(output.chars().count().saturating_sub(4000)).collect();
    sqlx::query(
        "insert into run_checks (id, conversation_id, run_id, command, status, passed, failed, duration_ms, summary, output_tail)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    )
    .bind(Uuid::now_v7())
    .bind(conversation)
    .bind(run)
    .bind(&command)
    .bind(status)
    .bind(c.passed)
    .bind(c.failed)
    .bind(ms)
    .bind(&summary)
    .bind(&tail)
    .execute(db)
    .await?;
    let checks = json!({ "command": command, "status": status, "passed": c.passed, "failed": c.failed, "durationMs": ms, "summary": summary, "runId": run });
    sqlx::query("update conversations set checks = $2 where id = $1").bind(conversation).bind(&checks).execute(db).await?;
    if let Some(ws) = workspace {
        crate::live::publish_task(db, ws, conversation, "task.updated", json!({ "id": conversation, "checks": checks })).await;
    }
    Ok(())
}

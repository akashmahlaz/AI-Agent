//! HTTP routes for browsing coding conversations + their persisted messages.
//!
//!   GET /agent/conversations            list user's coding conversations
//!   GET /agent/conversations/:id        single conversation + messages

use axum::{
    Json,
    extract::{Path, Query, State},
    http::HeaderMap,
    response::sse::{Event, KeepAlive, Sse},
};
use chrono::{DateTime, Utc};
use futures::{Stream, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::Row;
use std::convert::Infallible;
use tokio::sync::mpsc;
use tokio_stream::wrappers::ReceiverStream;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::TaskAccess,
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

#[derive(Serialize)]
pub struct ConversationFile {
    #[serde(rename = "_id")]
    pub id: Uuid,
    pub original_filename: String,
    pub content_type: Option<String>,
    pub size_bytes: i64,
    pub url: String,
    pub storage_type: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Serialize)]
pub struct ConversationSummary {
    #[serde(rename = "_id")]
    pub id: Uuid,
    pub title: String,
    pub channel: String,
    /// GitHub repository (owner/name) for coding conversations.
    pub repo: Option<String>,
    /// Branch the conversation started from, and the branch its work goes to.
    pub branch: Option<String>,
    #[serde(rename = "workBranch")]
    pub work_branch: Option<String>,
    #[serde(rename = "createdAt")]
    pub created_at: DateTime<Utc>,
    #[serde(rename = "updatedAt")]
    pub updated_at: DateTime<Utc>,
    /// Where the task stands (running, needs_you, ready_for_review,
    /// pr_open, merged, closed, idle), its change totals and pull request.
    #[serde(rename = "taskState", skip_serializing_if = "Option::is_none")]
    pub task_state: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub added: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub removed: Option<i32>,
    #[serde(rename = "prNumber", skip_serializing_if = "Option::is_none")]
    pub pr_number: Option<i32>,
    #[serde(rename = "prState", skip_serializing_if = "Option::is_none")]
    pub pr_state: Option<String>,
    /// How many of the team's agents have worked on it (the sidebar's "· 4 agents").
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agents: Option<i64>,
}

#[derive(Serialize)]
pub struct MessageRow {
    #[serde(rename = "_id")]
    pub id: Uuid,
    pub role: String,
    pub content: String,
    pub parts: Value,
    #[serde(rename = "createdAt")]
    pub created_at: DateTime<Utc>,
    /// The agent that said it (P, C, T, R or a custom key), when the team
    /// worked the task.
    #[serde(rename = "agentKey", skip_serializing_if = "Option::is_none")]
    pub agent_key: Option<String>,
    #[serde(rename = "runId", skip_serializing_if = "Option::is_none")]
    pub run_id: Option<Uuid>,
}

#[derive(Serialize)]
pub struct ConversationDetail {
    /// The repositories beside `repo`.
    #[serde(rename = "alsoRepos")]
    pub also_repos: Vec<String>,
    #[serde(rename = "_id")]
    pub id: Uuid,
    pub title: String,
    pub channel: String,
    /// GitHub repository (owner/name) for coding conversations.
    pub repo: Option<String>,
    /// Branch the conversation started from, and the branch its work goes to.
    pub branch: Option<String>,
    #[serde(rename = "workBranch")]
    pub work_branch: Option<String>,
    #[serde(rename = "createdAt")]
    pub created_at: DateTime<Utc>,
    #[serde(rename = "updatedAt")]
    pub updated_at: DateTime<Utc>,
    pub messages: Vec<MessageRow>,
    pub files: Vec<ConversationFile>,
}


#[derive(Deserialize, Default)]
pub struct ListQuery {
    #[serde(default)]
    pub channel: Option<String>,
    /// Search the titles and repositories.
    #[serde(default)]
    pub q: Option<String>,
    /// The ones last changed before this: the next part of a long list.
    #[serde(default)]
    pub before: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
pub struct CreateConversationRequest {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub channel: Option<String>,
}

#[derive(Deserialize)]
pub struct UpdateConversationRequest {
    pub title: String,
}

#[derive(Deserialize)]
pub struct AppendMessageRequest {
    pub role: String,
    #[serde(default)]
    pub content: Option<String>,
    #[serde(default)]
    pub parts: Option<Value>,
    #[serde(default)]
    pub model: Option<String>,
}

pub async fn list_conversations(
    State(state): State<AppState>,
    Query(query): Query<ListQuery>,
    headers: HeaderMap,
) -> AppResult<Json<Vec<ConversationSummary>>> {
    let auth = super::perm::authed(&state, &headers).await?;
    // The person's own tasks in their current workspace (the sidebar).
    let member = super::perm::current(&state, &auth).await?;
    member.require(super::perm::Perm::TaskRead)?;
    let channel = query
        .channel
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty());
    let rows = sqlx::query(
        "select id, title, channel, repo, branch, work_branch, created_at, updated_at, task_state, diff_added, diff_removed, pr_number, pr_state,
                (select count(*) from jsonb_each(team_state) t where t.value <> '\"off\"'::jsonb) as agents
             from conversations
             where workspace_id = $1 and user_id = $2 and ($3::text is null or channel = $3)
               and ($4::text is null or title ilike $4 or repo ilike $4
                    or exists (select 1 from messages m where m.conversation_id = conversations.id and m.content ilike $4))
               and ($5::timestamptz is null or updated_at < $5)
             order by updated_at desc
             limit 200",
    )
    .bind(member.workspace_id)
    .bind(auth.user_id)
    .bind(channel)
    .bind(query.q.as_deref().map(str::trim).filter(|q| !q.is_empty()).map(|q| format!("%{}%", q.replace(['%', '_'], ""))))
    .bind(query.before)
    .fetch_all(&state.db)
    .await?;
    let out = rows
        .into_iter()
        .map(|row| {
            Ok::<_, AppError>(ConversationSummary {
                id: row.try_get("id")?,
                title: row.try_get("title")?,
                channel: row.try_get("channel")?,
                repo: row.try_get("repo")?,
        branch: row.try_get("branch")?,
        work_branch: row.try_get("work_branch")?,
                created_at: row.try_get("created_at")?,
                updated_at: row.try_get("updated_at")?,
                task_state: row.try_get("task_state")?,
                added: row.try_get("diff_added")?,
                removed: row.try_get("diff_removed")?,
                pr_number: row.try_get("pr_number")?,
                pr_state: row.try_get("pr_state")?,
                agents: row.try_get::<i64, _>("agents").ok().filter(|n| *n > 0),
            })
        })
        .collect::<AppResult<Vec<_>>>()?;
    Ok(Json(out))
}

pub async fn create_conversation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<CreateConversationRequest>,
) -> AppResult<Json<ConversationSummary>> {
    let auth = super::perm::authed(&state, &headers).await?;
    let member = super::perm::current(&state, &auth).await?;
    member.require(super::perm::Perm::TaskStart)?;
    let user_id = auth.user_id;
    let id = Uuid::now_v7();
    let title = payload
        .title
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("New Chat");
    let channel = payload
        .channel
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("web");
    let row = sqlx::query(
        "insert into conversations (id, user_id, title, channel, workspace_id)
             values ($1, $2, $3, $4, $5)
             returning id, title, channel, repo, branch, work_branch, created_at, updated_at",
    )
    .bind(id)
    .bind(user_id)
    .bind(title)
    .bind(channel)
    .bind(member.workspace_id)
    .fetch_one(&state.db)
    .await?;
    audit::write(&state.db, Audit::person(user_id, "task.created").workspace(member.workspace_id).target("task", id, Some(title)).req(&headers)).await?;
    Ok(Json(ConversationSummary {
        id: row.try_get("id")?,
        title: row.try_get("title")?,
        channel: row.try_get("channel")?,
        repo: row.try_get("repo")?,
        branch: row.try_get("branch")?,
        work_branch: row.try_get("work_branch")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
        task_state: None,
        added: None,
        removed: None,
        pr_number: None,
        pr_state: None,
        agents: None,
    }))
}

pub async fn get_conversation(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> AppResult<Json<ConversationDetail>> {
    let auth = super::perm::authed(&state, &headers).await?;
    super::perm::task(&state, &auth, id, TaskAccess::Read).await?;
    let conv = sqlx::query(
        "select id, user_id, title, channel, repo, branch, work_branch, created_at, updated_at
             from conversations where id = $1",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound("no such task".into()))?;

    // Load files for this conversation
    let file_rows = sqlx::query(
        "select id, original_filename, content_type, size_bytes, url, storage_type, created_at \
         from conversation_files where conversation_id = $1 order by created_at desc"
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let files = file_rows
        .into_iter()
        .map(|row| {
            Ok::<_, AppError>(ConversationFile {
                id: row.try_get("id")?,
                original_filename: row.try_get("original_filename")?,
                content_type: row.try_get("content_type").ok().flatten(),
                size_bytes: row.try_get("size_bytes")?,
                url: row.try_get("url")?,
                storage_type: row.try_get("storage_type")?,
                created_at: row.try_get("created_at")?,
            })
        })
        .collect::<Result<Vec<_>, _>>()?;

    let detail = ConversationDetail {
        also_repos: crate::agent::also::of(&state.db, id).await?.into_iter().map(|a| a.repo).collect(),
        id: conv.try_get("id")?,
        title: conv.try_get("title")?,
        channel: conv.try_get("channel")?,
        repo: conv.try_get("repo")?,
        branch: conv.try_get("branch")?,
        work_branch: conv.try_get("work_branch")?,
        created_at: conv.try_get("created_at")?,
        updated_at: conv.try_get("updated_at")?,
        messages: vec![],
        files,
    };

    let msg_rows = sqlx::query(
        "select id, role, content, parts, created_at, agent_key, run_id from messages
             where conversation_id = $1 order by created_at asc",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    let messages = msg_rows
        .into_iter()
        .map(|row| {
            Ok::<_, AppError>(MessageRow {
                id: row.try_get("id")?,
                role: row.try_get("role")?,
                content: row.try_get("content")?,
                parts: slim_parts(row.try_get("parts")?),
                created_at: row.try_get("created_at")?,
                agent_key: row.try_get("agent_key")?,
                run_id: row.try_get("run_id")?,
            })
        })
        .collect::<AppResult<Vec<_>>>()?;
    Ok(Json(ConversationDetail { messages, ..detail }))
}

/// The longest text of one tool call the page gets; it shows less than this.
const PART_TEXT: usize = 24_000;

/// Message parts as the page needs them. Each tool call is stored four times
/// (started, its input, running, its result), every time with its arguments:
/// the last one says it all, and takes the place of the first.
fn slim_parts(parts: Value) -> Value {
    let Value::Array(list) = parts else { return parts };
    let mut out: Vec<Value> = Vec::with_capacity(list.len());
    let mut at = std::collections::HashMap::<String, usize>::new();
    for mut p in list {
        let kind = p.get("type").and_then(Value::as_str).unwrap_or("");
        if !kind.starts_with("tool-call-") {
            out.push(p);
            continue;
        }
        let id = p.get("toolCallId").and_then(Value::as_str).unwrap_or("").to_owned();
        cut_texts(&mut p);
        match at.get(&id) {
            Some(&i) if !id.is_empty() => {
                // A failed call's part may leave out what it was asked to do.
                if let (Value::Object(new), Value::Object(old)) = (&mut p, std::mem::take(&mut out[i])) {
                    for (k, v) in old {
                        new.entry(k).or_insert(v);
                    }
                }
                out[i] = p;
            }
            _ => {
                at.insert(id, out.len());
                out.push(p);
            }
        }
    }
    Value::Array(out)
}

fn cut_texts(v: &mut Value) {
    match v {
        Value::String(s) if s.len() > PART_TEXT => {
            let mut end = PART_TEXT;
            while !s.is_char_boundary(end) {
                end -= 1;
            }
            s.truncate(end);
            s.push_str("\n… (cut for display)");
        }
        Value::Array(a) => a.iter_mut().for_each(cut_texts),
        Value::Object(o) => o.values_mut().for_each(cut_texts),
        _ => {}
    }
}

#[cfg(test)]
mod slim_tests {
    use super::*;

    #[test]
    fn a_tool_call_is_sent_once_in_its_first_place() {
        let args = json!({ "path": "a.rs", "contents": "x".repeat(30_000) });
        let parts = json!([
            { "type": "text-delta", "text": "Hi" },
            { "type": "tool-call-start", "toolCallId": "1", "toolName": "write_file", "invocationMessage": "Writing" },
            { "type": "tool-call-execute", "toolCallId": "1", "toolName": "write_file", "args": args },
            { "type": "tool-call-start", "toolCallId": "2", "toolName": "exec" },
            { "type": "tool-call-output-available", "toolCallId": "2", "toolName": "exec", "result": { "exit_code": 0 } },
            { "type": "tool-call-output-error", "toolCallId": "1", "errorText": "no space" },
        ]);
        let out = slim_parts(parts);
        let l = out.as_array().unwrap();
        assert_eq!(l.len(), 3);
        assert_eq!(l[1]["type"], "tool-call-output-error");
        assert_eq!(l[1]["toolName"], "write_file");
        assert_eq!(l[1]["errorText"], "no space");
        assert!(l[1]["args"]["contents"].as_str().unwrap().len() < 25_000);
        assert_eq!(l[2]["result"]["exit_code"], 0);
    }

    #[test]
    fn other_parts_and_odd_shapes_pass_through() {
        assert_eq!(slim_parts(json!(null)), json!(null));
        let p = json!([{ "type": "tool-call-start" }, { "type": "tool-call-start" }]);
        assert_eq!(slim_parts(p.clone()), p);
    }
}

pub async fn update_conversation(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(payload): Json<UpdateConversationRequest>,
) -> AppResult<Json<Value>> {
    let auth = super::perm::authed(&state, &headers).await?;
    let task = super::perm::task(&state, &auth, id, TaskAccess::Write).await?;
    let title = payload.title.trim();
    if title.is_empty() {
        return Err(AppError::BadRequest("title required".into()));
    }
    let title: String = title.chars().take(80).collect();
    let before: Option<String> = sqlx::query_scalar("select title from conversations where id = $1").bind(id).fetch_optional(&state.db).await?;
    sqlx::query("update conversations set title = $2, updated_at = now() where id = $1")
        .bind(id)
        .bind(&title)
        .execute(&state.db)
        .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "task.renamed").workspace(task.workspace_id).target("task", id, Some(&title)).before(json!({ "title": before })).after(json!({ "title": title })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn delete_conversation(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> AppResult<Json<Value>> {
    let auth = super::perm::authed(&state, &headers).await?;
    let task = super::perm::task(&state, &auth, id, TaskAccess::Write).await?;
    // Stop whatever is still working, so the task's hours stop at once (the
    // runs the plan counts are gone with the conversation below).
    let live: Vec<Uuid> = sqlx::query_scalar("select id from runs where conversation_id = $1 and status in ('queued', 'running', 'paused')").bind(id).fetch_all(&state.db).await?;
    for run_id in &live {
        if let Some(handle) = state.agents.get(run_id) {
            handle.cancel();
        }
    }
    sqlx::query("update runs set status = 'cancelled', completed_at = now(), updated_at = now() where id = any($1) and status in ('queued', 'running', 'paused')").bind(&live).execute(&state.db).await?;
    let title: Option<String> = sqlx::query_scalar("delete from conversations where id = $1 returning title")
        .bind(id)
        .fetch_optional(&state.db)
        .await?;
    crate::agent::preview::stop(id);
    audit::write(&state.db, Audit::person(auth.user_id, "task.deleted").workspace(task.workspace_id).target("task", id, title.as_deref()).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn append_message(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(payload): Json<AppendMessageRequest>,
) -> AppResult<Json<Value>> {
    let auth = super::perm::authed(&state, &headers).await?;
    let task = super::perm::task(&state, &auth, id, TaskAccess::Write).await?;
    let user_id = auth.user_id;

    let role = payload.role.trim();
    if !matches!(role, "system" | "user" | "assistant" | "tool") {
        return Err(AppError::BadRequest("invalid role".into()));
    }

    sqlx::query(
        "insert into messages (id, conversation_id, user_id, role, content, parts, model)
             values ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(Uuid::now_v7())
    .bind(id)
    .bind(user_id)
    .bind(role)
    .bind(payload.content.unwrap_or_default())
    .bind(payload.parts.unwrap_or_else(|| json!([])))
    .bind(payload.model)
    .execute(&state.db)
    .await?;

    sqlx::query("update conversations set updated_at = now() where id = $1")
        .bind(id)
        .execute(&state.db)
        .await?;
    audit::write(&state.db, Audit::person(user_id, "task.message_added").workspace(task.workspace_id).target("task", id, None).after(json!({ "role": role })).req(&headers)).await?;

    Ok(Json(json!({ "ok": true })))
}

// ─────────────────────────────────────────────────────────────────────────
// Compact conversation (Copilot-parity for long sessions)
// ─────────────────────────────────────────────────────────────────────────

/// POST /agent/conversations/:id/compact
///
/// Streams the compaction process as Server-Sent Events so the UI can render
/// live progress (loading → summarising → saving → done) instead of blocking
/// on a single REST response. If the user has a configured provider profile
/// for the conversation's last-used model, an LLM-generated summary is
/// streamed token-by-token; otherwise we fall back to a structural heuristic
/// summary (still streamed in chunks for visual continuity).
///
/// Frame shape: `{"type": "...", "data": {...}}` — same envelope as the run
/// SSE stream so the frontend can reuse the same parser.
#[derive(Deserialize, Default)]
pub struct CompactQuery {
    #[serde(default)]
    pub mode: Option<String>, // "heuristic" (default) | "llm"
}

pub async fn compact_conversation(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Query(query): Query<CompactQuery>,
    headers: HeaderMap,
) -> AppResult<Sse<impl Stream<Item = Result<Event, Infallible>>>> {
    let auth = super::perm::authed(&state, &headers).await?;
    let task = super::perm::task(&state, &auth, id, TaskAccess::Write).await?;
    let user_id = auth.user_id;
    // Rewriting history under a live run would leave its context and the
    // saved chat out of step.
    let busy: bool = sqlx::query_scalar(
        "select exists(select 1 from runs where conversation_id = $1 and status in ('queued', 'running', 'paused'))",
    )
    .bind(id)
    .fetch_one(&state.db)
    .await?;
    if busy {
        return Err(AppError::Conflict("wait for the current run to finish before compacting".into()));
    }

    audit::write(&state.db, Audit::person(user_id, "task.compacted").workspace(task.workspace_id).target("task", id, None).after(json!({ "mode": query.mode })).req(&headers)).await?;
    let (tx, rx) = mpsc::channel::<Value>(64);
    tokio::spawn(run_compaction(state.clone(), id, user_id, query.mode, tx));

    let stream = ReceiverStream::new(rx).map(|payload| {
        Ok::<Event, Infallible>(
            Event::default()
                .event("message")
                .data(payload.to_string()),
        )
    });

    Ok(Sse::new(stream).keep_alive(KeepAlive::default()))
}

fn compact_event(kind: &str, data: Value) -> Value {
    json!({ "type": kind, "data": data })
}

async fn run_compaction(
    state: AppState,
    conversation_id: Uuid,
    user_id: Uuid,
    mode: Option<String>,
    tx: mpsc::Sender<Value>,
) {
    use crate::agent::openai::ChatMessage;

    let send = |evt: Value| {
        let tx = tx.clone();
        async move {
            let _ = tx.send(evt).await;
        }
    };

    send(compact_event(
        "progress",
        json!({ "status": "active", "text": "Loading conversation history" }),
    ))
    .await;

    let rows = match sqlx::query(
        "select id, role, content, created_at from messages where conversation_id = $1 order by created_at asc",
    )
    .bind(conversation_id)
    .fetch_all(&state.db)
    .await
    {
        Ok(r) => r,
        Err(e) => {
            send(compact_event(
                "stream-error",
                json!({ "message": format!("load messages: {e}") }),
            ))
            .await;
            return;
        }
    };

    if rows.len() <= 8 {
        send(compact_event(
            "done",
            json!({ "ok": true, "compacted": 0, "reason": "nothing to compact" }),
        ))
        .await;
        return;
    }

    let cutoff = rows.len() - 8;
    let to_compact: Vec<&sqlx::postgres::PgRow> = rows.iter().take(cutoff).collect();

    let use_llm = mode.as_deref() == Some("llm");

    tracing::info!(
        conversation_id = %conversation_id,
        mode = %mode.as_deref().unwrap_or("heuristic"),
        messages_to_compact = to_compact.len(),
        "compaction_started"
    );

    send(compact_event(
        "progress",
        json!({
            "status": "active",
            "text": format!("Summarising {cutoff} earlier message(s)"),
        }),
    ))
    .await;

    // Default: heuristic (zero LLM cost). Only use LLM when caller passes mode=llm.
    let mut summary = String::new();
    let mut used_llm = false;

    if use_llm {
        if let Some((provider, model, api_key)) =
            resolve_summarisation_provider(&state, conversation_id, user_id).await
        {
            let base_url = crate::http::agent::provider_base_url(&provider);
            let prompt = build_summarisation_prompt(&to_compact);
            let messages = vec![
                ChatMessage { reasoning: None,
                    role: "system".into(),
                    content: Some(serde_json::Value::String(
                        "You compress chat history. Produce a concise (≤200 word) bullet \
                         summary capturing user goals, decisions made, key facts, and any \
                         unresolved questions. Use plain text bullets, no preamble."
                            .into(),
                    )),
                    name: None,
                    tool_call_id: None,
                    tool_calls: None,
                },
                ChatMessage { reasoning: None,
                    role: "user".into(),
                    content: Some(serde_json::Value::String(prompt)),
                    name: None,
                    tool_call_id: None,
                    tool_calls: None,
                },
            ];

            let client = reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(120))
                .tcp_keepalive(std::time::Duration::from_secs(30))
                .build()
                .unwrap_or_default();

            let mut last_err: Option<String> = None;
            for attempt in 1..=2u32 {
                summary.clear();
                if attempt > 1 {
                    send(compact_event(
                        "progress",
                        json!({
                            "status": "active",
                            "text": format!("Retrying LLM summary (attempt {attempt}/2)"),
                        }),
                    ))
                    .await;
                    tokio::time::sleep(std::time::Duration::from_millis(750)).await;
                }
                let summarise_res = summarise_with_provider(
                    &state.db,
                    user_id,
                    &client,
                    &provider,
                    &model,
                    &api_key,
                    &base_url,
                    &messages,
                    &mut summary,
                    &send,
                )
                .await;
                match summarise_res {
                    Ok(()) if !summary.trim().is_empty() => {
                        used_llm = true;
                        last_err = None;
                        break;
                    }
                    Ok(()) => {
                        last_err = Some("provider returned empty summary".into());
                    }
                    Err(e) => {
                        last_err = Some(format!("{e}"));
                    }
                }
            }
            if let Some(err) = last_err {
                send(compact_event(
                    "progress",
                    json!({
                        "status": "active",
                        "text": format!("LLM summary failed ({err}); using heuristic fallback"),
                    }),
                ))
                .await;
                summary.clear();
            }
        }
    }

    // Always fall through to heuristic if LLM is not requested or failed
    if !used_llm {
        summary = heuristic_summary(&to_compact);
        // Stream the heuristic summary in chunks too, so the UI animates.
        for chunk in summary.split_inclusive('\n') {
            send(compact_event("text-delta", json!({ "text": chunk }))).await;
        }
    }

    send(compact_event("text-end", json!({}))).await;
    send(compact_event(
        "progress",
        json!({ "status": "active", "text": "Saving summary" }),
    ))
    .await;

    let summary_parts = json!([
        { "type": "progress", "text": "Compacted earlier conversation", "status": "complete" },
        { "type": "text-delta", "text": summary.clone() },
        { "type": "text-end", "text": "" }
    ]);

    let persist = async {
        let mut tx = state.db.begin().await?;
        for r in &to_compact {
            let mid: Uuid = r.try_get("id")?;
            sqlx::query("delete from messages where id = $1")
                .bind(mid)
                .execute(&mut *tx)
                .await?;
        }
        // The summary takes the place of the messages it replaces, so it
        // keeps the last one's time and sorts before the ones kept.
        let at: chrono::DateTime<chrono::Utc> = to_compact
            .last()
            .map(|r| r.try_get("created_at"))
            .transpose()?
            .unwrap_or_else(chrono::Utc::now);
        sqlx::query(
            "insert into messages (id, conversation_id, user_id, role, content, parts, created_at) \
             values ($1, $2, $3, 'system', $4, $5, $6)",
        )
        .bind(Uuid::now_v7())
        .bind(conversation_id)
        .bind(user_id)
        .bind(&summary)
        .bind(&summary_parts)
        .bind(at)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        sqlx::query("update conversations set updated_at = now() where id = $1")
            .bind(conversation_id)
            .execute(&state.db)
            .await?;
        Ok::<(), sqlx::Error>(())
    };

    if let Err(e) = persist.await {
        send(compact_event(
            "stream-error",
            json!({ "message": format!("persist summary: {e}") }),
        ))
        .await;
        return;
    }

    send(compact_event(
        "done",
        json!({
            "ok": true,
            "compacted": cutoff,
            "usedLlm": used_llm,
        }),
    ))
    .await;
}

/// Resolve a CHEAP model for summarisation. Prefers gpt-4o-mini via the user's
/// OpenAI key or the platform key; falls back to groq. Never uses the
/// conversation's expensive model.
async fn resolve_summarisation_provider(
    state: &AppState,
    _conversation_id: Uuid,
    user_id: Uuid,
) -> Option<(String, String, String)> {
    // 1) Try OpenAI gpt-4o-mini (cheapest good summariser)
    let openai_key = {
        let key_row = sqlx::query(
            "select api_key_ciphertext from provider_profiles where user_id = $1 and provider = 'openai'",
        )
        .bind(user_id)
        .fetch_optional(&state.db)
        .await
        .ok()
        .flatten();

        key_row
            .and_then(|r| r.try_get::<Option<String>, _>("api_key_ciphertext").ok().flatten())
            .filter(|k| !k.is_empty())
            .and_then(|k| super::settings::open_key(&k).ok())
            .or_else(|| state.config.openai_api_key.clone())
    };

    if let Some(key) = openai_key {
        return Some(("openai".to_owned(), "gpt-4o-mini".to_owned(), key));
    }

    // 2) Try Groq (free tier, fast)
    let groq_key = {
        let key_row = sqlx::query(
            "select api_key_ciphertext from provider_profiles where user_id = $1 and provider = 'groq'",
        )
        .bind(user_id)
        .fetch_optional(&state.db)
        .await
        .ok()
        .flatten();

        key_row
            .and_then(|r| r.try_get::<Option<String>, _>("api_key_ciphertext").ok().flatten())
            .filter(|k| !k.is_empty())
            .and_then(|k| super::settings::open_key(&k).ok())
    };

    if let Some(key) = groq_key {
        return Some(("groq".to_owned(), "llama-3.1-8b-instant".to_owned(), key));
    }

    None
}

fn build_summarisation_prompt(rows: &[&sqlx::postgres::PgRow]) -> String {
    let mut buf = String::with_capacity(8 * 1024);
    buf.push_str("Summarise this chat history:\n\n");
    for r in rows {
        let role: String = r.try_get("role").unwrap_or_default();
        let content: String = r.try_get("content").unwrap_or_default();
        let snippet: String = content.chars().take(800).collect();
        buf.push_str(&format!("[{role}] {snippet}\n\n"));
    }
    buf
}

/// Stream a summary from the right provider into `summary` and emit
/// `text-delta` events through `send`. Returns `Ok(())` if the stream
/// completed cleanly (caller still needs to check `summary` for emptiness).
#[allow(clippy::too_many_arguments)]
async fn summarise_with_provider<F, Fut>(
    db: &sqlx::PgPool,
    user_id: Uuid,
    client: &reqwest::Client,
    provider: &str,
    model: &str,
    api_key: &str,
    base_url: &str,
    messages: &[crate::agent::openai::ChatMessage],
    summary: &mut String,
    send: &F,
) -> anyhow::Result<()>
where
    F: Fn(Value) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    use crate::agent::{gateway, openai};

    // Through the gateway, like every model call.
    let caller = gateway::Caller { db, gov: None, workspace: None, user: user_id, run: None, room: crate::agent::ours::Room::New };
    let target = gateway::Target { provider, model, key: api_key, base_url, client, anthropic_style: false, auth_header: None, via: Default::default() };
    let started = std::time::Instant::now();
    let stream = gateway::open(&caller, &target, messages, &[], None).await?;
    tokio::pin!(stream);

    use futures::StreamExt as _;
    let mut usage = None;
    while let Some(item) = stream.next().await {
        let item = match item {
            Ok(i) => i,
            Err(e) => {
                let msg = format!("{e:#}");
                gateway::record(&caller, &target, crate::agent::relay::status_of(&msg).max(500), started.elapsed(), usage, Some(&msg)).await;
                return Err(e);
            }
        };
        match item {
            openai::OpenAiEvent::Usage { prompt_tokens, completion_tokens, .. } => usage = Some((prompt_tokens, completion_tokens)),
            openai::OpenAiEvent::TextDelta(t) => {
                summary.push_str(&t);
                send(compact_event("text-delta", json!({ "text": t }))).await;
            }
            openai::OpenAiEvent::Finished { .. } => break,
            // ignore reasoning, tool calls, usage, retries, request-id
            _ => {}
        }
    }
    gateway::record(&caller, &target, 200, started.elapsed(), usage, None).await;
    Ok(())
}

fn heuristic_summary(rows: &[&sqlx::postgres::PgRow]) -> String {
    let user_count = rows
        .iter()
        .filter(|r| r.try_get::<String, _>("role").map(|s| s == "user").unwrap_or(false))
        .count();
    let asst_count = rows
        .iter()
        .filter(|r| r.try_get::<String, _>("role").map(|s| s == "assistant").unwrap_or(false))
        .count();

    // Pull the first user prompt (the original goal), the most recent
    // assistant reply (latest answer), and bullets from the most recent few
    // user prompts (recent intent). This is far more useful than the original
    // "first 6 user messages" version.
    let trim = |s: &str, n: usize| -> String {
        let mut out: String = s.chars().take(n).collect();
        if s.chars().count() > n {
            out.push('…');
        }
        out
    };

    let first_user = rows
        .iter()
        .find(|r| r.try_get::<String, _>("role").map(|s| s == "user").unwrap_or(false))
        .and_then(|r| r.try_get::<String, _>("content").ok())
        .map(|c| trim(c.trim(), 240));

    let last_assistant = rows
        .iter()
        .rev()
        .find(|r| {
            r.try_get::<String, _>("role")
                .map(|s| s == "assistant")
                .unwrap_or(false)
        })
        .and_then(|r| r.try_get::<String, _>("content").ok())
        .map(|c| trim(c.trim(), 320));

    let recent_user_prompts: Vec<String> = rows
        .iter()
        .rev()
        .filter(|r| r.try_get::<String, _>("role").map(|s| s == "user").unwrap_or(false))
        .take(5)
        .filter_map(|r| r.try_get::<String, _>("content").ok())
        .map(|c| format!("- {}", trim(c.trim(), 140)))
        .collect();

    let mut out = String::new();
    out.push_str(&format!(
        "Earlier in this conversation: {user_count} user message(s) and {asst_count} assistant response(s).\n\n"
    ));
    if let Some(g) = first_user {
        out.push_str(&format!("Original goal:\n- {g}\n\n"));
    }
    if !recent_user_prompts.is_empty() {
        out.push_str("Recent user requests (most recent first):\n");
        for p in &recent_user_prompts {
            out.push_str(p);
            out.push('\n');
        }
        out.push('\n');
    }
    if let Some(a) = last_assistant {
        out.push_str(&format!("Last assistant reply:\n- {a}\n"));
    }
    out
}

// ─────────────────────────────────────────────────────────────────────────
// Confirmation reply (Copilot-parity for tool-confirmation prompts)
// ─────────────────────────────────────────────────────────────────────────

#[derive(Deserialize)]
pub struct ConfirmRequest {
    #[serde(rename = "confirmationId")]
    pub confirmation_id: String,
    pub choice: String,
}

/// POST /agent/conversations/:id/confirm
/// Records the user's choice for a confirmation prompt. The runner will
/// pick this up on the next iteration. Currently this just persists the
/// answer as a synthetic user message so the next agent turn sees it.
pub async fn confirm_action(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(payload): Json<ConfirmRequest>,
) -> AppResult<Json<Value>> {
    let auth = super::perm::authed(&state, &headers).await?;
    let task = super::perm::task(&state, &auth, id, TaskAccess::Write).await?;
    let user_id = auth.user_id;

    let content = format!(
        "Confirmation `{}`: user chose `{}`.",
        payload.confirmation_id, payload.choice
    );
    let parts = json!([
        { "type": "text-delta", "text": content.clone() },
        { "type": "text-end", "text": "" }
    ]);
    sqlx::query(
        "insert into messages (id, conversation_id, user_id, role, content, parts) \
         values ($1, $2, $3, 'system', $4, $5)",
    )
    .bind(Uuid::now_v7())
    .bind(id)
    .bind(user_id)
    .bind(&content)
    .bind(parts)
    .execute(&state.db)
    .await?;

    sqlx::query("update conversations set updated_at = now() where id = $1")
        .bind(id)
        .execute(&state.db)
        .await?;
    audit::write(&state.db, Audit::person(user_id, "task.confirmed").workspace(task.workspace_id).target("task", id, None).after(json!({ "confirmation": payload.confirmation_id, "choice": payload.choice })).req(&headers)).await?;

    Ok(Json(json!({ "ok": true })))
}

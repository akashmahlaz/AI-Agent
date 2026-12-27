//! The team pages' endpoints: the board, task comments and reassigning,
//! the inbox, share links, analytics, the live workspace channel, and
//! keeping each task's pull request state current (a GitHub webhook when
//! the App can deliver one, and a poll every two minutes otherwise).

use std::{collections::HashMap, convert::Infallible, time::Duration};

use axum::{
    Json,
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::sse::{Event, KeepAlive, Sse},
};
use chrono::{DateTime, Utc};
use futures::{Stream, StreamExt};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Perm, TaskAccess},
};
use crate::{
    agent::team,
    http::error::{AppError, AppResult},
    state::AppState,
};

async fn in_ws(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(perm::Authed, perm::Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    Ok((auth, m))
}

/// The avatar tone the board gives a person, the same on every page.
fn tone(id: &Uuid) -> &'static str {
    const TONES: [&str; 6] = ["", "g2", "g3", "g4", "g5", "g6"];
    TONES[(id.as_bytes()[15] as usize) % TONES.len()]
}

/// Everyone in the workspace as the board draws them: name, initial, tone
/// and their first group.
async fn people(state: &AppState, ws: Uuid) -> AppResult<serde_json::Map<String, Value>> {
    let rows = sqlx::query(
        "select u.id, coalesce(nullif(u.display_name, ''), u.email) as name,
                (select g.name from group_members gm join groups g on g.id = gm.group_id
                  where gm.user_id = u.id and g.workspace_id = $1 order by g.name limit 1) as grp
           from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and m.status = 'active'",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let mut out = serde_json::Map::new();
    for r in rows {
        let id: Uuid = r.try_get("id")?;
        let name: String = r.try_get("name")?;
        let initial = name.chars().next().map(|c| c.to_uppercase().to_string()).unwrap_or_default();
        out.insert(id.to_string(), json!({ "name": name, "initial": initial, "tone": tone(&id), "group": r.try_get::<Option<String>, _>("grp")?.unwrap_or_default() }));
    }
    Ok(out)
}

/// Which board column a task state goes in (None: not on the board).
pub fn column(state: &str) -> Option<&'static str> {
    match state {
        "running" => Some("run"),
        "needs_you" => Some("need"),
        "ready_for_review" | "pr_open" => Some("rev"),
        "merged" => Some("done"),
        _ => None,
    }
}

/// The ready-for-review line: "212 tests · Reviewer approved".
pub fn ok_line(checks: &Value, review: &Value) -> String {
    let mut parts = Vec::new();
    if let Some(p) = checks.get("passed").and_then(Value::as_i64) {
        let f = checks.get("failed").and_then(Value::as_i64).unwrap_or(0);
        parts.push(if f > 0 { format!("{} tests, {f} failing", p + f) } else { format!("{p} tests") });
    }
    match review.get("verdict").and_then(Value::as_str) {
        Some("approve") => parts.push("Reviewer approved".into()),
        Some(_) => {
            let n = review.get("attention").and_then(Value::as_array).map(Vec::len).unwrap_or(0);
            parts.push(if n > 0 { format!("{n} Reviewer notes") } else { "Reviewer asked for changes".into() })
        }
        None => {}
    }
    parts.join(" · ")
}

#[derive(Deserialize, Default)]
pub struct TasksQuery {
    #[serde(default)]
    pub q: Option<String>,
    /// How far back merged tasks go, in days (default 7).
    #[serde(default)]
    pub days: Option<i32>,
    /// Only tasks changed after this time (catching up after a reconnect).
    #[serde(default)]
    pub changed_since: Option<DateTime<Utc>>,
}

/// GET /workspaces/{id}/tasks — every task the person may see, as the
/// board draws them.
pub async fn tasks(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(q): Query<TasksQuery>) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(&state, &headers, ws).await?;
    m.require(Perm::TaskRead)?;
    let all = m.can(Perm::TaskAll);
    let repos = perm::group_repos(&state.db, ws, auth.user_id).await?;
    let search = q.q.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| format!("%{}%", s.replace(['%', '_'], "")));
    let rows = sqlx::query(
        "select c.id, c.title, c.repo, c.work_branch, c.user_id, coalesce(c.assignee_id, c.user_id) as owner, c.task_state, c.current_step,
                c.team_state, c.diff_added, c.diff_removed, c.diff_files, c.changed_files, c.checks, c.review, c.summary, c.pr_number,
                coalesce(c.state_changed_at, c.updated_at) as moved, c.updated_at,
                q.agent_key as q_agent, q.question as q_text, q.options as q_options, q.id as q_id, q.run_id as q_run
           from conversations c
           left join lateral (select id, run_id, agent_key, question, options from run_questions
                               where conversation_id = c.id and answered_at is null order by created_at desc limit 1) q on true
          where c.workspace_id = $1
            and c.task_state in ('running', 'needs_you', 'ready_for_review', 'pr_open', 'merged')
            and (c.task_state <> 'merged' or c.merged_at > now() - make_interval(days => $5))
            and ($2 or c.user_id = $3 or c.assignee_id = $3 or lower(c.repo) = any($4))
            and ($6::text is null or c.title ilike $6 or c.repo ilike $6)
            and ($7::timestamptz is null or c.updated_at > $7)
          order by c.updated_at desc limit 500",
    )
    .bind(ws)
    .bind(all)
    .bind(auth.user_id)
    .bind(&repos)
    .bind(q.days.unwrap_or(7).clamp(1, 90))
    .bind(search)
    .bind(q.changed_since)
    .fetch_all(&state.db)
    .await?;
    let people = people(&state, ws).await?;
    let now = Utc::now();
    let tasks = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.try_get("id")?;
            let st: String = r.try_get("task_state")?;
            let owner: Uuid = r.try_get("owner")?;
            let moved: DateTime<Utc> = r.try_get("moved")?;
            let agents: Value = r.try_get("team_state")?;
            let ag: serde_json::Map<String, Value> = ["P", "C", "T", "R"]
                .iter()
                .map(|k| ((*k).to_owned(), agents.get(*k).cloned().unwrap_or_else(|| json!("off"))))
                .collect();
            let files: Value = r.try_get("changed_files")?;
            let n_files: i32 = r.try_get("diff_files")?;
            let mut shown: Vec<Value> = files.as_array().map(|a| a.iter().take(3).cloned().collect()).unwrap_or_default();
            if n_files > 3 {
                let (mut a, mut d) = (0i64, 0i64);
                for f in files.as_array().into_iter().flatten().skip(3) {
                    a += f.get(1).and_then(Value::as_i64).unwrap_or(0);
                    d += f.get(2).and_then(Value::as_i64).unwrap_or(0);
                }
                shown.push(json!([format!("+{} more files", n_files - 3), a, d]));
            }
            let checks: Option<Value> = r.try_get("checks")?;
            let review: Option<Value> = r.try_get("review")?;
            let q_text: Option<String> = r.try_get("q_text")?;
            let step: Option<String> = r.try_get("current_step")?;
            let group = people.get(&owner.to_string()).and_then(|p| p.get("group")).cloned().unwrap_or(json!(""));
            Ok(json!({
                "id": id,
                "s": column(&st),
                "state": st,
                "t": r.try_get::<String, _>("title")?,
                "repo": r.try_get::<Option<String>, _>("repo")?.map(|x| x.rsplit('/').next().unwrap_or(&x).to_owned()).unwrap_or_default(),
                "fullRepo": r.try_get::<Option<String>, _>("repo")?,
                "br": r.try_get::<Option<String>, _>("work_branch")?.unwrap_or_default(),
                "own": owner,
                "starter": r.try_get::<Uuid, _>("user_id")?,
                "g": group,
                "ag": ag,
                "add": r.try_get::<i32, _>("diff_added")?,
                "del": r.try_get::<i32, _>("diff_removed")?,
                "min": (now - moved).num_minutes().max(0),
                "steps": step.map(|s| vec![s]),
                "si": 0,
                "q": q_text.map(|t| json!([r.try_get::<Option<String>, _>("q_agent").ok().flatten().unwrap_or_else(|| "P".into()), t, r.try_get::<Option<Value>, _>("q_options").ok().flatten().unwrap_or(json!([]))])),
                "qid": r.try_get::<Option<Uuid>, _>("q_id")?,
                "qrun": r.try_get::<Option<Uuid>, _>("q_run")?,
                "pr": r.try_get::<Option<i32>, _>("pr_number")?,
                "ok": ok_line(checks.as_ref().unwrap_or(&Value::Null), review.as_ref().unwrap_or(&Value::Null)),
                "sum": r.try_get::<Value, _>("summary")?,
                "files": shown,
                "updatedAt": r.try_get::<DateTime<Utc>, _>("updated_at")?,
            }))
        })
        .collect::<AppResult<Vec<Value>>>()?;
    let groups: Vec<String> = sqlx::query_scalar("select name from groups where workspace_id = $1 order by name").bind(ws).fetch_all(&state.db).await?;
    let ws_repos: Vec<String> = sqlx::query_scalar("select repo from workspace_repos where workspace_id = $1 order by repo").bind(ws).fetch_all(&state.db).await?;
    Ok(Json(json!({ "me": auth.user_id, "people": people, "tasks": tasks, "groups": groups, "repos": ws_repos, "at": now })))
}

async fn task_in(state: &AppState, auth: &perm::Authed, ws: Uuid, id: Uuid) -> AppResult<perm::Task> {
    let t = perm::task(state, auth, id, TaskAccess::Read).await?;
    if t.workspace_id != ws {
        return Err(AppError::NotFound("no such task".into()));
    }
    Ok(t)
}

async fn activity(state: &AppState, ws: Uuid, task: Uuid, actor: Uuid, kind: &str, text: &str) -> AppResult<()> {
    sqlx::query("insert into task_activity (id, conversation_id, workspace_id, actor_id, kind, text) values ($1, $2, $3, $4, $5, $6)")
        .bind(Uuid::now_v7())
        .bind(task)
        .bind(ws)
        .bind(actor)
        .bind(kind)
        .bind(text)
        .execute(&state.db)
        .await?;
    Ok(())
}

async fn name_of(state: &AppState, user: Uuid) -> AppResult<String> {
    Ok(sqlx::query_scalar("select coalesce(nullif(display_name, ''), email) from users where id = $1")
        .bind(user)
        .fetch_optional(&state.db)
        .await?
        .unwrap_or_default())
}

/// An inbox item for one person.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn notify(state: &AppState, ws: Uuid, user: Uuid, kind: &str, task: Option<Uuid>, from: Option<Uuid>, body: &str, options: Value) -> AppResult<Uuid> {
    let id = Uuid::now_v7();
    sqlx::query(
        "insert into inbox_items (id, workspace_id, user_id, kind, conversation_id, from_user, body, options) values ($1, $2, $3, $4, $5, $6, $7, $8)",
    )
    .bind(id)
    .bind(ws)
    .bind(user)
    .bind(kind)
    .bind(task)
    .bind(from)
    .bind(body)
    .bind(options)
    .execute(&state.db)
    .await?;
    crate::live::publish_to(ws, user, "inbox.created", json!({ "id": id, "userId": user, "kind": kind }));
    Ok(id)
}

#[derive(Deserialize)]
pub struct ReassignBody {
    #[serde(alias = "ownerId")]
    pub owner_id: Uuid,
}

/// PATCH /workspaces/{id}/tasks/{tid} — give the task to someone else on
/// the board. Its starter, or an owner or admin.
pub async fn reassign(State(state): State<AppState>, headers: HeaderMap, Path((ws, id)): Path<(Uuid, Uuid)>, Json(b): Json<ReassignBody>) -> AppResult<Json<Value>> {
    let (auth, _) = in_ws(&state, &headers, ws).await?;
    let t = task_in(&state, &auth, ws, id).await?;
    if !t.is_mine() && !t.member.is_admin() {
        return Err(AppError::Forbidden("only the task's owner or an admin can reassign it".into()));
    }
    let to = perm::member(&state.db, ws, b.owner_id).await.map_err(|_| AppError::BadRequest("that person isn't in this workspace".into()))?;
    to.require(Perm::TaskRead)?;
    sqlx::query("update conversations set assignee_id = $2, updated_at = now() where id = $1")
        .bind(id)
        .bind(b.owner_id)
        .execute(&state.db)
        .await?;
    let (me, them) = (name_of(&state, auth.user_id).await?, name_of(&state, b.owner_id).await?);
    let title: String = sqlx::query_scalar("select title from conversations where id = $1").bind(id).fetch_one(&state.db).await?;
    activity(&state, ws, id, auth.user_id, "reassign", &format!("{me} reassigned it to {them}")).await?;
    if b.owner_id != auth.user_id {
        notify(&state, ws, b.owner_id, "mention", Some(id), Some(auth.user_id), &format!("{me} gave you “{title}”."), json!([{ "label": "Open task", "say": null, "to": format!("/chat/{id}") }])).await?;
    }
    crate::live::publish_task(&state.db, ws, id, "task.updated", json!({ "id": id, "own": b.owner_id })).await;
    audit::write(&state.db, Audit::person(auth.user_id, "task.reassigned").workspace(ws).target("task", id, Some(&title)).after(json!({ "to": b.owner_id })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "own": b.owner_id })))
}

fn comment_json(r: &sqlx::postgres::PgRow) -> AppResult<Value> {
    Ok(json!({
        "id": r.try_get::<Uuid, _>("id")?,
        "who": r.try_get::<Option<Uuid>, _>("user_id")?.map(|u| u.to_string()).or(r.try_get::<Option<String>, _>("agent_key")?),
        "body": r.try_get::<String, _>("body")?,
        "at": r.try_get::<DateTime<Utc>, _>("created_at")?,
    }))
}

/// GET /workspaces/{id}/tasks/{tid}/comments — comments and activity.
pub async fn comments(State(state): State<AppState>, headers: HeaderMap, Path((ws, id)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _) = in_ws(&state, &headers, ws).await?;
    task_in(&state, &auth, ws, id).await?;
    let rows = sqlx::query("select id, user_id, agent_key, body, created_at from task_comments where conversation_id = $1 order by created_at limit 500")
        .bind(id)
        .fetch_all(&state.db)
        .await?;
    let acts = sqlx::query("select kind, text, created_at from task_activity where conversation_id = $1 order by created_at limit 200")
        .bind(id)
        .fetch_all(&state.db)
        .await?;
    let activity: Vec<Value> = acts
        .iter()
        .map(|a| Ok(json!({ "kind": a.try_get::<String, _>("kind")?, "text": a.try_get::<String, _>("text")?, "at": a.try_get::<DateTime<Utc>, _>("created_at")? })))
        .collect::<AppResult<_>>()?;
    Ok(Json(json!({ "comments": rows.iter().map(comment_json).collect::<AppResult<Vec<_>>>()?, "activity": activity })))
}

#[derive(Deserialize)]
pub struct CommentBody {
    pub body: String,
}

/// The people and agents a comment @mentions. People by full name or first
/// name, agents by name or handle.
pub fn mentions(body: &str, people: &[(Uuid, String)], agents: &team::TeamConfig) -> (Vec<Uuid>, Vec<String>) {
    let lower = body.to_lowercase();
    let mut who = Vec::new();
    for (id, name) in people {
        let full = format!("@{}", name.to_lowercase());
        let first = format!("@{}", name.split_whitespace().next().unwrap_or("").to_lowercase());
        let at_word = |tag: &str| {
            lower.match_indices(tag).any(|(i, _)| {
                let next = lower[i + tag.len()..].chars().next();
                !next.is_some_and(|c| c.is_alphanumeric())
            })
        };
        if (name.len() > 1 && at_word(&full)) || (first.len() > 2 && at_word(&first)) {
            who.push(*id);
        }
    }
    let mut ags = Vec::new();
    for a in &agents.agents {
        for tag in [format!("@{}", a.name.to_lowercase()), format!("@{}", team::handle(&a.name))] {
            if let Some(i) = lower.find(&tag) {
                let next = lower[i + tag.len()..].chars().next();
                if !next.is_some_and(|c| c.is_alphanumeric()) && !ags.contains(&a.key) {
                    ags.push(a.key.clone());
                }
            }
        }
    }
    (who, ags)
}

/// POST /workspaces/{id}/tasks/{tid}/comments — @Name tells that person
/// (an inbox item); @Coder (any agent) asks that agent, whose reply is
/// posted back as a comment.
pub async fn add_comment(State(state): State<AppState>, headers: HeaderMap, Path((ws, id)): Path<(Uuid, Uuid)>, Json(b): Json<CommentBody>) -> AppResult<Json<Value>> {
    let (auth, _) = in_ws(&state, &headers, ws).await?;
    let t = task_in(&state, &auth, ws, id).await?;
    let body = b.body.trim();
    if body.is_empty() || body.len() > 8000 {
        return Err(AppError::BadRequest("a comment needs 1 to 8000 characters".into()));
    }
    let members: Vec<(Uuid, String)> = sqlx::query(
        "select u.id, coalesce(nullif(u.display_name, ''), u.email) as name from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and m.status = 'active'",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?
    .iter()
    .map(|r| Ok((r.try_get("id")?, r.try_get("name")?)))
    .collect::<AppResult<_>>()?;
    let agents = super::team::config_any(&state, ws, auth.user_id).await?;
    let (people, agent_keys) = mentions(body, &members, &agents);
    let cid = Uuid::now_v7();
    let row = sqlx::query(
        "insert into task_comments (id, conversation_id, workspace_id, user_id, body, mentions) values ($1, $2, $3, $4, $5, $6)
         returning id, user_id, agent_key, body, created_at",
    )
    .bind(cid)
    .bind(id)
    .bind(ws)
    .bind(auth.user_id)
    .bind(body)
    .bind(&people)
    .fetch_one(&state.db)
    .await?;
    let comment = comment_json(&row)?;
    crate::live::publish_task(&state.db, ws, id, "comment.created", json!({ "task": id, "comment": comment })).await;
    let me = name_of(&state, auth.user_id).await?;
    let title: String = sqlx::query_scalar("select title from conversations where id = $1").bind(id).fetch_one(&state.db).await?;
    for p in people.iter().filter(|p| **p != auth.user_id) {
        notify(&state, ws, *p, "mention", Some(id), Some(auth.user_id), &format!("{me} mentioned you on “{title}”: {body}"), json!([{ "label": "Open task", "say": null, "to": format!("/chat/{id}") }])).await?;
    }
    // Asking an agent starts a run in the task: only its starter may.
    let mut asked = None;
    if let Some(key) = agent_keys.first() {
        if t.is_mine() && t.member.can(Perm::TaskStart) {
            let payload: crate::agent::types::RunRequest = serde_json::from_value(json!({ "prompt": body, "conversation_id": id, "agent": key }))
                .map_err(|e| AppError::Internal(e.to_string()))?;
            let Json(run) = super::agent::create_run(State(state.clone()), headers.clone(), Json(payload)).await?;
            tokio::spawn(post_agent_reply(state.clone(), ws, id, run.run_id, key.clone()));
            asked = Some(json!({ "agent": key, "runId": run.run_id }));
        }
    }
    audit::write(&state.db, Audit::person(auth.user_id, "task.commented").workspace(ws).target("task", id, Some(&title)).after(json!({ "mentions": people, "agents": agent_keys })).req(&headers)).await?;
    Ok(Json(json!({ "comment": comment, "mentioned": people, "agentAsked": asked })))
}

/// When the agent asked in a comment finishes, its reply becomes a comment.
async fn post_agent_reply(state: AppState, ws: Uuid, task: Uuid, run: Uuid, key: String) {
    for _ in 0..1800 {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let status: Option<String> = sqlx::query_scalar("select status from runs where id = $1").bind(run).fetch_optional(&state.db).await.ok().flatten();
        match status.as_deref() {
            Some("completed" | "failed" | "cancelled") | None => break,
            _ => continue,
        }
    }
    let text: Option<String> = sqlx::query_scalar(
        "select content from messages where run_id = $1 and role = 'assistant' and content <> '' order by created_at desc limit 1",
    )
    .bind(run)
    .fetch_optional(&state.db)
    .await
    .ok()
    .flatten();
    let Some(text) = text.filter(|t| !t.trim().is_empty()) else { return };
    let text: String = text.chars().take(8000).collect();
    if let Ok(row) = sqlx::query(
        "insert into task_comments (id, conversation_id, workspace_id, agent_key, body) values ($1, $2, $3, $4, $5)
         returning id, user_id, agent_key, body, created_at",
    )
    .bind(Uuid::now_v7())
    .bind(task)
    .bind(ws)
    .bind(&key)
    .bind(&text)
    .fetch_one(&state.db)
    .await
    {
        if let Ok(c) = comment_json(&row) {
            crate::live::publish_task(&state.db, ws, task, "comment.created", json!({ "task": task, "comment": c })).await;
        }
    }
}

// ── Inbox ──────────────────────────────────────────────────────────────

#[derive(Deserialize, Default)]
pub struct InboxQuery {
    /// open (default) or done.
    #[serde(default)]
    pub state: Option<String>,
}

/// GET /workspaces/{id}/inbox — what waits on the person (or what they
/// dealt with today, `state=done`).
pub async fn inbox(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(q): Query<InboxQuery>) -> AppResult<Json<Value>> {
    let (auth, _) = in_ws(&state, &headers, ws).await?;
    let done = q.state.as_deref() == Some("done");
    let rows = sqlx::query(
        "select i.id, i.kind, i.agent_key, i.from_user, i.body, i.context, i.options, i.reply_hint, i.state, i.answered_with, i.answered_at,
                i.read_at, i.created_at, i.conversation_id, i.question_id, i.snoozed_until, c.title, c.repo,
                coalesce(nullif(u.display_name, ''), u.email) as from_name
           from inbox_items i
           left join conversations c on c.id = i.conversation_id
           left join users u on u.id = i.from_user
          where i.user_id = $1 and i.workspace_id = $2
            and case when $3 then i.state = 'done' and i.updated_at > now() - interval '1 day'
                     else i.state = 'open' or (i.state = 'snoozed' and i.snoozed_until <= now()) end
          order by i.created_at desc limit 200",
    )
    .bind(auth.user_id)
    .bind(ws)
    .bind(done)
    .fetch_all(&state.db)
    .await?;
    let now = Utc::now();
    let items = rows.iter().map(|r| item_json(r, now)).collect::<AppResult<Vec<_>>>()?;
    // Who items can be passed to, and the names on people's items.
    let people = people(&state, ws).await?;
    Ok(Json(json!({ "items": items, "me": auth.user_id, "people": people })))
}

fn ago(d: chrono::Duration) -> String {
    let m = d.num_minutes().max(0);
    if m < 60 {
        format!("{}m", m.max(1))
    } else if m < 1440 {
        format!("{}h", m / 60)
    } else {
        format!("{}d", m / 1440)
    }
}

fn item_json(r: &sqlx::postgres::PgRow, now: DateTime<Utc>) -> AppResult<Value> {
    let created: DateTime<Utc> = r.try_get("created_at")?;
    let task: Option<Uuid> = r.try_get("conversation_id")?;
    let kind: String = r.try_get("kind")?;
    let repo: Option<String> = r.try_get("repo")?;
    let mut acts: Value = r.try_get("options")?;
    if acts.as_array().is_none_or(Vec::is_empty) && kind != "agent" {
        acts = json!([{ "label": "Done", "say": "Done" }]);
    }
    let open_to = match (kind.as_str(), task) {
        ("review", Some(t)) => format!("/review/{t}"),
        (_, Some(t)) => format!("/chat/{t}"),
        _ => "/board".into(),
    };
    Ok(json!({
        "id": r.try_get::<Uuid, _>("id")?,
        // A mention shows in the Reviews tab's place in the design: people asking.
        "kind": if kind == "mention" { "review".to_owned() } else { kind.clone() },
        "a": r.try_get::<Option<String>, _>("agent_key")?,
        "p": r.try_get::<Option<Uuid>, _>("from_user")?.map(|u| u.to_string()),
        "who": r.try_get::<Option<String>, _>("from_name")?,
        "task": r.try_get::<Option<String>, _>("title")?.unwrap_or_default(),
        "taskId": task,
        "questionId": r.try_get::<Option<Uuid>, _>("question_id")?,
        "repo": repo.map(|x| x.rsplit('/').next().unwrap_or(&x).to_owned()).unwrap_or_default(),
        "when": ago(now - created),
        "unread": r.try_get::<Option<DateTime<Utc>>, _>("read_at")?.is_none(),
        "wait": (now - created).num_minutes().max(0),
        "text": r.try_get::<String, _>("body")?,
        "ctx": r.try_get::<Value, _>("context")?,
        "acts": acts,
        "reply": r.try_get::<Option<String>, _>("reply_hint")?,
        "open": { "label": if kind == "review" { "Open review" } else { "Open task" }, "to": open_to },
        "state": r.try_get::<String, _>("state")?,
        "answeredWith": r.try_get::<Option<String>, _>("answered_with")?,
        "answeredAt": r.try_get::<Option<DateTime<Utc>>, _>("answered_at")?,
    }))
}

/// GET /workspaces/{id}/inbox/count — the sidebar badge.
pub async fn inbox_count(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, _) = in_ws(&state, &headers, ws).await?;
    let rows = sqlx::query(
        "select kind, count(*) as n from inbox_items
          where user_id = $1 and workspace_id = $2 and (state = 'open' or (state = 'snoozed' and snoozed_until <= now()))
          group by kind",
    )
    .bind(auth.user_id)
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let mut by = serde_json::Map::new();
    let mut total = 0i64;
    for r in rows {
        let n: i64 = r.try_get("n")?;
        total += n;
        by.insert(r.try_get("kind")?, json!(n));
    }
    Ok(Json(json!({ "open": total, "byKind": by })))
}

async fn my_item(state: &AppState, headers: &HeaderMap, id: Uuid) -> AppResult<(perm::Authed, sqlx::postgres::PgRow)> {
    let auth = perm::authed(state, headers).await?;
    let row = sqlx::query("select id, workspace_id, user_id, kind, question_id, conversation_id, state, answered_with, delivered_at, body, approval_id from inbox_items where id = $1")
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such item".into()))?;
    if row.try_get::<Uuid, _>("user_id")? != auth.user_id {
        return Err(AppError::NotFound("no such item".into()));
    }
    // Still in the workspace.
    perm::member(&state.db, row.try_get("workspace_id")?, auth.user_id).await?;
    Ok((auth, row))
}

fn resolved(row: &sqlx::postgres::PgRow, id: Uuid) -> AppResult<()> {
    let ws: Uuid = row.try_get("workspace_id")?;
    let who: Uuid = row.try_get("user_id")?;
    crate::live::publish_to(ws, who, "inbox.resolved", json!({ "id": id, "userId": who }));
    Ok(())
}

/// POST /inbox/{id}/read
pub async fn inbox_read(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    my_item(&state, &headers, id).await?;
    sqlx::query("update inbox_items set read_at = coalesce(read_at, now()) where id = $1").bind(id).execute(&state.db).await?;
    Ok(Json(json!({ "ok": true })))
}

/// How long an answer waits before it reaches the agent, so Undo works.
pub const UNDO_WINDOW: Duration = Duration::from_secs(5);

#[derive(Deserialize)]
pub struct AnswerBody {
    pub answer: String,
}

/// POST /inbox/{id}/answer — answers the item. An agent's question gets the
/// answer after the undo window.
pub async fn inbox_answer(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<AnswerBody>) -> AppResult<Json<Value>> {
    let (auth, row) = my_item(&state, &headers, id).await?;
    let answer = b.answer.trim();
    if answer.is_empty() || answer.len() > 4000 {
        return Err(AppError::BadRequest("the answer needs 1 to 4000 characters".into()));
    }
    let done = sqlx::query(
        "update inbox_items set state = 'done', answered_with = $2, answered_at = now(), read_at = coalesce(read_at, now()),
                deliver_at = now() + make_interval(secs => $3), updated_at = now()
          where id = $1 and state <> 'done'",
    )
    .bind(id)
    .bind(answer)
    .bind(UNDO_WINDOW.as_secs_f64())
    .execute(&state.db)
    .await?
    .rows_affected();
    if done == 0 {
        return Err(AppError::Conflict("that item is already done".into()));
    }
    resolved(&row, id)?;
    let kind: String = row.try_get("kind")?;
    let task: Option<Uuid> = row.try_get("conversation_id")?;
    let mut opened: Option<Value> = None;
    // A review item's "Open pull request": the person opens it here, as on the review page.
    if let (true, Some(t)) = (kind == "review" && answer.to_ascii_lowercase().contains("pull request"), task) {
        let title: String = sqlx::query_scalar("select title from conversations where id = $1").bind(t).fetch_one(&state.db).await?;
        let body: super::pull_request::PullRequestBody = serde_json::from_value(json!({ "title": title })).map_err(|e| AppError::Internal(e.to_string()))?;
        match super::pull_request::open_pull_request(State(state.clone()), Path(t), headers.clone(), Json(body)).await {
            Ok(Json(pr)) => opened = Some(pr),
            Err(e) => {
                // Not opened: the item stays open.
                sqlx::query("update inbox_items set state = 'open', answered_with = null, answered_at = null, deliver_at = null where id = $1").bind(id).execute(&state.db).await?;
                return Err(e);
            }
        }
        sqlx::query("update inbox_items set delivered_at = now() where id = $1").bind(id).execute(&state.db).await?;
    } else if let Some(a) = row.try_get::<Option<Uuid>, _>("approval_id")? {
        let yes = answer.to_ascii_lowercase().starts_with("approve") || answer.eq_ignore_ascii_case("yes");
        super::policy::decide(&state, a, auth.user_id, yes).await?;
        sqlx::query("update inbox_items set delivered_at = now() where id = $1").bind(id).execute(&state.db).await?;
    } else if let Some(q) = row.try_get::<Option<Uuid>, _>("question_id")? {
        let (st, hd, answer, who) = (state.clone(), headers.clone(), answer.to_owned(), auth.clone());
        tokio::spawn(async move {
            tokio::time::sleep(UNDO_WINDOW).await;
            if let Err(e) = deliver_item(&st, &hd, &who, id, q, &answer).await {
                tracing::warn!(item = %id, error = %e, "delivering an inbox answer failed");
            }
        });
    } else {
        sqlx::query("update inbox_items set delivered_at = now() where id = $1").bind(id).execute(&state.db).await?;
    }
    let ws: Uuid = row.try_get("workspace_id")?;
    audit::write(&state.db, Audit::person(auth.user_id, "inbox.answered").workspace(ws).target("inbox_item", id, None).after(json!({ "answer": answer })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "undoSeconds": UNDO_WINDOW.as_secs(), "pullRequest": opened })))
}

/// Delivers an inbox answer to its agent, unless it was undone.
pub(crate) async fn deliver_item(state: &AppState, headers: &HeaderMap, auth: &perm::Authed, id: Uuid, question: Uuid, answer: &str) -> AppResult<()> {
    let still: Option<Uuid> = sqlx::query_scalar(
        "update inbox_items set delivered_at = now() where id = $1 and state = 'done' and answered_with = $2 and delivered_at is null returning id",
    )
    .bind(id)
    .bind(answer)
    .fetch_optional(&state.db)
    .await?;
    if still.is_none() {
        return Ok(());
    }
    if team::record_answer(&state.db, question, answer, Some(auth.user_id)).await.map_err(super::team::internal)? {
        super::team::deliver(state, headers, auth, question, answer).await?;
    }
    Ok(())
}

/// POST /inbox/{id}/undo — takes an answer back while it hasn't reached the
/// agent, or reopens a done item.
pub async fn inbox_undo(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (_, row) = my_item(&state, &headers, id).await?;
    let question: Option<Uuid> = row.try_get("question_id")?;
    let delivered: Option<DateTime<Utc>> = row.try_get("delivered_at")?;
    if question.is_some() && delivered.is_some() {
        return Err(AppError::Conflict("the agent already has that answer".into()));
    }
    sqlx::query(
        "update inbox_items set state = 'open', answered_with = null, answered_at = null, deliver_at = null, delivered_at = null,
                snoozed_until = null, updated_at = now() where id = $1",
    )
    .bind(id)
    .execute(&state.db)
    .await?;
    let ws: Uuid = row.try_get("workspace_id")?;
    let who: Uuid = row.try_get("user_id")?;
    crate::live::publish_to(ws, who, "inbox.created", json!({ "id": id, "userId": who }));
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct PassBody {
    #[serde(alias = "toUser")]
    pub to_user: Uuid,
    #[serde(default)]
    pub note: Option<String>,
}

/// POST /inbox/{id}/pass — hands the item to someone else in the workspace.
pub async fn inbox_pass(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<PassBody>) -> AppResult<Json<Value>> {
    let (auth, row) = my_item(&state, &headers, id).await?;
    let ws: Uuid = row.try_get("workspace_id")?;
    if b.to_user == auth.user_id {
        return Err(AppError::BadRequest("pass it to someone else".into()));
    }
    perm::member(&state.db, ws, b.to_user).await.map_err(|_| AppError::BadRequest("that person isn't in this workspace".into()))?;
    let them = name_of(&state, b.to_user).await?;
    let mut tx = state.db.begin().await?;
    let new_id = Uuid::now_v7();
    sqlx::query(
        "insert into inbox_items (id, workspace_id, user_id, kind, conversation_id, question_id, agent_key, from_user, body, context, options, reply_hint)
         select $2, workspace_id, $3, kind, conversation_id, question_id, agent_key, $4, body || coalesce(E'\\n\\n' || $5, ''), context, options, reply_hint
           from inbox_items where id = $1",
    )
    .bind(id)
    .bind(new_id)
    .bind(b.to_user)
    .bind(auth.user_id)
    .bind(b.note.as_deref().map(str::trim).filter(|n| !n.is_empty()))
    .execute(&mut *tx)
    .await?;
    sqlx::query("update inbox_items set state = 'done', answered_with = $2, answered_at = now(), delivered_at = now(), updated_at = now() where id = $1")
        .bind(id)
        .bind(format!("Passed to {them}"))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    resolved(&row, id)?;
    crate::live::publish_to(ws, b.to_user, "inbox.created", json!({ "id": new_id, "userId": b.to_user }));
    audit::write(&state.db, Audit::person(auth.user_id, "inbox.passed").workspace(ws).target("inbox_item", id, None).after(json!({ "to": b.to_user })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "id": new_id, "to": them })))
}

#[derive(Deserialize, Default)]
pub struct SnoozeBody {
    #[serde(default)]
    pub until: Option<DateTime<Utc>>,
    #[serde(default)]
    pub minutes: Option<i64>,
}

/// POST /inbox/{id}/snooze — hides the item until a time (default: 9:00
/// tomorrow UTC).
pub async fn inbox_snooze(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<SnoozeBody>) -> AppResult<Json<Value>> {
    let (_, row) = my_item(&state, &headers, id).await?;
    let until = match (b.until, b.minutes) {
        (Some(t), _) => t,
        (None, Some(m)) => Utc::now() + chrono::Duration::minutes(m.clamp(1, 60 * 24 * 30)),
        (None, None) => {
            let tomorrow = Utc::now().date_naive() + chrono::Days::new(1);
            tomorrow.and_hms_opt(9, 0, 0).expect("9:00").and_utc()
        }
    };
    if until <= Utc::now() {
        return Err(AppError::BadRequest("snooze until a time in the future".into()));
    }
    sqlx::query("update inbox_items set state = 'snoozed', snoozed_until = $2, updated_at = now() where id = $1 and state <> 'done'")
        .bind(id)
        .bind(until)
        .execute(&state.db)
        .await?;
    resolved(&row, id)?;
    Ok(Json(json!({ "ok": true, "until": until })))
}

/// POST /inbox/{id}/dismiss
pub async fn inbox_dismiss(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let (_, row) = my_item(&state, &headers, id).await?;
    if row.try_get::<Option<Uuid>, _>("question_id")?.is_some() {
        return Err(AppError::BadRequest("an agent is waiting on this one: answer it or pass it on".into()));
    }
    sqlx::query("update inbox_items set state = 'done', answered_at = now(), delivered_at = now(), updated_at = now() where id = $1")
        .bind(id)
        .execute(&state.db)
        .await?;
    resolved(&row, id)?;
    Ok(Json(json!({ "ok": true })))
}

// ── Share links ────────────────────────────────────────────────────────

#[derive(Deserialize, Default)]
pub struct ShareBody {
    /// Days until it expires; 0 or absent: never.
    #[serde(default, alias = "expiresInDays")]
    pub expires_in_days: Option<i64>,
    #[serde(default, alias = "includeCode")]
    pub include_code: Option<bool>,
}

fn share_json(r: &sqlx::postgres::PgRow) -> AppResult<Value> {
    let id: String = r.try_get("id")?;
    Ok(json!({
        "id": id, "url": format!("/share/{id}"),
        "includeCode": r.try_get::<bool, _>("include_code")?,
        "expiresAt": r.try_get::<Option<DateTime<Utc>>, _>("expires_at")?,
        "revokedAt": r.try_get::<Option<DateTime<Utc>>, _>("revoked_at")?,
        "views": r.try_get::<i32, _>("views")?,
        "createdAt": r.try_get::<DateTime<Utc>, _>("created_at")?,
    }))
}

fn expiry(days: Option<i64>) -> AppResult<Option<DateTime<Utc>>> {
    match days {
        None | Some(0) => Ok(None),
        Some(d) if (1..=365).contains(&d) => Ok(Some(Utc::now() + chrono::Duration::days(d))),
        Some(_) => Err(AppError::BadRequest("a link lasts 1 to 365 days, or never ends".into())),
    }
}

/// POST /workspaces/{id}/tasks/{tid}/shares
pub async fn create_share(State(state): State<AppState>, headers: HeaderMap, Path((ws, id)): Path<(Uuid, Uuid)>, Json(b): Json<ShareBody>) -> AppResult<Json<Value>> {
    let (auth, m) = in_ws(&state, &headers, ws).await?;
    task_in(&state, &auth, ws, id).await?;
    super::policy::may_share(&state, &m, id).await?;
    let sid = format!("{}{}", Uuid::new_v4().simple(), &Uuid::new_v4().simple().to_string()[..8]);
    let row = sqlx::query(
        "insert into shares (id, conversation_id, workspace_id, created_by, include_code, expires_at) values ($1, $2, $3, $4, $5, $6)
         returning id, include_code, expires_at, revoked_at, views, created_at",
    )
    .bind(&sid)
    .bind(id)
    .bind(ws)
    .bind(auth.user_id)
    .bind(b.include_code.unwrap_or(true))
    .bind(expiry(b.expires_in_days)?)
    .fetch_one(&state.db)
    .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "share.created").workspace(ws).target("task", id, None).after(json!({ "share": sid, "days": b.expires_in_days })).req(&headers)).await?;
    Ok(Json(share_json(&row)?))
}

async fn share_row(state: &AppState, sid: &str) -> AppResult<sqlx::postgres::PgRow> {
    sqlx::query(
        "select s.id, s.conversation_id, s.workspace_id, s.created_by, s.include_code, s.expires_at, s.revoked_at, s.views, s.created_at,
                w.name as ws_name
           from shares s join workspaces w on w.id = s.workspace_id where s.id = $1",
    )
    .bind(sid)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("no such link".into()))
}

/// A link that no longer opens. A member may still learn whose link it was
/// and what it showed, so they can ask for a new one.
async fn gone(state: &AppState, sid: &str, task: Uuid, ws_name: &str, code: &'static str, msg: &str) -> AppResult<AppError> {
    let r = sqlx::query(
        "select c.title, coalesce(nullif(u.display_name, ''), u.email) as by from conversations c
           join users u on u.id = coalesce((select created_by from shares where id = $2), c.user_id) where c.id = $1",
    )
    .bind(task)
    .bind(sid)
    .fetch_optional(&state.db)
    .await?;
    let (title, by) = match r {
        Some(r) => (r.try_get::<String, _>("title")?, r.try_get::<String, _>("by")?),
        None => (String::new(), String::new()),
    };
    Ok(AppError::Detail(StatusCode::GONE, code, msg.into(), json!({ "workspace": ws_name, "title": title, "by": by })))
}

/// GET /shares/{id} — the task's story, for people in its workspace.
pub async fn show_share(State(state): State<AppState>, headers: HeaderMap, Path(sid): Path<String>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let s = share_row(&state, &sid).await?;
    let ws: Uuid = s.try_get("workspace_id")?;
    let ws_name: String = s.try_get("ws_name")?;
    if perm::member(&state.db, ws, auth.user_id).await.is_err() {
        return Err(AppError::Detail(StatusCode::FORBIDDEN, "not_a_member", format!("This link is for people in {ws_name}."), json!({ "workspace": ws_name, "sso": false })));
    }
    let task: Uuid = s.try_get("conversation_id")?;
    if s.try_get::<Option<DateTime<Utc>>, _>("revoked_at")?.is_some() {
        return Err(gone(&state, &sid, task, &ws_name, "revoked", "This link was turned off.").await?);
    }
    if s.try_get::<Option<DateTime<Utc>>, _>("expires_at")?.is_some_and(|e| e <= Utc::now()) {
        return Err(gone(&state, &sid, task, &ws_name, "expired", "This link has expired.").await?);
    }
    let c = sqlx::query(
        "select c.title, c.repo, c.branch, c.work_branch, c.created_at, c.updated_at, c.user_id, coalesce(nullif(u.display_name, ''), u.email) as owner
           from conversations c join users u on u.id = c.user_id where c.id = $1",
    )
    .bind(task)
    .fetch_one(&state.db)
    .await?;
    // The story: each agent's replies in order, with when.
    let steps = sqlx::query(
        "select agent_key, content, created_at, role from messages
          where conversation_id = $1 and (role = 'user' or (role = 'assistant' and content <> '')) order by created_at limit 300",
    )
    .bind(task)
    .fetch_all(&state.db)
    .await?
    .iter()
    .map(|m| {
        let role: String = m.try_get("role")?;
        let text: String = m.try_get("content")?;
        let head: String = text.split(['\n']).find(|l| !l.trim().is_empty()).unwrap_or("").chars().take(200).collect();
        Ok(json!({
            "who": if role == "user" { Some("U".to_owned()) } else { m.try_get::<Option<String>, _>("agent_key")? },
            "head": head, "text": text.chars().take(4000).collect::<String>(),
            "at": m.try_get::<DateTime<Utc>, _>("created_at")?,
        }))
    })
    .collect::<AppResult<Vec<Value>>>()?;
    let team = super::team::team_view(&state, task).await?;
    let notes = sqlx::query("select path, side, line, agent_key, body, severity, state from review_comments where conversation_id = $1 order by created_at")
        .bind(task)
        .fetch_all(&state.db)
        .await?
        .iter()
        .map(|n| {
            Ok(json!({ "path": n.try_get::<String, _>("path")?, "side": n.try_get::<String, _>("side")?, "line": n.try_get::<i32, _>("line")?,
                       "agent": n.try_get::<Option<String>, _>("agent_key")?, "body": n.try_get::<String, _>("body")?,
                       "severity": n.try_get::<String, _>("severity")?, "state": n.try_get::<String, _>("state")? }))
        })
        .collect::<AppResult<Vec<Value>>>()?;
    let include_code: bool = s.try_get("include_code")?;
    let owner_id: Uuid = c.try_get("user_id")?;
    let diff = if include_code {
        let root = super::agent::workspace_path_for(&state, &owner_id, &task, None)?;
        if root.join(".git").exists() {
            crate::agent::team::dispatch(
                &team::Caller { db: &state.db, run_id: Uuid::nil(), conversation: task, workspace: None, agent_key: "", root: &root },
                "read_diff",
                &json!({}),
            )
            .await
            .ok()
            .map(|(v, _)| v)
        } else {
            None
        }
    } else {
        None
    };
    sqlx::query("update shares set views = views + 1 where id = $1").bind(&sid).execute(&state.db).await?;
    audit::write_logged(&state.db, Audit::person(auth.user_id, "share.viewed").workspace(ws).target("task", task, None).after(json!({ "share": sid })).req(&headers)).await;
    Ok(Json(json!({
        "link": share_json(&s)?,
        "workspace": ws_name,
        "mine": s.try_get::<Option<Uuid>, _>("created_by")? == Some(auth.user_id),
        "task": {
            "id": task, "title": c.try_get::<String, _>("title")?, "repo": c.try_get::<Option<String>, _>("repo")?,
            "base": c.try_get::<Option<String>, _>("branch")?, "branch": c.try_get::<Option<String>, _>("work_branch")?,
            "owner": c.try_get::<String, _>("owner")?, "createdAt": c.try_get::<DateTime<Utc>, _>("created_at")?,
            "updatedAt": c.try_get::<DateTime<Utc>, _>("updated_at")?,
        },
        "steps": steps,
        "team": team,
        "notes": notes,
        "diff": diff,
    })))
}

async fn share_editor(state: &AppState, headers: &HeaderMap, sid: &str) -> AppResult<(perm::Authed, sqlx::postgres::PgRow)> {
    let auth = perm::authed(state, headers).await?;
    let s = share_row(state, sid).await?;
    let m = perm::member(&state.db, s.try_get("workspace_id")?, auth.user_id).await.map_err(|_| AppError::NotFound("no such link".into()))?;
    if s.try_get::<Option<Uuid>, _>("created_by")? != Some(auth.user_id) && !m.is_admin() {
        return Err(AppError::Forbidden("only the person who made the link, or an admin, can change it".into()));
    }
    Ok((auth, s))
}

/// PATCH /shares/{id}
pub async fn patch_share(State(state): State<AppState>, headers: HeaderMap, Path(sid): Path<String>, Json(b): Json<ShareBody>) -> AppResult<Json<Value>> {
    let (auth, s) = share_editor(&state, &headers, &sid).await?;
    let row = sqlx::query(
        "update shares set include_code = coalesce($2, include_code),
                expires_at = case when $3 then $4 else expires_at end, updated_at = now()
          where id = $1 returning id, include_code, expires_at, revoked_at, views, created_at",
    )
    .bind(&sid)
    .bind(b.include_code)
    .bind(b.expires_in_days.is_some())
    .bind(expiry(b.expires_in_days)?)
    .fetch_one(&state.db)
    .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "share.changed").workspace(s.try_get("workspace_id")?).target("task", s.try_get("conversation_id")?, None).after(json!({ "share": sid, "days": b.expires_in_days, "includeCode": b.include_code })).req(&headers)).await?;
    Ok(Json(share_json(&row)?))
}

/// POST /shares/{id}/revoke
pub async fn revoke_share(State(state): State<AppState>, headers: HeaderMap, Path(sid): Path<String>) -> AppResult<Json<Value>> {
    let (auth, s) = share_editor(&state, &headers, &sid).await?;
    sqlx::query("update shares set revoked_at = coalesce(revoked_at, now()), updated_at = now() where id = $1").bind(&sid).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "share.revoked").workspace(s.try_get("workspace_id")?).target("task", s.try_get("conversation_id")?, None).after(json!({ "share": sid })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// POST /shares/{id}/request-new — someone with an old link asks its maker
/// for a new one.
pub async fn request_share(State(state): State<AppState>, headers: HeaderMap, Path(sid): Path<String>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let s = share_row(&state, &sid).await?;
    let ws: Uuid = s.try_get("workspace_id")?;
    perm::member(&state.db, ws, auth.user_id).await.map_err(|_| AppError::NotFound("no such link".into()))?;
    let Some(maker) = s.try_get::<Option<Uuid>, _>("created_by")? else {
        return Err(AppError::BadRequest("nobody can renew this link".into()));
    };
    let me = name_of(&state, auth.user_id).await?;
    let task: Uuid = s.try_get("conversation_id")?;
    let title: String = sqlx::query_scalar("select title from conversations where id = $1").bind(task).fetch_one(&state.db).await?;
    notify(&state, ws, maker, "alert", Some(task), Some(auth.user_id), &format!("{me} asked for a new link to “{title}”."), json!([{ "label": "Open task", "say": null, "to": format!("/chat/{task}") }])).await?;
    Ok(Json(json!({ "ok": true })))
}

// ── Analytics ──────────────────────────────────────────────────────────

#[derive(Deserialize, Default)]
pub struct AnalyticsQuery {
    #[serde(default)]
    pub range: Option<i32>,
    #[serde(default)]
    pub group: Option<String>,
}

/// GET /workspaces/{id}/analytics?range=7|30|90&group= — numbers from the
/// stored tasks and runs.
pub async fn analytics(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(q): Query<AnalyticsQuery>) -> AppResult<Json<Value>> {
    let (_, m) = in_ws(&state, &headers, ws).await?;
    m.require(Perm::TaskRead)?;
    let days = match q.range.unwrap_or(30) {
        7 => 7,
        90 => 90,
        _ => 30,
    };
    let group = q.group.as_deref().filter(|g| !g.is_empty() && *g != "All groups");
    // Per task, in this period and the one before: opened, merged, hours,
    // checks, and the group of its owner.
    let rows = sqlx::query(
        "with t as (
            select c.id, c.title, c.repo, c.created_at, c.merged_at, c.task_state, c.checks, coalesce(c.assignee_id, c.user_id) as owner,
                   (select max(r.completed_at) from runs r where r.conversation_id = c.id) as last_run,
                   (select g.name from group_members gm join groups g on g.id = gm.group_id
                     where gm.user_id = coalesce(c.assignee_id, c.user_id) and g.workspace_id = $1 order by g.name limit 1) as grp,
                   (select coalesce(sum(extract(epoch from (r.completed_at - r.started_at))), 0)::float8 from runs r
                     where r.conversation_id = c.id and r.parent_run_id is null and r.started_at is not null and r.completed_at is not null) as secs,
                   (select count(*) from run_checks k where k.conversation_id = c.id and k.status = 'failed') as fails,
                   (select count(*) from messages mm where mm.conversation_id = c.id and mm.role = 'user') as asks,
                   c.pr_size
              from conversations c
             where c.workspace_id = $1 and (c.created_at > now() - make_interval(days => $2 * 2) or c.merged_at > now() - make_interval(days => $2 * 2))
        )
        select * from t where ($3::text is null or grp = $3)",
    )
    .bind(ws)
    .bind(days)
    .bind(group)
    .fetch_all(&state.db)
    .await?;
    let now = Utc::now();
    let start = now - chrono::Duration::days(days as i64);
    let prev_start = start - chrono::Duration::days(days as i64);
    #[derive(Default, Clone)]
    struct Tot {
        o: i64,
        m: i64,
        h: f64,
        first: i64,
        fixed: i64,
        failed: i64,
        /// Minutes from request to merged, and from the agents' last step to
        /// merged (waiting for a person), one per merged task (for medians).
        to_merge: Vec<f64>,
        wait: Vec<f64>,
        /// Estimated hand-made hours saved by the merged ones.
        saved: f64,
    }
    // How long people here took by hand, by change size: the middle value of
    // the last year of their merged pull requests (and of all of them, for a
    // size with no history yet).
    let hist = sqlx::query("select size, hours from pr_history where workspace_id = $1 and merged_at > now() - interval '365 days'")
        .bind(ws)
        .fetch_all(&state.db)
        .await?;
    let mut by_size: [Vec<f64>; 4] = Default::default();
    let mut all_hist = Vec::with_capacity(hist.len());
    for h in &hist {
        let hours: f64 = h.try_get("hours")?;
        by_size[size_bucket(h.try_get("size")?)].push(hours);
        all_hist.push(hours);
    }
    let mid = |xs: &mut Vec<f64>| -> Option<f64> {
        if xs.is_empty() {
            return None;
        }
        xs.sort_by(|a, b| a.total_cmp(b));
        let n = xs.len();
        Some(if n % 2 == 1 { xs[n / 2] } else { (xs[n / 2 - 1] + xs[n / 2]) / 2.0 })
    };
    let overall = mid(&mut all_hist);
    let by_size: Vec<Option<f64>> = by_size.iter_mut().map(|v| mid(v).or(overall)).collect();
    let has_history = overall.is_some();
    let (mut cur, mut prev) = (Tot::default(), Tot::default());
    let mut flow = [0i64; 4];
    let mut by_group: HashMap<String, Tot> = HashMap::new();
    let mut by_repo: HashMap<String, Tot> = HashMap::new();
    let mut by_person: HashMap<Uuid, (String, Tot, Vec<String>)> = HashMap::new();
    let buckets = if days == 7 { 7 } else if days == 30 { 30 } else { 13 };
    let width = chrono::Duration::days(days as i64) / buckets;
    let mut series_o = vec![0i64; buckets as usize];
    let mut series_m = vec![0i64; buckets as usize];
    for r in &rows {
        let created: DateTime<Utc> = r.try_get("created_at")?;
        let merged: Option<DateTime<Utc>> = r.try_get("merged_at")?;
        let secs: f64 = r.try_get("secs")?;
        let fails: i64 = r.try_get("fails")?;
        let checks: Option<Value> = r.try_get("checks")?;
        let passed_now = checks.as_ref().and_then(|c| c.get("status")).and_then(Value::as_str) == Some("passed");
        let grp: Option<String> = r.try_get("grp")?;
        let repo: Option<String> = r.try_get("repo")?;
        let owner: Uuid = r.try_get("owner")?;
        let last_run: Option<DateTime<Utc>> = r.try_get("last_run")?;
        let to_merge = merged.map(|d| (d - created).num_seconds().max(0) as f64 / 60.0).unwrap_or(0.0);
        // Hand-made hours this change would have taken, minus people's time
        // steering the agents (each message after the first) and reviewing it.
        let asks: i64 = r.try_get("asks")?;
        let size: Option<i32> = r.try_get("pr_size")?;
        let saved = by_size[size_bucket(size.unwrap_or(0))]
            .map(|h| (h - ((asks - 1).max(0) as f64 * STEER_MIN + REVIEW_MIN) / 60.0).max(0.0))
            .unwrap_or(0.0);
        let wait = match (merged, last_run) {
            (Some(d), Some(l)) => (d - l).num_seconds().max(0) as f64 / 60.0,
            _ => 0.0,
        };
        let add = |t: &mut Tot, opened: bool, was_merged: bool| {
            if opened {
                t.o += 1;
                t.h += secs / 3600.0;
                if checks.is_some() {
                    if passed_now && fails == 0 {
                        t.first += 1;
                    } else if passed_now {
                        t.fixed += 1;
                    } else {
                        t.failed += 1;
                    }
                }
            }
            if was_merged {
                t.m += 1;
                t.saved += saved;
                t.to_merge.push(to_merge);
                t.wait.push(wait);
            }
        };
        let in_cur = created > start;
        let merged_cur = merged.is_some_and(|d| d > start);
        add(&mut cur, in_cur, merged_cur);
        add(&mut prev, created > prev_start && created <= start, merged.is_some_and(|d| d > prev_start && d <= start));
        if in_cur || merged_cur {
            add(by_group.entry(grp.clone().unwrap_or_else(|| "No group".into())).or_default(), in_cur, merged_cur);
            if let Some(repo) = &repo {
                add(by_repo.entry(repo.rsplit('/').next().unwrap_or(repo).to_owned()).or_default(), in_cur, merged_cur);
            }
            let e = by_person.entry(owner).or_insert_with(|| (grp.clone().unwrap_or_default(), Tot::default(), Vec::new()));
            add(&mut e.1, in_cur, merged_cur);
            if merged_cur && e.2.len() < 3 {
                e.2.push(r.try_get::<String, _>("title")?);
            }
            let st: String = r.try_get("task_state")?;
            match st.as_str() {
                "running" => flow[0] += 1,
                "needs_you" => flow[1] += 1,
                "ready_for_review" | "pr_open" => flow[2] += 1,
                "merged" => flow[3] += 1,
                _ => {}
            }
        }
        if in_cur {
            let i = ((created - start).num_seconds() / width.num_seconds().max(1)).clamp(0, buckets as i64 - 1) as usize;
            series_o[i] += 1;
        }
        if let Some(d) = merged.filter(|d| *d > start) {
            let i = ((d - start).num_seconds() / width.num_seconds().max(1)).clamp(0, buckets as i64 - 1) as usize;
            series_m[i] += 1;
        }
    }
    // Time per agent, from their runs.
    let agents = sqlx::query(
        "select r.agent_key, coalesce(sum(extract(epoch from (r.completed_at - r.started_at)) * 1000), 0)::int8 as ms, count(*) as n
           from runs r where r.workspace_id = $1 and r.created_at > $2 and r.agent_key is not null and r.completed_at is not null and r.started_at is not null
          group by r.agent_key",
    )
    .bind(ws)
    .bind(start)
    .fetch_all(&state.db)
    .await?
    .iter()
    .map(|a| Ok((a.try_get::<String, _>("agent_key")?, json!({ "ms": a.try_get::<i64, _>("ms")?, "runs": a.try_get::<i64, _>("n")? }))))
    .collect::<AppResult<serde_json::Map<String, Value>>>()?;
    // The middle value: half of the merged tasks took less, half more.
    let median = |xs: &[f64]| {
        if xs.is_empty() {
            return 0.0;
        }
        let mut v = xs.to_vec();
        v.sort_by(|a, b| a.total_cmp(b));
        let n = v.len();
        (if n % 2 == 1 { v[n / 2] } else { (v[n / 2 - 1] + v[n / 2]) / 2.0 }).round()
    };
    let tot = |t: &Tot| {
        json!({ "o": t.o, "m": t.m, "h": (t.h * 10.0).round() / 10.0, "pass": [t.first, t.fixed, t.failed],
                "toMerge": median(&t.to_merge), "wait": median(&t.wait),
                // An estimate, so in whole tens (whole hours under 10); none without history.
                "saved": if has_history { json!(if t.saved >= 10.0 { (t.saved / 10.0).round() * 10.0 } else { t.saved.round() }) } else { Value::Null } })
    };
    let people_names = people(&state, ws).await?;
    let mut people: Vec<Value> = if m.is_admin() || m.can(Perm::BillingUsage) {
        by_person
            .iter()
            .map(|(id, (g, t, shipped))| {
                json!({ "id": id, "who": people_names.get(&id.to_string()).and_then(|p| p.get("name")).cloned().unwrap_or(json!("")), "group": g,
                        "merged": t.m, "hours": (t.h * 10.0).round() / 10.0, "saved": if has_history { json!(t.saved.round()) } else { Value::Null }, "reviews": 0, "shipped": shipped })
            })
            .collect()
    } else {
        Vec::new()
    };
    people.sort_by_key(|p| std::cmp::Reverse(p["merged"].as_i64().unwrap_or(0)));
    // [repository, merged, hours, opened, pass rate %, minutes to merged]
    let mut repos: Vec<Value> = by_repo
        .iter()
        .map(|(r, t)| {
            let judged = t.first + t.fixed + t.failed;
            let pass = if judged > 0 { (t.first * 100 / judged) as i64 } else { 0 };
            json!([r, t.m, (t.h * 10.0).round() / 10.0, t.o, pass, median(&t.to_merge)])
        })
        .collect();
    repos.sort_by_key(|r| std::cmp::Reverse(r[1].as_i64().unwrap_or(0)));
    let series: Vec<Value> = (0..buckets as usize)
        .map(|i| json!({ "d": start + width * i as i32, "o": series_o[i], "m": series_m[i] }))
        .collect();
    Ok(Json(json!({
        "range": days,
        "totals": tot(&cur),
        "prev": tot(&prev),
        "flow": flow,
        "series": series,
        "groups": by_group.iter().map(|(g, t)| (g.clone(), tot(t))).collect::<serde_json::Map<_, _>>(),
        "repos": repos,
        "agents": agents,
        "people": people,
        "names": people_names,
        "tasks": rows.len(),
        "at": now,
    })))
}

// ── Live channel ───────────────────────────────────────────────────────

/// GET /workspaces/{id}/events — the workspace's live channel (SSE).
pub async fn events(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Sse<impl Stream<Item = Result<Event, Infallible>>>> {
    let (auth, m) = in_ws(&state, &headers, ws).await?;
    m.require(Perm::TaskRead)?;
    // What this person may see, read once: the API's own rules for tasks.
    let viewer = crate::live::Viewer { user: auth.user_id, all: m.can(Perm::TaskAll), repos: perm::group_repos(&state.db, ws, auth.user_id).await? };
    let rx = crate::live::subscribe(ws);
    let hello = futures::stream::once(async { Ok(Event::default().data("{\"type\":\"hello\"}")) });
    let live = tokio_stream::wrappers::BroadcastStream::new(rx).filter_map(move |item| {
        let out = match item {
            Ok(frame) if viewer.sees(&frame.scope) => Some(Ok(Event::default().data(&*frame.text))),
            Ok(_) => None,
            // Fell behind: the client reloads what it shows.
            Err(_) => Some(Ok(Event::default().data("{\"type\":\"resync\"}"))),
        };
        std::future::ready(out)
    });
    Ok(Sse::new(hello.chain(live)).keep_alive(KeepAlive::new().interval(Duration::from_secs(20)).text("ping")))
}

// ── Pull request state ─────────────────────────────────────────────────

/// What GitHub says of a pull request, onto the task.
pub(crate) async fn apply_pr(state: &AppState, task: Uuid, pr_state: &str, merged_at: Option<DateTime<Utc>>, checks: Option<Value>) -> AppResult<()> {
    let row = sqlx::query(
        "update conversations set pr_state = $2, merged_at = coalesce($3, merged_at),
                closed_at = case when $2 = 'closed' then coalesce(closed_at, now()) else closed_at end,
                pr_checks = coalesce($4, pr_checks), pr_checked_at = now()
          where id = $1 returning workspace_id, task_state",
    )
    .bind(task)
    .bind(pr_state)
    .bind(merged_at)
    .bind(checks.clone())
    .fetch_optional(&state.db)
    .await?;
    let Some(row) = row else { return Ok(()) };
    let current: String = row.try_get("task_state")?;
    let next = match pr_state {
        "merged" => "merged",
        "closed" => "closed",
        _ => "pr_open",
    };
    // A running or waiting task keeps its state; the PR shows when it ends.
    if !matches!(current.as_str(), "running" | "needs_you") && current != next {
        team::set_state(&state.db, task, next, None).await.map_err(super::team::internal)?;
    } else if let Some(ws) = row.try_get::<Option<Uuid>, _>("workspace_id")? {
        crate::live::publish_task(&state.db, ws, task, "task.updated", json!({ "id": task, "prState": pr_state, "prChecks": checks })).await;
    }
    Ok(())
}

/// Summarises check runs: passed, failed, pending.
pub fn summarise_checks(v: &Value) -> Value {
    let (mut ok, mut bad, mut wait) = (0, 0, 0);
    for c in v.get("check_runs").and_then(Value::as_array).into_iter().flatten() {
        match (c.get("status").and_then(Value::as_str), c.get("conclusion").and_then(Value::as_str)) {
            (Some("completed"), Some("success" | "neutral" | "skipped")) => ok += 1,
            (Some("completed"), _) => bad += 1,
            _ => wait += 1,
        }
    }
    json!({ "passed": ok, "failed": bad, "pending": wait })
}

/// Reads one task's pull request from GitHub.
pub(crate) async fn poll_one(state: &AppState, task: Uuid, owner: Uuid, repo: &str, number: i32) -> anyhow::Result<()> {
    let Some(token) = super::github_app::token_for_user(state, owner).await.map_err(|e| anyhow::anyhow!("{e}"))? else {
        return Ok(());
    };
    let http = crate::agent::net_guard::client();
    let get = |url: String| {
        let token = token.clone();
        async move {
            let r = http
                .get(url)
                .bearer_auth(token)
                .header("Accept", "application/vnd.github+json")
                .header("X-GitHub-Api-Version", "2022-11-28")
                .header("User-Agent", "operon-agent")
                .send()
                .await?
                .error_for_status()?;
            anyhow::Ok(r.json::<Value>().await?)
        }
    };
    let pr = get(format!("https://api.github.com/repos/{repo}/pulls/{number}")).await?;
    let merged = pr.get("merged").and_then(Value::as_bool).unwrap_or(false);
    let st = if merged {
        "merged"
    } else if pr.get("state").and_then(Value::as_str) == Some("closed") {
        "closed"
    } else if pr.get("draft").and_then(Value::as_bool) == Some(true) {
        "draft"
    } else {
        "open"
    };
    let merged_at = pr.get("merged_at").and_then(Value::as_str).and_then(|s| s.parse::<DateTime<Utc>>().ok());
    // The change's size, for the hours-saved estimate.
    if let (Some(a), Some(d)) = (pr.get("additions").and_then(Value::as_i64), pr.get("deletions").and_then(Value::as_i64)) {
        let _ = sqlx::query("update conversations set pr_size = $2 where id = $1").bind(task).bind((a + d).min(i32::MAX as i64) as i32).execute(&state.db).await;
    }
    // Who GitHub was asked to review it: people, then teams.
    let mut reviewers: Vec<String> = pr.get("requested_reviewers").and_then(Value::as_array).into_iter().flatten().filter_map(|u| u.get("login").and_then(Value::as_str).map(str::to_owned)).collect();
    reviewers.extend(pr.get("requested_teams").and_then(Value::as_array).into_iter().flatten().filter_map(|t| t.get("slug").and_then(Value::as_str).map(|s| format!("team {s}"))));
    let _ = sqlx::query("update conversations set pr_reviewers = $2 where id = $1").bind(task).bind(&reviewers).execute(&state.db).await;
    let checks = match pr.pointer("/head/sha").and_then(Value::as_str) {
        Some(sha) => get(format!("https://api.github.com/repos/{repo}/commits/{sha}/check-runs")).await.ok().map(|v| summarise_checks(&v)),
        None => None,
    };
    apply_pr(state, task, st, merged_at, checks).await.map_err(|e| anyhow::anyhow!("{e}"))?;
    Ok(())
}

/// Background work: pull requests every two minutes, snoozed inbox items
/// coming back when their time comes.
pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(120));
        loop {
            tick.tick().await;
            if let Err(e) = jobs_once(&state).await {
                tracing::warn!(error = %e, "background job failed");
            }
        }
    });
}

pub(crate) async fn jobs_once(state: &AppState) -> anyhow::Result<()> {
    let due = sqlx::query(
        "update inbox_items set state = 'open', snoozed_until = null, updated_at = now()
          where state = 'snoozed' and snoozed_until <= now() returning id, workspace_id, user_id",
    )
    .fetch_all(&state.db)
    .await?;
    for r in due {
        let who: Uuid = r.try_get("user_id")?;
        crate::live::publish_to(r.try_get("workspace_id")?, who, "inbox.created", json!({ "id": r.try_get::<Uuid, _>("id")?, "userId": who }));
    }
    let open = sqlx::query(
        "select id, user_id, repo, pr_number from conversations
          where pr_state in ('open', 'draft') and repo is not null and pr_number is not null
            and (pr_checked_at is null or pr_checked_at < now() - interval '100 seconds')
          order by pr_checked_at nulls first limit 50",
    )
    .fetch_all(&state.db)
    .await?;
    // Once a day per workspace: its people's merged pull requests, for the
    // hours-saved estimate.
    if let Err(e) = learn_history(state).await {
        tracing::debug!(error = %e, "reading pull request history failed");
    }
    for r in open {
        let id: Uuid = r.try_get("id")?;
        if let Err(e) = poll_one(state, id, r.try_get("user_id")?, &r.try_get::<String, _>("repo")?, r.try_get("pr_number")?).await {
            tracing::debug!(task = %id, error = %e, "reading the pull request failed");
            let _ = sqlx::query("update conversations set pr_checked_at = now() where id = $1").bind(id).execute(&state.db).await;
        }
    }
    Ok(())
}

/// Reads the latest merged pull requests people made by hand in one
/// workspace's repositories (one workspace a run, each once a day) into
/// `pr_history`: size and hours from opened to merged. Pull requests the
/// agents opened, and bots', are left out.
async fn learn_history(state: &AppState) -> anyhow::Result<()> {
    let Some(w) = sqlx::query(
        "update workspaces set pr_history_at = now()
          where id = (select w.id from workspaces w
                       where (w.pr_history_at is null or w.pr_history_at < now() - interval '1 day')
                         and exists (select 1 from conversations c where c.workspace_id = w.id and c.repo is not null)
                       order by w.pr_history_at nulls first limit 1 for update skip locked)
          returning id, created_by",
    )
    .fetch_optional(&state.db)
    .await?
    else {
        return Ok(());
    };
    let ws: Uuid = w.try_get("id")?;
    let owner: Option<Uuid> = w.try_get("created_by")?;
    let Some(owner) = owner else { return Ok(()) };
    let Some(token) = super::github_app::token_for_user(state, owner).await.map_err(|e| anyhow::anyhow!("{e}"))? else {
        return Ok(());
    };
    let repos: Vec<String> = sqlx::query_scalar("select distinct repo from conversations where workspace_id = $1 and repo is not null limit 20")
        .bind(ws)
        .fetch_all(&state.db)
        .await?;
    let http = crate::agent::net_guard::client();
    let get = |url: String| {
        let token = token.clone();
        let http = http.clone();
        async move {
            let r = http
                .get(url)
                .bearer_auth(token)
                .header("Accept", "application/vnd.github+json")
                .header("X-GitHub-Api-Version", "2022-11-28")
                .header("User-Agent", "operon-agent")
                .send()
                .await?
                .error_for_status()?;
            anyhow::Ok(r.json::<Value>().await?)
        }
    };
    for repo in repos {
        let Ok(list) = get(format!("https://api.github.com/repos/{repo}/pulls?state=closed&sort=updated&direction=desc&per_page=50")).await else {
            continue;
        };
        let agents: Vec<i32> = sqlx::query_scalar("select pr_number from conversations where workspace_id = $1 and repo = $2 and pr_number is not null")
            .bind(ws)
            .bind(&repo)
            .fetch_all(&state.db)
            .await?;
        let known: Vec<i32> = sqlx::query_scalar("select number from pr_history where workspace_id = $1 and repo = $2").bind(ws).bind(&repo).fetch_all(&state.db).await?;
        let mut read = 0;
        for p in list.as_array().into_iter().flatten() {
            let (Some(n), Some(merged), Some(opened)) = (
                p.get("number").and_then(Value::as_i64).map(|n| n as i32),
                p.get("merged_at").and_then(Value::as_str).and_then(|s| s.parse::<DateTime<Utc>>().ok()),
                p.get("created_at").and_then(Value::as_str).and_then(|s| s.parse::<DateTime<Utc>>().ok()),
            ) else {
                continue;
            };
            // Only people's own pull requests teach how long work takes by hand.
            if agents.contains(&n) || known.contains(&n) || p.pointer("/user/type").and_then(Value::as_str) != Some("User") {
                continue;
            }
            if read >= 20 {
                break;
            }
            read += 1;
            let Ok(full) = get(format!("https://api.github.com/repos/{repo}/pulls/{n}")).await else { continue };
            let size = full.get("additions").and_then(Value::as_i64).unwrap_or(0) + full.get("deletions").and_then(Value::as_i64).unwrap_or(0);
            let hours = ((merged - opened).num_seconds().max(0) as f64 / 3600.0).min(40.0);
            sqlx::query("insert into pr_history (workspace_id, repo, number, size, hours, merged_at) values ($1, $2, $3, $4, $5, $6) on conflict do nothing")
                .bind(ws)
                .bind(&repo)
                .bind(n)
                .bind(size.min(i32::MAX as i64) as i32)
                .bind(hours)
                .bind(merged)
                .execute(&state.db)
                .await?;
        }
    }
    Ok(())
}

/// The size bucket a change falls in: under 50 lines, 200, 800, or more.
pub(crate) fn size_bucket(lines: i32) -> usize {
    match lines {
        i32::MIN..50 => 0,
        50..200 => 1,
        200..800 => 2,
        _ => 3,
    }
}

/// Minutes of a person's time each message to the agents is counted as, and
/// each review: what "time spent steering and reviewing" means in the
/// hours-saved estimate.
pub(crate) const STEER_MIN: f64 = 5.0;
pub(crate) const REVIEW_MIN: f64 = 15.0;

/// Checks `X-Hub-Signature-256` (`sha256=` + hex HMAC-SHA256 of the body)
/// in constant time.
pub fn signature_ok(secret: &str, body: &[u8], header: Option<&str>) -> bool {
    use hmac::{KeyInit, Mac};
    let Some(hex) = header.and_then(|h| h.strip_prefix("sha256=")) else { return false };
    if hex.len() != 64 {
        return false;
    }
    let Some(tag) = (0..32).map(|i| u8::from_str_radix(hex.get(i * 2..i * 2 + 2)?, 16).ok()).collect::<Option<Vec<u8>>>() else {
        return false;
    };
    let Ok(mut mac) = hmac::Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()) else { return false };
    mac.update(body);
    mac.verify_slice(&tag).is_ok()
}

/// Keep agents on open pull requests (settings → GitHub): when a check
/// suite fails or a reviewer asks for changes, the task's agents get a
/// follow-up turn on the same branch, once per commit and kind, unless
/// they're already working on it.
async fn keep_agents_on(state: &AppState, task: Uuid, event: &str, v: &Value) -> AppResult<()> {
    let (key, prompt) = match event {
        "check_suite" if v.pointer("/check_suite/conclusion").and_then(Value::as_str) == Some("failure") => {
            let sha = v.pointer("/check_suite/head_sha").and_then(Value::as_str).unwrap_or("");
            let app = v.pointer("/check_suite/app/name").and_then(Value::as_str).unwrap_or("CI");
            (format!("ci:{sha}"), format!("{app} failed on this task's pull request (commit {}). Read the failing checks, fix the cause and push the fix to the same branch.", &sha[..sha.len().min(7)]))
        }
        "pull_request_review" if v.get("action").and_then(Value::as_str) == Some("submitted") && v.pointer("/review/state").and_then(Value::as_str) == Some("changes_requested") => {
            let id = v.pointer("/review/id").and_then(Value::as_i64).unwrap_or(0);
            let who = v.pointer("/review/user/login").and_then(Value::as_str).unwrap_or("A reviewer");
            let body: String = v.pointer("/review/body").and_then(Value::as_str).unwrap_or("").chars().take(4000).collect();
            (format!("review:{id}"), format!("{who} asked for changes on this task's pull request on GitHub:\n\n{body}\n\nMake the changes and push them to the same branch."))
        }
        _ => return Ok(()),
    };
    let Some(r) = sqlx::query(
        "select c.user_id, c.pr_state, c.pr_followup_key, w.keep_agents_on_prs,
                exists(select 1 from runs x where x.conversation_id = c.id and x.status in ('queued', 'running', 'paused')) as busy
           from conversations c join workspaces w on w.id = c.workspace_id where c.id = $1",
    )
    .bind(task)
    .fetch_optional(&state.db)
    .await?
    else {
        return Ok(());
    };
    let on: bool = r.try_get("keep_agents_on_prs")?;
    let busy: bool = r.try_get("busy")?;
    let open = matches!(r.try_get::<Option<String>, _>("pr_state")?.as_deref(), Some("open" | "draft"));
    if !on || busy || !open || r.try_get::<Option<String>, _>("pr_followup_key")?.as_deref() == Some(key.as_str()) {
        return Ok(());
    }
    let claimed = sqlx::query("update conversations set pr_followup_key = $2 where id = $1 and pr_followup_key is distinct from $2").bind(task).bind(&key).execute(&state.db).await?;
    if claimed.rows_affected() == 0 {
        return Ok(());
    }
    let owner: Uuid = r.try_get("user_id")?;
    let payload: crate::agent::types::RunRequest =
        serde_json::from_value(json!({ "prompt": prompt, "channel": "coding", "conversation_id": task })).map_err(|e| AppError::Internal(e.to_string()))?;
    let auth = super::perm::Authed { user_id: owner, session_id: None };
    super::agent::start_run(state, &auth, payload, None, None).await?;
    Ok(())
}

/// A merged task's own branch goes, when its workspace says so (settings →
/// GitHub): only the task's work branch, only in its own repository.
async fn delete_merged_branch(state: &AppState, task: Uuid, pr: &Value) -> AppResult<()> {
    let Some(r) = sqlx::query(
        "select c.user_id, c.repo, c.work_branch, w.delete_merged_branches from conversations c join workspaces w on w.id = c.workspace_id where c.id = $1",
    )
    .bind(task)
    .fetch_optional(&state.db)
    .await?
    else {
        return Ok(());
    };
    let (user, repo, work, on): (Uuid, Option<String>, Option<String>, bool) = (r.try_get("user_id")?, r.try_get("repo")?, r.try_get("work_branch")?, r.try_get("delete_merged_branches")?);
    let (Some(repo), Some(work)) = (repo, work) else { return Ok(()) };
    let head = pr.pointer("/head/ref").and_then(Value::as_str).unwrap_or("");
    let head_repo = pr.pointer("/head/repo/full_name").and_then(Value::as_str).unwrap_or("");
    if !on || head != work || !head_repo.eq_ignore_ascii_case(&repo) {
        return Ok(());
    }
    let Some(token) = super::github_app::token_for_repo(state, user, &repo).await? else { return Ok(()) };
    let (owner, name) = repo.split_once('/').ok_or_else(|| AppError::Internal("bad repo name".into()))?;
    crate::agent::github::delete_branch(crate::agent::net_guard::client(), &token, owner, name, &work).await.map_err(|e| AppError::ServiceUnavailable(e.to_string()))?;
    super::audit::write_logged(&state.db, super::audit::Audit::system("github.branch_deleted").target("task", task, Some(&work)).after(json!({ "repo": repo, "branch": work }))).await;
    Ok(())
}

/// POST /integrations/github/webhook — pull requests merged or closed, and
/// checks finishing, as soon as GitHub says so. Needs the App's webhook
/// secret in `GITHUB_APP_WEBHOOK_SECRET`; without it the poll keeps tasks
/// current.
pub async fn github_webhook(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> AppResult<Json<Value>> {
    let secret = std::env::var("GITHUB_APP_WEBHOOK_SECRET").ok().filter(|s| !s.is_empty()).ok_or_else(|| AppError::NotFound("webhooks are not set up".into()))?;
    if !signature_ok(&secret, &body, headers.get("x-hub-signature-256").and_then(|v| v.to_str().ok())) {
        return Err(AppError::Unauthorized);
    }
    let event = headers.get("x-github-event").and_then(|v| v.to_str().ok()).unwrap_or("");
    let v: Value = serde_json::from_slice(&body).map_err(|_| AppError::BadRequest("not JSON".into()))?;
    // The app uninstalled or suspended: affected tasks show the GitHub card.
    let action = v.get("action").and_then(Value::as_str).unwrap_or("");
    if event == "installation" && matches!(action, "deleted" | "suspend") {
        let n = super::run_states::github_cut(&state, &v).await?;
        return Ok(Json(json!({ "ok": true, "tasks": n })));
    }
    // Automations and outbound webhooks hear about every event.
    super::automations::on_github_event(&state, event, &v).await;
    let repo = v.pointer("/repository/full_name").and_then(Value::as_str).unwrap_or("");
    let numbers: Vec<i64> = match event {
        "pull_request" | "pull_request_review" => v.pointer("/pull_request/number").and_then(Value::as_i64).into_iter().collect(),
        "check_suite" => v.pointer("/check_suite/pull_requests").and_then(Value::as_array).into_iter().flatten().filter_map(|p| p.get("number").and_then(Value::as_i64)).collect(),
        _ => vec![],
    };
    let mut touched = 0;
    for n in numbers {
        let task: Option<Uuid> = sqlx::query_scalar("select id from conversations where lower(repo) = lower($1) and pr_number = $2 order by updated_at desc limit 1")
            .bind(repo)
            .bind(n as i32)
            .fetch_optional(&state.db)
            .await?;
        let Some(task) = task else { continue };
        touched += 1;
        if event == "pull_request" {
            let pr = &v["pull_request"];
            let st = if pr.get("merged").and_then(Value::as_bool) == Some(true) {
                "merged"
            } else if pr.get("state").and_then(Value::as_str) == Some("closed") {
                "closed"
            } else if pr.get("draft").and_then(Value::as_bool) == Some(true) {
                "draft"
            } else {
                "open"
            };
            let merged_at = pr.get("merged_at").and_then(Value::as_str).and_then(|s| s.parse::<DateTime<Utc>>().ok());
            apply_pr(&state, task, st, merged_at, None).await?;
            if st == "merged" {
                let (st2, pr2) = (state.clone(), pr.clone());
                tokio::spawn(async move {
                    if let Err(err) = delete_merged_branch(&st2, task, &pr2).await {
                        tracing::warn!(%task, "deleting the merged branch failed: {err}");
                    }
                });
            }
        } else {
            // A suite finished: read the PR again for its checks.
            let _ = sqlx::query("update conversations set pr_checked_at = null where id = $1").bind(task).execute(&state.db).await;
        }
        // CI failed or a reviewer asked for changes: the agents go back to it.
        if let Err(err) = keep_agents_on(&state, task, event, &v).await {
            tracing::warn!(%task, "sending the agents back to the pull request failed: {err}");
        }
    }
    if event == "check_suite" && touched > 0 {
        let st = state.clone();
        tokio::spawn(async move {
            let _ = jobs_once(&st).await;
        });
    }
    Ok(Json(json!({ "ok": true, "tasks": touched })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signatures_match_githubs_example() {
        // The example on GitHub's "Validating webhook deliveries" page.
        let secret = "It's a Secret to Everybody";
        let good = "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";
        assert!(signature_ok(secret, b"Hello, World!", Some(good)));
        assert!(!signature_ok(secret, b"Hello, World?", Some(good)));
        assert!(!signature_ok(secret, b"Hello, World!", Some("sha256=00")));
        assert!(!signature_ok(secret, b"Hello, World!", None));
    }

    #[test]
    fn states_go_in_their_columns() {
        assert_eq!(column("running"), Some("run"));
        assert_eq!(column("needs_you"), Some("need"));
        assert_eq!(column("pr_open"), Some("rev"));
        assert_eq!(column("merged"), Some("done"));
        assert_eq!(column("idle"), None);
    }

    #[test]
    fn the_review_line_counts_tests_and_the_verdict() {
        assert_eq!(ok_line(&json!({ "passed": 212, "failed": 0 }), &json!({ "verdict": "approve" })), "212 tests · Reviewer approved");
        assert_eq!(ok_line(&json!({ "passed": 10, "failed": 2 }), &json!({ "verdict": "changes", "attention": [1, 2] })), "12 tests, 2 failing · 2 Reviewer notes");
        assert_eq!(ok_line(&Value::Null, &Value::Null), "");
    }

    #[test]
    fn check_runs_are_counted() {
        let v = json!({ "check_runs": [
            { "status": "completed", "conclusion": "success" },
            { "status": "completed", "conclusion": "failure" },
            { "status": "in_progress", "conclusion": null },
            { "status": "completed", "conclusion": "skipped" }
        ] });
        assert_eq!(summarise_checks(&v), json!({ "passed": 2, "failed": 1, "pending": 1 }));
    }

    #[test]
    fn mentions_find_people_and_agents() {
        let mut team = team::TeamConfig::default();
        for k in ["P", "C", "T", "R"] {
            team.agents.push(team::AgentSlot::built_in(k).unwrap());
        }
        let meera = Uuid::now_v7();
        let leila = Uuid::now_v7();
        let people = vec![(meera, "Meera Iyer".to_owned()), (leila, "Leila Haddad".to_owned())];
        let (who, ags) = mentions("@Coder please check. @Leila Haddad can you confirm? cc @meera", &people, &team);
        assert_eq!(ags, vec!["C".to_owned()]);
        assert!(who.contains(&meera) && who.contains(&leila));
        let (who, ags) = mentions("email meera@x.com about @Testers", &people, &team);
        assert!(who.is_empty() && ags.is_empty());
    }
}

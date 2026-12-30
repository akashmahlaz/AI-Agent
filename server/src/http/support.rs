//! Support (support.html → /admin/support): tickets by severity with a
//! promise of who answers and by when, a case file taken from a real task
//! (its id, branch, sandbox, agent timeline and the last 40 lines of
//! output, secrets sealed) snapshotted when the ticket is sent, and the
//! conversation with support in the app and by email both ways.
//!
//! Support staff are the people whose emails are in SUPPORT_STAFF_EMAILS;
//! the first is the assigned engineer and SUPPORT_ONCALL_EMAIL (or the
//! first) is on call. Business hours are Mon–Fri 09:00–18:00 at
//! SUPPORT_UTC_OFFSET_MINUTES (default 330, India). Staff answer from the
//! staff endpoints below; customers' email replies come back through
//! Resend's inbound webhook (email.received), matched by the [T-n] in the
//! subject and the sender, and a reply link in every email opens the thread.

use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::HeaderMap,
    routing::{get, post},
};
use chrono::{DateTime, Datelike, FixedOffset, Timelike, Utc, Weekday};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Member},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/support", get(overview))
        .route("/workspaces/{id}/support/case-file", get(case_file_route))
        .route("/workspaces/{id}/support/tickets", post(open_ticket))
        .route("/workspaces/{id}/support/tickets/{tid}", get(ticket))
        .route("/workspaces/{id}/support/tickets/{tid}/messages", post(reply))
        .route("/workspaces/{id}/support/tickets/{tid}/solve", post(solve))
        .route("/workspaces/{id}/support/tickets/{tid}/reopen", post(reopen))
        .route("/support/staff/tickets", get(staff_list))
        .route("/support/staff/tickets/{tid}", get(staff_ticket))
        .route("/support/staff/tickets/{tid}/messages", post(staff_reply))
        .route("/support/staff/accounts/{uid}/suspend", post(staff_suspend))
        .route("/support/staff/accounts/{uid}/unsuspend", post(staff_unsuspend))
}

// ---------------------------------------------------------------------------
// Who answers, and by when
// ---------------------------------------------------------------------------

fn env_list(k: &str) -> Vec<String> {
    std::env::var(k).ok().map(|v| v.split(',').map(|s| s.trim().to_ascii_lowercase()).filter(|s| s.contains('@')).collect()).unwrap_or_default()
}

pub fn staff_emails() -> Vec<String> {
    env_list("SUPPORT_STAFF_EMAILS")
}

fn oncall_email() -> Option<String> {
    env_list("SUPPORT_ONCALL_EMAIL").into_iter().next().or_else(|| staff_emails().into_iter().next())
}

fn offset() -> FixedOffset {
    let m: i32 = std::env::var("SUPPORT_UTC_OFFSET_MINUTES").ok().and_then(|v| v.parse().ok()).unwrap_or(330);
    FixedOffset::east_opt(m * 60).unwrap_or(FixedOffset::east_opt(0).expect("utc"))
}

const OPEN_H: u32 = 9;
const CLOSE_H: u32 = 18;

fn working_day(d: Weekday) -> bool {
    !matches!(d, Weekday::Sat | Weekday::Sun)
}

/// The first moment at or after `t` inside business hours.
fn next_open(t: DateTime<FixedOffset>) -> DateTime<FixedOffset> {
    let mut t = t;
    loop {
        let start = t.with_hour(OPEN_H).and_then(|x| x.with_minute(0)).and_then(|x| x.with_second(0)).unwrap_or(t);
        if working_day(t.weekday()) && t.hour() < CLOSE_H {
            return if t < start { start } else { t };
        }
        t = (t + chrono::Duration::days(1)).with_hour(OPEN_H).and_then(|x| x.with_minute(0)).and_then(|x| x.with_second(0)).unwrap_or(t);
    }
}

/// Adds business minutes to a time.
fn add_business(t: DateTime<FixedOffset>, mut minutes: i64) -> DateTime<FixedOffset> {
    let mut t = next_open(t);
    loop {
        let close = t.with_hour(CLOSE_H).and_then(|x| x.with_minute(0)).and_then(|x| x.with_second(0)).unwrap_or(t);
        let left = (close - t).num_minutes();
        if minutes <= left {
            return t + chrono::Duration::minutes(minutes);
        }
        minutes -= left;
        t = next_open(close + chrono::Duration::minutes(1));
    }
}

/// When the first reply is due: Sev 1 in an hour any day, Sev 2 in four
/// business hours, Sev 3 in one business day, Sev 4 in two.
pub fn first_reply_due(sev: i32, now: DateTime<Utc>) -> DateTime<Utc> {
    let local = now.with_timezone(&offset());
    let due = match sev {
        1 => local + chrono::Duration::hours(1),
        2 => add_business(local, 4 * 60),
        3 => add_business(local, 9 * 60),
        _ => add_business(local, 18 * 60),
    };
    due.with_timezone(&Utc)
}

pub fn target_label(sev: i32) -> &'static str {
    match sev {
        1 => "≤ 1h · any day",
        2 => "≤ 4h · business hours",
        3 => "≤ 1 day",
        _ => "≤ 2 days",
    }
}

async fn name_of(state: &AppState, email: &str) -> AppResult<String> {
    let n: Option<String> = sqlx::query_scalar("select coalesce(nullif(display_name, ''), email) from users where lower(email) = lower($1)").bind(email).fetch_optional(&state.db).await?;
    Ok(n.unwrap_or_else(|| email.split('@').next().unwrap_or(email).to_owned()))
}

/// Who answers a ticket of this severity: the on-call engineer for Sev 1
/// and 2, the assigned engineer otherwise.
async fn promise(state: &AppState, sev: i32) -> AppResult<Value> {
    let staff = staff_emails();
    let who = if sev <= 2 { oncall_email() } else { staff.first().cloned() };
    let name = match &who {
        Some(e) => Some(name_of(state, e).await?),
        None => None,
    };
    let due = first_reply_due(sev, Utc::now());
    Ok(json!({ "sev": sev, "who": name, "due": due, "target": target_label(sev), "local": due.with_timezone(&offset()).to_rfc3339() }))
}

// ---------------------------------------------------------------------------
// The case file
// ---------------------------------------------------------------------------

/// The parts of a case file for a task, each tickable, secrets sealed.
pub async fn case_file(state: &AppState, ws: Uuid, task: Uuid) -> AppResult<(Vec<Value>, usize)> {
    let c = sqlx::query(
        "select c.id, c.title, c.repo, c.branch, c.work_branch, c.team_state, c.task_state, c.current_step, c.created_at,
                coalesce(nullif(u.display_name, ''), u.email) as starter
           from conversations c join users u on u.id = c.user_id where c.id = $1 and c.workspace_id = $2",
    )
    .bind(task)
    .bind(ws)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("no such task".into()))?;
    let run = sqlx::query("select id, status, started_at, completed_at, model from runs where conversation_id = $1 and parent_run_id is null order by created_at desc limit 1")
        .bind(task)
        .fetch_optional(&state.db)
        .await?;
    let mut items = vec![json!({
        "key": "task", "label": "Task", "value": format!("{} · started by {}", &task.simple().to_string()[..8], c.try_get::<String, _>("starter")?),
        "title": c.try_get::<String, _>("title")?,
    })];
    if let Some(repo) = c.try_get::<Option<String>, _>("repo")? {
        items.push(json!({ "key": "repo", "label": "Repository", "value": format!("{repo} · {} → {}", c.try_get::<Option<String>, _>("branch")?.unwrap_or_else(|| "default branch".into()), c.try_get::<Option<String>, _>("work_branch")?.unwrap_or_default()) }));
    }
    let mut sealed = 0;
    if let Some(r) = &run {
        let run_id: Uuid = r.try_get("id")?;
        let started: Option<DateTime<Utc>> = r.try_get("started_at")?;
        let ended: Option<DateTime<Utc>> = r.try_get("completed_at")?;
        let mins = started.map(|s| (ended.unwrap_or_else(Utc::now) - s).num_minutes()).unwrap_or(0);
        items.push(json!({ "key": "sandbox", "label": "Sandbox", "value": format!("{} · no network · {mins} min · {}", &run_id.simple().to_string()[..8], r.try_get::<String, _>("status")?) }));
        let team: Value = c.try_get("team_state")?;
        let step: Option<String> = c.try_get("current_step")?;
        items.push(json!({ "key": "agents", "label": "Agent timeline", "value": step.unwrap_or_else(|| c.try_get::<String, _>("task_state").unwrap_or_default()), "agents": team }));
        // The last 40 lines of output: tool results, newest last.
        let outs: Vec<Value> = sqlx::query_scalar(
            "select payload from (select e.payload, e.sequence from run_events e join runs r on r.id = e.run_id
               where r.conversation_id = $1 and e.event_type in ('tool-call-output-available', 'tool-call-output-error', 'warning', 'progress')
               order by e.created_at desc, e.sequence desc limit 60) t order by sequence",
        )
        .bind(task)
        .fetch_all(&state.db)
        .await?;
        let mut lines: Vec<String> = Vec::new();
        for p in outs {
            let d = &p["data"];
            let text = d["result"]["output"].as_str().or(d["result"]["stdout"].as_str()).or(d["errorText"].as_str()).or(d["text"].as_str()).map(str::to_owned).unwrap_or_else(|| d["result"].to_string());
            lines.extend(text.lines().map(str::to_owned));
        }
        let start = lines.len().saturating_sub(40);
        let raw = lines[start..].join("\n");
        sealed = crate::agent::redact::count(None, &raw);
        let log = crate::agent::redact::text(None, &raw).into_owned();
        items.push(json!({ "key": "log", "label": "Last 40 lines of output", "value": format!("{} lines", lines.len() - start), "log": log, "sealed": sealed }));
    }
    Ok((items, sealed))
}

/// A repository's case file: tasks this week, its review and network rules, recent tasks.
pub async fn repo_case_file(state: &AppState, ws: Uuid, repo: &str) -> AppResult<Vec<Value>> {
    let week: i64 = sqlx::query_scalar("select count(*) from conversations where workspace_id = $1 and lower(repo) = lower($2) and created_at > now() - interval '7 days'")
        .bind(ws)
        .bind(repo)
        .fetch_one(&state.db)
        .await?;
    let recent: Vec<String> = sqlx::query_scalar("select title from conversations where workspace_id = $1 and lower(repo) = lower($2) order by updated_at desc limit 5")
        .bind(ws)
        .bind(repo)
        .fetch_all(&state.db)
        .await?;
    let pol = super::policy::load(&state.db, ws).await?;
    let review = pol.review.get(&repo.to_ascii_lowercase()).cloned().unwrap_or_else(|| "none".into());
    let net = super::policy::strs(pol.ws.get("network"));
    Ok(vec![
        json!({ "key": "repo", "label": "Repository", "value": format!("{repo} · {week} tasks this week") }),
        json!({ "key": "env", "label": "Environment", "value": if net.is_empty() { "No network while installing".to_owned() } else { format!("Installs from {}", net.join(", ")) } }),
        json!({ "key": "recent", "label": "Recent tasks", "value": recent.join(" · ") }),
        json!({ "key": "policy", "label": "Policy for this repository", "value": format!("Review: {review}") }),
    ])
}

#[derive(Deserialize)]
pub struct CaseQuery {
    #[serde(default)]
    task: Option<Uuid>,
    #[serde(default)]
    repo: Option<String>,
}

async fn admin(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(perm::Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require_admin()?;
    Ok((auth, m))
}

/// GET /workspaces/{id}/support/case-file?task=|repo=
pub async fn case_file_route(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(q): Query<CaseQuery>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    match (q.task, q.repo.as_deref()) {
        (Some(t), _) => {
            let (items, sealed) = case_file(&state, ws, t).await?;
            Ok(Json(json!({ "items": items, "sealed": sealed })))
        }
        (None, Some(r)) => Ok(Json(json!({ "items": repo_case_file(&state, ws, r).await?, "sealed": 0 }))),
        _ => Ok(Json(json!({ "items": [], "sealed": 0 }))),
    }
}

// ---------------------------------------------------------------------------
// Tickets
// ---------------------------------------------------------------------------

fn ticket_json(r: &sqlx::postgres::PgRow) -> AppResult<Value> {
    let n: i32 = r.try_get("number")?;
    Ok(json!({
        "id": r.try_get::<Uuid, _>("id")?, "number": format!("T-{n}"), "sev": r.try_get::<i32, _>("sev")?, "subject": r.try_get::<String, _>("subject")?,
        "status": r.try_get::<String, _>("status")?, "repo": r.try_get::<Option<String>, _>("repo")?, "task": r.try_get::<Option<Uuid>, _>("conversation_id")?,
        "openedBy": r.try_get::<Option<String>, _>("opened_name")?, "openedAt": r.try_get::<DateTime<Utc>, _>("created_at")?,
        "due": r.try_get::<DateTime<Utc>, _>("first_reply_due")?, "firstReplyAt": r.try_get::<Option<DateTime<Utc>>, _>("first_reply_at")?,
        "solvedAt": r.try_get::<Option<DateTime<Utc>>, _>("solved_at")?, "updatedAt": r.try_get::<DateTime<Utc>, _>("updated_at")?,
    }))
}

const TICKET_COLS: &str = "t.id, t.number, t.sev, t.subject, t.status, t.repo, t.conversation_id, t.created_at, t.first_reply_due, t.first_reply_at, t.solved_at, t.updated_at, t.workspace_id, t.reply_token, coalesce(nullif(u.display_name, ''), u.email) as opened_name";

async fn messages(state: &AppState, tid: Uuid) -> AppResult<Vec<Value>> {
    let rows = sqlx::query("select id, author_name, kind, body, attachment, via, created_at from support_messages where ticket_id = $1 order by created_at").bind(tid).fetch_all(&state.db).await?;
    rows.iter()
        .map(|r| {
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?, "author": r.try_get::<String, _>("author_name")?, "kind": r.try_get::<String, _>("kind")?,
                "body": r.try_get::<String, _>("body")?, "attachment": r.try_get::<Option<Value>, _>("attachment")?, "via": r.try_get::<String, _>("via")?,
                "at": r.try_get::<DateTime<Utc>, _>("created_at")?,
            }))
        })
        .collect()
}

/// GET /workspaces/{id}/support: tickets, the promise for each severity,
/// who answers, targets, the on-time record and tasks to point at.
pub async fn overview(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select {TICKET_COLS} from support_tickets t left join users u on u.id = t.opened_by where t.workspace_id = $1 order by t.updated_at desc limit 100"
    )))
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let tickets: Vec<Value> = rows.iter().map(ticket_json).collect::<AppResult<_>>()?;
    let record = sqlx::query(
        "select count(*) filter (where first_reply_at is not null) as answered, count(*) filter (where first_reply_at <= first_reply_due) as on_time
           from support_tickets where workspace_id = $1 and created_at > now() - interval '90 days'",
    )
    .bind(ws)
    .fetch_one(&state.db)
    .await?;
    let tasks = sqlx::query(
        "select c.id, c.title, c.repo, c.task_state, c.state_changed_at from conversations c
          where c.workspace_id = $1 and c.updated_at > now() - interval '7 days' order by (c.task_state = 'running') desc, c.updated_at desc limit 8",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let tasks: Vec<Value> = tasks
        .iter()
        .map(|r| Ok::<_, AppError>(json!({ "id": r.try_get::<Uuid, _>("id")?, "title": r.try_get::<String, _>("title")?, "repo": r.try_get::<Option<String>, _>("repo")?, "state": r.try_get::<String, _>("task_state")?, "since": r.try_get::<Option<DateTime<Utc>>, _>("state_changed_at")? })))
        .collect::<AppResult<_>>()?;
    let staff = staff_emails();
    let engineer = match staff.first() {
        Some(e) => Some(name_of(&state, e).await?),
        None => None,
    };
    let oncall = match oncall_email() {
        Some(e) => Some(name_of(&state, &e).await?),
        None => None,
    };
    let mut promises = Vec::new();
    for s in 1..=4 {
        promises.push(promise(&state, s).await?);
    }
    let repos: Vec<String> = sqlx::query_scalar("select repo from workspace_repos where workspace_id = $1 order by repo").bind(ws).fetch_all(&state.db).await?;
    Ok(Json(json!({
        "tickets": tickets,
        "promises": promises,
        "engineer": engineer, "oncall": oncall, "staffed": !staff.is_empty(),
        "hours": { "open": OPEN_H, "close": CLOSE_H, "utcOffsetMinutes": offset().local_minus_utc() / 60 },
        "record": { "answered": record.try_get::<i64, _>("answered")?, "onTime": record.try_get::<i64, _>("on_time")? },
        "tasks": tasks,
        "repos": repos,
    })))
}

async fn ticket_row(state: &AppState, ws: Option<Uuid>, tid: Uuid) -> AppResult<sqlx::postgres::PgRow> {
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "select {TICKET_COLS} from support_tickets t left join users u on u.id = t.opened_by where t.id = $1 and ($2::uuid is null or t.workspace_id = $2)"
    )))
    .bind(tid)
    .bind(ws)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("no such ticket".into()))
}

/// GET /workspaces/{id}/support/tickets/{tid}
pub async fn ticket(State(state): State<AppState>, headers: HeaderMap, Path((ws, tid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let r = ticket_row(&state, Some(ws), tid).await?;
    let mut v = ticket_json(&r)?;
    v["messages"] = json!(messages(&state, tid).await?);
    Ok(Json(v))
}

#[derive(Deserialize)]
pub struct TicketBody {
    sev: i32,
    subject: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    task: Option<Uuid>,
    #[serde(default)]
    repo: Option<String>,
    /// The case file's items the person kept ticked.
    #[serde(default)]
    items: Vec<String>,
}

async fn add_message(state: &AppState, tid: Uuid, author: Option<Uuid>, name: &str, kind: &str, body: &str, attachment: Option<Value>, via: &str) -> AppResult<()> {
    sqlx::query("insert into support_messages (id, ticket_id, author_id, author_name, kind, body, attachment, via) values ($1, $2, $3, $4, $5, $6, $7, $8)")
        .bind(Uuid::now_v7())
        .bind(tid)
        .bind(author)
        .bind(name)
        .bind(kind)
        .bind(crate::agent::redact::text(None, body).as_ref())
        .bind(attachment)
        .bind(via)
        .execute(&state.db)
        .await?;
    sqlx::query("update support_tickets set updated_at = now() where id = $1").bind(tid).execute(&state.db).await?;
    Ok(())
}

fn subject_line(number: i32, subject: &str) -> String {
    format!("[T-{number}] {subject}")
}

/// Emails about a ticket: to staff, or to the customer side.
async fn email_people(state: &AppState, ws: Uuid, to: &[String], number: i32, subject: &str, lines: &[String], link: &str) {
    for e in to {
        let mail = crate::email::simple("support", e, subject_line(number, subject), lines, ("Open the ticket", link), Some(ws));
        if let Err(err) = state.mailer.send(&state.db, mail).await {
            tracing::warn!("could not queue a support email: {err}");
        }
    }
}

/// The people on the customer side of a ticket: who opened it, and the
/// lead of the task's group.
async fn customer_side(state: &AppState, tid: Uuid) -> AppResult<Vec<String>> {
    let v: Vec<String> = sqlx::query_scalar(
        "select distinct u.email from support_tickets t
           join users u on u.id = t.opened_by or u.id = (select g.lead_id from conversations c join groups g on g.id = c.group_id where c.id = t.conversation_id)
          where t.id = $1",
    )
    .bind(tid)
    .fetch_all(&state.db)
    .await?;
    Ok(v)
}

/// POST /workspaces/{id}/support/tickets: sends a ticket with its case
/// file; copies go to the sender and the group lead.
pub async fn open_ticket(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<TicketBody>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    if !(1..=4).contains(&b.sev) {
        return Err(AppError::BadRequest("Pick a severity.".into()));
    }
    let subject = b.subject.trim();
    if subject.is_empty() {
        return Err(AppError::BadRequest("Say what's wrong in a few words.".into()));
    }
    let subject: String = subject.chars().take(200).collect();
    let (items, repo) = match (b.task, b.repo.as_deref()) {
        (Some(t), _) => {
            let (all, _) = case_file(&state, ws, t).await?;
            let repo: Option<String> = sqlx::query_scalar("select repo from conversations where id = $1").bind(t).fetch_one(&state.db).await?;
            (all.into_iter().filter(|i| b.items.is_empty() || b.items.iter().any(|k| Some(k.as_str()) == i["key"].as_str())).collect::<Vec<_>>(), repo)
        }
        (None, Some(r)) => {
            let all = repo_case_file(&state, ws, r).await?;
            (all.into_iter().filter(|i| b.items.is_empty() || b.items.iter().any(|k| Some(k.as_str()) == i["key"].as_str())).collect(), Some(r.to_owned()))
        }
        _ => (vec![], None),
    };
    let id = Uuid::now_v7();
    let token = format!("{}", Uuid::new_v4().simple());
    let due = first_reply_due(b.sev, Utc::now());
    let number: i32 = sqlx::query_scalar(
        "insert into support_tickets (id, workspace_id, opened_by, sev, subject, body, repo, conversation_id, case_file, first_reply_due, reply_token)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning number",
    )
    .bind(id)
    .bind(ws)
    .bind(auth.user_id)
    .bind(b.sev)
    .bind(&subject)
    .bind(b.body.trim())
    .bind(repo.as_deref())
    .bind(b.task)
    .bind(json!(items))
    .bind(due)
    .bind(&token)
    .fetch_one(&state.db)
    .await?;
    let me: String = sqlx::query_scalar("select coalesce(nullif(display_name, ''), email) from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    let body = if b.body.trim().is_empty() { subject.clone() } else { b.body.trim().to_owned() };
    let attachment = (!items.is_empty()).then(|| json!({ "name": "case-file", "ref": b.task.map(|t| t.simple().to_string()[..8].to_owned()).or(repo.clone()), "items": items.len() }));
    add_message(&state, id, Some(auth.user_id), &me, "customer", &body, attachment, "app").await?;
    let p = promise(&state, b.sev).await?;
    let local = due.with_timezone(&offset());
    add_message(&state, id, None, "Support", "system", &format!("Sev {} · first reply target {}", b.sev, local.format("%H:%M")), None, "app").await?;
    audit::write(&state.db, Audit::person(auth.user_id, "support.ticket_opened").workspace(ws).target("ticket", id, Some(&format!("T-{number}"))).after(json!({ "sev": b.sev, "items": items.len() })).req(&headers)).await?;
    let base = state.config.web_origin.clone();
    let link = format!("{base}/admin/support?ticket=T-{number}");
    let copies = customer_side(&state, id).await?;
    email_people(&state, ws, &copies, number, &subject, &[format!("We have your ticket. {} will reply by {}.", p["who"].as_str().unwrap_or("Support"), local.format("%a %H:%M")), "Reply to this email to add to the ticket.".into()], &link).await;
    email_people(&state, ws, &staff_emails(), number, &subject, &[format!("Sev {} from {me}: {body}", b.sev), format!("{} items in the case file.", items.len())], &format!("{base}/support/staff?ticket={id}")).await;
    let r = ticket_row(&state, Some(ws), id).await?;
    let mut v = ticket_json(&r)?;
    v["messages"] = json!(messages(&state, id).await?);
    v["promise"] = p;
    Ok(Json(v))
}

#[derive(Deserialize)]
pub struct ReplyBody {
    body: String,
}

/// POST /workspaces/{id}/support/tickets/{tid}/messages: a reply to
/// support; it goes to the thread and by email.
pub async fn reply(State(state): State<AppState>, headers: HeaderMap, Path((ws, tid)): Path<(Uuid, Uuid)>, Json(b): Json<ReplyBody>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let text = b.body.trim();
    if text.is_empty() {
        return Err(AppError::BadRequest("Write a reply first.".into()));
    }
    let r = ticket_row(&state, Some(ws), tid).await?;
    let me: String = sqlx::query_scalar("select coalesce(nullif(display_name, ''), email) from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    add_message(&state, tid, Some(auth.user_id), &me, "customer", text, None, "app").await?;
    sqlx::query("update support_tickets set status = 'waiting_us' where id = $1 and status <> 'solved'").bind(tid).execute(&state.db).await?;
    let number: i32 = r.try_get("number")?;
    let subject: String = r.try_get("subject")?;
    email_people(&state, ws, &staff_emails(), number, &subject, &[format!("{me} replied: {text}")], &format!("{}/support/staff?ticket={tid}", state.config.web_origin)).await;
    let mut v = ticket_json(&ticket_row(&state, Some(ws), tid).await?)?;
    v["messages"] = json!(messages(&state, tid).await?);
    Ok(Json(v))
}

pub async fn solve(State(state): State<AppState>, headers: HeaderMap, Path((ws, tid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    ticket_row(&state, Some(ws), tid).await?;
    let me: String = sqlx::query_scalar("select coalesce(nullif(display_name, ''), email) from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    sqlx::query("update support_tickets set status = 'solved', solved_at = now() where id = $1").bind(tid).execute(&state.db).await?;
    add_message(&state, tid, None, "Support", "system", &format!("Marked solved by {}", super::policy::first_name(&me)), None, "app").await?;
    audit::write(&state.db, Audit::person(auth.user_id, "support.ticket_solved").workspace(ws).target("ticket", tid, None).req(&headers)).await?;
    let mut v = ticket_json(&ticket_row(&state, Some(ws), tid).await?)?;
    v["messages"] = json!(messages(&state, tid).await?);
    Ok(Json(v))
}

/// POST …/reopen: within 30 days of being solved.
pub async fn reopen(State(state): State<AppState>, headers: HeaderMap, Path((ws, tid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let r = ticket_row(&state, Some(ws), tid).await?;
    let solved: Option<DateTime<Utc>> = r.try_get("solved_at")?;
    if solved.is_some_and(|s| Utc::now() - s > chrono::Duration::days(30)) {
        return Err(AppError::Conflict("This ticket was solved more than 30 days ago. Open a new one.".into()));
    }
    let me: String = sqlx::query_scalar("select coalesce(nullif(display_name, ''), email) from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    sqlx::query("update support_tickets set status = 'waiting_us', solved_at = null where id = $1").bind(tid).execute(&state.db).await?;
    add_message(&state, tid, None, "Support", "system", &format!("Reopened by {}", super::policy::first_name(&me)), None, "app").await?;
    audit::write(&state.db, Audit::person(auth.user_id, "support.ticket_reopened").workspace(ws).target("ticket", tid, None).req(&headers)).await?;
    let mut v = ticket_json(&ticket_row(&state, Some(ws), tid).await?)?;
    v["messages"] = json!(messages(&state, tid).await?);
    Ok(Json(v))
}

// ---------------------------------------------------------------------------
// The staff side
// ---------------------------------------------------------------------------

async fn staff(state: &AppState, headers: &HeaderMap) -> AppResult<(perm::Authed, String, String)> {
    let auth = perm::authed(state, headers).await?;
    let r = sqlx::query("select email, coalesce(nullif(display_name, ''), email) as name, role = 'admin' as admin from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    let email: String = r.try_get("email")?;
    if !r.try_get::<bool, _>("admin")? && !staff_emails().contains(&email.to_ascii_lowercase()) {
        return Err(AppError::NotFound("no such page".into()));
    }
    Ok((auth, email, r.try_get("name")?))
}

/// GET /support/staff/tickets: every ticket not solved, the most urgent first.
pub async fn staff_list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    staff(&state, &headers).await?;
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select {TICKET_COLS}, w.name as ws_name from support_tickets t left join users u on u.id = t.opened_by join workspaces w on w.id = t.workspace_id
          order by (t.status = 'solved'), t.sev, t.first_reply_due limit 200"
    )))
    .fetch_all(&state.db)
    .await?;
    let list: Vec<Value> = rows
        .iter()
        .map(|r| {
            let mut v = ticket_json(r)?;
            v["workspace"] = json!(r.try_get::<String, _>("ws_name")?);
            Ok::<_, AppError>(v)
        })
        .collect::<AppResult<_>>()?;
    Ok(Json(json!({ "tickets": list })))
}

pub async fn staff_ticket(State(state): State<AppState>, headers: HeaderMap, Path(tid): Path<Uuid>) -> AppResult<Json<Value>> {
    staff(&state, &headers).await?;
    let r = ticket_row(&state, None, tid).await?;
    let mut v = ticket_json(&r)?;
    v["messages"] = json!(messages(&state, tid).await?);
    v["caseFile"] = sqlx::query_scalar::<_, Value>("select case_file from support_tickets where id = $1").bind(tid).fetch_one(&state.db).await?;
    Ok(Json(v))
}

#[derive(Deserialize)]
pub struct StaffReplyBody {
    body: String,
    /// Solve it with this reply.
    #[serde(default)]
    solve: bool,
}

/// POST /support/staff/tickets/{tid}/messages: support answers; the
/// customer side hears by email with a link back.
pub async fn staff_reply(State(state): State<AppState>, headers: HeaderMap, Path(tid): Path<Uuid>, Json(b): Json<StaffReplyBody>) -> AppResult<Json<Value>> {
    let (auth, _, name) = staff(&state, &headers).await?;
    let text = b.body.trim();
    if text.is_empty() {
        return Err(AppError::BadRequest("Write a reply first.".into()));
    }
    let r = ticket_row(&state, None, tid).await?;
    let ws: Uuid = r.try_get("workspace_id")?;
    add_message(&state, tid, Some(auth.user_id), &name, "support", text, None, "app").await?;
    sqlx::query("update support_tickets set status = case when $2 then 'solved' else 'waiting_you' end, first_reply_at = coalesce(first_reply_at, now()), solved_at = case when $2 then now() else solved_at end where id = $1")
        .bind(tid)
        .bind(b.solve)
        .execute(&state.db)
        .await?;
    let number: i32 = r.try_get("number")?;
    let subject: String = r.try_get("subject")?;
    let link = format!("{}/admin/support?ticket=T-{number}", state.config.web_origin);
    email_people(&state, ws, &customer_side(&state, tid).await?, number, &subject, &[format!("{name} from support replied:"), text.to_owned(), "Reply to this email or open the ticket to answer.".into()], &link).await;
    audit::write(&state.db, Audit::person(auth.user_id, "support.replied").workspace(ws).target("ticket", tid, Some(&format!("T-{number}")))).await?;
    let mut v = ticket_json(&ticket_row(&state, None, tid).await?)?;
    v["messages"] = json!(messages(&state, tid).await?);
    Ok(Json(v))
}

// ---------------------------------------------------------------------------
// Email replies, through Resend's inbound webhook
// ---------------------------------------------------------------------------

/// The ticket number in a subject like "Re: [T-2042] Stuck installing".
pub fn ticket_number(subject: &str) -> Option<i32> {
    let i = subject.find("[T-")?;
    let rest = &subject[i + 3..];
    let end = rest.find(']')?;
    rest[..end].parse().ok()
}

/// The text of a reply above the quoted email.
pub fn reply_text(text: &str) -> String {
    let mut out = Vec::new();
    for line in text.lines() {
        let t = line.trim_start();
        if t.starts_with('>') || (t.starts_with("On ") && t.ends_with("wrote:")) || t.starts_with("-----Original Message") {
            break;
        }
        out.push(line);
    }
    out.join("\n").trim().to_owned()
}

fn address(from: &str) -> String {
    match (from.rfind('<'), from.rfind('>')) {
        (Some(a), Some(b)) if a < b => from[a + 1..b].trim().to_ascii_lowercase(),
        _ => from.trim().to_ascii_lowercase(),
    }
}

/// An email.received event: fetch the email from Resend, find its ticket
/// and add the reply when the sender belongs on it and the mail passed DKIM
/// or DMARC.
pub async fn inbound(state: &AppState, data: &Value) -> anyhow::Result<()> {
    let Some(email_id) = data["email_id"].as_str() else { return Ok(()) };
    let subject = data["subject"].as_str().unwrap_or_default();
    let Some(number) = ticket_number(subject) else { return Ok(()) };
    let Some(key) = std::env::var("RESEND_API_KEY").ok().filter(|k| !k.is_empty()) else { return Ok(()) };
    let mail: Value = reqwest::Client::new()
        .get(format!("https://api.resend.com/emails/receiving/{email_id}"))
        .bearer_auth(key)
        .timeout(Duration::from_secs(15))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let auth = &mail["authentication"];
    if auth["dkim"].as_str() != Some("pass") && auth["dmarc"].as_str() != Some("pass") {
        tracing::warn!(number, "a support reply failed DKIM and DMARC; ignored");
        return Ok(());
    }
    let from = address(mail["from"].as_str().or(data["from"].as_str()).unwrap_or_default());
    let t = sqlx::query("select id, workspace_id, status from support_tickets where number = $1").bind(number).fetch_optional(&state.db).await?;
    let Some(t) = t else { return Ok(()) };
    let tid: Uuid = t.try_get("id")?;
    let ws: Uuid = t.try_get("workspace_id")?;
    let is_staff = staff_emails().contains(&from);
    // The customer side: the workspace's owners and admins, and whoever opened it.
    let user = sqlx::query(
        "select u.id, coalesce(nullif(u.display_name, ''), u.email) as name from users u
          where lower(u.email) = $1 and (exists (select 1 from workspace_members m where m.user_id = u.id and m.workspace_id = $2 and m.status = 'active' and m.role in ('owner', 'admin'))
                                         or u.id = (select opened_by from support_tickets where id = $3))",
    )
    .bind(&from)
    .bind(ws)
    .bind(tid)
    .fetch_optional(&state.db)
    .await?;
    let text = reply_text(mail["text"].as_str().unwrap_or_default());
    if text.is_empty() {
        return Ok(());
    }
    if is_staff {
        let name = name_of(state, &from).await?;
        add_message(state, tid, None, &name, "support", &text, None, "email").await.map_err(|e| anyhow::anyhow!(e.to_string()))?;
        sqlx::query("update support_tickets set status = 'waiting_you', first_reply_at = coalesce(first_reply_at, now()) where id = $1").bind(tid).execute(&state.db).await?;
    } else if let Some(u) = user {
        add_message(state, tid, Some(u.try_get("id")?), &u.try_get::<String, _>("name")?, "customer", &text, None, "email").await.map_err(|e| anyhow::anyhow!(e.to_string()))?;
        sqlx::query("update support_tickets set status = 'waiting_us', solved_at = case when status = 'solved' then null else solved_at end where id = $1").bind(tid).execute(&state.db).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reply_targets_follow_business_hours() {
        // Friday 16:00 IST (10:30 UTC): Sev 2's four business hours run to Monday 11:00 IST.
        let fri = DateTime::parse_from_rfc3339("2026-12-25T10:30:00Z").unwrap().with_timezone(&Utc);
        let due = first_reply_due(2, fri).with_timezone(&FixedOffset::east_opt(330 * 60).unwrap());
        assert_eq!((due.weekday(), due.hour(), due.minute()), (Weekday::Mon, 11, 0));
        // Sev 1 is an hour, any day.
        assert_eq!(first_reply_due(1, fri) - fri, chrono::Duration::hours(1));
        // Sev 4 is two business days.
        let due4 = first_reply_due(4, fri).with_timezone(&FixedOffset::east_opt(330 * 60).unwrap());
        assert_eq!((due4.weekday(), due4.hour()), (Weekday::Tue, 16));
    }

    #[test]
    fn email_replies_find_their_ticket() {
        assert_eq!(ticket_number("Re: [T-2042] Stuck installing"), Some(2042));
        assert_eq!(ticket_number("Hello"), None);
        assert_eq!(reply_text("Thanks, that fixed it.\n\nOn Mon, Lena wrote:\n> old"), "Thanks, that fixed it.");
        assert_eq!(address("Meera <Meera@Kirana.example>"), "meera@kirana.example");
    }
}

// ---------------------------------------------------------------------------
// Enforcement (acceptable use, section 10)
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct SuspendBody {
    reason: String,
}

/// POST /support/staff/accounts/{uid}/suspend {reason}: stops the account's
/// tasks, signs it out everywhere and revokes its API tokens. It can't sign
/// in or start a task until support lifts it.
pub async fn staff_suspend(State(state): State<AppState>, headers: HeaderMap, Path(uid): Path<Uuid>, Json(b): Json<SuspendBody>) -> AppResult<Json<Value>> {
    let (auth, _, _) = staff(&state, &headers).await?;
    let reason = b.reason.trim();
    if reason.is_empty() || reason.len() > 1000 {
        return Err(AppError::BadRequest("say why, in up to 1000 characters".into()));
    }
    if uid == auth.user_id {
        return Err(AppError::BadRequest("you can't suspend your own account".into()));
    }
    let mut tx = state.db.begin().await?;
    let found = sqlx::query("update users set suspended_at = coalesce(suspended_at, now()), suspended_reason = $2 where id = $1")
        .bind(uid)
        .bind(reason)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if found == 0 {
        return Err(AppError::NotFound("no such account".into()));
    }
    sqlx::query("update auth_sessions set revoked_at = now() where user_id = $1 and revoked_at is null").bind(uid).execute(&mut *tx).await?;
    sqlx::query("update api_tokens set status = 'revoked', revoked_at = now(), revoked_by = $2 where user_id = $1 and status <> 'revoked'")
        .bind(uid)
        .bind(auth.user_id)
        .execute(&mut *tx)
        .await?;
    let runs: Vec<Uuid> = sqlx::query_scalar("select id from runs where user_id = $1 and status in ('queued', 'running', 'paused')").bind(uid).fetch_all(&mut *tx).await?;
    sqlx::query("update runs set status = 'cancelled', last_error = 'the account was suspended', completed_at = now(), updated_at = now() where user_id = $1 and status in ('queued', 'paused')")
        .bind(uid)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    for r in &runs {
        if let Some(h) = state.agents.get(r) {
            h.cancel();
        }
    }
    super::session::forget_user(uid, None);
    audit::write(&state.db, Audit::person(auth.user_id, "account.suspended").target("user", uid, None).after(json!({ "reason": reason, "tasksStopped": runs.len() })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "tasksStopped": runs.len() })))
}

/// POST /support/staff/accounts/{uid}/unsuspend: lifts it; the person signs
/// in again.
pub async fn staff_unsuspend(State(state): State<AppState>, headers: HeaderMap, Path(uid): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, _, _) = staff(&state, &headers).await?;
    let n = sqlx::query("update users set suspended_at = null, suspended_reason = null where id = $1 and suspended_at is not null").bind(uid).execute(&state.db).await?.rows_affected();
    if n == 0 {
        return Err(AppError::NotFound("that account isn't suspended".into()));
    }
    audit::write(&state.db, Audit::person(auth.user_id, "account.unsuspended").target("user", uid, None).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// Refuses a suspended account (sign-in and starting a task check this).
pub async fn refuse_if_suspended(state: &AppState, user: Uuid) -> AppResult<()> {
    let suspended: Option<chrono::DateTime<Utc>> = sqlx::query_scalar("select suspended_at from users where id = $1").bind(user).fetch_optional(&state.db).await?.flatten();
    if suspended.is_some() {
        return Err(AppError::Forbidden("this account is suspended under the acceptable use policy; reply to the notice email to appeal".into()));
    }
    Ok(())
}

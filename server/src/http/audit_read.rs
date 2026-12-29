//! Reading the audit log (audit.html): the filtered, paged event list, one
//! event with the rest of its task, the seven-day histogram, the people who
//! appear, a live stream and a server-built CSV export. Only people whose
//! role may read the audit log get any of it; exporting needs its own
//! permission. A workspace's log is its own rows plus the sign-ins of the
//! people in it (sign-ins belong to a person, not a workspace).

use std::{convert::Infallible, sync::OnceLock, time::Duration};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, header},
    response::{
        IntoResponse, Response,
        sse::{Event, KeepAlive, Sse},
    },
    routing::get,
};
use chrono::{DateTime, Utc};
use futures::{Stream, StreamExt};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row, postgres::PgRow};
use tokio::sync::broadcast;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Member, Perm},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/audit/events", get(events))
        .route("/workspaces/{id}/audit/events/{eid}", get(event))
        .route("/workspaces/{id}/audit/histogram", get(histogram))
        .route("/workspaces/{id}/audit/actors", get(actors))
        .route("/workspaces/{id}/audit/stream", get(stream))
        .route("/workspaces/{id}/audit/export.csv", get(export_csv))
}

/// The legend's seven types, in its order.
pub const TYPES: [&str; 7] = ["signin", "people", "policy", "task", "pr", "keys", "ws"];

async fn reader(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<Member> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require(Perm::AuditRead)?;
    Ok(m)
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

#[derive(Deserialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Filters {
    /// Every word must appear (actor, text, address, id, repository, email).
    pub q: Option<String>,
    /// Comma-separated types.
    pub types: Option<String>,
    /// One person's id, or "agents" for agents, systems and service accounts.
    pub person: Option<String>,
    pub group: Option<Uuid>,
    pub repo: Option<String>,
    /// Last N days (1 to 366), when from/to aren't given. Default 7.
    pub days: Option<i64>,
    pub from: Option<DateTime<Utc>>,
    pub to: Option<DateTime<Utc>>,
    pub thread: Option<Uuid>,
    pub cursor: Option<String>,
    pub limit: Option<i64>,
    /// For the histogram: the time zone hours are counted in.
    pub tz: Option<String>,
    /// For the CSV: comma-separated column ids.
    pub cols: Option<String>,
}

/// Filters checked and ready to bind.
#[derive(Debug, Default)]
pub struct Bound {
    pub from: DateTime<Utc>,
    pub to: DateTime<Utc>,
    pub types: Option<Vec<String>>,
    pub person: Option<Uuid>,
    pub agents: bool,
    pub group: Option<Uuid>,
    pub repo: Option<String>,
    pub thread: Option<Uuid>,
    pub words: Option<Vec<String>>,
    pub after: Option<(DateTime<Utc>, Uuid)>,
}

/// LIKE's own characters, escaped so a search for "50%" means just that.
fn like_escape(w: &str) -> String {
    w.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
}

pub fn bind(f: &Filters, now: DateTime<Utc>) -> AppResult<Bound> {
    let days = f.days.unwrap_or(7);
    if !(1..=366).contains(&days) {
        return Err(AppError::BadRequest("days must be between 1 and 366".into()));
    }
    let to = f.to.unwrap_or(now + chrono::Duration::minutes(1));
    let from = f.from.unwrap_or(to - chrono::Duration::days(days));
    if from >= to {
        return Err(AppError::BadRequest("from must be before to".into()));
    }
    let types = match f.types.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        None => None,
        Some(list) => {
            let v: Vec<String> = list.split(',').map(|t| t.trim().to_owned()).filter(|t| !t.is_empty()).collect();
            if let Some(bad) = v.iter().find(|t| !TYPES.contains(&t.as_str())) {
                return Err(AppError::BadRequest(format!("unknown type {bad}")));
            }
            Some(v)
        }
    };
    let (person, agents) = match f.person.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        None => (None, false),
        Some("agents") => (None, true),
        Some(id) => (Some(id.parse().map_err(|_| AppError::BadRequest("person must be an id or \"agents\"".into()))?), false),
    };
    let words = f.q.as_deref().map(|q| q.split_whitespace().map(|w| like_escape(&w.to_lowercase())).take(8).collect::<Vec<_>>()).filter(|w| !w.is_empty());
    let after = match f.cursor.as_deref().filter(|c| !c.is_empty()) {
        None => None,
        Some(c) => Some(parse_cursor(c)?),
    };
    Ok(Bound {
        from,
        to,
        types,
        person,
        agents,
        group: f.group,
        repo: f.repo.as_deref().map(|r| r.trim().to_lowercase()).filter(|r| !r.is_empty()),
        thread: f.thread,
        words,
        after,
    })
}

pub(crate) fn cursor_of(at: DateTime<Utc>, id: Uuid) -> String {
    format!("{}_{}", at.timestamp_micros(), id.simple())
}

fn parse_cursor(c: &str) -> AppResult<(DateTime<Utc>, Uuid)> {
    let bad = || AppError::BadRequest("bad cursor".into());
    let (t, id) = c.split_once('_').ok_or_else(bad)?;
    let at = DateTime::from_timestamp_micros(t.parse().map_err(|_| bad())?).ok_or_else(bad)?;
    Ok((at, id.parse().map_err(|_| bad())?))
}

/// The workspace's events in a time range: its own rows, and the sign-ins of
/// its people since they joined. $1 workspace, $2 from, $3 to.
const SCOPE: &str = "with scope as (
    select a.* from audit_logs a
     where a.workspace_id = $1 and a.created_at >= $2 and a.created_at < $3 and a.action <> 'workspace.switched'
    union all
    select a.* from workspace_members m
      join audit_logs a on a.user_id = m.user_id and a.workspace_id is null
     where m.workspace_id = $1 and a.category = 'signin'
       and a.created_at >= greatest($2, m.joined_at) and a.created_at < $3
)";

/// The filters on top of SCOPE ($4 types … $12 cursor id); `s` is the event,
/// `u` its person.
const WHERE: &str = "where ($4::text[] is null or s.category = any($4))
    and ($5::uuid is null or s.user_id = $5)
    and (not $6 or s.actor_kind <> 'person')
    and ($7::uuid is null or s.user_id in (select gm.user_id from group_members gm where gm.group_id = $7))
    and ($8::text is null or lower(s.repo) = $8 or lower(s.repo) like '%/' || $8)
    and ($9::uuid is null or s.thread_id = $9)
    and ($10::text[] is null or not exists (
          select 1 from unnest($10::text[]) w
           where lower(concat_ws(' ', s.action, s.actor_label, s.target_label, host(s.ip_address), s.id::text, s.repo,
                                 u.email, u.display_name, s.device, s.request_id)) not like '%' || w || '%'))
    and ($11::timestamptz is null or (s.created_at, s.id) < ($11, $12))";

/// The columns one event needs.
const COLUMNS: &str = "s.id, s.created_at, s.action, s.category, s.actor_kind, s.user_id, s.actor_label, s.subject_type, s.subject_id,
    s.target_label, s.before, s.after, host(s.ip_address) as ip, s.device, s.request_id, s.repo, s.outcome, s.reason, s.thread_id,
    u.email, u.display_name, wm.role as member_role";

fn bind_all<'q>(q: sqlx::query::Query<'q, sqlx::Postgres, sqlx::postgres::PgArguments>, ws: Uuid, b: &'q Bound) -> sqlx::query::Query<'q, sqlx::Postgres, sqlx::postgres::PgArguments> {
    q.bind(ws)
        .bind(b.from)
        .bind(b.to)
        .bind(b.types.as_ref())
        .bind(b.person)
        .bind(b.agents)
        .bind(b.group)
        .bind(b.repo.as_deref())
        .bind(b.thread)
        .bind(b.words.as_ref())
        .bind(b.after.map(|a| a.0))
        .bind(b.after.map(|a| a.1))
}

/// The filtered events, newest first, at most `limit`.
pub async fn query(db: &PgPool, ws: Uuid, b: &Bound, limit: i64) -> AppResult<Vec<PgRow>> {
    let sql = format!(
        "{SCOPE} select {COLUMNS} from scope s left join users u on u.id = s.user_id
           left join workspace_members wm on wm.workspace_id = $1 and wm.user_id = s.user_id
         {WHERE} order by s.created_at desc, s.id desc limit $13"
    );
    Ok(bind_all(sqlx::query(sqlx::AssertSqlSafe(sql)), ws, b).bind(limit).fetch_all(db).await?)
}

// ---------------------------------------------------------------------------
// One event, as the stream, the drawer and the export show it
// ---------------------------------------------------------------------------

/// Values that must never show, whatever a writer put in before/after.
fn redact(v: Value) -> Value {
    match v {
        Value::Object(map) => Value::Object(
            map.into_iter()
                .map(|(k, v)| {
                    let l = k.to_ascii_lowercase();
                    let secret = ["secret", "password", "token", "apikey", "api_key", "privatekey"].iter().any(|s| l.replace('-', "_").contains(s))
                        && !l.ends_with("id")
                        && !l.ends_with("last4")
                        && !l.ends_with("name");
                    (k, if secret && !v.is_null() { Value::String("[redacted]".into()) } else { redact(v) })
                })
                .collect(),
        ),
        Value::Array(a) => Value::Array(a.into_iter().map(redact).collect()),
        other => other,
    }
}

fn s(v: &Option<Value>, k: &str) -> Option<String> {
    v.as_ref().and_then(|v| v.get(k)).and_then(|x| match x {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        _ => None,
    })
}

/// What happened, as the stream's sentence after the actor's name.
pub fn describe(action: &str, target: Option<&str>, before: &Option<Value>, after: &Option<Value>) -> String {
    let t = target.unwrap_or("");
    let q = |x: &str| format!("\u{201c}{x}\u{201d}");
    let method = s(after, "method").map(|m| match m.as_str() {
        "password" => "a password".to_owned(),
        "google" => "Google".to_owned(),
        "github" => "GitHub".to_owned(),
        "oidc" => "single sign-on".to_owned(),
        o => o.to_owned(),
    });
    match action {
        "auth.signed_in" => format!("signed in with {}", method.unwrap_or_else(|| "a password".into())),
        "auth.signed_up" => "made an account".into(),
        "auth.signed_out" => "signed out".into(),
        "auth.sign_in_blocked" => format!("was refused at sign-in{}", s(after, "why").map(|w| format!(": {w}")).unwrap_or_default()),
        "auth.sign_in_failed" => "entered a wrong sign-in code".into(),
        "session.revoked" => "signed out one session".into(),
        "session.revoked_all" => "signed out everywhere".into(),
        "session.expired" => "was signed out when the session ran out".into(),
        "secret.used" => {
            let names = after.as_ref().and_then(|a| a["names"].as_array()).map(|n| n.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", ")).unwrap_or_default();
            let values = s(after, "values").unwrap_or_default();
            match s(after, "for").as_deref() {
                Some("publish") => format!("published with the {values} values of {names}"),
                Some("setup") => format!("ran a setup with {names}"),
                Some("preview") => format!("opened a preview with the {values} values of {names}"),
                _ => format!("got the {values} values of {names} for a task"),
            }
        }
        "project.secret_set" => {
            let set = after.as_ref().and_then(|a| a["set"].as_array()).map(|n| n.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" and ")).unwrap_or_default();
            format!("changed the {set} value of {t}")
        }
        "secret.created" => format!("added the shared secret {t}"),
        "secret.replaced" => format!("replaced the shared secret {t}"),
        "secret.deleted" => format!("deleted the shared secret {t}"),
        "project.secret_deleted" => format!("deleted the project secret {t}"),
        "project.shared_secret_added" => format!("let a live site use the shared secret {t}"),
        "project.shared_secret_removed" => format!("stopped a live site using the shared secret {t}"),
        "member.joined" => "joined the workspace".into(),
        "member.role_changed" => format!(
            "changed {}'s role{}",
            t,
            match (s(before, "role"), s(after, "role")) {
                (Some(b), Some(a)) => format!(" from {b} to {a}"),
                (_, Some(a)) => format!(" to {a}"),
                _ => String::new(),
            }
        ),
        "member.suspended" => format!("suspended {t}"),
        "member.restored" => format!("restored {t}"),
        "member.removed" => format!("removed {t}"),
        "member.signed_out" => format!("signed {t} out everywhere"),
        "member.exported" => "downloaded the member list".into(),
        "invite.created" => format!("invited {t}"),
        "invite.revoked" => format!("took back the invite for {t}"),
        "invite.resent" => format!("sent the invite to {t} again"),
        "group.created" => format!("made the group {t}"),
        "group.updated" => format!("changed the group {t}"),
        "group.member_added" => format!("added someone to {t}"),
        "group.member_removed" => format!("took someone out of {t}"),
        "role.created" => format!("made the role {t}"),
        "role.updated" => format!("changed the role {t}"),
        "role.assigned" => format!("gave the role {t}"),
        "task.created" => format!("started the task {}", q(t)),
        "task.renamed" => format!("renamed a task to {}", q(t)),
        "task.deleted" => format!("deleted the task {}", q(t)),
        "task.message_added" => "added a message to a task".into(),
        "run.started" => "started an agent run".into(),
        "run.cancelled" => "stopped an agent run".into(),
        "pr.opened" => format!("opened pull request{}", s(after, "number").map(|n| format!(" #{n}")).unwrap_or_default()),
        "pr.updated" => format!("updated pull request{}", s(after, "number").map(|n| format!(" #{n}")).unwrap_or_default()),
        "agent.pushed" => format!("pushed the branch {}", s(after, "branch").unwrap_or_default()),
        "provider.connected" => format!("connected the {t} key"),
        "provider.removed" => format!("removed the {t} key"),
        "workspace.created" => "made the workspace".into(),
        "workspace.updated" => "changed the workspace settings".into(),
        "workspace.opened" => "opened the workspace".into(),
        "audit.exported" => format!("downloaded {} audit events as CSV", s(after, "events").unwrap_or_default()),
        "audit.destination_added" => format!("started streaming the audit log to {t}"),
        "audit.destination_changed" => format!("changed the audit stream to {t}"),
        "audit.destination_stopped" => format!("stopped streaming the audit log to {t}"),
        "api.refused" => format!("was refused: {}", s(after, "why").unwrap_or_else(|| "it isn't allowed to do that".into())),
        "service_account.created" => format!("made the service account {t}"),
        "service_account.rotated" => format!("rotated the token for {t}"),
        "service_account.revoked" => format!("revoked the service account {t}"),
        "token.created" => format!("made the API token {}", q(t)),
        "token.revoked" => format!("revoked the API token {}", q(t)),
        "token.revoked_unused" => format!("revoked the unused API token {}", q(t)),
        _ => {
            let (area, verb) = action.split_once('.').unwrap_or(("", action));
            let verb = verb.replace('_', " ");
            match (area, t) {
                (_, "") => verb,
                (_, t) => format!("{verb}: {t}"),
            }
        }
    }
}

/// The before/after table: one row per field that changed.
fn changes(before: &Option<Value>, after: &Option<Value>) -> Vec<Value> {
    let empty = serde_json::Map::new();
    let b = before.as_ref().and_then(Value::as_object).unwrap_or(&empty);
    let a = after.as_ref().and_then(Value::as_object).unwrap_or(&empty);
    let show = |v: Option<&Value>| match v {
        None | Some(Value::Null) => Value::Null,
        Some(Value::String(s)) => Value::String(s.clone()),
        Some(other) => Value::String(other.to_string()),
    };
    let mut keys: Vec<&String> = b.keys().chain(a.keys()).collect();
    keys.sort();
    keys.dedup();
    keys.into_iter()
        .filter(|k| b.get(*k) != a.get(*k))
        .map(|k| json!({ "field": k, "before": show(b.get(k)), "after": show(a.get(k)) }))
        .collect()
}

pub fn event_json(r: &PgRow) -> AppResult<Value> {
    let id: Uuid = r.try_get("id")?;
    let at: DateTime<Utc> = r.try_get("created_at")?;
    let action: String = r.try_get("action")?;
    let kind: String = r.try_get("actor_kind")?;
    let label: Option<String> = r.try_get("actor_label")?;
    let name: Option<String> = r.try_get("display_name")?;
    let email: Option<String> = r.try_get("email")?;
    let target_label: Option<String> = r.try_get("target_label")?;
    let before = r.try_get::<Option<Value>, _>("before")?.map(redact);
    let after = r.try_get::<Option<Value>, _>("after")?.map(redact);
    let person_name = name.clone().or_else(|| email.clone());
    // An agent's event names the agent and the person it acted for.
    let (actor_name, on_behalf) = match kind.as_str() {
        "agent" => (label.clone().unwrap_or_else(|| "Agent".into()), person_name.clone()),
        "system" => (label.clone().unwrap_or_else(|| "lovecode".into()), None),
        _ => (label.clone().or(person_name).unwrap_or_else(|| "Someone".into()), None),
    };
    Ok(json!({
        "id": id,
        "at": at,
        "type": r.try_get::<String, _>("category")?,
        "action": action,
        "text": describe(&action, target_label.as_deref(), &before, &after),
        "actor": {
            "kind": kind,
            "id": r.try_get::<Option<Uuid>, _>("user_id")?,
            "name": actor_name,
            "email": if kind == "person" { email } else { None },
            "role": r.try_get::<Option<String>, _>("member_role")?,
        },
        "onBehalfOf": on_behalf,
        "target": { "type": r.try_get::<Option<String>, _>("subject_type")?, "id": r.try_get::<Option<Uuid>, _>("subject_id")?, "label": target_label },
        "repo": r.try_get::<Option<String>, _>("repo")?,
        "ip": r.try_get::<Option<String>, _>("ip")?,
        "device": r.try_get::<Option<String>, _>("device")?,
        "requestId": r.try_get::<Option<String>, _>("request_id")?,
        "outcome": r.try_get::<String, _>("outcome")?,
        "reason": r.try_get::<Option<String>, _>("reason")?,
        "threadId": r.try_get::<Option<Uuid>, _>("thread_id")?,
        "changes": changes(&before, &after),
        "before": before,
        "after": after,
    }))
}

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

/// GET /workspaces/{id}/audit/events: the filtered events, newest first,
/// `limit` at a time (60 by default, 500 at most), with a cursor for more.
pub async fn events(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(f): Query<Filters>) -> AppResult<Json<Value>> {
    reader(&state, &headers, ws).await?;
    let b = bind(&f, Utc::now())?;
    let limit = f.limit.unwrap_or(60).clamp(1, 500);
    let rows = query(&state.db, ws, &b, limit + 1).await?;
    let more = rows.len() as i64 > limit;
    let rows = &rows[..rows.len().min(limit as usize)];
    let next = match (more, rows.last()) {
        (true, Some(r)) => Some(cursor_of(r.try_get("created_at")?, r.try_get("id")?)),
        _ => None,
    };
    let events = rows.iter().map(event_json).collect::<AppResult<Vec<_>>>()?;
    Ok(Json(json!({ "events": events, "next": next, "from": b.from, "to": b.to })))
}

/// GET /workspaces/{id}/audit/events/{eid}: one event and every event of
/// the same task, start to finish.
pub async fn event(State(state): State<AppState>, headers: HeaderMap, Path((ws, eid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    reader(&state, &headers, ws).await?;
    Ok(Json(one(&state.db, ws, eid).await?))
}

/// One event of a workspace and its task's other events.
pub async fn one(db: &PgPool, ws: Uuid, eid: Uuid) -> AppResult<Value> {
    // An event is in the workspace's log for a year at most.
    let b = Bound { from: Utc::now() - chrono::Duration::days(366), to: Utc::now() + chrono::Duration::minutes(1), ..Default::default() };
    let sql = format!(
        "{SCOPE} select {COLUMNS} from scope s left join users u on u.id = s.user_id
           left join workspace_members wm on wm.workspace_id = $1 and wm.user_id = s.user_id
          where s.id = $4"
    );
    let row = sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(ws)
        .bind(b.from)
        .bind(b.to)
        .bind(eid)
        .fetch_optional(db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such event in this workspace".into()))?;
    let e = event_json(&row)?;
    let thread = match row.try_get::<Option<Uuid>, _>("thread_id")? {
        None => vec![],
        Some(t) => {
            let tb = Bound { thread: Some(t), ..b };
            let mut rows = query(db, ws, &tb, 200).await?;
            rows.reverse();
            rows.iter().map(event_json).collect::<AppResult<Vec<_>>>()?
        }
    };
    Ok(json!({ "event": e, "thread": thread }))
}

/// GET /workspaces/{id}/audit/histogram: events per hour per type in the
/// time zone given (every filter but a picked range applies), with each
/// type's total and the overall total.
pub async fn histogram(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(f): Query<Filters>) -> AppResult<Json<Value>> {
    reader(&state, &headers, ws).await?;
    let tz = f.tz.clone().unwrap_or_else(|| "UTC".into());
    if tz.len() > 64 || !tz.chars().all(|c| c.is_ascii_alphanumeric() || "/_+-".contains(c)) {
        return Err(AppError::BadRequest("bad time zone".into()));
    }
    let b = bind(&Filters { cursor: None, ..f }, Utc::now())?;
    let sql = format!(
        "{SCOPE} select (date_trunc('hour', s.created_at at time zone $13) at time zone $13) as hour, s.category, count(*) as n
           from scope s left join users u on u.id = s.user_id
         {WHERE} group by 1, 2 order by 1"
    );
    let rows = match bind_all(sqlx::query(sqlx::AssertSqlSafe(sql)), ws, &b).bind(&tz).fetch_all(&state.db).await {
        Ok(r) => r,
        Err(sqlx::Error::Database(e)) if e.code().as_deref() == Some("22023") => return Err(AppError::BadRequest("unknown time zone".into())),
        Err(e) => return Err(e.into()),
    };
    let mut hours: Vec<Value> = Vec::new();
    let mut totals: std::collections::BTreeMap<String, i64> = TYPES.iter().map(|t| ((*t).to_owned(), 0)).collect();
    let mut total = 0i64;
    for r in &rows {
        let at: DateTime<Utc> = r.try_get("hour")?;
        let cat: String = r.try_get("category")?;
        let n: i64 = r.try_get("n")?;
        total += n;
        *totals.entry(cat.clone()).or_default() += n;
        match hours.last_mut() {
            Some(h) if h["at"] == json!(at) => h["counts"][&cat] = json!(n),
            _ => hours.push(json!({ "at": at, "counts": { cat: n } })),
        }
    }
    Ok(Json(json!({ "tz": tz, "from": b.from, "to": b.to, "hours": hours, "totals": totals, "total": total })))
}

/// GET /workspaces/{id}/audit/actors: the people who appear in the range,
/// and whether agents or systems do.
pub async fn actors(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(f): Query<Filters>) -> AppResult<Json<Value>> {
    reader(&state, &headers, ws).await?;
    let b = bind(&Filters { days: f.days, from: f.from, to: f.to, ..Default::default() }, Utc::now())?;
    let sql = format!(
        "{SCOPE} select s.user_id, s.actor_kind, max(u.display_name) as name, max(u.email) as email, count(*) as n
           from scope s left join users u on u.id = s.user_id
          group by s.user_id, s.actor_kind"
    );
    let rows = sqlx::query(sqlx::AssertSqlSafe(sql)).bind(ws).bind(b.from).bind(b.to).fetch_all(&state.db).await?;
    let mut people = Vec::new();
    let mut others = false;
    for r in &rows {
        let kind: String = r.try_get("actor_kind")?;
        let id: Option<Uuid> = r.try_get("user_id")?;
        match (kind.as_str(), id) {
            ("person", Some(id)) => {
                let email: Option<String> = r.try_get("email")?;
                let name: Option<String> = r.try_get::<Option<String>, _>("name")?.or_else(|| email.clone());
                people.push(json!({ "id": id, "name": name, "email": email, "events": r.try_get::<i64, _>("n")? }));
            }
            _ => others = true,
        }
    }
    people.sort_by(|a, b| a["name"].as_str().unwrap_or("").to_lowercase().cmp(&b["name"].as_str().unwrap_or("").to_lowercase()));
    Ok(Json(json!({ "people": people, "agentsAndSystems": others })))
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/// The export dialog's nine columns, in its order.
pub const COLS: [(&str, &str); 9] = [
    ("time", "Time (UTC)"),
    ("actor", "Who"),
    ("email", "Email"),
    ("type", "Type"),
    ("action", "What happened"),
    ("repo", "Repository"),
    ("ip", "IP address"),
    ("changes", "Before and after"),
    ("id", "Event ID"),
];

fn cell(v: &str) -> String {
    // A leading = + - @ would run as a formula in a spreadsheet.
    let v = if v.starts_with(['=', '+', '-', '@']) { format!("'{v}") } else { v.to_owned() };
    if v.contains([',', '"', '\n', '\r']) { format!("\"{}\"", v.replace('"', "\"\"")) } else { v }
}

pub fn csv_row(e: &Value, cols: &[&str]) -> String {
    let str_of = |v: &Value| v.as_str().map(str::to_owned).unwrap_or_default();
    cols.iter()
        .map(|c| {
            let v = match *c {
                "time" => e["at"].as_str().map(str::to_owned).unwrap_or_default(),
                "actor" => str_of(&e["actor"]["name"]),
                "email" => str_of(&e["actor"]["email"]),
                "type" => str_of(&e["type"]),
                "action" => format!("{} {}", str_of(&e["actor"]["name"]), str_of(&e["text"])),
                "repo" => str_of(&e["repo"]),
                "ip" => str_of(&e["ip"]),
                "changes" => e["changes"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .map(|c| format!("{}: {} -> {}", str_of(&c["field"]), c["before"].as_str().unwrap_or("(none)"), c["after"].as_str().unwrap_or("(none)")))
                            .collect::<Vec<_>>()
                            .join("; ")
                    })
                    .unwrap_or_default(),
                "id" => str_of(&e["id"]),
                _ => String::new(),
            };
            cell(&v)
        })
        .collect::<Vec<_>>()
        .join(",")
}

/// GET /workspaces/{id}/audit/export.csv: every matching event (not just a
/// loaded page), with the chosen columns, secrets redacted. The export is
/// itself written to the log.
pub async fn export_csv(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(f): Query<Filters>) -> AppResult<Response> {
    let m = reader(&state, &headers, ws).await?;
    m.require(Perm::AuditExport)?;
    let picked = f.cols.clone();
    let cols: Vec<&str> = match picked.as_deref().filter(|c| !c.trim().is_empty()) {
        None => COLS.iter().map(|c| c.0).collect(),
        Some(list) => list.split(',').map(str::trim).filter(|c| COLS.iter().any(|x| x.0 == *c)).collect(),
    };
    if cols.is_empty() {
        return Err(AppError::BadRequest("Keep at least one column.".into()));
    }
    let b = bind(&Filters { cursor: None, ..f }, Utc::now())?;
    const MAX: i64 = 100_000;
    let rows = query(&state.db, ws, &b, MAX).await?;
    let mut out = String::with_capacity(rows.len() * 160 + 200);
    out.push_str(&cols.iter().map(|c| COLS.iter().find(|x| x.0 == *c).map(|x| x.1).unwrap_or("")).collect::<Vec<_>>().join(","));
    out.push('\n');
    for r in &rows {
        out.push_str(&csv_row(&event_json(r)?, &cols));
        out.push('\n');
    }
    let slug: Option<String> = sqlx::query_scalar("select coalesce(slug, 'personal') from workspaces where id = $1").bind(ws).fetch_optional(&state.db).await?;
    audit::write(
        &state.db,
        Audit::person(m.user_id, "audit.exported").workspace(ws).after(json!({ "events": rows.len(), "columns": cols, "from": b.from, "to": b.to })).req(&headers),
    )
    .await?;
    let name = format!("{}-audit-{}.csv", slug.unwrap_or_else(|| "workspace".into()), Utc::now().format("%Y-%m-%d"));
    let mut res = out.into_response();
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/csv; charset=utf-8"));
    h.insert(header::CONTENT_DISPOSITION, HeaderValue::from_str(&format!("attachment; filename=\"{name}\"")).map_err(|_| AppError::Internal("bad file name".into()))?);
    h.insert("x-event-count", HeaderValue::from(rows.len()));
    Ok(res)
}

// ---------------------------------------------------------------------------
// Live stream
// ---------------------------------------------------------------------------

/// A committed audit row, as the live stream hands it on.
#[derive(Clone, Debug)]
pub struct Fresh {
    pub id: Uuid,
    pub workspace_id: Option<Uuid>,
    pub user_id: Option<Uuid>,
    pub category: String,
}

static LIVE: OnceLock<broadcast::Sender<Fresh>> = OnceLock::new();

/// The process's one listener on the database's "audit_logs" notices,
/// started with the first subscriber. Reconnects by itself.
fn live(db: &PgPool) -> broadcast::Receiver<Fresh> {
    let tx = LIVE.get_or_init(|| {
        let (tx, _) = broadcast::channel(1024);
        let db = db.clone();
        let out = tx.clone();
        tokio::spawn(async move {
            loop {
                if let Err(err) = listen(&db, &out).await {
                    tracing::warn!("audit live stream stopped, restarting: {err}");
                }
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        });
        tx
    });
    tx.subscribe()
}

#[cfg(test)]
pub fn live_for_tests(db: &PgPool) -> broadcast::Receiver<Fresh> {
    live(db)
}

async fn listen(db: &PgPool, out: &broadcast::Sender<Fresh>) -> anyhow::Result<()> {
    let mut l = sqlx::postgres::PgListener::connect_with(db).await?;
    l.listen("audit_logs").await?;
    loop {
        let n = l.recv().await?;
        let Ok(id) = n.payload().parse::<Uuid>() else { continue };
        if out.receiver_count() == 0 {
            continue;
        }
        let row = sqlx::query("select workspace_id, user_id, category from audit_logs where id = $1").bind(id).fetch_optional(db).await?;
        if let Some(r) = row {
            let _ = out.send(Fresh { id, workspace_id: r.try_get("workspace_id")?, user_id: r.try_get("user_id")?, category: r.try_get("category")? });
        }
    }
}

/// GET /workspaces/{id}/audit/stream: new events as server-sent events
/// ("audit"), each the same shape as the list's. A "ready" event opens it.
pub async fn stream(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Sse<impl Stream<Item = Result<Event, Infallible>>>> {
    let m = reader(&state, &headers, ws).await?;
    let rx = live(&state.db);
    let db = state.db.clone();
    let user = m.user_id;
    // Err ends the stream: the person may no longer read the log.
    let events = tokio_stream::wrappers::BroadcastStream::new(rx)
        .filter_map(move |item| {
            let db = db.clone();
            async move {
                let f = item.ok()?;
                let mine = f.workspace_id == Some(ws) || (f.workspace_id.is_none() && f.category == "signin" && f.user_id.is_some());
                if !mine {
                    return None;
                }
                if perm::member(&db, ws, user).await.ok().filter(|m| m.can(Perm::AuditRead)).is_none() {
                    return Some(Err(()));
                }
                // Only if it's in this workspace's log (a sign-in of one of its people).
                let b = Bound { from: Utc::now() - chrono::Duration::hours(1), to: Utc::now() + chrono::Duration::minutes(1), ..Default::default() };
                let sql = format!(
                    "{SCOPE} select {COLUMNS} from scope s left join users u on u.id = s.user_id
                       left join workspace_members wm on wm.workspace_id = $1 and wm.user_id = s.user_id where s.id = $4"
                );
                let row = sqlx::query(sqlx::AssertSqlSafe(sql)).bind(ws).bind(b.from).bind(b.to).bind(f.id).fetch_optional(&db).await.ok()??;
                let e = event_json(&row).ok()?;
                Some(Ok(Event::default().event("audit").data(e.to_string())))
            }
        })
        .take_while(|r| futures::future::ready(r.is_ok()))
        .filter_map(|r| futures::future::ready(r.ok().map(Ok::<_, Infallible>)));
    let ready = futures::stream::once(async { Ok(Event::default().event("ready").data("{}")) });
    Ok(Sse::new(ready.chain(events)).keep_alive(KeepAlive::new().interval(Duration::from_secs(15)).text("ping")))
}

// ---------------------------------------------------------------------------
// Retention
// ---------------------------------------------------------------------------

/// Removes events older than a year, the only delete the database allows.
pub async fn retention(db: &PgPool) -> AppResult<u64> {
    let mut tx = db.begin().await?;
    sqlx::query("select set_config('lovecode.audit_retention', 'on', true)").execute(&mut *tx).await?;
    let n = sqlx::query("delete from audit_logs where created_at < now() - interval '365 days'").execute(&mut *tx).await?.rows_affected();
    tx.commit().await?;
    Ok(n)
}

/// Runs the retention job once a day.
pub fn spawn_jobs(db: PgPool) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(24 * 3600));
        loop {
            tick.tick().await;
            match retention(&db).await {
                Ok(0) => {}
                Ok(n) => tracing::info!(removed = n, "audit retention removed events older than a year"),
                Err(err) => tracing::error!("audit retention failed: {err}"),
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_check_their_values() {
        let now = Utc::now();
        let b = bind(&Filters { types: Some("signin,keys".into()), person: Some("agents".into()), q: Some("Meera 50%".into()), ..Default::default() }, now).unwrap();
        assert_eq!(b.types.unwrap(), vec!["signin", "keys"]);
        assert!(b.agents && b.person.is_none());
        assert_eq!(b.words.unwrap(), vec!["meera", "50\\%"]);
        assert!(bind(&Filters { types: Some("nope".into()), ..Default::default() }, now).is_err());
        assert!(bind(&Filters { days: Some(0), ..Default::default() }, now).is_err());
        let id = Uuid::now_v7();
        let c = cursor_of(now, id);
        let (at, back) = parse_cursor(&c).unwrap();
        assert_eq!((at.timestamp_micros(), back), (now.timestamp_micros(), id));
        assert!(parse_cursor("x_y").is_err());
    }

    #[test]
    fn secrets_never_show_and_cells_are_safe() {
        let v = redact(json!({ "apiKey": "abc", "keyName": "main", "nested": { "signingSecret": "x" }, "role": "admin" }));
        assert_eq!(v["apiKey"], "[redacted]");
        assert_eq!(v["nested"]["signingSecret"], "[redacted]");
        assert_eq!(v["keyName"], "main");
        assert_eq!(cell("=HYPERLINK(1)"), "'=HYPERLINK(1)");
        assert_eq!(cell("a, \"b\""), "\"a, \"\"b\"\"\"");
        let c = changes(&Some(json!({ "role": "member" })), &Some(json!({ "role": "admin", "new": 1 })));
        assert_eq!(c.len(), 2);
        assert_eq!(describe("member.role_changed", Some("Rohan"), &Some(json!({ "role": "member" })), &Some(json!({ "role": "admin" }))), "changed Rohan's role from member to admin");
        let used = Some(json!({ "names": ["PAY_KEY", "MAIL_KEY"], "values": "live", "for": "publish" }));
        assert_eq!(describe("secret.used", None, &None, &used), "published with the live values of PAY_KEY, MAIL_KEY");
    }
}

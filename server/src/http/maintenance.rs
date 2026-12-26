//! Planned maintenance in the product (states.html → Maintenance): while a
//! window that touches the agents is on, running tasks pause at their next
//! step and pick up again when it ends, new tasks wait in line, and
//! schedules due inside it move to a quarter of an hour after. People can
//! ask to be emailed when it's done. Windows are the status page's
//! maintenance (status_incidents, kind 'maintenance').

use std::sync::{LazyLock, RwLock};
use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{get, post},
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::perm;
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/status/maintenance/{id}/affected", get(affected))
        .route("/status/maintenance/{id}/subscribe", post(subscribe))
}

/// The components whose maintenance pauses tasks; a window naming none
/// covers everything.
const TOUCHES: [&str; 3] = ["agents", "sandbox", "models"];

/// The window in progress now that pauses tasks: its id and planned end.
static NOW: LazyLock<RwLock<Option<(Uuid, DateTime<Utc>)>>> = LazyLock::new(|| RwLock::new(None));

/// When the maintenance going on now ends, if tasks should wait for it.
pub fn until() -> Option<DateTime<Utc>> {
    NOW.read().ok().and_then(|w| *w).filter(|(_, end)| *end > Utc::now()).map(|(_, end)| end)
}

/// The window's end, as the waiting line and the thread say it.
pub fn end_words(end: DateTime<Utc>) -> String {
    end.format("%H:%M UTC").to_string()
}

async fn refresh(db: &PgPool) -> AppResult<()> {
    let row = sqlx::query(
        "select id, coalesce(planned_end, starts_at + interval '1 day') as until from status_incidents
          where kind = 'maintenance' and ends_at is null and starts_at <= now() and coalesce(planned_end, starts_at + interval '1 day') > now()
            and (components = '{}' or components && $1::text[])
          order by starts_at limit 1",
    )
    .bind(&TOUCHES[..])
    .fetch_optional(db)
    .await?;
    let w = match row {
        Some(r) => Some((r.try_get("id")?, r.try_get("until")?)),
        None => None,
    };
    let was = until().is_some();
    if let Ok(mut g) = NOW.write() {
        *g = w;
    }
    // The window ended: the waiting line can go.
    if was && w.is_none() {
        super::run_gate::slot_freed();
    }
    Ok(())
}

/// Emails the people who asked once their window is done.
async fn tell_done(state: &AppState) -> AppResult<()> {
    let rows = sqlx::query(
        "select w.incident_id, w.user_id, w.email, i.title from maintenance_watchers w join status_incidents i on i.id = w.incident_id
          where w.notified_at is null and (i.ends_at is not null or i.planned_end <= now()) limit 200",
    )
    .fetch_all(&state.db)
    .await?;
    let link = format!("{}/status", state.config.web_origin);
    for r in rows {
        let (id, user, email, title): (Uuid, Uuid, String, String) = (r.try_get("incident_id")?, r.try_get("user_id")?, r.try_get("email")?, r.try_get("title")?);
        let lines = vec![format!("\u{201c}{title}\u{201d} is done. Tasks that paused for it have picked up again where they stopped.")];
        let _ = state.mailer.send(&state.db, crate::email::simple("maintenance_done", &email, "Planned maintenance is done".into(), &lines, ("See the status page", &link), None)).await;
        sqlx::query("update maintenance_watchers set notified_at = now() where incident_id = $1 and user_id = $2").bind(id).bind(user).execute(&state.db).await?;
    }
    Ok(())
}

pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(20));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            tick.tick().await;
            if let Err(err) = refresh(&state.db).await {
                tracing::warn!("reading the maintenance window failed: {err}");
            }
            if let Err(err) = tell_done(&state).await {
                tracing::warn!("maintenance emails failed: {err}");
            }
        }
    });
}

async fn window(db: &PgPool, id: Uuid) -> AppResult<(DateTime<Utc>, DateTime<Utc>)> {
    let r = sqlx::query("select starts_at, coalesce(planned_end, starts_at + interval '1 day') as until from status_incidents where id = $1 and kind = 'maintenance'")
        .bind(id)
        .fetch_optional(db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such maintenance".into()))?;
    Ok((r.try_get("starts_at")?, r.try_get("until")?))
}

/// GET /status/maintenance/{id}/affected: what the window does to the
/// person's running tasks and the workspace's schedules, and whether
/// they asked for the email.
pub async fn affected(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    let (start, end) = window(&state.db, id).await?;
    // How long a task usually takes here, to tell which finish first.
    let typical: Option<f64> = sqlx::query_scalar(
        "select percentile_cont(0.5) within group (order by extract(epoch from completed_at - started_at)) from runs
          where workspace_id = $1 and status = 'completed' and parent_run_id is null and started_at is not null and completed_at > now() - interval '30 days'",
    )
    .bind(m.workspace_id)
    .fetch_one(&state.db)
    .await?;
    let typical = chrono::Duration::seconds(typical.unwrap_or(1800.0) as i64);
    let runs = sqlx::query(
        "select c.id, c.title, c.repo, r.started_at, r.status from runs r join conversations c on c.id = r.conversation_id
          where r.workspace_id = $1 and r.user_id = $2 and r.status in ('queued', 'running', 'paused') and r.parent_run_id is null
          order by r.created_at limit 20",
    )
    .bind(m.workspace_id)
    .bind(auth.user_id)
    .fetch_all(&state.db)
    .await?;
    let tasks: Vec<Value> = runs
        .iter()
        .map(|r| {
            let started: Option<DateTime<Utc>> = r.try_get("started_at")?;
            let likely = started.map(|s| s + typical);
            let before = likely.is_some_and(|l| l < start) && start > Utc::now();
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?,
                "title": r.try_get::<Option<String>, _>("title")?.unwrap_or_else(|| "Untitled task".into()),
                "repo": r.try_get::<Option<String>, _>("repo")?,
                "likelyDone": likely,
                "pauses": !before,
            }))
        })
        .collect::<AppResult<_>>()?;
    let autos = sqlx::query(
        "select id, param, repo, instructions, next_run_at from automations
          where workspace_id = $1 and enabled and trig = 'cron' and next_run_at >= $2 and next_run_at < $3 order by next_run_at limit 10",
    )
    .bind(m.workspace_id)
    .bind(start)
    .bind(end)
    .fetch_all(&state.db)
    .await?;
    let moved_to = end + chrono::Duration::minutes(15);
    let schedules: Vec<Value> = autos
        .iter()
        .map(|a| {
            Ok(json!({
                "id": a.try_get::<Uuid, _>("id")?,
                "title": a.try_get::<String, _>("instructions")?.lines().next().unwrap_or("").chars().take(80).collect::<String>(),
                "repo": a.try_get::<Option<String>, _>("repo")?,
                "every": a.try_get::<String, _>("param")?,
                "at": a.try_get::<Option<DateTime<Utc>>, _>("next_run_at")?,
                "movedTo": moved_to,
            }))
        })
        .collect::<AppResult<_>>()?;
    let me = sqlx::query("select u.email, exists(select 1 from maintenance_watchers w where w.incident_id = $1 and w.user_id = u.id and w.notified_at is null) as on from users u where u.id = $2")
        .bind(id)
        .bind(auth.user_id)
        .fetch_one(&state.db)
        .await?;
    Ok(Json(json!({
        "startsAt": start,
        "endsAt": end,
        "tasks": tasks,
        "schedules": schedules,
        "email": me.try_get::<String, _>("email")?,
        "subscribed": me.try_get::<bool, _>("on")?,
    })))
}

#[derive(Deserialize)]
pub struct SubscribeBody {
    on: bool,
}

/// POST /status/maintenance/{id}/subscribe {on}: email me when it's done.
pub async fn subscribe(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<SubscribeBody>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let (_, end) = window(&state.db, id).await?;
    if b.on {
        sqlx::query(
            "insert into maintenance_watchers (incident_id, user_id, email) select $1, u.id, u.email from users u where u.id = $2
             on conflict (incident_id, user_id) do update set email = excluded.email, notified_at = null",
        )
        .bind(id)
        .bind(auth.user_id)
        .execute(&state.db)
        .await?;
    } else {
        sqlx::query("delete from maintenance_watchers where incident_id = $1 and user_id = $2").bind(id).bind(auth.user_id).execute(&state.db).await?;
    }
    let email: String = sqlx::query_scalar("select email from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    Ok(Json(json!({ "on": b.on, "email": email, "at": end })))
}

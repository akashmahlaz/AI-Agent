//! Hours and budgets (org-billing.html → /admin/billing). Workspace hours
//! are metered from run time (each agent's sandbox time) by person, group
//! and repository. Each seat brings 250 hours a month to a shared pool;
//! groups can get a slice of it with a rule for what happens at it (ask an
//! admin, keep going on the pool, or pause new tasks until the 1st), which
//! the run gate checks when a task starts. Alerts at the budget's
//! thresholds go out by email and to the inbox once a month each.
//!
//! Invoices here are data built from the metering. Nothing charges anyone:
//! payments wait for a payment provider the owner hasn't chosen.

use std::collections::{BTreeMap, HashMap};
use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::HeaderMap,
    routing::{get, post, put},
};
use chrono::{Datelike, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Kind, Member, Perm},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

/// Team plan: dollars a seat a month, monthly and yearly.
pub const SEAT_MONTHLY: i64 = 40;
pub const SEAT_YEARLY: i64 = 32;
/// Hours each seat brings to the pool.
pub const HOURS_PER_SEAT: i64 = 250;
/// Dollars per extra hour past the pool.
pub const EXTRA_PER_HOUR: f64 = 0.25;
/// Hours an admin's "Approve" adds for the month.
pub const APPROVE_HOURS: i32 = 300;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/billing", get(summary))
        .route("/workspaces/{id}/billing/usage/daily", get(daily))
        .route("/workspaces/{id}/billing/budgets/{gid}", put(set_budget).delete(clear_budget))
        .route("/workspaces/{id}/billing/budgets/{gid}/grants", post(grant))
        .route("/workspaces/{id}/billing/cap", put(set_cap))
        .route("/workspaces/{id}/billing/alerts", put(set_pool_alerts))
        .route("/workspaces/{id}/billing/details", get(details).put(set_details))
        .route("/workspaces/{id}/billing/invoices/{iid}", get(invoice))
}

async fn reader(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(perm::Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require_admin()?;
    m.require(Perm::BillingUsage)?;
    Ok((auth, m))
}

async fn manager(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(perm::Authed, Member)> {
    let (auth, m) = reader(state, headers, ws).await?;
    // Budgets are an admin's job; plan and payment are the owner's.
    if m.kind != Kind::Team {
        return Err(AppError::BadRequest("Billing settings belong to team workspaces.".into()));
    }
    Ok((auth, m))
}

fn month_start(d: NaiveDate) -> NaiveDate {
    NaiveDate::from_ymd_opt(d.year(), d.month(), 1).expect("first of the month")
}

fn days_in_month(d: NaiveDate) -> u32 {
    let next = if d.month() == 12 { NaiveDate::from_ymd_opt(d.year() + 1, 1, 1) } else { NaiveDate::from_ymd_opt(d.year(), d.month() + 1, 1) };
    (next.expect("next month") - month_start(d)).num_days() as u32
}

fn next_month(d: NaiveDate) -> NaiveDate {
    if d.month() == 12 { NaiveDate::from_ymd_opt(d.year() + 1, 1, 1) } else { NaiveDate::from_ymd_opt(d.year(), d.month() + 1, 1) }.expect("next month")
}

/// Hours this month for one group (tasks of that group).
pub async fn group_hours(db: &sqlx::PgPool, ws: Uuid, group: Uuid) -> AppResult<f64> {
    let v: Option<f64> = sqlx::query_scalar(
        "select (sum(extract(epoch from coalesce(r.completed_at, now()) - r.started_at - make_interval(secs => r.paused_ms / 1000.0)) * r.hours_factor) / 3600.0)::float8
           from runs r join conversations c on c.id = r.conversation_id
          where r.workspace_id = $1 and r.started_at >= date_trunc('month', now()) and c.group_id = $2",
    )
    .bind(ws)
    .bind(group)
    .fetch_one(db)
    .await?;
    Ok(v.unwrap_or(0.0))
}

/// After a run of `group` ends: its hours this month against its budget
/// (plus hours granted this month), for the 80% and 100% notices. Does
/// nothing for a group with no budget.
pub async fn after_run(state: &AppState, ws: Uuid, group: Uuid) -> AppResult<()> {
    let limit: Option<i64> = sqlx::query_scalar(
        "select (b.hours + coalesce((select sum(hours) from budget_grants where group_id = b.group_id and month = date_trunc('month', now())::date), 0))::int8
           from group_budgets b where b.workspace_id = $1 and b.group_id = $2",
    )
    .bind(ws)
    .bind(group)
    .fetch_optional(&state.db)
    .await?;
    let Some(cap) = limit else { return Ok(()) };
    let used = group_hours(&state.db, ws, group).await?;
    crate::notify::budget_alert(state, ws, group, used as i64, cap).await.map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(())
}

/// Hours this month for the whole workspace.
pub async fn workspace_hours(db: &sqlx::PgPool, ws: Uuid) -> AppResult<f64> {
    let v: Option<f64> = sqlx::query_scalar(
        "select (sum(extract(epoch from coalesce(completed_at, now()) - started_at - make_interval(secs => paused_ms / 1000.0)) * hours_factor) / 3600.0)::float8 from runs where workspace_id = $1 and started_at >= date_trunc('month', now())",
    )
    .bind(ws)
    .fetch_one(db)
    .await?;
    Ok(v.unwrap_or(0.0))
}

/// Seats: active people (service accounts aren't seats).
pub async fn seats(db: &sqlx::PgPool, ws: Uuid) -> AppResult<i64> {
    Ok(sqlx::query_scalar("select count(*) from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.status = 'active' and not u.is_service")
        .bind(ws)
        .fetch_one(db)
        .await?)
}

async fn cap_dollars(db: &sqlx::PgPool, ws: Uuid) -> AppResult<i64> {
    let v: Option<i32> = sqlx::query_scalar("select cap_dollars from billing_settings where workspace_id = $1").bind(ws).fetch_optional(db).await?;
    Ok(v.unwrap_or(500) as i64)
}

/// The extra-hours bill so far, held at the cap.
pub fn extra(used: f64, pool: i64, cap: i64) -> (f64, f64) {
    let hours = (used - pool as f64).max(0.0);
    let cost = (hours * EXTRA_PER_HOUR).min(cap as f64);
    (hours, cost)
}

/// The budget check when a task starts. Some(reason): it waits.
pub async fn budget_gate(state: &AppState, ws: Uuid, group: Option<Uuid>, user: Uuid, conversation: Uuid) -> AppResult<Option<String>> {
    // The pool and the extra-hours cap, for everyone.
    let seats = seats(&state.db, ws).await?;
    let pool = seats * HOURS_PER_SEAT;
    let used = workspace_hours(&state.db, ws).await?;
    let cap = cap_dollars(&state.db, ws).await?;
    if used >= pool as f64 {
        let (hours, _) = extra(used, pool, cap);
        if hours * EXTRA_PER_HOUR >= cap as f64 {
            return Ok(Some(if cap == 0 {
                "The workspace's hours are used and it doesn't pay for extra hours. New tasks wait until the 1st.".into()
            } else {
                format!("The workspace's hours are used and extra hours reached the ${cap} cap. New tasks wait until the 1st.")
            }));
        }
    }
    let Some(group) = group else { return Ok(None) };
    let b = sqlx::query(
        "select b.hours, b.at_budget, g.name, g.lead_id,
                coalesce((select sum(hours) from budget_grants where group_id = b.group_id and month = date_trunc('month', now())::date), 0)::int8 as granted
           from group_budgets b join groups g on g.id = b.group_id where b.group_id = $1",
    )
    .bind(group)
    .fetch_optional(&state.db)
    .await?;
    let Some(b) = b else { return Ok(None) };
    let limit = b.try_get::<i32, _>("hours")? as f64 + b.try_get::<i64, _>("granted")? as f64;
    let gused = group_hours(&state.db, ws, group).await?;
    if gused < limit {
        return Ok(None);
    }
    let name: String = b.try_get("name")?;
    match b.try_get::<String, _>("at_budget")?.as_str() {
        "keep" => Ok(None),
        "pause" => Ok(Some(format!("{name} reached its {limit:.0}-hour budget. New tasks pause until the 1st."))),
        _ => {
            // Ask an admin, once a month per group: an approval in their inbox.
            let open: Option<Uuid> = sqlx::query_scalar("select id from approvals where workspace_id = $1 and kind = 'budget' and group_id = $2 and state = 'open' and created_at >= date_trunc('month', now()) limit 1")
                .bind(ws)
                .bind(group)
                .fetch_optional(&state.db)
                .await?;
            if open.is_none() {
                let id = Uuid::now_v7();
                sqlx::query("insert into approvals (id, workspace_id, kind, requested_by, subject, conversation_id, group_id, reason) values ($1, $2, 'budget', $3, $4, $5, $6, $7)")
                    .bind(id)
                    .bind(ws)
                    .bind(user)
                    .bind(&name)
                    .bind(conversation)
                    .bind(group)
                    .bind(format!("{APPROVE_HOURS} more hours this month"))
                    .execute(&state.db)
                    .await?;
                let admins: Vec<Uuid> = sqlx::query_scalar("select user_id from workspace_members where workspace_id = $1 and status = 'active' and role in ('owner', 'admin')").bind(ws).fetch_all(&state.db).await?;
                let body = format!("{name} reached its {limit:.0}-hour budget. Its next task waits for a yes: approve {APPROVE_HOURS} more hours this month?");
                for a in admins {
                    let item = Uuid::now_v7();
                    sqlx::query(
                        "insert into inbox_items (id, workspace_id, user_id, kind, conversation_id, from_user, body, options, approval_id, reply_hint)
                         values ($1, $2, $3, 'approval', $4, $5, $6, $7, $8, 'Approve or decline')",
                    )
                    .bind(item)
                    .bind(ws)
                    .bind(a)
                    .bind(conversation)
                    .bind(user)
                    .bind(&body)
                    .bind(json!([{ "label": format!("Approve {APPROVE_HOURS} h"), "say": "Approve" }, { "label": "Decline", "say": "Decline" }]))
                    .bind(id)
                    .execute(&state.db)
                    .await?;
                    crate::live::publish_to(ws, a, "inbox.created", json!({ "id": item, "userId": a, "kind": "approval" }));
                }
            }
            Ok(Some(format!("{name} reached its {limit:.0}-hour budget. This task waits in the admins' inbox for a yes.")))
        }
    }
}

/// Adds hours to a group's budget this month (an approval or the page).
pub async fn grant_hours(state: &AppState, ws: Uuid, group: Uuid, hours: i32, by: Uuid) -> AppResult<()> {
    sqlx::query("insert into budget_grants (id, workspace_id, group_id, month, hours, granted_by) values ($1, $2, $3, date_trunc('month', now())::date, $4, $5)")
        .bind(Uuid::now_v7())
        .bind(ws)
        .bind(group)
        .bind(hours)
        .bind(by)
        .execute(&state.db)
        .await?;
    // A task waiting on the budget can start now.
    super::run_gate::slot_freed();
    Ok(())
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

/// GET /workspaces/{id}/billing: plan, seats, hours, budgets, extra hours,
/// the upcoming invoice and past ones.
pub async fn summary(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    reader(&state, &headers, ws).await?;
    let w = sqlx::query("select name, plan, billing_period, created_at from workspaces where id = $1").bind(ws).fetch_one(&state.db).await?;
    let seats = seats(&state.db, ws).await?;
    let invited: i64 = sqlx::query_scalar("select count(*) from workspace_invites where workspace_id = $1 and status = 'pending' and expires_at > now()").bind(ws).fetch_one(&state.db).await?;
    let pool = seats * HOURS_PER_SEAT;
    let used = workspace_hours(&state.db, ws).await?;
    let today = Utc::now().date_naive();
    let day = today.day() as f64;
    let dim = days_in_month(today) as f64;
    let pace = if day > 0.0 { used / day * dim } else { used };
    let cap = cap_dollars(&state.db, ws).await?;
    let (extra_h, extra_cost) = extra(used, pool, cap);
    let yearly = w.try_get::<Option<String>, _>("billing_period")?.as_deref() == Some("yearly");
    let price = if yearly { SEAT_YEARLY } else { SEAT_MONTHLY };
    let budgets = sqlx::query(
        "select g.id, g.name, g.colour, g.lead_id, coalesce(nullif(u.display_name, ''), u.email) as lead, b.hours, b.alerts, b.at_budget,
                coalesce((select sum(hours) from budget_grants where group_id = g.id and month = date_trunc('month', now())::date), 0)::int8 as granted,
                coalesce((select (sum(extract(epoch from coalesce(r.completed_at, now()) - r.started_at - make_interval(secs => r.paused_ms / 1000.0)) * r.hours_factor) / 3600.0)::float8
                            from runs r join conversations c on c.id = r.conversation_id
                           where r.workspace_id = g.workspace_id and r.started_at >= date_trunc('month', now()) and c.group_id = g.id), 0)::float8 as used,
                exists (select 1 from approvals a where a.group_id = g.id and a.kind = 'budget' and a.state = 'open') as waiting
           from groups g left join group_budgets b on b.group_id = g.id left join users u on u.id = g.lead_id
          where g.workspace_id = $1 order by lower(g.name)",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let budgets: Vec<Value> = budgets
        .iter()
        .map(|r| {
            Ok::<_, AppError>(json!({
                "group": r.try_get::<Uuid, _>("id")?, "name": r.try_get::<String, _>("name")?, "colour": r.try_get::<String, _>("colour")?,
                "leadId": r.try_get::<Option<Uuid>, _>("lead_id")?, "lead": r.try_get::<Option<String>, _>("lead")?,
                "budget": r.try_get::<Option<i32>, _>("hours")?, "alerts": r.try_get::<Option<Vec<i32>>, _>("alerts")?, "rule": r.try_get::<Option<String>, _>("at_budget")?,
                "granted": r.try_get::<i64, _>("granted")?, "used": (r.try_get::<f64, _>("used")? * 10.0).round() / 10.0, "waiting": r.try_get::<bool, _>("waiting")?,
            }))
        })
        .collect::<AppResult<_>>()?;
    let invoices = sqlx::query("select id, number, period, issued_on, seats, seat_cents, extra_hours::float8 as extra_hours, extra_cents, total_cents, status from invoices where workspace_id = $1 order by period desc limit 24")
        .bind(ws)
        .fetch_all(&state.db)
        .await?;
    let invoices: Vec<Value> = invoices.iter().map(invoice_json).collect::<AppResult<_>>()?;
    let history = sqlx::query(
        "select date_trunc('month', started_at)::date as month, (sum(extract(epoch from coalesce(completed_at, now()) - started_at - make_interval(secs => paused_ms / 1000.0)) * hours_factor) / 3600.0)::float8 as hours
           from runs where workspace_id = $1 and started_at >= date_trunc('month', now()) - interval '3 months' group by 1 order by 1",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let history: Vec<Value> = history
        .iter()
        .map(|r| {
            let h: f64 = r.try_get::<Option<f64>, _>("hours")?.unwrap_or(0.0);
            let (xh, xc) = extra(h, pool, cap);
            Ok::<_, AppError>(json!({ "month": r.try_get::<NaiveDate, _>("month")?, "hours": h.round(), "extraHours": xh.round(), "extra": (xc * 100.0).round() / 100.0 }))
        })
        .collect::<AppResult<_>>()?;
    let renews = next_month(today);
    Ok(Json(json!({
        "workspace": w.try_get::<String, _>("name")?,
        "plan": w.try_get::<String, _>("plan")?,
        "interval": if yearly { "year" } else { "month" },
        "price": price, "priceMonthly": SEAT_MONTHLY, "priceYearly": SEAT_YEARLY,
        "seats": seats, "invited": invited,
        "hoursPerSeat": HOURS_PER_SEAT, "pool": pool, "used": (used * 10.0).round() / 10.0, "pace": pace.round(),
        "today": today.day(), "daysInMonth": dim as u32, "renews": renews,
        "extraPerHour": EXTRA_PER_HOUR, "cap": cap, "poolAlerts": pool_alerts(&state.db, ws).await?, "extraHours": extra_h.round(), "extra": (extra_cost * 100.0).round() / 100.0,
        "upcoming": { "date": renews, "period": month_start(today), "seats": seats, "seatTotal": seats * price, "extra": (extra_cost * 100.0).round() / 100.0, "total": seats as f64 * price as f64 + extra_cost },
        "budgets": budgets,
        "invoices": invoices,
        "extraHistory": history,
        "payment": super::checkout::status(&state, ws).await?,
    })))
}

fn invoice_json(r: &sqlx::postgres::PgRow) -> AppResult<Value> {
    Ok(json!({
        "id": r.try_get::<Uuid, _>("id")?, "number": r.try_get::<String, _>("number")?, "period": r.try_get::<NaiveDate, _>("period")?,
        "issuedOn": r.try_get::<NaiveDate, _>("issued_on")?, "seats": r.try_get::<i32, _>("seats")?, "seatCents": r.try_get::<i32, _>("seat_cents")?,
        "extraHours": r.try_get::<f64, _>("extra_hours")?, "extraCents": r.try_get::<i32, _>("extra_cents")?, "totalCents": r.try_get::<i32, _>("total_cents")?,
        "status": r.try_get::<String, _>("status")?,
    }))
}

#[derive(Deserialize)]
pub struct ByQuery {
    #[serde(default)]
    by: Option<String>,
}

/// GET /workspaces/{id}/billing/usage/daily?by=group|person|repo: hours per
/// day this month for each series, and each series' month total and tasks.
pub async fn daily(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(q): Query<ByQuery>) -> AppResult<Json<Value>> {
    reader(&state, &headers, ws).await?;
    let by = q.by.as_deref().unwrap_or("group");
    let key = match by {
        "person" => "coalesce(nullif(u.display_name, ''), u.email)",
        "repo" => "coalesce(nullif(c.repo, ''), 'No repository')",
        _ => "coalesce(g.name, 'No group')",
    };
    // `key` is one of the three fixed expressions above.
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select {key} as series, extract(day from r.started_at)::int as day,
                (sum(extract(epoch from coalesce(r.completed_at, now()) - r.started_at - make_interval(secs => r.paused_ms / 1000.0)) * r.hours_factor) / 3600.0)::float8 as hours,
                count(distinct r.conversation_id) as tasks
           from runs r join conversations c on c.id = r.conversation_id join users u on u.id = r.user_id left join groups g on g.id = c.group_id
          where r.workspace_id = $1 and r.started_at >= date_trunc('month', now())
          group by 1, 2 order by 1, 2"
    )))
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let mut series: BTreeMap<String, (Vec<f64>, f64, i64)> = BTreeMap::new();
    let dim = days_in_month(Utc::now().date_naive()) as usize;
    for r in rows {
        let name: String = r.try_get("series")?;
        let day: i32 = r.try_get("day")?;
        let h: f64 = r.try_get::<Option<f64>, _>("hours")?.unwrap_or(0.0);
        let e = series.entry(name).or_insert_with(|| (vec![0.0; dim], 0.0, 0));
        if let Some(slot) = e.0.get_mut((day - 1).max(0) as usize) {
            *slot += h;
        }
        e.1 += h;
        e.2 += r.try_get::<i64, _>("tasks")?;
    }
    let mut out: Vec<(String, Vec<f64>, f64, i64)> = series.into_iter().map(|(k, (d, t, n))| (k, d, t, n)).collect();
    out.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal));
    Ok(Json(json!({
        "by": by,
        "days": dim,
        "today": Utc::now().day(),
        "series": out.iter().map(|(name, days, total, tasks)| json!({ "name": name, "days": days.iter().map(|h| (h * 10.0).round() / 10.0).collect::<Vec<_>>(), "hours": (total * 10.0).round() / 10.0, "tasks": tasks })).collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetBody {
    hours: i32,
    #[serde(default)]
    alerts: Vec<i32>,
    at_budget: String,
}

/// The checks the budget dialog makes.
pub fn check_budget(hours: i32, pool: i64, alerts: &[i32], rule: &str) -> Result<(), String> {
    if hours < 50 {
        return Err("Set at least 50 hours. To stop a group's tasks entirely, use Policies.".into());
    }
    if hours as i64 > pool.max(HOURS_PER_SEAT) * 2 {
        return Err(format!("That's more than twice the whole pool. Use {} hours or less.", pool.max(HOURS_PER_SEAT) * 2));
    }
    if alerts.iter().any(|a| !matches!(a, 50 | 80 | 100)) {
        return Err("Alerts are at 50%, 80% or 100%.".into());
    }
    if !matches!(rule, "ask" | "keep" | "pause") {
        return Err("Pick what happens at the budget.".into());
    }
    Ok(())
}

/// PUT /workspaces/{id}/billing/budgets/{group}
pub async fn set_budget(State(state): State<AppState>, headers: HeaderMap, Path((ws, gid)): Path<(Uuid, Uuid)>, Json(b): Json<BudgetBody>) -> AppResult<Json<Value>> {
    let (auth, _) = manager(&state, &headers, ws).await?;
    let name: String = sqlx::query_scalar("select name from groups where id = $1 and workspace_id = $2").bind(gid).bind(ws).fetch_optional(&state.db).await?.ok_or_else(|| AppError::NotFound("no such group".into()))?;
    let pool = seats(&state.db, ws).await? * HOURS_PER_SEAT;
    let mut alerts = b.alerts.clone();
    alerts.sort();
    alerts.dedup();
    check_budget(b.hours, pool, &alerts, &b.at_budget).map_err(AppError::BadRequest)?;
    let before = sqlx::query("select hours, alerts, at_budget from group_budgets where group_id = $1").bind(gid).fetch_optional(&state.db).await?;
    let before = match before {
        Some(r) => json!({ "hours": r.try_get::<i32, _>("hours")?, "alerts": r.try_get::<Vec<i32>, _>("alerts")?, "rule": r.try_get::<String, _>("at_budget")? }),
        None => Value::Null,
    };
    sqlx::query(
        "insert into group_budgets (group_id, workspace_id, hours, alerts, at_budget, updated_by) values ($1, $2, $3, $4, $5, $6)
         on conflict (group_id) do update set hours = excluded.hours, alerts = excluded.alerts, at_budget = excluded.at_budget, updated_by = excluded.updated_by, updated_at = now()",
    )
    .bind(gid)
    .bind(ws)
    .bind(b.hours)
    .bind(&alerts)
    .bind(&b.at_budget)
    .bind(auth.user_id)
    .execute(&state.db)
    .await?;
    // A new budget clears this month's grants for the group.
    sqlx::query("delete from budget_grants where group_id = $1 and month = date_trunc('month', now())::date").bind(gid).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "billing.budget_set").workspace(ws).target("group", gid, Some(&name)).before(before).after(json!({ "hours": b.hours, "alerts": alerts, "rule": b.at_budget })).req(&headers)).await?;
    super::run_gate::slot_freed();
    Ok(Json(json!({ "ok": true })))
}

pub async fn clear_budget(State(state): State<AppState>, headers: HeaderMap, Path((ws, gid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _) = manager(&state, &headers, ws).await?;
    sqlx::query("delete from group_budgets where group_id = $1 and workspace_id = $2").bind(gid).bind(ws).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "billing.budget_removed").workspace(ws).target("group", gid, None).req(&headers)).await?;
    super::run_gate::slot_freed();
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct GrantBody {
    hours: i32,
}

/// POST /workspaces/{id}/billing/budgets/{group}/grants {hours}: more hours
/// for the rest of the month; a task waiting on the budget starts.
pub async fn grant(State(state): State<AppState>, headers: HeaderMap, Path((ws, gid)): Path<(Uuid, Uuid)>, Json(b): Json<GrantBody>) -> AppResult<Json<Value>> {
    let (auth, _) = manager(&state, &headers, ws).await?;
    if !(1..=10_000).contains(&b.hours) {
        return Err(AppError::BadRequest("Give between 1 and 10,000 hours.".into()));
    }
    let name: String = sqlx::query_scalar("select name from groups where id = $1 and workspace_id = $2").bind(gid).bind(ws).fetch_optional(&state.db).await?.ok_or_else(|| AppError::NotFound("no such group".into()))?;
    grant_hours(&state, ws, gid, b.hours, auth.user_id).await?;
    // The admins' requests for this group are answered.
    sqlx::query("update approvals set state = 'approved', decided_by = $2, decided_at = now() where group_id = $1 and kind = 'budget' and state = 'open'").bind(gid).bind(auth.user_id).execute(&state.db).await?;
    sqlx::query("update inbox_items set state = 'done', answered_with = 'Approve', answered_at = now() where approval_id in (select id from approvals where group_id = $1 and kind = 'budget') and state <> 'done'").bind(gid).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "billing.hours_granted").workspace(ws).target("group", gid, Some(&name)).after(json!({ "hours": b.hours })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct CapBody {
    dollars: i64,
}

/// Whether the workspace emails at 80% and 100% of its included hours.
async fn pool_alerts(db: &sqlx::PgPool, ws: Uuid) -> AppResult<bool> {
    let v: Option<bool> = sqlx::query_scalar("select pool_alerts from billing_settings where workspace_id = $1").bind(ws).fetch_optional(db).await?;
    Ok(v.unwrap_or(true))
}

#[derive(Deserialize)]
pub struct AlertsBody {
    on: bool,
}

/// PUT /workspaces/{id}/billing/alerts {on}: emails at 80% and 100% of the
/// included hours, to the admins and billing contacts.
pub async fn set_pool_alerts(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<AlertsBody>) -> AppResult<Json<Value>> {
    let (auth, m) = reader(&state, &headers, ws).await?;
    m.require(Perm::BillingManage)?;
    let before = pool_alerts(&state.db, ws).await?;
    sqlx::query("insert into billing_settings (workspace_id, pool_alerts, updated_by) values ($1, $2, $3) on conflict (workspace_id) do update set pool_alerts = excluded.pool_alerts, updated_by = excluded.updated_by, updated_at = now()")
        .bind(ws)
        .bind(b.on)
        .bind(auth.user_id)
        .execute(&state.db)
        .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "billing.alerts_set").workspace(ws).before(json!({ "on": before })).after(json!({ "on": b.on })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "on": b.on })))
}

/// PUT /workspaces/{id}/billing/cap {dollars}: the most extra hours may cost
/// a month; 0 pauses new tasks once the included hours are used.
pub async fn set_cap(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<CapBody>) -> AppResult<Json<Value>> {
    let (auth, m) = reader(&state, &headers, ws).await?;
    m.require(Perm::BillingManage)?;
    if !(0..=1_000_000).contains(&b.dollars) {
        return Err(AppError::BadRequest("Enter a dollar amount, or 0 to never pay for extra hours.".into()));
    }
    let before = cap_dollars(&state.db, ws).await?;
    sqlx::query("insert into billing_settings (workspace_id, cap_dollars, updated_by) values ($1, $2, $3) on conflict (workspace_id) do update set cap_dollars = excluded.cap_dollars, updated_by = excluded.updated_by, updated_at = now()")
        .bind(ws)
        .bind(b.dollars as i32)
        .bind(auth.user_id)
        .execute(&state.db)
        .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "billing.cap_set").workspace(ws).before(json!({ "dollars": before })).after(json!({ "dollars": b.dollars })).req(&headers)).await?;
    super::run_gate::slot_freed();
    Ok(Json(json!({ "ok": true, "dollars": b.dollars })))
}

/// GET /workspaces/{id}/billing/details
pub async fn details(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    reader(&state, &headers, ws).await?;
    Ok(Json(details_json(&state, ws).await?))
}

async fn details_json(state: &AppState, ws: Uuid) -> AppResult<Value> {
    let r = sqlx::query("select contacts, legal_name, country, address, tax_id, po_number from billing_settings where workspace_id = $1").bind(ws).fetch_optional(&state.db).await?;
    let owner: Option<String> = sqlx::query_scalar("select u.email from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.role = 'owner' limit 1").bind(ws).fetch_optional(&state.db).await?;
    Ok(match r {
        Some(r) => json!({
            "contacts": r.try_get::<Vec<String>, _>("contacts")?, "legalName": r.try_get::<Option<String>, _>("legal_name")?, "country": r.try_get::<Option<String>, _>("country")?,
            "address": r.try_get::<Option<String>, _>("address")?, "taxId": r.try_get::<Option<String>, _>("tax_id")?, "poNumber": r.try_get::<Option<String>, _>("po_number")?, "owner": owner,
        }),
        None => json!({ "contacts": owner.iter().collect::<Vec<_>>(), "legalName": null, "country": null, "address": null, "taxId": null, "poNumber": null, "owner": owner }),
    })
}

/// The tax ID formats the page checks, per country.
pub fn check_tax_id(country: &str, id: &str) -> Result<(), &'static str> {
    let re = |p: &str| regex::Regex::new(p).expect("tax id pattern").is_match(id);
    let (ok, err) = match country {
        "India" => (re(r"^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$"), "A GSTIN has 15 characters, like 29ABCDE1234F1Z5."),
        "Singapore" => (re(r"^([MT]\d{8}[A-Z]|\d{9}[A-Z])$"), "Use the format M90312345A or 201912345K."),
        "Germany" => (re(r"^DE\d{9}$"), "A German VAT ID is DE and 9 digits."),
        "United States" => (re(r"^(\d{2}-\d{7})?$"), "Use the format 12-3456789, or leave it empty."),
        "Kenya" => (re(r"^[A-Z]\d{9}[A-Z]$"), "A KRA PIN looks like P051234567Q."),
        "United Arab Emirates" => (re(r"^\d{15}$"), "A TRN has 15 digits."),
        "New Zealand" => (re(r"^\d{2,3}-?\d{3}-?\d{3}$"), "A GST number has 8 or 9 digits, like 123-456-789."),
        _ => (false, "Pick a country."),
    };
    if ok { Ok(()) } else { Err(err) }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetailsBody {
    contacts: Vec<String>,
    legal_name: String,
    country: String,
    /// Left out by Settings → Billing, whose short form has no address: the
    /// stored one stays, and the tax ID is optional there.
    #[serde(default)]
    address: Option<String>,
    #[serde(default)]
    tax_id: String,
    #[serde(default)]
    po_number: String,
}

/// PUT /workspaces/{id}/billing/details: contacts (up to 6), legal name,
/// country, address, tax ID and purchase order number.
pub async fn set_details(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<DetailsBody>) -> AppResult<Json<Value>> {
    // A personal workspace has invoices too, so its owner can say who they are for.
    let (auth, _) = reader(&state, &headers, ws).await?;
    let email = regex::Regex::new(r"^[^\s@]+@[^\s@]+\.[a-z]{2,}$").expect("email pattern");
    let mut contacts: Vec<String> = Vec::new();
    for c in &b.contacts {
        let c = c.trim().to_ascii_lowercase();
        if !email.is_match(&c) {
            return Err(AppError::BadRequest("Enter an email address like name@kirana.example.".into()));
        }
        if contacts.contains(&c) {
            return Err(AppError::BadRequest("Already on the list.".into()));
        }
        contacts.push(c);
    }
    if contacts.is_empty() {
        return Err(AppError::BadRequest("Keep at least one billing contact.".into()));
    }
    if contacts.len() > 6 {
        return Err(AppError::BadRequest("Up to 6 contacts. Use a shared address like finance@ for more people.".into()));
    }
    if b.legal_name.trim().chars().count() <= 2 {
        return Err(AppError::BadRequest("Enter the name on your company registration.".into()));
    }
    if b.address.as_deref().is_some_and(|a| a.trim().chars().count() <= 8) {
        return Err(AppError::BadRequest("Enter the address that should appear on invoices.".into()));
    }
    let tax = b.tax_id.trim().to_ascii_uppercase();
    if !(tax.is_empty() && b.address.is_none()) {
        check_tax_id(&b.country, &tax).map_err(|e| AppError::BadRequest(e.into()))?;
    }
    let before = details_json(&state, ws).await?;
    let address = match &b.address {
        Some(a) => a.trim().to_owned(),
        None => before.get("address").and_then(Value::as_str).unwrap_or_default().to_owned(),
    };
    sqlx::query(
        "insert into billing_settings (workspace_id, contacts, legal_name, country, address, tax_id, po_number, updated_by) values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (workspace_id) do update set contacts = excluded.contacts, legal_name = excluded.legal_name, country = excluded.country, address = excluded.address,
                tax_id = excluded.tax_id, po_number = excluded.po_number, updated_by = excluded.updated_by, updated_at = now()",
    )
    .bind(ws)
    .bind(&contacts)
    .bind(b.legal_name.trim())
    .bind(&b.country)
    .bind(Some(address).filter(|a| !a.is_empty()))
    .bind(Some(tax).filter(|t| !t.is_empty()))
    .bind(Some(b.po_number.trim().to_owned()).filter(|p| !p.is_empty()))
    .bind(auth.user_id)
    .execute(&state.db)
    .await?;
    let after = details_json(&state, ws).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "billing.details_changed").workspace(ws).before(before).after(after.clone()).req(&headers)).await?;
    Ok(Json(after))
}

/// GET /workspaces/{id}/billing/invoices/{iid}: an invoice's lines.
pub async fn invoice(State(state): State<AppState>, headers: HeaderMap, Path((ws, iid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    reader(&state, &headers, ws).await?;
    let r = sqlx::query("select id, number, period, issued_on, seats, seat_cents, extra_hours::float8 as extra_hours, extra_cents, total_cents, status, legal_name, tax_id, po_number from invoices where id = $1 and workspace_id = $2")
        .bind(iid)
        .bind(ws)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such invoice".into()))?;
    let mut v = invoice_json(&r)?;
    v["legalName"] = json!(r.try_get::<Option<String>, _>("legal_name")?);
    v["taxId"] = json!(r.try_get::<Option<String>, _>("tax_id")?);
    v["poNumber"] = json!(r.try_get::<Option<String>, _>("po_number")?);
    v["lines"] = json!([
        { "what": "Seats", "qty": r.try_get::<i32, _>("seats")?, "cents": r.try_get::<i32, _>("seat_cents")? },
        { "what": "Extra hours", "qty": r.try_get::<f64, _>("extra_hours")?, "cents": r.try_get::<i32, _>("extra_cents")? },
    ]);
    Ok(Json(v))
}

// ---------------------------------------------------------------------------
// Jobs: invoices when a month closes, and alerts
// ---------------------------------------------------------------------------

/// Builds last month's invoice for each team workspace that has none.
pub async fn close_month(state: &AppState) -> AppResult<usize> {
    let today = Utc::now().date_naive();
    let period = month_start(month_start(today) - chrono::Duration::days(1));
    let rows = sqlx::query(
        "select w.id, w.kind, w.billing_period, s.legal_name, s.tax_id, s.po_number, coalesce(s.cap_dollars, 500) as cap,
                -- Seats paid at PayPal, or free with a coupon, aren't billed again here.
                (w.plan_until is not null or w.plan in ('trial', 'free')
                 or exists (select 1 from plan_subscriptions p where p.workspace_id = w.id and p.status <> 'pending' and coalesce(p.paid_until, p.updated_at) >= $1)) as paid
           from workspaces w left join billing_settings s on s.workspace_id = w.id
          where (w.kind = 'team' or w.plan = 'pro') and w.created_at < $1::date + interval '1 month'
            and not exists (select 1 from invoices i where i.workspace_id = w.id and i.period = $1)",
    )
    .bind(period)
    .fetch_all(&state.db)
    .await?;
    let mut n = 0;
    for r in rows {
        let ws: Uuid = r.try_get("id")?;
        let seats: i64 = sqlx::query_scalar(
            "select count(*) from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.status = 'active' and not u.is_service and m.joined_at < $2::date + interval '1 month'",
        )
        .bind(ws)
        .bind(period)
        .fetch_one(&state.db)
        .await?;
        let used: Option<f64> = sqlx::query_scalar(
            "select (sum(extract(epoch from coalesce(completed_at, now()) - started_at - make_interval(secs => paused_ms / 1000.0)) * hours_factor) / 3600.0)::float8 from runs where workspace_id = $1 and started_at >= $2::date and started_at < $2::date + interval '1 month'",
        )
        .bind(ws)
        .bind(period)
        .fetch_one(&state.db)
        .await?;
        let price = if r.try_get::<Option<String>, _>("billing_period")?.as_deref() == Some("yearly") { SEAT_YEARLY } else { SEAT_MONTHLY };
        let (team, paid): (bool, bool) = (r.try_get::<String, _>("kind")? == "team", r.try_get("paid")?);
        let (xh, xc) = if team {
            extra(used.unwrap_or(0.0), seats * HOURS_PER_SEAT, r.try_get::<i32, _>("cap")? as i64)
        } else {
            let h = (used.unwrap_or(0.0) - super::plans::Plan::Pro.hours().map_or(0, |h| h.0) as f64).max(0.0);
            (h, (h * super::checkout::PRO_PER_HOUR).min(super::checkout::PRO_CAP as f64))
        };
        let seat_cents = if team && !paid { (seats * price * 100) as i32 } else { 0 };
        let extra_cents = (xc * 100.0).round() as i32;
        if seat_cents + extra_cents == 0 {
            continue;
        }
        let count: i64 = sqlx::query_scalar("select count(*) from invoices where workspace_id = $1").bind(ws).fetch_one(&state.db).await?;
        // The id's tail: a v7 id starts with the time, so workspaces made the same day share their head.
        let id = ws.simple().to_string();
        let number = format!("INV-{}-{}-{:04}", period.year(), &id[id.len() - 6..], count + 1);
        sqlx::query(
            "insert into invoices (id, workspace_id, number, period, issued_on, seats, seat_cents, extra_hours, extra_cents, total_cents, legal_name, tax_id, po_number)
             values ($1, $2, $3, $4, $5, $6, $7, $8::float8::numeric, $9, $10, $11, $12, $13) on conflict (workspace_id, period) do nothing",
        )
        .bind(Uuid::now_v7())
        .bind(ws)
        .bind(number)
        .bind(period)
        .bind(next_month(period))
        .bind(seats as i32)
        .bind(seat_cents)
        .bind((xh * 100.0).round() / 100.0)
        .bind(extra_cents)
        .bind(seat_cents + extra_cents)
        .bind(r.try_get::<Option<String>, _>("legal_name")?)
        .bind(r.try_get::<Option<String>, _>("tax_id")?)
        .bind(r.try_get::<Option<String>, _>("po_number")?)
        .execute(&state.db)
        .await?;
        n += 1;
    }
    Ok(n)
}

/// Marks an alert sent; false when it was sent already this month.
async fn first_time(state: &AppState, ws: Uuid, subject: &str, threshold: i32) -> AppResult<bool> {
    let r = sqlx::query("insert into budget_alerts (workspace_id, subject, month, threshold) values ($1, $2, date_trunc('month', now())::date, $3) on conflict do nothing")
        .bind(ws)
        .bind(subject)
        .bind(threshold)
        .execute(&state.db)
        .await?;
    Ok(r.rows_affected() == 1)
}

/// Tells people by email and inbox.
async fn tell(state: &AppState, ws: Uuid, people: &[(Uuid, String)], extra_emails: &[String], subject: &str, body: &str) {
    let link = format!("{}/admin/billing", state.config.web_origin);
    let mut sent: Vec<String> = Vec::new();
    for (id, email) in people {
        let _ = super::board::notify(state, ws, *id, "alert", None, None, body, json!([{ "label": "See billing", "say": null, "to": "/admin/billing" }])).await;
        sent.push(email.to_ascii_lowercase());
    }
    for e in people.iter().map(|p| p.1.clone()).chain(extra_emails.iter().cloned()) {
        let lower = e.to_ascii_lowercase();
        if extra_emails.contains(&e) && sent.contains(&lower) {
            continue;
        }
        let _ = state.mailer.send(&state.db, crate::email::simple("budget_alert", &e, subject.to_owned(), &[body.to_owned()], ("See billing", &link), Some(ws))).await;
    }
}

/// Sends the month's budget, cap and key-budget alerts not sent yet.
pub async fn alerts(state: &AppState) -> AppResult<()> {
    // Groups at their thresholds.
    let rows = sqlx::query(
        "select b.workspace_id, b.group_id, b.hours, b.alerts, g.name, g.lead_id,
                coalesce((select sum(hours) from budget_grants where group_id = b.group_id and month = date_trunc('month', now())::date), 0)::int8 as granted
           from group_budgets b join groups g on g.id = b.group_id",
    )
    .fetch_all(&state.db)
    .await?;
    let mut admins_cache: HashMap<Uuid, Vec<(Uuid, String)>> = HashMap::new();
    for r in rows {
        let ws: Uuid = r.try_get("workspace_id")?;
        let group: Uuid = r.try_get("group_id")?;
        let limit = r.try_get::<i32, _>("hours")? as f64 + r.try_get::<i64, _>("granted")? as f64;
        let used = group_hours(&state.db, ws, group).await?;
        let pct = if limit > 0.0 { used * 100.0 / limit } else { 0.0 };
        let mut alerts: Vec<i32> = r.try_get("alerts")?;
        alerts.sort();
        let Some(hit) = alerts.into_iter().rev().find(|a| pct >= *a as f64) else { continue };
        if !first_time(state, ws, &group.to_string(), hit).await? {
            continue;
        }
        let name: String = r.try_get("name")?;
        let lead: Option<Uuid> = r.try_get("lead_id")?;
        let mut people = admins(state, ws, &mut admins_cache).await?;
        if let Some(l) = lead {
            if !people.iter().any(|p| p.0 == l) {
                if let Some(e) = sqlx::query_scalar::<_, String>("select email from users where id = $1").bind(l).fetch_optional(&state.db).await? {
                    people.push((l, e));
                }
            }
        }
        let body = format!("{name} has used {used:.0} of its {limit:.0} hours this month ({hit}%).");
        tell(state, ws, &people, &contacts(state, ws).await?, &format!("{name} is at {hit}% of its budget"), &body).await;
    }
    // Included hours at 80% and 100% (admins and billing contacts, unless
    // turned off), then extra hours against the cap: owners at 50% and 100%.
    let spaces: Vec<Uuid> = sqlx::query_scalar(
        "select w.id from workspaces w where w.kind = 'team'
            or exists (select 1 from runs r where r.workspace_id = w.id and r.started_at >= date_trunc('month', now()))",
    )
    .fetch_all(&state.db)
    .await?;
    for ws in spaces {
        let seats = seats(&state.db, ws).await?;
        let used = workspace_hours(&state.db, ws).await?;
        let pool = seats * HOURS_PER_SEAT;
        if pool > 0 && pool_alerts(&state.db, ws).await? {
            let pct = used * 100.0 / pool as f64;
            let hit = if pct >= 100.0 { Some(100) } else if pct >= 80.0 { Some(80) } else { None };
            if let Some(hit) = hit {
                if first_time(state, ws, "pool", hit).await? {
                    let people = admins(state, ws, &mut admins_cache).await?;
                    let body = if hit == 100 {
                        format!("The workspace has used all {pool} included hours this month. What happens next follows the limits under Plan and usage.")
                    } else {
                        format!("The workspace has used {used:.0} of its {pool} included hours this month ({hit}%).")
                    };
                    tell(state, ws, &people, &contacts(state, ws).await?, &format!("You've used {hit}% of this month's hours"), &body).await;
                }
            }
        }
        let cap = cap_dollars(&state.db, ws).await?;
        if cap == 0 {
            continue;
        }
        let (_, cost) = extra(used, seats * HOURS_PER_SEAT, cap);
        let pct = cost * 100.0 / cap as f64;
        let hit = if pct >= 100.0 { 100 } else if pct >= 50.0 { 50 } else { continue };
        if !first_time(state, ws, "cap", hit).await? {
            continue;
        }
        let owners: Vec<(Uuid, String)> = sqlx::query("select u.id, u.email from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.role = 'owner' and m.status = 'active'")
            .bind(ws)
            .fetch_all(&state.db)
            .await?
            .iter()
            .filter_map(|r| Some((r.try_get("id").ok()?, r.try_get("email").ok()?)))
            .collect();
        let body = if hit == 100 { format!("Extra hours reached the ${cap} cap. New tasks wait until the 1st.") } else { format!("Extra hours are at half the ${cap} cap this month.") };
        tell(state, ws, &owners, &contacts(state, ws).await?, "Extra hours and your cap", &body).await;
    }
    // Company keys at the rules' warn-at share of their budget.
    let keys = sqlx::query(
        "select k.id, k.workspace_id, k.label, k.budget_cents, coalesce(r.warn_at, 80) as warn_at,
                (select sum(cost_micros) from provider_requests p where p.key_id = k.id and p.created_at >= date_trunc('month', now()))::int8 as spent
           from company_provider_keys k left join company_provider_rules r on r.workspace_id = k.workspace_id
          where k.deleted_at is null and k.state <> 'retired' and k.budget_cents is not null and k.budget_cents > 0",
    )
    .fetch_all(&state.db)
    .await?;
    for k in keys {
        let ws: Uuid = k.try_get("workspace_id")?;
        let budget = k.try_get::<i64, _>("budget_cents")? as f64 * 10_000.0;
        let spent = k.try_get::<Option<i64>, _>("spent")?.unwrap_or(0) as f64;
        let pct = spent * 100.0 / budget;
        let warn: i32 = k.try_get("warn_at")?;
        let hit = if pct >= 100.0 { 100 } else if pct >= warn as f64 { warn } else { continue };
        let id: Uuid = k.try_get("id")?;
        if !first_time(state, ws, &format!("key:{id}"), hit).await? {
            continue;
        }
        let label: String = k.try_get("label")?;
        let people = admins(state, ws, &mut admins_cache).await?;
        let body = format!("The company key {label} has used {pct:.0}% of its monthly budget.");
        tell(state, ws, &people, &[], &format!("{label} is at {hit}% of its budget"), &body).await;
    }
    Ok(())
}

async fn admins(state: &AppState, ws: Uuid, cache: &mut HashMap<Uuid, Vec<(Uuid, String)>>) -> AppResult<Vec<(Uuid, String)>> {
    if let Some(v) = cache.get(&ws) {
        return Ok(v.clone());
    }
    let v: Vec<(Uuid, String)> = sqlx::query("select u.id, u.email from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.status = 'active' and m.role in ('owner', 'admin')")
        .bind(ws)
        .fetch_all(&state.db)
        .await?
        .iter()
        .filter_map(|r| Some((r.try_get("id").ok()?, r.try_get("email").ok()?)))
        .collect();
    cache.insert(ws, v.clone());
    Ok(v)
}

async fn contacts(state: &AppState, ws: Uuid) -> AppResult<Vec<String>> {
    let v: Option<Vec<String>> = sqlx::query_scalar("select contacts from billing_settings where workspace_id = $1").bind(ws).fetch_optional(&state.db).await?;
    Ok(v.unwrap_or_default())
}

pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(600));
        loop {
            tick.tick().await;
            if let Err(err) = alerts(&state).await {
                tracing::warn!("budget alerts failed: {err}");
            }
            match close_month(&state).await {
                Ok(0) => {}
                Ok(n) => tracing::info!(invoices = n, "built last month's invoices"),
                Err(err) => tracing::warn!("building invoices failed: {err}"),
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extra_hours_stop_at_the_cap() {
        assert_eq!(extra(100.0, 250, 500), (0.0, 0.0));
        assert_eq!(extra(350.0, 250, 500), (100.0, 25.0));
        assert_eq!(extra(10_250.0, 250, 500).1, 500.0);
        assert_eq!(extra(300.0, 250, 0).1, 0.0);
    }

    #[test]
    fn budgets_and_tax_ids_are_checked() {
        assert!(check_budget(40, 12_000, &[80], "ask").unwrap_err().contains("at least 50"));
        assert!(check_budget(30_000, 12_000, &[80], "ask").unwrap_err().contains("twice"));
        assert!(check_budget(2600, 12_000, &[60], "ask").is_err());
        assert!(check_budget(2600, 12_000, &[50, 80, 100], "keep").is_ok());
        assert!(check_tax_id("India", "29ABCDE1234F1Z5").is_ok());
        assert!(check_tax_id("India", "29ABCDE1234F1Z").is_err());
        assert!(check_tax_id("United States", "").is_ok());
        assert!(check_tax_id("Germany", "DE123456789").is_ok());
        assert!(check_tax_id("Kenya", "P051234567Q").is_ok());
    }

    #[test]
    fn months() {
        let d = NaiveDate::from_ymd_opt(2026, 12, 25).unwrap();
        assert_eq!(days_in_month(d), 31);
        assert_eq!(next_month(d), NaiveDate::from_ymd_opt(2027, 1, 1).unwrap());
        assert_eq!(days_in_month(NaiveDate::from_ymd_opt(2028, 2, 3).unwrap()), 29);
    }
}

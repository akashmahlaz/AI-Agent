//! Billing of a workspace (org-billing.html → /admin/billing): its credits by
//! person, group and repository, and a budget for each group with a rule for
//! what happens at it (ask an admin, keep going on the pool, or pause new
//! tasks until the 1st), which the run gate checks when a task starts. Alerts
//! go out by email and to the inbox, once for each line that is crossed.
//!
//! What the workspace has in all is counted in `credits.rs`; plans and
//! payments are in `checkout.rs`. Use is paid before, never after, so there
//! are no new invoices; the ones from before stay to be read and paid.

use std::collections::{BTreeMap, HashMap};
use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::HeaderMap,
    routing::{get, post, put},
};
use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    credits,
    perm::{self, Kind, Member, Perm},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

/// Team plan: dollars a seat a month, monthly and yearly.
pub const SEAT_MONTHLY: i64 = 40;
pub const SEAT_YEARLY: i64 = 32;
/// Credits an admin's "Approve" adds for the month.
pub const APPROVE_CREDITS: i32 = 500;
/// The smallest budget a group can have.
const LEAST_BUDGET: i32 = 100;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/billing", get(summary))
        .route("/workspaces/{id}/billing/usage/daily", get(daily))
        .route("/workspaces/{id}/billing/budgets/{gid}", put(set_budget).delete(clear_budget))
        .route("/workspaces/{id}/billing/budgets/{gid}/grants", post(grant))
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

/// Credits a group's tasks used this month.
async fn group_credits(db: &sqlx::PgPool, ws: Uuid, group: Uuid) -> AppResult<f64> {
    let micros: i64 = sqlx::query_scalar(
        "select coalesce(sum(p.cost_micros), 0)::int8 from provider_requests p join runs r on r.id = p.run_id join conversations c on c.id = r.conversation_id
          where p.workspace_id = $1 and p.provider = 'lovecode' and p.counted and p.created_at >= date_trunc('month', now()) and c.group_id = $2",
    )
    .bind(ws)
    .bind(group)
    .fetch_one(db)
    .await?;
    Ok(credits::num(micros))
}

/// After a run of `group` ends: its credits this month against its budget
/// (plus what was granted this month), for the 80% and 100% notices. Does
/// nothing for a group with no budget.
pub async fn after_run(state: &AppState, ws: Uuid, group: Uuid) -> AppResult<()> {
    let limit: Option<i64> = sqlx::query_scalar(
        "select (b.credits + coalesce((select sum(credits) from budget_grants where group_id = b.group_id and month = date_trunc('month', now())::date), 0))::int8
           from group_budgets b where b.workspace_id = $1 and b.group_id = $2",
    )
    .bind(ws)
    .bind(group)
    .fetch_optional(&state.db)
    .await?;
    let Some(cap) = limit else { return Ok(()) };
    let used = group_credits(&state.db, ws, group).await?;
    crate::notify::budget_alert(state, ws, group, used as i64, cap).await.map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(())
}

/// Seats: active people (service accounts aren't seats).
pub async fn seats(db: &sqlx::PgPool, ws: Uuid) -> AppResult<i64> {
    Ok(sqlx::query_scalar("select count(*) from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.status = 'active' and not u.is_service")
        .bind(ws)
        .fetch_one(db)
        .await?)
}

/// The group's budget when a task starts. Some(reason): it waits.
pub async fn budget_gate(state: &AppState, ws: Uuid, group: Option<Uuid>, user: Uuid, conversation: Uuid) -> AppResult<Option<String>> {
    let Some(group) = group else { return Ok(None) };
    let b = sqlx::query(
        "select b.credits, b.at_budget, g.name,
                coalesce((select sum(credits) from budget_grants where group_id = b.group_id and month = date_trunc('month', now())::date), 0)::int8 as granted
           from group_budgets b join groups g on g.id = b.group_id where b.group_id = $1",
    )
    .bind(group)
    .fetch_optional(&state.db)
    .await?;
    let Some(b) = b else { return Ok(None) };
    let limit = b.try_get::<i32, _>("credits")? as f64 + b.try_get::<i64, _>("granted")? as f64;
    let gused = group_credits(&state.db, ws, group).await?;
    if gused < limit {
        return Ok(None);
    }
    let name: String = b.try_get("name")?;
    match b.try_get::<String, _>("at_budget")?.as_str() {
        "keep" => Ok(None),
        "pause" => Ok(Some(format!("{name} reached its {limit:.0}-credit budget. New tasks pause until the 1st."))),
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
                    .bind(format!("{APPROVE_CREDITS} more credits this month"))
                    .execute(&state.db)
                    .await?;
                let admins: Vec<Uuid> = sqlx::query_scalar("select user_id from workspace_members where workspace_id = $1 and status = 'active' and role in ('owner', 'admin')").bind(ws).fetch_all(&state.db).await?;
                let body = format!("{name} reached its {limit:.0}-credit budget. Its next task waits for a yes: approve {APPROVE_CREDITS} more credits this month?");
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
                    .bind(json!([{ "label": format!("Approve {APPROVE_CREDITS} credits"), "say": "Approve" }, { "label": "Decline", "say": "Decline" }]))
                    .bind(id)
                    .execute(&state.db)
                    .await?;
                    crate::live::publish_to(ws, a, "inbox.created", json!({ "id": item, "userId": a, "kind": "approval" }));
                }
            }
            Ok(Some(format!("{name} reached its {limit:.0}-credit budget. This task waits in the admins' inbox for a yes.")))
        }
    }
}

/// Adds credits to a group's budget this month (an approval or the page).
pub async fn grant_credits(state: &AppState, ws: Uuid, group: Uuid, credits: i32, by: Uuid) -> AppResult<()> {
    sqlx::query("insert into budget_grants (id, workspace_id, group_id, month, credits, granted_by) values ($1, $2, $3, date_trunc('month', now())::date, $4, $5)")
        .bind(Uuid::now_v7())
        .bind(ws)
        .bind(group)
        .bind(credits)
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

/// GET /workspaces/{id}/billing: plan, seats, credits, budgets, packs, and
/// the invoices from before.
pub async fn summary(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    reader(&state, &headers, ws).await?;
    let w = sqlx::query("select name, plan, billing_period, created_at from workspaces where id = $1").bind(ws).fetch_one(&state.db).await?;
    let seats = seats(&state.db, ws).await?;
    let invited: i64 = sqlx::query_scalar("select count(*) from workspace_invites where workspace_id = $1 and status = 'pending' and expires_at > now()").bind(ws).fetch_one(&state.db).await?;
    let today = Utc::now().date_naive();
    let yearly = w.try_get::<Option<String>, _>("billing_period")?.as_deref() == Some("yearly");
    let price = if yearly { SEAT_YEARLY } else { SEAT_MONTHLY };
    let budgets = sqlx::query(
        "select g.id, g.name, g.colour, g.lead_id, coalesce(nullif(l.display_name, ''), l.email) as lead, b.credits, b.alerts, b.at_budget,
                coalesce((select sum(credits) from budget_grants where group_id = g.id and month = date_trunc('month', now())::date), 0)::int8 as granted,
                coalesce(u.micros, 0)::int8 as used,
                exists (select 1 from approvals a where a.group_id = g.id and a.kind = 'budget' and a.state = 'open') as waiting
           from groups g left join group_budgets b on b.group_id = g.id left join users l on l.id = g.lead_id
                left join (select c.group_id, sum(p.cost_micros) as micros from provider_requests p join runs r on r.id = p.run_id join conversations c on c.id = r.conversation_id
                            where p.workspace_id = $1 and p.provider = 'lovecode' and p.counted and p.created_at >= date_trunc('month', now()) group by 1) u on u.group_id = g.id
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
                "budget": r.try_get::<Option<i32>, _>("credits")?, "alerts": r.try_get::<Option<Vec<i32>>, _>("alerts")?, "rule": r.try_get::<Option<String>, _>("at_budget")?,
                "granted": r.try_get::<i64, _>("granted")?, "used": credits::num(r.try_get("used")?), "waiting": r.try_get::<bool, _>("waiting")?,
            }))
        })
        .collect::<AppResult<_>>()?;
    let invoices = sqlx::query("select id, number, period, issued_on, seats, seat_cents, extra_hours::float8 as extra_hours, extra_cents, total_cents, status from invoices where workspace_id = $1 order by period desc limit 24")
        .bind(ws)
        .fetch_all(&state.db)
        .await?;
    let invoices: Vec<Value> = invoices.iter().map(invoice_json).collect::<AppResult<_>>()?;
    let history: Vec<(NaiveDate, i64)> = sqlx::query_as(
        "select date_trunc('month', created_at)::date, coalesce(sum(cost_micros), 0)::int8 from provider_requests
          where workspace_id = $1 and provider = 'lovecode' and counted and created_at >= date_trunc('month', now()) - interval '3 months' group by 1 order by 1",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let packs: Vec<Value> = sqlx::query("select kind, micros, left_micros, price_cents, note, expires_at, created_at from credit_packs where workspace_id = $1 and status = 'open' order by created_at desc limit 24")
        .bind(ws)
        .fetch_all(&state.db)
        .await?
        .iter()
        .map(|r| {
            Ok(json!({
                "kind": r.try_get::<String, _>("kind")?, "credits": credits::num(r.try_get("micros")?), "left": credits::num(r.try_get("left_micros")?),
                "cents": r.try_get::<i32, _>("price_cents")?, "note": r.try_get::<String, _>("note")?, "ends": r.try_get::<DateTime<Utc>, _>("expires_at")?, "at": r.try_get::<DateTime<Utc>, _>("created_at")?,
            }))
        })
        .collect::<Result<_, sqlx::Error>>()?;
    let payment = super::checkout::status(&state, ws).await?;
    // What the seats cost each month, when they are paid for at all.
    let paying = matches!(payment["status"].as_str(), Some("active" | "suspended"));
    let seats_month = if paying { payment["couponCents"].as_f64().or(payment["regularCents"].as_f64()).unwrap_or(0.0) / 100.0 / if payment["period"] == "yearly" { 12.0 } else { 1.0 } } else { 0.0 };
    Ok(Json(json!({
        "workspace": w.try_get::<String, _>("name")?,
        "plan": w.try_get::<String, _>("plan")?,
        "interval": if yearly || payment["period"] == "yearly" { "year" } else { "month" },
        "price": price, "priceMonthly": SEAT_MONTHLY, "priceYearly": SEAT_YEARLY,
        "seats": seats, "invited": invited,
        "creditsPerSeat": crate::agent::ours::allowance().team, "credits": credits::json(&state.db, ws).await?, "packs": packs,
        "today": today.day(), "daysInMonth": days_in_month(today), "poolAlerts": pool_alerts(&state.db, ws).await?,
        "seatsMonth": (seats_month * 100.0).round() / 100.0,
        "budgets": budgets,
        "invoices": invoices,
        "history": history.iter().map(|(m, n)| json!({ "month": m, "credits": credits::num(*n) })).collect::<Vec<_>>(),
        "payment": payment,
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

/// GET /workspaces/{id}/billing/usage/daily?by=group|person|repo: credits per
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
        "select coalesce({key}, 'Left') as series, extract(day from p.created_at)::int as day, coalesce(sum(p.cost_micros), 0)::int8 as micros, count(distinct r.conversation_id) as tasks
           from provider_requests p left join runs r on r.id = p.run_id left join conversations c on c.id = r.conversation_id left join users u on u.id = p.user_id left join groups g on g.id = c.group_id
          where p.workspace_id = $1 and p.provider = 'lovecode' and p.counted and p.created_at >= date_trunc('month', now())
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
        let h = r.try_get::<i64, _>("micros")? as f64 / credits::CREDIT as f64;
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
        "series": out.iter().map(|(name, days, total, tasks)| json!({ "name": name, "days": days.iter().map(|h| (h * 100.0).round() / 100.0).collect::<Vec<_>>(), "credits": (total * 100.0).round() / 100.0, "tasks": tasks })).collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetBody {
    credits: i32,
    #[serde(default)]
    alerts: Vec<i32>,
    at_budget: String,
}

/// The checks the budget dialog makes.
pub fn check_budget(credits: i32, pool: i64, alerts: &[i32], rule: &str) -> Result<(), String> {
    if credits < LEAST_BUDGET {
        return Err(format!("Set at least {LEAST_BUDGET} credits. To stop a group's tasks entirely, use Policies."));
    }
    if i64::from(credits) > pool * 2 {
        return Err(format!("That's more than twice the whole pool. Use {} credits or less.", pool * 2));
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
    let pool = crate::agent::ours::allowance().team * seats(&state.db, ws).await?.max(1);
    let mut alerts = b.alerts.clone();
    alerts.sort();
    alerts.dedup();
    check_budget(b.credits, pool, &alerts, &b.at_budget).map_err(AppError::BadRequest)?;
    let before = sqlx::query("select credits, alerts, at_budget from group_budgets where group_id = $1").bind(gid).fetch_optional(&state.db).await?;
    let before = match before {
        Some(r) => json!({ "credits": r.try_get::<i32, _>("credits")?, "alerts": r.try_get::<Vec<i32>, _>("alerts")?, "rule": r.try_get::<String, _>("at_budget")? }),
        None => Value::Null,
    };
    sqlx::query(
        "insert into group_budgets (group_id, workspace_id, credits, alerts, at_budget, updated_by) values ($1, $2, $3, $4, $5, $6)
         on conflict (group_id) do update set credits = excluded.credits, alerts = excluded.alerts, at_budget = excluded.at_budget, updated_by = excluded.updated_by, updated_at = now()",
    )
    .bind(gid)
    .bind(ws)
    .bind(b.credits)
    .bind(&alerts)
    .bind(&b.at_budget)
    .bind(auth.user_id)
    .execute(&state.db)
    .await?;
    // A new budget clears this month's grants for the group.
    sqlx::query("delete from budget_grants where group_id = $1 and month = date_trunc('month', now())::date").bind(gid).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "billing.budget_set").workspace(ws).target("group", gid, Some(&name)).before(before).after(json!({ "credits": b.credits, "alerts": alerts, "rule": b.at_budget })).req(&headers)).await?;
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
    credits: i32,
}

/// POST /workspaces/{id}/billing/budgets/{group}/grants {credits}: more credits
/// for the rest of the month; a task waiting on the budget starts.
pub async fn grant(State(state): State<AppState>, headers: HeaderMap, Path((ws, gid)): Path<(Uuid, Uuid)>, Json(b): Json<GrantBody>) -> AppResult<Json<Value>> {
    let (auth, _) = manager(&state, &headers, ws).await?;
    if !(1..=100_000).contains(&b.credits) {
        return Err(AppError::BadRequest("Give between 1 and 100,000 credits.".into()));
    }
    let name: String = sqlx::query_scalar("select name from groups where id = $1 and workspace_id = $2").bind(gid).bind(ws).fetch_optional(&state.db).await?.ok_or_else(|| AppError::NotFound("no such group".into()))?;
    grant_credits(&state, ws, gid, b.credits, auth.user_id).await?;
    // The admins' requests for this group are answered.
    sqlx::query("update approvals set state = 'approved', decided_by = $2, decided_at = now() where group_id = $1 and kind = 'budget' and state = 'open'").bind(gid).bind(auth.user_id).execute(&state.db).await?;
    sqlx::query("update inbox_items set state = 'done', answered_with = 'Approve', answered_at = now() where approval_id in (select id from approvals where group_id = $1 and kind = 'budget') and state <> 'done'").bind(gid).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "billing.credits_granted").workspace(ws).target("group", gid, Some(&name)).after(json!({ "credits": b.credits })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// Whether the workspace emails at 80% and 100% of its credits.
async fn pool_alerts(db: &sqlx::PgPool, ws: Uuid) -> AppResult<bool> {
    let v: Option<bool> = sqlx::query_scalar("select pool_alerts from billing_settings where workspace_id = $1").bind(ws).fetch_optional(db).await?;
    Ok(v.unwrap_or(true))
}

#[derive(Deserialize)]
pub struct AlertsBody {
    on: bool,
}

/// PUT /workspaces/{id}/billing/alerts {on}: emails at 80% and 100% of the
/// credits, to the admins and billing contacts.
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
// Jobs: alerts
// ---------------------------------------------------------------------------

/// Marks an alert sent; false when it was sent already in the month that
/// began on `month`.
async fn first_time(state: &AppState, ws: Uuid, subject: &str, month: NaiveDate, threshold: i32) -> AppResult<bool> {
    let r = sqlx::query("insert into budget_alerts (workspace_id, subject, month, threshold) values ($1, $2, $4, $3) on conflict do nothing")
        .bind(ws)
        .bind(subject)
        .bind(threshold)
        .bind(month)
        .execute(&state.db)
        .await?;
    Ok(r.rows_affected() == 1)
}

/// Tells people by email and inbox.
async fn tell(state: &AppState, ws: Uuid, page: &str, people: &[(Uuid, String)], extra_emails: &[String], subject: &str, body: &str) {
    let link = format!("{}{page}", state.config.web_origin);
    let mut sent: Vec<String> = Vec::new();
    for (id, email) in people {
        let _ = super::board::notify(state, ws, *id, "alert", None, None, body, json!([{ "label": "See billing", "say": null, "to": page }])).await;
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

/// Sends the month's credit, budget and key-budget alerts not sent yet.
pub async fn alerts(state: &AppState) -> AppResult<()> {
    const PAGE: &str = "/admin/billing";
    let month = month_start(Utc::now().date_naive());
    // Groups at their thresholds.
    let rows = sqlx::query(
        "select b.workspace_id, b.group_id, b.credits, b.alerts, g.name, g.lead_id,
                coalesce((select sum(credits) from budget_grants where group_id = b.group_id and month = date_trunc('month', now())::date), 0)::int8 as granted
           from group_budgets b join groups g on g.id = b.group_id",
    )
    .fetch_all(&state.db)
    .await?;
    let mut admins_cache: HashMap<Uuid, Vec<(Uuid, String)>> = HashMap::new();
    for r in rows {
        let ws: Uuid = r.try_get("workspace_id")?;
        let group: Uuid = r.try_get("group_id")?;
        let limit = r.try_get::<i32, _>("credits")? as f64 + r.try_get::<i64, _>("granted")? as f64;
        let used = group_credits(&state.db, ws, group).await?;
        let pct = if limit > 0.0 { used * 100.0 / limit } else { 0.0 };
        let mut alerts: Vec<i32> = r.try_get("alerts")?;
        alerts.sort();
        let Some(hit) = alerts.into_iter().rev().find(|a| pct >= *a as f64) else { continue };
        if !first_time(state, ws, &group.to_string(), month, hit).await? {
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
        let body = format!("{name} has used {used:.0} of its {limit:.0} credits this month ({hit}%).");
        tell(state, ws, PAGE, &people, &contacts(state, ws).await?, &format!("{name} is at {hit}% of its budget"), &body).await;
    }
    // The workspace's own credits at 80% and 100%, to the admins and billing
    // contacts unless they turned it off.
    let spaces: Vec<(Uuid, bool)> = if crate::agent::ours::allowance().on {
        sqlx::query_as(
            "select w.id, w.kind = 'team' from workspaces w left join billing_settings b on b.workspace_id = w.id
              where coalesce(b.pool_alerts, true) and exists (select 1 from provider_requests p where p.workspace_id = w.id and p.provider = 'lovecode' and p.counted and p.created_at > now() - interval '1 day')",
        )
        .fetch_all(&state.db)
        .await?
    } else {
        vec![]
    };
    for (ws, team) in spaces {
        let s = credits::standing(&state.db, ws).await?;
        let hit = match s.percent() {
            100.0.. => 100,
            80.0.. => 80,
            _ => continue,
        };
        if !first_time(state, ws, "pool", s.since.date_naive(), hit).await? {
            continue;
        }
        let people = admins(state, ws, &mut admins_cache).await?;
        let back = s.resets.map(|d| format!(" New ones come on {}.", d.format("%-d %B"))).unwrap_or_default();
        let body = if hit == 100 {
            format!("This month's credits are used.{back} Until then, add credits, or work with your own model key.")
        } else {
            format!("About {} credits are left this month.{back}", credits::whole(s.left()))
        };
        tell(state, ws, if team { PAGE } else { "/settings?section=usage" }, &people, &contacts(state, ws).await?, &format!("You've used {hit}% of your credits"), &body).await;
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
        if !first_time(state, ws, &format!("key:{id}"), month, hit).await? {
            continue;
        }
        let label: String = k.try_get("label")?;
        let people = admins(state, ws, &mut admins_cache).await?;
        let body = format!("The company key {label} has used {pct:.0}% of its monthly budget.");
        tell(state, ws, PAGE, &people, &[], &format!("{label} is at {hit}% of its budget"), &body).await;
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
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn budgets_and_tax_ids_are_checked() {
        assert!(check_budget(90, 12_000, &[80], "ask").unwrap_err().contains("at least 100"));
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
        assert_eq!(days_in_month(NaiveDate::from_ymd_opt(2028, 2, 3).unwrap()), 29);
    }
}

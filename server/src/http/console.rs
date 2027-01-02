//! The console: what the people who run lovecode see and change. Everyone's
//! accounts and workspaces, coupons, payments, and lovecode's own models.
//!
//! Only an account whose `users.role` is `admin` gets in, signed in with a
//! session (an API token never does), and every change is in the audit log.
//! Admins make other admins on the People page; the first one is made with
//! `server make-admin <email>` (make_admin.rs).

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::HeaderMap,
    routing::{get, post, put},
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    credits::{self, Allowance},
    error::{AppError, AppResult},
    paypal, perm,
};
use crate::{agent::{catalog, ours}, state::AppState};

const PAGE: i64 = 50;

pub async fn admin(state: &AppState, headers: &HeaderMap) -> AppResult<Uuid> {
    if super::token_from_request(headers).is_some_and(super::tokens::is_api_token) {
        return Err(AppError::NotFound("no such page".into()));
    }
    let auth = perm::authed(state, headers).await?;
    let ok: bool = sqlx::query_scalar("select role = 'admin' and email_verified_at is not null and suspended_at is null from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    // The same answer as for a page that isn't there.
    if ok { Ok(auth.user_id) } else { Err(AppError::NotFound("no such page".into())) }
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

/// GET /platform/overview
async fn overview(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    admin(&state, &headers).await?;
    let env = paypal::get().map(|p| p.env).unwrap_or_default();
    let r = sqlx::query(
        "select (select count(*) from users where not is_service) as users,
                (select count(*) from users where not is_service and created_at > now() - interval '7 days') as new_users,
                (select count(distinct user_id) from runs where created_at > now() - interval '7 days') as active,
                (select count(*) from workspaces where kind = 'team') as teams,
                (select count(*) from plan_subscriptions where status = 'active' and env = $1) as paying,
                (select coalesce(sum(coalesce(unit_cents, 0)::int8 * seats / case when period = 'yearly' then 12 else 1 end), 0)::int8 from plan_subscriptions where status = 'active' and env = $1) as mrr,
                (select coalesce(sum(p.amount_cents), 0)::int8 from payments p where p.status = 'completed' and p.paid_at >= date_trunc('month', now())) as taken,
                (select count(*) from runs where parent_run_id is null and created_at > now() - interval '1 day') as tasks,
                (select count(*) from runs where parent_run_id is null and status = 'failed' and created_at > now() - interval '1 day') as failed,
                (select count(*) from runs where status = 'running') as running,
                (select coalesce(sum(cost_micros), 0)::int8 from provider_requests where provider = 'lovecode' and created_at >= date_trunc('month', now())) as cost,
                (select count(*) from support_tickets where status <> 'solved') as tickets",
    )
    .bind(&env)
    .fetch_one(&state.db)
    .await?;
    let n = |k: &str| r.try_get::<i64, _>(k);
    let days = sqlx::query(
        "select d::date as day, (select count(*) from users where not is_service and created_at >= d and created_at < d + interval '1 day') as users,
                (select count(*) from runs where parent_run_id is null and created_at >= d and created_at < d + interval '1 day') as tasks
           from generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') d order by 1",
    )
    .fetch_all(&state.db)
    .await?;
    let has = |k: &str| std::env::var(k).is_ok_and(|v| !v.trim().is_empty());
    let pay = paypal::get();
    let pay_works = match &pay { Some(p) => p.works().await, None => false };
    Ok(Json(json!({
        "users": n("users")?, "newUsers": n("new_users")?, "activeUsers": n("active")?, "teams": n("teams")?,
        "paying": n("paying")?, "mrrCents": n("mrr")?, "takenCents": n("taken")?,
        "tasksToday": n("tasks")?, "failedToday": n("failed")?, "running": n("running")?,
        "modelCostMicros": n("cost")?, "openTickets": n("tickets")?,
        "days": days.iter().map(|d| Ok(json!({ "day": d.try_get::<chrono::NaiveDate, _>("day")?, "users": d.try_get::<i64, _>("users")?, "tasks": d.try_get::<i64, _>("tasks")? }))).collect::<Result<Vec<_>, sqlx::Error>>()?,
        "checks": [
            { "name": "PayPal", "ok": pay_works, "say": match &pay {
                None => "Set PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET and PAYPAL_ENV to sell plans.",
                Some(_) if !pay_works => "PayPal refused the client id and secret.",
                Some(p) if p.env != "live" => "Working, with test money (sandbox). Plans are not really paid for.",
                Some(_) => "Taking real payments.",
            } },
            { "name": "PayPal webhook", "ok": pay.as_ref().is_some_and(paypal::PayPal::has_webhook), "say": format!("Send events to {}/webhooks/paypal and set PAYPAL_WEBHOOK_ID. Without it, plans are checked once a day.", state.config.web_origin) },
            { "name": "Email", "ok": has("RESEND_API_KEY"), "say": "Sign-up codes and receipts need RESEND_API_KEY." },
            { "name": "lovecode models", "ok": !ours::all().is_empty(), "say": "Add a provider with its key. All its models reach everyone at once." },
            { "name": "GitHub", "ok": has("LOVECODE_GITHUB_APP_ID"), "say": "People connect repositories through the GitHub App (LOVECODE_GITHUB_APP_ID)." },
            { "name": "Sandbox", "ok": crate::agent::sandbox::available(), "say": "Agents need it to run commands safely." },
        ],
    })))
}

// ---------------------------------------------------------------------------
// People and workspaces
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct Find {
    #[serde(default)]
    q: String,
    #[serde(default)]
    page: i64,
    #[serde(default)]
    show: String,
}

impl Find {
    /// What was typed, as a pattern: `%` and `_` mean themselves.
    fn like(&self) -> String {
        let q: String = self.q.trim().chars().take(100).collect();
        format!("%{}%", q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"))
    }
    fn skip(&self) -> i64 {
        self.page.clamp(0, 100_000) * PAGE
    }
}

/// GET /platform/users?q=&page=&show=admins|suspended|unverified
async fn users(State(state): State<AppState>, headers: HeaderMap, Query(f): Query<Find>) -> AppResult<Json<Value>> {
    admin(&state, &headers).await?;
    let rows = sqlx::query(
        "select u.id, u.email, u.display_name, u.role, u.created_at, u.last_active_at, u.email_verified_at is not null as verified, u.suspended_at, u.suspended_reason,
                w.id as ws, w.plan, w.plan_until, count(*) over () as total,
                (select count(*) from runs r where r.user_id = u.id and r.parent_run_id is null) as tasks,
                (select coalesce(sum(cost_micros), 0)::int8 from provider_requests p where p.user_id = u.id and p.provider = 'lovecode' and p.created_at >= date_trunc('month', now())) as cost,
                (select coalesce(sum(cost_micros), 0)::int8 from provider_requests p where p.user_id = u.id and p.provider = 'lovecode' and p.plan in ('starter', 'pro', 'team', 'enterprise') and p.created_at >= date_trunc('month', now())) as paid_cost,
                (select count(*) from workspace_members m join workspaces t on t.id = m.workspace_id where m.user_id = u.id and m.status = 'active' and t.kind = 'team') as teams
           from users u left join workspaces w on w.created_by = u.id and w.kind = 'personal'
          where not u.is_service and (u.email ilike $1 or u.display_name ilike $1)
            and case $2 when 'admins' then u.role = 'admin' when 'suspended' then u.suspended_at is not null when 'unverified' then u.email_verified_at is null else true end
          order by u.created_at desc limit $3 offset $4",
    )
    .bind(f.like())
    .bind(&f.show)
    .bind(PAGE)
    .bind(f.skip())
    .fetch_all(&state.db)
    .await?;
    let total = rows.first().map(|r| r.try_get::<i64, _>("total")).transpose()?.unwrap_or(0);
    let list = rows
        .iter()
        .map(|r| {
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?, "email": r.try_get::<String, _>("email")?, "name": r.try_get::<Option<String>, _>("display_name")?,
                "role": r.try_get::<String, _>("role")?, "joinedAt": r.try_get::<DateTime<Utc>, _>("created_at")?, "activeAt": r.try_get::<Option<DateTime<Utc>>, _>("last_active_at")?,
                "verified": r.try_get::<bool, _>("verified")?, "suspendedAt": r.try_get::<Option<DateTime<Utc>>, _>("suspended_at")?, "suspendedReason": r.try_get::<Option<String>, _>("suspended_reason")?,
                "workspaceId": r.try_get::<Option<Uuid>, _>("ws")?, "plan": r.try_get::<Option<String>, _>("plan")?, "planUntil": r.try_get::<Option<DateTime<Utc>>, _>("plan_until")?,
                "tasks": r.try_get::<i64, _>("tasks")?, "costMicros": r.try_get::<i64, _>("cost")?, "paidCostMicros": r.try_get::<i64, _>("paid_cost")?, "teams": r.try_get::<i64, _>("teams")?,
            }))
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;
    Ok(Json(json!({ "users": list, "total": total, "pageSize": PAGE })))
}

#[derive(Deserialize)]
pub struct Role {
    role: String,
}

/// PUT /platform/users/{id}/role
async fn set_role(State(state): State<AppState>, headers: HeaderMap, Path(uid): Path<Uuid>, Json(b): Json<Role>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    if !matches!(b.role.as_str(), "user" | "admin") {
        return Err(AppError::BadRequest("role must be user or admin".into()));
    }
    if uid == me {
        return Err(AppError::BadRequest("You can't change your own role. Another admin can.".into()));
    }
    let r = sqlx::query("update users set role = $2, updated_at = now() where id = $1 and ($2 = 'user' or email_verified_at is not null) returning email").bind(uid).bind(&b.role).fetch_optional(&state.db).await?;
    let Some(r) = r else { return Err(AppError::BadRequest("Only an account with a confirmed email address can be an admin.".into())) };
    audit::write(&state.db, Audit::person(me, "platform.role_set").target("user", uid, Some(&r.try_get::<String, _>("email")?)).after(json!({ "role": b.role })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// POST /platform/users/{id}/verify: confirms an address by hand, for someone
/// whose code never arrives.
async fn verify(State(state): State<AppState>, headers: HeaderMap, Path(uid): Path<Uuid>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let n = sqlx::query("update users set email_verified_at = now() where id = $1 and email_verified_at is null").bind(uid).execute(&state.db).await?.rows_affected();
    if n == 0 {
        return Err(AppError::BadRequest("That address is already confirmed.".into()));
    }
    audit::write(&state.db, Audit::person(me, "platform.email_confirmed").target("user", uid, None).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// GET /platform/workspaces?q=&page=: the team workspaces.
async fn workspaces(State(state): State<AppState>, headers: HeaderMap, Query(f): Query<Find>) -> AppResult<Json<Value>> {
    admin(&state, &headers).await?;
    let rows = sqlx::query(
        "select w.id, w.name, w.slug, w.plan, w.plan_until, w.trial_ends_at, w.created_at, w.enterprise_id is not null as company, count(*) over () as total,
                (select count(*) from workspace_members m where m.workspace_id = w.id and m.status = 'active') as members,
                (select u.email from workspace_members m join users u on u.id = m.user_id where m.workspace_id = w.id and m.role = 'owner' limit 1) as owner,
                (select count(*) from runs r where r.workspace_id = w.id and r.parent_run_id is null) as tasks,
                exists (select 1 from plan_subscriptions s where s.workspace_id = w.id and s.status = 'active') as pays
           from workspaces w where w.kind = 'team' and (w.name ilike $1 or w.slug ilike $1) order by w.created_at desc limit $2 offset $3",
    )
    .bind(f.like())
    .bind(PAGE)
    .bind(f.skip())
    .fetch_all(&state.db)
    .await?;
    let total = rows.first().map(|r| r.try_get::<i64, _>("total")).transpose()?.unwrap_or(0);
    let list = rows
        .iter()
        .map(|r| {
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?, "name": r.try_get::<String, _>("name")?, "slug": r.try_get::<Option<String>, _>("slug")?, "plan": r.try_get::<String, _>("plan")?,
                "planUntil": r.try_get::<Option<DateTime<Utc>>, _>("plan_until")?, "trialEndsAt": r.try_get::<Option<DateTime<Utc>>, _>("trial_ends_at")?, "createdAt": r.try_get::<DateTime<Utc>, _>("created_at")?,
                "company": r.try_get::<bool, _>("company")?, "members": r.try_get::<i64, _>("members")?, "owner": r.try_get::<Option<String>, _>("owner")?, "tasks": r.try_get::<i64, _>("tasks")?, "pays": r.try_get::<bool, _>("pays")?,
            }))
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;
    Ok(Json(json!({ "workspaces": list, "total": total, "pageSize": PAGE })))
}

#[derive(Deserialize)]
pub struct SetPlan {
    plan: String,
    /// Null: for good.
    #[serde(default)]
    months: Option<u32>,
}

/// PUT /platform/workspaces/{id}/plan: gives a workspace a plan.
async fn set_plan(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<SetPlan>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let r = sqlx::query("select kind, name, plan, exists (select 1 from plan_subscriptions s where s.workspace_id = w.id and s.status in ('active', 'suspended')) as pays from workspaces w where id = $1").bind(ws).fetch_optional(&state.db).await?;
    let Some(r) = r else { return Err(AppError::NotFound("no such workspace".into())) };
    let fits: &[&str] = if r.try_get::<String, _>("kind")? == "team" { &["free", "team", "enterprise"] } else { &["free", "starter", "pro"] };
    if !fits.contains(&b.plan.as_str()) {
        return Err(AppError::BadRequest(format!("This workspace can be on: {}.", fits.join(", "))));
    }
    if r.try_get::<bool, _>("pays")? {
        return Err(AppError::Conflict("This workspace pays through PayPal. Its owner has to cancel that plan first.".into()));
    }
    if b.months.is_some_and(|m| !(1..=120).contains(&m)) {
        return Err(AppError::BadRequest("Choose 1 to 120 months.".into()));
    }
    let until = if b.plan == "free" { None } else { b.months.and_then(|m| Utc::now().checked_add_months(chrono::Months::new(m))) };
    let mut tx = state.db.begin().await?;
    super::checkout::set_plan(&mut tx, ws, &b.plan, None, until).await?;
    audit::write(&mut *tx, Audit::person(me, "platform.plan_set").workspace(ws).target("workspace", ws, Some(&r.try_get::<String, _>("name")?)).before(json!({ "plan": r.try_get::<String, _>("plan")? })).after(json!({ "plan": b.plan, "until": until })).req(&headers)).await?;
    tx.commit().await?;
    credits::forget(ws);
    super::run_gate::slot_freed();
    Ok(Json(json!({ "ok": true, "until": until })))
}

// ---------------------------------------------------------------------------
// Coupons and payments
// ---------------------------------------------------------------------------

/// GET /platform/coupons
async fn coupons(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    admin(&state, &headers).await?;
    let rows = sqlx::query(
        "select c.*, (select count(*) from coupon_uses u where u.coupon_id = c.id and u.held_until is null) as used,
                (select coalesce(json_agg(json_build_object('email', u.email, 'at', x.created_at) order by x.created_at desc), '[]') from coupon_uses x join users u on u.id = x.user_id where x.coupon_id = c.id and x.held_until is null) as people
           from coupons c order by c.created_at desc limit 500",
    )
    .fetch_all(&state.db)
    .await?;
    let list = rows
        .iter()
        .map(|r| {
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?, "code": r.try_get::<String, _>("code")?, "kind": r.try_get::<String, _>("kind")?, "percent": r.try_get::<Option<i32>, _>("percent")?,
                "months": r.try_get::<Option<i32>, _>("months")?, "plan": r.try_get::<Option<String>, _>("plan")?, "maxUses": r.try_get::<Option<i32>, _>("max_uses")?, "maxSeats": r.try_get::<i32, _>("max_seats")?,
                "expiresAt": r.try_get::<Option<DateTime<Utc>>, _>("expires_at")?, "active": r.try_get::<bool, _>("active")?, "note": r.try_get::<String, _>("note")?,
                "createdAt": r.try_get::<DateTime<Utc>, _>("created_at")?, "used": r.try_get::<i64, _>("used")?, "people": r.try_get::<Value, _>("people")?,
            }))
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;
    Ok(Json(json!({ "coupons": list })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewCoupon {
    /// Empty: one is made.
    #[serde(default)]
    code: String,
    kind: String,
    #[serde(default)]
    percent: Option<i32>,
    #[serde(default)]
    months: Option<i32>,
    #[serde(default)]
    plan: Option<String>,
    #[serde(default)]
    max_uses: Option<i32>,
    #[serde(default)]
    max_seats: Option<i32>,
    #[serde(default)]
    expires_at: Option<DateTime<Utc>>,
    #[serde(default)]
    note: String,
}

/// Ten characters nobody mixes up, for a code that can't be guessed.
fn random_code() -> String {
    const ABC: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let c: String = Uuid::new_v4().as_bytes()[..6].iter().chain(&Uuid::new_v4().as_bytes()[..4]).map(|b| ABC[usize::from(b % 32)] as char).collect();
    format!("LOVE-{}-{}", &c[..5], &c[5..])
}

/// POST /platform/coupons
async fn add_coupon(State(state): State<AppState>, headers: HeaderMap, Json(mut b): Json<NewCoupon>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let bad = |m: &str| Err(AppError::BadRequest(m.into()));
    let code = if b.code.trim().is_empty() { random_code() } else { b.code.trim().to_uppercase() };
    if !(4..=40).contains(&code.len()) || !code.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
        return bad("A code is 4 to 40 letters, numbers and dashes.");
    }
    // All of the price off is the plan for free: no card, and no PayPal.
    if b.kind == "percent" && b.percent == Some(100) {
        b.kind = "free".into();
    }
    match b.kind.as_str() {
        "free" => b.percent = None,
        "percent" if b.percent.is_some_and(|p| (1..=99).contains(&p)) => {}
        "percent" => return bad("Take 1 to 100 percent off."),
        _ => return bad("kind must be free or percent"),
    }
    if b.months.is_some_and(|m| !(1..=60).contains(&m)) {
        return bad("Choose 1 to 60 months.");
    }
    if b.plan.as_deref().is_some_and(|p| !matches!(p, "starter" | "pro" | "team")) {
        return bad("plan must be starter, pro or team");
    }
    if b.max_uses.is_some_and(|m| m < 1) || b.max_seats.is_some_and(|m| !(1..=1000).contains(&m)) {
        return bad("Uses and members must be at least 1.");
    }
    if b.expires_at.is_some_and(|e| e <= Utc::now()) {
        return bad("The last day must be in the future.");
    }
    let id = Uuid::now_v7();
    let n = sqlx::query("insert into coupons (id, code, kind, percent, months, plan, max_uses, max_seats, expires_at, note, created_by) values ($1, $2, $3, $4, $5, $6, $7, coalesce($8, 5), $9, $10, $11) on conflict (code) do nothing")
        .bind(id)
        .bind(&code)
        .bind(&b.kind)
        .bind(b.percent.filter(|_| b.kind == "percent"))
        .bind(b.months)
        .bind(b.plan.as_deref())
        .bind(b.max_uses)
        .bind(b.max_seats)
        .bind(b.expires_at)
        .bind(b.note.trim().chars().take(200).collect::<String>())
        .bind(me)
        .execute(&state.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::Conflict(format!("There is already a coupon called {code}.")));
    }
    audit::write(&state.db, Audit::person(me, "platform.coupon_created").target("coupon", id, Some(&code)).after(json!({ "kind": b.kind, "percent": b.percent, "months": b.months, "plan": b.plan, "maxUses": b.max_uses })).req(&headers)).await?;
    Ok(Json(json!({ "id": id, "code": code })))
}

#[derive(Deserialize)]
pub struct CouponOn {
    active: bool,
}

/// PUT /platform/coupons/{id}: on or off. People who used it keep it.
async fn set_coupon(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<CouponOn>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let code: Option<String> = sqlx::query_scalar("update coupons set active = $2 where id = $1 returning code").bind(id).bind(b.active).fetch_optional(&state.db).await?;
    let Some(code) = code else { return Err(AppError::NotFound("no such coupon".into())) };
    audit::write(&state.db, Audit::person(me, if b.active { "platform.coupon_on" } else { "platform.coupon_off" }).target("coupon", id, Some(&code)).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// GET /platform/payments?page=
async fn payments(State(state): State<AppState>, headers: HeaderMap, Query(f): Query<Find>) -> AppResult<Json<Value>> {
    admin(&state, &headers).await?;
    let pays = sqlx::query(
        "select p.provider_id, p.amount_cents, p.currency, p.status, p.paid_at, w.name, s.plan, s.period, s.env, i.number, coalesce(u.email, b.email) as email, k.micros, count(*) over () as total
           from payments p left join workspaces w on w.id = p.workspace_id left join plan_subscriptions s on s.id = p.subscription_id left join invoices i on i.id = p.invoice_id left join users u on u.id = s.user_id
                left join credit_packs k on k.id = p.pack_id left join users b on b.id = k.user_id
          order by p.paid_at desc limit $1 offset $2",
    )
    .bind(PAGE)
    .bind(f.skip())
    .fetch_all(&state.db)
    .await?;
    let subs = sqlx::query(
        "select s.provider_id, s.plan, s.period, s.seats, s.unit_cents, s.coupon_cents, s.status, s.env, s.paid_until, s.created_at, w.name, u.email, c.code
           from plan_subscriptions s left join workspaces w on w.id = s.workspace_id left join users u on u.id = s.user_id left join coupons c on c.id = s.coupon_id
          where s.status <> 'pending' order by s.created_at desc limit 200",
    )
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({
        "total": pays.first().map(|r| r.try_get::<i64, _>("total")).transpose()?.unwrap_or(0), "pageSize": PAGE, "allowance": ours::allowance(),
        "payments": pays.iter().map(|r| Ok(json!({
            "id": r.try_get::<String, _>("provider_id")?, "cents": r.try_get::<i64, _>("amount_cents")?, "currency": r.try_get::<String, _>("currency")?, "status": r.try_get::<String, _>("status")?,
            "at": r.try_get::<DateTime<Utc>, _>("paid_at")?, "workspace": r.try_get::<Option<String>, _>("name")?, "email": r.try_get::<Option<String>, _>("email")?,
            "plan": r.try_get::<Option<String>, _>("plan")?, "invoice": r.try_get::<Option<String>, _>("number")?, "credits": r.try_get::<Option<i64>, _>("micros")?.map(|m| m / credits::CREDIT), "test": r.try_get::<Option<String>, _>("env")?.is_some_and(|e| e != "live"),
        }))).collect::<Result<Vec<_>, sqlx::Error>>()?,
        "subscriptions": subs.iter().map(|r| Ok(json!({
            "id": r.try_get::<Option<String>, _>("provider_id")?, "plan": r.try_get::<String, _>("plan")?, "period": r.try_get::<String, _>("period")?, "seats": r.try_get::<i32, _>("seats")?,
            "unitCents": r.try_get::<i32, _>("unit_cents")?, "couponCents": r.try_get::<Option<i32>, _>("coupon_cents")?, "status": r.try_get::<String, _>("status")?, "test": r.try_get::<String, _>("env")? != "live",
            "paidUntil": r.try_get::<Option<DateTime<Utc>>, _>("paid_until")?, "startedAt": r.try_get::<DateTime<Utc>, _>("created_at")?, "workspace": r.try_get::<Option<String>, _>("name")?,
            "email": r.try_get::<Option<String>, _>("email")?, "coupon": r.try_get::<Option<String>, _>("code")?,
        }))).collect::<Result<Vec<_>, sqlx::Error>>()?,
    })))
}

// ---------------------------------------------------------------------------
// lovecode's own models
// ---------------------------------------------------------------------------

/// GET /platform/models: the providers, their models, and what the month cost.
async fn models(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    admin(&state, &headers).await?;
    let provs = sqlx::query("select id, name, base_url, api_style, auth_header, coalesce(api_key_ciphertext, '') <> '' as has_key, enabled, unlimited, synced_at, sync_error from platform_providers order by created_at").fetch_all(&state.db).await?;
    let rows = sqlx::query(
        "select m.*, coalesce(u.requests, 0) as requests, coalesce(u.cost, 0) as cost
           from platform_models m left join (select coalesce(r.platform_model, o.id) as way, count(*) as requests, sum(r.cost_micros)::int8 as cost
                                              from provider_requests r left join platform_models o on r.platform_model is null and o.slug = r.model
                                             where r.provider = 'lovecode' and r.created_at >= date_trunc('month', now()) group by 1) u on u.way = m.id
          order by m.sort, m.name",
    )
    .fetch_all(&state.db)
    .await?;
    let by_plan = sqlx::query(
        "select coalesce(plan, 'free') as plan, count(distinct user_id) as people, count(*) as requests, coalesce(sum(cost_micros), 0)::int8 as cost,
                coalesce(sum(prompt_tokens + completion_tokens), 0)::int8 as tokens, count(*) filter (where cost_micros is null) as unpriced
           from provider_requests where provider = 'lovecode' and status = 200 and created_at >= date_trunc('month', now()) group by 1 order by 4 desc",
    )
    .fetch_all(&state.db)
    .await?;
    // Which rows are one model to people, and which of them is asked first.
    let offers = ours::all();
    let shelves = crate::agent::tiers::shelves(&offers);
    let at: std::collections::HashMap<Uuid, (usize, usize)> = offers.iter().enumerate().flat_map(|(n, o)| o.ways.iter().enumerate().map(move |(place, w)| (w.id, (n, place)))).collect();
    Ok(Json(json!({
        "default": ours::default_for(super::plans::Plan::Free).and_then(|d| d.split_once('/').map(|d| d.1.to_owned())),
        "usage": by_plan.iter().map(|r| Ok(json!({
            "plan": r.try_get::<String, _>("plan")?, "people": r.try_get::<i64, _>("people")?, "requests": r.try_get::<i64, _>("requests")?, "costMicros": r.try_get::<i64, _>("cost")?,
            "tokens": r.try_get::<i64, _>("tokens")?, "unpriced": r.try_get::<i64, _>("unpriced")?,
        }))).collect::<Result<Vec<_>, sqlx::Error>>()?,
        "providers": provs.iter().map(|r| Ok(json!({
            "id": r.try_get::<Uuid, _>("id")?, "name": r.try_get::<String, _>("name")?, "baseUrl": r.try_get::<String, _>("base_url")?, "apiStyle": r.try_get::<String, _>("api_style")?,
            "authHeader": r.try_get::<Option<String>, _>("auth_header")?, "hasKey": r.try_get::<bool, _>("has_key")?, "enabled": r.try_get::<bool, _>("enabled")?, "unlimited": r.try_get::<bool, _>("unlimited")?,
            "syncedAt": r.try_get::<Option<DateTime<Utc>>, _>("synced_at")?, "syncError": r.try_get::<Option<String>, _>("sync_error")?,
        }))).collect::<Result<Vec<_>, sqlx::Error>>()?,
        "models": rows.iter().map(|r| Ok(json!({
            "id": r.try_get::<Uuid, _>("id")?, "providerId": r.try_get::<Uuid, _>("provider_id")?, "slug": r.try_get::<String, _>("slug")?, "model": r.try_get::<String, _>("model")?,
            "name": r.try_get::<String, _>("name")?, "description": r.try_get::<String, _>("description")?, "minPlan": r.try_get::<String, _>("min_plan")?,
            "priceIn": r.try_get::<Option<i64>, _>("price_in")?.map(|p| p as f64 / 1e6), "priceOut": r.try_get::<Option<i64>, _>("price_out")?.map(|p| p as f64 / 1e6), "ownPrice": r.try_get::<bool, _>("own_price")?, "aboutPrice": r.try_get::<bool, _>("price_about")?, "byHand": r.try_get::<bool, _>("by_hand")?, "listed": r.try_get::<bool, _>("listed")?, "priceCached": r.try_get::<Option<i64>, _>("price_cached")?.map(|p| p as f64 / 1e6),
            "contextTokens": r.try_get::<Option<i32>, _>("context_tokens")?, "enabled": r.try_get::<bool, _>("enabled")?, "isDefault": r.try_get::<bool, _>("is_default")?, "sort": r.try_get::<i32, _>("sort")?,
            "requests": r.try_get::<i64, _>("requests")?, "costMicros": r.try_get::<i64, _>("cost")?, "preferred": r.try_get::<bool, _>("preferred")?,
            "group": at.get(&r.try_get("id")?).map(|(n, place)| json!({ "slug": offers[*n].slug, "name": offers[*n].name, "place": place })),
            "tier": r.try_get::<Option<String>, _>("tier")?, "shelf": at.get(&r.try_get("id")?).map(|(n, _)| shelves[*n].0), "why": at.get(&r.try_get("id")?).map(|(n, _)| shelves[*n].1),
        }))).collect::<Result<Vec<_>, sqlx::Error>>()?,
    })))
}

async fn reload(state: &AppState) -> AppResult<()> {
    ours::load(&state.db).await.map_err(|e| AppError::Internal(format!("{e:#}")))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderBody {
    name: String,
    base_url: String,
    #[serde(default)]
    api_style: Option<String>,
    #[serde(default)]
    auth_header: Option<String>,
    /// Left out: the saved one stays.
    #[serde(default)]
    api_key: Option<String>,
    #[serde(default)]
    enabled: Option<bool>,
}

struct Checked {
    name: String,
    base_url: String,
    style: String,
    header: Option<String>,
    sealed: Option<String>,
}

async fn check_provider(b: &ProviderBody) -> AppResult<Checked> {
    let name = b.name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err(AppError::BadRequest("Give the provider a name (60 characters at most).".into()));
    }
    let base_url = b.base_url.trim().trim_end_matches('/').to_owned();
    super::settings::check_custom_endpoint(&base_url).await?;
    let style = b.api_style.clone().unwrap_or_else(|| "openai".into());
    if !matches!(style.as_str(), "openai" | "responses" | "anthropic") {
        return Err(AppError::BadRequest("apiStyle must be openai, responses or anthropic".into()));
    }
    let header = b.auth_header.as_deref().map(str::trim).filter(|h| !h.is_empty()).map(str::to_owned);
    if header.as_deref().is_some_and(|h| axum::http::HeaderName::from_bytes(h.as_bytes()).is_err()) {
        return Err(AppError::BadRequest("That header name isn't valid.".into()));
    }
    let sealed = match b.api_key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
        Some(k) if k.len() > 4000 || !k.bytes().all(|c| c.is_ascii_graphic()) => return Err(AppError::BadRequest("That key has characters a key can't have.".into())),
        Some(k) => Some(super::settings::seal_key(k)?),
        None => None,
    };
    Ok(Checked { name: name.into(), base_url, style, header, sealed })
}

/// What a provider has, before its key is saved: a key it doesn't take is
/// refused. Any other trouble is remembered, and it is asked again later.
async fn look(c: &Checked, key: &str) -> AppResult<Result<Vec<catalog::Found>, catalog::Fault>> {
    match catalog::ask(&catalog::At { base_url: &c.base_url, api_style: &c.style, auth_header: c.header.as_deref(), key }).await {
        Err(catalog::Fault::Key) => Err(AppError::BadRequest(format!("{} doesn't take this key. Check that it is whole, and for this address.", c.name))),
        r => Ok(r),
    }
}

/// Offers what was found. How many, and what went wrong if it did.
async fn offer(state: &AppState, id: Uuid, found: Result<Vec<catalog::Found>, catalog::Fault>) -> AppResult<Value> {
    let bad = |e: anyhow::Error| AppError::Internal(format!("{e:#}"));
    let said = match found {
        Ok(all) => {
            let all = catalog::estimate(all).await;
            catalog::keep(&state.db, id, &all).await.map_err(bad)?;
            json!({ "id": id, "models": all.len() })
        }
        Err(f) => {
            catalog::failed(&state.db, id, &f).await.map_err(bad)?;
            json!({ "id": id, "models": 0, "why": f.say() })
        }
    };
    reload(state).await?;
    Ok(said)
}

/// POST /platform/providers: with every model it has, at once.
async fn add_provider(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<ProviderBody>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let c = check_provider(&b).await?;
    let key = b.api_key.as_deref().map(str::trim).unwrap_or_default();
    let Some(sealed) = &c.sealed else { return Err(AppError::BadRequest("Paste the provider's API key.".into())) };
    let found = look(&c, key).await?;
    let id = Uuid::now_v7();
    sqlx::query("insert into platform_providers (id, name, base_url, api_style, auth_header, api_key_ciphertext, created_by) values ($1, $2, $3, $4, $5, $6, $7)")
        .bind(id)
        .bind(&c.name)
        .bind(&c.base_url)
        .bind(&c.style)
        .bind(&c.header)
        .bind(sealed)
        .bind(me)
        .execute(&state.db)
        .await?;
    audit::write(&state.db, Audit::person(me, "platform.provider_added").target("provider", id, Some(&c.name)).after(json!({ "baseUrl": c.base_url })).req(&headers)).await?;
    Ok(Json(offer(&state, id, found).await?))
}

/// PUT /platform/providers/{id}
async fn set_provider(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<ProviderBody>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let c = check_provider(&b).await?;
    // The saved key only ever goes to the address it was saved for.
    let same: Option<bool> = sqlx::query_scalar("select base_url = $2 from platform_providers where id = $1").bind(id).bind(&c.base_url).fetch_optional(&state.db).await?;
    match same {
        None => return Err(AppError::NotFound("no such provider".into())),
        Some(false) if c.sealed.is_none() => return Err(AppError::BadRequest("The address changed, so paste the key again.".into())),
        _ => {}
    }
    let found = match b.api_key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
        Some(key) => Some(look(&c, key).await?),
        None => None,
    };
    sqlx::query("update platform_providers set name = $2, base_url = $3, api_style = $4, auth_header = $5, api_key_ciphertext = coalesce($6, api_key_ciphertext), enabled = coalesce($7, enabled), updated_at = now() where id = $1")
        .bind(id)
        .bind(&c.name)
        .bind(&c.base_url)
        .bind(&c.style)
        .bind(&c.header)
        .bind(&c.sealed)
        .bind(b.enabled)
        .execute(&state.db)
        .await?;
    reload(&state).await?;
    audit::write(&state.db, Audit::person(me, "platform.provider_changed").target("provider", id, Some(&c.name)).after(json!({ "baseUrl": c.base_url, "newKey": c.sealed.is_some(), "enabled": b.enabled })).req(&headers)).await?;
    Ok(Json(match found {
        Some(f) => offer(&state, id, f).await?,
        None => json!({ "id": id }),
    }))
}

#[derive(Deserialize)]
pub struct OnOff {
    enabled: bool,
}

/// PUT /platform/providers/{id}/enabled: pauses it or takes it up again. Its
/// address and key aren't looked at, so one that is broken can be paused too.
async fn pause_provider(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<OnOff>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let name: Option<String> = sqlx::query_scalar("update platform_providers set enabled = $2, updated_at = now() where id = $1 returning name").bind(id).bind(b.enabled).fetch_optional(&state.db).await?;
    let Some(name) = name else { return Err(AppError::NotFound("no such provider".into())) };
    reload(&state).await?;
    audit::write(&state.db, Audit::person(me, "platform.provider_changed").target("provider", id, Some(&name)).after(json!({ "enabled": b.enabled })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// PUT /platform/providers/{id}/unlimited {enabled}: everyone may use its
/// models without credits, or credits count for it again. Tasks that wait for
/// credits look again at once.
async fn open_provider(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<OnOff>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let name: Option<String> = sqlx::query_scalar("update platform_providers set unlimited = $2, updated_at = now() where id = $1 returning name").bind(id).bind(b.enabled).fetch_optional(&state.db).await?;
    let Some(name) = name else { return Err(AppError::NotFound("no such provider".into())) };
    reload(&state).await?;
    audit::write(&state.db, Audit::person(me, "platform.provider_changed").target("provider", id, Some(&name)).after(json!({ "unlimited": b.enabled })).req(&headers)).await?;
    super::run_gate::slot_freed();
    Ok(Json(json!({ "ok": true })))
}

/// DELETE /platform/providers/{id}: with its models.
async fn drop_provider(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let name: Option<String> = sqlx::query_scalar("delete from platform_providers where id = $1 returning name").bind(id).fetch_optional(&state.db).await?;
    let Some(name) = name else { return Err(AppError::NotFound("no such provider".into())) };
    reload(&state).await?;
    audit::write(&state.db, Audit::person(me, "platform.provider_removed").target("provider", id, Some(&name)).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// POST /platform/providers/{id}/sync: reads its models again now.
async fn sync_provider(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers).await?;
    let there: bool = sqlx::query_scalar("select exists (select 1 from platform_providers where id = $1)").bind(id).fetch_one(&state.db).await?;
    if !there {
        return Err(AppError::NotFound("no such provider".into()));
    }
    // On its own, so it ends also when nobody waits for it any more.
    let db = state.db.clone();
    let r = tokio::spawn(async move { catalog::refresh(&db, id).await }).await.map_err(|e| AppError::Internal(e.to_string()))?;
    reload(&state).await?;
    r.map_err(|e| AppError::BadRequest(format!("{e:#}")))?;
    let n: i64 = sqlx::query_scalar("select count(*) from platform_models where provider_id = $1 and listed").bind(id).fetch_one(&state.db).await?;
    Ok(Json(json!({ "id": id, "models": n })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelBody {
    provider_id: Uuid,
    model: String,
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    min_plan: Option<String>,
    /// Dollars per million tokens. Left out: the provider's own.
    #[serde(default)]
    price_in: Option<f64>,
    #[serde(default)]
    price_out: Option<f64>,
    #[serde(default)]
    price_cached: Option<f64>,
    #[serde(default)]
    context_tokens: Option<i32>,
    #[serde(default)]
    enabled: Option<bool>,
    #[serde(default)]
    is_default: Option<bool>,
    #[serde(default)]
    sort: Option<i32>,
}

async fn save_model(state: &AppState, headers: &HeaderMap, id: Option<Uuid>, b: ModelBody) -> AppResult<Json<Value>> {
    let me = admin(state, headers).await?;
    let (name, model) = (b.name.trim(), b.model.trim());
    if name.is_empty() || name.chars().count() > 60 || model.is_empty() || model.len() > 200 {
        return Err(AppError::BadRequest("A model needs the provider's name for it and the name people see.".into()));
    }
    let price = |v: f64| if v.is_finite() && (0.0..=10_000.0).contains(&v) { Ok((v * 1e6).round() as i64) } else { Err(AppError::BadRequest("Prices are dollars per million tokens, from 0 to 10,000.".into())) };
    let (pi, po, pc) = (b.price_in.map(price).transpose()?, b.price_out.map(price).transpose()?, b.price_cached.map(price).transpose()?);
    if pi.is_some() != po.is_some() {
        return Err(AppError::BadRequest("Give both prices, or neither to use the provider's own.".into()));
    }
    let min = b.min_plan.clone().unwrap_or_else(|| "free".into());
    if !matches!(min.as_str(), "free" | "pro" | "team") {
        return Err(AppError::BadRequest("minPlan must be free, pro or team".into()));
    }
    if b.context_tokens.is_some_and(|c| c < 8000) {
        return Err(AppError::BadRequest("The context is at least 8,000 tokens.".into()));
    }
    let mut tx = state.db.begin().await?;
    if b.is_default == Some(true) {
        sqlx::query("update platform_models set is_default = false where is_default").execute(&mut *tx).await?;
    }
    let new = id.is_none();
    let id = id.unwrap_or_else(Uuid::now_v7);
    if new {
        let base = Some(catalog::slug_of(name)).filter(|s| !s.is_empty()).ok_or_else(|| AppError::BadRequest("The name needs a letter or a number.".into()))?;
        let taken: Vec<String> = sqlx::query_scalar("select slug from platform_models").fetch_all(&mut *tx).await?;
        let slug = std::iter::once(base.clone()).chain((2..).map(|n| format!("{base}-{n}"))).find(|s| !taken.contains(s)).unwrap_or(base);
        sqlx::query("insert into platform_models (id, provider_id, slug, model, name, by_hand) select $1, p.id, $3, $4, $5, true from platform_providers p where p.id = $2")
            .bind(id)
            .bind(b.provider_id)
            .bind(slug)
            .bind(model)
            .bind(name)
            .execute(&mut *tx)
            .await?;
    }
    let slug: Option<String> = sqlx::query_scalar(
        "update platform_models set own_price = $7::int8 is not null and (own_price or (price_in, price_out, price_cached) is distinct from ($7::int8, $8::int8, $9::int8)),
                price_in = coalesce($7, price_in), price_out = coalesce($8, price_out), price_cached = case when $7::int8 is null then price_cached else $9 end,
                price_about = price_about and ($7::int8 is null or (price_in, price_out, price_cached) is not distinct from ($7::int8, $8::int8, $9::int8)),
                provider_id = $2, model = $3, name = $4, description = $5, min_plan = $6, context_tokens = $10,
                enabled = coalesce($11, enabled), is_default = coalesce($12, is_default), sort = coalesce($13, sort), updated_at = now()
          where id = $1 and exists (select 1 from platform_providers where id = $2) returning slug",
    )
    .bind(id)
    .bind(b.provider_id)
    .bind(model)
    .bind(name)
    .bind(b.description.trim().chars().take(140).collect::<String>())
    .bind(&min)
    .bind(pi)
    .bind(po)
    .bind(pc)
    .bind(b.context_tokens)
    .bind(b.enabled)
    .bind(b.is_default)
    .bind(b.sort)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(slug) = slug else { return Err(AppError::NotFound("no such model or provider".into())) };
    audit::write(&mut *tx, Audit::person(me, if new { "platform.model_added" } else { "platform.model_changed" }).target("model", id, Some(name)).after(json!({ "model": model, "minPlan": min, "priceIn": b.price_in, "priceOut": b.price_out, "enabled": b.enabled })).req(headers)).await?;
    tx.commit().await?;
    reload(state).await?;
    Ok(Json(json!({ "id": id, "slug": slug })))
}

/// POST /platform/models
async fn add_model(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<ModelBody>) -> AppResult<Json<Value>> {
    save_model(&state, &headers, None, b).await
}

/// PUT /platform/models/{id}
async fn set_model(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<ModelBody>) -> AppResult<Json<Value>> {
    save_model(&state, &headers, Some(id), b).await
}

/// DELETE /platform/models/{id}
async fn drop_model(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    // One from the provider's list would be back within the hour.
    let listed: Option<bool> = sqlx::query_scalar("select not by_hand from platform_models where id = $1").bind(id).fetch_optional(&state.db).await?;
    if listed == Some(true) {
        return Err(AppError::BadRequest("This one comes with the provider. Switch it off instead.".into()));
    }
    let name: Option<String> = sqlx::query_scalar("delete from platform_models where id = $1 returning name").bind(id).fetch_optional(&state.db).await?;
    let Some(name) = name else { return Err(AppError::NotFound("no such model".into())) };
    reload(&state).await?;
    audit::write(&state.db, Audit::person(me, "platform.model_removed").target("model", id, Some(&name)).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct First {
    on: bool,
}

/// PUT /platform/models/{id}/first {on}: of the providers that have the same
/// model, this one is asked first. Off: the cheapest is again.
async fn first_way(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<First>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    reload(&state).await?;
    let all = ours::all();
    let Some((o, w)) = all.iter().find_map(|o| Some((o, o.ways.iter().find(|w| w.id == id)?))) else {
        return Err(AppError::BadRequest("Turn on the model and its provider first.".into()));
    };
    let ids: Vec<Uuid> = o.ways.iter().map(|w| w.id).collect();
    sqlx::query("update platform_models set preferred = (id = $1 and $3), updated_at = now() where id = any($2)").bind(id).bind(&ids).bind(b.on).execute(&state.db).await?;
    reload(&state).await?;
    audit::write(&state.db, Audit::person(me, "platform.model_first").target("model", id, Some(&o.name)).after(json!({ "provider": w.from, "first": b.on })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct Shelf {
    /// None: its name and price decide again.
    tier: Option<String>,
}

/// PUT /platform/models/{id}/tier {tier}: the shelf it stands on in people's
/// list, for every provider that has it.
async fn set_tier(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<Shelf>) -> AppResult<Json<Value>> {
    use crate::agent::tiers::{BEST, FAST, FRONTIER};
    let me = admin(&state, &headers).await?;
    if b.tier.as_deref().is_some_and(|t| ![FRONTIER, BEST, FAST].contains(&t)) {
        return Err(AppError::BadRequest("There is no such shelf.".into()));
    }
    reload(&state).await?;
    let all = ours::all();
    let Some(o) = all.iter().find(|o| o.ways.iter().any(|w| w.id == id)) else {
        return Err(AppError::BadRequest("Turn on the model and its provider first.".into()));
    };
    let ids: Vec<Uuid> = o.ways.iter().map(|w| w.id).collect();
    sqlx::query("update platform_models set tier = $1, updated_at = now() where id = any($2)").bind(&b.tier).bind(&ids).execute(&state.db).await?;
    reload(&state).await?;
    audit::write(&state.db, Audit::person(me, "platform.model_tier").target("model", id, Some(&o.name)).after(json!({ "tier": b.tier })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// POST /platform/models/{id}/try: asks it one small thing, the way a task does.
async fn try_model(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    use crate::agent::{gateway, openai::{ChatMessage, OpenAiEvent}};
    use futures::StreamExt as _;
    let me = admin(&state, &headers).await?;
    let slug: Option<String> = sqlx::query_scalar("select slug from platform_models where id = $1").bind(id).fetch_optional(&state.db).await?;
    let Some(slug) = slug else { return Err(AppError::NotFound("no such model".into())) };
    reload(&state).await?;
    // Only this provider, also when another has the model too.
    let Some(way) = ours::way(id) else {
        return Err(AppError::BadRequest("Turn on the model and its provider first.".into()));
    };
    let slug = format!("{slug}@{}", way.at);
    let client = crate::agent::net_guard::client().clone();
    let caller = gateway::Caller { db: &state.db, gov: None, workspace: None, user: me, run: None, room: ours::Room::New };
    let target = gateway::Target { provider: ours::NAME, model: &slug, key: "", base_url: "", client: &client, anthropic_style: false, auth_header: None, via: Default::default() };
    // A tool in the request: a model that can't take one can't do a task.
    let tools = [json!({ "type": "function", "function": { "name": "say", "description": "Says one word.", "parameters": { "type": "object", "properties": { "word": { "type": "string" } }, "required": ["word"] } } })];
    let ask = [ChatMessage { role: "user".into(), content: Some(json!("Call the say tool with the word ok.")), name: None, tool_call_id: None, tool_calls: None, reasoning: None }];
    let started = std::time::Instant::now();
    let (mut usage, mut called) = (None, false);
    let work = async {
        let s = gateway::open(&caller, &target, &ask, &tools, None).await?;
        tokio::pin!(s);
        while let Some(e) = s.next().await {
            match e? {
                OpenAiEvent::ToolCallBegin { .. } => called = true,
                OpenAiEvent::Usage { prompt_tokens, completion_tokens, .. } => usage = Some((prompt_tokens, completion_tokens)),
                OpenAiEvent::Finished { .. } => break,
                OpenAiEvent::StreamInterrupted { message, .. } => anyhow::bail!(message),
                _ => {}
            }
        }
        anyhow::Ok(())
    };
    let done = tokio::time::timeout(std::time::Duration::from_secs(45), work).await;
    let ms = started.elapsed().as_millis() as u64;
    if usage.is_some() {
        gateway::record(&caller, &target, 200, started.elapsed(), usage, None).await;
    }
    Ok(Json(match done {
        Err(_) => json!({ "ok": false, "say": "It didn't answer in 45 seconds." }),
        Ok(Err(e)) => json!({ "ok": false, "say": format!("{e:#}").chars().take(300).collect::<String>() }),
        Ok(Ok(())) if !called => json!({ "ok": false, "ms": ms, "say": "It answered, but it didn't use the tool it was given. Agents need that." }),
        Ok(Ok(())) => json!({ "ok": true, "ms": ms, "say": "It answers and uses tools." }),
    }))
}

/// PUT /platform/credits {on, free, starter, pro, team, trial}: the credits
/// each plan brings a month (team: for each member; trial: once).
async fn set_allowance(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<Allowance>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    if [b.free, b.starter, b.pro, b.team, b.trial].iter().any(|c| !(0..=1_000_000).contains(c)) {
        return Err(AppError::BadRequest("Choose between 0 and 1,000,000 credits.".into()));
    }
    sqlx::query("insert into platform_settings (key, value, updated_by) values ('credits', $1, $2) on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()").bind(json!(b)).bind(me).execute(&state.db).await?;
    reload(&state).await?;
    audit::write(&state.db, Audit::person(me, "platform.credits_set").after(json!(b)).req(&headers)).await?;
    super::run_gate::slot_freed();
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct Gift {
    credits: i64,
    #[serde(default)]
    note: String,
}

/// GET /platform/workspaces/{id}/credits: where a workspace stands.
async fn credits_of(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers).await?;
    Ok(Json(credits::json(&state.db, ws).await?))
}

/// POST /platform/workspaces/{id}/credits {credits, note}: gives credits,
/// good for a year. A task waiting for some goes on.
async fn give_credits(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<Gift>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    if !(1..=1_000_000).contains(&b.credits) {
        return Err(AppError::BadRequest("Give between 1 and 1,000,000 credits.".into()));
    }
    let name: Option<String> = sqlx::query_scalar("select name from workspaces where id = $1").bind(ws).fetch_optional(&state.db).await?;
    let Some(name) = name else { return Err(AppError::NotFound("no such workspace".into())) };
    let note: String = b.note.trim().chars().take(200).collect();
    let mut tx = state.db.begin().await?;
    credits::give(&mut tx, ws, Some(me), "gift", b.credits * credits::CREDIT, Utc::now() + chrono::Months::new(12), &note).await?;
    audit::write(&mut *tx, Audit::person(me, "platform.credits_given").workspace(ws).target("workspace", ws, Some(&name)).after(json!({ "credits": b.credits, "note": note })).req(&headers)).await?;
    tx.commit().await?;
    credits::forget(ws);
    super::run_gate::slot_freed();
    Ok(Json(credits::json(&state.db, ws).await?))
}

/// GET /platform/activity?page=: what admins changed.
async fn activity(State(state): State<AppState>, headers: HeaderMap, Query(f): Query<Find>) -> AppResult<Json<Value>> {
    admin(&state, &headers).await?;
    let rows = sqlx::query(
        "select a.id, a.action, a.created_at, a.target_label, a.after, u.email, count(*) over () as total from audit_logs a left join users u on u.id = a.user_id
          where a.action like 'platform.%' or a.action in ('account.suspended', 'account.unsuspended') or a.action like 'billing.subscription%' or a.action in ('billing.coupon_used', 'billing.credits_bought')
          order by a.created_at desc limit $1 offset $2",
    )
    .bind(PAGE)
    .bind(f.skip())
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({
        "total": rows.first().map(|r| r.try_get::<i64, _>("total")).transpose()?.unwrap_or(0), "pageSize": PAGE,
        "activity": rows.iter().map(|r| Ok(json!({
            "id": r.try_get::<Uuid, _>("id")?, "what": r.try_get::<String, _>("action")?, "at": r.try_get::<DateTime<Utc>, _>("created_at")?, "target": r.try_get::<Option<String>, _>("target_label")?,
            "after": r.try_get::<Option<Value>, _>("after")?, "who": r.try_get::<Option<String>, _>("email")?,
        }))).collect::<Result<Vec<_>, sqlx::Error>>()?,
    })))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/platform/overview", get(overview))
        .route("/platform/users", get(users))
        .route("/platform/users/{id}/role", put(set_role))
        .route("/platform/users/{id}/verify", post(verify))
        .route("/platform/workspaces", get(workspaces))
        .route("/platform/workspaces/{id}/plan", put(set_plan))
        .route("/platform/coupons", get(coupons).post(add_coupon))
        .route("/platform/coupons/{id}", put(set_coupon))
        .route("/platform/payments", get(payments))
        .route("/platform/models", get(models).post(add_model))
        .route("/platform/models/{id}", put(set_model).delete(drop_model))
        .route("/platform/models/{id}/first", put(first_way))
        .route("/platform/models/{id}/tier", put(set_tier))
        .route("/platform/models/{id}/try", post(try_model))
        .route("/platform/providers", post(add_provider))
        .route("/platform/providers/{id}", put(set_provider).delete(drop_provider))
        .route("/platform/providers/{id}/enabled", put(pause_provider))
        .route("/platform/providers/{id}/unlimited", put(open_provider))
        .route("/platform/providers/{id}/sync", post(sync_provider))
        .route("/platform/credits", put(set_allowance))
        .route("/platform/workspaces/{id}/credits", get(credits_of).post(give_credits))
        .route("/platform/activity", get(activity))
}

//! Buying a plan: coupons, the PayPal subscription behind a paid plan, and
//! paying an older invoice. Packs of credits are in `credits.rs`.
//!
//! What a workspace gets always comes from what PayPal answers when asked
//! (`sync`), never from the page or from a webhook's body: both only say
//! "look again". `workspaces.plan_until` is when the plan ends unless a
//! payment moves it on, so a missed message can't leave a plan on for good.

use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{get, post},
};
use chrono::{DateTime, Duration, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    error::{AppError, AppResult},
    paypal::{self, Price},
    perm::{self, BaseRole, Kind, Member, Perm},
};
use crate::state::AppState;

/// Days a plan stays after a payment was due, while PayPal tries again.
const GRACE_DAYS: i64 = 6;
/// One seat for one period, in cents. The same prices as the pricing page.
pub fn unit_cents(plan: &str, yearly: bool) -> i64 {
    match (plan, yearly) {
        ("team", false) => super::billing::SEAT_MONTHLY * 100,
        ("team", true) => super::billing::SEAT_YEARLY * 100 * 12,
        ("starter", false) => 500,
        ("starter", true) => 4 * 100 * 12,
        (_, false) => 2_400,
        (_, true) => 20 * 100 * 12,
    }
}

pub fn plan_name(plan: &str) -> &'static str {
    match plan {
        "team" => "Team",
        "starter" => "Starter",
        _ => "Pro",
    }
}

pub struct Coupon {
    pub id: Uuid,
    pub code: String,
    pub percent: Option<i64>,
    pub months: Option<i64>,
    pub plan: Option<String>,
    pub max_seats: i64,
}

impl Coupon {
    fn words(&self) -> String {
        let what = match self.percent {
            Some(p) => format!("{p}% off"),
            None => format!("{} free", self.plan.as_deref().map_or("Your plan", plan_name)),
        };
        match self.months {
            Some(1) => format!("{what} for 1 month"),
            Some(n) => format!("{what} for {n} months"),
            None => format!("{what}, for as long as you keep the plan"),
        }
    }

    /// The price with it, and for how many payments.
    fn offer(&self, cents: i64, yearly: bool) -> Option<(i64, Option<i64>)> {
        let p = self.percent?;
        Some((cents * (100 - p) / 100, self.months.map(|m| if yearly { (m + 11) / 12 } else { m })))
    }
}

fn no_coupon(msg: &str) -> AppError {
    AppError::Detail(axum::http::StatusCode::BAD_REQUEST, "coupon", msg.into(), json!({}))
}

/// The coupon for a code, if this person can use it now. One answer for a
/// code that doesn't exist and one that is off, so codes can't be guessed at.
async fn coupon(tx: &mut sqlx::PgConnection, code: &str, user: Uuid, plan: &str) -> AppResult<Coupon> {
    let code = code.trim().to_uppercase();
    let r = sqlx::query("select id, code, kind, percent, months, plan, max_uses, max_seats, expires_at < now() as over from coupons where code = $1 and active for update").bind(&code).fetch_optional(&mut *tx).await?;
    let Some(r) = r else { return Err(no_coupon("That coupon code isn't valid.")) };
    if r.try_get::<Option<bool>, _>("over")? == Some(true) {
        return Err(no_coupon("That coupon has expired."));
    }
    let id: Uuid = r.try_get("id")?;
    let c = Coupon {
        id,
        code: r.try_get("code")?,
        percent: r.try_get::<Option<i32>, _>("percent")?.map(i64::from),
        months: r.try_get::<Option<i32>, _>("months")?.map(i64::from),
        plan: r.try_get("plan")?,
        max_seats: r.try_get::<i32, _>("max_seats")?.into(),
    };
    if let Some(p) = c.plan.as_deref().filter(|p| *p != plan) {
        return Err(no_coupon(&format!("That coupon is for the {} plan.", plan_name(p))));
    }
    let used = sqlx::query("select count(*) filter (where user_id <> $2 and (held_until is null or held_until > now())) as others, coalesce(bool_or(user_id = $2 and held_until is null), false) as mine from coupon_uses where coupon_id = $1")
        .bind(id)
        .bind(user)
        .fetch_one(&mut *tx)
        .await?;
    if used.try_get::<bool, _>("mine")? {
        return Err(no_coupon("You've already used that coupon."));
    }
    if r.try_get::<Option<i32>, _>("max_uses")?.is_some_and(|m| used.try_get::<i64, _>("others").unwrap_or(0) >= i64::from(m)) {
        return Err(no_coupon("That coupon has been used up."));
    }
    Ok(c)
}

/// The plan and its payment belong to the owner.
pub async fn owner(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(perm::Authed, Member)> {
    let (auth, m) = reader(state, headers, ws).await?;
    if m.role != BaseRole::Owner {
        return Err(AppError::Forbidden("Only the workspace's owner can change its plan and payment.".into()));
    }
    Ok((auth, m))
}

async fn reader(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(perm::Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require_admin()?;
    m.require(Perm::BillingUsage)?;
    Ok((auth, m))
}

/// The page a person comes back to from PayPal.
pub fn page(state: &AppState, m: &Member, query: &str) -> String {
    let base = &state.config.web_origin;
    if m.kind == Kind::Team { format!("{base}/admin/billing?{query}") } else { format!("{base}/settings?section=billing&{query}") }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Buy {
    plan: String,
    #[serde(default)]
    period: Option<String>,
    #[serde(default)]
    seats: Option<i32>,
    #[serde(default)]
    coupon: Option<String>,
}

struct Order {
    yearly: bool,
    seats: i32,
    unit: i64,
}

async fn weigh(state: &AppState, m: &Member, b: &Buy) -> AppResult<Order> {
    let team = m.kind == Kind::Team;
    let fits: &[&str] = if team { &["team"] } else { &["starter", "pro"] };
    if !fits.contains(&b.plan.as_str()) {
        return Err(AppError::BadRequest(if team { "A team workspace is on the Team plan." } else { "The Team plan needs a team workspace. Create one first." }.into()));
    }
    let yearly = match b.period.as_deref() {
        None | Some("monthly") => false,
        Some("yearly") => true,
        Some(_) => return Err(AppError::BadRequest("period must be monthly or yearly".into())),
    };
    let seats = if team {
        let now = super::billing::seats(&state.db, m.workspace_id).await?.max(1) as i32;
        let want = b.seats.unwrap_or(now);
        if want < now || want > 1000 {
            return Err(AppError::BadRequest(format!("Choose between {now} seats (your members now) and 1000.")));
        }
        want
    } else {
        1
    };
    Ok(Order { yearly, seats, unit: unit_cents(&b.plan, yearly) })
}

/// POST /workspaces/{id}/billing/quote: the price, with a coupon if given.
async fn quote(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<Buy>) -> AppResult<Json<Value>> {
    let (auth, m) = owner(&state, &headers, ws).await?;
    let o = weigh(&state, &m, &b).await?;
    let c = match b.coupon.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
        Some(code) => {
            super::limit::check(&[(&format!("coupon:{}", auth.user_id), 20, std::time::Duration::from_secs(3600))])?;
            let mut tx = state.db.begin().await?;
            Some(coupon(&mut tx, code, auth.user_id, &b.plan).await?)
        }
        None => None,
    };
    let seats = i64::from(o.seats);
    let offer = c.as_ref().and_then(|c| c.offer(o.unit, o.yearly));
    Ok(Json(json!({
        "regularCents": o.unit * seats,
        "nowCents": match (&c, offer) { (Some(_), None) => 0, (_, Some((p, _))) => p * seats, _ => o.unit * seats },
        "payments": offer.and_then(|o| o.1),
        "seats": seats, "yearly": o.yearly,
        "coupon": c.as_ref().map(|c| json!({ "code": c.code, "words": c.words(), "free": c.percent.is_none() })),
        "ready": paypal::on() || c.as_ref().is_some_and(|c| c.percent.is_none()),
    })))
}

/// POST /workspaces/{id}/billing/checkout: starts the plan. A free coupon
/// starts it at once; otherwise the answer is the PayPal page to go to.
async fn checkout(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<Buy>) -> AppResult<Json<Value>> {
    let (auth, m) = owner(&state, &headers, ws).await?;
    super::limit::check(&[(&format!("checkout:{}", auth.user_id), 20, std::time::Duration::from_secs(3600))])?;
    confirmed(&state, auth.user_id).await?;
    let o = weigh(&state, &m, &b).await?;
    let mut tx = state.db.begin().await?;
    // One checkout at a time for a workspace.
    sqlx::query("select 1 from workspaces where id = $1 for update").bind(ws).execute(&mut *tx).await?;
    let live: Vec<String> = sqlx::query_scalar("select plan from plan_subscriptions where workspace_id = $1 and status in ('active', 'suspended') and env = $2").bind(ws).bind(paypal::get().map(|p| p.env).unwrap_or_default()).fetch_all(&mut *tx).await?;
    // From Starter to Pro: the new plan begins when it is paid, and `sync`
    // ends the old one then.
    if live.iter().any(|now| !(now == "starter" && b.plan == "pro")) {
        return Err(AppError::Conflict("This workspace already has a paid plan. Cancel it first to start another.".into()));
    }
    let c = match b.coupon.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
        Some(code) => Some(coupon(&mut tx, code, auth.user_id, &b.plan).await?),
        None => None,
    };
    if let Some(c) = &c {
        let free = c.percent.is_none();
        // Nothing replaces the old plan at PayPal then: it would go on being paid.
        if free && !live.is_empty() {
            return Err(AppError::Conflict("Cancel the plan you pay for first, then use this coupon. You keep what you paid for.".into()));
        }
        if free && i64::from(o.seats) > c.max_seats {
            return Err(no_coupon(&format!("That coupon covers up to {} members.", c.max_seats)));
        }
        sqlx::query(
            "insert into coupon_uses (coupon_id, user_id, workspace_id, held_until) values ($1, $2, $3, case when $4 then null else now() + interval '3 hours' end)
             on conflict (coupon_id, user_id) do update set workspace_id = excluded.workspace_id, held_until = excluded.held_until, created_at = now()",
        )
        .bind(c.id)
        .bind(auth.user_id)
        .bind(ws)
        .bind(free)
        .execute(&mut *tx)
        .await?;
        if free {
            let until = c.months.and_then(|n| Utc::now().checked_add_months(chrono::Months::new(n as u32)));
            start_plan(&state, &mut tx, ws, &b.plan, None, until).await?;
            audit::write(&mut *tx, Audit::person(auth.user_id, "billing.coupon_used").workspace(ws).target("coupon", c.id, Some(&c.code)).after(json!({ "plan": b.plan, "until": until })).req(&headers)).await?;
            tx.commit().await?;
            super::credits::forget(ws);
            super::run_gate::slot_freed();
            return Ok(Json(json!({ "started": true, "until": until })));
        }
    }
    let pp = paypal::need()?;
    let id = Uuid::now_v7();
    let offer = c.as_ref().and_then(|c| c.offer(o.unit, o.yearly));
    sqlx::query(
        "insert into plan_subscriptions (id, workspace_id, user_id, env, plan, period, seats, unit_cents, coupon_cents, coupon_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    )
    .bind(id)
    .bind(ws)
    .bind(auth.user_id)
    .bind(&pp.env)
    .bind(&b.plan)
    .bind(if o.yearly { "yearly" } else { "monthly" })
    .bind(o.seats)
    .bind(o.unit as i32)
    .bind(offer.map(|o| o.0 as i32))
    .bind(c.as_ref().map(|c| c.id))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    let plan = pp.plan_for(&state.db, &Price { plan: &b.plan, yearly: o.yearly, cents: o.unit, offer }).await?;
    let v = pp.subscribe(&plan, o.seats, id, &page(&state, &m, "paypal=back"), &page(&state, &m, "paypal=cancelled")).await?;
    let (Some(theirs), Some(url)) = (v["id"].as_str(), paypal::approve_link(&v)) else {
        return Err(AppError::ServiceUnavailable("PayPal didn't open its page. Nothing was charged; try again.".into()));
    };
    sqlx::query("update plan_subscriptions set provider_id = $2, updated_at = now() where id = $1").bind(id).bind(theirs).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "billing.checkout_started").workspace(ws).target("subscription", id, None).after(json!({ "plan": b.plan, "yearly": o.yearly, "seats": o.seats })).req(&headers)).await?;
    Ok(Json(json!({ "approveUrl": url })))
}

/// Money only moves for an address that gets the receipt.
pub async fn confirmed(state: &AppState, user: Uuid) -> AppResult<()> {
    let verified: bool = sqlx::query_scalar("select email_verified_at is not null from users where id = $1").bind(user).fetch_one(&state.db).await?;
    if verified { Ok(()) } else { Err(AppError::Detail(axum::http::StatusCode::FORBIDDEN, "verify_email", "Confirm your email address first, so receipts reach you.".into(), json!({}))) }
}

/// A plan that was just bought: its month begins now, with what the plan
/// before it left.
async fn start_plan(state: &AppState, tx: &mut sqlx::PgConnection, ws: Uuid, plan: &str, period: Option<&str>, until: Option<DateTime<Utc>>) -> AppResult<()> {
    let (left, months) = super::credits::leftover(&state.db, ws).await?;
    super::credits::give(tx, ws, None, "carried", left, Utc::now() + chrono::Months::new(months), "Left of the plan before").await?;
    set_plan(tx, ws, plan, period, until).await?;
    sqlx::query("update workspaces set plan_since = now() where id = $1").bind(ws).execute(tx).await?;
    Ok(())
}

/// The plan a workspace is on from now, and until when. Its month begins now
/// when it is another plan.
pub async fn set_plan(tx: &mut sqlx::PgConnection, ws: Uuid, plan: &str, period: Option<&str>, until: Option<DateTime<Utc>>) -> AppResult<()> {
    sqlx::query("update workspaces set plan_since = case when plan = $2 then plan_since else now() end, plan = $2, billing_period = coalesce($3, billing_period), plan_until = $4, trial_ends_at = case when $2 = 'trial' then trial_ends_at end, updated_at = now() where id = $1")
        .bind(ws)
        .bind(plan)
        .bind(period)
        .bind(until)
        .execute(tx)
        .await?;
    super::credits::forget(ws);
    Ok(())
}

/// Asks PayPal how a subscription stands and makes the workspace match.
pub async fn sync(state: &AppState, id: Uuid) -> AppResult<String> {
    let pp = paypal::need()?;
    let r = sqlx::query("select workspace_id, user_id, provider_id, plan, period, coupon_id, created_at from plan_subscriptions where id = $1 and env = $2").bind(id).bind(&pp.env).fetch_optional(&state.db).await?;
    let Some(r) = r else { return Err(AppError::NotFound("no such subscription".into())) };
    let Some(theirs) = r.try_get::<Option<String>, _>("provider_id")? else { return Ok("pending".into()) };
    let (ws, plan, period): (Uuid, String, String) = (r.try_get("workspace_id")?, r.try_get("plan")?, r.try_get("period")?);
    let v = pp.subscription(&theirs).await?;
    if v["custom_id"].as_str() != Some(&id.to_string()) {
        return Err(AppError::BadRequest("that payment belongs to something else".into()));
    }
    let status = match v["status"].as_str().unwrap_or_default() {
        "ACTIVE" => "active",
        "SUSPENDED" => "suspended",
        "CANCELLED" => "cancelled",
        "EXPIRED" => "expired",
        _ => "pending",
    };
    let next: Option<DateTime<Utc>> = v.pointer("/billing_info/next_billing_time").and_then(Value::as_str).and_then(|t| t.parse().ok());
    let seats: Option<i32> = v["quantity"].as_str().and_then(|q| q.parse().ok()).filter(|q| *q > 0);
    let mut tx = state.db.begin().await?;
    sqlx::query("select 1 from workspaces where id = $1 for update").bind(ws).execute(&mut *tx).await?;
    let before: String = sqlx::query_scalar("select status from plan_subscriptions where id = $1").bind(id).fetch_one(&mut *tx).await?;
    let paid_until: Option<DateTime<Utc>> = sqlx::query_scalar(
        "update plan_subscriptions set status = $2, seats = coalesce($3, seats), paid_until = case when $2 = 'active' then coalesce($4, paid_until) else paid_until end, updated_at = now() where id = $1 returning paid_until",
    )
    .bind(id)
    .bind(status)
    .bind(seats)
    .bind(next)
    .fetch_one(&mut *tx)
    .await?;
    let newest: Option<Uuid> = sqlx::query_scalar("select id from plan_subscriptions where workspace_id = $1 and status <> 'pending' order by created_at desc limit 1").bind(ws).fetch_optional(&mut *tx).await?;
    if newest == Some(id) {
        match status {
            "active" => {
                let until = paid_until.unwrap_or_else(|| Utc::now() + Duration::days(31)) + Duration::days(GRACE_DAYS);
                if before == "pending" {
                    start_plan(state, &mut tx, ws, &plan, Some(&period), Some(until)).await?;
                } else {
                    set_plan(&mut tx, ws, &plan, Some(&period), Some(until)).await?;
                }
                if let Some(c) = r.try_get::<Option<Uuid>, _>("coupon_id")? {
                    sqlx::query("update coupon_uses set held_until = null where coupon_id = $1 and user_id = $2").bind(c).bind(r.try_get::<Option<Uuid>, _>("user_id")?).execute(&mut *tx).await?;
                }
            }
            // What was paid for stays until its end.
            "cancelled" | "expired" if before != status => {
                sqlx::query("update workspaces set plan_until = $2, updated_at = now() where id = $1 and plan = $3").bind(ws).bind(paid_until.unwrap_or_else(Utc::now)).bind(&plan).execute(&mut *tx).await?;
            }
            _ => {}
        }
    }
    if before != status {
        audit::write(&mut *tx, Audit::system(&format!("billing.subscription_{status}")).workspace(ws).target("subscription", id, None).after(json!({ "plan": plan, "paidUntil": paid_until }))).await?;
    }
    tx.commit().await?;
    super::credits::forget(ws);
    super::run_gate::slot_freed();
    // Two checkouts finished for one workspace: only the newest goes on.
    if status == "active" {
        let extra = sqlx::query("select id, provider_id from plan_subscriptions where workspace_id = $1 and status = 'active' and env = $2 and id <> $3 and provider_id is not null").bind(ws).bind(&pp.env).bind(newest).fetch_all(&state.db).await?;
        for e in extra {
            tracing::warn!(%ws, "a workspace had two paid plans; the older one is cancelled");
            pp.cancel(&e.try_get::<String, _>("provider_id")?, "Replaced by a newer plan").await?;
            sqlx::query("update plan_subscriptions set status = 'cancelled', updated_at = now() where id = $1").bind(e.try_get::<Uuid, _>("id")?).execute(&state.db).await?;
        }
    }
    if status != "pending" {
        let from = r.try_get::<DateTime<Utc>, _>("created_at")?.max(Utc::now() - Duration::days(400)) - Duration::days(1);
        for t in pp.transactions(&theirs, from, Utc::now() + Duration::days(1)).await? {
            keep_payment(state, ws, For::Plan(id), &t).await?;
        }
    }
    if status == "suspended" && before == "active" {
        tell_owner(state, ws, "Your lovecode payment didn't go through", "PayPal couldn't take the payment for your plan. Update how you pay at PayPal, or start the plan again; it stays on for a few more days.").await;
    }
    Ok(status.into())
}

/// What a payment was for.
#[derive(Clone, Copy)]
pub enum For {
    Plan(Uuid),
    Invoice(Uuid),
    Pack(Uuid),
}

pub async fn keep_payment(state: &AppState, ws: Uuid, what: For, t: &Value) -> AppResult<()> {
    let amount = t.pointer("/amount_with_breakdown/gross_amount").unwrap_or(&t["amount"]);
    let (Some(theirs), Some(cents)) = (t["id"].as_str(), amount["value"].as_str().and_then(paypal::cents)) else { return Ok(()) };
    let at: DateTime<Utc> = t["time"].as_str().or(t["create_time"].as_str()).and_then(|t| t.parse().ok()).unwrap_or_else(Utc::now);
    let (sub, invoice, pack) = match what {
        For::Plan(id) => (Some(id), None, None),
        For::Invoice(id) => (None, Some(id), None),
        For::Pack(id) => (None, None, Some(id)),
    };
    sqlx::query(
        "insert into payments (id, workspace_id, subscription_id, invoice_id, provider_id, amount_cents, currency, status, paid_at, pack_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (provider_id) do update set status = excluded.status",
    )
    .bind(Uuid::now_v7())
    .bind(ws)
    .bind(sub)
    .bind(invoice)
    .bind(theirs)
    .bind(cents)
    .bind(amount["currency_code"].as_str().unwrap_or("USD"))
    .bind(t["status"].as_str().unwrap_or("COMPLETED").to_ascii_lowercase())
    .bind(at)
    .bind(pack)
    .execute(&state.db)
    .await?;
    Ok(())
}

async fn tell_owner(state: &AppState, ws: Uuid, subject: &str, body: &str) {
    let to: Option<String> = sqlx::query_scalar("select u.email from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.role = 'owner' limit 1").bind(ws).fetch_optional(&state.db).await.ok().flatten();
    if let Some(to) = to {
        let link = format!("{}/settings?section=billing", state.config.web_origin);
        let _ = state.mailer.send(&state.db, crate::email::simple("billing", &to, subject.to_owned(), &[body.to_owned()], ("Open billing", &link), Some(ws))).await;
    }
}

/// POST /workspaces/{id}/billing/refresh: back from PayPal, look again.
async fn refresh(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    reader(&state, &headers, ws).await?;
    super::limit::check(&[(&format!("billing-refresh:{ws}"), 60, std::time::Duration::from_secs(600))])?;
    let id: Option<Uuid> = sqlx::query_scalar("select id from plan_subscriptions where workspace_id = $1 and provider_id is not null order by created_at desc limit 1").bind(ws).fetch_optional(&state.db).await?;
    if let Some(id) = id {
        sync(&state, id).await?;
    }
    Ok(Json(status(&state, ws).await?))
}

/// POST /workspaces/{id}/billing/cancel: no more payments; the plan stays
/// until what was paid for ends.
async fn cancel(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (auth, _) = owner(&state, &headers, ws).await?;
    let r = sqlx::query("select id, provider_id from plan_subscriptions where workspace_id = $1 and status in ('active', 'suspended') order by created_at desc limit 1").bind(ws).fetch_optional(&state.db).await?;
    let Some(r) = r else { return Err(AppError::BadRequest("There is no paid plan to cancel.".into())) };
    let id: Uuid = r.try_get("id")?;
    // The end of what is paid, while PayPal still says it.
    if sync(&state, id).await? != "cancelled" {
        paypal::need()?.cancel(&r.try_get::<String, _>("provider_id")?, "Cancelled by the customer").await?;
        sync(&state, id).await?;
    }
    audit::write(&state.db, Audit::person(auth.user_id, "billing.cancelled").workspace(ws).target("subscription", id, None).req(&headers)).await?;
    Ok(Json(status(&state, ws).await?))
}

#[derive(Deserialize)]
pub struct Seats {
    seats: i32,
}

/// POST /workspaces/{id}/billing/seats: another number of seats.
async fn seats(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<Seats>) -> AppResult<Json<Value>> {
    let (auth, m) = owner(&state, &headers, ws).await?;
    let now = super::billing::seats(&state.db, ws).await?.max(1) as i32;
    if m.kind != Kind::Team || b.seats < now || b.seats > 1000 {
        return Err(AppError::BadRequest(format!("Choose between {now} seats (your members now) and 1000.")));
    }
    let r = sqlx::query("select id, provider_id from plan_subscriptions where workspace_id = $1 and status = 'active' order by created_at desc limit 1").bind(ws).fetch_optional(&state.db).await?;
    let Some(r) = r else { return Err(AppError::BadRequest("There is no paid plan to change.".into())) };
    let v = paypal::need()?.revise(&r.try_get::<String, _>("provider_id")?, b.seats, &page(&state, &m, "paypal=back"), &page(&state, &m, "paypal=cancelled")).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "billing.seats_asked").workspace(ws).target("subscription", r.try_get("id")?, None).after(json!({ "seats": b.seats })).req(&headers)).await?;
    match paypal::approve_link(&v) {
        Some(url) => Ok(Json(json!({ "approveUrl": url }))),
        None => {
            sync(&state, r.try_get("id")?).await?;
            Ok(Json(json!({ "started": true })))
        }
    }
}

/// Seats paid for at PayPal, when the plan is paid that way.
pub async fn paid_seats(db: &sqlx::PgPool, ws: Uuid) -> AppResult<Option<i64>> {
    Ok(sqlx::query_scalar::<_, i32>("select seats from plan_subscriptions where workspace_id = $1 and plan = 'team' and status in ('active', 'suspended') order by created_at desc limit 1").bind(ws).fetch_optional(db).await?.map(i64::from))
}

/// Seats a free coupon covers, while the plan is on it.
pub async fn gift_seats(db: &sqlx::PgPool, ws: Uuid) -> AppResult<Option<i64>> {
    Ok(sqlx::query_scalar::<_, i32>(
        "select c.max_seats from coupon_uses u join coupons c on c.id = u.coupon_id join workspaces w on w.id = u.workspace_id
          where u.workspace_id = $1 and u.held_until is null and c.kind = 'free' and w.plan = 'team' order by u.created_at desc limit 1",
    )
    .bind(ws)
    .fetch_optional(db)
    .await?
    .map(i64::from))
}

/// How the workspace pays, for the billing pages.
pub async fn status(state: &AppState, ws: Uuid) -> AppResult<Value> {
    let w = sqlx::query("select plan, plan_until, trial_ends_at from workspaces where id = $1").bind(ws).fetch_one(&state.db).await?;
    let sub = sqlx::query(
        "select s.plan, s.period, s.seats, s.unit_cents, s.coupon_cents, s.status, s.paid_until, c.code from plan_subscriptions s left join coupons c on c.id = s.coupon_id
          where s.workspace_id = $1 and s.status <> 'pending' order by s.created_at desc limit 1",
    )
    .bind(ws)
    .fetch_optional(&state.db)
    .await?;
    let pays = sqlx::query("select p.amount_cents, p.currency, p.status, p.paid_at, i.number, k.micros from payments p left join invoices i on i.id = p.invoice_id left join credit_packs k on k.id = p.pack_id where p.workspace_id = $1 order by p.paid_at desc limit 24").bind(ws).fetch_all(&state.db).await?;
    let gift: Option<String> = sqlx::query_scalar("select c.code from coupon_uses u join coupons c on c.id = u.coupon_id where u.workspace_id = $1 and u.held_until is null and c.kind = 'free' order by u.created_at desc limit 1").bind(ws).fetch_optional(&state.db).await?;
    let (on, plan): (bool, String) = (paypal::on(), w.try_get("plan")?);
    let mut out = json!({
        "status": if on { "none" } else { "not_set_up" },
        "note": if on { "" } else { "Payments aren't connected yet. Nothing is charged." },
        "current": plan,
        "trialEndsAt": w.try_get::<Option<DateTime<Utc>>, _>("trial_ends_at")?,
        "testMoney": paypal::get().is_some_and(|p| p.env != "live"),
        "planUntil": w.try_get::<Option<DateTime<Utc>>, _>("plan_until")?,
        "gift": gift.filter(|_| matches!(plan.as_str(), "starter" | "pro" | "team")),
        "payments": pays.iter().map(|p| Ok(json!({
            "cents": p.try_get::<i64, _>("amount_cents")?, "currency": p.try_get::<String, _>("currency")?, "status": p.try_get::<String, _>("status")?,
            "at": p.try_get::<DateTime<Utc>, _>("paid_at")?, "invoice": p.try_get::<Option<String>, _>("number")?,
            "credits": p.try_get::<Option<i64>, _>("micros")?.map(|m| m / super::credits::CREDIT),
        }))).collect::<Result<Vec<_>, sqlx::Error>>()?,
    });
    if let Some(s) = sub {
        let state: String = s.try_get("status")?;
        let until: Option<DateTime<Utc>> = s.try_get("paid_until")?;
        // One that ended long ago says nothing about now.
        if matches!(state.as_str(), "active" | "suspended") || until.is_some_and(|u| u > Utc::now()) {
            let n = i64::from(s.try_get::<i32, _>("seats")?);
            out["status"] = json!(state);
            out["plan"] = json!(s.try_get::<String, _>("plan")?);
            out["period"] = json!(s.try_get::<String, _>("period")?);
            out["seats"] = json!(n);
            out["regularCents"] = json!(i64::from(s.try_get::<i32, _>("unit_cents")?) * n);
            out["couponCents"] = json!(s.try_get::<Option<i32>, _>("coupon_cents")?.map(|c| i64::from(c) * n));
            out["coupon"] = json!(s.try_get::<Option<String>, _>("code")?);
            out["paidUntil"] = json!(until);
        }
    }
    Ok(out)
}

/// GET /workspaces/{id}/billing/plan
async fn plan(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    reader(&state, &headers, ws).await?;
    Ok(Json(status(&state, ws).await?))
}

/// POST /workspaces/{id}/billing/invoices/{iid}/pay: the PayPal page to pay
/// an invoice on.
async fn pay_invoice(State(state): State<AppState>, headers: HeaderMap, Path((ws, iid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (_, m) = owner(&state, &headers, ws).await?;
    let pp = paypal::need()?;
    let r = sqlx::query("select number, total_cents, status from invoices where id = $1 and workspace_id = $2").bind(iid).bind(ws).fetch_optional(&state.db).await?;
    let Some(r) = r else { return Err(AppError::NotFound("no such invoice".into())) };
    let total = i64::from(r.try_get::<i32, _>("total_cents")?);
    if r.try_get::<String, _>("status")? != "issued" || total <= 0 {
        return Err(AppError::BadRequest("There is nothing to pay on this invoice.".into()));
    }
    let v = pp.order(iid, &format!("lovecode invoice {}", r.try_get::<String, _>("number")?), total, &page(&state, &m, &format!("invoice={iid}")), &page(&state, &m, "paypal=cancelled")).await?;
    let (Some(order), Some(url)) = (v["id"].as_str(), paypal::approve_link(&v)) else { return Err(AppError::ServiceUnavailable("PayPal didn't open its page. Try again.".into())) };
    sqlx::query("update invoices set order_id = $2 where id = $1").bind(iid).bind(order).execute(&state.db).await?;
    Ok(Json(json!({ "approveUrl": url })))
}

/// POST /workspaces/{id}/billing/invoices/{iid}/paid: takes the payment the
/// person agreed to at PayPal.
async fn invoice_paid(State(state): State<AppState>, headers: HeaderMap, Path((ws, iid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    owner(&state, &headers, ws).await?;
    let r = sqlx::query("select order_id, total_cents, status from invoices where id = $1 and workspace_id = $2").bind(iid).bind(ws).fetch_optional(&state.db).await?;
    let Some(r) = r else { return Err(AppError::NotFound("no such invoice".into())) };
    if r.try_get::<String, _>("status")? == "paid" {
        return Ok(Json(json!({ "paid": true })));
    }
    let Some(order) = r.try_get::<Option<String>, _>("order_id")? else { return Err(AppError::BadRequest("This invoice's payment wasn't started.".into())) };
    let Some(cap) = captured(&order, iid, i64::from(r.try_get::<i32, _>("total_cents")?)).await? else { return Ok(Json(json!({ "paid": false }))) };
    keep_payment(&state, ws, For::Invoice(iid), &cap).await?;
    sqlx::query("update invoices set status = 'paid' where id = $1 and status = 'issued'").bind(iid).execute(&state.db).await?;
    super::run_gate::slot_freed();
    Ok(Json(json!({ "paid": true })))
}

/// Takes the payment a person agreed to, once, and gives it back when it is
/// whole: for this thing of ours, in dollars, and the full amount.
pub async fn captured(order: &str, ours: Uuid, cents: i64) -> AppResult<Option<Value>> {
    let pp = paypal::need()?;
    let mut v = pp.get_order(order).await?;
    if v["status"] == "APPROVED" {
        v = pp.capture(order).await?;
        if v.pointer("/purchase_units/0/payments/captures/0").is_none() {
            v = pp.get_order(order).await?;
        }
    }
    let cap = v.pointer("/purchase_units/0/payments/captures/0").cloned().unwrap_or(Value::Null);
    let right = cap["custom_id"].as_str().or_else(|| v.pointer("/purchase_units/0/custom_id").and_then(Value::as_str)) == Some(&ours.to_string())
        && cap["amount"]["currency_code"] == "USD"
        && cap["amount"]["value"].as_str().and_then(paypal::cents) == Some(cents);
    Ok((cap["status"] == "COMPLETED" && right).then_some(cap))
}

/// A payment was given back, or part of one: a pack goes only with all of it,
/// and PayPal is asked which it was.
async fn given_back(state: &AppState, res: &Value) -> AppResult<()> {
    let up = res["links"].as_array().and_then(|l| l.iter().find(|l| l["rel"] == "up")).and_then(|l| l["href"].as_str()).and_then(|h| h.rsplit('/').next());
    let Some(payment) = up.or(res["id"].as_str()) else { return Ok(()) };
    let order: Option<String> = sqlx::query_scalar("select k.order_id from payments p join credit_packs k on k.id = p.pack_id where p.provider_id = $1").bind(payment).fetch_optional(&state.db).await?.flatten();
    if let Some(order) = order {
        let v = paypal::need()?.get_order(&order).await?;
        if matches!(v.pointer("/purchase_units/0/payments/captures/0/status").and_then(Value::as_str), Some("REFUNDED" | "REVERSED")) {
            super::credits::refunded(state, payment).await?;
        }
    }
    Ok(())
}

/// POST /webhooks/paypal: something changed; look again.
pub async fn webhook(State(state): State<AppState>, headers: HeaderMap, body: String) -> AppResult<Json<Value>> {
    let pp = paypal::need()?;
    if !pp.signed(&headers, &body).await? {
        return Err(AppError::Unauthorized);
    }
    let v: Value = serde_json::from_str(&body).map_err(|_| AppError::BadRequest("not JSON".into()))?;
    let res = &v["resource"];
    if matches!(v["event_type"].as_str(), Some("PAYMENT.CAPTURE.REFUNDED" | "PAYMENT.CAPTURE.REVERSED")) {
        given_back(&state, res).await?;
    }
    let theirs = match v["event_type"].as_str().unwrap_or_default() {
        e if e.starts_with("BILLING.SUBSCRIPTION.") => res["id"].as_str(),
        e if e.starts_with("PAYMENT.SALE.") => res["billing_agreement_id"].as_str(),
        _ => None,
    };
    if let Some(theirs) = theirs {
        let id: Option<Uuid> = sqlx::query_scalar("select id from plan_subscriptions where provider_id = $1").bind(theirs).fetch_optional(&state.db).await?;
        if let Some(id) = id {
            sync(&state, id).await?;
        }
    }
    Ok(Json(json!({ "ok": true })))
}

/// Ends plans whose time is up, and looks at subscriptions again so a lost
/// webhook is made good.
pub async fn tidy(state: &AppState) -> AppResult<()> {
    sqlx::query("update workspaces set plan = 'free', plan_until = null, updated_at = now() where plan_until < now() and plan in ('starter', 'pro', 'team') and enterprise_id is null").execute(&state.db).await?;
    if let Some(pp) = paypal::get() {
        let due: Vec<Uuid> = sqlx::query_scalar(
            "select id from plan_subscriptions where env = $1 and provider_id is not null and (
                (status = 'pending' and created_at > now() - interval '3 days')
                or (status in ('active', 'suspended') and (updated_at < now() - interval '1 day' or paid_until < now()))) order by updated_at limit 100",
        )
        .bind(&pp.env)
        .fetch_all(&state.db)
        .await?;
        for id in due {
            if let Err(e) = sync(state, id).await {
                tracing::warn!(%id, "a subscription couldn't be checked: {e}");
            }
        }
    }
    Ok(())
}

pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        loop {
            if let Err(e) = tidy(&state).await {
                tracing::warn!("plans couldn't be tidied: {e}");
            }
            if paypal::on() && let Err(e) = super::credits::tidy(&state).await {
                tracing::warn!("credit packs couldn't be tidied: {e}");
            }
            _ = tokio::task::spawn_blocking(crate::agent::browser::tidy).await;
            tokio::time::sleep(std::time::Duration::from_secs(1800)).await;
        }
    });
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/billing/plan", get(plan))
        .route("/workspaces/{id}/billing/quote", post(quote))
        .route("/workspaces/{id}/billing/checkout", post(checkout))
        .route("/workspaces/{id}/billing/refresh", post(refresh))
        .route("/workspaces/{id}/billing/cancel", post(cancel))
        .route("/workspaces/{id}/billing/seats", post(seats))
        .route("/workspaces/{id}/billing/invoices/{iid}/pay", post(pay_invoice))
        .route("/workspaces/{id}/billing/invoices/{iid}/paid", post(invoice_paid))
        .route("/webhooks/paypal", post(webhook))
}

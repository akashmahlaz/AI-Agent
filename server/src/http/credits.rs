//! Credits: what a workspace may still spend on lovecode's models.
//!
//! One credit is one cent of what the model's provider charges for a request,
//! so a task costs what it really used and nothing else. A plan brings credits
//! each month; the month begins on the day the plan did (Free: on the 1st).
//! What a paid plan leaves unused stays for one more month. Packs, bought or
//! given, are used after the plan's credits, the soonest to end first.
//!
//! Nothing stops in the middle for lack of credits: a task that began goes on
//! a little past the end, then waits at a safe point for more
//! (`agent/runner.rs`). People's own keys and models that cost nothing work
//! with no credits at all, and so do providers an admin opened to everyone
//! (`platform_providers.unlimited`): their requests are kept as not `counted`.

use std::sync::LazyLock;
use std::time::{Duration, Instant};

use axum::{
    Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{get, post},
};
use chrono::{DateTime, Datelike, Months, NaiveDate, Utc};
use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    checkout, paypal, perm,
    plans::{self, Plan},
};
use crate::{
    agent::ours::{self, Room},
    http::error::{AppError, AppResult},
    state::AppState,
};

/// One credit in millionths of a dollar.
pub const CREDIT: i64 = 10_000;
/// Credits in a pack for each dollar: the same rate as the Starter plan's.
pub const PER_DOLLAR: i64 = 60;
/// The packs on sale, in dollars.
pub const PACKS: [i64; 3] = [5, 10, 25];
/// Months a bought pack lasts.
const PACK_MONTHS: u32 = 12;
/// The most a task that began may go past the end, in credits. Ours to pay.
const LEEWAY: i64 = 300;
/// Months looked back for what was left.
const LOOK_BACK: i64 = 3;
const KEEP: Duration = Duration::from_secs(15);

/// Credits a month: Team and Enterprise for each member. `trial` is for a
/// whole trial, and once per person, however many teams they try.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Allowance {
    /// Off: use is counted, and nothing is refused for it.
    pub on: bool,
    pub free: i64,
    pub starter: i64,
    pub pro: i64,
    pub team: i64,
    pub trial: i64,
}

impl Default for Allowance {
    fn default() -> Self {
        Allowance { on: true, free: 100, starter: 300, pro: 1500, team: 2500, trial: 500 }
    }
}

impl Allowance {
    /// A plan's credits, and whether each member brings them.
    pub fn of(&self, plan: Plan) -> (i64, bool) {
        match plan {
            Plan::Free => (self.free, false),
            Plan::Starter => (self.starter, false),
            Plan::Pro => (self.pro, false),
            Plan::Trial => (self.trial, false),
            Plan::Team | Plan::Enterprise => (self.team, true),
        }
    }
}

/// Where a workspace stands in its month. Amounts are millionths of a dollar.
#[derive(Clone, Debug)]
pub struct Standing {
    pub plan: Plan,
    /// What the plan brings each month, and what last month left of it.
    pub limit: i64,
    pub carried: i64,
    /// Taken from those two this month, and from packs.
    pub used: i64,
    pub pack_used: i64,
    /// Left in packs, and when the first of them ends.
    pub packs: i64,
    pub pack_ends: Option<DateTime<Utc>>,
    pub since: DateTime<Utc>,
    /// None: a trial's credits come once.
    pub resets: Option<DateTime<Utc>>,
}

impl Standing {
    fn room(&self) -> i64 {
        self.limit + self.carried
    }

    pub fn left(&self) -> i64 {
        (self.room() - self.used).max(0) + self.packs
    }

    pub fn percent(&self) -> f64 {
        let all = self.room() + self.packs + self.pack_used;
        match (ours::allowance().on, all) {
            (false, _) => 0.0,
            (true, ..=0) => 100.0,
            (true, all) => ((all - self.left()) as f64 * 100.0 / all as f64).clamp(0.0, 100.0),
        }
    }

    /// Whether something that needs `room` may not go on.
    fn over(&self, room: Room) -> bool {
        let past = match room {
            Room::New => 0,
            Room::Task | Room::Terminal => (self.limit / 2).min(LEEWAY * CREDIT),
        };
        self.left() <= 0 && self.used >= self.room() + past
    }
}

static KNOWN: LazyLock<DashMap<Uuid, (Instant, Standing)>> = LazyLock::new(DashMap::new);

/// Counts anew the next time it is asked.
pub fn forget(ws: Uuid) {
    KNOWN.remove(&ws);
}

/// The starts of the plan's months up to the one now is in, the oldest first,
/// and when that one ends.
fn months(since: DateTime<Utc>, now: DateTime<Utc>) -> (Vec<DateTime<Utc>>, DateTime<Utc>) {
    let at = |n: i64| since.checked_add_months(Months::new(n.max(0) as u32)).unwrap_or(since);
    let mut n = (i64::from(now.year()) - i64::from(since.year())) * 12 + i64::from(now.month()) - i64::from(since.month());
    if at(n) > now {
        n -= 1;
    }
    let n = n.max(0);
    (((n - LOOK_BACK).max(0)..=n).map(at).collect(), at(n + 1))
}

/// What is left of a month's credits after `used`. What came with it from the
/// month before is used first and ends with it.
fn leaves(limit: i64, carried: i64, used: i64) -> i64 {
    (limit - (used - carried).max(0)).clamp(0, limit)
}

fn first_of(d: NaiveDate) -> DateTime<Utc> {
    d.with_day(1).and_then(|d| d.and_hms_opt(0, 0, 0)).map(|d| d.and_utc()).unwrap_or_default()
}

pub async fn standing(db: &PgPool, ws: Uuid) -> AppResult<Standing> {
    if let Some(hit) = KNOWN.get(&ws).filter(|h| h.0.elapsed() < KEEP) {
        return Ok(hit.1.clone());
    }
    let s = count(db, ws).await?;
    KNOWN.insert(ws, (Instant::now(), s.clone()));
    Ok(s)
}

async fn count(db: &PgPool, ws: Uuid) -> AppResult<Standing> {
    let now = Utc::now();
    let (plan, began) = plans::since(db, ws).await?;
    let (each, per_member) = ours::allowance().of(plan);
    let limit = CREDIT * if per_member { each * seats(db, ws).await? } else { each };
    let month = first_of(now.date_naive());
    let (mut used, mut pack_used, mut carried) = (0, 0, 0);
    let (since, resets) = match plan {
        // What costs nothing is given to a person and not to a workspace, or
        // a new workspace would be new money: Free counts all the free
        // workspaces of whoever made this one, and a trial all their trials.
        Plan::Free | Plan::Trial => {
            let (kind, from) = match plan {
                Plan::Free => ("(o.plan = 'free' or o.plan_until < now() or (o.plan = 'trial' and coalesce(o.trial_ends_at, now()) <= now()))", month),
                _ => ("o.plan = 'trial'", DateTime::UNIX_EPOCH),
            };
            (used, pack_used) = sqlx::query_as(sqlx::AssertSqlSafe(format!(
                "select coalesce(sum(cost_micros - pack_micros), 0)::int8, coalesce(sum(pack_micros), 0)::int8 from provider_requests
                  where provider = 'lovecode' and counted and created_at >= $2 and workspace_id in
                        (select $1::uuid union select o.id from workspaces w join workspaces o on o.created_by = w.created_by where w.id = $1 and o.enterprise_id is null and {kind})"
            )))
            .bind(ws)
            .bind(from)
            .fetch_one(db)
            .await?;
            (from, (plan == Plan::Free).then(|| months(month, now).1))
        }
        _ => {
            let (starts, end) = months(began.unwrap_or(month), now);
            let rows: Vec<(i32, i64, i64)> = sqlx::query_as(
                "select width_bucket(created_at, $2::timestamptz[]), coalesce(sum(cost_micros - pack_micros), 0)::int8, coalesce(sum(pack_micros), 0)::int8 from provider_requests
                  where workspace_id = $1 and provider = 'lovecode' and counted and created_at >= $3 group by 1",
            )
            .bind(ws)
            .bind(&starts)
            .bind(starts[0])
            .fetch_all(db)
            .await?;
            for n in 1..=starts.len() {
                let (u, p) = rows.iter().find(|r| r.0 as usize == n).map_or((0, 0), |r| (r.1, r.2));
                if n < starts.len() {
                    carried = leaves(limit, carried, u);
                } else {
                    (used, pack_used) = (u, p);
                }
            }
            (starts[starts.len() - 1], Some(end))
        }
    };
    let (packs, pack_ends): (i64, Option<DateTime<Utc>>) =
        sqlx::query_as("select coalesce(sum(left_micros), 0)::int8, min(expires_at) from credit_packs where workspace_id = $1 and status = 'open' and left_micros > 0 and expires_at > now()").bind(ws).fetch_one(db).await?;
    Ok(Standing { plan, limit, carried, used, pack_used, packs, pack_ends, since, resets })
}

/// Members, or the seats paid for when those are more.
async fn seats(db: &PgPool, ws: Uuid) -> AppResult<i64> {
    let paid = checkout::paid_seats(db, ws).await?.unwrap_or(0);
    Ok(super::billing::seats(db, ws).await?.max(paid).max(1))
}

/// Takes a request's cost, and says how much of it came out of packs. That
/// amount is kept with the request, so the plan's credits and the packs are
/// never both charged for it.
pub async fn take(db: &PgPool, ws: Uuid, cost: i64) -> AppResult<i64> {
    let s = standing(db, ws).await?;
    if s.packs <= 0 || s.used + cost <= s.room() {
        if let Some(mut k) = KNOWN.get_mut(&ws) {
            k.1.used += cost;
        }
        return Ok(0);
    }
    let mut tx = db.begin().await?;
    sqlx::query("select pg_advisory_xact_lock(hashtextextended($1, 7))").bind(ws.to_string()).execute(&mut *tx).await?;
    let s = count(db, ws).await?;
    let past = (s.used + cost - s.room()).clamp(0, cost);
    let taken: i64 = sqlx::query_scalar(
        "with p as (select id, left_micros, sum(left_micros) over (order by expires_at, id) - left_micros as before
                      from credit_packs where workspace_id = $1 and status = 'open' and left_micros > 0 and expires_at > now()),
              t as (update credit_packs c set left_micros = c.left_micros - least(p.left_micros, $2 - p.before)
                      from p where c.id = p.id and p.before < $2 returning least(p.left_micros, $2 - p.before) as n)
         select coalesce(sum(n), 0)::int8 from t",
    )
    .bind(ws)
    .bind(past)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    let now = Standing { used: s.used + cost - taken, pack_used: s.pack_used + taken, packs: s.packs - taken, ..s };
    KNOWN.insert(ws, (Instant::now(), now));
    Ok(taken)
}

/// Whether the credits are finished, and how that is said: when new ones
/// come, and what to do until then.
pub async fn used_up(db: &PgPool, ws: Uuid, room: Room) -> AppResult<Option<String>> {
    if !ours::allowance().on {
        return Ok(None);
    }
    let s = standing(db, ws).await?;
    if !s.over(room) {
        return Ok(None);
    }
    let back = s.resets.map(|d| format!(" New ones come on {}.", d.format("%-d %B"))).unwrap_or_default();
    let now = match s.plan {
        Plan::Free => "choose a plan, from $5 a month, or add credits",
        Plan::Trial => "choose the Team plan, or add credits",
        _ => "add credits",
    };
    Ok(Some(format!("The {} {} credits are used.{back} To go on now, {now}. Your own model key works without credits.", whole(s.room()), s.plan.name())))
}

/// `1,500`: whole credits, for sentences.
pub fn whole(micros: i64) -> String {
    let n = (micros / CREDIT).to_string();
    let mut out = String::new();
    for (i, c) in n.chars().enumerate() {
        if i > 0 && (n.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// Credits as the pages get them, to a hundredth.
pub fn num(micros: i64) -> f64 {
    (micros as f64 / (CREDIT as f64 / 100.0)).round() / 100.0
}

/// Where the workspace stands, for every place that shows it.
pub async fn json(db: &PgPool, ws: Uuid) -> AppResult<Value> {
    let s = standing(db, ws).await?;
    let now = Utc::now();
    // The pace of the last week, or of the plan's month while it is younger.
    let from = s.since.max(now - chrono::Duration::days(7));
    let lately: i64 = sqlx::query_scalar("select coalesce(sum(cost_micros), 0)::int8 from provider_requests where workspace_id = $1 and provider = 'lovecode' and counted and created_at >= $2").bind(ws).bind(from).fetch_one(db).await?;
    let days = ((now - from).num_minutes() as f64 / 1440.0).max(1.0);
    let pace = lately as f64 / days;
    let ends = (pace > 0.0 && s.left() > 0).then(|| now + chrono::Duration::minutes((s.left() as f64 / pace * 1440.0).min(5e6) as i64)).filter(|d| s.resets.is_none_or(|r| *d < r));
    let on = ours::allowance().on;
    Ok(json!({
        "on": on, "plan": s.plan.key(), "planName": s.plan.name(),
        "limit": num(s.limit), "carried": num(s.carried), "used": num(s.used + s.pack_used), "packs": num(s.packs), "packEnds": s.pack_ends,
        "left": num(s.left()), "percent": s.percent().round(), "since": s.since, "resets": s.resets,
        // What still works when they are finished.
        "free": ours::without_credits(s.plan).map(|m| m.name),
        "perDay": num(pace as i64), "runsOut": ends.filter(|_| on),
    }))
}

// ---------------------------------------------------------------------------
// Packs
// ---------------------------------------------------------------------------

/// Gives a workspace credits that are not for sale.
pub async fn give(tx: &mut sqlx::PgConnection, ws: Uuid, by: Option<Uuid>, kind: &str, micros: i64, ends: DateTime<Utc>, note: &str) -> AppResult<()> {
    if micros <= 0 {
        return Ok(());
    }
    sqlx::query("insert into credit_packs (id, workspace_id, user_id, kind, micros, left_micros, note, expires_at) values ($1, $2, $3, $4, $5, $5, $6, $7)")
        .bind(Uuid::now_v7())
        .bind(ws)
        .bind(by)
        .bind(kind)
        .bind(micros)
        .bind(note)
        .bind(ends)
        .execute(tx)
        .await?;
    forget(ws);
    Ok(())
}

/// What a paid plan still has for the plan that follows it, and for how many
/// months: what is left of its month, and the whole months to come of a year
/// paid ahead.
pub async fn leftover(db: &PgPool, ws: Uuid) -> AppResult<(i64, u32)> {
    let s = count(db, ws).await?;
    if matches!(s.plan, Plan::Free | Plan::Trial) {
        return Ok((0, 0));
    }
    let left = (s.room() - s.used).max(0);
    let paid: Option<DateTime<Utc>> = sqlx::query_scalar("select max(paid_until) from plan_subscriptions where workspace_id = $1 and plan = $2 and period = 'yearly' and status = 'active'").bind(ws).bind(s.plan.key()).fetch_one(db).await?;
    let (Some(paid), Some(end)) = (paid, s.resets) else { return Ok((left, 1)) };
    // The last month counts when it is a day short: PayPal's clock isn't ours.
    let ahead = (1..=12).take_while(|n| end + Months::new(*n) <= paid + chrono::Duration::days(1)).count() as i64;
    Ok((left + ahead * s.limit, if ahead > 0 { PACK_MONTHS } else { 1 }))
}

/// GET /me/credits: the current workspace's, for everyone in it.
async fn mine(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::current(&state, &auth).await?;
    Ok(Json(json(&state.db, m.workspace_id).await?))
}

#[derive(Deserialize)]
struct Buy {
    dollars: i64,
}

/// POST /workspaces/{id}/billing/credits {dollars}: the PayPal page to pay
/// for a pack on.
async fn buy(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<Buy>) -> AppResult<Json<Value>> {
    let (auth, m) = checkout::owner(&state, &headers, ws).await?;
    super::limit::check(&[(&format!("checkout:{}", auth.user_id), 20, Duration::from_secs(3600))])?;
    checkout::confirmed(&state, auth.user_id).await?;
    if !PACKS.contains(&b.dollars) {
        return Err(AppError::BadRequest("Choose one of the packs.".into()));
    }
    let pp = paypal::need()?;
    let (id, micros) = (Uuid::now_v7(), b.dollars * PER_DOLLAR * CREDIT);
    let v = pp.order(id, &format!("{} lovecode credits", whole(micros)), b.dollars * 100, &checkout::page(&state, &m, &format!("credits={id}")), &checkout::page(&state, &m, "paypal=cancelled")).await?;
    let (Some(order), Some(url)) = (v["id"].as_str(), paypal::approve_link(&v)) else {
        return Err(AppError::ServiceUnavailable("PayPal didn't open its page. Nothing was charged; try again.".into()));
    };
    sqlx::query("insert into credit_packs (id, workspace_id, user_id, kind, status, micros, left_micros, price_cents, order_id, expires_at) values ($1, $2, $3, 'bought', 'pending', $4, $4, $5, $6, $7)")
        .bind(id)
        .bind(ws)
        .bind(auth.user_id)
        .bind(micros)
        .bind((b.dollars * 100) as i32)
        .bind(order)
        .bind(Utc::now() + Months::new(PACK_MONTHS))
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "approveUrl": url })))
}

/// Takes the payment agreed to at PayPal and opens the pack, once.
async fn settle(state: &AppState, id: Uuid) -> AppResult<bool> {
    let r = sqlx::query("select workspace_id, order_id, price_cents, micros, status from credit_packs where id = $1 and kind = 'bought'").bind(id).fetch_optional(&state.db).await?;
    let Some(r) = r else { return Err(AppError::NotFound("no such pack".into())) };
    if r.try_get::<String, _>("status")? != "pending" {
        return Ok(true);
    }
    let Some(order) = r.try_get::<Option<String>, _>("order_id")? else { return Ok(false) };
    let Some(cap) = checkout::captured(&order, id, i64::from(r.try_get::<i32, _>("price_cents")?)).await? else { return Ok(false) };
    let ws: Uuid = r.try_get("workspace_id")?;
    checkout::keep_payment(state, ws, checkout::For::Pack(id), &cap).await?;
    let opened = sqlx::query("update credit_packs set status = 'open', expires_at = now() + make_interval(months => $2) where id = $1 and status = 'pending'").bind(id).bind(PACK_MONTHS as i32).execute(&state.db).await?.rows_affected();
    if opened == 1 {
        audit::write(&state.db, Audit::system("billing.credits_bought").workspace(ws).target("credits", id, None).after(json!({ "credits": r.try_get::<i64, _>("micros")? / CREDIT }))).await?;
        forget(ws);
        super::run_gate::slot_freed();
    }
    Ok(true)
}

/// POST /workspaces/{id}/billing/credits/{pack}/paid: back from PayPal.
async fn paid(State(state): State<AppState>, headers: HeaderMap, Path((ws, id)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    checkout::owner(&state, &headers, ws).await?;
    let here: bool = sqlx::query_scalar("select exists (select 1 from credit_packs where id = $1 and workspace_id = $2)").bind(id).bind(ws).fetch_one(&state.db).await?;
    if !here {
        return Err(AppError::NotFound("no such pack".into()));
    }
    let paid = settle(&state, id).await?;
    Ok(Json(json!({ "paid": paid, "credits": json(&state.db, ws).await? })))
}

/// Packs somebody agreed to pay for and never came back from PayPal.
pub async fn tidy(state: &AppState) -> AppResult<()> {
    let open: Vec<Uuid> = sqlx::query_scalar("select id from credit_packs where status = 'pending' and created_at > now() - interval '3 hours'").fetch_all(&state.db).await?;
    for id in open {
        if let Err(e) = settle(state, id).await {
            tracing::warn!(%id, "a credit pack couldn't be checked: {e}");
        }
    }
    sqlx::query("delete from credit_packs where status = 'pending' and created_at < now() - interval '3 days'").execute(&state.db).await?;
    Ok(())
}

/// A payment PayPal gave back: what is left of its pack goes too.
pub async fn refunded(state: &AppState, payment: &str) -> AppResult<()> {
    let ws: Option<Uuid> = sqlx::query_scalar("update credit_packs c set status = 'refunded' from payments p where p.pack_id = c.id and p.provider_id = $1 returning c.workspace_id").bind(payment).fetch_optional(&state.db).await?;
    if let Some(ws) = ws {
        sqlx::query("update payments set status = 'refunded' where provider_id = $1").bind(payment).execute(&state.db).await?;
        forget(ws);
    }
    Ok(())
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/me/credits", get(mine))
        .route("/workspaces/{id}/billing/credits", post(buy))
        .route("/workspaces/{id}/billing/credits/{pack}/paid", post(paid))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(s: &str) -> DateTime<Utc> {
        format!("{s}T10:00:00Z").parse().unwrap()
    }

    #[test]
    fn a_plans_month_begins_on_its_own_day() {
        let (starts, end) = months(day("2027-01-31"), day("2027-03-01"));
        assert_eq!((starts, end), (vec![day("2027-01-31"), day("2027-02-28")], day("2027-03-31")));
        let (starts, end) = months(day("2026-01-14"), day("2027-01-02"));
        assert_eq!((starts.len(), starts[3], end), (4, day("2026-12-14"), day("2027-01-14")));
        assert_eq!(months(day("2027-01-02"), day("2027-01-02")).0.len(), 1);
    }

    #[test]
    fn unused_credits_stay_one_more_month() {
        assert_eq!(leaves(1500, 0, 400), 1100);
        // What came along is used first, and doesn't pile up.
        assert_eq!(leaves(1500, 1100, 400), 1500);
        assert_eq!(leaves(1500, 1100, 1300), 1300);
        assert_eq!(leaves(1500, 0, 1700), 0);
    }

    #[test]
    fn work_goes_on_a_little_past_the_end() {
        let s = |used, packs| Standing { plan: Plan::Starter, limit: 300 * CREDIT, carried: 0, used: used * CREDIT, pack_used: 0, packs: packs * CREDIT, pack_ends: None, since: Utc::now(), resets: None };
        assert!(!s(299, 0).over(Room::New) && s(300, 0).over(Room::New));
        assert!(!s(440, 0).over(Room::Task) && s(450, 0).over(Room::Task));
        assert!(!s(900, 1).over(Room::New), "a pack carries on");
        assert_eq!((whole(1_500 * CREDIT), num(12_345)), ("1,500".into(), 1.23));
    }
}

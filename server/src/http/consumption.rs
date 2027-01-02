//! The console's Usage page: what people consume, what it costs lovecode and
//! what it brings in, who uses most, on which models, and what keeps failing.
//!
//! It counts requests to models. What people wrote is never shown here, and
//! neither are the errors of their own providers, which may hold their data.

use axum::{
    Json, Router,
    extract::{Query, State},
    http::HeaderMap,
    routing::get,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{credits, error::AppResult};
use crate::state::AppState;

const PEOPLE: i64 = 100;

#[derive(Deserialize)]
struct Ask {
    #[serde(default)]
    days: i32,
    /// Only this person's.
    user: Option<Uuid>,
}

/// GET /platform/usage?days=1|7|30|90&user=
async fn usage(State(state): State<AppState>, headers: HeaderMap, Query(a): Query<Ask>) -> AppResult<Json<Value>> {
    super::console::admin(&state, &headers).await?;
    let days = if matches!(a.days, 1 | 7 | 90) { a.days } else { 30 };
    let db = &state.db;
    // Whole days, today the last of them; the same number before for comparing.
    let totals = async {
        sqlx::query(
            "with t as (select date_trunc('day', now()) - make_interval(days => $1 - 1) as at)
             select p.created_at >= (select at from t) as now,
                    coalesce(sum(cost_micros) filter (where provider = 'lovecode'), 0)::int8 as cost,
                    coalesce(sum(pack_micros), 0)::int8 as packs,
                    count(*) filter (where provider = 'lovecode') as ours, count(*) filter (where provider <> 'lovecode') as own,
                    count(*) filter (where status not between 200 and 299) as failed,
                    coalesce(sum(prompt_tokens), 0)::int8 as tin, coalesce(sum(completion_tokens), 0)::int8 as tout, coalesce(sum(cached_tokens), 0)::int8 as cached,
                    count(distinct user_id) as people,
                    count(*) filter (where provider = 'lovecode' and cost_micros is null and status between 200 and 299) as unpriced
               from provider_requests p
              where p.created_at >= (select at from t) - make_interval(days => $1) and ($2::uuid is null or p.user_id = $2) group by 1",
        )
        .bind(days)
        .bind(a.user)
        .fetch_all(db)
        .await
    };
    let tasks = async {
        sqlx::query(
            "with t as (select date_trunc('day', now()) - make_interval(days => $1 - 1) as at)
             select r.created_at >= (select at from t) as now, count(*) as tasks, count(*) filter (where status = 'failed') as failed, count(*) filter (where status = 'cancelled') as stopped
               from runs r where r.parent_run_id is null and r.created_at >= (select at from t) - make_interval(days => $1) and ($2::uuid is null or r.user_id = $2) group by 1",
        )
        .bind(days)
        .bind(a.user)
        .fetch_all(db)
        .await
    };
    let by_day = async {
        sqlx::query(
            "with d as (select generate_series(date_trunc('day', now()) - make_interval(days => $1 - 1), date_trunc('day', now()), interval '1 day') as at),
                  u as (select date_trunc('day', created_at) as at, sum(cost_micros) filter (where provider = 'lovecode') as cost, count(*) as requests, count(distinct user_id) as people
                          from provider_requests where created_at >= date_trunc('day', now()) - make_interval(days => $1 - 1) and ($2::uuid is null or user_id = $2) group by 1)
             select d.at::date as day, coalesce(u.cost, 0)::int8 as cost, coalesce(u.requests, 0) as requests, coalesce(u.people, 0) as people from d left join u using (at) order by 1",
        )
        .bind(days)
        .bind(a.user)
        .fetch_all(db)
        .await
    };
    let people = async {
        sqlx::query(
            "with p as (select user_id, coalesce(sum(cost_micros) filter (where provider = 'lovecode'), 0)::int8 as cost, count(*) filter (where provider = 'lovecode') as ours,
                               count(*) filter (where provider <> 'lovecode') as own, count(*) filter (where status not between 200 and 299) as failed,
                               (coalesce(sum(prompt_tokens), 0) + coalesce(sum(completion_tokens), 0))::int8 as tokens, max(created_at) as last,
                               mode() within group (order by model) as model, count(*) over () as total
                          from provider_requests where created_at >= date_trunc('day', now()) - make_interval(days => $1 - 1) and user_id is not null and ($2::uuid is null or user_id = $2)
                         group by user_id order by cost desc, tokens desc limit $3)
             select p.*, u.email, u.display_name, w.id as ws, w.plan,
                    (select count(*) from runs r where r.user_id = p.user_id and r.parent_run_id is null and r.created_at >= date_trunc('day', now()) - make_interval(days => $1 - 1)) as tasks
               from p join users u on u.id = p.user_id left join workspaces w on w.created_by = u.id and w.kind = 'personal' order by p.cost desc, p.tokens desc",
        )
        .bind(days)
        .bind(a.user)
        .bind(PEOPLE)
        .fetch_all(db)
        .await
    };
    let models = async {
        sqlx::query(
            "select p.provider = 'lovecode' as ours, coalesce(m.name, p.model, 'Unknown') as model, case when p.provider = 'lovecode' then v.name end as via,
                    coalesce(sum(p.cost_micros) filter (where p.provider = 'lovecode'), 0)::int8 as cost, count(*) as requests, count(*) filter (where p.status not between 200 and 299) as failed,
                    (coalesce(sum(p.prompt_tokens), 0) + coalesce(sum(p.completion_tokens), 0))::int8 as tokens, count(distinct p.user_id) as people,
                    percentile_cont(0.5) within group (order by p.ttft_ms) filter (where p.status between 200 and 299) as first_ms
               from provider_requests p left join platform_models m on m.id = p.platform_model left join platform_providers v on v.id = m.provider_id
              where p.created_at >= date_trunc('day', now()) - make_interval(days => $1 - 1) and ($2::uuid is null or p.user_id = $2)
              group by 1, 2, 3 order by cost desc, requests desc limit 40",
        )
        .bind(days)
        .bind(a.user)
        .fetch_all(db)
        .await
    };
    let errors = async {
        sqlx::query(
            "select coalesce(m.name, p.model, 'Unknown') as model, v.name as via, p.status, left(regexp_replace(coalesce(p.error, ''), '\\s+', ' ', 'g'), 240) as error, count(*) as times, count(distinct p.user_id) as people, max(p.created_at) as last
               from provider_requests p left join platform_models m on m.id = p.platform_model left join platform_providers v on v.id = m.provider_id
              where p.provider = 'lovecode' and p.status not between 200 and 299 and p.created_at >= date_trunc('day', now()) - make_interval(days => $1 - 1) and ($2::uuid is null or p.user_id = $2)
              group by 1, 2, 3, 4 order by times desc, last desc limit 12",
        )
        .bind(days)
        .bind(a.user)
        .fetch_all(db)
        .await
    };
    let paid = async {
        sqlx::query_scalar::<_, i64>("select coalesce(sum(amount_cents), 0)::int8 from payments where status = 'completed' and paid_at >= date_trunc('day', now()) - make_interval(days => $1 - 1)").bind(days).fetch_one(db).await
    };
    let (totals, tasks, by_day, people, models, errors, paid) = tokio::try_join!(totals, tasks, by_day, people, models, errors, paid)?;

    let sums = |now: bool| -> Result<Value, sqlx::Error> {
        let r = totals.iter().find(|r| r.try_get::<bool, _>("now").ok() == Some(now));
        let t = tasks.iter().find(|r| r.try_get::<bool, _>("now").ok() == Some(now));
        let n = |r: Option<&sqlx::postgres::PgRow>, k: &str| r.map_or(Ok(0), |r| r.try_get::<i64, _>(k));
        Ok(json!({
            "costMicros": n(r, "cost")?, "packMicros": n(r, "packs")?, "requests": n(r, "ours")?, "ownRequests": n(r, "own")?, "failedRequests": n(r, "failed")?, "unpriced": n(r, "unpriced")?,
            "tokensIn": n(r, "tin")?, "tokensOut": n(r, "tout")?, "tokensCached": n(r, "cached")?, "people": n(r, "people")?,
            "tasks": n(t, "tasks")?, "failedTasks": n(t, "failed")?, "stoppedTasks": n(t, "stopped")?,
        }))
    };
    // How much of their credits the heaviest have taken. A few at a time.
    let mut list = Vec::with_capacity(people.len());
    for r in &people {
        let ws: Option<Uuid> = r.try_get("ws")?;
        let used = match ws {
            Some(ws) if list.len() < 50 => credits::standing(db, ws).await.ok().map(|s| s.percent().round()),
            _ => None,
        };
        list.push(json!({
            "id": r.try_get::<Uuid, _>("user_id")?, "email": r.try_get::<String, _>("email")?, "name": r.try_get::<Option<String>, _>("display_name")?, "plan": r.try_get::<Option<String>, _>("plan")?, "workspaceId": ws,
            "costMicros": r.try_get::<i64, _>("cost")?, "requests": r.try_get::<i64, _>("ours")?, "ownRequests": r.try_get::<i64, _>("own")?, "failed": r.try_get::<i64, _>("failed")?,
            "tokens": r.try_get::<i64, _>("tokens")?, "tasks": r.try_get::<i64, _>("tasks")?, "model": r.try_get::<Option<String>, _>("model")?, "lastAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("last")?, "creditsUsed": used,
        }));
    }
    Ok(Json(json!({
        "days": days, "now": sums(true)?, "before": sums(false)?,
        // Payments are the workspace's, not one person's.
        "paidCents": a.user.is_none().then_some(paid),
        "byDay": by_day.iter().map(|d| Ok(json!({ "day": d.try_get::<chrono::NaiveDate, _>("day")?, "costMicros": d.try_get::<i64, _>("cost")?, "requests": d.try_get::<i64, _>("requests")?, "people": d.try_get::<i64, _>("people")? }))).collect::<Result<Vec<_>, sqlx::Error>>()?,
        "people": list, "peopleTotal": people.first().map(|r| r.try_get::<i64, _>("total")).transpose()?.unwrap_or(0),
        "models": models.iter().map(|m| Ok(json!({
            "model": m.try_get::<String, _>("model")?, "ours": m.try_get::<bool, _>("ours")?, "via": m.try_get::<Option<String>, _>("via")?, "costMicros": m.try_get::<i64, _>("cost")?, "requests": m.try_get::<i64, _>("requests")?,
            "failed": m.try_get::<i64, _>("failed")?, "tokens": m.try_get::<i64, _>("tokens")?, "people": m.try_get::<i64, _>("people")?, "firstMs": m.try_get::<Option<f64>, _>("first_ms")?,
        }))).collect::<Result<Vec<_>, sqlx::Error>>()?,
        "errors": errors.iter().map(|e| Ok(json!({
            "model": e.try_get::<String, _>("model")?, "via": e.try_get::<Option<String>, _>("via")?, "status": e.try_get::<i32, _>("status")?, "error": e.try_get::<String, _>("error")?,
            "times": e.try_get::<i64, _>("times")?, "people": e.try_get::<i64, _>("people")?, "lastAt": e.try_get::<chrono::DateTime<chrono::Utc>, _>("last")?,
        }))).collect::<Result<Vec<_>, sqlx::Error>>()?,
    })))
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/platform/usage", get(usage))
}

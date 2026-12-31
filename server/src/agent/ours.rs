//! lovecode's own models: the providers and models a platform admin sets up
//! in /console, which people pick as `lovecode/<slug>`.
//!
//! A run only ever carries the slug. The real model, its address and its key
//! are put in by the gateway as the request leaves, so none of them is in a
//! task's row, its events or its workspace. Every request is priced with the
//! model's own prices and counted against the plan's monthly allowance.

use std::sync::{Arc, LazyLock, RwLock};
use std::time::{Duration, Instant};

use anyhow::Result;
use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::http::plans::Plan;

/// The provider name people see and tasks keep.
pub const NAME: &str = "lovecode";

/// How many running tasks may still go past the allowance, in millionths of
/// a dollar: one that started inside it isn't cut off half way.
const LEEWAY: i64 = 3_000_000;

/// How far past the allowance a request may go.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Room {
    /// Something new: it has to fit.
    New,
    /// A task of ours, already at work.
    Task,
    /// `love` in the middle of its work. That is the program's own word for
    /// it, so it gets less.
    Terminal,
}

#[derive(Clone, Debug)]
pub struct Ours {
    pub slug: String,
    pub model: String,
    pub name: String,
    pub description: String,
    pub min_plan: String,
    pub base_url: String,
    pub api_style: String,
    pub auth_header: Option<String>,
    sealed: String,
    pub price_in: i64,
    pub price_out: i64,
    pub price_cached: Option<i64>,
    pub context: Option<usize>,
    pub is_default: bool,
}

impl Ours {
    pub fn key(&self) -> Result<String> {
        crate::http::settings::open_key(&self.sealed).map_err(|e| anyhow::anyhow!("{e}"))
    }

    /// Millionths of a dollar. `prompt` includes the cached tokens.
    pub fn cost(&self, prompt: u64, completion: u64, cached: u64) -> i64 {
        let cached = cached.min(prompt);
        let sum = (prompt - cached) as i128 * self.price_in as i128
            + cached as i128 * self.price_cached.unwrap_or(self.price_in) as i128
            + completion as i128 * self.price_out as i128;
        (sum / 1_000_000) as i64
    }

    pub fn allows(&self, plan: Plan) -> bool {
        rank(plan) >= match self.min_plan.as_str() {
            "team" => 2,
            "pro" => 1,
            _ => 0,
        }
    }
}

fn rank(p: Plan) -> u8 {
    match p {
        Plan::Free => 0,
        Plan::Pro => 1,
        Plan::Team | Plan::Trial | Plan::Enterprise => 2,
    }
}

/// What a month includes, in cents: Team and Enterprise per member. `trial`
/// is for a whole trial, and once per person, however many teams they try.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Allowance {
    pub free: i64,
    pub pro: i64,
    pub team: i64,
    #[serde(default = "trial")]
    pub trial: i64,
}

fn trial() -> i64 {
    500
}

impl Default for Allowance {
    fn default() -> Self {
        Allowance { free: 100, pro: 1500, team: 1500, trial: trial() }
    }
}

#[derive(Default)]
struct Known {
    models: Arc<Vec<Ours>>,
    allowance: Allowance,
}

static KNOWN: LazyLock<RwLock<Known>> = LazyLock::new(Default::default);
/// Spent this month per workspace, briefly.
static SPENT: LazyLock<DashMap<Uuid, (Instant, i64)>> = LazyLock::new(DashMap::new);

/// Reads the models again: at startup, after a change, and every half minute
/// (another server may have changed them).
pub async fn load(db: &PgPool) -> Result<()> {
    let rows = sqlx::query(
        "select m.slug, m.model, m.name, m.description, m.min_plan, m.price_in, m.price_out, m.price_cached, m.context_tokens, m.is_default,
                p.base_url, p.api_style, p.auth_header, p.api_key_ciphertext
           from platform_models m join platform_providers p on p.id = m.provider_id
          where m.enabled and p.enabled and coalesce(p.api_key_ciphertext, '') <> ''
          order by m.sort, m.name",
    )
    .fetch_all(db)
    .await?;
    let models = rows
        .iter()
        .map(|r| {
            Ok(Ours {
                slug: r.try_get("slug")?,
                model: r.try_get("model")?,
                name: r.try_get("name")?,
                description: r.try_get("description")?,
                min_plan: r.try_get("min_plan")?,
                base_url: r.try_get("base_url")?,
                api_style: r.try_get("api_style")?,
                auth_header: r.try_get("auth_header")?,
                sealed: r.try_get("api_key_ciphertext")?,
                price_in: r.try_get("price_in")?,
                price_out: r.try_get("price_out")?,
                price_cached: r.try_get("price_cached")?,
                context: r.try_get::<Option<i32>, _>("context_tokens")?.map(|c| c as usize),
                is_default: r.try_get("is_default")?,
            })
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;
    let allowance: Option<serde_json::Value> = sqlx::query_scalar("select value from platform_settings where key = 'allowance'").fetch_optional(db).await?;
    let allowance = allowance.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
    if let Ok(mut k) = KNOWN.write() {
        *k = Known { models: Arc::new(models), allowance };
    }
    Ok(())
}

pub fn spawn_jobs(db: PgPool) {
    tokio::spawn(async move {
        loop {
            if let Err(e) = load(&db).await {
                tracing::warn!("could not read lovecode's models: {e:#}");
            }
            tokio::time::sleep(Duration::from_secs(30)).await;
        }
    });
}

pub fn all() -> Arc<Vec<Ours>> {
    KNOWN.read().map(|k| k.models.clone()).unwrap_or_default()
}

pub fn get(slug: &str) -> Option<Ours> {
    all().iter().find(|m| m.slug == slug).cloned()
}

pub fn allowance() -> Allowance {
    KNOWN.read().map(|k| k.allowance).unwrap_or_default()
}

/// What people start with when they picked nothing: the admin's default, or
/// the first one their plan has.
pub fn default_for(plan: Plan) -> Option<String> {
    let all = all();
    let open = || all.iter().filter(|m| m.allows(plan));
    open().find(|m| m.is_default).or_else(|| open().next()).map(|m| format!("{NAME}/{}", m.slug))
}

/// The month's allowance for a workspace, in millionths of a dollar.
pub async fn limit(db: &PgPool, ws: Uuid, plan: Plan) -> Result<i64> {
    let a = allowance();
    let cents = match plan {
        Plan::Free => a.free,
        Plan::Pro => a.pro,
        Plan::Trial => a.trial,
        Plan::Team | Plan::Enterprise => a.team * crate::http::billing::seats(db, ws).await.map_err(|e| anyhow::anyhow!("{e}"))?.max(1),
    };
    Ok(cents * 10_000)
}

/// What counts against the workspace's allowance, in millionths of a dollar:
/// this month's use. What costs nothing is given to a person and not to a
/// workspace, or a new workspace would be new money: so Free counts all the
/// free workspaces of whoever made this one, and a trial all their trials.
pub async fn spent(db: &PgPool, ws: Uuid, plan: Plan) -> Result<i64> {
    if let Some(hit) = SPENT.get(&ws).filter(|h| h.0.elapsed() < Duration::from_secs(15)) {
        return Ok(hit.1);
    }
    let own = "select $1::uuid as id";
    let theirs = "select $1::uuid as id union select o.id from workspaces w join workspaces o on o.created_by = w.created_by where w.id = $1 and o.enterprise_id is null";
    let (of, since) = match plan {
        Plan::Free => (format!("{theirs} and (o.plan = 'free' or o.plan_until < now() or (o.plan = 'trial' and coalesce(o.trial_ends_at, now()) <= now()))"), "date_trunc('month', now())"),
        Plan::Trial => (format!("{theirs} and o.plan = 'trial'"), "'-infinity'"),
        _ => (own.to_owned(), "date_trunc('month', now())"),
    };
    let v: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("select coalesce(sum(cost_micros), 0)::int8 from provider_requests where workspace_id in ({of}) and provider = 'lovecode' and created_at >= {since}")))
        .bind(ws)
        .fetch_one(db)
        .await?;
    SPENT.insert(ws, (Instant::now(), v));
    Ok(v)
}

/// Counts anew the next time it is asked.
#[cfg(test)]
pub fn forget(ws: Uuid) {
    SPENT.remove(&ws);
}

pub fn add_spent(ws: Uuid, cost: i64) {
    if let Some(mut s) = SPENT.get_mut(&ws) {
        s.1 += cost;
    }
}

/// Why the workspace can't use this model now, if it can't.
pub async fn refuses(db: &PgPool, ws: Option<Uuid>, slug: &str, room: Room) -> Result<Option<String>> {
    let Some(m) = get(slug) else {
        return Ok(Some("This lovecode model isn't offered any more. Pick another one.".into()));
    };
    let Some(ws) = ws else { return Ok(None) };
    let plan = crate::http::plans::of(db, ws).await.map_err(|e| anyhow::anyhow!("{e}"))?;
    if !m.allows(plan) {
        return Ok(Some(format!("{} comes with the {} plan. Upgrade in Settings, or pick another model.", m.name, if m.min_plan == "team" { "Team" } else { "Pro" })));
    }
    let limit = limit(db, ws, plan).await?;
    let room = match room {
        Room::New => 0,
        Room::Task => LEEWAY.max(limit / 2),
        Room::Terminal => limit / 2,
    };
    if spent(db, ws, plan).await? >= limit + room {
        return Ok(Some(match plan {
            Plan::Trial => "The trial's included use of lovecode models is finished. Choose the Team plan, or add your own model key in Settings.".into(),
            Plan::Free => "This month's free use of lovecode models is finished. Upgrade to Pro, or add your own model key in Settings.".into(),
            _ => "This month's included use of lovecode models is finished. It starts again on the 1st; until then, add your own model key in Settings.".to_owned(),
        }));
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn model() -> Ours {
        Ours { slug: "a".into(), model: "x/a".into(), name: "A".into(), description: String::new(), min_plan: "pro".into(), base_url: String::new(), api_style: "openai".into(), auth_header: None, sealed: String::new(), price_in: 3_000_000, price_out: 15_000_000, price_cached: Some(300_000), context: None, is_default: false }
    }

    #[test]
    fn a_request_costs_what_its_tokens_cost() {
        let m = model();
        // 1M fresh in, 1M cached, 100k out: $3 + $0.30 + $1.50.
        assert_eq!(m.cost(2_000_000, 100_000, 1_000_000), 4_800_000);
        // A provider that counts more cached than sent can't make it negative.
        assert_eq!(m.cost(10, 0, 50), 3);
    }

    #[test]
    fn a_model_opens_with_its_plan() {
        let m = model();
        assert!(!m.allows(Plan::Free));
        assert!(m.allows(Plan::Pro) && m.allows(Plan::Trial) && m.allows(Plan::Enterprise));
    }
}

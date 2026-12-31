//! lovecode's own models: the providers and models a platform admin sets up
//! in /console, which people pick as `lovecode/<slug>`.
//!
//! A run only ever carries the slug. The real model, its address and its key
//! are put in by the gateway as the request leaves, so none of them is in a
//! task's row, its events or its workspace. Every request is
//! counted at what the provider charges for it. A plan's monthly allowance can
//! stop new ones, once an admin turns it on; it is off for now.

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
    /// False: nobody says what it costs, and the prices here are zero.
    pub priced: bool,
    pub price_in: i64,
    pub price_out: i64,
    pub price_cached: Option<i64>,
    pub price_write: Option<i64>,
    pub context: Option<usize>,
    pub is_default: bool,
}

impl Ours {
    pub fn key(&self) -> Result<String> {
        crate::http::settings::open_key(&self.sealed).map_err(|e| anyhow::anyhow!("{e}"))
    }

    /// What the provider charges, in millionths of a dollar: its own word where
    /// it gives one, or else its prices. `prompt` includes the tokens read from
    /// the cache and written to it. None: nobody knows.
    pub fn cost(&self, prompt: u64, completion: u64, t: &super::relay::Timing) -> Option<i64> {
        if super::openai::openrouter(&self.base_url) && t.cost_micros.is_some() {
            return t.cost_micros;
        }
        if !self.priced {
            return None;
        }
        let cached = t.cached_tokens.min(prompt);
        let written = t.written_tokens.min(prompt - cached);
        let sum = (prompt - cached - written) as i128 * self.price_in as i128
            + cached as i128 * self.price_cached.unwrap_or(self.price_in) as i128
            + written as i128 * self.price_write.unwrap_or(self.price_in) as i128
            + completion as i128 * self.price_out as i128;
        Some((sum / 1_000_000) as i64)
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
    /// Off: use is counted, and nothing is refused for it.
    #[serde(default)]
    pub on: bool,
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
        Allowance { on: false, free: 100, pro: 1500, team: 1500, trial: trial() }
    }
}

#[derive(Default)]
struct Known {
    /// What people choose from.
    models: Arc<Vec<Ours>>,
    /// The same model from a second provider: it isn't shown twice, and who
    /// has it already keeps it.
    twice: Arc<Vec<Ours>>,
    allowance: Allowance,
}

static KNOWN: LazyLock<RwLock<Known>> = LazyLock::new(Default::default);
/// Spent this month per workspace, briefly.
static SPENT: LazyLock<DashMap<Uuid, (Instant, i64)>> = LazyLock::new(DashMap::new);

/// Reads the models again: at startup, after a change, and every half minute
/// (another server may have changed them).
pub async fn load(db: &PgPool) -> Result<()> {
    let rows = sqlx::query(
        "select m.slug, m.model, m.name, m.description, m.min_plan, m.price_in, m.price_out, m.price_cached, m.price_write, m.context_tokens, m.is_default,
                p.base_url, p.api_style, p.auth_header, p.api_key_ciphertext
           from platform_models m join platform_providers p on p.id = m.provider_id
          where m.enabled and m.listed and p.enabled and coalesce(p.api_key_ciphertext, '') <> ''
          order by m.is_default desc, m.by_hand desc, m.sort, p.created_at, m.name",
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
                priced: r.try_get::<Option<i64>, _>("price_in")?.is_some() && r.try_get::<Option<i64>, _>("price_out")?.is_some(),
                price_in: r.try_get::<Option<i64>, _>("price_in")?.unwrap_or(0),
                price_out: r.try_get::<Option<i64>, _>("price_out")?.unwrap_or(0),
                price_write: r.try_get("price_write")?,
                price_cached: r.try_get("price_cached")?,
                context: r.try_get::<Option<i32>, _>("context_tokens")?.map(|c| c as usize),
                is_default: r.try_get("is_default")?,
            })
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;
    let allowance: Option<serde_json::Value> = sqlx::query_scalar("select value from platform_settings where key = 'allowance'").fetch_optional(db).await?;
    let allowance = allowance.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
    let mut names = std::collections::HashSet::new();
    let (models, twice): (Vec<_>, Vec<_>) = models.into_iter().partition(|m| names.insert(m.name.to_lowercase()));
    if let Ok(mut k) = KNOWN.write() {
        *k = Known { models: Arc::new(models), twice: Arc::new(twice), allowance };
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
    let k = KNOWN.read().ok()?;
    k.models.iter().chain(k.twice.iter()).find(|m| m.slug == slug).cloned()
}

pub fn allowance() -> Allowance {
    KNOWN.read().map(|k| k.allowance).unwrap_or_default()
}

/// What people start with when no admin chose: good at code, and not the
/// dearest of its family.
const USUAL: [&str; 6] = ["claude-sonnet", "gpt-6", "gemini-3", "deepseek", "kimi", "qwen3"];

/// What people start with when they picked nothing: the admin's default, or
/// a usual one, or the first their plan has.
pub fn default_for(plan: Plan) -> Option<String> {
    let all = all();
    let open = || all.iter().filter(|m| m.allows(plan));
    open().find(|m| m.is_default).or_else(|| USUAL.iter().find_map(|u| open().find(|m| m.model.contains(u) && !m.model.contains("mini") && !m.model.contains("nano")))).or_else(|| open().next()).map(|m| format!("{NAME}/{}", m.slug))
}

/// How much of the allowance is used. Without one there is nothing to use up.
pub fn percent(used: i64, limit: i64) -> f64 {
    match (allowance().on, limit) {
        (false, _) => 0.0,
        (true, ..=0) => 100.0,
        (true, _) => (used as f64 / limit as f64 * 100.0).min(100.0),
    }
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
    if !allowance().on {
        return Ok(None);
    }
    used_up(db, ws, plan, room).await
}

/// Whether the plan's allowance is finished, and how that is said.
pub async fn used_up(db: &PgPool, ws: Uuid, plan: Plan, room: Room) -> Result<Option<String>> {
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
    use crate::agent::relay::Timing;

    fn model() -> Ours {
        Ours { slug: "a".into(), model: "x/a".into(), name: "A".into(), description: String::new(), min_plan: "pro".into(), base_url: String::new(), api_style: "openai".into(), auth_header: None, sealed: String::new(), priced: true, price_in: 3_000_000, price_out: 15_000_000, price_cached: Some(300_000), price_write: Some(3_750_000), context: None, is_default: false }
    }

    #[test]
    fn a_request_costs_what_its_tokens_cost() {
        let m = model();
        // 1M fresh in, 1M cached, 100k out: $3 + $0.30 + $1.50.
        let cached = |n| Timing { cached_tokens: n, ..Timing::default() };
        assert_eq!(m.cost(2_000_000, 100_000, &cached(1_000_000)), Some(4_800_000));
        // Written to the cache: $3.75.
        assert_eq!(m.cost(1_000_000, 0, &Timing { written_tokens: 1_000_000, ..Timing::default() }), Some(3_750_000));
        // A provider that counts more cached than sent can't make it negative.
        assert_eq!(m.cost(10, 0, &cached(50)), Some(3));
        // OpenRouter's own word counts; a stranger's "cost" may be anything.
        let said = Timing { cost_micros: Some(42), ..Timing::default() };
        assert_eq!(m.cost(1_000_000, 0, &said), Some(3_000_000));
        let router = Ours { base_url: "https://openrouter.ai/api/v1".into(), priced: false, ..model() };
        assert_eq!((router.cost(1_000_000, 0, &said), router.cost(1_000_000, 0, &Timing::default())), (Some(42), None));
    }

    #[test]
    fn a_model_opens_with_its_plan() {
        let m = model();
        assert!(!m.allows(Plan::Free));
        assert!(m.allows(Plan::Pro) && m.allows(Plan::Trial) && m.allows(Plan::Enterprise));
    }
}

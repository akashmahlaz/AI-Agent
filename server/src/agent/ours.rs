//! lovecode's own models: the providers and models a platform admin sets up
//! in /console, which people pick as `lovecode/<slug>`.
//!
//! The same model from several providers is one model here, and each provider
//! a way to it. `lovecode/<slug>` goes the admin's first way, or the cheapest
//! one, and on to the next when a provider fails. `lovecode/<slug>@<route>`
//! goes that way first. People see what a way costs and how fast it is, never
//! whose it is: a route is a short code that says nothing.
//!
//! A run only ever carries the slug. The real model, its address and its key
//! are put in by the gateway as the request leaves, so none of them is in a
//! task's row, its events or its workspace. Every request is
//! counted at what the provider charges for it, and taken from the
//! workspace's credits (http/credits.rs).

use std::collections::HashMap;
use std::sync::{Arc, LazyLock, RwLock};
use std::time::{Duration, Instant};

use anyhow::Result;
use dashmap::DashMap;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::http::{credits::{self, Allowance}, plans::Plan};

/// The provider name people see and tasks keep.
pub const NAME: &str = "lovecode";

/// How far past the allowance a request may go.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Room {
    /// Something new: it has to fit.
    New,
    /// A task of ours, already at work.
    Task,
    /// `love` in the middle of its work.
    Terminal,
}

/// One way to a model: a provider, its name for the model and its prices.
#[derive(Clone, Debug)]
pub struct Ours {
    pub id: Uuid,
    /// The provider: its id, the name people see, and that name in a model's id.
    pub provider: Uuid,
    pub from: String,
    pub at: String,
    /// What stands for the provider in the ids people get.
    pub code: String,
    /// The shelf an admin put it on (agent/tiers.rs).
    pub tier: Option<String>,
    /// The admin wants this way tried first.
    pub preferred: bool,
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
    /// The prices are what others usually ask: the provider names none.
    pub about: bool,
    /// An admin opened its provider to everyone: it takes no credits.
    pub unlimited: bool,
    pub price_in: i64,
    pub price_out: i64,
    pub price_cached: Option<i64>,
    pub price_write: Option<i64>,
    pub context: Option<usize>,
    pub is_default: bool,
}

impl Ours {
    /// Whether `at` in a model's id means this one: its code, or the
    /// provider's name, which ids had before.
    fn is(&self, at: &str) -> bool {
        self.code == at || self.at == at
    }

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

    /// Whether it can be used with no credits left.
    pub fn needs_none(&self) -> bool {
        self.unlimited || (self.priced && self.price_in == 0 && self.price_out == 0)
    }

    pub fn allows(&self, plan: Plan) -> bool {
        rank(plan) >= match self.min_plan.as_str() {
            "team" => 2,
            "pro" => 1,
            _ => 0,
        }
    }
}

/// A model as people see it, with every way to it, the first to try first.
#[derive(Clone, Debug)]
pub struct Offer {
    pub slug: String,
    pub name: String,
    pub description: String,
    pub is_default: bool,
    pub ways: Vec<Ours>,
}

impl Offer {
    pub fn allows(&self, plan: Plan) -> bool {
        self.ways.iter().any(|w| w.allows(plan))
    }

    /// The ways a plan has.
    pub fn open(&self, plan: Plan) -> impl Iterator<Item = &Ours> {
        self.ways.iter().filter(move |w| w.allows(plan))
    }

    /// The lowest plan that has it.
    pub fn min_plan(&self) -> &str {
        ["free", "pro"].into_iter().find(|p| self.ways.iter().any(|w| w.min_plan == *p)).unwrap_or("team")
    }
}

/// A model's name with only its letters and numbers: `Claude Sonnet 5.6` and
/// `claude-sonnet-5-6` are the same one.
fn plain(name: &str) -> String {
    name.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

fn tail(model: &str) -> String {
    plain(model.rsplit('/').next().unwrap_or(model))
}

/// Puts the ways to one model together. `rows` are in the order people see
/// them; the flag says whether the way can be used now. Slugs of ways that
/// can't still lead to the model, for tasks that began with them.
fn gather(rows: Vec<(Ours, bool)>, age: &HashMap<Uuid, usize>) -> (Vec<Offer>, HashMap<String, usize>) {
    let mut all: Vec<Offer> = Vec::new();
    let (mut ids, mut names): (HashMap<String, Vec<usize>>, HashMap<String, Vec<usize>>) = Default::default();
    let mut slugs = HashMap::new();
    let (on, off): (Vec<_>, Vec<_>) = rows.into_iter().partition(|r| r.1);
    for (way, _) in on {
        let (id, name) = (tail(&way.model), plain(&way.name));
        // The one with the same id before one with the same name, and never
        // two of one provider: those are two models.
        let near = || ids.get(&id).into_iter().flatten().chain(names.get(&name).into_iter().flatten()).copied();
        let n = near().find(|n| all[*n].ways.iter().all(|w| w.provider != way.provider)).unwrap_or_else(|| {
            let mut title = way.name.clone();
            if all.iter().any(|o| o.name.eq_ignore_ascii_case(&title)) {
                title = format!("{title} ({})", way.model.rsplit('/').next().unwrap_or(&way.model));
            }
            all.push(Offer { slug: String::new(), name: title, description: way.description.clone(), is_default: false, ways: vec![] });
            all.len() - 1
        });
        for (map, key) in [(&mut ids, id), (&mut names, name)] {
            let at = map.entry(key).or_default();
            if !at.contains(&n) {
                at.push(n);
            }
        }
        slugs.insert(way.slug.clone(), n);
        all[n].is_default |= way.is_default;
        all[n].ways.push(way);
    }
    for (way, _) in off {
        if let Some(n) = ids.get(&tail(&way.model)).or_else(|| names.get(&plain(&way.name))).and_then(|n| n.first()) {
            slugs.insert(way.slug, *n);
        }
    }
    let old = |w: &Ours| age.get(&w.provider).copied().unwrap_or(usize::MAX);
    for o in &mut all {
        // The name of the oldest way: it stays when prices change.
        o.slug = o.ways.iter().min_by_key(|w| old(w)).map(|w| w.slug.clone()).unwrap_or_default();
        // What takes nobody's credits, then the cheapest. An agent reads far
        // more than it writes.
        o.ways.sort_by_key(|w| (!w.preferred, !w.unlimited, !w.priced, w.price_in.saturating_mul(4).saturating_add(w.price_out), old(w)));
    }
    (all, slugs)
}

/// The code for a provider: always the same, and nobody can read it.
fn code(provider: Uuid) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(provider.as_bytes()).iter().take(3).map(|b| format!("{b:02x}")).collect()
}

fn rank(p: Plan) -> u8 {
    match p {
        Plan::Free => 0,
        Plan::Starter | Plan::Pro => 1,
        Plan::Team | Plan::Trial | Plan::Enterprise => 2,
    }
}

#[derive(Default)]
struct Known {
    /// What people choose from.
    models: Arc<Vec<Offer>>,
    /// Every way's slug, and which model it leads to.
    slugs: HashMap<String, usize>,
    allowance: Allowance,
}

static KNOWN: LazyLock<RwLock<Known>> = LazyLock::new(Default::default);
/// Providers that just failed, and until when they are asked last.
static RESTS: LazyLock<DashMap<Uuid, Instant>> = LazyLock::new(DashMap::new);

/// How fast one way answers, from the last week's real requests.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Speed {
    /// Until the first word, in milliseconds.
    pub first_ms: i64,
    /// Words after that, in tokens a second.
    pub per_second: Option<i64>,
}

static SPEEDS: LazyLock<DashMap<Uuid, Speed>> = LazyLock::new(DashMap::new);

/// None: too few requests lately to say.
pub fn speed(way: Uuid) -> Option<Speed> {
    SPEEDS.get(&way).map(|s| *s)
}

/// The middle of the last 200 answers of each way: one slow one says little,
/// and fewer than five say nothing.
pub async fn load_speeds(db: &PgPool) -> Result<()> {
    let rows: Vec<(Uuid, f64, Option<f64>)> = sqlx::query_as(
        "select m.id, s.first, s.rate from platform_models m cross join lateral (
            select count(*) as n, percentile_cont(0.5) within group (order by r.ttft_ms) as first,
                   percentile_cont(0.5) within group (order by r.completion_tokens * 1000.0 / (r.latency_ms - r.ttft_ms)) filter (where r.completion_tokens >= 20 and r.latency_ms - r.ttft_ms >= 100) as rate
              from (select ttft_ms, latency_ms, completion_tokens from provider_requests
                     where platform_model = m.id and status = 200 and ttft_ms is not null and created_at > now() - interval '7 days'
                     order by created_at desc limit 200) r
         ) s where m.enabled and m.listed and s.n >= 5",
    )
    .fetch_all(db)
    .await?;
    let now: HashMap<Uuid, Speed> = rows.into_iter().map(|(id, f, r)| (id, Speed { first_ms: f.round() as i64, per_second: r.map(|r| r.round() as i64).filter(|r| *r > 0) })).collect();
    SPEEDS.retain(|id, _| now.contains_key(id));
    for (id, s) in now {
        SPEEDS.insert(id, s);
    }
    Ok(())
}

/// Reads the models again: at startup, after a change, and every half minute
/// (another server may have changed them).
pub async fn load(db: &PgPool) -> Result<()> {
    // One at a time: of two at once, the older read could land last and hide
    // the change the newer one was for.
    static TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _turn = TURN.lock().await;
    let rows = sqlx::query(
        "select m.id, m.provider_id, m.preferred, p.name as from_name, m.enabled and m.listed and p.enabled and coalesce(p.api_key_ciphertext, '') <> '' as live, m.slug, m.model, m.name, m.description, m.min_plan, m.price_in, m.price_out, m.price_cached, m.price_write, m.context_tokens, m.is_default, m.tier, m.price_about, p.unlimited,
                p.base_url, p.api_style, p.auth_header, coalesce(p.api_key_ciphertext, '') as sealed
           from platform_models m join platform_providers p on p.id = m.provider_id
          order by m.is_default desc, m.by_hand desc, m.sort, p.created_at, m.name",
    )
    .fetch_all(db)
    .await?;
    // Each provider's name in a model's id, the oldest one's first.
    let provs: Vec<(Uuid, String)> = sqlx::query_as("select id, name from platform_providers order by created_at, id").fetch_all(db).await?;
    let mut ats: HashMap<Uuid, String> = HashMap::new();
    let age = provs.iter().enumerate().map(|(n, p)| (p.0, n)).collect();
    for (id, name) in provs {
        let base = Some(super::catalog::slug_of(&name)).filter(|s| !s.is_empty()).unwrap_or_else(|| "provider".into());
        let at = std::iter::once(base.clone()).chain((2..).map(|n| format!("{base}-{n}"))).find(|a| !ats.values().any(|x| x == a)).unwrap_or(base);
        ats.insert(id, at);
    }
    let rows = rows
        .iter()
        .map(|r| {
            let provider: Uuid = r.try_get("provider_id")?;
            Ok((Ours {
                id: r.try_get("id")?,
                provider,
                from: r.try_get("from_name")?,
                at: ats.get(&provider).cloned().unwrap_or_default(),
                code: code(provider),
                tier: r.try_get("tier")?,
                preferred: r.try_get("preferred")?,
                slug: r.try_get("slug")?,
                model: r.try_get("model")?,
                name: r.try_get("name")?,
                description: r.try_get("description")?,
                min_plan: r.try_get("min_plan")?,
                base_url: r.try_get("base_url")?,
                api_style: r.try_get("api_style")?,
                auth_header: r.try_get("auth_header")?,
                sealed: r.try_get("sealed")?,
                priced: r.try_get::<Option<i64>, _>("price_in")?.is_some() && r.try_get::<Option<i64>, _>("price_out")?.is_some(),
                about: r.try_get("price_about")?,
                unlimited: r.try_get("unlimited")?,
                price_in: r.try_get::<Option<i64>, _>("price_in")?.unwrap_or(0),
                price_out: r.try_get::<Option<i64>, _>("price_out")?.unwrap_or(0),
                price_write: r.try_get("price_write")?,
                price_cached: r.try_get("price_cached")?,
                context: r.try_get::<Option<i32>, _>("context_tokens")?.map(|c| c as usize),
                is_default: r.try_get("is_default")?,
            }, r.try_get("live")?))
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;
    let allowance: Option<serde_json::Value> = sqlx::query_scalar("select value from platform_settings where key = 'credits'").fetch_optional(db).await?;
    let allowance = allowance.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
    let (models, slugs) = gather(rows, &age);
    let mut changed = false;
    if let Ok(mut k) = KNOWN.write() {
        changed = *shown(&k.models) != *shown(&models);
        *k = Known { models: Arc::new(models), slugs, allowance };
    }
    // Open pages drop a stopped provider, or show a new one, at once; also
    // those on another server, which reads the change within half a minute.
    if changed {
        crate::live::publish_everywhere("models.changed");
    }
    Ok(())
}

/// What people see of the models: two that are equal here look the same.
fn shown(models: &[Offer]) -> String {
    use std::fmt::Write;
    let mut s = String::new();
    for m in models {
        let _ = write!(s, "{}|{}|{}", m.slug, m.name, m.ways.len());
        for w in &m.ways {
            let _ = write!(s, "|{}:{}:{}:{}:{}:{:?}:{}:{}", w.id, w.unlimited, w.min_plan, w.price_in, w.price_out, w.tier, w.description, w.is_default);
        }
        s.push('\n');
    }
    s
}

pub fn spawn_jobs(db: PgPool) {
    tokio::spawn(async move {
        for turn in 0u64.. {
            if let Err(e) = load(&db).await {
                tracing::warn!("could not read lovecode's models: {e:#}");
            }
            // Every five minutes: a speed doesn't change by the second.
            if turn % 10 == 0 {
                if let Err(e) = load_speeds(&db).await {
                    tracing::warn!("could not read how fast models answer: {e:#}");
                }
            }
            tokio::time::sleep(Duration::from_secs(30)).await;
        }
    });
}

pub fn all() -> Arc<Vec<Offer>> {
    KNOWN.read().map(|k| k.models.clone()).unwrap_or_default()
}

/// `slug@provider` as the slug and the provider.
pub fn split(picked: &str) -> (&str, Option<&str>) {
    picked.split_once('@').map_or((picked, None), |(s, p)| (s, Some(p)))
}

/// The model someone picked, with the way they picked in front. The others
/// stay behind it: a provider that fails must not stop the work.
pub fn offer(picked: &str) -> Option<Offer> {
    let (slug, at) = split(picked);
    let k = KNOWN.read().ok()?;
    let mut o = k.models.get(*k.slugs.get(slug)?)?.clone();
    if let Some(at) = at {
        o.ways.sort_by_key(|w| !w.is(at));
    }
    Some(o)
}

/// The way a request for it goes first.
pub fn get(picked: &str) -> Option<Ours> {
    offer(picked)?.ways.into_iter().next()
}

/// One way by its row, also when it isn't the first.
pub fn way(id: Uuid) -> Option<Ours> {
    let k = KNOWN.read().ok()?;
    k.models.iter().flat_map(|o| &o.ways).find(|w| w.id == id).cloned()
}

/// What someone picked, as the lists name it now: a slug from before may be
/// another provider's for the same model.
pub fn now(picked: &str) -> Option<String> {
    let o = offer(picked)?;
    Some(match split(picked).1.and_then(|at| o.ways.first().filter(|w| w.is(at))) {
        Some(w) => format!("{}@{}", o.slug, w.code),
        None => o.slug,
    })
}

/// The provider failed: for a while the others go first. A refused key or an
/// empty account lasts longer than a busy minute.
pub fn rest(provider: Uuid, status: u16) {
    let long = if matches!(status, 401..=403) { 600 } else { 60 };
    RESTS.insert(provider, Instant::now() + Duration::from_secs(long));
}

/// Providers that said "too many requests", and until when.
static FULL: LazyLock<DashMap<Uuid, Instant>> = LazyLock::new(DashMap::new);
/// When someone on a paid plan last asked a provider.
static PAID: LazyLock<DashMap<Uuid, Instant>> = LazyLock::new(DashMap::new);
/// How long a full provider is left to paid plans when it doesn't say.
const FULL_FOR: Duration = Duration::from_secs(15);
const FULL_MOST: Duration = Duration::from_secs(60);

pub fn full(provider: Uuid, wait: Option<Duration>) {
    FULL.insert(provider, Instant::now() + wait.unwrap_or(FULL_FOR).clamp(Duration::from_secs(5), FULL_MOST));
}

/// It answered: there is room again.
pub fn has_room(provider: Uuid) {
    FULL.remove(&provider);
}

/// Paid plans go first. Every provider of the model is full and paying people
/// are using it: how long a Free request holds back, so theirs gets the next
/// place. With nobody paying there, Free never waits for this.
pub fn holds_back(plan: Option<Plan>, ways: &[Ours]) -> Option<Duration> {
    let now = Instant::now();
    if plan != Some(Plan::Free) {
        for w in ways.iter().take(1).filter(|_| plan.is_some()) {
            PAID.insert(w.provider, now);
        }
        return None;
    }
    let left = |w: &Ours| {
        let until = FULL.get(&w.provider).map(|t| *t).filter(|t| *t > now)?;
        let paid = PAID.get(&w.provider).is_some_and(|t| t.elapsed() < FULL_MOST);
        paid.then(|| until - now)
    };
    ways.iter().map(left).collect::<Option<Vec<_>>>()?.into_iter().min()
}

fn resting(provider: Uuid) -> bool {
    RESTS.get(&provider).is_some_and(|t| *t > Instant::now())
}

pub fn allowance() -> Allowance {
    KNOWN.read().map(|k| k.allowance).unwrap_or_default()
}

/// What people start with when they picked nothing: the admin's default, or
/// the cheapest model on the best shelf their plan has, then the fast shelf,
/// then the frontier.
pub fn default_for(plan: Plan) -> Option<String> {
    use super::tiers::{BEST, FAST, FRONTIER};
    let all = all();
    let open = || all.iter().filter(|m| m.allows(plan));
    if let Some(m) = open().find(|m| m.is_default) {
        return Some(format!("{NAME}/{}", m.slug));
    }
    let zones = super::tiers::shelves(&all);
    let cheapest = |m: &Offer| m.open(plan).map(|w| w.price_out).filter(|p| *p > 0).min().unwrap_or(i64::MAX);
    for shelf in [BEST, FAST, FRONTIER] {
        let mut on: Vec<&Offer> = all.iter().enumerate().filter(|(i, m)| m.allows(plan) && zones[*i].0 == shelf).map(|(_, m)| m).collect();
        on.sort_by_key(|m| cheapest(m));
        if let Some(m) = on.first() {
            return Some(format!("{NAME}/{}", m.slug));
        }
    }
    open().next().map(|m| format!("{NAME}/{}", m.slug))
}

/// A model the plan has that takes no credits.
pub fn without_credits(plan: Plan) -> Option<Offer> {
    all().iter().find(|m| m.open(plan).any(Ours::needs_none)).cloned()
}

/// [`default_for`], or with no credits left one that takes none, if there is one.
pub async fn default_now(db: &PgPool, ws: Uuid, plan: Plan) -> Option<String> {
    let out = matches!(credits::used_up(db, ws, Room::New).await, Ok(Some(_)));
    out.then(|| without_credits(plan)).flatten().map(|m| format!("{NAME}/{}", m.slug)).or_else(|| default_for(plan))
}

/// Why the workspace can't use this model now, if it can't.
pub async fn refuses(db: &PgPool, ws: Option<Uuid>, picked: &str, room: Room) -> Result<Option<String>> {
    Ok(ways(db, ws, picked, room).await?.err())
}

/// The ways a request may go, in their order, or why it may not go at all.
pub async fn ways(db: &PgPool, ws: Option<Uuid>, picked: &str, room: Room) -> Result<Result<(Vec<Ours>, Option<Plan>), String>> {
    let Some(mut o) = offer(picked) else {
        return Ok(Err("This lovecode model isn't offered any more. Pick another one.".into()));
    };
    let mut on = None;
    if let Some(ws) = ws {
        let plan = crate::http::plans::of(db, ws).await.map_err(|e| anyhow::anyhow!("{e}"))?;
        on = Some(plan);
        if !o.allows(plan) {
            return Ok(Err(format!("{} comes with {}. Upgrade in Settings, or pick another model.", o.name, if o.min_plan() == "team" { "the Team plan" } else { "every paid plan" })));
        }
        o.ways.retain(|w| w.allows(plan));
        if let Some(why) = credits::used_up(db, ws, room).await.map_err(|e| anyhow::anyhow!("{e}"))? {
            o.ways.retain(Ours::needs_none);
            if o.ways.is_empty() {
                let other = without_credits(plan).map(|m| format!(" {} takes no credits, so you can go on with it now.", m.name));
                return Ok(Err(why + &other.unwrap_or_default()));
            }
        }
    }
    o.ways.sort_by_key(|w| resting(w.provider));
    Ok(Ok((o.ways, on)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::relay::Timing;

    fn model() -> Ours {
        Ours::sample()
    }

    impl Ours {
        pub fn sample() -> Ours {
        Ours { tier: None, code: "c0de01".into(), id: Uuid::now_v7(), provider: Uuid::nil(), from: "P".into(), at: "p".into(), preferred: false, slug: "a".into(), model: "x/a".into(), name: "A".into(), description: String::new(), min_plan: "pro".into(), base_url: String::new(), api_style: "openai".into(), auth_header: None, sealed: String::new(), priced: true, about: false, unlimited: false, price_in: 3_000_000, price_out: 15_000_000, price_cached: Some(300_000), price_write: Some(3_750_000), context: None, is_default: false }
        }
    }

    #[test]
    fn free_waits_only_behind_people_who_pay() {
        let ways = [Ours { provider: Uuid::now_v7(), ..model() }];
        let at = ways[0].provider;
        full(at, Some(Duration::from_secs(20)));
        assert!(holds_back(Some(Plan::Free), &ways).is_none(), "nobody pays here");
        assert!(holds_back(Some(Plan::Pro), &ways).is_none());
        let wait = holds_back(Some(Plan::Free), &ways).unwrap();
        assert!(wait <= Duration::from_secs(20) && wait > Duration::from_secs(15));
        let two = [ways[0].clone(), Ours { provider: Uuid::now_v7(), ..model() }];
        assert!(holds_back(Some(Plan::Free), &two).is_none(), "another provider has room");
        has_room(at);
        assert!(holds_back(Some(Plan::Free), &ways).is_none());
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
    fn the_same_model_from_two_providers_is_one() {
        let (router, maker) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let way = |provider, slug: &str, theirs: &str, name: &str, price: i64| Ours { provider, slug: slug.into(), model: theirs.into(), name: name.into(), price_in: price, price_out: price, ..model() };
        let rows = vec![
            (way(router, "claude-sonnet-5.6", "anthropic/claude-sonnet-5.6", "Claude Sonnet 5.6", 3), true),
            (way(maker, "claude-sonnet-5-6", "claude-sonnet-5-6", "Sonnet", 2), true),
            // Its own name differs, its id too: the name says it is the same.
            (way(maker, "haiku-x", "claude-haiku-5-5-20261001", "Claude Haiku 5.5", 1), true),
            (way(router, "claude-haiku-5.5", "anthropic/claude-haiku-5.5", "Claude Haiku 5.5", 1), true),
            // One provider's two of a name are two.
            (way(router, "odd", "x/odd", "Odd", 1), true),
            (way(router, "odd-2", "y/odd-two", "Odd", 1), true),
            (way(maker, "odd-old", "odd", "Odd", 1), false),
            (way(maker, "gone", "gone", "Gone", 1), false),
        ];
        let age = HashMap::from([(router, 0), (maker, 1)]);
        let (all, slugs) = gather(rows, &age);
        assert_eq!(all.iter().map(|o| (o.slug.as_str(), o.name.as_str(), o.ways.len())).collect::<Vec<_>>(), [("claude-sonnet-5.6", "Claude Sonnet 5.6", 2), ("claude-haiku-5.5", "Claude Haiku 5.5", 2), ("odd", "Odd", 1), ("odd-2", "Odd (odd-two)", 1)]);
        assert_eq!(all[0].ways[0].provider, maker, "the cheaper way first");
        assert_eq!(all[1].ways[0].provider, router, "at one price, the older provider");
        assert_eq!((slugs["claude-sonnet-5-6"], slugs["odd-old"], slugs.contains_key("gone")), (0, 2, false));
    }

    #[test]
    fn a_way_is_first_when_the_admin_says_so_and_last_without_a_price() {
        let (a, b, c) = (Uuid::from_u128(1), Uuid::from_u128(2), Uuid::from_u128(3));
        let rows = vec![
            (Ours { provider: a, priced: false, price_in: 0, price_out: 0, ..model() }, true),
            (Ours { provider: b, price_in: 1, ..model() }, true),
            (Ours { provider: c, price_in: 9, preferred: true, ..model() }, true),
        ];
        let (all, _) = gather(rows, &HashMap::from([(a, 0), (b, 1), (c, 2)]));
        assert_eq!(all[0].ways.iter().map(|w| w.provider).collect::<Vec<_>>(), [c, b, a]);
    }


    #[test]
    fn a_model_opens_with_its_plan() {
        let m = model();
        assert!(!m.allows(Plan::Free));
        assert!(m.allows(Plan::Starter) && m.allows(Plan::Pro) && m.allows(Plan::Trial) && m.allows(Plan::Enterprise));
    }
}

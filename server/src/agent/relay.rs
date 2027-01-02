//! The relay: which company provider key a run thinks with, and moving a
//! running task to the next key at its next step when its key fails, runs
//! out of budget or is removed, without restarting anything.
//!
//! Keys stand in the order the admin set. A run may use a key when the
//! key is active, its groups include the run's group (or it has none), it
//! hasn't failed in the last two minutes, and it isn't past a budget whose
//! rule is to move tasks on or pause them. A repository pinned to the
//! company endpoint only ever uses endpoint keys; it waits rather than
//! leave. Every model request is recorded in `provider_requests`, which
//! is where health, spend and request counts come from.
//!
//! The governor also carries the run's policy limits: the task length
//! after which the lead run pauses and asks its starter.

use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use dashmap::DashMap;
use serde_json::json;
use sqlx::{PgPool, Row};
use uuid::Uuid;

/// One company key, opened.
#[derive(Clone, Debug)]
pub struct Key {
    pub id: Uuid,
    pub provider: String,
    pub label: String,
    pub secret: String,
    pub base_url: Option<String>,
    pub groups: Vec<Uuid>,
    pub at_budget: String,
    pub budget_cents: Option<i64>,
    pub default_model: Option<String>,
    pub models: Vec<String>,
    pub state: String,
    pub failed_at: Option<chrono::DateTime<chrono::Utc>>,
    pub price_in: Option<i64>,
    pub price_out: Option<i64>,
}

impl Key {
    /// The runner's provider name for this key.
    pub fn runner_provider(&self) -> &str {
        match self.provider.as_str() {
            "endpoint" => "openai",
            p => p,
        }
    }

    pub fn base(&self) -> String {
        match &self.base_url {
            Some(u) => u.clone(),
            None => crate::http::agent::provider_base_url(self.runner_provider()),
        }
    }

    pub fn is_endpoint(&self) -> bool {
        self.provider == "endpoint"
    }

    /// The model a task handed to this key thinks with.
    pub fn model_for(&self, current_provider: &str, current_model: &str) -> Option<String> {
        if self.runner_provider() == current_provider && (self.models.is_empty() || self.models.iter().any(|m| m == current_model)) {
            return Some(current_model.to_owned());
        }
        self.default_model.clone().or_else(|| self.models.first().cloned())
    }

    /// Cost of one request, in millionths of a dollar, when prices are set.
    pub fn cost(&self, prompt: u64, completion: u64) -> Option<i64> {
        let (pi, po) = (self.price_in?, self.price_out?);
        Some(((prompt as i128 * pi as i128 + completion as i128 * po as i128) / 1_000_000) as i64)
    }
}

/// A run's governor: who and where, its limits, and the key it is on.
#[derive(Debug)]
pub struct RunGov {
    pub workspace_id: Uuid,
    pub user_id: Uuid,
    pub conversation_id: Uuid,
    pub group: Option<Uuid>,
    pub pinned: bool,
    /// Minutes the task may work before it pauses and asks.
    pub task_minutes: Option<i64>,
    /// When the task last started counting (moved on by "keep going").
    pub counting_since: Mutex<Instant>,
    /// The company key the run is on, if any.
    pub key: Mutex<Option<Uuid>>,
    /// The server's own key and model, for "use the included credits".
    pub included: Option<(String, String, String)>,
    /// Hosts the policy lets setup reach while installing (the
    /// environment's own list can only narrow it); None outside a team.
    pub install_hosts: Option<Vec<String>>,
}

impl RunGov {
    pub fn current_key(&self) -> Option<Uuid> {
        *self.key.lock().expect("relay key lock")
    }

    pub fn set_key(&self, k: Option<Uuid>) {
        *self.key.lock().expect("relay key lock") = k;
    }

    /// Whether the task has worked past its length.
    pub fn over_time(&self) -> bool {
        match self.task_minutes {
            Some(m) => self.counting_since.lock().expect("relay time lock").elapsed() >= Duration::from_secs((m.max(1) as u64) * 60),
            None => false,
        }
    }

    /// A copy for a run another agent hands work to: same limits and key,
    /// its own hand-overs.
    pub fn fork(&self) -> RunGov {
        RunGov {
            workspace_id: self.workspace_id,
            user_id: self.user_id,
            conversation_id: self.conversation_id,
            group: self.group,
            pinned: self.pinned,
            task_minutes: self.task_minutes,
            counting_since: Mutex::new(*self.counting_since.lock().expect("relay time lock")),
            key: Mutex::new(self.current_key()),
            included: self.included.clone(),
            install_hosts: self.install_hosts.clone(),
        }
    }

    pub fn keep_going(&self) {
        *self.counting_since.lock().expect("relay time lock") = Instant::now();
    }
}

/// What a run switches to.
#[derive(Clone, Debug)]
pub struct Switch {
    pub key_id: Option<Uuid>,
    pub label: String,
    pub provider: String,
    pub model: String,
    pub secret: String,
    pub base_url: String,
    pub custom_endpoint: bool,
}

impl Switch {
    pub fn from_key(k: &Key, model: String) -> Switch {
        Switch { key_id: Some(k.id), label: k.label.clone(), provider: k.runner_provider().to_owned(), model, secret: k.secret.clone(), base_url: k.base(), custom_endpoint: k.base_url.is_some() }
    }
}

// ---------------------------------------------------------------------------
// The keys, cached briefly
// ---------------------------------------------------------------------------

static KEYS: LazyLock<DashMap<Uuid, (Instant, Arc<Vec<Key>>)>> = LazyLock::new(DashMap::new);
const KEYS_FRESH: Duration = Duration::from_secs(5);
/// A key that failed is skipped this long, then tried again.
pub const COOL_OFF: chrono::Duration = chrono::Duration::seconds(120);

/// Forget a workspace's cached keys (after any change to them).
pub fn forget(ws: Uuid) {
    KEYS.remove(&ws);
    SPEND.retain(|_, v| v.2 != ws);
}

/// The workspace's keys in relay order (removed and retired ones left out).
pub async fn keys(db: &PgPool, ws: Uuid) -> anyhow::Result<Arc<Vec<Key>>> {
    if let Some(hit) = KEYS.get(&ws).filter(|h| h.0.elapsed() < KEYS_FRESH) {
        return Ok(hit.1.clone());
    }
    let rows = sqlx::query(
        "select id, provider, label, secret_sealed, base_url, groups, at_budget, budget_cents, default_model, models, state, failed_at, price_in_micros, price_out_micros
           from company_provider_keys where workspace_id = $1 and deleted_at is null and state <> 'retired' order by position, created_at",
    )
    .bind(ws)
    .fetch_all(db)
    .await?;
    // Keys sealed with the workspace's own key need its data key.
    if let Err(e) = crate::http::kms::unlock(db, ws).await {
        tracing::warn!(workspace = %ws, "the workspace's encryption key didn't answer: {e}");
    }
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let sealed: String = r.try_get("secret_sealed")?;
        let Ok(secret) = crate::tools::decrypt_token(&sealed) else {
            tracing::warn!("a company provider key can't be opened on this server; skipping it");
            continue;
        };
        out.push(Key {
            id: r.try_get("id")?,
            provider: r.try_get("provider")?,
            label: r.try_get("label")?,
            secret,
            base_url: r.try_get("base_url")?,
            groups: r.try_get("groups")?,
            at_budget: r.try_get("at_budget")?,
            budget_cents: r.try_get("budget_cents")?,
            default_model: r.try_get("default_model")?,
            models: r.try_get("models")?,
            state: r.try_get("state")?,
            failed_at: r.try_get("failed_at")?,
            price_in: r.try_get("price_in_micros")?,
            price_out: r.try_get("price_out_micros")?,
        });
    }
    let out = Arc::new(out);
    KEYS.insert(ws, (Instant::now(), out.clone()));
    Ok(out)
}

/// Spend this month per key, in millionths of a dollar: (when, micros, workspace).
static SPEND: LazyLock<DashMap<Uuid, (Instant, i64, Uuid)>> = LazyLock::new(DashMap::new);

pub async fn spent_micros(db: &PgPool, ws: Uuid, key: Uuid) -> anyhow::Result<i64> {
    if let Some(hit) = SPEND.get(&key).filter(|h| h.0.elapsed() < Duration::from_secs(30)) {
        return Ok(hit.1);
    }
    let v: Option<i64> = sqlx::query_scalar("select sum(cost_micros)::int8 from provider_requests where key_id = $1 and created_at >= date_trunc('month', now())")
        .bind(key)
        .fetch_one(db)
        .await?;
    let v = v.unwrap_or(0);
    SPEND.insert(key, (Instant::now(), v, ws));
    Ok(v)
}

/// Whether a key is past its budget this month.
pub async fn over_budget(db: &PgPool, ws: Uuid, k: &Key) -> anyhow::Result<bool> {
    match k.budget_cents {
        Some(b) => Ok(spent_micros(db, ws, k.id).await? >= b * 10_000),
        None => Ok(false),
    }
}

/// Whether the run may use the key, leaving budget aside.
pub fn open_to(k: &Key, group: Option<Uuid>, pinned: bool, now: chrono::DateTime<chrono::Utc>) -> bool {
    k.state == "active"
        && (k.groups.is_empty() || group.is_some_and(|g| k.groups.contains(&g)))
        && (!pinned || k.is_endpoint())
        && k.failed_at.is_none_or(|f| now - f > COOL_OFF)
}

/// A model the workspace's own keys bring its members.
#[derive(Clone, Debug, PartialEq)]
pub struct Shared {
    /// As a task names it: `anthropic`, `openai`…
    pub provider: String,
    pub model: String,
    /// The admin's name for the key.
    pub label: String,
}

/// What people may pick without a key of their own, thanks to the
/// workspace's admin. Each key's usual model stands first.
pub async fn shared(db: &PgPool, ws: Uuid, user: Option<Uuid>) -> anyhow::Result<Vec<Shared>> {
    let all = keys(db, ws).await?;
    if all.is_empty() {
        return Ok(vec![]);
    }
    let group = match user {
        Some(u) => crate::http::policy::group_of(db, ws, u).await.map_err(|e| anyhow::anyhow!("{e}"))?,
        None => None,
    };
    let mut out: Vec<Shared> = Vec::new();
    for k in all.iter().filter(|k| k.state == "active" && (k.groups.is_empty() || group.is_some_and(|g| k.groups.contains(&g)))) {
        if let Some(u) = user && super::gateway::refuses(db, Some(ws), u, k.runner_provider()).await.is_some() {
            continue;
        }
        for m in k.default_model.iter().chain(k.models.iter().filter(|m| Some(*m) != k.default_model.as_ref())) {
            if !out.iter().any(|x| x.provider == k.runner_provider() && x.model == *m) {
                out.push(Shared { provider: k.runner_provider().to_owned(), model: m.clone(), label: k.label.clone() });
            }
        }
    }
    Ok(out)
}

/// The first key in relay order the run may use, preferring `provider`
/// when one of its keys is open, and skipping `not`.
pub async fn pick(db: &PgPool, gov: &RunGov, provider: Option<&str>, current_model: &str, not: Option<Uuid>) -> anyhow::Result<Option<Switch>> {
    let all = keys(db, gov.workspace_id).await?;
    let now = chrono::Utc::now();
    let mut open: Vec<&Key> = Vec::new();
    for k in all.iter().filter(|k| Some(k.id) != not && open_to(k, gov.group, gov.pinned, now)) {
        if k.at_budget != "warn" && over_budget(db, gov.workspace_id, k).await? {
            continue;
        }
        open.push(k);
    }
    // The key that has this very model, before another one of the provider's
    // (a company endpoint and OpenAI go by the same name here).
    let exact = provider.and_then(|p| open.iter().find(|k| k.runner_provider() == p && k.models.iter().any(|m| m == current_model)));
    let preferred = provider.and_then(|p| open.iter().find(|k| k.runner_provider() == p));
    let chosen = exact.into_iter().chain(preferred).chain(open.iter()).find_map(|k| k.model_for(provider.unwrap_or(""), current_model).map(|m| Switch::from_key(k, m)));
    Ok(chosen)
}

/// Before a step: whether the run's key is still one it may use. Some:
/// move to this one now. None: carry on as it is.
pub async fn before_step(db: &PgPool, gov: &RunGov, provider: &str, model: &str) -> anyhow::Result<Option<Result<Switch, &'static str>>> {
    let Some(current) = gov.current_key() else { return Ok(None) };
    let all = keys(db, gov.workspace_id).await?;
    let now = chrono::Utc::now();
    let why = match all.iter().find(|k| k.id == current) {
        None => Some("removed"),
        // A draining key (rotated) keeps the tasks already on it.
        Some(k) if k.state == "draining" => None,
        Some(k) if !open_to(k, gov.group, gov.pinned, now) => Some("failing"),
        Some(k) if k.at_budget != "warn" && over_budget(db, gov.workspace_id, k).await? => Some("at budget"),
        Some(_) => None,
    };
    let Some(why) = why else { return Ok(None) };
    Ok(Some(pick(db, gov, Some(provider), model, Some(current)).await?.ok_or(why)))
}

/// After a failed request: marks the key failed and finds the next one.
pub async fn after_failure(db: &PgPool, gov: &RunGov, provider: &str, model: &str, status: u16, reason: &str) -> anyhow::Result<Option<Switch>> {
    let Some(current) = gov.current_key() else { return Ok(None) };
    mark_failed(db, gov.workspace_id, current, status, reason).await?;
    pick(db, gov, Some(provider), model, Some(current)).await
}

pub async fn mark_failed(db: &PgPool, ws: Uuid, key: Uuid, status: u16, reason: &str) -> anyhow::Result<()> {
    sqlx::query("update company_provider_keys set failed_at = now(), fail_status = $2, fail_reason = $3 where id = $1")
        .bind(key)
        .bind(status as i32)
        .bind(reason.chars().take(300).collect::<String>())
        .execute(db)
        .await?;
    forget(ws);
    Ok(())
}

/// The HTTP status in a provider error ("… error 429 Too Many Requests: …"),
/// 0 when the provider couldn't be reached.
pub fn status_of(err: &str) -> u16 {
    static RE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"error (\d{3})\b").expect("status regex"));
    RE.captures(err).and_then(|c| c[1].parse().ok()).unwrap_or(0)
}

/// Whether moving to another key can help with this failure: out of
/// credit, rate limited, refused, not answering or erroring.
pub fn worth_moving(status: u16) -> bool {
    matches!(status, 0 | 401 | 402 | 403 | 408 | 429 | 500..=599)
}

pub fn describe(status: u16) -> &'static str {
    match status {
        402 | 429 => "Out of credit",
        0 | 408 => "Not answering",
        401 | 403 => "Key refused",
        _ => "Returning errors",
    }
}

/// What one model request read from the prompt cache, and how long its
/// first token took.
#[derive(Clone, Copy, Debug, Default)]
pub struct Timing {
    pub cached_tokens: u64,
    pub written_tokens: u64,
    /// What the provider says it cost, in millionths of a dollar.
    pub cost_micros: Option<i64>,
    pub first_token: Option<Duration>,
}

/// Records one model request (the gateway calls this for every one).
#[allow(clippy::too_many_arguments, dead_code)]
pub async fn record(db: &PgPool, gov: Option<&RunGov>, workspace: Option<Uuid>, run: Option<Uuid>, user: Uuid, provider: &str, model: &str, status: u16, latency: Duration, usage: Option<(u64, u64)>, error: Option<&str>) {
    record_with(db, gov, workspace, run, user, provider, model, None, status, latency, usage, error, Timing::default()).await;
}

/// [`record`] with the cache reads and the time to the first token.
#[allow(clippy::too_many_arguments)]
pub async fn record_with(db: &PgPool, gov: Option<&RunGov>, workspace: Option<Uuid>, run: Option<Uuid>, user: Uuid, provider: &str, model: &str, via: Option<Uuid>, status: u16, latency: Duration, usage: Option<(u64, u64)>, error: Option<&str>, timing: Timing) {
    let key_id = gov.and_then(|g| g.current_key());
    let ws = gov.map(|g| g.workspace_id).or(workspace);
    let (mut cost, mut plan, mut from_packs, mut counted) = (None, None, 0, true);
    if let (Some(k), Some(ws), Some((p, c))) = (key_id, ws, usage) {
        if let Ok(all) = keys(db, ws).await {
            cost = all.iter().find(|x| x.id == k).and_then(|x| x.cost(p, c));
        }
        if cost.is_some() {
            SPEND.remove(&k);
        }
    }
    let (p, c) = usage.unwrap_or((0, 0));
    if provider == super::ours::NAME {
        // What the way it went charges, which may not be the usual one.
        let way = via.and_then(super::ours::way).or_else(|| super::ours::get(model));
        cost = way.as_ref().and_then(|m| m.cost(p, c, &timing));
        counted = !way.is_some_and(|w| w.unlimited);
        if let Some(ws) = ws {
            plan = crate::http::plans::of(db, ws).await.ok().map(|p| p.key());
        }
        if let (Some(ws), Some(cost), true) = (ws, cost, counted) {
            from_packs = crate::http::credits::take(db, ws, cost).await.unwrap_or_else(|e| {
                tracing::warn!(%ws, "a request's credits couldn't be taken from packs: {e}");
                0
            });
        }
    }
    let r = sqlx::query(
        "insert into provider_requests (id, workspace_id, key_id, run_id, provider, status, latency_ms, prompt_tokens, completion_tokens, cost_micros, model, user_id, error, cached_tokens, ttft_ms, plan, platform_model, pack_micros, counted)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)",
    )
    .bind(Uuid::now_v7())
    .bind(ws)
    .bind(key_id)
    .bind(run)
    .bind(provider)
    .bind(status as i32)
    .bind(latency.as_millis().min(i32::MAX as u128) as i32)
    .bind(p as i64)
    .bind(c as i64)
    .bind(cost)
    .bind(model)
    .bind(user)
    .bind(error)
    .bind(timing.cached_tokens as i64)
    .bind(timing.first_token.map(|d| d.as_millis().min(i32::MAX as u128) as i32))
    .bind(plan)
    .bind(via)
    .bind(from_packs)
    .bind(counted)
    .execute(db)
    .await;
    if let Err(e) = r {
        tracing::warn!("could not record a provider request: {e}");
    }
}

/// Records a hand-over and puts the run on its new key.
pub async fn handed_over(db: &PgPool, gov: &RunGov, run: Uuid, to: &Switch, reason: &str, pause: Duration) {
    let from = gov.current_key();
    gov.set_key(to.key_id);
    let r = sqlx::query("insert into provider_handovers (id, workspace_id, run_id, from_key, to_key, reason, pause_ms) values ($1, $2, $3, $4, $5, $6, $7)")
        .bind(Uuid::now_v7())
        .bind(gov.workspace_id)
        .bind(run)
        .bind(from)
        .bind(to.key_id)
        .bind(reason)
        .bind(pause.as_millis().min(i32::MAX as u128) as i32)
        .execute(db)
        .await;
    let r2 = sqlx::query("update runs set company_key_id = $2, model = $3, updated_at = now() where id = $1").bind(run).bind(to.key_id).bind(format!("{}/{}", to.provider, to.model)).execute(db).await;
    if let Err(e) = r.and(r2) {
        tracing::warn!("could not record a hand-over: {e}");
    }
}

/// When no key is left: the workspace's rule. Some: use the included
/// hours (the server's own key). None: pause and tell the starter.
pub async fn all_failed(db: &PgPool, gov: &RunGov) -> Option<Switch> {
    let rule: Option<String> = sqlx::query_scalar("select all_fail from company_provider_rules where workspace_id = $1").bind(gov.workspace_id).fetch_optional(db).await.ok().flatten();
    if rule.as_deref() == Some("hours") && !gov.pinned {
        if let Some((key, provider, model)) = gov.included.clone() {
            return Some(Switch { key_id: None, label: "the credits included in your plan".into(), base_url: crate::http::agent::provider_base_url(&provider), provider, model, secret: key, custom_endpoint: false });
        }
    }
    None
}

/// Tells the task's starter it is waiting for a provider.
pub async fn tell_waiting(db: &PgPool, gov: &RunGov, title: &str) {
    let id = Uuid::now_v7();
    let body = format!("“{title}” is waiting: no company provider its group may use is answering. It picks up where it stopped as soon as one does.");
    let r = sqlx::query("insert into inbox_items (id, workspace_id, user_id, kind, conversation_id, body, options) values ($1, $2, $3, 'alert', $4, $5, '[]'::jsonb)")
        .bind(id)
        .bind(gov.workspace_id)
        .bind(gov.user_id)
        .bind(gov.conversation_id)
        .bind(&body)
        .execute(db)
        .await;
    if r.is_ok() {
        crate::live::publish_to(gov.workspace_id, gov.user_id, "inbox.created", json!({ "id": id, "userId": gov.user_id, "kind": "alert" }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(provider: &str, groups: Vec<Uuid>) -> Key {
        Key {
            id: Uuid::now_v7(),
            provider: provider.into(),
            label: "k".into(),
            secret: "s".into(),
            base_url: None,
            groups,
            at_budget: "next".into(),
            budget_cents: None,
            default_model: Some("d".into()),
            models: vec!["m1".into(), "d".into()],
            state: "active".into(),
            failed_at: None,
            price_in: Some(3_000_000),
            price_out: Some(15_000_000),
        }
    }

    #[test]
    fn which_keys_a_run_may_use() {
        let g = Uuid::from_u128(1);
        let now = chrono::Utc::now();
        assert!(open_to(&key("anthropic", vec![]), Some(g), false, now));
        assert!(!open_to(&key("anthropic", vec![Uuid::from_u128(2)]), Some(g), false, now));
        assert!(!open_to(&key("anthropic", vec![]), Some(g), true, now), "pinned repositories stay on the endpoint");
        assert!(open_to(&key("endpoint", vec![]), Some(g), true, now));
        let mut failed = key("openai", vec![]);
        failed.failed_at = Some(now - chrono::Duration::seconds(30));
        assert!(!open_to(&failed, Some(g), false, now));
        failed.failed_at = Some(now - chrono::Duration::seconds(300));
        assert!(open_to(&failed, Some(g), false, now), "tried again after the cool-off");
    }

    #[test]
    fn models_and_costs() {
        let k = key("anthropic", vec![]);
        assert_eq!(k.model_for("anthropic", "m1").as_deref(), Some("m1"));
        assert_eq!(k.model_for("openai", "x").as_deref(), Some("d"));
        assert_eq!(k.cost(1_000_000, 100_000), Some(3_000_000 + 1_500_000));
        assert_eq!(status_of("anthropic error 429 Too Many Requests: slow down"), 429);
        assert_eq!(status_of("sending openai request"), 0);
        assert!(worth_moving(402) && worth_moving(503) && !worth_moving(400));
    }
}

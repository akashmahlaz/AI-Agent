//! The model-call gateway: every request to a model provider leaves the
//! server through here, whether a task's step or a conversation summary.
//!
//! For each call it:
//! - checks the workspace's policy still lets this person's agents think
//!   with the provider (a route or a hand-over can land on one the task
//!   didn't start with);
//! - stops a call when the workspace's own encryption key isn't answering;
//! - turns the saved connection into what the request carries: a key, an
//!   Azure `api-key`, a Vertex token minted for the customer's service
//!   account, or Bedrock credentials that sign the request;
//! - adds every value it mints to the run's redaction list, and redacts
//!   the provider's error before it goes anywhere;
//! - records the request in `provider_requests` (provider, model, who,
//!   status, latency, tokens, cost), the company key relay included.
//!
//! The task's sandbox never reaches the internet; only this does.

use std::pin::Pin;
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use anyhow::{Result, anyhow};
use dashmap::DashMap;
use futures::Stream;
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

use super::openai::{self, ChatMessage, OpenAiEvent};
use super::{anthropic, cloud, ours, relay::RunGov};

pub type ModelStream = Pin<Box<dyn Stream<Item = Result<OpenAiEvent>> + Send>>;

/// Who is calling and where, for the policy and the record.
pub struct Caller<'a> {
    pub db: &'a PgPool,
    pub gov: Option<&'a RunGov>,
    pub workspace: Option<Uuid>,
    pub user: Uuid,
    pub run: Option<Uuid>,
    /// How far past the plan's allowance this may go.
    pub room: ours::Room,
}

/// Where the call goes.
pub struct Target<'a> {
    pub provider: &'a str,
    pub model: &'a str,
    /// What was saved: a key, or a cloud provider's connection.
    pub key: &'a str,
    pub base_url: &'a str,
    pub client: &'a reqwest::Client,
    /// A custom provider that speaks Anthropic's messages API.
    pub anthropic_style: bool,
    /// The header a custom provider's key goes in.
    pub auth_header: Option<&'a str>,
}

/// Allowed providers per (workspace, person), briefly.
static ALLOWED: LazyLock<DashMap<(Uuid, Uuid), (Instant, Option<Vec<String>>)>> = LazyLock::new(DashMap::new);

/// Forget what the gateway remembers of a workspace's policy.
pub fn forget(ws: Uuid) {
    ALLOWED.retain(|k, _| k.0 != ws);
}

async fn allowed(db: &PgPool, ws: Uuid, user: Uuid) -> Result<Option<Vec<String>>> {
    if let Some(hit) = ALLOWED.get(&(ws, user)).filter(|h| h.0.elapsed() < Duration::from_secs(30)) {
        return Ok(hit.1.clone());
    }
    let v = crate::http::policy::providers_for(db, ws, user).await.map_err(|e| anyhow!("{e}"))?;
    ALLOWED.insert((ws, user), (Instant::now(), v.clone()));
    Ok(v)
}

/// Whether the policy refuses the provider for this caller.
pub async fn refuses(db: &PgPool, ws: Option<Uuid>, user: Uuid, provider: &str) -> Option<String> {
    let ws = ws?;
    if !crate::http::policy::PROVIDERS.contains(&provider) {
        return None;
    }
    match allowed(db, ws, user).await {
        Ok(Some(list)) if !list.iter().any(|p| p == provider) => Some(format!("The workspace's policy doesn't let agents think with {provider}. Ask an admin, or pick another model.")),
        _ => None,
    }
}

/// Opens one streamed model call. A call that fails to open is recorded
/// here; the caller records how a stream that opened ended.
pub async fn open(c: &Caller<'_>, t: &Target<'_>, messages: &[ChatMessage], tools: &[Value], reasoning: Option<&str>) -> Result<ModelStream> {
    if let Some(why) = refuses(c.db, c.workspace, c.user, t.provider).await {
        record(c, t, 403, Duration::ZERO, None, Some(&why)).await;
        return Err(anyhow!("{} error 403 Forbidden: {why}", t.provider));
    }
    if let Some(ws) = c.workspace {
        if crate::http::kms::locked(c.db, ws).await {
            let why = "The workspace's encryption key isn't answering, so new model calls are paused until it does.";
            record(c, t, 423, Duration::ZERO, None, Some(why)).await;
            return Err(anyhow!("{} error 423 Locked: {why}", t.provider));
        }
    }
    // One of lovecode's own models: the real one goes in here, and nowhere else.
    let ours = if t.provider == ours::NAME {
        let why = match ours::refuses(c.db, c.workspace, t.model, c.room).await {
            Ok(None) => None,
            Ok(Some(why)) => Some((402, why)),
            Err(e) => Some((503, format!("the plan couldn't be checked: {e:#}"))),
        };
        if let Some((status, why)) = why {
            record(c, t, status, Duration::ZERO, None, Some(&why)).await;
            return Err(anyhow!("{} error {status}: {why}", t.provider));
        }
        Some(ours::get(t.model).ok_or_else(|| anyhow!("lovecode error 404: this model isn't offered any more"))?)
    } else {
        None
    };
    let ours_key = ours.as_ref().map(ours::Ours::key).transpose()?;
    let real = match (&ours, &ours_key) {
        (Some(o), Some(k)) => Target { provider: t.provider, model: &o.model, key: k, base_url: &o.base_url, client: t.client, anthropic_style: o.api_style == "anthropic", auth_header: o.auth_header.as_deref() },
        _ => Target { ..*t },
    };
    let responses = match &ours {
        Some(o) => o.api_style == "responses",
        None => t.provider == "openai" && openai::requires_responses_api(t.model),
    };
    // What is recorded keeps the name the person picked.
    let (asked, t) = (t, &real);
    // A company key's assumed role carries the workspace as its external
    // id; a person's own key, the person.
    let who = match c.gov.and_then(|g| g.current_key().map(|_| g.workspace_id)) {
        Some(ws) => ws.to_string(),
        None => c.user.to_string(),
    };
    let access = if cloud::is_cloud(t.provider) {
        match cloud::access(t.provider, t.key, &who).await {
            Ok(a) => a,
            Err(e) => {
                let msg = redact(c.run, &format!("{e:#}"));
                record(c, t, 401, Duration::ZERO, None, Some(&msg)).await;
                return Err(anyhow!("{} error 401 Unauthorized: {msg}", t.provider));
            }
        }
    } else {
        cloud::Access { key: t.key.to_owned(), header: t.auth_header.map(str::to_owned), minted: vec![] }
    };
    if let Some(run) = c.run {
        super::redact::add(run, access.minted.iter().cloned().chain(std::iter::once(access.key.clone())));
    }
    let header = access.header.as_deref();
    let started = Instant::now();
    let opened: Result<ModelStream> = async {
        Ok(if t.provider == "anthropic" || t.anthropic_style {
            let base = t.anthropic_style.then_some(t.base_url);
            Box::pin(anthropic::stream_chat_at(t.client, base, header, &access.key, t.model, messages, tools, reasoning).await?) as ModelStream
        } else if responses {
            Box::pin(openai::stream_responses(t.client, &access.key, t.base_url, t.model, messages, tools, reasoning).await?) as ModelStream
        } else {
            Box::pin(openai::stream_chat_with(t.client, &access.key, header, t.base_url, t.model, messages, tools, reasoning).await?) as ModelStream
        })
    }
    .await;
    match opened {
        Ok(s) => Ok(s),
        Err(e) => {
            let msg = redact(c.run, &format!("{e:#}"));
            record(c, asked, super::relay::status_of(&msg), started.elapsed(), None, Some(&msg)).await;
            Err(anyhow!("{msg}"))
        }
    }
}

fn redact(run: Option<Uuid>, s: &str) -> String {
    super::redact::text(run, s).into_owned()
}

/// Records one model request: what went where, how it went and its tokens.
pub async fn record(c: &Caller<'_>, t: &Target<'_>, status: u16, latency: Duration, usage: Option<(u64, u64)>, error: Option<&str>) {
    record_timed(c, t, status, latency, usage, error, super::relay::Timing::default()).await;
}

/// [`record`] with the cache reads and the time to the first token.
#[allow(clippy::too_many_arguments)]
pub async fn record_timed(c: &Caller<'_>, t: &Target<'_>, status: u16, latency: Duration, usage: Option<(u64, u64)>, error: Option<&str>, timing: super::relay::Timing) {
    let error = error.map(|e| redact(c.run, e).chars().take(300).collect::<String>());
    super::relay::record_with(c.db, c.gov, c.workspace, c.run, c.user, t.provider, t.model, status, latency, usage, error.as_deref(), timing).await;
}

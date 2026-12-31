//! lovecode's own models for `love` in the terminal (and anything else that
//! speaks OpenAI's chat completions), with a person's API token:
//!
//! - `GET /v1/models`: the models the token's workspace may use, and under
//!   `account` its plan and how much of the allowance is left;
//! - `POST /v1/chat/completions`: one streamed reply.
//!
//! What the workspace's admin connected in Admin, Providers comes along as
//! `workspace/<provider>/<model>`, on the company's key.
//!
//! Every call goes through the gateway like a task's own, so the plan, its
//! monthly allowance and the workspace's policy hold here too, and the
//! caller never learns the real model, its address or its key.

use std::collections::HashMap;
use std::convert::Infallible;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode},
    response::{
        IntoResponse, Response,
        sse::{Event, KeepAlive, Sse},
    },
    routing::{get, post},
};
use dashmap::DashMap;
use futures::{Stream, StreamExt};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::{
    error::{AppError, AppResult},
    perm::{self, Perm},
    tokens,
};
use crate::{
    agent::{
        context, gateway,
        openai::{ChatMessage, OpenAiEvent},
        ours,
        relay::{self, RunGov, Timing, status_of},
    },
    state::AppState,
};

/// A long chat with pictures in it.
const MOST_BYTES: usize = 32 * 1024 * 1024;

static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder().connect_timeout(Duration::from_secs(15)).read_timeout(Duration::from_secs(300)).build().unwrap_or_default());

/// Before the models of the workspace's own keys.
const SHARED: &str = "workspace/";

pub fn routes() -> Router<AppState> {
    Router::new().route("/v1/models", get(list)).route("/v1/chat/completions", post(complete).layer(DefaultBodyLimit::max(MOST_BYTES)))
}

/// Whose token this is. Only a token: it says which workspace pays.
async fn caller(state: &AppState, headers: &HeaderMap) -> AppResult<tokens::Grant> {
    let token = super::token_from_request(headers).filter(|t| tokens::is_api_token(t)).ok_or(AppError::Unauthorized)?;
    let g = tokens::check(&state.db, token).await?;
    // A service account isn't a member; its token's scopes are its rights.
    if g.account.is_none() {
        perm::member(&state.db, g.workspace_id, g.user_id).await?.require(Perm::TaskStart)?;
    }
    Ok(g)
}

/// GET /v1/models
async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let g = caller(&state, &headers).await?;
    let plan = super::plans::of(&state.db, g.workspace_id).await?;
    let all = ours::all();
    let mut open: Vec<_> = all.iter().filter(|m| m.allows(plan)).collect();
    // The usual one first: that is what a client begins with.
    let usual = ours::default_for(plan);
    let usual = |m: &ours::Offer| usual.as_deref().and_then(|u| u.split_once('/')).is_some_and(|u| u.1 == m.slug);
    open.sort_by_key(|m| !usual(m));
    // A model of several providers comes first by itself, for whichever is
    // best now, and then once for each of them, told apart by price and speed.
    let mut mine: Vec<Value> = Vec::new();
    for m in &open {
        let ways: Vec<&ours::Ours> = m.open(plan).collect();
        mine.push(json!({ "id": format!("{}/{}", ours::NAME, m.slug), "object": "model", "owned_by": ours::NAME, "display_name": m.name, "description": m.description, "context_length": ways.first().and_then(|w| w.context), "default": usual(m) }));
        if ways.len() > 1 {
            mine.extend(ways.iter().map(|w| json!({ "id": format!("{}/{}@{}", ours::NAME, m.slug, w.code), "object": "model", "owned_by": ours::NAME, "display_name": format!("{} {}", m.name, about(w)), "description": m.description, "context_length": w.context, "default": false })));
        }
    }
    let bad = |e: anyhow::Error| AppError::Internal(format!("{e:#}"));
    for m in relay::shared(&state.db, g.workspace_id, g.account.is_none().then_some(g.user_id)).await.map_err(bad)? {
        mine.push(json!({ "id": format!("{SHARED}{}/{}", m.provider, m.model), "object": "model", "owned_by": "workspace", "display_name": m.model, "description": format!("From {}", m.label), "default": false }));
    }
    let (limit, used) = (ours::limit(&state.db, g.workspace_id, plan).await.map_err(bad)?, ours::spent(&state.db, g.workspace_id, plan).await.map_err(bad)?);
    let workspace: Option<String> = sqlx::query_scalar("select name from workspaces where id = $1").bind(g.workspace_id).fetch_optional(&state.db).await?;
    // A trial's use doesn't begin again.
    let resets: Option<chrono::NaiveDate> = if plan == super::plans::Plan::Trial { None } else { Some(sqlx::query_scalar("select (date_trunc('month', now()) + interval '1 month')::date").fetch_one(&state.db).await?) };
    let locked: Vec<Value> = all.iter().filter(|m| !m.allows(plan)).map(|m| json!({ "name": m.name, "plan": m.min_plan() })).collect();
    let account = json!({
        "workspace": workspace, "plan": plan.key(), "planName": plan.name(), "resetsOn": resets, "locked": locked,
        "usedPercent": ours::percent(used, limit).floor(), "usedMicros": used, "limited": ours::allowance().on,
    });
    Ok(Json(json!({ "object": "list", "data": mine, "account": account })))
}

/// `($4 / $20, 0.8s)`: what tells one way to a model from another.
fn about(w: &ours::Ours) -> String {
    let usd = |n: i64| {
        let s = format!("{:.3}", n as f64 / 1e6);
        format!("${}", s.trim_end_matches('0').trim_end_matches('.'))
    };
    let price = w.priced.then(|| format!("{} / {}", usd(w.price_in), usd(w.price_out)));
    let speed = ours::speed(w.id).map(|s| format!("{:.1}s", s.first_ms as f64 / 1000.0));
    match [price, speed].into_iter().flatten().collect::<Vec<_>>().join(", ") {
        s if s.is_empty() => format!("(route {})", &w.code[..2]),
        s => format!("({s})"),
    }
}

#[derive(Deserialize)]
struct Ask {
    model: String,
    messages: Vec<Value>,
    #[serde(default)]
    tools: Vec<Value>,
    #[serde(default)]
    reasoning_effort: Option<String>,
    #[serde(default)]
    stream: bool,
}

/// An error as clients of this API read it.
fn no(status: u16, code: &str, message: &str) -> Response {
    let status = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
    (status, Json(json!({ "error": { "message": message, "type": code, "code": code } }))).into_response()
}

/// What went wrong with the real provider, in words that don't name it.
fn plain(e: &str) -> (u16, &'static str, String) {
    // Ours to say in full: the plan, the policy, the workspace's key.
    if let Some(rest) = e.strip_prefix("lovecode error ") {
        let status = rest.get(..3).and_then(|s| s.parse().ok()).unwrap_or(503);
        let said = rest.split_once(": ").map_or(rest, |r| r.1);
        return (status, if status == 402 { "insufficient_quota" } else { "refused" }, said.to_owned());
    }
    if context::too_long(e) {
        return (400, "context_length_exceeded", "This is over the model's maximum context length.".into());
    }
    match status_of(e) {
        429 => (429, "rate_limited", "The model is busy. Try again in a moment.".into()),
        400 | 413 | 422 => (400, "invalid_request", "The model didn't take this request.".into()),
        // Its own key or credit: nothing the caller can mend.
        401..=403 => (503, "unavailable", "This model isn't answering right now. Pick another one, or try again later.".into()),
        _ => (502, "unavailable", "The model isn't answering right now.".into()),
    }
}

/// Reads the messages; the thoughts of earlier replies come along.
fn read(messages: Vec<Value>) -> Result<Vec<ChatMessage>, serde_json::Error> {
    messages
        .into_iter()
        .map(|m| {
            let thought = ["reasoning_content", "reasoning"].iter().find_map(|k| m[*k].as_str()).map(str::to_owned);
            let mut m: ChatMessage = serde_json::from_value(m)?;
            m.reasoning = thought;
            Ok(m)
        })
        .collect()
}

/// Replies being written, per person. What a reply costs is known when it
/// ends, so many at once could run far past an allowance.
static AT_ONCE: LazyLock<DashMap<Uuid, usize>> = LazyLock::new(DashMap::new);
const MOST_AT_ONCE: usize = 8;

struct Turn(Uuid);

impl Turn {
    fn take(user: Uuid) -> Option<Turn> {
        let mut n = AT_ONCE.entry(user).or_insert(0);
        (*n < MOST_AT_ONCE).then(|| {
            *n += 1;
            Turn(user)
        })
    }
}

impl Drop for Turn {
    fn drop(&mut self) {
        if let Some(mut n) = AT_ONCE.get_mut(&self.0) {
            *n = n.saturating_sub(1);
        }
        AT_ONCE.remove_if(&self.0, |_, n| *n == 0);
    }
}

/// Records the call when it is over, also when the caller hung up half way.
struct Bill {
    db: sqlx::PgPool,
    workspace: Uuid,
    user: Uuid,
    /// The company key that pays, for one of the workspace's own models.
    gov: Option<RunGov>,
    provider: String,
    slug: String,
    /// The way it went.
    via: Option<Uuid>,
    started: Instant,
    first: Option<Duration>,
    /// In and out, and what it cost.
    usage: Option<(u64, u64, Timing)>,
    /// Our own reading of what went in, and the letters that came out: what
    /// counts when the provider never says.
    sent: u64,
    out: u64,
    failed: Option<String>,
}

impl Bill {
    fn fail(&mut self, why: String) {
        self.failed = Some(why);
    }
}

impl Drop for Bill {
    fn drop(&mut self) {
        let Ok(rt) = tokio::runtime::Handle::try_current() else { return };
        let (db, ws, user, slug) = (self.db.clone(), self.workspace, self.user, std::mem::take(&mut self.slug));
        let (gov, provider, via) = (self.gov.take(), std::mem::take(&mut self.provider), self.via);
        let (took, first, failed) = (self.started.elapsed(), self.first, self.failed.take());
        let (p, c, timing) = self.usage.unwrap_or(if failed.is_some() && self.out == 0 { (0, 0, Timing::default()) } else { (self.sent, self.out.div_ceil(4), Timing::default()) });
        rt.spawn(async move {
            let call = gateway::Caller { db: &db, gov: gov.as_ref(), workspace: Some(ws), user, run: None, room: ours::Room::New };
            let target = gateway::Target { provider: &provider, model: &slug, key: "", base_url: "", client: &HTTP, anthropic_style: false, auth_header: None, via: gateway::went(via) };
            let status = failed.as_deref().map_or(200, |e| Some(status_of(e)).filter(|s| *s != 0).unwrap_or(500));
            gateway::record_timed(&call, &target, status, took, Some((p, c)), failed.as_deref(), Timing { first_token: first, ..timing }).await;
        });
    }
}

/// The company key that has this model and is open to the caller, and what
/// pays for it. None: the workspace doesn't offer it (now).
async fn company(state: &AppState, g: &tokens::Grant, provider: &str, model: &str) -> AppResult<Option<(RunGov, relay::Switch)>> {
    let bad = |e: anyhow::Error| AppError::Internal(format!("{e:#}"));
    let user = g.account.is_none().then_some(g.user_id);
    if !relay::shared(&state.db, g.workspace_id, user).await.map_err(bad)?.iter().any(|m| m.provider == provider && m.model == model) {
        return Ok(None);
    }
    let group = match user {
        Some(u) => super::policy::group_of(&state.db, g.workspace_id, u).await?,
        None => None,
    };
    let gov = RunGov { workspace_id: g.workspace_id, user_id: g.user_id, conversation_id: Uuid::nil(), group, pinned: false, task_minutes: None, counting_since: Mutex::new(Instant::now()), key: Mutex::new(None), included: None, install_hosts: None };
    let to = relay::pick(&state.db, &gov, Some(provider), model, None).await.map_err(bad)?.filter(|s| s.provider == provider && s.model == model);
    Ok(to.map(|t| {
        gov.set_key(t.key_id);
        (gov, t)
    }))
}

/// POST /v1/chat/completions
async fn complete(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<Ask>) -> AppResult<Response> {
    let g = caller(&state, &headers).await?;
    super::limit::check(&[(&format!("models:{}", g.user_id), 120, Duration::from_secs(60))])?;
    if !b.stream {
        return Ok(no(400, "invalid_request", "Only streamed replies: send \"stream\": true."));
    }
    // One of the workspace's own, or one of lovecode's.
    let shared = match b.model.strip_prefix(SHARED).and_then(|m| m.split_once('/')) {
        Some((provider, model)) => match company(&state, &g, provider, model).await? {
            Some(s) => Some(s),
            None => return Ok(no(404, "not_found", "Your workspace doesn't offer this model now. Pick another one, or ask an admin.")),
        },
        None => None,
    };
    let (gov, to) = shared.unzip();
    let slug = to.as_ref().map_or_else(|| b.model.strip_prefix("lovecode/").unwrap_or(&b.model).to_owned(), |t| t.model.clone());
    let Ok(messages) = read(b.messages) else { return Ok(no(400, "invalid_request", "messages must be chat messages.")) };
    let Some(turn) = Turn::take(g.user_id) else { return Ok(no(429, "rate_limited", "Too many replies at once. Wait for one to end.")) };
    // The answer to a tool call: the work has begun.
    let room = if messages.last().is_some_and(|m| m.role == "tool") { ours::Room::Terminal } else { ours::Room::New };
    let effort = b.reasoning_effort.filter(|e| matches!(e.as_str(), "low" | "medium" | "high"));
    let mut bill = Bill { db: state.db.clone(), workspace: g.workspace_id, user: g.user_id, gov, provider: to.as_ref().map_or(ours::NAME, |t| &t.provider).to_owned(), slug: slug.clone(), via: None, started: Instant::now(), first: None, usage: None, sent: context::estimate(&messages, &b.tools) as u64, out: 0, failed: None };
    let call = gateway::Caller { db: &state.db, gov: bill.gov.as_ref(), workspace: Some(g.workspace_id), user: g.user_id, run: None, room };
    let target = match &to {
        Some(t) => gateway::Target { provider: &t.provider, model: &slug, key: &t.secret, base_url: &t.base_url, client: crate::agent::runner::llm_client(t.custom_endpoint), anthropic_style: false, auth_header: None, via: Default::default() },
        None => gateway::Target { provider: ours::NAME, model: &slug, key: "", base_url: "", client: &HTTP, anthropic_style: false, auth_header: None, via: Default::default() },
    };
    let stream = match gateway::open(&call, &target, &messages, &b.tools, effort.as_deref()).await {
        Ok(s) => s,
        Err(e) => {
            // The gateway has recorded this one.
            std::mem::forget(bill);
            let (status, code, said) = plain(&format!("{e:#}"));
            return Ok(no(status, code, &said));
        }
    };
    (bill.started, bill.via) = (Instant::now(), target.via.get().copied());
    Ok(Sse::new(chunks(stream, bill, turn, b.model)).keep_alive(KeepAlive::new().interval(Duration::from_secs(15))).into_response())
}

/// The gateway's events as OpenAI's chunks.
fn chunks(mut stream: gateway::ModelStream, mut bill: Bill, turn: Turn, model: String) -> impl Stream<Item = Result<Event, Infallible>> {
    let id = format!("chatcmpl-{}", Uuid::now_v7().simple());
    let chunk = move |delta: Value, finish: Option<&str>| Event::default().data(json!({ "id": id, "object": "chat.completion.chunk", "model": model, "choices": [{ "index": 0, "delta": delta, "finish_reason": finish }] }).to_string());
    async_stream::stream! {
        let _turn = turn;
        // Per call: its place, and how many letters of its arguments went out.
        let mut calls: HashMap<String, (usize, usize)> = HashMap::new();
        while let Some(event) = stream.next().await {
            let failed = match event {
                Ok(OpenAiEvent::TextDelta(t)) => {
                    bill.first.get_or_insert(bill.started.elapsed());
                    bill.out += t.len() as u64;
                    yield Ok(chunk(json!({ "content": t }), None));
                    continue;
                }
                Ok(OpenAiEvent::ReasoningDelta(t)) => {
                    bill.first.get_or_insert(bill.started.elapsed());
                    bill.out += t.len() as u64;
                    yield Ok(chunk(json!({ "reasoning_content": t }), None));
                    continue;
                }
                Ok(OpenAiEvent::ToolCallBegin { id, name, .. }) => {
                    bill.first.get_or_insert(bill.started.elapsed());
                    if !id.is_empty() && !calls.contains_key(&id) {
                        let n = calls.len();
                        calls.insert(id.clone(), (n, 0));
                        yield Ok(chunk(json!({ "tool_calls": [{ "index": n, "id": id, "type": "function", "function": { "name": name, "arguments": "" } }] }), None));
                    }
                    continue;
                }
                // The arguments so far, whole each time: only what is new goes on.
                Ok(OpenAiEvent::ToolCallInputDelta { id, arguments }) => {
                    if let Some((n, had)) = calls.get_mut(&id) && let Some(new) = arguments.get(*had..).filter(|s| !s.is_empty()) {
                        bill.out += new.len() as u64;
                        *had = arguments.len();
                        yield Ok(chunk(json!({ "tool_calls": [{ "index": *n, "function": { "arguments": new } }] }), None));
                    }
                    continue;
                }
                Ok(OpenAiEvent::Usage { prompt_tokens, completion_tokens, cached_tokens, written_tokens, cost_micros, .. }) => {
                    bill.usage = Some((prompt_tokens, completion_tokens, Timing { cached_tokens, written_tokens, cost_micros, first_token: None }));
                    yield Ok(Event::default().data(json!({ "choices": [], "usage": { "prompt_tokens": prompt_tokens, "completion_tokens": completion_tokens, "total_tokens": prompt_tokens + completion_tokens, "prompt_tokens_details": { "cached_tokens": cached_tokens } } }).to_string()));
                    continue;
                }
                Ok(OpenAiEvent::Finished { finish_reason, tool_calls }) => {
                    // What never came in pieces comes now.
                    for t in tool_calls {
                        let next = calls.len();
                        let (n, had) = *calls.entry(t.id.clone()).or_insert((next, 0));
                        let left = t.function.arguments.get(had..).unwrap_or("");
                        if n == next {
                            yield Ok(chunk(json!({ "tool_calls": [{ "index": n, "id": t.id, "type": "function", "function": { "name": t.function.name, "arguments": left } }] }), None));
                        } else if !left.is_empty() {
                            yield Ok(chunk(json!({ "tool_calls": [{ "index": n, "function": { "arguments": left } }] }), None));
                        }
                    }
                    yield Ok(chunk(json!({}), Some(&finish_reason)));
                    yield Ok(Event::default().data("[DONE]"));
                    return;
                }
                Ok(OpenAiEvent::ProviderRetry { .. } | OpenAiEvent::ProviderRequestId(_)) => continue,
                // Ending without a finish is how a cut-off reply looks to a client.
                Ok(OpenAiEvent::StreamInterrupted { message, .. }) => {
                    bill.fail(message);
                    return;
                }
                Err(e) => format!("{e:#}"),
            };
            let (status, _, said) = plain(&failed);
            bill.fail(failed);
            yield Ok(Event::default().data(json!({ "error": { "message": said, "code": status } }).to_string()));
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_never_name_the_real_provider() {
        let (s, _, said) = plain("openai error 401 Unauthorized: key sk-abc at api.vendor.example is wrong");
        assert_eq!(s, 503);
        assert!(!said.contains("vendor") && !said.contains("sk-"));
        let (s, code, said) = plain("lovecode error 402: This month's free use is finished.");
        assert_eq!((s, code, said.as_str()), (402, "insufficient_quota", "This month's free use is finished."));
        // The client cuts its chat to fit when it hears this.
        let (s, _, said) = plain("openai error 400 Bad Request: prompt is too long: 300000 tokens");
        assert!(s == 400 && context::too_long(&said));
    }
}

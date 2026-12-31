//! OpenAI Chat Completions streaming client with tool-call support.
//!
//! Yields a stream of `OpenAiEvent` items. The runner is responsible for
//! turning these into AI SDK UI Message Stream Protocol frames, accumulating
//! tool call arguments, executing tools, and looping.

use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::Duration,
};

use anyhow::{Context, Result, anyhow};
use bytes::Bytes;
use futures::{Stream, StreamExt};
use reqwest::Client;
use reqwest::Response;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    /// Provider-native message content. May be a plain string OR an array of
    /// structured parts (e.g. `[{"type":"text",...},{"type":"image_url",...}]`)
    /// to support vision attachments. OpenAI Chat Completions and the
    /// Responses API both accept either shape for `user` messages; Anthropic
    /// has a dedicated transformer in [`super::anthropic`].
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<ToolCall>>,
    /// What the model thought before this reply. Sent back only to the
    /// providers that take it ([`reasoning_field`]); open models plan across
    /// tool calls with it.
    #[serde(skip)]
    pub reasoning: Option<String>,
}

/// The message field a provider reads earlier reasoning from, or None when it
/// takes none (or wants it sealed, as Claude, GPT and Gemini do).
pub fn reasoning_field(base_url: &str, model: &str) -> Option<&'static str> {
    let m = model.to_ascii_lowercase();
    // lovecode's own models: the server hands it on where it is taken.
    if m.starts_with("lovecode/") {
        return Some("reasoning_content");
    }
    if base_url.contains("openrouter.ai") {
        let sealed = ["anthropic/", "openai/", "google/", "x-ai/"].iter().any(|p| m.starts_with(p));
        return (!sealed).then_some("reasoning");
    }
    ["api.deepseek.com", "api.moonshot.", "api.z.ai", "sailresearch.com"].iter().any(|h| base_url.contains(h)).then_some("reasoning_content")
}

/// The messages as the request carries them, with earlier reasoning where the
/// provider takes it.
fn messages_for(messages: &[ChatMessage], field: Option<&str>) -> Value {
    let mut out = serde_json::json!(messages);
    if let (Some(field), Some(list)) = (field, out.as_array_mut()) {
        for (m, sent) in messages.iter().zip(list) {
            if let Some(r) = m.reasoning.as_deref().filter(|r| !r.is_empty()) {
                sent[field] = Value::String(r.to_owned());
            }
        }
    }
    out
}

impl ChatMessage {
    /// Returns the textual content if and only if this message's content is a
    /// plain string. Returns `None` when content is missing OR when it's a
    /// structured parts array (callers needing parts should match on the raw
    /// `content` value directly).
    pub fn text_content(&self) -> Option<&str> {
        self.content.as_ref().and_then(|v| v.as_str())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolCall {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub function: ToolCallFunction,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolCallFunction {
    pub name: String,
    pub arguments: String,
}

pub fn requires_responses_api(model: &str) -> bool {
    let model = model.to_ascii_lowercase();
    model.starts_with("gpt-5") || model.contains("codex") || model.contains("5.3")
}

#[derive(Debug, Clone)]
pub enum OpenAiEvent {
    /// Streaming text delta from the assistant.
    TextDelta(String),
    /// Streaming reasoning/thinking chunk (e.g. DeepSeek-R1 `reasoning_content`,
    /// or text inside `<think>...</think>` tags from MiniMax / Qwen-thinking).
    ReasoningDelta(String),
    /// A tool call has begun (we got an id + name).
    ToolCallBegin {
        index: usize,
        id: String,
        name: String,
    },
    /// Partial tool input JSON streamed by the provider before invocation.
    ToolCallInputDelta { id: String, arguments: String },
    /// Provider token usage for the current model request.
    Usage {
        prompt_tokens: u64,
        completion_tokens: u64,
        total_tokens: u64,
        /// Prompt tokens the provider read from its prompt cache.
        cached_tokens: u64,
        /// Prompt tokens it wrote to that cache, where writing costs more.
        written_tokens: u64,
        /// What the provider itself says the request cost, in millionths of a dollar.
        cost_micros: Option<i64>,
    },
    /// Provider request was rate limited and retried before streaming began.
    ProviderRetry {
        attempt: usize,
        max_attempts: usize,
        delay_ms: u64,
        message: String,
    },
    /// Provider-side request id captured from response headers (e.g. OpenAI
    /// `x-request-id`, Anthropic `request-id`). Useful for log correlation.
    ProviderRequestId(String),
    /// Stream finished. The accumulated tool calls (if any) are returned so
    /// the runner can dispatch and loop.
    Finished {
        finish_reason: String,
        tool_calls: Vec<ToolCall>,
    },
    /// The underlying TCP connection was reset mid-stream (e.g. Anthropic load
    /// balancer closing idle connections, Windows OS error 10054).
    /// `retriable` is true when no content was emitted yet so the runner can
    /// transparently retry the step without the user seeing anything.
    StreamInterrupted {
        retriable: bool,
        message: String,
    },
}

#[derive(Debug, Clone)]
struct ProviderRetryInfo {
    attempt: usize,
    max_attempts: usize,
    delay_ms: u64,
    message: String,
}

/// State machine that splits a stream of text chunks into reasoning vs visible
/// segments based on `<think>...</think>` markers. Handles tag boundaries that
/// straddle SSE chunks.
#[derive(Default)]
pub struct ThinkSplitter {
    inside: bool,
    /// Pending characters that might be the start of a `<think>` or `</think>`
    /// tag (held back until we know for sure).
    pending: String,
}

impl ThinkSplitter {
    pub fn new() -> Self {
        Self::default()
    }

    /// Feed one chunk; returns ordered (is_reasoning, text) segments.
    pub fn feed(&mut self, chunk: &str) -> Vec<(bool, String)> {
        let mut input = std::mem::take(&mut self.pending);
        input.push_str(chunk);
        let mut out: Vec<(bool, String)> = Vec::new();
        let mut buf = String::new();
        let bytes = input.as_bytes();
        let mut i = 0;
        while i < bytes.len() {
            let rest = &input[i..];
            let needle = if self.inside { "</think>" } else { "<think>" };
            if rest.starts_with(needle) {
                if !buf.is_empty() {
                    out.push((self.inside, std::mem::take(&mut buf)));
                }
                self.inside = !self.inside;
                i += needle.len();
                continue;
            }
            // If the rest could be the start of either tag, hold it for next chunk.
            if rest.len() < needle.len() && needle.starts_with(rest) {
                self.pending = rest.to_owned();
                break;
            }
            // Also hold for the *other* tag possibility (so we don't emit `<` then
            // discover `<think>` next chunk).
            let other = if self.inside { "<think>" } else { "</think>" };
            if rest.len() < other.len() && other.starts_with(rest) {
                self.pending = rest.to_owned();
                break;
            }
            // Otherwise consume one char.
            let ch = rest.chars().next().unwrap();
            buf.push(ch);
            i += ch.len_utf8();
        }
        if !buf.is_empty() {
            out.push((self.inside, buf));
        }
        out
    }
}

/// Returns a sensible max output token limit based on the provider/model.
/// Some providers (MiniMax, Groq) have very low defaults if not specified.
/// Whether the request can write a whole file or page in one tool call: such a
/// reply needs more room than chat, or the call is cut off halfway.
pub fn draws_pages(tools: &[Value]) -> bool {
    ["design_canvas", "write_file", "apply_patch"].iter().any(|n| has_tool(tools, n))
}

fn has_tool(tools: &[Value], name: &str) -> bool {
    tools.iter().any(|t| t.pointer("/function/name").or_else(|| t.get("name")).and_then(Value::as_str) == Some(name))
}

/// The longest reply asked for when it can hold a file: hard problems take
/// tens of thousands of tokens of thinking before the first line.
const LONG_REPLY: u64 = 64_000;

/// The output limit for a Claude model; 8,192 for Claude 3 and for a reply
/// that writes nothing. Every Claude 4 model allows 32,000, Claude 5 far more.
pub fn claude_max_tokens(model: &str, long: bool) -> u64 {
    match long && !model.contains("claude-3") {
        true if ["-5-", "-5.", "opus-5", "sonnet-5", "haiku-5", "fable-5"].iter().any(|k| model.contains(k)) => LONG_REPLY,
        true => 32_000,
        false => 8_192,
    }
}

fn provider_max_output_tokens(base_url: &str, model: &str, long: bool) -> Option<u64> {
    let lower = model.to_ascii_lowercase();
    // Don't send max_tokens for o1/o3/o4/gpt-5 reasoning models (they use max_completion_tokens)
    if lower.contains("o1") || lower.contains("o3") || lower.contains("o4") || lower.starts_with("gpt-5") {
        return None;
    }
    // What the model really allows, when that is known.
    if let Some(f) = openrouter(base_url).then(|| super::model_facts::get(model)).flatten() {
        return Some(f.output.min(if long { LONG_REPLY } else { 8_192 }));
    }
    let tokens: u64 = if lower.contains("gpt-4o") {
        16_384
    } else if lower.contains("claude") {
        claude_max_tokens(model, long)
    } else if lower.contains("gemini") {
        if long { 32_768 } else { 8_192 }
    } else if base_url.contains("api.groq.com") {
        8_192
    } else if long {
        // Design mode / full-page HTML generation: reasoning + artboard JSON
        // easily exceed 8,192 tokens on OpenRouter, DeepSeek, MiniMax, Qwen, etc.
        32_768
    } else {
        // Safe default for general chat on MiniMax, DeepSeek, OpenRouter, etc.
        8_192
    };
    Some(tokens)
}

/// OpenRouter names a request's price in its answer, in dollars. With a key of
/// one's own at the provider behind it, that provider's part stands apart.
fn said_cost(usage: &Value) -> Option<i64> {
    let mut cost = usage.get("cost")?.as_f64()?;
    if usage["is_byok"] == true {
        cost += usage.pointer("/cost_details/upstream_inference_cost").and_then(Value::as_f64).unwrap_or(0.0);
    }
    (cost.is_finite() && cost >= 0.0).then(|| (cost * 1e6).round() as i64)
}

pub fn openrouter(base_url: &str) -> bool {
    base_url.contains("openrouter.ai")
}

/// Whether a provider's error is about the thinking setting.
fn refuses_reasoning(error: &str) -> bool {
    let e = error.to_ascii_lowercase();
    // "reasoning_content" is about the thoughts sent back, not the setting.
    (e.contains("error 400") || e.contains("error 422")) && e.replace("reasoning_content", "").contains("reasoning")
}

fn drop_reasoning(body: &mut Value) -> bool {
    let Some(o) = body.as_object_mut() else { return false };
    let a = o.remove("reasoning").is_some();
    o.remove("reasoning_effort").is_some() || a
}

/// Whether a provider's error says the output limit asked for is too high.
fn refuses_max_tokens(error: &str) -> bool {
    let e = error.to_ascii_lowercase();
    if refuses_reasoning(&e) {
        return false;
    }
    // OpenRouter's 402 names the limit when the credit left covers a shorter
    // reply but not one this long.
    (e.contains("error 400") || e.contains("error 422") || (e.contains("error 402") && e.contains("fewer max_tokens"))) && (e.contains("max_tokens") || e.contains("max tokens") || e.contains("maximum output"))
}

/// Remember the highest accepted `max_tokens` per `(base_url, model)` so
/// subsequent steps don't waste a 400 round-trip.
static MODEL_MAX_TOKENS_CAP: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();

fn max_tokens_cache_key(base_url: &str, model: &str) -> String {
    format!("{}::{}", base_url.trim_end_matches('/'), model.to_ascii_lowercase())
}

fn cached_max_tokens_cap(base_url: &str, model: &str) -> Option<u64> {
    MODEL_MAX_TOKENS_CAP
        .get()?
        .lock()
        .ok()?
        .get(&max_tokens_cache_key(base_url, model))
        .copied()
}

fn record_max_tokens_cap(base_url: &str, model: &str, cap: u64) {
    let map = MODEL_MAX_TOKENS_CAP.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(mut guard) = map.lock() {
        let key = max_tokens_cache_key(base_url, model);
        guard
            .entry(key)
            .and_modify(|existing| *existing = (*existing).min(cap))
            .or_insert(cap);
    }
}

/// Tiered output-limit fallback: 64,000 -> 32,768 -> 16,384 -> 8,192.
fn next_lower_max_tokens(current: u64) -> Option<u64> {
    if current > 32_768 {
        Some(32_768)
    } else if current > 16_384 {
        Some(16_384)
    } else if current > 8_192 {
        Some(8_192)
    } else {
        None
    }
}

/// Returns true if the provider is known to support `stream_options: { include_usage: true }`.
/// Addresses that refused `stream_options`.
static NO_STREAM_OPTIONS: Mutex<std::collections::BTreeSet<String>> = Mutex::new(std::collections::BTreeSet::new());

fn refused_stream_options(base_url: &str) -> bool {
    NO_STREAM_OPTIONS.lock().is_ok_and(|no| no.contains(base_url))
}

fn refuses_stream_options(error: &str) -> bool {
    let e = error.to_ascii_lowercase();
    (e.contains("error 400") || e.contains("error 422")) && (e.contains("stream_options") || e.contains("include_usage"))
}

/// Map UI-level reasoning hint ("none"|"auto"|"low"|"medium"|"high") to
/// OpenAI's `reasoning_effort` value. Returns `None` to omit the field
/// (so non-reasoning models aren't broken by an unexpected key).
fn openai_reasoning_effort(level: Option<&str>) -> Option<&'static str> {
    match level.map(str::to_ascii_lowercase).as_deref() {
        Some("low") => Some("low"),
        Some("medium") => Some("medium"),
        Some("high") => Some("high"),
        // "auto" lets us send `medium` so the model actually emits reasoning;
        // OpenAI defaults to `medium` already, but being explicit guarantees it.
        Some("auto") => Some("medium"),
        _ => None,
    }
}

/// The same, with the key in a header of the endpoint's choosing (a custom
/// provider's "Auth header"); None or Authorization sends a Bearer token.
#[allow(clippy::too_many_arguments)]
pub async fn stream_chat_with(
    client: &Client,
    api_key: &str,
    auth_header: Option<&str>,
    base_url: &str,
    model: &str,
    messages: &[ChatMessage],
    tools: &[Value],
    reasoning_level: Option<&str>,
) -> Result<impl Stream<Item = Result<OpenAiEvent>> + use<>> {
    let url = format!("{}/chat/completions", base_url.trim_end_matches('/'));

    tracing::debug!(model = %model, base_url = %base_url, "openai_stream_start");

    let mut body = serde_json::json!({
        "model": model,
        "stream": true,
        "messages": messages_for(messages, reasoning_field(base_url, model)),
    });
    // Without it many never say what a reply took. OpenRouter always does.
    if !openrouter(base_url) && !refused_stream_options(base_url) {
        body["stream_options"] = serde_json::json!({ "include_usage": true });
    }
    // Claude's cache has to be asked for; the others keep theirs by themselves.
    // https://openrouter.ai/docs/guides/best-practices/prompt-caching
    if openrouter(base_url) && model.contains("claude") {
        body["cache_control"] = serde_json::json!({ "type": "ephemeral" });
    }
    let long = draws_pages(tools);
    if let Some(mut max_tokens) = provider_max_output_tokens(base_url, model, long) {
        if let Some(cap) = cached_max_tokens_cap(base_url, model) {
            max_tokens = max_tokens.min(cap);
        }
        body["max_tokens"] = serde_json::json!(max_tokens);
    }
    // Only include tools/tool_choice when there are actual tools defined.
    // Sending tool_choice:"auto" with an empty array is rejected by many providers.
    if !tools.is_empty() {
        body["tools"] = serde_json::json!(tools);
        body["tool_choice"] = serde_json::json!("auto");
    }
    match openai_reasoning_effort(reasoning_level) {
        // OpenRouter reads its own `reasoning` object, and refuses one that
        // has both an effort and a token count.
        Some(effort) if openrouter(base_url) => body["reasoning"] = serde_json::json!({ "effort": effort }),
        Some(effort) => body["reasoning_effort"] = serde_json::json!(effort),
        // Left alone, some models think at their highest: whole files drafted
        // in the thoughts, and no room left in the reply to write them.
        None if openrouter(base_url) && long => body["reasoning"] = serde_json::json!({ "effort": "low" }),
        None => {}
    }

    let (response, retries) = loop {
        match send_openai_stream_request(client, api_key, auth_header, &url, &body, "openai").await {
            Ok(ok) => break ok,
            Err(e) if refuses_stream_options(&format!("{e:#}")) && body.as_object_mut().is_some_and(|b| b.remove("stream_options").is_some()) => {
                if let Ok(mut no) = NO_STREAM_OPTIONS.lock() {
                    no.insert(base_url.to_owned());
                }
            }
            // A model that takes no such setting still answers without it.
            Err(e) if refuses_reasoning(&format!("{e:#}")) && drop_reasoning(&mut body) => {
                tracing::warn!(model = %model, "provider refused the reasoning setting; sending the request without it");
            }
            Err(e) if refuses_max_tokens(&format!("{e:#}")) => {
                let Some(next_cap) = body["max_tokens"].as_u64().and_then(next_lower_max_tokens) else {
                    return Err(e);
                };
                tracing::warn!(
                    model = %model,
                    previous_max_tokens = body["max_tokens"].as_u64().unwrap_or(0),
                    next_max_tokens = next_cap,
                    "provider refused max_tokens; stepping down and caching cap"
                );
                record_max_tokens_cap(base_url, model, next_cap);
                body["max_tokens"] = serde_json::json!(next_cap);
            }
            Err(e) => return Err(e),
        }
    };

    let request_id = extract_request_id(response.headers());
    let byte_stream = response.bytes_stream();

    let prefix: Vec<Result<OpenAiEvent>> = retries
        .into_iter()
        .map(|retry| {
            Ok(OpenAiEvent::ProviderRetry {
                attempt: retry.attempt,
                max_attempts: retry.max_attempts,
                delay_ms: retry.delay_ms,
                message: retry.message,
            })
        })
        .chain(request_id.map(|id| Ok(OpenAiEvent::ProviderRequestId(id))))
        .collect();

    Ok(futures::stream::iter(prefix).chain(parse_sse(byte_stream)))
}

pub async fn stream_responses(
    client: &Client,
    api_key: &str,
    base_url: &str,
    model: &str,
    messages: &[ChatMessage],
    tools: &[Value],
    reasoning_level: Option<&str>,
) -> Result<impl Stream<Item = Result<OpenAiEvent>> + use<>> {
    let url = format!("{}/responses", base_url.trim_end_matches('/'));
    let (instructions, input) = to_responses_input(messages);
    let response_tools = to_responses_tools(tools);

    let mut body = serde_json::json!({
        "model": model,
        "stream": true,
        "input": input,
    });
    if let Some(instructions) = instructions {
        body["instructions"] = serde_json::json!(instructions);
    }
    if !response_tools.is_empty() {
        body["tools"] = serde_json::json!(response_tools);
        body["tool_choice"] = serde_json::json!("auto");
        body["parallel_tool_calls"] = serde_json::json!(true);
    }
    if let Some(effort) = openai_reasoning_effort(reasoning_level) {
        // `summary: "auto"` is REQUIRED to receive
        // `response.reasoning_summary_text.delta` SSE events.
        // Without it, gpt-5/o-series do reasoning silently and emit no delta.
        body["reasoning"] = serde_json::json!({ "effort": effort, "summary": "auto" });
    } else {
        // Even when no explicit effort is set, request reasoning summaries so
        // gpt-5 / o-series surface their thinking instead of staying silent.
        body["reasoning"] = serde_json::json!({ "summary": "auto" });
    }

    let (response, retries) =
        send_openai_stream_request(client, api_key, None, &url, &body, "openai responses").await?;

    let request_id = extract_request_id(response.headers());
    let byte_stream = response.bytes_stream();

    let prefix: Vec<Result<OpenAiEvent>> = retries
        .into_iter()
        .map(|retry| {
            Ok(OpenAiEvent::ProviderRetry {
                attempt: retry.attempt,
                max_attempts: retry.max_attempts,
                delay_ms: retry.delay_ms,
                message: retry.message,
            })
        })
        .chain(request_id.map(|id| Ok(OpenAiEvent::ProviderRequestId(id))))
        .collect();

    Ok(futures::stream::iter(prefix).chain(parse_responses_sse(byte_stream)))
}

/// Extract the provider-assigned request id from response headers.
/// OpenAI uses `x-request-id`; Anthropic uses `request-id`. We try both.
fn extract_request_id(headers: &reqwest::header::HeaderMap) -> Option<String> {
    headers
        .get("x-request-id")
        .or_else(|| headers.get("request-id"))
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
}

/// The key on a request: a Bearer token, or the raw key in another header.
pub fn with_key(req: reqwest::RequestBuilder, api_key: &str, auth_header: Option<&str>) -> reqwest::RequestBuilder {
    match auth_header.map(str::trim).filter(|h| !h.is_empty() && !h.eq_ignore_ascii_case("authorization")) {
        Some(h) => req.header(h, api_key),
        None => req.bearer_auth(api_key),
    }
}

tokio::task_local! {
    /// The request can go somewhere else, so a busy provider's answer is
    /// handed back at once and not waited out.
    pub static ELSEWHERE: bool;
}

/// How often a request is sent before a busy provider's answer counts.
pub fn attempts(most: usize) -> usize {
    if ELSEWHERE.try_with(|e| *e).unwrap_or(false) { 1 } else { most }
}

async fn send_openai_stream_request(
    client: &Client,
    api_key: &str,
    auth_header: Option<&str>,
    url: &str,
    body: &Value,
    label: &str,
) -> Result<(Response, Vec<ProviderRetryInfo>)> {
    let most = attempts(4);
    let mut retries = Vec::new();

    for attempt in 1..=most {
        // A Bedrock key signs the request (SigV4) rather than riding in it.
        let bytes = serde_json::to_vec(body)?;
        let req = if auth_header == Some(crate::agent::cloud::SIGV4) {
            crate::agent::cloud::sign_if_needed(client.post(url), "POST", url, api_key, auth_header, &bytes, "application/json")?
        } else {
            with_key(client.post(url), api_key, auth_header)
        };
        let response = req
            .header("content-type", "application/json")
            .body(bytes)
            .send()
            .await
            .with_context(|| format!("sending {label} request"))?;

        let status = response.status();
        if status.is_success() {
            return Ok((response, retries));
        }

        let retry_after = retry_after_delay(&response);
        let text = response.text().await.unwrap_or_default();
        if (status.as_u16() == 429 || crate::agent::keep_going::budget_in_use(&text)) && attempt < most {
            let delay = retry_after
                .or_else(|| retry_delay_from_body(&text))
                .unwrap_or_else(|| Duration::from_millis(750 * attempt as u64));
            tracing::warn!(
                attempt,
                max_attempts = most,
                retry_after_ms = delay.as_millis() as u64,
                "{label} rate limited; retrying"
            );
            retries.push(ProviderRetryInfo {
                attempt,
                max_attempts: most,
                delay_ms: delay.as_millis() as u64,
                message: format!("{label} was rate limited; retried request"),
            });
            let delay = delay.min(LONGEST_RATE_WAIT);
            crate::agent::states::rate_wait(delay, "openai", &said_in(&text)).await;
            tokio::time::sleep(delay).await;
            crate::agent::states::rate_resumed(delay).await;
            continue;
        }

        return Err(anyhow!("{label} error {status}{}: {text}", crate::agent::keep_going::retry_after_note(retry_after)));
    }

    Err(anyhow!("{label} error: exhausted retry attempts"))
}

/// The provider's own words in an error's body, one line, at most 240 letters.
pub fn said_in(body: &str) -> String {
    let v: Value = serde_json::from_str(body).unwrap_or_default();
    let v = if v.is_array() { &v[0] } else { &v };
    let said = [&v["error"]["message"], &v["message"], &v["error"]].into_iter().find_map(Value::as_str).unwrap_or("");
    said.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(240).collect()
}

/// The longest one wait for a rate limit, whatever the provider asks: the
/// runner decides how long to go on after that.
pub const LONGEST_RATE_WAIT: Duration = Duration::from_secs(300);

pub fn retry_after_delay(response: &Response) -> Option<Duration> {
    let value = response
        .headers()
        .get(reqwest::header::RETRY_AFTER)?
        .to_str()
        .ok()?;
    let seconds = value.parse::<f64>().ok()?;
    Some(Duration::from_secs_f64(seconds.clamp(0.0, 86_400.0)))
}

/// An error the provider sent inside a stream it had already answered with
/// 200, worded like a refused request so it is judged the same way.
fn error_in_stream(label: &str, err: &Value) -> anyhow::Error {
    let said = err.get("message").and_then(Value::as_str).map(str::to_owned).unwrap_or_else(|| err.to_string());
    let code = err.get("code").or_else(|| err.get("status"));
    match code.and_then(|c| c.as_u64().or_else(|| c.as_str()?.parse().ok())).filter(|c| (400..600).contains(c)) {
        Some(c) => anyhow!("{label} error {c}: {said}"),
        None => match code.and_then(Value::as_str) {
            Some(c) => anyhow!("{label} stream error ({c}): {said}"),
            None => anyhow!("{label} stream error: {said}"),
        },
    }
}

/// A reply that stopped before its end. Its text and calls can't be trusted
/// to be whole, so nothing of it runs and the step is asked for again.
fn broke_off(emitted: bool) -> OpenAiEvent {
    OpenAiEvent::StreamInterrupted { retriable: !emitted, message: "the reply broke off before it was finished".to_owned() }
}

fn retry_delay_from_body(body: &str) -> Option<Duration> {
    let marker = "Please try again in ";
    let start = body.find(marker)? + marker.len();
    let rest = &body[start..];
    let end = rest.find('s')?;
    let seconds = rest[..end].trim().parse::<f64>().ok()?;
    Some(Duration::from_secs_f64(seconds.clamp(0.0, 86_400.0) + 0.25))
}

fn to_responses_tools(tools: &[Value]) -> Vec<Value> {
    tools
        .iter()
        .filter_map(|tool| {
            let function = tool.get("function")?;
            Some(serde_json::json!({
                "type": "function",
                "name": function.get("name")?,
                "description": function.get("description").and_then(Value::as_str).unwrap_or(""),
                "parameters": function.get("parameters").cloned().unwrap_or_else(|| serde_json::json!({ "type": "object", "additionalProperties": true })),
                "strict": false,
            }))
        })
        .collect()
}

/// Text and pictures as the Responses API names them.
fn responses_parts(content: &Value) -> Value {
    let Some(parts) = content.as_array() else { return content.clone() };
    parts
        .iter()
        .map(|p| match p["type"].as_str() {
            Some("text") => serde_json::json!({ "type": "input_text", "text": p["text"] }),
            Some("image_url") => serde_json::json!({ "type": "input_image", "image_url": p.pointer("/image_url/url") }),
            _ => p.clone(),
        })
        .collect()
}

fn to_responses_input(messages: &[ChatMessage]) -> (Option<String>, Vec<Value>) {
    let mut instructions = None;
    let mut input = Vec::new();

    for message in messages {
        match message.role.as_str() {
            "system" => {
                if instructions.is_none() {
                    instructions = message.text_content().map(str::to_owned);
                }
            }
            "user" | "assistant" => {
                // Pass-through structured array content (vision parts etc.)
                // for user role; assistants still always send a plain string.
                if let Some(value) = message.content.as_ref() {
                    let is_empty = match value {
                        Value::String(s) => s.is_empty(),
                        Value::Array(a) => a.is_empty(),
                        _ => true,
                    };
                    if !is_empty {
                        input.push(serde_json::json!({
                            "role": message.role,
                            "content": responses_parts(value),
                        }));
                    }
                }
                if message.role == "assistant" {
                    if let Some(tool_calls) = &message.tool_calls {
                        for tool_call in tool_calls {
                            input.push(serde_json::json!({
                                "type": "function_call",
                                "id": format!("fc_{}", tool_call.id),
                                "call_id": tool_call.id,
                                "name": tool_call.function.name,
                                "arguments": tool_call.function.arguments,
                            }));
                        }
                    }
                }
            }
            "tool" => {
                if let Some(call_id) = &message.tool_call_id {
                    input.push(serde_json::json!({
                        "type": "function_call_output",
                        "call_id": call_id,
                        "output": message.text_content().unwrap_or(""),
                    }));
                }
            }
            _ => {}
        }
    }

    (instructions, input)
}

fn parse_sse(
    upstream: impl Stream<Item = reqwest::Result<Bytes>> + Send + 'static + Unpin,
) -> impl Stream<Item = Result<OpenAiEvent>> {
    async_stream::try_stream! {
        let mut upstream = upstream;
        let mut buffer = String::new();
        let mut tool_call_indices: HashMap<usize, ToolCall> = HashMap::new();
        let mut splitter = ThinkSplitter::new();
        let mut pending_finish_reason: Option<String> = None;
        let mut chunk_count: u64 = 0;
        let mut had_any_content = false;

        while let Some(chunk) = upstream.next().await {
            let chunk = chunk.context("reading OpenAI stream")?;
            chunk_count += 1;
            buffer.push_str(&String::from_utf8_lossy(&chunk));

            loop {
                let Some(idx) = buffer.find("\n\n") else { break };
                let event = buffer[..idx].to_owned();
                buffer.drain(..idx + 2);

                for line in event.lines() {
                    let Some(payload) = line.strip_prefix("data:") else { continue };
                    let payload = payload.trim();
                    if payload.is_empty() {
                        continue;
                    }
                    if payload == "[DONE]" {
                        let mut tool_calls: Vec<(usize, ToolCall)> =
                            tool_call_indices.drain().collect();
                        tool_calls.sort_by_key(|(i, _)| *i);
                        let finish_reason = pending_finish_reason.take().unwrap_or_else(|| {
                            if tool_calls.is_empty() {
                                "stop".to_owned()
                            } else {
                                "tool_calls".to_owned()
                            }
                        });
                        tracing::info!(saw_done = true, chunks_received = chunk_count, "openai_stream_end");
                        yield OpenAiEvent::Finished {
                            finish_reason,
                            tool_calls: tool_calls.into_iter().map(|(_, c)| c).collect(),
                        };
                        return;
                    }

                    let json: Value = match serde_json::from_str(payload) {
                        Ok(v) => v,
                        Err(e) => {
                            tracing::warn!(payload = %payload, error = %e, "openai_stream_parse_error");
                            continue;
                        }
                    };

                    // Detect provider-level error objects in the stream
                    if let Some(err_obj) = json.get("error").filter(|e| !e.is_null()) {
                        tracing::warn!(error = %err_obj, "openai_stream_error_chunk");
                        Err(error_in_stream("openai", err_obj))?;
                    }

                    if let Some(usage) = json.get("usage") {
                        let prompt_tokens = usage.get("prompt_tokens").and_then(Value::as_u64).unwrap_or(0);
                        let completion_tokens = usage.get("completion_tokens").and_then(Value::as_u64).unwrap_or(0);
                        let total_tokens = usage.get("total_tokens").and_then(Value::as_u64).unwrap_or(prompt_tokens + completion_tokens);
                        let cached_tokens = usage.pointer("/prompt_tokens_details/cached_tokens").and_then(Value::as_u64).unwrap_or(0);
                        let written_tokens = usage.pointer("/prompt_tokens_details/cache_write_tokens").and_then(Value::as_u64).unwrap_or(0);
                        if total_tokens > 0 {
                            yield OpenAiEvent::Usage { prompt_tokens, completion_tokens, total_tokens, cached_tokens, written_tokens, cost_micros: said_cost(usage) };
                        }
                    }

                    let Some(choice) = json
                        .get("choices")
                        .and_then(|c| c.get(0))
                    else {
                        continue;
                    };

                    let delta = choice.get("delta");

                    // DeepSeek-R1 / o1 / Groq reasoning models emit a separate
                    // `reasoning_content` field (sometimes `reasoning`).
                    if let Some(text) = delta
                        .and_then(|d| d.get("reasoning_content").or_else(|| d.get("reasoning")))
                        .and_then(|c| c.as_str())
                    {
                        if !text.is_empty() {
                            yield OpenAiEvent::ReasoningDelta(text.to_owned());
                        }
                    }

                    if let Some(text) = delta
                        .and_then(|d| d.get("content"))
                        .and_then(|c| c.as_str())
                    {
                        if !text.is_empty() {
                            // MiniMax / Qwen-thinking emit thinking inline as
                            // <think>...</think> inside content. Split it out.
                            for (is_reasoning, segment) in splitter.feed(text) {
                                if segment.is_empty() {
                                    continue;
                                }
                                if is_reasoning {
                                    yield OpenAiEvent::ReasoningDelta(segment);
                                } else {
                                    yield OpenAiEvent::TextDelta(segment);
                                }
                            }
                        }
                    }

                    if let Some(tcs) = delta
                        .and_then(|d| d.get("tool_calls"))
                        .and_then(|t| t.as_array())
                    {
                        for tc in tcs {
                            let index = tc
                                .get("index")
                                .and_then(|v| v.as_u64())
                                .unwrap_or(0) as usize;
                            let id_opt = tc.get("id").and_then(|v| v.as_str()).map(str::to_owned);
                            let name_opt = tc
                                .get("function")
                                .and_then(|f| f.get("name"))
                                .and_then(|v| v.as_str())
                                .map(str::to_owned);
                            let arg_delta = tc
                                .get("function")
                                .and_then(|f| f.get("arguments"))
                                .and_then(|v| v.as_str())
                                .unwrap_or("");

                            let entry = tool_call_indices.entry(index).or_insert_with(|| ToolCall {
                                id: String::new(),
                                kind: "function".to_owned(),
                                function: ToolCallFunction {
                                    name: String::new(),
                                    arguments: String::new(),
                                },
                            });

                            if let Some(id) = id_opt.clone() {
                                if entry.id.is_empty() {
                                    entry.id = id.clone();
                                }
                            }
                            if let Some(name) = name_opt.clone() {
                                if entry.function.name.is_empty() {
                                    entry.function.name = name.clone();
                                }
                            }
                            entry.function.arguments.push_str(arg_delta);

                            if id_opt.is_some() || name_opt.is_some() {
                                yield OpenAiEvent::ToolCallBegin {
                                    index,
                                    id: entry.id.clone(),
                                    name: entry.function.name.clone(),
                                };
                            }
                            if !entry.id.is_empty() && !entry.function.name.is_empty() && !entry.function.arguments.is_empty() {
                                yield OpenAiEvent::ToolCallInputDelta {
                                    id: entry.id.clone(),
                                    arguments: entry.function.arguments.clone(),
                                };
                            }
                        }
                    }

                    if let Some(reason) = choice
                        .get("finish_reason")
                        .and_then(|r| r.as_str())
                    {
                        pending_finish_reason = Some(reason.to_owned());
                    }

                    // Track that we received meaningful content from the stream
                    had_any_content = true;
                }
            }
        }

        // Stream ended without receiving [DONE]. Some providers leave it out
        // after a finish reason; with neither, the reply was cut off.
        if pending_finish_reason.is_some() {
            tracing::warn!(chunks_received = chunk_count, "openai stream ended without [DONE] sentinel");
            let mut tool_calls: Vec<(usize, ToolCall)> =
                tool_call_indices.drain().collect();
            tool_calls.sort_by_key(|(i, _)| *i);
            let finish_reason = pending_finish_reason.take().unwrap_or_else(|| {
                if tool_calls.is_empty() {
                    "stop".to_owned()
                } else {
                    "tool_calls".to_owned()
                }
            });
            tracing::info!(saw_done = false, chunks_received = chunk_count, "openai_stream_end");
            yield OpenAiEvent::Finished {
                finish_reason,
                tool_calls: tool_calls.into_iter().map(|(_, c)| c).collect(),
            };
        } else {
            tracing::warn!(saw_done = false, chunks_received = chunk_count, had_any_content, "openai stream broke off");
            yield broke_off(had_any_content);
        }
    }
}

fn parse_responses_sse(
    upstream: impl Stream<Item = reqwest::Result<Bytes>> + Send + 'static + Unpin,
) -> impl Stream<Item = Result<OpenAiEvent>> {
    async_stream::try_stream! {
        let mut upstream = upstream;
        let mut buffer = String::new();
        let mut tool_call_indices: HashMap<usize, ToolCall> = HashMap::new();

        while let Some(chunk) = upstream.next().await {
            let chunk = chunk.context("reading OpenAI responses stream")?;
            buffer.push_str(&String::from_utf8_lossy(&chunk));

            loop {
                let Some(idx) = buffer.find("\n\n") else { break };
                let event = buffer[..idx].to_owned();
                buffer.drain(..idx + 2);

                for line in event.lines() {
                    let Some(payload) = line.strip_prefix("data:") else { continue };
                    let payload = payload.trim();
                    if payload.is_empty() || payload == "[DONE]" {
                        continue;
                    }

                    let json: Value = match serde_json::from_str(payload) {
                        Ok(value) => value,
                        Err(_) => continue,
                    };
                    let event_type = json.get("type").and_then(Value::as_str).unwrap_or("");

                    match event_type {
                        "response.output_text.delta" => {
                            if let Some(text) = json.get("delta").and_then(Value::as_str) {
                                if !text.is_empty() {
                                    yield OpenAiEvent::TextDelta(text.to_owned());
                                }
                            }
                        }
                        "response.reasoning_summary_text.delta" | "response.reasoning_text.delta" => {
                            if let Some(text) = json.get("delta").and_then(Value::as_str) {
                                if !text.is_empty() {
                                    yield OpenAiEvent::ReasoningDelta(text.to_owned());
                                }
                            }
                        }
                        "response.output_item.added" => {
                            if let Some(item) = json.get("item").filter(|item| item.get("type").and_then(Value::as_str) == Some("function_call")) {
                                let index = json.get("output_index").and_then(Value::as_u64).unwrap_or(0) as usize;
                                let id = item
                                    .get("call_id")
                                    .or_else(|| item.get("id"))
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .to_owned();
                                let name = item.get("name").and_then(Value::as_str).unwrap_or("").to_owned();
                                let arguments = item.get("arguments").and_then(Value::as_str).unwrap_or("").to_owned();
                                tool_call_indices.insert(index, ToolCall {
                                    id: id.clone(),
                                    kind: "function".to_owned(),
                                    function: ToolCallFunction { name: name.clone(), arguments },
                                });
                                yield OpenAiEvent::ToolCallBegin { index, id, name };
                            }
                        }
                        "response.function_call_arguments.delta" => {
                            let index = json.get("output_index").and_then(Value::as_u64).unwrap_or(0) as usize;
                            let delta = json.get("delta").and_then(Value::as_str).unwrap_or("");
                            if let Some(tool_call) = tool_call_indices.get_mut(&index) {
                                tool_call.function.arguments.push_str(delta);
                                if !tool_call.id.is_empty() && !tool_call.function.name.is_empty() && !tool_call.function.arguments.is_empty() {
                                    yield OpenAiEvent::ToolCallInputDelta {
                                        id: tool_call.id.clone(),
                                        arguments: tool_call.function.arguments.clone(),
                                    };
                                }
                            }
                        }
                        "response.function_call_arguments.done" => {
                            let index = json.get("output_index").and_then(Value::as_u64).unwrap_or(0) as usize;
                            if let Some(arguments) = json.get("arguments").and_then(Value::as_str) {
                                if let Some(tool_call) = tool_call_indices.get_mut(&index) {
                                    tool_call.function.arguments = arguments.to_owned();
                                }
                            }
                        }
                        "response.output_item.done" => {
                            if let Some(item) = json.get("item").filter(|item| item.get("type").and_then(Value::as_str) == Some("function_call")) {
                                let index = json.get("output_index").and_then(Value::as_u64).unwrap_or(0) as usize;
                                let id = item
                                    .get("call_id")
                                    .or_else(|| item.get("id"))
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .to_owned();
                                let name = item.get("name").and_then(Value::as_str).unwrap_or("").to_owned();
                                let arguments = item.get("arguments").and_then(Value::as_str).unwrap_or("").to_owned();
                                tool_call_indices.insert(index, ToolCall {
                                    id,
                                    kind: "function".to_owned(),
                                    function: ToolCallFunction { name, arguments },
                                });
                            }
                        }
                        "response.completed" => {
                            if let Some(usage) = json.get("response").and_then(|response| response.get("usage")) {
                                let prompt_tokens = usage.get("input_tokens").and_then(Value::as_u64).unwrap_or(0);
                                let completion_tokens = usage.get("output_tokens").and_then(Value::as_u64).unwrap_or(0);
                                let total_tokens = usage.get("total_tokens").and_then(Value::as_u64).unwrap_or(prompt_tokens + completion_tokens);
                                let cached_tokens = usage.pointer("/input_tokens_details/cached_tokens").and_then(Value::as_u64).unwrap_or(0);
                                if total_tokens > 0 {
                                    yield OpenAiEvent::Usage { prompt_tokens, completion_tokens, total_tokens, cached_tokens, written_tokens: 0, cost_micros: None };
                                }
                            }
                            let mut tool_calls: Vec<(usize, ToolCall)> = tool_call_indices.drain().collect();
                            tool_calls.sort_by_key(|(index, _)| *index);
                            let tool_calls: Vec<ToolCall> = tool_calls.into_iter().map(|(_, tool_call)| tool_call).collect();
                            let finish_reason = if tool_calls.is_empty() { "stop" } else { "tool_calls" }.to_owned();
                            yield OpenAiEvent::Finished { finish_reason, tool_calls };
                            return;
                        }
                        "response.incomplete" if json.pointer("/response/incomplete_details/reason").and_then(Value::as_str) == Some("max_output_tokens") => {
                            let mut tool_calls: Vec<(usize, ToolCall)> = tool_call_indices.drain().collect();
                            tool_calls.sort_by_key(|(index, _)| *index);
                            yield OpenAiEvent::Finished { finish_reason: "length".to_owned(), tool_calls: tool_calls.into_iter().map(|(_, c)| c).collect() };
                            return;
                        }
                        "response.failed" | "response.incomplete" => {
                            let message = json
                                .get("response")
                                .and_then(|response| response.get("error"))
                                .and_then(|error| error.get("message"))
                                .and_then(Value::as_str)
                                .unwrap_or(event_type);
                            Err(anyhow!("openai responses error: {message}"))?;
                        }
                        "error" => {
                            let message = json
                                .get("message")
                                .or_else(|| json.get("error").and_then(|error| error.get("message")))
                                .and_then(Value::as_str)
                                .unwrap_or("unknown OpenAI responses stream error");
                            Err(anyhow!("openai responses stream error: {message}"))?;
                        }
                        _ => {}
                    }
                }
            }
        }
        yield broke_off(true);
    }
}

#[cfg(test)]
mod stream_tests {
    use super::*;

    fn bytes(parts: &[&str]) -> impl Stream<Item = reqwest::Result<Bytes>> + Send + 'static + Unpin {
        futures::stream::iter(parts.iter().map(|p| Ok(Bytes::from(p.to_string()))).collect::<Vec<_>>())
    }

    async fn events(parts: &[&str]) -> Vec<Result<OpenAiEvent>> {
        parse_sse(bytes(parts)).collect().await
    }

    const HALF_CALL: &str = "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"c\",\"function\":{\"name\":\"exec\",\"arguments\":\"{\\\"comm\"}}]}}]}\n\n";

    #[tokio::test]
    async fn a_reply_that_breaks_off_is_never_taken_as_finished() {
        // Half a tool call, then the connection closes.
        assert!(matches!(events(&[HALF_CALL]).await.last(), Some(Ok(OpenAiEvent::StreamInterrupted { retriable: false, .. }))));
        // Nothing at all.
        assert!(matches!(events(&[]).await.last(), Some(Ok(OpenAiEvent::StreamInterrupted { retriable: true, .. }))));
        // A finish reason without [DONE] is an end.
        let done = "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}]}\n\n";
        assert!(matches!(events(&[done]).await.last(), Some(Ok(OpenAiEvent::Finished { .. }))));
    }

    #[tokio::test]
    async fn an_error_inside_the_stream_is_an_error() {
        let ev = events(&["data: {\"error\":{\"code\":502,\"message\":\"upstream died\"}}\n\n"]).await;
        let msg = ev.last().unwrap().as_ref().unwrap_err().to_string();
        assert_eq!(crate::agent::relay::status_of(&msg), 502);
        assert!(crate::agent::keep_going::passing(&msg));
    }

    #[test]
    fn reasoning_goes_back_only_where_it_is_read() {
        let m = ChatMessage { reasoning: Some("plan".into()), role: "assistant".into(), content: Some("a".into()), name: None, tool_call_id: None, tool_calls: None };
        let f = reasoning_field("https://openrouter.ai/api/v1", "deepseek/deepseek-v4.1-flash-1214");
        assert_eq!(messages_for(&[m.clone()], f)[0]["reasoning"], "plan");
        let f = reasoning_field("https://api.deepseek.com/v1", "deepseek-chat");
        assert_eq!(messages_for(&[m.clone()], f)[0]["reasoning_content"], "plan");
        for (url, model) in [("https://openrouter.ai/api/v1", "anthropic/claude-sonnet-5.6"), ("https://api.groq.com/openai/v1", "x"), ("https://api.openai.com/v1", "gpt-4.1")] {
            assert_eq!(reasoning_field(url, model), None);
        }
        assert!(messages_for(&[m], None)[0].get("reasoning").is_none());
    }
}

#[cfg(test)]
mod output_limit_tests {
    use super::*;

    #[test]
    fn a_refusal_is_told_in_the_providers_own_words() {
        assert_eq!(said_in(r#"{"error":{"message":"Only 5 requests\n per minute.","code":"x"}}"#), "Only 5 requests per minute.");
        assert_eq!(said_in(r#"[{"error":{"message":"Quota"}}]"#), "Quota");
        assert_eq!(said_in(r#"{"error":"slow down"}"#), "slow down");
        assert_eq!(said_in("<html>busy</html>"), "");
        assert_eq!(said_in(&format!(r#"{{"message":"{}"}}"#, "é".repeat(999))).chars().count(), 240);
    }

    #[test]
    fn writing_files_gets_room_and_a_refused_limit_is_recognised() {
        let write = vec![serde_json::json!({ "type": "function", "function": { "name": "write_file" } })];
        let read = vec![serde_json::json!({ "type": "function", "function": { "name": "read_file" } })];
        let url = "https://openrouter.ai/api/v1";
        assert_eq!(provider_max_output_tokens(url, "deepseek/x", draws_pages(&write)), Some(32_768));
        assert_eq!(provider_max_output_tokens(url, "deepseek/x", draws_pages(&read)), Some(8_192));
        assert!(refuses_max_tokens("openai error 400 Bad Request: max_tokens is too large: 32768"));
        assert!(!refuses_max_tokens("openai error 401 Unauthorized: bad key"));
        assert!(refuses_max_tokens("openai error 402 Payment Required: This request requires more credits, or fewer max_tokens. You requested up to 64000 tokens, but can only afford 21000."));
        assert!(!refuses_max_tokens("openai error 402 Payment Required: Insufficient credits"));
        assert_eq!((claude_max_tokens("claude-opus-5-6", true), claude_max_tokens("claude-opus-4-1", true), claude_max_tokens("claude-3-5-sonnet", true)), (64_000, 32_000, 8_192));
        // OpenRouter's words for a thinking setting it can't take: the output
        // limit is fine, and must not be lowered (or remembered) for it.
        let both = "openai error 400 Bad Request: Only one of \"reasoning.effort\" and \"reasoning.max_tokens\" can be specified";
        assert!(refuses_reasoning(both) && !refuses_max_tokens(both));
        assert!(!refuses_reasoning("openai error 400 Bad Request: the reasoning_content in the thinking mode must be passed back"));
        let mut body = serde_json::json!({ "model": "m", "reasoning": { "effort": "low" } });
        assert!(drop_reasoning(&mut body) && !drop_reasoning(&mut body));
        assert_eq!(next_lower_max_tokens(32_768), Some(16_384));
        assert_eq!(next_lower_max_tokens(16_384), Some(8_192));
        assert_eq!(next_lower_max_tokens(8_192), None);
    }
}

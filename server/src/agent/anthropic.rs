//! Anthropic Messages streaming client.
//!
//! Anthropic's `/v1/messages` API differs from OpenAI in several ways:
//!   - Request: `{model, max_tokens, system, messages, tools, stream}`
//!     where `messages` must not contain the system prompt.
//!   - Tool schema: `{name, description, input_schema}` not `{type,function{...}}`.
//!   - SSE events: `message_start`, `content_block_start`, `content_block_delta`,
//!     `content_block_stop`, `message_delta`, `message_stop`.
//!   - Tool arguments arrive as a JSON delta string in `input_json_delta`.
//!
//! We map Anthropic SSE events into the same `OpenAiEvent` enum the runner
//! already understands, so the runner loop needs zero changes.

use std::{collections::HashMap, time::Duration};

use anyhow::{Context, Result, anyhow};
use bytes::Bytes;
use futures::{Stream, StreamExt};
use reqwest::{Client, Response};
use serde_json::{Value, json};

use super::openai::{ChatMessage, OpenAiEvent, ToolCall, ToolCallFunction};

#[derive(Debug, Clone)]
struct AnthropicRetryInfo {
    attempt: usize,
    max_attempts: usize,
    delay_ms: u64,
    message: String,
}

fn to_anthropic_messages(messages: &[ChatMessage]) -> Value {
    let mut out: Vec<Value> = Vec::new();
    for msg in messages {
        match msg.role.as_str() {
            "system" => continue,
            "tool" => {
                let block = json!({
                    "type": "tool_result",
                    "tool_use_id": msg.tool_call_id,
                    "content": msg.text_content().unwrap_or(""),
                });
                // Merge consecutive tool_result blocks into a single user turn
                // (Anthropic rejects consecutive user messages for parallel tool calls).
                let merged = if let Some(last) = out.last_mut() {
                    if last.get("role").and_then(Value::as_str) == Some("user") {
                        if let Some(arr) = last.get_mut("content").and_then(Value::as_array_mut) {
                            if arr.first().and_then(|b| b.get("type")).and_then(Value::as_str) == Some("tool_result") {
                                arr.push(block.clone());
                                true
                            } else {
                                false
                            }
                        } else {
                            false
                        }
                    } else {
                        false
                    }
                } else {
                    false
                };
                if !merged {
                    out.push(json!({
                        "role": "user",
                        "content": [block]
                    }));
                }
            }
            "assistant" => {
                let mut content: Vec<Value> = Vec::new();
                if let Some(text) = msg.text_content().filter(|text| !text.is_empty()) {
                    content.push(json!({ "type": "text", "text": text }));
                }
                if let Some(tool_calls) = &msg.tool_calls {
                    for tool_call in tool_calls {
                        let input: Value = serde_json::from_str(&tool_call.function.arguments)
                            .unwrap_or(json!({}));
                        content.push(json!({
                            "type": "tool_use",
                            "id": tool_call.id,
                            "name": tool_call.function.name,
                            "input": input,
                        }));
                    }
                }
                if !content.is_empty() {
                    out.push(json!({ "role": "assistant", "content": content }));
                }
            }
            _ => {
                // User role: support both plain string content AND OpenAI-style
                // structured parts arrays (translate `image_url` parts into
                // Anthropic's native `{type:"image", source:{type:"url",url}}`).
                match msg.content.as_ref() {
                    Some(Value::Array(parts)) => {
                        let translated: Vec<Value> = parts
                            .iter()
                            .map(|p| {
                                let kind = p.get("type").and_then(|t| t.as_str()).unwrap_or("");
                                if kind == "image_url" {
                                    let url = p
                                        .pointer("/image_url/url")
                                        .and_then(|u| u.as_str())
                                        .unwrap_or("");
                                    // A picture that comes along in the message.
                                    let inline = url.strip_prefix("data:").and_then(|d| d.split_once(";base64,"));
                                    let source = match inline {
                                        Some((kind, data)) => json!({ "type": "base64", "media_type": kind, "data": data }),
                                        None => json!({ "type": "url", "url": url }),
                                    };
                                    json!({ "type": "image", "source": source })
                                } else {
                                    // Pass through {type:"text",text} and any
                                    // other already-Anthropic-shaped parts.
                                    p.clone()
                                }
                            })
                            .collect();
                        out.push(json!({ "role": "user", "content": translated }));
                    }
                    Some(Value::String(s)) => {
                        out.push(json!({ "role": "user", "content": s }));
                    }
                    _ => {
                        out.push(json!({ "role": "user", "content": "" }));
                    }
                }
            }
        }
    }
    json!(out)
}

fn to_anthropic_tools(tools: &[Value]) -> Value {
    let converted: Vec<Value> = tools
        .iter()
        .filter_map(|tool| {
            let function = tool.get("function")?;
            Some(json!({
                "name": function.get("name")?,
                "description": function.get("description").and_then(Value::as_str).unwrap_or(""),
                "input_schema": function.get("parameters").cloned().unwrap_or(json!({ "type": "object", "properties": {} })),
            }))
        })
        .collect();
    json!(converted)
}

/// Map UI-level reasoning hint to Anthropic `thinking.budget_tokens`.
/// Returns `None` to omit the field on non-thinking models.
fn anthropic_thinking_budget(level: Option<&str>) -> Option<u32> {
    match level.map(str::to_ascii_lowercase).as_deref() {
        Some("low") => Some(1024),
        Some("medium") | Some("auto") => Some(4096),
        Some("high") => Some(16384),
        _ => None,
    }
}

/// Claude 4.6 and later, by the version in the name: `claude-sonnet-5-6`,
/// `claude-opus-4.8`, `claude-sonnet-5`.
fn takes_effort(model: &str) -> bool {
    let name = model.to_ascii_lowercase();
    let Some((_, rest)) = name.split_once("claude-") else { return false };
    let mut parts = rest.split(['-', '.', '@']).skip_while(|p| p.parse::<u32>().is_err()).map_while(|p| p.parse::<u32>().ok());
    // `claude-3-5-sonnet` and a date after the version are older names.
    let major = parts.next().unwrap_or(0);
    let minor = parts.next().filter(|m| *m < 100).unwrap_or(0);
    major < 100 && (major, minor) >= (4, 6)
}

/// The same against an Anthropic-compatible endpoint: `base` is its base
/// URL (…/v1), `auth_header` the header its key goes in (x-api-key when
/// None; Authorization sends a Bearer token).
#[allow(clippy::too_many_arguments)]
pub async fn stream_chat_at(
    client: &Client,
    base: Option<&str>,
    auth_header: Option<&str>,
    api_key: &str,
    model: &str,
    messages: &[ChatMessage],
    tools: &[Value],
    reasoning_level: Option<&str>,
) -> Result<impl Stream<Item = Result<OpenAiEvent>> + use<>> {
    let system_text = messages
        .iter()
        .find(|message| message.role == "system")
        .and_then(|message| message.text_content())
        .unwrap_or("");

    tracing::info!(
        model = %model,
        messages_count = messages.len(),
        tools_count = tools.len(),
        "anthropic_stream_start"
    );

    // From Claude 4.6 on a model decides itself how long it thinks, within an
    // effort; it refuses a budget.
    let effort = reasoning_level.filter(|_| takes_effort(model)).map(|l| match l.to_ascii_lowercase().as_str() {
        "low" => "low",
        "high" => "high",
        _ => "medium",
    });
    let thinking_budget = if takes_effort(model) { None } else { anthropic_thinking_budget(reasoning_level) };
    let mut max_tokens = super::openai::claude_max_tokens(model, super::openai::draws_pages(tools));
    if let Some(budget) = thinking_budget {
        // Anthropic requires max_tokens > thinking.budget_tokens.
        let min_for_thinking = u64::from(budget) + 4_096;
        if max_tokens < min_for_thinking {
            max_tokens = min_for_thinking;
        }
    }
    let mut body = json!({
        "model": model,
        "max_tokens": max_tokens,
        "stream": true,
        "system": system_text,
        "messages": to_anthropic_messages(messages),
        "cache_control": {"type": "ephemeral"},
    });
    if !tools.is_empty() {
        body["tools"] = to_anthropic_tools(tools);
        body["tool_choice"] = json!({ "type": "auto" });
    }
    if let Some(effort) = effort.filter(|_| reasoning_level != Some("none")) {
        // Without this the newer models think in silence.
        body["thinking"] = json!({ "type": "adaptive", "display": "summarized" });
        body["output_config"] = json!({ "effort": effort });
    }
    if let Some(budget) = thinking_budget {
        body["thinking"] = json!({ "type": "enabled", "budget_tokens": budget });
    }

    let url = match base {
        Some(b) => format!("{}/messages", b.trim_end_matches('/')),
        None => "https://api.anthropic.com/v1/messages".to_owned(),
    };
    let (response, retries) = send_anthropic_stream_request(client, &url, api_key, auth_header, &body).await?;

    let request_id = response
        .headers()
        .get("request-id")
        .or_else(|| response.headers().get("x-request-id"))
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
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

    Ok(futures::stream::iter(prefix).chain(parse_anthropic_sse(byte_stream)))
}

async fn send_anthropic_stream_request(
    client: &Client,
    url: &str,
    api_key: &str,
    auth_header: Option<&str>,
    body: &Value,
) -> Result<(Response, Vec<AnthropicRetryInfo>)> {
    const MAX_ATTEMPTS: usize = 4;
    let mut retries = Vec::new();

    for attempt in 1..=MAX_ATTEMPTS {
        let req = match auth_header.map(str::trim).filter(|h| !h.is_empty()) {
            Some(h) if h.eq_ignore_ascii_case("authorization") => client.post(url).bearer_auth(api_key),
            Some(h) => client.post(url).header(h, api_key),
            None => client.post(url).header("x-api-key", api_key),
        };
        let response = req
            .header("anthropic-version", "2023-06-01")
            .header("content-type", "application/json")
            .json(body)
            .send()
            .await
            .context("sending Anthropic request")?;

        let status = response.status();
        if status.is_success() {
            return Ok((response, retries));
        }

        let retry_after = retry_after_delay(&response);
        let text = response.text().await.unwrap_or_default();
        if status.as_u16() == 429 && attempt < MAX_ATTEMPTS {
            let delay = retry_after.unwrap_or_else(|| Duration::from_millis(750 * attempt as u64));
            tracing::warn!(
                attempt,
                max_attempts = MAX_ATTEMPTS,
                retry_after_ms = delay.as_millis() as u64,
                "anthropic rate limited; retrying"
            );
            retries.push(AnthropicRetryInfo {
                attempt,
                max_attempts: MAX_ATTEMPTS,
                delay_ms: delay.as_millis() as u64,
                message: "anthropic was rate limited; retried request".to_owned(),
            });
            let delay = delay.min(super::openai::LONGEST_RATE_WAIT);
            crate::agent::states::rate_wait(delay, "anthropic", &super::openai::said_in(&text)).await;
            tokio::time::sleep(delay).await;
            crate::agent::states::rate_resumed(delay).await;
            continue;
        }

        return Err(anyhow!("anthropic error {status}{}: {text}", crate::agent::keep_going::retry_after_note(retry_after)));
    }

    Err(anyhow!("anthropic error: exhausted retry attempts"))
}

fn retry_after_delay(response: &Response) -> Option<Duration> {
    let value = response
        .headers()
        .get(reqwest::header::RETRY_AFTER)?
        .to_str()
        .ok()?;
    let seconds = value.parse::<f64>().ok()?;
    Some(Duration::from_secs_f64(seconds.clamp(0.0, 86_400.0)))
}

fn is_connection_reset(err: &reqwest::Error) -> bool {
    let msg = err.to_string().to_ascii_lowercase();
    // Windows: os error 10054 = WSAECONNRESET
    // Linux: os error 104 = ECONNRESET
    msg.contains("10054")
        || msg.contains("os error 104")
        || msg.contains("connection reset")
        || msg.contains("forcibly closed")
        || msg.contains("connection closed before message completed")
        || msg.contains("broken pipe")
}

fn parse_anthropic_sse(
    upstream: impl Stream<Item = reqwest::Result<Bytes>> + Send + 'static + Unpin,
) -> impl Stream<Item = Result<OpenAiEvent>> {
    async_stream::stream! {
        let mut upstream = upstream;
        let mut buffer = String::new();
        let mut tool_blocks: HashMap<usize, (String, String, String)> = HashMap::new();
        let mut current_block_index: usize = 0;
        let mut emitted_content = false;
        let mut pending_stop_reason: Option<String> = None;

        while let Some(chunk_result) = upstream.next().await {
            let chunk = match chunk_result {
                Ok(b) => b,
                Err(err) => {
                    if is_connection_reset(&err) {
                        tracing::warn!(
                            error = %err,
                            emitted_content,
                            "Anthropic stream: connection reset by remote host"
                        );
                        yield Ok(OpenAiEvent::StreamInterrupted {
                            retriable: !emitted_content,
                            message: format!(
                                "Connection was reset by Anthropic's servers mid-stream. {}",
                                if emitted_content {
                                    "Response was partially delivered."
                                } else {
                                    "No content was lost — retrying automatically."
                                }
                            ),
                        });
                    } else {
                        yield Err(anyhow::Error::from(err).context("reading Anthropic stream"));
                    }
                    return;
                }
            };
            buffer.push_str(&String::from_utf8_lossy(&chunk));

            loop {
                let Some(idx) = buffer.find("\n\n") else { break };
                let event_block = buffer[..idx].to_owned();
                buffer.drain(..idx + 2);

                let mut event_type = String::new();
                let mut data_line = String::new();

                for line in event_block.lines() {
                    if let Some(kind) = line.strip_prefix("event:") {
                        event_type = kind.trim().to_owned();
                    } else if let Some(data) = line.strip_prefix("data:") {
                        data_line = data.trim().to_owned();
                    }
                }

                if data_line.is_empty() {
                    continue;
                }

                let data: Value = match serde_json::from_str(&data_line) {
                    Ok(value) => value,
                    Err(_) => continue,
                };

                match event_type.as_str() {
                    "message_start" => {
                        if let Some(usage) = data.get("message").and_then(|message| message.get("usage")) {
                            let cache_creation = usage.get("cache_creation_input_tokens").and_then(Value::as_u64).unwrap_or(0);
                            let cache_read = usage.get("cache_read_input_tokens").and_then(Value::as_u64).unwrap_or(0);
                            let input_tokens = usage.get("input_tokens").and_then(Value::as_u64).unwrap_or(0);
                            if cache_creation > 0 || cache_read > 0 {
                                tracing::info!(
                                    cache_read = cache_read,
                                    cache_write = cache_creation,
                                    input_tokens = input_tokens,
                                    "anthropic_cache_usage"
                                );
                            }
                            if let Some((inp, out)) = usage_tokens(Some(usage)) {
                                yield Ok(OpenAiEvent::Usage {
                                    prompt_tokens: inp,
                                    completion_tokens: out,
                                    total_tokens: inp + out,
                                    cached_tokens: usage.get("cache_read_input_tokens").and_then(Value::as_u64).unwrap_or(0),
                                    written_tokens: usage.get("cache_creation_input_tokens").and_then(Value::as_u64).unwrap_or(0),
                                    cost_micros: None,
                                });
                            }
                        }
                    }
                    "content_block_start" => {
                        let index = data.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
                        current_block_index = index;
                        let block = &data["content_block"];
                        let kind = block.get("type").and_then(Value::as_str).unwrap_or("");

                        if kind == "tool_use" {
                            let id = block.get("id").and_then(Value::as_str).unwrap_or("").to_owned();
                            let name = block.get("name").and_then(Value::as_str).unwrap_or("").to_owned();
                            tool_blocks.insert(index, (id.clone(), name.clone(), String::new()));
                            emitted_content = true;
                            yield Ok(OpenAiEvent::ToolCallBegin { index, id, name });
                        }
                    }
                    "content_block_delta" => {
                        let index = data
                            .get("index")
                            .and_then(Value::as_u64)
                            .unwrap_or(current_block_index as u64) as usize;
                        let delta = &data["delta"];
                        let delta_type = delta.get("type").and_then(Value::as_str).unwrap_or("");

                        if delta_type == "text_delta" {
                            if let Some(text) = delta.get("text").and_then(Value::as_str).filter(|text| !text.is_empty()) {
                                emitted_content = true;
                                yield Ok(OpenAiEvent::TextDelta(text.to_owned()));
                            }
                        } else if delta_type == "thinking_delta" {
                            if let Some(text) = delta.get("thinking").and_then(Value::as_str).filter(|text| !text.is_empty()) {
                                emitted_content = true;
                                yield Ok(OpenAiEvent::ReasoningDelta(text.to_owned()));
                            }
                        } else if delta_type == "input_json_delta" {
                            if let Some(partial) = delta.get("partial_json").and_then(Value::as_str) {
                                if let Some(entry) = tool_blocks.get_mut(&index) {
                                    entry.2.push_str(partial);
                                    if !entry.0.is_empty() && !entry.1.is_empty() && !entry.2.is_empty() {
                                        yield Ok(OpenAiEvent::ToolCallInputDelta {
                                            id: entry.0.clone(),
                                            arguments: entry.2.clone(),
                                        });
                                    }
                                }
                            }
                        }
                    }
                    "message_delta" => {
                        if let Some(reason) = data.pointer("/delta/stop_reason").and_then(Value::as_str) {
                            pending_stop_reason = Some(match reason {
                                "max_tokens" => "length".to_owned(),
                                "tool_use" => "tool_calls".to_owned(),
                                other => other.to_owned(),
                            });
                        }
                        if let Some(usage) = data.get("usage") {
                            let cache_creation = usage.get("cache_creation_input_tokens").and_then(Value::as_u64).unwrap_or(0);
                            let cache_read = usage.get("cache_read_input_tokens").and_then(Value::as_u64).unwrap_or(0);
                            let input_tokens = usage.get("input_tokens").and_then(Value::as_u64).unwrap_or(0);
                            if cache_creation > 0 || cache_read > 0 {
                                tracing::info!(
                                    cache_read = cache_read,
                                    cache_write = cache_creation,
                                    input_tokens = input_tokens,
                                    "anthropic_cache_usage"
                                );
                            }
                            if let Some((inp, out)) = usage_tokens(Some(usage)) {
                                yield Ok(OpenAiEvent::Usage {
                                    prompt_tokens: inp,
                                    completion_tokens: out,
                                    total_tokens: inp + out,
                                    cached_tokens: usage.get("cache_read_input_tokens").and_then(Value::as_u64).unwrap_or(0),
                                    written_tokens: usage.get("cache_creation_input_tokens").and_then(Value::as_u64).unwrap_or(0),
                                    cost_micros: None,
                                });
                            }
                        }
                    }
                    "message_stop" => {
                        let mut tool_calls: Vec<ToolCall> = Vec::new();
                        let mut indices: Vec<usize> = tool_blocks.keys().copied().collect();
                        indices.sort();
                        for index in indices {
                            if let Some((id, name, arguments)) = tool_blocks.remove(&index) {
                                tool_calls.push(ToolCall {
                                    id,
                                    kind: "function".to_owned(),
                                    function: ToolCallFunction {
                                        name,
                                        arguments: if arguments.is_empty() { "{}".to_owned() } else { arguments },
                                    },
                                });
                            }
                        }
                        let finish_reason = pending_stop_reason.take().unwrap_or_else(|| {
                            if tool_calls.is_empty() { "stop".to_owned() } else { "tool_calls".to_owned() }
                        });
                        yield Ok(OpenAiEvent::Finished {
                            finish_reason,
                            tool_calls,
                        });
                        return;
                    }
                    // Overload and the like, after the 200.
                    "error" => {
                        let kind = data.pointer("/error/type").and_then(Value::as_str).unwrap_or("");
                        let said = data.pointer("/error/message").and_then(Value::as_str).unwrap_or("the stream failed");
                        yield Err(match kind {
                            "overloaded_error" => anyhow!("anthropic error 529: {said}"),
                            "rate_limit_error" => anyhow!("anthropic error 429: {said}"),
                            "api_error" => anyhow!("anthropic error 500: {said}"),
                            "invalid_request_error" => anyhow!("anthropic error 400: {said}"),
                            "authentication_error" => anyhow!("anthropic error 401: {said}"),
                            _ => anyhow!("anthropic stream error: {said}"),
                        });
                        return;
                    }
                    _ => {}
                }
            }
        }
        // It ended without a message_stop: the reply is not whole.
        yield Ok(OpenAiEvent::StreamInterrupted { retriable: !emitted_content, message: "the reply broke off before it was finished".to_owned() });
    }
}

fn usage_tokens(usage: Option<&Value>) -> Option<(u64, u64)> {
    let usage = usage?;
    let input_tokens = usage
        .get("input_tokens")
        .or_else(|| usage.get("cache_creation_input_tokens"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let output_tokens = usage
        .get("output_tokens")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    if input_tokens == 0 && output_tokens == 0 {
        None
    } else {
        Some((input_tokens, output_tokens))
    }
}

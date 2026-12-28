//! Keeps a long task inside the model's context limit.
//!
//! The person always sees the whole conversation; what is cut here is only
//! what the model is sent. When a conversation nears the limit it is cut
//! once, well below it, and then grows again. Cutting a little on every step
//! would change the start of every request, and the provider's prompt cache
//! (which is what makes long tasks cheap and fast) would never be used.
//!
//! Old tool output goes first, since the files are still there to read
//! again. Only when that isn't enough do whole messages go, replaced by what
//! the person asked and which files were changed. No model call is needed.

use std::collections::BTreeSet;

use serde_json::Value;

use super::openai::ChatMessage;

/// Of a very large window, this much is used: a model finds things less well
/// in a longer one, and every step sends it again.
const MOST_CONTEXT: usize = 400_000;

/// Known context limits per provider/model (in tokens).
pub fn model_context_limit(provider: &str, model: &str) -> usize {
    if let Some(f) = (provider == "openrouter").then(|| super::model_facts::get(model)).flatten() {
        return f.context.min(MOST_CONTEXT);
    }
    let m = model.to_ascii_lowercase();
    let has = |k: &str| m.contains(k);
    match provider {
        _ if has("gpt-4.1") => 1_000_000,
        _ if has("gpt-4-turbo") || has("gpt-4o") => 128_000,
        _ if has("gpt-3.5") => 16_385,
        _ if has("gpt-4") && !has("gpt-4.") => 8_192,
        _ if has("gpt-5") => 272_000,
        _ if has("claude") => 200_000,
        "anthropic" => 200_000,
        _ if has("gemini") => 1_000_000,
        "openai" => 200_000,
        // Everything else: what nearly every current coding model has. A
        // smaller one says so in its error, and the task is cut to fit then.
        _ => 128_000,
    }
}

/// About 4 characters per token.
fn estimate_tokens(text: &str) -> usize {
    text.len().div_ceil(4) + 4
}

fn estimate_message_tokens(msg: &ChatMessage) -> usize {
    let content = match &msg.content {
        Some(Value::String(s)) => estimate_tokens(s),
        // Pictures are priced by size, not by the length of their data.
        Some(Value::Array(parts)) => parts
            .iter()
            .map(|p| match p.get("text").and_then(Value::as_str) {
                Some(t) => estimate_tokens(t),
                None => 1_500,
            })
            .sum(),
        Some(v) => estimate_tokens(&v.to_string()),
        None => 0,
    };
    let calls: usize = msg.tool_calls.iter().flatten().map(|tc| estimate_tokens(&tc.function.name) + estimate_tokens(&tc.function.arguments)).sum();
    content + calls + msg.reasoning.as_deref().map_or(0, estimate_tokens) + 4
}

/// Tokens in a request, before correction.
pub fn estimate(messages: &[ChatMessage], tools: &[Value]) -> usize {
    messages.iter().map(estimate_message_tokens).sum::<usize>() + tools.iter().map(|t| estimate_tokens(&t.to_string())).sum::<usize>()
}

/// Is this provider error "the request is too long"?
pub fn too_long(error: &str) -> bool {
    let e = error.to_ascii_lowercase();
    ["context_length", "context length", "context window", "maximum context", "prompt is too long", "too many tokens", "input is too long", "input token count", "exceeds the maximum number of tokens"]
        .iter()
        .any(|k| e.contains(k))
}

const OLD_OUTPUT: &str = "[old output removed to save space; run the tool again if you need it]";
/// Tool outputs shorter than this stay: they cost little and say a lot.
const SHORT: usize = 600;

/// Cuts `messages` when the request would near `limit` tokens. `scale` is
/// how the provider's own count compared with ours last time. Returns
/// whether anything was cut.
#[cfg(test)]
pub fn fit(messages: &mut Vec<ChatMessage>, tools: &[Value], limit: usize, scale: f64) -> bool {
    match trim(messages, tools, limit, scale) {
        Cut::No => false,
        Cut::Enough => true,
        Cut::NeedsMore => {
            drop_old(messages, tools, limit, scale, None);
            true
        }
    }
}

/// How starting notes from the server, not the person, begin.
pub const NOTE: &str = "<note>";

/// What the agent is asked before its oldest messages are dropped.
pub const HAND_OVER: &str = "Your context is nearly full, so the oldest part of this task will be removed. Reply with a handover note for whoever carries on, in text only, without calling a tool. Say: what the person wants, with every requirement and limit they gave; what is done and how it was checked; decisions made and why; what you learned about the code that cost effort to find (files, names, commands that work, ways that failed); and what is left, in order. Be concrete and short.";

#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Cut {
    /// It fits as it is.
    No,
    /// Shortening old output was enough.
    Enough,
    /// Whole messages have to go ([`drop_old`]).
    NeedsMore,
}

/// Shortens the output of older steps when the request nears `limit`.
/// `scale` is how the provider's own count compared with ours last time.
pub fn trim(messages: &mut [ChatMessage], tools: &[Value], limit: usize, scale: f64) -> Cut {
    let size = |m: &[ChatMessage]| (estimate(m, tools) as f64 * scale) as usize;
    // Room for the reply, and for one more step's output.
    let high = limit - (limit / 4).min(48_000);
    if size(messages) <= high {
        return Cut::No;
    }
    let before = size(messages);
    let target = limit / 2;

    // 1. Outputs of older steps. The newest fifth of the limit stays whole.
    let keep_from = tail_start(messages, (limit as f64 / 5.0 / scale) as usize);
    for m in &mut messages[..keep_from] {
        m.reasoning = None;
        if m.role == "tool" {
            if let Some(Value::String(s)) = &m.content {
                if s.len() > SHORT {
                    let head: String = s.chars().take(200).collect();
                    m.content = Some(Value::String(format!("{head}\n{OLD_OUTPUT}")));
                }
            }
        }
        for tc in m.tool_calls.iter_mut().flatten() {
            if tc.function.arguments.len() > 1_500 {
                if let Ok(args) = serde_json::from_str::<Value>(&tc.function.arguments) {
                    tc.function.arguments = super::runner::slim_args(&args).to_string();
                }
            }
        }
    }

    tracing::info!(before, after = size(messages), limit, "context_trimmed");
    if size(messages) > target { Cut::NeedsMore } else { Cut::Enough }
}

/// Replaces the oldest messages by a summary, and by the agent's own handover
/// `note` when it wrote one.
pub fn drop_old(messages: &mut Vec<ChatMessage>, tools: &[Value], limit: usize, scale: f64, note: Option<&str>) {
    let target = limit / 2;
    {
        let system = usize::from(messages.first().is_some_and(|m| m.role == "system"));
        let mut from = tail_start(messages, (target as f64 * 0.6 / scale) as usize).max(system);
        // A tool's output can't be sent without the call it answers.
        while from < messages.len() && messages[from].role == "tool" {
            from += 1;
        }
        if from > system {
            let note = summary(&messages[system..from], limit / 10, note);
            let tail = messages.split_off(from);
            messages.truncate(system);
            messages.push(ChatMessage { reasoning: None, role: "user".into(), content: Some(Value::String(note)), name: None, tool_call_id: None, tool_calls: None });
            messages.extend(tail);
        }
    }
    tracing::info!(after = (estimate(messages, tools) as f64 * scale) as usize, limit, "context_cut");
}

/// Where the newest `tokens` worth of messages start. The last message is
/// always in it.
fn tail_start(messages: &[ChatMessage], tokens: usize) -> usize {
    let (mut used, mut from) = (0, messages.len());
    for (i, m) in messages.iter().enumerate().rev() {
        used += estimate_message_tokens(m);
        if used > tokens && from < messages.len() {
            break;
        }
        from = i;
    }
    from
}

const SUMMARY: &str = "<earlierWork>";

/// What stands in for the messages that go: the person's own words (newest
/// kept first when there are too many), the files changed and the commands
/// run, and the last thing the agent said.
fn summary(gone: &[ChatMessage], most_tokens: usize, note: Option<&str>) -> String {
    let room = most_tokens * 4;
    let text_of = |m: &ChatMessage| match &m.content {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(parts)) => parts.iter().filter_map(|p| p.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    };
    let mut asked: Vec<String> = Vec::new();
    let mut used = 0;
    for m in gone.iter().rev().filter(|m| m.role == "user") {
        let t = text_of(m);
        let t = super::render::middle_cut(t.trim(), room / 2);
        if t.is_empty() || t.starts_with(NOTE) || (used + t.len() > room && !asked.is_empty()) {
            continue;
        }
        used += t.len();
        asked.push(t);
    }
    asked.reverse();
    let (mut files, mut commands, mut said, mut plan) = (BTreeSet::new(), Vec::new(), String::new(), Value::Null);
    for m in gone.iter().filter(|m| m.role == "assistant") {
        let t = text_of(m);
        if !t.trim().is_empty() {
            said = t.trim().chars().take(1_500).collect();
        }
        for tc in m.tool_calls.iter().flatten() {
            let args: Value = serde_json::from_str(&tc.function.arguments).unwrap_or(Value::Null);
            let s = |k: &str| args.get(k).and_then(Value::as_str).unwrap_or("");
            match tc.function.name.as_str() {
                "write_file" | "edit_file" => {
                    files.insert(s("path").to_owned());
                }
                "update_plan" => plan = args,
                "apply_patch" => files.extend(super::edit::paths(s("diff"))),
                "exec" => commands.push(s("command").chars().take(160).collect::<String>()),
                _ => {}
            }
        }
    }
    let mut out = format!("{SUMMARY}\nThis task has run long, so its earlier steps were removed. What you need from them:\n\nThe person's messages:\n{}\n", asked.join("\n---\n"));
    if let Some(n) = note {
        out.push_str(&format!("\nThe handover note you wrote:\n{}\n", super::render::middle_cut(n, room)));
    }
    if let Some(steps) = plan.get("steps").and_then(Value::as_array) {
        let line = |s: &Value| format!("- [{}] {}", s["status"].as_str().unwrap_or("pending"), s["text"].as_str().unwrap_or(""));
        out.push_str(&format!("\nYour plan:\n{}\n", steps.iter().take(60).map(line).collect::<Vec<_>>().join("\n")));
    }
    if !files.is_empty() {
        out.push_str(&format!("\nFiles you changed: {}\n", files.into_iter().take(80).collect::<Vec<_>>().join(", ")));
    }
    if !commands.is_empty() {
        let last = commands.len().saturating_sub(8);
        out.push_str(&format!("\nLast commands you ran:\n{}\n", commands[last..].join("\n")));
    }
    if !said.is_empty() {
        out.push_str(&format!("\nThe last thing you said: {said}\n"));
    }
    out.push_str("\nCarry on from the current state of the files; read them again where you need to.\n</earlierWork>");
    out
}

#[cfg(test)]
mod tests {
    use super::super::openai::{ToolCall, ToolCallFunction};
    use super::*;

    fn msg(role: &str, content: &str) -> ChatMessage {
        ChatMessage { reasoning: None, role: role.into(), content: Some(Value::String(content.into())), name: None, tool_call_id: None, tool_calls: None }
    }

    fn step(n: usize, out: usize) -> [ChatMessage; 2] {
        let mut call = msg("assistant", &format!("step {n}"));
        call.tool_calls = Some(vec![ToolCall {
            id: format!("c{n}"),
            kind: "function".into(),
            function: ToolCallFunction { name: "edit_file".into(), arguments: format!("{{\"path\":\"src/f{n}.rs\"}}") },
        }]);
        let mut result = msg("tool", &"x".repeat(out));
        result.tool_call_id = Some(format!("c{n}"));
        [call, result]
    }

    fn task(steps: usize, out: usize) -> Vec<ChatMessage> {
        let mut m = vec![msg("system", "rules"), msg("user", "Fix the login page and keep the old route working")];
        m.extend((0..steps).flat_map(|n| step(n, out)));
        m
    }

    #[test]
    fn a_short_task_is_left_alone() {
        let mut m = task(3, 100);
        assert!(!fit(&mut m, &[], 128_000, 1.0));
        assert_eq!(m.len(), 8);
    }

    #[test]
    fn old_output_goes_first_and_every_message_stays() {
        let mut m = task(30, 14_000);
        let n = m.len();
        assert!(fit(&mut m, &[], 128_000, 1.0));
        assert_eq!(m.len(), n);
        assert!(m[3].text_content().unwrap().contains(OLD_OUTPUT));
        assert_eq!(m.last().unwrap().text_content().unwrap().len(), 14_000);
        // Cut once, it has room to grow: the next steps send the same start.
        let start = m[3].text_content().unwrap().to_owned();
        m.extend(step(31, 14_000));
        assert!(!fit(&mut m, &[], 128_000, 1.0));
        assert_eq!(m[3].text_content().unwrap(), start);
    }

    #[test]
    fn a_very_long_task_keeps_the_request_and_the_files() {
        let mut m = task(900, 560);
        assert!(fit(&mut m, &[], 128_000, 1.0));
        assert!(estimate(&m, &[]) < 64_000);
        assert_eq!(m[0].role, "system");
        let note = m[1].text_content().unwrap();
        assert!(note.contains("keep the old route working") && note.contains("src/f1.rs"));
        assert_ne!(m[2].role, "tool");
        // Cut again later, the request is still there.
        m.extend((1000..1900).flat_map(|n| step(n, 560)));
        assert!(fit(&mut m, &[], 128_000, 1.0));
        assert!(m[1].text_content().unwrap().contains("keep the old route working"));
    }

    #[test]
    fn the_handover_note_and_the_plan_stay_and_the_servers_notes_go() {
        let mut m = task(900, 560);
        m.insert(3, msg("user", "<note>Your plan still has open steps</note>"));
        let mut plan = msg("assistant", "");
        plan.tool_calls = Some(vec![ToolCall { id: "p".into(), kind: "function".into(), function: ToolCallFunction { name: "update_plan".into(), arguments: "{\"steps\":[{\"text\":\"Move the route\",\"status\":\"active\"}]}".into() } }]);
        let mut done = msg("tool", "ok");
        done.tool_call_id = Some("p".into());
        m.splice(4..4, [plan, done]);
        assert_eq!(trim(&mut m, &[], 128_000, 1.0), Cut::NeedsMore);
        drop_old(&mut m, &[], 128_000, 1.0, Some("The login test needs REDIS_URL."));
        let note = m[1].text_content().unwrap();
        assert!(note.contains("needs REDIS_URL") && note.contains("[active] Move the route") && note.contains("keep the old route"));
        assert!(!note.contains("still has open steps"));
    }

    #[test]
    fn errors_about_length_are_told_apart() {
        assert!(too_long("400 This model's maximum context length is 65536 tokens"));
        assert!(!too_long("max_tokens is too large: 32768"));
    }

    #[test]
    fn limits() {
        assert_eq!(model_context_limit("anthropic", "claude-sonnet-5-6"), 200_000);
        assert_eq!(model_context_limit("openrouter", "deepseek/deepseek-v4.1-flash"), 128_000);
        assert_eq!(model_context_limit("openai", "gpt-4.1"), 1_000_000);
    }
}

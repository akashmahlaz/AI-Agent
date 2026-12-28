//! What each model can really take: its context window and the longest reply.
//!
//! OpenRouter publishes both for every model it serves. They are asked for
//! once every few hours and kept in memory; until they are there, or for
//! another provider, the engine's own cautious numbers stand.

use std::collections::HashMap;
use std::sync::{LazyLock, RwLock};
use std::time::{Duration, Instant};

use serde_json::Value;

const FRESH: Duration = Duration::from_secs(6 * 3600);
/// After a failed fetch, how long before the next try.
const AGAIN: Duration = Duration::from_secs(300);

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Facts {
    pub context: usize,
    pub output: u64,
}

#[derive(Default)]
struct Known {
    models: HashMap<String, Facts>,
    /// When to ask again.
    next: Option<Instant>,
}

static KNOWN: LazyLock<RwLock<Known>> = LazyLock::new(Default::default);

fn read(list: &Value) -> HashMap<String, Facts> {
    list.get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|m| {
            let context = m.get("context_length")?.as_u64().filter(|c| *c >= 4_096)?;
            // Not every model says; a quarter of its window is a safe reading.
            let output = m.pointer("/top_provider/max_completion_tokens").and_then(Value::as_u64).filter(|o| *o >= 1_024).unwrap_or(context / 4);
            Some((m.get("id")?.as_str()?.to_ascii_lowercase(), Facts { context: context as usize, output }))
        })
        .collect()
}

/// Asks OpenRouter when it's time to. Never fails: a run goes on without.
pub async fn refresh(client: &reqwest::Client, base_url: &str) {
    if !base_url.contains("openrouter.ai") {
        return;
    }
    {
        let Ok(mut known) = KNOWN.write() else { return };
        if known.next.is_some_and(|t| Instant::now() < t) {
            return;
        }
        // Set first, so runs that start together ask once.
        known.next = Some(Instant::now() + AGAIN);
    }
    let got = async {
        let r = client.get("https://openrouter.ai/api/v1/models").timeout(Duration::from_secs(6)).send().await?.error_for_status()?;
        r.json::<Value>().await
    };
    match got.await.map(|v| read(&v)) {
        Ok(models) if !models.is_empty() => {
            if let Ok(mut known) = KNOWN.write() {
                *known = Known { models, next: Some(Instant::now() + FRESH) };
            }
        }
        Ok(_) => {}
        Err(e) => tracing::warn!(error = %e, "could not read OpenRouter's model list; keeping the cautious limits"),
    }
}

/// `model` as OpenRouter names it, with or without a variant (`:nitro`).
pub fn get(model: &str) -> Option<Facts> {
    let known = KNOWN.read().ok()?;
    let id = model.to_ascii_lowercase();
    known.models.get(&id).or_else(|| known.models.get(id.split(':').next()?)).copied()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn limits_are_read_from_the_model_list() {
        let m = read(&json!({ "data": [
            { "id": "a/Big", "context_length": 1_000_000, "top_provider": { "max_completion_tokens": 128_000 } },
            { "id": "a/quiet", "context_length": 40_000, "top_provider": { "max_completion_tokens": null } },
            { "id": "a/odd" },
        ] }));
        assert_eq!(m["a/big"], Facts { context: 1_000_000, output: 128_000 });
        assert_eq!(m["a/quiet"], Facts { context: 40_000, output: 10_000 });
        assert!(!m.contains_key("a/odd"));
    }
}

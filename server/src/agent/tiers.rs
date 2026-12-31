//! Which shelf of the model list a model stands on: the strongest, the ones
//! for most work, or the quick and cheap ones. An admin's word counts first
//! (`platform_models.tier`); else its name and price say it.

use super::ours::Offer;

pub const FRONTIER: &str = "frontier";
pub const BEST: &str = "best";
pub const NORMAL: &str = "normal";

/// Families people know. The rest is found by search.
const FAMILIES: [&str; 12] = ["claude", "gpt", "gemini", "grok", "deepseek", "kimi", "qwen", "glm", "minimax", "devstral", "mistral", "llama"];
/// Parts of names their makers give the small ones, and the strongest ones.
const SMALL: [&str; 12] = ["mini", "nano", "flash", "haiku", "lite", "small", "tiny", "air", "fast", "instant", "highspeed", "oss"];
const STRONG: [&str; 8] = ["opus", "fable", "mythos", "ultra", "max", "heavy", "pro", "sol"];
/// Dollars in millionths for a million tokens out: from here on a model is
/// one of the dear ones, and up to here one of the cheap ones.
const DEAR: i64 = 14_000_000;
const CHEAP: i64 = 1_500_000;

fn words(id: &str) -> Vec<String> {
    let id = id.rsplit('/').next().unwrap_or(id).to_lowercase();
    id.split(|c: char| !c.is_ascii_alphanumeric() && c != '.').filter(|w| !w.is_empty()).map(str::to_owned).collect()
}

/// Words that make a copy of a model: a safer place to run it, a fixed day,
/// a trial. People find those by searching.
const COPIES: [&str; 14] = ["tee", "free", "exp", "beta", "preview", "latest", "legal", "vision", "thinking", "extended", "turbo", "online", "instruct", "chat"];

/// `claude-opus-5.6` is Claude, version 5.6, line `claude opus`.
struct Read {
    words: Vec<String>,
    family: &'static str,
    version: (u32, u32),
    line: String,
    copy: bool,
}

fn read(id: &str) -> Read {
    let words = words(id);
    let family = FAMILIES.iter().find(|f| words.iter().any(|w| w.starts_with(**f))).copied().unwrap_or("");
    // `5.6`, `v4.1`, `k3`, `qwen3`; or two words, `opus-5-6`.
    let parts = |w: &str| -> Option<(u32, Option<u32>)> {
        let n = w.trim_start_matches(|c: char| c.is_ascii_alphabetic());
        let mut p = n.split('.').map(|x| x.parse::<u32>().ok());
        let major = p.next()??;
        // As decimals: 4.20 came before 4.7.
        let minor = n.split('.').nth(1).and_then(|m| Some(m.parse::<u32>().ok()? * if m.len() == 1 { 10 } else { 1 }));
        Some((major, minor)).filter(|v| v.0 < 100)
    };
    let mut version = None;
    let (mut line, mut copy) = (Vec::new(), false);
    for w in &words {
        match (parts(w), version) {
            (Some((a, b)), None) => {
                version = Some((a, b));
                line.push(w.trim_end_matches(|c: char| c.is_ascii_digit() || c == '.').to_owned());
            }
            (Some((a, None)), Some((v, None))) if w.len() < 3 => version = Some((v, Some(a * 10))),
            _ if w.bytes().all(|b| b.is_ascii_digit()) => copy = true,
            _ if COPIES.contains(&w.as_str()) => copy = true,
            _ => line.push(w.clone()),
        }
    }
    line.retain(|w| !w.is_empty() && !matches!(w.as_str(), "v"));
    let (a, b) = version.unwrap_or((0, None));
    Read { words, family, version: (a, b.unwrap_or(0)), line: line.join(" "), copy }
}

/// The shelf of each model, and whether it shows before anybody searches:
/// the newest of each line of a family people know, once.
pub fn shelves(all: &[Offer]) -> Vec<(&'static str, bool)> {
    let read: Vec<Read> = all.iter().map(|o| read(&o.ways[0].model)).collect();
    read.iter()
        .zip(all)
        .map(|(r, o)| {
            let kin = || read.iter().filter(|x| !r.family.is_empty() && x.family == r.family);
            let current = kin().next().is_some() && kin().all(|x| x.version.0 <= r.version.0);
            let said = o.ways.iter().find_map(|w| [FRONTIER, BEST, NORMAL].into_iter().find(|t| w.tier.as_deref() == Some(*t)));
            let has = |list: &[&str]| r.words.iter().any(|w| list.contains(&w.as_str()));
            let out = o.ways.iter().filter(|w| w.priced).map(|w| w.price_out).min();
            let guess = if has(&SMALL) || out.is_some_and(|p| p <= CHEAP) {
                NORMAL
            } else if current && (has(&STRONG) || out.is_some_and(|p| p >= DEAR)) {
                FRONTIER
            } else {
                BEST
            };
            // `sol pro` is `sol` that thinks longer, where there is a `sol`.
            let longer = r.line.strip_suffix(" pro").is_some_and(|base| kin().any(|x| x.line == base && x.version.0 == r.version.0));
            let newest = kin().filter(|x| !x.copy && x.line == r.line).all(|x| x.version <= r.version);
            (said.unwrap_or(guess), said.is_some() || (current && newest && !r.copy && !longer))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::ours::{Offer, Ours};

    fn offer(model: &str, out: i64, tier: Option<&str>) -> Offer {
        let mut way = Ours::sample();
        (way.model, way.priced, way.price_out, way.tier) = (model.into(), out > 0, out * 1_000_000, tier.map(str::to_owned));
        Offer { slug: model.into(), name: model.into(), description: String::new(), is_default: false, ways: vec![way] }
    }

    #[test]
    fn a_model_stands_with_its_equals() {
        let all = [
            offer("anthropic/claude-opus-5.6", 20, None),
            offer("claude-sonnet-5-6", 10, None),
            offer("claude-haiku-5-5", 4, None),
            offer("claude-3-opus", 75, None),
            offer("openai/gpt-6-mini", 2, None),
            offer("openai/gpt-6", 18, None),
            offer("some/unknown", 1, None),
            offer("qwen/qwen3-max", 0, None),
            offer("x/special", 1, Some(FRONTIER)),
            offer("anthropic/claude-opus-5.5", 20, None),
            offer("anthropic/claude-opus-5.6-tee", 20, None),
            offer("openai/gpt-6-sol", 10, None),
            offer("openai/gpt-6-sol-pro", 10, None),
        ];
        let got = shelves(&all);
        assert_eq!(got, [(FRONTIER, true), (BEST, true), (NORMAL, true), (BEST, false), (NORMAL, true), (FRONTIER, true), (NORMAL, false), (FRONTIER, true), (FRONTIER, true), (FRONTIER, false), (FRONTIER, false), (FRONTIER, true), (FRONTIER, false)]);
    }
}

//! Secret redaction, always on: before anything a run says is written down
//! or sent to a browser, values that look like keys and tokens, and the
//! run's own secrets (its provider key, its GitHub token, its environment's
//! secrets), are replaced with "[sealed]".

use std::sync::LazyLock;

use dashmap::DashMap;
use serde_json::Value;
use uuid::Uuid;

pub const SEALED: &str = "[sealed]";

/// Each live run's own secret values.
static RUN_SECRETS: LazyLock<DashMap<Uuid, Vec<String>>> = LazyLock::new(DashMap::new);

/// Keys and tokens by their well-known shapes.
static PATTERNS: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(concat!(
        r"(sk-ant-[A-Za-z0-9_\-]{20,}|sk-(?:proj-)?[A-Za-z0-9_\-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}",
        r"|AKIA[0-9A-Z]{16}|xox[abposr]-[A-Za-z0-9\-]{10,}|AIza[0-9A-Za-z_\-]{30,}|re_[A-Za-z0-9]{20,}|lcsa_[A-Za-z0-9_\-]{20,}|lcp_[A-Za-z0-9_\-]{20,}",
        r"|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----)"
    ))
    .expect("secret patterns")
});

/// Remembers a run's own secrets until `forget`.
pub fn register(run: Uuid, secrets: impl IntoIterator<Item = String>) {
    let list: Vec<String> = secrets.into_iter().filter(|s| s.len() >= 8).collect();
    if !list.is_empty() {
        RUN_SECRETS.entry(run).or_default().extend(list);
    }
}

/// Adds secrets to a live run (an environment's, once loaded).
#[allow(dead_code)]
pub fn add(run: Uuid, secrets: impl IntoIterator<Item = String>) {
    register(run, secrets);
}

pub fn forget(run: Uuid) {
    RUN_SECRETS.remove(&run);
}

/// What stands in for a NUL character, so it can still be seen.
pub const NUL: &str = "\u{2400}";

/// The text with every secret replaced. Borrowed back when there is none.
pub fn text<'a>(run: Option<Uuid>, s: &'a str) -> std::borrow::Cow<'a, str> {
    // Postgres can't store a NUL in text or JSON: one in a file or a
    // command's output would fail the save and end the run.
    if s.contains('\0') {
        return std::borrow::Cow::Owned(text(run, &s.replace('\0', NUL)).into_owned());
    }
    let own = run.and_then(|r| RUN_SECRETS.get(&r));
    let has_own = own.as_ref().is_some_and(|l| l.iter().any(|v| s.contains(v.as_str())));
    if !has_own && !PATTERNS.is_match(s) {
        return std::borrow::Cow::Borrowed(s);
    }
    let mut out = PATTERNS.replace_all(s, SEALED).into_owned();
    if let Some(list) = own {
        for v in list.iter() {
            if out.contains(v.as_str()) {
                out = out.replace(v.as_str(), SEALED);
            }
        }
    }
    std::borrow::Cow::Owned(out)
}

/// Replaces secrets in every string inside a JSON value.
pub fn value(run: Option<Uuid>, v: &mut Value) {
    match v {
        Value::String(s) => {
            if let std::borrow::Cow::Owned(o) = text(run, s) {
                *s = o;
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|x| value(run, x)),
        Value::Object(o) => {
            if o.keys().any(|k| k.contains('\0')) {
                *o = std::mem::take(o).into_iter().map(|(k, v)| (k.replace('\0', NUL), v)).collect();
            }
            o.values_mut().for_each(|x| value(run, x));
        }
        _ => {}
    }
}

/// How many secrets a text holds (for "2 secrets sealed").
pub fn count(run: Option<Uuid>, s: &str) -> usize {
    let mut n = PATTERNS.find_iter(s).count();
    if let Some(list) = run.and_then(|r| RUN_SECRETS.get(&r)) {
        n += list.iter().map(|v| s.matches(v.as_str()).count()).sum::<usize>();
    }
    n
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_and_run_secrets_are_sealed() {
        let run = Uuid::now_v7();
        register(run, ["hunter2-database-password".to_owned()]);
        let s = "token ghp_abcdefghijklmnopqrstuvwxyz0123456789 and sk-ant-api03-abcdefghijklmnopqrstuv pw=hunter2-database-password ok";
        let out = text(Some(run), s);
        assert!(!out.contains("ghp_") && !out.contains("sk-ant") && !out.contains("hunter2"));
        assert_eq!(out.matches(SEALED).count(), 3);
        assert_eq!(count(Some(run), s), 3);
        assert!(matches!(text(Some(run), "nothing here"), std::borrow::Cow::Borrowed(_)));
        // A NUL is made visible, wherever it stands.
        let mut v = serde_json::json!({ "a\0": ["x\0y"] });
        value(None, &mut v);
        assert_eq!(v, serde_json::json!({ "a\u{2400}": ["x\u{2400}y"] }));
        let mut v = serde_json::json!({ "a": ["AKIAABCDEFGHIJKLMNOP"], "b": 1 });
        value(None, &mut v);
        assert_eq!(v["a"][0], SEALED);
        forget(run);
        assert!(text(Some(run), "hunter2-database-password").contains("hunter2"));
    }
}

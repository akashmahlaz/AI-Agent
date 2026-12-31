//! The agent. The files named by a path are the server's own, compiled in
//! here as they are, so `love` thinks, edits, reads test results and guards
//! commands exactly as the cloud does. What those files need of the rest of
//! the server stands in the small modules below.

#![allow(dead_code, clippy::collapsible_if, clippy::while_let_loop, clippy::type_complexity, clippy::too_many_arguments)]

#[path = "../../../server/src/agent/anthropic.rs"]
pub mod anthropic;
#[path = "../../../server/src/agent/context.rs"]
pub mod context;
#[path = "../../../server/src/agent/counts.rs"]
pub mod counts;
#[path = "../../../server/src/agent/edit.rs"]
pub mod edit;
#[path = "../../../server/src/agent/files.rs"]
pub mod files;
#[path = "../../../server/src/agent/keep_going.rs"]
pub mod keep_going;
#[path = "../../../server/src/agent/model_facts.rs"]
pub mod model_facts;
#[path = "../../../server/src/agent/openai.rs"]
pub mod openai;
#[path = "../../../server/src/agent/redact.rs"]
pub mod redact;
#[path = "../../../server/src/agent/sandbox.rs"]
pub mod sandbox;

pub mod brain;
pub mod hands;
pub mod mcp;
pub mod snapshot;
pub mod voice;

pub mod tools {
    pub use super::files::Workspace;
}

/// The server signs requests to Amazon Bedrock; `love` doesn't use it.
pub mod cloud {
    pub const SIGV4: &str = "x-lc-sigv4";

    pub fn sign_if_needed(req: reqwest::RequestBuilder, _: &str, _: &str, _: &str, _: Option<&str>, _: &[u8], _: &str) -> anyhow::Result<reqwest::RequestBuilder> {
        Ok(req)
    }
}

/// When a provider makes it wait, the window says so and counts down.
pub mod states {
    use std::{sync::Arc, time::Duration};

    use crate::told::{Told, Wire};

    tokio::task_local! {
        /// Who hears it, while a model is asked.
        pub static HEARS: Arc<Wire>;
    }

    pub async fn rate_wait(wait: Duration, _: &str, said: &str) {
        let said = super::redact::text(None, said).into_owned();
        let _ = HEARS.try_with(|w| w.tell(Told::Waiting { why: "The provider's limit is reached".into(), said, wait }));
    }
    pub async fn rate_resumed(_: Duration) {
        let _ = HEARS.try_with(|w| w.tell(Told::Asked));
    }
}

/// The server caps a task's CPU and memory; a person's own computer is theirs.
pub mod limits {
    use std::path::{Path, PathBuf};

    pub const JOIN: &str = "exec \"$@\"";

    pub fn cgroup_for(_: &Path, _: Option<&str>) -> Option<PathBuf> {
        None
    }
}

pub mod relay {
    /// The HTTP status in a provider's error, 0 when it never answered.
    pub fn status_of(err: &str) -> u16 {
        static RE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"error (\d{3})\b").expect("status regex"));
        RE.captures(err).and_then(|c| c[1].parse().ok()).unwrap_or(0)
    }
}

pub mod render {
    /// Keeps the start and the end of a long text.
    pub fn middle_cut(text: &str, most: usize) -> String {
        if text.len() <= most {
            return text.to_owned();
        }
        let (a, b) = (super::files::floor_char_boundary(text, most * 2 / 5), super::files::floor_char_boundary(text, text.len() - most * 3 / 5));
        format!("{}\n[… {} characters left out …]\n{}", &text[..a], b - a, &text[b..])
    }
}

pub mod runner {
    use serde_json::Value;

    pub const FINISH_CHECK: &str = "You changed files but ran nothing after the last change. Run the project's own checks (its tests, build, type check or linter, whichever it has) with `exec`. If they fail, fix the code, not the checks, and run them again until they pass. If the project has no way to check this change, or it is only words, say so in half a sentence.";

    /// A past call's arguments without the whole files it wrote.
    pub fn slim_args(args: &Value) -> Value {
        match args {
            Value::String(text) if text.len() > 1_500 => {
                let head: String = text.chars().take(300).collect();
                Value::String(format!("{head}\n[shortened here to save room: all {} characters you sent were saved; read the file only when you need to change it]", text.chars().count()))
            }
            Value::Array(list) => Value::Array(list.iter().map(slim_args).collect()),
            Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), slim_args(v))).collect()),
            other => other.clone(),
        }
    }
}

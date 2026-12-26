//! Automations (filled in below).
use serde_json::Value;
use crate::state::AppState;

pub(crate) async fn on_github_event(_state: &AppState, _event: &str, _v: &Value) {}

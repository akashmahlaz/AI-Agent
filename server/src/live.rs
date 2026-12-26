//! One live channel per workspace: tasks moving, agent steps, questions,
//! comments and inbox items, for the board, the inbox badge and anyone
//! watching. Built for many viewers: a workspace has one broadcast buffer
//! no matter how many people watch it, each event is serialized once and
//! shared (`Arc<str>`), and a workspace nobody watches costs nothing.

use std::sync::{Arc, LazyLock};

use dashmap::DashMap;
use serde_json::Value;
use tokio::sync::broadcast;
use uuid::Uuid;

/// Events kept for a viewer that falls behind; past this it is told to
/// catch up from the API (`resync`).
const CAPACITY: usize = 128;

static HUB: LazyLock<DashMap<Uuid, broadcast::Sender<Arc<str>>>> = LazyLock::new(DashMap::new);

/// Sends `{type, data}` to everyone watching the workspace.
pub fn publish(workspace_id: Uuid, kind: &str, data: Value) {
    let Some(tx) = HUB.get(&workspace_id).map(|e| e.clone()) else {
        return;
    };
    if tx.receiver_count() == 0 {
        // The last viewer left: drop the buffer.
        HUB.remove_if(&workspace_id, |_, s| s.receiver_count() == 0);
        return;
    }
    let frame: Arc<str> = serde_json::json!({ "type": kind, "data": data }).to_string().into();
    let _ = tx.send(frame);
}

/// Starts watching a workspace.
pub fn subscribe(workspace_id: Uuid) -> broadcast::Receiver<Arc<str>> {
    HUB.entry(workspace_id)
        .or_insert_with(|| broadcast::channel(CAPACITY).0)
        .subscribe()
}

/// Workspaces someone watches now (for tests and the health page).
#[allow(dead_code)]
pub fn watched() -> usize {
    HUB.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn viewers_get_events_and_an_unwatched_workspace_costs_nothing() {
        let ws = Uuid::now_v7();
        publish(ws, "task.updated", serde_json::json!({ "id": 1 }));
        assert!(HUB.get(&ws).is_none());
        let mut a = subscribe(ws);
        let mut b = subscribe(ws);
        publish(ws, "task.updated", serde_json::json!({ "id": 2 }));
        let got = a.recv().await.unwrap();
        assert!(got.contains("\"task.updated\"") && got.contains("\"id\":2"));
        assert_eq!(b.recv().await.unwrap(), got);
        drop(a);
        drop(b);
        publish(ws, "task.updated", serde_json::json!({ "id": 3 }));
        assert!(HUB.get(&ws).is_none());
    }
}

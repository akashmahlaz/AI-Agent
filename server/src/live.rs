//! One live channel per workspace: tasks moving, agent steps, questions,
//! comments and inbox items, for the board, the inbox badge and anyone
//! watching. Built for many viewers: a workspace has one broadcast buffer
//! no matter how many people watch it, each event is serialized once and
//! shared (`Arc`), and a workspace nobody watches costs nothing (not even
//! the lookup a task event needs).
//!
//! Every event carries who may see it, so a viewer only gets what the API
//! would show them: a task's events go to people who can open the task
//! (its starter, whoever it's assigned to, members of a group with its
//! repository, and owners and admins), an inbox item's to its person.

use std::sync::{Arc, LazyLock};

use dashmap::DashMap;
use serde_json::Value;
use sqlx::{PgPool, Row};
use tokio::sync::broadcast;
use uuid::Uuid;

/// Events kept for a viewer that falls behind; past this it is told to
/// catch up from the API (`resync`).
const CAPACITY: usize = 128;

/// Who may see an event.
#[derive(Debug, Clone, PartialEq)]
pub enum Scope {
    /// Everyone who watches: it says that something changed, not what.
    Everyone,
    User(Uuid),
    Task { repo: Option<String>, people: [Option<Uuid>; 2] },
    /// A shared thread's event: whoever may open the task, and the people
    /// invited into its thread.
    Thread { task: Box<Scope>, members: Vec<Uuid> },
}

#[derive(Debug)]
pub struct Frame {
    pub text: Arc<str>,
    pub scope: Scope,
}

static HUB: LazyLock<DashMap<Uuid, broadcast::Sender<Arc<Frame>>>> = LazyLock::new(DashMap::new);

/// The workspace's sender when someone watches it; drops an abandoned one.
fn sender(workspace_id: Uuid) -> Option<broadcast::Sender<Arc<Frame>>> {
    let tx = HUB.get(&workspace_id).map(|e| e.clone())?;
    if tx.receiver_count() == 0 {
        HUB.remove_if(&workspace_id, |_, s| s.receiver_count() == 0);
        return None;
    }
    Some(tx)
}

fn send(tx: &broadcast::Sender<Arc<Frame>>, kind: &str, data: Value, scope: Scope) {
    let text: Arc<str> = serde_json::json!({ "type": kind, "data": data }).to_string().into();
    let _ = tx.send(Arc::new(Frame { text, scope }));
}

/// Sends `{type, data}` to one person watching the workspace (inbox items).
pub fn publish_to(workspace_id: Uuid, user: Uuid, kind: &str, data: Value) {
    if let Some(tx) = sender(workspace_id) {
        send(&tx, kind, data, Scope::User(user));
    }
}

/// Sends a task's event to everyone watching who may open the task. Reads
/// the task's repository and people (one primary-key lookup) only when
/// someone watches.
pub async fn publish_task(db: &PgPool, workspace_id: Uuid, task: Uuid, kind: &str, data: Value) {
    let Some(tx) = sender(workspace_id) else { return };
    let row = sqlx::query("select lower(repo) as repo, user_id, assignee_id from conversations where id = $1")
        .bind(task)
        .fetch_optional(db)
        .await;
    let Ok(Some(r)) = row else { return };
    let scope = Scope::Task {
        repo: r.try_get("repo").ok().flatten(),
        people: [r.try_get("user_id").ok(), r.try_get("assignee_id").ok().flatten()],
    };
    send(&tx, kind, data, scope);
}

/// Sends `{type, data}` to everyone watching who falls in `scope`.
pub fn publish_scoped(workspace_id: Uuid, kind: &str, data: Value, scope: Scope) {
    if let Some(tx) = sender(workspace_id) {
        send(&tx, kind, data, scope);
    }
}

/// Sends `{type}` to everyone watching any workspace on this server.
pub fn publish_everywhere(kind: &str) {
    let all: Vec<Uuid> = HUB.iter().map(|e| *e.key()).collect();
    for tx in all.into_iter().filter_map(sender) {
        send(&tx, kind, Value::Null, Scope::Everyone);
    }
}

/// Whether anyone watches the workspace now (to skip building a scope).
pub fn watching(workspace_id: Uuid) -> bool {
    sender(workspace_id).is_some()
}

/// Starts watching a workspace.
pub fn subscribe(workspace_id: Uuid) -> broadcast::Receiver<Arc<Frame>> {
    HUB.entry(workspace_id)
        .or_insert_with(|| broadcast::channel(CAPACITY).0)
        .subscribe()
}

/// One person watching: what they may see, read when they connect.
#[derive(Debug, Clone)]
pub struct Viewer {
    pub user: Uuid,
    /// Owners and admins see every task (Perm::TaskAll).
    pub all: bool,
    /// Their groups' repositories, lower case.
    pub repos: Vec<String>,
}

impl Viewer {
    pub fn sees(&self, scope: &Scope) -> bool {
        match scope {
            Scope::Everyone => true,
            Scope::User(u) => *u == self.user,
            Scope::Task { repo, people } => {
                self.all || people.contains(&Some(self.user)) || repo.as_ref().is_some_and(|r| self.repos.iter().any(|x| x == r))
            }
            Scope::Thread { task, members } => members.contains(&self.user) || self.sees(task),
        }
    }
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
        let me = Uuid::now_v7();
        publish_to(ws, me, "inbox.created", serde_json::json!({ "id": 1 }));
        assert!(HUB.get(&ws).is_none());
        let mut a = subscribe(ws);
        let mut b = subscribe(ws);
        publish_to(ws, me, "inbox.created", serde_json::json!({ "id": 2 }));
        let got = a.recv().await.unwrap();
        assert!(got.text.contains("\"inbox.created\"") && got.text.contains("\"id\":2"));
        // One frame, shared by every viewer.
        assert!(Arc::ptr_eq(&b.recv().await.unwrap(), &got));
        drop(a);
        drop(b);
        publish_to(ws, me, "inbox.created", serde_json::json!({ "id": 3 }));
        assert!(HUB.get(&ws).is_none());
    }

    #[test]
    fn viewers_see_only_their_items_and_tasks_they_may_open() {
        let (me, other) = (Uuid::now_v7(), Uuid::now_v7());
        let member = Viewer { user: me, all: false, repos: vec!["acme/web".into()] };
        let admin = Viewer { user: other, all: true, repos: vec![] };
        assert!(member.sees(&Scope::User(me)));
        assert!(!member.sees(&Scope::User(other)));
        assert!(!admin.sees(&Scope::User(me)), "inbox items are personal, even for admins");
        let group_task = Scope::Task { repo: Some("acme/web".into()), people: [Some(other), None] };
        let other_task = Scope::Task { repo: Some("acme/pay".into()), people: [Some(other), None] };
        let assigned = Scope::Task { repo: Some("acme/pay".into()), people: [Some(other), Some(me)] };
        assert!(member.sees(&group_task));
        assert!(!member.sees(&other_task));
        assert!(member.sees(&assigned));
        assert!(admin.sees(&other_task));
    }
}

//! The one audit writer. Every endpoint that changes something writes a row
//! through `write`: who did it (a person, an agent, the system or a service
//! account), what kind of change, what it touched, before and after, and
//! where the request came from.

use axum::http::HeaderMap;
use serde_json::Value;
use sqlx::PgExecutor;
use uuid::Uuid;

use crate::http::error::AppResult;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Actor {
    Person,
    Agent,
    System,
    /// A service account's API token.
    ServiceAccount,
}

impl Actor {
    pub const fn key(self) -> &'static str {
        match self {
            Actor::Person => "person",
            Actor::Agent => "agent",
            Actor::System => "system",
            Actor::ServiceAccount => "service_account",
        }
    }
}

/// One audit row, built up and then written.
#[derive(Debug)]
pub struct Audit {
    pub actor: Actor,
    pub user_id: Option<Uuid>,
    pub actor_label: Option<String>,
    pub workspace_id: Option<Uuid>,
    /// What happened, as `area.verb` ("member.role_changed").
    pub kind: String,
    pub target_type: Option<String>,
    pub target_id: Option<Uuid>,
    pub target_label: Option<String>,
    pub before: Option<Value>,
    pub after: Option<Value>,
    pub ip: Option<String>,
    pub device: Option<String>,
    pub request_id: Option<String>,
    /// The repository (owner/name) it touched.
    pub repo: Option<String>,
    /// Refused or failed (sign-ins, refused API calls).
    pub failed: bool,
    /// The reason the person gave with the change.
    pub reason: Option<String>,
    /// The task (conversation) it belongs to.
    pub thread_id: Option<Uuid>,
}

impl Audit {
    pub fn new(actor: Actor, user_id: Option<Uuid>, kind: &str) -> Self {
        Audit {
            actor,
            user_id,
            actor_label: None,
            workspace_id: None,
            kind: kind.to_owned(),
            target_type: None,
            target_id: None,
            target_label: None,
            before: None,
            after: None,
            ip: None,
            device: None,
            request_id: None,
            repo: None,
            failed: false,
            reason: None,
            thread_id: None,
        }
    }

    /// A change a signed-in person made.
    pub fn person(user_id: Uuid, kind: &str) -> Self {
        Self::new(Actor::Person, Some(user_id), kind)
    }

    /// A change the server made by itself (a job, an expiry).
    pub fn system(kind: &str) -> Self {
        Self::new(Actor::System, None, kind)
    }

    /// A change an agent made for the person who started its task.
    pub fn agent(user_id: Uuid, kind: &str) -> Self {
        Self::new(Actor::Agent, Some(user_id), kind)
    }

    pub fn workspace(mut self, id: Uuid) -> Self {
        self.workspace_id = Some(id);
        self
    }

    pub fn workspace_opt(mut self, id: Option<Uuid>) -> Self {
        self.workspace_id = id;
        self
    }

    pub fn label(mut self, label: impl Into<String>) -> Self {
        self.actor_label = Some(label.into());
        self
    }

    pub fn target(mut self, kind: &str, id: Uuid, label: Option<&str>) -> Self {
        self.target_type = Some(kind.to_owned());
        self.target_id = Some(id);
        self.target_label = label.map(str::to_owned);
        self
    }

    /// A target without an id of its own (an email address, a repository).
    pub fn target_named(mut self, kind: &str, label: &str) -> Self {
        self.target_type = Some(kind.to_owned());
        self.target_label = Some(label.to_owned());
        self
    }

    pub fn before(mut self, v: Value) -> Self {
        self.before = Some(v);
        self
    }

    pub fn after(mut self, v: Value) -> Self {
        self.after = Some(v);
        self
    }

    #[allow(dead_code)]
    pub fn repo(mut self, repo: Option<&str>) -> Self {
        self.repo = repo.filter(|r| !r.is_empty()).map(str::to_owned);
        self
    }

    pub fn failed(mut self) -> Self {
        self.failed = true;
        self
    }

    #[allow(dead_code)]
    pub fn reason(mut self, why: Option<&str>) -> Self {
        self.reason = why.map(str::trim).filter(|r| !r.is_empty()).map(|r| r.chars().take(500).collect());
        self
    }

    #[allow(dead_code)]
    pub fn thread(mut self, id: Uuid) -> Self {
        self.thread_id = Some(id);
        self
    }

    /// Where the request came from: address, device and request id.
    pub fn req(mut self, headers: &HeaderMap) -> Self {
        self.ip = super::session::client_ip(headers).map(|ip| ip.to_string());
        self.device = super::session::user_agent(headers).map(|a| super::session::device(Some(&a)));
        self.request_id = headers
            .get("x-request-id")
            .or_else(|| headers.get("cf-ray"))
            .and_then(|v| v.to_str().ok())
            .map(|s| s.chars().take(100).collect());
        self
    }
}

/// Writes one row. The work is boxed so the many callers share one copy of
/// it instead of each carrying its own (this keeps the binary small).
pub fn write<'e, E: PgExecutor<'e> + 'e>(db: E, a: Audit) -> futures::future::BoxFuture<'e, AppResult<()>> {
    Box::pin(write_row(db, a))
}

async fn write_row<'e, E: PgExecutor<'e>>(db: E, a: Audit) -> AppResult<()> {
    sqlx::query(
        "insert into audit_logs (id, user_id, action, subject_type, subject_id, metadata, workspace_id, actor_kind,
                                 actor_label, target_label, before, after, ip_address, device, request_id,
                                 repo, outcome, reason, thread_id)
         select $1, $2, $3, $4, $5, '{}'::jsonb, $6,
                -- A service account acts through its own user row.
                case when $7 = 'person' and exists (select 1 from users su where su.id = $2 and su.is_service) then 'service_account' else $7 end, $8, $9, $10, $11, $12::inet, $13, $14,
                coalesce($15, (select nullif(c.repo, '') from conversations c where c.id = t.thread)), $16, $17, t.thread
           -- An event about a task belongs to that task's thread and repository.
           from (select coalesce($18, case when $4 = 'task' then $5 end) as thread) t",
    )
    .bind(Uuid::now_v7())
    .bind(a.user_id)
    .bind(&a.kind)
    .bind(a.target_type.as_deref())
    .bind(a.target_id)
    .bind(a.workspace_id)
    .bind(a.actor.key())
    .bind(a.actor_label.as_deref())
    .bind(a.target_label.as_deref())
    .bind(a.before)
    .bind(a.after)
    .bind(a.ip.as_deref())
    .bind(a.device.as_deref())
    .bind(a.request_id.as_deref())
    .bind(a.repo.as_deref())
    .bind(if a.failed { "failure" } else { "success" })
    .bind(a.reason.as_deref())
    .bind(a.thread_id)
    .execute(db)
    .await?;
    Ok(())
}

/// Writes a row and only logs a failure: for changes that already happened
/// outside the database (a pushed branch), where refusing now helps no one.
pub async fn write_logged<'e, E: PgExecutor<'e> + 'e>(db: E, a: Audit) {
    let kind = a.kind.clone();
    if let Err(err) = write(db, a).await {
        tracing::error!(kind, "could not write audit row: {err}");
    }
}

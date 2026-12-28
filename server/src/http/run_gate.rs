//! The gate a new run passes before it starts: the workspace's policies
//! (who may start, the repository, the provider, whose key pays, the push
//! branch, tasks at once), the company relay (which key it thinks with),
//! the group's hours budget, and the line of runs waiting for a free slot.
//!
//! A run that has to wait is stored with its request and `wait_reason`;
//! the dispatcher below starts it the moment the gate lets it through
//! (checked every two seconds, and at once when any run ends).

use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use sqlx::Row;
use tokio::sync::Notify;
use uuid::Uuid;

use super::{
    perm::{Authed, Kind, Member},
    policy::{self, Admit},
};
use crate::{
    agent::relay::{self, RunGov},
    http::error::{AppError, AppResult},
    state::AppState,
};

/// What the run starts with.
pub struct Prepared {
    pub provider: String,
    pub model: String,
    pub api_key: String,
    pub base_url: String,
    pub custom_endpoint: bool,
    pub key_id: Option<Uuid>,
    pub gov: Option<Arc<RunGov>>,
    pub policy_version: Option<i32>,
    /// Some: it waits in line, for this reason.
    pub wait: Option<String>,
}

async fn has_personal_key(state: &AppState, user: Uuid, provider: &str) -> AppResult<bool> {
    Ok(sqlx::query_scalar("select exists (select 1 from provider_profiles where user_id = $1 and provider = $2 and coalesce(api_key_ciphertext, '') <> '')")
        .bind(user)
        .bind(provider)
        .fetch_one(&state.db)
        .await?)
}

/// Decides the key, checks the policies and the budget, and says whether
/// the run starts now or waits. `ahead_of`: when the run joined the line
/// (now for a new one), so runs waiting longer go first.
#[allow(clippy::too_many_arguments)]
pub async fn prepare(
    state: &AppState,
    m: &Member,
    conversation: Uuid,
    repo: Option<&str>,
    provider: &str,
    model: &str,
    access: Option<(String, String, bool)>,
    work_branch: Option<&str>,
    ahead_of: DateTime<Utc>,
) -> AppResult<Prepared> {
    if m.kind != Kind::Team {
        let (api_key, base_url, custom_endpoint) = access.ok_or_else(|| AppError::ServiceUnavailable(format!("no API key for provider '{provider}'")))?;
        // The plan's tasks at once and hours, then planned maintenance.
        let wait = match super::plans::gate(state, m.workspace_id, ahead_of).await? {
            Some(why) => Some(why),
            None => maintenance_wait(),
        };
        return Ok(Prepared { provider: provider.into(), model: model.into(), api_key, base_url, custom_endpoint, key_id: None, gov: None, policy_version: None, wait });
    }
    let ws = m.workspace_id;
    let pins = super::org_providers::pins(state, ws).await?;
    let pinned = repo.is_some_and(|r| pins.iter().any(|p| p.eq_ignore_ascii_case(r)));
    let group: Option<Uuid> = match sqlx::query_scalar::<_, Option<Uuid>>("select group_id from conversations where id = $1").bind(conversation).fetch_optional(&state.db).await?.flatten() {
        Some(g) => Some(g),
        None => {
            let pol = policy::load(&state.db, ws).await?;
            let who = policy::load_who(&state.db, &pol, ws, m.user_id).await?;
            policy::task_group(&pol, &who, repo)
        }
    };
    let included = state.config.openai_api_key.clone().map(|k| {
        let (p, md) = state.config.default_agent_model.split_once('/').map(|(a, b)| (a.to_owned(), b.to_owned())).unwrap_or(("openai".into(), state.config.default_agent_model.clone()));
        (k, p, md)
    });
    let gov = RunGov {
        workspace_id: ws,
        user_id: m.user_id,
        conversation_id: conversation,
        group,
        pinned,
        task_minutes: None,
        counting_since: Mutex::new(Instant::now()),
        key: Mutex::new(None),
        included,
        install_hosts: policy::install_hosts(state, m).await?,
    };
    // A company key for the same provider first; then the person's own key
    // (or the server's); then any company key the group may use.
    let same = relay::pick(&state.db, &gov, Some(provider), model, None).await.map_err(|e| AppError::Internal(e.to_string()))?.filter(|s| s.provider == provider);
    let personal = access.is_some() && has_personal_key(state, m.user_id, provider).await?;
    let (chosen, uses_personal) = match (same, access) {
        (Some(s), _) => (Some(s), false),
        (None, Some((k, u, c))) if !pinned => (Some(relay::Switch { key_id: None, label: String::new(), provider: provider.into(), model: model.into(), secret: k, base_url: u, custom_endpoint: c }), personal),
        (None, _) => (relay::pick(&state.db, &gov, None, model, None).await.map_err(|e| AppError::Internal(e.to_string()))?, false),
    };
    let Some(chosen) = chosen else {
        return Err(if pinned {
            AppError::ServiceUnavailable("This repository is pinned to your company endpoint, and no endpoint key is open to your group.".into())
        } else {
            AppError::ServiceUnavailable(format!("no API key for provider '{provider}'"))
        });
    };
    gov.set_key(chosen.key_id);
    let admit = policy::admit(state, m, conversation, repo, &chosen.provider, uses_personal, work_branch, Some(ahead_of)).await?;
    let (rules, mut wait) = match admit {
        Admit::Go(r) => (r, None),
        Admit::Wait(r, why) => (r, Some(why)),
    };
    // A repository that runs only on company runners waits for one.
    if wait.is_none() {
        wait = super::runners::placement_wait(state, ws, repo).await?;
    }
    // The plan's tasks at once and hours.
    if wait.is_none() {
        wait = super::plans::gate(state, ws, ahead_of).await?;
    }
    // The group's hours budget, once the policies let it through.
    if wait.is_none() {
        if let Some(why) = super::billing::budget_gate(state, ws, rules.group.or(group), m.user_id, conversation).await? {
            wait = Some(why);
        }
    }
    // Planned maintenance: new tasks wait in line until it ends.
    if wait.is_none() {
        wait = maintenance_wait();
    }
    let gov = Arc::new(RunGov { task_minutes: rules.task_minutes, group: rules.group.or(group), ..gov });
    Ok(Prepared {
        provider: chosen.provider,
        model: chosen.model,
        api_key: chosen.secret,
        base_url: chosen.base_url,
        custom_endpoint: chosen.custom_endpoint,
        key_id: chosen.key_id,
        gov: Some(gov),
        policy_version: Some(rules.version),
        wait,
    })
}

/// Why a new task waits while planned maintenance is on.
fn maintenance_wait() -> Option<String> {
    super::maintenance::until().map(|end| format!("Planned maintenance until {}. This task starts when it ends.", super::maintenance::end_words(end)))
}

// ---------------------------------------------------------------------------
// The line of waiting runs
// ---------------------------------------------------------------------------

static WAKE: LazyLock<Notify> = LazyLock::new(Notify::new);

/// Groups whose runs ended since the line last looked (workspace, group).
static ENDED: LazyLock<Mutex<Vec<(Uuid, Uuid)>>> = LazyLock::new(|| Mutex::new(Vec::new()));

/// A run ended or a limit changed: look at the line now.
pub fn slot_freed() {
    WAKE.notify_one();
}

/// A run ended: look at the line, and check its group's hours against the
/// budget (the alert goes out once per group, month and threshold).
pub fn run_ended(metered: Option<(Uuid, Uuid)>) {
    if let Some(m) = metered {
        let mut l = ENDED.lock().expect("ended lock");
        if !l.contains(&m) {
            l.push(m);
        }
    }
    WAKE.notify_one();
}

async fn meter_ended(state: &AppState) {
    let ended = std::mem::take(&mut *ENDED.lock().expect("ended lock"));
    for (ws, group) in ended {
        if let Err(err) = super::billing::after_run(state, ws, group).await {
            tracing::warn!(%ws, %group, "budget alert check failed: {err}");
        }
    }
}

/// Starts waiting runs the gate now lets through, oldest first.
pub async fn dispatch(state: &AppState) -> AppResult<usize> {
    let rows = sqlx::query("select id, user_id, queued_request from runs where wait_reason is not null and status = 'queued' order by created_at limit 50")
        .fetch_all(&state.db)
        .await?;
    let mut started = 0;
    let stopping = || crate::agent::runner::DRAINING.load(std::sync::atomic::Ordering::SeqCst);
    for r in rows {
        // The next server starts them; a restart is no reason to lose one.
        if stopping() {
            break;
        }
        let id: Uuid = r.try_get("id")?;
        let user: Uuid = r.try_get("user_id")?;
        let req: Option<serde_json::Value> = r.try_get("queued_request")?;
        let Some(payload) = req.and_then(|v| serde_json::from_value(v).ok()) else {
            fail(state, id, "the waiting task's request couldn't be read").await?;
            continue;
        };
        let auth = Authed { user_id: user, session_id: None };
        match super::agent::start_run(state, &auth, payload, None, Some(id)).await {
            Ok(res) if res.status == "running" => started += 1,
            Ok(_) => {}
            // Stopping, or the database is briefly away: it stays in line.
            Err(_) if stopping() => break,
            Err(super::error::AppError::Sqlx(e @ (sqlx::Error::Io(_) | sqlx::Error::PoolTimedOut))) => return Err(e.into()),
            Err(e) => fail(state, id, &e.to_string()).await?,
        }
    }
    Ok(started)
}

async fn fail(state: &AppState, id: Uuid, why: &str) -> AppResult<()> {
    sqlx::query("update runs set status = 'failed', wait_reason = null, last_error = $2, completed_at = now(), updated_at = now() where id = $1 and wait_reason is not null")
        .bind(id)
        .bind(why)
        .execute(&state.db)
        .await?;
    Ok(())
}

pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        loop {
            let _ = tokio::time::timeout(Duration::from_secs(2), WAKE.notified()).await;
            meter_ended(&state).await;
            if let Err(err) = dispatch(&state).await {
                tracing::warn!("starting waiting runs failed: {err}");
            }
        }
    });
}

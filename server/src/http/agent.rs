//! HTTP routes for the coding agent.
//!
//!   POST /agent/runs          → create+spawn a run
//!   GET  /agent/runs/:id/sse  → SSE stream (replay-then-tail)
//!   POST /agent/runs/:id/cancel → request cancellation
//!
//! Auth: same JWT cookie/bearer as the rest of the API.

use std::convert::Infallible;
use std::path::PathBuf;
use std::time::Duration;

use axum::{
    Json,
    extract::{Path, Query, State},
    http::HeaderMap,
    response::{
        IntoResponse, Response,
        sse::{Event, KeepAlive, Sse},
    },
};
use chrono::Utc;
use futures::stream::{self, Stream, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use serde_json::json;
use uuid::Uuid;

use super::audit::{self, Audit};
use crate::agent::ours;
use crate::{
    agent::{
        runner::{self, RunnerSpec},
        tools::Workspace,
        types::{RunRequest, RunStatus},
    },
    http::error::{AppError, AppResult},
    state::AppState,
};

#[derive(Serialize, Debug)]
pub struct CreateRunResponse {
    pub run_id: Uuid,
    pub conversation_id: Uuid,
    pub status: &'static str,
    pub model: String,
}

pub async fn create_run(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<RunRequest>,
) -> AppResult<Json<CreateRunResponse>> {
    let auth = require_user(&state, &headers).await?;
    Ok(Json(start_run(&state, &auth, payload, Some(&headers), None).await?))
}

/// Starts a run, or puts it in line when the workspace's limits say it
/// has to wait (`queued`: the waiting run the line is starting now).
pub(crate) async fn start_run(
    state: &AppState,
    auth: &super::perm::Authed,
    payload: RunRequest,
    headers: Option<&HeaderMap>,
    queued: Option<Uuid>,
) -> AppResult<CreateRunResponse> {
    let state = state.clone();
    let user_id = auth.user_id;
    let no_headers = HeaderMap::new();
    let headers = headers.unwrap_or(&no_headers);

    let model_full = payload
        .model
        .clone()
        .or_else(|| ours::default_for(super::plans::Plan::Free))
        .unwrap_or_else(|| state.config.default_agent_model.clone());

    // Split "provider/model-id" → (provider, model_id_only).
    // If there's no slash the entire string is treated as an OpenAI model.
    let (provider, model_id) = if let Some(slash) = model_full.find('/') {
        let p = model_full[..slash].to_owned();
        let m = model_full[slash + 1..].to_owned();
        (p, m)
    } else {
        ("openai".to_owned(), model_full.clone())
    };

    // The person's own key (or the server's); company keys are weighed later.
    let access = provider_access(&state, user_id, &provider).await?;

    if runner::DRAINING.load(std::sync::atomic::Ordering::SeqCst) {
        return Err(AppError::ServiceUnavailable(
            "The server is restarting for an update. Try again in a minute.".into(),
        ));
    }
    let prompt = payload.prompt.trim();
    if prompt.is_empty() {
        return Err(AppError::BadRequest("prompt is required".into()));
    }
    super::support::refuse_if_suspended(&state, user_id).await?;
    // An owner paused every agent, or the workspace is being deleted.
    super::workspace_danger::refuse_if_paused(&state, user_id, payload.conversation_id).await?;
    let channel = payload
        .channel
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("coding");

    let new_repo = match payload.repo.as_deref().map(str::trim).filter(|r| !r.is_empty()) {
        Some(r) if valid_repo(r) => Some(r.to_owned()),
        Some(_) => return Err(AppError::BadRequest("repo must look like owner/name".into())),
        None => None,
    };
    let mut also: Vec<String> = Vec::new();
    for r in payload.also_repos.iter().map(|r| r.trim()).filter(|r| !r.is_empty()) {
        if !valid_repo(r) {
            return Err(AppError::BadRequest("each repository must look like owner/name".into()));
        }
        if !also.iter().chain(&new_repo).any(|o| o.eq_ignore_ascii_case(r)) {
            also.push(r.to_owned());
        }
    }
    if new_repo.is_none() && !also.is_empty() {
        return Err(AppError::BadRequest("pick the repository the task works on first".into()));
    }
    if also.len() > crate::agent::also::MOST {
        return Err(AppError::BadRequest(format!("a task can have up to {} repositories", crate::agent::also::MOST + 1)));
    }
    let branch = match payload.branch.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
        Some(b) if crate::agent::publish::valid_branch(b) => Some(b.to_owned()),
        Some(_) => return Err(AppError::BadRequest("invalid branch name".into())),
        None => None,
    };
    let work_branch = match payload.work_branch.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
        Some(b) if crate::agent::publish::valid_branch(b) => Some(b.to_owned()),
        Some(_) => return Err(AppError::BadRequest("invalid branch name".into())),
        None => None,
    };

    // Naming the branch the work starts from means working on it.
    let work_branch = work_branch.filter(|w| Some(w) != branch.as_ref());

    // Who starts the run, in which workspace: the task's, or the current one.
    let run_member: Option<super::perm::Member>;
    let (conversation_id, repo, branch, work_branch) = match payload.conversation_id {
        Some(id) => {
            // verify the user owns it, and update the title to the first prompt
            // if it still has the default "New Chat" title (front-end creates
            // the conversation document before sending the first message).
            let task = super::perm::task(&state, auth, id, super::perm::TaskAccess::Write).await?;
            let row = sqlx::query("select user_id, title, repo, branch, work_branch from conversations where id = $1")
                .bind(id)
                .fetch_optional(&state.db)
                .await?;
            run_member = Some(task.member);
            match row {
                Some(r) => {
                    use sqlx::Row;
                    let current_title: String = r.try_get("title")?;
                    if current_title == "New Chat" {
                        sqlx::query(
                            "update conversations set title = $2, updated_at = now() where id = $1",
                        )
                        .bind(id)
                        .bind(truncate_title(prompt))
                        .execute(&state.db)
                        .await?;
                    }
                    // A conversation keeps the repo and branches it started with.
                    let repo: Option<String> = r.try_get("repo")?;
                    let saved_branch: Option<String> = r.try_get("branch")?;
                    let saved_work: Option<String> = r.try_get("work_branch")?;
                    (id, repo, saved_branch, saved_work)
                }
                None => return Err(AppError::BadRequest("unknown conversation".into())),
            }
        }
        None => {
            let member = super::perm::current(&state, auth).await?;
            member.require(super::perm::Perm::TaskStart)?;
            for r in new_repo.iter().chain(&also) {
                super::perm::repo_allowed(&state, &member, r).await?;
            }
            let ws_id = member.workspace_id;
            if provider == ours::NAME {
                ours_open(&state, ws_id, &model_id).await?;
            }
            run_member = Some(member);
            let id = Uuid::now_v7();
            // No branch picked: the default one, which the picker showed. A
            // name for a new branch that is on GitHub already means that
            // branch, not another with the same name.
            let (branch, work_branch) = match &new_repo {
                Some(r) => {
                    let branch = branch.or_else(|| super::repo_list::default_branch(user_id, r));
                    match work_branch {
                        Some(w) if on_github(&state, user_id, r, &w).await => (Some(w), None),
                        w => (branch, w),
                    }
                }
                None => (None, None),
            };
            sqlx::query(
                "insert into conversations (id, user_id, title, channel, repo, branch, work_branch, workspace_id) values ($1, $2, $3, $4, $5, $6, $7, $8)",
            )
            .bind(id)
            .bind(user_id)
            .bind(truncate_title(payload.earlier.iter().find(|m| m.role == "user").map_or(prompt, |m| m.text.trim())))
            .bind(channel)
            .bind(new_repo.as_deref())
            .bind(branch.as_deref())
            .bind(work_branch.as_deref())
            .bind(ws_id)
            .execute(&state.db)
            .await?;
            crate::agent::also::keep(&state.db, id, &also).await?;
            (id, new_repo, branch, work_branch)
        }
    };

    let member = run_member.ok_or_else(|| AppError::Internal("run has no workspace".into()))?;
    member.require(super::perm::Perm::TaskStart)?;
    // The agent only opens repositories the starter's groups allow.
    let allowed_repos = super::perm::allowed_repos(&state, &member).await?;
    if let Some(r) = &repo {
        if !super::perm::repo_in(&allowed_repos, r) {
            return Err(AppError::Forbidden(format!("none of your groups can open {r}; an admin can add it to one")));
        }
        for a in crate::agent::also::of(&state.db, conversation_id).await? {
            if !super::perm::repo_in(&allowed_repos, &a.repo) {
                return Err(AppError::Forbidden(format!("none of your groups can open {}; an admin can add it to one", a.repo)));
            }
        }
    }
    // Who works it: the main agent, or the workspace's own agent the person
    // @mentioned. An unattended run (the benchmark) takes no workspace rules
    // that would stop it to ask.
    let mention = payload.agent.as_deref().map(str::trim).filter(|a| !a.is_empty());
    let team = match payload.solo {
        Some(true) if mention.is_none() => None,
        // Drawing screens follows the design's own rules.
        _ if mention.is_none() && payload.design.as_ref().is_some_and(|d| d.solo()) => None,
        _ => Some(super::team::config(&state, member.workspace_id, user_id).await?),
    };
    let agent = match mention {
        Some(who) => Some(team.as_ref().and_then(|t| t.agent(who)).cloned().ok_or_else(|| AppError::BadRequest(format!("this workspace has no agent called {who}")))?),
        None => None,
    };
    // An agent with its own route thinks with it.
    let (provider, model_id, access, reasoning_level) = match agent.as_ref().and_then(|a| team.as_ref()?.routes.get(&a.key)) {
        Some(r) => (r.provider.clone(), r.model.clone(), Some((r.api_key.clone(), r.base_url.clone(), r.custom_endpoint)), r.reasoning.clone().or(payload.reasoning_level.clone())),
        None => {
            let effort = agent.as_ref().and_then(|a| team.as_ref()?.efforts.get(&a.key).cloned());
            (provider, model_id, access, payload.reasoning_level.clone().or(effort))
        }
    };
    let team = team.map(std::sync::Arc::new);
    // A provider with a model per effort tier: low effort runs on its Fast model.
    let model_id = match reasoning_level.as_deref() {
        Some("low" | "minimal" | "fast") => {
            let fast: Option<String> = sqlx::query_scalar("select tier_models->>'fast' from provider_profiles where user_id = $1 and provider = $2")
                .bind(user_id)
                .bind(&provider)
                .fetch_optional(&state.db)
                .await?
                .flatten();
            fast.filter(|m| !m.is_empty()).unwrap_or(model_id)
        }
        _ => model_id,
    };

    if provider == ours::NAME {
        ours_open(&state, member.workspace_id, &model_id).await?;
    }

    // Policies, the company relay and the group's budget: which key it
    // thinks with, and whether it starts now or waits in line.
    let queued_at: Option<chrono::DateTime<Utc>> = match queued {
        Some(id) => sqlx::query_scalar("select created_at from runs where id = $1").bind(id).fetch_optional(&state.db).await?,
        None => None,
    };
    let gate = super::run_gate::prepare(&state, &member, conversation_id, repo.as_deref(), &provider, &model_id, access, work_branch.as_deref(), queued_at.unwrap_or_else(Utc::now)).await?;
    let (provider, model_id, api_key, base_url, custom_endpoint) = (gate.provider.clone(), gate.model.clone(), gate.api_key.clone(), gate.base_url.clone(), gate.custom_endpoint);

    let run_id = queued.unwrap_or_else(Uuid::now_v7);
    let run_metadata = build_run_metadata(&payload);
    if queued.is_none() {
        sqlx::query(
            "insert into runs (id, conversation_id, user_id, status, model, parent_run_id, parent_request_id, parent_tool_call_id, metadata, workspace_id, agent_role, agent_key, reasoning_level, policy_version, company_key_id, wait_reason, queued_request) values ($1, $2, $3, 'queued', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)",
        )
        .bind(run_id)
        .bind(conversation_id)
        .bind(user_id)
        .bind(format!("{provider}/{model_id}"))
        .bind(payload.parent_run_id)
        .bind(payload.parent_request_id.as_deref())
        .bind(payload.parent_tool_call_id.as_deref())
        .bind(run_metadata)
        .bind(member.workspace_id)
        .bind(agent.as_ref().map(|a| a.role.as_str()))
        .bind(agent.as_ref().map(|a| a.key.as_str()))
        .bind(reasoning_level.as_deref())
        .bind(gate.policy_version)
        .bind(gate.key_id)
        .bind(gate.wait.as_deref())
        .bind(gate.wait.as_ref().map(|_| serde_json::to_value(RunRequest { conversation_id: Some(conversation_id), ..payload.clone() }).unwrap_or_default()))
        .execute(&state.db)
        .await?;
        // What was said elsewhere stands before the task's first run.
        for (n, m) in payload.earlier.iter().rev().enumerate() {
            sqlx::query("insert into messages (id, conversation_id, user_id, role, content, parts, created_at) select $1, $2, $3, $4, $5, $6, created_at - ($7 * interval '1 millisecond') from runs where id = $8")
                .bind(Uuid::now_v7())
                .bind(conversation_id)
                .bind((m.role == "user").then_some(user_id))
                .bind(&m.role)
                .bind(&m.text)
                .bind(json!([{ "type": "text-delta", "text": m.text }, { "type": "text-end", "text": "" }]))
                .bind(n as f64 + 1.0)
                .bind(run_id)
                .execute(&state.db)
                .await?;
        }
        // persist the initial user message (including any attachments so
        // follow-up turns and reloads preserve images/sketches/files)
        let mut user_parts = vec![
            json!({ "type": "text-delta", "text": prompt }),
            json!({ "type": "text-end", "text": "" }),
        ];
        if let Some(atts) = &payload.attachments {
            for att in atts {
                user_parts.push(json!({
                    "type": "attachment",
                    "url": att.url,
                    "mimeType": att.mime_type,
                    "name": att.name,
                }));
            }
        }
        sqlx::query(
            "insert into messages (id, conversation_id, user_id, role, content, parts) values ($1, $2, $3, 'user', $4, $5)",
        )
        .bind(Uuid::now_v7())
        .bind(conversation_id)
        .bind(user_id)
        .bind(prompt)
        .bind(Value::Array(user_parts))
        .execute(&state.db)
        .await?;
    } else {
        sqlx::query("update runs set model = $2, policy_version = $3, company_key_id = $4, wait_reason = $5, queued_request = case when $5::text is null then null else queued_request end, updated_at = now() where id = $1")
            .bind(run_id)
            .bind(format!("{provider}/{model_id}"))
            .bind(gate.policy_version)
            .bind(gate.key_id)
            .bind(gate.wait.as_deref())
            .execute(&state.db)
            .await?;
    }
    if let Some(why) = &gate.wait {
        if queued.is_none() {
            audit::write(&state.db, Audit::person(user_id, "run.queued").workspace(member.workspace_id).target("task", conversation_id, repo.as_deref()).after(json!({ "run": run_id, "why": why })).req(headers)).await?;
            crate::agent::team::set_state(&state.db, conversation_id, "running", Some(why)).await.map_err(|e| AppError::Internal(e.to_string()))?;
        }
        return Ok(CreateRunResponse { run_id, conversation_id, status: RunStatus::Queued.as_str(), model: model_full });
    }
    audit::write(&state.db, Audit::person(user_id, "run.started").workspace(member.workspace_id).target("task", conversation_id, repo.as_deref()).after(json!({ "run": run_id, "model": format!("{provider}/{model_id}"), "policyVersion": gate.policy_version, "key": gate.key_id })).req(headers)).await?;

    // One workspace per conversation, so follow-up messages keep working on
    // the same files and the same repo checkout.
    let workspace_root =
        workspace_path_for(&state, &user_id, &conversation_id, payload.workspace.as_deref())?;
    if repo.is_none() && payload.workspace.is_none() {
        crate::agent::task_files::ensure(&state.db, conversation_id, &workspace_root).await.map_err(|e| AppError::ServiceUnavailable(format!("this task's files: {e}")))?;
    }
    let workspace = Workspace::new(workspace_root)
        .map_err(|e| AppError::ServiceUnavailable(format!("workspace: {e}")))?;
    // A workspace cleaned up after the task closed or went quiet is made
    // again (from a fresh checkout); hours are metered by its machine size.
    sqlx::query("update conversations set workspace_cleaned_at = null where id = $1 and workspace_cleaned_at is not null")
        .bind(conversation_id)
        .execute(&state.db)
        .await?;
    if let Some(r) = repo.as_deref() {
        sqlx::query(
            "update runs set hours_factor = coalesce((select case e.machine_size when 's' then 0.5 when 'l' then 2 else 1 end
                                                         from environments e where e.workspace_id = $2 and e.repo = lower($3)), 1)
              where id = $1",
        )
        .bind(run_id)
        .bind(member.workspace_id)
        .bind(r)
        .execute(&state.db)
        .await?;
    }

    // Best-effort GitHub token lookup. If the user hasn't connected GitHub
    // we leave it None and the GitHub tools return a clear error to the model.
    // Through the GitHub App the token reaches only the task's repository.
    let github_token: Option<String> = match match repo.as_deref() {
        Some(r) => super::github_app::token_for_repo(&state, user_id, r).await,
        None => super::github_app::token_for_user(&state, user_id).await,
    } {
        Ok(token) => token,
        Err(err) => {
            tracing::warn!(user_id = %user_id, error = %err, "github token unavailable for run");
            None
        }
    };

    // spawn() registers the run itself and unregisters it when it ends.
    runner::spawn(RunnerSpec {
        run_id,
        user_id,
        conversation_id,
        provider: provider.clone(),
        model: model_id,
        openai_api_key: api_key,
        base_url,
        custom_endpoint,
        workspace,
        github_token,
        initial_user_message: prompt.to_owned(),
        initial_user_attachments: payload.attachments.clone().unwrap_or_default(),
        db: state.db.clone(),
        // Child runs (spawned via subagent tool) get an isolated, tighter
        // step budget so a runaway subagent can't exhaust the parent
        // agent's quota or loop indefinitely.
        max_steps: if payload.parent_run_id.is_some() {
            runner::default_subagent_max_steps()
        } else {
            runner::default_max_steps()
        },
        channel: channel.to_owned(),
        reasoning_level,
        agents: state.agents.clone(),
        instructions: super::settings::load_instructions(&state.db, user_id).await,
        repo,
        branch,
        work_branch,
        allowed_repos,
        workspace_id: Some(member.workspace_id),
        agent,
        plan_only: payload.plan_only == Some(true),
        team,
        brief: None,
        parent_run_id: None,
        gov: gate.gov,
        design: payload.design.clone(),
        baseline: payload.variant.as_deref() == Some("baseline"),
    });

    Ok(CreateRunResponse {
        run_id,
        conversation_id,
        status: RunStatus::Running.as_str(),
        model: model_full,
    })
}

/// Refuses a lovecode model the plan doesn't have, or has used up.
async fn ours_open(state: &AppState, ws: Uuid, slug: &str) -> AppResult<()> {
    match ours::refuses(&state.db, Some(ws), slug, ours::Room::New).await {
        Ok(None) => Ok(()),
        Ok(Some(why)) => Err(AppError::Detail(axum::http::StatusCode::PAYMENT_REQUIRED, "model_limit", why, json!({}))),
        Err(e) => Err(AppError::Internal(format!("{e:#}"))),
    }
}

/// The key, base URL and whether it is the person's own endpoint, for one
/// provider: their saved key, or the server's own OpenAI key for OpenAI.
pub(crate) async fn provider_access(state: &AppState, user_id: Uuid, provider: &str) -> AppResult<Option<(String, String, bool)>> {
    use sqlx::Row;
    // lovecode's own models: the gateway puts the key in as a request leaves.
    if provider == crate::agent::ours::NAME {
        return Ok(Some((String::new(), String::new(), false)));
    }
    let row = sqlx::query("select api_key_ciphertext, base_url from provider_profiles where user_id = $1 and provider = $2")
        .bind(user_id)
        .bind(provider)
        .fetch_optional(&state.db)
        .await?;
    // The server's own OpenAI key is only ever sent to OpenAI. Falling
    // back to it for other providers would hand it to a third party.
    let server_key = (provider == "openai").then(|| state.config.openai_api_key.clone()).flatten();
    let user_key = match &row {
        Some(r) => r
            .try_get::<Option<String>, _>("api_key_ciphertext")?
            .filter(|k| !k.is_empty())
            .map(|k| super::settings::open_key(&k))
            .transpose()?,
        None => None,
    };
    let custom_base = row
        .as_ref()
        .and_then(|r| r.try_get::<Option<String>, _>("base_url").ok().flatten())
        .filter(|u| !u.is_empty());
    let Some(key) = user_key.or(server_key) else { return Ok(None) };
    Ok(Some(match custom_base {
        Some(url) => {
            super::settings::check_custom_endpoint(&url).await?;
            (key, url, true)
        }
        None => (key, provider_base_url(provider), false),
    }))
}

/// Base URL for a provider. `LOVECODE_<PROVIDER>_BASE_URL` (for example
/// `LOVECODE_DEEPSEEK_BASE_URL`) overrides the default, which is useful for a
/// self-hosted gateway or a local mock when benchmarking.
pub(crate) fn provider_base_url(provider: &str) -> String {
    let key = format!("LOVECODE_{}_BASE_URL", provider.to_ascii_uppercase());
    if let Ok(url) = std::env::var(&key) {
        if !url.is_empty() {
            return url;
        }
    }
    default_provider_base_url(provider).to_owned()
}

fn default_provider_base_url(provider: &str) -> &'static str {
    match provider {
        "openrouter" => "https://openrouter.ai/api/v1",
        "groq" => "https://api.groq.com/openai/v1",
        "deepseek" => "https://api.deepseek.com/v1",
        "xai" => "https://api.x.ai/v1",
        "mistral" => "https://api.mistral.ai/v1",
        "github" => "https://models.inference.ai.azure.com",
        "minimax" => "https://api.minimax.io/v1",
        "anthropic" => "https://api.anthropic.com/v1",
        "qwen" => "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
        "cohere" => "https://api.cohere.ai/compatibility/v1",
        "fireworks" => "https://api.fireworks.ai/inference/v1",
        "perplexity" => "https://api.perplexity.ai",
        "together" => "https://api.together.xyz/v1",
        "nebius" => "https://api.studio.nebius.com/v1",
        "akash" => "https://chatapi.akash.network/api/v1",
        "google" => "https://generativelanguage.googleapis.com/v1beta/openai",
        _ => "https://api.openai.com/v1",
    }
}

#[derive(Deserialize, Default)]
pub struct SseQuery {
    #[serde(default)]
    last_seq: Option<i64>,
    /// The public API's event names (agent.message, test.run, task.status).
    #[serde(skip)]
    names: bool,
}

impl SseQuery {
    /// The public API's stream: named events.
    pub fn named(last_seq: Option<i64>) -> Self {
        SseQuery { last_seq, names: true }
    }
}

/// The public API's name for an event.
fn api_name(frame: &Value) -> &'static str {
    let ty = frame.get("type").and_then(Value::as_str).unwrap_or("");
    let tool = frame.pointer("/data/toolName").or_else(|| frame.pointer("/data/name")).and_then(Value::as_str).unwrap_or("");
    match ty {
        "text-delta" | "text-end" => "agent.message",
        t if t.starts_with("tool-call") && tool.to_ascii_lowercase().contains("test") => "test.run",
        "progress" | "message-end" | "run-completed" | "run-failed" | "run-cancelled" | "warning" => "task.status",
        _ => "agent.event",
    }
}

pub async fn sse_run(
    State(state): State<AppState>,
    Path(run_id): Path<Uuid>,
    Query(query): Query<SseQuery>,
    headers: HeaderMap,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, Response> {
    let auth = match require_user(&state, &headers).await {
        Ok(a) => a,
        Err(err) => return Err(err.into_response()),
    };

    let owner_check = sqlx::query("select conversation_id, status from runs where id = $1")
        .bind(run_id)
        .fetch_optional(&state.db)
        .await
        .map_err(|e| AppError::from(e).into_response())?;

    let (conversation, status): (Uuid, String) = match owner_check {
        Some(row) => {
            use sqlx::Row;
            (
                row.try_get("conversation_id")
                    .map_err(|e| AppError::from(e).into_response())?,
                row.try_get("status")
                    .map_err(|e| AppError::from(e).into_response())?,
            )
        }
        None => return Err(AppError::BadRequest("unknown run".into()).into_response()),
    };
    // Anyone who may read the task may watch its run.
    if let Err(err) = super::perm::task(&state, &auth, conversation, super::perm::TaskAccess::Read).await {
        return Err(err.into_response());
    }

    // Resuming: `?last_seq=` or the standard Last-Event-ID header an
    // EventSource sends when it reconnects.
    let since = query
        .last_seq
        .or_else(|| headers.get("last-event-id").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse().ok()))
        .unwrap_or(0);
    // Subscribe before reading history so no event can fall in the gap
    // between the two; live events already in the replay are skipped by
    // sequence number below.
    let live = state.agents.get(&run_id);
    let receiver = live.as_ref().map(|handle| handle.subscribe());
    let replay = match &live {
        Some(handle) => handle.replay_since(&state.db, since).await,
        None => runner::load_events_since(&state.db, run_id, since).await,
    }
    .map_err(|e| AppError::ServiceUnavailable(format!("load events: {e}")).into_response())?;
    let last_replayed = replay.last().map(|e| e.sequence).unwrap_or(since);
    let replay_finished = replay.iter().any(|e| is_terminal_frame(&e.frame));
    let is_terminal = matches!(status.as_str(), "completed" | "failed" | "cancelled");

    let names = query.names;
    let replay_stream = stream::iter(replay.into_iter().map(move |event| Ok(to_sse_event(event, names))));
    let done = || {
        stream::iter(std::iter::once(Ok(Event::default()
            .event("done")
            .data("{\"type\":\"done\"}"))))
    };

    let combined: futures::stream::BoxStream<'static, Result<Event, Infallible>> =
        match receiver {
            // Still running: replay, then tail live events until a terminal
            // frame, then close with `done` so the client gets EOF promptly.
            Some(receiver) if !replay_finished => {
                let mut stopped = false;
                let live = tokio_stream::wrappers::BroadcastStream::new(receiver)
                    .filter_map(move |item| async move {
                        item.ok().filter(|event| event.sequence > last_replayed)
                    })
                    .take_while(move |event| {
                        if stopped {
                            return futures::future::ready(false);
                        }
                        stopped = is_terminal_frame(&event.frame);
                        futures::future::ready(true)
                    })
                    .map(move |event| Ok::<_, Infallible>(to_sse_event(event, names)));
                replay_stream.chain(live).chain(done()).boxed()
            }
            // Finished (or finished between the status read and the replay).
            _ if replay_finished || is_terminal => replay_stream.chain(done()).boxed(),
            // Not live and not marked finished: the run's process is gone
            // (startup recovery closes these). End the stream anyway.
            _ => replay_stream.chain(done()).boxed(),
        };

    Ok(Sse::new(combined).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(15))
            .text("ping"),
    ))
}

pub async fn cancel_run(
    State(state): State<AppState>,
    Path(run_id): Path<Uuid>,
    headers: HeaderMap,
) -> AppResult<Json<serde_json::Value>> {
    let auth = require_user(&state, &headers).await?;

    let row = sqlx::query("select conversation_id from runs where id = $1")
        .bind(run_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such run".into()))?;
    use sqlx::Row;
    let conversation: Uuid = row.try_get("conversation_id")?;
    // Its starter, an admin, or someone who may stop tasks in their groups.
    let task = super::perm::task(&state, &auth, conversation, super::perm::TaskAccess::Stop).await?;

    // Signal cooperative cancellation; the runner task flushes final events and
    // removes itself from `state.agents` once finished so reconnecting SSE
    // clients don't miss cleanup frames.
    if let Some(handle) = state.agents.get(&run_id) {
        handle.cancel();
    }

    sqlx::query(
        "update runs set status = 'cancelled', completed_at = $2, updated_at = now()
         where id = $1 and status in ('queued','running','paused')",
    )
    .bind(run_id)
    .bind(Utc::now())
    .execute(&state.db)
    .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "run.cancelled").workspace(task.workspace_id).target("task", conversation, None).after(json!({ "run": run_id, "startedBy": task.owner_id })).req(&headers)).await?;

    Ok(Json(json!({ "ok": true })))
}

fn is_terminal_frame(frame: &Value) -> bool {
    matches!(
        frame.get("type").and_then(Value::as_str),
        Some("message-end" | "run-completed" | "run-failed" | "run-cancelled")
    )
}

fn to_sse_event(event: crate::agent::types::AgentEvent, names: bool) -> Event {
    let e = Event::default().id(event.sequence.to_string());
    let e = if names { e.event(api_name(&event.frame)) } else { e };
    e.data(event.frame.to_string())
}

fn truncate_title(text: &str) -> String {
    let title = title_from_prompt(text, 80);
    if title.is_empty() {
        "New Chat".to_owned()
    } else {
        title
    }
}

fn title_from_prompt(text: &str, max_chars: usize) -> String {
    let cleaned = text
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or(text)
        .trim()
        .trim_start_matches('#')
        .trim_start_matches('>')
        .trim_start_matches('-')
        .trim_start_matches('*')
        .trim_matches(|c| matches!(c, '"' | '\'' | '`'))
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");

    if cleaned.chars().count() <= max_chars {
        cleaned
    } else {
        let prefix: String = cleaned.chars().take(max_chars).collect();
        match prefix.rfind(' ') {
            Some(idx) if idx > 0 => format!("{}...", prefix[..idx].trim_end()),
            _ => format!("{}...", prefix.trim_end()),
        }
    }
}

fn build_run_metadata(payload: &RunRequest) -> Value {
    let mut metadata = payload.metadata.clone().unwrap_or_else(|| json!({}));
    if !metadata.is_object() {
        metadata = json!({ "value": metadata });
    }
    if let Some(object) = metadata.as_object_mut() {
        if let Some(parent_run_id) = payload.parent_run_id {
            object.insert("parentRunId".to_owned(), json!(parent_run_id));
        }
        if let Some(parent_request_id) = payload.parent_request_id.as_deref() {
            object.insert("parentRequestId".to_owned(), json!(parent_request_id));
        }
        if let Some(parent_tool_call_id) = payload.parent_tool_call_id.as_deref() {
            object.insert("parentToolCallId".to_owned(), json!(parent_tool_call_id));
        }
    }
    metadata
}

/// `owner/name` as GitHub allows it: letters, digits, `-`, `_` and `.`.
pub(crate) fn valid_repo(repo: &str) -> bool {
    let mut parts = repo.split('/');
    let ok = |p: &str| {
        !p.is_empty()
            && p.len() <= 100
            && !p.starts_with('.')
            && p.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    matches!((parts.next(), parts.next(), parts.next()), (Some(o), Some(n), None) if ok(o) && ok(n))
}

/// Whether a repository has this branch on GitHub. When GitHub doesn't
/// answer, no: the push looks again, and never writes to somebody else's.
async fn on_github(state: &AppState, user: Uuid, repo: &str, branch: &str) -> bool {
    let (Ok(Some(token)), Some((owner, name))) = (super::github_app::token_for_repo(state, user, repo).await, repo.split_once('/')) else { return false };
    let ask = crate::agent::github::branch_sha(crate::agent::net_guard::client(), &token, owner, name, branch);
    matches!(tokio::time::timeout(std::time::Duration::from_secs(5), ask).await, Ok(Ok(Some(_))))
}

pub(crate) fn workspace_path_for(
    state: &AppState,
    user_id: &Uuid,
    conversation_id: &Uuid,
    override_path: Option<&str>,
) -> AppResult<PathBuf> {
    // Workspaces always live under the configured root, one folder per
    // user. A client-chosen path is only accepted as a simple folder name
    // inside that user's area, never as an absolute path, so one user can't
    // point a run at the server's files or another user's workspace.
    let user_root = state.config.workspace_root.join(user_id.to_string());
    if let Some(custom) = override_path {
        let name = custom.trim();
        let valid = !name.is_empty()
            && name.len() <= 64
            && name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'));
        if !valid {
            return Err(AppError::BadRequest(
                "workspace must be a folder name (letters, digits, - and _)".into(),
            ));
        }
        return Ok(user_root.join(name));
    }
    Ok(user_root.join(conversation_id.to_string()))
}

async fn require_user(state: &AppState, headers: &HeaderMap) -> AppResult<super::perm::Authed> {
    super::perm::authed(state, headers).await
}

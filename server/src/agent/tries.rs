//! Parallel tries (`try_in_parallel`): for a hard change the agent can have
//! two to four copies of itself work the same brief at once, each in its own
//! copy of the workspace. Each try must run the project's checks after its
//! last edit; the first one whose checks pass wins, its files replace the
//! workspace's, and the others are thrown away.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use serde_json::{Value, json};
use uuid::Uuid;

use super::runner::{self, RunnerSpec};
use super::tools::{AgentContext, Workspace};
use super::events;

const MIN_TRIES: usize = 2;
const MAX_TRIES: usize = 4;

/// What one try came to.
struct Outcome {
    n: usize,
    root: PathBuf,
    run_id: Uuid,
    /// The last command after the last edit exited 0.
    passed: bool,
    edited: bool,
    last_exit: Option<i64>,
    answer: String,
    error: Option<String>,
    took: Duration,
}

pub async fn run(spec: &RunnerSpec, handle: &runner::RunHandle, ctx: &AgentContext, tool_call_id: &str, input: &Value) -> Result<Value> {
    let brief = input.get("brief").and_then(Value::as_str).unwrap_or("").trim().to_owned();
    anyhow::ensure!(!brief.is_empty(), "the brief is required");
    let n = input.get("attempts").and_then(Value::as_u64).unwrap_or(3).clamp(MIN_TRIES as u64, MAX_TRIES as u64) as usize;

    let root = ctx.workspace.root().to_path_buf();
    let mut copies = Vec::with_capacity(n);
    for i in 1..=n {
        let copy = sibling(&root, i);
        let (from, to) = (root.clone(), copy.clone());
        tokio::task::spawn_blocking(move || {
            if to.exists() {
                std::fs::remove_dir_all(&to)?;
            }
            copy_tree(&from, &to)
        })
        .await??;
        let ws = Workspace::new(copy).context("a try's workspace")?;
        ws.set_extra((*ctx.workspace.extra()).clone());
        copies.push(ws);
    }
    handle.emit(&events::progress(&format!("Trying {n} ways at once"))).await?;

    let brief = format!(
        "{brief}\n\nYou are one of {n} tries working this alone, in your own copy of the workspace. Make the change, then run the project's checks with exec after your last edit and fix the code until they pass. Finish with what you changed and what you ran."
    );
    let jobs = copies.into_iter().enumerate().map(|(i, ws)| one(spec, handle, ctx, tool_call_id, i + 1, ws, brief.clone()));
    let mut outcomes = futures::future::join_all(jobs).await.into_iter().collect::<Result<Vec<_>>>()?;

    // The first try to pass wins; with none, the one that at least got its
    // last command to run cleanly, then the first that edited anything.
    outcomes.sort_by_key(|o| (!o.passed, o.error.is_some(), !o.edited, o.took));
    let winner = outcomes.first().map(|o| o.n);
    let picked = outcomes.iter().find(|o| Some(o.n) == winner).filter(|o| o.edited);
    if let Some(w) = picked {
        let (from, to) = (w.root.clone(), root.clone());
        tokio::task::spawn_blocking(move || replace_tree(&from, &to)).await??;
    }
    let report: Vec<Value> = outcomes
        .iter()
        .map(|o| {
            json!({
                "try": o.n,
                "runId": o.run_id,
                "checksPassed": o.passed,
                "edited": o.edited,
                "lastExitCode": o.last_exit,
                "seconds": o.took.as_secs(),
                "error": o.error,
                "answer": o.answer.chars().take(1500).collect::<String>(),
            })
        })
        .collect();
    for o in &outcomes {
        let r = o.root.clone();
        let _ = tokio::task::spawn_blocking(move || std::fs::remove_dir_all(r)).await;
    }
    let note = match picked {
        Some(w) if w.passed => format!("Try {} passed its checks; its files are now in the workspace. Read its answer, check the result once more, then finish.", w.n),
        Some(w) => format!("No try got its checks to pass. Try {}'s files are in the workspace as the closest; find what still fails and fix it.", w.n),
        None => "No try changed any files; the workspace is as it was.".to_owned(),
    };
    handle.emit(&events::progress_done(&note)).await?;
    Ok(json!({ "tries": report, "picked": picked.map(|w| w.n), "note": note }))
}

/// One try: a child run in its own copy, followed to its end.
async fn one(spec: &RunnerSpec, handle: &runner::RunHandle, ctx: &AgentContext, tool_call_id: &str, n: usize, ws: Workspace, brief: String) -> Result<Outcome> {
    let run_id = Uuid::now_v7();
    sqlx::query(
        "insert into runs (id, conversation_id, user_id, status, model, reasoning_level, parent_run_id, parent_tool_call_id, metadata, workspace_id)
         values ($1, $2, $3, 'queued', $4, $5, $6, $7, $8, $9)",
    )
    .bind(run_id)
    .bind(spec.conversation_id)
    .bind(spec.user_id)
    .bind(format!("{}/{}", spec.provider, spec.model))
    .bind(spec.reasoning_level.as_deref())
    .bind(spec.run_id)
    .bind(tool_call_id)
    .bind(json!({ "kind": "try", "try": n, "parentRunId": spec.run_id.to_string() }))
    .bind(spec.workspace_id)
    .execute(&spec.db)
    .await
    .context("a try's run")?;
    let root = ws.root().to_path_buf();
    let child = RunnerSpec {
        run_id,
        user_id: spec.user_id,
        conversation_id: spec.conversation_id,
        provider: spec.provider.clone(),
        model: spec.model.clone(),
        openai_api_key: spec.openai_api_key.clone(),
        base_url: spec.base_url.clone(),
        custom_endpoint: spec.custom_endpoint,
        workspace: ws,
        github_token: ctx.github_token.clone(),
        initial_user_message: brief.clone(),
        initial_user_attachments: Vec::new(),
        db: spec.db.clone(),
        max_steps: runner::default_max_steps(),
        channel: spec.channel.clone(),
        reasoning_level: spec.reasoning_level.clone(),
        agents: spec.agents.clone(),
        instructions: spec.instructions.clone(),
        // A try never publishes: only the winner's files go anywhere, and
        // through the agent that asked for the tries.
        repo: None,
        branch: None,
        work_branch: None,
        allowed_repos: spec.allowed_repos.clone(),
        workspace_id: spec.workspace_id,
        agent: None,
        team: None,
        plan_only: false,
        brief: Some(brief),
        parent_run_id: Some(spec.run_id),
        gov: spec.gov.as_ref().map(|g| Arc::new(g.fork())),
        design: None,
        baseline: spec.baseline,
    };
    let started = Instant::now();
    let (child_handle, mut rx) = runner::spawn_watched(child);
    let (child_cancel, parent_cancel) = (child_handle.cancel.clone(), handle.cancel.clone());
    let link = tokio::spawn(async move {
        parent_cancel.cancelled().await;
        child_cancel.cancel();
    });

    let mut names: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let (mut edited, mut checked_after_edit, mut last_exit) = (false, false, None::<i64>);
    let (mut answer, mut error) = (String::new(), None);
    loop {
        match rx.recv().await {
            Ok(event) => {
                let frame = event.frame;
                let kind = frame.get("type").and_then(Value::as_str).unwrap_or("");
                let data = frame.get("data");
                let call = data.and_then(|d| d.get("toolCallId")).and_then(Value::as_str).unwrap_or("").to_owned();
                match kind {
                    "text-delta" => answer.push_str(data.and_then(|d| d.get("text")).and_then(Value::as_str).unwrap_or("")),
                    "tool-call-start" => {
                        answer.clear();
                        let name = data.and_then(|d| d.get("toolName")).and_then(Value::as_str).unwrap_or("").to_owned();
                        if matches!(name.as_str(), "write_file" | "edit_file" | "apply_patch") {
                            edited = true;
                            checked_after_edit = false;
                            last_exit = None;
                        }
                        names.insert(call, name);
                    }
                    "tool-call-output-available" if names.get(&call).map(String::as_str) == Some("exec") => {
                        let code = data.and_then(|d| d.pointer("/result/exit_code")).and_then(Value::as_i64);
                        checked_after_edit = true;
                        last_exit = code;
                    }
                    "error" => error = data.and_then(|d| d.get("errorText")).and_then(Value::as_str).map(str::to_owned),
                    "message-end" => break,
                    _ => {}
                }
            }
            Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
            Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
        }
    }
    link.abort();
    let _ = handle.emit(&events::progress(&format!("Try {n} finished"))).await;
    Ok(Outcome { n, root, run_id, passed: edited && checked_after_edit && last_exit == Some(0), edited, last_exit, answer: answer.trim().to_owned(), error, took: started.elapsed() })
}

fn sibling(root: &Path, n: usize) -> PathBuf {
    let name = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "ws".into());
    root.with_file_name(format!("{name}-try{n}"))
}

/// Copies a folder: files, folders and links as links (never followed).
fn copy_tree(from: &Path, to: &Path) -> Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let target = to.join(entry.file_name());
        if kind.is_symlink() {
            std::os::unix::fs::symlink(std::fs::read_link(entry.path())?, &target)?;
        } else if kind.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else if kind.is_file() {
            std::fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

/// Makes `to` hold exactly what `from` holds.
fn replace_tree(from: &Path, to: &Path) -> Result<()> {
    for entry in std::fs::read_dir(to)? {
        let entry = entry?;
        if entry.file_type()?.is_dir() {
            std::fs::remove_dir_all(entry.path())?;
        } else {
            std::fs::remove_file(entry.path())?;
        }
    }
    copy_tree(from, to)
}

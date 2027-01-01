//! Who works a task. One agent does, from the first read to the commit.
//! A workspace can add agents of its own (a security check, an
//! accessibility check) on the Agents page: one works a message that
//! @mentions it, or the main agent hands it a part with `hand_off` when the
//! workspace said it joins. Each such agent is its own run (a child of the
//! main one, `runs.parent_run_id`) with its own instructions, tools and
//! model.
//!
//! This module holds the workspace's agents and guards, what each may do,
//! the tools about the task itself (`update_plan`, `ask_user`, `hand_off`,
//! `report_checks`, `read_diff`, `add_review_note`, `submit_review`) and the
//! task's stored state (`conversations.task_state`, plan, checks, review,
//! change totals).

use std::{collections::HashMap, path::Path, sync::LazyLock, time::Duration};

use anyhow::{Context, Result, anyhow, bail};
use dashmap::DashMap;
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use tokio::sync::oneshot;
use uuid::Uuid;

/// The key the main agent's work is stored under.
pub const MAIN: &str = "main";

/// Keys tasks from before stored for the main agent's work, when it was
/// split into parts. No workspace agent may take them.
pub const OLD_KEYS: [&str; 4] = ["P", "C", "T", "R"];

/// The key belongs to the main agent (today's or an old task's).
pub fn is_main(key: &str) -> bool {
    key.is_empty() || key == MAIN || OLD_KEYS.contains(&key)
}

/// An agent the workspace made.
#[derive(Clone, Debug, Serialize)]
pub struct AgentSlot {
    /// Its letter.
    pub key: String,
    /// What it does, and so what it may use: plan, code, test or review.
    pub role: String,
    pub name: String,
    pub tone: String,
    #[serde(skip)]
    pub instructions: String,
    /// When it joins: all, glob or mention.
    #[serde(skip)]
    pub when: String,
    #[serde(skip)]
    pub globs: String,
}

impl AgentSlot {
    /// The tag every event of this agent carries.
    pub fn tag(&self, run_id: Uuid) -> Value {
        json!({ "id": run_id.to_string(), "key": self.key, "role": self.role, "name": self.name, "tone": self.tone })
    }

    /// The main agent may hand it work (else only an @mention reaches it).
    pub fn joins(&self) -> bool {
        matches!(self.when.as_str(), "all" | "glob")
    }
}

/// Where an agent thinks: provider, model and key, and how hard.
#[derive(Clone, Debug)]
pub struct Route {
    pub provider: String,
    pub model: String,
    pub api_key: String,
    pub base_url: String,
    pub custom_endpoint: bool,
    pub reasoning: Option<String>,
}

/// The limits a workspace sets on the main agent. Off until someone turns
/// one on: the agent finishes what it was asked without stopping.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Guards {
    /// Ask a person to approve the plan when the change is over this many lines.
    pub plan_lines: Option<u32>,
    /// Ask before committing a change to more than this many files.
    pub max_files: Option<u32>,
    /// Run the whole test suite, not only tests near the change.
    pub full_suite: bool,
}

/// What a workspace set for its agents, resolved when a run starts.
#[derive(Clone, Debug, Default)]
pub struct TeamConfig {
    /// The workspace's own agents.
    pub agents: Vec<AgentSlot>,
    /// Routes by agent key; an agent without one thinks like the task.
    pub routes: HashMap<String, Route>,
    /// Effort by agent key, for agents that keep the task's model.
    pub efforts: HashMap<String, String>,
    pub guards: Guards,
    /// The workspace's rule for the main agent.
    pub rule: String,
    /// The workspace policy every agent follows.
    pub policy: Vec<String>,
}

impl TeamConfig {
    /// The main agent has someone to hand work to.
    pub fn can_hand_off(&self) -> bool {
        self.agents.iter().any(AgentSlot::joins)
    }

    pub fn agent(&self, who: &str) -> Option<&AgentSlot> {
        let w = who.trim().trim_start_matches('@').to_ascii_lowercase();
        self.agents.iter().find(|a| a.key.eq_ignore_ascii_case(&w) || a.name.eq_ignore_ascii_case(&w) || handle(&a.name) == w)
    }
}

/// The @handle of an agent's name: "Accessibility checker" → accessibility-checker.
pub fn handle(name: &str) -> String {
    let mut out = String::new();
    for c in name.to_ascii_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    out.trim_end_matches('-').to_owned()
}

/// What the workspace adds to the main agent's prompt: its guards, rule,
/// policy, and the agents it can hand work to. Empty when it set nothing,
/// so a plain workspace pays no tokens for it.
pub fn main_prompt(cfg: &TeamConfig) -> String {
    let mut lines: Vec<String> = Vec::new();
    if cfg.guards.full_suite {
        lines.push("Before you finish, run the whole test suite, not only the tests near the change.".into());
    }
    if let Some(n) = cfg.guards.plan_lines {
        lines.push(format!("When a change will be over {n} lines, write the plan with update_plan (with estimated_lines) and get the person's approval with ask_user before you edit."));
    }
    if let Some(n) = cfg.guards.max_files {
        lines.push(format!("Ask the person with ask_user before you commit a change to more than {n} files."));
    }
    if !cfg.rule.trim().is_empty() {
        lines.push(cfg.rule.trim().to_owned());
    }
    lines.extend(cfg.policy.iter().cloned());
    let mut text = String::new();
    if !lines.is_empty() {
        text.push_str("\n\n<workspaceRules>\n");
        for l in &lines {
            text.push_str(&format!("- {l}\n"));
        }
        text.push_str("</workspaceRules>");
    }
    if cfg.can_hand_off() {
        text.push_str("\n\n<agents>\nYou do the work yourself. This workspace also has agents of its own; call hand_off with a clear brief when one joins:\n");
        for a in cfg.agents.iter().filter(|a| a.joins()) {
            let when = if a.when == "all" { "on every change, before you finish".to_owned() } else { format!("when the change touches files matching {}", a.globs) };
            text.push_str(&format!("- {} (key {}): {}, {when}\n", a.name, a.key, does(a)));
        }
        text.push_str("</agents>");
    }
    text
}

/// What the main agent is told when it should only plan.
pub const PLAN_ONLY: &str = "\n\n<planOnly>\nWrite a plan and change nothing. Read the code the task touches, then call update_plan with short steps, each naming the files involved, and reply with the plan, its risks and what you would test.\n</planOnly>";

/// The prompt of an agent the workspace made.
pub fn role_prompt(slot: &AgentSlot, cfg: Option<&TeamConfig>) -> String {
    let work = match slot.role.as_str() {
        "plan" => "Read the task and the code, then call update_plan with short steps, each naming the files involved. You don't edit files.",
        "test" => {
            "Prove the change works and try to break it: run the tests with exec, and write a missing one. After each check call \
             report_checks with the command, the counts and a one-line summary. For each way you try to break the change, call \
             record_break_attempt. When the change is at fault, set hand_back and say exactly what fails."
        }
        "review" => {
            "Call read_diff and read the change with care. For each line that needs a person's eye, call add_review_note with the \
             file, the line in the new file and one or two sentences. Then call submit_review once with your verdict and a short \
             summary. You don't edit files."
        }
        _ => "Make the part of the change you are given with the workspace tools, in small edits that follow the code's style, and run the nearest tests.",
    };
    let mut text = format!("You are {}, a specialist agent in this workspace. {work} End with a short reply: what you did and what you found.", slot.name);
    if !slot.instructions.is_empty() {
        text.push_str(&format!("\n\nYour instructions:\n{}", slot.instructions));
    }
    if let Some(t) = cfg.filter(|t| !t.policy.is_empty()) {
        text.push_str("\n\nWorkspace policy (always follow):\n");
        for p in &t.policy {
            text.push_str(&format!("- {p}\n"));
        }
    }
    text
}

fn does(a: &AgentSlot) -> &'static str {
    match a.role.as_str() {
        "code" => "writes a part of the change",
        "test" => "tests the change",
        "review" => "reads the change and leaves notes",
        _ => "plans",
    }
}

/// The tools an agent may use, from the server's full list. `main` is the
/// main agent; the rest are kinds of agents a workspace makes.
pub fn allowed(role: &str, tool: &str) -> bool {
    const READ: &[&str] = &["read_file", "list_dir", "search", "tool_search", "design_system", "ask_user", "reply_comment"];
    if READ.contains(&tool) {
        return true;
    }
    match role {
        "plan" => {
            matches!(tool, "update_plan" | "web_search" | "web_fetch" | "memory_recall" | "memory_store")
                || (tool.starts_with("github_") && !matches!(tool, "github_create_repo" | "github_rerun_workflow" | "github_run_workflow"))
        }
        "code" => matches!(tool, "write_file" | "edit_file" | "apply_patch" | "exec" | "create_file" | "start_app" | "web_search" | "web_fetch" | "design_canvas"),
        "test" => matches!(
            tool,
            "exec" | "write_file" | "edit_file" | "apply_patch" | "report_checks" | "record_break_attempt" | "spawn_background_task" | "list_background_tasks" | "get_background_task_output" | "kill_background_task"
        ),
        "review" => matches!(tool, "read_diff" | "exec" | "add_review_note" | "submit_review"),
        // The main agent: everything but the tools that report to it. Its
        // own test runs are recorded without a call (agent/checks.rs).
        _ => !matches!(tool, "report_checks" | "record_break_attempt" | "read_diff" | "add_review_note" | "submit_review"),
    }
}

fn def(name: &str, description: &str, parameters: Value) -> Value {
    json!({ "type": "function", "function": { "name": name, "description": description, "parameters": parameters } })
}

/// Definitions of the tools about the task itself.
pub fn tool_definitions() -> Vec<Value> {
    vec![
        def(
            "update_plan",
            "Write or update the plan the person sees live: short steps in order, each with its status.",
            json!({
                "type": "object",
                "properties": {
                    "steps": { "type": "array", "items": { "type": "object", "properties": {
                        "text": { "type": "string" },
                        "status": { "type": "string", "enum": ["pending", "active", "done"] }
                    }, "required": ["text", "status"] } },
                    "estimated_lines": { "type": "integer", "description": "About how many lines the change will add and remove" }
                },
                "required": ["steps"]
            }),
        ),
        def(
            "hand_off",
            "Hand a part of the work to one of the workspace's own agents. It works in its own run and replies with what it did. Several hand_offs in one step run at the same time.",
            json!({
                "type": "object",
                "properties": {
                    "agent": { "type": "string", "description": "The agent's key or name" },
                    "brief": { "type": "string", "description": "What to do, the files involved and anything it must know" }
                },
                "required": ["agent", "brief"]
            }),
        ),
        def(
            "ask_user",
            "Ask the person a question and wait for the answer. Only for a decision that is theirs. Offer two or three short answers when you can.",
            json!({
                "type": "object",
                "properties": {
                    "question": { "type": "string" },
                    "options": { "type": "array", "items": { "type": "string" } },
                    "context": { "type": "array", "items": { "type": "string" }, "description": "One or two short facts that help them answer" }
                },
                "required": ["question"]
            }),
        ),
        def(
            "report_checks",
            "Record the result of a check you ran (tests, build, type check, lint).",
            json!({
                "type": "object",
                "properties": {
                    "command": { "type": "string" },
                    "status": { "type": "string", "enum": ["passed", "failed", "error"] },
                    "passed": { "type": "integer" },
                    "failed": { "type": "integer" },
                    "duration_ms": { "type": "integer" },
                    "summary": { "type": "string" },
                    "output_tail": { "type": "string", "description": "The last lines of output" },
                    "hand_back": { "type": "boolean", "description": "True when the change must be fixed" },
                    "fix": { "type": "string", "description": "When it failed: the one change most likely to fix it, in a sentence (shown to the person as the retry option)" }
                },
                "required": ["command", "status", "summary"]
            }),
        ),
        def(
            "record_break_attempt",
            "Record one way you tried to break the change (an edge case, bad input, a race, a failure path): what you tried, how, the test that covers it, and whether it broke the change.",
            json!({
                "type": "object",
                "properties": {
                    "title": { "type": "string", "description": "What you tried, in a few words, e.g. \"An empty cart at checkout\"" },
                    "how": { "type": "string", "description": "One or two sentences: how you tried it and what happened" },
                    "test_name": { "type": "string", "description": "The test that now covers it, if you wrote or ran one" },
                    "broke": { "type": "boolean", "description": "True when it broke the change" },
                    "fixed": { "type": "boolean", "description": "True when it broke the change and the fix is in" }
                },
                "required": ["title", "how", "broke"]
            }),
        ),
        def(
            "read_diff",
            "Read the task's change: the unified diff against where the work started, and the list of changed files with line counts.",
            json!({ "type": "object", "properties": {} }),
        ),
        def(
            "add_review_note",
            "Leave a note on one line of the diff for the person.",
            json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "line": { "type": "integer", "description": "Line number in the new file (or the old file when side is LEFT)" },
                    "side": { "type": "string", "enum": ["LEFT", "RIGHT"] },
                    "body": { "type": "string" },
                    "severity": { "type": "string", "enum": ["note", "warn", "block"] }
                },
                "required": ["path", "line", "body"]
            }),
        ),
        def(
            "submit_review",
            "Give the review's verdict, summary, the items worth the person's attention and the summary bullets.",
            json!({
                "type": "object",
                "properties": {
                    "verdict": { "type": "string", "enum": ["approve", "changes"] },
                    "summary": { "type": "string" },
                    "attention": { "type": "array", "items": { "type": "object", "properties": {
                        "title": { "type": "string" }, "detail": { "type": "string" },
                        "path": { "type": "string" }, "line": { "type": "integer" }
                    }, "required": ["title"] } },
                    "bullets": { "type": "array", "items": { "type": "string" } }
                },
                "required": ["verdict", "summary"]
            }),
        ),
    ]
}

/// The tools the runner handles itself (they need the run, not only the
/// workspace).
pub fn is_team_tool(name: &str) -> bool {
    matches!(name, "update_plan" | "report_checks" | "record_break_attempt" | "read_diff" | "add_review_note" | "submit_review")
}

// ── Task state ─────────────────────────────────────────────────────────

/// Where a task stands: idle, running, needs_you, ready_for_review,
/// pr_open, merged or closed.
pub async fn set_state(db: &PgPool, conversation: Uuid, state: &str, step: Option<&str>) -> Result<Option<Uuid>> {
    let row = crate::db::patiently("setting a task's state", || async {
        Ok(sqlx::query(
        "update conversations
            set task_state = $2,
                state_changed_at = case when task_state = $2 then state_changed_at else now() end,
                current_step = coalesce($3, current_step),
                updated_at = now()
          where id = $1
      returning workspace_id, state_changed_at = now() as changed, title, repo",
    )
    .bind(conversation)
    .bind(state)
    .bind(step)
    .fetch_optional(db)
    .await?)
    })
    .await?;
    let ws = row.as_ref().and_then(|r| r.try_get::<Option<Uuid>, _>("workspace_id").ok().flatten());
    if let Some(ws) = ws {
        crate::live::publish_task(db, ws, conversation, "task.updated", json!({ "id": conversation, "state": state, "step": step })).await;
        // A real change: outbound webhooks and the automation that started it hear of it.
        if row.as_ref().is_some_and(|r| r.try_get::<Option<bool>, _>("changed").ok().flatten().unwrap_or(false)) {
            let r = row.as_ref().expect("row");
            let data = json!({ "task": conversation, "title": r.try_get::<String, _>("title").unwrap_or_default(), "repo": r.try_get::<Option<String>, _>("repo").ok().flatten(), "state": state });
            match state {
                "running" => crate::http::hooks::emit(db, ws, "task.started", data).await,
                "ready_for_review" => {
                    crate::http::hooks::emit(db, ws, "task.ready_for_review", data).await;
                    crate::notify::queue_review(db, conversation).await;
                }
                _ => {}
            }
            crate::http::automations::task_moved(db, conversation, state).await;
        }
    }
    Ok(ws)
}

/// One agent's state on the task: busy, done or off.
pub async fn set_agent(db: &PgPool, conversation: Uuid, key: &str, state: &str) -> Result<()> {
    let row = sqlx::query(
        "update conversations set team_state = team_state || jsonb_build_object($2::text, $3::text)
          where id = $1 returning workspace_id, team_state",
    )
    .bind(conversation)
    .bind(key)
    .bind(state)
    .fetch_optional(db)
    .await?;
    if let Some(r) = row {
        if let Some(ws) = r.try_get::<Option<Uuid>, _>("workspace_id")? {
            let agents: Value = r.try_get("team_state")?;
            crate::live::publish_task(db, ws, conversation, "task.updated", json!({ "id": conversation, "agents": agents })).await;
        }
    }
    Ok(())
}

/// A new run starts: none of the workspace's agents has joined yet.
pub async fn clear_agents(db: &PgPool, conversation: Uuid) -> Result<()> {
    sqlx::query("update conversations set team_state = '{}'::jsonb where id = $1 and team_state <> '{}'::jsonb").bind(conversation).execute(db).await?;
    Ok(())
}

/// The current step line ("Editing src/a.rs").
pub async fn set_step(db: &PgPool, conversation: Uuid, workspace: Option<Uuid>, line: &str) {
    let line: String = line.chars().take(160).collect();
    let _ = sqlx::query("update conversations set current_step = $2 where id = $1")
        .bind(conversation)
        .bind(&line)
        .execute(db)
        .await;
    if let Some(ws) = workspace {
        crate::live::publish_task(db, ws, conversation, "task.step", json!({ "id": conversation, "step": line })).await;
    }
}

/// The lead run ended: store the change totals and move the task to where
/// it now stands.
pub async fn finish(db: &PgPool, conversation: Uuid, root: &Path, has_repo: bool, ok: bool) -> Result<()> {
    let mut files_changed = 0usize;
    if has_repo && root.join(".git").exists() && super::sandbox::available() {
        if let Ok(files) = diffstat(root).await {
            files_changed = files.len();
            let added: i64 = files.iter().map(|f| f.1).sum();
            let removed: i64 = files.iter().map(|f| f.2).sum();
            let mut top = files.clone();
            top.sort_by_key(|f| std::cmp::Reverse(f.1 + f.2));
            let top: Vec<Value> = top.iter().take(20).map(|f| json!([f.0, f.1, f.2])).collect();
            sqlx::query("update conversations set diff_added = $2, diff_removed = $3, diff_files = $4, changed_files = $5 where id = $1")
                .bind(conversation)
                .bind(added as i32)
                .bind(removed as i32)
                .bind(files_changed as i32)
                .bind(Value::Array(top))
                .execute(db)
                .await?;
        }
    }
    // Nobody is busy any more.
    sqlx::query(
        "update conversations set team_state = coalesce((select jsonb_object_agg(k, case when v = '\"busy\"'::jsonb then '\"done\"'::jsonb else v end)
                                                  from jsonb_each(team_state) as e(k, v)), '{}'::jsonb)
          where id = $1",
    )
    .bind(conversation)
    .execute(db)
    .await?;
    let pr: Option<Option<String>> = sqlx::query_scalar("select pr_state from conversations where id = $1")
        .bind(conversation)
        .fetch_optional(db)
        .await?;
    let state = match pr.flatten().as_deref() {
        Some("open" | "draft") => "pr_open",
        Some("merged") => "merged",
        Some("closed") => "closed",
        _ if ok && files_changed > 0 => "ready_for_review",
        _ => "idle",
    };
    if let Some(ws) = set_state(db, conversation, state, None).await? {
        // Ready for review: the task's owner hears about it in the inbox.
        if state == "ready_for_review" {
            let row = sqlx::query("select user_id, title, repo, checks, review, diff_added, diff_removed, diff_files from conversations where id = $1").bind(conversation).fetch_one(db).await?;
            let owner: Uuid = row.try_get("user_id")?;
            let title: String = row.try_get("title")?;
            let repo: String = row.try_get::<Option<String>, _>("repo")?.map(|r| r.rsplit('/').next().unwrap_or(&r).to_owned()).unwrap_or_default();
            // The facts under the item: tests, a review agent's outcome, the change.
            let checks: Value = row.try_get::<Option<Value>, _>("checks")?.unwrap_or(Value::Null);
            let review: Value = row.try_get::<Option<Value>, _>("review")?.unwrap_or(Value::Null);
            let mut facts: Vec<Value> = Vec::new();
            if let Some(p) = checks.get("passed").and_then(Value::as_i64) {
                let f = checks.get("failed").and_then(Value::as_i64).unwrap_or(0);
                facts.push(if f > 0 { json!({ "text": format!("{} tests, {f} failing", p + f) }) } else { json!({ "ok": format!("{p} tests passed") }) });
            }
            match review.get("verdict").and_then(Value::as_str) {
                Some("approve") => {
                    let n = review.get("attention").and_then(Value::as_array).map(Vec::len).unwrap_or(0);
                    facts.push(json!({ "ok": if n > 0 { format!("Review passed, {n} {}", if n == 1 { "note" } else { "notes" }) } else { "Review passed".to_owned() } }));
                }
                Some(_) => facts.push(json!({ "text": "Review asked for changes" })),
                None => {}
            }
            let files: i32 = row.try_get("diff_files")?;
            facts.push(json!({ "diff": [row.try_get::<i32, _>("diff_added")?, row.try_get::<i32, _>("diff_removed")?], "post": format!(" · {files} {}", if files == 1 { "file" } else { "files" }), "mono": "all" }));
            let open: bool = sqlx::query_scalar("select exists(select 1 from inbox_items where conversation_id = $1 and kind = 'review' and state <> 'done')")
                .bind(conversation)
                .fetch_one(db)
                .await?;
            if !open {
                let id = Uuid::now_v7();
                sqlx::query(
                    "insert into inbox_items (id, workspace_id, user_id, kind, conversation_id, agent_key, body, options, context)
                     values ($1, $2, $3, 'review', $4, 'main', $5, $6, $7)",
                )
                .bind(id)
                .bind(ws)
                .bind(owner)
                .bind(conversation)
                .bind(format!("“{title}” is done. The pull request is ready for you to open."))
                .bind(json!([
                    { "label": "Review changes", "say": null, "to": format!("/review/{conversation}") },
                    { "label": "Open pull request", "say": format!("Opened the pull request on {repo}") },
                ]))
                .bind(json!([{ "facts": facts }]))
                .execute(db)
                .await?;
                crate::live::publish_to(ws, owner, "inbox.created", json!({ "id": id, "userId": owner, "kind": "review" }));
            }
        }
    }
    Ok(())
}

// ── The change ─────────────────────────────────────────────────────────

const DIFF_SCRIPT: &str = "base=$(git config lovecode.base || echo HEAD); base=$(git rev-parse -q --verify \"refs/remotes/origin/$base\" || echo \"$base\"); \
    git -c core.hooksPath=/dev/null -c core.fsmonitor=false diff --no-color --no-ext-diff --no-textconv \"$base\" -- ; \
    printf '\\0'; \
    git -c core.hooksPath=/dev/null -c core.fsmonitor=false diff --numstat --no-ext-diff --no-textconv \"$base\" -- ; \
    printf '\\0'; \
    git -c core.fsmonitor=false ls-files --others --exclude-standard -z";

const MAX_DIFF: usize = 400_000;

/// The diff, its numstat and the new files, read inside the sandbox.
async fn read_change(root: &Path) -> Result<(String, String, Vec<String>)> {
    if !super::sandbox::available() {
        bail!("reading the change needs the sandbox, which this server doesn't have");
    }
    let mut cmd = super::sandbox::shell(DIFF_SCRIPT, root, root);
    cmd.kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_secs(30), cmd.output())
        .await
        .map_err(|_| anyhow!("reading the diff timed out"))??;
    let mut parts = out.stdout.splitn(3, |b| *b == 0);
    let diff = parts.next().unwrap_or_default();
    let numstat = parts.next().unwrap_or_default();
    let rest = parts.next().unwrap_or_default();
    let untracked = rest
        .split(|b| *b == 0)
        .filter(|s| !s.is_empty())
        .take(2000)
        .map(|s| String::from_utf8_lossy(s).into_owned())
        .collect();
    Ok((
        String::from_utf8_lossy(&diff[..diff.len().min(MAX_DIFF)]).into_owned(),
        String::from_utf8_lossy(numstat).into_owned(),
        untracked,
    ))
}

/// Lines in a new file (read on the host; no git).
fn count_lines(root: &Path, rel: &str) -> i64 {
    let Ok(path) = root.join(rel).canonicalize() else { return 0 };
    if !path.starts_with(root.canonicalize().unwrap_or_else(|_| root.to_path_buf())) {
        return 0;
    }
    match std::fs::metadata(&path) {
        Ok(m) if m.is_file() && m.len() <= 2_000_000 => std::fs::read(&path).map(|b| b.iter().filter(|c| **c == b'\n').count() as i64).unwrap_or(0),
        _ => 0,
    }
}

/// Parses `git diff --numstat` (binary files count as 0 lines).
pub fn parse_numstat(text: &str) -> Vec<(String, i64, i64)> {
    text.lines()
        .filter_map(|l| {
            let mut it = l.splitn(3, '\t');
            let a = it.next()?;
            let d = it.next()?;
            let p = it.next()?;
            Some((p.to_owned(), a.parse().unwrap_or(0), d.parse().unwrap_or(0)))
        })
        .collect()
}

/// Every changed file with lines added and removed.
pub async fn diffstat(root: &Path) -> Result<Vec<(String, i64, i64)>> {
    let (_, numstat, untracked) = read_change(root).await?;
    let mut files = parse_numstat(&numstat);
    for f in untracked {
        let n = count_lines(root, &f);
        files.push((f, n, 0));
    }
    Ok(files)
}

// ── Questions to a person ──────────────────────────────────────────────

/// Runs waiting on an answer, by question id. Only the process running the
/// run holds its waiter; an answer for a run that is gone is stored and
/// starts a new run instead (see the respond endpoint).
static WAITING: LazyLock<DashMap<Uuid, oneshot::Sender<String>>> = LazyLock::new(DashMap::new);

/// Longest a run waits for an answer before it gives up.
pub const ANSWER_WAIT: Duration = Duration::from_secs(24 * 3600);

pub fn wait_for(question: Uuid) -> oneshot::Receiver<String> {
    let (tx, rx) = oneshot::channel();
    WAITING.insert(question, tx);
    rx
}

pub fn stop_waiting(question: &Uuid) {
    WAITING.remove(question);
}

/// Hands the answer to the waiting run; false when no run waits for it.
pub fn deliver(question: Uuid, answer: String) -> bool {
    match WAITING.remove(&question) {
        Some((_, tx)) => tx.send(answer).is_ok(),
        None => false,
    }
}

/// Stores a question, and an inbox item for the task's owner. Returns the
/// question's id.
#[allow(clippy::too_many_arguments)]
pub async fn store_question(
    db: &PgPool,
    run_id: Uuid,
    conversation: Uuid,
    workspace: Option<Uuid>,
    owner: Uuid,
    agent_key: &str,
    question: &str,
    options: &[String],
    context: &[String],
) -> Result<Uuid> {
    let id = Uuid::now_v7();
    let ctx: Vec<Value> = if context.is_empty() { vec![] } else { vec![json!({ "facts": context.iter().map(|t| json!({ "text": t })).collect::<Vec<_>>() })] };
    sqlx::query(
        "insert into run_questions (id, run_id, conversation_id, workspace_id, agent_key, question, options, context)
         values ($1, $2, $3, $4, $5, $6, $7, $8)",
    )
    .bind(id)
    .bind(run_id)
    .bind(conversation)
    .bind(workspace)
    .bind(agent_key)
    .bind(question)
    .bind(json!(options))
    .bind(json!(ctx))
    .execute(db)
    .await
    .context("storing the question")?;
    sqlx::query("update runs set status = 'paused', updated_at = now() where id = $1")
        .bind(run_id)
        .execute(db)
        .await?;
    if let Some(ws) = workspace {
        let item = Uuid::now_v7();
        let acts: Vec<Value> = options.iter().map(|o| json!({ "label": o, "say": o })).collect();
        sqlx::query(
            "insert into inbox_items (id, workspace_id, user_id, kind, conversation_id, question_id, agent_key, body, context, options, reply_hint)
             values ($1, $2, $3, 'agent', $4, $5, $6, $7, $8, $9, $10)",
        )
        .bind(item)
        .bind(ws)
        .bind(owner)
        .bind(conversation)
        .bind(id)
        .bind(agent_key)
        .bind(question)
        .bind(json!(ctx))
        .bind(json!(acts))
        .bind("Tell the agent what to do")
        .execute(db)
        .await?;
        crate::live::publish_to(ws, owner, "inbox.created", json!({ "id": item, "userId": owner, "kind": "agent" }));
        crate::live::publish_task(db, ws, conversation, "task.needs_person", json!({ "id": conversation, "agent": agent_key, "question": question, "options": options })).await;
    }
    // Emailed (and pushed) if nobody answers or opens it in a couple of minutes.
    crate::notify::queue_ask(db, id, conversation, owner, workspace).await;
    Ok(id)
}

/// Records an answer once. False when it was already answered.
pub async fn record_answer(db: &PgPool, question: Uuid, answer: &str, by: Option<Uuid>) -> Result<bool> {
    let done = sqlx::query(
        "update run_questions set answer = $2, answered_by = $3, answered_at = now() where id = $1 and answered_at is null",
    )
    .bind(question)
    .bind(answer)
    .bind(by)
    .execute(db)
    .await?
    .rows_affected()
        == 1;
    if done {
        // The inbox item for it is done too.
        let rows = sqlx::query(
            "update inbox_items set state = 'done', answered_with = coalesce(answered_with, $2), answered_at = coalesce(answered_at, now()),
                    delivered_at = now(), updated_at = now()
              where question_id = $1 and state <> 'done' returning id, workspace_id, user_id",
        )
        .bind(question)
        .bind(answer)
        .fetch_all(db)
        .await?;
        for r in rows {
            let ws: Uuid = r.try_get("workspace_id")?;
            let who: Uuid = r.try_get("user_id")?;
            crate::live::publish_to(ws, who, "inbox.resolved", json!({ "id": r.try_get::<Uuid, _>("id")?, "userId": who }));
        }
    }
    Ok(done)
}

// ── The task's own tools ───────────────────────────────────────────────

/// Who is calling a team tool, in which task.
pub struct Caller<'a> {
    pub db: &'a PgPool,
    pub run_id: Uuid,
    pub conversation: Uuid,
    pub workspace: Option<Uuid>,
    pub agent_key: &'a str,
    pub root: &'a Path,
}

fn str_of<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("").trim()
}

/// Runs update_plan, report_checks, read_diff, add_review_note or
/// submit_review. Returns the tool result and the event to stream.
pub async fn dispatch(c: &Caller<'_>, tool: &str, input: &Value) -> Result<(Value, Option<Value>)> {
    match tool {
        "update_plan" => {
            let steps: Vec<Value> = input
                .get("steps")
                .and_then(Value::as_array)
                .ok_or_else(|| anyhow!("steps is required"))?
                .iter()
                .take(30)
                .map(|s| {
                    let status = match str_of(s, "status") {
                        "active" | "done" => str_of(s, "status"),
                        _ => "pending",
                    };
                    json!({ "text": str_of(s, "text").chars().take(300).collect::<String>(), "status": status })
                })
                .filter(|s| !s["text"].as_str().unwrap_or("").is_empty())
                .collect();
            if steps.is_empty() {
                bail!("the plan needs at least one step");
            }
            let lines = input.get("estimated_lines").and_then(Value::as_i64);
            // Keep the person's approval and edits; the agent only moves steps on.
            let plan: Value = sqlx::query_scalar(
                "update conversations
                    set plan = jsonb_build_object('steps', $2::jsonb, 'estimatedLines', $3::int8,
                                                  'approved', coalesce(plan->'approved', 'false'::jsonb),
                                                  'approvedBy', plan->'approvedBy', 'editedBy', plan->'editedBy',
                                                  'updatedAt', now())
                  where id = $1 returning plan",
            )
            .bind(c.conversation)
            .bind(Value::Array(steps))
            .bind(lines)
            .fetch_one(c.db)
            .await?;
            if let Some(ws) = c.workspace {
                crate::live::publish_task(c.db, ws, c.conversation, "task.plan", json!({ "id": c.conversation, "plan": plan })).await;
            }
            // A step newly done is a checkpoint a retry can start from.
            if let Err(e) = super::states::on_plan(c.db, c.conversation, c.run_id, c.root, &plan).await {
                tracing::warn!(error = %e, "saving a checkpoint failed");
            }
            Ok((json!({ "saved": true, "plan": plan }), Some(json!({ "type": "plan", "data": plan }))))
        }
        "report_checks" => {
            let status = match str_of(input, "status") {
                "passed" => "passed",
                "failed" => "failed",
                _ => "error",
            };
            let passed = input.get("passed").and_then(Value::as_i64).unwrap_or(0).max(0) as i32;
            let failed = input.get("failed").and_then(Value::as_i64).unwrap_or(0).max(0) as i32;
            let duration = input.get("duration_ms").and_then(Value::as_i64);
            let command: String = str_of(input, "command").chars().take(400).collect();
            let summary: String = str_of(input, "summary").chars().take(600).collect();
            let tail: String = {
                let t = str_of(input, "output_tail");
                let skip = t.chars().count().saturating_sub(4000);
                t.chars().skip(skip).collect()
            };
            let hand_back = input.get("hand_back").and_then(Value::as_bool).unwrap_or(false);
            let id = Uuid::now_v7();
            sqlx::query(
                "insert into run_checks (id, conversation_id, run_id, command, status, passed, failed, duration_ms, summary, output_tail)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
            )
            .bind(id)
            .bind(c.conversation)
            .bind(c.run_id)
            .bind(&command)
            .bind(status)
            .bind(passed)
            .bind(failed)
            .bind(duration)
            .bind(&summary)
            .bind(&tail)
            .execute(c.db)
            .await?;
            let fix: String = str_of(input, "fix").chars().take(300).collect();
            let checks = json!({ "command": command, "status": status, "passed": passed, "failed": failed, "durationMs": duration, "summary": summary, "handBack": hand_back, "fix": fix, "runId": c.run_id });
            sqlx::query("update conversations set checks = $2 where id = $1")
                .bind(c.conversation)
                .bind(&checks)
                .execute(c.db)
                .await?;
            if let Some(ws) = c.workspace {
                crate::live::publish_task(c.db, ws, c.conversation, "task.updated", json!({ "id": c.conversation, "checks": checks })).await;
            }
            Ok((json!({ "recorded": true, "id": id, "handBack": hand_back }), Some(json!({ "type": "checks", "data": checks }))))
        }
        "record_break_attempt" => {
            let title: String = str_of(input, "title").chars().take(160).collect();
            if title.trim().is_empty() {
                bail!("a break attempt needs a title");
            }
            let how: String = str_of(input, "how").chars().take(600).collect();
            let test: Option<String> = input.get("test_name").and_then(Value::as_str).map(|t| t.chars().take(200).collect()).filter(|t: &String| !t.is_empty());
            let broke = input.get("broke").and_then(Value::as_bool).unwrap_or(false);
            let fixed = broke && input.get("fixed").and_then(Value::as_bool).unwrap_or(false);
            let id = Uuid::now_v7();
            sqlx::query("insert into break_attempts (id, conversation_id, run_id, title, how, test_name, broke, fixed) values ($1, $2, $3, $4, $5, $6, $7, $8)")
                .bind(id)
                .bind(c.conversation)
                .bind(c.run_id)
                .bind(title.trim())
                .bind(how.trim())
                .bind(&test)
                .bind(broke)
                .bind(fixed)
                .execute(c.db)
                .await?;
            let data = json!({ "id": id, "title": title.trim(), "how": how.trim(), "test": test, "broke": broke, "fixed": fixed });
            if let Some(ws) = c.workspace {
                crate::live::publish_task(c.db, ws, c.conversation, "task.updated", json!({ "id": c.conversation, "breakAttempt": data })).await;
            }
            Ok((json!({ "recorded": true, "id": id }), Some(json!({ "type": "break", "data": data }))))
        }
        "read_diff" => {
            let (diff, numstat, untracked) = read_change(c.root).await?;
            let mut files = parse_numstat(&numstat);
            for f in untracked {
                let n = count_lines(c.root, &f);
                files.push((f, n, 0));
            }
            let truncated = diff.len() >= MAX_DIFF;
            let files: Vec<Value> = files.iter().map(|f| json!({ "path": f.0, "added": f.1, "removed": f.2 })).collect();
            Ok((json!({ "files": files, "diff": diff, "truncated": truncated }), None))
        }
        "add_review_note" => {
            let path = str_of(input, "path");
            if path.is_empty() || path.contains("..") || path.starts_with('/') {
                bail!("path must be a file in the repository");
            }
            let line = input.get("line").and_then(Value::as_i64).filter(|l| *l > 0).ok_or_else(|| anyhow!("line must be 1 or more"))?;
            let side = if str_of(input, "side").eq_ignore_ascii_case("LEFT") { "LEFT" } else { "RIGHT" };
            let severity = match str_of(input, "severity") {
                "warn" => "warn",
                "block" => "block",
                _ => "note",
            };
            let body: String = str_of(input, "body").chars().take(4000).collect();
            if body.is_empty() {
                bail!("body is required");
            }
            let id = Uuid::now_v7();
            sqlx::query(
                "insert into review_comments (id, conversation_id, run_id, path, side, line, author_kind, agent_key, body, severity)
                 values ($1, $2, $3, $4, $5, $6, 'agent', $7, $8, $9)",
            )
            .bind(id)
            .bind(c.conversation)
            .bind(c.run_id)
            .bind(path)
            .bind(side)
            .bind(line as i32)
            .bind(c.agent_key)
            .bind(&body)
            .bind(severity)
            .execute(c.db)
            .await?;
            let note = json!({ "id": id, "path": path, "line": line, "side": side, "body": body, "severity": severity, "agent": c.agent_key });
            Ok((json!({ "saved": true, "id": id }), Some(json!({ "type": "review-note", "data": note }))))
        }
        "submit_review" => {
            let verdict = if str_of(input, "verdict") == "approve" { "approve" } else { "changes" };
            let attention: Vec<Value> = input
                .get("attention")
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .take(5)
                        .map(|x| json!({ "title": str_of(x, "title"), "detail": str_of(x, "detail"), "path": x.get("path"), "line": x.get("line") }))
                        .collect()
                })
                .unwrap_or_default();
            let bullets: Vec<Value> = input
                .get("bullets")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).take(6).map(|s| json!(s.chars().take(300).collect::<String>())).collect())
                .unwrap_or_default();
            let review = json!({ "verdict": verdict, "summary": str_of(input, "summary"), "attention": attention, "by": c.agent_key });
            sqlx::query("update conversations set review = $2, summary = case when jsonb_array_length($3::jsonb) > 0 then $3::jsonb else summary end where id = $1")
                .bind(c.conversation)
                .bind(&review)
                .bind(Value::Array(bullets))
                .execute(c.db)
                .await?;
            if let Some(ws) = c.workspace {
                crate::live::publish_task(c.db, ws, c.conversation, "task.updated", json!({ "id": c.conversation, "review": review })).await;
            }
            Ok((json!({ "saved": true }), Some(json!({ "type": "review", "data": review }))))
        }
        other => bail!("unknown team tool {other}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn slot(key: &str, role: &str, name: &str, when: &str) -> AgentSlot {
        AgentSlot { key: key.into(), role: role.into(), name: name.into(), tone: "p5".into(), instructions: "Check labels".into(), when: when.into(), globs: "src/**/*.tsx".into() }
    }

    #[test]
    fn each_kind_gets_only_its_tools() {
        // The main agent does everything itself.
        for t in ["write_file", "edit_file", "exec", "ask_user", "update_plan", "publish_changes", "hand_off"] {
            assert!(allowed("main", t), "{t}");
        }
        assert!(!allowed("main", "report_checks") && !allowed("main", "submit_review"));
        assert!(allowed("plan", "update_plan") && !allowed("plan", "write_file") && !allowed("plan", "exec") && !allowed("plan", "hand_off"));
        assert!(allowed("plan", "github_read_file") && !allowed("plan", "github_create_repo"));
        assert!(allowed("code", "apply_patch") && !allowed("code", "hand_off") && !allowed("code", "publish_changes"));
        assert!(allowed("test", "report_checks") && allowed("test", "exec") && !allowed("test", "submit_review"));
        assert!(allowed("review", "read_diff") && !allowed("review", "publish_changes") && !allowed("review", "write_file"));
    }

    #[test]
    fn agents_are_found_by_key_name_or_handle() {
        let cfg = TeamConfig { agents: vec![slot("A", "review", "Accessibility checker", "mention")], ..Default::default() };
        assert_eq!(cfg.agent("@accessibility-checker").unwrap().key, "A");
        assert_eq!(cfg.agent("a").unwrap().name, "Accessibility checker");
        assert!(cfg.agent("coder").is_none() && cfg.agent("nobody").is_none());
        assert!(!cfg.can_hand_off(), "an agent that waits for a mention is not handed work");
        assert_eq!(handle("Accessibility checker!"), "accessibility-checker");
        assert!(is_main("") && is_main("main") && is_main("C") && !is_main("A"));
    }

    #[test]
    fn numstat_lines_become_file_counts() {
        let files = parse_numstat("12\t3\tsrc/a.rs\n-\t-\tlogo.png\n0\t5\told name => new name\n");
        assert_eq!(files[0], ("src/a.rs".to_owned(), 12, 3));
        assert_eq!(files[1], ("logo.png".to_owned(), 0, 0));
        assert_eq!(files.len(), 3);
    }

    #[test]
    fn a_workspace_that_set_nothing_adds_nothing() {
        assert_eq!(main_prompt(&TeamConfig::default()), "");
        let mut cfg = TeamConfig { policy: vec!["Never commit secrets.".into()], rule: "Reply in Hindi.".into(), ..Default::default() };
        cfg.guards = Guards { plan_lines: Some(400), max_files: Some(40), full_suite: true };
        cfg.agents.push(slot("A", "review", "Accessibility checker", "glob"));
        let p = main_prompt(&cfg);
        for want in ["whole test suite", "over 400 lines", "more than 40 files", "Never commit secrets.", "Reply in Hindi.", "Accessibility checker (key A)", "src/**/*.tsx"] {
            assert!(p.contains(want), "{want}: {p}");
        }
        let own = role_prompt(&cfg.agents[0], Some(&cfg));
        assert!(own.contains("read_diff") && own.contains("Check labels") && own.contains("Never commit secrets."));
    }

    #[tokio::test]
    async fn an_answer_reaches_the_waiting_run_once() {
        let q = Uuid::now_v7();
        let rx = wait_for(q);
        assert!(deliver(q, "Revoke it now".into()));
        assert_eq!(rx.await.unwrap(), "Revoke it now");
        assert!(!deliver(q, "again".into()));
    }
}

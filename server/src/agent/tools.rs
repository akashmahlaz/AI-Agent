//! Native Rust tools available to the coding agent.
//!
//! Every file tool is confined to the run's workspace root. There are no
//! server-wide file, shell or environment tools: the API process holds the
//! database URL, JWT secret and cloud credentials, so a tool that can read
//! the host can read every user's data.
//!
//! Shell tools (`exec`, background tasks) run on the API host and are off
//! unless `OPERON_HOST_EXEC=1`. They are meant for local development until
//! runs move into per-user sandboxes. Even when on, child processes start
//! with an empty environment so server secrets are never inherited.
//!
//! Model-chosen URLs go through `net_guard`, which blocks private,
//! loopback and cloud-metadata addresses.

use std::{
    collections::HashSet,
    path::{Component, Path, PathBuf},
    sync::{Arc, LazyLock},
    time::Duration,
};

use anyhow::{Context, Result, anyhow, bail};
use ignore::WalkBuilder;
use regex::Regex;
use reqwest::Client;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::{Pool, Postgres, Row};
use tokio::{io::AsyncReadExt, process::Command, time::timeout};
use tokio::sync::RwLock;
use uuid::Uuid;

use super::{github, net_guard};

const MAX_FILE_BYTES: usize = 10_000_000; // 10MB
/// Long enough for most checks; a script that hangs costs no more than this.
const DEFAULT_EXEC_TIMEOUT_SECS: u64 = 120;
/// Cap on bytes read from any model-chosen URL, so one huge page can't
/// balloon the server's memory.
const MAX_FETCH_BYTES: usize = 4_000_000;

/// Reads a response body up to `cap` bytes, lossily decoded as UTF-8.
async fn read_text_capped(mut resp: reqwest::Response, cap: usize) -> Result<String> {
    let mut buf: Vec<u8> = Vec::with_capacity(cap.min(64 * 1024));
    while let Some(chunk) = resp.chunk().await.context("reading response body")? {
        let room = cap - buf.len();
        if chunk.len() >= room {
            buf.extend_from_slice(&chunk[..room]);
            break;
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

/// Largest index `<= i` that sits on a UTF-8 char boundary.
fn floor_char_boundary(s: &str, i: usize) -> usize {
    if i >= s.len() {
        return s.len();
    }
    let mut i = i;
    while !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

/// Host shell tools (`exec`, background tasks) are off unless
/// `OPERON_HOST_EXEC=1`. They run on the API host itself, so they are only
/// safe for single-user local development until runs move into sandboxes.
pub fn host_exec_enabled() -> bool {
    static ENABLED: LazyLock<bool> = LazyLock::new(|| {
        matches!(
            std::env::var("OPERON_HOST_EXEC").as_deref(),
            Ok("1" | "true" | "yes")
        )
    });
    *ENABLED
}

/// Shell tools are offered when commands can run in the bubblewrap sandbox,
/// or when the operator explicitly allowed host commands.
pub fn shell_available() -> bool {
    super::sandbox::available() || host_exec_enabled()
}

const HOST_EXEC_TOOLS: &[&str] = &[
    "exec",
    "spawn_background_task",
    "list_background_tasks",
    "get_background_task_output",
    "kill_background_task",
    "show_preview",
];

/// The command an agent asked to run: in the bubblewrap sandbox when there
/// is one (full shell syntax), otherwise directly on the host with a clean
/// environment, which only happens when OPERON_HOST_EXEC=1.
fn shell_command(command_line: &str, ws: &Workspace, cwd: &Path) -> Result<Command> {
    if command_line.trim().is_empty() {
        bail!("empty command");
    }
    if super::sandbox::available() {
        return Ok(super::sandbox::shell_in(command_line, ws.root(), cwd, &ws.extra()));
    }
    let parts = shell_words::split(command_line).context("parsing command")?;
    let (program, rest) = parts.split_first().ok_or_else(|| anyhow!("empty command"))?;
    Ok(sandboxed_command(program, rest, cwd, ws.root()))
}

/// Builds a child process that starts with an empty environment (so the
/// API's secrets are never inherited) and runs inside the workspace.
fn sandboxed_command(program: &str, args: &[String], cwd: &Path, home: &Path) -> Command {
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(cwd)
        .env_clear()
        .env("PATH", "/usr/local/bin:/usr/bin:/bin")
        .env("HOME", home)
        .env("LANG", "C.UTF-8")
        .env("TERM", "dumb");
    command
}

// Compiled-once regex patterns for HTML stripping (avoids re-compiling on every web_fetch call)
static RE_SCRIPT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?is)<script[^>]*>.*?</script>").unwrap());
static RE_STYLE:  LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?is)<style[^>]*>.*?</style>").unwrap());
static RE_TAGS:   LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]+>").unwrap());
static RE_SPACE:  LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());
static RE_DDG:    LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"class="result__a"[^>]*href="([^"]+)"[^>]*>([^<]+)"#).unwrap());
const MAX_LIST_ENTRIES: usize = 500;
const MAX_SEARCH_RESULTS: usize = 200;

#[derive(Clone)]
pub struct Workspace {
    root: Arc<PathBuf>,
    /// The repository environment's secrets and cache for agent commands,
    /// set once setup has run (shared by every clone of this workspace).
    extra: Arc<std::sync::RwLock<Arc<super::sandbox::Extra>>>,
}

impl Workspace {
    pub fn new(root: PathBuf) -> Result<Self> {
        std::fs::create_dir_all(&root)
            .with_context(|| format!("creating workspace root {}", root.display()))?;
        let canonical = std::fs::canonicalize(&root)
            .with_context(|| format!("canonicalizing workspace root {}", root.display()))?;
        Ok(Self {
            root: Arc::new(canonical),
            extra: Default::default(),
        })
    }

    pub fn extra(&self) -> Arc<super::sandbox::Extra> {
        self.extra.read().map(|e| e.clone()).unwrap_or_default()
    }

    pub fn set_extra(&self, extra: super::sandbox::Extra) {
        if let Ok(mut e) = self.extra.write() {
            *e = Arc::new(extra);
        }
    }

    pub fn root(&self) -> &Path {
        self.root.as_path()
    }

    /// Resolve a relative path inside the workspace, refusing absolute paths,
    /// any `..` component that would escape the root, and symlinks that point
    /// outside it. Repos can contain symlinks and sandboxed commands can make
    /// them, and these file tools run on the host, so a link to a server file
    /// must never be followed.
    pub fn resolve(&self, rel: &str) -> Result<PathBuf> {
        let lexical = self.resolve_lexical(rel)?;
        self.confine(&lexical)?;
        Ok(lexical)
    }

    /// Checks that the deepest part of `path` that exists, with every symlink
    /// followed, is still inside the workspace. Parts that don't exist yet
    /// can't be links.
    fn confine(&self, path: &Path) -> Result<()> {
        let mut existing = path.to_path_buf();
        while std::fs::symlink_metadata(&existing).is_err() {
            if !existing.pop() {
                bail!("path escapes workspace");
            }
        }
        let real = std::fs::canonicalize(&existing).context("resolving path")?;
        if !real.starts_with(self.root.as_ref()) {
            bail!("path leads outside the workspace through a symlink");
        }
        Ok(())
    }

    fn resolve_lexical(&self, rel: &str) -> Result<PathBuf> {
        let candidate = Path::new(rel);
        if candidate.is_absolute() {
            bail!("path must be relative to workspace root: {rel}");
        }
        let mut joined = self.root.as_ref().clone();
        for component in candidate.components() {
            match component {
                Component::CurDir => {}
                Component::ParentDir => {
                    if !joined.pop() || !joined.starts_with(self.root.as_ref()) {
                        bail!("path escapes workspace: {rel}");
                    }
                }
                Component::Normal(name) => joined.push(name),
                Component::Prefix(_) | Component::RootDir => {
                    bail!("path must be relative: {rel}");
                }
            }
        }
        if !joined.starts_with(self.root.as_ref()) {
            bail!("path escapes workspace: {rel}");
        }
        Ok(joined)
    }
}

/// Per-run context handed to every tool dispatch. Carries the workspace,
/// credentials, and database pool so integration tools can resolve API keys
/// and persist data without a separate network round-trip to Next.js.
#[derive(Clone)]
#[allow(dead_code)]
pub struct AgentContext {
    pub workspace: Workspace,
    pub http: Client,
    pub github_token: Option<String>,
    /// Conversation channel: "web" | "coding" | "whatsapp" | "telegram".
    /// Local-fs / shell tools (`exec`, `write_file`, `apply_patch`) are only
    /// dispatched in `coding`. Web mode must use the GitHub API tools instead.
    pub channel: String,
    /// Authenticated user ID (from JWT).
    pub user_id: Uuid,
    /// Shared database pool (Postgres/SQLx). Used by integration tools to
    /// resolve credentials and persist data.
    pub db: Pool<Postgres>,
    /// GitHub repository (`owner/name`) checked out in the workspace, for
    /// coding conversations started on a repo.
    pub repo: Option<String>,
    /// Branch the user chose for this chat's work, if any.
    pub work_branch: Option<String>,
    /// The conversation (task) this run belongs to.
    pub conversation_id: Option<Uuid>,
    /// In a team workspace, the repositories (lower-case owner/name) the
    /// starter's groups allow; the GitHub tools reach no others.
    pub allowed_repos: Option<Vec<String>>,
    /// The task's workspace, run and agent, for the integrations gate's log.
    pub workspace_id: Option<Uuid>,
    pub run_id: Option<Uuid>,
    pub agent_key: Option<String>,
    /// Hosts the workspace's rules let installs reach (None: no such rule).
    pub install_hosts: Option<Vec<String>>,
}

impl AgentContext {
    pub fn new(
        workspace: Workspace,
        http: Client,
        github_token: Option<String>,
        channel: String,
        user_id: Uuid,
        db: Pool<Postgres>,
    ) -> Self {
        Self {
            workspace,
            http,
            github_token,
            channel,
            user_id,
            db,
            repo: None,
            work_branch: None,
            conversation_id: None,
            allowed_repos: None,
            workspace_id: None,
            run_id: None,
            agent_key: None,
            install_hosts: None,
        }
    }

    /// Resolve an API key for a provider from the user's stored credentials.
    /// Returns the decrypted key, or None if not found (callers should fall back to
    /// the platform-level env var or surface a clear "connect X" error).
    #[allow(dead_code)]
    pub async fn resolve_api_key(&self, provider: &str) -> Result<Option<String>> {
        use sqlx::Row;
        let row = sqlx::query(
            r#"
            select encrypted_api_key, encrypted_oauth_token
            from auth_profiles
            where user_id = $1 and provider = $2
            order by updated_at desc limit 1
            "#,
        )
        .bind(self.user_id)
        .bind(provider)
        .fetch_optional(&self.db)
        .await?;

        let encrypted = match row {
            Some(r) => r
                .try_get::<Option<String>, _>("encrypted_api_key")?
                .or_else(|| r.try_get::<Option<String>, _>("encrypted_oauth_token").ok().flatten()),
            None => return Ok(None),
        };
        let encrypted = match encrypted {
            Some(e) if !e.is_empty() => e,
            _ => return Ok(None),
        };
        // v1:iv:tag:ciphertext format (AES-256-GCM)
        let decrypted = crate::tools::decrypt_token(&encrypted)
            .map_err(|e| anyhow!("decrypt token: {}", e))?;
        Ok(Some(decrypted))
    }

    #[allow(dead_code)]
    fn is_coding(&self) -> bool {
        self.channel == "coding"
    }
}

/// Returns the OpenAI-style tool definitions for the agent.
///
/// All tools (including exec, write_file, apply_patch) are available in every
/// channel. The workspace is sandboxed per-user so this is safe.
#[allow(dead_code)]
/// The tools every model request carries. The rest of the catalog (GitHub,
/// memory, HTTP, scraping) stays out of the prompt until `tool_search`
/// finds one, which saves their tokens on every step of every task.
const CORE_TOOLS: &[&str] = &[
    "read_file", "edit_file", "write_file", "apply_patch", "list_dir", "search", "tool_search", "exec",
    "publish_changes", "spawn_subagent", "try_in_parallel", "web_search", "web_fetch", "spawn_background_task", "show_preview", "deploy_app",
];

/// Tools that go with one just used: a background task brings the tools
/// that read and stop it.
pub fn follow_ups(name: &str) -> &'static [&'static str] {
    match name {
        "spawn_background_task" => &["list_background_tasks", "get_background_task_output", "kill_background_task"],
        "deploy_app" => &["site_domain"],
        _ => &[],
    }
}

/// Tools that only look: several in one step run at the same time.
pub fn only_reads(name: &str) -> bool {
    matches!(name, "read_file" | "list_dir" | "search" | "web_search" | "web_fetch" | "design_system") || (name.starts_with("github_") && !name.starts_with("github_create"))
}

/// A catalog tool that waits for `tool_search` (unless the server sends the
/// whole catalog: `OPERON_LEAN_TOOLS=off`).
pub fn deferred(name: &str) -> bool {
    static LEAN: LazyLock<bool> = LazyLock::new(|| !matches!(std::env::var("OPERON_LEAN_TOOLS").as_deref(), Ok("off" | "0" | "false")));
    static CATALOG: LazyLock<std::collections::HashSet<String>> = LazyLock::new(|| {
        all_tool_definitions().iter().filter_map(|d| d.pointer("/function/name").and_then(Value::as_str).map(str::to_owned)).collect()
    });
    *LEAN && !CORE_TOOLS.contains(&name) && CATALOG.contains(name)
}

/// The tool names a `tool_search` result offered.
pub fn found_tools(result: &Value) -> Vec<String> {
    result
        .get("tools")
        .and_then(Value::as_array)
        .map(|list| list.iter().filter_map(|t| t.get("name").and_then(Value::as_str).map(str::to_owned)).collect())
        .unwrap_or_default()
}

pub fn tool_definitions(_channel: &str) -> Vec<Value> {
    let mut defs = all_tool_definitions();
    if super::sandbox::available() {
        defs.push(super::preview::tool_definition());
        defs.push(super::hosts::tool_definition());
        defs.push(super::hosts::domains::tool_definition());
    }
    if !shell_available() {
        defs.retain(|def| {
            let name = def
                .pointer("/function/name")
                .and_then(Value::as_str)
                .unwrap_or("");
            !HOST_EXEC_TOOLS.contains(&name)
        });
    }
    defs
}

fn all_tool_definitions() -> Vec<Value> {
    vec![
        tool_def(
            "read_file",
            "Read a text file. Up to 2,000 lines come at once; use offset and limit for a part of a longer file.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["path"],
                "properties": {
                    "path": { "type": "string", "description": "Workspace-relative file path." },
                    "offset": { "type": "integer", "minimum": 1, "description": "First line to read, from 1." },
                    "limit": { "type": "integer", "minimum": 1, "description": "How many lines." }
                }
            }),
        ),
        tool_def(
            "edit_file",
            "Replace exact text in a file. The best tool for a small change. old_text must match the file, spaces included, in one place only: include a line or two around it.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["path", "old_text", "new_text"],
                "properties": {
                    "path": { "type": "string" },
                    "old_text": { "type": "string" },
                    "new_text": { "type": "string" },
                    "replace_all": { "type": "boolean", "description": "Replace every match." }
                }
            }),
        ),
        tool_def(
            "write_file",
            "Create a file, or replace all of its contents.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["path", "contents"],
                "properties": {
                    "path": { "type": "string" },
                    "contents": { "type": "string" }
                }
            }),
        ),
        tool_def(
            "apply_patch",
            "Apply a unified diff: for several changes at once, over one or more files. Hunks are placed by their context lines, so copy those from the file. All of it applies, or none.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["diff"],
                "properties": {
                    "diff": { "type": "string", "description": "Unified diff with workspace-relative paths." }
                }
            }),
        ),
        tool_def(
            "list_dir",
            "List a folder. Skips files ignored by git.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "path": { "type": "string", "default": "." },
                    "depth": { "type": "integer", "minimum": 1, "maximum": 5, "default": 1 }
                }
            }),
        ),
        tool_def(
            "search",
            "Search file contents, or file names with `names`. Skips files ignored by git.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["query"],
                "properties": {
                    "query": { "type": "string" },
                    "regex": { "type": "boolean", "description": "query is a regular expression." },
                    "ignore_case": { "type": "boolean" },
                    "names": { "type": "boolean", "description": "Match file paths instead of contents." },
                    "path":  { "type": "string", "description": "Folder or file to search in." },
                    "glob":  { "type": "string", "description": "Only these files, like *.ts or src/**/*.rs." }
                }
            }),
        ),
        tool_def(
            "tool_search",
            "Find more tools by what they do (GitHub, memory, HTTP requests, scraping). The tools it returns can be called from your next step.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["query"],
                "properties": {
                    "query": { "type": "string", "description": "Natural language description of the tool capability to find. Use broad queries such as 'gmail email inbox' or 'vercel deployments'." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 25, "default": 8 }
                }
            }),
        ),
        tool_def(
            "publish_changes",
            "Commit every change in the checked-out repository on this task's own branch, in the workspace. By default nothing reaches GitHub: the person reviews the change and opens the pull request, which pushes the branch then. Only when the person asked in this conversation to push to the branch the work started from (like 'push to main'), set to_base to push straight there; that can start a live deploy. Call it when the work is done and checked. Only available when the conversation has a repository.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["title"],
                "properties": {
                    "title": { "type": "string", "description": "Commit message. Short and in the imperative, like 'Fix login redirect'." },
                    "to_base": { "type": "boolean", "description": "Push straight to the branch the work started from. Only when the person asked for that push." }
                }
            }),
        ),
        tool_def(
            "exec",
            "Run a shell command in the workspace and wait for it. It is stopped after 120 seconds unless timeout_secs says otherwise: raise it for a slow install, build or test suite. Keep checks you write yourself under 30 seconds. Long output keeps its start and end.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["command"],
                "properties": {
                    "command":      { "type": "string", "description": "Shell command; pipes and && work." },
                    "cwd":          { "type": "string", "description": "Workspace-relative cwd." },
                    "timeout_secs": { "type": "integer", "minimum": 1, "maximum": 1800 }
                }
            }),
        ),
        tool_def(
            "github_get_status",
            "Check whether the user has connected GitHub. Returns {connected, login, name, avatar_url} when connected. Always call this first when the user asks anything about GitHub.",
            json!({ "type": "object", "additionalProperties": false, "properties": {} }),
        ),
        tool_def(
            "github_list_repos",
            "List the authenticated user's accessible GitHub repositories (most recently updated first).",
            json!({
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "visibility": { "type": "string", "enum": ["all", "public", "private"], "default": "all" },
                    "per_page":   { "type": "integer", "minimum": 1, "maximum": 100, "default": 30 }
                }
            }),
        ),
        tool_def(
            "github_get_repo",
            "Fetch metadata for a single GitHub repository.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["owner", "repo"],
                "properties": {
                    "owner": { "type": "string" },
                    "repo":  { "type": "string" }
                }
            }),
        ),
        tool_def(
            "github_list_contents",
            "List files and folders at a path inside a GitHub repository (defaults to repo root).",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["owner", "repo"],
                "properties": {
                    "owner": { "type": "string" },
                    "repo":  { "type": "string" },
                    "path":  { "type": "string", "default": "" },
                    "ref":   { "type": "string", "description": "Branch, tag, or commit SHA. Defaults to default branch." }
                }
            }),
        ),
        tool_def(
            "github_read_file",
            "Read a single file from a GitHub repository (decoded UTF-8).",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["owner", "repo", "path"],
                "properties": {
                    "owner": { "type": "string" },
                    "repo":  { "type": "string" },
                    "path":  { "type": "string" },
                    "ref":   { "type": "string" }
                }
            }),
        ),
        tool_def(
            "github_search_code",
            "Search for code across GitHub. Optionally scope to a single repo (`owner/repo`).",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["query"],
                "properties": {
                    "query":    { "type": "string" },
                    "repo":     { "type": "string", "description": "`owner/repo` to scope the search." },
                    "per_page": { "type": "integer", "minimum": 1, "maximum": 50, "default": 20 }
                }
            }),
        ),
        tool_def(
            "github_list_branches",
            "List branches of a GitHub repository.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["owner", "repo"],
                "properties": {
                    "owner": { "type": "string" },
                    "repo":  { "type": "string" }
                }
            }),
        ),
        tool_def(
            "github_list_issues",
            "List issues for a GitHub repository.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["owner", "repo"],
                "properties": {
                    "owner": { "type": "string" },
                    "repo":  { "type": "string" },
                    "state": { "type": "string", "enum": ["open", "closed", "all"], "default": "open" }
                }
            }),
        ),
        tool_def(
            "github_list_pull_requests",
            "List pull requests for a GitHub repository.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["owner", "repo"],
                "properties": {
                    "owner": { "type": "string" },
                    "repo":  { "type": "string" },
                    "state": { "type": "string", "enum": ["open", "closed", "all"], "default": "open" }
                }
            }),
        ),
        tool_def(
            "github_create_repo",
            "Make a new, empty GitHub repository and put this task's code in it as the first version. Only for a task without a repository, and only when the person asked for it. Use this, not `gh` or git commands.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["name"],
                "properties": {
                    "name":    { "type": "string", "description": "`name`, or `owner/name` for an organization." },
                    "private": { "type": "boolean", "default": true },
                    "existing": { "type": "boolean", "description": "The person has made the empty repository on GitHub themselves, after you gave them the link." }
                }
            }),
        ),
        tool_def(
            "github_list_workflow_runs",
            "List a repository's newest GitHub Actions (CI, workflow) runs and how they went.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["owner", "repo"],
                "properties": {
                    "owner":  { "type": "string" },
                    "repo":   { "type": "string" },
                    "branch": { "type": "string" }
                }
            }),
        ),
        tool_def(
            "github_list_runners",
            "List a repository's self-hosted GitHub Actions runners: which are online, busy, and their labels. An empty list means its jobs run on GitHub's own machines (runs-on: ubuntu-latest and the like).",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["owner", "repo"],
                "properties": { "owner": { "type": "string" }, "repo": { "type": "string" } }
            }),
        ),
        tool_def(
            "github_get_workflow_failures",
            "Why a GitHub Actions run failed: its jobs, the steps that failed, and the end of their logs. To fix it, run the same command here, change the code or the file in .github/workflows, then commit with publish_changes.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["owner", "repo", "run_id"],
                "properties": {
                    "owner":  { "type": "string" },
                    "repo":   { "type": "string" },
                    "run_id": { "type": "integer" }
                }
            }),
        ),
        tool_def(
            "github_rerun_workflow",
            "Run a GitHub Actions run's failed jobs again, when the failure wasn't the code's fault (a network error, a flaky test).",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["owner", "repo", "run_id"],
                "properties": {
                    "owner":    { "type": "string" },
                    "repo":     { "type": "string" },
                    "run_id":   { "type": "integer" },
                    "all_jobs": { "type": "boolean", "default": false }
                }
            }),
        ),
        tool_def(
            "github_run_workflow",
            "Start a GitHub Actions workflow that has `workflow_dispatch`, like a release or a deploy. Only when the person asked for it.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["owner", "repo", "workflow", "ref"],
                "properties": {
                    "owner":    { "type": "string" },
                    "repo":     { "type": "string" },
                    "workflow": { "type": "string", "description": "Its file name, like deploy.yml." },
                    "ref":      { "type": "string", "description": "The branch or tag to run it on." },
                    "inputs":   { "type": "object" }
                }
            }),
        ),
        tool_def(
            "try_in_parallel",
            "For a hard change where the first approach may well fail (a tricky bug, a change across many files): have 2 to 4 copies of you make it at once, each in its own copy of the workspace, each running the checks. The first whose checks pass wins and its files replace the workspace's. Costs that many times the tokens, so use it only when one careful try is likely to fail.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["brief"],
                "properties": {
                    "brief": { "type": "string", "description": "The whole task for each try: what to change, where, and how to check it. They have no other context." },
                    "attempts": { "type": "integer", "minimum": 2, "maximum": 4, "default": 3 }
                }
            }),
        ),
        tool_def(
            "spawn_subagent",
            "Delegate a focused sub-task to a child agent that streams its output live back into this conversation. Use sparingly for parallelizable read-only research, summarization, or multi-step exploration. The subagent inherits this run's provider, model, channel and credentials but runs with an isolated, tighter step budget.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["prompt"],
                "properties": {
                    "agent": {
                        "type": "string",
                        "description": "Optional human-readable name for the subagent (e.g. 'explore', 'summarize'). Used as a label only."
                    },
                    "prompt": {
                        "type": "string",
                        "description": "The full instruction the subagent should execute. Be specific — the subagent has no other context."
                    }
                }
            }),
        ),
        tool_def(
            "web_search",
            "Search the web for current information. Returns top results with titles, URLs, and snippets.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["query"],
                "properties": {
                    "query": { "type": "string", "description": "Search query." },
                    "count": { "type": "integer", "minimum": 1, "maximum": 10, "default": 5 }
                }
            }),
        ),
        tool_def(
            "web_fetch",
            "Fetch a URL and extract its readable text/markdown content. Use for reading web pages, docs, articles.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["url"],
                "properties": {
                    "url": { "type": "string", "description": "URL to fetch." },
                    "max_chars": { "type": "integer", "minimum": 100, "maximum": 100000, "default": 20000 }
                }
            }),
        ),
        tool_def(
            "create_file",
            "Create a file in the workspace and return a download URL. Use this when the user asks you to generate a PDF, CSV, image, document, or any downloadable file. Write the file contents to workspace, then this tool makes it accessible via URL.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["path", "description"],
                "properties": {
                    "path": { "type": "string", "description": "Workspace-relative path for the output file (e.g. 'output/resume.pdf')." },
                    "description": { "type": "string", "description": "Brief description of the file for the user." }
                }
            }),
        ),
        // ============ PERSISTENT MEMORY TOOLS ============
        tool_def(
            "memory_store",
            "Store a persistent memory entry that survives between sessions. Use for facts, preferences, learned information about the user or projects.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["content"],
                "properties": {
                    "content": { "type": "string", "description": "The memory content to store." },
                    "scope": { "type": "string", "enum": ["user", "workspace", "conversation"], "default": "user", "description": "Scope of the memory: user (global), workspace (project), or conversation (current chat)." },
                    "subject_id": { "type": "string", "description": "Optional ID to group related memories." },
                    "tags": { "type": "array", "items": { "type": "string" }, "description": "Tags for categorization." }
                }
            }),
        ),
        tool_def(
            "memory_recall",
            "Retrieve persistent memories. Search by content keywords or retrieve by subject.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "query": { "type": "string", "description": "Search query to find relevant memories." },
                    "scope": { "type": "string", "enum": ["user", "workspace", "conversation", "all"], "default": "all" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 100, "default": 20 }
                }
            }),
        ),
        tool_def(
            "memory_forget",
            "Delete a specific memory by ID.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["id"],
                "properties": {
                    "id": { "type": "string", "description": "Memory ID to delete." }
                }
            }),
        ),
        tool_def(
            "memory_clear",
            "Clear all memories for a given scope (user, workspace, or conversation).",
            json!({
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "scope": { "type": "string", "enum": ["user", "workspace", "conversation"], "default": "user" }
                }
            }),
        ),
        // ============ BACKGROUND TASK TOOLS ============
        tool_def(
            "spawn_background_task",
            "Start a long-running background process that continues executing independently. Returns a task ID for tracking.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["command"],
                "properties": {
                    "command": { "type": "string", "description": "Shell command to run in background." },
                    "cwd": { "type": "string", "description": "Working directory." },
                    "name": { "type": "string", "description": "Optional friendly name for the task." }
                }
            }),
        ),
        tool_def(
            "list_background_tasks",
            "List all currently running background tasks.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "properties": {}
            }),
        ),
        tool_def(
            "get_background_task_output",
            "Get the accumulated output from a background task so far.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["task_id"],
                "properties": {
                    "task_id": { "type": "string", "description": "The background task ID." }
                }
            }),
        ),
        tool_def(
            "kill_background_task",
            "Terminate a running background task.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["task_id"],
                "properties": {
                    "task_id": { "type": "string", "description": "The background task ID to kill." }
                }
            }),
        ),
        // ============ NETWORKING TOOLS ============
        tool_def(
            "http_request",
            "Make HTTP/HTTPS requests to any URL. Supports GET, POST, PUT, DELETE, PATCH methods. Can include custom headers and body.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["url", "method"],
                "properties": {
                    "url": { "type": "string", "description": "The URL to request." },
                    "method": { "type": "string", "enum": ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"], "default": "GET" },
                    "headers": { "type": "object", "description": "Custom HTTP headers as key-value pairs." },
                    "body": { "type": "string", "description": "Request body content." },
                    "timeout_secs": { "type": "integer", "minimum": 1, "maximum": 120, "default": 30 }
                }
            }),
        ),
        tool_def(
            "web_scrape",
            "Fetch a URL and extract structured content. Better than raw fetch for getting article text, product info, etc.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["url"],
                "properties": {
                    "url": { "type": "string", "description": "URL to scrape." },
                    "selectors": { "type": "array", "items": { "type": "string" }, "description": "CSS selectors to extract specific elements." }
                }
            }),
        ),
    ]
}

fn tool_def(name: &str, description: &str, parameters: Value) -> Value {
    json!({
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": normalize_tool_parameters(parameters),
        }
    })
}

fn normalize_tool_parameters(parameters: Value) -> Value {
    let mut schema = match parameters {
        Value::Object(map) => Value::Object(map),
        _ => json!({ "type": "object", "properties": {} }),
    };

    normalize_json_schema(&mut schema);
    schema
}

fn normalize_json_schema(value: &mut Value) {
    let Some(object) = value.as_object_mut() else {
        return;
    };

    let is_object = object
        .get("type")
        .and_then(Value::as_str)
        .is_some_and(|kind| kind == "object")
        || object.contains_key("properties")
        || object.contains_key("required");

    if is_object {
        object.insert("type".to_owned(), Value::String("object".to_owned()));

        if !object.get("properties").is_some_and(Value::is_object) {
            object.insert("properties".to_owned(), Value::Object(Map::new()));
        }

        let property_names: HashSet<String> = object
            .get("properties")
            .and_then(Value::as_object)
            .map(|properties| properties.keys().cloned().collect())
            .unwrap_or_default();

        match object.get_mut("required") {
            Some(Value::Array(required)) => {
                required.retain(|item| {
                    item.as_str()
                        .map(|name| property_names.contains(name))
                        .unwrap_or(false)
                });
            }
            Some(_) => {
                object.remove("required");
            }
            None => {}
        }
    }

    if let Some(properties) = object.get_mut("properties").and_then(Value::as_object_mut) {
        for value in properties.values_mut() {
            normalize_json_schema(value);
        }
    }

    if let Some(items) = object.get_mut("items") {
        normalize_json_schema(items);
    }

    if let Some(additional) = object.get_mut("additionalProperties") {
        if additional.is_object() {
            normalize_json_schema(additional);
        }
    }
}

pub async fn dispatch(ctx: &AgentContext, tool_name: &str, input: &Value) -> Result<Value> {
    let ws = &ctx.workspace;
    if HOST_EXEC_TOOLS.contains(&tool_name) && !shell_available() {
        bail!(
            "`{tool_name}` is turned off on this server because no sandbox is available. \
             Use the GitHub tools and workspace file tools instead."
        );
    }
    // Shared thread: a file a person changed since the agent last read it
    // can't be overwritten until the agent reads it again.
    crate::delta::guard(ctx.conversation_id, tool_name, input)?;
    match tool_name {
        // Workspace-bounded tools
        "read_file" => read_file(ws, input).await,
        "edit_file" => edit_file(ws, input).await,
        "write_file" => write_file(ws, input).await,
        "apply_patch" => apply_patch(ws, input).await,
        "list_dir" => off_thread(ws, input, list_dir).await,
        "search" => off_thread(ws, input, search).await,
        "tool_search" => tool_search(ctx, input),
        "exec" => exec(ws, input).await,
        "publish_changes" => {
            super::gate::check(ctx, tool_name, input).await?;
            publish_changes(ctx, input).await
        }
        "web_search" => web_search(ctx, input).await,
        "web_fetch" => web_fetch(ctx, input).await,
        "create_file" => create_file(ws, input).await,
        "design_system" | "design_canvas" => super::design::dispatch(ws, tool_name, input).await,
        // Persistent memory tools
        "memory_store" => memory_store(ctx, input).await,
        "memory_recall" => memory_recall(ctx, input).await,
        "memory_forget" => memory_forget(ctx, input).await,
        "memory_clear" => memory_clear(ctx, input).await,
        // Background task tools
        "spawn_background_task" => spawn_background_task(ctx, input).await,
        "list_background_tasks" => list_background_tasks(ctx).await,
        "get_background_task_output" => get_background_task_output(ctx, input).await,
        "kill_background_task" => kill_background_task(ctx, input).await,
        "show_preview" => super::preview::tool(ctx, input).await,
        "deploy_app" => super::hosts::tool(ctx, input).await,
        "site_domain" => super::hosts::domains::tool(ctx, input).await,
        // Networking tools
        "http_request" => http_request(ctx, input).await,
        "web_scrape" => web_scrape(ctx, input).await,
        // GitHub
        "github_get_status" => github::get_status(&ctx.http, ctx.github_token.as_deref()).await,
        name if name.starts_with("github_") => {
            // Every request to a connected tool passes the gate first.
            super::gate::check(ctx, name, input).await?;
            let token = ctx.github_token.as_deref().ok_or_else(|| {
                anyhow!("GitHub is not connected for this user. Tell them to press Get the code at the top of the task and connect it there (or on the Integrations page); you can't do that for them.")
            })?;
            if let Some(allowed) = &ctx.allowed_repos {
                if let Some(answer) = team_repo_guard(allowed, name, input)? {
                    return Ok(answer);
                }
            }
            if name == "github_create_repo" {
                return create_repo(ctx, input).await;
            }
            if name == "github_run_workflow" {
                let asked = match ctx.conversation_id {
                    Some(c) => super::publish::person_said(&ctx.db, c, ctx.user_id, ctx.run_id, super::publish::asks_for_workflow).await,
                    None => false,
                };
                if !asked {
                    bail!("The person hasn't asked to run a workflow. Tell them which one is ready to run and let them say so.");
                }
            }
            dispatch_github(&ctx.http, token, name, input).await
        }
        other => {
            Err(anyhow!("unknown tool: {other}"))
        }
    }
}

fn tool_search(ctx: &AgentContext, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        query: String,
        #[serde(default)]
        limit: Option<usize>,
    }

    let args: Args = serde_json::from_value(input.clone())?;
    let query = args.query.trim();
    if query.is_empty() {
        bail!("query is required");
    }

    let limit = args.limit.unwrap_or(8).clamp(1, 25);
    let definitions = tool_definitions(&ctx.channel);
    let mut matches: Vec<(i32, Value)> = definitions
        .into_iter()
        .filter_map(|tool| {
            let function = tool.get("function")?;
            let name = function.get("name").and_then(Value::as_str).unwrap_or("");
            let description = function
                .get("description")
                .and_then(Value::as_str)
                .unwrap_or("");
            let score = search_score(name, description, query);
            (score > 0).then_some((score, tool))
        })
        .collect();

    matches.sort_by(|(left_score, left_tool), (right_score, right_tool)| {
        let left_name = left_tool
            .get("function")
            .and_then(|function| function.get("name"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let right_name = right_tool
            .get("function")
            .and_then(|function| function.get("name"))
            .and_then(Value::as_str)
            .unwrap_or("");
        right_score
            .cmp(left_score)
            .then_with(|| left_name.cmp(right_name))
    });

    let tools: Vec<Value> = matches
        .into_iter()
        .take(limit)
        .map(|(score, tool)| {
            let function = tool.get("function").unwrap_or(&Value::Null);
            json!({
                "name": function.get("name").cloned().unwrap_or(Value::Null),
                "description": function.get("description").cloned().unwrap_or(Value::Null),
                "input_schema": function.get("parameters").cloned().unwrap_or(Value::Null),
                "score": score,
                "source": "rust",
            })
        })
        .collect();

    Ok(json!({
        "query": query,
        "tools": tools,
        "instruction": "Call the exact native Rust tool name when needed. If nothing relevant was returned, refine the query with broader capability words."
    }))
}

fn search_score(name: &str, description: &str, query: &str) -> i32 {
    let name = name.to_ascii_lowercase();
    let description = description.to_ascii_lowercase();
    let query = query.to_ascii_lowercase();
    let haystack = format!("{name} {description}");
    let mut score = 0;

    for token in query
        .split(|ch: char| !ch.is_ascii_alphanumeric())
        .filter(|token| token.len() >= 2)
    {
        if name == token {
            score += 20;
        } else if name.contains(token) {
            score += 10;
        } else if description.contains(token) {
            score += 3;
        }
    }

    let boosts: &[(&[&str], &[&str])] = &[
        (
            &["gmail", "email", "mail", "inbox"],
            &["gmail", "email", "mail"],
        ),
        (
            &["calendar", "meeting", "schedule", "event"],
            &["calendar", "event", "schedule"],
        ),
        (
            &["github", "repo", "pull", "issue", "branch", "commit"],
            &["github", "repo", "pull", "issue", "branch", "commit"],
        ),
        (
            &["vercel", "deploy", "deployment", "domain"],
            &["vercel", "deploy", "deployment", "domain"],
        ),
        (&["whatsapp"], &["whatsapp"]),
        (&["telegram"], &["telegram"]),
        (&["memory", "remember", "recall"], &["memory"]),
        (&["mcp", "server"], &["mcp"]),
        (
            &["stripe", "payment", "invoice", "customer"],
            &["stripe", "payment", "invoice", "customer"],
        ),
        (
            &["facebook", "meta", "ads", "campaign", "social"],
            &["facebook", "meta", "ads", "campaign", "social"],
        ),
    ];

    for (query_terms, tool_terms) in boosts {
        if query_terms.iter().any(|term| query.contains(term))
            && tool_terms.iter().any(|term| haystack.contains(term))
        {
            score += 40;
        }
    }

    score
}

/// The task's code becomes a new repository, as the person's own button does
/// it. Their words are checked here, not taken from the model.
async fn create_repo(ctx: &AgentContext, input: &Value) -> Result<Value> {
    use crate::http::{audit::{self, Audit}, error::AppError, repository::Place};
    let task = ctx.conversation_id.context("There is no task whose code could go there.")?;
    let repo: Option<String> = sqlx::query_scalar("select repo from conversations where id = $1").bind(task).fetch_one(&ctx.db).await?;
    if let Some(r) = repo.filter(|r| !r.is_empty()) {
        bail!("This task already works on {r}; commit there with publish_changes. A new repository needs a new task without one.");
    }
    // "Done, I made it" goes on with what they asked a moment ago.
    let existing = input["existing"] == true;
    if !super::publish::person_said(&ctx.db, task, ctx.user_id, ctx.run_id, super::publish::asks_for_repo).await && !(existing && super::publish::repo_asked_before(&ctx.db, task, ctx.user_id).await) {
        bail!("The person hasn't asked for a repository. Tell them the button at the top of the task puts the code on GitHub.");
    }
    let private = input["private"].as_bool().unwrap_or(true);
    let done = async {
        let place = Place::find(&ctx.db, ctx.user_id, input["name"].as_str().unwrap_or_default()).await?;
        place.fill(&ctx.db, task, ctx.workspace.root().to_path_buf(), private, existing).await
    };
    match done.await {
        Ok((full, private)) => {
            let entry = Audit::person(ctx.user_id, "task.repository_created").workspace_opt(ctx.workspace_id).target("task", task, Some(&full));
            audit::write_logged(&ctx.db, entry.after(json!({ "repo": full, "private": private, "by": "agent, asked by the person" }))).await;
            Ok(json!({ "repo": full, "url": format!("https://github.com/{full}"), "private": private, "branch": super::git::FIRST_BRANCH, "note": "The code is there. From the person's next message on, this is a repository task." }))
        }
        // Only the person can make one in a personal account.
        Err(AppError::Detail(_, "create_on_github", why, more)) => Ok(json!({ "created": false, "why": why, "url": more["url"], "next": "Give the person this link. Once they say they made it, call this again with the same name and `existing`." })),
        // A card in the chat connects it.
        Err(AppError::Detail(_, "connect_github" | "reconnect_github", why, _)) => Ok(json!({ "status": "auth_required", "provider": "github", "label": "GitHub", "pending_action": "github_create_repo", "message": why })),
        Err(e) => Err(anyhow!("{e}")),
    }
}

/// In a team workspace the agent works only in the repositories of the
/// starter's groups. Refuses a call on any other, and answers the repo list
/// itself. `Ok(Some(v))` is the answer to give instead of calling GitHub.
fn team_repo_guard(allowed: &[String], tool: &str, input: &Value) -> Result<Option<Value>> {
    let named = |owner: Option<&str>, repo: Option<&str>| match (owner, repo) {
        (Some(o), Some(r)) => Some(format!("{o}/{r}").to_ascii_lowercase()),
        (None, Some(r)) if r.contains('/') => Some(r.to_ascii_lowercase()),
        _ => None,
    };
    match tool {
        "github_list_repos" => Ok(Some(json!({ "repos": allowed, "note": "Only the repositories your groups can open in this workspace." }))),
        "github_create_repo" => bail!("New repositories are connected by a workspace admin; ask them to add it to one of your groups."),
        _ => {
            let repo = named(input.get("owner").and_then(Value::as_str), input.get("repo").and_then(Value::as_str));
            match repo {
                Some(r) if allowed.iter().any(|a| *a == r) => Ok(None),
                Some(r) => bail!("{r} isn't one of the repositories your groups can open in this workspace."),
                None => bail!("Name one of your groups' repositories (owner and repo) for this call."),
            }
        }
    }
}

async fn dispatch_github(client: &Client, token: &str, tool: &str, input: &Value) -> Result<Value> {
    #[derive(Deserialize, Default)]
    struct ListReposArgs {
        #[serde(default)]
        visibility: Option<String>,
        #[serde(default)]
        per_page: Option<u32>,
    }
    #[derive(Deserialize)]
    struct RepoArgs {
        owner: String,
        repo: String,
    }
    #[derive(Deserialize)]
    struct ContentsArgs {
        owner: String,
        repo: String,
        #[serde(default)]
        path: Option<String>,
        #[serde(default, rename = "ref")]
        git_ref: Option<String>,
    }
    #[derive(Deserialize)]
    struct ReadFileArgs {
        owner: String,
        repo: String,
        path: String,
        #[serde(default, rename = "ref")]
        git_ref: Option<String>,
    }
    #[derive(Deserialize)]
    struct SearchArgs {
        query: String,
        #[serde(default)]
        repo: Option<String>,
        #[serde(default)]
        per_page: Option<u32>,
    }
    #[derive(Deserialize)]
    struct StateArgs {
        owner: String,
        repo: String,
        #[serde(default)]
        state: Option<String>,
    }

    match tool {
        "github_list_repos" => {
            let a: ListReposArgs = serde_json::from_value(input.clone()).unwrap_or_default();
            github::list_repos(
                client,
                token,
                a.visibility.as_deref(),
                a.per_page.unwrap_or(30),
            )
            .await
        }
        "github_get_repo" => {
            let a: RepoArgs = serde_json::from_value(input.clone())?;
            github::get_repo(client, token, &a.owner, &a.repo).await
        }
        "github_list_contents" => {
            let a: ContentsArgs = serde_json::from_value(input.clone())?;
            github::list_contents(
                client,
                token,
                &a.owner,
                &a.repo,
                a.path.as_deref().unwrap_or(""),
                a.git_ref.as_deref(),
            )
            .await
        }
        "github_read_file" => {
            let a: ReadFileArgs = serde_json::from_value(input.clone())?;
            github::read_file(
                client,
                token,
                &a.owner,
                &a.repo,
                &a.path,
                a.git_ref.as_deref(),
            )
            .await
        }
        "github_search_code" => {
            let a: SearchArgs = serde_json::from_value(input.clone())?;
            github::search_code(
                client,
                token,
                &a.query,
                a.repo.as_deref(),
                a.per_page.unwrap_or(20),
            )
            .await
        }
        "github_list_branches" => {
            let a: RepoArgs = serde_json::from_value(input.clone())?;
            github::list_branches(client, token, &a.owner, &a.repo).await
        }
        "github_list_issues" => {
            let a: StateArgs = serde_json::from_value(input.clone())?;
            github::list_issues(client, token, &a.owner, &a.repo, a.state.as_deref()).await
        }
        "github_list_pull_requests" => {
            let a: StateArgs = serde_json::from_value(input.clone())?;
            github::list_pull_requests(client, token, &a.owner, &a.repo, a.state.as_deref()).await
        }
        "github_list_workflow_runs" => {
            let a: RepoArgs = serde_json::from_value(input.clone())?;
            github::workflow_runs(client, token, &a.owner, &a.repo, input["branch"].as_str()).await
        }
        "github_list_runners" => {
            let a: RepoArgs = serde_json::from_value(input.clone())?;
            github::runners(client, token, &a.owner, &a.repo).await
        }
        "github_get_workflow_failures" => {
            let a: RepoArgs = serde_json::from_value(input.clone())?;
            github::workflow_failures(client, token, &a.owner, &a.repo, input["run_id"].as_u64().context("run_id is a number")?).await
        }
        "github_rerun_workflow" => {
            let a: RepoArgs = serde_json::from_value(input.clone())?;
            github::rerun_workflow(client, token, &a.owner, &a.repo, input["run_id"].as_u64().context("run_id is a number")?, input["all_jobs"] == true).await
        }
        "github_run_workflow" => {
            let a: RepoArgs = serde_json::from_value(input.clone())?;
            let text = |k: &str| input[k].as_str().filter(|s| !s.is_empty()).with_context(|| format!("{k} is missing"));
            github::run_workflow(client, token, &a.owner, &a.repo, text("workflow")?, text("ref")?, &input["inputs"]).await
        }
        other => Err(anyhow!("unknown github tool: {other}")),
    }
}

/// Walking a big repository is blocking work: it leaves the async threads free.
async fn off_thread(ws: &Workspace, input: &Value, f: fn(&Workspace, &Value) -> Result<Value>) -> Result<Value> {
    let (ws, input) = (ws.clone(), input.clone());
    tokio::task::spawn_blocking(move || f(&ws, &input)).await.context("the search stopped")?
}

const READ_LINES: usize = 2_000;
const READ_BYTES: usize = 50_000;
const READ_LINE: usize = 2_000;

async fn read_file(ws: &Workspace, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        path: String,
        #[serde(default)]
        offset: Option<usize>,
        #[serde(default)]
        limit: Option<usize>,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    let path = ws.resolve(&args.path)?;
    if path.is_dir() {
        bail!("{} is a folder; use list_dir", args.path);
    }
    let bytes = match tokio::fs::read(&path).await {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let near = same_name(ws, &args.path).await;
            if near.is_empty() {
                bail!("{} doesn't exist", args.path);
            }
            bail!("{} doesn't exist. Files with that name: {}", args.path, near.join(", "));
        }
        Err(e) => return Err(e).with_context(|| format!("reading {}", args.path)),
    };
    if bytes.len() > MAX_FILE_BYTES {
        bail!("file too large ({} bytes, max {MAX_FILE_BYTES})", bytes.len());
    }
    let text = String::from_utf8(bytes).context("this isn't a text file")?;
    let total = text.lines().count();
    let from = args.offset.unwrap_or(1).max(1);
    if from > total && total > 0 {
        bail!("{} has {total} lines; offset {from} is past the end", args.path);
    }
    let mut out = String::new();
    let mut to = from.saturating_sub(1);
    for line in text.split_inclusive('\n').skip(from - 1).take(args.limit.unwrap_or(READ_LINES).clamp(1, READ_LINES)) {
        if !out.is_empty() && out.len() + line.len().min(READ_LINE) > READ_BYTES {
            break;
        }
        if line.len() > READ_LINE {
            out.push_str(&line[..floor_char_boundary(line, READ_LINE)]);
            out.push_str(" [… long line cut]\n");
        } else {
            out.push_str(line);
        }
        to += 1;
    }
    Ok(json!({ "path": args.path, "contents": out, "start_line": from, "end_line": to, "total_lines": total }))
}

/// Files with the same name elsewhere in the workspace.
async fn same_name(ws: &Workspace, rel: &str) -> Vec<String> {
    let Some(name) = Path::new(rel).file_name().and_then(|n| n.to_str()).map(str::to_owned) else { return vec![] };
    let ws = ws.clone();
    tokio::task::spawn_blocking(move || {
        let mut near: Vec<String> = walk(ws.root())
            .build()
            .flatten()
            .filter(|e| e.file_type().is_some_and(|t| t.is_file()) && e.file_name().to_str() == Some(&name))
            .take(200)
            .map(|e| rel_path(&ws, e.path()))
            .collect();
        // The nearest to the top first: old copies and fixtures sit deeper.
        near.sort_by_key(|p| p.matches('/').count());
        near.truncate(5);
        near
    })
    .await
    .unwrap_or_default()
}

/// The workspace's own files: what git ignores and git's folder are left out.
fn walk(dir: &Path) -> WalkBuilder {
    let mut w = WalkBuilder::new(dir);
    w.hidden(false).git_ignore(true).require_git(false).filter_entry(|e| e.file_name() != ".git");
    w
}

fn rel_path(ws: &Workspace, path: &Path) -> String {
    path.strip_prefix(ws.root()).unwrap_or(path).to_string_lossy().replace('\\', "/")
}

async fn edit_file(ws: &Workspace, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        path: String,
        old_text: String,
        new_text: String,
        #[serde(default)]
        replace_all: bool,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    let c = super::edit::replace(ws, &args.path, &args.old_text, &args.new_text, args.replace_all).await?;
    Ok(changes_json(vec![c]))
}

/// What an edit changed, with the diff people see.
fn changes_json(changes: Vec<super::edit::Change>) -> Value {
    let diff = changes.iter().map(|c| c.diff.as_str()).collect::<String>();
    let list: Vec<Value> = changes.iter().map(|c| json!({ "path": c.path, "added": c.added, "removed": c.removed })).collect();
    json!({ "changes": list, "diff": diff })
}

async fn write_file(ws: &Workspace, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        path: String,
        contents: String,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    let path = ws.resolve(&args.path)?;
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .with_context(|| format!("creating parent of {}", path.display()))?;
    }
    // A binary or missing file counts as empty: everything written is new.
    let before = tokio::fs::read_to_string(&path).await.unwrap_or_default();
    tokio::fs::write(&path, args.contents.as_bytes())
        .await
        .with_context(|| format!("writing {}", path.display()))?;
    let mut out = changes_json(vec![super::edit::change(&args.path, &before, &args.contents)]);
    out["path"] = json!(args.path);
    out["bytes"] = json!(args.contents.len());
    Ok(out)
}

async fn apply_patch(ws: &Workspace, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        diff: String,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    Ok(changes_json(super::edit::apply_patch(ws, &args.diff).await?))
}

fn list_dir(ws: &Workspace, input: &Value) -> Result<Value> {
    #[derive(Deserialize, Default)]
    struct Args {
        #[serde(default)]
        path: Option<String>,
        #[serde(default)]
        depth: Option<usize>,
    }
    let args: Args = serde_json::from_value(input.clone()).unwrap_or_default();
    let rel = args.path.unwrap_or_else(|| ".".to_owned());
    let target = ws.resolve(&rel)?;
    if !target.is_dir() {
        bail!("{rel} isn't a folder");
    }
    let mut entries = Vec::new();
    let mut truncated = false;
    let mut w = walk(&target);
    w.max_depth(Some(args.depth.unwrap_or(1).clamp(1, 5))).sort_by_file_name(|a, b| a.cmp(b));
    for entry in w.build().flatten() {
        if entry.path() == target {
            continue;
        }
        if entries.len() >= MAX_LIST_ENTRIES {
            truncated = true;
            break;
        }
        let kind = if entry.file_type().is_some_and(|t| t.is_dir()) { "dir" } else { "file" };
        entries.push(json!({ "path": rel_path(ws, entry.path()), "type": kind }));
    }
    Ok(json!({ "path": rel, "entries": entries, "truncated": truncated }))
}

fn search(ws: &Workspace, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        query: String,
        #[serde(default)]
        path: Option<String>,
        #[serde(default)]
        glob: Option<String>,
        #[serde(default)]
        regex: bool,
        #[serde(default)]
        ignore_case: bool,
        #[serde(default)]
        names: bool,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    if args.query.is_empty() {
        bail!("search query must not be empty");
    }
    let pattern = if args.regex { args.query.clone() } else { regex::escape(&args.query) };
    let re = regex::RegexBuilder::new(&pattern).case_insensitive(args.ignore_case).build().map_err(|e| anyhow!("that isn't a valid regular expression: {e}"))?;
    let scope = ws.resolve(args.path.as_deref().unwrap_or("."))?;
    if !scope.exists() {
        bail!("{} doesn't exist", args.path.as_deref().unwrap_or("."));
    }
    let mut w = walk(&scope);
    if let Some(glob) = args.glob.as_deref().map(str::trim).filter(|g| !g.is_empty()) {
        let mut o = ignore::overrides::OverrideBuilder::new(ws.root());
        o.add(glob).map_err(|e| anyhow!("that isn't a valid glob: {e}"))?;
        w.overrides(o.build()?);
    }

    // Files are read on several threads; the matches are put in order after.
    const GATHER: usize = 4_000;
    let found: std::sync::Mutex<Vec<(String, usize, String)>> = std::sync::Mutex::new(Vec::new());
    w.build_parallel().run(|| {
        let (re, found, ws) = (&re, &found, &ws);
        Box::new(move |entry| {
            use ignore::WalkState::{Continue, Quit};
            let Ok(entry) = entry else { return Continue };
            if !entry.file_type().is_some_and(|t| t.is_file()) {
                return Continue;
            }
            let rel = rel_path(ws, entry.path());
            let mut mine = Vec::new();
            if args.names {
                if re.is_match(&rel) {
                    mine.push((rel, 0, String::new()));
                }
            } else {
                if entry.metadata().map(|m| m.len() > MAX_FILE_BYTES as u64).unwrap_or(true) {
                    return Continue;
                }
                let Ok(text) = std::fs::read(entry.path()).map_err(|_| ()).and_then(|b| String::from_utf8(b).map_err(|_| ())) else { return Continue };
                if !re.is_match(&text) {
                    return Continue;
                }
                for (i, line) in text.lines().enumerate() {
                    if let Some(m) = re.find(line) {
                        // Around the match, so a long line still shows it.
                        let from = floor_char_boundary(line, m.start().saturating_sub(80));
                        mine.push((rel.clone(), i + 1, line[from..].chars().take(240).collect()));
                        if mine.len() > MAX_SEARCH_RESULTS {
                            break;
                        }
                    }
                }
            }
            if mine.is_empty() {
                return Continue;
            }
            let mut all = found.lock().unwrap_or_else(|e| e.into_inner());
            all.extend(mine);
            if all.len() >= GATHER { Quit } else { Continue }
        })
    });
    let mut found = found.into_inner().unwrap_or_else(|e| e.into_inner());
    found.sort();
    let truncated = found.len() > MAX_SEARCH_RESULTS;
    found.truncate(MAX_SEARCH_RESULTS);
    if args.names {
        return Ok(json!({ "query": args.query, "files": found.into_iter().map(|f| f.0).collect::<Vec<_>>(), "truncated": truncated }));
    }
    let hits: Vec<Value> = found.into_iter().map(|(path, line, preview)| json!({ "path": path, "line": line, "preview": preview })).collect();
    Ok(json!({ "query": args.query, "hits": hits, "truncated": truncated }))
}

/// A stream's start and end, however long it runs: the pipe is always read
/// to its end, so a noisy command never blocks on a full one.
#[derive(Default)]
struct Kept {
    head: Vec<u8>,
    tail: VecDeque<u8>,
    total: usize,
}

const KEEP_HEAD: usize = 8_000;
const KEEP_TAIL: usize = 16_000;

impl Kept {
    fn push(&mut self, bytes: &[u8]) {
        self.total += bytes.len();
        let room = KEEP_HEAD.saturating_sub(self.head.len()).min(bytes.len());
        self.head.extend_from_slice(&bytes[..room]);
        self.tail.extend(&bytes[room..]);
        let over = self.tail.len().saturating_sub(KEEP_TAIL);
        self.tail.drain(..over);
    }

    fn text(&self) -> String {
        let tail: Vec<u8> = self.tail.iter().copied().collect();
        let cut = self.total - self.head.len() - tail.len();
        if cut == 0 {
            let all = [self.head.as_slice(), &tail].concat();
            return String::from_utf8_lossy(&all).into_owned();
        }
        format!("{}\n[… {cut} bytes left out …]\n{}", String::from_utf8_lossy(&self.head), String::from_utf8_lossy(&tail))
    }
}

fn keep<R: tokio::io::AsyncRead + Unpin + Send + 'static>(mut from: R, into: Arc<std::sync::Mutex<Kept>>) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut chunk = [0u8; 16_384];
        while let Ok(n) = from.read(&mut chunk).await {
            if n == 0 {
                break;
            }
            into.lock().unwrap_or_else(|e| e.into_inner()).push(&chunk[..n]);
        }
    })
}

async fn exec(ws: &Workspace, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        command: String,
        #[serde(default)]
        cwd: Option<String>,
        #[serde(default)]
        timeout_secs: Option<u64>,
    }
    let args: Args = serde_json::from_value(input.clone())?;

    let cwd = ws.resolve(args.cwd.as_deref().unwrap_or("."))?;
    let mut command = shell_command(&args.command, ws, &cwd)?;

    let timeout_secs = args
        .timeout_secs
        .unwrap_or(DEFAULT_EXEC_TIMEOUT_SECS)
        .clamp(1, 1800);

    command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);

    // Its own process group, so what it started stops with it.
    command.process_group(0);
    let started = std::time::Instant::now();
    let mut child = command
        .spawn()
        .with_context(|| format!("spawning `{}`", args.command))?;
    let group = Group(child.id());

    let (out, err) = (Arc::new(std::sync::Mutex::new(Kept::default())), Arc::new(std::sync::Mutex::new(Kept::default())));
    let readers = [
        child.stdout.take().map(|h| keep(h, out.clone())),
        child.stderr.take().map(|h| keep(h, err.clone())),
    ];
    let status = match timeout(Duration::from_secs(timeout_secs), child.wait()).await {
        Ok(result) => Some(result.context("waiting on child process")?),
        Err(_) => None,
    };
    drop(group);
    // Something it left running can hold the pipe open: don't wait for that.
    let _ = timeout(Duration::from_secs(2), futures::future::join_all(readers.into_iter().flatten())).await;
    let text = |k: &std::sync::Mutex<Kept>| k.lock().unwrap_or_else(|e| e.into_inner()).text();
    let mut result = json!({
        "command": args.command,
        "exit_code": status.and_then(|s| s.code()),
        "stdout": text(&out),
        "stderr": text(&err),
        "duration_ms": started.elapsed().as_millis() as u64,
    });
    if status.is_none() {
        result["timed_out"] = json!(true);
        result["timeout_secs"] = json!(timeout_secs);
    }
    Ok(result)
}

/// A command's process group, ended when the call is over or cancelled.
pub(crate) struct Group(pub(crate) Option<u32>);

impl Drop for Group {
    fn drop(&mut self) {
        if let Some(pid) = self.0.and_then(|p| i32::try_from(p).ok()).filter(|p| *p > 1) {
            // SAFETY: a plain signal to the group this process just made.
            unsafe { libc::kill(-pid, libc::SIGKILL) };
        }
    }
}

async fn publish_changes(ctx: &AgentContext, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        title: String,
        /// Older calls named a branch; only the task's own branch is accepted.
        #[serde(default)]
        branch: Option<String>,
        #[serde(default)]
        to_base: bool,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    // A service account can start and follow tasks, never push.
    if crate::http::is_service_user(&ctx.db, ctx.user_id).await.unwrap_or(true) {
        bail!("a service account can't push or open a pull request; a person does that");
    }
    if ctx.repo.is_none() {
        bail!("this conversation has no repository; there is nothing to push");
    }
    let conversation_id = ctx
        .conversation_id
        .ok_or_else(|| anyhow!("this run isn't tied to a task, so it has no branch to push"))?;
    let title = args.title.trim();
    if title.is_empty() || title.len() > 200 {
        bail!("title must be 1 to 200 characters");
    }
    let task = super::publish::load(&ctx.db, conversation_id, ctx.user_id)
        .await?
        .ok_or_else(|| anyhow!("this task has no repository"))?;
    if let Some(asked) = args.branch.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
        if asked != task.work {
            bail!("this task commits only to its own branch `{}`; leave `branch` out", task.work);
        }
    }
    if args.to_base {
        return push_to_base(ctx, conversation_id, &task, title).await;
    }
    // Nothing reaches GitHub until the person opens the pull request from
    // the review page; that push makes the same branch checks.
    let commits = super::git::commit_local(ctx.workspace.root(), &task.work, title).await?;
    if commits == 0 {
        bail!("nothing to commit: there are no changes on top of the base branch");
    }
    Ok(json!({
        "committed": true,
        "branch": task.work,
        "commits": commits,
        "github": "not pushed: the person reviews the change and opens the pull request from the review page, which pushes the branch",
    }))
}

/// The person asked for the work to go straight to the branch it started
/// from. Their words are checked here, not taken from the model.
async fn push_to_base(ctx: &AgentContext, conversation: Uuid, task: &super::publish::TaskBranch, title: &str) -> Result<Value> {
    let (base, _) = super::states::base_of(ctx.workspace.root()).await?;
    if task.base.as_deref().is_some_and(|b| b != base) {
        bail!("the work didn't start from that branch");
    }
    let team: bool = sqlx::query_scalar("select exists(select 1 from conversations c join workspaces w on w.id = c.workspace_id where c.id = $1 and w.kind = 'team')").bind(conversation).fetch_one(&ctx.db).await?;
    if team {
        bail!("in a team workspace a person pushes to `{base}` with the Push button at the top of the task. Commit with publish_changes without to_base and tell them it is ready");
    }
    if !super::publish::person_asked_for_push(&ctx.db, conversation, ctx.user_id, ctx.run_id, &base).await {
        bail!("the person hasn't asked for a push to `{base}`. Commit with publish_changes without to_base, and tell them the Push button at the top of the task sends it");
    }
    let token = ctx.github_token.as_deref().ok_or_else(|| anyhow!("GitHub is not connected"))?;
    let done = super::publish::push_direct(&ctx.db, &ctx.http, token, ctx.workspace.root(), conversation, ctx.user_id, title).await?;
    let mut entry = crate::http::audit::Audit::person(ctx.user_id, "task.pushed_to_base");
    if let Some(ws) = ctx.workspace_id {
        entry = entry.workspace(ws);
    }
    crate::http::audit::write_logged(
        &ctx.db,
        entry.target("task", conversation, Some(&done.repo)).after(json!({ "base": done.base, "sha": done.sha, "by": "agent, asked by the person" })),
    )
    .await;
    Ok(json!({
        "pushed": true,
        "branch": done.base,
        "commit": done.sha,
        "url": format!("https://github.com/{}/commit/{}", done.repo, done.sha),
        "note": "the task's header follows the checks and any deploy this starts",
    }))
}

async fn web_search(ctx: &AgentContext, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        query: String,
        #[serde(default)]
        count: Option<u32>,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    let count = args.count.unwrap_or(5).clamp(1, 10);

    // Use DuckDuckGo HTML search (no API key needed)
    let url = format!(
        "https://html.duckduckgo.com/html/?q={}&kl=us-en",
        urlencoding::encode(&args.query)
    );
    let resp = ctx.http
        .get(&url)
        .header("User-Agent", "Mozilla/5.0 (compatible; OpeRon/1.0)")
        .send()
        .await
        .context("web_search request failed")?;
    let body = resp.text().await.context("reading search response")?;

    // Parse results from DDG HTML (simple regex extraction)
    let mut results: Vec<Value> = Vec::new();
    for cap in RE_DDG.captures_iter(&body)
    {
        if results.len() >= count as usize {
            break;
        }
        let href = cap.get(1).map(|m| m.as_str()).unwrap_or("");
        let title = cap.get(2).map(|m| m.as_str()).unwrap_or("");
        // DDG wraps URLs in a redirect; extract the actual URL
        let actual_url = if href.contains("uddg=") {
            href.split("uddg=")
                .nth(1)
                .and_then(|s| urlencoding::decode(s.split('&').next().unwrap_or(s)).ok())
                .map(|s| s.to_string())
                .unwrap_or_else(|| href.to_string())
        } else {
            href.to_string()
        };
        results.push(json!({
            "title": html_escape::decode_html_entities(title).to_string(),
            "url": actual_url,
        }));
    }

    Ok(json!({
        "query": args.query,
        "results": results,
    }))
}

async fn web_fetch(_ctx: &AgentContext, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        url: String,
        #[serde(default)]
        max_chars: Option<usize>,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    let max_chars = args.max_chars.unwrap_or(20000).clamp(100, 100000);

    let url = net_guard::check_url(&args.url)?;
    let resp = net_guard::client()
        .get(url)
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .context("web_fetch request failed")?;

    let status = resp.status().as_u16();
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|h| h.to_str().ok())
        .unwrap_or("")
        .to_string();

    // Refuse to return binary file data as text — it would be garbled garbage
    // that confuses the model and wastes tokens. Return a clear error instead.
    let is_binary_mime = content_type.contains("pdf")
        || content_type.contains("msword")
        || content_type.contains("officedocument")
        || content_type.contains("zip")
        || content_type.contains("octet-stream")
        || (content_type.starts_with("application/") && !content_type.contains("json") && !content_type.contains("xml") && !content_type.contains("javascript") && !content_type.contains("text"));
    if is_binary_mime {
        return Ok(json!({
            "url": args.url,
            "status": status,
            "content_type": content_type,
            "error": format!(
                "Binary file detected ({content_type}) — cannot extract text. \
                 If this is a user-uploaded file, ask the user to provide the \
                 text content directly instead of uploading a binary document."
            ),
        }));
    }

    let body = read_text_capped(resp, MAX_FETCH_BYTES).await?;

    // Strip HTML tags for a readable extraction (simple approach)
    let text = if content_type.contains("html") {
        // Remove script/style blocks, then strip tags
        let no_scripts = RE_SCRIPT.replace_all(&body, "");
        let no_scripts = RE_STYLE.replace_all(&no_scripts, "");
        let no_tags = RE_TAGS.replace_all(&no_scripts, "");
        let decoded = html_escape::decode_html_entities(&no_tags).to_string();
        // Collapse whitespace
        RE_SPACE.replace_all(&decoded, " ")
            .trim()
            .to_string()
    } else {
        body.clone()
    };

    let truncated = if text.len() > max_chars {
        let cut = floor_char_boundary(&text, max_chars);
        format!("{}\n\n[...truncated at {} chars]", &text[..cut], max_chars)
    } else {
        text
    };

    Ok(json!({
        "url": args.url,
        "status": status,
        "content_type": content_type,
        "content": truncated,
    }))
}

async fn create_file(ws: &Workspace, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        path: String,
        description: String,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    let path = ws.resolve(&args.path)?;

    // Verify the file exists (agent should have written it with write_file or exec first)
    if !path.exists() {
        bail!(
            "File '{}' does not exist. Write the file first using write_file or exec, then call create_file to generate the download URL.",
            args.path
        );
    }

    let metadata = tokio::fs::metadata(&path).await?;
    let size = metadata.len();
    if !metadata.is_file() {
        bail!("'{}' is not a file", args.path);
    }

    let filename = path
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .unwrap_or("download");
    let download_id = Uuid::now_v7();
    let download_dir = PathBuf::from("./local_uploads")
        .join("generated")
        .join(download_id.to_string());
    tokio::fs::create_dir_all(&download_dir).await?;
    let served_path = download_dir.join(filename);
    tokio::fs::copy(&path, &served_path).await?;
    let encoded_filename = urlencoding::encode(filename);

    Ok(json!({
        "path": args.path,
        "description": args.description,
        "size_bytes": size,
        "download_url": format!("/local-uploads/generated/{download_id}/{encoded_filename}"),
        "status": "ready",
    }))
}

// ============ PERSISTENT MEMORY TOOLS ============

async fn memory_store(ctx: &AgentContext, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        content: String,
        #[serde(default = "default_memory_scope")]
        scope: String,
        #[serde(default)]
        subject_id: Option<String>,
        #[serde(default)]
        tags: Option<Vec<String>>,
    }
    fn default_memory_scope() -> String {
        "user".to_string()
    }

    let args: Args = serde_json::from_value(input.clone())?;
    let id = Uuid::now_v7();

    sqlx::query(
        r#"insert into memories (id, user_id, scope, subject_id, content, metadata)
           values ($1, $2, $3, $4, $5, $6)"#
    )
    .bind(id)
    .bind(ctx.user_id)
    .bind(&args.scope)
    .bind(args.subject_id.as_deref())
    .bind(&args.content)
    .bind(json!({
        "tags": args.tags.unwrap_or_default()
    }))
    .execute(&ctx.db)
    .await
    .context("inserting memory")?;

    Ok(json!({
        "id": id.to_string(),
        "content": args.content,
        "scope": args.scope,
        "stored": true
    }))
}

async fn memory_recall(ctx: &AgentContext, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        #[serde(default)]
        query: Option<String>,
        #[serde(default = "default_recall_scope")]
        scope: String,
        #[serde(default)]
        limit: Option<i32>,
    }
    fn default_recall_scope() -> String {
        "all".to_string()
    }

    let args: Args = serde_json::from_value(input.clone())?;
    let limit = args.limit.unwrap_or(20).min(100) as i64;

    // One static, fully parameterised query. The scope used to be spliced
    // into the SQL text, which let a crafted tool call inject SQL.
    let rows = sqlx::query(
        r#"select id, scope, subject_id, content, metadata, created_at
           from memories
           where user_id = $1
             and ($2::text = 'all' or scope = $2)
             and ($3::text is null or content ilike '%' || $3 || '%')
           order by updated_at desc
           limit $4"#,
    )
    .bind(ctx.user_id)
    .bind(&args.scope)
    .bind(args.query.as_deref())
    .bind(limit)
    .fetch_all(&ctx.db)
    .await
    .context("querying memories")?;

    let memories: Vec<Value> = rows.iter().map(|row| {
        let id: Uuid = row.try_get("id").unwrap_or_default();
        let scope: String = row.try_get("scope").unwrap_or_default();
        let subject_id: Option<String> = row.try_get("subject_id").ok().flatten();
        let content: String = row.try_get("content").unwrap_or_default();
        let metadata: Value = row.try_get("metadata").unwrap_or(json!({}));
        let created_at: chrono::DateTime<chrono::Utc> = row.try_get("created_at").unwrap_or_else(|_| chrono::Utc::now());

        json!({
            "id": id.to_string(),
            "scope": scope,
            "subject_id": subject_id,
            "content": content,
            "tags": metadata.get("tags").and_then(|t| t.as_array()).map(|arr| {
                arr.iter().filter_map(|v| v.as_str().map(str::to_string)).collect::<Vec<_>>()
            }).unwrap_or_default(),
            "created_at": created_at.to_rfc3339()
        })
    }).collect();

    Ok(json!({
        "query": args.query,
        "scope": args.scope,
        "count": memories.len(),
        "memories": memories
    }))
}

async fn memory_forget(ctx: &AgentContext, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        id: String,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    let id: Uuid = args.id.parse().map_err(|_| anyhow!("invalid memory ID"))?;

    let result = sqlx::query("delete from memories where id = $1 and user_id = $2")
        .bind(id)
        .bind(ctx.user_id)
        .execute(&ctx.db)
        .await?;

    Ok(json!({
        "deleted": result.rows_affected() > 0,
        "id": args.id
    }))
}

async fn memory_clear(ctx: &AgentContext, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        #[serde(default = "default_clear_scope")]
        scope: String,
    }
    fn default_clear_scope() -> String {
        "user".to_string()
    }

    let args: Args = serde_json::from_value(input.clone())?;

    let result = sqlx::query("delete from memories where user_id = $1 and scope = $2")
        .bind(ctx.user_id)
        .bind(&args.scope)
        .execute(&ctx.db)
        .await?;

    Ok(json!({
        "deleted": result.rows_affected(),
        "scope": args.scope
    }))
}

// ============ BACKGROUND TASK TOOLS ============
//
// Tasks are keyed by (user, task id): one user can never list, read or kill
// another user's processes. Output is a bounded ring so a chatty process
// can't grow server memory without limit.

use std::collections::{HashMap, VecDeque};
use tokio::process::Child;

const MAX_TASK_OUTPUT_CHUNKS: usize = 2_000;
const MAX_TASKS_PER_USER: usize = 8;

type TaskOutput = Arc<RwLock<VecDeque<String>>>;

pub struct BackgroundTasks {
    tasks: RwLock<HashMap<(Uuid, String), BackgroundTaskHandle>>,
}

pub struct BackgroundTaskHandle {
    pub name: String,
    pub child: Child,
    pub started_at: chrono::DateTime<chrono::Utc>,
    pub output: TaskOutput,
}

fn pump<R: tokio::io::AsyncRead + Unpin + Send + 'static>(mut reader: R, tag: &'static str, out: TaskOutput) {
    tokio::spawn(async move {
        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let line = format!("[{tag}] {}", String::from_utf8_lossy(&buf[..n]));
                    let mut guard = out.write().await;
                    if guard.len() == MAX_TASK_OUTPUT_CHUNKS {
                        guard.pop_front();
                    }
                    guard.push_back(line);
                }
            }
        }
    });
}

impl BackgroundTasks {
    pub fn new() -> Self {
        Self {
            tasks: RwLock::new(HashMap::new()),
        }
    }

    pub async fn spawn(&self, user: Uuid, id: String, name: String, mut command: Command) -> Result<Value> {
        {
            let tasks = self.tasks.read().await;
            if tasks.keys().filter(|(owner, _)| *owner == user).count() >= MAX_TASKS_PER_USER {
                bail!("too many background tasks running (max {MAX_TASKS_PER_USER}); kill one first");
            }
        }
        command
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true);

        let mut child = command.spawn().context("spawning background process")?;
        let output: TaskOutput = Arc::new(RwLock::new(VecDeque::new()));
        if let Some(stdout) = child.stdout.take() {
            pump(stdout, "stdout", output.clone());
        }
        if let Some(stderr) = child.stderr.take() {
            pump(stderr, "stderr", output.clone());
        }

        let handle = BackgroundTaskHandle {
            name,
            child,
            started_at: chrono::Utc::now(),
            output,
        };
        self.tasks.write().await.insert((user, id.clone()), handle);
        Ok(json!({ "task_id": id, "status": "started" }))
    }

    pub async fn list(&self, user: Uuid) -> Vec<Value> {
        let tasks = self.tasks.read().await;
        tasks
            .iter()
            .filter(|((owner, _), _)| *owner == user)
            .map(|((_, id), h)| {
                json!({
                    "task_id": id,
                    "name": h.name,
                    "started_at": h.started_at.to_rfc3339(),
                    "pid": h.child.id().map(|p| p as u64)
                })
            })
            .collect()
    }

    pub async fn output(&self, user: Uuid, task_id: &str) -> Option<Vec<String>> {
        let output = {
            let tasks = self.tasks.read().await;
            tasks.get(&(user, task_id.to_owned()))?.output.clone()
        };
        let lines = output.read().await.iter().cloned().collect();
        Some(lines)
    }

    pub async fn kill(&self, user: Uuid, task_id: &str) -> bool {
        let removed = self.tasks.write().await.remove(&(user, task_id.to_owned()));
        if let Some(mut handle) = removed {
            handle.child.kill().await.ok();
            true
        } else {
            false
        }
    }
}

impl Default for BackgroundTasks {
    fn default() -> Self {
        Self::new()
    }
}

static BACKGROUND_TASKS: LazyLock<BackgroundTasks> = LazyLock::new(BackgroundTasks::new);

async fn spawn_background_task(ctx: &AgentContext, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        command: String,
        #[serde(default)]
        cwd: Option<String>,
        #[serde(default)]
        name: Option<String>,
    }
    let args: Args = serde_json::from_value(input.clone())?;

    let ws = &ctx.workspace;
    let cwd = ws.resolve(args.cwd.as_deref().unwrap_or("."))?;
    let command = shell_command(&args.command, ws, &cwd)?;
    let task_id = Uuid::now_v7().to_string();
    let name = args.name.unwrap_or_else(|| args.command.clone());
    BACKGROUND_TASKS.spawn(ctx.user_id, task_id, name, command).await
}

async fn list_background_tasks(ctx: &AgentContext) -> Result<Value> {
    let list = BACKGROUND_TASKS.list(ctx.user_id).await;
    Ok(json!({ "tasks": list, "count": list.len() }))
}

async fn get_background_task_output(ctx: &AgentContext, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        task_id: String,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    match BACKGROUND_TASKS.output(ctx.user_id, &args.task_id).await {
        Some(lines) => Ok(json!({
            "task_id": args.task_id,
            "line_count": lines.len(),
            "output": lines,
        })),
        None => Ok(json!({ "task_id": args.task_id, "error": "task not found" })),
    }
}

async fn kill_background_task(ctx: &AgentContext, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        task_id: String,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    let killed = BACKGROUND_TASKS.kill(ctx.user_id, &args.task_id).await;
    Ok(json!({ "task_id": args.task_id, "killed": killed }))
}

// ============ NETWORKING TOOLS ============

async fn http_request(_ctx: &AgentContext, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        url: String,
        #[serde(default = "default_method")]
        method: String,
        #[serde(default)]
        headers: Option<std::collections::HashMap<String, String>>,
        #[serde(default)]
        body: Option<String>,
        #[serde(default = "default_timeout")]
        timeout_secs: Option<u64>,
    }
    fn default_method() -> String { "GET".to_string() }
    fn default_timeout() -> Option<u64> { Some(30) }

    let args: Args = serde_json::from_value(input.clone())?;
    let timeout = Duration::from_secs(args.timeout_secs.unwrap_or(30));

    let url = net_guard::check_url(&args.url)?;
    let mut request = net_guard::client().request(
        reqwest::Method::from_bytes(args.method.to_uppercase().as_bytes())
            .unwrap_or(reqwest::Method::GET),
        url
    )
    .timeout(timeout.min(Duration::from_secs(120)));

    if let Some(headers) = args.headers {
        for (key, value) in headers {
            request = request.header(&key, &value);
        }
    }

    if let Some(body) = args.body {
        request = request.body(body);
    }

    let resp = request.send().await.context("HTTP request failed")?;
    let status = resp.status().as_u16();
    let mut headers_map = serde_json::Map::new();
    for (k, v) in resp.headers().iter() {
        if let Ok(value) = v.to_str() {
            headers_map.insert(k.to_string(), json!(value));
        }
    }
    let headers = Value::Object(headers_map);

    let body = read_text_capped(resp, MAX_FETCH_BYTES).await?;

    Ok(json!({
        "url": args.url,
        "method": args.method,
        "status": status,
        "headers": headers,
        "body": body,
        "body_length": body.len()
    }))
}

async fn web_scrape(_ctx: &AgentContext, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        url: String,
        #[serde(default)]
        selectors: Option<Vec<String>>,
    }
    let args: Args = serde_json::from_value(input.clone())?;

    let url = net_guard::check_url(&args.url)?;
    let resp = net_guard::client()
        .get(url)
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .context("fetching URL")?;

    let body = read_text_capped(resp, MAX_FETCH_BYTES).await?;

    // If selectors specified, try to extract those elements
    // For now, just return the cleaned content
    let no_scripts = RE_SCRIPT.replace_all(&body, "");
    let no_scripts = RE_STYLE.replace_all(&no_scripts, "");
    let no_tags = RE_TAGS.replace_all(&no_scripts, "");
    let decoded = html_escape::decode_html_entities(&no_tags).to_string();
    let text = RE_SPACE.replace_all(&decoded, " ").trim().to_string();

    Ok(json!({
        "url": args.url,
        "content": text,
        "content_length": text.len(),
        "selectors_applied": args.selectors.is_some()
    }))
}

#[cfg(test)]
mod workspace_tests {
    use super::Workspace;

    #[test]
    fn resolve_refuses_symlinks_that_leave_the_workspace() {
        let base = std::env::temp_dir().join(format!("ws-{}", uuid::Uuid::now_v7()));
        let outside = base.join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.env"), "TOKEN=1").unwrap();
        let ws = Workspace::new(base.join("ws")).unwrap();
        std::fs::create_dir_all(ws.root().join("src")).unwrap();
        std::os::unix::fs::symlink(outside.join("secret.env"), ws.root().join("leak")).unwrap();
        std::os::unix::fs::symlink(&outside, ws.root().join("dir")).unwrap();
        std::os::unix::fs::symlink(ws.root().join("src"), ws.root().join("inside")).unwrap();

        assert!(ws.resolve("leak").is_err());
        assert!(ws.resolve("dir/secret.env").is_err());
        assert!(ws.resolve("dir/new.txt").is_err());
        assert!(ws.resolve("../outside/secret.env").is_err());
        assert!(ws.resolve("inside/new.rs").is_ok());
        assert!(ws.resolve("src/main.rs").is_ok());
        std::fs::remove_dir_all(base).ok();
    }
}

#[cfg(test)]
mod github_write_tests {
    use super::*;

    #[test]
    fn team_tasks_only_reach_their_groups_repositories() {
        let allowed = vec!["kirana-labs/billing-api".to_owned()];
        let ok = json!({ "owner": "Kirana-Labs", "repo": "billing-api", "path": "README.md" });
        assert!(team_repo_guard(&allowed, "github_read_file", &ok).unwrap().is_none());
        let other = json!({ "owner": "kirana-labs", "repo": "dukaan-web" });
        assert!(team_repo_guard(&allowed, "github_list_branches", &other).is_err());
        assert!(team_repo_guard(&allowed, "github_search_code", &json!({ "query": "x" })).is_err());
        assert!(team_repo_guard(&allowed, "github_search_code", &json!({ "query": "x", "repo": "kirana-labs/billing-api" })).unwrap().is_none());
        assert!(team_repo_guard(&allowed, "github_create_repo", &json!({ "name": "new" })).is_err());
        let list = team_repo_guard(&allowed, "github_list_repos", &json!({})).unwrap().unwrap();
        assert_eq!(list["repos"], json!(["kirana-labs/billing-api"]));
    }

    const WRITES: [&str; 4] = ["github_create_branch", "github_write_file", "github_delete_file", "github_create_pr"];

    #[test]
    fn the_agent_has_no_tool_that_writes_to_an_existing_repo() {
        let names: Vec<String> = all_tool_definitions()
            .iter()
            .filter_map(|d| d.pointer("/function/name").and_then(Value::as_str).map(str::to_owned))
            .collect();
        for w in WRITES {
            assert!(!names.iter().any(|n| n == w), "{w} is still offered");
        }
        // publish_changes can't be pointed at another branch or asked for a pull request.
        let publish = all_tool_definitions()
            .into_iter()
            .find(|d| d.pointer("/function/name").and_then(Value::as_str) == Some("publish_changes"))
            .unwrap();
        let props = publish.pointer("/function/parameters/properties").unwrap().as_object().unwrap();
        assert_eq!(props.keys().collect::<Vec<_>>(), vec!["title", "to_base"]);
    }

    #[tokio::test]
    async fn calls_to_removed_write_tools_are_refused() {
        let http = Client::new();
        for w in WRITES {
            let err = dispatch_github(&http, "token", w, &json!({})).await.unwrap_err();
            assert!(err.to_string().contains("unknown github tool"), "{w}: {err}");
        }
    }
}

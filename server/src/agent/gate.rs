//! The integrations gate (integrations.html, "Every request passes one
//! gate"). Agents never hold its key; when one wants something from a connected
//! tool (read a file on GitHub, push its branch), the server asks here
//! first. The answer follows the tool's fixed "never" rules, then the
//! permissions and scope the workspace saved for it. Every request and its
//! verdict is logged (gate_requests), shown live on the page, and the
//! refusals and actions go to the audit log.

use anyhow::{Result, bail};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::tools::AgentContext;

/// One permission a tool can give: its key, direction, the page's title,
/// and why it can't be switched off (None: switchable).
pub struct PermDef {
    pub key: &'static str,
    pub dir: &'static str,
    pub title: &'static str,
    pub note: &'static str,
    pub on: bool,
    pub lock: Option<&'static str>,
}

const fn p(key: &'static str, dir: &'static str, title: &'static str, note: &'static str, on: bool, lock: Option<&'static str>) -> PermDef {
    PermDef { key, dir, title, note, on, lock }
}

const GITHUB_PERMS: &[PermDef] = &[
            p("read", "in", "Read code, issues and pull requests", "Needed for every task", true, Some("Always on")),
            p("ci", "in", "Read CI results", "So the agent can see failing checks", true, None),
            p("review", "in", "Read review comments", "So agents can answer reviewers", true, None),
            p("push", "out", "Push the task's branch", "Only when you ask, never with force", true, Some("Always on")),
            p("open_pr", "out", "Open a pull request", "Only when a person presses Open pull request", true, Some("Person only")),
            p("actions", "out", "Run GitHub Actions", "Failed ones again; a new one only when a person asks", true, None),
            p("create_repo", "out", "Create a repository", "Only when a person asks, for a task without one", true, None),
            p("comment", "out", "Comment on issues and pull requests", "Progress notes and answers to reviewers", true, None),
        ];
const SLACK_PERMS: &[PermDef] = &[
            p("read", "in", "Read messages in channels you add", "Only when an automation or a person asks", true, None),
            p("reactions", "in", "See reactions", "Needed to start tasks from the bug reaction", true, Some("For automations")),
            p("post", "out", "Post task updates", "Started, ready for review, merged", true, None),
            p("reply", "out", "Reply in threads", "Answers in the thread that started the task", true, None),
            p("dm", "out", "Message the task owner directly", "When a task needs a decision", false, None),
        ];
const LINEAR_PERMS: &[PermDef] = &[
            p("read", "in", "Read issues, comments and labels", "In the teams you add", true, Some("Always on")),
            p("comment", "out", "Comment with progress", "One comment per task, kept up to date", true, None),
            p("move", "out", "Move issues to In review", "When the pull request opens", true, None),
            p("assign", "out", "Change the assignee", "Agents never take issues from people", false, None),
        ];
const JIRA_PERMS: &[PermDef] = &[
            p("read", "in", "Read issues and comments", "In projects you add", true, Some("Always on")),
            p("comment", "out", "Comment with progress", "One comment per task", true, None),
            p("transition", "out", "Transition to In review", "When the pull request opens", false, None),
        ];
const WEBHOOKS_PERMS: &[PermDef] = &[p("send", "out", "Send task events", "Signed, retried for 24 hours", true, Some("Always on"))];

/// What each tool lets the agents do, as the manage sheet lists it.
pub fn catalogue(provider: &str) -> &'static [PermDef] {
    match provider {
        "github" => GITHUB_PERMS,
        "slack" => SLACK_PERMS,
        "linear" => LINEAR_PERMS,
        "jira" => JIRA_PERMS,
        "webhooks" => WEBHOOKS_PERMS,
        _ => &[],
    }
}

/// The things a tool never allows, whatever the settings.
pub fn never(provider: &str) -> &'static [&'static str] {
    match provider {
        "github" => &["Merge a pull request, or push without being asked", "Change branch protection or repository settings", "Delete a branch, tag or release", "Read repositories you did not add"],
        "slack" => &["Read private channels or direct messages it was not added to", "Post as a person", "Invite people or change channels"],
        "linear" => &["Delete or archive issues", "Change cycles, projects or priorities"],
        "jira" => &["Delete issues", "Change workflows, fields or permissions"],
        _ => &[],
    }
}

/// What an agent's tool call asks of GitHub: (permission, direction, what
/// it does in words, target repository).
fn github_request(ctx: &AgentContext, tool: &str, input: &Value) -> (&'static str, &'static str, String, Option<String>) {
    let repo = match (input.get("owner").and_then(Value::as_str), input.get("repo").and_then(Value::as_str)) {
        (Some(o), Some(r)) => Some(format!("{o}/{r}")),
        _ => input.get("repo").and_then(Value::as_str).map(str::to_owned).or_else(|| ctx.repo.clone()),
    };
    let on = repo.as_deref().map(|r| format!(" in {r}")).unwrap_or_default();
    match tool {
        "publish_changes" if input["to_base"] == true => ("push", "out", "Push straight to the branch the work started from".into(), ctx.repo.clone()),
        "publish_changes" if input["push"] == true => ("push", "out", format!("Push to {}", ctx.work_branch.as_deref().unwrap_or("the branch the task works on")), ctx.repo.clone()),
        "publish_changes" => ("push", "out", "Commit the work in the task's workspace".into(), ctx.repo.clone()),
        "github_create_repo" => ("create_repo", "out", "Create a repository".into(), None),
        "github_list_runners" => ("ci", "in", format!("Read the self-hosted runners{on}"), repo),
        "github_list_workflow_runs" | "github_get_workflow_failures" => ("ci", "in", format!("Read GitHub Actions runs{on}"), repo),
        "github_rerun_workflow" => ("actions", "out", format!("Run a GitHub Actions run again{on}"), repo),
        "github_run_workflow" => ("actions", "out", format!("Start the workflow {}{on}", input["workflow"].as_str().unwrap_or("")), repo),
        "github_list_pull_requests" => ("review", "in", format!("Read pull requests and their reviews{on}"), repo),
        "github_read_file" => ("read", "in", format!("Read {}{on}", input.get("path").and_then(Value::as_str).unwrap_or("a file")), repo),
        "github_list_issues" => ("read", "in", format!("Read issues{on}"), repo),
        "github_search_code" => ("read", "in", format!("Search code{on}"), repo),
        "github_list_branches" => ("read", "in", format!("Read branches{on}"), repo),
        _ => ("read", "in", format!("Read {}{on}", tool.trim_start_matches("github_").replace('_', " ")), repo),
    }
}

/// Names a task's own new branch can't have.
fn protected(branch: &str) -> bool {
    let b = branch.to_ascii_lowercase();
    matches!(b.as_str(), "main" | "master" | "develop" | "trunk" | "production" | "prod")
}

/// The verdict for one request: Ok(reason allowed) or Err(reason refused).
pub fn decide(provider: &str, perm: &str, dir: &str, saved: &Value, scope: &[String], target: Option<&str>, branch: Option<&str>) -> std::result::Result<String, String> {
    let def = catalogue(provider).iter().find(|d| d.key == perm);
    // The fixed rules first.
    if provider == "github" {
        if perm == "settings" {
            return Err("Never allowed. Repositories are connected by an admin.".into());
        }
        if perm == "push" && branch.is_some_and(protected) {
            return Err("Never allowed. Only the task's own branches, never main or protected branches.".into());
        }
    }
    let Some(def) = def else { return Err("Not something this tool allows.".into()) };
    if !scope.is_empty() {
        if let Some(t) = target {
            let t = t.to_ascii_lowercase();
            if !scope.iter().any(|s| s.to_ascii_lowercase() == t || t.rsplit('/').next() == Some(&s.to_ascii_lowercase())) {
                return Err(format!("Not in the {} you added.", if provider == "github" { "repositories" } else { "list" }));
            }
        }
    }
    let on = def.lock.is_some() || saved.get(def.key).and_then(Value::as_bool).unwrap_or(def.on);
    if !on {
        return Err(format!("Off in your {} settings.", label(provider)));
    }
    let _ = dir;
    Ok(format!("Allowed: {}", def.title.to_lowercase()))
}

pub fn label(provider: &str) -> &'static str {
    match provider {
        "github" => "GitHub",
        "slack" => "Slack",
        "linear" => "Linear",
        "jira" => "Jira",
        "webhooks" => "Webhooks",
        _ => "tool",
    }
}

/// Asks the gate; a refusal is the error the agent sees.
pub async fn check(ctx: &AgentContext, tool: &str, input: &Value) -> Result<()> {
    let provider = "github";
    let (perm, dir, what, target) = github_request(ctx, tool, input);
    let (saved, scope) = match ctx.workspace_id {
        Some(ws) => match sqlx::query("select permissions, scope from workspace_integrations where workspace_id = $1 and provider = $2")
            .bind(ws)
            .bind(provider)
            .fetch_optional(&ctx.db)
            .await?
        {
            Some(r) => (r.try_get::<Value, _>("permissions")?, r.try_get::<Vec<String>, _>("scope")?),
            None => (json!({}), Vec::new()),
        },
        None => (json!({}), Vec::new()),
    };
    let verdict = decide(provider, perm, dir, &saved, &scope, target.as_deref(), ctx.work_branch.as_deref());
    record(ctx, provider, &what, dir, target.as_deref(), &verdict).await;
    match verdict {
        Ok(_) => Ok(()),
        Err(why) => bail!("The integrations gate refused this: {why}"),
    }
}

async fn record(ctx: &AgentContext, provider: &str, what: &str, dir: &str, target: Option<&str>, verdict: &std::result::Result<String, String>) {
    let (ok, reason) = match verdict {
        Ok(r) => (true, r.as_str()),
        Err(r) => (false, r.as_str()),
    };
    let id = Uuid::now_v7();
    let agent = ctx.agent_key.clone();
    let res = sqlx::query(
        "insert into gate_requests (id, workspace_id, conversation_id, run_id, agent_key, provider, action, direction, target, verdict, reason)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
    )
    .bind(id)
    .bind(ctx.workspace_id)
    .bind(ctx.conversation_id)
    .bind(ctx.run_id)
    .bind(&agent)
    .bind(provider)
    .bind(what)
    .bind(dir)
    .bind(target)
    .bind(if ok { "allowed" } else { "refused" })
    .bind(reason)
    .execute(&ctx.db)
    .await;
    if let Err(e) = res {
        tracing::warn!(error = %e, "logging a gate request failed");
    }
    // Refusals and actions are worth the audit log; reads stay in the gate's own log.
    if !ok || dir == "out" {
        let mut a = crate::http::audit::Audit::agent(ctx.user_id, if ok { "integration.request_allowed" } else { "integration.request_refused" })
            .workspace_opt(ctx.workspace_id)
            .repo(target)
            .target_named("integration", provider)
            .after(json!({ "action": what, "agent": agent, "reason": reason }));
        if !ok {
            a = a.reason(Some(reason));
        }
        crate::http::audit::write_logged(&ctx.db, a).await;
    }
    if let (Some(ws), Some(task)) = (ctx.workspace_id, ctx.conversation_id) {
        crate::live::publish_task(&ctx.db, ws, task, "gate.request", json!({
            "id": id, "agent": agent, "provider": provider, "text": what, "ok": ok, "why": reason, "at": chrono::Utc::now().to_rfc3339(),
        }))
        .await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_rules_come_before_settings() {
        let all_on = json!({});
        assert!(decide("github", "push", "out", &all_on, &[], Some("a/b"), Some("main")).is_err());
        // A new branch the person named, and the one they picked (no own branch).
        assert!(decide("github", "push", "out", &all_on, &[], Some("a/b"), Some("hotfix/login")).is_ok());
        assert!(decide("github", "push", "out", &all_on, &[], Some("a/b"), None).is_ok());
        assert_eq!(decide("github", "push", "out", &all_on, &[], Some("a/b"), Some("lc/upi-checkout")).unwrap(), "Allowed: push the task's branch");
        assert!(decide("github", "settings", "out", &all_on, &[], None, None).is_err());
        // Locked permissions can't be switched off.
        assert!(decide("github", "read", "in", &json!({ "read": false }), &[], None, None).is_ok());
        // Switchable ones follow the saved settings.
        assert_eq!(decide("github", "review", "in", &json!({ "review": false }), &[], None, None).unwrap_err(), "Off in your GitHub settings.");
        assert_eq!(decide("linear", "assign", "out", &json!({}), &[], None, None).unwrap_err(), "Off in your Linear settings.");
        // Scope: only the repositories added.
        let scope = vec!["kirana-app".to_owned()];
        assert!(decide("github", "read", "in", &all_on, &scope, Some("kirana-labs/kirana-app"), None).is_ok());
        assert_eq!(decide("github", "read", "in", &all_on, &scope, Some("kirana-labs/infra"), None).unwrap_err(), "Not in the repositories you added.");
    }
}

//! What stops a task and how it comes back (states.html): checkpoints saved
//! as the plan moves on (the workspace's files as a git tree, so a retry
//! starts from there), the state card a task shows when a run stops (run
//! failed with its cause and the fix to try, conflict with the base branch,
//! GitHub cut off, provider trouble, waiting on a rate limit, a restart),
//! and the conflict check before a pull request opens.

use std::path::Path;
use std::time::Duration;

use anyhow::{Result, bail};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::runner::RunHandle;
use super::sandbox;

tokio::task_local! {
    /// The run this task belongs to, so a provider client deep in a step can
    /// tell the thread it is waiting on a rate limit.
    pub static RUN: RunHandle;
    /// The request goes to one of lovecode's own models, whoever serves it.
    pub static OURS: ();
}

/// The provider asked us to wait (429 with Retry-After): the thread shows
/// the countdown, then that the run resumed. `_said`: the provider's own
/// words, which only the terminal shows.
pub async fn rate_wait(delay: Duration, provider: &str, _said: &str) {
    let provider = if OURS.try_with(|_| ()).is_ok() { super::ours::NAME } else { provider };
    if let Ok(h) = RUN.try_with(|h| h.clone()) {
        let until = chrono::Utc::now() + chrono::Duration::milliseconds(delay.as_millis() as i64);
        let _ = h
            .emit(&json!({ "type": "data-wait", "data": { "reason": "rate", "provider": provider, "seconds": delay.as_secs().max(1), "until": until.to_rfc3339(), "agent": h.agent_key() } }))
            .await;
    }
}

pub async fn rate_resumed(waited: Duration) {
    if let Ok(h) = RUN.try_with(|h| h.clone()) {
        let _ = h.emit(&json!({ "type": "data-wait-end", "data": { "reason": "rate", "seconds": waited.as_secs() } })).await;
    }
}

// ── checkpoints ────────────────────────────────────────────────────────

/// Snapshots the files into a tree object with its own index, so the
/// agent's index and branch are untouched. Prints the tree id.
const SNAPSHOT: &str = "export GIT_INDEX_FILE=.git/lovecode-checkpoint-index; \
    git -c core.hooksPath=/dev/null add -A >/dev/null 2>&1 && git write-tree";

fn restore_script(tree: &str) -> String {
    format!(
        "set -e; export GIT_INDEX_FILE=.git/lovecode-checkpoint-index; \
         git read-tree {tree}; git checkout-index -a -f; git clean -fdq"
    )
}

fn valid_tree(t: &str) -> bool {
    (t.len() == 40 || t.len() == 64) && t.chars().all(|c| c.is_ascii_hexdigit())
}

async fn snapshot(root: &Path) -> Option<String> {
    if !root.join(".git").exists() || !sandbox::available() {
        return None;
    }
    let out = tokio::time::timeout(Duration::from_secs(60), sandbox::shell(SNAPSHOT, root, root).output()).await.ok()?.ok()?;
    let tree = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    (out.status.success() && valid_tree(&tree)).then_some(tree)
}

/// Puts the files back as they were at a checkpoint (ignored files such as
/// installed dependencies stay).
pub async fn restore(root: &Path, tree: &str) -> Result<()> {
    if !valid_tree(tree) {
        bail!("not a checkpoint");
    }
    let out = tokio::time::timeout(Duration::from_secs(120), sandbox::shell(&restore_script(tree), root, root).output()).await??;
    if !out.status.success() {
        bail!("restoring the checkpoint failed: {}", String::from_utf8_lossy(&out.stderr).trim());
    }
    Ok(())
}

/// The plan moved on: a checkpoint for each step newly done.
pub async fn on_plan(db: &PgPool, conversation: Uuid, run_id: Uuid, root: &Path, plan: &Value) -> Result<()> {
    let steps = plan.get("steps").and_then(Value::as_array).cloned().unwrap_or_default();
    let done = steps.iter().take_while(|s| s["status"] == "done").count() as i32;
    let last: i32 = sqlx::query_scalar("select coalesce(max(n), 0) from run_checkpoints where conversation_id = $1").bind(conversation).fetch_one(db).await?;
    if done <= last {
        return Ok(());
    }
    let tree = snapshot(root).await;
    let (files, added, removed) = match super::team::diffstat(root).await {
        Ok(f) if root.join(".git").exists() => (f.len() as i32, f.iter().map(|x| x.1).sum::<i64>() as i32, f.iter().map(|x| x.2).sum::<i64>() as i32),
        _ => (0, 0, 0),
    };
    for n in (last + 1)..=done {
        let label = steps[(n - 1) as usize]["text"].as_str().unwrap_or("").to_owned();
        sqlx::query(
            "insert into run_checkpoints (id, conversation_id, run_id, n, label, tree, plan, files, added, removed, minutes)
             select $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, greatest(0, extract(epoch from now() - c.created_at) / 60)::int
               from conversations c where c.id = $2
             on conflict (conversation_id, n) do nothing",
        )
        .bind(Uuid::now_v7())
        .bind(conversation)
        .bind(run_id)
        .bind(n)
        .bind(label)
        .bind(&tree)
        .bind(plan)
        .bind(files)
        .bind(added)
        .bind(removed)
        .execute(db)
        .await?;
    }
    Ok(())
}

// ── states ─────────────────────────────────────────────────────────────

/// What kind of stop an error is, and the cause in plain words.
pub fn classify(err: &str) -> (&'static str, &'static str) {
    let e = err.to_ascii_lowercase();
    if e.contains("cancelled") {
        ("cancelled", "")
    } else if e.contains("setup stopped at") {
        ("setup", "setup")
    } else if e.contains("insufficient_quota") || e.contains("insufficient balance") || e.contains("credit balance") || e.contains("error 402") || e.contains("billing") {
        ("provider", "credit")
    } else if e.contains("429") || e.contains("rate limit") || e.contains("rate_limit") {
        ("rate", "rate")
    } else if e.contains("github is not connected") || e.contains("bad credentials") || (e.contains("github") && e.contains("401")) {
        ("github", "account")
    } else if e.contains("server restarted") {
        ("restart", "restart")
    } else if ["error 500", "error 502", "error 503", "error 504", "error 529", "overloaded", "exhausted retry", "timed out", "connection reset", "connection closed"].iter().any(|s| e.contains(s)) {
        ("provider", "down")
    } else {
        ("failed", "error")
    }
}

/// The plan's steps as the card's rail: short labels with their state.
fn rail(plan: &Value, failed_at: Option<usize>) -> Vec<Value> {
    plan.get("steps")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .enumerate()
        .map(|(i, s)| {
            let full = s["text"].as_str().unwrap_or("");
            let short: String = full.split_whitespace().take(3).collect::<Vec<_>>().join(" ");
            let st = if Some(i) == failed_at { "failed" } else if s["status"] == "done" { "done" } else { "pending" };
            json!({ "label": short, "text": full, "status": st })
        })
        .collect()
}

pub async fn get(db: &PgPool, conversation: Uuid) -> Result<Option<Value>> {
    Ok(sqlx::query_scalar("select run_state from conversations where id = $1").bind(conversation).fetch_optional(db).await?.flatten())
}

/// Stores the task's state card and tells whoever watches the task.
pub async fn set(db: &PgPool, conversation: Uuid, state: Option<Value>) -> Result<()> {
    let ws: Option<Option<Uuid>> = sqlx::query_scalar("update conversations set run_state = $2 where id = $1 returning workspace_id")
        .bind(conversation)
        .bind(&state)
        .fetch_optional(db)
        .await?;
    if let Some(Some(ws)) = ws {
        crate::live::publish_task(db, ws, conversation, "task.state", json!({ "id": conversation, "state": state })).await;
    }
    Ok(())
}

/// The lead run ended: the card it leaves. A failure says where it stopped,
/// why and what was kept; a run that recovers from one turns its card green.
pub async fn after_run(db: &PgPool, conversation: Uuid, run_id: Uuid, error: Option<&str>) -> Result<()> {
    let row = sqlx::query("select plan, checks, run_state, created_at from conversations where id = $1").bind(conversation).fetch_optional(db).await?;
    let Some(row) = row else { return Ok(()) };
    let plan: Value = row.try_get::<Option<Value>, _>("plan")?.unwrap_or(Value::Null);
    let checks: Value = row.try_get::<Option<Value>, _>("checks")?.unwrap_or(Value::Null);
    let prev: Option<Value> = row.try_get("run_state")?;
    let ckpt = sqlx::query("select n, label, files, added, removed, minutes, tree is not null as has_tree from run_checkpoints where conversation_id = $1 order by n desc limit 1")
        .bind(conversation)
        .fetch_optional(db)
        .await?
        .map(|c| {
            json!({ "n": c.get::<i32, _>("n"), "label": c.get::<String, _>("label"), "files": c.get::<i32, _>("files"),
                    "added": c.get::<i32, _>("added"), "removed": c.get::<i32, _>("removed"), "minutes": c.get::<i32, _>("minutes"),
                    "restorable": c.get::<bool, _>("has_tree") })
        });
    let steps = plan.get("steps").and_then(Value::as_array).map(Vec::len).unwrap_or(0);
    let first_open = plan.get("steps").and_then(Value::as_array).and_then(|s| s.iter().position(|x| x["status"] != "done"));
    let now = chrono::Utc::now().to_rfc3339();
    let attempt = prev.as_ref().and_then(|p| p["attempt"].as_i64()).unwrap_or(0) + 1;

    let checks_failed = checks["status"] == "failed" && checks["runId"].as_str().map(|r| r != "").unwrap_or(true);
    let state = match (error, checks_failed) {
        (Some(e), _) => {
            let (kind, mut cause) = classify(e);
            // Whose balance ended: the person's credits, lovecode's own account
            // with the provider, or the person's own key.
            if cause == "credit" {
                let model: Option<String> = sqlx::query_scalar("select model from runs where id = $1").bind(run_id).fetch_optional(db).await?;
                if model.is_some_and(|m| m.starts_with(&format!("{}/", super::ours::NAME))) {
                    cause = if e.contains("credits are used") { "credits" } else { "ours" };
                }
            }
            if kind == "cancelled" {
                return Ok(());
            }
            let detail: String = e.chars().take(600).collect();
            let same = prev.as_ref().is_some_and(|p| p["kind"] == kind && p["detail"] == detail.as_str() && p["resolved"] != true);
            Some(json!({
                "kind": kind, "cause": cause, "detail": detail, "at": now, "runId": run_id,
                "step": first_open.and_then(|i| plan["steps"][i]["text"].as_str()), "rail": rail(&plan, first_open),
                "of": steps, "checkpoint": ckpt, "attempt": attempt, "repeat": same,
            }))
        }
        (None, true) => {
            let detail: String = checks["summary"].as_str().unwrap_or("The checks failed.").chars().take(600).collect();
            let same = prev.as_ref().is_some_and(|p| p["kind"] == "failed" && p["detail"] == detail.as_str() && p["resolved"] != true && p["lastRetry"] == "plain");
            Some(json!({
                "kind": "failed", "cause": "checks", "detail": detail, "fix": checks["fix"], "command": checks["command"],
                "failed": checks["failed"], "passed": checks["passed"], "at": now, "runId": run_id,
                "step": first_open.and_then(|i| plan["steps"][i]["text"].as_str()).or(Some("Run the checks")), "rail": rail(&plan, first_open.or(Some(steps.saturating_sub(1)))),
                "of": steps, "checkpoint": ckpt, "attempt": attempt, "repeat": same,
            }))
        }
        (None, false) => match prev {
            // A retry or a reconnect that worked: the card turns green.
            Some(mut p) if p["resolved"] != true && p["kind"] != "conflict" => {
                p["resolved"] = json!(true);
                p["resolvedAt"] = json!(now);
                p["rail"] = json!(rail(&plan, None));
                if let Some(checks) = checks.as_object() {
                    p["after"] = json!({ "passed": checks.get("passed"), "failed": checks.get("failed"), "command": checks.get("command") });
                }
                Some(p)
            }
            other => other.filter(|p| p["resolved"] != true || p["kind"] == "conflict"),
        },
    };
    let needs_you = state.as_ref().is_some_and(|s| s["resolved"] != true && s["kind"] != "rate");
    let failed = needs_you && state.as_ref().is_some_and(|s| s["runId"] == json!(run_id));
    if failed {
        let row = sqlx::query("select workspace_id, title, repo from conversations where id = $1").bind(conversation).fetch_one(db).await?;
        if let Some(ws) = row.try_get::<Option<Uuid>, _>("workspace_id")? {
            let s = state.as_ref().expect("state");
            crate::http::hooks::emit(db, ws, "task.failed", json!({ "task": conversation, "title": row.try_get::<String, _>("title")?, "repo": row.try_get::<Option<String>, _>("repo")?, "kind": s["kind"], "step": s["step"], "cause": s["detail"] })).await;
        }
        crate::http::automations::task_moved(db, conversation, "failed").await;
    }
    set(db, conversation, state).await?;
    if needs_you {
        super::team::set_state(db, conversation, "needs_you", Some("Stopped · needs you")).await?;
    }
    Ok(())
}

/// The prompt a retry starts with, and the checkpoint to restore first.
pub async fn retry_plan(db: &PgPool, conversation: Uuid, with_fix: bool) -> Result<(String, Option<String>, Value)> {
    let Some(mut st) = get(db, conversation).await? else { bail!("nothing to retry: the task hasn't stopped") };
    if st["resolved"] == true {
        bail!("nothing to retry: the task is back on track");
    }
    let tree: Option<String> = sqlx::query_scalar("select tree from run_checkpoints where conversation_id = $1 order by n desc limit 1")
        .bind(conversation)
        .fetch_optional(db)
        .await?
        .flatten();
    let n = st["checkpoint"]["n"].as_i64();
    let from = match n {
        Some(n) => format!("You are retrying from checkpoint {n} (\"{}\"): the plan and the files are as they were when that step was done. Don't redo finished steps.", st["checkpoint"]["label"].as_str().unwrap_or("")),
        None => "You are retrying the task. The files you changed are still in the workspace; don't redo finished work.".to_owned(),
    };
    let why = format!("It stopped at \"{}\" because: {}", st["step"].as_str().unwrap_or("the last step"), st["detail"].as_str().unwrap_or(""));
    let fix = st["fix"].as_str().filter(|f| !f.trim().is_empty() && with_fix);
    let prompt = match fix {
        Some(f) => format!("{from}\n{why}\nApply this fix first: {f}\nThen finish the remaining steps and run the checks again."),
        None => format!("{from}\n{why}\nTry the stopped step again as it is, then finish the remaining steps."),
    };
    st["lastRetry"] = json!(if fix.is_some() { "fix" } else { "plain" });
    st["retrying"] = json!(true);
    Ok((prompt, tree, st))
}

// ── conflicts with the base branch ─────────────────────────────────────

/// The task's base branch and the commit the work started from (read in
/// the sandbox: the checkout is the agent's).
pub async fn base_of(root: &Path) -> Result<(String, String)> {
    let script = "b=$(git config lovecode.base) && echo \"$b\" && git rev-parse \"origin/$b\"";
    let out = tokio::time::timeout(Duration::from_secs(30), sandbox::shell(script, root, root).output()).await??;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    let mut lines = text.lines();
    let (Some(base), Some(sha)) = (lines.next(), lines.next()) else { bail!("this task has no base branch") };
    if !base.chars().all(super::publish::branch_char) || !valid_tree(sha.trim()) {
        bail!("this task has no base branch");
    }
    Ok((base.to_owned(), sha.trim().to_owned()))
}

/// Before a pull request: has the base branch moved under files this task
/// changed? The conflict card's facts (files, the pull request that moved
/// them, who merged it and when), or None when the change still applies.
pub async fn conflict_check(client: &reqwest::Client, token: &str, repo: &str, root: &Path) -> Result<Option<Value>> {
    let (owner, name) = repo.split_once('/').ok_or_else(|| anyhow::anyhow!("not a repository"))?;
    let (base, old) = base_of(root).await?;
    let Some(new) = super::github::branch_sha(client, token, owner, name, &base).await? else { return Ok(None) };
    if new == old {
        return Ok(None);
    }
    let cmp = super::github::compare(client, token, owner, name, &old, &new).await?;
    let upstream: Vec<String> = cmp["files"].as_array().into_iter().flatten().filter_map(|f| f["filename"].as_str().map(str::to_owned)).collect();
    let ours: Vec<String> = super::team::diffstat(root).await?.into_iter().map(|f| f.0).collect();
    let both: Vec<String> = ours.iter().filter(|f| upstream.contains(f)).cloned().collect();
    if both.is_empty() {
        return Ok(None);
    }
    // The newest merged pull request among the new commits.
    let commits: Vec<&Value> = cmp["commits"].as_array().into_iter().flatten().collect();
    let mut pr = Value::Null;
    for c in commits.iter().rev().take(5) {
        let Some(sha) = c["sha"].as_str() else { continue };
        if let Ok(list) = super::github::commit_pulls(client, token, owner, name, sha).await {
            if let Some(p) = list.as_array().and_then(|l| l.first()) {
                pr = json!({ "number": p["number"], "title": p["title"], "by": p["user"]["login"], "mergedAt": p["merged_at"], "url": p["html_url"] });
                break;
            }
        }
    }
    let when = commits.last().and_then(|c| c["commit"]["committer"]["date"].as_str()).map(str::to_owned);
    Ok(Some(json!({
        "kind": "conflict", "base": base, "files": both, "behind": cmp["ahead_by"], "pr": pr, "movedAt": when,
        "at": chrono::Utc::now().to_rfc3339(), "old": old, "new": new,
    })))
}

/// Puts the new base under the work (the bundle the server fetched is at
/// `.git/lovecode-base.bundle`): the agents' changes are reapplied on top,
/// and any conflicts are left marked for them to resolve.
pub const REBASE_SCRIPT: &str = "set -e\n\
    b=$(git config lovecode.base)\n\
    old=$(git rev-parse \"origin/$b\")\n\
    git fetch -q .git/lovecode-base.bundle \"+refs/heads/$b:refs/remotes/origin/$b\"\n\
    git -c core.hooksPath=/dev/null reset -q --soft \"$old\"\n\
    git -c core.hooksPath=/dev/null stash push -q -u -m lovecode-rebase || true\n\
    git -c core.hooksPath=/dev/null reset -q --hard \"origin/$b\"\n\
    if git -c core.hooksPath=/dev/null stash pop -q; then echo clean; else echo conflicts; git diff --name-only --diff-filter=U; fi\n\
    rm -f .git/lovecode-base.bundle";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_are_classified_by_what_the_person_can_do() {
        assert_eq!(classify("openai error 429 Too Many Requests: rate limit").0, "rate");
        assert_eq!(classify("anthropic error 400: Your credit balance is too low").1, "credit");
        assert_eq!(classify("openai error 503 Service Unavailable").1, "down");
        assert_eq!(classify("GitHub is not connected. Add a GitHub token").0, "github");
        assert_eq!(classify("Setup stopped at “go mod download”.").0, "setup");
        assert_eq!(classify("run cancelled by user").0, "cancelled");
        assert_eq!(classify("tool exploded").0, "failed");
    }

    /// A checkpoint snapshots the files; restoring brings them back and
    /// removes what came after, keeping ignored files.
    #[tokio::test]
    async fn checkpoints_snapshot_and_restore_files() {
        if !sandbox::available() || !Path::new("/usr/bin/git").exists() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("ckpt-{}", Uuid::now_v7().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let init = "git init -q && printf 'node_modules\\n' > .gitignore && echo one > a.txt && git add -A && git -c user.name=t -c user.email=t@t commit -qm init";
        assert!(sandbox::shell(init, &dir, &dir).status().await.unwrap().success());
        std::fs::write(dir.join("a.txt"), "two\n").unwrap();
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        std::fs::write(dir.join("node_modules/x"), "dep").unwrap();
        let tree = snapshot(&dir).await.unwrap();
        std::fs::write(dir.join("a.txt"), "three\n").unwrap();
        std::fs::write(dir.join("later.txt"), "new").unwrap();
        restore(&dir, &tree).await.unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "two\n");
        assert!(!dir.join("later.txt").exists());
        assert!(dir.join("node_modules/x").exists());
        assert!(restore(&dir, "not-a-tree").await.is_err());
        std::fs::remove_dir_all(&dir).ok();
    }
}

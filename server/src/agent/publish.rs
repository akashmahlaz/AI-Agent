//! The one way a task's work reaches GitHub.
//!
//! A task works on its own branch: the one the person named when they
//! started it, or `operon/<last part of the task id>`. The agent can push
//! that branch, and nothing else: never the repository's default branch,
//! never the branch the task started from, and never a branch that was
//! already on GitHub before this task pushed it. It never opens the pull
//! request; the person does that from the review page, and the server
//! opens it for them (`POST /agent/conversations/{id}/pull-request`).

use std::path::Path;

use anyhow::{Result, anyhow, bail};
use reqwest::Client;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::{git, github};

/// A task's repository and branches, as stored on its conversation.
#[derive(Debug, Clone)]
pub struct TaskBranch {
    pub repo: String,
    /// The branch the task started from, if the person picked one.
    pub base: Option<String>,
    /// The branch the task's work goes to.
    pub work: String,
    /// Whether this task has pushed `work` before.
    pub pushed_before: bool,
}

/// The branch a task works on when the person didn't name one.
pub fn default_work_branch(conversation_id: &Uuid) -> String {
    let id = conversation_id.to_string();
    format!("operon/{}", &id[id.len() - 8..])
}

/// A new task's branch with the workspace's prefix (`lc/` unless changed).
pub fn prefixed_work_branch(prefix: &str, conversation_id: &Uuid) -> String {
    let id = conversation_id.to_string();
    format!("{prefix}{}", &id[id.len() - 8..])
}

/// Letters, digits, `-`, `_`, `.` and `/`; no leading `-`, no `..`.
pub fn valid_branch(branch: &str) -> bool {
    !branch.is_empty()
        && branch.len() <= 200
        && !branch.starts_with('-')
        && !branch.starts_with('/')
        && !branch.ends_with('/')
        && !branch.ends_with(".lock")
        && !branch.contains("..")
        && !branch.contains("//")
        && branch
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/'))
}

/// Loads the task's branches. The conversation must belong to `user_id`
/// and have a repository.
pub async fn load(db: &PgPool, conversation_id: Uuid, user_id: Uuid) -> Result<Option<TaskBranch>> {
    let row = sqlx::query(
        "select repo, branch, work_branch, work_branch_pushed_at is not null as pushed
             from conversations where id = $1 and user_id = $2",
    )
    .bind(conversation_id)
    .bind(user_id)
    .fetch_optional(db)
    .await?;
    let Some(row) = row else { return Ok(None) };
    let Some(repo) = row.try_get::<Option<String>, _>("repo")?.filter(|r| !r.is_empty()) else {
        return Ok(None);
    };
    let work = row
        .try_get::<Option<String>, _>("work_branch")?
        .filter(|b| !b.is_empty())
        .unwrap_or_else(|| default_work_branch(&conversation_id));
    Ok(Some(TaskBranch {
        repo,
        base: row.try_get::<Option<String>, _>("branch")?.filter(|b| !b.is_empty()),
        work,
        pushed_before: row.try_get("pushed")?,
    }))
}

/// Why a push to `work` is refused, if it is.
///
/// `default_branch` is the repository's default branch on GitHub;
/// `exists_on_github` says whether `work` is already there.
pub fn refuse_push(task: &TaskBranch, default_branch: &str, exists_on_github: bool) -> Option<String> {
    let work = task.work.as_str();
    if !valid_branch(work) {
        return Some(format!("`{work}` is not a branch name this server pushes to"));
    }
    if work == default_branch {
        return Some(format!(
            "`{work}` is the repository's default branch; a task never pushes there"
        ));
    }
    if task.base.as_deref() == Some(work) {
        return Some(format!("`{work}` is the branch this task started from; a task pushes only to its own branch"));
    }
    if exists_on_github && !task.pushed_before {
        return Some(format!(
            "`{work}` already exists on GitHub and this task didn't create it; start a new task with a new branch name"
        ));
    }
    None
}

/// What a push did.
#[derive(Debug, Clone)]
pub struct Pushed {
    pub repo: String,
    pub branch: String,
    pub default_branch: String,
    /// The branch the task started from (the clone's branch).
    #[allow(dead_code)]
    pub started_from: String,
}

/// Commits the workspace's changes and pushes them to the task's own
/// branch, after checking that the branch is one the task may push.
pub async fn push(
    db: &PgPool,
    http: &Client,
    token: &str,
    root: &Path,
    conversation_id: Uuid,
    user_id: Uuid,
    message: &str,
) -> Result<Pushed> {
    let task = load(db, conversation_id, user_id)
        .await?
        .ok_or_else(|| anyhow!("this task has no repository"))?;
    let (owner, name) = task.repo.split_once('/').ok_or_else(|| anyhow!("bad repo name"))?;
    let info = github::get_repo(http, token, owner, name).await?;
    let default_branch = info
        .get("default_branch")
        .and_then(|v| v.as_str())
        .ok_or_else(|| anyhow!("GitHub didn't say which branch is the default"))?
        .to_owned();
    let exists = github::branch_sha(http, token, owner, name, &task.work).await?.is_some();
    if let Some(why) = refuse_push(&task, &default_branch, exists) {
        bail!("{why}");
    }
    let started_from = git::publish(root, &task.repo, token, &task.work, message).await?;
    sqlx::query(
        "update conversations set work_branch = $2,
             work_branch_pushed_at = coalesce(work_branch_pushed_at, now()), updated_at = now()
             where id = $1",
    )
    .bind(conversation_id)
    .bind(&task.work)
    .execute(db)
    .await?;
    Ok(Pushed { repo: task.repo, branch: task.work, default_branch, started_from })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(work: &str, base: Option<&str>, pushed_before: bool) -> TaskBranch {
        TaskBranch { repo: "o/r".into(), base: base.map(str::to_owned), work: work.into(), pushed_before }
    }

    #[test]
    fn default_branch_uses_the_end_of_the_task_id() {
        let id = Uuid::parse_str("0194f3a2-1b2c-7d3e-8f40-a1b2c3d4e5f6").unwrap();
        assert_eq!(default_work_branch(&id), "operon/c3d4e5f6");
        assert!(valid_branch(&default_work_branch(&id)));
    }

    #[test]
    fn refuses_the_default_branch() {
        assert!(refuse_push(&task("main", None, false), "main", true).is_some());
        // Even if this task somehow pushed it before.
        assert!(refuse_push(&task("main", None, true), "main", true).is_some());
        assert!(refuse_push(&task("trunk", None, false), "trunk", false).is_some());
    }

    #[test]
    fn refuses_the_starting_branch() {
        assert!(refuse_push(&task("dev", Some("dev"), true), "main", true).is_some());
    }

    #[test]
    fn refuses_a_branch_that_was_there_before_the_task() {
        assert!(refuse_push(&task("release/2.4", None, false), "main", true).is_some());
    }

    #[test]
    fn allows_the_tasks_own_branch() {
        // New on GitHub.
        assert!(refuse_push(&task("operon/c3d4e5f6", Some("dev"), false), "main", false).is_none());
        // Pushed by this task before: the next push updates it.
        assert!(refuse_push(&task("lc/upi-checkout", None, true), "main", true).is_none());
    }

    #[test]
    fn refuses_odd_names() {
        for bad in ["", "-x", "a..b", "a b", "/a", "a/", "a//b", "x.lock", "a;rm"] {
            assert!(!valid_branch(bad), "{bad}");
            assert!(refuse_push(&task(bad, None, false), "main", false).is_some(), "{bad}");
        }
    }
}

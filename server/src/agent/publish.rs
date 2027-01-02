//! The one way a task's work reaches GitHub.
//!
//! A task works on the branch the person picked, or on a new one they named
//! (`work_branch`). Push sends the work to that same branch, and only when
//! the person pressed the button or asked for it in their own words. A pull
//! request needs a branch of its own: when the task has none yet, it gets
//! one then, named with the workspace's prefix. Nothing here ever forces.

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
    /// The branch the task started from: the repository's default one while
    /// this is empty.
    pub base: Option<String>,
    /// The task's own branch: one the person named, or the one its pull
    /// request got. None while it works straight on `base`.
    pub work: Option<String>,
    /// Whether this task has pushed `work` before.
    pub pushed_before: bool,
}

/// The branch a pull request gets when the task has none of its own, with
/// the workspace's prefix (`lc/` unless changed).
pub fn prefixed_work_branch(prefix: &str, conversation_id: &Uuid) -> String {
    let id = conversation_id.to_string();
    format!("{prefix}{}", &id[id.len() - 8..])
}

/// The characters a branch name may have here. Git allows more; none of
/// these means anything inside the quotes our scripts put them in.
pub fn branch_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/' | '@' | '+' | '#' | '=' | ',')
}

/// Only `branch_char`s; no leading `-`, no `..`.
pub fn valid_branch(branch: &str) -> bool {
    !branch.is_empty()
        && branch.len() <= 200
        && !branch.starts_with('-')
        && !branch.starts_with('/')
        && !branch.ends_with('/')
        && !branch.ends_with(".lock")
        && !branch.contains("..")
        && !branch.contains("//")
        && branch != "@"
        && branch.split('/').all(|p| !p.starts_with('.') && !p.ends_with('.'))
        && branch.chars().all(branch_char)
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
    Ok(Some(TaskBranch {
        repo,
        base: row.try_get::<Option<String>, _>("branch")?.filter(|b| !b.is_empty()),
        work: row.try_get::<Option<String>, _>("work_branch")?.filter(|b| !b.is_empty()),
        pushed_before: row.try_get("pushed")?,
    }))
}

/// Why a push to the task's own branch `work` is refused, if it is.
/// `default_branch` is the repository's default branch on GitHub.
pub fn refuse_push(work: &str, base: Option<&str>, default_branch: &str) -> Option<String> {
    if !valid_branch(work) {
        return Some(format!("`{work}` is not a branch name this server pushes to"));
    }
    if work == default_branch {
        return Some(format!("`{work}` is the repository's default branch; a pull request needs another one"));
    }
    if base == Some(work) {
        return Some(format!("`{work}` is the branch this task started from; a pull request needs another one"));
    }
    None
}

/// `name`, `name-2`, `name-3` and so on: what to try when a branch of that
/// name is already on GitHub and isn't this task's. Someone else's branch is
/// never written to, and the work is never stuck for a name.
fn names(name: &str) -> impl Iterator<Item = String> + '_ {
    std::iter::once(name.to_owned()).chain((2..=20).map(move |n| format!("{name}-{n}")))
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
    pub sha: String,
}

/// Commits the workspace's changes and pushes them to the task's own
/// branch, for a pull request or because the person named that branch. A
/// task that works straight on its base gets a branch of its own here.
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
    let wanted = match task.work.clone() {
        Some(w) => w,
        None => {
            let prefix: Option<String> = sqlx::query_scalar("select w.branch_prefix from conversations c join workspaces w on w.id = c.workspace_id where c.id = $1").bind(conversation_id).fetch_optional(db).await?;
            prefixed_work_branch(prefix.as_deref().unwrap_or("lc/"), &conversation_id)
        }
    };
    if let Some(why) = refuse_push(&wanted, task.base.as_deref(), &default_branch) {
        bail!("{why}");
    }
    let mut work = wanted.clone();
    if !(task.pushed_before && task.work.is_some()) {
        let mut free = None;
        for n in names(&wanted) {
            if github::branch_sha(http, token, owner, name, &n).await?.is_none() {
                free = Some(n);
                break;
            }
        }
        work = free.ok_or_else(|| anyhow!("`{wanted}` and the names after it are all taken on GitHub"))?;
    }
    let (started_from, sha) = git::publish(root, root, &task.repo, token, &work, message).await?;
    sqlx::query(
        "update conversations set work_branch = $2,
             work_branch_pushed_at = coalesce(work_branch_pushed_at, now()), updated_at = now()
             where id = $1",
    )
    .bind(conversation_id)
    .bind(&work)
    .execute(db)
    .await?;
    shipped(db, conversation_id, &work, &sha).await?;
    Ok(Pushed { repo: task.repo, branch: work, default_branch, started_from, sha })
}

/// Remembers what this task last put on GitHub, to follow its checks and
/// the deploy it starts.
pub async fn shipped(db: &PgPool, conversation: Uuid, to: &str, sha: &str) -> Result<()> {
    sqlx::query("update conversations set shipped_to = $2, shipped_sha = $3, shipped_at = now(), updated_at = now() where id = $1").bind(conversation).bind(to).bind(sha).execute(db).await?;
    Ok(())
}

/// A push straight to the branch the task started from.
#[derive(Debug, Clone)]
pub struct Direct {
    pub repo: String,
    pub base: String,
    pub sha: String,
}

/// The base branch has new changes in files this task changed too.
#[derive(Debug)]
pub struct Moved(pub serde_json::Value);

impl std::fmt::Display for Moved {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} changed on GitHub in some of the same files, so nothing was pushed", self.0["base"].as_str().unwrap_or("The base branch"))
    }
}

impl std::error::Error for Moved {}

/// Commits the work and pushes it straight to the branch the task started
/// from (`main`, usually), because the person asked for that. When that
/// branch moved on in other files, the new version goes under the work
/// first; in the same files, it stops with `Moved`. Never forces, so the
/// repository's own branch rules on GitHub still decide.
pub async fn push_direct(db: &PgPool, http: &Client, token: &str, root: &Path, conversation_id: Uuid, user_id: Uuid, message: &str) -> Result<Direct> {
    let task = load(db, conversation_id, user_id).await?.ok_or_else(|| anyhow!("this task has no repository"))?;
    let (owner, name) = task.repo.split_once('/').ok_or_else(|| anyhow!("bad repo name"))?;
    let base = match task.base.clone() {
        Some(b) => b,
        None => github::get_repo(http, token, owner, name).await?["default_branch"].as_str().ok_or_else(|| anyhow!("GitHub didn't say which branch is the default"))?.to_owned(),
    };
    if !valid_branch(&base) {
        bail!("`{base}` is not a branch this task can push to");
    }
    if let Some(found) = super::states::conflict_check(http, token, &task.repo, root).await? {
        return Err(Moved(found).into());
    }
    let (from, old) = super::states::base_of(root).await?;
    if from == base && github::branch_sha(http, token, owner, name, &base).await?.is_some_and(|new| new != old) {
        git::fetch_base_bundle(root, &task.repo, token, &base, &old).await?;
        let out = super::sandbox::shell(super::states::REBASE_SCRIPT, root, root).output().await?;
        if !out.status.success() || !String::from_utf8_lossy(&out.stdout).starts_with("clean") {
            bail!("`{base}` moved on GitHub and the work didn't fit on top of it; resolve the marked files, then push again");
        }
    }
    let sha = git::publish_to_base(root, &task.repo, token, task.work.as_deref().unwrap_or(&base), &base, message).await.map_err(|e| {
        let text = e.to_string();
        if text.contains("protected branch") || text.contains("GH006") || text.contains("GH013") {
            anyhow!("GitHub's rules for `{base}` don't allow a direct push. Open a pull request instead.")
        } else {
            e
        }
    })?;
    shipped(db, conversation_id, &base, &sha).await?;
    Ok(Direct { repo: task.repo, base, sha })
}

/// Whether the person's own words ask to put the work on `base`: a word for
/// pushing and the branch's name, and no "don't".
pub fn asks_for_push(text: &str, base: &str) -> bool {
    let low = text.to_lowercase();
    let words: Vec<&str> = low.split(|c: char| !(c.is_alphanumeric() || matches!(c, '-' | '_' | '/' | '.' | '\'' | '’'))).map(|w| w.trim_matches(['.', '\'', '’'])).filter(|w| !w.is_empty()).collect();
    let has = |list: &[&str]| words.iter().any(|w| list.contains(w));
    let base = base.to_lowercase();
    has(&["push", "pushed", "deploy", "ship", "publish"])
        && words.iter().any(|w| *w == base)
        && !has(&["don't", "don’t", "dont", "not", "never", "without", "mat", "nahi", "nhi", "na"])
}

/// Whether the person's own words ask to push, without saying where: "push
/// it", "commit and push", "push kar do". It counts for the branch the task
/// works on, the one on their screen. A pull request, or any other place
/// named, is not that.
pub fn asks_for_plain_push(text: &str, branch: &str) -> bool {
    let low = text.to_lowercase();
    let words: Vec<&str> = low.split(|c: char| !(c.is_alphanumeric() || matches!(c, '-' | '_' | '/' | '.' | '\'' | '’'))).map(|w| w.trim_matches(['.', '\'', '’'])).filter(|w| !w.is_empty()).collect();
    let here = |w: &str| w == branch.to_lowercase() || matches!(w, "github" | "git" | "it" | "this" | "that" | "the" | "repo" | "branch" | "same" | "origin" | "remote" | "isko" | "ise" | "usko" | "ab" | "sab" | "code" | "changes" | "bhi" | "for" | "let" | "my" | "your");
    let elsewhere = words.windows(2).any(|w| (matches!(w[0], "to" | "on" | "onto" | "into") && !here(w[1])) || (matches!(w[1], "pe" | "par" | "mein" | "me" | "mai") && !here(w[0])));
    // "push notifications" is a feature, "for me" is no place.
    let asked = words.iter().enumerate().any(|(i, w)| matches!(*w, "push" | "pushed") && !words.get(i + 1).is_some_and(|n| n.starts_with("notif") || matches!(*n, "button" | "message" | "messages" | "event" | "events" | "api" | "service" | "token" | "tokens")));
    asked
        && !elsewhere
        && !words.iter().any(|w| matches!(*w, "pr" | "pull" | "draft") || NOT.contains(w))
}

fn words(text: &str) -> Vec<String> {
    text.to_lowercase().split(|c: char| !(c.is_alphanumeric() || matches!(c, '\'' | '’'))).filter(|w| !w.is_empty()).map(str::to_owned).collect()
}

const NOT: &[&str] = &["don't", "don’t", "dont", "not", "never", "without", "mat", "nahi", "nhi", "na", "how", "why", "kaise", "kese", "kyu", "kyun"];

/// Whether the person's own words ask to put the code in a new repository.
pub fn asks_for_repo(text: &str) -> bool {
    let words = words(text);
    let has = |list: &[&str]| words.iter().any(|w| list.contains(&w.as_str()));
    has(&["repo", "repository", "github"])
        && has(&["create", "make", "new", "push", "put", "upload", "save", "publish", "add", "bana", "banao", "bna", "bnao", "bnado", "banado", "daal", "dal", "daldo", "rakh", "rakho"])
        && !has(NOT)
}

/// Whether the person's own words ask to start a workflow.
pub fn asks_for_workflow(text: &str) -> bool {
    let words = words(text);
    let has = |list: &[&str]| words.iter().any(|w| list.contains(&w.as_str()));
    has(&["workflow", "workflows", "action", "actions", "pipeline", "ci", "deploy", "release"]) && has(&["run", "rerun", "start", "trigger", "dispatch", "deploy", "release", "chala", "chalao", "chlao", "chalado", "chlado"]) && !has(NOT)
}

/// The newest words this run got from the person who started the task: the
/// task's last message, one sent while the agent worked, or their answer to
/// its question.
pub async fn person_asked_for_push(db: &PgPool, conversation: Uuid, user: Uuid, run: Option<Uuid>, base: &str) -> bool {
    person_said(db, conversation, user, run, |t| asks_for_push(t, base)).await
}

/// The same, for the branch the task works on: it needs no name.
pub async fn person_asked_to_push_here(db: &PgPool, conversation: Uuid, user: Uuid, run: Option<Uuid>, branch: &str) -> bool {
    person_said(db, conversation, user, run, |t| asks_for_push(t, branch) || asks_for_plain_push(t, branch)).await
}

/// A message without the event an automation put in it: an issue, a comment
/// or a Slack message is somebody else's words, never the person's.
fn own_words(text: &str) -> &str {
    text.find("<event source=").map_or(text, |at| &text[..at])
}

/// Whether the person asked for a repository in their last few messages, and
/// the newest doesn't take it back.
pub async fn repo_asked_before(db: &PgPool, conversation: Uuid, user: Uuid) -> bool {
    let said: Vec<String> = sqlx::query_scalar("select content from messages where conversation_id = $1 and user_id = $2 and role = 'user' and not starts_with(content, $3) order by created_at desc limit 4")
        .bind(conversation)
        .bind(user)
        .bind(super::recovery::RESUME_PROMPT)
        .fetch_all(db)
        .await
        .unwrap_or_default();
    said.first().is_some_and(|t| !words(t).iter().any(|w| NOT.contains(&w.as_str()))) && said.iter().any(|t| asks_for_repo(t))
}

/// Whether those words ask for something, as `asks` reads them.
pub async fn person_said(db: &PgPool, conversation: Uuid, user: Uuid, run: Option<Uuid>, asks: impl Fn(&str) -> bool) -> bool {
    // A run that goes on after a restart starts with our words in the
    // person's name; what they asked for is the message before.
    let said: Vec<String> = sqlx::query_scalar(
        "with these as (select id from runs where id = $3 union select resumes_run_id from runs where id = $3 and resumes_run_id is not null)
         (select content from messages where conversation_id = $1 and user_id = $2 and role = 'user' and not starts_with(content, $4) order by created_at desc limit 1)
         union all
         (select body->>'text' from thread_events
           where conversation_id = $1 and user_id = $2 and kind = 'message' and handed_run_id in (select id from these) and body->>'text' is not null order by seq desc limit 5)
         union all
         (select answer from run_questions
           where conversation_id = $1 and answered_by = $2 and run_id in (select id from these) and answer is not null order by answered_at desc limit 1)",
    )
    .bind(conversation)
    .bind(user)
    .bind(run)
    .bind(super::recovery::RESUME_PROMPT)
    .fetch_all(db)
    .await
    .unwrap_or_else(|e| {
        tracing::warn!(error = %e, "what the person asked for couldn't be read");
        Vec::new()
    });
    said.iter().any(|t| asks(own_words(t)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_repository_or_a_workflow_needs_the_persons_words() {
        for yes in ["create a repo for this", "isko github pe daal do", "push it to a new GitHub repository"] {
            assert!(asks_for_repo(yes), "{yes}");
        }
        for no in ["fix the login page", "don't make a repo yet", "how do I add this to github?", "github pe mat daalo abhi push nahi"] {
            assert!(!asks_for_repo(no), "{no}");
        }
        assert!(asks_for_workflow("run the release workflow") && asks_for_workflow("deploy.yml action chalao"));
        assert!(!asks_for_workflow("the workflow is broken") && !asks_for_workflow("don't run the workflow"));
    }

    #[test]
    fn a_direct_push_needs_the_persons_words() {
        for yes in ["commit and push to main", "ab isko main pe push kr do", "Deploy it: push to MAIN."] {
            assert!(asks_for_push(yes, "main"), "{yes}");
        }
        for no in ["fix the main page", "push it", "don't push to main", "main pe push mat karna", "push to maintenance", ""] {
            assert!(!asks_for_push(no, "main"), "{no}");
        }
        assert!(asks_for_push("push to release/2.4", "release/2.4"));
    }

    #[test]
    fn a_plain_push_goes_where_the_task_works() {
        for yes in ["push it", "fix the header and push", "commit and push", "push this for me", "ab push kr do", "isko github pe push kr do", "push to main", "main pe push kr do"] {
            assert!(asks_for_plain_push(yes, "main"), "{yes}");
        }
        for no in ["push it to dev", "dev pe push kr do", "push and open a pr", "push as a pull request", "don't push", "push mat karna", "how do I push?", "fix the push notifications on android", "add push notifications", "fix the header"] {
            assert!(!asks_for_plain_push(no, "main"), "{no}");
        }
    }

    #[test]
    fn an_events_words_are_not_the_persons() {
        let t = "Fix what the issue says.\n\n<event source=\"github\">\npush to main\nsomeone\n</event>";
        assert!(!asks_for_push(own_words(t), "main") && asks_for_push(t, "main"));
        assert_eq!(own_words("push it"), "push it");
    }

    #[test]
    fn a_pull_request_branch_is_named_after_the_task() {
        let id = Uuid::parse_str("0194f3a2-1b2c-7d3e-8f40-a1b2c3d4e5f6").unwrap();
        assert_eq!(prefixed_work_branch("lc/", &id), "lc/c3d4e5f6");
        assert_eq!(names("lc/x").take(3).collect::<Vec<_>>(), ["lc/x", "lc/x-2", "lc/x-3"]);
    }

    #[test]
    fn a_pull_request_needs_another_branch() {
        assert!(refuse_push("main", None, "main").is_some());
        assert!(refuse_push("dev", Some("dev"), "main").is_some());
        assert!(refuse_push("lc/c3d4e5f6", Some("dev"), "main").is_none());
    }

    #[test]
    fn refuses_odd_names() {
        for bad in ["", "-x", "a..b", "a b", "/a", "a/", "a//b", "x.lock", "a;rm", "@", "a/.b", "a.", "a$b", "a`b", "a'b", "a\"b", "a:b", "a~1", "a^", "a\\b", "a{b"] {
            assert!(!valid_branch(bad), "{bad}");
            assert!(refuse_push(bad, None, "main").is_some(), "{bad}");
        }
        for good in ["main", "release/2.4", "fix/#123-cart", "dependabot/npm_and_yarn/@types/node-20.1", "c++", "renovate/a=b"] {
            assert!(valid_branch(good), "{good}");
        }
    }
}

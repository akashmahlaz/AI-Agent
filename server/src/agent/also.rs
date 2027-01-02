//! Further repositories of a task. It works on one (its branch, its diff,
//! its pull request); these are cloned beside that, each in a folder of its
//! own that the main one's git never sees. The agent reads and changes them
//! like any code; a push puts an extra one's changes on a branch of their
//! own there, never on the branch it started from.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

use super::{git, github, publish, tools::AgentContext};

/// Inside `.lovecode`, which neither a deploy nor the design tools look in.
const PLACE: &str = ".lovecode/repos";
/// How many a task may have beside its own.
pub const MOST: usize = 4;

#[derive(Debug, Clone, PartialEq, sqlx::FromRow)]
pub struct Also {
    pub repo: String,
    folder: String,
    work_branch: Option<String>,
}

impl Also {
    /// Where it is, seen from the workspace.
    pub fn path(&self) -> String {
        format!("{PLACE}/{}", self.folder)
    }
}

pub async fn of(db: &PgPool, task: Uuid) -> sqlx::Result<Vec<Also>> {
    sqlx::query_as("select repo, folder, work_branch from task_repos where conversation_id = $1 order by added_at, folder").bind(task).fetch_all(db).await
}

/// A folder for each: its name, or with the owner where two share one.
fn folders(repos: &[String]) -> Vec<(String, String)> {
    let name = |r: &str| r.rsplit('/').next().unwrap_or(r).to_lowercase();
    repos.iter().map(|r| (r.clone(), if repos.iter().filter(|o| name(o) == name(r)).count() > 1 { r.replace('/', "-") } else { name(r) })).collect()
}

pub async fn keep(db: &PgPool, task: Uuid, repos: &[String]) -> sqlx::Result<()> {
    for (repo, folder) in folders(repos) {
        sqlx::query("insert into task_repos (conversation_id, repo, folder) values ($1, $2, $3) on conflict do nothing").bind(task).bind(repo).bind(folder).execute(db).await?;
    }
    Ok(())
}

/// Makes their place, unseen by the main repository's git.
pub fn make_room(root: &Path) -> Result<()> {
    for part in [".lovecode", PLACE] {
        let at = root.join(part);
        if std::fs::symlink_metadata(&at).is_ok_and(|m| !m.is_dir()) {
            bail!("The repository has a file called {part}, where its other repositories would go.");
        }
        std::fs::create_dir_all(at)?;
    }
    let hide = root.join(".git/info/exclude");
    std::fs::create_dir_all(root.join(".git/info"))?;
    let had = std::fs::read_to_string(&hide).unwrap_or_default();
    std::fs::write(&hide, format!("{}\n/{PLACE}/\n", had.trim_end()))?;
    Ok(())
}

/// Clones them beside a main repository that was cloned just now: nothing of
/// the agent's has run there yet, so its folders are what they seem.
pub async fn clone_beside(db: &PgPool, root: &Path, user: Uuid, all: &[Also]) -> Result<()> {
    make_room(root)?;
    for a in all {
        let token = crate::http::github_app::token_for_repo_in(db, user, &a.repo).await.map_err(|e| anyhow!("{e}"))?;
        let token = token.ok_or_else(|| anyhow!("GitHub is not connected, so {} can't be opened.", a.repo))?;
        let at = root.join(a.path());
        let base = git::ensure_checkout(&at, &a.repo, None, &token).await.with_context(|| format!("{} couldn't be opened. Check that it still exists and that lovecode may read it", a.repo))?;
        if let (Some(work), Some(base)) = (&a.work_branch, base) {
            git::resume_branch(&at, &a.repo, &token, work, &base).await?;
        }
    }
    Ok(())
}

/// What the agent is told.
pub fn note(all: &[Also], leads: bool) -> String {
    if all.is_empty() {
        return String::new();
    }
    let list: Vec<String> = all.iter().map(|a| format!("- {} in `{}`", a.repo, a.path())).collect();
    let publish = if leads { " Changes there are not part of this repository's commit: commit each with `publish_changes` and its name as `repo`. With `push: true`, only when the person asked for a push, it goes to a branch of its own there." } else { "" };
    format!(
        "\n\n<otherRepositories>\nThe person added these repositories to the task, checked out beside the main one:\n{}\nSearches from the root leave them out: name their folder. Read their AGENTS.md before changing them.{publish}\n</otherRepositories>",
        list.join("\n")
    )
}

/// `publish_changes` for one of them.
pub async fn publish(ctx: &AgentContext, task: Uuid, repo: &str, title: &str, push: bool, in_team: bool) -> Result<Value> {
    let all = of(&ctx.db, task).await?;
    let Some(a) = all.iter().find(|a| a.repo.eq_ignore_ascii_case(repo)) else {
        bail!("{repo} isn't one of this task's repositories. Leave `repo` out for the main one.");
    };
    if ctx.allowed_repos.is_some() && !crate::http::perm::repo_in(&ctx.allowed_repos, &a.repo) {
        bail!("none of the person's groups can open {}", a.repo);
    }
    let prefix: Option<String> = sqlx::query_scalar("select w.branch_prefix from conversations c join workspaces w on w.id = c.workspace_id where c.id = $1").bind(task).fetch_optional(&ctx.db).await?;
    let work = a.work_branch.clone().unwrap_or_else(|| publish::prefixed_work_branch(prefix.as_deref().unwrap_or("lc/"), &task));
    let (root, cwd): (&Path, PathBuf) = (ctx.workspace.root(), ctx.workspace.root().join(a.path()));
    if !push {
        let (on, commits) = git::commit_local(root, &cwd, Some(&work), title).await?;
        if commits == 0 {
            bail!("nothing to commit: {} has no changes", a.repo);
        }
        return Ok(json!({ "committed": true, "repo": a.repo, "branch": on, "commits": commits, "github": "not pushed: when the person asks for a push, call this again with push" }));
    }
    if in_team {
        bail!("in a team workspace a person pushes. Commit without push and tell them which branch of {} has it", a.repo);
    }
    if !publish::person_asked_to_push_here(&ctx.db, task, ctx.user_id, ctx.run_id, &work).await {
        bail!("the person hasn't asked for a push. Commit without push, and tell them they can ask for it");
    }
    let token = crate::http::github_app::token_for_repo_in(&ctx.db, ctx.user_id, &a.repo).await.map_err(|e| anyhow!("{e}"))?.ok_or_else(|| anyhow!("GitHub is not connected"))?;
    let (owner, name) = a.repo.split_once('/').ok_or_else(|| anyhow!("bad repo name"))?;
    // The first push takes a free name; somebody else's branch is never
    // written to.
    if a.work_branch.is_none() && github::branch_sha(&ctx.http, &token, owner, name, &work).await?.is_some() {
        bail!("{} already has a branch called {work}", a.repo);
    }
    let (base, sha) = git::publish(root, &cwd, &a.repo, &token, &work, title).await?;
    sqlx::query("update task_repos set work_branch = $3 where conversation_id = $1 and repo = $2").bind(task).bind(&a.repo).bind(&work).execute(&ctx.db).await?;
    let mut entry = crate::http::audit::Audit::person(ctx.user_id, "task.pushed");
    if let Some(ws) = ctx.workspace_id {
        entry = entry.workspace(ws);
    }
    crate::http::audit::write_logged(&ctx.db, entry.target("task", task, Some(&a.repo)).after(json!({ "branch": work, "sha": sha, "by": "agent, asked by the person" }))).await;
    Ok(json!({
        "pushed": true, "repo": a.repo, "branch": work, "commit": sha,
        "open_pull_request": format!("https://github.com/{}/compare/{base}...{work}?expand=1", a.repo),
        "note": "give the person the link: it opens the pull request for these changes",
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_repository_has_a_folder_of_its_own() {
        let all = ["a/Web", "b/web", "a/api"].map(str::to_owned);
        assert_eq!(folders(&all).into_iter().map(|f| f.1).collect::<Vec<_>>(), ["a-Web", "b-web", "api"]);
        let one = Also { repo: "a/api".into(), folder: "api".into(), work_branch: None };
        assert!(note(&[], true).is_empty());
        let said = note(std::slice::from_ref(&one), true);
        assert!(said.contains("a/api in `.lovecode/repos/api`") && said.contains("publish_changes"));
        assert!(!note(&[one], false).contains("publish_changes"));
    }
}

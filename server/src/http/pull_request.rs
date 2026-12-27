//! POST /agent/conversations/{id}/pull-request: the person opens the pull
//! request for a task from the review page.
//!
//! This is the only place a pull request is opened. The agent can push its
//! task's own branch, but it can't open one; nothing is proposed to the
//! repository until the person presses the button. The server commits what
//! is in the workspace, pushes the task's branch (with the same checks as
//! the agent's push) and opens the pull request through the person's
//! GitHub App installation, with no model in between.

use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    agent::{github, publish, tools::Workspace},
    http::error::{AppError, AppResult},
    state::AppState,
};

#[derive(Deserialize)]
pub struct PullRequestBody {
    /// Branch to merge into; the branch the task started from, or the
    /// repository's default branch, when left out.
    #[serde(default)]
    pub base: Option<String>,
    pub title: String,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub draft: bool,
    /// GitHub logins to ask for a review.
    #[serde(default)]
    pub reviewers: Vec<String>,
    /// Notes to post on lines of the diff, as one comment-only review.
    #[serde(default)]
    pub comments: Vec<LineComment>,
}

#[derive(Deserialize)]
pub struct LineComment {
    pub path: String,
    pub line: u64,
    /// "LEFT" for a removed line, "RIGHT" (the default) otherwise.
    #[serde(default)]
    pub side: Option<String>,
    pub body: String,
}

const MAX_TITLE: usize = 256;
const MAX_BODY: usize = 60_000;
const MAX_REVIEWERS: usize = 15;
const MAX_COMMENTS: usize = 50;

fn valid_login(login: &str) -> bool {
    !login.is_empty()
        && login.len() <= 39
        && !login.starts_with('-')
        && login.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn valid_comment_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 1024
        && !path.starts_with('/')
        && !path.split('/').any(|seg| seg.is_empty() || seg == "." || seg == "..")
}

/// Checks the request and gives back the cleaned title, the base to use
/// (if the request named one) and the review comments as GitHub takes them.
fn check_body(body: &PullRequestBody, work: &str) -> Result<(String, Option<String>, Vec<Value>), String> {
    let title = body.title.trim();
    if title.is_empty() {
        return Err("Give the pull request a title.".into());
    }
    if title.len() > MAX_TITLE {
        return Err(format!("The title can be at most {MAX_TITLE} characters."));
    }
    if body.body.as_deref().is_some_and(|b| b.len() > MAX_BODY) {
        return Err("The description is too long.".into());
    }
    let base = body.base.as_deref().map(str::trim).filter(|b| !b.is_empty()).map(str::to_owned);
    if let Some(b) = base.as_deref() {
        if !publish::valid_branch(b) {
            return Err("That base branch name isn't valid.".into());
        }
        if b == work {
            return Err("A pull request can't merge a branch into itself.".into());
        }
    }
    if body.reviewers.len() > MAX_REVIEWERS || !body.reviewers.iter().all(|r| valid_login(r)) {
        return Err("Reviewers must be GitHub usernames.".into());
    }
    if body.comments.len() > MAX_COMMENTS {
        return Err(format!("At most {MAX_COMMENTS} comments can be posted at once."));
    }
    let mut comments = Vec::with_capacity(body.comments.len());
    for c in &body.comments {
        let side = match c.side.as_deref().unwrap_or("RIGHT") {
            s @ ("LEFT" | "RIGHT") => s,
            _ => return Err("A comment's side must be LEFT or RIGHT.".into()),
        };
        if !valid_comment_path(&c.path) || c.line == 0 || c.body.trim().is_empty() || c.body.len() > MAX_BODY {
            return Err("Each comment needs a file, a line and some text.".into());
        }
        comments.push(json!({ "path": c.path, "line": c.line, "side": side, "body": c.body }));
    }
    Ok((title.to_owned(), base, comments))
}

fn github_error(what: &str, err: anyhow::Error) -> AppError {
    tracing::warn!(error = %err, "{what} failed");
    AppError::ServiceUnavailable(format!("{what}: {err}"))
}

pub async fn open_pull_request(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(body): Json<PullRequestBody>,
) -> AppResult<Json<Value>> {
    let auth = super::perm::authed(&state, &headers).await?;
    let user_id = auth.user_id;

    // Only the task's starter, when their role may open pull requests, and
    // only on a repository their groups can still open.
    let access = super::perm::task(&state, &auth, id, super::perm::TaskAccess::OpenPr).await?;
    if let Some(repo) = &access.repo {
        super::perm::repo_allowed(&state, &access.member, repo).await?;
    }
    let task = publish::load(&state.db, id, user_id)
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
        .ok_or_else(|| AppError::BadRequest("This task has no repository, so there is nothing to open a pull request on.".into()))?;
    let (title, asked_base, comments) = check_body(&body, &task.work).map_err(AppError::BadRequest)?;

    // The workspace's policy: who opens pull requests, and the sign-off a
    // person gives first (the request waits in the reviewers' inbox).
    if let Some(repo) = &access.repo {
        if let Some(approval) = super::policy::may_open_pr(&state, &access.member, id, repo, &title).await? {
            return Err(AppError::Detail(
                axum::http::StatusCode::CONFLICT,
                "needs_review",
                "This pull request needs a person's sign-off first. The request is in the reviewers' inbox; you can open it once they approve.".into(),
                serde_json::json!({ "approval": approval }),
            ));
        }
    }

    // The agent may still be changing files; wait until it's done.
    let live = sqlx::query_scalar::<_, Uuid>(
        "select id from runs where conversation_id = $1 and status in ('queued', 'running')",
    )
    .bind(id)
    .fetch_all(&state.db)
    .await?;
    if live.iter().any(|run| state.agents.get(run).is_some()) {
        return Err(AppError::Conflict("The agent is still working on this task. Open the pull request once it has finished.".into()));
    }

    // The Reviewer guard (Agents page): a task the team worked opens a pull
    // request only once the Reviewer approved it.
    let guard_on = super::team::config_any(&state, access.workspace_id, user_id).await?.guards.reviewer_must_approve;
    if guard_on {
        use sqlx::Row;
        let r = sqlx::query(
            "select review->>'verdict' as verdict, exists(select 1 from runs where conversation_id = $1 and agent_key = 'P') as team
               from conversations where id = $1",
        )
        .bind(id)
        .fetch_one(&state.db)
        .await?;
        let verdict: Option<String> = r.try_get("verdict")?;
        if r.try_get::<bool, _>("team")? && verdict.as_deref() != Some("approve") {
            return Err(AppError::Conflict(
                "The Reviewer hasn't approved this change yet. This workspace asks for the Reviewer's approval before a pull request opens.".into(),
            ));
        }
    }

    // The token reaches only this task's repository.
    let gh = super::github_app::token_for_repo(&state, user_id, &task.repo)
        .await?
        .ok_or_else(|| AppError::BadRequest("Connect GitHub first.".into()))?;
    let root = super::agent::workspace_path_for(&state, &user_id, &id, None)?;
    let workspace = Workspace::new(root).map_err(|e| AppError::Internal(e.to_string()))?;
    let http = crate::agent::net_guard::client();

    // The base branch moved under files this task changed: the conflict
    // card instead of a pull request that can't merge. A check GitHub
    // doesn't answer doesn't stop the pull request.
    if let Some(repo) = &access.repo {
        if let Ok(Some(c)) = super::run_states::check(&state, id, repo, &gh, workspace.root()).await {
            let n = c["files"].as_array().map(Vec::len).unwrap_or(0);
            let msg = format!("{} changed while the agents worked. It changes {n} of the same file{}. Let the agents rebase and fix it, or resolve it yourself.", c["base"].as_str().unwrap_or("The base branch"), if n == 1 { "" } else { "s" });
            return Err(AppError::Detail(axum::http::StatusCode::CONFLICT, "conflict", msg, c));
        }
    }

    // 1. Commit what's in the workspace and push the task's own branch.
    //    When the agent already pushed everything, this only checks that
    //    the branch is up to date.
    let pushed = publish::push(&state.db, http, &gh, workspace.root(), id, user_id, &title)
        .await
        .map_err(|e| AppError::BadRequest(e.to_string()))?;

    // 2. Open the pull request into the chosen base, as a draft when the
    //    workspace says so (settings → GitHub).
    let ws_drafts: bool = sqlx::query_scalar("select draft_prs from workspaces where id = $1").bind(access.member.workspace_id).fetch_optional(&state.db).await?.unwrap_or(false);
    let base = asked_base
        .or_else(|| task.base.clone())
        .unwrap_or_else(|| pushed.default_branch.clone());
    if base == pushed.branch {
        return Err(AppError::BadRequest("A pull request can't merge a branch into itself.".into()));
    }
    let (owner, name) = pushed
        .repo
        .split_once('/')
        .ok_or_else(|| AppError::Internal("bad repo name".into()))?;
    // Shared thread: the description credits everyone who contributed.
    let described = {
        let mut text = body.body.clone().unwrap_or_default();
        if let Some(credit) = crate::delta::credits(&state.db, id).await {
            text.push_str(&credit);
        }
        text
    };
    let (pr, updated_existing) = match github::create_pull_request(
        http,
        &gh,
        owner,
        name,
        &title,
        &pushed.branch,
        &base,
        Some(described.as_str()).filter(|b| !b.trim().is_empty()),
        body.draft || ws_drafts,
    )
    .await
    {
        Ok(pr) => (pr, false),
        // One is already open for this branch: the push updated it.
        Err(err) if err.to_string().contains("already exists") => (
            github::list_pull_requests_for_head(http, &gh, owner, name, &pushed.branch)
                .await
                .map_err(|e| github_error("finding the open pull request", e))?,
            true,
        ),
        Err(err) => return Err(github_error("opening the pull request", err)),
    };
    let number = pr.get("number").and_then(Value::as_u64).ok_or_else(|| AppError::Internal("GitHub gave no pull request number".into()))?;
    let url = pr.get("html_url").and_then(Value::as_str).unwrap_or_default().to_owned();
    let draft = pr.get("draft").and_then(Value::as_bool).unwrap_or(body.draft);
    let opened_base = pr.pointer("/base/ref").and_then(Value::as_str).unwrap_or(&base).to_owned();

    // 3. Reviewers and line notes. Either can fail on its own (someone who
    //    isn't a collaborator, a line outside the diff); the pull request
    //    stays open and the answer says what didn't happen.
    let mut warnings: Vec<String> = Vec::new();
    let mut requested: Vec<String> = Vec::new();
    if !body.reviewers.is_empty() {
        match github::request_reviewers(http, &gh, owner, name, number, &body.reviewers).await {
            Ok(v) => {
                requested = v
                    .get("requested_reviewers")
                    .and_then(Value::as_array)
                    .map(|a| a.iter().filter_map(|u| u.get("login").and_then(Value::as_str).map(str::to_owned)).collect())
                    .unwrap_or_else(|| body.reviewers.clone());
            }
            Err(err) => {
                tracing::warn!(error = %err, "requesting reviewers failed");
                warnings.push("GitHub didn't accept the reviewers.".into());
            }
        }
    }
    let mut comments_posted = 0usize;
    if !comments.is_empty() {
        match github::comment_review(http, &gh, owner, name, number, "Notes from the review.", &comments).await {
            Ok(_) => comments_posted = comments.len(),
            Err(err) => {
                tracing::warn!(error = %err, "posting review comments failed");
                warnings.push("GitHub didn't accept the review comments.".into());
            }
        }
    }

    // 4. Keep a note in the task, so the chat and the review page show the
    //    pull request after a reload. The text is what a later run reads;
    //    the data part is what the web app draws as the pull request card.
    let note = format!(
        "{} pull request #{number} into `{opened_base}`: {url}",
        if updated_existing { "Updated" } else if draft { "Opened draft" } else { "Opened" }
    );
    let parts = json!([
        { "type": "data-pull-request", "data": {
            "pr_url": url, "pr_number": number, "base": opened_base, "branch": pushed.branch,
            "draft": draft, "updated_existing": updated_existing
        } }
    ]);
    sqlx::query(
        "insert into messages (id, conversation_id, user_id, role, content, parts) values ($1, $2, $3, 'assistant', $4, $5)",
    )
    .bind(Uuid::now_v7())
    .bind(id)
    .bind(user_id)
    .bind(&note)
    .bind(&parts)
    .execute(&state.db)
    .await?;
    sqlx::query("update conversations set updated_at = now(), pr_number = $2, pr_url = $3, pr_state = $4, pr_checked_at = null where id = $1")
        .bind(id)
        .bind(number as i32)
        .bind(&url)
        .bind(if draft { "draft" } else { "open" })
        .execute(&state.db)
        .await?;
    crate::http::hooks::emit(&state.db, access.workspace_id, "pull_request.opened", json!({ "task": id, "repo": access.repo, "number": number, "url": url })).await;
    crate::http::automations::task_moved(&state.db, id, "pr_open").await;
    crate::agent::team::set_state(&state.db, id, "pr_open", None).await.map_err(super::team::internal)?;
    super::audit::write_logged(
        &state.db,
        super::audit::Audit::person(user_id, if updated_existing { "pr.updated" } else { "pr.opened" })
            .workspace(access.workspace_id)
            .target("task", id, access.repo.as_deref())
            .after(json!({ "number": number, "url": url, "base": opened_base, "branch": pushed.branch, "draft": draft }))
            .req(&headers),
    )
    .await;

    Ok(Json(json!({
        "number": number,
        "url": url,
        "base": opened_base,
        "branch": pushed.branch,
        "draft": draft,
        "updated_existing": updated_existing,
        "reviewers": requested,
        "comments_posted": comments_posted,
        "warnings": warnings,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(v: Value) -> PullRequestBody {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn needs_a_title() {
        assert!(check_body(&body(json!({ "title": "  " })), "w").is_err());
        let (title, base, comments) = check_body(&body(json!({ "title": " Fix it " })), "w").unwrap();
        assert_eq!(title, "Fix it");
        assert!(base.is_none() && comments.is_empty());
    }

    #[test]
    fn base_must_be_another_valid_branch() {
        assert!(check_body(&body(json!({ "title": "t", "base": "w" })), "w").is_err());
        assert!(check_body(&body(json!({ "title": "t", "base": "a..b" })), "w").is_err());
        let (_, base, _) = check_body(&body(json!({ "title": "t", "base": "release/2.4" })), "w").unwrap();
        assert_eq!(base.as_deref(), Some("release/2.4"));
    }

    #[test]
    fn checks_reviewers_and_comments() {
        assert!(check_body(&body(json!({ "title": "t", "reviewers": ["ok-name", "bad name"] })), "w").is_err());
        assert!(check_body(&body(json!({ "title": "t", "comments": [{ "path": "../x", "line": 1, "body": "b" }] })), "w").is_err());
        assert!(check_body(&body(json!({ "title": "t", "comments": [{ "path": "a.rs", "line": 0, "body": "b" }] })), "w").is_err());
        assert!(check_body(&body(json!({ "title": "t", "comments": [{ "path": "a.rs", "line": 3, "side": "UP", "body": "b" }] })), "w").is_err());
        let (_, _, comments) = check_body(
            &body(json!({ "title": "t", "reviewers": ["octocat"], "comments": [
                { "path": "src/a.rs", "line": 3, "body": "why?" },
                { "path": "src/b.rs", "line": 9, "side": "LEFT", "body": "gone" }
            ] })),
            "w",
        )
        .unwrap();
        assert_eq!(comments[0]["side"], "RIGHT");
        assert_eq!(comments[1]["side"], "LEFT");
        assert_eq!(comments[1]["line"], 9);
    }
}

/// GET /agent/conversations/{id}/pull-request: the task's pull request as
/// GitHub last reported it (state, checks on its head, reviewers asked),
/// read again first when that was more than 30 seconds ago.
pub async fn pull_request_status(State(state): State<AppState>, Path(id): Path<Uuid>, headers: HeaderMap) -> AppResult<Json<Value>> {
    use sqlx::Row;
    let auth = super::perm::authed(&state, &headers).await?;
    let access = super::perm::task(&state, &auth, id, super::perm::TaskAccess::Read).await?;
    let read = |state: AppState| async move {
        sqlx::query(
            "select repo, pr_number, pr_url, pr_state, pr_checks, pr_reviewers, pr_checked_at,
                    pr_checked_at is null or pr_checked_at < now() - interval '30 seconds' as stale
               from conversations where id = $1",
        )
        .bind(id)
        .fetch_one(&state.db)
        .await
    };
    let mut r = read(state.clone()).await?;
    let number: Option<i32> = r.try_get("pr_number")?;
    let Some(number) = number else { return Ok(Json(serde_json::json!({ "open": false }))) };
    if r.try_get::<bool, _>("stale")? {
        if let Some(repo) = r.try_get::<Option<String>, _>("repo")? {
            match tokio::time::timeout(std::time::Duration::from_secs(8), super::board::poll_one(&state, id, access.owner_id, &repo, number)).await {
                Ok(Ok(())) => r = read(state.clone()).await?,
                Ok(Err(e)) => tracing::debug!(task = %id, error = %e, "couldn't read the pull request from GitHub"),
                Err(_) => tracing::debug!(task = %id, "GitHub took too long"),
            }
        }
    }
    Ok(Json(serde_json::json!({
        "open": true,
        "number": number,
        "url": r.try_get::<Option<String>, _>("pr_url")?,
        "state": r.try_get::<Option<String>, _>("pr_state")?,
        "checks": r.try_get::<Option<Value>, _>("pr_checks")?,
        "reviewers": r.try_get::<Option<Vec<String>>, _>("pr_reviewers")?,
        "checkedAt": r.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("pr_checked_at")?,
    })))
}

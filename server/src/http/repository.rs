//! POST /agent/conversations/{id}/repository: a task that started without a
//! repository gets one. Its files become the first commit on `main` of a new
//! GitHub repository, and from then on it is an ordinary repository task:
//! later work goes to its own branch and a pull request.
//!
//! Only an empty repository is accepted, so nothing on GitHub is ever
//! overwritten. Where GitHub doesn't let the app make a repository (personal
//! accounts), the answer is `create_on_github` with GitHub's own page filled
//! in; the person makes it there and calls again with `existing`.

use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    error::{AppError, AppResult},
    github_app,
    perm::{self, TaskAccess},
};
use crate::{
    agent::{git, github, net_guard, tools::Workspace},
    state::AppState,
};

#[derive(Deserialize)]
pub struct Body {
    /// `name`, or `owner/name`.
    pub name: String,
    #[serde(default = "yes")]
    pub private: bool,
    /// The person already made it on GitHub.
    #[serde(default)]
    pub existing: bool,
}

fn yes() -> bool {
    true
}

/// GitHub's rule for repository and account names, near enough.
pub fn valid_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 100 && !matches!(s, "." | "..") && !s.ends_with(".git") && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

pub async fn create(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(body): Json<Body>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::OpenPr).await?;
    if task.repo.as_deref().is_some_and(|r| !r.is_empty()) {
        return Err(AppError::Conflict("This task already has a repository.".into()));
    }
    let user = auth.user_id;
    let name = body.name.trim();
    let (owner, name) = match name.split_once('/') {
        Some((o, n)) => (Some(o.to_owned()), n.to_owned()),
        None => (None, name.to_owned()),
    };
    if !valid_name(&name) || owner.as_deref().is_some_and(|o| !valid_name(o)) {
        return Err(AppError::BadRequest("A repository name has only letters, numbers, dashes, dots and underscores.".into()));
    }
    let live: bool = sqlx::query_scalar("select exists(select 1 from runs where conversation_id = $1 and status in ('queued', 'running'))").bind(id).fetch_one(&state.db).await?;
    if live {
        return Err(AppError::Conflict("The agent is still working on this task. Put it on GitHub once it has finished.".into()));
    }
    let Some(token) = github_app::token_for_user(&state, user).await? else {
        return Err(AppError::Detail(StatusCode::CONFLICT, "connect_github", "Connect GitHub first, then put this code there.".into(), json!({})));
    };
    let status = github_app::status(&state, user).await?;
    let http = net_guard::client();
    let owner = match owner.or_else(|| status["login"].as_str().map(str::to_owned)) {
        Some(o) => o,
        None => github::get_status(http, Some(&token)).await.ok().and_then(|v| v["login"].as_str().map(str::to_owned)).ok_or_else(|| AppError::BadRequest("Name it as owner/name.".into()))?,
    };
    let full = format!("{owner}/{name}");
    perm::repo_allowed(&state, &task.member, &full).await?;

    if !body.existing {
        if let Err(err) = github::create_repo_in(http, &token, &owner, status["app"] == true, &name, body.private).await {
            tracing::info!(error = %err, "GitHub didn't let the server make a repository");
            if err.to_string().contains("already exists") {
                return Err(AppError::Conflict(format!("{full} already exists on GitHub. Pick another name.")));
            }
            let url = format!("https://github.com/new?owner={owner}&name={name}&visibility={}", if body.private { "private" } else { "public" });
            return Err(AppError::Detail(
                StatusCode::CONFLICT,
                "create_on_github",
                "GitHub lets only you make a repository in your account. Make it on GitHub (leave it empty), then come back here.".into(),
                json!({ "url": url, "repo": full, "manageUrl": status["manageUrl"] }),
            ));
        }
    }

    // It must be there, reachable, and empty.
    let info = github::get_repo(http, &token, &owner, &name).await.map_err(|_| {
        AppError::Detail(
            StatusCode::CONFLICT,
            "no_access",
            format!("{full} isn't there yet, or lovecode can't open it. Check that it exists and that the GitHub app may use it."),
            json!({ "manageUrl": status["manageUrl"] }),
        )
    })?;
    let full = info["full_name"].as_str().unwrap_or(&full).to_owned();
    let branches = github::list_branches(http, &token, &owner, &name).await.map_err(|e| AppError::ServiceUnavailable(format!("reading the repository: {e}")))?;
    if branches.as_array().is_none_or(|b| !b.is_empty()) {
        return Err(AppError::Conflict(format!("{full} already has code in it. Use an empty repository, so nothing there is overwritten.")));
    }

    let root = super::agent::workspace_path_for(&state, &task.owner_id, &id, None)?;
    crate::agent::task_files::ensure(&state.db, id, &root).await.map_err(|e| AppError::Internal(e.to_string()))?;
    let ws = Workspace::new(root).map_err(|e| AppError::Internal(e.to_string()))?;
    let push = github_app::token_for_repo(&state, user, &full).await?.unwrap_or(token);
    let sha = git::publish_new(ws.root(), &full, &push).await.map_err(|e| AppError::BadRequest(e.to_string()))?;

    sqlx::query("update conversations set repo = $2, branch = $3, updated_at = now() where id = $1 and coalesce(repo, '') = ''")
        .bind(id)
        .bind(&full)
        .bind(git::FIRST_BRANCH)
        .execute(&state.db)
        .await?;
    super::projects::moved_to_repo(&state.db, id, &full).await?;
    crate::agent::publish::shipped(&state.db, id, git::FIRST_BRANCH, &sha).await.map_err(|e| AppError::Internal(e.to_string()))?;
    audit::write(&state.db, Audit::person(user, "task.repository_created").workspace(task.workspace_id).target("task", id, Some(&full)).after(json!({ "repo": full, "private": info["private"] })).req(&headers)).await?;
    Ok(Json(json!({ "repo": full, "url": format!("https://github.com/{full}"), "branch": git::FIRST_BRANCH })))
}

#[cfg(test)]
mod tests {
    #[test]
    fn names() {
        for ok in ["app", "my-app.v2", "A_b"] {
            assert!(super::valid_name(ok));
        }
        for bad in ["", "..", "a b", "a/b", "x.git", "é", "a?b"] {
            assert!(!super::valid_name(bad), "{bad}");
        }
    }
}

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
use sqlx::PgPool;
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
    let live: bool = sqlx::query_scalar("select exists(select 1 from runs where conversation_id = $1 and status in ('queued', 'running'))").bind(id).fetch_one(&state.db).await?;
    if live {
        return Err(AppError::Conflict("The agent is still working on this task. Put it on GitHub once it has finished.".into()));
    }
    let place = Place::find(&state.db, auth.user_id, &body.name).await?;
    perm::repo_allowed(&state, &task.member, &place.full()).await?;
    let root = super::agent::workspace_path_for(&state, &task.owner_id, &id, None)?;
    let (full, private) = place.fill(&state.db, id, root, body.private, body.existing).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "task.repository_created").workspace(task.workspace_id).target("task", id, Some(&full)).after(json!({ "repo": full, "private": private })).req(&headers)).await?;
    Ok(Json(json!({ "repo": full, "url": format!("https://github.com/{full}"), "branch": git::FIRST_BRANCH })))
}

/// Where a new repository goes: whose account, and with which key.
pub struct Place {
    user: Uuid,
    token: String,
    /// GitHub as the person linked it (github_app::status).
    status: Value,
    owner: String,
    name: String,
}

impl Place {
    /// `name`, or `owner/name`.
    pub async fn find(db: &PgPool, user: Uuid, name: &str) -> AppResult<Place> {
        let name = name.trim();
        let (owner, name) = match name.split_once('/') {
            Some((o, n)) => (Some(o.to_owned()), n.to_owned()),
            None => (None, name.to_owned()),
        };
        if !valid_name(&name) || owner.as_deref().is_some_and(|o| !valid_name(o)) {
            return Err(AppError::BadRequest("A repository name has only letters, numbers, dashes, dots and underscores.".into()));
        }
        let Some(token) = github_app::token_for_account_in(db, user, owner.as_deref()).await? else {
            return Err(AppError::Detail(StatusCode::CONFLICT, "connect_github", "Connect GitHub first, then put this code there.".into(), json!({})));
        };
        let mut status = github_app::status_in(db, user).await?;
        // Where its own account's repositories are chosen, when there are several.
        if let Some(a) = status["accounts"].as_array().and_then(|a| a.iter().find(|a| owner.as_deref().is_some_and(|o| a["login"].as_str().is_some_and(|l| l.eq_ignore_ascii_case(o)))).cloned()) {
            status["manageUrl"] = a["manageUrl"].clone();
        }
        let owner = match owner.or_else(|| status["login"].as_str().map(str::to_owned)) {
            Some(o) => o,
            None => github::get_status(net_guard::client(), Some(&token)).await.ok().and_then(|v| v["login"].as_str().map(str::to_owned)).ok_or_else(|| AppError::BadRequest("Name it as owner/name.".into()))?,
        };
        Ok(Place { user, token, status, owner, name })
    }

    pub fn full(&self) -> String {
        format!("{}/{}", self.owner, self.name)
    }

    /// Makes the repository (unless the person did) and puts the task's code
    /// in it. Gives its full name and whether it is private.
    pub async fn fill(self, db: &PgPool, task: Uuid, root: std::path::PathBuf, private: bool, existing: bool) -> AppResult<(String, bool)> {
        let full = self.full();
        let Place { user, token, status, owner, name } = self;
        let http = net_guard::client();
        let user_auth = github_app::user_token_in(db, user, Some(&owner)).await.ok().flatten();
        let mut created_info: Option<Value> = None;

        if !existing {
            // Prefer the user's own OAuth token so personal repos can be created
            // directly via POST /user/repos (installation tokens can't do that).
            let created = if let Some((installation, ref utok)) = user_auth {
                match github::create_repo_in(http, utok, &owner, false, &name, private).await {
                    Ok(v) => {
                        if let Some(repo_id) = v["id"].as_i64() {
                            github_app::add_repo_to_installation(installation, utok, repo_id).await;
                        }
                        Ok(v)
                    }
                    Err(e) if e.to_string().contains("already exists") => Err(e),
                    Err(_) => github::create_repo_in(http, &token, &owner, status["app"] == true, &name, private).await,
                }
            } else {
                github::create_repo_in(http, &token, &owner, status["app"] == true, &name, private).await
            };
            match created {
                Ok(v) => created_info = Some(v),
                Err(err) => {
                    tracing::info!(error = %err, "GitHub didn't let the server make a repository");
                    if err.to_string().contains("already exists") {
                        return Err(AppError::Conflict(format!("{full} already exists on GitHub. Pick another name.")));
                    }
                    // The app may make it, but only with the person's own token,
                    // which connections made long ago don't have.
                    if user_auth.is_none() && github_app::may_create(db, user, &owner).await {
                        return Err(AppError::Detail(StatusCode::CONFLICT, "reconnect_github", "Connect GitHub once more, so lovecode can make repositories for you.".into(), json!({})));
                    }
                    let url = format!("{}/new?owner={owner}&name={name}&visibility={}", github::WEB_BASE, if private { "private" } else { "public" });
                    return Err(AppError::Detail(
                        StatusCode::CONFLICT,
                        "create_on_github",
                        "GitHub lets only you make a repository in your account. Make it there and leave it empty; the code is pushed as soon as it exists.".into(),
                        json!({ "url": url, "repo": full, "manageUrl": status["manageUrl"] }),
                    ));
                }
            }
        }

        // It must be there, reachable, and empty. Use the freshly created repo
        // response or fall back to the user token if the app installation hasn't
        // picked up the new repository yet.
        let mut active_token = token.clone();
        let info = match created_info {
            Some(v) => v,
            None => match github::get_repo(http, &token, &owner, &name).await {
                Ok(v) => v,
                Err(_) => {
                    if let Some((installation, ref utok)) = user_auth {
                        if let Ok(v) = github::get_repo(http, utok, &owner, &name).await {
                            if let Some(repo_id) = v["id"].as_i64() {
                                github_app::add_repo_to_installation(installation, utok, repo_id).await;
                            }
                            active_token = utok.clone();
                            v
                        } else {
                            return Err(AppError::Detail(
                                StatusCode::CONFLICT,
                                "no_access",
                                format!("{full} isn't there yet, or lovecode can't open it. Check that it exists and that the GitHub app may use it."),
                                json!({ "manageUrl": status["manageUrl"] }),
                            ));
                        }
                    } else {
                        return Err(AppError::Detail(
                            StatusCode::CONFLICT,
                            "no_access",
                            format!("{full} isn't there yet, or lovecode can't open it. Check that it exists and that the GitHub app may use it."),
                            json!({ "manageUrl": status["manageUrl"] }),
                        ));
                    }
                }
            },
        };
        let full = info["full_name"].as_str().unwrap_or(&full).to_owned();
        let branches = match github::list_branches(http, &active_token, &owner, &name).await {
            Ok(b) => b,
            Err(_) if user_auth.is_some() => {
                let utok = &user_auth.as_ref().unwrap().1;
                active_token = utok.clone();
                github::list_branches(http, utok, &owner, &name).await.map_err(|e| AppError::ServiceUnavailable(format!("reading the repository: {e}")))?
            }
            Err(e) => return Err(AppError::ServiceUnavailable(format!("reading the repository: {e}"))),
        };
        if branches.as_array().is_none_or(|b| !b.is_empty()) {
            return Err(AppError::Conflict(format!("{full} already has code in it. Use an empty repository, so nothing there is overwritten.")));
        }

        crate::agent::task_files::ensure(db, task, &root).await.map_err(|e| AppError::Internal(e.to_string()))?;
        let ws = Workspace::new(root).map_err(|e| AppError::Internal(e.to_string()))?;
        let push = match github_app::token_for_repo_in(db, user, &full).await {
            Ok(Some(t)) => t,
            _ => user_auth.map(|(_, t)| t).unwrap_or(active_token),
        };
        let sha = git::publish_new(ws.root(), &full, &push).await.map_err(|e| AppError::BadRequest(e.to_string()))?;

        // From here on its name is its own, not the first message.
        if let Some(p) = super::projects::of_task(db, task).await? {
            super::projects::settle_name(db, &p, ws.root(), None).await?;
        }
        sqlx::query("update conversations set repo = $2, branch = $3, updated_at = now() where id = $1 and coalesce(repo, '') = ''")
            .bind(task)
            .bind(&full)
            .bind(git::FIRST_BRANCH)
            .execute(db)
            .await?;
        super::projects::moved_to_repo(db, task, &full).await?;
        crate::agent::publish::shipped(db, task, git::FIRST_BRANCH, &sha).await.map_err(|e| AppError::Internal(e.to_string()))?;
        Ok((full, info["private"] == true))
    }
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

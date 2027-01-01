//! Minimal GitHub REST client for the agent and the server.
//!
//! The agent's own GitHub tools read, and run GitHub Actions. Code is
//! written in two places: the server pushes a task's own branch
//! (`publish`), and opens a pull request only when the person presses the
//! button on the review page.

use anyhow::{Result, anyhow};
use reqwest::{Client, header};
use serde_json::{Value, json};

/// GitHub's API, written into addresses as `{API_BASE}`. A development build
/// can be sent to a stand-in with `LOVECODE_GITHUB_API`.
pub struct At(&'static str, &'static str);
pub const API_BASE: At = At("https://api.github.com", "");
/// Its website, for the sign-in's own requests.
pub const WEB_BASE: At = At("https://github.com", "/web");

impl std::fmt::Display for At {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        #[cfg(debug_assertions)]
        if let Ok(at) = std::env::var("LOVECODE_GITHUB_API") {
            return write!(f, "{at}{}", self.1);
        }
        f.write_str(self.0)
    }
}
const USER_AGENT: &str = "lovecode-agent";

fn auth_headers(token: &str) -> Result<header::HeaderMap> {
    let mut h = header::HeaderMap::new();
    h.insert(
        header::AUTHORIZATION,
        header::HeaderValue::from_str(&format!("Bearer {token}"))
            .map_err(|e| anyhow!("invalid github token: {e}"))?,
    );
    h.insert(
        header::ACCEPT,
        header::HeaderValue::from_static("application/vnd.github+json"),
    );
    h.insert(
        "X-GitHub-Api-Version",
        header::HeaderValue::from_static("2022-11-28"),
    );
    h.insert(
        header::USER_AGENT,
        header::HeaderValue::from_static(USER_AGENT),
    );
    Ok(h)
}

async fn get_json(client: &Client, token: &str, url: &str) -> Result<Value> {
    let resp = client
        .get(url)
        .headers(auth_headers(token)?)
        .send()
        .await
        .map_err(|e| anyhow!("github request failed: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(anyhow!("github error {status}: {body}"));
    }
    resp.json::<Value>()
        .await
        .map_err(|e| anyhow!("invalid github json: {e}"))
}

async fn send_json(
    client: &Client,
    token: &str,
    method: reqwest::Method,
    url: &str,
    body: &Value,
) -> Result<Value> {
    let resp = client
        .request(method, url)
        .headers(auth_headers(token)?)
        .json(body)
        .send()
        .await
        .map_err(|e| anyhow!("github request failed: {e}"))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(anyhow!("github error {status}: {text}"));
    }
    if text.trim().is_empty() {
        return Ok(json!({ "ok": true }));
    }
    serde_json::from_str(&text).map_err(|e| anyhow!("invalid github json: {e}"))
}

pub async fn create_repo(
    client: &Client,
    token: &str,
    name: &str,
    private: bool,
    description: Option<&str>,
    auto_init: bool,
    gitignore_template: Option<&str>,
    license_template: Option<&str>,
) -> Result<Value> {
    let mut body = json!({
        "name": name,
        "private": private,
        "auto_init": auto_init,
    });
    if let Some(d) = description { body["description"] = json!(d); }
    if let Some(g) = gitignore_template { body["gitignore_template"] = json!(g); }
    if let Some(l) = license_template { body["license_template"] = json!(l); }
    send_json(client, token, reqwest::Method::POST, &format!("{API_BASE}/user/repos"), &body).await
}

/// Makes an empty repository in an account. Through the GitHub App only an
/// organization takes one (`/orgs`); an older token makes its own.
pub async fn create_repo_in(client: &Client, token: &str, owner: &str, app: bool, name: &str, private: bool) -> Result<Value> {
    if !app {
        let me = get_status(client, Some(token)).await.ok().and_then(|v| v["login"].as_str().map(str::to_owned));
        if me.is_some_and(|m| m.eq_ignore_ascii_case(owner)) {
            return create_repo(client, token, name, private, None, false, None, None).await;
        }
    }
    let body = json!({ "name": name, "private": private, "auto_init": false });
    send_json(client, token, reqwest::Method::POST, &format!("{API_BASE}/orgs/{owner}/repos"), &body).await
}

pub async fn create_pull_request(
    client: &Client,
    token: &str,
    owner: &str,
    repo: &str,
    title: &str,
    head: &str,
    base: &str,
    body_md: Option<&str>,
    draft: bool,
) -> Result<Value> {
    let mut body = json!({ "title": title, "head": head, "base": base, "draft": draft });
    if let Some(b) = body_md { body["body"] = json!(b); }
    send_json(
        client,
        token,
        reqwest::Method::POST,
        &format!("{API_BASE}/repos/{owner}/{repo}/pulls"),
        &body,
    )
    .await
}

/// A branch name in an address: `#` would end it. Its slashes stay.
fn in_url(branch: &str) -> String {
    urlencoding::encode(branch).replace("%2F", "/")
}

/// The commit a branch points at on GitHub, or `None` when the branch
/// doesn't exist (GitHub answers 404 for a missing ref).
pub async fn branch_sha(client: &Client, token: &str, owner: &str, repo: &str, branch: &str) -> Result<Option<String>> {
    let url = format!("{API_BASE}/repos/{owner}/{repo}/git/ref/heads/{}", in_url(branch));
    let resp = client
        .get(&url)
        .headers(auth_headers(token)?)
        .send()
        .await
        .map_err(|e| anyhow!("github request failed: {e}"))?;
    let status = resp.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(anyhow!("github error {status}: {body}"));
    }
    let v: Value = resp.json().await.map_err(|e| anyhow!("invalid github json: {e}"))?;
    Ok(v.pointer("/object/sha").and_then(Value::as_str).map(str::to_owned))
}

/// Asks the given people to review a pull request.
pub async fn request_reviewers(
    client: &Client,
    token: &str,
    owner: &str,
    repo: &str,
    number: u64,
    reviewers: &[String],
) -> Result<Value> {
    send_json(
        client,
        token,
        reqwest::Method::POST,
        &format!("{API_BASE}/repos/{owner}/{repo}/pulls/{number}/requested_reviewers"),
        &json!({ "reviewers": reviewers }),
    )
    .await
}

/// Posts notes on lines of a pull request's diff as one review that only
/// comments (it neither approves nor asks for changes). Each comment is
/// `{path, line, side, body}`, `side` being LEFT for a removed line and
/// RIGHT otherwise.
pub async fn comment_review(
    client: &Client,
    token: &str,
    owner: &str,
    repo: &str,
    number: u64,
    body: &str,
    comments: &[Value],
) -> Result<Value> {
    send_json(
        client,
        token,
        reqwest::Method::POST,
        &format!("{API_BASE}/repos/{owner}/{repo}/pulls/{number}/reviews"),
        &json!({ "event": "COMMENT", "body": body, "comments": comments }),
    )
    .await
}

pub async fn get_status(client: &Client, token: Option<&str>) -> Result<Value> {
    let Some(token) = token else {
        return Ok(json!({ "connected": false }));
    };
    let user = get_json(client, token, &format!("{API_BASE}/user")).await?;
    Ok(json!({
        "connected": true,
        "login": user.get("login"),
        "name": user.get("name"),
        "avatar_url": user.get("avatar_url"),
        "html_url": user.get("html_url"),
    }))
}

pub async fn list_repos(
    client: &Client,
    token: &str,
    visibility: Option<&str>,
    per_page: u32,
) -> Result<Value> {
    let vis = visibility.unwrap_or("all");
    let url = format!(
        "{API_BASE}/user/repos?per_page={}&visibility={}&sort=updated",
        per_page.min(100).max(1),
        vis
    );
    let v = get_json(client, token, &url).await?;
    let arr = v.as_array().cloned().unwrap_or_default();
    let trimmed: Vec<Value> = arr
        .into_iter()
        .map(|r| {
            json!({
                "full_name": r.get("full_name"),
                "private": r.get("private"),
                "description": r.get("description"),
                "default_branch": r.get("default_branch"),
                "updated_at": r.get("updated_at"),
                "stargazers_count": r.get("stargazers_count"),
                "language": r.get("language"),
                "html_url": r.get("html_url"),
            })
        })
        .collect();
    Ok(json!({ "repos": trimmed }))
}

/// The repository's newest deployments (Vercel, Netlify, Cloudflare and
/// others report theirs to GitHub), and where one of them stands.
pub async fn deployments(client: &Client, token: &str, repo: &str) -> Result<Value> {
    get_json(client, token, &format!("{API_BASE}/repos/{repo}/deployments?per_page=30")).await
}

pub async fn deployment_status(client: &Client, token: &str, repo: &str, id: u64) -> Result<Value> {
    get_json(client, token, &format!("{API_BASE}/repos/{repo}/deployments/{id}/statuses?per_page=1")).await
}

/// The newest commits on the default branch.
pub async fn commits(client: &Client, token: &str, repo: &str) -> Result<Value> {
    get_json(client, token, &format!("{API_BASE}/repos/{repo}/commits?per_page=50")).await
}

/// A commit's checks (GitHub Actions and apps), and the older statuses.
pub async fn check_runs(client: &Client, token: &str, repo: &str, sha: &str) -> Result<Value> {
    get_json(client, token, &format!("{API_BASE}/repos/{repo}/commits/{sha}/check-runs?per_page=100")).await
}

pub async fn commit_status(client: &Client, token: &str, repo: &str, sha: &str) -> Result<Value> {
    get_json(client, token, &format!("{API_BASE}/repos/{repo}/commits/{sha}/status")).await
}

/// GitHub's words when the app wasn't given the Actions permission.
fn actions_error(e: anyhow::Error) -> anyhow::Error {
    if e.to_string().contains("not accessible by integration") {
        anyhow!("GitHub doesn't let the app do this in the repository. The person has to give it the Actions permission on GitHub (Settings > Applications > the app).")
    } else {
        e
    }
}

/// The newest GitHub Actions runs.
pub async fn workflow_runs(client: &Client, token: &str, owner: &str, repo: &str, branch: Option<&str>) -> Result<Value> {
    let branch = branch.map(|b| format!("&branch={}", urlencoding::encode(b))).unwrap_or_default();
    let v = get_json(client, token, &format!("{API_BASE}/repos/{owner}/{repo}/actions/runs?per_page=15&exclude_pull_requests=true{branch}")).await.map_err(actions_error)?;
    let runs: Vec<Value> = v["workflow_runs"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|r| {
            json!({
                "id": r["id"], "workflow": r["name"], "file": r["path"], "title": r["display_title"], "branch": r["head_branch"], "commit": r["head_sha"].as_str().map(|s| s.chars().take(7).collect::<String>()),
                "event": r["event"], "status": r["status"], "conclusion": r["conclusion"], "at": r["created_at"], "url": r["html_url"],
            })
        })
        .collect();
    Ok(json!({ "runs": runs }))
}

/// The machines of the person's own that run this repository's jobs. GitHub
/// shows them to the repository's admins only.
pub async fn runners(client: &Client, token: &str, owner: &str, repo: &str) -> Result<Value> {
    let v = get_json(client, token, &format!("{API_BASE}/repos/{owner}/{repo}/actions/runners?per_page=50")).await.map_err(|e| {
        let t = e.to_string();
        if t.contains("not accessible by integration") || t.contains("403") || t.contains("404") {
            anyhow!("GitHub shows a repository's own runners only to its admins, and the app needs the Administration permission (read) there.")
        } else {
            e
        }
    })?;
    let list: Vec<Value> = v["runners"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|r| {
            let labels: Vec<&Value> = r["labels"].as_array().into_iter().flatten().map(|l| &l["name"]).collect();
            json!({ "name": r["name"], "os": r["os"], "online": r["status"] == "online", "busy": r["busy"], "labels": labels })
        })
        .collect();
    Ok(json!({ "runners": list }))
}

/// A run's jobs, and the end of the log of those that failed.
pub async fn workflow_failures(client: &Client, token: &str, owner: &str, repo: &str, run: u64) -> Result<Value> {
    let at = format!("{API_BASE}/repos/{owner}/{repo}/actions");
    let v = get_json(client, token, &format!("{at}/runs/{run}/jobs?per_page=100")).await.map_err(actions_error)?;
    let mut out = Vec::new();
    let mut logs = 0;
    for j in v["jobs"].as_array().into_iter().flatten() {
        let failed = matches!(j["conclusion"].as_str(), Some("failure" | "timed_out" | "startup_failure"));
        let steps: Vec<&Value> = j["steps"].as_array().into_iter().flatten().filter(|s| s["conclusion"] == "failure").map(|s| &s["name"]).collect();
        let mut job = json!({ "name": j["name"], "status": j["status"], "conclusion": j["conclusion"], "failed_steps": steps });
        if failed && logs < 3 {
            logs += 1;
            job["log"] = json!(job_log(client, token, &at, j["id"].as_u64().unwrap_or(0)).await.unwrap_or_else(|e| format!("The log couldn't be read: {e}")));
        }
        out.push(job);
    }
    Ok(json!({ "jobs": out }))
}

/// GitHub sends the log from another address; the last part of it is kept.
async fn job_log(client: &Client, token: &str, at: &str, job: u64) -> Result<String> {
    const KEEP: usize = 512 * 1024;
    let mut r = client.get(format!("{at}/jobs/{job}/logs")).headers(auth_headers(token)?).send().await?;
    if !r.status().is_success() {
        return Err(anyhow!("GitHub answered {}", r.status()));
    }
    let mut buf: Vec<u8> = Vec::new();
    while let Some(c) = r.chunk().await? {
        buf.extend_from_slice(&c);
        if buf.len() > 2 * KEEP {
            buf.drain(..buf.len() - KEEP);
        }
    }
    Ok(around_the_error(&String::from_utf8_lossy(&buf)))
}

/// The lines up to the last error, without the time each starts with; what
/// follows is only the cleaning up.
fn around_the_error(log: &str) -> String {
    let lines: Vec<&str> = log.lines().map(|l| l.split_once("Z ").filter(|(t, _)| t.len() > 18 && t.starts_with("20")).map_or(l, |(_, rest)| rest)).collect();
    let end = lines.iter().rposition(|l| l.starts_with("##[error]")).map_or(lines.len(), |i| i + 1);
    lines[end.saturating_sub(150)..end].iter().map(|l| l.chars().take(500).collect::<String>()).collect::<Vec<_>>().join("\n")
}

/// Runs a run's failed jobs again, or all of them.
pub async fn rerun_workflow(client: &Client, token: &str, owner: &str, repo: &str, run: u64, all: bool) -> Result<Value> {
    let what = if all { "rerun" } else { "rerun-failed-jobs" };
    send_json(client, token, reqwest::Method::POST, &format!("{API_BASE}/repos/{owner}/{repo}/actions/runs/{run}/{what}"), &json!({})).await.map_err(actions_error)?;
    Ok(json!({ "started": true, "run_id": run }))
}

/// Starts a workflow that can be started by hand (`workflow_dispatch`).
pub async fn run_workflow(client: &Client, token: &str, owner: &str, repo: &str, workflow: &str, git_ref: &str, inputs: &Value) -> Result<Value> {
    let file = workflow.rsplit('/').next().unwrap_or(workflow);
    let mut body = json!({ "ref": git_ref });
    if inputs.as_object().is_some_and(|o| !o.is_empty()) {
        body["inputs"] = inputs.clone();
    }
    send_json(client, token, reqwest::Method::POST, &format!("{API_BASE}/repos/{owner}/{repo}/actions/workflows/{}/dispatches", urlencoding::encode(file)), &body).await.map_err(actions_error)?;
    Ok(json!({ "started": true, "workflow": file, "ref": git_ref, "note": "It shows in github_list_workflow_runs in a few seconds." }))
}

pub async fn get_repo(client: &Client, token: &str, owner: &str, repo: &str) -> Result<Value> {
    get_json(client, token, &format!("{API_BASE}/repos/{owner}/{repo}")).await
}

pub async fn list_contents(
    client: &Client,
    token: &str,
    owner: &str,
    repo: &str,
    path: &str,
    git_ref: Option<&str>,
) -> Result<Value> {
    let p = path.trim_start_matches('/');
    let mut url = format!("{API_BASE}/repos/{owner}/{repo}/contents/{p}");
    if let Some(r) = git_ref {
        url.push_str(&format!("?ref={r}"));
    }
    get_json(client, token, &url).await
}

pub async fn read_file(
    client: &Client,
    token: &str,
    owner: &str,
    repo: &str,
    path: &str,
    git_ref: Option<&str>,
) -> Result<Value> {
    let v = list_contents(client, token, owner, repo, path, git_ref).await?;
    // Single file → object with `content` (base64). Directory → array.
    if v.is_array() {
        return Err(anyhow!("path is a directory; use github_list_contents"));
    }
    let encoding = v.get("encoding").and_then(|x| x.as_str()).unwrap_or("");
    let content_b64 = v.get("content").and_then(|x| x.as_str()).unwrap_or("");
    let decoded = if encoding == "base64" {
        let cleaned: String = content_b64.chars().filter(|c| !c.is_whitespace()).collect();
        use base64ct::{Base64, Encoding};
        let bytes = Base64::decode_vec(&cleaned)
            .map_err(|e| anyhow!("base64 decode failed: {e}"))?;
        String::from_utf8_lossy(&bytes).into_owned()
    } else {
        content_b64.to_owned()
    };
    Ok(json!({
        "path": v.get("path"),
        "size": v.get("size"),
        "sha": v.get("sha"),
        "html_url": v.get("html_url"),
        "contents": decoded,
    }))
}

pub async fn search_code(
    client: &Client,
    token: &str,
    query: &str,
    repo: Option<&str>,
    per_page: u32,
) -> Result<Value> {
    let q = if let Some(r) = repo {
        format!("{query}+repo:{r}")
    } else {
        query.to_owned()
    };
    let encoded: String = url::form_urlencoded::byte_serialize(q.as_bytes()).collect();
    let url = format!(
        "{API_BASE}/search/code?q={}&per_page={}",
        encoded,
        per_page.min(50).max(1)
    );
    get_json(client, token, &url).await
}

pub async fn list_branches(
    client: &Client,
    token: &str,
    owner: &str,
    repo: &str,
) -> Result<Value> {
    get_json(
        client,
        token,
        &format!("{API_BASE}/repos/{owner}/{repo}/branches?per_page=100"),
    )
    .await
}

pub async fn list_issues(
    client: &Client,
    token: &str,
    owner: &str,
    repo: &str,
    state: Option<&str>,
) -> Result<Value> {
    let s = state.unwrap_or("open");
    get_json(
        client,
        token,
        &format!("{API_BASE}/repos/{owner}/{repo}/issues?state={s}&per_page=50"),
    )
    .await
}

/// The open pull request whose head is `owner:branch`, if any.
pub async fn list_pull_requests_for_head(
    client: &Client,
    token: &str,
    owner: &str,
    repo: &str,
    branch: &str,
) -> Result<Value> {
    let url = format!(
        "{API_BASE}/repos/{owner}/{repo}/pulls?state=open&head={}",
        urlencoding::encode(&format!("{owner}:{branch}"))
    );
    let list = get_json(client, token, &url).await?;
    list.as_array()
        .and_then(|a| a.first().cloned())
        .ok_or_else(|| anyhow!("no open pull request found for {branch}"))
}

pub async fn list_pull_requests(
    client: &Client,
    token: &str,
    owner: &str,
    repo: &str,
    state: Option<&str>,
) -> Result<Value> {
    let s = state.unwrap_or("open");
    get_json(
        client,
        token,
        &format!("{API_BASE}/repos/{owner}/{repo}/pulls?state={s}&per_page=50"),
    )
    .await
}

/// Makes a branch at a commit (POST /repos/{owner}/{repo}/git/refs).
/// Deletes a branch (DELETE …/git/refs/heads/{branch}); 204 on success.
pub async fn delete_branch(client: &Client, token: &str, owner: &str, repo: &str, branch: &str) -> Result<()> {
    let resp = client
        .delete(format!("{API_BASE}/repos/{owner}/{repo}/git/refs/heads/{}", in_url(branch)))
        .headers(auth_headers(token)?)
        .send()
        .await
        .map_err(|e| anyhow!("github request failed: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(anyhow!("github error {status}: {body}"));
    }
    Ok(())
}

pub async fn create_branch(client: &Client, token: &str, owner: &str, repo: &str, branch: &str, sha: &str) -> Result<Value> {
    let body = json!({ "ref": format!("refs/heads/{branch}"), "sha": sha });
    send_json(client, token, reqwest::Method::POST, &format!("{API_BASE}/repos/{owner}/{repo}/git/refs"), &body).await
}

/// Writes one file on a branch as one commit (PUT …/contents/{path}).
/// `sha` is the blob being replaced; None makes a new file.
#[allow(clippy::too_many_arguments)]
pub async fn put_file(client: &Client, token: &str, owner: &str, repo: &str, path: &str, branch: &str, message: &str, contents: &str, sha: Option<&str>) -> Result<Value> {
    use base64ct::{Base64, Encoding};
    let mut body = json!({ "message": message, "content": Base64::encode_string(contents.as_bytes()), "branch": branch });
    if let Some(s) = sha {
        body["sha"] = json!(s);
    }
    send_json(client, token, reqwest::Method::PUT, &format!("{API_BASE}/repos/{owner}/{repo}/contents/{path}"), &body).await
}

/// `GET /repos/{owner}/{repo}/compare/{base}...{head}`: the commits and
/// files between two commits.
pub async fn compare(client: &Client, token: &str, owner: &str, repo: &str, base: &str, head: &str) -> Result<Value> {
    get_json(client, token, &format!("{API_BASE}/repos/{owner}/{repo}/compare/{base}...{head}")).await
}

/// `GET /repos/{owner}/{repo}/commits/{sha}/pulls`: the merged pull request
/// that brought the commit in.
pub async fn commit_pulls(client: &Client, token: &str, owner: &str, repo: &str, sha: &str) -> Result<Value> {
    get_json(client, token, &format!("{API_BASE}/repos/{owner}/{repo}/commits/{sha}/pulls")).await
}

/// `GET /repos/{owner}/{repo}/pulls/{number}`.
pub async fn get_pull(client: &Client, token: &str, owner: &str, repo: &str, number: i64) -> Result<Value> {
    get_json(client, token, &format!("{API_BASE}/repos/{owner}/{repo}/pulls/{number}")).await
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_log_ends_at_its_error() {
        let log = "2026-12-28T10:00:00.1234567Z npm test\n2026-12-28T10:00:01.1234567Z 1 failed\n2026-12-28T10:00:02.1234567Z ##[error]Process completed with exit code 1.\n2026-12-28T10:00:03.1234567Z Post job cleanup.";
        assert_eq!(super::around_the_error(log), "npm test\n1 failed\n##[error]Process completed with exit code 1.");
        assert_eq!(super::around_the_error("Zoo Z a"), "Zoo Z a");
    }
}

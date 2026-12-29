//! Sending work up: the folder's changes go to a branch of their own on
//! GitHub, and a lovecode task starts from it. The person's own branch, index
//! and files stay exactly as they are.

use std::path::Path;
use std::time::Duration;

use anyhow::{Context, Result, bail};
use regex::Regex;
use serde_json::{Value, json};

use crate::agent::snapshot::{said, theirs};
use crate::config::Config;
use crate::told::Told;

/// `owner/name` of a GitHub remote.
fn repo_of(url: &str) -> Option<String> {
    static RE: std::sync::LazyLock<Regex> = std::sync::LazyLock::new(|| Regex::new(r"^(?:https://(?:[^@/]+@)?github\.com/|(?:ssh://)?git@github\.com[:/])([A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+?)(?:\.git)?/?$").expect("repo regex"));
    RE.captures(url.trim()).map(|c| c[1].to_owned())
}

fn client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder().timeout(Duration::from_secs(60)).redirect(reqwest::redirect::Policy::none()).build()?)
}

async fn answer(r: reqwest::Response) -> Result<Value> {
    let status = r.status();
    let v: Value = r.json().await.unwrap_or_default();
    if status.is_success() {
        return Ok(v);
    }
    let why = ["/message", "/error/message", "/error"].iter().find_map(|p| v.pointer(p).and_then(Value::as_str)).unwrap_or("");
    match status.as_u16() {
        401 => bail!("The cloud didn't take the key. Run love cloud to set it again."),
        _ if why.is_empty() => bail!("The cloud answered {status}."),
        _ => bail!("{}", why.lines().next().unwrap_or(why)),
    }
}

/// Puts the work on a branch and starts the task there.
pub async fn up(root: &Path, config: &Config, files: &[String], brief: &str) -> Result<String> {
    if config.cloud_key.is_empty() {
        bail!("Leave with ctrl+c and run love cloud once, to connect it.");
    }
    let git = |args: &[&str]| theirs(root, args);
    let url = said(git(&["remote", "get-url", "--push", "origin"])).await.map_err(|_| anyhow::anyhow!("The cloud works from GitHub, and this folder has no GitHub repository."))?;
    let repo = repo_of(&url).context("The cloud works from GitHub, and this repository lives elsewhere.")?;
    let head = said(git(&["rev-parse", "--verify", "HEAD"])).await.map_err(|_| anyhow::anyhow!("This repository has no commit yet."))?;

    // A tree of the work, made in an index of its own.
    let dir = said(git(&["rev-parse", "--absolute-git-dir"])).await?;
    let index = Path::new(&dir).join(format!("love-{}.index", std::process::id()));
    let made = async {
        let own = |args: &[&str]| {
            let mut c = theirs(root, args);
            c.env("GIT_INDEX_FILE", &index);
            c
        };
        said(own(&["read-tree", &head])).await?;
        said(own(&["add", "--update", "--", ":/"])).await?;
        // New files: only the agent's own, never what else lies around.
        if !files.is_empty() {
            let mut c = own(&["--literal-pathspecs", "ls-files", "-z", "--others", "--exclude-standard", "--"]);
            c.args(files);
            let new = said(c).await?;
            let new: Vec<&str> = new.split('\0').filter(|p| !p.is_empty()).collect();
            if !new.is_empty() {
                let mut c = own(&["--literal-pathspecs", "add", "--"]);
                c.args(&new);
                said(c).await?;
            }
        }
        let tree = said(own(&["write-tree"])).await?;
        said(git(&["commit-tree", &tree, "-p", &head, "-m", "Work in progress, sent from love"])).await
    }
    .await;
    let _ = std::fs::remove_file(&index);
    let commit = made?;

    let branch = format!("love/{}", &uuid::Uuid::now_v7().simple().to_string()[20..]);
    said(git(&["push", "--quiet", "origin", &format!("{commit}:refs/heads/{branch}")])).await.context("GitHub didn't take the branch")?;

    let r = client()?
        .post(format!("{}/v1/tasks", config.cloud()))
        .bearer_auth(&config.cloud_key)
        .json(&json!({ "repo": repo, "branch": branch, "prompt": brief }))
        .send()
        .await
        .map_err(|_| anyhow::anyhow!("The cloud can't be reached right now."))?;
    let task = answer(r).await?;
    task["id"].as_str().map(str::to_owned).context("The cloud gave no task back.")
}

/// How the work in the cloud stands, in the window's words.
pub async fn look(config: &Config, id: &str) -> Result<Told> {
    if config.cloud_key.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        bail!("not connected");
    }
    let r = client()?.get(format!("{}/v1/tasks/{id}", config.cloud())).bearer_auth(&config.cloud_key).send().await?;
    let t = answer(r).await?;
    let text = |p: &str| t.pointer(p).and_then(Value::as_str).unwrap_or("").to_owned();
    let url = text("/url");
    let done = !matches!(text("/run/status").as_str(), "queued" | "running" | "paused");
    let files = t.pointer("/changes/files").and_then(Value::as_i64).unwrap_or(0);
    Ok(if !done {
        let step = text("/step");
        Told::Cloud { headline: "Still *on it.*".into(), sub: format!("{}{url}", if step.is_empty() { String::new() } else { format!("{}. ", step.trim_end_matches('.')) }), done }
    } else if matches!(text("/run/status").as_str(), "failed" | "cancelled") {
        Told::Cloud { headline: "It *stopped* up there.".into(), sub: format!("See why: {url}"), done }
    } else {
        Told::Cloud { headline: "It is *ready.*".into(), sub: format!("{files} file{} changed. Look it over: {url}", if files == 1 { "" } else { "s" }), done }
    })
}

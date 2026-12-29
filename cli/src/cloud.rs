//! Sending work up: the folder's changes go to a branch of their own on
//! GitHub, and a lovecode task starts from it. The person's own branch, index
//! and files stay exactly as they are.

use std::path::Path;
use std::time::{Duration, SystemTime};

use anyhow::{Context, Result, bail};
use regex::Regex;
use serde_json::{Value, json};

use crate::agent::snapshot::{said, theirs};
use crate::config::Config;
use crate::providers::Pass;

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
        401 => bail!("The cloud didn't take the key. Sign in again with /login."),
        _ if why.is_empty() => bail!("The cloud answered {status}."),
        _ => bail!("{}", why.lines().next().unwrap_or(why)),
    }
}

/// Puts the work on a branch and starts the task there. Gives its page.
pub async fn up(root: &Path, config: &Config, files: &[String], brief: &str) -> Result<String> {
    let key = config.cloud_token().context("Sign in to lovecode first, with /login.")?;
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
        .bearer_auth(&key)
        .json(&json!({ "repo": repo, "branch": branch, "prompt": brief }))
        .send()
        .await
        .map_err(|_| anyhow::anyhow!("The cloud can't be reached right now."))?;
    let task = answer(r).await?;
    task["url"].as_str().map(str::to_owned).context("The cloud gave no task back.")
}

/// A task in the cloud, for the list.
#[derive(Debug, Clone)]
pub struct Task {
    pub title: String,
    pub repo: String,
    /// How it stands, in a word or two.
    pub state: String,
    pub at: SystemTime,
    pub url: String,
}

/// `2026-12-29T14:16:02.5Z` as a moment; the server's times are all UTC.
fn moment(s: &str) -> Option<SystemTime> {
    let n = |r: std::ops::Range<usize>| s.get(r)?.parse::<i32>().ok();
    // SAFETY: timegm only reads and tidies the value it is handed.
    let secs = unsafe {
        let mut t: libc::tm = std::mem::zeroed();
        (t.tm_year, t.tm_mon, t.tm_mday) = (n(0..4)? - 1900, n(5..7)? - 1, n(8..10)?);
        (t.tm_hour, t.tm_min, t.tm_sec) = (n(11..13)?, n(14..16)?, n(17..19)?);
        libc::timegm(&mut t)
    };
    Some(SystemTime::UNIX_EPOCH + Duration::from_secs(secs.try_into().ok()?))
}

/// The person's tasks in the cloud, the last one first.
pub async fn tasks(config: &Config, key: &str) -> Result<Vec<Task>> {
    let r = client()?.get(format!("{}/agent/conversations?channel=coding", config.cloud())).bearer_auth(key).send().await.map_err(|_| anyhow::anyhow!("The cloud can't be reached right now."))?;
    let all = answer(r).await?;
    Ok(all
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| {
            let text = |k: &str| t[k].as_str().unwrap_or("").to_owned();
            let id = uuid::Uuid::parse_str(t["_id"].as_str()?).ok()?;
            let state = match t["taskState"].as_str().unwrap_or("") {
                "running" => "working",
                "needs_you" => "needs you",
                "ready_for_review" => "ready to look over",
                "pr_open" => "pull request open",
                "merged" => "merged",
                "closed" => "closed",
                _ => "quiet",
            };
            Some(Task { title: text("title"), repo: text("repo"), state: state.into(), at: moment(t["updatedAt"].as_str()?)?, url: format!("{}/chat/{id}", config.cloud()) })
        })
        .collect())
}

/* ---------- signing in ---------- */

/// The page where the person says yes.
pub fn page(config: &Config, pass: &Pass, port: Option<u16>) -> String {
    let mut u = url::Url::parse(config.cloud()).unwrap_or_else(|_| url::Url::parse(crate::config::CLOUD).expect("a fixed address"));
    u.set_path("/cli");
    let mut q = u.query_pairs_mut();
    q.append_pair("challenge", &pass.challenge()).append_pair("name", &crate::config::computer());
    if let Some(p) = port {
        q.append_pair("port", &p.to_string()).append_pair("state", pass.state());
    }
    drop(q);
    u.into()
}

/// Changes what came back for a key of this computer's own: a code from the
/// page, or an API key that was pasted. Gives the key and whose it is.
pub async fn sign_in(config: &Config, pass: &Pass, code: &str) -> Result<(String, String)> {
    let code = code.trim();
    let key = if code.starts_with("lcp_") || code.starts_with("lcsa_") {
        code.to_owned()
    } else {
        let r = client()?
            .post(format!("{}/cli/token", config.cloud()))
            .json(&json!({ "code": code, "verifier": pass.verifier() }))
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("lovecode can't be reached right now."))?;
        if matches!(r.status().as_u16(), 400 | 404 | 422) {
            bail!("That code didn't work. It holds for ten minutes, once.");
        }
        answer(r).await?["token"].as_str().map(str::to_owned).context("lovecode gave no key back.")?
    };
    let r = client()?.get(format!("{}/auth/me", config.cloud())).bearer_auth(&key).send().await.map_err(|_| anyhow::anyhow!("lovecode can't be reached right now."))?;
    if r.status().as_u16() == 401 {
        bail!("lovecode didn't take that key.");
    }
    let me = answer(r).await?;
    let who = ["/email", "/user/email", "/displayName", "/user/displayName"].iter().find_map(|p| me.pointer(p).and_then(Value::as_str)).unwrap_or("you").to_owned();
    Ok((key, who))
}

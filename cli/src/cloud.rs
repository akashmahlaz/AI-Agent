//! Sending work up: the folder's changes go to a branch of their own on
//! GitHub, and a lovecode task goes on from it with the whole chat. The
//! person's own branch, index and files stay exactly as they are. And bringing
//! it back: what the task changed comes as a commit nobody sees, and from
//! there into the folder.

use std::path::Path;
use std::time::{Duration, SystemTime};

use anyhow::{Context, Result, bail};
use regex::Regex;
use serde_json::{Value, json};

use crate::agent::snapshot::{output, said, theirs};
use crate::config::Config;
use crate::providers::Pass;
use crate::session::Away;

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

/// The repository on GitHub this folder belongs to.
async fn origin(root: &Path) -> Result<String> {
    let url = said(theirs(root, &["remote", "get-url", "--push", "origin"])).await.map_err(|_| anyhow::anyhow!("The cloud works from GitHub, and this folder has no GitHub repository."))?;
    repo_of(&url).context("The cloud works from GitHub, and this repository lives elsewhere.")
}

/// An index of its own, gone when it is dropped: the person's stays as it is.
struct Index(std::path::PathBuf);

impl Index {
    async fn new(root: &Path) -> Result<Self> {
        let dir = said(theirs(root, &["rev-parse", "--absolute-git-dir"])).await?;
        Ok(Index(Path::new(&dir).join(format!("love-{}.index", std::process::id()))))
    }

    fn git(&self, root: &Path, args: &[&str]) -> tokio::process::Command {
        let mut c = theirs(root, args);
        c.env("GIT_INDEX_FILE", &self.0);
        c
    }
}

impl Drop for Index {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Keeps a commit no branch holds, so git never throws it away.
async fn keep(root: &Path, task: uuid::Uuid, commit: &str) {
    if let Err(e) = said(theirs(root, &["update-ref", &format!("refs/love/{task}"), commit])).await {
        tracing::warn!(error = %e, "the commit isn't kept");
    }
}

/// What goes along: what was said, and what to do now.
pub struct Load {
    pub history: Vec<Value>,
    pub prompt: String,
    /// The new files that belong to the work.
    pub files: Vec<String>,
}

/// Puts the work on a branch and starts the task there. Gives its page.
pub async fn up(root: &Path, config: &Config, load: &Load) -> Result<(String, Away)> {
    let key = config.cloud_token().context("Sign in to lovecode first, with /login.")?;
    let git = |args: &[&str]| theirs(root, args);
    let repo = origin(root).await?;
    let head = said(git(&["rev-parse", "--verify", "HEAD"])).await.map_err(|_| anyhow::anyhow!("This repository has no commit yet."))?;

    // A tree of the work.
    let index = Index::new(root).await?;
    said(index.git(root, &["read-tree", &head])).await?;
    said(index.git(root, &["add", "--update", "--", ":/"])).await?;
    // New files: only the agent's own, never what else lies around.
    if !load.files.is_empty() {
        let mut c = index.git(root, &["--literal-pathspecs", "ls-files", "-z", "--others", "--exclude-standard", "--"]);
        c.args(&load.files);
        let new = said(c).await?;
        let new: Vec<&str> = new.split('\0').filter(|p| !p.is_empty()).collect();
        if !new.is_empty() {
            let mut c = index.git(root, &["--literal-pathspecs", "add", "--"]);
            c.args(&new);
            said(c).await?;
        }
    }
    let tree = said(index.git(root, &["write-tree"])).await?;
    let commit = said(git(&["commit-tree", &tree, "-p", &head, "-m", "Work in progress, sent from love"])).await?;

    let branch = format!("love/{}", &uuid::Uuid::now_v7().simple().to_string()[20..]);
    said(git(&["push", "--quiet", "origin", &format!("{commit}:refs/heads/{branch}")])).await.context("GitHub didn't take the branch")?;

    let r = client()?
        .post(format!("{}/v1/tasks", config.cloud()))
        .bearer_auth(&key)
        .json(&json!({ "repo": repo, "branch": branch, "prompt": load.prompt, "history": load.history }))
        .send()
        .await
        .map_err(|_| anyhow::anyhow!("The cloud can't be reached right now."))?;
    let task = answer(r).await?;
    let id = task["taskId"].as_str().and_then(|i| uuid::Uuid::parse_str(i).ok()).context("The cloud gave no task back.")?;
    keep(root, id, &commit).await;
    // The first thing said there is what was just sent.
    Ok((task["url"].as_str().map_or_else(|| format!("{}/chat/{id}", config.cloud()), str::to_owned), Away { task: id, at: commit, heard: 1 }))
}

/// A task's id, from its link or as it is.
pub fn task_of(s: &str) -> Option<uuid::Uuid> {
    let last = s.trim().split(['?', '#']).next()?.trim_end_matches('/').rsplit('/').next()?;
    uuid::Uuid::parse_str(last.strip_prefix("task_").unwrap_or(last)).ok()
}

/// What comes back.
pub struct Back {
    pub title: String,
    /// What was said there since, as (role, text).
    pub said: Vec<(String, String)>,
    /// What changed there since, for `git apply`.
    pub diff: Vec<u8>,
    pub files: Vec<String>,
    pub away: Away,
}

/// Fetches what a task did. `stop`: ends it first when it still works.
/// Nothing in the folder changes yet.
pub async fn back(root: &Path, config: &Config, task: uuid::Uuid, had: Option<&Away>, stop: bool) -> Result<Back> {
    let key = config.cloud_token().context("Sign in to lovecode first, with /login.")?;
    let http = client()?;
    let base = config.cloud();
    let away = || anyhow::anyhow!("The cloud can't be reached right now.");
    let ask = async |path: &str| -> Result<reqwest::Response> { http.get(format!("{base}{path}")).bearer_auth(&key).send().await.map_err(|_| away()) };
    let work = format!("/v1/tasks/{task}/work");
    let mut r = ask(&work).await?;
    if r.status().as_u16() == 409 {
        let t = answer(ask(&format!("/v1/tasks/{task}")).await?).await?;
        if !stop {
            let step = t["step"].as_str().filter(|s| !s.is_empty()).map(|s| format!(" ({})", crate::text::plain(s))).unwrap_or_default();
            bail!("It is still working there{step}: {base}/chat/{task}\n/back now stops it and brings what is done.");
        }
        let run = t["run"]["id"].as_str().and_then(|r| uuid::Uuid::parse_str(r).ok()).context("The cloud didn't say what is running.")?;
        answer(http.post(format!("{base}/agent/runs/{run}/cancel")).bearer_auth(&key).send().await.map_err(|_| away())?).await?;
        // It puts its things down first.
        tokio::time::sleep(Duration::from_secs(2)).await;
        r = ask(&work).await?;
    }
    let v = answer(r).await?;

    let repo = v["task"]["repo"].as_str().unwrap_or("");
    if !origin(root).await?.eq_ignore_ascii_case(repo) {
        bail!("That task works on {}, and this folder is another project.", if repo.is_empty() { "no repository" } else { repo });
    }
    let (Some(from), Some(patch)) = (v["base"].as_str(), v["patch"].as_str()) else {
        bail!("The cloud has put this task's files away. What it pushed is on the branch {}.", v["task"]["workBranch"].as_str().or(v["task"]["branch"].as_str()).unwrap_or("of the task"));
    };
    if !matches!(from.len(), 40 | 64) || !from.bytes().all(|b| b.is_ascii_hexdigit()) {
        bail!("The cloud didn't say where the work began.");
    }
    let git = |args: &[&str]| theirs(root, args);
    let here = async |c: &str| said(git(&["cat-file", "-e", &format!("{c}^{{commit}}")])).await.is_ok();
    if !here(from).await {
        said(git(&["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "origin", from])).await.context("The commit it began from isn't here, and GitHub didn't give it")?;
    }

    // The work as a commit, made without touching a file here.
    let index = Index::new(root).await?;
    said(index.git(root, &["read-tree", from])).await?;
    if !patch.is_empty() {
        output(index.git(root, &["apply", "--cached", "--whitespace=nowarn", "-"]), Some(patch.as_bytes().to_vec())).await.context("The cloud's change doesn't fit the commit it began from")?;
    }
    let tree = said(index.git(root, &["write-tree"])).await?;
    let title = v["task"]["title"].as_str().unwrap_or("a task").to_owned();
    let commit = said(git(&["commit-tree", &tree, "-p", from, "-m", &format!("From the cloud: {title}")])).await?;
    keep(root, task, &commit).await;

    // Only what is new since the last time.
    let had = had.filter(|h| h.task == task);
    let last = match had {
        Some(h) if here(&h.at).await => h.at.as_str(),
        _ => from,
    };
    let plain = ["--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/"];
    let diff = async |how: &[&str]| {
        let mut c = git(&["diff"]);
        c.args(plain).args(how).args([last, &commit, "--"]);
        output(c, None).await
    };
    let names = diff(&["--name-only", "-z"]).await?;
    let all: Vec<(String, String)> = v["messages"].as_array().into_iter().flatten().filter_map(|m| Some((m["role"].as_str()?.to_owned(), m["text"].as_str()?.to_owned()))).collect();
    let heard = had.map_or(0, |h| h.heard);
    Ok(Back {
        title,
        diff: diff(&["--binary", "--full-index"]).await?,
        files: names.split(|b| *b == 0).filter(|n| !n.is_empty()).map(|n| String::from_utf8_lossy(n).into_owned()).collect(),
        away: Away { task, at: commit, heard: all.len() },
        said: all.into_iter().skip(heard).collect(),
    })
}

/// Puts what came back on a branch of its own, for who has changed the same
/// lines here meanwhile.
pub async fn aside(root: &Path, away: &Away) -> Result<String> {
    let name = format!("love/back-{}", &away.at[..8]);
    said(theirs(root, &["update-ref", &format!("refs/heads/{name}"), &away.at])).await?;
    Ok(name)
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

/// An API key from lovecode's settings, by how it begins.
pub fn is_key(t: &str) -> bool {
    t.starts_with("lcp_") || t.starts_with("lcsa_")
}

/// Changes what came back for a key of this computer's own: a code from the
/// page, or an API key that was pasted. Gives the key and whose it is.
pub async fn sign_in(config: &Config, pass: &Pass, code: &str) -> Result<(String, String)> {
    let code = code.trim();
    let key = if is_key(code) {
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

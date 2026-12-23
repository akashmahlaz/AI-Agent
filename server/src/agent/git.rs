//! Repository checkout and publishing for coding conversations.
//!
//! The server talks to GitHub; the agent never does. A conversation's repo
//! is cloned into its workspace before the agent starts, the agent edits
//! and tests it inside the sandbox with no network, and `publish` turns its
//! work into a branch and a pull request.
//!
//! The workspace is under the agent's control, so the server never runs git
//! inside it: a planted hook or config entry there would run on the host.
//! Instead, the commit is made inside the sandbox, which also packs the new
//! commits into a bundle (a plain data file). The server checks the bundle
//! into a fresh, server-owned bare repository and pushes from there, with
//! the token passed in the environment so it is never written to disk.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use anyhow::{Context, Result, anyhow, bail};
use base64ct::{Base64, Encoding};
use reqwest::Client;
use serde_json::{Value, json};
use tokio::process::Command;
use tokio::time::timeout;

use super::github;
use super::sandbox;

const GIT: &str = "/usr/bin/git";
const BUNDLE: &str = ".git/operon.bundle";
const MAX_BUNDLE_BYTES: u64 = 200 * 1024 * 1024;

/// `git` on the host with no user or system config, no prompts, and the
/// GitHub token as an HTTP header held only in this process's environment.
fn host_git(home: &Path, token: Option<&str>) -> Command {
    let mut cmd = Command::new(GIT);
    cmd.env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("HOME", home)
        .env("LANG", "C.UTF-8")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    if let Some(token) = token {
        let basic = Base64::encode_string(format!("x-access-token:{token}").as_bytes());
        cmd.env("GIT_CONFIG_COUNT", "1")
            .env("GIT_CONFIG_KEY_0", "http.https://github.com/.extraheader")
            .env("GIT_CONFIG_VALUE_0", format!("AUTHORIZATION: basic {basic}"));
    }
    cmd
}

async fn run(mut cmd: Command, what: &str, secs: u64) -> Result<String> {
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let out = timeout(Duration::from_secs(secs), cmd.output())
        .await
        .map_err(|_| anyhow!("{what} timed out after {secs}s"))?
        .with_context(|| format!("starting {what}"))?;
    if !out.status.success() {
        bail!("{what} failed: {}", String::from_utf8_lossy(&out.stderr).trim());
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Where repos are cloned from and pushed to. `OPERON_GIT_REMOTE_BASE`
/// overrides it, for a local remote in tests.
fn remote_url(repo: &str) -> String {
    static BASE: std::sync::LazyLock<String> = std::sync::LazyLock::new(|| {
        std::env::var("OPERON_GIT_REMOTE_BASE")
            .ok()
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "https://github.com".into())
    });
    format!("{}/{repo}.git", BASE.trim_end_matches('/'))
}

/// Clone `repo` into the empty workspace `root` the first time a
/// conversation runs. Returns the branch that was checked out.
pub async fn ensure_checkout(root: &Path, repo: &str, branch: Option<&str>, token: &str) -> Result<Option<String>> {
    if root.join(".git").exists() {
        return Ok(None);
    }
    let home = scratch_dir("clone")?;
    let mut clone = host_git(&home, Some(token));
    clone.args(["clone", "--quiet", "--depth", "50", "--no-tags"]);
    if let Some(b) = branch {
        clone.args(["--branch", b, "--single-branch"]);
    }
    clone.arg("--").arg(remote_url(repo)).arg(root);
    let result = run(clone, "git clone", 300).await;
    std::fs::remove_dir_all(&home).ok();
    result?;

    // Nothing in the fresh clone is the agent's yet, so reading and
    // configuring it here is safe. The base branch is remembered for the
    // pull request, and commits get a recognisable author.
    let mut head = host_git(root, None);
    head.current_dir(root).args(["rev-parse", "--abbrev-ref", "HEAD"]);
    let base = run(head, "git rev-parse", 30).await?.trim().to_owned();
    for (key, value) in [
        ("operon.base", base.as_str()),
        ("user.name", "Operon Agent"),
        ("user.email", "operon-agent@users.noreply.github.com"),
    ] {
        let mut set = host_git(root, None);
        set.current_dir(root).args(["config", key, value]);
        run(set, "git config", 30).await?;
    }
    Ok(Some(base))
}

/// Commit the workspace's changes on `branch`, push it and open a pull
/// request (or return the one already open for that branch).
pub async fn publish(
    http: &Client,
    root: &Path,
    repo: &str,
    token: &str,
    branch: &str,
    title: &str,
    body: Option<&str>,
) -> Result<Value> {
    if !sandbox::available() {
        bail!("publishing needs the sandbox, which is not available on this server");
    }
    if !root.join(".git").exists() {
        bail!("this conversation has no repository checked out");
    }

    // 1. Inside the sandbox: switch to the branch, commit everything and
    //    bundle the commits that are new since the base branch.
    let q = |s: &str| shell_words::quote(s).into_owned();
    let script = format!(
        "set -e\n\
         base=$(git config operon.base)\n\
         git checkout -q -B {br}\n\
         git add -A\n\
         git -c core.hooksPath=/dev/null commit -q -m {msg} || true\n\
         n=$(git rev-list --count \"origin/$base..HEAD\")\n\
         if [ \"$n\" = 0 ]; then echo 'nothing to publish: there are no changes on top of the base branch' >&2; exit 3; fi\n\
         rm -f {bundle}\n\
         git bundle create -q {bundle} \"origin/$base..{br}\"\n\
         echo \"$base\"",
        br = q(branch),
        msg = q(title),
        bundle = BUNDLE,
    );
    let out = timeout(Duration::from_secs(120), sandbox::shell(&script, root, root).output())
        .await
        .map_err(|_| anyhow!("committing timed out"))?
        .context("running the commit step")?;
    if !out.status.success() {
        bail!("{}", String::from_utf8_lossy(&out.stderr).trim());
    }
    let base = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    if base.is_empty() || !base.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/')) {
        bail!("could not tell which branch to open the pull request against");
    }

    // 2. Copy the bundle out. It must be a plain file: the agent could have
    //    swapped in a link to some other file on the server.
    let bundle_path = root.join(BUNDLE);
    let meta = std::fs::symlink_metadata(&bundle_path).context("reading the bundle")?;
    if !meta.file_type().is_file() || meta.len() > MAX_BUNDLE_BYTES {
        bail!("the bundle is not a regular file of a reasonable size");
    }
    let work = scratch_dir("publish")?;
    let result = push_bundle(http, &work, &bundle_path, repo, token, branch, &base, title, body).await;
    std::fs::remove_dir_all(&work).ok();
    std::fs::remove_file(&bundle_path).ok();
    result
}

#[allow(clippy::too_many_arguments)]
async fn push_bundle(
    http: &Client,
    work: &Path,
    bundle_src: &Path,
    repo: &str,
    token: &str,
    branch: &str,
    base: &str,
    title: &str,
    body: Option<&str>,
) -> Result<Value> {
    let bundle = work.join("changes.bundle");
    std::fs::copy(bundle_src, &bundle).context("copying the bundle")?;
    let bare = work.join("repo.git");

    let mut init = host_git(work, None);
    init.args(["init", "--quiet", "--bare"]).arg(&bare);
    run(init, "git init", 30).await?;

    // The bundle starts from commits GitHub already has; fetch just those.
    for sha in bundle_prerequisites(&bundle)? {
        let mut fetch = host_git(work, Some(token));
        fetch
            .arg("-C")
            .arg(&bare)
            .args(["fetch", "--quiet", "--depth", "1", "--no-tags", &remote_url(repo), &sha]);
        run(fetch, "git fetch", 180).await?;
    }
    let mut unbundle = host_git(work, None);
    unbundle
        .arg("-C")
        .arg(&bare)
        .args(["fetch", "--quiet", "--no-tags"])
        .arg(&bundle)
        .arg(format!("refs/heads/{branch}:refs/heads/{branch}"));
    run(unbundle, "reading the bundle", 120).await?;

    let mut push = host_git(work, Some(token));
    push.arg("-C")
        .arg(&bare)
        .args(["push", "--quiet", &remote_url(repo)])
        .arg(format!("refs/heads/{branch}:refs/heads/{branch}"));
    run(push, "git push", 300).await?;

    let (owner, name) = repo.split_once('/').ok_or_else(|| anyhow!("bad repo name"))?;
    match github::create_pull_request(http, token, owner, name, title, branch, base, body, false).await {
        Ok(pr) => Ok(json!({
            "pushed": true,
            "branch": branch,
            "base": base,
            "pr_url": pr.get("html_url"),
            "pr_number": pr.get("number"),
        })),
        // A pull request for this branch already exists: the push updated it.
        Err(err) if err.to_string().contains("already exists") => {
            let open = github::list_pull_requests_for_head(http, token, owner, name, branch).await?;
            Ok(json!({
                "pushed": true,
                "branch": branch,
                "base": base,
                "pr_url": open.get("html_url"),
                "pr_number": open.get("number"),
                "updated_existing": true,
            }))
        }
        Err(err) => Err(err),
    }
}

/// Commit ids the bundle builds on: header lines that start with `-`.
fn bundle_prerequisites(bundle: &Path) -> Result<Vec<String>> {
    use std::io::{BufRead, BufReader};
    let file = std::fs::File::open(bundle)?;
    let mut prereqs = Vec::new();
    for line in BufReader::new(file).split(b'\n').take(10_000) {
        let line = line?;
        if line.is_empty() {
            break; // the header ends at the first blank line
        }
        if let Some(rest) = line.strip_prefix(b"-") {
            let sha: String = rest.iter().take_while(|b| b.is_ascii_hexdigit()).map(|&b| b as char).collect();
            if sha.len() == 40 || sha.len() == 64 {
                prereqs.push(sha);
            }
        }
    }
    Ok(prereqs)
}

fn scratch_dir(kind: &str) -> Result<PathBuf> {
    let dir = std::env::temp_dir().join(format!("operon-{kind}-{}", uuid::Uuid::now_v7()));
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_bundle_prerequisites() {
        let dir = scratch_dir("test").unwrap();
        let path = dir.join("b.bundle");
        let a = "a".repeat(40);
        let b = "b".repeat(40);
        std::fs::write(&path, format!("# v2 git bundle\n-{a} base\n{b} refs/heads/x\n\nPACK...")).unwrap();
        assert_eq!(bundle_prerequisites(&path).unwrap(), vec![a]);
        std::fs::remove_dir_all(dir).ok();
    }
}

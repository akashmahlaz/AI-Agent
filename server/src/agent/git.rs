//! Repository checkout and publishing for coding conversations.
//!
//! The server talks to GitHub; the agent never does. A conversation's repo
//! is cloned into its workspace before the agent starts, the agent edits
//! and tests it inside the sandbox, and `publish` turns its
//! work into commits on the task's own branch on GitHub. Which branch that
//! may be is decided in `publish.rs`; the pull request is opened only when
//! the person asks for it.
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
use tokio::process::Command;
use tokio::time::timeout;

use super::sandbox;

const GIT: &str = "/usr/bin/git";
const BUNDLE: &str = ".git/lovecode.bundle";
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

/// Where repos are cloned from and pushed to. `LOVECODE_GIT_REMOTE_BASE`
/// overrides it, for a local remote in tests.
fn remote_url(repo: &str) -> String {
    #[cfg(test)]
    if let Some(base) = tests::REMOTE.with(|r| r.borrow().clone()) {
        return format!("{base}/{repo}.git");
    }
    static BASE: std::sync::LazyLock<String> = std::sync::LazyLock::new(|| {
        std::env::var("LOVECODE_GIT_REMOTE_BASE")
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
        ("lovecode.base", base.as_str()),
        ("user.name", "Lovecode Agent"),
        ("user.email", "lovecode-agent@users.noreply.github.com"),
    ] {
        let mut set = host_git(root, None);
        set.current_dir(root).args(["config", key, value]);
        run(set, "git config", 30).await?;
    }
    Ok(Some(base))
}

/// Puts a fresh checkout on the task's own branch, which it pushed before:
/// its files were cleared away, and going on from the base alone would lose
/// that work and make the next push impossible. False when the branch isn't
/// on GitHub any more. Only for a clone nothing of the agent's has touched.
pub async fn resume_branch(root: &Path, repo: &str, token: &str, work: &str, base: &str) -> Result<bool> {
    let home = scratch_dir("resume")?;
    let result = async {
        let git = |token: Option<&str>, args: &[&str]| {
            let mut c = host_git(&home, token);
            c.arg("-C").arg(root).args(["-c", "core.hooksPath=/dev/null"]).args(args);
            c
        };
        let url = remote_url(repo);
        let heads = run(git(Some(token), &["ls-remote", "--heads", &url, &format!("refs/heads/{work}")]), "git ls-remote", 60).await?;
        if heads.trim().is_empty() {
            return Ok(false);
        }
        let (theirs, ours) = (format!("+refs/heads/{work}:refs/heads/{work}"), format!("+refs/heads/{base}:refs/remotes/origin/{base}"));
        run(git(Some(token), &["fetch", "--quiet", "--depth", "50", "--no-tags", &url, &theirs]), "git fetch", 300).await?;
        let (from, to) = (format!("refs/remotes/origin/{base}"), format!("refs/heads/{work}"));
        // Where they parted can be further back than what was fetched.
        if run(git(None, &["merge-base", &from, &to]), "git merge-base", 30).await.is_err() {
            run(git(Some(token), &["fetch", "--quiet", "--unshallow", "--no-tags", &url, &theirs, &ours]), "git fetch", 600).await?;
        }
        run(git(None, &["checkout", "--quiet", work, "--"]), "git checkout", 120).await?;
        Ok(true)
    }
    .await;
    std::fs::remove_dir_all(&home).ok();
    result
}

/// Commits everything in the checkout, inside the sandbox, without pushing
/// (the agent's `publish_changes`): on the task's own branch, or on the one
/// it started from while it has none. Returns that branch and how many
/// commits it has on top of GitHub's.
pub async fn commit_local(root: &Path, cwd: &Path, branch: Option<&str>, message: &str) -> Result<(String, u64)> {
    if !sandbox::available() {
        bail!("committing needs the sandbox, which is not available on this server");
    }
    if !cwd.join(".git").exists() {
        bail!("this conversation has no repository checked out");
    }
    let q = |s: &str| shell_words::quote(s).into_owned();
    let script = format!(
        "set -e\n\
         base=$(git config lovecode.base)\n\
         br={br}; [ -n \"$br\" ] || br=$base\n\
         git checkout -q -B \"$br\"\n\
         git add -A\n\
         git -c core.hooksPath=/dev/null commit -q -m {msg} >/dev/null || true\n\
         echo \"$br\"; git rev-list --count \"origin/$base..HEAD\"",
        br = q(branch.unwrap_or("")),
        msg = q(message),
    );
    let out = timeout(Duration::from_secs(120), sandbox::shell(&script, root, cwd).output())
        .await
        .map_err(|_| anyhow!("committing timed out"))?
        .context("running the commit step")?;
    if !out.status.success() {
        bail!("{}", String::from_utf8_lossy(&out.stderr).trim());
    }
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    let (on, n) = text.trim().rsplit_once('\n').unwrap_or(("", "0"));
    Ok((on.trim().to_owned(), n.trim().parse().unwrap_or(0)))
}

/// Returns the branch the work started from and the commit that was pushed.
/// `cwd` is the checkout: the workspace `root`, or a folder in it.
pub async fn publish(root: &Path, cwd: &Path, repo: &str, token: &str, branch: &str, message: &str) -> Result<(String, String)> {
    commit_and_push(root, cwd, repo, token, branch, None, message).await
}

/// Commits the work and pushes it straight to `base`, the branch the task
/// started from. Never with force: GitHub refuses it when `base` has moved.
/// Afterwards the checkout counts from the new `base`.
pub async fn publish_to_base(root: &Path, repo: &str, token: &str, branch: &str, base: &str, message: &str) -> Result<String> {
    let (_, sha) = commit_and_push(root, root, repo, token, branch, Some(base), message).await?;
    let q = shell_words::quote(base).into_owned();
    let script = format!("git update-ref refs/remotes/origin/{q} {sha} && git update-ref refs/heads/{q} {sha}");
    let out = timeout(Duration::from_secs(30), sandbox::shell(&script, root, root).output()).await;
    if !matches!(&out, Ok(Ok(o)) if o.status.success()) {
        tracing::warn!("the checkout could not be moved to the pushed commit");
    }
    Ok(sha)
}

async fn commit_and_push(root: &Path, cwd: &Path, repo: &str, token: &str, branch: &str, to_base: Option<&str>, message: &str) -> Result<(String, String)> {
    if !sandbox::available() {
        bail!("publishing needs the sandbox, which is not available on this server");
    }
    if !cwd.join(".git").exists() {
        bail!("this conversation has no repository checked out");
    }

    // 1. Inside the sandbox: switch to the branch, commit everything and
    //    bundle the commits that are new since the base branch.
    let q = |s: &str| shell_words::quote(s).into_owned();
    let script = format!(
        "set -e\n\
         base=$(git config lovecode.base)\n\
         git checkout -q -B {br}\n\
         git add -A\n\
         git -c core.hooksPath=/dev/null commit -q -m {msg} >/dev/null || true\n\
         n=$(git rev-list --count \"origin/$base..HEAD\")\n\
         if [ \"$n\" = 0 ]; then echo 'nothing to publish: there are no changes on top of the base branch' >&2; exit 3; fi\n\
         rm -f {bundle}\n\
         br={br}; git bundle create -q {bundle} \"origin/$base..$br\"\n\
         echo \"$base\"",
        br = q(branch),
        msg = q(message),
        // In the main checkout whatever the repository: the server reads
        // it back from there, past no folder the agent could have swapped.
        bundle = q(&root.join(BUNDLE).to_string_lossy()),
    );
    let out = timeout(Duration::from_secs(120), sandbox::shell(&script, root, cwd).output())
        .await
        .map_err(|_| anyhow!("committing timed out"))?
        .context("running the commit step")?;
    if !out.status.success() {
        bail!("{}", String::from_utf8_lossy(&out.stderr).trim());
    }
    let base = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    if base.is_empty() || !base.chars().all(super::publish::branch_char) {
        bail!("could not tell which branch the work started from");
    }
    if to_base.is_some_and(|b| b != base) {
        std::fs::remove_file(root.join(BUNDLE)).ok();
        bail!("the work started from `{base}`, so it can't go straight to another branch");
    }

    // 2. Copy the bundle out. It must be a plain file: the agent could have
    //    swapped in a link to some other file on the server.
    let bundle_path = root.join(BUNDLE);
    let meta = std::fs::symlink_metadata(&bundle_path).context("reading the bundle")?;
    if !meta.file_type().is_file() || meta.len() > MAX_BUNDLE_BYTES {
        bail!("the bundle is not a regular file of a reasonable size");
    }
    let work = scratch_dir("publish")?;
    let result = push_bundle(&work, &bundle_path, repo, token, branch, to_base.unwrap_or(branch)).await;
    std::fs::remove_dir_all(&work).ok();
    std::fs::remove_file(&bundle_path).ok();
    result.map(|sha| (base, sha))
}

/// The branch a new repository starts on.
pub const FIRST_BRANCH: &str = "main";

/// The first push of a task that started without a repository: everything it
/// made becomes the first commit on `main` of an empty repository, and the
/// workspace becomes an ordinary checkout of it. Secrets files (`.env`) and
/// installed packages stay out.
pub async fn publish_new(root: &Path, repo: &str, token: &str) -> Result<String> {
    if !sandbox::available() {
        bail!("putting code on GitHub needs the sandbox, which is not available on this server");
    }
    // A scaffolding tool often leaves its own `.git` in the app's folder;
    // git would then store a dead link instead of the files. Those are moved
    // aside (kept under .git/inner), never deleted.
    let script = format!(
        "set -e\n\
         [ -n \"$(find . -type f -not -path './.git/*' -not -path '*/node_modules/*' | head -n 1)\" ] || {{ echo 'this task has no files yet' >&2; exit 3; }}\n\
         [ -d .git ] || git init -q\n\
         mkdir -p .git/info .git/inner\n\
         n=0\n\
         find . -mindepth 2 -name .git -not -path './.git/*' -not -path '*/node_modules/*' -prune > .git/inner/list\n\
         while IFS= read -r g; do n=$((n+1)); mv \"$g\" \".git/inner/$n-$$\"; done < .git/inner/list\n\
         [ -f .gitignore ] || printf 'node_modules\\n.env\\n.env.*\\n!.env.example\\n' > .gitignore\n\
         printf 'node_modules\\n.env\\n.env.*\\n!.env.example\\n.lovecode/designs/*/versions/\\n' >> .git/info/exclude\n\
         git config user.name 'Lovecode Agent'\n\
         git config user.email 'lovecode-agent@users.noreply.github.com'\n\
         git checkout -q -B {b}\n\
         git add -A\n\
         git -c core.hooksPath=/dev/null -c commit.gpgsign=false commit -q -m 'First version' >/dev/null || true\n\
         if git log --format= --name-only HEAD | grep -E '(^|/)[.]env([.].*)?$' | grep -qvE '[.]env[.]example$'; then \
           echo 'a .env file is saved in this project, and it can hold passwords. Ask the agent to take it out of git, then try again' >&2; exit 4; fi\n\
         rm -f {bundle}\n\
         git bundle create -q {bundle} {b}",
        b = FIRST_BRANCH,
        bundle = BUNDLE,
    );
    let out = timeout(Duration::from_secs(120), sandbox::shell(&script, root, root).output())
        .await
        .map_err(|_| anyhow!("committing timed out"))?
        .context("running the commit step")?;
    if !out.status.success() {
        bail!("{}", String::from_utf8_lossy(&out.stderr).trim());
    }
    let bundle_path = root.join(BUNDLE);
    let meta = std::fs::symlink_metadata(&bundle_path).context("reading the bundle")?;
    if !meta.file_type().is_file() || meta.len() > MAX_BUNDLE_BYTES {
        bail!("the project is too large to put on GitHub from here");
    }
    let work = scratch_dir("publish")?;
    let pushed = push_bundle(&work, &bundle_path, repo, token, FIRST_BRANCH, FIRST_BRANCH).await;
    std::fs::remove_dir_all(&work).ok();
    std::fs::remove_file(&bundle_path).ok();
    let sha = pushed?;
    // Only now is it a checkout of that repository.
    let link = format!(
        "set -e; git config lovecode.base {b}; git update-ref refs/remotes/origin/{b} refs/heads/{b}; \
         git remote get-url origin >/dev/null 2>&1 && git remote set-url origin {u} || git remote add origin {u}",
        b = FIRST_BRANCH,
        u = shell_words::quote(&remote_url(repo)),
    );
    let out = timeout(Duration::from_secs(30), sandbox::shell(&link, root, root).output()).await.map_err(|_| anyhow!("linking the repository timed out"))??;
    if !out.status.success() {
        bail!("{}", String::from_utf8_lossy(&out.stderr).trim());
    }
    Ok(sha)
}

/// Pushes the bundle's `branch` to `dest` on GitHub; gives the commit.
async fn push_bundle(work: &Path, bundle_src: &Path, repo: &str, token: &str, branch: &str, dest: &str) -> Result<String> {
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

    // Exactly one ref, and no `+`: GitHub refuses it unless it only adds
    // commits on top of what the branch already has.
    let mut push = host_git(work, Some(token));
    push.arg("-C")
        .arg(&bare)
        .args(["push", "--quiet", &remote_url(repo)])
        .arg(format!("refs/heads/{branch}:refs/heads/{dest}"));
    run(push, "git push", 300).await?;
    let mut sha = host_git(work, None);
    sha.arg("-C").arg(&bare).args(["rev-parse", &format!("refs/heads/{branch}")]);
    Ok(run(sha, "git rev-parse", 30).await?.trim().to_owned())
}

/// The base branch as it is on GitHub now, as a bundle of the commits since
/// `old`, placed at `.git/lovecode-base.bundle` in the task's checkout for the
/// sandbox to fetch from (the rebase before a pull request). Git runs only
/// in a scratch directory here, never in the agent's checkout.
pub async fn fetch_base_bundle(root: &Path, repo: &str, token: &str, base: &str, old: &str) -> Result<()> {
    if !base.chars().all(super::publish::branch_char) || !old.chars().all(|c| c.is_ascii_hexdigit()) {
        bail!("not a branch and commit");
    }
    let work = scratch_dir("base")?;
    let result = async {
        let bare = work.join("repo.git");
        let mut init = host_git(&work, None);
        init.args(["init", "--quiet", "--bare"]).arg(&bare);
        run(init, "git init", 30).await?;
        let mut fetch = host_git(&work, Some(token));
        fetch.arg("-C").arg(&bare).args(["fetch", "--quiet", "--depth", "200", "--no-tags", &remote_url(repo)]).arg(format!("refs/heads/{base}:refs/heads/{base}"));
        run(fetch, "git fetch", 300).await?;
        let mut have = host_git(&work, Some(token));
        have.arg("-C").arg(&bare).args(["fetch", "--quiet", "--depth", "1", "--no-tags", &remote_url(repo), old]);
        run(have, "git fetch", 180).await?;
        let bundle = work.join("base.bundle");
        let mut b = host_git(&work, None);
        b.arg("-C").arg(&bare).args(["bundle", "create", "--quiet"]).arg(&bundle).arg(format!("{old}..refs/heads/{base}"));
        run(b, "git bundle", 120).await?;
        let dest = root.join(".git").join("lovecode-base.bundle");
        let _ = std::fs::remove_file(&dest);
        std::fs::copy(&bundle, &dest).context("placing the bundle")?;
        Ok(())
    }
    .await;
    std::fs::remove_dir_all(&work).ok();
    result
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
    let dir = std::env::temp_dir().join(format!("lovecode-{kind}-{}", uuid::Uuid::now_v7()));
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    thread_local! {
        /// A local remote for this test thread, in place of github.com.
        pub(super) static REMOTE: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
    }

    fn git(dir: &Path, args: &[&str]) -> String {
        let out = std::process::Command::new(GIT)
            .current_dir(dir)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main"])
            .args(args)
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_owned()
    }

    /// The push carries only the task's branch: the agent's local commits
    /// on main and any other branch it made stay in the workspace.
    #[tokio::test]
    async fn publish_pushes_only_the_task_branch() {
        if !sandbox::available() {
            eprintln!("bwrap not available; skipping");
            return;
        }
        let dir = scratch_dir("test-publish").unwrap();
        let remotes = dir.join("remotes");
        let seed = dir.join("seed");
        std::fs::create_dir_all(remotes.join("o")).unwrap();
        std::fs::create_dir_all(&seed).unwrap();
        git(&remotes.join("o"), &["init", "-q", "--bare", "r.git"]);
        git(&seed, &["init", "-q"]);
        std::fs::write(seed.join("a.txt"), "one\n").unwrap();
        git(&seed, &["add", "a.txt"]);
        git(&seed, &["commit", "-q", "-m", "first"]);
        git(&seed, &["push", "-q", remotes.join("o/r.git").to_str().unwrap(), "main"]);
        let bare = remotes.join("o/r.git");
        let main_before = git(&bare, &["rev-parse", "refs/heads/main"]);
        REMOTE.with(|r| *r.borrow_mut() = Some(format!("file://{}", remotes.display())));

        let ws = dir.join("ws");
        std::fs::create_dir_all(&ws).unwrap();
        assert_eq!(ensure_checkout(&ws, "o/r", None, "token").await.unwrap().as_deref(), Some("main"));
        // The agent commits on main and makes a branch of its own.
        std::fs::write(ws.join("a.txt"), "two\n").unwrap();
        git(&ws, &["commit", "-q", "-am", "on main"]);
        git(&ws, &["branch", "evil"]);
        std::fs::write(ws.join("b.txt"), "new\n").unwrap();

        let started = publish(&ws, &ws, "o/r", "token", "lovecode/abc12345", "Add b").await.unwrap();
        assert_eq!(started.0, "main");
        let heads = git(&bare, &["for-each-ref", "--format=%(refname)", "refs/heads"]);
        assert_eq!(heads.lines().collect::<Vec<_>>(), vec!["refs/heads/lovecode/abc12345", "refs/heads/main"]);
        assert_eq!(git(&bare, &["rev-parse", "refs/heads/main"]), main_before);
        let files = git(&bare, &["ls-tree", "--name-only", "refs/heads/lovecode/abc12345"]);
        assert!(files.contains("b.txt"), "{files}");

        // Nothing new: the push is refused before it reaches the remote.
        std::fs::remove_dir_all(&ws).ok();
        std::fs::create_dir_all(&ws).unwrap();
        ensure_checkout(&ws, "o/r", None, "token").await.unwrap();
        assert!(publish(&ws, &ws, "o/r", "token", "lovecode/other", "Nothing").await.is_err());

        // Another repository beside it: its changes go to its own branch, and
        // the main one doesn't see them.
        super::super::also::make_room(&ws).unwrap();
        let beside = ws.join(".lovecode/repos/r");
        ensure_checkout(&beside, "o/r", None, "token").await.unwrap();
        std::fs::write(beside.join("c.txt"), "beside\n").unwrap();
        assert_eq!(git(&ws, &["status", "--porcelain"]), "");
        assert_eq!(commit_local(&ws, &beside, Some("lc/beside"), "Add c").await.unwrap(), ("lc/beside".to_owned(), 1));
        publish(&ws, &beside, "o/r", "token", "lc/beside", "Add c").await.unwrap();
        assert!(git(&bare, &["ls-tree", "--name-only", "refs/heads/lc/beside"]).contains("c.txt"));
        REMOTE.with(|r| *r.borrow_mut() = None);
        std::fs::remove_dir_all(dir).ok();
    }

    /// A task without a repository: its files (an app scaffolded with its own
    /// `.git` included) become `main` of an empty repository, without the
    /// secrets, and its next change goes to a branch like any other task's.
    #[tokio::test]
    async fn a_new_repository_gets_the_whole_project() {
        if !sandbox::available() {
            eprintln!("sandbox not available; skipping");
            return;
        }
        let dir = scratch_dir("test-new").unwrap();
        let remotes = dir.join("remotes");
        std::fs::create_dir_all(remotes.join("o")).unwrap();
        git(&remotes.join("o"), &["init", "-q", "--bare", "r.git"]);
        let bare = remotes.join("o/r.git");
        REMOTE.with(|r| *r.borrow_mut() = Some(format!("file://{}", remotes.display())));
        let ws = dir.join("ws");
        std::fs::create_dir_all(ws.join("app/node_modules/x")).unwrap();
        let empty = dir.join("empty");
        std::fs::create_dir_all(&empty).unwrap();
        assert!(publish_new(&empty, "o/r", "token").await.unwrap_err().to_string().contains("no files yet"));
        std::fs::write(ws.join("app/index.html"), "hi\n").unwrap();
        std::fs::write(ws.join("app/node_modules/x/i.js"), "x\n").unwrap();
        std::fs::write(ws.join("app/.env"), "KEY=1\n").unwrap();
        std::fs::write(ws.join("app/.env.example"), "KEY=\n").unwrap();
        git(&ws.join("app"), &["init", "-q"]);

        publish_new(&ws, "o/r", "token").await.unwrap();
        let files = git(&bare, &["ls-tree", "-r", "--name-only", "refs/heads/main"]);
        assert_eq!(files.lines().collect::<Vec<_>>(), [".gitignore", "app/.env.example", "app/index.html"]);
        assert!(ws.join("app/.env").exists(), "the workspace keeps its own secrets");

        std::fs::write(ws.join("app/index.html"), "hello\n").unwrap();
        assert_eq!(publish(&ws, &ws, "o/r", "token", "lovecode/next1234", "Say hello").await.unwrap().0, "main");
        assert_eq!(git(&bare, &["show", "lovecode/next1234:app/index.html"]), "hello");
        assert_eq!(git(&bare, &["show", "main:app/index.html"]), "hi");

        // Straight to main, then once more: only the new change is counted.
        let sha = publish_to_base(&ws, "o/r", "token", "lovecode/next1234", "main", "Say hello").await.unwrap();
        assert_eq!(git(&bare, &["rev-parse", "refs/heads/main"]), sha);
        assert_eq!(git(&ws, &["diff", "--name-only", "main"]), "");
        assert!(publish_to_base(&ws, "o/r", "token", "lovecode/next1234", "main", "Again").await.unwrap_err().to_string().contains("nothing to publish"));
        std::fs::write(ws.join("app/index.html"), "bye\n").unwrap();
        assert!(publish_to_base(&ws, "o/r", "token", "lovecode/next1234", "other", "Bye").await.is_err(), "only the branch it started from");
        // Someone else pushed in between: nothing is overwritten.
        let seed = dir.join("seed");
        git(&dir, &["clone", "-q", bare.to_str().unwrap(), "seed"]);
        std::fs::write(seed.join("other.txt"), "theirs\n").unwrap();
        git(&seed, &["add", "-A"]);
        git(&seed, &["commit", "-q", "-m", "theirs"]);
        git(&seed, &["push", "-q", "origin", "HEAD:main"]);
        assert!(publish_to_base(&ws, "o/r", "token", "lovecode/next1234", "main", "Bye").await.is_err());
        // With the new main put under the work, both are there.
        fetch_base_bundle(&ws, "o/r", "token", "main", &sha).await.unwrap();
        let out = sandbox::shell(crate::agent::states::REBASE_SCRIPT, &ws, &ws).output().await.unwrap();
        assert!(String::from_utf8_lossy(&out.stdout).starts_with("clean"));
        publish_to_base(&ws, "o/r", "token", "lovecode/next1234", "main", "Bye").await.unwrap();
        assert_eq!(git(&bare, &["show", "main:app/index.html"]), "bye");
        assert_eq!(git(&bare, &["show", "main:other.txt"]), "theirs");
        REMOTE.with(|r| *r.borrow_mut() = None);
        std::fs::remove_dir_all(dir).ok();
    }

    /// Main is picked: the work is committed on main and a push lands on
    /// main, while the change stays countable. A pull request gets a branch
    /// of its own, and a checkout made again goes on from that branch.
    #[tokio::test]
    async fn work_stays_on_the_picked_branch() {
        if !sandbox::available() {
            eprintln!("sandbox not available; skipping");
            return;
        }
        let dir = scratch_dir("test-picked").unwrap();
        let (remotes, seed, ws) = (dir.join("remotes"), dir.join("seed"), dir.join("ws"));
        for d in [&remotes.join("o"), &seed, &ws] {
            std::fs::create_dir_all(d).unwrap();
        }
        git(&remotes.join("o"), &["init", "-q", "--bare", "r.git"]);
        let bare = remotes.join("o/r.git");
        git(&seed, &["init", "-q"]);
        for (n, text) in ["one", "two"].iter().enumerate() {
            std::fs::write(seed.join("a.txt"), text).unwrap();
            git(&seed, &["add", "-A"]);
            git(&seed, &["commit", "-q", "-m", &format!("c{n}")]);
        }
        git(&seed, &["push", "-q", bare.to_str().unwrap(), "main", "main:refs/heads/fix/#12-cart"]);
        REMOTE.with(|r| *r.borrow_mut() = Some(format!("file://{}", remotes.display())));

        ensure_checkout(&ws, "o/r", Some("main"), "token").await.unwrap();
        std::fs::write(ws.join("a.txt"), "three").unwrap();
        assert_eq!(commit_local(&ws, &ws, None, "Three").await.unwrap(), ("main".to_owned(), 1));
        assert_eq!(git(&ws, &["branch", "--show-current"]), "main");
        // Committed on a local main, and still the task's change.
        assert_eq!(crate::agent::team::diffstat(&ws).await.unwrap().len(), 1);
        let sha = publish_to_base(&ws, "o/r", "token", "main", "main", "Three").await.unwrap();
        assert_eq!(git(&bare, &["rev-parse", "main"]), sha);
        assert_eq!(git(&bare, &["for-each-ref", "--format=%(refname:short)", "refs/heads"]), "fix/#12-cart\nmain", "no branch nobody asked for");
        assert!(crate::agent::team::diffstat(&ws).await.unwrap().is_empty());

        // Now a pull request, then the files are cleared away.
        std::fs::write(ws.join("b.txt"), "new").unwrap();
        commit_local(&ws, &ws, None, "New").await.unwrap();
        publish(&ws, &ws, "o/r", "token", "lc/abc12345", "New").await.unwrap();
        assert_eq!(git(&bare, &["rev-parse", "main"]), sha, "a pull request leaves main alone");
        let again = dir.join("again");
        std::fs::create_dir_all(&again).unwrap();
        ensure_checkout(&again, "o/r", Some("main"), "token").await.unwrap();
        assert!(!again.join("b.txt").exists());
        assert!(!resume_branch(&again, "o/r", "token", "lc/gone", "main").await.unwrap());
        assert!(resume_branch(&again, "o/r", "token", "lc/abc12345", "main").await.unwrap());
        assert_eq!(std::fs::read_to_string(again.join("b.txt")).unwrap(), "new");
        std::fs::write(again.join("c.txt"), "more").unwrap();
        assert_eq!(commit_local(&again, &again, Some("lc/abc12345"), "More").await.unwrap().1, 2);
        publish(&again, &again, "o/r", "token", "lc/abc12345", "More").await.unwrap();
        assert_eq!(git(&bare, &["ls-tree", "--name-only", "lc/abc12345"]), "a.txt\nb.txt\nc.txt");

        // A picked branch with an odd but ordinary name works the same.
        let odd = dir.join("odd");
        std::fs::create_dir_all(&odd).unwrap();
        ensure_checkout(&odd, "o/r", Some("fix/#12-cart"), "token").await.unwrap();
        std::fs::write(odd.join("a.txt"), "cart").unwrap();
        publish_to_base(&odd, "o/r", "token", "fix/#12-cart", "fix/#12-cart", "Cart").await.unwrap();
        assert_eq!(git(&bare, &["show", "fix/#12-cart:a.txt"]), "cart");
        REMOTE.with(|r| *r.borrow_mut() = None);
        std::fs::remove_dir_all(dir).ok();
    }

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

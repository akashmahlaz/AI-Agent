//! Undo and keep.
//!
//! Before the agent changes anything, the folder is remembered in a git store
//! of love's own, outside the folder: the person's repository, its index and
//! its stashes are never touched, and it works in a folder that isn't a
//! repository at all. Undo puts back only what the agent changed, and leaves
//! alone a file the person has changed since.

use std::collections::BTreeMap;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use anyhow::{Context, Result, bail};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

type Print = Option<[u8; 32]>;

/// What a file holds, as a fingerprint; None when it isn't there.
fn print(path: &Path) -> Print {
    std::fs::read(path).ok().map(|b| Sha256::digest(b).into())
}

/// Runs git without a terminal to ask on, and gives what it printed.
pub async fn output(mut cmd: Command, input: Option<Vec<u8>>) -> Result<Vec<u8>> {
    cmd.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    // SAFETY: setsid is safe to call between fork and exec.
    unsafe {
        cmd.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    let mut child = cmd.spawn().context("git isn't installed")?;
    if let (Some(bytes), Some(mut pipe)) = (input, child.stdin.take()) {
        pipe.write_all(&bytes).await?;
        drop(pipe);
    }
    let out = child.wait_with_output().await?;
    if !out.status.success() {
        let said = String::from_utf8_lossy(&out.stderr);
        bail!("{}", said.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("git refused").trim());
    }
    Ok(out.stdout)
}

fn paths(raw: &[u8]) -> Vec<String> {
    raw.split(|b| *b == 0).filter(|p| !p.is_empty()).map(|p| String::from_utf8_lossy(p).into_owned()).collect()
}

/// What the attributes of a repository do to files on their way in: the names
/// of its filters, such as lfs. None when they change bytes another way.
fn filters(root: &Path, files: &[String]) -> Option<Vec<String>> {
    let mut found = Vec::new();
    for f in files {
        let text = std::fs::read_to_string(root.join(f)).ok()?;
        for line in text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
            // A quoted name may hold spaces, and a macro anything.
            if line.starts_with(['"', '[']) {
                return None;
            }
            for a in line.split_whitespace().skip(1) {
                let (name, value) = a.split_once('=').unwrap_or((a, ""));
                match name.trim_start_matches(['-', '!']) {
                    "filter" if value.is_empty() => {}
                    "filter" if value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') => found.push(value.to_owned()),
                    "eol" if matches!(value, "" | "lf") => {}
                    "text" | "binary" | "diff" | "merge" | "whitespace" | "delta" | "conflict-marker-size" | "export-ignore" | "export-subst" => {}
                    n if n.starts_with("linguist-") || n.starts_with("gitlab-") => {}
                    _ => return None,
                }
            }
        }
    }
    found.sort();
    found.dedup();
    Some(found)
}

pub struct Snapshot {
    root: PathBuf,
    store: PathBuf,
    base: String,
    /// Every file the agent changed, and how it left it.
    mine: BTreeMap<String, Print>,
}

impl Snapshot {
    /// Remembers the folder as it is now.
    pub async fn take(root: &Path) -> Result<Self> {
        let id: String = Sha256::digest(root.to_string_lossy().as_bytes()).iter().take(8).map(|b| format!("{b:02x}")).collect();
        let store = crate::config::data_dir().join("undo").join(format!("{id}-{}", std::process::id()));
        if store.exists() {
            std::fs::remove_dir_all(&store)?;
        }
        std::fs::create_dir_all(&store)?;
        std::fs::set_permissions(&store, std::fs::Permissions::from_mode(0o700))?;
        let mut s = Snapshot { root: root.to_path_buf(), store, base: String::new(), mine: BTreeMap::new() };
        output(s.git(&["init", "-q"]), None).await?;
        std::fs::create_dir_all(s.store.join("info"))?;
        s.lean().await;
        // Bytes go in and come out as they are, whatever .gitattributes says.
        std::fs::write(s.store.join("info/attributes"), "* -text -eol -filter -ident -working-tree-encoding\n")?;
        std::fs::write(s.store.join("info/exclude"), "node_modules/\n.venv/\n__pycache__/\n.DS_Store\n")?;
        s.base = s.tree().await?;
        Ok(s)
    }

    /// Looks again, before the agent has changed anything: only what the
    /// person changed since is read.
    pub async fn again(&mut self) -> Result<()> {
        self.base = self.tree().await?;
        Ok(())
    }

    /// In a repository, git already knows what most files hold: its index and
    /// its objects are read, never written, so only files that changed since
    /// are read again. Where git changes files on their way in (line ends,
    /// filters), it doesn't know their bytes, and every file is read.
    async fn lean(&self) {
        let ask = |args: &[&str]| said(theirs(&self.root, args));
        let lean = async {
            let top = ask(&["rev-parse", "--show-toplevel"]).await?;
            let rules = output(theirs(&self.root, &["ls-files", "-z", "--", ".gitattributes", ":(glob)**/.gitattributes"]), None).await?;
            let Some(filters) = filters(&self.root, &paths(&rules)) else { bail!("not as they are") };
            if Path::new(&top) != self.root || ask(&["rev-parse", "--show-object-format"]).await? != "sha1" {
                bail!("not as they are");
            }
            for k in ["core.autocrlf", "core.eol", "core.attributesFile", "core.sparseCheckout", "core.splitIndex"] {
                if ask(&["config", "--get", k]).await.is_ok_and(|v| !v.is_empty() && v != "false") {
                    bail!("not as they are");
                }
            }
            let place = |p: String| self.root.join(p);
            if place(ask(&["rev-parse", "--git-path", "info/attributes"]).await?).exists() {
                bail!("not as they are");
            }
            let index = place(ask(&["rev-parse", "--git-path", "index"]).await?);
            let objects = place(ask(&["rev-parse", "--git-path", "objects"]).await?).canonicalize()?;
            // Before the index: git tells a file changed in the same second
            // by the index's own time.
            let when = std::fs::metadata(&index)?.modified()?;
            let own = self.store.join("index");
            std::fs::create_dir_all(self.store.join("objects/info"))?;
            std::fs::write(self.store.join("objects/info/alternates"), format!("{}\n", objects.display()))?;
            std::fs::copy(&index, &own)?;
            std::fs::OpenOptions::new().write(true).open(&own)?.set_modified(when)?;
            for f in filters {
                // What a filter made is read again, as it lies in the folder.
                let made = output(theirs(&self.root, &["ls-files", "-z", "--", &format!(":(attr:filter={f})")]), None).await?;
                if !made.is_empty() {
                    output(self.git(&["update-index", "--force-remove", "-z", "--stdin"]), Some(made)).await?;
                }
            }
            anyhow::Ok(())
        };
        if lean.await.is_err() {
            let _ = std::fs::remove_file(self.store.join("index"));
        }
    }

    fn git(&self, args: &[&str]) -> Command {
        let mut c = Command::new("git");
        for k in ["GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_PREFIX", "GIT_COMMON_DIR"] {
            c.env_remove(k);
        }
        c.current_dir(&self.root)
            .env("GIT_DIR", &self.store)
            .env("GIT_WORK_TREE", &self.root)
            .env("GIT_INDEX_FILE", self.store.join("index"))
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .args(["-c", "core.bare=false", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.autocrlf=false", "-c", "core.quotePath=false", "-c", "gc.auto=0"])
            .args(args);
        c
    }

    /// The folder as a tree, without what git ignores.
    pub async fn tree(&self) -> Result<String> {
        // A file nobody may read stays out; the rest still counts.
        let added = output(self.git(&["add", "-A", "--ignore-errors", "."]), None).await;
        let tree = output(self.git(&["write-tree"]), None).await;
        match (tree, added) {
            (Ok(t), _) => Ok(String::from_utf8_lossy(&t).trim().to_owned()),
            (Err(_), Err(e)) | (Err(e), _) => Err(e),
        }
    }

    pub async fn changed(&self, from: &str, to: &str) -> Result<Vec<String>> {
        if from == to {
            return Ok(vec![]);
        }
        Ok(paths(&output(self.git(&["diff-tree", "-r", "-z", "--name-only", "--no-renames", from, to]), None).await?))
    }

    /// A file as a tree holds it, when it is text.
    pub async fn text(&self, tree: &str, path: &str) -> Option<String> {
        let raw = output(self.git(&["cat-file", "blob", &format!("{tree}:{path}")]), None).await.ok()?;
        String::from_utf8(raw).ok()
    }

    /// The agent changed this file just now.
    pub fn note(&mut self, path: &str) {
        self.mine.insert(path.to_owned(), print(&self.root.join(path)));
    }

    pub fn files(&self) -> Vec<String> {
        self.mine.keys().cloned().collect()
    }

    /// Puts everything back. Returns how many files the person has changed
    /// since the agent did; those stay as they are now.
    pub async fn undo(&mut self) -> Result<usize> {
        let mut left = 0;
        let mut back = Vec::new();
        let had: std::collections::HashSet<String> = paths(&output(self.git(&["ls-tree", "-r", "-z", "--name-only", &self.base]), None).await?).into_iter().collect();
        let mut gone = Vec::new();
        for (path, was) in &self.mine {
            if print(&self.root.join(path)) != *was {
                left += 1;
            } else if had.contains(path) {
                back.extend_from_slice(path.as_bytes());
                back.push(0);
            } else {
                gone.push(path.clone());
            }
        }
        if !back.is_empty() {
            output(self.git(&["read-tree", &self.base]), None).await?;
            output(self.git(&["checkout-index", "-f", "-z", "--stdin"]), Some(back)).await?;
        }
        for path in gone {
            let file = self.root.join(&path);
            match std::fs::remove_file(&file) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e).with_context(|| format!("removing {path}")),
                _ => {}
            }
            // Folders it made go with their last file.
            let mut dir = file.parent();
            while let Some(d) = dir.filter(|d| *d != self.root && d.starts_with(&self.root)) {
                if std::fs::remove_dir(d).is_err() {
                    break;
                }
                dir = d.parent();
            }
        }
        self.mine.clear();
        Ok(left)
    }
}

impl Drop for Snapshot {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.store);
    }
}

/* ---------- the person's own repository ---------- */

/// Git as the person runs it: their name, their hooks, their signing.
pub fn theirs(root: &Path, args: &[&str]) -> Command {
    let mut c = Command::new("git");
    c.arg("-C").arg(root).args(args).env("GIT_TERMINAL_PROMPT", "0").env("GIT_EDITOR", "true");
    c
}

pub async fn said(cmd: Command) -> Result<String> {
    Ok(String::from_utf8_lossy(&output(cmd, None).await?).trim().to_owned())
}

/// Commits exactly these files, whatever else is changed or staged. None
/// when the folder isn't a repository, or there is nothing to commit.
pub async fn commit(root: &Path, files: &[String], message: &str) -> Result<Option<String>> {
    if files.is_empty() || said(theirs(root, &["rev-parse", "--is-inside-work-tree"])).await.is_err() {
        return Ok(None);
    }
    // Names are names, not patterns. Ignored files stay out.
    let list = |args: &[&str]| {
        let mut c = theirs(root, &["--literal-pathspecs"]);
        c.args(args).arg("--").args(files);
        c
    };
    let new = paths(&output(list(&["ls-files", "-z", "--others", "--exclude-standard"]), None).await?);
    let mut all = paths(&output(list(&["ls-files", "-z", "--modified", "--deleted"]), None).await?);
    if !new.is_empty() {
        let mut add = theirs(root, &["--literal-pathspecs", "add", "--intent-to-add", "--"]);
        add.args(&new);
        output(add, None).await?;
    }
    all.extend(new);
    all.sort();
    all.dedup();
    if all.is_empty() {
        return Ok(None);
    }
    let mut c = theirs(root, &["--literal-pathspecs", "commit", "--quiet", "--only", "-m", message, "--"]);
    c.args(&all);
    output(c, None).await?;
    said(theirs(root, &["rev-parse", "--short", "HEAD"])).await.map(Some)
}

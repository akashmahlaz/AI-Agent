//! Staying new: once a day love asks for its newest release, checks what it
//! got, and takes its own place. The one that is open stays as it is; the
//! next start is the new one.

use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::{Context, Result, bail};
use futures::StreamExt;
use sha2::{Digest, Sha256};

const NOW: &str = env!("CARGO_PKG_VERSION");
const RELEASES: &str = "https://github.com/akashmahlaz/AI-Agent/releases";
const DAY: Duration = Duration::from_secs(24 * 60 * 60);
/// More than love has ever weighed by far.
const MOST: usize = 64 * 1024 * 1024;

const ARCH: &str = if cfg!(target_arch = "aarch64") { "aarch64" } else { "x86_64" };
const SYSTEM: &str = if cfg!(target_os = "macos") { "apple-darwin" } else { "unknown-linux-musl" };

fn parts(v: &str) -> Option<[u32; 3]> {
    let mut p = v.trim().split('.').map(|n| n.parse::<u32>().ok());
    let v = [p.next()??, p.next()??, p.next()??];
    p.next().is_none().then_some(v)
}

pub fn newer(there: &str, here: &str) -> bool {
    matches!((parts(there), parts(here)), (Some(a), Some(b)) if a > b)
}

/// The sum a file has in a SHA256SUMS list.
pub fn sum_of<'a>(list: &'a str, name: &str) -> Option<&'a str> {
    list.lines().find_map(|l| l.split_once(char::is_whitespace).filter(|(s, n)| s.len() == 64 && n.trim_start().trim_start_matches('*') == name).map(|(s, _)| s))
}

/// Where love is, when it is one that was installed: not one built from its
/// source, nor one a package manager looks after.
fn mine() -> Option<PathBuf> {
    let me = std::env::current_exe().ok()?.canonicalize().ok()?;
    let looked_after = me.components().any(|c| matches!(c.as_os_str().to_str(), Some("target" | "Cellar" | "nix" | ".cargo"))) || me.starts_with("/usr/bin");
    (!looked_after).then_some(me)
}

async fn text(http: &reqwest::Client, url: String) -> Result<String> {
    let r = http.get(&url).send().await.context("Couldn't reach the releases")?;
    if !r.status().is_success() {
        bail!("The releases answered {}", r.status());
    }
    Ok(r.text().await?)
}

/// Puts the newest love in place of this one. Gives its version, or none when
/// this is the newest.
async fn take(me: &Path) -> Result<Option<String>> {
    let base = std::env::var("LOVE_RELEASES").unwrap_or_else(|_| RELEASES.to_owned());
    let http = reqwest::Client::builder().connect_timeout(Duration::from_secs(8)).timeout(Duration::from_secs(300)).build()?;
    let there = text(&http, format!("{base}/latest/download/VERSION")).await?.trim().to_owned();
    if !newer(&there, NOW) {
        return Ok(None);
    }
    let name = format!("love-{ARCH}-{SYSTEM}");
    let from = format!("{base}/download/love-v{there}");
    let sums = text(&http, format!("{from}/SHA256SUMS")).await?;
    let right = sum_of(&sums, &name).with_context(|| format!("love {there} isn't there for this computer"))?;
    let r = http.get(format!("{from}/{name}")).send().await?.error_for_status()?;

    // Beside this one, so that taking its place is one step of the disk.
    let new = me.with_file_name(format!(".love-{}", std::process::id()));
    let got = async {
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o755).open(&new).with_context(|| format!("Can't write to {}", me.parent().unwrap_or(me).display()))?;
        let (mut sum, mut size, mut body) = (Sha256::new(), 0, r.bytes_stream());
        while let Some(b) = body.next().await {
            let b = b?;
            size += b.len();
            if size > MOST {
                bail!("The download is far too big");
            }
            sum.update(&b);
            file.write_all(&b)?;
        }
        file.sync_all()?;
        drop(file);
        let is: String = sum.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if is != right {
            bail!("The download came broken; nothing changed");
        }
        // It has to run here before it takes over.
        let said = tokio::process::Command::new(&new).arg("--version").stdin(std::process::Stdio::null()).output().await.context("The new love doesn't run here")?;
        if String::from_utf8_lossy(&said.stdout).trim() != format!("love {there}") {
            bail!("The new love doesn't run here; nothing changed");
        }
        std::fs::rename(&new, me)?;
        Ok(())
    }
    .await;
    if got.is_err() {
        let _ = std::fs::remove_file(&new);
    }
    got.map(|()| Some(there))
}

/// Once a day, quietly. What it has to say is only that it worked.
pub async fn quietly() -> Option<String> {
    if std::env::var_os("LOVE_NO_UPDATE").is_some() {
        return None;
    }
    let me = mine()?;
    let mark = crate::config::cache_dir().join("updated");
    if std::fs::metadata(&mark).and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|e| e < DAY)) {
        return None;
    }
    std::fs::create_dir_all(mark.parent()?).ok()?;
    std::fs::write(&mark, NOW).ok()?;
    take(&me).await.ok()?
}

/// `love update`.
pub async fn asked() -> Result<String> {
    let me = mine().context("This love was built from its source or by a package manager, so update it there.")?;
    Ok(match take(&me).await? {
        Some(v) => format!("love is {v} now. It was {NOW}."),
        None => format!("love {NOW} is the newest."),
    })
}

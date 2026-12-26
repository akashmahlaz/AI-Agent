//! Runs agent shell commands inside a bubblewrap sandbox.
//!
//! Each command gets new user, PID, IPC, UTS, cgroup and network namespaces
//! (no network at all), a read-only view of /usr, a private /tmp, and only
//! its own workspace mounted writable. It can't see the server's files,
//! environment, other users' workspaces or other processes, and it can't
//! reach the server, the database or anything else on the network. Repo
//! clone and push happen in the server, outside the sandbox, so the GitHub
//! token never enters it.
//!
//! bubblewrap needs no daemon and adds almost nothing per command, which is
//! why it was chosen over a container runtime. `OPERON_SANDBOX=off` turns it
//! off; without a working `bwrap` the agent gets no shell at all.

use std::path::Path;
use std::process::Stdio;
use std::sync::LazyLock;

use tokio::process::Command;

const BWRAP: &str = "/usr/bin/bwrap";

/// True when `bwrap` exists and can create the namespaces it needs here.
/// Checked once: the answer can't change while the server runs.
pub fn available() -> bool {
    static AVAILABLE: LazyLock<bool> = LazyLock::new(|| {
        if matches!(std::env::var("OPERON_SANDBOX").as_deref(), Ok("off" | "0" | "false")) {
            tracing::info!("sandbox turned off by OPERON_SANDBOX");
            return false;
        }
        let ok = std::process::Command::new(BWRAP)
            .args(base_args())
            .args(["--", "/usr/bin/true"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if ok {
            tracing::info!("bubblewrap sandbox available: agent shell commands enabled");
        } else {
            tracing::warn!("bubblewrap sandbox not available: agent shell commands disabled");
        }
        ok
    });
    *AVAILABLE
}

fn base_args() -> Vec<&'static str> {
    vec![
        "--die-with-parent",
        "--new-session",
        "--unshare-all",
        "--ro-bind", "/usr", "/usr",
        "--symlink", "usr/bin", "/bin",
        "--symlink", "usr/sbin", "/sbin",
        "--symlink", "usr/lib", "/lib",
        "--symlink", "usr/lib64", "/lib64",
        // Shared-library cache and the few /etc files common tools read.
        "--ro-bind-try", "/etc/ld.so.cache", "/etc/ld.so.cache",
        "--ro-bind-try", "/etc/alternatives", "/etc/alternatives",
        "--ro-bind-try", "/etc/ssl", "/etc/ssl",
        "--proc", "/proc",
        "--dev", "/dev",
        "--tmpfs", "/tmp",
        "--clearenv",
    ]
}

/// A shell command (`sh -c`, so pipes and `&&` work) run in the sandbox,
/// with `root` writable and `cwd` (inside `root`) as the working folder.
pub fn shell(command: &str, root: &Path, cwd: &Path) -> Command {
    let root = root.to_string_lossy().into_owned();
    let cwd = cwd.to_string_lossy().into_owned();
    let mut cmd = Command::new(BWRAP);
    cmd.args(base_args())
        .args(["--bind", &root, &root])
        .args(["--chdir", &cwd])
        .args(["--setenv", "PATH", "/usr/local/bin:/usr/bin:/bin"])
        .args(["--setenv", "HOME", &root])
        .args(["--setenv", "LANG", "C.UTF-8"])
        .args(["--setenv", "TERM", "dumb"])
        .args(["--setenv", "CI", "1"])
        .args(["--setenv", "GIT_TERMINAL_PROMPT", "0"])
        // If memory runs short, the kernel should kill the agent's command,
        // never the server: raise this process tree's OOM score first.
        .args(["--", "/bin/sh", "-c", "echo 1000 > /proc/self/oom_score_adj 2>/dev/null; exec /bin/sh -c \"$0\""])
        .arg(command);
    cmd
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn sandbox_isolates_files_env_and_network() {
        if !available() {
            eprintln!("bwrap not available; skipping");
            return;
        }
        let dir = std::env::temp_dir().join(format!("sbx-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        // Writes land in the workspace; the server's env and files are hidden;
        // there is no network to reach.
        let script = "echo ok > made.txt; \
            test -z \"$DATABASE_URL\" && echo noenv; \
            test ! -e /etc/passwd && echo nofiles; \
            test \"$(grep -c ':' /proc/net/dev)\" = 1 && echo nonet; \
            echo hi | tr a-z A-Z";
        let out = shell(script, &dir, &dir).env("DATABASE_URL", "postgres://secret").output().await.unwrap();
        let text = String::from_utf8_lossy(&out.stdout);
        assert!(out.status.success(), "{text} {}", String::from_utf8_lossy(&out.stderr));
        assert!(text.contains("noenv") && text.contains("nofiles") && text.contains("nonet") && text.contains("HI"), "{text}");
        assert_eq!(std::fs::read_to_string(dir.join("made.txt")).unwrap(), "ok\n");
        std::fs::remove_dir_all(&dir).ok();
    }
}

/// Runs `true` in a fresh sandbox now, for the status page's health check.
/// Unlike `available`, this is asked again each time.
pub async fn probe() -> bool {
    if !available() {
        return false;
    }
    Command::new(BWRAP)
        .args(base_args())
        .args(["--", "/usr/bin/true"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .await
        .map(|s| s.success())
        .unwrap_or(false)
}

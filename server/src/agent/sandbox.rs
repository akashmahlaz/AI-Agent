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

/// What a repository's environment adds to a sandboxed command: secrets and
/// cache settings as environment variables, the dependency cache mounted at
/// /cache, and (setup only) the allowlist proxy's socket and relay.
#[derive(Clone, Debug, Default)]
pub struct Extra {
    pub env: Vec<(String, String)>,
    /// The dependency cache on the host, mounted at /cache.
    pub cache: Option<std::path::PathBuf>,
    /// Mount the cache read-only (agents) or writable (setup).
    pub cache_writable: bool,
    /// Setup only: the proxy socket on the host. The command then runs
    /// under the relay, which serves it on 127.0.0.1:3128 inside.
    pub proxy_socket: Option<std::path::PathBuf>,
    /// The environment's machine size (`s`, `m`, `l`): the task's CPU and
    /// memory caps.
    pub machine: Option<String>,
}

/// Where the relay listens inside the sandbox, for HTTPS_PROXY.
pub const RELAY_ADDR: &str = "127.0.0.1:3128";
const RELAY_BIN: &str = "/run/operon-relay";
const RELAY_SOCK: &str = "/run/operon-proxy.sock";

/// A shell command (`sh -c`, so pipes and `&&` work) run in the sandbox,
/// with `root` writable and `cwd` (inside `root`) as the working folder.
pub fn shell(command: &str, root: &Path, cwd: &Path) -> Command {
    shell_in(command, root, cwd, &Extra::default())
}

/// [`shell`] with a repository environment's additions.
pub fn shell_in(command: &str, root: &Path, cwd: &Path, extra: &Extra) -> Command {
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
        .args(["--setenv", "GIT_TERMINAL_PROMPT", "0"]);
    if let Some(cache) = &extra.cache {
        let cache = cache.to_string_lossy().into_owned();
        cmd.args([if extra.cache_writable { "--bind" } else { "--ro-bind" }, &cache, "/cache"]);
        for (k, v) in CACHE_ENV {
            cmd.args(["--setenv", k, v]);
        }
    }
    for (k, v) in &extra.env {
        cmd.args(["--setenv", k, v]);
    }
    // If memory runs short, the kernel should kill the agent's command,
    // never the server: raise this process tree's OOM score first.
    let script = "echo 1000 > /proc/self/oom_score_adj 2>/dev/null; exec /bin/sh -c \"$0\"";
    match (&extra.proxy_socket, relay_exe()) {
        (Some(sock), Ok(exe)) => {
            let proxy = format!("http://{RELAY_ADDR}");
            for k in ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY"] {
                cmd.args(["--setenv", k, &proxy]);
            }
            cmd.args(["--setenv", "NO_PROXY", "localhost,127.0.0.1"])
                .arg("--ro-bind")
                .arg(exe)
                .arg(RELAY_BIN)
                .arg("--bind")
                .arg(sock)
                .arg(RELAY_SOCK)
                .args(["--", RELAY_BIN, crate::env::proxy::RELAY_ARG, RELAY_SOCK, "/bin/sh", "-c", script])
                .arg(command);
        }
        _ => {
            cmd.args(["--", "/bin/sh", "-c", script]).arg(command);
        }
    }
    // The task's CPU, memory and process caps: a host shell joins the
    // task's cgroup, then becomes the sandbox, so everything inside is
    // counted there.
    if let Some(cgroup) = super::limits::cgroup_for(Path::new(&root), extra.machine.as_deref()) {
        let args: Vec<std::ffi::OsString> = cmd.as_std().get_args().map(|a| a.to_owned()).collect();
        let mut joined = Command::new("/bin/sh");
        joined.arg("-c").arg(super::limits::JOIN).arg(cgroup).arg(BWRAP).args(args);
        return joined;
    }
    cmd
}

/// The binary that serves as the relay: this one (OPERON_RELAY_BIN in tests).
fn relay_exe() -> std::io::Result<std::path::PathBuf> {
    match std::env::var_os("OPERON_RELAY_BIN") {
        Some(p) => Ok(p.into()),
        None => std::env::current_exe(),
    }
}

/// Package managers keep their downloads under /cache.
const CACHE_ENV: [(&str, &str); 10] = [
    ("XDG_CACHE_HOME", "/cache/xdg"),
    ("npm_config_cache", "/cache/npm"),
    ("npm_config_store_dir", "/cache/pnpm"),
    ("YARN_CACHE_FOLDER", "/cache/yarn"),
    ("COREPACK_HOME", "/cache/corepack"),
    ("PIP_CACHE_DIR", "/cache/pip"),
    ("CARGO_HOME", "/cache/cargo"),
    ("GOMODCACHE", "/cache/go/mod"),
    ("GOCACHE", "/cache/go/build"),
    ("GOPATH", "/cache/go"),
];

#[cfg(test)]
mod tests {
    use super::*;

    /// Setup's network: the relay inside, the proxy outside. A host off the
    /// list is refused and logged; once the proxy is gone there is no way out.
    #[tokio::test]
    async fn setup_reaches_only_the_proxy() {
        let relay = std::env::current_exe().unwrap().parent().unwrap().parent().unwrap().join("server");
        if !available() || !relay.exists() || !std::path::Path::new("/usr/bin/curl").exists() {
            eprintln!("bwrap, curl or the server binary missing; skipping");
            return;
        }
        // SAFETY: tests in this module don't read it concurrently.
        unsafe { std::env::set_var("OPERON_RELAY_BIN", &relay) };
        let dir = std::env::temp_dir().join(format!("sbx-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let px = crate::env::proxy::Proxy::start(crate::env::proxy::socket_path(&std::env::temp_dir(), uuid::Uuid::now_v7()), vec!["allowed.invalid".into()], tx).unwrap();
        let extra = Extra { env: vec![("MY_SECRET".into(), "s3".into())], cache: None, cache_writable: false, proxy_socket: Some(px.socket.clone()), machine: None };
        let out = shell_in("echo $MY_SECRET; curl -sS -m 5 https://blocked.invalid/ 2>&1; echo rc=$?", &dir, &dir, &extra).output().await.unwrap();
        let text = String::from_utf8_lossy(&out.stdout);
        assert!(text.starts_with("s3\n"), "{text}");
        assert!(text.contains("403") && !text.contains("rc=0"), "{text}");
        assert_eq!(rx.recv().await.unwrap(), "blocked.invalid");
        assert_eq!(px.traffic().refused.get("blocked.invalid"), Some(&1));
        drop(px);
        // Agents: no proxy at all.
        let out = shell_in("curl -sS -m 5 https://example.com/ >/dev/null 2>&1; echo rc=$?", &dir, &dir, &Extra::default()).output().await.unwrap();
        assert!(!String::from_utf8_lossy(&out.stdout).contains("rc=0"));
        std::fs::remove_dir_all(&dir).ok();
    }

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

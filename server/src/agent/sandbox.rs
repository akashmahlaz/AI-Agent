//! Runs agent shell commands inside a bubblewrap sandbox.
//!
//! Each command gets new user, PID, IPC, UTS, cgroup and network namespaces,
//! a read-only view of /usr, a private /tmp, and only its own workspace
//! mounted writable. It can't see the server's files, environment, other
//! users' workspaces or other processes, and it can't reach the server, the
//! database or anything else on their network. The only way out is a proxy
//! to the public internet (env/proxy.rs), for commands that are given one. Repo
//! clone and push happen in the server, outside the sandbox, so the GitHub
//! token never enters it.
//!
//! bubblewrap needs no daemon and adds almost nothing per command, which is
//! why it was chosen over a container runtime. `LOVECODE_SANDBOX=off` turns it
//! off; without a working sandbox the agent gets no shell at all.
//!
//! On macOS, where there is no bubblewrap, the system's own sandbox does the
//! job (`seatbelt` below), so the agent can run checks on a developer's Mac.
//! There, `LOVECODE_SANDBOX_NET=on` also lets commands reach the internet and
//! open ports of their own, so they can install packages and try a server;
//! this server's port and its database stay closed to them.

use std::path::Path;
use std::process::Stdio;
use std::sync::LazyLock;

use tokio::process::Command;

#[cfg_attr(target_os = "macos", allow(dead_code))]
const BWRAP: &str = "/usr/bin/bwrap";

/// True when `bwrap` exists and can create the namespaces it needs here.
/// Checked once: the answer can't change while the server runs.
pub fn available() -> bool {
    static AVAILABLE: LazyLock<bool> = LazyLock::new(|| {
        if matches!(std::env::var("LOVECODE_SANDBOX").as_deref(), Ok("off" | "0" | "false")) {
            tracing::info!("sandbox turned off by LOVECODE_SANDBOX");
            return false;
        }
        #[cfg(target_os = "macos")]
        let mut test = seatbelt::probe();
        #[cfg(not(target_os = "macos"))]
        let mut test = {
            let mut c = std::process::Command::new(BWRAP);
            c.args(base_args()).args(["--", "/usr/bin/true"]);
            c
        };
        let ok = test
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if ok {
            tracing::info!("sandbox available: agent shell commands enabled");
        } else {
            tracing::warn!("sandbox not available: agent shell commands disabled");
        }
        ok
    });
    *AVAILABLE
}

/// Whether agents' commands can reach the internet (a developer's Mac only).
pub fn network() -> bool {
    static NET: LazyLock<bool> = LazyLock::new(|| cfg!(target_os = "macos") && matches!(std::env::var("LOVECODE_SANDBOX_NET").as_deref(), Ok("on" | "1" | "true")));
    *NET
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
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
        // Where the fonts are, for a browser.
        "--ro-bind-try", "/etc/fonts", "/etc/fonts",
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
    /// The way out: the proxy socket on the host. The command then runs
    /// under the relay, which serves it on 127.0.0.1:3128 inside.
    pub proxy_socket: Option<std::path::PathBuf>,
    /// The environment's machine size (`s`, `m`, `l`): the task's CPU and
    /// memory caps.
    pub machine: Option<String>,
    /// A preview: the port the app may listen on, and how the server gets in.
    pub serve: Option<Serve>,
    /// More folders a command may read, on a person's own computer: their
    /// toolchains, which sit in their home folder.
    pub read: Vec<std::path::PathBuf>,
    /// Paths inside the workspace no command may write: git's settings and
    /// hooks, which would run later, outside the sandbox.
    pub locked: Vec<std::path::PathBuf>,
}

/// The way in to an app running in a sandbox (agent/preview.rs).
#[derive(Clone, Debug)]
#[cfg_attr(target_os = "macos", allow(dead_code))]
pub struct Serve {
    pub port: u16,
    /// Linux: a socket the server listens on by name, handed over already
    /// open. The sandbox never sees its path, so it can't swap it for
    /// another. The relay inside passes its connections to the port.
    pub listener: Option<std::sync::Arc<std::os::unix::net::UnixListener>>,
}

/// Where the relay listens inside the sandbox, for HTTPS_PROXY.
pub const RELAY_ADDR: &str = "127.0.0.1:3128";
#[cfg_attr(target_os = "macos", allow(dead_code))]
const RELAY_BIN: &str = "/run/lovecode-relay";
#[cfg_attr(target_os = "macos", allow(dead_code))]
const RELAY_SOCK: &str = "/run/lovecode-proxy.sock";

/// What new apps run on, already here: `bin/oj`, which runs and checks them
/// without Node, and `node_modules`, the starting app's packages
/// (LOVECODE_KIT_DIR; made by ops/kit.sh). Everyone reads it, nobody writes.
pub fn kit() -> Option<&'static Path> {
    static KIT: LazyLock<Option<std::path::PathBuf>> =
        LazyLock::new(|| std::env::var_os("LOVECODE_KIT_DIR").map(std::path::PathBuf::from).filter(|d| d.join("bin/oj").is_file() && d.join("node_modules").is_dir()).and_then(|d| d.canonicalize().ok()));
    KIT.as_deref()
}

/// A shell command (`sh -c`, so pipes and `&&` work) run in the sandbox,
/// with `root` writable and `cwd` (inside `root`) as the working folder.
pub fn shell(command: &str, root: &Path, cwd: &Path) -> Command {
    shell_in(command, root, cwd, &Extra::default())
}

/// [`shell`] with a repository environment's additions.
pub fn shell_in(command: &str, root: &Path, cwd: &Path, extra: &Extra) -> Command {
    #[cfg(target_os = "macos")]
    return seatbelt::shell_in(command, root, cwd, extra);
    #[cfg(not(target_os = "macos"))]
    bwrap_in(command, root, cwd, extra)
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
fn bwrap_in(command: &str, root: &Path, cwd: &Path, extra: &Extra) -> Command {
    let root = root.to_string_lossy().into_owned();
    let cwd = cwd.to_string_lossy().into_owned();
    let mut cmd = Command::new(BWRAP);
    cmd.args(base_args());
    for p in &extra.read {
        cmd.arg("--ro-bind-try").arg(p).arg(p);
    }
    let mut path = String::from("/usr/local/bin:/usr/bin:/bin");
    if let Some(kit) = kit() {
        cmd.arg("--ro-bind-try").arg(kit).arg(kit);
        path = format!("{path}:{}/bin", kit.display());
    }
    // After them: the workspace may stand inside one of these folders.
    cmd.args(["--bind", &root, &root]);
    for p in &extra.locked {
        cmd.arg("--ro-bind-try").arg(p).arg(p);
    }
    cmd.args(["--chdir", &cwd])
        .args(["--setenv", "PATH", &path])
        .args(["--setenv", "HOME", &root])
        .args(["--setenv", "LANG", "C.UTF-8"])
        .args(["--setenv", "TERM", "dumb"])
        .args(["--setenv", "CI", "1"])
        .args(["--setenv", "PYTHONUNBUFFERED", "1"])
        .args(["--setenv", "PYTHONDONTWRITEBYTECODE", "1"])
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
    let mut handed = None;
    // The relays inside, each starting the next: the way out, the way in to
    // an app, and then the command itself.
    let mut relays: Vec<String> = Vec::new();
    if let Ok(exe) = relay_exe() {
        if let Some(sock) = &extra.proxy_socket {
            let proxy = format!("http://{RELAY_ADDR}");
            for k in ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY"] {
                cmd.args(["--setenv", k, &proxy]);
            }
            cmd.args(["--setenv", "NO_PROXY", "localhost,127.0.0.1,::1"]).args(["--setenv", "no_proxy", "localhost,127.0.0.1,::1"]);
            // Node's own fetch reads the proxy only when told to.
            cmd.args(["--setenv", "NODE_USE_ENV_PROXY", "1"]).arg("--bind").arg(sock).arg(RELAY_SOCK);
            relays.extend([RELAY_BIN, crate::env::proxy::RELAY_ARG, RELAY_SOCK].map(str::to_owned));
        }
        if let Some((port, listener)) = extra.serve.as_ref().and_then(|s| Some((s.port, s.listener.clone()?))) {
            use std::os::fd::AsRawFd;
            relays.extend([RELAY_BIN.into(), crate::env::proxy::SERVE_ARG.into(), listener.as_raw_fd().to_string(), port.to_string()]);
            handed = Some(listener);
        }
        if !relays.is_empty() {
            cmd.arg("--ro-bind").arg(exe).arg(RELAY_BIN);
        }
    }
    cmd.arg("--").args(relays).args(["/bin/sh", "-c", script]).arg(command);
    // The task's CPU, memory and process caps: a host shell joins the
    // task's cgroup, then becomes the sandbox, so everything inside is
    // counted there.
    if let Some(cgroup) = super::limits::cgroup_for(Path::new(&root), extra.machine.as_deref()) {
        let args: Vec<std::ffi::OsString> = cmd.as_std().get_args().map(|a| a.to_owned()).collect();
        let mut joined = Command::new("/bin/sh");
        joined.arg("-c").arg(super::limits::JOIN).arg(cgroup).arg(BWRAP).args(args);
        cmd = joined;
    }
    if let Some(listener) = handed {
        hand_over(&mut cmd, listener);
    }
    cmd
}

/// Leaves an open socket open in the command (they close on exec otherwise).
pub(crate) fn hand_over(cmd: &mut Command, listener: std::sync::Arc<std::os::unix::net::UnixListener>) {
    use std::os::fd::AsRawFd;
    // SAFETY: only fcntl, which is safe between fork and exec; the closure
    // keeps the socket open until then.
    unsafe {
        cmd.pre_exec(move || match libc::fcntl(listener.as_raw_fd(), libc::F_SETFD, 0) {
            -1 => Err(std::io::Error::last_os_error()),
            _ => Ok(()),
        });
    }
}

/// The binary that serves as the relay: this one.
#[cfg(not(test))]
fn relay_exe() -> std::io::Result<std::path::PathBuf> {
    std::env::current_exe()
}

/// A test isn't the server, so it uses the one `cargo build` put above it.
#[cfg(test)]
fn relay_exe() -> std::io::Result<std::path::PathBuf> {
    built_server().ok_or_else(|| std::io::Error::other("run `cargo build` first: this test needs the server's binary"))
}

#[cfg(test)]
pub(crate) fn built_server() -> Option<std::path::PathBuf> {
    std::env::current_exe().ok()?.ancestors().skip(1).map(|d| d.join("server")).find(|p| p.is_file())
}

/// Whether a test can run an app in the sandbox: on Linux that takes the relay.
#[cfg(test)]
pub(crate) fn can_run_apps() -> bool {
    available() && (!cfg!(target_os = "linux") || built_server().is_some())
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

/// macOS: `sandbox-exec` with a profile that starts from nothing allowed.
/// A command can write only to its workspace and a temporary folder of its
/// own, can't read anything in people's home folders but the workspace and
/// the language toolchains, and has no network, this Mac's own ports
/// included (the API and the database listen there).
#[cfg(target_os = "macos")]
mod seatbelt {
    use super::*;
    use std::path::PathBuf;

    const EXEC: &str = "/usr/bin/sandbox-exec";

    /// Toolchains people install in their home folder: read, never written.
    const TOOLCHAINS: &[&str] = &[
        ".cargo/bin", ".cargo/registry", ".cargo/git", ".rustup", ".nvm/versions", ".bun/bin", ".bun/install", ".deno/bin", ".volta", ".pyenv",
        ".rbenv", ".sdkman/candidates", ".local/share/uv", ".local/share/mise", ".local/bin", ".asdf", "go", "Library/pnpm",
    ];

    const BASE: &str = r#"(version 1)
(deny default)
(allow process-exec process-fork)
(allow signal process-info* (target same-sandbox))
(allow sysctl-read)
(allow ipc-posix-sem)
(allow iokit-open (iokit-registry-entry-class "RootDomainUserClient"))
(allow mach-lookup
  (global-name "com.apple.system.opendirectoryd.libinfo")
  (global-name "com.apple.PowerManagement.control")
  (global-name "com.apple.logd")
  (global-name "com.apple.system.notification_center"))
(allow file-read-metadata)
(allow file-read* (require-not (require-any (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var"))))
(allow file-read* (subpath "/private/var/db/timezone") (subpath "/private/var/select") (literal "/private/var/db/xcode_select_link"))
(allow file-read* file-write-data (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (subpath "/dev/fd"))
(allow file-ioctl (literal "/dev/null") (literal "/dev/tty"))
(allow pseudo-tty)
(allow file-read* file-write* file-ioctl (literal "/dev/ptmx") (regex #"^/dev/ttys[0-9]+$"))
"#;

    /// Internet and local ports, for `LOVECODE_SANDBOX_NET=on`.
    const NET: &str = r#"(allow network-outbound network-inbound network-bind)
(allow ipc-posix-shm-read-data (ipc-posix-name "apple.shm.notification_center"))
(allow system-socket)
(allow mach-lookup
  (global-name "com.apple.dnssd.service")
  (global-name "com.apple.trustd")
  (global-name "com.apple.TrustEvaluationAgent")
  (global-name "com.apple.trustd.agent")
  (global-name "com.apple.SystemConfiguration.configd")
  (global-name "com.apple.SystemConfiguration.DNSConfiguration"))
"#;

    /// The ports of this server and its database, which stay closed.
    pub(super) fn own_ports(database: Option<&str>, bind: Option<&str>) -> Vec<u16> {
        let mut ports = vec![database.and_then(|u| url::Url::parse(u).ok()).and_then(|u| u.port()).unwrap_or(5432)];
        ports.push(bind.and_then(|b| b.rsplit(':').next()?.parse().ok()).unwrap_or(8080));
        ports
    }

    /// The rules that open the network, but for this server's own ports.
    fn net_rules() -> String {
        let (db, bind) = (std::env::var("DATABASE_URL").ok(), std::env::var("LOVECODE_API_BIND").ok());
        let ports = own_ports(db.as_deref(), bind.as_deref());
        let mut rules = NET.to_owned();
        for port in &ports {
            rules.push_str(&format!("(deny network-outbound (remote ip \"localhost:{port}\"))\n"));
        }
        // The database also listens on a socket file.
        rules.push_str("(deny network-outbound (regex #\"/\\.s\\.PGSQL\\.\"))\n");
        rules
    }

    fn real(p: &Path) -> PathBuf {
        p.canonicalize().unwrap_or_else(|_| p.to_path_buf())
    }

    fn home() -> Option<PathBuf> {
        std::env::var_os("HOME").map(PathBuf::from).filter(|h| h.is_absolute())
    }

    pub fn probe() -> std::process::Command {
        let mut c = std::process::Command::new(EXEC);
        c.args(["-p", BASE, "/usr/bin/true"]);
        c
    }

    /// The server's own PATH, without what the profile keeps out.
    fn path(home: Option<&Path>) -> String {
        let mut dirs: Vec<String> = vec!["/opt/homebrew/bin".into(), "/usr/local/bin".into()];
        for d in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
            let ok = match home.and_then(|h| d.strip_prefix(h).ok()) {
                Some(rel) => TOOLCHAINS.iter().any(|t| rel.starts_with(t)),
                None => d.is_absolute() && !d.starts_with("/Users"),
            };
            let d = d.to_string_lossy().into_owned();
            if ok && !dirs.contains(&d) {
                dirs.push(d);
            }
        }
        for d in ["/usr/bin", "/bin", "/usr/sbin", "/sbin"] {
            if !dirs.iter().any(|x| x == d) {
                dirs.push(d.into());
            }
        }
        dirs.join(":")
    }

    pub fn shell_in(command: &str, root: &Path, cwd: &Path, extra: &Extra) -> Command {
        let (root, cwd, home) = (real(root), real(cwd), home());
        // One temporary folder per workspace, next to the system's others.
        let tmp = {
            use sha2::Digest;
            let id: String = sha2::Sha256::digest(root.to_string_lossy().as_bytes()).iter().take(8).map(|b| format!("{b:02x}")).collect();
            let dir = std::env::temp_dir().join(format!("lovecode-{id}"));
            std::fs::create_dir_all(&dir).ok();
            real(&dir)
        };

        let mut profile = BASE.to_owned();
        let mut params: Vec<(String, PathBuf)> = vec![("ROOT".into(), root.clone()), ("TMP".into(), tmp.clone())];
        profile.push_str("(allow file-read* file-write* (subpath (param \"ROOT\")) (subpath (param \"TMP\")))\n");
        if let Some(h) = &home {
            for (i, t) in TOOLCHAINS.iter().enumerate() {
                let dir = h.join(t);
                if dir.exists() {
                    params.push((format!("TOOL{i}"), real(&dir)));
                    profile.push_str(&format!("(allow file-read* (subpath (param \"TOOL{i}\")))\n"));
                }
            }
        }
        for (i, p) in extra.read.iter().enumerate() {
            params.push((format!("READ{i}"), real(p)));
            profile.push_str(&format!("(allow file-read* (subpath (param \"READ{i}\")))\n"));
        }
        if let Some(kit) = super::kit() {
            params.push(("KIT".into(), kit.to_path_buf()));
            profile.push_str("(allow file-read* (subpath (param \"KIT\")))\n");
        }
        for (i, p) in extra.locked.iter().enumerate() {
            params.push((format!("LOCKED{i}"), real(p)));
            profile.push_str(&format!("(deny file-write* (subpath (param \"LOCKED{i}\")))\n"));
        }
        if let Some(cache) = &extra.cache {
            params.push(("CACHE".into(), real(cache)));
            let how = if extra.cache_writable { "file-read* file-write*" } else { "file-read*" };
            profile.push_str(&format!("(allow {how} (subpath (param \"CACHE\")))\n"));
        }
        // Setup keeps to its own list of hosts.
        let open = network() && extra.proxy_socket.is_none();
        if open {
            profile.push_str(&net_rules());
        }
        if extra.serve.is_some() {
            // How a dev server hears that a file changed.
            profile.push_str("(allow mach-lookup (global-name \"com.apple.FSEvents\"))\n");
        }
        if let (false, Some(serve)) = (open, &extra.serve) {
            // Its own port, and nothing else on this Mac. An app also calls
            // itself (a dev server's pages asking its own API). Its tools
            // also listen on a free port the system picks; the app still calls
            // nothing but its own port.
            let p = serve.port;
            profile.push_str(&format!(
                "(allow network-bind network-inbound (local ip \"localhost:{p}\"))\n(allow network-outbound (remote ip \"localhost:{p}\"))\n(allow network-bind network-inbound (local ip \"*:*\"))\n(allow system-socket)\n"
            ));
        }
        let relay = extra.proxy_socket.as_ref().and_then(|s| relay_exe().ok().map(|exe| (real(s), real(&exe))));
        if let Some((sock, exe)) = &relay {
            params.push(("SOCK".into(), sock.clone()));
            params.push(("RELAY".into(), exe.clone()));
            profile.push_str(
                "(allow file-read* (literal (param \"RELAY\")) (literal (param \"SOCK\")))\n\
                 (allow network-outbound (literal (param \"SOCK\")) (remote ip \"localhost:3128\"))\n\
                 (allow network-bind network-inbound (local ip \"localhost:3128\"))\n\
                 (allow system-socket)\n",
            );
        }

        let mut cmd = Command::new(EXEC);
        for (k, v) in &params {
            let mut d = std::ffi::OsString::from(format!("{k}="));
            d.push(v);
            cmd.arg("-D").arg(d);
        }
        cmd.arg("-p").arg(profile);
        if let Some((sock, exe)) = &relay {
            cmd.arg(exe).arg(crate::env::proxy::RELAY_ARG).arg(sock);
        }
        cmd.args(["/bin/sh", "-c"]).arg(command);
        // Homebrew has python3 but no `python`, which is what gets typed.
        let mut dirs = path(home.as_deref());
        if let Some(kit) = super::kit() {
            dirs = format!("{dirs}:{}/bin", kit.display());
        }
        if !std::env::split_paths(&dirs).any(|d| d.join("python").exists()) {
            if let Some(py) = std::env::split_paths(&dirs).map(|d| d.join("python3")).find(|p| p.exists()) {
                let bin = tmp.join("bin");
                if std::fs::create_dir_all(&bin).is_ok() && (bin.join("python").exists() || std::os::unix::fs::symlink(&py, bin.join("python")).is_ok()) {
                    dirs = format!("{dirs}:{}", bin.display());
                }
            }
        }
        cmd.current_dir(&cwd)
            .env_clear()
            .env("PATH", dirs)
            .env("HOME", &root)
            .env("TMPDIR", &tmp)
            .env("LANG", "en_US.UTF-8")
            .env("TERM", "dumb")
            .env("CI", "1")
            // What a script printed is there even when it had to be stopped,
            // and running it leaves no files behind.
            .env("PYTHONUNBUFFERED", "1")
            .env("PYTHONDONTWRITEBYTECODE", "1")
            .env("GIT_TERMINAL_PROMPT", "0");
        if let Some(h) = &home {
            // Rust finds its toolchain and the crates already downloaded.
            if h.join(".rustup").exists() {
                cmd.env("RUSTUP_HOME", h.join(".rustup"));
            }
            if extra.cache.is_none() && !open && h.join(".cargo").exists() {
                cmd.env("CARGO_HOME", h.join(".cargo")).env("CARGO_NET_OFFLINE", "true");
            }
        }
        // Downloads never land in the project: HOME is the project itself.
        let own_cache = tmp.join("cache");
        if open {
            // `pip install` works without a virtual environment, into the
            // task's own folder: the Mac's Python can't be written anyway.
            cmd.env("PYTHONUSERBASE", own_cache.join("python")).env("PIP_BREAK_SYSTEM_PACKAGES", "1").env("PIP_DISABLE_PIP_VERSION_CHECK", "1");
        }
        if let Some(cache) = extra.cache.as_ref().or(Some(&own_cache)).filter(|_| extra.cache.is_some() || open) {
            let cache = real(cache);
            for (k, v) in CACHE_ENV {
                cmd.env(k, v.replacen("/cache", &cache.to_string_lossy(), 1));
            }
        }
        for (k, v) in &extra.env {
            cmd.env(k, v);
        }
        if relay.is_some() {
            let proxy = format!("http://{RELAY_ADDR}");
            for k in ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY"] {
                cmd.env(k, &proxy);
            }
            cmd.env("NO_PROXY", "localhost,127.0.0.1");
        }
        cmd
    }

    #[cfg(test)]
    mod tests {
        use super::super::*;

        /// Run with LOVECODE_SANDBOX_NET=on: packages install, and this
        /// server's port and database can't be reached.
        #[tokio::test]
        async fn with_the_internet_on_the_database_stays_closed() {
            if !available() || !network() {
                eprintln!("LOVECODE_SANDBOX_NET is not on; skipping");
                return;
            }
            let base = std::env::temp_dir().join(format!("sbx-{}", uuid::Uuid::now_v7()));
            let ws = base.join("ws");
            std::fs::create_dir_all(&ws).unwrap();
            let ports = super::own_ports(std::env::var("DATABASE_URL").ok().as_deref(), std::env::var("LOVECODE_API_BIND").ok().as_deref());
            let open = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
            let script = format!(
                "/usr/bin/curl -sS -m 15 -o /dev/null https://example.com && echo net; python -c 'print(1)'; \
                 python3 -m pip install -q iniconfig >/dev/null 2>&1 && python3 -c 'import iniconfig; print(\"pip\")'; \
                 (python3 -m http.server {open} --bind 127.0.0.1 >/dev/null 2>&1 & sleep 1; /usr/bin/curl -sS -m 3 -o /dev/null http://127.0.0.1:{open}/ && echo own; kill $!); \
                 for h in 127.0.0.1 localhost ::1; do for p in {db} {api}; do /usr/bin/nc -z -w 2 $h $p 2>/dev/null && echo reached $h $p; done; done; \
                 /usr/bin/nc -U -w 2 /tmp/.s.PGSQL.{db} </dev/null 2>/dev/null && echo socket; \
                 ls {home} >/dev/null 2>&1 && echo home; ls -A",
                db = ports[0],
                api = ports[1],
                home = std::env::var("HOME").unwrap(),
            );
            let out = shell(&script, &ws, &ws).output().await.unwrap();
            assert_eq!(String::from_utf8_lossy(&out.stdout), "net\n1\npip\nown\n", "{}", String::from_utf8_lossy(&out.stderr));
            std::fs::remove_dir_all(&base).ok();
        }

        #[test]
        fn the_servers_own_ports_stay_closed() {
            assert_eq!(super::own_ports(Some("postgres://u:p@localhost:6543/db"), Some("127.0.0.1:8098")), [6543, 8098]);
            assert_eq!(super::own_ports(None, None), [5432, 8080]);
        }

        #[tokio::test]
        async fn a_command_on_a_mac_stays_in_its_workspace() {
            if !available() {
                eprintln!("sandbox-exec not available; skipping");
                return;
            }
            let base = std::env::temp_dir().join(format!("sbx-{}", uuid::Uuid::now_v7()));
            let (ws, other) = (base.join("ws"), base.join("other"));
            std::fs::create_dir_all(&ws).unwrap();
            std::fs::create_dir_all(&other).unwrap();
            std::fs::write(other.join("secret"), "s3cret").unwrap();
            let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let home = std::env::var("HOME").unwrap();
            let script = format!(
                "echo ok > made.txt && echo wrote; echo t > \"$TMPDIR/t\" && echo tmp; \
                 cat {other}/secret 2>/dev/null; echo x > {other}/new 2>/dev/null; echo x > {home}/.lovecode-escape 2>/dev/null; \
                 ls {home} >/dev/null 2>&1 || echo nohome; test -z \"$DATABASE_URL\" && echo noenv; \
                 /usr/bin/nc -z -w 2 127.0.0.1 {port} 2>/dev/null || echo nolocal; \
                 /usr/bin/curl -sS -m 3 https://example.com >/dev/null 2>&1 || echo nonet; \
                 echo hi | tr a-z A-Z; git --version | cut -c1-3",
                other = other.display(),
                port = port.local_addr().unwrap().port(),
            );
            let out = shell(&script, &ws, &ws).output().await.unwrap();
            let text = String::from_utf8_lossy(&out.stdout).into_owned();
            assert_eq!(text, "wrote\ntmp\nnohome\nnoenv\nnolocal\nnonet\nHI\ngit\n", "{}", String::from_utf8_lossy(&out.stderr));
            assert!(!other.join("new").exists() && !Path::new(&home).join(".lovecode-escape").exists());
            std::fs::remove_dir_all(&base).ok();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Setup's network: the relay inside, the proxy outside. A host off the
    /// list is refused and logged; once the proxy is gone there is no way out.
    #[tokio::test]
    async fn setup_reaches_only_the_proxy() {
        if !available() || built_server().is_none() || !std::path::Path::new("/usr/bin/curl").exists() {
            eprintln!("bwrap, curl or the server binary missing; skipping");
            return;
        }
        let dir = std::env::temp_dir().join(format!("sbx-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let px = crate::env::proxy::Proxy::start(crate::env::proxy::socket_path(&std::env::temp_dir(), uuid::Uuid::now_v7()), vec!["allowed.invalid".into()], tx).unwrap();
        let extra = Extra { env: vec![("MY_SECRET".into(), "s3".into())], cache: None, cache_writable: false, proxy_socket: Some(px.socket.clone()), ..Extra::default() };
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

    /// An app that runs has both ways: people reach it, and it reaches the
    /// internet, never this machine. Its downloads stay out of the person's
    /// files.
    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn an_app_has_a_way_in_and_a_way_out() {
        use std::io::{Read as _, Write as _};
        if !available() || built_server().is_none() || !std::path::Path::new("/usr/bin/curl").exists() {
            eprintln!("bwrap, curl or the server binary missing; skipping");
            return;
        }
        let dir = std::env::temp_dir().join(format!("sbx-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        let inside = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let own = inside.local_addr().unwrap();
        let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
        let px = crate::env::proxy::Proxy::start(crate::env::proxy::socket_path(&std::env::temp_dir(), uuid::Uuid::now_v7()), vec![crate::env::proxy::ANY.into()], tx).unwrap();
        let downloads = crate::env::Downloads::new(None).await.unwrap();
        let at = std::env::temp_dir().join(format!("sv-{}.sock", uuid::Uuid::now_v7().simple()));
        let listener = std::os::unix::net::UnixListener::bind(&at).unwrap();
        let extra = Extra { proxy_socket: Some(px.socket.clone()), cache: Some(downloads.dir()), cache_writable: true, serve: Some(Serve { port: 4173, listener: Some(std::sync::Arc::new(listener)) }), ..Extra::default() };
        let script = format!("curl -s --noproxy '*' -m 5 http://{own}/ ; echo direct=$?; curl -s -m 5 -o /dev/null -w 'proxy=%{{http_code}}\n' --noproxy '' http://{own}/; echo x > $npm_config_cache-x && echo $NODE_USE_ENV_PROXY; echo hello > index.html; exec python3 -m http.server 4173 --bind 127.0.0.1");
        let mut child = shell_in(&script, &dir, &dir, &extra).stdout(Stdio::piped()).kill_on_drop(true).spawn().unwrap();
        drop(extra);
        let page = tokio::task::spawn_blocking(move || {
            for _ in 0..60 {
                std::thread::sleep(std::time::Duration::from_millis(250));
                let Ok(mut c) = std::os::unix::net::UnixStream::connect(&at) else { continue };
                let _ = c.write_all(b"GET /index.html HTTP/1.0\r\n\r\n");
                let mut out = String::new();
                if c.read_to_string(&mut out).is_ok() && out.contains("hello") {
                    return out;
                }
            }
            String::new()
        })
        .await
        .unwrap();
        child.kill().await.unwrap();
        let mut text = String::new();
        tokio::io::AsyncReadExt::read_to_string(&mut child.stdout.take().unwrap(), &mut text).await.unwrap();
        assert!(page.contains("200"), "{page} {text}");
        assert!(text.contains("direct=7") && text.contains("proxy=502") && text.contains("\n1\n"), "{text}");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "only the page is in the person's files");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn sandbox_isolates_files_env_and_network() {
        if !available() {
            eprintln!("bwrap not available; skipping");
            return;
        }
        let dir = std::env::temp_dir().join(format!("sbx-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        // Writes land in the workspace; the server's env and files are hidden;
        // it has no way out unless it is given one.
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
    #[cfg(target_os = "macos")]
    let mut test = Command::from(seatbelt::probe());
    #[cfg(not(target_os = "macos"))]
    let mut test = {
        let mut c = Command::new(BWRAP);
        c.args(base_args()).args(["--", "/usr/bin/true"]);
        c
    };
    test
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .await
        .map(|s| s.success())
        .unwrap_or(false)
}

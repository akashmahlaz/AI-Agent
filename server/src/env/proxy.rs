//! The setup network: an HTTPS-only CONNECT proxy that lets a setup command
//! reach the hosts on its repository's allowlist and nothing else, and the
//! tiny relay that carries it into the sandbox.
//!
//! The sandbox has its own network namespace with only a loopback device,
//! so nothing inside can reach the host's network. For setup, the server
//! listens on a Unix socket that is mounted into the sandbox; the relay
//! (this same binary, started as `__setup-relay` inside the sandbox) listens
//! on 127.0.0.1:3128 and pipes each connection to that socket. Package
//! managers find it through HTTPS_PROXY. When setup ends the socket closes,
//! and agents run in sandboxes that never have it: the network is shut.
//!
//! Only `CONNECT host:443` is accepted, so traffic stays end-to-end TLS and
//! certificates are checked by the tool itself. The host must be on the
//! allowlist and resolve to a public address (never the server's own
//! network). Everything else is refused and logged with its host.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpStream, UnixListener, UnixStream};
use tokio::sync::mpsc;

/// The hidden first argument that starts the relay instead of the server.
pub const RELAY_ARG: &str = "__setup-relay";

/// Hosts a setup asked for, with how many connections each.
#[derive(Debug, Default, Clone)]
pub struct Traffic {
    pub allowed: BTreeMap<String, u32>,
    pub refused: BTreeMap<String, u32>,
}

/// A running proxy for one setup. Dropping it stops listening and removes
/// the socket.
pub struct Proxy {
    pub socket: PathBuf,
    traffic: Arc<Mutex<Traffic>>,
    task: tokio::task::JoinHandle<()>,
}

impl Proxy {
    /// Starts listening at `socket`. Each newly refused host is sent on
    /// `refusals` once, so the log can show it as it happens.
    pub fn start(socket: PathBuf, allowlist: Vec<String>, refusals: mpsc::UnboundedSender<String>) -> std::io::Result<Proxy> {
        let _ = std::fs::remove_file(&socket);
        let listener = UnixListener::bind(&socket)?;
        let traffic = Arc::new(Mutex::new(Traffic::default()));
        let list = Arc::new(allowlist);
        let t = traffic.clone();
        let task = tokio::spawn(async move {
            while let Ok((conn, _)) = listener.accept().await {
                let (list, t, refusals) = (list.clone(), t.clone(), refusals.clone());
                tokio::spawn(async move {
                    let _ = serve(conn, &list, &t, &refusals).await;
                });
            }
        });
        Ok(Proxy { socket, traffic, task })
    }

    pub fn traffic(&self) -> Traffic {
        self.traffic.lock().map(|t| t.clone()).unwrap_or_default()
    }
}

impl Drop for Proxy {
    fn drop(&mut self) {
        self.task.abort();
        let _ = std::fs::remove_file(&self.socket);
    }
}

/// Whether `host` is on the allowlist: an exact entry, or under a
/// `*.example.com` entry (subdomains only).
pub fn allowed(list: &[String], host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    list.iter().any(|e| match e.strip_prefix("*.") {
        Some(base) => host.len() > base.len() + 1 && host.ends_with(base) && host.as_bytes()[host.len() - base.len() - 1] == b'.',
        None => *e == host,
    })
}

fn note(t: &Mutex<Traffic>, host: &str, ok: bool, refusals: &mpsc::UnboundedSender<String>) {
    let Ok(mut t) = t.lock() else { return };
    let map = if ok { &mut t.allowed } else { &mut t.refused };
    let n = map.entry(host.to_owned()).or_insert(0);
    *n += 1;
    if !ok && *n == 1 {
        let _ = refusals.send(host.to_owned());
    }
}

/// Reads the request head; answers one CONNECT.
async fn serve(mut conn: UnixStream, list: &[String], t: &Mutex<Traffic>, refusals: &mpsc::UnboundedSender<String>) -> std::io::Result<()> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    let head_end = loop {
        let n = tokio::time::timeout(Duration::from_secs(10), conn.read(&mut chunk)).await.map_err(|_| std::io::ErrorKind::TimedOut)??;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i + 4;
        }
        if buf.len() > 8192 {
            return conn.write_all(b"HTTP/1.1 431 Request Header Fields Too Large\r\n\r\n").await;
        }
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).into_owned();
    let mut first = head.lines().next().unwrap_or("").split_whitespace();
    let (method, target) = (first.next().unwrap_or(""), first.next().unwrap_or(""));
    let (host, port) = match method {
        "CONNECT" => match target.rsplit_once(':') {
            Some((h, p)) => (h.trim_matches(['[', ']']).to_ascii_lowercase(), p.parse::<u16>().unwrap_or(0)),
            None => (target.to_ascii_lowercase(), 0),
        },
        // Plain HTTP through the proxy: refused, but its host is logged.
        _ => {
            let host = url::Url::parse(target).ok().and_then(|u| u.host_str().map(str::to_owned)).unwrap_or_default();
            if !host.is_empty() {
                note(t, &host, false, refusals);
            }
            return conn.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\nOnly HTTPS is allowed during setup").await;
        }
    };
    if port != 443 || host.is_empty() || !allowed(list, &host) {
        note(t, &host, false, refusals);
        return conn.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n").await;
    }
    // Resolve here, and only ever connect to a public address.
    let addr = match tokio::time::timeout(Duration::from_secs(10), tokio::net::lookup_host((host.as_str(), 443))).await {
        Ok(Ok(addrs)) => addrs.into_iter().find(|a| crate::agent::net_guard::is_public_ip(a.ip())),
        _ => None,
    };
    let Some(addr) = addr else {
        note(t, &host, false, refusals);
        return conn.write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n").await;
    };
    let mut up = match tokio::time::timeout(Duration::from_secs(15), TcpStream::connect(addr)).await {
        Ok(Ok(s)) => s,
        _ => return conn.write_all(b"HTTP/1.1 504 Gateway Timeout\r\nContent-Length: 0\r\n\r\n").await,
    };
    let _ = up.set_nodelay(true);
    note(t, &host, true, refusals);
    conn.write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n").await?;
    if buf.len() > head_end {
        up.write_all(&buf[head_end..]).await?;
    }
    tokio::io::copy_bidirectional(&mut conn, &mut up).await.map(|_| ())
}

/// The relay, inside the sandbox: `__setup-relay <socket> <program> <args…>`.
/// Serves 127.0.0.1:3128 by piping each connection to the socket, runs the
/// program, and exits with its exit code. Plain threads: it holds a few
/// connections for one command and must start instantly.
pub fn relay_main(args: &[String]) -> ! {
    let (Some(sock), Some(program)) = (args.first(), args.get(1)) else {
        eprintln!("relay: missing arguments");
        std::process::exit(2);
    };
    let sock = PathBuf::from(sock);
    let listener = match std::net::TcpListener::bind(crate::agent::sandbox::RELAY_ADDR) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("relay: {e}");
            std::process::exit(2);
        }
    };
    std::thread::spawn(move || {
        for conn in listener.incoming().flatten() {
            let sock = sock.clone();
            std::thread::spawn(move || {
                let Ok(up) = std::os::unix::net::UnixStream::connect(&sock) else { return };
                pipe(conn, up);
            });
        }
    });
    become_of(program, &args[2..])
}

/// Runs the program and exits as it does.
fn become_of(program: &str, args: &[String]) -> ! {
    std::process::exit(match std::process::Command::new(program).args(args).status() {
        Ok(s) => s.code().unwrap_or(1),
        Err(e) => {
            eprintln!("relay: {e}");
            127
        }
    })
}

/// Both ends of a connection the relays carry.
trait End: std::io::Read + std::io::Write + Send + Sized + 'static {
    fn twin(&self) -> std::io::Result<Self>;
    fn done(&self);
}
impl End for std::net::TcpStream {
    fn twin(&self) -> std::io::Result<Self> {
        self.try_clone()
    }
    fn done(&self) {
        let _ = self.shutdown(std::net::Shutdown::Write);
    }
}
impl End for std::os::unix::net::UnixStream {
    fn twin(&self) -> std::io::Result<Self> {
        self.try_clone()
    }
    fn done(&self) {
        let _ = self.shutdown(std::net::Shutdown::Write);
    }
}

fn pipe(mut a: impl End, mut b: impl End) {
    fn copy(from: &mut impl End, to: &mut impl End) {
        let mut buf = [0u8; 16384];
        while let Ok(n) = from.read(&mut buf) {
            if n == 0 || to.write_all(&buf[..n]).is_err() {
                break;
            }
        }
        to.done();
    }
    let (Ok(mut a2), Ok(mut b2)) = (a.twin(), b.twin()) else { return };
    let t = std::thread::spawn(move || copy(&mut a2, &mut b2));
    copy(&mut b, &mut a);
    let _ = t.join();
}

/// The hidden first argument that starts the preview's relay.
pub const SERVE_ARG: &str = "__serve-relay";

/// The preview's relay, inside the sandbox: `__serve-relay <fd> <port>
/// <program> <args…>`. The other way round from setup's: the server opened a
/// socket and handed it in as `fd`; each connection to it goes to the app's
/// port on this sandbox's own loopback.
pub fn serve_main(args: &[String]) -> ! {
    use std::os::fd::FromRawFd;
    let (Some(fd), Some(port), Some(program)) = (args.first().and_then(|a| a.parse::<i32>().ok()), args.get(1).and_then(|a| a.parse::<u16>().ok()), args.get(2)) else {
        eprintln!("relay: missing arguments");
        std::process::exit(2);
    };
    // SAFETY: the server handed this descriptor over for exactly this. The
    // app doesn't get it.
    let listener = unsafe {
        libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC);
        std::os::unix::net::UnixListener::from_raw_fd(fd)
    };
    std::thread::spawn(move || {
        for conn in listener.incoming().flatten() {
            std::thread::spawn(move || {
                let up = std::net::TcpStream::connect(("127.0.0.1", port)).or_else(|_| std::net::TcpStream::connect(("::1", port)));
                let Ok(up) = up else { return };
                let _ = up.set_nodelay(true);
                pipe(conn, up);
            });
        }
    });
    become_of(program, &args[3..])
}

/// A socket path short enough for sun_path (108 bytes).
pub fn socket_path(dir: &Path, id: uuid::Uuid) -> PathBuf {
    dir.join(format!("px-{}.sock", id.simple()))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The preview's way in: connections to the server's socket reach the
    /// app's port through the relay.
    #[tokio::test]
    async fn the_preview_relay_reaches_the_apps_port() {
        let relay = std::env::current_exe().unwrap().parent().unwrap().parent().unwrap().join("server");
        if !relay.exists() {
            eprintln!("the server binary is missing; skipping");
            return;
        }
        let path = socket_path(&std::env::temp_dir(), uuid::Uuid::now_v7());
        let listener = Arc::new(std::os::unix::net::UnixListener::bind(&path).unwrap());
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let mut cmd = tokio::process::Command::new(relay);
        let fd = std::os::fd::AsRawFd::as_raw_fd(&*listener);
        cmd.args([SERVE_ARG, &fd.to_string(), &port.to_string(), "python3", "-m", "http.server", &port.to_string(), "--bind", "127.0.0.1"]).kill_on_drop(true);
        cmd.stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).process_group(0);
        crate::agent::sandbox::hand_over(&mut cmd, listener);
        let mut child = cmd.spawn().unwrap();
        drop(cmd);
        let _group = crate::agent::tools::Group(child.id());
        let mut got = String::new();
        for _ in 0..100 {
            let mut c = UnixStream::connect(&path).await.unwrap();
            let _ = c.write_all(b"GET / HTTP/1.0\r\n\r\n").await;
            got.clear();
            if c.read_to_string(&mut got).await.is_ok() && !got.is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(got.starts_with("HTTP/1.0 200"), "{got}");
        child.kill().await.ok();
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn allowlist_matches_exact_hosts_and_wildcard_subdomains() {
        let list = vec!["registry.npmjs.org".to_owned(), "*.example.com".to_owned()];
        assert!(allowed(&list, "registry.npmjs.org"));
        assert!(allowed(&list, "Registry.NPMJS.org."));
        assert!(allowed(&list, "a.example.com") && allowed(&list, "a.b.example.com"));
        assert!(!allowed(&list, "example.com"));
        assert!(!allowed(&list, "badexample.com"));
        assert!(!allowed(&list, "npmjs.org"));
    }

    #[tokio::test]
    async fn proxy_refuses_hosts_off_the_list_and_plain_http() {
        let dir = std::env::temp_dir();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let p = Proxy::start(socket_path(&dir, uuid::Uuid::now_v7()), vec!["allowed.example".into()], tx).unwrap();
        for req in ["CONNECT evil.example:443 HTTP/1.1\r\n\r\n", "CONNECT allowed.example:80 HTTP/1.1\r\n\r\n", "GET http://plain.example/ HTTP/1.1\r\n\r\n"] {
            let mut c = UnixStream::connect(&p.socket).await.unwrap();
            c.write_all(req.as_bytes()).await.unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).await.unwrap();
            assert!(out.starts_with("HTTP/1.1 403"), "{out}");
        }
        let t = p.traffic();
        assert_eq!(t.refused.keys().cloned().collect::<Vec<_>>(), vec!["allowed.example", "evil.example", "plain.example"]);
        assert!(t.allowed.is_empty());
        assert_eq!(rx.recv().await.unwrap(), "evil.example");
    }
}

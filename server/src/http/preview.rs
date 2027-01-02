//! The running app beside the chat: start it, stop it, read its output, and
//! pass people's requests to it.
//!
//! An app runs code nobody here wrote, so it never shares this site's
//! address, where it could read a person's sign-in. Each preview has a host
//! of its own, `p-<token>.<domain>`; the token is random, made anew on each
//! start, and is what lets someone in (like a private link), since the app's
//! own cookies and requests can't carry this site's sign-in.
//!
//! The domain is LOVECODE_PREVIEW_DOMAIN, with a wildcard DNS record and
//! certificate, best a different one from the site's. On a developer's
//! machine it is `localhost`, whose subdomains browsers send here already.

use std::sync::Arc;

use axum::{
    Json, Router,
    body::Body,
    extract::{Path, Query, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, Uri, header},
    middleware::Next,
    response::{IntoResponse, Response},
    routing::get,
};
use hyper_util::rt::TokioIo;
use serde_json::{Value, json};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, TaskAccess},
    page_watch,
    uses::{self, Use},
};
use crate::{
    agent::{
        preview::{self, Launch, Preview, State as Now},
        sandbox,
    },
    config::Config,
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new().route("/agent/conversations/{id}/preview", get(show).post(start).delete(stop))
}

// ---------- the address ----------

/// Where previews live: the domain, and whether it is this machine's own.
#[derive(Clone)]
pub struct Site {
    domain: Option<Arc<str>>,
    local: bool,
    https: bool,
    /// This site, the only one that may show a preview in a frame.
    app: Arc<str>,
}

impl Site {
    pub fn new(config: &Config) -> Site {
        Site::of(std::env::var("LOVECODE_PREVIEW_DOMAIN").ok(), &config.web_origin)
    }

    fn of(domain: Option<String>, web_origin: &str) -> Site {
        let set = domain.map(|d| d.trim().trim_matches('.').to_ascii_lowercase()).filter(|d| !d.is_empty());
        let here = url::Url::parse(web_origin).ok().and_then(|u| u.host_str().map(|h| matches!(h, "localhost" | "127.0.0.1"))).unwrap_or(false);
        let local = set.is_none() && here;
        Site { domain: set.or(local.then(|| "localhost".to_owned())).map(Into::into), local, https: web_origin.starts_with("https://"), app: web_origin.into() }
    }

    /// The preview a host names.
    fn token<'a>(&self, host: &'a str) -> Option<&'a str> {
        let name = host.rsplit_once(':').filter(|(_, p)| p.bytes().all(|b| b.is_ascii_digit())).map_or(host, |(h, _)| h);
        let token = name.strip_suffix(self.domain.as_deref()?)?.strip_suffix('.')?.strip_prefix("p-")?;
        (token.len() == 40 && token.bytes().all(|b| b.is_ascii_hexdigit())).then_some(token)
    }

    /// Its address, for someone who reached this server as `host`.
    fn url(&self, token: &str, host: Option<&str>) -> Option<String> {
        let domain = self.domain.as_deref()?;
        let port = host.filter(|_| self.local).and_then(|h| h.rsplit_once(':')).map(|(_, p)| format!(":{p}")).unwrap_or_default();
        Some(format!("{}://p-{token}.{domain}{port}/", if self.https { "https" } else { "http" }))
    }
}

/// Requests for a preview's host go to its app; the rest go on.
pub async fn by_host(State(site): State<Site>, req: Request, next: Next) -> Response {
    // HTTP/2 names the host in the address instead of the header.
    let host = req.uri().host().or_else(|| req.headers().get(header::HOST).and_then(|h| h.to_str().ok())).unwrap_or("");
    let Some(token) = site.token(host).map(str::to_owned) else { return next.run(req).await };
    match preview::at(&token).filter(|p| p.state() == Now::Running) {
        Some(p) => match page_watch::ours(&p, req).await {
            Ok(r) => r,
            Err(req) => pass(&site, p, req).await,
        },
        None => note(StatusCode::NOT_FOUND, "This preview isn’t running", "Open its task and start the preview again."),
    }
}

/// A small page of our own, on the preview's address.
pub(super) fn note(status: StatusCode, title: &str, text: &str) -> Response {
    let html = format!(
        "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><meta name=color-scheme content='light dark'><title>{title}</title>\
         <body style='font:15px/1.5 system-ui;display:grid;place-content:center;min-height:90vh;text-align:center;margin:0'><b>{title}</b><span>{text}</span>"
    );
    (status, [(header::CONTENT_TYPE, "text/html; charset=utf-8"), (header::CACHE_CONTROL, "no-store")], html).into_response()
}

/// Passes one request to the app and its answer back, live connections
/// (a dev server's reloads) included.
async fn pass(site: &Site, p: Arc<Preview>, mut req: Request) -> Response {
    p.touch();
    let Ok(io) = p.connect().await else {
        return note(StatusCode::BAD_GATEWAY, "The app isn’t answering", "It may be starting again. Reload in a moment.");
    };
    let Ok((mut to, conn)) = hyper::client::conn::http1::handshake::<_, Body>(TokioIo::new(io)).await else {
        return note(StatusCode::BAD_GATEWAY, "The app isn’t answering", "It may be starting again. Reload in a moment.");
    };
    tokio::spawn(conn.with_upgrades());

    let live = req.headers().contains_key(header::UPGRADE);
    let ours = live.then(|| hyper::upgrade::on(&mut req));
    let (mut parts, body) = req.into_parts();
    let path = parts.uri.path_and_query().map_or("/", |p| p.as_str()).to_owned();
    let Ok(uri) = path.parse::<Uri>() else { return StatusCode::BAD_REQUEST.into_response() };
    parts.uri = uri;
    parts.version = axum::http::Version::HTTP_11;
    // Dev servers answer only to the address they were started on.
    let local = HeaderValue::from_static("localhost");
    parts.headers.insert(header::HOST, local);
    if parts.headers.contains_key(header::ORIGIN) {
        parts.headers.insert(header::ORIGIN, HeaderValue::from_static("http://localhost"));
    }
    // Who is looking is nobody's business in there, and a dev server that
    // answers only this machine would refuse them.
    for name in ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port", "x-real-ip", "cf-connecting-ip", "true-client-ip"] {
        parts.headers.remove(name);
    }
    hop_by_hop(&mut parts.headers, live);
    let (method, page) = (parts.method.clone(), page_watch::is_page(&parts.method, &parts.headers));
    if page {
        // Our script goes into it, which needs it as it is.
        parts.headers.remove(header::ACCEPT_ENCODING);
    }
    let Ok(mut res) = to.send_request(Request::from_parts(parts, body)).await else {
        return note(StatusCode::BAD_GATEWAY, "The app isn’t answering", "It may be starting again. Reload in a moment.");
    };

    let switched = res.status() == StatusCode::SWITCHING_PROTOCOLS;
    if let (true, Some(ours)) = (switched, ours) {
        let theirs = hyper::upgrade::on(&mut res);
        let visit = p.visit();
        tokio::spawn(async move {
            let _visit = visit;
            if let (Ok(a), Ok(b)) = tokio::join!(ours, theirs) {
                let _ = tokio::io::copy_bidirectional(&mut TokioIo::new(a), &mut TokioIo::new(b)).await;
            }
        });
    }
    let (mut parts, body) = res.into_parts();
    hop_by_hop(&mut parts.headers, switched);
    ours_to_say(site, &mut parts.headers, p.launch.plain);
    page_watch::answered(&p, &method, &path, parts.status);
    let body = Body::new(body);
    let body = if page { page_watch::watched(&mut parts.headers, body) } else { body };
    Response::from_parts(parts, body)
}

/// Headers that belong to one connection, not to the message.
fn hop_by_hop(h: &mut HeaderMap, keep_upgrade: bool) {
    if !keep_upgrade {
        h.remove(header::CONNECTION);
        h.remove(header::UPGRADE);
    }
    for n in ["keep-alive", "proxy-connection", "transfer-encoding", "te", "trailer"] {
        h.remove(n);
    }
}

/// What the app may not decide on this address: who frames it, and cookies
/// for the hosts next to it.
fn ours_to_say(site: &Site, h: &mut HeaderMap, plain: bool) {
    h.remove(header::X_FRAME_OPTIONS);
    let policies: Vec<String> = h
        .get_all(header::CONTENT_SECURITY_POLICY)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .map(|v| v.split(';').map(str::trim).filter(|d| !d.is_empty() && !d.to_ascii_lowercase().starts_with("frame-ancestors")).collect::<Vec<_>>().join("; "))
        .filter(|v| !v.is_empty())
        .chain([format!("frame-ancestors {}", site.app)])
        .collect();
    h.remove(header::CONTENT_SECURITY_POLICY);
    for v in policies.iter().filter_map(|v| HeaderValue::from_str(v).ok()) {
        h.append(header::CONTENT_SECURITY_POLICY, v);
    }
    let cookies: Vec<HeaderValue> = h
        .get_all(header::SET_COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .map(|v| v.split(';').filter(|a| !a.trim().to_ascii_lowercase().starts_with("domain")).collect::<Vec<_>>().join(";"))
        .filter_map(|v| HeaderValue::from_str(&v).ok())
        .collect();
    h.remove(header::SET_COOKIE);
    for v in cookies {
        h.append(header::SET_COOKIE, v);
    }
    h.insert("x-robots-tag", HeaderValue::from_static("noindex"));
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("same-origin"));
    if plain {
        // No dev server says when a file changed.
        h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
}

// ---------- the task's preview ----------

async fn answer(state: &AppState, headers: &HeaderMap, id: Uuid, can_start: bool) -> AppResult<Json<Value>> {
    let site = Site::new(&state.config);
    let host = headers.get(header::HOST).and_then(|h| h.to_str().ok());
    if let Some(p) = preview::of(id) {
        let now = p.state();
        let error = match &now {
            Now::Failed(why) => Some(why.clone()),
            _ => None,
        };
        return Ok(Json(json!({
            "state": now.key(),
            "url": (now == Now::Running).then(|| site.url(&p.token, host)).flatten(),
            "command": shown(&p.launch),
            "plain": p.launch.plain,
            "error": error,
            "log": p.lines(200),
            "wrong": p.faults(),
            "found": true,
            "canStart": can_start,
        })));
    }
    // Not started: whether there is anything to start.
    let owner: Uuid = sqlx::query_scalar("select user_id from conversations where id = $1").bind(id).fetch_one(&state.db).await?;
    let root = super::agent::workspace_path_for(state, &owner, &id, None)?;
    let launch = match preview::saved(&state.db, id).await.map_err(internal)? {
        Some(l) if root.join(&l.dir).is_dir() => Some(l),
        _ => tokio::task::spawn_blocking(move || preview::detect(&root)).await.map_err(internal)?,
    };
    Ok(Json(json!({
        "state": "off",
        "url": null,
        "command": launch.as_ref().map(shown),
        "plain": launch.as_ref().is_some_and(|l| l.plain),
        "error": null,
        "log": [],
        "wrong": [],
        "found": launch.is_some() && sandbox::available() && site.domain.is_some(),
        "canStart": can_start,
    })))
}

fn internal(e: impl std::fmt::Display) -> AppError {
    AppError::Internal(e.to_string())
}

fn shown(l: &Launch) -> String {
    l.command.trim_start_matches("exec ").to_owned()
}

/// GET /agent/conversations/{id}/preview
pub async fn show(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    perm::task(&state, &auth, id, TaskAccess::Read).await?;
    let edit = perm::task(&state, &auth, id, TaskAccess::Edit).await.is_ok();
    answer(&state, &headers, id, edit).await
}

#[derive(serde::Deserialize)]
pub struct Ask {
    /// Also when it already runs.
    #[serde(default)]
    again: bool,
}

/// POST /agent/conversations/{id}/preview: starts it; `?again=true` starts
/// it afresh.
pub async fn start(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Query(ask): Query<Ask>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let task = perm::task(&state, &auth, id, TaskAccess::Edit).await?;
    if !ask.again && preview::of(id).is_some_and(|p| p.state().live()) {
        return answer(&state, &headers, id, true).await;
    }
    if Site::new(&state.config).domain.is_none() {
        return Err(AppError::BadRequest("Previews need a web address of their own on this server (LOVECODE_PREVIEW_DOMAIN).".into()));
    }
    let root = super::agent::workspace_path_for(&state, &task.owner_id, &id, None)?;
    crate::agent::task_files::ensure(&state.db, id, &root).await.map_err(internal)?;
    let root = root.canonicalize().map_err(|_| AppError::BadRequest("The task’s files aren’t on the server any more. Send it a message to bring them back.".into()))?;
    let launch = match preview::saved(&state.db, id).await.map_err(internal)? {
        Some(l) if root.join(&l.dir).is_dir() => Some(l),
        _ => {
            let root = root.clone();
            tokio::task::spawn_blocking(move || preview::detect(&root)).await.map_err(internal)?
        }
    };
    let launch = launch.ok_or_else(|| AppError::BadRequest("There is nothing to show yet. Ask the agent to build a page first.".into()))?;
    // Links in the workspace must not lead the app's folder out of it.
    let inside = root.join(&launch.dir).canonicalize().is_ok_and(|d| d.starts_with(&root));
    if !inside {
        return Err(AppError::BadRequest("The app’s folder isn’t in this task.".into()));
    }
    run(&state, &task.member, auth.user_id, task.owner_id, id, task.repo.as_deref(), root, launch).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "task.preview_started").workspace(task.workspace_id).target("task", id, None).req(&headers)).await?;
    answer(&state, &headers, id, true).await
}

/// Starts a task's app with what its agents get.
#[allow(clippy::too_many_arguments)]
async fn run(state: &AppState, member: &perm::Member, who: Uuid, owner: Uuid, id: Uuid, repo: Option<&str>, root: std::path::PathBuf, launch: Launch) -> AppResult<()> {
    let ws = member.workspace_id;
    let policy = super::policy::install_hosts(state, member).await?;
    let hosts = preview::install_hosts(&state.db, ws, repo, policy.as_deref()).await.map_err(internal)?;
    let extra = match repo {
        Some(repo) => {
            let recipe = crate::env::recipe(&state.db, ws, repo).await.map_err(internal)?;
            let (cache, machine) = recipe.as_ref().map_or((false, None), |r| (r.cache_enabled, Some(r.machine_size.as_str())));
            crate::env::setup::agent_extra(&state.db, ws, &repo.to_ascii_lowercase(), cache, machine).await
        }
        None => crate::env::setup::task_extra(&state.db, ws, id).await,
    }
    .map_err(internal)?;
    uses::note(&state.db, Use { workspace: ws, kind: uses::Kind::Preview, task: Some(id), deploy: None, user: Some(who), repo }, &extra.env).await.map_err(internal)?;
    preview::start(preview::Start { task: id, user: owner, root, launch, extra, hosts }).map_err(|e| AppError::BadRequest(e.to_string()))?;
    Ok(())
}

/// DELETE /agent/conversations/{id}/preview
pub async fn stop(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    perm::task(&state, &auth, id, TaskAccess::Edit).await?;
    preview::stop(id);
    answer(&state, &headers, id, true).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_host_names_its_preview() {
        let t = "0123456789abcdef0123456789abcdef01234567";
        let local = Site::of(None, "http://localhost:3000");
        assert_eq!(local.token(&format!("p-{t}.localhost:8080")), Some(t));
        assert_eq!(local.url(t, Some("127.0.0.1:8080")).unwrap(), format!("http://p-{t}.localhost:8080/"));
        for no in ["localhost:8080", "127.0.0.1:8080", "p-short.localhost", &format!("p-{t}.evil.com"), &format!("{t}.localhost"), &format!("p-{t}localhost")] {
            assert_eq!(local.token(no), None, "{no}");
        }
        let site = Site::of(Some("Preview.example.net".into()), "https://app.example.com");
        assert_eq!(site.token(&format!("p-{t}.preview.example.net")), Some(t));
        assert_eq!(site.url(t, Some("app.example.com:8080")).unwrap(), format!("https://p-{t}.preview.example.net/"));
        // A public site without its own preview address has no previews.
        assert!(Site::of(None, "https://app.example.com").domain.is_none());
    }

    #[test]
    fn the_app_decides_neither_its_frame_nor_neighbours_cookies() {
        let mut h = HeaderMap::new();
        h.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
        h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'self'; frame-ancestors 'none'"));
        h.append(header::SET_COOKIE, HeaderValue::from_static("a=1; Domain=localhost; Path=/"));
        h.append(header::SET_COOKIE, HeaderValue::from_static("b=2"));
        ours_to_say(&Site::of(None, "http://localhost:3000"), &mut h, true);
        assert!(h.get(header::X_FRAME_OPTIONS).is_none());
        let all = |n: header::HeaderName| h.get_all(n).iter().map(|v| v.to_str().unwrap().to_owned()).collect::<Vec<_>>();
        assert_eq!(all(header::CONTENT_SECURITY_POLICY), ["default-src 'self'", "frame-ancestors http://localhost:3000"]);
        assert_eq!(all(header::SET_COOKIE), ["a=1; Path=/", "b=2"]);
    }

    /// A request on a preview's host reaches the app, not this site; and a
    /// live connection passes both ways.
    #[tokio::test]
    async fn requests_and_live_connections_reach_the_app() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        if !sandbox::can_run_apps() {
            eprintln!("no sandbox; skipping");
            return;
        }
        let dir = std::env::temp_dir().join(format!("pv-{}", Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("app.py"),
            r#"
import os, socket, threading
s = socket.create_server(("127.0.0.1", int(os.environ["PORT"])))
def one(c):
    d = b""
    while b"\r\n\r\n" not in d:
        b = c.recv(4096)
        if not b: return
        d += b
    if b"pgrade: echo" in d:
        c.sendall(b"HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: echo\r\n\r\n")
        while (b := c.recv(4096)): c.sendall(b.upper())
    else:
        head = d.split(b"\r\n\r\n")[0]
        c.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: %d\r\n\r\n" % len(head) + head)
    c.close()
while True: threading.Thread(target=one, args=(s.accept()[0],), daemon=True).start()
"#,
        )
        .unwrap();
        let launch = Launch { command: "exec python3 app.py".into(), dir: String::new(), plain: false };
        let p = preview::start(preview::Start { task: Uuid::now_v7(), user: Uuid::now_v7(), root: dir.canonicalize().unwrap(), launch, extra: Default::default(), hosts: vec![] }).unwrap();
        assert_eq!(p.settled(std::time::Duration::from_secs(30)).await, Now::Running, "{:?}", p.lines(50));

        let app = Router::new().route("/a", get(|| async { "this site" })).layer(axum::middleware::from_fn_with_state(Site::of(None, "http://localhost:3000"), by_host));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await });
        let ask = |host: String, path: &'static str, more: &'static str| async move {
            let mut c = tokio::net::TcpStream::connect(addr).await.unwrap();
            c.write_all(format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nOrigin: http://{host}\r\n{more}\r\n").as_bytes()).await.unwrap();
            c
        };
        let own = format!("p-{}.localhost:{}", p.token, addr.port());
        let mut out = String::new();
        ask(own.clone(), "/x?y=1", "Connection: close\r\n").await.read_to_string(&mut out).await.unwrap();
        assert!(out.contains("GET /x?y=1 HTTP/1.1") && out.contains("host: localhost\r\n") && out.ends_with("origin: http://localhost"), "{out}");
        assert!(out.contains("frame-ancestors http://localhost:3000"), "{out}");
        out.clear();
        ask("localhost".into(), "/a", "Connection: close\r\n").await.read_to_string(&mut out).await.unwrap();
        assert!(out.ends_with("this site"), "{out}");
        out.clear();
        ask(format!("p-{}.localhost", "0".repeat(40)), "/a", "Connection: close\r\n").await.read_to_string(&mut out).await.unwrap();
        assert!(out.starts_with("HTTP/1.1 404") && !out.contains("this site"), "{out}");

        // The open page tells what broke, on the preview's own address.
        out.clear();
        ask(own.clone(), "/__lovecode/watch.js", "Connection: close\r\n").await.read_to_string(&mut out).await.unwrap();
        assert!(out.contains("text/javascript") && out.contains("__lovecodeWatch"), "{out}");
        let said = r#"{"items":[{"kind":"open","page":"/"},{"kind":"error","text":"TypeError: cart is undefined","page":"/","early":true},{"kind":"odd","text":"x"}]}"#;
        let mut c = tokio::net::TcpStream::connect(addr).await.unwrap();
        c.write_all(format!("POST /__lovecode/seen HTTP/1.1\r\nHost: {own}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{said}", said.len()).as_bytes()).await.unwrap();
        out.clear();
        c.read_to_string(&mut out).await.unwrap();
        assert!(out.starts_with("HTTP/1.1 204"), "{out}");
        assert_eq!(p.faults(), ["Error on /: TypeError: cart is undefined"]);

        let mut c = ask(own, "/live", "Connection: Upgrade\r\nUpgrade: echo\r\n").await;
        let mut buf = vec![0u8; 4096];
        let n = c.read(&mut buf).await.unwrap();
        assert!(String::from_utf8_lossy(&buf[..n]).starts_with("HTTP/1.1 101"), "{}", String::from_utf8_lossy(&buf[..n]));
        c.write_all(b"hello").await.unwrap();
        let n = c.read(&mut buf).await.unwrap();
        assert_eq!(&buf[..n], b"HELLO");
        preview::stop(p.task);
        std::fs::remove_dir_all(dir).ok();
    }
}

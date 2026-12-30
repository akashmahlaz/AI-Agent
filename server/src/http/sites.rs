//! Published sites on lovecode's own hosting (agent/hosts/ours.rs puts them
//! there): `<address>.<LOVECODE_SITES_DOMAIN>` and people's own domains.
//!
//!   GET /sites/tls?domain=    200 when a certificate should be made for it:
//!                             what a proxy asks first (Caddy's on-demand TLS)
//!
//! Requests for a site never reach the app, and the app's address never
//! serves a site.

use axum::{
    body::Body,
    extract::{Query, Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, header, request::Parts},
    middleware::Next,
    response::{IntoResponse, Response},
};
use sqlx::Row;
use uuid::Uuid;

use super::preview::note;
use crate::{
    agent::hosts::{domains, ours},
    state::AppState,
};

/// Visitors never use up the database connections the app works with.
static READS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(6);

struct Site {
    deploy: Option<Uuid>,
    single_page: bool,
}

async fn find(state: &AppState, host: &str) -> sqlx::Result<Option<Site>> {
    let row = match ours::place().and_then(|p| p.address(host)) {
        Some(a) => sqlx::query("select deploy_id, single_page from sites where address = $1").bind(a).fetch_optional(&state.db).await?,
        None => {
            sqlx::query("select s.deploy_id, s.single_page from project_domains d join sites s on s.project_id = d.project_id where d.name = $1 and d.host = 'lovecode' and d.state = 'live'")
                .bind(host)
                .fetch_optional(&state.db)
                .await?
        }
    };
    Ok(row.map(|r| Site { deploy: r.get("deploy_id"), single_page: r.get("single_page") }))
}

fn bare(host: &str) -> String {
    let h = host.rsplit_once(':').filter(|(_, p)| p.bytes().all(|b| b.is_ascii_digit())).map_or(host, |(h, _)| h);
    h.trim_end_matches('.').to_ascii_lowercase()
}

/// The app's own names: never looked up, never a site.
fn the_app(state: &AppState, host: &str) -> bool {
    let own = |u: &str| url::Url::parse(u).ok().and_then(|u| u.host_str().map(|h| h == host)).unwrap_or(false);
    !host.contains('.') || host.parse::<std::net::IpAddr>().is_ok() || own(&state.config.web_origin) || own(&state.config.oauth_redirect_base)
}

pub async fn by_host(State(state): State<AppState>, req: Request, next: Next) -> Response {
    // Read before the first wait: a request's body can't be shared.
    let (parts, body) = req.into_parts();
    let host = bare(parts.uri.host().or_else(|| parts.headers.get(header::HOST).and_then(|h| h.to_str().ok())).unwrap_or(""));
    if the_app(&state, &host) {
        return next.run(Request::from_parts(parts, body)).await;
    }
    let ours = ours::place().is_some_and(|p| p.address(&host).is_some());
    let Ok(Ok(turn)) = tokio::time::timeout(std::time::Duration::from_secs(10), READS.acquire()).await else {
        return note(StatusCode::SERVICE_UNAVAILABLE, "Very busy right now", "Reload in a moment.");
    };
    let mut site = find(&state, &host).await;
    // The first visit after the records were set.
    if !ours && matches!(site, Ok(None)) && domains::arrived(&state.db, &host).await.unwrap_or(false) {
        site = find(&state, &host).await;
    }
    match site {
        Ok(Some(s)) => serve(&state, s, &parts).await.unwrap_or_else(|e| {
            tracing::error!(error = %e, host, "a site couldn't be read");
            note(StatusCode::INTERNAL_SERVER_ERROR, "This page couldn’t be read", "Reload in a moment.")
        }),
        Ok(None) if ours => note(StatusCode::NOT_FOUND, "There is no site here", "Check the address."),
        Ok(None) => {
            drop(turn);
            next.run(Request::from_parts(parts, body)).await
        }
        Err(e) => {
            tracing::error!(error = %e, host, "a site couldn't be looked up");
            note(StatusCode::SERVICE_UNAVAILABLE, "This site couldn’t be reached", "Reload in a moment.")
        }
    }
}

/// The files an address may mean, the likeliest first.
fn wanted(path: &str) -> Vec<String> {
    let p = urlencoding::decode(path).map(|p| p.into_owned()).unwrap_or_default();
    let p = p.trim_start_matches('/');
    if p.is_empty() || p.ends_with('/') {
        return vec![format!("{p}index.html")];
    }
    vec![p.to_owned(), format!("{p}.html"), format!("{p}/index.html")]
}

/// "bytes=0-99" of a file, as (first, last).
fn range(h: &HeaderMap, size: i64) -> Option<Result<(i64, i64), ()>> {
    let r = h.get(header::RANGE)?.to_str().ok()?.strip_prefix("bytes=")?;
    if r.contains(',') {
        return None;
    }
    let (a, b) = r.split_once('-')?;
    let (from, to) = match (a.parse::<i64>().ok(), b.parse::<i64>().ok()) {
        (Some(a), b) => (a, b.unwrap_or(size - 1).min(size - 1)),
        (None, Some(n)) => ((size - n).max(0), size - 1),
        _ => return None,
    };
    Some(if from <= to && from < size { Ok((from, to)) } else { Err(()) })
}

async fn serve(state: &AppState, site: Site, req: &Parts) -> sqlx::Result<Response> {
    let Some(deploy) = site.deploy else { return Ok(note(StatusCode::NOT_FOUND, "This site isn’t online", "Its owner took it down.")) };
    if !matches!(req.method, Method::GET | Method::HEAD) {
        return Ok(note(StatusCode::METHOD_NOT_ALLOWED, "This site only has pages", "It has no server to send this to."));
    }
    let path = req.uri.path();
    let want = wanted(path);
    let mut all = want.clone();
    all.extend(["index.html".to_owned(), "404.html".to_owned()]);
    let rows = sqlx::query("select path, hash, size from site_files where deploy_id = $1 and path = any($2)").bind(deploy).bind(&all).fetch_all(&state.db).await?;
    let file = |p: &str| rows.iter().find(|r| r.get::<String, _>("path") == p);
    let mut status = StatusCode::OK;
    let found = want.iter().find_map(|w| file(w));
    // Links in a folder's page are relative to the folder.
    if let Some(p) = found.map(|r| r.get::<String, _>("path")).filter(|p| want.len() == 3 && *p == want[2]) {
        let to = format!("/{}/{}", p.trim_end_matches("/index.html").split('/').map(|s| urlencoding::encode(s).into_owned()).collect::<Vec<_>>().join("/"), req.uri.query().map(|q| format!("?{q}")).unwrap_or_default());
        if let Ok(to) = HeaderValue::from_str(&to) {
            return Ok((StatusCode::TEMPORARY_REDIRECT, [(header::LOCATION, to)]).into_response());
        }
    }
    let page = !path.rsplit('/').next().unwrap_or_default().contains('.');
    let row = match found {
        Some(r) => r,
        None if site.single_page && page && file("index.html").is_some() => file("index.html").expect("just seen"),
        None => {
            status = StatusCode::NOT_FOUND;
            match file("404.html").filter(|_| page) {
                Some(r) => r,
                None => return Ok(note(status, "Page not found", "There is nothing at this address.")),
            }
        }
    };
    let (name, hash, size): (String, Vec<u8>, i64) = (row.get("path"), row.get("hash"), row.get("size"));
    let tag = format!("\"{}\"", hash[..12].iter().map(|b| format!("{b:02x}")).collect::<String>());
    let kind = mime_guess::from_path(&name).first_or_octet_stream();
    let text = kind.type_() == "text" || matches!(kind.essence_str(), "application/javascript" | "application/json" | "image/svg+xml");
    let mut h = HeaderMap::new();
    let mut put = |k: HeaderName, v: String| {
        if let Ok(v) = HeaderValue::from_str(&v) {
            h.insert(k, v);
        }
    };
    put(header::CONTENT_TYPE, if text { format!("{kind}; charset=utf-8") } else { kind.to_string() });
    put(header::ETAG, tag.clone());
    // Asked again each time, answered with 304: a new version shows at once.
    // Built files carry their content's hash in the name and never change.
    put(header::CACHE_CONTROL, if status == StatusCode::OK && hashed(&name) { "public, max-age=31536000, immutable" } else { "public, max-age=0, must-revalidate" }.into());
    put(header::X_CONTENT_TYPE_OPTIONS, "nosniff".into());
    put(header::REFERRER_POLICY, "strict-origin-when-cross-origin".into());
    put(header::ACCEPT_RANGES, "bytes".into());
    if status == StatusCode::OK && req.headers.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()).is_some_and(|v| v.split(',').any(|t| t.trim().trim_start_matches("W/") == tag)) {
        return Ok((StatusCode::NOT_MODIFIED, h).into_response());
    }
    let (mut from, mut len) = (0, size);
    let same = req.headers.get(header::IF_RANGE).is_none_or(|v| v.as_bytes() == tag.as_bytes());
    if let Some(r) = range(&req.headers, size).filter(|_| status == StatusCode::OK && same) {
        match r {
            Ok((a, b)) => {
                (from, len) = (a, b - a + 1);
                status = StatusCode::PARTIAL_CONTENT;
                h.insert(header::CONTENT_RANGE, HeaderValue::from_str(&format!("bytes {a}-{b}/{size}")).expect("numbers"));
            }
            Err(()) => {
                h.insert(header::CONTENT_RANGE, HeaderValue::from_str(&format!("bytes */{size}")).expect("numbers"));
                return Ok((StatusCode::RANGE_NOT_SATISFIABLE, h).into_response());
            }
        }
    }
    h.insert(header::CONTENT_LENGTH, HeaderValue::from(len));
    if req.method == Method::HEAD {
        return Ok((status, h).into_response());
    }
    let data: Vec<u8> = sqlx::query_scalar("select substring(data from $2 for $3) from site_blobs where hash = $1").bind(&hash).bind(from as i32 + 1).bind(len as i32).fetch_one(&state.db).await?;
    Ok((status, h, Body::from(data)).into_response())
}

/// "assets/index-CULrW6A9.js": a build tool named it after its content.
fn hashed(path: &str) -> bool {
    let Some((dir, file)) = path.rsplit_once('/') else { return false };
    let dir = dir.split('/').next().unwrap_or_default();
    let stem = file.split('.').next().unwrap_or_default();
    let tail = stem.rsplit(['-', '_']).next().unwrap_or_default();
    matches!(dir, "assets" | "_astro" | "_next" | "static") && tail.len() >= 8 && tail.bytes().all(|b| b.is_ascii_alphanumeric()) && tail.bytes().any(|b| b.is_ascii_digit() || b.is_ascii_uppercase())
}

#[derive(serde::Deserialize)]
pub struct Tls {
    domain: String,
}

pub async fn tls(State(state): State<AppState>, Query(q): Query<Tls>) -> StatusCode {
    let host = bare(&q.domain);
    if the_app(&state, &host) {
        return StatusCode::NOT_FOUND;
    }
    let ours = ours::place().is_some_and(|p| p.address(&host).is_some());
    let yes = matches!(find(&state, &host).await, Ok(Some(_))) || (!ours && domains::arrived(&state.db, &host).await.unwrap_or(false));
    if yes { StatusCode::OK } else { StatusCode::NOT_FOUND }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_finds_its_file() {
        assert_eq!(wanted("/"), ["index.html"]);
        assert_eq!(wanted("/menu/"), ["menu/index.html"]);
        assert_eq!(wanted("/my%20tea"), ["my tea", "my tea.html", "my tea/index.html"]);
        assert!(hashed("assets/index-CULrW6A9.js") && !hashed("assets/background.png") && !hashed("index.html") && !hashed("assets/my-photograph.jpg"));
        let r = |v: &str| {
            let mut h = HeaderMap::new();
            h.insert(header::RANGE, HeaderValue::from_str(v).unwrap());
            range(&h, 100)
        };
        assert_eq!((r("bytes=0-9"), r("bytes=90-"), r("bytes=-5"), r("bytes=200-"), r("bytes=0-1,4-5")), (Some(Ok((0, 9))), Some(Ok((90, 99))), Some(Ok((95, 99))), Some(Err(())), None));
        assert_eq!((bare("Chai.com:443"), bare("chai.com.")), ("chai.com".into(), "chai.com".into()));
    }
}

//! The web app's shell for paths that aren't files. The build writes the
//! app's route list (routes.json, from the router's own route tree); a path
//! that matches a route gets the shell with 200, anything else gets the
//! same shell with a real 404, so crawlers and tools see the truth while
//! people still see the designed "not found" page.

use std::{path::Path, sync::Arc};

use axum::{
    body::Body,
    extract::{Request, State},
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use bytes::Bytes;

#[derive(Debug, Clone, PartialEq, Eq)]
enum Seg {
    Lit(String),
    /// `$name`: any one segment.
    Param,
    /// `$` at the end: the rest of the path.
    Splat,
}

#[derive(Clone)]
pub struct Spa {
    routes: Option<Arc<Vec<Vec<Seg>>>>,
    html: Bytes,
    br: Option<Bytes>,
    gz: Option<Bytes>,
}

fn parse(pattern: &str) -> Vec<Seg> {
    pattern
        .split('/')
        .filter(|s| !s.is_empty())
        .map(|s| match s {
            "$" => Seg::Splat,
            p if p.starts_with('$') => Seg::Param,
            p => Seg::Lit(p.to_owned()),
        })
        .collect()
}

fn matches(route: &[Seg], path: &[&str]) -> bool {
    let mut i = 0;
    for seg in route {
        match seg {
            Seg::Splat => return true,
            Seg::Param => {
                if path.get(i).is_none_or(|s| s.is_empty()) {
                    return false;
                }
            }
            Seg::Lit(l) => {
                if path.get(i) != Some(&l.as_str()) {
                    return false;
                }
            }
        }
        i += 1;
    }
    i == path.len()
}

impl Spa {
    /// Reads the shell and the route list from the built app.
    pub fn load(dir: &Path) -> Self {
        let read = |name: &str| std::fs::read(dir.join(name)).ok().map(Bytes::from);
        let routes = read("routes.json").and_then(|b| serde_json::from_slice::<Vec<String>>(&b).ok()).map(|list| Arc::new(list.iter().map(|p| parse(p)).collect::<Vec<_>>()));
        if routes.is_none() {
            tracing::warn!("routes.json is missing from the web build; every unknown path gets the app with 200");
        }
        Spa { routes, html: read("_shell.html").unwrap_or_default(), br: read("_shell.html.br"), gz: read("_shell.html.gz") }
    }

    #[cfg(test)]
    pub fn from_parts(routes: &[&str], html: &str) -> Self {
        Spa { routes: Some(Arc::new(routes.iter().map(|p| parse(p)).collect())), html: Bytes::from(html.to_owned()), br: None, gz: None }
    }

    /// Whether the app has a page at `path`.
    pub fn knows(&self, path: &str) -> bool {
        let Some(routes) = &self.routes else { return true };
        let parts: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
        routes.iter().any(|r| matches(r, &parts))
    }
}

/// The fallback for paths with no file: the shell, 200 or 404.
pub async fn shell(State(spa): State<Spa>, req: Request) -> Response {
    let status = if spa.knows(req.uri().path()) { StatusCode::OK } else { StatusCode::NOT_FOUND };
    let accept = req.headers().get(header::ACCEPT_ENCODING).and_then(|v| v.to_str().ok()).unwrap_or("");
    let (body, enc) = match (&spa.br, &spa.gz) {
        (Some(b), _) if accept.contains("br") => (b.clone(), Some("br")),
        (_, Some(g)) if accept.contains("gzip") => (g.clone(), Some("gzip")),
        _ => (spa.html.clone(), None),
    };
    let mut res = (status, Body::from(body)).into_response();
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8"));
    h.insert(header::VARY, HeaderValue::from_static("accept-encoding"));
    if let Some(e) = enc {
        h.insert(header::CONTENT_ENCODING, HeaderValue::from_static(e));
    }
    res
}

/// Some pages share their address with an API list (`/agents`, `/repos`).
/// A person opening or reloading the page asks for HTML and gets the app;
/// the app's own requests ask for anything else and get the API.
pub async fn pages_first(State(spa): State<Spa>, req: Request, next: axum::middleware::Next) -> Response {
    let wants_page = req.method() == axum::http::Method::GET
        && req.headers().get(header::ACCEPT).and_then(|v| v.to_str().ok()).is_some_and(|a| a.contains("text/html"))
        && spa.routes.is_some()
        && spa.knows(req.uri().path());
    if !wants_page {
        return next.run(req).await;
    }
    let mut res = shell(State(spa), req).await;
    res.headers_mut().insert(header::VARY, HeaderValue::from_static("accept, accept-encoding"));
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn routes_match_like_the_router() {
        let spa = Spa::from_parts(&["/", "/pricing", "/chat/$id", "/admin/", "/blog/$slug", "/files/$"], "<html>");
        assert!(spa.knows("/"));
        assert!(spa.knows("/pricing"));
        assert!(spa.knows("/pricing/"));
        assert!(spa.knows("/chat/0194b0a2"));
        assert!(!spa.knows("/chat"));
        assert!(!spa.knows("/chat/a/b"));
        assert!(spa.knows("/admin"));
        assert!(spa.knows("/files/a/b/c"));
        assert!(!spa.knows("/nope"));
        assert!(!spa.knows("/pricing/extra"));
    }

    #[tokio::test]
    async fn a_page_wins_over_the_api_only_for_people() {
        let spa = Spa::from_parts(&["/agents"], "<html>app</html>");
        let app = axum::Router::new()
            .route("/agents", axum::routing::get(|| async { "api" }))
            .route("/me", axum::routing::get(|| async { "api" }))
            .route_layer(axum::middleware::from_fn_with_state(spa, pages_first));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await });
        let ask = |p: &str, accept: &str| {
            let req = reqwest::Client::new().get(format!("{base}{p}")).header(header::ACCEPT, accept);
            async move { req.send().await.unwrap().bytes().await.unwrap() }
        };
        assert_eq!(&ask("/agents", "text/html,application/xhtml+xml").await[..], b"<html>app</html>");
        assert_eq!(&ask("/agents", "*/*").await[..], b"api");
        assert_eq!(&ask("/me", "text/html").await[..], b"api");
    }

    #[tokio::test]
    async fn unknown_paths_get_the_shell_with_404() {
        let spa = Spa::from_parts(&["/", "/status"], "<html>app</html>");
        let req = |p: &str| Request::builder().uri(p).body(Body::empty()).unwrap();
        assert_eq!(shell(State(spa.clone()), req("/status")).await.status(), StatusCode::OK);
        let res = shell(State(spa), req("/does-not-exist")).await;
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
        assert_eq!(res.headers()[header::CONTENT_TYPE], "text/html; charset=utf-8");
    }
}

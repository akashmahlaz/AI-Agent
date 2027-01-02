//! What goes wrong in a preview, on its way to the agent.
//!
//! There is no browser on the server. The person's own, which shows the
//! preview anyway, tells: a small script of ours (page_watch.js) goes first
//! in every page of the app, and sends its errors to the preview's own
//! address. What the app answers badly is seen here as it passes by.
//! `agent/preview.rs` keeps it and hands it to the agent.

use std::sync::{Arc, LazyLock};

use axum::{
    body::Body,
    extract::Request,
    http::{HeaderMap, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use bytes::{Bytes, BytesMut};
use futures::StreamExt;
use regex::bytes::Regex;
use serde::Deserialize;

use crate::agent::preview::{Kind, Preview};

/// Our own pages on a preview's address start with this.
const OURS: &str = "/__lovecode/";
const TAG: &[u8] = b"<script src=\"/__lovecode/watch.js\"></script>";
/// How far into a page its `<head>` is looked for.
const LOOK: usize = 4096;
const MOST: usize = 64 * 1024;

#[derive(Deserialize)]
struct Said {
    items: Vec<Item>,
}

#[derive(Deserialize)]
struct Item {
    kind: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    page: String,
    #[serde(default)]
    early: bool,
}

/// Answers what is ours on a preview's address; the rest is the app's.
pub async fn ours(p: &Arc<Preview>, req: Request) -> Result<Response, Request> {
    let Some(what) = req.uri().path().strip_prefix(OURS) else { return Err(req) };
    Ok(match (what, req.method()) {
        ("watch.js", &Method::GET) => ([(header::CONTENT_TYPE, "text/javascript; charset=utf-8"), (header::CACHE_CONTROL, "public, max-age=300")], include_str!("page_watch.js")).into_response(),
        ("seen", &Method::POST) => {
            let Ok(body) = axum::body::to_bytes(req.into_body(), MOST).await else { return Ok(StatusCode::PAYLOAD_TOO_LARGE.into_response()) };
            let Ok(said) = serde_json::from_slice::<Said>(&body) else { return Ok(StatusCode::BAD_REQUEST.into_response()) };
            for i in said.items.into_iter().take(20) {
                let kind = match i.kind.as_str() {
                    "open" => {
                        p.opened(&i.page);
                        continue;
                    }
                    "error" => Kind::Error,
                    "console" => Kind::Console,
                    "request" => Kind::Request,
                    "layout" => Kind::Layout,
                    _ => continue,
                };
                p.went_wrong(kind, &i.page, &i.text, i.early);
            }
            StatusCode::NO_CONTENT.into_response()
        }
        _ => StatusCode::NOT_FOUND.into_response(),
    })
}

/// Whether someone opens a page, and not a part of one.
pub fn is_page(method: &Method, h: &HeaderMap) -> bool {
    let of = |n: &str| h.get(n).and_then(|v| v.to_str().ok());
    method == Method::GET && of("sec-fetch-dest").map_or_else(|| of("accept").is_some_and(|a| a.contains("text/html")), |d| matches!(d, "document" | "iframe"))
}

/// An answer worth telling. Refusals (400, 401, 403, 422) are how many apps
/// work, and browsers ask for some files nobody made.
pub fn answered(p: &Preview, method: &Method, path: &str, status: StatusCode) {
    let bare = path.split('?').next().unwrap_or(path);
    let unasked = bare.starts_with("/favicon") || bare.starts_with("/apple-touch-icon") || bare.starts_with("/.well-known/") || bare.ends_with(".map");
    if (status.is_server_error() || matches!(status.as_u16(), 404 | 405)) && !unasked {
        p.went_wrong(Kind::Request, bare, &format!("{method} {path} answered {}", status.as_u16()), true);
    }
}

/// Puts our script first in a page, without holding the page up.
pub fn watched(h: &mut HeaderMap, body: Body) -> Body {
    let html = h.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).is_some_and(|t| t.starts_with("text/html"));
    if !html || h.contains_key(header::CONTENT_ENCODING) {
        return body;
    }
    h.remove(header::CONTENT_LENGTH);
    h.remove(header::ACCEPT_RANGES);
    let first = (body.into_data_stream(), Some(BytesMut::new()));
    Body::from_stream(futures::stream::unfold(first, |(mut from, mut held)| async move {
        loop {
            let next = from.next().await;
            let Some(mut so_far) = held.take() else {
                return next.map(|n| (n, (from, None)));
            };
            let ended = match next {
                Some(Ok(b)) => {
                    so_far.extend_from_slice(&b);
                    false
                }
                Some(Err(e)) => return Some((Err(e), (from, None))),
                None => true,
            };
            match place(&so_far, ended || so_far.len() >= LOOK) {
                Some(at) => {
                    let mut out = BytesMut::with_capacity(so_far.len() + TAG.len());
                    out.extend_from_slice(&so_far[..at]);
                    out.extend_from_slice(TAG);
                    out.extend_from_slice(&so_far[at..]);
                    return Some((Ok::<Bytes, axum::Error>(out.freeze()), (from, None)));
                }
                None => held = Some(so_far),
            }
        }
    }))
}

/// Where the script goes: right after `<head>`, else after the doctype. None:
/// more of the page is needed to say.
fn place(page: &[u8], all: bool) -> Option<usize> {
    static HEAD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<head(?:\s[^>]*)?>").expect("head"));
    static TOP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\A(?:\xEF\xBB\xBF)?\s*<!doctype[^>]*>(?:\s*<html(?:\s[^>]*)?>)?").expect("top"));
    if let Some(m) = HEAD.find(page) {
        return Some(m.end());
    }
    all.then(|| TOP.find(page).map_or(0, |m| m.end()))
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn through(kind: &str, parts: &[&'static str]) -> String {
        let mut h = HeaderMap::new();
        h.insert(header::CONTENT_TYPE, kind.parse().unwrap());
        h.insert(header::CONTENT_LENGTH, "1".parse().unwrap());
        let parts: Vec<Result<&'static str, std::io::Error>> = parts.iter().map(|p| Ok(*p)).collect();
        let out = watched(&mut h, Body::from_stream(futures::stream::iter(parts)));
        assert_eq!(h.contains_key(header::CONTENT_LENGTH), !kind.contains("html"));
        String::from_utf8(axum::body::to_bytes(out, usize::MAX).await.unwrap().to_vec()).unwrap()
    }

    #[tokio::test]
    async fn the_script_goes_first_in_a_page_and_nowhere_else() {
        let tag = std::str::from_utf8(TAG).unwrap();
        // Cut anywhere, and not fooled by <header>.
        assert_eq!(through("text/html; charset=utf-8", &["<!DOCTYPE html><html><he", "ad lang=x><title>A</title>", "</head>b"]).await, format!("<!DOCTYPE html><html><head lang=x>{tag}<title>A</title></head>b"));
        assert_eq!(through("text/html", &["<!doctype html>", "<header>x</header>"]).await, format!("<!doctype html>{tag}<header>x</header>"));
        assert_eq!(through("text/html", &["hello"]).await, format!("{tag}hello"));
        assert_eq!(through("application/json", &["<head>"]).await, "<head>");
    }

    #[test]
    fn only_whole_pages_get_it() {
        let of = |k: &'static str, v: &'static str| HeaderMap::from_iter([(header::HeaderName::from_static(k), header::HeaderValue::from_static(v))]);
        assert!(is_page(&Method::GET, &of("sec-fetch-dest", "iframe")) && is_page(&Method::GET, &of("accept", "text/html,*/*")));
        assert!(!is_page(&Method::GET, &of("sec-fetch-dest", "empty")) && !is_page(&Method::POST, &of("accept", "text/html")));
    }
}

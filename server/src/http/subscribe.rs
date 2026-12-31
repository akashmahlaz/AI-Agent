//! Email lists with double opt-in: status updates, release notes and the
//! blog. Signing up sends a confirmation link; nothing else is sent until
//! it's pressed. Every email carries a one-click unsubscribe link, whose
//! token is worked out again from the subscription's id, so it never has to
//! be stored.

use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{Html, IntoResponse, Redirect, Response},
    routing::{get, post},
};
use base64ct::{Base64UrlUnpadded, Encoding};
use hmac::{Hmac, KeyInit, Mac};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::Sha256;
use sqlx::Row;
use uuid::Uuid;

use super::{
    error::{AppError, AppResult},
    limit::{self, Guard, Verdict},
    workspaces::{hash_token, random_token},
};
use crate::{email::templates, state::AppState};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/status/subscribe", post(status_subscribe))
        .route("/subscriptions/release-notes", post(release_notes))
        .route("/subscriptions/blog", post(blog))
        .route("/subscriptions/confirm/{token}", get(confirm))
        .route("/unsubscribe/{token}", get(unsubscribe_page).post(unsubscribe))
        .route("/admin/lists/{list}/send", post(send_to_list))
}

/// What a list is called in emails and pages, and where its page is.
fn about(list: &str) -> (&'static str, &'static str) {
    match list {
        "status" => ("status updates", "/status"),
        "release_notes" => ("release notes", "/changelog"),
        _ => ("the engineering blog", "/blog"),
    }
}

fn web(state: &AppState) -> String {
    state.config.web_origin.trim_end_matches('/').to_owned()
}

fn api(state: &AppState) -> String {
    state.config.oauth_redirect_base.trim_end_matches('/').to_owned()
}

/// The unsubscribe token of a subscription: the same every time.
pub fn unsubscribe_token(secret: &str, id: Uuid) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(format!("unsubscribe:{id}").as_bytes());
    Base64UrlUnpadded::encode_string(&mac.finalize().into_bytes()[..24])
}

pub fn unsubscribe_link(state: &AppState, id: Uuid) -> String {
    format!("{}/unsubscribe/{}", api(state), unsubscribe_token(&state.config.jwt_secret, id))
}

#[derive(Deserialize)]
pub struct Body {
    email: String,
    /// Status: agents, github, api. Blog: engineering (only) or nothing (all).
    #[serde(default, alias = "components")]
    topics: Vec<String>,
    #[serde(flatten)]
    guard: Guard,
}

async fn status_subscribe(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<Body>) -> AppResult<Json<Value>> {
    if b.topics.iter().any(|t| !matches!(t.as_str(), "agents" | "github" | "api")) {
        return Err(AppError::BadRequest("unknown component group".into()));
    }
    subscribe(&state, &headers, "status", b).await
}

async fn release_notes(State(state): State<AppState>, headers: HeaderMap, Json(mut b): Json<Body>) -> AppResult<Json<Value>> {
    b.topics.clear();
    subscribe(&state, &headers, "release_notes", b).await
}

async fn blog(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<Body>) -> AppResult<Json<Value>> {
    if b.topics.iter().any(|t| !matches!(t.as_str(), "engineering" | "product" | "field" | "company")) {
        return Err(AppError::BadRequest("unknown topic".into()));
    }
    subscribe(&state, &headers, "blog", b).await
}

/// Signs someone up, or sends a fresh link to someone who hasn't confirmed.
/// The answer is the same either way, so the form can't be used to learn
/// who is on a list.
pub async fn subscribe(state: &AppState, headers: &HeaderMap, list: &str, mut b: Body) -> AppResult<Json<Value>> {
    let email = b.email.trim().to_lowercase();
    if !limit::email_ok(&email) {
        return Err(AppError::BadRequest("Please enter a valid email address.".into()));
    }
    let ip = limit::ip_key(headers);
    limit::check(&[(&format!("sub:{list}:{ip}"), 10, Duration::from_secs(600)), (&format!("sub:{list}:{email}"), 3, Duration::from_secs(600))])?;
    let ok = Json(json!({ "ok": true, "confirm": true }));
    if limit::judge(&state.config.jwt_secret, &b.guard, chrono::Utc::now().timestamp())? == Verdict::Bot {
        return Ok(ok);
    }
    b.topics.sort();
    b.topics.dedup();
    let row = sqlx::query("select id, confirmed_at is not null and unsubscribed_at is null as live from subscriptions where list = $1 and lower(email) = $2")
        .bind(list)
        .bind(&email)
        .fetch_optional(&state.db)
        .await?;
    let ip_addr = super::session::client_ip(headers).map(|i| i.to_string());
    let token = random_token()?;
    let id = match row {
        Some(r) if r.try_get::<bool, _>("live")? => {
            // Already on the list: only the topics change.
            sqlx::query("update subscriptions set topics = $2, updated_at = now() where id = $1").bind(r.try_get::<Uuid, _>("id")?).bind(&b.topics).execute(&state.db).await?;
            return Ok(ok);
        }
        Some(r) => {
            let id: Uuid = r.try_get("id")?;
            sqlx::query("update subscriptions set topics = $2, confirm_hash = $3, confirmed_at = null, unsubscribed_at = null, ip = $4::inet, updated_at = now() where id = $1")
                .bind(id)
                .bind(&b.topics)
                .bind(hash_token(&token))
                .bind(ip_addr.as_deref())
                .execute(&state.db)
                .await?;
            id
        }
        None => {
            let id = Uuid::now_v7();
            let res = sqlx::query(
                "insert into subscriptions (id, list, email, topics, confirm_hash, unsubscribe_hash, ip) values ($1, $2, $3, $4, $5, $6, $7::inet)
                 on conflict (list, lower(email)) do nothing",
            )
            .bind(id)
            .bind(list)
            .bind(&email)
            .bind(&b.topics)
            .bind(hash_token(&token))
            .bind(hash_token(&unsubscribe_token(&state.config.jwt_secret, id)))
            .bind(ip_addr.as_deref())
            .execute(&state.db)
            .await?;
            if res.rows_affected() == 0 {
                return Ok(ok);
            }
            id
        }
    };
    let (name, _) = about(list);
    let link = format!("{}/subscriptions/confirm/{token}", api(state));
    let mail = templates::simple(
        "subscribe_confirm",
        &email,
        format!("Confirm you want {name}"),
        &[
            format!("Someone, hopefully you, asked to get {name} at this address. Press the button to confirm. The link works for 7 days."),
            "If it wasn't you, ignore this email and you won't hear from us again.".into(),
            format!("Unsubscribe at any time: {}", unsubscribe_link(state, id)),
        ],
        ("Confirm", &link),
        None,
    );
    state.mailer.send(&state.db, mail).await.map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(ok)
}

/// GET /subscriptions/confirm/{token}: confirms, then opens the list's page.
async fn confirm(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<Response> {
    let list: Option<String> = sqlx::query_scalar(
        "update subscriptions set confirmed_at = now(), confirm_hash = null, updated_at = now()
          where confirm_hash = $1 and updated_at > now() - interval '7 days' returning list",
    )
    .bind(hash_token(&token))
    .fetch_optional(&state.db)
    .await?;
    match list {
        Some(list) => {
            let (_, page) = about(&list);
            Ok(Redirect::to(&format!("{}{page}?subscribed=1#subscribe", web(&state))).into_response())
        }
        None => Ok(page(StatusCode::NOT_FOUND, "This link has expired", "Confirmation links work once, for 7 days. Sign up again on the page you came from and we'll send a new one.", None)),
    }
}

/// A small page of our own, for the links in emails.
fn page(status: StatusCode, title: &str, text: &str, form: Option<&str>) -> Response {
    let esc = |s: &str| html_escape::encode_text(s).into_owned();
    let button = form
        .map(|label| format!("<form method=\"post\"><button type=\"submit\">{}</button></form>", esc(label)))
        .unwrap_or_default();
    let html = format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"robots\" content=\"noindex\"><title>{t}</title>\
<style>body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f2ef;font:15px/1.6 ui-sans-serif,system-ui,-apple-system,sans-serif;color:#14141a}}main{{max-width:420px;margin:24px;padding:32px;background:#fff;border:1px solid #ebe9e6;border-radius:18px}}h1{{font-size:22px;margin:0 0 8px;letter-spacing:-.02em}}p{{color:#55565f;margin:0 0 18px}}button{{font:inherit;font-weight:500;padding:10px 18px;border-radius:999px;border:0;background:#14141a;color:#fff;cursor:pointer}}</style></head>\
<body><main><h1>{t}</h1><p>{x}</p>{button}</main></body></html>",
        t = esc(title),
        x = esc(text),
    );
    let mut res = (status, Html(html)).into_response();
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

async fn find_unsub(state: &AppState, token: &str) -> AppResult<Option<(Uuid, String, bool)>> {
    let row = sqlx::query("select id, list, unsubscribed_at is not null as gone from subscriptions where unsubscribe_hash = $1")
        .bind(hash_token(token))
        .fetch_optional(&state.db)
        .await?;
    row.map(|r| Ok((r.try_get("id")?, r.try_get("list")?, r.try_get("gone")?))).transpose()
}

/// GET /unsubscribe/{token}: asks first, so a mail scanner opening the link
/// unsubscribes nobody.
async fn unsubscribe_page(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<Response> {
    Ok(match find_unsub(&state, &token).await? {
        Some((_, list, false)) => page(StatusCode::OK, "Unsubscribe?", &format!("You'll stop getting {}.", about(&list).0), Some("Unsubscribe")),
        Some((_, list, true)) => page(StatusCode::OK, "You're unsubscribed", &format!("You won't get {} any more.", about(&list).0), None),
        None => page(StatusCode::NOT_FOUND, "This link doesn't work", "It may have been copied wrong. Every email we send has its own unsubscribe link.", None),
    })
}

/// POST /unsubscribe/{token}: also what one-click unsubscribe in mail apps sends.
async fn unsubscribe(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<Response> {
    Ok(match find_unsub(&state, &token).await? {
        Some((id, list, _)) => {
            sqlx::query("update subscriptions set unsubscribed_at = coalesce(unsubscribed_at, now()), confirm_hash = null, updated_at = now() where id = $1").bind(id).execute(&state.db).await?;
            page(StatusCode::OK, "You're unsubscribed", &format!("You won't get {} any more. Changed your mind? Sign up again on the page.", about(&list).0), None)
        }
        None => page(StatusCode::NOT_FOUND, "This link doesn't work", "It may have been copied wrong. Every email we send has its own unsubscribe link.", None),
    })
}

/// Confirmed, still-subscribed people on a list: (id, email, topics).
async fn audience(state: &AppState, list: &str) -> sqlx::Result<Vec<(Uuid, String, Vec<String>)>> {
    let rows = sqlx::query("select id, email, topics from subscriptions where list = $1 and confirmed_at is not null and unsubscribed_at is null")
        .bind(list)
        .fetch_all(&state.db)
        .await?;
    rows.into_iter().map(|r| Ok((r.try_get("id")?, r.try_get("email")?, r.try_get("topics")?))).collect()
}

/// Emails everyone following the components an incident touches, in the
/// background, so the admin's request returns at once.
pub fn notify_status(state: &AppState, incident: Uuid, label: &str, body: &str) {
    let (state, label, body) = (state.clone(), label.to_owned(), body.to_owned());
    tokio::spawn(async move {
        if let Err(err) = send_status(&state, incident, &label, &body).await {
            tracing::warn!("status subscribers could not be emailed: {err:#}");
        }
    });
}

async fn send_status(state: &AppState, incident: Uuid, label: &str, body: &str) -> anyhow::Result<usize> {
    let r = sqlx::query("select title, kind, components, starts_at, planned_end from status_incidents where id = $1").bind(incident).fetch_one(&state.db).await?;
    let title: String = r.try_get("title")?;
    let comps: Vec<String> = r.try_get("components")?;
    let names: Vec<&str> = super::status::COMPONENTS.iter().filter(|c| comps.iter().any(|k| k == c.0)).map(|c| c.2).collect();
    let mut sent = 0;
    for (id, email, topics) in audience(state, "status").await? {
        let follows = comps.is_empty() || topics.is_empty() || topics.iter().any(|t| super::status::topic_components(t).iter().any(|c| comps.iter().any(|k| k == c)));
        if !follows {
            continue;
        }
        let mut lines = vec![body.to_owned()];
        if !names.is_empty() {
            lines.push(format!("Affected: {}.", names.join(", ")));
        }
        lines.push(format!("You get these because you subscribed on the status page. Unsubscribe: {}", unsubscribe_link(state, id)));
        let mail = templates::simple("status_update", &email, format!("[{label}] {title}"), &lines, ("Open the status page", &format!("{}/status", web(state))), None);
        state.mailer.send(&state.db, mail).await?;
        sent += 1;
    }
    Ok(sent)
}

#[derive(Deserialize)]
pub struct Broadcast {
    subject: String,
    body: String,
    #[serde(default)]
    link: Option<String>,
    /// Blog only: who follows this topic (or everyone).
    #[serde(default)]
    topic: Option<String>,
}

/// One mail to everyone confirmed on a list who follows the topic. An address
/// that fails doesn't keep the others from theirs.
pub async fn send(state: &AppState, list: &str, topic: Option<&str>, subject: &str, body: &str, link: &str) -> sqlx::Result<usize> {
    let mut sent = 0;
    for (id, email, topics) in audience(state, list).await? {
        if topic.is_some_and(|t| !topics.is_empty() && !topics.iter().any(|x| x == t)) {
            continue;
        }
        let lines = vec![body.to_owned(), format!("Unsubscribe in one click: {}", unsubscribe_link(state, id))];
        let mail = templates::simple("list_send", &email, subject.to_owned(), &lines, ("Read it", link), None);
        match state.mailer.send(&state.db, mail).await {
            Ok(_) => sent += 1,
            Err(err) => tracing::warn!("a subscriber could not be emailed: {err:#}"),
        }
    }
    Ok(sent)
}

/// POST /admin/lists/{list}/send: a release note or a new post, to everyone
/// confirmed on that list. For the people who run the status page.
async fn send_to_list(State(state): State<AppState>, headers: HeaderMap, Path(list): Path<String>, Json(b): Json<Broadcast>) -> AppResult<Json<Value>> {
    super::status::require_admin(&state, &headers).await?;
    if !matches!(list.as_str(), "release_notes" | "blog") {
        return Err(AppError::BadRequest("list is release_notes or blog".into()));
    }
    if b.subject.trim().is_empty() || b.body.trim().is_empty() {
        return Err(AppError::BadRequest("a subject and a body are needed".into()));
    }
    let (_, page_path) = about(&list);
    let link = b.link.clone().filter(|l| l.starts_with(&web(&state))).unwrap_or_else(|| format!("{}{page_path}", web(&state)));
    let sent = send(&state, &list, b.topic.as_deref(), b.subject.trim(), b.body.trim(), &link).await?;
    Ok(Json(json!({ "sent": sent })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unsubscribe_tokens_are_stable_and_secret_bound() {
        let id = Uuid::now_v7();
        assert_eq!(unsubscribe_token("a", id), unsubscribe_token("a", id));
        assert_ne!(unsubscribe_token("a", id), unsubscribe_token("b", id));
        assert_ne!(unsubscribe_token("a", id), unsubscribe_token("a", Uuid::now_v7()));
    }
}

//! The links inside notices, and the browsers that get phone and desktop
//! notifications.
//!
//! - `GET|POST /email/unsubscribe?t=` — one category of email off. GET asks
//!   first (mail scanners open links); POST, from the page or from a mail
//!   client's one-click button (RFC 8058), does it.
//! - `GET|POST /email/answer?t=` — an answer chosen in "an agent needs
//!   you". GET asks first; POST hands it to the agent, once.
//! - `GET /push/key`, `GET|POST /push/subscriptions`,
//!   `DELETE /push/subscriptions/{id}`, `POST /push/unsubscribe`,
//!   `POST /push/test` — web push.
//! - `GET /emails/preview/{kind}` — a notice as the server renders it, with
//!   sample words, for the gallery.

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{Html, IntoResponse, Response},
    routing::{delete, get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    error::{AppError, AppResult},
    perm,
};
use crate::{
    email::{notices, templates::esc},
    notify::{self, Event},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/email/unsubscribe", get(unsubscribe_page).post(unsubscribe))
        .route("/email/device", get(device_page).post(device_act))
        .route("/email/answer", get(answer_page).post(answer))
        .route("/push/key", get(push_key))
        .route("/push/subscriptions", get(push_list).post(push_add))
        .route("/push/subscriptions/{id}", delete(push_remove))
        .route("/push/unsubscribe", post(push_unsubscribe))
        .route("/push/test", post(push_test))
        .route("/emails/preview/{kind}", get(preview))
}

#[derive(Deserialize)]
pub struct T {
    #[serde(default)]
    pub t: String,
}

/// A small page of our own for links in emails; `action` adds a button that
/// posts back to the same address.
fn page(status: StatusCode, title: &str, body: &str, action: Option<&str>) -> Response {
    let button = action
        .map(|a| format!("<form method=\"post\"><button type=\"submit\" style=\"font:500 15px system-ui,sans-serif;background:#14141a;color:#fff;border:0;border-radius:10px;padding:12px 20px;cursor:pointer\">{}</button></form>", esc(a)))
        .unwrap_or_default();
    let html = format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"robots\" content=\"noindex\"><title>{t}</title></head>\
<body style=\"margin:0;background:#f4f2ef;font:15px/1.6 system-ui,-apple-system,sans-serif;color:#14141a\"><main style=\"max-width:520px;margin:12vh auto;padding:0 20px\">\
<div style=\"background:#fff;border:1px solid #ebe9e6;border-radius:14px;padding:30px 32px\"><h1 style=\"margin:0 0 10px;font:500 24px/1.25 system-ui,sans-serif;letter-spacing:-.02em\">{t}</h1><p style=\"margin:0 0 18px;color:#55565f\">{b}</p>{button}</div></main></body></html>",
        t = esc(title),
        b = esc(body),
    );
    let mut r = (status, Html(html)).into_response();
    r.headers_mut().insert(header::CACHE_CONTROL, header::HeaderValue::from_static("no-store"));
    r.headers_mut().insert("referrer-policy", header::HeaderValue::from_static("no-referrer"));
    r
}

fn unsub_facts(t: &str) -> Option<(String, Event)> {
    let v = notify::open(t)?;
    if v["k"] != "unsub" {
        return None;
    }
    Some((v["e"].as_str()?.to_owned(), Event::from_key(v["c"].as_str()?)?))
}

pub async fn unsubscribe_page(Query(q): Query<T>) -> Response {
    match unsub_facts(&q.t) {
        Some((_, e)) => page(StatusCode::OK, "Stop these emails?", &format!("You'll stop getting emails about {}. You can turn them back on in Settings, under Notifications.", e.words()), Some("Unsubscribe")),
        None => page(StatusCode::NOT_FOUND, "This link doesn't work", "Change which emails you get in Settings, under Notifications.", None),
    }
}

/// POST: the page's button, or a mail client's one-click unsubscribe.
pub async fn unsubscribe(State(state): State<AppState>, Query(q): Query<T>) -> AppResult<Response> {
    let Some((email, e)) = unsub_facts(&q.t) else {
        return Ok(page(StatusCode::NOT_FOUND, "This link doesn't work", "Change which emails you get in Settings, under Notifications.", None));
    };
    let user: Option<Uuid> = sqlx::query_scalar("select id from users where lower(email) = $1").bind(&email).fetch_optional(&state.db).await?;
    if let Some(u) = user {
        notify::email_off(&state.db, u, e).await.map_err(|e| AppError::Internal(e.to_string()))?;
        audit::write_logged(&state.db, Audit::person(u, "notifications.unsubscribed").after(json!({ "event": e.key(), "channel": "email" }))).await;
    }
    Ok(page(StatusCode::OK, "You're unsubscribed", &format!("We won't email you about {} any more. Turn it back on any time in Settings, under Notifications.", e.words()), None))
}

/// The new-sign-in email's two links, sealed for a week: sign that session
/// out, or trust the device.
pub fn device_links(state: &AppState, user: Uuid, sid: Uuid, device: &str) -> anyhow::Result<(String, String)> {
    let base = state.config.oauth_redirect_base.trim_end_matches('/');
    let exp = chrono::Utc::now().timestamp() + 7 * 86_400;
    let mk = |a: &str| notify::seal(&json!({ "k": "device", "a": a, "u": user, "s": sid, "d": device, "exp": exp }));
    Ok((format!("{base}/email/device?t={}", mk("out")?), format!("{base}/email/device?t={}", mk("ok")?)))
}

struct DeviceFacts {
    user: Uuid,
    session: Uuid,
    device: String,
    sign_out: bool,
}

fn device_facts(t: &str) -> Option<DeviceFacts> {
    let v = notify::open(t)?;
    if v["k"] != "device" {
        return None;
    }
    Some(DeviceFacts { user: v["u"].as_str()?.parse().ok()?, session: v["s"].as_str()?.parse().ok()?, device: v["d"].as_str()?.to_owned(), sign_out: v["a"] == "out" })
}

const DEVICE_DEAD: &str = "Links in sign-in emails work for a week. See every device signed in to your account in Settings, under Account.";

/// GET: asks first, so a mail scanner opening the link changes nothing.
pub async fn device_page(Query(q): Query<T>) -> Response {
    match device_facts(&q.t) {
        Some(f) if f.sign_out => page(StatusCode::OK, &format!("Sign out {}?", f.device), "It's signed out at once. Then change your password if you use one, and check Settings for anything you don't recognise.", Some("Sign it out")),
        Some(f) => page(StatusCode::OK, "Was it you?", &format!("Confirm that {} is yours, and we won't ask about it again.", f.device), Some("Yes, it was me")),
        None => page(StatusCode::NOT_FOUND, "This link has expired", DEVICE_DEAD, None),
    }
}

/// POST: signs that session out, or trusts the device.
pub async fn device_act(State(state): State<AppState>, Query(q): Query<T>) -> AppResult<Response> {
    let Some(f) = device_facts(&q.t) else { return Ok(page(StatusCode::NOT_FOUND, "This link has expired", DEVICE_DEAD, None)) };
    if f.sign_out {
        let done = super::session::revoke(&state, f.user, f.session).await?;
        audit::write_logged(&state.db, Audit::person(f.user, "session.revoked").target("session", f.session, Some(&f.device)).after(json!({ "via": "new_device_email" }))).await;
        let body = if done { "It can't use your account any more. If you use a password, change it now in Settings, under Account." } else { "It was already signed out. If you use a password, change it now in Settings, under Account." };
        return Ok(page(StatusCode::OK, &format!("{} is signed out", f.device), body, None));
    }
    sqlx::query("insert into trusted_devices (user_id, device) values ($1, $2) on conflict do nothing").bind(f.user).bind(&f.device).execute(&state.db).await?;
    sqlx::query("update auth_sessions set trusted = true where id = $1 and user_id = $2").bind(f.session).bind(f.user).execute(&state.db).await?;
    audit::write_logged(&state.db, Audit::person(f.user, "device.trusted").target("session", f.session, Some(&f.device))).await;
    Ok(page(StatusCode::OK, "Thanks for checking", "Nothing else to do, and we won't ask about this device again.", None))
}

struct AnswerFacts {
    user: Uuid,
    question: Uuid,
    answer: String,
}

fn answer_facts(t: &str) -> Option<AnswerFacts> {
    let v = notify::open(t)?;
    if v["k"] != "answer" {
        return None;
    }
    Some(AnswerFacts { user: v["u"].as_str()?.parse().ok()?, question: v["q"].as_str()?.parse().ok()?, answer: v["a"].as_str()?.to_owned() })
}

const DEAD: &str = "Answer links work once, for a week. Open the task to answer there.";

pub async fn answer_page(State(state): State<AppState>, Query(q): Query<T>) -> AppResult<Response> {
    let Some(f) = answer_facts(&q.t) else { return Ok(page(StatusCode::NOT_FOUND, "This link has expired", DEAD, None)) };
    let open: Option<bool> = sqlx::query_scalar("select answered_at is null from run_questions where id = $1").bind(f.question).fetch_optional(&state.db).await?;
    match open {
        Some(true) => Ok(page(StatusCode::OK, "Send this answer?", &format!("“{}”. The agent picks it up and carries on from where it paused.", f.answer), Some("Send it"))),
        Some(false) => Ok(page(StatusCode::OK, "Already answered", "This question has its answer, and the task has moved on.", None)),
        None => Ok(page(StatusCode::NOT_FOUND, "This link has expired", DEAD, None)),
    }
}

/// POST: hands the answer to the agent that asked, as the person.
pub async fn answer(State(state): State<AppState>, Query(q): Query<T>) -> AppResult<Response> {
    let Some(f) = answer_facts(&q.t) else { return Ok(page(StatusCode::NOT_FOUND, "This link has expired", DEAD, None)) };
    // The question must still belong to a task of that person.
    let row = sqlx::query("select q.conversation_id, q.question from run_questions q join conversations c on c.id = q.conversation_id where q.id = $1 and c.user_id = $2 and q.answered_at is null")
        .bind(f.question)
        .bind(f.user)
        .fetch_optional(&state.db)
        .await?;
    let Some(row) = row else { return Ok(page(StatusCode::OK, "Already answered", "This question has its answer, and the task has moved on.", None)) };
    let used = sqlx::query("insert into email_links_used (token_hash) values ($1) on conflict do nothing").bind(notify::fingerprint(&q.t)).execute(&state.db).await?.rows_affected();
    if used == 0 {
        return Ok(page(StatusCode::OK, "Already sent", "That answer went to the agent already.", None));
    }
    if !crate::agent::team::record_answer(&state.db, f.question, &f.answer, Some(f.user)).await.map_err(super::team::internal)? {
        return Ok(page(StatusCode::OK, "Already answered", "This question has its answer, and the task has moved on.", None));
    }
    sqlx::query(
        "update inbox_items set state = 'done', answered_with = $2, answered_at = now(), delivered_at = now(), read_at = coalesce(read_at, now()), updated_at = now()
          where question_id = $1 and state <> 'done'",
    )
    .bind(f.question)
    .bind(&f.answer)
    .execute(&state.db)
    .await?;
    let conversation: Uuid = row.get("conversation_id");
    if !crate::agent::team::deliver(f.question, f.answer.clone()) {
        // The run that asked is gone (a restart): carry on in a new run.
        let asked: String = row.get("question");
        let payload: crate::agent::types::RunRequest =
            serde_json::from_value(json!({ "prompt": format!("You asked: {asked}\nMy answer: {}", f.answer), "conversation_id": conversation })).map_err(|e| AppError::Internal(e.to_string()))?;
        let _ = super::agent::start_run(&state, &perm::Authed { user_id: f.user, session_id: None }, payload, None, None).await?;
    }
    audit::write_logged(&state.db, Audit::person(f.user, "inbox.answered").target("task", conversation, None).after(json!({ "answer": f.answer, "from": "email" }))).await;
    Ok(page(StatusCode::OK, "Sent", &format!("“{}” went to the agent. It carries on now, and you'll get one more email when it's ready for review.", f.answer), None))
}

// ---------------------------------------------------------------------------
// Web push
// ---------------------------------------------------------------------------

pub async fn push_key(State(state): State<AppState>) -> AppResult<Json<Value>> {
    let k = notify::push::vapid(&state.db).await.map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(Json(json!({ "publicKey": notify::push::public_key(k) })))
}

pub async fn push_list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let rows = sqlx::query("select id, label, endpoint, created_at, last_ok_at from push_subscriptions where user_id = $1 order by created_at desc")
        .bind(auth.user_id)
        .fetch_all(&state.db)
        .await?;
    let list: Vec<Value> = rows
        .iter()
        .map(|r| {
            let host = url::Url::parse(r.get::<String, _>("endpoint").as_str()).ok().and_then(|u| u.host_str().map(str::to_owned)).unwrap_or_default();
            json!({ "id": r.get::<Uuid, _>("id"), "label": r.get::<String, _>("label"), "service": host, "createdAt": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at"), "lastOkAt": r.get::<Option<chrono::DateTime<chrono::Utc>>, _>("last_ok_at") })
        })
        .collect();
    Ok(Json(json!({ "devices": list })))
}

#[derive(Deserialize)]
pub struct Keys {
    pub p256dh: String,
    pub auth: String,
}
#[derive(Deserialize)]
pub struct AddBody {
    pub endpoint: String,
    pub keys: Keys,
    #[serde(default)]
    pub label: String,
}

pub async fn push_add(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<AddBody>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    if !notify::push::endpoint_ok(&b.endpoint) || b.endpoint.len() > 1000 {
        return Err(AppError::BadRequest("That browser's push service isn't one we send to.".into()));
    }
    use base64ct::{Base64UrlUnpadded, Encoding};
    let p = Base64UrlUnpadded::decode_vec(b.keys.p256dh.trim_end_matches('=')).ok().filter(|k| k.len() == 65 && k[0] == 4);
    let a = Base64UrlUnpadded::decode_vec(b.keys.auth.trim_end_matches('=')).ok().filter(|k| k.len() == 16);
    if p.is_none() || a.is_none() {
        return Err(AppError::BadRequest("The subscription's keys aren't valid.".into()));
    }
    let count: i64 = sqlx::query_scalar("select count(*) from push_subscriptions where user_id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    if count >= 20 {
        return Err(AppError::Conflict("You have 20 devices with notifications on. Turn one off first.".into()));
    }
    let label: String = b.label.trim().chars().take(80).collect();
    let id: Uuid = sqlx::query_scalar(
        "insert into push_subscriptions (id, user_id, endpoint, p256dh, auth, label) values ($1, $2, $3, $4, $5, $6)
         on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label, failures = 0 returning id",
    )
    .bind(Uuid::now_v7())
    .bind(auth.user_id)
    .bind(&b.endpoint)
    .bind(&b.keys.p256dh)
    .bind(&b.keys.auth)
    .bind(&label)
    .fetch_one(&state.db)
    .await?;
    audit::write_logged(&state.db, Audit::person(auth.user_id, "notifications.device_added").target_named("device", &label).req(&headers)).await;
    Ok(Json(json!({ "id": id })))
}

pub async fn push_remove(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let n = sqlx::query("delete from push_subscriptions where id = $1 and user_id = $2").bind(id).bind(auth.user_id).execute(&state.db).await?.rows_affected();
    if n == 0 {
        return Err(AppError::NotFound("no such device".into()));
    }
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct EndpointBody {
    pub endpoint: String,
}

/// POST /push/unsubscribe: this browser turned notifications off.
pub async fn push_unsubscribe(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<EndpointBody>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let n = sqlx::query("delete from push_subscriptions where endpoint = $1 and user_id = $2").bind(&b.endpoint).bind(auth.user_id).execute(&state.db).await?.rows_affected();
    Ok(Json(json!({ "removed": n })))
}

/// Sends a test notification to each of the person's browsers.
pub async fn push_test(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    {
        // One test every ten seconds a person.
        use std::{collections::HashMap, sync::Mutex, time::Instant};
        static LAST: std::sync::LazyLock<Mutex<HashMap<Uuid, Instant>>> = std::sync::LazyLock::new(Default::default);
        let mut m = LAST.lock().expect("lock");
        if m.get(&auth.user_id).is_some_and(|t| t.elapsed().as_secs() < 10) {
            return Err(AppError::Conflict("A test just went out. Try again in a few seconds.".into()));
        }
        m.retain(|_, t| t.elapsed().as_secs() < 60);
        m.insert(auth.user_id, Instant::now());
    }
    // A test always goes, whatever the settings say.
    let p = notify::Prefs::from_value(json!({ "notifications": { "review": { "phone": true } } }));
    let n = notify::push_to(&state, auth.user_id, &p, Event::Review, json!({ "title": "Notifications are on", "body": "This is how a task that needs you will look.", "url": "/settings?section=notifications", "tag": "test" })).await;
    Ok(Json(json!({ "sent": n })))
}

// ---------------------------------------------------------------------------
// The gallery's server renders
// ---------------------------------------------------------------------------

/// GET /emails/preview/{kind}: review, ask, weekly, budget, receipt or
/// deleted, as the server renders it, with sample words. Signed in only.
pub async fn preview(State(state): State<AppState>, headers: HeaderMap, Path(kind): Path<String>) -> AppResult<Response> {
    perm::authed(&state, &headers).await?;
    let web = state.config.web_origin.trim_end_matches('/').to_owned();
    let settings = format!("{web}/settings?section=notifications");
    let links = notices::Links { settings: &settings, unsubscribe: Some("#unsubscribe") };
    let to = "you@example.com";
    let mail = match kind.as_str() {
        "review" => notices::review(&notices::Review {
            to, workspace: "Kirana Labs", title: "Add refund webhooks", repo: "kirana-labs/billing-api", branch: "lc/refund-webhooks",
            relay: &[("planner", "Planned"), ("coder", "Wrote"), ("tester", "Tested"), ("reviewer", "Reviewed")],
            summary: &["The payment provider now tells billing-api when a refund settles, and each order moves to Refunded on its own.".into()],
            files: &[("src/webhooks/refunds.ts".into(), 148, 0), ("src/orders/status.ts".into(), 36, 22), ("tests/webhooks/refunds.test.ts".into(), 94, 0)],
            total_files: 14, added: 590, removed: 70, tests: Some("46 tests pass.".into()), note: Some("the retry limit is a constant, and you may want it in settings.".into()),
            review_link: &format!("{web}/review/sample"), task_link: &format!("{web}/chat"), links, workspace_id: None,
        }),
        "ask" => notices::ask(&notices::Ask {
            to, workspace: "Kirana Labs", agent: "Coder", agent_key: "coder", task: "Upgrade to React 19", repo: Some("kirana-labs/dukaan-web"),
            question: "Three tests in CartDrawer fail because @testing-library/react 13 calls an API that React 19 removed. Should I move to version 16, which supports it?",
            answers: &[("Yes, move to version 16".into(), "#1".into()), ("Keep 13 and patch the three tests".into(), "#2".into())],
            task_link: &format!("{web}/chat"), links, workspace_id: None,
        }),
        "weekly" => notices::weekly(&notices::Weekly {
            to, workspace: "Kirana Labs", week_of: "14 December", merged: 64, median_minutes: Some(38), hours: (2310, Some(12000)), days: [11, 14, 9, 16, 12, 1, 1],
            groups: &[("Payments".into(), 21), ("Storefront".into(), 17), ("Platform".into(), 12), ("Mobile, Data and Security".into(), 14)],
            top_reviewer: Some(("Meera Iyer".into(), 18)), waiting: (3, 2), analytics_link: &format!("{web}/analytics"), inbox_link: &format!("{web}/inbox"),
            links, why: "You get this every Monday as an Owner of Kirana Labs.", workspace_id: None,
        }),
        "budget" => notices::budget(&notices::Budget {
            to, workspace: "Kirana Labs", group: "Payments", month: "December", used: 2496, cap: 3120, runs_out: Some("27 Dec"),
            details: &[("Top repository", "billing-api · 1,210 h".into()), ("If it reaches 100%", "New tasks wait for an admin".into())],
            billing_link: &format!("{web}/admin/billing"), links, workspace_id: None,
        }),
        "receipt" => notices::receipt(&notices::Receipt {
            to, workspace: "Kirana Labs", period: "November", number: "LC-2026-1107", paid_on: "1 December 2026",
            lines: &[("Team plan · 48 × $40".into(), 192_000), ("Extra hours · 212 × $0.25".into(), 5_300)], tax_cents: 0,
            card: "Visa ending 4242", billed_to: "Kirana Labs", pdf_link: "#pdf", invoices_link: &format!("{web}/admin/billing"), links,
        }),
        "deleted" => notices::deleted(to, "24 January", &format!("{web}/login")),
        _ => return Err(AppError::NotFound("no such email".into())),
    };
    let mut r = Html(mail.html.unwrap_or_default()).into_response();
    r.headers_mut().insert(header::CACHE_CONTROL, header::HeaderValue::from_static("no-store"));
    Ok(r)
}

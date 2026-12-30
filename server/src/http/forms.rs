//! The public site's forms: contact, job applications, trust-center
//! document requests, the apps waitlist and docs feedback. Each is rate
//! limited per address and per email, checked for bots (limit.rs), stored,
//! and sent on to the team's inbox; the sender gets a short receipt that
//! never repeats what they wrote, so nobody can use the form to mail others.

use std::time::Duration;

use axum::{
    Json, Router,
    extract::State,
    http::HeaderMap,
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::{
    error::{AppError, AppResult},
    limit::{self, Guard, Verdict},
};
use crate::{email::templates, state::AppState};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/forms/ticket", get(limit::form_ticket))
        .route("/contact/messages", post(contact))
        .route("/careers/applications", post(apply))
        .route("/trust/document-requests", post(trust))
        .route("/waitlist", post(waitlist))
        .route("/docs/feedback", post(docs_feedback))
}

/// The team's address for one inbox: LOVECODE_INBOX_<NAME>, else LOVECODE_INBOX.
pub fn inbox(name: &str) -> Option<String> {
    let var = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_owned()).filter(|v| v.contains('@'));
    var(&format!("LOVECODE_INBOX_{}", name.to_uppercase())).or_else(|| var("LOVECODE_INBOX"))
}

fn web(state: &AppState) -> String {
    state.config.web_origin.trim_end_matches('/').to_owned()
}

fn text(v: &Option<String>, max: usize) -> Option<String> {
    v.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(max).collect())
}

fn bad(msg: &str) -> AppError {
    AppError::BadRequest(msg.into())
}

/// The person's address and agent, for the row.
fn origin(headers: &HeaderMap) -> (Option<String>, Option<String>) {
    (super::session::client_ip(headers).map(|i| i.to_string()), super::session::user_agent(headers))
}

/// The signed-in person, if there is one; never required.
async fn maybe_user(state: &AppState, headers: &HeaderMap) -> Option<Uuid> {
    if super::token_from_request(headers).is_none() {
        return None;
    }
    super::perm::authed(state, headers).await.ok().map(|a| a.user_id)
}

async fn mail(state: &AppState, email: crate::email::Email) -> AppResult<()> {
    state.mailer.send(&state.db, email).await.map_err(|e| AppError::Internal(e.to_string()))
}

fn spam_check(state: &AppState, guard: &Guard) -> AppResult<Verdict> {
    limit::judge(&state.config.jwt_secret, guard, chrono::Utc::now().timestamp())
}

// ---------------------------------------------------------------------------
// Contact
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct ContactBody {
    path: String,
    name: String,
    email: String,
    #[serde(default)]
    company: Option<String>,
    #[serde(default)]
    size: Option<String>,
    #[serde(default)]
    topic: Option<String>,
    #[serde(default)]
    task: Option<String>,
    #[serde(default)]
    urgency: Option<String>,
    #[serde(default, alias = "pub")]
    publication: Option<String>,
    #[serde(default)]
    deadline: Option<String>,
    #[serde(alias = "msg")]
    message: String,
    #[serde(flatten)]
    guard: Guard,
}

const TOPICS: [&str; 6] = ["task", "github", "keys", "billing", "account", "security"];
const URGENCY: [&str; 3] = ["blocking", "slowing", "question"];
const SIZES: [&str; 5] = ["1 to 10", "11 to 50", "51 to 200", "201 to 1,000", "More than 1,000"];

/// "T-48213", a link, or a task's own /chat/<id> path.
pub fn task_ok(s: &str) -> bool {
    let s = s.trim();
    let tid = s.len() >= 5 && s[..2].eq_ignore_ascii_case("T-") && s[2..].chars().all(|c| c.is_ascii_digit());
    let link = (s.starts_with("https://") || s.starts_with("http://")) && !s.contains(char::is_whitespace) && s.len() < 500;
    let chat = s.strip_prefix("/chat/").is_some_and(|id| Uuid::parse_str(id).is_ok());
    tid || link || chat
}

/// The same checks as the page makes, and the same words.
pub fn check_contact(b: &ContactBody) -> Result<(), (&'static str, String)> {
    fn t(v: &Option<String>) -> &str {
        v.as_deref().map(str::trim).unwrap_or("")
    }
    if b.name.trim().chars().count() < 2 {
        return Err(("name", "Please tell us your name.".into()));
    }
    if !limit::email_ok(b.email.trim()) {
        return Err(("email", "Enter an email address like name@example.com.".into()));
    }
    match b.path.as_str() {
        "sales" => {
            if t(&b.company).is_empty() {
                return Err(("company", "Which company are you with?".into()));
            }
            if !t(&b.size).is_empty() && !SIZES.contains(&t(&b.size)) {
                return Err(("size", "Choose a team size from the list.".into()));
            }
        }
        "support" => {
            if !TOPICS.contains(&t(&b.topic)) {
                return Err(("topic", "Choose the closest topic.".into()));
            }
            if !t(&b.task).is_empty() && !task_ok(t(&b.task)) {
                return Err(("task", "Use a task ID like T-48213, or paste the task link.".into()));
            }
            if !t(&b.urgency).is_empty() && !URGENCY.contains(&t(&b.urgency)) {
                return Err(("urgency", "Choose how urgent it is.".into()));
            }
        }
        "press" => {
            if t(&b.publication).is_empty() {
                return Err(("pub", "Which publication or show is this for?".into()));
            }
            if !t(&b.deadline).is_empty() {
                match chrono::NaiveDate::parse_from_str(t(&b.deadline), "%Y-%m-%d") {
                    Ok(d) if d >= chrono::Utc::now().date_naive() - chrono::Days::new(1) => {}
                    Ok(_) => return Err(("deadline", "That date has passed. Choose today or later.".into())),
                    Err(_) => return Err(("deadline", "Choose a date.".into())),
                }
            }
        }
        _ => return Err(("path", "Choose sales, support or press.".into())),
    }
    let msg = b.message.trim();
    let n = msg.chars().count();
    if n < 20 {
        return Err(("msg", format!("A little more detail, please ({} more characters).", 20 - n)));
    }
    if n > 8000 {
        return Err(("msg", "Please keep it under 8,000 characters.".into()));
    }
    if limit::has_secret(msg) || limit::has_secret(t(&b.task)) {
        return Err(("msg", "This looks like it contains a key or token. Please remove it: we never need it.".into()));
    }
    if limit::links(msg) > 5 {
        return Err(("msg", "Please include no more than five links.".into()));
    }
    Ok(())
}

fn field_error(field: &str, msg: String) -> AppError {
    AppError::Detail(axum::http::StatusCode::UNPROCESSABLE_ENTITY, "invalid", msg, json!({ "field": field }))
}

/// "S-48213": the path's letter and five random digits.
fn reference(prefix: char) -> AppResult<String> {
    let mut b = [0u8; 4];
    aws_lc_rs::rand::fill(&mut b).map_err(|_| AppError::Internal("no randomness available".into()))?;
    Ok(format!("{prefix}-{}", 10000 + u32::from_le_bytes(b) % 90000))
}

/// POST /contact/messages: stores the message under a reference, sends it
/// to the right team (security reports to the security inbox) and a receipt
/// to the sender.
pub async fn contact(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<ContactBody>) -> AppResult<Json<Value>> {
    let email = b.email.trim().to_lowercase();
    let ip = limit::ip_key(&headers);
    limit::check(&[(&format!("contact:{ip}"), 5, Duration::from_secs(600)), (&format!("contact:{email}"), 3, Duration::from_secs(600))])?;
    check_contact(&b).map_err(|(f, m)| field_error(f, m))?;
    let (prefix, team) = match b.path.as_str() {
        "sales" => ('S', "sales"),
        "press" => ('M', "press"),
        _ => ('H', if b.topic.as_deref() == Some("security") { "security" } else { "support" }),
    };
    let now = chrono::Utc::now();
    if spam_check(&state, &b.guard)? == Verdict::Bot {
        // Looks sent; nothing is kept.
        return Ok(Json(json!({ "reference": reference(prefix)?, "receivedAt": now, "team": team })));
    }
    let user = maybe_user(&state, &headers).await;
    let (ip_addr, agent) = origin(&headers);
    let deadline = text(&b.deadline, 10).and_then(|d| chrono::NaiveDate::parse_from_str(&d, "%Y-%m-%d").ok());
    let id = Uuid::now_v7();
    let mut attempt = 0;
    let (reference, received): (String, chrono::DateTime<chrono::Utc>) = loop {
        let r = reference(prefix)?;
        let res = sqlx::query_scalar(
            "insert into contact_messages (id, reference, path, inbox, name, email, company, size, topic, task, urgency, publication, deadline, message, user_id, ip, user_agent)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::inet, $17)
             on conflict (reference) do nothing returning created_at",
        )
        .bind(id)
        .bind(&r)
        .bind(&b.path)
        .bind(team)
        .bind(b.name.trim())
        .bind(&email)
        .bind(text(&b.company, 200))
        .bind(text(&b.size, 40))
        .bind(text(&b.topic, 40))
        .bind(text(&b.task, 500))
        .bind(text(&b.urgency, 20))
        .bind(text(&b.publication, 200))
        .bind(deadline)
        .bind(b.message.trim())
        .bind(user)
        .bind(ip_addr.as_deref())
        .bind(agent.as_deref().map(|a| a.chars().take(300).collect::<String>()))
        .fetch_optional(&state.db)
        .await?;
        match res {
            Some(at) => break (r, at),
            None if attempt < 8 => attempt += 1,
            None => return Err(AppError::Internal("could not issue a reference".into())),
        }
    };
    let first = b.name.trim().split_whitespace().next().unwrap_or("there").to_owned();
    let eta = match team {
        "sales" => "within 1 business day",
        "press" => "within 2 business days",
        "security" => "within 2 business days",
        _ => "within 4 business hours",
    };
    // To the team, with everything they need to reply.
    if let Some(to) = inbox(team) {
        let mut lines = vec![format!("From {} <{email}>", b.name.trim())];
        for (k, v) in [("Company", &b.company), ("Team size", &b.size), ("Topic", &b.topic), ("Task", &b.task), ("Urgency", &b.urgency), ("Publication", &b.publication), ("Deadline", &b.deadline)] {
            if let Some(v) = text(v, 500) {
                lines.push(format!("{k}: {v}"));
            }
        }
        lines.push(b.message.trim().to_owned());
        lines.push(format!("Reply to {email} and quote {reference}."));
        mail(&state, templates::simple("contact", &to, format!("{reference} · {} · {}", team, b.name.trim()), &lines, ("Open the contact page", &format!("{}/contact", web(&state))), None)).await?;
    }
    // To the sender: the reference and when to expect a reply, nothing they wrote.
    let receipt = templates::simple(
        "contact_receipt",
        &email,
        format!("We got your message ({reference})"),
        &[
            format!("Thanks, {first}. Your message is with our {team} team, and a person will reply to this address {eta}."),
            format!("If you write again about the same thing, quote {reference} so it joins the same conversation."),
            "If you didn't send this, you can ignore this email.".into(),
        ],
        ("Check the status page", &format!("{}/status", web(&state))),
        None,
    );
    mail(&state, receipt).await?;
    Ok(Json(json!({ "reference": reference, "receivedAt": received, "team": team, "eta": eta })))
}

// ---------------------------------------------------------------------------
// Careers
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct ApplyBody {
    name: String,
    email: String,
    role: String,
    #[serde(default)]
    link: Option<String>,
    note: String,
    #[serde(default)]
    keep: bool,
    #[serde(flatten)]
    guard: Guard,
}

pub fn check_apply(b: &ApplyBody) -> Result<(), (&'static str, String)> {
    if b.name.trim().chars().count() < 2 {
        return Err(("name", "Please tell us your name.".into()));
    }
    if !limit::email_ok(b.email.trim()) {
        return Err(("email", "Enter an email address like name@example.com.".into()));
    }
    let role = b.role.trim();
    if role.is_empty() || role.len() > 80 || !role.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(("role", "Choose a role, or a general application.".into()));
    }
    if let Some(l) = b.link.as_deref().map(str::trim).filter(|l| !l.is_empty()) {
        let ok = (l.starts_with("https://") || l.starts_with("http://")) && url::Url::parse(l).is_ok_and(|u| u.host_str().is_some_and(|h| h.contains('.'))) && l.len() < 500;
        if !ok {
            return Err(("link", "Links should start with https:// and point to a page.".into()));
        }
    }
    let n = b.note.trim().chars().count();
    if n < 40 {
        return Err(("note", format!("A couple of sentences, please ({} more characters).", 40 - n)));
    }
    if n > 6000 {
        return Err(("note", "Please keep it under 6,000 characters.".into()));
    }
    if limit::has_secret(&b.note) {
        return Err(("note", "This looks like it contains a key or token. Please remove it.".into()));
    }
    Ok(())
}

/// POST /careers/applications: stored for 12 months (unless the person asks
/// us to keep it), sent to the hiring inbox, with a receipt to the person.
pub async fn apply(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<ApplyBody>) -> AppResult<Json<Value>> {
    let email = b.email.trim().to_lowercase();
    let ip = limit::ip_key(&headers);
    limit::check(&[(&format!("apply:{ip}"), 5, Duration::from_secs(3600)), (&format!("apply:{email}"), 3, Duration::from_secs(3600))])?;
    check_apply(&b).map_err(|(f, m)| field_error(f, m))?;
    if spam_check(&state, &b.guard)? == Verdict::Bot {
        return Ok(Json(json!({ "ok": true })));
    }
    let (ip_addr, _) = origin(&headers);
    sqlx::query("insert into job_applications (id, name, email, role, link, note, keep, ip) values ($1, $2, $3, $4, $5, $6, $7, $8::inet)")
        .bind(Uuid::now_v7())
        .bind(b.name.trim())
        .bind(&email)
        .bind(b.role.trim())
        .bind(text(&b.link, 500))
        .bind(b.note.trim())
        .bind(b.keep)
        .bind(ip_addr.as_deref())
        .execute(&state.db)
        .await?;
    if let Some(to) = inbox("hiring") {
        let mut lines = vec![format!("From {} <{email}>", b.name.trim()), format!("Role: {}", b.role.trim())];
        if let Some(l) = text(&b.link, 500) {
            lines.push(format!("Link: {l}"));
        }
        lines.push(b.note.trim().to_owned());
        mail(&state, templates::simple("application", &to, format!("Application · {} · {}", b.role.trim(), b.name.trim()), &lines, ("Open careers", &format!("{}/careers", web(&state))), None)).await?;
    }
    let first = b.name.trim().split_whitespace().next().unwrap_or("there").to_owned();
    let receipt = templates::simple(
        "application_receipt",
        &email,
        "We got your application".into(),
        &[
            format!("Thanks, {first}. A person will read it and reply within five working days."),
            "We keep applications for 12 months and then delete them, unless you ask us to keep yours longer.".into(),
        ],
        ("See open roles", &format!("{}/careers", web(&state))),
        None,
    );
    mail(&state, receipt).await?;
    Ok(Json(json!({ "ok": true })))
}

/// Deletes applications older than 12 months, every day.
pub fn spawn_jobs(db: sqlx::PgPool) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(86_400));
        loop {
            tick.tick().await;
            match sqlx::query("delete from job_applications where not keep and created_at < now() - interval '12 months'").execute(&db).await {
                Ok(r) if r.rows_affected() > 0 => tracing::info!(deleted = r.rows_affected(), "deleted job applications older than 12 months"),
                Ok(_) => {}
                Err(err) => tracing::warn!("could not delete old job applications: {err}"),
            }
        }
    });
}

// ---------------------------------------------------------------------------
// Trust center
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct TrustBody {
    email: String,
    documents: Vec<String>,
    #[serde(flatten)]
    guard: Guard,
}

/// POST /trust/document-requests: which documents, for whom.
pub async fn trust(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<TrustBody>) -> AppResult<Json<Value>> {
    let email = b.email.trim().to_lowercase();
    let ip = limit::ip_key(&headers);
    limit::check(&[(&format!("trust:{ip}"), 5, Duration::from_secs(600)), (&format!("trust:{email}"), 3, Duration::from_secs(3600))])?;
    if !limit::email_ok(&email) {
        return Err(field_error("email", "Enter a work email like name@company.com.".into()));
    }
    let docs: Vec<String> = b.documents.iter().map(|d| d.trim().chars().take(120).collect::<String>()).filter(|d| !d.is_empty()).take(20).collect();
    if docs.is_empty() {
        return Err(field_error("documents", "Choose at least one document.".into()));
    }
    let n = docs.len();
    if spam_check(&state, &b.guard)? == Verdict::Bot {
        return Ok(Json(json!({ "ok": true, "documents": n })));
    }
    let (ip_addr, _) = origin(&headers);
    sqlx::query("insert into trust_requests (id, email, documents, ip) values ($1, $2, $3, $4::inet)")
        .bind(Uuid::now_v7())
        .bind(&email)
        .bind(&docs)
        .bind(ip_addr.as_deref())
        .execute(&state.db)
        .await?;
    if let Some(to) = inbox("trust").or_else(|| inbox("security")) {
        let mut lines = vec![format!("{email} asked for:")];
        lines.extend(docs.iter().map(|d| format!("· {d}")));
        mail(&state, templates::simple("trust_request", &to, format!("Document request · {email}"), &lines, ("Open the trust center", &format!("{}/security", web(&state))), None)).await?;
    }
    let plural = if n == 1 { "document" } else { "documents" };
    let receipt = templates::simple(
        "trust_receipt",
        &email,
        format!("Your request for {n} security {plural}"),
        &[
            format!("We got your request for {n} {plural}. A person will reply to this address within one business day."),
            "Some documents need a signed NDA first; we'll say which.".into(),
        ],
        ("Open the trust center", &format!("{}/security", web(&state))),
        None,
    );
    mail(&state, receipt).await?;
    Ok(Json(json!({ "ok": true, "documents": n })))
}

// ---------------------------------------------------------------------------
// Waitlist and docs feedback
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct WaitlistBody {
    email: String,
    platforms: Vec<String>,
    #[serde(default)]
    how: Option<String>,
    #[serde(default)]
    early: bool,
    #[serde(flatten)]
    guard: Guard,
}

/// POST /waitlist: one row per email; signing up again updates it.
pub async fn waitlist(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<WaitlistBody>) -> AppResult<Json<Value>> {
    let email = b.email.trim().to_lowercase();
    let ip = limit::ip_key(&headers);
    limit::check(&[(&format!("wait:{ip}"), 10, Duration::from_secs(600)), (&format!("wait:{email}"), 5, Duration::from_secs(600))])?;
    if !limit::email_ok(&email) {
        return Err(field_error("email", "That email doesn’t look right. Check for a typo.".into()));
    }
    let mut plats: Vec<String> = b.platforms.iter().filter(|p| matches!(p.as_str(), "Mac" | "iPhone" | "Android")).cloned().collect();
    plats.dedup();
    if plats.is_empty() {
        return Err(field_error("platforms", "Choose at least one app.".into()));
    }
    if spam_check(&state, &b.guard)? == Verdict::Bot {
        return Ok(Json(json!({ "ok": true })));
    }
    let (ip_addr, _) = origin(&headers);
    sqlx::query(
        "insert into waitlist (id, email, platforms, how, early, ip) values ($1, $2, $3, $4, $5, $6::inet)
         on conflict (lower(email)) do update set platforms = excluded.platforms, how = coalesce(excluded.how, waitlist.how), early = excluded.early, updated_at = now()",
    )
    .bind(Uuid::now_v7())
    .bind(&email)
    .bind(&plats)
    .bind(text(&b.how, 100))
    .bind(b.early)
    .bind(ip_addr.as_deref())
    .execute(&state.db)
    .await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct FeedbackBody {
    page: String,
    helpful: bool,
}

/// POST /docs/feedback: "Was this page helpful?". No address or account is
/// kept with it.
pub async fn docs_feedback(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<FeedbackBody>) -> AppResult<Json<Value>> {
    let page = b.page.trim();
    if page.is_empty() || page.len() > 120 || !page.chars().all(|c| c.is_ascii_alphanumeric() || "-_/#".contains(c)) {
        return Err(bad("unknown page"));
    }
    let ip = limit::ip_key(&headers);
    // One vote per page per visitor a day; more are thanked but not counted.
    if limit::hit(&format!("docs:{ip}:{page}"), 1, Duration::from_secs(86_400)).is_err() {
        return Ok(Json(json!({ "ok": true })));
    }
    limit::check(&[(&format!("docs:{ip}"), 60, Duration::from_secs(3600))])?;
    sqlx::query("insert into docs_feedback (page, helpful) values ($1, $2)").bind(page).bind(b.helpful).execute(&state.db).await?;
    Ok(Json(json!({ "ok": true })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(path: &str, msg: &str) -> ContactBody {
        ContactBody {
            path: path.into(),
            name: "Meera Iyer".into(),
            email: "meera@kirana.example".into(),
            company: Some("Kirana".into()),
            size: None,
            topic: Some("task".into()),
            task: None,
            urgency: None,
            publication: Some("Paper".into()),
            deadline: None,
            message: msg.into(),
            guard: Guard::default(),
        }
    }

    #[test]
    fn contact_rules_match_the_page() {
        let long = "The agent stopped halfway through the task and never came back.";
        assert!(check_contact(&body("sales", long)).is_ok());
        assert!(check_contact(&body("support", long)).is_ok());
        assert!(check_contact(&body("press", long)).is_ok());
        assert_eq!(check_contact(&body("support", "too short")).unwrap_err().0, "msg");
        assert_eq!(check_contact(&body("nope", long)).unwrap_err().0, "path");
        let key = format!("{long} my key sk-abcdefghijklmnop");
        assert!(check_contact(&body("support", &key)).unwrap_err().1.contains("key or token"));
        let mut b = body("sales", long);
        b.company = None;
        assert_eq!(check_contact(&b).unwrap_err().0, "company");
        let mut b = body("support", long);
        b.task = Some("not a task".into());
        assert_eq!(check_contact(&b).unwrap_err().0, "task");
        b.task = Some("/chat/0194b0a2-4d0e-7c3a-9a51-7d2e5c7f1a10".into());
        assert!(check_contact(&b).is_ok());
        b.task = Some("T-48213".into());
        assert!(check_contact(&b).is_ok());
        let mut b = body("press", long);
        b.deadline = Some("2001-01-01".into());
        assert_eq!(check_contact(&b).unwrap_err().0, "deadline");
        let spam = format!("{long} https://a.example https://b.example https://c.example https://d.example https://e.example https://f.example");
        assert_eq!(check_contact(&body("sales", &spam)).unwrap_err().0, "msg");
    }

    #[test]
    fn references_look_like_the_design() {
        let r = reference('S').unwrap();
        assert!(r.starts_with("S-") && r.len() == 7, "{r}");
    }
}

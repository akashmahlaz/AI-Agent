#![allow(unused_must_use)]
//! Database tests for the status page, the public forms, the email lists
//! and the account endpoints. They run against TEST_DATABASE_URL through
//! the real router (rate limits, timing and all) and are skipped when it
//! isn't set.

use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use crate::{agent::AgentRegistry, codex::CodexBridge, config::Config, email::Mailer, state::AppState};

pub(super) async fn state() -> Option<AppState> {
    let url = std::env::var("TEST_DATABASE_URL").ok()?;
    let db = crate::db::connect(&url).await.expect("test database");
    crate::db::migrate(&db).await.expect("migrations");
    let config = Config {
        bind_addr: "127.0.0.1:0".parse().unwrap(),
        database_url: url,
        jwt_secret: "test-secret".into(),
        web_origin: "http://app.test".into(),
        codex_command: "codex".into(),
        access_token_ttl_seconds: 3600,
        cookie_secure: false,
        openai_api_key: None,
        default_agent_model: "m".into(),
        workspace_root: std::env::temp_dir().join("w6-tests"),
        internal_secret: None,
        jwt_audience: "lovecode".into(),
        google_client_id: None,
        google_client_secret: None,
        oauth_redirect_base: "http://api.test".into(),
        aws_region: None,
        aws_bucket_name: None,
        aws_access_key: None,
        aws_secret_key: None,
    };
    Some(AppState { codex: CodexBridge::new("codex"), agents: AgentRegistry::new(), config, db, mailer: Mailer::default() })
}

macro_rules! st {
    () => {
        match state().await {
            Some(s) => s,
            None => {
                eprintln!("TEST_DATABASE_URL not set; skipping");
                return;
            }
        }
    };
}

pub(super) async fn serve(st: &AppState) -> String {
    let app = super::router(st.clone());
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, app.into_make_service()).await.unwrap() });
    format!("http://{addr}")
}

/// A different made-up address per call, so the per-address limits of one
/// test don't trip another's.
fn ip() -> String {
    let n = Uuid::now_v7().as_u128();
    format!("198.51.{}.{}", (n >> 8) as u8, n as u8)
}

pub(super) async fn call(base: &str, method: &str, path: &str, token: &str, from: &str, body: Option<Value>) -> (u16, Value, reqwest::header::HeaderMap) {
    let c = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap();
    let mut r = c.request(method.parse().unwrap(), format!("{base}{path}")).header("user-agent", "curl/8.5.0").header("x-forwarded-for", from);
    if !token.is_empty() {
        r = r.bearer_auth(token);
    }
    if let Some(b) = body {
        r = r.json(&b);
    }
    let res = r.send().await.unwrap();
    let code = res.status().as_u16();
    let headers = res.headers().clone();
    let text = res.text().await.unwrap_or_default();
    (code, serde_json::from_str(&text).unwrap_or(Value::String(text)), headers)
}

/// A ticket old enough to pass the "typed by a person" check.
fn ticket(st: &AppState) -> String {
    super::limit::ticket(&st.config.jwt_secret, chrono::Utc::now().timestamp() - 5)
}

async fn signup(base: &str, name: &str) -> (String, String, Uuid) {
    let email = format!("{name}.{}@kirana.example", Uuid::now_v7().simple());
    let (code, v, _) = call(base, "POST", "/auth/signup", "", &ip(), Some(json!({ "email": email, "password": "a long enough password", "display_name": name, "acceptTerms": true }))).await;
    assert_eq!(code, 200, "{v}");
    (v["access_token"].as_str().unwrap().to_owned(), email, v["user"]["id"].as_str().unwrap().parse().unwrap())
}

async fn last_mail(st: &AppState, to: &str, kind: &str) -> Option<String> {
    sqlx::query_scalar("select text_body from sent_emails where lower(to_address) = lower($1) and kind = $2 order by created_at desc limit 1")
        .bind(to)
        .bind(kind)
        .fetch_optional(&st.db)
        .await
        .unwrap()
}

fn link_after(text: &str, marker: &str) -> String {
    let i = text.find(marker).expect("link in the email");
    text[i..].split_whitespace().next().unwrap().trim_end_matches(['.', ')']).to_owned()
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

#[tokio::test]
async fn the_checker_saves_rolls_up_and_answers_the_summary() {
    let st = st!();
    // Nothing outside is reached in tests.
    unsafe {
        std::env::set_var("LOVECODE_STATUS_GITHUB", "off");
        std::env::set_var("LOVECODE_STATUS_PROVIDERS", "off");
    }
    let checks = super::status::check_all(&st).await;
    assert_eq!(checks.len(), super::status::COMPONENTS.len());
    assert_eq!(checks.iter().find(|c| c.component == "database").unwrap().level, "ok");
    super::status::save(&st, &checks).await.unwrap();
    let base = serve(&st).await;
    let (code, s, h) = call(&base, "GET", "/status/summary", "", &ip(), None).await;
    assert_eq!(code, 200);
    assert!(h.get("cache-control").unwrap().to_str().unwrap().contains("max-age"));
    assert!(s["checkedAt"].as_i64().is_some());
    assert_eq!(s["every"], 30);
    assert_eq!(s["components"].as_array().unwrap().len(), 8);
    assert!(["ok", "deg", "part", "maj", "mnt"].contains(&s["state"].as_str().unwrap()));
    let n: i64 = sqlx::query_scalar("select count(*) from status_daily where day = (now() at time zone 'utc')::date").fetch_one(&st.db).await.unwrap();
    assert!(n >= 8);

    let (code, c, _) = call(&base, "GET", "/status/components", "", &ip(), None).await;
    assert_eq!(code, 200);
    assert_eq!(c["days"], 90);
    assert_eq!(c["groups"].as_array().unwrap().len(), 4);
    assert!(c["groups"][0]["components"][0]["since"].is_string());

    // Timings: the calls above went through the timing layer.
    super::status::record(42, false, chrono::Utc::now().timestamp());
    super::status::spawn_jobs(st.clone());
    tokio::time::sleep(std::time::Duration::from_millis(600)).await;
    let total: Option<i32> = sqlx::query_scalar("select max(total) from status_latency where slot > now() - interval '1 hour'").fetch_one(&st.db).await.unwrap();
    assert!(total.unwrap_or(0) >= 1);
    // A second write adds rather than replaces.
    super::status::record(42, true, chrono::Utc::now().timestamp());
    let (code, l, _) = call(&base, "GET", "/status/latency", "", &ip(), None).await;
    assert_eq!(code, 200);
    assert_eq!(l["points"].as_array().unwrap().len(), 48);

    let (code, hb, _) = call(&base, "GET", "/status/heartbeat", "", &ip(), None).await;
    assert_eq!(code, 200);
    assert!(hb["steps"].is_array());
}

#[tokio::test]
async fn incidents_need_a_status_admin_and_reach_subscribers() {
    let st = st!();
    let base = serve(&st).await;
    let (admin, admin_email, _) = signup(&base, "ops").await;
    let (someone, _, _) = signup(&base, "someone").await;
    sqlx::query("update users set role = 'admin', email_verified_at = now() where email = $1").bind(&admin_email).execute(&st.db).await.unwrap();

    // A subscriber who follows the GitHub App, confirmed.
    let sub = format!("sub.{}@reader.example", Uuid::now_v7().simple());
    let (code, v, _) = call(&base, "POST", "/status/subscribe", "", &ip(), Some(json!({ "email": sub, "components": ["github"], "ticket": ticket(&st) }))).await;
    assert_eq!(code, 200, "{v}");
    let mail = last_mail(&st, &sub, "subscribe_confirm").await.expect("confirm email");
    let confirm = link_after(&mail, "http://api.test/subscriptions/confirm/");
    let (code, _, h) = call(&base, "GET", &confirm.replace("http://api.test", ""), "", &ip(), None).await;
    assert_eq!(code, 303);
    assert!(h.get("location").unwrap().to_str().unwrap().starts_with("http://app.test/status?subscribed=1"));

    let inc = json!({ "title": "Delayed GitHub webhooks", "level": "deg", "components": ["github"], "body": "Branch lists can lag." });
    let (code, _, _) = call(&base, "POST", "/admin/status/incidents", &someone, &ip(), Some(inc.clone())).await;
    assert_eq!(code, 403);
    let (code, _, _) = call(&base, "POST", "/admin/status/incidents", "", &ip(), Some(inc.clone())).await;
    assert_eq!(code, 401);
    let (code, made, _) = call(&base, "POST", "/admin/status/incidents", &admin, &ip(), Some(inc)).await;
    assert_eq!(code, 200, "{made}");
    let id = made["id"].as_str().unwrap().to_owned();
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    let alert: Option<String> = sqlx::query_scalar("select subject from sent_emails where to_address = $1 and kind = 'status_update' order by created_at desc limit 1").bind(&sub).fetch_optional(&st.db).await.unwrap();
    assert_eq!(alert.as_deref(), Some("[Investigating] Delayed GitHub webhooks"));

    let (code, list, _) = call(&base, "GET", "/status/incidents?days=90", "", &ip(), None).await;
    assert_eq!(code, 200);
    let found = list["incidents"].as_array().unwrap().iter().find(|i| i["id"] == id.as_str()).cloned().expect("listed");
    assert!(found["endsAt"].is_null());
    assert_eq!(found["updates"][0]["label"], "Investigating");

    let (code, _, _) = call(&base, "POST", &format!("/admin/status/incidents/{id}/updates"), &admin, &ip(), Some(json!({ "label": "Resolved", "body": "All caught up." }))).await;
    assert_eq!(code, 200);
    let (_, list, _) = call(&base, "GET", "/status/incidents", "", &ip(), None).await;
    let found = list["incidents"].as_array().unwrap().iter().find(|i| i["id"] == id.as_str()).cloned().unwrap();
    assert!(found["endsAt"].is_string());
    assert_eq!(found["updates"].as_array().unwrap().len(), 2);

    // Planned maintenance shows as upcoming.
    let start = chrono::Utc::now() + chrono::Duration::days(3);
    let (code, _, _) = call(
        &base,
        "POST",
        "/admin/status/incidents",
        &admin,
        &ip(),
        Some(json!({ "kind": "maintenance", "title": "Database upgrade", "level": "mnt", "components": ["database"], "body": "Planned.", "startsAt": start, "plannedEnd": start + chrono::Duration::minutes(30), "impact": "Writes pause for a minute." })),
    )
    .await;
    assert_eq!(code, 200);
    let (_, m, _) = call(&base, "GET", "/status/maintenance", "", &ip(), None).await;
    assert!(m["maintenance"].as_array().unwrap().iter().any(|x| x["title"] == "Database upgrade"));

    // Unsubscribe asks first, then works.
    let mail = last_mail(&st, &sub, "status_update").await.unwrap();
    let un = link_after(&mail, "http://api.test/unsubscribe/").replace("http://api.test", "");
    let (code, page, _) = call(&base, "GET", &un, "", &ip(), None).await;
    assert_eq!(code, 200);
    assert!(page.as_str().unwrap().contains("Unsubscribe?"));
    let (code, _, _) = call(&base, "POST", &un, "", &ip(), None).await;
    assert_eq!(code, 200);
    let gone: bool = sqlx::query_scalar("select unsubscribed_at is not null from subscriptions where email = $1").bind(&sub).fetch_one(&st.db).await.unwrap();
    assert!(gone);
}

#[tokio::test]
async fn subscribing_is_double_opt_in_and_bots_get_nothing() {
    let st = st!();
    let base = serve(&st).await;
    let email = format!("notes.{}@reader.example", Uuid::now_v7().simple());
    // No ticket: reload.
    let (code, v, _) = call(&base, "POST", "/subscriptions/release-notes", "", &ip(), Some(json!({ "email": email }))).await;
    assert_eq!(code, 400);
    assert_eq!(v["error"], "reload");
    // The hidden field filled in: looks fine, nothing kept.
    let (code, _, _) = call(&base, "POST", "/subscriptions/release-notes", "", &ip(), Some(json!({ "email": email, "ticket": ticket(&st), "website": "x" }))).await;
    assert_eq!(code, 200);
    assert!(last_mail(&st, &email, "subscribe_confirm").await.is_none());
    // A person.
    let (code, _, _) = call(&base, "POST", "/subscriptions/release-notes", "", &ip(), Some(json!({ "email": email, "ticket": ticket(&st) }))).await;
    assert_eq!(code, 200);
    let row = sqlx::query("select confirmed_at is null as pending from subscriptions where email = $1 and list = 'release_notes'").bind(&email).fetch_one(&st.db).await.unwrap();
    assert!(row.get::<bool, _>("pending"));
    // Three tries per address in ten minutes.
    for _ in 0..2 {
        call(&base, "POST", "/subscriptions/release-notes", "", &ip(), Some(json!({ "email": email, "ticket": ticket(&st) }))).await;
    }
    let (code, v, h) = call(&base, "POST", "/subscriptions/release-notes", "", &ip(), Some(json!({ "email": email, "ticket": ticket(&st) }))).await;
    assert_eq!(code, 429, "{v}");
    assert!(h.get("retry-after").is_some());
    // Blog topics are checked.
    let (code, _, _) = call(&base, "POST", "/subscriptions/blog", "", &ip(), Some(json!({ "email": email, "topics": ["nope"], "ticket": ticket(&st) }))).await;
    assert_eq!(code, 400);
    let (code, _, _) = call(&base, "POST", "/subscriptions/blog", "", &ip(), Some(json!({ "email": email, "topics": ["engineering"], "ticket": ticket(&st) }))).await;
    assert_eq!(code, 200);
    // An unknown confirm link says it expired.
    let (code, _, _) = call(&base, "GET", "/subscriptions/confirm/not-a-token", "", &ip(), None).await;
    assert_eq!(code, 404);
}

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

#[tokio::test]
async fn contact_messages_get_a_reference_a_receipt_and_reach_the_team() {
    let st = st!();
    unsafe {
        std::env::set_var("LOVECODE_INBOX", "team@lovecode.example");
        std::env::set_var("LOVECODE_INBOX_SECURITY", "security@lovecode.example");
    }
    let base = serve(&st).await;
    let from = ip();
    let email = format!("meera.{}@kirana.example", Uuid::now_v7().simple());
    let msg = json!({ "path": "support", "name": "Meera Iyer", "email": email, "topic": "security", "urgency": "blocking", "msg": "I can read another workspace's files through the agent.", "ticket": ticket(&st) });
    let (code, v, _) = call(&base, "POST", "/contact/messages", "", &from, Some(msg.clone())).await;
    assert_eq!(code, 200, "{v}");
    let r = v["reference"].as_str().unwrap();
    assert!(r.starts_with("H-") && r.len() == 7);
    assert_eq!(v["team"], "security");
    let row = sqlx::query("select inbox, urgency from contact_messages where reference = $1").bind(r).fetch_one(&st.db).await.unwrap();
    assert_eq!(row.get::<String, _>("inbox"), "security");
    let receipt = last_mail(&st, &email, "contact_receipt").await.expect("receipt");
    assert!(receipt.contains(r));
    assert!(!receipt.contains("another workspace"), "the receipt never repeats the message");
    let team: String = sqlx::query_scalar("select text_body from sent_emails where to_address = 'security@lovecode.example' and kind = 'contact' order by created_at desc limit 1").fetch_one(&st.db).await.unwrap();
    assert!(team.contains("another workspace") && team.contains(r));

    // The key check runs on the server too.
    let mut bad = msg.clone();
    bad["msg"] = json!("Here is my key so you can look: sk-abcdefghijklmnopqrst");
    let (code, v, _) = call(&base, "POST", "/contact/messages", "", &ip(), Some(bad)).await;
    assert_eq!(code, 422);
    assert_eq!(v["detail"]["field"], "msg");
    // Five a ten minutes from one address.
    for _ in 0..4 {
        let mut m = msg.clone();
        m["email"] = json!(format!("x{}@kirana.example", Uuid::now_v7().simple()));
        call(&base, "POST", "/contact/messages", "", &from, Some(m)).await;
    }
    let (code, _, _) = call(&base, "POST", "/contact/messages", "", &from, Some(msg)).await;
    assert_eq!(code, 429);
}

#[tokio::test]
async fn applications_trust_requests_waitlist_and_feedback_are_kept() {
    let st = st!();
    unsafe { std::env::set_var("LOVECODE_INBOX", "team@lovecode.example") };
    let base = serve(&st).await;
    let email = format!("asha.{}@mail.example", Uuid::now_v7().simple());
    let (code, v, _) = call(&base, "POST", "/careers/applications", "", &ip(), Some(json!({ "name": "Asha Rao", "email": email, "role": "general", "link": "https://asha.example/work", "note": "I build developer tools and would love to help agents ship safely.", "ticket": ticket(&st) }))).await;
    assert_eq!(code, 200, "{v}");
    assert!(last_mail(&st, &email, "application_receipt").await.unwrap().contains("12 months"));
    let (code, v, _) = call(&base, "POST", "/careers/applications", "", &ip(), Some(json!({ "name": "Asha Rao", "email": email, "role": "general", "link": "ftp://x", "note": "short", "ticket": ticket(&st) }))).await;
    assert_eq!(code, 422);
    assert_eq!(v["detail"]["field"], "link");
    // The 12-month purge.
    sqlx::query("update job_applications set created_at = now() - interval '13 months' where email = $1").bind(&email).execute(&st.db).await;
    sqlx::query("delete from job_applications where not keep and created_at < now() - interval '12 months'").execute(&st.db).await.unwrap();
    let left: i64 = sqlx::query_scalar("select count(*) from job_applications where email = $1").bind(&email).fetch_one(&st.db).await.unwrap();
    assert_eq!(left, 0);

    let (code, v, _) = call(&base, "POST", "/trust/document-requests", "", &ip(), Some(json!({ "email": email, "documents": ["Security overview", "Data processing agreement"], "ticket": ticket(&st) }))).await;
    assert_eq!(code, 200, "{v}");
    assert_eq!(v["documents"], 2);
    let (code, _, _) = call(&base, "POST", "/trust/document-requests", "", &ip(), Some(json!({ "email": email, "documents": [], "ticket": ticket(&st) }))).await;
    assert_eq!(code, 422);

    for plats in [json!(["Mac"]), json!(["Mac", "Android"])] {
        let (code, _, _) = call(&base, "POST", "/waitlist", "", &ip(), Some(json!({ "email": email, "platforms": plats, "how": "Twitter", "early": true, "ticket": ticket(&st) }))).await;
        assert_eq!(code, 200);
    }
    let p: Vec<String> = sqlx::query_scalar("select platforms from waitlist where lower(email) = $1").bind(&email).fetch_one(&st.db).await.unwrap();
    assert_eq!(p, vec!["Mac", "Android"]);

    let from = ip();
    let page = format!("quickstart-{}", Uuid::now_v7().simple());
    for _ in 0..3 {
        let (code, _, _) = call(&base, "POST", "/docs/feedback", "", &from, Some(json!({ "page": page, "helpful": true }))).await;
        assert_eq!(code, 200);
    }
    let n: i64 = sqlx::query_scalar("select count(*) from docs_feedback where page = $1").bind(&page).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 1, "one vote per visitor per page");

    let (code, t, _) = call(&base, "GET", "/forms/ticket", "", &ip(), None).await;
    assert_eq!(code, 200);
    assert!(t["ticket"].as_str().unwrap().starts_with("t1."));
}

// ---------------------------------------------------------------------------
// Account
// ---------------------------------------------------------------------------

#[tokio::test]
async fn sign_up_records_the_terms_and_is_rate_limited() {
    let st = st!();
    let base = serve(&st).await;
    let (_, email, id) = signup(&base, "terms").await;
    let row = sqlx::query("select terms_version, terms_accepted_at is not null as at, onboarded_at is null as new from users where id = $1").bind(id).fetch_one(&st.db).await.unwrap();
    assert_eq!(row.get::<Option<String>, _>("terms_version").as_deref(), Some(super::account::TERMS_VERSION));
    assert!(row.get::<bool, _>("at"));
    assert!(row.get::<bool, _>("new"));
    let (code, _, _) = call(&base, "POST", "/auth/signup", "", &ip(), Some(json!({ "email": format!("x{}@k.example", Uuid::now_v7().simple()), "password": "a long enough password", "acceptTerms": false }))).await;
    assert_eq!(code, 400);
    // Three tries per email an hour (the first one above counts).
    for _ in 0..2 {
        call(&base, "POST", "/auth/signup", "", &ip(), Some(json!({ "email": email, "password": "a long enough password" }))).await;
    }
    let (code, _, _) = call(&base, "POST", "/auth/signup", "", &ip(), Some(json!({ "email": email, "password": "a long enough password" }))).await;
    assert_eq!(code, 429);
}

#[tokio::test]
async fn ten_wrong_passwords_lock_the_account_for_a_while() {
    let st = st!();
    let base = serve(&st).await;
    let (_, email, _) = signup(&base, "locky").await;
    for _ in 0..super::auth::LOCK_AFTER {
        let (code, _, _) = call(&base, "POST", "/auth/login", "", &ip(), Some(json!({ "email": email, "password": "not the password at all" }))).await;
        assert_eq!(code, 401);
    }
    let (code, v, h) = call(&base, "POST", "/auth/login", "", &ip(), Some(json!({ "email": email, "password": "a long enough password" }))).await;
    assert_eq!(code, 429, "{v}");
    assert!(h.get("retry-after").is_some());
    assert!(last_mail(&st, &email, "account_locked").await.is_some());
    // Once the wait is over, the right password works and the count resets.
    sqlx::query("update users set locked_until = now() - interval '1 second' where email = $1").bind(&email).execute(&st.db).await;
    let (code, _, _) = call(&base, "POST", "/auth/login", "", &ip(), Some(json!({ "email": email, "password": "a long enough password" }))).await;
    assert_eq!(code, 200);
    let n: i32 = sqlx::query_scalar("select failed_logins from users where email = $1").bind(&email).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 0);
}

#[tokio::test]
async fn profile_preferences_and_setup() {
    let st = st!();
    let base = serve(&st).await;
    let (tok, email, _) = signup(&base, "meera").await;
    let (_, me, _) = call(&base, "GET", "/auth/me", &tok, &ip(), None).await;
    assert_eq!(me["onboarded"], false);
    assert!(me["joinedAt"].is_string());
    assert_eq!(me["hasPassword"], true);
    call(&base, "POST", "/account/onboarded", &tok, &ip(), None).await;
    let (_, me, _) = call(&base, "GET", "/auth/me", &tok, &ip(), None).await;
    assert_eq!(me["onboarded"], true);

    let user = format!("meera-{}", &Uuid::now_v7().simple().to_string()[24..]);
    let (code, v, _) = call(&base, "PATCH", "/auth/me", &tok, &ip(), Some(json!({ "displayName": "Meera Iyer", "avatarColor": "violet", "username": user }))).await;
    assert_eq!(code, 200, "{v}");
    let (_, me, _) = call(&base, "GET", "/auth/me", &tok, &ip(), None).await;
    assert_eq!(me["display_name"], "Meera Iyer");
    assert_eq!(me["avatarColor"], "violet");
    assert_eq!(me["username"], user.as_str());
    let (other, _, _) = signup(&base, "other").await;
    let (code, v, _) = call(&base, "PATCH", "/auth/me", &other, &ip(), Some(json!({ "username": user }))).await;
    assert_eq!(code, 422);
    assert_eq!(v["detail"]["field"], "username");
    let (code, _, _) = call(&base, "PATCH", "/auth/me", &tok, &ip(), Some(json!({ "displayName": "  " }))).await;
    assert_eq!(code, 422);

    // A new email waits for its owner.
    let new = format!("meera.new.{}@kirana.example", Uuid::now_v7().simple());
    let (code, v, _) = call(&base, "PATCH", "/auth/me", &tok, &ip(), Some(json!({ "email": new }))).await;
    assert_eq!(code, 200);
    assert_eq!(v["pendingEmail"], new.as_str());
    let (_, me, _) = call(&base, "GET", "/auth/me", &tok, &ip(), None).await;
    assert_eq!(me["email"], email.to_lowercase().as_str());
    assert!(last_mail(&st, &email, "email_change_notice").await.is_some());
    let link = link_after(&last_mail(&st, &new, "email_change").await.unwrap(), "http://api.test/email-change/").replace("http://api.test", "");
    let (code, page, _) = call(&base, "GET", &link, "", &ip(), None).await;
    assert_eq!(code, 200);
    assert!(page.as_str().unwrap().contains("Use this address?"));
    let (code, _, _) = call(&base, "POST", &link, "", &ip(), None).await;
    assert_eq!(code, 200);
    let (_, me, _) = call(&base, "GET", "/auth/me", &tok, &ip(), None).await;
    assert_eq!(me["email"], new.as_str());
    let (code, _, _) = call(&base, "POST", &link, "", &ip(), None).await;
    assert_eq!(code, 404, "links work once");

    let (_, p, _) = call(&base, "GET", "/preferences", &tok, &ip(), None).await;
    assert_eq!(p["defaultEffort"], "auto");
    assert_eq!(p["sendWithEnter"], true);
    let (code, p, _) = call(&base, "PUT", "/preferences", &tok, &ip(), Some(json!({ "defaultEffort": "deep", "timeZone": "Asia/Kolkata", "sendWithEnter": false }))).await;
    assert_eq!(code, 200);
    assert_eq!(p["defaultEffort"], "deep");
    let (_, p, _) = call(&base, "PUT", "/preferences", &tok, &ip(), Some(json!({ "quietHours": { "on": true, "from": "21:00", "to": "06:00" } }))).await;
    assert_eq!(p["timeZone"], "Asia/Kolkata", "other keys stay");
    assert_eq!(p["quietHours"]["from"], "21:00");
    let (code, _, _) = call(&base, "PUT", "/preferences", &tok, &ip(), Some(json!({ "defaultEffort": "max" }))).await;
    assert_eq!(code, 400);
    let (code, _, _) = call(&base, "GET", "/preferences", "", &ip(), None).await;
    assert_eq!(code, 401);
}

#[tokio::test]
async fn export_delete_chats_and_close_the_account_with_a_way_back() {
    let st = st!();
    let base = serve(&st).await;
    let (tok, email, id) = signup(&base, "leaving").await;
    let (code, c, _) = call(&base, "POST", "/agent/conversations", &tok, &ip(), Some(json!({ "title": "Fix rounding" }))).await;
    assert_eq!(code, 200, "{c}");
    let conv = c["_id"].as_str().unwrap().to_owned();
    call(&base, "POST", &format!("/agent/conversations/{conv}/messages"), &tok, &ip(), Some(json!({ "role": "user", "content": "split invoices round wrong" }))).await;

    let (code, ex, h) = call(&base, "GET", "/account/export", &tok, &ip(), None).await;
    assert_eq!(code, 200);
    assert!(h.get("content-disposition").unwrap().to_str().unwrap().contains("attachment"));
    assert_eq!(ex["account"]["email"], email.to_lowercase().as_str());
    assert_eq!(ex["chats"][0]["messages"][0]["content"], "split invoices round wrong");
    assert!(!ex.to_string().contains("password_hash"));

    let (code, d, _) = call(&base, "DELETE", "/agent/conversations", &tok, &ip(), None).await;
    assert_eq!(code, 200);
    assert_eq!(d["deleted"], 1);

    let (code, v, _) = call(&base, "POST", "/account/delete", &tok, &ip(), Some(json!({ "password": "wrong" }))).await;
    assert_eq!(code, 403);
    assert_eq!(v["detail"]["needs"], "password");
    let (code, v, _) = call(&base, "POST", "/account/delete", &tok, &ip(), Some(json!({ "password": "a long enough password" }))).await;
    assert_eq!(code, 200, "{v}");
    let (code, _, _) = call(&base, "GET", "/auth/me", &tok, &ip(), None).await;
    assert_eq!(code, 401, "signed out everywhere");
    let (code, v, _) = call(&base, "POST", "/auth/login", "", &ip(), Some(json!({ "email": email, "password": "a long enough password" }))).await;
    assert_eq!(code, 403);
    assert_eq!(v["error"], "account_closed");

    let link = link_after(&last_mail(&st, &email, "account_deleted").await.unwrap(), "http://api.test/account/restore/").replace("http://api.test", "");
    let (code, _, _) = call(&base, "GET", &link.replace("account/restore/", "account/restore/x"), "", &ip(), None).await;
    assert_eq!(code, 404);
    let (code, _, _) = call(&base, "POST", &link, "", &ip(), None).await;
    assert_eq!(code, 200);
    let (code, _, _) = call(&base, "POST", "/auth/login", "", &ip(), Some(json!({ "email": email, "password": "a long enough password" }))).await;
    assert_eq!(code, 200, "restored");

    // After 30 days it's gone for good.
    sqlx::query("update users set deletion_scheduled_at = now() - interval '1 minute' where id = $1").bind(id).execute(&st.db).await.unwrap();
    super::account::purge(&st.db).await.unwrap();
    let left: i64 = sqlx::query_scalar("select count(*) from users where id = $1").bind(id).fetch_one(&st.db).await.unwrap();
    assert_eq!(left, 0);
}

// ---------------------------------------------------------------------------
// Settings: usage and the workspace danger zone
// ---------------------------------------------------------------------------

#[tokio::test]
async fn owners_pause_export_and_delete_a_team_workspace() {
    let st = st!();
    let base = serve(&st).await;
    let (owner, _, _) = signup(&base, "owner").await;
    let (other, _, _) = signup(&base, "member").await;
    let slug = format!("ws-{}", &Uuid::now_v7().simple().to_string()[20..]);
    let (code, w, _) = call(&base, "POST", "/workspaces", &owner, &ip(), Some(json!({ "name": "Kirana Labs", "slug": slug, "groups": [], "repos": [], "plan": "trial" }))).await;
    assert_eq!(code, 200, "{w}");
    let ws = w["id"].as_str().unwrap().to_owned();

    // Usage reads the runs of the current workspace.
    let (code, u, _) = call(&base, "GET", "/me/usage", &owner, &ip(), None).await;
    assert_eq!(code, 200, "{u}");
    assert!(u["days"].is_array());
    let (code, _, _) = call(&base, "GET", "/me/usage?month=bad", &owner, &ip(), None).await;
    assert_eq!(code, 400);

    // Only the owner.
    let (code, _, _) = call(&base, "POST", &format!("/workspaces/{ws}/pause"), &other, &ip(), None).await;
    assert_eq!(code, 403);
    let (code, _, _) = call(&base, "POST", &format!("/workspaces/{ws}/pause"), &owner, &ip(), None).await;
    assert_eq!(code, 200);
    let (_, d, _) = call(&base, "GET", &format!("/workspaces/{ws}/danger"), &owner, &ip(), None).await;
    assert!(d["pausedAt"].is_string());
    let uid: Uuid = sqlx::query_scalar("select user_id from workspace_members where workspace_id = $1::uuid and role = 'owner'").bind(&ws).fetch_one(&st.db).await.unwrap();
    sqlx::query("update users set current_workspace_id = $1::uuid where id = $2").bind(&ws).bind(uid).execute(&st.db).await.unwrap();
    super::perm::changed();
    let err = super::workspace_danger::refuse_if_paused(&st, uid, None).await.unwrap_err();
    assert!(err.to_string().contains("workspace_paused"));
    call(&base, "POST", &format!("/workspaces/{ws}/resume"), &owner, &ip(), None).await;
    assert!(super::workspace_danger::refuse_if_paused(&st, uid, None).await.is_ok());

    let (code, ex, h) = call(&base, "GET", &format!("/workspaces/{ws}/export"), &owner, &ip(), None).await;
    assert_eq!(code, 200);
    assert!(h.get("content-disposition").is_some());
    assert_eq!(ex["workspace"]["name"], "Kirana Labs");

    let (code, _, _) = call(&base, "POST", &format!("/workspaces/{ws}/delete"), &owner, &ip(), Some(json!({ "confirm": "delete nope" }))).await;
    assert_eq!(code, 400);
    let (code, v, _) = call(&base, "POST", &format!("/workspaces/{ws}/delete"), &owner, &ip(), Some(json!({ "confirm": format!("delete {slug}") }))).await;
    assert_eq!(code, 200, "{v}");
    assert!(v["deleteOn"].is_string());
    let (code, _, _) = call(&base, "POST", &format!("/workspaces/{ws}/restore"), &owner, &ip(), None).await;
    assert_eq!(code, 200);
    let (_, d, _) = call(&base, "GET", &format!("/workspaces/{ws}/danger"), &owner, &ip(), None).await;
    assert!(d["deleteOn"].is_null());
}

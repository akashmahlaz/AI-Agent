#![allow(unused_must_use, dead_code)]
//! Database tests for the admin console's audit log, API tokens, security
//! settings and single sign-on. Like tests_db, they run against the
//! Postgres in TEST_DATABASE_URL and are skipped when it isn't set.

use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{audit_dest, audit_read, auth, error::AppError, invites, perm, workspaces};
use crate::{agent::AgentRegistry, codex::CodexBridge, config::Config, email::Mailer, state::AppState};

async fn state() -> Option<AppState> {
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
        workspace_root: std::env::temp_dir().join("w3-tests"),
        internal_secret: None,
        jwt_audience: "operon".into(),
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

fn h(token: &str) -> HeaderMap {
    let mut h = HeaderMap::new();
    h.insert(header::AUTHORIZATION, HeaderValue::from_str(&format!("Bearer {token}")).unwrap());
    h.insert(header::USER_AGENT, HeaderValue::from_static("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0 Safari/537.36"));
    h.insert("x-forwarded-for", HeaderValue::from_static("203.0.113.9"));
    h
}

struct Person {
    id: Uuid,
    email: String,
    token: String,
}

async fn person(st: &AppState, name: &str) -> Person {
    let email = format!("{name}.{}@kirana.example", Uuid::now_v7().simple());
    let body = serde_json::from_value(json!({ "email": email, "password": "a long enough password", "display_name": name })).unwrap();
    let (_, Json(res)) = auth::signup(State(st.clone()), h("x"), Json(body)).await.unwrap();
    let v = serde_json::to_value(&res).unwrap();
    Person { id: v["user"]["id"].as_str().unwrap().parse().unwrap(), email, token: v["access_token"].as_str().unwrap().to_owned() }
}

fn body<T: serde::de::DeserializeOwned>(v: Value) -> Json<T> {
    Json(serde_json::from_value(v).unwrap())
}

fn status(e: &AppError) -> StatusCode {
    match e {
        AppError::Unauthorized => StatusCode::UNAUTHORIZED,
        AppError::Forbidden(_) => StatusCode::FORBIDDEN,
        AppError::NotFound(_) => StatusCode::NOT_FOUND,
        AppError::Conflict(_) => StatusCode::CONFLICT,
        AppError::BadRequest(_) => StatusCode::BAD_REQUEST,
        AppError::Detail(s, _, _, _) => *s,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

async fn audit_count(st: &AppState, ws: Option<Uuid>, kind: &str) -> i64 {
    sqlx::query("select count(*) as n from audit_logs where action = $1 and ($2::uuid is null or workspace_id = $2)")
        .bind(kind)
        .bind(ws)
        .fetch_one(&st.db)
        .await
        .unwrap()
        .get("n")
}

/// A team workspace owned by `owner`, with one group on one repository.
async fn team(st: &AppState, owner: &Person, invite: &[&str]) -> (Uuid, Uuid) {
    let slug = format!("kirana-{}", &Uuid::now_v7().simple().to_string()[20..]);
    let Json(v) = workspaces::create(
        State(st.clone()),
        h(&owner.token),
        body(json!({
            "name": "Kirana Labs", "slug": slug, "emailDomain": "kirana.example",
            "groups": [{ "name": "Payments", "colour": "#ff8a5c", "emails": invite, "repos": ["kirana-labs/billing-api"] }],
            "repos": ["kirana-labs/billing-api", "kirana-labs/dukaan-web"], "plan": "trial"
        })),
    )
    .await
    .unwrap();
    (v["id"].as_str().unwrap().parse().unwrap(), v["groups"][0]["id"].as_str().unwrap().parse().unwrap())
}

/// The invite link mailed to an address: its token.
async fn mailed_token(st: &AppState, to: &str) -> String {
    let text: String = sqlx::query("select text_body from sent_emails where to_address = $1 and kind = 'invite' order by created_at desc limit 1")
        .bind(to.to_lowercase())
        .fetch_one(&st.db)
        .await
        .unwrap()
        .get("text_body");
    text.split("/invite/").nth(1).unwrap().split_whitespace().next().unwrap().to_owned()
}

async fn crew(st: &AppState) -> (Uuid, Uuid, Person, Person, Person) {
    let owner = person(st, "Owner").await;
    let admin = person(st, "Admin").await;
    let member = person(st, "Member").await;
    let (ws, group) = team(st, &owner, &[&admin.email, &member.email]).await;
    workspaces::open(State(st.clone()), h(&owner.token), Path(ws)).await.unwrap();
    for p in [&admin, &member] {
        let t = mailed_token(st, &p.email).await;
        invites::accept(State(st.clone()), h(&p.token), Path(t)).await.unwrap();
    }
    workspaces::set_role(State(st.clone()), h(&owner.token), Path((ws, admin.id)), body(json!({ "role": "admin" }))).await.unwrap();
    (ws, group, owner, admin, member)
}

fn q(v: Value) -> Query<audit_read::Filters> {
    Query(serde_json::from_value(v).unwrap())
}

#[tokio::test]
async fn the_audit_log_filters_pages_and_explains_each_event() {
    let st = st!();
    let (ws, _group, owner, admin, member) = crew(&st).await;
    // A role change with a reason-less before/after, then a sign-in by the member.
    workspaces::set_role(State(st.clone()), h(&owner.token), Path((ws, member.id)), body(json!({ "role": "viewer" }))).await.unwrap();
    auth::login(State(st.clone()), h("x"), body(json!({ "email": member.email, "password": "a long enough password" }))).await.unwrap();

    let Json(all) = audit_read::events(State(st.clone()), h(&admin.token), Path(ws), q(json!({}))).await.unwrap();
    let evs = all["events"].as_array().unwrap();
    assert!(evs.len() >= 5, "{all}");
    // Newest first, and the member's own sign-in is in the workspace's log.
    assert_eq!(evs[0]["action"], "auth.signed_in");
    assert_eq!(evs[0]["type"], "signin");
    assert_eq!(evs[0]["actor"]["id"], json!(member.id));
    assert_eq!(evs[0]["ip"], "203.0.113.9");
    let role = evs.iter().find(|e| e["action"] == "member.role_changed" && e["target"]["id"] == json!(member.id)).unwrap();
    assert_eq!(role["type"], "people");
    assert!(role["text"].as_str().unwrap().contains("to viewer"), "{role}");
    assert_eq!(role["changes"][0]["field"], "role");

    // Types, person, agents, search and paging.
    let Json(people) = audit_read::events(State(st.clone()), h(&admin.token), Path(ws), q(json!({ "types": "people" }))).await.unwrap();
    assert!(people["events"].as_array().unwrap().iter().all(|e| e["type"] == "people"));
    let Json(mine) = audit_read::events(State(st.clone()), h(&admin.token), Path(ws), q(json!({ "person": member.id }))).await.unwrap();
    assert!(mine["events"].as_array().unwrap().iter().all(|e| e["actor"]["id"] == json!(member.id)));
    let Json(agents) = audit_read::events(State(st.clone()), h(&admin.token), Path(ws), q(json!({ "person": "agents" }))).await.unwrap();
    assert!(agents["events"].as_array().unwrap().iter().all(|e| e["actor"]["kind"] != "person"));
    let Json(found) = audit_read::events(State(st.clone()), h(&admin.token), Path(ws), q(json!({ "q": "203.0.113.9 signed" }))).await.unwrap();
    assert!(!found["events"].as_array().unwrap().is_empty());
    let Json(none) = audit_read::events(State(st.clone()), h(&admin.token), Path(ws), q(json!({ "q": "nothing-like-this" }))).await.unwrap();
    assert!(none["events"].as_array().unwrap().is_empty());
    let Json(p1) = audit_read::events(State(st.clone()), h(&admin.token), Path(ws), q(json!({ "limit": 2 }))).await.unwrap();
    let cursor = p1["next"].as_str().unwrap().to_owned();
    let Json(p2) = audit_read::events(State(st.clone()), h(&admin.token), Path(ws), q(json!({ "limit": 2, "cursor": cursor }))).await.unwrap();
    assert_ne!(p1["events"][1]["id"], p2["events"][0]["id"]);
    assert_eq!(p2["events"][0]["id"], evs[2]["id"]);

    // One event, the histogram, the people.
    let id: Uuid = role["id"].as_str().unwrap().parse().unwrap();
    let Json(one) = audit_read::event(State(st.clone()), h(&admin.token), Path((ws, id))).await.unwrap();
    assert_eq!(one["event"]["id"], role["id"]);
    let Json(hist) = audit_read::histogram(State(st.clone()), h(&admin.token), Path(ws), q(json!({ "tz": "Asia/Kolkata" }))).await.unwrap();
    assert_eq!(hist["total"].as_i64().unwrap(), evs.len() as i64);
    assert!(hist["totals"]["people"].as_i64().unwrap() >= 1);
    assert!(audit_read::histogram(State(st.clone()), h(&admin.token), Path(ws), q(json!({ "tz": "Mars/Olympus" }))).await.is_err());
    let Json(act) = audit_read::actors(State(st.clone()), h(&admin.token), Path(ws), q(json!({}))).await.unwrap();
    assert!(act["people"].as_array().unwrap().iter().any(|p| p["id"] == json!(member.id)));

    // Only people who may read it; exporting needs its own permission.
    let e = audit_read::events(State(st.clone()), h(&member.token), Path(ws), q(json!({}))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::FORBIDDEN);
    let res = audit_read::export_csv(State(st.clone()), h(&admin.token), Path(ws), q(json!({ "cols": "time,actor,type,id", "types": "people" }))).await.unwrap();
    let n: usize = res.headers()["x-event-count"].to_str().unwrap().parse().unwrap();
    let csv = String::from_utf8(axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap().to_vec()).unwrap();
    let lines: Vec<&str> = csv.lines().collect();
    assert_eq!(lines[0], "Time (UTC),Who,Type,Event ID");
    assert_eq!(lines.len(), n + 1);
    assert!(lines[1..].iter().all(|l| l.split(',').nth(2) == Some("people")));
    assert_eq!(audit_count(&st, Some(ws), "audit.exported").await, 1);
}

#[tokio::test]
async fn nobody_can_edit_or_delete_the_log_and_retention_keeps_a_year() {
    let st = st!();
    let p = person(&st, "Dara").await;
    let (ws, _) = team(&st, &p, &[]).await;
    let id: Uuid = sqlx::query_scalar("select id from audit_logs where workspace_id = $1 limit 1").bind(ws).fetch_one(&st.db).await.unwrap();
    assert!(sqlx::query("update audit_logs set action = 'x' where id = $1").bind(id).execute(&st.db).await.is_err());
    assert!(sqlx::query("delete from audit_logs where id = $1").bind(id).execute(&st.db).await.is_err());
    // Even with the retention switch, a recent row stays.
    let mut tx = st.db.begin().await.unwrap();
    sqlx::query("select set_config('lovecode.audit_retention', 'on', true)").execute(&mut *tx).await.unwrap();
    assert!(sqlx::query("delete from audit_logs where id = $1").bind(id).execute(&mut *tx).await.is_err());
    tx.rollback().await.unwrap();
    // A row from over a year ago goes with the retention job.
    let old = Uuid::now_v7();
    sqlx::query("insert into audit_logs (id, action, workspace_id, created_at) values ($1, 'workspace.updated', $2, now() - interval '400 days')").bind(old).bind(ws).execute(&st.db).await.unwrap();
    assert!(audit_read::retention(&st.db).await.unwrap() >= 1);
    let left: i64 = sqlx::query_scalar("select count(*) from audit_logs where id = $1").bind(old).fetch_one(&st.db).await.unwrap();
    assert_eq!(left, 0);
}

/// A tiny HTTPS-endpoint stand-in: records each POST and answers `code`.
async fn hook(code: u16) -> (String, std::sync::Arc<std::sync::Mutex<Vec<(String, String)>>>) {
    use axum::{routing::post, Router};
    let got = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let g = got.clone();
    let app = Router::new().route(
        "/hook",
        post(move |headers: HeaderMap, body: String| {
            let g = g.clone();
            async move {
                g.lock().unwrap().push((headers["lovecode-signature"].to_str().unwrap().to_owned(), body));
                StatusCode::from_u16(code).unwrap()
            }
        }),
    );
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    (format!("http://localhost:{}/hook", addr.port()), got)
}

#[tokio::test]
async fn events_stream_live_and_to_a_signed_https_endpoint() {
    let st = st!();
    audit_dest::ALLOW_LOCAL.store(true, std::sync::atomic::Ordering::Relaxed);
    let (ws, _group, owner, admin, member) = crew(&st).await;
    let (url, got) = hook(200).await;

    // Members can't add destinations; admins can, and the secret shows once.
    let e = audit_dest::create(State(st.clone()), h(&member.token), Path(ws), body(json!({ "kind": "https", "config": { "url": url } }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::FORBIDDEN);
    let Json(d) = audit_dest::create(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "kind": "https", "config": { "url": url } }))).await.unwrap();
    let secret = d["secret"].as_str().unwrap().to_owned();
    assert!(secret.starts_with("whsec_"));
    let Json(list) = audit_dest::list(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    assert!(list["destinations"][0].get("secret").is_none());
    assert!(list.to_string().find(&secret).is_none());

    // A test event goes out at once.
    let did: Uuid = d["id"].as_str().unwrap().parse().unwrap();
    let Json(t) = audit_dest::test(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "id": did }))).await.unwrap();
    assert_eq!(t["ok"], true, "{t}");

    // The live stream hears new rows once they commit.
    let mut rx = audit_read::live_for_tests(&st.db);
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    workspaces::set_role(State(st.clone()), h(&owner.token), Path((ws, member.id)), body(json!({ "role": "viewer" }))).await.unwrap();
    let fresh = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            let f = rx.recv().await.unwrap();
            if f.workspace_id == Some(ws) {
                return f;
            }
        }
    })
    .await
    .unwrap();
    assert_eq!(fresh.category, "people");

    // The worker delivers what's new, each POST signed with the secret.
    tokio::time::sleep(std::time::Duration::from_secs(6)).await;
    audit_dest::deliver_all(&st.db).await.unwrap();
    let seen = got.lock().unwrap().clone();
    let (sig, body0) = seen.iter().find(|(_, b)| b.contains("member.role_changed")).cloned().unwrap();
    let t: i64 = sig.split(',').next().unwrap().trim_start_matches("t=").parse().unwrap();
    assert_eq!(sig, audit_dest::signature(&secret, t, &body0));
    let Json(after) = audit_dest::list(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    assert!(after["destinations"][0]["lastDeliveryAt"].is_string());

    // Stop, then Undo.
    audit_dest::stop(State(st.clone()), h(&admin.token), Path((ws, did))).await.unwrap();
    let Json(l2) = audit_dest::list(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    assert!(l2["destinations"].as_array().unwrap().is_empty());
    audit_dest::restore(State(st.clone()), h(&admin.token), Path((ws, did))).await.unwrap();

    // A failing endpoint keeps its place and says why.
    let (bad, _) = hook(403).await;
    let Json(d2) = audit_dest::create(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "kind": "https", "config": { "url": bad } }))).await.unwrap();
    workspaces::set_role(State(st.clone()), h(&owner.token), Path((ws, member.id)), body(json!({ "role": "member" }))).await.unwrap();
    tokio::time::sleep(std::time::Duration::from_secs(6)).await;
    audit_dest::deliver_all(&st.db).await.unwrap();
    let err: Option<String> = sqlx::query_scalar("select last_error from audit_destinations where id = $1").bind(d2["id"].as_str().unwrap().parse::<Uuid>().unwrap()).fetch_one(&st.db).await.unwrap();
    assert!(err.unwrap().starts_with("403"));
}

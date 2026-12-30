#![allow(unused_must_use, dead_code)]
//! Database tests for the admin console's audit log, API tokens, security
//! settings and single sign-on. Like tests_db, they run against the
//! Postgres in TEST_DATABASE_URL and are skipped when it isn't set.

use axum::{
    Json,
    response::IntoResponse,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{audit_dest, audit_read, auth, error::AppError, invites, perm, security, sso, tokens, workspaces};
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
    // These accounts all sign up from 203.0.113.9 (the sessions and audit
    // checks read it), so the sign-up limit for that address starts over.
    super::limit::clear("signup:ip:203.0.113.9");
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

/// The real router on a local port, for calls that go through middleware.
async fn serve(st: &AppState) -> String {
    let app = super::router(st.clone());
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, app.into_make_service()).await.unwrap() });
    format!("http://{addr}")
}

async fn call(base: &str, method: &str, path: &str, token: &str, body: Option<Value>) -> (u16, Value) {
    let c = reqwest::Client::new();
    let mut r = c.request(method.parse().unwrap(), format!("{base}{path}")).bearer_auth(token).header("user-agent", "curl/8.5.0");
    if let Some(b) = body {
        r = r.json(&b);
    }
    let res = r.send().await.unwrap();
    let code = res.status().as_u16();
    (code, res.json().await.unwrap_or(Value::Null))
}

#[tokio::test]
async fn service_accounts_work_within_their_scopes_rotate_and_revoke() {
    let st = st!();
    let (ws, group, owner, admin, member) = crew(&st).await;
    let base = serve(&st).await;

    // Only roles that manage tokens see them.
    let e = tokens::list_accounts(State(st.clone()), h(&member.token), Path(ws)).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::FORBIDDEN);
    // Checks the dialog makes, on the server too.
    let bad = tokens::create_account(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "name": "ci-bot", "groupId": group, "role": "member", "repos": ["dukaan-web"], "scopes": ["start"], "expiresInDays": 90 }))).await.unwrap_err();
    assert_eq!(status(&bad), StatusCode::BAD_REQUEST);
    let never = tokens::create_account(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "name": "ci-bot", "groupId": group, "role": "member", "repos": ["billing-api"], "scopes": ["start"], "expiresInDays": 9999 }))).await.unwrap_err();
    assert_eq!(status(&never), StatusCode::BAD_REQUEST);

    let Json(made) = tokens::create_account(
        State(st.clone()),
        h(&admin.token),
        Path(ws),
        body(json!({ "name": "ci-bot", "description": "Nightly fixes", "groupId": group, "role": "member", "repos": ["billing-api"], "scopes": ["start", "read"], "expiresInDays": 90 })),
    )
    .await
    .unwrap();
    let token = made["token"].as_str().unwrap().to_owned();
    let sid: Uuid = made["account"]["id"].as_str().unwrap().parse().unwrap();
    assert!(token.starts_with("lcsa_"));
    assert_eq!(made["fingerprint"].as_str().unwrap().split(':').count(), 16);
    assert_eq!(made["account"]["repos"], json!(["kirana-labs/billing-api"]));
    // Same name again: refused.
    let dup = tokens::create_account(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "name": "ci-bot", "groupId": group, "role": "viewer", "repos": ["billing-api"], "scopes": ["read"], "expiresInDays": 30 }))).await.unwrap_err();
    assert_eq!(status(&dup), StatusCode::CONFLICT);
    // Only the hash is kept.
    let stored: i64 = sqlx::query_scalar("select count(*) from api_tokens where hash = $1 or name = $1").bind(&token).fetch_one(&st.db).await.unwrap();
    assert_eq!(stored, 0);

    // It may start and read tasks...
    let (c, list) = call(&base, "GET", "/agent/conversations", &token, None).await;
    assert_eq!(c, 200, "{list}");
    let (c, task) = call(&base, "POST", "/agent/conversations", &token, Some(json!({ "title": "Retry the failed GST migration" }))).await;
    assert_eq!(c, 200, "{task}");
    // ...but not anything else, never a pull request, and only here.
    let (c, _) = call(&base, "GET", &format!("/workspaces/{ws}/members"), &token, None).await;
    assert_eq!(c, 403);
    let tid = task["_id"].as_str().unwrap();
    let (c, why) = call(&base, "POST", &format!("/agent/conversations/{tid}/pull-request"), &token, Some(json!({}))).await;
    assert_eq!(c, 403);
    assert!(why["message"].as_str().unwrap().contains("pull request"));
    let (c, _) = call(&base, "GET", "/admin/usage", &token, None).await;
    assert_eq!(c, 403);
    // Its repositories are its own list.
    let sa_user: Uuid = sqlx::query_scalar("select user_id from service_accounts where id = $1").bind(sid).fetch_one(&st.db).await.unwrap();
    assert_eq!(perm::group_repos(&st.db, ws, sa_user).await.unwrap(), vec!["kirana-labs/billing-api".to_owned()]);
    // It isn't a member: the people list doesn't show it.
    let Json(people) = workspaces::members(State(st.clone()), h(&owner.token), Path(ws), Query(serde_json::from_value(json!({})).unwrap())).await.unwrap();
    assert!(!people.to_string().contains("ci-bot"));

    // Calls are counted, by where they came from; what it did is in the log as itself.
    tokens::flush_calls(&st.db).await.unwrap();
    let Json(l) = tokens::list_accounts(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    let a = &l["accounts"][0];
    assert_eq!(a["calls"][13], 2);
    assert_eq!(a["uses"][0]["source"], "curl");
    assert!(a["lastUsedAt"].is_string());
    let kinds: Vec<String> = sqlx::query_scalar("select actor_kind from audit_logs where user_id = $1 order by created_at").bind(sa_user).fetch_all(&st.db).await.unwrap();
    assert!(kinds.len() >= 3 && kinds.iter().all(|k| k == "service_account"), "{kinds:?}");
    assert!(a["recent"].as_array().unwrap().iter().any(|r| r["failed"] == true));

    // Rotation with an overlap: both work, then only the new one after Stop now.
    let Json(r1) = tokens::rotate(State(st.clone()), h(&admin.token), Path((ws, sid)), body(json!({ "overlapHours": 24 }))).await.unwrap();
    let second = r1["token"].as_str().unwrap().to_owned();
    assert!(r1["oldStopsAt"].is_string());
    assert_eq!(call(&base, "GET", "/agent/conversations", &token, None).await.0, 200);
    assert_eq!(call(&base, "GET", "/agent/conversations", &second, None).await.0, 200);
    let Json(r2) = tokens::rotate(State(st.clone()), h(&admin.token), Path((ws, sid)), body(json!({ "overlapHours": 0 }))).await.unwrap();
    let third = r2["token"].as_str().unwrap().to_owned();
    assert_eq!(call(&base, "GET", "/agent/conversations", &token, None).await.0, 401);
    assert_eq!(call(&base, "GET", "/agent/conversations", &second, None).await.0, 401);
    assert_eq!(call(&base, "GET", "/agent/conversations", &third, None).await.0, 200);

    // A refusal from further in (its role can't read the log) is logged too.
    let Json(aud) = tokens::create_account(
        State(st.clone()),
        h(&admin.token),
        Path(ws),
        body(json!({ "name": "log-reader", "groupId": group, "role": "member", "repos": ["billing-api"], "scopes": ["audit"], "expiresInDays": 30 })),
    )
    .await
    .unwrap();
    let at = aud["token"].as_str().unwrap();
    let (c, _) = call(&base, "GET", &format!("/workspaces/{ws}/audit/events"), at, None).await;
    assert_eq!(c, 403);
    let why: Option<String> = sqlx::query_scalar("select after->>'path' from audit_logs where action = 'api.refused' and workspace_id = $1 order by created_at desc limit 1").bind(ws).fetch_one(&st.db).await.unwrap();
    assert_eq!(why.as_deref(), Some(format!("/workspaces/{ws}/audit/events").as_str()));

    // Revoke needs its name typed; then every token stops at once.
    assert!(tokens::revoke_account(State(st.clone()), h(&admin.token), Path((ws, sid)), Some(body(json!({ "confirm": "ci" })))).await.is_err());
    tokens::revoke_account(State(st.clone()), h(&admin.token), Path((ws, sid)), Some(body(json!({ "confirm": "ci-bot" })))).await.unwrap();
    assert_eq!(call(&base, "GET", "/agent/conversations", &third, None).await.0, 401);
    assert_eq!(audit_count(&st, Some(ws), "service_account.revoked").await, 1);
}

#[tokio::test]
async fn personal_tokens_act_as_their_person_and_stop_with_them() {
    let st = st!();
    let (ws, _group, owner, admin, member) = crew(&st).await;
    let base = serve(&st).await;
    let Json(t) = tokens::create_mine(State(st.clone()), h(&member.token), body(json!({ "workspaceId": ws, "name": "local scripts", "scopes": ["read"], "expiresInDays": 90 }))).await.unwrap();
    let token = t["token"].as_str().unwrap().to_owned();
    assert!(token.starts_with("lcp_"));
    // A member can't hand a token more than their role allows.
    let e = tokens::create_mine(State(st.clone()), h(&member.token), body(json!({ "workspaceId": ws, "name": "x", "scopes": ["audit"], "expiresInDays": 30 }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::FORBIDDEN);
    assert_eq!(call(&base, "GET", "/agent/conversations", &token, None).await.0, 200);
    // Read only: it can't start a task.
    assert_eq!(call(&base, "POST", "/agent/conversations", &token, Some(json!({ "title": "x" }))).await.0, 403);
    // A token can't make tokens.
    assert_eq!(call(&base, "POST", "/me/tokens", &token, Some(json!({ "workspaceId": ws, "name": "y", "scopes": ["read"], "expiresInDays": 30 }))).await.0, 403);

    // Admins see every person's tokens.
    let Json(l) = tokens::list_personal(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    assert_eq!(l["tokens"][0]["user"]["id"], json!(member.id));
    assert_eq!(l["tokens"][0]["state"], "live");

    // Suspending the person stops it.
    workspaces::suspend(State(st.clone()), h(&owner.token), Path(ws), body(json!({ "ids": [member.id] }))).await.unwrap();
    tokens::forget();
    assert_eq!(call(&base, "GET", "/agent/conversations", &token, None).await.0, 401);
    let Json(l) = tokens::list_personal(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    assert_eq!(l["tokens"][0]["state"], "stopped");
    workspaces::restore(State(st.clone()), h(&owner.token), Path(ws), body(json!({ "ids": [member.id] }))).await.unwrap();

    // Revoke unused: only the ones quiet for 30 days; owners get an email.
    let Json(old) = tokens::create_mine(State(st.clone()), h(&member.token), body(json!({ "workspaceId": ws, "name": "old laptop", "scopes": ["read"], "expiresInDays": 365 }))).await.unwrap();
    sqlx::query("update api_tokens set created_at = now() - interval '40 days' where id = $1").bind(old["id"].as_str().unwrap().parse::<Uuid>().unwrap()).execute(&st.db).await.unwrap();
    let Json(r) = tokens::revoke_unused(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    assert_eq!(r["revoked"], 1);
    let mails: i64 = sqlx::query_scalar("select count(*) from sent_emails where to_address = lower($1) and kind = 'token_revoked'").bind(&member.email).fetch_one(&st.db).await.unwrap();
    assert_eq!(mails, 1);
    let tid: Uuid = t["id"].as_str().unwrap().parse().unwrap();
    tokens::revoke_personal(State(st.clone()), h(&admin.token), Path((ws, tid))).await.unwrap();
    assert_eq!(call(&base, "GET", "/agent/conversations", &token, None).await.0, 401);
}


// ---------------------------------------------------------------------------
// Email: the outbox, Resend's reports, the sign-up code and password reset
// ---------------------------------------------------------------------------

/// A backend that fails the first `fail` tries to `to`, then succeeds; it remembers the keys it saw.
struct Flaky {
    to: String,
    fail: std::sync::atomic::AtomicUsize,
    keys: std::sync::Mutex<Vec<String>>,
}

impl crate::email::Backend for Flaky {
    fn name(&self) -> &'static str {
        "flaky"
    }
    fn deliver<'a>(&'a self, e: &'a crate::email::Email, key: &'a str) -> futures::future::BoxFuture<'a, Result<Option<String>, crate::email::SendError>> {
        Box::pin(async move {
            if e.to != self.to {
                return Ok(None);
            }
            self.keys.lock().unwrap().push(key.to_owned());
            if self.fail.load(std::sync::atomic::Ordering::SeqCst) > 0 {
                self.fail.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
                return Err(crate::email::SendError::retry("503 service_unavailable"));
            }
            Ok(Some(format!("re_{key}")))
        })
    }
}

#[tokio::test]
async fn the_outbox_retries_with_one_key_and_never_blocks_the_request() {
    let st = st!();
    let to = format!("out.{}@kirana.example", Uuid::now_v7().simple());
    let flaky = std::sync::Arc::new(Flaky { to: to.clone(), fail: 1.into(), keys: Default::default() });
    let mailer = Mailer::new(flaky.clone());
    // Other tests leave emails queued; send them all through, 50 at a time.
    let drain = |m: Mailer, st: AppState| async move { while m.deliver_due(&st.db).await.unwrap() == 50 {} };
    mailer.send(&st.db, crate::email::simple("test", &to, "Hello".into(), &["One line".into()], ("Open", "https://app.test/x"), None)).await.unwrap();
    let id: Uuid = sqlx::query_scalar("select id from sent_emails where to_address = $1").bind(&to).fetch_one(&st.db).await.unwrap();
    let status = |st: AppState| async move { sqlx::query_scalar::<_, String>("select status from sent_emails where id = $1").bind(id).fetch_one(&st.db).await.unwrap() };
    // Queued until the sender runs.
    assert_eq!(status(st.clone()).await, "queued");
    drain(mailer.clone(), st.clone()).await;
    assert_eq!(status(st.clone()).await, "queued");
    let err: Option<String> = sqlx::query_scalar("select last_error from sent_emails where id = $1").bind(id).fetch_one(&st.db).await.unwrap();
    assert!(err.unwrap().contains("503"));
    // Not again before its wait is over...
    drain(mailer.clone(), st.clone()).await;
    assert_eq!(flaky.keys.lock().unwrap().iter().filter(|k| **k == id.to_string()).count(), 1);
    // ...then it goes, with the same idempotency key.
    sqlx::query("update sent_emails set next_attempt_at = now() where id = $1").bind(id).execute(&st.db).await.unwrap();
    drain(mailer.clone(), st.clone()).await;
    assert_eq!(status(st.clone()).await, "sent");
    let keys: Vec<String> = flaky.keys.lock().unwrap().iter().filter(|k| **k == id.to_string()).cloned().collect();
    assert_eq!(keys.len(), 2);
    let pid: Option<String> = sqlx::query_scalar("select provider_id from sent_emails where id = $1").bind(id).fetch_one(&st.db).await.unwrap();
    assert_eq!(pid, Some(format!("re_{id}")));
}

#[tokio::test]
async fn a_signed_bounce_marks_the_email_and_its_invite() {
    use base64ct::{Base64, Encoding};
    use hmac::{KeyInit, Mac};
    let mut st = st!();
    st.mailer.webhook_secret = Some(format!("whsec_{}", Base64::encode_string(b"webhook test key")));
    let owner = person(&st, "Owner").await;
    let invitee = format!("gone.{}@kirana.example", Uuid::now_v7().simple());
    let (ws, _) = team(&st, &owner, &[&invitee]).await;
    workspaces::open(State(st.clone()), h(&owner.token), Path(ws)).await.unwrap();
    let mid: Uuid = sqlx::query_scalar("select id from sent_emails where to_address = $1 and kind = 'invite'").bind(&invitee).fetch_one(&st.db).await.unwrap();
    sqlx::query("update sent_emails set status = 'sent', provider_id = $2 where id = $1").bind(mid).bind(format!("re-{mid}")).execute(&st.db).await.unwrap();

    let base = serve(&st).await;
    let payload = json!({ "type": "email.bounced", "data": { "email_id": format!("re-{mid}"), "to": [invitee], "bounce": { "type": "Permanent", "message": "No such mailbox" } } }).to_string();
    let ts = chrono::Utc::now().timestamp().to_string();
    let mut mac = hmac::Hmac::<sha2::Sha256>::new_from_slice(b"webhook test key").unwrap();
    mac.update(format!("msg_1.{ts}.{payload}").as_bytes());
    let sig = Base64::encode_string(&mac.finalize().into_bytes());
    let c = reqwest::Client::new();
    let post = |sig: String| c.post(format!("{base}/webhooks/resend")).header("svix-id", "msg_1").header("svix-timestamp", &ts).header("svix-signature", sig).header("content-type", "application/json").body(payload.clone()).send();
    // A bad signature is refused and changes nothing.
    assert_eq!(post("v1,AAAA".into()).await.unwrap().status(), 401);
    assert_eq!(post(format!("v1,{sig}")).await.unwrap().status(), 200);
    let (status, why): (String, Option<String>) = sqlx::query_as("select status, last_error from sent_emails where id = $1").bind(mid).fetch_one(&st.db).await.unwrap();
    assert_eq!((status.as_str(), why.as_deref()), ("bounced", Some("No such mailbox")));
    let inv: String = sqlx::query_scalar("select status from workspace_invites where workspace_id = $1 and email = $2").bind(ws).bind(&invitee).fetch_one(&st.db).await.unwrap();
    assert_eq!(inv, "bounced");
}

/// The code in the newest sign-up email to an address.
async fn mailed_code(st: &AppState, to: &str) -> String {
    let text: String = sqlx::query_scalar("select text_body from sent_emails where to_address = lower($1) and kind = 'verify' order by created_at desc limit 1").bind(to).fetch_one(&st.db).await.unwrap();
    text.lines().find(|l| l.starts_with("    ")).unwrap().trim().replace(' ', "")
}

#[tokio::test]
async fn sign_up_mails_a_code_that_verifies_the_email() {
    let st = st!();
    let p = person(&st, "Asha").await;
    let Json(me) = auth::me(State(st.clone()), h(&p.token)).await.unwrap();
    assert_eq!(serde_json::to_value(&me).unwrap()["email_verified"], false);
    let code = mailed_code(&st, &p.email).await;
    assert_eq!(code.len(), 6);
    // A wrong code is refused and counted.
    let wrong = if code == "000000" { "111111" } else { "000000" };
    let e = auth::verify_email(State(st.clone()), h(&p.token), body(json!({ "code": wrong }))).await.unwrap_err();
    assert!(matches!(e, AppError::Detail(_, "wrong_code", _, _)));
    // Resend waits 30 seconds, as the page's countdown does.
    let e = auth::resend_code(State(st.clone()), h(&p.token)).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::TOO_MANY_REQUESTS);
    // A newer code replaces the old one.
    sqlx::query("update email_codes set created_at = now() - interval '1 minute' where user_id = $1").bind(p.id).execute(&st.db).await.unwrap();
    auth::resend_code(State(st.clone()), h(&p.token)).await.unwrap();
    let fresh = mailed_code(&st, &p.email).await;
    if fresh != code {
        assert!(auth::verify_email(State(st.clone()), h(&p.token), body(json!({ "code": code }))).await.is_err());
    }
    let Json(ok) = auth::verify_email(State(st.clone()), h(&p.token), body(json!({ "code": format!("{} {}", &fresh[..3], &fresh[3..]) }))).await.unwrap();
    assert_eq!(ok["verified"], true);
    let Json(me) = auth::me(State(st.clone()), h(&p.token)).await.unwrap();
    assert_eq!(serde_json::to_value(&me).unwrap()["email_verified"], true);
    // Five wrong tries end a code.
    let q = person(&st, "Bilal").await;
    for _ in 0..5 {
        let _ = auth::verify_email(State(st.clone()), h(&q.token), body(json!({ "code": "999999x" }))).await;
    }
    let right = mailed_code(&st, &q.email).await;
    let e = auth::verify_email(State(st.clone()), h(&q.token), body(json!({ "code": right }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn password_reset_is_quiet_single_use_and_signs_out_everywhere() {
    let st = st!();
    let p = person(&st, "Chen").await;
    // The same answer for an account that exists and one that doesn't.
    let Json(a) = auth::password_reset(State(st.clone()), h("x"), body(json!({ "email": p.email }))).await.unwrap();
    let Json(b) = auth::password_reset(State(st.clone()), h("x"), body(json!({ "email": "nobody.here@kirana.example" }))).await.unwrap();
    assert_eq!(a, b);
    // A second ask within 30 seconds sends nothing more.
    auth::password_reset(State(st.clone()), h("x"), body(json!({ "email": p.email.to_uppercase() }))).await.unwrap();
    let texts: Vec<String> = sqlx::query_scalar("select text_body from sent_emails where to_address = lower($1) and kind = 'password_reset'").bind(&p.email).fetch_all(&st.db).await.unwrap();
    assert_eq!(texts.len(), 1);
    let token = texts[0].split("token=").nth(1).unwrap().split_whitespace().next().unwrap().to_owned();
    // Too short a password is refused before the link is used up.
    assert!(auth::password_reset_confirm(State(st.clone()), h("x"), body(json!({ "token": token, "password": "short" }))).await.is_err());
    let (_, Json(signed)) = auth::password_reset_confirm(State(st.clone()), h("x"), body(json!({ "token": token, "password": "a brand new long password" }))).await.unwrap();
    // The old session is gone; the new one works; the link can't be used again.
    assert!(perm::authed(&st, &h(&p.token)).await.is_err());
    let fresh_token = serde_json::to_value(&signed).unwrap()["access_token"].as_str().unwrap().to_owned();
    assert!(perm::authed(&st, &h(&fresh_token)).await.is_ok());
    assert!(auth::password_reset_confirm(State(st.clone()), h("x"), body(json!({ "token": token, "password": "another long password!" }))).await.is_err());
    // The new password signs in; the owner was told.
    auth::login(State(st.clone()), h("x"), body(json!({ "email": p.email, "password": "a brand new long password" }))).await.unwrap();
    let told: i64 = sqlx::query_scalar("select count(*) from sent_emails where to_address = lower($1) and kind = 'password_changed'").bind(&p.email).fetch_one(&st.db).await.unwrap();
    assert_eq!(told, 1);
    // An expired link does nothing.
    sqlx::query("update password_resets set created_at = now() - interval '1 hour' where user_id = $1").bind(p.id).execute(&st.db).await.unwrap();
    auth::password_reset(State(st.clone()), h("x"), body(json!({ "email": p.email }))).await.unwrap();
    let t2: String = sqlx::query_scalar("select text_body from sent_emails where to_address = lower($1) and kind = 'password_reset' order by created_at desc limit 1").bind(&p.email).fetch_one(&st.db).await.unwrap();
    let token2 = t2.split("token=").nth(1).unwrap().split_whitespace().next().unwrap().to_owned();
    sqlx::query("update password_resets set expires_at = now() - interval '1 second' where user_id = $1").bind(p.id).execute(&st.db).await.unwrap();
    assert!(auth::password_reset_confirm(State(st.clone()), h("x"), body(json!({ "token": token2, "password": "a third long password" }))).await.is_err());
}

#[tokio::test]
async fn a_sign_in_from_a_new_device_sends_an_alert() {
    let st = st!();
    let p = person(&st, "Dev").await;
    let mut other = h("x");
    other.insert(header::USER_AGENT, HeaderValue::from_static("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/133.0"));
    // Same device as sign-up: nothing. A new one: an alert.
    auth::login(State(st.clone()), h("x"), body(json!({ "email": p.email, "password": "a long enough password" }))).await.unwrap();
    auth::login(State(st.clone()), other, body(json!({ "email": p.email, "password": "a long enough password" }))).await.unwrap();
    let mut n = 0i64;
    for _ in 0..50 {
        n = sqlx::query_scalar("select count(*) from sent_emails where to_address = lower($1) and kind = 'new_device'").bind(&p.email).fetch_one(&st.db).await.unwrap();
        if n > 0 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert_eq!(n, 1);
    let subject: String = sqlx::query_scalar("select subject from sent_emails where to_address = lower($1) and kind = 'new_device'").bind(&p.email).fetch_one(&st.db).await.unwrap();
    assert!(subject.starts_with("New sign-in from Firefox"), "{subject}");
}


// ---------------------------------------------------------------------------
// Security settings
// ---------------------------------------------------------------------------

fn from_ip(token: &str, ip: &'static str) -> HeaderMap {
    let mut m = h(token);
    m.insert("x-forwarded-for", HeaderValue::from_static(ip));
    m
}

#[tokio::test]
async fn the_address_list_never_locks_out_its_admin_and_blocks_others() {
    let st = st!();
    let (ws, _group, owner, admin, member) = crew(&st).await;
    let base = serve(&st).await;
    // Turning it on with no ranges, or without the admin's own address, is refused.
    let e = security::set_allowlist(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "enabled": true }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::BAD_REQUEST);
    security::add_range(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "cidr": "198.51.100.0/27", "label": "Office VPN" }))).await.unwrap();
    let e = security::set_allowlist(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "enabled": true }))).await.unwrap_err();
    assert!(matches!(e, AppError::Detail(_, "lockout", _, _)));
    assert!(security::add_range(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "cidr": "300.1.2.3" }))).await.is_err());
    // A member can't change it.
    assert_eq!(status(&security::add_range(State(st.clone()), h(&member.token), Path(ws), body(json!({ "cidr": "203.0.113.0/24" }))).await.unwrap_err()), StatusCode::FORBIDDEN);
    let Json(r) = security::add_range(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "cidr": "203.0.113.9/24", "label": "Bengaluru office" }))).await.unwrap();
    assert_eq!(r["cidr"], "203.0.113.0/24");
    security::set_allowlist(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "enabled": true }))).await.unwrap();
    // Removing the range that covers the admin is refused.
    let rid: Uuid = r["id"].as_str().unwrap().parse().unwrap();
    let e = security::remove_range(State(st.clone()), h(&admin.token), Path((ws, rid))).await.unwrap_err();
    assert!(matches!(e, AppError::Detail(_, "lockout", _, _)));

    // Through the router: inside the list works, outside is refused and logged.
    workspaces::switch(State(st.clone()), h(&member.token), Path(ws)).await.unwrap();
    perm::changed();
    let c = reqwest::Client::new();
    let get = |ip: &'static str| c.get(format!("{base}/workspaces/{ws}/me")).bearer_auth(&member.token).header("x-forwarded-for", ip).send();
    assert_eq!(get("203.0.113.40").await.unwrap().status(), 200);
    let res = get("192.0.2.77").await.unwrap();
    assert_eq!(res.status(), 403);
    assert_eq!(res.json::<Value>().await.unwrap()["error"], "ip_blocked");
    let tasks = c.get(format!("{base}/agent/conversations")).bearer_auth(&member.token).header("x-forwarded-for", "192.0.2.77").send().await.unwrap();
    assert_eq!(tasks.status(), 403);
    let Json(o) = security::overview(State(st.clone()), from_ip(&owner.token, "203.0.113.5"), Path(ws)).await.unwrap();
    assert_eq!(o["allowlist"]["enabled"], true);
    assert_eq!(o["allowlist"]["yourIp"], "203.0.113.5");
    assert!(o["allowlist"]["blockedThisWeek"].as_i64().unwrap() >= 1);
    // Off again: everyone gets in.
    security::set_allowlist(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "enabled": false }))).await.unwrap();
    assert_eq!(get("192.0.2.77").await.unwrap().status(), 200);
}

#[tokio::test]
async fn sessions_list_and_sign_out_one_or_everyone() {
    let st = st!();
    let (ws, _group, owner, admin, member) = crew(&st).await;
    let Json(l) = security::sessions(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    let list = l["sessions"].as_array().unwrap();
    assert!(list.iter().any(|s| s["user"]["id"] == json!(member.id)));
    assert!(list.iter().any(|s| s["me"] == true));
    assert_eq!(list[0]["device"], "Chrome on Mac");
    let sid: Uuid = list.iter().find(|s| s["user"]["id"] == json!(member.id)).unwrap()["id"].as_str().unwrap().parse().unwrap();
    security::revoke_one(State(st.clone()), h(&admin.token), Path((ws, sid))).await.unwrap();
    assert!(perm::authed(&st, &h(&member.token)).await.is_err());
    // An admin can't sign the owner out one by one; everywhere skips the owner too.
    let osid: Uuid = list.iter().find(|s| s["user"]["id"] == json!(owner.id)).unwrap()["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(status(&security::revoke_one(State(st.clone()), h(&admin.token), Path((ws, osid))).await.unwrap_err()), StatusCode::FORBIDDEN);
    security::set_alert(State(st.clone()), h(&owner.token), Path((ws, "revoke_all".to_owned())), body(json!({ "enabled": true }))).await.unwrap();
    let Json(r) = security::revoke_all(State(st.clone()), h(&admin.token), Path(ws), None).await.unwrap();
    assert!(r["ended"].as_u64().is_some());
    assert!(perm::authed(&st, &h(&owner.token)).await.is_ok());
    assert!(perm::authed(&st, &h(&admin.token)).await.is_ok(), "the admin's own session stays unless asked");
    assert_eq!(audit_count(&st, Some(ws), "security.signed_out_everyone").await, 1);
    // The alert scan turns that into a recent alert and an email to admins.
    security::scan(&st, chrono::Utc::now() - chrono::Duration::minutes(5)).await.unwrap();
    let Json(o) = security::overview(State(st.clone()), h(&owner.token), Path(ws)).await.unwrap();
    assert!(o["alerts"]["recent"].as_array().unwrap().iter().any(|a| a["rule"] == "revoke_all"), "{}", o["alerts"]);
    let mails: i64 = sqlx::query_scalar("select count(*) from sent_emails where workspace_id = $1 and kind = 'security_alert'").bind(ws).fetch_one(&st.db).await.unwrap();
    assert!(mails >= 2);
    // Device rules: the ones that need a managed-device signal can't be on yet.
    assert!(security::set_devices(State(st.clone()), h(&owner.token), Path(ws), body(json!({ "managedOnly": true }))).await.is_err());
    let Json(d) = security::set_devices(State(st.clone()), h(&owner.token), Path(ws), body(json!({ "phoneLock": true }))).await.unwrap();
    assert_eq!(d["phoneLock"], true);
    // Alert rules can be switched and given channels.
    let Json(a) = security::set_alert(State(st.clone()), h(&owner.token), Path((ws, "audit_export".to_owned())), body(json!({ "enabled": true, "channels": ["email"] }))).await.unwrap();
    assert_eq!(a["enabled"], true);
}

#[tokio::test]
async fn two_step_sign_in_with_an_app_and_recovery_codes() {
    let st = st!();
    let p = person(&st, "Esha").await;
    let Json(s) = security::setup(State(st.clone()), h(&p.token)).await.unwrap();
    let b32 = s["secret"].as_str().unwrap();
    assert!(s["uri"].as_str().unwrap().starts_with("otpauth://totp/lovecode:"));
    // Decode the app's secret the way an authenticator does.
    let mut bits = 0u64;
    let mut n = 0;
    let mut secret = vec![];
    for c in b32.chars() {
        bits = (bits << 5) | "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".find(c).unwrap() as u64;
        n += 5;
        if n >= 8 {
            secret.push((bits >> (n - 8)) as u8);
            n -= 8;
        }
    }
    let step = chrono::Utc::now().timestamp() as u64 / 30;
    assert!(security::enable(State(st.clone()), h(&p.token), body(json!({ "code": "000000" }))).await.is_err() || security::totp(&secret, step) == "000000");
    let Json(on) = security::enable(State(st.clone()), h(&p.token), body(json!({ "code": security::totp(&secret, step) }))).await.unwrap();
    let codes: Vec<String> = on["recoveryCodes"].as_array().unwrap().iter().map(|c| c.as_str().unwrap().to_owned()).collect();
    assert_eq!(codes.len(), 10);

    // A password alone now gets a ticket, not a session.
    let Err(e) = auth::login(State(st.clone()), h("x"), body(json!({ "email": p.email, "password": "a long enough password" }))).await else { panic!("a password alone signed in") };
    let AppError::Detail(_, "two_step", _, d) = e else { panic!("expected the two-step answer") };
    let ticket = d["ticket"].as_str().unwrap().to_owned();
    // The same step can't be used twice; the next one can.
    assert!(auth::login_two_step(State(st.clone()), h("x"), body(json!({ "ticket": ticket, "code": security::totp(&secret, step) }))).await.is_err());
    auth::login_two_step(State(st.clone()), h("x"), body(json!({ "ticket": ticket, "code": security::totp(&secret, step + 1) }))).await.unwrap();
    // A recovery code works once.
    auth::login_two_step(State(st.clone()), h("x"), body(json!({ "ticket": ticket, "code": codes[0] }))).await.unwrap();
    assert!(auth::login_two_step(State(st.clone()), h("x"), body(json!({ "ticket": ticket, "code": codes[0] }))).await.is_err());
    // A forged ticket is refused.
    let forged = format!("{}.{}.x", p.id, chrono::Utc::now().timestamp() + 100);
    assert!(auth::login_two_step(State(st.clone()), h("x"), body(json!({ "ticket": forged, "code": codes[1] }))).await.is_err());
    // Turning it off needs a code too.
    assert!(security::disable(State(st.clone()), h(&p.token), body(json!({ "code": "12345" }))).await.is_err());
    security::disable(State(st.clone()), h(&p.token), body(json!({ "code": codes[2] }))).await.unwrap();
    auth::login(State(st.clone()), h("x"), body(json!({ "email": p.email, "password": "a long enough password" }))).await.unwrap();
}


// ---------------------------------------------------------------------------
// Single sign-on
// ---------------------------------------------------------------------------

/// A tiny OpenID provider on a local port: discovery, token and userinfo.
async fn fake_idp(email: &'static str) -> String {
    use axum::routing::{get, post};
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", l.local_addr().unwrap());
    let b2 = base.clone();
    let app = axum::Router::new()
        .route(
            "/.well-known/openid-configuration",
            get(move || {
                let b = b2.clone();
                async move { Json(json!({ "issuer": b, "authorization_endpoint": format!("{b}/authorize"), "token_endpoint": format!("{b}/token"), "userinfo_endpoint": format!("{b}/userinfo") })) }
            }),
        )
        .route(
            "/token",
            post(|body: String| async move {
                // The code and the PKCE verifier must both come back.
                if !body.contains("code=good") || !body.contains("code_verifier=") {
                    return (StatusCode::BAD_REQUEST, Json(json!({ "error": "invalid_grant" })));
                }
                (StatusCode::OK, Json(json!({ "access_token": "at-1", "token_type": "bearer", "expires_in": 60 })))
            }),
        )
        .route(
            "/userinfo",
            get(move |h: HeaderMap| async move {
                if h.get("authorization").and_then(|v| v.to_str().ok()) != Some("Bearer at-1") {
                    return (StatusCode::UNAUTHORIZED, Json(json!({})));
                }
                (StatusCode::OK, Json(json!({ "sub": "u1", "email": email, "email_verified": true, "name": "Meera Iyer", "groups": ["eng-payments"] })))
            }),
        );
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    base
}

fn state_of(url: &str) -> String {
    url::Url::parse(url).unwrap().query_pairs().find(|(k, _)| k == "state").unwrap().1.into_owned()
}

#[tokio::test]
async fn oidc_test_sign_in_shows_claims_then_members_sign_in() {
    let st = st!();
    let (ws, _group, owner, admin, member) = crew(&st).await;
    let idp = fake_idp(Box::leak(member.email.clone().into_boxed_str())).await;
    // Domains: add, refuse personal ones, and a second workspace can't take a verified one.
    let e = sso::add_domain(State(st.clone()), h(&admin.token), Path(ws), Json(json!({ "domain": "gmail.com" }))).await.unwrap_err();
    assert!(matches!(e, AppError::Detail(_, "personal", _, _)));
    // Earlier runs share this database and its kirana.example people.
    sqlx::query("delete from workspace_domains where domain = 'kirana.example'").execute(&st.db).await.unwrap();
    let Json(d) = sso::add_domain(State(st.clone()), h(&admin.token), Path(ws), Json(json!({ "domain": "https://kirana.example/" }))).await.unwrap();
    assert_eq!(d["domain"], "kirana.example");
    assert!(d["token"].as_str().unwrap().starts_with("lc-verify="));
    assert_eq!(d["name"], "_lovecode-challenge.kirana.example");

    // The connection, read from the provider's discovery document.
    assert!(sso::save_connection(State(st.clone()), h(&member.token), Path(ws), body(json!({ "issuer": idp, "clientId": "c1" }))).await.is_err());
    sso::save_connection(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "provider": "okta", "issuer": idp, "clientId": "c1", "clientSecret": "s1" }))).await.unwrap();
    let Json(o) = sso::overview(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    assert_eq!(o["connection"]["secretSet"], true);
    assert!(o["connection"].get("clientSecret").is_none());
    assert!(o["redirectUri"].as_str().unwrap().ends_with("/oidc/callback"));
    // Can't turn it on yet.
    let e = sso::enable(State(st.clone()), h(&admin.token), Path(ws), Json(json!({ "enabled": true }))).await.unwrap_err();
    assert!(matches!(e, AppError::Detail(_, "no_domain", _, _)));

    // A test round trip: PKCE, single-use state, claims shown to the admin.
    let Json(t) = sso::start_test(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    let url = t["url"].as_str().unwrap();
    assert!(url.contains("code_challenge=") && url.contains("code_challenge_method=S256"));
    let sv = state_of(url);
    let slug = o["slug"].as_str().unwrap().to_owned();
    let cb = |code: &str, s: &str| sso::callback(State(st.clone()), h("x"), Path(slug.clone()), Query(serde_json::from_value(json!({ "code": code, "state": s })).unwrap()));
    let r = cb("good", &sv).await.unwrap();
    assert!(format!("{:?}", r.into_response().headers()).contains("test=ok"));
    // The same state can't be used again.
    let r = cb("good", &sv).await.unwrap();
    assert!(format!("{:?}", r.into_response().headers()).contains("sso=expired"));
    let Json(o) = sso::overview(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    assert_eq!(o["connection"]["testClaims"]["groups"][0], "eng-payments");

    // With a verified domain it turns on, and members sign in through it.
    sqlx::query("update workspace_domains set verified_at = now() where workspace_id = $1").bind(ws).execute(&st.db).await.unwrap();
    // The members here are on kirana.example addresses.
    sso::enable(State(st.clone()), h(&admin.token), Path(ws), Json(json!({ "enabled": true }))).await.unwrap();
    let r = sso::start(State(st.clone()), Path(slug.clone()), Query(serde_json::from_value(json!({})).unwrap())).await.unwrap().into_response();
    let loc = r.headers().get("location").unwrap().to_str().unwrap().to_owned();
    let r = cb("good", &state_of(&loc)).await.unwrap().into_response();
    let to = r.headers().get("location").unwrap().to_str().unwrap().to_owned();
    assert!(to.contains("/auth/callback?token="), "{to}");
    // A wrong code goes back to log in, and the log has why.
    let r = sso::start(State(st.clone()), Path(slug.clone()), Query(serde_json::from_value(json!({})).unwrap())).await.unwrap().into_response();
    let loc = r.headers().get("location").unwrap().to_str().unwrap().to_owned();
    let r = cb("bad", &state_of(&loc)).await.unwrap().into_response();
    assert!(r.headers().get("location").unwrap().to_str().unwrap().contains("sso=error"));
    assert!(audit_count(&st, Some(ws), "sso.sign_in_failed").await >= 1);
    // A verified domain in use can't be removed.
    let did: Uuid = d["id"].as_str().unwrap().parse().unwrap();
    assert!(sso::remove_domain(State(st.clone()), h(&owner.token), Path((ws, did))).await.is_err());
}

// ---------------------------------------------------------------------------
// SAML
// ---------------------------------------------------------------------------

/// A made-up identity provider: its keys, and its metadata.
struct SamlIdp {
    idp: samael::idp::IdentityProvider,
    issuer: String,
}

impl SamlIdp {
    fn new(issuer: &str) -> Self {
        use samael::crypto::{CertificateParams, KeySpec, PrivateKey};
        let key = PrivateKey::generate(KeySpec::EcP256).unwrap();
        SamlIdp { idp: samael::idp::IdentityProvider::with_self_signed(key, &CertificateParams::new("idp", 30)).unwrap(), issuer: issuer.into() }
    }
    fn metadata(&self) -> String {
        format!(
            r#"<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="{}"><md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><md:KeyDescriptor use="signing"><ds:KeyInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:X509Data><ds:X509Certificate>{}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor><md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://idp.example/sso"/></md:IDPSSODescriptor></md:EntityDescriptor>"#,
            self.issuer,
            self.idp.certificate().to_base64()
        )
    }
    /// The signed answer to a request, as XML.
    fn answer(&self, o: &serde_json::Value, request: &str, who: &str) -> String {
        let mut p = samael::idp::AuthnResponseParams::new(&self.issuer, o["samlEntityId"].as_str().unwrap(), o["samlAcs"].as_str().unwrap(), who);
        p.in_response_to = Some(request);
        p.signing = samael::idp::ResponseSigning::Assertion;
        self.idp.sign_authn_response(&p).unwrap()
    }
}

#[tokio::test]
async fn saml_signs_members_in_and_takes_no_other_answer() {
    use base64ct::{Base64, Encoding};
    let st = st!();
    let (ws, _group, _owner, admin, member) = crew(&st).await;
    let domain = format!("saml-{}.example", Uuid::now_v7().simple());
    let who = format!("meera@{domain}");
    sqlx::query("update users set email = $2 where id = $1").bind(member.id).bind(&who).execute(&st.db).await.unwrap();
    sqlx::query("insert into workspace_domains (id, workspace_id, domain, token, verified_at, created_by) values ($1, $2, $3, 't', now(), $4)").bind(Uuid::now_v7()).bind(ws).bind(&domain).bind(admin.id).execute(&st.db).await.unwrap();
    let idp = SamlIdp::new("https://idp.example/meta");

    // What isn't metadata is refused, and so is a member who isn't an admin.
    let save = |token: String, v: serde_json::Value| sso::save_connection(State(st.clone()), h(&token), Path(ws), body(v));
    assert!(save(admin.token.clone(), json!({ "protocol": "saml", "metadata": "<html/>" })).await.is_err());
    assert!(save(admin.token.clone(), json!({ "protocol": "saml" })).await.is_err());
    assert!(save(member.token.clone(), json!({ "protocol": "saml", "metadata": idp.metadata() })).await.is_err());
    let Json(v) = save(admin.token.clone(), json!({ "protocol": "saml", "provider": "okta", "metadata": idp.metadata() })).await.unwrap();
    assert_eq!(v["issuer"], "https://idp.example/meta");
    let Json(o) = sso::overview(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    assert_eq!(o["connection"]["protocol"], "saml");
    assert!(o["connection"]["certificateUntil"].is_string());
    let slug = o["slug"].as_str().unwrap().to_owned();

    // Sends the answer back as the browser would; gives where it leads.
    let back = |xml: String, relay: String| {
        let (st, slug) = (st.clone(), slug.clone());
        async move {
            let form = serde_json::from_value(json!({ "SAMLResponse": Base64::encode_string(xml.as_bytes()), "RelayState": relay })).unwrap();
            let r = super::sso_saml::acs(State(st), h("x"), Path(slug), axum::Form(form)).await.unwrap().into_response();
            assert_eq!(r.status(), StatusCode::SEE_OTHER);
            r.headers().get("location").unwrap().to_str().unwrap().to_owned()
        }
    };
    // The one request on its way: its id, from the state it is kept with.
    let sent = |url: String| {
        let db = st.db.clone();
        async move {
            assert!(url.starts_with("https://idp.example/sso?") && url.contains("SAMLRequest="), "{url}");
            let relay = url::Url::parse(&url).unwrap().query_pairs().find(|(k, _)| k == "RelayState").unwrap().1.into_owned();
            let id: String = sqlx::query_scalar("select verifier from sso_states where state_hash = $1").bind(super::workspaces::hash_token(&relay)).fetch_one(&db).await.unwrap();
            (relay, id)
        }
    };
    let start = || async {
        let r = sso::start(State(st.clone()), Path(slug.clone()), Query(serde_json::from_value(json!({})).unwrap())).await.unwrap().into_response();
        sent(r.headers().get("location").unwrap().to_str().unwrap().to_owned()).await
    };

    // The admin's test, and then it can be turned on.
    let Json(t) = sso::start_test(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    let (relay, id) = sent(t["url"].as_str().unwrap().to_owned()).await;
    let to = back(idp.answer(&o, &id, &who), relay).await;
    assert!(to.contains("test=ok"), "{to}");
    let Json(o2) = sso::overview(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    assert_eq!(o2["connection"]["testClaims"]["NameID"], who.as_str());
    sso::enable(State(st.clone()), h(&admin.token), Path(ws), Json(json!({ "enabled": true }))).await.unwrap();

    // A member signs in, once.
    let (relay, id) = start().await;
    let xml = idp.answer(&o, &id, &who);
    let to = back(xml.clone(), relay.clone()).await;
    assert!(to.contains("/auth/callback?token="), "{to}");
    assert!(back(xml.clone(), relay).await.contains("sso=expired"), "a used request opens nothing");
    // The same answer doesn't fit another request.
    let (relay, _) = start().await;
    assert!(back(xml.clone(), relay).await.contains("sso=error"));

    // Another key, the right name.
    let (relay, id) = start().await;
    assert!(back(SamlIdp::new("https://idp.example/meta").answer(&o, &id, &who), relay).await.contains("sso=error"));
    // Someone else's address written over the signed one.
    let (relay, id) = start().await;
    let other = idp.answer(&o, &id, &format!("guest@{domain}"));
    assert!(back(other.replace("guest@", "meera@"), relay).await.contains("sso=error"));
    // A forged assertion in front of the signed one, which is still whole.
    let (relay, id) = start().await;
    let signed = idp.answer(&o, &id, &format!("guest@{domain}"));
    let (from, till) = (signed.find("<saml2:Assertion").or_else(|| signed.find("<saml:Assertion")).unwrap(), signed.rfind("Assertion>").unwrap() + "Assertion>".len());
    let mut forged = signed[from..till].replace("guest@", "meera@");
    let (a, b) = (forged.find("<ds:Signature").unwrap(), forged.find("</ds:Signature>").unwrap() + "</ds:Signature>".len());
    forged.replace_range(a..b, "");
    let forged = forged.replacen("ID=\"", "ID=\"x", 1);
    assert!(back(format!("{}{forged}{}", &signed[..from], &signed[from..]), relay).await.contains("sso=error"));
    // Not signed at all.
    let (relay, id) = start().await;
    let mut bare = idp.answer(&o, &id, &who);
    let (a, b) = (bare.find("<ds:Signature").unwrap(), bare.find("</ds:Signature>").unwrap() + "</ds:Signature>".len());
    bare.replace_range(a..b, "");
    assert!(back(bare, relay).await.contains("sso=error"));
    // Vouched for, but not a member here.
    let (relay, id) = start().await;
    assert!(back(idp.answer(&o, &id, &format!("stranger@{domain}")), relay).await.contains("sso=error"));

    // Turned off while someone was away: the way back is closed.
    let (relay, id) = start().await;
    sso::enable(State(st.clone()), h(&admin.token), Path(ws), Json(json!({ "enabled": false }))).await.unwrap();
    assert!(back(idp.answer(&o, &id, &who), relay).await.contains("sso=expired"));
    // What we hand the provider names the same places.
    let r = super::sso_saml::metadata(State(st.clone()), Path(slug.clone())).await.unwrap();
    let xml = String::from_utf8(axum::body::to_bytes(r.into_body(), 100_000).await.unwrap().to_vec()).unwrap();
    assert!(xml.contains(o["samlAcs"].as_str().unwrap()) && xml.contains(o["samlEntityId"].as_str().unwrap()));
}

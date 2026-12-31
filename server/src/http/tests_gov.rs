#![allow(unused_must_use, dead_code)]
//! Database tests for policies, company provider keys and the relay, hours
//! and budgets, compliance, support and runners. Like tests_db, they run
//! against the Postgres in TEST_DATABASE_URL and are skipped without it.

use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::IntoResponse,
};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{auth, billing, compliance, error::AppError, invites, org_providers, perm, policy, run_gate, runners, support, workspaces};
use crate::{agent::{AgentRegistry, relay}, codex::CodexBridge, config::Config, email::Mailer, state::AppState};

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
        workspace_root: std::env::temp_dir().join("w4-tests"),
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
    h
}

struct Person {
    id: Uuid,
    email: String,
    token: String,
}

async fn person(st: &AppState, name: &str) -> Person {
    let email = format!("{}.{}@kirana.example", name.to_lowercase().replace(' ', "."), Uuid::now_v7().simple());
    let body = serde_json::from_value(json!({ "email": email, "password": "a long enough password", "display_name": name })).unwrap();
    let (_, Json(res)) = auth::signup(State(st.clone()), signup_headers(), Json(body)).await.unwrap();
    let v = serde_json::to_value(&res).unwrap();
    Person { id: v["user"]["id"].as_str().unwrap().parse().unwrap(), email, token: v["access_token"].as_str().unwrap().to_owned() }
}

fn body<T: serde::de::DeserializeOwned>(v: Value) -> Json<T> {
    Json(serde_json::from_value(v).unwrap())
}

fn status(e: &AppError) -> StatusCode {
    e.to_string();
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

/// A team workspace: owner, an admin and a member in Payments on billing-api.
struct Crew {
    ws: Uuid,
    group: Uuid,
    owner: Person,
    admin: Person,
    member: Person,
}

async fn crew(st: &AppState, rules: Value) -> Crew {
    let owner = person(st, "Akashdeep").await;
    let admin = person(st, "Wei Chen").await;
    let member = person(st, "Meera Iyer").await;
    let slug = format!("kirana-{}", &Uuid::now_v7().simple().to_string()[20..]);
    let Json(v) = workspaces::create(
        State(st.clone()),
        h(&owner.token),
        body(json!({
            "name": "Kirana Labs", "slug": slug, "emailDomain": "kirana.example",
            "groups": [{ "name": "Payments", "colour": "#ff8a5c", "emails": [admin.email, member.email], "repos": ["kirana-labs/billing-api"] }],
            "repos": ["kirana-labs/billing-api", "kirana-labs/dukaan-web"], "plan": "trial", "rules": rules
        })),
    )
    .await
    .unwrap();
    let ws: Uuid = v["id"].as_str().unwrap().parse().unwrap();
    let group: Uuid = v["groups"][0]["id"].as_str().unwrap().parse().unwrap();
    workspaces::open(State(st.clone()), h(&owner.token), Path(ws)).await.unwrap();
    for p in [&admin, &member] {
        let text: String = sqlx::query("select text_body from sent_emails where to_address = $1 and kind = 'invite' order by created_at desc limit 1").bind(p.email.to_lowercase()).fetch_one(&st.db).await.unwrap().get("text_body");
        let t = text.split("/invite/").nth(1).unwrap().split_whitespace().next().unwrap().to_owned();
        invites::accept(State(st.clone()), h(&p.token), Path(t)).await.unwrap();
    }
    workspaces::set_role(State(st.clone()), h(&owner.token), Path((ws, admin.id)), body(json!({ "role": "admin" }))).await.unwrap();
    perm::changed();
    Crew { ws, group, owner, admin, member }
}

async fn task(st: &AppState, ws: Uuid, user: Uuid, repo: &str) -> Uuid {
    let id = Uuid::now_v7();
    sqlx::query("insert into conversations (id, user_id, title, channel, repo, workspace_id) values ($1, $2, 'Retry the failed GST migration', 'coding', $3, $4)")
        .bind(id)
        .bind(user)
        .bind(repo)
        .bind(ws)
        .execute(&st.db)
        .await
        .unwrap();
    id
}

async fn run(st: &AppState, ws: Uuid, user: Uuid, conv: Uuid, status: &str, hours: f64) -> Uuid {
    let id = Uuid::now_v7();
    sqlx::query(
        "insert into runs (id, conversation_id, user_id, status, model, workspace_id, started_at, completed_at)
         select $1, $2, $3, $4, 'openai/m', $5, s, case when $4 in ('running', 'paused') then null else s + make_interval(secs => $6) end
           from (select case when $4 in ('running', 'paused') then now() - make_interval(secs => $6) else date_trunc('month', now()) + interval '1 minute' end as s) t",
    )
    .bind(id)
    .bind(conv)
    .bind(user)
    .bind(status)
    .bind(ws)
    .bind(hours * 3600.0)
    .execute(&st.db)
    .await
    .unwrap();
    id
}

async fn member_of(st: &AppState, ws: Uuid, p: &Person) -> perm::Member {
    perm::member(&st.db, ws, p.id).await.unwrap()
}

// ---------------------------------------------------------------------------

#[tokio::test]
async fn policies_save_with_versions_resolve_and_check_like_the_page() {
    let st = st!();
    let c = crew(&st, json!({ "review": true, "par": 3 })).await;
    let Json(p) = policy::show(State(st.clone()), h(&c.owner.token), Path(c.ws)).await.unwrap();
    assert_eq!(p["version"], 0);
    assert_eq!(p["ws"]["personTasks"], 3, "created with the new workspace's rules");
    assert_eq!(p["review"]["kirana-labs/billing-api"], "one");
    assert_eq!(p["groups"][0]["name"], "Payments");
    // A member can read but not save.
    policy::show(State(st.clone()), h(&c.member.token), Path(c.ws)).await.unwrap();
    let save = |tok: &str, version: i32, changes: Value| policy::save(State(st.clone()), h(tok), Path(c.ws), body(json!({ "version": version, "reason": "launch week", "changes": changes })));
    let e = save(&c.member.token, 0, json!([{ "scope": "ws", "rule": "personTasks", "value": 4 }])).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::FORBIDDEN);
    // A group can't go above the workspace; the reason is required.
    let g = c.group.to_string();
    let e = save(&c.admin.token, 0, json!([{ "scope": g, "rule": "personTasks", "value": 9 }])).await.unwrap_err();
    assert!(e.to_string().contains("Raise the workspace first"), "{e}");
    let e = policy::save(State(st.clone()), h(&c.admin.token), Path(c.ws), body(json!({ "version": 0, "reason": "x", "changes": [{ "scope": "ws", "rule": "share", "value": "off" }] }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::BAD_REQUEST);
    // Workspace and group in one save: the group checks against the new ceiling.
    let Json(saved) = save(&c.admin.token, 0, json!([
        { "scope": "ws", "rule": "personTasks", "value": 8 },
        { "scope": g, "rule": "personTasks", "value": 2 },
        { "scope": g, "rule": "providers", "value": ["anthropic", "openai"] },
        { "scope": "ws", "rule": "review", "repo": "kirana-labs/dukaan-web", "value": "none" },
        { "scope": g, "rule": "protected", "value": ["hotfix/*"] },
    ]))
    .await
    .unwrap();
    assert_eq!(saved["version"], 1);
    assert_eq!(saved["review"]["kirana-labs/dukaan-web"], "none");
    let n: i64 = sqlx::query_scalar("select count(*) from audit_logs where workspace_id = $1 and action = 'policy.changed' and reason = 'launch week'").bind(c.ws).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 5, "one audit row per change, with the reason");
    // A second admin with the old copy gets the clash, with who and what.
    let e = save(&c.owner.token, 0, json!([{ "scope": "ws", "rule": "taskTime", "value": 90 }])).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::CONFLICT);
    match &e {
        AppError::Detail(_, code, msg, d) => {
            assert_eq!(*code, "policy_conflict");
            assert!(msg.contains("Wei Chen") && msg.contains("Nothing of yours was lost"), "{msg}");
            assert_eq!(d["version"], 1);
        }
        _ => panic!("{e}"),
    }
    save(&c.owner.token, 1, json!([{ "scope": "ws", "rule": "taskTime", "value": 90 }])).await.unwrap();

    // What Meera can do, layer by layer.
    let Json(eff) = policy::effective(State(st.clone()), h(&c.admin.token), Path(c.ws), Query(serde_json::from_value(json!({ "person": c.member.id })).unwrap())).await.unwrap();
    assert_eq!(eff["rules"]["personTasks"]["fin"], 2);
    assert_eq!(eff["rules"]["providers"]["fin"], json!(["anthropic", "openai"]));
    assert_eq!(eff["rules"]["repos"]["fin"], json!(["kirana-labs/billing-api"]));
    assert_eq!(eff["rules"]["personTasks"]["layers"].as_array().unwrap().len(), 2);
    // A member may only ask about themselves.
    assert!(policy::effective(State(st.clone()), h(&c.member.token), Path(c.ws), Query(serde_json::from_value(json!({ "person": c.admin.id })).unwrap())).await.is_err());

    // The checker uses the same answers.
    let check = |action: &str, target: &str| policy::check(State(st.clone()), h(&c.admin.token), Path(c.ws), body(json!({ "person": c.member.id, "action": action, "target": target })));
    let Json(v) = check("pr", "main@kirana-labs/billing-api").await.unwrap();
    assert_eq!(v["why"]["b"][0], "Blocked by the workspace.");
    let Json(v) = check("pr", "hotfix/upi@kirana-labs/billing-api").await.unwrap();
    assert_eq!(v["why"]["b"][0], "Blocked by Payments.");
    let Json(v) = check("pr", "feature/upi@kirana-labs/billing-api").await.unwrap();
    assert_eq!(v["cond"]["b"][0], "Allowed after review.");
    let Json(v) = check("par", "3").await.unwrap();
    assert_eq!(v["ok"], false);
    let Json(v) = check("prov", "google").await.unwrap();
    assert_eq!(v["why"]["b"][0], "Blocked by Payments.");

    // An exception gives Meera 5 until a date, then the job ends it and tells her.
    let until = (chrono::Utc::now().date_naive() + chrono::Duration::days(10)).to_string();
    let e = policy::add_exception(State(st.clone()), h(&c.admin.token), Path(c.ws), body(json!({ "person": c.member.id, "rule": "personTasks", "value": 2, "until": until, "reason": "UPI launch week" }))).await.unwrap_err();
    assert!(e.to_string().contains("more room"));
    let Json(x) = policy::add_exception(State(st.clone()), h(&c.admin.token), Path(c.ws), body(json!({ "person": c.member.id, "rule": "personTasks", "value": 5, "until": until, "reason": "UPI launch week" }))).await.unwrap();
    let Json(eff) = policy::effective(State(st.clone()), h(&c.admin.token), Path(c.ws), Query(serde_json::from_value(json!({ "person": c.member.id })).unwrap())).await.unwrap();
    assert_eq!(eff["rules"]["personTasks"]["fin"], 5);
    // Replacing keeps one live exception per person and rule.
    policy::add_exception(State(st.clone()), h(&c.admin.token), Path(c.ws), body(json!({ "person": c.member.id, "rule": "personTasks", "value": 6, "until": until, "reason": "longer launch" }))).await.unwrap();
    let Json(list) = policy::list_exceptions(State(st.clone()), h(&c.admin.token), Path(c.ws)).await.unwrap();
    assert_eq!(list["exceptions"].as_array().unwrap().len(), 1);
    let xid: Uuid = list["exceptions"][0]["id"].as_str().unwrap().parse().unwrap();
    assert!(x["exception"]["id"] != json!(xid));
    sqlx::query("update policy_exceptions set until = current_date - 1 where id = $1").bind(xid).execute(&st.db).await.unwrap();
    assert!(policy::expire_exceptions(&st).await.unwrap() >= 1);
    let told: i64 = sqlx::query_scalar("select count(*) from inbox_items where user_id = $1 and kind = 'alert' and body like 'Your exception%'").bind(c.member.id).fetch_one(&st.db).await.unwrap();
    assert_eq!(told, 1);
    let mailed: i64 = sqlx::query_scalar("select count(*) from sent_emails where to_address = $1 and kind = 'exception_ended'").bind(c.member.email.to_lowercase()).fetch_one(&st.db).await.unwrap();
    assert_eq!(mailed, 1);
    assert!(policy::end_exception(State(st.clone()), h(&c.admin.token), Path((c.ws, xid))).await.is_err(), "already ended");
}

#[tokio::test]
async fn new_tasks_meet_the_policies_and_wait_in_line() {
    let st = st!();
    let c = crew(&st, json!({ "par": 2 })).await;
    let m = member_of(&st, c.ws, &c.member).await;
    let conv = task(&st, c.ws, c.member.id, "kirana-labs/billing-api").await;
    let go = |provider: &'static str, personal: bool, branch: Option<&'static str>| {
        let (st, m) = (st.clone(), m.clone());
        async move { policy::admit(&st, &m, conv, Some("kirana-labs/billing-api"), provider, personal, branch, Some(chrono::Utc::now())).await }
    };
    assert!(matches!(go("anthropic", false, None).await.unwrap(), policy::Admit::Go(_)));
    // The task's group is set the first time.
    let g: Option<Uuid> = sqlx::query_scalar("select group_id from conversations where id = $1").bind(conv).fetch_one(&st.db).await.unwrap();
    assert_eq!(g, Some(c.group));
    // A protected push branch is refused.
    let e = go("anthropic", false, Some("release/2.4")).await.err().unwrap();
    assert_eq!(status(&e), StatusCode::FORBIDDEN);
    // Providers and whose keys.
    let g = c.group.to_string();
    policy::save(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "version": 0, "reason": "company keys only", "changes": [
        { "scope": g, "rule": "providers", "value": ["openai"] }, { "scope": "ws", "rule": "keys", "value": "ws" }
    ] }))).await.unwrap();
    assert!(go("anthropic", false, None).await.err().unwrap().to_string().contains("doesn't let agents think with anthropic"));
    assert!(go("openai", true, None).await.err().unwrap().to_string().contains("own keys only"));
    let v = sqlx::query_scalar::<_, i32>("select policy_version from workspaces where id = $1").bind(c.ws).fetch_one(&st.db).await.unwrap();
    match go("openai", false, None).await.unwrap() {
        policy::Admit::Go(r) => assert_eq!(r.version, v, "the run keeps the version it started under"),
        _ => panic!("should start"),
    }
    // Two running already: the third waits in line, not refused.
    run(&st, c.ws, c.member.id, conv, "running", 0.1).await;
    run(&st, c.ws, c.member.id, conv, "running", 0.1).await;
    match go("openai", false, None).await.unwrap() {
        policy::Admit::Wait(_, why) => assert!(why.contains("the most at once"), "{why}"),
        _ => panic!("should wait"),
    }
    // A viewer never starts tasks.
    workspaces::set_role(State(st.clone()), h(&c.owner.token), Path((c.ws, c.member.id)), body(json!({ "role": "viewer" }))).await.unwrap();
    perm::changed();
    let viewer = member_of(&st, c.ws, &c.member).await;
    assert!(policy::admit(&st, &viewer, conv, None, "openai", false, None, None).await.is_err());

    // The line: a waiting run the dispatcher can't read fails instead of hanging.
    let waiting = run(&st, c.ws, c.admin.id, conv, "queued", 0.0).await;
    sqlx::query("update runs set wait_reason = 'test', started_at = null where id = $1").bind(waiting).execute(&st.db).await.unwrap();
    run_gate::dispatch(&st).await.unwrap();
    let s: String = sqlx::query_scalar("select status from runs where id = $1").bind(waiting).fetch_one(&st.db).await.unwrap();
    assert_eq!(s, "failed");
}

#[tokio::test]
async fn sharing_and_pull_requests_follow_the_rules() {
    let st = st!();
    let c = crew(&st, json!({ "review": true })).await;
    let conv = task(&st, c.ws, c.member.id, "kirana-labs/billing-api").await;
    let m = member_of(&st, c.ws, &c.member).await;
    // Review: a teammate's sign-off first, through the inbox.
    let a = policy::may_open_pr(&st, &m, conv, "kirana-labs/billing-api", "UPI checkout").await.unwrap().expect("waits for review");
    let again = policy::may_open_pr(&st, &m, conv, "kirana-labs/billing-api", "UPI checkout").await.unwrap();
    assert_eq!(again, Some(a), "one request per task");
    let item: Uuid = sqlx::query_scalar("select id from inbox_items where approval_id = $1 and user_id = $2").bind(a).bind(c.admin.id).fetch_one(&st.db).await.unwrap();
    assert!(policy::decide(&st, a, c.member.id, true).await.is_err(), "not your own");
    // The admin answers in the inbox.
    super::board::inbox_answer(State(st.clone()), h(&c.admin.token), Path(item), body(json!({ "answer": "Approve" }))).await.unwrap();
    let s: String = sqlx::query_scalar("select state from approvals where id = $1").bind(a).fetch_one(&st.db).await.unwrap();
    assert_eq!(s, "approved");
    assert_eq!(policy::may_open_pr(&st, &m, conv, "kirana-labs/billing-api", "UPI checkout").await.unwrap(), None);
    let told: i64 = sqlx::query_scalar("select count(*) from inbox_items where user_id = $1 and body like '%sign-off%'").bind(c.member.id).fetch_one(&st.db).await.unwrap();
    assert_eq!(told, 1);
    // Who opens pull requests.
    policy::save(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "version": 0, "reason": "leads open them", "changes": [
        { "scope": "ws", "rule": "prOpen", "value": "admin" }, { "scope": "ws", "rule": "share", "value": "off" }
    ] }))).await.unwrap();
    assert_eq!(status(&policy::may_open_pr(&st, &m, conv, "kirana-labs/billing-api", "x").await.unwrap_err()), StatusCode::FORBIDDEN);
    // Sharing off: no links.
    let e = super::board::create_share(State(st.clone()), h(&c.member.token), Path((c.ws, conv)), body(json!({}))).await.unwrap_err();
    assert!(e.to_string().contains("sharing"), "{e}");
    // A request for a host goes to the admins; approved, it's a 30-day grant.
    let Json(r) = policy::request_approval(State(st.clone()), h(&c.member.token), Path(c.ws), body(json!({ "kind": "network", "subject": "registry.kirana.example", "repo": "kirana-labs/billing-api", "reason": "private packages" }))).await.unwrap();
    let rid: Uuid = r["id"].as_str().unwrap().parse().unwrap();
    policy::decide(&st, rid, c.owner.id, true).await.unwrap();
    let hosts = policy::install_hosts(&st, &m).await.unwrap().unwrap();
    assert!(hosts.contains(&"registry.kirana.example".to_owned()));
}

#[tokio::test]
async fn retention_deletes_old_transcripts_but_never_held_ones() {
    let st = st!();
    let c = crew(&st, json!({})).await;
    let old = task(&st, c.ws, c.member.id, "kirana-labs/billing-api").await;
    let held = task(&st, c.ws, c.admin.id, "kirana-labs/billing-api").await;
    for conv in [old, held] {
        sqlx::query("insert into messages (id, conversation_id, user_id, role, content) values ($1, $2, null, 'user', 'old words')").bind(Uuid::now_v7()).bind(conv).execute(&st.db).await.unwrap();
        sqlx::query("update conversations set updated_at = now() - interval '120 days' where id = $1").bind(conv).execute(&st.db).await.unwrap();
    }
    compliance::place_hold(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "kind": "person", "person": c.admin.id, "matter": "Matter 22-114" }))).await.unwrap();
    policy::retention(&st).await.unwrap();
    let left = |conv: Uuid| {
        let st = st.clone();
        async move { sqlx::query_scalar::<_, i64>("select count(*) from messages where conversation_id = $1").bind(conv).fetch_one(&st.db).await.unwrap() }
    };
    assert_eq!(left(old).await, 0, "past 90 days");
    assert_eq!(left(held).await, 1, "a legal hold keeps it");
}

#[tokio::test]
async fn company_keys_relay_drill_and_rules() {
    let st = st!();
    let c = crew(&st, json!({})).await;
    let add = |provider: &str, label: &str, pos: i32, groups: Vec<Uuid>, budget: Option<i64>| {
        let st = st.clone();
        let (provider, label) = (provider.to_owned(), label.to_owned());
        let ws = c.ws;
        let by = c.owner.id;
        async move {
            let id = Uuid::now_v7();
            sqlx::query(
                "insert into company_provider_keys (id, workspace_id, provider, label, secret_sealed, tail, groups, budget_cents, position, models, default_model, price_in_micros, price_out_micros, added_by)
                 values ($1, $2, $3, $4, $5, 'abcd', $6, $7, $8, '{m1,m2}', 'm2', 3000000, 15000000, $9)",
            )
            .bind(id)
            .bind(ws)
            .bind(&provider)
            .bind(&label)
            .bind(crate::tools::encrypt_token(&format!("sk-test-{label}-0123456789abcdef")).unwrap())
            .bind(&groups)
            .bind(budget)
            .bind(pos)
            .bind(by)
            .execute(&st.db)
            .await
            .unwrap();
            relay::forget(ws);
            id
        }
    };
    let primary = add("anthropic", "production", 0, vec![], Some(500_000)).await;
    let fallback = add("openai", "shared", 1, vec![c.group], None).await;
    let endpoint = add("endpoint", "in-house", 2, vec![], None).await;
    // Key checks never run without being an admin.
    let e = org_providers::overview(State(st.clone()), h(&c.member.token), Path(c.ws)).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::FORBIDDEN);
    let Json(o) = org_providers::overview(State(st.clone()), h(&c.admin.token), Path(c.ws)).await.unwrap();
    assert_eq!(o["keys"].as_array().unwrap().len(), 3);
    assert_eq!(o["keys"][0]["label"], "production");
    assert!(o["keys"][0].get("secret").is_none() && !o.to_string().contains("sk-test"), "never the secret");

    // A run on the member's task picks the primary for its own provider.
    let m = member_of(&st, c.ws, &c.member).await;
    let conv = task(&st, c.ws, c.member.id, "kirana-labs/billing-api").await;
    let p = run_gate::prepare(&st, &m, conv, Some("kirana-labs/billing-api"), "anthropic", "m1", None, None, chrono::Utc::now()).await.unwrap();
    assert_eq!((p.key_id, p.model.as_str(), p.api_key.contains("production")), (Some(primary), "m1", true));
    let gov = p.gov.unwrap();
    // The primary fails: the next step moves to the fallback the group may use.
    let sw = relay::after_failure(&st.db, &gov, "anthropic", "m1", 429, "anthropic error 429 Too Many Requests").await.unwrap().unwrap();
    assert_eq!(sw.key_id, Some(fallback));
    assert_eq!(sw.model, "m2", "another provider thinks with the key's model");
    let r = run(&st, c.ws, c.member.id, conv, "running", 0.2).await;
    relay::handed_over(&st.db, &gov, r, &sw, "Out of credit", std::time::Duration::from_millis(1400)).await;
    let Json(o) = org_providers::overview(State(st.clone()), h(&c.admin.token), Path(c.ws)).await.unwrap();
    assert_eq!(o["keys"][0]["health"]["ok"], false);
    assert_eq!(o["keys"][0]["health"]["what"], "Out of credit");
    assert_eq!(o["tiles"]["handovers"], 1);
    assert_eq!(o["tiles"]["longestPauseMs"], 1400);
    // Requests are recorded with their cost from the key's prices.
    relay::record(&st.db, Some(&gov), Some(c.ws), Some(r), c.member.id, "openai", "m2", 200, std::time::Duration::from_millis(840), Some((1_000_000, 100_000)), None).await;
    let cost: i64 = sqlx::query_scalar("select cost_micros from provider_requests where run_id = $1 and status = 200").bind(r).fetch_one(&st.db).await.unwrap();
    assert_eq!(cost, 4_500_000);
    let Json(hl) = org_providers::health(State(st.clone()), h(&c.admin.token), Path(c.ws), Query(serde_json::from_value(json!({ "days": 30 })).unwrap())).await.unwrap();
    assert!(!hl["providers"].as_array().unwrap().is_empty());

    // The drill: tasks on the fallback would go to the endpoint; nothing is sent.
    sqlx::query("update runs set company_key_id = $2 where id = $1").bind(r).bind(fallback).execute(&st.db).await.unwrap();
    let Json(d) = org_providers::drill(State(st.clone()), h(&c.admin.token), Path(c.ws), body(json!({ "key": fallback, "how": "silent" }))).await.unwrap();
    assert_eq!(d["sent"], false);
    assert_eq!(d["moves"][0]["to"], json!(endpoint));
    // Pinned to the endpoint: only endpoint keys, ever.
    org_providers::put_rules(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "pins": ["kirana-labs/billing-api"], "personalKeys": false, "allFail": "pause", "warnAt": 90 }))).await.unwrap();
    let p = run_gate::prepare(&st, &m, conv, Some("kirana-labs/billing-api"), "anthropic", "m1", None, None, chrono::Utc::now()).await.unwrap();
    assert_eq!(p.key_id, Some(endpoint));
    assert!(!org_providers::personal_keys_allowed(&st, c.ws).await.unwrap());

    // Reorder, remove with undo.
    org_providers::reorder(State(st.clone()), h(&c.admin.token), Path(c.ws), body(json!({ "ids": [endpoint, primary, fallback] }))).await.unwrap();
    let Json(o) = org_providers::overview(State(st.clone()), h(&c.admin.token), Path(c.ws)).await.unwrap();
    assert_eq!(o["keys"][0]["id"], json!(endpoint));
    org_providers::remove_key(State(st.clone()), h(&c.admin.token), Path((c.ws, primary))).await.unwrap();
    org_providers::restore_key(State(st.clone()), h(&c.admin.token), Path((c.ws, primary))).await.unwrap();
    // A key with a malformed field is refused before any request leaves.
    let e = org_providers::add_key(State(st.clone()), h(&c.admin.token), Path(c.ws), body(json!({ "provider": "endpoint", "label": "x", "key": "0123456789abcdefghijk", "baseUrl": "http://10.0.0.1" }))).await.unwrap_err();
    assert!(e.to_string().contains("https"));
    // Draining keys retire once nothing runs on them.
    sqlx::query("update company_provider_keys set state = 'draining' where id = $1").bind(fallback).execute(&st.db).await.unwrap();
    org_providers::tidy(&st).await.unwrap();
    let s: String = sqlx::query_scalar("select state from company_provider_keys where id = $1").bind(fallback).fetch_one(&st.db).await.unwrap();
    assert_eq!(s, "draining", "a task still runs on it");
    sqlx::query("update runs set status = 'completed' where id = $1").bind(r).execute(&st.db).await.unwrap();
    org_providers::tidy(&st).await.unwrap();
    let s: String = sqlx::query_scalar("select state from company_provider_keys where id = $1").bind(fallback).fetch_one(&st.db).await.unwrap();
    assert_eq!(s, "retired");
}

#[tokio::test]
async fn members_pick_the_models_their_admin_connected() {
    let st = st!();
    let c = crew(&st, json!({})).await;
    for (label, models, groups, pos) in [("Ours", vec!["m1", "m2"], vec![], 0), ("Payments only", vec!["m3"], vec![c.group], 1), ("Another group's", vec!["m4"], vec![Uuid::now_v7()], 2)] {
        sqlx::query("insert into company_provider_keys (id, workspace_id, provider, label, secret_sealed, tail, groups, position, models, default_model, added_by) values ($1, $2, 'openai', $3, $4, 'abcd', $5, $6, $7, null, $8)")
            .bind(Uuid::now_v7()).bind(c.ws).bind(label).bind(crate::tools::encrypt_token("sk-test-0123456789abcdef").unwrap()).bind(&groups).bind(pos).bind(models).bind(c.admin.id)
            .execute(&st.db).await.unwrap();
    }
    relay::forget(c.ws);
    let of = |p: &Person| {
        let (st, t) = (st.clone(), p.token.clone());
        async move {
            let Json(v) = super::settings::providers(State(st), h(&t)).await.unwrap();
            v["workspace"].as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>()
        }
    };
    for p in [&c.member] {
        sqlx::query("update users set current_workspace_id = $2 where id = $1").bind(p.id).bind(c.ws).execute(&st.db).await.unwrap();
    }
    perm::changed();
    // Not the key of a group they aren't in; and someone outside gets none.
    assert_eq!(of(&c.member).await, ["openai/m1", "openai/m2", "openai/m3"]);
    assert!(of(&person(&st, "Outsider").await).await.is_empty());
    // A model goes to the key that has it, not to the first of its provider.
    let conv = task(&st, c.ws, c.member.id, "kirana-labs/billing-api").await;
    let m = perm::member(&st.db, c.ws, c.member.id).await.unwrap();
    let got = run_gate::prepare(&st, &m, conv, None, "openai", "m3", None, None, chrono::Utc::now()).await.unwrap();
    assert_eq!(got.model, "m3");
}

#[tokio::test]
async fn hours_budgets_alerts_and_invoices() {
    let st = st!();
    let c = crew(&st, json!({})).await;
    let conv = task(&st, c.ws, c.member.id, "kirana-labs/billing-api").await;
    sqlx::query("update conversations set group_id = $2 where id = $1").bind(conv).bind(c.group).execute(&st.db).await.unwrap();
    run(&st, c.ws, c.member.id, conv, "completed", 60.0).await;
    let Json(b) = billing::summary(State(st.clone()), h(&c.owner.token), Path(c.ws)).await.unwrap();
    assert_eq!(b["seats"], 3);
    assert_eq!(b["pool"], 750);
    assert!((b["used"].as_f64().unwrap() - 60.0).abs() < 0.5, "{b}");
    assert_eq!(b["budgets"][0]["name"], "Payments");
    assert!(billing::summary(State(st.clone()), h(&c.member.token), Path(c.ws)).await.is_err(), "admins only");
    // A budget under what's used: the next task waits for an admin's yes.
    let e = billing::set_budget(State(st.clone()), h(&c.admin.token), Path((c.ws, c.group)), body(json!({ "hours": 20, "alerts": [80], "atBudget": "ask" }))).await.unwrap_err();
    assert!(e.to_string().contains("at least 50"));
    billing::set_budget(State(st.clone()), h(&c.admin.token), Path((c.ws, c.group)), body(json!({ "hours": 50, "alerts": [50, 80, 100], "atBudget": "ask" }))).await.unwrap();
    let why = billing::budget_gate(&st, c.ws, Some(c.group), c.member.id, conv).await.unwrap().unwrap();
    assert!(why.contains("admins' inbox"), "{why}");
    let a: Uuid = sqlx::query_scalar("select id from approvals where workspace_id = $1 and kind = 'budget' and state = 'open'").bind(c.ws).fetch_one(&st.db).await.unwrap();
    billing::budget_gate(&st, c.ws, Some(c.group), c.member.id, conv).await.unwrap();
    let n: i64 = sqlx::query_scalar("select count(*) from approvals where workspace_id = $1 and kind = 'budget'").bind(c.ws).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 1, "asked once");
    // The admin approves: 300 more hours, and the task can start.
    policy::decide(&st, a, c.admin.id, true).await.unwrap();
    assert!(billing::budget_gate(&st, c.ws, Some(c.group), c.member.id, conv).await.unwrap().is_none());
    // Pause: nothing new until the 1st.
    billing::set_budget(State(st.clone()), h(&c.admin.token), Path((c.ws, c.group)), body(json!({ "hours": 50, "alerts": [100], "atBudget": "pause" }))).await.unwrap();
    assert!(billing::budget_gate(&st, c.ws, Some(c.group), c.member.id, conv).await.unwrap().unwrap().contains("until the 1st"));
    billing::set_budget(State(st.clone()), h(&c.admin.token), Path((c.ws, c.group)), body(json!({ "hours": 50, "alerts": [80, 100], "atBudget": "keep" }))).await.unwrap();
    assert!(billing::budget_gate(&st, c.ws, Some(c.group), c.member.id, conv).await.unwrap().is_none());
    // Alerts go out once per threshold and month.
    billing::alerts(&st).await.unwrap();
    billing::alerts(&st).await.unwrap();
    let sent: i64 = sqlx::query_scalar("select count(*) from budget_alerts where workspace_id = $1").bind(c.ws).fetch_one(&st.db).await.unwrap();
    assert_eq!(sent, 1);
    let mails: i64 = sqlx::query_scalar("select count(*) from sent_emails where workspace_id = $1 and kind = 'budget_alert'").bind(c.ws).fetch_one(&st.db).await.unwrap();
    assert!(mails >= 2, "admins hear by email");
    // The pool and the cap: past both, new tasks wait.
    run(&st, c.ws, c.owner.id, conv, "completed", 700.0).await;
    billing::set_cap(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "dollars": 0 }))).await.unwrap();
    assert!(billing::budget_gate(&st, c.ws, None, c.owner.id, conv).await.unwrap().unwrap().contains("doesn't pay for extra hours"));
    assert!(billing::set_cap(State(st.clone()), h(&c.admin.token), Path(c.ws), body(json!({ "dollars": 10 }))).await.is_err(), "the owner sets the cap");
    // Daily usage by group, person and repository.
    for by in ["group", "person", "repo"] {
        let Json(d) = billing::daily(State(st.clone()), h(&c.owner.token), Path(c.ws), Query(serde_json::from_value(json!({ "by": by })).unwrap())).await.unwrap();
        assert!(!d["series"].as_array().unwrap().is_empty(), "{by}");
    }
    // Details are checked like the page checks them.
    let e = billing::set_details(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "contacts": ["finance@kirana.example"], "legalName": "Kirana Labs Private Limited", "country": "India", "address": "12 MG Road, Bengaluru 560001", "taxId": "29ABCDE1234F1Z" }))).await.unwrap_err();
    assert!(e.to_string().contains("GSTIN"));
    let Json(d) = billing::set_details(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "contacts": ["finance@kirana.example", c.owner.email], "legalName": "Kirana Labs Private Limited", "country": "India", "address": "12 MG Road, Bengaluru 560001", "taxId": "29abcde1234f1z5", "poNumber": "PO-77" }))).await.unwrap();
    assert_eq!(d["taxId"], "29ABCDE1234F1Z5");
    // Last month's invoice, as data; building it twice makes one.
    sqlx::query("update workspaces set created_at = now() - interval '2 months' where id = $1").bind(c.ws).execute(&st.db).await.unwrap();
    sqlx::query("update workspace_members set joined_at = now() - interval '2 months' where workspace_id = $1").bind(c.ws).execute(&st.db).await.unwrap();
    // Extra hours are billed, seats are not: those are paid as they are bought. A trial costs nothing.
    sqlx::query("update runs set started_at = started_at - interval '1 month', completed_at = completed_at - interval '1 month' where workspace_id = $1").bind(c.ws).execute(&st.db).await.unwrap();
    billing::set_cap(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "dollars": 100 }))).await.unwrap();
    billing::close_month(&st).await.unwrap();
    let none: i64 = sqlx::query_scalar("select count(*) from invoices where workspace_id = $1").bind(c.ws).fetch_one(&st.db).await.unwrap();
    assert_eq!(none, 0);
    sqlx::query("update workspaces set plan = 'team', trial_ends_at = null where id = $1").bind(c.ws).execute(&st.db).await.unwrap();
    billing::close_month(&st).await.unwrap();
    billing::close_month(&st).await.unwrap();
    let inv = sqlx::query("select id, seats, total_cents, tax_id from invoices where workspace_id = $1").bind(c.ws).fetch_all(&st.db).await.unwrap();
    assert_eq!(inv.len(), 1);
    assert_eq!(inv[0].get::<i32, _>("seats"), 3);
    assert_eq!(inv[0].get::<i32, _>("total_cents"), 250, "760 hours, 750 of them included");
    let iid: Uuid = inv[0].get("id");
    let Json(one) = billing::invoice(State(st.clone()), h(&c.owner.token), Path((c.ws, iid))).await.unwrap();
    assert_eq!(one["lines"][0]["qty"], 3);
}

#[tokio::test]
async fn deletion_requests_holds_exports_and_reports() {
    let st = st!();
    let c = crew(&st, json!({})).await;
    let conv = task(&st, c.ws, c.member.id, "kirana-labs/billing-api").await;
    sqlx::query("insert into messages (id, conversation_id, user_id, role, content) values ($1, $2, $3, 'user', 'my key is sk-proj-abcdefghijklmnopqrstuvwxyz012345')").bind(Uuid::now_v7()).bind(conv).bind(c.member.id).execute(&st.db).await.unwrap();
    let other = task(&st, c.ws, c.admin.id, "kirana-labs/dukaan-web").await;
    sqlx::query("insert into messages (id, conversation_id, user_id, role, content) values ($1, $2, $3, 'user', 'ask Meera Iyer about the GST flow')").bind(Uuid::now_v7()).bind(other).bind(c.admin.id).execute(&st.db).await.unwrap();
    // Log a request: the search finds her profile, task and the mention.
    let Json(r) = compliance::log_request(State(st.clone()), h(&c.admin.token), Path(c.ws), body(json!({ "who": "Meera Iyer", "received": "today", "days": 30 }))).await.unwrap();
    let rid: Uuid = r["id"].as_str().unwrap().parse().unwrap();
    compliance::search(&st, c.ws, rid).await.unwrap();
    let Json(sc) = compliance::scope(State(st.clone()), h(&c.admin.token), Path((c.ws, rid))).await.unwrap();
    assert_eq!((sc["transcripts"].as_i64(), sc["mentions"].as_i64(), sc["profile"].as_bool()), (Some(1), Some(1), Some(true)));
    let e = compliance::run_deletion(State(st.clone()), h(&c.admin.token), Path((c.ws, rid)), body(json!({ "confirm": "delete" }))).await.unwrap_err();
    assert!(e.to_string().contains("matches"), "mentions are checked first: {e}");
    let Json(mx) = compliance::matches(State(st.clone()), h(&c.admin.token), Path((c.ws, rid))).await.unwrap();
    assert_eq!(mx["matches"].as_array().unwrap().len(), 1);
    compliance::review(State(st.clone()), h(&c.admin.token), Path((c.ws, rid))).await.unwrap();
    // A hold stops the clock; deletion is refused; lifting adds the days back.
    let Json(hold) = compliance::place_hold(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "kind": "person", "person": c.member.id, "matter": "Matter 22-114", "reviewOn": "2027-03-31" }))).await.unwrap();
    assert_eq!(hold["frozen"].as_array().unwrap().len(), 1);
    let e = compliance::place_hold(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "kind": "person", "person": c.member.id, "matter": "Other" }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::CONFLICT);
    assert!(compliance::run_deletion(State(st.clone()), h(&c.admin.token), Path((c.ws, rid)), body(json!({ "confirm": "delete" }))).await.unwrap_err().to_string().contains("legal hold"));
    sqlx::query("update deletion_requests set paused_at = now() - interval '3 days' where id = $1").bind(rid).execute(&st.db).await.unwrap();
    let hid: Uuid = hold["id"].as_str().unwrap().parse().unwrap();
    compliance::lift_hold(State(st.clone()), h(&c.owner.token), Path((c.ws, hid))).await.unwrap();
    let (paused, st_): (i32, String) = sqlx::query_as("select paused_days, status from deletion_requests where id = $1").bind(rid).fetch_one(&st.db).await.unwrap();
    assert_eq!((paused, st_.as_str()), (3, "ready"));
    // Delete for good, with a receipt.
    assert!(compliance::run_deletion(State(st.clone()), h(&c.admin.token), Path((c.ws, rid)), body(json!({ "confirm": "nope" }))).await.is_err());
    let Json(done) = compliance::run_deletion(State(st.clone()), h(&c.admin.token), Path((c.ws, rid)), body(json!({ "confirm": "delete" }))).await.unwrap();
    assert_eq!(done["status"], "deleted");
    assert!(done["receipt"].as_str().unwrap().starts_with("del_"));
    let n: i64 = sqlx::query_scalar("select count(*) from conversations where id = $1").bind(conv).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 0);
    let text: String = sqlx::query_scalar("select content from messages where conversation_id = $1").bind(other).fetch_one(&st.db).await.unwrap();
    assert_eq!(text, "ask [removed] about the GST flow");
    let receipt = compliance::receipt(State(st.clone()), h(&c.admin.token), Path((c.ws, rid))).await.unwrap().into_response();
    assert_eq!(receipt.status(), StatusCode::OK);

    // Reports from live data.
    for name in ["access-review", "audit-summary", "data-inventory", "deletion-log"] {
        let res = compliance::report(State(st.clone()), h(&c.admin.token), Path((c.ws, format!("{name}.csv")))).await.unwrap().into_response();
        assert_eq!(res.status(), StatusCode::OK, "{name}");
        let bytes = axum::body::to_bytes(res.into_body(), 1 << 20).await.unwrap();
        let text = String::from_utf8(bytes.to_vec()).unwrap();
        if name == "access-review" {
            assert!(text.contains("Wei Chen") && text.starts_with("name,email,role"), "{text}");
        }
        if name == "deletion-log" {
            assert!(text.contains("Matter 22-114") && text.contains("del_"), "{text}");
        }
    }

    // An export: built in the background, secrets sealed, its link works once.
    let conv2 = task(&st, c.ws, c.admin.id, "kirana-labs/billing-api").await;
    sqlx::query("insert into messages (id, conversation_id, user_id, role, content) values ($1, $2, $3, 'user', 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789')").bind(Uuid::now_v7()).bind(conv2).bind(c.admin.id).execute(&st.db).await.unwrap();
    assert!(compliance::start_export(State(st.clone()), h(&c.admin.token), Path(c.ws), body(json!({ "scope": "workspace", "include": [], "format": "csv" }))).await.is_err());
    let Json(ex) = compliance::start_export(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "scope": "workspace", "include": ["tasks", "audit", "people", "policies", "usage"], "format": "json" }))).await.unwrap();
    let eid: Uuid = ex["id"].as_str().unwrap().parse().unwrap();
    let mut link = None;
    for _ in 0..100 {
        let Json(s) = compliance::export_status(State(st.clone()), h(&c.owner.token), Path((c.ws, eid))).await.unwrap();
        if s["status"] == "ready" {
            link = s["link"].as_str().map(str::to_owned);
            break;
        }
        assert_ne!(s["status"], "failed", "{s}");
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    let link = link.expect("the export finishes");
    let token = link.trim_start_matches("/exports/").to_owned();
    let res = compliance::download(State(st.clone()), Path(token.clone())).await.unwrap().into_response();
    let bytes = axum::body::to_bytes(res.into_body(), 50 << 20).await.unwrap();
    assert_eq!(&bytes[..4], &[0x50, 0x4b, 0x03, 0x04]);
    let all = String::from_utf8_lossy(&bytes);
    assert!(all.contains("tasks.csv") && all.contains("[sealed]") && !all.contains("ghp_abcdef"), "secrets are taken out");
    assert!(compliance::download(State(st.clone()), Path(token)).await.is_err(), "the link works once");
    let Json(s) = compliance::export_status(State(st.clone()), h(&c.owner.token), Path((c.ws, eid))).await.unwrap();
    assert_eq!(s["status"], "used");
    assert!(s["link"].is_null(), "the link is shown once");
    let Json(o) = compliance::overview(State(st.clone()), h(&c.admin.token), Path(c.ws)).await.unwrap();
    assert!(o["people"].as_array().unwrap().iter().any(|p| p["former"] == true), "former members are listed");
}

#[tokio::test]
async fn support_tickets_with_case_files_and_both_sides() {
    let st = st!();
    let c = crew(&st, json!({})).await;
    let staffer = person(&st, "Lena Hoffmann").await;
    // SAFETY: only this test reads these variables.
    unsafe {
        std::env::set_var("SUPPORT_STAFF_EMAILS", staffer.email.to_lowercase());
    }
    let conv = task(&st, c.ws, c.member.id, "kirana-labs/billing-api").await;
    let r = run(&st, c.ws, c.member.id, conv, "running", 0.3).await;
    sqlx::query("insert into run_events (id, run_id, sequence, event_type, payload) values ($1, $2, 1, 'tool-call-output-available', $3)")
        .bind(Uuid::now_v7())
        .bind(r)
        .bind(json!({ "type": "tool-call-output-available", "data": { "result": { "output": "npm ERR! 401 token=ghp_abcdefghijklmnopqrstuvwxyz0123456789\nretrying" } } }))
        .execute(&st.db)
        .await
        .unwrap();
    let Json(cf) = support::case_file_route(State(st.clone()), h(&c.admin.token), Path(c.ws), Query(serde_json::from_value(json!({ "task": conv })).unwrap())).await.unwrap();
    assert_eq!(cf["sealed"], 1);
    let log = cf["items"].as_array().unwrap().iter().find(|i| i["key"] == "log").unwrap();
    assert!(log["log"].as_str().unwrap().contains("[sealed]") && !cf.to_string().contains("ghp_abc"));
    assert!(support::overview(State(st.clone()), h(&c.member.token), Path(c.ws)).await.is_err(), "admins only");
    let e = support::open_ticket(State(st.clone()), h(&c.admin.token), Path(c.ws), body(json!({ "sev": 2, "subject": " " }))).await.unwrap_err();
    assert!(e.to_string().contains("few words"));
    let Json(t) = support::open_ticket(State(st.clone()), h(&c.admin.token), Path(c.ws), body(json!({ "sev": 2, "subject": "The agent has been installing for 18 minutes", "task": conv, "items": ["task", "log"] }))).await.unwrap();
    let tid: Uuid = t["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(t["messages"][0]["attachment"]["items"], 2);
    assert!(t["promise"]["who"].as_str().unwrap().contains("Lena"));
    let number = t["number"].as_str().unwrap().trim_start_matches("T-").parse::<i32>().unwrap();
    let staff_mail: i64 = sqlx::query_scalar("select count(*) from sent_emails where to_address = $1 and subject like $2").bind(staffer.email.to_lowercase()).bind(format!("[T-{number}]%")).fetch_one(&st.db).await.unwrap();
    assert_eq!(staff_mail, 1);
    // Staff only see the staff side.
    assert!(support::staff_list(State(st.clone()), h(&c.admin.token)).await.is_err());
    let Json(all) = support::staff_list(State(st.clone()), h(&staffer.token)).await.unwrap();
    assert!(all["tickets"].as_array().unwrap().iter().any(|x| x["id"] == json!(tid)));
    let Json(after) = support::staff_reply(State(st.clone()), h(&staffer.token), Path(tid), body(json!({ "body": "Your registry token expired; rotate it in the environment." }))).await.unwrap();
    assert_eq!(after["status"], "waiting_you");
    assert!(after["firstReplyAt"].is_string());
    let customer_mail: i64 = sqlx::query_scalar("select count(*) from sent_emails where to_address = $1 and subject like $2").bind(c.admin.email.to_lowercase()).bind(format!("[T-{number}]%")).fetch_one(&st.db).await.unwrap();
    assert_eq!(customer_mail, 2, "the copy when sent, then the reply");
    let Json(t2) = support::reply(State(st.clone()), h(&c.admin.token), Path((c.ws, tid)), body(json!({ "body": "Rotated, thanks." }))).await.unwrap();
    assert_eq!(t2["status"], "waiting_us");
    let Json(t3) = support::solve(State(st.clone()), h(&c.admin.token), Path((c.ws, tid))).await.unwrap();
    assert_eq!(t3["status"], "solved");
    assert!(t3["messages"].as_array().unwrap().last().unwrap()["body"].as_str().unwrap().starts_with("Marked solved by Wei"));
    let Json(t4) = support::reopen(State(st.clone()), h(&c.admin.token), Path((c.ws, tid))).await.unwrap();
    assert_eq!(t4["status"], "waiting_us");
    let Json(o) = support::overview(State(st.clone()), h(&c.admin.token), Path(c.ws)).await.unwrap();
    assert_eq!(o["record"]["answered"], 1);
    assert_eq!(o["promises"].as_array().unwrap().len(), 4);
}

#[tokio::test]
async fn runner_pools_join_tokens_heartbeats_and_placement() {
    let st = st!();
    let c = crew(&st, json!({})).await;
    let e = runners::set_placement(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "repo": "kirana-labs/billing-api", "mode": "only" }))).await.unwrap_err();
    assert!(e.to_string().contains("Connect a runner pool first"));
    assert!(runners::create_pool(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "name": "Mumbai Prod", "cloud": "aws", "region": "ap-south-1" }))).await.is_err());
    let Json(p) = runners::create_pool(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "name": "mumbai-prod", "cloud": "aws", "region": "ap-south-1" }))).await.unwrap();
    let pid: Uuid = p["id"].as_str().unwrap().parse().unwrap();
    let token = p["token"].as_str().unwrap().to_owned();
    assert!(runners::create_pool(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "name": "mumbai-prod", "cloud": "aws", "region": "ap-south-1" }))).await.is_err(), "names are unique");
    let stored: String = sqlx::query_scalar("select token_hash from runner_tokens where pool_id = $1").bind(pid).fetch_one(&st.db).await.unwrap();
    assert_ne!(stored, token, "only a hash is kept");
    // The runner joins once with it.
    let Json(reg) = runners::register(State(st.clone()), body(json!({ "token": token, "name": "mumbai-prod-01", "version": "2.14.0", "cpus": 8, "memoryGb": 32, "slots": 4, "address": "10.40.12.7" }))).await.unwrap();
    assert!(runners::register(State(st.clone()), body(json!({ "token": token, "name": "again" }))).await.is_err(), "single use");
    let secret = reg["secret"].as_str().unwrap().to_owned();
    let Json(hb) = runners::heartbeat(State(st.clone()), h(&secret), body(json!({ "tasks": 3, "cpuPct": 82, "memPct": 40 }))).await.unwrap();
    assert_eq!((hb["drain"].as_bool(), hb["disconnect"].as_bool()), (Some(false), Some(false)));
    assert!(runners::heartbeat(State(st.clone()), h("lcrs_wrong"), body(json!({}))).await.is_err());
    let Json(o) = runners::overview(State(st.clone()), h(&c.admin.token), Path(c.ws)).await.unwrap();
    assert_eq!(o["pools"][0]["health"], "healthy");
    assert_eq!(o["pools"][0]["slots"], 4);
    assert_eq!(o["pools"][0]["runners"][0]["cpu"], 82);
    assert_eq!(o["runnerProgram"]["available"], false);
    // Drain, then remove: the runner hears it at its next heartbeat.
    runners::drain(State(st.clone()), h(&c.owner.token), Path((c.ws, pid))).await.unwrap();
    let Json(hb) = runners::heartbeat(State(st.clone()), h(&secret), body(json!({ "tasks": 1 }))).await.unwrap();
    assert_eq!(hb["drain"], true);
    // Placement: company runners only means its tasks wait.
    runners::set_placement(State(st.clone()), h(&c.owner.token), Path(c.ws), body(json!({ "repo": "kirana-labs/billing-api", "mode": "only" }))).await.unwrap();
    assert!(runners::placement_wait(&st, c.ws, Some("kirana-labs/billing-api")).await.unwrap().is_some());
    assert!(runners::placement_wait(&st, c.ws, Some("kirana-labs/dukaan-web")).await.unwrap().is_none());
    runners::remove_pool(State(st.clone()), h(&c.owner.token), Path((c.ws, pid))).await.unwrap();
    let Json(hb) = runners::heartbeat(State(st.clone()), h(&secret), body(json!({}))).await.unwrap();
    assert_eq!(hb["disconnect"], true);
    // A trace from a real run's events.
    let conv = task(&st, c.ws, c.member.id, "kirana-labs/billing-api").await;
    let r = run(&st, c.ws, c.member.id, conv, "completed", 0.2).await;
    sqlx::query("insert into run_events (id, run_id, sequence, event_type, payload) values ($1, $2, 1, 'tool-call-start', $3)").bind(Uuid::now_v7()).bind(r).bind(json!({ "type": "tool-call-start", "data": { "toolName": "read_file" } })).execute(&st.db).await.unwrap();
    let Json(t) = runners::trace(State(st.clone()), h(&c.admin.token), Path(c.ws), Query(serde_json::from_value(json!({ "run": r })).unwrap())).await.unwrap();
    assert_eq!(t["steps"].as_array().unwrap().len(), 7);
    assert!(t["steps"][1]["text"].as_str().unwrap().contains("1 file reads"));
}

/// Each test account signs up from its own address, so the sign-up limit
/// (ten an hour from one address) doesn't trip across tests.
fn signup_headers() -> HeaderMap {
    let mut hh = h("x");
    let n = Uuid::now_v7().as_u128();
    hh.insert("x-real-ip", HeaderValue::from_str(&format!("203.0.{}.{}", (n >> 8) as u8, n as u8)).unwrap());
    hh
}

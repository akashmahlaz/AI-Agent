#![allow(unused_must_use)]
//! Database tests for workspaces, members, groups, roles, invites, sessions
//! and the audit log. They run against the Postgres in TEST_DATABASE_URL
//! (each test makes its own people and workspaces, so they can share one
//! database) and are skipped when it isn't set.

use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{auth, conversations, error::AppError, invites, perm, session, workspaces};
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
        workspace_root: std::env::temp_dir().join("w1-tests"),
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

#[tokio::test]
async fn sign_up_makes_a_personal_workspace_and_a_session() {
    let st = st!();
    let p = person(&st, "Asha").await;
    let Json(list) = workspaces::list(State(st.clone()), h(&p.token)).await.unwrap();
    let ws = &list["workspaces"][0];
    assert_eq!(ws["kind"], "personal");
    assert_eq!(ws["role"], "owner");
    assert_eq!(ws["current"], true);
    let Json(s) = session::list(State(st.clone()), h(&p.token)).await.unwrap();
    assert_eq!(s["sessions"].as_array().unwrap().len(), 1);
    assert_eq!(s["sessions"][0]["current"], true);
    assert_eq!(s["sessions"][0]["device"], "Chrome on Mac");
    assert_eq!(s["sessions"][0]["ip"], "203.0.113.9");
    assert_eq!(audit_count(&st, None, "auth.signed_up").await >= 1, true);
    // Signing out ends that token for good.
    auth::logout(State(st.clone()), h(&p.token)).await.unwrap();
    let e = perm::authed(&st, &h(&p.token)).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn sign_out_everywhere_and_session_limits() {
    let st = st!();
    let p = person(&st, "Bilal").await;
    // A second sign-in.
    let (_, Json(res)) = auth::login(State(st.clone()), h("x"), body(json!({ "email": p.email, "password": "a long enough password" }))).await.unwrap();
    let second = serde_json::to_value(&res).unwrap()["access_token"].as_str().unwrap().to_owned();
    let Json(s) = session::list(State(st.clone()), h(&p.token)).await.unwrap();
    assert_eq!(s["sessions"].as_array().unwrap().len(), 2);
    // Sign out the other one only.
    let other: Uuid = s["sessions"].as_array().unwrap().iter().find(|x| x["current"] == false).unwrap()["id"].as_str().unwrap().parse().unwrap();
    session::sign_out_one(State(st.clone()), h(&p.token), Path(other)).await.unwrap();
    assert_eq!(status(&perm::authed(&st, &h(&second)).await.unwrap_err()), StatusCode::UNAUTHORIZED);
    perm::authed(&st, &h(&p.token)).await.unwrap();
    // Everywhere but here.
    let (_, Json(res)) = auth::login(State(st.clone()), h("x"), body(json!({ "email": p.email, "password": "a long enough password" }))).await.unwrap();
    let third = serde_json::to_value(&res).unwrap()["access_token"].as_str().unwrap().to_owned();
    let Json(r) = session::sign_out_all(State(st.clone()), h(&p.token), Some(body(json!({ "keepCurrent": true })))).await.unwrap();
    assert_eq!(r["signedOut"], 1);
    assert!(perm::authed(&st, &h(&third)).await.is_err());
    perm::authed(&st, &h(&p.token)).await.unwrap();

    // A team workspace's idle limit ends a session that sat unused.
    let (ws, _) = team(&st, &p, &[]).await;
    workspaces::update(State(st.clone()), h(&p.token), Path(ws), body(json!({ "sessionIdleMinutes": 15 }))).await.unwrap();
    sqlx::query("update auth_sessions set last_seen_at = now() - interval '20 minutes' where user_id = $1").bind(p.id).execute(&st.db).await.unwrap();
    session::forget_user(p.id, None);
    assert!(perm::authed(&st, &h(&p.token)).await.is_err());
}

#[tokio::test]
async fn old_tokens_work_until_sign_out_everywhere() {
    let st = st!();
    let p = person(&st, "Chen").await;
    // A token made before sessions: same format, no session id.
    let claims = json!({ "sub": p.id, "email": p.email, "iss": "lovecode", "aud": "lovecode", "exp": chrono::Utc::now().timestamp() + 600, "iat": chrono::Utc::now().timestamp() - 10 });
    let part = base64ct::Base64UrlUnpadded::encode_string(&serde_json::to_vec(&claims).unwrap());
    use base64ct::Encoding;
    use hmac::{KeyInit, Mac};
    let mut mac = hmac::Hmac::<sha2::Sha256>::new_from_slice(b"test-secret").unwrap();
    mac.update(format!("v1.{part}").as_bytes());
    let sig = base64ct::Base64UrlUnpadded::encode_string(&mac.finalize().into_bytes());
    let legacy = format!("v1.{part}.{sig}");
    assert_eq!(perm::authed(&st, &h(&legacy)).await.unwrap().user_id, p.id);
    session::revoke_all(&st, p.id, None).await.unwrap();
    assert!(perm::authed(&st, &h(&legacy)).await.is_err());
}

#[tokio::test]
async fn creating_a_workspace_holds_invites_until_it_opens_then_accepting_joins() {
    let st = st!();
    let owner = person(&st, "Akash").await;
    let neha = person(&st, "Neha").await;
    let other = person(&st, "Lena").await;
    let (ws, group) = team(&st, &owner, &[&neha.email, "guest@outside.example"]).await;
    // Held: nothing is sent and the invite list is empty until it opens.
    let sent: i64 = sqlx::query("select count(*) as n from sent_emails where workspace_id = $1").bind(ws).fetch_one(&st.db).await.unwrap().get("n");
    assert_eq!(sent, 0);
    let Json(open) = workspaces::open(State(st.clone()), h(&owner.token), Path(ws)).await.unwrap();
    assert_eq!(open["invitesSent"], 2);
    let Json(list) = invites::list(State(st.clone()), h(&owner.token), Path(ws)).await.unwrap();
    let guest = list["invites"].as_array().unwrap().iter().find(|i| i["email"] == "guest@outside.example").unwrap();
    assert_eq!(guest["role"], "viewer");
    assert_eq!(guest["external"], true);

    let token = mailed_token(&st, &neha.email).await;
    let Json(page) = invites::show(State(st.clone()), Path(token.clone())).await.unwrap();
    assert_eq!(page["workspace"]["name"], "Kirana Labs");
    assert_eq!(page["groups"][0]["name"], "Payments");
    let repos = page["repos"].as_array().unwrap();
    assert!(repos.iter().any(|r| r["repo"] == "kirana-labs/billing-api" && r["usable"] == true));
    assert!(repos.iter().any(|r| r["repo"] == "kirana-labs/dukaan-web" && r["usable"] == false));
    // The wrong account is told which address the invite is for.
    let e = invites::accept(State(st.clone()), h(&other.token), Path(token.clone())).await.unwrap_err();
    match e {
        AppError::Detail(s, "wrong_account", _, d) => {
            assert_eq!(s, StatusCode::CONFLICT);
            assert_eq!(d["invitedEmail"], neha.email.to_lowercase());
        }
        other => panic!("expected wrong account, got {other:?}"),
    }
    let Json(joined) = invites::accept(State(st.clone()), h(&neha.token), Path(token.clone())).await.unwrap();
    assert_eq!(joined["workspaceId"], ws.to_string());
    let m = perm::member(&st.db, ws, neha.id).await.unwrap();
    assert_eq!(m.role, perm::BaseRole::Member);
    assert!(perm::group_repos(&st.db, ws, neha.id).await.unwrap().contains(&"kirana-labs/billing-api".to_owned()));
    let in_group: bool = sqlx::query("select exists(select 1 from group_members where group_id = $1 and user_id = $2)").bind(group).bind(neha.id).fetch_one(&st.db).await.unwrap().get(0);
    assert!(in_group);
    // Joining switched them in, and a used link is gone.
    assert_eq!(perm::current_workspace(&st, neha.id).await.unwrap(), ws);
    assert_eq!(status(&invites::accept(State(st.clone()), h(&neha.token), Path(token.clone())).await.unwrap_err()), StatusCode::GONE);
    assert_eq!(audit_count(&st, Some(ws), "member.joined").await, 1);
    let Json(info) = workspaces::get(State(st.clone()), h(&owner.token), Path(ws)).await.unwrap();
    assert_eq!(info["members"], 2);
    assert_eq!(info["pendingInvites"], 1);
}

#[tokio::test]
async fn invites_check_addresses_and_can_be_revoked_restored_and_renewed() {
    let st = st!();
    let owner = person(&st, "Meera").await;
    let wei = person(&st, "Wei").await;
    let (ws, group) = team(&st, &owner, &[]).await;
    let Json(r) = invites::create(
        State(st.clone()),
        h(&owner.token),
        Path(ws),
        body(json!({ "emails": ["ravi.k@kirana.example", "bad-address", "ravi.k@kirana.example", owner.email, wei.email], "role": "member", "groups": [group] })),
    )
    .await
    .unwrap();
    assert_eq!(r["sent"], 2);
    let reasons: Vec<&str> = r["skipped"].as_array().unwrap().iter().map(|s| s["reason"].as_str().unwrap()).collect();
    assert_eq!(reasons, vec!["not an email", "listed twice", "already a member"]);
    // Asking again gives the open invite a fresh link instead of a second invite.
    let Json(again) = invites::create(State(st.clone()), h(&owner.token), Path(ws), body(json!({ "emails": ["ravi.k@kirana.example"], "groups": [group] }))).await.unwrap();
    assert_eq!(again["refreshed"], 1);
    assert_eq!(again["sent"], 0);
    // No group, no invite.
    let e = invites::create(State(st.clone()), h(&owner.token), Path(ws), body(json!({ "emails": ["x@kirana.example"], "groups": [] }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::BAD_REQUEST);

    let token = mailed_token(&st, "ravi.k@kirana.example").await;
    let id: Uuid = sqlx::query("select id from workspace_invites where workspace_id = $1 and email = 'ravi.k@kirana.example'").bind(ws).fetch_one(&st.db).await.unwrap().get("id");
    let Json(link) = invites::copy_link(State(st.clone()), h(&owner.token), Path((ws, id))).await.unwrap();
    assert_eq!(link["url"], format!("http://app.test/invite/{token}"));
    invites::revoke(State(st.clone()), h(&owner.token), Path((ws, id))).await.unwrap();
    assert_eq!(status(&invites::show(State(st.clone()), Path(token.clone())).await.unwrap_err()), StatusCode::NOT_FOUND);
    invites::restore(State(st.clone()), h(&owner.token), Path((ws, id))).await.unwrap();
    invites::show(State(st.clone()), Path(token.clone())).await.unwrap();

    // Expired: the page gets 410 with who sent it, and can ask for a new one once.
    sqlx::query("update workspace_invites set expires_at = now() - interval '1 hour' where id = $1").bind(id).execute(&st.db).await.unwrap();
    match invites::show(State(st.clone()), Path(token.clone())).await.unwrap_err() {
        AppError::Detail(s, "expired", _, d) => {
            assert_eq!(s, StatusCode::GONE);
            assert_eq!(d["inviter"]["name"], "Meera");
        }
        other => panic!("expected expired, got {other:?}"),
    }
    invites::request_new(State(st.clone()), h("x"), Path(token.clone())).await.unwrap();
    assert_eq!(status(&invites::request_new(State(st.clone()), h("x"), Path(token.clone())).await.unwrap_err()), StatusCode::CONFLICT);
    let asked: i64 = sqlx::query("select count(*) as n from sent_emails where kind = 'invite_request' and to_address = $1").bind(owner.email.to_lowercase()).fetch_one(&st.db).await.unwrap().get("n");
    assert_eq!(asked, 1);
    invites::resend(State(st.clone()), h(&owner.token), Path((ws, id))).await.unwrap();
    invites::show(State(st.clone()), Path(token.clone())).await.unwrap();
    // Fixing the address sends a new link; the old one stops.
    invites::fix(State(st.clone()), h(&owner.token), Path((ws, id)), body(json!({ "email": "ravi.kumar@kirana.example" }))).await.unwrap();
    assert!(invites::show(State(st.clone()), Path(token)).await.is_err());
    invites::show(State(st.clone()), Path(mailed_token(&st, "ravi.kumar@kirana.example").await)).await.unwrap();
    // Someone who can't invite gets 403.
    let e = invites::list(State(st.clone()), h(&wei.token), Path(ws)).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::FORBIDDEN);
    assert!(audit_count(&st, Some(ws), "invite.revoked").await == 1 && audit_count(&st, Some(ws), "invite.email_fixed").await == 1);
}

/// Owner, an admin and a member in one workspace.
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

#[tokio::test]
async fn members_roles_suspend_and_remove_follow_the_rules() {
    let st = st!();
    let (ws, _group, owner, admin, member) = crew(&st).await;
    // Only owners and admins see the member list.
    let e = workspaces::members(State(st.clone()), h(&member.token), Path(ws), Query(Default::default())).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::FORBIDDEN);
    let Json(list) = workspaces::members(State(st.clone()), h(&admin.token), Path(ws), Query(Default::default())).await.unwrap();
    assert_eq!(list["members"].as_array().unwrap().len(), 3);
    assert_eq!(list["members"][0]["role"], "owner");
    // The owner's role can't change and nobody becomes owner this way.
    assert_eq!(status(&workspaces::set_role(State(st.clone()), h(&admin.token), Path((ws, owner.id)), body(json!({ "role": "member" }))).await.unwrap_err()), StatusCode::BAD_REQUEST);
    assert_eq!(status(&workspaces::set_role(State(st.clone()), h(&admin.token), Path((ws, member.id)), body(json!({ "role": "owner" }))).await.unwrap_err()), StatusCode::BAD_REQUEST);
    // A member can't change roles.
    assert_eq!(status(&workspaces::set_role(State(st.clone()), h(&member.token), Path((ws, admin.id)), body(json!({ "role": "viewer" }))).await.unwrap_err()), StatusCode::FORBIDDEN);
    // A viewer can't start tasks.
    workspaces::set_roles(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "ids": [member.id], "role": "viewer" }))).await.unwrap();
    let e = conversations::create_conversation(State(st.clone()), h(&member.token), body(json!({ "title": "x" }))).await.err().unwrap();
    assert_eq!(status(&e), StatusCode::FORBIDDEN);
    workspaces::set_roles(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "ids": [member.id], "role": "member" }))).await.unwrap();
    conversations::create_conversation(State(st.clone()), h(&member.token), body(json!({ "title": "x" }))).await.unwrap();
    assert_eq!(audit_count(&st, Some(ws), "member.role_changed").await, 3);

    // Suspend blocks the workspace; restore brings it back; the owner and
    // yourself are never suspended.
    workspaces::suspend(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "ids": [member.id] }))).await.unwrap();
    assert_eq!(status(&perm::member(&st.db, ws, member.id).await.unwrap_err()), StatusCode::FORBIDDEN);
    workspaces::restore(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "ids": [member.id] }))).await.unwrap();
    perm::member(&st.db, ws, member.id).await.unwrap();
    assert!(workspaces::suspend(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "ids": [owner.id] }))).await.is_err());
    assert!(workspaces::suspend(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "ids": [admin.id] }))).await.is_err());
    // Remove, then undo.
    workspaces::remove_one(State(st.clone()), h(&admin.token), Path((ws, member.id))).await.unwrap();
    let Json(list) = workspaces::members(State(st.clone()), h(&admin.token), Path(ws), Query(Default::default())).await.unwrap();
    assert_eq!(list["members"].as_array().unwrap().len(), 2);
    workspaces::restore(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "ids": [member.id] }))).await.unwrap();
    // An admin signs someone out everywhere.
    workspaces::revoke_sessions(State(st.clone()), h(&admin.token), Path((ws, member.id))).await.unwrap();
    assert!(perm::authed(&st, &h(&member.token)).await.is_err());
    for k in ["member.suspended", "member.restored", "member.removed", "member.readded", "member.signed_out"] {
        assert_eq!(audit_count(&st, Some(ws), k).await, 1, "{k}");
    }
    // The CSV has a row per person.
    let csv = workspaces::members_csv(State(st.clone()), h(&owner.token), Path(ws)).await.unwrap();
    let bytes = axum::body::to_bytes(csv.into_body(), 1 << 20).await.unwrap();
    assert_eq!(String::from_utf8(bytes.to_vec()).unwrap().lines().count(), 4);
}

#[tokio::test]
async fn groups_and_the_repositories_agents_may_open() {
    let st = st!();
    let (ws, payments, owner, admin, member) = crew(&st).await;
    let Json(g) = workspaces::create_group(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "name": "Storefront", "leadId": admin.id, "repos": ["kirana-labs/dukaan-web"] }))).await.unwrap();
    let storefront: Uuid = g["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(status(&workspaces::create_group(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "name": "storefront" }))).await.unwrap_err()), StatusCode::CONFLICT);
    // The member's agents open only Payments' repository.
    let m = perm::member(&st.db, ws, member.id).await.unwrap();
    perm::repo_allowed(&st, &m, "kirana-labs/billing-api").await.unwrap();
    assert!(perm::repo_allowed(&st, &m, "kirana-labs/dukaan-web").await.is_err());
    workspaces::add_to_group(State(st.clone()), h(&admin.token), Path((ws, storefront)), body(json!({ "ids": [member.id] }))).await.unwrap();
    perm::repo_allowed(&st, &m, "KIRANA-LABS/dukaan-web").await.unwrap();
    // Leaving one group is fine; leaving the last isn't.
    workspaces::leave_group(State(st.clone()), h(&admin.token), Path((ws, payments, member.id))).await.unwrap();
    let e = workspaces::leave_group(State(st.clone()), h(&admin.token), Path((ws, storefront, member.id))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::CONFLICT);
    workspaces::update_group(State(st.clone()), h(&owner.token), Path((ws, storefront)), body(json!({ "repos": ["kirana-labs/dukaan-web", "kirana-labs/design-system"], "colour": "#ff5c8a" }))).await.unwrap();
    let Json(gs) = workspaces::groups(State(st.clone()), h(&owner.token), Path(ws)).await.unwrap();
    let sf = gs["groups"].as_array().unwrap().iter().find(|g| g["name"] == "Storefront").unwrap().clone();
    assert_eq!(sf["repos"], json!(["kirana-labs/design-system", "kirana-labs/dukaan-web"]));
    assert_eq!(sf["leadId"], admin.id.to_string());
    assert!(gs["repos"].as_array().unwrap().len() >= 3);
    assert_eq!(audit_count(&st, Some(ws), "group.updated").await, 1);
    // A member can't manage groups.
    assert_eq!(status(&workspaces::create_group(State(st.clone()), h(&member.token), Path(ws), body(json!({ "name": "Data" }))).await.unwrap_err()), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn task_access_follows_owner_groups_and_roles() {
    let st = st!();
    let (ws, _payments, owner, admin, member) = crew(&st).await;
    let Json(t) = conversations::create_conversation(State(st.clone()), h(&member.token), body(json!({ "title": "Rate limit" }))).await.unwrap();
    let id: Uuid = serde_json::to_value(&t).unwrap()["_id"].as_str().unwrap().parse().unwrap();
    let conv_ws: Uuid = sqlx::query("select workspace_id from conversations where id = $1").bind(id).fetch_one(&st.db).await.unwrap().get(0);
    assert_eq!(conv_ws, ws);
    let auth_of = |p: &Person| perm::Authed { user_id: p.id, session_id: None };
    // The starter reads and writes; an admin (sees every task) reads but
    // can't write; an outsider sees nothing.
    perm::task(&st, &auth_of(&member), id, perm::TaskAccess::Write).await.unwrap();
    perm::task(&st, &auth_of(&admin), id, perm::TaskAccess::Read).await.unwrap();
    assert_eq!(status(&perm::task(&st, &auth_of(&admin), id, perm::TaskAccess::Write).await.unwrap_err()), StatusCode::FORBIDDEN);
    perm::task(&st, &auth_of(&owner), id, perm::TaskAccess::Stop).await.unwrap();
    let stranger = person(&st, "Stranger").await;
    assert_eq!(status(&perm::task(&st, &auth_of(&stranger), id, perm::TaskAccess::Read).await.unwrap_err()), StatusCode::NOT_FOUND);
    // The sidebar list is the current workspace's.
    let Json(mine) = conversations::list_conversations(State(st.clone()), Query(Default::default()), h(&member.token)).await.unwrap();
    assert_eq!(mine.len(), 1);
    let personal = workspaces::ensure_personal(&st.db, member.id).await.unwrap();
    workspaces::switch(State(st.clone()), h(&member.token), Path(personal)).await.unwrap();
    let Json(mine) = conversations::list_conversations(State(st.clone()), Query(Default::default()), h(&member.token)).await.unwrap();
    assert_eq!(mine.len(), 0);
}

#[tokio::test]
async fn custom_roles_replace_built_in_permissions() {
    let st = st!();
    let (ws, _g, owner, admin, member) = crew(&st).await;
    let Json(roles) = workspaces::roles(State(st.clone()), h(&admin.token), Path(ws)).await.unwrap();
    assert_eq!(roles["catalogue"].as_array().unwrap().len(), 23);
    assert_eq!(roles["roles"].as_array().unwrap().len(), 4);
    let make = |v: Value| workspaces::create_role(State(st.clone()), h(&admin.token), Path(ws), body(v));
    assert_eq!(status(&make(json!({ "name": "Admin", "permissions": ["t.read"] })).await.unwrap_err()), StatusCode::CONFLICT);
    assert_eq!(status(&make(json!({ "name": "Boss", "permissions": ["m.owner"] })).await.unwrap_err()), StatusCode::BAD_REQUEST);
    assert_eq!(status(&make(json!({ "name": "Empty", "permissions": [] })).await.unwrap_err()), StatusCode::BAD_REQUEST);
    let Json(r) = make(json!({ "name": "Release manager", "permissions": ["t.read", "t.start", "t.all", "a.read"], "accessEndsDays": 30, "people": [member.id] })).await.unwrap();
    assert_eq!(r["given"], 1);
    let rid: Uuid = r["id"].as_str().unwrap().parse().unwrap();
    let m = perm::member(&st.db, ws, member.id).await.unwrap();
    assert!(m.can(perm::Perm::TaskAll) && m.can(perm::Perm::AuditRead) && !m.can(perm::Perm::PrOpen));
    assert_eq!(m.custom_role.as_ref().unwrap().1, "Release manager");
    // It can't go to the owner, and an expired assignment no longer counts.
    assert!(workspaces::set_role_members(State(st.clone()), h(&admin.token), Path((ws, rid)), body(json!({ "ids": [owner.id] }))).await.is_err());
    sqlx::query("update role_assignments set expires_at = now() - interval '1 second' where role_id = $1").bind(rid).execute(&st.db).await.unwrap();
    assert!(perm::member(&st.db, ws, member.id).await.unwrap().custom_role.is_none());
    workspaces::set_role_members(State(st.clone()), h(&admin.token), Path((ws, rid)), body(json!({ "ids": [member.id] }))).await.unwrap();
    workspaces::update_role(State(st.clone()), h(&admin.token), Path((ws, rid)), body(json!({ "permissions": ["t.read", "p.open"] }))).await.unwrap();
    let m = perm::member(&st.db, ws, member.id).await.unwrap();
    assert!(m.can(perm::Perm::PrOpen) && !m.can(perm::Perm::TaskAll));
    // Setting a built-in role takes the custom one away.
    workspaces::set_role(State(st.clone()), h(&admin.token), Path((ws, member.id)), body(json!({ "role": "viewer" }))).await.unwrap();
    assert!(perm::member(&st.db, ws, member.id).await.unwrap().custom_role.is_none());
    for k in ["role.created", "role.assigned", "role.updated"] {
        assert!(audit_count(&st, Some(ws), k).await >= 1, "{k}");
    }
}

#[tokio::test]
async fn ownership_moves_only_after_the_emailed_confirmation() {
    let st = st!();
    let (ws, _g, owner, admin, member) = crew(&st).await;
    assert!(workspaces::transfer(State(st.clone()), h(&owner.token), Path(ws), body(json!({ "to": member.id }))).await.is_err());
    assert_eq!(status(&workspaces::transfer(State(st.clone()), h(&admin.token), Path(ws), body(json!({ "to": admin.id }))).await.unwrap_err()), StatusCode::FORBIDDEN);
    workspaces::transfer(State(st.clone()), h(&owner.token), Path(ws), body(json!({ "to": admin.id }))).await.unwrap();
    let text: String = sqlx::query("select text_body from sent_emails where kind = 'ownership_transfer' and workspace_id = $1").bind(ws).fetch_one(&st.db).await.unwrap().get(0);
    let token = text.split("transfer=").nth(1).unwrap().split_whitespace().next().unwrap().to_owned();
    assert_eq!(status(&workspaces::confirm_transfer(State(st.clone()), h(&admin.token), body(json!({ "token": token }))).await.unwrap_err()), StatusCode::FORBIDDEN);
    workspaces::confirm_transfer(State(st.clone()), h(&owner.token), body(json!({ "token": token }))).await.unwrap();
    assert_eq!(perm::member(&st.db, ws, admin.id).await.unwrap().role, perm::BaseRole::Owner);
    assert_eq!(perm::member(&st.db, ws, owner.id).await.unwrap().role, perm::BaseRole::Admin);
    assert_eq!(audit_count(&st, Some(ws), "workspace.ownership_transferred").await, 1);
}

#[tokio::test]
async fn overview_and_enterprise_numbers_come_from_the_tables() {
    let st = st!();
    let (ws, _g, owner, _admin, member) = crew(&st).await;
    let Json(o) = workspaces::overview(State(st.clone()), h(&owner.token), Path(ws)).await.unwrap();
    assert_eq!(o["workspace"]["members"], 3);
    assert!(!o["events"].as_array().unwrap().is_empty());
    assert_eq!(status(&workspaces::overview(State(st.clone()), h(&member.token), Path(ws)).await.unwrap_err()), StatusCode::FORBIDDEN);
    workspaces::switch(State(st.clone()), h(&owner.token), Path(ws)).await.unwrap();
    workspaces::create_enterprise(State(st.clone()), h(&owner.token), body(json!({ "name": "Kirana Group" }))).await.unwrap();
    let Json(e) = workspaces::enterprise(State(st.clone()), h(&owner.token)).await.unwrap();
    assert_eq!(e["enterprise"]["name"], "Kirana Group");
    assert_eq!(e["workspaces"][0]["members"], 3);
    assert_eq!(e["workspaces"][0]["current"], true);
    let Json(a) = workspaces::audit_recent(State(st.clone()), h(&owner.token), Path(ws), Query(Default::default())).await.unwrap();
    assert!(a["events"].as_array().unwrap().iter().any(|x| x["kind"] == "enterprise.created"));
    let Json(free) = workspaces::slug_available(State(st.clone()), h(&owner.token), Query(serde_json::from_value(json!({ "slug": "admin" })).unwrap())).await.unwrap();
    assert_eq!(free["available"], false);
}

#[tokio::test]
async fn a_design_link_opens_for_anyone_until_it_is_turned_off() {
    use super::designs;
    let st = st!();
    let (ws, _, owner, _, member) = crew(&st).await;
    let ada = person(&st, "ada").await;
    let make = |p: &Person| {
        let (st, token) = (st.clone(), p.token.clone());
        async move {
            let Json(t) = conversations::create_conversation(State(st), h(&token), body(json!({ "title": "Shop" }))).await.unwrap();
            serde_json::to_value(&t).unwrap()["_id"].as_str().unwrap().parse::<Uuid>().unwrap()
        }
    };
    let draw = |owner: Uuid, id: Uuid| {
        let root = super::agent::workspace_path_for(&st, &owner, &id, None).unwrap();
        async move {
            let w = crate::agent::tools::Workspace::new(root).unwrap();
            let boards = json!([{ "id": "cart", "name": "Cart", "html": "<style>a{}</style><p>Cart</p>", "notes": "a private note" }]);
            crate::agent::design::dispatch(&w, "design_canvas", &json!({ "slug": "shop", "title": "Shop", "brief": "a private brief", "artboards": boards })).await.unwrap();
        }
    };
    let id = make(&ada).await;
    draw(ada.id, id).await;
    let at = || Path((id, "shop".to_owned()));
    let token = |v: Value| v["token"].as_str().map(str::to_owned);

    // Off until its owner turns it on; asked twice, it is the same link.
    let Json(v) = designs::link(State(st.clone()), at(), h(&ada.token)).await.unwrap();
    assert_eq!(v, json!({ "token": null, "mine": true }));
    assert!(designs::publish(State(st.clone()), at(), h(&member.token)).await.is_err());
    let Json(v) = designs::publish(State(st.clone()), at(), h(&ada.token)).await.unwrap();
    let link = token(v).unwrap();
    let Json(v) = designs::publish(State(st.clone()), at(), h(&ada.token)).await.unwrap();
    assert_eq!(token(v).unwrap(), link);

    // No sign-in, and nothing but the screens.
    let (_, Json(v)) = designs::public(State(st.clone()), Path(link.clone())).await.unwrap();
    assert_eq!(v["title"], "Shop");
    assert!(v["pages"]["cart"].as_str().unwrap().contains("Cart"));
    let all = v.to_string();
    assert!(!all.contains("private") && !all.contains(&id.to_string()) && !all.contains(&ada.email));

    // Off is off for good: on again is a new link.
    designs::unpublish(State(st.clone()), at(), h(&ada.token)).await.unwrap();
    assert_eq!(status(&designs::public(State(st.clone()), Path(link.clone())).await.err().unwrap()), StatusCode::NOT_FOUND);
    let Json(v) = designs::publish(State(st.clone()), at(), h(&ada.token)).await.unwrap();
    assert_ne!(token(v).unwrap(), link);

    // A team's policy keeps links inside unless it allows them, and closing it closes them.
    let team_task = make(&owner).await;
    sqlx::query("update conversations set workspace_id = $2 where id = $1").bind(team_task).bind(ws).execute(&st.db).await.unwrap();
    draw(owner.id, team_task).await;
    let e = designs::publish(State(st.clone()), Path((team_task, "shop".to_owned())), h(&owner.token)).await.err().unwrap();
    assert_eq!(status(&e), StatusCode::FORBIDDEN);
    sqlx::query("insert into design_links (token, conversation_id, slug) values ($1, $2, 'shop')").bind(format!("t{}", team_task.simple())).bind(team_task).execute(&st.db).await.unwrap();
    assert_eq!(status(&designs::public(State(st.clone()), Path(format!("t{}", team_task.simple()))).await.err().unwrap()), StatusCode::NOT_FOUND);
}

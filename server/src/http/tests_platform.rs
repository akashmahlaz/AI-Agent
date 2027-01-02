//! The console, coupons, PayPal and lovecode's own models, against the test
//! database, a stand-in for PayPal and a stand-in for a model provider.

use std::sync::{Arc, Mutex};

use axum::{Json, Router, body::Body, extract::{Path, State}, http::{Request, StatusCode}, routing::{get, post}};
use serde_json::{Value, json};
use tower::ServiceExt as _;
use uuid::Uuid;

use super::{checkout, console, make_admin::{self, Done}, paypal, plans::{self, Plan}, test_state};
use crate::{agent::ours, state::AppState};

/// PayPal as these tests need it: what it was asked, and how the last
/// subscription stands.
#[derive(Default)]
struct Pal {
    plans: Vec<Value>,
    sub: Value,
    order: Value,
    paid: Vec<Value>,
}
type Shared = Arc<Mutex<Pal>>;

async fn pal() -> (Shared, String) {
    let p: Shared = Arc::default();
    let app = Router::new()
        .route("/v1/oauth2/token", post(|| async { Json(json!({ "access_token": "t", "expires_in": 3600 })) }))
        .route("/v1/catalogs/products", post(|| async { Json(json!({ "id": "PROD-1" })) }))
        .route("/v1/billing/plans", post(|State(p): State<Shared>, Json(b): Json<Value>| async move {
            p.lock().unwrap().plans.push(b);
            Json(json!({ "id": format!("P-{}", Uuid::new_v4().simple()) }))
        }))
        .route("/v1/billing/subscriptions", post(|State(p): State<Shared>, Json(b): Json<Value>| async move {
            let id = format!("I-{}", Uuid::new_v4().simple());
            let v = json!({ "id": id, "status": "APPROVAL_PENDING", "custom_id": b["custom_id"], "quantity": b["quantity"], "links": [{ "rel": "approve", "href": "https://paypal.test/yes" }] });
            p.lock().unwrap().sub = v.clone();
            Json(v)
        }))
        .route("/v1/billing/subscriptions/{id}", get(|State(p): State<Shared>| async move { Json(p.lock().unwrap().sub.clone()) }))
        .route("/v1/billing/subscriptions/{id}/cancel", post(|State(p): State<Shared>| async move {
            let mut p = p.lock().unwrap();
            p.sub["status"] = json!("CANCELLED");
            p.sub["billing_info"] = json!({});
            StatusCode::NO_CONTENT
        }))
        .route("/v1/billing/subscriptions/{id}/transactions", get(|State(p): State<Shared>| async move { Json(json!({ "transactions": p.lock().unwrap().paid.clone() })) }))
        .route("/v2/checkout/orders", post(|State(p): State<Shared>, Json(b): Json<Value>| async move {
            let v = json!({ "id": format!("O{}", Uuid::new_v4().simple()), "status": "CREATED", "purchase_units": b["purchase_units"], "links": [{ "rel": "approve", "href": "https://paypal.test/pay" }] });
            p.lock().unwrap().order = v.clone();
            Json(v)
        }))
        .route("/v2/checkout/orders/{id}", get(|State(p): State<Shared>| async move { Json(p.lock().unwrap().order.clone()) }))
        .route("/v2/checkout/orders/{id}/capture", post(|State(p): State<Shared>, Path(id): Path<String>| async move {
            let mut p = p.lock().unwrap();
            let unit = p.order["purchase_units"][0].clone();
            p.order["status"] = json!("COMPLETED");
            p.order["purchase_units"][0]["payments"] = json!({ "captures": [{ "id": format!("C{id}"), "status": "COMPLETED", "amount": unit["amount"], "custom_id": unit["custom_id"] }] });
            Json(p.order.clone())
        }))
        .route("/v1/notifications/verify-webhook-signature", post(|b: String| async move {
            // The event has to come back exactly as it was sent.
            Json(json!({ "verification_status": if b.contains("\"webhook_event\":{ \"event_type\"") && b.contains("\"transmission_sig\":\"good\"") { "SUCCESS" } else { "FAILURE" } }))
        }))
        .with_state(p.clone());
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    (p, url)
}

struct Person {
    id: Uuid,
    ws: Uuid,
    email: String,
    token: String,
}

async fn ask(st: &AppState, token: &str, method: &str, path: &str, body: Value) -> (StatusCode, Value) {
    let app: Router = Router::new()
        .merge(checkout::routes())
        .merge(console::routes())
        .merge(super::site::routes())
        .merge(super::forms::routes())
        .merge(super::billing::routes())
        .merge(super::credits::routes())
        .merge(super::consumption::routes())
        .route("/providers", get(super::settings::providers).post(super::settings::update_provider).delete(super::settings::delete_all_providers))
        .route("/agent/runs", post(super::agent::create_run))
        .with_state(st.clone());
    let req = Request::builder().method(method).uri(path).header("authorization", format!("Bearer {token}")).header("content-type", "application/json");
    let r = app.oneshot(req.body(if body.is_null() { Body::empty() } else { Body::from(body.to_string()) }).unwrap()).await.unwrap();
    let s = r.status();
    let b = axum::body::to_bytes(r.into_body(), 10_000_000).await.unwrap();
    (s, serde_json::from_slice(&b).unwrap_or(Value::Null))
}

async fn person(st: &AppState, name: &str) -> Person {
    let email = format!("{name}.{}@kirana.example", Uuid::now_v7().simple());
    let mut h = axum::http::HeaderMap::new();
    let ip = format!("198.51.100.{}", Uuid::new_v4().as_bytes()[0]);
    h.insert("x-forwarded-for", ip.parse().unwrap());
    super::limit::clear(&format!("signup:ip:{ip}"));
    let b = serde_json::from_value(json!({ "email": email, "password": "a long enough password", "display_name": name })).unwrap();
    let (_, Json(res)) = super::auth::signup(State(st.clone()), h, Json(b)).await.unwrap();
    let v = serde_json::to_value(&res).unwrap();
    let (id, token): (Uuid, String) = (v["user"]["id"].as_str().unwrap().parse().unwrap(), v["access_token"].as_str().unwrap().into());
    sqlx::query("update users set email_verified_at = now() where id = $1").bind(id).execute(&st.db).await.unwrap();
    let ws = super::perm::current(st, &super::perm::Authed { user_id: id, session_id: None }).await.unwrap().workspace_id;
    Person { id, ws, email, token }
}

macro_rules! st {
    () => {
        match test_state().await {
            Some(s) => s,
            None => return,
        }
    };
}

async fn boss(st: &AppState) -> Person {
    let p = person(st, "boss").await;
    assert_eq!(make_admin::make(&st.db, &p.email.to_uppercase()).await.unwrap(), Done::Made);
    p
}

#[tokio::test]
async fn only_admins_open_the_console() {
    let st = st!();
    let someone = person(&st, "someone").await;
    for (m, p) in [("GET", "/platform/overview"), ("GET", "/platform/users"), ("GET", "/platform/models"), ("GET", "/platform/payments")] {
        assert_eq!(ask(&st, &someone.token, m, p, Value::Null).await.0, StatusCode::NOT_FOUND, "{p}");
    }
    let mine = format!("/platform/users/{}/role", someone.id);
    assert_eq!(ask(&st, &someone.token, "PUT", &mine, json!({ "role": "admin" })).await.0, StatusCode::NOT_FOUND);
    // An address nobody confirmed is not made an admin.
    sqlx::query("update users set email_verified_at = null where id = $1").bind(someone.id).execute(&st.db).await.unwrap();
    assert_eq!(make_admin::make(&st.db, &someone.email).await.unwrap(), Done::Unconfirmed);
    let boss = boss(&st).await;
    assert_eq!(ask(&st, &boss.token, "PUT", &mine, json!({ "role": "admin" })).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(ask(&st, &boss.token, "POST", &format!("/platform/users/{}/verify", someone.id), Value::Null).await.0, StatusCode::OK);
    assert_eq!(ask(&st, &boss.token, "PUT", &mine, json!({ "role": "admin" })).await.0, StatusCode::OK);
    assert_eq!(ask(&st, &someone.token, "GET", "/platform/activity", Value::Null).await.0, StatusCode::OK);
    let own = format!("/platform/users/{}/role", boss.id);
    assert_eq!(ask(&st, &boss.token, "PUT", &own, json!({ "role": "user" })).await.0, StatusCode::BAD_REQUEST, "not your own");
    let (s, v) = ask(&st, &boss.token, "GET", "/platform/overview", Value::Null).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    assert_eq!(v["days"].as_array().unwrap().len(), 30);
    let (_, v) = ask(&st, &boss.token, "GET", &format!("/platform/users?q={}", someone.email), Value::Null).await;
    assert_eq!((v["total"].as_i64(), v["users"][0]["plan"].as_str()), (Some(1), Some("free")), "{v}");
    // A plan by hand, for a time.
    let path = format!("/platform/workspaces/{}/plan", someone.ws);
    assert_eq!(ask(&st, &boss.token, "PUT", &path, json!({ "plan": "team" })).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(ask(&st, &boss.token, "PUT", &path, json!({ "plan": "pro", "months": 2 })).await.0, StatusCode::OK);
    assert_eq!(plans::of(&st.db, someone.ws).await.unwrap(), Plan::Pro);
    sqlx::query("update workspaces set plan_until = now() - interval '1 minute' where id = $1").bind(someone.ws).execute(&st.db).await.unwrap();
    assert_eq!(plans::of(&st.db, someone.ws).await.unwrap(), Plan::Free, "over on time, job or no job");
    checkout::tidy(&st).await.unwrap();
    let plan: String = sqlx::query_scalar("select plan from workspaces where id = $1").bind(someone.ws).fetch_one(&st.db).await.unwrap();
    assert_eq!(plan, "free");
}

#[tokio::test]
async fn a_free_coupon_starts_the_plan_without_paypal() {
    let st = st!();
    let boss = boss(&st).await;
    let (friend, other) = (person(&st, "friend").await, person(&st, "other").await);
    let (s, v) = ask(&st, &boss.token, "POST", "/platform/coupons", json!({ "kind": "free", "months": 3, "plan": "pro", "maxUses": 1, "note": "friends" })).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    let code = v["code"].as_str().unwrap().to_owned();
    assert_eq!(code.len(), "LOVE-ABCDE-FGHJK".len());
    let at = |p: &Person, what: &str| format!("/workspaces/{}/billing/{what}", p.ws);
    let buy = json!({ "plan": "pro", "coupon": code.to_lowercase() });
    let (_, q) = ask(&st, &friend.token, "POST", &at(&friend, "quote"), buy.clone()).await;
    assert_eq!((q["nowCents"].as_i64(), q["ready"].as_bool()), (Some(0), Some(true)), "{q}");
    // Somebody else's workspace is not theirs to change.
    assert!(!ask(&st, &other.token, "POST", &at(&friend, "checkout"), buy.clone()).await.0.is_success());
    let (s, v) = ask(&st, &friend.token, "POST", &at(&friend, "checkout"), buy.clone()).await;
    assert_eq!((s, v["started"].as_bool()), (StatusCode::OK, Some(true)), "{v}");
    assert_eq!(plans::of(&st.db, friend.ws).await.unwrap(), Plan::Pro);
    let (s, v) = ask(&st, &friend.token, "POST", &at(&friend, "checkout"), buy.clone()).await;
    assert_eq!((s, v["message"].as_str()), (StatusCode::BAD_REQUEST, Some("You've already used that coupon.")));
    let (_, v) = ask(&st, &other.token, "POST", &at(&other, "checkout"), buy.clone()).await;
    assert_eq!(v["message"], "That coupon has been used up.");
    let (_, v) = ask(&st, &other.token, "POST", &at(&other, "quote"), json!({ "plan": "pro", "coupon": "NOPE-1" })).await;
    assert_eq!(v["message"], "That coupon code isn't valid.");
    let (_, v) = ask(&st, &friend.token, "GET", &at(&friend, "plan"), Value::Null).await;
    assert_eq!(v["gift"].as_str(), Some(code.as_str()), "{v}");
    // Without PayPal, a plan that costs money can't start.
    assert_eq!(ask(&st, &other.token, "POST", &at(&other, "checkout"), json!({ "plan": "pro" })).await.0, StatusCode::SERVICE_UNAVAILABLE);
    let (_, v) = ask(&st, &boss.token, "GET", "/platform/coupons", Value::Null).await;
    let c = v["coupons"].as_array().unwrap().iter().find(|c| c["code"] == code.as_str()).unwrap().clone();
    assert_eq!((c["used"].as_i64(), c["people"][0]["email"].as_str()), (Some(1), Some(friend.email.as_str())));
    // 100% off is a free plan too, and 101% is nothing.
    let pct = |n: i32| ask(&st, &boss.token, "POST", "/platform/coupons", json!({ "kind": "percent", "percent": n, "months": 1, "plan": "starter" }));
    assert_eq!(pct(101).await.0, StatusCode::BAD_REQUEST);
    let (s, v) = pct(100).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    let (s, v) = ask(&st, &other.token, "POST", &at(&other, "checkout"), json!({ "plan": "starter", "coupon": v["code"] })).await;
    assert_eq!((s, v["started"].as_bool()), (StatusCode::OK, Some(true)), "{v}");
    assert_eq!(plans::of(&st.db, other.ws).await.unwrap(), Plan::Starter);
}

#[tokio::test]
async fn a_plan_is_bought_renewed_and_cancelled_at_paypal() {
    let st = st!();
    let (pal, url) = pal().await;
    paypal::set_for_test(Some(&url));
    let (boss, p) = (boss(&st).await, person(&st, "buyer").await);
    let at = |what: &str| format!("/workspaces/{}/billing/{what}", p.ws);
    let (_, c) = ask(&st, &boss.token, "POST", "/platform/coupons", json!({ "kind": "percent", "percent": 50, "months": 3 })).await;
    let (_, q) = ask(&st, &p.token, "POST", &at("quote"), json!({ "plan": "pro", "coupon": c["code"] })).await;
    assert_eq!((q["regularCents"].as_i64(), q["nowCents"].as_i64(), q["payments"].as_i64()), (Some(2400), Some(1200), Some(3)), "{q}");
    let (s, v) = ask(&st, &p.token, "POST", &at("checkout"), json!({ "plan": "pro", "coupon": c["code"] })).await;
    assert_eq!((s, v["approveUrl"].as_str()), (StatusCode::OK, Some("https://paypal.test/yes")), "{v}");
    if let Some(plan) = pal.lock().unwrap().plans.last() {
        assert_eq!(plan["billing_cycles"][0]["pricing_scheme"]["fixed_price"]["value"], "12.00");
    }
    // Coming back without having paid gives nothing.
    ask(&st, &p.token, "POST", &at("refresh"), Value::Null).await;
    assert_eq!(plans::of(&st.db, p.ws).await.unwrap(), Plan::Free);
    let next = chrono::Utc::now() + chrono::Duration::days(30);
    {
        let mut x = pal.lock().unwrap();
        x.sub["status"] = json!("ACTIVE");
        x.sub["billing_info"] = json!({ "next_billing_time": next.to_rfc3339() });
        x.paid = vec![json!({ "id": format!("T{}", Uuid::new_v4().simple()), "status": "COMPLETED", "time": chrono::Utc::now().to_rfc3339(), "amount_with_breakdown": { "gross_amount": { "value": "12.00", "currency_code": "USD" } } })];
    }
    // PayPal's message starts it; one that isn't signed doesn't.
    let theirs = pal.lock().unwrap().sub["id"].as_str().unwrap().to_owned();
    let event = format!("{{ \"event_type\": \"BILLING.SUBSCRIPTION.ACTIVATED\", \"resource\": {{ \"id\": \"{theirs}\" }} }}");
    let mut h = axum::http::HeaderMap::new();
    assert!(checkout::webhook(State(st.clone()), h.clone(), event.clone()).await.is_err());
    assert_eq!(plans::of(&st.db, p.ws).await.unwrap(), Plan::Free);
    h.insert("paypal-transmission-sig", "good".parse().unwrap());
    let _ = checkout::webhook(State(st.clone()), h.clone(), event.clone()).await.unwrap();
    let _ = checkout::webhook(State(st.clone()), h, event).await.unwrap();
    assert_eq!(plans::of(&st.db, p.ws).await.unwrap(), Plan::Pro);
    let (_, v) = ask(&st, &p.token, "GET", &at("plan"), Value::Null).await;
    assert_eq!((v["status"].as_str(), v["couponCents"].as_i64(), v["payments"].as_array().unwrap().len()), (Some("active"), Some(1200), 1), "{v}");
    assert_eq!(ask(&st, &p.token, "POST", &at("checkout"), json!({ "plan": "pro" })).await.0, StatusCode::CONFLICT);
    // Cancelled: it stays until the end of what was paid.
    let (s, v) = ask(&st, &p.token, "POST", &at("cancel"), Value::Null).await;
    assert_eq!((s, v["status"].as_str()), (StatusCode::OK, Some("cancelled")), "{v}");
    assert_eq!(plans::of(&st.db, p.ws).await.unwrap(), Plan::Pro);
    let until: chrono::DateTime<chrono::Utc> = sqlx::query_scalar("select plan_until from workspaces where id = $1").bind(p.ws).fetch_one(&st.db).await.unwrap();
    assert!((until - next).num_seconds().abs() < 2);
    // Someone else's payment can't be claimed.
    let sid: Uuid = sqlx::query_scalar("select id from plan_subscriptions where workspace_id = $1").bind(p.ws).fetch_one(&st.db).await.unwrap();
    pal.lock().unwrap().sub["custom_id"] = json!(Uuid::new_v4().to_string());
    assert!(checkout::sync(&st, sid).await.is_err());
    paypal::set_for_test(None);
}

#[tokio::test]
async fn an_old_invoice_is_paid_at_paypal() {
    let st = st!();
    let (pal, url) = pal().await;
    paypal::set_for_test(Some(&url));
    let p = person(&st, "late").await;
    let iid = Uuid::now_v7();
    sqlx::query("update workspaces set plan = 'pro' where id = $1").bind(p.ws).execute(&st.db).await.unwrap();
    super::credits::forget(p.ws);
    sqlx::query("insert into invoices (id, workspace_id, number, period, issued_on, seats, seat_cents, extra_hours, extra_cents, total_cents) values ($1, $2, $3, '2026-01-01', '2026-02-01', 1, 0, 10, 300, 300)")
        .bind(iid)
        .bind(p.ws)
        .bind(format!("INV-{}", iid.simple()))
        .execute(&st.db)
        .await
        .unwrap();
    let at = |what: &str| format!("/workspaces/{}/billing/invoices/{iid}/{what}", p.ws);
    let (s, v) = ask(&st, &p.token, "POST", &at("pay"), Value::Null).await;
    assert_eq!((s, v["approveUrl"].as_str()), (StatusCode::OK, Some("https://paypal.test/pay")), "{v}");
    assert_eq!(ask(&st, &p.token, "POST", &at("paid"), Value::Null).await.1["paid"], false, "not agreed to yet");
    pal.lock().unwrap().order["status"] = json!("APPROVED");
    assert_eq!(ask(&st, &p.token, "POST", &at("paid"), Value::Null).await.1["paid"], true);
    let n: i64 = sqlx::query_scalar("select amount_cents from payments where invoice_id = $1").bind(iid).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 300);
    paypal::set_for_test(None);
}

/// A provider that answers with a tool call and says what it was sent.
async fn provider() -> (Arc<Mutex<Vec<(String, String)>>>, String) {
    let seen: Arc<Mutex<Vec<(String, String)>>> = Arc::default();
    let s = seen.clone();
    let app = Router::new().route(
        "/chat/completions",
        post(move |h: axum::http::HeaderMap, Json(b): Json<Value>| {
            let s = s.clone();
            async move {
                s.lock().unwrap().push((b["model"].as_str().unwrap_or_default().to_owned(), h["authorization"].to_str().unwrap().to_owned()));
                let first = json!({ "choices": [{ "index": 0, "delta": { "tool_calls": [{ "index": 0, "id": "c1", "type": "function", "function": { "name": "say", "arguments": "{\"word\":\"ok\"}" } }] } }] });
                let last = json!({ "choices": [{ "index": 0, "delta": {}, "finish_reason": "tool_calls" }], "usage": { "prompt_tokens": 1_000_000, "completion_tokens": 100_000, "total_tokens": 1_100_000 } });
                ([("content-type", "text/event-stream")], format!("data: {first}\n\ndata: {last}\n\ndata: [DONE]\n\n"))
            }
        }),
    );
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    (seen, url)
}

#[tokio::test]
async fn a_lovecode_model_hides_its_key_and_counts_its_cost() {
    use crate::agent::gateway;
    use futures::StreamExt as _;
    let st = st!();
    let (seen, url) = provider().await;
    let (boss, p) = (boss(&st).await, person(&st, "coder").await);
    // An address inside our own network is refused.
    let (s, _) = ask(&st, &boss.token, "POST", "/platform/providers", json!({ "name": "In", "baseUrl": "https://169.254.169.254/v1", "apiKey": "sk-inside" })).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let pid = Uuid::now_v7();
    sqlx::query("insert into platform_providers (id, name, base_url, api_key_ciphertext) values ($1, 'Upstream', $2, $3)").bind(pid).bind(&url).bind(super::settings::seal_key("sk-secret-upstream").unwrap()).execute(&st.db).await.unwrap();
    let name = format!("Swift {}", Uuid::now_v7().simple());
    // One price without the other says nothing.
    let (s, v) = ask(&st, &boss.token, "POST", "/platform/models", json!({ "providerId": pid, "model": "vendor/real-model", "name": name, "minPlan": "pro", "priceIn": 2.0 })).await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{v}");
    // For Pro: other tests, whose people are on Free, never start on it by themselves.
    let (s, m) = ask(&st, &boss.token, "POST", "/platform/models", json!({ "providerId": pid, "model": "vendor/real-model", "name": name, "minPlan": "pro", "priceIn": 2.0, "priceOut": 10.0 })).await;
    assert_eq!(s, StatusCode::OK, "{m}");
    let slug = m["slug"].as_str().unwrap().to_owned();
    let (_, v) = ask(&st, &p.token, "GET", "/providers", Value::Null).await;
    let mine = v["lovecode"]["models"].as_array().unwrap().iter().find(|x| x["id"] == format!("lovecode/{slug}")).unwrap().clone();
    assert_eq!(mine["locked"], true);
    let whole = v.to_string();
    assert!(!whole.contains("sk-secret") && !whole.contains("vendor/real-model") && !whole.contains(&url), "{whole}");
    let (_, v) = ask(&st, &boss.token, "GET", "/platform/models", Value::Null).await;
    assert!(!v.to_string().contains("sk-secret"));
    let run = json!({ "prompt": "hello there", "model": format!("lovecode/{slug}") });
    let (s, v) = ask(&st, &p.token, "POST", "/agent/runs", run.clone()).await;
    assert_eq!((s, v["error"].as_str()), (StatusCode::PAYMENT_REQUIRED, Some("model_limit")), "{v}");
    let tasks: i64 = sqlx::query_scalar("select count(*) from conversations where user_id = $1").bind(p.id).fetch_one(&st.db).await.unwrap();
    assert_eq!(tasks, 0, "a refused start leaves no empty task");
    // With Pro, the request goes out with the real name and key.
    sqlx::query("update workspaces set plan = 'pro' where id = $1").bind(p.ws).execute(&st.db).await.unwrap();
    super::credits::forget(p.ws);
    let client = reqwest::Client::new();
    let caller = gateway::Caller { db: &st.db, gov: None, workspace: Some(p.ws), user: p.id, run: None, room: ours::Room::New };
    let target = gateway::Target { provider: "lovecode", model: &slug, key: "", base_url: "", client: &client, anthropic_style: false, auth_header: None, via: Default::default() };
    let mut s = gateway::open(&caller, &target, &[], &[], None).await.unwrap();
    while s.next().await.is_some() {}
    assert_eq!(seen.lock().unwrap()[0], ("vendor/real-model".into(), "Bearer sk-secret-upstream".into()));
    gateway::record(&caller, &target, 200, std::time::Duration::ZERO, Some((1_000_000, 100_000)), None).await;
    let r: (String, i64, String) = sqlx::query_as("select model, cost_micros, plan from provider_requests where workspace_id = $1").bind(p.ws).fetch_one(&st.db).await.unwrap();
    assert_eq!(r, (slug.clone(), 3_000_000, "pro".into()), "$2 in and $1 out, on Pro");
    // The console says who used what, on which model; nobody else may ask.
    let (s, u) = ask(&st, &boss.token, "GET", &format!("/platform/usage?days=7&user={}", p.id), Value::Null).await;
    assert_eq!(s, StatusCode::OK, "{u}");
    assert_eq!((u["now"]["costMicros"].as_i64(), u["now"]["requests"].as_i64(), u["now"]["people"].as_i64(), u["before"]["requests"].as_i64()), (Some(3_000_000), Some(1), Some(1), Some(0)), "{u}");
    assert_eq!((u["people"][0]["costMicros"].as_i64(), u["people"][0]["creditsUsed"].as_f64(), u["byDay"].as_array().unwrap().len()), (Some(3_000_000), Some(20.0), 7), "{u}");
    assert_eq!((u["models"][0]["model"].as_str(), u["models"][0]["via"].as_str(), u["paidCents"].as_i64()), (Some(name.as_str()), Some("Upstream"), None), "{u}");
    gateway::record(&caller, &target, 503, std::time::Duration::ZERO, None, Some("upstream  is\nbusy")).await;
    let (_, u) = ask(&st, &boss.token, "GET", &format!("/platform/usage?user={}", p.id), Value::Null).await;
    assert_eq!((u["now"]["failedRequests"].as_i64(), u["errors"][0]["error"].as_str(), u["errors"][0]["status"].as_i64()), (Some(1), Some("upstream is busy"), Some(503)), "{u}");
    assert_eq!(ask(&st, &boss.token, "GET", "/platform/usage?days=90", Value::Null).await.0, StatusCode::OK);
    assert_eq!(ask(&st, &p.token, "GET", "/platform/usage", Value::Null).await.0, StatusCode::NOT_FOUND);
    sqlx::query("delete from provider_requests where workspace_id = $1 and status = 503").bind(p.ws).execute(&st.db).await.unwrap();
    // Past the month's 1,500 credits a new task is refused, and a running one
    // has room. Credits that are given let it start again, and are what pays.
    for _ in 0..4 {
        gateway::record(&caller, &target, 200, std::time::Duration::ZERO, Some((1_000_000, 100_000)), None).await;
    }
    let refused = |room| ours::refuses(&st.db, Some(p.ws), &slug, room);
    let why = refused(ours::Room::New).await.unwrap().unwrap();
    assert!(why.contains("1,500 Pro credits") && why.contains("add credits"), "{why}");
    assert!(refused(ours::Room::Task).await.unwrap().is_none());
    let (s, v) = ask(&st, &boss.token, "POST", &format!("/platform/workspaces/{}/credits", p.ws), json!({ "credits": 400, "note": "sorry" })).await;
    assert_eq!((s, v["left"].as_f64()), (StatusCode::OK, Some(400.0)), "{v}");
    assert!(refused(ours::Room::New).await.unwrap().is_none());
    for (left, kept) in [(100.0, 3_000_000), (0.0, 1_000_000)] {
        gateway::record(&caller, &target, 200, std::time::Duration::ZERO, Some((1_000_000, 100_000)), None).await;
        let pack: i64 = sqlx::query_scalar("select pack_micros from provider_requests where workspace_id = $1 order by created_at desc, id desc limit 1").bind(p.ws).fetch_one(&st.db).await.unwrap();
        super::credits::forget(p.ws);
        let (_, c) = ask(&st, &p.token, "GET", "/me/credits", Value::Null).await;
        assert_eq!((c["left"].as_f64(), pack), (Some(left), kept), "{c}");
    }
    assert_eq!(ask(&st, &p.token, "POST", &format!("/platform/workspaces/{}/credits", p.ws), json!({ "credits": 400 })).await.0, StatusCode::NOT_FOUND);
    // An admin opens the provider to everyone: no credits are left, and its
    // models work all the same. What it costs is counted for the admin only.
    assert!(refused(ours::Room::New).await.unwrap().is_some());
    let open = format!("/platform/providers/{pid}/unlimited");
    let unlimited = |on: bool| ask(&st, &boss.token, "PUT", &open, json!({ "enabled": on }));
    assert_eq!(unlimited(true).await.0, StatusCode::OK);
    assert!(refused(ours::Room::New).await.unwrap().is_none());
    let used = || async {
        super::credits::forget(p.ws);
        ask(&st, &p.token, "GET", "/me/credits", Value::Null).await.1["used"].as_f64().unwrap()
    };
    let before = used().await;
    gateway::record(&caller, &target, 200, std::time::Duration::ZERO, Some((1_000_000, 100_000)), None).await;
    let last: (i64, bool) = sqlx::query_as("select cost_micros, counted from provider_requests where workspace_id = $1 order by created_at desc, id desc limit 1").bind(p.ws).fetch_one(&st.db).await.unwrap();
    assert_eq!((last, used().await), ((3_000_000, false), before));
    let (_, v) = ask(&st, &p.token, "GET", "/providers", Value::Null).await;
    assert!(v["lovecode"]["models"].as_array().unwrap().iter().any(|x| x["id"] == format!("lovecode/{slug}") && x["providers"][0]["unlimited"] == true), "{v}");
    // With none left, what people start with and what the page says still work.
    let first = v["lovecode"]["defaultModel"].as_str().unwrap().split_once('/').unwrap().1.to_owned();
    assert!(refused_by(&st, p.ws, &first).await.is_none(), "{first}");
    assert!(v["lovecode"]["models"].as_array().unwrap().iter().any(|x| x["id"] == format!("lovecode/{slug}") && x["needsCredits"] == false), "{v}");
    assert!(ask(&st, &p.token, "GET", "/me/credits", Value::Null).await.1["free"].is_string());
    assert_eq!(ask(&st, &p.token, "PUT", &open, json!({ "enabled": true })).await.0, StatusCode::NOT_FOUND);
    assert_eq!(unlimited(false).await.0, StatusCode::OK);
    assert!(refused(ours::Room::New).await.unwrap().is_some(), "credits count again");
    // The console tries it for real.
    let id = m["id"].as_str().unwrap();
    let (_, v) = ask(&st, &boss.token, "POST", &format!("/platform/models/{id}/try"), Value::Null).await;
    assert!(v["say"].as_str().is_some(), "{v}");
    // The key can't be sent to a new address by changing only the address.
    let (s, _) = ask(&st, &boss.token, "PUT", &format!("/platform/providers/{pid}"), json!({ "name": "Upstream", "baseUrl": "https://example.com/v1" })).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // Paused: gone for everyone at once, and open pages hear of it.
    let mut open = crate::live::subscribe(p.ws);
    let offered = || async { ask(&st, &p.token, "GET", "/providers", Value::Null).await.1["lovecode"]["models"].as_array().unwrap().iter().any(|x| x["id"] == format!("lovecode/{slug}")) };
    assert!(offered().await);
    for on in [false, true] {
        while open.try_recv().is_ok() {}
        let (s, _) = ask(&st, &boss.token, "PUT", &format!("/platform/providers/{pid}/enabled"), json!({ "enabled": on })).await;
        assert_eq!((s, offered().await), (StatusCode::OK, on));
        assert!(open.try_recv().unwrap().text.contains("models.changed"));
    }
    assert_eq!(ask(&st, &p.token, "PUT", &format!("/platform/providers/{pid}/enabled"), json!({ "enabled": false })).await.0, StatusCode::NOT_FOUND);
    // Several repositories: one is the task's own, and there is an end to them.
    for (more, why) in [
        (json!({ "also_repos": ["a/b"] }), "first"),
        (json!({ "repo": "a/b", "also_repos": ["not a repo"] }), "owner/name"),
        (json!({ "repo": "a/0", "also_repos": ["a/1", "a/2", "a/3", "a/4", "A/0", "a/1", "a/5"] }), "up to 5"),
    ] {
        let mut run = run.clone();
        run.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        let (s, v) = ask(&st, &p.token, "POST", "/agent/runs", run).await;
        assert!(s == StatusCode::BAD_REQUEST && v.to_string().contains(why), "{v}");
    }
    // Their own provider's models are told like lovecode's.
    sqlx::query("insert into provider_profiles (id, user_id, provider, models, model_facts, facts_at) values ($1, $2, 'custom-mine', '[\"v/fast-1\"]', '{\"v/fast-1\":{\"name\":\"Fast 1\",\"in\":90000,\"out\":180000,\"about\":true}}', now())").bind(Uuid::now_v7()).bind(p.id).execute(&st.db).await.unwrap();
    let (_, v) = ask(&st, &p.token, "GET", "/providers", Value::Null).await;
    let t = &v["modelTiers"]["custom-mine/v/fast-1"];
    assert!(t["name"] == "Fast 1" && t["priceIn"] == 90000 && t["about"] == true && t["tier"].is_string(), "{v}");
    assert_eq!(ask(&st, &p.token, "DELETE", "/providers", Value::Null).await.1["removed"], 1);
    // A person's own keys: the last one may go, and all of them at once.
    for name in ["openai", "groq", "deepseek"] {
        sqlx::query("insert into provider_profiles (id, user_id, provider, models) values ($1, $2, $3, '[]')").bind(Uuid::now_v7()).bind(p.id).bind(name).execute(&st.db).await.unwrap();
    }
    let (s, v) = ask(&st, &p.token, "DELETE", "/providers", Value::Null).await;
    assert_eq!((s, &v["removed"]), (StatusCode::OK, &json!(3)));
    assert_eq!(ask(&st, &p.token, "GET", "/providers", Value::Null).await.1["profiles"], json!([]));
    assert_eq!(ask(&st, &boss.token, "DELETE", &format!("/platform/providers/{pid}"), Value::Null).await.0, StatusCode::OK);
    assert!(ours::get(&slug).is_none());
}

/// `love` in the terminal thinks with lovecode's models, on the person's plan.
#[tokio::test]
async fn love_uses_lovecode_models_with_its_token() {
    let st = st!();
    let (seen, url) = provider().await;
    let (boss, p) = (boss(&st).await, person(&st, "terminal").await);
    let pid = Uuid::now_v7();
    sqlx::query("insert into platform_providers (id, name, base_url, api_key_ciphertext) values ($1, 'Upstream', $2, $3)").bind(pid).bind(&url).bind(super::settings::seal_key("sk-secret-upstream").unwrap()).execute(&st.db).await.unwrap();
    let name = format!("Quick {}", Uuid::now_v7().simple());
    let (s, m) = ask(&st, &boss.token, "POST", "/platform/models", json!({ "providerId": pid, "model": "vendor/quick", "name": name, "minPlan": "pro", "priceIn": 2.0, "priceOut": 10.0, "context": 64000 })).await;
    assert_eq!(s, StatusCode::OK, "{m}");
    // Credits default off (unlimited); turn them on explicitly to test credit enforcement.
    assert_eq!(ask(&st, &boss.token, "PUT", "/platform/credits", json!({ "on": true, "free": 100, "starter": 300, "pro": 1500, "team": 2500, "trial": 500 })).await.0, StatusCode::OK);
    let id = format!("lovecode/{}", m["slug"].as_str().unwrap());

    let app = Router::new().merge(super::tokens::routes()).merge(super::models::routes()).layer(axum::middleware::from_fn_with_state(st.clone(), super::tokens::guard)).with_state(st.clone());
    let call = |token: String, method: &'static str, path: &'static str, b: Value| {
        let app = app.clone();
        async move {
            let req = Request::builder().method(method).uri(path).header("authorization", format!("Bearer {token}")).header("content-type", "application/json");
            let r = app.oneshot(req.body(Body::from(if b.is_null() { String::new() } else { b.to_string() })).unwrap()).await.unwrap();
            let s = r.status();
            (s, String::from_utf8(axum::body::to_bytes(r.into_body(), 1_000_000).await.unwrap().to_vec()).unwrap())
        }
    };
    let token = |scopes: Value| {
        let call = &call;
        let (t, ws) = (p.token.clone(), p.ws);
        async move {
            let (s, b) = call(t, "POST", "/me/tokens", json!({ "workspaceId": ws, "name": format!("t-{}", Uuid::now_v7().simple()), "scopes": scopes, "expiresInDays": 7 })).await;
            assert_eq!(s, StatusCode::OK, "{b}");
            serde_json::from_str::<Value>(&b).unwrap()["token"].as_str().unwrap().to_owned()
        }
    };
    let (start, only_read) = (token(json!(["start"])).await, token(json!(["read"])).await);
    let say = json!({ "model": id, "stream": true, "messages": [{ "role": "user", "content": "hi" }, { "role": "assistant", "content": "yes", "reasoning_content": "hm" }, { "role": "user", "content": "go" }] });

    // A session isn't a token, a token needs the right, and a plan the model.
    assert_eq!(call(p.token.clone(), "GET", "/v1/models", Value::Null).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(call(only_read, "POST", "/v1/chat/completions", say.clone()).await.0, StatusCode::FORBIDDEN);
    assert!(!call(start.clone(), "GET", "/v1/models", Value::Null).await.1.contains(&id));
    let (s, b) = call(start.clone(), "POST", "/v1/chat/completions", say.clone()).await;
    assert!(s == StatusCode::PAYMENT_REQUIRED && b.contains("every paid plan"), "{b}");
    assert!(seen.lock().unwrap().is_empty());

    sqlx::query("update workspaces set plan = 'pro' where id = $1").bind(p.ws).execute(&st.db).await.unwrap();
    super::credits::forget(p.ws);
    let (_, b) = call(start.clone(), "GET", "/v1/models", Value::Null).await;
    assert!(b.contains(&id) && !b.contains("vendor/quick") && !b.contains(&url), "{b}");
    let (s, b) = call(start.clone(), "POST", "/v1/chat/completions", say.clone()).await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert_eq!(seen.lock().unwrap()[0], ("vendor/quick".into(), "Bearer sk-secret-upstream".into()));
    assert!(!b.contains("vendor/quick") && b.trim_end().ends_with("data: [DONE]"), "{b}");
    // Put together again, the call is whole, once.
    let parts: Vec<Value> = b.lines().filter_map(|l| l.strip_prefix("data: ")).filter_map(|l| serde_json::from_str(l).ok()).collect();
    let args: String = parts.iter().filter_map(|c| c.pointer("/choices/0/delta/tool_calls/0/function/arguments")?.as_str()).collect();
    assert_eq!(args, "{\"word\":\"ok\"}");
    // It is on the bill, under the name the person sees.
    let mut cost = None;
    for _ in 0..50 {
        cost = sqlx::query_scalar::<_, i64>("select cost_micros from provider_requests where workspace_id = $1 and status = 200").bind(p.ws).fetch_optional(&st.db).await.unwrap();
        if cost.is_some() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert_eq!(cost, Some(3_000_000));
    // The terminal hears the plan and what was used of it: 300 of 1,500.
    let account = |b: &str| serde_json::from_str::<Value>(b).unwrap()["account"].clone();
    super::credits::forget(p.ws);
    let a = account(&call(start.clone(), "GET", "/v1/models", Value::Null).await.1);
    assert_eq!((a["planName"].as_str(), a["usedPercent"].as_f64(), a["usedMicros"].as_i64(), a["limited"].as_bool()), (Some("Pro"), Some(20.0), Some(3_000_000), Some(true)), "{a}");
    assert!(a["resetsOn"].as_str().is_some_and(|d| d.ends_with("-01")), "{a}");
    // Used up: nothing new begins, but work that has begun goes on a little.
    let spend = |ws: Uuid, micros: i64| {
        let (db, user) = (st.db.clone(), p.id);
        async move {
            sqlx::query("insert into provider_requests (id, workspace_id, provider, status, latency_ms, cost_micros, user_id) values ($1, $2, 'lovecode', 200, 1, $3, $4)").bind(Uuid::now_v7()).bind(ws).bind(micros).bind(user).execute(&db).await.unwrap();
            super::credits::forget(ws);
        }
    };
    spend(p.ws, 13_000_000).await;
    let up = |room| super::credits::used_up(&st.db, p.ws, room);
    assert!(up(ours::Room::New).await.unwrap().is_some() && up(ours::Room::Terminal).await.unwrap().is_none());
    spend(p.ws, 3_000_000).await;
    assert!(up(ours::Room::Terminal).await.unwrap().is_some());
    // What is given for nothing is given once: a second trial, or a second
    // free workspace, of the same person brings no more of it.
    let team = |plan: &'static str| {
        let (db, user) = (st.db.clone(), p.id);
        async move {
            let ws = Uuid::now_v7();
            sqlx::query("insert into workspaces (id, kind, name, slug, plan, trial_ends_at, created_by) values ($1, 'team', 'T', $2, $3, case when $3 = 'trial' then now() + interval '14 days' end, $4)").bind(ws).bind(format!("t-{}", ws.simple())).bind(plan).bind(user).execute(&db).await.unwrap();
            ws
        }
    };
    let (t1, t2, f1, f2) = (team("trial").await, team("trial").await, team("free").await, team("free").await);
    spend(t1, 2_000_000).await;
    spend(f1, 700_000).await;
    assert_eq!(super::credits::standing(&st.db, t2).await.unwrap().used, 2_000_000);
    assert_eq!(super::credits::standing(&st.db, f2).await.unwrap().used, 700_000);
    // A chat from the terminal stands in its task in order, before what is
    // asked there, and gives it its name.
    sqlx::query("delete from provider_requests where workspace_id = $1").bind(p.ws).execute(&st.db).await.unwrap();
    super::credits::forget(p.ws);
    let mut run: crate::agent::types::RunRequest = serde_json::from_value(json!({ "prompt": "go on", "model": id })).unwrap();
    run.earlier = [("user", "Fix the cart"), ("assistant", "Looking."), ("user", "And the tests")].map(|(r, t)| crate::agent::types::Earlier { role: r.into(), text: t.into() }).into();
    let auth = super::perm::authed(&st, &axum::http::HeaderMap::from_iter([(axum::http::header::AUTHORIZATION, format!("Bearer {}", p.token).parse().unwrap())])).await.unwrap();
    let started = super::agent::start_run(&st, &auth, run, None, None).await.unwrap();
    let said: Vec<(String, String)> = sqlx::query_as("select role, content from messages where conversation_id = $1 and content <> '' order by created_at limit 4").bind(started.conversation_id).fetch_all(&st.db).await.unwrap();
    assert_eq!(said.iter().map(|m| (m.0.as_str(), m.1.as_str())).collect::<Vec<_>>(), [("user", "Fix the cart"), ("assistant", "Looking."), ("user", "And the tests"), ("user", "go on")]);
    let title: String = sqlx::query_scalar("select title from conversations where id = $1").bind(started.conversation_id).fetch_one(&st.db).await.unwrap();
    assert_eq!(title, "Fix the cart");
    ask(&st, &boss.token, "DELETE", &format!("/platform/providers/{pid}"), Value::Null).await;
}

#[tokio::test]
async fn an_address_github_verified_needs_no_code() {
    let st = st!();
    let id = i64::from(Uuid::new_v4().as_fields().0);
    let mail = format!("Gh{id}@example.com");
    let headers = axum::http::HeaderMap::new();
    let enter = |id: i64, mail: Option<String>| { let (st, headers) = (st.clone(), headers.clone()); async move { super::auth::github_sign_in(&st, &headers, id, "gh", None, None, mail.as_deref()).await.unwrap() } };
    let confirmed = |u: Uuid| { let db = st.db.clone(); async move { sqlx::query_scalar::<_, bool>("select email_verified_at is not null from users where id = $1").bind(u).fetch_one(&db).await.unwrap() } };
    let (one, _) = enter(id, Some(mail.clone())).await.unwrap();
    assert!(confirmed(one).await);
    // One from before is put right the next time, by its own address only.
    sqlx::query("update users set email_verified_at = null where id = $1").bind(one).execute(&st.db).await.unwrap();
    enter(id, Some("else@example.com".into())).await.unwrap();
    assert!(!confirmed(one).await);
    enter(id, Some(mail.clone())).await.unwrap();
    assert!(confirmed(one).await);
    // GitHub's no-reply address proves nothing, and another account's address is never taken.
    let (hidden, _) = enter(id + 1, None).await.unwrap();
    assert!(!confirmed(hidden).await);
    assert!(enter(id + 2, Some(mail)).await.is_none());
}

#[tokio::test]
async fn a_post_goes_from_a_draft_to_the_blog_and_its_readers() {
    let st = st!();
    let (b, other) = (boss(&st).await, person(&st, "reader").await);
    assert_eq!(ask(&st, &other.token, "GET", "/platform/site/posts", Value::Null).await.0, StatusCode::NOT_FOUND);
    let tag = Uuid::new_v4().simple().to_string();
    let (s, v) = ask(&st, &b.token, "POST", "/platform/site/posts", json!({ "title": format!("What’s new {tag}") })).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    let (id, slug) = (v["id"].as_str().unwrap().to_owned(), format!("whats-new-{tag}"));
    let (at, open) = (format!("/platform/site/posts/{id}"), format!("/site/posts/{slug}"));
    let full = |state: &str, body: &str| json!({ "slug": slug, "title": "What’s new", "topic": "product", "summary": "All of it.", "cover": "team", "body": body, "state": state, "mail": true });
    assert_eq!(ask(&st, "", "GET", &open, Value::Null).await.0, StatusCode::NOT_FOUND, "a draft is nobody else's");
    assert_eq!(ask(&st, &b.token, "PUT", &at, full("live", " ")).await.0, StatusCode::BAD_REQUEST, "nothing to read yet");

    // Announced: listed, and without its text.
    assert_eq!(ask(&st, &b.token, "PUT", &at, full("soon", "secret so far")).await.0, StatusCode::OK);
    let (_, v) = ask(&st, "", "GET", &open, Value::Null).await;
    assert!(v["state"] == "soon" && v.get("body").is_none(), "{v}");

    // Tomorrow is not yet.
    let mut later = full("live", "Hello.");
    later["publishAt"] = json!(chrono::Utc::now() + chrono::Duration::days(1));
    assert_eq!(ask(&st, &b.token, "PUT", &at, later).await.0, StatusCode::OK);
    assert_eq!(ask(&st, "", "GET", &open, Value::Null).await.0, StatusCode::NOT_FOUND);

    let reader = format!("{tag}@kirana.example");
    sqlx::query("insert into subscriptions (id, email, list, topics, confirmed_at, unsubscribe_hash) values ($1, $2, 'blog', '{product}', now(), $3)").bind(Uuid::now_v7()).bind(&reader).bind(&tag).execute(&st.db).await.unwrap();
    let (s, v) = ask(&st, &b.token, "PUT", &at, full("live", "Hello.")).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    let (_, v) = ask(&st, "", "GET", &open, Value::Null).await;
    assert_eq!(v["body"], "Hello.");
    let (_, v) = ask(&st, "", "GET", "/site/posts", Value::Null).await;
    assert!(v["posts"].as_array().unwrap().iter().any(|p| p["slug"] == slug));
    // Its readers hear of it, and only once.
    super::site::mail_posts(&st).await.unwrap();
    let mailed = async || -> Option<chrono::DateTime<chrono::Utc>> { sqlx::query_scalar("select mailed_at from site_posts where slug = $1").bind(&slug).fetch_one(&st.db).await.unwrap() };
    let first = mailed().await;
    assert!(first.is_some());
    assert_eq!(ask(&st, &b.token, "PUT", &at, full("live", "Hello again.")).await.0, StatusCode::OK);
    super::site::mail_posts(&st).await.unwrap();
    assert_eq!(mailed().await, first);

    let mut moved = full("live", "Hello.");
    moved["slug"] = json!(format!("other-{tag}"));
    assert_eq!(ask(&st, &b.token, "PUT", &at, moved).await.0, StatusCode::BAD_REQUEST, "links to it exist");
    let mut old = full("live", "Mine.");
    old["since"] = json!("2026-01-01T00:00:00Z");
    assert_eq!(ask(&st, &b.token, "PUT", &at, old).await.0, StatusCode::CONFLICT, "someone else was faster");
    assert_eq!(ask(&st, &b.token, "DELETE", &at, Value::Null).await.0, StatusCode::BAD_REQUEST, "what is out is taken down first");
    assert_eq!(ask(&st, &b.token, "PUT", &at, full("draft", "Hello.")).await.0, StatusCode::OK);
    assert_eq!(ask(&st, "", "GET", &open, Value::Null).await.0, StatusCode::NOT_FOUND);
    assert_eq!(ask(&st, &b.token, "DELETE", &at, Value::Null).await.0, StatusCode::OK);
}

#[tokio::test]
async fn a_job_opens_and_its_applications_are_answered() {
    let st = st!();
    let b = boss(&st).await;
    let tag = Uuid::new_v4().simple().to_string();
    let job = |open: bool| json!({ "title": format!("Editor {tag}"), "team": "Design", "loc": "Remote", "type": "Full-time", "about": "Words.", "do": ["Write", " "], "open": open });
    let (s, v) = ask(&st, &b.token, "POST", "/platform/site/jobs", job(false)).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    let id = v["id"].as_str().unwrap().to_owned();
    let listed = async || ask(&st, "", "GET", "/site/jobs", Value::Null).await.1["jobs"].as_array().unwrap().iter().find(|j| j["id"] == id.as_str()).cloned();
    assert!(listed().await.is_none(), "closed");
    let at = format!("/platform/site/jobs/{id}");
    assert_eq!(ask(&st, &b.token, "PUT", &at, job(true)).await.0, StatusCode::OK);
    assert_eq!(listed().await.unwrap()["do"], json!(["Write"]));

    let who = Uuid::now_v7();
    sqlx::query("insert into job_applications (id, name, email, role, note) values ($1, 'Asha Rao', $2, $3, 'I write plainly.')").bind(who).bind(format!("{tag}@kirana.example")).bind(&id).execute(&st.db).await.unwrap();
    let find = async |status: &str| ask(&st, &b.token, "GET", &format!("/platform/site/applications?status={status}"), Value::Null).await.1["applications"].as_array().unwrap().iter().find(|a| a["id"] == who.to_string()).cloned();
    assert_eq!(find("new").await.unwrap()["job"], format!("Editor {tag}"));
    assert_eq!(ask(&st, &b.token, "POST", &format!("/platform/site/applications/{who}/answer"), json!({ "text": "Hi" })).await.0, StatusCode::BAD_REQUEST);
    let (s, v) = ask(&st, &b.token, "POST", &format!("/platform/site/applications/{who}/answer"), json!({ "text": "Thank you, Asha. Can we talk on Monday?" })).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    let a = find("answered").await.unwrap();
    assert!(a["answer"].as_str().unwrap().contains("Monday") && a["answeredBy"] == b.email.as_str(), "{a}");

    assert_eq!(ask(&st, &b.token, "DELETE", &at, Value::Null).await.0, StatusCode::BAD_REQUEST, "open");
    assert_eq!(ask(&st, &b.token, "PUT", &at, job(false)).await.0, StatusCode::OK);
    assert_eq!(ask(&st, &b.token, "DELETE", &at, Value::Null).await.0, StatusCode::OK);
    assert!(find("answered").await.is_some(), "the application stays");
}

/// A provider brings all its models, and an admin's own choices outlive the
/// next reading of its list.
#[tokio::test]
async fn a_provider_brings_every_model_it_has() {
    use crate::agent::catalog::{self, Found, Price};
    let st = st!();
    let (pid, tag) = (Uuid::now_v7(), Uuid::now_v7().simple().to_string());
    // Off, so that people of other tests don't start on what it brings.
    sqlx::query("insert into platform_providers (id, name, base_url, enabled) values ($1, 'Whole', 'https://example.com/v1', false)").bind(pid).execute(&st.db).await.unwrap();
    let price = |i: i64| Some(Price { input: i, output: i * 5, cached: None, written: None });
    let found = |id: &str, p: Option<Price>| Found { id: format!("{tag}/{id}"), name: format!("{id} {tag}"), maker: "Maker".into(), context: Some(200_000), price: p, about: false, sort: 7 };
    catalog::keep(&st.db, pid, &[found("fast", price(1_000_000)), found("big", price(3_000_000)), found("odd", None)]).await.unwrap();
    let rows = || sqlx::query_as::<_, (String, String, Option<i64>, bool, bool)>("select model, min_plan, price_in, enabled, listed from platform_models where provider_id = $1 order by model").bind(pid).fetch_all(&st.db);
    let row = |id: &str, p: Option<i64>, on: bool, listed: bool| (format!("{tag}/{id}"), "free".to_owned(), p, on, listed);
    assert_eq!(rows().await.unwrap(), [row("big", Some(3_000_000), true, true), row("fast", Some(1_000_000), true, true), row("odd", None, true, true)]);
    // One is switched off, one gets a price of our own; then the list changes.
    sqlx::query("update platform_models set enabled = false where model = $1").bind(format!("{tag}/fast")).execute(&st.db).await.unwrap();
    sqlx::query("update platform_models set own_price = true, price_in = 9 where model = $1").bind(format!("{tag}/big")).execute(&st.db).await.unwrap();
    catalog::keep(&st.db, pid, &[found("fast", price(2_000_000)), found("big", price(4_000_000)), found("new", price(1))]).await.unwrap();
    assert_eq!(rows().await.unwrap(), [row("big", Some(9), true, true), row("fast", Some(2_000_000), false, true), row("new", Some(1), true, true), row("odd", None, true, false)]);
    // Back again, and without a price this time: the last one known stays.
    catalog::keep(&st.db, pid, &[found("odd", price(5)), found("fast", None)]).await.unwrap();
    assert_eq!(rows().await.unwrap(), [row("big", Some(9), true, false), row("fast", Some(2_000_000), false, true), row("new", Some(1), true, false), row("odd", Some(5), true, true)]);
    sqlx::query("delete from platform_providers where id = $1").bind(pid).execute(&st.db).await.unwrap();
}

/// Two providers with the same model: people see both ways to it by price,
/// never by name, and a task goes on with the second when the first fails.
#[tokio::test]
async fn one_model_from_two_providers_shows_once_and_moves_on() {
    use crate::agent::gateway;
    use futures::StreamExt as _;
    let st = st!();
    let (seen, good) = provider().await;
    let refused = Arc::new(Mutex::new(0));
    let bad = {
        let n = refused.clone();
        let app = Router::new().route("/chat/completions", post(move || {
            *n.lock().unwrap() += 1;
            async { (StatusCode::UNAUTHORIZED, Json(json!({ "error": { "message": "bad key" } }))) }
        }));
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", l.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        url
    };
    let (boss, p) = (boss(&st).await, person(&st, "twice").await);
    sqlx::query("update workspaces set plan = 'pro' where id = $1").bind(p.ws).execute(&st.db).await.unwrap();
    super::credits::forget(p.ws);
    let tag = Uuid::now_v7().simple().to_string();
    let mut made = Vec::new();
    // The one that fails is cheaper, so it is asked first.
    for (who, url, price) in [("Cheap", &bad, 1.0), ("Solid", &good, 2.0)] {
        let pid = Uuid::now_v7();
        sqlx::query("insert into platform_providers (id, name, base_url, api_key_ciphertext) values ($1, $2, $3, $4)").bind(pid).bind(format!("{who} {tag}")).bind(url).bind(super::settings::seal_key("sk-two").unwrap()).execute(&st.db).await.unwrap();
        let (s, m) = ask(&st, &boss.token, "POST", "/platform/models", json!({ "providerId": pid, "model": format!("{who}/twin-{tag}"), "name": format!("Twin {tag}"), "minPlan": "pro", "priceIn": price, "priceOut": price })).await;
        assert_eq!(s, StatusCode::OK, "{m}");
        made.push((pid, m["id"].as_str().unwrap().to_owned()));
    }
    let list = || async {
        let (_, v) = ask(&st, &p.token, "GET", "/providers", Value::Null).await;
        v["lovecode"]["models"].as_array().unwrap().iter().filter(|m| m["name"] == format!("Twin {tag}")).cloned().collect::<Vec<_>>()
    };
    let shown = list().await;
    assert_eq!(shown.len(), 1, "{shown:?}");
    let prices = |m: &Value| m["providers"].as_array().unwrap().iter().map(|p| p["priceIn"].as_i64().unwrap() / 1_000_000).collect::<Vec<_>>();
    assert_eq!(prices(&shown[0]), [1, 2]);
    let all = shown[0].to_string();
    assert!(!all.contains("Cheap") && !all.contains("Solid"), "a provider's name got out: {all}");
    let id = shown[0]["id"].as_str().unwrap().strip_prefix("lovecode/").unwrap().to_owned();
    let pins: Vec<String> = shown[0]["providers"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap().strip_prefix("lovecode/").unwrap().to_owned()).collect();
    let client = reqwest::Client::new();
    let caller = gateway::Caller { db: &st.db, gov: None, workspace: Some(p.ws), user: p.id, run: None, room: ours::Room::New };
    let target = |model| gateway::Target { provider: "lovecode", model, key: "", base_url: "", client: &client, anthropic_style: false, auth_header: None, via: Default::default() };
    // The one that was picked is asked first, whatever it costs.
    let mut s = gateway::open(&caller, &target(&pins[1]), &[], &[], None).await.unwrap();
    while s.next().await.is_some() {}
    assert_eq!((*refused.lock().unwrap(), seen.lock().unwrap().len()), (0, 1));
    // When it fails, the task goes on with the other.
    let mut s = gateway::open(&caller, &target(&pins[0]), &[], &[], None).await.unwrap();
    while s.next().await.is_some() {}
    assert_eq!((*refused.lock().unwrap(), seen.lock().unwrap().len()), (1, 2));
    // Left to lovecode, the other one answers, and its price is what counts.
    let t = target(&id);
    let mut s = gateway::open(&caller, &t, &[], &[], None).await.unwrap();
    while s.next().await.is_some() {}
    assert_eq!(seen.lock().unwrap()[0].0, format!("Solid/twin-{tag}"));
    gateway::record(&caller, &t, 200, std::time::Duration::ZERO, Some((1_000_000, 0)), None).await;
    let r: (i64, Option<Uuid>) = sqlx::query_as("select cost_micros, platform_model from provider_requests where workspace_id = $1 and status = 200").bind(p.ws).fetch_one(&st.db).await.unwrap();
    assert_eq!(r, (2_000_000, Some(made[1].1.parse().unwrap())));
    // Each shows its price, and how fast it answers once there is enough to say.
    let way = |v: &Value, n: usize| v["providers"][n].clone();
    assert_eq!((way(&shown[0], 0)["priceIn"].as_i64(), way(&shown[0], 1)["firstMs"].as_i64()), (Some(1_000_000), None));
    for n in 1..=5i64 {
        sqlx::query("insert into provider_requests (id, provider, status, latency_ms, ttft_ms, completion_tokens, platform_model) values ($1, 'lovecode', 200, $2, $3, 100, $4)")
            .bind(Uuid::now_v7()).bind((n * 100 + 2000) as i32).bind((n * 100) as i32).bind(made[1].1.parse::<Uuid>().unwrap()).execute(&st.db).await.unwrap();
    }
    ours::load_speeds(&st.db).await.unwrap();
    let fast = list().await;
    assert_eq!((way(&fast[0], 1)["firstMs"].as_i64(), way(&fast[0], 1)["perSecond"].as_i64()), (Some(300), Some(50)));
    assert!(way(&fast[0], 0)["firstMs"].is_null());
    // An admin puts the other one first.
    assert_eq!(ask(&st, &boss.token, "PUT", &format!("/platform/models/{}/first", made[1].1), json!({ "on": true })).await.0, StatusCode::OK);
    assert_eq!(prices(&list().await[0]), [2, 1]);
    for (pid, _) in made {
        ask(&st, &boss.token, "DELETE", &format!("/platform/providers/{pid}"), Value::Null).await;
    }
}

/// Starter is bought, a pack on top of it, and then Pro: what was paid for
/// is there each time, and nothing of it is lost on the way.
#[tokio::test]
async fn credits_are_bought_and_go_along_to_the_next_plan() {
    let st = st!();
    let (pal, url) = pal().await;
    paypal::set_for_test(Some(&url));
    let p = person(&st, "climber").await;
    let at = |what: &str| format!("/workspaces/{}/billing/{what}", p.ws);
    let pay = |plan: &'static str| {
        let (st, p, pal) = (st.clone(), &p, pal.clone());
        async move {
            let (s, v) = ask(&st, &p.token, "POST", &format!("/workspaces/{}/billing/checkout", p.ws), json!({ "plan": plan })).await;
            assert_eq!(s, StatusCode::OK, "{v}");
            {
                let mut x = pal.lock().unwrap();
                x.sub["status"] = json!("ACTIVE");
                x.sub["billing_info"] = json!({ "next_billing_time": (chrono::Utc::now() + chrono::Duration::days(30)).to_rfc3339() });
            }
            ask(&st, &p.token, "POST", &format!("/workspaces/{}/billing/refresh", p.ws), Value::Null).await;
        }
    };
    let credits = || async {
        super::credits::forget(p.ws);
        ask(&st, &p.token, "GET", "/me/credits", Value::Null).await.1
    };
    assert_eq!(credits().await["limit"], 100.0);
    pay("starter").await;
    let c = credits().await;
    assert_eq!((c["plan"].as_str(), c["limit"].as_f64(), c["left"].as_f64()), (Some("starter"), Some(300.0), Some(300.0)), "{c}");
    // Looking again doesn't begin the month anew.
    let since = c["since"].clone();
    ask(&st, &p.token, "POST", &at("refresh"), Value::Null).await;
    assert_eq!(credits().await["since"], since);
    // A pack opens when its money came, once.
    assert_eq!(ask(&st, &p.token, "POST", &at("credits"), json!({ "dollars": 7 })).await.0, StatusCode::BAD_REQUEST);
    let (s, v) = ask(&st, &p.token, "POST", &at("credits"), json!({ "dollars": 5 })).await;
    assert_eq!((s, v["approveUrl"].as_str()), (StatusCode::OK, Some("https://paypal.test/pay")), "{v}");
    let id: Uuid = sqlx::query_scalar("select id from credit_packs where workspace_id = $1").bind(p.ws).fetch_one(&st.db).await.unwrap();
    let paid = at(&format!("credits/{id}/paid"));
    assert_eq!(ask(&st, &p.token, "POST", &paid, Value::Null).await.1["paid"], false);
    assert_eq!(credits().await["left"], 300.0);
    pal.lock().unwrap().order["status"] = json!("APPROVED");
    for _ in 0..2 {
        let (_, v) = ask(&st, &p.token, "POST", &paid, Value::Null).await;
        assert_eq!((v["paid"].as_bool(), v["credits"]["left"].as_f64()), (Some(true), Some(600.0)), "{v}");
    }
    // 120 used, then Pro: the 180 left of Starter come along.
    sqlx::query("insert into provider_requests (id, workspace_id, provider, status, latency_ms, cost_micros, user_id) values ($1, $2, 'lovecode', 200, 1, 1200000, $3)").bind(Uuid::now_v7()).bind(p.ws).bind(p.id).execute(&st.db).await.unwrap();
    // Had Starter been paid for a year, its three whole months to come would too.
    let paid = |period: &'static str, days: i32| sqlx::query("update plan_subscriptions set period = $2, paid_until = now() + make_interval(days => $3) where workspace_id = $1").bind(p.ws).bind(period).bind(days).execute(&st.db);
    paid("yearly", 125).await.unwrap();
    assert_eq!(super::credits::leftover(&st.db, p.ws).await.unwrap(), ((180 + 900) * super::credits::CREDIT, 12));
    paid("monthly", 30).await.unwrap();
    pay("pro").await;
    let c = credits().await;
    assert_eq!((c["plan"].as_str(), c["used"].as_f64(), c["left"].as_f64()), (Some("pro"), Some(0.0), Some(1980.0)), "{c}");
    assert_eq!(ask(&st, &p.token, "POST", &at("checkout"), json!({ "plan": "starter" })).await.0, StatusCode::CONFLICT);
    // A month later what Pro left is still there, and a month after that not.
    sqlx::query("update provider_requests set created_at = now() - interval '40 days', cost_micros = 5000000 where workspace_id = $1").bind(p.ws).execute(&st.db).await.unwrap();
    sqlx::query("update workspaces set plan_since = now() - interval '45 days' where id = $1").bind(p.ws).execute(&st.db).await.unwrap();
    let c = credits().await;
    assert_eq!((c["carried"].as_f64(), c["left"].as_f64()), (Some(1000.0), Some(2980.0)), "{c}");
    paypal::set_for_test(None);
}

async fn refused_by(st: &AppState, ws: Uuid, slug: &str) -> Option<String> {
    ours::refuses(&st.db, Some(ws), slug, ours::Room::New).await.unwrap()
}

//! PayPal, over its REST API: sign-in, plans, subscriptions, one-off orders
//! and webhook signatures. Nothing here decides what a person gets; that is
//! `checkout.rs`, from what PayPal itself answers.
//!
//! Set `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID` and
//! `PAYPAL_ENV` (`live`, or `sandbox` to try it with test money).

use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use uuid::Uuid;

use super::error::{AppError, AppResult};

#[derive(Clone)]
pub struct PayPal {
    base: String,
    id: String,
    secret: String,
    webhook: Option<String>,
    pub env: String,
}

#[cfg_attr(test, allow(dead_code))]
static CONFIG: LazyLock<Option<PayPal>> = LazyLock::new(from_env);
static TOKEN: Mutex<Option<(String, Instant)>> = Mutex::new(None);
static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder().timeout(Duration::from_secs(25)).build().unwrap_or_default());

fn from_env() -> Option<PayPal> {
    let get = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
    let (id, secret) = (get("PAYPAL_CLIENT_ID")?, get("PAYPAL_CLIENT_SECRET")?);
    let env = get("PAYPAL_ENV").map(|e| e.to_ascii_lowercase());
    let base = match env.as_deref() {
        Some("live") => "https://api-m.paypal.com",
        Some("sandbox") => "https://api-m.sandbox.paypal.com",
        _ => {
            tracing::error!("PayPal is off: set PAYPAL_ENV to live or sandbox");
            return None;
        }
    };
    Some(PayPal { base: base.into(), id, secret, webhook: get("PAYPAL_WEBHOOK_ID"), env: env.unwrap_or_default() })
}

#[cfg(test)]
thread_local! {
    /// Each test runs on its own thread, so one with payments on leaves the others alone.
    static TEST: std::cell::RefCell<Option<PayPal>> = const { std::cell::RefCell::new(None) };
}

/// The connection, when payments are set up.
pub fn get() -> Option<PayPal> {
    #[cfg(test)]
    return TEST.with(|t| t.borrow().clone());
    #[cfg(not(test))]
    CONFIG.clone()
}

pub fn on() -> bool {
    get().is_some()
}

pub fn need() -> AppResult<PayPal> {
    get().ok_or_else(|| AppError::ServiceUnavailable("Payments aren't set up on this server yet.".into()))
}

#[cfg(test)]
pub fn set_for_test(base: Option<&str>) {
    let on = base.map(|b| PayPal { base: b.into(), id: "id".into(), secret: "secret".into(), webhook: Some("WH".into()), env: "sandbox".into() });
    TEST.with(|t| *t.borrow_mut() = on);
}

/// "24.00" from cents, and back.
pub fn money(cents: i64) -> String {
    format!("{}.{:02}", cents / 100, cents % 100)
}

pub fn cents(v: &str) -> Option<i64> {
    let (neg, v) = v.strip_prefix('-').map_or((false, v), |r| (true, r));
    let (whole, part) = v.split_once('.').unwrap_or((v, ""));
    if part.len() > 2 || !part.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n = whole.parse::<i64>().ok()?.checked_mul(100)? + format!("{part:0<2}").parse::<i64>().ok()?;
    Some(if neg { -n } else { n })
}

/// Where PayPal sends the person to say yes.
pub fn approve_link(v: &Value) -> Option<String> {
    v["links"].as_array()?.iter().find(|l| matches!(l["rel"].as_str(), Some("approve" | "payer-action")))?["href"].as_str().map(str::to_owned)
}

/// An id PayPal gave us, safe to put in a path.
fn safe(id: &str) -> AppResult<&str> {
    if !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') { Ok(id) } else { Err(AppError::BadRequest("that isn't a PayPal id".into())) }
}

pub struct Price<'a> {
    pub plan: &'a str,
    pub yearly: bool,
    pub cents: i64,
    /// With a coupon: the price, and for how many payments (None: always).
    pub offer: Option<(i64, Option<i64>)>,
}

impl Price<'_> {
    /// Names the plan at PayPal by all that makes it up.
    pub fn key(&self, env: &str) -> String {
        let offer = match self.offer {
            Some((c, Some(n))) => format!(":{c}x{n}"),
            Some((c, None)) => format!(":{c}"),
            None => String::new(),
        };
        format!("{env}:{}:{}:{}{offer}", self.plan, if self.yearly { "yearly" } else { "monthly" }, self.cents)
    }

    fn cycles(&self) -> Value {
        let cycle = |seq: i64, kind: &str, cents: i64, times: i64| {
            json!({
                "frequency": { "interval_unit": if self.yearly { "YEAR" } else { "MONTH" }, "interval_count": 1 },
                "tenure_type": kind, "sequence": seq, "total_cycles": times,
                "pricing_scheme": { "fixed_price": { "value": money(cents), "currency_code": "USD" } },
            })
        };
        match self.offer {
            Some((c, Some(n))) => json!([cycle(1, "TRIAL", c, n), cycle(2, "REGULAR", self.cents, 0)]),
            Some((c, None)) => json!([cycle(1, "REGULAR", c, 0)]),
            None => json!([cycle(1, "REGULAR", self.cents, 0)]),
        }
    }
}

impl PayPal {
    async fn token(&self) -> AppResult<String> {
        if let Some((t, until)) = TOKEN.lock().expect("paypal token").clone() {
            if Instant::now() < until {
                return Ok(t);
            }
        }
        let r = HTTP.post(format!("{}/v1/oauth2/token", self.base)).basic_auth(&self.id, Some(&self.secret)).form(&[("grant_type", "client_credentials")]).send().await.map_err(away)?;
        if !r.status().is_success() {
            tracing::error!(status = %r.status(), env = %self.env, "PayPal refused the client id and secret");
            return Err(AppError::ServiceUnavailable("Payments aren't answering right now. Nothing was charged.".into()));
        }
        let v: Value = r.json().await.map_err(away)?;
        let t = v["access_token"].as_str().unwrap_or_default().to_owned();
        let life = v["expires_in"].as_u64().unwrap_or(300).saturating_sub(60);
        *TOKEN.lock().expect("paypal token") = Some((t.clone(), Instant::now() + Duration::from_secs(life)));
        Ok(t)
    }

    /// `once`: PayPal does the same request only once, however often it comes.
    async fn call(&self, method: reqwest::Method, path: &str, body: Option<String>, once: Option<&str>) -> AppResult<Value> {
        let mut req = HTTP.request(method, format!("{}{path}", self.base)).bearer_auth(self.token().await?).header("content-type", "application/json").header("prefer", "return=representation");
        if let Some(k) = once {
            req = req.header("PayPal-Request-Id", k);
        }
        if let Some(b) = body {
            req = req.body(b);
        }
        let r = req.send().await.map_err(away)?;
        let status = r.status();
        let text = r.text().await.map_err(away)?;
        if status.is_success() {
            return Ok(serde_json::from_str(&text).unwrap_or(Value::Null));
        }
        let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        tracing::error!(%status, path, name = v["name"].as_str(), issue = v.pointer("/details/0/issue").and_then(|i| i.as_str()), debug_id = v["debug_id"].as_str(), "PayPal refused a request");
        Err(match status.as_u16() {
            404 => AppError::NotFound("PayPal doesn't know that payment.".into()),
            _ => AppError::ServiceUnavailable("PayPal couldn't do that just now. Nothing was charged; try again in a moment.".into()),
        })
    }

    /// The PayPal plan for a price, made the first time it is needed.
    pub async fn plan_for(&self, db: &sqlx::PgPool, p: &Price<'_>) -> AppResult<String> {
        let key = p.key(&self.env);
        let saved = async |k: String| sqlx::query_scalar::<_, String>("select plan_id from paypal_plans where key = $1").bind(k).fetch_optional(db).await;
        if let Some(id) = saved(key.clone()).await? {
            return Ok(id);
        }
        let product_key = format!("{}:product", self.env);
        let product = match saved(product_key.clone()).await? {
            Some(id) => id,
            None => {
                let v = self.call(reqwest::Method::POST, "/v1/catalogs/products", Some(json!({ "name": "lovecode", "type": "SERVICE", "category": "SOFTWARE" }).to_string()), Some(&product_key)).await?;
                self.keep(db, &product_key, &v).await?
            }
        };
        let body = json!({
            "product_id": product,
            "name": format!("lovecode {}{}", if p.plan == "team" { "Team" } else { "Pro" }, if p.offer.is_some() { " (coupon)" } else { "" }),
            "status": "ACTIVE",
            "billing_cycles": p.cycles(),
            "payment_preferences": { "auto_bill_outstanding": true, "payment_failure_threshold": 2 },
            "quantity_supported": true,
        });
        let v = self.call(reqwest::Method::POST, "/v1/billing/plans", Some(body.to_string()), Some(&key)).await?;
        self.keep(db, &key, &v).await
    }

    async fn keep(&self, db: &sqlx::PgPool, key: &str, v: &Value) -> AppResult<String> {
        let id = v["id"].as_str().ok_or_else(|| AppError::Internal("PayPal gave no id".into()))?;
        sqlx::query("insert into paypal_plans (key, plan_id) values ($1, $2) on conflict (key) do nothing").bind(key).bind(id).execute(db).await?;
        Ok(id.to_owned())
    }

    pub async fn subscribe(&self, plan: &str, seats: i32, ours: Uuid, back: &str, cancel: &str) -> AppResult<Value> {
        let body = json!({
            "plan_id": plan, "quantity": seats.to_string(), "custom_id": ours.to_string(),
            "application_context": { "brand_name": "lovecode", "shipping_preference": "NO_SHIPPING", "user_action": "SUBSCRIBE_NOW", "return_url": back, "cancel_url": cancel },
        });
        self.call(reqwest::Method::POST, "/v1/billing/subscriptions", Some(body.to_string()), Some(&ours.to_string())).await
    }

    pub async fn subscription(&self, id: &str) -> AppResult<Value> {
        self.call(reqwest::Method::GET, &format!("/v1/billing/subscriptions/{}", safe(id)?), None, None).await
    }

    pub async fn cancel(&self, id: &str, why: &str) -> AppResult<()> {
        self.call(reqwest::Method::POST, &format!("/v1/billing/subscriptions/{}/cancel", safe(id)?), Some(json!({ "reason": why }).to_string()), None).await.map(|_| ())
    }

    /// Another number of seats; PayPal asks the person to agree.
    pub async fn revise(&self, id: &str, seats: i32, back: &str, cancel: &str) -> AppResult<Value> {
        let body = json!({
            "quantity": seats.to_string(),
            "application_context": { "brand_name": "lovecode", "shipping_preference": "NO_SHIPPING", "return_url": back, "cancel_url": cancel },
        });
        self.call(reqwest::Method::POST, &format!("/v1/billing/subscriptions/{}/revise", safe(id)?), Some(body.to_string()), None).await
    }

    pub async fn transactions(&self, id: &str, from: chrono::DateTime<chrono::Utc>, to: chrono::DateTime<chrono::Utc>) -> AppResult<Vec<Value>> {
        let t = |d: chrono::DateTime<chrono::Utc>| d.format("%Y-%m-%dT%H:%M:%S.000Z").to_string();
        let v = self.call(reqwest::Method::GET, &format!("/v1/billing/subscriptions/{}/transactions?start_time={}&end_time={}", safe(id)?, t(from), t(to)), None, None).await?;
        Ok(v["transactions"].as_array().cloned().unwrap_or_default())
    }

    pub async fn order(&self, ours: Uuid, number: &str, cents: i64, back: &str, cancel: &str) -> AppResult<Value> {
        let body = json!({
            "intent": "CAPTURE",
            "purchase_units": [{ "custom_id": ours.to_string(), "description": format!("lovecode invoice {number}"), "amount": { "currency_code": "USD", "value": money(cents) } }],
            "application_context": { "brand_name": "lovecode", "shipping_preference": "NO_SHIPPING", "user_action": "PAY_NOW", "return_url": back, "cancel_url": cancel },
        });
        self.call(reqwest::Method::POST, "/v2/checkout/orders", Some(body.to_string()), None).await
    }

    pub async fn get_order(&self, id: &str) -> AppResult<Value> {
        self.call(reqwest::Method::GET, &format!("/v2/checkout/orders/{}", safe(id)?), None, None).await
    }

    pub async fn capture(&self, id: &str) -> AppResult<Value> {
        self.call(reqwest::Method::POST, &format!("/v2/checkout/orders/{}/capture", safe(id)?), Some("{}".into()), Some(&format!("capture-{id}"))).await
    }

    /// Whether PayPal itself sent this webhook. The body goes back to it
    /// exactly as it came: a parsed and rewritten one can fail.
    pub async fn signed(&self, h: &axum::http::HeaderMap, body: &str) -> AppResult<bool> {
        let Some(webhook) = &self.webhook else { return Err(AppError::ServiceUnavailable("PAYPAL_WEBHOOK_ID isn't set".into())) };
        if serde_json::from_str::<Value>(body).is_err() {
            return Ok(false);
        }
        let get = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).unwrap_or_default().to_owned();
        let head = json!({
            "auth_algo": get("paypal-auth-algo"), "cert_url": get("paypal-cert-url"), "transmission_id": get("paypal-transmission-id"),
            "transmission_sig": get("paypal-transmission-sig"), "transmission_time": get("paypal-transmission-time"), "webhook_id": webhook,
        })
        .to_string();
        let whole = format!("{},\"webhook_event\":{body}}}", &head[..head.len() - 1]);
        let v = self.call(reqwest::Method::POST, "/v1/notifications/verify-webhook-signature", Some(whole), None).await?;
        Ok(v["verification_status"] == "SUCCESS")
    }

    /// Whether the client id and secret work, for the admin's overview.
    pub async fn works(&self) -> bool {
        self.token().await.is_ok()
    }

    pub fn has_webhook(&self) -> bool {
        self.webhook.is_some()
    }
}

fn away(e: reqwest::Error) -> AppError {
    tracing::error!("PayPal can't be reached: {}", e.without_url());
    AppError::ServiceUnavailable("PayPal can't be reached right now. Nothing was charged; try again in a moment.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn money_goes_there_and_back() {
        for c in [0, 5, 99, 2400, 38_401] {
            assert_eq!(cents(&money(c)), Some(c));
        }
        assert_eq!(cents("24"), Some(2400));
        assert_eq!(cents("-1.5"), Some(-150));
        assert_eq!(cents("1.234"), None);
        assert_eq!(cents("1.-2"), None);
    }

    #[test]
    fn a_coupon_makes_a_plan_of_its_own() {
        let p = Price { plan: "pro", yearly: false, cents: 2400, offer: Some((1200, Some(3))) };
        assert_eq!(p.key("live"), "live:pro:monthly:2400:1200x3");
        let c = p.cycles();
        assert_eq!((c[0]["tenure_type"].as_str(), c[0]["total_cycles"].as_i64()), (Some("TRIAL"), Some(3)));
        assert_eq!(c[1]["pricing_scheme"]["fixed_price"]["value"], "24.00");
        assert_eq!(Price { offer: Some((1200, None)), ..p }.cycles().as_array().unwrap().len(), 1);
    }
}

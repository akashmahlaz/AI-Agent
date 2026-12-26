//! Rate limits and spam checks for the public forms and the sign-in pages,
//! with no third party: fixed-window counters kept in memory, a signed form
//! ticket that proves the page was open for a moment before it was sent, and
//! a hidden field only bots fill in.

use std::{
    sync::LazyLock,
    time::{Duration, Instant},
};

use axum::http::{HeaderMap, StatusCode};
use base64ct::{Base64UrlUnpadded, Encoding};
use dashmap::DashMap;
use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;

use super::error::{AppError, AppResult};

/// key → (hits in this window, when the window started, its length).
static HITS: LazyLock<DashMap<String, (u32, Instant, Duration)>> = LazyLock::new(DashMap::new);
/// Past this many keys, a request sweeps out the expired ones first.
const SWEEP_AT: usize = 50_000;

/// One more hit on `key`; refused with how long to wait once it has had
/// `max` in `per`.
pub fn hit(key: &str, max: u32, per: Duration) -> Result<(), u64> {
    if HITS.len() > SWEEP_AT {
        sweep();
    }
    let now = Instant::now();
    let mut e = HITS.entry(key.to_owned()).or_insert((0, now, per));
    if now.duration_since(e.1) >= e.2 {
        *e = (0, now, per);
    }
    if e.0 >= max {
        let left = e.2.saturating_sub(now.duration_since(e.1));
        return Err(left.as_secs().max(1));
    }
    e.0 += 1;
    Ok(())
}

/// Hits so far in `key`'s window, without adding one.
#[cfg(test)]
pub fn count(key: &str) -> u32 {
    HITS.get(key).filter(|e| e.1.elapsed() < e.2).map(|e| e.0).unwrap_or(0)
}

/// Forgets `key` (a sign-in that worked clears its failures).
#[cfg(test)]
pub fn clear(key: &str) {
    HITS.remove(key);
}

/// Drops windows that have ended.
pub fn sweep() {
    let now = Instant::now();
    HITS.retain(|_, e| now.duration_since(e.1) < e.2);
}

/// Sweeps every five minutes, so memory stays flat.
pub fn spawn_jobs() {
    tokio::spawn(async {
        let mut tick = tokio::time::interval(Duration::from_secs(300));
        loop {
            tick.tick().await;
            sweep();
        }
    });
}

/// 429 with how long to wait; the response also carries Retry-After.
pub fn too_many(secs: u64) -> AppError {
    let mins = secs.div_ceil(60);
    let msg = if secs < 90 { format!("Too many tries. Wait {secs} seconds and try again.") } else { format!("Too many tries. Wait {mins} minutes and try again.") };
    AppError::Detail(StatusCode::TOO_MANY_REQUESTS, "rate_limited", msg, serde_json::json!({ "retry_after": secs }))
}

/// Several limits at once; the first one that refuses wins.
pub fn check(limits: &[(&str, u32, Duration)]) -> AppResult<()> {
    for (key, max, per) in limits {
        // The other test suites sign everyone up from this one address.
        #[cfg(test)]
        if key.ends_with("ip:203.0.113.9") {
            continue;
        }
        hit(key, *max, *per).map_err(too_many)?;
    }
    Ok(())
}

/// "ip:203.0.113.9", or "ip:?" when the address isn't known.
pub fn ip_key(headers: &HeaderMap) -> String {
    match super::session::client_ip(headers) {
        Some(ip) => format!("ip:{ip}"),
        None => "ip:?".into(),
    }
}

// ---------------------------------------------------------------------------
// Form tickets
// ---------------------------------------------------------------------------

/// A form sent sooner than this after its page asked for a ticket was not
/// typed by a person.
pub const MIN_FILL: i64 = 2;
/// Tickets last a few hours, so a long-open tab still works.
pub const MAX_AGE: i64 = 6 * 3600;

fn sig(secret: &str, ts: i64) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(format!("form-ticket:{ts}").as_bytes());
    Base64UrlUnpadded::encode_string(&mac.finalize().into_bytes()[..18])
}

/// "t1.<unix seconds>.<signature>".
pub fn ticket(secret: &str, now: i64) -> String {
    format!("t1.{now}.{}", sig(secret, now))
}

/// Why a ticket is refused, if it is.
#[derive(Debug, PartialEq, Eq)]
pub enum Ticket {
    Ok,
    /// Missing, forged or too old: the page should get a new one.
    Bad,
    /// Sent too fast to be a person.
    TooFast,
}

pub fn check_ticket(secret: &str, raw: &str, now: i64) -> Ticket {
    let mut parts = raw.split('.');
    let (Some("t1"), Some(ts), Some(s), None) = (parts.next(), parts.next(), parts.next(), parts.next()) else { return Ticket::Bad };
    let Ok(ts) = ts.parse::<i64>() else { return Ticket::Bad };
    let want = sig(secret, ts);
    if want.len() != s.len() || !want.bytes().zip(s.bytes()).fold(true, |ok, (a, b)| ok & (a == b)) {
        return Ticket::Bad;
    }
    let age = now - ts;
    if !(0..=MAX_AGE).contains(&age) {
        return Ticket::Bad;
    }
    if age < MIN_FILL {
        return Ticket::TooFast;
    }
    Ticket::Ok
}

/// What every public form sends alongside its own fields.
#[derive(serde::Deserialize, Default)]
pub struct Guard {
    /// From GET /forms/ticket when the form was shown.
    #[serde(default)]
    pub ticket: String,
    /// A field people never see; only bots fill it in.
    #[serde(default)]
    pub website: String,
}

/// The outcome of the spam checks.
#[derive(Debug, PartialEq, Eq)]
pub enum Verdict {
    /// Looks like a person.
    Person,
    /// A bot: answer as if it worked and keep nothing, so it learns nothing.
    Bot,
}

pub fn judge(secret: &str, g: &Guard, now: i64) -> AppResult<Verdict> {
    if !g.website.trim().is_empty() {
        return Ok(Verdict::Bot);
    }
    match check_ticket(secret, &g.ticket, now) {
        Ticket::Ok => Ok(Verdict::Person),
        Ticket::TooFast => Ok(Verdict::Bot),
        Ticket::Bad => Err(AppError::Detail(StatusCode::BAD_REQUEST, "reload", "This form has been open too long. Reload the page and try again.".into(), serde_json::json!({}))),
    }
}

/// Links in a message; more than a few is how spam looks.
pub fn links(text: &str) -> usize {
    text.matches("http://").count() + text.matches("https://").count()
}

/// Looks like a key, token or private key pasted into a form. Same rule as
/// the contact page's own check, plus a few the page doesn't know.
pub fn has_secret(text: &str) -> bool {
    static RE: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"(sk-[A-Za-z0-9_\-]{8,}|sk-ant-|ghp_[A-Za-z0-9]{10,}|gho_[A-Za-z0-9]{10,}|github_pat_|xox[abp]-|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|tok_live_|lc_live_)").expect("valid")
    });
    RE.is_match(text) || text.contains("-----BEGIN")
}

/// A plain email address check, the same as the pages use.
pub fn email_ok(s: &str) -> bool {
    static RE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$").expect("valid"));
    s.len() <= 254 && RE.is_match(s)
}

/// GET /forms/ticket: a fresh ticket for a form that is about to be shown.
pub async fn form_ticket(axum::extract::State(state): axum::extract::State<crate::state::AppState>, headers: HeaderMap) -> AppResult<axum::Json<serde_json::Value>> {
    check(&[(&format!("ticket:{}", ip_key(&headers)), 120, Duration::from_secs(600))])?;
    let now = chrono::Utc::now().timestamp();
    Ok(axum::Json(serde_json::json!({ "ticket": ticket(&state.config.jwt_secret, now), "minSeconds": MIN_FILL })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_count_and_reset() {
        let k = format!("t:{}", uuid::Uuid::now_v7());
        for _ in 0..3 {
            assert!(hit(&k, 3, Duration::from_secs(60)).is_ok());
        }
        let wait = hit(&k, 3, Duration::from_secs(60)).unwrap_err();
        assert!(wait >= 1 && wait <= 60);
        assert_eq!(count(&k), 3);
        clear(&k);
        assert!(hit(&k, 3, Duration::from_secs(60)).is_ok());
        let short = format!("s:{}", uuid::Uuid::now_v7());
        hit(&short, 1, Duration::from_millis(10)).unwrap();
        std::thread::sleep(Duration::from_millis(15));
        assert!(hit(&short, 1, Duration::from_millis(10)).is_ok());
    }

    #[test]
    fn tickets_need_a_moment_and_expire() {
        let t = ticket("s", 1000);
        assert_eq!(check_ticket("s", &t, 1000), Ticket::TooFast);
        assert_eq!(check_ticket("s", &t, 1003), Ticket::Ok);
        assert_eq!(check_ticket("s", &t, 1000 + MAX_AGE + 1), Ticket::Bad);
        assert_eq!(check_ticket("other", &t, 1003), Ticket::Bad);
        assert_eq!(check_ticket("s", "t1.1000.forged", 1003), Ticket::Bad);
        assert_eq!(check_ticket("s", "", 1003), Ticket::Bad);
    }

    #[test]
    fn honeypot_and_fast_forms_are_bots() {
        let g = Guard { ticket: ticket("s", 0), website: "spam.example".into() };
        assert_eq!(judge("s", &g, 10).unwrap(), Verdict::Bot);
        let g = Guard { ticket: ticket("s", 10), website: String::new() };
        assert_eq!(judge("s", &g, 10).unwrap(), Verdict::Bot);
        assert_eq!(judge("s", &g, 13).unwrap(), Verdict::Person);
        assert!(judge("s", &Guard::default(), 13).is_err());
    }

    #[test]
    fn secrets_and_emails() {
        assert!(has_secret("my key is sk-abcdefghijklmnop"));
        assert!(has_secret("ghp_abcdefghijklmnopqrst"));
        assert!(has_secret("-----BEGIN OPENSSH PRIVATE KEY-----"));
        assert!(has_secret("AKIAABCDEFGHIJKLMNOP"));
        assert!(!has_secret("The task-runner failed after skipping tests"));
        assert!(email_ok("a@b.co"));
        assert!(!email_ok("a@b"));
        assert!(!email_ok("a b@c.de"));
        assert_eq!(links("see https://a and http://b"), 2);
    }
}

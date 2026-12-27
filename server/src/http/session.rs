//! Real sign-in sessions. Each sign-in writes an `auth_sessions` row and its
//! id goes into the token (`sid`). Every request checks the row, so a
//! session can be signed out on its own, everywhere at once, or by an
//! admin, and it ends after the idle time and the longest length the
//! person's team workspaces set.
//!
//! The check is cached in memory for a short while, so a request doesn't
//! wait on the database each time; signing out drops the cached entry at
//! once. Tokens made before sessions existed (no `sid`) keep working until
//! "sign out everywhere", which refuses every such token issued before it.

use std::{
    net::IpAddr,
    sync::LazyLock,
    time::{Duration, Instant},
};

use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, header},
};
use chrono::{DateTime, Utc};
use dashmap::DashMap;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Authed},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

/// How long a good check is trusted before the database is asked again.
const FRESH: Duration = Duration::from_secs(30);
/// How often a live session's "last seen" time is written.
const TOUCH_EVERY: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Key {
    Session(Uuid),
    /// A token from before sessions, by its user.
    Legacy(Uuid),
}

#[derive(Clone, Copy)]
struct Entry {
    user_id: Uuid,
    checked: Instant,
    touched: Instant,
}

static CACHE: LazyLock<DashMap<Key, Entry>> = LazyLock::new(DashMap::new);

/// Checks a token and its session. 401 when either is no good.
pub async fn check(state: &AppState, token: &str) -> AppResult<Authed> {
    let claims = super::auth::decode_claims(state, token)?;
    let key = match claims.sid {
        Some(sid) => Key::Session(sid),
        None => Key::Legacy(claims.sub),
    };
    let now = Instant::now();
    if let Some(mut e) = CACHE.get_mut(&key) {
        if e.user_id == claims.sub && now.duration_since(e.checked) < FRESH {
            if now.duration_since(e.touched) >= TOUCH_EVERY {
                e.touched = now;
                spawn_touch(state, claims.sub, claims.sid);
            }
            return Ok(Authed { user_id: claims.sub, session_id: claims.sid });
        }
    }
    let ok = match claims.sid {
        Some(sid) => session_ok(state, sid, claims.sub).await?,
        None => legacy_ok(state, claims.sub, claims.iat as i64).await?,
    };
    if !ok {
        CACHE.remove(&key);
        return Err(AppError::Unauthorized);
    }
    let touched = CACHE.get(&key).map(|e| e.touched);
    let stale = touched.is_none_or(|t| now.duration_since(t) >= TOUCH_EVERY);
    CACHE.insert(key, Entry { user_id: claims.sub, checked: now, touched: if stale { now } else { touched.unwrap_or(now) } });
    if stale {
        spawn_touch(state, claims.sub, claims.sid);
    }
    Ok(Authed { user_id: claims.sub, session_id: claims.sid })
}

async fn session_ok(state: &AppState, sid: Uuid, user_id: Uuid) -> AppResult<bool> {
    let row = sqlx::query(
        "select s.user_id, s.revoked_at, s.expires_at, s.created_at, coalesce(s.last_seen_at, s.created_at) as seen,
                lim.idle, lim.longest
           from auth_sessions s
           left join lateral (
                select min(w.session_idle_minutes) as idle, min(w.session_max_hours) as longest
                  from workspace_members m join workspaces w on w.id = m.workspace_id
                 where m.user_id = s.user_id and m.status = 'active' and w.kind = 'team'
           ) lim on true
          where s.id = $1",
    )
    .bind(sid)
    .fetch_optional(&state.db)
    .await?;
    let Some(row) = row else { return Ok(false) };
    let owner: Uuid = row.try_get("user_id")?;
    let revoked: Option<DateTime<Utc>> = row.try_get("revoked_at")?;
    let expires: DateTime<Utc> = row.try_get("expires_at")?;
    let created: DateTime<Utc> = row.try_get("created_at")?;
    let seen: DateTime<Utc> = row.try_get("seen")?;
    let idle: Option<i32> = row.try_get("idle")?;
    let longest: Option<i32> = row.try_get("longest")?;
    let now = Utc::now();
    let live = owner == user_id && revoked.is_none() && expires > now && within_limits(now, created, seen, idle, longest);
    if !live && owner == user_id && revoked.is_none() {
        // Ended by time: record it so the session list stops showing it.
        let ended = sqlx::query("update auth_sessions set revoked_at = now() where id = $1 and revoked_at is null")
            .bind(sid)
            .execute(&state.db)
            .await?
            .rows_affected();
        if ended > 0 {
            audit::write_logged(&state.db, Audit::system("session.expired").target("session", sid, None).after(serde_json::json!({ "user": user_id }))).await;
        }
    }
    Ok(live)
}

/// Whether a session is still inside the idle time and the longest length.
fn within_limits(now: DateTime<Utc>, created: DateTime<Utc>, seen: DateTime<Utc>, idle_minutes: Option<i32>, max_hours: Option<i32>) -> bool {
    let idle_ok = idle_minutes.is_none_or(|m| now - seen <= chrono::Duration::minutes(m as i64));
    let max_ok = max_hours.is_none_or(|h| now - created <= chrono::Duration::hours(h as i64));
    idle_ok && max_ok
}

async fn legacy_ok(state: &AppState, user_id: Uuid, issued_at: i64) -> AppResult<bool> {
    let row = sqlx::query("select sessions_valid_after from users where id = $1")
        .bind(user_id)
        .fetch_optional(&state.db)
        .await?;
    let Some(row) = row else { return Ok(false) };
    let after: Option<DateTime<Utc>> = row.try_get("sessions_valid_after")?;
    Ok(after.is_none_or(|t| issued_at >= t.timestamp()))
}

fn spawn_touch(state: &AppState, user_id: Uuid, sid: Option<Uuid>) {
    let db = state.db.clone();
    tokio::spawn(async move {
        let result = async {
            if let Some(sid) = sid {
                sqlx::query("update auth_sessions set last_seen_at = now() where id = $1").bind(sid).execute(&db).await?;
            }
            sqlx::query("update users set last_active_at = now() where id = $1").bind(user_id).execute(&db).await
        }
        .await;
        if let Err(err) = result {
            tracing::debug!("could not record activity: {err}");
        }
    });
}

/// Writes a new session for a sign-in and gives back its id for the token.
pub async fn create(state: &AppState, user_id: Uuid, headers: Option<&HeaderMap>, method: &str, ttl_seconds: i64) -> AppResult<Uuid> {
    super::support::refuse_if_suspended(state, user_id).await?;
    let id = Uuid::now_v7();
    let agent = headers.and_then(user_agent);
    let ip = headers.and_then(client_ip).map(|ip| ip.to_string());
    sqlx::query(
        "insert into auth_sessions (id, user_id, user_agent, ip_address, method, expires_at, last_seen_at)
         values ($1, $2, $3, $4::inet, $5, now() + make_interval(secs => $6), now())",
    )
    .bind(id)
    .bind(user_id)
    .bind(agent)
    .bind(ip)
    .bind(method)
    .bind(ttl_seconds as f64)
    .execute(&state.db)
    .await?;
    Ok(id)
}

/// Ends one session.
pub async fn revoke(state: &AppState, user_id: Uuid, sid: Uuid) -> AppResult<bool> {
    let done = sqlx::query("update auth_sessions set revoked_at = now() where id = $1 and user_id = $2 and revoked_at is null")
        .bind(sid)
        .bind(user_id)
        .execute(&state.db)
        .await?
        .rows_affected();
    CACHE.remove(&Key::Session(sid));
    Ok(done > 0)
}

/// Ends every session of a person (but `keep`), and every older token.
/// Gives back how many sessions ended.
pub async fn revoke_all(state: &AppState, user_id: Uuid, keep: Option<Uuid>) -> AppResult<u64> {
    let done = sqlx::query(
        "update auth_sessions set revoked_at = now()
          where user_id = $1 and revoked_at is null and ($2::uuid is null or id <> $2)",
    )
    .bind(user_id)
    .bind(keep)
    .execute(&state.db)
    .await?
    .rows_affected();
    sqlx::query("update users set sessions_valid_after = now() where id = $1").bind(user_id).execute(&state.db).await?;
    forget_user(user_id, keep);
    Ok(done)
}

/// Drops a person's cached checks so the next request asks the database.
pub fn forget_user(user_id: Uuid, keep: Option<Uuid>) {
    CACHE.retain(|k, e| e.user_id != user_id || matches!(k, Key::Session(s) if Some(*s) == keep));
}

pub fn user_agent(headers: &HeaderMap) -> Option<String> {
    headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.chars().take(400).collect())
}

/// The caller's address: the proxy's header when the server sits behind
/// one (Cloudflare, then the usual forwarded header), else none.
pub fn client_ip(headers: &HeaderMap) -> Option<IpAddr> {
    let from = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).map(str::to_owned);
    from("cf-connecting-ip")
        .or_else(|| from("x-real-ip"))
        .or_else(|| from("x-forwarded-for").and_then(|v| v.split(',').next().map(|s| s.trim().to_owned())))
        .and_then(|v| v.parse().ok())
}

/// "Chrome on Mac" from a user agent string.
pub fn device(agent: Option<&str>) -> String {
    let Some(a) = agent else { return "Unknown device".into() };
    let browser = if a.contains("Edg/") {
        "Edge"
    } else if a.contains("Firefox/") {
        "Firefox"
    } else if a.contains("Chrome/") || a.contains("CriOS/") {
        "Chrome"
    } else if a.contains("Safari/") {
        "Safari"
    } else if a.starts_with("curl/") {
        "curl"
    } else {
        "Browser"
    };
    let os = if a.contains("iPhone") || a.contains("iPad") {
        "iPhone"
    } else if a.contains("Android") {
        "Android"
    } else if a.contains("Mac OS X") || a.contains("Macintosh") {
        "Mac"
    } else if a.contains("Windows") {
        "Windows"
    } else if a.contains("Linux") {
        "Linux"
    } else {
        ""
    };
    if os.is_empty() { browser.to_owned() } else { format!("{browser} on {os}") }
}

/// GET /auth/sessions: the person's own live sessions.
pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let rows = sqlx::query(
        "select id, user_agent, host(ip_address) as ip, method, created_at, coalesce(last_seen_at, created_at) as seen, expires_at
           from auth_sessions
          where user_id = $1 and revoked_at is null and expires_at > now()
          order by coalesce(last_seen_at, created_at) desc
          limit 100",
    )
    .bind(auth.user_id)
    .fetch_all(&state.db)
    .await?;
    let sessions = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.try_get("id")?;
            let agent: Option<String> = r.try_get("user_agent")?;
            Ok(json!({
                "id": id,
                "device": device(agent.as_deref()),
                "ip": r.try_get::<Option<String>, _>("ip")?,
                "method": r.try_get::<Option<String>, _>("method")?,
                "createdAt": r.try_get::<DateTime<Utc>, _>("created_at")?,
                "lastSeenAt": r.try_get::<DateTime<Utc>, _>("seen")?,
                "expiresAt": r.try_get::<DateTime<Utc>, _>("expires_at")?,
                "current": Some(id) == auth.session_id,
            }))
        })
        .collect::<AppResult<Vec<_>>>()?;
    Ok(Json(json!({ "sessions": sessions })))
}

/// DELETE /auth/sessions/{id}: signs out one of the person's sessions.
pub async fn sign_out_one(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    if !revoke(&state, auth.user_id, id).await? {
        return Err(AppError::NotFound("no such session".into()));
    }
    audit::write(&state.db, Audit::person(auth.user_id, "session.revoked").target("session", id, None).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RevokeAll {
    /// Stay signed in here.
    #[serde(default)]
    keep_current: bool,
}

/// POST /auth/sessions/revoke-all: signs the person out everywhere.
pub async fn sign_out_all(State(state): State<AppState>, headers: HeaderMap, body: Option<Json<RevokeAll>>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let keep = body.unwrap_or_default().0.keep_current.then_some(auth.session_id).flatten();
    let n = revoke_all(&state, auth.user_id, keep).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "session.revoked_all").after(json!({ "sessions": n, "keptCurrent": keep.is_some() })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "signedOut": n })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limits_end_idle_and_long_sessions() {
        let now = Utc::now();
        let h = chrono::Duration::hours;
        assert!(within_limits(now, now - h(100), now, None, None));
        assert!(within_limits(now, now - h(2), now - chrono::Duration::minutes(10), Some(15), Some(12)));
        assert!(!within_limits(now, now - h(2), now - chrono::Duration::minutes(20), Some(15), None));
        assert!(!within_limits(now, now - h(13), now, None, Some(12)));
    }

    #[test]
    fn reads_the_client_address_and_device() {
        let mut h = HeaderMap::new();
        h.insert("x-forwarded-for", "203.0.113.7, 10.0.0.1".parse().unwrap());
        assert_eq!(client_ip(&h), Some("203.0.113.7".parse().unwrap()));
        h.insert("cf-connecting-ip", "2001:db8::1".parse().unwrap());
        assert_eq!(client_ip(&h), Some("2001:db8::1".parse().unwrap()));
        assert_eq!(device(Some("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36")), "Chrome on Mac");
        assert_eq!(device(None), "Unknown device");
    }
}

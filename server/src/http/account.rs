//! The signed-in person's own account: profile edits (with a confirmed
//! email change), preferences, finishing setup, exporting everything,
//! deleting all chats, and closing the account with 30 days to change
//! their mind.

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
};
use base64ct::{Base64UrlUnpadded, Encoding};
use chrono::{DateTime, Utc};
use hmac::{Hmac, KeyInit, Mac};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sha2::Sha256;
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    error::{AppError, AppResult},
    perm,
    workspaces::{hash_token, random_token},
};
use crate::{email::templates, state::AppState};

/// The version of the terms people accept now (the terms page's date).
pub const TERMS_VERSION: &str = "2026-12-18";
/// How long a closed account can still be restored.
pub const RESTORE_DAYS: i64 = 30;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/account/onboarded", post(onboarded))
        .route("/account/export", get(export))
        .route("/account/delete", post(delete_account))
        .route("/account/restore/{token}", get(restore_page).post(restore))
        .route("/email-change/{token}", get(email_change_page).post(email_change))
        .route("/preferences", get(get_preferences).put(put_preferences))
}

fn web(state: &AppState) -> String {
    state.config.web_origin.trim_end_matches('/').to_owned()
}
fn api(state: &AppState) -> String {
    state.config.oauth_redirect_base.trim_end_matches('/').to_owned()
}

async fn mail(state: &AppState, email: crate::email::Email) -> AppResult<()> {
    state.mailer.send(&state.db, email).await.map_err(|e| AppError::Internal(e.to_string()))
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

/// The five avatar colours the settings page offers.
pub const AVATAR_COLORS: [&str; 5] = ["sunrise", "rose", "violet", "sky", "mint"];

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProfilePatch {
    #[serde(default, alias = "display_name")]
    display_name: Option<String>,
    #[serde(default, alias = "avatar_color")]
    avatar_color: Option<String>,
    #[serde(default)]
    username: Option<String>,
    #[serde(default)]
    email: Option<String>,
}

/// lowercase letters, digits and single hyphens, 2 to 32 long.
pub fn username_ok(u: &str) -> bool {
    (2..=32).contains(&u.len())
        && u.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !u.starts_with('-')
        && !u.ends_with('-')
        && !u.contains("--")
}

/// PATCH /auth/me: name, avatar colour and username at once; a new email
/// is only stored once its owner confirms it from the link we send there.
pub async fn patch_me(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<ProfilePatch>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let field = |f: &str, m: &str| AppError::Detail(StatusCode::UNPROCESSABLE_ENTITY, "invalid", m.into(), json!({ "field": f }));
    let name = b.display_name.as_deref().map(str::trim);
    if let Some(n) = name {
        if n.is_empty() {
            return Err(field("name", "Add a display name."));
        }
        if n.chars().count() > 80 {
            return Err(field("name", "Keep it under 80 characters."));
        }
    }
    if let Some(c) = &b.avatar_color {
        if !AVATAR_COLORS.contains(&c.as_str()) {
            return Err(field("avatar", "Pick one of the colours."));
        }
    }
    let username = b.username.as_deref().map(|u| u.trim().to_lowercase());
    if let Some(u) = &username {
        if !username_ok(u) {
            return Err(field("username", "Use 2 to 32 lowercase letters, numbers and hyphens."));
        }
    }
    let row = sqlx::query("select email from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    let current: String = row.try_get("email")?;
    let res = sqlx::query(
        "update users set display_name = coalesce($2, display_name), avatar_color = coalesce($3, avatar_color),
                username = coalesce($4, username), updated_at = now() where id = $1",
    )
    .bind(auth.user_id)
    .bind(name)
    .bind(b.avatar_color.as_deref())
    .bind(username.as_deref())
    .execute(&state.db)
    .await;
    match res {
        Err(sqlx::Error::Database(e)) if e.constraint() == Some("users_username_idx") => return Err(field("username", "That username is taken.")),
        r => {
            r?;
        }
    }
    let mut pending = None;
    if let Some(new) = b.email.as_deref().map(|e| e.trim().to_lowercase()).filter(|e| *e != current) {
        if !super::limit::email_ok(&new) {
            return Err(field("email", "Enter a valid email address."));
        }
        super::limit::check(&[(&format!("email-change:{}", auth.user_id), 5, std::time::Duration::from_secs(3600))])?;
        let taken: bool = sqlx::query_scalar("select exists (select 1 from users where email = $1)").bind(&new).fetch_one(&state.db).await?;
        if taken {
            return Err(field("email", "Another account already uses that address."));
        }
        let token = random_token()?;
        sqlx::query("insert into email_changes (id, user_id, new_email, token_hash, expires_at) values ($1, $2, $3, $4, now() + interval '24 hours')")
            .bind(Uuid::now_v7())
            .bind(auth.user_id)
            .bind(&new)
            .bind(hash_token(&token))
            .execute(&state.db)
            .await?;
        let link = format!("{}/email-change/{token}", api(&state));
        mail(&state, templates::simple("email_change", &new, "Confirm your new email address".into(), &[format!("Press the button to use {new} for your account. The link works for 24 hours."), format!("Until then we keep using {current}.")], ("Confirm this address", &link), None)).await?;
        mail(&state, templates::simple("email_change_notice", &current, "Someone asked to change your email".into(), &[format!("A change to {new} was asked for from your account. Nothing changes unless it's confirmed from that address."), "If this wasn't you, change your password and sign out of other devices in Settings.".into()], ("Open settings", &format!("{}/settings?section=account", web(&state))), None)).await?;
        pending = Some(new);
    }
    audit::write(&state.db, Audit::person(auth.user_id, "account.updated").after(json!({ "name": name.is_some(), "avatar": b.avatar_color.is_some(), "username": username.is_some(), "emailPending": pending.is_some() })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "pendingEmail": pending })))
}

/// A small page of our own, for links in emails.
fn page(status: StatusCode, title: &str, text: &str, button: Option<&str>) -> Response {
    let esc = |s: &str| html_escape::encode_text(s).into_owned();
    let form = button.map(|b| format!("<form method=\"post\"><button type=\"submit\">{}</button></form>", esc(b))).unwrap_or_default();
    let html = format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"robots\" content=\"noindex\"><title>{t}</title>\
<style>body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f2ef;font:15px/1.6 ui-sans-serif,system-ui,-apple-system,sans-serif;color:#14141a}}main{{max-width:420px;margin:24px;padding:32px;background:#fff;border:1px solid #ebe9e6;border-radius:18px}}h1{{font-size:22px;margin:0 0 8px;letter-spacing:-.02em}}p{{color:#55565f;margin:0 0 18px}}button,a.b{{font:inherit;font-weight:500;padding:10px 18px;border-radius:999px;border:0;background:#14141a;color:#fff;cursor:pointer;text-decoration:none;display:inline-block}}</style></head>\
<body><main><h1>{t}</h1><p>{x}</p>{form}</main></body></html>",
        t = esc(title),
        x = esc(text),
    );
    let mut res = (status, Html(html)).into_response();
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

async fn change_for(state: &AppState, token: &str) -> AppResult<Option<(Uuid, Uuid, String)>> {
    let r = sqlx::query("select id, user_id, new_email from email_changes where token_hash = $1 and used_at is null and expires_at > now()")
        .bind(hash_token(token))
        .fetch_optional(&state.db)
        .await?;
    r.map(|r| Ok((r.try_get("id")?, r.try_get("user_id")?, r.try_get("new_email")?))).transpose()
}

/// GET /email-change/{token}: asks first, so a mail scanner changes nothing.
async fn email_change_page(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<Response> {
    Ok(match change_for(&state, &token).await? {
        Some((_, _, new)) => page(StatusCode::OK, "Use this address?", &format!("Your account will use {new} from now on."), Some("Confirm")),
        None => page(StatusCode::NOT_FOUND, "This link has expired", "Email change links work once, for 24 hours. Ask again in Settings.", None),
    })
}

async fn email_change(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<Response> {
    let Some((id, user, new)) = change_for(&state, &token).await? else {
        return Ok(page(StatusCode::NOT_FOUND, "This link has expired", "Email change links work once, for 24 hours. Ask again in Settings.", None));
    };
    let mut tx = state.db.begin().await?;
    sqlx::query("update email_changes set used_at = now() where id = $1").bind(id).execute(&mut *tx).await?;
    let res = sqlx::query("update users set email = $2, email_verified_at = now(), updated_at = now() where id = $1").bind(user).bind(&new).execute(&mut *tx).await;
    if let Err(sqlx::Error::Database(e)) = &res {
        if e.constraint() == Some("users_email_key") {
            return Ok(page(StatusCode::CONFLICT, "That address is taken", "Another account started using it in the meantime.", None));
        }
    }
    res?;
    tx.commit().await?;
    audit::write(&state.db, Audit::person(user, "account.email_changed").after(json!({ "email": new }))).await?;
    Ok(page(StatusCode::OK, "Email changed", &format!("Your account now uses {new}. Sign in with it from now on."), None))
}

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------

const PREF_KEYS: [&str; 7] = ["defaultEffort", "timeZone", "sendWithEnter", "notifications", "quietHours", "cookieChoices", "usageAlerts"];

/// Checks one preference value; returns it cleaned.
pub fn clean_pref(key: &str, v: &Value) -> Result<Value, String> {
    match key {
        "defaultEffort" => match v.as_str() {
            Some(m @ ("auto" | "fast" | "deep")) => Ok(json!(m)),
            _ => Err("defaultEffort is auto, fast or deep".into()),
        },
        "timeZone" => match v.as_str() {
            Some(z) if z.len() <= 64 && !z.is_empty() && z.chars().all(|c| c.is_ascii_alphanumeric() || "/_+-".contains(c)) => Ok(json!(z)),
            _ => Err("timeZone is a zone name like Asia/Kolkata".into()),
        },
        "sendWithEnter" => v.as_bool().map(Value::Bool).ok_or_else(|| "sendWithEnter is true or false".into()),
        "notifications" => {
            // { "<event>": { "email": bool, "phone": bool, "app": bool } }
            let m = v.as_object().ok_or("notifications is an object")?;
            if m.len() > 20 {
                return Err("too many notification events".into());
            }
            let mut out = Map::new();
            for (event, chans) in m {
                if event.len() > 40 {
                    return Err("unknown notification event".into());
                }
                let c = chans.as_object().ok_or("each event has email, phone and app")?;
                let mut o = Map::new();
                for ch in ["email", "phone", "app"] {
                    if let Some(b) = c.get(ch) {
                        o.insert(ch.into(), Value::Bool(b.as_bool().ok_or("channels are true or false")?));
                    }
                }
                out.insert(event.clone(), Value::Object(o));
            }
            Ok(Value::Object(out))
        }
        "quietHours" => {
            let m = v.as_object().ok_or("quietHours is an object")?;
            let hhmm = |s: Option<&Value>| s.and_then(Value::as_str).filter(|s| s.len() == 5 && chrono::NaiveTime::parse_from_str(s, "%H:%M").is_ok()).map(str::to_owned);
            Ok(json!({
                "on": m.get("on").and_then(Value::as_bool).unwrap_or(false),
                "from": hhmm(m.get("from")).unwrap_or_else(|| "22:00".into()),
                "to": hhmm(m.get("to")).unwrap_or_else(|| "07:00".into()),
                "urgent": m.get("urgent").and_then(Value::as_bool).unwrap_or(true),
            }))
        }
        "cookieChoices" => {
            let m = v.as_object().ok_or("cookieChoices is an object")?;
            Ok(json!({ "prefs": m.get("prefs").and_then(Value::as_bool).unwrap_or(true), "analytics": m.get("analytics").and_then(Value::as_bool).unwrap_or(false) }))
        }
        "usageAlerts" => v.as_bool().map(Value::Bool).ok_or_else(|| "usageAlerts is true or false".into()),
        _ => Err(format!("unknown preference {key}")),
    }
}

/// The person's preferences, with defaults for what they never set.
pub async fn preferences(db: &sqlx::PgPool, user: Uuid) -> sqlx::Result<Value> {
    let saved: Option<Value> = sqlx::query_scalar("select value from user_preferences where user_id = $1 and key = 'settings'").bind(user).fetch_optional(db).await?;
    let mut out = json!({ "defaultEffort": "auto", "timeZone": null, "sendWithEnter": true, "notifications": {}, "quietHours": { "on": false, "from": "22:00", "to": "07:00", "urgent": true }, "cookieChoices": { "prefs": true, "analytics": false }, "usageAlerts": true });
    if let (Some(Value::Object(s)), Some(o)) = (saved, out.as_object_mut()) {
        for (k, v) in s {
            if PREF_KEYS.contains(&k.as_str()) {
                o.insert(k, v);
            }
        }
    }
    Ok(out)
}

/// GET /preferences
pub async fn get_preferences(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    Ok(Json(preferences(&state.db, auth.user_id).await?))
}

/// PUT /preferences: only the keys sent change.
pub async fn put_preferences(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<Map<String, Value>>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let mut clean = Map::new();
    for (k, v) in &b {
        clean.insert(k.clone(), clean_pref(k, v).map_err(AppError::BadRequest)?);
    }
    sqlx::query(
        "insert into user_preferences (id, user_id, key, value) values ($1, $2, 'settings', $3)
         on conflict (user_id, key) do update set value = user_preferences.value || excluded.value, updated_at = now()",
    )
    .bind(Uuid::now_v7())
    .bind(auth.user_id)
    .bind(Value::Object(clean))
    .execute(&state.db)
    .await?;
    Ok(Json(preferences(&state.db, auth.user_id).await?))
}

// ---------------------------------------------------------------------------
// Setup, export, deleting
// ---------------------------------------------------------------------------

/// POST /account/onboarded: setup finished or skipped; new-user routing
/// stops sending them there.
pub async fn onboarded(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    sqlx::query("update users set onboarded_at = coalesce(onboarded_at, now()) where id = $1").bind(auth.user_id).execute(&state.db).await?;
    Ok(Json(json!({ "ok": true })))
}

/// GET /account/export: everything the account holds, as one JSON file.
/// Keys, token hashes and passwords are never in it.
pub async fn export(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Response> {
    let auth = perm::authed(&state, &headers).await?;
    super::limit::check(&[(&format!("export:{}", auth.user_id), 5, std::time::Duration::from_secs(3600))])?;
    let db = &state.db;
    let u = auth.user_id;
    let profile = sqlx::query("select id, email, display_name, username, avatar_color, created_at, email_verified_at, terms_version, terms_accepted_at from users where id = $1").bind(u).fetch_one(db).await?;
    let convs = sqlx::query("select id, title, repo, branch, workspace_id, created_at, updated_at from conversations where user_id = $1 order by created_at").bind(u).fetch_all(db).await?;
    let ids: Vec<Uuid> = convs.iter().filter_map(|r| r.try_get("id").ok()).collect();
    let msgs = sqlx::query("select conversation_id, role, content, parts, created_at from messages where conversation_id = any($1) order by created_at").bind(&ids).fetch_all(db).await?;
    let runs = sqlx::query("select conversation_id, status, reasoning_level, started_at, completed_at, last_error, created_at from runs where conversation_id = any($1) order by created_at").bind(&ids).fetch_all(db).await?;
    let files = sqlx::query("select conversation_id, original_filename, created_at from conversation_files where conversation_id = any($1)").bind(&ids).fetch_all(db).await.unwrap_or_default();
    let memberships = sqlx::query("select w.name, w.kind, m.role, m.joined_at from workspace_members m join workspaces w on w.id = m.workspace_id where m.user_id = $1").bind(u).fetch_all(db).await?;
    let providers = sqlx::query("select provider, default_model, base_url, created_at from provider_profiles where user_id = $1").bind(u).fetch_all(db).await.unwrap_or_default();
    let sessions = sqlx::query("select user_agent, created_at, last_seen_at, revoked_at from auth_sessions where user_id = $1 order by created_at desc limit 200").bind(u).fetch_all(db).await.unwrap_or_default();

    let t = |r: &sqlx::postgres::PgRow, c: &str| r.try_get::<Option<DateTime<Utc>>, _>(c).ok().flatten();
    let s = |r: &sqlx::postgres::PgRow, c: &str| r.try_get::<Option<String>, _>(c).ok().flatten();
    let by_conv = |rows: &[sqlx::postgres::PgRow], id: Uuid, f: &dyn Fn(&sqlx::postgres::PgRow) -> Value| -> Vec<Value> {
        rows.iter().filter(|r| r.try_get::<Uuid, _>("conversation_id").map(|c| c == id).unwrap_or(false)).map(f).collect()
    };
    let chats: Vec<Value> = convs
        .iter()
        .map(|c| {
            let id: Uuid = c.try_get("id").unwrap_or_default();
            json!({
                "id": id, "title": s(c, "title"), "repo": s(c, "repo"), "branch": s(c, "branch"), "createdAt": t(c, "created_at"), "updatedAt": t(c, "updated_at"),
                "messages": by_conv(&msgs, id, &|m| json!({ "role": s(m, "role"), "content": s(m, "content"), "parts": m.try_get::<Value, _>("parts").unwrap_or(Value::Null), "at": t(m, "created_at") })),
                "runs": by_conv(&runs, id, &|r| json!({ "status": s(r, "status"), "effort": s(r, "reasoning_level"), "startedAt": t(r, "started_at"), "completedAt": t(r, "completed_at"), "error": s(r, "last_error") })),
                "files": by_conv(&files, id, &|f| json!({ "name": s(f, "original_filename"), "at": t(f, "created_at") })),
            })
        })
        .collect();
    let body = json!({
        "exportedAt": Utc::now(),
        "account": {
            "id": u, "email": s(&profile, "email"), "name": s(&profile, "display_name"), "username": s(&profile, "username"), "avatarColor": s(&profile, "avatar_color"),
            "createdAt": t(&profile, "created_at"), "emailVerifiedAt": t(&profile, "email_verified_at"), "termsVersion": s(&profile, "terms_version"), "termsAcceptedAt": t(&profile, "terms_accepted_at"),
        },
        "preferences": preferences(db, u).await?,
        "workspaces": memberships.iter().map(|m| json!({ "name": s(m, "name"), "kind": s(m, "kind"), "role": s(m, "role"), "joinedAt": t(m, "joined_at") })).collect::<Vec<_>>(),
        "modelProviders": providers.iter().map(|p| json!({ "provider": s(p, "provider"), "defaultModel": s(p, "default_model"), "baseUrl": s(p, "base_url"), "addedAt": t(p, "created_at"), "key": "not included" })).collect::<Vec<_>>(),
        "sessions": sessions.iter().map(|x| json!({ "device": super::session::device(s(x, "user_agent").as_deref()), "at": t(x, "created_at"), "lastSeen": t(x, "last_seen_at"), "endedAt": t(x, "revoked_at") })).collect::<Vec<_>>(),
        "chats": chats,
    });
    audit::write(&state.db, Audit::person(u, "account.exported").after(json!({ "chats": ids.len() })).req(&headers)).await?;
    let name = format!("attachment; filename=\"lovecode-export-{}.json\"", Utc::now().format("%Y-%m-%d"));
    let mut res = Json(body).into_response();
    if let Ok(v) = HeaderValue::from_str(&name) {
        res.headers_mut().insert(header::CONTENT_DISPOSITION, v);
    }
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(res)
}

/// DELETE /agent/conversations: every chat in the person's own workspace.
/// Team tasks belong to their team and stay.
pub async fn delete_all_chats(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let running: Vec<Uuid> = sqlx::query_scalar(
        "select r.id from runs r join conversations c on c.id = r.conversation_id left join workspaces w on w.id = c.workspace_id
          where c.user_id = $1 and (w.id is null or w.kind = 'personal') and r.status in ('queued', 'running', 'paused')",
    )
    .bind(auth.user_id)
    .fetch_all(&state.db)
    .await?;
    for id in &running {
        if let Some(h) = state.agents.get(id) {
            h.cancel();
        }
        state.agents.remove(id);
    }
    let n = sqlx::query(
        "delete from conversations c where c.user_id = $1
            and (c.workspace_id is null or exists (select 1 from workspaces w where w.id = c.workspace_id and w.kind = 'personal'))",
    )
    .bind(auth.user_id)
    .execute(&state.db)
    .await?
    .rows_affected();
    audit::write(&state.db, Audit::person(auth.user_id, "task.deleted_all").after(json!({ "count": n })).req(&headers)).await?;
    Ok(Json(json!({ "deleted": n })))
}

fn restore_token(secret: &str, user: Uuid, at: DateTime<Utc>) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(format!("restore:{user}:{}", at.timestamp()).as_bytes());
    format!("{}.{}", user.simple(), Base64UrlUnpadded::encode_string(&mac.finalize().into_bytes()[..24]))
}

#[derive(Deserialize)]
pub struct DeleteBody {
    /// The account's password, when it has one.
    #[serde(default)]
    password: Option<String>,
    /// Otherwise its email, typed again.
    #[serde(default)]
    email: Option<String>,
}

/// POST /account/delete: closes the account. Everything stays for 30 days
/// and comes back from the link we email; after that it's deleted for good.
/// Someone who owns a team workspace with other people hands it over first.
pub async fn delete_account(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<DeleteBody>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let r = sqlx::query("select email, password_hash from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    let email: String = r.try_get("email")?;
    let hash: Option<String> = r.try_get("password_hash")?;
    let confirmed = match (&hash, &b.password, &b.email) {
        (Some(h), Some(p), _) => argon2::PasswordVerifier::verify_password(&argon2::Argon2::default(), p.as_bytes(), h.as_str()).is_ok(),
        (None, _, Some(e)) => e.trim().eq_ignore_ascii_case(&email),
        _ => false,
    };
    if !confirmed {
        let m = if hash.is_some() { "Enter your password to close the account." } else { "Type your email address to close the account." };
        return Err(AppError::Detail(StatusCode::FORBIDDEN, "confirm", m.into(), json!({ "needs": if hash.is_some() { "password" } else { "email" } })));
    }
    let owned: Option<String> = sqlx::query_scalar(
        "select w.name from workspace_members m join workspaces w on w.id = m.workspace_id
          where m.user_id = $1 and m.role = 'owner' and w.kind = 'team'
            and exists (select 1 from workspace_members o where o.workspace_id = w.id and o.user_id <> $1 and o.status = 'active')
          limit 1",
    )
    .bind(auth.user_id)
    .fetch_optional(&state.db)
    .await?;
    if let Some(ws) = owned {
        return Err(AppError::Detail(StatusCode::CONFLICT, "owner", format!("Make someone else the owner of {ws} first."), json!({ "workspace": ws })));
    }
    let at: DateTime<Utc> = sqlx::query_scalar(
        "update users set deletion_scheduled_at = now() + make_interval(days => $2), updated_at = now()
          where id = $1 returning deletion_scheduled_at",
    )
    .bind(auth.user_id)
    .bind(RESTORE_DAYS as i32)
    .fetch_one(&state.db)
    .await?;
    super::session::revoke_all(&state, auth.user_id, None).await?;
    let day = at.format("%-d %B %Y").to_string();
    let link = format!("{}/account/restore/{}", api(&state), restore_token(&state.config.jwt_secret, auth.user_id, at));
    mail(&state, templates::simple("account_deleted", &email, "Your account is closed".into(), &[format!("We closed your account and signed you out everywhere. Your chats, settings and keys stay until {day}, then they're deleted for good."), "Changed your mind? Restore it before then with the button below.".into()], ("Restore my account", &link), None)).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "account.deletion_scheduled").after(json!({ "deleteOn": at })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "deleteOn": at })))
}

async fn restorable(state: &AppState, token: &str) -> AppResult<Option<(Uuid, DateTime<Utc>)>> {
    let Some((id, _)) = token.split_once('.') else { return Ok(None) };
    let Ok(user) = Uuid::parse_str(id) else { return Ok(None) };
    let at: Option<DateTime<Utc>> = sqlx::query_scalar("select deletion_scheduled_at from users where id = $1 and deletion_scheduled_at > now()").bind(user).fetch_optional(&state.db).await?.flatten();
    Ok(at.filter(|at| same(&restore_token(&state.config.jwt_secret, user, *at), token)).map(|at| (user, at)))
}

/// Compares two secrets in time that doesn't depend on where they differ.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

/// GET /account/restore/{token}: asks first.
async fn restore_page(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<Response> {
    Ok(match restorable(&state, &token).await? {
        Some((_, at)) => page(StatusCode::OK, "Restore your account?", &format!("It's set to be deleted on {}. Restoring brings everything back as it was.", at.format("%-d %B %Y")), Some("Restore my account")),
        None => page(StatusCode::NOT_FOUND, "This link doesn't work", "The account was restored already, or the 30 days have passed.", None),
    })
}

async fn restore(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<Response> {
    let Some((user, _)) = restorable(&state, &token).await? else {
        return Ok(page(StatusCode::NOT_FOUND, "This link doesn't work", "The account was restored already, or the 30 days have passed.", None));
    };
    sqlx::query("update users set deletion_scheduled_at = null, updated_at = now() where id = $1").bind(user).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(user, "account.restored")).await?;
    Ok(page(StatusCode::OK, "Your account is back", &format!("Everything is as you left it. Sign in at {} to carry on.", web(&state)), None))
}

/// Deletes accounts whose 30 days have passed, every hour.
pub fn spawn_jobs(db: sqlx::PgPool) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(3600));
        loop {
            tick.tick().await;
            if let Err(err) = purge(&db).await {
                tracing::warn!("could not delete closed accounts: {err}");
            }
        }
    });
}

pub async fn purge(db: &sqlx::PgPool) -> sqlx::Result<u64> {
    let mut tx = db.begin().await?;
    let ids: Vec<Uuid> = sqlx::query_scalar("select id from users where deletion_scheduled_at < now() limit 500 for update skip locked").fetch_all(&mut *tx).await?;
    if ids.is_empty() {
        return Ok(0);
    }
    sqlx::query("delete from workspaces where kind = 'personal' and created_by = any($1)").bind(&ids).execute(&mut *tx).await?;
    let n = sqlx::query("delete from users where id = any($1)").bind(&ids).execute(&mut *tx).await?.rows_affected();
    tx.commit().await?;
    tracing::info!(deleted = n, "deleted accounts closed more than 30 days ago");
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn usernames_and_preferences() {
        assert!(username_ok("akash"));
        assert!(username_ok("a-k"));
        assert!(!username_ok("-akash"));
        assert!(!username_ok("Akash"));
        assert!(!username_ok("a--b"));
        assert!(!username_ok("a"));
        assert_eq!(clean_pref("defaultEffort", &json!("deep")).unwrap(), json!("deep"));
        assert!(clean_pref("defaultEffort", &json!("high")).is_err());
        assert!(clean_pref("timeZone", &json!("Asia/Kolkata")).is_ok());
        assert!(clean_pref("timeZone", &json!("<script>")).is_err());
        assert!(clean_pref("nope", &json!(1)).is_err());
        let q = clean_pref("quietHours", &json!({ "on": true, "from": "21:00", "to": "bad" })).unwrap();
        assert_eq!(q["to"], "07:00");
        assert_eq!(q["from"], "21:00");
        let n = clean_pref("notifications", &json!({ "review": { "email": true, "phone": false, "x": 1 } })).unwrap();
        assert_eq!(n, json!({ "review": { "email": true, "phone": false } }));
    }

    #[test]
    fn restore_tokens_bind_user_and_time() {
        let u = Uuid::now_v7();
        let at = Utc::now();
        assert_eq!(restore_token("s", u, at), restore_token("s", u, at));
        assert_ne!(restore_token("s", u, at), restore_token("s", u, at + chrono::Duration::seconds(5)));
        assert!(restore_token("s", u, at).starts_with(&u.simple().to_string()));
    }
}

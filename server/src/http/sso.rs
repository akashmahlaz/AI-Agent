//! Single sign-on (sso.html → /admin/sso): email domains verified by a DNS
//! TXT record, and each workspace's own OpenID Connect or SAML sign-in (the
//! latter's own steps are in sso_saml.rs).
//!
//! A domain is verified when its `_lovecode-challenge` TXT record holds the
//! workspace's value. We ask eight public resolvers directly over DNS
//! (RFC 1035, UDP port 53), the eight the design names; if none of them
//! can be reached from the server we ask Google's and Cloudflare's DNS
//! over HTTPS instead. A job re-checks unverified domains every 5 minutes
//! for a week, and the admin who added one gets an email once it's verified.
//!
//! OpenID Connect: the issuer's discovery document gives the endpoints;
//! sign-in uses the authorization code flow with PKCE and a single-use
//! state, then the userinfo endpoint (over TLS, with the access token) for
//! the claims. A test sign-in shows the admin the claims instead of
//! signing in. Real sign-in is for people whose email is on one of the
//! workspace's verified domains and who are members (or invited).

use std::{
    net::{IpAddr, SocketAddr},
    time::Duration,
};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::Redirect,
    routing::{delete, get, post},
};
use chrono::{DateTime, Utc};
use oauth2::{AuthUrl, AuthorizationCode, ClientId, ClientSecret, CsrfToken, PkceCodeChallenge, PkceCodeVerifier, RedirectUrl, Scope, TokenResponse, TokenUrl, basic::BasicClient};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Perm},
    sso_saml,
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
    tools::crypto,
};

pub const CHALLENGE: &str = "_lovecode-challenge";

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/sso", get(overview).put(save_connection))
        .route("/workspaces/{id}/sso/test", post(start_test))
        .route("/workspaces/{id}/sso/enable", post(enable))
        .route("/workspaces/{id}/domains", post(add_domain))
        .route("/workspaces/{id}/domains/{did}", delete(remove_domain))
        .route("/workspaces/{id}/domains/{did}/check", post(check_domain))
        .route("/sso/{slug}/oidc/start", get(start))
        .route("/sso/{slug}/oidc/callback", get(callback))
        .route("/sso/{slug}/saml/start", get(start))
        .route("/sso/{slug}/saml/metadata", get(sso_saml::metadata))
        .route("/sso/{slug}/saml/acs", post(sso_saml::acs))
}

pub(super) fn said(status: StatusCode, code: &'static str, message: impl Into<String>) -> AppError {
    AppError::Detail(status, code, message.into(), json!({}))
}

async fn admin(state: &AppState, headers: &HeaderMap, ws: Uuid, change: bool) -> AppResult<perm::Member> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require_admin()?;
    if change {
        m.require(Perm::PolicySso)?;
        if m.kind != perm::Kind::Team {
            return Err(AppError::BadRequest("Single sign-on belongs to team workspaces.".into()));
        }
    }
    Ok(m)
}

fn callback_url(state: &AppState, slug: &str) -> String {
    format!("{}/sso/{slug}/oidc/callback", state.config.oauth_redirect_base.trim_end_matches('/'))
}

// ---------------------------------------------------------------------------
// DNS: asking resolvers for a TXT record
// ---------------------------------------------------------------------------

/// The resolvers the design names: (label, address).
pub const RESOLVERS: [(&str, &str); 8] = [
    ("Mumbai", "1.1.1.1"),
    ("Singapore", "8.8.8.8"),
    ("Frankfurt", "9.9.9.9"),
    ("London", "1.0.0.1"),
    ("Virginia", "8.8.4.4"),
    ("São Paulo", "208.67.222.222"),
    ("Tokyo", "149.112.112.112"),
    ("Sydney", "64.6.64.6"),
];

/// A TXT query for `name` (RFC 1035 4.1), recursion desired.
pub fn txt_query(id: u16, name: &str) -> Option<Vec<u8>> {
    let mut q = Vec::with_capacity(name.len() + 18);
    q.extend_from_slice(&id.to_be_bytes());
    q.extend_from_slice(&[0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0]);
    for label in name.trim_end_matches('.').split('.') {
        if label.is_empty() || label.len() > 63 {
            return None;
        }
        q.push(label.len() as u8);
        q.extend_from_slice(label.as_bytes());
    }
    q.push(0);
    q.extend_from_slice(&[0, 16, 0, 1]);
    Some(q)
}

/// Skips a (possibly compressed) name; gives back the offset after it.
fn skip_name(b: &[u8], mut i: usize) -> Option<usize> {
    loop {
        let len = *b.get(i)? as usize;
        if len == 0 {
            return Some(i + 1);
        }
        if len & 0xc0 == 0xc0 {
            return Some(i + 2);
        }
        i += len + 1;
    }
}

/// The TXT strings in an answer to query `id`: `None` if the answer is
/// malformed or an error other than "no such name".
pub fn txt_answers(id: u16, b: &[u8]) -> Option<Vec<String>> {
    if b.len() < 12 || u16::from_be_bytes([b[0], b[1]]) != id {
        return None;
    }
    let rcode = b[3] & 0x0f;
    if rcode == 3 {
        return Some(vec![]);
    }
    if rcode != 0 {
        return None;
    }
    let qd = u16::from_be_bytes([b[4], b[5]]) as usize;
    let an = u16::from_be_bytes([b[6], b[7]]) as usize;
    let mut i = 12;
    for _ in 0..qd {
        i = skip_name(b, i)? + 4;
    }
    let mut out = Vec::new();
    for _ in 0..an {
        i = skip_name(b, i)?;
        let t = u16::from_be_bytes([*b.get(i)?, *b.get(i + 1)?]);
        let len = u16::from_be_bytes([*b.get(i + 8)?, *b.get(i + 9)?]) as usize;
        let data = b.get(i + 10..i + 10 + len)?;
        i += 10 + len;
        if t != 16 {
            continue;
        }
        // One or more <length><text> strings, joined.
        let (mut j, mut s) = (0, Vec::new());
        while j < data.len() {
            let l = data[j] as usize;
            s.extend_from_slice(data.get(j + 1..j + 1 + l)?);
            j += 1 + l;
        }
        out.push(String::from_utf8_lossy(&s).into_owned());
    }
    Some(out)
}

/// Asks one resolver over UDP; `None` when it doesn't answer in time.
async fn ask_udp(server: IpAddr, name: &str) -> Option<Vec<String>> {
    let mut idb = [0u8; 2];
    aws_lc_rs::rand::fill(&mut idb).ok()?;
    let id = u16::from_be_bytes(idb);
    let q = txt_query(id, name)?;
    let sock = tokio::net::UdpSocket::bind("0.0.0.0:0").await.ok()?;
    sock.connect(SocketAddr::new(server, 53)).await.ok()?;
    for _ in 0..2 {
        sock.send(&q).await.ok()?;
        let mut buf = [0u8; 1500];
        if let Ok(Ok(n)) = tokio::time::timeout(Duration::from_millis(1500), sock.recv(&mut buf)).await {
            return txt_answers(id, &buf[..n]);
        }
    }
    None
}

/// Google's and Cloudflare's DNS over HTTPS (JSON), when UDP is blocked.
async fn ask_doh(url: &str, name: &str) -> Option<Vec<String>> {
    let v: Value = super::auth::OAUTH_HTTP.get(url).query(&[("name", name), ("type", "TXT")]).header("accept", "application/dns-json").send().await.ok()?.json().await.ok()?;
    match v["Status"].as_i64()? {
        0 | 3 => {}
        _ => return None,
    }
    Some(
        v["Answer"]
            .as_array()
            .map(|a| a.iter().filter(|r| r["type"].as_i64() == Some(16)).filter_map(|r| r["data"].as_str()).map(|d| d.split("\" \"").collect::<String>().trim_matches('"').to_owned()).collect())
            .unwrap_or_default(),
    )
}

/// What each resolver says: "ok" (the value is there), "bad" (another
/// value is), "miss" (no record, or no answer), with the values seen.
pub async fn look(domain: &str, token: &str) -> Vec<Value> {
    let name = format!("{CHALLENGE}.{domain}");
    let answers = futures::future::join_all(RESOLVERS.iter().map(|(_, ip)| ask_udp(ip.parse().expect("resolver address"), &name))).await;
    let answers = if answers.iter().all(Option::is_none) {
        // UDP is blocked here: two resolvers over HTTPS stand in for all.
        let (g, c) = tokio::join!(ask_doh("https://dns.google/resolve", &name), ask_doh("https://cloudflare-dns.com/dns-query", &name));
        RESOLVERS.iter().enumerate().map(|(i, _)| if i % 2 == 0 { g.clone() } else { c.clone() }).collect()
    } else {
        answers
    };
    RESOLVERS
        .iter()
        .zip(answers)
        .map(|((city, ip), a)| {
            let (st, seen) = match a {
                Some(v) if v.iter().any(|x| x.trim() == token) => ("ok", v),
                Some(v) if v.iter().any(|x| x.starts_with("lc-verify=")) => ("bad", v),
                Some(v) => ("miss", v),
                None => ("miss", vec![]),
            };
            json!({ "resolver": city, "ip": ip, "state": st, "values": seen })
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Domains
// ---------------------------------------------------------------------------

fn clean_domain(d: &str) -> AppResult<String> {
    let v = d.trim().to_lowercase();
    let v = v.trim_start_matches("https://").trim_start_matches("http://").trim_start_matches("www.").split('/').next().unwrap_or("").to_owned();
    let ok = v.len() <= 253 && v.contains('.') && v.split('.').all(|l| !l.is_empty() && l.len() <= 63 && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    if !ok {
        return Err(said(StatusCode::BAD_REQUEST, "bad_domain", "That doesn\u{2019}t look like a domain. Try something like kirana.example."));
    }
    if ["gmail", "outlook", "yahoo", "hotmail", "icloud", "proton", "googlemail"].iter().any(|p| v.starts_with(&format!("{p}."))) {
        return Err(said(StatusCode::BAD_REQUEST, "personal", "Personal email domains can\u{2019}t be verified. Use your company\u{2019}s domain."));
    }
    Ok(v)
}

/// POST /workspaces/{id}/domains {domain}: the TXT record to add.
pub async fn add_domain(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<Value>) -> AppResult<Json<Value>> {
    let m = admin(&state, &headers, ws, true).await?;
    let domain = clean_domain(b["domain"].as_str().unwrap_or_default())?;
    let taken: bool = sqlx::query_scalar("select exists (select 1 from workspace_domains where domain = $1 and verified_at is not null and workspace_id <> $2)").bind(&domain).bind(ws).fetch_one(&state.db).await?;
    if taken {
        return Err(said(StatusCode::CONFLICT, "taken", format!("{domain} is already verified by another workspace.")));
    }
    let token = format!("lc-verify={}", super::workspaces::random_token()?.chars().filter(char::is_ascii_alphanumeric).take(20).collect::<String>().to_lowercase());
    let id = Uuid::now_v7();
    let done = sqlx::query("insert into workspace_domains (id, workspace_id, domain, token, created_by) values ($1, $2, $3, $4, $5) on conflict (workspace_id, domain) do nothing")
        .bind(id)
        .bind(ws)
        .bind(&domain)
        .bind(&token)
        .bind(m.user_id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if done == 0 {
        return Err(said(StatusCode::CONFLICT, "exists", format!("{domain} is already on the list.")));
    }
    audit::write(&state.db, Audit::person(m.user_id, "sso.domain_added").workspace(ws).target("domain", id, Some(&domain)).req(&headers)).await?;
    Ok(Json(json!({ "id": id, "domain": domain, "name": format!("{CHALLENGE}.{domain}"), "token": token })))
}

/// Checks one domain now; verifies it when every resolver that answered sees the value.
async fn run_check(state: &AppState, did: Uuid) -> AppResult<Value> {
    let row = sqlx::query("select workspace_id, domain, token, verified_at from workspace_domains where id = $1").bind(did).fetch_one(&state.db).await?;
    let (ws, domain, token): (Uuid, String, String) = (row.try_get("workspace_id")?, row.try_get("domain")?, row.try_get("token")?);
    let results = look(&domain, &token).await;
    let ok = results.iter().filter(|r| r["state"] == "ok").count();
    let verified_now = ok * 2 > results.len() && row.try_get::<Option<DateTime<Utc>>, _>("verified_at")?.is_none();
    let res = sqlx::query(
        "update workspace_domains set last_checked_at = now(), last_result = $2,
                verified_at = case when $3 then coalesce(verified_at, now()) else verified_at end
          where id = $1 returning verified_at",
    )
    .bind(did)
    .bind(Value::Array(results.clone()))
    .bind(verified_now)
    .fetch_one(&state.db)
    .await;
    let verified: Option<DateTime<Utc>> = match res {
        Ok(r) => r.try_get("verified_at")?,
        // Another workspace verified it first.
        Err(sqlx::Error::Database(e)) if e.constraint() == Some("workspace_domains_verified_idx") => return Err(said(StatusCode::CONFLICT, "taken", format!("{domain} is already verified by another workspace."))),
        Err(e) => return Err(e.into()),
    };
    if verified_now {
        audit::write(&state.db, Audit::system("sso.domain_verified").workspace(ws).target("domain", did, Some(&domain))).await?;
        // The admin who added it hears when it's done (the page promises it).
        let to: Option<String> = sqlx::query_scalar("select u.email from workspace_domains d join users u on u.id = d.created_by where d.id = $1").bind(did).fetch_optional(&state.db).await?;
        if let Some(to) = to {
            let link = format!("{}/admin/sso#domains", state.config.web_origin.trim_end_matches('/'));
            let mail = crate::email::simple("sso_domain", &to, format!("{domain} is verified"), &[format!("Every resolver we ask now sees your TXT record, so {domain} belongs to your workspace."), "Next, connect your identity provider.".into()], ("Open single sign-on", &link), Some(ws));
            if let Err(err) = state.mailer.send(&state.db, mail).await {
                tracing::warn!("could not send the domain email: {err}");
            }
        }
    }
    Ok(json!({ "verified": verified.is_some(), "verifiedAt": verified, "seen": ok, "of": results.len(), "resolvers": results }))
}

/// POST /workspaces/{id}/domains/{did}/check
pub async fn check_domain(State(state): State<AppState>, headers: HeaderMap, Path((ws, did)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws, true).await?;
    let mine: bool = sqlx::query_scalar("select exists (select 1 from workspace_domains where id = $1 and workspace_id = $2)").bind(did).bind(ws).fetch_one(&state.db).await?;
    if !mine {
        return Err(AppError::NotFound("no such domain".into()));
    }
    Ok(Json(run_check(&state, did).await?))
}

/// DELETE /workspaces/{id}/domains/{did}: not while people sign in with it
/// through single sign-on.
pub async fn remove_domain(State(state): State<AppState>, headers: HeaderMap, Path((ws, did)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let m = admin(&state, &headers, ws, true).await?;
    let row = sqlx::query("select domain, verified_at is not null as verified from workspace_domains where id = $1 and workspace_id = $2").bind(did).bind(ws).fetch_optional(&state.db).await?.ok_or_else(|| AppError::NotFound("no such domain".into()))?;
    let domain: String = row.try_get("domain")?;
    let on: bool = sqlx::query_scalar("select coalesce((select enabled from sso_connections where workspace_id = $1), false)").bind(ws).fetch_one(&state.db).await?;
    if on && row.try_get::<bool, _>("verified")? {
        let others: i64 = sqlx::query_scalar("select count(*) from workspace_domains where workspace_id = $1 and verified_at is not null and id <> $2").bind(ws).bind(did).fetch_one(&state.db).await?;
        if others == 0 {
            return Err(said(StatusCode::CONFLICT, "in_use", format!("Single sign-on uses {domain}. Turn it off or verify another domain first.")));
        }
    }
    sqlx::query("delete from workspace_domains where id = $1").bind(did).execute(&state.db).await?;
    audit::write(&state.db, Audit::person(m.user_id, "sso.domain_removed").workspace(ws).target("domain", did, Some(&domain)).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------------------
// The connection
// ---------------------------------------------------------------------------

/// GET /workspaces/{id}/sso: domains, the connection (without its secret) and our URLs.
pub async fn overview(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws, false).await?;
    let slug: Option<String> = sqlx::query_scalar("select slug from workspaces where id = $1").bind(ws).fetch_one(&state.db).await?;
    let slug = slug.unwrap_or_else(|| ws.to_string());
    let domains = sqlx::query(
        "select d.id, d.domain, d.token, d.verified_at, d.created_at, d.last_checked_at, d.last_result,
                (select count(*) from workspace_members m join users u on u.id = m.user_id
                  where m.workspace_id = d.workspace_id and m.status = 'active' and split_part(u.email, '@', 2) = d.domain) as people
           from workspace_domains d where d.workspace_id = $1 order by d.created_at",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let conn = sqlx::query("select provider, protocol, issuer, client_id, secret_sealed is not null as secret_set, mapping, enabled, tested_at, test_claims, test_error, updated_at, metadata, metadata_url, metadata_read_at from sso_connections where workspace_id = $1")
        .bind(ws)
        .fetch_optional(&state.db)
        .await?;
    let signins = sqlx::query(
        "select count(*) filter (where outcome = 'success') as ok, count(*) filter (where outcome = 'failure') as bad,
                count(distinct user_id) filter (where outcome = 'success') as people,
                max(created_at) filter (where outcome = 'success') as last,
                (array_agg(after->>'why' order by created_at desc) filter (where outcome = 'failure'))[1] as why,
                (select session_max_hours from workspaces where id = $1) as max_hours
           from audit_logs where workspace_id = $1 and action in ('auth.signed_in', 'sso.sign_in_failed') and created_at > now() - interval '7 days'
            and (action = 'sso.sign_in_failed' or after->>'method' = 'oidc')",
    )
        .bind(ws)
        .fetch_one(&state.db)
        .await?;
    let certificate_until = match &conn {
        Some(c) => c.try_get::<Option<String>, _>("metadata")?.and_then(|m| sso_saml::read(&state, &slug, &m).ok()).and_then(|r| r.until),
        None => None,
    };
    Ok(Json(json!({
        "slug": slug,
        "samlEntityId": sso_saml::entity_id(&state, &slug),
        "samlAcs": sso_saml::acs_url(&state, &slug),
        "redirectUri": callback_url(&state, &slug),
        "signOutUri": format!("{}/login", state.config.web_origin.trim_end_matches('/')),
        "challenge": CHALLENGE,
        "domains": domains.iter().map(|d| Ok(json!({
            "id": d.try_get::<Uuid, _>("id")?, "domain": d.try_get::<String, _>("domain")?, "token": d.try_get::<String, _>("token")?,
            "verifiedAt": d.try_get::<Option<DateTime<Utc>>, _>("verified_at")?, "createdAt": d.try_get::<DateTime<Utc>, _>("created_at")?,
            "lastCheckedAt": d.try_get::<Option<DateTime<Utc>>, _>("last_checked_at")?, "lastResult": d.try_get::<Option<Value>, _>("last_result")?,
            "people": d.try_get::<i64, _>("people")?,
        }))).collect::<AppResult<Vec<_>>>()?,
        "connection": match conn {
            None => Value::Null,
            Some(c) => json!({
                "provider": c.try_get::<String, _>("provider")?, "protocol": c.try_get::<String, _>("protocol")?, "issuer": c.try_get::<String, _>("issuer")?,
                "clientId": c.try_get::<String, _>("client_id")?, "secretSet": c.try_get::<bool, _>("secret_set")?, "mapping": c.try_get::<Value, _>("mapping")?,
                "enabled": c.try_get::<bool, _>("enabled")?, "testedAt": c.try_get::<Option<DateTime<Utc>>, _>("tested_at")?,
                "testClaims": c.try_get::<Option<Value>, _>("test_claims")?, "testError": c.try_get::<Option<String>, _>("test_error")?,
                "updatedAt": c.try_get::<DateTime<Utc>, _>("updated_at")?,
                "metadataUrl": c.try_get::<Option<String>, _>("metadata_url")?, "metadataReadAt": c.try_get::<Option<DateTime<Utc>>, _>("metadata_read_at")?,
                "certificateUntil": certificate_until,
            }),
        },
        "signIns": {
            "ok": signins.try_get::<i64, _>("ok")?, "failed": signins.try_get::<i64, _>("bad")?,
            "people": signins.try_get::<i64, _>("people")?, "last": signins.try_get::<Option<chrono::DateTime<chrono::Utc>>, _>("last")?,
            "why": signins.try_get::<Option<String>, _>("why")?, "maxHours": signins.try_get::<Option<i32>, _>("max_hours")?,
        },
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveConnection {
    #[serde(default)]
    provider: Option<String>,
    #[serde(default)]
    protocol: Option<String>,
    #[serde(default)]
    issuer: String,
    #[serde(default)]
    client_id: String,
    /// Left out: keep the saved one.
    client_secret: Option<String>,
    #[serde(default)]
    mapping: Option<Value>,
    /// SAML: where the provider's metadata is, or the document itself.
    #[serde(default)]
    metadata_url: Option<String>,
    #[serde(default)]
    metadata: Option<String>,
}

/// Only https endpoints (tests also use a local provider).
pub(super) fn secure(u: &str) -> bool {
    u.starts_with("https://") || (cfg!(test) && u.starts_with("http://127.0.0.1:"))
}

/// The issuer's discovery document (OpenID Connect Discovery 1.0).
pub async fn discover(issuer: &str) -> AppResult<(String, String, String)> {
    let url = format!("{}/.well-known/openid-configuration", issuer.trim_end_matches('/'));
    let v: Value = super::auth::OAUTH_HTTP
        .get(&url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| said(StatusCode::BAD_REQUEST, "discovery", format!("We couldn't read {url}. Check the issuer URL.")))?
        .json()
        .await
        .map_err(|_| said(StatusCode::BAD_REQUEST, "discovery", "The issuer's discovery document isn't valid JSON."))?;
    let get = |k: &str| v[k].as_str().filter(|s| secure(s)).map(str::to_owned);
    match (get("authorization_endpoint"), get("token_endpoint"), get("userinfo_endpoint")) {
        (Some(a), Some(t), Some(u)) => Ok((a, t, u)),
        _ => Err(said(StatusCode::BAD_REQUEST, "discovery", "The issuer's discovery document is missing an https authorization, token or userinfo endpoint.")),
    }
}

/// Saves a SAML setup after reading the provider's metadata.
async fn save_saml(state: &AppState, headers: &HeaderMap, m: &perm::Member, ws: Uuid, b: SaveConnection) -> AppResult<Json<Value>> {
    let url = b.metadata_url.as_deref().map(str::trim).filter(|u| !u.is_empty()).map(str::to_owned);
    let slug: String = sqlx::query_scalar("select coalesce(slug, id::text) from workspaces where id = $1").bind(ws).fetch_one(&state.db).await?;
    let xml = match (b.metadata.filter(|x| !x.trim().is_empty()), &url) {
        (Some(x), _) => x,
        (None, Some(u)) => sso_saml::fetch(u).await?,
        // Nothing new: what was read before stays.
        (None, None) => sqlx::query_scalar::<_, String>("select metadata from sso_connections where workspace_id = $1 and protocol = 'saml'")
            .bind(ws)
            .fetch_optional(&state.db)
            .await?
            .ok_or_else(|| said(StatusCode::BAD_REQUEST, "incomplete", "Give the metadata URL, or upload the metadata file."))?,
    };
    let read = sso_saml::read(state, &slug, &xml)?;
    let mapping = b.mapping.filter(Value::is_object).unwrap_or_else(|| json!({}));
    let provider = b.provider.unwrap_or_else(|| "other".into());
    sqlx::query(
        "insert into sso_connections (workspace_id, provider, protocol, issuer, client_id, auth_url, token_url, userinfo_url, mapping, metadata, metadata_url, metadata_read_at)
         values ($1, $2, 'saml', $3, '', $4, '', '', $5, $6, $7, now())
         on conflict (workspace_id) do update set provider = excluded.provider, protocol = 'saml', issuer = excluded.issuer, client_id = '', secret_sealed = null,
              auth_url = excluded.auth_url, token_url = '', userinfo_url = '', mapping = excluded.mapping, metadata = excluded.metadata, metadata_url = excluded.metadata_url,
              metadata_read_at = now(), tested_at = null,
              enabled = sso_connections.enabled and sso_connections.protocol = 'saml' and sso_connections.issuer = excluded.issuer, test_claims = null, test_error = null, updated_at = now()",
    )
    .bind(ws)
    .bind(&provider)
    .bind(&read.issuer)
    .bind(&read.sign_in)
    .bind(&mapping)
    .bind(&xml)
    .bind(&url)
    .execute(&state.db)
    .await?;
    audit::write(&state.db, Audit::person(m.user_id, "sso.connection_saved").workspace(ws).after(json!({ "provider": provider, "protocol": "saml", "issuer": read.issuer })).req(headers)).await?;
    Ok(Json(json!({ "ok": true, "issuer": read.issuer, "certificateUntil": read.until })))
}

/// PUT /workspaces/{id}/sso: saves the setup, after reading the issuer's
/// discovery document or the SAML provider's metadata.
pub async fn save_connection(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<SaveConnection>) -> AppResult<Json<Value>> {
    let m = admin(&state, &headers, ws, true).await?;
    match b.protocol.as_deref() {
        Some("saml") => return save_saml(&state, &headers, &m, ws, b).await,
        None | Some("oidc") => {}
        Some(_) => return Err(said(StatusCode::BAD_REQUEST, "protocol", "The protocol is saml or oidc.")),
    }
    let issuer = b.issuer.trim().trim_end_matches('/').to_owned();
    if !secure(&issuer) || b.client_id.trim().is_empty() {
        return Err(said(StatusCode::BAD_REQUEST, "incomplete", "Fill in the https issuer URL and the client ID."));
    }
    let (auth_url, token_url, userinfo_url) = discover(&issuer).await?;
    let sealed = match b.client_secret.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => Some(crypto::encrypt_token(s).map_err(|e| AppError::Internal(e.to_string()))?),
        None => None,
    };
    let mapping = b.mapping.filter(Value::is_object).unwrap_or_else(|| json!({ "email": "email", "name": "name", "groups": "groups" }));
    let provider = b.provider.unwrap_or_else(|| "other".into());
    // A changed setup needs a new test before it can be turned on.
    sqlx::query(
        "insert into sso_connections (workspace_id, provider, issuer, client_id, secret_sealed, auth_url, token_url, userinfo_url, mapping)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         on conflict (workspace_id) do update set provider = excluded.provider, protocol = 'oidc', issuer = excluded.issuer, client_id = excluded.client_id,
              metadata = null, metadata_url = null, metadata_read_at = null, enabled = sso_connections.enabled and sso_connections.protocol = 'oidc',
              secret_sealed = coalesce(excluded.secret_sealed, sso_connections.secret_sealed), auth_url = excluded.auth_url, token_url = excluded.token_url,
              userinfo_url = excluded.userinfo_url, mapping = excluded.mapping, tested_at = null, test_claims = null, test_error = null, updated_at = now()",
    )
    .bind(ws)
    .bind(&provider)
    .bind(&issuer)
    .bind(b.client_id.trim())
    .bind(sealed)
    .bind(&auth_url)
    .bind(&token_url)
    .bind(&userinfo_url)
    .bind(&mapping)
    .execute(&state.db)
    .await?;
    audit::write(&state.db, Audit::person(m.user_id, "sso.connection_saved").workspace(ws).after(json!({ "provider": provider, "issuer": issuer, "clientId": b.client_id.trim(), "mapping": mapping })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "authorizationEndpoint": auth_url })))
}

pub(super) struct Conn {
    pub ws: Uuid,
    pub slug: String,
    pub saml: bool,
    client_id: String,
    secret: Option<String>,
    auth_url: String,
    token_url: String,
    userinfo_url: String,
    pub mapping: Value,
    enabled: bool,
    pub metadata: Option<String>,
}

async fn conn_by(state: &AppState, ws: Option<Uuid>, slug: Option<&str>) -> AppResult<Conn> {
    let r = sqlx::query(
        "select w.id, coalesce(w.slug, w.id::text) as slug, c.client_id, c.secret_sealed, c.auth_url, c.token_url, c.userinfo_url, c.mapping, c.enabled, c.protocol, c.metadata
           from sso_connections c join workspaces w on w.id = c.workspace_id where ($1::uuid is not null and w.id = $1) or ($2::text is not null and w.slug = $2)",
    )
    .bind(ws)
    .bind(slug)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("single sign-on isn't set up".into()))?;
    let secret = match r.try_get::<Option<String>, _>("secret_sealed")? {
        Some(s) => Some(crypto::decrypt_token(&s).map_err(|e| AppError::Internal(e.to_string()))?),
        None => None,
    };
    Ok(Conn {
        ws: r.try_get("id")?,
        slug: r.try_get("slug")?,
        client_id: r.try_get("client_id")?,
        secret,
        auth_url: r.try_get("auth_url")?,
        token_url: r.try_get("token_url")?,
        userinfo_url: r.try_get("userinfo_url")?,
        mapping: r.try_get("mapping")?,
        enabled: r.try_get("enabled")?,
        saml: r.try_get::<String, _>("protocol")? == "saml",
        metadata: r.try_get("metadata")?,
    })
}

/// The provider's sign-in page for this connection, with a fresh state.
async fn authorize_url(state: &AppState, c: &Conn, test_by: Option<Uuid>) -> AppResult<String> {
    authorize_url_for(state, c, test_by, None).await
}

/// [`authorize_url`], remembering the invite link it started from.
async fn authorize_url_for(state: &AppState, c: &Conn, test_by: Option<Uuid>, invite: Option<&str>) -> AppResult<String> {
    let state_value = super::workspaces::random_token()?;
    let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
    // SAML keeps its request's id where OpenID Connect keeps the verifier:
    // the answer has to name it.
    let saml = if c.saml { Some(sso_saml::request(state, c, &state_value)?) } else { None };
    sqlx::query("insert into sso_states (state_hash, workspace_id, verifier, test_by, expires_at, invite) values ($1, $2, $3, $4, now() + interval '10 minutes', $5)")
        .bind(super::workspaces::hash_token(&state_value))
        .bind(c.ws)
        .bind(saml.as_ref().map_or(verifier.secret().as_str(), |s| s.1.as_str()))
        .bind(test_by)
        .bind(invite)
        .execute(&state.db)
        .await?;
    if let Some((url, _)) = saml {
        return Ok(url);
    }
    let bad = |_| AppError::Internal("the saved endpoints aren't valid URLs".into());
    let mut client = BasicClient::new(ClientId::new(c.client_id.clone()))
        .set_auth_uri(AuthUrl::new(c.auth_url.clone()).map_err(bad)?)
        .set_token_uri(TokenUrl::new(c.token_url.clone()).map_err(bad)?)
        .set_redirect_uri(RedirectUrl::new(callback_url(state, &c.slug)).map_err(bad)?);
    if let Some(s) = &c.secret {
        client = client.set_client_secret(ClientSecret::new(s.clone()));
    }
    let (url, _) = client
        .authorize_url(move || CsrfToken::new(state_value))
        .add_scope(Scope::new("openid".into()))
        .add_scope(Scope::new("email".into()))
        .add_scope(Scope::new("profile".into()))
        .set_pkce_challenge(challenge)
        .url();
    Ok(url.to_string())
}

/// POST /workspaces/{id}/sso/test: the provider's sign-in page for a test
/// round trip; the callback shows the claims instead of signing in.
pub async fn start_test(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let m = admin(&state, &headers, ws, true).await?;
    let c = conn_by(&state, Some(ws), None).await?;
    Ok(Json(json!({ "url": authorize_url(&state, &c, Some(m.user_id)).await? })))
}

#[derive(Deserialize)]
pub struct StartQuery {
    /// The invite link's token, when company sign-in starts from an invite.
    invite: Option<String>,
}

/// GET /sso/{slug}/oidc/start[?invite=]: company sign-in, from the log-in
/// page or an invite (which it comes back to, to join).
pub async fn start(State(state): State<AppState>, Path(slug): Path<String>, Query(q): Query<StartQuery>) -> AppResult<Redirect> {
    let c = conn_by(&state, None, Some(&slug)).await?;
    if !c.enabled {
        return Err(said(StatusCode::NOT_FOUND, "off", "Single sign-on isn't turned on for this workspace."));
    }
    // Only a token-shaped invite for this workspace is carried through.
    let invite = q.invite.filter(|t| t.len() <= 128 && t.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_'));
    let invite = match invite {
        Some(t) => sqlx::query_scalar::<_, String>("select $2::text from workspace_invites where workspace_id = $1 and token_hash = $3")
            .bind(c.ws)
            .bind(&t)
            .bind(super::workspaces::hash_token(&t))
            .fetch_optional(&state.db)
            .await?,
        None => None,
    };
    Ok(Redirect::temporary(&authorize_url_for(&state, &c, None, invite.as_deref()).await?))
}

/// Where a failed sign-in from an invite goes: back to the invite, with
/// what went wrong and a reference that is also in the audit log.
async fn failed_invite(state: &AppState, ws: Uuid, token: &str, why: String) -> Redirect {
    let web = state.config.web_origin.trim_end_matches('/').to_owned();
    let mut b = [0u8; 2];
    let _ = aws_lc_rs::rand::fill(&mut b);
    let reference = format!("sso-{:04x}", u16::from_be_bytes(b));
    let at = chrono::Utc::now();
    audit::write_logged(&state.db, Audit::system("sso.sign_in_failed").workspace(ws).failed().after(json!({ "why": why, "reference": reference, "from": "invite" }))).await;
    let q = url::form_urlencoded::Serializer::new(String::new()).append_pair("sso", "failed").append_pair("why", &why).append_pair("ref", &reference).append_pair("at", &at.to_rfc3339()).finish();
    Redirect::to(&format!("{web}/invite/{token}?{q}"))
}

#[derive(Deserialize)]
pub struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

/// A claim by the mapping's name (dots reach into objects).
pub fn claim<'a>(claims: &'a Value, path: &str) -> Option<&'a Value> {
    path.split('.').try_fold(claims, |v, k| v.get(k)).filter(|v| !v.is_null())
}

/// Where a failed round trip goes: the admin back to the page (the reason
/// saved for it), anyone else to the log-in page (the reason in the log).
async fn failed(state: &AppState, ws: Uuid, test: bool, why: String) -> Redirect {
    let web = state.config.web_origin.trim_end_matches('/').to_owned();
    if test {
        let _ = sqlx::query("update sso_connections set test_error = $2, test_claims = null where workspace_id = $1").bind(ws).bind(&why).execute(&state.db).await;
        return Redirect::to(&format!("{web}/admin/sso?test=failed#connect"));
    }
    audit::write_logged(&state.db, Audit::system("sso.sign_in_failed").workspace(ws).failed().after(json!({ "why": why }))).await;
    Redirect::to(&format!("{web}/login?sso=error"))
}

/// How a round trip with the provider ended.
pub(super) enum Done {
    /// An admin's test: the claims are saved for the page.
    Tested,
    /// Someone signed in: the web app's landing link.
    Session(String),
}

/// A sign-in on its way back.
pub(super) struct Trip {
    pub conn: Conn,
    pub verifier: String,
    pub test_by: Option<Uuid>,
    invite: Option<String>,
}

/// The trip a state value stands for. It is single use: taking it out is the
/// check. None: it is unknown, over, or another connection's.
pub(super) async fn take_state(state: &AppState, value: Option<&str>, slug: &str, protocol: &str) -> AppResult<Option<Trip>> {
    let Some(value) = value else { return Ok(None) };
    let st = sqlx::query("delete from sso_states where state_hash = $1 and expires_at > now() returning workspace_id, verifier, test_by, invite")
        .bind(super::workspaces::hash_token(value))
        .fetch_optional(&state.db)
        .await?;
    let Some(st) = st else { return Ok(None) };
    let conn = conn_by(state, Some(st.try_get("workspace_id")?), None).await?;
    let test_by: Option<Uuid> = st.try_get("test_by")?;
    // Turned off, or set up anew, while someone was away.
    if conn.slug != slug || conn.saml != (protocol == "saml") || (test_by.is_none() && !conn.enabled) {
        return Ok(None);
    }
    Ok(Some(Trip { conn, verifier: st.try_get("verifier")?, test_by, invite: st.try_get("invite")? }))
}

/// Where a finished trip goes.
pub(super) async fn land(state: &AppState, trip: Trip, ended: Result<Done, String>) -> AppResult<Redirect> {
    let web = state.config.web_origin.trim_end_matches('/').to_owned();
    let ws = trip.conn.ws;
    Ok(match (ended, trip.invite) {
        (Ok(Done::Tested), _) => Redirect::to(&format!("{web}/admin/sso?test=ok#connect")),
        // Back to the invite, signed in, where joining finishes.
        (Ok(Done::Session(url)), Some(token)) => Redirect::to(&format!("{url}&next={}", urlencoding::encode(&format!("/invite/{token}?sso=ok")))),
        (Ok(Done::Session(url)), None) => Redirect::to(&url),
        (Err(why), Some(token)) if trip.test_by.is_none() => failed_invite(state, ws, &token, why).await,
        (Err(why), _) => failed(state, ws, trip.test_by.is_some(), why).await,
    })
}

/// GET /sso/{slug}/oidc/callback
pub async fn callback(State(state): State<AppState>, headers: HeaderMap, Path(slug): Path<String>, Query(q): Query<CallbackQuery>) -> AppResult<Redirect> {
    let Some(trip) = take_state(&state, q.state.as_deref(), &slug, "oidc").await? else {
        return Ok(Redirect::to(&format!("{}/login?sso=expired", state.config.web_origin.trim_end_matches('/'))));
    };
    let ended = finish(&state, &headers, &trip.conn, trip.verifier.clone(), q, trip.test_by).await?;
    land(&state, trip, ended).await
}

/// The code exchange, the claims and the checks on them. Err: why the
/// sign-in stopped, in words for the person.
async fn finish(state: &AppState, headers: &HeaderMap, c: &Conn, verifier: String, q: CallbackQuery, test_by: Option<Uuid>) -> AppResult<Result<Done, String>> {
    if let Some(e) = q.error {
        return Ok(Err(format!("The provider said: {e}")));
    }
    let Some(code) = q.code else { return Ok(Err("The provider sent no code.".into())) };
    let bad = |_| AppError::Internal("the saved endpoints aren't valid URLs".into());
    let mut client = BasicClient::new(ClientId::new(c.client_id.clone()))
        .set_auth_uri(AuthUrl::new(c.auth_url.clone()).map_err(bad)?)
        .set_token_uri(TokenUrl::new(c.token_url.clone()).map_err(bad)?)
        .set_redirect_uri(RedirectUrl::new(callback_url(state, &c.slug)).map_err(bad)?);
    if let Some(s) = &c.secret {
        client = client.set_client_secret(ClientSecret::new(s.clone()));
    }
    let token = match client.exchange_code(AuthorizationCode::new(code)).set_pkce_verifier(PkceCodeVerifier::new(verifier)).request_async(&super::auth::oauth_http).await {
        Ok(t) => t,
        Err(e) => return Ok(Err(format!("The code exchange failed: {e}"))),
    };
    let claims: Value = match super::auth::OAUTH_HTTP.get(&c.userinfo_url).bearer_auth(token.access_token().secret()).send().await.and_then(|r| r.error_for_status()) {
        Ok(r) => match r.json().await {
            Ok(v) => v,
            Err(_) => return Ok(Err("The userinfo answer isn't JSON.".into())),
        },
        Err(e) => return Ok(Err(format!("The userinfo request failed: {}", e.without_url()))),
    };
    let field = |k: &str| c.mapping[k].as_str().unwrap_or(k).to_owned();
    let email = claim(&claims, &field("email")).and_then(Value::as_str).map(|s| s.trim().to_lowercase());
    if test_by.is_none() && claims.get("email_verified").and_then(Value::as_bool) == Some(false) {
        return Ok(Err(format!("{} isn't verified at the provider.", email.unwrap_or_default())));
    }
    let name = claim(&claims, &field("name")).and_then(Value::as_str).map(str::to_owned);
    admit(state, headers, c, claims, email, name, test_by).await
}

/// What the provider vouched for, against what this workspace knows: a test
/// saves the claims, a member gets a session. Err: why not.
pub(super) async fn admit(state: &AppState, headers: &HeaderMap, c: &Conn, claims: Value, email: Option<String>, name: Option<String>, test_by: Option<Uuid>) -> AppResult<Result<Done, String>> {
    if let Some(admin_id) = test_by {
        sqlx::query("update sso_connections set tested_at = now(), test_claims = $2, test_error = $3 where workspace_id = $1")
            .bind(c.ws)
            .bind(&claims)
            .bind(email.is_none().then(|| "No email address came back; check what the provider sends.".to_owned()))
            .execute(&state.db)
            .await?;
        audit::write(&state.db, Audit::person(admin_id, "sso.tested").workspace(c.ws).after(json!({ "email": email })).req(headers)).await?;
        return Ok(Ok(Done::Tested));
    }
    let Some(email) = email else { return Ok(Err("No email claim came back.".into())) };
    let domain = email.rsplit('@').next().unwrap_or_default().to_owned();
    let row = sqlx::query(
        "select exists (select 1 from workspace_domains where workspace_id = $1 and domain = $2 and verified_at is not null) as domain_ok,
                exists (select 1 from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and lower(u.email) = $3 and m.status = 'active')
                or exists (select 1 from workspace_invites i where i.workspace_id = $1 and lower(i.email) = $3 and i.status = 'pending') as known",
    )
    .bind(c.ws)
    .bind(&domain)
    .bind(&email)
    .fetch_one(&state.db)
    .await?;
    if !row.try_get::<bool, _>("domain_ok")? {
        return Ok(Err(format!("{domain} isn't one of this workspace's verified domains.")));
    }
    if !row.try_get::<bool, _>("known")? {
        return Ok(Err(format!("{email} isn't a member of this workspace yet.")));
    }
    Ok(Ok(Done::Session(super::auth::sso_session(state, headers, &email, name.as_deref(), c.ws).await?)))
}

/// POST /workspaces/{id}/sso/enable {enabled}: on only after a test that
/// brought back an email, with at least one verified domain.
pub async fn enable(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<Value>) -> AppResult<Json<Value>> {
    let m = admin(&state, &headers, ws, true).await?;
    let on = b["enabled"].as_bool().unwrap_or(false);
    if on {
        let r = sqlx::query(
            "select c.tested_at is not null and c.test_error is null as tested,
                    exists (select 1 from workspace_domains d where d.workspace_id = $1 and d.verified_at is not null) as domain
               from sso_connections c where c.workspace_id = $1",
        )
        .bind(ws)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| said(StatusCode::CONFLICT, "not_set_up", "Set up the connection first."))?;
        if !r.try_get::<bool, _>("domain")? {
            return Err(said(StatusCode::CONFLICT, "no_domain", "Verify a domain first."));
        }
        if !r.try_get::<bool, _>("tested")? {
            return Err(said(StatusCode::CONFLICT, "untested", "Run a test sign-in that succeeds first."));
        }
    }
    let n = sqlx::query("update sso_connections set enabled = $2 where workspace_id = $1").bind(ws).bind(on).execute(&state.db).await?.rows_affected();
    if n == 0 {
        return Err(said(StatusCode::CONFLICT, "not_set_up", "Set up the connection first."));
    }
    audit::write(&state.db, Audit::person(m.user_id, if on { "sso.enabled" } else { "sso.disabled" }).workspace(ws).req(&headers)).await?;
    Ok(Json(json!({ "enabled": on })))
}

/// Re-checks domains still waiting (added in the last week) every 5 minutes.
pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(300));
        loop {
            tick.tick().await;
            let ids: Vec<Uuid> = sqlx::query_scalar("select id from workspace_domains where verified_at is null and created_at > now() - interval '7 days' order by created_at limit 200")
                .fetch_all(&state.db)
                .await
                .unwrap_or_default();
            for id in ids {
                if let Err(err) = run_check(&state, id).await {
                    tracing::debug!("domain re-check: {err}");
                }
            }
            if let Err(err) = sso_saml::refresh(&state).await {
                tracing::warn!("SAML metadata: {err}");
            }
            let _ = sqlx::query("delete from sso_states where expires_at < now()").execute(&state.db).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dns_queries_and_answers_round_trip() {
        let q = txt_query(0x1234, "_lovecode-challenge.kirana.example").unwrap();
        assert_eq!(&q[..4], &[0x12, 0x34, 0x01, 0x00]);
        assert_eq!(&q[q.len() - 4..], &[0, 16, 0, 1]);
        // An answer: the question, then one TXT record (compressed name) in two strings.
        let mut a = q.clone();
        a[2] = 0x81;
        a[3] = 0x80;
        a[7] = 1;
        let text = [&[9u8][..], b"lc-verify", &[4u8][..], b"=abc"].concat();
        a.extend_from_slice(&[0xc0, 0x0c, 0, 16, 0, 1, 0, 0, 0, 60, 0, text.len() as u8]);
        a.extend_from_slice(&text);
        assert_eq!(txt_answers(0x1234, &a), Some(vec!["lc-verify=abc".to_owned()]));
        // No such name: an empty list; another id or an error: nothing.
        let mut nx = q.clone();
        nx[3] = 0x83;
        assert_eq!(txt_answers(0x1234, &nx), Some(vec![]));
        assert_eq!(txt_answers(0x9999, &a), None);
        assert!(txt_query(1, "a..b").is_none());
    }

    #[test]
    fn domains_are_cleaned_and_personal_ones_refused() {
        assert_eq!(clean_domain(" https://www.Kirana.example/team ").unwrap(), "kirana.example");
        assert!(clean_domain("gmail.com").is_err());
        assert!(clean_domain("not a domain").is_err());
    }

    #[test]
    fn claims_follow_the_attribute_map() {
        let c = json!({ "email": "a@b.example", "profile": { "groups": ["eng-payments"] } });
        assert_eq!(claim(&c, "email").and_then(Value::as_str), Some("a@b.example"));
        assert_eq!(claim(&c, "profile.groups").unwrap()[0], "eng-payments");
        assert!(claim(&c, "name").is_none());
    }
}

//! SCIM 2.0 provisioning (RFC 7643 / RFC 7644): the identity provider adds,
//! changes, suspends and removes people, and pushes groups, at
//! `/scim/v2/{slug}`. Authenticated with the workspace's SCIM bearer token
//! (only its hash is stored). Every request writes a line to the sync log the
//! single sign-on page shows, and every change to the audit log.
//!
//! Admin side: `GET /workspaces/{id}/scim` (switch, token, base URL, log,
//! group push), `PUT /workspaces/{id}/scim` (on/off),
//! `POST /workspaces/{id}/scim/token` (a new token, shown once).

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Perm},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

const USER: &str = "urn:ietf:params:scim:schemas:core:2.0:User";
const GROUP: &str = "urn:ietf:params:scim:schemas:core:2.0:Group";
const LIST: &str = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
const ERROR: &str = "urn:ietf:params:scim:api:messages:2.0:Error";

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/scim", get(admin_get).put(admin_set))
        .route("/workspaces/{id}/scim/token", post(admin_token))
        .route("/scim/v2/{slug}/ServiceProviderConfig", get(provider_config))
        .route("/scim/v2/{slug}/ResourceTypes", get(resource_types))
        .route("/scim/v2/{slug}/Users", get(users_list).post(user_create))
        .route("/scim/v2/{slug}/Users/{uid}", get(user_get).put(user_put).patch(user_patch).delete(user_delete))
        .route("/scim/v2/{slug}/Groups", get(groups_list).post(group_create))
        .route("/scim/v2/{slug}/Groups/{gid}", get(group_get).put(group_put).patch(group_patch).delete(group_delete))
}

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

/// A SCIM response: `application/scim+json` with a status.
fn scim(status: StatusCode, body: Value) -> Response {
    (status, [(header::CONTENT_TYPE, "application/scim+json")], body.to_string()).into_response()
}

/// A SCIM error (RFC 7644 §3.12).
struct ScimErr(StatusCode, String);
impl IntoResponse for ScimErr {
    fn into_response(self) -> Response {
        scim(self.0, json!({ "schemas": [ERROR], "status": self.0.as_u16().to_string(), "detail": self.1 }))
    }
}
impl From<AppError> for ScimErr {
    fn from(e: AppError) -> Self {
        tracing::warn!(error = %e, "scim request failed");
        ScimErr(StatusCode::INTERNAL_SERVER_ERROR, "Something went wrong on our side. Try again.".into())
    }
}
impl From<sqlx::Error> for ScimErr {
    fn from(e: sqlx::Error) -> Self {
        AppError::from(e).into()
    }
}
type ScimResult = Result<Response, ScimErr>;
fn bad(m: impl Into<String>) -> ScimErr {
    ScimErr(StatusCode::BAD_REQUEST, m.into())
}
fn missing(what: &str) -> ScimErr {
    ScimErr(StatusCode::NOT_FOUND, format!("No such {what} in this workspace."))
}

// ---------------------------------------------------------------------------
// The caller: the workspace whose token this is
// ---------------------------------------------------------------------------

struct Caller {
    ws: Uuid,
    base: String,
}

async fn caller(state: &AppState, headers: &HeaderMap, slug: &str) -> Result<Caller, ScimErr> {
    let bearer = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .ok_or_else(|| ScimErr(StatusCode::UNAUTHORIZED, "Send the workspace's SCIM token as a bearer token.".into()))?;
    let row = sqlx::query(
        "update scim_tokens t set last_used_at = now() from workspaces w
          where t.token_hash = $1 and w.id = t.workspace_id
          returning w.id, w.slug, w.scim_enabled",
    )
    .bind(super::workspaces::hash_token(bearer))
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| ScimErr(StatusCode::UNAUTHORIZED, "The token was rejected. It may have been replaced; generate a new one and paste it into your identity provider.".into()))?;
    let ws: Uuid = row.try_get("id")?;
    if row.try_get::<Option<String>, _>("slug")?.as_deref() != Some(slug) {
        return Err(ScimErr(StatusCode::UNAUTHORIZED, "This token belongs to another workspace's address.".into()));
    }
    if !row.try_get::<bool, _>("scim_enabled")? {
        log(state, ws, "problem", "Refused a request", "SCIM is off for this workspace. Turn it on in Single sign-on.", "").await;
        return Err(ScimErr(StatusCode::FORBIDDEN, "SCIM is off for this workspace.".into()));
    }
    Ok(Caller { ws, base: base_url(state, slug) })
}

fn base_url(state: &AppState, slug: &str) -> String {
    format!("{}/scim/v2/{slug}", state.config.oauth_redirect_base.trim_end_matches('/'))
}

/// One line in the sync log. Never fails the request it describes.
async fn log(state: &AppState, ws: Uuid, kind: &str, text: &str, detail: &str, request: &str) {
    let _ = sqlx::query("insert into scim_events (id, workspace_id, kind, text, detail, request) values ($1, $2, $3, $4, $5, $6)")
        .bind(Uuid::now_v7())
        .bind(ws)
        .bind(kind)
        .bind(text)
        .bind(detail)
        .bind(request)
        .execute(&state.db)
        .await;
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

async fn provider_config(State(state): State<AppState>, headers: HeaderMap, Path(slug): Path<String>) -> ScimResult {
    caller(&state, &headers, &slug).await?;
    Ok(scim(
        StatusCode::OK,
        json!({
            "schemas": ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
            "patch": { "supported": true },
            "bulk": { "supported": false, "maxOperations": 0, "maxPayloadSize": 0 },
            "filter": { "supported": true, "maxResults": 200 },
            "changePassword": { "supported": false },
            "sort": { "supported": false },
            "etag": { "supported": false },
            "authenticationSchemes": [{ "type": "oauthbearertoken", "name": "Bearer token", "description": "The workspace's SCIM token", "primary": true }],
        }),
    ))
}

async fn resource_types(State(state): State<AppState>, headers: HeaderMap, Path(slug): Path<String>) -> ScimResult {
    let c = caller(&state, &headers, &slug).await?;
    let t = |id: &str, ep: &str, schema: &str| json!({ "schemas": ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"], "id": id, "name": id, "endpoint": ep, "schema": schema, "meta": { "location": format!("{}/ResourceTypes/{id}", c.base), "resourceType": "ResourceType" } });
    let list = vec![t("User", "/Users", USER), t("Group", "/Groups", GROUP)];
    Ok(scim(StatusCode::OK, json!({ "schemas": [LIST], "totalResults": 2, "startIndex": 1, "itemsPerPage": 2, "Resources": list })))
}

// ---------------------------------------------------------------------------
// Filters and lists
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct ListQuery {
    filter: Option<String>,
    #[serde(rename = "startIndex")]
    start_index: Option<i64>,
    count: Option<i64>,
}

/// `attr eq "value"`, the one filter identity providers send.
fn eq_filter(f: &str) -> Option<(String, String)> {
    let (attr, rest) = f.trim().split_once(char::is_whitespace)?;
    let (op, value) = rest.trim().split_once(char::is_whitespace)?;
    if !op.eq_ignore_ascii_case("eq") {
        return None;
    }
    let v = value.trim();
    let v = v.strip_prefix('"').and_then(|v| v.strip_suffix('"')).unwrap_or(v);
    Some((attr.to_owned(), v.replace("\\\"", "\"")))
}

fn page(q: &ListQuery) -> (i64, i64) {
    (q.start_index.unwrap_or(1).max(1), q.count.unwrap_or(100).clamp(0, 200))
}

fn list(total: usize, start: i64, items: Vec<Value>) -> Response {
    scim(StatusCode::OK, json!({ "schemas": [LIST], "totalResults": total, "startIndex": start, "itemsPerPage": items.len(), "Resources": items }))
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

fn user_json(base: &str, r: &sqlx::postgres::PgRow) -> Result<Value, sqlx::Error> {
    let id: Uuid = r.try_get("id")?;
    let email: String = r.try_get("email")?;
    let name: Option<String> = r.try_get("display_name")?;
    let created: DateTime<Utc> = r.try_get("joined_at")?;
    Ok(json!({
        "schemas": [USER],
        "id": id,
        "externalId": r.try_get::<Option<String>, _>("scim_external_id")?,
        "userName": email,
        "displayName": name.clone().unwrap_or_default(),
        "name": { "formatted": name.unwrap_or_default() },
        "emails": [{ "value": email, "type": "work", "primary": true }],
        "active": r.try_get::<String, _>("status")? == "active",
        "meta": { "resourceType": "User", "created": created, "location": format!("{base}/Users/{id}") },
    }))
}

async fn user_row(state: &AppState, ws: Uuid, uid: Uuid) -> Result<Option<sqlx::postgres::PgRow>, sqlx::Error> {
    sqlx::query(
        "select u.id, u.email, u.display_name, m.joined_at, m.status, m.scim_external_id
           from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and m.user_id = $2 and m.status <> 'removed'",
    )
        .bind(ws)
        .bind(uid)
        .fetch_optional(&state.db)
        .await
}

async fn users_list(State(state): State<AppState>, headers: HeaderMap, Path(slug): Path<String>, Query(q): Query<ListQuery>) -> ScimResult {
    let c = caller(&state, &headers, &slug).await?;
    let (start, count) = page(&q);
    let f = q.filter.as_deref().map(|f| eq_filter(f).ok_or_else(|| bad("Only filters of the form attribute eq \"value\" are supported."))).transpose()?;
    let (col, val) = match &f {
        Some((a, v)) if a.eq_ignore_ascii_case("userName") || a.eq_ignore_ascii_case("emails.value") => ("email", Some(v.to_lowercase())),
        Some((a, v)) if a.eq_ignore_ascii_case("externalId") => ("external", Some(v.clone())),
        Some((a, _)) => return Err(bad(format!("Filtering on {a} isn't supported."))),
        None => ("", None),
    };
    let rows = sqlx::query(
        "select u.id, u.email, u.display_name, m.joined_at, m.status, m.scim_external_id
           from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and m.status <> 'removed' and not u.is_service
            and ($2::text is null or (case when $3 = 'email' then lower(u.email) else m.scim_external_id end) = $2)
          order by m.joined_at, u.id",
    )
    .bind(c.ws)
    .bind(val)
    .bind(col)
    .fetch_all(&state.db)
    .await?;
    let total = rows.len();
    let items = rows.iter().skip((start - 1) as usize).take(count as usize).map(|r| user_json(&c.base, r)).collect::<Result<Vec<_>, _>>()?;
    Ok(list(total, start, items))
}

async fn user_get(State(state): State<AppState>, headers: HeaderMap, Path((slug, uid)): Path<(String, Uuid)>) -> ScimResult {
    let c = caller(&state, &headers, &slug).await?;
    let r = user_row(&state, c.ws, uid).await?.ok_or_else(|| missing("user"))?;
    Ok(scim(StatusCode::OK, user_json(&c.base, &r)?))
}

/// The fields of a SCIM user we keep.
struct UserIn {
    email: String,
    name: Option<String>,
    external: Option<String>,
    active: bool,
}

fn user_in(v: &Value) -> Result<UserIn, ScimErr> {
    let email = v
        .get("emails")
        .and_then(Value::as_array)
        .and_then(|a| a.iter().find(|e| e.get("primary").and_then(Value::as_bool) == Some(true)).or_else(|| a.first()))
        .and_then(|e| e.get("value"))
        .and_then(Value::as_str)
        .or_else(|| v.get("userName").and_then(Value::as_str))
        .map(|s| s.trim().to_lowercase())
        .filter(|s| s.contains('@'))
        .ok_or_else(|| bad("userName must be the person's email address."))?;
    let name = v
        .get("displayName")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .or_else(|| v.pointer("/name/formatted").and_then(Value::as_str).map(str::to_owned))
        .or_else(|| {
            let g = v.pointer("/name/givenName").and_then(Value::as_str).unwrap_or("");
            let f = v.pointer("/name/familyName").and_then(Value::as_str).unwrap_or("");
            let n = format!("{g} {f}").trim().to_owned();
            (!n.is_empty()).then_some(n)
        })
        .filter(|n| !n.trim().is_empty());
    Ok(UserIn { email, name, external: v.get("externalId").and_then(Value::as_str).map(str::to_owned), active: v.get("active").and_then(Value::as_bool).unwrap_or(true) })
}

/// People join only with an address on one of the workspace's verified domains.
async fn on_verified_domain(state: &AppState, ws: Uuid, email: &str) -> Result<bool, sqlx::Error> {
    let domain = email.rsplit('@').next().unwrap_or("");
    sqlx::query_scalar("select exists (select 1 from workspace_domains where workspace_id = $1 and domain = $2 and verified_at is not null)")
        .bind(ws)
        .bind(domain)
        .fetch_one(&state.db)
        .await
}

async fn user_create(State(state): State<AppState>, headers: HeaderMap, Path(slug): Path<String>, Json(v): Json<Value>) -> ScimResult {
    let c = caller(&state, &headers, &slug).await?;
    let u = user_in(&v)?;
    if !on_verified_domain(&state, c.ws, &u.email).await? {
        log(&state, c.ws, "problem", &format!("Rejected {}", u.email), "Not on a verified domain. Add and verify the domain in Single sign-on first.", "POST /Users").await;
        return Err(bad(format!("{} isn't on a verified domain of this workspace.", u.email)));
    }
    let mut tx = state.db.begin().await?;
    let uid: Uuid = sqlx::query_scalar(
        "insert into users (id, email, display_name, email_verified_at) values ($1, $2, $3, now())
         on conflict (email) do update set display_name = coalesce(users.display_name, excluded.display_name)
         returning id",
    )
    .bind(Uuid::now_v7())
    .bind(&u.email)
    .bind(&u.name)
    .fetch_one(&mut *tx)
    .await?;
    let existing: Option<String> = sqlx::query_scalar("select status from workspace_members where workspace_id = $1 and user_id = $2").bind(c.ws).bind(uid).fetch_optional(&mut *tx).await?;
    if matches!(existing.as_deref(), Some("active" | "suspended")) {
        return Err(ScimErr(StatusCode::CONFLICT, format!("{} is already in this workspace.", u.email)));
    }
    let status = if u.active { "active" } else { "suspended" };
    sqlx::query(
        "insert into workspace_members (workspace_id, user_id, role, status, scim_external_id, joined_at)
         values ($1, $2, 'member', $3, $4, now())
         on conflict (workspace_id, user_id) do update set status = excluded.status, scim_external_id = excluded.scim_external_id, status_changed_at = now()",
    )
    .bind(c.ws)
    .bind(uid)
    .bind(status)
    .bind(&u.external)
    .execute(&mut *tx)
    .await?;
    audit::write(&mut *tx, Audit::system("scim.user_created").workspace(c.ws).target("user", uid, Some(&u.email)).req(&headers)).await?;
    tx.commit().await?;
    log(&state, c.ws, "ok", &format!("Created {}", u.name.as_deref().unwrap_or(&u.email)), &u.email, "POST /Users").await;
    let r = user_row(&state, c.ws, uid).await?.ok_or_else(|| missing("user"))?;
    Ok(scim(StatusCode::CREATED, user_json(&c.base, &r)?))
}

/// Applies a user's new fields: name, external id and active (suspend or restore).
async fn apply_user(state: &AppState, headers: &HeaderMap, ws: Uuid, uid: Uuid, name: Option<&str>, external: Option<Option<&str>>, active: Option<bool>, request: &str) -> Result<(), ScimErr> {
    let r = user_row(state, ws, uid).await?.ok_or_else(|| missing("user"))?;
    let email: String = r.try_get("email")?;
    let role: String = sqlx::query_scalar("select role from workspace_members where workspace_id = $1 and user_id = $2").bind(ws).bind(uid).fetch_one(&state.db).await?;
    let mut tx = state.db.begin().await?;
    if let Some(n) = name.filter(|n| !n.trim().is_empty()) {
        sqlx::query("update users set display_name = $2, updated_at = now() where id = $1").bind(uid).bind(n.trim()).execute(&mut *tx).await?;
    }
    if let Some(x) = external {
        sqlx::query("update workspace_members set scim_external_id = $3 where workspace_id = $1 and user_id = $2").bind(ws).bind(uid).bind(x).execute(&mut *tx).await?;
    }
    let was = r.try_get::<String, _>("status")? == "active";
    if let Some(on) = active.filter(|on| *on != was) {
        // The owner is never suspended from outside: they're the way back in.
        if !on && role == "owner" {
            log(state, ws, "problem", &format!("Kept {email} active"), "The owner can't be suspended by SCIM. Hand the workspace to someone else first.", request).await;
            return Err(bad("The workspace owner can't be suspended through SCIM."));
        }
        sqlx::query("update workspace_members set status = $3, status_changed_at = now() where workspace_id = $1 and user_id = $2")
            .bind(ws)
            .bind(uid)
            .bind(if on { "active" } else { "suspended" })
            .execute(&mut *tx)
            .await?;
        if !on {
            sqlx::query("update auth_sessions set revoked_at = now() where user_id = $1 and revoked_at is null").bind(uid).execute(&mut *tx).await?;
        }
        audit::write(&mut *tx, Audit::system(if on { "member.restored" } else { "member.suspended" }).workspace(ws).target("user", uid, Some(&email)).req(headers)).await?;
        tx.commit().await?;
        let who = r.try_get::<Option<String>, _>("display_name")?.unwrap_or(email.clone());
        log(state, ws, "ok", &format!("{} {who}", if on { "Restored" } else { "Deactivated" }), if on { "Active again here." } else { "Suspended here; their seat frees on the next invoice." }, request).await;
        return Ok(());
    }
    tx.commit().await?;
    log(state, ws, "info", &format!("Updated {email}"), "", request).await;
    Ok(())
}

async fn user_put(State(state): State<AppState>, headers: HeaderMap, Path((slug, uid)): Path<(String, Uuid)>, Json(v): Json<Value>) -> ScimResult {
    let c = caller(&state, &headers, &slug).await?;
    let u = user_in(&v)?;
    apply_user(&state, &headers, c.ws, uid, u.name.as_deref(), Some(u.external.as_deref()), Some(u.active), "PUT /Users").await?;
    let r = user_row(&state, c.ws, uid).await?.ok_or_else(|| missing("user"))?;
    Ok(scim(StatusCode::OK, user_json(&c.base, &r)?))
}

async fn user_patch(State(state): State<AppState>, headers: HeaderMap, Path((slug, uid)): Path<(String, Uuid)>, Json(v): Json<Value>) -> ScimResult {
    let c = caller(&state, &headers, &slug).await?;
    let (mut name, mut external, mut active): (Option<String>, Option<Option<String>>, Option<bool>) = (None, None, None);
    for op in v.get("Operations").and_then(Value::as_array).ok_or_else(|| bad("A PATCH needs Operations."))? {
        let kind = op.get("op").and_then(Value::as_str).unwrap_or("").to_ascii_lowercase();
        if kind != "replace" && kind != "add" {
            continue;
        }
        let val = op.get("value").cloned().unwrap_or(Value::Null);
        // Either { path, value } or a value object of attributes.
        let pairs: Vec<(String, Value)> = match op.get("path").and_then(Value::as_str) {
            Some(p) => vec![(p.to_owned(), val)],
            None => val.as_object().map(|o| o.iter().map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default(),
        };
        for (p, val) in pairs {
            match p.as_str() {
                "active" => active = val.as_bool().or_else(|| val.as_str().map(|s| s.eq_ignore_ascii_case("true"))),
                "displayName" | "name.formatted" => name = val.as_str().map(str::to_owned),
                "externalId" => external = Some(val.as_str().map(str::to_owned)),
                "name" => name = val.get("formatted").and_then(Value::as_str).map(str::to_owned),
                _ => {}
            }
        }
    }
    apply_user(&state, &headers, c.ws, uid, name.as_deref(), external.as_ref().map(|x| x.as_deref()), active, "PATCH /Users").await?;
    let r = user_row(&state, c.ws, uid).await?.ok_or_else(|| missing("user"))?;
    Ok(scim(StatusCode::OK, user_json(&c.base, &r)?))
}

async fn user_delete(State(state): State<AppState>, headers: HeaderMap, Path((slug, uid)): Path<(String, Uuid)>) -> ScimResult {
    let c = caller(&state, &headers, &slug).await?;
    let r = user_row(&state, c.ws, uid).await?.ok_or_else(|| missing("user"))?;
    let email: String = r.try_get("email")?;
    let role: String = sqlx::query_scalar("select role from workspace_members where workspace_id = $1 and user_id = $2").bind(c.ws).bind(uid).fetch_one(&state.db).await?;
    if role == "owner" {
        log(&state, c.ws, "problem", &format!("Kept {email}"), "The owner can't be removed by SCIM. Hand the workspace to someone else first.", "DELETE /Users").await;
        return Err(bad("The workspace owner can't be removed through SCIM."));
    }
    let mut tx = state.db.begin().await?;
    sqlx::query("update workspace_members set status = 'removed', status_changed_at = now() where workspace_id = $1 and user_id = $2").bind(c.ws).bind(uid).execute(&mut *tx).await?;
    sqlx::query("delete from group_members gm using groups g where g.id = gm.group_id and g.workspace_id = $1 and gm.user_id = $2").bind(c.ws).bind(uid).execute(&mut *tx).await?;
    audit::write(&mut *tx, Audit::system("member.removed").workspace(c.ws).target("user", uid, Some(&email)).req(&headers)).await?;
    tx.commit().await?;
    log(&state, c.ws, "ok", &format!("Removed {email}"), "Their seat frees on the next invoice.", "DELETE /Users").await;
    Ok(StatusCode::NO_CONTENT.into_response())
}

// ---------------------------------------------------------------------------
// Groups: the identity provider's groups become (or follow) workspace groups
// ---------------------------------------------------------------------------

async fn group_json(state: &AppState, base: &str, ws: Uuid, gid: Uuid) -> Result<Option<Value>, sqlx::Error> {
    let Some(g) = sqlx::query("select id, name, idp_group, created_at from groups where id = $1 and workspace_id = $2").bind(gid).bind(ws).fetch_optional(&state.db).await? else {
        return Ok(None);
    };
    let members = sqlx::query(
        "select u.id, coalesce(u.display_name, u.email) as name from group_members gm join users u on u.id = gm.user_id
           join workspace_members m on m.user_id = gm.user_id and m.workspace_id = $2 and m.status <> 'removed'
          where gm.group_id = $1 order by name",
    )
    .bind(gid)
    .bind(ws)
    .fetch_all(&state.db)
    .await?
    .iter()
    .map(|m| Ok(json!({ "value": m.try_get::<Uuid, _>("id")?, "display": m.try_get::<String, _>("name")?, "$ref": format!("{base}/Users/{}", m.try_get::<Uuid, _>("id")?) })))
    .collect::<Result<Vec<_>, sqlx::Error>>()?;
    let name: String = g.try_get("name")?;
    Ok(Some(json!({
        "schemas": [GROUP],
        "id": gid,
        "displayName": g.try_get::<Option<String>, _>("idp_group")?.unwrap_or(name),
        "members": members,
        "meta": { "resourceType": "Group", "created": g.try_get::<DateTime<Utc>, _>("created_at")?, "location": format!("{base}/Groups/{gid}") },
    })))
}

async fn groups_list(State(state): State<AppState>, headers: HeaderMap, Path(slug): Path<String>, Query(q): Query<ListQuery>) -> ScimResult {
    let c = caller(&state, &headers, &slug).await?;
    let (start, count) = page(&q);
    let f = q.filter.as_deref().map(|f| eq_filter(f).ok_or_else(|| bad("Only filters of the form attribute eq \"value\" are supported."))).transpose()?;
    let name = match &f {
        Some((a, v)) if a.eq_ignore_ascii_case("displayName") => Some(v.to_lowercase()),
        Some((a, _)) => return Err(bad(format!("Filtering on {a} isn't supported."))),
        None => None,
    };
    let ids: Vec<Uuid> = sqlx::query_scalar("select id from groups where workspace_id = $1 and ($2::text is null or lower(coalesce(idp_group, name)) = $2) order by created_at, id")
        .bind(c.ws)
        .bind(&name)
        .fetch_all(&state.db)
        .await?;
    let total = ids.len();
    let mut items = Vec::new();
    for id in ids.iter().skip((start - 1) as usize).take(count as usize) {
        if let Some(g) = group_json(&state, &c.base, c.ws, *id).await? {
            items.push(g);
        }
    }
    Ok(list(total, start, items))
}

async fn group_get(State(state): State<AppState>, headers: HeaderMap, Path((slug, gid)): Path<(String, Uuid)>) -> ScimResult {
    let c = caller(&state, &headers, &slug).await?;
    let g = group_json(&state, &c.base, c.ws, gid).await?.ok_or_else(|| missing("group"))?;
    Ok(scim(StatusCode::OK, g))
}

/// The user ids in a `members` value, that are in this workspace.
async fn member_ids(state: &AppState, ws: Uuid, v: &Value) -> Result<Vec<Uuid>, sqlx::Error> {
    let want: Vec<Uuid> = v.as_array().into_iter().flatten().filter_map(|m| m.get("value").and_then(Value::as_str)).filter_map(|s| s.parse().ok()).collect();
    if want.is_empty() {
        return Ok(want);
    }
    sqlx::query_scalar("select user_id from workspace_members where workspace_id = $1 and user_id = any($2) and status <> 'removed'").bind(ws).bind(&want).fetch_all(&state.db).await
}

async fn add_members(state: &AppState, gid: Uuid, ids: &[Uuid]) -> Result<u64, sqlx::Error> {
    if ids.is_empty() {
        return Ok(0);
    }
    Ok(sqlx::query("insert into group_members (group_id, user_id) select $1, unnest($2::uuid[]) on conflict do nothing").bind(gid).bind(ids).execute(&state.db).await?.rows_affected())
}

async fn group_create(State(state): State<AppState>, headers: HeaderMap, Path(slug): Path<String>, Json(v): Json<Value>) -> ScimResult {
    let c = caller(&state, &headers, &slug).await?;
    let name = v.get("displayName").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).ok_or_else(|| bad("A group needs a displayName."))?;
    // An existing group of that name follows the provider's group; otherwise a new one is made.
    let gid: Uuid = match sqlx::query_scalar::<_, Uuid>("select id from groups where workspace_id = $1 and (lower(idp_group) = lower($2) or lower(name) = lower($2)) limit 1")
        .bind(c.ws)
        .bind(name)
        .fetch_optional(&state.db)
        .await?
    {
        Some(id) => {
            sqlx::query("update groups set idp_group = $2, updated_at = now() where id = $1").bind(id).bind(name).execute(&state.db).await?;
            id
        }
        None => {
            let id = Uuid::now_v7();
            sqlx::query("insert into groups (id, workspace_id, name, idp_group) values ($1, $2, $3, $3)").bind(id).bind(c.ws).bind(name).execute(&state.db).await?;
            audit::write(&state.db, Audit::system("group.created").workspace(c.ws).target("group", id, Some(name)).req(&headers)).await?;
            id
        }
    };
    let ids = member_ids(&state, c.ws, v.get("members").unwrap_or(&Value::Null)).await?;
    let n = add_members(&state, gid, &ids).await?;
    log(&state, c.ws, "ok", &format!("Linked {name}"), &format!("{n} {} added", if n == 1 { "person" } else { "people" }), "POST /Groups").await;
    let g = group_json(&state, &c.base, c.ws, gid).await?.ok_or_else(|| missing("group"))?;
    Ok(scim(StatusCode::CREATED, g))
}

async fn group_put(State(state): State<AppState>, headers: HeaderMap, Path((slug, gid)): Path<(String, Uuid)>, Json(v): Json<Value>) -> ScimResult {
    let c = caller(&state, &headers, &slug).await?;
    group_json(&state, &c.base, c.ws, gid).await?.ok_or_else(|| missing("group"))?;
    if let Some(n) = v.get("displayName").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        sqlx::query("update groups set idp_group = $2, updated_at = now() where id = $1").bind(gid).bind(n).execute(&state.db).await?;
    }
    // The members list replaces the group's.
    let ids = member_ids(&state, c.ws, v.get("members").unwrap_or(&Value::Null)).await?;
    sqlx::query("delete from group_members where group_id = $1 and not (user_id = any($2))").bind(gid).bind(&ids).execute(&state.db).await?;
    add_members(&state, gid, &ids).await?;
    log(&state, c.ws, "ok", "Replaced a group's members", &format!("{} {}", ids.len(), if ids.len() == 1 { "person" } else { "people" }), "PUT /Groups").await;
    let g = group_json(&state, &c.base, c.ws, gid).await?.ok_or_else(|| missing("group"))?;
    Ok(scim(StatusCode::OK, g))
}

async fn group_patch(State(state): State<AppState>, headers: HeaderMap, Path((slug, gid)): Path<(String, Uuid)>, Json(v): Json<Value>) -> ScimResult {
    let c = caller(&state, &headers, &slug).await?;
    let gname: String = sqlx::query_scalar("select coalesce(idp_group, name) from groups where id = $1 and workspace_id = $2").bind(gid).bind(c.ws).fetch_optional(&state.db).await?.ok_or_else(|| missing("group"))?;
    let (mut added, mut removed) = (0u64, 0u64);
    for op in v.get("Operations").and_then(Value::as_array).ok_or_else(|| bad("A PATCH needs Operations."))? {
        let kind = op.get("op").and_then(Value::as_str).unwrap_or("").to_ascii_lowercase();
        let path = op.get("path").and_then(Value::as_str).unwrap_or("");
        let val = op.get("value").cloned().unwrap_or(Value::Null);
        match (kind.as_str(), path) {
            ("add", "members") | ("add", "") => {
                let members = if path.is_empty() { val.get("members").cloned().unwrap_or(Value::Null) } else { val };
                let ids = member_ids(&state, c.ws, &members).await?;
                added += add_members(&state, gid, &ids).await?;
            }
            ("remove", p) if p.starts_with("members") => {
                // members[value eq "id"], or members with a value list.
                let mut ids: Vec<Uuid> = member_ids(&state, c.ws, &val).await?;
                if let Some(inner) = p.strip_prefix("members[").and_then(|x| x.strip_suffix(']')) {
                    if let Some((_, id)) = eq_filter(inner) {
                        ids.extend(id.parse::<Uuid>().ok());
                    }
                }
                if p == "members" && val.is_null() {
                    removed += sqlx::query("delete from group_members where group_id = $1").bind(gid).execute(&state.db).await?.rows_affected();
                } else if !ids.is_empty() {
                    removed += sqlx::query("delete from group_members where group_id = $1 and user_id = any($2)").bind(gid).bind(&ids).execute(&state.db).await?.rows_affected();
                }
            }
            ("replace", "members") => {
                let ids = member_ids(&state, c.ws, &val).await?;
                removed += sqlx::query("delete from group_members where group_id = $1 and not (user_id = any($2))").bind(gid).bind(&ids).execute(&state.db).await?.rows_affected();
                added += add_members(&state, gid, &ids).await?;
            }
            ("replace", _) => {
                let n = if path == "displayName" { val.as_str().map(str::to_owned) } else { val.get("displayName").and_then(Value::as_str).map(str::to_owned) };
                if let Some(n) = n.filter(|n| !n.trim().is_empty()) {
                    sqlx::query("update groups set idp_group = $2, updated_at = now() where id = $1").bind(gid).bind(n.trim()).execute(&state.db).await?;
                }
            }
            _ => {}
        }
    }
    let detail = match (added, removed) {
        (0, 0) => "No changes".to_owned(),
        (a, 0) => format!("{a} added"),
        (0, r) => format!("{r} removed"),
        (a, r) => format!("{a} added, {r} removed"),
    };
    log(&state, c.ws, if added + removed > 0 { "ok" } else { "info" }, &format!("Synced {gname}"), &detail, "PATCH /Groups").await;
    let g = group_json(&state, &c.base, c.ws, gid).await?.ok_or_else(|| missing("group"))?;
    Ok(scim(StatusCode::OK, g))
}

async fn group_delete(State(state): State<AppState>, headers: HeaderMap, Path((slug, gid)): Path<(String, Uuid)>) -> ScimResult {
    let c = caller(&state, &headers, &slug).await?;
    // The group stays (its repositories and history are the workspace's); it just stops following the provider.
    let name: String = sqlx::query_scalar("update groups set idp_group = null, updated_at = now() where id = $1 and workspace_id = $2 returning name")
        .bind(gid)
        .bind(c.ws)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| missing("group"))?;
    log(&state, c.ws, "info", &format!("Unlinked {name}"), "The group stays here; it no longer follows your provider.", "DELETE /Groups").await;
    Ok(StatusCode::NO_CONTENT.into_response())
}

// ---------------------------------------------------------------------------
// Admin: the single sign-on page's SCIM section
// ---------------------------------------------------------------------------

async fn admin(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<perm::Authed> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require_admin()?;
    m.require(Perm::PolicySso)?;
    Ok(auth)
}

/// GET /workspaces/{id}/scim
async fn admin_get(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let w = sqlx::query("select slug, scim_enabled from workspaces where id = $1").bind(ws).fetch_one(&state.db).await?;
    let slug: Option<String> = w.try_get("slug")?;
    let token = sqlx::query(
        "select t.last4, t.created_at, t.last_used_at, coalesce(u.display_name, u.email) as by
           from scim_tokens t left join users u on u.id = t.created_by where t.workspace_id = $1",
    )
    .bind(ws)
    .fetch_optional(&state.db)
    .await?;
    let token = token
        .map(|t| {
            Ok::<_, sqlx::Error>(json!({
                "last4": t.try_get::<String, _>("last4")?, "createdAt": t.try_get::<DateTime<Utc>, _>("created_at")?,
                "lastUsedAt": t.try_get::<Option<DateTime<Utc>>, _>("last_used_at")?, "by": t.try_get::<Option<String>, _>("by")?,
            }))
        })
        .transpose()?;
    let log = sqlx::query("select id, kind, text, detail, request, created_at from scim_events where workspace_id = $1 order by created_at desc limit 50")
        .bind(ws)
        .fetch_all(&state.db)
        .await?
        .iter()
        .map(|r| {
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?, "kind": r.try_get::<String, _>("kind")?, "text": r.try_get::<String, _>("text")?,
                "detail": r.try_get::<String, _>("detail")?, "request": r.try_get::<String, _>("request")?, "at": r.try_get::<DateTime<Utc>, _>("created_at")?,
            }))
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;
    let groups = sqlx::query(
        "select g.id, g.name, g.colour, g.idp_group, (select count(*) from group_members gm where gm.group_id = g.id) as n
           from groups g where g.workspace_id = $1 order by lower(g.name)",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?
    .iter()
    .map(|r| {
        Ok(json!({
            "id": r.try_get::<Uuid, _>("id")?, "name": r.try_get::<String, _>("name")?, "colour": r.try_get::<String, _>("colour")?,
            "idpGroup": r.try_get::<Option<String>, _>("idp_group")?, "members": r.try_get::<i64, _>("n")?,
        }))
    })
    .collect::<Result<Vec<_>, sqlx::Error>>()?;
    Ok(Json(json!({
        "enabled": w.try_get::<bool, _>("scim_enabled")?,
        "baseUrl": slug.as_deref().map(|s| base_url(&state, s)),
        "token": token,
        "log": log,
        "groups": groups,
    })))
}

#[derive(Deserialize)]
struct OnOff {
    enabled: bool,
}

/// PUT /workspaces/{id}/scim {enabled}
async fn admin_set(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<OnOff>) -> AppResult<Json<Value>> {
    let auth = admin(&state, &headers, ws).await?;
    let mut tx = state.db.begin().await?;
    sqlx::query("update workspaces set scim_enabled = $2 where id = $1").bind(ws).bind(b.enabled).execute(&mut *tx).await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, if b.enabled { "scim.enabled" } else { "scim.disabled" }).workspace(ws).req(&headers)).await?;
    tx.commit().await?;
    log(&state, ws, "info", if b.enabled { "SCIM turned on" } else { "SCIM turned off" }, "", "").await;
    Ok(Json(json!({ "enabled": b.enabled })))
}

/// POST /workspaces/{id}/scim/token: a new token (the old one stops working), shown once.
async fn admin_token(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = admin(&state, &headers, ws).await?;
    let slug: Option<String> = sqlx::query_scalar("select slug from workspaces where id = $1").bind(ws).fetch_one(&state.db).await?;
    if slug.is_none() {
        return Err(AppError::BadRequest("Give the workspace an address first; SCIM lives under it.".into()));
    }
    let t = super::tokens::mint("lcs_")?;
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "insert into scim_tokens (workspace_id, token_hash, last4, created_by) values ($1, $2, $3, $4)
         on conflict (workspace_id) do update set token_hash = excluded.token_hash, last4 = excluded.last4, created_by = excluded.created_by, created_at = now(), last_used_at = null",
    )
    .bind(ws)
    .bind(&t.hash)
    .bind(&t.last4)
    .bind(auth.user_id)
    .execute(&mut *tx)
    .await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "scim.token_created").workspace(ws).req(&headers)).await?;
    tx.commit().await?;
    log(&state, ws, "info", "New SCIM token", "The old token stopped working.", "").await;
    Ok(Json(json!({ "token": t.token, "last4": t.last4 })))
}

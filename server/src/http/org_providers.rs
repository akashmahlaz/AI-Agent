//! Company provider keys (org-providers.html → /admin/providers): keys
//! pasted once and sealed, shared with groups, each with a budget and a
//! rule for what happens at it, standing in relay order. The run engine's
//! side is agent::relay; this is the admin's: add, check, rotate (the old
//! key drains), remove with undo, reorder, the rules, live health from
//! provider_requests and a drill that works out, without sending anything,
//! where every running task would go if one key failed.

use std::collections::HashMap;
use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::HeaderMap,
    routing::{get, patch, post},
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, Kind, Member, Perm},
};
use crate::{
    agent::relay,
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/providers/overview", get(overview))
        .route("/workspaces/{id}/providers/keys", post(add_key))
        .route("/workspaces/{id}/providers/keys/check", post(check_new))
        .route("/workspaces/{id}/providers/keys/order", patch(reorder))
        .route("/workspaces/{id}/providers/keys/{kid}", patch(update_key).delete(remove_key))
        .route("/workspaces/{id}/providers/keys/{kid}/check", post(check_saved))
        .route("/workspaces/{id}/providers/keys/{kid}/restore", post(restore_key))
        .route("/workspaces/{id}/providers/keys/{kid}/rotate", post(rotate).get(rotation))
        .route("/workspaces/{id}/providers/health", get(health))
        .route("/workspaces/{id}/providers/rules", get(get_rules).put(put_rules))
        .route("/workspaces/{id}/providers/drill", post(drill))
}

async fn admin(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(perm::Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require_admin()?;
    if m.kind != Kind::Team {
        return Err(AppError::BadRequest("Company keys belong to team workspaces.".into()));
    }
    Ok((auth, m))
}

/// Whether people may use their own provider keys here.
pub async fn personal_keys_allowed(state: &AppState, ws: Uuid) -> AppResult<bool> {
    let v: Option<bool> = sqlx::query_scalar("select personal_keys from company_provider_rules where workspace_id = $1").bind(ws).fetch_optional(&state.db).await?;
    Ok(v.unwrap_or(true))
}

/// Repositories pinned to the company endpoint.
pub async fn pins(state: &AppState, ws: Uuid) -> AppResult<Vec<String>> {
    let v: Option<Vec<String>> = sqlx::query_scalar("select pins from company_provider_rules where workspace_id = $1").bind(ws).fetch_optional(&state.db).await?;
    Ok(v.unwrap_or_default())
}

/// The last four characters shown for a key; a connection shows its role
/// or service account's.
fn tail_of(provider: &str, secret: &str) -> String {
    match serde_json::from_str::<Value>(secret).ok().filter(|_| matches!(provider, "vertex" | "bedrock")) {
        Some(v) => tail(v["roleArn"].as_str().or(v["email"].as_str().and_then(|e| e.split('@').next())).unwrap_or("")),
        None => tail(secret),
    }
}

fn tail(key: &str) -> String {
    let chars: Vec<char> = key.chars().collect();
    chars[chars.len().saturating_sub(4)..].iter().collect()
}

fn provider_name(p: &str) -> &'static str {
    match p {
        "anthropic" => "Anthropic",
        "openai" => "OpenAI",
        "google" => "Google",
        "azure" => "Azure OpenAI",
        "vertex" => "Vertex AI",
        "bedrock" => "AWS Bedrock",
        _ => "Company endpoint",
    }
}

/// One tiny request with the key: the provider's list of models. Nothing
/// is kept but the list. Err: the provider's refusal, in words.
async fn try_key(ws: Uuid, provider: &str, key: &str, base_url: Option<&str>) -> Result<Vec<String>, String> {
    if crate::agent::cloud::is_cloud(provider) {
        // A cloud connection: the provider's own list, asked as the
        // workspace (its external id for an assumed role).
        let base = base_url.unwrap_or("");
        return match tokio::time::timeout(Duration::from_secs(20), super::settings::cloud_models(provider, key, base, &ws.to_string())).await {
            Ok(Ok(models)) => Ok(models),
            Ok(Err(e)) => Err(format!("{} refused: {}. Nothing was saved.", provider_name(provider), e.to_string().trim_end_matches('.'))),
            Err(_) => Err(format!("{} didn't answer in 20 seconds. Nothing was saved.", provider_name(provider))),
        };
    }
    if let Some(u) = base_url {
        super::settings::check_custom_endpoint(u).await.map_err(|e| e.to_string())?;
    }
    let runner = if provider == "endpoint" { "openai" } else { provider };
    match tokio::time::timeout(Duration::from_secs(20), super::settings::fetch_models(runner, key, base_url)).await {
        Ok(Ok(models)) => Ok(models),
        Ok(Err(_)) => Err(format!("{} rejected this key: invalid or revoked. Nothing was saved.", provider_name(provider))),
        Err(_) => Err(format!("{} didn't answer in 20 seconds. Nothing was saved.", provider_name(provider))),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewKey {
    provider: String,
    #[serde(default)]
    label: String,
    #[serde(default)]
    key: String,
    #[serde(flatten)]
    cloud: CloudFields,
    #[serde(default)]
    base_url: Option<String>,
    #[serde(default)]
    groups: Vec<Uuid>,
    /// Dollars a month; none: no limit.
    #[serde(default)]
    budget: Option<i64>,
    #[serde(default)]
    at_budget: Option<String>,
    #[serde(default)]
    default_model: Option<String>,
}

/// A cloud provider's connection fields (Azure takes the key and the
/// endpoint as baseUrl).
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CloudFields {
    #[serde(default)]
    project_id: Option<String>,
    #[serde(default)]
    service_account: Option<String>,
    #[serde(default)]
    role_arn: Option<String>,
    #[serde(default)]
    region: Option<String>,
}

/// What a key saves: the secret and its base URL. A cloud provider's comes
/// from its connection fields; the rest are checked as keys.
fn prepare(provider: &str, key: &str, base_url: Option<&str>, c: &CloudFields) -> AppResult<(String, Option<String>)> {
    if crate::agent::cloud::is_cloud(provider) {
        let (secret, base) = super::settings::cloud_connection(provider, base_url, Some(key), c.project_id.as_deref(), c.service_account.as_deref(), c.role_arn.as_deref(), c.region.as_deref()).map_err(AppError::BadRequest)?;
        return Ok((secret, Some(base)));
    }
    check_fields(provider, key, base_url)?;
    Ok((key.trim().to_owned(), base_url.map(str::to_owned)))
}

fn check_fields(provider: &str, key: &str, base_url: Option<&str>) -> AppResult<()> {
    if !matches!(provider, "anthropic" | "openai" | "google" | "endpoint" | "azure") {
        return Err(AppError::BadRequest("Pick a provider.".into()));
    }
    if key.trim().chars().count() < 20 {
        return Err(AppError::BadRequest("That doesn't look like a full key.".into()));
    }
    match (provider, base_url) {
        ("endpoint", Some(u)) if u.starts_with("https://") => Ok(()),
        ("endpoint", _) => Err(AppError::BadRequest("Use an https address.".into())),
        (_, Some(_)) => Err(AppError::BadRequest("Only a company endpoint takes an address.".into())),
        _ => Ok(()),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckBody {
    provider: String,
    #[serde(default)]
    key: String,
    #[serde(default)]
    base_url: Option<String>,
    #[serde(flatten)]
    cloud: CloudFields,
}

/// POST /workspaces/{id}/providers/keys/check: one tiny request, nothing stored.
pub async fn check_new(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<CheckBody>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let (secret, base) = prepare(&b.provider, &b.key, b.base_url.as_deref(), &b.cloud)?;
    Ok(Json(match try_key(ws, &b.provider, &secret, base.as_deref()).await {
        Ok(models) => json!({ "ok": true, "models": models.len(), "message": format!("{} accepted it. It can serve the Deep, Balanced and Fast routes. We sent one tiny request and kept nothing.", provider_name(&b.provider)) }),
        Err(message) => json!({ "ok": false, "message": message }),
    }))
}

/// POST /workspaces/{id}/providers/keys: checks, seals and adds a key at
/// the end of the relay.
pub async fn add_key(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<NewKey>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let label = b.label.trim();
    if label.is_empty() || label.chars().count() > 60 {
        return Err(AppError::BadRequest("Give it a label people will recognise.".into()));
    }
    let (secret, base_url) = prepare(&b.provider, &b.key, b.base_url.as_deref(), &b.cloud)?;
    let key = secret.as_str();
    let at_budget = b.at_budget.as_deref().unwrap_or("next");
    if !matches!(at_budget, "next" | "pause" | "warn") {
        return Err(AppError::BadRequest("Pick what happens at the budget.".into()));
    }
    if b.budget.is_some_and(|d| d < 0) {
        return Err(AppError::BadRequest("A budget can't be below zero.".into()));
    }
    let models = try_key(ws, &b.provider, key, base_url.as_deref()).await.map_err(AppError::BadRequest)?;
    let known: Vec<Uuid> = sqlx::query_scalar("select id from groups where workspace_id = $1 and id = any($2)").bind(ws).bind(&b.groups).fetch_all(&state.db).await?;
    if known.len() != b.groups.len() {
        return Err(AppError::BadRequest("One of those groups isn't in this workspace.".into()));
    }
    let sealed = crate::http::kms::seal(&state.db, ws, key).await.map_err(|_| AppError::Internal("could not seal the key with the workspace's encryption key".into()))?;
    let id = Uuid::now_v7();
    let default_model = b.default_model.filter(|m| models.is_empty() || models.contains(m));
    sqlx::query(
        "insert into company_provider_keys (id, workspace_id, provider, label, secret_sealed, tail, base_url, groups, budget_cents, at_budget, position, models, default_model, added_by, checked_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                 coalesce((select max(position) + 1 from company_provider_keys where workspace_id = $2 and deleted_at is null), 0), $11, $12, $13, now())",
    )
    .bind(id)
    .bind(ws)
    .bind(&b.provider)
    .bind(label)
    .bind(sealed)
    .bind(tail_of(&b.provider, key))
    .bind(base_url.as_deref())
    .bind(&b.groups)
    .bind(b.budget.map(|d| d * 100))
    .bind(at_budget)
    .bind(&models)
    .bind(default_model)
    .bind(auth.user_id)
    .execute(&state.db)
    .await?;
    relay::forget(ws);
    audit::write(&state.db, Audit::person(auth.user_id, "provider.key_added").workspace(ws).target("provider_key", id, Some(label)).after(json!({ "provider": b.provider, "tail": tail_of(&b.provider, key), "groups": b.groups, "budget": b.budget, "atBudget": at_budget })).req(&headers)).await?;
    Ok(Json(json!({ "id": id, "models": models.len() })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyPatch {
    #[serde(default)]
    label: Option<String>,
    #[serde(default)]
    groups: Option<Vec<Uuid>>,
    /// Dollars a month; 0 or less clears it.
    #[serde(default)]
    budget: Option<i64>,
    #[serde(default)]
    at_budget: Option<String>,
    #[serde(default)]
    default_model: Option<String>,
    /// Dollars per million tokens, in and out.
    #[serde(default)]
    price_in: Option<f64>,
    #[serde(default)]
    price_out: Option<f64>,
}

/// PATCH /workspaces/{id}/providers/keys/{kid}
pub async fn update_key(State(state): State<AppState>, headers: HeaderMap, Path((ws, kid)): Path<(Uuid, Uuid)>, Json(b): Json<KeyPatch>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    if let Some(a) = &b.at_budget {
        if !matches!(a.as_str(), "next" | "pause" | "warn") {
            return Err(AppError::BadRequest("Pick what happens at the budget.".into()));
        }
    }
    let micros = |d: Option<f64>| d.filter(|v| *v >= 0.0).map(|v| (v * 1_000_000.0).round() as i64);
    let n = sqlx::query(
        "update company_provider_keys set label = coalesce($3, label), groups = coalesce($4, groups),
                budget_cents = case when $5::int8 is null then budget_cents when $5 <= 0 then null else $5 * 100 end,
                at_budget = coalesce($6, at_budget), default_model = coalesce($7, default_model),
                price_in_micros = coalesce($8, price_in_micros), price_out_micros = coalesce($9, price_out_micros)
          where id = $1 and workspace_id = $2 and deleted_at is null",
    )
    .bind(kid)
    .bind(ws)
    .bind(b.label.as_deref().map(str::trim).filter(|l| !l.is_empty()))
    .bind(b.groups.as_ref())
    .bind(b.budget)
    .bind(b.at_budget.as_deref())
    .bind(b.default_model.as_deref())
    .bind(micros(b.price_in))
    .bind(micros(b.price_out))
    .execute(&state.db)
    .await?
    .rows_affected();
    if n == 0 {
        return Err(AppError::NotFound("no such key".into()));
    }
    relay::forget(ws);
    audit::write(&state.db, Audit::person(auth.user_id, "provider.key_changed").workspace(ws).target("provider_key", kid, b.label.as_deref()).after(json!({ "groups": b.groups, "budget": b.budget, "atBudget": b.at_budget })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// POST /workspaces/{id}/providers/keys/{kid}/check: one tiny request with
/// the saved key; a key that answers is healthy again.
pub async fn check_saved(State(state): State<AppState>, headers: HeaderMap, Path((ws, kid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let all = relay::keys(&state.db, ws).await.map_err(|e| AppError::Internal(e.to_string()))?;
    let k = all.iter().find(|k| k.id == kid).ok_or_else(|| AppError::NotFound("no such key".into()))?;
    let started = std::time::Instant::now();
    let r = try_key(ws, &k.provider, &k.secret, k.base_url.as_deref()).await;
    let ms = started.elapsed().as_millis() as i64;
    match r {
        Ok(models) => {
            sqlx::query("update company_provider_keys set failed_at = null, fail_status = null, fail_reason = null, checked_at = now(), models = case when cardinality($3::text[]) > 0 then $3 else models end where id = $1 and workspace_id = $2")
                .bind(kid)
                .bind(ws)
                .bind(&models)
                .execute(&state.db)
                .await?;
            relay::forget(ws);
            Ok(Json(json!({ "ok": true, "latencyMs": ms, "message": format!("{} · {} is answering again.", provider_name(&k.provider), k.label) })))
        }
        Err(message) => {
            relay::mark_failed(&state.db, ws, kid, 0, &message).await.map_err(|e| AppError::Internal(e.to_string()))?;
            Ok(Json(json!({ "ok": false, "message": message })))
        }
    }
}

#[derive(Deserialize)]
pub struct OrderBody {
    ids: Vec<Uuid>,
}

/// PATCH /workspaces/{id}/providers/keys/order {ids}: new tasks start on
/// the first; running ones stay where they are.
pub async fn reorder(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<OrderBody>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let mut tx = state.db.begin().await?;
    let n = sqlx::query("update company_provider_keys k set position = t.pos from unnest($2::uuid[]) with ordinality t(id, pos) where k.id = t.id and k.workspace_id = $1 and k.deleted_at is null")
        .bind(ws)
        .bind(&b.ids)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if n as usize != b.ids.len() {
        return Err(AppError::BadRequest("those aren't this workspace's keys".into()));
    }
    audit::write(&mut *tx, Audit::person(auth.user_id, "provider.keys_reordered").workspace(ws).after(json!({ "order": b.ids })).req(&headers)).await?;
    tx.commit().await?;
    relay::forget(ws);
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct RotateBody {
    key: String,
}

/// POST /workspaces/{id}/providers/keys/{kid}/rotate {key}: the new key
/// takes new requests in the old one's place; the old one drains.
pub async fn rotate(State(state): State<AppState>, headers: HeaderMap, Path((ws, kid)): Path<(Uuid, Uuid)>, Json(b): Json<RotateBody>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let old = sqlx::query("select provider, label, base_url from company_provider_keys where id = $1 and workspace_id = $2 and deleted_at is null and state = 'active'")
        .bind(kid)
        .bind(ws)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such key".into()))?;
    let provider: String = old.try_get("provider")?;
    let label: String = old.try_get("label")?;
    let base_url: Option<String> = old.try_get("base_url")?;
    let key = b.key.trim();
    if matches!(provider.as_str(), "vertex" | "bedrock") {
        return Err(AppError::BadRequest("This key has no secret to rotate: add a new one with the other service account or role, then remove this one.".into()));
    }
    check_fields(if provider == "azure" { "openai" } else { &provider }, key, if provider == "azure" { None } else { base_url.as_deref() })?;
    let models = try_key(ws, &provider, key, base_url.as_deref()).await.map_err(AppError::BadRequest)?;
    let sealed = crate::http::kms::seal(&state.db, ws, key).await.map_err(|_| AppError::Internal("could not seal the key with the workspace's encryption key".into()))?;
    let id = Uuid::now_v7();
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "insert into company_provider_keys (id, workspace_id, provider, label, secret_sealed, tail, base_url, groups, budget_cents, at_budget, position, models, default_model, price_in_micros, price_out_micros, added_by, checked_at)
         select $1, workspace_id, provider, label, $3, $4, base_url, groups, budget_cents, at_budget, position, case when cardinality($5::text[]) > 0 then $5 else models end, default_model, price_in_micros, price_out_micros, $6, now()
           from company_provider_keys where id = $2",
    )
    .bind(id)
    .bind(kid)
    .bind(sealed)
    .bind(tail(key))
    .bind(&models)
    .bind(auth.user_id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("update company_provider_keys set state = 'draining', replaced_by = $2 where id = $1").bind(kid).bind(id).execute(&mut *tx).await?;
    audit::write(&mut *tx, Audit::person(auth.user_id, "provider.key_rotated").workspace(ws).target("provider_key", id, Some(&label)).after(json!({ "replaces": kid, "tail": tail(key) })).req(&headers)).await?;
    tx.commit().await?;
    relay::forget(ws);
    let draining: i64 = sqlx::query_scalar("select count(*) from runs where company_key_id = $1 and status in ('running', 'paused')").bind(kid).fetch_one(&state.db).await?;
    Ok(Json(json!({ "id": id, "draining": draining })))
}

/// GET /workspaces/{id}/providers/keys/{kid}/rotate: the hand-over so far.
pub async fn rotation(State(state): State<AppState>, headers: HeaderMap, Path((ws, kid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let r = sqlx::query(
        "select k.state, k.replaced_by,
                (select count(*) from runs where company_key_id = k.id and status in ('running', 'paused')) as old_running,
                (select count(*) from runs where company_key_id = k.replaced_by and status in ('running', 'paused')) as new_running
           from company_provider_keys k where k.id = $1 and k.workspace_id = $2",
    )
    .bind(kid)
    .bind(ws)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("no such key".into()))?;
    let old: i64 = r.try_get("old_running")?;
    Ok(Json(json!({ "state": r.try_get::<String, _>("state")?, "newKey": r.try_get::<Option<Uuid>, _>("replaced_by")?, "oldRunning": old, "newRunning": r.try_get::<i64, _>("new_running")?, "done": old == 0 })))
}

/// DELETE /workspaces/{id}/providers/keys/{kid}: tasks on it move on at
/// their next step. It can be put back for 10 minutes, then it's purged.
pub async fn remove_key(State(state): State<AppState>, headers: HeaderMap, Path((ws, kid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let label: Option<String> = sqlx::query_scalar("update company_provider_keys set deleted_at = now() where id = $1 and workspace_id = $2 and deleted_at is null returning label")
        .bind(kid)
        .bind(ws)
        .fetch_optional(&state.db)
        .await?;
    let label = label.ok_or_else(|| AppError::NotFound("no such key".into()))?;
    relay::forget(ws);
    audit::write(&state.db, Audit::person(auth.user_id, "provider.key_removed").workspace(ws).target("provider_key", kid, Some(&label)).req(&headers)).await?;
    Ok(Json(json!({ "ok": true, "undoSeconds": 600 })))
}

/// POST /workspaces/{id}/providers/keys/{kid}/restore: the undo.
pub async fn restore_key(State(state): State<AppState>, headers: HeaderMap, Path((ws, kid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let n = sqlx::query("update company_provider_keys set deleted_at = null where id = $1 and workspace_id = $2 and deleted_at > now() - interval '10 minutes'")
        .bind(kid)
        .bind(ws)
        .execute(&state.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::NotFound("that key is gone for good".into()));
    }
    relay::forget(ws);
    audit::write(&state.db, Audit::person(auth.user_id, "provider.key_restored").workspace(ws).target("provider_key", kid, None).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// Retires drained keys and purges removed ones past the undo window.
pub async fn tidy(state: &AppState) -> AppResult<()> {
    sqlx::query("update company_provider_keys k set state = 'retired' where state = 'draining' and not exists (select 1 from runs r where r.company_key_id = k.id and r.status in ('running', 'paused'))")
        .execute(&state.db)
        .await?;
    sqlx::query("update company_provider_keys set secret_sealed = '', state = 'retired' where deleted_at < now() - interval '10 minutes' and secret_sealed <> ''").execute(&state.db).await?;
    Ok(())
}

// ---------------------------------------------------------------------------
// The page's data
// ---------------------------------------------------------------------------

/// GET /workspaces/{id}/providers/overview: keys in relay order with health,
/// spend and running tasks; the tiles; the rules; tasks running and waiting.
pub async fn overview(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let keys = sqlx::query(
        "select k.id, k.provider, k.label, k.tail, k.base_url, k.groups, k.budget_cents, k.at_budget, k.position, k.state, k.created_at,
                k.failed_at, k.fail_status, k.fail_reason, k.default_model, cardinality(k.models) as models, k.price_in_micros is not null as priced,
                coalesce(nullif(u.display_name, ''), u.email) as added_by,
                s.requests, s.spent, s.typical_ms
           from company_provider_keys k left join users u on u.id = k.added_by
           left join lateral (
             select count(*) as requests, sum(cost_micros)::int8 as spent,
                    (percentile_cont(0.5) within group (order by latency_ms))::int as typical_ms
               from provider_requests p where p.key_id = k.id and p.created_at >= date_trunc('month', now())
           ) s on true
          where k.workspace_id = $1 and k.deleted_at is null and k.state <> 'retired' order by k.position, k.created_at",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let pins = pins(&state, ws).await?;
    let running = sqlx::query(
        "select r.id as run, r.company_key_id, c.id as task, c.title, c.repo, c.group_id, g.name as grp, r.wait_reason
           from runs r join conversations c on c.id = r.conversation_id left join groups g on g.id = c.group_id
          where r.workspace_id = $1 and r.parent_run_id is null and (r.status in ('running', 'paused') or r.wait_reason is not null)
          order by r.created_at limit 500",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let mut per_key: HashMap<Uuid, i64> = HashMap::new();
    let tasks: Vec<Value> = running
        .iter()
        .map(|r| {
            let key: Option<Uuid> = r.try_get("company_key_id")?;
            if let Some(k) = key {
                *per_key.entry(k).or_default() += 1;
            }
            let repo: Option<String> = r.try_get("repo")?;
            Ok::<_, AppError>(json!({
                "run": r.try_get::<Uuid, _>("run")?, "task": r.try_get::<Uuid, _>("task")?, "title": r.try_get::<String, _>("title")?,
                "repo": repo, "group": r.try_get::<Option<String>, _>("grp")?, "groupId": r.try_get::<Option<Uuid>, _>("group_id")?, "key": key,
                "pinned": repo.as_deref().is_some_and(|x| pins.iter().any(|p| p.eq_ignore_ascii_case(x))),
                "waiting": r.try_get::<Option<String>, _>("wait_reason")?,
            }))
        })
        .collect::<AppResult<_>>()?;
    let list: Vec<Value> = keys
        .iter()
        .map(|k| {
            let id: Uuid = k.try_get("id")?;
            let failed: Option<DateTime<Utc>> = k.try_get("failed_at")?;
            let status: Option<i32> = k.try_get("fail_status")?;
            let healthy = failed.is_none_or(|f| Utc::now() - f > relay::COOL_OFF);
            Ok::<_, AppError>(json!({
                "id": id, "provider": k.try_get::<String, _>("provider")?, "label": k.try_get::<String, _>("label")?, "tail": k.try_get::<String, _>("tail")?,
                "baseUrl": k.try_get::<Option<String>, _>("base_url")?, "groups": k.try_get::<Vec<Uuid>, _>("groups")?,
                "budget": k.try_get::<Option<i64>, _>("budget_cents")?.map(|c| c / 100), "atBudget": k.try_get::<String, _>("at_budget")?,
                "state": k.try_get::<String, _>("state")?, "addedBy": k.try_get::<Option<String>, _>("added_by")?, "addedOn": k.try_get::<DateTime<Utc>, _>("created_at")?,
                "health": if healthy { json!({ "ok": true }) } else { json!({ "ok": false, "status": status, "what": relay::describe(status.unwrap_or(0) as u16), "reason": k.try_get::<Option<String>, _>("fail_reason")?, "since": failed }) },
                "requests": k.try_get::<Option<i64>, _>("requests")?.unwrap_or(0), "typicalMs": k.try_get::<Option<i32>, _>("typical_ms")?,
                "spent": if k.try_get::<bool, _>("priced")? { json!(k.try_get::<Option<i64>, _>("spent")?.unwrap_or(0) / 10_000) } else { Value::Null },
                "running": per_key.get(&id).copied().unwrap_or(0), "defaultModel": k.try_get::<Option<String>, _>("default_model")?, "models": k.try_get::<Option<i32>, _>("models")?,
            }))
        })
        .collect::<AppResult<_>>()?;
    let tiles = sqlx::query(
        "select (select count(*) from provider_requests where workspace_id = $1 and key_id is not null and created_at >= date_trunc('month', now())) as requests,
                (select count(*) from provider_handovers where workspace_id = $1 and created_at >= date_trunc('month', now())) as handovers,
                (select max(pause_ms) from provider_handovers where workspace_id = $1 and created_at >= date_trunc('month', now())) as longest_ms",
    )
    .bind(ws)
    .fetch_one(&state.db)
    .await?;
    let groups = sqlx::query("select id, name, colour from groups where workspace_id = $1 order by lower(name)").bind(ws).fetch_all(&state.db).await?;
    let repos: Vec<String> = sqlx::query_scalar("select repo from workspace_repos where workspace_id = $1 order by repo").bind(ws).fetch_all(&state.db).await?;
    Ok(Json(json!({
        "keys": list,
        "tasks": tasks,
        "tiles": {
            "requests": tiles.try_get::<i64, _>("requests")?,
            "handovers": tiles.try_get::<i64, _>("handovers")?,
            "longestPauseMs": tiles.try_get::<Option<i32>, _>("longest_ms")?,
        },
        "rules": rules_json(&state, ws).await?,
        "groups": groups.iter().map(|g| Ok(json!({ "id": g.try_get::<Uuid, _>("id")?, "name": g.try_get::<String, _>("name")?, "colour": g.try_get::<String, _>("colour")? }))).collect::<AppResult<Vec<_>>>()?,
        "repos": repos,
    })))
}

#[derive(Deserialize)]
pub struct DaysQuery {
    #[serde(default)]
    days: Option<i32>,
}

/// GET /workspaces/{id}/providers/health?days=30: a cell per provider per
/// day: requests, errors, typical and slowest latency, minutes down.
pub async fn health(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(q): Query<DaysQuery>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    let days = q.days.unwrap_or(30).clamp(1, 90);
    let rows = sqlx::query(
        "select k.provider, date_trunc('day', p.created_at)::date as day, count(*) as n,
                count(*) filter (where p.status >= 400 or p.status = 0) as errors,
                (percentile_cont(0.5) within group (order by p.latency_ms))::int as typical,
                count(distinct date_trunc('minute', p.created_at)) filter (where p.status >= 500 or p.status = 0) as down_minutes
           from provider_requests p join company_provider_keys k on k.id = p.key_id
          where p.workspace_id = $1 and p.created_at >= current_date - make_interval(days => $2 - 1)
          group by 1, 2 order by 1, 2",
    )
    .bind(ws)
    .bind(days)
    .fetch_all(&state.db)
    .await?;
    let mut by: std::collections::BTreeMap<String, Vec<Value>> = Default::default();
    for r in rows {
        let n: i64 = r.try_get("n")?;
        let errors: i64 = r.try_get("errors")?;
        let typical: Option<i32> = r.try_get("typical")?;
        let down: i64 = r.try_get("down_minutes")?;
        let st = if down > 0 { "down" } else if typical.unwrap_or(0) > 3000 { "slow" } else { "ok" };
        by.entry(r.try_get("provider")?).or_default().push(json!({ "day": r.try_get::<chrono::NaiveDate, _>("day")?, "requests": n, "errors": errors, "typicalMs": typical, "downMinutes": down, "state": st }));
    }
    let out: Vec<Value> = by
        .into_iter()
        .map(|(p, cells)| {
            let n: i64 = cells.iter().map(|c| c["requests"].as_i64().unwrap_or(0)).sum();
            let e: i64 = cells.iter().map(|c| c["errors"].as_i64().unwrap_or(0)).sum();
            let up = if n == 0 { 100.0 } else { 100.0 - (e as f64 * 100.0 / n as f64) };
            json!({ "provider": p, "cells": cells, "up": (up * 100.0).round() / 100.0, "errors": if n == 0 { 0.0 } else { (e as f64 * 10000.0 / n as f64).round() / 100.0 } })
        })
        .collect();
    Ok(Json(json!({ "days": days, "providers": out })))
}

async fn rules_json(state: &AppState, ws: Uuid) -> AppResult<Value> {
    let r = sqlx::query("select pins, personal_keys, all_fail, warn_at from company_provider_rules where workspace_id = $1").bind(ws).fetch_optional(&state.db).await?;
    Ok(match r {
        Some(r) => json!({ "pins": r.try_get::<Vec<String>, _>("pins")?, "personalKeys": r.try_get::<bool, _>("personal_keys")?, "allFail": r.try_get::<String, _>("all_fail")?, "warnAt": r.try_get::<i32, _>("warn_at")? }),
        None => json!({ "pins": [], "personalKeys": true, "allFail": "pause", "warnAt": 80 }),
    })
}

pub async fn get_rules(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers, ws).await?;
    Ok(Json(rules_json(&state, ws).await?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RulesBody {
    #[serde(default)]
    pins: Option<Vec<String>>,
    #[serde(default)]
    personal_keys: Option<bool>,
    #[serde(default)]
    all_fail: Option<String>,
    #[serde(default)]
    warn_at: Option<i32>,
}

/// PUT /workspaces/{id}/providers/rules
pub async fn put_rules(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<RulesBody>) -> AppResult<Json<Value>> {
    let (auth, m) = admin(&state, &headers, ws).await?;
    m.require(Perm::PolicyEdit)?;
    if b.all_fail.as_deref().is_some_and(|a| !matches!(a, "pause" | "hours")) || b.warn_at.is_some_and(|w| !matches!(w, 70 | 80 | 90)) {
        return Err(AppError::BadRequest("Pick one of the choices.".into()));
    }
    if let Some(p) = &b.pins {
        if let Some(bad) = p.iter().find(|r| !super::agent::valid_repo(r)) {
            return Err(AppError::BadRequest(format!("{bad} doesn't look like owner/name.")));
        }
    }
    let before = rules_json(&state, ws).await?;
    let pins: Option<Vec<String>> = b.pins.map(|p| p.into_iter().map(|r| r.to_ascii_lowercase()).collect());
    sqlx::query(
        "insert into company_provider_rules (workspace_id, pins, personal_keys, all_fail, warn_at, updated_by)
         values ($1, coalesce($2, '{}'), coalesce($3, true), coalesce($4, 'pause'), coalesce($5, 80), $6)
         on conflict (workspace_id) do update set pins = coalesce($2, company_provider_rules.pins), personal_keys = coalesce($3, company_provider_rules.personal_keys),
                all_fail = coalesce($4, company_provider_rules.all_fail), warn_at = coalesce($5, company_provider_rules.warn_at), updated_by = $6, updated_at = now()",
    )
    .bind(ws)
    .bind(pins.as_ref())
    .bind(b.personal_keys)
    .bind(b.all_fail.as_deref())
    .bind(b.warn_at)
    .bind(auth.user_id)
    .execute(&state.db)
    .await?;
    let after = rules_json(&state, ws).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "provider.rules_changed").workspace(ws).before(before).after(after.clone()).req(&headers)).await?;
    Ok(Json(after))
}

#[derive(Deserialize)]
pub struct DrillBody {
    key: Uuid,
    /// credit, silent or errors.
    #[serde(default)]
    how: Option<String>,
}

/// POST /workspaces/{id}/providers/drill {key, how}: a dry run. Works out
/// where each task running on the key would go at its next step, with the
/// real group access and pins, and sends nothing.
pub async fn drill(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<DrillBody>) -> AppResult<Json<Value>> {
    let (auth, _) = admin(&state, &headers, ws).await?;
    let all = relay::keys(&state.db, ws).await.map_err(|e| AppError::Internal(e.to_string()))?;
    let failing = all.iter().find(|k| k.id == b.key).ok_or_else(|| AppError::NotFound("no such key".into()))?;
    let pins = pins(&state, ws).await?;
    let runs = sqlx::query(
        "select r.id, c.title, c.repo, c.group_id, g.name as grp from runs r join conversations c on c.id = r.conversation_id left join groups g on g.id = c.group_id
          where r.company_key_id = $1 and r.status in ('running', 'paused') and r.parent_run_id is null order by r.created_at",
    )
    .bind(b.key)
    .fetch_all(&state.db)
    .await?;
    let now = Utc::now();
    let mut moves = Vec::new();
    let mut waiting = 0;
    for r in &runs {
        let group: Option<Uuid> = r.try_get("group_id")?;
        let repo: Option<String> = r.try_get("repo")?;
        let pinned = repo.as_deref().is_some_and(|x| pins.iter().any(|p| p.eq_ignore_ascii_case(x)));
        let mut to = None;
        for k in all.iter().filter(|k| k.id != b.key && relay::open_to(k, group, pinned, now)) {
            if k.at_budget != "warn" && relay::over_budget(&state.db, ws, k).await.unwrap_or(false) {
                continue;
            }
            to = Some(k);
            break;
        }
        if to.is_none() {
            waiting += 1;
        }
        moves.push(json!({ "run": r.try_get::<Uuid, _>("id")?, "title": r.try_get::<String, _>("title")?, "repo": repo, "group": r.try_get::<Option<String>, _>("grp")?, "pinned": pinned, "to": to.map(|k| k.id), "toLabel": to.map(|k| format!("{} · {}", provider_name(&k.provider), k.label)) }));
    }
    let admins: i64 = sqlx::query_scalar("select count(*) from workspace_members where workspace_id = $1 and status = 'active' and role in ('owner', 'admin')").bind(ws).fetch_one(&state.db).await?;
    audit::write(&state.db, Audit::person(auth.user_id, "provider.drill").workspace(ws).target("provider_key", b.key, Some(&failing.label)).after(json!({ "how": b.how, "tasks": runs.len(), "waiting": waiting })).req(&headers)).await?;
    Ok(Json(json!({ "key": b.key, "how": b.how.unwrap_or_else(|| "credit".into()), "moves": moves, "waiting": waiting, "admins": admins, "sent": false })))
}

pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        loop {
            tick.tick().await;
            if let Err(err) = tidy(&state).await {
                tracing::warn!("tidying provider keys failed: {err}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_fields_are_checked_before_any_request() {
        assert!(check_fields("anthropic", "sk-ant-short", None).is_err());
        assert!(check_fields("anthropic", "sk-ant-0123456789abcdefghij", None).is_ok());
        assert!(check_fields("endpoint", "0123456789abcdefghij0", Some("http://x.example")).is_err());
        assert!(check_fields("endpoint", "0123456789abcdefghij0", Some("https://x.example/v1")).is_ok());
        assert!(check_fields("openai", "0123456789abcdefghij0", Some("https://x.example/v1")).is_err());
        assert_eq!(tail("abcdef3f9a"), "3f9a");
    }
}

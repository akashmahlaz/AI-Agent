use axum::{Json, extract::{Path, State}, http::HeaderMap};
use serde::Deserialize;
use serde_json::json;
use sqlx::Row;
use uuid::Uuid;

use super::audit::{self, Audit};
use crate::{http::error::{AppError, AppResult}, state::AppState};

#[derive(Deserialize)]
pub struct ProviderRequest {
    #[serde(default)]
    action: Option<String>,
    #[serde(default)]
    provider: Option<String>,
    #[serde(default, rename = "baseUrl")]
    base_url: Option<String>,
    #[serde(default, rename = "apiKey")]
    api_key: Option<String>,
    #[serde(default)]
    model: Option<String>,
    /// Custom providers: "openai" or "anthropic".
    #[serde(default, rename = "apiStyle")]
    api_style: Option<String>,
    /// Custom providers: the header the key goes in (Authorization: Bearer).
    #[serde(default, rename = "authHeader")]
    auth_header: Option<String>,
    /// Custom providers: the model for each effort tier.
    #[serde(default, rename = "fastModel")]
    fast_model: Option<String>,
    #[serde(default, rename = "deepModel")]
    deep_model: Option<String>,
    /// Vertex AI: the project and the service account we act as.
    #[serde(default, rename = "projectId")]
    project_id: Option<String>,
    #[serde(default, rename = "serviceAccount")]
    service_account: Option<String>,
    /// Bedrock: the role we assume and its region.
    #[serde(default, rename = "roleArn")]
    role_arn: Option<String>,
    #[serde(default)]
    region: Option<String>,
}

/// A cloud provider's connection from the form: (what to seal, base URL).
/// Azure takes the endpoint (baseUrl) and key; Vertex the project and
/// service account; Bedrock the role and region.
pub(crate) fn cloud_connection(provider: &str, base_url: Option<&str>, api_key: Option<&str>, project: Option<&str>, account: Option<&str>, role: Option<&str>, region: Option<&str>) -> Result<(String, String), String> {
    use crate::agent::cloud;
    match provider {
        "azure" => cloud::azure_secret(base_url.unwrap_or(""), api_key.unwrap_or("")),
        "vertex" => cloud::vertex_secret(project.unwrap_or(""), account.unwrap_or("")).map(|s| (s, cloud::vertex_base(project.unwrap_or("").trim()))),
        _ => cloud::bedrock_secret(role.unwrap_or(""), region.unwrap_or("")),
    }
}

/// The models a cloud connection can use, asked of the provider.
pub(crate) async fn cloud_models(provider: &str, secret: &str, base_url: &str, who: &str) -> AppResult<Vec<String>> {
    if provider == "azure" {
        return fetch_custom_models("openai", Some("api-key"), secret, base_url).await;
    }
    crate::agent::cloud::models(provider, secret, who).await.map_err(|e| AppError::BadRequest(format!("{e:#}")))
}

/// A header name: letters, digits and dashes, up to 64.
fn valid_header(h: &str) -> bool {
    !h.is_empty() && h.len() <= 64 && h.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        && !["host", "content-type", "content-length", "cookie", "anthropic-version"].contains(&h.to_ascii_lowercase().as_str())
}

/// A custom endpoint's models, asked the way it speaks.
async fn fetch_custom_models(style: &str, header: Option<&str>, api_key: &str, base_url: &str) -> AppResult<Vec<String>> {
    let client = crate::agent::net_guard::client();
    let root = crate::agent::net_guard::check_url(base_url).map_err(|e| AppError::BadRequest(format!("base URL: {e}")))?.to_string();
    let url = format!("{}/models", root.trim_end_matches('/'));
    let mut req = crate::agent::openai::with_key(client.get(url), api_key, header.or(if style == "anthropic" { Some("x-api-key") } else { None }));
    if style == "anthropic" {
        req = req.header("anthropic-version", "2023-06-01");
    }
    let value: serde_json::Value = req
        .send()
        .await
        .map_err(|err| AppError::ServiceUnavailable(format!("model fetch: {err}")))?
        .error_for_status()
        .map_err(|err| AppError::ServiceUnavailable(format!("The endpoint answered {}", err.status().map(|s| s.to_string()).unwrap_or_else(|| err.to_string()))))?
        .json()
        .await
        .map_err(|err| AppError::ServiceUnavailable(format!("model parse: {err}")))?;
    Ok(value.get("data").and_then(|v| v.as_array()).into_iter().flatten().filter_map(|m| m.get("id").and_then(|v| v.as_str()).map(str::to_owned)).collect())
}

#[derive(Deserialize)]
pub struct WorkspaceFileRequest {
    kind: String,
    content: String,
}

async fn require_user(state: &AppState, headers: &HeaderMap) -> AppResult<Uuid> {
    Ok(super::perm::authed(state, headers).await?.user_id)
}

pub async fn providers(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<serde_json::Value>> {
    let user_id = require_user(&state, &headers).await?;
    let rows = sqlx::query(
        "select id, provider, models, default_model, base_url, updated_at, api_style, auth_header, tier_models, model_facts from provider_profiles where user_id = $1 order by updated_at desc",
    )
    .bind(user_id)
    .fetch_all(&state.db)
    .await?;

    let profiles: Vec<_> = rows
        .iter()
        .map(|row| {
            let provider: String = row.try_get("provider")?;
            let profile_id: Uuid = row.try_get("id")?;
            let models: serde_json::Value = row.try_get("models")?;
            let default_model: Option<String> = row.try_get("default_model")?;
            let updated_at: chrono::DateTime<chrono::Utc> = row.try_get("updated_at")?;
            let base_url: Option<String> = row.try_get("base_url")?;
            Ok(json!({
                "profileId": profile_id,
                "provider": provider,
                "tokenRef": format!("rust:{}", provider),
                "baseUrl": base_url,
                "models": models.as_array().cloned().unwrap_or_default(),
                "defaultModel": default_model,
                "updatedAt": updated_at,
                "apiStyle": row.try_get::<Option<String>, _>("api_style")?,
                "authHeader": row.try_get::<Option<String>, _>("auth_header")?,
                "tierModels": row.try_get::<Option<serde_json::Value>, _>("tier_models")?,
            }))
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;

    let auth = super::perm::authed(&state, &headers).await?;
    let ws = super::perm::current(&state, &auth).await?.workspace_id;
    let ours = ours_json(&state, ws).await?;
    // What the workspace's admin connected for everyone in it.
    let shared = crate::agent::relay::shared(&state.db, ws, Some(user_id)).await.map_err(|e| AppError::Internal(format!("{e:#}")))?;
    // The list says of these what it says of lovecode's own: a name, a
    // price, a speed and a shelf.
    super::own_models::learn_soon(&state.db, user_id);
    let mut model_tiers = serde_json::Map::new();
    if !rows.is_empty() || !shared.is_empty() {
        let speeds = super::own_models::speeds(&state.db, ws).await?;
        let mut by: std::collections::HashMap<&str, Vec<String>> = Default::default();
        for m in &shared {
            by.entry(&m.provider).or_default().push(m.model.clone());
        }
        for (provider, models) in by {
            model_tiers.extend(super::own_models::describe(provider, &models, &serde_json::Value::Null, &speeds));
        }
        for row in &rows {
            let models: Vec<String> = serde_json::from_value(row.try_get("models")?).unwrap_or_default();
            model_tiers.extend(super::own_models::describe(row.try_get("provider")?, &models, &row.try_get("model_facts")?, &speeds));
        }
    }
    let shared: Vec<_> = shared.iter().map(|m| json!({ "id": format!("{}/{}", m.provider, m.model), "from": m.label })).collect();
    // The person's own pick, then what lovecode offers, then their first model.
    let chosen: Option<String> = sqlx::query_scalar("select default_model from users where id = $1").bind(user_id).fetch_one(&state.db).await?;
    let chosen = chosen.and_then(|m| crate::agent::ours::now(m.strip_prefix("lovecode/")?)).map(|m| format!("lovecode/{m}"));
    let default_model = chosen.or_else(|| profiles
        .iter()
        .find_map(|profile| profile.get("defaultModel").and_then(|v| v.as_str()).map(str::to_owned)))
        .or_else(|| ours["defaultModel"].as_str().map(str::to_owned))
        .or_else(|| shared.first().and_then(|m| m["id"].as_str()).map(str::to_owned))
        .or_else(|| {
            profiles.first().and_then(|profile| {
                let provider = profile.get("provider")?.as_str()?;
                let model = profile.get("models")?.as_array()?.first()?.as_str()?;
                Some(format!("{provider}/{model}"))
            })
        })
        .unwrap_or_else(|| "openai/gpt-4o-mini".to_owned());

    let recent_provider_id = profiles
        .first()
        .and_then(|profile| profile.get("provider"))
        .and_then(|provider| provider.as_str())
        .unwrap_or("openai");

    Ok(Json(json!({
        "providers": [],
        "profiles": profiles,
        "modelTiers": model_tiers,
        "lovecode": ours,
        "workspace": shared,
        "defaultModel": default_model,
        "recentProviderId": recent_provider_id
    })))
}

/// lovecode's own models for the person's current workspace: which their plan
/// has, and how much of the month's use is left.
async fn ours_json(state: &AppState, ws: Uuid) -> AppResult<serde_json::Value> {
    use crate::agent::ours;
    let all = ours::all();
    if all.is_empty() {
        return Ok(json!({ "models": [], "defaultModel": null }));
    }
    let plan = super::plans::of(&state.db, ws).await?;
    let s = super::credits::standing(&state.db, ws).await?;
    let shelves = crate::agent::tiers::shelves(&all);
    let out = super::credits::used_up(&state.db, ws, ours::Room::New).await?.is_some();
    Ok(json!({
        "models": all.iter().zip(shelves).map(|(m, (tier, why, known))| json!({
            // The shelf it stands on, why, and whether it shows before a search.
            "tier": tier, "why": why, "known": known,
            "id": format!("{}/{}", ours::NAME, m.slug), "name": m.name, "description": m.description,
            "minPlan": m.min_plan(), "locked": !m.allows(plan),
            // No credits are left, and it takes some.
            "needsCredits": out && !m.open(plan).any(ours::Ours::needs_none),
            // The ways to it, the one asked first in front. Whose they are
            // stays with the platform's admins.
            // Prices are in millionths of a dollar for a million tokens; the
            // speed is what its last requests here took.
            "providers": if m.allows(plan) { m.open(plan).map(|w| {
                let speed = ours::speed(w.id);
                json!({
                    "id": format!("{}/{}@{}", ours::NAME, m.slug, w.code),
                    "priceIn": w.priced.then_some(w.price_in), "priceOut": w.priced.then_some(w.price_out), "about": w.about, "unlimited": w.unlimited,
                    "firstMs": speed.map(|s| s.first_ms), "perSecond": speed.and_then(|s| s.per_second),
                })
            }).collect::<Vec<_>>() } else { vec![] },
        })).collect::<Vec<_>>(),
        "defaultModel": ours::default_now(&state.db, ws, plan).await,
        "usedPercent": s.percent().round(), "usedMicros": s.used + s.pack_used, "limited": ours::allowance().on,
    }))
}

pub async fn update_provider(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<ProviderRequest>,
) -> AppResult<Json<serde_json::Value>> {
    let user_id = require_user(&state, &headers).await?;
    let provider = payload.provider.unwrap_or_else(|| "openai".to_owned());
    let action = payload.action.unwrap_or_else(|| "connect".to_owned());

    if action == "set-default" {
        let model = payload.model.ok_or_else(|| AppError::BadRequest("model is required".into()))?;
        let provider_for_model = model.split('/').next().unwrap_or(&provider).to_owned();
        let ours = provider_for_model == crate::agent::ours::NAME;
        if ours && model.split_once('/').is_none_or(|(_, s)| crate::agent::ours::get(s).is_none()) {
            return Err(AppError::BadRequest("that lovecode model isn't offered any more".into()));
        }
        sqlx::query("update users set default_model = $2 where id = $1").bind(user_id).bind(ours.then_some(&model)).execute(&state.db).await?;
        sqlx::query("update provider_profiles set default_model = null where user_id = $1")
            .bind(user_id)
            .execute(&state.db)
            .await?;
        sqlx::query(
            "update provider_profiles set default_model = $1, updated_at = now() where user_id = $2 and provider = $3",
        )
        .bind(&model)
        .bind(user_id)
        .bind(&provider_for_model)
        .execute(&state.db)
        .await?;
        audit::write(&state.db, Audit::person(user_id, "provider.default_set").target_named("provider", &provider).after(json!({ "model": model })).req(&headers)).await?;
        return Ok(Json(json!({ "ok": true, "defaultModel": model })));
    }

    let saved = sqlx::query("select api_key_ciphertext, base_url from provider_profiles where user_id = $1 and provider = $2")
        .bind(user_id)
        .bind(&provider)
        .fetch_optional(&state.db)
        .await?;
    // Azure, Vertex and Bedrock: a connection rather than a plain key.
    let fresh_cloud = payload.api_key.is_some() || payload.project_id.is_some() || payload.role_arn.is_some();
    let cloud_conn: Option<(String, String)> = if crate::agent::cloud::is_cloud(&provider) {
        Some(if fresh_cloud {
            cloud_connection(&provider, payload.base_url.as_deref(), payload.api_key.as_deref(), payload.project_id.as_deref(), payload.service_account.as_deref(), payload.role_arn.as_deref(), payload.region.as_deref()).map_err(AppError::BadRequest)?
        } else {
            let r = saved.as_ref().ok_or_else(|| AppError::BadRequest("provider is not connected".into()))?;
            let secret = r.try_get::<Option<String>, _>("api_key_ciphertext")?.map(|k| open_key(&k)).transpose()?.ok_or_else(|| AppError::BadRequest("provider has no saved key".into()))?;
            (secret, r.try_get::<Option<String>, _>("base_url")?.unwrap_or_default())
        })
    } else {
        None
    };
    if let Some((secret, base)) = cloud_conn {
        let model_ids = cloud_models(&provider, &secret, &base, &user_id.to_string()).await?;
        let default_model = payload.model.clone().unwrap_or_else(|| model_ids.first().map(|m| format!("{provider}/{m}")).unwrap_or_else(|| format!("{provider}/manual")));
        let row = sqlx::query(
            "insert into provider_profiles (id, user_id, provider, api_key_ciphertext, models, default_model, base_url)
                 values ($1, $2, $3, $4, $5, $6, $7)
                 on conflict (user_id, provider) do update
                     set api_key_ciphertext = excluded.api_key_ciphertext, base_url = excluded.base_url, models = excluded.models,
                         default_model = coalesce(provider_profiles.default_model, excluded.default_model), updated_at = now()
                 returning id, models, default_model, updated_at",
        )
        .bind(Uuid::now_v7())
        .bind(user_id)
        .bind(&provider)
        .bind(seal_key(&secret)?)
        .bind(json!(model_ids))
        .bind(&default_model)
        .bind(&base)
        .fetch_one(&state.db)
        .await?;
        let persisted_models: serde_json::Value = row.try_get("models")?;
        let persisted_default: Option<String> = row.try_get("default_model")?;
        audit::write(&state.db, Audit::person(user_id, "provider.connected").target_named("provider", &provider).after(json!({ "action": action, "models": persisted_models })).req(&headers)).await?;
        return Ok(Json(json!({
            "ok": true,
            "models": model_ids.iter().map(|id| json!({ "id": id })).collect::<Vec<_>>(),
            "source": "api",
            "defaultModel": persisted_default.clone().unwrap_or(default_model),
            "profile": {
                "profileId": row.try_get::<Uuid, _>("id")?,
                "provider": provider,
                "tokenRef": format!("rust:{}", provider),
                "baseUrl": base,
                "models": persisted_models,
                "defaultModel": persisted_default,
                "updatedAt": row.try_get::<chrono::DateTime<chrono::Utc>, _>("updated_at")?
            }
        })));
    }
    let api_key = if let Some(key) = payload.api_key.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        key.to_owned()
    } else {
        saved
            .as_ref()
            .ok_or_else(|| AppError::BadRequest("provider is not connected".into()))?
            .try_get::<Option<String>, _>("api_key_ciphertext")?
            .filter(|k| !k.is_empty())
            .map(|k| open_key(&k))
            .transpose()?
            .ok_or_else(|| AppError::BadRequest("provider has no saved key".into()))?
    };
    // A new key comes with the endpoint the dialog shows (empty means the
    // provider's own); a refresh keeps the saved one.
    let base_url: Option<String> = if payload.api_key.as_deref().is_some_and(|k| !k.trim().is_empty()) {
        payload.base_url.as_deref().map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned)
    } else {
        saved.as_ref().and_then(|r| r.try_get::<Option<String>, _>("base_url").ok().flatten())
    };
    if let Some(url) = base_url.as_deref() {
        check_custom_endpoint(url).await?;
    }

    // A custom provider: its API style, the header its key goes in and a
    // model per effort tier.
    let custom = provider.starts_with("custom-");
    let style = payload.api_style.as_deref().unwrap_or("openai");
    if !["openai", "anthropic"].contains(&style) {
        return Err(AppError::BadRequest("Pick OpenAI-compatible or Anthropic-compatible.".into()));
    }
    let header = payload.auth_header.as_deref().map(str::trim).filter(|h| !h.is_empty());
    if let Some(h) = header {
        if !valid_header(h) {
            return Err(AppError::BadRequest("Use a header name of letters, numbers and dashes.".into()));
        }
    }
    let tiers = json!({
        "fast": payload.fast_model.as_deref().map(str::trim).filter(|m| !m.is_empty()),
        "deep": payload.deep_model.as_deref().map(str::trim).filter(|m| !m.is_empty()),
    });
    let model_ids = match (custom, base_url.as_deref()) {
        (true, Some(u)) => {
            let mut ids = fetch_custom_models(style, header, &api_key, u).await?;
            // The tier models are the ones it runs with, listed or not.
            for m in [&tiers["deep"], &tiers["fast"]].into_iter().filter_map(|v| v.as_str()) {
                if !ids.iter().any(|x| x == m) {
                    ids.insert(0, m.to_owned());
                }
            }
            ids
        }
        _ => fetch_models(&provider, &api_key, base_url.as_deref()).await?,
    };
    let default_model = payload
        .model
        .unwrap_or_else(|| model_ids.first().map(|model| format!("{provider}/{model}")).unwrap_or_else(|| format!("{provider}/manual")));
    let models_json = json!(model_ids);

    let row = sqlx::query(
        "insert into provider_profiles (id, user_id, provider, api_key_ciphertext, models, default_model, base_url)
             values ($1, $2, $3, $4, $5, $6, $7)
             on conflict (user_id, provider) do update
                 set api_key_ciphertext = coalesce(excluded.api_key_ciphertext, provider_profiles.api_key_ciphertext),
                     base_url = excluded.base_url,
                     models = excluded.models,
                     default_model = coalesce(provider_profiles.default_model, excluded.default_model),
                     facts_at = null,
                     updated_at = now()
             returning id, provider, models, default_model, updated_at",
    )
    .bind(Uuid::now_v7())
    .bind(user_id)
    .bind(&provider)
    .bind(Some(seal_key(&api_key)?))
    .bind(&models_json)
    .bind(&default_model)
    .bind(&base_url)
    .fetch_one(&state.db)
    .await?;
    if custom {
        sqlx::query("update provider_profiles set api_style = $3, auth_header = $4, tier_models = $5 where user_id = $1 and provider = $2")
            .bind(user_id)
            .bind(&provider)
            .bind(style)
            .bind(header)
            .bind(&tiers)
            .execute(&state.db)
            .await?;
    }

    // Their names and prices, for the list that opens next. It goes on
    // without them when the provider is slow.
    if !cfg!(test) {
        let db = state.db.clone();
        let learnt = tokio::spawn(async move { super::own_models::learn(&db, user_id).await });
        _ = tokio::time::timeout(std::time::Duration::from_secs(6), learnt).await;
    }

    let profile_id: Uuid = row.try_get("id")?;
    let persisted_models: serde_json::Value = row.try_get("models")?;
    let persisted_default: Option<String> = row.try_get("default_model")?;
    let updated_at: chrono::DateTime<chrono::Utc> = row.try_get("updated_at")?;
    let models = persisted_models.as_array().cloned().unwrap_or_default();
    // The key itself never goes in the log.
    audit::write(&state.db, Audit::person(user_id, "provider.connected").target_named("provider", &provider).after(json!({ "action": action, "baseUrl": base_url, "models": persisted_models })).req(&headers)).await?;
    Ok(Json(json!({
        "ok": true,
        "models": models.iter().map(|id| json!({ "id": id })).collect::<Vec<_>>(),
        "source": "api",
        "defaultModel": persisted_default.clone().unwrap_or(default_model),
        "profile": {
            "profileId": profile_id,
            "provider": provider,
            "tokenRef": format!("rust:{}", provider),
            "baseUrl": base_url,
            "models": persisted_models,
            "defaultModel": persisted_default,
            "updatedAt": updated_at
        }
    })))
}

/// Encrypts a provider key for `provider_profiles.api_key_ciphertext`.
pub(crate) fn seal_key(plain: &str) -> AppResult<String> {
    crate::tools::encrypt_token(plain).map_err(|_| AppError::Internal("could not encrypt the key".into()))
}

/// The plain provider key from what `provider_profiles.api_key_ciphertext`
/// holds: encrypted, or plain from before keys were encrypted. The error
/// never carries the value.
pub(crate) fn open_key(stored: &str) -> AppResult<String> {
    crate::tools::decrypt_token(stored).map_err(|_| {
        AppError::ServiceUnavailable("the saved provider key can't be read on this server; connect the provider again".into())
    })
}

/// Encrypts provider keys saved in plain text before keys were encrypted.
/// Runs at startup; a row already encrypted is left alone, so each key is
/// encrypted once. The update only lands if the row still holds the value
/// that was read, so a key saved meanwhile is never overwritten.
pub async fn encrypt_plain_provider_keys(db: &sqlx::PgPool) -> anyhow::Result<(u64, u64)> {
    let rows = sqlx::query(
        "select id, api_key_ciphertext from provider_profiles
             where api_key_ciphertext is not null and api_key_ciphertext <> ''",
    )
    .fetch_all(db)
    .await?;
    let (mut sealed, mut unreadable) = (0u64, 0u64);
    for row in rows {
        let id: Uuid = row.try_get("id")?;
        let stored: String = row.try_get("api_key_ciphertext")?;
        if crate::tools::crypto::looks_encrypted(&stored) {
            if !crate::tools::crypto::is_encrypted(&stored) {
                unreadable += 1;
            }
            continue;
        }
        let value = crate::tools::encrypt_token(&stored)?;
        let done = sqlx::query(
            "update provider_profiles set api_key_ciphertext = $1 where id = $2 and api_key_ciphertext = $3",
        )
        .bind(&value)
        .bind(id)
        .bind(&stored)
        .execute(db)
        .await?;
        sealed += done.rows_affected();
    }
    Ok((sealed, unreadable))
}

pub async fn delete_provider_profile(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((provider, _profile_id)): Path<(String, String)>,
) -> AppResult<Json<serde_json::Value>> {
    let user_id = require_user(&state, &headers).await?;
    sqlx::query("delete from provider_profiles where user_id = $1 and provider = $2")
        .bind(user_id)
        .bind(&provider)
        .execute(&state.db)
        .await?;
    audit::write(&state.db, Audit::person(user_id, "provider.removed").target_named("provider", &provider).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// DELETE /providers: every key of this person's, at once.
pub async fn delete_all_providers(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<serde_json::Value>> {
    let user_id = require_user(&state, &headers).await?;
    let gone: Vec<String> = sqlx::query_scalar("delete from provider_profiles where user_id = $1 returning provider").bind(user_id).fetch_all(&state.db).await?;
    for provider in &gone {
        audit::write(&state.db, Audit::person(user_id, "provider.removed").target_named("provider", provider).req(&headers)).await?;
    }
    Ok(Json(json!({ "ok": true, "removed": gone.len() })))
}

/// A user's own endpoint receives their key and is called by the server, so
/// it must be https on a public address: never an internal service or the
/// cloud metadata address. Runs check it again and call it through a client
/// that only connects to public addresses.
pub async fn check_custom_endpoint(url: &str) -> AppResult<()> {
    let owned = url.to_owned();
    let parsed = tokio::task::spawn_blocking(move || crate::agent::net_guard::check_url_blocking(&owned))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
        .map_err(|e| AppError::BadRequest(format!("base URL: {e}")))?;
    if parsed.scheme() != "https" {
        return Err(AppError::BadRequest("base URL must start with https://".into()));
    }
    Ok(())
}

pub(crate) async fn fetch_models(provider: &str, api_key: &str, base_url: Option<&str>) -> AppResult<Vec<String>> {
    // A custom endpoint is fetched through the public-only client.
    let client = if base_url.is_some() { crate::agent::net_guard::client() } else { super::github_app::http() };
    let models = match provider {
        "github-code" => {
            client
                .get("https://api.github.com/user")
                .header("User-Agent", "lovecode")
                .bearer_auth(api_key)
                .send()
                .await
                .map_err(|err| AppError::ServiceUnavailable(format!("github token validation: {err}")))?
                .error_for_status()
                .map_err(|err| AppError::ServiceUnavailable(format!("github token validation: {err}")))?;
            Vec::new()
        }
        "google" if base_url.is_none() => {
            // The key rides in the address, so errors drop the address
            // before they are shown or logged.
            let url = format!("https://generativelanguage.googleapis.com/v1beta/models?key={api_key}");
            let value: serde_json::Value = client.get(url).send().await.map_err(|err| AppError::ServiceUnavailable(format!("model fetch: {}", err.without_url())))?.error_for_status().map_err(|err| AppError::ServiceUnavailable(format!("model fetch: {}", err.without_url())))?.json().await.map_err(|err| AppError::ServiceUnavailable(format!("model parse: {}", err.without_url())))?;
            value.get("models").and_then(|v| v.as_array()).into_iter().flatten().filter_map(|m| m.get("name").and_then(|v| v.as_str()).map(|name| name.trim_start_matches("models/").to_owned())).collect()
        }
        "anthropic" if base_url.is_none() => {
            let value: serde_json::Value = client.get("https://api.anthropic.com/v1/models").header("x-api-key", api_key).header("anthropic-version", "2023-06-01").send().await.map_err(|err| AppError::ServiceUnavailable(format!("model fetch: {err}")))?.error_for_status().map_err(|err| AppError::ServiceUnavailable(format!("model fetch: {err}")))?.json().await.map_err(|err| AppError::ServiceUnavailable(format!("model parse: {err}")))?;
            value.get("data").and_then(|v| v.as_array()).into_iter().flatten().filter_map(|m| m.get("id").and_then(|v| v.as_str()).map(str::to_owned)).collect()
        }
        _ => {
            // A custom base URL comes from the user and receives their key, so
            // it must be a public address (no internal services, no metadata).
            let root = match base_url.map(str::trim).filter(|v| !v.is_empty()) {
                Some(custom) => crate::agent::net_guard::check_url(custom)
                    .map_err(|e| AppError::BadRequest(format!("base URL: {e}")))?
                    .to_string(),
                None => crate::http::agent::provider_base_url(provider),
            };
            let url = format!("{}/models", root.trim_end_matches('/'));
            let value: serde_json::Value = client.get(url).bearer_auth(api_key).send().await.map_err(|err| AppError::ServiceUnavailable(format!("model fetch: {err}")))?.error_for_status().map_err(|err| AppError::ServiceUnavailable(format!("model fetch: {err}")))?.json().await.map_err(|err| AppError::ServiceUnavailable(format!("model parse: {err}")))?;
            value.get("data").and_then(|v| v.as_array()).into_iter().flatten().filter_map(|m| m.get("id").and_then(|v| v.as_str()).map(str::to_owned)).collect()
        }
    };

    Ok(models)
}

/// Longest standing instructions a user can save; they ride along on every run.
const MAX_INSTRUCTIONS: usize = 8_000;

#[derive(Deserialize)]
pub struct PersonaRequest {
    #[serde(default)]
    instructions: String,
}

/// The user's standing instructions for the agent, or an empty string.
pub async fn load_instructions(db: &sqlx::PgPool, user_id: Uuid) -> String {
    sqlx::query_scalar::<_, Option<String>>(
        "select value->>'instructions' from user_preferences where user_id = $1 and key = 'persona'",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await
    .ok()
    .flatten()
    .flatten()
    .unwrap_or_default()
}

/// GET /persona: the user's standing instructions.
pub async fn persona(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<serde_json::Value>> {
    let user_id = require_user(&state, &headers).await?;
    let instructions = load_instructions(&state.db, user_id).await;
    Ok(Json(json!({ "instructions": instructions })))
}

/// PUT /persona: save the user's standing instructions.
pub async fn save_persona(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<PersonaRequest>,
) -> AppResult<Json<serde_json::Value>> {
    let user_id = require_user(&state, &headers).await?;
    let instructions = payload.instructions.trim();
    if instructions.len() > MAX_INSTRUCTIONS {
        return Err(AppError::BadRequest(format!("instructions must be under {MAX_INSTRUCTIONS} characters")));
    }
    sqlx::query(
        "insert into user_preferences (id, user_id, key, value) values ($1, $2, 'persona', $3) \
         on conflict (user_id, key) do update set value = excluded.value, updated_at = now()",
    )
    .bind(Uuid::now_v7())
    .bind(user_id)
    .bind(json!({ "instructions": instructions }))
    .execute(&state.db)
    .await?;
    audit::write(&state.db, Audit::person(user_id, "settings.instructions_saved").after(json!({ "characters": instructions.chars().count() })).req(&headers)).await?;
    Ok(Json(json!({ "instructions": instructions })))
}

/// GET /memory: what the agent has saved with `memory_store`, newest first.
pub async fn memory(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<serde_json::Value>> {
    let user_id = require_user(&state, &headers).await?;
    let rows = sqlx::query(
        "select id, scope, content, updated_at from memories where user_id = $1 order by updated_at desc limit 300",
    )
    .bind(user_id)
    .fetch_all(&state.db)
    .await?;
    let results = rows
        .iter()
        .map(|r| {
            Ok::<_, sqlx::Error>(json!({
                "id": r.try_get::<Uuid, _>("id")?,
                "scope": r.try_get::<String, _>("scope")?,
                "content": r.try_get::<String, _>("content")?,
                "updatedAt": r.try_get::<chrono::DateTime<chrono::Utc>, _>("updated_at")?,
            }))
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(json!({ "results": results })))
}

/// DELETE /memory/{id}: forget one memory.
pub async fn delete_memory(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> AppResult<Json<serde_json::Value>> {
    let user_id = require_user(&state, &headers).await?;
    let done = sqlx::query("delete from memories where id = $1 and user_id = $2")
        .bind(id)
        .bind(user_id)
        .execute(&state.db)
        .await?;
    if done.rows_affected() == 1 {
        audit::write(&state.db, Audit::person(user_id, "memory.deleted").target("memory", id, None).req(&headers)).await?;
    }
    Ok(Json(json!({ "ok": done.rows_affected() == 1 })))
}

pub async fn workspace_files(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<serde_json::Value>> {
    super::perm::authed(&state, &headers).await?;
    Ok(Json(json!({
        "files": {
            "bootstrap": "",
            "soul": "",
            "user": ""
        }
    })))
}

pub async fn save_workspace_file(State(state): State<AppState>, headers: HeaderMap, Json(payload): Json<WorkspaceFileRequest>) -> AppResult<Json<serde_json::Value>> {
    super::perm::authed(&state, &headers).await?;
    Ok(Json(json!({ "ok": true, "kind": payload.kind, "size": payload.content.len() })))
}

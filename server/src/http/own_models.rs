//! What the model list says of models that come with a person's own key or
//! their workspace's: the same things it says of lovecode's own. Names and
//! prices are read from the provider once a day; the speed is what its last
//! requests here took.

use std::{
    collections::HashMap,
    sync::LazyLock,
    time::{Duration, Instant},
};

use dashmap::DashMap;
use serde_json::{Map, Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::agent::{catalog, ours::Speed, tiers};

/// By provider and model.
type Speeds = HashMap<(String, String), Speed>;

/// The middle of the last 200 answers of each model in a workspace. Kept for
/// a minute: every open page asks.
pub async fn speeds(db: &PgPool, ws: Uuid) -> sqlx::Result<Speeds> {
    static KEPT: LazyLock<DashMap<Uuid, (Instant, Speeds)>> = LazyLock::new(DashMap::new);
    const FRESH: Duration = Duration::from_secs(if cfg!(test) { 0 } else { 60 });
    if let Some(k) = KEPT.get(&ws).filter(|k| k.0.elapsed() < FRESH) {
        return Ok(k.1.clone());
    }
    let rows: Vec<(String, String, f64, Option<f64>)> = sqlx::query_as(
        "select provider, model, percentile_cont(0.5) within group (order by ttft_ms),
                percentile_cont(0.5) within group (order by completion_tokens * 1000.0 / (latency_ms - ttft_ms)) filter (where completion_tokens >= 20 and latency_ms - ttft_ms >= 100)
           from (select provider, model, ttft_ms, latency_ms, completion_tokens, row_number() over (partition by provider, model order by created_at desc) as n
                   from provider_requests
                  where workspace_id = $1 and created_at > now() - interval '7 days' and platform_model is null and model is not null and status = 200 and ttft_ms is not null) r
          where n <= 200 group by provider, model having count(*) >= 3",
    )
    .bind(ws)
    .fetch_all(db)
    .await?;
    let all: Speeds = rows.into_iter().map(|(p, m, first, rate)| ((p, m), Speed { first_ms: first.round() as i64, per_second: rate.map(|r| r.round() as i64).filter(|r| *r > 0) })).collect();
    KEPT.retain(|_, k| k.0.elapsed() < FRESH);
    KEPT.insert(ws, (Instant::now(), all.clone()));
    Ok(all)
}

/// What the list shows of one provider's models, by "provider/model".
pub fn describe(provider: &str, models: &[String], facts: &Value, speeds: &Speeds) -> Map<String, Value> {
    let items: Vec<tiers::Item> = models.iter().map(|m| tiers::Item { model: m, said: None, out: facts[m]["out"].as_i64() }).collect();
    // A provider's list was read and doesn't count this one: it can't use
    // tools, or doesn't write.
    let read = facts.as_object().is_some_and(|f| !f.is_empty());
    models
        .iter()
        .zip(tiers::stand(&items))
        .map(|(m, (tier, why, known))| {
            let (f, speed) = (&facts[m], speeds.get(&(provider.to_owned(), m.clone())));
            let fit = !read || !f.is_null();
            let v = json!({
                "tier": tier, "why": if fit { why } else { "may not be able to use tools, which agents need" },
                // One that was used here lately is known, whatever its name.
                "known": speed.is_some() || models.len() <= 20 || (known && fit),
                "name": f["name"], "priceIn": f["in"], "priceOut": f["out"],
                // The provider doesn't say; this is what others ask for it.
                "about": f["about"] == true,
                "firstMs": speed.map(|s| s.first_ms), "perSecond": speed.and_then(|s| s.per_second),
            });
            (format!("{provider}/{m}"), v)
        })
        .collect()
}

/// Reads names and prices of every one of the person's providers it is time
/// for. Aside: nobody waits for it.
pub fn learn_soon(db: &PgPool, user: Uuid) {
    if !cfg!(test) {
        let db = db.clone();
        tokio::spawn(async move {
            if let Err(e) = learn(&db, user).await {
                tracing::warn!("a person's models couldn't be described: {e:#}");
            }
        });
    }
}

pub async fn learn(db: &PgPool, user: Uuid) -> anyhow::Result<()> {
    // Claimed first, so two pages ask once.
    let due = sqlx::query(
        "update provider_profiles set facts_at = now() where user_id = $1 and coalesce(facts_at, '-infinity') < now() - interval '1 day' and coalesce(api_key_ciphertext, '') <> ''
         returning id, provider, base_url, api_style, auth_header, api_key_ciphertext, models",
    )
    .bind(user)
    .fetch_all(db)
    .await?;
    for r in due {
        let provider: String = r.try_get("provider")?;
        if crate::agent::cloud::is_cloud(&provider) || provider == "github-code" {
            continue;
        }
        let own: Option<String> = r.try_get::<Option<String>, _>("base_url")?.filter(|u| !u.trim().is_empty());
        let base = own.unwrap_or_else(|| super::agent::provider_base_url(&provider));
        let style: Option<String> = r.try_get("api_style")?;
        let header: Option<String> = r.try_get("auth_header")?;
        let Ok(key) = super::settings::open_key(&r.try_get::<String, _>("api_key_ciphertext")?) else { continue };
        let style = style.unwrap_or_else(|| if provider == "anthropic" { "anthropic" } else { "openai" }.into());
        let id: Uuid = r.try_get("id")?;
        let found = match catalog::ask(&catalog::At { base_url: &base, api_style: &style, auth_header: header.as_deref(), key: &key }).await {
            Ok(f) => f,
            Err(_) => {
                // It may be down for a moment: again in an hour.
                sqlx::query("update provider_profiles set facts_at = now() - interval '23 hours' where id = $1").bind(id).execute(db).await?;
                continue;
            }
        };
        let others = if found.iter().any(|f| f.price.is_none()) { catalog::usual_prices().await } else { HashMap::new() };
        let facts = facts(&found, &others);
        // Models the provider has added since are offered too.
        let mut models: Vec<String> = serde_json::from_value(r.try_get("models")?)?;
        models.extend(found.into_iter().map(|f| f.id).filter(|i| facts.contains_key(i)).collect::<Vec<_>>());
        let mut seen = std::collections::HashSet::new();
        models.retain(|m| seen.insert(m.clone()));
        sqlx::query("update provider_profiles set model_facts = $2, models = $3 where id = $1").bind(id).bind(Value::Object(facts)).bind(json!(models)).execute(db).await?;
    }
    Ok(())
}

fn facts(found: &[catalog::Found], others: &HashMap<String, catalog::Price>) -> Map<String, Value> {
    found
        .iter()
        .map(|f| {
            let usual = || others.get(&catalog::plain(&f.id)).copied();
            let (price, about) = match f.price {
                Some(p) => (Some(p), false),
                None => (usual(), true),
            };
            (f.id.clone(), json!({ "name": f.name, "in": price.map(|p| p.input), "out": price.map(|p| p.output), "about": about && price.is_some() }))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_persons_own_models_are_told_like_lovecodes() {
        let found = |id: &str, price| catalog::Found { id: id.into(), name: "Flash".into(), maker: String::new(), context: None, price, about: false, sort: 0 };
        let price = |input| catalog::Price { input, output: input * 3, cached: None, written: None };
        let others = [("deepseek-v4.1-flash".to_owned(), price(90_000))].into();
        let f = facts(&[found("deepseek-ai/DeepSeek-V4.1-Flash", None), found("x/own", Some(price(5))), found("x/odd", None)], &others);
        assert_eq!(f["deepseek-ai/DeepSeek-V4.1-Flash"], json!({ "name": "Flash", "in": 90_000, "out": 270_000, "about": true }));
        assert_eq!(f["x/own"]["about"], false);
        assert_eq!(f["x/odd"], json!({ "name": "Flash", "in": null, "out": null, "about": false }));

        let models: Vec<String> = ["deepseek-ai/DeepSeek-V4.1-Flash", "x/own", "x/embed"].map(str::to_owned).into();
        let speeds: Speeds = [(("custom-a".to_owned(), models[0].clone()), Speed { first_ms: 900, per_second: Some(80) })].into();
        let d = describe("custom-a", &models, &Value::Object(f), &speeds);
        let one = &d["custom-a/deepseek-ai/DeepSeek-V4.1-Flash"];
        assert_eq!((&one["firstMs"], &one["priceIn"], &one["about"], &one["known"]), (&json!(900), &json!(90_000), &json!(true), &json!(true)));
        assert!(d["custom-a/x/embed"]["why"].as_str().unwrap().contains("tools"));
        assert!(d["custom-a/x/own"]["firstMs"].is_null());
    }
}

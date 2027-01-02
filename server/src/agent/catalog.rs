//! The models a platform provider has, read from the provider itself. An
//! admin adds a provider and its key; every model of it that can do an
//! agent's work is offered at once, and the list is read again each hour.
//!
//! Prices come from the provider's own list where it names them, or else from
//! models.dev, a public list of what providers charge. Where neither knows,
//! the price stays empty: the tokens are counted, and no number is made up.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use anyhow::{Result, anyhow};
use serde_json::Value;
use sqlx::{PgPool, Row};
use uuid::Uuid;

/// Millionths of a dollar for a million tokens.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Price {
    pub input: i64,
    pub output: i64,
    pub cached: Option<i64>,
    pub written: Option<i64>,
}

#[derive(Clone, Debug)]
pub struct Found {
    pub id: String,
    pub name: String,
    /// Who made it, where the list says.
    pub maker: String,
    pub context: Option<i32>,
    pub price: Option<Price>,
    /// The price is what others usually ask; the provider names none.
    pub about: bool,
    pub sort: i32,
}

/// What models.dev knows of one model.
#[derive(Clone, Debug, Default)]
struct Known {
    name: String,
    tools: bool,
    writes: bool,
    context: Option<i32>,
    price: Option<Price>,
}

type Public = HashMap<String, HashMap<String, Known>>;

/// What was read of models.dev, when, and for which addresses.
struct Prices {
    at: Instant,
    places: HashSet<String>,
    all: Public,
}

/// Families people ask for most, in the order they are shown.
const FAMILIES: [&str; 11] = ["claude", "gpt", "gemini", "grok", "deepseek", "kimi", "qwen", "glm", "minimax", "devstral", "mistral"];

/// Parts of the names of models that don't write: pictures, speech, search.
const NOT: [&str; 24] = [
    "embed", "whisper", "tts", "image", "audio", "moderation", "rerank", "guard", "ocr", "realtime", "transcribe", "speech", "dall-e", "sora", "veo-", "imagen", "babbage", "davinci", "-search", "clip", "stable-diffusion", "flux", "lyria", "live",
];

/* ---------- reading ---------- */

/// A number, or a number in quotes.
fn num(v: &Value) -> Option<f64> {
    v.as_f64().or_else(|| v.as_str()?.trim().parse().ok())
}

/// Lists name a price for one token or for a million of them. No model costs
/// a thousandth of a dollar a token, and none so little for a million.
fn micros(v: f64) -> Option<i64> {
    let v = if v < 0.001 { v * 1e6 } else { v };
    (v.is_finite() && (0.0..=10_000.0).contains(&v)).then(|| (v * 1e6).round() as i64)
}

/// The price the provider's own list gives.
fn own_price(m: &Value) -> Option<Price> {
    let p = &m["pricing"];
    let get = |names: &[&str]| names.iter().find_map(|n| num(&p[*n])).and_then(micros);
    let price = Price {
        input: get(&["prompt", "input"])?,
        output: get(&["completion", "output"])?,
        cached: get(&["input_cache_read", "cached_input", "cache_read"]),
        written: get(&["input_cache_write", "cache_write"]),
    };
    // OpenRouter gives some away and says so in the id. Elsewhere a zero
    // means that nobody filled it in.
    let free = price.input == 0 && price.output == 0;
    (!free || m["id"].as_str().is_some_and(|i| i.ends_with(":free"))).then_some(price)
}

/// `https://api.deepseek.com/v1/` as `api.deepseek.com`.
fn place(url: &str) -> String {
    let u = url.trim().trim_end_matches('/');
    let u = u.split_once("://").map_or(u, |x| x.1);
    u.trim_end_matches("/v1").trim_end_matches('/').to_lowercase()
}

/// Providers models.dev lists without an address.
const PLACES: [(&str, &str); 14] = [
    ("openai", "api.openai.com"),
    ("anthropic", "api.anthropic.com"),
    ("google", "generativelanguage.googleapis.com/v1beta/openai"),
    ("xai", "api.x.ai"),
    ("mistral", "api.mistral.ai"),
    ("groq", "api.groq.com/openai"),
    ("cohere", "api.cohere.ai/compatibility"),
    ("togetherai", "api.together.xyz"),
    ("deepinfra", "api.deepinfra.com/v1/openai"),
    ("cerebras", "api.cerebras.ai"),
    ("perplexity", "api.perplexity.ai"),
    ("fireworks-ai", "api.fireworks.ai/inference"),
    ("vercel", "ai-gateway.vercel.sh"),
    ("alibaba", "dashscope-intl.aliyuncs.com/compatible-mode"),
];

/// Reads the list one provider at a time and keeps only those at `places`:
/// whole, it would take a hundred megabytes, for a few that are used.
fn public<'de, D: serde::Deserializer<'de>>(from: D, places: &HashSet<String>) -> Result<Public, D::Error> {
    struct Read<'a>(&'a HashSet<String>);
    impl<'de> serde::de::Visitor<'de> for Read<'_> {
        type Value = Public;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("providers by their id")
        }
        fn visit_map<A: serde::de::MapAccess<'de>>(self, mut m: A) -> Result<Public, A::Error> {
            let mut all = Public::new();
            while let Some((id, p)) = m.next_entry::<String, Value>()? {
                take(&mut all, self.0, &id, &p);
            }
            Ok(all)
        }
    }
    from.deserialize_map(Read(places))
}

fn take(all: &mut Public, places: &HashSet<String>, id: &str, p: &Value) {
    let at = p["api"].as_str().map(place).or_else(|| PLACES.iter().find(|x| x.0 == id).map(|x| x.1.to_owned()));
    if let Some(at) = at.filter(|a| places.contains(a)) {
        let models = all.entry(at).or_default();
        for (id, m) in p["models"].as_object().into_iter().flatten() {
            let get = |k: &str| num(&m["cost"][k]).filter(|v| (0.0..=10_000.0).contains(v)).map(|v| (v * 1e6).round() as i64);
            let price = get("input").zip(get("output")).filter(|(i, o)| i + o > 0).map(|(input, output)| Price { input, output, cached: get("cache_read"), written: get("cache_write") });
            models.entry(id.clone()).or_insert(Known {
                name: m["name"].as_str().unwrap_or("").trim().to_owned(),
                tools: m["tool_call"].as_bool().unwrap_or(true),
                writes: m.pointer("/modalities/output").and_then(Value::as_array).is_none_or(|o| o.iter().any(|x| x == "text")),
                context: size(&m["limit"]["context"]),
                price,
            });
        }
    }
}

fn size(v: &Value) -> Option<i32> {
    v.as_i64().filter(|c| *c >= 8_000).and_then(|c| i32::try_from(c).ok())
}

/// A model's id as a name: `gpt-6.2-sol` is GPT 6.2 Sol.
fn pretty(id: &str) -> String {
    let id = id.rsplit('/').next().unwrap_or(id);
    let words = id.split(['-', '_', ':']).filter(|w| !w.is_empty()).map(|w| match w {
        "gpt" | "glm" | "oss" => w.to_uppercase(),
        _ => {
            let mut c = w.chars();
            c.next().map(|f| f.to_ascii_uppercase()).into_iter().chain(c).collect()
        }
    });
    words.collect::<Vec<String>>().join(" ")
}

/// `gpt-6-2026-11-02` is `gpt-6`, fixed to a day.
fn undated(id: &str) -> Option<&str> {
    let at = id.len().checked_sub(11)?;
    let (head, day) = (id.get(..at)?, id.get(at..)?);
    (day.starts_with('-') && day.bytes().enumerate().all(|(i, b)| if matches!(i, 0 | 5 | 8) { b == b'-' } else { b.is_ascii_digit() })).then_some(head)
}

/// Can it do an agent's work: write, and call tools?
fn works(m: &Value, id: &str, known: Option<&Known>) -> bool {
    let has = |v: &Value, what: &str| v.as_array().map(|a| a.iter().any(|x| x == what));
    if has(&m["architecture"]["output_modalities"], "text") == Some(false) || m["active"] == false || m["capabilities"]["function_calling"] == false {
        return false;
    }
    if m["type"].as_str().is_some_and(|t| !matches!(t, "chat" | "language" | "model" | "text" | "code")) {
        return false;
    }
    // OpenRouter's batch models answer hours later, at an address of their own.
    if m["endpoints"].as_array().is_some_and(|e| !e.iter().filter_map(Value::as_str).any(|e| e.ends_with("/chat/completions"))) {
        return false;
    }
    if let Some(tools) = has(&m["supported_parameters"], "tools") {
        return tools;
    }
    if let Some(k) = known {
        return k.tools && k.writes;
    }
    let id = id.to_lowercase();
    !NOT.iter().any(|n| id.contains(n))
}

/// The models of a provider's answer, those people ask for most first.
fn read(v: &Value, known: Option<&HashMap<String, Known>>) -> Vec<Found> {
    let list = v["data"].as_array().or_else(|| v["models"].as_array()).or_else(|| v.as_array());
    let id_of = |m: &Value| m["id"].as_str().map(|i| i.trim().trim_start_matches("models/").to_owned()).filter(|i| !i.is_empty() && i.len() <= 200);
    let ids: HashSet<String> = list.into_iter().flatten().filter_map(id_of).collect();
    let mut seen = HashSet::new();
    let mut all: Vec<(usize, i64, Found)> = list
        .into_iter()
        .flatten()
        .filter_map(|m| {
            let id = id_of(m)?;
            let k = known.and_then(|k| k.get(&id));
            if !works(m, &id, k) || undated(&id).is_some_and(|i| ids.contains(i)) || !seen.insert(id.clone()) {
                return None;
            }
            let said = [&m["name"], &m["display_name"]].into_iter().filter_map(Value::as_str).map(str::trim).find(|n| !n.is_empty() && *n != id && !n.contains('/'));
            let full = said.map(str::to_owned).or_else(|| k.map(|k| k.name.clone()).filter(|n| !n.is_empty())).unwrap_or_else(|| pretty(&id));
            // "Anthropic: Claude Sonnet 5.6"
            let (maker, name) = full.split_once(": ").map_or(("", full.as_str()), |(a, b)| (a, b));
            let low = id.to_lowercase();
            let rank = FAMILIES.iter().position(|f| low.contains(f)).unwrap_or(FAMILIES.len());
            let context = ["context_length", "context_window", "max_context_length", "max_input_tokens"].iter().find_map(|c| size(&m[*c])).or_else(|| k.and_then(|k| k.context));
            let found = Found { name: name.chars().take(60).collect::<String>().trim().to_owned(), maker: maker.chars().take(60).collect(), context, price: own_price(m).or_else(|| k.and_then(|k| k.price)), about: false, sort: 0, id };
            Some((rank, m["created"].as_i64().unwrap_or(0), found))
        })
        .collect();
    all.sort_by(|a, b| (a.0, -a.1, &a.2.id).cmp(&(b.0, -b.1, &b.2.id)));
    all.into_iter().enumerate().map(|(n, (rank, _, f))| Found { sort: (rank * 10_000 + n + 1) as i32, ..f }).collect()
}

/* ---------- asking ---------- */

static PUBLIC: LazyLock<Mutex<Option<Arc<Prices>>>> = LazyLock::new(Default::default);

fn known_prices() -> Option<Arc<Prices>> {
    PUBLIC.lock().ok()?.clone()
}

/// Gives the memory a big piece of work used back to the system, which
/// glibc otherwise keeps for later.
fn tidy() {
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    // SAFETY: malloc_trim may be called at any time, from any thread.
    unsafe {
        libc::malloc_trim(0);
    }
}

/// Reads models.dev for the providers at `places`. It is big and at times
/// slow, so this is done aside, once a day: without it prices may be missing
/// for a while, and nobody waits.
async fn read_prices(places: HashSet<String>) -> Option<Arc<Prices>> {
    let res = super::net_guard::client().get("https://models.dev/api.json").header("accept-encoding", "gzip").timeout(Duration::from_secs(120)).send().await.ok()?.error_for_status().ok()?;
    let packed = res.headers().get("content-encoding").is_some_and(|e| e == "gzip");
    let body = res.bytes().await.ok()?;
    let p = tokio::task::spawn_blocking(move || {
        const MOST: u64 = 100_000_000;
        let all = if packed {
            let r = std::io::BufReader::new(std::io::Read::take(flate2::read::GzDecoder::new(&body[..]), MOST));
            public(&mut serde_json::Deserializer::from_reader(r), &places)
        } else {
            public(&mut serde_json::Deserializer::from_slice(&body), &places)
        };
        drop(body);
        tidy();
        Some(Arc::new(Prices { at: Instant::now(), all: all.ok()?, places }))
    })
    .await
    .ok()??;
    *PUBLIC.lock().ok()? = Some(p.clone());
    Some(p)
}

/// Where a provider is, and how it is asked.
pub struct At<'a> {
    pub base_url: &'a str,
    pub api_style: &'a str,
    pub auth_header: Option<&'a str>,
    pub key: &'a str,
}

/// Why a provider's list didn't come.
pub enum Fault {
    /// It doesn't take the key.
    Key,
    Other(String),
}

impl Fault {
    pub fn say(&self) -> String {
        match self {
            Fault::Key => "The provider doesn't take this key.".into(),
            Fault::Other(s) => s.clone(),
        }
    }
}

/// Why a provider refused, for an admin: what to do, and its own words.
fn refusal(status: u16, body: &str, key: &str) -> String {
    let v: Value = serde_json::from_str(body).unwrap_or_default();
    let said = [&v["error"]["message"], &v["message"], &v["error"], &v["detail"]].into_iter().find_map(Value::as_str).unwrap_or_default();
    let said = if key.is_empty() { said.to_owned() } else { said.replace(key, "…") };
    let said: String = super::redact::text(None, &said).split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect();
    let why = match status {
        402 => "The account with this provider is out of balance. Top it up there, then press Refresh models.".to_owned(),
        _ => format!("The provider answered {status} when asked for its models."),
    };
    if said.is_empty() { why } else { format!("{why} It said: {said}") }
}

/// Everything the provider offers that can do an agent's work.
pub async fn ask(at: &At<'_>) -> Result<Vec<Found>, Fault> {
    let anthropic = at.api_style == "anthropic";
    let base = at.base_url.trim_end_matches('/');
    let get = |url: String| async move {
        let req = super::net_guard::client().get(url).timeout(Duration::from_secs(20));
        let req = match at.auth_header.or(anthropic.then_some("x-api-key")) {
            Some(h) if !h.eq_ignore_ascii_case("authorization") => req.header(h, at.key),
            _ => req.bearer_auth(at.key),
        };
        let req = if anthropic { req.header("anthropic-version", "2023-06-01") } else { req };
        let res = req.send().await.map_err(|e| Fault::Other(format!("The provider can't be reached: {}", e.without_url())))?;
        match res.status().as_u16() {
            401 | 403 => Err(Fault::Key),
            200..=299 => res.json::<Value>().await.map_err(|_| Fault::Other("The provider's list of models can't be read.".into())),
            s => Err(Fault::Other(refusal(s, &res.text().await.unwrap_or_default(), at.key))),
        }
    };
    // OpenRouter's list is open to everyone, so the key is tried on its own.
    if base.contains("openrouter.ai") {
        get(format!("{base}/key")).await?;
    }
    let v = get(format!("{base}/models{}", if anthropic { "?limit=1000" } else { "" })).await?;
    let here = place(base);
    let mut known = known_prices();
    // A new address, and the provider names no price itself: worth a moment.
    if known.as_ref().is_none_or(|k| !k.places.contains(&here)) && read(&v, None).iter().all(|f| f.price.is_none()) {
        let places = known.iter().flat_map(|k| k.places.iter().cloned()).chain([here.clone()]).collect();
        known = tokio::time::timeout(Duration::from_secs(8), read_prices(places)).await.ok().flatten().or(known);
    }
    let all = read(&v, known.as_ref().and_then(|k| k.all.get(&here)));
    if all.is_empty() { Err(Fault::Other("The provider names no model that can use tools, which agents need.".into())) } else { Ok(all) }
}

/// A model's own name, whoever serves it: `deepseek-ai/DeepSeek-V4` and
/// `deepseek/deepseek-v4` are one.
pub fn plain(id: &str) -> String {
    id.rsplit('/').next().unwrap_or(id).to_lowercase()
}

/// What models usually cost, by [`plain`] name, from OpenRouter's open list:
/// for providers that name no price.
pub async fn usual_prices() -> HashMap<String, Price> {
    let get = async { super::net_guard::client().get("https://openrouter.ai/api/v1/models").timeout(Duration::from_secs(20)).send().await?.error_for_status()?.json::<Value>().await };
    let Ok(v) = get.await else { return HashMap::new() };
    read(&v, None).into_iter().filter(|f| !f.id.contains(':')).filter_map(|f| Some((plain(&f.id), f.price?))).collect()
}

/// Gives what has no price the usual one, marked as such: a cost that is about
/// right is fairer to everyone than none, which would look like free use.
pub async fn estimate(mut found: Vec<Found>) -> Vec<Found> {
    if found.iter().any(|f| f.price.is_none()) {
        fill(&mut found, &usual_prices().await);
    }
    found
}

fn fill(found: &mut [Found], usual: &HashMap<String, Price>) {
    for f in found.iter_mut().filter(|f| f.price.is_none()) {
        f.price = usual.get(&plain(&f.id)).copied();
        f.about = f.price.is_some();
    }
}

/* ---------- keeping ---------- */

/// "Sonnet 5.6 (fast)" as `sonnet-5.6-fast`.
pub fn slug_of(name: &str) -> String {
    let mut out = String::new();
    for c in name.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() || (c == '.' && !out.is_empty()) {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    out.truncate(50);
    out.trim_end_matches(['-', '.']).to_owned()
}

/// Puts the provider's list into the table: what is new is offered, what is
/// gone isn't any more. An admin's own names, plans and switches stay.
pub async fn keep(db: &PgPool, provider: Uuid, found: &[Found]) -> Result<()> {
    let mut tx = db.begin().await?;
    // Two servers may do this at once, and slugs are for all providers.
    sqlx::query("select pg_advisory_xact_lock(hashtext('platform_models'))").execute(&mut *tx).await?;
    let rows = sqlx::query("select id, model, context_tokens, price_in, price_out, price_cached, price_write, price_about, own_price, by_hand, listed, sort from platform_models where provider_id = $1").bind(provider).fetch_all(&mut *tx).await?;
    let mut taken: HashSet<String> = sqlx::query_scalar::<_, String>("select slug from platform_models").fetch_all(&mut *tx).await?.into_iter().collect();
    let mut have: HashMap<String, Vec<&sqlx::postgres::PgRow>> = HashMap::new();
    for r in &rows {
        have.entry(r.try_get("model")?).or_default().push(r);
    }
    for f in found {
        let Some(old) = have.remove(&f.id) else {
            let base = Some(slug_of(f.id.rsplit('/').next().unwrap_or(&f.id))).filter(|s| !s.is_empty()).unwrap_or_else(|| "model".into());
            let whole = slug_of(&f.id);
            let slug = [base.clone(), whole].into_iter().filter(|s| !s.is_empty()).chain((2..).map(|n| format!("{base}-{n}"))).find(|s| !taken.contains(s)).unwrap_or(base);
            taken.insert(slug.clone());
            sqlx::query("insert into platform_models (id, provider_id, slug, model, name, description, price_in, price_out, price_cached, price_write, context_tokens, sort, price_about) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)")
                .bind(Uuid::now_v7())
                .bind(provider)
                .bind(slug)
                .bind(&f.id)
                .bind(&f.name)
                .bind(&f.maker)
                .bind(f.price.map(|p| p.input))
                .bind(f.price.map(|p| p.output))
                .bind(f.price.and_then(|p| p.cached))
                .bind(f.price.and_then(|p| p.written))
                .bind(f.context)
                .bind(f.sort)
                .bind(f.about)
                .execute(&mut *tx)
                .await?;
            continue;
        };
        for r in old {
            let was = r.try_get::<Option<i64>, _>("price_in")?.zip(r.try_get::<Option<i64>, _>("price_out")?);
            let was = match was {
                Some((input, output)) => Some(Price { input, output, cached: r.try_get("price_cached")?, written: r.try_get("price_write")? }),
                None => None,
            };
            // A price nobody names now is still the last one known.
            // An admin's own, then the provider's, then one it named before, and
            // only then what others ask.
            let was_about: bool = r.try_get("price_about")?;
            let (price, about) = match was {
                Some(_) if r.try_get("own_price")? => (was, false),
                Some(_) if f.price.is_none() || (f.about && !was_about) => (was, was_about),
                _ => (f.price, f.about),
            };
            let by_hand: bool = r.try_get("by_hand")?;
            let had: Option<i32> = r.try_get("context_tokens")?;
            let context = if by_hand { had.or(f.context) } else { f.context.or(had) };
            let sort: i32 = r.try_get("sort")?;
            let new_sort = if by_hand { sort } else { f.sort };
            if price == was && about == was_about && context == had && sort == new_sort && r.try_get("listed")? {
                continue;
            }
            sqlx::query("update platform_models set price_in = $2, price_out = $3, price_cached = $4, price_write = $5, context_tokens = $6, sort = $7, price_about = $8, listed = true, updated_at = now() where id = $1")
                .bind(r.try_get::<Uuid, _>("id")?)
                .bind(price.map(|p| p.input))
                .bind(price.map(|p| p.output))
                .bind(price.and_then(|p| p.cached))
                .bind(price.and_then(|p| p.written))
                .bind(context)
                .bind(new_sort)
                .bind(about)
                .execute(&mut *tx)
                .await?;
        }
    }
    let ids: Vec<&str> = found.iter().map(|f| f.id.as_str()).collect();
    sqlx::query("update platform_models set listed = false, updated_at = now() where provider_id = $1 and listed and not by_hand and model <> all($2)").bind(provider).bind(&ids).execute(&mut *tx).await?;
    sqlx::query("update platform_providers set synced_at = now(), sync_error = null where id = $1").bind(provider).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Asks a saved provider for its models again. Err: why not, for an admin.
pub async fn refresh(db: &PgPool, provider: Uuid) -> Result<()> {
    let r = sqlx::query("select base_url, api_style, auth_header, coalesce(api_key_ciphertext, '') as sealed from platform_providers where id = $1").bind(provider).fetch_one(db).await?;
    let key = crate::http::settings::open_key(&r.try_get::<String, _>("sealed")?).map_err(|e| anyhow!("{e}"))?;
    let (base_url, api_style, header): (String, String, Option<String>) = (r.try_get("base_url")?, r.try_get("api_style")?, r.try_get("auth_header")?);
    match ask(&At { base_url: &base_url, api_style: &api_style, auth_header: header.as_deref(), key: &key }).await {
        Ok(found) => keep(db, provider, &estimate(found).await).await,
        Err(f) => {
            failed(db, provider, &f).await?;
            Err(anyhow!(f.say()))
        }
    }
}

/// Remembers why; the models that are known stay.
pub async fn failed(db: &PgPool, provider: Uuid, why: &Fault) -> Result<()> {
    sqlx::query("update platform_providers set synced_at = now(), sync_error = $2 where id = $1").bind(provider).bind(why.say()).execute(db).await?;
    Ok(())
}

/// Reads every provider's list again each hour, and one that failed (a key
/// without balance, say) every five minutes, so it comes back by itself.
pub fn spawn_jobs(db: PgPool) {
    tokio::spawn(async move {
        loop {
            // Only for the providers there are: with none, nothing is read.
            let urls: Vec<String> = sqlx::query_scalar("select base_url from platform_providers where enabled and coalesce(api_key_ciphertext, '') <> ''").fetch_all(&db).await.unwrap_or_default();
            let places: HashSet<String> = urls.iter().map(|u| place(u)).collect();
            let had = known_prices();
            let new = had.as_ref().is_none_or(|h| !places.is_subset(&h.places));
            let due = !places.is_empty() && (new || had.as_ref().is_some_and(|h| h.at.elapsed() > Duration::from_secs(24 * 3600)));
            if due && read_prices(places).await.is_some() && new {
                // Who was read before the prices came is read once more.
                _ = sqlx::query("update platform_providers p set synced_at = null where sync_error is null and exists (select 1 from platform_models m where m.provider_id = p.id and m.listed and m.price_in is null)").execute(&db).await;
            }
            // Claimed first, so only one server asks.
            let due: Result<Vec<Uuid>, _> = sqlx::query_scalar("update platform_providers set synced_at = now() where enabled and coalesce(api_key_ciphertext, '') <> '' and coalesce(synced_at, '-infinity') < now() - case when sync_error is null then interval '1 hour' else interval '5 minutes' end returning id").fetch_all(&db).await;
            for id in due.unwrap_or_default() {
                match refresh(&db, id).await {
                    Ok(()) => _ = super::ours::load(&db).await,
                    Err(e) => tracing::warn!("a provider's models couldn't be read: {e:#}"),
                }
            }
            tokio::time::sleep(Duration::from_secs(60)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_refusal_says_what_to_do() {
        let none = refusal(402, r#"{"error":{"message":"Your balance is too low for key-123. Top up at https://pay.example","code":"insufficient_balance"}}"#, "key-123");
        assert!(none.contains("out of balance") && none.contains("https://pay.example") && !none.contains("key-123"), "{none}");
        assert_eq!(refusal(500, "<html>", "k"), "The provider answered 500 when asked for its models.");
    }

    #[test]
    fn a_list_with_prices_is_read_whole() {
        let v = json!({ "data": [
            { "id": "vendor/odd", "name": "Vendor: Odd", "created": 9, "supported_parameters": ["tools"], "pricing": { "prompt": "-1", "completion": "-1" } },
            { "id": "anthropic/claude-sonnet-5.6", "name": "Anthropic: Claude Sonnet 5.6", "created": 5, "context_length": 1000000, "supported_parameters": ["tools"],
              "pricing": { "prompt": "0.000003", "completion": "0.000015", "input_cache_read": "0.0000003", "input_cache_write": "0.00000375" } },
            { "id": "vendor/gift:free", "name": "Vendor: Gift (free)", "supported_parameters": ["tools"], "pricing": { "prompt": "0", "completion": "0" } },
            { "id": "vendor/odd:batch", "supported_parameters": ["tools"], "endpoints": ["/api/v1/batches"] },
            { "id": "vendor/talker", "name": "Vendor: Talker", "supported_parameters": ["stop"], "pricing": { "prompt": "0.000001", "completion": "0.000001" } },
            { "id": "vendor/painter", "architecture": { "output_modalities": ["image"] } }
        ] });
        let all = read(&v, None);
        assert_eq!(all.iter().map(|f| f.id.as_str()).collect::<Vec<_>>(), ["anthropic/claude-sonnet-5.6", "vendor/odd", "vendor/gift:free"]);
        assert_eq!((all[0].name.as_str(), all[0].maker.as_str(), all[0].context), ("Claude Sonnet 5.6", "Anthropic", Some(1_000_000)));
        assert_eq!(all[0].price, Some(Price { input: 3_000_000, output: 15_000_000, cached: Some(300_000), written: Some(3_750_000) }));
        assert_eq!(all[1].price, None, "a price of -1 is no price");
        assert_eq!(all[2].price.unwrap().input, 0);
    }

    #[test]
    fn a_list_without_prices_gets_the_public_ones() {
        let list = json!({
            "openai": { "models": { "gpt-6": { "name": "GPT-6", "tool_call": true, "cost": { "input": 1.25, "output": 10, "cache_read": 0.125 }, "limit": { "context": 400000 } }, "gpt-old": { "name": "Old", "tool_call": false } } },
            "deepseek": { "api": "https://api.deepseek.com", "models": { "flash": { "name": "DeepSeek Flash", "tool_call": true, "cost": { "input": 0, "output": 0 } } } },
            "other": { "api": "https://api.other.example/v1", "models": { "x": {} } }
        });
        let places = ["https://api.openai.com/v1", "https://api.deepseek.com"].map(place).into();
        let p = public(list, &places).unwrap();
        assert_eq!(p.len(), 2, "only the providers in use are kept");
        let v = json!({ "data": [{ "id": "gpt-6" }, { "id": "gpt-6-2026-11-02" }, { "id": "gpt-old" }, { "id": "text-embedding-3" }, { "id": "gpt-next" }] });
        let all = read(&v, p.get(&place("https://api.openai.com/v1")));
        assert_eq!(all.iter().map(|f| (f.id.as_str(), f.name.as_str())).collect::<Vec<_>>(), [("gpt-6", "GPT-6"), ("gpt-next", "GPT Next")]);
        assert_eq!((all[0].price.unwrap().input, all[0].context), (1_250_000, Some(400_000)));
        assert_eq!(all[1].price, None);
        let ds = read(&json!({ "data": [{ "id": "flash" }] }), p.get(&place("https://api.deepseek.com/v1/")));
        assert_eq!(ds[0].price, None, "nothing for nothing is a gap in the list");
        let (mut ds, usual) = (ds, [("flash".to_owned(), Price { input: 90_000, output: 300_000, cached: Some(6_000), written: None })].into());
        fill(&mut ds, &usual);
        assert_eq!((ds[0].price.unwrap().cached, ds[0].about), (Some(6_000), true), "the usual price, and marked so");
    }

    #[test]
    fn prices_for_a_million_tokens_are_read_too() {
        let v = json!([{ "id": "a/b", "type": "chat", "display_name": "B", "pricing": { "input": 0.27, "output": 1.1, "cached_input": 0 } }, { "id": "a/c", "type": "image" }]);
        let all = read(&v, None);
        assert_eq!(all.len(), 1);
        assert_eq!((all[0].price.unwrap().input, all[0].price.unwrap().output), (270_000, 1_100_000));
    }
}

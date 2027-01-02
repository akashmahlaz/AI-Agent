//! Vercel: the source goes there and Vercel builds it.
//! https://vercel.com/docs/rest-api

use std::sync::{Arc, LazyLock};
use std::time::Duration;

use dashmap::DashMap;
use futures::{StreamExt, TryStreamExt, stream};
use reqwest::Method;
use serde_json::{Value, json};
use tokio::sync::Mutex;

use super::{Account, Fail, Going, Site, ask, base, http, pack, sha1, slug};

/// A short-lived Vercel access token, until it is close to expiring.
struct Cached {
    token: String,
    expires_at: i64,
}

/// Vercel gives tokens that expire within an hour; keep each installation's
/// until it has a couple of minutes left, then ask for another.
static TOKENS: LazyLock<DashMap<String, Cached>> = LazyLock::new(Default::default);
// One request for a new token at a time per installation.
static TOKEN_LOCKS: LazyLock<DashMap<String, Arc<Mutex<()>>>> = LazyLock::new(Default::default);

fn integration() -> Result<(String, String), Fail> {
    let var = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
    match (var("VERCEL_CLIENT_ID"), var("VERCEL_CLIENT_SECRET")) {
        (Some(id), Some(secret)) => Ok((id, secret)),
        _ => Err("The Vercel integration isn’t set up on this server. Paste a token instead.".into()),
    }
}

async fn fetch_token(id: &str, secret: &str, installation: &str) -> Result<(String, i64), Fail> {
    let form = [("grant_type", "client_credentials"), ("installation_id", installation)];
    let mut left = 3;
    let v = loop {
        let req = http().post(format!("{}/v2/oauth/access_token", base("vercel"))).basic_auth(id, Some(secret)).form(&form);
        match ask(req, "Vercel").await {
            Ok(v) => break v,
            Err(f) if left > 1 && f.passing() => {
                left -= 1;
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
            Err(f) => return Err(f),
        }
    };
    let token = v["access_token"].as_str().filter(|t| !t.is_empty()).ok_or("Vercel didn’t give an access token.")?;
    let life = v["expires_in"].as_i64().filter(|s| *s > 0).ok_or("Vercel didn’t say how long its access token lasts.")?;
    Ok((token.to_owned(), chrono::Utc::now().timestamp() + life))
}

async fn installation_token(installation: &str) -> Result<String, Fail> {
    const FRESH_FOR: i64 = 120;
    let fresh = |c: &Cached| c.expires_at - chrono::Utc::now().timestamp() > FRESH_FOR;
    if let Some(c) = TOKENS.get(installation) {
        if fresh(c.value()) {
            return Ok(c.token.clone());
        }
    }
    let lock = TOKEN_LOCKS.entry(installation.to_owned()).or_insert_with(|| Arc::new(Mutex::new(()))).value().clone();
    let _one = lock.lock().await;
    if let Some(c) = TOKENS.get(installation) {
        if fresh(c.value()) {
            return Ok(c.token.clone());
        }
    }
    let (id, secret) = integration()?;
    let (token, expires_at) = fetch_token(&id, &secret, installation).await?;
    TOKENS.insert(installation.to_owned(), Cached { token: token.clone(), expires_at });
    Ok(token)
}

pub(super) async fn call(key: &Value, method: Method, path: &str) -> Result<reqwest::RequestBuilder, Fail> {
    let token = match key["installation"].as_str().filter(|s| !s.is_empty()) {
        Some(installation) => match installation_token(installation).await {
            Ok(t) => t,
            // Before short-lived tokens a key kept its long-lived token with
            // its installation; keep using it if the token endpoint can't help.
            Err(_) if key["token"].as_str().is_some_and(|t| !t.is_empty()) => key["token"].as_str().unwrap_or_default().to_owned(),
            Err(f) => return Err(f),
        },
        None => key["token"].as_str().unwrap_or_default().to_owned(),
    };
    let r = http().request(method, format!("{}{path}", base("vercel"))).bearer_auth(token);
    Ok(match key["team"].as_str().filter(|t| !t.is_empty()) {
        Some(t) => r.query(&[("teamId", t)]),
        None => r,
    })
}

/// Whose key it is, and which team it deploys to.
pub async fn check(token: &str) -> Result<Account, Fail> {
    let mut key = json!({ "token": token });
    let me = ask(call(&key, Method::GET, "/v2/user").await?, "Vercel").await?;
    let user = &me["user"];
    let teams = ask(call(&key, Method::GET, "/v2/teams").await?, "Vercel").await.unwrap_or(Value::Null);
    let teams = teams["teams"].as_array().cloned().unwrap_or_default();
    // A key made for one team only sees that one.
    let team = teams.iter().find(|t| t["id"] == user["defaultTeamId"]).or_else(|| teams.first());
    key["team"] = team.map(|t| t["id"].clone()).unwrap_or(Value::Null);
    let name = team.and_then(|t| t["name"].as_str()).or(user["username"].as_str()).unwrap_or("Vercel account").to_owned();
    let identity = [&key["team"], &user["id"], &user["username"]].iter().find_map(|v| v.as_str()).unwrap_or(&name).to_owned();
    Ok(Account { key, name, identity, once: None })
}

/// The person agreed on Vercel: its one-time code becomes a connection. What
/// it may do is set on the integration there.
pub async fn exchange(id: &str, secret: &str, code: &str, back: &str) -> Result<Account, Fail> {
    let form = [("client_id", id), ("client_secret", secret), ("code", code), ("redirect_uri", back)];
    let v = ask(http().post(format!("{}/v2/oauth/access_token", base("vercel"))).form(&form), "Vercel").await?;
    let key = match v["installation_id"].as_str().filter(|s| !s.is_empty()) {
        Some(installation) => {
            // Vercel's key that expires within an hour is not used: ask for
            // one for this installation with the integration's own credentials.
            let (token, expires_at) = fetch_token(id, secret, installation).await?;
            TOKENS.insert(installation.to_owned(), Cached { token, expires_at });
            json!({ "team": v["team_id"], "installation": installation })
        }
        None => {
            if v["expires_in"].is_number() {
                return Err("Vercel gave a key that expires, but didn’t say which installation it belongs to. Connect it once more.".into());
            }
            let Some(token) = v["access_token"].as_str().filter(|s| !s.is_empty()) else { return Err("Vercel gave no key.".into()) };
            json!({ "token": token, "team": v["team_id"] })
        }
    };
    let name = match v["team_id"].as_str() {
        Some(t) => ask(call(&key, Method::GET, &format!("/v2/teams/{}", urlencoding::encode(t))).await?, "Vercel").await.ok().and_then(|t| t["name"].as_str().map(str::to_owned)),
        None => ask(call(&key, Method::GET, "/v2/user").await?, "Vercel").await.ok().and_then(|u| u["user"]["username"].as_str().map(str::to_owned)),
    };
    let name = name.unwrap_or_else(|| "Vercel account".into());
    let identity = v["team_id"].as_str().or(v["user_id"].as_str()).unwrap_or(&name).to_owned();
    Ok(Account { key, name, identity, once: None })
}

/// The project on Vercel: the one from last time, or a new one. A name
/// that is taken is someone's other project, so it gets a new name.
async fn project(key: &Value, site: &Site) -> Result<Value, Fail> {
    if let Some(id) = site.remote["projectId"].as_str() {
        match ask(call(key, Method::GET, &format!("/v9/projects/{}", urlencoding::encode(id))).await?, "Vercel").await {
            Ok(_) => return Ok(site.remote.clone()),
            Err(f) if f.missing() => {}
            Err(f) => return Err(f),
        }
    }
    let name = slug(&site.name, 50);
    for n in [name.clone(), format!("{name}-{}", &site.deploy.simple().to_string()[26..])] {
        match ask(call(key, Method::POST, "/v11/projects").await?.json(&json!({ "name": n })), "Vercel").await {
            Ok(v) => return site.remember(json!({ "projectId": v["id"], "name": v["name"] })).await,
            Err(f) if f.status == Some(409) => {}
            Err(f) => return Err(f),
        }
    }
    Err("Vercel already has projects with this name. Rename the project here, then publish again.".into())
}

pub async fn send(key: &Value, site: &Site) -> Result<Going, Fail> {
    let project = project(key, site).await?;
    let id = project["projectId"].as_str().unwrap_or_default().to_owned();
    let path = format!("/v10/projects/{}/env", urlencoding::encode(&id));
    for (name, value) in &site.live {
        let body = json!({ "key": name, "value": value, "type": "sensitive", "target": ["production"] });
        ask(call(key, Method::POST, &path).await?.query(&[("upsert", "true")]).json(&body), "Vercel").await.map_err(|f| Fail { why: format!("Vercel didn’t take the secret {name}: {}", f.why), ..f })?;
    }
    // A plain page is only its own folder; an app may use what is around it.
    let plain = site.app.kind == pack::Kind::Plain;
    let (root, dir) = (site.root.clone(), if plain { site.app.dir.clone() } else { String::new() });
    let mut files = tokio::task::spawn_blocking(move || pack::files(&root, &dir, plain)).await.map_err(Fail::from)?.map_err(Fail::from)?;
    let config = format!("{}vercel.json", if plain || site.app.dir.is_empty() { String::new() } else { format!("{}/", site.app.dir) });
    if site.app.single_page && !files.iter().any(|f| f.path == config) {
        files.push(pack::File { path: config, data: br#"{"rewrites":[{"source":"/(.*)","destination":"/index.html"}]}"#.to_vec() });
    }
    let list: Vec<Value> = files.iter().map(|f| json!({ "file": f.path, "sha": sha1(&f.data), "size": f.data.len() })).collect();
    stream::iter(files)
        .map(|f| async move {
            let r = call(key, Method::POST, "/v2/files").await?.header("content-type", "application/octet-stream").header("x-vercel-digest", sha1(&f.data)).body(f.data);
            ask(r, "Vercel").await.map(|_| ())
        })
        .buffer_unordered(8)
        .try_collect::<()>()
        .await?;
    let framework = match &site.app.kind {
        pack::Kind::Node { framework } => json!(framework),
        pack::Kind::Python { framework } => json!(framework),
        pack::Kind::Plain => Value::Null,
    };
    let mut settings = json!({ "framework": framework });
    if !plain && !site.app.dir.is_empty() {
        settings["rootDirectory"] = json!(site.app.dir);
        settings["sourceFilesOutsideRootDirectory"] = json!(true);
    }
    let body = json!({ "name": project["name"], "project": id, "target": "production", "files": list, "projectSettings": settings });
    let d = ask(call(key, Method::POST, "/v13/deployments").await?.query(&[("skipAutoDetectionConfirmation", "1"), ("forceNew", "1")]).json(&body), "Vercel").await?;
    let Some(deploy) = d["id"].as_str() else { return Err("Vercel didn’t say which deploy it started.".into()) };
    Ok(Going { project, deploy: json!({ "id": deploy }), log_url: d["inspectorUrl"].as_str().map(str::to_owned) })
}

/// Where it stands: None while it builds, else the site's address.
pub async fn look(key: &Value, deploy: &Value) -> Result<Option<String>, Fail> {
    let id = urlencoding::encode(deploy["id"].as_str().unwrap_or_default()).into_owned();
    let d = ask(call(key, Method::GET, &format!("/v13/deployments/{id}")).await?, "Vercel").await?;
    match d["readyState"].as_str().unwrap_or_default() {
        "READY" => {
            // The project's own address, once Vercel moved it to this deploy.
            let own = d["alias"].as_array().into_iter().flatten().filter_map(Value::as_str).min_by_key(|a| a.len());
            let moved = d["aliasAssigned"].as_bool().unwrap_or(d["aliasAssigned"].is_number());
            match own {
                Some(a) if moved => Ok(Some(format!("https://{a}"))),
                _ if d["aliasError"].is_object() => Err(Fail::from(format!("It was built, but Vercel didn’t put it live: {}", d["aliasError"]["message"].as_str().unwrap_or("no reason given")))),
                _ => Ok(None),
            }
        }
        "ERROR" | "CANCELED" => {
            let why = d["errorMessage"].as_str().unwrap_or(if d["readyState"] == "CANCELED" { "The deploy was cancelled on Vercel." } else { "The build failed on Vercel." });
            Err(Fail { why: why.to_owned(), log: log(key, &id).await, ..Fail::default() })
        }
        "BLOCKED" => Err("Vercel blocked this deploy. Its page there says why.".into()),
        _ => Ok(None),
    }
}

async fn log(key: &Value, id: &str) -> String {
    let Ok(r) = call(key, Method::GET, &format!("/v3/deployments/{id}/events")).await else { return String::new() };
    let r = r.query(&[("builds", "1"), ("direction", "backward"), ("limit", "200")]);
    let events = ask(r, "Vercel").await.unwrap_or(Value::Null);
    let mut lines: Vec<&str> = events.as_array().into_iter().flatten().filter_map(|e| e["text"].as_str().or(e["payload"]["text"].as_str())).collect();
    lines.reverse();
    lines.join("\n")
}

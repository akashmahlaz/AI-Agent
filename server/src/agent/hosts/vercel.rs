//! Vercel: the source goes there and Vercel builds it.
//! https://vercel.com/docs/rest-api

use futures::{StreamExt, TryStreamExt, stream};
use reqwest::Method;
use serde_json::{Value, json};

use super::{Fail, Going, Site, ask, base, http, pack, sha1, slug};

pub(super) fn call(key: &Value, method: Method, path: &str) -> reqwest::RequestBuilder {
    let r = http().request(method, format!("{}{path}", base("vercel"))).bearer_auth(key["token"].as_str().unwrap_or_default());
    match key["team"].as_str().filter(|t| !t.is_empty()) {
        Some(t) => r.query(&[("teamId", t)]),
        None => r,
    }
}

/// Whose key it is, and which team it deploys to.
pub async fn check(token: &str) -> Result<(Value, String), Fail> {
    let mut key = json!({ "token": token });
    let me = ask(call(&key, Method::GET, "/v2/user"), "Vercel").await?;
    let user = &me["user"];
    let teams = ask(call(&key, Method::GET, "/v2/teams"), "Vercel").await.unwrap_or(Value::Null);
    let teams = teams["teams"].as_array().cloned().unwrap_or_default();
    // A key made for one team only sees that one.
    let team = teams.iter().find(|t| t["id"] == user["defaultTeamId"]).or_else(|| teams.first());
    key["team"] = team.map(|t| t["id"].clone()).unwrap_or(Value::Null);
    let name = team.and_then(|t| t["name"].as_str()).or(user["username"].as_str()).unwrap_or("Vercel account").to_owned();
    Ok((key, name))
}

/// The person agreed on Vercel: its one-time code becomes a key. What it may
/// do is set on the integration there.
pub async fn exchange(id: &str, secret: &str, code: &str, back: &str) -> Result<(Value, String), Fail> {
    let form = [("client_id", id), ("client_secret", secret), ("code", code), ("redirect_uri", back)];
    let v = ask(http().post(format!("{}/v2/oauth/access_token", base("vercel"))).form(&form), "Vercel").await?;
    let Some(token) = v["access_token"].as_str() else { return Err("Vercel gave no key.".into()) };
    if v["expires_in"].is_number() {
        return Err("The Vercel integration gives keys that expire within an hour. Turn that off in its settings on Vercel.".into());
    }
    let key = json!({ "token": token, "team": v["team_id"], "installation": v["installation_id"] });
    let name = match v["team_id"].as_str() {
        Some(t) => ask(call(&key, Method::GET, &format!("/v2/teams/{}", urlencoding::encode(t))), "Vercel").await.ok().and_then(|t| t["name"].as_str().map(str::to_owned)),
        None => ask(call(&key, Method::GET, "/v2/user"), "Vercel").await.ok().and_then(|u| u["user"]["username"].as_str().map(str::to_owned)),
    };
    Ok((key, name.unwrap_or_else(|| "Vercel account".into())))
}

/// The project on Vercel: the one from last time, or a new one. A name
/// that is taken is someone's other project, so it gets a new name.
async fn project(key: &Value, site: &Site) -> Result<Value, Fail> {
    if let Some(id) = site.remote["projectId"].as_str() {
        match ask(call(key, Method::GET, &format!("/v9/projects/{}", urlencoding::encode(id))), "Vercel").await {
            Ok(_) => return Ok(site.remote.clone()),
            Err(f) if f.missing() => {}
            Err(f) => return Err(f),
        }
    }
    let name = slug(&site.name, 50);
    for n in [name.clone(), format!("{name}-{}", &site.deploy.simple().to_string()[26..])] {
        match ask(call(key, Method::POST, "/v11/projects").json(&json!({ "name": n })), "Vercel").await {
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
        ask(call(key, Method::POST, &path).query(&[("upsert", "true")]).json(&body), "Vercel").await.map_err(|f| Fail { why: format!("Vercel didn’t take the secret {name}: {}", f.why), ..f })?;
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
            let r = call(key, Method::POST, "/v2/files").header("content-type", "application/octet-stream").header("x-vercel-digest", sha1(&f.data)).body(f.data);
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
    let d = ask(call(key, Method::POST, "/v13/deployments").query(&[("skipAutoDetectionConfirmation", "1"), ("forceNew", "1")]).json(&body), "Vercel").await?;
    let Some(deploy) = d["id"].as_str() else { return Err("Vercel didn’t say which deploy it started.".into()) };
    Ok(Going { project, deploy: json!({ "id": deploy }), log_url: d["inspectorUrl"].as_str().map(str::to_owned) })
}

/// Where it stands: None while it builds, else the site's address.
pub async fn look(key: &Value, deploy: &Value) -> Result<Option<String>, Fail> {
    let id = urlencoding::encode(deploy["id"].as_str().unwrap_or_default()).into_owned();
    let d = ask(call(key, Method::GET, &format!("/v13/deployments/{id}")), "Vercel").await?;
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
    let r = call(key, Method::GET, &format!("/v3/deployments/{id}/events")).query(&[("builds", "1"), ("direction", "backward"), ("limit", "200")]);
    let events = ask(r, "Vercel").await.unwrap_or(Value::Null);
    let mut lines: Vec<&str> = events.as_array().into_iter().flatten().filter_map(|e| e["text"].as_str().or(e["payload"]["text"].as_str())).collect();
    lines.reverse();
    lines.join("\n")
}

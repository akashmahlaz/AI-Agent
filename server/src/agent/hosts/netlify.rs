//! Netlify: serves files, so the site is built here first.
//! https://open-api.netlify.com

use futures::{StreamExt, TryStreamExt, stream};
use reqwest::Method;
use serde_json::{Value, json};

use super::{Account, Fail, Going, Site, ask, base, http, sha1, slug};

fn call(key: &Value, method: Method, path: &str) -> reqwest::RequestBuilder {
    http().request(method, format!("{}/api/v1{path}", base("netlify"))).bearer_auth(key["token"].as_str().unwrap_or_default())
}

pub async fn check(token: &str) -> Result<Account, Fail> {
    let key = json!({ "token": token });
    let me = ask(call(&key, Method::GET, "/user"), "Netlify").await?;
    let name = ["full_name", "email"].iter().find_map(|k| me[*k].as_str().filter(|s| !s.is_empty())).unwrap_or("Netlify account").to_owned();
    let identity = me["id"].as_str().unwrap_or(&name).to_owned();
    Ok(Account { key, name, identity, once: None })
}

/// Exchanges a Netlify OAuth authorization code for an access token, then verifies it.
pub async fn exchange(id: &str, secret: &str, code: &str, redirect: &str) -> Result<Account, Fail> {
    let res = ask(
        http()
            .post(format!("{}/oauth/token", base("netlify")))
            .form(&[("grant_type", "authorization_code"), ("client_id", id), ("client_secret", secret), ("code", code), ("redirect_uri", redirect)]),
        "Netlify",
    )
    .await?;
    let token = res["access_token"].as_str().filter(|s| !s.is_empty()).ok_or("Netlify didn’t return an access token.")?;
    check(token).await
}

async fn project(key: &Value, site: &Site) -> Result<Value, Fail> {
    if let Some(id) = site.remote["siteId"].as_str() {
        match ask(call(key, Method::GET, &format!("/sites/{}", urlencoding::encode(id))), "Netlify").await {
            Ok(_) => return Ok(site.remote.clone()),
            Err(f) if f.missing() => {}
            Err(f) => return Err(f),
        }
    }
    // Names are shared by all of Netlify, so the plain one is often taken.
    let name = slug(&site.name, 50);
    let mut last = Fail::default();
    for n in [name.clone(), format!("{name}-{}", &site.deploy.simple().to_string()[24..])] {
        match ask(call(key, Method::POST, "/sites").json(&json!({ "name": n })), "Netlify").await {
            Ok(v) => return site.remember(json!({ "siteId": v["id"], "name": v["name"] })).await,
            Err(f) if f.status == Some(422) => last = f,
            Err(f) => return Err(f),
        }
    }
    Err(last)
}

pub async fn send(key: &Value, site: &Site) -> Result<Going, Fail> {
    let mut files = site.built().await?;
    if site.app.single_page && !files.iter().any(|f| f.path == "_redirects") {
        files.push(super::pack::File { path: "_redirects".into(), data: b"/* /index.html 200\n".to_vec() });
    }
    let project = project(key, site).await?;
    let id = urlencoding::encode(project["siteId"].as_str().unwrap_or_default()).into_owned();
    let sums: serde_json::Map<String, Value> = files.iter().map(|f| (format!("/{}", f.path), json!(sha1(&f.data)))).collect();
    let d = ask(call(key, Method::POST, &format!("/sites/{id}/deploys")).json(&json!({ "files": sums })), "Netlify").await?;
    let Some(deploy) = d["id"].as_str() else { return Err("Netlify didn’t say which deploy it started.".into()) };
    // It asks only for files it hasn't had before, each once.
    let mut wanted: Vec<&str> = d["required"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let mut send = Vec::new();
    for f in files {
        let sum = sha1(&f.data);
        if let Some(i) = wanted.iter().position(|w| *w == sum) {
            wanted.swap_remove(i);
            send.push(f);
        }
    }
    stream::iter(send)
        .map(|f| async move {
            let path = f.path.split('/').map(|p| urlencoding::encode(p).into_owned()).collect::<Vec<_>>().join("/");
            ask(call(key, Method::PUT, &format!("/deploys/{deploy}/files/{path}")).header("content-type", "application/octet-stream").body(f.data), "Netlify").await.map(|_| ())
        })
        .buffer_unordered(8)
        .try_collect::<()>()
        .await?;
    let log_url = d["admin_url"].as_str().map(|a| format!("{a}/deploys/{deploy}"));
    Ok(Going { project, deploy: json!({ "id": deploy }), log_url })
}

pub async fn look(key: &Value, deploy: &Value) -> Result<Option<String>, Fail> {
    let id = urlencoding::encode(deploy["id"].as_str().unwrap_or_default()).into_owned();
    let d = ask(call(key, Method::GET, &format!("/deploys/{id}")), "Netlify").await?;
    match d["state"].as_str().unwrap_or_default() {
        "ready" => Ok(Some(["ssl_url", "url"].iter().find_map(|k| d[*k].as_str()).unwrap_or_default().to_owned())),
        "error" | "rejected" => Err(d["error_message"].as_str().filter(|m| !m.is_empty()).unwrap_or("The deploy failed on Netlify.").into()),
        _ => Ok(None),
    }
}

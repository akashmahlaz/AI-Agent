//! AWS Amplify Hosting, as a manually deployed app: the built site goes
//! there as one zip.
//! https://docs.aws.amazon.com/amplify/hosting/APIReference/

use std::time::SystemTime;

use reqwest::Method;
use serde_json::{Value, json};

use super::{Account, Fail, Going, Site, ask, base, http, slug};
use crate::agent::cloud;

const BRANCH: &str = "main";

/// The key is an access key, or a role in their account that ours may take
/// on: then nothing secret of theirs is kept here.
async fn call(key: &Value, method: Method, path: &str, body: Option<Value>) -> Result<reqwest::RequestBuilder, Fail> {
    let text = |k: &str| key[k].as_str().unwrap_or_default().to_owned();
    let region = text("region");
    let creds = match key["role"].as_str() {
        Some(role) => cloud::assume_role(role, &region, &text("external")).await.map_err(|e| Fail { why: e.to_string(), status: Some(403), ..Fail::default() })?,
        None => cloud::Creds {
            access_key: text("accessKeyId"),
            secret_key: text("secretAccessKey"),
            token: key["sessionToken"].as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned),
            expires: None,
        },
    };
    let url = format!("{}{path}", base("aws").replace("{region}", &region));
    let body = body.map(|b| b.to_string().into_bytes()).unwrap_or_default();
    let extra: &[(&str, &str)] = if body.is_empty() { &[] } else { &[("content-type", "application/json")] };
    let signed = cloud::sign(&creds, &region, "amplify", method.as_str(), &url, extra, &body, SystemTime::now()).map_err(Fail::from)?;
    let r = signed.into_iter().chain(extra.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))).fold(http().request(method, &url), |r, (k, v)| r.header(k, v));
    Ok(if body.is_empty() { r } else { r.body(body) })
}

pub fn valid_region(r: &str) -> bool {
    (9..=20).contains(&r.len()) && r.split('-').count() >= 3 && r.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

pub async fn check(id: &str, secret: &str, session_token: Option<&str>, region: &str) -> Result<Account, Fail> {
    let mut key = json!({ "accessKeyId": id, "secretAccessKey": secret, "region": region });
    let suffix = &id[id.len().saturating_sub(4)..];
    let token = session_token.map(str::trim).filter(|s| !s.is_empty());
    let before = if let Some(tok) = token {
        key["sessionToken"] = json!(tok);
        format!("…{suffix} (session) in {region}")
    } else {
        format!("…{suffix} in {region}")
    };
    ask(call(&key, Method::GET, "/apps?maxResults=1", None).await?, "AWS").await?;
    let creds = cloud::Creds { access_key: id.to_owned(), secret_key: secret.to_owned(), token: token.map(str::to_owned), expires: None };
    // Another key of an account that is here is the same account.
    Ok(match cloud::account_of(&creds, region).await {
        Some(a) => Account { key, name: format!("account {a} in {region}"), identity: format!("{a}:{region}"), once: Some(before) },
        None => Account { key, identity: format!("key {id}:{region}"), name: before, once: None },
    })
}

/// The link that makes the role in their account, on AWS's own page: they
/// look at it and press Create. None: this server has no AWS account to
/// name in it, or no public copy of aws/lovecode-deploy.yaml.
pub fn role_link(external: &str) -> Option<String> {
    let template = std::env::var("LOVECODE_AWS_TEMPLATE_URL").ok().filter(|t| t.starts_with("https://"))?;
    let account = cloud::server_account()?;
    cloud::server_creds().ok()?;
    let e = |s: &str| urlencoding::encode(s).into_owned();
    Some(format!("https://us-east-1.console.aws.amazon.com/cloudformation/home?region=us-east-1#/stacks/create/review?templateURL={}&stackName=lovecode-deploy&param_LovecodeAccount={account}&param_ExternalId={}", e(&template), e(external)))
}

pub async fn check_role(account: &str, region: &str, external: &str) -> Result<Account, Fail> {
    let key = json!({ "role": format!("arn:aws:iam::{account}:role/lovecode-deploy"), "external": external, "region": region });
    ask(call(&key, Method::GET, "/apps?maxResults=1", None).await?, "AWS").await?;
    Ok(Account { key, name: format!("account {account} in {region}"), identity: format!("{account}:{region}"), once: None })
}

async fn project(key: &Value, site: &Site) -> Result<Value, Fail> {
    if let Some(id) = site.remote["appId"].as_str().filter(|_| site.remote["region"] == key["region"]) {
        match ask(call(key, Method::GET, &format!("/apps/{id}"), None).await?, "AWS").await {
            Ok(_) => return Ok(site.remote.clone()),
            Err(f) if f.missing() => {}
            Err(f) => return Err(f),
        }
    }
    let mut body = json!({ "name": slug(&site.name, 100), "platform": "WEB" });
    if site.app.single_page {
        body["customRules"] = json!([{ "source": "/<*>", "target": "/index.html", "status": "404-200" }]);
    }
    let v = ask(call(key, Method::POST, "/apps", Some(body)).await?, "AWS").await?;
    let Some(id) = v["app"]["appId"].as_str() else { return Err("AWS didn’t say which app it made.".into()) };
    ask(call(key, Method::POST, &format!("/apps/{id}/branches"), Some(json!({ "branchName": BRANCH, "stage": "PRODUCTION" }))).await?, "AWS").await?;
    site.remember(json!({ "appId": id, "name": v["app"]["name"], "domain": v["app"]["defaultDomain"], "region": key["region"] })).await
}

pub async fn send(key: &Value, site: &Site) -> Result<Going, Fail> {
    let files = site.built().await?;
    let zipped = tokio::task::spawn_blocking(move || -> std::io::Result<Vec<u8>> {
        let mut zip = crate::http::compliance::Zip::new(Vec::new());
        for f in &files {
            zip.add(&f.path, &f.data)?;
        }
        zip.finish()
    })
    .await
    .map_err(Fail::from)?
    .map_err(Fail::from)?;
    let project = project(key, site).await?;
    let id = project["appId"].as_str().unwrap_or_default().to_owned();
    let at = format!("/apps/{id}/branches/{BRANCH}/deployments");
    let d = ask(call(key, Method::POST, &at, Some(json!({}))).await?, "AWS").await?;
    let (Some(job), Some(to)) = (d["jobId"].as_str(), d["zipUploadUrl"].as_str()) else { return Err("AWS didn’t say where to send the site.".into()) };
    ask(http().put(to).header("content-type", "application/zip").body(zipped), "AWS").await?;
    ask(call(key, Method::POST, &format!("{at}/start"), Some(json!({ "jobId": job }))).await?, "AWS").await?;
    let region = key["region"].as_str().unwrap_or_default();
    Ok(Going {
        deploy: json!({ "id": job, "appId": id, "url": format!("https://{BRANCH}.{}", project["domain"].as_str().unwrap_or_default()) }),
        project,
        log_url: Some(format!("https://{region}.console.aws.amazon.com/amplify/apps/{id}/branches/{BRANCH}/deployments/{job}")),
    })
}

pub async fn look(key: &Value, deploy: &Value) -> Result<Option<String>, Fail> {
    let (app, job) = (deploy["appId"].as_str().unwrap_or_default(), deploy["id"].as_str().unwrap_or_default());
    let v = ask(call(key, Method::GET, &format!("/apps/{app}/branches/{BRANCH}/jobs/{job}"), None).await?, "AWS").await?;
    match v["job"]["summary"]["status"].as_str().unwrap_or_default() {
        "SUCCEED" => Ok(deploy["url"].as_str().map(str::to_owned)),
        s @ ("FAILED" | "CANCELLED") => {
            let why = v["job"]["steps"].as_array().into_iter().flatten().filter_map(|s| s["statusReason"].as_str()).find(|r| !r.is_empty());
            Err(match why {
                Some(w) => Fail::from(format!("AWS: {w}")),
                None if s == "FAILED" => "The deploy failed on AWS.".into(),
                None => "The deploy was cancelled on AWS.".into(),
            })
        }
        _ => Ok(None),
    }
}

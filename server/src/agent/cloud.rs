//! The cloud providers that don't take a plain API key, and the AWS
//! request signing they share with KMS:
//!
//! - Azure OpenAI: the resource endpoint and its key. Requests go to
//!   `{endpoint}/openai/v1` with the key in the `api-key` header; `model`
//!   is the deployment name.
//! - Google Vertex AI: a service account in the customer's project. This
//!   server signs in as its own service account (a JWT signed with its
//!   private key, exchanged at Google's token endpoint) and asks the IAM
//!   Credentials API for a short-lived token of the customer's account,
//!   which the customer allows by giving our account "Service Account
//!   Token Creator" on theirs. Calls go to Vertex's OpenAI-compatible
//!   endpoint with that token.
//! - Amazon Bedrock: an IAM role in the customer's account. This server
//!   assumes it through STS with its own AWS credentials (the external id
//!   is the workspace, or the person for a personal key) and signs each
//!   request to Bedrock's OpenAI-compatible Chat Completions endpoint with
//!   SigV4.
//!
//! SigV4 is written here by hand from AWS's signing documentation, with
//! aws-lc-rs for HMAC-SHA256 and SHA-256.

use std::sync::LazyLock;
use std::time::{Duration, SystemTime};

use anyhow::{Context, Result, anyhow, bail};
use aws_lc_rs::{digest, hmac};
use base64ct::{Base64, Base64UrlUnpadded, Encoding};
use dashmap::DashMap;
use serde_json::{Value, json};

/// The header name that marks a request to be signed with SigV4 instead of
/// carrying a key. Never sent: the signer replaces it.
pub const SIGV4: &str = "x-lc-sigv4";

/// The providers this module resolves.
pub fn is_cloud(provider: &str) -> bool {
    matches!(provider, "azure" | "vertex" | "bedrock")
}

/// Bedrock regions the settings page offers.
pub const BEDROCK_REGIONS: [&str; 3] = ["ap-south-1", "eu-central-1", "us-east-1"];

// ---------------------------------------------------------------------------
// What a connection saves
// ---------------------------------------------------------------------------

/// Azure: the endpoint and key, saved together as the sealed secret.
pub fn azure_secret(endpoint: &str, key: &str) -> Result<(String, String), String> {
    let endpoint = endpoint.trim().trim_end_matches('/');
    let url = url::Url::parse(endpoint).map_err(|_| "Paste the resource endpoint, like https://your-resource.openai.azure.com".to_owned())?;
    let host = url.host_str().unwrap_or("");
    if url.scheme() != "https" || !(host.ends_with(".openai.azure.com") || host.ends_with(".services.ai.azure.com") || host.ends_with(".cognitiveservices.azure.com")) {
        return Err("Paste the resource endpoint, like https://your-resource.openai.azure.com".into());
    }
    if key.trim().len() < 16 {
        return Err("Paste the resource's key.".into());
    }
    Ok((key.trim().to_owned(), format!("https://{host}/openai/v1")))
}

/// Vertex: the project and the service account, as the sealed secret.
pub fn vertex_secret(project: &str, email: &str) -> Result<String, String> {
    let project = project.trim();
    let email = email.trim();
    if project.len() < 6 || project.len() > 30 || !project.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
        return Err("Paste the project ID, like kirana-prod.".into());
    }
    if !email.ends_with(".iam.gserviceaccount.com") || !email.contains('@') {
        return Err("Paste the service account email, like agents@your-project.iam.gserviceaccount.com".into());
    }
    Ok(json!({ "project": project, "email": email }).to_string())
}

pub fn vertex_base(project: &str) -> String {
    format!("https://aiplatform.googleapis.com/v1/projects/{project}/locations/global/endpoints/openapi")
}

/// Bedrock: the role and region, as the sealed secret.
pub fn bedrock_secret(role_arn: &str, region: &str) -> Result<(String, String), String> {
    let role = role_arn.trim();
    static ARN: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^arn:aws[a-z-]*:iam::\d{12}:role/[\w+=,.@/-]{1,128}$").expect("role arn"));
    if !ARN.is_match(role) {
        return Err("Paste the role ARN, like arn:aws:iam::123456789012:role/agents".into());
    }
    if !BEDROCK_REGIONS.contains(&region) {
        return Err("Pick a region.".into());
    }
    Ok((json!({ "roleArn": role, "region": region }).to_string(), bedrock_base(region)))
}

pub fn bedrock_base(region: &str) -> String {
    format!("https://bedrock-runtime.{region}.amazonaws.com/openai/v1")
}

// ---------------------------------------------------------------------------
// Turning a saved secret into a request's key
// ---------------------------------------------------------------------------

/// What a request to the provider carries: the key (or token, or signing
/// credentials) and the header it goes in.
pub struct Access {
    pub key: String,
    pub header: Option<String>,
    /// Short-lived values made for this call, for the run's redaction list.
    pub minted: Vec<String>,
}

/// The key a request to `provider` carries, from what was saved. `who` is
/// the external id for an assumed role.
pub async fn access(provider: &str, saved: &str, who: &str) -> Result<Access> {
    match provider {
        "azure" => Ok(Access { key: saved.to_owned(), header: Some("api-key".into()), minted: vec![] }),
        "vertex" => {
            let v: Value = serde_json::from_str(saved).context("the saved Vertex connection")?;
            let email = v["email"].as_str().ok_or_else(|| anyhow!("the saved Vertex connection has no service account"))?;
            let token = vertex_token(email).await?;
            Ok(Access { key: token.clone(), header: None, minted: vec![token] })
        }
        "bedrock" => {
            let v: Value = serde_json::from_str(saved).context("the saved Bedrock connection")?;
            let role = v["roleArn"].as_str().ok_or_else(|| anyhow!("the saved Bedrock connection has no role"))?;
            let region = v["region"].as_str().unwrap_or("us-east-1");
            let c = assume_role(role, region, who).await?;
            let key = format!("{}\n{}\n{}\n{}\nbedrock", c.access_key, c.secret_key, c.token.clone().unwrap_or_default(), region);
            Ok(Access { key, header: Some(SIGV4.into()), minted: vec![c.secret_key, c.token.unwrap_or_default()] })
        }
        _ => Ok(Access { key: saved.to_owned(), header: None, minted: vec![] }),
    }
}

/// Signs `req` (already carrying the body `body`) when its key says to:
/// the key is "access\nsecret\ntoken\nregion\nservice".
pub fn sign_if_needed(req: reqwest::RequestBuilder, method: &str, url: &str, key: &str, header: Option<&str>, body: &[u8], content_type: &str) -> Result<reqwest::RequestBuilder> {
    if header != Some(SIGV4) {
        return Ok(req);
    }
    let mut parts = key.split('\n');
    let creds = Creds {
        access_key: parts.next().unwrap_or("").to_owned(),
        secret_key: parts.next().unwrap_or("").to_owned(),
        token: parts.next().filter(|t| !t.is_empty()).map(str::to_owned),
        expires: None,
    };
    let region = parts.next().unwrap_or("us-east-1");
    let service = parts.next().unwrap_or("bedrock");
    let headers = sign(&creds, region, service, method, url, &[("content-type", content_type)], body, SystemTime::now())?;
    Ok(headers.into_iter().fold(req, |r, (k, v)| r.header(k, v)))
}

/// Models a connection can use, read from the provider.
pub async fn models(provider: &str, saved: &str, who: &str) -> Result<Vec<String>> {
    let client = crate::agent::net_guard::client();
    match provider {
        "azure" => bail!("azure models are read through the OpenAI-compatible list"),
        "vertex" => {
            let token = access(provider, saved, who).await?.key;
            let resp = client
                .get("https://aiplatform.googleapis.com/v1beta1/publishers/google/models?pageSize=200")
                .bearer_auth(&token)
                .send()
                .await
                .context("asking Vertex AI for its models")?;
            let status = resp.status();
            let body: Value = resp.json().await.unwrap_or(Value::Null);
            if !status.is_success() {
                bail!("Vertex AI answered {status}: {}", body.pointer("/error/message").and_then(Value::as_str).unwrap_or(""));
            }
            Ok(body["publisherModels"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|m| m["name"].as_str())
                .filter_map(|n| n.strip_prefix("publishers/google/models/"))
                .map(|m| format!("google/{m}"))
                .collect())
        }
        "bedrock" => {
            let v: Value = serde_json::from_str(saved)?;
            let region = v["region"].as_str().unwrap_or("us-east-1");
            let role = v["roleArn"].as_str().unwrap_or("");
            let c = assume_role(role, region, who).await?;
            let url = format!("https://bedrock.{region}.amazonaws.com/foundation-models?byInferenceType=ON_DEMAND&byOutputModality=TEXT");
            let headers = sign(&c, region, "bedrock", "GET", &url, &[], b"", SystemTime::now())?;
            let resp = headers.into_iter().fold(client.get(&url), |r, (k, v)| r.header(k, v)).send().await.context("asking Bedrock for its models")?;
            let status = resp.status();
            let body: Value = resp.json().await.unwrap_or(Value::Null);
            if !status.is_success() {
                bail!("Bedrock answered {status}: {}", body["message"].as_str().or(body["Message"].as_str()).unwrap_or(""));
            }
            Ok(body["modelSummaries"].as_array().into_iter().flatten().filter_map(|m| m["modelId"].as_str().map(str::to_owned)).collect())
        }
        _ => Ok(vec![]),
    }
}

// ---------------------------------------------------------------------------
// AWS: credentials, STS and SigV4
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct Creds {
    pub access_key: String,
    pub secret_key: String,
    pub token: Option<String>,
    pub expires: Option<chrono::DateTime<chrono::Utc>>,
}

/// This server's own AWS credentials, from its environment.
pub fn server_creds() -> Result<Creds> {
    let access = std::env::var("AWS_ACCESS_KEY_ID").or_else(|_| std::env::var("AWS_ACCESS_KEY")).map_err(|_| anyhow!("this server has no AWS credentials set up"))?;
    let secret = std::env::var("AWS_SECRET_ACCESS_KEY").or_else(|_| std::env::var("AWS_SECRET_KEY")).map_err(|_| anyhow!("this server has no AWS credentials set up"))?;
    Ok(Creds { access_key: access, secret_key: secret, token: std::env::var("AWS_SESSION_TOKEN").ok().filter(|t| !t.is_empty()), expires: None })
}

/// The account this server's credentials belong to, for key policies the
/// admin pastes ("arn:aws:iam::<account>:root"), when it is set.
pub fn server_account() -> Option<String> {
    std::env::var("LOVECODE_AWS_ACCOUNT_ID").ok().filter(|a| a.len() == 12 && a.chars().all(|c| c.is_ascii_digit()))
}

/// Assumed roles, kept until five minutes before they expire.
static ROLES: LazyLock<DashMap<String, Creds>> = LazyLock::new(DashMap::new);

/// Credentials of `role`, assumed with this server's own and `external_id`.
pub async fn assume_role(role: &str, region: &str, external_id: &str) -> Result<Creds> {
    let cache_key = format!("{role}|{region}|{external_id}");
    if let Some(c) = ROLES.get(&cache_key).filter(|c| c.expires.is_some_and(|e| e - chrono::Utc::now() > chrono::Duration::minutes(5))) {
        return Ok(c.clone());
    }
    let form = format!(
        "Action=AssumeRole&DurationSeconds=3600&ExternalId={}&RoleArn={}&RoleSessionName=lovecode&Version=2011-06-15",
        uri_encode(external_id, true),
        uri_encode(role, true)
    );
    let (status, text) = sts(&server_creds()?, region, form).await.context("asking AWS STS to assume the role")?;
    if !status.is_success() {
        let code = xml_value(&text, "Code").unwrap_or_else(|| status.to_string());
        bail!("AWS refused to let us assume the role ({code}). Let this server's account assume it, with external id {external_id}.");
    }
    let creds = Creds {
        access_key: xml_value(&text, "AccessKeyId").ok_or_else(|| anyhow!("STS answered without credentials"))?,
        secret_key: xml_value(&text, "SecretAccessKey").ok_or_else(|| anyhow!("STS answered without credentials"))?,
        token: xml_value(&text, "SessionToken"),
        expires: xml_value(&text, "Expiration").and_then(|e| chrono::DateTime::parse_from_rfc3339(&e).ok()).map(|d| d.with_timezone(&chrono::Utc)),
    };
    ROLES.insert(cache_key, creds.clone());
    Ok(creds)
}

/// One signed question to AWS STS: its status and its answer.
async fn sts(me: &Creds, region: &str, form: String) -> Result<(reqwest::StatusCode, String)> {
    let stand_in = super::hosts::sts();
    let url = stand_in.clone().unwrap_or_else(|| format!("https://sts.{region}.amazonaws.com/"));
    let ct = "application/x-www-form-urlencoded; charset=utf-8";
    let headers = sign(me, region, "sts", "POST", &url, &[("content-type", ct)], form.as_bytes(), SystemTime::now())?;
    let resp = headers
        .into_iter()
        .fold(if stand_in.is_some() { reqwest::Client::new().post(&url) } else { crate::agent::net_guard::client().post(&url) }, |r, (k, v)| r.header(k, v))
        .header("content-type", ct)
        .body(form)
        .send()
        .await?;
    let status = resp.status();
    Ok((status, resp.text().await.unwrap_or_default()))
}

/// The number of the AWS account a key belongs to. Every key may ask that.
pub async fn account_of(key: &Creds, region: &str) -> Option<String> {
    let (status, text) = sts(key, region, "Action=GetCallerIdentity&Version=2011-06-15".into()).await.ok()?;
    status.is_success().then(|| xml_value(&text, "Account")).flatten().filter(|a| a.len() == 12)
}

/// The text of the first `<tag>…</tag>` in an XML answer.
fn xml_value(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&format!("</{tag}>"))? + start;
    Some(html_escape::decode_html_entities(&xml[start..end]).into_owned())
}

/// URI-encodes per SigV4: everything but A-Z a-z 0-9 - . _ ~, and `/` too
/// unless `slash` is false.
pub fn uri_encode(s: &str, slash: bool) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') || (b == b'/' && !slash) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn sha256_hex(data: &[u8]) -> String {
    hex(digest::digest(&digest::SHA256, data).as_ref())
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, key), data).as_ref().to_vec()
}

/// The headers that sign one request with SigV4 (Authorization, X-Amz-Date,
/// and X-Amz-Security-Token for temporary credentials). `extra` are other
/// headers the request sends that should be signed (content-type,
/// x-amz-target); the caller still sends them itself.
#[allow(clippy::too_many_arguments)]
pub fn sign(c: &Creds, region: &str, service: &str, method: &str, url: &str, extra: &[(&str, &str)], body: &[u8], now: SystemTime) -> Result<Vec<(String, String)>> {
    let u = url::Url::parse(url).context("signing an address")?;
    let host = match u.port() {
        Some(p) => format!("{}:{p}", u.host_str().unwrap_or("")),
        None => u.host_str().unwrap_or("").to_owned(),
    };
    let t: chrono::DateTime<chrono::Utc> = now.into();
    let amz_date = t.format("%Y%m%dT%H%M%SZ").to_string();
    let date = t.format("%Y%m%d").to_string();

    // Canonical URI: each segment of the (already encoded) path encoded
    // again, as every service but S3 expects.
    let path = if u.path().is_empty() { "/" } else { u.path() };
    let canonical_uri = path.split('/').map(|seg| uri_encode(&percent_decode(seg), true)).map(|seg| uri_encode(&seg, true)).collect::<Vec<_>>().join("/");
    let mut query: Vec<(String, String)> = u.query_pairs().map(|(k, v)| (uri_encode(&k, true), uri_encode(&v, true))).collect();
    query.sort();
    let canonical_query = query.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&");

    let mut headers: Vec<(String, String)> = vec![("host".into(), host), ("x-amz-date".into(), amz_date.clone())];
    if let Some(tok) = &c.token {
        headers.push(("x-amz-security-token".into(), tok.clone()));
    }
    for (k, v) in extra {
        headers.push((k.to_ascii_lowercase(), v.split_whitespace().collect::<Vec<_>>().join(" ")));
    }
    headers.sort();
    let canonical_headers: String = headers.iter().map(|(k, v)| format!("{k}:{v}\n")).collect();
    let signed_headers = headers.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>().join(";");
    let canonical = format!("{method}\n{canonical_uri}\n{canonical_query}\n{canonical_headers}\n{signed_headers}\n{}", sha256_hex(body));

    let scope = format!("{date}/{region}/{service}/aws4_request");
    let to_sign = format!("AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}", sha256_hex(canonical.as_bytes()));
    let k_date = hmac_sha256(format!("AWS4{}", c.secret_key).as_bytes(), date.as_bytes());
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, service.as_bytes());
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let signature = hex(&hmac_sha256(&k_signing, to_sign.as_bytes()));

    let mut out = vec![
        ("authorization".to_owned(), format!("AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed_headers}, Signature={signature}", c.access_key)),
        ("x-amz-date".to_owned(), amz_date),
    ];
    if let Some(tok) = &c.token {
        out.push(("x-amz-security-token".into(), tok.clone()));
    }
    Ok(out)
}

fn percent_decode(s: &str) -> String {
    urlencoding::decode(s).map(|c| c.into_owned()).unwrap_or_else(|_| s.to_owned())
}

/// One call to an AWS JSON service (KMS): the answer's JSON, or the
/// service's error name and message.
pub async fn aws_json(c: &Creds, region: &str, service: &str, target: &str, body: &Value) -> Result<Value, (String, String)> {
    let url = format!("https://{service}.{region}.amazonaws.com/");
    let bytes = serde_json::to_vec(body).map_err(|e| ("ClientError".to_owned(), e.to_string()))?;
    let ct = "application/x-amz-json-1.1";
    let headers = sign(c, region, service, "POST", &url, &[("content-type", ct), ("x-amz-target", target)], &bytes, SystemTime::now()).map_err(|e| ("ClientError".to_owned(), e.to_string()))?;
    let resp = headers
        .into_iter()
        .fold(crate::agent::net_guard::client().post(&url), |r, (k, v)| r.header(k, v))
        .header("content-type", ct)
        .header("x-amz-target", target)
        .timeout(Duration::from_secs(10))
        .body(bytes)
        .send()
        .await
        .map_err(|e| ("NotAnswering".to_owned(), e.without_url().to_string()))?;
    let status = resp.status();
    let v: Value = resp.json().await.unwrap_or(Value::Null);
    if status.is_success() {
        return Ok(v);
    }
    let kind = v["__type"].as_str().unwrap_or("Error").rsplit('#').next().unwrap_or("Error").to_owned();
    let msg = v["message"].as_str().or(v["Message"].as_str()).unwrap_or("").to_owned();
    Err((if kind == "Error" { format!("HTTP{}", status.as_u16()) } else { kind }, msg))
}

// ---------------------------------------------------------------------------
// Google: this server's service account and impersonation
// ---------------------------------------------------------------------------

/// Tokens by the account they are for, with when they expire.
static GOOGLE: LazyLock<DashMap<String, (String, chrono::DateTime<chrono::Utc>)>> = LazyLock::new(DashMap::new);

fn fresh(email: &str) -> Option<String> {
    GOOGLE.get(email).filter(|t| t.1 - chrono::Utc::now() > chrono::Duration::minutes(5)).map(|t| t.0.clone())
}

/// This server's own service account key (JSON), from the environment.
fn server_google_key() -> Result<Value> {
    let raw = match std::env::var("LOVECODE_GOOGLE_SERVICE_ACCOUNT_JSON") {
        Ok(v) if !v.trim().is_empty() => v,
        _ => {
            let path = std::env::var("GOOGLE_APPLICATION_CREDENTIALS").map_err(|_| anyhow!("this server has no Google service account set up"))?;
            std::fs::read_to_string(path).context("reading this server's Google service account")?
        }
    };
    serde_json::from_str(&raw).context("this server's Google service account")
}

/// The service account this server signs in as, for the page's hint.
pub fn server_google_account() -> Option<String> {
    server_google_key().ok().and_then(|v| v["client_email"].as_str().map(str::to_owned))
}

/// This server's own access token (JWT bearer grant, RS256).
async fn server_google_token() -> Result<String> {
    let key = server_google_key()?;
    let email = key["client_email"].as_str().ok_or_else(|| anyhow!("the Google service account has no client_email"))?.to_owned();
    if let Some(t) = fresh(&email) {
        return Ok(t);
    }
    let pem = key["private_key"].as_str().ok_or_else(|| anyhow!("the Google service account has no private_key"))?;
    let token_uri = key["token_uri"].as_str().unwrap_or("https://oauth2.googleapis.com/token").to_owned();
    let b64: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
    let der = Base64::decode_vec(b64.trim()).map_err(|_| anyhow!("the Google service account key can't be read"))?;
    let pair = aws_lc_rs::signature::RsaKeyPair::from_pkcs8(&der).map_err(|_| anyhow!("the Google service account key can't be read"))?;
    let now = chrono::Utc::now().timestamp();
    let head = Base64UrlUnpadded::encode_string(br#"{"alg":"RS256","typ":"JWT"}"#);
    let claims = json!({ "iss": email, "scope": "https://www.googleapis.com/auth/cloud-platform", "aud": token_uri, "iat": now, "exp": now + 3600 });
    let body = Base64UrlUnpadded::encode_string(claims.to_string().as_bytes());
    let input = format!("{head}.{body}");
    let mut sig = vec![0u8; pair.public_modulus_len()];
    pair.sign(&aws_lc_rs::signature::RSA_PKCS1_SHA256, &aws_lc_rs::rand::SystemRandom::new(), input.as_bytes(), &mut sig).map_err(|_| anyhow!("could not sign the Google sign-in"))?;
    let jwt = format!("{input}.{}", Base64UrlUnpadded::encode_string(&sig));
    let resp = crate::agent::net_guard::client()
        .post(&token_uri)
        .form(&[("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"), ("assertion", jwt.as_str())])
        .send()
        .await
        .context("signing in to Google")?;
    let status = resp.status();
    let v: Value = resp.json().await.unwrap_or(Value::Null);
    let token = v["access_token"].as_str().filter(|_| status.is_success()).ok_or_else(|| anyhow!("Google refused this server's sign-in ({status})"))?.to_owned();
    let secs = v["expires_in"].as_i64().unwrap_or(3600);
    GOOGLE.insert(email, (token.clone(), chrono::Utc::now() + chrono::Duration::seconds(secs)));
    Ok(token)
}

/// A short-lived token of the customer's service account `email`.
pub async fn vertex_token(email: &str) -> Result<String> {
    if let Some(t) = fresh(email) {
        return Ok(t);
    }
    let mine = server_google_token().await?;
    let url = format!("https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/{}:generateAccessToken", uri_encode(email, true));
    let resp = crate::agent::net_guard::client()
        .post(&url)
        .bearer_auth(&mine)
        .json(&json!({ "scope": ["https://www.googleapis.com/auth/cloud-platform"], "lifetime": "3600s" }))
        .send()
        .await
        .context("asking Google for the service account's token")?;
    let status = resp.status();
    let v: Value = resp.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        let who = server_google_account().unwrap_or_else(|| "this server's service account".into());
        bail!("Google refused ({status}). Give {who} the Service Account Token Creator role on {email}.");
    }
    let token = v["accessToken"].as_str().ok_or_else(|| anyhow!("Google answered without a token"))?.to_owned();
    let expires = v["expireTime"].as_str().and_then(|e| chrono::DateTime::parse_from_rfc3339(e).ok()).map(|d| d.with_timezone(&chrono::Utc)).unwrap_or_else(|| chrono::Utc::now() + chrono::Duration::minutes(55));
    GOOGLE.insert(email.to_owned(), (token.clone(), expires));
    Ok(token)
}

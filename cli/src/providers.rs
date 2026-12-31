//! Who can think for love, how each one is reached, and which models they
//! have. The addresses are the server's own (server/src/http/agent.rs).

use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use futures::StreamExt;
use reqwest::{Client, StatusCode};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use crate::config::var;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum How {
    /// A key that is pasted.
    Key,
    /// A yes in the browser, which gives a key.
    Browser,
    /// A server on this computer.
    Local,
    /// An address of the person's own.
    Own,
    /// lovecode's own models, with the person's sign-in there.
    Cloud,
}

pub struct Provider {
    pub id: &'static str,
    pub name: &'static str,
    pub how: How,
    base: &'static str,
    /// Where a key is made.
    pub keys: &'static str,
    /// How its keys begin.
    mark: &'static str,
    /// The variable a shell keeps its key in.
    pub shell: &'static str,
}

const fn keyed(id: &'static str, name: &'static str, base: &'static str, keys: &'static str, mark: &'static str, shell: &'static str) -> Provider {
    Provider { id, name, how: How::Key, base, keys, mark, shell }
}

/// lovecode itself, as a provider.
pub const CLOUD: &str = "lovecode";

pub static PROVIDERS: [Provider; 18] = [
    Provider { how: How::Cloud, ..keyed(CLOUD, "lovecode", "", "", "", "") },
    Provider { how: How::Browser, ..keyed("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", "https://openrouter.ai/keys", "sk-or-", "OPENROUTER_API_KEY") },
    Provider { ..keyed("anthropic", "Anthropic", "https://api.anthropic.com/v1", "https://platform.claude.com/settings/keys", "sk-ant-", "ANTHROPIC_API_KEY") },
    Provider { ..keyed("openai", "OpenAI", "https://api.openai.com/v1", "https://platform.openai.com/api-keys", "sk-", "OPENAI_API_KEY") },
    Provider { ..keyed("google", "Google", "https://generativelanguage.googleapis.com/v1beta/openai", "https://aistudio.google.com/apikey", "AIza", "GEMINI_API_KEY") },
    Provider { how: How::Local, ..keyed("ollama", "Ollama", "http://127.0.0.1:11434/v1", "https://ollama.com/download", "", "") },
    Provider { how: How::Local, ..keyed("lmstudio", "LM Studio", "http://127.0.0.1:1234/v1", "https://lmstudio.ai", "", "") },
    Provider { ..keyed("xai", "xAI", "https://api.x.ai/v1", "https://console.x.ai", "xai-", "XAI_API_KEY") },
    keyed("deepseek", "DeepSeek", "https://api.deepseek.com/v1", "https://platform.deepseek.com/api_keys", "", "DEEPSEEK_API_KEY"),
    keyed("mistral", "Mistral", "https://api.mistral.ai/v1", "https://console.mistral.ai/api-keys", "", "MISTRAL_API_KEY"),
    keyed("groq", "Groq", "https://api.groq.com/openai/v1", "https://console.groq.com/keys", "gsk_", "GROQ_API_KEY"),
    keyed("qwen", "Qwen", "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", "https://modelstudio.console.alibabacloud.com", "", "DASHSCOPE_API_KEY"),
    keyed("minimax", "MiniMax", "https://api.minimax.io/v1", "https://platform.minimax.io", "", "MINIMAX_API_KEY"),
    keyed("cohere", "Cohere", "https://api.cohere.ai/compatibility/v1", "https://dashboard.cohere.com/api-keys", "", "COHERE_API_KEY"),
    keyed("fireworks", "Fireworks", "https://api.fireworks.ai/inference/v1", "https://app.fireworks.ai", "fw_", "FIREWORKS_API_KEY"),
    keyed("together", "Together", "https://api.together.xyz/v1", "https://api.together.ai", "", "TOGETHER_API_KEY"),
    keyed("nebius", "Nebius", "https://api.studio.nebius.com/v1", "https://studio.nebius.com", "", "NEBIUS_API_KEY"),
    Provider { how: How::Own, ..keyed("own", "Your own address", "", "", "", "") },
];

pub fn get(id: &str) -> Option<&'static Provider> {
    PROVIDERS.iter().find(|p| p.id == id)
}

/// The provider a key is from, by how it begins.
pub fn whose(key: &str) -> Option<&'static Provider> {
    PROVIDERS.iter().find(|p| !p.mark.is_empty() && key.starts_with(p.mark))
}

impl Provider {
    pub fn base(&self) -> String {
        // Ollama's own variable says where else it listens.
        match var("OLLAMA_HOST").filter(|_| self.id == "ollama") {
            Some(h) => {
                let h = if h.contains("://") { h } else { format!("http://{h}") };
                let h = h.trim_end_matches('/').replace("//0.0.0.0", "//127.0.0.1");
                let port = h.rsplit('/').next().is_some_and(|a| a.contains(':'));
                format!("{h}{}/v1", if port { "" } else { ":11434" })
            }
            None => self.base.to_owned(),
        }
    }

    pub fn text(&self) -> &'static str {
        match self.how {
            How::Browser => "with a key, or in your browser",
            How::Key => "with your own key",
            How::Local => "on this computer, no key",
            How::Cloud => "with your lovecode account, no key",
            How::Own => "a company gateway, or a server of yours",
        }
    }

    /// The host a person goes to for a key.
    pub fn site(&self) -> &'static str {
        self.keys.trim_start_matches("https://").split('/').next().unwrap_or("")
    }

    /// A key for it that is in the shell already: the variable, and the key.
    pub fn found(&self) -> Option<(&'static str, String)> {
        (!self.shell.is_empty()).then(|| Some((self.shell, var(self.shell)?)))?
    }
}

/* ---------- models ---------- */

#[derive(Clone, Debug)]
pub struct Model {
    pub provider: &'static str,
    pub id: String,
    pub name: String,
    /// It can call tools, which work on code needs.
    pub tools: bool,
    /// Its size on the disk, for one that runs here.
    pub size: Option<u64>,
    /// How many tokens it takes at once, where its provider says.
    pub context: Option<usize>,
}

/// A model's id as a name: `gpt-6.2-sol` is GPT-6.2 Sol.
pub fn pretty(id: &str) -> String {
    let id = id.rsplit('/').next().unwrap_or(id).trim_end_matches(":latest");
    let mut out = String::new();
    for w in id.split(['-', '_', ':']).filter(|w| !w.is_empty()) {
        let number = w.starts_with(|c: char| c.is_ascii_digit());
        if !out.is_empty() {
            out.push(if number && out.ends_with("GPT") { '-' } else { ' ' });
        }
        match w {
            "gpt" => out.push_str("GPT"),
            "oss" => out.push_str("OSS"),
            _ if number => out.push_str(w),
            _ => {
                let mut c = w.chars();
                out.extend(c.next().map(|f| f.to_ascii_uppercase()));
                out.push_str(c.as_str());
            }
        }
    }
    if out.is_empty() { id.to_owned() } else { out }
}

/// `Anthropic: Claude Sonnet 5.6` is Sonnet 5.6.
fn short(name: &str) -> String {
    let name = name.split_once(": ").map_or(name, |(_, n)| n);
    name.strip_prefix("Claude ").unwrap_or(name).trim().to_owned()
}

/// Ids of things that don't write: pictures, speech, search and the like.
fn writes(id: &str) -> bool {
    const NOT: [&str; 20] = [
        "embed", "whisper", "tts", "image", "audio", "moderation", "rerank", "guard", "ocr", "realtime", "transcribe", "speech", "dall-e", "sora", "veo", "imagen", "instruct-beta", "babbage", "davinci", "-search-",
    ];
    let id = id.to_ascii_lowercase();
    !NOT.iter().any(|n| id.contains(n))
}

/// A copy of a model fixed to a day, next to the model itself.
fn dated(id: &str) -> bool {
    static RE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"-(\d{4}-\d{2}-\d{2}|\d{4})$").expect("date regex"));
    RE.is_match(id)
}

fn listed(provider: &'static str, v: &Value) -> Vec<Model> {
    let text = |m: &Value, k: &str| m[k].as_str().unwrap_or("").trim().to_owned();
    let mut all: Vec<(i64, Model)> = v["data"]
        .as_array()
        .or_else(|| v.as_array())
        .into_iter()
        .flatten()
        .filter_map(|m| {
            let id = text(m, "id").trim_start_matches("models/").to_owned();
            if id.is_empty() || !writes(&id) || (matches!(provider, "openai" | "mistral") && dated(&id)) {
                return None;
            }
            // OpenRouter says which of them can call tools.
            let tools = m["supported_parameters"].as_array().is_none_or(|p| p.iter().any(|p| p == "tools"));
            // Only lovecode's own say it in a way to rely on; for the others the
            // engine has numbers of its own.
            let context = m["context_length"].as_u64().filter(|c| provider == CLOUD && *c >= 4_096).map(|c| c as usize);
            let named = [text(m, "display_name"), if provider == "openrouter" { text(m, "name") } else { String::new() }].into_iter().find(|n| !n.is_empty());
            let name = named.map_or_else(|| pretty(&id), |n| short(&n));
            Some((m["created"].as_i64().unwrap_or(0), Model { provider, id, name, tools, size: None, context }))
        })
        .collect();
    if provider == "openai" {
        all.retain(|(_, m)| m.id.starts_with("gpt-") || (m.id.starts_with('o') && m.id[1..].starts_with(|c: char| c.is_ascii_digit())));
        all.sort_by_key(|(t, _)| std::cmp::Reverse(*t));
    }
    all.into_iter().map(|(_, m)| m).collect()
}

/// The one to begin with: the provider's own usual, or its first that works
/// on code.
pub fn best(all: &[Model]) -> Option<&Model> {
    let provider = all.first()?.provider;
    let liked: &[&str] = match provider {
        "anthropic" => &["claude-sonnet-5-6", "claude-sonnet-5", "claude-sonnet"],
        "openrouter" => &["anthropic/claude-sonnet-5.6", "anthropic/claude-sonnet"],
        "openai" => &["gpt-6", "gpt-5"],
        "google" => &["gemini-3-pro", "gemini-2.5-pro", "gemini"],
        "xai" => &["grok-code", "grok-4", "grok"],
        "deepseek" => &["deepseek-chat"],
        "mistral" => &["devstral", "mistral-large", "codestral"],
        "groq" => &["openai/gpt-oss-120b", "moonshotai", "llama"],
        // They come with the usual one first.
        CLOUD => &[],
        "ollama" | "lmstudio" => &["qwen3-coder", "gpt-oss", "devstral", "qwen"],
        _ => &["coder", "qwen3", "kimi", "deepseek"],
    };
    let small = |m: &&Model| !["mini", "nano", "lite", "small"].iter().any(|s| m.id.contains(s));
    let fits = || all.iter().filter(|m| m.tools);
    liked.iter().find_map(|l| fits().filter(small).find(|m| m.id.starts_with(l) || m.id.contains(l))).or_else(|| fits().next())
}

/* ---------- asking ---------- */

/// Why a key or an address didn't do.
#[derive(Clone, Debug, PartialEq)]
pub enum Fault {
    /// The provider doesn't know the key.
    Wrong,
    /// It does, and there is no credit left.
    Empty,
    /// No answer, or one that says nothing.
    Quiet(String),
}

fn client() -> Client {
    static ONE: std::sync::LazyLock<Client> = std::sync::LazyLock::new(|| Client::builder().connect_timeout(Duration::from_secs(8)).timeout(Duration::from_secs(20)).build().unwrap_or_default());
    ONE.clone()
}

async fn ask(req: reqwest::RequestBuilder) -> Result<Value, Fault> {
    // Addresses stay out of what is said: a key could stand in one.
    let r = req.send().await.map_err(|e| Fault::Quiet(if e.is_timeout() { "It took too long to answer.".into() } else { "I can't reach it right now.".into() }))?;
    let status = r.status();
    let body = r.text().await.unwrap_or_default();
    let v: Value = serde_json::from_str(&body).unwrap_or_default();
    match status {
        s if s.is_success() => Ok(v),
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Err(Fault::Wrong),
        StatusCode::PAYMENT_REQUIRED => Err(Fault::Empty),
        // Google says so with a 400.
        StatusCode::BAD_REQUEST if body.contains("API_KEY_INVALID") || body.contains("API key not valid") => Err(Fault::Wrong),
        s => Err(Fault::Quiet(format!("It answered with an error ({}).", s.as_u16()))),
    }
}

/// Tries a key, and gives the models it opens.
pub async fn attempt(p: &'static Provider, key: &str, base: &str, anthropic: bool) -> Result<Vec<Model>, Fault> {
    let http = client();
    if p.how == How::Local {
        return here(p).await.ok_or_else(|| Fault::Quiet(format!("{} isn't running.", p.name)));
    }
    let auth = |r: reqwest::RequestBuilder| if key.is_empty() { r } else { r.bearer_auth(key) };
    // OpenRouter's list is open to all, so the key is tried on its own.
    if p.id == "openrouter" {
        let v = ask(auth(http.get(format!("{base}/key")))).await?;
        if v.pointer("/data/limit_remaining").and_then(Value::as_f64).is_some_and(|l| l <= 0.0) {
            return Err(Fault::Empty);
        }
    }
    let url = format!("{}/models", base.trim_end_matches('/'));
    let v = if anthropic {
        let r = http.get(format!("{url}?limit=1000")).header("anthropic-version", "2023-06-01");
        ask(if key.is_empty() { r } else { r.header("x-api-key", key) }).await?
    } else {
        ask(auth(http.get(url))).await?
    };
    let all = listed(p.id, &v);
    let none = if p.id == CLOUD { "You are signed in, but your plan has no lovecode model yet. love opens by itself when the first one is here." } else { "It has no models to offer." };
    if all.is_empty() { Err(Fault::Quiet(none.into())) } else { Ok(all) }
}

fn yes() -> bool {
    true
}

/// The person's lovecode plan, and how much of what it includes is used.
#[derive(Clone, Debug, Default, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Account {
    pub workspace: String,
    /// `free`, `pro`, `team`, `trial` or `enterprise`.
    pub plan: String,
    pub plan_name: String,
    pub used_percent: f64,
    /// What this month's use cost, in millionths of a dollar.
    pub used_micros: i64,
    /// Whether the plan stops at a limit. Servers from before always did.
    #[serde(default = "yes")]
    pub limited: bool,
    /// The day it begins anew. None: it doesn't.
    pub resets_on: Option<String>,
    /// Models that come with a bigger plan.
    pub locked: Vec<Locked>,
}

#[derive(Clone, Debug, Default, serde::Deserialize)]
#[serde(default)]
pub struct Locked {
    pub name: String,
    pub plan: String,
}

impl Account {
    /// `$0.42`, and for less than a cent that.
    pub fn spent(&self) -> String {
        match self.used_micros {
            1..=9_999 => "Less than $0.01".into(),
            m => format!("${:.2}", m as f64 / 1e6),
        }
    }

    pub fn used(&self) -> u8 {
        self.used_percent.clamp(0.0, 100.0) as u8
    }

    /// `2027-01-01` as Jan 1.
    pub fn again(&self) -> Option<String> {
        let mut d = self.resets_on.as_deref()?.split('-').skip(1).map(|n| n.parse::<usize>().ok());
        let (month, day) = (d.next()??, d.next()??);
        Some(format!("{} {day}", crate::MONTHS.get(month.checked_sub(1)?)?))
    }
}

/// lovecode's models for this person, and their plan. A server from before
/// says nothing of the plan.
pub async fn account(key: &str, base: &str) -> Result<(Vec<Model>, Option<Account>), Fault> {
    let v = ask(client().get(format!("{base}/models")).bearer_auth(key)).await?;
    let account = serde_json::from_value(v["account"].clone()).ok().filter(|a: &Account| !a.plan.is_empty());
    Ok((listed(CLOUD, &v), account))
}

/// The models of a server on this computer. None: it isn't running.
pub async fn here(p: &'static Provider) -> Option<Vec<Model>> {
    let http = client();
    let base = p.base();
    let root = base.trim_end_matches("/v1").to_owned();
    let soon = Duration::from_secs(2);
    if p.id == "lmstudio" {
        let v: Value = http.get(format!("{root}/api/v0/models")).timeout(soon).send().await.ok()?.json().await.ok()?;
        return Some(v["data"].as_array()?.iter().filter(|m| m["type"] != "embeddings").filter_map(|m| m["id"].as_str()).map(|id| Model { provider: p.id, id: id.to_owned(), name: pretty(id), tools: true, size: None, context: None }).collect());
    }
    let v: Value = http.get(format!("{root}/api/tags")).timeout(soon).send().await.ok()?.json().await.ok()?;
    let found: Vec<(String, u64)> = v["models"].as_array()?.iter().filter_map(|m| Some((m["name"].as_str()?.to_owned(), m["size"].as_u64().unwrap_or(0)))).filter(|m| writes(&m.0)).collect();
    // Only a model's own page says what it can do.
    let all = futures::stream::iter(found.into_iter().map(|(id, size)| {
        let ask = http.post(format!("{root}/api/show")).timeout(soon).json(&json!({ "model": id }));
        async move {
            let v: Value = match ask.send().await {
                Ok(r) => r.json().await.unwrap_or_default(),
                Err(_) => Value::Null,
            };
            let tools = v["capabilities"].as_array().is_none_or(|c| c.iter().any(|c| c == "tools"));
            Model { provider: p.id, name: pretty(&id), id, tools, size: Some(size).filter(|s| *s > 0), context: None }
        }
    }))
    .buffered(8)
    .collect()
    .await;
    Some(all)
}

/* ---------- a yes in the browser ---------- */

/// A sign-in with PKCE, as OpenRouter and lovecode do it: the browser brings a code, and only who
/// knows the verifier can change it for a key.
/// https://openrouter.ai/docs/guides/overview/auth/oauth
#[derive(Clone)]
pub struct Pass {
    verifier: String,
    state: String,
}

const DONE: &str = "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><meta name=color-scheme content='light dark'><title>love</title><body style='margin:0;min-height:100vh;display:grid;place-items:center;font:20px system-ui'><p>Done. You can go back to your terminal.";

impl Pass {
    pub fn new() -> Self {
        let id = || uuid::Uuid::new_v4().simple().to_string();
        Pass { verifier: format!("{}{}", id(), id()), state: id() }
    }

    pub fn state(&self) -> &str {
        &self.state
    }

    pub fn verifier(&self) -> &str {
        &self.verifier
    }

    pub fn challenge(&self) -> String {
        URL_SAFE_NO_PAD.encode(Sha256::digest(self.verifier.as_bytes()))
    }

    /// OpenRouter's page to say yes on. Without a way back it shows a code to type.
    pub fn page(&self, port: Option<u16>) -> String {
        let mut u = url::Url::parse("https://openrouter.ai/auth").expect("a fixed address");
        let mut q = u.query_pairs_mut();
        if let Some(p) = port {
            q.append_pair("callback_url", &format!("http://localhost:{p}/callback")).append_pair("state", &self.state);
        }
        q.append_pair("code_challenge", &self.challenge()).append_pair("code_challenge_method", "S256").append_pair("key_label", "love");
        drop(q);
        u.into()
    }

    /// Waits for the browser to come back with a code. None: the person said
    /// no there.
    pub async fn code(&self, door: TcpListener) -> Option<String> {
        loop {
            let Ok((mut s, _)) = door.accept().await else { continue };
            let mut head = Vec::new();
            let read = async {
                let mut buf = [0u8; 2048];
                while head.len() < 16 * 1024 && !head.windows(4).any(|w| w == b"\r\n\r\n") {
                    match s.read(&mut buf).await {
                        Ok(n) if n > 0 => head.extend_from_slice(&buf[..n]),
                        _ => break,
                    }
                }
            };
            let _ = tokio::time::timeout(Duration::from_secs(5), read).await;
            let first = String::from_utf8_lossy(&head).lines().next().unwrap_or("").to_owned();
            let asked = first.strip_prefix("GET ").and_then(|l| l.split(' ').next()).and_then(|p| url::Url::parse(&format!("http://localhost{p}")).ok());
            let get = |k: &str| asked.as_ref().and_then(|u| u.query_pairs().find(|q| q.0 == k).map(|q| q.1.into_owned()));
            let ours = asked.as_ref().is_some_and(|u| u.path() == "/callback");
            let (code, no) = (get("code").filter(|_| ours && get("state").as_deref() == Some(&self.state)), ours && get("error").is_some());
            let (status, body) = if code.is_some() || no { ("200 OK", DONE) } else { ("404 Not Found", "") };
            let _ = s.write_all(format!("HTTP/1.1 {status}\r\ncontent-type: text/html; charset=utf-8\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).as_bytes()).await;
            let _ = s.shutdown().await;
            if code.is_some() || no {
                return code;
            }
        }
    }

    /// Changes OpenRouter's code for a key.
    pub async fn key(&self, code: &str) -> Result<String, Fault> {
        let v = ask(client().post("https://openrouter.ai/api/v1/auth/keys").json(&json!({ "code": code.trim(), "code_verifier": self.verifier, "code_challenge_method": "S256" }))).await?;
        v["key"].as_str().map(str::to_owned).ok_or_else(|| Fault::Quiet("OpenRouter gave no key.".into()))
    }
}

/* ---------- this computer ---------- */

/// Whether a browser here would open where the person sits.
pub fn has_browser() -> bool {
    var("SSH_CONNECTION").is_none() && var("SSH_TTY").is_none() && (cfg!(target_os = "macos") || var("DISPLAY").is_some() || var("WAYLAND_DISPLAY").is_some() || var("WSL_DISTRO_NAME").is_some())
}

/// Opens a page in the person's browser.
pub fn open_page(url: &str) -> bool {
    use std::process::{Command, Stdio};
    let tool = if cfg!(target_os = "macos") { "/usr/bin/open" } else { "xdg-open" };
    has_browser()
        && Command::new(tool)
            .arg(url)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map(|mut c| {
                // Reaped on its own, so it leaves nothing behind.
                std::thread::spawn(move || c.wait());
            })
            .is_ok()
}

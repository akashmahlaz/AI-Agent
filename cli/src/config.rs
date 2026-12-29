//! What love remembers between runs: the model it thinks with and the keys.
//! One file only its owner can read.

use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::PathBuf;

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};

pub const CLOUD: &str = "https://ai-agent.fireclaw.in";

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    /// `openrouter`, `anthropic`, `openai`, or `custom` with a base URL.
    pub provider: String,
    pub key: String,
    pub model: String,
    pub base_url: String,
    /// An API key of lovecode, for sending work to the cloud.
    pub cloud_key: String,
    /// The lovecode server, when it isn't the usual one.
    pub cloud_url: String,
    /// Work in the cloud, by folder.
    pub cloud_tasks: std::collections::BTreeMap<String, String>,
}

pub fn home() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).filter(|h| h.is_absolute()).unwrap_or_else(|| PathBuf::from("/"))
}

fn place(var: &str, usual: &str) -> PathBuf {
    std::env::var_os(var).map(PathBuf::from).filter(|p| p.is_absolute()).unwrap_or_else(|| home().join(usual)).join("lovecode")
}

pub fn data_dir() -> PathBuf {
    place("XDG_DATA_HOME", ".local/share")
}

pub fn cache_dir() -> PathBuf {
    place("XDG_CACHE_HOME", ".cache")
}

fn file() -> PathBuf {
    place("XDG_CONFIG_HOME", ".config").join("config.json")
}

/// The provider a key is from, by its shape.
fn provider_of(key: &str) -> Option<&'static str> {
    [("sk-or-", "openrouter"), ("sk-ant-", "anthropic"), ("sk-", "openai")].into_iter().find(|(p, _)| key.starts_with(p)).map(|(_, n)| n)
}

pub fn usual_model(provider: &str) -> &'static str {
    match provider {
        "anthropic" => "claude-sonnet-5-6",
        "openrouter" => "anthropic/claude-sonnet-5.6",
        _ => "gpt-5.1",
    }
}

impl Config {
    pub fn load() -> Self {
        std::fs::read(file()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    pub fn save(&self) -> Result<()> {
        let path = file();
        let dir = path.parent().context("no folder for the settings")?;
        std::fs::create_dir_all(dir)?;
        // Written aside first, so a crash can't leave half a file.
        let new = dir.join(format!("config.{}.new", std::process::id()));
        let _ = std::fs::remove_file(&new);
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&new)?;
        f.write_all(&serde_json::to_vec_pretty(self)?)?;
        f.sync_all()?;
        std::fs::rename(&new, &path)?;
        Ok(())
    }

    /// The key and model to think with: this run's environment first, then
    /// what was saved.
    pub fn with_env(mut self) -> Self {
        let var = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
        if self.key.is_empty() {
            let found = [("ANTHROPIC_API_KEY", "anthropic"), ("OPENROUTER_API_KEY", "openrouter"), ("OPENAI_API_KEY", "openai")].into_iter().find_map(|(k, p)| Some((var(k)?, p)));
            if let Some((key, provider)) = found {
                (self.key, self.provider) = (key, provider.to_owned());
            }
        }
        if let Some(m) = var("LOVE_MODEL") {
            self.model = m;
        }
        if let Some(k) = var("LOVECODE_TOKEN") {
            self.cloud_key = k;
        }
        if let Some(u) = var("LOVECODE_URL") {
            self.cloud_url = u;
        }
        if self.model.is_empty() {
            self.model = usual_model(&self.provider).to_owned();
        }
        self
    }

    /// Takes a pasted key and works out where it is from.
    pub fn take_key(&mut self, key: &str) -> Result<()> {
        let key = key.trim();
        if key.is_empty() || key.chars().any(|c| c.is_whitespace() || c.is_control()) {
            bail!("That doesn't look like a key.");
        }
        let Some(provider) = provider_of(key) else {
            bail!("That key isn't from OpenRouter, Anthropic or OpenAI.");
        };
        if provider != self.provider {
            self.model.clear();
        }
        (self.provider, self.key, self.base_url) = (provider.to_owned(), key.to_owned(), String::new());
        Ok(())
    }

    pub fn base(&self) -> String {
        match self.provider.as_str() {
            _ if !self.base_url.is_empty() => self.base_url.clone(),
            "openrouter" => "https://openrouter.ai/api/v1".to_owned(),
            _ => "https://api.openai.com/v1".to_owned(),
        }
    }

    pub fn cloud(&self) -> &str {
        if self.cloud_url.is_empty() { CLOUD } else { self.cloud_url.trim_end_matches('/') }
    }
}

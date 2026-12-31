//! What love remembers between runs: who thinks, and where their keys are.
//! One file only its owner can read.

use std::collections::BTreeMap;
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::PathBuf;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

use crate::keys;
use crate::providers::{self, Provider};

/// The name lovecode's own key has in the Keychain.
const CLOUD_KEY: &str = "lovecode-cloud";
pub const CLOUD: &str = "https://lovecode.in";

/// How long a model thinks before it answers.
#[derive(Clone, Copy, Default, PartialEq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Effort {
    Fast,
    #[default]
    Medium,
    High,
}

impl Effort {
    pub const ALL: [Effort; 3] = [Effort::Fast, Effort::Medium, Effort::High];

    pub fn name(self) -> &'static str {
        ["fast", "medium", "high"][self as usize]
    }

    /// As the shared model clients take it.
    pub fn level(self) -> &'static str {
        ["low", "medium", "high"][self as usize]
    }
}

/// Where a key is.
#[derive(Clone, Default, PartialEq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Rest {
    Keychain,
    /// In this file.
    File(String),
    /// In a variable of the person's shell.
    Shell(String),
    /// It needs none.
    #[default]
    None,
}

/// A provider that is connected.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Have {
    pub key: Rest,
    /// The key's last four characters.
    pub tail: String,
    /// The day it was connected.
    pub since: String,
    /// The model it thinks with, and its name.
    pub model: String,
    pub name: String,
    pub models: usize,
    /// For an address of one's own.
    pub base: String,
    /// That address speaks like Anthropic, not like OpenAI.
    pub anthropic: bool,
}

/// A model, and whose it is.
#[derive(Clone, Default, PartialEq, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Choice {
    pub provider: String,
    pub model: String,
    pub name: String,
    /// How many tokens it takes at once, where its provider says.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<usize>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    pub have: BTreeMap<String, Have>,
    /// Who new tasks start with.
    pub usual: Choice,
    pub effort: Effort,
    /// The key of this computer for lovecode, where there is no Keychain.
    pub cloud_key: String,
    /// Who is signed in to lovecode. Empty: nobody.
    pub cloud_user: String,
    /// The lovecode server, when it isn't the usual one.
    pub cloud_url: String,
}

/// Who thinks now, with all it takes to ask them.
#[derive(Clone, Default)]
pub struct Mind {
    pub choice: Choice,
    pub key: String,
    pub base: String,
    pub anthropic: bool,
    pub effort: Effort,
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

pub fn config_dir() -> PathBuf {
    place("XDG_CONFIG_HOME", ".config")
}

fn file() -> PathBuf {
    config_dir().join("config.json")
}

/// Writes a file that only the person can read. It is written aside first, so
/// a crash can't leave half of it.
pub fn write_whole(path: &std::path::Path, what: &[u8]) -> Result<()> {
    let dir = path.parent().context("no folder for the settings")?;
    std::fs::create_dir_all(dir)?;
    let new = dir.join(format!(".{}.{}.new", path.file_name().unwrap_or_default().to_string_lossy(), std::process::id()));
    let _ = std::fs::remove_file(&new);
    let mut f = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&new)?;
    // One that is there already keeps who may read it.
    if let Ok(m) = std::fs::metadata(path) {
        f.set_permissions(m.permissions())?;
    }
    f.write_all(what)?;
    f.sync_all()?;
    std::fs::rename(&new, path)?;
    Ok(())
}

pub fn var(k: &str) -> Option<String> {
    std::env::var(k).ok().map(|v| v.trim().to_owned()).filter(|v| !v.is_empty())
}

impl Config {
    pub fn load() -> Self {
        let mut c: Config = std::fs::read(file()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        c.shell();
        c
    }

    /// What the shell says goes before what is saved, and is never saved.
    fn shell(&mut self) {
        if let Some(k) = var("LOVECODE_TOKEN") {
            self.cloud_key = k;
        }
        if let Some(u) = var("LOVECODE_URL") {
            self.cloud_url = u;
        }
    }

    /// Changes what is saved, starting from what is there now: more than one
    /// love can be open.
    pub fn change(f: impl FnOnce(&mut Config)) -> Result<Config> {
        let mut c: Config = match std::fs::read(file()) {
            Ok(b) => serde_json::from_slice(&b).unwrap_or_default(),
            Err(_) => Config::default(),
        };
        f(&mut c);
        c.save()?;
        c.shell();
        Ok(c)
    }

    fn save(&self) -> Result<()> {
        write_whole(&file(), &serde_json::to_vec_pretty(self)?)
    }

    /// The key of a connected provider, wherever it rests.
    pub fn key(&self, provider: &str) -> Option<String> {
        // The sign-in is the key; it isn't kept twice.
        if provider == providers::CLOUD {
            return self.cloud_token();
        }
        match &self.have.get(provider)?.key {
            Rest::Keychain => keys::get(provider),
            Rest::File(k) => Some(k.clone()),
            Rest::Shell(v) => var(v),
            Rest::None => Some(String::new()),
        }
    }

    /// Where a provider is asked.
    pub fn base(&self, p: &Provider) -> String {
        match self.have.get(p.id).map(|h| h.base.as_str()) {
            _ if p.id == providers::CLOUD => format!("{}/v1", self.cloud()),
            Some(b) if !b.is_empty() => b.to_owned(),
            _ => p.base(),
        }
    }

    /// All it takes to think with a model. None: its key is gone.
    pub fn mind(&self, choice: &Choice, effort: Effort) -> Option<Mind> {
        let have = self.have.get(&choice.provider)?;
        let p = providers::get(&choice.provider)?;
        let base = self.base(p);
        Some(Mind { choice: choice.clone(), key: self.key(&choice.provider)?, base, anthropic: have.anthropic || p.id == "anthropic", effort })
    }

    /// Who thinks when nobody was picked for this task. `LOVE_MODEL` names
    /// another model of the same provider for one run.
    pub fn first(&self) -> Option<Choice> {
        let usual = Some(self.usual.clone()).filter(|u| self.have.contains_key(&u.provider));
        let any = || self.have.iter().find(|(_, h)| !h.model.is_empty()).map(|(p, h)| Choice { provider: p.clone(), model: h.model.clone(), name: h.name.clone(), context: None });
        let mut c = usual.or_else(any)?;
        if let Some(m) = var("LOVE_MODEL") {
            c.name = providers::pretty(&m);
            c.model = m;
            c.context = None;
        }
        Some(c)
    }

    /// The key for lovecode, wherever it rests. None: not signed in.
    pub fn cloud_token(&self) -> Option<String> {
        if !self.cloud_key.is_empty() {
            return Some(self.cloud_key.clone());
        }
        (!self.cloud_user.is_empty()).then(|| keys::get(CLOUD_KEY)).flatten()
    }

    pub fn signed_in(&self) -> bool {
        !self.cloud_key.is_empty() || !self.cloud_user.is_empty()
    }

    pub fn cloud(&self) -> &str {
        if self.cloud_url.is_empty() { CLOUD } else { self.cloud_url.trim_end_matches('/') }
    }
}

/// Remembers a provider whose key was tried and works.
pub fn connected(p: &Provider, key: &str, shell: Option<&str>, base: &str, anthropic: bool, models: usize, model: &Choice) -> Result<Config> {
    let rest = match shell {
        _ if key.is_empty() => Rest::None,
        Some(v) => Rest::Shell(v.to_owned()),
        None if keys::put(p.id, key) => Rest::Keychain,
        None => Rest::File(key.to_owned()),
    };
    if rest != Rest::Keychain {
        keys::drop(p.id);
    }
    let n = key.chars().count();
    let tail: String = if n < 12 { String::new() } else { key.chars().skip(n - 4).collect() };
    let have = Have { key: rest, tail, since: crate::today(), model: model.model.clone(), name: model.name.clone(), models, base: base.to_owned(), anthropic };
    Config::change(|c| {
        c.have.insert(p.id.to_owned(), have);
        c.usual = model.clone();
    })
}

/// lovecode's models came by themselves. Who thinks now goes on.
pub fn offered(model: &Choice, models: usize) -> Result<Config> {
    let have = Have { key: Rest::None, tail: String::new(), since: crate::today(), model: model.model.clone(), name: model.name.clone(), models, base: String::new(), anthropic: false };
    Config::change(|c| {
        let nobody = c.first().is_none();
        c.have.insert(providers::CLOUD.to_owned(), have);
        if nobody {
            c.usual = model.clone();
        }
    })
}

/// Remembers who is signed in to lovecode, or forgets them.
pub fn signed(key: Option<(&str, &str)>) -> Result<Config> {
    let safe = key.is_some_and(|(k, _)| keys::put(CLOUD_KEY, k));
    if !safe {
        keys::drop(CLOUD_KEY);
    }
    Config::change(|c| {
        (c.cloud_key, c.cloud_user) = key.map(|(k, who)| (if safe { String::new() } else { k.to_owned() }, who.to_owned())).unwrap_or_default();
        if key.is_none() {
            c.have.remove(providers::CLOUD);
        }
    })
}

/// What this computer is called.
pub fn computer() -> String {
    let mut buf = [0u8; 256];
    // SAFETY: the buffer is as long as it says; the last byte stays a zero.
    let ok = unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len() - 1) } == 0;
    let name = String::from_utf8_lossy(buf.split(|b| *b == 0).next().unwrap_or_default()).into_owned();
    let name = name.trim_end_matches(".local").trim_end_matches(".lan").chars().take(40).collect::<String>();
    if ok && !name.is_empty() { name } else { "my computer".into() }
}

//! Bringing someone who thinks: a provider's key, a sign-in in the browser,
//! or a server on this computer. And signing in to lovecode itself.

use std::sync::mpsc::Sender;
use std::time::Duration;

use crate::app::App;
use crate::cloud;
use crate::config::{self, Choice, Config};
use crate::input::Input;
use crate::pick::{Item, Kind, Pick};
use crate::providers::{self, Fault, How, Model, PROVIDERS, Pass, Provider};
use crate::told::Told;

/// Something only you can write.
pub struct Prompt {
    pub label: String,
    pub help: &'static str,
    pub secret: bool,
    pub want: Want,
    pub input: Input,
}

pub enum Want {
    /// A provider's key.
    Key(&'static Provider),
    /// OpenRouter's code, or a key of theirs.
    Code,
    Address,
    /// The key for that address.
    OwnKey(String),
    /// The code of lovecode's page, or an API key.
    Login,
}

/// What is being tried now.
#[derive(Default)]
pub struct Trying {
    pub provider: Option<&'static Provider>,
    pub key: String,
    pub base: String,
    pub anthropic: bool,
    pub shell: Option<&'static str>,
}

/// Opens a page to say yes on, and waits for the browser to come back with a
/// code. None: it can't come back here, so the page shows the code instead.
fn wait_for(app: &App, page: impl Fn(Option<u16>) -> String, tell: Sender<Told>, n: u32) -> (String, Option<tokio::task::AbortHandle>) {
    let door = providers::has_browser().then(|| std::net::TcpListener::bind(("127.0.0.1", 0)).ok()).flatten();
    let door = door.and_then(|d| Some((d.local_addr().ok()?.port(), d))).filter(|(_, d)| d.set_nonblocking(true).is_ok());
    let Some((port, door)) = door else { return (page(None), None) };
    let _in = app.runtime.enter();
    let Ok(door) = tokio::net::TcpListener::from_std(door) else { return (page(None), None) };
    let pass = app.pass.clone();
    let waits = app.runtime.spawn(async move {
        // A code is good for ten minutes.
        let code = match tokio::time::timeout(Duration::from_secs(900), pass.code(door)).await {
            Ok(code) => code.map(Ok),
            Err(_) => Some(Err(Fault::Quiet("That took too long.".into()))),
        };
        let _ = tell.send(Told::Key(n, code));
    });
    let page = page(Some(port));
    providers::open_page(&page);
    (page, Some(waits.abort_handle()))
}

impl App {
    /* ---------- providers ---------- */

    pub fn connect(&mut self) {
        let mut all: Vec<Item> = PROVIDERS
            .iter()
            .map(|p| {
                let note = match (self.config.have.get(p.id), p.found()) {
                    (Some(h), _) if h.tail.is_empty() => "connected".to_owned(),
                    (Some(h), _) => format!("connected, key ends in {}", h.tail),
                    (None, Some((var, _))) => format!("uses your {var}"),
                    _ => p.text().to_owned(),
                };
                Item { id: p.id.into(), name: p.name.into(), note, asks: false, at: None }
            })
            .collect();
        // What works without a word more comes first.
        all.sort_by_key(|i| if self.config.have.contains_key(&i.id) { 0 } else if i.note.starts_with("uses your") { 1 } else { 2 });
        self.pick = Some(Pick::new(Kind::Provider, "Connect a model", all));
    }

    pub fn pick_provider(&mut self, id: &str) {
        let Some(p) = providers::get(id) else { return };
        self.pick = None;
        if let Some((var, key)) = p.found().filter(|_| !self.config.have.contains_key(id)) {
            return self.attempt(p, key, String::new(), false, Some(var));
        }
        match p.how {
            How::Local => self.attempt(p, String::new(), String::new(), false, None),
            How::Key => self.ask_for(format!("Your {} key. Make one at {}, ctrl+o opens it.", p.name, p.site()), "enter tries it   esc goes back", true, Want::Key(p)),
            How::Own => self.ask_for("The address, like https://models.example.com/v1".into(), "enter goes on   esc goes back", false, Want::Address),
            How::Browser => {
                self.stop_waiting();
                self.pass = Pass::new();
                let pass = self.pass.clone();
                let (page, waits) = wait_for(self, |port| pass.page(port), self.wire.tell.clone(), self.n);
                self.waits = waits;
                self.show_page(&page);
                self.ask_for("Say yes in your browser.".into(), "or paste a code or a key here   esc goes back", true, Want::Code);
            }
        }
    }

    pub fn open_keys(&mut self) {
        if let Some(Prompt { want: Want::Key(p), .. }) = &self.prompt {
            providers::open_page(p.keys);
        }
    }

    /// Tries a key, off to the side.
    pub fn attempt(&mut self, p: &'static Provider, key: String, base: String, anthropic: bool, shell: Option<&'static str>) {
        self.stop_waiting();
        let base = if base.is_empty() { p.base() } else { base };
        self.trying = Trying { provider: Some(p), key: key.clone(), base: base.clone(), anthropic, shell };
        self.space_say(&format!("Trying {}…", p.name));
        let (n, tell) = (self.n, self.wire.tell.clone());
        let own = p.how == How::Own;
        self.waits = Some(
            self.runtime
                .spawn(async move {
                    let mut r = providers::attempt(p, &key, &base, anthropic || p.id == "anthropic").await;
                    // A gateway may speak like Anthropic instead.
                    if own && r.is_err() && let Ok(all) = providers::attempt(p, &key, &base, true).await {
                        r = Ok(all);
                        let _ = tell.send(Told::Key(n, Some(Ok("anthropic".into()))));
                    }
                    let _ = tell.send(Told::Tried(n, r));
                })
                .abort_handle(),
        );
    }

    pub fn tried(&mut self, r: Result<Vec<Model>, Fault>) {
        let t = std::mem::take(&mut self.trying);
        let Some(p) = t.provider else { return };
        let again = |app: &mut Self, why: String| {
            app.wrong(&why);
            app.connect();
        };
        let all = match r {
            Ok(all) => all,
            Err(Fault::Wrong) => return again(self, format!("{} didn't take that key.", p.name)),
            Err(Fault::Empty) => return again(self, format!("The key works, but there is no credit left at {}.", p.name)),
            Err(Fault::Quiet(why)) => return again(self, why),
        };
        let Some(best) = providers::best(&all) else {
            let why = if p.how == How::Local { format!("{} has no model that can use tools. Try: ollama pull qwen3-coder", p.name) } else { "None of its models can use tools, which work on code needs.".into() };
            return again(self, why);
        };
        let choice = Choice { provider: p.id.into(), model: best.id.clone(), name: best.name.clone() };
        let base = if t.base == p.base() { "" } else { &t.base };
        match config::connected(p, &t.key, t.shell, base, t.anthropic, all.len(), &choice) {
            Ok(c) => self.config = c,
            Err(e) => return again(self, format!("I couldn't save it: {e:#}")),
        }
        self.models.retain(|m| m.provider != p.id);
        self.models.extend(all);
        self.think();
        self.say(&format!("{} is connected, and {} thinks. /model picks another.", p.name, choice.name));
        self.space();
    }

    pub fn forget_provider(&mut self, id: &str) {
        if !self.config.have.contains_key(id) {
            return;
        }
        if let Ok(c) = Config::change(|c| {
            c.have.remove(id);
        }) {
            crate::keys::drop(id);
            self.config = c;
            self.models.retain(|m| m.provider != id);
            self.think();
        }
        self.connect();
    }

    /// Tells the agent who thinks now.
    pub fn think(&self) {
        let (config, effort, wire) = (self.config.clone(), self.effort, self.wire.clone());
        // The Keychain is asked through a program, which takes a moment.
        self.runtime.spawn_blocking(move || wire.think(config.first().and_then(|c| config.mind(&c, effort))));
    }

    /* ---------- models ---------- */

    pub fn choose_model(&mut self) {
        if self.config.have.is_empty() {
            return self.connect();
        }
        self.pick = Some(Pick::new(Kind::Model, "Model", vec![]));
        self.fill_models();
        for p in PROVIDERS.iter().filter(|p| self.config.have.contains_key(p.id)) {
            let (config, tell) = (self.config.clone(), self.wire.tell.clone());
            self.runtime.spawn(async move {
                let have = config.have[p.id].clone();
                let base = if have.base.is_empty() { p.base() } else { have.base };
                let key = tokio::task::spawn_blocking(move || config.key(p.id)).await.ok().flatten();
                if let Some(key) = key
                    && let Ok(all) = providers::attempt(p, &key, &base, have.anthropic || p.id == "anthropic").await
                {
                    let _ = tell.send(Told::Models(p.id, all));
                }
            });
        }
    }

    /// The one that thinks now stands first.
    pub fn fill_models(&mut self) {
        let now = self.config.first().unwrap_or_default();
        let item = |m: &Model| {
            let from = providers::get(m.provider).map_or("", |p| p.name);
            let size = m.size.map(|s| format!(", {:.0} GB", s as f64 / 1e9)).unwrap_or_default();
            let note = if m.provider == now.provider && m.id == now.model { format!("{from}, now") } else { format!("{from}{size}") };
            Item { id: format!("{}\n{}", m.provider, m.id), name: m.name.clone(), note, asks: false, at: None }
        };
        let mut all: Vec<Item> = self.models.iter().filter(|m| m.tools).map(item).collect();
        let id = format!("{}\n{}", now.provider, now.model);
        match all.iter().position(|i| i.id == id) {
            Some(i) => all[..=i].rotate_right(1),
            None if !now.model.is_empty() => all.insert(0, Item { id, name: now.name.clone(), note: "now".into(), asks: false, at: None }),
            None => {}
        }
        if let Some(p) = &mut self.pick {
            p.all = all;
        }
    }

    pub fn pick_model(&mut self, id: &str) {
        self.pick = None;
        let Some((provider, model)) = id.split_once('\n') else { return };
        let name = self.models.iter().find(|m| m.provider == provider && m.id == model).map_or_else(|| providers::pretty(model), |m| m.name.clone());
        let choice = Choice { provider: provider.into(), model: model.into(), name };
        let effort = self.effort;
        match Config::change(|c| {
            if let Some(h) = c.have.get_mut(provider) {
                (h.model, h.name) = (choice.model.clone(), choice.name.clone());
            }
            c.usual = choice.clone();
            c.effort = effort;
        }) {
            Ok(c) => self.config = c,
            Err(e) => return self.wrong(&format!("I couldn't save it: {e:#}")),
        }
        self.think();
    }

    /* ---------- lovecode ---------- */

    pub fn login(&mut self) {
        self.stop_waiting();
        self.pass = Pass::new();
        let (config, pass) = (self.config.clone(), self.pass.clone());
        let (page, waits) = wait_for(self, |port| cloud::page(&config, &pass, port), self.wire.tell.clone(), self.n);
        self.waits = waits;
        self.show_page(&page);
        self.ask_for("Sign in to lovecode in your browser.".into(), "or paste the code, or an API key from Settings   esc goes back", true, Want::Login);
    }

    fn sign_in(&mut self, code: String) {
        self.stop_waiting();
        let (config, pass, n, tell) = (self.config.clone(), self.pass.clone(), self.n, self.wire.tell.clone());
        self.waits = Some(
            self.runtime
                .spawn(async move {
                    let r = match cloud::sign_in(&config, &pass, &code).await {
                        Ok((key, who)) => tokio::task::spawn_blocking(move || config::signed(Some((&key, &who)))).await.unwrap_or_else(|e| Err(e.into())),
                        Err(e) => Err(e),
                    };
                    let _ = tell.send(Told::Signed(n, r.map_err(|e| format!("{e:#}"))));
                })
                .abort_handle(),
        );
    }

    pub fn signed(&mut self, r: Result<Config, String>) {
        match r {
            Ok(c) => {
                self.space_say(&format!("Signed in to lovecode as {}. Your cloud tasks are in /sessions.", c.cloud_user));
                self.config = c;
            }
            Err(e) => self.wrong(&e),
        }
        self.space();
        self.over |= self.only_login;
    }

    /* ---------- what comes back ---------- */

    /// The browser is back, with a code or without one.
    pub fn came_back(&mut self, k: Option<Result<String, Fault>>) {
        // A gateway turned out to speak like Anthropic.
        if self.trying.provider.is_some() {
            self.trying.anthropic = matches!(&k, Some(Ok(k)) if k == "anthropic");
            return;
        }
        let login = matches!(self.prompt.as_ref().map(|p| &p.want), Some(Want::Login));
        let signing = login && matches!(k, Some(Ok(_)));
        self.prompt = None;
        match k {
            Some(Ok(code)) if login => self.sign_in(code),
            Some(Ok(code)) => self.code(code),
            Some(Err(Fault::Quiet(why))) => self.wrong(&why),
            Some(Err(_)) => self.wrong("That code didn't work."),
            None => self.say("You said no in the browser, so nothing changed."),
        }
        self.over |= self.only_login && !signing;
    }

    /// OpenRouter's code becomes a key, and the key is tried.
    fn code(&mut self, code: String) {
        self.stop_waiting();
        let Some(p) = providers::get("openrouter") else { return };
        let (pass, n, tell) = (self.pass.clone(), self.n, self.wire.tell.clone());
        self.trying = Trying { provider: Some(p), base: p.base(), ..Trying::default() };
        self.waits = Some(
            self.runtime
                .spawn(async move {
                    let r = match pass.key(&code).await {
                        Ok(key) => Told::Connected(n, key),
                        Err(e) => Told::Tried(n, Err(e)),
                    };
                    let _ = tell.send(r);
                })
                .abort_handle(),
        );
    }

    /// What was written into a prompt.
    pub fn given(&mut self) {
        let Some(mut p) = self.prompt.take() else { return };
        let text = p.input.take().trim().to_owned();
        if text.is_empty() && !matches!(p.want, Want::OwnKey(_)) {
            self.prompt = Some(p);
            return;
        }
        match p.want {
            Want::Key(who) => self.attempt(who, text, String::new(), false, None),
            Want::Code if text.starts_with("sk-or-") => {
                if let Some(who) = providers::get("openrouter") {
                    self.attempt(who, text, String::new(), false, None);
                }
            }
            Want::Code => self.code(text),
            Want::Address => match url::Url::parse(&text) {
                Ok(u) if matches!(u.scheme(), "http" | "https") && u.host().is_some() => {
                    self.ask_for("Its key. Leave it empty if it needs none.".into(), "enter tries it   esc goes back", true, Want::OwnKey(text.trim_end_matches('/').to_owned()));
                }
                _ => {
                    self.wrong("That isn't an address. It begins with https:// or http://");
                    self.pick_provider("own");
                }
            },
            Want::OwnKey(base) => {
                if let Some(own) = providers::get("own") {
                    self.attempt(own, text, base, false, None);
                }
            }
            Want::Login => self.sign_in(text),
        }
    }

    /// The page's address, whole, so a terminal can open it and copy it.
    fn show_page(&mut self, page: &str) {
        self.space_say("The page, if it doesn't open by itself:");
        self.row(page.to_owned());
        self.space();
    }

    fn space_say(&mut self, s: &str) {
        self.space();
        self.say(s);
    }
}

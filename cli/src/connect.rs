//! Bringing someone who thinks: a provider's key, a sign-in in the browser,
//! or a server on this computer. And signing in to lovecode itself.

use std::sync::mpsc::Sender;
use std::time::{Duration, Instant};

use crate::app::App;
use crate::cloud;
use crate::config::{self, Choice, Config};
use crate::input::Input;
use crate::pick::{Item, Kind, Pick};
use crate::providers::{self, Account, Fault, How, Model, PROVIDERS, Pass, Provider};
use crate::text::{self, BOLD, DIM, END, WARM};
use crate::told::Told;

/// What the first screen adds, and nobody else needs.
pub const NO_MODELS_HINT: &str = " love opens by itself when the first one is here.";

/// Something only you can write.
pub struct Prompt {
    /// Where you are: `Connect › OpenRouter`.
    pub title: String,
    pub label: String,
    /// A page to say yes on.
    pub page: Option<String>,
    pub help: &'static str,
    pub secret: bool,
    pub want: Want,
    pub input: Input,
}

/// A step on the way to a model. Esc goes one back, never out of all.
#[derive(Clone, Copy, Default)]
pub enum Place {
    #[default]
    Chat,
    Providers,
    /// The ways to reach this one.
    Ways(&'static Provider),
    Key(&'static Provider),
    /// An address of one's own, and then its key.
    Address,
    OwnKey,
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
pub struct Trying {
    pub provider: Option<&'static Provider>,
    pub key: String,
    pub base: String,
    pub anthropic: bool,
    pub shell: Option<&'static str>,
    /// What it says meanwhile. Empty: nothing is tried.
    pub title: String,
    pub what: String,
    pub since: Instant,
    /// Where it began, and where it goes back to.
    from: Place,
}

impl Default for Trying {
    fn default() -> Self {
        Trying { provider: None, key: String::new(), base: String::new(), anthropic: false, shell: None, title: String::new(), what: String::new(), since: Instant::now(), from: Place::Chat }
    }
}

/// Opens a page to say yes on, and waits for the browser to come back with a
/// code. None: it can't come back here, so the page shows the code instead.
fn wait_for(app: &App, here: bool, page: impl Fn(Option<u16>) -> String, tell: Sender<Told>, n: u32) -> (String, Option<tokio::task::AbortHandle>) {
    let door = (here && providers::has_browser()).then(|| std::net::TcpListener::bind(("127.0.0.1", 0)).ok()).flatten();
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
                let (group, note) = match (self.config.have.get(p.id), p.found()) {
                    // Its models come with the plan; there is no key to speak of.
                    (Some(_), _) if p.how == How::Cloud => ("Connected", "your plan's models, no key".into()),
                    (Some(h), _) if h.tail.is_empty() => ("Connected", h.name.clone()),
                    (Some(h), _) => ("Connected", format!("{}, key ends in {}", h.name, h.tail)),
                    (None, Some((var, _))) => ("Found in your shell", var.to_owned()),
                    _ => ("All", p.text().to_owned()),
                };
                Item { id: p.id.into(), name: p.name.into(), note, asks: false, at: None, group }
            })
            .collect();
        // What works without a word more comes first.
        all.sort_by_key(|i| ["Connected", "Found in your shell", "All"].iter().position(|g| *g == i.group));
        // Alone, that heading says nothing.
        if all.iter().all(|i| i.group == "All") {
            all.iter_mut().for_each(|i| i.group = "");
        }
        (self.prompt, self.fault) = (None, None);
        self.pick = Some(Pick::new(Kind::Provider, "Connect a model", all));
    }

    /// The ways to reach a provider, and what else can be done with it.
    fn ways(&self, p: &'static Provider) -> Vec<Item> {
        let have = self.config.have.contains_key(p.id);
        let mut all: Vec<(&str, String, String)> = Vec::new();
        if have {
            all.push(("model", "Choose a model".into(), String::new()));
        }
        if let Some((var, _)) = p.found() {
            all.push(("shell", format!("Use {var}"), "it is in your shell already".into()));
        }
        match p.how {
            How::Key | How::Browser => all.push(("key", if have { "Change the API key" } else { "Paste an API key" }.into(), format!("made at {}", p.site()))),
            How::Local if have => all.push(("local", "Look for it again".into(), String::new())),
            How::Own if have => {
                all.push(("ownkey", "Change the API key".into(), text::plain(&self.config.base(p))));
                all.push(("address", "Change the address".into(), "and its key".into()));
            }
            How::Cloud if have => all.push(("cloud", "Look for new models".into(), String::new())),
            How::Local | How::Own | How::Cloud => {}
        }
        if p.how == How::Browser {
            all.push(("browser", "Sign in with your browser".into(), "makes a key for this computer".into()));
        }
        // lovecode's own models come with the sign-in: /logout ends that.
        if have && p.how != How::Cloud {
            all.push(("out", "Remove".into(), "takes it and its key off this computer".into()));
        }
        all.into_iter().map(|(id, name, note)| Item { id: format!("{}\n{id}", p.id), name, note, asks: false, at: None, group: "" }).collect()
    }

    pub fn pick_provider(&mut self, id: &str) {
        let Some(p) = providers::get(id) else { return };
        if self.ways(p).len() > 1 {
            return self.open(Place::Ways(p));
        }
        match p.how {
            How::Local => self.attempt(p, String::new(), String::new(), false, None, Place::Providers),
            How::Own => self.open(Place::Address),
            How::Cloud if self.config.signed_in() => self.attempt(p, String::new(), String::new(), false, None, Place::Providers),
            How::Cloud => self.login(),
            How::Key | How::Browser => self.open(Place::Key(p)),
        }
    }

    pub fn pick_way(&mut self, id: &str) {
        let Some((p, way)) = id.split_once('\n').and_then(|(p, w)| Some((providers::get(p)?, w))) else { return };
        match way {
            "model" => self.choose_model(),
            "shell" => {
                if let Some((var, key)) = p.found() {
                    self.attempt(p, key, String::new(), false, Some(var), Place::Ways(p));
                }
            }
            "local" | "cloud" => self.attempt(p, String::new(), String::new(), false, None, Place::Ways(p)),
            "address" => {
                self.trying.base = self.config.base(p);
                self.open(Place::Address);
            }
            "ownkey" => {
                self.trying.base = self.config.base(p);
                self.open(Place::OwnKey);
            }
            "browser" => self.browser(p),
            "out" => {
                let Some(l) = &mut self.pick else { return };
                if l.sure.is_none() {
                    l.sure = Some(id.to_owned());
                } else {
                    self.forget_provider(p.id);
                }
            }
            _ => self.open(Place::Key(p)),
        }
    }

    /// Shows a step.
    fn open(&mut self, place: Place) {
        let at = |p: &Provider| format!("Connect › {}", p.name);
        match place {
            Place::Chat if self.welcome.is_some() => self.greet(),
            Place::Chat => (self.pick, self.prompt, self.fault) = (None, None, None),
            Place::Providers => self.connect(),
            Place::Ways(p) => {
                (self.prompt, self.fault) = (None, None);
                self.pick = Some(Pick::new(Kind::Way, &at(p), self.ways(p)));
            }
            Place::Key(p) => self.ask_for(Prompt {
                title: format!("{} › API key", at(p)),
                label: format!("Paste your {} key. You make one at {}.", p.name, p.site()),
                page: None,
                help: "enter tries it   ctrl+o opens that page   esc goes back",
                secret: true,
                want: Want::Key(p),
                input: Input::default(),
            }),
            Place::Address => {
                let mut input = Input::default();
                input.set(std::mem::take(&mut self.trying.base));
                self.ask_for(Prompt {
                    title: "Connect › Your own address".into(),
                    label: "The address, like https://models.example.com/v1".into(),
                    page: None,
                    help: "enter goes on   esc goes back",
                    secret: false,
                    want: Want::Address,
                    input,
                });
            }
            Place::OwnKey => {
                let base = std::mem::take(&mut self.trying.base);
                self.ask_for(Prompt {
                    title: "Connect › Your own address › Key".into(),
                    label: format!("The key for {base}. Leave it empty if it needs none."),
                    page: None,
                    help: "enter tries it   esc goes back",
                    secret: true,
                    want: Want::OwnKey(base),
                    input: Input::default(),
                });
            }
        }
    }

    /// One step back. False: nothing is open.
    pub fn go_back(&mut self) -> bool {
        if !self.trying.what.is_empty() {
            self.stop_waiting();
            let t = std::mem::take(&mut self.trying);
            let from = t.from;
            // Only an address of your own is kept: another provider's must
            // never stand where your next key goes.
            if matches!(from, Place::OwnKey) {
                self.trying.base = t.base;
            }
            self.over |= self.only_login;
            self.open(from);
            return true;
        }
        if let Some(p) = self.prompt.take() {
            self.stop_waiting();
            self.over |= self.only_login;
            let (to, last) = match p.want {
                Want::Key(p) if self.ways(p).len() > 1 => (Place::Ways(p), "key"),
                Want::Key(p) => (Place::Providers, p.id),
                Want::Code => providers::get("openrouter").map_or((Place::Providers, ""), |p| (Place::Ways(p), "browser")),
                Want::Address => (Place::Providers, "own"),
                Want::OwnKey(base) => {
                    self.trying.base = base;
                    (Place::Address, "")
                }
                Want::Login => (Place::Chat, ""),
            };
            self.open(to);
            self.stand_on(last);
            return true;
        }
        let Some(p) = &mut self.pick else { return false };
        if !p.kind.inline() && !p.search.text.is_empty() {
            p.search.take();
            p.at = 0;
        } else if p.sure.take().is_some() {
        } else if p.kind == Kind::Way {
            let of = p.all.first().and_then(|i| i.id.split_once('\n')).map_or_else(String::new, |i| i.0.to_owned());
            self.connect();
            self.stand_on(&of);
        } else {
            self.open(Place::Chat);
        }
        true
    }

    /// Where you came from is where you stand again.
    fn stand_on(&mut self, id: &str) {
        if let Some(p) = &mut self.pick {
            p.at = p.all.iter().position(|i| i.id == id || i.id.split_once('\n').is_some_and(|i| i.1 == id)).unwrap_or(0);
        }
    }

    /// Opens a page to say yes on, and waits for it.
    fn browser(&mut self, p: &'static Provider) {
        self.stop_waiting();
        self.pass = Pass::new();
        let pass = self.pass.clone();
        let (page, waits) = wait_for(self, true, |port| pass.page(port), self.wire.tell.clone(), self.n);
        self.waits = waits;
        self.ask_for(Prompt {
            title: format!("Connect › {} › Browser", p.name),
            label: "Say yes in your browser, or paste the code it shows. The page:".into(),
            page: Some(page),
            help: "ctrl+o opens it again   ctrl+y copies it   esc goes back",
            secret: true,
            want: Want::Code,
            input: Input::default(),
        });
    }

    /// Opens the page of the prompt: to say yes on, or to make a key.
    pub fn open_page(&mut self) {
        match &self.prompt {
            Some(Prompt { page: Some(page), .. }) => _ = providers::open_page(page),
            Some(Prompt { want: Want::Key(p), .. }) => _ = providers::open_page(p.keys),
            _ => {}
        }
    }

    pub fn copy_page(&mut self) {
        if let Some(Prompt { page: Some(page), help, .. }) = &mut self.prompt {
            crate::clip::copy(page);
            *help = "Copied.   ctrl+o opens it again   esc goes back";
        }
    }

    /// Tries a key, off to the side. `from`: where to go when it doesn't do.
    #[allow(clippy::too_many_arguments)]
    pub fn attempt(&mut self, p: &'static Provider, key: String, base: String, anthropic: bool, shell: Option<&'static str>, from: Place) {
        self.stop_waiting();
        (self.pick, self.prompt, self.fault) = (None, None, None);
        let base = if base.is_empty() { self.config.base(p) } else { base };
        self.trying = Trying { provider: Some(p), key: key.clone(), base: base.clone(), anthropic, shell, title: format!("Connect › {}", p.name), what: format!("Trying {}…", if p.how == How::Own { base.as_str() } else { p.name }), from, ..Trying::default() };
        let (n, tell) = (self.n, self.wire.tell.clone());
        let own = p.how == How::Own;
        let signed = (p.how == How::Cloud).then(|| self.config.clone());
        self.waits = Some(
            self.runtime
                .spawn(async move {
                    // The Keychain is asked through a program, which takes a moment.
                    let key = match signed {
                        Some(c) => tokio::task::spawn_blocking(move || c.cloud_token()).await.ok().flatten().unwrap_or_default(),
                        None => key,
                    };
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
        // Back where it was written, with why: a wrong letter is quickly put right.
        let from = t.from;
        let base = t.base.clone();
        let again = |app: &mut Self, why: String| {
            if matches!(from, Place::OwnKey) {
                app.trying.base = base;
            }
            // Signed in, but with nothing to think with: what did so before goes on.
            if p.how == How::Cloud && matches!(from, Place::Chat) && app.welcome.is_none() {
                let on = app.config.first().map(|c| format!(" {} goes on.", text::plain(&c.name))).unwrap_or_default();
                app.say(&format!("{}{on}", why.trim_end_matches(NO_MODELS_HINT)));
                app.space();
                app.over |= app.only_login;
                return;
            }
            app.open(from);
            app.fault = Some(why);
            if p.how == How::Cloud && app.welcome.is_some() {
                app.look_again();
            }
        };
        let all = match r {
            Ok(all) => all,
            Err(Fault::Wrong) if p.how == How::Cloud => return again(self, "Your sign-in to lovecode has ended. /login brings it back.".into()),
            Err(Fault::Wrong) => return again(self, format!("{} didn't take that key.", p.name)),
            Err(Fault::Empty) => return again(self, format!("The key works, but there is no credit left at {}.", p.name)),
            Err(Fault::Quiet(why)) => return again(self, why),
        };
        let Some(best) = providers::best(&all) else {
            let why = if p.how == How::Local { format!("{} has no model that can use tools. Try: ollama pull qwen3-coder", p.name) } else { "None of its models can use tools, which work on code needs.".into() };
            return again(self, why);
        };
        // A new key for one that was here: the model they chose there stays, and
        // so does whoever thinks now.
        let had = self.config.have.get(p.id).map(|h| h.model.clone());
        let best = had.as_ref().and_then(|h| all.iter().find(|m| m.id == *h && m.tools)).unwrap_or(best);
        let goes_on = self.config.first().filter(|c| had.is_some() && p.how != How::Cloud && c.provider != p.id);
        let choice = Choice { provider: p.id.into(), model: best.id.clone(), name: best.name.clone(), context: best.context };
        let base = if t.base == p.base() || p.how == How::Cloud { "" } else { &t.base };
        let others = self.config.have.keys().any(|k| k != providers::CLOUD);
        match config::connected(p, &t.key, t.shell, base, t.anthropic, all.len(), &choice) {
            Ok(c) => self.config = c,
            Err(e) => return again(self, format!("I couldn't save it: {e:#}")),
        }
        if let Some(now) = &goes_on
            && let Ok(c) = Config::change(|c| c.usual = now.clone())
        {
            self.config = c;
        }
        self.models.retain(|m| m.provider != p.id);
        self.models.extend(all);
        self.think();
        self.greeted();
        self.space();
        if p.how == How::Cloud {
            self.say(&format!("{} thinks now, on your lovecode plan. /model picks another{}.", choice.name, if others { ", yours too" } else { "" }));
            self.ask_account();
        } else if let Some(now) = goes_on {
            self.say(&format!("{} is saved. {} goes on; /model picks another.", p.name, text::plain(&now.name)));
        } else {
            self.say(&format!("{} is connected, with {}. /model picks another.", p.name, choice.name));
        }
        self.space();
        self.over |= self.only_login;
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
            let name = providers::get(id).map_or("It", |p| p.name);
            let on = self.config.first().map(|c| format!(" {} thinks now.", text::plain(&c.name))).unwrap_or_default();
            self.space_say(&format!("{name} is removed, and its key with it.{on}"));
        }
        self.connect();
    }

    /// Tells the agent who thinks now.
    pub fn think(&self) {
        let (config, effort, wire) = (self.config.clone(), self.effort, self.wire.clone());
        // The Keychain is asked through a program, which takes a moment.
        self.runtime.spawn_blocking(move || wire.think(config.first().filter(|_| config.signed_in()).and_then(|c| config.mind(&c, effort))));
    }

    /* ---------- models ---------- */

    pub fn choose_model(&mut self) {
        // What an admin added or took away since love began.
        self.ask_account();
        if self.config.have.is_empty() {
            return self.connect();
        }
        (self.prompt, self.fault) = (None, None);
        let mut pick = Pick::new(Kind::Model, "Model", vec![]);
        pick.waits = PROVIDERS.iter().filter(|p| self.config.have.contains_key(p.id)).count();
        self.pick = Some(pick);
        self.fill_models();
        for p in PROVIDERS.iter().filter(|p| self.config.have.contains_key(p.id)) {
            let (config, tell) = (self.config.clone(), self.wire.tell.clone());
            self.runtime.spawn(async move {
                let have = config.have[p.id].clone();
                let base = config.base(p);
                let key = tokio::task::spawn_blocking(move || config.key(p.id)).await.ok().flatten();
                let all = match key {
                    Some(key) => providers::attempt(p, &key, &base, have.anthropic || p.id == "anthropic").await.unwrap_or_default(),
                    None => vec![],
                };
                let _ = tell.send(Told::Models(p.id, all));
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
            let group = providers::get(m.provider).map_or("", |p| if p.how == How::Cloud { "lovecode, no key needed" } else { p.name });
            Item { id: format!("{}\n{}", m.provider, m.id), name: m.name.clone(), note, asks: false, at: None, group }
        };
        // What the plan brings comes before keys of one's own, each together.
        let order = |m: &&Model| PROVIDERS.iter().position(|p| p.id == m.provider);
        let mut of: Vec<&Model> = self.models.iter().filter(|m| m.tools).collect();
        of.sort_by_key(order);
        let mut all: Vec<Item> = of.into_iter().map(item).collect();
        let id = format!("{}\n{}", now.provider, now.model);
        match all.iter().position(|i| i.id == id) {
            Some(i) => {
                all[..=i].rotate_right(1);
                all[0].group = "Now";
            }
            None if !now.model.is_empty() => all.insert(0, Item { id, name: now.name.clone(), note: "now".into(), asks: false, at: None, group: "Now" }),
            None => {}
        }
        if let Some(p) = &mut self.pick {
            p.all = all;
        }
    }

    pub fn pick_model(&mut self, id: &str) {
        self.pick = None;
        let Some((provider, model)) = id.split_once('\n') else { return };
        let known = self.models.iter().find(|m| m.provider == provider && m.id == model);
        let choice = Choice { provider: provider.into(), model: model.into(), name: known.map_or_else(|| providers::pretty(model), |m| m.name.clone()), context: known.and_then(|m| m.context) };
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
        self.login_by(false);
    }

    /// `elsewhere`: the browser is on another device, so its page shows a
    /// code to paste here.
    pub fn login_by(&mut self, elsewhere: bool) {
        self.stop_waiting();
        self.pass = Pass::new();
        let (config, pass) = (self.config.clone(), self.pass.clone());
        let (page, waits) = wait_for(self, !elsewhere, |port| cloud::page(&config, &pass, port), self.wire.tell.clone(), self.n);
        self.waits = waits;
        self.ask_for(Prompt {
            title: "Sign in to lovecode".into(),
            label: if elsewhere { "Open this page on any device, say yes, and paste the code it shows:" } else { "Say yes in your browser, or paste the code it shows, or an API key from Settings. The page:" }.into(),
            page: Some(page),
            help: if elsewhere { "enter signs in   ctrl+y copies the link   esc goes back" } else { "ctrl+o opens it again   ctrl+y copies it   esc goes back" },
            secret: true,
            want: Want::Login,
            input: Input::default(),
        });
    }

    pub fn sign_in(&mut self, code: String) {
        self.stop_waiting();
        self.trying = Trying { title: "Sign in to lovecode".into(), what: "Signing in…".into(), ..Trying::default() };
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
        self.trying = Trying::default();
        match r {
            Ok(c) => {
                self.config = c;
                // Nobody thinks yet: the first screen stays until the plan's
                // models are here, and never asks a new person for a key.
                if self.welcome.is_some() && self.config.first().is_none() {
                    return self.enter_lovecode();
                }
                self.greeted();
                self.space_say(&format!("Signed in to lovecode as {}. Your cloud tasks are in /sessions.", self.config.cloud_user));
                // Who signs in wants what the plan has, with no key to bring.
                if let Some(p) = providers::get(providers::CLOUD) {
                    let from = Place::Chat;
                    self.attempt(p, String::new(), String::new(), false, None, from);
                    return;
                }
            }
            Err(e) if self.welcome.is_some() => {
                self.greet();
                self.fault = Some(e);
                return;
            }
            Err(e) => self.wrong(&e),
        }
        self.space();
        self.over |= self.only_login;
    }

    /// Asks lovecode for the plan and its models, off to the side.
    pub fn ask_account(&self) {
        if !self.config.signed_in() {
            return;
        }
        let (config, tell) = (self.config.clone(), self.wire.tell.clone());
        self.runtime.spawn(async move {
            let base = format!("{}/v1", config.cloud());
            let key = tokio::task::spawn_blocking(move || config.cloud_token()).await.ok().flatten().unwrap_or_default();
            let _ = tell.send(Told::Account(providers::account(&key, &base).await));
        });
    }

    /// The first screen's way in: the browser, or for who is signed in the
    /// models of their plan.
    pub fn enter_lovecode(&mut self) {
        match providers::get(providers::CLOUD).filter(|_| self.config.signed_in()) {
            Some(p) => self.attempt(p, String::new(), String::new(), false, None, Place::Chat),
            None => self.login(),
        }
    }

    /// Asks once more in a moment, while the first screen waits for a model.
    fn look_again(&mut self) {
        if std::mem::replace(&mut self.looks_again, true) {
            return;
        }
        let tell = self.wire.tell.clone();
        self.runtime.spawn(async move {
            tokio::time::sleep(Duration::from_secs(10)).await;
            let _ = tell.send(Told::LookAgain);
        });
    }

    pub fn looked_again(&mut self) {
        self.looks_again = false;
        if self.welcome.is_some() && self.config.signed_in() && self.config.first().is_none() {
            // Not while they are busy with something else here.
            if self.trying.what.is_empty() {
                self.ask_account();
            }
            self.look_again();
        }
    }

    /// Something was used: how much is left?
    pub fn used(&self) {
        if self.config.first().is_some_and(|c| c.provider == providers::CLOUD) {
            self.ask_account();
        }
    }

    pub fn accounted(&mut self, r: Result<(Vec<Model>, Option<Account>), Fault>) {
        let asked = std::mem::take(&mut self.asks_usage);
        let cloud = self.config.first().filter(|c| c.provider == providers::CLOUD);
        let (all, account) = match r {
            Ok(r) => r,
            // Away for a moment: only who asked wants to know.
            Err(Fault::Wrong) if config::var("LOVECODE_TOKEN").is_some() => return self.sign_in_first(Some("lovecode doesn't take the LOVECODE_TOKEN in your shell. Take it out, then sign in.")),
            Err(Fault::Wrong) => {
                if let Ok(c) = config::signed(None) {
                    self.config = c;
                }
                return self.sign_in_first(Some("Your sign-in to lovecode has ended."));
            }
            Err(Fault::Quiet(why)) if asked => return self.space_say(&format!("lovecode: {why}")),
            Err(_) => return,
        };
        // An admin may have taken the model away, or the plan may have changed.
        if let (Some(now), Some(best)) = (&cloud, providers::best(&all)) && self.working.is_none() && !all.iter().any(|m| m.id == now.model) {
            let (id, said) = (format!("{}\n{}", providers::CLOUD, best.id), format!("{} isn't in your plan any more, so {} thinks now. /model picks another.", now.name, best.name));
            let open = self.pick.take();
            self.models.retain(|m| m.provider != providers::CLOUD);
            self.models.extend(all.clone());
            self.pick_model(&id);
            self.pick = open;
            self.space_say(&said);
        }
        self.models.retain(|m| m.provider != providers::CLOUD);
        self.models.extend(all);
        self.account = account;
        self.take_in();
        let Some(a) = self.account.clone() else {
            if asked {
                self.space_say("lovecode didn't say how your plan stands.");
            }
            return;
        };
        if asked {
            return self.show_usage(&a);
        }
        let step = [100, 80].into_iter().find(|s| a.used() >= *s).unwrap_or(0);
        if step > self.warned && cloud.is_some() && self.working.is_none() {
            let again = a.again().map(|d| format!(" It starts again on {d}.")).unwrap_or_default();
            self.space_say(&if step == 100 {
                format!("What your {} plan includes is used up.{again} /usage shows more, and /connect adds a key of your own.", text::plain(&a.plan_name))
            } else {
                format!("{}% of what your {} plan includes is used.{again}", a.used(), text::plain(&a.plan_name))
            });
        }
        self.warned = step;
    }

    /// lovecode's models may come after the sign-in: an admin adds the first
    /// one, or a plan begins. From then on they are here like after /login.
    fn take_in(&mut self) {
        let all: Vec<Model> = self.models.iter().filter(|m| m.provider == providers::CLOUD).cloned().collect();
        let Some(best) = providers::best(&all).filter(|_| !self.config.have.contains_key(providers::CLOUD)) else { return };
        let choice = Choice { provider: providers::CLOUD.into(), model: best.id.clone(), name: best.name.clone(), context: best.context };
        let had = self.config.first();
        let Ok(c) = config::offered(&choice, all.len()) else { return };
        self.config = c;
        match had {
            // Someone thinks already, and nobody asked for another.
            Some(now) => self.space_say(&format!("Your lovecode plan has models now: {} thinks with no key of yours. /model picks it; {} goes on until then.", text::plain(&choice.name), text::plain(&now.name))),
            None => {
                self.think();
                self.greeted();
                self.space_say(&format!("{} thinks now, on your lovecode plan. /model picks another.", text::plain(&choice.name)));
            }
        }
    }

    fn show_usage(&mut self, a: &Account) {
        const WIDE: usize = 24;
        if !a.limited {
            self.space();
            self.row(format!("  {BOLD}{}{END}{DIM} · {} · {}{END}", text::plain(&a.plan_name), text::plain(&a.workspace), text::plain(&self.config.cloud_user)));
            self.say(&format!("{} used this month with lovecode's models, in the terminal and on the web together. There is no limit for now.", a.spent()));
            self.space();
            return;
        }
        let used = a.used();
        let full = (usize::from(used) * WIDE).div_ceil(100);
        self.space();
        self.row(format!("  {BOLD}{}{END}{DIM} · {} · {}{END}", text::plain(&a.plan_name), text::plain(&a.workspace), text::plain(&self.config.cloud_user)));
        let again = a.again().map(|d| format!(", starts again on {d}")).unwrap_or_default();
        self.row(format!("  {}{}{END}{DIM}{}{END} {used}% used{DIM}{again}{END}", if used >= 80 { WARM } else { crate::text::CODE }, "█".repeat(full), "░".repeat(WIDE - full)));
        self.say("lovecode's models count here, in the terminal and on the web together. Your own keys don't.");
        for plan in ["pro", "team"] {
            let names: Vec<String> = a.locked.iter().filter(|l| l.plan == plan).map(|l| text::plain(&l.name)).collect();
            if !names.is_empty() {
                self.say(&format!("With {}: {}", if plan == "pro" { "Pro" } else { "Team" }, names.join(", ")));
            }
        }
        if a.plan != "enterprise" {
            self.say(&format!("Plans: {}/settings?section=billing", self.config.cloud()));
        }
        self.space();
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
        self.prompt = None;
        let why = match k {
            Some(Ok(code)) if login => return self.sign_in(code),
            Some(Ok(code)) => return self.code(code),
            Some(Err(Fault::Quiet(why))) => why,
            Some(Err(_)) => "That code didn't work.".into(),
            None => "You said no in the browser, so nothing changed.".into(),
        };
        match providers::get("openrouter").filter(|_| !login) {
            Some(p) => {
                self.open(Place::Ways(p));
                self.fault = Some(why);
            }
            None if self.welcome.is_some() => {
                self.greet();
                self.fault = Some(why);
            }
            None => self.wrong(&why),
        }
        self.over |= self.only_login;
    }

    /// OpenRouter's code becomes a key, and the key is tried.
    fn code(&mut self, code: String) {
        self.stop_waiting();
        let Some(p) = providers::get("openrouter") else { return };
        let (pass, n, tell) = (self.pass.clone(), self.n, self.wire.tell.clone());
        self.trying = Trying { provider: Some(p), base: p.base(), title: "Connect › OpenRouter".into(), what: "Fetching the key…".into(), from: Place::Ways(p), ..Trying::default() };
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
            Want::Key(who) => self.attempt(who, text, String::new(), false, None, Place::Key(who)),
            Want::Code if text.starts_with("sk-or-") => {
                if let Some(who) = providers::get("openrouter") {
                    self.attempt(who, text, String::new(), false, None, Place::Ways(who));
                }
            }
            Want::Code => self.code(text),
            Want::Address => match url::Url::parse(&text) {
                Ok(u) if matches!(u.scheme(), "http" | "https") && u.host().is_some() => {
                    self.trying.base = text.trim_end_matches('/').to_owned();
                    self.open(Place::OwnKey);
                }
                _ => {
                    self.trying.base = text;
                    self.open(Place::Address);
                    self.fault = Some("That isn't an address. It begins with https:// or http://".into());
                }
            },
            Want::OwnKey(base) => {
                if let Some(own) = providers::get("own") {
                    self.attempt(own, text, base, false, None, Place::OwnKey);
                }
            }
            Want::Login => self.sign_in(text),
        }
    }

    fn space_say(&mut self, s: &str) {
        self.space();
        self.say(s);
    }
}

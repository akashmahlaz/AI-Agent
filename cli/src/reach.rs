//! Everything the window asks for that takes a while: it is done elsewhere,
//! and the answer comes back as something told.

use std::path::PathBuf;
use std::sync::mpsc::Sender;
use std::time::Duration;

use tokio::runtime::Handle;
use tokio::task::AbortHandle;

use crate::agent::snapshot::{said, theirs};
use crate::config::Config;
use crate::providers::{self, Fault, How, PROVIDERS, Pass, Provider};
use crate::told::{Branch, Told};

pub struct Reach {
    runtime: Handle,
    tell: Sender<Told>,
    root: PathBuf,
}

impl Reach {
    pub fn new(runtime: Handle, tell: Sender<Told>, root: PathBuf) -> Self {
        Reach { runtime, tell, root }
    }

    fn go(&self, work: impl Future<Output = Told> + Send + 'static) -> AbortHandle {
        let tell = self.tell.clone();
        self.runtime
            .spawn(async move {
                let _ = tell.send(work.await);
            })
            .abort_handle()
    }

    /// Looks whether a server on this computer runs.
    pub fn near(&self, p: &'static Provider) {
        self.go(async move { Told::Near(p.id, providers::here(p).await) });
    }

    pub fn all_near(&self) {
        PROVIDERS.iter().filter(|p| p.how == How::Local).for_each(|p| self.near(p));
    }

    /// The models of all who are connected.
    pub fn models(&self, config: &Config) {
        for p in PROVIDERS.iter().filter(|p| config.have.contains_key(p.id)) {
            let config = config.clone();
            let tell = self.tell.clone();
            self.runtime.spawn(async move {
                let have = &config.have[p.id];
                let base = if have.base.is_empty() { p.base() } else { have.base.clone() };
                let c = config.clone();
                // The Keychain is asked through a program, which takes a moment.
                let key = tokio::task::spawn_blocking(move || c.key(p.id)).await.ok().flatten();
                if let Some(key) = key
                    && let Ok(all) = providers::attempt(p, &key, &base, have.anthropic || p.id == "anthropic").await {
                        let _ = tell.send(Told::Models(p.id, all));
                    }
            });
        }
    }

    /// Tries a key.
    pub fn attempt(&self, n: u32, p: &'static Provider, key: String, base: String, anthropic: bool) -> AbortHandle {
        self.go(async move { Told::Tried(n, providers::attempt(p, &key, &base, anthropic).await) })
    }

    /// Opens the page to say yes on, and waits for the browser to come back.
    /// Without a browser here, the page shows a code to type instead. Gives
    /// the page's address, and whether it was opened.
    pub fn sign_in(&self, n: u32, pass: &Pass) -> (String, bool, Option<AbortHandle>) {
        let door = providers::has_browser().then(|| std::net::TcpListener::bind(("127.0.0.1", 0)).ok()).flatten();
        let door = door.and_then(|d| Some((d.local_addr().ok()?.port(), d))).filter(|(_, d)| d.set_nonblocking(true).is_ok());
        let Some((port, door)) = door else { return (pass.page(None), false, None) };
        let page = pass.page(Some(port));
        let pass = pass.clone();
        let _in = self.runtime.enter();
        let Ok(door) = tokio::net::TcpListener::from_std(door) else { return (pass.page(None), false, None) };
        let waits = self.go(async move {
            // A code is good for ten minutes.
            match tokio::time::timeout(Duration::from_secs(900), pass.code(door)).await {
                Ok(Some(code)) => Told::Key(n, Some(pass.key(&code).await)),
                Ok(None) => Told::Key(n, None),
                Err(_) => Told::Key(n, Some(Err(Fault::Quiet("That took too long. Open it again with ctrl+o.".into())))),
            }
        });
        let opened = providers::open_page(&page);
        (page, opened, Some(waits))
    }

    /// A code that was typed by hand.
    pub fn code(&self, n: u32, pass: &Pass, code: String) -> AbortHandle {
        let pass = pass.clone();
        self.go(async move { Told::Key(n, Some(pass.key(&code).await)) })
    }

    pub fn branches(&self) {
        let root = self.root.clone();
        self.go(async move {
            let now = said(theirs(&root, &["branch", "--show-current"])).await.ok().filter(|b| !b.is_empty());
            let list = said(theirs(&root, &["for-each-ref", "--sort=-committerdate", "--count=200", "--format=%(refname:short)%09%(committerdate:relative)%09%(authorname)", "refs/heads"])).await.unwrap_or_default();
            let all = list
                .lines()
                .filter_map(|l| {
                    let mut p = l.split('\t');
                    let (name, when, who) = (p.next()?, p.next()?, p.next().unwrap_or(""));
                    let text = if now.as_deref() == Some(name) { "You are here now.".to_owned() } else { format!("Last change {when}, by {who}.") };
                    Some(Branch { name: name.to_owned(), text })
                })
                .collect();
            Told::Branches { now, all }
        });
    }

    /// Goes to a branch, or makes it.
    pub fn switch(&self, name: String, make: bool) {
        let root = self.root.clone();
        self.go(async move {
            let args = if make { vec!["switch", "--quiet", "--create", &name] } else { vec!["switch", "--quiet", &name] };
            let done = said(theirs(&root, &args)).await;
            Told::Switched(name, done.map(|_| make).map_err(|e| format!("{e:#}")))
        });
    }

    /// What is in the clipboard.
    pub fn paste(&self) {
        let tell = self.tell.clone();
        self.runtime.spawn_blocking(move || tell.send(crate::clip::paste()));
    }
}

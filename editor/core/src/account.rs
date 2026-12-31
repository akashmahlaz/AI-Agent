//! Signing in to lovecode, the same way `love login` does: a page in the
//! browser, and a code that comes back to this Mac on a port of its own.
//! The key goes to the Keychain; the editor and `love` share it.

use std::sync::Arc;
use std::time::Duration;

use crate::bridge::{Account, Event, Listener};
use crate::config::{self, Config};
use crate::providers::{self, Pass};

pub fn now() -> Account {
    let c = Config::load();
    Account { signed_in: c.signed_in(), who: c.cloud_user.clone() }
}

pub fn sign_out() {
    let _ = config::signed(None);
}

pub fn sign_in(listener: Arc<dyn Listener>) {
    std::thread::spawn(move || {
        let said = |error: Option<String>| listener.heard(Event::Signed { account: now(), error });
        let Ok(rt) = tokio::runtime::Builder::new_current_thread().enable_all().build() else { return said(Some("lovecode couldn't start the sign-in.".into())) };
        let r: Result<(), String> = rt.block_on(async {
            let config = Config::load();
            let pass = Pass::new();
            let door = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| e.to_string())?;
            let port = door.local_addr().map_err(|e| e.to_string())?.port();
            let url = crate::cloud::page(&config, &pass, Some(port));
            providers::open_page(&url);
            listener.heard(Event::SignInOpen { url });
            // A code is good for ten minutes.
            let code = tokio::time::timeout(Duration::from_secs(900), pass.code(door)).await.map_err(|_| "That took too long. Try again.".to_owned())?;
            let code = code.ok_or_else(|| "The sign-in was turned down in the browser.".to_owned())?;
            let (key, who) = crate::cloud::sign_in(&config, &pass, &code).await.map_err(|e| e.to_string())?;
            config::signed(Some((&key, &who))).map_err(|e| e.to_string())?;
            Ok(())
        });
        said(r.err());
    });
}

//! lovecode for Mac, the engine. Swift draws; everything else is here:
//! the text of open files, the file tree, search, git, the sign-in and the
//! agent. The agent is `love`'s own (cli/), which is the server's own, so the
//! editor thinks, edits and guards commands exactly as the terminal and the
//! cloud do.
//!
//! Swift reaches this crate through UniFFI: `Engine` is the one object, and
//! `Listener` is how the engine speaks back, from any thread.

// love's modules carry more than the editor uses.
#![allow(dead_code)]

uniffi::setup_scaffolding!("lovecore");

/// reqwest speaks TLS through ring, which is set up once, before anything
/// reaches the network: the account, the agent and the sign-in.
pub(crate) fn ready() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
}

// love's modules, compiled in as they are. They name each other as
// `crate::config`, `crate::told` and so on, so they live at this crate's root.
#[path = "../../../cli/src/agent/mod.rs"]
mod agent;
#[path = "../../../cli/src/cloud.rs"]
mod cloud;
#[path = "../../../cli/src/config.rs"]
mod config;
#[path = "../../../cli/src/keys.rs"]
mod keys;
#[path = "../../../cli/src/providers.rs"]
mod providers;
#[path = "../../../cli/src/scout.rs"]
mod scout;
#[path = "../../../cli/src/session.rs"]
mod session;
#[path = "../../../cli/src/text.rs"]
mod text;
#[path = "../../../cli/src/told.rs"]
mod told;

/// What love's main file gives the modules above.
mod env {
    pub mod proxy {
        pub const RELAY_ARG: &str = "__setup-relay";
        pub const SERVE_ARG: &str = "__serve-relay";
    }
}

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

fn here() -> libc::tm {
    // SAFETY: both calls only write to the values handed to them.
    unsafe {
        let now = libc::time(std::ptr::null_mut());
        let mut tm: libc::tm = std::mem::zeroed();
        libc::localtime_r(&now, &mut tm);
        tm
    }
}

/// The day, as in Dec 29.
fn today() -> String {
    let t = here();
    format!("{} {}", MONTHS[t.tm_mon.clamp(0, 11) as usize], t.tm_mday)
}

mod account;
mod bridge;
mod doc;
mod find;
mod git;
mod paint;
mod project;
mod recent;
mod work;

pub use bridge::*;
pub use project::Project;

mod agent;
mod codex;
mod config;
mod db;
mod delta;
mod email;
mod env;
mod http;
mod live;
mod notify;
mod state;
mod tools;

use std::{io, net::SocketAddr};

use anyhow::Result;
use axum::serve::ListenerExt;
use tokio::net::TcpListener;
use tower_http::trace::TraceLayer;
use tracing_subscriber::{EnvFilter, fmt, layer::SubscriberExt, util::SubscriberInitExt};

use crate::{agent::AgentRegistry, codex::CodexBridge, config::Config, state::AppState};

fn main() -> Result<()> {
    // Inside a setup sandbox this binary is only the network relay.
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some(env::proxy::RELAY_ARG) {
        env::proxy::relay_main(&args[2..]);
    }
    // Inside a preview's, the relay that lets the server in.
    if args.get(1).map(String::as_str) == Some(env::proxy::SERVE_ARG) {
        env::proxy::serve_main(&args[2..]);
    }
    // The benchmark's command line (http/bench.rs).
    if matches!(args.get(1).map(String::as_str), Some("bench-queue" | "bench-report")) {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
        let code = rt.block_on(http::bench::cli(&args[1..]))?;
        std::process::exit(code);
    }
    // A test account for the app on this machine (http/dev_account.rs).
    if args.get(1).map(String::as_str) == Some("dev-account") {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
        return rt.block_on(http::dev_account::cli());
    }
    // The first admin of a new installation (http/make_admin.rs).
    if args.get(1).map(String::as_str) == Some("make-admin") {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
        return rt.block_on(http::make_admin::cli(&args[2..]));
    }
    serve()
}

#[tokio::main]
async fn serve() -> Result<()> {
    dotenvy::dotenv().ok();
    init_tracing();

    let config = Config::from_env()?;
    env::init(config.workspace_root.clone());
    let pool = db::connect(&config.database_url).await?;
    // Opt-in so an existing database that was set up by hand isn't touched.
    if matches!(std::env::var("LOVECODE_MIGRATE").as_deref(), Ok("1" | "true")) {
        db::migrate(&pool).await?;
        tracing::info!("database migrations applied");
    }
    // Everything sealed moves to the key that is for secrets only, when there is one.
    let moved = tools::crypto::reseal(&pool).await?;
    if moved > 0 {
        tracing::info!(moved, "stored secrets sealed with the new key");
    }
    // Provider keys saved before encryption at rest are encrypted now.
    match http::settings::encrypt_plain_provider_keys(&pool).await {
        Ok((0, 0)) => {}
        Ok((sealed, unreadable)) => tracing::info!(sealed, unreadable, "encrypted stored provider keys"),
        Err(err) => tracing::error!("could not encrypt stored provider keys: {err:#}"),
    }
    // Close runs a previous process left unfinished, before anyone can
    // open them and wait on a stream that will never end.
    http::bench::recover(&pool).await;
    let interrupted = match agent::recovery::recover_interrupted_runs(&pool).await {
        Ok(list) => {
            if !list.is_empty() {
                tracing::warn!(tasks = list.len(), "runs left unfinished by a restart continue");
            }
            list
        }
        Err(err) => {
            tracing::error!("could not close unfinished runs: {err:#}");
            Vec::new()
        }
    };

    let agents = AgentRegistry::new();
    let state = AppState {
        codex: CodexBridge::new(config.codex_command.clone()),
        agents: agents.clone(),
        config: config.clone(),
        db: pool,
        mailer: email::Mailer::from_env(),
    };

    // Each task's commands get their own CPU, memory and process caps (set
    // up before anything else starts a process).
    agent::limits::init();
    http::spawn_jobs(&state);
    http::bench::spawn_queue(state.clone());
    // Tasks a restart cut off pick up where they stopped.
    http::resume_after_restart(state.clone(), interrupted);
    // Probe for the sandbox now, so the log says at startup whether agents
    // can run shell commands.
    agent::sandbox::available();
    // Pull request state and snoozed inbox items.
    http::board::spawn_jobs(state.clone());
    let app = http::router(state).layer(TraceLayer::new_for_http());
    let (listener, bound_addr) = bind_with_dev_fallback(config.bind_addr).await?;
    // Streamed tokens are small writes; without TCP_NODELAY, Nagle's
    // algorithm can hold each one back while it waits for an ACK.
    let listener = listener.tap_io(|tcp| {
        if let Err(err) = tcp.set_nodelay(true) {
            tracing::trace!("failed to set TCP_NODELAY on incoming connection: {err:#}");
        }
    });

    tracing::info!(addr = %bound_addr, "lovecode api listening");
    // into_make_service turns the routes into services once. Handing the
    // Router to serve directly would rebuild its whole route table for every
    // new connection (about 90 KB each with this many routes).
    axum::serve(listener, app.into_make_service())
        .with_graceful_shutdown(drain(agents.clone()))
        .await?;
    // Streams have closed; give any run still working its last moments.
    wait_for_runs(&agents, DRAIN_LIMIT).await;

    Ok(())
}

fn init_tracing() {
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("lovecode=debug,tower_http=info,sqlx=warn"));

    tracing_subscriber::registry()
        .with(filter)
        .with(fmt::layer())
        .init();
}

async fn bind_with_dev_fallback(preferred: SocketAddr) -> Result<(TcpListener, SocketAddr)> {
    match TcpListener::bind(preferred).await {
        Ok(listener) => return Ok((listener, preferred)),
        Err(error) if is_addr_in_use(&error) && preferred.port() != 0 => {
            tracing::warn!(
                addr = %preferred,
                error = %error,
                "preferred API port is already in use; trying nearby development ports"
            );
        }
        Err(error) => return Err(error.into()),
    }

    for port in preferred.port().saturating_add(1)..=preferred.port().saturating_add(10) {
        let candidate = SocketAddr::new(preferred.ip(), port);
        match TcpListener::bind(candidate).await {
            Ok(listener) => {
                tracing::warn!(
                    preferred = %preferred,
                    bound = %candidate,
                    "lovecode bound to fallback development port"
                );
                return Ok((listener, candidate));
            }
            Err(error) if is_addr_in_use(&error) => continue,
            Err(error) => return Err(error.into()),
        }
    }

    anyhow::bail!("no available lovecode API port found near {preferred}")
}

fn is_addr_in_use(error: &io::Error) -> bool {
    error.kind() == io::ErrorKind::AddrInUse
}

/// How long a stop (a deploy) waits for running replies to finish. The
/// service manager's stop timeout must be longer.
const DRAIN_LIMIT: std::time::Duration = std::time::Duration::from_secs(150);

/// On a stop signal: refuse new runs, and stop accepting connections. Open
/// run streams close by themselves when their runs end. If something still
/// holds on past the limit, exit anyway; restart recovery tidies up.
async fn drain(agents: AgentRegistry) {
    shutdown_signal().await;
    agent::runner::DRAINING.store(true, std::sync::atomic::Ordering::SeqCst);
    // Their open pages would hold the stop up.
    agent::preview::stop_all();
    agent::browser::stop_all();
    tracing::info!(live_runs = agents.len(), "stopping: waiting for running replies to finish");
    tokio::spawn(async {
        tokio::time::sleep(DRAIN_LIMIT + std::time::Duration::from_secs(10)).await;
        tracing::warn!("stop took too long; exiting");
        std::process::exit(0);
    });
}

async fn wait_for_runs(agents: &AgentRegistry, limit: std::time::Duration) {
    let started = std::time::Instant::now();
    while agents.len() > 0 && started.elapsed() < limit {
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
}

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("failed to install Ctrl+C handler");
    };

    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("failed to install signal handler")
            .recv()
            .await;
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}

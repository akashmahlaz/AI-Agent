use std::time::Duration;

use anyhow::Result;
use sqlx::{Pool, Postgres, postgres::PgPoolOptions};

pub async fn connect(database_url: &str) -> Result<Pool<Postgres>> {
    let pool = PgPoolOptions::new()
        .max_connections(std::env::var("LOVECODE_DB_POOL").ok().and_then(|v| v.parse().ok()).unwrap_or(20))
        .acquire_timeout(Duration::from_secs(5))
        .connect(database_url)
        .await?;

    Ok(pool)
}

pub async fn migrate(pool: &Pool<Postgres>) -> Result<()> {
    sqlx::migrate!("./migrations").run(pool).await?;
    Ok(())
}

/// Whether a database error is about the connection, not the query.
pub fn passing(e: &anyhow::Error) -> bool {
    match e.downcast_ref::<sqlx::Error>() {
        Some(sqlx::Error::Io(_) | sqlx::Error::Tls(_) | sqlx::Error::PoolTimedOut | sqlx::Error::WorkerCrashed | sqlx::Error::Protocol(_)) => true,
        // Lost connections (08), work it asks to be done again (40), too many
        // connections (53), not taking any now (55), a shutdown, restart or
        // timeout (57), trouble with its disk (58).
        Some(sqlx::Error::Database(d)) => d.code().is_some_and(|c| ["08", "40", "53", "55", "57", "58"].iter().any(|k| c.starts_with(k))),
        _ => false,
    }
}

/// Runs a write a task can't go on without, again and again for up to ten
/// minutes while the database is away (a restart, a failover, a full pool).
pub async fn patiently<T, F>(what: &str, mut work: impl FnMut() -> F) -> Result<T>
where
    F: std::future::Future<Output = Result<T>>,
{
    let started = std::time::Instant::now();
    let mut wait = Duration::from_millis(250);
    loop {
        match work().await {
            Err(e) if passing(&e) && started.elapsed() < Duration::from_secs(600) => {
                tracing::warn!(error = %format!("{e:#}"), wait_ms = wait.as_millis() as u64, "{what} failed; trying again");
                tokio::time::sleep(wait).await;
                wait = (wait * 2).min(Duration::from_secs(10));
            }
            r => return r.map_err(|e| anyhow::anyhow!("{what}: {e:#}")),
        }
    }
}

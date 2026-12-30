//! `server dev-account`: a test account for the app running on this machine,
//! so a person (or an agent checking its own work) can sign in without
//! touching a real account. No email is sent: the account starts verified
//! and past onboarding.
//!
//! It is only a command, never a route, and it refuses to run unless both
//! the web app and the database are on this machine. The password is new
//! every time and is written to `.env.dev-account` (git-ignored), not printed.

use uuid::Uuid;

const EMAIL: &str = "dev@lovecode.test";
const FILE: &str = ".env.dev-account";

/// Whether an address points at this machine.
fn is_local(address: &str) -> bool {
    url::Url::parse(address)
        .ok()
        .and_then(|u| u.host_str().map(|h| matches!(h, "localhost" | "127.0.0.1" | "[::1]" | "::1")))
        .unwrap_or(false)
}

pub async fn cli() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    let config = crate::config::Config::from_env()?;
    anyhow::ensure!(is_local(&config.web_origin), "dev-account only works when LOVECODE_WEB_ORIGIN is localhost");
    anyhow::ensure!(is_local(&config.database_url), "dev-account only works with a database on localhost");

    let db = sqlx::postgres::PgPoolOptions::new().max_connections(1).connect(&config.database_url).await?;
    let password = Uuid::new_v4().simple().to_string();
    let hash = super::auth::hash_password(&password).map_err(|e| anyhow::anyhow!("{e}"))?;
    let id: Uuid = sqlx::query_scalar(
        "insert into users (id, email, display_name, password_hash, email_verified_at, onboarded_at, terms_version, terms_accepted_at)
         values ($1, $2, 'Dev', $3, now(), now(), $4, now())
         on conflict (email) do update set password_hash = $3, failed_logins = 0, locked_until = null
         returning id",
    )
    .bind(Uuid::now_v7())
    .bind(EMAIL)
    .bind(hash)
    .bind(super::account::TERMS_VERSION)
    .fetch_one(&db)
    .await?;
    super::workspaces::ensure_personal(&db, id).await.map_err(|e| anyhow::anyhow!("{e}"))?;

    write_private(&format!("DEV_EMAIL={EMAIL}\nDEV_PASSWORD={password}\n"))?;
    println!("Test account ready. Sign in at {}/login with the email and password in {FILE}.", config.web_origin);
    Ok(())
}

/// Only this user can read the file.
fn write_private(text: &str) -> std::io::Result<()> {
    use std::io::Write;
    let mut open = std::fs::OpenOptions::new();
    open.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut open, 0o600);
    open.open(FILE)?.write_all(text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::is_local;

    #[test]
    fn only_this_machine_counts_as_local() {
        assert!(is_local("http://localhost:3000"));
        assert!(is_local("postgres://me:pw@127.0.0.1:5432/lovecode"));
        assert!(!is_local("https://lovecode.ai"));
        assert!(!is_local("https://localhost.example.com"));
        assert!(!is_local("postgres://me:localhost@db.example.com/lovecode"));
        assert!(!is_local(""));
    }
}

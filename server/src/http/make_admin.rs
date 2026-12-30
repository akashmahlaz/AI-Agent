//! `server make-admin <email>…`: gives accounts the admin role in the
//! database (`users.role`), which is the only thing that opens the console.
//! It is for the first admin of a new installation; after that, admins make
//! others in the console's People page.
//!
//! It is only a command, never a route. With `-` it reads the addresses from
//! stdin, so they stay out of process lists and logs.

use sqlx::PgPool;
use uuid::Uuid;

use super::audit::{self, Audit};

#[derive(Debug, PartialEq)]
pub enum Done {
    Made,
    Already,
    /// Nobody confirmed that this address is theirs.
    Unconfirmed,
    Nobody,
}

pub async fn make(db: &PgPool, email: &str) -> super::error::AppResult<Done> {
    let mut tx = db.begin().await?;
    let found: Option<(Uuid, String, bool)> = sqlx::query_as("select id, role, email_verified_at is not null from users where lower(email) = lower($1) and not is_service for update").bind(email.trim()).fetch_optional(&mut *tx).await?;
    let Some((id, role, confirmed)) = found else { return Ok(Done::Nobody) };
    if role == "admin" {
        return Ok(Done::Already);
    }
    if !confirmed {
        return Ok(Done::Unconfirmed);
    }
    sqlx::query("update users set role = 'admin' where id = $1").bind(id).execute(&mut *tx).await?;
    audit::write(&mut *tx, Audit::system("platform.role_set").target("user", id, None).after(serde_json::json!({ "role": "admin", "via": "make-admin" }))).await?;
    tx.commit().await?;
    Ok(Done::Made)
}

pub async fn cli(args: &[String]) -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    let mut emails = args.join(" ");
    if emails.trim() == "-" {
        emails.clear();
        std::io::Read::read_to_string(&mut std::io::stdin(), &mut emails)?;
    }
    let emails: Vec<&str> = emails.split([',', ' ', '\n', '\r', '\t']).filter(|e| !e.is_empty()).collect();
    anyhow::ensure!(!emails.is_empty(), "Say whom: server make-admin <email>");
    let config = crate::config::Config::from_env()?;
    let db = sqlx::postgres::PgPoolOptions::new().max_connections(1).connect(&config.database_url).await?;
    let mut missed = 0;
    // Counted, not named: this output may land in a public log.
    for (n, email) in emails.iter().enumerate() {
        let said = match make(&db, email).await.map_err(|e| anyhow::anyhow!("{e}"))? {
            Done::Made => "is an admin now",
            Done::Already => "was an admin already",
            Done::Unconfirmed => "hasn't confirmed its email address yet",
            Done::Nobody => "has not signed up yet",
        };
        missed += usize::from(said.starts_with("has"));
        println!("Account {}: {said}.", n + 1);
    }
    anyhow::ensure!(missed == 0, "{missed} of {} could not be made admins.", emails.len());
    Ok(())
}

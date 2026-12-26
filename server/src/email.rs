//! Sending email. Every email is written to `sent_emails` first (the
//! outbox) and a background sender delivers it, so a request never waits
//! on a mail provider and nothing is lost when one is slow or down: failed
//! sends are retried with growing waits, each with the same idempotency
//! key, so a retry never sends twice.
//!
//! The backend is Resend when RESEND_API_KEY and EMAIL_FROM are set, and
//! otherwise one that writes each email to the server log, so dev and the
//! preview work end to end without a provider. Resend's signed webhooks
//! report bounces and complaints back onto the email's row (resend.rs).

pub mod notices;
pub mod resend;
pub mod templates;

use std::{sync::Arc, time::Duration};

use futures::{StreamExt, future::BoxFuture};
use sqlx::{Pool, Postgres, Row};
use tokio::sync::Notify;
use uuid::Uuid;

pub use templates::simple;

/// One rendered email.
#[derive(Clone, Debug)]
pub struct Email {
    /// What it is ("invite", "verify", "password_reset", "new_device").
    pub kind: &'static str,
    pub to: String,
    pub subject: String,
    pub text: String,
    pub html: Option<String>,
    pub workspace_id: Option<Uuid>,
    /// A notice's one-click unsubscribe link (RFC 8058), sent as the
    /// List-Unsubscribe and List-Unsubscribe-Post headers.
    pub list_unsubscribe: Option<String>,
}

/// Why a delivery failed, and whether trying again later can help.
#[derive(Debug)]
pub struct SendError {
    pub retry: bool,
    pub message: String,
}

impl SendError {
    pub fn retry(message: impl Into<String>) -> Self {
        SendError { retry: true, message: message.into() }
    }
    pub fn fatal(message: impl Into<String>) -> Self {
        SendError { retry: false, message: message.into() }
    }
}

/// Something that delivers email.
pub trait Backend: Send + Sync {
    /// Its name, as stored with each email.
    fn name(&self) -> &'static str;
    /// Delivers one email. `key` is the same on every try of the same email
    /// (its outbox id), for the provider's idempotency. Gives back the
    /// provider's id for the email, if it has one.
    fn deliver<'a>(&'a self, email: &'a Email, key: &'a str) -> BoxFuture<'a, Result<Option<String>, SendError>>;
}

/// Writes the email to the server log and nothing else.
pub struct LogOnly;

impl Backend for LogOnly {
    fn name(&self) -> &'static str {
        "log"
    }

    fn deliver<'a>(&'a self, email: &'a Email, _key: &'a str) -> BoxFuture<'a, Result<Option<String>, SendError>> {
        Box::pin(async move {
            tracing::info!(kind = email.kind, to = %email.to, subject = %email.subject, body = %email.text, "email (log only)");
            Ok(None)
        })
    }
}

#[derive(Clone)]
pub struct Mailer {
    backend: Arc<dyn Backend>,
    wake: Arc<Notify>,
    /// Resend's webhook signing secret (whsec_…), when set.
    pub webhook_secret: Option<String>,
}

impl Default for Mailer {
    fn default() -> Self {
        Mailer { backend: Arc::new(LogOnly), wake: Arc::new(Notify::new()), webhook_secret: None }
    }
}

/// Tries before an email is given up on, and the waits between them.
const MAX_ATTEMPTS: i32 = 8;
fn backoff(attempt: i32) -> Duration {
    // 15 s, 30 s, 1 min, 2 min, 4 min, 8 min, then 16 min.
    Duration::from_secs(15 * 2u64.pow(attempt.clamp(1, 7) as u32 - 1))
}

impl Mailer {
    pub fn new(backend: Arc<dyn Backend>) -> Self {
        Mailer { backend, ..Mailer::default() }
    }

    /// Resend when RESEND_API_KEY and EMAIL_FROM are set; else log only.
    pub fn from_env() -> Self {
        let var = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
        let webhook_secret = var("RESEND_WEBHOOK_SECRET");
        match (var("RESEND_API_KEY"), var("EMAIL_FROM")) {
            (Some(key), Some(from)) => {
                tracing::info!(%from, "email goes out through Resend");
                Mailer { webhook_secret, ..Mailer::new(Arc::new(resend::Resend::new(key, from))) }
            }
            (Some(_), None) => {
                tracing::error!("RESEND_API_KEY is set but EMAIL_FROM isn't; email is only written to the log");
                Mailer { webhook_secret, ..Mailer::default() }
            }
            _ => {
                tracing::info!("RESEND_API_KEY isn't set; email is only written to the log");
                Mailer { webhook_secret, ..Mailer::default() }
            }
        }
    }

    /// Puts the email in the outbox and wakes the sender. Returns at once;
    /// delivery happens in the background.
    pub async fn send(&self, db: &Pool<Postgres>, email: Email) -> anyhow::Result<()> {
        sqlx::query(
            "insert into sent_emails (id, kind, to_address, subject, text_body, html_body, backend, workspace_id, status, list_unsubscribe)
             values ($1, $2, $3, $4, $5, $6, $7, $8, 'queued', $9)",
        )
        .bind(Uuid::now_v7())
        .bind(email.kind)
        .bind(&email.to)
        .bind(&email.subject)
        .bind(&email.text)
        .bind(email.html.as_deref())
        .bind(self.backend.name())
        .bind(email.workspace_id)
        .bind(email.list_unsubscribe.as_deref())
        .execute(db)
        .await?;
        self.wake.notify_one();
        Ok(())
    }

    /// Delivers what's due once: up to 50 emails, 8 at a time. Returns how
    /// many it tried.
    pub async fn deliver_due(&self, db: &Pool<Postgres>) -> anyhow::Result<usize> {
        // Claim them, so a second server (or a slow first pass) skips them.
        // A row left 'sending' by a crash is picked up again after 5 minutes;
        // its idempotency key keeps that from sending it twice.
        let rows = sqlx::query(
            "update sent_emails s set status = 'sending', attempts = s.attempts + 1, next_attempt_at = now() + interval '5 minutes'
               from (select id from sent_emails where status in ('queued', 'sending') and next_attempt_at <= now()
                      order by next_attempt_at limit 50 for update skip locked) due
              where s.id = due.id
             returning s.id, s.kind, s.to_address, s.subject, s.text_body, s.html_body, s.workspace_id, s.attempts, s.list_unsubscribe",
        )
        .fetch_all(db)
        .await?;
        let n = rows.len();
        futures::stream::iter(rows)
            .for_each_concurrent(8, |r| async move {
                if let Err(err) = self.deliver_row(db, r).await {
                    tracing::warn!("could not record an email's delivery: {err}");
                }
            })
            .await;
        Ok(n)
    }

    async fn deliver_row(&self, db: &Pool<Postgres>, r: sqlx::postgres::PgRow) -> anyhow::Result<()> {
        let id: Uuid = r.try_get("id")?;
        let attempts: i32 = r.try_get("attempts")?;
        let kind: String = r.try_get("kind")?;
        let email = Email {
            kind: templates::kind_static(&kind),
            to: r.try_get("to_address")?,
            subject: r.try_get("subject")?,
            text: r.try_get("text_body")?,
            html: r.try_get("html_body")?,
            workspace_id: r.try_get("workspace_id")?,
            list_unsubscribe: r.try_get("list_unsubscribe")?,
        };
        match self.backend.deliver(&email, &id.to_string()).await {
            Ok(provider_id) => {
                sqlx::query("update sent_emails set status = 'sent', sent_at = now(), provider_id = coalesce($2, provider_id), last_error = null where id = $1")
                    .bind(id)
                    .bind(provider_id)
                    .execute(db)
                    .await?;
            }
            Err(e) if e.retry && attempts < MAX_ATTEMPTS => {
                tracing::warn!(kind = %kind, attempt = attempts, "email send failed, will retry: {}", e.message);
                sqlx::query("update sent_emails set status = 'queued', next_attempt_at = now() + make_interval(secs => $2), last_error = $3 where id = $1")
                    .bind(id)
                    .bind(backoff(attempts).as_secs_f64())
                    .bind(&e.message)
                    .execute(db)
                    .await?;
            }
            Err(e) => {
                tracing::error!(kind = %kind, attempt = attempts, "email not sent: {}", e.message);
                sqlx::query("update sent_emails set status = 'failed', last_error = $2 where id = $1").bind(id).bind(&e.message).execute(db).await?;
            }
        }
        Ok(())
    }

    /// The background sender: delivers whenever an email is queued, and
    /// every 10 seconds for retries that come due.
    pub fn spawn_worker(&self, db: Pool<Postgres>) {
        let me = self.clone();
        tokio::spawn(async move {
            loop {
                match me.deliver_due(&db).await {
                    // A full batch: there may be more waiting.
                    Ok(50) => continue,
                    Ok(_) => {}
                    Err(err) => tracing::warn!("email sender: {err}"),
                }
                let _ = tokio::time::timeout(Duration::from_secs(10), me.wake.notified()).await;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_grows_and_stops_growing() {
        assert_eq!(backoff(1), Duration::from_secs(15));
        assert_eq!(backoff(2), Duration::from_secs(30));
        assert_eq!(backoff(7), Duration::from_secs(960));
        assert_eq!(backoff(20), Duration::from_secs(960));
    }
}

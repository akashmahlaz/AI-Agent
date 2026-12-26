//! Sending email. The provider isn't chosen yet, so the only backend logs
//! each email to the server log; every email, whatever the backend, is
//! also kept in `sent_emails`. Invites, codes and alerts work end to end
//! today, and choosing a provider later means adding one backend.

use std::sync::Arc;

use futures::future::BoxFuture;
use sqlx::{Pool, Postgres};
use uuid::Uuid;

/// One rendered email.
#[derive(Clone, Debug)]
pub struct Email {
    /// What it is ("invite", "invite_request", "ownership_transfer").
    pub kind: &'static str,
    pub to: String,
    pub subject: String,
    pub text: String,
    pub html: Option<String>,
    pub workspace_id: Option<Uuid>,
}

/// Something that delivers email.
pub trait Backend: Send + Sync {
    /// Its name, as stored with each email.
    fn name(&self) -> &'static str;
    fn deliver<'a>(&'a self, email: &'a Email) -> BoxFuture<'a, anyhow::Result<()>>;
}

/// Writes the email to the server log and nothing else.
pub struct LogOnly;

impl Backend for LogOnly {
    fn name(&self) -> &'static str {
        "log"
    }

    fn deliver<'a>(&'a self, email: &'a Email) -> BoxFuture<'a, anyhow::Result<()>> {
        Box::pin(async move {
            tracing::info!(kind = email.kind, to = %email.to, subject = %email.subject, body = %email.text, "email (log only)");
            Ok(())
        })
    }
}

#[derive(Clone)]
pub struct Mailer {
    backend: Arc<dyn Backend>,
}

impl Default for Mailer {
    fn default() -> Self {
        Mailer { backend: Arc::new(LogOnly) }
    }
}

impl Mailer {
    /// For the provider backend, once one is chosen.
    #[allow(dead_code)]
    pub fn new(backend: Arc<dyn Backend>) -> Self {
        Mailer { backend }
    }

    /// Records the email, then hands it to the backend.
    pub async fn send(&self, db: &Pool<Postgres>, email: Email) -> anyhow::Result<()> {
        sqlx::query(
            "insert into sent_emails (id, kind, to_address, subject, text_body, html_body, backend, workspace_id)
             values ($1, $2, $3, $4, $5, $6, $7, $8)",
        )
        .bind(Uuid::now_v7())
        .bind(email.kind)
        .bind(&email.to)
        .bind(&email.subject)
        .bind(&email.text)
        .bind(email.html.as_deref())
        .bind(self.backend.name())
        .bind(email.workspace_id)
        .execute(db)
        .await?;
        self.backend.deliver(&email).await
    }
}

fn esc(s: &str) -> String {
    html_escape::encode_text(s).into_owned()
}

/// A short email with one button: the shape of every email the server sends.
pub fn simple(kind: &'static str, to: &str, subject: String, lines: &[String], button: (&str, &str), workspace_id: Option<Uuid>) -> Email {
    let (label, link) = button;
    let mut text = lines.join("\n\n");
    text.push_str(&format!("\n\n{label}: {link}\n"));
    let mut html = String::from("<div style=\"font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1d1d1f\">");
    for l in lines {
        html.push_str(&format!("<p>{}</p>", esc(l)));
    }
    html.push_str(&format!(
        "<p><a href=\"{}\" style=\"display:inline-block;padding:10px 16px;border-radius:8px;background:#1d1d1f;color:#fff;text-decoration:none\">{}</a></p></div>",
        html_escape::encode_double_quoted_attribute(link),
        esc(label)
    ));
    Email { kind, to: to.to_owned(), subject, text, html: Some(html), workspace_id }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_text_and_escaped_html() {
        let e = simple("invite", "a@b.example", "Join <x>".into(), &["Hi <b>".into()], ("Open", "https://x.example/i?a=1&b=2"), None);
        assert!(e.text.contains("Open: https://x.example/i?a=1&b=2"));
        let html = e.html.unwrap();
        assert!(html.contains("Hi &lt;b&gt;"));
        assert!(html.contains("a=1&amp;b=2"));
    }
}

//! lovecode's own hosting. A site is files, so it is built here first, kept
//! in Postgres and served by http/sites.rs from an address of its own.
//!
//! Like previews, a site runs code nobody here wrote, so it never shares the
//! app's domain. LOVECODE_SITES_DOMAIN needs a wildcard DNS record and
//! certificates that lead to this server; on a developer's machine it is
//! `localhost`, whose subdomains browsers send here already.

use std::sync::LazyLock;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

use super::{Fail, Going, Site, slug};

/// Files served from memory, so not too large a one.
const MAX_FILE: usize = 25 * 1024 * 1024;
/// Deploys whose files are kept.
const KEEP: i64 = 3;
/// Publishing holds it shared, sweeping up unused files alone.
const LOCK: i64 = 0x6c63_7369_7465;

pub struct Place {
    pub domain: String,
    /// This machine's own: no DNS leads here.
    pub local: bool,
    port: String,
    /// What the root of a domain (chai.com) can point to.
    pub ip: Option<String>,
}

/// Where sites live; None: this server hosts none.
pub fn place() -> Option<&'static Place> {
    static PLACE: LazyLock<Option<Place>> = LazyLock::new(|| {
        let var = |k: &str| std::env::var(k).ok().map(|v| v.trim().trim_matches('.').to_ascii_lowercase()).filter(|v| !v.is_empty());
        let app = var("LOVECODE_WEB_ORIGIN").unwrap_or_else(|| "http://localhost:3000".into());
        let bind = var("LOVECODE_API_BIND").unwrap_or_else(|| "127.0.0.1:8080".into());
        of(var("LOVECODE_SITES_DOMAIN"), &app, &bind, var("LOVECODE_SITES_IP"))
    });
    PLACE.as_ref()
}

fn of(domain: Option<String>, app: &str, bind: &str, ip: Option<String>) -> Option<Place> {
    let host = url::Url::parse(app).ok()?.host_str()?.to_owned();
    match domain {
        // A site there could set cookies for the app.
        Some(d) if host == d || host.ends_with(&format!(".{d}")) => {
            tracing::error!("LOVECODE_SITES_DOMAIN is the app's own domain, so sites are off. Use a different one.");
            None
        }
        Some(d) => Some(Place { domain: d, local: false, port: String::new(), ip }),
        None if matches!(host.as_str(), "localhost" | "127.0.0.1") => Some(Place { domain: "localhost".into(), local: true, port: format!(":{}", bind.rsplit(':').next()?), ip: None }),
        None => None,
    }
}

impl Place {
    pub fn url(&self, address: &str) -> String {
        format!("{}://{address}.{}{}", if self.local { "http" } else { "https" }, self.domain, self.port)
    }
    /// The site a host names.
    pub fn address<'a>(&self, host: &'a str) -> Option<&'a str> {
        host.strip_suffix(&self.domain)?.strip_suffix('.').filter(|a| !a.is_empty() && !a.contains('.'))
    }
}

/// Names that would look like the service itself.
fn reserved(a: &str) -> bool {
    a.starts_with("p-") || a.starts_with("xn--") || a.contains("lovecode") || matches!(a, "www" | "api" | "app" | "admin" | "auth" | "login" | "signin" | "account" | "accounts" | "billing" | "mail" | "help" | "support" | "status" | "docs" | "blog" | "cdn" | "static" | "assets" | "secure" | "security" | "dashboard" | "localhost")
}

/// The address somebody asked for, as it would be, or why not.
pub fn valid_address(given: &str) -> Result<String, &'static str> {
    let a = given.trim().to_ascii_lowercase();
    if !(3..=50).contains(&a.len()) || !a.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') || a.starts_with('-') || a.ends_with('-') {
        return Err("Use 3 to 50 small letters, numbers and dashes.");
    }
    if reserved(&a) { Err("That address isn’t available.") } else { Ok(a) }
}

/// The project's address: the one it has, or a free one like its name.
async fn address(site: &Site) -> Result<String, Fail> {
    let base = valid_address(&slug(&site.name, 40)).unwrap_or_else(|_| "my-app".into());
    let tail = site.deploy.simple().to_string();
    for a in [base.clone(), format!("{base}-{}", &tail[28..]), format!("{base}-{}", &tail[22..])] {
        sqlx::query("insert into sites (project_id, workspace_id, address) values ($1, $2, $3) on conflict do nothing").bind(site.project).bind(site.workspace).bind(&a).execute(&site.db).await?;
        if let Some(a) = sqlx::query_scalar("select address from sites where project_id = $1").bind(site.project).fetch_optional(&site.db).await? {
            return Ok(a);
        }
    }
    Err("No free address was found. Rename the project, then publish again.".into())
}

pub(super) async fn send(site: &Site) -> Result<Going, Fail> {
    let place = place().ok_or("This server doesn’t host sites itself. Connect Vercel, Netlify or AWS.")?;
    let files = site.built().await?;
    if let Some(f) = files.iter().find(|f| f.data.len() > MAX_FILE) {
        return Err(format!("`{}` is too large to publish ({} MB; at most {}).", f.path, f.data.len() >> 20, MAX_FILE >> 20).into());
    }
    let address = address(site).await?;
    let mut tx = site.db.begin().await?;
    sqlx::query("select pg_advisory_xact_lock_shared($1)").bind(LOCK).execute(&mut *tx).await?;
    for f in &files {
        let hash = Sha256::digest(&f.data).to_vec();
        sqlx::query("insert into site_blobs (hash, data) values ($1, $2) on conflict do nothing").bind(&hash).bind(&f.data).execute(&mut *tx).await?;
        sqlx::query("insert into site_files (deploy_id, path, hash, size) values ($1, $2, $3, $4)").bind(site.deploy).bind(&f.path).bind(&hash).bind(f.data.len() as i64).execute(&mut *tx).await?;
    }
    // All of it at once: nobody sees half of an old site and half of a new.
    sqlx::query("update sites set deploy_id = $2, single_page = $3 where project_id = $1").bind(site.project).bind(site.deploy).bind(site.app.single_page).execute(&mut *tx).await?;
    tx.commit().await?;
    if let Err(e) = sweep(&site.db, site.project).await {
        tracing::warn!(error = %e, "old site files couldn't be removed");
    }
    Ok(Going { deploy: json!({ "id": site.deploy, "url": place.url(&address) }), project: Value::Null, log_url: None })
}

/// Old deploys' files go; content no deploy has any more goes with them.
async fn sweep(db: &PgPool, project: Uuid) -> sqlx::Result<()> {
    sqlx::query(
        "delete from site_files f using deploys d where d.id = f.deploy_id and d.project_id = $1
            and d.id not in (select id from deploys where project_id = $1 and host = 'lovecode' order by created_at desc limit $2)
            and not exists (select 1 from sites s where s.deploy_id = d.id)",
    )
    .bind(project)
    .bind(KEEP)
    .execute(db)
    .await?;
    let mut tx = db.begin().await?;
    if sqlx::query_scalar::<_, bool>("select pg_try_advisory_xact_lock($1)").bind(LOCK).fetch_one(&mut *tx).await? {
        sqlx::query("delete from site_blobs b where not exists (select 1 from site_files f where f.hash = b.hash)").execute(&mut *tx).await?;
    }
    tx.commit().await
}

/// Another address for the site; the old one stops working.
pub async fn rename(db: &PgPool, project: Uuid, to: &str) -> anyhow::Result<String> {
    let to = valid_address(to).map_err(|e| anyhow::anyhow!(e))?;
    match sqlx::query("update sites set address = $2 where project_id = $1").bind(project).bind(&to).execute(db).await {
        Ok(r) if r.rows_affected() == 0 => anyhow::bail!("Publish the project first."),
        Ok(_) => {}
        Err(e) if e.as_database_error().is_some_and(|d| d.is_unique_violation()) => anyhow::bail!("{to} is taken. Try another one."),
        Err(e) => return Err(e.into()),
    }
    let url = place().map(|p| p.url(&to)).unwrap_or_default();
    sqlx::query("update deploys set url = $2 where project_id = $1 and host = 'lovecode' and state = 'live'").bind(project).bind(&url).execute(db).await?;
    super::domains::refresh(db, project).await?;
    Ok(url)
}

/// Takes the site off the web. Its address stays the project's.
pub async fn take_down(db: &PgPool, project: Uuid) -> sqlx::Result<()> {
    sqlx::query("update sites set deploy_id = null where project_id = $1").bind(project).execute(db).await?;
    sqlx::query("update projects set site_url = null, site_host = null where id = $1 and site_host = 'lovecode'").bind(project).execute(db).await?;
    sweep(db, project).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_site_never_shares_the_apps_domain() {
        let at = |d: Option<&str>, app: &str| of(d.map(str::to_owned), app, "127.0.0.1:8080", None);
        assert!(at(Some("example.com"), "https://app.example.com").is_none() && at(Some("app.io"), "https://app.io").is_none());
        assert!(at(None, "https://app.example.com").is_none(), "a public server has to be told");
        let p = at(Some("sites.dev"), "https://app.example.com").unwrap();
        assert_eq!(p.url("chai"), "https://chai.sites.dev");
        assert_eq!((p.address("chai.sites.dev"), p.address("a.chai.sites.dev"), p.address("sites.dev"), p.address("evilsites.dev")), (Some("chai"), None, None, None));
        let p = at(None, "http://localhost:3000").unwrap();
        assert_eq!((p.url("chai").as_str(), p.address("chai.localhost"), p.address("localhost")), ("http://chai.localhost:8080", Some("chai"), None));
    }

    #[test]
    fn addresses_dont_look_like_the_service() {
        assert_eq!(valid_address(" Chai-Shop ").unwrap(), "chai-shop");
        for no in ["ab", "-chai", "chai_shop", "a.b", "login", "p-chai", "my-lovecode-help", "xn--80ak6aa92e"] {
            assert!(valid_address(no).is_err(), "{no}");
        }
    }
}

//! Repository environments: each repository's setup recipe (commands,
//! services, dependency cache, image, pinned versions, machine size), the
//! hosts setup may reach, and the workspace's write-only secrets. A task's
//! sandbox is set up from the recipe with the network open to the
//! allowlist only (`proxy`), then the network closes and the agents start
//! (`setup`).

pub mod proxy;
pub mod setup;
pub mod suggest;

use std::path::PathBuf;
use std::sync::OnceLock;

use anyhow::Result;
use sqlx::{PgPool, Row};
use uuid::Uuid;

static DATA_ROOT: OnceLock<PathBuf> = OnceLock::new();

/// Where caches and setup scratch space live (next to the workspaces).
pub fn init(workspace_root: PathBuf) {
    let _ = DATA_ROOT.set(workspace_root);
}

fn data_root() -> PathBuf {
    DATA_ROOT.get().cloned().unwrap_or_else(|| std::env::temp_dir().join("lovecode-workspaces"))
}

/// A repository's dependency cache directory on the host.
pub fn cache_dir(workspace_id: Uuid, repo: &str) -> PathBuf {
    data_root().join(".env-cache").join(workspace_id.simple().to_string()).join(repo.replace('/', "__"))
}

/// Short paths for proxy sockets (sun_path is 108 bytes).
pub fn socket_dir() -> PathBuf {
    let d = std::env::temp_dir().join("lovecode-px");
    let _ = std::fs::create_dir_all(&d);
    d
}

/// The scratch checkout a test run builds in.
pub fn test_dir(run: Uuid) -> PathBuf {
    data_root().join(".env-tests").join(run.simple().to_string())
}

/// The recipe as stored.
#[derive(Debug, Clone, Default)]
pub struct Recipe {
    pub repo: String,
    pub status: String,
    pub commands: Vec<String>,
    pub services: Vec<String>,
    pub cache_enabled: bool,
    pub image: String,
    pub machine_size: String,
    pub lockfile: Option<String>,
    pub hosts: Vec<String>,
}

pub async fn recipe(db: &PgPool, workspace_id: Uuid, repo: &str) -> Result<Option<Recipe>> {
    let repo = repo.to_ascii_lowercase();
    let Some(r) = sqlx::query(
        "select status, setup_commands, services, cache_enabled, image, machine_size, lockfile,
                coalesce((select array_agg(host order by host) from environment_hosts h
                           where h.workspace_id = e.workspace_id and h.repo = e.repo), '{}') as hosts
           from environments e where workspace_id = $1 and repo = $2",
    )
    .bind(workspace_id)
    .bind(&repo)
    .fetch_optional(db)
    .await?
    else {
        return Ok(None);
    };
    Ok(Some(Recipe {
        repo,
        status: r.try_get("status")?,
        commands: r.try_get("setup_commands")?,
        services: r.try_get("services")?,
        cache_enabled: r.try_get("cache_enabled")?,
        image: r.try_get("image")?,
        machine_size: r.try_get("machine_size")?,
        lockfile: r.try_get("lockfile")?,
        hosts: r.try_get("hosts")?,
    }))
}

impl Recipe {
    /// Narrows the hosts to what the workspace's policy allows while
    /// installing (`None`: no policy applies). A host stays when the
    /// policy covers it; a policy host stays when the recipe covers it.
    pub fn within_policy(mut self, policy: Option<&[String]>) -> Recipe {
        if let Some(p) = policy {
            let mut keep: Vec<String> = self.hosts.iter().filter(|h| proxy::allowed(p, h)).cloned().collect();
            for h in p {
                if proxy::allowed(&self.hosts, h) && !keep.contains(h) {
                    keep.push(h.clone());
                }
            }
            keep.sort();
            self.hosts = keep;
        }
        self
    }
}

/// Which phase a secret is delivered to.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Phase {
    /// Setup commands: every secret in scope.
    Setup,
    /// The agents: only "Setup and agents" secrets.
    Agents,
}

/// The secrets in scope for `repo`, decrypted, as environment variables.
/// A value that can't be decrypted is left out (and logged), never passed
/// on garbled.
pub async fn secrets_for(db: &sqlx::PgPool, workspace_id: Uuid, repo: &str, phase: Phase) -> Result<Vec<(String, String)>> {
    // Secrets sealed with the workspace's own key need its data key.
    if let Err(e) = crate::http::kms::unlock(db, workspace_id).await {
        tracing::warn!(workspace = %workspace_id, "the workspace's encryption key didn't answer: {e}");
    }
    let rows = sqlx::query(
        "select s.name, s.ciphertext from secrets s
          where s.workspace_id = $1
            and ($3 = 'setup' or s.exposure = 'agents')
            and (s.scope = 'all'
                 or (s.scope = 'repos' and lower($2) = any(s.scope_list))
                 or (s.scope = 'groups' and exists (
                       select 1 from group_repos gr
                        where gr.group_id::text = any(s.scope_list) and lower(gr.repo) = lower($2))))
          order by s.name",
    )
    .bind(workspace_id)
    .bind(repo)
    .bind(if phase == Phase::Setup { "setup" } else { "agents" })
    .fetch_all(db)
    .await?;
    let mut out = opened(rows)?;
    // The project's own test values win over the shared ones.
    let own = sqlx::query("select s.name, s.ciphertext from project_secrets s join projects p on p.id = s.project_id where p.workspace_id = $1 and p.repo = lower($2) and s.env = 'test'")
        .bind(workspace_id)
        .bind(repo)
        .fetch_all(db)
        .await?;
    out.extend(opened(own)?);
    Ok(out.into_iter().collect())
}

/// The test values of a project that is one task without a repository, over
/// the secrets the workspace shares with everything in it.
pub async fn secrets_for_task(db: &sqlx::PgPool, workspace_id: Uuid, conversation: Uuid) -> Result<Vec<(String, String)>> {
    if let Err(e) = crate::http::kms::unlock(db, workspace_id).await {
        tracing::warn!(workspace = %workspace_id, "the workspace's encryption key didn't answer: {e}");
    }
    let shared = sqlx::query("select name, ciphertext from secrets where workspace_id = $1 and exposure = 'agents' and scope = 'all'").bind(workspace_id).fetch_all(db).await?;
    let mut out = opened(shared)?;
    let rows = sqlx::query("select s.name, s.ciphertext from project_secrets s join projects p on p.id = s.project_id where p.workspace_id = $1 and p.conversation_id = $2 and s.env = 'test'")
        .bind(workspace_id)
        .bind(conversation)
        .fetch_all(db)
        .await?;
    out.extend(opened(rows)?);
    Ok(out.into_iter().collect())
}

fn opened(rows: Vec<sqlx::postgres::PgRow>) -> Result<std::collections::BTreeMap<String, String>> {
    let mut out = std::collections::BTreeMap::new();
    for r in rows {
        let name: String = r.try_get("name")?;
        match crate::tools::crypto::decrypt_token(&r.try_get::<String, _>("ciphertext")?) {
            Ok(v) => drop(out.insert(name, v)),
            Err(e) => tracing::warn!(secret = %name, error = %e, "secret could not be decrypted; left out"),
        }
    }
    Ok(out)
}

/// A host for the allowlist, cleaned the way the page cleans it, or the
/// page's own reason it can't be one.
pub fn normalize_host(raw: &str) -> Result<String, &'static str> {
    let mut h = raw.trim().to_ascii_lowercase();
    for p in ["https://", "http://"] {
        if let Some(rest) = h.strip_prefix(p) {
            h = rest.to_owned();
        }
    }
    if let Some(i) = h.find(['/', '?', '#']) {
        h.truncate(i);
    }
    if let Some((host, port)) = h.rsplit_once(':') {
        if port.chars().all(|c| c.is_ascii_digit()) && !host.contains(':') {
            h = host.to_owned();
        }
    }
    let h = h.trim_end_matches('.').to_owned();
    if h.is_empty() {
        return Err("Type a host name, like registry.npmjs.org.");
    }
    if h == "*" || h == "*.*" || h.starts_with("*.*") {
        return Err("Allowing every address isn't possible. Name the hosts setup needs.");
    }
    let bare = h.trim_matches(['[', ']']);
    if let Ok(ip) = bare.parse::<std::net::IpAddr>() {
        return Err(if crate::agent::net_guard::is_public_ip(ip) {
            "Use a host name rather than an IP address, so certificates can be checked."
        } else {
            "Private addresses can't be reached from the sandbox. Expose the service on a public host name with authentication instead."
        });
    }
    let base = h.strip_prefix("*.").unwrap_or(&h);
    if base == "localhost"
        || [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".corp"].iter().any(|s| base.ends_with(s))
        || base == "metadata.google.internal"
    {
        return Err("Private addresses can't be reached from the sandbox. Expose the service on a public host name with authentication instead.");
    }
    let label_ok = |l: &str| {
        !l.is_empty() && l.len() <= 63 && !l.starts_with('-') && !l.ends_with('-') && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    };
    let labels: Vec<&str> = base.split('.').collect();
    if labels.len() < 2 || !labels.iter().all(|l| label_ok(l)) || base.len() > 253 || labels.last().is_some_and(|t| t.chars().all(|c| c.is_ascii_digit())) {
        return Err("That doesn't look like a host name. Try something like pypi.org or *.example.com.");
    }
    Ok(h)
}

/// The note a new host gets when nobody says why.
pub fn default_reason(host: &str) -> String {
    match host.strip_prefix("*.") {
        Some(base) => format!("Every host under {base}"),
        None => suggest::known_reason(host).unwrap_or("Added by you").to_owned(),
    }
}

/// A secret name: starts with a letter, then capitals, digits and `_`.
pub fn valid_secret_name(n: &str) -> bool {
    let mut c = n.chars();
    c.next().is_some_and(|f| f.is_ascii_uppercase()) && c.all(|x| x.is_ascii_uppercase() || x.is_ascii_digit() || x == '_') && n.len() <= 80
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hosts_are_cleaned_and_checked_like_the_page() {
        assert_eq!(normalize_host("https://Registry.NPMJS.org/some/path").unwrap(), "registry.npmjs.org");
        assert_eq!(normalize_host("pypi.org:443").unwrap(), "pypi.org");
        assert_eq!(normalize_host("*.example.com").unwrap(), "*.example.com");
        assert!(normalize_host("").unwrap_err().starts_with("Type a host"));
        assert!(normalize_host("*").unwrap_err().starts_with("Allowing every"));
        assert!(normalize_host("10.0.0.4").unwrap_err().starts_with("Private"));
        assert!(normalize_host("8.8.8.8").unwrap_err().starts_with("Use a host name"));
        assert!(normalize_host("db.internal").unwrap_err().starts_with("Private"));
        assert!(normalize_host("localhost").unwrap_err().starts_with("Private"));
        assert!(normalize_host("not a host").unwrap_err().starts_with("That doesn't"));
        assert!(normalize_host("nodots").unwrap_err().starts_with("That doesn't"));
        assert_eq!(default_reason("*.example.com"), "Every host under example.com");
    }

    #[test]
    fn secret_names() {
        assert!(valid_secret_name("NPM_TOKEN") && valid_secret_name("A1"));
        assert!(!valid_secret_name("npm") && !valid_secret_name("1A") && !valid_secret_name("A-B") && !valid_secret_name(""));
    }
}

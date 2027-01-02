//! Publishing a project from here: its files go to the host the person
//! connected, and the deploy is followed until it is live.
//!
//! - lovecode itself hosts sites that are files (ours.rs), for everyone.
//! - Vercel builds the source itself, servers included.
//! - Netlify and AWS (Amplify Hosting) serve files, so the site is built in
//!   the sandbox first.
//! - Any other host is reached by its deploy hook: a secret address that
//!   makes it build the repository again.
//!
//! A host's key never reaches the model or a sandbox. The project's live
//! secrets go to the host only; a build here gets just the ones that end up
//! in the page anyway. A deploy goes live only when a person pressed Publish
//! or asked for it in their own words.

mod aws;
pub mod domains;
pub mod naming;
pub mod needs;
mod netlify;
pub mod ours;
pub mod pack;
mod vercel;

pub use aws::role_link;
pub use netlify::exchange as netlify_exchange;
pub use vercel::exchange as vercel_exchange;

use std::path::PathBuf;
use std::sync::LazyLock;
use std::time::Duration;

use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Value, json};
use sqlx::{PgPool, Row, postgres::PgRow};
use uuid::Uuid;

use super::{net_guard, redact, tools::AgentContext};
use crate::http::{
    audit, kms, projects,
    uses::{self, Use},
};

/// The hosts with a key; `hook` is each project's own.
pub const HOSTS: [&str; 3] = ["vercel", "netlify", "aws"];
const LIMIT: Duration = Duration::from_secs(40 * 60);
/// A deploy nobody follows any more: its server stopped.
const QUIET: i32 = 90;

pub fn custom_id(host: &str) -> Option<Uuid> {
    host.strip_prefix("custom:").and_then(|s| Uuid::parse_str(s).ok())
}

/// What comes before the account or the id: `vercel:<account>` is on `vercel`.
fn kind(target: &str) -> &str {
    target.split(':').next().unwrap_or(target)
}

/// Whether an app with its own server runs there; the others only serve files.
pub fn runs_servers(target: &str) -> bool {
    matches!(kind(target), "vercel" | "hook" | "custom")
}

pub fn label(host: &str) -> &'static str {
    match kind(host) {
        "lovecode" => "lovecode",
        "vercel" => "Vercel",
        "netlify" => "Netlify",
        "aws" => "AWS",
        "custom" => "Custom host",
        _ => "Deploy hook",
    }
}

/// Why something at a host didn't work, in words for the person, with the
/// build's output when there is one.
#[derive(Debug, Default, Clone)]
pub struct Fail {
    pub why: String,
    pub log: String,
    status: Option<u16>,
}

impl Fail {
    fn missing(&self) -> bool {
        self.status == Some(404)
    }
    fn passing(&self) -> bool {
        matches!(self.status, Some(0 | 408 | 429 | 500..))
    }
    pub fn key_refused(&self) -> bool {
        matches!(self.status, Some(401 | 403))
    }
}

impl From<String> for Fail {
    fn from(why: String) -> Fail {
        Fail { why, ..Fail::default() }
    }
}
impl From<&str> for Fail {
    fn from(why: &str) -> Fail {
        why.to_owned().into()
    }
}
macro_rules! fails {
    ($($t:ty),*) => { $(impl From<$t> for Fail { fn from(e: $t) -> Fail { e.to_string().into() } })* };
}
fails!(anyhow::Error, std::io::Error, tokio::task::JoinError, std::path::StripPrefixError, sqlx::Error);

/// The hosts' own addresses are fixed, so this client may be a plain one;
/// it follows no redirect with a key in hand.
fn http() -> &'static reqwest::Client {
    static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(300))
            .user_agent("lovecode")
            .build()
            .expect("building the hosts' HTTP client")
    });
    &HTTP
}

/// What the tests put in the hosts' place.
#[cfg(test)]
pub static STAND_IN: std::sync::OnceLock<String> = std::sync::OnceLock::new();

/// Where a host's API is. Development builds can point them all at a stand-in.
fn base(host: &str) -> String {
    #[cfg(test)]
    if let Some(at) = STAND_IN.get() {
        return format!("{at}/{host}");
    }
    #[cfg(debug_assertions)]
    if let Ok(at) = std::env::var("LOVECODE_HOSTS_API") {
        return format!("{at}/{host}");
    }
    match host {
        "vercel" => "https://api.vercel.com",
        "netlify" => "https://api.netlify.com",
        "dns" => "https://cloudflare-dns.com/dns-query",
        _ => "https://amplify.{region}.amazonaws.com",
    }
    .into()
}

/// Where AWS gives short-lived keys for a role; None: AWS itself.
pub fn sts() -> Option<String> {
    let at = base("sts");
    at.starts_with("http://").then_some(at)
}

/// One request to a host: its JSON answer, or what it said was wrong.
async fn ask(req: reqwest::RequestBuilder, who: &str) -> Result<Value, Fail> {
    let (client, req) = req.build_split();
    let req = req.map_err(|_| Fail::from(format!("The request to {who} couldn’t be made. Is its key complete?")))?;
    // Asking twice must not start two deploys.
    let again = req.method() != reqwest::Method::POST || req.url().path().ends_with("/v2/files");
    let mut left = if again { 3 } else { 1 };
    loop {
        left -= 1;
        let one = req.try_clone().ok_or("The request couldn’t be sent again.")?;
        let fail = match client.execute(one).await {
            Err(e) => Fail { why: format!("{who} didn’t answer ({}).", if e.is_timeout() { "it took too long" } else { "no connection" }), status: Some(0), ..Fail::default() },
            Ok(r) => {
                let status = r.status();
                let text = r.text().await.unwrap_or_default();
                let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                if status.is_success() {
                    return Ok(v);
                }
                let said = ["/error/message", "/error_description", "/message", "/Message"].iter().find_map(|p| v.pointer(p)?.as_str()).unwrap_or_default().chars().take(400).collect::<String>();
                let why = match status.as_u16() {
                    401 | 403 => format!("{who} refused the key{}", if said.is_empty() { ".".into() } else { format!(": {said}") }),
                    429 => format!("{who} says there were too many requests. Try again in a few minutes."),
                    code if said.is_empty() => format!("{who} answered with an error ({code})."),
                    _ => format!("{who}: {said}"),
                };
                Fail { why, status: Some(status.as_u16()), ..Fail::default() }
            }
        };
        if left == 0 || !fail.passing() {
            return Err(fail);
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
}

fn sha1(data: &[u8]) -> String {
    use aws_lc_rs::digest;
    digest::digest(&digest::SHA1_FOR_LEGACY_USE_ONLY, data).as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

/// A project's name as hosts take one in an address.
fn slug(name: &str, most: usize) -> String {
    let mut out = String::new();
    for c in name.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
        if out.len() == most {
            break;
        }
    }
    let out = out.trim_matches('-');
    if out.is_empty() { "my-app".into() } else { out.into() }
}

/// What a host needs to know of the project.
struct Site {
    db: PgPool,
    deploy: Uuid,
    workspace: Uuid,
    project: Uuid,
    host: String,
    /// Which of the workspace's accounts there.
    account: Option<Uuid>,
    name: String,
    /// What the project is on this host since an earlier deploy.
    remote: Value,
    root: PathBuf,
    app: pack::App,
    live: Vec<(String, String)>,
    /// Where packages may come from while building here.
    installs: Vec<String>,
}

impl Site {
    /// Keeps what the project became on the host at once, so a failure
    /// later doesn't make another one next time.
    async fn remember(&self, remote: Value) -> Result<Value, Fail> {
        sqlx::query(
            "insert into project_hosts (id, workspace_id, project_id, host, remote, account) values ($1, $2, $3, $4, $5, $6)
             on conflict (project_id, host, coalesce(account, '00000000-0000-0000-0000-000000000000'::uuid)) do update set remote = excluded.remote, updated_at = now()",
        )
        .bind(Uuid::now_v7())
        .bind(self.workspace)
        .bind(self.project)
        .bind(&self.host)
        .bind(&remote)
        .bind(self.account)
        .execute(&self.db)
        .await?;
        Ok(remote)
    }

    async fn built(&self) -> Result<Vec<pack::File>, Fail> {
        step(&self.db, self.deploy, "Building the site").await;
        let files = pack::site(&self.root, &self.app, &self.live, &self.installs, self.deploy).await?;
        step(&self.db, self.deploy, &if self.host == "lovecode" { "Putting it online".to_owned() } else { format!("Sending it to {}", label(&self.host)) }).await;
        Ok(files)
    }
}

/// A deploy the host has started.
struct Going {
    #[allow(dead_code)]
    project: Value,
    deploy: Value,
    log_url: Option<String>,
}

async fn send(key: &Value, site: &Site) -> Result<Going, Fail> {
    match site.host.as_str() {
        "lovecode" => ours::send(site).await,
        "vercel" => vercel::send(key, site).await,
        "netlify" => netlify::send(key, site).await,
        _ => aws::send(key, site).await,
    }
}

async fn look(host: &str, key: &Value, deploy: &Value) -> Result<Option<String>, Fail> {
    match host {
        "lovecode" => Ok(deploy["url"].as_str().map(str::to_owned)),
        "vercel" => vercel::look(key, deploy).await,
        "netlify" => netlify::look(key, deploy).await,
        _ => aws::look(key, deploy).await,
    }
}

// ---------- connecting ----------

/// An account at a host, as the host says.
pub struct Account {
    /// What to seal.
    pub key: Value,
    pub name: String,
    /// The host's own id of it: the same account is never connected twice.
    pub identity: String,
    /// What it was called here before its identity was kept.
    pub once: Option<String>,
}

/// Asks the host whose key this is.
/// `workspace` is what an AWS role asks for (its external id), so a role made
/// for one workspace can't be used from another.
pub async fn check(host: &str, given: &Value, workspace: Uuid) -> Result<Account, Fail> {
    let text = |k: &str| given[k].as_str().map(str::trim).unwrap_or_default();
    let bad = |s: &str| s.len() < 8 || s.len() > 500 || s.chars().any(|c| c.is_whitespace() || !c.is_ascii());
    match host {
        "aws" if given["account"].is_string() => {
            let account: String = text("account").chars().filter(char::is_ascii_digit).collect();
            if account.len() != 12 {
                return Err("The AWS account number has 12 digits. It is in the menu at the top right of the AWS console.".into());
            }
            if !aws::valid_region(text("region")) {
                return Err("Pick the AWS region, like ap-south-1.".into());
            }
            aws::check_role(&account, text("region"), &workspace.to_string()).await
        }
        "aws" => {
            let (id, secret, session_token, region) = (text("accessKeyId"), text("secretAccessKey"), text("sessionToken"), text("region"));
            if bad(id) || bad(secret) {
                return Err("Paste the access key ID and the secret access key.".into());
            }
            let tok = (!session_token.is_empty()).then_some(session_token);
            if let Some(t) = tok {
                if t.len() < 16 || t.len() > 4096 || t.chars().any(|c| c.is_whitespace() || !c.is_ascii()) {
                    return Err("Check the AWS session token—it looks incomplete or has spaces.".into());
                }
            }
            if !aws::valid_region(region) {
                return Err("Pick the AWS region, like ap-south-1.".into());
            }
            aws::check(id, secret, tok, region).await
        }
        _ if bad(text("token")) => Err(format!("Paste the {} token.", label(host)).into()),
        "vercel" => vercel::check(text("token")).await,
        _ => netlify::check(text("token")).await,
    }
}

async fn key(db: &PgPool, workspace: Uuid, host: &str, account: Option<Uuid>) -> Result<Value, Fail> {
    if host == "lovecode" {
        return Ok(Value::Null);
    }
    let sealed: Option<String> = sqlx::query_scalar("select token_ciphertext from host_accounts where workspace_id = $1 and host = $2 and ($3::uuid is null or id = $3) and token_ciphertext is not null order by connected_at limit 1")
        .bind(workspace)
        .bind(host)
        .bind(account)
        .fetch_optional(db)
        .await?
        .flatten();
    let sealed = sealed.ok_or_else(|| format!("Connect {} first.", label(host)))?;
    let plain = kms::open(db, &sealed).await.map_err(|_| Fail::from(format!("The key for {} couldn’t be opened. Connect it again.", label(host))))?;
    serde_json::from_str(&plain).map_err(|_| format!("Connect {} again.", label(host)).into())
}

/// What a project is in one account of a host. From before accounts were kept
/// apart it is without one.
async fn there(db: &PgPool, project: Uuid, host: &str, account: Option<Uuid>) -> sqlx::Result<Option<Value>> {
    sqlx::query_scalar("select remote from project_hosts where project_id = $1 and host = $2 and (account = $3 or account is null) order by account nulls last limit 1").bind(project).bind(host).bind(account).fetch_optional(db).await
}

/// The workspace's accounts by what stands for each in [`choices`].
pub async fn names(db: &PgPool, workspace: Uuid) -> sqlx::Result<std::collections::BTreeMap<String, String>> {
    Ok(sqlx::query_as::<_, (String, String)>(
        "select case when count(*) over (partition by host) = 1 then host else host || ':' || id::text end, name from host_accounts where workspace_id = $1 and token_ciphertext is not null",
    )
    .bind(workspace)
    .fetch_all(db)
    .await?
    .into_iter()
    .collect())
}

/// The host and the account a target means. A host's name alone is its only
/// account, or of several the one this project went to last.
async fn resolve(db: &PgPool, workspace: Uuid, project: Uuid, target: &str) -> Result<(String, Option<Uuid>)> {
    let host = kind(target);
    if !HOSTS.contains(&host) {
        return Ok((target.to_owned(), None));
    }
    let all: Vec<(Uuid, String, bool)> = sqlx::query_as(
        "select a.id, a.name, d.last is not null from host_accounts a
           left join lateral (select max(created_at) as last from deploys where project_id = $3 and account = a.id) d on true
          where a.workspace_id = $1 and a.host = $2 and a.token_ciphertext is not null order by d.last desc nulls last, a.connected_at",
    )
    .bind(workspace)
    .bind(host)
    .bind(project)
    .fetch_all(db)
    .await?;
    let found = match target.split_once(':') {
        Some((_, id)) => all.iter().find(|a| a.0.to_string() == id),
        None if all.len() > 1 && !all[0].2 => {
            let list: Vec<String> = all.iter().map(|a| format!("{host}:{} = {}", a.0, a.1)).collect();
            bail!("Several {} accounts are connected ({}). Pick one.", label(host), list.join(", "))
        }
        None => all.first(),
    };
    let found = found.with_context(|| format!("Connect {} first.", label(host)))?;
    Ok((host.to_owned(), Some(found.0)))
}

/// Where a project can go: the hosts it used first, then the connected ones,
/// then lovecode's own hosting.
pub async fn choices(db: &PgPool, workspace: Uuid, project: Option<Uuid>) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar(
        "select host from (
           select case when count(*) over (partition by a.host) = 1 then a.host else a.host || ':' || a.id::text end as host,
                  (select max(d.created_at) from deploys d where d.project_id = $2 and d.host = a.host and (d.account = a.id or d.account is null)) as used
             from host_accounts a where a.workspace_id = $1 and a.host = any($3) and a.token_ciphertext is not null
           union all
           select 'custom:' || c.id::text as host, coalesce((select max(d.created_at) from deploys d where d.project_id = $2 and d.host = 'custom:' || c.id::text), c.updated_at) as used
             from custom_hosts c where c.workspace_id = $1 and (c.project_id is null or c.project_id = $2)
           union all
           select 'hook', coalesce((select max(d.created_at) from deploys d where d.project_id = $2 and d.host = 'hook'), h.updated_at)
             from project_hosts h where h.project_id = $2 and h.hook_ciphertext is not null
           union all
           select 'lovecode', (select max(d.created_at) from deploys d where d.project_id = $2 and d.host = 'lovecode') where $4) x
          order by used desc nulls last, host = 'lovecode', host desc",
    )
    .bind(workspace)
    .bind(project)
    .bind(HOSTS.map(str::to_owned).to_vec())
    .bind(ours::place().is_some())
    .fetch_all(db)
    .await?)
}

/// Keeps a project's deploy hook, or forgets it.
pub async fn set_hook(db: &PgPool, workspace: Uuid, project: Uuid, url: Option<&str>) -> Result<()> {
    let Some(url) = url else {
        sqlx::query("delete from project_hosts where project_id = $1 and host = 'hook'").bind(project).execute(db).await?;
        return Ok(());
    };
    if net_guard::check_url(url)?.scheme() != "https" {
        bail!("Paste the https address your host gave you.");
    }
    let sealed = kms::seal(db, workspace, url).await?;
    sqlx::query(
        "insert into project_hosts (id, workspace_id, project_id, host, hook_ciphertext) values ($1, $2, $3, 'hook', $4)
         on conflict (project_id, host, coalesce(account, '00000000-0000-0000-0000-000000000000'::uuid)) do update set hook_ciphertext = excluded.hook_ciphertext, updated_at = now()",
    )
    .bind(Uuid::now_v7())
    .bind(workspace)
    .bind(project)
    .bind(sealed)
    .execute(db)
    .await?;
    Ok(())
}

// ---------- a deploy's life ----------

pub struct Start {
    pub db: PgPool,
    pub project: projects::Ref,
    pub task: Uuid,
    pub user: Uuid,
    pub by_agent: bool,
    /// One of [`choices`].
    pub host: String,
    pub title: String,
    /// What the person or the agent calls it now.
    pub name: Option<String>,
    pub root: PathBuf,
    pub installs: Vec<String>,
}

/// Starts publishing; it goes on by itself. Gives the deploy's id.
pub async fn start(mut s: Start) -> Result<Uuid> {
    s.project.name = projects::settle_name(&s.db, &s.project, &s.root, s.name.take().as_deref()).await?;
    let db = &s.db;
    pick_up(db, s.project.id).await?;
    let account;
    (s.host, account) = resolve(db, s.project.workspace, s.project.id, &s.host).await?;
    if s.host == "hook" && s.project.repo.is_none() {
        bail!("A deploy hook makes its host build from a repository. Put the code on GitHub first.");
    }
    let custom = custom_id(&s.host);
    let app = match s.host.as_str() {
        "hook" => None,
        _ if custom.is_some() => None,
        _ => {
            let root = s.root.clone();
            Some(tokio::task::spawn_blocking(move || pack::app(&root)).await?.context("There is no web app here to publish yet.")?)
        }
    };
    let id = Uuid::now_v7();
    let made = sqlx::query("insert into deploys (id, workspace_id, project_id, conversation_id, user_id, by_agent, title, host, account, step) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Getting ready') on conflict do nothing")
        .bind(id)
        .bind(s.project.workspace)
        .bind(s.project.id)
        .bind(s.task)
        .bind(s.user)
        .bind(s.by_agent)
        .bind(s.title.chars().take(200).collect::<String>())
        .bind(&s.host)
        .bind(account)
        .execute(db)
        .await?;
    if made.rows_affected() == 0 {
        bail!("This project is being published right now. Wait for that to finish.");
    }
    tokio::spawn(async move {
        let db = s.db.clone();
        let (workspace, host) = (s.project.workspace, s.host.clone());
        let done = match (app, custom) {
            (None, Some(cid)) => custom_hook(&db, workspace, cid, id).await,
            (None, None) => hook(&db, s.project.id).await,
            (Some(app), _) => beating(&db, id, work(s, account, app, id)).await,
        };
        finish(&db, id, &host, done).await;
    });
    Ok(id)
}

/// Shows that the deploy is still followed while a long step runs.
async fn beating<T>(db: &PgPool, id: Uuid, f: impl Future<Output = Result<T, Fail>>) -> Result<T, Fail> {
    tokio::pin!(f);
    let mut tick = tokio::time::interval(Duration::from_secs(20));
    let end = tokio::time::Instant::now() + LIMIT;
    loop {
        tokio::select! {
            r = &mut f => return r,
            _ = tokio::time::sleep_until(end) => return Err("It took too long, so it isn’t followed any more. Look at it on the host.".into()),
            _ = tick.tick() => { let _ = sqlx::query("update deploys set updated_at = now() where id = $1").bind(id).execute(db).await; }
        }
    }
}

async fn step(db: &PgPool, id: Uuid, text: &str) {
    let _ = sqlx::query("update deploys set step = $2, updated_at = now() where id = $1").bind(id).bind(text).execute(db).await;
}

async fn work(s: Start, account: Option<Uuid>, app: pack::App, id: Uuid) -> Result<Option<String>, Fail> {
    let db = s.db;
    let key = key(&db, s.project.workspace, &s.host, account).await?;
    let live = live_secrets(&db, s.project.id).await?;
    let given = Use { workspace: s.project.workspace, kind: uses::Kind::Publish, task: Some(s.task), deploy: Some(id), user: Some(s.user), repo: s.project.repo.as_deref() };
    uses::note(&db, given, &live).await.map_err(|e| {
        tracing::error!("the use of live values could not be noted: {e:#}");
        Fail::from("Something went wrong here. Publish again.")
    })?;
    redact::register(id, live.iter().map(|(_, v)| v.clone()).chain(["token", "secretAccessKey", "sessionToken"].iter().filter_map(|k| key[*k].as_str().map(str::to_owned))));
    let remote: Option<Value> = there(&db, s.project.id, &s.host, account).await?;
    let site = Site {
        db: db.clone(),
        deploy: id,
        workspace: s.project.workspace,
        project: s.project.id,
        host: s.host,
        account,
        name: s.project.name,
        remote: remote.unwrap_or(Value::Null),
        root: s.root,
        app,
        live,
        installs: s.installs,
    };
    step(&db, id, &format!("Sending it to {}", label(&site.host))).await;
    let going = send(&key, &site).await?;
    sqlx::query("update deploys set remote = $2, log_url = $3, step = $4, updated_at = now() where id = $1")
        .bind(id)
        .bind(&going.deploy)
        .bind(&going.log_url)
        .bind(format!("{} on {}", if site.host == "vercel" { "Building" } else { "Going live" }, label(&site.host)))
        .execute(&db)
        .await?;
    follow(&site.host, &key, &going.deploy).await
}

/// Asks the host until it is live or failed. A few answers may be lost.
async fn follow(host: &str, key: &Value, deploy: &Value) -> Result<Option<String>, Fail> {
    let mut lost = 0;
    loop {
        match look(host, key, deploy).await {
            Ok(Some(url)) => return Ok(Some(url)),
            Ok(None) => lost = 0,
            Err(f) if f.passing() && lost < 10 => lost += 1,
            Err(f) => return Err(f),
        }
        tokio::time::sleep(Duration::from_secs(3)).await;
    }
}

async fn hook(db: &PgPool, project: Uuid) -> Result<Option<String>, Fail> {
    let sealed: Option<String> = sqlx::query_scalar("select hook_ciphertext from project_hosts where project_id = $1 and host = 'hook'").bind(project).fetch_optional(db).await?.flatten();
    let url = kms::open(db, &sealed.ok_or("This project has no deploy hook.")?).await?;
    let r = net_guard::client().post(url).send().await.map_err(|_| Fail::from("The host didn’t answer its deploy hook."))?;
    match r.status() {
        s if s.is_success() => Ok(None),
        s => Err(format!("The host answered its deploy hook with an error ({}). Make a new hook there and paste it again.", s.as_u16()).into()),
    }
}

async fn custom_hook(db: &PgPool, workspace: Uuid, custom_id: Uuid, deploy_id: Uuid) -> Result<Option<String>, Fail> {
    let row = sqlx::query("select name, method, url_ciphertext, headers_ciphertext, live_url from custom_hosts where id = $1 and workspace_id = $2")
        .bind(custom_id)
        .bind(workspace)
        .fetch_optional(db)
        .await?
        .ok_or("This custom host no longer exists.")?;
    let name: String = row.get("name");
    let method_str: String = row.get("method");
    let url_ct: String = row.get("url_ciphertext");
    let headers_ct: Option<String> = row.get("headers_ciphertext");
    let live_url: Option<String> = row.get("live_url");
    let url = kms::open(db, &url_ct).await?;
    let method = if method_str.eq_ignore_ascii_case("GET") { reqwest::Method::GET } else { reqwest::Method::POST };
    let mut req = net_guard::client().request(method, &url);
    let mut secrets = vec![url.clone()];
    if let Some(hct) = headers_ct {
        let plain = kms::open(db, &hct).await?;
        if let Ok(map) = serde_json::from_str::<serde_json::Map<String, Value>>(&plain) {
            for (k, v) in map {
                if let Some(vs) = v.as_str() {
                    secrets.push(vs.to_owned());
                    req = req.header(k, vs);
                }
            }
        }
    }
    redact::register(deploy_id, secrets.into_iter());
    step(db, deploy_id, &format!("Triggering {name}")).await;
    let r = req.send().await.map_err(|_| Fail::from(format!("{name} didn’t answer its deploy webhook.")))?;
    match r.status() {
        s if s.is_success() => Ok(live_url.filter(|u| u.starts_with("https://") || u.starts_with("http://"))),
        s => Err(format!("{name} answered with an error ({}). Check its webhook URL and headers.", s.as_u16()).into()),
    }
}

async fn finish(db: &PgPool, id: Uuid, host: &str, done: Result<Option<String>, Fail>) {
    let url = done.as_ref().ok().cloned().flatten().filter(|u| u.starts_with("https://") || cfg!(debug_assertions));
    let (state, why, log) = match &done {
        Ok(Some(_)) => ("live", None, None),
        Ok(None) => ("sent", None, None),
        Err(f) => ("failed", Some(redact::text(Some(id), &f.why).into_owned()), Some(redact::text(Some(id), &f.log).into_owned()).filter(|l| !l.is_empty())),
    };
    redact::forget(id);
    let saved = sqlx::query_as::<_, (Uuid, Option<Uuid>)>("update deploys set state = $2, step = '', url = $3, error = $4, log = $5, updated_at = now(), finished_at = now() where id = $1 returning project_id, account")
        .bind(id)
        .bind(state)
        .bind(&url)
        .bind(&why)
        .bind(&log)
        .fetch_one(db)
        .await;
    let account = saved.as_ref().ok().and_then(|s| s.1);
    match saved {
        Ok((project, _)) if url.is_some() => {
            let url = domains::front(db, project, host, account, url.as_deref().unwrap_or_default()).await.ok();
            let _ = sqlx::query("update projects set site_url = $2, site_host = $3 where id = $1").bind(project).bind(&url).bind(label(host)).execute(db).await;
        }
        Ok(_) => {}
        Err(e) => tracing::error!(deploy = %id, error = %e, "how a deploy ended couldn't be saved"),
    }
    if let Err(f) = done {
        tracing::info!(deploy = %id, host, "a deploy failed");
        if f.key_refused() {
            let _ = sqlx::query("update host_accounts set status = 'attention', attention_reason = $2, updated_at = now() where id = $1").bind(account).bind(&why).execute(db).await;
        }
    }
}

/// Deploys whose server stopped are followed again from here; ones that
/// hadn't reached the host yet are over.
pub async fn pick_up(db: &PgPool, project: Uuid) -> Result<()> {
    let left = sqlx::query("update deploys set updated_at = now() where project_id = $1 and state = 'building' and updated_at < now() - make_interval(secs => $2) returning id, workspace_id, host, account, remote")
        .bind(project)
        .bind(f64::from(QUIET))
        .fetch_all(db)
        .await?;
    for r in left {
        let (id, ws, host, account, remote): (Uuid, Uuid, String, Option<Uuid>, Value) = (r.get("id"), r.get("workspace_id"), r.get("host"), r.get("account"), r.get("remote"));
        if remote["id"].is_null() {
            finish(db, id, &host, Err("It was interrupted before it reached the host. Publish again.".into())).await;
            continue;
        }
        let db = db.clone();
        tokio::spawn(async move {
            let done = beating(&db, id, async { follow(&host, &key(&db, ws, &host, account).await?, &remote).await }).await;
            finish(&db, id, &host, done).await;
        });
    }
    Ok(())
}

async fn live_secrets(db: &PgPool, project: Uuid) -> Result<Vec<(String, String)>, Fail> {
    let mut out = Vec::new();
    for r in sqlx::query("select name, ciphertext from project_secrets where project_id = $1 and env = 'live' order by name").bind(project).fetch_all(db).await? {
        let name: String = r.get("name");
        // An app without one of its keys would go live broken.
        let value = kms::open(db, r.get("ciphertext")).await.map_err(|_| Fail::from(format!("The live value of {name} couldn’t be opened. Set it again.")))?;
        out.push((name, value));
    }
    // The workspace's own, where a person let this project's site have them.
    for r in sqlx::query(crate::http::launch::SHARED_LIVE).bind(project).fetch_all(db).await? {
        let name: String = r.get("name");
        let value = kms::open(db, r.get("ciphertext")).await.map_err(|_| Fail::from(format!("The workspace’s value of {name} couldn’t be opened. Set it again.")))?;
        out.push((name, value));
    }
    Ok(out)
}

/// The project's deploys made here, the newest first.
pub async fn recent(db: &PgPool, project: Uuid, most: i64) -> Result<Vec<Value>> {
    pick_up(db, project).await?;
    let rows = sqlx::query("select d.*, a.name as account_name, coalesce(u.display_name, u.email) as who from deploys d left join host_accounts a on a.id = d.account left join users u on u.id = d.user_id where d.project_id = $1 order by d.created_at desc limit $2").bind(project).bind(most).fetch_all(db).await?;
    Ok(rows.iter().map(shown).collect())
}

pub async fn one(db: &PgPool, id: Uuid) -> Result<Value> {
    Ok(shown(&sqlx::query("select d.*, a.name as account_name, null::text as who from deploys d left join host_accounts a on a.id = d.account where d.id = $1").bind(id).fetch_one(db).await?))
}

fn shown(r: &PgRow) -> Value {
    let host: String = r.get("host");
    let log: Option<String> = r.get("log");
    json!({
        "id": r.get::<Uuid, _>("id"), "host": label(&host), "hostId": host, "account": r.get::<Option<String>, _>("account_name"), "accountId": r.get::<Option<Uuid>, _>("account"), "state": r.get::<String, _>("state"), "step": r.get::<String, _>("step"),
        "title": r.get::<String, _>("title"), "url": r.get::<Option<String>, _>("url"), "log": r.get::<Option<String>, _>("log_url"),
        "error": r.get::<Option<String>, _>("error"), "output": log.map(|l| tail(&l, 6000)),
        "at": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at"), "task": r.get::<Option<Uuid>, _>("conversation_id"),
        "byAgent": r.get::<bool, _>("by_agent"), "who": r.get::<Option<String>, _>("who"),
    })
}

/// A build says what went wrong at its end.
fn tail(text: &str, most: usize) -> String {
    let skip = text.chars().count().saturating_sub(most);
    text.chars().skip(skip).collect()
}

// ---------- the agent's tool ----------

/// Whether the person's own words ask to put the app live. Read clause by
/// clause: "the button does not work, fix it and deploy" asks for it, and one
/// "don't deploy" anywhere means no.
pub fn asks_for_deploy(text: &str) -> bool {
    let low = text.to_lowercase();
    let mut asked = false;
    let mut clause: Vec<&str> = Vec::new();
    // The words, with "." standing for a clause's end.
    let mut parts: Vec<&str> = Vec::new();
    for piece in low.split_inclusive(['.', ',', ';', '!', '?', '\n', ':']) {
        parts.extend(piece.split(|c: char| !(c.is_alphanumeric() || matches!(c, '\'' | '’'))).filter(|w| !w.is_empty()));
        parts.push(".");
    }
    parts.push(".");
    for w in parts {
        if !matches!(w, "." | "then" | "phir" | "fir" | "but" | "lekin" | "par") {
            clause.push(w);
            continue;
        }
        let has = |list: &[&str]| clause.iter().any(|w| list.contains(w));
        let deploy = has(&["deploy", "redeploy", "publish", "republish", "launch"])
            // "go live", "live kar do"; not "live preview".
            || (has(&["live"]) && has(&["go", "make", "put", "take", "bring", "kar", "kr", "karo", "kro", "karde", "krde", "kardo", "krdo", "karna", "krna"]) && !has(&["preview"]));
        if deploy {
            if has(&["don't", "don’t", "dont", "not", "never", "without", "mat", "nahi", "nhi", "na"]) {
                return false;
            }
            let question = has(&["how", "why", "kaise", "kese", "kab", "kyu", "kyun"]) || clause.first() == Some(&"when");
            asked |= !question && !has(&["workflow", "workflows", "actions"]);
        }
        clause.clear();
    }
    asked
}

pub fn tool_definition() -> Value {
    json!({ "type": "function", "function": {
        "name": "deploy_app",
        "description": "Put this task's web app live: on lovecode's own hosting (nothing to connect, for sites without their own server), or on a host the person connected (Vercel, Netlify, AWS or their own host's deploy hook), with the project's live secrets, and wait for the result. Only when the person asked in this conversation to deploy or publish it. Check that the app builds first. If it fails you get the build's log: fix the cause and call it again. With status_only it changes nothing and tells which hosts are connected, where the project is live and how its last deploys went.",
        "parameters": {
            "type": "object",
            "properties": {
                "host": { "type": "string", "description": "Only if the person named one: lovecode, vercel, netlify, aws, hook, or an id that status_only gives: one of several accounts (vercel:<uuid>) or a custom host (custom:<uuid>). Default: where this project was published last, or the one that is connected, or lovecode." },
                "name": { "type": "string", "description": "The app's short name, as its visitors know it (\"Ravi Chai\"). The free address is made from it the first time. Default: the page's title." },
                "status_only": { "type": "boolean" }
            }
        }
    } })
}

pub async fn tool(ctx: &AgentContext, input: &Value) -> Result<Value> {
    let Some(task) = ctx.conversation_id else { bail!("There is no task to publish.") };
    let project = projects::of_task(&ctx.db, task).await?.context("This task has no code to publish yet.")?;
    let hosts = choices(&ctx.db, project.workspace, Some(project.id)).await?;
    if input["status_only"] == true {
        let site = projects::site(&ctx.db, project.id).await?;
        let without = crate::http::launch::left(&ctx.db, &project, ctx.workspace.root()).await?;
        return Ok(json!({ "connected": hosts, "accounts": names(&ctx.db, project.workspace).await?, "site": site, "deploys": recent(&ctx.db, project.id, 5).await?, "noLiveValue": without }));
    }
    if project.team {
        bail!("In a team workspace a person publishes, with the Publish button at the top of the task. Tell them it is ready.");
    }
    if !super::publish::person_said(&ctx.db, task, ctx.user_id, ctx.run_id, asks_for_deploy).await {
        bail!("The person hasn't asked to put this live. Tell them it is ready and that the Publish button at the top of the task does it.");
    }
    let host = match input["host"].as_str() {
        Some(h) if hosts.iter().any(|x| x == h || (HOSTS.contains(&h) && kind(x) == h)) => h.to_owned(),
        Some("lovecode") => bail!("This server doesn't host sites itself. Tell the person to connect Vercel, Netlify or AWS with the Publish button."),
        Some(h) if HOSTS.contains(&h) || h == "hook" => {
            return Ok(json!({
                "status": "auth_required",
                "provider": h,
                "label": label(h),
                "pending_action": "deploy_app",
                "message": format!("{} isn't connected yet. Connect it to continue publishing.", label(h)),
            }));
        }
        Some(h) => bail!("Unknown host `{h}`."),
        None => {
            let used: bool = sqlx::query_scalar("select exists(select 1 from deploys where project_id = $1)").bind(project.id).fetch_one(&ctx.db).await?;
            // A site its host builds from GitHub: a second one would only confuse.
            if let Some(h) = projects::site(&ctx.db, project.id).await?["host"].as_str().filter(|_| !used) {
                bail!("This project is live on {h}, which deploys what is pushed to its branch on GitHub. If the person asked to push, use publish_changes with to_base; else name a host here.");
            }
            // Not asked for by name, ours is where it goes when nothing else is
            // connected; an app with a server can't go to a host of files.
            let root = ctx.workspace.root().to_path_buf();
            let files = tokio::task::spawn_blocking(move || pack::app(&root).is_none_or(|a| a.is_files(&root))).await?;
            let fits: Vec<String> = hosts.iter().filter(|h| files || runs_servers(h)).cloned().collect();
            let theirs: Vec<String> = fits.iter().filter(|h| used || *h != "lovecode").cloned().collect();
            match if theirs.is_empty() { fits.as_slice() } else { theirs.as_slice() } {
                [] if !files => {
                    return Ok(json!({
                        "status": "auth_required",
                        "provider": "vercel",
                        "label": "Vercel",
                        "pending_action": "deploy_app",
                        "message": "This app has its own server, so it needs a host that runs one. Connect Vercel to continue publishing.",
                    }));
                }
                [] => {
                    return Ok(json!({
                        "status": "auth_required",
                        "provider": "vercel",
                        "label": "Vercel",
                        "pending_action": "deploy_app",
                        "message": "No host is connected yet. Connect Vercel, Netlify or AWS to continue publishing.",
                    }));
                }
                [one] => one.clone(),
                [first, ..] if used => first.clone(),
                many => {
                    let names = names(&ctx.db, project.workspace).await?;
                    let list: Vec<String> = many.iter().map(|t| names.get(t).map_or_else(|| t.clone(), |n| format!("{t} = {n}"))).collect();
                    bail!("Several hosts are connected ({}). Ask the person which one.", list.join(", "))
                }
            }
        }
    };
    let installs = super::preview::install_hosts(&ctx.db, project.workspace, project.repo.as_deref(), ctx.install_hosts.as_deref()).await?;
    let title: String = sqlx::query_scalar("select title from conversations where id = $1").bind(task).fetch_one(&ctx.db).await?;
    let ws = project.workspace;
    let (project_id, name) = (project.id, project.name.clone());
    let without = crate::http::launch::left(&ctx.db, &project, ctx.workspace.root()).await?;
    let id = start(Start { db: ctx.db.clone(), project, task, user: ctx.user_id, by_agent: true, host: host.clone(), title, name: input["name"].as_str().map(str::to_owned), root: ctx.workspace.root().to_path_buf(), installs }).await?;
    audit::write_logged(
        &ctx.db,
        audit::Audit::person(ctx.user_id, "project.published").workspace(ws).target("project", project_id, Some(&name)).after(json!({ "host": label(&host), "by": "agent, asked by the person" })),
    )
    .await;
    let end = tokio::time::Instant::now() + LIMIT;
    loop {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let d = one(&ctx.db, id).await?;
        match d["state"].as_str().unwrap_or_default() {
            "building" if tokio::time::Instant::now() < end => {}
            "building" => return Err(anyhow!("It is still being published after a long time. Tell the person to look at it on {}.", label(&host))),
            "failed" => bail!("The {} deploy failed: {}\n{}", label(&host), d["error"].as_str().unwrap_or("no reason given"), d["output"].as_str().unwrap_or("The host gave no log.")),
            "sent" => return Ok(json!({ "state": "sent", "note": "The host was told to build the repository as it is on GitHub now. It doesn't report back here." })),
            _ if without.is_empty() => return Ok(json!({ "state": "live", "host": d["host"], "url": d["url"] })),
            _ => {
                return Ok(json!({
                    "state": "live", "host": d["host"], "url": d["url"], "noLiveValue": without,
                    "note": "The code reads these names, but they have no live value, so what needs them won't work on the site. Tell the person to add them with the Publish button at the top. Never ask for a value in the chat.",
                }));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_deploy_needs_the_persons_words() {
        for yes in ["deploy it", "Publish this on vercel please", "ab isko live kar do", "fix it and go live", "vercel pe deploy krdo", "The button does not work, fix it and deploy", "The Vercel deploy failed. When it builds, deploy it again.", "deploy when the tests pass"] {
            assert!(asks_for_deploy(yes), "{yes}");
        }
        for no in ["build a shop", "deploy it. Actually no, don't deploy", "when you deploy, tell me the cost", "don't deploy yet", "abhi publish mat karna", "how do I deploy this?", "open the live preview", "show it live", "deploy nhi krna", "add a github actions workflow to deploy", "make the live preview faster"] {
            assert!(!asks_for_deploy(no), "{no}");
        }
    }

    #[test]
    fn names_fit_an_address() {
        assert_eq!(slug("Chai Shop, v2!", 50), "chai-shop-v2");
        assert_eq!(slug("चाय", 50), "my-app");
        assert_eq!(slug("a".repeat(80).as_str(), 50).len(), 50);
        assert!(aws::valid_region("ap-south-1") && !aws::valid_region("evil.com/x") && !aws::valid_region(""));
    }
}

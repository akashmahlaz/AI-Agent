//! The company account (workspaces.html → /admin/workspaces): the ten
//! company rules every workspace in it inherits, how far each workspace has
//! drifted from them, bringing a rule back to the baseline, moving people
//! and repositories between workspaces, the combined bill's settings and the
//! company-wide audit log.
//!
//! The rules themselves stay where the server enforces them, in each
//! workspace's policies (policy.rs) and single sign-on. A company rule is a
//! baseline and a mode: Locked (workspaces can't change it), May only
//! tighten (workspaces may make it stricter) or May change (either way).
//! The workspace policy save checks the mode through `guard`.
//!
//! Only the company account's admins (enterprise_admins) see any of this.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::HeaderMap,
    routing::{get, patch, post},
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    audit_read,
    perm::{self, Member},
    policy::{self, Change, Policy, REVIEW},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/enterprise/world", get(world))
        .route("/enterprise/policies/{key}", patch(set_rule))
        .route("/enterprise/drift/reset", post(reset))
        .route("/enterprise/drift/restore", post(restore))
        .route("/enterprise/moves", get(list_moves).post(create_move))
        .route("/enterprise/moves/{id}/undo", post(undo_move))
        .route("/enterprise/billing", patch(set_billing))
        .route("/enterprise/workspaces/{id}", patch(set_workspace))
        .route("/enterprise/audit/events", get(audit_events))
        .route("/enterprise/audit/events/{eid}", get(audit_event))
}

// ---------------------------------------------------------------------------
// Who may see it
// ---------------------------------------------------------------------------

/// The company account of the person's current workspace, if they run it.
pub struct Ent {
    pub id: Uuid,
    pub name: String,
    pub user: Uuid,
    pub member: Member,
}

/// The company account the current workspace belongs to, if any.
pub async fn of_workspace(db: &PgPool, ws: Uuid) -> AppResult<Option<(Uuid, String)>> {
    let r = sqlx::query("select e.id, e.name from workspaces w join enterprises e on e.id = w.enterprise_id where w.id = $1").bind(ws).fetch_optional(db).await?;
    Ok(match r {
        Some(r) => Some((r.try_get("id")?, r.try_get("name")?)),
        None => None,
    })
}

pub async fn is_admin(db: &PgPool, ent: Uuid, user: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar::<_, bool>("select exists(select 1 from enterprise_admins where enterprise_id = $1 and user_id = $2)")
        .bind(ent)
        .bind(user)
        .fetch_one(db)
        .await?)
}

async fn ent(state: &AppState, headers: &HeaderMap) -> AppResult<Ent> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::current(state, &auth).await?;
    let (id, name) = of_workspace(&state.db, m.workspace_id).await?.ok_or_else(|| AppError::BadRequest("This workspace isn't in a company account yet.".into()))?;
    if !is_admin(&state.db, id, auth.user_id).await? {
        return Err(AppError::Forbidden("Only the company account's admins can open it.".into()));
    }
    Ok(Ent { id, name, user: auth.user_id, member: m })
}

/// The company account's workspaces: id and name, oldest first.
async fn workspaces(db: &PgPool, ent: Uuid) -> AppResult<Vec<(Uuid, String)>> {
    let rows = sqlx::query("select id, name from workspaces where enterprise_id = $1 order by created_at").bind(ent).fetch_all(db).await?;
    rows.iter().map(|r| Ok((r.try_get("id")?, r.try_get("name")?))).collect()
}

// ---------------------------------------------------------------------------
// The ten company rules
// ---------------------------------------------------------------------------

pub const KEYS: [&str; 10] = ["signin", "protected", "review", "network", "time", "parallel", "keys", "audit", "secrets", "share"];

/// The rule's short name, as the page shows it.
pub fn short(k: &str) -> &'static str {
    match k {
        "signin" => "Sign-in",
        "protected" => "Protected branches",
        "review" => "Human review",
        "network" => "Network",
        "time" => "Task time",
        "parallel" => "Tasks at once",
        "keys" => "Model keys",
        "audit" => "Audit log",
        "secrets" => "Secrets",
        _ => "Share links",
    }
}

/// The built-in company value.
fn builtin(k: &str) -> Value {
    match k {
        "signin" => json!("sso"),
        "protected" => json!(["main", "release/*"]),
        "review" => json!("one"),
        "network" => json!(&policy::HOSTS[..5]),
        "time" => json!(120),
        "parallel" => json!(6),
        "keys" => json!("ws"),
        "audit" => json!(365),
        "secrets" => json!("once"),
        _ => json!("ws"),
    }
}

fn builtin_mode(k: &str) -> &'static str {
    match k {
        "signin" | "audit" | "secrets" => "locked",
        "time" | "parallel" => "free",
        _ => "tighten",
    }
}

/// The workspace policy rule a company rule sets, where it has one.
pub fn ws_rule(k: &str) -> Option<&'static str> {
    match k {
        "protected" => Some("protected"),
        "review" => Some("review"),
        "network" => Some("network"),
        "time" => Some("taskTime"),
        "parallel" => Some("personTasks"),
        "keys" => Some("keys"),
        "share" => Some("share"),
        _ => None,
    }
}

fn key_of(ws_rule: &str) -> Option<&'static str> {
    KEYS.iter().copied().find(|k| self::ws_rule(k) == Some(ws_rule))
}

#[derive(Clone, Debug)]
pub struct Rule {
    pub key: &'static str,
    pub value: Value,
    pub mode: String,
}

/// The company's ten rules: its own values and modes over the built-in ones.
pub async fn rules(db: &PgPool, ent: Uuid) -> AppResult<Vec<Rule>> {
    let rows = sqlx::query("select rule, value, mode from enterprise_policies where enterprise_id = $1").bind(ent).fetch_all(db).await?;
    let mut own: HashMap<String, (Option<Value>, String)> = HashMap::new();
    for r in rows {
        own.insert(r.try_get("rule")?, (r.try_get("value")?, r.try_get("mode")?));
    }
    Ok(KEYS
        .iter()
        .map(|k| {
            let (v, m) = own.remove(*k).unwrap_or((None, builtin_mode(k).into()));
            Rule { key: k, value: v.unwrap_or_else(|| builtin(k)), mode: m }
        })
        .collect())
}

/// Up: looser than the company. Sd: changed, which the mode allows. Down: stricter.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Dir {
    Up,
    Sd,
    Down,
}

impl Dir {
    fn key(self) -> &'static str {
        match self {
            Dir::Up => "up",
            Dir::Sd => "sd",
            Dir::Down => "down",
        }
    }
}

fn pos(order: &[&str], v: &str) -> usize {
    order.iter().position(|o| *o == v).unwrap_or(order.len())
}

const KEYS_ORDER: [&str; 2] = ["ws", "both"];
const SHARE_ORDER: [&str; 3] = ["off", "ws", "link"];

/// A workspace's live value of a company rule.
pub fn live(k: &str, pol: &Policy, sso: bool) -> Value {
    match k {
        "signin" => json!(if sso { "sso" } else { "any" }),
        "review" => json!(pol.review),
        "audit" => json!(365),
        "secrets" => json!("once"),
        _ => ws_rule(k).and_then(|r| pol.ws.get(r).cloned()).unwrap_or(Value::Null),
    }
}

fn n(v: &Value) -> i64 {
    v.as_i64().or_else(|| v.as_str().and_then(|s| s.parse().ok())).unwrap_or(0)
}

/// Which way a workspace's value sits from the company's, before the mode
/// turns an allowed loosening into "changed".
pub fn raw_dir(k: &str, company: &Value, live: &Value) -> Option<Dir> {
    match k {
        "signin" => (live.as_str() != company.as_str() && company.as_str() == Some("sso")).then_some(Dir::Up),
        "protected" => {
            let c = policy::strs(Some(company));
            let l = policy::strs(Some(live));
            if c.iter().any(|b| !l.contains(b)) {
                Some(Dir::Up)
            } else if l.iter().any(|b| !c.contains(b)) {
                Some(Dir::Down)
            } else {
                None
            }
        }
        "network" => {
            let c = policy::strs(Some(company));
            let l = policy::strs(Some(live));
            if l.iter().any(|h| !c.contains(h)) {
                Some(Dir::Up)
            } else if c.iter().any(|h| !l.contains(h)) {
                Some(Dir::Down)
            } else {
                None
            }
        }
        "review" => {
            let c = pos(&REVIEW, company.as_str().unwrap_or("one"));
            let levels: Vec<usize> = live.as_object().map(|m| m.values().filter_map(Value::as_str).map(|v| pos(&REVIEW, v)).collect()).unwrap_or_default();
            if levels.is_empty() {
                None
            } else if levels.iter().any(|l| *l > c) {
                Some(Dir::Up)
            } else if levels.iter().all(|l| *l < c) {
                Some(Dir::Down)
            } else {
                None
            }
        }
        "time" | "parallel" | "audit" => {
            let (c, l) = (n(company), n(live));
            // A longer task or more at once is looser; a shorter audit log is.
            let looser = if k == "audit" { l < c } else { l > c };
            if l == c {
                None
            } else if looser {
                Some(Dir::Up)
            } else {
                Some(Dir::Down)
            }
        }
        "keys" | "share" => {
            let order: &[&str] = if k == "keys" { &KEYS_ORDER } else { &SHARE_ORDER };
            let (c, l) = (pos(order, company.as_str().unwrap_or("")), pos(order, live.as_str().unwrap_or("")));
            if l > c {
                Some(Dir::Up)
            } else if l < c {
                Some(Dir::Down)
            } else {
                None
            }
        }
        _ => None,
    }
}

pub fn dir(k: &str, mode: &str, company: &Value, live: &Value) -> Option<Dir> {
    match raw_dir(k, company, live) {
        Some(Dir::Up) if mode == "free" => Some(Dir::Sd),
        d => d,
    }
}

/// Refuses workspace policy changes the company's modes don't allow: a
/// Locked rule can't change, a May-only-tighten rule can't go looser than
/// the company's value. Called by the workspace policy save.
pub async fn guard(db: &PgPool, ws: Uuid, pol: &Policy, changes: &[Change]) -> Result<(), AppError> {
    let Some((eid, ename)) = of_workspace(db, ws).await? else { return Ok(()) };
    let rules = rules(db, eid).await?;
    let mut after = pol.clone();
    for c in changes.iter().filter(|c| c.scope == "ws") {
        if c.rule == "review" {
            if let (Some(repo), Some(v)) = (c.repo.as_deref(), c.value.as_str()) {
                after.review.insert(repo.to_ascii_lowercase(), v.to_owned());
            }
        } else {
            after.ws.insert(c.rule.clone(), c.value.clone());
        }
    }
    let mut seen = HashSet::new();
    for c in changes.iter().filter(|c| c.scope == "ws") {
        let Some(k) = key_of(&c.rule) else { continue };
        if !seen.insert(k) {
            continue;
        }
        let r = rules.iter().find(|r| r.key == k).expect("every key has a rule");
        let was = raw_dir(k, &r.value, &live(k, pol, false));
        let now = raw_dir(k, &r.value, &live(k, &after, false));
        match r.mode.as_str() {
            "locked" if now.is_some() && now != was => {
                return Err(AppError::BadRequest(format!("{} is locked by {ename}. Ask the company account's admins to change it there.", short(k))));
            }
            "tighten" if now == Some(Dir::Up) && was != Some(Dir::Up) => {
                return Err(AppError::BadRequest(format!("{ename} lets workspaces only tighten {}. This change would loosen it.", short(k).to_lowercase())));
            }
            _ => {}
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

fn em(s: &str) -> Value {
    json!({ "em": s })
}

fn em_mono(s: &str) -> Value {
    json!({ "em": s, "mono": true })
}

fn review_words(v: &str) -> &'static str {
    match v {
        "two" => "two people, one of them a group lead",
        "lead" => "a group lead",
        "one" => "one teammate",
        _ => "no one needs to",
    }
}

fn number_word(n: usize) -> String {
    ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"].get(n).map(|s| (*s).to_owned()).unwrap_or_else(|| n.to_string())
}

fn list_words(items: &[String]) -> String {
    match items.len() {
        0 => String::new(),
        1 => items[0].clone(),
        _ => format!("{} and {}", items[..items.len() - 1].join(", "), items[items.len() - 1]),
    }
}

/// The sentence a company rule reads as, with its values as chips.
fn sentence(r: &Rule, sso_name: &str, domain: Option<&str>) -> (Vec<Value>, String) {
    let v = &r.value;
    match r.key {
        "signin" => (vec![json!("Everyone signs in through "), em(sso_name), json!(".")], "Set in single sign-on. Each workspace connects its identity provider there.".into()),
        "protected" => {
            let bs = policy::strs(Some(v));
            let mut s = vec![json!("Agents never push to ")];
            for (i, b) in bs.iter().enumerate() {
                if i > 0 {
                    s.push(json!(if i == bs.len() - 1 { " or " } else { ", " }));
                }
                s.push(em_mono(b));
            }
            s.push(json!("."));
            (s, "Workspaces may add more branches, never remove these.".into())
        }
        "review" => {
            let w = review_words(v.as_str().unwrap_or("one"));
            if v.as_str() == Some("none") {
                (vec![json!("A pull request opens "), em("without a person's approval"), json!(".")], "Whoever started the task reads the change and opens it.".into())
            } else {
                (vec![json!("At least "), em(w), json!(" approves before a pull request opens.")], "The person who started the task doesn\u{2019}t count.".into())
            }
        }
        "network" => {
            let hs = policy::strs(Some(v));
            let registries: Vec<String> = policy::HOSTS[..5].iter().map(|s| (*s).to_owned()).collect();
            if hs.is_empty() {
                (vec![json!("The sandbox network is "), em("closed"), json!(".")], "Tasks can't reach any host, package registries included.".into())
            } else if hs.iter().all(|h| registries.contains(h)) && hs.len() == registries.len() {
                (vec![json!("The sandbox network is "), em("closed"), json!(", except package registries.")], "npm, PyPI, crates.io, the Go proxy and Maven Central.".into())
            } else {
                (vec![json!("The sandbox can reach "), em(&format!("{} hosts", hs.len())), json!(" and nothing else.")], list_words(&hs) + ".")
            }
        }
        "time" => (vec![json!("A task works up to "), em(&format!("{} minutes", n(v))), json!(", then asks.")], "It stops and asks the person who started it before going on.".into()),
        "parallel" => (vec![json!("Each person may run up to "), em(&format!("{} tasks", n(v))), json!(" at once.")], "Extra tasks wait in line and start on their own.".into()),
        "keys" => {
            if v.as_str() == Some("ws") {
                (vec![json!("Model calls use the "), em("company key vault"), json!(", route "), em("Auto"), json!(" by default.")], "Keys never enter a sandbox. Personal provider keys are off.".into())
            } else {
                (vec![json!("Model calls use "), em("workspace or personal keys"), json!(".")], "Keys never enter a sandbox.".into())
            }
        }
        "audit" => (vec![json!("Every workspace keeps its audit log for "), em("1 year"), json!(".")], "Rows older than a year are removed; nobody can edit one before then.".into()),
        "secrets" => (vec![json!("Secrets are shown "), em("once"), json!(", then sealed.")], "Nobody can read a secret back, owners included.".into()),
        _ => match v.as_str() {
            Some("off") => (vec![json!("Task links "), em("can't be shared"), json!(".")], "Nobody can make a share link in any workspace.".into()),
            Some("link") => (vec![json!("Anyone with a task link "), em("can open it"), json!(".")], "Links work without signing in.".into()),
            _ => (
                vec![json!("Shared task links open "), em("inside the company"), json!(" only.")],
                match domain {
                    Some(d) => format!("People must sign in with a {d} account."),
                    None => "People must sign in to a workspace in the company account.".into(),
                },
            ),
        },
    }
}

/// What a drifted rule does in the workspace, and the fix's label.
fn drift_words(k: &str, d: Dir, company: &Value, live_v: &Value, ent: &str) -> (String, String, Option<String>) {
    let fix = |s: String| (d == Dir::Up).then_some(s);
    match k {
        "signin" => ("Single sign-on isn't turned on".into(), "People sign in with a password, Google or GitHub here.".into(), None),
        "protected" => {
            let c = policy::strs(Some(company));
            let l = policy::strs(Some(live_v));
            let missing: Vec<String> = c.iter().filter(|b| !l.contains(b)).cloned().collect();
            let extra: Vec<String> = l.iter().filter(|b| !c.contains(b)).cloned().collect();
            if d == Dir::Up {
                (format!("Agents may push to {}", list_words(&missing)), format!("{ent} protects {}; this workspace doesn't.", list_words(&missing)), fix(format!("Protect {} again", list_words(&missing))))
            } else {
                (format!("{} more protected", if extra.len() == 1 { "One branch".to_owned() } else { format!("{} branches", extra.len()) }), format!("Also protects {}.", list_words(&extra)), None)
            }
        }
        "network" => {
            let c = policy::strs(Some(company));
            let l = policy::strs(Some(live_v));
            let extra: Vec<String> = l.iter().filter(|h| !c.contains(h)).cloned().collect();
            let missing: Vec<String> = c.iter().filter(|h| !l.contains(h)).cloned().collect();
            if extra.is_empty() {
                (format!("{} fewer {} reachable", number_word(missing.len()), if missing.len() == 1 { "host" } else { "hosts" }), format!("{} {} closed here.", list_words(&missing), if missing.len() == 1 { "is" } else { "are" }), None)
            } else {
                let what = if extra.len() == 1 { "One more host".to_owned() } else { format!("{} more hosts", capital(&number_word(extra.len()))) };
                let fixl = if extra.len() == 1 { format!("Close {} now", extra[0]) } else { format!("Close the {} hosts now", number_word(extra.len())) };
                (format!("{what} can be reached from the sandbox"), format!("{} {} open for every task in this workspace.", list_words(&extra), if extra.len() == 1 { "is" } else { "are" }), fix(fixl))
            }
        }
        "review" => {
            let c = pos(&REVIEW, company.as_str().unwrap_or("one"));
            let weaker: Vec<String> = live_v.as_object().map(|m| m.iter().filter(|(_, v)| v.as_str().map(|s| pos(&REVIEW, s) > c).unwrap_or(false)).map(|(r, _)| r.clone()).collect()).unwrap_or_default();
            if d == Dir::Up {
                let label = match company.as_str() {
                    Some("two") => "Require two approvals".to_owned(),
                    Some("lead") => "Require a group lead\u{2019}s approval".to_owned(),
                    _ => "Require a teammate\u{2019}s approval".to_owned(),
                };
                let t = if weaker.len() == 1 { "One repository skips the human approval step".to_owned() } else { format!("{} repositories skip the human approval step", capital(&number_word(weaker.len()))) };
                (t, format!("{} {} a pull request with less sign-off than {}.", list_words(&weaker), if weaker.len() == 1 { "opens" } else { "open" }, review_words(company.as_str().unwrap_or("one"))), fix(label))
            } else {
                let strictest = live_v.as_object().and_then(|m| m.values().filter_map(Value::as_str).min_by_key(|v| pos(&REVIEW, v)).map(str::to_owned)).unwrap_or_default();
                (format!("{} approve", capital(review_words(&strictest))), format!("Stricter than the company\u{2019}s {}.", review_words(company.as_str().unwrap_or("one"))), None)
            }
        }
        "time" => {
            let (c, l) = (n(company), n(live_v));
            let t = format!("Tasks work up to {l} minutes");
            let p = if l > c { format!("Longer than the company\u{2019}s {c} minutes.") } else { format!("Shorter than the company\u{2019}s {c} minutes.") };
            (t, p, fix(format!("Bring it back to {c} minutes")))
        }
        "parallel" => {
            let (c, l) = (n(company), n(live_v));
            (format!("Up to {l} tasks at once per person"), format!("{} than the company\u{2019}s {c}.", if l > c { "More" } else { "Stricter" }), fix(format!("Bring it back to {c} tasks")))
        }
        "keys" => {
            if live_v.as_str() == Some("ws") {
                ("Workspace keys only".into(), "No personal provider keys; every call is paid from the workspace's keys.".into(), None)
            } else {
                ("Personal provider keys are allowed".into(), "People may use their own keys instead of the company's.".into(), fix("Use the company keys only".into()))
            }
        }
        "audit" => ("The audit log is kept for less than a year".into(), String::new(), None),
        _ => match live_v.as_str() {
            Some("off") => ("Task links can't be shared".into(), "Stricter than the company's rule.".into(), None),
            Some("link") => ("Anyone with a link can open a task".into(), "Links work without signing in here.".into(), fix("Keep links inside the company".into())),
            _ => ("Links open inside the workspace".into(), String::new(), fix("Keep links inside the company".into())),
        },
    }
}

fn capital(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

fn day(t: DateTime<Utc>) -> String {
    t.format("%B %-d").to_string()
}

// ---------------------------------------------------------------------------
// GET /enterprise/world: everything the page draws
// ---------------------------------------------------------------------------

struct WsLive {
    id: Uuid,
    name: String,
    pol: Policy,
    sso: bool,
}

async fn load_live(db: &PgPool, wss: &[(Uuid, String)]) -> AppResult<Vec<WsLive>> {
    let ids: Vec<Uuid> = wss.iter().map(|w| w.0).collect();
    let sso: HashSet<Uuid> = sqlx::query_scalar("select workspace_id from sso_connections where enabled and workspace_id = any($1)").bind(&ids).fetch_all(db).await?.into_iter().collect();
    let mut out = Vec::with_capacity(wss.len());
    for (id, name) in wss {
        out.push(WsLive { id: *id, name: name.clone(), pol: policy::load(db, *id).await?, sso: sso.contains(id) });
    }
    Ok(out)
}

pub async fn world(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let e = ent(&state, &headers).await?;
    let db = &state.db;
    let rows = sqlx::query(
        "select w.id, w.name, w.location, w.plan, w.cost_center, w.email_domain, w.billing_email,
                (select count(*) from workspace_members x where x.workspace_id = w.id and x.status = 'active') as members,
                (select coalesce(nullif(u.display_name, ''), u.email) from workspace_members o join users u on u.id = o.user_id where o.workspace_id = w.id and o.role = 'owner') as owner_name,
                (select (sum(extract(epoch from coalesce(r.completed_at, now()) - r.started_at - make_interval(secs => r.paused_ms / 1000.0)) * r.hours_factor) / 3600.0)::float8 from runs r
                  where r.workspace_id = w.id and r.created_at >= date_trunc('month', now()) and r.started_at is not null) as hours,
                (select mm.role from workspace_members mm where mm.workspace_id = w.id and mm.user_id = $2 and mm.status = 'active') as my_role
           from workspaces w where w.enterprise_id = $1 order by w.created_at",
    )
    .bind(e.id)
    .bind(e.user)
    .fetch_all(db)
    .await?;
    let wss: Vec<(Uuid, String)> = rows.iter().map(|r| Ok((r.try_get("id")?, r.try_get("name")?))).collect::<AppResult<_>>()?;
    let ids: Vec<Uuid> = wss.iter().map(|w| w.0).collect();
    let lives = load_live(db, &wss).await?;
    let company = rules(db, e.id).await?;

    // Who last changed each workspace rule, and network exceptions that end.
    let changed = sqlx::query(
        "select distinct on (a.workspace_id, a.after->>'rule') a.workspace_id, a.after->>'rule' as rule, a.reason,
                coalesce(nullif(u.display_name, ''), u.email) as name, a.created_at
           from audit_logs a left join users u on u.id = a.user_id
          where a.workspace_id = any($1) and a.category = 'policy' and a.action = 'policy.changed'
          order by a.workspace_id, a.after->>'rule', a.created_at desc",
    )
    .bind(&ids)
    .fetch_all(db)
    .await?;
    let mut who: HashMap<(Uuid, String), (Option<String>, DateTime<Utc>)> = HashMap::new();
    for r in &changed {
        if let Some(rule) = r.try_get::<Option<String>, _>("rule")? {
            who.insert((r.try_get("workspace_id")?, rule), (r.try_get("name")?, r.try_get("created_at")?));
        }
    }
    let grants = sqlx::query(
        "select a.workspace_id, a.subject, a.until, coalesce(nullif(u.display_name, ''), u.email) as by, a.decided_at
           from approvals a left join users u on u.id = a.decided_by
          where a.workspace_id = any($1) and a.kind = 'network' and a.state = 'approved' and (a.until is null or a.until > now())",
    )
    .bind(&ids)
    .fetch_all(db)
    .await?;
    let mut exceptions: HashMap<Uuid, Vec<(String, Option<DateTime<Utc>>, Option<String>, Option<DateTime<Utc>>)>> = HashMap::new();
    for r in &grants {
        exceptions.entry(r.try_get("workspace_id")?).or_default().push((r.try_get("subject")?, r.try_get("until")?, r.try_get("by")?, r.try_get("decided_at")?));
    }

    // Groups and the repositories each starts tasks in.
    let grows = sqlx::query(
        "select g.id, g.workspace_id, g.name,
                coalesce((select array_agg(lower(gr.repo) order by gr.repo) from group_repos gr where gr.group_id = g.id), '{}') as repos
           from groups g where g.workspace_id = any($1) order by lower(g.name)",
    )
    .bind(&ids)
    .fetch_all(db)
    .await?;
    let mut groups: HashMap<Uuid, Vec<Value>> = HashMap::new();
    let mut group_repos = Map::new();
    for r in &grows {
        let ws: Uuid = r.try_get("workspace_id")?;
        let name: String = r.try_get("name")?;
        let repos: Vec<String> = r.try_get("repos")?;
        group_repos.insert(format!("{ws}/{name}"), json!(repos));
        groups.entry(ws).or_default().push(json!({ "id": r.try_get::<Uuid, _>("id")?, "n": name }));
    }

    // The current workspace's single sign-on and email domain name the rules.
    let sso_name: Option<String> = sqlx::query_scalar("select provider from sso_connections where workspace_id = $1 and enabled").bind(e.member.workspace_id).fetch_optional(db).await?;
    let sso_name = match sso_name.as_deref() {
        Some("okta") => "Okta".to_owned(),
        Some("entra") | Some("azure") => "Microsoft Entra ID".to_owned(),
        Some("google") => "Google Workspace".to_owned(),
        Some("onelogin") => "OneLogin".to_owned(),
        Some("jumpcloud") => "JumpCloud".to_owned(),
        _ => "single sign-on".to_owned(),
    };
    let domain: Option<String> = rows.iter().find(|r| r.try_get::<Uuid, _>("id").ok() == Some(e.member.workspace_id)).and_then(|r| r.try_get("email_domain").ok().flatten());

    let mut list = Vec::with_capacity(rows.len());
    for (r, lv) in rows.iter().zip(&lives) {
        let mut d = Map::new();
        for c in &company {
            let lval = live(c.key, &lv.pol, lv.sso);
            let Some(dr) = dir(c.key, &c.mode, &c.value, &lval) else { continue };
            let (t, p, fix) = drift_words(c.key, dr, &c.value, &lval, &e.name);
            let mut why = match ws_rule(c.key).and_then(|wr| who.get(&(lv.id, wr.to_owned()))) {
                Some((name, at)) => format!("Set in {} by {} on {}.", lv.name, name.as_deref().unwrap_or("an admin"), day(*at)),
                None => format!("{} has had this since it was set up.", lv.name),
            };
            if c.key == "network" && dr == Dir::Up {
                if let Some(xs) = exceptions.get(&lv.id) {
                    if let Some((host, until, by, at)) = xs.first() {
                        why = format!(
                            "Exception for {host} approved by {}{}.{}",
                            by.as_deref().unwrap_or("an admin"),
                            at.map(|a| format!(" on {}", day(a))).unwrap_or_default(),
                            until.map(|u| format!(" It ends {}.", day(u))).unwrap_or_default()
                        );
                    }
                }
            }
            if dr == Dir::Sd {
                why = "Workspaces may change this rule either way.".into();
            } else if dr == Dir::Down {
                why = "Workspaces may always make a rule stricter.".into();
            }
            let mut o = json!({ "dir": dr.key(), "t": t, "p": p, "why": why });
            if let Some(f) = fix {
                o["fix"] = json!(f);
            }
            d.insert(c.key.to_owned(), o);
        }
        let review_weakest = lv.pol.review.values().max_by_key(|v| pos(&REVIEW, v)).cloned().unwrap_or_else(|| "none".into());
        let id: Uuid = r.try_get("id")?;
        let my_role: Option<String> = r.try_get("my_role")?;
        list.push(json!({
            "id": id,
            "n": lv.name,
            "location": r.try_get::<Option<String>, _>("location")?,
            "plan": r.try_get::<String, _>("plan")?,
            "cc": r.try_get::<Option<String>, _>("cost_center")?.unwrap_or_default(),
            "owner": r.try_get::<Option<String>, _>("owner_name")?.unwrap_or_default(),
            "members": r.try_get::<i64, _>("members")?,
            "hours": r.try_get::<Option<f64>, _>("hours")?.unwrap_or(0.0).round(),
            "you": id == e.member.workspace_id,
            "canOpen": matches!(my_role.as_deref(), Some("owner" | "admin")),
            "groups": groups.remove(&id).unwrap_or_default(),
            "repos": policy::strs(lv.pol.ws.get("repos")),
            "eff": {
                "parallel": n(lv.pol.ws.get("personTasks").unwrap_or(&Value::Null)),
                "time": n(lv.pol.ws.get("taskTime").unwrap_or(&Value::Null)),
                "review": review_words(&review_weakest),
            },
            "d": d,
        }));
    }

    let rules_json: Vec<Value> = company
        .iter()
        .map(|r| {
            let (s, h) = sentence(r, &sso_name, domain.as_deref());
            json!({ "k": r.key, "short": short(r.key), "s": s, "h": h, "mode": r.mode, "value": r.value })
        })
        .collect();

    // People and repositories that can move.
    let people = sqlx::query(
        "select m.workspace_id, u.id, coalesce(nullif(u.display_name, ''), u.email) as name, m.role,
                (select g.name from group_members gm join groups g on g.id = gm.group_id
                  where gm.user_id = u.id and g.workspace_id = m.workspace_id order by gm.added_at limit 1) as grp,
                (select count(*) from runs r where r.workspace_id = m.workspace_id and r.user_id = u.id
                    and r.status in ('running', 'paused') and r.parent_run_id is null) as running
           from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = any($1) and m.status = 'active'
          order by lower(coalesce(nullif(u.display_name, ''), u.email)) limit 500",
    )
    .bind(&ids)
    .fetch_all(db)
    .await?;
    let people: Vec<Value> = people
        .iter()
        .map(|r| {
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?,
                "n": r.try_get::<String, _>("name")?,
                "ws": r.try_get::<Uuid, _>("workspace_id")?,
                "g": r.try_get::<Option<String>, _>("grp")?.unwrap_or_else(|| "No group".into()),
                "running": r.try_get::<i64, _>("running")?,
                "owner": r.try_get::<String, _>("role")? == "owner",
            }))
        })
        .collect::<AppResult<_>>()?;
    let repos = sqlx::query(
        "select wr.workspace_id, lower(wr.repo) as repo,
                coalesce((select array_agg(g.name order by lower(g.name)) from group_repos gr join groups g on g.id = gr.group_id
                           where g.workspace_id = wr.workspace_id and lower(gr.repo) = lower(wr.repo)), '{}') as groups,
                (select count(*) from runs r join conversations c on c.id = r.conversation_id
                  where r.workspace_id = wr.workspace_id and lower(c.repo) = lower(wr.repo)
                    and r.status in ('running', 'paused') and r.parent_run_id is null) as running,
                e.status as env_status, e.lang, e.services, e.image,
                (select count(*) from secrets s where s.workspace_id = wr.workspace_id and s.scope = 'repos' and lower(wr.repo) = any(s.scope_list)) as secrets
           from workspace_repos wr
           left join environments e on e.workspace_id = wr.workspace_id and e.repo = lower(wr.repo)
          where wr.workspace_id = any($1) order by lower(wr.repo) limit 500",
    )
    .bind(&ids)
    .fetch_all(db)
    .await?;
    let repos: Vec<Value> = repos
        .iter()
        .map(|r| {
            let status: Option<String> = r.try_get("env_status")?;
            let lang: Option<String> = r.try_get("lang")?;
            let services: Option<Vec<String>> = r.try_get("services")?;
            let image: Option<String> = r.try_get("image")?;
            let env = match status.as_deref() {
                None | Some("none") => "Not set up yet".to_owned(),
                _ => {
                    let mut parts: Vec<String> = lang.iter().map(|l| capital(l)).collect();
                    let svc = services.unwrap_or_default();
                    if !svc.is_empty() {
                        parts.push(svc.join(" + "));
                    }
                    if image.as_deref() == Some("slim") {
                        parts.push("slim image".into());
                    }
                    if parts.is_empty() { "Standard image".to_owned() } else { parts.join(", ") }
                }
            };
            let gs: Vec<String> = r.try_get("groups")?;
            Ok(json!({
                "n": r.try_get::<String, _>("repo")?,
                "ws": r.try_get::<Uuid, _>("workspace_id")?,
                "g": if gs.is_empty() { vec!["No group".to_owned()] } else { gs },
                "running": r.try_get::<i64, _>("running")?,
                "env": env,
                "secrets": r.try_get::<i64, _>("secrets")?,
            }))
        })
        .collect::<AppResult<_>>()?;

    let ent_row = sqlx::query("select share_hours, po_number, billing_name, billing_email from enterprises where id = $1").bind(e.id).fetch_one(db).await?;
    let current_billing: Option<String> = rows.iter().find(|r| r.try_get::<Uuid, _>("id").ok() == Some(e.member.workspace_id)).and_then(|r| r.try_get("billing_email").ok().flatten());
    let moves = moves_json(db, e.id, 20).await?;
    Ok(Json(json!({
        "enterprise": { "id": e.id, "name": e.name },
        "workspaces": list,
        "rules": rules_json,
        "people": people,
        "repos": repos,
        "groupRepos": group_repos,
        "moves": moves,
        "share": ent_row.try_get::<bool, _>("share_hours")?,
        "po": ent_row.try_get::<Option<String>, _>("po_number")?,
        "billedTo": {
            "name": ent_row.try_get::<Option<String>, _>("billing_name")?.unwrap_or_else(|| e.name.clone()),
            "email": ent_row.try_get::<Option<String>, _>("billing_email")?.or(current_billing),
        },
        "rates": { "seat": super::billing::SEAT_MONTHLY, "pool": super::billing::HOURS_PER_SEAT, "extra": super::billing::EXTRA_PER_HOUR },
        "syncedAt": Utc::now(),
    })))
}

// ---------------------------------------------------------------------------
// Company rule modes and values
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct RuleBody {
    mode: Option<String>,
    value: Option<Value>,
}

/// A company value must be one a workspace could hold.
fn check_value(k: &str, v: &Value) -> Result<(), String> {
    match k {
        "signin" => (v.as_str() == Some("sso") || v.as_str() == Some("any")).then_some(()).ok_or("Pick sso or any.".into()),
        "audit" | "secrets" => Err(format!("{} is set by the server for every workspace.", short(k))),
        "review" => v.as_str().filter(|s| REVIEW.contains(s)).map(|_| ()).ok_or("Pick one of the choices.".into()),
        _ => {
            let rule = ws_rule(k).ok_or("no such rule")?;
            let pol = Policy { version: 0, ws: Map::new(), ws_set: HashSet::new(), review: BTreeMap::new(), groups: vec![] };
            policy::validate(&pol, &Map::new(), &Change { scope: "ws".into(), rule: rule.into(), repo: None, value: v.clone() })
        }
    }
}

/// PATCH /enterprise/policies/{key} {mode?, value?}: what workspaces may do
/// with a company rule, or its value.
pub async fn set_rule(State(state): State<AppState>, headers: HeaderMap, Path(key): Path<String>, Json(b): Json<RuleBody>) -> AppResult<Json<Value>> {
    let e = ent(&state, &headers).await?;
    let k = KEYS.iter().copied().find(|x| *x == key).ok_or_else(|| AppError::NotFound("no such company rule".into()))?;
    if let Some(m) = &b.mode {
        if !["locked", "tighten", "free"].contains(&m.as_str()) {
            return Err(AppError::BadRequest("Pick Locked, May only tighten or May change.".into()));
        }
        if ["audit", "secrets"].contains(&k) && m != "locked" {
            return Err(AppError::BadRequest(format!("{} stays locked for every workspace.", short(k))));
        }
    }
    if let Some(v) = &b.value {
        check_value(k, v).map_err(AppError::BadRequest)?;
    }
    let before = rules(&state.db, e.id).await?.into_iter().find(|r| r.key == k).expect("every key has a rule");
    let mode = b.mode.clone().unwrap_or_else(|| before.mode.clone());
    let value = b.value.clone().or_else(|| (before.value != builtin(k)).then(|| before.value.clone()));
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "insert into enterprise_policies (enterprise_id, rule, value, mode, updated_by) values ($1, $2, $3, $4, $5)
         on conflict (enterprise_id, rule) do update set value = excluded.value, mode = excluded.mode, updated_by = excluded.updated_by, updated_at = now()",
    )
    .bind(e.id)
    .bind(k)
    .bind(&value)
    .bind(&mode)
    .bind(e.user)
    .execute(&mut *tx)
    .await?;
    audit::write(
        &mut *tx,
        Audit::person(e.user, "enterprise.rule_changed")
            .workspace(e.member.workspace_id)
            .target_named("policy", &format!("{} · {}", e.name, short(k)))
            .before(json!({ "mode": before.mode, "value": before.value }))
            .after(json!({ "mode": mode, "value": value.clone().unwrap_or_else(|| builtin(k)) }))
            .req(&headers),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "k": k, "mode": mode, "value": value.unwrap_or_else(|| builtin(k)), "before": { "mode": before.mode, "value": before.value } })))
}

// ---------------------------------------------------------------------------
// Drift: back to the baseline, and undo
// ---------------------------------------------------------------------------

/// Writes one workspace rule (or a repository's review) for new tasks and
/// writes the audit row, as the policy page's own save does.
#[allow(clippy::too_many_arguments)]
async fn write_rule(tx: &mut Transaction<'_, Postgres>, ws: Uuid, scope: &str, rule: &str, value: &Value, before: &Value, scope_name: &str, version: i32, by: Uuid, reason: &str, headers: &HeaderMap) -> AppResult<()> {
    sqlx::query(
        "insert into policies (workspace_id, scope, rule, value, updated_by) values ($1, $2, $3, $4, $5)
         on conflict (workspace_id, scope, rule) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()",
    )
    .bind(ws)
    .bind(scope)
    .bind(rule)
    .bind(value)
    .bind(by)
    .execute(&mut **tx)
    .await?;
    audit::write(
        &mut **tx,
        Audit::person(by, "policy.changed")
            .workspace(ws)
            .target_named("policy", &format!("{scope_name} · {rule}"))
            .before(json!({ "value": before }))
            .after(json!({ "value": value, "rule": rule, "scope": scope, "scopeName": scope_name, "version": version }))
            .reason(Some(reason))
            .req(headers),
    )
    .await
}

/// Sets a company rule's workspace value: `to` is a whole value (for review,
/// {repo: level} for the repositories it covers). Gives back what was there.
async fn apply(tx: &mut Transaction<'_, Postgres>, pol: &Policy, ws: Uuid, k: &str, to: &Value, by: Uuid, reason: &str, headers: &HeaderMap) -> AppResult<Value> {
    let version: i32 = sqlx::query_scalar("select policy_version from workspaces where id = $1 for update").bind(ws).fetch_one(&mut **tx).await?;
    let version = version + 1;
    let prev = if k == "review" {
        let map = to.as_object().ok_or_else(|| AppError::BadRequest("Send each repository's review.".into()))?;
        let mut prev = Map::new();
        for (repo, level) in map {
            let repo = repo.to_ascii_lowercase();
            let lv = level.as_str().filter(|l| REVIEW.contains(l)).ok_or_else(|| AppError::BadRequest("Pick one of the choices.".into()))?;
            let Some(old) = pol.review.get(&repo) else { continue };
            prev.insert(repo.clone(), json!(old));
            write_rule(tx, ws, &format!("r:{repo}"), "review", &json!(lv), &json!(old), &repo, version, by, reason, headers).await?;
        }
        Value::Object(prev)
    } else {
        let rule = ws_rule(k).ok_or_else(|| AppError::BadRequest(format!("{} can't be set from here.", short(k))))?;
        policy::validate(pol, &pol.ws, &Change { scope: "ws".into(), rule: rule.into(), repo: None, value: to.clone() }).map_err(AppError::BadRequest)?;
        let old = pol.ws.get(rule).cloned().unwrap_or(Value::Null);
        write_rule(tx, ws, "ws", rule, to, &old, "Whole workspace", version, by, reason, headers).await?;
        old
    };
    sqlx::query("update workspaces set policy_version = $2, updated_at = now() where id = $1").bind(ws).bind(version).execute(&mut **tx).await?;
    Ok(prev)
}

/// The value that brings a looser workspace rule back to the company's,
/// keeping what the workspace made stricter.
fn baseline(k: &str, company: &Value, live_v: &Value) -> Option<Value> {
    match k {
        "protected" => {
            let mut l = policy::strs(Some(live_v));
            for b in policy::strs(Some(company)) {
                if !l.contains(&b) {
                    l.push(b);
                }
            }
            Some(json!(l))
        }
        "network" => {
            let c = policy::strs(Some(company));
            Some(json!(policy::strs(Some(live_v)).into_iter().filter(|h| c.contains(h)).collect::<Vec<_>>()))
        }
        "review" => {
            let c = company.as_str().unwrap_or("one");
            let map: Map<String, Value> = live_v
                .as_object()
                .map(|m| m.iter().filter(|(_, v)| v.as_str().map(|s| pos(&REVIEW, s) > pos(&REVIEW, c)).unwrap_or(false)).map(|(r, _)| (r.clone(), json!(c))).collect())
                .unwrap_or_default();
            Some(Value::Object(map))
        }
        "time" | "parallel" | "keys" | "share" => Some(company.clone()),
        _ => None,
    }
}

#[derive(Deserialize)]
pub struct Pick {
    ws: Uuid,
    rule: String,
    #[serde(default)]
    value: Value,
}

#[derive(Deserialize)]
pub struct ResetBody {
    /// The rules to bring back; none means every looser rule everywhere.
    #[serde(default)]
    items: Option<Vec<Pick>>,
}

/// Tells a workspace's admins (but the person who did it) in the inbox and by email.
async fn tell_admins(state: &AppState, ws: Uuid, by: Uuid, subject: &str, body: &str) {
    let rows = match sqlx::query(
        "select u.id, u.email from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and m.status = 'active' and m.role in ('owner', 'admin') and m.user_id <> $2",
    )
    .bind(ws)
    .bind(by)
    .fetch_all(&state.db)
    .await
    {
        Ok(r) => r,
        Err(err) => return tracing::warn!("finding admins to tell failed: {err}"),
    };
    let link = format!("{}/admin/policies", state.config.web_origin);
    for r in rows {
        let (Ok(id), Ok(email)) = (r.try_get::<Uuid, _>("id"), r.try_get::<String, _>("email")) else { continue };
        let _ = super::board::notify(state, ws, id, "alert", None, Some(by), body, json!([{ "label": "See policies", "say": null, "to": "/admin/policies" }])).await;
        let _ = state.mailer.send(&state.db, crate::email::simple("enterprise_rule", &email, subject.to_owned(), &[body.to_owned()], ("See policies", &link), Some(ws))).await;
    }
}

/// POST /enterprise/drift/reset {items?}: brings looser rules back to the
/// company baseline. Gives back what each was, for Undo.
pub async fn reset(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<ResetBody>) -> AppResult<Json<Value>> {
    let e = ent(&state, &headers).await?;
    let wss = workspaces(&state.db, e.id).await?;
    let lives = load_live(&state.db, &wss).await?;
    let company = rules(&state.db, e.id).await?;
    let wanted: Option<HashSet<(Uuid, String)>> = b.items.map(|xs| xs.into_iter().map(|p| (p.ws, p.rule)).collect());
    let mut undo = Vec::new();
    let mut told: Vec<(Uuid, Vec<&'static str>)> = Vec::new();
    let mut tx = state.db.begin().await?;
    for lv in &lives {
        let mut fixed = Vec::new();
        for c in &company {
            if let Some(w) = &wanted {
                if !w.contains(&(lv.id, c.key.to_owned())) {
                    continue;
                }
            }
            let lval = live(c.key, &lv.pol, lv.sso);
            if raw_dir(c.key, &c.value, &lval) != Some(Dir::Up) || (wanted.is_none() && c.mode == "free") {
                continue;
            }
            let Some(to) = baseline(c.key, &c.value, &lval) else {
                if wanted.is_some() {
                    return Err(AppError::BadRequest(format!("{} in {} can only be changed there.", short(c.key), lv.name)));
                }
                continue;
            };
            let prev = apply(&mut tx, &lv.pol, lv.id, c.key, &to, e.user, &format!("Brought back to the {} baseline", e.name), &headers).await?;
            undo.push(json!({ "ws": lv.id, "rule": c.key, "value": prev }));
            fixed.push(c.key);
        }
        if !fixed.is_empty() {
            told.push((lv.id, fixed));
        }
    }
    tx.commit().await?;
    perm::changed();
    for (ws, keys) in told {
        let name = lives.iter().find(|l| l.id == ws).map(|l| l.name.as_str()).unwrap_or("");
        let what = list_words(&keys.iter().map(|k| short(k).to_lowercase()).collect::<Vec<_>>());
        let body = format!("{} brought {what} in {name} back to the {} baseline. New tasks follow it now.", capital(&what), e.name);
        tell_admins(&state, ws, e.user, &format!("{} in {name} is back on the company baseline", capital(&what)), &body).await;
    }
    Ok(Json(json!({ "undo": undo })))
}

/// POST /enterprise/drift/restore {items: [{ws, rule, value}]}: Undo of a
/// reset, putting back what each rule was.
pub async fn restore(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<ResetBody>) -> AppResult<Json<Value>> {
    let e = ent(&state, &headers).await?;
    let items = b.items.unwrap_or_default();
    let wss = workspaces(&state.db, e.id).await?;
    let mut tx = state.db.begin().await?;
    for p in &items {
        let name = wss.iter().find(|w| w.0 == p.ws).map(|w| w.1.clone()).ok_or_else(|| AppError::NotFound("that workspace isn't in the company account".into()))?;
        let k = KEYS.iter().copied().find(|k| *k == p.rule).ok_or_else(|| AppError::BadRequest("no such company rule".into()))?;
        let pol = policy::load(&state.db, p.ws).await?;
        apply(&mut tx, &pol, p.ws, k, &p.value, e.user, &format!("Undo of bringing {} in {name} back to the baseline", short(k).to_lowercase()), &headers).await?;
    }
    tx.commit().await?;
    perm::changed();
    Ok(Json(json!({ "restored": items.len() })))
}

// ---------------------------------------------------------------------------
// Moves
// ---------------------------------------------------------------------------

async fn moves_json(db: &PgPool, ent: Uuid, limit: i64) -> AppResult<Vec<Value>> {
    let rows = sqlx::query(
        "select m.id, m.kind, m.label, m.state, m.run_at, m.done_at, m.created_at, m.error, m.undo_of,
                f.name as from_name, t.name as to_name, coalesce(nullif(u.display_name, ''), u.email) as by
           from enterprise_moves m join workspaces f on f.id = m.from_ws join workspaces t on t.id = m.to_ws
           left join users u on u.id = m.moved_by
          where m.enterprise_id = $1 order by m.created_at desc limit $2",
    )
    .bind(ent)
    .bind(limit)
    .fetch_all(db)
    .await?;
    rows.iter()
        .map(|r| {
            let state: String = r.try_get("state")?;
            let at: DateTime<Utc> = r.try_get::<Option<DateTime<Utc>>, _>("done_at")?.unwrap_or(r.try_get("run_at")?);
            let when = if state == "waiting" {
                if at > Utc::now() { format!("on {}", day(at)) } else { "waiting for running tasks".into() }
            } else if Utc::now() - at < chrono::Duration::minutes(1) {
                "now".into()
            } else {
                at.format("%b %-d").to_string()
            };
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?,
                "kind": r.try_get::<String, _>("kind")?,
                "n": r.try_get::<String, _>("label")?,
                "from": r.try_get::<String, _>("from_name")?,
                "to": r.try_get::<String, _>("to_name")?,
                "by": r.try_get::<Option<String>, _>("by")?.unwrap_or_default(),
                "when": when,
                "state": state,
                "error": r.try_get::<Option<String>, _>("error")?,
            }))
        })
        .collect()
}

pub async fn list_moves(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    let e = ent(&state, &headers).await?;
    Ok(Json(json!({ "moves": moves_json(&state.db, e.id, 50).await? })))
}

#[derive(Deserialize)]
pub struct MoveBody {
    kind: String,
    /// The person's id, or the repository (owner/name).
    id: String,
    from: Uuid,
    to: Uuid,
    /// A group id in the destination, or "all" (repositories only).
    #[serde(default)]
    group: Option<String>,
    /// "now" (after running tasks finish) or "next_bill" (the 1st).
    #[serde(default)]
    when: Option<String>,
}

/// POST /enterprise/moves: moves a person or a repository between two
/// workspaces of the company account, now or with the next bill.
pub async fn create_move(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<MoveBody>) -> AppResult<Json<Value>> {
    let e = ent(&state, &headers).await?;
    let wss = workspaces(&state.db, e.id).await?;
    if b.from == b.to {
        return Err(AppError::BadRequest("Pick another workspace to move to.".into()));
    }
    for w in [b.from, b.to] {
        if !wss.iter().any(|x| x.0 == w) {
            return Err(AppError::NotFound("that workspace isn't in the company account".into()));
        }
    }
    let (to_groups, all) = match b.group.as_deref() {
        None | Some("") => (vec![], false),
        Some("all") => (sqlx::query_scalar::<_, Uuid>("select id from groups where workspace_id = $1").bind(b.to).fetch_all(&state.db).await?, true),
        Some(g) => {
            let gid: Uuid = g.parse().map_err(|_| AppError::BadRequest("no such group".into()))?;
            let ok: bool = sqlx::query_scalar("select exists(select 1 from groups where id = $1 and workspace_id = $2)").bind(gid).bind(b.to).fetch_one(&state.db).await?;
            if !ok {
                return Err(AppError::BadRequest("That group isn't in the workspace you're moving to.".into()));
            }
            (vec![gid], false)
        }
    };
    let run_at: DateTime<Utc> = match b.when.as_deref() {
        Some("next_bill") => sqlx::query_scalar("select date_trunc('month', now()) + interval '1 month'").fetch_one(&state.db).await?,
        _ => Utc::now(),
    };
    let (user, repo, label, from_groups, from_role) = match b.kind.as_str() {
        "person" => {
            let uid: Uuid = b.id.parse().map_err(|_| AppError::BadRequest("no such person".into()))?;
            let r = sqlx::query(
                "select m.role, coalesce(nullif(u.display_name, ''), u.email) as name,
                        coalesce((select array_agg(gm.group_id) from group_members gm join groups g on g.id = gm.group_id where gm.user_id = u.id and g.workspace_id = m.workspace_id), '{}') as groups
                   from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.user_id = $2 and m.status = 'active'",
            )
            .bind(b.from)
            .bind(uid)
            .fetch_optional(&state.db)
            .await?
            .ok_or_else(|| AppError::NotFound("that person isn't in the workspace".into()))?;
            let role: String = r.try_get("role")?;
            if role == "owner" {
                return Err(AppError::BadRequest("They own that workspace. Transfer its ownership first.".into()));
            }
            (Some(uid), None, r.try_get::<String, _>("name")?, r.try_get::<Vec<Uuid>, _>("groups")?, Some(role))
        }
        "repo" => {
            let repo = b.id.trim().to_ascii_lowercase();
            let ok: bool = sqlx::query_scalar("select exists(select 1 from workspace_repos where workspace_id = $1 and lower(repo) = $2)").bind(b.from).bind(&repo).fetch_one(&state.db).await?;
            if !ok {
                return Err(AppError::NotFound("that repository isn't connected to the workspace".into()));
            }
            let taken: bool = sqlx::query_scalar("select exists(select 1 from workspace_repos where workspace_id = $1 and lower(repo) = $2)").bind(b.to).bind(&repo).fetch_one(&state.db).await?;
            if taken {
                return Err(AppError::Conflict("That workspace already has this repository.".into()));
            }
            let groups: Vec<Uuid> = sqlx::query_scalar("select gr.group_id from group_repos gr join groups g on g.id = gr.group_id where g.workspace_id = $1 and lower(gr.repo) = $2")
                .bind(b.from)
                .bind(&repo)
                .fetch_all(&state.db)
                .await?;
            (None, Some(repo.clone()), repo, groups, None)
        }
        _ => return Err(AppError::BadRequest("Move a person or a repository.".into())),
    };
    let id = Uuid::now_v7();
    sqlx::query(
        "insert into enterprise_moves (id, enterprise_id, kind, user_id, repo, label, from_ws, to_ws, to_groups, all_groups, from_groups, from_role, run_at, moved_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
    )
    .bind(id)
    .bind(e.id)
    .bind(&b.kind)
    .bind(user)
    .bind(&repo)
    .bind(&label)
    .bind(b.from)
    .bind(b.to)
    .bind(&to_groups)
    .bind(all)
    .bind(&from_groups)
    .bind(&from_role)
    .bind(run_at)
    .bind(e.user)
    .execute(&state.db)
    .await?;
    let done = if run_at <= Utc::now() { run_move(&state, id).await? } else { false };
    let waiting = if done { 0 } else { running(&state.db, b.from, user, repo.as_deref()).await? };
    Ok(Json(json!({ "id": id, "state": if done { "done" } else { "waiting" }, "running": waiting, "runAt": run_at })))
}

/// POST /enterprise/moves/{id}/undo: moves it back where it was, with the
/// groups and role it had there.
pub async fn undo_move(State(state): State<AppState>, headers: HeaderMap, Path(mid): Path<Uuid>) -> AppResult<Json<Value>> {
    let e = ent(&state, &headers).await?;
    let mut tx = state.db.begin().await?;
    let r = sqlx::query("select * from enterprise_moves where id = $1 and enterprise_id = $2 for update")
        .bind(mid)
        .bind(e.id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::NotFound("no such move".into()))?;
    let state_now: String = r.try_get("state")?;
    if state_now == "waiting" {
        // Not moved yet: calling it off is the undo.
        sqlx::query("update enterprise_moves set state = 'undone', done_at = now() where id = $1").bind(mid).execute(&mut *tx).await?;
        tx.commit().await?;
        return Ok(Json(json!({ "id": mid, "state": "undone" })));
    }
    if state_now != "done" {
        return Err(AppError::Conflict("That move can't be undone.".into()));
    }
    let id = Uuid::now_v7();
    sqlx::query(
        "insert into enterprise_moves (id, enterprise_id, kind, user_id, repo, label, from_ws, to_ws, to_groups, all_groups, from_groups, from_role, run_at, moved_by, undo_of)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, $10, $11, now(), $12, $13)",
    )
    .bind(id)
    .bind(e.id)
    .bind(r.try_get::<String, _>("kind")?)
    .bind(r.try_get::<Option<Uuid>, _>("user_id")?)
    .bind(r.try_get::<Option<String>, _>("repo")?)
    .bind(r.try_get::<String, _>("label")?)
    .bind(r.try_get::<Uuid, _>("to_ws")?)
    .bind(r.try_get::<Uuid, _>("from_ws")?)
    .bind(r.try_get::<Vec<Uuid>, _>("from_groups")?)
    .bind(r.try_get::<Vec<Uuid>, _>("to_groups")?)
    .bind(r.try_get::<Option<String>, _>("from_role")?)
    .bind(e.user)
    .bind(mid)
    .execute(&mut *tx)
    .await?;
    sqlx::query("update enterprise_moves set state = 'undone' where id = $1").bind(mid).execute(&mut *tx).await?;
    tx.commit().await?;
    let done = run_move(&state, id).await?;
    Ok(Json(json!({ "id": id, "state": if done { "done" } else { "waiting" } })))
}

/// Tasks still running that a move waits for.
async fn running(db: &PgPool, ws: Uuid, user: Option<Uuid>, repo: Option<&str>) -> AppResult<i64> {
    Ok(match (user, repo) {
        (Some(u), _) => {
            sqlx::query_scalar("select count(*) from runs where workspace_id = $1 and user_id = $2 and status in ('running', 'paused') and parent_run_id is null")
                .bind(ws)
                .bind(u)
                .fetch_one(db)
                .await?
        }
        (None, Some(r)) => {
            sqlx::query_scalar(
                "select count(*) from runs x join conversations c on c.id = x.conversation_id
                  where x.workspace_id = $1 and lower(c.repo) = $2 and x.status in ('running', 'paused') and x.parent_run_id is null",
            )
            .bind(ws)
            .bind(r)
            .fetch_one(db)
            .await?
        }
        _ => 0,
    })
}

/// Does a due move if nothing it touches is running. True when it moved.
pub async fn run_move(state: &AppState, id: Uuid) -> AppResult<bool> {
    let mut tx = state.db.begin().await?;
    let Some(r) = sqlx::query("select * from enterprise_moves where id = $1 and state = 'waiting' and run_at <= now() for update skip locked").bind(id).fetch_optional(&mut *tx).await? else {
        return Ok(false);
    };
    let kind: String = r.try_get("kind")?;
    let from: Uuid = r.try_get("from_ws")?;
    let to: Uuid = r.try_get("to_ws")?;
    let user: Option<Uuid> = r.try_get("user_id")?;
    let repo: Option<String> = r.try_get("repo")?;
    let label: String = r.try_get("label")?;
    let to_groups: Vec<Uuid> = r.try_get("to_groups")?;
    let by: Option<Uuid> = r.try_get("moved_by")?;
    if running(&state.db, from, user, repo.as_deref()).await? > 0 {
        return Ok(false);
    }
    let result: AppResult<()> = async {
        if kind == "person" {
            let uid = user.ok_or_else(|| AppError::Internal("person move without a person".into()))?;
            let role: Option<String> = sqlx::query_scalar("select role from workspace_members where workspace_id = $1 and user_id = $2 and status = 'active'").bind(from).bind(uid).fetch_optional(&mut *tx).await?;
            let Some(role) = role else { return Err(AppError::Conflict("They're no longer in that workspace.".into())) };
            if role == "owner" {
                return Err(AppError::Conflict("They own that workspace now.".into()));
            }
            // An undo puts back the role they had; a move makes them a member.
            let new_role = if r.try_get::<Option<Uuid>, _>("undo_of")?.is_some() { r.try_get::<Option<String>, _>("from_role")?.unwrap_or_else(|| "member".into()) } else { "member".into() };
            let new_role = if new_role == "owner" { "admin".to_owned() } else { new_role };
            sqlx::query(
                "insert into workspace_members (workspace_id, user_id, role, status, invited_by) values ($1, $2, $3, 'active', $4)
                 on conflict (workspace_id, user_id) do update set
                   role = case when workspace_members.status = 'active' then workspace_members.role else excluded.role end,
                   status = 'active', status_changed_at = now()",
            )
            .bind(to)
            .bind(uid)
            .bind(&new_role)
            .bind(by)
            .execute(&mut *tx)
            .await?;
            sqlx::query("update workspace_members set status = 'removed', status_changed_at = now() where workspace_id = $1 and user_id = $2").bind(from).bind(uid).execute(&mut *tx).await?;
            sqlx::query("delete from group_members gm using groups g where g.id = gm.group_id and g.workspace_id = $1 and gm.user_id = $2").bind(from).bind(uid).execute(&mut *tx).await?;
            sqlx::query("insert into group_members (group_id, user_id) select g, $2 from unnest($1::uuid[]) g on conflict do nothing").bind(&to_groups).bind(uid).execute(&mut *tx).await?;
        } else {
            let repo = repo.clone().ok_or_else(|| AppError::Internal("repository move without a repository".into()))?;
            let moved = sqlx::query("update workspace_repos set workspace_id = $2, connected_at = now() where workspace_id = $1 and lower(repo) = $3").bind(from).bind(to).bind(&repo).execute(&mut *tx).await?;
            if moved.rows_affected() == 0 {
                return Err(AppError::Conflict("It's no longer connected to that workspace.".into()));
            }
            sqlx::query("delete from group_repos gr using groups g where g.id = gr.group_id and g.workspace_id = $1 and lower(gr.repo) = $2").bind(from).bind(&repo).execute(&mut *tx).await?;
            sqlx::query("insert into group_repos (group_id, repo) select g, $2 from unnest($1::uuid[]) g on conflict do nothing").bind(&to_groups).bind(&repo).execute(&mut *tx).await?;
            // Its review rule, environment and its own sealed secrets go with it.
            sqlx::query("delete from policies where workspace_id = $1 and scope = $2").bind(from).bind(format!("r:{repo}")).execute(&mut *tx).await?;
            sqlx::query("delete from environments where workspace_id = $1 and repo = $2").bind(to).bind(&repo).execute(&mut *tx).await?;
            sqlx::query("update environments set workspace_id = $2 where workspace_id = $1 and repo = $3").bind(from).bind(to).bind(&repo).execute(&mut *tx).await?;
            sqlx::query(
                "update secrets s set workspace_id = $2 where s.workspace_id = $1 and s.scope = 'repos' and s.scope_list = array[$3]::text[]
                   and not exists (select 1 from secrets d where d.workspace_id = $2 and d.name = s.name)",
            )
            .bind(from)
            .bind(to)
            .bind(&repo)
            .execute(&mut *tx)
            .await?;
            // Its project too; the one listed there before gives way.
            sqlx::query("delete from projects where workspace_id = $1 and repo = $2 and exists (select 1 from projects where workspace_id = $3 and repo = $2)").bind(to).bind(&repo).bind(from).execute(&mut *tx).await?;
            // Another workspace's shared secrets were not chosen for its site.
            sqlx::query("delete from project_shared_secrets l using projects p where p.id = l.project_id and p.workspace_id = $1 and p.repo = $2").bind(from).bind(&repo).execute(&mut *tx).await?;
            sqlx::query("with p as (update projects set workspace_id = $2 where workspace_id = $1 and repo = $3 returning id) update project_secrets s set workspace_id = $2 from p where s.project_id = p.id").bind(from).bind(to).bind(&repo).execute(&mut *tx).await?;
            sqlx::query("update workspaces set policy_version = policy_version + 1 where id = any($1)").bind(vec![from, to]).execute(&mut *tx).await?;
        }
        let names: Vec<(Uuid, String)> = sqlx::query("select id, name from workspaces where id = any($1)")
            .bind(vec![from, to])
            .fetch_all(&mut *tx)
            .await?
            .iter()
            .map(|x| Ok((x.try_get("id")?, x.try_get("name")?)))
            .collect::<AppResult<_>>()?;
        let nm = |w: Uuid| names.iter().find(|x| x.0 == w).map(|x| x.1.clone()).unwrap_or_default();
        for w in [from, to] {
            let a = match by {
                Some(u) => Audit::person(u, "enterprise.moved"),
                None => Audit::system("enterprise.moved"),
            };
            audit::write(
                &mut *tx,
                a.workspace(w).target_named(if kind == "person" { "member" } else { "repo" }, &label).after(json!({ "kind": kind, "from": nm(from), "to": nm(to), "move": id })),
            )
            .await?;
        }
        Ok(())
    }
    .await;
    match result {
        Ok(()) => {
            sqlx::query("update enterprise_moves set state = 'done', done_at = now() where id = $1").bind(id).execute(&mut *tx).await?;
            tx.commit().await?;
            perm::changed();
            Ok(true)
        }
        Err(err) => {
            drop(tx);
            let msg = match &err {
                AppError::Conflict(m) | AppError::BadRequest(m) => m.clone(),
                _ => "The move couldn't finish.".into(),
            };
            sqlx::query("update enterprise_moves set state = 'failed', error = $2, done_at = now() where id = $1").bind(id).bind(&msg).execute(&state.db).await?;
            Err(err)
        }
    }
}

/// Every 30 seconds: the moves whose time has come, once nothing they touch runs.
pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(30));
        loop {
            tick.tick().await;
            let due: Vec<Uuid> = match sqlx::query_scalar("select id from enterprise_moves where state = 'waiting' and run_at <= now() order by run_at limit 50").fetch_all(&state.db).await {
                Ok(d) => d,
                Err(err) => {
                    tracing::warn!("listing due moves failed: {err}");
                    continue;
                }
            };
            for id in due {
                if let Err(err) = run_move(&state, id).await {
                    tracing::warn!(%id, "a move failed: {err}");
                }
            }
        }
    });
}

// ---------------------------------------------------------------------------
// The combined bill
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BillingBody {
    share_hours: Option<bool>,
    po: Option<String>,
    billing_name: Option<String>,
    billing_email: Option<String>,
}

/// PATCH /enterprise/billing: sharing unused hours, the purchase order and
/// who the bill goes to.
pub async fn set_billing(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<BillingBody>) -> AppResult<Json<Value>> {
    let e = ent(&state, &headers).await?;
    if let Some(po) = &b.po {
        let po = po.trim();
        if po.is_empty() || po.len() > 24 || !po.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err(AppError::BadRequest("Use letters, numbers and dashes, up to 24 characters.".into()));
        }
    }
    if let Some(m) = &b.billing_email {
        if !super::workspaces::valid_email(m.trim()) {
            return Err(AppError::BadRequest("Enter an email address.".into()));
        }
    }
    let before = sqlx::query("select share_hours, po_number, billing_name, billing_email from enterprises where id = $1").bind(e.id).fetch_one(&state.db).await?;
    let before = json!({
        "shareHours": before.try_get::<bool, _>("share_hours")?,
        "po": before.try_get::<Option<String>, _>("po_number")?,
        "billingName": before.try_get::<Option<String>, _>("billing_name")?,
        "billingEmail": before.try_get::<Option<String>, _>("billing_email")?,
    });
    let mut tx = state.db.begin().await?;
    sqlx::query(
        "update enterprises set share_hours = coalesce($2, share_hours), po_number = coalesce($3, po_number),
                billing_name = coalesce($4, billing_name), billing_email = coalesce($5, billing_email), updated_at = now() where id = $1",
    )
    .bind(e.id)
    .bind(b.share_hours)
    .bind(b.po.as_deref().map(str::trim))
    .bind(b.billing_name.as_deref().map(str::trim).filter(|s| !s.is_empty()))
    .bind(b.billing_email.as_deref().map(str::trim))
    .execute(&mut *tx)
    .await?;
    audit::write(
        &mut *tx,
        Audit::person(e.user, "enterprise.billing_changed")
            .workspace(e.member.workspace_id)
            .target("enterprise", e.id, Some(&e.name))
            .before(before)
            .after(json!({ "shareHours": b.share_hours, "po": b.po, "billingName": b.billing_name, "billingEmail": b.billing_email }))
            .req(&headers),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WsBody {
    cost_center: String,
}

/// PATCH /enterprise/workspaces/{id} {costCenter}: the cost center printed
/// on the workspace's line of the bill.
pub async fn set_workspace(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<WsBody>) -> AppResult<Json<Value>> {
    let e = ent(&state, &headers).await?;
    let cc = b.cost_center.trim();
    if cc.chars().count() > 32 {
        return Err(AppError::BadRequest("Keep it under 32 characters.".into()));
    }
    let mut tx = state.db.begin().await?;
    let before: Option<Option<String>> = sqlx::query_scalar("select cost_center from workspaces where id = $1 and enterprise_id = $2 for update").bind(ws).bind(e.id).fetch_optional(&mut *tx).await?;
    let Some(before) = before else { return Err(AppError::NotFound("that workspace isn't in the company account".into())) };
    sqlx::query("update workspaces set cost_center = $2, updated_at = now() where id = $1").bind(ws).bind((!cc.is_empty()).then_some(cc)).execute(&mut *tx).await?;
    audit::write(&mut *tx, Audit::person(e.user, "enterprise.cost_center").workspace(ws).target("workspace", ws, None).before(json!({ "costCenter": before })).after(json!({ "costCenter": cc })).req(&headers)).await?;
    tx.commit().await?;
    Ok(Json(json!({ "id": ws, "cc": cc })))
}

// ---------------------------------------------------------------------------
// The company audit log: every workspace's events together
// ---------------------------------------------------------------------------

/// GET /enterprise/audit/events: the audit page's events, from every
/// workspace of the company account, newest first, each with its workspace.
pub async fn audit_events(State(state): State<AppState>, headers: HeaderMap, Query(f): Query<audit_read::Filters>) -> AppResult<Json<Value>> {
    let e = ent(&state, &headers).await?;
    let wss = workspaces(&state.db, e.id).await?;
    let b = audit_read::bind(&f, Utc::now())?;
    let limit = f.limit.unwrap_or(60).clamp(1, 500);
    let mut all = Vec::new();
    for (ws, name) in &wss {
        for r in audit_read::query(&state.db, *ws, &b, limit + 1).await? {
            let at: DateTime<Utc> = r.try_get("created_at")?;
            let id: Uuid = r.try_get("id")?;
            let mut ev = audit_read::event_json(&r)?;
            ev["workspace"] = json!({ "id": ws, "name": name });
            all.push((at, id, ev));
        }
    }
    all.sort_by(|a, b| (b.0, b.1).cmp(&(a.0, a.1)));
    // A sign-in shows once, however many workspaces the person is in.
    let mut seen = HashSet::new();
    all.retain(|x| seen.insert(x.1));
    let more = all.len() as i64 > limit;
    all.truncate(limit as usize);
    let next = if more { all.last().map(|x| audit_read::cursor_of(x.0, x.1)) } else { None };
    Ok(Json(json!({ "events": all.into_iter().map(|x| x.2).collect::<Vec<_>>(), "next": next, "from": b.from, "to": b.to })))
}

/// GET /enterprise/audit/events/{eid}: one event of any workspace in the
/// company account.
pub async fn audit_event(State(state): State<AppState>, headers: HeaderMap, Path(eid): Path<Uuid>) -> AppResult<Json<Value>> {
    let e = ent(&state, &headers).await?;
    let ws: Option<Uuid> = sqlx::query_scalar("select a.workspace_id from audit_logs a join workspaces w on w.id = a.workspace_id where a.id = $1 and w.enterprise_id = $2").bind(eid).bind(e.id).fetch_optional(&state.db).await?;
    let ws = ws.ok_or_else(|| AppError::NotFound("no such event in the company account".into()))?;
    Ok(Json(audit_read::one(&state.db, ws, eid).await?))
}

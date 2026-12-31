//! Policies (policies.html → /admin/policies): what agents may do, who may
//! ask them and where their work may land, and the code that enforces it.
//!
//! Three layers combine the same way the page draws them: the workspace
//! sets the ceiling, each group can only narrow it, and an exception
//! loosens one numeric rule for one person, up to the ceiling, until a
//! date. `resolve` is that combination and `evaluate` replays a request
//! through it step by step; the run engine and the API call `admit`,
//! `may_open_pr`, `may_share` and friends, which read the same answer.
//!
//! Policies apply to team workspaces. A personal workspace has one person
//! in it, who decides alone.

use std::collections::{BTreeMap, HashSet};
use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    routing::{delete, get, post},
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sqlx::{PgExecutor, Row};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm::{self, BaseRole, Kind, Member, Perm},
};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/workspaces/{id}/policies", get(show).put(save))
        .route("/workspaces/{id}/policies/effective", get(effective))
        .route("/workspaces/{id}/policies/check", post(check))
        .route("/workspaces/{id}/policies/exceptions", get(list_exceptions).post(add_exception))
        .route("/workspaces/{id}/policies/exceptions/{eid}", delete(end_exception))
        .route("/workspaces/{id}/approvals", get(list_approvals).post(request_approval))
        .route("/approvals/{id}/decide", post(decide_route))
}

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

/// Provider ids the page offers, in its order.
pub const PROVIDERS: [&str; 6] = ["anthropic", "openai", "google", "bedrock", "azure", "vertex"];
/// Install hosts the page offers.
pub const HOSTS: [&str; 6] = ["registry.npmjs.org", "pypi.org", "crates.io", "proxy.golang.org", "repo.maven.apache.org", "github.com"];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Combine {
    /// Only what every layer allows.
    And,
    /// What any group allows (repositories add up).
    Or,
    /// Every layer's list together (protected branches).
    Add,
}

#[derive(Clone, Copy, Debug)]
pub enum RuleKind {
    Set(Combine),
    /// Choices, strictest first.
    Choice(&'static [&'static str]),
    Num { min: i64, max: i64, step: i64 },
    Review,
    Fixed,
}

pub const REVIEW: [&str; 4] = ["two", "lead", "one", "none"];
const WHO: [&str; 3] = ["admin", "lead", "member"];

pub const RULES: [(&str, RuleKind); 14] = [
    ("providers", RuleKind::Set(Combine::And)),
    ("keys", RuleKind::Choice(&["ws", "both"])),
    ("personTasks", RuleKind::Num { min: 1, max: 20, step: 1 }),
    ("groupTasks", RuleKind::Num { min: 1, max: 40, step: 1 }),
    ("taskTime", RuleKind::Num { min: 15, max: 240, step: 15 }),
    ("repos", RuleKind::Set(Combine::Or)),
    ("protected", RuleKind::Set(Combine::Add)),
    ("start", RuleKind::Choice(&WHO)),
    ("prOpen", RuleKind::Choice(&WHO)),
    ("review", RuleKind::Review),
    ("network", RuleKind::Set(Combine::And)),
    ("share", RuleKind::Choice(&["off", "ws", "link"])),
    ("retention", RuleKind::Choice(&["30", "90", "180", "365"])),
    ("secrets", RuleKind::Fixed),
];

pub fn kind_of(rule: &str) -> Option<RuleKind> {
    RULES.iter().find(|(id, _)| *id == rule).map(|(_, k)| *k)
}

fn unit(rule: &str) -> &'static str {
    match rule {
        "taskTime" => "minutes",
        _ => "tasks",
    }
}

/// The page's words for a rule's choices.
fn label(rule: &str, v: &str) -> String {
    match (rule, v) {
        ("start" | "prOpen", "admin") => "Only admins".into(),
        ("start" | "prOpen", "lead") => "Group leads and admins".into(),
        ("start" | "prOpen", "member") => "Members and above".into(),
        ("review", "two") => "two approvals, one from a group lead".into(),
        ("review", "lead") => "an approval from a group lead".into(),
        ("review", "one") => "an approval from a teammate".into(),
        ("review", "none") => "no human review".into(),
        ("keys", "ws") => "workspace keys only".into(),
        ("keys", "both") => "workspace or personal keys".into(),
        _ => v.into(),
    }
}

/// The level a who-may-act choice needs: member 1, lead 2, admin 3.
fn level(choice: &str) -> u8 {
    match choice {
        "admin" => 3,
        "lead" => 2,
        _ => 1,
    }
}

/// The strictest of several choices.
pub fn strictest<'a>(order: &[&str], vals: impl IntoIterator<Item = &'a str>) -> Option<&'a str> {
    vals.into_iter().min_by_key(|v| order.iter().position(|o| o == v).unwrap_or(usize::MAX))
}

/// Whether `branch` matches `pattern` (a name, or a prefix ending in `*`).
pub fn glob(pattern: &str, branch: &str) -> bool {
    match pattern.strip_suffix('*') {
        Some(prefix) => branch.starts_with(prefix),
        None => pattern == branch,
    }
}

/// The work branches agents use; protecting them would stop every task.
fn agents_own(branch: &str) -> bool {
    branch.starts_with("lc/") || branch.starts_with("lovecode/")
}

pub fn valid_branch_pattern(p: &str) -> Result<(), &'static str> {
    if p.is_empty() {
        return Err("Type a branch name or pattern.");
    }
    let body = p.strip_suffix('*').unwrap_or(p);
    let ok = p.len() <= 100 && body.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/')) && !body.contains('*');
    if !ok {
        return Err("Use letters, numbers, - _ . / and an optional * at the end.");
    }
    if agents_own(p) || p == "lc" || p == "lc*" {
        return Err("Agents work on lc/ branches, so those can't be protected.");
    }
    Ok(())
}

pub fn valid_host(h: &str) -> Result<(), &'static str> {
    let ok = !h.is_empty()
        && h.len() <= 253
        && !h.contains("://")
        && h.contains('.')
        && h.split('.').all(|l| !l.is_empty() && l.len() <= 63 && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '*'));
    if ok { Ok(()) } else { Err("Enter a host name like registry.example.com, without https://.") }
}

// ---------------------------------------------------------------------------
// A workspace's policy, as stored
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct Group {
    pub id: Uuid,
    pub name: String,
    pub colour: String,
    pub lead: Option<Uuid>,
    pub members: Vec<Uuid>,
    /// Its own values. `repos` is always here (group_repos).
    pub own: Map<String, Value>,
}

#[derive(Clone, Debug)]
pub struct Policy {
    pub version: i32,
    /// The workspace's value of every rule but review and secrets.
    pub ws: Map<String, Value>,
    /// Which rules the workspace set itself (the rest are defaults).
    pub ws_set: HashSet<String>,
    /// The review each connected repository asks for.
    pub review: BTreeMap<String, String>,
    pub groups: Vec<Group>,
}

#[derive(Clone, Debug)]
pub struct Exception {
    pub id: Uuid,
    pub user: Uuid,
    pub rule: String,
    pub value: i64,
    pub until: NaiveDate,
    pub reason: String,
    pub by: Option<String>,
}

/// One person as the rules see them.
#[derive(Clone, Debug)]
pub struct Who {
    pub id: Uuid,
    pub first: String,
    pub role: BaseRole,
    pub groups: Vec<Uuid>,
    pub leads: Vec<Uuid>,
}

impl Who {
    /// Viewer 0, Member 1, Lead 2, Admin 3, Owner 4.
    pub fn rank(&self) -> u8 {
        let base = match self.role {
            BaseRole::Owner => 4,
            BaseRole::Admin => 3,
            BaseRole::Member => 1,
            BaseRole::Viewer => 0,
        };
        if !self.leads.is_empty() { base.max(2) } else { base }
    }
}

impl Policy {
    pub fn group(&self, id: Uuid) -> Option<&Group> {
        self.groups.iter().find(|g| g.id == id)
    }

    /// A rule's value in a group: its own or the workspace's. Protected
    /// branches add up; review is the group's own or nothing.
    pub fn gval(&self, g: &Group, rule: &str) -> Value {
        let own = g.own.get(rule);
        match rule {
            "protected" => {
                let mut l = strs(self.ws.get(rule));
                for b in strs(own) {
                    if !l.contains(&b) {
                        l.push(b);
                    }
                }
                json!(l)
            }
            "review" => own.cloned().unwrap_or(Value::Null),
            _ => own.or_else(|| self.ws.get(rule)).cloned().unwrap_or(Value::Null),
        }
    }

    pub fn owns(&self, g: &Group, rule: &str) -> bool {
        g.own.contains_key(rule)
    }

    /// The review a repository asks for, made stricter by the groups.
    pub fn review_for(&self, groups: &[&Group], repo: &str) -> String {
        let base = self.review.get(&repo.to_ascii_lowercase()).map(String::as_str).unwrap_or("none");
        let gs: Vec<String> = groups.iter().filter_map(|g| g.own.get("review").and_then(Value::as_str).map(str::to_owned)).collect();
        strictest(&REVIEW, std::iter::once(base).chain(gs.iter().map(String::as_str))).unwrap_or(base).to_owned()
    }
}

pub fn strs(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(str::to_owned).collect()).unwrap_or_default()
}

fn num(v: &Value) -> i64 {
    v.as_i64().or_else(|| v.as_str().and_then(|s| s.parse().ok())).unwrap_or(0)
}

/// What a workspace starts with: the choices made when it was created
/// (workspace-new's rules), else the page's defaults.
fn defaults(rules: &Value) -> Map<String, Value> {
    let par = rules.get("par").and_then(Value::as_i64).unwrap_or(6).clamp(1, 20);
    let net = rules.get("net").and_then(Value::as_bool).unwrap_or(true);
    let mut m = Map::new();
    m.insert("providers".into(), json!(PROVIDERS));
    m.insert("keys".into(), json!("both"));
    m.insert("personTasks".into(), json!(par));
    m.insert("groupTasks".into(), json!(16.max(par)));
    m.insert("taskTime".into(), json!(120));
    m.insert("protected".into(), json!(["main", "release/*"]));
    m.insert("start".into(), json!("member"));
    m.insert("prOpen".into(), json!("member"));
    m.insert("network".into(), if net { json!(HOSTS) } else { json!([]) });
    m.insert("share".into(), json!("ws"));
    m.insert("retention".into(), json!("90"));
    m
}

/// Loads the workspace's policy: four queries, whatever its size.
pub async fn load(db: &sqlx::PgPool, ws: Uuid) -> AppResult<Policy> {
    let w = sqlx::query("select policy_version, rules from workspaces where id = $1")
        .bind(ws)
        .fetch_optional(db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such workspace".into()))?;
    let rules: Value = w.try_get("rules")?;
    let mut ws_vals = defaults(&rules);
    let review_default = if rules.get("review").and_then(Value::as_bool).unwrap_or(false) { "one" } else { "none" };
    let repos: Vec<String> = sqlx::query_scalar("select lower(repo) from workspace_repos where workspace_id = $1 order by repo")
        .bind(ws)
        .fetch_all(db)
        .await?;
    ws_vals.insert("repos".into(), json!(repos));
    let mut review: BTreeMap<String, String> = repos.iter().map(|r| (r.clone(), review_default.to_owned())).collect();
    let groups = sqlx::query(
        "select g.id, g.name, g.colour, g.lead_id,
                coalesce((select array_agg(gm.user_id order by gm.added_at) from group_members gm where gm.group_id = g.id), '{}') as members,
                coalesce((select array_agg(lower(gr.repo) order by gr.repo) from group_repos gr where gr.group_id = g.id), '{}') as repos
           from groups g where g.workspace_id = $1 order by lower(g.name)",
    )
    .bind(ws)
    .fetch_all(db)
    .await?;
    let mut gs: Vec<Group> = Vec::with_capacity(groups.len());
    for r in &groups {
        let mut own = Map::new();
        own.insert("repos".into(), json!(r.try_get::<Vec<String>, _>("repos")?));
        gs.push(Group {
            id: r.try_get("id")?,
            name: r.try_get("name")?,
            colour: r.try_get("colour")?,
            lead: r.try_get("lead_id")?,
            members: r.try_get("members")?,
            own,
        });
    }
    let mut ws_set = HashSet::new();
    let rows = sqlx::query("select scope, rule, value from policies where workspace_id = $1").bind(ws).fetch_all(db).await?;
    for r in rows {
        let scope: String = r.try_get("scope")?;
        let rule: String = r.try_get("rule")?;
        let value: Value = r.try_get("value")?;
        if scope == "ws" {
            ws_set.insert(rule.clone());
            ws_vals.insert(rule, value);
        } else if let Some(repo) = scope.strip_prefix("r:") {
            if let Some(v) = value.as_str() {
                review.insert(repo.to_owned(), v.to_owned());
            }
        } else if let Some(gid) = scope.strip_prefix("g:").and_then(|s| s.parse::<Uuid>().ok()) {
            if let Some(g) = gs.iter_mut().find(|g| g.id == gid) {
                g.own.insert(rule, value);
            }
        }
    }
    // Repositories no longer connected drop out of the review list.
    review.retain(|r, _| repos.contains(r));
    Ok(Policy { version: w.try_get("policy_version")?, ws: ws_vals, ws_set, review, groups: gs })
}

pub async fn exceptions<'e, E: PgExecutor<'e>>(db: E, ws: Uuid, user: Option<Uuid>) -> AppResult<Vec<Exception>> {
    let rows = sqlx::query(
        "select x.id, x.user_id, x.rule, x.value, x.until, x.reason, coalesce(nullif(u.display_name, ''), u.email) as by
           from policy_exceptions x left join users u on u.id = x.granted_by
          where x.workspace_id = $1 and x.ended_at is null and ($2::uuid is null or x.user_id = $2) order by x.created_at",
    )
    .bind(ws)
    .bind(user)
    .fetch_all(db)
    .await?;
    rows.iter()
        .map(|r| {
            Ok(Exception {
                id: r.try_get("id")?,
                user: r.try_get("user_id")?,
                rule: r.try_get("rule")?,
                value: r.try_get::<i32, _>("value")? as i64,
                until: r.try_get("until")?,
                reason: r.try_get("reason")?,
                by: r.try_get("by")?,
            })
        })
        .collect()
}

/// One person: role, groups and the groups they lead.
pub async fn load_who(db: &sqlx::PgPool, pol: &Policy, ws: Uuid, user: Uuid) -> AppResult<Who> {
    let r = sqlx::query(
        "select m.role, coalesce(nullif(u.display_name, ''), u.email) as name from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and m.user_id = $2",
    )
    .bind(ws)
    .bind(user)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| AppError::NotFound("that person isn't in this workspace".into()))?;
    let name: String = r.try_get("name")?;
    Ok(Who {
        id: user,
        first: first_name(&name),
        role: BaseRole::parse(&r.try_get::<String, _>("role")?).unwrap_or(BaseRole::Viewer),
        groups: pol.groups.iter().filter(|g| g.members.contains(&user)).map(|g| g.id).collect(),
        leads: pol.groups.iter().filter(|g| g.lead == Some(user)).map(|g| g.id).collect(),
    })
}

pub fn first_name(name: &str) -> String {
    let n = name.split('@').next().unwrap_or(name);
    n.split_whitespace().next().unwrap_or(n).to_owned()
}

// ---------------------------------------------------------------------------
// The resolver
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct Resolved {
    pub fin: Value,
    /// Each layer's value: (layer, value, set by that layer itself).
    pub layers: Vec<(String, Value, bool)>,
    pub exception: Option<Exception>,
}

pub type Effective = BTreeMap<&'static str, Resolved>;

/// Everything one person ends up with, layer by layer.
pub fn resolve(pol: &Policy, xs: &[Exception], who: &Who) -> Effective {
    let gs: Vec<&Group> = who.groups.iter().filter_map(|id| pol.group(*id)).collect();
    let mut out = Effective::new();
    for (id, kind) in RULES {
        if matches!(kind, RuleKind::Fixed | RuleKind::Review) {
            continue;
        }
        let wsv = pol.ws.get(id).cloned().unwrap_or(Value::Null);
        let mut layers = vec![("Workspace".to_owned(), wsv.clone(), pol.ws_set.contains(id))];
        layers.extend(gs.iter().map(|g| (g.name.clone(), pol.gval(g, id), pol.owns(g, id))));
        let mut fin = if gs.is_empty() {
            // Nobody is in no group in a team workspace, so they reach no repository.
            if id == "repos" { json!([]) } else { wsv.clone() }
        } else {
            match kind {
                RuleKind::Set(Combine::And) => {
                    json!(strs(Some(&wsv)).into_iter().filter(|x| gs.iter().all(|g| strs(Some(&pol.gval(g, id))).contains(x))).collect::<Vec<_>>())
                }
                RuleKind::Set(Combine::Or) => {
                    let mut all: Vec<String> = Vec::new();
                    for g in &gs {
                        for r in strs(Some(&pol.gval(g, id))) {
                            if !all.contains(&r) {
                                all.push(r);
                            }
                        }
                    }
                    let ws_list = strs(Some(&wsv));
                    if !ws_list.is_empty() {
                        all.retain(|r| ws_list.contains(r));
                    }
                    json!(all)
                }
                RuleKind::Set(Combine::Add) => {
                    let mut all: Vec<String> = Vec::new();
                    for g in &gs {
                        for b in strs(Some(&pol.gval(g, id))) {
                            if !all.contains(&b) {
                                all.push(b);
                            }
                        }
                    }
                    json!(all)
                }
                RuleKind::Num { .. } => json!(gs.iter().map(|g| num(&pol.gval(g, id))).min().unwrap_or(num(&wsv))),
                RuleKind::Choice(order) => {
                    let vals: Vec<String> = gs.iter().map(|g| pol.gval(g, id).as_str().unwrap_or("").to_owned()).collect();
                    json!(strictest(order, vals.iter().map(String::as_str)).unwrap_or(""))
                }
                _ => wsv.clone(),
            }
        };
        let x = xs.iter().find(|e| e.user == who.id && e.rule == id).cloned();
        if let Some(x) = &x {
            layers.push(("Exception".to_owned(), json!(x.value), true));
            fin = json!(x.value.min(num(&wsv)));
        }
        out.insert(id, Resolved { fin, layers, exception: x });
    }
    out
}

/// The review each repository a person reaches asks for.
pub fn review_per(pol: &Policy, who: &Who, e: &Effective) -> Vec<(String, String)> {
    let gs: Vec<&Group> = who.groups.iter().filter_map(|id| pol.group(*id)).collect();
    strs(e.get("repos").map(|r| &r.fin)).into_iter().map(|r| (r.clone(), pol.review_for(&gs, &r))).collect()
}

// ---------------------------------------------------------------------------
// The request checker (the same answers the enforcement below gives)
// ---------------------------------------------------------------------------

/// Rich text: plain strings, {mono} names and {to, text} links.
fn mono(s: &str) -> Value {
    json!({ "mono": s })
}
fn link(to: &str, text: &str) -> Value {
    json!({ "to": to, "text": text })
}

pub struct Verdict {
    pub steps: Vec<Value>,
    pub ok: bool,
    pub cond: Option<Value>,
    pub why: Value,
}

impl Verdict {
    pub fn json(&self) -> Value {
        json!({ "S": self.steps, "ok": self.ok, "cond": self.cond, "why": self.why })
    }
}

fn role_label(r: BaseRole) -> &'static str {
    r.label()
}

/// Traces one request through every layer, as the page's checker shows it.
pub fn evaluate(pol: &Policy, xs: &[Exception], who: &Who, act: &str, obj: &str) -> Verdict {
    let gs: Vec<&Group> = who.groups.iter().filter_map(|id| pol.group(*id)).collect();
    let e = resolve(pol, xs, who);
    let first = who.first.as_str();
    let mut steps: Vec<Value> = Vec::new();
    let mut ok = true;
    let mut cond: Option<Value> = None;
    let mut why = json!({ "b": [""] });
    let step = |st: &str, k: &str, d: Value| json!({ "st": st, "k": k, "d": d });
    macro_rules! no {
        ($k:expr, $d:expr, $w:expr) => {{
            steps.push(step("no", $k, $d));
            ok = false;
            why = $w;
        }};
    }
    let list = |id: &str| strs(e.get(id).map(|r| &r.fin));
    match act {
        "pr" => {
            let (br, repo) = obj.split_once('@').unwrap_or((obj, ""));
            if !list("repos").iter().any(|r| r.eq_ignore_ascii_case(repo)) {
                no!(
                    "Repository",
                    json!([format!("None of {first}'s groups work in "), mono(repo), "."]),
                    json!({ "b": ["Blocked by repository."], "s": [format!("{first} can't start work in "), mono(repo), ", so there\u{2019}s no pull request to open."] })
                );
            } else {
                steps.push(step("ok", "Repository", json!([format!("{first} may work in "), mono(repo), "."])));
            }
            if ok {
                match strs(pol.ws.get("protected")).into_iter().find(|p| glob(p, br)) {
                    Some(hit) => no!(
                        "Workspace",
                        json!([mono(br), " matches the protected branch ", mono(&hit), "."]),
                        json!({ "b": ["Blocked by the workspace."], "s": ["Agents never push to ", mono(&hit), ". They open the pull request from their own lc/ branch, and a person merges it."] })
                    ),
                    None => steps.push(step("ok", "Workspace", json!(["Not a protected branch here."]))),
                }
            }
            for g in &gs {
                if !ok {
                    steps.push(step("na", &g.name, json!(["Not checked. An earlier layer already said no."])));
                    continue;
                }
                match strs(g.own.get("protected")).into_iter().find(|p| glob(p, br)) {
                    Some(hit) => no!(
                        &g.name,
                        json!([format!("{} also protects ", g.name), mono(&hit), "."]),
                        json!({ "b": [format!("Blocked by {}.", g.name)], "s": [format!("{} protects ", g.name), mono(&hit), format!(". A {} lead merges there by hand.", g.name)] })
                    ),
                    None => steps.push(step("ok", &g.name, json!([format!("{} adds no rule for this branch.", g.name)]))),
                }
            }
            if ok {
                let lv = e.get("prOpen").and_then(|r| r.fin.as_str()).unwrap_or("member").to_owned();
                if who.rank() < level(&lv) {
                    no!(
                        "Role",
                        json!([format!("{} may open them. {first} is a {}.", label("prOpen", &lv), role_label(who.role))]),
                        json!({ "b": ["Blocked by role."], "s": [format!("{first} can follow the task and comment. Someone with a higher role opens the pull request.")] })
                    );
                } else {
                    let whom = if !who.leads.is_empty() && matches!(who.role, BaseRole::Member | BaseRole::Viewer) { "Group leads".to_owned() } else { format!("{}s", role_label(who.role)) };
                    steps.push(step("ok", "Role", json!([format!("{whom} may open pull requests.")])));
                    let lvr = pol.review_for(&gs, repo);
                    if lvr != "none" {
                        steps.push(step("ok", "Review", json!([format!("Needs {} first.", label("review", &lvr))])));
                        cond = Some(json!({ "b": ["Allowed after review."], "s": [format!("The pull request opens once it has {}. The request waits in their ", label("review", &lvr)), link("/inbox", "inbox"), "."] }));
                    } else {
                        steps.push(step("na", "Review", json!([mono(repo), " asks for no person to sign off."])));
                        why = json!({ "b": ["Allowed right away."], "s": ["No one else checks it first. Consider requiring a teammate\u{2019}s approval here."] });
                    }
                }
            }
        }
        "repo" => {
            let lv = e.get("start").and_then(|r| r.fin.as_str()).unwrap_or("member").to_owned();
            if who.rank() < level(&lv) || who.role == BaseRole::Viewer {
                no!(
                    "Role",
                    json!([format!("{} start tasks. {first} is a {}.", label("start", &lv), role_label(who.role))]),
                    json!({ "b": ["Blocked by role."], "s": ["Viewers follow along. A member of the group can start it for them."] })
                );
            } else {
                steps.push(step("ok", "Role", json!([format!("{}s may start tasks.", role_label(who.role))])));
            }
            if ok {
                let ws_has = strs(pol.ws.get("repos")).iter().any(|r| r.eq_ignore_ascii_case(obj));
                steps.push(step(if ws_has { "ok" } else { "no" }, "Workspace", json!([if ws_has { "Connected to the workspace." } else { "Not connected." }])));
                let has = |g: &Group| strs(Some(&pol.gval(g, "repos"))).iter().any(|r| r.eq_ignore_ascii_case(obj));
                let hits: Vec<&str> = gs.iter().filter(|g| has(g)).map(|g| g.name.as_str()).collect();
                for g in &gs {
                    let h = has(g);
                    steps.push(step(if h { "ok" } else { "na" }, &g.name, json!([if h { format!("{} may work in it.", g.name) } else { format!("Not one of {}'s repositories.", g.name) }])));
                }
                if !ws_has || hits.is_empty() {
                    ok = false;
                    why = json!({ "b": [format!("None of {first}'s groups work in "), mono(obj), "."], "s": ["An admin can add it to a group on ", link("/admin/members", "Members"), format!(", or give {first} a second group.")] });
                } else {
                    why = json!({ "b": [format!("Allowed through {}.", hits.join(" and "))], "s": ["Agents clone it into a private sandbox and work on an lc/ branch."] });
                }
            }
        }
        "prov" | "net" => {
            let id = if act == "prov" { "providers" } else { "network" };
            if !strs(pol.ws.get(id)).iter().any(|x| x == obj) {
                no!(
                    "Workspace",
                    json!(["Not on the workspace list."]),
                    json!({ "b": ["Blocked by the workspace."], "s": [if act == "prov" { "Only an owner or admin can add a provider." } else { "Ask an admin to add the host to the workspace allowlist." }] })
                );
            } else {
                steps.push(step("ok", "Workspace", json!(["Allowed for everyone."])));
            }
            for g in &gs {
                if !ok {
                    steps.push(step("na", &g.name, json!(["Not checked. An earlier layer already said no."])));
                    continue;
                }
                if strs(Some(&pol.gval(g, id))).iter().any(|x| x == obj) {
                    steps.push(step("ok", &g.name, json!([if pol.owns(g, id) { format!("{} keeps it on its list.", g.name) } else { format!("{} follows the workspace.", g.name) }])));
                } else {
                    let two = if gs.len() > 1 { format!("In two groups, {} must be allowed by both. ", if id == "providers" { "a provider" } else { "a host" }) } else { String::new() };
                    no!(&g.name, json!([format!("{} narrowed it out.", g.name)]), json!({ "b": [format!("Blocked by {}.", g.name)], "s": [format!("{two}{} doesn't allow {obj}.", g.name)] }));
                }
            }
            if ok {
                let ws_keys = e.get("keys").and_then(|r| r.fin.as_str()) == Some("ws");
                why = if act == "prov" {
                    json!({ "b": ["Allowed."], "s": [format!("Calls go through the audited gateway{}.", if ws_keys { " with a workspace key" } else { "" })] })
                } else {
                    json!({ "b": ["Allowed while installing."], "s": ["Once agents run code, the sandbox is offline again."] })
                };
            }
        }
        "par" => {
            let n: i64 = obj.trim().parse().unwrap_or(1);
            let ws_max = num(pol.ws.get("personTasks").unwrap_or(&Value::Null));
            steps.push(step(if n <= ws_max { "ok" } else { "no" }, "Workspace", json!([format!("Up to {ws_max} at once.")])));
            let mut lim = ws_max;
            for g in &gs {
                let v = num(&pol.gval(g, "personTasks"));
                lim = lim.min(v);
                steps.push(step(if n <= v { "ok" } else { "no" }, &g.name, json!([if pol.owns(g, "personTasks") { format!("{} allows {v}.", g.name) } else { format!("{} follows the workspace ({v}).", g.name) }])));
            }
            if let Some(x) = xs.iter().find(|x| x.user == who.id && x.rule == "personTasks") {
                lim = x.value.min(ws_max);
                steps.push(step(if n <= lim { "ok" } else { "no" }, "Exception", json!([format!("{} until {} · {}.", x.value, x.until.format("%-d %b"), x.reason)])));
            }
            ok = n <= lim;
            why = if ok {
                json!({ "b": ["Allowed."], "s": [format!("{first} can run {n} at once. The limit is {lim}.")] })
            } else {
                json!({ "b": [format!("Over the limit of {lim}.")], "s": [format!("Nothing fails. The extra task waits in line and starts when one of {first}'s tasks finishes.")] })
            };
        }
        _ => {
            ok = false;
            why = json!({ "b": ["Unknown request."] });
        }
    }
    Verdict { steps, ok, cond, why }
}

// ---------------------------------------------------------------------------
// The page's endpoints
// ---------------------------------------------------------------------------

async fn team_member(state: &AppState, headers: &HeaderMap, ws: Uuid) -> AppResult<(perm::Authed, Member)> {
    let auth = perm::authed(state, headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require(Perm::PolicyRead)?;
    Ok((auth, m))
}

fn group_json(_pol: &Policy, g: &Group) -> Value {
    let mut own = g.own.clone();
    own.remove("repos");
    json!({ "id": g.id, "name": g.name, "colour": g.colour, "leadId": g.lead, "members": g.members, "repos": g.own.get("repos"), "own": own })
}

fn exception_json(x: &Exception) -> Value {
    json!({ "id": x.id, "person": x.user, "rule": x.rule, "value": x.value, "until": x.until, "by": x.by, "why": x.reason })
}

async fn people(state: &AppState, ws: Uuid) -> AppResult<Vec<Value>> {
    let rows = sqlx::query(
        "select u.id, coalesce(nullif(u.display_name, ''), u.email) as name, u.email, m.role
           from workspace_members m join users u on u.id = m.user_id
          where m.workspace_id = $1 and m.status = 'active' and not u.is_service order by lower(coalesce(nullif(u.display_name, ''), u.email))",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    rows.iter()
        .map(|r| Ok(json!({ "id": r.try_get::<Uuid, _>("id")?, "name": r.try_get::<String, _>("name")?, "email": r.try_get::<String, _>("email")?, "role": r.try_get::<String, _>("role")? })))
        .collect()
}

/// Who saved the policy last, and when.
async fn last_saved(state: &AppState, ws: Uuid) -> AppResult<Value> {
    let r = sqlx::query(
        "select a.created_at, coalesce(nullif(u.display_name, ''), u.email) as name from audit_logs a left join users u on u.id = a.user_id
          where a.workspace_id = $1 and a.action = 'policy.changed' order by a.created_at desc limit 1",
    )
    .bind(ws)
    .fetch_optional(&state.db)
    .await?;
    Ok(match r {
        Some(r) => json!({ "at": r.try_get::<DateTime<Utc>, _>("created_at")?, "by": r.try_get::<Option<String>, _>("name")? }),
        None => Value::Null,
    })
}

/// GET /workspaces/{id}/policies: the rules, people, groups and exceptions.
pub async fn show(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let (_, m) = team_member(&state, &headers, ws).await?;
    let pol = load(&state.db, ws).await?;
    let xs = exceptions(&state.db, ws, None).await?;
    let mut wsv = pol.ws.clone();
    wsv.remove("review");
    Ok(Json(json!({
        "version": pol.version,
        "kind": if m.kind == Kind::Team { "team" } else { "personal" },
        "ws": wsv,
        "review": pol.review,
        "groups": pol.groups.iter().map(|g| group_json(&pol, g)).collect::<Vec<_>>(),
        "people": people(&state, ws).await?,
        "exceptions": xs.iter().map(exception_json).collect::<Vec<_>>(),
        "providers": PROVIDERS,
        "hosts": HOSTS,
        "saved": last_saved(&state, ws).await?,
        "canEdit": m.can(Perm::PolicyEdit),
        "me": m.user_id,
    })))
}

#[derive(Deserialize)]
pub struct PersonQuery {
    person: Uuid,
}

fn effective_json(pol: &Policy, who: &Who, e: &Effective) -> Value {
    let mut rules = Map::new();
    for (id, r) in e {
        rules.insert(
            (*id).to_owned(),
            json!({ "fin": r.fin, "layers": r.layers.iter().map(|(k, v, own)| json!({ "k": k, "v": v, "own": own })).collect::<Vec<_>>(), "exception": r.exception.as_ref().map(exception_json) }),
        );
    }
    json!({ "person": who.id, "role": who.role.key(), "groups": who.groups, "leads": who.leads, "rank": who.rank(), "rules": rules, "reviewPer": review_per(pol, who, e) })
}

/// GET /workspaces/{id}/policies/effective?person=: what one person can do.
pub async fn effective(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Query(q): Query<PersonQuery>) -> AppResult<Json<Value>> {
    let (_, m) = team_member(&state, &headers, ws).await?;
    if q.person != m.user_id {
        m.require_admin()?;
    }
    let pol = load(&state.db, ws).await?;
    let who = load_who(&state.db, &pol, ws, q.person).await?;
    let xs = exceptions(&state.db, ws, Some(q.person)).await?;
    Ok(Json(effective_json(&pol, &who, &resolve(&pol, &xs, &who))))
}

#[derive(Deserialize)]
pub struct CheckBody {
    person: Uuid,
    action: String,
    target: String,
}

/// POST /workspaces/{id}/policies/check: replays a request through every layer.
pub async fn check(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<CheckBody>) -> AppResult<Json<Value>> {
    let (_, m) = team_member(&state, &headers, ws).await?;
    if b.person != m.user_id {
        m.require_admin()?;
    }
    let pol = load(&state.db, ws).await?;
    let who = load_who(&state.db, &pol, ws, b.person).await?;
    let xs = exceptions(&state.db, ws, Some(b.person)).await?;
    Ok(Json(evaluate(&pol, &xs, &who, &b.action, &b.target).json()))
}

#[derive(Deserialize, Clone, Debug)]
pub struct Change {
    /// "ws" or a group id.
    pub scope: String,
    pub rule: String,
    /// For the workspace's review: which repository.
    #[serde(default)]
    pub repo: Option<String>,
    /// The new value; null takes a group's own value away.
    #[serde(default)]
    pub value: Value,
}

#[derive(Deserialize)]
pub struct SaveBody {
    pub version: i32,
    pub reason: String,
    pub changes: Vec<Change>,
}

/// Checks one change against the rule and, for a group, the ceiling.
/// `ws` holds the workspace values after this save's own changes.
pub fn validate(pol: &Policy, ws: &Map<String, Value>, c: &Change) -> Result<(), String> {
    let kind = kind_of(&c.rule).ok_or_else(|| format!("no rule called {}", c.rule))?;
    let group = if c.scope == "ws" { None } else { Some(c.scope.parse::<Uuid>().ok().and_then(|id| pol.group(id)).ok_or("no such group")?) };
    if c.value.is_null() {
        return if group.is_some() { Ok(()) } else { Err("the workspace always has a value".into()) };
    }
    let gname = group.map(|g| g.name.as_str()).unwrap_or("");
    match kind {
        RuleKind::Fixed => Err("Secret redaction is always on.".into()),
        RuleKind::Num { min, max, step } => {
            let n = c.value.as_i64().ok_or("Enter a whole number.")?;
            let u = unit(&c.rule);
            if n < min {
                return Err(format!("At least {min} {u}."));
            }
            if n > max {
                return Err(format!("At most {max} {u}."));
            }
            if (n - min) % step != 0 {
                return Err("Use steps of 15 minutes.".into());
            }
            if group.is_some() {
                let ceiling = num(ws.get(&c.rule).unwrap_or(&Value::Null));
                if n > ceiling {
                    return Err(format!("{gname} can't go above the workspace's {ceiling}. Raise the workspace first."));
                }
            }
            Ok(())
        }
        RuleKind::Choice(order) => {
            let v = c.value.as_str().ok_or("Pick one of the choices.")?;
            let i = order.iter().position(|o| *o == v).ok_or("Pick one of the choices.")?;
            if group.is_some() {
                let wv = ws.get(&c.rule).and_then(Value::as_str).unwrap_or("");
                let wi = order.iter().position(|o| *o == wv).unwrap_or(order.len());
                if i > wi {
                    return Err(format!("{gname} can only narrow the workspace's rule."));
                }
            }
            Ok(())
        }
        RuleKind::Review => {
            let v = c.value.as_str().ok_or("Pick one of the choices.")?;
            if !REVIEW.contains(&v) {
                return Err("Pick one of the choices.".into());
            }
            match group {
                Some(_) if v == "none" => Err("A group can ask for more review, never less.".into()),
                Some(_) => Ok(()),
                None => {
                    let repo = c.repo.as_deref().map(str::to_ascii_lowercase).ok_or("Say which repository.")?;
                    if strs(ws.get("repos")).contains(&repo) { Ok(()) } else { Err(format!("{repo} isn't connected to the workspace.")) }
                }
            }
        }
        RuleKind::Set(_) => {
            let items = c.value.as_array().ok_or("Send a list.")?;
            let mut seen = HashSet::new();
            let mut list = Vec::new();
            for it in items {
                let s = it.as_str().ok_or("Send a list of names.")?.trim();
                if !seen.insert(s.to_ascii_lowercase()) {
                    return Err("Already on the list.".into());
                }
                list.push(s.to_owned());
            }
            match c.rule.as_str() {
                "providers" => {
                    if list.is_empty() {
                        return Err("Keep at least one provider, or agents can't think.".into());
                    }
                    if let Some(bad) = list.iter().find(|p| !PROVIDERS.contains(&p.as_str())) {
                        return Err(format!("{bad} isn't a provider we know."));
                    }
                }
                "repos" => {
                    if list.is_empty() {
                        return Err(if group.is_some() { "Keep at least one repository, or the group can't start tasks.".into() } else { "Keep at least one repository.".into() });
                    }
                    if let Some(bad) = list.iter().find(|r| !super::agent::valid_repo(r)) {
                        return Err(format!("{bad} doesn't look like owner/name."));
                    }
                }
                "protected" => {
                    for b in &list {
                        valid_branch_pattern(b).map_err(str::to_owned)?;
                    }
                }
                "network" => {
                    for h in &list {
                        valid_host(h).map_err(str::to_owned)?;
                    }
                }
                _ => {}
            }
            if let Some(g) = group {
                let wsl = strs(ws.get(&c.rule));
                match c.rule.as_str() {
                    "providers" | "network" => {
                        if let Some(out) = list.iter().find(|x| !wsl.contains(x)) {
                            return Err(format!("{out} isn't allowed by the workspace, so {} can't keep it.", g.name));
                        }
                    }
                    "repos" => {
                        if !wsl.is_empty() {
                            if let Some(out) = list.iter().find(|x| !wsl.contains(&x.to_ascii_lowercase())) {
                                return Err(format!("{out} isn't connected to the workspace."));
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(())
        }
    }
}

/// PUT /workspaces/{id}/policies {version, reason, changes}: saves rule
/// changes for new tasks. A stale version gets 409 with what changed since.
pub async fn save(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<SaveBody>) -> AppResult<Json<Value>> {
    let (auth, m) = team_member(&state, &headers, ws).await?;
    m.require_admin()?;
    m.require(Perm::PolicyEdit)?;
    if m.kind != Kind::Team {
        return Err(AppError::BadRequest("Policies belong to team workspaces.".into()));
    }
    let reason = b.reason.trim();
    if reason.chars().count() < 3 {
        return Err(AppError::BadRequest("Add a short reason. Your team will see it in the audit log.".into()));
    }
    if b.changes.is_empty() {
        return Err(AppError::BadRequest("nothing to save".into()));
    }
    let mut tx = state.db.begin().await?;
    let current: i32 = sqlx::query_scalar("select policy_version from workspaces where id = $1 for update").bind(ws).fetch_one(&mut *tx).await?;
    if current != b.version {
        // Who changed what since the copy the admin edited.
        let rows = sqlx::query(
            "select coalesce(nullif(u.display_name, ''), u.email) as name, a.after, a.created_at from audit_logs a left join users u on u.id = a.user_id
              where a.workspace_id = $1 and a.action = 'policy.changed' and (a.after->>'version')::int > $2 order by a.created_at",
        )
        .bind(ws)
        .bind(b.version)
        .fetch_all(&mut *tx)
        .await?;
        let by = rows.last().and_then(|r| r.try_get::<Option<String>, _>("name").ok().flatten());
        let changed: Vec<Value> = rows.iter().filter_map(|r| r.try_get::<Option<Value>, _>("after").ok().flatten()).map(|a| json!({ "scope": a["scopeName"], "rule": a["rule"] })).collect();
        let what = changed.first().and_then(|c| c["scope"].as_str()).unwrap_or("the rules").to_owned();
        return Err(AppError::Detail(
            StatusCode::CONFLICT,
            "policy_conflict",
            format!("{} saved a change to {what} a moment ago. Nothing of yours was lost. Save again to apply both.", by.as_deref().unwrap_or("Someone")),
            json!({ "version": current, "by": by, "changes": changed }),
        ));
    }
    let pol = load(&state.db, ws).await?;
    // Workspace changes first, so group changes check against the new ceiling.
    let mut wsv = pol.ws.clone();
    for c in b.changes.iter().filter(|c| c.scope == "ws" && c.rule != "review") {
        validate(&pol, &wsv, c).map_err(AppError::BadRequest)?;
        wsv.insert(c.rule.clone(), c.value.clone());
    }
    for c in b.changes.iter().filter(|c| c.scope != "ws" || c.rule == "review") {
        validate(&pol, &wsv, c).map_err(AppError::BadRequest)?;
    }
    // The company account's modes: Locked rules stay, May-only-tighten rules don't loosen.
    super::enterprise::guard(&state.db, ws, &pol, &b.changes).await?;
    let version = current + 1;
    for c in &b.changes {
        let (scope, scope_name, before) = if c.scope == "ws" {
            if c.rule == "review" {
                let repo = c.repo.clone().unwrap_or_default().to_ascii_lowercase();
                (format!("r:{repo}"), repo.clone(), pol.review.get(&repo).map(|v| json!(v)).unwrap_or(Value::Null))
            } else {
                ("ws".to_owned(), "Whole workspace".to_owned(), pol.ws.get(&c.rule).cloned().unwrap_or(Value::Null))
            }
        } else {
            let g = c.scope.parse::<Uuid>().ok().and_then(|id| pol.group(id)).ok_or_else(|| AppError::BadRequest("no such group".into()))?;
            (format!("g:{}", g.id), g.name.clone(), g.own.get(&c.rule).cloned().unwrap_or(Value::Null))
        };
        if c.rule == "repos" {
            // Repositories live where access checks read them.
            let list: Vec<String> = strs(Some(&c.value)).into_iter().map(|r| r.to_ascii_lowercase()).collect();
            if c.scope == "ws" {
                sqlx::query("delete from workspace_repos where workspace_id = $1 and not (lower(repo) = any($2))").bind(ws).bind(&list).execute(&mut *tx).await?;
                sqlx::query("insert into workspace_repos (workspace_id, repo, connected_by) select $1, r, $3 from unnest($2::text[]) r on conflict do nothing")
                    .bind(ws)
                    .bind(&list)
                    .bind(auth.user_id)
                    .execute(&mut *tx)
                    .await?;
            } else {
                let gid: Uuid = c.scope.parse().map_err(|_| AppError::BadRequest("no such group".into()))?;
                sqlx::query("delete from group_repos where group_id = $1").bind(gid).execute(&mut *tx).await?;
                sqlx::query("insert into group_repos (group_id, repo) select $1, r from unnest($2::text[]) r on conflict do nothing").bind(gid).bind(&list).execute(&mut *tx).await?;
            }
        } else if c.value.is_null() {
            sqlx::query("delete from policies where workspace_id = $1 and scope = $2 and rule = $3").bind(ws).bind(&scope).bind(&c.rule).execute(&mut *tx).await?;
        } else {
            sqlx::query(
                "insert into policies (workspace_id, scope, rule, value, updated_by) values ($1, $2, $3, $4, $5)
                 on conflict (workspace_id, scope, rule) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()",
            )
            .bind(ws)
            .bind(&scope)
            .bind(&c.rule)
            .bind(&c.value)
            .bind(auth.user_id)
            .execute(&mut *tx)
            .await?;
        }
        audit::write(
            &mut *tx,
            Audit::person(auth.user_id, "policy.changed")
                .workspace(ws)
                .target_named("policy", &format!("{scope_name} · {}", c.rule))
                .before(json!({ "value": before }))
                .after(json!({ "value": c.value, "rule": c.rule, "scope": scope, "scopeName": scope_name, "version": version }))
                .reason(Some(reason))
                .req(&headers),
        )
        .await?;
    }
    sqlx::query("update workspaces set policy_version = $2, updated_at = now() where id = $1").bind(ws).bind(version).execute(&mut *tx).await?;
    tx.commit().await?;
    perm::changed();
    crate::agent::gateway::forget(ws);
    let pol = load(&state.db, ws).await?;
    let mut out = pol.ws.clone();
    out.remove("review");
    Ok(Json(json!({ "version": pol.version, "ws": out, "review": pol.review, "groups": pol.groups.iter().map(|g| group_json(&pol, g)).collect::<Vec<_>>(), "saved": b.changes.len() })))
}

// ---------------------------------------------------------------------------
// Exceptions
// ---------------------------------------------------------------------------

pub async fn list_exceptions(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    team_member(&state, &headers, ws).await?;
    let xs = exceptions(&state.db, ws, None).await?;
    Ok(Json(json!({ "exceptions": xs.iter().map(exception_json).collect::<Vec<_>>() })))
}

#[derive(Deserialize)]
pub struct ExceptionBody {
    person: Uuid,
    rule: String,
    value: i64,
    until: NaiveDate,
    reason: String,
}

/// The checks the page's add dialog makes, given today's date.
pub fn check_exception(pol: &Policy, who: &Who, b_rule: &str, value: i64, until: NaiveDate, reason: &str, today: NaiveDate) -> Result<(), String> {
    let u = unit(b_rule);
    if !matches!(b_rule, "personTasks" | "taskTime") {
        return Err("Exceptions are for tasks at once and task length.".into());
    }
    if matches!(who.role, BaseRole::Owner | BaseRole::Viewer) {
        return Err("Exceptions are for members, leads and admins.".into());
    }
    if value <= 0 {
        return Err(format!("Enter a number of {u}."));
    }
    let ceiling = num(pol.ws.get(b_rule).unwrap_or(&Value::Null));
    if value > ceiling {
        return Err(format!("Exceptions loosen a group rule, never the workspace. The workspace allows up to {ceiling}."));
    }
    let gs: Vec<&Group> = who.groups.iter().filter_map(|id| pol.group(*id)).collect();
    let group_val = gs.iter().map(|g| num(&pol.gval(g, b_rule))).min().unwrap_or(ceiling);
    if value <= group_val {
        return Err(format!("{} already has {group_val}. An exception has to give more room.", who.first));
    }
    if b_rule == "taskTime" && value % 15 != 0 {
        return Err("Use steps of 15 minutes.".into());
    }
    if until <= today {
        return Err("Pick a date after today.".into());
    }
    if (until - today).num_days() > 90 {
        return Err("Exceptions last 90 days at most.".into());
    }
    if reason.trim().chars().count() < 3 {
        return Err("Add a reason, so whoever reads the audit log knows why.".into());
    }
    Ok(())
}

/// POST /workspaces/{id}/policies/exceptions: replaces any exception for
/// the same person and rule.
pub async fn add_exception(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<ExceptionBody>) -> AppResult<Json<Value>> {
    let (auth, m) = team_member(&state, &headers, ws).await?;
    m.require_admin()?;
    m.require(Perm::PolicyEdit)?;
    let pol = load(&state.db, ws).await?;
    let who = load_who(&state.db, &pol, ws, b.person).await?;
    check_exception(&pol, &who, &b.rule, b.value, b.until, &b.reason, Utc::now().date_naive()).map_err(AppError::BadRequest)?;
    let mut tx = state.db.begin().await?;
    sqlx::query("update policy_exceptions set ended_at = now(), ended_by = $4 where workspace_id = $1 and user_id = $2 and rule = $3 and ended_at is null")
        .bind(ws)
        .bind(b.person)
        .bind(&b.rule)
        .bind(auth.user_id)
        .execute(&mut *tx)
        .await?;
    let id = Uuid::now_v7();
    sqlx::query("insert into policy_exceptions (id, workspace_id, user_id, rule, value, until, reason, granted_by) values ($1, $2, $3, $4, $5, $6, $7, $8)")
        .bind(id)
        .bind(ws)
        .bind(b.person)
        .bind(&b.rule)
        .bind(b.value as i32)
        .bind(b.until)
        .bind(b.reason.trim())
        .bind(auth.user_id)
        .execute(&mut *tx)
        .await?;
    audit::write(
        &mut *tx,
        Audit::person(auth.user_id, "policy.exception_added")
            .workspace(ws)
            .target("user", b.person, Some(&who.first))
            .after(json!({ "rule": b.rule, "value": b.value, "until": b.until }))
            .reason(Some(&b.reason))
            .req(&headers),
    )
    .await?;
    tx.commit().await?;
    let xs = exceptions(&state.db, ws, Some(b.person)).await?;
    let x = xs.iter().find(|x| x.id == id).map(exception_json);
    Ok(Json(json!({ "exception": x })))
}

/// DELETE /workspaces/{id}/policies/exceptions/{eid}: ends one now.
pub async fn end_exception(State(state): State<AppState>, headers: HeaderMap, Path((ws, eid)): Path<(Uuid, Uuid)>) -> AppResult<Json<Value>> {
    let (auth, m) = team_member(&state, &headers, ws).await?;
    m.require_admin()?;
    m.require(Perm::PolicyEdit)?;
    let row = sqlx::query("update policy_exceptions set ended_at = now(), ended_by = $3 where id = $1 and workspace_id = $2 and ended_at is null returning user_id, rule, value")
        .bind(eid)
        .bind(ws)
        .bind(auth.user_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such exception".into()))?;
    let user: Uuid = row.try_get("user_id")?;
    audit::write(
        &state.db,
        Audit::person(auth.user_id, "policy.exception_ended").workspace(ws).target("user", user, None).before(json!({ "rule": row.try_get::<String, _>("rule")?, "value": row.try_get::<i32, _>("value")? })).req(&headers),
    )
    .await?;
    Ok(Json(json!({ "ok": true })))
}

/// Ends exceptions past their date, and tells the person and their group
/// leads (email and inbox). Returns how many ended.
pub async fn expire_exceptions(state: &AppState) -> AppResult<usize> {
    let rows = sqlx::query(
        "update policy_exceptions set ended_at = now() where ended_at is null and until < current_date
         returning id, workspace_id, user_id, rule, value",
    )
    .fetch_all(&state.db)
    .await?;
    for r in &rows {
        let ws: Uuid = r.try_get("workspace_id")?;
        let user: Uuid = r.try_get("user_id")?;
        let rule: String = r.try_get("rule")?;
        let value: i32 = r.try_get("value")?;
        let what = if rule == "personTasks" { format!("{value} tasks at once") } else { format!("{value}-minute tasks") };
        let people = sqlx::query(
            "select u.id, u.email, coalesce(nullif(u.display_name, ''), u.email) as name, (u.id = $2) as is_person from users u
              where u.id = $2 or u.id in (select g.lead_id from groups g join group_members gm on gm.group_id = g.id where g.workspace_id = $1 and gm.user_id = $2 and g.lead_id is not null)",
        )
        .bind(ws)
        .bind(user)
        .fetch_all(&state.db)
        .await?;
        let person = people.iter().find(|p| p.try_get::<bool, _>("is_person").unwrap_or(false)).and_then(|p| p.try_get::<String, _>("name").ok()).unwrap_or_default();
        for p in &people {
            let id: Uuid = p.try_get("id")?;
            let mine = id == user;
            let body = if mine { format!("Your exception for {what} ended. Your group's rule applies again.") } else { format!("{}'s exception for {what} ended. Their group's rule applies again.", first_name(&person)) };
            let _ = super::board::notify(state, ws, id, "alert", None, None, &body, json!([])).await;
            let link = format!("{}/admin/policies", state.config.web_origin);
            let email: String = p.try_get("email")?;
            let _ = state.mailer.send(&state.db, crate::email::simple("exception_ended", &email, "A policy exception ended".into(), &[body], ("See the policies", &link), Some(ws))).await;
        }
        audit::write_logged(&state.db, Audit::system("policy.exception_expired").workspace(ws).target("user", user, Some(&person)).before(json!({ "rule": rule, "value": value }))).await;
    }
    Ok(rows.len())
}

// ---------------------------------------------------------------------------
// Approvals: requests for more than a rule gives, and pull request sign-offs
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct ApprovalBody {
    kind: String,
    subject: String,
    #[serde(default)]
    repo: Option<String>,
    #[serde(default)]
    reason: Option<String>,
}

/// Owners and admins of a workspace, but one person.
async fn admins(state: &AppState, ws: Uuid, except: Uuid) -> AppResult<Vec<Uuid>> {
    Ok(sqlx::query_scalar("select user_id from workspace_members where workspace_id = $1 and status = 'active' and role in ('owner', 'admin') and user_id <> $2")
        .bind(ws)
        .bind(except)
        .fetch_all(&state.db)
        .await?)
}

async fn approval_item(state: &AppState, ws: Uuid, to: Uuid, from: Uuid, approval: Uuid, task: Option<Uuid>, body: &str) -> AppResult<()> {
    let id = Uuid::now_v7();
    sqlx::query(
        "insert into inbox_items (id, workspace_id, user_id, kind, conversation_id, from_user, body, options, approval_id, reply_hint)
         values ($1, $2, $3, 'approval', $4, $5, $6, $7, $8, 'Approve or decline')",
    )
    .bind(id)
    .bind(ws)
    .bind(to)
    .bind(task)
    .bind(from)
    .bind(body)
    .bind(json!([{ "label": "Approve", "say": "Approve" }, { "label": "Decline", "say": "Decline" }]))
    .bind(approval)
    .execute(&state.db)
    .await?;
    crate::live::publish_to(ws, to, "inbox.created", json!({ "id": id, "userId": to, "kind": "approval" }));
    Ok(())
}

/// POST /workspaces/{id}/approvals: ask the admins for a network host, a
/// repository or a provider the rules don't give you.
pub async fn request_approval(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>, Json(b): Json<ApprovalBody>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require(Perm::TaskStart)?;
    let subject = b.subject.trim().to_ascii_lowercase();
    match b.kind.as_str() {
        "network" => valid_host(&subject).map_err(|e| AppError::BadRequest(e.into()))?,
        "repo" if super::agent::valid_repo(&subject) => {}
        "provider" if PROVIDERS.contains(&subject.as_str()) => {}
        "repo" | "provider" => return Err(AppError::BadRequest("that isn't something to ask for".into())),
        _ => return Err(AppError::BadRequest("ask for a network host, a repository or a provider".into())),
    }
    let id = Uuid::now_v7();
    sqlx::query("insert into approvals (id, workspace_id, kind, requested_by, subject, repo, reason) values ($1, $2, $3, $4, $5, $6, $7)")
        .bind(id)
        .bind(ws)
        .bind(&b.kind)
        .bind(auth.user_id)
        .bind(&subject)
        .bind(b.repo.as_deref().map(str::to_ascii_lowercase))
        .bind(b.reason.as_deref().unwrap_or("").trim())
        .execute(&state.db)
        .await?;
    let name: String = sqlx::query_scalar("select coalesce(nullif(display_name, ''), email) from users where id = $1").bind(auth.user_id).fetch_one(&state.db).await?;
    let what = match b.kind.as_str() {
        "network" => format!("{} asks to install from {subject}{}.", first_name(&name), b.repo.as_deref().map(|r| format!(" in {r}")).unwrap_or_default()),
        "repo" => format!("{} asks to work in {subject}.", first_name(&name)),
        _ => format!("{} asks to use {subject}.", first_name(&name)),
    };
    for a in admins(&state, ws, auth.user_id).await? {
        approval_item(&state, ws, a, auth.user_id, id, None, &what).await?;
    }
    audit::write(&state.db, Audit::person(auth.user_id, "policy.approval_requested").workspace(ws).target("approval", id, Some(&subject)).after(json!({ "kind": b.kind })).req(&headers)).await?;
    Ok(Json(json!({ "id": id, "state": "open" })))
}

pub async fn list_approvals(State(state): State<AppState>, headers: HeaderMap, Path(ws): Path<Uuid>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    let rows = sqlx::query(
        "select a.id, a.kind, a.subject, a.repo, a.conversation_id, a.reason, a.needs, a.state, a.votes, a.created_at, a.decided_at, a.until,
                coalesce(nullif(u.display_name, ''), u.email) as by
           from approvals a join users u on u.id = a.requested_by
          where a.workspace_id = $1 and ($2 or a.requested_by = $3) order by a.created_at desc limit 200",
    )
    .bind(ws)
    .bind(m.is_admin())
    .bind(auth.user_id)
    .fetch_all(&state.db)
    .await?;
    let list: Vec<Value> = rows
        .iter()
        .map(|r| {
            Ok::<_, AppError>(json!({
                "id": r.try_get::<Uuid, _>("id")?, "kind": r.try_get::<String, _>("kind")?, "subject": r.try_get::<String, _>("subject")?,
                "repo": r.try_get::<Option<String>, _>("repo")?, "task": r.try_get::<Option<Uuid>, _>("conversation_id")?, "reason": r.try_get::<String, _>("reason")?,
                "needs": r.try_get::<Option<String>, _>("needs")?, "state": r.try_get::<String, _>("state")?, "votes": r.try_get::<Value, _>("votes")?,
                "by": r.try_get::<String, _>("by")?, "createdAt": r.try_get::<DateTime<Utc>, _>("created_at")?,
                "decidedAt": r.try_get::<Option<DateTime<Utc>>, _>("decided_at")?, "until": r.try_get::<Option<DateTime<Utc>>, _>("until")?,
            }))
        })
        .collect::<AppResult<_>>()?;
    Ok(Json(json!({ "approvals": list })))
}

#[derive(Deserialize)]
pub struct DecideBody {
    approve: bool,
}

pub async fn decide_route(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<DecideBody>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    Ok(Json(decide(&state, id, auth.user_id, b.approve).await?))
}

/// Whether enough people signed off for `needs`.
pub fn enough(needs: &str, votes: &[(Uuid, bool)]) -> bool {
    match needs {
        "two" => votes.len() >= 2 && votes.iter().any(|v| v.1),
        "lead" => votes.iter().any(|v| v.1),
        "one" => !votes.is_empty(),
        _ => true,
    }
}

/// A yes or a no on an approval, from the inbox or the endpoint. A pull
/// request's sign-off counts votes; anything else is one admin's call.
pub async fn decide(state: &AppState, id: Uuid, by: Uuid, approve: bool) -> AppResult<Value> {
    let a = sqlx::query("select workspace_id, kind, requested_by, subject, conversation_id, needs, state, votes, group_id from approvals where id = $1")
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such request".into()))?;
    let ws: Uuid = a.try_get("workspace_id")?;
    let kind: String = a.try_get("kind")?;
    let requester: Uuid = a.try_get("requested_by")?;
    if a.try_get::<String, _>("state")? != "open" {
        return Err(AppError::Conflict("that request is already decided".into()));
    }
    if by == requester {
        return Err(AppError::Forbidden("someone else has to decide your own request".into()));
    }
    let m = perm::member(&state.db, ws, by).await?;
    let is_lead = sqlx::query_scalar::<_, bool>("select exists (select 1 from groups where workspace_id = $1 and lead_id = $2)").bind(ws).bind(by).fetch_one(&state.db).await?;
    match kind.as_str() {
        "pr" => {
            if !(m.can(Perm::PrApprove) || is_lead || m.role == BaseRole::Member) {
                return Err(AppError::Forbidden("your role here can't sign off pull requests".into()));
            }
        }
        _ => m.require_admin()?,
    }
    let subject: String = a.try_get("subject")?;
    let task: Option<Uuid> = a.try_get("conversation_id")?;
    let mut votes: Vec<Value> = a.try_get::<Value, _>("votes")?.as_array().cloned().unwrap_or_default();
    let final_state = if !approve {
        Some("declined")
    } else if kind == "pr" {
        if !votes.iter().any(|v| v["id"] == json!(by)) {
            votes.push(json!({ "id": by, "lead": is_lead || m.is_admin(), "at": Utc::now() }));
        }
        let vs: Vec<(Uuid, bool)> = votes.iter().filter_map(|v| Some((v["id"].as_str()?.parse().ok()?, v["lead"].as_bool().unwrap_or(false)))).collect();
        let needs: String = a.try_get::<Option<String>, _>("needs")?.unwrap_or_else(|| "one".into());
        enough(&needs, &vs).then_some("approved")
    } else {
        Some("approved")
    };
    // Network, repository and provider grants last 30 days.
    let until = (kind != "pr" && final_state == Some("approved")).then(|| Utc::now() + chrono::Duration::days(30));
    sqlx::query("update approvals set votes = $2, state = coalesce($3, state), decided_by = case when $3 is null then decided_by else $4 end, decided_at = case when $3 is null then decided_at else now() end, until = coalesce($5, until) where id = $1")
        .bind(id)
        .bind(json!(votes))
        .bind(final_state)
        .bind(by)
        .bind(until)
        .execute(&state.db)
        .await?;
    // A budget's yes adds hours for the rest of the month.
    if kind == "budget" && final_state == Some("approved") {
        if let Some(g) = a.try_get::<Option<Uuid>, _>("group_id")? {
            super::billing::grant_hours(state, ws, g, super::billing::APPROVE_HOURS, by).await?;
        }
    }
    // Everyone else's copy of the request is done once it's decided.
    if final_state.is_some() {
        sqlx::query("update inbox_items set state = 'done', answered_with = coalesce(answered_with, $2), answered_at = coalesce(answered_at, now()), updated_at = now() where approval_id = $1 and state <> 'done'")
            .bind(id)
            .bind(if approve { "Approve" } else { "Decline" })
            .execute(&state.db)
            .await?;
        let body = match (kind.as_str(), final_state) {
            ("pr", Some("approved")) => "Your pull request has its sign-off. You can open it now.".to_owned(),
            ("pr", _) => "A reviewer declined the pull request. Read their notes on the review page.".to_owned(),
            (_, Some("approved")) => format!("You can use {subject} for 30 days."),
            _ => format!("Your request for {subject} was declined."),
        };
        let options = match task {
            Some(t) => json!([{ "label": "Open review", "say": null, "to": format!("/review/{t}") }]),
            None => json!([]),
        };
        let _ = super::board::notify(state, ws, requester, "alert", task, Some(by), &body, options).await;
    } else {
        sqlx::query("update inbox_items set state = 'done', answered_with = 'Approve', answered_at = now(), updated_at = now() where approval_id = $1 and user_id = $2 and state <> 'done'")
            .bind(id)
            .bind(by)
            .execute(&state.db)
            .await?;
    }
    audit::write(
        &state.db,
        Audit::person(by, if approve { "policy.approval_given" } else { "policy.approval_declined" }).workspace(ws).target("approval", id, Some(&subject)).after(json!({ "kind": kind, "state": final_state.unwrap_or("open"), "votes": votes.len() })),
    )
    .await?;
    Ok(json!({ "id": id, "state": final_state.unwrap_or("open"), "votes": votes.len() }))
}

/// Grants an approved request gives one person: (kind, subject).
async fn grants(state: &AppState, ws: Uuid, user: Uuid) -> AppResult<Vec<(String, String)>> {
    let rows = sqlx::query("select kind, subject from approvals where workspace_id = $1 and requested_by = $2 and state = 'approved' and kind <> 'pr' and (until is null or until > now())")
        .bind(ws)
        .bind(user)
        .fetch_all(&state.db)
        .await?;
    rows.iter().map(|r| Ok((r.try_get("kind")?, r.try_get("subject")?))).collect()
}

/// The page's providers this person's agents may think with in a team
/// workspace (the policy's final list and approved asks); None in a
/// personal workspace, where the policy doesn't apply.
pub async fn providers_for(db: &sqlx::PgPool, ws: Uuid, user: Uuid) -> AppResult<Option<Vec<String>>> {
    let kind: Option<String> = sqlx::query_scalar("select kind from workspaces where id = $1").bind(ws).fetch_optional(db).await?;
    if kind.as_deref() != Some("team") {
        return Ok(None);
    }
    let pol = load(db, ws).await?;
    let who = load_who(db, &pol, ws, user).await?;
    let xs = exceptions(db, ws, Some(user)).await?;
    let e = resolve(&pol, &xs, &who);
    let mut list = strs(e.get("providers").map(|r| &r.fin));
    let asked: Vec<String> = sqlx::query_scalar("select subject from approvals where workspace_id = $1 and requested_by = $2 and state = 'approved' and kind = 'provider' and (until is null or until > now())")
        .bind(ws)
        .bind(user)
        .fetch_all(db)
        .await?;
    list.extend(asked);
    Ok(Some(list))
}

// ---------------------------------------------------------------------------
// Enforcement: what the run engine and the other endpoints ask
// ---------------------------------------------------------------------------

/// What a run starts with: the person's effective rules, frozen.
#[derive(Clone, Debug, Default)]
pub struct RunRules {
    pub version: i32,
    /// Minutes before the task pauses and asks; None in a personal workspace.
    pub task_minutes: Option<i64>,
    pub group: Option<Uuid>,
}

/// Whether a run may start now, must wait for a slot, or is refused.
pub enum Admit {
    Go(RunRules),
    Wait(RunRules, String),
}

/// The task's group: the starter's group that works in its repository,
/// else their first group.
pub fn task_group(pol: &Policy, who: &Who, repo: Option<&str>) -> Option<Uuid> {
    let gs: Vec<&Group> = who.groups.iter().filter_map(|id| pol.group(*id)).collect();
    repo.and_then(|r| gs.iter().find(|g| strs(g.own.get("repos")).iter().any(|x| x.eq_ignore_ascii_case(r))))
        .or(gs.first())
        .map(|g| g.id)
}

/// The group a person's work counts for when no repository says otherwise.
pub async fn group_of(db: &sqlx::PgPool, ws: Uuid, user: Uuid) -> AppResult<Option<Uuid>> {
    let pol = load(db, ws).await?;
    let who = load_who(db, &pol, ws, user).await?;
    Ok(task_group(&pol, &who, None))
}

/// Every check a new task meets before it starts: who may start tasks,
/// the repository, the provider and whose key pays, the branch it pushes
/// to, and how many tasks the person and their group already run.
#[allow(clippy::too_many_arguments)]
pub async fn admit(state: &AppState, m: &Member, conversation: Uuid, repo: Option<&str>, provider: &str, personal_key: bool, work_branch: Option<&str>, queued_since: Option<DateTime<Utc>>) -> AppResult<Admit> {
    if m.kind != Kind::Team {
        return Ok(Admit::Go(RunRules::default()));
    }
    let ws = m.workspace_id;
    let pol = load(&state.db, ws).await?;
    let who = load_who(&state.db, &pol, ws, m.user_id).await?;
    let xs = exceptions(&state.db, ws, Some(m.user_id)).await?;
    let e = resolve(&pol, &xs, &who);
    let fin_str = |id: &str| e.get(id).and_then(|r| r.fin.as_str()).unwrap_or("").to_owned();
    let fin_num = |id: &str| e.get(id).map(|r| num(&r.fin)).unwrap_or(0);
    let start = fin_str("start");
    if who.rank() < level(&start) || who.role == BaseRole::Viewer {
        return Err(AppError::Forbidden(format!("{} may start tasks in this workspace.", label("start", &start))));
    }
    let extra = grants(state, ws, m.user_id).await?;
    let granted = |k: &str, s: &str| extra.iter().any(|(gk, gs)| gk == k && gs.eq_ignore_ascii_case(s));
    if let Some(r) = repo {
        let ws_repos = strs(pol.ws.get("repos"));
        if !ws_repos.is_empty() && !ws_repos.iter().any(|x| x.eq_ignore_ascii_case(r)) && !granted("repo", r) {
            return Err(AppError::Forbidden(format!("{r} isn't connected to this workspace; an admin can connect it.")));
        }
    }
    // The page's six providers are the ones a policy names.
    if PROVIDERS.contains(&provider) {
        let allowed = strs(e.get("providers").map(|r| &r.fin));
        if !allowed.iter().any(|p| p == provider) && !granted("provider", provider) {
            return Err(AppError::Forbidden(format!("The workspace's policy doesn't let agents think with {provider}. Ask an admin, or pick another model.")));
        }
    }
    let keys_ws_only = fin_str("keys") == "ws" || !super::org_providers::personal_keys_allowed(state, ws).await?;
    if keys_ws_only && personal_key {
        return Err(AppError::Forbidden("This workspace pays for model calls with its own keys only. Personal provider keys are turned off here.".into()));
    }
    let protected = strs(e.get("protected").map(|r| &r.fin));
    if let Some(b) = work_branch {
        if let Some(hit) = protected.iter().find(|p| glob(p, b)) {
            return Err(AppError::Forbidden(format!("Agents may never push to {hit}. Pick a new branch for the work.")));
        }
    }
    let group = match sqlx::query_scalar::<_, Option<Uuid>>("select group_id from conversations where id = $1").bind(conversation).fetch_optional(&state.db).await?.flatten() {
        Some(g) => Some(g),
        None => {
            let g = task_group(&pol, &who, repo);
            if g.is_some() {
                sqlx::query("update conversations set group_id = $2 where id = $1 and group_id is null").bind(conversation).bind(g).execute(&state.db).await?;
            }
            g
        }
    };
    let rules = RunRules { version: pol.version, task_minutes: Some(fin_num("taskTime")), group };
    // Tasks at once: the person's, then their group's. Waiting runs ahead
    // of this one in line count too, so the line keeps its order.
    let person_limit = fin_num("personTasks");
    let busy = sqlx::query(
        "select count(*) filter (where r.user_id = $2) as mine,
                count(*) filter (where c.group_id = $3) as grp
           from runs r join conversations c on c.id = r.conversation_id
          where r.workspace_id = $1 and r.parent_run_id is null
            and (r.status in ('running', 'paused') or (r.wait_reason is not null and $4::timestamptz is not null and r.created_at < $4))",
    )
    .bind(ws)
    .bind(m.user_id)
    .bind(group)
    .bind(queued_since)
    .fetch_one(&state.db)
    .await?;
    let mine: i64 = busy.try_get("mine")?;
    if mine >= person_limit {
        return Ok(Admit::Wait(rules, format!("{} already has {mine} tasks running, the most at once. This one starts when one finishes.", who.first)));
    }
    if let Some(g) = group.and_then(|g| pol.group(g)) {
        let limit = num(&pol.gval(g, "groupTasks"));
        let n: i64 = busy.try_get("grp")?;
        if n >= limit {
            return Ok(Admit::Wait(rules, format!("{} is running {n} tasks, its most at once. This one starts when one finishes.", g.name)));
        }
    }
    Ok(Admit::Go(rules))
}

/// Who may open a task's pull request, and whether it needs a person's
/// sign-off first. Ok(None): open it. Ok(Some(approval)): it waits for
/// that approval, whose request is now in the reviewers' inbox.
pub async fn may_open_pr(state: &AppState, m: &Member, conversation: Uuid, repo: &str, title: &str) -> AppResult<Option<Uuid>> {
    if m.kind != Kind::Team {
        return Ok(None);
    }
    let ws = m.workspace_id;
    let pol = load(&state.db, ws).await?;
    let who = load_who(&state.db, &pol, ws, m.user_id).await?;
    let e = resolve(&pol, &exceptions(&state.db, ws, Some(m.user_id)).await?, &who);
    let lv = e.get("prOpen").and_then(|r| r.fin.as_str()).unwrap_or("member").to_owned();
    if who.rank() < level(&lv) {
        return Err(AppError::Forbidden(format!("{} may open pull requests in this workspace.", label("prOpen", &lv))));
    }
    let gs: Vec<&Group> = who.groups.iter().filter_map(|id| pol.group(*id)).collect();
    let needs = pol.review_for(&gs, repo);
    if needs == "none" {
        return Ok(None);
    }
    // Signed off already, or waiting.
    let existing = sqlx::query("select id, state from approvals where conversation_id = $1 and kind = 'pr' and state in ('open', 'approved') order by created_at desc limit 1")
        .bind(conversation)
        .fetch_optional(&state.db)
        .await?;
    if let Some(r) = existing {
        let st: String = r.try_get("state")?;
        return Ok(if st == "approved" { None } else { Some(r.try_get("id")?) });
    }
    // Reviewers: teammates in the task's groups (leads for "lead"), else admins.
    let in_groups: Vec<Uuid> = gs.iter().filter(|g| strs(g.own.get("repos")).iter().any(|r| r.eq_ignore_ascii_case(repo))).flat_map(|g| g.members.iter().copied()).collect();
    let leads: Vec<Uuid> = gs.iter().filter_map(|g| g.lead).collect();
    let mut reviewers: Vec<Uuid> = match needs.as_str() {
        "lead" => leads.clone(),
        _ => in_groups.iter().chain(leads.iter()).copied().collect(),
    };
    reviewers.retain(|u| *u != m.user_id);
    if reviewers.is_empty() {
        reviewers = admins(state, ws, m.user_id).await?;
    }
    reviewers.sort();
    reviewers.dedup();
    if reviewers.is_empty() {
        // Nobody else is in the workspace to sign off: say so in the log.
        audit::write(&state.db, Audit::system("policy.review_skipped").workspace(ws).target("task", conversation, Some(repo)).reason(Some("no other person in the workspace can review"))).await?;
        return Ok(None);
    }
    let id = Uuid::now_v7();
    sqlx::query("insert into approvals (id, workspace_id, kind, requested_by, subject, repo, conversation_id, needs) values ($1, $2, 'pr', $3, $4, $5, $6, $7)")
        .bind(id)
        .bind(ws)
        .bind(m.user_id)
        .bind(title)
        .bind(repo.to_ascii_lowercase())
        .bind(conversation)
        .bind(&needs)
        .execute(&state.db)
        .await?;
    let body = format!("{} wants to open a pull request for “{title}” in {repo}. It needs {}.", who.first, label("review", &needs));
    for r in reviewers {
        approval_item(state, ws, r, m.user_id, id, Some(conversation), &body).await?;
    }
    audit::write(&state.db, Audit::person(m.user_id, "policy.review_requested").workspace(ws).target("task", conversation, Some(repo)).after(json!({ "needs": needs, "approval": id }))).await?;
    Ok(Some(id))
}

/// How widely a task may be shared: `off`, `ws` (its workspace) or `link`
/// (anyone who has the link). Someone's own workspace has no policy.
async fn share_level(state: &AppState, m: &Member, conversation: Uuid) -> AppResult<&'static str> {
    if m.kind != Kind::Team {
        return Ok("link");
    }
    let pol = load(&state.db, m.workspace_id).await?;
    let group: Option<Uuid> = sqlx::query_scalar::<_, Option<Uuid>>("select group_id from conversations where id = $1").bind(conversation).fetch_optional(&state.db).await?.flatten();
    let gv = group.and_then(|g| pol.group(g)).map(|g| pol.gval(g, "share").as_str().unwrap_or("ws").to_owned());
    let ws_share = pol.ws.get("share").and_then(Value::as_str).unwrap_or("ws");
    Ok(match strictest(&["off", "ws", "link"], std::iter::once(ws_share).chain(gv.as_deref())) {
        Some("off") => "off",
        Some("link") => "link",
        _ => "ws",
    })
}

/// Whether anyone with the link may open what this task made.
pub async fn may_publish(state: &AppState, m: &Member, conversation: Uuid) -> AppResult<()> {
    if share_level(state, m, conversation).await? != "link" {
        return Err(AppError::Forbidden("This workspace's policy keeps sharing inside the workspace. An admin can allow links for anyone under Admin, Policies, Sharing.".into()));
    }
    Ok(())
}

/// Whether a task page may be shared with its workspace.
pub async fn may_share(state: &AppState, m: &Member, conversation: Uuid) -> AppResult<()> {
    if share_level(state, m, conversation).await? == "off" {
        return Err(AppError::Forbidden("This workspace's policy doesn't allow sharing task pages.".into()));
    }
    Ok(())
}

/// Hosts a person's sandbox may reach while installing, for `repo`: the
/// policy's list plus approved requests. The environment's own list can
/// only narrow this.
pub async fn install_hosts(state: &AppState, m: &Member) -> AppResult<Option<Vec<String>>> {
    if m.kind != Kind::Team {
        return Ok(None);
    }
    let pol = load(&state.db, m.workspace_id).await?;
    let who = load_who(&state.db, &pol, m.workspace_id, m.user_id).await?;
    let e = resolve(&pol, &[], &who);
    let mut hosts = strs(e.get("network").map(|r| &r.fin));
    for (k, s) in grants(state, m.workspace_id, m.user_id).await? {
        if k == "network" && !hosts.contains(&s) {
            hosts.push(s);
        }
    }
    Ok(Some(hosts))
}

// ---------------------------------------------------------------------------
// Jobs: exceptions that end, and transcripts past their retention
// ---------------------------------------------------------------------------

/// Deletes task transcripts and logs older than each workspace's (or the
/// task group's) retention, skipping anything under a legal hold.
pub async fn retention(state: &AppState) -> AppResult<u64> {
    // Team workspaces with their retention; a group's own value wins for its tasks.
    let rows = sqlx::query(
        "with lim as (
           select w.id as ws, coalesce((select (p.value #>> '{}')::int from policies p where p.workspace_id = w.id and p.scope = 'ws' and p.rule = 'retention'), 90) as days
             from workspaces w where w.kind = 'team'
         ), old as (
           select c.id from conversations c join lim on lim.ws = c.workspace_id
            where c.task_state not in ('running', 'needs_you')
              and c.updated_at < now() - make_interval(days => coalesce(
                    (select (p.value #>> '{}')::int from policies p where p.workspace_id = c.workspace_id and p.scope = 'g:' || c.group_id::text and p.rule = 'retention'),
                    lim.days))
              and not exists (select 1 from legal_holds h where h.workspace_id = c.workspace_id and h.lifted_at is null
                                and ((h.kind = 'person' and h.user_id = c.user_id) or (h.kind = 'repo' and lower(h.repo) = lower(c.repo))))
              and exists (select 1 from messages m where m.conversation_id = c.id)
            limit 500
         ), gone_events as (
           delete from run_events e using runs r where r.id = e.run_id and r.conversation_id in (select id from old)
         )
         delete from messages m where m.conversation_id in (select id from old)",
    )
    .execute(&state.db)
    .await?;
    Ok(rows.rows_affected())
}

pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(600));
        let mut n: u64 = 0;
        loop {
            tick.tick().await;
            if let Err(err) = expire_exceptions(&state).await {
                tracing::warn!("ending policy exceptions failed: {err}");
            }
            // Retention once an hour, a batch at a time.
            if n % 6 == 0 {
                match retention(&state).await {
                    Ok(0) => {}
                    Ok(k) => tracing::info!(messages = k, "retention deleted old transcripts"),
                    Err(err) => tracing::warn!("retention job failed: {err}"),
                }
            }
            n += 1;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pol() -> Policy {
        let mut ws = defaults(&json!({}));
        ws.insert("repos".into(), json!(["k/billing-api", "k/kirana-app", "k/design-system"]));
        let pay = Uuid::from_u128(1);
        let mob = Uuid::from_u128(2);
        let mut p_own = Map::new();
        p_own.insert("repos".into(), json!(["k/billing-api"]));
        p_own.insert("providers".into(), json!(["anthropic", "openai"]));
        p_own.insert("personTasks".into(), json!(3));
        p_own.insert("protected".into(), json!(["hotfix/*"]));
        p_own.insert("review".into(), json!("two"));
        let mut m_own = Map::new();
        m_own.insert("repos".into(), json!(["k/kirana-app"]));
        m_own.insert("providers".into(), json!(["anthropic", "openai", "google"]));
        m_own.insert("personTasks".into(), json!(4));
        Policy {
            version: 3,
            ws,
            ws_set: HashSet::new(),
            review: [("k/billing-api".to_owned(), "lead".to_owned()), ("k/kirana-app".to_owned(), "one".to_owned()), ("k/design-system".to_owned(), "none".to_owned())].into_iter().collect(),
            groups: vec![
                Group { id: pay, name: "Payments".into(), colour: "#f00".into(), lead: Some(Uuid::from_u128(9)), members: vec![Uuid::from_u128(10)], own: p_own },
                Group { id: mob, name: "Mobile".into(), colour: "#0f0".into(), lead: None, members: vec![Uuid::from_u128(10)], own: m_own },
            ],
        }
    }

    fn meera(groups: Vec<Uuid>) -> Who {
        Who { id: Uuid::from_u128(10), first: "Meera".into(), role: BaseRole::Member, groups, leads: vec![] }
    }

    #[test]
    fn groups_narrow_and_repositories_add_up() {
        let p = pol();
        let who = meera(vec![Uuid::from_u128(1), Uuid::from_u128(2)]);
        let e = resolve(&p, &[], &who);
        assert_eq!(e["providers"].fin, json!(["anthropic", "openai"]));
        assert_eq!(e["personTasks"].fin, json!(3));
        assert_eq!(e["repos"].fin, json!(["k/billing-api", "k/kirana-app"]));
        assert_eq!(e["protected"].fin, json!(["main", "release/*", "hotfix/*"]));
        assert_eq!(e["personTasks"].layers.len(), 3);
        let gs: Vec<&Group> = p.groups.iter().collect();
        assert_eq!(p.review_for(&gs, "k/kirana-app"), "two");
        assert_eq!(p.review_for(&[], "k/design-system"), "none");
    }

    #[test]
    fn exceptions_loosen_up_to_the_ceiling() {
        let p = pol();
        let who = meera(vec![Uuid::from_u128(1)]);
        let x = Exception { id: Uuid::nil(), user: who.id, rule: "personTasks".into(), value: 50, until: NaiveDate::from_ymd_opt(2027, 1, 10).unwrap(), reason: "launch".into(), by: None };
        let e = resolve(&p, &[x], &who);
        assert_eq!(e["personTasks"].fin, json!(6));
        let today = NaiveDate::from_ymd_opt(2026, 12, 25).unwrap();
        assert!(check_exception(&p, &who, "personTasks", 5, NaiveDate::from_ymd_opt(2027, 1, 10).unwrap(), "launch week", today).is_ok());
        assert!(check_exception(&p, &who, "personTasks", 3, NaiveDate::from_ymd_opt(2027, 1, 10).unwrap(), "launch week", today).unwrap_err().contains("more room"));
        assert!(check_exception(&p, &who, "personTasks", 7, NaiveDate::from_ymd_opt(2027, 1, 10).unwrap(), "launch week", today).unwrap_err().contains("never the workspace"));
        assert!(check_exception(&p, &who, "taskTime", 130, NaiveDate::from_ymd_opt(2027, 1, 10).unwrap(), "x".repeat(5).as_str(), today).is_err());
        assert!(check_exception(&p, &who, "personTasks", 5, NaiveDate::from_ymd_opt(2027, 6, 10).unwrap(), "launch", today).unwrap_err().contains("90 days"));
    }

    #[test]
    fn group_changes_only_narrow() {
        let p = pol();
        let ws = p.ws.clone();
        let g = Uuid::from_u128(1).to_string();
        let c = |rule: &str, value: Value| Change { scope: g.clone(), rule: rule.into(), repo: None, value };
        assert!(validate(&p, &ws, &c("personTasks", json!(7))).unwrap_err().contains("Raise the workspace first"));
        assert!(validate(&p, &ws, &c("personTasks", json!(5))).is_ok());
        assert!(validate(&p, &ws, &c("keys", json!("both"))).is_ok());
        assert!(validate(&p, &ws, &c("start", json!("member"))).is_ok());
        assert!(validate(&p, &ws, &c("providers", json!([]))).unwrap_err().contains("at least one provider"));
        assert!(validate(&p, &ws, &c("review", json!("none"))).is_err());
        assert!(validate(&p, &ws, &c("protected", json!(["lc/x"]))).unwrap_err().contains("lc/"));
        assert!(validate(&p, &ws, &c("taskTime", json!(100))).unwrap_err().contains("steps of 15"));
        let mut narrow = p.clone();
        narrow.ws.insert("start".into(), json!("lead"));
        assert!(validate(&narrow, &narrow.ws, &c("start", json!("member"))).unwrap_err().contains("only narrow"));
        assert!(validate(&p, &ws, &Change { scope: "ws".into(), rule: "network".into(), repo: None, value: json!(["https://x.example"]) }).is_err());
    }

    #[test]
    fn the_checker_traces_like_the_page() {
        let p = pol();
        let who = meera(vec![Uuid::from_u128(1)]);
        let v = evaluate(&p, &[], &who, "pr", "main@k/billing-api");
        assert!(!v.ok);
        assert_eq!(v.why["b"][0], "Blocked by the workspace.");
        let v = evaluate(&p, &[], &who, "pr", "feature@k/billing-api");
        assert!(v.ok && v.cond.is_some());
        let v = evaluate(&p, &[], &who, "pr", "hotfix/upi@k/billing-api");
        assert_eq!(v.why["b"][0], "Blocked by Payments.");
        let v = evaluate(&p, &[], &who, "prov", "google");
        assert_eq!(v.why["b"][0], "Blocked by Payments.");
        let v = evaluate(&p, &[], &who, "par", "4");
        assert!(!v.ok);
        assert_eq!(v.why["b"][0], "Over the limit of 3.");
        let v = evaluate(&p, &[], &who, "repo", "k/kirana-app");
        assert!(!v.ok);
        let viewer = Who { role: BaseRole::Viewer, ..who.clone() };
        assert_eq!(evaluate(&p, &[], &viewer, "repo", "k/billing-api").why["b"][0], "Blocked by role.");
    }

    #[test]
    fn sign_offs_count_as_the_rule_asks() {
        let a = Uuid::from_u128(1);
        let b = Uuid::from_u128(2);
        assert!(enough("one", &[(a, false)]));
        assert!(!enough("lead", &[(a, false)]));
        assert!(enough("lead", &[(a, true)]));
        assert!(!enough("two", &[(a, true)]));
        assert!(!enough("two", &[(a, false), (b, false)]));
        assert!(enough("two", &[(a, false), (b, true)]));
    }

    #[test]
    fn branch_and_host_checks() {
        assert!(glob("release/*", "release/2.4") && !glob("release/*", "main") && glob("main", "main"));
        assert!(valid_branch_pattern("release/*").is_ok());
        assert!(valid_branch_pattern("rel*ease").is_err());
        assert!(valid_branch_pattern("").is_err());
        assert!(valid_host("registry.example.com").is_ok());
        assert!(valid_host("https://x.com").is_err());
        assert!(valid_host("localhost").is_err());
    }
}

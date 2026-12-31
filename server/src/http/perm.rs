//! Who may do what. Every endpoint asks here: the signed-in person
//! (`authed`), their place in a workspace (`member`) and whether that place
//! allows a permission (`Member::require`). Tasks have their own check
//! (`task`), and so does the agent when it opens a repository
//! (`repo_allowed`).
//!
//! The permissions are the 23 roles are built from. The four
//! built-in roles are fixed here; a custom role (the `roles` table) given to
//! someone replaces what their built-in role allows until it ends.

use axum::http::HeaderMap;
use serde::Serialize;
use sqlx::{PgExecutor, Row};
use uuid::Uuid;

use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

/// One permission, by the key the roles design uses.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum Perm {
    /// See tasks in their groups.
    TaskRead,
    /// Start tasks (in repositories their groups can open).
    TaskStart,
    /// See every task in the workspace.
    TaskAll,
    /// Stop anyone's task in their groups.
    TaskStop,
    /// Edit setup commands and the network allowlist.
    RepoEnv,
    /// Add and rotate repository secrets.
    RepoSecrets,
    /// Change the values live sites get.
    RepoLive,
    /// Connect new repositories.
    RepoConnect,
    /// Open pull requests from finished tasks.
    PrOpen,
    /// Approve for their group.
    PrApprove,
    /// Open pull requests to release/* branches.
    PrRelease,
    /// Invite people.
    MemberInvite,
    /// Change roles and groups.
    MemberRoles,
    /// Suspend and remove people.
    MemberRemove,
    /// Manage service accounts and tokens.
    MemberTokens,
    /// Transfer ownership or delete the workspace (Owner only).
    Ownership,
    /// See usage and spend.
    BillingUsage,
    /// Change plan, budgets and payment.
    BillingManage,
    /// See policies.
    PolicyRead,
    /// Change policies and give exceptions.
    PolicyEdit,
    /// Change single sign-on and SCIM.
    PolicySso,
    /// Read the audit log.
    AuditRead,
    /// Export the audit log.
    AuditExport,
}

pub const ALL_PERMS: [Perm; 23] = [
    Perm::TaskRead,
    Perm::TaskStart,
    Perm::TaskAll,
    Perm::TaskStop,
    Perm::RepoEnv,
    Perm::RepoSecrets,
    Perm::RepoLive,
    Perm::RepoConnect,
    Perm::PrOpen,
    Perm::PrApprove,
    Perm::PrRelease,
    Perm::MemberInvite,
    Perm::MemberRoles,
    Perm::MemberRemove,
    Perm::MemberTokens,
    Perm::Ownership,
    Perm::BillingUsage,
    Perm::BillingManage,
    Perm::PolicyRead,
    Perm::PolicyEdit,
    Perm::PolicySso,
    Perm::AuditRead,
    Perm::AuditExport,
];

impl Perm {
    pub const fn key(self) -> &'static str {
        match self {
            Perm::TaskRead => "t.read",
            Perm::TaskStart => "t.start",
            Perm::TaskAll => "t.all",
            Perm::TaskStop => "t.stop",
            Perm::RepoEnv => "r.env",
            Perm::RepoSecrets => "r.secrets",
            Perm::RepoLive => "r.live",
            Perm::RepoConnect => "r.connect",
            Perm::PrOpen => "p.open",
            Perm::PrApprove => "p.approve",
            Perm::PrRelease => "p.release",
            Perm::MemberInvite => "m.invite",
            Perm::MemberRoles => "m.roles",
            Perm::MemberRemove => "m.remove",
            Perm::MemberTokens => "m.tokens",
            Perm::Ownership => "m.owner",
            Perm::BillingUsage => "b.usage",
            Perm::BillingManage => "b.manage",
            Perm::PolicyRead => "po.read",
            Perm::PolicyEdit => "po.edit",
            Perm::PolicySso => "po.sso",
            Perm::AuditRead => "a.read",
            Perm::AuditExport => "a.export",
        }
    }

    /// The area the roles builder files it under.
    pub const fn area(self) -> &'static str {
        match self {
            Perm::TaskRead | Perm::TaskStart | Perm::TaskAll | Perm::TaskStop => "tasks",
            Perm::RepoEnv | Perm::RepoSecrets | Perm::RepoLive | Perm::RepoConnect => "repos",
            Perm::PrOpen | Perm::PrApprove | Perm::PrRelease => "prs",
            Perm::MemberInvite | Perm::MemberRoles | Perm::MemberRemove | Perm::MemberTokens | Perm::Ownership => "members",
            Perm::BillingUsage | Perm::BillingManage => "billing",
            Perm::PolicyRead | Perm::PolicyEdit | Perm::PolicySso => "policies",
            Perm::AuditRead | Perm::AuditExport => "audit",
        }
    }

    /// 0 plain, 1 notable, 2 wide reach, 3 Owner only.
    pub const fn risk(self) -> u8 {
        match self {
            Perm::Ownership => 3,
            Perm::MemberRoles | Perm::MemberRemove | Perm::BillingManage | Perm::PolicyEdit | Perm::PolicySso => 2,
            Perm::TaskAll
            | Perm::RepoEnv
            | Perm::RepoSecrets
            | Perm::RepoLive
            | Perm::RepoConnect
            | Perm::PrRelease
            | Perm::MemberTokens
            | Perm::AuditRead
            | Perm::AuditExport => 1,
            _ => 0,
        }
    }

    pub fn from_key(key: &str) -> Option<Perm> {
        ALL_PERMS.into_iter().find(|p| p.key() == key)
    }

    const fn bit(self) -> u32 {
        1 << (self as u8)
    }
}

/// A set of permissions, one bit each.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Perms(u32);

impl Perms {
    pub const fn of(list: &[Perm]) -> Perms {
        let mut bits = 0;
        let mut i = 0;
        while i < list.len() {
            bits |= list[i].bit();
            i += 1;
        }
        Perms(bits)
    }

    pub const fn has(self, p: Perm) -> bool {
        self.0 & p.bit() != 0
    }

    pub fn keys(self) -> Vec<&'static str> {
        ALL_PERMS.into_iter().filter(|p| self.has(*p)).map(Perm::key).collect()
    }

    /// From stored keys; unknown keys are dropped, and a custom role never
    /// carries Transfer ownership.
    pub fn from_keys<S: AsRef<str>>(keys: &[S]) -> Perms {
        let mut bits = 0;
        for k in keys {
            if let Some(p) = Perm::from_key(k.as_ref()) {
                if p != Perm::Ownership {
                    bits |= p.bit();
                }
            }
        }
        Perms(bits)
    }
}

const ALL: Perms = Perms::of(&ALL_PERMS);

/// The four built-in roles.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum BaseRole {
    Owner,
    Admin,
    Member,
    Viewer,
}

impl BaseRole {
    pub const fn key(self) -> &'static str {
        match self {
            BaseRole::Owner => "owner",
            BaseRole::Admin => "admin",
            BaseRole::Member => "member",
            BaseRole::Viewer => "viewer",
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            BaseRole::Owner => "Owner",
            BaseRole::Admin => "Admin",
            BaseRole::Member => "Member",
            BaseRole::Viewer => "Viewer",
        }
    }

    pub fn parse(s: &str) -> Option<BaseRole> {
        match s.to_ascii_lowercase().as_str() {
            "owner" => Some(BaseRole::Owner),
            "admin" => Some(BaseRole::Admin),
            "member" => Some(BaseRole::Member),
            "viewer" => Some(BaseRole::Viewer),
            _ => None,
        }
    }

    /// What the role allows, as the roles design lists it.
    pub const fn perms(self) -> Perms {
        match self {
            BaseRole::Owner => ALL,
            BaseRole::Admin => Perms(ALL.0 & !Perm::Ownership.bit() & !Perm::BillingManage.bit()),
            BaseRole::Member => Perms::of(&[Perm::TaskRead, Perm::TaskStart, Perm::PrOpen, Perm::BillingUsage, Perm::PolicyRead]),
            BaseRole::Viewer => Perms::of(&[Perm::TaskRead, Perm::PolicyRead]),
        }
    }

    pub const ALL: [BaseRole; 4] = [BaseRole::Owner, BaseRole::Admin, BaseRole::Member, BaseRole::Viewer];
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Personal,
    Team,
}

/// The signed-in person, as the session check found them.
#[derive(Clone, Debug)]
pub struct Authed {
    pub user_id: Uuid,
    pub session_id: Option<Uuid>,
}

/// Checks the request's sign-in. Every endpoint starts here.
pub async fn authed(state: &AppState, headers: &HeaderMap) -> AppResult<Authed> {
    let token = super::token_from_request(headers).ok_or(AppError::Unauthorized)?;
    if super::tokens::is_api_token(token) {
        return super::tokens::authed(state, token).await;
    }
    super::session::check(state, token).await
}

/// Someone's place in one workspace.
#[derive(Clone, Debug)]
pub struct Member {
    pub workspace_id: Uuid,
    pub user_id: Uuid,
    pub kind: Kind,
    pub role: BaseRole,
    /// A custom role in force: its id and name.
    pub custom_role: Option<(Uuid, String)>,
    pub perms: Perms,
}

impl Member {
    pub fn can(&self, p: Perm) -> bool {
        self.perms.has(p)
    }

    pub fn require(&self, p: Perm) -> AppResult<()> {
        if self.can(p) {
            Ok(())
        } else {
            Err(AppError::Forbidden(format!("your role here doesn't allow this ({})", p.key())))
        }
    }

    /// Owners and admins: the only people who see the admin console's data.
    pub fn is_admin(&self) -> bool {
        matches!(self.role, BaseRole::Owner | BaseRole::Admin)
    }

    pub fn require_admin(&self) -> AppResult<()> {
        if self.is_admin() {
            Ok(())
        } else {
            Err(AppError::Forbidden("only owners and admins can do this".into()))
        }
    }
}

/// The columns and joins that make a Member, for both queries below.
macro_rules! member_columns {
    () => {
        "w.kind, m.role, m.status, r.id as custom_id, r.name as custom_name, r.permissions
           from workspace_members m
           join workspaces w on w.id = m.workspace_id
           left join role_assignments ra
                  on ra.workspace_id = m.workspace_id and ra.user_id = m.user_id
                 and (ra.expires_at is null or ra.expires_at > now())
           left join roles r on r.id = ra.role_id"
    };
}

/// The person's active place in a workspace, or 403. A service account
/// (not a member) gets the role it was made with.
pub async fn member<'e, E: PgExecutor<'e>>(db: E, workspace_id: Uuid, user_id: Uuid) -> AppResult<Member> {
    let row = sqlx::query(concat!(
        "select ",
        member_columns!(),
        " where m.workspace_id = $1 and m.user_id = $2
         union all
         select 'team', sa.role, case when sa.revoked_at is null and sa.expires_at > now() then 'active' else 'removed' end,
                r.id, r.name, r.permissions
           from service_accounts sa left join roles r on r.id = sa.role_id
          where sa.workspace_id = $1 and sa.user_id = $2
         limit 1"
    ))
    .bind(workspace_id)
    .bind(user_id)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| AppError::Forbidden("you're not in this workspace".into()))?;
    let m = member_from(&row, workspace_id, user_id)?;
    // The Owner is the break-glass account: a wrong list never locks the workspace out for good.
    if m.kind == Kind::Team && m.role != BaseRole::Owner {
        super::security::ip_gate_pool(workspace_id, user_id).await?;
    }
    Ok(m)
}

tokio::task_local! {
    /// The workspace an API token belongs to, for the request it made.
    pub static PINNED: Uuid;
}

fn member_from(row: &sqlx::postgres::PgRow, workspace_id: Uuid, user_id: Uuid) -> AppResult<Member> {
    let status: String = row.try_get("status")?;
    match status.as_str() {
        "active" => {}
        "suspended" => return Err(AppError::Forbidden("your access to this workspace is suspended".into())),
        _ => return Err(AppError::Forbidden("you're not in this workspace".into())),
    }
    let role = BaseRole::parse(&row.try_get::<String, _>("role")?).unwrap_or(BaseRole::Viewer);
    let kind = if row.try_get::<String, _>("kind")? == "personal" { Kind::Personal } else { Kind::Team };
    let custom: Option<Uuid> = row.try_get("custom_id")?;
    let (custom_role, perms) = match custom {
        // The Owner keeps everything; a custom role never replaces it.
        Some(id) if role != BaseRole::Owner => {
            let keys: Vec<String> = row.try_get("permissions")?;
            (Some((id, row.try_get("custom_name")?)), Perms::from_keys(&keys))
        }
        _ => (None, role.perms()),
    };
    Ok(Member { workspace_id, user_id, kind, role, custom_role, perms })
}

/// The person's current workspace (the sidebar's switcher), falling back to
/// their personal one.
pub async fn current_workspace(state: &AppState, user_id: Uuid) -> AppResult<Uuid> {
    let row = sqlx::query(
        "select coalesce(
                  (select m.workspace_id from users u join workspace_members m
                      on m.workspace_id = u.current_workspace_id and m.user_id = u.id and m.status = 'active'
                    where u.id = $1),
                  (select id from workspaces where created_by = $1 and kind = 'personal')) as id",
    )
    .bind(user_id)
    .fetch_one(&state.db)
    .await?;
    match row.try_get::<Option<Uuid>, _>("id")? {
        Some(id) => Ok(id),
        None => super::workspaces::ensure_personal(&state.db, user_id).await,
    }
}

/// Each person's current workspace and place in it, for a short while: the
/// task list asks on every load. Any change to roles, status, the current
/// workspace or custom roles clears it (`changed`), so it is never staler
/// than CURRENT_FRESH.
static CURRENT: std::sync::LazyLock<dashmap::DashMap<Uuid, (Member, std::time::Instant)>> = std::sync::LazyLock::new(dashmap::DashMap::new);
const CURRENT_FRESH: std::time::Duration = std::time::Duration::from_secs(30);

/// Something that decides people's access changed: forget what was cached.
pub fn changed() {
    CURRENT.clear();
}

/// The signed-in person in their current workspace (one query, cached).
pub async fn current(state: &AppState, auth: &Authed) -> AppResult<Member> {
    // An API token works in its own workspace only.
    if let Ok(ws) = PINNED.try_with(|w| *w) {
        return member(&state.db, ws, auth.user_id).await;
    }
    let hit = CURRENT.get(&auth.user_id).filter(|h| h.1.elapsed() < CURRENT_FRESH).map(|h| h.0.clone());
    let m = match hit {
        Some(m) => m,
        None => {
            let m = current_uncached(state, auth).await?;
            CURRENT.insert(auth.user_id, (m.clone(), std::time::Instant::now()));
            m
        }
    };
    if m.kind == Kind::Team && m.role != BaseRole::Owner {
        super::security::ip_gate(&state.db, m.workspace_id, m.user_id).await?;
        // Enforced single sign-on: other sign-ins don't get in.
        super::sso_enforce::gate(state, &m, auth).await?;
    }
    Ok(m)
}

async fn current_uncached(state: &AppState, auth: &Authed) -> AppResult<Member> {
    let row = sqlx::query(concat!(
        "select m.workspace_id, ",
        member_columns!(),
        " where m.user_id = $1 and m.workspace_id = coalesce(
                  (select x.workspace_id from users u join workspace_members x
                      on x.workspace_id = u.current_workspace_id and x.user_id = u.id and x.status = 'active'
                    where u.id = $1),
                  (select id from workspaces where created_by = $1 and kind = 'personal'))"
    ))
    .bind(auth.user_id)
    .fetch_optional(&state.db)
    .await?;
    match row {
        Some(r) => member_from(&r, r.try_get("workspace_id")?, auth.user_id),
        // No personal workspace yet (an account made before workspaces).
        None => {
            let ws = current_workspace(state, auth.user_id).await?;
            member(&state.db, ws, auth.user_id).await
        }
    }
}

/// Repositories (lower-case owner/name) the person's groups may open.
pub async fn group_repos<'e, E: PgExecutor<'e>>(db: E, workspace_id: Uuid, user_id: Uuid) -> AppResult<Vec<String>> {
    let rows = sqlx::query(
        "select distinct lower(gr.repo) as repo
           from group_members gm
           join groups g on g.id = gm.group_id
           join group_repos gr on gr.group_id = gm.group_id
          where g.workspace_id = $1 and gm.user_id = $2
         union
         select lower(r) from service_accounts sa, unnest(sa.repos) r
          where sa.workspace_id = $1 and sa.user_id = $2 and sa.revoked_at is null
         union
         select lower(repo) from repo_grants where workspace_id = $1 and user_id = $2 and expires_at > now()",
    )
    .bind(workspace_id)
    .bind(user_id)
    .fetch_all(db)
    .await?;
    rows.iter().map(|r| r.try_get("repo").map_err(Into::into)).collect()
}

/// Which repositories the person's agents may open in this workspace:
/// `None` means any their GitHub account reaches (a personal workspace);
/// in a team workspace, only those of their groups.
pub async fn allowed_repos(state: &AppState, m: &Member) -> AppResult<Option<Vec<String>>> {
    match m.kind {
        Kind::Personal => Ok(None),
        Kind::Team => Ok(Some(group_repos(&state.db, m.workspace_id, m.user_id).await?)),
    }
}

/// Whether `repo` (owner/name) is one the list allows.
pub fn repo_in(allowed: &Option<Vec<String>>, repo: &str) -> bool {
    match allowed {
        None => true,
        Some(list) => {
            let repo = repo.to_ascii_lowercase();
            list.iter().any(|r| *r == repo)
        }
    }
}

/// The agent may open `repo` for this person in this workspace.
pub async fn repo_allowed(state: &AppState, m: &Member, repo: &str) -> AppResult<()> {
    if m.kind == Kind::Personal {
        // Nobody else decides here, so it is what their GitHub account opens.
        return match super::repo_list::may_open(state, m.user_id, repo).await? {
            true => Ok(()),
            false => Err(AppError::Forbidden(format!("your GitHub account can't open {repo}"))),
        };
    }
    if repo_in(&allowed_repos(state, m).await?, repo) {
        Ok(())
    } else {
        Err(AppError::Forbidden(format!("none of your groups can open {repo}; an admin can add it to one")))
    }
}

/// What someone wants to do with a task.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TaskAccess {
    /// Read it: the transcript, files and changes.
    Read,
    /// Change it: send messages, edit files, rename, delete. Its starter only.
    Write,
    /// Stop its run.
    Stop,
    /// Open a pull request from it. Its starter only.
    OpenPr,
    /// Edit its files: its starter, or an editor invited into its shared
    /// thread who may still start tasks on its repository.
    Edit,
}

/// A task the person may reach.
#[derive(Clone, Debug)]
pub struct Task {
    pub owner_id: Uuid,
    pub workspace_id: Uuid,
    pub repo: Option<String>,
    pub member: Member,
}

impl Task {
    pub fn is_mine(&self) -> bool {
        self.owner_id == self.member.user_id
    }
}

/// Finds a task and checks the person may do `access` with it.
pub async fn task(state: &AppState, auth: &Authed, id: Uuid, access: TaskAccess) -> AppResult<Task> {
    let row = sqlx::query("select user_id, workspace_id, repo from conversations where id = $1")
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("no such task".into()))?;
    let owner_id: Uuid = row.try_get("user_id")?;
    let workspace_id: Option<Uuid> = row.try_get("workspace_id")?;
    let workspace_id = match workspace_id {
        Some(ws) => ws,
        None => current_workspace(state, owner_id).await?,
    };
    let repo: Option<String> = row.try_get::<Option<String>, _>("repo")?.filter(|r| !r.is_empty());
    let member = match member(&state.db, workspace_id, auth.user_id).await {
        Ok(m) => m,
        // Someone outside the workspace learns nothing about the task.
        Err(AppError::Forbidden(_)) if owner_id != auth.user_id => return Err(AppError::NotFound("no such task".into())),
        Err(e) => return Err(e),
    };
    let task = Task { owner_id, workspace_id, repo, member };
    let mine = task.is_mine();
    let m = &task.member;
    let in_my_groups = || async {
        match &task.repo {
            Some(repo) => Ok::<bool, AppError>(repo_in(&Some(group_repos(&state.db, workspace_id, auth.user_id).await?), repo)),
            None => Ok(false),
        }
    };
    let ok = match access {
        TaskAccess::Read => {
            (mine && m.can(Perm::TaskRead))
                || m.can(Perm::TaskAll)
                || (m.can(Perm::TaskRead) && in_my_groups().await?)
                // Invited into the task's shared thread.
                || (m.can(Perm::TaskRead) && crate::delta::is_member(&state.db, id, auth.user_id).await?)
        }
        TaskAccess::Edit => {
            (mine && m.can(Perm::TaskStart))
                || (m.can(Perm::TaskStart)
                    && crate::delta::is_editor(&state.db, id, auth.user_id).await?
                    && (task.repo.is_none() || m.can(Perm::TaskAll) || in_my_groups().await?))
        }
        TaskAccess::Write => mine && m.can(Perm::TaskStart),
        TaskAccess::OpenPr => mine && m.can(Perm::PrOpen),
        TaskAccess::Stop => mine || m.is_admin() || (m.can(Perm::TaskStop) && in_my_groups().await?),
    };
    if ok {
        Ok(task)
    } else if access == TaskAccess::Read || !(mine || m.can(Perm::TaskAll)) {
        Err(AppError::NotFound("no such task".into()))
    } else {
        Err(AppError::Forbidden("your role here doesn't allow this".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn built_in_roles_match_the_design() {
        assert_eq!(BaseRole::Owner.perms().keys().len(), 23);
        let admin = BaseRole::Admin.perms();
        assert!(!admin.has(Perm::Ownership) && !admin.has(Perm::BillingManage));
        assert_eq!(admin.keys().len(), 21);
        assert_eq!(BaseRole::Member.perms().keys(), vec!["t.read", "t.start", "p.open", "b.usage", "po.read"]);
        assert_eq!(BaseRole::Viewer.perms().keys(), vec!["t.read", "po.read"]);
        assert!(!BaseRole::Viewer.perms().has(Perm::TaskStart));
    }

    #[test]
    fn custom_roles_never_carry_ownership() {
        let p = Perms::from_keys(&["t.read", "m.owner", "nope", "a.read"]);
        assert_eq!(p.keys(), vec!["t.read", "a.read"]);
    }

    #[test]
    fn repo_lists_compare_without_case() {
        let allowed = Some(vec!["kirana-labs/billing-api".to_owned()]);
        assert!(repo_in(&allowed, "Kirana-Labs/Billing-API"));
        assert!(!repo_in(&allowed, "kirana-labs/dukaan-web"));
        assert!(repo_in(&None, "anyone/anything"));
    }
}

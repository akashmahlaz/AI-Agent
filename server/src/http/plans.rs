//! What each plan includes, enforced when a task starts: tasks at once and
//! members. Its credits are counted in `credits.rs`. Every plan has the same
//! agent. `GET /plans` gives these numbers to the pages that show them.
//!
//! | Plan       | Tasks at once    | Credits a month        | Members   |
//! |------------|------------------|------------------------|-----------|
//! | Free       | 1                | 100                    | 1         |
//! | Starter    | 2                | 300                    | 1         |
//! | Pro        | 3                | 1,500                  | 1         |
//! | Team       | 6 per member     | 2,500 a member, pooled | any       |
//! | Team trial | 6 per member     | 500, once              | up to 10  |
//! | Enterprise | set by policies  | 2,500 a member, pooled | any       |
//!
//! A trial that has ended counts as Free until someone picks a plan.
//! Workspaces in a company (enterprise) account count as Enterprise.

use axum::{Json, Router, routing::get};
use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use crate::{http::error::AppResult, state::AppState};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Plan {
    Free,
    Starter,
    Pro,
    Team,
    Trial,
    Enterprise,
}

impl Plan {
    pub fn key(self) -> &'static str {
        match self {
            Plan::Free => "free",
            Plan::Starter => "starter",
            Plan::Pro => "pro",
            Plan::Team => "team",
            Plan::Trial => "trial",
            Plan::Enterprise => "enterprise",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Plan::Free => "Free",
            Plan::Starter => "Starter",
            Plan::Pro => "Pro",
            Plan::Team => "Team",
            Plan::Trial => "Team trial",
            Plan::Enterprise => "Enterprise",
        }
    }

    /// Tasks at once: (count, per member). None: the workspace's policies set it.
    pub fn tasks_at_once(self) -> Option<(i64, bool)> {
        match self {
            Plan::Free => Some((1, false)),
            Plan::Starter => Some((2, false)),
            Plan::Pro => Some((3, false)),
            Plan::Team | Plan::Trial => Some((6, true)),
            Plan::Enterprise => None,
        }
    }

    /// Most people in the workspace. None: no limit (each seat is billed).
    pub fn max_members(self) -> Option<i64> {
        match self {
            Plan::Free | Plan::Starter | Plan::Pro => Some(1),
            Plan::Trial => Some(10),
            Plan::Team | Plan::Enterprise => None,
        }
    }

    /// Days of task history the plan keeps.
    pub fn history_days(self) -> Option<i64> {
        match self {
            Plan::Free => Some(7),
            Plan::Starter => Some(14),
            Plan::Pro => Some(30),
            Plan::Team | Plan::Trial => Some(90),
            Plan::Enterprise => None,
        }
    }
}

/// The plan in force: the stored plan, a company account's workspaces as
/// Enterprise, and an ended trial as Free.
pub fn effective(plan: &str, enterprise: bool, trial_ends_at: Option<DateTime<Utc>>, now: DateTime<Utc>) -> Plan {
    if enterprise || plan == "enterprise" {
        return Plan::Enterprise;
    }
    match plan {
        "starter" => Plan::Starter,
        "pro" => Plan::Pro,
        "team" => Plan::Team,
        "trial" if trial_ends_at.is_some_and(|t| t > now) => Plan::Trial,
        _ => Plan::Free,
    }
}

pub async fn of(db: &sqlx::PgPool, ws: Uuid) -> AppResult<Plan> {
    Ok(since(db, ws).await?.0)
}

/// The plan in force, and when it began: its months are counted from then.
pub async fn since(db: &sqlx::PgPool, ws: Uuid) -> AppResult<(Plan, Option<DateTime<Utc>>)> {
    let r = sqlx::query("select case when plan_until < now() then 'free' else plan end as plan, enterprise_id is not null as ent, trial_ends_at, plan_since from workspaces where id = $1").bind(ws).fetch_optional(db).await?;
    Ok(match r {
        Some(r) => (effective(&r.try_get::<String, _>("plan")?, r.try_get("ent")?, r.try_get("trial_ends_at")?, Utc::now()), r.try_get("plan_since")?),
        None => (Plan::Free, None),
    })
}

/// The plan check when a task starts, after the policies. Some(reason):
/// the task waits in line. `queued_since`: when it joined the line, so
/// runs waiting longer go first.
pub async fn gate(state: &AppState, ws: Uuid, queued_since: DateTime<Utc>) -> AppResult<Option<String>> {
    let plan = of(&state.db, ws).await?;
    let seats = if matches!(plan, Plan::Team | Plan::Trial) { super::billing::seats(&state.db, ws).await?.max(1) } else { 1 };
    if let Some((n, per_member)) = plan.tasks_at_once() {
        let limit = if per_member { n * seats } else { n };
        let busy: i64 = sqlx::query_scalar(
            "select count(*) from runs
              where workspace_id = $1 and parent_run_id is null
                and (status in ('running', 'paused') or (wait_reason is not null and status = 'queued' and created_at < $2))",
        )
        .bind(ws)
        .bind(queued_since)
        .fetch_one(&state.db)
        .await?;
        if busy >= limit {
            let what = if limit == 1 { "1 task at a time".to_owned() } else { format!("{limit} tasks at once") };
            return Ok(Some(format!("The {} plan runs {what}. This one starts when one finishes.", plan.name())));
        }
    }
    Ok(None)
}

/// A new member would go past the plan's limit: the words to say why.
pub async fn member_room(db: &sqlx::PgPool, ws: Uuid, adding: i64) -> AppResult<Option<String>> {
    let plan = of(db, ws).await?;
    // A paid team has the seats it pays for.
    let paid = if plan == Plan::Team {
        match super::checkout::paid_seats(db, ws).await? {
            Some(n) => Some(n),
            None => super::checkout::gift_seats(db, ws).await?,
        }
    } else {
        None
    };
    let Some(max) = paid.or(plan.max_members()) else { return Ok(None) };
    let now: i64 = sqlx::query_scalar(
        "select (select count(*) from workspace_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.status = 'active' and not u.is_service)
              + (select count(*) from workspace_invites where workspace_id = $1 and status = 'pending' and expires_at > now())",
    )
    .bind(ws)
    .fetch_one(db)
    .await?;
    if now + adding > max {
        return Ok(Some(match plan {
            Plan::Team => format!("Your plan has {max} {}, invites included. Add seats in Billing first.", if max == 1 { "seat" } else { "seats" }),
            Plan::Trial => format!("The Team trial is for up to {max} members, invites included. Choose the Team plan to add more."),
            _ => format!("The {} plan is for one person. Create a team workspace to invite people.", plan.name()),
        }));
    }
    Ok(None)
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/plans", get(list))
}

/// GET /plans: what each plan includes and costs, as the server enforces it.
async fn list() -> Json<Value> {
    use super::{checkout::unit_cents, credits};
    let given = crate::agent::ours::allowance();
    let plans: Vec<Value> = [Plan::Free, Plan::Starter, Plan::Pro, Plan::Team, Plan::Trial, Plan::Enterprise]
        .into_iter()
        .map(|p| {
            let (n, per) = given.of(p);
            json!({
                "key": p.key(), "name": p.name(),
                "tasksAtOnce": p.tasks_at_once().map(|(n, per)| json!({ "count": n, "perMember": per })),
                "credits": { "count": n, "perMember": per },
                "monthlyCents": matches!(p, Plan::Starter | Plan::Pro | Plan::Team).then(|| unit_cents(p.key(), false)),
                "yearlyCents": matches!(p, Plan::Starter | Plan::Pro | Plan::Team).then(|| unit_cents(p.key(), true)),
                "maxMembers": p.max_members(), "historyDays": p.history_days(),
            })
        })
        .collect();
    Json(json!({ "plans": plans, "packs": credits::PACKS.map(|d| json!({ "dollars": d, "credits": d * credits::PER_DOLLAR })) }))
}

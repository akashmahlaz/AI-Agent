//! The admin overview's live parts (org.html → /admin): the board of tasks
//! running and ready in a lane per group, what needs an admin (wide
//! network rules, repositories without a person's approval, members who
//! sign in around single sign-on) with a week's snooze, and the Manage
//! cards' status lines.

use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    perm,
    policy,
};
use crate::{http::error::AppResult, state::AppState};

/// The parts the overview adds to GET /workspaces/{id}/overview.
pub async fn live_parts(state: &AppState, ws: Uuid) -> AppResult<Value> {
    let db = &state.db;
    // Groups and their run hours this month (a task's group, else its starter's first group).
    let groups = sqlx::query(
        "select g.id, g.name, g.colour,
                coalesce((select (sum(extract(epoch from coalesce(r.completed_at, now()) - r.started_at - make_interval(secs => r.paused_ms / 1000.0)) * r.hours_factor) / 3600.0)::float8
                            from runs r join conversations c on c.id = r.conversation_id
                           where r.workspace_id = $1 and r.created_at >= date_trunc('month', now()) and r.started_at is not null
                             and coalesce(c.group_id, (select gm.group_id from group_members gm join groups g2 on g2.id = gm.group_id
                                                        where gm.user_id = c.user_id and g2.workspace_id = $1 order by gm.added_at limit 1)) = g.id), 0) as hours
           from groups g where g.workspace_id = $1 order by lower(g.name)",
    )
    .bind(ws)
    .fetch_all(db)
    .await?;
    let groups: Vec<Value> = groups
        .iter()
        .map(|r| Ok(json!({ "id": r.try_get::<Uuid, _>("id")?, "n": r.try_get::<String, _>("name")?, "c": r.try_get::<String, _>("colour")?, "hours": r.try_get::<f64, _>("hours")?.round() })))
        .collect::<AppResult<_>>()?;

    // Tasks working now, and those ready for review without a pull request.
    let tasks = sqlx::query(
        "select c.id, c.title, c.repo, c.task_state, c.team_state, c.updated_at,
                coalesce(nullif(u.display_name, ''), u.email) as by,
                coalesce(c.group_id, (select gm.group_id from group_members gm join groups g on g.id = gm.group_id
                                       where gm.user_id = c.user_id and g.workspace_id = $1 order by gm.added_at limit 1)) as grp,
                (select min(r.started_at) from runs r where r.conversation_id = c.id and r.status in ('running', 'paused')) as since
           from conversations c join users u on u.id = c.user_id
          where c.workspace_id = $1 and (c.task_state in ('running', 'needs_you') or (c.task_state = 'ready_for_review' and c.pr_number is null))
          order by c.updated_at desc limit 80",
    )
    .bind(ws)
    .fetch_all(db)
    .await?;
    let now = chrono::Utc::now();
    let tasks: Vec<Value> = tasks
        .iter()
        .map(|r| {
            let state: String = r.try_get("task_state")?;
            let team: Value = r.try_get("team_state")?;
            // Which agents are working: the team state's agents marked running.
            let busy: Vec<String> = team.as_object().map(|m| m.iter().filter(|(_, v)| v.as_str() == Some("run") || v["state"].as_str() == Some("run")).map(|(k, _)| k.clone()).collect()).unwrap_or_default();
            let since: Option<chrono::DateTime<chrono::Utc>> = r.try_get("since")?;
            Ok(json!({
                "id": r.try_get::<Uuid, _>("id")?,
                "t": r.try_get::<String, _>("title")?,
                "r": r.try_get::<Option<String>, _>("repo")?.map(|x| x.rsplit('/').next().unwrap_or(&x).to_owned()).unwrap_or_default(),
                "by": r.try_get::<String, _>("by")?,
                "g": r.try_get::<Option<Uuid>, _>("grp")?,
                "m": since.map(|s| (now - s).num_minutes().max(0)).unwrap_or(0),
                "st": if state == "ready_for_review" { "ready" } else { "run" },
                "busy": busy,
            }))
        })
        .collect::<AppResult<_>>()?;
    let merged: i64 = sqlx::query_scalar("select count(*) from conversations where workspace_id = $1 and merged_at >= date_trunc('month', now())").bind(ws).fetch_one(db).await?;

    // What needs an admin, less what an admin snoozed.
    let snoozed: Vec<String> = sqlx::query_scalar("select key from overview_snoozes where workspace_id = $1 and until > now()").bind(ws).fetch_all(db).await?;
    let wide = sqlx::query("select repo, host from environment_hosts where workspace_id = $1 and host like '*%' order by added_at desc limit 1").bind(ws).fetch_optional(db).await?;
    let net = match wide {
        Some(r) => Some(json!({ "repo": r.try_get::<String, _>("repo")?.rsplit('/').next().unwrap_or("").to_owned(), "host": r.try_get::<String, _>("host")? })),
        None => None,
    };
    let pol = policy::load(db, ws).await?;
    let bare: Vec<String> = pol.review.iter().filter(|(_, v)| v.as_str() == "none").map(|(r, _)| r.rsplit('/').next().unwrap_or(r).to_owned()).collect();
    let sso_on: Option<String> = sqlx::query_scalar("select provider from sso_connections where workspace_id = $1 and enabled").bind(ws).fetch_optional(db).await?;
    // Members whose latest sign-in went around single sign-on.
    let around: i64 = if sso_on.is_some() {
        sqlx::query_scalar(
            "select count(*) from workspace_members m
              where m.workspace_id = $1 and m.status = 'active'
                and (select a.after->>'method' from audit_logs a where a.user_id = m.user_id and a.workspace_id is null and a.category = 'signin'
                      order by a.created_at desc limit 1) in ('github', 'google', 'password')",
        )
        .bind(ws)
        .fetch_one(db)
        .await?
    } else {
        0
    };
    let mut needs = Map::new();
    if let Some(n) = net.filter(|_| !snoozed.iter().any(|s| s == "net")) {
        needs.insert("net".into(), n);
    }
    if !bare.is_empty() && !snoozed.iter().any(|s| s == "rev") {
        needs.insert("rev".into(), json!({ "repos": bare }));
    }
    if around > 0 && !snoozed.iter().any(|s| s == "sso") {
        needs.insert("sso".into(), json!({ "count": around, "provider": sso_on }));
    }

    // The Manage cards.
    let sso_card = match &sso_on {
        Some(p) => format!("{} · on", provider_name(p)),
        None => "Not set up".to_owned(),
    };
    let rules = pol.ws_set.len() + pol.groups.iter().map(|g| g.own.len().saturating_sub(1)).sum::<usize>() + pol.review.len();
    let warnings = needs.len();
    let events: i64 = sqlx::query_scalar("select count(*) from audit_logs where workspace_id = $1 and created_at > now() - interval '365 days'").bind(ws).fetch_one(db).await?;
    Ok(json!({
        "board": { "groups": groups, "tasks": tasks, "mergedThisMonth": merged },
        "needs": needs,
        "cards": {
            "sso": sso_card,
            "policies": format!("{rules} {} · {warnings} {}", if rules == 1 { "rule" } else { "rules" }, if warnings == 1 { "warning" } else { "warnings" }),
            "policiesWarn": warnings > 0,
            "audit": format!("{} events · kept 1 year", fmt_n(events)),
        },
    }))
}

use serde_json::Map;

fn fmt_n(n: i64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

fn provider_name(p: &str) -> &'static str {
    match p {
        "okta" => "Okta",
        "entra" | "azure" => "Microsoft Entra ID",
        "google" => "Google Workspace",
        "onelogin" => "OneLogin",
        "jumpcloud" => "JumpCloud",
        _ => "Single sign-on",
    }
}

/// POST /workspaces/{id}/needs/{key}/snooze: hides an item for a week, for
/// every admin of the workspace.
pub async fn snooze(State(state): State<AppState>, headers: HeaderMap, Path((ws, key)): Path<(Uuid, String)>) -> AppResult<Json<Value>> {
    let auth = perm::authed(&state, &headers).await?;
    let m = perm::member(&state.db, ws, auth.user_id).await?;
    m.require_admin()?;
    if !["net", "rev", "sso", "inv"].contains(&key.as_str()) {
        return Err(crate::http::error::AppError::NotFound("nothing to snooze".into()));
    }
    sqlx::query(
        "insert into overview_snoozes (workspace_id, key, until, snoozed_by) values ($1, $2, now() + interval '7 days', $3)
         on conflict (workspace_id, key) do update set until = excluded.until, snoozed_by = excluded.snoozed_by",
    )
    .bind(ws)
    .bind(&key)
    .bind(auth.user_id)
    .execute(&state.db)
    .await?;
    audit::write(&state.db, Audit::person(auth.user_id, "overview.snoozed").workspace(ws).target_named("need", &key).req(&headers)).await?;
    Ok(Json(json!({ "key": key, "days": 7 })))
}

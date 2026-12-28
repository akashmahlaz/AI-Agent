//! Task workspaces are cleaned up: once the task's pull request is merged
//! or closed, or 14 days after its last change, its files on the runner go
//! (and its cgroup with them). A later message starts it again from a fresh
//! checkout of its branch. Folders left behind by deleted tasks go too.
//! A task with no repository keeps its files, and a copy in the account
//! (`task_files`), so a lost folder can be made again.

use std::path::{Path, PathBuf};
use std::time::Duration;

use sqlx::Row;
use uuid::Uuid;

use super::AppState;

/// Tasks handled in one pass of each kind.
const BATCH: i64 = 200;

pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(3600));
        let mut passes = 0u32;
        loop {
            tick.tick().await;
            match clean(&state).await {
                Ok(n) if n > 0 => tracing::info!(cleaned = n, "cleaned up task workspaces"),
                Ok(_) => {}
                Err(err) => tracing::warn!("could not clean up task workspaces: {err}"),
            }
            if let Err(err) = keep(&state).await {
                tracing::warn!("could not keep task files in the account: {err}");
            }
            // Once a day: folders whose task no longer exists.
            if passes % 24 == 0 {
                let root = state.config.workspace_root.clone();
                match orphans(&state.db, &root).await {
                    Ok(n) if n > 0 => tracing::info!(removed = n, "removed workspaces of deleted tasks"),
                    Ok(_) => {}
                    Err(err) => tracing::warn!("could not remove workspaces of deleted tasks: {err}"),
                }
                crate::agent::limits::sweep_empty();
            }
            passes = passes.wrapping_add(1);
        }
    });
}

/// The task workspaces due for clean-up: merged or closed tasks, and tasks
/// with no change for 14 days. A task with a run queued, working or paused
/// is never touched.
pub(super) async fn clean(state: &AppState) -> sqlx::Result<usize> {
    let due = sqlx::query(
        "(select c.id from conversations c
           where c.workspace_cleaned_at is null and c.task_state in ('merged', 'closed') and coalesce(c.repo, '') <> ''
           order by c.state_changed_at nulls first limit $1)
         union
         (select c.id from conversations c
           where c.workspace_cleaned_at is null and c.updated_at < now() - interval '14 days' and coalesce(c.repo, '') <> ''
             and not exists (select 1 from runs r where r.conversation_id = c.id
                              and coalesce(r.completed_at, r.created_at) > now() - interval '14 days')
           order by c.updated_at limit $1)",
    )
    .bind(BATCH)
    .fetch_all(&state.db)
    .await?;
    let mut cleaned = 0;
    for row in due {
        let id: Uuid = row.get("id");
        // Marked first, and only while no run is live, so a run that starts
        // now (it clears the mark) never has its files taken from under it.
        let owners: Option<Vec<Uuid>> = sqlx::query_scalar(
            "update conversations c set workspace_cleaned_at = now()
              where c.id = $1 and c.workspace_cleaned_at is null
                and not exists (select 1 from runs r where r.conversation_id = c.id and r.status in ('queued', 'running', 'paused'))
          returning array(select distinct r.user_id from runs r where r.conversation_id = c.id) || c.user_id",
        )
        .bind(id)
        .fetch_optional(&state.db)
        .await?;
        let Some(owners) = owners else { continue };
        for user in owners {
            let dir = state.config.workspace_root.join(user.to_string()).join(id.to_string());
            remove(dir).await;
        }
        crate::agent::preview::stop(id);
        cleaned += 1;
    }
    Ok(cleaned)
}

/// Tasks without a repository from before their code was kept in the account.
async fn keep(state: &AppState) -> sqlx::Result<()> {
    let due = sqlx::query(
        "select c.id, c.user_id from conversations c
          where coalesce(c.repo, '') = '' and c.channel = 'coding'
            and not exists (select 1 from task_files f where f.conversation_id = c.id)
            and not exists (select 1 from runs r where r.conversation_id = c.id and r.status in ('queued', 'running', 'paused'))
          order by c.updated_at desc",
    )
    .fetch_all(&state.db)
    .await?;
    for row in due {
        let (id, user): (Uuid, Uuid) = (row.get("id"), row.get("user_id"));
        let dir = state.config.workspace_root.join(user.to_string()).join(id.to_string());
        if let Err(err) = crate::agent::task_files::save(&state.db, id, &dir).await {
            tracing::warn!(task = %id, error = %err, "could not keep the task's files in the account");
        }
    }
    Ok(())
}

async fn remove(dir: PathBuf) {
    if tokio::fs::metadata(&dir).await.is_err() {
        return;
    }
    if let Err(err) = tokio::fs::remove_dir_all(&dir).await {
        tracing::warn!(dir = %dir.display(), "could not remove a task workspace: {err}");
        return;
    }
    crate::agent::limits::remove(&dir);
}

/// Removes `<root>/<user>/<task>` folders whose task was deleted. Only
/// folders named as a task id are considered (named workspaces stay), and
/// only ones untouched for an hour.
async fn orphans(db: &sqlx::PgPool, root: &Path) -> sqlx::Result<usize> {
    let root = root.to_path_buf();
    let found: Vec<(Uuid, PathBuf)> = tokio::task::spawn_blocking(move || {
        let mut out = Vec::new();
        let Ok(users) = std::fs::read_dir(&root) else { return out };
        for u in users.flatten() {
            if Uuid::parse_str(&u.file_name().to_string_lossy()).is_err() {
                continue;
            }
            let Ok(tasks) = std::fs::read_dir(u.path()) else { continue };
            for t in tasks.flatten() {
                let Ok(id) = Uuid::parse_str(&t.file_name().to_string_lossy()) else { continue };
                let old = t.metadata().and_then(|m| m.modified()).ok().and_then(|m| m.elapsed().ok()).is_some_and(|e| e > Duration::from_secs(3600));
                if old && t.file_type().is_ok_and(|f| f.is_dir()) {
                    out.push((id, t.path()));
                }
            }
        }
        out
    })
    .await
    .unwrap_or_default();
    let mut removed = 0;
    for chunk in found.chunks(500) {
        let ids: Vec<Uuid> = chunk.iter().map(|(id, _)| *id).collect();
        let live: Vec<Uuid> = sqlx::query_scalar("select id from conversations where id = any($1)").bind(&ids).fetch_all(db).await?;
        for (id, dir) in chunk {
            if !live.contains(id) {
                crate::agent::preview::stop(*id);
                remove(dir.clone()).await;
                removed += 1;
            }
        }
    }
    Ok(removed)
}

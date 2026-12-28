//! The code of a task that has no repository, kept in Postgres.
//!
//! The agent works on real files in a folder on the runner, but for these
//! tasks nothing else would hold a copy. `save` stores what changed after
//! each run and each edit; `ensure` puts the files back when the folder is
//! gone (a new server, a lost disk). Files git would ignore, installed
//! packages and the canvas's older versions are left out.

use std::path::Path;

use anyhow::{Context, Result};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::tools::Workspace;

const MAX_FILE: u64 = 20 * 1024 * 1024;
const MAX_TOTAL: u64 = 300 * 1024 * 1024;

/// One restore at a time: two readers must not both fill the folder.
static RESTORING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

struct Found {
    path: String,
    hash: Vec<u8>,
}

fn executable(meta: &std::fs::Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        false
    }
}

/// The files to keep, and whether some were too large to.
fn scan(ws: &Workspace) -> (Vec<Found>, bool) {
    let root = ws.root().to_path_buf();
    let walker = ignore::WalkBuilder::new(&root)
        .hidden(false)
        .git_ignore(true)
        .require_git(false)
        .filter_entry(|e| e.file_name() != ".git" && e.file_name() != "node_modules")
        .build();
    let (mut out, mut total, mut skipped) = (Vec::new(), 0u64, false);
    for entry in walker.flatten() {
        if !entry.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        let Some(rel) = entry.path().strip_prefix(&root).ok().and_then(Path::to_str) else { continue };
        if rel.starts_with(".lovecode/designs/") && rel.contains("/versions/") {
            continue;
        }
        // The same check as every other read: no link leads outside.
        let Ok(path) = ws.resolve(rel) else { continue };
        let Ok(meta) = std::fs::symlink_metadata(&path) else { continue };
        if !meta.is_file() {
            continue;
        }
        if meta.len() > MAX_FILE || total + meta.len() > MAX_TOTAL {
            skipped = true;
            continue;
        }
        let Ok(data) = std::fs::read(&path) else { continue };
        total += meta.len();
        out.push(Found { path: rel.to_owned(), hash: Sha256::digest(&data).to_vec() });
    }
    (out, skipped)
}

/// Stores what changed since the last save. An empty or missing folder
/// changes nothing: that is a lost working copy, not deleted code.
pub async fn save(db: &PgPool, conversation: Uuid, root: &Path) -> Result<()> {
    if !root.is_dir() {
        return Ok(());
    }
    let ws = Workspace::new(root.to_path_buf())?;
    let scanned = ws.clone();
    let (found, skipped) = tokio::task::spawn_blocking(move || scan(&scanned)).await?;
    if found.is_empty() {
        return Ok(());
    }
    if skipped {
        tracing::warn!(%conversation, "some of the task's files are too large to keep in the account");
    }
    let mut tx = db.begin().await?;
    // Two saves of one task go one after the other.
    sqlx::query("select pg_advisory_xact_lock(hashtextextended($1::text, 7))").bind(conversation).execute(&mut *tx).await?;
    let had: std::collections::HashMap<String, Vec<u8>> = sqlx::query("select path, hash from task_files where conversation_id = $1")
        .bind(conversation)
        .fetch_all(&mut *tx)
        .await?
        .iter()
        .map(|r| (r.get("path"), r.get("hash")))
        .collect();
    for f in found.iter().filter(|f| had.get(&f.path) != Some(&f.hash)) {
        let path = ws.resolve(&f.path)?;
        let (Ok(data), Ok(meta)) = (tokio::fs::read(&path).await, tokio::fs::symlink_metadata(&path).await) else { continue };
        sqlx::query(
            "insert into task_files (conversation_id, path, hash, data, executable) values ($1, $2, $3, $4, $5)
             on conflict (conversation_id, path) do update set hash = excluded.hash, data = excluded.data, executable = excluded.executable, saved_at = now()",
        )
        .bind(conversation)
        .bind(&f.path)
        .bind(Sha256::digest(&data).to_vec())
        .bind(&data)
        .bind(executable(&meta))
        .execute(&mut *tx)
        .await?;
    }
    // A file that only grew too large keeps its last stored version.
    let gone: Vec<&String> = had.keys().filter(|p| !found.iter().any(|f| &f.path == *p) && !ws.resolve(p).is_ok_and(|p| p.is_file())).collect();
    if !gone.is_empty() {
        sqlx::query("delete from task_files where conversation_id = $1 and path = any($2)").bind(conversation).bind(&gone).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Saves in the background, for a task without a repository.
pub fn save_soon(db: &PgPool, conversation: Uuid, root: &Path) {
    let (db, root) = (db.clone(), root.to_path_buf());
    tokio::spawn(async move {
        let no_repo = sqlx::query_scalar::<_, bool>("select coalesce(repo, '') = '' from conversations where id = $1").bind(conversation).fetch_optional(&db).await;
        if let Ok(Some(true)) = no_repo {
            if let Err(err) = save(&db, conversation, &root).await {
                tracing::warn!(%conversation, error = %err, "could not keep the task's files in the account");
            }
        }
    });
}

fn is_empty(root: &Path) -> bool {
    std::fs::read_dir(root).map(|mut d| d.next().is_none()).unwrap_or(true)
}

/// Puts a task's files back when its folder is missing or empty.
pub async fn ensure(db: &PgPool, conversation: Uuid, root: &Path) -> Result<()> {
    if !is_empty(root) {
        return Ok(());
    }
    let _one = RESTORING.lock().await;
    if !is_empty(root) {
        return Ok(());
    }
    let paths: Vec<String> = sqlx::query_scalar(
        "select f.path from task_files f join conversations c on c.id = f.conversation_id where f.conversation_id = $1 and coalesce(c.repo, '') = ''",
    )
    .bind(conversation)
    .fetch_all(db)
    .await?;
    if paths.is_empty() {
        return Ok(());
    }
    // Filled next to it and moved in whole, so a restore that breaks off
    // never looks like a task whose other files were deleted.
    let parent = root.parent().context("a workspace has a parent folder")?;
    let tmp = parent.join(format!(".restore-{}", Uuid::now_v7().simple()));
    let done = async {
        let ws = Workspace::new(tmp.clone())?;
        for p in &paths {
            let row = sqlx::query("select data, executable from task_files where conversation_id = $1 and path = $2").bind(conversation).bind(p).fetch_one(db).await?;
            let to = ws.resolve(p)?;
            if let Some(dir) = to.parent() {
                tokio::fs::create_dir_all(dir).await?;
            }
            tokio::fs::write(&to, row.get::<Vec<u8>, _>("data")).await?;
            #[cfg(unix)]
            if row.get::<bool, _>("executable") {
                use std::os::unix::fs::PermissionsExt;
                tokio::fs::set_permissions(&to, std::fs::Permissions::from_mode(0o755)).await?;
            }
        }
        if root.exists() {
            // Only ever removes an empty folder.
            tokio::fs::remove_dir(root).await?;
        }
        tokio::fs::rename(&tmp, root).await?;
        anyhow::Ok(())
    }
    .await;
    if done.is_err() {
        tokio::fs::remove_dir_all(&tmp).await.ok();
    }
    done
}

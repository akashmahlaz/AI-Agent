//! Unified runner abstraction: GitHub Actions today, and lovecode's own
//! self-hosted/BYOH runners (already registered via `/runners/register` and
//! `/runners/heartbeat`) behind the same trait.

use anyhow::{Result, bail};
use reqwest::Client;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::github;

/// Any CI/CD or execution runner backend.
#[allow(async_fn_in_trait)]
pub trait RunnerProvider {
    async fn list_runners(&self) -> Result<Value>;
    async fn list_runs(&self, workflow: Option<&str>) -> Result<Value>;
    async fn trigger_workflow(&self, workflow: &str, git_ref: &str, inputs: &Value) -> Result<Value>;
    async fn failed_logs(&self, run_id: u64) -> Result<Value>;
}

/// Runs workflows on GitHub Actions using the connected GitHub App/OAuth token.
pub struct GitHubActionsRunner<'a> {
    pub http: &'a Client,
    pub token: &'a str,
    pub owner: &'a str,
    pub repo: &'a str,
}

impl RunnerProvider for GitHubActionsRunner<'_> {
    async fn list_runners(&self) -> Result<Value> {
        github::runners(self.http, self.token, self.owner, self.repo).await
    }

    async fn list_runs(&self, workflow: Option<&str>) -> Result<Value> {
        github::workflow_runs(self.http, self.token, self.owner, self.repo, workflow).await
    }

    async fn trigger_workflow(&self, workflow: &str, git_ref: &str, inputs: &Value) -> Result<Value> {
        github::run_workflow(self.http, self.token, self.owner, self.repo, workflow, git_ref, inputs).await
    }

    async fn failed_logs(&self, run_id: u64) -> Result<Value> {
        github::workflow_failures(self.http, self.token, self.owner, self.repo, run_id).await
    }
}

/// Workspace-owned self-hosted / BYOH runners backed by `runner_pools` and `runners`.
pub struct SelfHostedRunner<'a> {
    pub db: &'a PgPool,
    pub workspace_id: Uuid,
}

impl RunnerProvider for SelfHostedRunner<'_> {
    async fn list_runners(&self) -> Result<Value> {
        let rows = sqlx::query(
            "select r.id, r.name, p.name as pool, p.cloud, p.region, r.slots, r.tasks, r.cpu_pct, r.mem_pct,
                    r.state, r.last_seen_at
               from runners r
               join runner_pools p on p.id = r.pool_id
              where p.workspace_id = $1 and p.removed_at is null and r.removed_at is null
              order by p.name, r.name",
        )
        .bind(self.workspace_id)
        .fetch_all(self.db)
        .await?;
        let runners: Vec<Value> = rows
            .into_iter()
            .map(|r| {
                let seen: chrono::DateTime<chrono::Utc> = r.get("last_seen_at");
                let online = chrono::Utc::now() - seen <= crate::http::runners::SILENT_AFTER;
                json!({
                    "id": r.get::<Uuid, _>("id"),
                    "name": r.get::<String, _>("name"),
                    "pool": r.get::<String, _>("pool"),
                    "cloud": r.get::<String, _>("cloud"),
                    "region": r.get::<String, _>("region"),
                    "slots": r.get::<i32, _>("slots"),
                    "tasks": r.get::<i32, _>("tasks"),
                    "cpu": r.get::<Option<i32>, _>("cpu_pct"),
                    "mem": r.get::<Option<i32>, _>("mem_pct"),
                    "status": if online { "online" } else { "offline" },
                    "state": r.get::<String, _>("state"),
                    "lastSeen": seen,
                })
            })
            .collect();
        Ok(json!({ "provider": "self_hosted", "runners": runners }))
    }

    async fn list_runs(&self, _workflow: Option<&str>) -> Result<Value> {
        Ok(json!({ "provider": "self_hosted", "runs": [] }))
    }

    async fn trigger_workflow(&self, _workflow: &str, _git_ref: &str, _inputs: &Value) -> Result<Value> {
        bail!("Dispatching jobs directly to self-hosted runners isn't wired yet; connect a GitHub Actions runner or wait for the runner daemon release.")
    }

    async fn failed_logs(&self, _run_id: u64) -> Result<Value> {
        bail!("Logs for self-hosted runner jobs aren't available yet.")
    }
}

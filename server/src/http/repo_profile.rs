//! What setup shows while "the agent reads" a repository: its languages,
//! how many files and test files it has, its test runner and CI, and four
//! first-task ideas drawn from those files. Read through GitHub with the
//! person's own installation; nothing is cloned.

use std::{sync::LazyLock, time::Duration, time::Instant};

use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, header},
};
use dashmap::DashMap;
use serde::Deserialize;
use serde_json::{Value, json};

use super::error::{AppError, AppResult};
use crate::state::AppState;

#[derive(Deserialize)]
pub struct ProfileQuery {
    repo: String,
}

/// A repository's profile, kept ten minutes per person and repository.
static CACHE: LazyLock<DashMap<(uuid::Uuid, String), (Instant, Value)>> = LazyLock::new(DashMap::new);

fn repo_ok(repo: &str) -> bool {
    repo.split_once('/').is_some_and(|(o, n)| {
        let part = |s: &str| !s.is_empty() && s.len() <= 100 && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
        part(o) && part(n) && !n.contains('/') && n != "." && n != ".."
    })
}

/// GET /integrations/github/profile?repo=owner/name
pub async fn profile(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<ProfileQuery>) -> AppResult<Json<Value>> {
    let auth = super::perm::authed(&state, &headers).await?;
    let repo = q.repo.trim();
    if !repo_ok(repo) {
        return Err(AppError::BadRequest("repo must look like owner/name".into()));
    }
    let member = super::perm::current(&state, &auth).await?;
    super::perm::repo_allowed(&state, &member, repo).await?;
    let key = (auth.user_id, repo.to_owned());
    if let Some(hit) = CACHE.get(&key).filter(|e| e.0.elapsed() < Duration::from_secs(600)) {
        return Ok(Json(hit.1.clone()));
    }
    let Some(token) = super::github_app::token_for_repo(&state, auth.user_id, repo).await? else {
        return Err(AppError::BadRequest("GitHub is not connected".into()));
    };
    let get = |path: String| {
        let token = token.clone();
        async move {
            super::github_app::http()
                .get(format!("{}{path}", super::github_app::API))
                .header(header::ACCEPT, "application/vnd.github+json")
                .bearer_auth(&token)
                .send()
                .await
                .and_then(|r| r.error_for_status())
                .map_err(|e| AppError::ServiceUnavailable(format!("github: {e}")))?
                .json::<Value>()
                .await
                .map_err(|e| AppError::ServiceUnavailable(format!("github: {e}")))
        }
    };
    let info = get(format!("/repos/{repo}")).await?;
    let default = info.get("default_branch").and_then(Value::as_str).unwrap_or("main").to_owned();
    let (langs, tree) = tokio::join!(get(format!("/repos/{repo}/languages")), get(format!("/repos/{repo}/git/trees/{}?recursive=1", urlencoding::encode(&default))));
    let langs = langs.unwrap_or(Value::Null);
    let tree = tree.unwrap_or(Value::Null);
    let paths: Vec<&str> = tree
        .get("tree")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter(|e| e.get("type").and_then(Value::as_str) == Some("blob")).filter_map(|e| e.get("path").and_then(Value::as_str)).collect())
        .unwrap_or_default();
    let mut languages: Vec<(String, i64)> = langs.as_object().map(|o| o.iter().map(|(k, v)| (k.clone(), v.as_i64().unwrap_or(0))).collect()).unwrap_or_default();
    languages.sort_by(|a, b| b.1.cmp(&a.1));
    let truncated = tree.get("truncated").and_then(Value::as_bool).unwrap_or(false);
    let out = read(&paths, &languages.iter().map(|l| l.0.as_str()).collect::<Vec<_>>(), truncated, repo.rsplit('/').next().unwrap_or(repo));
    CACHE.insert(key, (Instant::now(), out.clone()));
    if CACHE.len() > 5000 {
        CACHE.retain(|_, e| e.0.elapsed() < Duration::from_secs(600));
    }
    Ok(Json(out))
}

/// Facts and ideas from a repository's file list and languages (largest
/// first). Pure, so it's tested without GitHub.
pub fn read(paths: &[&str], languages: &[&str], truncated: bool, name: &str) -> Value {
    let has = |f: &str| paths.iter().any(|p| *p == f || p.ends_with(&format!("/{f}")));
    let is_test = |p: &&&str| {
        let l = p.to_ascii_lowercase();
        let file = l.rsplit('/').next().unwrap_or(&l).to_owned();
        l.contains("/tests/") || l.starts_with("tests/") || l.contains("__tests__") || file.contains(".test.") || file.contains(".spec.") || file.starts_with("test_") || file.ends_with("_test.go") || file.ends_with("_test.py")
    };
    let tests = paths.iter().filter(is_test).count();
    let workflows: Vec<&str> = paths.iter().filter(|p| p.starts_with(".github/workflows/") && (p.ends_with(".yml") || p.ends_with(".yaml"))).copied().collect();
    let pkg = if has("pnpm-lock.yaml") {
        Some("pnpm")
    } else if has("yarn.lock") {
        Some("yarn")
    } else if has("bun.lockb") || has("bun.lock") {
        Some("bun")
    } else if has("package-lock.json") {
        Some("npm")
    } else {
        None
    };
    let runner = if paths.iter().any(|p| p.contains("vitest.config")) {
        Some("Vitest")
    } else if paths.iter().any(|p| p.contains("jest.config")) {
        Some("Jest")
    } else if paths.iter().any(|p| p.contains("playwright.config")) {
        Some("Playwright")
    } else if has("Cargo.toml") {
        Some("cargo test")
    } else if has("go.mod") {
        Some("go test")
    } else if has("pytest.ini") || has("conftest.py") || has("pyproject.toml") {
        Some("pytest")
    } else {
        None
    };
    let framework = if paths.iter().any(|p| p.starts_with("next.config") || p.contains("/next.config")) {
        Some("Next.js")
    } else if paths.iter().any(|p| p.ends_with(".tsx") || p.ends_with(".jsx")) {
        Some("React")
    } else if paths.iter().any(|p| p.ends_with(".vue")) {
        Some("Vue")
    } else if paths.iter().any(|p| p.ends_with(".svelte")) {
        Some("Svelte")
    } else {
        None
    };
    let mut stack: Vec<String> = languages.iter().take(2).map(|l| l.to_string()).collect();
    stack.extend([framework, pkg, runner].into_iter().flatten().map(str::to_owned));
    stack.dedup();

    // Ideas, most useful first: each comes from something seen in the files.
    let mut ideas: Vec<String> = Vec::new();
    if tests == 0 && !paths.is_empty() {
        let dir = paths.iter().filter_map(|p| p.split_once('/').map(|x| x.0)).find(|d| matches!(*d, "src" | "lib" | "app" | "server" | "pkg" | "internal")).unwrap_or("the main code");
        ideas.push(format!("Write the first tests for {dir}"));
    } else if let Some(r) = runner {
        ideas.push(format!("Find and fix flaky {r} tests"));
    }
    if workflows.is_empty() {
        ideas.push(format!("Add a CI workflow that builds and tests {name}"));
    } else {
        ideas.push("Make the CI run faster with caching".into());
    }
    if !has("README.md") && !has("readme.md") {
        ideas.push(format!("Write a README for {name}"));
    }
    if paths.iter().any(|p| p.contains("migrations/") || p.ends_with(".sql")) {
        ideas.push("Find slow database queries and add indexes".into());
    }
    if framework.is_some() {
        ideas.push("Find components that render more often than they need to".into());
    }
    if !has("Dockerfile") && (has("package.json") || has("Cargo.toml") || has("go.mod") || has("pyproject.toml")) {
        ideas.push("Add a Dockerfile for local development".into());
    }
    if pkg.is_some() || has("Cargo.toml") || has("go.mod") {
        ideas.push("Update outdated dependencies and fix what breaks".into());
    }
    for fallback in ["Add a health check endpoint", "Fix a flaky test", "Find slow database queries"] {
        ideas.push(fallback.into());
    }
    let mut seen = std::collections::HashSet::new();
    ideas.retain(|i| seen.insert(i.clone()));
    ideas.truncate(4);

    json!({
        "files": paths.len(),
        "filesExact": !truncated,
        "tests": tests,
        "testRunner": runner,
        "ci": workflows.len(),
        "languages": languages.iter().take(5).collect::<Vec<_>>(),
        "language": languages.first(),
        "stack": stack.into_iter().take(4).collect::<Vec<_>>(),
        "ideas": ideas,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_typescript_app() {
        let paths = ["package.json", "pnpm-lock.yaml", "vitest.config.ts", "src/app.tsx", "src/app.test.tsx", "src/db/migrations/001.sql", ".github/workflows/ci.yml", "README.md"];
        let v = read(&paths, &["TypeScript", "CSS"], false, "dukaan-web");
        assert_eq!(v["files"], 8);
        assert_eq!(v["tests"], 1);
        assert_eq!(v["testRunner"], "Vitest");
        assert_eq!(v["ci"], 1);
        assert_eq!(v["stack"], json!(["TypeScript", "CSS", "React", "pnpm"]));
        let ideas: Vec<String> = serde_json::from_value(v["ideas"].clone()).unwrap();
        assert_eq!(ideas.len(), 4);
        assert_eq!(ideas[0], "Find and fix flaky Vitest tests");
        assert!(ideas.contains(&"Find slow database queries and add indexes".to_owned()));
    }

    #[test]
    fn a_bare_repo_gets_tests_ci_and_a_readme() {
        let v = read(&["src/main.rs", "Cargo.toml"], &["Rust"], false, "ledger");
        let ideas: Vec<String> = serde_json::from_value(v["ideas"].clone()).unwrap();
        assert_eq!(ideas[0], "Write the first tests for src");
        assert_eq!(ideas[1], "Add a CI workflow that builds and tests ledger");
        assert_eq!(ideas[2], "Write a README for ledger");
        assert!(repo_ok("kirana-labs/billing-api"));
        assert!(!repo_ok("kirana/../x"));
    }
}

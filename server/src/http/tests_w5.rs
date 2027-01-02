#![allow(unused_must_use)]
//! Database tests for environments, run recovery, automations, the
//! integrations gate, repositories, emails and web push. They use the
//! Postgres in TEST_DATABASE_URL and are skipped when it isn't set.

use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{auth, environments, error::AppError, workspaces};
use crate::{agent::AgentRegistry, codex::CodexBridge, config::Config, email::Mailer, state::AppState};

pub(crate) async fn state() -> Option<AppState> {
    let url = std::env::var("TEST_DATABASE_URL").ok()?;
    let db = crate::db::connect(&url).await.expect("test database");
    crate::db::migrate(&db).await.expect("migrations");
    let config = Config {
        bind_addr: "127.0.0.1:0".parse().unwrap(),
        database_url: url,
        jwt_secret: "test-secret".into(),
        web_origin: "http://app.test".into(),
        codex_command: "codex".into(),
        access_token_ttl_seconds: 3600,
        cookie_secure: false,
        openai_api_key: None,
        default_agent_model: "m".into(),
        workspace_root: std::env::temp_dir().join("w5-tests"),
        internal_secret: None,
        jwt_audience: "lovecode".into(),
        google_client_id: None,
        google_client_secret: None,
        oauth_redirect_base: "http://api.test".into(),
        aws_region: None,
        aws_bucket_name: None,
        aws_access_key: None,
        aws_secret_key: None,
    };
    crate::env::init(config.workspace_root.clone());
    Some(AppState { codex: CodexBridge::new("codex"), agents: AgentRegistry::new(), config, db, mailer: Mailer::default() })
}

macro_rules! st {
    () => {
        match state().await {
            Some(s) => s,
            None => {
                eprintln!("TEST_DATABASE_URL not set; skipping");
                return;
            }
        }
    };
}

pub(super) fn h(token: &str) -> HeaderMap {
    let mut h = HeaderMap::new();
    h.insert(header::AUTHORIZATION, HeaderValue::from_str(&format!("Bearer {token}")).unwrap());
    h.insert(header::USER_AGENT, HeaderValue::from_static("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0 Safari/537.36"));
    h.insert("x-forwarded-for", HeaderValue::from_static("203.0.113.9"));
    h
}

pub(super) struct Person {
    pub id: Uuid,
    pub email: String,
    pub token: String,
}

pub(super) async fn person(st: &AppState, name: &str) -> Person {
    let email = format!("{name}.{}@kirana.example", Uuid::now_v7().simple());
    let body = serde_json::from_value(json!({ "email": email, "password": "a long enough password", "display_name": name })).unwrap();
    let (_, Json(res)) = auth::signup(State(st.clone()), signup_headers(), Json(body)).await.unwrap();
    let v = serde_json::to_value(&res).unwrap();
    Person { id: v["user"]["id"].as_str().unwrap().parse().unwrap(), email, token: v["access_token"].as_str().unwrap().to_owned() }
}

pub(super) fn body<T: serde::de::DeserializeOwned>(v: Value) -> Json<T> {
    Json(serde_json::from_value(v).unwrap())
}

pub(super) fn status(e: &AppError) -> StatusCode {
    match e {
        AppError::Unauthorized => StatusCode::UNAUTHORIZED,
        AppError::Forbidden(_) => StatusCode::FORBIDDEN,
        AppError::NotFound(_) => StatusCode::NOT_FOUND,
        AppError::Conflict(_) => StatusCode::CONFLICT,
        AppError::BadRequest(_) => StatusCode::BAD_REQUEST,
        AppError::Detail(s, _, _, _) => *s,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

/// A team workspace owned by `owner` on two repositories; `others` join it
/// with the given roles and it becomes everyone's current workspace.
pub(super) async fn team(st: &AppState, owner: &Person, others: &[(&Person, &str)]) -> Uuid {
    let slug = format!("kirana-{}", &Uuid::now_v7().simple().to_string()[20..]);
    let Json(v) = workspaces::create(
        State(st.clone()),
        h(&owner.token),
        body(json!({
            "name": "Kirana Labs", "slug": slug, "emailDomain": "kirana.example",
            "groups": [{ "name": "Payments", "colour": "#ff8a5c", "emails": [], "repos": ["kirana-labs/billing-api"] }],
            "repos": ["kirana-labs/billing-api", "kirana-labs/dukaan-web"], "plan": "trial"
        })),
    )
    .await
    .unwrap();
    let ws: Uuid = v["id"].as_str().unwrap().parse().unwrap();
    for (p, role) in others {
        sqlx::query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)").bind(ws).bind(p.id).bind(role).execute(&st.db).await.unwrap();
    }
    for p in std::iter::once(owner).chain(others.iter().map(|(p, _)| *p)) {
        sqlx::query("update users set current_workspace_id = $1 where id = $2").bind(ws).bind(p.id).execute(&st.db).await.unwrap();
    }
    super::perm::changed();
    ws
}

fn path2(repo: &str) -> Path<(String, String)> {
    let (o, n) = repo.split_once('/').unwrap();
    Path((o.to_owned(), n.to_owned()))
}

// ── environments ───────────────────────────────────────────────────────

#[tokio::test]
async fn environment_recipe_hosts_cache_and_secrets() {
    let st = st!();
    let owner = person(&st, "Meera").await;
    let viewer = person(&st, "Vik").await;
    let ws = team(&st, &owner, &[(&viewer, "viewer")]).await;
    let repo = "kirana-labs/billing-api";

    // Nothing set up yet: both repositories listed, neither has a recipe.
    let Json(v) = environments::list(State(st.clone()), h(&owner.token)).await.unwrap();
    let repos = v["repos"].as_array().unwrap();
    assert_eq!(repos.len(), 2);
    assert!(repos.iter().all(|r| r["status"] == "none"));

    // A viewer can't change anything; an unknown repository isn't found.
    let e = environments::save(State(st.clone()), h(&viewer.token), path2(repo), body(json!({ "commands": ["echo hi"] }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::FORBIDDEN);
    let e = environments::save(State(st.clone()), h(&owner.token), path2("someone/else"), body(json!({ "commands": ["echo hi"] }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::NOT_FOUND);
    // An empty step is refused, as on the page.
    let e = environments::save(State(st.clone()), h(&owner.token), path2(repo), body(json!({ "commands": ["echo hi", " "] }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::BAD_REQUEST);

    environments::save(State(st.clone()), h(&owner.token), path2(repo), body(json!({ "commands": ["echo hi", "  printf x > made.txt  "], "services": ["Postgres 16"] }))).await.unwrap();
    environments::save(State(st.clone()), h(&owner.token), path2(repo), body(json!({ "machine_size": "l", "cache_enabled": false }))).await.unwrap();

    // Hosts: cleaned, checked, unique.
    let Json(a) = environments::add_host(State(st.clone()), h(&owner.token), path2(repo), body(json!({ "host": "https://Registry.NPMJS.org/x" }))).await.unwrap();
    assert_eq!(a["host"], "registry.npmjs.org");
    assert_eq!(a["why"], "npm packages");
    let e = environments::add_host(State(st.clone()), h(&owner.token), path2(repo), body(json!({ "host": "registry.npmjs.org" }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::CONFLICT);
    let e = environments::add_host(State(st.clone()), h(&owner.token), path2(repo), body(json!({ "host": "192.168.1.4" }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::BAD_REQUEST);
    environments::add_host(State(st.clone()), h(&owner.token), path2(repo), body(json!({ "host": "*.example.com" }))).await.unwrap();
    environments::remove_host(State(st.clone()), h(&owner.token), Path(("kirana-labs".into(), "billing-api".into(), "*.example.com".into()))).await.unwrap();

    let Json(v) = environments::list(State(st.clone()), h(&viewer.token)).await.unwrap();
    let e = v["repos"].as_array().unwrap().iter().find(|r| r["repo"] == repo).unwrap().clone();
    assert_eq!(e["status"], "ok");
    assert_eq!(e["cmds"], json!(["echo hi", "printf x > made.txt"]));
    assert_eq!(e["mach"], "l");
    assert_eq!(e["cacheOn"], false);
    assert_eq!(e["hosts"], json!([{ "h": "registry.npmjs.org", "why": "npm packages", "uses": 0 }]));
    assert_eq!(v["canEdit"], false);

    // Secrets: write-only, scoped, audited.
    let e = environments::add_secret(State(st.clone()), h(&owner.token), body(json!({ "name": "bad-name", "value": "x", "exposure": "setup", "scope": "all" }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::BAD_REQUEST);
    environments::add_secret(State(st.clone()), h(&owner.token), body(json!({ "name": "NPM_TOKEN", "value": "npm-123", "exposure": "setup", "scope": "all" }))).await.unwrap();
    environments::add_secret(State(st.clone()), h(&owner.token), body(json!({ "name": "TEST_KEY", "value": "k-1", "exposure": "agents", "scope": "repos", "list": ["billing-api"] }))).await.unwrap();
    environments::add_secret(State(st.clone()), h(&owner.token), body(json!({ "name": "GROUP_KEY", "value": "g-1", "exposure": "agents", "scope": "groups", "list": ["Payments"] }))).await.unwrap();
    let e = environments::add_secret(State(st.clone()), h(&owner.token), body(json!({ "name": "NPM_TOKEN", "value": "again", "exposure": "setup", "scope": "all" }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::CONFLICT);
    let e = environments::add_secret(State(st.clone()), h(&viewer.token), body(json!({ "name": "MINE", "value": "x", "exposure": "setup", "scope": "all" }))).await.unwrap_err();
    assert_eq!(status(&e), StatusCode::FORBIDDEN);
    let Json(s) = environments::secrets(State(st.clone()), h(&owner.token)).await.unwrap();
    assert_eq!(s["secrets"].as_array().unwrap().len(), 3);
    assert!(!s.to_string().contains("npm-123"));
    let g = s["secrets"].as_array().unwrap().iter().find(|x| x["n"] == "GROUP_KEY").unwrap();
    assert_eq!(g["list"], json!(["Payments"]));
    let stored: String = sqlx::query_scalar("select ciphertext from secrets where workspace_id = $1 and name = 'NPM_TOKEN'").bind(ws).fetch_one(&st.db).await.unwrap();
    assert!(!stored.contains("npm-123"));
    // Setup gets every secret in scope; agents only theirs; another repository not the repo-scoped ones.
    let setup = crate::env::secrets_for(&st.db, ws, repo, crate::env::Phase::Setup).await.unwrap();
    assert_eq!(setup, vec![("GROUP_KEY".into(), "g-1".into()), ("NPM_TOKEN".into(), "npm-123".into()), ("TEST_KEY".into(), "k-1".into())]);
    let agents = crate::env::secrets_for(&st.db, ws, repo, crate::env::Phase::Agents).await.unwrap();
    assert_eq!(agents.iter().map(|x| x.0.as_str()).collect::<Vec<_>>(), vec!["GROUP_KEY", "TEST_KEY"]);
    let other = crate::env::secrets_for(&st.db, ws, "kirana-labs/dukaan-web", crate::env::Phase::Agents).await.unwrap();
    assert!(other.is_empty());
    environments::replace_secret(State(st.clone()), h(&owner.token), Path("TEST_KEY".into()), body(json!({ "value": "k-2", "exposure": "agents", "scope": "all" }))).await.unwrap();
    let other = crate::env::secrets_for(&st.db, ws, "kirana-labs/dukaan-web", crate::env::Phase::Agents).await.unwrap();
    assert_eq!(other, vec![("TEST_KEY".into(), "k-2".into())]);
    environments::delete_secret(State(st.clone()), h(&owner.token), Path("TEST_KEY".into())).await.unwrap();
    let n: i64 = sqlx::query_scalar("select count(*) from audit_logs where workspace_id = $1 and action like 'secret.%'").bind(ws).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 5);
    let n: i64 = sqlx::query_scalar("select count(*) from audit_logs where workspace_id = $1 and action like 'environment.%'").bind(ws).fetch_one(&st.db).await.unwrap();
    assert!(n >= 4);
}

/// A real setup in the sandbox: commands run with the setup secrets, a host
/// off the allowlist is refused and named, the run is stored step by step
/// and shows on the page; then the cache and the recipe drive the next one.
#[tokio::test]
async fn setup_runs_in_the_sandbox_and_is_stored() {
    let st = st!();
    // /cache is a folder only the Linux sandbox can put in place.
    if !cfg!(target_os = "linux") || !crate::agent::sandbox::available() || crate::agent::sandbox::built_server().is_none() || !std::path::Path::new("/usr/bin/curl").exists() {
        eprintln!("not Linux, or the sandbox, curl or the server binary is missing; skipping");
        return;
    }
    let owner = person(&st, "Rohan").await;
    let ws = team(&st, &owner, &[]).await;
    let repo = "kirana-labs/dukaan-web";
    environments::save(State(st.clone()), h(&owner.token), path2(repo), body(json!({ "commands": ["echo \"token=$NPM_TOKEN\"", "test -f pnpm-lock.yaml && mkdir -p /cache/npm && echo cached > /cache/npm/x"] }))).await.unwrap();
    environments::add_secret(State(st.clone()), h(&owner.token), body(json!({ "name": "NPM_TOKEN", "value": "npm-123", "exposure": "setup", "scope": "all" }))).await.unwrap();
    let root = std::env::temp_dir().join(format!("w5-setup-{}", Uuid::now_v7().simple()));
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("pnpm-lock.yaml"), "lockfileVersion: 9").unwrap();
    let run_once = |id: Uuid| {
        let st = st.clone();
        let root = root.clone();
        async move {
            let recipe = crate::env::recipe(&st.db, ws, repo).await.unwrap().unwrap();
            crate::env::setup::run(&st.db, crate::env::setup::Input { run_id: id, workspace_id: ws, repo: repo.into(), kind: crate::env::setup::Kind::Test, conversation_id: None, title: "Test run".into(), started_by: Some(owner.id), root, recipe }, None).await.unwrap()
        }
    };
    let first = Uuid::now_v7();
    let o = run_once(first).await;
    assert!(o.ok, "{o:?}");
    assert_eq!(o.cache, "miss");
    let r = sqlx::query("select status, steps, cache from setup_runs where id = $1").bind(first).fetch_one(&st.db).await.unwrap();
    assert_eq!(r.get::<String, _>("status"), "ok");
    let steps: Value = r.get("steps");
    let names: Vec<&str> = steps.as_array().unwrap().iter().map(|s| s["n"].as_str().unwrap()).collect();
    assert_eq!(names, vec!["Start sandbox", "Restore cache", "echo \"token=$NPM_TOKEN\"", "test -f", "Network closes"]);
    assert!(steps.to_string().contains("token=npm-123"));
    assert_eq!(steps[4]["gate"], true);
    // The cache is measured after the run.
    for _ in 0..50 {
        let n: Option<i64> = sqlx::query_scalar("select size_bytes from env_caches where workspace_id = $1 and repo = $2").bind(ws).bind(repo).fetch_optional(&st.db).await.unwrap();
        if n.unwrap_or(0) > 0 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    // The same lockfile: a hit.
    let o = run_once(Uuid::now_v7()).await;
    assert_eq!(o.cache, "hit");

    // A host off the allowlist stops setup and is listed as refused.
    environments::save(State(st.clone()), h(&owner.token), path2(repo), body(json!({ "commands": ["curl -sS -m 5 https://proxy.golang.invalid/x"] }))).await.unwrap();
    let failed = Uuid::now_v7();
    let o = run_once(failed).await;
    assert!(!o.ok);
    assert_eq!(o.failed_host.as_deref(), Some("proxy.golang.invalid"));
    assert!(o.failure_text().contains("couldn't reach proxy.golang.invalid"));
    let Json(v) = environments::list(State(st.clone()), h(&owner.token)).await.unwrap();
    let e = v["repos"].as_array().unwrap().iter().find(|r| r["repo"] == repo).unwrap().clone();
    assert_eq!(e["status"], "fail");
    assert_eq!(e["last"]["failedHost"], "proxy.golang.invalid");
    assert_eq!(e["blocked"][0]["h"], "proxy.golang.invalid");
    assert_eq!(e["hit"], 50);
    assert_eq!(e["misses"], json!([true, false]));
    // Keep it blocked: gone from the list.
    environments::dismiss_blocked(State(st.clone()), h(&owner.token), Path(("kirana-labs".into(), "dukaan-web".into(), "proxy.golang.invalid".into()))).await.unwrap();
    let Json(v) = environments::list(State(st.clone()), h(&owner.token)).await.unwrap();
    assert!(v["repos"].as_array().unwrap().iter().find(|r| r["repo"] == repo).unwrap()["blocked"].as_array().unwrap().is_empty());
    // The stored run replays as the live events.
    let Json(r) = environments::run(State(st.clone()), h(&owner.token), Path(failed)).await.unwrap();
    assert_eq!(r["status"], "fail");
    // Clearing the cache makes the next run a miss.
    environments::clear_cache(State(st.clone()), h(&owner.token), path2(repo)).await.unwrap();
    environments::save(State(st.clone()), h(&owner.token), path2(repo), body(json!({ "commands": ["true"] }))).await.unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    let o = run_once(Uuid::now_v7()).await;
    assert_eq!(o.cache, "miss");
    std::fs::remove_dir_all(&root).ok();
}

// ── run states ─────────────────────────────────────────────────────────

/// A task in a personal workspace with a git checkout in its workspace.
async fn task_with_checkout(st: &AppState, p: &Person) -> (Uuid, std::path::PathBuf) {
    let id = Uuid::now_v7();
    let ws = super::perm::current_workspace(st, p.id).await.unwrap();
    sqlx::query("insert into conversations (id, user_id, title, channel, repo, workspace_id) values ($1, $2, 'Upgrade to React 19', 'coding', 'me/app', $3)")
        .bind(id)
        .bind(p.id)
        .bind(ws)
        .execute(&st.db)
        .await
        .unwrap();
    let root = super::agent::workspace_path_for(st, &p.id, &id, None).unwrap();
    std::fs::create_dir_all(&root).unwrap();
    let init = "git init -q && echo one > a.txt && git add -A && git -c user.name=t -c user.email=t@t commit -qm init && git config lovecode.base master";
    crate::agent::sandbox::shell(init, &root, &root).status().await.unwrap();
    (id, root)
}

/// A task's work goes back to a terminal whole: edits, new and binary files,
/// commits it made, and what was said since it came here.
#[tokio::test]
async fn a_tasks_work_can_be_taken_elsewhere() {
    use super::v1;
    let st = st!();
    if !crate::agent::sandbox::available() {
        return;
    }
    let p = person(&st, "Away").await;
    let (id, root) = task_with_checkout(&st, &p).await;
    let run = Uuid::now_v7();
    let ws = super::perm::current_workspace(&st, p.id).await.unwrap();
    sqlx::query("insert into runs (id, conversation_id, user_id, status, model, workspace_id) values ($1, $2, $3, 'running', 'x/y', $4)").bind(run).bind(id).bind(p.id).bind(ws).execute(&st.db).await.unwrap();
    for (ago, role, text) in [(2, "user", "from the terminal"), (-1, "user", "go on"), (-2, "assistant", "Done, all of it.")] {
        sqlx::query("insert into messages (id, conversation_id, role, content, created_at) values ($1, $2, $3, $4, now() - $5 * interval '1 second')").bind(Uuid::now_v7()).bind(id).bind(role).bind(text).bind(ago as f64).execute(&st.db).await.unwrap();
    }
    let busy = v1::work(State(st.clone()), h(&p.token), Path(id.to_string())).await;
    assert!(matches!(busy, Err(AppError::Detail(axum::http::StatusCode::CONFLICT, ..))));
    sqlx::query("update runs set status = 'completed' where id = $1").bind(run).execute(&st.db).await.unwrap();
    let sh = |s: &'static str| {
        let root = root.clone();
        async move { String::from_utf8(crate::agent::sandbox::shell(s, &root, &root).output().await.unwrap().stdout).unwrap().trim().to_owned() }
    };
    let first = sh("git branch -M master; git rev-parse HEAD").await;
    sh("git checkout -qb lc/x && echo two > a.txt && git -c user.name=t -c user.email=t@t commit -qam more && echo new > b.txt && printf '\\000\\001' > c.bin").await;
    let before = sh("git status --porcelain").await;
    let Json(w) = v1::work(State(st.clone()), h(&p.token), Path(id.to_string())).await.unwrap();
    assert_eq!(w["base"], first);
    let patch = w["patch"].as_str().unwrap();
    assert!(patch.contains("+two") && patch.contains("b/b.txt") && patch.contains("GIT binary patch"), "{patch}");
    assert_eq!(w["messages"], json!([{ "role": "user", "text": "go on" }, { "role": "assistant", "text": "Done, all of it." }]));
    assert_eq!(sh("git status --porcelain; ls .git | grep work- || true").await, before, "the checkout stays as it was");
    // Someone else can't take it.
    let other = person(&st, "Else").await;
    assert!(v1::work(State(st.clone()), h(&other.token), Path(id.to_string())).await.is_err());
    std::fs::remove_dir_all(&root).ok();
}

#[tokio::test]
async fn failed_runs_leave_a_card_with_a_checkpoint_to_retry_from() {
    let st = st!();
    if !crate::agent::sandbox::available() {
        return;
    }
    let p = person(&st, "Asha").await;
    let (id, root) = task_with_checkout(&st, &p).await;
    let run = Uuid::now_v7();
    // The plan moves on: two steps done, so two checkpoints.
    std::fs::write(root.join("a.txt"), "two\n").unwrap();
    let plan = json!({ "steps": [
        { "text": "Bump react and its types", "status": "done" },
        { "text": "Fix type errors from refs", "status": "done" },
        { "text": "Run the full test suite", "status": "active" }
    ] });
    sqlx::query("update conversations set plan = $2 where id = $1").bind(id).bind(&plan).execute(&st.db).await.unwrap();
    crate::agent::states::on_plan(&st.db, id, run, &root, &plan).await.unwrap();
    let n: i64 = sqlx::query_scalar("select count(*) from run_checkpoints where conversation_id = $1 and tree is not null").bind(id).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 2);
    // The checks failed with a fix, and the run ended.
    sqlx::query("update conversations set checks = $2 where id = $1")
        .bind(id)
        .bind(json!({ "status": "failed", "command": "pnpm test", "passed": 418, "failed": 3, "summary": "3 tests in CartDrawer fail: the test library is too old for React 19.", "fix": "Upgrade @testing-library/react to 16", "runId": run }))
        .execute(&st.db)
        .await
        .unwrap();
    crate::agent::states::after_run(&st.db, id, run, None).await.unwrap();
    let Json(v) = super::run_states::get(State(st.clone()), h(&p.token), Path(id)).await.unwrap();
    let card = &v["state"];
    assert_eq!(card["kind"], "failed");
    assert_eq!(card["step"], "Run the full test suite");
    assert_eq!(card["fix"], "Upgrade @testing-library/react to 16");
    assert_eq!(card["checkpoint"]["n"], 2);
    assert_eq!(card["rail"][2]["status"], "failed");
    assert_eq!(card["rail"][0]["label"], "Bump react and");
    assert_eq!(v["checkpoints"].as_array().unwrap().len(), 2);
    let ts: String = sqlx::query_scalar("select task_state from conversations where id = $1").bind(id).fetch_one(&st.db).await.unwrap();
    assert_eq!(ts, "needs_you");
    // Someone else can't see it.
    let other = person(&st, "Other").await;
    assert_eq!(status(&super::run_states::get(State(st.clone()), h(&other.token), Path(id)).await.unwrap_err()), StatusCode::NOT_FOUND);

    // The retry prompt names the checkpoint, the cause and the fix.
    let (prompt, tree, next) = crate::agent::states::retry_plan(&st.db, id, true).await.unwrap();
    assert!(prompt.contains("checkpoint 2") && prompt.contains("Upgrade @testing-library/react to 16") && prompt.contains("too old"));
    assert_eq!(next["lastRetry"], "fix");
    // Files changed after the checkpoint go back.
    std::fs::write(root.join("a.txt"), "broken\n").unwrap();
    crate::agent::states::restore(&root, &tree.unwrap()).await.unwrap();
    assert_eq!(std::fs::read_to_string(root.join("a.txt")).unwrap(), "two\n");
    // A retry needs a model key here, so it can't start; the card stays as it was.
    let e = super::run_states::retry(State(st.clone()), h(&p.token), Path(id), Some(body(json!({ "fix": true })))).await.unwrap_err();
    assert_ne!(status(&e), StatusCode::OK);
    let card: Value = sqlx::query_scalar("select run_state from conversations where id = $1").bind(id).fetch_one(&st.db).await.unwrap();
    assert!(card.get("retrying").is_none());

    // A later run that passes turns the card green.
    sqlx::query("update conversations set checks = jsonb_set(checks, '{status}', '\"passed\"') where id = $1").bind(id).execute(&st.db).await.unwrap();
    crate::agent::states::after_run(&st.db, id, Uuid::now_v7(), None).await.unwrap();
    let card: Value = sqlx::query_scalar("select run_state from conversations where id = $1").bind(id).fetch_one(&st.db).await.unwrap();
    assert_eq!(card["resolved"], true);
    let e = crate::agent::states::retry_plan(&st.db, id, false).await.unwrap_err();
    assert!(e.to_string().contains("back on track"));

    // A provider out of credit is its own card.
    crate::agent::states::after_run(&st.db, id, Uuid::now_v7(), Some("anthropic error 400: Your credit balance is too low")).await.unwrap();
    let card: Value = sqlx::query_scalar("select run_state from conversations where id = $1").bind(id).fetch_one(&st.db).await.unwrap();
    assert_eq!((card["kind"].as_str(), card["cause"].as_str()), (Some("provider"), Some("credit")));
    // A cancel leaves no card change.
    crate::agent::states::after_run(&st.db, id, Uuid::now_v7(), Some("run cancelled by user")).await.unwrap();
    let card2: Value = sqlx::query_scalar("select run_state from conversations where id = $1").bind(id).fetch_one(&st.db).await.unwrap();
    assert_eq!(card, card2);
}

#[tokio::test]
async fn github_uninstall_and_reconnect_and_restart_recovery() {
    let st = st!();
    let p = person(&st, "Rohan").await;
    let id = Uuid::now_v7();
    sqlx::query("insert into conversations (id, user_id, title, channel, repo, task_state) values ($1, $2, 'Hindi menu', 'coding', 'kirana-labs/app', 'running')").bind(id).bind(p.id).execute(&st.db).await.unwrap();
    let inst = 900_000_000 + (Uuid::now_v7().as_u128() % 1_000_000) as i64;
    sqlx::query("insert into oauth_accounts (id, user_id, provider, provider_account_id, scopes) values ($1, $2, 'github_app', $3, '{kirana-labs}')")
        .bind(Uuid::now_v7())
        .bind(p.id)
        .bind(format!("{inst}:{}", p.id))
        .execute(&st.db)
        .await
        .unwrap();
    let n = super::run_states::github_cut(&st, &json!({ "action": "deleted", "installation": { "id": inst, "account": { "login": "kirana-labs" } }, "sender": { "login": "rohan" } })).await.unwrap();
    assert_eq!(n, 1);
    let card: Value = sqlx::query_scalar("select run_state from conversations where id = $1").bind(id).fetch_one(&st.db).await.unwrap();
    assert_eq!((card["kind"].as_str(), card["by"].as_str(), card["account"].as_str()), (Some("github"), Some("rohan"), Some("kirana-labs")));
    super::run_states::github_back(&st, p.id).await;
    let card: Value = sqlx::query_scalar("select run_state from conversations where id = $1").bind(id).fetch_one(&st.db).await.unwrap();
    assert_eq!(card["resolved"], true);

    // A run cut off by a restart is closed and listed to continue.
    let run = Uuid::now_v7();
    sqlx::query("insert into runs (id, conversation_id, user_id, status, model) values ($1, $2, $3, 'running', 'openai/m')").bind(run).bind(id).bind(p.id).execute(&st.db).await.unwrap();
    let list = crate::agent::recovery::recover(&st.db, Some(id)).await.unwrap();
    let mine = list.iter().find(|i| i.run_id == run).expect("listed to continue");
    assert_eq!((mine.conversation_id, mine.user_id), (id, p.id));
    let note: Value = sqlx::query_scalar("select parts from messages where conversation_id = $1 order by created_at desc limit 1").bind(id).fetch_one(&st.db).await.unwrap();
    assert!(note.to_string().contains("pick up from here by themselves"));
    let s: String = sqlx::query_scalar("select status from runs where id = $1").bind(run).fetch_one(&st.db).await.unwrap();
    assert_eq!(s, "failed");
}

// ── automations, integrations, webhooks ───────────────────────────────

#[tokio::test]
async fn router_builds_with_every_route() {
    let st = st!();
    let _ = super::router(st);
}

#[tokio::test]
async fn automations_save_list_limits_and_events() {
    use super::automations as au;
    let st = st!();
    let owner = person(&st, "Meera").await;
    let viewer = person(&st, "Vik").await;
    let ws = team(&st, &owner, &[(&viewer, "viewer")]).await;
    let base = json!({ "trig": "label", "p": "agent:fix", "repo": "billing-api", "br": "main", "ag": "work", "appr": "trig", "instr": "Fix the issue with a test.", "max": 1, "hrs": 2, "dup": true });
    // Checks repeated from the builder.
    let mut bad = base.clone();
    bad["instr"] = json!(" ");
    assert_eq!(status(&au::create(State(st.clone()), h(&owner.token), body(bad)).await.unwrap_err()), StatusCode::BAD_REQUEST);
    let mut bad = base.clone();
    bad["max"] = json!(60);
    assert_eq!(status(&au::create(State(st.clone()), h(&owner.token), body(bad)).await.unwrap_err()), StatusCode::BAD_REQUEST);
    let mut bad = base.clone();
    bad["repo"] = json!("nope");
    assert_eq!(status(&au::create(State(st.clone()), h(&owner.token), body(bad)).await.unwrap_err()), StatusCode::BAD_REQUEST);
    assert_eq!(status(&au::create(State(st.clone()), h(&viewer.token), body(base.clone())).await.unwrap_err()), StatusCode::FORBIDDEN);
    let Json(v) = au::create(State(st.clone()), h(&owner.token), body(base.clone())).await.unwrap();
    let id: Uuid = v["id"].as_str().unwrap().parse().unwrap();
    let mut cron = base.clone();
    cron["trig"] = json!("cron");
    cron["p"] = json!("Monday at 07:00");
    let Json(c) = au::create(State(st.clone()), h(&owner.token), body(cron)).await.unwrap();
    let cron_id: Uuid = c["id"].as_str().unwrap().parse().unwrap();
    let next: Option<chrono::DateTime<chrono::Utc>> = sqlx::query_scalar("select next_run_at from automations where id = $1").bind(cron_id).fetch_one(&st.db).await.unwrap();
    assert!(next.unwrap() > chrono::Utc::now());

    // A label event on the repository: stored for dry runs; this automation's run starts
    // (its maker has no model key here, so the start fails and says why).
    let ev = json!({ "action": "labeled", "label": { "name": "agent:fix" }, "repository": { "full_name": "kirana-labs/billing-api" },
                     "issue": { "number": 412, "title": "Cart total is off", "body": "Two coupons" }, "sender": { "login": "ritu" } });
    au::on_github_event(&st, "issues", &ev).await;
    let r = sqlx::query("select result, title, actor, item_key from automation_runs where automation_id = $1").bind(id).fetch_all(&st.db).await.unwrap();
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].get::<String, _>("title"), "#412 Cart total is off");
    assert_eq!(r[0].get::<String, _>("actor"), "Labelled by ritu");
    // A different label doesn't match.
    let mut other = ev.clone();
    other["label"]["name"] = json!("docs");
    au::on_github_event(&st, "issues", &other).await;
    // The daily limit (1) skips the next one, with its reason.
    au::on_github_event(&st, "issues", &ev).await;
    let r = sqlx::query("select result, skip_reason from automation_runs where automation_id = $1 order by started_at").bind(id).fetch_all(&st.db).await.unwrap();
    assert_eq!(r.len(), 2);
    assert_eq!(r[1].get::<String, _>("result"), "skip");
    assert_eq!(r[1].get::<Option<String>, _>("skip_reason").as_deref(), Some("daily limit"));
    // Paused: skipped, not queued.
    au::toggle(State(st.clone()), h(&owner.token), Path(id), body(json!({ "enabled": false }))).await.unwrap();
    au::on_github_event(&st, "issues", &ev).await;
    let n: i64 = sqlx::query_scalar("select count(*) from automation_runs where automation_id = $1").bind(id).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 2);

    // The list shows it with its runs and the week.
    let Json(l) = au::list(State(st.clone()), h(&viewer.token)).await.unwrap();
    let a = l["automations"].as_array().unwrap().iter().find(|a| a["id"] == id.to_string()).unwrap().clone();
    assert_eq!(a["on"], false);
    assert_eq!(a["runs"].as_array().unwrap().len(), 2);
    assert_eq!(a["recent"][0]["result"], "skip");
    assert_eq!(l["stats"]["skipped"], 1);
    assert_eq!(l["canEdit"], false);
    // The dry run finds the real event.
    let Json(d) = au::dry_run(State(st.clone()), h(&owner.token), body(json!({ "trig": "label", "p": "agent:fix", "repo": "billing-api" }))).await.unwrap();
    assert_eq!(d["event"]["t"], "#412 Cart total is off");
    assert!(d["week"][0].as_i64().unwrap() >= 2);

    // Duplicate (paused copy), delete (audited).
    let Json(dup) = au::duplicate(State(st.clone()), h(&owner.token), Path(id)).await.unwrap();
    let dup: Uuid = dup["id"].as_str().unwrap().parse().unwrap();
    let on: bool = sqlx::query_scalar("select enabled from automations where id = $1").bind(dup).fetch_one(&st.db).await.unwrap();
    assert!(!on);
    au::remove(State(st.clone()), h(&owner.token), Path(dup)).await.unwrap();
    let n: i64 = sqlx::query_scalar("select count(*) from audit_logs where workspace_id = $1 and action like 'automation.%'").bind(ws).fetch_one(&st.db).await.unwrap();
    assert!(n >= 5);

    // The generic webhook trigger checks its signature.
    let mut hook = base.clone();
    hook["trig"] = json!("hook");
    hook["p"] = json!("");
    let Json(hk) = au::create(State(st.clone()), h(&owner.token), body(hook)).await.unwrap();
    let hid: Uuid = hk["id"].as_str().unwrap().parse().unwrap();
    let secret = hk["secret"].as_str().unwrap().to_owned();
    let payload = br#"{"title":"Deploy failed","key":"deploy-9"}"#;
    let mut hh = HeaderMap::new();
    hh.insert("x-lovecode-signature", HeaderValue::from_static("sha256=00"));
    assert_eq!(status(&au::generic_hook(State(st.clone()), hh, Path(hid), axum::body::Bytes::from_static(payload)).await.unwrap_err()), StatusCode::UNAUTHORIZED);
    use hmac::{KeyInit, Mac};
    let mut mac = hmac::Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()).unwrap();
    mac.update(payload);
    let sig = format!("sha256={}", mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect::<String>());
    let mut hh = HeaderMap::new();
    hh.insert("x-lovecode-signature", HeaderValue::from_str(&sig).unwrap());
    au::generic_hook(State(st.clone()), hh, Path(hid), axum::body::Bytes::from_static(payload)).await.unwrap();
    let t: String = sqlx::query_scalar("select title from automation_runs where automation_id = $1").bind(hid).fetch_one(&st.db).await.unwrap();
    assert_eq!(t, "Deploy failed");

    // A task an automation started that becomes ready tells its approver.
    let conv = Uuid::now_v7();
    sqlx::query("insert into conversations (id, user_id, title, channel, workspace_id) values ($1, $2, 'Fix #412', 'coding', $3)").bind(conv).bind(owner.id).bind(ws).execute(&st.db).await.unwrap();
    sqlx::query("update automations set approver = $2 where id = $1").bind(id).bind(viewer.id.to_string()).execute(&st.db).await.unwrap();
    sqlx::query("update automation_runs set conversation_id = $2, result = 'run' where automation_id = $1 and result = 'fail'").bind(id).bind(conv).execute(&st.db).await.unwrap();
    au::task_moved(&st.db, conv, "ready_for_review").await;
    let n: i64 = sqlx::query_scalar("select count(*) from inbox_items where user_id = $1 and conversation_id = $2 and kind = 'approval'").bind(viewer.id).bind(conv).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 1);
    au::task_moved(&st.db, conv, "pr_open").await;
    let res: String = sqlx::query_scalar("select result from automation_runs where conversation_id = $1").bind(conv).fetch_one(&st.db).await.unwrap();
    assert_eq!(res, "ok");
}

#[tokio::test]
async fn integrations_permissions_gate_log_and_webhooks() {
    use super::{hooks, hub};
    let st = st!();
    let owner = person(&st, "Ananya").await;
    let member = person(&st, "Mo").await;
    let ws = team(&st, &owner, &[(&member, "member")]).await;
    let Json(v) = hub::list(State(st.clone()), h(&member.token)).await.unwrap();
    let gh = v["integrations"].as_array().unwrap().iter().find(|i| i["id"] == "github").unwrap().clone();
    assert_eq!(gh["perms"].as_array().unwrap().len(), 8);
    assert_eq!(gh["never"][0], "Merge a pull request, or push without being asked");
    assert_eq!(v["canEdit"], false);
    // Members can't change permissions; owners can, but never a locked one.
    assert_eq!(status(&hub::save(State(st.clone()), h(&member.token), Path("github".into()), body(json!({ "permissions": { "review": false } }))).await.unwrap_err()), StatusCode::FORBIDDEN);
    hub::save(State(st.clone()), h(&owner.token), Path("github".into()), body(json!({ "permissions": { "review": false, "read": false }, "scope": ["billing-api"] }))).await.unwrap();
    let saved: Value = sqlx::query_scalar("select permissions from workspace_integrations where workspace_id = $1 and provider = 'github'").bind(ws).fetch_one(&st.db).await.unwrap();
    assert_eq!(saved, json!({ "review": false }));
    // Slack isn't connected, so it can't be configured; its Connect says what's missing.
    assert_eq!(status(&hub::save(State(st.clone()), h(&owner.token), Path("slack".into()), body(json!({ "scope": ["#x"] }))).await.unwrap_err()), StatusCode::BAD_REQUEST);
    let e = hub::connect(State(st.clone()), h(&owner.token), Path("slack".into())).await.unwrap_err();
    assert!(e.to_string().contains("SLACK_CLIENT_ID"));

    // The gate, as an agent's tool call meets it.
    let ctx = {
        let w = crate::agent::tools::Workspace::new(std::env::temp_dir().join(format!("gate-{}", Uuid::now_v7().simple()))).unwrap();
        let mut c = crate::agent::tools::AgentContext::new(w, reqwest::Client::new(), None, "coding".into(), owner.id, st.db.clone());
        c.workspace_id = Some(ws);
        c.agent_key = Some("C".into());
        c.repo = Some("kirana-labs/billing-api".into());
        c.work_branch = Some("main".into());
        c
    };
    let refused = crate::agent::gate::check(&ctx, "publish_changes", &json!({})).await.unwrap_err();
    assert!(refused.to_string().contains("never main"));
    crate::agent::gate::check(&ctx, "github_read_file", &json!({ "owner": "kirana-labs", "repo": "billing-api", "path": "README.md" })).await.unwrap();
    let off = crate::agent::gate::check(&ctx, "github_list_pull_requests", &json!({ "owner": "kirana-labs", "repo": "billing-api" })).await.unwrap_err();
    assert!(off.to_string().contains("Off in your GitHub settings"));
    let scope = crate::agent::gate::check(&ctx, "github_read_file", &json!({ "owner": "kirana-labs", "repo": "dukaan-web", "path": "x" })).await.unwrap_err();
    assert!(scope.to_string().contains("Not in the repositories you added"));
    let Json(log) = hub::gate_log(State(st.clone()), h(&member.token), Query(Default::default())).await.unwrap();
    let log = log["log"].as_array().unwrap();
    assert_eq!(log.len(), 4);
    assert_eq!(log[3]["ok"], false);
    assert_eq!(log[3]["agent"], "C");
    let Json(v) = hub::list(State(st.clone()), h(&owner.token)).await.unwrap();
    let gh = v["integrations"].as_array().unwrap().iter().find(|i| i["id"] == "github").unwrap().clone();
    assert_eq!(gh["stats"], json!([1, 0, 3]));
    let audited: i64 = sqlx::query_scalar("select count(*) from audit_logs where workspace_id = $1 and action = 'integration.request_refused'").bind(ws).fetch_one(&st.db).await.unwrap();
    assert_eq!(audited, 3);

    // Webhooks: https only, public only; events queue for the ones that want them.
    assert_eq!(status(&hooks::create(State(st.clone()), h(&owner.token), body(json!({ "url": "http://hooks.example/x", "events": ["task.started"] }))).await.unwrap_err()), StatusCode::BAD_REQUEST);
    assert_eq!(status(&hooks::create(State(st.clone()), h(&owner.token), body(json!({ "url": "https://127.0.0.1/x", "events": ["task.started"] }))).await.unwrap_err()), StatusCode::BAD_REQUEST);
    assert_eq!(status(&hooks::create(State(st.clone()), h(&member.token), body(json!({ "url": "https://hooks.example/x", "events": ["task.started"] }))).await.unwrap_err()), StatusCode::FORBIDDEN);
    let Json(wh) = hooks::create(State(st.clone()), h(&owner.token), body(json!({ "url": "https://hooks.example.invalid/agents", "events": ["task.started", "task.failed"] }))).await.unwrap();
    assert!(wh["secret"].as_str().unwrap().starts_with("whsec_"));
    let hook: Uuid = wh["id"].as_str().unwrap().parse().unwrap();
    hooks::emit(&st.db, ws, "task.started", json!({ "task": "t1" })).await;
    hooks::emit(&st.db, ws, "pull_request.opened", json!({ "task": "t1" })).await;
    let n: i64 = sqlx::query_scalar("select count(*) from webhook_deliveries where webhook_id = $1").bind(hook).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 1);
    // The endpoint can't be reached: kept for a retry, not dropped.
    hooks::deliver_due(&st.db).await.unwrap();
    let r = sqlx::query("select status, attempts, next_at > now() as later from webhook_deliveries where webhook_id = $1").bind(hook).fetch_one(&st.db).await.unwrap();
    assert_eq!((r.get::<String, _>("status"), r.get::<i32, _>("attempts"), r.get::<bool, _>("later")), ("pending".into(), 1, true));
    // Past 24 hours it gives up.
    sqlx::query("update webhook_deliveries set created_at = now() - interval '25 hours', next_at = now() where webhook_id = $1").bind(hook).execute(&st.db).await.unwrap();
    hooks::deliver_due(&st.db).await.unwrap();
    let s: String = sqlx::query_scalar("select status from webhook_deliveries where webhook_id = $1").bind(hook).fetch_one(&st.db).await.unwrap();
    assert_eq!(s, "gave_up");
    // Disconnecting webhooks turns them off.
    hub::disconnect(State(st.clone()), h(&owner.token), Path("webhooks".into())).await.unwrap();
    let on: bool = sqlx::query_scalar("select enabled from webhooks where id = $1").bind(hook).fetch_one(&st.db).await.unwrap();
    assert!(!on);
    // Requests and the waitlist.
    assert_eq!(status(&hub::request(State(st.clone()), h(&member.token), body(json!({ "tool": "Asana", "what": "x" }))).await.unwrap_err()), StatusCode::BAD_REQUEST);
    hub::request(State(st.clone()), h(&member.token), body(json!({ "tool": "Asana", "what": "Move tasks to done when merged" }))).await.unwrap();
    hub::notify(State(st.clone()), h(&member.token), body(json!({ "provider": "gitlab" }))).await.unwrap();
    let Json(v) = hub::list(State(st.clone()), h(&member.token)).await.unwrap();
    assert_eq!(v["waiting"], json!(["gitlab"]));
}

#[tokio::test]
async fn repositories_connect_access_requests_and_home() {
    use super::repos;
    let st = st!();
    let owner = person(&st, "Wei").await;
    let lead = person(&st, "Lead").await;
    let asker = person(&st, "Rahul").await;
    let ws = team(&st, &owner, &[(&lead, "member"), (&asker, "member")]).await;
    let group: Uuid = sqlx::query_scalar("select id from groups where workspace_id = $1").bind(ws).fetch_one(&st.db).await.unwrap();
    sqlx::query("update groups set lead_id = $2 where id = $1").bind(group).bind(lead.id).execute(&st.db).await.unwrap();
    sqlx::query("insert into group_members (group_id, user_id) values ($1, $2)").bind(group).bind(lead.id).execute(&st.db).await.unwrap();
    super::perm::changed();

    let Json(v) = repos::list(State(st.clone()), h(&asker.token)).await.unwrap();
    let names: Vec<&str> = v["repos"].as_array().unwrap().iter().map(|r| r["repo"].as_str().unwrap()).collect();
    assert_eq!(names, vec!["kirana-labs/billing-api", "kirana-labs/dukaan-web"]);
    let billing = &v["repos"][0];
    assert_eq!(billing["groups"][0]["n"], "Payments");
    assert_eq!(billing["canStart"], false);
    assert_eq!(v["canConnect"], false);
    // Members can't connect or disconnect.
    assert_eq!(status(&repos::connect(State(st.clone()), h(&asker.token), body(json!({ "repo": "kirana-labs/infra" }))).await.unwrap_err()), StatusCode::FORBIDDEN);
    repos::connect(State(st.clone()), h(&owner.token), body(json!({ "repo": "Kirana-Labs/Infra", "groups": [group] }))).await.unwrap();
    let Json(v) = repos::list(State(st.clone()), h(&owner.token)).await.unwrap();
    assert_eq!(v["repos"].as_array().unwrap().len(), 3);

    // Asking for access goes to the group's lead; a second ask is refused.
    let Json(a) = repos::ask(State(st.clone()), h(&asker.token), path2("kirana-labs/billing-api"), body(json!({ "why": "Fix the payout timeout" }))).await.unwrap();
    let req: Uuid = a["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(status(&repos::ask(State(st.clone()), h(&asker.token), path2("kirana-labs/billing-api"), body(json!({}))).await.unwrap_err()), StatusCode::CONFLICT);
    let n: i64 = sqlx::query_scalar("select count(*) from inbox_items where user_id = $1 and kind = 'approval'").bind(lead.id).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 1);
    // The asker can't answer their own; the lead sees and approves it.
    assert_eq!(status(&repos::approve(State(st.clone()), h(&asker.token), Path(req), None).await.unwrap_err()), StatusCode::FORBIDDEN);
    let Json(home) = repos::home(State(st.clone()), h(&lead.token), path2("kirana-labs/billing-api")).await.unwrap();
    assert_eq!(home["requests"][0]["why"], "Fix the payout timeout");
    assert_eq!(home["groups"][0]["lead"], "Lead");
    assert_eq!(home["protected"][0][0], "main");
    repos::approve(State(st.clone()), h(&lead.token), Path(req), None).await.unwrap();
    super::perm::changed();
    let Json(v) = repos::list(State(st.clone()), h(&asker.token)).await.unwrap();
    assert_eq!(v["repos"].as_array().unwrap().iter().find(|r| r["repo"] == "kirana-labs/billing-api").unwrap()["canStart"], true);
    // The grant ends on its own.
    sqlx::query("update repo_grants set expires_at = now() - interval '1 minute' where user_id = $1").bind(asker.id).execute(&st.db).await.unwrap();
    super::perm::changed();
    let Json(v) = repos::list(State(st.clone()), h(&asker.token)).await.unwrap();
    assert_eq!(v["repos"][0]["canStart"], false);
    // Asked "until removed" (0 days): the grant lasts until someone removes it.
    let Json(a) = repos::ask(State(st.clone()), h(&asker.token), path2("kirana-labs/billing-api"), body(json!({ "days": 0 }))).await.unwrap();
    let Json(home) = repos::home(State(st.clone()), h(&lead.token), path2("kirana-labs/billing-api")).await.unwrap();
    assert_eq!(home["requests"][0]["days"], 0);
    repos::approve(State(st.clone()), h(&lead.token), Path(a["id"].as_str().unwrap().parse().unwrap()), None).await.unwrap();
    let long: bool = sqlx::query_scalar("select expires_at > now() + interval '50 years' from repo_grants where user_id = $1").bind(asker.id).fetch_one(&st.db).await.unwrap();
    assert!(long);
    sqlx::query("delete from repo_grants where user_id = $1").bind(asker.id).execute(&st.db).await.unwrap();
    super::perm::changed();
    // Decline sends a note.
    let Json(a) = repos::ask(State(st.clone()), h(&asker.token), path2("kirana-labs/billing-api"), body(json!({}))).await.unwrap();
    repos::decline(State(st.clone()), h(&owner.token), Path(a["id"].as_str().unwrap().parse().unwrap())).await.unwrap();
    let n: i64 = sqlx::query_scalar("select count(*) from inbox_items where user_id = $1 and kind = 'alert'").bind(asker.id).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 3);

    // The home lists the repository's own tasks and pull requests.
    sqlx::query("insert into conversations (id, user_id, title, channel, repo, workspace_id, task_state, pr_number, pr_state) values ($1, $2, 'Invoice GST rounding', 'coding', 'kirana-labs/billing-api', $3, 'pr_open', 482, 'open')")
        .bind(Uuid::now_v7()).bind(owner.id).bind(ws).execute(&st.db).await.unwrap();
    let Json(home) = repos::home(State(st.clone()), h(&owner.token), path2("kirana-labs/billing-api")).await.unwrap();
    assert_eq!(home["prs"][0]["number"], 482);
    assert_eq!(home["done"][0]["title"], "Invoice GST rounding");
    assert_eq!(home["month"], 1);
    // Disconnect: gone from the list, audited.
    repos::disconnect(State(st.clone()), h(&owner.token), path2("kirana-labs/infra")).await.unwrap();
    let Json(v) = repos::list(State(st.clone()), h(&owner.token)).await.unwrap();
    assert_eq!(v["repos"].as_array().unwrap().len(), 2);
    let n: i64 = sqlx::query_scalar("select count(*) from audit_logs where workspace_id = $1 and action like 'repo.%'").bind(ws).fetch_one(&st.db).await.unwrap();
    assert!(n >= 6);
}

// ── notices: emails and web push ───────────────────────────────────────

#[tokio::test]
async fn notices_review_ask_answer_unsubscribe_weekly_and_budget() {
    use super::notices;
    let st = st!();
    let owner = person(&st, "Owner").await;
    let ws = team(&st, &owner, &[]).await;
    let sent = |kind: &'static str, to: String| {
        let db = st.db.clone();
        async move {
            sqlx::query("select subject, html_body, text_body, list_unsubscribe from sent_emails where kind = $1 and lower(to_address) = lower($2) order by created_at")
                .bind(kind)
                .bind(to)
                .fetch_all(&db)
                .await
                .unwrap()
        }
    };

    // Ready for review: one email to whoever started the task, with a real unsubscribe.
    let task = Uuid::now_v7();
    sqlx::query(
        "insert into conversations (id, user_id, title, channel, repo, workspace_id, work_branch, diff_added, diff_removed, diff_files, changed_files, checks, team_state)
         values ($1, $2, 'Add refund webhooks', 'coding', 'kirana-labs/billing-api', $3, 'lc/refund-webhooks', 278, 22, 4, $4, $5, $6)",
    )
    .bind(task)
    .bind(owner.id)
    .bind(ws)
    .bind(json!([["src/webhooks/refunds.ts", 148, 0], ["src/orders/status.ts", 36, 22]]))
    .bind(json!({ "passed": 46, "failed": 0 }))
    .bind(json!({}))
    .execute(&st.db)
    .await
    .unwrap();
    crate::agent::team::set_state(&st.db, task, "ready_for_review", None).await.unwrap();
    crate::notify::run_due(&st).await.unwrap();
    let rows = sent("review", owner.email.clone()).await;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].get::<String, _>("subject"), "Ready for review: Add refund webhooks");
    let html: String = rows[0].get("html_body");
    assert!(html.contains("46 tests pass.") && html.contains("http://app.test/review/"));
    let unsub: String = rows[0].get("list_unsubscribe");
    assert!(unsub.starts_with("http://api.test/email/unsubscribe?t="));

    // The unsubscribe link asks first, then turns review emails off in Settings.
    let t = urlencoding::decode(unsub.split("t=").nth(1).unwrap()).unwrap().into_owned();
    let page = notices::unsubscribe_page(Query(notices::T { t: t.clone() })).await;
    assert_eq!(page.status(), StatusCode::OK);
    notices::unsubscribe(State(st.clone()), Query(notices::T { t: t.clone() })).await.unwrap();
    let p = crate::notify::prefs(&st.db, owner.id).await.unwrap();
    assert!(!p.wants(crate::notify::Event::Review, crate::notify::Channel::Email));
    assert!(p.wants(crate::notify::Event::Question, crate::notify::Channel::Email));
    // A forged token is refused.
    let bad = notices::unsubscribe(State(st.clone()), Query(notices::T { t: r#"{"k":"unsub","e":"x@y","c":"weekly"}"#.into() })).await.unwrap();
    assert_eq!(bad.status(), StatusCode::NOT_FOUND);
    // Back to review: no second email now.
    sqlx::query("update notify_queue set sent_at = now() - interval '1 hour' where ref_id = $1").bind(task).execute(&st.db).await.unwrap();
    crate::agent::team::set_state(&st.db, task, "running", None).await.unwrap();
    crate::agent::team::set_state(&st.db, task, "ready_for_review", None).await.unwrap();
    crate::notify::run_due(&st).await.unwrap();
    assert_eq!(sent("review", owner.email.clone()).await.len(), 1);
    let outcome: String = sqlx::query_scalar("select outcome from notify_queue where ref_id = $1").bind(task).fetch_one(&st.db).await.unwrap();
    assert_eq!(outcome, "nothing (off)");

    // An agent asks; nobody looks for a while; the email carries one-click answers.
    let run = Uuid::now_v7();
    sqlx::query("insert into runs (id, user_id, conversation_id, status, model) values ($1, $2, $3, 'running', 'm')").bind(run).bind(owner.id).bind(task).execute(&st.db).await.unwrap();
    let q = crate::agent::team::store_question(&st.db, run, task, Some(ws), owner.id, "main", "Move to version 16?", &["Yes, move to 16".into(), "Keep 13".into()], &[])
        .await
        .unwrap();
    crate::notify::run_due(&st).await.unwrap();
    assert!(sent("ask", owner.email.clone()).await.is_empty(), "waits before emailing");
    sqlx::query("update notify_queue set send_after = now() where ref_id = $1").bind(q).execute(&st.db).await.unwrap();
    crate::notify::run_due(&st).await.unwrap();
    let rows = sent("ask", owner.email.clone()).await;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].get::<String, _>("subject"), "lovecode has a question about Add refund webhooks");
    let text: String = rows[0].get("text_body");
    let link = text.lines().find(|l| l.contains("/email/answer?t=")).unwrap().trim();
    let t = urlencoding::decode(link.split("t=").nth(1).unwrap()).unwrap().into_owned();
    let page = notices::answer_page(State(st.clone()), Query(notices::T { t: t.clone() })).await.unwrap();
    assert_eq!(page.status(), StatusCode::OK);
    // The asked question isn't answered by opening the link.
    let open: bool = sqlx::query_scalar("select answered_at is null from run_questions where id = $1").bind(q).fetch_one(&st.db).await.unwrap();
    assert!(open);
    // Waiting run: the answer reaches it directly.
    let waiting = crate::agent::team::wait_for(q);
    notices::answer(State(st.clone()), Query(notices::T { t: t.clone() })).await.unwrap();
    assert_eq!(waiting.await.unwrap(), "Yes, move to 16");
    let (answer, inbox): (String, String) = sqlx::query_as("select q.answer, i.state from run_questions q join inbox_items i on i.question_id = q.id where q.id = $1")
        .bind(q)
        .fetch_one(&st.db)
        .await
        .unwrap();
    assert_eq!((answer.as_str(), inbox.as_str()), ("Yes, move to 16", "done"));
    // The same link again changes nothing.
    notices::answer(State(st.clone()), Query(notices::T { t })).await.unwrap();
    let n: i64 = sqlx::query_scalar("select count(*) from run_questions where id = $1 and answer = 'Yes, move to 16'").bind(q).fetch_one(&st.db).await.unwrap();
    assert_eq!(n, 1);
    // A question answered in the app in time is never emailed.
    let q2 = crate::agent::team::store_question(&st.db, run, task, Some(ws), owner.id, "main", "Run the slow tests too?", &[], &[]).await.unwrap();
    crate::agent::team::record_answer(&st.db, q2, "No", Some(owner.id)).await.unwrap();
    sqlx::query("update notify_queue set send_after = now() where ref_id = $1").bind(q2).execute(&st.db).await.unwrap();
    crate::notify::run_due(&st).await.unwrap();
    assert_eq!(sent("ask", owner.email.clone()).await.len(), 1);

    // The Monday summary: merged work, the reviewer who opened the most, who waits.
    sqlx::query("update conversations set merged_at = now() - interval '1 day', pr_number = 7 where id = $1").bind(task).execute(&st.db).await.unwrap();
    let n = crate::notify::weekly_for(&st, ws, "Kirana Labs", chrono::Utc::now() + chrono::Duration::hours(1), chrono::Utc::now().date_naive()).await.unwrap();
    assert_eq!(n, 1);
    let rows = sent("weekly", owner.email.clone()).await;
    assert_eq!(rows[0].get::<String, _>("subject"), "Kirana Labs this week: 1 pull request merged");
    assert!(rows[0].get::<String, _>("html_body").contains("Payments") || rows[0].get::<String, _>("html_body").contains("No group"));

    // Budget alerts: once at 80%, once at 100%, never twice.
    let group: Uuid = sqlx::query_scalar("select id from groups where workspace_id = $1").bind(ws).fetch_one(&st.db).await.unwrap();
    assert!(!crate::notify::budget_alert(&st, ws, group, 70, 100).await.unwrap());
    assert!(crate::notify::budget_alert(&st, ws, group, 81, 100).await.unwrap());
    assert!(!crate::notify::budget_alert(&st, ws, group, 90, 100).await.unwrap());
    assert!(crate::notify::budget_alert(&st, ws, group, 100, 100).await.unwrap());
    let rows = sent("budget", owner.email.clone()).await;
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].get::<String, _>("subject").split(" has used ").nth(1).unwrap().split('%').next().unwrap(), "81");

    // Web push: only browser push services, valid keys, one's own devices.
    let Json(k) = notices::push_key(State(st.clone())).await.unwrap();
    assert_eq!(<base64ct::Base64UrlUnpadded as base64ct::Encoding>::decode_vec(k["publicKey"].as_str().unwrap()).unwrap().len(), 65);
    let p256 = {
        use aws_lc_rs::agreement::{ECDH_P256, PrivateKey};
        let k = PrivateKey::generate(&ECDH_P256).unwrap();
        <base64ct::Base64UrlUnpadded as base64ct::Encoding>::encode_string(k.compute_public_key().unwrap().as_ref())
    };
    let bad = notices::push_add(State(st.clone()), h(&owner.token), body(json!({ "endpoint": "https://evil.example/x", "keys": { "p256dh": p256, "auth": "BTBZMqHH6r4Tts7J_aSIgg" } }))).await;
    assert_eq!(status(&bad.unwrap_err()), StatusCode::BAD_REQUEST);
    let endpoint = format!("https://fcm.googleapis.com/fcm/send/{}", Uuid::now_v7());
    let Json(a) = notices::push_add(State(st.clone()), h(&owner.token), body(json!({ "endpoint": endpoint, "keys": { "p256dh": p256, "auth": "BTBZMqHH6r4Tts7J_aSIgg" }, "label": "Chrome on Mac" }))).await.unwrap();
    let Json(l) = notices::push_list(State(st.clone()), h(&owner.token)).await.unwrap();
    assert_eq!(l["devices"][0]["label"], "Chrome on Mac");
    assert_eq!(l["devices"][0]["service"], "fcm.googleapis.com");
    let other = person(&st, "Other").await;
    let id: Uuid = a["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(status(&notices::push_remove(State(st.clone()), h(&other.token), Path(id)).await.unwrap_err()), StatusCode::NOT_FOUND);
    notices::push_remove(State(st.clone()), h(&owner.token), Path(id)).await.unwrap();
    // Turning it off in the browser forgets it by its endpoint, only one's own.
    notices::push_add(State(st.clone()), h(&owner.token), body(json!({ "endpoint": endpoint, "keys": { "p256dh": p256, "auth": "BTBZMqHH6r4Tts7J_aSIgg" } }))).await.unwrap();
    let Json(r) = notices::push_unsubscribe(State(st.clone()), h(&other.token), body(json!({ "endpoint": endpoint }))).await.unwrap();
    assert_eq!(r["removed"], 0);
    let Json(r) = notices::push_unsubscribe(State(st.clone()), h(&owner.token), body(json!({ "endpoint": endpoint }))).await.unwrap();
    assert_eq!(r["removed"], 1);

    // The gallery's server renders need a sign-in.
    assert!(notices::preview(State(st.clone()), HeaderMap::new(), Path("review".into())).await.is_err());
    let r = notices::preview(State(st.clone()), h(&owner.token), Path("weekly".into())).await.unwrap();
    assert_eq!(r.status(), StatusCode::OK);
}

/// Each test account signs up from its own address, so the sign-up limit
/// (ten an hour from one address) doesn't trip across tests.
fn signup_headers() -> HeaderMap {
    let mut hh = h("x");
    let n = Uuid::now_v7().as_u128();
    hh.insert("x-real-ip", HeaderValue::from_str(&format!("203.0.{}.{}", (n >> 8) as u8, n as u8)).unwrap());
    hh
}

/// A task without a repository: its files are the only copy, so clean-up
/// leaves them, and the person can take them away.
#[tokio::test]
async fn code_without_a_repository_is_kept_and_can_be_taken() {
    let st = st!();
    let p = person(&st, "Isha").await;
    let other = person(&st, "Zoya").await;
    let mut ids = Vec::new();
    for repo in [None, Some("kirana-labs/app")] {
        let id = Uuid::now_v7();
        sqlx::query("insert into conversations (id, user_id, title, channel, repo, updated_at) values ($1, $2, 'Todo app: v1!', 'coding', $3, now() - interval '40 days')")
            .bind(id).bind(p.id).bind(repo).execute(&st.db).await.unwrap();
        let root = super::agent::workspace_path_for(&st, &p.id, &id, None).unwrap();
        std::fs::create_dir_all(root.join("src/node_modules/x")).unwrap();
        std::fs::write(root.join("src/app.js"), "let a = 1\n").unwrap();
        std::fs::write(root.join("src/node_modules/x/i.js"), "x\n").unwrap();
        ids.push((id, root));
    }
    super::task_cleanup::clean(&st).await.unwrap();
    assert!(ids[0].1.join("src/app.js").exists(), "the only copy stays");
    assert!(!ids[1].1.exists(), "a repository task is checked out again");

    let id = ids[0].0;
    #[cfg(unix)]
    std::os::unix::fs::symlink("/etc/hosts", ids[0].1.join("hosts")).unwrap();
    let res = super::files::download(State(st.clone()), Path(id), h(&p.token)).await.unwrap();
    assert!(res.headers()["content-disposition"].to_str().unwrap().contains("todo-app-v1.zip"));
    let zip = axum::body::to_bytes(res.into_body(), 1 << 20).await.unwrap();
    let has = |s: &str| zip.windows(s.len()).any(|w| w == s.as_bytes());
    assert!(has("todo-app-v1/src/app.js") && has("let a = 1"));
    assert!(!has("node_modules") && !has("hosts"), "no packages, no links out");
    assert!(super::files::download(State(st.clone()), Path(id), h(&other.token)).await.is_err());

    // Putting it on GitHub needs GitHub, a sane name and its own starter.
    let put = |token: String, id: Uuid, name: &str| super::repository::create(State(st.clone()), h(&token), Path(id), body(json!({ "name": name })));
    assert!(matches!(put(p.token.clone(), id, "todo").await.unwrap_err(), super::error::AppError::Detail(_, "connect_github", _, _)));
    assert_eq!(status(&put(p.token.clone(), id, "a b").await.unwrap_err()), StatusCode::BAD_REQUEST);
    assert_eq!(status(&put(p.token.clone(), ids[1].0, "todo").await.unwrap_err()), StatusCode::CONFLICT);
    assert!(put(other.token.clone(), id, "todo").await.is_err());
    std::fs::remove_dir_all(&ids[0].1).ok();
}

/// A task without a repository has a history of its own: a step that writes
/// can be undone, and installed packages aren't part of it.
#[tokio::test]
async fn a_task_without_a_repository_can_undo_a_step() {
    if !crate::agent::sandbox::available() {
        eprintln!("sandbox not available; skipping");
        return;
    }
    let root = std::env::temp_dir().join(format!("lovecode-own-history-{}", Uuid::now_v7().simple()));
    std::fs::create_dir_all(root.join("node_modules")).unwrap();
    std::fs::write(root.join("a.txt"), "one\n").unwrap();
    std::fs::write(root.join("node_modules/x.js"), "x\n").unwrap();
    let step = |name: &str| vec![serde_json::from_value::<crate::agent::openai::ToolCall>(json!({ "id": "1", "type": "function", "function": { "name": name, "arguments": "{}" } })).unwrap()];
    let run = Uuid::now_v7();
    assert!(crate::delta::before_tools(&root, false, run, &step("read_file")).await.is_none());
    assert!(!root.join(".git").exists(), "reading starts nothing");
    let before = crate::delta::before_tools(&root, false, run, &step("write_file")).await.expect("a tree before the step");
    std::fs::write(root.join("a.txt"), "two\n").unwrap();
    std::fs::write(root.join("node_modules/x.js"), "y\n").unwrap();
    let after = crate::delta::before_tools(&root, false, run, &step("exec")).await.expect("a tree after it");
    assert_ne!(before, after);
    assert_eq!(crate::delta::undo(&root, &before, &after).await.unwrap(), ["a.txt"]);
    assert_eq!(std::fs::read_to_string(root.join("a.txt")).unwrap(), "one\n");
    assert_eq!(std::fs::read_to_string(root.join("node_modules/x.js")).unwrap(), "y\n");
    std::fs::remove_dir_all(root).ok();
}

/// A task's code is kept in the account: changed and deleted files follow,
/// a lost folder comes back, and losing it never deletes the copy.
#[tokio::test]
async fn code_without_a_repository_is_kept_in_the_account() {
    use crate::agent::task_files;
    let st = st!();
    let p = person(&st, "Meera").await;
    let id = Uuid::now_v7();
    sqlx::query("insert into conversations (id, user_id, title, channel) values ($1, $2, 'Shop', 'coding')").bind(id).bind(p.id).execute(&st.db).await.unwrap();
    let root = super::agent::workspace_path_for(&st, &p.id, &id, None).unwrap();
    std::fs::create_dir_all(root.join("src")).unwrap();
    std::fs::create_dir_all(root.join("node_modules/x")).unwrap();
    std::fs::write(root.join("node_modules/x/i.js"), "x").unwrap();
    std::fs::write(root.join("src/a.js"), "one").unwrap();
    std::fs::write(root.join("logo.png"), [0u8, 159, 146, 150]).unwrap();
    std::fs::write(root.join("run.sh"), "#!/bin/sh\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(root.join("run.sh"), std::fs::Permissions::from_mode(0o755)).unwrap();
        std::os::unix::fs::symlink("/etc/hosts", root.join("hosts")).unwrap();
    }
    task_files::save(&st.db, id, &root).await.unwrap();
    let kept = || async { sqlx::query_scalar::<_, String>("select path from task_files where conversation_id = $1 order by path").bind(id).fetch_all(&st.db).await.unwrap() };
    assert_eq!(kept().await, ["logo.png", "run.sh", "src/a.js"]);

    std::fs::write(root.join("src/a.js"), "two").unwrap();
    std::fs::rename(root.join("logo.png"), root.join("src/logo.png")).unwrap();
    task_files::save(&st.db, id, &root).await.unwrap();
    assert_eq!(kept().await, ["run.sh", "src/a.js", "src/logo.png"]);

    // The folder is lost. Saving then keeps the copy; opening brings it back.
    std::fs::remove_dir_all(&root).unwrap();
    std::fs::create_dir_all(&root).unwrap();
    task_files::save(&st.db, id, &root).await.unwrap();
    assert_eq!(kept().await.len(), 3);
    let listed = super::files::list_files(State(st.clone()), Path(id), h(&p.token)).await.unwrap().0;
    assert_eq!(listed["files"].as_array().unwrap().len(), 3, "{listed}");
    assert_eq!(std::fs::read(root.join("src/logo.png")).unwrap(), [0u8, 159, 146, 150]);
    assert_eq!(std::fs::read_to_string(root.join("src/a.js")).unwrap(), "two");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert!(std::fs::metadata(root.join("run.sh")).unwrap().permissions().mode() & 0o100 != 0);
    }
    std::fs::remove_dir_all(&root).ok();
}

/// Who may push straight to the base branch, and whose words count.
#[tokio::test]
async fn only_the_starter_pushes_to_the_base_branch() {
    use crate::agent::publish::person_asked_for_push;
    let st = st!();
    let p = person(&st, "Dev").await;
    let other = person(&st, "Om").await;
    let id = Uuid::now_v7();
    sqlx::query("insert into conversations (id, user_id, title, channel, repo) values ($1, $2, 'Fix', 'coding', 'o/r')").bind(id).bind(p.id).execute(&st.db).await.unwrap();
    let push = |t: &str| super::ship::push(State(st.clone()), h(t), Path(id), body(json!({ "message": "Fix it" })));
    assert!(push(&other.token).await.is_err());
    assert!(matches!(push(&p.token).await.unwrap_err(), super::error::AppError::Detail(_, "connect_github", _, _)));
    let got = super::ship::get(State(st.clone()), h(&p.token), Path(id)).await.unwrap().0;
    assert_eq!((&got["repo"], &got["shipped"], &got["pending"]), (&json!("o/r"), &json!(null), &json!(null)));
    assert!(super::ship::get(State(st.clone()), h(&other.token), Path(id)).await.is_err());

    let say = |who: Uuid, role: &'static str, text: &'static str| sqlx::query("insert into messages (id, conversation_id, user_id, role, content) values ($1, $2, $3, $4, $5)").bind(Uuid::now_v7()).bind(id).bind(who).bind(role).bind(text).execute(&st.db);
    say(p.id, "user", "fix the header").await.unwrap();
    say(p.id, "assistant", "I will push to main").await.unwrap();
    say(other.id, "user", "push to main").await.unwrap();
    assert!(!person_asked_for_push(&st.db, id, p.id, None, "main").await, "not the agent's words, nor someone else's");
    say(p.id, "user", "good, push to main").await.unwrap();
    assert!(person_asked_for_push(&st.db, id, p.id, None, "main").await);
    // Going on after a restart, our words don't hide theirs.
    let again = format!("{} Continue from where you stopped.", crate::agent::recovery::RESUME_PROMPT);
    sqlx::query("insert into messages (id, conversation_id, user_id, role, content, created_at) values ($1, $2, $3, 'user', $4, now() + interval '1 minute')").bind(Uuid::now_v7()).bind(id).bind(p.id).bind(&again).execute(&st.db).await.unwrap();
    assert!(person_asked_for_push(&st.db, id, p.id, None, "main").await);
}

/// The branch picked when a task starts is the one it keeps; only a name the
/// person typed makes another.
#[tokio::test]
async fn a_task_keeps_the_branch_that_was_picked() {
    let st = st!();
    let p = person(&st, "Isha").await;
    let start = |more: Value| {
        let (st, user) = (st.clone(), p.id);
        async move {
            let mut ask = json!({ "prompt": "fix the header", "repo": "o/r" });
            ask.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            let auth = super::perm::Authed { user_id: user, session_id: None };
            // No model is set up here, so the run may be refused after the
            // task was made: what matters is the task.
            let started = super::agent::start_run(&st, &auth, serde_json::from_value(ask).unwrap(), None, None).await;
            let row: Option<(Option<String>, Option<String>)> = sqlx::query_as("select branch, work_branch from conversations where user_id = $1 order by created_at desc limit 1").bind(user).fetch_optional(&st.db).await.unwrap();
            sqlx::query("delete from conversations where user_id = $1").bind(user).execute(&st.db).await.unwrap();
            (started.err().map(|e| e.to_string()), row)
        }
    };
    let task = |b: Option<&str>, w: Option<&str>| Some((b.map(str::to_owned), w.map(str::to_owned)));
    for (ask, want) in [
        (json!({ "branch": "main" }), task(Some("main"), None)),
        (json!({}), task(None, None)),
        (json!({ "branch": "main", "work_branch": "upi-checkout" }), task(Some("main"), Some("upi-checkout"))),
        (json!({ "branch": "main", "work_branch": "main" }), task(Some("main"), None)),
        (json!({ "branch": "fix/#12-cart" }), task(Some("fix/#12-cart"), None)),
    ] {
        let (err, got) = start(ask.clone()).await;
        assert_eq!(got, want, "{ask}: {err:?}");
    }
    // A name no push would take is refused now, not after the work.
    let (err, got) = start(json!({ "branch": "main", "work_branch": "a//b" })).await;
    assert!(got.is_none() && err.unwrap().contains("invalid branch"));
}

/// Every repository and every task with code is a project; its secrets are
/// write-only, the agents get test values only, and moving to GitHub keeps
/// the name and secrets.
#[tokio::test]
async fn projects_hold_tasks_and_secrets() {
    use super::projects;
    let st = st!();
    let p = person(&st, "Ravi").await;
    let other = person(&st, "Simran").await;
    let task = |title: &'static str, repo: Option<&'static str>| {
        let (st, user) = (st.clone(), p.id);
        async move {
            let id = Uuid::now_v7();
            sqlx::query("insert into conversations (id, user_id, title, channel, repo) values ($1, $2, $3, 'coding', $4)").bind(id).bind(user).bind(title).bind(repo).execute(&st.db).await.unwrap();
            id
        }
    };
    let file = |id: Uuid, path: &'static str| {
        let st = st.clone();
        async move { drop(sqlx::query("insert into task_files (conversation_id, path, hash, data) values ($1, $2, 'h', 'd')").bind(id).bind(path).execute(&st.db).await.unwrap()) }
    };
    let shop = task("Chai shop", None).await;
    file(shop, "index.html").await;
    let drawing = task("Just a drawing", None).await;
    file(drawing, ".lovecode/designs/a/index.html").await;
    task("Only a question", None).await;
    task("Fix the menu", Some("Ravi/Bakery")).await;
    task("Add photos", Some("ravi/bakery")).await;

    let list = |t: &str| projects::list(State(st.clone()), h(t));
    let l = list(&p.token).await.unwrap().0["projects"].as_array().unwrap().clone();
    let mut names: Vec<&str> = l.iter().map(|x| x["name"].as_str().unwrap()).collect();
    names.sort();
    assert_eq!(names, ["Chai shop", "bakery"]);
    assert_eq!(list(&p.token).await.unwrap().0["projects"].as_array().unwrap().len(), 2, "listing again makes no more");
    assert!(list(&other.token).await.unwrap().0["projects"].as_array().unwrap().is_empty());
    let id = |n: &str| l.iter().find(|x| x["name"] == n).unwrap()["id"].as_str().unwrap().parse::<Uuid>().unwrap();
    let (chai, bakery) = (id("Chai shop"), id("bakery"));
    let home = |t: &str, id: Uuid| projects::home(State(st.clone()), h(t), Path(id));
    let b = home(&p.token, bakery).await.unwrap().0;
    assert_eq!((b["tasks"].as_array().unwrap().len(), &b["canStart"], &b["canSecrets"]), (2, &json!(true), &json!(true)));
    assert_eq!(status(&home(&other.token, chai).await.unwrap_err()), StatusCode::NOT_FOUND);

    let set = |t: &str, id: Uuid, n: &str, v: Value| projects::set_secret(State(st.clone()), h(t), Path((id, n.to_owned())), body(v));
    assert_eq!(status(&set(&p.token, chai, "bad-name", json!({ "test": "x" })).await.unwrap_err()), StatusCode::BAD_REQUEST);
    assert_eq!(status(&set(&p.token, chai, "KEY", json!({ "test": "" })).await.unwrap_err()), StatusCode::BAD_REQUEST);
    assert_eq!(status(&set(&other.token, chai, "KEY", json!({ "test": "x" })).await.unwrap_err()), StatusCode::NOT_FOUND);
    set(&p.token, chai, "STRIPE_KEY", json!({ "test": "test-value-1", "live": "live-value-1" })).await.unwrap();
    set(&p.token, chai, "ONLY_LIVE", json!({ "live": "live-value-2" })).await.unwrap();
    set(&p.token, bakery, "STRIPE_KEY", json!({ "test": "test-bakery" })).await.unwrap();
    set(&p.token, chai, "STRIPE_KEY", json!({ "test": "test-value-3" })).await.unwrap();
    let c = home(&p.token, chai).await.unwrap().0;
    assert_eq!(c["secrets"].as_array().unwrap().iter().map(|s| (s["name"].as_str().unwrap(), s["test"] == true, s["live"] == true)).collect::<Vec<_>>(), [("ONLY_LIVE", false, true), ("STRIPE_KEY", true, true)]);
    assert!(!c.to_string().contains("-value-"));
    let stored: Vec<String> = sqlx::query_scalar("select ciphertext from project_secrets where project_id = $1").bind(chai).fetch_all(&st.db).await.unwrap();
    assert!(stored.len() == 3 && stored.iter().all(|s| !s.contains("-value-")));

    // The agents: test values, each project its own, over the shared ones.
    let ws: Uuid = sqlx::query_scalar("select workspace_id from projects where id = $1").bind(chai).fetch_one(&st.db).await.unwrap();
    let one = |v: &str| vec![("STRIPE_KEY".to_owned(), v.to_owned())];
    assert_eq!(crate::env::secrets_for_task(&st.db, ws, shop).await.unwrap(), one("test-value-3"));
    environments::add_secret(State(st.clone()), h(&p.token), body(json!({ "name": "STRIPE_KEY", "value": "shared", "exposure": "agents", "scope": "all" }))).await.unwrap();
    assert_eq!(crate::env::secrets_for(&st.db, ws, "Ravi/Bakery", crate::env::Phase::Agents).await.unwrap(), one("test-bakery"));
    projects::delete_secret(State(st.clone()), h(&p.token), Path((bakery, "STRIPE_KEY".into()))).await.unwrap();
    assert_eq!(crate::env::secrets_for(&st.db, ws, "Ravi/Bakery", crate::env::Phase::Agents).await.unwrap(), one("shared"));
    assert_eq!(home(&p.token, bakery).await.unwrap().0["shared"], json!(["STRIPE_KEY"]));

    projects::rename(State(st.clone()), h(&p.token), Path(chai), body(json!({ "name": "Ravi's chai" }))).await.unwrap();
    let d = projects::deploys(State(st.clone()), h(&p.token), Path(chai)).await.unwrap().0;
    assert_eq!((&d["why"], d["deploys"].as_array().unwrap().len()), (&json!("no_repo"), 0));

    // The code goes to a repository that was already listed.
    sqlx::query("insert into projects (id, workspace_id, name, repo) values ($1, $2, 'chai', 'ravi/chai')").bind(Uuid::now_v7()).bind(ws).execute(&st.db).await.unwrap();
    sqlx::query("update conversations set repo = 'Ravi/Chai' where id = $1").bind(shop).execute(&st.db).await.unwrap();
    projects::moved_to_repo(&st.db, shop, "Ravi/Chai").await.unwrap();
    let c = home(&p.token, chai).await.unwrap().0;
    assert_eq!((&c["name"], &c["repo"], c["secrets"].as_array().unwrap().len(), c["tasks"].as_array().unwrap().len()), (&json!("Ravi's chai"), &json!("ravi/chai"), 2, 1));
    assert_eq!(list(&p.token).await.unwrap().0["projects"].as_array().unwrap().len(), 2);

    // Deleting the only task of a project without a repository deletes it.
    sqlx::query("update conversations set repo = null where id = $1").bind(drawing).execute(&st.db).await.unwrap();
    file(drawing, "app.js").await;
    assert_eq!(list(&p.token).await.unwrap().0["projects"].as_array().unwrap().len(), 3);
    sqlx::query("delete from conversations where id = $1").bind(drawing).execute(&st.db).await.unwrap();
    assert_eq!(list(&p.token).await.unwrap().0["projects"].as_array().unwrap().len(), 2);
}

/// Hosts that behave as their documentation says, for the test below.
async fn stand_in_hosts() -> std::sync::Arc<std::sync::Mutex<Vec<(String, Value)>>> {
    use axum::{body::Bytes, extract::Request, response::IntoResponse};
    let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::<(String, Value)>::new()));
    let log = seen.clone();
    let app = axum::Router::new().fallback(move |req: Request| {
        let log = log.clone();
        async move {
            let (parts, body) = req.into_parts();
            let body: Bytes = axum::body::to_bytes(body, 1 << 24).await.unwrap();
            let what = format!("{} {}", parts.method, parts.uri.path());
            let v: Value = serde_json::from_slice(&body).unwrap_or_else(|_| json!(String::from_utf8_lossy(&body)));
            let auth = parts.headers.get("authorization").and_then(|a| a.to_str().ok()).unwrap_or("").to_owned();
            let asked = log.lock().unwrap().iter().filter(|(w, _)| *w == what).count();
            log.lock().unwrap().push((what.clone(), v.clone()));
            if auth.contains("wrong-token") {
                return (StatusCode::FORBIDDEN, Json(json!({ "error": { "message": "Not authorized" } }))).into_response();
            }
            let here = format!("http://{}", parts.headers["host"].to_str().unwrap());
            let ok = |v: Value| Json(v).into_response();
            match what.as_str() {
                // A second person there, without a team.
                "GET /vercel/v2/user" if auth.contains("second") => ok(json!({ "user": { "id": "u_2", "username": "asha" } })),
                "GET /vercel/v2/teams" if auth.contains("second") => ok(json!({ "teams": [] })),
                "GET /vercel/v2/user" => ok(json!({ "user": { "username": "dev", "defaultTeamId": "team_1" } })),
                "GET /vercel/v2/teams" => ok(json!({ "teams": [{ "id": "team_0", "name": "Other" }, { "id": "team_1", "name": "Dev's projects" }] })),
                // The name is taken by another project of theirs, once.
                "POST /vercel/v11/projects" if asked == 0 => (StatusCode::CONFLICT, Json(json!({ "error": { "message": "taken" } }))).into_response(),
                "POST /vercel/v11/projects" => ok(json!({ "id": "prj_1", "name": v["name"] })),
                "GET /vercel/v9/projects/prj_1" | "POST /vercel/v10/projects/prj_1/env" | "POST /vercel/v2/files" => ok(json!({})),
                "POST /vercel/v13/deployments" => ok(json!({ "id": format!("dpl_{asked}"), "inspectorUrl": "https://vercel.com/dev/x" })),
                "GET /vercel/v13/deployments/dpl_0" if asked == 0 => ok(json!({ "readyState": "BUILDING" })),
                "GET /vercel/v13/deployments/dpl_0" => ok(json!({ "readyState": "READY", "aliasAssigned": 1, "alias": ["chai-git-main-dev.vercel.app", "chai.vercel.app"] })),
                "GET /vercel/v13/deployments/dpl_1" => ok(json!({ "readyState": "ERROR", "errorMessage": "Command \"npm run build\" exited with 1" })),
                "GET /vercel/v3/deployments/dpl_1/events" => ok(json!([{ "type": "stderr", "text": "error: live-secret-value is missing" }, { "type": "stdout", "payload": { "text": "building" } }])),
                "GET /netlify/api/v1/user" => ok(json!({ "email": "dev@example.com" })),
                "POST /netlify/api/v1/sites" => ok(json!({ "id": "site_1", "name": v["name"] })),
                "POST /netlify/api/v1/sites/site_1/deploys" => ok(json!({ "id": "d1", "required": [v["files"]["/index.html"]], "admin_url": "https://app.netlify.com/sites/chai" })),
                "PUT /netlify/api/v1/deploys/d1/files/index.html" => ok(json!({})),
                "GET /netlify/api/v1/deploys/d1" => ok(json!({ "state": "ready", "ssl_url": "https://chai.netlify.app" })),
                // An own domain on Vercel: its record is there the second time.
                "POST /vercel/v10/projects/prj_1/domains" => ok(json!({ "name": v["name"], "verified": false })),
                "POST /vercel/v9/projects/prj_1/domains/shop.chai.com/verify" | "DELETE /vercel/v9/projects/prj_1/domains/shop.chai.com" => ok(json!({})),
                "GET /vercel/v9/projects/prj_1/domains/shop.chai.com" if asked == 0 => ok(json!({ "verified": false, "verification": [{ "type": "TXT", "domain": "_vercel.chai.com", "value": "vc-1" }] })),
                "GET /vercel/v9/projects/prj_1/domains/shop.chai.com" => ok(json!({ "verified": true })),
                "GET /vercel/v6/domains/shop.chai.com/config" => ok(json!({ "misconfigured": asked == 0, "recommendedCNAME": [{ "rank": 2, "value": "b.vercel-dns.com" }, { "rank": 1, "value": "a.vercel-dns.com" }] })),
                "POST /vercel/v2/oauth/access_token" if auth.starts_with("Basic ") && v.as_str().is_some_and(|f| f.contains("grant_type=client_credentials")) => ok(json!({ "access_token": "vcp_short_1", "token_type": "Bearer", "expires_in": 3600, "team_id": "team_1", "installation_id": "icfg_1" })),
                "POST /vercel/v2/oauth/access_token" if v.as_str().is_some_and(|f| f.contains("code=good")) => ok(json!({ "access_token": "vcp_from_oauth_1", "expires_in": 3600, "team_id": "team_1", "installation_id": "icfg_1" })),
                "GET /vercel/v2/teams/team_1" => ok(json!({ "name": "Dev's projects" })),
                "GET /dns" => {
                    let q: std::collections::HashMap<String, String> = url::form_urlencoded::parse(parts.uri.query().unwrap_or("").as_bytes()).into_owned().collect();
                    let (n, t) = (q["name"].as_str(), q["type"].as_str());
                    let set = log.lock().unwrap().iter().rev().find(|(w, _)| w == "records").map(|(_, v)| v.clone()).unwrap_or(Value::Null);
                    let hit = if t == "A" && n.ends_with(".localhost") { json!("203.0.113.7") } else { set[format!("{t} {n}")].clone() };
                    ok(if hit.is_null() { json!({ "Status": 3 }) } else { json!({ "Answer": [{ "type": 5, "data": "x." }, { "type": if t == "A" { 1 } else { 16 }, "data": if t == "A" { hit } else { json!(format!("\"{}\"", hit.as_str().unwrap())) } }] }) })
                }
                "POST /sts" | "POST /sts/" => "<R><AccessKeyId>ASIA1</AccessKeyId><SecretAccessKey>short</SecretAccessKey><SessionToken>tok</SessionToken><Expiration>2999-01-01T00:00:00Z</Expiration></R>".into_response(),
                "GET /aws/apps" => ok(json!({ "apps": [] })),
                "POST /aws/apps" => ok(json!({ "app": { "appId": "d123", "name": v["name"], "defaultDomain": "d123.amplifyapp.com" } })),
                "POST /aws/apps/d123/branches" | "PUT /aws/upload" | "POST /aws/apps/d123/branches/main/deployments/start" => ok(json!({})),
                "POST /aws/apps/d123/branches/main/deployments" => ok(json!({ "jobId": "7", "zipUploadUrl": format!("{here}/aws/upload") })),
                "GET /aws/apps/d123/branches/main/jobs/7" => ok(json!({ "job": { "summary": { "status": "SUCCEED" }, "steps": [] } })),
                _ => (StatusCode::NOT_FOUND, Json(json!({ "message": format!("no {what}") }))).into_response(),
            }
        }
    });
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    crate::agent::hosts::STAND_IN.set(format!("http://{}", l.local_addr().unwrap())).unwrap();
    tokio::spawn(async move { axum::serve(l, app).await });
    seen
}

/// What the code reads is what the project says it still needs. A shared
/// secret goes to the live site only once a person said so.
#[tokio::test]
async fn a_project_tells_what_it_still_needs() {
    use super::{hosts, launch, projects};
    let st = st!();
    let p = person(&st, "Meera").await;
    let other = person(&st, "Kabir").await;
    let ws: Uuid = sqlx::query_scalar("select workspace_id from workspace_members where user_id = $1 limit 1").bind(p.id).fetch_one(&st.db).await.unwrap();
    let task = Uuid::now_v7();
    sqlx::query("insert into conversations (id, user_id, workspace_id, title, channel) values ($1, $2, $3, 'Tea shop', 'coding')").bind(task).bind(p.id).bind(ws).execute(&st.db).await.unwrap();
    let root = super::agent::workspace_path_for(&st, &p.id, &task, None).unwrap();
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("package.json"), r#"{"scripts":{"dev":"vite","build":"vite build"},"devDependencies":{"vite":"8"}}"#).unwrap();
    std::fs::write(root.join("index.html"), "<title>Tea</title>").unwrap();
    std::fs::write(root.join("pay.js"), "pay(process.env.PAY_KEY, 1)\nmail(process.env.MAIL_KEY)\nconst t = process.env.THEME || 'light'\n").unwrap();

    // The project's page looks at the code by itself the first time.
    let r = super::projects::of_task(&st.db, task).await.unwrap().unwrap();
    let v = projects::home(State(st.clone()), h(&p.token), Path(r.id)).await.unwrap().0;
    assert_eq!((&v["looked"], v["values"].as_array().unwrap().len()), (&json!(true), 2));
    let show = async || hosts::show(State(st.clone()), h(&p.token), Path(task)).await.unwrap().0;
    let v = show().await;
    assert_eq!((&v["secrets"]["missing"], &v["canSecrets"], &v["canShare"]), (&json!(["MAIL_KEY", "PAY_KEY"]), &json!(true), &json!(true)));
    let id: Uuid = serde_json::from_value(v["project"]["id"].clone()).unwrap();
    let home = async || projects::home(State(st.clone()), h(&p.token), Path(id)).await.unwrap().0;
    let of = |v: &Value, n: &str| v["values"].as_array().unwrap().iter().find(|x| x["name"] == n).cloned().unwrap_or(Value::Null);
    let pay = of(&home().await, "PAY_KEY");
    assert_eq!((&pay["file"], &pay["line"], &pay["left"], &pay["live"]), (&json!("pay.js"), &json!(1), &json!(true), &Value::Null));

    let shared = |t: &str, n: &str, on: bool| launch::set_shared(State(st.clone()), h(t), Path((id, n.to_owned())), body(json!({ "on": on })));
    assert_eq!(status(&shared(&p.token, "PAY_KEY", true).await.unwrap_err()), StatusCode::NOT_FOUND, "the workspace has none");
    let add = |n: &'static str, x: &'static str| environments::add_secret(State(st.clone()), h(&p.token), body(json!({ "name": n, "value": format!("ws-{n}"), "exposure": x, "scope": "all" })));
    add("PAY_KEY", "setup").await.unwrap();
    add("MAIL_KEY", "agents").await.unwrap();
    add("BUILD_ONLY", "setup").await.unwrap();
    let live = async || sqlx::query_as::<_, (String, String)>(launch::SHARED_LIVE).bind(id).fetch_all(&st.db).await.unwrap().into_iter().map(|x| x.0).collect::<Vec<_>>();
    assert!(live().await.is_empty(), "nothing goes to a host by itself");
    let v = home().await;
    assert_eq!((&of(&v, "PAY_KEY")["shared"], &of(&v, "PAY_KEY")["left"], &of(&v, "MAIL_KEY")["test"], &of(&v, "BUILD_ONLY")), (&json!(true), &json!(true), &json!("shared"), &Value::Null));
    assert_eq!(crate::env::secrets_for_task(&st.db, ws, task).await.unwrap(), [("MAIL_KEY".to_owned(), "ws-MAIL_KEY".to_owned())], "not those for setup only");

    assert_eq!(status(&shared(&other.token, "PAY_KEY", true).await.unwrap_err()), StatusCode::NOT_FOUND);
    shared(&p.token, "PAY_KEY", true).await.unwrap();
    assert_eq!(live().await, ["PAY_KEY"]);
    assert_eq!((&of(&home().await, "PAY_KEY")["live"], &show().await["secrets"]["missing"]), (&json!("shared"), &json!(["MAIL_KEY"])));
    // The project's own value wins; no longer shared, it is gone from the site too.
    projects::set_secret(State(st.clone()), h(&p.token), Path((id, "PAY_KEY".into())), body(json!({ "live": "own-live" }))).await.unwrap();
    assert!(live().await.is_empty());
    assert_eq!(of(&home().await, "PAY_KEY")["live"], "own");
    projects::delete_secret(State(st.clone()), h(&p.token), Path((id, "PAY_KEY".into()))).await.unwrap();
    assert_eq!(live().await, ["PAY_KEY"]);
    environments::replace_secret(State(st.clone()), h(&p.token), Path("PAY_KEY".into()), body(json!({ "value": "x", "exposure": "setup", "scope": "repos", "list": [] }))).await.unwrap_err();
    sqlx::query("update secrets set scope = 'repos', scope_list = '{ravi/else}' where workspace_id = $1 and name = 'PAY_KEY'").bind(ws).execute(&st.db).await.unwrap();
    assert!(live().await.is_empty());
    assert_eq!(of(&home().await, "PAY_KEY")["left"], true);

    let skip = |t: &str, on: bool| launch::set_skip(State(st.clone()), h(t), Path((id, "MAIL_KEY".into())), body(json!({ "on": on })));
    assert_eq!(status(&skip(&other.token, true).await.unwrap_err()), StatusCode::NOT_FOUND);
    skip(&p.token, true).await.unwrap();
    skip(&p.token, true).await.unwrap();
    assert_eq!(show().await["secrets"]["missing"], json!(["PAY_KEY"]));
    skip(&p.token, false).await.unwrap();
    assert_eq!(show().await["secrets"]["missing"], json!(["MAIL_KEY", "PAY_KEY"]));
    assert!(!home().await.to_string().contains("ws-"), "names only");
}

/// A person connects a host and publishes; keys stay sealed, live secrets go
/// only to the host, and the agent needs the person's words.
#[tokio::test]
async fn projects_go_live_on_a_connected_host() {
    use super::{hosts, projects};
    let st = st!();
    let seen = stand_in_hosts().await;
    let p = person(&st, "Dev").await;
    let other = person(&st, "Om").await;
    let id = Uuid::now_v7();
    sqlx::query("insert into conversations (id, user_id, workspace_id, title, channel) select $1, $2, w.id, 'Chai shop', 'coding' from workspaces w join workspace_members m on m.workspace_id = w.id where m.user_id = $2 limit 1")
        .bind(id)
        .bind(p.id)
        .execute(&st.db)
        .await
        .unwrap();
    let root = super::agent::workspace_path_for(&st, &p.id, &id, None).unwrap();
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("index.html"), "<h1>Chai</h1>").unwrap();
    std::fs::write(root.join(".env"), "KEY=never").unwrap();
    let show = || hosts::show(State(st.clone()), h(&p.token), Path(id));
    let publish = |t: &str, host: &str| hosts::publish(State(st.clone()), h(t), Path(id), body(json!({ "host": host })));
    let connect = |t: &str, host: &str, v: Value| hosts::connect(State(st.clone()), h(t), Path(host.into()), Json(v));

    let Json(v) = show().await.unwrap();
    assert_eq!((&v["app"], &v["choices"], &v["canPublish"], &v["last"]), (&json!(true), &json!(["lovecode"]), &json!(true), &json!(null)));
    assert!(publish(&p.token, "vercel").await.unwrap_err().to_string().contains("Connect this host first"));
    assert!(connect(&p.token, "vercel", json!({ "token": "wrong-token-1" })).await.unwrap_err().to_string().contains("didn’t accept this key"));
    let Json(c) = connect(&p.token, "vercel", json!({ "token": "vcp_the_token_1" })).await.unwrap();
    assert_eq!(c["account"], "Dev's projects");
    let sealed: String = sqlx::query_scalar("select token_ciphertext from host_accounts where connected_by = $1").bind(p.id).fetch_one(&st.db).await.unwrap();
    assert!(!sealed.contains("vcp_the_token_1"));
    let Json(l) = hosts::list(State(st.clone()), h(&p.token)).await.unwrap();
    assert!(!l.to_string().contains("vcp_the") && l["hosts"][0]["connected"] == true);
    let Json(l) = hosts::list(State(st.clone()), h(&other.token)).await.unwrap();
    assert_eq!(l["hosts"][0]["connected"], false, "someone else's workspace");
    assert!(publish(&other.token, "vercel").await.is_err());

    let project: Uuid = serde_json::from_value(v["project"]["id"].clone()).unwrap();
    projects::set_secret(State(st.clone()), h(&p.token), Path((project, "PAY_KEY".into())), body(json!({ "live": "live-secret-value", "test": "test-value-1" }))).await.unwrap();
    let ended = async || {
        for _ in 0..200 {
            let Json(v) = show().await.unwrap();
            if v["last"]["state"] != "building" {
                return v["last"].clone();
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        panic!("still building");
    };
    publish(&p.token, "vercel").await.unwrap();
    assert!(publish(&p.token, "vercel").await.unwrap_err().to_string().contains("being published right now"));
    let d = ended().await;
    assert_eq!((&d["state"], &d["url"]), (&json!("live"), &json!("https://chai.vercel.app")), "{d}");
    {
        let seen = seen.lock().unwrap();
        let of = |w: &str| seen.iter().filter(|(x, _)| x == w).map(|(_, v)| v.clone()).collect::<Vec<_>>();
        assert_ne!(of("POST /vercel/v11/projects")[1]["name"], "chai-shop", "never into a project that was there");
        let env = &of("POST /vercel/v10/projects/prj_1/env")[0];
        assert_eq!((&env["key"], &env["value"], &env["type"]), (&json!("PAY_KEY"), &json!("live-secret-value"), &json!("sensitive")));
        let sent = &of("POST /vercel/v13/deployments")[0];
        assert_eq!(sent["files"].as_array().unwrap().len(), 1, "{sent}");
        assert_eq!((&sent["files"][0]["file"], &sent["project"], &sent["target"]), (&json!("index.html"), &json!("prj_1"), &json!("production")));
        assert_eq!(of("POST /vercel/v2/files"), [json!("<h1>Chai</h1>")]);
    }

    // The agent looks at it in its own browser; the app starts by itself.
    if crate::agent::browser::available() && crate::agent::sandbox::can_run_apps() {
        let w = crate::agent::tools::Workspace::new(root.clone()).unwrap();
        let mut c = crate::agent::tools::AgentContext::new(w, reqwest::Client::new(), None, "coding".into(), p.id, st.db.clone());
        c.conversation_id = Some(id);
        let r = crate::agent::tools::dispatch(&c, "use_browser", &json!({ "path": "/", "size": "phone" })).await.unwrap();
        assert!(r["page"].as_str().unwrap().contains("# Chai") && r["size"] == "phone", "{r}");
        let shot = format!(".{}", r["picture"].as_str().unwrap().replace("/local-uploads", "/local_uploads"));
        assert!(std::fs::read(&shot).unwrap().starts_with(&[0xff, 0xd8]));
        std::fs::remove_dir_all(std::path::Path::new(&shot).parent().unwrap()).unwrap();
        assert!(crate::agent::browser::told(&r).unwrap().contains("phone size"));
        // It stays where it is for the next look.
        let r = crate::agent::tools::dispatch(&c, "use_browser", &json!({ "steps": [{ "do": "press", "on": "Buy" }] })).await.unwrap();
        assert!(r["stopped"].as_str().unwrap().contains("there is no \"Buy\""), "{r}");
        crate::agent::browser::stop_all();
        crate::agent::preview::stop(id);
    }

    // The agent: only with the person's words, and it gets the log.
    let ctx = {
        let w = crate::agent::tools::Workspace::new(root.clone()).unwrap();
        let mut c = crate::agent::tools::AgentContext::new(w, reqwest::Client::new(), None, "coding".into(), p.id, st.db.clone());
        c.conversation_id = Some(id);
        c
    };
    let tool = async |v: Value| crate::agent::hosts::tool(&ctx, &v).await;
    assert_eq!(tool(json!({ "status_only": true })).await.unwrap()["connected"], json!(["vercel", "lovecode"]));
    assert!(tool(json!({})).await.unwrap_err().to_string().contains("hasn't asked"));
    sqlx::query("insert into messages (id, conversation_id, user_id, role, content) values ($1, $2, $3, 'user', 'theek hai, live kar do')").bind(Uuid::now_v7()).bind(id).bind(p.id).execute(&st.db).await.unwrap();
    let r = tool(json!({ "host": "aws" })).await.unwrap();
    assert_eq!((&r["status"], &r["provider"]), (&json!("auth_required"), &json!("aws")), "a card in the chat connects it");
    let r = tool(json!({})).await.unwrap_err().to_string();
    assert!(r.starts_with("The Vercel deploy failed: Command") && r.contains("\nbuilding") && r.ends_with("[sealed] is missing"), "{r}");
    // The site from before stays.
    assert_eq!(projects::site(&st.db, project).await.unwrap()["url"], "https://chai.vercel.app");

    connect(&p.token, "netlify", json!({ "token": "nfp_the_token_1" })).await.unwrap();
    // An app with a server of its own: Netlify is still shown as connected,
    // with why it can't take this one.
    let pkg = root.join("package.json");
    std::fs::write(&pkg, r#"{"scripts":{"start":"node server.js"},"dependencies":{"express":"5"}}"#).unwrap();
    std::fs::rename(root.join("index.html"), root.join("kept")).unwrap();
    let Json(v) = show().await.unwrap();
    assert!(v["needsServer"] == true && v["cannot"].as_array().unwrap().contains(&json!("netlify")) && v["choices"].as_array().unwrap().contains(&json!("vercel")), "{v}");
    std::fs::rename(root.join("kept"), root.join("index.html")).unwrap();
    std::fs::remove_file(&pkg).unwrap();
    publish(&p.token, "netlify").await.unwrap();
    assert_eq!(ended().await["url"], "https://chai.netlify.app");
    assert!(connect(&p.token, "aws", json!({ "accessKeyId": "AKIDEXAMPLE", "secretAccessKey": "a-secret-key-1", "region": "x/y" })).await.is_err());
    connect(&p.token, "aws", json!({ "accessKeyId": "AKIDEXAMPLE", "secretAccessKey": "a-secret-key-1", "region": "ap-south-1" })).await.unwrap();
    publish(&p.token, "aws").await.unwrap();
    let d = ended().await;
    assert_eq!((&d["state"], &d["url"]), (&json!("live"), &json!("https://main.d123.amplifyapp.com")), "{d}");
    assert!(seen.lock().unwrap().iter().any(|(w, v)| w == "PUT /aws/upload" && v.as_str().unwrap().starts_with("PK")));

    let Json(all) = projects::deploys(State(st.clone()), h(&p.token), Path(project)).await.unwrap();
    let states: Vec<&str> = all["deploys"].as_array().unwrap().iter().map(|d| d["state"].as_str().unwrap()).collect();
    assert_eq!((states, &all["site"]["host"]), (vec!["live", "live", "failed", "live"], &json!("AWS")));

    // On our own hosting: online at once, on an address of its own.
    // Names an earlier run on this database took.
    sqlx::query("delete from project_domains where name in ('chai.com', 'shop.chai.com')").execute(&st.db).await.unwrap();
    sqlx::query("delete from sites where address in ('chai-shop', 'best-chai')").execute(&st.db).await.unwrap();
    std::fs::write(root.join("menu.html"), "<p>0123456789</p>").unwrap();
    publish(&p.token, "lovecode").await.unwrap();
    let d = ended().await;
    assert_eq!((&d["state"], &d["host"], &d["url"]), (&json!("live"), &json!("lovecode"), &json!("http://chai-shop.localhost:8080")), "{d}");
    let app = axum::Router::new().route("/", axum::routing::get(async || "the app")).layer(axum::middleware::from_fn_with_state(st.clone(), super::sites::by_host));
    let get = async |host: &str, path: &str, more: &[(&str, &str)]| {
        use tower::ServiceExt;
        let mut r = axum::http::Request::builder().uri(path).header("host", host);
        for (k, v) in more {
            r = r.header(*k, *v);
        }
        let r = app.clone().oneshot(r.body(axum::body::Body::empty()).unwrap()).await.unwrap();
        let (h, b) = r.into_parts();
        (h.status.as_u16(), h.headers, String::from_utf8(axum::body::to_bytes(b, 1 << 20).await.unwrap().to_vec()).unwrap())
    };
    let (code, head, text) = get("chai-shop.localhost:8080", "/", &[]).await;
    assert_eq!((code, text.as_str(), head["content-type"].to_str().unwrap()), (200, "<h1>Chai</h1>", "text/html; charset=utf-8"));
    let tag = head["etag"].to_str().unwrap().to_owned();
    assert_eq!(get("chai-shop.localhost", "/", &[("if-none-match", &tag)]).await.0, 304);
    let (code, _, text) = get("chai-shop.localhost", "/menu", &[("range", "bytes=3-6")]).await;
    assert_eq!((code, text.as_str()), (206, "0123"));
    for (path, want) in [("/nothing", 404), ("/.env", 404), ("/../.env", 404)] {
        assert_eq!(get("chai-shop.localhost", path, &[]).await.0, want, "{path}");
    }
    assert_eq!(get("nobody.localhost", "/", &[]).await.0, 404);
    assert_eq!(get("localhost:8080", "/", &[]).await.2, "the app");

    // The person's own domain, once both records are there.
    let add = |t: &str, n: &str| hosts::add_domain(State(st.clone()), h(t), Path(project), body(json!({ "name": n })));
    let look = async || {
        sqlx::query("update project_domains set checked_at = null where project_id = $1").bind(project).execute(&st.db).await.unwrap();
        hosts::domains(State(st.clone()), h(&p.token), Path(project)).await.unwrap().0
    };
    assert!(add(&other.token, "chai.com").await.is_err());
    let Json(v) = add(&p.token, "https://Chai.com/").await.unwrap();
    let rec = v["domains"][0]["records"].clone();
    assert_eq!((&v["domains"][0]["state"], &rec[0]["value"], &rec[1]["name"]), (&json!("waiting"), &json!("chai-shop.localhost"), &json!("_lovecode.chai.com")), "{v}");
    assert_eq!(get("chai.com", "/", &[]).await.2, "the app", "not theirs until it is proven");
    let set = |v: Value| seen.lock().unwrap().push(("records".into(), v));
    set(json!({ "A chai.com": "203.0.113.7" }));
    assert!(look().await["domains"][0]["problem"].as_str().unwrap().contains("TXT"), "leading here proves nothing");
    set(json!({ "A chai.com": "203.0.113.7", "TXT _lovecode.chai.com": rec[1]["value"] }));
    assert_eq!(look().await["domains"][0]["state"], "live");
    assert_eq!(get("chai.com", "/", &[]).await.2, "<h1>Chai</h1>");
    assert_eq!(super::sites::tls(State(st.clone()), axum::extract::Query(serde_json::from_value(json!({ "domain": "chai.com" })).unwrap())).await, StatusCode::OK);
    assert_eq!(super::sites::tls(State(st.clone()), axum::extract::Query(serde_json::from_value(json!({ "domain": "evil.com" })).unwrap())).await, StatusCode::NOT_FOUND);
    assert_eq!(projects::site(&st.db, project).await.unwrap()["url"], "https://chai.com");
    // The agent takes only a domain the person wrote.
    let dom = async |v: Value| crate::agent::hosts::domains::tool(&ctx, &v).await;
    assert!(dom(json!({ "action": "remove", "domain": "chai.com" })).await.unwrap_err().to_string().contains("hasn't named"));
    // Another address; then off the web.
    let Json(v) = hosts::set_address(State(st.clone()), h(&p.token), Path(project), body(json!({ "address": "best-chai" }))).await.unwrap();
    assert_eq!(v["ours"]["url"], "http://best-chai.localhost:8080");
    assert_eq!((get("best-chai.localhost", "/", &[]).await.0, get("chai-shop.localhost", "/", &[]).await.0), (200, 404));
    hosts::take_down(State(st.clone()), h(&p.token), Path(project)).await.unwrap();
    assert_eq!(get("best-chai.localhost", "/", &[]).await.0, 404);
    hosts::remove_domain(State(st.clone()), h(&p.token), Path((project, "chai.com".into()))).await.unwrap();
    assert_eq!(get("chai.com", "/", &[]).await.2, "the app");

    // On Vercel the records are Vercel's.
    sqlx::query("update deploys set created_at = now() where project_id = $1 and host = 'vercel' and state = 'live'").bind(project).execute(&st.db).await.unwrap();
    let Json(v) = add(&p.token, "shop.chai.com").await.unwrap();
    assert_eq!((&v["domains"][0]["records"][0]["value"], &v["domains"][0]["host"]), (&json!("a.vercel-dns.com"), &json!("Vercel")), "{v}");
    assert_eq!(look().await["domains"][0]["state"], "live");

    // The same account again is the same one, with the newer key; another one
    // stands next to it, and each is picked by its own name.
    let again = connect(&p.token, "vercel", json!({ "token": "vcp_the_token_9" })).await.unwrap().0;
    assert_eq!((&again["already"], &again["account"]), (&json!(true), &json!("Dev's projects")));
    let second = connect(&p.token, "vercel", json!({ "token": "vcp_second_token" })).await.unwrap().0;
    assert_eq!((&second["already"], &second["account"]), (&json!(false), &json!("asha")));
    let listed = hosts::list(State(st.clone()), h(&p.token)).await.unwrap().0;
    let accounts = listed["hosts"][0]["accounts"].as_array().unwrap().clone();
    assert_eq!(accounts.iter().map(|a| a["name"].as_str().unwrap()).collect::<Vec<_>>(), ["Dev's projects", "asha"]);
    let places = show().await.unwrap().0["choices"].as_array().unwrap().clone();
    assert!(accounts.iter().all(|a| places.contains(&a["target"])) && !places.contains(&json!("vercel")), "{places:?}");
    // By the host's name alone it goes where the project went before.
    publish(&p.token, "vercel").await.unwrap();
    assert_eq!(ended().await["account"], "Dev's projects");
    publish(&p.token, accounts[1]["target"].as_str().unwrap()).await.unwrap();
    assert_eq!(ended().await["account"], "asha");
    let kept: i64 = sqlx::query_scalar("select count(*) from project_hosts where project_id = $1 and host = 'vercel'").bind(project).fetch_one(&st.db).await.unwrap();
    assert_eq!(kept, 2, "a project of its own in each account");
    assert!(publish(&p.token, &format!("vercel:{}", Uuid::now_v7())).await.is_err());
    // One goes; the other stays, and has the plain name again.
    let one = serde_json::from_value(json!({ "account": accounts[1]["id"] })).unwrap();
    hosts::disconnect(State(st.clone()), h(&p.token), Path("vercel".into()), axum::extract::Query(one)).await.unwrap();
    assert!(show().await.unwrap().0["choices"].as_array().unwrap().contains(&json!("vercel")));
    // A host of their own, which an older rule in the database refused.
    let own = hosts::create_custom(State(st.clone()), h(&p.token), body(json!({ "name": "Box", "url": "https://example.com/hook" }))).await.unwrap().0;
    sqlx::query("insert into deploys (id, workspace_id, project_id, host, state) select $1, workspace_id, id, $3, 'failed' from projects where id = $2").bind(Uuid::now_v7()).bind(project).bind(own["target"].as_str().unwrap()).execute(&st.db).await.unwrap();

    // A deploy whose server went away before it reached the host is over.
    sqlx::query("insert into deploys (id, workspace_id, project_id, host, updated_at) select $1, workspace_id, id, 'vercel', now() - interval '5 minutes' from projects where id = $2").bind(Uuid::now_v7()).bind(project).execute(&st.db).await.unwrap();
    assert!(show().await.unwrap().0["last"]["error"].as_str().unwrap().contains("interrupted"));
    // A hook needs a repository, and an address on the web.
    let hook = |u: &str| hosts::set_hook(State(st.clone()), h(&p.token), Path(project), body(json!({ "url": u })));
    assert!(hook("http://127.0.0.1/x").await.is_err());
    hook("https://api.render.com/deploy/srv-1?key=abc").await.unwrap();
    assert!(publish(&p.token, "hook").await.unwrap_err().to_string().contains("Put the code on GitHub first"));

    // AWS with a role instead of a key: nothing secret is kept.
    // Needs keys of our own in the environment (made-up ones do: ut2.sh).
    if crate::agent::cloud::server_creds().is_ok() {
        let Json(c) = connect(&p.token, "aws", json!({ "account": "1234-5678-9012", "region": "ap-south-1" })).await.unwrap();
        assert_eq!(c["account"], "account 123456789012 in ap-south-1");
    }
    assert!(connect(&p.token, "aws", json!({ "account": "12", "region": "ap-south-1" })).await.unwrap_err().to_string().contains("12 digits"));

    hosts::disconnect(State(st.clone()), h(&p.token), Path("vercel".into()), axum::extract::Query(Default::default())).await.unwrap();
    let finish = |t: &str, c: &str, s: &str| hosts::vercel_finish(State(st.clone()), h(t), Json(serde_json::from_value(json!({ "code": c, "state": s })).unwrap()));
    let connected = async || hosts::list(State(st.clone()), h(&p.token)).await.unwrap().0["hosts"][0]["connected"] == true;
    assert!(finish(&p.token, "good", "x.y").await.is_err());
    if std::env::var("VERCEL_CLIENT_ID").is_ok() {
        let Json(v) = hosts::vercel_start(State(st.clone()), h(&p.token), body(json!({ "back": "//evil.com" }))).await.unwrap();
        let sealed = v["url"].as_str().unwrap().strip_prefix("https://vercel.com/integrations/lovecode-test/new?state=").unwrap().to_owned();
        assert!(finish(&other.token, "good", &sealed).await.is_err(), "someone else can't be led into finishing it");
        assert!(finish(&p.token, "bad", &sealed).await.is_err());
        assert!(!connected().await);
        assert_eq!(finish(&p.token, "good", &sealed).await.unwrap().0["back"], "/integrations");
        assert!(connected().await);
        assert!(seen.lock().unwrap().iter().any(|(what, body)| what == "POST /vercel/v2/oauth/access_token" && body.as_str().is_some_and(|f| f.contains("grant_type=client_credentials"))));
        hosts::disconnect(State(st.clone()), h(&p.token), Path("vercel".into()), axum::extract::Query(Default::default())).await.unwrap();
    }
    assert!(!show().await.unwrap().0["choices"].as_array().unwrap().contains(&json!("vercel")));
    std::fs::remove_dir_all(root).ok();
}

/// A project is called what its app is called, not the first message, until
/// somebody names it.
#[tokio::test]
async fn a_project_takes_its_apps_name() {
    use super::projects;
    let st = st!();
    let p = person(&st, "Namer").await;
    let task = Uuid::now_v7();
    let ws: Uuid = sqlx::query_scalar("select workspace_id from workspace_members where user_id = $1 limit 1").bind(p.id).fetch_one(&st.db).await.unwrap();
    sqlx::query("insert into conversations (id, user_id, workspace_id, title, channel) values ($1, $2, $3, 'create a website for dating in punjab', 'coding')").bind(task).bind(p.id).bind(ws).execute(&st.db).await.unwrap();
    let project = projects::of_task(&st.db, task).await.unwrap().unwrap();
    let root = std::env::temp_dir().join(format!("lc-name-{task}"));
    std::fs::create_dir_all(&root).unwrap();
    assert_eq!(projects::better_name(&st.db, &project, &root).await.unwrap(), "Dating in punjab");
    std::fs::write(root.join("index.html"), "<title>Punjab Hearts — Meet someone</title>").unwrap();
    assert_eq!(projects::settle_name(&st.db, &project, &root, None).await.unwrap(), "Punjab Hearts");
    // It stays that when the title changes, and a given name wins.
    let project = projects::of_task(&st.db, task).await.unwrap().unwrap();
    std::fs::write(root.join("index.html"), "<title>Something else</title>").unwrap();
    assert_eq!(projects::settle_name(&st.db, &project, &root, None).await.unwrap(), "Punjab Hearts");
    assert_eq!(projects::settle_name(&st.db, &project, &root, Some(" Dil Punjabi ")).await.unwrap(), "Dil Punjabi");
    std::fs::remove_dir_all(&root).unwrap();
}

/// "I made it" goes on with the repository asked for before; a no doesn't.
#[tokio::test]
async fn a_repository_asked_for_before_still_counts() {
    use crate::agent::publish::repo_asked_before;
    let st = st!();
    let p = person(&st, "Repo").await;
    let id = Uuid::now_v7();
    sqlx::query("insert into conversations (id, user_id, title, channel) values ($1, $2, 'Shop', 'coding')").bind(id).bind(p.id).execute(&st.db).await.unwrap();
    let say = |text: &'static str| sqlx::query("insert into messages (id, conversation_id, user_id, role, content) values ($1, $2, $3, 'user', $4)").bind(Uuid::now_v7()).bind(id).bind(p.id).bind(text).execute(&st.db);
    say("ok, I made it").await.unwrap();
    assert!(!repo_asked_before(&st.db, id, p.id).await);
    say("mere github pe daal do").await.unwrap();
    say("ho gaya, bana diya").await.unwrap();
    assert!(repo_asked_before(&st.db, id, p.id).await);
    say("no wait, don't").await.unwrap();
    assert!(!repo_asked_before(&st.db, id, p.id).await);
}

/// Live values have a permission of their own, and every use is written down.
#[tokio::test]
async fn live_values_need_their_own_permission_and_uses_are_noted() {
    use super::{
        projects,
        uses::{self, Kind, Use},
    };
    let st = st!();
    let (owner, dev, other) = (person(&st, "Meera").await, person(&st, "Dev").await, person(&st, "Else").await);
    let ws = team(&st, &owner, &[(&dev, "member")]).await;
    team(&st, &other, &[]).await;
    let role = workspaces::create_role(State(st.clone()), h(&owner.token), Path(ws), body(json!({ "name": "Test keys", "permissions": ["t.read", "t.start", "t.all", "r.secrets"], "people": [dev.id] }))).await.unwrap().0;
    super::perm::changed();
    let repo = "kirana-labs/billing-api";
    sqlx::query("insert into group_members (group_id, user_id) select id, $2 from groups where workspace_id = $1").bind(ws).bind(dev.id).execute(&st.db).await.unwrap();
    let task = Uuid::now_v7();
    sqlx::query("insert into conversations (id, user_id, title, channel, repo, workspace_id) values ($1, $2, 'Refunds', 'coding', $3, $4)").bind(task).bind(owner.id).bind(repo).bind(ws).execute(&st.db).await.unwrap();
    let list = projects::list(State(st.clone()), h(&owner.token)).await.unwrap().0;
    let id: Uuid = serde_json::from_value(list["projects"].as_array().unwrap().iter().find(|p| p["repo"] == repo).unwrap()["id"].clone()).unwrap();
    let home = async |t: &str| projects::home(State(st.clone()), h(t), Path(id)).await.unwrap().0;
    let v = home(&dev.token).await;
    assert_eq!((&v["canSecrets"], &v["canLive"], &v["canShare"]), (&json!(true), &json!(false), &json!(false)));

    let set = |t: &str, n: &str, v: Value| projects::set_secret(State(st.clone()), h(t), Path((id, n.to_owned())), body(v));
    set(&dev.token, "PAY_KEY", json!({ "test": "t1" })).await.unwrap();
    for v in [json!({ "live": "l1" }), json!({ "test": "t2", "live": "l1" })] {
        assert_eq!(status(&set(&dev.token, "PAY_KEY", v).await.unwrap_err()), StatusCode::FORBIDDEN);
    }
    set(&owner.token, "PAY_KEY", json!({ "live": "l1" })).await.unwrap();
    let del = |t: &str| projects::delete_secret(State(st.clone()), h(t), Path((id, "PAY_KEY".into())));
    assert_eq!(status(&del(&dev.token).await.unwrap_err()), StatusCode::FORBIDDEN);
    let kept: i64 = sqlx::query_scalar("select count(*) from project_secrets where project_id = $1").bind(id).fetch_one(&st.db).await.unwrap();
    assert_eq!(kept, 2, "a refused delete takes nothing");

    // A shared secret changes freely until a live site gets it.
    let shared = json!({ "name": "MAIL_KEY", "value": "m", "exposure": "agents", "scope": "all" });
    environments::add_secret(State(st.clone()), h(&dev.token), body(shared.clone())).await.unwrap();
    let replace = |t: &str| environments::replace_secret(State(st.clone()), h(t), Path("MAIL_KEY".into()), body(shared.clone()));
    replace(&dev.token).await.unwrap();
    let share = |t: &str| super::launch::set_shared(State(st.clone()), h(t), Path((id, "MAIL_KEY".into())), body(json!({ "on": true })));
    assert_eq!(status(&share(&dev.token).await.unwrap_err()), StatusCode::FORBIDDEN);
    share(&owner.token).await.unwrap();
    assert_eq!(status(&replace(&dev.token).await.unwrap_err()), StatusCode::FORBIDDEN);
    assert_eq!(status(&environments::delete_secret(State(st.clone()), h(&dev.token), Path("MAIL_KEY".into())).await.unwrap_err()), StatusCode::FORBIDDEN);
    replace(&owner.token).await.unwrap();

    // With the permission in the role, it is allowed.
    let rid: Uuid = serde_json::from_value(role["id"].clone()).unwrap();
    workspaces::update_role(State(st.clone()), h(&owner.token), Path((ws, rid)), body(json!({ "permissions": ["t.read", "t.start", "r.live"] }))).await.unwrap();
    set(&dev.token, "PAY_KEY", json!({ "live": "l2" })).await.unwrap();
    assert_eq!(status(&set(&dev.token, "PAY_KEY", json!({ "test": "t3" })).await.unwrap_err()), StatusCode::FORBIDDEN);

    // What a task got: once in the audit log, however often it runs.
    let given = crate::env::secrets_for(&st.db, ws, repo, crate::env::Phase::Agents).await.unwrap();
    assert_eq!(given.iter().map(|v| v.0.as_str()).collect::<Vec<_>>(), ["MAIL_KEY", "PAY_KEY"]);
    let u = Use { workspace: ws, kind: Kind::Task, task: Some(task), deploy: None, user: Some(owner.id), repo: Some("Kirana-Labs/billing-api") };
    uses::note(&st.db, u, &given).await.unwrap();
    uses::note(&st.db, u, &given).await.unwrap();
    let rows: Vec<(String, String, String, i32)> = sqlx::query_as("select name, source, env, times from secret_uses where project_id = $1 order by name").bind(id).fetch_all(&st.db).await.unwrap();
    let row = |n: &str, s: &str, e: &str, t: i32| (n.to_owned(), s.to_owned(), e.to_owned(), t);
    assert_eq!(rows, [row("MAIL_KEY", "workspace", "test", 2), row("PAY_KEY", "project", "test", 2)]);
    // A publish gets the live ones, noted for the deploy.
    let deploy = Uuid::now_v7();
    sqlx::query("insert into deploys (id, workspace_id, project_id, conversation_id, user_id, by_agent, title, host, step) values ($1, $2, $3, $4, $5, false, 'Refunds', 'vercel', '')").bind(deploy).bind(ws).bind(id).bind(task).bind(owner.id).execute(&st.db).await.unwrap();
    uses::note(&st.db, Use { kind: Kind::Publish, deploy: Some(deploy), ..u }, &given).await.unwrap();
    let logged: Vec<Value> = sqlx::query_scalar("select after from audit_logs where workspace_id = $1 and action = 'secret.used' order by created_at").bind(ws).fetch_all(&st.db).await.unwrap();
    assert_eq!(logged, [json!({ "names": ["MAIL_KEY", "PAY_KEY"], "values": "test", "for": "task" }), json!({ "names": ["MAIL_KEY", "PAY_KEY"], "values": "live", "for": "publish" })]);

    let app = uses::routes().with_state(st.clone());
    let get = async |t: &str, at: String| {
        use tower::ServiceExt;
        let mut r = axum::http::Request::get(at).body(axum::body::Body::empty()).unwrap();
        *r.headers_mut() = h(t);
        let r = app.clone().oneshot(r).await.unwrap();
        let s = r.status();
        (s, serde_json::from_slice::<Value>(&axum::body::to_bytes(r.into_body(), 1 << 20).await.unwrap()).unwrap())
    };
    let (s, v) = get(&owner.token, format!("/projects/{id}/secrets/PAY_KEY/uses")).await;
    assert_eq!((s, &v["uses"][0]["kind"], &v["uses"][0]["host"], &v["uses"][1]["title"], &v["uses"][1]["times"]), (StatusCode::OK, &json!("publish"), &json!("Vercel"), &json!("Refunds"), &json!(2)));
    assert_eq!(get(&owner.token, "/secrets/MAIL_KEY/uses".into()).await.1["uses"].as_array().unwrap().len(), 2);
    assert_eq!(get(&other.token, format!("/projects/{id}/secrets/PAY_KEY/uses")).await.0, StatusCode::NOT_FOUND);
    assert_eq!(get(&other.token, "/secrets/MAIL_KEY/uses".into()).await.1["uses"], json!([]), "another workspace's stay there");
    assert!(home(&owner.token).await["values"].as_array().unwrap().iter().all(|v| v["used"].is_string()));
}

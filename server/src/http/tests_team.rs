#![allow(unused_must_use)]
//! Database tests for the team: a real Planner run that writes a plan and
//! hands work to a Coder and a Tester at once, a Coder that asks the person
//! a question and waits, the answer resuming it, and the board, inbox,
//! comments, shares, agents and analytics endpoints reading what the run
//! stored. A scripted stand-in for an OpenAI-compatible model answers each
//! agent by its role. They use the Postgres in TEST_DATABASE_URL and are
//! skipped when it isn't set.

use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::IntoResponse,
    routing::post,
};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

use super::{agent, auth, board, error::AppError, team, workspaces};
use crate::{agent::AgentRegistry, codex::CodexBridge, config::Config, email::Mailer, state::AppState};

/// The scripted model. Each agent answers from what its request holds:
/// its role (the system prompt) and how far it got (tool results so far).
async fn model(Json(req): Json<Value>) -> impl IntoResponse {
    let msgs = req["messages"].as_array().cloned().unwrap_or_default();
    let system = msgs.first().and_then(|m| m["content"].as_str()).unwrap_or("").to_owned();
    let results: Vec<String> = msgs.iter().filter(|m| m["role"] == "tool").map(|m| m["content"].as_str().unwrap_or("").to_owned()).collect();
    let calls = |list: Vec<(&str, Value)>| -> String {
        let deltas: Vec<Value> = list
            .iter()
            .enumerate()
            .map(|(i, (name, args))| json!({ "index": i, "id": format!("call_{}_{}", name, Uuid::now_v7().simple()), "type": "function", "function": { "name": name, "arguments": args.to_string() } }))
            .collect();
        format!(
            "data: {}\n\ndata: {}\n\ndata: [DONE]\n\n",
            json!({ "choices": [{ "index": 0, "delta": { "tool_calls": deltas } }] }),
            json!({ "choices": [{ "index": 0, "delta": {}, "finish_reason": "tool_calls" }] })
        )
    };
    let text = |t: &str| {
        format!(
            "data: {}\n\ndata: {}\n\ndata: [DONE]\n\n",
            json!({ "choices": [{ "index": 0, "delta": { "content": t } }] }),
            json!({ "choices": [{ "index": 0, "delta": {}, "finish_reason": "stop" }] })
        )
    };
    let body = if system.contains("You are the Planner") {
        if results.is_empty() {
            calls(vec![
                ("update_plan", json!({ "steps": [
                    { "text": "Write the greeting", "agent": "C", "status": "active" },
                    { "text": "Check the greeting", "agent": "T", "status": "active" }
                ], "estimated_lines": 10 })),
                ("hand_off", json!({ "agent": "C", "brief": "Write hello.txt with a greeting" })),
                ("hand_off", json!({ "agent": "Tester", "brief": "Check that hello.txt will greet" })),
            ])
        } else {
            text("Done: the Coder wrote the greeting and the Tester checked it.")
        }
    } else if system.contains("You are the Coder") {
        if results.is_empty() {
            calls(vec![("ask_user", json!({ "question": "Which greeting?", "options": ["Hi", "Hello"], "context": ["The file is new"] }))])
        } else if results.len() == 1 {
            let word = if results[0].contains("Hello") { "Hello" } else { "Hi" };
            calls(vec![("write_file", json!({ "path": "hello.txt", "contents": format!("{word}\n") }))])
        } else {
            text("Wrote hello.txt.")
        }
    } else if system.contains("You are the Tester") {
        if results.is_empty() {
            calls(vec![("report_checks", json!({ "command": "cat hello.txt", "status": "passed", "passed": 3, "failed": 0, "summary": "The greeting reads well" }))])
        } else {
            text("All 3 checks passed.")
        }
    } else {
        text("Hello from one agent.")
    };
    ([(header::CONTENT_TYPE, "text/event-stream")], body)
}

async fn mock_model() -> String {
    static URL: tokio::sync::OnceCell<String> = tokio::sync::OnceCell::const_new();
    URL.get_or_init(|| async {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let addr = listener.local_addr().unwrap();
        // Its own runtime, so it outlives any one test's.
        std::thread::spawn(move || {
            let rt = tokio::runtime::Runtime::new().unwrap();
            rt.block_on(async move {
                let listener = tokio::net::TcpListener::from_std(listener).unwrap();
                axum::serve(listener, Router::new().route("/chat/completions", post(model))).await.unwrap();
            });
        });
        format!("http://{addr}")
    })
    .await
    .clone()
}

async fn state() -> Option<AppState> {
    let url = std::env::var("TEST_DATABASE_URL").ok()?;
    let model = mock_model().await;
    // SAFETY: every test here sets the same value before a run reads it.
    unsafe { std::env::set_var("OPERON_OPENAI_BASE_URL", &model) };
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
        openai_api_key: Some("test-key".into()),
        default_agent_model: "openai/mock-coder".into(),
        workspace_root: std::env::temp_dir().join("w2-team-tests"),
        internal_secret: None,
        jwt_audience: "operon".into(),
        google_client_id: None,
        google_client_secret: None,
        oauth_redirect_base: "http://api.test".into(),
        aws_region: None,
        aws_bucket_name: None,
        aws_access_key: None,
        aws_secret_key: None,
    };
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

fn h(token: &str) -> HeaderMap {
    let mut h = HeaderMap::new();
    h.insert(header::AUTHORIZATION, HeaderValue::from_str(&format!("Bearer {token}")).unwrap());
    h.insert(header::USER_AGENT, HeaderValue::from_static("Mozilla/5.0 Chrome/131.0"));
    h
}

struct Person {
    id: Uuid,
    token: String,
}

async fn person(st: &AppState, name: &str) -> Person {
    let email = format!("{}.{}@kirana.example", name.to_lowercase().replace(' ', "."), Uuid::now_v7().simple());
    let body = serde_json::from_value(json!({ "email": email, "password": "a long enough password", "display_name": name })).unwrap();
    let (_, Json(res)) = auth::signup(State(st.clone()), signup_headers(), Json(body)).await.unwrap();
    let v = serde_json::to_value(&res).unwrap();
    Person { id: v["user"]["id"].as_str().unwrap().parse().unwrap(), token: v["access_token"].as_str().unwrap().to_owned() }
}

fn code(e: &AppError) -> StatusCode {
    match e {
        AppError::Forbidden(_) => StatusCode::FORBIDDEN,
        AppError::NotFound(_) => StatusCode::NOT_FOUND,
        AppError::Conflict(_) => StatusCode::CONFLICT,
        AppError::BadRequest(_) => StatusCode::BAD_REQUEST,
        AppError::Detail(s, _, _, _) => *s,
        AppError::Unauthorized => StatusCode::UNAUTHORIZED,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

async fn wait_until<F, Fut>(what: &str, mut f: F)
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    for _ in 0..300 {
        if f().await {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("timed out waiting for {what}");
}

async fn personal_ws(st: &AppState, p: &Person) -> Uuid {
    sqlx::query_scalar("select id from workspaces where created_by = $1 and kind = 'personal'").bind(p.id).fetch_one(&st.db).await.unwrap()
}

async fn run_status(st: &AppState, run: Uuid) -> String {
    sqlx::query_scalar("select status from runs where id = $1").bind(run).fetch_one(&st.db).await.unwrap()
}

/// Starts a run and returns (run id, task id).
async fn start(st: &AppState, p: &Person, prompt: &str, extra: Value) -> (Uuid, Uuid) {
    let mut body = json!({ "prompt": prompt, "model": "openai/mock-coder" });
    body.as_object_mut().unwrap().extend(extra.as_object().cloned().unwrap_or_default());
    let Json(run) = agent::create_run(State(st.clone()), h(&p.token), Json(serde_json::from_value(body).unwrap())).await.unwrap();
    (run.run_id, run.conversation_id)
}

fn j<T: serde::de::DeserializeOwned>(v: Value) -> Json<T> {
    Json(serde_json::from_value(v).unwrap())
}

#[tokio::test]
async fn the_team_plans_hands_off_asks_and_finishes() {
    let st = st!();
    let akash = person(&st, "Akash Deep").await;
    let ws = personal_ws(&st, &akash).await;
    // A small plan limit, so the Planner's 10-line plan needs a person's approval.
    team::update(State(st.clone()), h(&akash.token), Path("P".into()), j(json!({ "opt": { "on": true, "num": 5 } }))).await.unwrap();
    let (run, task) = start(&st, &akash, "Add a greeting file", json!({})).await;

    // The Coder asks; the run waits, and the task needs its person.
    wait_until("the Coder's question", || async {
        sqlx::query_scalar::<_, i64>("select count(*) from run_questions where conversation_id = $1").bind(task).fetch_one(&st.db).await.unwrap() == 1
    })
    .await;
    let q = sqlx::query("select id, agent_key, options from run_questions where conversation_id = $1").bind(task).fetch_one(&st.db).await.unwrap();
    assert_eq!(q.get::<Option<String>, _>("agent_key").as_deref(), Some("C"));
    assert_eq!(q.get::<Value, _>("options"), json!(["Hi", "Hello"]));
    wait_until("needs_you", || async {
        sqlx::query_scalar::<_, String>("select task_state from conversations where id = $1").bind(task).fetch_one(&st.db).await.unwrap() == "needs_you"
    })
    .await;

    // The board and the inbox show the question.
    let Json(b) = board::tasks(State(st.clone()), h(&akash.token), Path(ws), Query(Default::default())).await.unwrap();
    let t = b["tasks"].as_array().unwrap().iter().find(|t| t["id"] == json!(task)).unwrap().clone();
    assert_eq!(t["s"], "need");
    assert_eq!(t["q"][0], "C");
    assert_eq!(t["q"][1], "Which greeting?");
    assert_eq!(t["ag"]["P"], "busy");
    assert_eq!(t["ag"]["C"], "busy");
    let Json(inbox) = board::inbox(State(st.clone()), h(&akash.token), Path(ws), Query(Default::default())).await.unwrap();
    let item = inbox["items"].as_array().unwrap().iter().find(|i| i["taskId"] == json!(task)).unwrap().clone();
    assert_eq!(item["kind"], "agent");
    assert_eq!(item["a"], "C");
    assert_eq!(item["acts"][1]["label"], "Hello");
    let Json(count) = board::inbox_count(State(st.clone()), h(&akash.token), Path(ws)).await.unwrap();
    assert_eq!(count["open"], 1);

    // The plan guard told the Planner to get the plan approved.
    let results: Vec<Value> = sqlx::query_scalar("select payload from run_events where run_id = $1 and event_type = 'tool-call-output-available'").bind(run).fetch_all(&st.db).await.unwrap();
    let note = results.iter().find_map(|p| p.pointer("/data/result/note").or_else(|| p.pointer("/result/note")).and_then(Value::as_str).map(str::to_owned)).unwrap_or_default();
    assert!(note.contains("over this workspace's limit of 5"), "plan guard note: {note}");

    // The team view shows the plan and the question.
    let Json(view) = team::get_team(State(st.clone()), h(&akash.token), Path(task)).await.unwrap();
    assert_eq!(view["plan"]["steps"][0]["agent"], "C");
    assert_eq!(view["question"]["question"], "Which greeting?");
    assert_eq!(view["question"]["runId"], json!(run));

    // Someone else can't answer it.
    let stranger = person(&st, "Rohan Das").await;
    let err = team::respond(State(st.clone()), h(&stranger.token), Path(run), j(json!({ "answer": "Hi" }))).await.unwrap_err();
    assert_eq!(code(&err), StatusCode::NOT_FOUND);

    // The answer resumes the Coder and the run finishes.
    let Json(r) = team::respond(State(st.clone()), h(&akash.token), Path(run), j(json!({ "answer": "Hello" }))).await.unwrap();
    assert_eq!(r["resumed"], true);
    wait_until("the run to finish", || async { run_status(&st, run).await == "completed" }).await;
    // Answering again is refused.
    let err = team::respond(State(st.clone()), h(&akash.token), Path(run), j(json!({ "questionId": q.get::<Uuid, _>("id"), "answer": "Hi" }))).await.unwrap_err();
    assert_eq!(code(&err), StatusCode::CONFLICT);

    // Real separate agents: a Coder and a Tester ran under the Planner's run.
    let runs = sqlx::query("select agent_key, parent_run_id, status from runs where conversation_id = $1 order by created_at").bind(task).fetch_all(&st.db).await.unwrap();
    let keys: Vec<String> = runs.iter().map(|r| r.get::<Option<String>, _>("agent_key").unwrap()).collect();
    assert_eq!(keys[0], "P");
    assert!(keys.contains(&"C".to_owned()) && keys.contains(&"T".to_owned()));
    for r in &runs[1..] {
        assert_eq!(r.get::<Option<Uuid>, _>("parent_run_id"), Some(run));
        assert_eq!(r.get::<String, _>("status"), "completed");
    }
    // The Coder wrote what the person chose.
    let root = super::agent::workspace_path_for(&st, &akash.id, &task, None).unwrap();
    assert_eq!(std::fs::read_to_string(root.join("hello.txt")).unwrap(), "Hello\n");

    // Every event of the lead's stream carries its agent; hand-offs start and end.
    let events = crate::agent::runner::load_events_since(&st.db, run, 0).await.unwrap();
    assert!(events.iter().all(|e| e.frame.get("agent").is_some()), "every event carries its agent");
    let of = |t: &str| events.iter().filter(|e| e.frame["type"] == t).count();
    assert_eq!(of("agent-start"), 2);
    assert_eq!(of("agent-end"), 2);
    assert_eq!(of("question"), 1);
    assert_eq!(of("question-answered"), 1);
    assert_eq!(of("plan"), 1);
    assert_eq!(of("checks"), 1);
    assert_eq!(of("message-end"), 1, "only the lead's end ends the stream");
    assert!(events.iter().any(|e| e.frame["type"] == "tool-call-start" && e.frame["agent"]["key"] == "C"));
    assert!(events.iter().any(|e| e.frame["type"] == "tool-call-start" && e.frame["agent"]["key"] == "T"));

    // The messages: each agent's turns are kept, marked by who said them.
    let msgs = sqlx::query("select agent_key, from_child from messages where conversation_id = $1 and role = 'assistant' order by created_at").bind(task).fetch_all(&st.db).await.unwrap();
    assert_eq!(msgs[0].get::<Option<String>, _>("agent_key").as_deref(), Some("P"));
    assert!(!msgs[0].get::<bool, _>("from_child"));
    assert!(msgs.iter().any(|m| m.get::<Option<String>, _>("agent_key").as_deref() == Some("C") && m.get::<bool, _>("from_child")));

    // The stored state: the Tester's checks, the agents done, the question
    // answered and its inbox item done.
    let c = sqlx::query("select task_state, team_state, checks from conversations where id = $1").bind(task).fetch_one(&st.db).await.unwrap();
    assert_eq!(c.get::<String, _>("task_state"), "idle", "no repository, so nothing to review");
    assert_eq!(c.get::<Value, _>("team_state")["C"], "done");
    assert_eq!(c.get::<Value, _>("checks")["passed"], 3);
    let Json(count) = board::inbox_count(State(st.clone()), h(&akash.token), Path(ws)).await.unwrap();
    assert_eq!(count["open"], 0);
    let Json(done) = board::inbox(State(st.clone()), h(&akash.token), Path(ws), Query(serde_json::from_value(json!({ "state": "done" })).unwrap())).await.unwrap();
    assert_eq!(done["items"][0]["answeredWith"], "Hello");

    // Analytics counts the task and each agent's time.
    let Json(a) = board::analytics(State(st.clone()), h(&akash.token), Path(ws), Query(serde_json::from_value(json!({ "range": 7 })).unwrap())).await.unwrap();
    assert_eq!(a["totals"]["o"], 1);
    assert_eq!(a["totals"]["pass"], json!([1, 0, 0]));
    assert!(a["agents"]["C"]["runs"].as_i64().unwrap() >= 1);
}

#[tokio::test]
async fn one_agent_alone_and_a_mentioned_agent() {
    let st = st!();
    let p = person(&st, "Sara Lindqvist").await;
    // The single-agent setting: no team, no agent tags.
    team::set_mode(State(st.clone()), h(&p.token), j(json!({ "mode": "single" }))).await.unwrap();
    let (run, task) = start(&st, &p, "Say hello", json!({})).await;
    wait_until("the run", || async { run_status(&st, run).await == "completed" }).await;
    let key: Option<String> = sqlx::query_scalar("select agent_key from runs where id = $1").bind(run).fetch_one(&st.db).await.unwrap();
    assert!(key.is_none());
    let events = crate::agent::runner::load_events_since(&st.db, run, 0).await.unwrap();
    assert!(events.iter().all(|e| e.frame.get("agent").is_none()));
    // @tester in the composer: the Tester works the message alone.
    let (run2, _) = start(&st, &p, "check it", json!({ "conversation_id": task, "agent": "@tester" })).await;
    wait_until("the Tester", || async { run_status(&st, run2).await == "completed" }).await;
    let key: Option<String> = sqlx::query_scalar("select agent_key from runs where id = $1").bind(run2).fetch_one(&st.db).await.unwrap();
    assert_eq!(key.as_deref(), Some("T"));
    let children: i64 = sqlx::query_scalar("select count(*) from runs where parent_run_id = $1").bind(run2).fetch_one(&st.db).await.unwrap();
    assert_eq!(children, 0);
    // An unknown agent is refused.
    let body = serde_json::from_value(json!({ "prompt": "x", "conversation_id": task, "agent": "nobody" })).unwrap();
    let err = agent::create_run(State(st.clone()), h(&p.token), Json(body)).await.unwrap_err();
    assert_eq!(code(&err), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn agents_routes_effort_guards_and_custom_agents() {
    let st = st!();
    let p = person(&st, "Chen Wei").await;
    let Json(list) = team::list(State(st.clone()), h(&p.token)).await.unwrap();
    assert_eq!(list["mode"], "team");
    assert_eq!(list["team"][0]["k"], "P");
    assert_eq!(list["team"][3]["route"], "Deep");
    assert_eq!(list["team"][0]["opt"], json!({ "on": true, "num": 400 }));
    assert_eq!(list["policy"].as_array().unwrap().len(), 2);
    // Change the Tester: route, effort, guard.
    team::update(State(st.clone()), h(&p.token), Path("T".into()), j(json!({ "route": "Fast", "effort": "Low", "opt": { "on": true } }))).await.unwrap();
    let ws = personal_ws(&st, &p).await;
    let cfg = team::config_any(&st, ws, p.id).await.unwrap();
    assert_eq!(cfg.efforts["T"], "low");
    assert!(cfg.guards.full_suite && cfg.guards.reviewer_must_approve);
    assert_eq!(cfg.guards.plan_lines, Some(400));
    let Json(list) = team::list(State(st.clone()), h(&p.token)).await.unwrap();
    assert_eq!(list["team"][2]["route"], "Fast");
    assert_eq!(list["team"][2]["eff"], "Low");
    // A route to a provider with no key keeps the task's model.
    team::update(State(st.clone()), h(&p.token), Path("R".into()), j(json!({ "provider": "anthropic" }))).await.unwrap();
    assert!(!team::config_any(&st, ws, p.id).await.unwrap().routes.contains_key("R"));
    // A provider with a key routes the Coder to its model.
    team::update(State(st.clone()), h(&p.token), Path("C".into()), j(json!({ "provider": "openai" }))).await.unwrap();
    sqlx::query("insert into provider_profiles (id, user_id, provider, models) values ($1, $2, 'openai', '[\"mock-coder\"]')").bind(Uuid::now_v7()).bind(p.id).execute(&st.db).await.unwrap();
    let cfg = team::config_any(&st, ws, p.id).await.unwrap();
    assert_eq!(cfg.routes["C"].model, "mock-coder");
    // "" goes back to the task's model.
    team::update(State(st.clone()), h(&p.token), Path("C".into()), j(json!({ "provider": "" }))).await.unwrap();
    assert!(!team::config_any(&st, ws, p.id).await.unwrap().routes.contains_key("C"));
    // Bad values are refused.
    let err = team::update(State(st.clone()), h(&p.token), Path("T".into()), j(json!({ "route": "Turbo" }))).await.unwrap_err();
    assert_eq!(code(&err), StatusCode::BAD_REQUEST);
    // A custom agent gets a letter, joins the team and is found by handle.
    let Json(made) = team::create(State(st.clone()), h(&p.token), j(json!({ "name": "Accessibility checker", "kind": "review", "when": "glob", "glob": "src/**/*.tsx", "instructions": "Check every control has a label." }))).await.unwrap();
    assert_eq!(made["key"], "A");
    assert_eq!(made["handle"], "@accessibility-checker");
    let cfg = team::config_any(&st, ws, p.id).await.unwrap();
    assert_eq!(cfg.agent("@accessibility-checker").unwrap().role, "reviewer");
    assert!(crate::agent::team::role_prompt(&cfg.agents[0], Some(&cfg), false).contains("src/**/*.tsx"));
    team::update(State(st.clone()), h(&p.token), Path("A".into()), j(json!({ "on": false }))).await.unwrap();
    assert!(team::config_any(&st, ws, p.id).await.unwrap().agent("A").is_none());
    team::remove(State(st.clone()), h(&p.token), Path("A".into())).await.unwrap();
    let err = team::remove(State(st.clone()), h(&p.token), Path("P".into())).await.unwrap_err();
    assert_eq!(code(&err), StatusCode::NOT_FOUND, "built-in agents stay");
}

#[tokio::test]
async fn board_comments_reassign_shares_and_inbox_undo() {
    let st = st!();
    let owner = person(&st, "Meera Iyer").await;
    let slug = format!("kirana-{}", &Uuid::now_v7().simple().to_string()[20..]);
    let Json(w) = workspaces::create(State(st.clone()), h(&owner.token), j(json!({ "name": "Kirana Labs", "slug": slug, "groups": [], "repos": [], "plan": "trial" }))).await.unwrap();
    let ws: Uuid = serde_json::from_value(w["id"].clone()).unwrap();
    let priya = person(&st, "Priya Raman").await;
    sqlx::query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')").bind(ws).bind(priya.id).execute(&st.db).await.unwrap();
    let outsider = person(&st, "Noah Fischer").await;
    // A task in the workspace, as a finished run leaves it.
    let task = Uuid::now_v7();
    sqlx::query(
        "insert into conversations (id, user_id, title, channel, workspace_id, task_state, diff_added, diff_removed, diff_files, changed_files)
         values ($1, $2, 'Invoice GST rounding', 'coding', $3, 'ready_for_review', 41, 9, 2, '[[\"src/invoice/tax.ts\", 29, 9]]')",
    )
    .bind(task)
    .bind(owner.id)
    .bind(ws)
    .execute(&st.db)
    .await
    .unwrap();

    // A viewer on the live channel sees the comment.
    let mut live = crate::live::subscribe(ws);
    let Json(c) = board::add_comment(State(st.clone()), h(&owner.token), Path((ws, task)), j(json!({ "body": "@Priya can you look at the rounding?" }))).await.unwrap();
    assert_eq!(c["mentioned"], json!([priya.id]));
    // The first frame for Priya is her own inbox item; the comment is the
    // task's, so only people who may open the task get it.
    let mut frames = Vec::new();
    while let Ok(f) = live.try_recv() {
        frames.push(f);
    }
    let comment = frames.iter().find(|f| f.text.contains("comment.created")).expect("comment frame");
    let owner_view = crate::live::Viewer { user: owner.id, all: false, repos: vec![] };
    let priya_view = crate::live::Viewer { user: priya.id, all: false, repos: vec![] };
    assert!(owner_view.sees(&comment.scope));
    assert!(!priya_view.sees(&comment.scope), "a member who can't open the task doesn't hear its comments");
    let inbox_frame = frames.iter().find(|f| f.text.contains("inbox.created")).expect("inbox frame");
    assert!(priya_view.sees(&inbox_frame.scope) && !owner_view.sees(&inbox_frame.scope));
    let Json(pi) = board::inbox(State(st.clone()), h(&priya.token), Path(ws), Query(Default::default())).await.unwrap();
    let mention = pi["items"][0].clone();
    assert!(mention["text"].as_str().unwrap().contains("mentioned you"));
    let Json(cs) = board::comments(State(st.clone()), h(&owner.token), Path((ws, task))).await.unwrap();
    assert_eq!(cs["comments"].as_array().unwrap().len(), 1);

    // Priya (a Member in no group) doesn't see the owner's task on the board.
    let Json(b) = board::tasks(State(st.clone()), h(&priya.token), Path(ws), Query(Default::default())).await.unwrap();
    assert!(b["tasks"].as_array().unwrap().is_empty());
    // The owner gives it to her: she sees it now, with an activity line.
    board::reassign(State(st.clone()), h(&owner.token), Path((ws, task)), j(json!({ "ownerId": priya.id }))).await.unwrap();
    let Json(b) = board::tasks(State(st.clone()), h(&priya.token), Path(ws), Query(Default::default())).await.unwrap();
    assert_eq!(b["tasks"][0]["own"], json!(priya.id));
    assert_eq!(b["tasks"][0]["s"], "rev");
    assert_eq!(b["tasks"][0]["add"], 41);
    let Json(cs) = board::comments(State(st.clone()), h(&owner.token), Path((ws, task))).await.unwrap();
    assert!(cs["activity"][0]["text"].as_str().unwrap().contains("reassigned it to Priya Raman"));
    // Someone outside the workspace can't reassign it.
    let err = board::reassign(State(st.clone()), h(&outsider.token), Path((ws, task)), j(json!({ "ownerId": outsider.id }))).await.unwrap_err();
    assert_eq!(code(&err), StatusCode::FORBIDDEN);

    // Inbox: answer, undo inside the window, snooze, come back, pass.
    let id: Uuid = serde_json::from_value(mention["id"].clone()).unwrap();
    board::inbox_answer(State(st.clone()), h(&priya.token), Path(id), j(json!({ "answer": "Looking now" }))).await.unwrap();
    board::inbox_undo(State(st.clone()), h(&priya.token), Path(id)).await.unwrap();
    let Json(n) = board::inbox_count(State(st.clone()), h(&priya.token), Path(ws)).await.unwrap();
    assert!(n["open"].as_i64().unwrap() >= 1);
    board::inbox_snooze(State(st.clone()), h(&priya.token), Path(id), j(json!({ "minutes": 60 }))).await.unwrap();
    sqlx::query("update inbox_items set snoozed_until = now() - interval '1 minute' where id = $1").bind(id).execute(&st.db).await.unwrap();
    board::jobs_once(&st).await.unwrap();
    let state_now: String = sqlx::query_scalar("select state from inbox_items where id = $1").bind(id).fetch_one(&st.db).await.unwrap();
    assert_eq!(state_now, "open");
    let Json(passed) = board::inbox_pass(State(st.clone()), h(&priya.token), Path(id), j(json!({ "toUser": owner.id }))).await.unwrap();
    assert_eq!(passed["to"], "Meera Iyer");
    let err = board::inbox_read(State(st.clone()), h(&outsider.token), Path(id)).await.unwrap_err();
    assert_eq!(code(&err), StatusCode::NOT_FOUND);

    // Share links: members only, revoke, ask for a new one.
    let Json(sh) = board::create_share(State(st.clone()), h(&owner.token), Path((ws, task)), j(json!({ "expiresInDays": 7 }))).await.unwrap();
    let sid = sh["id"].as_str().unwrap().to_owned();
    let Json(seen) = board::show_share(State(st.clone()), h(&priya.token), Path(sid.clone())).await.unwrap();
    assert_eq!(seen["task"]["title"], "Invoice GST rounding");
    assert_eq!(seen["workspace"], "Kirana Labs");
    let err = board::show_share(State(st.clone()), h(&outsider.token), Path(sid.clone())).await.unwrap_err();
    assert_eq!(code(&err), StatusCode::FORBIDDEN);
    let err = board::revoke_share(State(st.clone()), h(&priya.token), Path(sid.clone())).await.unwrap_err();
    assert_eq!(code(&err), StatusCode::FORBIDDEN, "only its maker or an admin");
    board::request_share(State(st.clone()), h(&priya.token), Path(sid.clone())).await.unwrap();
    board::revoke_share(State(st.clone()), h(&owner.token), Path(sid.clone())).await.unwrap();
    let err = board::show_share(State(st.clone()), h(&priya.token), Path(sid.clone())).await.unwrap_err();
    assert_eq!(code(&err), StatusCode::GONE);
    let viewed: i64 = sqlx::query_scalar("select count(*) from audit_logs where action = 'share.viewed' and workspace_id = $1").bind(ws).fetch_one(&st.db).await.unwrap();
    assert_eq!(viewed, 1);

    // A pull request GitHub says is merged moves the task.
    sqlx::query("update conversations set pr_number = 248, pr_state = 'open', task_state = 'pr_open' where id = $1").bind(task).execute(&st.db).await.unwrap();
    board::apply_pr(&st, task, "merged", Some(chrono::Utc::now()), Some(json!({ "passed": 4, "failed": 0, "pending": 0 }))).await.unwrap();
    let r = sqlx::query("select task_state, merged_at from conversations where id = $1").bind(task).fetch_one(&st.db).await.unwrap();
    assert_eq!(r.get::<String, _>("task_state"), "merged");
    assert!(r.get::<Option<chrono::DateTime<chrono::Utc>>, _>("merged_at").is_some());

    // A person's review notes.
    let Json(note) = team::add_note(State(st.clone()), h(&owner.token), Path(task), j(json!({ "path": "src/invoice/tax.ts", "line": 12, "body": "Round half up?" }))).await.unwrap();
    let nid: Uuid = serde_json::from_value(note["id"].clone()).unwrap();
    let Json(n2) = team::patch_note(State(st.clone()), h(&owner.token), Path((task, nid)), j(json!({ "state": "resolved" }))).await.unwrap();
    assert_eq!(n2["state"], "resolved");
    let err = team::add_note(State(st.clone()), h(&owner.token), Path(task), j(json!({ "path": "../x", "line": 1, "body": "b" }))).await.unwrap_err();
    assert_eq!(code(&err), StatusCode::BAD_REQUEST);
}

/// Each test account signs up from its own address, so the sign-up limit
/// (ten an hour from one address) doesn't trip across tests.
fn signup_headers() -> HeaderMap {
    let mut hh = h("x");
    let n = Uuid::now_v7().as_u128();
    hh.insert("x-real-ip", HeaderValue::from_str(&format!("203.0.{}.{}", (n >> 8) as u8, n as u8)).unwrap());
    hh
}

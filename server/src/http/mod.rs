mod actions;
mod account;
mod admin;
pub(crate) mod agent;
pub(crate) mod automations;
mod agent_skills;
pub(crate) mod audit;
mod audit_dest;
pub(crate) mod audit_read;
mod auth;
pub(crate) mod billing;
pub(crate) mod checkout;
pub(crate) mod credits;
pub(crate) mod compliance;
mod codex;
mod console;
mod consumption;
mod conversations;
mod designs;
pub mod dev_account;
pub mod make_admin;
mod models;
mod enterprise;
pub(crate) mod maintenance;
mod v1;
mod overview;
mod sso_enforce;
mod environments;
pub(crate) mod error;
pub(crate) mod repos;
pub mod preview;
pub(crate) mod projects;
pub(crate) mod repository;
mod ship;
mod site;
mod sites;
mod notices;
mod hosts;
pub(crate) mod launch;
pub(crate) mod hub;
pub(crate) mod hooks;
mod run_states;
mod files;
mod forms;
pub(crate) mod limit;
pub(crate) mod github_app;
mod health;
mod integrations;
mod invites;
pub mod kms;
mod logs;
mod meta;
pub(crate) mod pull_request;
mod repo_list;
mod repo_profile;
pub mod own_models;
pub(crate) mod paypal;
pub(crate) mod perm;
pub(crate) mod plans;
pub(crate) mod org_providers;
pub(crate) mod policy;
pub(crate) mod run_gate;
pub(crate) mod runners;
mod security;
pub(crate) mod status;
mod subscribe;
mod session;
mod spa;
mod scim;
mod sso;
mod sso_saml;
pub(crate) mod support;
mod tokens;
pub(crate) mod settings;
mod team;
pub(crate) mod bench;
pub(crate) mod board;
mod agents_md;
#[cfg(test)]
mod tests_team;
mod uploads;
pub(crate) mod uses;
pub(crate) mod workspaces;
mod page_watch;
mod passkeys;
mod task_cleanup;
mod workspace_danger;
#[cfg(test)]
mod tests_admin;
#[cfg(test)]
mod tests_gov;
#[cfg(test)]
mod tests_db;
#[cfg(test)]
mod tests_w5;
#[cfg(test)]
pub(crate) use tests_w5::state as test_state;
#[cfg(test)]
mod tests_w6;
#[cfg(test)]
mod tests_platform;

use axum::{
    Router,
    extract::DefaultBodyLimit,
    http::{HeaderValue, Method, header},
    routing::{delete, get, patch, post, put},
};
use tower_http::cors::CorsLayer;
use tower_http::compression::CompressionLayer;
use tower_http::services::ServeDir;
use tower_http::set_header::SetResponseHeader;

use crate::state::AppState;

pub use auth::token_from_request;
pub use tokens::is_service_user;

/// Background jobs the admin pages rely on (audit retention and delivery).
pub fn spawn_jobs(state: &AppState) {
    audit_read::spawn_jobs(state.db.clone());
    audit_dest::spawn_worker(state.db.clone());
    tokens::spawn_jobs(state.clone());
    state.mailer.spawn_worker(state.db.clone());
    auth::spawn_jobs(state.db.clone());
    security::spawn_jobs(state.clone());
    kms::spawn_jobs(state.clone());
    sso::spawn_jobs(state.clone());
    // Policies, company keys, budgets, compliance, runners and the line of waiting runs.
    policy::spawn_jobs(state.clone());
    org_providers::spawn_jobs(state.clone());
    billing::spawn_jobs(state.clone());
    checkout::spawn_jobs(state.clone());
    crate::agent::ours::spawn_jobs(state.db.clone());
    crate::agent::catalog::spawn_jobs(state.db.clone());
    compliance::spawn_jobs(state.clone());
    runners::spawn_jobs(state.clone());
    run_gate::spawn_jobs(state.clone());
    hooks::spawn_worker(state.db.clone());
    automations::spawn_jobs(state.clone());
    crate::notify::spawn(state.clone());
    status::spawn_jobs(state.clone());
    forms::spawn_jobs(state.db.clone());
    site::spawn_jobs(state.clone());
    limit::spawn_jobs();
    account::spawn_jobs(state.db.clone());
    workspace_danger::spawn_jobs(state.db.clone());
    task_cleanup::spawn_jobs(state.clone());
    enterprise::spawn_jobs(state.clone());
    maintenance::spawn_jobs(state.clone());
    sso_enforce::spawn_jobs(state.clone());
}

/// Starts a run again for each task a restart cut off, as the person who
/// started it, telling the agents to continue from where they stopped.
pub fn resume_after_restart(state: AppState, list: Vec<crate::agent::recovery::Interrupted>) {
    if list.is_empty() {
        return;
    }
    tokio::spawn(async move {
        for t in list {
            let card = serde_json::json!({ "kind": "restart", "cause": "restart", "at": chrono::Utc::now().to_rfc3339(), "runId": t.run_id });
            let _ = crate::agent::states::set(&state.db, t.conversation_id, Some(card)).await;
            let payload: crate::agent::types::RunRequest = match serde_json::from_value(serde_json::json!({
                "prompt": format!("{} Continue from where you stopped: your files and plan are as you left them, so don't redo finished steps.", crate::agent::recovery::RESUME_PROMPT),
                "conversation_id": t.conversation_id, "channel": "coding",
                "model": sqlx::query_scalar::<_, String>("select model from runs where id = $1").bind(t.run_id).fetch_optional(&state.db).await.ok().flatten(),
            })) {
                Ok(p) => p,
                Err(_) => continue,
            };
            let auth = perm::Authed { user_id: t.user_id, session_id: None };
            match agent::start_run(&state, &auth, payload, None, None).await {
                Ok(r) => {
                    let _ = sqlx::query("update runs set resumes_run_id = $2 where id = $1").bind(r.run_id).bind(t.run_id).execute(&state.db).await;
                }
                Err(e) => tracing::warn!(task = %t.conversation_id, error = %e, "couldn't continue a task after the restart"),
            }
        }
    });
}

pub fn router(state: AppState) -> Router {
    let router = Router::new()
        .route("/healthz", get(health::healthz))
        .route("/readyz", get(health::readyz))
        .route("/codex/healthz", get(codex::healthz))
        .route("/codex/capabilities", get(codex::capabilities))
        .route("/auth/signup", post(auth::signup))
        .route("/auth/login", post(auth::login))
        .route("/auth/logout", post(auth::logout))
        .route("/auth/me", get(auth::me).patch(account::patch_me))
        .route("/auth/login/two-step", post(auth::login_two_step))
        .route("/auth/passkey/options", post(passkeys::sign_in_options))
        .route("/auth/passkey/sign-in", post(passkeys::sign_in))
        .route("/auth/passkeys", get(passkeys::list).post(passkeys::register))
        .route("/auth/passkeys/options", post(passkeys::register_options))
        .route("/auth/passkeys/{id}", delete(passkeys::remove))
        .route("/auth/verify-email", post(auth::verify_email))
        .route("/auth/verify-email/resend", post(auth::resend_code))
        .route("/auth/password-reset", post(auth::password_reset))
        .route("/auth/password-reset/confirm", post(auth::password_reset_confirm))
        .route("/webhooks/resend", post(crate::email::resend::webhook))
        .route("/auth/oauth/google", get(auth::google_oauth_start))
        .route("/auth/oauth/google/callback", get(auth::google_oauth_callback))
        .route("/auth/methods", get(auth::methods))
        .route("/auth/oauth/github", get(auth::github_oauth_start))
        .route("/auth/oauth/github/callback", get(github_app::callback))
        .route("/auth/oauth/vercel/callback", get(hosts::vercel_back))
        .route("/auth/oauth/netlify/callback", get(hosts::netlify_back))
        .route("/sites/tls", get(sites::tls))
        .route("/auth/oauth/github/login", get(github_app::login))
        .route("/auth/internal/exchange", post(auth::internal_exchange))
        .route("/auth/sessions", get(session::list))
        .route("/auth/sessions/revoke-all", post(session::sign_out_all))
        .route("/auth/sessions/{id}", delete(session::sign_out_one))
        .route("/workspaces", get(workspaces::list).post(workspaces::create))
        .route("/workspaces/slug-available", get(workspaces::slug_available))
        .route("/workspaces/{id}", get(workspaces::get).patch(workspaces::update))
        .route("/workspaces/{id}/me", get(workspaces::me))
        .route("/workspaces/{id}/switch", post(workspaces::switch))
        .route("/workspaces/{id}/open", post(workspaces::open))
        .route("/workspaces/{id}/overview", get(workspaces::overview))
        .route("/workspaces/{id}/needs/{key}/snooze", post(overview::snooze))
        .route("/workspaces/{id}/audit", get(workspaces::audit_recent))
        .route("/workspaces/{id}/members", get(workspaces::members))
        .route("/workspaces/{id}/members.csv", get(workspaces::members_csv))
        .route("/workspaces/{id}/members/role", post(workspaces::set_roles))
        .route("/workspaces/{id}/members/suspend", post(workspaces::suspend))
        .route("/workspaces/{id}/members/restore", post(workspaces::restore))
        .route("/workspaces/{id}/members/remove", post(workspaces::remove))
        .route("/workspaces/{id}/members/{uid}", patch(workspaces::set_role).delete(workspaces::remove_one))
        .route("/workspaces/{id}/members/{uid}/sessions/revoke", post(workspaces::revoke_sessions))
        .route("/workspaces/{id}/groups", get(workspaces::groups).post(workspaces::create_group))
        .route("/workspaces/{id}/groups/{gid}", patch(workspaces::update_group))
        .route("/workspaces/{id}/groups/{gid}/members", post(workspaces::add_to_group))
        .route("/workspaces/{id}/groups/{gid}/members/remove", post(workspaces::remove_group_members))
        .route("/workspaces/{id}/groups/{gid}/members/{uid}", delete(workspaces::leave_group))
        .route("/workspaces/{id}/roles", get(workspaces::roles).post(workspaces::create_role))
        .route("/workspaces/{id}/roles/{rid}", get(workspaces::role).patch(workspaces::update_role))
        .route("/workspaces/{id}/roles/{rid}/members", put(workspaces::set_role_members))
        .route("/workspaces/{id}/ownership/transfer", post(workspaces::transfer))
        .route("/ownership/confirm", post(workspaces::confirm_transfer))
        .route("/workspaces/{id}/invites", get(invites::list).post(invites::create))
        .route("/workspaces/{id}/invites/resend", post(invites::resend_all))
        .route("/workspaces/{id}/invites/{iid}", patch(invites::fix).delete(invites::revoke))
        .route("/workspaces/{id}/invites/{iid}/resend", post(invites::resend))
        .route("/workspaces/{id}/invites/{iid}/restore", post(invites::restore))
        .route("/workspaces/{id}/invites/{iid}/link", get(invites::copy_link))
        .route("/invites/{token}", get(invites::show))
        .route("/invites/{token}/accept", post(invites::accept))
        .route("/invites/{token}/request-new", post(invites::request_new))
        .route("/enterprise", get(workspaces::enterprise).post(workspaces::create_enterprise))
        .route("/workspaces/{id}/github", get(workspaces::github_settings).patch(workspaces::set_github_settings))
        .route("/bench/suites", get(bench::suites))
        .route("/bench/suites/{name}", get(bench::suite).put(bench::save_suite))
        .route("/bench/runs", get(bench::list).post(bench::start))
        .route("/bench/runs/{id}", get(bench::show))
        .route("/bench/runs/{id}/cancel", post(bench::cancel))
        .route("/agent/runs", post(agent::create_run))
        .route("/agent/runs/{id}/sse", get(agent::sse_run))
        .route("/agent/runs/{id}/cancel", post(agent::cancel_run))
        // The team (w2): agents, questions, plan, review notes.
        .route("/agents", get(team::list).post(team::create))
        .route("/agents/{key}", put(team::update).delete(team::remove))
        .route("/agent/runs/{id}/respond", post(team::respond))
        .route("/agent/conversations/{id}/team", get(team::get_team))
        .route("/agent/conversations/{id}/plan", put(team::edit_plan))
        .route("/agent/conversations/{id}/plan/approve", post(team::approve_plan))
        .route("/agent/conversations/{id}/review-comments", get(team::list_notes).post(team::add_note))
        .route("/agent/conversations/{id}/review-comments/{cid}", patch(team::patch_note))
        .route("/workspaces/{id}/tasks", get(board::tasks))
        .route("/workspaces/{id}/tasks/{tid}", patch(board::reassign))
        .route("/workspaces/{id}/tasks/{tid}/comments", get(board::comments).post(board::add_comment))
        .route("/workspaces/{id}/tasks/{tid}/shares", post(board::create_share))
        .route("/workspaces/{id}/inbox", get(board::inbox))
        .route("/workspaces/{id}/inbox/count", get(board::inbox_count))
        .route("/workspaces/{id}/analytics", get(board::analytics))
        .route("/workspaces/{id}/events", get(board::events))
        .route("/inbox/{id}/read", post(board::inbox_read))
        .route("/inbox/{id}/answer", post(board::inbox_answer))
        .route("/inbox/{id}/pass", post(board::inbox_pass))
        .route("/inbox/{id}/snooze", post(board::inbox_snooze))
        .route("/inbox/{id}/dismiss", post(board::inbox_dismiss))
        .route("/inbox/{id}/undo", post(board::inbox_undo))
        .route("/shares/{id}", get(board::show_share).patch(board::patch_share))
        .route("/shares/{id}/revoke", post(board::revoke_share))
        .route("/shares/{id}/request-new", post(board::request_share))
        .route("/integrations/github/webhook", post(board::github_webhook))
        .route("/repos/{owner}/{name}/agents-md", get(agents_md::get).post(agents_md::save))
        .route("/agent/conversations", get(conversations::list_conversations).post(conversations::create_conversation).delete(account::delete_all_chats))
        .route("/agent/conversations/{id}", get(conversations::get_conversation).patch(conversations::update_conversation).delete(conversations::delete_conversation))
        .route("/agent/conversations/{id}/messages", post(conversations::append_message))
        .route("/agent/conversations/{id}/compact", post(conversations::compact_conversation))
        .route("/agent/conversations/{id}/confirm", post(conversations::confirm_action))
        .route("/agent/conversations/{id}/files", get(files::list_files))
        .route("/agent/conversations/{id}/files/content", get(files::read_file).put(files::save_file))
        .route("/agent/conversations/{id}/changes", get(files::changes))
        .route("/agent/conversations/{id}/files.zip", get(files::download))
        .route("/agent/conversations/{id}/repository", post(repository::create))
        .route("/agent/conversations/{id}/ship", get(ship::get).post(ship::push))
        .route("/agent/conversations/{id}/designs", get(designs::list))
        .route("/agent/conversations/{id}/design-system", post(designs::rescan))
        .route("/agent/conversations/{id}/designs/{slug}", get(designs::get).patch(designs::patch))
        .route("/agent/conversations/{id}/designs/{slug}/artboards/{aid}", put(designs::save_artboard))
        .route("/agent/conversations/{id}/designs/{slug}/comments", post(designs::comment))
        .route("/agent/conversations/{id}/designs/{slug}/restore", post(designs::restore))
        .route("/agent/conversations/{id}/designs/{slug}/link", get(designs::link).put(designs::publish).delete(designs::unpublish))
        .route("/design-links/{token}", get(designs::public))
        .route("/agent/conversations/{id}/pull-request", get(pull_request::pull_request_status).post(pull_request::open_pull_request))
        .route("/agent/conversations/{id}/state", get(run_states::get))
        .route("/agent/conversations/{id}/retry", post(run_states::retry))
        .route("/agent/conversations/{id}/conflicts", get(run_states::conflicts))
        .route("/agent/conversations/{id}/rebase", post(run_states::rebase))
        // Shared threads (Delta-style): members, drafts, steering, comments, verdicts, undo.
        .route("/agent/conversations/{id}/thread", get(crate::delta::http::get).patch(crate::delta::http::settings))
        .route("/agent/conversations/{id}/thread/people", get(crate::delta::http::people))
        .route("/agent/conversations/{id}/thread/members", post(crate::delta::http::add_member))
        .route("/agent/conversations/{id}/thread/members/{uid}", patch(crate::delta::http::set_role).delete(crate::delta::http::remove_member))
        .route("/agent/conversations/{id}/thread/join", post(crate::delta::http::join))
        .route("/agent/conversations/{id}/thread/events", get(crate::delta::http::events))
        .route("/agent/conversations/{id}/thread/draft", put(crate::delta::http::draft))
        .route("/agent/conversations/{id}/thread/send", post(crate::delta::http::send))
        .route("/agent/conversations/{id}/thread/queue/{seq}", delete(crate::delta::http::withdraw))
        .route("/agent/conversations/{id}/thread/presence", post(crate::delta::http::presence))
        .route("/agent/conversations/{id}/thread/comments", get(crate::delta::http::comments).post(crate::delta::http::add_comment))
        .route("/agent/conversations/{id}/thread/comments/{cid}", patch(crate::delta::http::patch_comment))
        .route("/agent/conversations/{id}/thread/verdict", post(crate::delta::http::verdict))
        .route("/agent/conversations/{id}/thread/steps", get(crate::delta::http::steps))
        .route("/agent/conversations/{id}/thread/steps/{sid}/undo", post(crate::delta::http::undo))
        .route("/agent/conversations/{id}/thread/credits", get(crate::delta::http::credits))
        .route("/agent/conversations/{id}/thread/suggestions/{seq}", post(crate::delta::http::suggestion))
        .route("/agent/conversations/{id}/thread/blame", get(crate::delta::http::blame))
        .route("/agent/conversations/{id}/thread/steps/{sid}/redo", post(crate::delta::http::redo))
        .route("/agent-skills", get(agent_skills::list_agent_skills))
        .route("/skills", get(agent_skills::list).post(agent_skills::create))
        .route("/skills/{id}", patch(agent_skills::set_enabled))
        .route("/meta/status", get(meta::status))
        .route("/meta/connect", post(meta::connect))
        .route("/meta/campaigns", get(meta::campaigns))
        .route("/meta/insights", get(meta::insights))
        .route("/meta/campaign-action", post(meta::campaign_action))
        .route("/integrations/whatsapp/status", get(integrations::whatsapp_status))
        .route("/integrations/telegram/status", get(integrations::telegram_status))
        .route("/integrations/github/status", get(integrations::github_status))
        .route("/integrations/github/repos", get(integrations::github_repos))
        .route("/integrations/github/branches", get(integrations::github_branches))
        .route("/integrations/github/profile", get(repo_profile::profile))
        .route("/integrations/github/connect", get(github_app::connect_url))
        .route("/integrations/github/finish", post(github_app::finish))
        .route("/integrations/github/disconnect", post(integrations::github_disconnect))
        .route("/integrations/github/repos/{owner}/{name}", delete(integrations::github_remove_repo))
        .route("/integrations/whatsapp/onboarding", get(integrations::whatsapp_onboarding))
        .route("/integrations/whatsapp", post(integrations::whatsapp_action))
        .route("/logs", get(logs::list_logs).post(logs::append_log))
        .route(
            "/uploads",
            post(uploads::create_upload)
                // Axum's default request body limit is 2 MiB which silently
                // 413's larger files before our own size check runs. Bump it
                // above the handler's 100 MiB file cap for multipart overhead.
                .layer(DefaultBodyLimit::max(125 * 1024 * 1024)),
        )
        // Serve locally-stored uploads (used as S3 fallback in dev when
        // AWS credentials are not configured).
        .nest_service("/local-uploads", ServeDir::new(uploads::LOCAL_UPLOADS_DIR))
        .route("/admin/usage", get(admin::usage_summary))
        .route("/admin/logs", get(admin::logs))
        .route("/admin/agents", get(admin::agents))
        .route("/admin/agents/{id}", patch(admin::update_agent).delete(admin::delete_agent))
        .route("/providers", get(settings::providers).post(settings::update_provider).delete(settings::delete_all_providers))
        .route("/providers/{provider}/profiles/{profile_id}", delete(settings::delete_provider_profile))
        .route("/persona", get(settings::persona).put(settings::save_persona))
        .route("/memory", get(settings::memory))
        .route("/memory/{id}", delete(settings::delete_memory))
        .route("/workspace-files", get(settings::workspace_files).post(settings::save_workspace_file))
        .merge(audit_read::routes())
        .merge(audit_dest::routes())
        .merge(tokens::routes())
        .merge(security::routes())
        .merge(kms::routes())
        .merge(sso::routes())
        .merge(scim::routes())
        .merge(policy::routes())
        .merge(org_providers::routes())
        .merge(billing::routes())
        .merge(plans::routes())
        .merge(checkout::routes())
        .merge(credits::routes())
        .merge(console::routes())
        .merge(consumption::routes())
        .merge(site::routes())
        .merge(models::routes())
        .merge(compliance::routes())
        .merge(support::routes())
        .merge(runners::routes())
        .merge(environments::routes())
        .merge(hooks::routes())
        .merge(automations::routes())
        .merge(hub::routes())
        .merge(hosts::routes())
        .merge(launch::routes())
        .merge(uses::routes())
        .merge(actions::routes())
        .merge(repos::routes())
        .merge(projects::routes())
        .merge(preview::routes())
        .merge(notices::routes())
        .merge(status::routes())
        .merge(subscribe::routes())
        .merge(forms::routes())
        .merge(account::routes())
        .merge(workspace_danger::routes())
        .merge(enterprise::routes())
        .merge(maintenance::routes())
        .merge(v1::routes())
        .merge(sso_enforce::routes())
        // API tokens: scope, workspace and call counting on every route.
        .route_layer(axum::middleware::from_fn_with_state(state.clone(), tokens::guard))
        // The caller's address, for workspaces that list where people may sign in from.
        .route_layer(axum::middleware::from_fn_with_state(state.clone(), security::remember_ip))
        // Compress API JSON (conversations with tool output can be large).
        // The default predicate skips SSE, so streamed tokens flush at once.
        .route_layer(CompressionLayer::new())
        // How long each API request takes, for the status page.
        .route_layer(axum::middleware::from_fn(status::timing))
        .with_state(state.clone());

    // Optionally serve the web app (web/dist/client) from the same binary.
    // Unknown GET paths fall back to the SPA shell so client-side routes
    // like /chat/<id> load on refresh. Where a page and an API route share
    // an address, a browser opening the page gets the page (spa.rs).
    let router = match std::env::var("LOVECODE_WEB_DIR").ok().filter(|v| !v.is_empty()) {
        Some(dir) => {
            let dir = std::path::PathBuf::from(dir);
            // Hashed build files never change, so browsers keep them for a
            // year and repeat visits download nothing. A missing asset is a
            // real 404, not the shell.
            let assets = SetResponseHeader::overriding(
                ServeDir::new(dir.join("assets")).precompressed_br().precompressed_gzip(),
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=31536000, immutable"),
            );
            // Everything else (the shell and a few files in public/) is
            // checked with the server on every load, so a deploy shows at once.
            // Paths that aren't files get the app's shell: 200 for the app's
            // own routes, 404 for anything else (spa.rs).
            let app = spa::Spa::load(&dir);
            let router = router.route_layer(axum::middleware::from_fn_with_state(app.clone(), spa::pages_first));
            let shell = axum::handler::Handler::with_state(spa::shell, app);
            let rest = SetResponseHeader::overriding(
                ServeDir::new(dir).precompressed_br().precompressed_gzip().fallback(shell),
                header::CACHE_CONTROL,
                HeaderValue::from_static("no-cache"),
            );
            router.nest_service("/assets", assets).fallback_service(rest)
        }
        None => router,
    };
    // Browsers keep to HTTPS for a year once they've seen the site over it.
    let https = state.config.web_origin.starts_with("https://");
    let previews = preview::Site::new(&state.config);
    let sites = state.clone();
    let router = router.layer(axum::middleware::from_fn_with_state(state.clone(), own_pages_only)).layer(cors(state));
    let router = if https {
        router.layer(tower_http::set_header::SetResponseHeaderLayer::if_not_present(
            header::STRICT_TRANSPORT_SECURITY,
            HeaderValue::from_static("max-age=31536000; includeSubDomains"),
        ))
    } else {
        router
    };
    // Before everything else: a site's or a preview's address never reaches
    // this app.
    let router = router.layer(axum::middleware::from_fn_with_state(sites, sites::by_host));
    router.layer(axum::middleware::from_fn_with_state(previews, preview::by_host))
}

/// Another site's page can't change anything, or open a live connection, with
/// this person's sign-in cookie.
async fn own_pages_only(axum::extract::State(state): axum::extract::State<AppState>, req: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    let acts = !matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS) || req.headers().contains_key(header::UPGRADE);
    if acts && auth::from_elsewhere(req.headers(), &state.config.web_origin) {
        return axum::response::IntoResponse::into_response(error::AppError::Forbidden("This came from another site's page.".into()));
    }
    next.run(req).await
}

fn cors(state: AppState) -> CorsLayer {
    let origin: HeaderValue = state
        .config
        .web_origin
        .parse()
        .expect("LOVECODE_WEB_ORIGIN must be a valid header value");

    CorsLayer::new()
        .allow_origin(origin)
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::PATCH, Method::DELETE, Method::OPTIONS])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE, header::ACCEPT])
        .allow_credentials(true)
}

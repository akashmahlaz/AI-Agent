//! Notices: who wants which (Settings → Notifications), the emails and
//! phone notifications that real events send, and the signed links inside
//! them.
//!
//! Events queue a row in `notify_queue` from wherever they happen (the
//! runner only has the database there); one worker builds and sends them.
//! "Ready for review" goes out at once; "an agent needs you" waits two
//! minutes and is dropped if the question was answered or seen in the inbox
//! meanwhile. The Monday summary and budget alerts are deduplicated in
//! their own tables, so a restart or a second server never sends twice.

pub mod push;

use std::time::Duration;

use anyhow::Result;
use chrono::{DateTime, Datelike, Duration as Days, NaiveTime, TimeZone, Utc, Weekday};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::{
    email::notices::{self, Links},
    state::AppState,
};

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------

/// The events Settings → Notifications lists, by their saved key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Event {
    Review,
    Question,
    Checks,
    Merged,
    Limit,
    Weekly,
    Billing,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Channel {
    Email,
    Phone,
    /// In the app's inbox; always on today, kept for Settings' third column.
    #[allow(dead_code)]
    App,
}

impl Event {
    pub fn key(self) -> &'static str {
        match self {
            Event::Review => "review",
            Event::Question => "question",
            Event::Checks => "checks",
            Event::Merged => "merged",
            Event::Limit => "limit",
            Event::Weekly => "weekly",
            Event::Billing => "billing",
        }
    }
    pub fn from_key(k: &str) -> Option<Event> {
        [Event::Review, Event::Question, Event::Checks, Event::Merged, Event::Limit, Event::Weekly, Event::Billing].into_iter().find(|e| e.key() == k)
    }
    /// What Settings shows before the person changes anything: email,
    /// phone, in app.
    fn defaults(self) -> [bool; 3] {
        match self {
            Event::Review | Event::Question | Event::Limit => [true, true, true],
            Event::Checks => [false, true, true],
            Event::Merged => [false, false, true],
            Event::Weekly | Event::Billing => [true, false, false],
        }
    }
    /// Words for the unsubscribe page.
    pub fn words(self) -> &'static str {
        match self {
            Event::Review => "tasks ready for review",
            Event::Question => "questions from the agents",
            Event::Checks => "failed checks",
            Event::Merged => "merged pull requests",
            Event::Limit => "limits and budget alerts",
            Event::Weekly => "the weekly summary",
            Event::Billing => "invoices and billing",
        }
    }
}

impl Channel {
    fn key(self) -> &'static str {
        match self {
            Channel::Email => "email",
            Channel::Phone => "phone",
            Channel::App => "app",
        }
    }
    fn index(self) -> usize {
        match self {
            Channel::Email => 0,
            Channel::Phone => 1,
            Channel::App => 2,
        }
    }
}

/// One person's saved settings (user_preferences, key "settings").
#[derive(Clone, Debug, Default)]
pub struct Prefs(Value);

impl Prefs {
    pub fn from_value(v: Value) -> Prefs {
        Prefs(v)
    }
    pub fn wants(&self, e: Event, c: Channel) -> bool {
        self.0["notifications"][e.key()][c.key()].as_bool().unwrap_or(e.defaults()[c.index()])
    }
    /// Whether phone notifications are held right now. Questions still come
    /// through when "urgent" is on.
    pub fn quiet(&self, e: Event, now: DateTime<Utc>) -> bool {
        let q = &self.0["quietHours"];
        if q["on"] != true {
            return false;
        }
        if e == Event::Question && q["urgent"].as_bool().unwrap_or(true) {
            return false;
        }
        let t = |k: &str, d: &str| NaiveTime::parse_from_str(q[k].as_str().unwrap_or(d), "%H:%M").unwrap_or_else(|_| NaiveTime::parse_from_str(d, "%H:%M").expect("default"));
        let (from, to) = (t("from", "22:00"), t("to", "07:00"));
        let local = (now + Days::minutes(self.offset_minutes() as i64)).time();
        if from <= to { local >= from && local < to } else { local >= from || local < to }
    }
    /// The person's time zone offset; fixed offsets only (as automations).
    pub fn offset_minutes(&self) -> i32 {
        self.0["timeZone"].as_str().and_then(crate::http::automations::tz_offset).unwrap_or(0)
    }
}

pub async fn prefs(db: &PgPool, user: Uuid) -> Result<Prefs> {
    let v: Option<Value> = sqlx::query_scalar("select value from user_preferences where user_id = $1 and key = 'settings'").bind(user).fetch_optional(db).await?;
    let v = v.unwrap_or_else(|| json!({}));
    // Their saved zone, whatever it is, for quiet hours and times.
    if let Some(tz) = v["timeZone"].as_str() {
        crate::http::automations::learn_zone(db, tz).await;
    }
    Ok(Prefs(v))
}

/// Turns one event's emails off, as Settings would (the unsubscribe link).
pub async fn email_off(db: &PgPool, user: Uuid, e: Event) -> Result<()> {
    sqlx::query(
        "insert into user_preferences (id, user_id, key, value) values ($1, $2, 'settings', jsonb_build_object('notifications', jsonb_build_object($3::text, jsonb_build_object('email', false))))
         on conflict (user_id, key) do update set updated_at = now(), value = user_preferences.value || jsonb_build_object('notifications',
           coalesce(user_preferences.value->'notifications', '{}'::jsonb) || jsonb_build_object($3::text, coalesce(user_preferences.value->'notifications'->$3::text, '{}'::jsonb) || '{\"email\": false}'::jsonb))",
    )
    .bind(Uuid::now_v7())
    .bind(user)
    .bind(e.key())
    .execute(db)
    .await?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Signed links
// ---------------------------------------------------------------------------

/// Seals a link's facts with the server's key (AES-GCM), for a query string.
pub fn seal(v: &Value) -> Result<String> {
    Ok(urlencoding::encode(&crate::tools::crypto::encrypt_token(&v.to_string())?).into_owned())
}

/// Opens a sealed link. Anything not sealed by this server, or past its
/// "exp", is refused.
pub fn open(token: &str) -> Option<Value> {
    if !crate::tools::crypto::looks_encrypted(token) {
        return None;
    }
    let v: Value = serde_json::from_str(&crate::tools::crypto::decrypt_token(token).ok()?).ok()?;
    if let Some(exp) = v["exp"].as_i64()
        && exp < Utc::now().timestamp()
    {
        return None;
    }
    Some(v)
}

/// A token's fingerprint, for links that work once.
pub fn fingerprint(token: &str) -> String {
    use sha2::Digest;
    let d = sha2::Sha256::digest(token.as_bytes());
    d.iter().map(|b| format!("{b:02x}")).collect()
}

fn api_base(state: &AppState) -> String {
    state.config.oauth_redirect_base.trim_end_matches('/').to_owned()
}
fn web_base(state: &AppState) -> String {
    state.config.web_origin.trim_end_matches('/').to_owned()
}

pub fn unsubscribe_link(state: &AppState, email: &str, e: Event) -> Result<String> {
    Ok(format!("{}/email/unsubscribe?t={}", api_base(state), seal(&json!({ "k": "unsub", "e": email.to_ascii_lowercase(), "c": e.key() }))?))
}

// ---------------------------------------------------------------------------
// The queue
// ---------------------------------------------------------------------------

/// A task became ready for review: tell whoever started it. A task that
/// comes back to review later is told again, but not within ten minutes.
pub async fn queue_review(db: &PgPool, conversation: Uuid) {
    let r = sqlx::query(
        "insert into notify_queue (id, kind, user_id, workspace_id, conversation_id, ref_id, send_after)
         select $1, 'review', c.user_id, c.workspace_id, c.id, c.id, now() from conversations c where c.id = $2 and c.repo is not null
         on conflict (kind, ref_id) do update set sent_at = null, outcome = null, send_after = now()
          where notify_queue.sent_at is not null and notify_queue.sent_at < now() - interval '10 minutes'",
    )
    .bind(Uuid::now_v7())
    .bind(conversation)
    .execute(db)
    .await;
    if let Err(e) = r {
        tracing::warn!(error = %e, "queueing a ready-for-review notice");
    }
}

/// How long a question waits before the person is emailed about it.
pub const ASK_WAIT: Duration = Duration::from_secs(120);

/// An agent asked its person something.
pub async fn queue_ask(db: &PgPool, question: Uuid, conversation: Uuid, user: Uuid, workspace: Option<Uuid>) {
    let r = sqlx::query(
        "insert into notify_queue (id, kind, user_id, workspace_id, conversation_id, ref_id, send_after)
         values ($1, 'ask', $2, $3, $4, $5, now() + make_interval(secs => $6)) on conflict (kind, ref_id) do nothing",
    )
    .bind(Uuid::now_v7())
    .bind(user)
    .bind(workspace)
    .bind(conversation)
    .bind(question)
    .bind(ASK_WAIT.as_secs_f64())
    .execute(db)
    .await;
    if let Err(e) = r {
        tracing::warn!(error = %e, "queueing a question notice");
    }
}

/// Sends what's due once; returns how many were handled.
pub async fn run_due(state: &AppState) -> Result<usize> {
    let rows = sqlx::query(
        "update notify_queue q set sent_at = now() from (select id from notify_queue where sent_at is null and send_after <= now() order by send_after limit 20 for update skip locked) d
          where q.id = d.id returning q.id, q.kind, q.user_id, q.ref_id",
    )
    .fetch_all(&state.db)
    .await?;
    for r in &rows {
        let id: Uuid = r.get("id");
        let kind: String = r.get("kind");
        let outcome = match kind.as_str() {
            "review" => review_notice(state, r.get("user_id"), r.get("ref_id")).await,
            "ask" => ask_notice(state, r.get("user_id"), r.get("ref_id")).await,
            _ => Ok("unknown".into()),
        };
        let outcome = outcome.unwrap_or_else(|e| format!("error: {e}"));
        sqlx::query("update notify_queue set outcome = $2 where id = $1").bind(id).bind(&outcome).execute(&state.db).await?;
    }
    Ok(rows.len())
}

async fn person(db: &PgPool, user: Uuid) -> Result<Option<(String, Prefs)>> {
    let email: Option<String> = sqlx::query_scalar("select email from users where id = $1").bind(user).fetch_optional(db).await?;
    match email {
        Some(e) => Ok(Some((e, prefs(db, user).await?))),
        None => Ok(None),
    }
}

/// What went out, for the queue row.
fn sent_words(email: bool, phone: usize) -> String {
    match (email, phone) {
        (true, 0) => "email".into(),
        (true, n) => format!("email+phone:{n}"),
        (false, 0) => "nothing (off)".into(),
        (false, n) => format!("phone:{n}"),
    }
}

/// Phone and desktop notifications to every browser the person turned on,
/// unless phone notifications are off for this event or held for quiet hours.
pub async fn push_to(state: &AppState, user: Uuid, p: &Prefs, e: Event, payload: Value) -> usize {
    if !p.wants(e, Channel::Phone) {
        return 0;
    }
    // Quiet hours hold it; one summary goes out when they end.
    if p.quiet(e, Utc::now()) {
        let title = payload["body"].as_str().or(payload["title"].as_str()).unwrap_or("").chars().take(140).collect::<String>();
        let _ = sqlx::query("insert into held_pushes (id, user_id, event, title) values ($1, $2, $3, $4)").bind(Uuid::now_v7()).bind(user).bind(e.key()).bind(&title).execute(&state.db).await;
        return 0;
    }
    send_push(state, user, e, &payload).await
}

/// Sends a push to every browser the person turned on.
async fn send_push(state: &AppState, user: Uuid, e: Event, payload: &Value) -> usize {
    let subs = match sqlx::query("select id, endpoint, p256dh, auth from push_subscriptions where user_id = $1 order by created_at desc limit 10").bind(user).fetch_all(&state.db).await {
        Ok(s) => s,
        Err(_) => return 0,
    };
    let urgency = if e == Event::Question { "high" } else { "normal" };
    let subject = web_base(state);
    let mut ok = 0;
    for s in subs {
        let id: Uuid = s.get("id");
        let res = push::send(&state.db, s.get::<String, _>("endpoint").as_str(), s.get::<String, _>("p256dh").as_str(), s.get::<String, _>("auth").as_str(), payload, urgency, &subject).await;
        let q = match res {
            Ok(push::Sent::Ok) => {
                ok += 1;
                "update push_subscriptions set last_ok_at = now(), failures = 0 where id = $1"
            }
            Ok(push::Sent::Gone) => "delete from push_subscriptions where id = $1",
            Ok(push::Sent::Failed(why)) => {
                tracing::warn!(%why, "web push failed");
                "update push_subscriptions set failures = failures + 1 where id = $1"
            }
            Err(e) => {
                tracing::warn!(error = %e, "web push failed");
                "update push_subscriptions set failures = failures + 1 where id = $1"
            }
        };
        let _ = sqlx::query(q).bind(id).execute(&state.db).await;
    }
    // A browser that failed 20 times in a row is gone for good.
    let _ = sqlx::query("delete from push_subscriptions where user_id = $1 and failures >= 20").bind(user).execute(&state.db).await;
    ok
}

const RELAY: [(&str, &str); 4] = [("planner", "Planned"), ("coder", "Wrote"), ("tester", "Tested"), ("reviewer", "Reviewed")];

async fn review_notice(state: &AppState, user: Uuid, conversation: Uuid) -> Result<String> {
    let Some((to, p)) = person(&state.db, user).await? else { return Ok("no person".into()) };
    let c = sqlx::query(
        "select c.title, c.repo, coalesce(c.work_branch, c.branch, '') as branch, c.diff_added, c.diff_removed, c.diff_files, c.changed_files, c.checks, c.review,
                c.summary, c.team_state, c.task_state, c.workspace_id, coalesce(w.name, '') as ws, coalesce(w.kind, 'personal') as ws_kind
           from conversations c left join workspaces w on w.id = c.workspace_id where c.id = $1",
    )
    .bind(conversation)
    .fetch_optional(&state.db)
    .await?;
    let Some(c) = c else { return Ok("gone".into()) };
    if c.get::<String, _>("task_state") != "ready_for_review" {
        return Ok("moved on".into());
    }
    let title: String = c.get("title");
    let web = web_base(state);
    let review_link = format!("{web}/review/{conversation}");
    let phone = push_to(state, user, &p, Event::Review, json!({ "title": "Ready for review", "body": title, "url": format!("/review/{conversation}"), "tag": format!("review-{conversation}") })).await;
    if !p.wants(Event::Review, Channel::Email) {
        return Ok(sent_words(false, phone));
    }
    let team: Value = c.get("team_state");
    let relay: Vec<(&str, &str)> = RELAY.iter().copied().filter(|(k, _)| team.get(*k).is_some()).collect();
    let files: Vec<(String, i64, i64)> = c
        .get::<Value, _>("changed_files")
        .as_array()
        .map(|a| a.iter().take(3).filter_map(|f| Some((f[0].as_str()?.to_owned(), f[1].as_i64().unwrap_or(0), f[2].as_i64().unwrap_or(0)))).collect())
        .unwrap_or_default();
    let checks: Option<Value> = c.get("checks");
    let tests = checks.as_ref().and_then(|k| match (k["passed"].as_i64(), k["failed"].as_i64()) {
        (Some(p), Some(0)) if p > 0 => Some(format!("{p} tests pass.")),
        (Some(p), Some(f)) if f > 0 => Some(format!("{p} tests pass, {f} fail.")),
        _ => None,
    });
    let review: Option<Value> = c.get("review");
    let note = review.as_ref().and_then(|r| r["attention"][0]["title"].as_str().map(str::to_owned));
    let summary: Vec<String> = c.get::<Value, _>("summary").as_array().map(|a| a.iter().filter_map(Value::as_str).take(3).map(str::to_owned).collect()).unwrap_or_default();
    let summary = if summary.is_empty() { review.as_ref().and_then(|r| r["summary"].as_str()).filter(|s| !s.is_empty()).map(|s| vec![s.to_owned()]).unwrap_or_default() } else { summary };
    let unsub = unsubscribe_link(state, &to, Event::Review)?;
    let settings = format!("{web}/settings?section=notifications");
    let repo: Option<String> = c.get("repo");
    let ws_name = if c.get::<String, _>("ws_kind") == "team" { c.get::<String, _>("ws") } else { String::new() };
    let branch: String = c.get("branch");
    let mail = notices::review(&notices::Review {
        to: &to,
        workspace: &ws_name,
        title: &title,
        repo: repo.as_deref().unwrap_or(""),
        branch: &branch,
        relay: &relay,
        summary: &summary,
        files: &files,
        total_files: c.get::<i32, _>("diff_files") as i64,
        added: c.get::<i32, _>("diff_added") as i64,
        removed: c.get::<i32, _>("diff_removed") as i64,
        tests,
        note,
        review_link: &review_link,
        task_link: &format!("{web}/chat/{conversation}"),
        links: Links { settings: &settings, unsubscribe: Some(&unsub) },
        workspace_id: c.get("workspace_id"),
    });
    state.mailer.send(&state.db, mail).await?;
    Ok(sent_words(true, phone))
}

/// The role a question's agent goes by.
fn agent_name(key: &str) -> &'static str {
    match key {
        "planner" => "Planner",
        "tester" => "Tester",
        "reviewer" => "Reviewer",
        "coder" => "Coder",
        _ => "agent",
    }
}

async fn ask_notice(state: &AppState, user: Uuid, question: Uuid) -> Result<String> {
    let q = sqlx::query(
        "select q.question, q.options, q.agent_key, q.answered_at, q.conversation_id, c.title, c.repo, c.workspace_id, coalesce(w.name, '') as ws, coalesce(w.kind, 'personal') as ws_kind,
                exists(select 1 from inbox_items i where i.question_id = q.id and (i.read_at is not null or i.state = 'done')) as seen
           from run_questions q join conversations c on c.id = q.conversation_id left join workspaces w on w.id = c.workspace_id where q.id = $1",
    )
    .bind(question)
    .fetch_optional(&state.db)
    .await?;
    let Some(q) = q else { return Ok("gone".into()) };
    if q.get::<Option<DateTime<Utc>>, _>("answered_at").is_some() {
        return Ok("answered".into());
    }
    if q.get::<bool, _>("seen") {
        return Ok("seen in the inbox".into());
    }
    let Some((to, p)) = person(&state.db, user).await? else { return Ok("no person".into()) };
    let conversation: Uuid = q.get("conversation_id");
    let text: String = q.get("question");
    let key: String = q.get::<Option<String>, _>("agent_key").unwrap_or_default();
    let name = agent_name(&key);
    let title: String = q.get("title");
    // One signed answer link per suggested answer, for the email and the
    // notification's buttons alike; whichever is used first answers.
    let api = api_base(state);
    let exp = (Utc::now() + Days::days(7)).timestamp();
    let options: Vec<String> = q.get::<Value, _>("options").as_array().map(|a| a.iter().filter_map(Value::as_str).take(3).map(str::to_owned).collect()).unwrap_or_default();
    let mut answers = Vec::new();
    for o in &options {
        let t = seal(&json!({ "k": "answer", "u": user, "q": question, "a": o, "exp": exp }))?;
        answers.push((o.clone(), format!("{api}/email/answer?t={t}")));
    }
    // Browsers show at most two buttons on a notification.
    let actions: Vec<Value> = answers.iter().take(2).enumerate().map(|(i, (l, _))| json!({ "action": format!("a{i}"), "title": l.chars().take(40).collect::<String>() })).collect();
    let links: serde_json::Map<String, Value> = answers.iter().take(2).enumerate().map(|(i, (_, u))| (format!("a{i}"), json!(u))).collect();
    let phone = push_to(
        state,
        user,
        &p,
        Event::Question,
        json!({
            "title": format!("The {name} needs you · {title}"), "body": text.chars().take(180).collect::<String>(),
            "url": format!("/chat/{conversation}"), "tag": format!("ask-{question}"), "actions": actions, "answers": links,
        }),
    )
    .await;
    if !p.wants(Event::Question, Channel::Email) {
        return Ok(sent_words(false, phone));
    }
    let web = web_base(state);
    let unsub = unsubscribe_link(state, &to, Event::Question)?;
    let settings = format!("{web}/settings?section=notifications");
    let repo: Option<String> = q.get("repo");
    let ws_name = if q.get::<String, _>("ws_kind") == "team" { q.get::<String, _>("ws") } else { String::new() };
    let mail = notices::ask(&notices::Ask {
        to: &to,
        workspace: &ws_name,
        agent: name,
        agent_key: &key,
        task: &title,
        repo: repo.as_deref(),
        question: &text,
        answers: &answers,
        task_link: &format!("{web}/chat/{conversation}"),
        links: Links { settings: &settings, unsubscribe: Some(&unsub) },
        workspace_id: q.get("workspace_id"),
    });
    state.mailer.send(&state.db, mail).await?;
    Ok(sent_words(true, phone))
}

// ---------------------------------------------------------------------------
// The Monday summary
// ---------------------------------------------------------------------------

/// The Monday that starts the local week of `now` at `offset` minutes, and
/// whether 08:00 local on it has passed.
pub fn monday_due(now: DateTime<Utc>, offset: i32) -> (chrono::NaiveDate, bool) {
    let local = (now + Days::minutes(offset as i64)).naive_utc();
    let monday = local.date() - Days::days(local.date().weekday().num_days_from_monday() as i64);
    let due = local.date().weekday() != Weekday::Mon || local.time() >= NaiveTime::from_hms_opt(8, 0, 0).expect("time");
    (monday, due)
}

/// Sends each team workspace's summary once a week, Monday 08:00 in its
/// creator's time zone, to its owners and admins and anyone who opted in.
pub async fn run_weekly(state: &AppState) -> Result<usize> {
    let now = Utc::now();
    let wss = sqlx::query(
        "select w.id, w.name, coalesce(p.value->>'timeZone', 'UTC') as tz from workspaces w left join user_preferences p on p.user_id = w.created_by and p.key = 'settings'
          where w.kind = 'team' and not exists (select 1 from weekly_sent s where s.workspace_id = w.id and s.week >= current_date - 6)",
    )
    .fetch_all(&state.db)
    .await?;
    let mut sent = 0;
    for w in wss {
        let ws: Uuid = w.get("id");
        let offset = crate::http::automations::tz_offset(&w.get::<String, _>("tz")).unwrap_or(0);
        let (monday, due) = monday_due(now, offset);
        // Only on the Monday itself, after 08:00.
        let local_today = (now + Days::minutes(offset as i64)).date_naive();
        if !due || local_today != monday {
            continue;
        }
        let inserted = sqlx::query("insert into weekly_sent (workspace_id, week) values ($1, $2) on conflict do nothing").bind(ws).bind(monday).execute(&state.db).await?.rows_affected();
        if inserted == 0 {
            continue;
        }
        let end = Utc.from_utc_datetime(&monday.and_hms_opt(0, 0, 0).expect("midnight")) - Days::minutes(offset as i64);
        let n = weekly_for(state, ws, &w.get::<String, _>("name"), end, monday - Days::days(7)).await?;
        sqlx::query("update weekly_sent set sent_to = $3 where workspace_id = $1 and week = $2").bind(ws).bind(monday).bind(n as i32).execute(&state.db).await?;
        sent += n;
    }
    Ok(sent)
}

/// One workspace's week ending at `end`; returns how many emails went out.
pub async fn weekly_for(state: &AppState, ws: Uuid, name: &str, end: DateTime<Utc>, week_of: chrono::NaiveDate) -> Result<usize> {
    let db = &state.db;
    let start = end - Days::days(7);
    let merged_days = sqlx::query("select extract(isodow from merged_at)::int as d, count(*) as n from conversations where workspace_id = $1 and merged_at >= $2 and merged_at < $3 group by 1")
        .bind(ws)
        .bind(start)
        .bind(end)
        .fetch_all(db)
        .await?;
    let mut days = [0i64; 7];
    for r in &merged_days {
        let d = (r.get::<i32, _>("d") - 1).clamp(0, 6) as usize;
        days[d] = r.get("n");
    }
    let merged: i64 = days.iter().sum();
    let median: Option<f64> = sqlx::query_scalar(
        "select percentile_cont(0.5) within group (order by extract(epoch from a.created_at - c.created_at)::float8 / 60)
           from audit_logs a join conversations c on c.id = a.subject_id
          where a.workspace_id = $1 and a.action = 'pr.opened' and a.created_at >= $2 and a.created_at < $3",
    )
    .bind(ws)
    .bind(start)
    .bind(end)
    .fetch_one(db)
    .await?;
    let hours: Option<f64> = sqlx::query_scalar(
        "select (sum(extract(epoch from coalesce(r.completed_at, now()) - r.started_at - make_interval(secs => r.paused_ms / 1000.0)) * r.hours_factor) / 3600)::float8 from runs r join conversations c on c.id = r.conversation_id
          where c.workspace_id = $1 and r.started_at >= date_trunc('month', $2::timestamptz)",
    )
    .bind(ws)
    .bind(end)
    .fetch_one(db)
    .await?;
    let groups: Vec<(String, i64)> = sqlx::query(
        "select coalesce(g.name, 'No group') as n, count(*) as k from conversations c left join groups g on g.id = c.group_id
          where c.workspace_id = $1 and c.merged_at >= $2 and c.merged_at < $3 group by 1 order by 2 desc limit 4",
    )
    .bind(ws)
    .bind(start)
    .bind(end)
    .fetch_all(db)
    .await?
    .iter()
    .map(|r| (r.get("n"), r.get("k")))
    .collect();
    let top: Option<(String, i64)> = sqlx::query(
        "select coalesce(u.display_name, u.email) as n, count(*) as k from audit_logs a join users u on u.id = a.user_id
          where a.workspace_id = $1 and a.action = 'pr.opened' and a.created_at >= $2 and a.created_at < $3 group by 1 order by 2 desc limit 1",
    )
    .bind(ws)
    .bind(start)
    .bind(end)
    .fetch_optional(db)
    .await?
    .map(|r| (r.get("n"), r.get("k")));
    let waiting = sqlx::query(
        "select count(*) as n, coalesce(extract(day from now() - min(state_changed_at))::int, 0) as d from conversations where workspace_id = $1 and task_state = 'ready_for_review'",
    )
    .bind(ws)
    .fetch_one(db)
    .await?;
    let waiting = (waiting.get::<i64, _>("n"), waiting.get::<i32, _>("d") as i64);
    // Owners and admins unless they turned it off; others only if they turned it on.
    let people = sqlx::query(
        "select u.id, u.email, m.role, p.value from workspace_members m join users u on u.id = m.user_id left join user_preferences p on p.user_id = u.id and p.key = 'settings'
          where m.workspace_id = $1 and m.status = 'active' and (m.role in ('owner', 'admin') or p.value->'notifications'->'weekly'->>'email' = 'true')",
    )
    .bind(ws)
    .fetch_all(db)
    .await?;
    let web = web_base(state);
    let week_words = week_of.format("%-d %B").to_string();
    let mut n = 0;
    for p in people {
        let prefs = Prefs(p.get::<Option<Value>, _>("value").unwrap_or_else(|| json!({})));
        if !prefs.wants(Event::Weekly, Channel::Email) {
            continue;
        }
        let to: String = p.get("email");
        let role: String = p.get("role");
        let unsub = unsubscribe_link(state, &to, Event::Weekly)?;
        let settings = format!("{web}/settings?section=notifications");
        let why = match role.as_str() {
            "owner" => format!("You get this every Monday as an Owner of {name}."),
            "admin" => format!("You get this every Monday as an Admin of {name}."),
            _ => format!("You asked for the weekly summary of {name}."),
        };
        let mail = notices::weekly(&notices::Weekly {
            to: &to,
            workspace: name,
            week_of: &week_words,
            merged,
            median_minutes: median.map(|m| m.round() as i64),
            hours: (hours.unwrap_or(0.0).round() as i64, None),
            days,
            groups: &groups,
            top_reviewer: top.clone(),
            waiting,
            analytics_link: &format!("{web}/analytics"),
            inbox_link: &format!("{web}/inbox"),
            links: Links { settings: &settings, unsubscribe: Some(&unsub) },
            why: &why,
            workspace_id: Some(ws),
        });
        state.mailer.send(db, mail).await?;
        n += 1;
    }
    Ok(n)
}

// ---------------------------------------------------------------------------
// Budget alerts (called by hour metering)
// ---------------------------------------------------------------------------

/// Tells the workspace's owners and admins once when a group passes 80% of
/// its monthly hours, and once more at 100%. Hour metering (policies and
/// billing) calls this after each
/// run with the group's hours so far this month; it costs one insert that
/// does nothing when no line was crossed. Returns whether an alert went out.
pub async fn budget_alert(state: &AppState, ws: Uuid, group: Uuid, used_hours: i64, cap_hours: i64) -> Result<bool> {
    if cap_hours <= 0 {
        return Ok(false);
    }
    let pct = used_hours * 100 / cap_hours;
    let threshold = if pct >= 100 {
        100
    } else if pct >= 80 {
        80
    } else {
        return Ok(false);
    };
    let now = Utc::now();
    let month = now.date_naive().with_day(1).expect("first");
    let inserted = sqlx::query("insert into budget_alerts_sent (workspace_id, group_id, month, threshold) values ($1, $2, $3, $4) on conflict do nothing")
        .bind(ws)
        .bind(group)
        .bind(month)
        .bind(threshold as i32)
        .execute(&state.db)
        .await?
        .rows_affected();
    if inserted == 0 {
        return Ok(false);
    }
    let g = sqlx::query("select g.name, w.name as ws from groups g join workspaces w on w.id = g.workspace_id where g.id = $1 and g.workspace_id = $2")
        .bind(group)
        .bind(ws)
        .fetch_optional(&state.db)
        .await?;
    let Some(g) = g else { return Ok(false) };
    let (gname, wname): (String, String) = (g.get("name"), g.get("ws"));
    let top = sqlx::query(
        "select c.repo, (sum(extract(epoch from coalesce(r.completed_at, now()) - r.started_at - make_interval(secs => r.paused_ms / 1000.0)) * r.hours_factor) / 3600)::float8 as h from runs r join conversations c on c.id = r.conversation_id
          where c.workspace_id = $1 and c.group_id = $2 and r.started_at >= date_trunc('month', now()) and c.repo is not null group by 1 order by 2 desc limit 1",
    )
    .bind(ws)
    .bind(group)
    .fetch_optional(&state.db)
    .await?;
    let runs_out = runs_out_on(month, now.day(), used_hours, cap_hours);
    let mut details: Vec<(&str, String)> = Vec::new();
    if let Some(t) = &top {
        let repo: String = t.get("repo");
        let h: f64 = t.get::<Option<f64>, _>("h").unwrap_or(0.0);
        details.push(("Top repository", format!("{} · {} h", repo.rsplit('/').next().unwrap_or(&repo), h.round() as i64)));
    }
    details.push(("If it reaches 100%", "New tasks wait for an admin".into()));
    let people = sqlx::query(
        "select u.id, u.email, p.value from workspace_members m join users u on u.id = m.user_id left join user_preferences p on p.user_id = u.id and p.key = 'settings'
          where m.workspace_id = $1 and m.status = 'active' and m.role in ('owner', 'admin')",
    )
    .bind(ws)
    .fetch_all(&state.db)
    .await?;
    let web = web_base(state);
    let month_name = now.format("%B").to_string();
    for p in people {
        let prefs = Prefs(p.get::<Option<Value>, _>("value").unwrap_or_else(|| json!({})));
        let user: Uuid = p.get("id");
        push_to(
            state,
            user,
            &prefs,
            Event::Limit,
            json!({ "title": format!("{gname} has used {pct}% of its hours"), "body": format!("{used_hours} of {cap_hours} hours for {month_name}."), "url": "/admin/billing", "tag": format!("budget-{group}-{threshold}") }),
        )
        .await;
        if !prefs.wants(Event::Limit, Channel::Email) {
            continue;
        }
        let to: String = p.get("email");
        let unsub = unsubscribe_link(state, &to, Event::Limit)?;
        let settings = format!("{web}/settings?section=notifications");
        let mail = notices::budget(&notices::Budget {
            to: &to,
            workspace: &wname,
            group: &gname,
            month: &month_name,
            used: used_hours,
            cap: cap_hours,
            runs_out: runs_out.as_deref(),
            details: &details,
            billing_link: &format!("{web}/admin/billing"),
            links: Links { settings: &settings, unsubscribe: Some(&unsub) },
            workspace_id: Some(ws),
        });
        state.mailer.send(&state.db, mail).await?;
    }
    Ok(true)
}

/// "27 Dec": the day this month's pace reaches the cap, if it does before
/// the month ends.
#[allow(dead_code)]
pub fn runs_out_on(month: chrono::NaiveDate, today: u32, used: i64, cap: i64) -> Option<String> {
    if used <= 0 || used >= cap {
        return None;
    }
    let next = if month.month() == 12 { chrono::NaiveDate::from_ymd_opt(month.year() + 1, 1, 1) } else { chrono::NaiveDate::from_ymd_opt(month.year(), month.month() + 1, 1) };
    let days_in_month = next.map(|n| (n - month).num_days()).unwrap_or(30) as f64;
    let per_day = used as f64 / (today as f64).max(1.0);
    let d = today as f64 + (cap - used) as f64 / per_day;
    (d <= days_in_month).then(|| (month + Days::days(d.ceil() as i64 - 1)).format("%-d %b").to_string())
}

/// Quiet hours ended: what was held goes out as one notification.
async fn release_held(state: &AppState) -> Result<usize> {
    let users: Vec<Uuid> = sqlx::query_scalar("select distinct user_id from held_pushes limit 200").fetch_all(&state.db).await?;
    let mut sent = 0;
    for u in users {
        let p = prefs(&state.db, u).await?;
        // Still quiet (asked with an event quiet hours always hold).
        if p.quiet(Event::Review, Utc::now()) {
            continue;
        }
        let rows = sqlx::query("delete from held_pushes where user_id = $1 returning event, title").bind(u).fetch_all(&state.db).await?;
        if rows.is_empty() {
            continue;
        }
        let n = rows.len();
        let first: String = rows[0].get("title");
        let body = if n == 1 { first } else { format!("{first} and {} more while it was quiet", n - 1) };
        sent += send_push(state, u, Event::Review, &json!({ "title": format!("{n} {} while it was quiet", if n == 1 { "update" } else { "updates" }), "body": body, "url": "/inbox", "tag": "quiet-summary" })).await;
    }
    Ok(sent)
}

/// The notice worker: the queue every 10 seconds, the Monday summary every
/// 10 minutes.
pub fn spawn(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(10));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut n: u64 = 0;
        loop {
            tick.tick().await;
            if let Err(e) = run_due(&state).await {
                tracing::warn!(error = %e, "notices");
            }
            if n % 60 == 0
                && let Err(e) = run_weekly(&state).await
            {
                tracing::warn!(error = %e, "weekly summary");
            }
            if n % 6 == 0
                && let Err(e) = release_held(&state).await
            {
                tracing::warn!(error = %e, "quiet hours summary");
            }
            n += 1;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_match_settings_and_saved_choices_win() {
        let p = Prefs(json!({}));
        assert!(p.wants(Event::Review, Channel::Email) && p.wants(Event::Question, Channel::Phone));
        assert!(!p.wants(Event::Checks, Channel::Email) && !p.wants(Event::Weekly, Channel::Phone));
        let p = Prefs(json!({ "notifications": { "review": { "email": false } } }));
        assert!(!p.wants(Event::Review, Channel::Email) && p.wants(Event::Review, Channel::Phone));
    }

    #[test]
    fn quiet_hours_hold_all_but_urgent_questions() {
        let p = Prefs(json!({ "timeZone": "Asia/Kolkata", "quietHours": { "on": true, "from": "22:00", "to": "07:00", "urgent": true } }));
        // 17:30 UTC is 23:00 in Kolkata.
        let late = Utc.with_ymd_and_hms(2026, 12, 26, 17, 30, 0).unwrap();
        let noon = Utc.with_ymd_and_hms(2026, 12, 26, 6, 30, 0).unwrap();
        assert!(p.quiet(Event::Review, late));
        assert!(!p.quiet(Event::Question, late));
        assert!(!p.quiet(Event::Review, noon));
        let strict = Prefs(json!({ "quietHours": { "on": true, "from": "01:00", "to": "05:00", "urgent": false } }));
        assert!(strict.quiet(Event::Question, Utc.with_ymd_and_hms(2026, 12, 26, 2, 0, 0).unwrap()));
    }

    #[test]
    fn mondays_start_at_eight_local_and_budgets_project_the_pace() {
        // Monday 28 Dec 2026, 02:00 UTC = 07:30 in Kolkata: not yet.
        let early = Utc.with_ymd_and_hms(2026, 12, 28, 2, 0, 0).unwrap();
        assert_eq!(monday_due(early, 330), (chrono::NaiveDate::from_ymd_opt(2026, 12, 28).unwrap(), false));
        assert!(monday_due(Utc.with_ymd_and_hms(2026, 12, 28, 3, 0, 0).unwrap(), 330).1);
        // 2,496 of 3,120 hours on the 21st: about 119 a day, so the 27th.
        let dec = chrono::NaiveDate::from_ymd_opt(2026, 12, 1).unwrap();
        assert_eq!(runs_out_on(dec, 21, 2496, 3120).as_deref(), Some("27 Dec"));
        assert_eq!(runs_out_on(dec, 5, 100, 3120), None);
    }

    #[test]
    fn sealed_links_open_only_when_ours_and_fresh() {
        let t = seal(&json!({ "k": "unsub", "e": "a@b.example", "c": "weekly" })).unwrap();
        let raw = urlencoding::decode(&t).unwrap();
        assert_eq!(open(&raw).unwrap()["c"], "weekly");
        // A plain value would "decrypt" to itself; it must be refused.
        assert!(open(r#"{"k":"unsub","e":"victim@b.example","c":"weekly"}"#).is_none());
        let old = seal(&json!({ "k": "answer", "exp": 1 })).unwrap();
        assert!(open(&urlencoding::decode(&old).unwrap()).is_none());
    }
}

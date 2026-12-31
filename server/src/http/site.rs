//! What the public site publishes from the Console: the blog, the open jobs,
//! and the applications that come in for them. Everyone reads `/site/…`;
//! only platform admins write, under `/platform/site/…`.

use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, header},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{Row, postgres::PgRow};
use uuid::Uuid;

use super::{
    audit::{self, Audit},
    console::admin,
    error::{AppError, AppResult},
};
use crate::{email::templates, state::AppState};

const TOPICS: [&str; 4] = ["engineering", "product", "field", "company"];
const COVERS: [&str; 11] = ["review", "team", "net", "task", "restore", "phone", "choice", "flaky", "button", "week", "api"];
const BODY: usize = 200_000;
const PAGE: i64 = 30;

fn bad<T>(m: impl Into<String>) -> AppResult<T> {
    Err(AppError::BadRequest(m.into()))
}

fn web(state: &AppState) -> &str {
    state.config.web_origin.trim_end_matches('/')
}

/// The same for everyone, so a proxy may keep it for a moment.
fn public(v: Value) -> Response {
    ([(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=30"))], Json(v)).into_response()
}

/// A title as an address: "What's new?" is `whats-new`.
fn slug_of(s: &str) -> String {
    let plain: String = s.to_lowercase().chars().filter(|c| !matches!(c, '\'' | '’')).map(|c| if c.is_ascii_alphanumeric() { c } else { ' ' }).collect();
    let mut out = String::new();
    for w in plain.split_whitespace() {
        if out.len() + w.len() > 78 {
            break;
        }
        if !out.is_empty() {
            out.push('-');
        }
        out.push_str(w);
    }
    out
}

/// How long it takes to read, at 220 words a minute.
fn minutes(body: &str) -> i32 {
    i32::try_from(body.split_whitespace().count().div_ceil(220)).unwrap_or(i32::MAX).max(1)
}

// ---------------------------------------------------------------------------
// The blog
// ---------------------------------------------------------------------------

fn post_row(r: &PgRow) -> sqlx::Result<Value> {
    Ok(json!({
        "slug": r.try_get::<String, _>("slug")?, "title": r.try_get::<String, _>("title")?, "topic": r.try_get::<String, _>("topic")?,
        "summary": r.try_get::<String, _>("summary")?, "dek": r.try_get::<String, _>("dek")?, "cover": r.try_get::<String, _>("cover")?,
        "motif": r.try_get::<Option<Value>, _>("motif")?, "minutes": r.try_get::<i32, _>("minutes")?, "inCode": r.try_get::<bool, _>("in_code")?,
        "state": r.try_get::<String, _>("state")?, "publishAt": r.try_get::<Option<DateTime<Utc>>, _>("publish_at")?,
    }))
}

/// GET /site/posts: what is out by now, or announced; newest first, and those still being written last.
async fn posts(State(state): State<AppState>) -> AppResult<Response> {
    let rows = sqlx::query("select * from site_posts where (state = 'soon' or (state = 'live' and publish_at <= now())) order by (state = 'soon'), publish_at desc, created_at desc limit 300").fetch_all(&state.db).await?;
    Ok(public(json!({ "posts": rows.iter().map(post_row).collect::<Result<Vec<_>, _>>()? })))
}

/// GET /site/posts/{slug}
async fn post_by_slug(State(state): State<AppState>, Path(slug): Path<String>) -> AppResult<Response> {
    let r = sqlx::query("select * from site_posts where slug = $1 and (state = 'soon' or (state = 'live' and publish_at <= now()))").bind(&slug).fetch_optional(&state.db).await?;
    let Some(r) = r else { return Err(AppError::NotFound("no such post".into())) };
    let mut v = post_row(&r)?;
    if v["state"] == "live" {
        v["body"] = json!(r.try_get::<String, _>("body")?);
    }
    Ok(public(v))
}

/// GET /platform/site/posts
async fn all_posts(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    admin(&state, &headers).await?;
    let rows = sqlx::query("select * from site_posts order by (state = 'live'), updated_at desc, publish_at desc limit 500").fetch_all(&state.db).await?;
    let readers: i64 = sqlx::query_scalar("select count(*) from subscriptions where list = 'blog' and confirmed_at is not null and unsubscribed_at is null").fetch_one(&state.db).await?;
    Ok(Json(json!({ "posts": rows.iter().map(own_row).collect::<Result<Vec<_>, _>>()?, "readers": readers })))
}

fn own_row(r: &PgRow) -> sqlx::Result<Value> {
    let mut v = post_row(r)?;
    v["id"] = json!(r.try_get::<Uuid, _>("id")?);
    v["words"] = json!(r.try_get::<String, _>("body")?.split_whitespace().count());
    v["mail"] = json!(r.try_get::<bool, _>("mail")?);
    v["mailedAt"] = json!(r.try_get::<Option<DateTime<Utc>>, _>("mailed_at")?);
    v["updatedAt"] = json!(r.try_get::<DateTime<Utc>, _>("updated_at")?);
    Ok(v)
}

/// GET /platform/site/posts/{id}
async fn one_post(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    admin(&state, &headers).await?;
    let Some(r) = sqlx::query("select * from site_posts where id = $1").bind(id).fetch_optional(&state.db).await? else {
        return Err(AppError::NotFound("no such post".into()));
    };
    let mut v = own_row(&r)?;
    v["body"] = json!(r.try_get::<String, _>("body")?);
    Ok(Json(v))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewPost {
    title: String,
}

/// POST /platform/site/posts: a draft with a title, to write on.
async fn add_post(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<NewPost>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let title = b.title.trim();
    if title.is_empty() || title.chars().count() > 160 {
        return bad("Give the post a title of up to 160 characters.");
    }
    let first = Some(slug_of(title)).filter(|s| !s.is_empty()).unwrap_or_else(|| "post".into());
    let id = Uuid::now_v7();
    for n in 1..50 {
        let slug = if n == 1 { first.clone() } else { format!("{first}-{n}") };
        let done = sqlx::query("insert into site_posts (id, slug, title, topic, created_by) values ($1, $2, $3, 'product', $4) on conflict (slug) do nothing").bind(id).bind(&slug).bind(title).bind(me).execute(&state.db).await?;
        if done.rows_affected() == 1 {
            audit::write(&state.db, Audit::person(me, "platform.post_created").target("post", id, Some(title)).req(&headers)).await?;
            return Ok(Json(json!({ "id": id })));
        }
    }
    bad("There are many posts with this title already. Choose another.")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PostBody {
    slug: String,
    title: String,
    topic: String,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    dek: String,
    cover: String,
    #[serde(default)]
    motif: Option<Value>,
    #[serde(default)]
    body: String,
    state: String,
    /// When it goes out. None: now.
    #[serde(default)]
    publish_at: Option<DateTime<Utc>>,
    #[serde(default)]
    mail: bool,
    /// What the editor began from, so two people don't overwrite each other.
    #[serde(default)]
    since: Option<DateTime<Utc>>,
}

/// PUT /platform/site/posts/{id}: everything about it, its state too.
async fn set_post(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<PostBody>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let Some(was) = sqlx::query("select slug, state, publish_at, in_code, mailed_at, updated_at from site_posts where id = $1").bind(id).fetch_optional(&state.db).await? else {
        return Err(AppError::NotFound("no such post".into()));
    };
    let (old_slug, old_state, in_code): (String, String, bool) = (was.try_get("slug")?, was.try_get("state")?, was.try_get("in_code")?);
    let old_at: Option<DateTime<Utc>> = was.try_get("publish_at")?;
    let updated: DateTime<Utc> = was.try_get("updated_at")?;
    if b.since.is_some_and(|s| s != updated) {
        return Err(AppError::Conflict("Someone changed this post while you were writing. Copy your text, then reload.".into()));
    }
    let title = b.title.trim();
    let slug = b.slug.trim();
    if title.is_empty() || title.chars().count() > 160 {
        return bad("Give the post a title of up to 160 characters.");
    }
    if slug.is_empty() || slug.len() > 80 || slug != slug_of(slug) {
        return bad("The address is made of small letters, numbers and dashes.");
    }
    if !TOPICS.contains(&b.topic.as_str()) || !COVERS.contains(&b.cover.as_str()) {
        return bad("Choose a topic and a cover from the list.");
    }
    if b.summary.chars().count() > 400 || b.dek.chars().count() > 600 || b.body.len() > BODY {
        return bad("That is too long.");
    }
    if b.motif.as_ref().is_some_and(|m| m.to_string().len() > 1_000) {
        return bad("Keep the words on the cover short.");
    }
    if !matches!(b.state.as_str(), "draft" | "soon" | "live") {
        return bad("A post is a draft, announced, or live.");
    }
    if b.state != "draft" && b.summary.trim().is_empty() {
        return bad("Write a summary first: the blog's list shows it.");
    }
    let now = Utc::now();
    // It has been out: links to it exist.
    let was_out = old_state == "live" && old_at.is_some_and(|t| t <= now);
    if was_out && slug != old_slug {
        return bad("This post is out, so its address stays: people may have linked to it.");
    }
    let at = if b.state == "live" {
        if b.body.trim().is_empty() && !in_code {
            return bad("There is no text yet.");
        }
        // One that is out keeps its day, unless another is chosen.
        Some(b.publish_at.or(old_at.filter(|_| was_out)).unwrap_or(now))
    } else {
        None
    };
    let long = if in_code { None } else { Some(minutes(&b.body)) };
    let row = sqlx::query(
        "update site_posts set slug = $2, title = $3, topic = $4, summary = $5, dek = $6, cover = $7, motif = $8, body = $9, state = $10, publish_at = $11, mail = $12, minutes = coalesce($13, minutes), updated_at = now()
          where id = $1 and updated_at = $14 returning updated_at",
    )
    .bind(id).bind(slug).bind(title).bind(&b.topic).bind(b.summary.trim()).bind(b.dek.trim()).bind(&b.cover).bind(&b.motif).bind(&b.body).bind(&b.state).bind(at).bind(b.mail && b.state == "live").bind(long).bind(updated)
    .fetch_optional(&state.db)
    .await;
    let row = match row {
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => return Err(AppError::Conflict("Another post has this address.".into())),
        r => r?,
    };
    let Some(row) = row else { return Err(AppError::Conflict("Someone changed this post while you were writing. Copy your text, then reload.".into())) };
    let what = match (old_state.as_str(), b.state.as_str()) {
        (a, s) if a == s => "platform.post_changed",
        (_, "live") => "platform.post_published",
        ("live", _) => "platform.post_taken_down",
        _ => "platform.post_changed",
    };
    audit::write(&state.db, Audit::person(me, what).target("post", id, Some(title)).after(json!({ "state": b.state, "publishAt": at })).req(&headers)).await?;
    if at.is_some_and(|t| t <= now) {
        mail_soon(&state);
    }
    Ok(Json(json!({ "updatedAt": row.try_get::<DateTime<Utc>, _>("updated_at")?, "publishAt": at })))
}

/// DELETE /platform/site/posts/{id}: a draft only; what is out is taken down first.
async fn drop_post(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let title: Option<String> = sqlx::query_scalar("delete from site_posts where id = $1 and state = 'draft' and not in_code returning title").bind(id).fetch_optional(&state.db).await?;
    let Some(title) = title else { return bad("Only a draft can be deleted. Take the post down first.") };
    audit::write(&state.db, Audit::person(me, "platform.post_deleted").target("post", id, Some(&title)).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

fn mail_soon(state: &AppState) {
    let state = state.clone();
    tokio::spawn(async move {
        if let Err(err) = mail_posts(&state).await {
            tracing::warn!("a new post could not be mailed: {err:#}");
        }
    });
}

/// Mails the posts that are out and wanted a mail. Each is taken once, so
/// two servers never mail the same one.
pub async fn mail_posts(state: &AppState) -> anyhow::Result<usize> {
    let mut sent = 0;
    while let Some(r) = sqlx::query(
        "update site_posts set mailed_at = now() where id = (select id from site_posts where mail and mailed_at is null and state = 'live' and publish_at <= now() order by publish_at limit 1 for update skip locked) returning slug, title, summary, topic",
    )
    .fetch_optional(&state.db)
    .await?
    {
        let (slug, title, summary, topic): (String, String, String, String) = (r.try_get("slug")?, r.try_get("title")?, r.try_get("summary")?, r.try_get("topic")?);
        sent += super::subscribe::send(state, "blog", Some(&topic), &title, &summary, &format!("{}/blog/{slug}", web(state))).await?;
    }
    Ok(sent)
}

/// A post that was given a time goes out by itself; its mail does too.
pub fn spawn_jobs(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        loop {
            tick.tick().await;
            if let Err(err) = mail_posts(&state).await {
                tracing::warn!("new posts could not be mailed: {err:#}");
            }
        }
    });
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

fn job_row(r: &PgRow) -> sqlx::Result<Value> {
    Ok(json!({
        "id": r.try_get::<String, _>("id")?, "title": r.try_get::<String, _>("title")?, "team": r.try_get::<String, _>("team")?,
        "loc": r.try_get::<String, _>("place")?, "type": r.try_get::<String, _>("kind")?, "about": r.try_get::<String, _>("about")?,
        "do": r.try_get::<Vec<String>, _>("duties")?, "bring": r.try_get::<Vec<String>, _>("bring")?, "nice": r.try_get::<Vec<String>, _>("nice")?,
    }))
}

/// GET /site/jobs: the open ones.
async fn jobs(State(state): State<AppState>) -> AppResult<Response> {
    let rows = sqlx::query("select * from site_jobs where open order by sort, created_at").fetch_all(&state.db).await?;
    Ok(public(json!({ "jobs": rows.iter().map(job_row).collect::<Result<Vec<_>, _>>()? })))
}

/// GET /platform/site/jobs
async fn all_jobs(State(state): State<AppState>, headers: HeaderMap) -> AppResult<Json<Value>> {
    admin(&state, &headers).await?;
    let rows = sqlx::query("select j.*, (select count(*) from job_applications a where a.role = j.id) as applied, (select count(*) from job_applications a where a.role = j.id and a.status = 'new') as waiting from site_jobs j order by j.open desc, j.sort, j.created_at").fetch_all(&state.db).await?;
    let list = rows.iter().map(|r| {
        let mut v = job_row(r)?;
        v["open"] = json!(r.try_get::<bool, _>("open")?);
        v["applied"] = json!(r.try_get::<i64, _>("applied")?);
        v["waiting"] = json!(r.try_get::<i64, _>("waiting")?);
        Ok(v)
    });
    Ok(Json(json!({ "jobs": list.collect::<Result<Vec<_>, sqlx::Error>>()? })))
}

#[derive(Deserialize)]
struct JobBody {
    title: String,
    team: String,
    loc: String,
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    about: String,
    #[serde(default, rename = "do")]
    duties: Vec<String>,
    #[serde(default)]
    bring: Vec<String>,
    #[serde(default)]
    nice: Vec<String>,
    #[serde(default)]
    open: bool,
}

impl JobBody {
    fn checked(mut self) -> AppResult<Self> {
        for t in [&mut self.title, &mut self.team, &mut self.loc, &mut self.kind, &mut self.about] {
            *t = t.trim().to_owned();
        }
        for l in [&mut self.duties, &mut self.bring, &mut self.nice] {
            *l = l.iter().map(|x| x.trim().to_owned()).filter(|x| !x.is_empty()).collect();
        }
        if [&self.title, &self.team, &self.loc, &self.kind].iter().any(|t| t.is_empty() || t.chars().count() > 120) {
            return bad("A job needs a title, a team, a place and a type, each up to 120 characters.");
        }
        if self.about.chars().count() > 4_000 || [&self.duties, &self.bring, &self.nice].iter().any(|l| l.len() > 20 || l.iter().any(|x| x.chars().count() > 400)) {
            return bad("That is too long.");
        }
        if self.open && (self.about.is_empty() || self.duties.is_empty()) {
            return bad("Say what the job is about and what they will do before you open it.");
        }
        Ok(self)
    }
}

/// POST /platform/site/jobs
async fn add_job(State(state): State<AppState>, headers: HeaderMap, Json(b): Json<JobBody>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let b = b.checked()?;
    let first = Some(slug_of(&b.title)).filter(|s| !s.is_empty() && s != "general").unwrap_or_else(|| "job".into());
    for n in 1..50 {
        let id = if n == 1 { first.clone() } else { format!("{first}-{n}") };
        // An address from a job of before would mix up their applications.
        let done = sqlx::query("insert into site_jobs (id, title, team, place, kind, about, duties, bring, nice, open) select $1, $2, $3, $4, $5, $6, $7, $8, $9, $10 where not exists (select 1 from job_applications where role = $1) on conflict (id) do nothing")
            .bind(&id).bind(&b.title).bind(&b.team).bind(&b.loc).bind(&b.kind).bind(&b.about).bind(&b.duties).bind(&b.bring).bind(&b.nice).bind(b.open)
            .execute(&state.db).await?;
        if done.rows_affected() == 1 {
            audit::write(&state.db, Audit::person(me, "platform.job_created").after(json!({ "job": id, "title": b.title, "open": b.open })).req(&headers)).await?;
            return Ok(Json(json!({ "id": id })));
        }
    }
    bad("There are many jobs with this title already. Choose another.")
}

/// PUT /platform/site/jobs/{id}
async fn set_job(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<String>, Json(b): Json<JobBody>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let b = b.checked()?;
    let done = sqlx::query("update site_jobs set title = $2, team = $3, place = $4, kind = $5, about = $6, duties = $7, bring = $8, nice = $9, open = $10, updated_at = now() where id = $1")
        .bind(&id).bind(&b.title).bind(&b.team).bind(&b.loc).bind(&b.kind).bind(&b.about).bind(&b.duties).bind(&b.bring).bind(&b.nice).bind(b.open)
        .execute(&state.db).await?;
    if done.rows_affected() == 0 {
        return Err(AppError::NotFound("no such job".into()));
    }
    audit::write(&state.db, Audit::person(me, "platform.job_changed").after(json!({ "job": id, "title": b.title, "open": b.open })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// DELETE /platform/site/jobs/{id}: closed ones; their applications stay.
async fn drop_job(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let title: Option<String> = sqlx::query_scalar("delete from site_jobs where id = $1 and not open returning title").bind(&id).fetch_optional(&state.db).await?;
    let Some(title) = title else { return bad("Close the job before you delete it.") };
    audit::write(&state.db, Audit::person(me, "platform.job_deleted").after(json!({ "job": id, "title": title })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------------------
// Applications
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct Which {
    #[serde(default)]
    status: String,
    #[serde(default)]
    page: i64,
}

/// GET /platform/site/applications?status=&page=
async fn applications(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<Which>) -> AppResult<Json<Value>> {
    admin(&state, &headers).await?;
    let rows = sqlx::query(
        "select a.id, a.name, a.email, a.role, a.link, a.note, a.keep, a.status, a.answer, a.answered_at, a.created_at, j.title, u.email as by, count(*) over () as total
           from job_applications a left join site_jobs j on j.id = a.role left join users u on u.id = a.answered_by
          where $1 = '' or a.status = $1 order by a.created_at desc limit $2 offset $3",
    )
    .bind(&q.status).bind(PAGE).bind(q.page.clamp(0, 10_000) * PAGE)
    .fetch_all(&state.db).await?;
    let counts: Vec<(String, i64)> = sqlx::query_as("select status, count(*) from job_applications group by status").fetch_all(&state.db).await?;
    let list = rows.iter().map(|r| {
        let role: String = r.try_get("role")?;
        Ok(json!({
            "id": r.try_get::<Uuid, _>("id")?, "name": r.try_get::<String, _>("name")?, "email": r.try_get::<String, _>("email")?,
            "job": r.try_get::<Option<String>, _>("title")?.unwrap_or_else(|| if role == "general" { "General application".into() } else { role }),
            "link": r.try_get::<Option<String>, _>("link")?, "note": r.try_get::<String, _>("note")?, "keep": r.try_get::<bool, _>("keep")?,
            "status": r.try_get::<String, _>("status")?, "answer": r.try_get::<Option<String>, _>("answer")?,
            "answeredAt": r.try_get::<Option<DateTime<Utc>>, _>("answered_at")?, "answeredBy": r.try_get::<Option<String>, _>("by")?,
            "at": r.try_get::<DateTime<Utc>, _>("created_at")?,
        }))
    });
    Ok(Json(json!({
        "applications": list.collect::<Result<Vec<_>, sqlx::Error>>()?,
        "total": rows.first().map(|r| r.try_get::<i64, _>("total")).transpose()?.unwrap_or(0),
        "size": PAGE,
        "counts": counts.into_iter().map(|(k, n)| (k, json!(n))).collect::<serde_json::Map<_, _>>(),
        // Whoever gets an answer can write back only when there is an address for it.
        "inbox": super::forms::inbox("hiring"),
    })))
}

#[derive(Deserialize)]
struct Status {
    status: String,
}

/// PUT /platform/site/applications/{id}: where it stands.
async fn set_application(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<Status>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    if !matches!(b.status.as_str(), "new" | "talking" | "answered" | "closed") {
        return bad("no such status");
    }
    let done = sqlx::query("update job_applications set status = $2 where id = $1").bind(id).bind(&b.status).execute(&state.db).await?;
    if done.rows_affected() == 0 {
        return Err(AppError::NotFound("no such application".into()));
    }
    audit::write(&state.db, Audit::person(me, "platform.application_moved").target("application", id, None).after(json!({ "status": b.status })).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct Answer {
    text: String,
    #[serde(default)]
    close: bool,
}

/// POST /platform/site/applications/{id}/answer: mails the person.
async fn answer(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(b): Json<Answer>) -> AppResult<Json<Value>> {
    let me = admin(&state, &headers).await?;
    let text = b.text.trim();
    if text.chars().count() < 10 || text.chars().count() > 8_000 {
        return bad("Write an answer of 10 to 8,000 characters.");
    }
    let to: Option<String> = sqlx::query_scalar("select email from job_applications where id = $1").bind(id).fetch_optional(&state.db).await?;
    let Some(to) = to else { return Err(AppError::NotFound("no such application".into())) };
    let mut lines: Vec<String> = text.split("\n\n").map(|p| p.trim().to_owned()).filter(|p| !p.is_empty()).collect();
    if let Some(back) = super::forms::inbox("hiring") {
        lines.push(format!("To answer, write to {back}."));
    }
    let mail = templates::simple("application_answer", &to, "About your application".into(), &lines, ("See open roles", &format!("{}/careers", web(&state))), None);
    state.mailer.send(&state.db, mail).await.map_err(|e| AppError::Internal(e.to_string()))?;
    sqlx::query("update job_applications set status = $2, answer = $3, answered_at = now(), answered_by = $4 where id = $1")
        .bind(id).bind(if b.close { "closed" } else { "answered" }).bind(text).bind(me)
        .execute(&state.db).await?;
    audit::write(&state.db, Audit::person(me, "platform.application_answered").target("application", id, None).req(&headers)).await?;
    Ok(Json(json!({ "ok": true })))
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/site/posts", get(posts))
        .route("/site/posts/{slug}", get(post_by_slug))
        .route("/site/jobs", get(jobs))
        .route("/platform/site/posts", get(all_posts).post(add_post))
        .route("/platform/site/posts/{id}", get(one_post).put(set_post).delete(drop_post))
        .route("/platform/site/jobs", get(all_jobs).post(add_job))
        .route("/platform/site/jobs/{id}", put(set_job).delete(drop_job))
        .route("/platform/site/applications", get(applications))
        .route("/platform/site/applications/{id}", put(set_application))
        .route("/platform/site/applications/{id}/answer", post(answer))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_title_becomes_an_address() {
        assert_eq!(slug_of("What’s new in 0.7?"), "whats-new-in-0-7");
        assert_eq!(slug_of("  नमस्ते  "), "");
        assert!(slug_of(&"long words ".repeat(30)).len() <= 80);
        assert_eq!(minutes(""), 1);
        assert_eq!(minutes(&"word ".repeat(441)), 3);
    }
}

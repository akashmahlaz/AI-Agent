//! The repositories someone can work on, kept so the picker opens at once.
//!
//! GitHub gives them a hundred at a time. The first answer says how many there
//! are and the rest are asked for together. The list is then kept: for a
//! minute as it is, and for a day as something to show while a newer one is
//! being read.

use std::{
    sync::{Arc, LazyLock},
    time::{Duration, Instant},
};

use axum::http::{StatusCode, header};
use dashmap::DashMap;
use futures::{StreamExt, TryStreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use super::github_app::{self, API, http};
use crate::{
    http::error::{AppError, AppResult},
    state::AppState,
};

const FRESH: Duration = Duration::from_secs(60);
const KEEP: Duration = Duration::from_secs(24 * 3600);
/// People whose list is kept, and how long a list can get.
const PEOPLE: usize = 300;
const PAGES: usize = 30;
const PAGE: usize = 100;
/// Requests to GitHub at once for one list.
const TOGETHER: usize = 6;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Repo {
    pub full_name: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub private: bool,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub fork: bool,
    pub default_branch: Option<String>,
    pub updated_at: Option<String>,
    pub pushed_at: Option<String>,
    pub language: Option<String>,
    pub description: Option<String>,
    #[serde(default)]
    pub stargazers_count: u32,
    /// Issues and pull requests that are open.
    #[serde(default)]
    pub open_issues_count: u32,
    pub permissions: Option<May>,
}

/// What the account may do there.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct May {
    #[serde(default)]
    pub push: bool,
}

#[derive(Debug, Default)]
pub struct Listing {
    /// The ones pushed to last come first.
    pub repos: Vec<Repo>,
    /// "all" or "selected": what the person chose on GitHub's install page.
    pub selection: Option<String>,
    /// Read as the person, so it holds only what they can open themselves.
    pub personal: bool,
}

struct Kept {
    at: Instant,
    list: Arc<Listing>,
}

static KEPT: LazyLock<DashMap<Uuid, Kept>> = LazyLock::new(DashMap::new);
/// Being read now, so ten open tabs ask GitHub once.
static READING: LazyLock<DashMap<Uuid, Arc<tokio::sync::Mutex<()>>>> = LazyLock::new(DashMap::new);

/// The person's list may have changed: the next look reads it again.
pub fn forget(user: Uuid) {
    KEPT.remove(&user);
}

fn kept(user: Uuid, within: Duration) -> Option<Arc<Listing>> {
    KEPT.get(&user).filter(|k| k.at.elapsed() < within).map(|k| k.list.clone())
}

/// A repository's default branch, when the person's list already says it.
pub fn default_branch(user: Uuid, repo: &str) -> Option<String> {
    kept(user, KEEP)?.repos.iter().find(|r| r.full_name.eq_ignore_ascii_case(repo)).and_then(|r| r.default_branch.clone())
}

/// The list, and whether a newer one is on its way.
pub async fn of(state: &AppState, user: Uuid, now: bool) -> AppResult<(Arc<Listing>, bool)> {
    if !now {
        if let Some(list) = kept(user, FRESH) {
            return Ok((list, false));
        }
        if let Some(list) = kept(user, KEEP) {
            let state = state.clone();
            tokio::spawn(async move {
                if let Err(e) = read(&state, user, false).await {
                    tracing::debug!("could not read a person's repositories again: {e}");
                }
            });
            return Ok((list, true));
        }
    }
    Ok((read(state, user, now).await?, false))
}

async fn read(state: &AppState, user: Uuid, now: bool) -> AppResult<Arc<Listing>> {
    let lock = READING.entry(user).or_default().clone();
    let asked = Instant::now();
    let _one = lock.lock().await;
    // Somebody else read it while this waited.
    if let Some(k) = KEPT.get(&user).filter(|k| k.at > asked || (!now && k.at.elapsed() < FRESH)) {
        return Ok(k.list.clone());
    }
    let got = fetch(state, user).await;
    READING.remove(&user);
    let list = match got {
        Ok(l) => Arc::new(l),
        Err(e) => {
            // GitHub said no to this person: what was kept isn't theirs to see.
            if !matches!(e, AppError::ServiceUnavailable(_)) {
                forget(user);
            }
            return Err(e);
        }
    };
    if KEPT.len() >= PEOPLE && !KEPT.contains_key(&user) {
        let oldest = KEPT.iter().min_by_key(|k| k.at).map(|k| *k.key());
        if let Some(o) = oldest {
            KEPT.remove(&o);
        }
    }
    KEPT.insert(user, Kept { at: Instant::now(), list: list.clone() });
    Ok(list)
}

/// What every linked account gives, read side by side. One that fails leaves
/// the others; only when none answers is it an error.
async fn fetch(state: &AppState, user: Uuid) -> AppResult<Listing> {
    let accounts = github_app::linked(&state.db, user).await?;
    if accounts.is_empty() {
        return match github_app::token_for_user(state, user).await? {
            Some(token) => pages(&API.to_string(), "/user/repos?sort=pushed", &token).await.map(|l| Listing { personal: true, ..l }),
            None => Ok(Listing::default()),
        };
    }
    let lists = futures::future::join_all(accounts.iter().map(|a| async move {
        // As the person: an organisation's installation can hold repositories
        // that they can't open. Who linked before their token was kept gets
        // the installation's.
        match github_app::user_token_in(&state.db, user, Some(&a.login)).await? {
            Some((_, token)) => pages(&API.to_string(), &format!("/user/installations/{}/repositories", a.id), &token).await.map(|l| Listing { personal: true, ..l }),
            None => {
                let Some(token) = github_app::token_for_account_in(&state.db, user, Some(&a.login)).await? else { return Ok(Listing::default()) };
                pages(&API.to_string(), "/installation/repositories", &token).await
            }
        }
    }))
    .await;
    together(lists)
}

/// Several accounts' lists as one.
fn together(lists: Vec<AppResult<Listing>>) -> AppResult<Listing> {
    let mut all = Listing { personal: true, ..Listing::default() };
    let (mut any, mut failed) = (false, None);
    for l in lists {
        match l {
            Ok(l) => {
                any = true;
                all.repos.extend(l.repos);
                all.personal &= l.personal;
                // "all" only when it is so everywhere.
                if all.selection.as_deref() != Some("selected") {
                    all.selection = l.selection;
                }
            }
            Err(e) => {
                tracing::warn!(error = %e, "could not read one GitHub account's repositories");
                failed = Some(e);
            }
        }
    }
    if let (false, Some(e)) = (any, failed) {
        return Err(e);
    }
    tidy(&mut all.repos);
    Ok(all)
}

fn tidy(repos: &mut Vec<Repo>) {
    repos.sort_by(|a, b| a.archived.cmp(&b.archived).then_with(|| b.pushed_at.cmp(&a.pushed_at)));
    // A push between two pages can move one from the next page to this one.
    let mut seen = std::collections::HashSet::new();
    repos.retain(|r| seen.insert(r.full_name.clone()));
}

/// Every page of a list of repositories: the first, then the others together.
async fn pages(api: &str, path: &str, token: &str) -> AppResult<Listing> {
    let first = page(api, path, token, 1).await?;
    let total = first.get("total_count").and_then(Value::as_u64).map(|n| (n as usize).div_ceil(PAGE).min(PAGES));
    let selection = first.get("repository_selection").and_then(Value::as_str).map(str::to_owned);
    let mut repos = rows(first);
    let mut next = 2;
    // Without a count, a few pages at a time until one isn't full.
    while repos.len() == (next - 1) * PAGE && next <= total.unwrap_or(PAGES) {
        let to = total.unwrap_or((next + TOGETHER - 1).min(PAGES));
        let more: Vec<Vec<Repo>> = futures::stream::iter(next..=to).map(|n| async move { page(api, path, token, n).await.map(rows) }).buffered(TOGETHER).try_collect().await?;
        repos.extend(more.into_iter().flatten());
        next = to + 1;
    }
    tidy(&mut repos);
    Ok(Listing { repos, selection, personal: false })
}

fn rows(v: Value) -> Vec<Repo> {
    let list = match v {
        Value::Object(mut o) => o.remove("repositories").unwrap_or_default(),
        v => v,
    };
    match list {
        Value::Array(a) => a.into_iter().filter_map(|r| serde_json::from_value(r).ok()).collect(),
        _ => vec![],
    }
}

async fn page(api: &str, path: &str, token: &str, n: usize) -> AppResult<Value> {
    let and = if path.contains('?') { '&' } else { '?' };
    get(&format!("{api}{path}{and}per_page={PAGE}&page={n}"), token).await
}

async fn get(url: &str, token: &str) -> AppResult<Value> {
    let bad = |e: reqwest::Error| AppError::ServiceUnavailable(format!("GitHub didn't answer: {}", e.without_url()));
    let r = http().get(url).header(header::ACCEPT, "application/vnd.github+json").header("X-GitHub-Api-Version", "2022-11-28").bearer_auth(token).send().await.map_err(bad)?;
    match r.status() {
        s if s.is_success() => r.json().await.map_err(bad),
        // Too many requests also comes as a 403.
        StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS if r.headers().get("x-ratelimit-remaining").is_some_and(|v| v == "0") || r.headers().contains_key(header::RETRY_AFTER) => {
            Err(AppError::ServiceUnavailable("GitHub is limiting how often we ask. Try again in a few minutes.".into()))
        }
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN | StatusCode::NOT_FOUND => Err(AppError::Forbidden("GitHub doesn't let your account see this any more. Connect GitHub again.".into())),
        s => Err(AppError::ServiceUnavailable(format!("GitHub answered {s}"))),
    }
}

/// Whether the person can open `repo` with their own GitHub account. The app
/// may reach more of an organisation than they do.
pub async fn may_open(state: &AppState, user: Uuid, repo: &str) -> AppResult<bool> {
    if kept(user, KEEP).is_some_and(|l| l.personal && l.repos.iter().any(|r| r.full_name.eq_ignore_ascii_case(repo))) {
        return Ok(true);
    }
    // No app, or linked before their token was kept: as it was.
    let Some((_, token)) = github_app::user_token_in(&state.db, user, Some(repo)).await? else { return Ok(true) };
    match get(&format!("{API}/repos/{repo}"), &token).await {
        Err(AppError::Forbidden(_)) => Ok(false),
        // GitHub is down or busy: the work itself will say so.
        _ => Ok(true),
    }
}

/// A repository's branches, its default one first.
pub async fn branches(state: &AppState, user: Uuid, repo: &str) -> AppResult<Value> {
    let Some(token) = github_app::token_for_repo(state, user, repo).await? else {
        return Err(AppError::BadRequest("GitHub is not connected".into()));
    };
    let known = default_branch(user, repo);
    let (default, names) = branch_names(&API.to_string(), repo, &token, known).await?;
    Ok(serde_json::json!({ "default": default, "branches": names }))
}

async fn branch_names(api: &str, repo: &str, token: &str, known: Option<String>) -> AppResult<(String, Vec<String>)> {
    let path = format!("/repos/{repo}/branches");
    let default = async {
        match known {
            Some(d) => Ok(d),
            None => get(&format!("{api}/repos/{repo}"), token).await.map(|v| v["default_branch"].as_str().unwrap_or("main").to_owned()),
        }
    };
    let named = |v: Value| -> Vec<String> { v.as_array().into_iter().flatten().filter_map(|b| b["name"].as_str().map(str::to_owned)).collect() };
    let (default, first) = tokio::try_join!(default, page(api, &path, token, 1))?;
    let mut names = named(first);
    if names.len() == PAGE {
        let path = &path;
        let more: Vec<Vec<String>> = futures::stream::iter(2..=10).map(|n| async move { page(api, path, token, n).await.map(named) }).buffered(TOGETHER).try_collect().await?;
        names.extend(more.into_iter().flatten());
    }
    names.retain(|n| *n != default);
    names.insert(0, default.clone());
    Ok((default, names))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Json, Router, extract::Query, routing::get as on};
    use serde_json::json;
    use std::{
        collections::HashMap,
        sync::atomic::{AtomicUsize, Ordering},
    };

    /// A GitHub with 950 repositories that takes a tenth of a second to answer.
    async fn github(asked: Arc<AtomicUsize>, counted: bool) -> String {
        let list = move |Query(q): Query<HashMap<String, String>>| {
            let asked = asked.clone();
            async move {
                asked.fetch_add(1, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(100)).await;
                let n: usize = q["page"].parse().unwrap();
                let rows: Vec<Value> = ((n - 1) * 100..(n * 100).min(950))
                    .map(|i| json!({ "full_name": format!("kirana/r{i}"), "name": format!("r{i}"), "private": i % 2 == 0, "archived": i == 949, "default_branch": "main", "pushed_at": format!("2026-01-01T00:{:02}:{:02}Z", i / 60, i % 60), "owner": { "login": "kirana" } }))
                    .collect();
                Json(if counted { json!({ "total_count": 950, "repository_selection": "all", "repositories": rows }) } else { json!(rows) })
            }
        };
        let branches = |Query(q): Query<HashMap<String, String>>| async move {
            let n: usize = q["page"].parse().unwrap();
            Json(((n - 1) * 100..(n * 100).min(130)).map(|i| json!({ "name": if i == 129 { "trunk".into() } else { format!("b{i}") } })).collect::<Vec<_>>())
        };
        let app = Router::new()
            .route("/list", on(list))
            .route("/gone", on(|| async { StatusCode::NOT_FOUND }))
            .route("/repos/kirana/web/branches", on(branches))
            .route("/repos/kirana/web", on(|| async { Json(json!({ "default_branch": "trunk" })) }));
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = format!("http://{}", l.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        at
    }

    #[tokio::test]
    async fn every_page_comes_and_the_last_pushed_is_first() {
        for counted in [true, false] {
            let asked = Arc::new(AtomicUsize::new(0));
            let at = github(asked.clone(), counted).await;
            let began = Instant::now();
            let l = pages(&at, "/list", "t").await.unwrap();
            assert_eq!(l.repos.len(), 950);
            assert_eq!(l.repos[0].full_name, "kirana/r948");
            // Nobody can push to an archived one: it goes last.
            assert_eq!(l.repos[949].full_name, "kirana/r949");
            // One after the other would take a second.
            assert!(began.elapsed() < Duration::from_millis(800), "{:?}", began.elapsed());
            if counted {
                assert_eq!((asked.load(Ordering::SeqCst), l.selection.as_deref()), (10, Some("all")));
            }
        }
    }

    #[tokio::test]
    async fn a_refusal_is_told_from_a_bad_day() {
        let at = github(Default::default(), true).await;
        assert!(matches!(pages(&at, "/gone", "t").await, Err(AppError::Forbidden(_))));
        assert!(matches!(pages("http://127.0.0.1:9", "/list", "t").await, Err(AppError::ServiceUnavailable(_))));
    }

    #[tokio::test]
    async fn the_default_branch_is_first_also_from_a_later_page() {
        let at = github(Default::default(), true).await;
        let (d, names) = branch_names(&at, "kirana/web", "t", None).await.unwrap();
        assert_eq!((d.as_str(), names.len(), names[0].as_str()), ("trunk", 130, "trunk"));
        assert_eq!(names.iter().filter(|n| *n == "trunk").count(), 1);
    }

    #[test]
    fn several_accounts_make_one_list() {
        let list = |names: &[(&str, &str)], sel: &str| Listing {
            repos: names.iter().map(|(n, at)| serde_json::from_value(json!({ "full_name": n, "pushed_at": at })).unwrap()).collect(),
            selection: Some(sel.into()),
            personal: true,
        };
        let down = || Err(AppError::ServiceUnavailable("down".into()));
        let l = together(vec![Ok(list(&[("asha/a", "2026-01-01")], "selected")), down(), Ok(list(&[("kirana/b", "2026-02-01"), ("asha/a", "2026-01-01")], "all"))]).unwrap();
        assert_eq!(l.repos.iter().map(|r| r.full_name.as_str()).collect::<Vec<_>>(), ["kirana/b", "asha/a"]);
        assert_eq!(l.selection.as_deref(), Some("selected"));
        assert!(together(vec![down(), down()]).is_err());
    }
}

//! A person's own domain on a published project. They set the records shown
//! to them where they bought it; it goes live once those are seen.
//!
//! On lovecode's hosting a TXT record with a random token proves whose the
//! domain is, so nobody can take a name that merely points here. Vercel does
//! its own proof and certificates. Netlify and AWS have their own page for it.

use anyhow::{Context, Result, bail};
use reqwest::Method;
use serde_json::{Value, json};
use sqlx::{PgPool, Row, postgres::PgRow};
use uuid::Uuid;

use super::{Fail, ask, base, http, key, label, ours, there, vercel};
use crate::http::projects;

const MOST: i64 = 10;

/// "https://Chai.com/" → "chai.com", or why it can't be one.
pub fn clean(given: &str) -> Result<String> {
    let s = given.trim();
    let s = s.split_once("://").map_or(s, |(_, r)| r);
    let s = s.split(['/', '?', '#', ':']).next().unwrap_or_default().trim_end_matches('.');
    const BAD: &str = "Write the domain like chai.com or shop.chai.com.";
    let Ok(url::Host::Domain(d)) = url::Host::parse(s) else { bail!(BAD) };
    let fine = d.len() <= 253 && d.contains('.') && d.split('.').all(|l| (1..=63).contains(&l.len()) && !l.starts_with('-') && !l.ends_with('-') && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'));
    let end = d.rsplit('.').next().unwrap_or_default();
    if !fine || end.bytes().all(|b| b.is_ascii_digit()) || matches!(end, "localhost" | "local" | "internal" | "test" | "invalid" | "onion") {
        bail!(BAD);
    }
    if ours::place().is_some_and(|p| d == p.domain || d.ends_with(&format!(".{}", p.domain))) {
        bail!("That is one of our addresses. Use a domain you own.");
    }
    Ok(d)
}

/// Whether nothing comes before the name people buy: chai.com, chai.co.in.
/// Those can't have a CNAME record.
fn root(d: &str) -> bool {
    let l: Vec<&str> = d.split('.').collect();
    l.len() == 2 || (l.len() == 3 && l[2].len() == 2 && matches!(l[1], "com" | "co" | "org" | "net" | "gov" | "ac" | "edu" | "gen" | "firm" | "ind" | "or" | "ne"))
}

fn shown(r: &PgRow) -> Value {
    json!({
        "name": r.get::<String, _>("name"), "host": label(r.get("host")), "state": r.get::<String, _>("state"), "records": r.get::<Value, _>("records"),
        "problem": r.get::<Option<String>, _>("problem"), "checkedAt": r.get::<Option<chrono::DateTime<chrono::Utc>>, _>("checked_at"),
    })
}

/// The host whose site gets the domain: where it went live last.
pub async fn host_of(db: &PgPool, project: Uuid) -> sqlx::Result<Option<String>> {
    Ok(place_of(db, project).await?.map(|p| p.0))
}

/// The same, with the account there.
async fn place_of(db: &PgPool, project: Uuid) -> sqlx::Result<Option<(String, Option<Uuid>)>> {
    sqlx::query_as("select host, account from deploys where project_id = $1 and state = 'live' order by created_at desc limit 1").bind(project).fetch_optional(db).await
}

/// Why no domain can be connected to it now; None: one can.
pub async fn why_not(db: &PgPool, project: Uuid) -> Result<Option<String>> {
    Ok(match host_of(db, project).await?.as_deref() {
        None => Some("Publish the app first. Then you can connect your own domain.".into()),
        Some("vercel") => None,
        Some("lovecode") if ours::place().is_some_and(|p| !p.local) || !base("dns").starts_with("https://") => None,
        Some("lovecode") => Some("This server runs on a local machine, so a domain can’t lead to it. It works once lovecode has a web address.".into()),
        Some(h) => Some(format!("This site is on {}. Add the domain in the site’s settings there.", label(h))),
    })
}

pub async fn add(db: &PgPool, project: &projects::Ref, user: Uuid, given: &str) -> Result<Value> {
    let name = clean(given)?;
    if let Some(no) = why_not(db, project.id).await? {
        bail!(no);
    }
    let (host, account) = place_of(db, project.id).await?.context("Publish the app first.")?;
    let n: i64 = sqlx::query_scalar("select count(*) from project_domains where project_id = $1 and name <> $2").bind(project.id).bind(&name).fetch_one(db).await?;
    if n >= MOST {
        bail!("A project has at most {MOST} domains.");
    }
    let token = format!("lovecode-{}", Uuid::new_v4().simple());
    let records = if host == "vercel" {
        vercel_records(db, project.workspace, project.id, account, &name, true).await.map_err(|f| anyhow::anyhow!(f.why))?.1
    } else {
        let address: String = sqlx::query_scalar("select address from sites where project_id = $1").bind(project.id).fetch_one(db).await?;
        let place = ours::place().context("This server hosts no sites.")?;
        let to = format!("{address}.{}", place.domain);
        let point = match &place.ip {
            Some(ip) if root(&name) => json!({ "type": "A", "name": name, "value": ip }),
            _ => json!({ "type": if root(&name) { "ALIAS" } else { "CNAME" }, "name": name, "value": to }),
        };
        json!([point, { "type": "TXT", "name": format!("_lovecode.{name}"), "value": token }])
    };
    sqlx::query(
        "insert into project_domains (id, workspace_id, project_id, host, name, token, records, created_by, account) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         on conflict (project_id, name) do update set checked_at = null, problem = null,
           host = excluded.host, account = excluded.account, records = case when project_domains.host = excluded.host and excluded.host = 'lovecode' then project_domains.records else excluded.records end,
           state = case when project_domains.host = excluded.host and project_domains.account is not distinct from excluded.account then project_domains.state else 'waiting' end",
    )
    .bind(Uuid::now_v7())
    .bind(project.workspace)
    .bind(project.id)
    .bind(&host)
    .bind(&name)
    .bind(token)
    .bind(records)
    .bind(user)
    .bind(account)
    .execute(db)
    .await?;
    one(db, project.id, &name).await
}

/// One domain, looked at again.
pub async fn one(db: &PgPool, project: Uuid, name: &str) -> Result<Value> {
    let id: Uuid = sqlx::query_scalar("select id from project_domains where project_id = $1 and name = $2").bind(project).bind(name).fetch_optional(db).await?.context("This project has no such domain.")?;
    check(db, id).await?;
    Ok(shown(&sqlx::query("select * from project_domains where id = $1").bind(id).fetch_one(db).await?))
}

/// The project's domains; ones that aren't live yet are looked at again.
pub async fn list(db: &PgPool, project: Uuid) -> Result<Vec<Value>> {
    let waiting: Vec<Uuid> = sqlx::query_scalar("select id from project_domains where project_id = $1 and state = 'waiting'").bind(project).fetch_all(db).await?;
    futures::future::join_all(waiting.into_iter().map(|id| check(db, id))).await.into_iter().collect::<Result<Vec<_>>>()?;
    Ok(sqlx::query("select * from project_domains where project_id = $1 order by created_at").bind(project).fetch_all(db).await?.iter().map(shown).collect())
}

/// Someone opened a name that isn't live: maybe its records are there now.
pub async fn arrived(db: &PgPool, name: &str) -> Result<bool> {
    let waiting: Vec<Uuid> = sqlx::query_scalar("select id from project_domains where name = $1 and host = 'lovecode' and state = 'waiting' order by created_at desc limit 5").bind(name).fetch_all(db).await?;
    for id in waiting {
        check(db, id).await?;
    }
    Ok(sqlx::query_scalar("select exists(select 1 from project_domains where name = $1 and host = 'lovecode' and state = 'live')").bind(name).fetch_one(db).await?)
}

/// Looks whether a domain's records are set. Not again within some seconds,
/// whoever asks.
async fn check(db: &PgPool, id: Uuid) -> Result<()> {
    let r = sqlx::query("update project_domains set checked_at = now() where id = $1 and (checked_at is null or checked_at < now() - interval '8 seconds') returning *").bind(id).fetch_optional(db).await?;
    let Some(r) = r else { return Ok(()) };
    let (project, name, host): (Uuid, String, String) = (r.get("project_id"), r.get("name"), r.get("host"));
    let looked = if host == "vercel" {
        vercel_records(db, r.get("workspace_id"), project, r.get("account"), &name, false).await
    } else {
        ours_ready(db, project, &name, r.get("token")).await.map(|problem| (problem, r.get("records")))
    };
    let (problem, records) = match looked {
        Ok(x) => x,
        Err(f) => (Some(f.why), r.get("records")),
    };
    let mut tx = db.begin().await?;
    if problem.is_none() && host == "lovecode" {
        // Proven now, so whoever had it before doesn't any more.
        sqlx::query("update project_domains set state = 'waiting' where name = $1 and host = 'lovecode' and state = 'live' and id <> $2").bind(&name).bind(id).execute(&mut *tx).await?;
    }
    sqlx::query("update project_domains set state = $2, problem = $3, records = $4 where id = $1")
        .bind(id)
        .bind(if problem.is_none() { "live" } else { "waiting" })
        .bind(&problem)
        .bind(records)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    if problem.is_none() {
        refresh(db, project).await?;
    }
    Ok(())
}

/// What a name's records say, asked over HTTPS so no old answer is kept here.
async fn dns(name: &str, kind: &str) -> Result<Vec<String>, Fail> {
    let v = ask(http().get(base("dns")).header("accept", "application/dns-json").query(&[("name", name), ("type", kind)]), "DNS").await?;
    let want = if kind == "TXT" { 16 } else { 1 };
    Ok(v["Answer"].as_array().into_iter().flatten().filter(|a| a["type"] == want).filter_map(|a| a["data"].as_str()).map(|d| d.replace(['"', ' '], "")).collect())
}

/// None once the domain is proven and leads here, else what is missing.
async fn ours_ready(db: &PgPool, project: Uuid, name: &str, token: String) -> Result<Option<String>, Fail> {
    let address: String = sqlx::query_scalar("select address from sites where project_id = $1").bind(project).fetch_one(db).await?;
    let place = ours::place().ok_or("This server hosts no sites.")?;
    let (proof, target) = (format!("_lovecode.{name}"), format!("{address}.{}", place.domain));
    let (txt, here, ours) = tokio::join!(dns(&proof, "TXT"), dns(name, "A"), dns(&target, "A"));
    let (txt, here, mut ours) = (txt?, here?, ours?);
    ours.extend(place.ip.clone());
    let leads = here.iter().any(|a| ours.contains(a));
    Ok(match (txt.contains(&token), leads) {
        (true, true) => None,
        (false, true) => Some("The TXT record isn’t there yet.".into()),
        (true, false) if here.is_empty() => Some("The domain doesn’t lead anywhere yet.".into()),
        (true, false) => Some("The domain leads somewhere else. Remove its other A records, and turn off a proxy like Cloudflare’s for it.".into()),
        (false, false) => Some("The records aren’t there yet. New ones can take up to an hour to show.".into()),
    })
}

/// Vercel's side: whether it is live there, and the records it wants.
async fn vercel_records(db: &PgPool, workspace: Uuid, project: Uuid, account: Option<Uuid>, name: &str, add: bool) -> Result<(Option<String>, Value), Fail> {
    let key = key(db, workspace, "vercel", account).await?;
    let remote = there(db, project, "vercel", account).await?.unwrap_or(Value::Null);
    let id = urlencoding::encode(remote["projectId"].as_str().ok_or("Publish it on Vercel first.")?).into_owned();
    let at = format!("/v9/projects/{id}/domains/{name}");
    if add {
        match ask(vercel::call(&key, Method::POST, &format!("/v10/projects/{id}/domains")).await?.json(&json!({ "name": name })), "Vercel").await {
            Ok(_) => {}
            Err(f) => {
                // Already on this project is fine; on another one isn't.
                let here = match vercel::call(&key, Method::GET, &at).await {
                    Ok(r) => ask(r, "Vercel").await.is_ok(),
                    Err(_) => false,
                };
                if !here {
                    return Err(f);
                }
            }
        }
    } else if let Ok(r) = vercel::call(&key, Method::POST, &format!("{at}/verify")).await {
        // Refused until the record is there; the answer below says which.
        let _ = ask(r, "Vercel").await;
    }
    let d = ask(vercel::call(&key, Method::GET, &at).await?, "Vercel").await?;
    let c = ask(vercel::call(&key, Method::GET, &format!("/v6/domains/{name}/config")).await?, "Vercel").await?;
    let best = |k: &str| c[k].as_array().and_then(|a| a.iter().min_by_key(|r| r["rank"].as_u64().unwrap_or(u64::MAX))).map(|r| r["value"].clone());
    let mut records = Vec::new();
    match if root(name) { best("recommendedIPv4").and_then(|v| v[0].as_str().map(str::to_owned)).map(|v| ("A", v)) } else { best("recommendedCNAME").and_then(|v| v.as_str().map(str::to_owned)).map(|v| ("CNAME", v)) } {
        Some((t, v)) => records.push(json!({ "type": t, "name": name, "value": v })),
        None if root(name) => records.push(json!({ "type": "A", "name": name, "value": "76.76.21.21" })),
        None => records.push(json!({ "type": "CNAME", "name": name, "value": "cname.vercel-dns.com" })),
    }
    for v in d["verification"].as_array().into_iter().flatten() {
        records.push(json!({ "type": v["type"], "name": v["domain"], "value": v["value"] }));
    }
    let problem = match (d["verified"] == true, c["misconfigured"] == false) {
        (true, true) => None,
        (false, _) => Some("Vercel is waiting for the TXT record that proves the domain is yours.".to_owned()),
        (true, false) => Some("The records aren’t there yet. New ones can take up to an hour to show.".to_owned()),
    };
    Ok((problem, json!(records)))
}

pub async fn remove(db: &PgPool, project: &projects::Ref, name: &str) -> Result<()> {
    let (host, account): (String, Option<Uuid>) = sqlx::query_as("select host, account from project_domains where project_id = $1 and name = $2").bind(project.id).bind(name).fetch_optional(db).await?.context("This project has no such domain.")?;
    if host == "vercel" {
        let remote = there(db, project.id, "vercel", account).await?;
        if let (Ok(k), Some(id)) = (key(db, project.workspace, "vercel", account).await, remote.as_ref().and_then(|r| r["projectId"].as_str())) {
            let req = match vercel::call(&k, Method::DELETE, &format!("/v9/projects/{}/domains/{name}", urlencoding::encode(id))).await {
                Ok(r) => r,
                Err(f) => bail!(f.why),
            };
            match ask(req, "Vercel").await {
                Err(f) if !f.missing() => bail!(f.why),
                _ => {}
            }
        }
    }
    sqlx::query("delete from project_domains where project_id = $1 and name = $2").bind(project.id).bind(name).execute(db).await?;
    refresh(db, project.id).await?;
    Ok(())
}

/// The address people see for a site on a host: the project's own domain
/// there when it has one.
pub async fn front(db: &PgPool, project: Uuid, host: &str, account: Option<Uuid>, url: &str) -> sqlx::Result<String> {
    let own: Option<String> = sqlx::query_scalar("select name from project_domains where project_id = $1 and host = $2 and (account is null or account = $3) and state = 'live' order by created_at limit 1").bind(project).bind(host).bind(account).fetch_optional(db).await?;
    Ok(own.map_or_else(|| url.to_owned(), |n| format!("https://{n}")))
}

/// A domain or an address changed: so may where the project is live.
pub async fn refresh(db: &PgPool, project: Uuid) -> sqlx::Result<()> {
    let last = sqlx::query("select host, account, url from deploys where project_id = $1 and state = 'live' and url is not null order by created_at desc limit 1").bind(project).fetch_optional(db).await?;
    let Some(r) = last else { return Ok(()) };
    let host: String = r.get("host");
    let url = front(db, project, &host, r.get("account"), r.get("url")).await?;
    // Not over a newer site that GitHub told of.
    sqlx::query("update projects set site_url = $2 where id = $1 and site_host = $3").bind(project).bind(url).bind(label(&host)).execute(db).await?;
    Ok(())
}

// ---------- the agent's tool ----------

pub fn tool_definition() -> Value {
    json!({ "type": "function", "function": {
        "name": "site_domain",
        "description": "Connect the person's own domain (chai.com) to this task's published site, see whether it works yet, or remove it. Works for sites on lovecode's hosting and on Vercel. `connect` gives the DNS records: tell the person to set exactly those where they bought the domain, in a small table; you can't set them. It goes live by itself once they are there. Only for a domain the person named.",
        "parameters": {
            "type": "object",
            "properties": {
                "action": { "type": "string", "enum": ["connect", "status", "remove"] },
                "domain": { "type": "string", "description": "Like chai.com or shop.chai.com. Not needed for status." }
            },
            "required": ["action"]
        }
    } })
}

pub async fn tool(ctx: &super::AgentContext, input: &Value) -> Result<Value> {
    let Some(task) = ctx.conversation_id else { bail!("There is no task here.") };
    let project = projects::of_task(&ctx.db, task).await?.context("This task has no code yet.")?;
    let action = input["action"].as_str().unwrap_or("status");
    if action == "status" {
        return Ok(json!({ "site": projects::site(&ctx.db, project.id).await?, "domains": list(&ctx.db, project.id).await? }));
    }
    if project.team {
        bail!("In a team workspace a person connects domains, on the project's page. Tell them.");
    }
    let name = clean(input["domain"].as_str().unwrap_or_default())?;
    if !super::super::publish::person_said(&ctx.db, task, ctx.user_id, ctx.run_id, |t| t.to_lowercase().contains(&name)).await {
        bail!("The person hasn't named {name}. Ask them which domain, and use the one they write.");
    }
    match action {
        "connect" => add(&ctx.db, &project, ctx.user_id, &name).await,
        "remove" => remove(&ctx.db, &project, &name).await.map(|()| json!({ "removed": name })),
        _ => bail!("action is connect, status or remove."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_domain_is_one_people_can_own() {
        for (given, want) in [(" https://Chai.com/menu ", "chai.com"), ("shop.chai.co.in.", "shop.chai.co.in"), ("चाय.com", "xn--h2bz8b.com"), ("chai.com:443", "chai.com")] {
            let got = clean(given).unwrap();
            assert!(got == want || given.starts_with('च') && got.starts_with("xn--") && got.ends_with(".com"), "{given} → {got}");
        }
        for no in ["", "chai", "127.0.0.1", "[::1]", "a..b", "chai.localhost", "-a.com", "a b.com", "chai.internal", "a_b.com"] {
            assert!(clean(no).is_err(), "{no}");
        }
        assert!(root("chai.com") && root("chai.co.in") && !root("www.chai.com") && !root("shop.chai.co.in") && !root("app.chai.io"));
    }
}

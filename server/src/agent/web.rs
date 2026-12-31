//! The web as the agent sees it: a search, and a page read as Markdown.
//!
//! A search asks DuckDuckGo's plain page. When that doesn't answer (it
//! limits how often one server may ask) the platform's own OpenRouter
//! provider searches instead, and what it charges is counted as use. An
//! empty list always means nothing was found, never that nobody answered.

use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use regex::Regex;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

use super::net_guard;
use super::ours;

const AGENT: &str = "Mozilla/5.0 (compatible; Lovecode/1.0; +https://lovecode.in)";
/// After it refused, DuckDuckGo is left alone for this long.
const REST: Duration = Duration::from_secs(10 * 60);
static RESTS: Mutex<Option<Instant>> = Mutex::new(None);

#[derive(Debug, PartialEq)]
struct Hit {
    title: String,
    url: String,
    text: String,
}

/// Whose use a search is.
pub struct For {
    pub workspace: Option<Uuid>,
    pub run: Option<Uuid>,
    pub user: Uuid,
}

pub async fn search(db: &PgPool, who: For, query: &str, count: usize) -> Result<Value> {
    let resting = RESTS.lock().is_ok_and(|r| r.is_some_and(|t| t > Instant::now()));
    let mut hits = if resting { Err(anyhow!("resting")) } else { duck(query, count).await };
    if let Err(e) = &hits {
        if !resting {
            tracing::info!("the search page didn't answer: {e:#}");
            if let Ok(mut r) = RESTS.lock() {
                *r = Some(Instant::now() + REST);
            }
        }
        hits = router(db, who, query, count).await;
    }
    let hits = hits.map_err(|e| {
        tracing::warn!("web search failed: {e:#}");
        anyhow!("The web search isn't answering right now. If you know the site, read it with web_fetch: official docs, a package's page on its registry, or its repository on GitHub.")
    })?;
    Ok(json!({ "query": query, "results": hits.iter().map(|h| json!({ "title": h.title, "url": h.url, "snippet": h.text })).collect::<Vec<_>>() }))
}

async fn duck(query: &str, count: usize) -> Result<Vec<Hit>> {
    let resp = net_guard::client()
        .get(format!("https://html.duckduckgo.com/html/?q={}&kl=us-en", urlencoding::encode(query)))
        .header("User-Agent", AGENT)
        .timeout(Duration::from_secs(12))
        .send()
        .await?;
    // A refusal comes as 202 with a puzzle, not as an error.
    if resp.status().as_u16() != 200 {
        bail!("status {}", resp.status());
    }
    let page = resp.text().await?;
    let mut hits = duck_hits(&page);
    if hits.is_empty() && !page.contains("no-results") {
        bail!("a page without results");
    }
    hits.truncate(count);
    Ok(hits)
}

fn duck_hits(page: &str) -> Vec<Hit> {
    static LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?s)<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)</a>"#).expect("pattern"));
    static TEXT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?s)class="result__snippet"[^>]*>(.*?)</a>"#).expect("pattern"));
    let found: Vec<_> = LINK.captures_iter(page).collect();
    let ends = found.iter().skip(1).map(|c| c.get(0).map_or(page.len(), |m| m.start())).chain([page.len()]);
    found
        .iter()
        .zip(ends)
        .filter_map(|(c, end)| {
            let href = html_escape::decode_html_entities(&c[1]).into_owned();
            // Its own address leads to the page's.
            let url = match href.split_once("uddg=") {
                Some((_, to)) => urlencoding::decode(to.split('&').next()?).ok()?.into_owned(),
                None => href,
            };
            if !url.starts_with("http") || url.contains("duckduckgo.com/y.js") {
                return None;
            }
            let text = TEXT.captures(&page[c.get(0)?.end()..end]).map(|t| plain(&t[1])).unwrap_or_default();
            Some(Hit { title: plain(&c[2]), url, text })
        })
        .collect()
}

/// The platform's OpenRouter provider, whose search tool a small model calls.
async fn router(db: &PgPool, who: For, query: &str, count: usize) -> Result<Vec<Hit>> {
    let all = ours::all();
    let way = all
        .iter()
        .flat_map(|o| &o.ways)
        .filter(|w| super::openai::openrouter(&w.base_url) && w.priced && w.price_in > 0)
        .min_by_key(|w| 4 * w.price_in + w.price_out)
        .context("no provider here can search")?;
    let key = way.key()?;
    let began = Instant::now();
    let resp = net_guard::client()
        .post(format!("{}/responses", way.base_url.trim_end_matches('/')))
        .bearer_auth(key)
        .timeout(Duration::from_secs(40))
        .json(&json!({
            "model": way.model,
            "input": format!("Search the web once for exactly this, then answer only \"done\": {query}"),
            "tools": [{ "type": "openrouter:web_search", "parameters": { "engine": "exa", "mode": "fast", "max_results": count, "max_uses": 1, "max_characters": 600 } }],
            "tool_choice": "required",
            "max_tool_calls": 1,
            "max_output_tokens": 2000,
        }))
        .send()
        .await?;
    let status = resp.status().as_u16();
    let body: Value = resp.json().await.unwrap_or(Value::Null);
    let used = &body["usage"];
    let n = |k: &str| used[k].as_u64().unwrap_or(0);
    let timing = super::relay::Timing { cost_micros: used["cost"].as_f64().map(|c| (c * 1e6).ceil() as i64), ..Default::default() };
    let failed = (status != 200).then_some("the web search failed");
    super::relay::record_with(db, None, who.workspace, who.run, who.user, ours::NAME, &way.slug, Some(way.id), status, began.elapsed(), Some((n("input_tokens"), n("output_tokens"))), failed, timing).await;
    if status != 200 {
        bail!("status {status}");
    }
    let hits = cited(&body);
    if hits.is_empty() {
        bail!("an answer without sources");
    }
    Ok(hits)
}

/// The pages an answer names as its sources, wherever they stand in it.
fn cited(v: &Value) -> Vec<Hit> {
    fn walk(v: &Value, out: &mut Vec<Hit>) {
        match v {
            Value::Object(o) => {
                if let Some(url) = o.get("url").and_then(Value::as_str).filter(|u| u.starts_with("http")) {
                    let s = |k: &str| o.get(k).and_then(Value::as_str).unwrap_or_default();
                    let text: String = if s("content").is_empty() { s("snippet") } else { s("content") }.chars().take(600).collect();
                    match out.iter_mut().find(|h| h.url == url) {
                        Some(h) if h.text.is_empty() => h.text = text,
                        Some(_) => {}
                        None => out.push(Hit { title: s("title").to_owned(), url: url.to_owned(), text }),
                    }
                }
                o.values().for_each(|v| walk(v, out));
            }
            Value::Array(a) => a.iter().for_each(|v| walk(v, out)),
            _ => {}
        }
    }
    let mut out = Vec::new();
    walk(&v["output"], &mut out);
    out
}

fn plain(html: &str) -> String {
    static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]+>").expect("pattern"));
    let text = TAG.replace_all(html, "");
    html_escape::decode_html_entities(&text).split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Asks for a page the way its Markdown comes first, where a site has it.
pub fn asked(url: reqwest::Url) -> reqwest::RequestBuilder {
    net_guard::client()
        .get(url)
        .header("User-Agent", AGENT)
        .header("Accept", "text/markdown, text/plain;q=0.9, text/html;q=0.8, */*;q=0.5")
        .timeout(Duration::from_secs(30))
}

/// A page as Markdown: its headings, lists, links and code, without the
/// menus around it.
pub fn markdown(html: &str, base: &reqwest::Url) -> String {
    let main = part(html, "main").or_else(|| part(html, "article"));
    let whole = main.is_none();
    let html = main.unwrap_or(html);
    let mut out = String::with_capacity(html.len() / 4);
    // Where a link's text began, and where it leads.
    let mut link: Option<(usize, String)> = None;
    let mut pre = 0usize;
    let mut rest = html;
    while !rest.is_empty() {
        let Some(at) = rest.find('<') else {
            words(&mut out, rest, pre > 0);
            break;
        };
        words(&mut out, &rest[..at], pre > 0);
        rest = &rest[at..];
        if let Some(r) = rest.strip_prefix("<!--") {
            rest = r.split_once("-->").map_or("", |(_, r)| r);
            continue;
        }
        let Some(end) = tag_end(rest) else { break };
        let tag = &rest[1..end];
        rest = &rest[end + 1..];
        let close = tag.starts_with('/');
        let name = tag.trim_start_matches('/').split(|c: char| c.is_whitespace() || c == '/').next().unwrap_or("").to_ascii_lowercase();
        let skipped = matches!(name.as_str(), "script" | "style" | "svg" | "noscript" | "template" | "iframe" | "nav" | "button" | "select" | "head") || (whole && matches!(name.as_str(), "header" | "footer" | "aside")) || (!close && attr(tag, "role").is_some_and(|r| r == "navigation"));
        if skipped {
            if !close && !tag.ends_with('/') {
                rest = after(rest, &name);
            }
            continue;
        }
        match name.as_str() {
            "pre" if !close => {
                pre += 1;
                line(&mut out, 2);
                out.push_str("```\n");
            }
            "pre" => {
                pre = pre.saturating_sub(1);
                line(&mut out, 1);
                out.push_str("```\n\n");
            }
            // Highlighters put each line of code in a block of its own.
            "div" | "br" if pre > 0 => {
                if name == "br" || close {
                    line(&mut out, 1);
                }
            }
            "code" if pre == 0 => out.push('`'),
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                line(&mut out, 2);
                if !close {
                    out.push_str(&"#".repeat(name[1..].parse().unwrap_or(1)));
                    out.push(' ');
                }
            }
            "li" if !close => {
                line(&mut out, 1);
                out.push_str("- ");
            }
            "td" | "th" if close => out.push_str(" | "),
            "br" | "tr" | "li" | "dt" | "dd" => line(&mut out, 1),
            "p" | "div" | "section" | "ul" | "ol" | "table" | "blockquote" | "article" | "figure" => line(&mut out, if name == "div" { 1 } else { 2 }),
            "a" if !close => {
                let to = attr(tag, "href").and_then(|h| base.join(&h).ok()).filter(|u| u.scheme().starts_with("http") && !(u.fragment().is_some() && u.path() == base.path()));
                link = to.map(|u| (out.len(), u.to_string()));
            }
            "a" => {
                if let Some((from, to)) = link.take() {
                    let text = out.get(from..).unwrap_or("").trim().to_owned();
                    if matches!(text.as_str(), "¶" | "#") {
                        // A heading's link to itself.
                        out.truncate(from);
                    } else if !text.is_empty() && !text.contains('\n') {
                        let gap = if out[from..].starts_with(' ') { " " } else { "" };
                        out.truncate(from);
                        out.push_str(&format!("{gap}[{text}]({to})"));
                    }
                }
            }
            _ => {}
        }
    }
    // A list's entry that held only a picture.
    static BARE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^[-|][ \t|]*\n").expect("pattern"));
    let out = BARE.replace_all(&out, "");
    static GAPS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n[ \t]*\n(?:[ \t]*\n)+").expect("pattern"));
    GAPS.replace_all(out.trim(), "\n\n").into_owned()
}

/// Text between tags; its spaces only count inside code.
fn words(out: &mut String, text: &str, code: bool) {
    let text = html_escape::decode_html_entities(text);
    if code {
        out.push_str(&text);
        return;
    }
    if text.starts_with(char::is_whitespace) && !out.is_empty() && !out.ends_with(char::is_whitespace) {
        out.push(' ');
    }
    let mut first = true;
    for w in text.split_whitespace() {
        if !first {
            out.push(' ');
        }
        first = false;
        out.push_str(w);
    }
    if !first && text.ends_with(char::is_whitespace) {
        out.push(' ');
    }
}

/// At least `n` line ends before what comes next.
fn line(out: &mut String, n: usize) {
    if out.is_empty() {
        return;
    }
    while out.ends_with(' ') {
        out.pop();
    }
    let have = out.bytes().rev().take_while(|b| *b == b'\n').count();
    (have..n).for_each(|_| out.push('\n'));
}

/// Where a tag ends; a `>` inside quotes is part of it.
fn tag_end(s: &str) -> Option<usize> {
    let mut quote = None;
    for (i, b) in s.bytes().enumerate() {
        match (quote, b) {
            (None, b'>') => return Some(i),
            (None, b'"' | b'\'') => quote = Some(b),
            (Some(q), b) if q == b => quote = None,
            _ => {}
        }
    }
    s.find('>')
}

/// What follows the element just opened, one of its own kind inside counted.
fn after<'a>(s: &'a str, name: &str) -> &'a str {
    let (mut depth, mut at) = (1usize, 0usize);
    while let Some(i) = s[at..].find('<') {
        let from = at + i;
        let body = &s[from + 1..];
        let (close, body) = body.strip_prefix('/').map_or((false, body), |b| (true, b));
        let same = body.get(..name.len()).is_some_and(|n| n.eq_ignore_ascii_case(name)) && !body[name.len()..].starts_with(|c: char| c.is_alphanumeric() || c == '-');
        // A script's text may look like tags; only its own end counts.
        let raw = matches!(name, "script" | "style" | "template");
        if same && close {
            depth -= 1;
            if depth == 0 {
                return s[from..].find('>').map_or("", |e| &s[from + e + 1..]);
            }
        } else if same && !raw && !s[from..].split('>').next().unwrap_or("").ends_with('/') {
            depth += 1;
        }
        at = from + 1;
    }
    ""
}

/// The inside of the page's one element of a kind.
fn part<'a>(html: &'a str, name: &str) -> Option<&'a str> {
    static OPEN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<(main|article)\b[^>]*>").expect("pattern"));
    let mut found = OPEN.captures_iter(html).filter(|c| c[1].eq_ignore_ascii_case(name));
    let from = found.next()?.get(0)?.end();
    if found.next().is_some() {
        return None;
    }
    let end = html.to_ascii_lowercase().rfind(&format!("</{name}"))?;
    // Too little of the page to be what it is about.
    html.get(from..end).filter(|p| p.len() > 400)
}

fn attr(tag: &str, name: &str) -> Option<String> {
    static HREF: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i)\s([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))"#).expect("pattern"));
    HREF.captures_iter(tag).find(|c| c[1].eq_ignore_ascii_case(name)).and_then(|c| c.get(2).or(c.get(3)).or(c.get(4)).map(|m| html_escape::decode_html_entities(m.as_str()).into_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_reads_as_markdown() {
        let base = reqwest::Url::parse("https://docs.example/guide/start").unwrap();
        let html = r#"<html><head><title>x</title><style>a>b{}</style></head><body><header>Menu <a href="/">Home</a></header>
<nav><ul><li>One</li></ul></nav><h1>Get <em>started</em></h1><p>Read the <a href="../api?a=1&amp;b=2">API</a> first,
 then run <code>npm&nbsp;i</code>.</p><script>if (a < b) document.write("<p>no</p>")</script>
<pre><code><div>const a = 1</div><div>  if (a &lt; 2) go()</div></code></pre><ul><li>first</li><li>second</li></ul><footer>End</footer></body></html>"#;
        assert_eq!(
            markdown(html, &base),
            "# Get started\n\nRead the [API](https://docs.example/api?a=1&b=2) first, then run `npm\u{a0}i`.\n\n```\nconst a = 1\n  if (a < 2) go()\n```\n\n- first\n- second"
                .replace('\u{a0}', " ")
        );
        let main = format!("<body><div>Menu</div><main><header><h1>Title</h1></header><p>{}</p></main><div>More</div></body>", "word ".repeat(100));
        let text = markdown(&main, &base);
        assert!(text.starts_with("# Title\n\nword word") && !text.contains("Menu") && !text.contains("More"), "{text}");
    }

    #[test]
    fn a_broken_page_ends_nothing() {
        let base = reqwest::Url::parse("https://a.example/").unwrap();
        for html in ["<", "<a href=\"x", "<script>never closed", "é<p", "<pre>x", "</a></pre></li>", "<nav><nav></nav>", "<main>", "<!-- x"] {
            markdown(html, &base);
        }
    }

    #[test]
    fn results_have_their_text() {
        let page = r##"<h2><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fa.example%2Fx&amp;rut=1">The <b>A</b> page</a></h2>
<a class="result__snippet" href="#">What <b>A</b> &amp; B do</a><a rel="nofollow" class="result__a" href="https://b.example/">B</a>"##;
        assert_eq!(
            duck_hits(page),
            [
                Hit { title: "The A page".into(), url: "https://a.example/x".into(), text: "What A & B do".into() },
                Hit { title: "B".into(), url: "https://b.example/".into(), text: String::new() }
            ]
        );
        assert!(duck_hits("<form>are you human</form>").is_empty());
    }

    #[test]
    fn sources_are_found_once() {
        let v = json!({ "output": [{ "type": "message", "content": [{ "type": "output_text", "text": "done", "annotations": [
            { "type": "url_citation", "url": "https://a.example", "title": "A", "content": "about a" },
            { "type": "url_citation", "url": "https://a.example", "title": "A" }] }] }] });
        assert_eq!(cited(&v), [Hit { title: "A".into(), url: "https://a.example".into(), text: "about a".into() }]);
    }

    /// Real pages, by hand: `cargo test real_pages -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore = "asks real sites"]
    async fn real_pages_read_well() {
        for (url, has) in [("https://tailwindcss.com/docs/installation/using-vite", "@tailwindcss/vite"), ("https://react.dev/reference/react/useState", "useState"), ("https://docs.python.org/3/library/pathlib.html", "PurePath"), ("https://tanstack.com/start/latest/docs/framework/react/overview", "Start")] {
            let r = asked(reqwest::Url::parse(url).unwrap()).send().await.unwrap();
            let kind = r.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
            let at = r.url().clone();
            let body = r.text().await.unwrap();
            let text = if kind.contains("html") { markdown(&body, &at) } else { body.clone() };
            println!("== {url} {kind} {} -> {}\n{}\n", body.len(), text.len(), text.chars().take(700).collect::<String>());
            assert!(text.contains(has));
        }
        println!("search: {:?}", duck("tanstack start server functions", 3).await);
    }
}

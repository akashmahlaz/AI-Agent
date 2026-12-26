//! The notices: emails sent when something happens on a task or in a
//! workspace (site/emails.html, web/src/emails): ready for review, an
//! agent needs you, the Monday summary, a budget alert, a receipt and the
//! closed account. Each carries the shared footer with a working
//! "Unsubscribe from these" for its own category, and the same words as
//! plain text.

use uuid::Uuid;

use super::{
    Email,
    templates::{CHIP, FAINT, INK, LINE, MONO, NAME, SANS, SOFT, attr, b, btn, btn2, card, email, esc, h2, hero, hr, inside, logo, p, rows, table},
};

const ADD: &str = "#178a4c";
const DEL: &str = "#c63d3d";
const QUOTE: &str = "#c6d2ff";
const BAR: &str = "#ffcbb5";
const BAR_ODD: &str = "#c9d5ff";

/// Where the footer's links go: Email settings, and this category's unsubscribe.
pub struct Links<'a> {
    pub settings: &'a str,
    pub unsubscribe: Option<&'a str>,
}

/// The footer under the card, with a real per-category unsubscribe link.
fn foot(why: &str, l: &Links) -> String {
    let link = format!("color:{FAINT};text-decoration:underline");
    let unsub = l
        .unsubscribe
        .map(|u| format!(" · <a href=\"{}\" style=\"{link}\">Unsubscribe from these</a>", attr(u)))
        .unwrap_or_default();
    format!(
        "<div style=\"text-align:center;font-size:12px;line-height:1.6;color:{FAINT};padding:20px 16px 0\">{}<br><a href=\"{}\" style=\"{link}\">Email settings</a>{unsub}<br>{NAME} · Sent from a private cloud for your team's code</div>",
        esc(why),
        attr(l.settings),
    )
}

fn text_foot(l: &Links) -> String {
    match l.unsubscribe {
        Some(u) => format!("\n\n--\nEmail settings: {}\nUnsubscribe from these: {u}", l.settings),
        None => format!("\n\n--\nEmail settings: {}", l.settings),
    }
}

fn with_unsub(mut e: Email, l: &Links) -> Email {
    e.list_unsubscribe = l.unsubscribe.map(str::to_owned);
    e
}

/// One of the four agents as a round tag: Planner, Coder, Tester, Reviewer.
fn agent(k: &str) -> String {
    let (letter, ink, bg) = match k {
        "planner" | "p1" => ("P", "#c2552e", "#ffe3d6"),
        "tester" | "p3" => ("T", "#c23b6c", "#ffdeea"),
        "reviewer" | "p4" => ("R", "#2d8a52", "#e2f3e8"),
        _ => ("C", "#3a54c9", "#dfe6ff"),
    };
    format!("<span style=\"display:inline-block;width:24px;height:24px;line-height:24px;border-radius:50%;text-align:center;font:600 10.5px/24px {SANS};vertical-align:middle;background:{bg};color:{ink}\">{letter}</span>")
}

fn plus(n: i64) -> String {
    format!("<span style=\"color:{ADD};font-family:{MONO};font-size:13px\">+{n}</span>")
}
fn minus(n: i64) -> String {
    format!("<span style=\"color:{DEL};font-family:{MONO};font-size:13px\">−{n}</span>")
}
fn grey_box(inner: &str, style: &str) -> String {
    format!("<div style=\"background:{CHIP};border-radius:12px;padding:16px 18px;margin:4px 0 18px;{style}\">{inner}</div>")
}
fn thousands(n: i64) -> String {
    let s = n.abs().to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    if n < 0 { format!("-{out}") } else { out }
}

// ---------------------------------------------------------------------------
// Ready for review (review.tsx)
// ---------------------------------------------------------------------------

pub struct Review<'a> {
    pub to: &'a str,
    pub workspace: &'a str,
    pub title: &'a str,
    pub repo: &'a str,
    pub branch: &'a str,
    /// Which of the four agents took part, in order (planner, coder, tester, reviewer).
    pub relay: &'a [(&'a str, &'a str)],
    /// What changed, in plain words (the run's summary).
    pub summary: &'a [String],
    /// The biggest files: (path, added, removed); the rest are counted.
    pub files: &'a [(String, i64, i64)],
    pub total_files: i64,
    pub added: i64,
    pub removed: i64,
    /// "46 tests pass." and the Reviewer's note, when there are any.
    pub tests: Option<String>,
    pub note: Option<String>,
    pub review_link: &'a str,
    pub task_link: &'a str,
    pub links: Links<'a>,
    pub workspace_id: Option<Uuid>,
}

/// "Add refund webhooks is ready for you".
pub fn review(r: &Review) -> Email {
    let subject = format!("Ready for review: {}", r.title);
    let repo = r.repo.rsplit('/').next().unwrap_or(r.repo);
    let kicker = format!("{} · {}", repo, r.branch).to_uppercase();
    let line = format!("<span style=\"display:inline-block;width:22px;height:1px;background:{LINE};margin:0 8px;vertical-align:top;margin-top:12px\"></span>");
    let steps: Vec<String> = r
        .relay
        .iter()
        .map(|(k, label)| {
            let tick = if matches!(*k, "reviewer" | "p4") { format!("<span style=\"color:{ADD};margin-left:7px\">✓</span>") } else { String::new() };
            format!("<span style=\"display:inline-block;vertical-align:top;height:24px;font-size:13px;line-height:24px;color:{SOFT};white-space:nowrap\">{}<span style=\"margin-left:7px\">{}</span>{tick}</span>", agent(k), esc(label))
        })
        .collect();
    let relay = if steps.is_empty() { String::new() } else { format!("<div style=\"margin:4px 0 18px;font-size:0;line-height:0\">{}</div>", steps.join(&line)) };
    let summary: String = r.summary.iter().map(|s| p(&esc(s), false, "")).collect();
    let shown: i64 = r.files.iter().map(|f| f.1).sum();
    let shown_del: i64 = r.files.iter().map(|f| f.2).sum();
    let mut trs: String = r
        .files
        .iter()
        .map(|(f, a, d)| {
            format!(
                "<tr><td style=\"white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-right:10px\">{}</td><td align=\"right\" style=\"text-align:right;white-space:nowrap;width:90px\">{} {}</td></tr>",
                esc(f),
                plus(*a),
                minus(*d)
            )
        })
        .collect();
    let rest = r.total_files - r.files.len() as i64;
    if rest > 0 {
        trs.push_str(&format!(
            "<tr style=\"color:{FAINT}\"><td style=\"white-space:nowrap;padding-right:10px\">+{rest} more files</td><td align=\"right\" style=\"text-align:right;white-space:nowrap;width:90px\">{} {}</td></tr>",
            plus((r.added - shown).max(0)),
            minus((r.removed - shown_del).max(0))
        ));
    }
    let files = if trs.is_empty() {
        String::new()
    } else {
        grey_box(&format!("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"border-collapse:collapse;table-layout:fixed;font:12.5px/1.9 {MONO};color:{SOFT}\"><tbody>{trs}</tbody></table>"), "")
    };
    let checks = match (&r.tests, &r.note) {
        (Some(t), Some(n)) => p(&format!("{} The Reviewer left one note: {}", b(t), esc(n)), false, ""),
        (Some(t), None) => p(&b(t), false, ""),
        (None, Some(n)) => p(&format!("The Reviewer left one note: {}", esc(n)), false, ""),
        _ => String::new(),
    };
    let inner = format!(
        "{relay}{summary}{files}{checks}{}{}{}",
        btn(r.review_link, "Review the changes"),
        btn2(r.task_link, "Open the task"),
        p(&format!("Nothing has reached {} on GitHub. The pull request opens only when you say so.", esc(repo)), true, "margin-top:14px")
    );
    let body = format!(
        "{}{}{}",
        logo(r.workspace),
        card(&format!("{}{}", hero(&kicker, &format!("{} is ready for you", r.title)), inside(None, &inner))),
        foot("You started this task. We email you when a task needs you or is ready.", &r.links)
    );
    let mut text = format!("{} is ready for you\n{repo} · {}\n\n", r.title, r.branch);
    if !r.relay.is_empty() {
        text.push_str(&format!("{}.\n\n", r.relay.iter().map(|x| x.1).collect::<Vec<_>>().join(", ")));
    }
    for s in r.summary {
        text.push_str(s);
        text.push_str("\n\n");
    }
    for (f, a, d) in r.files {
        text.push_str(&format!("  {f:<34} +{a:<4} -{d}\n"));
    }
    if rest > 0 {
        text.push_str(&format!("  +{rest} more files\n"));
    }
    if let Some(t) = &r.tests {
        text.push_str(&format!("\n{t}"));
    }
    if let Some(n) = &r.note {
        text.push_str(&format!(" The Reviewer left one note: {n}"));
    }
    text.push_str(&format!("\n\nReview the changes:\n{}\n\nNothing has reached {repo} on GitHub. The pull request opens only when you say so.", r.review_link));
    text.push_str(&text_foot(&r.links));
    let preview = format!("The team finished in {repo}. {} files changed. You decide if it becomes a pull request.", r.total_files);
    with_unsub(email("review", r.to, subject, &preview, body, text, r.workspace_id), &r.links)
}

// ---------------------------------------------------------------------------
// An agent needs you (ask.tsx)
// ---------------------------------------------------------------------------

pub struct Ask<'a> {
    pub to: &'a str,
    pub workspace: &'a str,
    /// "Coder", and its key for the round tag.
    pub agent: &'a str,
    pub agent_key: &'a str,
    pub task: &'a str,
    pub repo: Option<&'a str>,
    pub question: &'a str,
    /// The agent's suggested answers, each with its signed answer link.
    pub answers: &'a [(String, String)],
    pub task_link: &'a str,
    pub links: Links<'a>,
    pub workspace_id: Option<Uuid>,
}

/// "The Coder has a question about <task>".
pub fn ask(a: &Ask) -> Email {
    let subject = format!("The {} has a question about {}", a.agent, a.task);
    let repo = a.repo.map(|r| r.rsplit('/').next().unwrap_or(r));
    let head = match repo {
        Some(r) => format!("{} · {} · {}", a.agent, a.task, r),
        None => format!("{} · {}", a.agent, a.task),
    };
    let choice = |n: usize, label: &str, href: &str, small: Option<&str>, last: bool| {
        let s = small.map(|s| format!("<small style=\"float:right;color:{FAINT};font-size:12.5px;line-height:23.2px\">{}</small>", esc(s))).unwrap_or_default();
        format!(
            "<a data-email-answer=\"\" href=\"{}\" style=\"display:block;text-decoration:none;color:{INK};border:1px solid {LINE};border-radius:11px;padding:11px 14px;font-size:14.5px;line-height:1.6;background:#ffffff;margin-bottom:{}px\">{s}<span style=\"display:inline-block;width:20px;height:20px;border-radius:6px;background:{CHIP};text-align:center;font:500 11px/20px {MONO};color:{SOFT};margin-right:10px;vertical-align:1px\">{n}</span>{}</a>",
            attr(href),
            if last { 0 } else { 8 },
            esc(label)
        )
    };
    let mut list = String::new();
    for (i, (label, href)) in a.answers.iter().enumerate() {
        list.push_str(&choice(i + 1, label, href, if i == 0 { Some("suggested") } else { None }, false));
    }
    list.push_str(&choice(a.answers.len() + 1, "Let me look at the task first", a.task_link, None, true));
    let inner = format!(
        "<div style=\"font-size:13px;line-height:24px;color:{FAINT};margin-bottom:12px\">{}<span style=\"margin-left:8px;vertical-align:middle\">{}</span></div>{}<div style=\"border-left:3px solid {QUOTE};padding:4px 0 4px 14px;margin:4px 0 18px;color:{INK};font-size:15px\">{}</div><div style=\"margin:0 0 16px\">{list}</div>{}",
        agent(a.agent_key),
        esc(&head),
        h2("One decision and I can keep going", "margin-bottom:14px"),
        esc(a.question),
        p("Or open the task and answer in your own words. The work is paused and saved, so nothing is lost while you decide.", true, "margin:0")
    );
    let body = format!(
        "{}{}{}",
        logo(a.workspace),
        card(&inside(Some(28), &inner)),
        foot("You started this task. We email you when a task needs you or is ready.", &a.links)
    );
    let mut text = format!("One decision and I can keep going\n{head}\n\n> {}\n\nAnswer with one click:\n", a.question.replace('\n', "\n> "));
    for (i, (label, href)) in a.answers.iter().enumerate() {
        text.push_str(&format!("  {}  {label}\n     {href}\n", i + 1));
    }
    text.push_str(&format!("  {}  Let me look at the task first\n     {}\n\nThe work is paused and saved, so nothing is lost while you decide.", a.answers.len() + 1, a.task_link));
    text.push_str(&text_foot(&a.links));
    let preview: String = a.question.chars().take(140).collect();
    with_unsub(email("ask", a.to, subject, &preview, body, text, a.workspace_id), &a.links)
}

// ---------------------------------------------------------------------------
// The Monday summary (weekly.tsx)
// ---------------------------------------------------------------------------

pub struct Weekly<'a> {
    pub to: &'a str,
    pub workspace: &'a str,
    /// "14 December".
    pub week_of: &'a str,
    pub merged: i64,
    /// Median minutes from a task's start to its pull request.
    pub median_minutes: Option<i64>,
    /// Hours used this month, and the month's allowance when there is one.
    pub hours: (i64, Option<i64>),
    /// Merged per day, Monday first.
    pub days: [i64; 7],
    /// Merged per group, most first.
    pub groups: &'a [(String, i64)],
    /// The person who reviewed the most, and how many.
    pub top_reviewer: Option<(String, i64)>,
    /// Tasks waiting for a reviewer, and the oldest's age in days.
    pub waiting: (i64, i64),
    pub analytics_link: &'a str,
    pub inbox_link: &'a str,
    pub links: Links<'a>,
    pub why: &'a str,
    pub workspace_id: Option<Uuid>,
}

fn duration_words(min: i64) -> String {
    if min < 90 { format!("{min} min") } else { format!("{:.1} h", min as f64 / 60.0) }
}

/// "Kirana Labs this week: 64 pull requests merged".
pub fn weekly(w: &Weekly) -> Email {
    let subject = format!("{} this week: {} pull request{} merged", w.workspace, w.merged, if w.merged == 1 { "" } else { "s" });
    let mood = if w.merged >= 10 { "A good week." } else if w.merged > 0 { "A steady week." } else { "A quiet week." };
    let stat = |v: &str, l: &str| {
        format!("<td style=\"background:{CHIP};border-radius:12px;padding:12px 14px;vertical-align:top\"><b style=\"display:block;font:500 22px/1.2 {SANS};letter-spacing:-.02em;color:{INK}\">{}</b><small style=\"display:block;font-size:12px;line-height:1.35;color:{FAINT}\">{}</small></td>", esc(v), esc(l))
    };
    let gap = "<td width=\"10\" style=\"width:10px;font-size:0;line-height:0\"></td>";
    let hours_l = match w.hours.1 {
        Some(cap) => format!("of {} used", thousands(cap)),
        None => "used this month".into(),
    };
    let stats = table(
        "margin:4px 0 20px;table-layout:fixed",
        &format!(
            "<tr>{}{gap}{}{gap}{}</tr>",
            stat(&w.merged.to_string(), "merged"),
            stat(&w.median_minutes.map(duration_words).unwrap_or_else(|| "—".into()), "median to pull request"),
            stat(&format!("{} h", thousands(w.hours.0)), &hours_l)
        ),
    );
    const DAY: [&str; 7] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    let top = (*w.days.iter().max().unwrap_or(&0)).max(1) as f64;
    let bars: Vec<String> = w
        .days
        .iter()
        .enumerate()
        .map(|(i, n)| {
            let h = ((*n as f64 / top * 100.0).max(6.0) / 100.0 * 96.0 * 100.0).round() / 100.0;
            format!(
                "<td style=\"vertical-align:bottom;height:96px\"><div title=\"{} · {n} merged\" style=\"height:{h}px;border-radius:6px 6px 2px 2px;background:{}\"></div></td>",
                DAY[i],
                if i % 2 == 0 { BAR_ODD } else { BAR }
            )
        })
        .collect();
    let labels: Vec<String> = DAY.iter().map(|d| format!("<td style=\"text-align:center;vertical-align:top\">{}</td>", &d[..1])).collect();
    let gap8 = "<td width=\"8\" style=\"width:8px;font-size:0;line-height:0\"></td>";
    let chart = format!(
        "<div style=\"padding:0 2px;margin:2px 0 6px\">{}</div><div style=\"margin-bottom:18px\">{}</div>",
        table("table-layout:fixed;height:96px", &format!("<tr>{}</tr>", bars.join(gap8))),
        table(&format!("table-layout:fixed;font:11px {MONO};color:{FAINT}"), &format!("<tr>{}</tr>", labels.join(gap8)))
    );
    let group_rows: Vec<(&str, String)> = w.groups.iter().map(|(g, n)| (g.as_str(), format!("{n} merged"))).collect();
    let mut inner = format!("{stats}{chart}");
    if !group_rows.is_empty() {
        inner.push_str(&rows(&group_rows));
        inner.push_str(&hr());
    }
    if let Some((who, n)) = &w.top_reviewer {
        inner.push_str(&p(&format!("{} They reviewed {n} pull request{} this week, more than anyone.", b(&format!("Thank you, {who}.")), if *n == 1 { "" } else { "s" }), false, ""));
    }
    let (wait, oldest) = w.waiting;
    if wait > 0 {
        let age = if oldest >= 1 { format!(", the oldest for {oldest} day{}", if oldest == 1 { "" } else { "s" }) } else { String::new() };
        inner.push_str(&p(&format!("{}{age}.", b(&format!("{wait} task{} waiting on a reviewer", if wait == 1 { " is" } else { "s are" }))), false, ""));
    } else {
        inner.push_str(&p("Nothing is waiting on a reviewer.", false, ""));
    }
    inner.push_str(&btn(w.analytics_link, "See the full week"));
    inner.push_str(&btn2(w.inbox_link, "Review waiting tasks"));
    let headline = format!("{mood} {} pull request{} merged.", w.merged, if w.merged == 1 { "" } else { "s" });
    let body = format!(
        "{}{}{}",
        logo(w.workspace),
        card(&format!("{}{}", hero(&format!("WEEK OF {}", w.week_of.to_uppercase()), &headline), inside(None, &inner))),
        foot(w.why, &w.links)
    );
    let mut text = format!(
        "{headline}\n{} · week of {}\n\n  Merged ............... {}\n  Median to PR ......... {}\n  Hours used ........... {}\n\n  {}\n",
        w.workspace,
        w.week_of,
        w.merged,
        w.median_minutes.map(duration_words).unwrap_or_else(|| "—".into()),
        match w.hours.1 {
            Some(c) => format!("{} of {}", thousands(w.hours.0), thousands(c)),
            None => thousands(w.hours.0),
        },
        DAY.iter().zip(w.days).map(|(d, n)| format!("{d} {n}")).collect::<Vec<_>>().join("  ")
    );
    for (g, n) in w.groups {
        text.push_str(&format!("  {g:.<21} {n}\n"));
    }
    if let Some((who, n)) = &w.top_reviewer {
        text.push_str(&format!("\nThank you, {who}. They reviewed {n} pull requests this week, more than anyone.\n"));
    }
    if wait > 0 {
        text.push_str(&format!("\n{wait} tasks waiting on a reviewer.\n"));
    }
    text.push_str(&format!("\nSee the full week:\n{}", w.analytics_link));
    text.push_str(&text_foot(&w.links));
    let preview = format!("{} merged. {} waiting on a reviewer.", w.merged, wait);
    with_unsub(email("weekly", w.to, subject, &preview, body, text, w.workspace_id), &w.links)
}

// ---------------------------------------------------------------------------
// Budget alert (budget.tsx)
// ---------------------------------------------------------------------------

pub struct Budget<'a> {
    pub to: &'a str,
    pub workspace: &'a str,
    pub group: &'a str,
    /// "December".
    pub month: &'a str,
    pub used: i64,
    pub cap: i64,
    /// "27 Dec": when the month's pace reaches 100%, if before the month ends.
    pub runs_out: Option<&'a str>,
    /// (label, value) lines: top repository, most hours, what happens at 100%.
    pub details: &'a [(&'a str, String)],
    pub billing_link: &'a str,
    pub links: Links<'a>,
    pub workspace_id: Option<Uuid>,
}

/// "Payments has used 80% of its December hours".
pub fn budget(g: &Budget) -> Email {
    let pct = if g.cap > 0 { ((g.used as f64 / g.cap as f64) * 100.0).round() as i64 } else { 100 };
    let shown = pct.clamp(0, 100);
    let subject = format!("{} has used {pct}% of its {} hours", g.group, g.month);
    let headline = format!("{} has used {pct}% of its hours for {}", g.group, g.month);
    let lead = if pct >= 100 {
        format!("{} of the {} hours set aside for the group. New tasks wait for an admin; running tasks carry on.", thousands(g.used), thousands(g.cap))
    } else {
        format!("{} of the {} hours set aside for the group. Nothing stops yet, and running tasks carry on.", thousands(g.used), thousands(g.cap))
    };
    let meter = format!(
        "<div style=\"margin:-10px 0 0;height:26px;font:500 11.5px {MONO};color:{INK};white-space:nowrap\"><span style=\"display:inline-block;margin-left:{shown}%;transform:translateX(-50%)\">Today · {pct}%</span></div>\
<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"border-collapse:separate;height:12px;border-radius:999px;background:{CHIP};border:1px solid {LINE};margin:0 0 8px;table-layout:fixed\"><tbody><tr>\
<td width=\"{shown}%\" style=\"width:{shown}%;padding:0;height:10px;line-height:0;font-size:0\"><div style=\"width:100%;height:10px;border-radius:999px;background-color:#ff9a6e;background-image:linear-gradient(90deg,#ffb38a,#ff7aa2)\"></div></td>\
<td style=\"padding:0;height:10px;line-height:0;font-size:0\"><div style=\"height:12px;margin:-1px 0;border-radius:0 999px 999px 0;background-image:repeating-linear-gradient(90deg,#ff7aa2aa 0 4px,transparent 4px 8px)\"></div></td></tr></tbody></table>"
    );
    let pace = g.runs_out.map(|d| format!("Dotted: at this pace, 100% on {}", esc(d))).unwrap_or_default();
    let axis = table(&format!("margin-bottom:18px;font-size:12px;color:{FAINT}"), &format!("<tr><td style=\"line-height:1.6\">1 {}</td><td align=\"right\" style=\"text-align:right;line-height:1.6\">{pace}</td></tr>", esc(&g.month[..g.month.len().min(3)])));
    let details = if g.details.is_empty() { String::new() } else { grey_box(&rows(g.details), "font-size:14px") };
    let inner = format!(
        "{}{}{meter}{axis}{details}{}{}{}",
        h2(&headline, "margin-bottom:10px"),
        p(&esc(&lead), false, ""),
        p("You can raise the group's share or move hours from a quieter group.", false, ""),
        btn(g.billing_link, "Adjust the budget"),
        btn2(g.billing_link, "See usage")
    );
    let body = format!(
        "{}{}{}",
        logo(g.workspace),
        card(&inside(Some(30), &inner)),
        foot(&format!("You get budget alerts as an Owner of {}. We send one at 80% and one at 100%.", g.workspace), &g.links)
    );
    let mut text = format!("{headline}\n\n{lead}");
    if let Some(d) = g.runs_out {
        text.push_str(&format!(" At this pace the group runs out around {d}."));
    }
    text.push('\n');
    for (k, v) in g.details {
        text.push_str(&format!("\n  {k:.<21} {v}"));
    }
    text.push_str(&format!("\n\nAdjust the budget:\n{}", g.billing_link));
    text.push_str(&text_foot(&g.links));
    let preview = format!("{} of {} hours.{}", thousands(g.used), thousands(g.cap), if pct >= 100 { " New tasks wait for an admin." } else { " Nothing stops yet." });
    with_unsub(email("budget", g.to, subject, &preview, body, text, g.workspace_id), &g.links)
}

// ---------------------------------------------------------------------------
// Receipt (receipt.tsx). Rendered for the gallery and tests only: sending
// waits on a payment provider (BLOCKED).
// ---------------------------------------------------------------------------

pub struct Receipt<'a> {
    pub to: &'a str,
    pub workspace: &'a str,
    /// "November".
    pub period: &'a str,
    pub number: &'a str,
    pub paid_on: &'a str,
    /// (what, amount in cents).
    pub lines: &'a [(String, i64)],
    pub tax_cents: i64,
    pub card: &'a str,
    pub billed_to: &'a str,
    pub pdf_link: &'a str,
    pub invoices_link: &'a str,
    pub links: Links<'a>,
}

fn money(cents: i64) -> String {
    format!("${}.{:02}", thousands(cents / 100), (cents % 100).abs())
}

pub fn receipt(r: &Receipt) -> Email {
    let total: i64 = r.lines.iter().map(|l| l.1).sum::<i64>() + r.tax_cents;
    let subject = format!("Receipt for {} · {}", r.period, money(total));
    let mut list: Vec<(&str, String)> = r.lines.iter().map(|(k, v)| (k.as_str(), money(*v))).collect();
    list.push(("Tax", money(r.tax_cents)));
    list.push(("Total", money(total)));
    let inner = format!(
        "{}{}{}{}{}{}",
        h2(&format!("{} paid", money(total)), "margin-bottom:6px"),
        p(&esc(&format!("Invoice {} · paid {}", r.number, r.paid_on)), true, ""),
        rows(&list),
        grey_box(&format!("{}<br>Billed to {}", esc(r.card), esc(r.billed_to)), "font-size:14px;margin-top:18px"),
        btn(r.pdf_link, "Download the PDF"),
        btn2(r.invoices_link, "All invoices")
    );
    let body = format!("{}{}{}", logo(r.workspace), card(&inside(Some(30), &inner)), foot("You get receipts as a billing contact.", &r.links));
    let mut text = format!("Receipt for {}\nInvoice {} · paid {}\n\n", r.period, r.number, r.paid_on);
    for (k, v) in &list {
        text.push_str(&format!("  {k:.<30} {v}\n"));
    }
    text.push_str(&format!("\nDownload the PDF:\n{}", r.pdf_link));
    text.push_str(&text_foot(&r.links));
    with_unsub(email("receipt", r.to, subject.clone(), &subject, body, text, None), &r.links)
}

// ---------------------------------------------------------------------------
// Account closed (deleted.tsx)
// ---------------------------------------------------------------------------

/// "Your account is deleted": the last email to that address, with the
/// restore link (good for 30 days, until `until`, "24 January").
pub fn deleted(to: &str, until: &str, restore_link: &str) -> Email {
    let subject = "Your account is deleted".to_owned();
    let box_ = format!(
        "<div style=\"background:{CHIP};border-radius:12px;padding:14px 18px;margin:4px 0 18px;font:500 15px {MONO};color:{INK};text-align:center\">30 days left to restore</div>"
    );
    let inner = format!(
        "{}{}{box_}{}{}",
        h2("Your account is deleted", "margin-bottom:10px"),
        p(&esc(&format!("Your personal tasks and keys are gone from view. You can still restore everything until {until}; after that it's deleted for good.")), false, ""),
        btn(restore_link, "Restore my account"),
        p("We'd love to know why you left. Just reply. A person reads every answer.", true, "margin-top:14px"),
    );
    let body = format!(
        "{}{}<div style=\"text-align:center;font-size:12px;line-height:1.6;color:{FAINT};padding:20px 16px 0\">This is the last email we send to this address.<br>{NAME} · Sent from a private cloud for your team's code</div>",
        logo(""),
        card(&inside(Some(30), &inner))
    );
    let text = format!(
        "Your account is deleted\n\nYour personal tasks and keys are gone from view. You can still restore everything until {until}; after that it's deleted for good.\n\nRestore my account:\n{restore_link}\n\nWe'd love to know why you left. Just reply. A person reads every answer."
    );
    email("account_deleted", to, subject, &format!("You can still restore everything until {until}."), body, text, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn links() -> Links<'static> {
        Links { settings: "https://app.example/settings?section=notifications", unsubscribe: Some("https://api.example/email/unsubscribe?t=abc") }
    }

    #[test]
    fn review_has_the_files_the_rest_and_a_real_unsubscribe() {
        let files = vec![("src/webhooks/refunds.ts".to_owned(), 148, 0), ("src/orders/status.ts".to_owned(), 36, 22)];
        let e = review(&Review {
            to: "a@b.example", workspace: "Kirana Labs", title: "Add refund webhooks", repo: "kirana-labs/billing-api", branch: "lc/refund-webhooks",
            relay: &[("planner", "Planned"), ("coder", "Wrote"), ("tester", "Tested"), ("reviewer", "Reviewed")],
            summary: &["Orders move to Refunded on their own.".into()], files: &files, total_files: 14, added: 590, removed: 70,
            tests: Some("46 tests pass.".into()), note: Some("the retry limit is a constant.".into()),
            review_link: "https://app.example/review/1", task_link: "https://app.example/chat/1", links: links(), workspace_id: None,
        });
        assert_eq!(e.subject, "Ready for review: Add refund webhooks");
        let h = e.html.as_deref().unwrap();
        assert!(h.contains("BILLING-API · LC/REFUND-WEBHOOKS"));
        assert!(h.contains("+12 more files") && h.contains("+406") && h.contains("−48"));
        assert!(h.contains("https://api.example/email/unsubscribe?t=abc"));
        assert!(e.text.contains("Unsubscribe from these: https://api.example/email/unsubscribe?t=abc"));
        assert_eq!(e.list_unsubscribe.as_deref(), Some("https://api.example/email/unsubscribe?t=abc"));
    }

    #[test]
    fn ask_lists_each_answer_with_its_link_and_a_way_into_the_task() {
        let answers = vec![("Move to version 16".to_owned(), "https://api.example/email/answer?t=1".to_owned()), ("Keep 13".to_owned(), "https://api.example/email/answer?t=2".to_owned())];
        let e = ask(&Ask {
            to: "a@b.example", workspace: "", agent: "Coder", agent_key: "coder", task: "Upgrade to React 19", repo: Some("kirana-labs/dukaan-web"),
            question: "Should I move to version 16?", answers: &answers, task_link: "https://app.example/chat/1", links: links(), workspace_id: None,
        });
        assert_eq!(e.subject, "The Coder has a question about Upgrade to React 19");
        let h = e.html.as_deref().unwrap();
        assert!(h.contains("Coder · Upgrade to React 19 · dukaan-web"));
        assert!(h.contains("answer?t=1") && h.contains("answer?t=2") && h.contains("Let me look at the task first"));
        assert!(e.text.contains("3  Let me look at the task first"));
    }

    #[test]
    fn weekly_budget_receipt_and_deleted_render() {
        let groups = vec![("Payments".to_owned(), 21), ("Storefront".to_owned(), 17)];
        let w = weekly(&Weekly {
            to: "o@b.example", workspace: "Kirana Labs", week_of: "14 December", merged: 64, median_minutes: Some(38), hours: (2310, Some(12000)),
            days: [11, 14, 9, 16, 12, 1, 1], groups: &groups, top_reviewer: Some(("Meera Iyer".into(), 18)), waiting: (3, 2),
            analytics_link: "https://app.example/analytics", inbox_link: "https://app.example/inbox", links: links(), why: "You get this every Monday as an Owner.", workspace_id: None,
        });
        assert_eq!(w.subject, "Kirana Labs this week: 64 pull requests merged");
        let h = w.html.as_deref().unwrap();
        assert!(h.contains("38 min") && h.contains("of 12,000 used") && h.contains("2,310 h") && h.contains("21 merged"));
        assert!(h.contains("3 tasks are waiting on a reviewer") && h.contains("the oldest for 2 days"));
        assert!(!h.contains("She ") && !h.contains("He "));
        let details = [("Top repository", "billing-api · 1,210 h".to_owned())];
        let g = budget(&Budget {
            to: "o@b.example", workspace: "Kirana Labs", group: "Payments", month: "December", used: 2496, cap: 3120, runs_out: Some("27 Dec"),
            details: &details, billing_link: "https://app.example/admin/billing", links: links(), workspace_id: None,
        });
        assert_eq!(g.subject, "Payments has used 80% of its December hours");
        assert!(g.html.as_deref().unwrap().contains("Today · 80%"));
        let lines = vec![("Team plan · 48 × $40".to_owned(), 192_000), ("Extra hours · 212 × $0.25".to_owned(), 5_300)];
        let r = receipt(&Receipt {
            to: "b@b.example", workspace: "Kirana Labs", period: "November", number: "LC-2026-1107", paid_on: "1 December 2026", lines: &lines, tax_cents: 0,
            card: "Visa ending 4242", billed_to: "Kirana Labs", pdf_link: "https://app.example/x.pdf", invoices_link: "https://app.example/admin/billing", links: links(),
        });
        assert_eq!(r.subject, "Receipt for November · $1,973.00");
        let d = deleted("d@b.example", "24 January", "https://api.example/account/restore/t");
        assert!(d.html.as_deref().unwrap().contains("Restore my account") && d.list_unsubscribe.is_none());
    }
}

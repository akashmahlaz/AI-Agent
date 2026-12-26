//! The emails the product sends, ported from the approved designs
//! (web/src/emails, site/emails.html): tables for layout, inline styles
//! only, a solid colour behind every gradient, the light palette at the
//! 600 px "wide" layout with the phone padding as a media query. Each has
//! a plain-text part with the same words.
//!
//! The designs cover the invite, the sign-up code and the new-device
//! alert. Emails they don't cover (password reset, password changed,
//! ownership handover, token notices, security alerts) use the same parts:
//! logo, card, heading, paragraphs, one button and the footer.

use uuid::Uuid;

use super::Email;

pub(super) const SANS: &str = "\"Geist\",ui-sans-serif,system-ui,-apple-system,sans-serif";
pub(super) const MONO: &str = "\"Geist Mono\",ui-monospace,Menlo,monospace";
pub(super) const NAME: &str = "lovecode";

// The design's light palette.
pub(super) const BG: &str = "#f4f2ef";
pub(super) const CARD: &str = "#ffffff";
pub(super) const INK: &str = "#14141a";
pub(super) const SOFT: &str = "#55565f";
pub(super) const FAINT: &str = "#8c8d96";
pub(super) const LINE: &str = "#ebe9e6";
pub(super) const CHIP: &str = "#f5f3f0";
pub(super) const HERO_BG: &str = "#fff1ea";
pub(super) const HERO_IMG: &str = "linear-gradient(120deg,#ffe6da 0%,#ffe3ee 48%,#e3eaff 100%)";
pub(super) const HERO_K: &str = "#8a4b33";
pub(super) const MAP: &str = "#eef1f6";

/// Kinds as stored, back to the static names `Email` carries.
pub fn kind_static(kind: &str) -> &'static str {
    const KINDS: [&str; 20] = [
        "invite", "invite_request", "ownership_transfer", "token_revoked", "token_ending", "verify", "password_reset", "password_changed", "new_device",
        "security_alert", "sso_domain", "test", "sign_in_code", "other",
        // Notices (notices.rs).
        "review", "ask", "weekly", "budget", "receipt", "account_deleted",
    ];
    KINDS.into_iter().find(|k| *k == kind).unwrap_or("other")
}

pub fn esc(s: &str) -> String {
    html_escape::encode_text(s).into_owned()
}
pub(super) fn attr(s: &str) -> String {
    html_escape::encode_double_quoted_attribute(s).into_owned()
}

/// A layout table with no spacing or borders.
pub(super) fn table(style: &str, inner: &str) -> String {
    format!("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"border-collapse:collapse;{style}\"><tbody>{inner}</tbody></table>")
}

/// The whole document: the page behind the email, a hidden preview line.
pub(super) fn page(subject: &str, preview: &str, inner: &str) -> String {
    format!(
        "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
<meta name=\"color-scheme\" content=\"light\"><title>{title}</title>\
<style>@media (max-width:480px){{td[data-email-body]{{padding:18px 12px 20px!important}}td[data-email-in]{{padding:20px 20px 24px!important}}td[data-email-hero]{{padding:22px 20px 18px!important}}h2{{font-size:22px!important}}}}</style></head>\
<body style=\"margin:0;padding:0;background:{BG}\">\
<div style=\"display:none;max-height:0;overflow:hidden;opacity:0\">{preview}</div>\
<center style=\"width:100%;background:{BG}\"><div style=\"max-width:600px;margin:0 auto\">{body}</div></center></body></html>",
        title = esc(subject),
        preview = esc(preview),
        body = table(&format!("background:{BG}"), &format!("<tr><td data-email-body=\"\" style=\"padding:28px 24px 26px;font:15px/1.6 {SANS};color:{INK};text-align:left\">{inner}</td></tr>")),
    )
}

/// The product's mark, a small rounded square of the sunrise colours.
fn mark() -> String {
    "<span style=\"display:inline-block;width:20px;height:20px;border-radius:6px;vertical-align:middle;background-color:#ff8a5c;background-image:conic-gradient(from 200deg,#ff8a5c,#ff5c8a,#7a8cff,#ffb35c,#ff8a5c);box-shadow:inset 0 0 0 4.5px #fff6\"></span>".into()
}

/// The logo line above the card, with the workspace on the right.
pub(super) fn logo(ws: &str) -> String {
    let right = if ws.is_empty() {
        String::new()
    } else {
        format!("<td align=\"right\" style=\"font:500 12px {SANS};letter-spacing:-.02em;color:{FAINT};vertical-align:middle;text-align:right\">{}</td>", esc(ws))
    };
    table(
        "",
        &format!(
            "<tr><td style=\"padding:0 8px 18px\">{}</td></tr>",
            table(
                "",
                &format!(
                    "<tr><td width=\"20\" style=\"width:20px;line-height:0;vertical-align:middle\">{}</td><td style=\"padding-left:8px;font:600 15px {SANS};letter-spacing:-.02em;color:{INK};vertical-align:middle\">{NAME}</td>{right}</tr>",
                    mark()
                )
            )
        ),
    )
}

pub(super) fn card(rows: &str) -> String {
    format!("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"border-collapse:separate;background:{CARD};border-radius:14px;overflow:hidden;border:1px solid {LINE}\"><tbody>{rows}</tbody></table>")
}

pub(super) fn h2(text: &str, style: &str) -> String {
    format!("<h2 style=\"margin:0;font:500 25px/1.22 {SANS};letter-spacing:-.025em;color:{INK};{style}\">{}</h2>", esc(text))
}

/// The coloured band at the top of a card: a small label and the headline.
pub(super) fn hero(k: &str, title: &str) -> String {
    format!(
        "<tr><td data-email-hero=\"\" style=\"background-color:{HERO_BG};background-image:{HERO_IMG};padding:28px 36px 24px\"><div style=\"font:500 12px {MONO};color:{HERO_K};letter-spacing:.02em;margin-bottom:8px\">{}</div>{}</td></tr>",
        esc(k),
        h2(title, "")
    )
}

/// The card's text area.
pub(super) fn inside(top: Option<u32>, inner: &str) -> String {
    format!("<tr><td data-email-in=\"\" style=\"padding:{}px 36px 30px 36px\">{inner}</td></tr>", top.unwrap_or(26))
}

/// A paragraph; `html` is already escaped.
pub(super) fn p(html: &str, small: bool, style: &str) -> String {
    let colour = if small { FAINT } else { SOFT };
    let size = if small { "font-size:13px;" } else { "" };
    format!("<p style=\"margin:0 0 14px;color:{colour};{size}{style}\">{html}</p>")
}

/// Bold words inside a paragraph.
pub(super) fn b(text: &str) -> String {
    format!("<b style=\"color:{INK};font-weight:500\">{}</b>", esc(text))
}

pub(super) fn btn(href: &str, label: &str) -> String {
    format!(
        "<a href=\"{}\" style=\"display:inline-block;background:{INK};color:#ffffff;text-decoration:none;font-weight:500;font-size:15px;padding:12px 20px;border-radius:10px;margin:6px 0 4px\">{}</a>",
        attr(href),
        esc(label)
    )
}

pub(super) fn btn2(href: &str, label: &str) -> String {
    format!(
        "<a href=\"{}\" style=\"display:inline-block;color:{INK};text-decoration:none;font-weight:500;font-size:14.5px;padding:11px 16px;border-radius:10px;border:1px solid {LINE};margin:6px 0 4px 6px\">{}</a>",
        attr(href),
        esc(label)
    )
}

pub(super) fn hr() -> String {
    format!("<div style=\"border-top:1px solid {LINE};margin:22px 0;height:0;line-height:0;font-size:0\"></div>")
}

/// Label and value lines, as in a receipt.
pub(super) fn rows(list: &[(&str, String)]) -> String {
    let n = list.len();
    let tr: String = list
        .iter()
        .enumerate()
        .map(|(i, (k, v))| {
            let border = if i + 1 == n { "0".to_owned() } else { format!("1px solid {LINE}") };
            let cell = format!("padding:7px 0;border-bottom:{border};font-size:14px;line-height:1.6;vertical-align:top");
            format!("<tr><td style=\"{cell};color:{SOFT};padding-right:14px\">{}</td><td align=\"right\" style=\"{cell};color:{INK};text-align:right\">{}</td></tr>", esc(k), esc(v))
        })
        .collect();
    table("", &tr)
}

/// The footer under the card: why this was sent and how to stop it.
fn foot(why: &str, base: &str, extra: &str) -> String {
    let link = format!("color:{FAINT};text-decoration:underline");
    let settings = attr(&format!("{base}/settings"));
    format!(
        "<div style=\"text-align:center;font-size:12px;line-height:1.6;color:{FAINT};padding:20px 16px 0\">{why}<br><a href=\"{settings}\" style=\"{link}\">Email settings</a> · <a href=\"{settings}\" style=\"{link}\">Unsubscribe from these</a>{extra}<br>{NAME} · Sent from a private cloud for your team's code</div>"
    )
}

pub(super) fn email(kind: &'static str, to: &str, subject: String, preview: &str, body: String, text: String, workspace_id: Option<Uuid>) -> Email {
    Email { kind, to: to.to_owned(), html: Some(page(&subject, preview, &body)), subject, text, workspace_id, list_unsubscribe: None }
}

/// A short email with one button: the shape of the emails the designs
/// don't draw (handover, token notices, alerts). The first line is the
/// heading's preview; `button` is (label, link).
pub fn simple(kind: &'static str, to: &str, subject: String, lines: &[String], button: (&str, &str), workspace_id: Option<Uuid>) -> Email {
    let (label, link) = button;
    let base = origin_of(link);
    let paras: String = lines.iter().map(|l| p(&esc(l), false, "")).collect();
    let body = format!(
        "{}{}{}",
        logo(""),
        card(&inside(Some(30), &format!("{}{paras}{}", h2(&subject, "margin-bottom:10px"), btn(link, label)))),
        foot(&format!("{NAME} sent this about your account."), &base, "")
    );
    let mut text = format!("{subject}\n\n{}", lines.join("\n\n"));
    text.push_str(&format!("\n\n{label}:\n{link}\n"));
    email(kind, to, subject, lines.first().map(String::as_str).unwrap_or(""), body, text, workspace_id)
}

/// "https://app.example" from a link into the app.
pub(super) fn origin_of(link: &str) -> String {
    url::Url::parse(link).ok().map(|u| u.origin().ascii_serialization()).unwrap_or_default()
}

// ---------------------------------------------------------------------------
// The designed emails
// ---------------------------------------------------------------------------

pub struct Invite<'a> {
    pub to: &'a str,
    pub inviter: &'a str,
    pub inviter_email: Option<&'a str>,
    pub workspace: &'a str,
    pub role: &'a str,
    pub groups: &'a [String],
    pub repos: &'a [String],
    /// Up to five people already there, as (initials, colour), and how many in all.
    pub people: &'a [(String, String)],
    pub people_count: i64,
    /// "1 January".
    pub expires: &'a str,
    pub link: &'a str,
    pub workspace_id: Uuid,
}

fn list_words(items: &[String], bold: bool) -> String {
    let w: Vec<String> = items.iter().map(|s| if bold { b(s) } else { esc(s) }).collect();
    match w.len() {
        0 => String::new(),
        1 => w[0].clone(),
        n => format!("{} and {}", w[..n - 1].join(", "), w[n - 1]),
    }
}

/// "Meera invited you to work with Kirana Labs" (invite.tsx).
pub fn invite(i: &Invite) -> Email {
    let first = i.inviter.split_whitespace().next().unwrap_or(i.inviter);
    let subject = format!("{} invited you to {}", i.inviter, i.workspace);
    let base = origin_of(i.link);
    let av = |first: bool, bg: &str, ink: &str, weight: u32| {
        format!(
            "display:inline-block;width:34px;height:34px;border-radius:50%;text-align:center;vertical-align:top;font:{weight} 12.5px/30px {SANS};color:{ink};border:2px solid {CARD};margin-left:{}px;background:{bg}",
            if first { 0 } else { -8 }
        )
    };
    let mut stack: String = i.people.iter().take(5).enumerate().map(|(n, (ini, bg))| format!("<span style=\"{}\">{}</span>", av(n == 0, bg, "#fff", 600), esc(ini))).collect();
    let more = i.people_count - i.people.len().min(5) as i64;
    if more > 0 {
        stack.push_str(&format!("<span style=\"{}\">+{more}</span>", av(stack.is_empty(), CHIP, SOFT, 500)));
    }
    let stack = if stack.is_empty() { String::new() } else { format!("<div style=\"margin:2px 0 14px;font-size:0;line-height:0\">{stack}</div>") };
    let group_part = if i.groups.is_empty() { String::new() } else { format!(" the {} group{}", list_words(i.groups, true), if i.groups.len() > 1 { "s" } else { "" }) };
    let repo_part = if i.repos.is_empty() { "start tasks".to_owned() } else { format!("start tasks in {}", list_words(i.repos, true)) };
    let joins = if group_part.is_empty() { format!("You'll join {} as a {}.", b(i.workspace), b(i.role)) } else { format!("You'll join{group_part} as a {}.", b(i.role)) };
    let lead = format!("{joins} You can {repo_part}, review what the agents write and open pull requests.");
    let safe = "Every task runs in its own private workspace. Nothing reaches GitHub until a person opens the pull request.";
    let fine = format!("This invitation is for {} and expires on {}.", i.to, i.expires);
    let who = match i.inviter_email {
        Some(e) => format!("{} ({e}) sent this invitation.", i.inviter),
        None => format!("{} sent this invitation.", i.inviter),
    };
    let hero_title = format!("{first} invited you to work with {}", i.workspace);
    let body = format!(
        "{}{}{}",
        logo(i.workspace),
        card(&format!(
            "{}{}",
            hero("INVITATION", &hero_title),
            inside(None, &format!("{stack}{}{}{}{}", p(&lead, false, ""), p(safe, false, ""), btn(i.link, &format!("Join {}", i.workspace)), p(&esc(&fine), true, "margin-top:14px")))
        )),
        foot(&esc(&who), &base, &format!(" · <a href=\"{}\" style=\"color:{FAINT};text-decoration:underline\">Not you? Ignore it</a>", attr(i.link)))
    );
    let plain = |s: &str| s.to_owned();
    let lead_text = format!(
        "{} You can {}, review what the agents write and open pull requests.",
        if i.groups.is_empty() { format!("You'll join {} as a {}.", i.workspace, i.role) } else { format!("You'll join the {} group{} as a {}.", list_plain(i.groups), if i.groups.len() > 1 { "s" } else { "" }, i.role) },
        if i.repos.is_empty() { "start tasks".to_owned() } else { format!("start tasks in {}", list_plain(i.repos)) }
    );
    let text = format!("{hero_title}\n\n{lead_text}\n\n{safe}\n\nJoin {}:\n{}\n\n{fine}\n\n{}", i.workspace, i.link, plain(&who));
    email("invite", i.to, subject, &format!("{lead_text}"), body, text, Some(i.workspace_id))
}

fn list_plain(items: &[String]) -> String {
    match items.len() {
        0 => String::new(),
        1 => items[0].clone(),
        n => format!("{} and {}", items[..n - 1].join(", "), items[n - 1]),
    }
}

/// "Your code is 482 913": the sign-up code (verify.tsx).
pub fn verify(to: &str, code: &str, link: &str) -> Email {
    let spaced = format!("{} {}", &code[..3.min(code.len())], &code[3.min(code.len())..]);
    let subject = format!("Your code is {spaced}");
    let base = origin_of(link);
    let boxes: String = code
        .chars()
        .enumerate()
        .map(|(i, d)| {
            let mr = if i == 5 { 0 } else if i == 2 { 18 } else { 8 };
            format!(
                "<span style=\"display:inline-block;width:46px;height:56px;border-radius:10px;background:{CHIP};border:1px solid {LINE};text-align:center;font:500 26px/54px {MONO};color:{INK};vertical-align:top;margin-right:{mr}px\">{d}</span>"
            )
        })
        .collect();
    let inner = format!(
        "{}{}<div aria-label=\"Code {code}\" style=\"margin:6px 0 16px;font-size:0;line-height:0;white-space:nowrap\">{boxes}</div>{}{}",
        h2("Verify your email", "margin-bottom:10px"),
        p("Enter this code on the sign-up page. It works for the next 10 minutes.", false, ""),
        hr(),
        p(
            &format!(
                "Or <a href=\"{}\" style=\"color:inherit;text-decoration:underline\">verify on the sign-up page</a> on this device. If you didn't try to sign up, you can ignore this. Nobody can use your email without this code.",
                attr(link)
            ),
            true,
            "margin:0"
        )
    );
    let body = format!("{}{}{}", logo(""), card(&inside(Some(32), &inner)), foot(&format!("You asked for this code at {NAME}."), &base, ""));
    let text = format!(
        "Verify your email\n\nEnter this code on the sign-up page. It works for the next 10 minutes.\n\n    {spaced}\n\nOr verify on the sign-up page on this device:\n{link}\n\nIf you didn't try to sign up, you can ignore this. Nobody can use your email without this code."
    );
    email("verify", to, subject, "Enter it on the sign-up page to verify your email. It works for 10 minutes.", body, text, None)
}

pub struct Device<'a> {
    pub to: &'a str,
    /// "Chrome on Windows".
    pub device: &'a str,
    /// The network address it came from.
    pub ip: &'a str,
    /// "Today at 07:58 UTC".
    pub when: &'a str,
    /// "A password", "Google".
    pub method: &'a str,
    pub settings_link: &'a str,
    /// Signed one-click links: sign that session out, or trust the device.
    pub not_me_link: &'a str,
    pub was_me_link: &'a str,
}

/// "A new device signed in to your account" (device.tsx).
pub fn device(d: &Device) -> Email {
    let subject = format!("New sign-in from {}", d.device);
    let base = origin_of(d.settings_link);
    let details = [("Device", d.device.to_owned()), ("Network address", d.ip.to_owned()), ("When", d.when.to_owned()), ("Signed in with", d.method.to_owned())];
    let map = format!(
        "<div aria-hidden=\"true\" style=\"width:108px;height:84px;border-radius:12px;overflow:hidden;box-sizing:border-box;background-color:{MAP};background-image:linear-gradient({LINE} 1px,transparent 1px),linear-gradient(90deg,{LINE} 1px,transparent 1px);background-size:14px 14px;padding-top:32.64px;padding-left:52%;line-height:0;font-size:0\"><span style=\"display:inline-block;width:12px;height:12px;margin-left:-6px;border-radius:50%;background:#3b6cff;box-shadow:0 0 0 4px #3b6cff33\"></span></div>"
    );
    let detail_table = table(
        "margin:4px 0 18px",
        &format!("<tr><td width=\"108\" style=\"width:108px;vertical-align:middle\">{map}</td><td width=\"16\" style=\"width:16px;font-size:0;line-height:0\"></td><td style=\"vertical-align:middle\">{}</td></tr>", rows(&details)),
    );
    let inner = format!(
        "{}{}{detail_table}<div>{}{}</div>{}",
        h2("A new device signed in to your account", "margin-bottom:10px"),
        p("If this was you, there's nothing to do. If not, sign it out now. Your tasks and repositories stay safe either way.", false, ""),
        btn(d.not_me_link, "This wasn't me"),
        btn2(d.was_me_link, "Yes, it was me"),
        p("The address is the network the sign-in came from.", true, "margin-top:14px")
    );
    let body = format!("{}{}{}", logo(""), card(&inside(Some(30), &inner)), foot("We send this for every new device, for your safety. It can't be turned off.", &base, ""));
    let text = format!(
        "A new device signed in to your account\n\nIf this was you, there's nothing to do. If not, sign it out now. Your tasks and repositories stay safe either way.\n\n  Device ............ {}\n  Network address ... {}\n  When .............. {}\n  Signed in with .... {}\n\nThis wasn't me, sign it out:\n{}\n\nYes, it was me:\n{}",
        d.device, d.ip, d.when, d.method, d.not_me_link, d.was_me_link
    );
    email("new_device", d.to, subject, &format!("{}. If this was you, there is nothing to do.", d.when), body, text, None)
}

/// The password reset link. No design draws this email; it is built in the
/// sign-up code's style (verify.tsx).
pub fn password_reset(to: &str, link: &str) -> Email {
    let subject = "Reset your password".to_owned();
    let base = origin_of(link);
    let inner = format!(
        "{}{}{}{}{}",
        h2("Reset your password", "margin-bottom:10px"),
        p("Press the button to choose a new password. The link works once, for the next 30 minutes.", false, ""),
        btn(link, "Choose a new password"),
        hr(),
        p("If you didn't ask for this, you can ignore it. Your password stays the same, and nobody can change it without this link.", true, "margin:0")
    );
    let body = format!("{}{}{}", logo(""), card(&inside(Some(32), &inner)), foot(&format!("Someone asked to reset the password for this email at {NAME}."), &base, ""));
    let text = format!(
        "Reset your password\n\nOpen this link to choose a new password. It works once, for the next 30 minutes.\n\n{link}\n\nIf you didn't ask for this, you can ignore it. Your password stays the same, and nobody can change it without this link."
    );
    email("password_reset", to, subject, "The link works once, for the next 30 minutes.", body, text, None)
}

/// After a reset: the account's owner hears about it.
pub fn password_changed(to: &str, settings_link: &str) -> Email {
    simple(
        "password_changed",
        to,
        "Your password was changed".into(),
        &[
            "The password for your account was just changed, and every other device was signed out.".into(),
            "If this wasn't you, reset it again now and check your sessions.".into(),
        ],
        ("Check your sessions", settings_link),
        None,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn simple_renders_text_and_escaped_html() {
        let e = simple("invite", "a@b.example", "Join <x>".into(), &["Hi <b>".into()], ("Open", "https://x.example/i?a=1&b=2"), None);
        assert!(e.text.contains("https://x.example/i?a=1&b=2"));
        let html = e.html.unwrap();
        assert!(html.contains("Hi &lt;b&gt;"));
        assert!(html.contains("a=1&amp;b=2"));
        assert!(html.contains("https://x.example/settings"));
    }

    #[test]
    fn the_code_email_shows_the_code_in_boxes_and_in_text() {
        let e = verify("a@b.example", "482913", "https://app.example/verify");
        assert_eq!(e.subject, "Your code is 482 913");
        assert!(e.text.contains("    482 913"));
        let html = e.html.unwrap();
        assert_eq!(html.matches("font:500 26px/54px").count(), 6);
        assert!(html.contains("Verify your email"));
    }

    #[test]
    fn the_invite_names_groups_repos_and_the_inviter() {
        let groups = vec!["Payments".to_owned()];
        let repos = vec!["billing-api".to_owned(), "kirana-app".to_owned()];
        let people = vec![("MI".to_owned(), "#d9668f".to_owned())];
        let e = invite(&Invite {
            to: "rohan@kirana.example",
            inviter: "Meera Iyer",
            inviter_email: Some("meera@kirana.example"),
            workspace: "Kirana Labs",
            role: "Member",
            groups: &groups,
            repos: &repos,
            people: &people,
            people_count: 48,
            expires: "1 January",
            link: "https://app.example/invite/abc",
            workspace_id: Uuid::nil(),
        });
        assert_eq!(e.subject, "Meera Iyer invited you to Kirana Labs");
        assert!(e.text.contains("You'll join the Payments group as a Member. You can start tasks in billing-api and kirana-app"));
        let html = e.html.unwrap();
        assert!(html.contains("Meera invited you to work with Kirana Labs") && html.contains("+47") && html.contains("INVITATION"));
    }

    #[test]
    fn unknown_kinds_map_to_other() {
        assert_eq!(kind_static("verify"), "verify");
        assert_eq!(kind_static("x"), "other");
    }
}

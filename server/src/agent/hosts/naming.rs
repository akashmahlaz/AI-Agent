//! What an app is called. A project starts with the first message as its
//! name ("create a website for my tea stall"), which makes a poor address;
//! the app itself usually says better.

use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;

use super::pack;

const MOST: usize = 40;

/// Titles and package names that tools put there.
fn stock(name: &str) -> bool {
    let n = name.to_lowercase().replace(['-', '_'], " ");
    matches!(
        n.trim(),
        "" | "app" | "my app" | "web" | "website" | "site" | "frontend" | "client" | "home" | "homepage" | "index" | "document" | "untitled" | "welcome" | "landing page" | "project" | "my project" | "next app" | "create next app" | "react app" | "vite" | "vite app" | "vite project" | "vite react" | "vite + react" | "vite + react + ts" | "tanstack start starter" | "astro" | "starter" | "temp" | "test" | "workspace"
    )
}

/// "Ravi Chai — Fresh tea in Pune" is called "Ravi Chai".
fn from_title(title: &str) -> Option<String> {
    let t = title.replace("&amp;", "&").replace("&#39;", "'").replace("&quot;", "\"").replace("&mdash;", "—").replace("&ndash;", "–").replace("&middot;", "·").replace("&nbsp;", " ");
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut parts = vec![t.as_str()];
    for sep in [" — ", " – ", " | ", " · ", " - ", ": "] {
        parts = parts.into_iter().flat_map(|p| p.split(sep)).collect();
    }
    let name = parts.into_iter().map(str::trim).find(|p| !stock(p) && !p.contains(['{', '<', '$']))?;
    (name.chars().count() <= MOST).then(|| name.to_owned())
}

fn read(path: &Path) -> Option<String> {
    if std::fs::metadata(path).ok()?.len() > 1 << 20 {
        return None;
    }
    std::fs::read_to_string(path).ok()
}

/// The name the app gives itself, from its page's title or its package.
pub fn of_app(root: &Path) -> Option<String> {
    static TITLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap());
    static META: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?s)\b(?:title|default)\s*:\s*(?:"([^"\n]+)"|'([^'\n]+)'|`([^`\n]+)`)"#).unwrap());
    let at = root.join(pack::app(root)?.dir);
    for f in ["index.html", "public/index.html", "src/app.html", "src/layouts/Layout.astro", "src/pages/index.astro"] {
        if let Some(n) = read(&at.join(f)).and_then(|t| from_title(&TITLE.captures(&t)?[1])) {
            return Some(n);
        }
    }
    for f in ["app/layout.tsx", "app/layout.jsx", "app/layout.js", "src/app/layout.tsx", "src/app/layout.jsx", "src/app/layout.js", "app/page.tsx", "src/app/page.tsx", "src/routes/__root.tsx", "nuxt.config.ts"] {
        let Some(t) = read(&at.join(f)) else { continue };
        if let Some(n) = META.captures_iter(&t).filter_map(|c| (1..=3).find_map(|i| c.get(i))).find_map(|m| from_title(m.as_str())) {
            return Some(n);
        }
    }
    let pkg: serde_json::Value = serde_json::from_str(&read(&at.join("package.json"))?).ok()?;
    let name = pkg["name"].as_str()?.rsplit('/').next()?;
    (!stock(name) && name.chars().count() <= MOST).then(|| name.to_owned())
}

/// A request without its "please make me a website for": what is left names
/// it well enough until the app has a title.
pub fn of_request(text: &str) -> String {
    const LEAD: &[&str] = &[
        "hi", "hey", "hello", "please", "pls", "can", "could", "you", "i", "we", "want", "need", "would", "like", "to", "create", "make", "build", "design", "develop", "generate", "write", "give", "me", "us", "a", "an", "the", "my", "our", "new", "small", "simple", "nice", "beautiful", "modern", "one", "single", "page", "one-page", "single-page", "landing", "website", "websites", "web", "site", "app", "application", "for", "of", "about", "ek", "mujhe", "mere", "meri", "liye", "bana", "banao", "bnao",
    ];
    const TAIL: &[&str] = &["in", "for", "of", "the", "a", "an", "and", "with", "to", "which", "that", "on", "at", "by", "website", "site", "app"];
    let line = text.trim().split(['\n', '.', ',', ':', ';', '!', '?']).find(|p| !p.trim().is_empty()).unwrap_or_default();
    let mut words: Vec<&str> = line.split_whitespace().skip_while(|w| LEAD.contains(&w.to_lowercase().as_str())).collect();
    words.truncate(4);
    while words.last().is_some_and(|w| TAIL.contains(&w.to_lowercase().as_str())) {
        words.pop();
    }
    let name: String = words.join(" ").chars().take(MOST).collect();
    let mut c = name.chars();
    match c.next() {
        Some(f) => f.to_uppercase().chain(c).collect(),
        None => text.trim().chars().take(MOST).collect::<String>().trim().to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_and_requests() {
        for (t, n) in [("Ravi Chai — Fresh Tea Stall", Some("Ravi Chai")), ("Home | Punjab Hearts", Some("Punjab Hearts")), ("Tom &amp; Co", Some("Tom & Co")), ("Vite + React + TS", None), ("{{ title }}", None)] {
            assert_eq!(from_title(t).as_deref(), n, "{t}");
        }
        for (t, n) in [
            ("create a website for dating in punjab", "Dating in punjab"),
            ("create website for real estate in dubai", "Real estate in dubai"),
            ("Create a website for ride hailing app in new zealand", "Ride hailing"),
            ("Make a small one-page site for my tea stall, Ravi Chai: three teas", "Tea stall"),
            ("website", "website"),
            ("चाय की दुकान", "चाय की दुकान"),
        ] {
            assert_eq!(of_request(t), n, "{t}");
        }
    }

    #[test]
    fn the_app_names_itself() {
        let at = std::env::temp_dir().join(format!("lc-naming-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(at.join("app")).unwrap();
        std::fs::write(at.join("package.json"), r#"{"name":"my-app","scripts":{"dev":"next dev","build":"next build"},"dependencies":{"next":"16"}}"#).unwrap();
        assert_eq!(of_app(&at), None);
        std::fs::write(at.join("app/layout.tsx"), "export const metadata = { title: { default: 'Kirana Now', template: '%s' } }").unwrap();
        assert_eq!(of_app(&at).as_deref(), Some("Kirana Now"));
        std::fs::remove_dir_all(&at).unwrap();
        std::fs::create_dir_all(&at).unwrap();
        std::fs::write(at.join("index.html"), "<html><head><title>\n Punjab Hearts | Dating </title>").unwrap();
        assert_eq!(of_app(&at).as_deref(), Some("Punjab Hearts"));
        std::fs::remove_dir_all(&at).unwrap();
    }
}

//! The app a new website starts from (`start_app`): TanStack Start, with
//! versions that are known to work together and a lockfile, so an agent
//! starts at the first page and not at a page of configuration. The files are
//! `server/templates/tanstack-start`, built and typed as they are.

use std::path::Path;

use anyhow::{Context, Result, bail};
use serde_json::{Value, json};

use super::sandbox;

macro_rules! files {
    ($($to:literal = $from:literal),* $(,)?) => {
        &[$(($to, include_bytes!(concat!("../../templates/tanstack-start/", $from)).as_slice())),*]
    };
}

// `gitignore` under its own name would hide files of this repository.
const FILES: &[(&str, &[u8])] = files![
    "AGENTS.md" = "AGENTS.md",
    "biome.json" = "biome.json",
    "components.json" = "components.json",
    "drizzle.config.ts" = "drizzle.config.ts",
    ".env.example" = "env.example",
    ".gitignore" = "gitignore",
    "package-lock.json" = "package-lock.json",
    "package.json" = "package.json",
    "public/icon.svg" = "public/icon.svg",
    "src/components/ui/button.tsx" = "src/components/ui/button.tsx",
    "src/components/ui/input.tsx" = "src/components/ui/input.tsx",
    "src/components/ui/label.tsx" = "src/components/ui/label.tsx",
    "src/components/ui/select.tsx" = "src/components/ui/select.tsx",
    "src/components/ui/slider.tsx" = "src/components/ui/slider.tsx",
    "src/components/ui/switch.tsx" = "src/components/ui/switch.tsx",
    "src/components/ui/textarea.tsx" = "src/components/ui/textarea.tsx",
    "src/db-collections/index.ts" = "src/db-collections/index.ts",
    "src/db/index.ts" = "src/db/index.ts",
    "src/db/schema.ts" = "src/db/schema.ts",
    "src/env.ts" = "src/env.ts",
    "src/integrations/tanstack-query/root-provider.tsx" = "src/integrations/tanstack-query/root-provider.tsx",
    "src/integrations/themer/provider.tsx" = "src/integrations/themer/provider.tsx",
    "src/integrations/trpc/init.ts" = "src/integrations/trpc/init.ts",
    "src/integrations/trpc/react.ts" = "src/integrations/trpc/react.ts",
    "src/integrations/trpc/router.ts" = "src/integrations/trpc/router.ts",
    "src/lib/auth-client.ts" = "src/lib/auth-client.ts",
    "src/lib/auth.ts" = "src/lib/auth.ts",
    "src/lib/utils.ts" = "src/lib/utils.ts",
    "src/orpc/client.ts" = "src/orpc/client.ts",
    "src/orpc/router/index.ts" = "src/orpc/router/index.ts",
    "src/router.tsx" = "src/router.tsx",
    "src/routeTree.gen.ts" = "src/routeTree.gen.ts",
    "src/routes/__root.tsx" = "src/routes/__root.tsx",
    "src/routes/api.$.ts" = "src/routes/api.$.ts",
    "src/routes/api.rpc.$.ts" = "src/routes/api.rpc.$.ts",
    "src/routes/api.trpc.$.ts" = "src/routes/api.trpc.$.ts",
    "src/routes/api/auth/$.ts" = "src/routes/api/auth/$.ts",
    "src/routes/index.tsx" = "src/routes/index.tsx",
    "src/routes/mcp.ts" = "src/routes/mcp.ts",
    "src/styles.css" = "src/styles.css",
    "tsconfig.json" = "tsconfig.json",
    "vite.config.ts" = "vite.config.ts",
];

pub fn tool_definition() -> Value {
    json!({ "type": "function", "function": {
        "name": "start_app",
        "description": "Start a new website or web app from a working TanStack Start project (React, TypeScript, Tailwind CSS 4, shadcn/ui, server rendering, with Better Auth, Drizzle, tRPC, oRPC, forms, tables and AI ready to use). Use it when a new site or app is asked for and neither the person nor the code names another framework. It writes the files. Its look is a blank placeholder: design the project's own.",
        "parameters": {
            "type": "object",
            "properties": {
                "dir": { "type": "string", "description": "The folder to put it in, relative to the workspace. Default: the workspace itself." },
                "name": { "type": "string", "description": "The package's name, like `corner-bakery`." }
            }
        }
    } })
}

pub async fn tool(ws: &super::files::Workspace, input: &Value) -> Result<Value> {
    let dir = input["dir"].as_str().unwrap_or("").trim().trim_matches('/');
    let dir = if dir == "." { "" } else { dir };
    let to = ws.resolve(if dir.is_empty() { "." } else { dir })?;
    let name = package_name(input["name"].as_str().unwrap_or("app"));
    let (ws, inside) = (ws.clone(), dir.to_owned());
    tokio::task::spawn_blocking(move || put(&to, &name, |rel| ws.resolve(&if inside.is_empty() { rel.to_owned() } else { format!("{inside}/{rel}") }))).await??;
    Ok(json!({
        "dir": if dir.is_empty() { "." } else { dir },
        "files": FILES.iter().map(|(p, _)| *p).filter(|p| *p != "package-lock.json").collect::<Vec<_>>(),
        "guide": guide(),
        "next": format!("{} Then design the look in src/styles.css and the pages in src/routes.", ready()),
    }))
}

fn guide() -> String {
    String::from_utf8_lossy(FILES.iter().find(|(p, _)| *p == "AGENTS.md").map_or(&[][..], |f| f.1)).into_owned()
}

/// How the app is run and checked on this machine.
fn ready() -> &'static str {
    if sandbox::kit().is_some() {
        "Its packages are installed already, so don't run an install. To add one, use npm if `command -v npm` finds it; if not, write the app with the packages that are here. Call show_preview now: the person watches the app change as you write. Check your work with `oj typecheck --noEmit` (it takes a second and needs no Node) and with show_preview, which also tells what went wrong in the browser."
    } else {
        "Run `npm install` there. When the pages are written, run `npm run check`, then show_preview."
    }
}

/// Puts the app in an empty workspace the moment someone asks for one, so
/// that it already runs while the agent still thinks. Only with the kit:
/// without its packages there is nothing to show yet.
pub async fn begin(ws: &super::files::Workspace, asked: &str) -> bool {
    if sandbox::kit().is_none() || !wants_app(asked) {
        return false;
    }
    let ws = ws.clone();
    tokio::task::spawn_blocking(move || {
        let empty = std::fs::read_dir(ws.root()).is_ok_and(|mut d| d.next().is_none());
        empty && put(ws.root(), "app", |rel| ws.resolve(rel)).inspect_err(|e| tracing::warn!("a new app couldn't be placed: {e:#}")).is_ok()
    })
    .await
    .unwrap_or(false)
}

/// What the agent is told while the app is as it was placed.
pub fn note(root: &Path) -> Option<String> {
    let first = FILES.iter().find(|(p, _)| *p == "src/routes/index.tsx")?;
    let now = std::fs::read(root.join(first.0)).ok()?;
    (now == first.1).then(|| {
        format!(
            "\n\n<newApp>\nA new TanStack Start app is already in the workspace, and the person sees it running beside the chat: a page that says it is taking shape. Don't call `start_app`; build in it. {} Put a first visible version of the start page in place early, then go on: each saved file shows at once. If they asked for something this app doesn't fit, remove its files and begin as they asked.\n\n{}\n</newApp>",
            ready(),
            guide()
        )
    })
}

/// Whether someone's first words ask for a website or a web app, in English
/// or in Hindi written with Latin letters. When unsure, no: the agent can
/// still begin one itself.
fn wants_app(asked: &str) -> bool {
    let text = asked.to_lowercase();
    let words: Vec<&str> = text.split(|c: char| !c.is_alphanumeric() && !matches!(c, '-' | '.' | '+' | '#')).map(|w| w.trim_matches(['.', '-'])).filter(|w| !w.is_empty()).take(400).collect();
    let has = |list: &[&str]| words.iter().any(|w| list.contains(w));
    let says = |list: &[&str]| list.iter().any(|p| format!(" {} ", words.join(" ")).contains(&format!(" {p} ")));
    // Another way of building it was named, or it isn't for the web.
    let other = has(&[
        "next.js", "nextjs", "next", "nuxt", "vue", "svelte", "sveltekit", "angular", "astro", "remix", "gatsby", "solid", "solidjs", "qwik", "ember", "django", "flask", "fastapi", "rails", "laravel", "php", "wordpress",
        "shopify", "python", "rust", "golang", "java", "kotlin", "swift", "swiftui", "flutter", "dart", "expo", "android", "ios", "iphone", "electron", "tauri", "unity", "godot", "cli", "bot", "script", "extension", "c#", "c++",
        ".net", "express", "fastify", "jquery", "htmx", "elixir", "phoenix",
    ]) || says(&["react native", "mobile app", "desktop app", "plain html", "vanilla js", "vanilla javascript", "single html", "html file", "index.html", "spring boot"]);
    // A question, or work on something that exists.
    let about = words.first().is_some_and(|w| ["how", "why", "what", "which", "who", "when", "where", "explain", "fix", "review", "debug", "compare", "summarize", "kya", "kaise", "kyu", "kyun"].contains(w))
        || says(&["this website", "this site", "this app", "my website", "my site", "my app", "existing app", "existing site"]);
    if other || about || text.contains("://") {
        return false;
    }
    let make = has(&["build", "make", "create", "design", "develop", "generate", "start", "need", "want", "code", "launch", "banao", "banado", "bnao", "bnado", "bana", "bna", "banana", "bnana", "banani", "banaiye", "banaye", "chahiye", "chaiye"]);
    let site = has(&["website", "webapp", "web-app", "portfolio", "homepage", "ecommerce", "e-commerce", "storefront"]) || says(&["web site", "web app", "landing page", "web page", "home page", "online store", "online shop"]);
    let thing = has(&["app", "site", "dashboard", "store", "shop", "blog", "saas", "clone", "game", "todo", "tracker", "calculator", "marketplace", "crm", "platform", "quiz", "planner"]);
    // `A landing page for my bakery` needs no verb.
    (make && (site || thing)) || (site && words.len() <= 40)
}

/// Writes the files, or none when one of them is already there.
fn put(to: &Path, name: &str, resolve: impl Fn(&str) -> Result<std::path::PathBuf>) -> Result<()> {
    if let Some((taken, _)) = FILES.iter().find(|(p, _)| !matches!(*p, ".gitignore" | "AGENTS.md") && to.join(p).exists()) {
        bail!("`{taken}` is already there, so this isn't a new app. Work with what the project has, or name an empty folder in `dir`.");
    }
    for (path, data) in FILES {
        let at = resolve(path)?;
        // The project's own notes and rules stay.
        if at.exists() {
            continue;
        }
        std::fs::create_dir_all(at.parent().context("a file without a folder")?)?;
        match *path {
            "package.json" | "package-lock.json" => std::fs::write(&at, String::from_utf8_lossy(data).replace("\"name\": \"app\"", &format!("\"name\": \"{name}\"")))?,
            _ => std::fs::write(&at, data)?,
        }
    }
    link(to)?;
    Ok(())
}

/// Gives an app the kit's packages, when it asks for no others: a folder of
/// its own (tools keep small files in there), each package in it a link. An
/// install later puts real ones in their place. Whether it did.
pub fn link(app: &Path) -> Result<bool> {
    let to = app.join("node_modules");
    let Some(kit) = sandbox::kit().filter(|_| std::fs::symlink_metadata(&to).is_err()) else { return Ok(false) };
    let read = |at: &Path| -> Option<Value> { serde_json::from_slice(&std::fs::read(at.join("package.json")).ok()?).ok() };
    let (Some(ours), Some(theirs)) = (read(kit), read(app)) else { return Ok(false) };
    let has = |name: &String, range: &Value| ["dependencies", "devDependencies"].iter().any(|k| ours[*k][name] == *range);
    let known = ["dependencies", "devDependencies"].iter().filter_map(|k| theirs[*k].as_object()).flatten().all(|(n, r)| has(n, r));
    if !known {
        return Ok(false);
    }
    std::fs::create_dir(&to)?;
    for e in std::fs::read_dir(kit.join("node_modules"))?.flatten() {
        let name = e.file_name();
        // `.bin` too; npm's own notes of what it installed would mislead it.
        if name.to_str().is_some_and(|n| n.starts_with('.') && n != ".bin") {
            continue;
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(e.path(), to.join(name))?;
    }
    Ok(true)
}

fn package_name(asked: &str) -> String {
    let s: String = asked.to_ascii_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let s = s.split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-");
    if s.is_empty() { "app".into() } else { s.chars().take(60).collect() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_new_app_starts_and_publishes() {
        let root = std::env::temp_dir().join(format!("tpl-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&root).unwrap();
        let ws = super::super::files::Workspace::new(root.clone()).unwrap();
        tool(&ws, &json!({ "name": "Corner Bakery!" })).await.unwrap();
        let pkg: Value = serde_json::from_slice(&std::fs::read(root.join("package.json")).unwrap()).unwrap();
        let lock: Value = serde_json::from_slice(&std::fs::read(root.join("package-lock.json")).unwrap()).unwrap();
        assert_eq!((&pkg["name"], &lock["name"], &lock["packages"][""]["name"]), (&json!("corner-bakery"), &json!("corner-bakery"), &json!("corner-bakery")));
        for k in ["dependencies", "devDependencies"] {
            assert_eq!(pkg[k], lock["packages"][""][k], "the lockfile is of another package.json");
        }
        assert!(root.join(".gitignore").exists() && !root.join("gitignore").exists());
        let l = super::super::preview::detect(&root).unwrap();
        if sandbox::kit().is_none() {
            assert_eq!(l.command, "npm run dev -- --port $PORT --strictPort --host 127.0.0.1");
            assert!(super::super::preview::install(&root).unwrap().starts_with("npm ci"));
        } else {
            assert!(l.command.starts_with("exec oj dev") && super::super::preview::install(&root).is_none());
        }
        assert!(note(&root).unwrap().contains("already in the workspace"));
        std::fs::write(root.join("src/routes/index.tsx"), "changed").unwrap();
        assert!(note(&root).is_none());
        // A second time it would write over someone's work.
        assert!(tool(&ws, &json!({})).await.unwrap_err().to_string().contains("already there"));
        tool(&ws, &json!({ "dir": "shop" })).await.unwrap();
        assert!(root.join("shop/src/routes/index.tsx").exists());
        assert!(tool(&ws, &json!({ "dir": "../out" })).await.is_err());
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn a_wish_for_a_site_is_heard() {
        for yes in [
            "Build a landing page for my bakery in Pune",
            "landing page for a yoga studio",
            "mujhe ek portfolio website chahiye",
            "ek todo app banao dark theme mai",
            "I need an online store for handmade candles",
            "make me a CRM dashboard with charts",
        ] {
            assert!(wants_app(yes), "{yes}");
        }
        for no in [
            "How do I make a website faster?",
            "Fix the login on this site",
            "write a python script that renames files",
            "build a next.js blog",
            "make a mobile app for runners",
            "clone https://example.com exactly",
            "explain how the app store works",
            "hello",
            "summarize this pdf",
        ] {
            assert!(!wants_app(no), "{no}");
        }
    }
}

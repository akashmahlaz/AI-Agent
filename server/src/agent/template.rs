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
    "src/pages/home.tsx" = "src/pages/home.tsx",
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
        "description": "Start a new website or web app: puts a working TanStack Start project (React, TypeScript, Tailwind CSS 4, shadcn/ui) in place and opens it running beside the chat. Call it first, before planning or reading, when a new site or app is wanted and no other framework is named.",
        "parameters": {
            "type": "object",
            "properties": {
                "dir": { "type": "string", "description": "The folder to put it in, relative to the workspace. Default: the workspace itself." },
                "name": { "type": "string", "description": "The package's name, like `corner-bakery`." }
            }
        }
    } })
}

pub async fn tool(ctx: &super::tools::AgentContext, input: &Value) -> Result<Value> {
    let ws = &ctx.workspace;
    let dir = input["dir"].as_str().unwrap_or("").trim().trim_matches('/');
    let dir = if dir == "." { "" } else { dir };
    let to = ws.resolve(if dir.is_empty() { "." } else { dir })?;
    let name = package_name(input["name"].as_str().unwrap_or("app"));
    let (ws, inside) = (ws.clone(), dir.to_owned());
    tokio::task::spawn_blocking(move || put(&to, &name, |rel| ws.resolve(&if inside.is_empty() { rel.to_owned() } else { format!("{inside}/{rel}") }))).await??;
    // It runs while the agent writes its first line.
    if let Err(e) = super::preview::open(ctx, dir).await {
        tracing::warn!("a new app's preview didn't start: {e:#}");
    }
    Ok(json!({ "dir": if dir.is_empty() { "." } else { dir }, "guide": guide(), "next": ready() }))
}

fn guide() -> String {
    String::from_utf8_lossy(FILES.iter().find(|(p, _)| *p == "AGENTS.md").map_or(&[][..], |f| f.1)).into_owned()
}

/// How the app is run and checked on this machine.
fn ready() -> &'static str {
    if sandbox::kit().is_some() {
        "It is running beside the chat and its packages are installed. Write src/pages/home.tsx now. To add a package, use npm if it is here; if not, do without. Check with `oj typecheck --noEmit`, then show_preview, which also tells what went wrong in the browser."
    } else {
        "Its packages are being installed for the preview. Write src/pages/home.tsx meanwhile, then run `npm run check` and show_preview."
    }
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
        let db = sqlx::postgres::PgPoolOptions::new().connect_lazy("postgres://localhost/none").unwrap();
        // Without a task there is nothing to show it beside.
        let ctx = super::super::tools::AgentContext::new(ws, reqwest::Client::new(), None, "coding".into(), uuid::Uuid::now_v7(), db);
        tool(&ctx, &json!({ "name": "Corner Bakery!" })).await.unwrap();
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
        // A second time it would write over someone's work.
        assert!(tool(&ctx, &json!({})).await.unwrap_err().to_string().contains("already there"));
        tool(&ctx, &json!({ "dir": "shop" })).await.unwrap();
        assert!(root.join("shop/src/routes/index.tsx").exists());
        assert!(tool(&ctx, &json!({ "dir": "../out" })).await.is_err());
        std::fs::remove_dir_all(&root).ok();
    }
}

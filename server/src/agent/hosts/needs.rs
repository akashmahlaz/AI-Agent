//! What an app reads from its environment: the keys and settings it can't go
//! live without. Found in its code, so nobody has to remember them.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;

use super::pack;

const MOST_FILES: usize = 5_000;
const MOST_BYTES: u64 = 512 * 1024;
const MOST_FOUND: usize = 60;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Need {
    pub name: String,
    pub file: String,
    pub line: usize,
}

/// Set by the host, the framework or the machine, never by a person.
fn given(name: &str) -> bool {
    const NAMES: &[&str] = &[
        "NODE_ENV", "PORT", "HOST", "HOSTNAME", "CI", "HOME", "PATH", "PWD", "TZ", "LANG", "USER", "SHELL", "TMPDIR", "TEMP", "DEBUG", "MODE", "DEV", "PROD", "SSR", "BASE_URL", "NEXT_RUNTIME", "NEXT_PHASE", "ANALYZE", "NODE_OPTIONS", "NO_COLOR",
        "FORCE_COLOR", "TERM", "URL", "DEPLOY_URL", "CONTEXT", "AWS_REGION", "PYTHONPATH", "NETLIFY", "VERCEL", "BROWSER", "APPDATA", "RUST_LOG",
    ];
    NAMES.contains(&name) || ["VERCEL_", "NEXT_PUBLIC_VERCEL_", "NETLIFY_", "AWS_LAMBDA_", "npm_", "GITHUB_", "CF_PAGES", "RENDER_", "RAILWAY_"].iter().any(|p| name.starts_with(p))
}

/// Read with something to fall back on, so the app does without it.
fn has_default(after: &str) -> bool {
    static OR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"^(?:['"]\s*,|['"]?[\])]*!?\s*(?:\|\||\?|or\b|\.unwrap_or))"#).unwrap());
    OR.is_match(after)
}

/// The names of `{ A, B: b, C = 'x' }`, without those that have a default.
fn unpacked(names: &str) -> impl Iterator<Item = &str> {
    names.split(',').filter(|n| !n.contains('=')).filter_map(|n| n.split(':').next()).map(str::trim)
}

/// What the web app in a folder needs. None: there is no app.
pub fn of_app(root: &Path) -> Option<Vec<Need>> {
    static READ: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r#"(?:process\.env|import\.meta\.env|Bun\.env)(?:\.|\??\.?\[['"])([A-Z][A-Z0-9_]+)\b"#,
            r#"|(?:Deno\.env\.get|os\.environ\.get|os\.getenv|os\.Getenv|env::var|ENV\.fetch|\bgetenv|\benv)\(\s*['"]([A-Z][A-Z0-9_]+)\b"#,
            r#"|(?:os\.environ|\bENV|\$_ENV)\[\s*['"]([A-Z][A-Z0-9_]+)\b"#,
        ))
        .unwrap()
    });
    static UNPACK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\{([^{}]*)\}\s*=\s*(?:process\.env|import\.meta\.env)\b").unwrap());
    static EXAMPLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*(?:export\s+)?([A-Z][A-Z0-9_]+)\s*=").unwrap());

    let at = root.join(pack::app(root)?.dir);
    let mut found: BTreeMap<String, Need> = BTreeMap::new();
    let mut examples = Vec::new();
    let walk = ignore::WalkBuilder::new(&at)
        .hidden(false)
        .require_git(false)
        .follow_links(false)
        .filter_entry(|e| {
            let n = e.file_name().to_string_lossy();
            !matches!(&*n, "node_modules" | ".git" | ".lovecode" | "dist" | "build" | ".next" | ".output" | "vendor" | "venv" | ".venv" | "coverage" | "tests" | "test" | "__tests__" | "e2e" | "scripts" | "public")
        })
        .build();
    let mut files: Vec<_> = walk.flatten().filter(|e| e.file_type().is_some_and(|t| t.is_file())).take(MOST_FILES).map(|e| e.into_path()).collect();
    files.sort();
    for path in files {
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let example = matches!(name.as_str(), ".env.example" | ".env.sample" | ".env.template" | "env.example");
        let code = matches!(path.extension().and_then(|e| e.to_str()), Some("js" | "jsx" | "ts" | "tsx" | "mjs" | "cjs" | "mts" | "cts" | "vue" | "svelte" | "astro" | "py" | "rb" | "php" | "go" | "rs" | "prisma"));
        if !(example || code) || name.contains(".test.") || name.contains(".spec.") || name.ends_with(".d.ts") || path.metadata().is_ok_and(|m| m.len() > MOST_BYTES) {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else { continue };
        let file = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().into_owned();
        let mut add = |name: &str, line: usize| {
            if name.len() > 1 && !given(name) && name.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_') {
                found.entry(name.to_owned()).or_insert_with(|| Need { name: name.to_owned(), file: file.clone(), line });
            }
        };
        if example {
            examples.extend(text.lines().enumerate().filter_map(|(i, l)| Some(Need { name: EXAMPLE.captures(l)?[1].to_owned(), file: file.clone(), line: i + 1 })));
            continue;
        }
        for (i, l) in text.lines().enumerate() {
            let start = l.trim_start();
            if ["//", "#", "*", "/*"].iter().any(|c| start.starts_with(c)) {
                continue;
            }
            for c in READ.captures_iter(l) {
                let m = (1..=3).find_map(|g| c.get(g)).expect("one of them matched");
                if !has_default(&l[m.end()..]) {
                    add(m.as_str(), i + 1);
                }
            }
        }
        for c in UNPACK.captures_iter(&text) {
            let line = text[..c.get(0).expect("the match").start()].matches('\n').count() + 1;
            unpacked(&c[1]).for_each(|n| add(n, line));
        }
    }
    // Some packages read theirs without the code naming it. An example file
    // tells, but it also lists what is optional: only plain keys count.
    for n in examples {
        let secret = ["_KEY", "_SECRET", "_TOKEN", "_PASSWORD", "DATABASE_URL"].iter().any(|s| n.name.ends_with(s));
        if secret && !given(&n.name) {
            found.entry(n.name.clone()).or_insert(n);
        }
    }
    Some(found.into_values().take(MOST_FOUND).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_code_says_what_it_needs() {
        let at = std::env::temp_dir().join(format!("lc-needs-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&at).unwrap();
        let put = |p: &str, t: &str| {
            let f = at.join(p);
            std::fs::create_dir_all(f.parent().unwrap()).unwrap();
            std::fs::write(f, t).unwrap();
        };
        assert_eq!(of_app(&at), None, "nothing to publish");
        put("package.json", r#"{ "scripts": { "dev": "next dev", "build": "next build" }, "dependencies": { "next": "16" } }"#);
        put("app/page.tsx", "const a = process.env.NODE_ENV\n// process.env.OLD_KEY\nconst b = process.env.THEME ?? 'light'\nconst t = process.env['TITLE'] || 'Chai'\n");
        put("lib/pay.ts", "import x from 'y'\nconst stripe = new Stripe(process.env.STRIPE_KEY, { v: 1 })\nconst again = process.env.STRIPE_KEY\n");
        put("lib/db.ts", "const {\n  DATABASE_URL,\n  POOL = '5',\n  MAIL_FROM: from,\n} = process.env\n");
        put("lib/pay.test.ts", "process.env.TEST_ONLY");
        put("node_modules/a/index.js", "process.env.THEIRS");
        put("api/main.py", "import os\nk = os.environ[\"OPENAI_API_KEY\"]\nz = os.environ.get('ZONE', 'in')\n");
        put(".env.example", "AUTH_SECRET=\nLOG_LEVEL=info\nSTRIPE_KEY=\n");
        put(".env", "HIDDEN_KEY=never-read");
        let got = of_app(&at).unwrap();
        std::fs::remove_dir_all(&at).unwrap();
        let said: Vec<_> = got.iter().map(|n| (n.name.as_str(), n.file.as_str(), n.line)).collect();
        assert_eq!(said, [("AUTH_SECRET", ".env.example", 1), ("DATABASE_URL", "lib/db.ts", 1), ("MAIL_FROM", "lib/db.ts", 1), ("OPENAI_API_KEY", "api/main.py", 2), ("STRIPE_KEY", "lib/pay.ts", 2)]);
    }
}

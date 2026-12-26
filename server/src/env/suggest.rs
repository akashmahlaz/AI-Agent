//! "Suggest a recipe": reads the repository's own files (package manifests,
//! lockfiles, compose files) and works out the setup commands, services and
//! the hosts each package manager needs. Plain rules, no model call: they
//! are instant, cost nothing and are right for the common ecosystems; the
//! person checks the draft before saving it.

use serde::Serialize;

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct Suggestion {
    pub lang: Option<&'static str>,
    pub lockfile: Option<String>,
    pub commands: Vec<String>,
    pub services: Vec<&'static str>,
    pub hosts: Vec<(String, String)>,
    /// The files it read, in order, for the page's ticks.
    pub read: Vec<String>,
}

/// Files at the repository root worth reading, in the order they're read.
pub const WANTED: [&str; 17] = [
    "package.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "package-lock.json",
    "bun.lockb",
    "go.mod",
    "go.sum",
    "Cargo.toml",
    "Cargo.lock",
    "pyproject.toml",
    "requirements.txt",
    "requirements-dev.txt",
    "uv.lock",
    "poetry.lock",
    "docker-compose.yml",
    "docker-compose.yaml",
    "compose.yaml",
];

/// Why a well-known host is needed.
pub fn known_reason(host: &str) -> Option<&'static str> {
    Some(match host {
        "registry.npmjs.org" => "npm packages",
        "registry.yarnpkg.com" => "Yarn packages",
        "codeload.github.com" => "Git dependencies",
        "objects.githubusercontent.com" => "Release downloads for native modules",
        "proxy.golang.org" => "Go modules",
        "sum.golang.org" => "Go checksum database",
        "index.crates.io" => "Rust crate index",
        "static.crates.io" => "Rust crate downloads",
        "pypi.org" => "Python package index",
        "files.pythonhosted.org" => "Python package downloads",
        "binaries.prisma.sh" => "Database client engines",
        "repo.maven.apache.org" => "Maven packages",
        _ => return None,
    })
}

fn host(s: &mut Suggestion, h: &str) {
    if !s.hosts.iter().any(|(x, _)| x == h) {
        s.hosts.push((h.to_owned(), known_reason(h).unwrap_or("Needed by setup").to_owned()));
    }
}

/// The draft recipe for these root files (path, contents).
pub fn from_files(files: &[(String, String)]) -> Suggestion {
    let has = |n: &str| files.iter().any(|(p, _)| p == n);
    let text = |n: &str| files.iter().find(|(p, _)| p == n).map(|(_, t)| t.as_str()).unwrap_or("");
    let mut s = Suggestion { read: files.iter().map(|(p, _)| p.clone()).collect(), ..Default::default() };
    if has("package.json") {
        s.lang = Some("node");
        let pkg: serde_json::Value = serde_json::from_str(text("package.json")).unwrap_or_default();
        let scripts = pkg.get("scripts").cloned().unwrap_or_default();
        let (lock, install, run) = if has("pnpm-lock.yaml") {
            s.commands.push("corepack enable".into());
            ("pnpm-lock.yaml", "pnpm install --frozen-lockfile", "pnpm")
        } else if has("yarn.lock") {
            s.commands.push("corepack enable".into());
            ("yarn.lock", "yarn install --frozen-lockfile", "yarn")
        } else if has("bun.lockb") {
            ("bun.lockb", "bun install --frozen-lockfile", "bun run")
        } else if has("package-lock.json") {
            ("package-lock.json", "npm ci", "npm run")
        } else {
            ("package.json", "npm install", "npm run")
        };
        s.lockfile = Some(lock.into());
        s.commands.push(install.into());
        if scripts.get("build").is_some() {
            s.commands.push(format!("{run} build"));
        }
        host(&mut s, "registry.npmjs.org");
        if lock == "yarn.lock" {
            host(&mut s, "registry.yarnpkg.com");
        }
        let all = text("package.json");
        if all.contains("\"prisma\"") || all.contains("@prisma/client") {
            host(&mut s, "binaries.prisma.sh");
        }
        if all.contains("github:") || all.contains("git+https://github.com") {
            host(&mut s, "codeload.github.com");
        }
    } else if has("go.mod") {
        s.lang = Some("go");
        s.lockfile = Some(if has("go.sum") { "go.sum" } else { "go.mod" }.into());
        s.commands.extend(["go mod download".into(), "go build ./...".into()]);
        host(&mut s, "proxy.golang.org");
        host(&mut s, "sum.golang.org");
    } else if has("Cargo.toml") {
        s.lang = Some("rust");
        s.lockfile = Some(if has("Cargo.lock") { "Cargo.lock" } else { "Cargo.toml" }.into());
        s.commands.push(if has("Cargo.lock") { "cargo fetch --locked" } else { "cargo fetch" }.into());
        s.commands.push("cargo build --tests".into());
        host(&mut s, "index.crates.io");
        host(&mut s, "static.crates.io");
    } else if has("pyproject.toml") || has("requirements.txt") || has("requirements-dev.txt") {
        s.lang = Some("python");
        if has("uv.lock") {
            s.lockfile = Some("uv.lock".into());
            s.commands.push("uv sync --frozen".into());
        } else if has("poetry.lock") {
            s.lockfile = Some("poetry.lock".into());
            s.commands.push("poetry install --no-interaction".into());
        } else {
            let req = if has("requirements-dev.txt") { "requirements-dev.txt" } else if has("requirements.txt") { "requirements.txt" } else { "pyproject.toml" };
            s.lockfile = Some(req.into());
            s.commands.push("python3 -m venv .venv".into());
            s.commands.push(if req == "pyproject.toml" { ".venv/bin/pip install -e .".into() } else { format!(".venv/bin/pip install -r {req}") });
        }
        host(&mut s, "pypi.org");
        host(&mut s, "files.pythonhosted.org");
    }
    let compose = [text("docker-compose.yml"), text("docker-compose.yaml"), text("compose.yaml")].concat().to_ascii_lowercase();
    for (needle, svc) in [("postgres", "Postgres 16"), ("mysql", "MySQL 8"), ("redis", "Redis 7"), ("mongo", "MongoDB 7"), ("elasticsearch", "Elasticsearch 8")] {
        if compose.contains(&format!("image: {needle}")) || compose.contains(&format!("image: \"{needle}")) || compose.contains(&format!("image: '{needle}")) {
            s.services.push(svc);
        }
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    fn f(p: &str, t: &str) -> (String, String) {
        (p.into(), t.into())
    }

    #[test]
    fn pnpm_repo_with_postgres() {
        let s = from_files(&[
            f("package.json", r#"{"scripts":{"build":"vite build"},"dependencies":{"@prisma/client":"5"}}"#),
            f("pnpm-lock.yaml", ""),
            f("docker-compose.yml", "services:\n  db:\n    image: postgres:16\n  cache:\n    image: redis:7"),
        ]);
        assert_eq!(s.lang, Some("node"));
        assert_eq!(s.lockfile.as_deref(), Some("pnpm-lock.yaml"));
        assert_eq!(s.commands, vec!["corepack enable", "pnpm install --frozen-lockfile", "pnpm build"]);
        assert_eq!(s.services, vec!["Postgres 16", "Redis 7"]);
        assert_eq!(s.hosts.iter().map(|h| h.0.as_str()).collect::<Vec<_>>(), vec!["registry.npmjs.org", "binaries.prisma.sh"]);
    }

    #[test]
    fn python_and_go_and_rust() {
        let p = from_files(&[f("pyproject.toml", ""), f("requirements-dev.txt", "pytest")]);
        assert_eq!(p.commands, vec!["python3 -m venv .venv", ".venv/bin/pip install -r requirements-dev.txt"]);
        assert_eq!(p.hosts.len(), 2);
        let g = from_files(&[f("go.mod", "module x")]);
        assert_eq!(g.commands[0], "go mod download");
        let r = from_files(&[f("Cargo.toml", ""), f("Cargo.lock", "")]);
        assert_eq!(r.commands[0], "cargo fetch --locked");
        assert_eq!(from_files(&[]), Suggestion::default());
    }
}

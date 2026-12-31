//! What is sent to a host: which app is in the folder, its files, and, for
//! hosts that only serve files, the site built from them.

use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::{Context, Result, bail};
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use uuid::Uuid;

use super::Fail;
use crate::agent::{preview, redact, sandbox, tools::Workspace};

const MAX_FILE: u64 = 50 * 1024 * 1024;
const MAX_TOTAL: u64 = 100 * 1024 * 1024;
const MAX_FILES: usize = 10_000;
const BUILD_LIMIT: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Kind {
    /// A page as it is: nothing to build.
    Plain,
    /// A package.json project, with its framework's name on Vercel.
    Node { framework: Option<&'static str> },
    Python { framework: &'static str },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct App {
    pub kind: Kind,
    /// Inside the workspace; "" is its root.
    pub dir: String,
    /// One page that draws every address itself: unknown addresses must
    /// open it.
    pub single_page: bool,
}

impl App {
    /// Whether a host that only serves files can have it.
    pub fn is_files(&self, root: &Path) -> bool {
        let Kind::Node { framework } = &self.kind else { return self.kind == Kind::Plain };
        let at = root.join(&self.dir);
        let exports = || ["next.config.js", "next.config.mjs", "next.config.ts"].iter().filter_map(|f| std::fs::read_to_string(at.join(f)).ok()).any(|c| c.contains("output") && c.contains("export'") | c.contains("export\""));
        json_at(&at.join("package.json")).is_some_and(|p| p["scripts"]["build"].is_string())
            && match framework {
                Some("nextjs") => exports(),
                Some("nuxtjs" | "tanstack-start" | "sveltekit-1" | "react-router" | "remix" | "solidstart-1" | "nitro" | "nestjs" | "hono" | "fastify" | "express") => false,
                _ => true,
            }
    }
}

fn json_at(path: &Path) -> Option<Value> {
    if std::fs::metadata(path).ok()?.len() > 1 << 20 {
        return None;
    }
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

/// The web app in a folder, if there is one to publish.
pub fn app(root: &Path) -> Option<App> {
    if let Some(l) = preview::detect(root) {
        let at = root.join(&l.dir);
        let Some(pkg) = json_at(&at.join("package.json")).filter(|p| p["scripts"].is_object()) else {
            return Some(App { kind: Kind::Plain, dir: l.dir, single_page: false });
        };
        let has = |n: &str| ["dependencies", "devDependencies"].iter().any(|k| pkg[*k].get(n).is_some());
        // The more particular first: most of them bring vite along.
        const KNOWN: &[(&str, &str)] = &[
            ("next", "nextjs"),
            ("@tanstack/react-start", "tanstack-start"),
            ("@tanstack/solid-start", "tanstack-start"),
            ("nuxt", "nuxtjs"),
            ("astro", "astro"),
            ("@sveltejs/kit", "sveltekit-1"),
            ("@react-router/dev", "react-router"),
            ("@remix-run/dev", "remix"),
            ("@solidjs/start", "solidstart-1"),
            ("gatsby", "gatsby"),
            ("@angular/core", "angular"),
            ("react-scripts", "create-react-app"),
            ("vitepress", "vitepress"),
            ("nitro", "nitro"),
            ("vite", "vite"),
            ("@nestjs/core", "nestjs"),
            ("hono", "hono"),
            ("fastify", "fastify"),
            ("express", "express"),
        ];
        let framework = KNOWN.iter().find(|(dep, _)| has(dep)).map(|(_, f)| *f);
        // A page with a package.json only to look at it while working.
        let shows = |s: &str| s.contains("http.server") || s.split_whitespace().any(|w| matches!(w.split('@').next(), Some("serve" | "http-server" | "live-server")));
        let scripts = &pkg["scripts"];
        if framework.is_none() && !scripts["build"].is_string() && at.join("index.html").is_file() && ["start", "dev"].iter().filter_map(|k| scripts[*k].as_str()).all(shows) {
            return Some(App { kind: Kind::Plain, dir: l.dir, single_page: false });
        }
        let single_page = matches!(framework, Some("vite" | "create-react-app" | "angular")) || (framework.is_none() && at.join("index.html").is_file() && pkg["scripts"]["build"].is_string());
        return Some(App { kind: Kind::Node { framework }, dir: l.dir, single_page });
    }
    let needs = ["requirements.txt", "pyproject.toml"].iter().filter_map(|f| std::fs::read_to_string(root.join(f)).ok()).collect::<String>().to_ascii_lowercase();
    let framework = ["fastapi", "flask", "django"].into_iter().find(|f| needs.contains(f))?;
    Some(App { kind: Kind::Python { framework }, dir: String::new(), single_page: false })
}

pub struct File {
    pub path: String,
    pub data: Vec<u8>,
}

/// Never sent anywhere: keys and passwords people keep beside their code.
fn private(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    (n == ".env" || n.starts_with(".env.")) && n != ".env.example"
        || n.ends_with(".pem")
        || n.ends_with(".key")
        || n.ends_with(".p12")
        || n.ends_with(".pfx")
        || matches!(n.as_str(), ".npmrc" | ".netrc" | ".git-credentials" | "id_rsa" | "id_ed25519")
}

/// The files of a folder, through the workspace's own check, so no link
/// brings in one from outside. `public`: they are all served as they are,
/// so hidden ones stay behind; built files count even when git ignores them.
pub fn files(root: &Path, dir: &str, public: bool) -> Result<Vec<File>> {
    let ws = Workspace::new(root.to_path_buf())?;
    let at = ws.resolve(if dir.is_empty() { "." } else { dir })?.canonicalize()?;
    let walker = ignore::WalkBuilder::new(&at)
        .hidden(false)
        .git_ignore(!public)
        .git_global(false)
        .git_exclude(!public)
        .ignore(!public)
        .parents(!public)
        .require_git(false)
        .filter_entry(move |e| {
            let n = e.file_name().to_string_lossy();
            e.depth() == 0 || !(n == ".git" || n == "node_modules" || n == ".lovecode" || (public && n.starts_with('.') && n != ".well-known"))
        })
        .build();
    let (mut out, mut total) = (Vec::new(), 0u64);
    for entry in walker.flatten() {
        if !entry.file_type().is_some_and(|t| t.is_file()) || private(&entry.file_name().to_string_lossy()) {
            continue;
        }
        let Some(rel) = entry.path().strip_prefix(&at).ok().and_then(Path::to_str) else { continue };
        let inside = if dir.is_empty() { rel.to_owned() } else { format!("{dir}/{rel}") };
        let Ok(path) = ws.resolve(&inside) else { continue };
        let meta = std::fs::symlink_metadata(&path)?;
        if !meta.is_file() {
            continue;
        }
        if meta.len() > MAX_FILE {
            bail!("`{inside}` is too large to publish ({} MB).", meta.len() >> 20);
        }
        total += meta.len();
        if total > MAX_TOTAL || out.len() >= MAX_FILES {
            bail!("The project is too large to publish from here (over {} MB or {MAX_FILES} files).", MAX_TOTAL >> 20);
        }
        out.push(File { path: rel.replace('\\', "/"), data: std::fs::read(&path).with_context(|| format!("reading {inside}"))? });
    }
    if out.is_empty() {
        bail!("There are no files to publish.");
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// A folder of its own that goes away with it.
struct Scratch(PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Values a framework puts into the page's own code, so they are public by
/// their nature. Only these reach a build that runs here.
fn goes_in_the_page(name: &str) -> bool {
    ["VITE_", "PUBLIC_", "NEXT_PUBLIC_", "NUXT_PUBLIC_", "REACT_APP_", "GATSBY_", "EXPO_PUBLIC_"].iter().any(|p| name.starts_with(p))
}

/// The files a static host serves: the page as it is, or the app built in a
/// copy of its folder, in the sandbox.
pub async fn site(root: &Path, app: &App, live: &[(String, String)], hosts: &[String], seal: Uuid) -> Result<Vec<File>, Fail> {
    if app.kind == Kind::Plain {
        let (root, dir) = (root.to_path_buf(), app.dir.clone());
        return tokio::task::spawn_blocking(move || files(&root, &dir, true)).await.map_err(Fail::from)?.map_err(Fail::from);
    }
    const SERVER: &str = "This app needs a server to run, and this host only serves files. Publish it on Vercel, or make it a static site.";
    let Kind::Node { .. } = app.kind else { return Err(SERVER.into()) };
    if !sandbox::available() {
        return Err("This server has no sandbox to build the app in. Publish it on Vercel, which builds it there.".into());
    }
    let pkg = json_at(&root.join(&app.dir).join("package.json")).unwrap_or(Value::Null);
    if !pkg["scripts"]["build"].is_string() {
        return Err(SERVER.into());
    }
    let scratch = Scratch(std::env::temp_dir().join(format!("lovecode-build-{seal}")));
    std::fs::create_dir_all(&scratch.0).map_err(Fail::from)?;
    let at = scratch.0.canonicalize().map_err(Fail::from)?;
    {
        let (root, at) = (root.to_path_buf(), at.clone());
        tokio::task::spawn_blocking(move || -> Result<()> {
            for f in files(&root, "", false)? {
                let to = at.join(&f.path);
                std::fs::create_dir_all(to.parent().context("a file without a folder")?)?;
                std::fs::write(&to, f.data)?;
                // A script stays one that can be run.
                std::fs::set_permissions(&to, std::fs::metadata(root.join(&f.path))?.permissions())?;
            }
            Ok(())
        })
        .await
        .map_err(Fail::from)?
        .map_err(Fail::from)?;
    }
    let cwd = at.join(&app.dir);
    if let Some(cmd) = preview::install(&cwd) {
        run(cmd, &at, &cwd, Vec::new(), hosts, seal).await.map_err(|log| Fail { log, ..Fail::from("Its packages couldn’t be installed.") })?;
    }
    let env = live.iter().filter(|(k, _)| goes_in_the_page(k)).cloned().collect();
    let log = run("npm run build", &at, &cwd, env, hosts, seal).await.map_err(|log| Fail { log, ..Fail::from("The build failed.") })?;
    // TanStack Start writes its pages as files too, but what it asks its
    // server for would have nobody to answer.
    let Some(out) = built(&cwd).filter(|_| !asks_a_server(&pkg, &cwd)) else { return Err(Fail { log, ..Fail::from(SERVER) }) };
    let rel = out.strip_prefix(&at).map_err(Fail::from)?.to_string_lossy().into_owned();
    tokio::task::spawn_blocking(move || {
        let _keep = scratch;
        files(&at, &rel, true)
    })
    .await
    .map_err(Fail::from)?
    .map_err(Fail::from)
}

/// Whether a TanStack Start app has server functions or an API of its own.
fn asks_a_server(pkg: &Value, cwd: &Path) -> bool {
    let start = ["@tanstack/react-start", "@tanstack/solid-start"].iter().any(|p| pkg["dependencies"][p].is_string());
    start
        && ignore::Walk::new(cwd.join("src")).flatten().filter(|e| e.path().extension().is_some_and(|x| x == "ts" || x == "tsx")).any(|e| {
            let text = std::fs::read_to_string(e.path()).unwrap_or_default();
            text.contains("createServerFn(") || (text.contains("createFileRoute(") && text.contains("handlers:"))
        })
}

/// Where a build left its page.
fn built(cwd: &Path) -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = ["dist", "build", "out", "dist/client", "build/client", ".output/public", ".vitepress/dist"].iter().map(|d| cwd.join(d)).collect();
    // Angular: dist/<name>/browser.
    if let Ok(d) = std::fs::read_dir(cwd.join("dist")) {
        dirs.extend(d.flatten().flat_map(|e| [e.path().join("browser"), e.path()]));
    }
    // Gatsby builds into the folder others keep their sources in.
    if cwd.join("gatsby-config.js").exists() || cwd.join("gatsby-config.ts").exists() {
        dirs.push(cwd.join("public"));
    }
    dirs.into_iter().find(|d| d.join("index.html").is_file())
}

/// One command in the sandbox; its output either way.
async fn run(cmd: &str, root: &Path, cwd: &Path, env: Vec<(String, String)>, hosts: &[String], seal: Uuid) -> std::result::Result<String, String> {
    let mut extra = sandbox::Extra { env, ..Default::default() };
    extra.env.push(("NO_COLOR".into(), "1".into()));
    let (tx, mut refused) = tokio::sync::mpsc::unbounded_channel::<String>();
    let mut proxy = None;
    if !sandbox::network() && !hosts.is_empty() {
        let socket = crate::env::proxy::socket_path(&crate::env::socket_dir(), Uuid::now_v7());
        let p = crate::env::proxy::Proxy::start(socket, hosts.to_vec(), tx.clone()).map_err(|e| e.to_string())?;
        extra.proxy_socket = Some(p.socket.clone());
        proxy = Some(p);
    }
    drop(tx);
    let mut c = sandbox::shell_in(cmd, root, cwd, &extra);
    c.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).kill_on_drop(true);
    c.process_group(0);
    let mut child = c.spawn().map_err(|e| e.to_string())?;
    let group = crate::agent::tools::Group(child.id());
    async fn read(from: impl AsyncRead + Unpin) -> Vec<String> {
        let (mut r, mut buf, mut out) = (BufReader::new(from), Vec::new(), std::collections::VecDeque::new());
        while r.read_until(b'\n', &mut buf).await.is_ok_and(|n| n > 0) {
            if out.len() == 200 {
                out.pop_front();
            }
            out.push_back(String::from_utf8_lossy(&buf).trim_end().chars().take(1000).collect::<String>());
            buf.clear();
        }
        out.into()
    }
    let (out, err) = (tokio::spawn(read(child.stdout.take().ok_or("no output")?)), tokio::spawn(read(child.stderr.take().ok_or("no output")?)));
    let done = tokio::time::timeout(BUILD_LIMIT, child.wait()).await;
    drop((group, proxy));
    let mut lines = vec![format!("$ {}", cmd.split(" || ").next().unwrap_or(cmd))];
    lines.extend(out.await.unwrap_or_default());
    lines.extend(err.await.unwrap_or_default());
    while let Ok(h) = refused.try_recv() {
        lines.push(format!("Refused {h} (not on the allowlist)"));
    }
    if done.is_err() {
        lines.push("Stopped: it took longer than 15 minutes.".into());
    }
    let text = redact::text(Some(seal), &crate::env::setup::strip_ansi(&lines.join("\n"))).into_owned();
    if done.is_ok_and(|r| r.is_ok_and(|s| s.success())) { Ok(text) } else { Err(text) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(list: &[(&str, &str)]) -> Scratch {
        let dir = std::env::temp_dir().join(format!("pk-{}", Uuid::now_v7()));
        for (p, text) in list {
            let p = dir.join(p);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, text).unwrap();
        }
        Scratch(dir.canonicalize().unwrap())
    }
    fn names(f: &[File]) -> Vec<&str> {
        f.iter().map(|f| f.path.as_str()).collect()
    }

    #[test]
    fn which_apps_are_only_files() {
        let dir = std::env::temp_dir().join(format!("pk-{}", Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        let at = |pkg: &str| {
            std::fs::write(dir.join("index.html"), "<p>").unwrap();
            std::fs::write(dir.join("package.json"), pkg).unwrap();
            let a = app(&dir).unwrap();
            (a.is_files(&dir), a.kind == Kind::Plain)
        };
        assert_eq!(at(r#"{"scripts":{"start":"npx serve ."}}"#), (true, true));
        assert_eq!(at(r#"{"scripts":{"start":"node server.js"}}"#), (false, false));
        assert_eq!(at(r#"{"scripts":{"dev":"vite","build":"vite build"},"devDependencies":{"vite":"8"}}"#), (true, false));
        let next = r#"{"scripts":{"dev":"next dev","build":"next build"},"dependencies":{"next":"16"}}"#;
        assert_eq!(at(next), (false, false));
        std::fs::write(dir.join("next.config.ts"), "export default { output: 'export' }").unwrap();
        assert_eq!(at(next), (true, false));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn knows_the_app() {
        let node = |f| Kind::Node { framework: f };
        let cases: &[(&[(&str, &str)], Option<(Kind, &str, bool)>)] = &[
            (&[("index.html", "x")], Some((Kind::Plain, "", false))),
            (&[("package.json", r#"{"scripts":{"dev":"vite"},"devDependencies":{"vite":"7"}}"#)], Some((node(Some("vite")), "", true))),
            (&[("web/package.json", r#"{"scripts":{"dev":"next dev"},"dependencies":{"next":"16"}}"#)], Some((node(Some("nextjs")), "web", false))),
            (&[("package.json", r#"{"scripts":{"dev":"vite"},"devDependencies":{"vite":"7","@tanstack/react-start":"1"}}"#)], Some((node(Some("tanstack-start")), "", false))),
            (&[("requirements.txt", "Flask==3\n")], Some((Kind::Python { framework: "flask" }, "", false))),
            (&[("main.rs", "")], None),
        ];
        for (list, want) in cases {
            let dir = folder(list);
            assert_eq!(app(&dir.0).map(|a| (a.kind, a.dir, a.single_page)), want.clone().map(|(k, d, s)| (k, d.to_owned(), s)), "{list:?}");
        }
    }

    #[test]
    fn secrets_and_links_stay_behind() {
        let dir = folder(&[
            ("index.html", "x"),
            (".env", "KEY=1"),
            (".env.production", "KEY=1"),
            (".env.example", "KEY="),
            ("certs/a.pem", "x"),
            (".gitignore", "dist\n"),
            ("dist/index.html", "x"),
            ("node_modules/a/i.js", "x"),
            (".lovecode/designs/a.html", "x"),
        ]);
        std::os::unix::fs::symlink("/etc/hosts", dir.0.join("hosts")).unwrap();
        assert_eq!(names(&files(&dir.0, "", false).unwrap()), [".env.example", ".gitignore", "index.html"]);
        assert_eq!(names(&files(&dir.0, "dist", true).unwrap()), ["index.html"]);
        assert_eq!(names(&files(&dir.0, "", true).unwrap()), ["dist/index.html", "index.html"]);
        assert!(files(&dir.0, "../", true).is_err());
    }

    #[tokio::test]
    async fn builds_a_site_with_public_values_only() {
        if !sandbox::available() {
            eprintln!("no sandbox; skipping");
            return;
        }
        let build = |line: &str| format!(r#"{{"scripts":{{"dev":"x","build":"{line}"}}}}"#);
        let dir = folder(&[("package.json", &build("mkdir -p dist && echo key=$VITE_KEY,$DB_PASSWORD > dist/index.html"))]);
        let live = [("VITE_KEY".to_owned(), "pk_public_1".to_owned()), ("DB_PASSWORD".to_owned(), "very-secret".to_owned())];
        let out = site(&dir.0, &app(&dir.0).unwrap(), &live, &[], Uuid::now_v7()).await.unwrap_or_else(|f| panic!("{f:?}"));
        assert_eq!((names(&out), String::from_utf8_lossy(&out[0].data).trim()), (vec!["index.html"], "key=pk_public_1,"));
        assert!(!dir.0.join("dist").exists(), "the workspace is left as it was");
        let bad = folder(&[("package.json", &build("echo it broke >&2; exit 2"))]);
        let f = site(&bad.0, &app(&bad.0).unwrap(), &[], &[], Uuid::now_v7()).await.err().unwrap();
        assert!(f.why == "The build failed." && f.log.contains("it broke"), "{f:?}");
        let server = folder(&[("package.json", r#"{"scripts":{"start":"node s.js"},"dependencies":{"express":"5"}}"#)]);
        assert!(site(&server.0, &app(&server.0).unwrap(), &[], &[], Uuid::now_v7()).await.err().unwrap().why.contains("needs a server"));
    }
}

//! An app's page changes while the agent is still writing it. What has
//! arrived of a `write_file` or `edit_file` is closed (open tags, brackets)
//! into code that works, checked, and put in the file, so the dev server
//! shows it at once. Before the step's tools run, the file is again as it
//! was: the history, undo and the tool itself never see half a file.
//!
//! Only for a file that is already part of a running app with someone
//! looking, and never a route's file, which reloads the whole page.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use oxc_allocator::Allocator;
use oxc_parser::{ParseOptions, Parser};
use oxc_semantic::SemanticBuilder;
use oxc_span::SourceType;
use oxc_syntax::module_record::ExportExportName;
use serde_json::{Value, json};
use uuid::Uuid;

use super::files::Workspace;
use crate::delta::partial_string;

const EVERY: Duration = Duration::from_millis(120);
const LARGEST: usize = 200_000;
/// The files as they were, for a server that goes down halfway.
const KEPT: &str = ".git/lovecode-live.json";

/// A file being written: as it was, and what was last put there.
struct Held {
    call: String,
    was: String,
    now: String,
}

#[derive(Default)]
struct Inner {
    files: BTreeMap<String, Held>,
    /// The worktree from before the first change, for undo.
    tree: Option<String>,
    over: bool,
}

/// The files one step of an agent is writing.
pub struct Live {
    ws: Workspace,
    task: Uuid,
    run: Uuid,
    repo: bool,
    inner: Arc<Mutex<Inner>>,
    last: Option<Instant>,
    job: Option<tokio::task::JoinHandle<()>>,
}

fn lock(i: &Mutex<Inner>) -> std::sync::MutexGuard<'_, Inner> {
    i.lock().unwrap_or_else(|e| e.into_inner())
}

impl Live {
    pub fn new(ws: &Workspace, task: Uuid, run: Uuid, repo: bool) -> Self {
        Self { ws: ws.clone(), task, run, repo, inner: Arc::default(), last: None, job: None }
    }

    /// The arguments of a call as far as they have arrived. Returns at once:
    /// what comes while the last part is still being shown is skipped.
    pub fn feed(&mut self, call: &str, tool: &str, args: &str) {
        if !matches!(tool, "write_file" | "edit_file") || args.len() > LARGEST || self.last.is_some_and(|t| t.elapsed() < EVERY) || self.job.as_ref().is_some_and(|j| !j.is_finished()) {
            return;
        }
        self.last = Some(Instant::now());
        let Some((path, true)) = partial_string(args, "path") else { return };
        let Some(app) = super::preview::watched(self.task) else { return };
        let (ws, inner, run, repo) = (self.ws.clone(), self.inner.clone(), self.run, self.repo);
        let (call, write, args) = (call.to_owned(), tool == "write_file", args.to_owned());
        self.job = Some(tokio::spawn(async move {
            let (ws2, inner2) = (ws.clone(), inner.clone());
            let Ok(Some(frame)) = tokio::task::spawn_blocking(move || draw(&ws2, &app, &inner2, &call, &path, write, &args)).await else { return };
            if lock(&inner).tree.is_none() {
                let Some(tree) = crate::delta::worktree(ws.root(), repo, run).await else { return };
                lock(&inner).tree = Some(tree);
            }
            let _ = tokio::task::spawn_blocking(move || show(&ws, &inner, frame)).await;
        }));
    }

    /// The reply is complete: waits for what is under way. The worktree from
    /// before the step, if anything was shown.
    pub async fn settle(&mut self) -> Option<String> {
        if let Some(j) = self.job.take() {
            let _ = j.await;
        }
        lock(&self.inner).tree.clone()
    }

    /// A tool is about to run. A call that was being shown gets its own file
    /// back, just before it writes it; any other tool sees them all as they were.
    pub fn give_back(&self, call: &str) {
        let mut i = lock(&self.inner);
        let own: Vec<String> = i.files.iter().filter(|(_, h)| h.call == call).map(|(p, _)| p.clone()).collect();
        let paths = if own.is_empty() { i.files.keys().cloned().collect() } else { own };
        put_back(&self.ws, &mut i, &paths);
    }
}

/// A reply that broke off or was stopped leaves nothing half-written.
impl Drop for Live {
    fn drop(&mut self) {
        let mut i = lock(&self.inner);
        i.over = true;
        let paths: Vec<String> = i.files.keys().cloned().collect();
        put_back(&self.ws, &mut i, &paths);
    }
}

fn put_back(ws: &Workspace, i: &mut Inner, paths: &[String]) {
    for p in paths {
        let Some(h) = i.files.remove(p) else { continue };
        let Ok(at) = ws.resolve(p) else { continue };
        // Someone saved the file meanwhile: theirs stays.
        if std::fs::read_to_string(&at).is_ok_and(|t| t == h.now) {
            if let Err(e) = std::fs::write(&at, &h.was) {
                tracing::warn!("a file shown while it was written couldn't be put back: {e}");
            }
        }
    }
    if !paths.is_empty() {
        keep(ws, i);
    }
}

fn keep(ws: &Workspace, i: &Inner) {
    let Ok(at) = ws.resolve(KEPT) else { return };
    if i.files.is_empty() {
        let _ = std::fs::remove_file(at);
    } else {
        let list: Vec<Value> = i.files.iter().map(|(p, h)| json!({ "path": p, "was": h.was })).collect();
        let _ = std::fs::write(at, Value::from(list).to_string());
    }
}

/// Puts back what a server that went down left half-written.
pub fn recover(ws: &Workspace) {
    let Ok(at) = ws.resolve(KEPT) else { return };
    let Ok(text) = std::fs::read_to_string(&at) else { return };
    for f in serde_json::from_str::<Vec<Value>>(&text).unwrap_or_default() {
        if let (Some(Ok(p)), Some(was)) = (f["path"].as_str().map(|p| ws.resolve(p)), f["was"].as_str()) {
            let _ = std::fs::write(p, was);
        }
    }
    let _ = std::fs::remove_file(at);
}

struct Frame {
    call: String,
    path: String,
    was: String,
    now: String,
}

fn show(ws: &Workspace, inner: &Mutex<Inner>, f: Frame) {
    let mut i = lock(inner);
    if i.over || !ws.root().join(".git").is_dir() {
        return;
    }
    let Ok(at) = ws.resolve(&f.path) else { return };
    let shown = i.files.get(&f.path).map_or(&f.was, |h| &h.now);
    if std::fs::read_to_string(&at).is_ok_and(|t| t != *shown) {
        return;
    }
    let now = f.now.clone();
    i.files.insert(f.path, Held { call: f.call, was: f.was, now: f.now });
    // Written down first, so that nothing is lost in between.
    keep(ws, &i);
    let _ = std::fs::write(at, now);
}

/// The file with what has arrived, if that works and differs.
fn draw(ws: &Workspace, app: &Path, inner: &Mutex<Inner>, call: &str, path: &str, write: bool, args: &str) -> Option<Frame> {
    let path = path.trim_start_matches("./").to_owned();
    let at = ws.resolve(&path).ok()?;
    let kind = at.extension()?.to_str()?;
    if !at.starts_with(app) || at.components().any(|c| matches!(c.as_os_str().to_str(), Some("routes" | "node_modules" | ".git"))) {
        return None;
    }
    let (was, now) = match lock(inner).files.get(&path) {
        Some(h) if h.call != call => return None,
        Some(h) => (h.was.clone(), h.now.clone()),
        None => {
            let t = std::fs::read_to_string(&at).ok()?;
            (t.clone(), t)
        }
    };
    let (head, tail, old) = if write {
        (String::new(), String::new(), None)
    } else {
        let (old, true) = partial_string(args, "old_text")? else { return None };
        if old.is_empty() || was.matches(&old).count() != 1 {
            return None;
        }
        let (a, b) = was.split_once(&old)?;
        (a.to_owned(), b.to_owned(), Some(old))
    };
    let (text, _) = partial_string(args, if write { "contents" } else { "new_text" })?;
    let next = match kind {
        "css" => css(&was, &head, &text, &tail, write)?,
        "tsx" | "jsx" => page(app, &at, &was, &head, &text, &tail, old.as_deref())?,
        _ => return None,
    };
    (next != now).then(|| Frame { call: call.to_owned(), path, was, now: next })
}

// ---------- styles ----------

/// A stylesheet written anew goes after the old one and wins over it, so a
/// color changes the moment it is written and nothing is missing meanwhile.
fn css(was: &str, head: &str, text: &str, tail: &str, write: bool) -> Option<String> {
    let (mut depth, mut round, mut quote, mut end) = (0usize, 0usize, None, None);
    let b = text.as_bytes();
    let (mut i, mut start) = (0, 0);
    // Statements that only count at the top of a file wait for the real one.
    let mut skip: Vec<(usize, usize)> = Vec::new();
    while i < b.len() {
        match (quote, b[i]) {
            (Some(_), b'\\') => i += 1,
            (Some(q), c) if q == c => quote = None,
            (Some(_), _) => {}
            (None, c @ (b'"' | b'\'')) => quote = Some(c),
            (None, b'/') if b.get(i + 1) == Some(&b'*') => i += text[i..].find("*/")? + 1,
            (None, b'(') => round += 1,
            (None, b')') => round = round.saturating_sub(1),
            (None, b'{') if round == 0 => depth += 1,
            (None, c @ (b'}' | b';')) if round == 0 => {
                if c == b'}' {
                    depth = depth.checked_sub(1)?;
                }
                if depth == 0 {
                    if c == b';' {
                        skip.push((start, i + 1));
                    }
                    start = i + 1;
                }
                end = Some((i + 1, depth));
            }
            _ => {}
        }
        i += 1;
    }
    let (end, open) = end?;
    let close = "}".repeat(open);
    if !write {
        return Some(format!("{head}{}{close}{tail}", &text[..end]));
    }
    let mut out = format!("{was}\n");
    let mut from = 0;
    for (a, b) in skip {
        out.push_str(&text[from..a]);
        from = b;
    }
    out.push_str(&text[from..end.max(from)]);
    out.push_str(&close);
    Some(out)
}

// ---------- pages ----------

/// Something opened in the code and not closed yet.
#[derive(Clone, PartialEq, Debug)]
enum Open {
    Curly,
    Round,
    Square,
    Template,
    /// `{…}` among a tag's children, in an attribute, or in a template.
    Hole,
    /// `<a href="…"`, before its `>`.
    Head(String),
    Tag(String),
}

impl Open {
    fn close(&self) -> String {
        match self {
            Open::Curly | Open::Hole => "}".into(),
            Open::Round => ")".into(),
            Open::Square => "]".into(),
            Open::Template => "`".into(),
            Open::Head(_) => "/>".into(),
            Open::Tag(n) => format!("</{n}>"),
        }
    }
}

/// A place where the code can be cut and closed.
type Cut = (usize, Vec<Open>);

#[derive(Default)]
struct Scan {
    stack: Vec<Open>,
    /// The last good place, and the last one outside everything.
    last: Option<Cut>,
    outer: Option<Cut>,
    /// Before each `{…}` that is still open.
    holes: Vec<Cut>,
    tags: HashSet<String>,
}

fn scan(code: &str) -> Scan {
    let b = code.as_bytes();
    let mut s = Scan::default();
    let mut i = 0;
    // Whether a value has just ended, which tells `a < b` from `<b>` and a
    // division from a pattern.
    let mut value = false;
    let word = |c: u8| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'$') || c >= 0x80;
    while i < b.len() {
        let c = b[i];
        match s.stack.last() {
            Some(Open::Tag(_)) => match c {
                b'<' if b.get(i + 1) == Some(&b'/') => {
                    let Some(n) = code[i..].find('>') else { break };
                    s.stack.pop();
                    i += n + 1;
                    s.last = Some((i, s.stack.clone()));
                    value = true;
                }
                b'<' => {
                    let Some(n) = tag_name(&code[i + 1..]) else { break };
                    i += 1 + n.len();
                    s.tags.insert(n.clone());
                    s.stack.push(Open::Head(n));
                }
                b'{' => {
                    s.holes.push((i, s.stack.clone()));
                    s.stack.push(Open::Hole);
                    value = false;
                    i += 1;
                }
                _ => {
                    i += 1;
                    while i < b.len() && !code.is_char_boundary(i) {
                        i += 1;
                    }
                    s.last = Some((i, s.stack.clone()));
                }
            },
            Some(Open::Head(n)) => match c {
                b'"' | b'\'' => match code[i + 1..].find(c as char) {
                    Some(n) => i += n + 2,
                    None => break,
                },
                b'{' => {
                    s.stack.push(Open::Hole);
                    value = false;
                    i += 1;
                }
                b'/' if b.get(i + 1) == Some(&b'>') => {
                    s.stack.pop();
                    i += 2;
                    s.last = Some((i, s.stack.clone()));
                    value = true;
                }
                b'>' => {
                    let n = n.clone();
                    s.stack.pop();
                    s.stack.push(Open::Tag(n));
                    i += 1;
                    s.last = Some((i, s.stack.clone()));
                }
                _ => i += 1,
            },
            Some(Open::Template) => match c {
                b'\\' => i += 2,
                b'`' => {
                    s.stack.pop();
                    value = true;
                    i += 1;
                }
                b'$' if b.get(i + 1) == Some(&b'{') => {
                    s.stack.push(Open::Hole);
                    value = false;
                    i += 2;
                }
                _ => i += 1,
            },
            _ => match c {
                b'\n' | b' ' | b'\t' | b'\r' => {
                    i += 1;
                    if c == b'\n' && s.stack.is_empty() && !code[..i].trim_end().ends_with(')') {
                        s.outer = Some((i, Vec::new()));
                    }
                }
                b'"' | b'\'' => {
                    i += 1;
                    while i < b.len() && b[i] != c {
                        i += if b[i] == b'\\' { 2 } else { 1 };
                    }
                    i += 1;
                    value = true;
                }
                b'`' => {
                    s.stack.push(Open::Template);
                    i += 1;
                }
                b'/' if b.get(i + 1) == Some(&b'/') => i += code[i..].find('\n').unwrap_or(b.len() - i),
                b'/' if b.get(i + 1) == Some(&b'*') => match code[i..].find("*/") {
                    Some(n) => i += n + 2,
                    None => break,
                },
                b'/' if !value => {
                    // A pattern, to its end on this line.
                    i += 1;
                    let mut set = false;
                    while i < b.len() && b[i] != b'\n' && (set || b[i] != b'/') {
                        match b[i] {
                            b'\\' => i += 1,
                            b'[' => set = true,
                            b']' => set = false,
                            _ => {}
                        }
                        i += 1;
                    }
                    i += 1;
                    value = true;
                }
                b'<' if !value => {
                    let Some(n) = tag_name(&code[i + 1..]) else { break };
                    i += 1 + n.len();
                    s.tags.insert(n.clone());
                    s.stack.push(Open::Head(n));
                }
                b'(' | b'[' | b'{' => {
                    s.stack.push(match c {
                        b'(' => Open::Round,
                        b'[' => Open::Square,
                        _ => Open::Curly,
                    });
                    value = false;
                    i += 1;
                }
                b')' | b']' | b'}' => {
                    let hole = s.stack.pop() == Some(Open::Hole);
                    value = c != b'}';
                    i += 1;
                    if hole && matches!(s.stack.last(), Some(Open::Tag(_))) {
                        s.holes.pop();
                        s.last = Some((i, s.stack.clone()));
                    }
                    // Not after `)`: `function Home()` alone counts as a declaration.
                    if c == b'}' && s.stack.is_empty() {
                        s.outer = Some((i, Vec::new()));
                    }
                }
                _ if word(c) => {
                    let from = i;
                    while i < b.len() && word(b[i]) {
                        i += 1;
                    }
                    value = !matches!(&code[from..i], "return" | "case" | "default" | "typeof" | "in" | "of" | "await" | "yield" | "else" | "do" | "void" | "delete" | "new");
                }
                _ => {
                    value = false;
                    i += 1;
                }
            },
        }
        // A hole's own end drops it above; one left by a mismatch is stale.
        while s.holes.last().is_some_and(|h| h.1.len() >= s.stack.len()) && !s.holes.is_empty() {
            s.holes.pop();
        }
    }
    s
}

/// The name after `<`: also `motion.div` and, for `<>`, none. None when more
/// has to arrive to know it.
fn tag_name(rest: &str) -> Option<String> {
    let n = rest.find(|c: char| !(c.is_alphanumeric() || matches!(c, '.' | '-' | '_' | ':' | '$')))?;
    Some(rest[..n].to_owned())
}

fn page(app: &Path, at: &Path, was: &str, head: &str, text: &str, tail: &str, old: Option<&str>) -> Option<String> {
    let code = format!("{head}{text}");
    let s = scan(&code);
    // An edit ends as deep as what it replaces did.
    let base = old.map(|o| scan(&format!("{head}{o}")).stack).unwrap_or_default();
    let needed = exports(was);
    let cuts = s.last.iter().chain(s.holes.iter().rev()).chain(s.outer.iter());
    for (end, open) in cuts.take(6) {
        if *end <= head.len() || !open.starts_with(&base) {
            continue;
        }
        let mut next = code[..*end].to_owned();
        next.extend(open[base.len()..].iter().rev().map(Open::close));
        next.push_str(tail);
        if let Some(good) = works(app, at, next, &needed, &s.tags) {
            return Some(good);
        }
    }
    None
}

fn kind(at: &Path) -> SourceType {
    SourceType::from_path(at).unwrap_or_else(|_| SourceType::tsx())
}

fn options() -> ParseOptions {
    ParseOptions { build_module_record: true, ..ParseOptions::default() }
}

/// What a file gives to others.
fn exports(code: &str) -> HashSet<String> {
    let arena = Allocator::default();
    let parsed = Parser::new(&arena, code, SourceType::tsx()).with_options(options()).parse();
    parsed.module_record.as_ref().map(given).unwrap_or_default()
}

fn given(m: &oxc_syntax::module_record::ModuleRecord) -> HashSet<String> {
    m.local_export_entries
        .iter()
        .chain(m.indirect_export_entries.iter())
        .filter(|e| !e.is_type)
        .filter_map(|e| match &e.export_name {
            ExportExportName::Name(n) => Some(n.name.to_string()),
            ExportExportName::Default(_) => Some("default".into()),
            ExportExportName::Null => None,
        })
        .collect()
}

/// The code, if it would run: it parses, gives what it gave before, and every
/// name in it exists. A component that is still to be written shows nothing.
fn works(app: &Path, at: &Path, code: String, needed: &HashSet<String>, tags: &HashSet<String>) -> Option<String> {
    let mut missing = Vec::new();
    {
        let arena = Allocator::default();
        let parsed = Parser::new(&arena, &code, kind(at)).with_options(options()).parse();
        if !parsed.diagnostics.is_empty() {
            return None;
        }
        let module = parsed.module_record.as_ref()?;
        if !needed.is_subset(&given(module)) || !module.requested_modules.keys().all(|m| found(app, at, m.as_str())) {
            return None;
        }
        let built = SemanticBuilder::new_compiler().with_check_syntax_error(true).build(&parsed.program);
        if !built.diagnostics.is_empty() {
            return None;
        }
        let names = built.semantic.scoping();
        for (name, uses) in names.root_unresolved_references() {
            let name = name.as_str();
            if GLOBALS.contains(&name) || uses.iter().all(|u| names.get_reference(*u).is_type()) {
                continue;
            }
            if !tags.contains(name) || !name.starts_with(|c: char| c.is_ascii_uppercase()) {
                return None;
            }
            missing.push(name.to_owned());
        }
    }
    let mut code = code;
    for name in missing {
        code.push_str(&format!("\nfunction {name}(_: object) {{ return null }}"));
    }
    Some(code)
}

/// Whether an import leads somewhere.
fn found(app: &Path, at: &Path, name: &str) -> bool {
    let name = name.split('?').next().unwrap_or(name);
    let local = match name.strip_prefix("#/").or_else(|| name.strip_prefix("@/")) {
        Some(rest) => Some(app.join("src").join(rest)),
        None if name.starts_with('.') => at.parent().map(|d| d.join(name)),
        None => None,
    };
    let Some(to) = local else {
        let parts = if name.starts_with('@') { 2 } else { 1 };
        let package: PathBuf = name.split('/').take(parts).collect();
        return name.starts_with("node:") || app.join("node_modules").join(package).exists();
    };
    to.is_file() || ["tsx", "ts", "jsx", "js"].iter().any(|e| PathBuf::from(format!("{}.{e}", to.display())).is_file() || to.join(format!("index.{e}")).is_file())
}

const GLOBALS: &[&str] = &[
    "undefined", "NaN", "Infinity", "globalThis", "window", "document", "navigator", "location", "history", "console", "process", "localStorage", "sessionStorage", "fetch", "Object", "Array", "String", "Number", "Boolean",
    "Symbol", "BigInt", "Math", "JSON", "Date", "RegExp", "Map", "Set", "WeakMap", "WeakSet", "Promise", "Proxy", "Reflect", "Intl", "Error", "TypeError", "RangeError", "URL", "URLSearchParams", "FormData", "Blob", "File",
    "FileReader", "Headers", "Request", "Response", "AbortController", "AbortSignal", "Event", "CustomEvent", "KeyboardEvent", "MouseEvent", "Node", "Element", "HTMLElement", "HTMLInputElement", "HTMLButtonElement",
    "HTMLFormElement", "HTMLCanvasElement", "Image", "Audio", "IntersectionObserver", "ResizeObserver", "MutationObserver", "WebSocket", "EventSource", "performance", "crypto", "structuredClone", "matchMedia", "getComputedStyle",
    "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "queueMicrotask", "alert", "confirm", "prompt", "parseInt", "parseFloat", "isNaN",
    "isFinite", "encodeURIComponent", "decodeURIComponent", "encodeURI", "decodeURI", "btoa", "atob", "Uint8Array", "Float32Array", "ArrayBuffer", "TextEncoder", "TextDecoder", "scrollTo", "addEventListener", "removeEventListener",
];

#[cfg(test)]
mod tests {
    use super::*;

    fn app() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("live-{}", Uuid::now_v7()));
        for p in ["src/pages", "node_modules/react", "node_modules/lucide-react"] {
            std::fs::create_dir_all(dir.join(p)).unwrap();
        }
        std::fs::write(dir.join("src/utils.ts"), "export const cn = 1").unwrap();
        dir.canonicalize().unwrap()
    }

    const WAS: &str = "export function Home() {\n  return <h1>Old</h1>\n}\n";
    const PAGE: &str = r##"import { useState } from 'react'
import { Clock, Wheat } from 'lucide-react'
import { cn } from '#/utils'

type Bread = { name: string; price: number }
const breads: Bread[] = [
  { name: 'Ladi pav', price: 40 },
  { name: "Baker's rye", price: 180 },
]

// It's the page people see.
export function Home() {
  const [open, setOpen] = useState<string | null>(null)
  const few = breads.length < 3 && 1 > 0
  return (
    <main className={cn ? `p-8 ${few ? 'a' : 'b'}` : ''} onClick={() => setOpen(null)}>
      <Header title="Pune's oven" icon={<Wheat size={20} />} />
      <h1 className="text-5xl">Bread, don't wait</h1>
      <img src="/a.png" alt="" />
      <ul>
        {breads.map((b) => (
          <li key={b.name}>
            <b>{b.name}</b> ₹{b.price} {open === b.name ? <Clock /> : null}
          </li>
        ))}
      </ul>
      {open && <p>{open.replace(/[<>/]/g, '')}</p>}
      <>
        <Footer />
      </>
    </main>
  )
}

function Header({ title, icon }: { title: string; icon: React.ReactNode }) {
  return <header>{icon}<span>{title}</span></header>
}

const Footer = () => <footer>Open from six</footer>
"##;

    /// However much has arrived, what is shown is code that runs, and it
    /// grows nearly with every letter of the page itself.
    #[test]
    fn a_page_shows_at_every_letter() {
        let app = app();
        let at = app.join("src/pages/home.tsx");
        let (mut shown, mut last) = (0, String::new());
        for (n, _) in PAGE.char_indices() {
            if let Some(f) = page(&app, &at, WAS, "", &PAGE[..n], "", None) {
                assert!(exports(&f).contains("Home"));
                shown += usize::from(f != last);
                last = f;
            }
        }
        assert!(shown > 120, "only {shown} steps");
        assert!(last.contains("Open from six") || last.contains("function Footer"), "{last}");
        // Halfway through the title; the header isn't written yet.
        let cut = PAGE.find("don't wait").unwrap() + 3;
        let f = page(&app, &at, WAS, "", &PAGE[..cut], "", None).unwrap();
        assert!(f.contains(">Bread, don</h1></main>)}") && f.contains("function Header(_: object) { return null }"), "{f}");
        // In the list, each row as it comes.
        let cut = PAGE.find("</b> ₹").unwrap() + 8;
        assert!(page(&app, &at, WAS, "", &PAGE[..cut], "", None).unwrap().contains("₹</li>))}</ul></main>)}"));
        std::fs::remove_dir_all(app).ok();
    }

    #[test]
    fn what_would_break_the_page_waits() {
        let app = app();
        let at = app.join("src/pages/home.tsx");
        let show = |t: &str| page(&app, &at, WAS, "", t, "", None);
        assert!(show("import { A } from './not-there'\nexport function Home() { return <p>Hi").is_none(), "a file that isn't there yet");
        assert!(show("import x from 'some-package'\nexport function Home() { return <p>Hi").is_none(), "a package that isn't there");
        assert!(show("export function Home() { return <p>{prices.length} breads").is_none(), "a value written further down");
        assert!(show("export function Home()\n").is_none(), "a page without its body");
        assert!(show("export function Other() { return <p>Hi").is_none(), "what others import is gone");
        assert!(show("export function Home() { return <p>Hi").is_some());
        std::fs::remove_dir_all(app).ok();
    }

    #[test]
    fn an_edit_shows_in_its_place() {
        let app = app();
        let at = app.join("src/pages/home.tsx");
        let was = PAGE;
        let old = "      <img src=\"/a.png\" alt=\"\" />\n";
        let (head, tail) = was.split_once(old).unwrap();
        let f = page(&app, &at, was, head, "      <section>\n        <h2>Fresh at s", tail, Some(old)).unwrap();
        assert!(f.contains("<h2>Fresh at s</h2></section>      <ul>") && f.ends_with(tail), "{f}");
        // Inside a tag's quotes nothing can be shown before it is complete.
        assert!(page(&app, &at, was, was.split_once("text-5xl").unwrap().0, "text-", was.split_once("text-5xl").unwrap().1, Some("text-5xl")).is_none());
        std::fs::remove_dir_all(app).ok();
    }

    #[test]
    fn colors_change_as_they_are_written() {
        let was = "@import 'tailwindcss';\n:root { --a: red; }\n";
        let f = css(was, "", "@import url('x;y');\n@import 'tailwindcss';\n:root {\n  --a: blue;\n  --b: gre", "", true).unwrap();
        assert!(f.starts_with(was) && f.matches("@import").count() == 1 && f.ends_with("--a: blue;}"), "{f}");
        assert_eq!(css(was, ":root { ", "--a: blue; --c: 1", " }", false).unwrap(), ":root { --a: blue; }");
        assert!(css(was, "", "/* not yet", "", true).is_none());
    }

    #[test]
    fn a_broken_off_reply_leaves_the_file_as_it_was() {
        let dir = app();
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        let p = dir.join("src/pages/home.tsx");
        std::fs::write(&p, WAS).unwrap();
        let ws = Workspace::new(dir.clone()).unwrap();
        let put = |l: &Live| {
            let args = json!({ "path": "src/pages/home.tsx", "contents": "export function Home() {\n  return <h1>New one" }).to_string();
            let f = draw(&ws, &dir, &l.inner, "c1", "src/pages/home.tsx", true, &args).unwrap();
            show(&ws, &l.inner, f);
            assert!(std::fs::read_to_string(&p).unwrap().contains("New one</h1>"));
        };
        let live = Live::new(&ws, Uuid::now_v7(), Uuid::now_v7(), false);
        put(&live);
        drop(live);
        assert_eq!(std::fs::read_to_string(&p).unwrap(), WAS);
        assert!(!dir.join(KEPT).exists());
        // The server went down in between: the next run finds it.
        let live = Live::new(&ws, Uuid::now_v7(), Uuid::now_v7(), false);
        put(&live);
        std::mem::forget(live);
        recover(&ws);
        assert_eq!(std::fs::read_to_string(&p).unwrap(), WAS);
        // A person's own save in between stays.
        let live = Live::new(&ws, Uuid::now_v7(), Uuid::now_v7(), false);
        put(&live);
        std::fs::write(&p, "theirs").unwrap();
        live.give_back("c1");
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "theirs");
        std::fs::remove_dir_all(dir).ok();
    }
}

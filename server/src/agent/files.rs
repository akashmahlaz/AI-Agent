//! The agent's work on a folder of code: its boundaries, the tools that read,
//! search and change files, and running a command to its end.
//!
//! The server and the `love` command line tool share this file, so an agent
//! behaves the same in the cloud and on a person's own computer. Nothing here
//! knows about the database, GitHub or a sandbox.

use std::{
    collections::{HashSet, VecDeque},
    path::{Component, Path, PathBuf},
    sync::Arc,
    time::Duration,
};

use anyhow::{Context, Result, anyhow, bail};
use ignore::WalkBuilder;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use tokio::{io::AsyncReadExt, process::Command, time::timeout};

const MAX_FILE_BYTES: usize = 10_000_000; // 10MB
/// Long enough for most checks; a script that hangs costs no more than this.
const DEFAULT_EXEC_TIMEOUT_SECS: u64 = 120;
const MAX_LIST_ENTRIES: usize = 500;
const MAX_SEARCH_RESULTS: usize = 200;

/// Largest index `<= i` that sits on a UTF-8 char boundary.
pub fn floor_char_boundary(s: &str, i: usize) -> usize {
    if i >= s.len() {
        return s.len();
    }
    let mut i = i;
    while !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

#[derive(Clone)]
pub struct Workspace {
    root: Arc<PathBuf>,
    /// The repository environment's secrets and cache for agent commands,
    /// set once setup has run (shared by every clone of this workspace).
    extra: Arc<std::sync::RwLock<Arc<super::sandbox::Extra>>>,
}

impl Workspace {
    pub fn new(root: PathBuf) -> Result<Self> {
        std::fs::create_dir_all(&root)
            .with_context(|| format!("creating workspace root {}", root.display()))?;
        let canonical = std::fs::canonicalize(&root)
            .with_context(|| format!("canonicalizing workspace root {}", root.display()))?;
        Ok(Self {
            root: Arc::new(canonical),
            extra: Default::default(),
        })
    }

    pub fn extra(&self) -> Arc<super::sandbox::Extra> {
        self.extra.read().map(|e| e.clone()).unwrap_or_default()
    }

    pub fn set_extra(&self, extra: super::sandbox::Extra) {
        if let Ok(mut e) = self.extra.write() {
            *e = Arc::new(extra);
        }
    }

    pub fn root(&self) -> &Path {
        self.root.as_path()
    }

    /// Resolve a relative path inside the workspace, refusing absolute paths,
    /// any `..` component that would escape the root, and symlinks that point
    /// outside it. Repos can contain symlinks and sandboxed commands can make
    /// them, and these file tools run on the host, so a link to a server file
    /// must never be followed.
    pub fn resolve(&self, rel: &str) -> Result<PathBuf> {
        let lexical = self.resolve_lexical(rel)?;
        self.confine(&lexical)?;
        Ok(lexical)
    }

    /// Checks that the deepest part of `path` that exists, with every symlink
    /// followed, is still inside the workspace. Parts that don't exist yet
    /// can't be links.
    fn confine(&self, path: &Path) -> Result<()> {
        let mut existing = path.to_path_buf();
        while std::fs::symlink_metadata(&existing).is_err() {
            if !existing.pop() {
                bail!("path escapes workspace");
            }
        }
        let real = std::fs::canonicalize(&existing).context("resolving path")?;
        if !real.starts_with(self.root.as_ref()) {
            bail!("path leads outside the workspace through a symlink");
        }
        Ok(())
    }

    fn resolve_lexical(&self, rel: &str) -> Result<PathBuf> {
        let candidate = Path::new(rel);
        if candidate.is_absolute() {
            bail!("path must be relative to workspace root: {rel}");
        }
        let mut joined = self.root.as_ref().clone();
        for component in candidate.components() {
            match component {
                Component::CurDir => {}
                Component::ParentDir => {
                    if !joined.pop() || !joined.starts_with(self.root.as_ref()) {
                        bail!("path escapes workspace: {rel}");
                    }
                }
                Component::Normal(name) => joined.push(name),
                Component::Prefix(_) | Component::RootDir => {
                    bail!("path must be relative: {rel}");
                }
            }
        }
        if !joined.starts_with(self.root.as_ref()) {
            bail!("path escapes workspace: {rel}");
        }
        Ok(joined)
    }
}

/// The tools that read and change files, as the model sees them.
pub fn definitions() -> Vec<Value> {
    vec![
        tool_def(
            "read_file",
            "Read a text file. Up to 2,000 lines come at once; use offset and limit for a part of a longer file.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["path"],
                "properties": {
                    "path": { "type": "string", "description": "Workspace-relative file path." },
                    "offset": { "type": "integer", "minimum": 1, "description": "First line to read, from 1." },
                    "limit": { "type": "integer", "minimum": 1, "description": "How many lines." }
                }
            }),
        ),
        tool_def(
            "edit_file",
            "Replace exact text in a file. The best tool for a small change. old_text must match the file, spaces included, in one place only: include a line or two around it.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["path", "old_text", "new_text"],
                "properties": {
                    "path": { "type": "string" },
                    "old_text": { "type": "string" },
                    "new_text": { "type": "string" },
                    "replace_all": { "type": "boolean", "description": "Replace every match." }
                }
            }),
        ),
        tool_def(
            "write_file",
            "Create a file, or replace all of its contents.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["path", "contents"],
                "properties": {
                    "path": { "type": "string" },
                    "contents": { "type": "string" }
                }
            }),
        ),
        tool_def(
            "apply_patch",
            "Apply a unified diff: for several changes at once, over one or more files. Hunks are placed by their context lines, so copy those from the file. All of it applies, or none.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["diff"],
                "properties": {
                    "diff": { "type": "string", "description": "Unified diff with workspace-relative paths." }
                }
            }),
        ),
        tool_def(
            "list_dir",
            "List a folder. Skips files ignored by git.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "path": { "type": "string", "default": "." },
                    "depth": { "type": "integer", "minimum": 1, "maximum": 5, "default": 1 }
                }
            }),
        ),
        tool_def(
            "search",
            "Search file contents, or file names with `names`. Skips files ignored by git.",
            json!({
                "type": "object",
                "additionalProperties": false,
                "required": ["query"],
                "properties": {
                    "query": { "type": "string" },
                    "regex": { "type": "boolean", "description": "query is a regular expression." },
                    "ignore_case": { "type": "boolean" },
                    "names": { "type": "boolean", "description": "Match file paths instead of contents." },
                    "path":  { "type": "string", "description": "Folder or file to search in." },
                    "glob":  { "type": "string", "description": "Only these files, like *.ts or src/**/*.rs." }
                }
            }),
        ),
    ]
}

pub fn tool_def(name: &str, description: &str, parameters: Value) -> Value {
    json!({
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": normalize_tool_parameters(parameters),
        }
    })
}

fn normalize_tool_parameters(parameters: Value) -> Value {
    let mut schema = match parameters {
        Value::Object(map) => Value::Object(map),
        _ => json!({ "type": "object", "properties": {} }),
    };

    normalize_json_schema(&mut schema);
    schema
}

fn normalize_json_schema(value: &mut Value) {
    let Some(object) = value.as_object_mut() else {
        return;
    };

    let is_object = object
        .get("type")
        .and_then(Value::as_str)
        .is_some_and(|kind| kind == "object")
        || object.contains_key("properties")
        || object.contains_key("required");

    if is_object {
        object.insert("type".to_owned(), Value::String("object".to_owned()));

        if !object.get("properties").is_some_and(Value::is_object) {
            object.insert("properties".to_owned(), Value::Object(Map::new()));
        }

        let property_names: HashSet<String> = object
            .get("properties")
            .and_then(Value::as_object)
            .map(|properties| properties.keys().cloned().collect())
            .unwrap_or_default();

        match object.get_mut("required") {
            Some(Value::Array(required)) => {
                required.retain(|item| {
                    item.as_str()
                        .map(|name| property_names.contains(name))
                        .unwrap_or(false)
                });
            }
            Some(_) => {
                object.remove("required");
            }
            None => {}
        }
    }

    if let Some(properties) = object.get_mut("properties").and_then(Value::as_object_mut) {
        for value in properties.values_mut() {
            normalize_json_schema(value);
        }
    }

    if let Some(items) = object.get_mut("items") {
        normalize_json_schema(items);
    }

    if let Some(additional) = object.get_mut("additionalProperties") {
        if additional.is_object() {
            normalize_json_schema(additional);
        }
    }
}

/// Walking a big repository is blocking work: it leaves the async threads free.
pub async fn off_thread(ws: &Workspace, input: &Value, f: fn(&Workspace, &Value) -> Result<Value>) -> Result<Value> {
    let (ws, input) = (ws.clone(), input.clone());
    tokio::task::spawn_blocking(move || f(&ws, &input)).await.context("the search stopped")?
}

const READ_LINES: usize = 2_000;
const READ_BYTES: usize = 50_000;
const READ_LINE: usize = 2_000;

pub async fn read_file(ws: &Workspace, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        path: String,
        #[serde(default)]
        offset: Option<usize>,
        #[serde(default)]
        limit: Option<usize>,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    let path = ws.resolve(&args.path)?;
    if path.is_dir() {
        bail!("{} is a folder; use list_dir", args.path);
    }
    let bytes = match tokio::fs::read(&path).await {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let near = same_name(ws, &args.path).await;
            if near.is_empty() {
                bail!("{} doesn't exist", args.path);
            }
            bail!("{} doesn't exist. Files with that name: {}", args.path, near.join(", "));
        }
        Err(e) => return Err(e).with_context(|| format!("reading {}", args.path)),
    };
    if bytes.len() > MAX_FILE_BYTES {
        bail!("file too large ({} bytes, max {MAX_FILE_BYTES})", bytes.len());
    }
    let text = String::from_utf8(bytes).context("this isn't a text file")?;
    let total = text.lines().count();
    let from = args.offset.unwrap_or(1).max(1);
    if from > total && total > 0 {
        bail!("{} has {total} lines; offset {from} is past the end", args.path);
    }
    let mut out = String::new();
    let mut to = from.saturating_sub(1);
    for line in text.split_inclusive('\n').skip(from - 1).take(args.limit.unwrap_or(READ_LINES).clamp(1, READ_LINES)) {
        if !out.is_empty() && out.len() + line.len().min(READ_LINE) > READ_BYTES {
            break;
        }
        if line.len() > READ_LINE {
            out.push_str(&line[..floor_char_boundary(line, READ_LINE)]);
            out.push_str(" [… long line cut]\n");
        } else {
            out.push_str(line);
        }
        to += 1;
    }
    Ok(json!({ "path": args.path, "contents": out, "start_line": from, "end_line": to, "total_lines": total }))
}

/// Files with the same name elsewhere in the workspace.
async fn same_name(ws: &Workspace, rel: &str) -> Vec<String> {
    let Some(name) = Path::new(rel).file_name().and_then(|n| n.to_str()).map(str::to_owned) else { return vec![] };
    let ws = ws.clone();
    tokio::task::spawn_blocking(move || {
        let mut near: Vec<String> = walk(ws.root())
            .build()
            .flatten()
            .filter(|e| e.file_type().is_some_and(|t| t.is_file()) && e.file_name().to_str() == Some(&name))
            .take(200)
            .map(|e| rel_path(&ws, e.path()))
            .collect();
        // The nearest to the top first: old copies and fixtures sit deeper.
        near.sort_by_key(|p| p.matches('/').count());
        near.truncate(5);
        near
    })
    .await
    .unwrap_or_default()
}

/// The workspace's own files: what git ignores and git's folder are left out.
pub fn walk(dir: &Path) -> WalkBuilder {
    let mut w = WalkBuilder::new(dir);
    w.hidden(false).git_ignore(true).require_git(false).filter_entry(|e| e.file_name() != ".git");
    w
}

pub fn rel_path(ws: &Workspace, path: &Path) -> String {
    path.strip_prefix(ws.root()).unwrap_or(path).to_string_lossy().replace('\\', "/")
}

pub async fn edit_file(ws: &Workspace, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        path: String,
        old_text: String,
        new_text: String,
        #[serde(default)]
        replace_all: bool,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    let c = super::edit::replace(ws, &args.path, &args.old_text, &args.new_text, args.replace_all).await?;
    Ok(changes_json(vec![c]))
}

/// What an edit changed, with the diff people see.
fn changes_json(changes: Vec<super::edit::Change>) -> Value {
    let diff = changes.iter().map(|c| c.diff.as_str()).collect::<String>();
    let list: Vec<Value> = changes.iter().map(|c| json!({ "path": c.path, "added": c.added, "removed": c.removed })).collect();
    json!({ "changes": list, "diff": diff })
}

pub async fn write_file(ws: &Workspace, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        path: String,
        contents: String,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    let path = ws.resolve(&args.path)?;
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .with_context(|| format!("creating parent of {}", path.display()))?;
    }
    // A binary or missing file counts as empty: everything written is new.
    let before = tokio::fs::read_to_string(&path).await.unwrap_or_default();
    tokio::fs::write(&path, args.contents.as_bytes())
        .await
        .with_context(|| format!("writing {}", path.display()))?;
    let mut out = changes_json(vec![super::edit::change(&args.path, &before, &args.contents)]);
    out["path"] = json!(args.path);
    out["bytes"] = json!(args.contents.len());
    Ok(out)
}

pub async fn apply_patch(ws: &Workspace, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        diff: String,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    Ok(changes_json(super::edit::apply_patch(ws, &args.diff).await?))
}

pub fn list_dir(ws: &Workspace, input: &Value) -> Result<Value> {
    #[derive(Deserialize, Default)]
    struct Args {
        #[serde(default)]
        path: Option<String>,
        #[serde(default)]
        depth: Option<usize>,
    }
    let args: Args = serde_json::from_value(input.clone()).unwrap_or_default();
    let rel = args.path.unwrap_or_else(|| ".".to_owned());
    let target = ws.resolve(&rel)?;
    if !target.is_dir() {
        bail!("{rel} isn't a folder");
    }
    let mut entries = Vec::new();
    let mut truncated = false;
    let mut w = walk(&target);
    w.max_depth(Some(args.depth.unwrap_or(1).clamp(1, 5))).sort_by_file_name(|a, b| a.cmp(b));
    for entry in w.build().flatten() {
        if entry.path() == target {
            continue;
        }
        if entries.len() >= MAX_LIST_ENTRIES {
            truncated = true;
            break;
        }
        let kind = if entry.file_type().is_some_and(|t| t.is_dir()) { "dir" } else { "file" };
        entries.push(json!({ "path": rel_path(ws, entry.path()), "type": kind }));
    }
    Ok(json!({ "path": rel, "entries": entries, "truncated": truncated }))
}

pub fn search(ws: &Workspace, input: &Value) -> Result<Value> {
    #[derive(Deserialize)]
    struct Args {
        query: String,
        #[serde(default)]
        path: Option<String>,
        #[serde(default)]
        glob: Option<String>,
        #[serde(default)]
        regex: bool,
        #[serde(default)]
        ignore_case: bool,
        #[serde(default)]
        names: bool,
    }
    let args: Args = serde_json::from_value(input.clone())?;
    if args.query.is_empty() {
        bail!("search query must not be empty");
    }
    let pattern = if args.regex { args.query.clone() } else { regex::escape(&args.query) };
    let re = regex::RegexBuilder::new(&pattern).case_insensitive(args.ignore_case).build().map_err(|e| anyhow!("that isn't a valid regular expression: {e}"))?;
    let scope = ws.resolve(args.path.as_deref().unwrap_or("."))?;
    if !scope.exists() {
        bail!("{} doesn't exist", args.path.as_deref().unwrap_or("."));
    }
    let mut w = walk(&scope);
    if let Some(glob) = args.glob.as_deref().map(str::trim).filter(|g| !g.is_empty()) {
        let mut o = ignore::overrides::OverrideBuilder::new(ws.root());
        o.add(glob).map_err(|e| anyhow!("that isn't a valid glob: {e}"))?;
        w.overrides(o.build()?);
    }

    // Files are read on several threads; the matches are put in order after.
    // Every file is looked at: stopping early would hide whole folders.
    const GATHER: usize = 20_000;
    let word = !args.regex && args.query.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '$');
    let found: std::sync::Mutex<(usize, Vec<Found>)> = std::sync::Mutex::default();
    w.build_parallel().run(|| {
        let (re, found, ws) = (&re, &found, &ws);
        Box::new(move |entry| {
            use ignore::WalkState::Continue;
            let Ok(entry) = entry else { return Continue };
            if !entry.file_type().is_some_and(|t| t.is_file()) {
                return Continue;
            }
            let path = rel_path(ws, entry.path());
            let mut f = Found { named: re.is_match(path.rsplit('/').next().unwrap_or(&path)), ..Found::default() };
            if args.names {
                f.all = usize::from(re.is_match(&path));
            } else {
                if entry.metadata().map(|m| m.len() > MAX_FILE_BYTES as u64).unwrap_or(true) {
                    return Continue;
                }
                let Ok(text) = std::fs::read(entry.path()).map_err(|_| ()).and_then(|b| String::from_utf8(b).map_err(|_| ())) else { return Continue };
                if !re.is_match(&text) {
                    return Continue;
                }
                for (i, line) in text.lines().enumerate() {
                    if let Some(m) = re.find(line) {
                        f.all += 1;
                        let defines = word && defines(line, m.start(), m.end());
                        if f.lines.len() < MAX_SEARCH_RESULTS || defines && !f.defines {
                            // Around the match, so a long line still shows it.
                            let from = floor_char_boundary(line, m.start().saturating_sub(80));
                            f.lines.push((!defines, i + 1, line[from..].chars().take(240).collect()));
                        }
                        f.defines |= defines;
                    }
                }
            }
            if f.all == 0 {
                return Continue;
            }
            f.path = path;
            let mut all = found.lock().unwrap_or_else(|e| e.into_inner());
            if all.0 >= GATHER {
                f.lines.sort();
                f.lines.truncate(SHARE);
            }
            all.0 += f.lines.len();
            all.1.push(f);
            Continue
        })
    });
    let mut found = found.into_inner().unwrap_or_else(|e| e.into_inner()).1;
    let total: usize = found.iter().map(|f| f.all).sum();
    let truncated = total > MAX_SEARCH_RESULTS;
    if truncated {
        // What doesn't fit is chosen by what it is, not by the alphabet: where
        // the word is defined, then files named after it, code before prose.
        found.sort_by(|a, b| a.rank().cmp(&b.rank()).then_with(|| a.path.cmp(&b.path)));
    } else {
        found.sort_by(|a, b| a.path.cmp(&b.path));
    }
    if args.names {
        found.truncate(MAX_SEARCH_RESULTS);
        return Ok(json!({ "query": args.query, "files": found.into_iter().map(|f| f.path).collect::<Vec<_>>(), "truncated": truncated }));
    }
    let mut left = MAX_SEARCH_RESULTS;
    // Every file gets a few lines before any gets all of its own.
    let mut take: Vec<usize> = found.iter().map(|f| if truncated { let n = f.lines.len().min(SHARE).min(left); left -= n; n } else { f.lines.len() }).collect();
    if truncated {
        for (f, n) in found.iter().zip(&mut take) {
            let more = (f.lines.len() - *n).min(left);
            *n += more;
            left -= more;
        }
    }
    let (mut hits, mut more) = (Vec::new(), std::collections::BTreeMap::<String, usize>::new());
    for (mut f, n) in found.into_iter().zip(take) {
        f.lines.sort();
        f.lines.truncate(n);
        f.lines.sort_by_key(|l| l.1);
        if f.all > n {
            let place = f.path.split('/').take(2).collect::<Vec<_>>().join("/");
            *more.entry(place).or_default() += f.all - n;
        }
        hits.extend(f.lines.into_iter().map(|(_, line, preview)| json!({ "path": f.path, "line": line, "preview": preview })));
    }
    let mut out = json!({ "query": args.query, "hits": hits, "truncated": truncated });
    if truncated {
        let mut more: Vec<(String, usize)> = more.into_iter().collect();
        more.sort_by_key(|m| std::cmp::Reverse(m.1));
        out["total"] = json!(total);
        out["not_shown"] = more.into_iter().take(12).map(|(path, hits)| json!({ "path": path, "hits": hits })).collect();
    }
    Ok(out)
}

/// What a search left out, and where that is, in words for the model.
pub fn left_out(found: &Value) -> Option<String> {
    let places: Vec<String> = found["not_shown"].as_array()?.iter().map(|m| format!("{} ({})", m["path"].as_str().unwrap_or(""), m["hits"])).collect();
    Some(format!("{} matches in all. More of them in: {}. To see those, search with `path`, or for something narrower.", found["total"], places.join(", ")))
}

/// Lines each file is sure of when there are too many matches.
const SHARE: usize = 5;

/// What was found in one file.
#[derive(Default)]
struct Found {
    path: String,
    /// The match is in the file's own name.
    named: bool,
    /// The word is defined here.
    defines: bool,
    /// Every line that matches, also those that aren't kept.
    all: usize,
    /// Whether it is an ordinary line, its number, and the line.
    lines: Vec<(bool, usize, String)>,
}

impl Found {
    fn rank(&self) -> (bool, bool, bool) {
        let name = self.path.rsplit('/').next().unwrap_or("").to_ascii_lowercase();
        let beside = [".md", ".mdx", ".txt", ".rst", ".json", ".lock", ".csv", ".svg", ".snap", ".map", ".min.js", ".yaml", ".yml"].iter().any(|e| name.ends_with(e));
        (!self.defines, !self.named, beside)
    }
}

/// Whether a line defines the word it holds between these places.
fn defines(line: &str, from: usize, to: usize) -> bool {
    const KINDS: [&str; 20] = [
        "fn", "struct", "enum", "trait", "type", "mod", "macro_rules!", "const", "static", "let", "var", "class", "interface", "function", "function*", "def", "func", "module", "object", "table",
    ];
    let part = |c: char| c.is_alphanumeric() || c == '_';
    !line[to..].starts_with(part) && !line[..from].ends_with(part) && line[..from].ends_with([' ', '\t']) && line[..from].split_whitespace().next_back().is_some_and(|w| KINDS.contains(&w))
}

/// A stream's start and end, however long it runs: the pipe is always read
/// to its end, so a noisy command never blocks on a full one.
#[derive(Default)]
struct Kept {
    head: Vec<u8>,
    tail: VecDeque<u8>,
    total: usize,
}

const KEEP_HEAD: usize = 8_000;
const KEEP_TAIL: usize = 16_000;

impl Kept {
    fn push(&mut self, bytes: &[u8]) {
        self.total += bytes.len();
        let room = KEEP_HEAD.saturating_sub(self.head.len()).min(bytes.len());
        self.head.extend_from_slice(&bytes[..room]);
        self.tail.extend(&bytes[room..]);
        let over = self.tail.len().saturating_sub(KEEP_TAIL);
        self.tail.drain(..over);
    }

    fn text(&self) -> String {
        let tail: Vec<u8> = self.tail.iter().copied().collect();
        let cut = self.total - self.head.len() - tail.len();
        if cut == 0 {
            let all = [self.head.as_slice(), &tail].concat();
            return String::from_utf8_lossy(&all).into_owned();
        }
        format!("{}\n[… {cut} bytes left out …]\n{}", String::from_utf8_lossy(&self.head), String::from_utf8_lossy(&tail))
    }
}

/// Hears what a command prints, as it prints it.
pub type Live = Arc<dyn Fn(&[u8]) + Send + Sync>;

fn keep<R: tokio::io::AsyncRead + Unpin + Send + 'static>(mut from: R, into: Arc<std::sync::Mutex<Kept>>, live: Option<Live>) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut chunk = [0u8; 16_384];
        while let Ok(n) = from.read(&mut chunk).await {
            if n == 0 {
                break;
            }
            into.lock().unwrap_or_else(|e| e.into_inner()).push(&chunk[..n]);
            if let Some(live) = &live {
                live(&chunk[..n]);
            }
        }
    })
}

/// Runs a command to its end, or to its time limit, and says what it printed.
/// `label` is the command as the agent wrote it.
pub async fn run(command: Command, label: &str, timeout_secs: Option<u64>) -> Result<Value> {
    run_live(command, label, timeout_secs, None).await
}

/// The same, and `live` hears the output meanwhile.
pub async fn run_live(mut command: Command, label: &str, timeout_secs: Option<u64>, live: Option<Live>) -> Result<Value> {
    let timeout_secs = timeout_secs.unwrap_or(DEFAULT_EXEC_TIMEOUT_SECS).clamp(1, 1800);
    command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);

    // Its own session, so what it started stops with it, and nothing can ask
    // for a password on, or write over, the terminal `love` runs in.
    // SAFETY: setsid is safe to call between fork and exec.
    unsafe {
        command.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    let started = std::time::Instant::now();
    let mut child = command
        .spawn()
        .with_context(|| format!("spawning `{}`", label))?;
    let group = Group(child.id());

    let (out, err) = (Arc::new(std::sync::Mutex::new(Kept::default())), Arc::new(std::sync::Mutex::new(Kept::default())));
    let readers = [
        child.stdout.take().map(|h| keep(h, out.clone(), live.clone())),
        child.stderr.take().map(|h| keep(h, err.clone(), live.clone())),
    ];
    let status = match timeout(Duration::from_secs(timeout_secs), child.wait()).await {
        Ok(result) => Some(result.context("waiting on child process")?),
        Err(_) => None,
    };
    drop(group);
    // Something it left running can hold the pipe open: don't wait for that.
    let _ = timeout(Duration::from_secs(2), futures::future::join_all(readers.into_iter().flatten())).await;
    let text = |k: &std::sync::Mutex<Kept>| k.lock().unwrap_or_else(|e| e.into_inner()).text();
    let mut result = json!({
        "command": label,
        "exit_code": status.and_then(|s| s.code()),
        "stdout": text(&out),
        "stderr": text(&err),
        "duration_ms": started.elapsed().as_millis() as u64,
    });
    if status.is_none() {
        result["timed_out"] = json!(true);
        result["timeout_secs"] = json!(timeout_secs);
    }
    Ok(result)
}

/// A command's process group, ended when the call is over or cancelled.
pub(crate) struct Group(pub(crate) Option<u32>);

impl Drop for Group {
    fn drop(&mut self) {
        if let Some(pid) = self.0.and_then(|p| i32::try_from(p).ok()).filter(|p| *p > 1) {
            // SAFETY: a plain signal to the group this process just made.
            unsafe { libc::kill(-pid, libc::SIGKILL) };
        }
    }
}

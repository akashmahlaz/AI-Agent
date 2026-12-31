//! Chats that stay. Every message goes to the end of the chat's own file the
//! moment it is there, so nothing is lost when a window closes or a computer
//! stops. The files are plain JSON lines that only you can read.

use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::agent::context::NOTE;
use crate::agent::openai::ChatMessage;

#[derive(Serialize, Deserialize)]
struct Head {
    love: u8,
    folder: String,
    title: String,
}

/// Where a chat went on in the cloud.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Away {
    pub task: uuid::Uuid,
    /// The commit both sides have: what is new since then is to come.
    pub at: String,
    /// How many of its messages are here already.
    pub heard: usize,
}

#[derive(Serialize, Deserialize)]
struct Mark {
    away: Away,
}

#[derive(Debug)]
pub struct Session {
    pub away: Option<Away>,
    path: PathBuf,
    file: Option<File>,
    folder: String,
}

/// A chat from before, for the list.
pub struct Old {
    pub path: PathBuf,
    pub title: String,
    pub at: SystemTime,
}

fn folder(root: &Path) -> PathBuf {
    let id: String = Sha256::digest(root.to_string_lossy().as_bytes()).iter().take(8).map(|b| format!("{b:02x}")).collect();
    crate::config::data_dir().join("chats").join(id)
}

/// What the person said in a message, without what love put under it.
pub fn asked(m: &ChatMessage) -> Option<&str> {
    let parts = || m.content.as_ref()?.as_array()?.iter().find_map(|p| p["text"].as_str());
    let text = Some(m).filter(|m| m.role == "user")?.text_content().or_else(parts)?;
    let own = text.split(NOTE).next().unwrap_or("").trim();
    (!own.is_empty()).then_some(own)
}

impl Session {
    pub fn new(root: &Path) -> Self {
        Session { away: None, path: folder(root).join(format!("{}.jsonl", uuid::Uuid::now_v7())), file: None, folder: root.to_string_lossy().into_owned() }
    }

    /// Adds a message. A chat that can't be written goes on without its file.
    pub fn add(&mut self, m: &ChatMessage) {
        if let Err(e) = self.write(m) {
            tracing::warn!(error = %e, "the chat couldn't be saved");
        }
    }

    /// Remembers that the chat went to the cloud, or came back.
    pub fn mark(&mut self, away: Away) {
        let line = serde_json::to_vec(&Mark { away: away.clone() }).map_err(Into::into);
        if let Err(e) = line.and_then(|l| self.line("In the cloud", l)) {
            tracing::warn!(error = %e, "the chat couldn't be saved");
        }
        self.away = Some(away);
    }

    fn write(&mut self, m: &ChatMessage) -> Result<()> {
        // It begins with what was asked first.
        self.line(asked(m).unwrap_or("Untitled"), serde_json::to_vec(m)?)
    }

    fn line(&mut self, title: &str, mut line: Vec<u8>) -> Result<()> {
        if self.file.is_none() {
            let title = title.lines().next().unwrap_or("").chars().take(100).collect();
            fs::DirBuilder::new().recursive(true).mode(0o700).create(self.path.parent().context("no folder")?)?;
            let new = !self.path.exists();
            let mut f = OpenOptions::new().append(true).create(true).mode(0o600).open(&self.path)?;
            if new {
                writeln!(f, "{}", serde_json::to_string(&Head { love: 1, folder: self.folder.clone(), title })?)?;
            }
            self.file = Some(f);
        }
        if let Some(f) = &mut self.file {
            line.push(b'\n');
            f.write_all(&line)?;
        }
        Ok(())
    }

    /// Opens a chat from before.
    pub fn open(root: &Path, path: &Path) -> Result<(Self, Vec<ChatMessage>)> {
        let f = BufReader::new(File::open(path).context("That chat is gone")?);
        let (mut all, mut away): (Vec<ChatMessage>, _) = (Vec::new(), None);
        for line in f.lines().skip(1) {
            let line = line?;
            if let Ok(m) = serde_json::from_str::<Mark>(&line) {
                away = Some(m.away);
                continue;
            }
            // Half a line is where a computer stopped.
            let Ok(m) = serde_json::from_str::<ChatMessage>(&line) else { continue };
            // A call that never came back gets its answer here: models refuse
            // a question left open.
            if m.role != "tool" {
                close(&mut all);
            }
            all.push(m);
        }
        close(&mut all);
        Ok((Session { away, path: path.to_path_buf(), file: None, folder: root.to_string_lossy().into_owned() }, all))
    }
}

fn close(all: &mut Vec<ChatMessage>) {
    let Some(i) = all.iter().rposition(|m| m.role == "assistant") else { return };
    let have: Vec<String> = all[i + 1..].iter().filter_map(|m| m.tool_call_id.clone()).collect();
    let open: Vec<String> = all[i].tool_calls.iter().flatten().map(|c| c.id.clone()).filter(|id| !have.contains(id)).collect();
    all.extend(open.into_iter().map(|id| ChatMessage {
        role: "tool".into(),
        content: Some(serde_json::Value::String(r#"{"error":"love was closed before this ended"}"#.into())),
        name: None,
        tool_call_id: Some(id),
        tool_calls: None,
        reasoning: None,
    }));
}

/// The folders that have chats and are still there, the last used first.
pub fn folders() -> Vec<PathBuf> {
    let mut all: Vec<(SystemTime, PathBuf)> = fs::read_dir(crate::config::data_dir().join("chats"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|d| {
            let last = fs::read_dir(d.path()).ok()?.flatten().filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path()))).max()?;
            let mut first = String::new();
            BufReader::new(File::open(last.1).ok()?).read_line(&mut first).ok()?;
            let head: Head = serde_json::from_str(&first).ok()?;
            Some((last.0, PathBuf::from(head.folder))).filter(|f| f.1.is_dir())
        })
        .collect();
    all.sort_by(|a, b| b.cmp(a));
    all.into_iter().map(|f| f.1).collect()
}

/// The chats of this folder, the last one first.
pub fn list(root: &Path) -> Vec<Old> {
    let mut all: Vec<Old> = fs::read_dir(folder(root))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let mut first = String::new();
            BufReader::new(File::open(e.path()).ok()?).read_line(&mut first).ok()?;
            let head: Head = serde_json::from_str(&first).ok()?;
            Some(Old { path: e.path(), title: head.title, at: e.metadata().ok()?.modified().ok()? })
        })
        .collect();
    all.sort_by_key(|o| std::cmp::Reverse(o.at));
    all
}

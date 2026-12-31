//! What crosses to Swift: plain records, one error and one listener.

use std::fmt;

/// How the engine speaks back. Swift implements it; it is called from the
/// engine's own threads, so Swift hops to the main thread itself.
#[uniffi::export(foreign)]
pub trait Listener: Send + Sync {
    fn heard(&self, event: Event);
}

#[derive(Debug, uniffi::Error)]
pub enum CoreError {
    Failed { why: String },
}

impl fmt::Display for CoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CoreError::Failed { why } => f.write_str(why),
        }
    }
}

impl std::error::Error for CoreError {}

impl From<anyhow::Error> for CoreError {
    fn from(e: anyhow::Error) -> Self {
        CoreError::Failed { why: e.to_string() }
    }
}

impl From<std::io::Error> for CoreError {
    fn from(e: std::io::Error) -> Self {
        CoreError::Failed { why: e.to_string() }
    }
}

pub fn failed(why: impl Into<String>) -> CoreError {
    CoreError::Failed { why: why.into() }
}

/// A place in a file: a line, and a column in UTF-16 units, as Swift counts.
#[derive(Clone, Copy, Debug, uniffi::Record)]
pub struct Pos {
    pub line: u64,
    pub col: u32,
}

/// One row of the file tree.
#[derive(Clone, Debug, uniffi::Record)]
pub struct Entry {
    pub name: String,
    /// From the project's root, with `/`.
    pub path: String,
    pub is_dir: bool,
    pub mark: Mark,
}

/// What git says of a file, or of something inside a folder.
#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum Mark {
    Clean,
    Changed,
    New,
    Gone,
}

#[derive(Clone, Debug, uniffi::Record)]
pub struct DocInfo {
    pub id: u64,
    pub path: String,
    pub lines: u64,
    pub lang: String,
}

/// One line as it is drawn: its text and its colored parts.
#[derive(Clone, Debug, uniffi::Record)]
pub struct Line {
    pub number: u64,
    pub text: String,
    pub tokens: Vec<Token>,
}

/// A colored part of a line, in UTF-16 units.
#[derive(Clone, Copy, Debug, uniffi::Record)]
pub struct Token {
    pub start: u32,
    pub len: u32,
    pub kind: Kind,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum Kind {
    Keyword,
    Text,
    Comment,
    Number,
    Type,
    Call,
    Mark,
}

#[derive(Clone, Debug, uniffi::Record)]
pub struct Hit {
    pub path: String,
    pub line: u64,
    pub preview: String,
}

#[derive(Clone, Debug, uniffi::Record)]
pub struct GitState {
    /// Empty: the folder isn't a git repository.
    pub branch: String,
    pub changed: u32,
    pub can_push: bool,
}

#[derive(Clone, Debug, uniffi::Record)]
pub struct FileChange {
    pub path: String,
    pub added: u32,
    pub removed: u32,
    pub new: bool,
    pub diff: String,
}

/// A project opened before, and where the person stopped in it.
#[derive(Clone, Debug, uniffi::Record)]
pub struct Recent {
    pub path: String,
    pub name: String,
    pub file: Option<String>,
    pub line: u64,
    /// Seconds since 1970, when it was left.
    pub at: i64,
}

/// The last chat in a folder.
#[derive(Clone, Debug, uniffi::Record)]
pub struct Chat {
    pub title: String,
    pub at: i64,
}

#[derive(Clone, Debug, uniffi::Record)]
pub struct Account {
    pub signed_in: bool,
    pub who: String,
}

#[derive(Clone, Copy, Debug, uniffi::Enum)]
pub enum Answer {
    Yes,
    Always,
    No,
}

/// How freely the agent works.
#[derive(Clone, Copy, Debug, uniffi::Enum)]
pub enum Freedom {
    /// Asks before each command and change.
    Asks,
    /// Works freely inside the project, asks for anything outside it.
    Folder,
    /// Asks nothing.
    Anything,
}

/// Everything the engine tells, in the order it happens.
#[derive(Clone, Debug, uniffi::Enum)]
pub enum Event {
    /// The model was asked again; a new step begins.
    Asked,
    /// More of what the model thinks.
    Thinking { text: String },
    /// More of the answer, as it is written.
    Saying { text: String },
    /// What the model is about to do, as far as it has written it.
    Calling { verb: String, what: String },
    Looking { looks: Vec<String> },
    Edited { change: FileChange },
    Running { command: String },
    Output { text: String },
    Ran { command: String, ok: bool, note: String, end: Vec<String>, seconds: f64 },
    Used { what: String, ok: bool, end: String },
    Question { question: String, shown: Vec<String>, always: Option<String> },
    Waiting { why: String, seconds: u64 },
    Fault { what: String, help: String },
    Context { percent: u32 },
    Note { text: String },
    Done { files: Vec<FileChange> },
    Stopped,
    /// A file that is open changed on disk and was read again.
    Reloaded { path: String },
    Branch { name: String },
    /// git: the commit and push ended. `said`: what git said.
    Pushed { ok: bool, said: String },
    /// Signing in to lovecode ended.
    Signed { account: Account, error: Option<String> },
    /// A repository was cloned here.
    Cloned { path: String },
    /// The sign-in page is open in the browser.
    SignInOpen { url: String },
}

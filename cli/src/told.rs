//! What the window and the agent say to each other. The window waits for one
//! thing at a time, a key or something told; the agent works elsewhere.

use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use tokio::sync::{Notify, mpsc, oneshot, watch};

use crate::cloud::Task;
use crate::config::{Config, Mind};
use crate::providers::{Account, Fault, Model};

/// A picture the person shows the agent.
#[derive(Clone, Debug)]
pub struct Shown {
    pub name: String,
    pub mime: &'static str,
    pub bytes: Arc<Vec<u8>>,
}

/// One look at the project.
#[derive(Clone, Debug, PartialEq)]
pub enum Look {
    Read(String),
    Search(String),
    List(String),
}

/// A changed file, and how many lines came and went.
#[derive(Clone, Debug)]
pub struct Change {
    pub path: String,
    pub added: usize,
    pub gone: usize,
    pub new: bool,
    pub diff: String,
}

/// To the window.
pub enum Told {
    /// What the terminal sent.
    Term(crossterm::event::Event),
    /// The answer, as it is written.
    Text(String),
    /// The model was asked, and nothing has come back yet.
    Asked,
    /// What the model thinks, as it comes.
    Thought(String),
    /// What the model is about to do, as far as it has written it: a verb,
    /// a file or a command, and the lines so far.
    Calling { verb: &'static str, what: String, lines: usize },
    Looking(Vec<Look>),
    Looked,
    Edited(Change),
    Running(String),
    /// What the running command prints.
    Output(String),
    /// `end`: the last lines it printed, when it failed.
    Ran { command: String, ok: bool, note: String, end: Vec<String>, took: Duration },
    /// A tool from elsewhere was used. `end`: what it said, when it failed.
    Used { what: String, ok: bool, end: String, took: Duration },
    /// How much of the model's room the chat takes, in percent.
    Context(usize),
    Ask { question: String, shown: Vec<String>, always: Option<String> },
    /// The provider is away; asked again after a while.
    /// `said`: the provider's own words for it.
    Waiting { why: String, said: String, wait: Duration },
    Fault { what: String, help: String, whole: String },
    /// The turn is over: what changed in it.
    Done { files: Vec<Change> },
    Stopped,
    /// One quiet line.
    Say(String),
    /// Text that was asked for, as it is.
    Print(String),
    /// Every file of the folder, by name.
    Files(Arc<Vec<String>>),
    Branch(String),
    Models(&'static str, Vec<Model>),
    /// A key was tried; the number says which try it was.
    Tried(u32, Result<Vec<Model>, Fault>),
    /// OpenRouter gave a key for its code.
    Connected(u32, String),
    /// A code came back from the browser. None: the person said no there.
    Key(u32, Option<Result<String, Fault>>),
    /// The sign-in to lovecode ended.
    Signed(u32, Result<Config, String>),
    /// Time to look again whether the plan has a model.
    LookAgain,
    /// lovecode's models for this person, and their plan.
    Account(Result<(Vec<Model>, Option<Account>), Fault>),
    Cloud(Vec<Task>),
    Picture(Shown),
    Pasted(String),
}

/// From the window to the agent, one after another.
pub enum Job {
    Task(String, Vec<Shown>),
    Undo,
    Commit(String),
    Diff,
    /// The tools from elsewhere: shown, or let in.
    Mcp(String),
    /// To the cloud with the whole chat, and with more to do.
    Up(String),
    /// Back from it: the task's link, and `now` to stop it first.
    Back(String),
    /// A command the person runs themselves.
    Own(String),
    Fresh,
    /// A chat from before, to go on with.
    Open(crate::session::Session, Vec<crate::agent::openai::ChatMessage>),
}

/// The answer to a question.
#[derive(Debug)]
pub enum Reply {
    Yes,
    /// Yes, and the same for everything like it in this chat.
    Always,
    /// No, and what the person would rather have.
    No(Option<String>),
}

/// How freely it works.
pub const ASKS: u8 = 0;
pub const FOLDER: u8 = 1;
pub const ANYTHING: u8 = 2;

pub struct Wire {
    jobs: mpsc::UnboundedSender<Job>,
    pub tell: Sender<Told>,
    stop: watch::Sender<bool>,
    mode: AtomicU8,
    /// `love -p`: there is no window, and nobody to ask.
    alone: AtomicBool,
    /// Who thinks; the agent looks before every step. The first None: the
    /// key is still being fetched.
    mind: watch::Sender<Option<Option<Mind>>>,
    /// The person writes.
    writes: Notify,
    /// Said while the agent works; it reads them before its next step.
    said: Mutex<Vec<(String, Vec<Shown>)>>,
    asked: Mutex<Option<oneshot::Sender<Reply>>>,
}

fn open<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Wire {
    pub fn new(tell: Sender<Told>) -> (Self, mpsc::UnboundedReceiver<Job>) {
        let (jobs, rx) = mpsc::unbounded_channel();
        (Wire { jobs, tell, stop: watch::channel(false).0, mode: AtomicU8::new(FOLDER), alone: AtomicBool::new(false), mind: watch::channel(None).0, writes: Notify::new(), said: Mutex::default(), asked: Mutex::default() }, rx)
    }

    pub fn tell(&self, t: Told) {
        let _ = self.tell.send(t);
    }

    pub fn job(&self, j: Job) {
        let _ = self.jobs.send(j);
    }

    pub fn stop(&self, on: bool) {
        self.stop.send_replace(on);
    }

    pub fn stopped(&self) -> watch::Receiver<bool> {
        self.stop.subscribe()
    }

    pub fn mode(&self, m: u8) {
        self.mode.store(m, Ordering::Relaxed);
    }

    pub fn is_alone(&self) {
        self.alone.store(true, Ordering::Relaxed);
    }

    pub fn alone(&self) -> bool {
        self.alone.load(Ordering::Relaxed)
    }

    pub fn now_mode(&self) -> u8 {
        self.mode.load(Ordering::Relaxed)
    }

    pub fn think(&self, m: Option<Mind>) {
        self.mind.send_replace(Some(m));
    }

    pub fn mind(&self) -> Option<Option<Mind>> {
        self.mind.borrow().clone()
    }

    /// Who thinks, once that is known.
    pub async fn ready(&self) -> Option<Mind> {
        let mut rx = self.mind.subscribe();
        rx.wait_for(Option::is_some).await.ok().and_then(|m| m.clone().flatten())
    }

    pub fn write(&self) {
        self.writes.notify_one();
    }

    pub async fn writing(&self) {
        self.writes.notified().await;
    }

    /// Whether something was said that the agent hasn't read yet.
    pub fn waits(&self) -> bool {
        !open(&self.said).is_empty()
    }

    pub fn say(&self, text: String, shown: Vec<Shown>) {
        open(&self.said).push((text, shown));
    }

    pub fn heard(&self) -> Vec<(String, Vec<Shown>)> {
        std::mem::take(&mut *open(&self.said))
    }

    /// The agent waits for an answer here.
    pub fn ask(&self) -> oneshot::Receiver<Reply> {
        let (tx, rx) = oneshot::channel();
        *open(&self.asked) = Some(tx);
        rx
    }

    pub fn answer(&self, r: Reply) {
        if let Some(tx) = open(&self.asked).take() {
            let _ = tx.send(r);
        }
    }
}

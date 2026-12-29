//! What the window and the agent say to each other. The window draws on its
//! own thread; the agent, and everything that waits for an answer, works on
//! others.

use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use tokio::sync::{mpsc, oneshot, watch};

use crate::config::Mind;
use crate::providers::{Fault, Model};
use crate::world::Act;

/// A picture the person shows the agent.
#[derive(Clone, Debug)]
pub struct Shown {
    pub name: String,
    pub mime: &'static str,
    pub bytes: Arc<Vec<u8>>,
    /// Pixels across and down, when they are known.
    pub size: Option<(u32, u32)>,
}

#[derive(Clone, Debug)]
pub struct Branch {
    pub name: String,
    pub text: String,
}

/// To the window.
#[derive(Debug)]
pub enum Told {
    Act(Act),
    /// A new file, as far as the model has written it.
    Live { path: String, text: String },
    Toast(String),
    /// The change is kept; how, in a sentence.
    Kept(String),
    /// Everything is back; how many files the person changed since and that
    /// were left alone.
    Undone(usize),
    /// The work went to the cloud.
    Up,
    /// How the work in the cloud stands.
    Cloud { headline: String, sub: String, done: bool },
    /// What a server on this computer has. None: it isn't running.
    Near(&'static str, Option<Vec<Model>>),
    /// The models of a provider that is connected.
    Models(&'static str, Vec<Model>),
    /// A key was tried; the number says which try it was.
    Tried(u32, Result<Vec<Model>, Fault>),
    /// A key came from the browser. None: the person said no there.
    Key(u32, Option<Result<String, Fault>>),
    Branches { now: Option<String>, all: Vec<Branch> },
    /// The folder is on another branch, or why it isn't.
    Switched(String, Result<bool, String>),
    Picture(Shown),
    Pasted(String),
}

/// From the window to the agent, one after another.
#[derive(Debug)]
pub enum Job {
    Task(String, Vec<Shown>),
    Undo,
    Keep,
    Up,
    /// A command the person runs themselves.
    Own(String),
    /// A new task: what was said before no longer counts.
    Fresh,
    ForgetCloud,
}

/// The answer to a question.
#[derive(Debug)]
pub enum Reply {
    Yes,
    /// No, and what the person would rather have.
    No(Option<String>),
}

pub struct Wire {
    jobs: mpsc::UnboundedSender<Job>,
    stop: watch::Sender<bool>,
    mode: AtomicU8,
    /// Who thinks; the agent looks before every step.
    mind: Mutex<Option<Mind>>,
    /// Said while the agent works; it reads them before its next step.
    said: Mutex<Vec<(String, Vec<Shown>)>>,
    asked: Mutex<Option<oneshot::Sender<Reply>>>,
}

fn open<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Wire {
    pub fn new() -> (Self, mpsc::UnboundedReceiver<Job>) {
        let (jobs, rx) = mpsc::unbounded_channel();
        (Wire { jobs, stop: watch::channel(false).0, mode: AtomicU8::new(1), mind: Mutex::default(), said: Mutex::default(), asked: Mutex::default() }, rx)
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

    pub fn now_mode(&self) -> u8 {
        self.mode.load(Ordering::Relaxed)
    }

    pub fn think(&self, m: Option<Mind>) {
        *open(&self.mind) = m;
    }

    pub fn mind(&self) -> Option<Mind> {
        open(&self.mind).clone()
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

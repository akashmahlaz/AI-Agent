//! What the window and the agent say to each other. The window draws on its
//! own thread; the agent works on others.

use std::sync::Mutex;
use std::sync::atomic::{AtomicU8, Ordering};

use tokio::sync::{mpsc, oneshot, watch};

use crate::world::Act;

/// From the agent to the window.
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
}

/// From the window to the agent, one after another.
#[derive(Debug)]
pub enum Job {
    Task(String),
    Undo,
    Keep,
    Up,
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
    /// Said while the agent works; it reads them before its next step.
    said: Mutex<Vec<String>>,
    asked: Mutex<Option<oneshot::Sender<Reply>>>,
}

impl Wire {
    pub fn new() -> (Self, mpsc::UnboundedReceiver<Job>) {
        let (jobs, rx) = mpsc::unbounded_channel();
        (Wire { jobs, stop: watch::channel(false).0, mode: AtomicU8::new(1), said: Mutex::default(), asked: Mutex::default() }, rx)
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

    pub fn say(&self, text: String) {
        self.said.lock().unwrap_or_else(|e| e.into_inner()).push(text);
    }

    pub fn heard(&self) -> Vec<String> {
        std::mem::take(&mut *self.said.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// The agent waits for an answer here.
    pub fn ask(&self) -> oneshot::Receiver<Reply> {
        let (tx, rx) = oneshot::channel();
        *self.asked.lock().unwrap_or_else(|e| e.into_inner()) = Some(tx);
        rx
    }

    pub fn answer(&self, r: Reply) {
        if let Some(tx) = self.asked.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = tx.send(r);
        }
    }
}

//! The agent of one project: love's brain on a thread of its own, and what
//! it tells turned into events for the window.
//!
//! What streams (the answer, the thinking, a command's output) is gathered
//! for a few milliseconds and sent as one event, so a fast model or a loud
//! command costs Swift one redraw per frame, not one per word.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};

use crate::agent::brain::Brain;
use crate::bridge::{Answer, Event, FileChange, Freedom, Listener};
use crate::config::{Choice, Config, Mind};
use crate::providers::{self, Fault};
use crate::session::{self, Session};
use crate::text::plain;
use crate::told::{ANYTHING, ASKS, Change, FOLDER, Job, Look, Reply, Told, Wire};

/// How long streamed text is gathered before it is sent.
const GATHER: Duration = Duration::from_millis(33);

pub struct Agent {
    wire: Arc<Wire>,
    pub working: Arc<AtomicBool>,
}

/// Who thinks: the model the person chose in love, or the best of their plan.
async fn thinker(config: &Config) -> Result<Mind> {
    let effort = config.effort;
    if let Some(c) = config.first() {
        if let Some(m) = config.mind(&c, effort) {
            return Ok(m);
        }
    }
    let Some(key) = config.cloud_token() else {
        bail!("Sign in to lovecode first.");
    };
    let base = format!("{}/v1", config.cloud());
    let models = match providers::account(&key, &base).await {
        Ok((m, _)) => m,
        Err(Fault::Wrong) => bail!("Your sign-in to lovecode has ended. Sign in again."),
        Err(Fault::Empty) => bail!("Your lovecode plan has no models yet."),
        Err(Fault::Quiet(why)) => bail!("lovecode: {why}"),
    };
    let best = providers::best(&models).context("Your lovecode plan has no models yet.")?;
    Ok(Mind { choice: Choice { provider: providers::CLOUD.into(), name: best.name.clone(), context: best.context, model: best.id.clone() }, key, base, anthropic: false, effort })
}

fn change(c: Change) -> FileChange {
    FileChange { path: c.path, added: c.added as u32, removed: c.gone as u32, new: c.new, diff: c.diff }
}

fn look(l: &Look) -> String {
    match l {
        Look::Read(p) => format!("Read {p}"),
        Look::Search(q) => format!("Searched {q}"),
        Look::List(p) => format!("Looked through {p}"),
    }
}

impl Agent {
    /// Starts it for this folder. `resume`: go on with the folder's last chat.
    pub fn start(root: PathBuf, listener: Arc<dyn Listener>, on_edit: Arc<dyn Fn(&str) + Send + Sync>, resume: bool) -> Result<Agent> {
        let (tell, told) = mpsc::channel();
        let (wire, jobs) = Wire::new(tell);
        let wire = Arc::new(wire);
        wire.mode(FOLDER);
        let working = Arc::new(AtomicBool::new(false));
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
        let before = if resume { session::list(&root).first().map(|o| Session::open(&root, &o.path)).transpose().ok().flatten() } else { None };
        let brain = Brain::new(root.clone(), wire.clone(), Session::new(&root))?;
        if let Some((s, all)) = before {
            wire.job(Job::Open(s, all));
        }
        let w = wire.clone();
        let l = listener.clone();
        std::thread::Builder::new().name("lovecode-agent".into()).spawn(move || {
            runtime.block_on(async {
                // Who thinks is looked up before every task; the brain waits for it.
                match thinker(&Config::load()).await {
                    Ok(m) => w.think(Some(m)),
                    Err(e) => {
                        w.think(None);
                        l.heard(Event::Fault { what: e.to_string(), help: String::new() });
                    }
                }
                brain.live(jobs).await;
            });
        })?;
        let busy = working.clone();
        std::thread::Builder::new().name("lovecode-told".into()).spawn(move || relay(told, listener, on_edit, busy))?;
        Ok(Agent { wire, working })
    }

    pub fn ask(&self, text: String) {
        if self.working.swap(true, Ordering::SeqCst) {
            self.wire.say(text, vec![]);
            self.wire.write();
        } else {
            self.wire.job(Job::Task(text, vec![]));
        }
    }

    pub fn stop(&self) {
        self.wire.stop(true);
    }

    pub fn answer(&self, a: Answer) {
        self.wire.answer(match a {
            Answer::Yes => Reply::Yes,
            Answer::Always => Reply::Always,
            Answer::No => Reply::No(None),
        });
    }

    pub fn freedom(&self, f: Freedom) {
        self.wire.mode(match f {
            Freedom::Asks => ASKS,
            Freedom::Folder => FOLDER,
            Freedom::Anything => ANYTHING,
        });
    }

    pub fn undo(&self) {
        self.wire.job(Job::Undo);
    }

    /// A new chat, the last one kept in the folder.
    pub fn fresh(&self) {
        self.wire.job(Job::Fresh);
    }

    /// Looks again at who thinks, after a sign-in.
    pub fn rethink(&self) {
        let w = self.wire.clone();
        std::thread::spawn(move || {
            if let Ok(rt) = tokio::runtime::Builder::new_current_thread().enable_all().build() {
                if let Ok(m) = rt.block_on(thinker(&Config::load())) {
                    w.think(Some(m));
                }
            }
        });
    }
}

impl Drop for Agent {
    fn drop(&mut self) {
        self.wire.stop(true);
    }
}

/// Streamed text waiting to be sent.
#[derive(Default)]
struct Held {
    thinking: String,
    saying: String,
    output: String,
}

impl Held {
    fn flush(&mut self, l: &dyn Listener) {
        for (text, make) in [(&mut self.thinking, 0), (&mut self.saying, 1), (&mut self.output, 2)] {
            if !text.is_empty() {
                let text = std::mem::take(text);
                l.heard(match make {
                    0 => Event::Thinking { text },
                    1 => Event::Saying { text },
                    _ => Event::Output { text },
                });
            }
        }
    }
}

fn relay(told: mpsc::Receiver<Told>, l: Arc<dyn Listener>, on_edit: Arc<dyn Fn(&str) + Send + Sync>, working: Arc<AtomicBool>) {
    let held = Mutex::new(Held::default());
    let mut since = Instant::now();
    loop {
        let t = match told.recv_timeout(GATHER) {
            Ok(t) => t,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                held.lock().unwrap_or_else(|e| e.into_inner()).flush(&*l);
                continue;
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        };
        let mut h = held.lock().unwrap_or_else(|e| e.into_inner());
        match t {
            Told::Thought(s) => h.thinking.push_str(&s),
            Told::Text(s) => h.saying.push_str(&s),
            Told::Output(s) => h.output.push_str(&s),
            other => {
                h.flush(&*l);
                drop(h);
                if let Some(e) = event(other, &on_edit, &working) {
                    l.heard(e);
                }
                since = Instant::now();
                continue;
            }
        }
        if since.elapsed() >= GATHER {
            h.flush(&*l);
            since = Instant::now();
        }
    }
}

fn event(t: Told, on_edit: &Arc<dyn Fn(&str) + Send + Sync>, working: &AtomicBool) -> Option<Event> {
    Some(match t {
        Told::Asked => Event::Asked,
        Told::Calling { verb, what, .. } => Event::Calling { verb: verb.to_owned(), what: plain(&what) },
        Told::Looking(all) => Event::Looking { looks: all.iter().map(look).collect() },
        Told::Edited(c) => {
            on_edit(&c.path);
            Event::Edited { change: change(c) }
        }
        Told::Running(c) => Event::Running { command: c },
        Told::Ran { command, ok, note, end, took } => Event::Ran { command, ok, note, end, seconds: took.as_secs_f64() },
        Told::Used { what, ok, end, .. } => Event::Used { what, ok, end },
        Told::Context(p) => Event::Context { percent: p as u32 },
        Told::Ask { question, shown, always } => Event::Question { question, shown, always },
        Told::Waiting { why, wait, .. } => Event::Waiting { why, seconds: wait.as_secs() },
        Told::Fault { what, help, .. } => {
            working.store(false, Ordering::SeqCst);
            Event::Fault { what, help }
        }
        Told::Done { files } => {
            working.store(false, Ordering::SeqCst);
            Event::Done { files: files.into_iter().map(change).collect() }
        }
        Told::Stopped => {
            working.store(false, Ordering::SeqCst);
            Event::Stopped
        }
        Told::Say(s) => Event::Note { text: s },
        Told::Branch(b) => Event::Branch { name: b },
        _ => return None,
    })
}

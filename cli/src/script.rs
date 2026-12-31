//! `love -p`: one task with no window, for scripts and CI. The answer alone
//! goes to standard output; what it does on the way goes to standard error.

use std::io::Write;
use std::path::Path;
use std::sync::{Arc, mpsc};
use std::time::Duration;

use anyhow::{Context, Result, bail};

use crate::agent::brain::Brain;
use crate::config::{Choice, Config, Mind};
use crate::providers::{self, Fault};
use crate::session::{self, Session};
use crate::text::plain;
use crate::told::{ANYTHING, Job, Look, Reply, Told, Wire};

/// How it ended, as the shell reads it.
const FAILED: i32 = 1;
const INTERRUPTED: i32 = 130;

/// Who thinks. With only a token in the shell, as in CI, lovecode says which
/// models the plan has.
async fn thinker(config: &Config) -> Result<Mind> {
    let effort = config.effort;
    let Some(key) = config.cloud_token() else {
        bail!("Sign in first: love login. In CI, set LOVECODE_TOKEN to an API key from lovecode's settings.");
    };
    let base = format!("{}/v1", config.cloud());
    let account = providers::account(&key, &base).await;
    if matches!(account, Err(Fault::Wrong)) {
        bail!("lovecode didn't take the sign-in. Run love login, or make a new API key in lovecode's settings.");
    }
    if let Some(c) = config.first() {
        return config.mind(&c, effort).with_context(|| format!("The key for {} is gone. Start love and use /connect.", plain(&c.name)));
    }
    let models = match account {
        Ok((m, _)) => m,
        Err(Fault::Wrong | Fault::Empty) => bail!("Your lovecode plan has no models yet."),
        Err(Fault::Quiet(why)) => bail!("lovecode: {why}"),
    };
    let best = providers::best(&models).context("Your lovecode plan has no models yet.")?;
    let model = crate::config::var("LOVE_MODEL").unwrap_or_else(|| best.id.clone());
    Ok(Mind { choice: Choice { provider: providers::CLOUD.into(), name: best.name.clone(), context: best.context, model }, key, base, anthropic: false, effort })
}

fn step(what: &str) {
    let _ = writeln!(std::io::stderr(), "{}", plain(what));
}

fn looked(l: &Look) -> String {
    match l {
        Look::Read(p) => format!("Read {p}"),
        Look::Search(q) => format!("Searched {q}"),
        Look::List(p) => format!("Looked through {p}"),
    }
}

/// Runs one task to its end and gives the exit code.
pub fn run(config: &Config, root: &Path, task: String, go_on: bool, yes: bool) -> Result<i32> {
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    let mind = runtime.block_on(thinker(config))?;
    let (tell, told) = mpsc::channel();
    let (wire, jobs) = Wire::new(tell);
    let wire = Arc::new(wire);
    if yes {
        wire.mode(ANYTHING);
    }
    wire.think(Some(mind));
    wire.is_alone();
    let before = if go_on { session::list(root).first().map(|o| Session::open(root, &o.path)).transpose()? } else { None };
    if go_on && before.is_none() {
        step("No chats in this folder yet, so this is a new one.");
    }
    let brain = Brain::new(root.to_path_buf(), wire.clone(), Session::new(root))?;
    if let Some((s, all)) = before {
        wire.job(Job::Open(s, all));
    }
    wire.job(Job::Task(task, vec![]));
    // The agent works on a thread of its own; ctrl+c ends it and its commands.
    let (over, mut end) = tokio::sync::oneshot::channel::<()>();
    let window = wire.clone();
    let works = std::thread::spawn(move || {
        let interrupted = runtime.block_on(async {
            tokio::select! {
                () = brain.live(jobs) => false,
                _ = &mut end => false,
                _ = tokio::signal::ctrl_c() => true,
            }
        });
        // Whoever listens hears of it.
        window.tell(Told::Stopped);
        runtime.shutdown_timeout(Duration::from_millis(500));
        interrupted
    });
    let code = listen(&told, &wire)?;
    let _ = over.send(());
    let interrupted = works.join().unwrap_or(false);
    Ok(if interrupted { INTERRUPTED } else { code })
}

/// Tells what happens until the work is over.
fn listen(told: &mpsc::Receiver<Told>, wire: &Wire) -> Result<i32> {
    // What it said last is the answer; what it said on the way is not.
    let (mut said, mut last) = (String::new(), String::new());
    while let Ok(t) = told.recv() {
        match t {
            Told::Text(s) => said.push_str(&s),
            Told::Asked => {
                if !said.trim().is_empty() {
                    last = std::mem::take(&mut said);
                }
                said.clear();
            }
            Told::Looking(all) => all.iter().for_each(|l| step(&looked(l))),
            Told::Edited(c) => step(&format!("Edited {} (+{} -{})", c.path, c.added, c.gone)),
            Told::Running(c) => step(&format!("$ {c}")),
            Told::Ran { ok, note, end, .. } => {
                if !ok {
                    end.iter().for_each(|l| step(&format!("  {l}")));
                    step(&format!("  failed{}{note}", if note.is_empty() { "" } else { ": " }));
                }
            }
            Told::Used { what, ok, end, .. } => step(&if ok { format!("Used {what}") } else { format!("Used {what}\n  failed: {end}") }),
            Told::Ask { question, .. } => {
                step(&format!("{question} Nobody is here to say yes, so no. love -p --yes allows everything."));
                wire.answer(Reply::No(Some("Nobody is here to say yes. Do it another way, without leaving the folder or using the internet, or say what is needed.".into())));
            }
            Told::Waiting { why, wait, .. } => step(&format!("{why} Asking again in {}s.", wait.as_secs())),
            Told::Say(s) => step(&s),
            Told::Fault { what, whole, .. } => {
                step(&what);
                if !whole.is_empty() && whole != what {
                    step(&whole);
                }
                return Ok(FAILED);
            }
            Told::Stopped => return Ok(FAILED),
            Told::Done { .. } => {
                let answer = if said.trim().is_empty() { last } else { said };
                // A pipe that closed early is no failure of the work.
                let _ = writeln!(std::io::stdout(), "{}", plain(answer.trim()));
                return Ok(0);
            }
            _ => {}
        }
    }
    Ok(FAILED)
}

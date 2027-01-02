//! What keeps a coding run going until its work is done.
//!
//! A run ends for one of three reasons: the work is finished, the person
//! stopped it, or something is in the way that the agent can't move. A
//! number of steps, a dropped connection or a busy provider is none of
//! these. The parts here decide which of them it is:
//!
//! - [`Patience`]: how long to wait for a provider that isn't answering;
//! - [`Watch`]: whether the work is moving, whether it may end now, and
//!   whether the agent is going round in circles;
//! - [`plan_left`]: which steps of the plan are still open.
//!
//! Nothing here calls a model or the database, so it is all tested below.

use std::collections::HashSet;
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use regex::Regex;
use serde_json::Value;

// ---------------------------------------------------------------------------
// Waiting for a provider
// ---------------------------------------------------------------------------

/// The longest wait between two tries.
const LONGEST_WAIT: Duration = Duration::from_secs(60);
/// How long a provider may be away before a run that has never reached it
/// gives up: a wrong address or a stopped local server should be said soon.
const FIRST_PATIENCE: Duration = Duration::from_secs(60);
/// One that answers "too many requests" is there, only full.
const FULL_PATIENCE: Duration = Duration::from_secs(10 * 60);
/// The same in the middle of a task, where there is work to lose.
const PATIENCE: Duration = Duration::from_secs(2 * 3600);

/// Whether asking again later can help: the provider is unreachable, busy or
/// broken. A refused key, an empty balance or a bad request stays as it is.
pub fn passing(error: &str) -> bool {
    let e = error.to_ascii_lowercase();
    if budget_in_use(&e) {
        return true;
    }
    if ["insufficient_quota", "insufficient balance", "insufficient credits", "credit balance", "billing"].iter().any(|k| e.contains(k)) {
        return false;
    }
    match super::relay::status_of(error) {
        // No status: the connection failed or the reply broke off.
        0 => true,
        // 423: the workspace's encryption key isn't answering.
        408 | 409 | 423 | 425 | 429 => true,
        s => s >= 500 && s != 501 && s != 505,
    }
}

/// OpenRouter's 402 for credit that other running requests hold: it comes free
/// when they end, so it is a limit to wait for and not an empty account.
pub fn budget_in_use(error: &str) -> bool {
    error.contains("in_flight_budget_exhausted")
}

/// The wait the provider asked for, as the clients write it into the error.
pub fn asked_wait(error: &str) -> Option<Duration> {
    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\(retry after (\d+)s\)").expect("retry regex"));
    RE.captures(error)?[1].parse().ok().map(Duration::from_secs)
}

/// How the clients write a `Retry-After` into their error.
pub fn retry_after_note(wait: Option<Duration>) -> String {
    wait.map(|d| format!(" (retry after {}s)", d.as_secs().max(1))).unwrap_or_default()
}

/// Counts one outage: from the first failure to the next good answer.
#[derive(Default)]
pub struct Patience {
    since: Option<Instant>,
    tries: u32,
    /// The provider has answered in this run.
    answered: bool,
}

impl Patience {
    /// The provider answered; the next failure starts a new outage.
    pub fn answered(&mut self) {
        *self = Self { answered: true, ..Self::default() };
    }

    pub fn tries(&self) -> u32 {
        self.tries
    }

    fn most(&self, error: &str) -> Duration {
        match super::relay::status_of(error) {
            _ if self.answered => PATIENCE,
            429 => FULL_PATIENCE,
            _ => FIRST_PATIENCE,
        }
    }

    /// How long to wait before trying again. None: give up.
    pub fn wait(&mut self, error: &str) -> Option<Duration> {
        if !passing(error) {
            return None;
        }
        let since = *self.since.get_or_insert_with(Instant::now);
        if since.elapsed() >= self.most(error) {
            return None;
        }
        self.tries += 1;
        // 1, 2, 4 … 60 s, spread out so runs cut off together don't all come
        // back in the same second.
        let base = Duration::from_secs(1 << (self.tries - 1).min(6)).min(LONGEST_WAIT);
        let spread = base.mul_f64(f64::from(uuid::Uuid::new_v4().as_bytes()[0]) / 255.0 * 0.25);
        Some(asked_wait(error).map_or(base, |w| w.clamp(Duration::from_secs(1), Duration::from_secs(300))) + spread)
    }
}

// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

/// The steps of a plan (`{steps: [{text, status}]}`) that aren't done.
pub fn plan_left(plan: &Value) -> Vec<String> {
    plan.get("steps")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|s| s.get("status").and_then(Value::as_str) != Some("done"))
        .filter_map(|s| s.get("text").and_then(Value::as_str))
        .map(str::to_owned)
        .collect()
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// Whether a command only looks (`ls`, `git status`), and so proves nothing
/// about a change.
pub fn only_looks(command: &str) -> bool {
    const LOOK: &[&str] = &["ls", "cat", "head", "tail", "pwd", "cd", "echo", "grep", "rg", "find", "wc", "tree", "which", "stat", "file", "sort", "uniq", "true"];
    let parts: Vec<&str> = command.split(['\n', ';', '|', '&']).map(str::trim).filter(|p| !p.is_empty()).collect();
    !parts.is_empty()
        && parts.iter().all(|p| {
            let mut words = p.split_whitespace();
            match words.next() {
                Some("git") => matches!(words.next(), Some("status" | "diff" | "log" | "show" | "branch")),
                Some("sed") => words.next() == Some("-n"),
                Some(w) => LOOK.contains(&w),
                None => true,
            }
        })
}

/// Whether a command is one of the project's checks.
pub fn is_check(command: &str) -> bool {
    static RE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\b(tests?|pytest|jest|vitest|rspec|phpunit|mocha|tsc|clippy|eslint|ruff|mypy|lint|typecheck|type-check|build|compile|check|vet)\b").expect("check regex")
    });
    !only_looks(command) && RE.is_match(command)
}

// ---------------------------------------------------------------------------
// Whether the work moves, and whether it may end
// ---------------------------------------------------------------------------

/// Steps in a row that brought nothing new before the agent is told.
const STALE_TELL: u32 = 4;
/// … and before the run stops: it is going round in circles.
const STALE_STOP: u32 = 24;
/// Times in a row the agent may be sent back without any work in between.
/// Then what it says stands: it is blocked, or the work really is done.
const MOST_BARREN: u8 = 3;
/// Tool steps after which a change is read against the request once more …
const LONG: u32 = 8;
/// … or characters in a request, which by then holds many rules.
const DETAILED: usize = 600;

/// What a tool call means for the work.
#[derive(Clone, Copy, PartialEq)]
pub enum Did {
    /// Read, searched or listed.
    Looked,
    /// Changed a file, the plan, or ran a command.
    Worked,
    /// Waited for something that runs by itself: the same answer twice is
    /// what waiting looks like.
    Waited,
}

pub enum Stale {
    No,
    Tell,
    Stop,
}

/// What a run looked like when the agent said it was finished.
pub struct Ending<'a> {
    /// What the person asked.
    pub asked: &'a str,
    /// The agent's last words.
    pub said: &'a str,
    /// Open steps of the plan it wrote in this run.
    pub plan: &'a [String],
}

#[derive(Default)]
pub struct Watch {
    seen: HashSet<u64>,
    stale: u32,
    fresh: bool,
    /// Tool steps so far.
    steps: u32,
    /// Counts up each time something got done.
    work: u64,
    sent_back_at: Option<u64>,
    barren: u8,
    edited: bool,
    /// Files changed since the last command that could have checked them.
    unchecked: bool,
    /// The project's check that failed last, until it passes.
    failing: Option<String>,
    told_failing: bool,
    told_acting: bool,
    told_nothing_changed: bool,
    audited: bool,
}

impl Watch {
    /// One tool call came back. `key` stands for the call and its result.
    pub fn tool(&mut self, key: u64, did: Did, ok: bool) {
        let new = self.seen.insert(key);
        if new || did == Did::Waited {
            self.fresh = true;
        }
        if new && ok && did == Did::Worked {
            self.work += 1;
        }
    }

    pub fn edited(&mut self) {
        self.edited = true;
        self.unchecked = true;
    }

    /// A command ran to its end. `failed`: it said no, or its tests did.
    pub fn ran(&mut self, command: &str, failed: bool) {
        if only_looks(command) {
            return;
        }
        self.unchecked = false;
        if is_check(command) {
            if failed {
                self.failing = Some(command.lines().next().unwrap_or("").chars().take(120).collect());
                self.told_failing = false;
            } else {
                self.failing = None;
            }
        }
    }

    /// Every tool call of a step is back.
    pub fn step(&mut self) -> Stale {
        self.steps += 1;
        self.stale = if std::mem::take(&mut self.fresh) { 0 } else { self.stale + 1 };
        match self.stale {
            0 => Stale::No,
            n if n >= STALE_STOP => Stale::Stop,
            n if n % STALE_TELL == 0 => Stale::Tell,
            _ => Stale::No,
        }
    }

    /// The agent ended its turn. Some: what sends it back to work. None: it
    /// may finish.
    pub fn may_finish(&mut self, end: &Ending<'_>, can_run: bool) -> Option<String> {
        // Sent back before and nothing came of it: count that.
        self.barren = if self.sent_back_at == Some(self.work) { self.barren + 1 } else { 0 };
        if self.barren >= MOST_BARREN {
            return None;
        }
        let back = self.why_not(end, can_run)?;
        self.sent_back_at = Some(self.work);
        Some(back)
    }

    fn why_not(&mut self, end: &Ending<'_>, can_run: bool) -> Option<String> {
        if !end.plan.is_empty() {
            let left = end.plan.iter().take(12).map(|s| format!("- {s}")).collect::<Vec<_>>().join("\n");
            return Some(format!(
                "Your plan still has open steps:\n{left}\nCarry on with the next one now. If a step is already done or no longer needed, update the plan with update_plan and say why. If you can't go on without the person, ask them with ask_user."
            ));
        }
        if let (Some(check), false) = (&self.failing, self.told_failing) {
            let text = format!("`{check}` failed the last time you ran it. Find the cause, fix it and run it again. If it failed before your change too, or can't pass here, show that and say so in your answer.");
            self.told_failing = true;
            return Some(text);
        }
        if self.unchecked && can_run {
            self.unchecked = false;
            return Some(super::runner::FINISH_CHECK.to_owned());
        }
        if !self.told_acting && about_to_act(end.said) {
            self.told_acting = true;
            return Some("You said what you would do next and stopped before doing it. Do it now with your tools.".to_owned());
        }
        if !self.told_nothing_changed && !self.edited && self.work == 0 && self.steps > 0 && !end.said.trim_end().ends_with('?') && asks_for_change(end.asked) {
            self.told_nothing_changed = true;
            return Some("No file has been changed. If the request needs a change, make it now with your tools. If it doesn't, say why in one sentence.".to_owned());
        }
        if !self.audited && self.edited && (self.steps >= LONG || end.asked.chars().count() >= DETAILED) {
            self.audited = true;
            return Some(
                "Before this ends, read the person's request again, and any file it points to for the rules. Take the rules one by one and try to break your work: for each, run the cases most likely to fail (empty, zero, the exact limit, the same thing twice, two rules that meet, wrong input) and compare with what the rule says, not with what the code does. Put many cases in one script. Skip what you have already run, and leave alone what no rule covers. Fix what fails, then give your final answer."
                    .to_owned(),
            );
        }
        None
    }
}

/// Whether the last words announce work instead of reporting it.
fn about_to_act(said: &str) -> bool {
    let last = said.trim().lines().last().unwrap_or("").trim().replace('\u{2019}', "'").to_lowercase();
    if last.is_empty() || last.ends_with('?') || last.contains("let me know") || last.contains(" if you") {
        return false;
    }
    last.ends_with(':') || ["let me ", "now let me ", "now i'll ", "i'll now ", "next, i'll ", "next i'll ", "i will now ", "now i will ", "i'm going to "].iter().any(|k| last.starts_with(k))
}

/// Whether a message asks for a change rather than an answer, in English or
/// Hindi written in Latin letters.
fn asks_for_change(message: &str) -> bool {
    const OPENERS: &[&str] = &["why", "what", "what's", "how", "where", "when", "which", "who", "whose", "is", "are", "was", "were", "does", "did", "explain", "describe", "summarize", "summarise", "review"];
    const HINDI_QUESTIONS: &[&str] = &["kya", "kyu", "kyun", "kyon", "kaise", "kaha", "kahan", "kab", "kaun", "kitna", "kitne"];
    const READ_ONLY: &[&str] = &["don't change", "do not change", "don't edit", "do not edit", "don't modify", "do not modify", "don't fix", "do not fix", "without changing", "without editing", "no changes", "only explain", "just explain", "only plan", "just plan", "read only", "read-only"];
    const CHANGE: &[&str] = &[
        "add", "apply", "change", "convert", "correct", "create", "delete", "edit", "extend", "fix", "implement", "improve", "migrate", "modify", "move", "optimize", "optimise", "port", "refactor", "remove", "rename", "repair", "replace", "rewrite", "simplify", "update", "write", "banao", "bana", "badlo", "hatao", "jodo", "sudharo",
    ];
    let text = message.trim().replace('\u{2019}', "'").to_lowercase();
    let words: Vec<&str> = text.split(|c: char| !c.is_alphabetic() && c != '\'').filter(|w| !w.is_empty()).collect();
    words.first().is_some_and(|w| !OPENERS.contains(w))
        && !words.iter().any(|w| HINDI_QUESTIONS.contains(w))
        && !READ_ONLY.iter().any(|p| text.contains(p))
        && words.iter().any(|w| CHANGE.contains(w))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn end<'a>(asked: &'a str, said: &'a str, plan: &'a [String]) -> Ending<'a> {
        Ending { asked, said, plan }
    }

    #[test]
    fn a_busy_or_absent_provider_is_waited_for_and_a_refusal_is_not() {
        for e in [
            "sending openai request: error sending request: tcp connect error",
            "openai error 503 Service Unavailable: overloaded",
            "openai error 429 Too Many Requests: slow down",
            "anthropic error 529 : overloaded",
            "openai error 423 Locked: paused",
            "openai error 402 Payment Required (retry after 120s): {\"metadata\":{\"reason\":\"in_flight_budget_exhausted\"}}",
            "the reply broke off before it was finished",
        ] {
            assert!(passing(e), "{e}");
        }
        for e in [
            "openai error 401 Unauthorized: bad key",
            "openai error 402 Payment Required: no credits",
            "openai error 400 Bad Request: unknown field",
            "openai error 404 Not Found: no such model",
            "openai error 429 Too Many Requests: insufficient_quota",
        ] {
            assert!(!passing(e), "{e}");
        }
    }

    #[test]
    fn waits_grow_to_a_minute_and_follow_the_provider() {
        let mut p = Patience::default();
        p.answered();
        let waits: Vec<u64> = (0..10).map(|_| p.wait("openai error 503 x").unwrap().as_secs()).collect();
        assert!(waits[0] <= 2 && waits[3] >= 8 && waits[9] >= 60 && waits.iter().all(|w| *w <= 75), "{waits:?}");
        assert_eq!(p.tries(), 10);
        p.answered();
        assert_eq!(p.tries(), 0);
        let note = retry_after_note(Some(Duration::from_secs(20)));
        assert!(p.wait(&format!("openai error 429 Too Many Requests{note}: x")).unwrap() >= Duration::from_secs(20));
        assert!(p.wait("openai error 401 Unauthorized: x").is_none());
    }

    #[test]
    fn an_outage_longer_than_the_patience_ends_the_wait() {
        let mut p = Patience { since: Instant::now().checked_sub(FIRST_PATIENCE), ..Patience::default() };
        assert!(p.wait("openai error 503 x").is_none());
        assert!(p.wait("openai error 429 x").is_some(), "a full provider is there");
        let mut p = Patience { since: Instant::now().checked_sub(FIRST_PATIENCE), answered: true, ..Patience::default() };
        assert!(p.wait("openai error 503 x").is_some());
    }

    #[test]
    fn an_open_plan_sends_it_back_for_as_long_as_work_gets_done() {
        let plan = vec!["Add the route".to_owned()];
        let mut w = Watch::default();
        for i in 0..50 {
            w.tool(i, Did::Worked, true);
            w.step();
            assert!(w.may_finish(&end("fix it", "Done.", &plan), true).unwrap().contains("Add the route"));
        }
        // No work in between: after three times its word stands.
        assert!(w.may_finish(&end("fix it", "Blocked.", &plan), true).is_some());
        assert!(w.may_finish(&end("fix it", "Blocked.", &plan), true).is_some());
        assert!(w.may_finish(&end("fix it", "Blocked.", &plan), true).is_none());
    }

    #[test]
    fn a_change_is_checked_and_a_failed_check_is_fixed() {
        let mut w = Watch::default();
        w.tool(1, Did::Worked, true);
        w.edited();
        w.ran("git status && ls", false);
        w.step();
        assert!(w.may_finish(&end("fix it", "Done.", &[]), true).unwrap().contains("ran nothing"));
        w.tool(2, Did::Worked, true);
        w.ran("npm test", true);
        w.step();
        assert!(w.may_finish(&end("fix it", "Done.", &[]), true).unwrap().contains("npm test"));
        // Said once for each failure.
        assert!(w.may_finish(&end("fix it", "It failed before too.", &[]), true).is_none());
        w.tool(3, Did::Worked, true);
        w.ran("npm test", false);
        assert!(w.may_finish(&end("fix it", "Done.", &[]), true).is_none());
    }

    #[test]
    fn a_question_or_a_small_answer_ends_at_once() {
        let mut w = Watch::default();
        assert!(w.may_finish(&end("fix the login", "Which login do you mean?", &[]), true).is_none());
        w.tool(1, Did::Looked, true);
        w.step();
        assert!(w.may_finish(&end("why is the login slow?", "It loads twice.", &[]), true).is_none());
        assert!(w.may_finish(&end("login kaise kaam karta hai, fix mat karo", "Aise.", &[]), true).is_none());
    }

    #[test]
    fn only_reading_or_only_announcing_is_not_the_work() {
        let mut w = Watch::default();
        w.tool(1, Did::Looked, true);
        w.step();
        assert!(w.may_finish(&end("fix the login page", "The bug is in auth.ts.", &[]), true).unwrap().contains("No file"));
        let mut w = Watch::default();
        assert!(w.may_finish(&end("x", "Found it.\nNow I\u{2019}ll update the route.", &[]), true).is_some());
        assert!(!about_to_act("All done. Let me know if you want more."));
    }

    #[test]
    fn a_long_change_is_read_against_the_request_once() {
        let mut w = Watch::default();
        for i in 0..25 {
            w.tool(i, Did::Worked, true);
            w.step();
        }
        w.edited();
        w.ran("cargo test", false);
        assert!(w.may_finish(&end("fix", "Done.", &[]), true).unwrap().contains("request again"));
        assert!(w.may_finish(&end("fix", "All there.", &[]), true).is_none());
    }

    #[test]
    fn going_round_in_circles_is_told_then_stopped_and_waiting_is_not() {
        let mut w = Watch::default();
        let (mut told, mut stopped) = (0, None);
        for i in 0..60u32 {
            w.tool(u64::from(i % 2), Did::Looked, true);
            match w.step() {
                Stale::Tell => told += 1,
                Stale::Stop => {
                    stopped = Some(i);
                    break;
                }
                Stale::No => {}
            }
        }
        assert_eq!((told, stopped), (5, Some(25)));
        let mut w = Watch::default();
        for _ in 0..500 {
            w.tool(7, Did::Waited, true);
            assert!(matches!(w.step(), Stale::No));
        }
    }

    #[test]
    fn commands_are_told_apart() {
        assert!(only_looks("cd web && git diff | head -20"));
        assert!(!only_looks("node sum.js") && !only_looks("cd web && npm test"));
        assert!(is_check("cargo test --offline") && is_check("npx tsc --noEmit") && !is_check("cat test.js") && !is_check("node sum.js"));
    }
}

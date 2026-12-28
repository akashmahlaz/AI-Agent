//! What a test run said. The main agent runs tests with `exec` like any
//! command; its result is read here and stored as the task's checks, so the
//! board, the review page and the emails can say "212 tests passed" without
//! the model spending a call to report it.

use anyhow::Result;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Debug, PartialEq)]
pub struct Check {
    pub passed: i32,
    pub failed: i32,
}

/// The number right before `word` in `line` ("12 passed" → 12).
fn before(line: &str, word: &str) -> Option<i32> {
    let mut words = line.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()).peekable();
    while let Some(w) = words.next() {
        if words.peek() == Some(&word) {
            if let Ok(n) = w.parse() {
                return Some(n);
            }
        }
    }
    None
}

/// The number right after `word` ("# pass 12" → 12).
fn after(line: &str, word: &str) -> Option<i32> {
    let mut words = line.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty());
    words.find(|w| *w == word)?;
    words.next()?.parse().ok()
}

/// Reads the counts a test runner printed: cargo, pytest, Jest, Vitest,
/// node:test, Mocha, Go, RSpec, PHPUnit and unittest. None when the output
/// is not a test run's.
pub fn read(output: &str) -> Option<Check> {
    let mut sum: Option<Check> = None;
    let mut add = |p: i32, f: i32| {
        let c = sum.get_or_insert(Check { passed: 0, failed: 0 });
        c.passed += p;
        c.failed += f;
    };
    let (mut go_ok, mut go_fail) = (0, 0);
    let (mut unit_ran, mut unit_bad): (Option<i32>, i32) = (None, 0);
    for raw in output.lines() {
        let line = raw.trim();
        if line.starts_with("test result:") {
            // cargo: one line per test binary.
            add(before(line, "passed").unwrap_or(0), before(line, "failed").unwrap_or(0));
        } else if line.starts_with("Tests:") || line.starts_with("Tests  ") {
            // Jest, Vitest ("Test Files" and "Test Suites" are not tests), PHPUnit's failure line.
            if let Some(ran) = after(line, "Tests").filter(|_| line.contains("Assertions:")) {
                let bad = after(line, "Failures").unwrap_or(0) + after(line, "Errors").unwrap_or(0);
                add((ran - bad).max(0), bad);
            } else if line.contains("passed") || line.contains("failed") {
                add(before(line, "passed").unwrap_or(0), before(line, "failed").unwrap_or(0));
            }
        } else if line.contains(" in ") && line.ends_with(['=', 's', ')']) && (before(line, "passed").is_some() || before(line, "failed").is_some()) {
            // pytest's last line, with or without its ==== frame.
            add(before(line, "passed").unwrap_or(0), before(line, "failed").unwrap_or(0) + before(line, "errors").or(before(line, "error")).unwrap_or(0));
        } else if line.starts_with("# pass ") || line.starts_with("ℹ pass ") {
            add(after(line, "pass").unwrap_or(0), 0);
        } else if line.starts_with("# fail ") || line.starts_with("ℹ fail ") {
            add(0, after(line, "fail").unwrap_or(0));
        } else if line.contains(" passing (") {
            add(before(line, "passing").unwrap_or(0), 0);
        } else if line.ends_with(" failing") {
            add(0, before(line, "failing").unwrap_or(0));
        } else if line.contains(" examples, ") && line.contains("failure") {
            let (n, f) = (before(line, "examples").unwrap_or(0), before(line, "failures").or(before(line, "failure")).unwrap_or(0));
            add((n - f).max(0), f);
        } else if line.starts_with("OK (") && line.contains("assertion") {
            add(before(line, "tests").or(before(line, "test")).unwrap_or(0), 0);
        } else if line.starts_with("--- PASS:") {
            go_ok += 1;
        } else if line.starts_with("--- FAIL:") {
            go_fail += 1;
        } else if line.starts_with("Ran ") && line.contains(" test") {
            // Python's unittest: "Ran 5 tests in 0.1s", then "OK" or "FAILED (failures=1)".
            unit_ran = after(line, "Ran");
        } else if line.starts_with("FAILED (") {
            unit_bad = after(line, "failures").unwrap_or(0) + after(line, "errors").unwrap_or(0);
        }
    }
    if go_ok + go_fail > 0 {
        add(go_ok, go_fail);
    }
    if let Some(n) = unit_ran {
        add((n - unit_bad).max(0), unit_bad);
    }
    sum.filter(|c| c.passed + c.failed > 0)
}

/// Whether a command said no: its exit code did, or a test run it printed
/// did (a pipe hides the exit code).
pub fn failed(result: &Value) -> bool {
    let text = |k: &str| result.get(k).and_then(Value::as_str).unwrap_or("");
    result.get("exit_code").and_then(Value::as_i64) != Some(0) || read(&format!("{}\n{}", text("stdout"), text("stderr"))).is_some_and(|c| c.failed > 0)
}

/// Stores what a command said about the tests, when it was a test run.
pub async fn record(db: &PgPool, conversation: Uuid, run: Uuid, workspace: Option<Uuid>, input: &Value, result: &Value) -> Result<()> {
    let text = |k: &str| result.get(k).and_then(Value::as_str).unwrap_or("");
    let output = format!("{}\n{}", text("stdout"), text("stderr"));
    let Some(c) = read(&output) else { return Ok(()) };
    let exit = result.get("exit_code").and_then(Value::as_i64);
    let status = if c.failed > 0 || exit.is_some_and(|e| e != 0) { "failed" } else { "passed" };
    let command: String = input.get("command").and_then(Value::as_str).unwrap_or("").chars().take(400).collect();
    let ms = result.get("duration_ms").and_then(Value::as_i64);
    let summary = if c.failed > 0 { format!("{} passed, {} failed", c.passed, c.failed) } else { format!("{} passed", c.passed) };
    let output = output.trim();
    let tail: String = output.chars().skip(output.chars().count().saturating_sub(4000)).collect();
    sqlx::query(
        "insert into run_checks (id, conversation_id, run_id, command, status, passed, failed, duration_ms, summary, output_tail)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    )
    .bind(Uuid::now_v7())
    .bind(conversation)
    .bind(run)
    .bind(&command)
    .bind(status)
    .bind(c.passed)
    .bind(c.failed)
    .bind(ms)
    .bind(&summary)
    .bind(&tail)
    .execute(db)
    .await?;
    let checks = json!({ "command": command, "status": status, "passed": c.passed, "failed": c.failed, "durationMs": ms, "summary": summary, "runId": run });
    sqlx::query("update conversations set checks = $2 where id = $1").bind(conversation).bind(&checks).execute(db).await?;
    if let Some(ws) = workspace {
        crate::live::publish_task(db, ws, conversation, "task.updated", json!({ "id": conversation, "checks": checks })).await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_are_read_from_each_runner() {
        let is = |out: &str, passed, failed| assert_eq!(read(out), Some(Check { passed, failed }), "{out}");
        is("test result: ok. 12 passed; 0 failed; 1 ignored\n\ntest result: FAILED. 3 passed; 2 failed; 0 ignored", 15, 2);
        is("===== 1 failed, 41 passed, 2 skipped in 3.21s =====", 41, 1);
        is("5 passed in 0.12s", 5, 0);
        is("Test Suites: 1 failed, 2 passed, 3 total\nTests:       1 failed, 11 passed, 12 total", 11, 1);
        is(" Test Files  2 passed (2)\n      Tests  9 passed | 1 skipped (10)", 9, 0);
        is("# tests 4\n# pass 3\n# fail 1", 3, 1);
        is("  7 passing (30ms)\n  2 failing", 7, 2);
        is("--- PASS: TestA (0.00s)\n--- FAIL: TestB (0.01s)\nFAIL", 1, 1);
        is("Ran 5 tests in 0.001s\n\nFAILED (failures=1, errors=1)", 3, 2);
        is("Ran 5 tests in 0.001s\n\nOK", 5, 0);
        is("10 examples, 2 failures", 8, 2);
        is("OK (6 tests, 14 assertions)", 6, 0);
    }

    #[test]
    fn other_output_is_not_a_test_run() {
        for out in ["", "Compiled 12 files in 3s", "src/tests.rs:4: passed the value", "Finished dev profile in 2.1s", "ok  \tpkg/a\t0.2s", "collected 0 items"] {
            assert_eq!(read(out), None, "{out}");
        }
    }
}

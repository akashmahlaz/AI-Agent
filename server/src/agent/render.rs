//! What the model reads of a tool's result.
//!
//! The app keeps results as JSON. Sent to a model that way, a file arrives
//! with every line end and quote escaped, which costs more tokens and is
//! harder to copy from. Files, matches and command output go as plain text
//! instead. The same result always gives the same text, live or loaded from
//! history, so the provider's prompt cache keeps working.

use std::fmt::Write;

use serde_json::Value;

/// The most characters one tool result may add to the conversation.
const MOST: usize = 60_000;

pub fn for_model(tool: &str, result: &Value) -> String {
    let text = if result.get("error").is_some() { None } else { plain(tool, result) };
    let text = text.unwrap_or_else(|| match result.get("error").and_then(Value::as_str) {
        Some(e) if result.as_object().is_some_and(|o| o.len() == 1) => format!("Error: {e}"),
        _ => result.to_string(),
    });
    // Pages for the design canvas are kept whole; it reads them back to edit.
    if tool.starts_with("design_") { text } else { middle_cut(&text, MOST) }
}

fn plain(tool: &str, r: &Value) -> Option<String> {
    let s = |k: &str| r.get(k).and_then(Value::as_str);
    let n = |k: &str| r.get(k).and_then(Value::as_u64);
    Some(match tool {
        "read_file" => {
            let mut out = s("contents")?.to_owned();
            if let (Some(from), Some(to), Some(all)) = (n("start_line"), n("end_line"), n("total_lines")) {
                if from > 1 || to < all {
                    if !out.ends_with('\n') {
                        out.push('\n');
                    }
                    let _ = write!(out, "[lines {from}-{to} of {all}");
                    if to < all {
                        let _ = write!(out, "; go on with offset {}", to + 1);
                    }
                    out.push(']');
                }
            }
            if out.is_empty() { "[the file is empty]".into() } else { out }
        }
        "search" => {
            if let Some(files) = r.get("files").and_then(Value::as_array) {
                let mut out: String = files.iter().filter_map(Value::as_str).map(|f| format!("{f}\n")).collect();
                if files.is_empty() {
                    out.push_str("No files found.");
                }
                more(&mut out, r);
                return Some(out);
            }
            let hits = r.get("hits")?.as_array()?;
            let (mut out, mut last) = (String::new(), "");
            for h in hits {
                let path = h.get("path").and_then(Value::as_str).unwrap_or("");
                if path != last {
                    let _ = writeln!(out, "{path}");
                    last = path;
                }
                let _ = writeln!(out, "  {}: {}", h.get("line").and_then(Value::as_u64).unwrap_or(0), h.get("preview").and_then(Value::as_str).unwrap_or("").trim_end());
            }
            if hits.is_empty() {
                out.push_str("No matches.");
            }
            match super::files::left_out(r) {
                Some(l) => out.push_str(&l),
                None => more(&mut out, r),
            }
            out
        }
        "list_dir" => {
            let list = r.get("entries")?.as_array()?;
            let mut out: String = list
                .iter()
                .map(|e| format!("{}{}\n", e.get("path").and_then(Value::as_str).unwrap_or(""), if e.get("type").and_then(Value::as_str) == Some("dir") { "/" } else { "" }))
                .collect();
            if list.is_empty() {
                out.push_str("The folder is empty.");
            }
            more(&mut out, r);
            out
        }
        "exec" => {
            let mut out = match (r.get("timed_out").and_then(Value::as_bool), r.get("exit_code").and_then(Value::as_i64)) {
                (Some(true), _) => format!("Stopped: still running after {}s. If it was stuck, find out where; if it is only slow, raise timeout_secs. For a server or watcher use spawn_background_task.\n", n("timeout_secs").unwrap_or(0)),
                (_, Some(c)) => format!("Exit code {c}\n"),
                _ => "Ended by a signal\n".to_owned(),
            };
            let (so, se) = (s("stdout").unwrap_or("").trim_end(), s("stderr").unwrap_or("").trim_end());
            out.push_str(so);
            if !se.is_empty() {
                if !so.is_empty() {
                    out.push('\n');
                }
                out.push_str("[stderr]\n");
                out.push_str(se);
            }
            if so.is_empty() && se.is_empty() {
                out.push_str("(no output)");
            }
            out
        }
        "edit_file" | "apply_patch" => {
            let list = r.get("changes")?.as_array()?;
            list.iter()
                .map(|c| format!("Changed {} (+{} -{})", c.get("path").and_then(Value::as_str).unwrap_or(""), c.get("added").and_then(Value::as_u64).unwrap_or(0), c.get("removed").and_then(Value::as_u64).unwrap_or(0)))
                .collect::<Vec<_>>()
                .join("\n")
        }
        "write_file" => format!("Wrote {} ({} bytes)", s("path")?, n("bytes").unwrap_or(0)),
        "get_background_task_output" => r.get("output")?.as_array()?.iter().filter_map(Value::as_str).collect::<String>(),
        "use_browser" => super::browser::told(r)?,
        "show_preview" => {
            let mut out = match (s("state")?, n("status")) {
                ("running", Some(code)) => format!("Running (`{}`). {} answered {code}{}", s("command")?, s("path").unwrap_or("/"), s("title").map(|t| format!(", titled \"{t}\"")).unwrap_or_default()),
                ("running", None) => format!("Running (`{}`), but {}", s("command")?, s("problem").unwrap_or("its page couldn't be read")),
                _ => format!("Not running (`{}`). {}", s("command")?, s("problem").unwrap_or("")),
            };
            for (k, name) in [("body", "The page"), ("output", "Output")] {
                if let Some(t) = s(k).filter(|t| !t.is_empty()) {
                    let _ = write!(out, "\n\n{name}:\n{t}");
                }
            }
            out
        }
        "web_fetch" => format!("{}\n\n{}", s("url")?, s("content")?),
        _ => return None,
    })
}

fn more(out: &mut String, r: &Value) {
    if r.get("truncated").and_then(Value::as_bool) == Some(true) {
        out.push_str("[there are more; narrow it with path, glob or a longer query]");
    }
}

/// Keeps the start and the end of a long text: errors sit at the end, what
/// ran at the start.
pub fn middle_cut(text: &str, most: usize) -> String {
    if text.len() <= most {
        return text.to_owned();
    }
    let (mut a, mut b) = (most * 2 / 5, text.len() - most * 3 / 5);
    while !text.is_char_boundary(a) {
        a -= 1;
    }
    while !text.is_char_boundary(b) {
        b += 1;
    }
    format!("{}\n[… {} characters left out …]\n{}", &text[..a], b - a, &text[b..])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn results_read_as_plain_text() {
        assert_eq!(for_model("read_file", &json!({ "path": "a", "contents": "x\n\"y\"\n", "start_line": 1, "end_line": 2, "total_lines": 2 })), "x\n\"y\"\n");
        assert!(for_model("read_file", &json!({ "contents": "x\n", "start_line": 1, "end_line": 1, "total_lines": 9 })).ends_with("[lines 1-1 of 9; go on with offset 2]"));
        assert_eq!(for_model("exec", &json!({ "exit_code": 1, "stdout": "a\n", "stderr": "b\n" })), "Exit code 1\na\n[stderr]\nb");
        assert_eq!(for_model("search", &json!({ "hits": [{ "path": "a", "line": 2, "preview": "q" }, { "path": "a", "line": 3, "preview": "r" }] })), "a\n  2: q\n  3: r\n");
        assert_eq!(for_model("exec", &json!({ "error": "no" })), "Error: no");
        assert_eq!(for_model("other", &json!({ "a": 1 })), "{\"a\":1}");
    }

    #[test]
    fn a_long_text_keeps_both_ends() {
        let t = format!("start{}end", "é".repeat(5000));
        let c = middle_cut(&t, 1000);
        assert!(c.starts_with("start") && c.ends_with("end") && c.len() < 1100);
    }
}

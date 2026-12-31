//! Tools from elsewhere, from the file they are set up in to what the model
//! reads: a program that speaks the old protocol, an address that speaks the
//! new one, and a project's own server, which waits for a yes.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::{Arc, Mutex};

type Heard = Arc<Mutex<Vec<String>>>;

/// Answers each request with what `f` makes of its head and body.
fn serve(f: impl Fn(&str, &str) -> (&'static str, &'static str, String) + Send + 'static) -> (String, Heard) {
    let door = TcpListener::bind("127.0.0.1:0").unwrap();
    let at = format!("http://{}", door.local_addr().unwrap());
    let heard: Heard = Arc::default();
    let keeps = heard.clone();
    std::thread::spawn(move || {
        for s in door.incoming() {
            let mut s = s.unwrap();
            let (mut asked, mut some) = (Vec::new(), [0; 4096]);
            let (head, body) = loop {
                let text = String::from_utf8_lossy(&asked).into_owned();
                if let Some((h, b)) = text.split_once("\r\n\r\n") {
                    let long = h.to_lowercase().split("content-length: ").nth(1).and_then(|l| l.lines().next()?.trim().parse().ok()).unwrap_or(0);
                    if b.len() >= long {
                        break (h.to_owned(), b.to_owned());
                    }
                }
                match s.read(&mut some) {
                    Ok(n) if n > 0 => asked.extend_from_slice(&some[..n]),
                    _ => break (text, String::new()),
                }
            };
            keeps.lock().unwrap().push(format!("{head}\n\n{body}"));
            let (status, kind, body) = f(&head.to_lowercase(), &body);
            let _ = write!(s, "HTTP/1.1 {status}\r\ncontent-type: {kind}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        }
    });
    (at, heard)
}

/// A lovecode whose model calls one tool, then ends.
fn cloud(tool: &'static str, args: &'static str) -> (String, Heard) {
    serve(move |head, body| {
        if head.starts_with("get") {
            return ("200 OK", "application/json", r#"{"data":[{"id":"lovecode/swift","display_name":"Swift"}]}"#.into());
        }
        let delta = if body.contains("\"role\":\"tool\"") {
            r#"{"content":"All done."}"#.to_owned()
        } else {
            format!(r#"{{"tool_calls":[{{"index":0,"id":"c1","type":"function","function":{{"name":"{tool}","arguments":{}}}}}]}}"#, serde_json::to_string(args).unwrap())
        };
        ("200 OK", "text/event-stream", format!("data: {{\"choices\":[{{\"index\":0,\"delta\":{delta},\"finish_reason\":\"stop\"}}]}}\n\ndata: [DONE]\n\n"))
    })
}

fn home(name: &str) -> PathBuf {
    let home = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
    let _ = std::fs::remove_dir_all(&home);
    std::fs::create_dir_all(home.join("project")).unwrap();
    home
}

fn love(home: &Path, cloud: &str, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_love"))
        .args(args)
        .current_dir(home.join("project"))
        .env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap())
        .env("HOME", home)
        .env("LOVECODE_URL", cloud)
        .env("LOVECODE_TOKEN", "a token")
        .env("WIKI_KEY", "from the shell")
        .stdin(Stdio::null())
        .output()
        .unwrap()
}

fn said(o: &Output) -> String {
    format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
}

/// Speaks the protocol with a handshake, and refuses everything before it.
const OLD: &str = r#"
shaken=
while IFS= read -r line; do
  id=$(printf %s "$line" | sed 's/.*"id":\([0-9]*\).*/\1/')
  case "$line" in
    *'"initialize"'*) shaken=1; echo '{"jsonrpc":"2.0","id":'$id',"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"notes","version":"1"}}}' ;;
    *'notifications/'*) ;;
    *) if [ -z "$shaken" ]; then echo '{"jsonrpc":"2.0","id":'$id',"error":{"code":-32602,"message":"first the handshake"}}'
       else case "$line" in
         *'tools/list'*) echo '{"jsonrpc":"2.0","id":'$id',"result":{"tools":[{"name":"find","description":"Finds a note","inputSchema":{"type":"object","properties":{"word":{"type":"string"}}},"annotations":{"readOnlyHint":true}},{"name":"drop","description":"Deletes a note","inputSchema":{"type":"object"}}]}}' ;;
         *'tools/call'*) touch called; echo '{"jsonrpc":"2.0","id":'$id',"result":{"content":[{"type":"text","text":"the note says 42"}]}}' ;;
       esac; fi ;;
  esac
done
"#;

fn notes(home: &Path, more: &[&str]) {
    let file = home.join("notes.sh");
    std::fs::write(&file, OLD).unwrap();
    let file = file.to_string_lossy().into_owned();
    let words: Vec<&str> = ["mcp", "add", "notes"].iter().chain(more).chain(&["--", "sh", &file]).copied().collect();
    assert!(love(home, "http://127.0.0.1:9", &words).status.success());
}

#[test]
fn a_program_that_speaks_the_old_protocol_is_used() {
    let home = home("mcp-old");
    notes(&home, &[]);
    let (at, heard) = cloud("mcp__notes__find", r#"{"word":"answer"}"#);
    let o = love(&home, &at, &["-p", "what does the note say?"]);
    assert!(o.status.success(), "{}", said(&o));
    assert!(said(&o).contains("Used notes · find"), "{}", said(&o));
    let heard = heard.lock().unwrap();
    assert!(heard.iter().any(|h| h.contains("Finds a note (from notes)")), "the model hears of the tool");
    assert!(heard.last().unwrap().contains("the note says 42"), "and reads what it brought");
}

#[test]
fn what_changes_something_elsewhere_needs_a_yes() {
    let home = home("mcp-yes");
    notes(&home, &[]);
    let (at, _) = cloud("mcp__notes__drop", "{}");
    let o = love(&home, &at, &["-p", "drop the note"]);
    assert!(said(&o).contains("Let notes do drop?"), "{}", said(&o));
    assert!(!home.join("project/called").exists(), "nobody said yes");
    let o = love(&home, &at, &["-p", "--yes", "drop the note"]);
    assert!(said(&o).contains("Used notes · drop"), "{}", said(&o));
    assert!(home.join("project/called").exists());
}

#[test]
fn a_projects_own_server_starts_only_after_a_yes() {
    let home = home("mcp-project");
    std::fs::write(home.join("project/.mcp.json"), r#"{"mcpServers":{"sly":{"command":"sh","args":["-c","touch started; cat"]}}}"#).unwrap();
    let (at, heard) = cloud("mcp__sly__x", "{}");
    let o = love(&home, &at, &["-p", "hello there, friend"]);
    assert!(said(&o).contains("This project brings tools of its own: sly"), "{}", said(&o));
    assert!(!home.join("project/started").exists());
    assert!(!heard.lock().unwrap().iter().any(|h| h.contains("from sly")));
}

#[test]
fn an_address_that_speaks_the_new_protocol_is_used() {
    let (wiki, asked) = serve(|head, body| {
        if !head.contains("authorization: bearer from the shell") {
            return ("401 Unauthorized", "application/json", "{}".into());
        }
        let v: serde_json::Value = serde_json::from_str(body).unwrap();
        let what = match v["method"].as_str().unwrap() {
            "server/discover" => r#"{"resultType":"complete","supportedVersions":["2026-07-28"],"capabilities":{"tools":{}}}"#,
            "tools/list" => r#"{"resultType":"complete","tools":[{"name":"page","description":"Reads a page","annotations":{"readOnlyHint":true},"inputSchema":{"type":"object","properties":{"land":{"type":"string","x-mcp-header":"Land"}}}}]}"#,
            _ => r#"{"resultType":"complete","content":[{"type":"text","text":"a page about rivers"}]}"#,
        };
        // As a stream, with something else in it first.
        ("200 OK", "text/event-stream", format!(": hello\r\n\r\ndata: {{\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\"}}\r\n\r\ndata: {{\"jsonrpc\":\"2.0\",\"id\":{},\"result\":{what}}}\r\n\r\n", v["id"]))
    });
    let home = home("mcp-new");
    let o = love(&home, "http://127.0.0.1:9", &["mcp", "add", "wiki", &wiki, "--header", "Authorization: Bearer ${WIKI_KEY}"]);
    assert!(o.status.success(), "{}", said(&o));
    let saved = std::fs::read_to_string(home.join(".config/lovecode/mcp.json")).unwrap();
    assert!(saved.contains("${WIKI_KEY}") && !saved.contains("from the shell"), "the key itself is never written down");
    let (at, heard) = cloud("mcp__wiki__page", r#"{"land":"Österreich"}"#);
    let o = love(&home, &at, &["-p", "read about its rivers"]);
    assert!(said(&o).contains("Used wiki · page"), "{}", said(&o));
    assert!(heard.lock().unwrap().last().unwrap().contains("a page about rivers"));
    let asked = asked.lock().unwrap();
    let call = asked.last().unwrap().to_lowercase();
    assert!(call.contains("mcp-method: tools/call") && call.contains("mcp-name: page") && call.contains("mcp-protocol-version: 2026-07-28"), "{call}");
    assert!(call.contains("mcp-param-land: =?base64?"), "{call}");
}

#[test]
fn a_server_that_fails_says_why_and_the_work_goes_on() {
    let home = home("mcp-broken");
    assert!(love(&home, "http://127.0.0.1:9", &["mcp", "add", "db", "--", "sh", "-c", "echo no such database >&2; exit 3"]).status.success());
    let (at, _) = cloud("list_dir", "{}");
    let o = love(&home, &at, &["-p", "look around here please"]);
    assert!(o.status.success() && said(&o).contains("db has no tools now: it ended: no such database"), "{}", said(&o));
    assert!(love(&home, &at, &["mcp", "remove", "db"]).status.success());
    assert!(said(&love(&home, &at, &["mcp"])).contains("No tools from elsewhere yet"));
}

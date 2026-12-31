//! `love -p`, as a script meets it: the answer alone on standard output, and
//! how it went in the exit code.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::{Command, Output, Stdio};

/// Whether a request is here to its end: the head, and as much body as it says.
fn whole(asked: &[u8]) -> bool {
    let text = String::from_utf8_lossy(asked).to_lowercase();
    let Some(head) = text.find("\r\n\r\n") else { return false };
    let long = text[..head].split("content-length: ").nth(1).and_then(|l| l.lines().next()?.trim().parse::<usize>().ok()).unwrap_or(0);
    asked.len() >= head + 4 + long
}

/// A lovecode that has one model, which says `reply`.
fn cloud(status: &'static str, reply: &'static str) -> String {
    let door = TcpListener::bind("127.0.0.1:0").unwrap();
    let at = format!("http://{}", door.local_addr().unwrap());
    std::thread::spawn(move || {
        for s in door.incoming() {
            let mut s = s.unwrap();
            let (mut asked, mut some) = (Vec::new(), [0; 4096]);
            while !whole(&asked) {
                match s.read(&mut some) {
                    Ok(n) if n > 0 => asked.extend_from_slice(&some[..n]),
                    _ => break,
                }
            }
            let (status, kind, body) = if asked.starts_with(b"POST") {
                (status, "text/event-stream", format!("data: {{\"choices\":[{{\"index\":0,\"delta\":{{\"content\":\"{reply}\"}},\"finish_reason\":\"stop\"}}]}}\n\ndata: [DONE]\n\n"))
            } else {
                ("200 OK", "application/json", r#"{"data":[{"id":"lovecode/swift","display_name":"Swift"}]}"#.to_owned())
            };
            let _ = write!(s, "HTTP/1.1 {status}\r\ncontent-type: {kind}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        }
    });
    at
}

/// Runs love in an empty project, with a home of its own in cargo's folder
/// for tests.
fn love(home: &str, cloud: &str, args: &[&str]) -> Output {
    love_as("a token", home, cloud, args)
}

fn love_as(token: &str, home: &str, cloud: &str, args: &[&str]) -> Output {
    let home = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join(home);
    let project = home.join("project");
    std::fs::create_dir_all(&project).unwrap();
    Command::new(env!("CARGO_BIN_EXE_love"))
        .args(args)
        .current_dir(&project)
        .env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap())
        .env("HOME", &home)
        .env("LOVECODE_URL", cloud)
        .env("LOVECODE_TOKEN", token)
        .stdin(Stdio::null())
        .output()
        .unwrap()
}

#[test]
fn a_token_is_all_a_script_needs() {
    let out = love("script-answers", &cloud("200 OK", "All done."), &["-p", "say so"]);
    let said = String::from_utf8_lossy(&out.stdout);
    assert_eq!((out.status.code(), said.as_ref()), (Some(0), "All done.\n"), "{}", String::from_utf8_lossy(&out.stderr));
}

#[test]
fn what_went_wrong_is_no_answer() {
    let refused = love("script-refused", &cloud("401 Unauthorized", "no"), &["-p", "say so"]);
    assert_eq!((refused.status.code(), refused.stdout.len()), (Some(1), 0));
    assert!(!refused.stderr.is_empty());
    let empty = love("script-empty", "http://127.0.0.1:9", &["-p"]);
    assert_eq!((empty.status.code(), empty.stdout.len()), (Some(1), 0));
}

#[test]
fn a_key_of_your_own_is_no_account() {
    let at = cloud("200 OK", "All done.");
    let settings = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("script-own-key/.config/lovecode");
    std::fs::create_dir_all(&settings).unwrap();
    let own = format!(r#"{{"have":{{"own":{{"base":"{at}","model":"m","name":"M"}}}},"usual":{{"provider":"own","model":"m","name":"M"}},"own":true}}"#);
    std::fs::write(settings.join("config.json"), own).unwrap();
    let out = love_as("", "script-own-key", &at, &["-p", "say so"]);
    assert_eq!((out.status.code(), out.stdout.len()), (Some(1), 0));
    assert!(String::from_utf8_lossy(&out.stderr).contains("love login"));
    let signed = love("script-own-key", &at, &["-p", "say so"]);
    assert_eq!(signed.status.code(), Some(0), "{}", String::from_utf8_lossy(&signed.stderr));
}

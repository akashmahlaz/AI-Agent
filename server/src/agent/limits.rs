//! CPU, memory and process caps for each task's sandboxed commands, with
//! cgroup v2 on this one machine.
//!
//! Every command the agents (and setup) run for a task goes into that
//! task's own cgroup, `<server cgroup>/tasks/<task>`, capped by the
//! repository environment's machine size (2 CPU · 4 GB, 4 CPU · 8 GB by
//! default, or 8 CPU · 16 GB), with no swap and 4096 processes, so one task
//! can't take the machine from the others or from the server. The caps match
//! the docs' workspace limits table.
//!
//! The server needs its own cgroup delegated to it (systemd: `Delegate=yes`
//! on its unit). At start it moves itself into a `server` leaf, turns the
//! cpu, memory and pids controllers on for its children, and makes the
//! `tasks` parent. Without delegation (or cgroup v2) commands run as before,
//! with no caps, and the log says so once.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const PIDS_MAX: &str = "4096";

/// `cpu.max` and `memory.max` for a machine size (`s`, `m`, `l`): the CPU
/// quota is CPUs × 100 ms of CPU time per 100 ms period.
fn caps(size: Option<&str>) -> (&'static str, &'static str) {
    match size {
        Some("s") => ("200000 100000", "4294967296"),
        Some("l") => ("800000 100000", "17179869184"),
        _ => ("400000 100000", "8589934592"),
    }
}

static TASKS: OnceLock<Option<PathBuf>> = OnceLock::new();

/// Sets the caps up once, at start. Returns whether tasks get them.
pub fn init() -> bool {
    TASKS.get_or_init(|| match setup() {
        Ok(dir) => {
            tracing::info!(cgroup = %dir.display(), "task limits on: CPU and memory by machine size, 4096 processes per task");
            Some(dir)
        }
        Err(why) => {
            tracing::warn!("task limits off ({why}); give the server its own cgroup (systemd Delegate=yes) to cap each task's CPU and memory");
            None
        }
    })
    .is_some()
}

fn setup() -> Result<PathBuf, String> {
    if matches!(std::env::var("LOVECODE_TASK_LIMITS").as_deref(), Ok("off" | "0" | "false")) {
        return Err("turned off by LOVECODE_TASK_LIMITS".into());
    }
    let own = std::fs::read_to_string("/proc/self/cgroup").map_err(|e| format!("reading /proc/self/cgroup: {e}"))?;
    let rel = own.lines().find_map(|l| l.strip_prefix("0::")).ok_or("no cgroup v2")?.trim().trim_start_matches('/');
    let base = Path::new("/sys/fs/cgroup").join(rel);
    let available = std::fs::read_to_string(base.join("cgroup.controllers")).map_err(|e| format!("reading controllers: {e}"))?;
    let on: Vec<&str> = ["cpu", "memory", "pids"].into_iter().filter(|c| available.split_whitespace().any(|a| a == *c)).collect();
    if on.is_empty() {
        return Err("no cpu, memory or pids controller delegated".into());
    }
    let enable = on.iter().map(|c| format!("+{c}")).collect::<Vec<_>>().join(" ");
    // A cgroup that hands out controllers can't hold processes itself:
    // the server moves to a leaf of its own first.
    let leaf = base.join("server");
    mkdir(&leaf)?;
    std::fs::write(leaf.join("cgroup.procs"), std::process::id().to_string()).map_err(|e| format!("moving the server into {}: {e}", leaf.display()))?;
    std::fs::write(base.join("cgroup.subtree_control"), &enable).map_err(|e| format!("turning on {enable}: {e}"))?;
    let tasks = base.join("tasks");
    mkdir(&tasks)?;
    std::fs::write(tasks.join("cgroup.subtree_control"), &enable).map_err(|e| format!("turning on {enable} for tasks: {e}"))?;
    Ok(tasks)
}

fn mkdir(p: &Path) -> Result<(), String> {
    match std::fs::create_dir(p) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(format!("making {}: {e}", p.display())),
    }
}

/// A task's cgroup name from its workspace folder (`<user>/<task>`).
fn name_for(root: &Path) -> String {
    let mut parts = root.components().rev().take(2).map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>();
    parts.reverse();
    parts
        .join("-")
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect()
}

/// The cgroup a task's commands join, with the caps of its machine size
/// (set when it is made, and again when the size changed). None when task
/// limits are off.
pub fn cgroup_for(root: &Path, size: Option<&str>) -> Option<PathBuf> {
    let tasks = TASKS.get().cloned().flatten()?;
    let dir = tasks.join(name_for(root));
    let made = match std::fs::create_dir(&dir) {
        Ok(()) => true,
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => false,
        Err(e) => {
            tracing::warn!(cgroup = %dir.display(), "could not make the task's cgroup: {e}");
            return None;
        }
    };
    // Commands that don't know the size (snapshots, diffs) keep the caps
    // the task already has.
    if !made && size.is_none() {
        return Some(dir);
    }
    let (cpu, memory) = caps(size);
    // `cpu.max` reads back as written ("400000 100000"): equal means the
    // caps are already this size's.
    let current = std::fs::read_to_string(dir.join("cpu.max")).unwrap_or_default();
    if current.trim() != cpu {
        for (file, value) in [("cpu.max", cpu), ("memory.max", memory), ("memory.swap.max", "0"), ("pids.max", PIDS_MAX)] {
            let path = dir.join(file);
            if path.exists() {
                if let Err(e) = std::fs::write(&path, value) {
                    tracing::warn!(cgroup = %dir.display(), file, "could not set a task limit: {e}");
                }
            }
        }
    }
    Some(dir)
}

/// The shell line that moves itself into the cgroup given as `$0`, then
/// runs the rest of its arguments (the sandbox) there.
pub const JOIN: &str = "{ echo $$ > \"$0/cgroup.procs\"; } 2>/dev/null; exec \"$@\"";

/// Removes a task's cgroup once its workspace is gone (only when no
/// process is left in it; the kernel refuses otherwise).
pub fn remove(root: &Path) {
    if let Some(tasks) = TASKS.get().cloned().flatten() {
        let _ = std::fs::remove_dir(tasks.join(name_for(root)));
    }
}

/// Removes every task cgroup that has no process left (a sweep after
/// restarts; busy ones are left alone).
pub fn sweep_empty() {
    let Some(tasks) = TASKS.get().cloned().flatten() else { return };
    if let Ok(dir) = std::fs::read_dir(&tasks) {
        for e in dir.flatten() {
            if e.file_type().is_ok_and(|t| t.is_dir()) {
                let _ = std::fs::remove_dir(e.path());
            }
        }
    }
}

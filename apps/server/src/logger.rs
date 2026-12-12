//! JSON-lines log in `flux.log`, same shape as the Bun server so the admin log
//! viewer reads both. Rotates at 10 MB and keeps five old files.

use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU8, Ordering};

use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde_json::{Value, json};
use tokio::sync::broadcast;

use crate::paths;

const MAX_BYTES: u64 = 10 * 1024 * 1024;
const KEEP: usize = 5;

static LEVEL: AtomicU8 = AtomicU8::new(1);
static WRITE: Mutex<VecDeque<Arc<str>>> = Mutex::new(VecDeque::new());
static LINES: Lazy<broadcast::Sender<Arc<str>>> = Lazy::new(|| broadcast::channel(256).0);

fn tail(lines: &VecDeque<Arc<str>>, limit: usize) -> Vec<String> {
    lines
        .iter()
        .skip(lines.len().saturating_sub(limit))
        .map(ToString::to_string)
        .collect()
}

pub fn recent(limit: usize) -> Vec<String> {
    tail(&WRITE.lock(), limit)
}

pub fn try_recent() -> Vec<String> {
    WRITE
        .try_lock()
        .map(|lines| tail(&lines, 200))
        .unwrap_or_default()
}

pub fn subscribe() -> (Vec<String>, broadcast::Receiver<Arc<str>>) {
    let lines = WRITE.lock();
    (tail(&lines, 50), LINES.subscribe())
}

fn rank(level: &str) -> u8 {
    match level {
        "debug" => 0,
        "info" => 1,
        "warn" => 2,
        _ => 3,
    }
}

pub fn set_level(level: &str) {
    LEVEL.store(rank(level), Ordering::Relaxed);
}

pub fn level() -> &'static str {
    ["debug", "info", "warn", "error"][LEVEL.load(Ordering::Relaxed) as usize]
}

pub fn path() -> PathBuf {
    paths::log_dir().join("flux.log")
}

fn rotate(path: &PathBuf) {
    let Ok(meta) = fs::metadata(path) else { return };
    if meta.len() < MAX_BYTES {
        return;
    }
    let dir = path.parent().unwrap_or(path);
    for i in (1..KEEP).rev() {
        let _ = fs::rename(
            dir.join(format!("flux-{i}.log")),
            dir.join(format!("flux-{}.log", i + 1)),
        );
    }
    let _ = fs::rename(path, dir.join("flux-1.log"));
}

pub fn now_iso() -> String {
    time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default()
}

pub fn write(level: &str, component: &str, message: &str, context: Option<Value>) {
    if rank(level) < LEVEL.load(Ordering::Relaxed) {
        return;
    }
    let mut line =
        json!({ "ts": now_iso(), "level": level, "component": component, "message": message });
    if let Some(ctx) = context {
        line["context"] = ctx;
    }
    append(&mut WRITE.lock(), line);
    if level == "error" || level == "warn" {
        eprintln!("[{level}] {component}: {message}");
    }
}

fn append(history: &mut VecDeque<Arc<str>>, line: Value) {
    let text: Arc<str> = line.to_string().into();
    let path = path();
    let _ = fs::create_dir_all(paths::log_dir());
    rotate(&path);
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(file, "{text}");
    }
    if history.len() == 500 {
        history.pop_front();
    }
    history.push_back(text.clone());
    let _ = LINES.send(text);
}

pub fn try_crash_summary(message: &str, path: &std::path::Path) {
    if let Some(mut history) = WRITE.try_lock() {
        append(
            &mut history,
            json!({
                "ts": now_iso(), "level": "error", "component": "server",
                "message": format!("crash: {message}"), "context": { "report": path },
            }),
        );
    }
}

#[macro_export]
macro_rules! log_info {
    ($c:expr, $m:expr) => {
        $crate::logger::write("info", $c, &$m, None)
    };
    ($c:expr, $m:expr, $x:expr) => {
        $crate::logger::write("info", $c, &$m, Some($x))
    };
}
#[macro_export]
macro_rules! log_warn {
    ($c:expr, $m:expr) => {
        $crate::logger::write("warn", $c, &$m, None)
    };
    ($c:expr, $m:expr, $x:expr) => {
        $crate::logger::write("warn", $c, &$m, Some($x))
    };
}
#[macro_export]
macro_rules! log_error {
    ($c:expr, $m:expr) => {
        $crate::logger::write("error", $c, &$m, None)
    };
    ($c:expr, $m:expr, $x:expr) => {
        $crate::logger::write("error", $c, &$m, Some($x))
    };
}
#[macro_export]
macro_rules! log_debug {
    ($c:expr, $m:expr) => {
        $crate::logger::write("debug", $c, &$m, None)
    };
    ($c:expr, $m:expr, $x:expr) => {
        $crate::logger::write("debug", $c, &$m, Some($x))
    };
}

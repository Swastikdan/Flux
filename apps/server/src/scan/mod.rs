//! Library scanner: walks each root, probes new or changed files with
//! ffprobe, and builds movie / series / season / episode items. Unchanged,
//! already-matched files are skipped; a complete walk prunes missing files.

//!
//! This module owns scan state and scheduling; [`run`] walks libraries,
//! [`file`] indexes and probes one file and [`items`] builds the catalog
//! items it belongs to.

mod file;
mod items;
mod rules;
mod run;

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};

use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::json;
use tokio::sync::broadcast;

use crate::db::{self, RowExt};
use crate::logger;

pub use file::{mtime_ms, store_probe};
pub use items::{attach_local_artwork, series_dir};

/// Live scan progress, sent to admins over SSE.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub scan_id: i64,
    pub revision: u64,
    pub status: String,
    pub library_id: Option<i64>,
    pub library_name: Option<String>,
    pub files_seen: i64,
    pub files_updated: i64,
    pub issues: i64,
    pub current_file: Option<String>,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub error: Option<String>,
}

static START: Mutex<()> = Mutex::new(());
static RUNNING: AtomicBool = AtomicBool::new(false);
static QUEUED: Lazy<Mutex<HashSet<i64>>> = Lazy::new(Default::default);

/// The latest progress of the running (or last) scan.
pub static CURRENT: Lazy<Mutex<Option<Progress>>> = Lazy::new(Default::default);

/// Every progress update, for `/api/scans/{id}/events` subscribers.
pub static EVENTS: Lazy<broadcast::Sender<Progress>> = Lazy::new(|| broadcast::channel(256).0);

fn publish(p: &Progress) {
    let mut current = CURRENT.lock();
    let mut next = p.clone();
    next.revision = current.as_ref().map_or(1, |last| last.revision + 1);
    *current = Some(next.clone());
    let _ = EVENTS.send(next);
}

/// Every library id, for full rescans.
pub fn all_library_ids() -> Vec<i64> {
    let conn = db::conn();
    db::all(&conn, "SELECT id FROM libraries", [])
        .iter()
        .map(|r| r.id())
        .collect()
}

struct RunningGuard;

impl Drop for RunningGuard {
    fn drop(&mut self) {
        let start_lock = START.lock();
        RUNNING.store(false, Ordering::SeqCst);
        let next: Vec<i64> = QUEUED.lock().drain().collect();
        drop(start_lock);
        if !next.is_empty() {
            start(next);
        }
    }
}

fn insert_scan(conn: &rusqlite::Connection, library_ids: &[i64], started_at: &str) -> rusqlite::Result<i64> {
    conn.query_row(
        "INSERT INTO scans (library_ids, status, started_at) VALUES (?, 'running', ?) RETURNING id",
        (json!(library_ids).to_string(), started_at),
        |row| row.get(0),
    )
}

/// Start scanning; queues the libraries when a scan is already running.
pub fn start(library_ids: Vec<i64>) -> Option<i64> {
    schedule(library_ids).ok().flatten()
}

/// A queued request does not own the currently running scan's ID.
pub fn schedule(library_ids: Vec<i64>) -> Result<Option<i64>, ()> {
    let _start = START.lock();
    if RUNNING.swap(true, Ordering::SeqCst) {
        QUEUED.lock().extend(library_ids);
        return Ok(None);
    }
    let started_at = logger::now_iso();
    let scan_id = {
        let conn = db::conn();
        match insert_scan(&conn, &library_ids, &started_at) {
            Ok(id) => id,
            Err(e) => {
                RUNNING.store(false, Ordering::SeqCst);
                crate::log_error!(
                    "scanner",
                    format!("could not create scan record: {e}"),
                    json!({ "libraryIds": library_ids })
                );
                return Err(());
            }
        }
    };
    let initial = Progress {
        scan_id,
        revision: 0,
        status: "running".into(),
        library_id: None,
        library_name: None,
        files_seen: 0,
        files_updated: 0,
        issues: 0,
        current_file: None,
        started_at,
        finished_at: None,
        error: None,
    };
    publish(&initial);
    let guard = RunningGuard;
    drop(_start);
    tokio::spawn(async move {
        let _guard = guard;
        run::run(initial, library_ids).await;
    });
    Ok(Some(scan_id))
}

pub fn is_running() -> bool {
    RUNNING.load(Ordering::SeqCst)
}

/// Holds the start lock while no scan runs, so a reset cannot race a new scan.
pub fn try_idle() -> Option<parking_lot::MutexGuard<'static, ()>> {
    let guard = START.try_lock()?;
    (!is_running()).then_some(guard)
}

/// Re-scan every library on the configured cadence (default: 2 min delay, 15 min interval).
pub fn start_periodic() {
    tokio::spawn(async {
        tokio::time::sleep(crate::endpoints::scan_initial_delay()).await;
        loop {
            if !all_library_ids().is_empty() && !RUNNING.load(Ordering::SeqCst) {
                logger::write("info", "scanner", "starting scheduled library scan", None);
                start(all_library_ids());
            }
            tokio::time::sleep(crate::endpoints::scan_interval()).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn insert_scan_returns_real_id_and_errors_without_reusing_previous_id() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE scans (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                library_ids TEXT CHECK (library_ids != '[99]'),
                status TEXT,
                started_at TEXT
             );",
        )
        .unwrap();

        let first = insert_scan(&conn, &[1], "2026-12-29T00:00:00Z").unwrap();
        assert_eq!(first, 1);

        // Failed insert returns Err instead of reusing rowid 1.
        assert!(insert_scan(&conn, &[99], "2026-12-29T00:01:00Z").is_err());

        let second = insert_scan(&conn, &[2], "2026-12-29T00:02:00Z").unwrap();
        assert_eq!(second, 2);
    }
}

//! Library scanner: walks each root, probes new or changed files with
//! ffprobe, and builds movie / series / season / episode items. Unchanged,
//! already-matched files are skipped; a complete walk prunes missing files.

//!
//! This module owns scan state and scheduling; [`run`] walks libraries,
//! [`file`] indexes and probes one file and [`items`] builds the catalog
//! items it belongs to.

mod file;
mod items;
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
    *CURRENT.lock() = Some(p.clone());
    let _ = EVENTS.send(p.clone());
}

/// Every library id, for full rescans.
pub fn all_library_ids() -> Vec<i64> {
    let conn = db::conn();
    db::all(&conn, "SELECT id FROM libraries", [])
        .iter()
        .map(|r| r.id())
        .collect()
}

/// Start scanning; queues the libraries when a scan is already running.
pub fn start(library_ids: Vec<i64>) -> Option<i64> {
    let _start = START.lock();
    if RUNNING.swap(true, Ordering::SeqCst) {
        QUEUED.lock().extend(library_ids);
        return CURRENT.lock().as_ref().map(|p| p.scan_id);
    }
    let started_at = logger::now_iso();
    let scan_id = {
        let conn = db::conn();
        db::exec(
            &conn,
            "INSERT INTO scans (library_ids, status, started_at) VALUES (?, 'running', ?)",
            (json!(library_ids).to_string(), &started_at),
        );
        conn.last_insert_rowid()
    };
    tokio::spawn(async move {
        run::run(scan_id, started_at, library_ids).await;
        RUNNING.store(false, Ordering::SeqCst);
        let next: Vec<i64> = QUEUED.lock().drain().collect();
        if !next.is_empty() {
            start(next);
        }
    });
    Some(scan_id)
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

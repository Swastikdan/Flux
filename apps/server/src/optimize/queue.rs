//! The single-worker preparation queue: job state, pause reasons (scan,
//! trickplay, reset, manual) and the runner loop started at boot.

use std::collections::{HashSet, VecDeque};
use std::sync::Arc;

use once_cell::sync::Lazy;
use parking_lot::Mutex;
use rusqlite::types::Value as V;
use serde_json::{Value, json};
use tokio::sync::Notify;

use super::cache::prune_cache;
use super::jobs::{prepare_file, prepare_variant};
use super::{audio_tracks, usable_path, usable_variant};
use crate::db::{self, Row, RowExt};
use crate::{logger, paths};

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub(super) enum Job {
    File(i64),
    Variant(i64, i64),
}

#[derive(Default)]
pub(super) struct State {
    pub(super) queue: VecDeque<Job>,
    pub(super) current: Option<Job>,
    pub(super) progress: f64,
    pub(super) speed: Option<f64>,
    pub(super) eta: Option<i64>,
    pub(super) pause: HashSet<String>,
    pub(super) cancel: bool,
}

pub(super) static QUEUE_WRITES: Mutex<()> = Mutex::new(());
pub(super) static STATE: Lazy<Mutex<State>> = Lazy::new(Default::default);
pub(super) static WAKE: Lazy<Arc<Notify>> = Lazy::new(|| Arc::new(Notify::new()));

pub(super) fn file_row(id: i64) -> Option<Row> {
    let conn = db::conn();
    db::one(&conn, "SELECT * FROM media_files WHERE id = ?", [id])
}

/// Set a file's `optimized_status` plus any extra columns in `patch`.
pub(super) fn mark(file_id: i64, status: &str, patch: &[(&str, Value)]) {
    let mut sql = String::from("UPDATE media_files SET optimized_status = ?");
    let mut params = vec![V::Text(status.into())];
    push_patch(&mut sql, &mut params, patch);
    sql.push_str(" WHERE id = ?");
    params.push(V::Integer(file_id));
    db::exec(&db::conn(), &sql, rusqlite::params_from_iter(params.iter()));
}

/// Append `, column = ?` and its SQL value for each patch entry.
fn push_patch(sql: &mut String, params: &mut Vec<V>, patch: &[(&str, Value)]) {
    for (k, v) in patch {
        sql.push_str(&format!(", {k} = ?"));
        params.push(json_to_sql(v));
    }
}

fn json_to_sql(v: &Value) -> V {
    match v {
        Value::Null => V::Null,
        Value::Bool(b) => V::Integer(*b as i64),
        Value::Number(n) => n
            .as_i64()
            .map(V::Integer)
            .unwrap_or_else(|| V::Real(n.as_f64().unwrap_or(0.0))),
        Value::String(s) => V::Text(s.clone()),
        other => V::Text(other.to_string()),
    }
}

pub(super) fn set_variant(row: &Row, index: i64, status: &str, patch: &[(&str, Value)]) {
    let conn = db::conn();
    db::exec(
        &conn,
        "INSERT OR IGNORE INTO media_audio_variants (file_id, audio_index, source_mtime, status) VALUES (?, ?, ?, ?)",
        (row.id(), index, row.i64("mtime").unwrap_or(0), status),
    );
    let mut sql = String::from("UPDATE media_audio_variants SET source_mtime = ?, status = ?");
    let mut params = vec![
        V::Integer(row.i64("mtime").unwrap_or(0)),
        V::Text(status.into()),
    ];
    push_patch(&mut sql, &mut params, patch);
    sql.push_str(", updated_at = datetime('now') WHERE file_id = ? AND audio_index = ?");
    params.push(V::Integer(row.id()));
    params.push(V::Integer(index));
    db::exec(&conn, &sql, rusqlite::params_from_iter(params.iter()));
}

/// Lets trickplay run only while no preparation is running or waiting.
pub fn try_pause_for_trickplay() -> bool {
    let mut state = STATE.lock();
    if state.current.is_some()
        || state.pause.contains("scan")
        || state.pause.contains("reset")
        || (state.pause.is_empty() && !state.queue.is_empty())
    {
        return false;
    }
    state.pause.insert("trickplay".into());
    true
}

/// True when trickplay should stop so preparation (or a scan/reset) can proceed.
pub fn trickplay_should_yield() -> bool {
    let state = STATE.lock();
    state.pause.contains("scan")
        || state.pause.contains("reset")
        || (state.pause.len() == 1 && !state.queue.is_empty())
}

/// Holds the queue paused for a data reset; resumes it when dropped.
pub struct ResetPause;

pub fn try_pause_for_reset() -> Option<ResetPause> {
    let _writes = QUEUE_WRITES.lock();
    let mut state = STATE.lock();
    if state.current.is_some() || !state.pause.insert("reset".into()) {
        return None;
    }
    Some(ResetPause)
}

impl ResetPause {
    pub fn discard_pending(&self) {
        let mut state = STATE.lock();
        state.queue.clear();
    }
}

impl Drop for ResetPause {
    fn drop(&mut self) {
        resume("reset");
    }
}

/// Hold the queue for `reason` (for example `scan`) until [`resume`].
pub fn pause(reason: &str) {
    STATE.lock().pause.insert(reason.into());
}

pub fn resume(reason: &str) {
    let resumed = STATE.lock().pause.remove(reason);
    if resumed {
        kick();
    }
}

/// Stop the running encode and hold the queue until resumed.
pub fn cancel_all() {
    let mut s = STATE.lock();
    s.pause.insert("manual".into());
    if s.current.is_some() {
        s.cancel = true;
    }
}

/// Queue preparation when a browser needs a compatible stream.
pub fn enqueue(file_id: i64) {
    let _writes = QUEUE_WRITES.lock();
    let job = Job::File(file_id);
    {
        let s = STATE.lock();
        if s.pause.contains("reset") || s.current == Some(job) || s.queue.contains(&job) {
            return;
        }
    }
    let Some(row) = file_row(file_id) else { return };
    if row.truthy("unavailable")
        || row.str("analysis_status").as_deref() != Some("probed")
        || usable_path(&row).is_some()
    {
        return;
    }
    mark(
        file_id,
        "queued",
        &[
            ("optimized_progress", json!(0)),
            ("optimized_error", Value::Null),
            ("optimized_speed", Value::Null),
            ("optimized_eta_seconds", Value::Null),
        ],
    );
    STATE.lock().queue.push_back(job);
    kick();
}

/// Queue a copy for one audio language because a viewer selected it.
pub fn enqueue_variant(file_id: i64, index: i64) {
    let _writes = QUEUE_WRITES.lock();
    if STATE.lock().pause.contains("reset") {
        return;
    }
    let Some(row) = file_row(file_id) else { return };
    if row.truthy("unavailable")
        || row.str("analysis_status").as_deref() != Some("probed")
        || index < 1
        || index as usize >= audio_tracks(&row).len()
        || usable_variant(&row, index).is_some()
    {
        return;
    }
    let job = Job::Variant(file_id, index);
    {
        let s = STATE.lock();
        if s.current == Some(job) || s.queue.contains(&job) {
            return;
        }
    }
    let conn = db::conn();
    let recent_fail = db::one(&conn, "SELECT 1 AS x FROM media_audio_variants WHERE file_id = ? AND audio_index = ? AND status = 'failed' AND updated_at > datetime('now', '-30 seconds')", (file_id, index)).is_some();
    drop(conn);
    if recent_fail {
        return;
    }
    set_variant(
        &row,
        index,
        "queued",
        &[
            ("progress", json!(0)),
            ("eta_seconds", Value::Null),
            ("error", Value::Null),
            ("path", Value::Null),
            ("size", Value::Null),
        ],
    );
    STATE.lock().queue.push_back(job);
    kick();
}

fn kick() {
    WAKE.notify_one();
}

/// The queue runner; started once at boot.
pub fn start() {
    {
        let conn = db::conn();
        db::exec(
            &conn,
            "UPDATE media_files SET optimized_status = 'none', optimized_progress = NULL, optimized_speed = NULL, optimized_eta_seconds = NULL, optimized_started_at = NULL WHERE optimized_status IN ('running','queued')",
            [],
        );
        db::exec(
            &conn,
            "UPDATE media_audio_variants SET status = 'none', progress = NULL, eta_seconds = NULL, error = NULL WHERE status IN ('running','queued')",
            [],
        );
    }
    let _ = std::fs::create_dir_all(paths::optimized_dir());
    for entry in std::fs::read_dir(paths::optimized_dir())
        .into_iter()
        .flatten()
        .flatten()
    {
        if entry.file_name().to_string_lossy().ends_with(".part") {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    tokio::spawn(async {
        loop {
            let next = {
                let _writes = QUEUE_WRITES.lock();
                let mut s = STATE.lock();
                let playback_during_scan = s.pause.len() == 1 && s.pause.contains("scan");
                if (!s.pause.is_empty() && !playback_during_scan) || s.current.is_some() {
                    None
                } else {
                    let job = s.queue.pop_front();
                    if let Some(j) = job {
                        s.current = Some(j);
                        s.cancel = false;
                        s.progress = 0.0;
                        s.speed = None;
                        s.eta = None;
                    }
                    job
                }
            };
            let Some(job) = next else {
                WAKE.notified().await;
                continue;
            };
            let result = match job {
                Job::File(id) => prepare_file(id).await,
                Job::Variant(id, index) => prepare_variant(id, index).await,
            };
            let cancelled = STATE.lock().cancel;
            match (&result, cancelled) {
                (Err(_), true) => {
                    STATE.lock().queue.push_front(job);
                    match job {
                        Job::File(id) => mark(
                            id,
                            "queued",
                            &[
                                ("optimized_progress", json!(0)),
                                ("optimized_speed", Value::Null),
                                ("optimized_eta_seconds", Value::Null),
                            ],
                        ),
                        Job::Variant(id, index) => {
                            if let Some(row) = file_row(id) {
                                set_variant(
                                    &row,
                                    index,
                                    "queued",
                                    &[("progress", json!(0)), ("eta_seconds", Value::Null)],
                                );
                            }
                        }
                    }
                }
                (Err(e), false) => {
                    logger::write(
                        "error",
                        "optimizer",
                        "job failed",
                        Some(json!({ "job": format!("{job:?}"), "message": e.to_string() })),
                    );
                    match job {
                        Job::File(id) => mark(
                            id,
                            "failed",
                            &[
                                ("optimized_error", json!(e.to_string())),
                                ("optimized_progress", Value::Null),
                                ("optimized_speed", Value::Null),
                                ("optimized_eta_seconds", Value::Null),
                                ("optimized_at", json!(logger::now_iso())),
                            ],
                        ),
                        Job::Variant(id, index) => {
                            if let Some(row) = file_row(id) {
                                set_variant(
                                    &row,
                                    index,
                                    "failed",
                                    &[
                                        ("error", json!(e.to_string())),
                                        ("progress", Value::Null),
                                        ("eta_seconds", Value::Null),
                                    ],
                                );
                            }
                        }
                    }
                }
                _ => {}
            }
            if result.is_ok() {
                prune_cache(job);
            }
            let mut s = STATE.lock();
            s.current = None;
            s.cancel = false;
        }
    });
}

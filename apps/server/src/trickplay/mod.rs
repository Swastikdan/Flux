//! Cached sprite sheets and WebVTT cues for timeline scrubbing.
//!
//! Each file gets `COLS x ROWS` tiles of `WIDTH x HEIGHT` frames per sheet,
//! one frame every 10 s (15 s past two hours). [`worker`] extracts them in
//! the background while the preparation queue is idle.

mod worker;

use std::fmt::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicI64, Ordering};

use serde_json::{Value, json};
use tokio::sync::{Mutex, Notify};

use crate::db::{self, Row, RowExt};
use crate::{media, paths};

pub use worker::{start, wait_for_idle};

const WIDTH: i64 = 160;
const HEIGHT: i64 = 90;
const COLS: i64 = 10;
const ROWS: i64 = 10;
const SHEET: i64 = COLS * ROWS;

/// Files that can get trickplay: present, probed and with a known mtime.
const ELIGIBLE: &str = "unavailable = 0 AND analysis_status = 'probed' AND mtime > 0";

/// The file id being extracted, or 0.
static ACTIVE: AtomicI64 = AtomicI64::new(0);

/// Wakes the worker when a file is queued.
static WAKE: Notify = Notify::const_new();

/// Held while a file is extracted; a data reset waits on it.
static JOB: Mutex<()> = Mutex::const_new(());

fn interval_for(row: &Row) -> f64 {
    if row
        .f64("duration")
        .is_some_and(|duration| duration > 7200.0)
    {
        15.0
    } else {
        10.0
    }
}

fn mtime(row: &Row) -> i64 {
    row.i64("mtime").unwrap_or_default()
}

fn dir_for(row: &Row) -> PathBuf {
    paths::trickplay_dir().join(format!("{}-{}", row.id(), mtime(row)))
}

fn sprite_name(index: i64) -> String {
    format!("sprite_{index:03}.jpg")
}

fn sprite_url(row: &Row, index: i64) -> String {
    format!(
        "/api/trickplay/{}/{}?v={}",
        row.id(),
        sprite_name(index),
        mtime(row)
    )
}

fn current(row: &Row) -> Option<Row> {
    db::one(
        &db::conn(),
        "SELECT * FROM trickplay WHERE file_id = ? AND source_mtime = ?",
        (row.id(), mtime(row)),
    )
}

fn ready(row: &Row, entry: &Row) -> bool {
    entry.str("status").as_deref() == Some("done")
        && entry.i64("frame_count").is_some_and(|count| count > 0)
        && dir_for(row).join(sprite_name(0)).is_file()
}

/// Trickplay state for the play manifest: sprite URLs once ready.
pub fn view(row: &Row) -> Value {
    let entry = current(row).unwrap_or_default();
    let ready = ready(row, &entry);
    let count = entry.i64("frame_count");
    let sprites: Vec<_> = if ready {
        (0..sheets_for(count.unwrap_or_default()))
            .map(|index| sprite_url(row, index))
            .collect()
    } else {
        Vec::new()
    };
    json!({
        "ready": ready,
        "status": entry.str("status").as_deref().unwrap_or("none"),
        "trackUrl": ready.then(|| format!("/api/trickplay/{}/track.vtt?mtime={}", row.id(), mtime(row))),
        "sprites": sprites,
        "interval": entry.f64("interval").unwrap_or_else(|| interval_for(row)),
        "width": entry.i64("width").unwrap_or(WIDTH),
        "height": entry.i64("height").unwrap_or(HEIGHT),
        "framesPerSheet": SHEET,
        "columns": COLS,
        "rows": ROWS,
        "frameCount": count,
        "error": entry.str("error"),
    })
}

fn sheets_for(count: i64) -> i64 {
    count.saturating_add(SHEET - 1) / SHEET
}

/// Queue extraction unless ready, in progress or recently failed (`force` retries failures).
pub fn enqueue(row: &Row, force: bool) -> bool {
    let conn = db::conn();
    let entry = db::one(
        &conn,
        "SELECT *, updated_at > datetime('now', '-10 minutes') AS recent
         FROM trickplay WHERE file_id = ? AND source_mtime = ?",
        (row.id(), mtime(row)),
    );
    if let Some(entry) = entry {
        let status = entry.str("status");
        if ready(row, &entry)
            || matches!(status.as_deref(), Some("queued" | "running"))
            || (!force && status.as_deref() == Some("failed") && entry.truthy("recent"))
        {
            return false;
        }
    }
    let queued = conn.execute(
        &format!(
            "INSERT INTO trickplay(file_id, source_mtime, status, duration, interval)
             SELECT id, mtime, 'queued', duration, ? FROM media_files WHERE id = ? AND mtime = ? AND {ELIGIBLE}
             ON CONFLICT(file_id) DO UPDATE SET source_mtime=excluded.source_mtime, status='queued',
               duration=excluded.duration, interval=excluded.interval, frame_count=NULL, error=NULL, updated_at=datetime('now')"
        ),
        (interval_for(row), row.id(), mtime(row)),
    ).is_ok_and(|changed| changed > 0);
    if queued {
        WAKE.notify_one();
    }
    queued
}

/// Queue every eligible file; returns how many were queued.
pub fn enqueue_missing(force: bool) -> usize {
    let rows = db::all(
        &db::conn(),
        &format!("SELECT id, mtime, duration FROM media_files WHERE {ELIGIBLE} ORDER BY id"),
        [],
    );
    rows.iter().filter(|row| enqueue(row, force)).count()
}

/// Admin summary of trickplay coverage and the active job.
pub fn status() -> Value {
    let conn = db::conn();
    let count = |sql: &str| {
        db::one(&conn, sql, [])
            .and_then(|row| row.i64("n"))
            .unwrap_or_default()
    };
    let active = ACTIVE.load(Ordering::Relaxed);
    json!({
        "running": active != 0,
        "activeFileId": (active != 0).then_some(active),
        "queued": count("SELECT COUNT(*) AS n FROM trickplay WHERE status IN ('queued','running')"),
        "total": count(&format!("SELECT COUNT(*) AS n FROM media_files WHERE {ELIGIBLE}")),
        "ready": count("SELECT COUNT(*) AS n FROM trickplay t JOIN media_files f ON f.id=t.file_id
                         WHERE t.status='done' AND t.source_mtime=f.mtime AND f.unavailable=0 AND t.frame_count>0"),
        "failed": count("SELECT COUNT(*) AS n FROM trickplay WHERE status='failed'"),
        "ffmpegAvailable": media::ffmpeg().is_some(),
    })
}

fn timestamp(seconds: f64) -> String {
    let ms = (seconds * 1000.0).round() as u64;
    format!(
        "{:02}:{:02}:{:02}.{:03}",
        ms / 3_600_000,
        ms / 60_000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}

fn cues(row: &Row, frames: i64, interval: f64, duration: Option<f64>) -> String {
    let mut track = String::from("WEBVTT\n\n");
    for index in 0..frames {
        let start = index as f64 * interval;
        let end = duration.unwrap_or(f64::INFINITY).min(start + interval);
        if end <= start {
            break;
        }
        let tile = index % SHEET;
        let x = (tile % COLS) * WIDTH;
        let y = (tile / COLS) * HEIGHT;
        let _ = writeln!(
            track,
            "{} --> {}\n{}#xywh={x},{y},{WIDTH},{HEIGHT}\n",
            timestamp(start),
            timestamp(end),
            sprite_url(row, index / SHEET)
        );
    }
    track
}

/// The WebVTT track, or an empty one (queuing extraction) when not ready.
pub async fn track(row: &Row) -> String {
    if let Some(entry) = current(row).filter(|entry| ready(row, entry)) {
        // Caches written by the Bun server have sprites but no on-disk VTT.
        let frames = entry.i64("frame_count").unwrap_or_default();
        let interval = entry
            .f64("interval")
            .filter(|value| *value > 0.0)
            .unwrap_or_else(|| interval_for(row));
        return tokio::fs::read_to_string(dir_for(row).join("track.vtt"))
            .await
            .unwrap_or_else(|_| cues(row, frames, interval, entry.f64("duration")));
    }
    enqueue(row, false);
    "WEBVTT\n\n".into()
}

/// Accepts only `sprite_NNN.jpg`-style names, so requests cannot escape the cache folder.
pub fn valid_filename(filename: &str) -> bool {
    let Some((stem, ext)) = filename.rsplit_once('.') else {
        return false;
    };
    let digits = stem.strip_prefix("sprite_").unwrap_or(stem);
    matches!(ext, "jpg" | "jpeg")
        && !digits.is_empty()
        && digits.bytes().all(|byte| byte.is_ascii_digit())
}

/// One sprite sheet's bytes; also serves the older `NNNNN.jpg` layout.
pub async fn sprite(row: &Row, filename: &str) -> Option<Vec<u8>> {
    let entry = current(row)?;
    if entry.str("status").as_deref() != Some("done") || !valid_filename(filename) {
        return None;
    }
    let dir = dir_for(row);
    let mut path = dir.join(filename);
    if let Some(stem) = filename.strip_suffix(".jpg")
        && let Ok(index) = stem.parse::<u32>()
        && !path.is_file()
    {
        path = dir.join(format!("{index:05}.jpg"));
    }
    let meta = tokio::fs::symlink_metadata(&path).await.ok()?;
    if !meta.is_file() || meta.len() == 0 {
        return None;
    }
    tokio::fs::read(path).await.ok()
}

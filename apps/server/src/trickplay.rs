//! Cached sprite sheets and WebVTT cues for timeline scrubbing.

use std::fmt::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Duration;

use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use tokio::process::Command;
use tokio::sync::{Mutex, Notify};
use tokio_util::sync::CancellationToken;

use crate::db::{self, Row, RowExt};
use crate::{logger, media, optimize, paths};

const WIDTH: i64 = 160;
const HEIGHT: i64 = 90;
const COLS: i64 = 10;
const ROWS: i64 = 10;
const SHEET: i64 = COLS * ROWS;
const ELIGIBLE: &str = "unavailable = 0 AND analysis_status = 'probed' AND mtime > 0";
static ACTIVE: AtomicI64 = AtomicI64::new(0);
static WAKE: Notify = Notify::const_new();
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

pub fn enqueue_missing(force: bool) -> usize {
    let rows = db::all(
        &db::conn(),
        &format!("SELECT id, mtime, duration FROM media_files WHERE {ELIGIBLE} ORDER BY id"),
        [],
    );
    rows.iter().filter(|row| enqueue(row, force)).count()
}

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

pub async fn wait_for_idle() -> tokio::sync::MutexGuard<'static, ()> {
    JOB.lock().await
}

pub fn start(shutdown: CancellationToken) -> tokio::task::JoinHandle<()> {
    db::exec(
        &db::conn(),
        "UPDATE trickplay SET status='none', error=NULL WHERE status IN ('queued','running')",
        [],
    );
    tokio::spawn(async move {
        while !shutdown.is_cancelled() {
            tokio::select! {
                _ = shutdown.cancelled() => return,
                _ = WAKE.notified() => {}
            }
            // Give playback a chance to buffer before starting an idle worker.
            tokio::select! {
                _ = shutdown.cancelled() => return,
                _ = tokio::time::sleep(Duration::from_secs(4)) => {}
            }
            while !shutdown.is_cancelled() {
                let guard = JOB.lock().await;
                let Some(row) = next() else { break };
                if !optimize::try_pause_for_trickplay() {
                    drop(guard);
                    tokio::select! {
                        _ = shutdown.cancelled() => return,
                        _ = tokio::time::sleep(Duration::from_secs(1)) => {}
                    }
                    continue;
                }
                process(&row, &shutdown).await;
                optimize::resume("trickplay");
            }
        }
    })
}

fn next() -> Option<Row> {
    let conn = db::conn();
    db::exec(&conn, "UPDATE trickplay SET status='none' WHERE status='queued' AND NOT EXISTS (
        SELECT 1 FROM media_files f WHERE f.id=trickplay.file_id AND f.mtime=trickplay.source_mtime AND f.unavailable=0)", []);
    db::one(
        &conn,
        "SELECT f.*, t.interval AS trick_interval FROM trickplay t
        JOIN media_files f ON f.id=t.file_id WHERE t.status='queued'
        ORDER BY t.updated_at,t.file_id LIMIT 1",
        [],
    )
}

fn mark(row: &Row, status: &str, frames: Option<i64>, error: Option<&str>) {
    db::exec(
        &db::conn(),
        "UPDATE trickplay SET status=?, frame_count=?, error=?, updated_at=datetime('now')
        WHERE file_id=? AND source_mtime=?",
        (status, frames, error, row.id(), mtime(row)),
    );
}

async fn process(row: &Row, shutdown: &CancellationToken) {
    let dir = dir_for(row);
    mark(row, "running", None, None);
    ACTIVE.store(row.id(), Ordering::Relaxed);
    let result = tokio::select! {
        result = extract(row, &dir) => Some(result),
        _ = shutdown.cancelled() => None,
        _ = wait_for_urgent_job() => None,
    };
    match result {
        Some(Ok(frames)) => mark(row, "done", Some(frames), None),
        Some(Err(error)) => {
            let message: String = error.to_string().chars().take(400).collect();
            mark(row, "failed", None, Some(&message));
            logger::write(
                "warn",
                "media",
                "trickplay extraction failed",
                Some(json!({ "fileId": row.id(), "message": message })),
            );
        }
        None => {
            let _ = tokio::fs::remove_dir_all(&dir).await;
            if !shutdown.is_cancelled() {
                mark(row, "queued", None, None);
            }
        }
    }
    ACTIVE.store(0, Ordering::Relaxed);
}

async fn wait_for_urgent_job() {
    loop {
        tokio::time::sleep(Duration::from_millis(250)).await;
        if optimize::trickplay_should_yield() {
            return;
        }
    }
}

async fn extract(row: &Row, dir: &Path) -> Result<i64> {
    let ffmpeg = media::ffmpeg().context("FFmpeg is not available on this machine")?;
    let source = row.str("path").context("Source file is missing")?;
    if !tokio::fs::metadata(&source)
        .await
        .is_ok_and(|meta| meta.is_file())
    {
        bail!("Source file is missing");
    }
    let _ = tokio::fs::remove_dir_all(dir).await;
    tokio::fs::create_dir_all(dir).await?;
    let interval = row
        .f64("trick_interval")
        .filter(|value| *value > 0.0)
        .unwrap_or_else(|| interval_for(row));
    let filter = format!(
        "fps=1/{interval},scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=decrease,pad={WIDTH}:{HEIGHT}:(ow-iw)/2:(oh-ih)/2,tile={COLS}x{ROWS}"
    );
    let output = Command::new(ffmpeg)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-y",
            "-threads",
            "1",
            "-filter_threads",
            "1",
            "-skip_frame",
            "nokey",
            "-i",
        ])
        .arg(source)
        .args([
            "-map",
            "0:v:0",
            "-an",
            "-sn",
            "-dn",
            "-vf",
            &filter,
            "-threads",
            "1",
            "-q:v",
            "5",
            "-start_number",
            "0",
        ])
        .arg(dir.join("sprite_%03d.jpg"))
        .stdout(std::process::Stdio::null())
        .kill_on_drop(true)
        .output()
        .await?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        bail!(
            "ffmpeg exited {}: {}",
            output.status,
            stderr.trim().chars().take(300).collect::<String>()
        );
    }
    let mut sheets = 0;
    while dir.join(sprite_name(sheets)).is_file() {
        sheets += 1;
    }
    if sheets == 0 {
        bail!("FFmpeg produced no frames");
    }
    let duration = row.f64("duration").filter(|value| *value > 0.0);
    let frames = duration
        .map(|duration| (duration / interval).ceil() as i64)
        .unwrap_or(sheets * SHEET)
        .min(sheets * SHEET);
    tokio::fs::write(dir.join("track.vtt"), cues(row, frames, interval, duration)).await?;
    let prefix = format!("{}-", row.id());
    let mut dirs = tokio::fs::read_dir(paths::trickplay_dir()).await?;
    while let Some(entry) = dirs.next_entry().await? {
        if entry.path() != dir && entry.file_name().to_string_lossy().starts_with(&prefix) {
            let _ = tokio::fs::remove_dir_all(entry.path()).await;
        }
    }
    Ok(frames)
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

pub fn valid_filename(filename: &str) -> bool {
    let Some((stem, ext)) = filename.rsplit_once('.') else {
        return false;
    };
    let digits = stem.strip_prefix("sprite_").unwrap_or(stem);
    matches!(ext, "jpg" | "jpeg")
        && !digits.is_empty()
        && digits.bytes().all(|byte| byte.is_ascii_digit())
}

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

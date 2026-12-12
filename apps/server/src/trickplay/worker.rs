//! The background extractor: one file at a time, yielding to playback
//! preparation and stopping on shutdown.

use std::path::Path;
use std::sync::atomic::Ordering;
use std::time::Duration;

use anyhow::{Context, Result, bail};
use serde_json::json;
use tokio::process::Command;
use tokio_util::sync::CancellationToken;

use super::{
    ACTIVE, COLS, HEIGHT, JOB, ROWS, SHEET, WAKE, WIDTH, cues, dir_for, interval_for, mtime,
    sprite_name,
};
use crate::db::{self, Row, RowExt};
use crate::{logger, media, optimize, paths};

/// Waits for the current extraction and blocks new ones while held.
pub async fn wait_for_idle() -> tokio::sync::MutexGuard<'static, ()> {
    JOB.lock().await
}

/// The worker loop; started once at boot, stops on `shutdown`.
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

//! Preparing one file or one audio variant: validation, disk-space checks,
//! the encode itself and the database bookkeeping around it.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use super::encode::{Encode, convert};
use super::queue::{STATE, file_row, mark, set_variant};
use super::{audio_tracks, decide, output_path, usable_path, variant_plan};
use crate::db::{self, RowExt};
use crate::scan::mtime_ms;
use crate::{logger, paths, subtitles, trash};

pub(super) async fn prepare_file(file_id: i64) -> anyhow::Result<()> {
    let Some(row) = file_row(file_id) else {
        return Ok(());
    };
    if row.truthy("unavailable") {
        mark(
            file_id,
            "skipped",
            &[("optimized_error", json!("Source file is unavailable"))],
        );
        return Ok(());
    }
    let source = PathBuf::from(row.str("path").unwrap_or_default());
    let Ok(meta) = std::fs::metadata(&source) else {
        mark(
            file_id,
            "failed",
            &[
                ("optimized_error", json!("Source file is missing")),
                ("optimized_progress", Value::Null),
                ("optimized_at", json!(logger::now_iso())),
            ],
        );
        return Ok(());
    };
    if Some(meta.len() as i64) != row.i64("size") || Some(mtime_ms(&meta)) != row.i64("mtime") {
        mark(
            file_id,
            "none",
            &[
                ("optimized_error", Value::Null),
                ("optimized_progress", Value::Null),
            ],
        );
        return Ok(());
    }
    if let Some(existing) = usable_path(&row) {
        mark(
            file_id,
            "done",
            &[
                ("optimized_path", json!(existing.to_string_lossy())),
                ("optimized_progress", json!(1)),
                ("optimized_error", Value::Null),
            ],
        );
        return Ok(());
    }
    let plan = match decide(&row) {
        Ok(p) => p,
        Err(reason) => {
            mark(
                file_id,
                "skipped",
                &[
                    ("optimized_path", Value::Null),
                    ("optimized_size", Value::Null),
                    ("optimized_progress", Value::Null),
                    ("optimized_mtime", json!(row.i64("mtime"))),
                    ("optimized_at", json!(logger::now_iso())),
                    ("optimized_error", json!(reason)),
                ],
            );
            return Ok(());
        }
    };
    let output = output_path(&row, "");
    let needed = (meta.len() as f64 * if plan.mode == "remux" { 1.05 } else { 1.6 }) as u64
        + 256 * 1024 * 1024;
    if trash::free_bytes(output.parent().unwrap_or(Path::new("/")))
        .is_some_and(|free| free < needed)
    {
        mark(
            file_id,
            "failed",
            &[
                (
                    "optimized_error",
                    json!("Not enough free disk space to prepare this file"),
                ),
                ("optimized_progress", Value::Null),
                ("optimized_at", json!(logger::now_iso())),
            ],
        );
        return Ok(());
    }
    let previous = row.str("optimized_path").map(PathBuf::from);
    logger::write(
        "info",
        "optimizer",
        "preparing file",
        Some(
            json!({ "fileId": file_id, "mode": plan.mode, "videoCopy": plan.video_copy, "audioCopy": plan.audio_copy }),
        ),
    );
    mark(
        file_id,
        "running",
        &[
            ("optimized_mode", json!(plan.mode)),
            ("optimized_progress", json!(0)),
            ("optimized_error", Value::Null),
            ("optimized_speed", Value::Null),
            ("optimized_eta_seconds", Value::Null),
            ("optimized_started_at", json!(logger::now_iso())),
        ],
    );
    let encode = Encode {
        source: &source,
        output: &output,
        plan: &plan,
        audio_index: None,
        duration: row.f64("duration"),
        source_size: meta.len(),
    };
    let mut last = Instant::now() - Duration::from_secs(2);
    let size = convert(&encode, |progress, speed, eta| {
        {
            let mut s = STATE.lock();
            s.progress = progress;
            s.speed = speed;
            s.eta = eta;
        }
        if last.elapsed() >= Duration::from_millis(900) {
            last = Instant::now();
            db::exec(&db::conn(), "UPDATE media_files SET optimized_progress = ?, optimized_speed = ?, optimized_eta_seconds = ? WHERE id = ?", rusqlite::params![progress, speed, eta, file_id]);
        }
    })
    .await
    .inspect_err(|_| {
        let _ = std::fs::remove_file(&output);
    })?;
    if let Some(prev) = previous.filter(|p| *p != output && p.starts_with(paths::optimized_dir())) {
        trash::remove_prepared(&prev);
    }
    mark(
        file_id,
        "done",
        &[
            ("optimized_path", json!(output.to_string_lossy())),
            ("optimized_mode", json!(plan.mode)),
            ("optimized_size", json!(size)),
            ("optimized_mtime", json!(row.i64("mtime"))),
            ("optimized_progress", json!(1)),
            ("optimized_speed", Value::Null),
            ("optimized_eta_seconds", Value::Null),
            ("optimized_started_at", Value::Null),
            ("optimized_at", json!(logger::now_iso())),
            ("optimized_error", Value::Null),
        ],
    );
    if row.str("subtitles_json").is_some_and(|s| s != "[]") {
        tokio::spawn(async move { subtitles::cache_embedded(&row).await });
    }
    Ok(())
}

pub(super) async fn prepare_variant(file_id: i64, index: i64) -> anyhow::Result<()> {
    let Some(row) = file_row(file_id) else {
        return Ok(());
    };
    let source = PathBuf::from(row.str("path").unwrap_or_default());
    let meta = std::fs::metadata(&source).map_err(|_| anyhow::anyhow!("Source file is missing"))?;
    anyhow::ensure!(
        audio_tracks(&row).get(index as usize).is_some(),
        "That audio track no longer exists"
    );
    let plan = variant_plan(&row, index);
    let output = output_path(&row, &format!("-a{index}"));
    let previous = db::one(
        &db::conn(),
        "SELECT path FROM media_audio_variants WHERE file_id = ? AND audio_index = ?",
        (file_id, index),
    )
    .and_then(|r| r.str("path"));
    set_variant(
        &row,
        index,
        "running",
        &[
            ("progress", json!(0)),
            ("eta_seconds", Value::Null),
            ("error", Value::Null),
            ("path", Value::Null),
            ("size", Value::Null),
        ],
    );
    let encode = Encode {
        source: &source,
        output: &output,
        plan: &plan,
        audio_index: Some(index),
        duration: row.f64("duration"),
        source_size: meta.len(),
    };
    let mut last = Instant::now() - Duration::from_secs(2);
    let size = convert(&encode, |progress, _speed, eta| {
        if last.elapsed() >= Duration::from_millis(900) {
            last = Instant::now();
            db::exec(&db::conn(), "UPDATE media_audio_variants SET progress = ?, eta_seconds = ?, updated_at = datetime('now') WHERE file_id = ? AND audio_index = ?", rusqlite::params![progress, eta, file_id, index]);
        }
    })
    .await
    .inspect_err(|_| {
        let _ = std::fs::remove_file(&output);
    })?;
    if let Some(prev) = previous
        .map(PathBuf::from)
        .filter(|p| *p != output && p.starts_with(paths::optimized_dir()))
    {
        trash::remove_prepared(&prev);
    }
    set_variant(
        &row,
        index,
        "done",
        &[
            ("progress", json!(1)),
            ("eta_seconds", Value::Null),
            ("path", json!(output.to_string_lossy())),
            ("size", json!(size)),
            ("error", Value::Null),
        ],
    );
    Ok(())
}

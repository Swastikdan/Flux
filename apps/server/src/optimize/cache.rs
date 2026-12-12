//! The prepared-copy cache: size-capped eviction and clearing.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use super::queue::{Job, QUEUE_WRITES};
use crate::db::{self, RowExt};
use crate::{config, paths, trash};

/// Every prepared copy (primary and audio variants) with its size and age.
pub(super) const CACHE_ENTRIES: &str = "
    SELECT id AS file_id, 0 AS audio_index, optimized_path AS path, optimized_size AS size, optimized_at AS updated_at
    FROM media_files WHERE optimized_status = 'done' AND optimized_path IS NOT NULL
    UNION ALL
    SELECT file_id, audio_index, path, size, updated_at
    FROM media_audio_variants WHERE status = 'done' AND path IS NOT NULL";

/// Evict older central copies, keeping active titles and the just-prepared output available.
pub(super) fn prune_cache(prepared: Job) {
    let _writes = QUEUE_WRITES.lock();
    let cap = config::get().optimize_max_cache_gb as u64 * 1024 * 1024 * 1024;
    let cache_dir = paths::optimized_dir();
    let conn = db::conn();
    let rows = db::all(
        &conn,
        &format!(
            "SELECT * FROM ({CACHE_ENTRIES}) ORDER BY datetime(updated_at), file_id, audio_index"
        ),
        [],
    );
    let entries: Vec<_> = rows
        .iter()
        .filter_map(|row| {
            let path = PathBuf::from(row.str("path")?);
            path.starts_with(&cache_dir).then_some((row, path))
        })
        .collect();
    let mut total: u64 = entries
        .iter()
        .map(|(row, _)| row.i64("size").unwrap_or(0) as u64)
        .sum();
    if total <= cap {
        return;
    }
    let active: HashSet<_> = db::all(
        &conn,
        "SELECT DISTINCT file_id FROM playback_sessions WHERE status IN ('playing', 'paused')
         AND updated_at > datetime('now', '-3 minutes')",
        [],
    )
    .iter()
    .filter_map(|row| row.i64("file_id"))
    .collect();
    for (row, path) in entries {
        if total <= cap {
            break;
        }
        let Some(file_id) = row.i64("file_id") else {
            continue;
        };
        let audio = row.i64("audio_index").unwrap_or(0);
        let job = if audio == 0 {
            Job::File(file_id)
        } else {
            Job::Variant(file_id, audio)
        };
        if job == prepared || active.contains(&file_id) {
            continue;
        }
        if !trash::remove_prepared(&path) && path.exists() {
            continue;
        }
        total = total.saturating_sub(row.i64("size").unwrap_or(0) as u64);
        match job {
            Job::File(id) => {
                db::exec(
                    &conn,
                    "UPDATE media_files SET optimized_status = 'none', optimized_path = NULL,
                    optimized_size = NULL, optimized_progress = NULL, optimized_speed = NULL,
                    optimized_eta_seconds = NULL, optimized_error = NULL WHERE id = ?",
                    [id],
                );
            }
            Job::Variant(id, index) => {
                db::exec(
                    &conn,
                    "DELETE FROM media_audio_variants WHERE file_id = ? AND audio_index = ?",
                    (id, index),
                );
            }
        }
    }
}

/// Delete every prepared copy; originals are untouched.
pub fn clear_cache() -> usize {
    let conn = db::conn();
    let mut removed = 0;
    for r in db::all(
        &conn,
        "SELECT optimized_path AS p FROM media_files WHERE optimized_path IS NOT NULL UNION ALL SELECT path AS p FROM media_audio_variants WHERE path IS NOT NULL",
        [],
    ) {
        if r.str("p")
            .is_some_and(|p| trash::remove_prepared(Path::new(&p)))
        {
            removed += 1;
        }
    }
    for e in std::fs::read_dir(paths::optimized_dir())
        .into_iter()
        .flatten()
        .flatten()
    {
        let n = e.file_name().to_string_lossy().into_owned();
        if (n.ends_with(".mp4") || n.ends_with(".part")) && std::fs::remove_file(e.path()).is_ok() {
            removed += 1;
        }
    }
    db::exec(
        &conn,
        "UPDATE media_files SET optimized_status = 'none', optimized_path = NULL, optimized_size = NULL, optimized_progress = NULL, optimized_error = NULL, optimized_speed = NULL, optimized_eta_seconds = NULL, optimized_started_at = NULL, optimized_mtime = NULL",
        [],
    );
    db::exec(&conn, "DELETE FROM media_audio_variants", []);
    removed
}

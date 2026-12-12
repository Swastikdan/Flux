//! JSON views of preparation state for the play manifest and admin status.

use serde_json::{Value, json};

use super::cache::CACHE_ENTRIES;
use super::queue::{Job, STATE};
use super::variant_plan;
use crate::db::{self, Row, RowExt};
use crate::paths;

fn queue_position(file_id: i64) -> Option<usize> {
    let s = STATE.lock();
    if s.current == Some(Job::File(file_id)) {
        return Some(0);
    }
    s.queue
        .iter()
        .position(|j| *j == Job::File(file_id))
        .map(|i| i + 1)
}

/// Preparation state of a file's primary copy.
pub fn view(row: &Row) -> Value {
    let status = row.str("optimized_status").unwrap_or_else(|| "none".into());
    json!({
        "status": status,
        "mode": row.str("optimized_mode"),
        "progress": row.f64("optimized_progress"),
        "size": row.i64("optimized_size"),
        "error": row.str("optimized_error"),
        "speed": row.f64("optimized_speed"),
        "etaSeconds": row.f64("optimized_eta_seconds"),
        "queuePosition": if status == "queued" { queue_position(row.id()).map(|p| json!(p)).unwrap_or(Value::Null) } else { Value::Null },
    })
}

/// Preparation state of one audio variant, in the same shape as [`view`].
pub fn variant_view(row: &Row, index: i64) -> Value {
    let v = db::one(
        &db::conn(),
        "SELECT * FROM media_audio_variants WHERE file_id = ? AND audio_index = ?",
        (row.id(), index),
    );
    json!({
        "audioIndex": index,
        "status": v.as_ref().and_then(|v| v.str("status")).unwrap_or_else(|| "none".into()),
        "mode": variant_plan(row, index).mode,
        "progress": v.as_ref().and_then(|v| v.f64("progress")),
        "size": v.as_ref().and_then(|v| v.i64("size")),
        "error": v.as_ref().and_then(|v| v.str("error")),
        "speed": Value::Null,
        "etaSeconds": v.as_ref().and_then(|v| v.f64("eta_seconds")),
        "queuePosition": Value::Null,
    })
}

/// Queue state, per-status counts and cache size; `include_files` lists prepared files.
pub fn status(include_files: bool) -> Value {
    let (running, paused, manual, queued, current) = {
        let s = STATE.lock();
        let current = match s.current {
            Some(Job::File(id)) => {
                json!({ "fileId": id, "progress": s.progress, "speed": s.speed, "etaSeconds": s.eta })
            }
            _ => Value::Null,
        };
        (
            s.current.is_some(),
            !s.pause.is_empty(),
            s.pause.contains("manual"),
            s.queue.len(),
            current,
        )
    };
    let conn = db::conn();
    let mut counts = serde_json::Map::new();
    for k in ["none", "queued", "running", "done", "failed", "skipped"] {
        counts.insert(k.into(), json!(0));
    }
    for r in db::all(
        &conn,
        "SELECT optimized_status AS status, COUNT(*) AS n FROM media_files GROUP BY optimized_status",
        [],
    ) {
        counts.insert(
            r.str("status").unwrap_or_else(|| "none".into()),
            json!(r.i64("n").unwrap_or(0)),
        );
    }
    let replaced = db::one(&conn, "SELECT COUNT(*) AS n FROM media_files WHERE optimized_status = 'skipped' AND optimized_error LIKE 'Original replaced with the prepared MP4%'", []).and_then(|r| r.i64("n")).unwrap_or(0);
    let skipped = counts.get("skipped").and_then(Value::as_i64).unwrap_or(0);
    counts.insert("replaced".into(), json!(replaced));
    counts.insert("skipped".into(), json!((skipped - replaced).max(0)));
    let cache = db::one(
        &conn,
        &format!("SELECT SUM(size) AS bytes FROM ({CACHE_ENTRIES})"),
        [],
    )
    .and_then(|r| r.i64("bytes"))
    .unwrap_or(0);
    let mut out = json!({
        "enabled": true, "running": running, "paused": paused, "manuallyPaused": manual, "queued": queued, "current": current,
        "counts": counts, "cacheBytes": cache, "cacheDir": paths::optimized_dir(), "storage": "data",
    });
    if include_files {
        out["files"] = json!(db::all(
            &conn,
            "SELECT f.id, f.path, f.size, f.optimized_path, f.optimized_size, f.optimized_mtime, COALESCE(i.name, f.path) AS title
             FROM media_files f LEFT JOIN items i ON i.id = f.item_id WHERE f.optimized_status = 'done' ORDER BY f.id ASC",
            [],
        )
        .iter()
        .map(|r| json!({ "id": r.id(), "path": r.str("path"), "optimizedPath": r.str("optimized_path"), "size": r.i64("size"), "optimizedSize": r.i64("optimized_size").unwrap_or(0), "mtime": r.i64("optimized_mtime"), "title": r.str("title") }))
        .collect::<Vec<_>>());
    }
    out
}

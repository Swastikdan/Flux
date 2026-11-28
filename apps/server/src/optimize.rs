//! Preparation (remux/transcode) state. The background job runner is ported
//! separately; this module reads and reports the state stored per file.

use std::path::PathBuf;

use serde_json::{Value, json};

use crate::db::{self, Row, RowExt};
use crate::{config, paths};

pub fn view(row: &Row) -> Value {
    json!({
        "status": row.str("optimized_status").unwrap_or_else(|| "none".into()),
        "mode": row.str("optimized_mode"),
        "progress": row.f64("optimized_progress"),
        "size": row.i64("optimized_size"),
        "error": row.str("optimized_error"),
        "speed": row.f64("optimized_speed"),
        "etaSeconds": row.f64("optimized_eta_seconds"),
        "queuePosition": Value::Null,
    })
}

/// The prepared fast-start copy, when it is complete and still on disk.
pub fn usable_path(row: &Row) -> Option<PathBuf> {
    if row.str("optimized_status").as_deref() != Some("done") {
        return None;
    }
    let path = PathBuf::from(row.str("optimized_path")?);
    path.is_file().then_some(path)
}

pub fn status(include_files: bool) -> Value {
    let conn = db::conn();
    let mut counts = serde_json::Map::new();
    for k in ["none", "queued", "running", "done", "failed", "skipped"] {
        counts.insert(k.into(), json!(0));
    }
    for r in db::all(&conn, "SELECT optimized_status AS status, COUNT(*) AS n FROM media_files GROUP BY optimized_status", []) {
        counts.insert(r.str("status").unwrap_or_else(|| "none".into()), json!(r.i64("n").unwrap_or(0)));
    }
    let replaced = db::one(&conn, "SELECT COUNT(*) AS n FROM media_files WHERE optimized_status = 'skipped' AND optimized_error LIKE 'Original replaced with the prepared MP4%'", [])
        .and_then(|r| r.i64("n"))
        .unwrap_or(0);
    let skipped = counts.get("skipped").and_then(Value::as_i64).unwrap_or(0);
    counts.insert("replaced".into(), json!(replaced));
    counts.insert("skipped".into(), json!((skipped - replaced).max(0)));
    let cache = db::one(&conn, "SELECT SUM(optimized_size) AS bytes FROM media_files WHERE optimized_status = 'done'", []).and_then(|r| r.i64("bytes")).unwrap_or(0);
    let mut out = json!({
        "enabled": true,
        "running": false,
        "paused": false,
        "manuallyPaused": false,
        "queued": 0,
        "current": Value::Null,
        "counts": counts,
        "cacheBytes": cache,
        "cacheDir": paths::optimized_dir(),
        "storage": config::get().optimize_storage,
    });
    if include_files {
        let files: Vec<Value> = db::all(
            &conn,
            "SELECT f.id, f.path, f.size, f.optimized_path, f.optimized_size, f.optimized_mtime, COALESCE(i.name, f.path) AS title
             FROM media_files f LEFT JOIN items i ON i.id = f.item_id WHERE f.optimized_status = 'done' ORDER BY f.id ASC",
            [],
        )
        .iter()
        .map(|r| {
            json!({
                "id": r.id(), "path": r.str("path"), "optimizedPath": r.str("optimized_path"), "size": r.i64("size"),
                "optimizedSize": r.i64("optimized_size").unwrap_or(0), "mtime": r.i64("optimized_mtime"), "title": r.str("title"),
            })
        })
        .collect();
        out["files"] = json!(files);
    }
    out
}

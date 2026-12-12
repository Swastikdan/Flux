//! Playback API: play manifests, live conversion, byte-range streaming,
//! trickplay, skip markers and downloads.

mod context;
mod live;
mod play;
mod stream;

use std::path::PathBuf;

use axum::Router;
use axum::routing::{get, post};
use rusqlite::Connection;

use crate::db::{self, Row, RowExt};
use crate::{episodes, optimize, scan};

pub fn routes() -> Router {
    Router::new()
        .route("/api/play/{file_id}", get(play::play))
        .route("/api/playability/{file_id}", get(play::playability))
        .route("/api/skip-segments/{file_id}", get(play::skip_markers))
        .route(
            "/api/skip-segments/{file_id}/behavior",
            post(play::report_skip_behavior),
        )
        .route(
            "/api/trickplay/{file_id}/track.vtt",
            get(play::trickplay_track),
        )
        .route(
            "/api/trickplay/{file_id}/{filename}",
            get(play::trickplay_sprite),
        )
        .route("/api/stream/{file_id}", get(stream::stream))
        .route(
            "/api/stream/{file_id}/original",
            get(stream::original).head(stream::original),
        )
        .route("/api/stream/{file_id}/remux", get(live::live_conversion))
        .route(
            "/api/stream/{file_id}/transcode",
            get(live::live_conversion),
        )
        .route("/api/download/{file_id}/info", get(stream::download_info))
        .route("/api/download/{file_id}", get(stream::download))
}

/// A file id, or an item id resolving to its newest available file.
fn get_file(conn: &Connection, id: i64) -> Option<Row> {
    db::one(conn, "SELECT * FROM media_files WHERE id = ?", [id])
        .or_else(|| db::one(conn, "SELECT * FROM media_files WHERE item_id = ? AND unavailable = 0 ORDER BY id DESC LIMIT 1", [id]))
        .or_else(|| episodes::file_for_episode(conn, id))
}

/// The file when it still exists on disk; otherwise marks it unavailable.
fn openable(id: i64) -> Option<Row> {
    let conn = db::conn();
    let row = get_file(&conn, id)?;
    if PathBuf::from(row.str("path").unwrap_or_default()).is_file() {
        return Some(row);
    }
    db::exec(
        &conn,
        "UPDATE media_files SET unavailable = 1 WHERE id = ?",
        [row.id()],
    );
    None
}

/// Probe on demand when a file was never analyzed.
async fn ensure_probed(row: Row) -> Row {
    if row.str("video_codec").is_some() {
        return row;
    }
    let path = PathBuf::from(row.str("path").unwrap_or_default());
    if !path.is_file() {
        return row;
    }
    if let Ok(facts) = crate::media::probe(&path, std::time::Duration::from_secs(20)).await {
        scan::store_probe(row.id(), &facts);
        let conn = db::conn();
        return get_file(&conn, row.id()).unwrap_or(row);
    }
    row
}

/// The live-conversion plan for the primary track or one audio variant.
fn conversion_plan(row: &Row, audio_index: i64) -> Result<optimize::Plan, String> {
    let primary = optimize::decide(row)?;
    Ok(if audio_index > 0 {
        optimize::variant_plan(row, audio_index)
    } else {
        primary
    })
}

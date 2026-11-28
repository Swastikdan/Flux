//! Small viewer endpoints: playback diagnostics, subtitle track listing and
//! skip markers (reported as off until the marker service is ported).

use axum::extract::Path;
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde_json::{Value, json};

use crate::db;
use crate::http::{api_error, ok};

const MAX_EVENTS: usize = 200;
static EVENTS: Lazy<Mutex<Vec<Value>>> = Lazy::new(Default::default);

pub fn routes() -> Router {
    Router::new()
        .route("/api/diagnostics/playback", get(recent).post(record))
        .route("/api/subtitles/{file_id}", get(subtitle_tracks))
        .route("/api/skip-segments/{file_id}", get(skip_segments))
}

async fn record(Json(body): Json<Value>) -> Response {
    let kind = body["kind"].as_str().unwrap_or("");
    if !["startup", "rebuffer", "error"].contains(&kind) {
        return api_error("Invalid request.", 422);
    }
    let clamp = |v: &Value, max: f64| v.as_f64().map(|n| n.clamp(0.0, max));
    let event = json!({
        "kind": kind,
        "path": body["path"].as_str().filter(|p| ["direct", "hls", "remux", "transcode"].contains(p)),
        "durationMs": clamp(&body["durationMs"], 600_000.0),
        "mediaErrorCode": clamp(&body["mediaErrorCode"], 10.0),
        "at": crate::logger::now_iso(),
    });
    let mut events = EVENTS.lock();
    events.push(event);
    let excess = events.len().saturating_sub(MAX_EVENTS);
    events.drain(..excess);
    ok(json!({ "ok": true }))
}

async fn recent() -> Response {
    let events: Vec<Value> = EVENTS.lock().iter().rev().cloned().collect();
    ok(json!({ "events": events }))
}

async fn subtitle_tracks(Path(file_id): Path<i64>) -> Response {
    let row = db::one(&db::conn(), "SELECT * FROM media_files WHERE id = ?", [file_id]);
    let tracks = row.map(|r| crate::subtitles::tracks(&r)).unwrap_or_default();
    ok(json!({ "tracks": tracks }))
}

async fn skip_segments(Path(_file_id): Path<i64>) -> Response {
    ok(json!({ "enabled": false, "intro": null, "recap": null, "outro": null }))
}

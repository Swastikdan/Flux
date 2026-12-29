//! `/api/subtitles/*`: track listing, WebVTT delivery and OpenSubtitles
//! search/download.

use axum::extract::{Path, Query};
use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use sha1::{Digest, Sha1};

use crate::db::{self, Row, RowExt};
use crate::endpoints;
use crate::http::{api_error, ok};
use crate::{subtitles, tmdb};

pub fn routes() -> Router {
    Router::new()
        .route("/api/subtitles/{file_id}", get(list))
        .route("/api/subtitles/{file_id}/search", get(search))
        .route("/api/subtitles/{file_id}/download", post(download))
        .route("/api/subtitles/{file_id}/{track}", get(track))
}

fn file(id: i64) -> Option<Row> {
    let conn = db::read();
    db::one(&conn, "SELECT * FROM media_files WHERE id = ?", [id])
}

fn vtt(body: Vec<u8>) -> Response {
    (
        [
            (header::CONTENT_TYPE, "text/vtt; charset=utf-8"),
            (header::CACHE_CONTROL, "public, max-age=86400"),
        ],
        body,
    )
        .into_response()
}

async fn list(Path(file_id): Path<i64>) -> Response {
    let tracks = file(file_id)
        .map(|r| subtitles::tracks(&r))
        .unwrap_or_default();
    ok(json!({ "tracks": tracks }))
}

async fn track(Path((file_id, track)): Path<(i64, String)>) -> Response {
    let Some(row) = file(file_id) else {
        return api_error("File unavailable", 404);
    };
    let track = urlencoding::decode(&track)
        .map(|t| t.into_owned())
        .unwrap_or(track);
    let track = track
        .strip_suffix(".vtt")
        .or_else(|| track.strip_suffix(".VTT"))
        .unwrap_or(&track)
        .to_string();
    if track.starts_with("downloaded-") {
        let Some(path) = subtitles::downloaded_path(&row, &track) else {
            return api_error("Subtitle not found", 404);
        };
        return match tokio::fs::read(&path).await {
            Ok(b) => vtt(b),
            Err(_) => api_error("Subtitle not found", 404),
        };
    }
    if let Some(index) = track.strip_prefix("embedded-") {
        let Ok(index) = index.parse::<usize>() else {
            return api_error("Bad track", 400);
        };
        let Some(path) = subtitles::embedded_track(&row, index).await else {
            return api_error("Track is empty", 404);
        };
        return match tokio::fs::read(&path).await {
            Ok(b) => vtt(b),
            Err(_) => api_error("Track is empty", 404),
        };
    }
    // Sidecars are matched against the discovered list, never a client path.
    let label = track
        .strip_prefix("sidecar-")
        .unwrap_or(&track)
        .to_lowercase();
    let Some(found) = subtitles::sidecars(&row)
        .into_iter()
        .find(|s| s.label == label)
    else {
        return api_error("No subtitle file with that name", 404);
    };
    let Ok(bytes) = tokio::fs::read(&found.path).await else {
        return api_error("No subtitle file with that name", 404);
    };
    if found.ext == "vtt" {
        vtt(bytes)
    } else {
        vtt(subtitles::srt_to_vtt(&String::from_utf8_lossy(&bytes)).into_bytes())
    }
}

#[derive(Deserialize)]
struct SearchQuery {
    language: Option<String>,
}

async fn search(Path(file_id): Path<i64>, Query(q): Query<SearchQuery>) -> Response {
    let (item, series) = {
        let conn = db::read();
        let Some(item_id) = db::one(
            &conn,
            "SELECT item_id FROM media_files WHERE id = ?",
            [file_id],
        )
        .and_then(|r| r.i64("item_id")) else {
            return api_error("Identify this title before searching subtitles.", 409);
        };
        let Some(item) = db::one(&conn, "SELECT * FROM items WHERE id = ?", [item_id]) else {
            return api_error("Title not found.", 404);
        };
        let series = if item.str("kind").as_deref() == Some("episode") {
            item.i64("parent_id")
                .and_then(|p| db::one(&conn, "SELECT * FROM items WHERE id = ?", [p]))
        } else {
            None
        };
        (item, series)
    };
    let identity = series.as_ref().unwrap_or(&item);
    let kind = if series.is_some() { "tv" } else { "movie" };
    let Some(tmdb_id) = identity.i64("tmdb_id") else {
        return api_error("This title has no TMDB identity yet.", 409);
    };
    let imdb = tmdb::external_imdb_id(kind, tmdb_id)
        .await
        .ok()
        .flatten()
        .filter(|i| i.starts_with("tt") && i[2..].chars().all(|c| c.is_ascii_digit()));
    let Some(imdb) = imdb else {
        return api_error("No IMDb match was found for this title.", 409);
    };
    let lookup = match &series {
        Some(_) => match (item.i64("season_number"), item.i64("episode_number")) {
            (Some(s), Some(e)) => format!("{imdb}:{s}:{e}"),
            _ => return api_error("Identify the season and episode first.", 409),
        },
        None => imdb,
    };
    let url = format!(
        "{}/{}/{lookup}.json",
        endpoints::opensubtitles_base(),
        if series.is_some() { "series" } else { "movie" }
    );
    let body: Value = match endpoints::client()
        .get(&url)
        .timeout(endpoints::SUBTITLE_TIMEOUT)
        .header("accept", "application/json")
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r.json().await.unwrap_or_default(),
        Ok(_) => return api_error("OpenSubtitles is unavailable.", 502),
        Err(_) => return api_error("Couldn't reach OpenSubtitles.", 502),
    };
    let results = match flux_media_core::subtitle::parse_results(
        &body,
        q.language.as_deref(),
        flux_media_core::subtitle::DEFAULT_LIMIT,
    ) {
        Ok(results) => results,
        Err(error) => return api_error(&error, 502),
    };
    ok(json!({ "results": results }))
}

#[derive(Deserialize)]
struct DownloadBody {
    url: String,
    language: Option<String>,
    name: String,
}

async fn download(Path(file_id): Path<i64>, Json(body): Json<DownloadBody>) -> Response {
    let Some(row) = file(file_id) else {
        return api_error("File unavailable", 404);
    };
    if !flux_media_core::subtitle::url_ok(&body.url)
        || body.name.len() > 300
        || body.language.as_ref().is_some_and(|l| l.len() > 20)
    {
        return api_error("Invalid subtitle URL.", 400);
    }
    let text = match endpoints::client()
        .get(&body.url)
        .timeout(endpoints::SUBTITLE_TIMEOUT)
        .send()
        .await
    {
        Ok(mut r)
            if r.status().is_success()
                && flux_media_core::subtitle::url_ok(r.url().as_str())
                && r.content_length().unwrap_or(0) <= endpoints::SUBTITLE_MAX_BYTES as u64 =>
        {
            let mut buf = Vec::new();
            while let Ok(Some(chunk)) = r.chunk().await {
                if buf.len().saturating_add(chunk.len()) > endpoints::SUBTITLE_MAX_BYTES {
                    return api_error("Subtitle is too large.", 413);
                }
                buf.extend_from_slice(&chunk);
            }
            match String::from_utf8(buf) {
                Ok(t) => t,
                Err(_) => return api_error("Could not download this subtitle.", 502),
            }
        }
        Ok(r) if r.content_length().unwrap_or(0) > endpoints::SUBTITLE_MAX_BYTES as u64 => {
            return api_error("Subtitle is too large.", 413);
        }
        _ => return api_error("Could not download this subtitle.", 502),
    };
    let vtt = subtitles::srt_to_vtt(&text);
    if !vtt.contains("-->") {
        return api_error("This subtitle has no readable cues.", 422);
    }
    let hash = hex::encode(Sha1::digest(body.url.as_bytes()))[..12].to_string();
    let track = format!("downloaded-{hash}");
    let path = subtitles::cache_dir().join(format!("{file_id}-{hash}.vtt"));
    let _ = tokio::fs::create_dir_all(subtitles::cache_dir()).await;
    if tokio::fs::write(&path, &vtt).await.is_err() {
        return api_error("Could not save this subtitle.", 500);
    }
    let title = if body.name.trim().is_empty() {
        "Downloaded subtitle".to_string()
    } else {
        body.name.trim().to_string()
    };
    db::exec(
        &db::conn(),
        "INSERT INTO downloaded_subtitles (file_id, track, language, title, path) VALUES (?,?,?,?,?)
         ON CONFLICT(file_id,track) DO UPDATE SET language=excluded.language, title=excluded.title, path=excluded.path, created_at=datetime('now')",
        rusqlite::params![row.id(), track, body.language, title, path.to_string_lossy()],
    );
    ok(
        json!({ "track": { "track": track, "kind": "downloaded", "language": body.language, "title": title, "isDefault": false } }),
    )
}

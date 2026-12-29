//! `/api/images/:id` and people photos, served from the local artwork cache
//! with a small TMDB preview or a placeholder while originals download.

use std::path::{Path as FsPath, PathBuf};
use std::time::Duration;

use axum::Router;
use axum::extract::{Path, Query};
use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use serde::Deserialize;
use serde_json::json;

use crate::artwork;
use crate::db::{self, RowExt};
use crate::http::{Ctx, admin_required, api_error, ok};

pub fn routes() -> Router {
    Router::new()
        .route("/api/images/{id}", get(image))
        .route("/api/people/{id}/photo", get(person_photo))
        .route(
            "/api/admin/artwork/storage",
            get(|ctx: Ctx| async move {
                if ctx.is_admin() {
                    ok(artwork::storage_stats())
                } else {
                    admin_required()
                }
            }),
        )
        .route("/api/admin/artwork/cache-all", post(cache_all))
}

const IMMUTABLE: &str = "public, max-age=31536000, immutable";

async fn file_response(path: &FsPath, cache: &str) -> Response {
    match tokio::fs::read(path).await {
        Ok(bytes) => (
            [
                (header::CONTENT_TYPE, artwork::mime_for(path).to_string()),
                (header::CACHE_CONTROL, cache.to_string()),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => api_error("Not found", 404),
    }
}

/// `None` = original size.
fn parse_width(raw: Option<&str>, fallback: Option<u32>) -> Option<u32> {
    match raw.map(|r| r.trim().to_lowercase()) {
        None => fallback,
        Some(r) if r == "original" => None,
        Some(r) => r
            .parse::<f64>()
            .ok()
            .filter(|v| *v > 0.0)
            .map(|v| (v.round() as u32).clamp(32, 3840))
            .or(fallback),
    }
}

fn placeholder(kind: &str, width: Option<u32>) -> Response {
    let size = width.unwrap_or(if kind == "backdrop" { 1600 } else { 500 });
    let landscape = kind == "backdrop" || kind == "thumb";
    let height = (size as f64 * if landscape { 0.5625 } else { 1.5 }).round() as u32;
    let svg = format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{height}" viewBox="0 0 {size} {height}"><rect width="100%" height="100%" fill="#16181d"/></svg>"##
    );
    (
        [
            (header::CONTENT_TYPE, "image/svg+xml"),
            (header::CACHE_CONTROL, "public, max-age=60"),
        ],
        svg,
    )
        .into_response()
}

async fn fetch_preview(url: &str, cache: &str) -> Option<Response> {
    const MAX_PREVIEW_BYTES: usize = 8 * 1024 * 1024;
    let mut res = crate::endpoints::client()
        .get(url)
        .timeout(Duration::from_millis(2500))
        .send()
        .await
        .ok()
        .filter(|r| r.status().is_success())?;
    let ct = res
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/jpeg")
        .to_string();
    if !ct.to_ascii_lowercase().starts_with("image/") {
        return None;
    }
    if res.content_length().unwrap_or(0) > MAX_PREVIEW_BYTES as u64 {
        return None;
    }
    let mut body = Vec::new();
    while let Some(chunk) = res.chunk().await.ok()? {
        if body.len().saturating_add(chunk.len()) > MAX_PREVIEW_BYTES {
            return None;
        }
        body.extend_from_slice(&chunk);
    }
    if body.is_empty() {
        return None;
    }
    Some(
        (
            [
                (header::CONTENT_TYPE, ct),
                (header::CACHE_CONTROL, cache.to_string()),
            ],
            body,
        )
            .into_response(),
    )
}

async fn serve_cached(meta: &artwork::Meta, width: Option<u32>) -> Response {
    match width {
        Some(w) if w < meta.width => {
            file_response(
                &artwork::derivative(&meta.original_path, w, None).await,
                IMMUTABLE,
            )
            .await
        }
        _ => file_response(&meta.original_path, IMMUTABLE).await,
    }
}

#[derive(Deserialize)]
struct ImageQuery {
    w: Option<String>,
    preview: Option<String>,
}

async fn image(Path(id): Path<i64>, Query(q): Query<ImageQuery>) -> Response {
    let row = {
        let conn = db::conn();
        db::one(
            &conn,
            "SELECT id, kind, source, url FROM artwork WHERE id = ?",
            [id],
        )
    };
    let Some(row) = row else {
        return api_error("Not found", 404);
    };
    let kind = row.str("kind").unwrap_or_default();
    let url = row.str("url").unwrap_or_default();
    let preview = matches!(q.preview.as_deref(), Some("1") | Some("true"));
    let width = parse_width(
        q.w.as_deref(),
        if preview {
            Some(if kind == "backdrop" { 1600 } else { 500 })
        } else {
            None
        },
    );

    if row.str("source").as_deref() == Some("local") {
        let path = PathBuf::from(&url);
        let Ok(meta) = std::fs::metadata(&path) else {
            return api_error("Not found", 404);
        };
        if !meta.is_file() {
            return api_error("Not found", 404);
        }
        return match width {
            None => file_response(&path, "public, max-age=86400").await,
            Some(w) => {
                let mtime = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis().to_string());
                file_response(
                    &artwork::derivative(&path, w, mtime.as_deref()).await,
                    "public, max-age=86400",
                )
                .await
            }
        };
    }
    if let Some(meta) = artwork::cached(&url) {
        return serve_cached(&meta, width).await;
    }
    if preview {
        return fetch_preview(&artwork::preview_url(&url, &kind), "public, max-age=86400")
            .await
            .unwrap_or_else(|| placeholder(&kind, width));
    }
    if let Some(meta) = artwork::cache_original(&url).await {
        return serve_cached(&meta, width).await;
    }
    fetch_preview(&artwork::preview_url(&url, &kind), "public, max-age=300")
        .await
        .unwrap_or_else(|| placeholder(&kind, width))
}

#[derive(Deserialize)]
struct PhotoQuery {
    w: Option<String>,
}

async fn person_photo(Path(id): Path<i64>, Query(q): Query<PhotoQuery>) -> Response {
    let person = {
        let conn = db::conn();
        db::one(
            &conn,
            "SELECT id, name, profile_path FROM people WHERE id = ?",
            [id],
        )
    };
    let Some(person) = person else {
        return api_error("Not found", 404);
    };
    let Some(profile) = person.str("profile_path") else {
        return api_error("Not found", 404);
    };
    let width =
        q.w.and_then(|w| w.parse::<u32>().ok())
            .filter(|w| *w > 50 && *w <= 1000)
            .unwrap_or(300);
    if let Some(meta) = artwork::cache_original(&profile).await {
        return file_response(
            &artwork::derivative(&meta.original_path, width, None).await,
            IMMUTABLE,
        )
        .await;
    }
    let initial = person
        .str("name")
        .and_then(|n| n.chars().next())
        .unwrap_or('?')
        .to_uppercase()
        .to_string();
    let initial = initial.replace('&', "&amp;").replace('<', "&lt;");
    let h = (width as f64 * 1.5).round() as u32;
    let svg = format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{h}" viewBox="0 0 {width} {h}"><rect width="100%" height="100%" fill="#1a1c22"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#505462" font-family="system-ui, -apple-system, sans-serif" font-size="{}" font-weight="600">{initial}</text></svg>"##,
        (width as f64 * 0.35).round()
    );
    (
        [
            (header::CONTENT_TYPE, "image/svg+xml"),
            (header::CACHE_CONTROL, "public, max-age=300"),
        ],
        svg,
    )
        .into_response()
}

async fn cache_all(ctx: Ctx) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    tokio::spawn(artwork::cache_missing());
    ok(json!({ "ok": true, "status": "started" }))
}

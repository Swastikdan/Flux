//! `/api/images/:id` and people photos, served from the local artwork cache
//! with a small TMDB preview or a placeholder while originals download.

use std::collections::HashMap;
use std::path::{Path as FsPath, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::{Path, Query};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::json;

use crate::artwork;
use crate::db::{self, RowExt};
use crate::http::{Ctx, admin_required, api_error, not_modified, ok};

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

// Access rules decide who sees a title, so only the viewer's own device may
// keep its artwork, never a shared proxy.
const IMMUTABLE: &str = "private, max-age=31536000, immutable";
const DAY: &str = "private, max-age=86400";

/// An image file ready to send.
struct Picture {
    bytes: Bytes,
    mime: &'static str,
    etag: String,
    cache: &'static str,
}

impl Picture {
    async fn read(path: &FsPath, cache: &'static str) -> Option<Self> {
        let bytes = tokio::fs::read(path).await.ok()?;
        let modified = tokio::fs::metadata(path)
            .await
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_millis());
        Some(Picture {
            etag: format!("\"{:x}-{modified:x}\"", bytes.len()),
            bytes: bytes.into(),
            mime: artwork::mime_for(path),
            cache,
        })
    }

    fn respond(&self, headers: &HeaderMap) -> Response {
        let response = Response::builder()
            .header(header::ETAG, &self.etag)
            .header(header::CACHE_CONTROL, self.cache);
        if not_modified(headers, &self.etag) {
            return response
                .status(StatusCode::NOT_MODIFIED)
                .body(Body::empty())
                .unwrap();
        }
        response
            .header(header::CONTENT_TYPE, self.mime)
            .body(Body::from(self.bytes.clone()))
            .unwrap()
    }
}

async fn file_response(headers: &HeaderMap, path: &FsPath, cache: &'static str) -> Response {
    match Picture::read(path, cache).await {
        Some(picture) => picture.respond(headers),
        None => api_error("Not found", 404),
    }
}

/// Recently served cached artwork, so a grid costs no SQLite or disk work.
/// Entries stop being used when the library changes.
#[derive(Default)]
struct Hot {
    pictures: HashMap<(i64, Option<u32>), (db::Versions, Arc<Picture>)>,
    bytes: usize,
}

static HOT: Lazy<Mutex<Hot>> = Lazy::new(Default::default);
const HOT_BYTES: usize = 32 * 1024 * 1024;
const HOT_PICTURE: usize = 1024 * 1024;

impl Hot {
    fn get(key: (i64, Option<u32>), versions: &db::Versions) -> Option<Arc<Picture>> {
        let hot = HOT.lock();
        let (built, picture) = hot.pictures.get(&key)?;
        db::same(built, versions, &[db::Area::Library]).then(|| picture.clone())
    }

    fn put(key: (i64, Option<u32>), versions: db::Versions, picture: Arc<Picture>) {
        let size = picture.bytes.len();
        if size > HOT_PICTURE {
            return;
        }
        let mut hot = HOT.lock();
        if hot.bytes + size > HOT_BYTES {
            hot.pictures.clear();
            hot.bytes = 0;
        }
        hot.bytes += size;
        if let Some((_, old)) = hot.pictures.insert(key, (versions, picture)) {
            hot.bytes -= old.bytes.len();
        }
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
            (header::CACHE_CONTROL, "private, max-age=60"),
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

async fn cached_picture(meta: &artwork::Meta, width: Option<u32>) -> Option<Picture> {
    match width {
        Some(w) if w < meta.width => {
            let path = artwork::derivative(&meta.original_path, w, None).await;
            Picture::read(&path, IMMUTABLE).await
        }
        _ => Picture::read(&meta.original_path, IMMUTABLE).await,
    }
}

#[derive(Deserialize)]
struct ImageQuery {
    w: Option<String>,
    preview: Option<String>,
}

async fn image(Path(id): Path<i64>, Query(q): Query<ImageQuery>, headers: HeaderMap) -> Response {
    let preview = matches!(q.preview.as_deref(), Some("1") | Some("true"));
    let hot = (id, parse_width(q.w.as_deref(), None));
    let versions = db::versions();
    if !preview && let Some(picture) = Hot::get(hot, &versions) {
        return picture.respond(&headers);
    }
    let row = {
        let conn = db::read();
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
            None => file_response(&headers, &path, DAY).await,
            Some(w) => {
                let mtime = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_millis())
                    .to_string();
                let path = artwork::derivative(&path, w, Some(&mtime)).await;
                file_response(&headers, &path, DAY).await
            }
        };
    }
    let stored = match artwork::cached(&url) {
        Some(meta) => Some(meta),
        None if preview => {
            return fetch_preview(&artwork::preview_url(&url, &kind), DAY)
                .await
                .unwrap_or_else(|| placeholder(&kind, width));
        }
        None => {
            // Answer with TMDB's own small copy and store the original after.
            if let Some(small) = width.and_then(|w| artwork::sized_url(&url, w))
                && let Some(response) = fetch_preview(&small, DAY).await
            {
                artwork::prepare_later(url, kind);
                return response;
            }
            artwork::cache_original(&url).await
        }
    };
    if let Some(meta) = stored {
        let Some(picture) = cached_picture(&meta, width).await.map(Arc::new) else {
            return api_error("Not found", 404);
        };
        if !preview {
            Hot::put(hot, versions, picture.clone());
        }
        return picture.respond(&headers);
    }
    fetch_preview(&artwork::preview_url(&url, &kind), "private, max-age=300")
        .await
        .unwrap_or_else(|| placeholder(&kind, width))
}

#[derive(Deserialize)]
struct PhotoQuery {
    w: Option<String>,
}

async fn person_photo(
    Path(id): Path<i64>,
    Query(q): Query<PhotoQuery>,
    headers: HeaderMap,
) -> Response {
    let person = {
        let conn = db::read();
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
        let path = artwork::derivative(&meta.original_path, width, None).await;
        return file_response(&headers, &path, IMMUTABLE).await;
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
            (header::CACHE_CONTROL, "private, max-age=300"),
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

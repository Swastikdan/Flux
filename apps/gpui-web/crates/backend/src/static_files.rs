//! Static asset handler serving the Trunk-built GPUI Web WASM bundle.

use std::path::{Component, Path, PathBuf};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use tokio_util::io::ReaderStream;

use crate::config::Config;

pub async fn serve_static(State(config): State<Config>, req: Request) -> Response {
    let path = req.uri().path();
    if path.starts_with("/api/") {
        return (StatusCode::NOT_FOUND, "API route not found").into_response();
    }

    let dist = &config.web_dist;
    if !dist.join("index.html").is_file() {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            format!(
                "GPUI Web bundle not found in {}.\n\nBuild it first with:\n  cd apps/gpui-web && trunk build --release\n",
                dist.display()
            ),
        )
            .into_response();
    }

    let rel = path.trim_start_matches('/');
    if rel.contains(['\\', ':'])
        || rel.split('/').any(|p| matches!(p, "." | ".."))
        || Path::new(rel)
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    }

    let has_ext = rel.rsplit('/').next().is_some_and(|f| f.contains('.'));
    let (file_path, is_index): (PathBuf, bool) = if rel.is_empty() || !has_ext {
        (dist.join("index.html"), true)
    } else {
        (dist.join(rel), false)
    };

    let Ok(meta) = tokio::fs::metadata(&file_path).await else {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    };
    if !meta.is_file() {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    }

    let Ok(file) = tokio::fs::File::open(&file_path).await else {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    };

    let mime = if is_index {
        "text/html; charset=utf-8".to_string()
    } else if file_path.extension().and_then(|e| e.to_str()) == Some("wasm") {
        "application/wasm".to_string()
    } else {
        mime_guess::from_path(&file_path)
            .first_or_octet_stream()
            .to_string()
    };

    let cache = if is_index {
        "no-cache"
    } else {
        "public, max-age=31536000, immutable"
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_LENGTH, meta.len())
        .header(header::CACHE_CONTROL, cache)
        .header("cross-origin-resource-policy", "same-origin")
        .body(Body::from_stream(ReaderStream::new(file)))
        .unwrap()
}

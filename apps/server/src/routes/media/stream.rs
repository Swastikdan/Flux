//! Byte-range streaming of originals and prepared copies, and downloads.

use std::path::{Path as FsPath, PathBuf};

use axum::body::Body;
use axum::extract::{Path, Query};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

use super::openable;
use crate::db::RowExt;
use crate::http::{Ctx, api_error, ok};
use crate::{optimize, playback};

/// Parse a single `bytes=` range against `size`; `Err` means 416.
fn parse_range(header: &str, size: u64) -> Result<(u64, u64), ()> {
    let spec = header.strip_prefix("bytes=").ok_or(())?;
    let (a, b) = spec.split_once('-').ok_or(())?;
    if a.is_empty() && b.is_empty() || spec.contains(',') {
        return Err(());
    }
    let (start, end) = if a.is_empty() {
        let suffix: u64 = b.parse().map_err(|_| ())?;
        if suffix == 0 || size == 0 {
            return Err(());
        }
        (size.saturating_sub(suffix), size - 1)
    } else {
        let start: u64 = a.parse().map_err(|_| ())?;
        let end = if b.is_empty() {
            size.saturating_sub(1)
        } else {
            b.parse::<u64>()
                .map_err(|_| ())?
                .min(size.saturating_sub(1))
        };
        (start, end)
    };
    if start > end || start >= size {
        return Err(());
    }
    Ok((start, end))
}

/// Serve a file with HTTP Range support, streaming from disk.
pub(super) async fn range_response(
    method: &Method,
    headers: &HeaderMap,
    path: &FsPath,
    mime: &str,
    source: &str,
    ignore_range: bool,
) -> Response {
    let Ok(mut file) = tokio::fs::File::open(path).await else {
        return api_error("File unavailable", 404);
    };
    let size = file.metadata().await.map(|m| m.len()).unwrap_or(0);
    let range = if ignore_range {
        None
    } else {
        headers.get(header::RANGE).and_then(|v| v.to_str().ok())
    };
    let mut builder = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header("x-flux-source", source);
    let (status, start, len) = match range {
        None => (StatusCode::OK, 0, size),
        Some(r) => match parse_range(r, size) {
            Ok((s, e)) => {
                builder = builder
                    .header(header::CONTENT_RANGE, format!("bytes {s}-{e}/{size}"))
                    .header(header::CACHE_CONTROL, "no-store");
                (StatusCode::PARTIAL_CONTENT, s, e - s + 1)
            }
            Err(()) => {
                return Response::builder()
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                    .body(Body::empty())
                    .unwrap();
            }
        },
    };
    builder = builder.status(status).header(header::CONTENT_LENGTH, len);
    if method == Method::HEAD {
        return builder.body(Body::empty()).unwrap();
    }
    if start > 0 && file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
        return api_error("File unavailable", 404);
    }
    let body = Body::from_stream(ReaderStream::with_capacity(file.take(len), 256 * 1024));
    builder.body(body).unwrap()
}

#[derive(Deserialize)]
pub(super) struct StreamQuery {
    audio: Option<i64>,
}

pub(super) async fn stream(
    ctx: Ctx,
    Path(file_id): Path<i64>,
    Query(q): Query<StreamQuery>,
) -> Response {
    let Some(row) = openable(file_id) else {
        return api_error("File unavailable", 404);
    };
    if let Some(index) = q.audio.filter(|a| *a > 0) {
        return match optimize::usable_variant(&row, index) {
            Some(p) => {
                range_response(
                    &ctx.method,
                    &ctx.headers,
                    &p,
                    "video/mp4",
                    "audio-variant",
                    false,
                )
                .await
            }
            None => api_error("This audio track is still being prepared.", 409),
        };
    }
    let prepared = optimize::usable_path(&row);
    if prepared.is_none() && !playback::is_streamable_container(row.str("container").as_deref()) {
        return api_error("This file must finish preparation before playback.", 409);
    }
    let mime = if prepared.is_some()
        || row.str("container").map(|c| c.to_lowercase()).as_deref() != Some("webm")
    {
        "video/mp4"
    } else {
        "video/webm"
    };
    let (path, source) = match prepared {
        Some(p) => (p, "optimized"),
        None => (
            PathBuf::from(row.str("path").unwrap_or_default()),
            "original",
        ),
    };
    range_response(&ctx.method, &ctx.headers, &path, mime, source, false).await
}

pub(super) async fn original(ctx: Ctx, Path(file_id): Path<i64>) -> Response {
    let Some(row) = openable(file_id) else {
        return api_error("File unavailable", 404);
    };
    let path = PathBuf::from(row.str("path").unwrap_or_default());
    range_response(
        &ctx.method,
        &ctx.headers,
        &path,
        playback::mime_for_container(row.str("container").as_deref()),
        "original",
        false,
    )
    .await
}

pub(super) async fn download_info(Path(file_id): Path<i64>) -> Response {
    let Some(row) = openable(file_id) else {
        return api_error("File unavailable", 404);
    };
    let path = PathBuf::from(row.str("path").unwrap_or_default());
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    ok(
        json!({ "fileId": row.id(), "filename": name, "size": row.i64("size"), "container": row.str("container") }),
    )
}

pub(super) async fn download(ctx: Ctx, Path(file_id): Path<i64>) -> Response {
    let Some(row) = openable(file_id) else {
        return api_error("File unavailable", 404);
    };
    let path = PathBuf::from(row.str("path").unwrap_or_default());
    let name: String = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "video".into());
    let ascii: String = name
        .chars()
        .map(|c| {
            if c.is_ascii() && c != '"' && c != '\\' {
                c
            } else {
                '_'
            }
        })
        .collect();
    // A stale If-Range validator restarts from byte zero instead of resuming.
    let ignore = ctx.header("if-range").is_some();
    let mut resp = range_response(
        &ctx.method,
        &ctx.headers,
        &path,
        playback::mime_for_container(row.str("container").as_deref()),
        "original",
        ignore,
    )
    .await;
    if let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{ascii}\"")) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, v);
    }
    resp.into_response()
}

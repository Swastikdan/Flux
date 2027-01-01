//! Byte-range streaming of originals and prepared copies, and downloads.

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path as FsPath, PathBuf};

use axum::body::{Body, Bytes};
use axum::extract::{Path, Query};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use futures_util::{StreamExt, stream};
use serde::Deserialize;
use serde_json::json;
use tokio::io::AsyncReadExt;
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

/// Names one version of a file, so a paused download resumes only when the
/// file is unchanged.
fn etag(file: &std::fs::Metadata) -> String {
    let modified = file
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos());
    format!("\"{:x}-{modified:x}\"", file.len())
}

const CHUNK: usize = 256 * 1024;

/// Serve a file with HTTP Range support, streaming from disk.
async fn range_response(ctx: &Ctx, path: PathBuf, mime: &str, source: &'static str) -> Response {
    let (method, headers, mime) = (ctx.method.clone(), ctx.headers.clone(), mime.to_string());
    // Opening and the first read share one trip to the blocking threads; most
    // ranges a player asks for are complete after it.
    tokio::task::spawn_blocking(move || start_range(&method, &headers, &path, &mime, source))
        .await
        .unwrap_or_else(|_| api_error("File unavailable", 404))
}

fn start_range(
    method: &Method,
    headers: &HeaderMap,
    path: &FsPath,
    mime: &str,
    source: &str,
) -> Response {
    let Ok(mut file) = std::fs::File::open(path) else {
        return api_error("File unavailable", 404);
    };
    let Ok(metadata) = file.metadata() else {
        return api_error("File unavailable", 404);
    };
    let size = metadata.len();
    let etag = etag(&metadata);
    // A stale If-Range validator restarts from byte zero instead of resuming.
    let current = headers
        .get(header::IF_RANGE)
        .is_none_or(|v| v.as_bytes() == etag.as_bytes());
    let range = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .filter(|_| current);
    let mut builder = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ETAG, etag)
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
    let mut first = Vec::with_capacity(len.min(CHUNK as u64) as usize);
    if file.seek(SeekFrom::Start(start)).is_err()
        || (&mut file)
            .take(CHUNK as u64)
            .take(len)
            .read_to_end(&mut first)
            .is_err()
    {
        return api_error("File unavailable", 404);
    }
    let left = len - first.len() as u64;
    if left == 0 {
        return builder.body(Body::from(first)).unwrap();
    }
    let rest = tokio::fs::File::from_std(file).take(left);
    let first = stream::once(async { Ok::<Bytes, std::io::Error>(first.into()) });
    let body = Body::from_stream(first.chain(ReaderStream::with_capacity(rest, CHUNK)));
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
            Some(p) => range_response(&ctx, p, "video/mp4", "audio-variant").await,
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
    range_response(&ctx, path, mime, source).await
}

pub(super) async fn original(ctx: Ctx, Path(file_id): Path<i64>) -> Response {
    let Some(row) = openable(file_id) else {
        return api_error("File unavailable", 404);
    };
    let path = PathBuf::from(row.str("path").unwrap_or_default());
    range_response(
        &ctx,
        path,
        playback::mime_for_container(row.str("container").as_deref()),
        "original",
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
    let mut resp = range_response(
        &ctx,
        path,
        playback::mime_for_container(row.str("container").as_deref()),
        "original",
    )
    .await;
    if let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{ascii}\"")) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, v);
    }
    resp.into_response()
}

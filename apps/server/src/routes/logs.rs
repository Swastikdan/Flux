//! Local owner access to JSON-lines logs, live updates, and crash reports.

use std::convert::Infallible;
use std::io::SeekFrom;

use axum::Router;
use axum::extract::{Path, Query};
use axum::http::header;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use futures_util::{StreamExt, stream};
use serde::Deserialize;
use serde_json::{Value, json};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_stream::wrappers::BroadcastStream;

use crate::http::{Ctx, api_error, ok, require_local_owner};
use crate::{crash, logger};

const TAIL_BYTES: u64 = 2 * 1024 * 1024;
const MAX_LINES: usize = 500;

pub fn routes() -> Router {
    Router::new()
        .route("/api/logs", get(logs))
        .route("/api/logs/stream", get(tail))
        .route("/api/crashes", get(crashes))
        .route("/api/crashes/{id}", get(report))
}

async fn read_logs() -> std::io::Result<Vec<String>> {
    let mut file = tokio::fs::File::open(logger::path()).await?;
    let length = file.metadata().await?.len();
    let start = length.saturating_sub(TAIL_BYTES);
    file.seek(SeekFrom::Start(start)).await?;
    let mut bytes = Vec::new();
    file.take(length - start).read_to_end(&mut bytes).await?;
    let mut lines = String::from_utf8_lossy(&bytes)
        .lines()
        .map(String::from)
        .collect::<Vec<_>>();
    if start > 0 && !lines.is_empty() {
        lines.remove(0);
    }
    Ok(lines)
}

#[derive(Deserialize)]
struct Filters {
    level: Option<String>,
    component: Option<String>,
    search: Option<String>,
    limit: Option<usize>,
    before: Option<String>,
}

fn parse_timestamp(raw: &str) -> Option<OffsetDateTime> {
    OffsetDateTime::parse(raw, &Rfc3339).ok().or_else(|| {
        let ms = raw.parse::<i64>().ok()?;
        OffsetDateTime::from_unix_timestamp_nanos(i128::from(ms) * 1_000_000).ok()
    })
}

async fn logs(ctx: Ctx, Query(filters): Query<Filters>) -> Response {
    if let Err(denied) = require_local_owner(&ctx) {
        return denied;
    }
    let before = filters.before.as_deref().map(parse_timestamp);
    if before == Some(None) {
        return api_error("Invalid log timestamp.", 400);
    }
    let before = before.flatten();
    let search = filters.search.map(|text| text.to_lowercase());
    let limit = filters.limit.unwrap_or(MAX_LINES).min(MAX_LINES);
    let mut lines: Vec<_> = read_logs()
        .await
        .unwrap_or_else(|_| logger::recent(MAX_LINES))
        .into_iter()
        .rev()
        .filter(|line| {
            let Ok(entry) = serde_json::from_str::<Value>(line) else {
                return false;
            };
            filters
                .level
                .as_deref()
                .is_none_or(|level| entry["level"] == level)
                && filters
                    .component
                    .as_deref()
                    .is_none_or(|component| entry["component"] == component)
                && before.is_none_or(|cutoff| {
                    entry["ts"]
                        .as_str()
                        .and_then(parse_timestamp)
                        .is_some_and(|ts| ts < cutoff)
                })
                && search
                    .as_deref()
                    .is_none_or(|needle| line.to_lowercase().contains(needle))
        })
        .take(limit)
        .collect();
    lines.reverse();
    ok(json!({ "lines": lines }))
}

async fn tail(ctx: Ctx) -> Response {
    if let Err(denied) = require_local_owner(&ctx) {
        return denied;
    }
    let (history, receiver) = logger::subscribe();
    let backfill = Event::default()
        .event("backfill")
        .data(json!(history).to_string());
    let events = BroadcastStream::new(receiver).filter_map(|line| async move {
        let line = line.ok()?;
        Some(Ok::<_, Infallible>(
            Event::default().data(json!({ "line": line.as_ref() }).to_string()),
        ))
    });
    Sse::new(stream::once(std::future::ready(Ok(backfill))).chain(events))
        .keep_alive(KeepAlive::default())
        .into_response()
}

fn crash_stamp(id: &str) -> Option<&str> {
    let stamp = id.strip_prefix("crash-")?;
    (!stamp.is_empty() && stamp.bytes().all(|byte| byte.is_ascii_digit())).then_some(stamp)
}

async fn crashes(ctx: Ctx) -> Response {
    if let Err(denied) = require_local_owner(&ctx) {
        return denied;
    }
    let mut files = Vec::new();
    if let Ok(mut entries) = tokio::fs::read_dir(crash::dir()).await {
        while let Ok(Some(entry)) = entries.next_entry().await {
            let filename = entry.file_name();
            let Some(id) = filename
                .to_str()
                .and_then(|name| name.strip_suffix(".json"))
            else {
                continue;
            };
            if crash_stamp(id).is_some() {
                files.push(id.to_owned());
            }
        }
    }
    files.sort_unstable_by(|a, b| b.cmp(a));
    let reports: Vec<_> = files
        .iter()
        .map(|id| json!({ "id": id, "ts": crash_stamp(id) }))
        .collect();
    ok(json!({ "crashes": reports }))
}

async fn report(ctx: Ctx, Path(id): Path<String>) -> Response {
    if let Err(denied) = require_local_owner(&ctx) {
        return denied;
    }
    if crash_stamp(&id).is_none() {
        return api_error("Not found", 404);
    }
    let Ok(body) = tokio::fs::read(crash::dir().join(format!("{id}.json"))).await else {
        return api_error("Not found", 404);
    };
    (
        [
            (header::CONTENT_TYPE, "application/json"),
            (
                header::CONTENT_DISPOSITION,
                &format!("attachment; filename=\"{id}.json\""),
            ),
        ],
        body,
    )
        .into_response()
}

//! Axum `/api/*` router: standalone Flux media API with HTTP byte-range streaming
//! and optional streaming reverse proxy to an upstream `apps/server` instance.

use std::io::SeekFrom;
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Path, Query, Request, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use flux_gpui_shared::{
    AddLibraryRequest, AuthMeResponse, AuthUser, FlagsUpdate, LibrariesResponse, LoginRequest,
    LoginResponse, ProgressUpdate, SearchResponse, ServerStatus,
};
use serde::Deserialize;
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

use crate::config::{Config, DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT};
use crate::db::Store;

#[derive(Clone)]
pub struct AppState {
    pub config: Config,
    pub store: Arc<Store>,
    pub http: reqwest::Client,
}

pub fn router(state: AppState) -> Router {
    if state.config.upstream_server.is_some() {
        return Router::new()
            .route("/api/{*rest}", axum::routing::any(proxy_upstream))
            .with_state(state);
    }

    Router::new()
        .route("/api/server/status", get(server_status))
        .route("/api/auth/me", get(auth_me))
        .route("/api/auth/login", post(auth_login))
        .route("/api/auth/logout", post(auth_logout))
        .route("/api/home", get(home))
        .route("/api/items", get(items))
        .route("/api/items/{id}", get(item_detail))
        .route("/api/items/{id}/flags", put(set_flags))
        .route("/api/search", get(search))
        .route("/api/play/{file_id}", get(play))
        .route("/api/stream/{file_id}/original", get(stream_original))
        .route("/api/progress", post(progress))
        .route("/api/libraries", get(list_libraries).post(add_library))
        .route("/api/libraries/{id}", delete(delete_library))
        .route("/api/libraries/scan", post(scan_libraries))
        .with_state(state)
}

fn err_response(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({ "error": message.into() }))).into_response()
}

fn is_authorized(state: &AppState, headers: &HeaderMap) -> bool {
    if state.config.is_loopback() {
        return true;
    }
    headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .is_some_and(|tok| tok == state.store.session_token())
}

async fn server_status(State(state): State<AppState>) -> Response {
    let (item_count, library_count) = state.store.counts().unwrap_or((0, 0));
    Json(ServerStatus {
        version: env!("CARGO_PKG_VERSION").to_string(),
        server_id: Some(state.store.server_id().to_string()),
        setup_complete: true,
        mode: Some("standalone-gpui-web".to_string()),
        item_count,
        library_count,
    })
    .into_response()
}

async fn auth_me(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let authenticated = is_authorized(&state, &headers);
    Json(AuthMeResponse {
        authenticated,
        user: authenticated.then(|| AuthUser {
            id: 1,
            username: "local".to_string(),
            role: "admin".to_string(),
        }),
    })
    .into_response()
}

async fn auth_login(State(state): State<AppState>, Json(body): Json<LoginRequest>) -> Response {
    if !state.config.is_loopback() && body.password.trim() != state.store.session_token() {
        return err_response(
            StatusCode::UNAUTHORIZED,
            "Provide the server session token when exposed beyond localhost.",
        );
    }
    let username = if body.username.trim().is_empty() {
        "local".to_string()
    } else {
        body.username.trim().to_string()
    };
    Json(LoginResponse {
        token: state.store.session_token().to_string(),
        user: Some(AuthUser {
            id: 1,
            username,
            role: "admin".to_string(),
        }),
        server_id: Some(state.store.server_id().to_string()),
    })
    .into_response()
}

async fn auth_logout() -> Response {
    Json(json!({ "ok": true })).into_response()
}

async fn home(State(state): State<AppState>) -> Response {
    match state.store.home() {
        Ok(data) => Json(data).into_response(),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

#[derive(Deserialize)]
struct ItemsQuery {
    kind: Option<String>,
    watchlist: Option<String>,
    favorite: Option<String>,
    offset: Option<usize>,
    limit: Option<usize>,
}

async fn items(State(state): State<AppState>, Query(q): Query<ItemsQuery>) -> Response {
    let wl = matches!(q.watchlist.as_deref(), Some("1" | "true"));
    let fav = matches!(q.favorite.as_deref(), Some("1" | "true"));
    let offset = q.offset.unwrap_or(0);
    let limit = q
        .limit
        .unwrap_or(DEFAULT_PAGE_LIMIT)
        .clamp(1, MAX_PAGE_LIMIT);
    match state.store.items(q.kind.as_deref(), wl, fav, offset, limit) {
        Ok(data) => Json(data).into_response(),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

async fn item_detail(State(state): State<AppState>, Path(id): Path<String>) -> Response {
    match state.store.detail(&id) {
        Ok(Some(detail)) => Json(detail).into_response(),
        Ok(None) => err_response(StatusCode::NOT_FOUND, "Item not found."),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

async fn set_flags(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<FlagsUpdate>,
) -> Response {
    match state.store.update_flags(&id, &body) {
        Ok(true) => Json(json!({ "ok": true })).into_response(),
        Ok(false) => err_response(StatusCode::NOT_FOUND, "Item not found."),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

#[derive(Deserialize)]
struct SearchQuery {
    q: Option<String>,
}

async fn search(State(state): State<AppState>, Query(query): Query<SearchQuery>) -> Response {
    let term = query.q.unwrap_or_default();
    match state.store.search(&term) {
        Ok(items) => Json(SearchResponse { query: term, items }).into_response(),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

async fn play(State(state): State<AppState>, Path(file_id): Path<i64>) -> Response {
    match state.store.play_manifest(file_id) {
        Ok(Some(manifest)) => Json(manifest).into_response(),
        Ok(None) => err_response(StatusCode::NOT_FOUND, "Media file not found."),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

async fn progress(State(state): State<AppState>, Json(body): Json<ProgressUpdate>) -> Response {
    match state.store.update_progress(&body) {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

async fn list_libraries(State(state): State<AppState>) -> Response {
    match state.store.libraries() {
        Ok(libraries) => Json(LibrariesResponse { libraries }).into_response(),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

async fn add_library(
    State(state): State<AppState>,
    Json(body): Json<AddLibraryRequest>,
) -> Response {
    let store = state.store.clone();
    let res = tokio::task::spawn_blocking(move || {
        let library = store.add_library(&body.name, &body.kind, &body.path)?;
        let scan = store.scan_all().ok();
        anyhow::Ok((library, scan))
    })
    .await;

    match res {
        Ok(Ok((library, scan))) => (
            StatusCode::CREATED,
            Json(json!({ "library": library, "scan": scan })),
        )
            .into_response(),
        Ok(Err(err)) => err_response(StatusCode::BAD_REQUEST, err.to_string()),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

async fn delete_library(State(state): State<AppState>, Path(id): Path<i64>) -> Response {
    match state.store.delete_library(id) {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

async fn scan_libraries(State(state): State<AppState>) -> Response {
    let store = state.store.clone();
    match tokio::task::spawn_blocking(move || store.scan_all()).await {
        Ok(Ok(report)) => Json(report).into_response(),
        Ok(Err(err)) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
        Err(err) => err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    }
}

/// Streams a local video file with HTTP Byte-Range (`206 Partial Content`)
/// support without blocking Tokio workers on filesystem metadata calls.
async fn stream_original(
    State(state): State<AppState>,
    Path(file_id): Path<i64>,
    headers: HeaderMap,
) -> Response {
    let path = match state.store.file_path(file_id) {
        Ok(Some(path)) => path,
        Ok(None) => return err_response(StatusCode::NOT_FOUND, "Video file not found."),
        Err(err) => return err_response(StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
    };

    let Ok(meta) = tokio::fs::metadata(&path).await else {
        return err_response(StatusCode::NOT_FOUND, "Video file not found on disk.");
    };
    if !meta.is_file() {
        return err_response(StatusCode::NOT_FOUND, "Video path is not a regular file.");
    }
    let total = meta.len();
    let mime = mime_guess::from_path(&path)
        .first_or_octet_stream()
        .to_string();

    let range_header = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok());

    let (start, end, partial) = match range_header.and_then(|r| parse_byte_range(r, total)) {
        Some((s, e)) => (s, e, true),
        None => (0, total.saturating_sub(1), false),
    };

    let len = if total == 0 { 0 } else { end - start + 1 };
    let Ok(mut file) = tokio::fs::File::open(&path).await else {
        return err_response(StatusCode::INTERNAL_SERVER_ERROR, "Could not open video file.");
    };
    if start > 0 && file.seek(SeekFrom::Start(start)).await.is_err() {
        return err_response(StatusCode::RANGE_NOT_SATISFIABLE, "Invalid byte range.");
    }

    let stream = ReaderStream::new(file.take(len));
    let mut builder = Response::builder()
        .status(if partial {
            StatusCode::PARTIAL_CONTENT
        } else {
            StatusCode::OK
        })
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, len)
        .header("cross-origin-resource-policy", "same-origin");

    if partial {
        builder = builder.header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{end}/{total}"),
        );
    }

    builder.body(Body::from_stream(stream)).unwrap()
}

fn parse_byte_range(header: &str, total: u64) -> Option<(u64, u64)> {
    if total == 0 {
        return None;
    }
    let range = header.strip_prefix("bytes=")?.split(',').next()?.trim();
    let (start_str, end_str) = range.split_once('-')?;
    if start_str.is_empty() {
        let suffix: u64 = end_str.parse().ok()?;
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }
    let start: u64 = start_str.parse().ok()?;
    if start >= total {
        return None;
    }
    let end = if end_str.is_empty() {
        total - 1
    } else {
        end_str.parse::<u64>().ok()?.min(total - 1)
    };
    (start <= end).then_some((start, end))
}

/// Streaming reverse proxy mode: forwards `/api/*` to an existing `apps/server`
/// without buffering request or response bodies in RAM.
async fn proxy_upstream(State(state): State<AppState>, req: Request) -> Response {
    let Some(base) = &state.config.upstream_server else {
        return err_response(StatusCode::BAD_GATEWAY, "Upstream server not configured.");
    };
    let path_and_query = req
        .uri()
        .path_and_query()
        .map(|pq| pq.as_str())
        .unwrap_or(req.uri().path());
    let target = format!("{base}{path_and_query}");

    let method = req.method().clone();
    let mut outbound = state.http.request(method, &target);
    for (name, value) in req.headers() {
        if matches!(
            *name,
            header::CONTENT_TYPE
                | header::CONTENT_LENGTH
                | header::AUTHORIZATION
                | header::COOKIE
                | header::RANGE
                | header::IF_RANGE
                | header::ACCEPT
        ) {
            outbound = outbound.header(name, value);
        }
    }

    outbound = outbound.body(reqwest::Body::wrap_stream(
        req.into_body().into_data_stream(),
    ));

    let upstream = match outbound.send().await {
        Ok(resp) => resp,
        Err(err) => return err_response(StatusCode::BAD_GATEWAY, format!("Upstream error: {err}")),
    };

    let status = upstream.status();
    let mut builder = Response::builder().status(status);
    for (name, value) in upstream.headers() {
        if matches!(
            *name,
            header::CONTENT_TYPE
                | header::CONTENT_LENGTH
                | header::CONTENT_RANGE
                | header::ACCEPT_RANGES
                | header::SET_COOKIE
                | header::CACHE_CONTROL
        ) {
            builder = builder.header(name, value);
        }
    }
    builder = builder.header("cross-origin-resource-policy", "same-origin");
    builder
        .body(Body::from_stream(upstream.bytes_stream()))
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::parse_byte_range;

    #[test]
    fn parses_standard_open_and_suffix_byte_ranges() {
        assert_eq!(parse_byte_range("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_byte_range("bytes=500-", 1000), Some((500, 999)));
        assert_eq!(parse_byte_range("bytes=-250", 1000), Some((750, 999)));
        assert_eq!(parse_byte_range("bytes=1000-1200", 1000), None);
        assert_eq!(parse_byte_range("bytes=0-10", 0), None);
    }
}

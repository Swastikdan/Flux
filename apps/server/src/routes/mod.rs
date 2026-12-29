//! Route assembly, request middleware and the embedded web UI.

pub mod admin;
pub mod auth;
pub mod catalog;
pub mod collections;
pub mod extras;
pub mod images;
pub mod logs;
pub mod matching;
pub mod media;
pub mod subtitles;

use std::path::{Component, Path, PathBuf};

use axum::body::Body;
use axum::extract::Request;
use axum::http::{HeaderValue, Method, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::{Json, Router};
use serde_json::json;
use tokio_util::io::ReaderStream;
use tower_http::cors::{AllowOrigin, CorsLayer};

use crate::access::{self, Denied};
use crate::http::{Ctx, api_error, client_host};
use crate::paths;

pub fn app(ui: bool) -> Router {
    let api = Router::new()
        .merge(auth::routes())
        .merge(admin::routes())
        .merge(catalog::routes())
        .merge(collections::routes())
        .merge(media::routes())
        .merge(extras::routes())
        .merge(logs::routes())
        .merge(images::routes())
        .merge(matching::routes())
        .merge(subtitles::routes())
        .merge(crate::pebbly::routes());
    let fallback = if ui {
        Router::new().fallback(static_ui)
    } else {
        Router::new().fallback(|| async { api_error("Browser UI is disabled.", 404) })
    };
    api.merge(fallback)
        .layer(middleware::from_fn(guards))
        .layer(cors())
        .layer(middleware::from_fn(headers))
}

/// Parsed once: this runs twice per request (CORS predicate + origin guard).
fn allowed_origins() -> &'static [String] {
    static ORIGINS: once_cell::sync::Lazy<Vec<String>> = once_cell::sync::Lazy::new(|| {
        std::env::var("FLUX_ALLOWED_ORIGINS")
            .unwrap_or_default()
            .split(',')
            .map(|v| v.trim().trim_end_matches('/').to_string())
            .filter(|v| v.starts_with("http://") || v.starts_with("https://"))
            .collect()
    });
    &ORIGINS
}

fn origin_allowed(origin: &str, host: Option<&str>) -> bool {
    let origin = origin.trim_end_matches('/');
    if host.is_some_and(|h| origin == format!("http://{h}") || origin == format!("https://{h}")) {
        return true;
    }
    if allowed_origins().iter().any(|o| o == origin)
        || crate::config::public_url().is_some_and(|u| u == origin)
    {
        return true;
    }
    // Vite dev server on this machine (`bun run dev`).
    paths::is_dev()
        && (origin.starts_with("http://localhost:") || origin.starts_with("http://127.0.0.1:"))
}

fn cors() -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(|origin, parts| {
            let host = client_host(&parts.headers, &parts.uri, &parts.extensions);
            origin
                .to_str()
                .is_ok_and(|o| origin_allowed(o, host.as_deref()))
        }))
        .allow_credentials(true)
        .allow_headers([
            header::CONTENT_TYPE,
            header::AUTHORIZATION,
            header::RANGE,
            header::IF_RANGE,
        ])
        .expose_headers([
            header::ACCEPT_RANGES,
            header::CONTENT_RANGE,
            header::CONTENT_LENGTH,
            header::ETAG,
            header::HeaderName::from_static("x-request-id"),
        ])
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::PATCH,
            Method::HEAD,
            Method::OPTIONS,
        ])
}

/// Security headers, request ids and the disallowed-origin check.
async fn headers(req: Request, next: Next) -> Response {
    let api = req.uri().path().starts_with("/api/");
    let origin = req
        .headers()
        .get(header::ORIGIN)
        .and_then(|o| o.to_str().ok())
        .map(String::from);
    let host = client_host(req.headers(), req.uri(), req.extensions());
    let request_id = uuid::Uuid::new_v4().to_string();
    let mut res = match origin {
        Some(o) if !origin_allowed(&o, host.as_deref()) => (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "This browser origin is not allowed." })),
        )
            .into_response(),
        _ => next.run(req).await,
    };
    let h = res.headers_mut();
    h.insert("x-request-id", HeaderValue::from_str(&request_id).unwrap());
    h.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    h.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    // The UI and API are never meant to be framed by another site (clickjacking).
    if !h.contains_key("x-frame-options") {
        h.insert("x-frame-options", HeaderValue::from_static("SAMEORIGIN"));
    }
    h.insert(
        "cross-origin-opener-policy",
        HeaderValue::from_static("same-origin"),
    );
    if api && !h.contains_key(header::CACHE_CONTROL) {
        h.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("private, no-store"),
        );
    }
    res
}

/// HTTPS-for-remote, authentication and the viewer/admin access guard.
async fn guards(req: Request, next: Next) -> Response {
    let (parts, body) = req.into_parts();
    let ctx = Ctx::from_parts(&parts);
    let path = parts.uri.path().to_string();
    let method = parts.method.as_str().to_string();
    if path.starts_with("/api/") && method != "OPTIONS" {
        if path != "/api/server/status"
            && path != "/api/auth/setup"
            && !ctx.https
            && !ctx.is_direct_loopback()
        {
            return (StatusCode::UPGRADE_REQUIRED, Json(json!({ "error": "Use the server’s HTTPS address to sign in or access media.", "code": "HTTPS_REQUIRED" }))).into_response();
        }
        let public = path.starts_with("/api/auth/")
            || matches!(
                path.as_str(),
                "/api/server/status" | "/api/server/status/" | "/api/server/certificate"
            );
        // Token check, user lookup and access rules all hit SQLite: run them
        // together off the async workers, and resolve the user exactly once.
        let token = ctx.token();
        let ip = ctx.remote_ip();
        let lookup = ctx.clone();
        let decision = tokio::task::spawn_blocking(move || {
            let user = if public {
                lookup.user()
            } else {
                let device = token
                    .as_deref()
                    .and_then(|t| crate::auth::verify(t, ip.as_deref()));
                match device {
                    Some(device) => crate::accounts::get(device.user_id),
                    None => return Err(None),
                }
            };
            access::guard(&method, &path, user.as_ref())
                .map(|()| user)
                .map_err(Some)
        })
        .await;
        match decision {
            Ok(Err(None)) => {
                return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Authentication required. Pair this device with your Flux server.", "code": "UNAUTHORIZED" }))).into_response();
            }
            Ok(Err(Some(Denied::SignIn))) => return api_error("Sign in required.", 401),
            Ok(Err(Some(Denied::Admin))) => {
                return api_error("Administrator access required.", 403);
            }
            Ok(Err(Some(Denied::NotFound))) => return api_error("Not found.", 404),
            Ok(Ok(user)) => {
                let mut parts = parts;
                parts.extensions.insert(crate::http::ResolvedUser(user));
                return next.run(Request::from_parts(parts, body)).await;
            }
            Err(_) => return api_error("The server could not verify access to this request.", 500),
        }
    }
    next.run(Request::from_parts(parts, body)).await
}

fn etag_for(meta: &std::fs::Metadata) -> String {
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("W/\"{:x}-{:x}\"", meta.len(), mtime)
}

fn accepts(header_value: Option<&str>, encoding: &str) -> bool {
    header_value.is_some_and(|h| {
        h.split(',').any(|part| {
            let mut it = part.trim().split(';');
            let name = it.next().unwrap_or("").trim();
            let q_zero = it.any(|p| p.trim() == "q=0");
            (name == encoding || name == "*") && !q_zero
        })
    })
}

/// The built single-page app with an `index.html` fallback for client routes.
async fn static_ui(req: Request) -> Response {
    let path = req.uri().path().to_string();
    if path.starts_with("/api/") {
        return api_error("Not found", 404);
    }
    let Some(dist) = paths::web_dir() else {
        return (
            [(header::CONTENT_TYPE, "text/plain")],
            "Flux: the web UI is not built. Run `bun run build:web`.",
        )
            .into_response();
    };
    let rel = path.trim_start_matches('/');
    if rel.contains(['\\', ':'])
        || rel.split('/').any(|part| matches!(part, "." | ".."))
        || Path::new(rel)
            .components()
            .any(|part| !matches!(part, Component::Normal(_)))
    {
        return api_error("Not found", 404);
    }
    let has_ext = rel.rsplit('/').next().is_some_and(|f| f.contains('.'));
    let (file, is_index): (PathBuf, bool) = if rel.is_empty() || !has_ext {
        (dist.join("index.html"), true)
    } else {
        (dist.join(rel), false)
    };
    let Ok(meta) = tokio::fs::metadata(&file).await else {
        return api_error("Not found", 404);
    };
    if !meta.is_file() {
        return api_error("Not found", 404);
    }
    let accept = req
        .headers()
        .get(header::ACCEPT_ENCODING)
        .and_then(|v| v.to_str().ok())
        .map(String::from);
    let mut serve = file.clone();
    let mut serve_meta = meta;
    let mut encoding = None;
    for (enc, ext) in [("br", "br"), ("gzip", "gz")] {
        if !accepts(accept.as_deref(), enc) {
            continue;
        }
        let candidate = PathBuf::from(format!("{}.{ext}", file.display()));
        if let Ok(cand_meta) = tokio::fs::metadata(&candidate).await {
            if cand_meta.is_file() {
                serve = candidate;
                serve_meta = cand_meta;
                encoding = Some(enc);
                break;
            }
        }
    }
    let etag = etag_for(&serve_meta);
    if req
        .headers()
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').any(|t| t.trim() == etag || t.trim() == "*"))
    {
        return Response::builder()
            .status(StatusCode::NOT_MODIFIED)
            .header(header::ETAG, etag)
            .body(Body::empty())
            .unwrap();
    }
    let Ok(stream) = tokio::fs::File::open(&serve).await else {
        return api_error("Not found", 404);
    };
    let mime = if is_index {
        "text/html; charset=utf-8".to_string()
    } else {
        mime_guess::from_path(&file)
            .first_or_octet_stream()
            .to_string()
    };
    let cache = if is_index {
        "no-cache"
    } else if path.starts_with("/assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "public, max-age=3600"
    };
    let mut builder = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_LENGTH, serve_meta.len())
        .header(header::ETAG, etag)
        .header(header::CACHE_CONTROL, cache)
        .header(header::VARY, "Origin, Accept-Encoding");
    if let Some(enc) = encoding {
        builder = builder.header(header::CONTENT_ENCODING, enc);
    }
    builder
        .body(Body::from_stream(ReaderStream::new(stream)))
        .unwrap()
}

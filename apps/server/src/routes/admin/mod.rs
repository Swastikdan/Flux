//! Administration API: server status, settings, libraries, scans (with SSE
//! progress), the server-side folder browser, playback sessions and the
//! background-job controls (trickplay, preparation, metadata).

mod libraries;
mod network;
mod server;

use std::time::Instant;

use axum::Router;
use axum::extract::Path;
use axum::response::Response;
use axum::routing::{get, post};
use once_cell::sync::Lazy;
use serde_json::json;

use crate::http::{Ctx, admin_required, api_error, ok};
use crate::{logger, optimize, sessions};

static STARTED: Lazy<Instant> = Lazy::new(Instant::now);
static STARTED_AT: Lazy<String> = Lazy::new(logger::now_iso);

pub fn routes() -> Router {
    Lazy::force(&STARTED);
    Lazy::force(&STARTED_AT);
    Router::new()
        .route("/api/server/status", get(server::status))
        .route("/api/server/certificate", get(server::certificate))
        .route("/api/server/reachability", post(network::reachability))
        .route("/api/database/reset", post(server::reset_database))
        .route(
            "/api/settings",
            get(server::get_settings).put(server::put_settings),
        )
        .route("/api/local-folders", get(libraries::local_folders))
        .route(
            "/api/libraries",
            get(libraries::list_libraries).post(libraries::create_library),
        )
        .route(
            "/api/libraries/{id}",
            axum::routing::patch(libraries::update_library).delete(libraries::delete_library),
        )
        .route("/api/libraries/{id}/scan", post(libraries::scan_library))
        .route("/api/scans/{id}/events", get(libraries::scan_events))
        .route("/api/admin/sessions", get(list_sessions))
        .route("/api/admin/sessions/{id}/stop", post(stop_session))
        .route(
            "/api/skip-segments/refresh",
            post(|| async { ok(crate::skip_segments::refresh_missing().await) }),
        )
        .route(
            "/api/settings/tmdb/test",
            post(|ctx: Ctx| async move {
                if ctx.is_admin() {
                    ok(crate::tmdb::test_token().await)
                } else {
                    admin_required()
                }
            }),
        )
        .route(
            "/api/tmdb/cache/clear",
            post(|ctx: Ctx| async move {
                if ctx.is_admin() {
                    ok(json!({ "removed": crate::tmdb::clear_cache() }))
                } else {
                    admin_required()
                }
            }),
        )
        .route(
            "/api/metadata/certifications/backfill",
            post(|ctx: Ctx| async move {
                if !ctx.is_admin() {
                    return admin_required();
                }
                tokio::spawn(crate::hydrate::backfill());
                ok(json!({ "checked": 0, "updated": 0, "started": true }))
            }),
        )
        .route(
            "/api/admin/trickplay/status",
            get(|| async { ok(crate::trickplay::status()) }),
        )
        .route(
            "/api/admin/trickplay/run",
            post(|| async {
                let requested = crate::trickplay::enqueue_missing(true);
                let mut status = crate::trickplay::status();
                status["requested"] = json!(requested);
                ok(status)
            }),
        )
        .route(
            "/api/optimize/status",
            get(|| async { ok(optimize::status(true)) }),
        )
        .route(
            "/api/optimize/cancel",
            post(|ctx: Ctx| async move {
                if !ctx.is_admin() {
                    return admin_required();
                }
                optimize::cancel_all();
                ok(optimize::status(true))
            }),
        )
        .route(
            "/api/optimize/resume",
            post(|ctx: Ctx| async move {
                if !ctx.is_admin() {
                    return admin_required();
                }
                optimize::resume("manual");
                ok(optimize::status(true))
            }),
        )
        .route(
            "/api/optimize/run",
            post(|ctx: Ctx| async move {
                if !ctx.is_admin() {
                    return admin_required();
                }
                let mut v = optimize::status(true);
                v["requested"] = json!(0);
                ok(v)
            }),
        )
        .route(
            "/api/optimize/clear",
            post(|ctx: Ctx| async move {
                if !ctx.is_admin() {
                    return admin_required();
                }
                let Some(pause) = optimize::try_pause_for_reset() else {
                    return api_error(
                        "Wait for playback preparation to finish before clearing the cache.",
                        409,
                    );
                };
                pause.discard_pending();
                ok(json!({ "removed": optimize::clear_cache() }))
            }),
        )
}

async fn list_sessions(ctx: Ctx) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    ok(sessions::list())
}

async fn stop_session(ctx: Ctx, Path(id): Path<i64>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    if !sessions::stop(id) {
        return api_error("Playback session not found.", 404);
    }
    ok(json!({ "ok": true }))
}

//! Server status, settings, libraries, scans (with SSE progress), the
//! server-side folder browser and playback sessions.

use std::convert::Infallible;
use std::path::{Path as FsPath, PathBuf};
use std::time::Instant;

use axum::extract::{Path, Query};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use once_cell::sync::Lazy;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::{self, RowExt};
use crate::http::{Ctx, admin_required, api_error, ok, require_local_owner};
use crate::{APP_VERSION, access, accounts, config, logger, optimize, parse, runtime, scan, sessions};

static STARTED: Lazy<Instant> = Lazy::new(Instant::now);
static STARTED_AT: Lazy<String> = Lazy::new(logger::now_iso);

pub fn routes() -> Router {
    Lazy::force(&STARTED);
    Lazy::force(&STARTED_AT);
    Router::new()
        .route("/api/server/status", get(status))
        .route("/api/server/certificate", get(certificate))
        .route("/api/server/reachability", post(reachability))
        .route("/api/database/reset", post(reset_database))
        .route("/api/settings", get(get_settings).put(put_settings))
        .route("/api/local-folders", get(local_folders))
        .route("/api/libraries", get(list_libraries).post(create_library))
        .route("/api/libraries/{id}", axum::routing::patch(update_library).delete(delete_library))
        .route("/api/libraries/{id}/scan", post(scan_library))
        .route("/api/scans/{id}/events", get(scan_events))
        .route("/api/admin/sessions", get(list_sessions))
        .route("/api/admin/sessions/{id}/stop", post(stop_session))
        .route("/api/skip-segments/refresh", post(|| async { ok(crate::skip_segments::refresh_missing().await) }))
        .route("/api/settings/tmdb/test", post(|ctx: Ctx| async move { if ctx.is_admin() { ok(crate::tmdb::test_token().await) } else { admin_required() } }))
        .route("/api/tmdb/cache/clear", post(|ctx: Ctx| async move { if ctx.is_admin() { ok(json!({ "removed": crate::tmdb::clear_cache() })) } else { admin_required() } }))
        .route("/api/metadata/certifications/backfill", post(|ctx: Ctx| async move {
            if !ctx.is_admin() { return admin_required(); }
            tokio::spawn(crate::hydrate::backfill());
            ok(json!({ "checked": 0, "updated": 0, "started": true }))
        }))
        .route("/api/admin/trickplay/status", get(|| async { ok(crate::trickplay::status()) }))
        .route("/api/admin/trickplay/run", post(|| async {
            let requested = crate::trickplay::enqueue_missing(true);
            let mut status = crate::trickplay::status();
            status["requested"] = json!(requested);
            ok(status)
        }))
        .route("/api/optimize/status", get(|| async { ok(optimize::status(true)) }))
        .route("/api/optimize/cancel", post(|ctx: Ctx| async move {
            if !ctx.is_admin() { return admin_required(); }
            optimize::cancel_all();
            ok(optimize::status(true))
        }))
        .route("/api/optimize/resume", post(|ctx: Ctx| async move {
            if !ctx.is_admin() { return admin_required(); }
            optimize::resume("manual");
            ok(optimize::status(true))
        }))
        .route("/api/optimize/run", post(|ctx: Ctx| async move {
            if !ctx.is_admin() { return admin_required(); }
            let mut v = optimize::status(true);
            v["requested"] = json!(0);
            ok(v)
        }))
        .route("/api/optimize/clear", post(|ctx: Ctx| async move {
            if !ctx.is_admin() { return admin_required(); }
            let Some(pause) = optimize::try_pause_for_reset() else {
                return api_error("Wait for playback preparation to finish before clearing the cache.", 409);
            };
            pause.discard_pending();
            ok(json!({ "removed": optimize::clear_cache() }))
        }))
}

async fn status(ctx: Ctx) -> Response {
    let authenticated = ctx.token().is_some_and(|t| crate::auth::verify(&t, ctx.remote_ip().as_deref()).is_some());
    let setup = accounts::setup_state();
    let base = json!({
        "version": APP_VERSION,
        "serverId": crate::identity::server_id(),
        "setupComplete": setup["setupComplete"],
        "ownerCreated": setup["ownerCreated"],
    });
    if !authenticated {
        return ok(base);
    }
    if !ctx.is_admin() {
        let mut v = base;
        v["adminAvailable"] = json!(false);
        return ok(v);
    }
    let cfg = config::get();
    let live = runtime::binding();
    let (recent, has_libraries) = {
        let conn = db::conn();
        let recent: Vec<Value> = db::all(&conn, "SELECT id, status, files_seen, issues, started_at, finished_at FROM scans ORDER BY id DESC LIMIT 5", [])
            .into_iter()
            .map(Value::Object)
            .collect();
        (recent, db::one(&conn, "SELECT id FROM libraries LIMIT 1", []).is_some())
    };
    let lan_live = live.https_port != 0;
    let saved_https_port = std::env::var("FLUX_LAN_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(cfg.https_port);
    let https_port_changed = lan_live && saved_https_port != 0 && saved_https_port != live.https_port;
    let mut v = base;
    let extra = json!({
        "runtime": "rust",
        "startedAt": *STARTED_AT,
        "uptimeSeconds": STARTED.elapsed().as_secs(),
        "adminAvailable": true,
        "bind": if live.bind.is_empty() { cfg.bind_address.clone() } else { live.bind.clone() },
        "savedBind": cfg.bind_address,
        "restartRequired": (!live.bind.is_empty() && live.bind != cfg.bind_address) || https_port_changed,
        "port": if live.port == 0 { cfg.port } else { live.port },
        "httpsPort": if lan_live { live.https_port } else { saved_https_port },
        "lanUrls": live.lan_urls,
        "publicUrl": config::public_url(),
        "tls": crate::tls::summary(),
        "tlsFromEnvironment": crate::tls::env_supplied(),
        "fingerprint": crate::tls::fingerprint(),
        "certificate": crate::tls::certificate_pem(),
        "hasTmdbToken": crate::config::tmdb_token(&cfg).is_some(),
        "hasLibraries": has_libraries,
        "scan": *scan::CURRENT.lock(),
        "recentScans": recent,
        "optimizer": optimize::status(false),
    });
    for (k, val) in extra.as_object().unwrap() {
        v[k] = val.clone();
    }
    ok(v)
}

async fn certificate() -> Response {
    match crate::tls::certificate_pem() {
        Some(pem) => (
            [
                ("content-type", "application/x-pem-file"),
                ("content-disposition", "attachment; filename=\"flux-server.pem\""),
                ("cache-control", "no-store"),
            ],
            pem,
        )
            .into_response(),
        None => api_error("LAN access has not been enabled on this server yet.", 404),
    }
}

async fn reset_database(ctx: Ctx) -> Response {
    if let Err(denied) = require_local_owner(&ctx) {
        return denied;
    }
    let scan_conflict = || api_error("Wait for the current library scan to finish before resetting Flux data.", 409);
    if scan::is_running() {
        return scan_conflict();
    }
    let Some(pause) = optimize::try_pause_for_reset() else {
        return api_error("Wait for media preparation or the current reset to finish before resetting Flux data.", 409);
    };
    let trickplay = crate::trickplay::wait_for_idle().await;
    match tokio::task::spawn_blocking(move || {
        let _trickplay = trickplay;
        let Some(_scan) = scan::try_idle() else { return Ok(None) };
        reset_catalog(&pause).map(Some)
    }).await {
        Ok(Ok(Some(counts))) => ok(counts),
        Ok(Ok(None)) => scan_conflict(),
        Ok(Err(error)) => {
            logger::write("error", "server", "local Flux data reset failed", Some(json!({ "message": error.to_string() })));
            api_error("Could not reset Flux data.", 500)
        }
        Err(_) => api_error("Could not reset Flux data.", 500),
    }
}

fn reset_catalog(pause: &optimize::ResetPause) -> anyhow::Result<Value> {
    use crate::{paths, search};

    // Resolve and remove prepared media copies while their paths are still indexed.
    optimize::clear_cache();
    let counts = {
        let mut conn = db::conn();
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let count = |sql| tx.query_row(sql, [], |row| row.get::<_, i64>(0));
        let counts = json!({
            "ok": true,
            "libraries": count("SELECT COUNT(*) FROM libraries")?,
            "files": count("SELECT COUNT(*) FROM media_files")?,
            "titles": count("SELECT COUNT(*) FROM items")?,
        });
        tx.execute_batch(
            "DELETE FROM media_files;
             DELETE FROM items;
             DELETE FROM scans;
             DELETE FROM people;
             DELETE FROM tmdb_cache;
             DELETE FROM local_artwork;
             DELETE FROM item_search;
             DELETE FROM sqlite_sequence WHERE name IN ('items','media_files','people','videos','scans');",
        )?;
        tx.commit()?;
        search::invalidate();
        counts
    };
    pause.discard_pending();
    *scan::CURRENT.lock() = None;
    let mut cache_error = None;
    for dir in [paths::artwork_dir(), paths::optimized_dir(), paths::trickplay_dir()] {
        if let Err(error) = std::fs::remove_dir_all(&dir)
            && error.kind() != std::io::ErrorKind::NotFound
        {
            cache_error = Some(anyhow::anyhow!("Could not clear {}: {error}", dir.display()));
        }
    }
    if let Some(error) = cache_error {
        return Err(error);
    }
    logger::write("warn", "server", "local Flux data reset", Some(counts.clone()));
    Ok(counts)
}

async fn get_settings() -> Response {
    ok(json!({ "settings": config::redacted(&config::get()), "logLevel": logger::level() }))
}

async fn put_settings(ctx: Ctx, Json(body): Json<Value>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let Some(body) = body.as_object() else { return api_error("Invalid request.", 422) };
    if body.get("bindAddress").and_then(Value::as_str) == Some("0.0.0.0") && accounts::dev_admin_uses_default_password() {
        return api_error("Change the development admin password before enabling LAN access.", 409);
    }
    let mut patch = serde_json::Map::new();
    if let Some(level) = body.get("logLevel").and_then(Value::as_str) {
        if !["debug", "info", "warn", "error"].contains(&level) {
            return api_error("Invalid request.", 422);
        }
        logger::set_level(level);
    }
    const KEYS: [&str; 14] = [
        "metadataLanguage", "preferredAudioLanguage", "metadataRegion", "skipSegmentsEnabled", "optimizeMaxCacheGb",
        "prepareBeforePlaying", "moveOriginalsToTrash", "probeConcurrency", "bindAddress", "note", "prefetchMaxConcurrent", "prefetchMaxCacheMb",
        "hardwareAcceleration", "transcodeProfile",
    ];
    for key in KEYS {
        if let Some(v) = body.get(key).filter(|v| !v.is_null() && v.as_str() != Some("")) {
            let v = match v.as_str().and_then(|s| s.parse::<f64>().ok()) {
                Some(n) if matches!(key, "optimizeMaxCacheGb" | "probeConcurrency") => json!(n as i64),
                _ => v.clone(),
            };
            patch.insert(key.into(), v);
        }
    }
    if body.get("transcodeProfile").is_some_and(|p| !p.as_str().is_some_and(|p| crate::encoder::PROFILES.contains(&p)))
        || body.get("hardwareAcceleration").is_some_and(|v| !v.is_boolean())
    {
        return api_error("Invalid request.", 422);
    }
    if body.get("bindAddress").and_then(Value::as_str).is_some_and(|b| b != "127.0.0.1" && b != "0.0.0.0")
    {
        return api_error("Invalid request.", 422);
    }
    if let Err(denied) = network_patch(body, &mut patch).await {
        return denied;
    }
    let tls_changed = patch.contains_key("tlsCertPath");
    if let Some(token) = body.get("tmdbToken").and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty() && !t.starts_with('{')) {
        patch.insert("tmdbToken".into(), json!(token));
    }
    match config::save(&Value::Object(patch)) {
        Ok(cfg) => {
            logger::write("info", "server", "settings updated", None);
            if body.get("skipSegmentsEnabled").and_then(Value::as_bool) == Some(true) {
                tokio::spawn(crate::skip_segments::refresh_missing());
            }
            if tls_changed && let Err(err) = crate::tls::apply().await {
                return api_error(&format!("Saved, but the HTTPS listener kept its old certificate: {err:#}"), 500);
            }
            ok(json!({ "settings": config::redacted(&cfg) }))
        }
        Err(_) => api_error("Invalid request.", 422),
    }
}

/// Remote-access settings: validated here so a bad value never reaches config.json.
async fn network_patch(body: &serde_json::Map<String, Value>, patch: &mut serde_json::Map<String, Value>) -> Result<(), Response> {
    if let Some(port) = body.get("httpsPort").filter(|v| !v.is_null()) {
        let Some(port) = port.as_u64().filter(|p| *p <= u64::from(u16::MAX)) else {
            return Err(api_error("The HTTPS port must be between 1 and 65535, or 0 for the default.", 422));
        };
        if port != 0 && port == u64::from(config::get().port) {
            return Err(api_error("The HTTPS port must differ from the local port.", 422));
        }
        patch.insert("httpsPort".into(), json!(port));
    }
    if let Some(proxies) = body.get("trustedProxies").filter(|v| !v.is_null()) {
        let list: Option<Vec<String>> = proxies.as_array().and_then(|items| {
            items.iter().map(|v| v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(String::from)).collect()
        });
        let Some(list) = list else { return Err(api_error("Trusted proxies must be a list of addresses.", 422)) };
        if let Some(bad) = list.iter().find(|p| config::Cidr::parse(p).is_none()) {
            return Err(api_error(&format!("“{bad}” is not an IP address or CIDR range."), 422));
        }
        patch.insert("trustedProxies".into(), json!(list));
    }
    if let Some(url) = body.get("publicUrl").and_then(Value::as_str) {
        let url = if url.trim().is_empty() {
            String::new()
        } else {
            config::normalize_public_url(url)
                .ok_or_else(|| api_error("Use an https:// address without a path, like https://flux.example.com.", 422))?
        };
        patch.insert("publicUrl".into(), json!(url));
    }
    let cert = body.get("tlsCertPath").and_then(Value::as_str).map(str::trim);
    let key = body.get("tlsKeyPath").and_then(Value::as_str).map(str::trim);
    match (cert, key) {
        (None, None) => {}
        (Some(""), Some("")) => {
            patch.insert("tlsCertPath".into(), json!(""));
            patch.insert("tlsKeyPath".into(), json!(""));
        }
        (Some(cert), Some(key)) if !cert.is_empty() && !key.is_empty() => {
            if ![cert, key].iter().all(|p| p.starts_with('/') || p.starts_with("~/")) {
                return Err(api_error("Use full paths for the certificate and key.", 422));
            }
            let (cert, key) = (expand(cert), expand(key));
            if let Err(err) = crate::tls::read_supplied(&cert, &key).await {
                return Err(api_error(&format!("{err:#}"), 422));
            }
            patch.insert("tlsCertPath".into(), json!(cert.to_string_lossy()));
            patch.insert("tlsKeyPath".into(), json!(key.to_string_lossy()));
        }
        _ => return Err(api_error("Set both the certificate and key paths, or clear both.", 422)),
    }
    Ok(())
}

/// Fetch this server's status through its public address, the way a remote client would.
async fn reachability(ctx: Ctx) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let Some(url) = config::public_url() else { return api_error("Set a public address first.", 409) };
    ok(check_public_url(&url).await)
}

async fn check_public_url(url: &str) -> Value {
    static TRUSTED: Lazy<reqwest::Client> = Lazy::new(|| probe_client(false));
    static ANY_CERT: Lazy<reqwest::Client> = Lazy::new(|| probe_client(true));
    let target = format!("{url}/api/server/status");
    let started = Instant::now();
    let fail = |message: &str| json!({ "url": url, "reachable": false, "trusted": false, "message": message });
    let identify = |body: Option<Value>| {
        body.is_some_and(|b| b["serverId"].as_str() == Some(crate::identity::server_id().as_str()))
    };
    match TRUSTED.get(&target).send().await {
        Ok(res) if res.status().is_success() => {
            if identify(res.json().await.ok()) {
                json!({ "url": url, "reachable": true, "trusted": true, "latencyMs": started.elapsed().as_millis() as u64 })
            } else {
                fail("That address answers, but it is not this Flux server.")
            }
        }
        Ok(res) => fail(&format!("That address answered with HTTP {}. Check the reverse proxy.", res.status().as_u16())),
        Err(err) => {
            let detail = format!("{err:?}").to_lowercase();
            if detail.contains("certificate") || detail.contains("unknownissuer") || detail.contains("notvalidforname") {
                let same_server = match ANY_CERT.get(&target).send().await {
                    Ok(res) => identify(res.json().await.ok()),
                    Err(_) => false,
                };
                if same_server {
                    return json!({
                        "url": url, "reachable": true, "trusted": false,
                        "message": "Reachable, but the certificate is not trusted for this address, so browsers will warn. Use a certificate from a public authority such as Let’s Encrypt.",
                    });
                }
                return fail("The certificate is not valid for this address.");
            }
            if err.is_timeout() {
                return fail("Timed out. Check port forwarding on the router and the firewall.");
            }
            if detail.contains("dns") {
                return fail("This domain does not resolve. Check its DNS record.");
            }
            fail("Could not connect. Check port forwarding, the firewall and the reverse proxy. Some routers cannot reach their own public address from inside the network; test from mobile data if this persists.")
        }
    }
}

fn probe_client(accept_any_cert: bool) -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .danger_accept_invalid_certs(accept_any_cert)
        .user_agent(format!("Flux/{APP_VERSION} reachability"))
        .build()
        .expect("http client")
}

fn home() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/"))
}

fn expand(raw: &str) -> PathBuf {
    if raw == "~" {
        return home();
    }
    if let Some(rest) = raw.strip_prefix("~/") {
        return home().join(rest);
    }
    let p = PathBuf::from(raw);
    if p.is_absolute() { normalize(&p) } else { home() }
}

fn normalize(p: &FsPath) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            std::path::Component::ParentDir => {
                out.pop();
            }
            std::path::Component::CurDir => {}
            other => out.push(other),
        }
    }
    out
}

#[derive(Deserialize)]
struct FolderQuery {
    path: Option<String>,
}

async fn local_folders(ctx: Ctx, Query(q): Query<FolderQuery>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let target = expand(q.path.as_deref().filter(|p| !p.is_empty()).unwrap_or("~"));
    if target.exists() && !target.is_dir() {
        return api_error(&format!("{} is not a directory", target.display()), 400);
    }
    let mut entries: Vec<Value> = std::fs::read_dir(&target)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .filter(|e| e.path().is_dir())
        .map(|e| {
            let has_videos = std::fs::read_dir(e.path()).into_iter().flatten().flatten().any(|c| parse::is_video(&c.path()));
            json!({ "name": e.file_name().to_string_lossy(), "path": e.path(), "isDirectory": true, "hasVideos": has_videos })
        })
        .collect();
    entries.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    let parent = (target.as_os_str().len() > 1).then(|| target.parent().map(PathBuf::from)).flatten();
    ok(json!({ "path": target, "parent": parent, "entries": entries }))
}

async fn list_libraries(ctx: Ctx) -> Response {
    let user = ctx.user();
    let admin = user.as_ref().is_some_and(|u| u.role == "admin");
    let conn = db::conn();
    let rows = db::all(&conn, "SELECT * FROM libraries ORDER BY id", []);
    let libraries: Vec<Value> = rows
        .iter()
        .filter_map(|lib| {
            let id = lib.id();
            if !admin {
                let visible: Vec<_> = db::all(&conn, "SELECT id, match_status FROM items WHERE library_id=? AND kind IN ('movie','series')", [id])
                    .into_iter()
                    .filter(|i| access::can_access_item(&conn, user.as_ref(), i.id()))
                    .collect();
                if visible.is_empty() {
                    return None;
                }
                let matched = visible.iter().filter(|i| i.str("match_status").as_deref() == Some("matched")).count();
                return Some(json!({ "id": id, "name": lib.str("name"), "type": lib.str("type"), "language": lib.str("language"), "paths": [], "counts": { "items": matched, "review": 0, "unmatched": 0 } }));
            }
            let count = |status: &str| {
                db::one(&conn, "SELECT COUNT(*) AS n FROM items WHERE library_id = ? AND kind IN ('movie','series') AND match_status = ?", (id, status))
                    .and_then(|r| r.i64("n"))
                    .unwrap_or(0)
            };
            let paths: Vec<String> = db::all(&conn, "SELECT path FROM library_paths WHERE library_id = ?", [id]).iter().filter_map(|p| p.str("path")).collect();
            Some(json!({
                "id": id, "name": lib.str("name"), "type": lib.str("type"), "language": lib.str("language"), "paths": paths,
                "counts": { "items": count("matched"), "review": count("review"), "unmatched": count("unmatched") },
            }))
        })
        .collect();
    ok(json!({ "libraries": libraries }))
}

#[derive(Deserialize)]
struct LibraryBody {
    name: String,
    #[serde(rename = "type")]
    kind: String,
    language: Option<String>,
    paths: Vec<String>,
}

fn validate_roots(raw: &[String], others: &mut Vec<String>) -> Result<Vec<String>, Response> {
    let mut resolved = Vec::new();
    for p in raw {
        let current = expand(p);
        if !current.is_dir() && std::fs::read_dir(&current).is_err() {
            return Err(api_error(&format!("Path does not exist or is not a directory: {p}"), 400));
        }
        let current = current.to_string_lossy().into_owned();
        if let Some(overlap) = others.iter().find(|e| **e == current || current.starts_with(&format!("{e}/")) || e.starts_with(&format!("{current}/"))) {
            return Err(api_error(&format!("This path overlaps an existing library root ({overlap})"), 400));
        }
        others.push(current.clone());
        resolved.push(current);
    }
    Ok(resolved)
}

fn bad_library(body: &LibraryBody) -> bool {
    body.name.trim().is_empty() || !["movies", "tv"].contains(&body.kind.as_str()) || body.paths.is_empty() || body.paths.iter().any(String::is_empty)
}

async fn create_library(ctx: Ctx, Json(body): Json<LibraryBody>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    if bad_library(&body) {
        return api_error("Invalid request.", 422);
    }
    let id = {
        let conn = db::conn();
        let mut existing: Vec<String> = db::all(&conn, "SELECT path FROM library_paths", []).iter().filter_map(|r| r.str("path")).collect();
        let roots = match validate_roots(&body.paths, &mut existing) {
            Ok(r) => r,
            Err(e) => return e,
        };
        db::exec(&conn, "INSERT INTO libraries (name, type, language) VALUES (?,?,?)", (body.name.trim(), &body.kind, body.language.as_deref().unwrap_or("en-US")));
        let id = conn.last_insert_rowid();
        for root in &roots {
            db::exec(&conn, "INSERT INTO library_paths (library_id, path) VALUES (?,?)", (id, root));
        }
        logger::write("info", "scanner", "library added", Some(json!({ "name": body.name, "paths": roots })));
        id
    };
    scan::start(vec![id]);
    ok(json!({ "id": id }))
}

async fn update_library(ctx: Ctx, Path(id): Path<i64>, Json(body): Json<LibraryBody>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    if bad_library(&body) {
        return api_error("Invalid request.", 422);
    }
    {
        let conn = db::conn();
        let Some(lib) = db::one(&conn, "SELECT id, language FROM libraries WHERE id = ?", [id]) else { return api_error("Library not found.", 404) };
        let language = body.language.as_deref().map(str::trim).filter(|l| !l.is_empty()).map(String::from).or_else(|| lib.str("language")).unwrap_or_else(|| "en-US".into());
        let mut others: Vec<String> = db::all(&conn, "SELECT path FROM library_paths WHERE library_id != ?", [id]).iter().filter_map(|r| r.str("path")).collect();
        let mut unique = body.paths.clone();
        unique.dedup();
        let roots = match validate_roots(&unique, &mut others) {
            Ok(r) => r,
            Err(e) => return e,
        };
        db::exec(&conn, "UPDATE libraries SET name = ?, type = ?, language = ? WHERE id = ?", (body.name.trim(), &body.kind, &language, id));
        if lib.str("language").as_deref() != Some(language.as_str()) {
            tokio::spawn(crate::hydrate::refresh_library(id));
        }
        db::exec(&conn, "DELETE FROM library_paths WHERE library_id = ?", [id]);
        for root in &roots {
            db::exec(&conn, "INSERT INTO library_paths (library_id, path) VALUES (?, ?)", (id, root));
        }
    }
    scan::start(vec![id]);
    ok(json!({ "ok": true }))
}

async fn delete_library(ctx: Ctx, Path(id): Path<i64>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    db::exec(&db::conn(), "DELETE FROM libraries WHERE id = ?", [id]);
    crate::search::invalidate();
    logger::write("info", "scanner", "library removed", Some(json!({ "id": id })));
    ok(json!({ "ok": true }))
}

async fn scan_library(ctx: Ctx, Path(id): Path<i64>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    ok(json!({ "scanId": scan::start(vec![id]) }))
}

async fn scan_events(Path(id): Path<i64>) -> Response {
    use futures_util::StreamExt;
    let current = scan::CURRENT.lock().clone().filter(|p| p.scan_id == id);
    let rx = tokio_stream::wrappers::BroadcastStream::new(scan::EVENTS.subscribe());
    let live = current.as_ref().is_some_and(|p| p.status == "running");
    let updates = rx
        .filter_map(move |msg| async move { msg.ok().filter(|p| p.scan_id == id) })
        .take_while(|_| async { true })
        .scan(false, |ended, p| {
            let out = if *ended { None } else { Some(p.clone()) };
            *ended = p.status != "running";
            async move { out }
        });
    let first = futures_util::stream::iter(current);
    let stream = if live { first.chain(updates).boxed() } else { first.boxed() };
    let events = stream.map(|p| Ok::<_, Infallible>(Event::default().data(serde_json::to_string(&p).unwrap_or_default())));
    Sse::new(events).keep_alive(KeepAlive::default()).into_response()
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

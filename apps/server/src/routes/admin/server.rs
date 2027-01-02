//! Server status, the LAN certificate, settings and the local data reset.

use axum::Json;
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};

use super::{STARTED, STARTED_AT, network::network_patch};
use crate::db;
use crate::http::{Ctx, admin_required, api_error, ok, require_local_owner};
use crate::{APP_VERSION, accounts, config, logger, optimize, runtime, scan};

/// Public reachability facts for anyone; full runtime state for admins.
pub(super) async fn status(ctx: Ctx) -> Response {
    let authenticated = ctx
        .token()
        .is_some_and(|t| crate::auth::session(&t, ctx.remote_ip().as_deref()).is_some());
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
        (
            recent,
            db::one(&conn, "SELECT id FROM libraries LIMIT 1", []).is_some(),
        )
    };
    let lan_live = live.https_port != 0;
    let saved_https_port = std::env::var("FLUX_LAN_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(cfg.https_port);
    let https_port_changed =
        lan_live && saved_https_port != 0 && saved_https_port != live.https_port;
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

pub(super) async fn certificate() -> Response {
    match crate::tls::certificate_pem() {
        Some(pem) => (
            [
                ("content-type", "application/x-pem-file"),
                (
                    "content-disposition",
                    "attachment; filename=\"flux-server.pem\"",
                ),
                ("cache-control", "no-store"),
            ],
            pem,
        )
            .into_response(),
        None => api_error("LAN access has not been enabled on this server yet.", 404),
    }
}

/// Wipes the catalog and caches (not accounts or settings) once scans,
/// preparation and trickplay are idle.
pub(super) async fn reset_database(ctx: Ctx) -> Response {
    if let Err(denied) = require_local_owner(&ctx) {
        return denied;
    }
    let scan_conflict = || {
        api_error(
            "Wait for the current library scan to finish before resetting Flux data.",
            409,
        )
    };
    if scan::is_running() {
        return scan_conflict();
    }
    let Some(pause) = optimize::try_pause_for_reset() else {
        return api_error(
            "Wait for media preparation or the current reset to finish before resetting Flux data.",
            409,
        );
    };
    let trickplay = crate::trickplay::wait_for_idle().await;
    match tokio::task::spawn_blocking(move || {
        let _trickplay = trickplay;
        let Some(_scan) = scan::try_idle() else {
            return Ok(None);
        };
        reset_catalog(&pause).map(Some)
    })
    .await
    {
        Ok(Ok(Some(counts))) => ok(counts),
        Ok(Ok(None)) => scan_conflict(),
        Ok(Err(error)) => {
            logger::write(
                "error",
                "server",
                "local Flux data reset failed",
                Some(json!({ "message": error.to_string() })),
            );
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
    for dir in [
        paths::artwork_dir(),
        paths::optimized_dir(),
        paths::trickplay_dir(),
    ] {
        if let Err(error) = std::fs::remove_dir_all(&dir)
            && error.kind() != std::io::ErrorKind::NotFound
        {
            cache_error = Some(anyhow::anyhow!(
                "Could not clear {}: {error}",
                dir.display()
            ));
        }
    }
    if let Some(error) = cache_error {
        return Err(error);
    }
    logger::write(
        "warn",
        "server",
        "local Flux data reset",
        Some(counts.clone()),
    );
    Ok(counts)
}

pub(super) async fn get_settings() -> Response {
    ok(json!({ "settings": config::redacted(&config::get()), "logLevel": logger::level() }))
}

pub(super) async fn put_settings(ctx: Ctx, Json(body): Json<Value>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let Some(body) = body.as_object() else {
        return api_error("Invalid request.", 422);
    };
    if body.get("bindAddress").and_then(Value::as_str) == Some("0.0.0.0")
        && accounts::dev_admin_uses_default_password()
    {
        return api_error(
            "Change the development admin password before enabling LAN access.",
            409,
        );
    }
    let mut patch = serde_json::Map::new();
    if let Some(level) = body.get("logLevel").and_then(Value::as_str) {
        if !["debug", "info", "warn", "error"].contains(&level) {
            return api_error("Invalid request.", 422);
        }
        logger::set_level(level);
    }
    const KEYS: [&str; 14] = [
        "metadataLanguage",
        "preferredAudioLanguage",
        "metadataRegion",
        "skipSegmentsEnabled",
        "optimizeMaxCacheGb",
        "prepareBeforePlaying",
        "moveOriginalsToTrash",
        "probeConcurrency",
        "bindAddress",
        "note",
        "prefetchMaxConcurrent",
        "prefetchMaxCacheMb",
        "hardwareAcceleration",
        "transcodeProfile",
    ];
    for key in KEYS {
        if let Some(v) = body
            .get(key)
            .filter(|v| !v.is_null() && v.as_str() != Some(""))
        {
            let v = match v.as_str().and_then(|s| s.parse::<f64>().ok()) {
                Some(n) if matches!(key, "optimizeMaxCacheGb" | "probeConcurrency") => {
                    json!(n as i64)
                }
                _ => v.clone(),
            };
            patch.insert(key.into(), v);
        }
    }
    if body.get("transcodeProfile").is_some_and(|p| {
        !p.as_str()
            .is_some_and(|p| crate::encoder::PROFILES.contains(&p))
    }) || body
        .get("hardwareAcceleration")
        .is_some_and(|v| !v.is_boolean())
    {
        return api_error("Invalid request.", 422);
    }
    // Same limits as the settings page.
    let outside = |key: &str, range: std::ops::RangeInclusive<u64>| {
        patch
            .get(key)
            .is_some_and(|v: &Value| !v.as_u64().is_some_and(|n| range.contains(&n)))
    };
    if outside("prefetchMaxCacheMb", 10..=500) || outside("prefetchMaxConcurrent", 1..=10) {
        return api_error("Invalid request.", 422);
    }
    if body
        .get("bindAddress")
        .and_then(Value::as_str)
        .is_some_and(|b| b != "127.0.0.1" && b != "0.0.0.0")
    {
        return api_error("Invalid request.", 422);
    }
    if let Err(denied) = network_patch(body, &mut patch).await {
        return denied;
    }
    let tls_changed = patch.contains_key("tlsCertPath");
    if let Some(token) = body
        .get("tmdbToken")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|t| !t.is_empty() && !t.starts_with('{'))
    {
        patch.insert("tmdbToken".into(), json!(token));
    }
    match config::save(&Value::Object(patch)) {
        Ok(cfg) => {
            logger::write("info", "server", "settings updated", None);
            if body.get("skipSegmentsEnabled").and_then(Value::as_bool) == Some(true) {
                tokio::spawn(crate::skip_segments::refresh_missing());
            }
            if tls_changed && let Err(err) = crate::tls::apply().await {
                return api_error(
                    &format!("Saved, but the HTTPS listener kept its old certificate: {err:#}"),
                    500,
                );
            }
            ok(json!({ "settings": config::redacted(&cfg) }))
        }
        Err(_) => api_error("Invalid request.", 422),
    }
}

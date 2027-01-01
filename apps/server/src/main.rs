//! Flux Server: the Rust backend. Same HTTP API, data folder and database as
//! the Bun server it replaces, serving the same browser UI.

mod access;
mod accounts;
mod artwork;
mod auth;
mod config;
mod crash;
mod db;
mod discovery;
mod encoder;
mod endpoints;
mod episodes;
mod http;
mod hydrate;
mod identity;
mod library_settings;
mod listeners;
mod live_runs;
mod logger;
mod matcher;
mod media;
mod optimize;
mod parse;
mod paths;
mod pebbly;
mod playback;
mod quality;
mod routes;
mod runtime;
mod scan;
mod search;
mod sessions;
mod skip_segments;
mod subtitles;
mod tls;
mod tmdb;
mod trash;
mod trickplay;

use serde_json::json;

pub const APP_VERSION: &str = match option_env!("FLUX_RELEASE_VERSION") {
    Some(version) => version,
    None => env!("CARGO_PKG_VERSION"),
};

fn print_cli(args: &[String]) -> bool {
    let version = args.iter().any(|a| a == "--version" || a == "-v");
    let help = args.iter().any(|a| a == "--help" || a == "-h");
    if !version && !help {
        return false;
    }
    println!("Flux Server {APP_VERSION}");
    if help {
        println!(
            "\nUsage: flux-server [options]\n\nOptions:\n  -v, --version   Print the Flux Server version and exit\n      --no-ui     Serve the API only; disable browser UI and static assets\n  -h, --help      Print this help and exit\n\nEnvironment:\n  FLUX_NO_UI             1 disables browser UI (same as --no-ui)\n  PORT                   Listen port (default 8765)\n  FLUX_DATA_DIR          Data and database directory\n  FLUX_LOG_LEVEL         debug | info | warn | error\n  FLUX_LOCAL_ONLY        Disable the LAN HTTPS listener\n  FLUX_LAN_PORT          LAN HTTPS port (default httpsPort setting, else PORT + 1)\n  FLUX_TLS_CERT and FLUX_TLS_KEY  Certificate and key paths (set both; override the certificate settings)\n  FLUX_ALLOWED_ORIGINS   Exact HTTPS client origins allowed to call the API"
        );
        #[cfg(feature = "dev-admin")]
        println!(
            "\nDevelopment only: --dev-admin (or FLUX_DEV_ADMIN=1) prints a local sign-in link when FLUX_DEV=1 and the LAN listener is off."
        );
    }
    true
}

fn truthy_env(key: &str) -> bool {
    matches!(
        std::env::var(key)
            .unwrap_or_default()
            .to_lowercase()
            .as_str(),
        "1" | "true" | "yes"
    )
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if print_cli(&args) {
        return Ok(());
    }
    crash::install();
    std::fs::create_dir_all(paths::log_dir())?;
    db::open()?;
    db::migrate()?;
    let cfg = config::init()?;
    logger::set_level(&std::env::var("FLUX_LOG_LEVEL").unwrap_or_else(|_| cfg.log_level.clone()));

    let lan = listeners::lan_enabled(&cfg);
    let dev_admin_requested =
        args.iter().any(|arg| arg == "--dev-admin") || truthy_env("FLUX_DEV_ADMIN");
    #[cfg(feature = "dev-admin")]
    if dev_admin_requested && paths::is_dev() && !lan {
        accounts::ensure_dev_admin()?;
        auth::enable_dev_login();
    }
    if auth::dev_login_token().is_none() {
        if dev_admin_requested {
            eprintln!(
                "▸ Dev admin skipped: requires a development build and local-only development mode."
            );
        }
        accounts::revoke_legacy_dev_access()?;
    }
    {
        let conn = db::conn();
        db::exec(
            &conn,
            "UPDATE items SET match_status = 'matched', matched_by = 'series', tmdb_type = 'tv', score = 1 WHERE kind = 'episode' AND match_status != 'matched' AND parent_id IN (SELECT id FROM items WHERE kind = 'series' AND match_status = 'matched')",
            [],
        );
        db::exec(
            &conn,
            "UPDATE media_files SET analysis_status = 'pending', analysis_error = NULL WHERE analysis_status IN ('analysis_failed','pending') AND video_codec IS NULL",
            [],
        );
    }

    let ui = !args.iter().any(|a| a == "--no-ui") && !truthy_env("FLUX_NO_UI");
    let app = routes::app(ui);
    let listeners = listeners::Listeners::bind(&cfg, lan).await?;
    let port = listeners.port;

    scan::start_periodic();
    db::watch_other_writers();
    live_runs::clear();
    // Find the hardware encoder now, so the first viewer does not wait for it.
    std::thread::spawn(encoder::Encoder::current);
    optimize::start();
    pebbly::start();
    let worker_shutdown = tokio_util::sync::CancellationToken::new();
    let trickplay_worker = trickplay::start(worker_shutdown.clone());
    tokio::spawn(async {
        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
        artwork::cache_missing().await;
        hydrate::backfill().await;
        skip_segments::refresh_missing().await;
    });
    let unprobed = {
        let conn = db::conn();
        db::one(&conn, "SELECT COUNT(*) AS n FROM media_files WHERE analysis_status != 'probed' OR video_codec IS NULL", [])
            .and_then(|r| db::RowExt::i64(&r, "n"))
            .unwrap_or(0)
    };
    if unprobed > 0 {
        tokio::spawn(async {
            tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
            scan::start(scan::all_library_ids());
        });
    }

    if let Some(token) = auth::dev_login_token() {
        // The Vite UI proxies /api, so the session cookie lands on the page you use.
        let web_port = std::env::var("FLUX_WEB_PORT").unwrap_or_else(|_| "5173".into());
        println!("▸ Dev login (Vite UI):");
        println!("  http://localhost:{web_port}/api/auth/dev-login?token={token}");
        println!("▸ Dev login (server UI):");
        println!("  http://localhost:{port}/api/auth/dev-login?token={token}");
    } else {
        println!("▸ Server setup → http://localhost:{port}/setup");
    }
    println!("▸ Client sign in → http://localhost:{port}/connect");
    logger::write(
        "info",
        "server",
        &format!("Flux v{APP_VERSION} listening"),
        Some(json!({ "url": format!("http://localhost:{port}"), "runtime": "rust" })),
    );
    println!("▸ Flux v{APP_VERSION} → http://localhost:{port}");

    let result = listeners
        .serve(app, async {
            shutdown_signal().await;
            logger::write("info", "server", "shutting down", None);
            worker_shutdown.cancel();
        })
        .await;
    worker_shutdown.cancel();
    trickplay_worker.await?;
    result?;
    Ok(())
}

async fn shutdown_signal() {
    let parent = async {
        if std::env::var_os("FLUX_DESKTOP").is_none() {
            std::future::pending::<()>().await;
        }
        let (done, disconnected) = tokio::sync::oneshot::channel();
        std::thread::spawn(move || {
            use std::io::Read;
            let mut stdin = std::io::stdin().lock();
            let mut buf = [0u8; 64];
            while matches!(stdin.read(&mut buf), Ok(n) if n > 0) {}
            let _ = done.send(());
        });
        let _ = disconnected.await;
        logger::write("info", "server", "parent disconnected, shutting down", None);
    };
    let terminate = async {
        #[cfg(unix)]
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("signal handler")
            .recv()
            .await;
        #[cfg(not(unix))]
        std::future::pending::<()>().await;
    };
    tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = terminate => {}, _ = parent => {} }
}

//! Flux Server: the Rust backend. Same HTTP API, data folder and database as
//! the Bun server it replaces, serving the same browser UI.

mod access;
mod accounts;
mod artwork;
mod auth;
mod config;
mod db;
mod episodes;
mod http;
mod hydrate;
mod identity;
mod logger;
mod matcher;
mod media;
mod optimize;
mod parse;
mod paths;
mod playback;
mod routes;
mod runtime;
mod scan;
mod search;
mod sessions;
mod subtitles;
mod tls;
mod trash;
mod tmdb;

use std::net::SocketAddr;

use serde_json::json;

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

fn print_cli(args: &[String]) -> bool {
    let version = args.iter().any(|a| a == "--version" || a == "-v");
    let help = args.iter().any(|a| a == "--help" || a == "-h");
    if !version && !help {
        return false;
    }
    println!("Flux Server {APP_VERSION}");
    if help {
        println!(
            "\nUsage: flux-server [options]\n\nOptions:\n  -v, --version   Print the Flux Server version and exit\n      --no-ui     Serve the API only; disable browser UI and static assets\n      --dev-admin Create the one-time development owner admin/admin\n  -h, --help      Print this help and exit\n\nEnvironment:\n  FLUX_NO_UI             1 disables browser UI (same as --no-ui)\n  FLUX_DEV_ADMIN         1 enables the --dev-admin bootstrap\n  PORT                   Listen port (default 8765)\n  FLUX_DATA_DIR          Data and database directory\n  FLUX_LOG_LEVEL         debug | info | warn | error\n  FLUX_ALLOWED_ORIGINS   Exact HTTPS client origins allowed to call the API"
        );
    }
    true
}

fn truthy_env(key: &str) -> bool {
    matches!(std::env::var(key).unwrap_or_default().to_lowercase().as_str(), "1" | "true" | "yes")
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if print_cli(&args) {
        return Ok(());
    }
    std::fs::create_dir_all(paths::log_dir())?;
    db::open()?;
    db::migrate()?;
    let cfg = config::init()?;
    logger::set_level(&std::env::var("FLUX_LOG_LEVEL").unwrap_or_else(|_| cfg.log_level.clone()));

    let lan = std::env::var("FLUX_LOCAL_ONLY").is_err() && cfg.bind_address == "0.0.0.0";
    if args.iter().any(|a| a == "--dev-admin") || truthy_env("FLUX_DEV_ADMIN") {
        if lan {
            anyhow::bail!("Refusing --dev-admin: LAN access is enabled. Disable LAN access or run without the flag.");
        }
        match accounts::ensure_dev_admin()? {
            "created" => println!("▸ Dev admin created: admin / admin (one-time, development only)"),
            "already-applied" => println!("▸ Dev admin bootstrap already applied; account left unchanged."),
            _ => eprintln!("▸ Dev admin skipped: a user named admin already exists; account left unchanged."),
        }
    }
    {
        let conn = db::conn();
        db::exec(&conn, "UPDATE items SET match_status = 'matched', matched_by = 'series', tmdb_type = 'tv', score = 1 WHERE kind = 'episode' AND match_status != 'matched' AND parent_id IN (SELECT id FROM items WHERE kind = 'series' AND match_status = 'matched')", []);
        db::exec(&conn, "UPDATE media_files SET analysis_status = 'pending', analysis_error = NULL WHERE analysis_status IN ('analysis_failed','pending') AND video_codec IS NULL", []);
    }

    let ui = !args.iter().any(|a| a == "--no-ui") && !truthy_env("FLUX_NO_UI");
    let app = routes::app(ui);
    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(cfg.port);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    let port = listener.local_addr()?.port();
    runtime::set(runtime::Binding { bind: if lan { "0.0.0.0".into() } else { "127.0.0.1".into() }, port, lan_urls: vec![] });
    if lan {
        logger::write("warn", "server", "LAN HTTPS is not available in the Rust server yet; serving loopback only", None);
    }

    scan::start_periodic();
    optimize::start();
    tokio::spawn(async {
        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
        artwork::cache_missing().await;
        hydrate::backfill().await;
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

    // Stop when the Flux Server menu bar app (our parent) goes away.
    if std::env::var_os("FLUX_DESKTOP").is_some() {
        tokio::spawn(async {
            use tokio::io::AsyncReadExt;
            let mut stdin = tokio::io::stdin();
            let mut buf = [0u8; 64];
            while matches!(stdin.read(&mut buf).await, Ok(n) if n > 0) {}
            logger::write("info", "server", "parent disconnected, shutting down", None);
            std::process::exit(0);
        });
    }

    println!("▸ Server setup → http://localhost:{port}/setup");
    println!("▸ Client sign in → http://localhost:{port}/connect");
    logger::write("info", "server", &format!("Flux v{APP_VERSION} listening"), Some(json!({ "url": format!("http://localhost:{port}"), "runtime": "rust" })));
    println!("▸ Flux v{APP_VERSION} → http://localhost:{port}");

    let shutdown = async {
        let ctrl_c = tokio::signal::ctrl_c();
        #[cfg(unix)]
        {
            let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("signal handler");
            tokio::select! { _ = ctrl_c => {}, _ = term.recv() => {} }
        }
        #[cfg(not(unix))]
        let _ = ctrl_c.await;
        logger::write("info", "server", "shutting down", None);
    };
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(shutdown)
        .await?;
    Ok(())
}

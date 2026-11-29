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
mod skip_segments;
mod subtitles;
mod tls;
mod trash;
mod trickplay;
mod tmdb;

use std::net::{SocketAddr, TcpListener};
use std::time::Duration;

use anyhow::Context;
use axum::Extension;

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
            "\nUsage: flux-server [options]\n\nOptions:\n  -v, --version   Print the Flux Server version and exit\n      --no-ui     Serve the API only; disable browser UI and static assets\n      --dev-admin Create the one-time development owner admin/admin\n  -h, --help      Print this help and exit\n\nEnvironment:\n  FLUX_NO_UI             1 disables browser UI (same as --no-ui)\n  FLUX_DEV_ADMIN         1 enables the --dev-admin bootstrap\n  PORT                   Listen port (default 8765)\n  FLUX_DATA_DIR          Data and database directory\n  FLUX_LOG_LEVEL         debug | info | warn | error\n  FLUX_LOCAL_ONLY        Disable the LAN HTTPS listener\n  FLUX_LAN_PORT          LAN HTTPS port (default PORT + 1)\n  FLUX_TLS_CERT and FLUX_TLS_KEY  Paths to a supplied certificate and key (set both)\n  FLUX_ALLOWED_ORIGINS   Exact HTTPS client origins allowed to call the API"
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
    crash::install();
    std::fs::create_dir_all(paths::log_dir())?;
    db::open()?;
    db::migrate()?;
    let cfg = config::init()?;
    logger::set_level(&std::env::var("FLUX_LOG_LEVEL").unwrap_or_else(|_| cfg.log_level.clone()));

    let lan = std::env::var("FLUX_LOCAL_ONLY").is_err() && cfg.bind_address == "0.0.0.0";
    if lan && accounts::dev_admin_uses_default_password() {
        let warning = "A development admin account exists while LAN access is enabled; change its password or disable LAN.";
        eprintln!("⚠ {warning}");
        logger::write("warn", "server", warning, None);
    }
    if args.iter().any(|a| a == "--dev-admin") || truthy_env("FLUX_DEV_ADMIN") {
        if lan {
            // Skip rather than refuse, so a LAN-enabled dev database still starts.
            eprintln!("▸ Dev admin skipped: LAN access is enabled. Disable LAN access to get the dev login.");
        } else {
            match accounts::ensure_dev_admin()? {
                "created" => println!("▸ Dev admin created (one-time, development only)"),
                "already-applied" => {}
                _ => println!("▸ A user named admin already exists; the dev login link signs in as the first administrator."),
            }
            auth::enable_dev_login();
            if accounts::dev_admin_uses_default_password() {
                println!("▸ Dev admin login → username: admin  password: admin");
            } else {
                println!("▸ Dev admin password was changed; use the dev login link below.");
            }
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
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    listener.set_nonblocking(true)?;
    let port = listener.local_addr()?.port();
    let mut lan_urls = Vec::new();
    let mut advertisement = None;
    let lan_server = if lan {
        let lan_port = match std::env::var("FLUX_LAN_PORT") {
            Ok(value) => value.parse().context("Invalid FLUX_LAN_PORT")?,
            Err(_) => port.checked_add(1).context("Set FLUX_LAN_PORT when PORT is 65535")?,
        };
        let lan_listener = TcpListener::bind(("0.0.0.0", lan_port))?;
        lan_listener.set_nonblocking(true)?;
        let lan_port = lan_listener.local_addr()?.port();
        let hostname = hostname::get()?.to_string_lossy().into_owned();
        let ips = tls::lan_ips()?;
        let tls_config = tls::load(&hostname, &ips).await?;
        let server = axum_server::from_tcp_rustls(lan_listener, tls_config)?;
        lan_urls = ips.iter().map(|ip| format!("https://{ip}:{lan_port}")).collect();
        println!("▸ LAN certificate SHA-256: {}", tls::fingerprint().unwrap_or_default());
        if !ips.is_empty() {
            match discovery::Advertisement::start(&hostname, &ips, lan_port) {
                Ok(service) => advertisement = Some(service),
                Err(err) => logger::write("warn", "server", "Local discovery unavailable", Some(json!({ "message": err.to_string() }))),
            }
        }
        Some(server)
    } else {
        None
    };
    for url in &lan_urls {
        println!("▸ LAN → {url}");
        logger::write("info", "server", "LAN playback address", Some(json!({ "url": url })));
    }
    runtime::set(runtime::Binding {
        bind: if lan { "0.0.0.0".into() } else { "127.0.0.1".into() },
        port,
        lan_urls,
    });

    scan::start_periodic();
    optimize::start();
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
        println!("▸ Dev login (Vite UI) → http://localhost:{web_port}/api/auth/dev-login?token={token}");
        println!("▸ Dev login (server UI) → http://localhost:{port}/api/auth/dev-login?token={token}");
    } else {
        println!("▸ Server setup → http://localhost:{port}/setup");
    }
    println!("▸ Client sign in → http://localhost:{port}/connect");
    logger::write("info", "server", &format!("Flux v{APP_VERSION} listening"), Some(json!({ "url": format!("http://localhost:{port}"), "runtime": "rust" })));
    println!("▸ Flux v{APP_VERSION} → http://localhost:{port}");

    let local_handle = axum_server::Handle::new();
    let lan_handle = axum_server::Handle::new();
    let servers = async {
        let local = axum_server::from_tcp(listener)?
            .handle(local_handle.clone())
            .serve(app.clone().into_make_service_with_connect_info::<SocketAddr>());
        let secure = async {
            if let Some(server) = lan_server {
                server.handle(lan_handle.clone())
                    .serve(app.layer(Extension(http::Https)).into_make_service_with_connect_info::<SocketAddr>())
                    .await?;
            }
            Ok(())
        };
        tokio::try_join!(local, secure)?;
        Ok::<_, std::io::Error>(())
    };
    tokio::pin!(servers);
    let result = tokio::select! {
        result = &mut servers => result,
        _ = shutdown_signal() => {
            logger::write("info", "server", "shutting down", None);
            worker_shutdown.cancel();
            drop(advertisement.take());
            let deadline = Some(Duration::from_secs(2));
            local_handle.graceful_shutdown(deadline);
            lan_handle.graceful_shutdown(deadline);
            servers.await
        }
    };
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
            .expect("signal handler").recv().await;
        #[cfg(not(unix))]
        std::future::pending::<()>().await;
    };
    tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = terminate => {}, _ = parent => {} }
}

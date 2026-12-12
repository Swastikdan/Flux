//! Unified Rust server binary for Flux GPUI Web.
//!
//! Serves both the Flux `/api/*` backend (standalone SQLite + video streaming,
//! or upstream proxy via `FLUX_UPSTREAM_SERVER`) and the Trunk-compiled GPUI Web
//! WASM frontend on a single port with Cross-Origin Isolation headers.

mod api;
mod config;
mod db;
mod static_files;

use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::Request;
use axum::http::HeaderValue;
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::Router;
use tower_http::cors::CorsLayer;

use crate::api::AppState;
use crate::config::Config;
use crate::db::Store;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let config = Config::from_env();
    let store = Arc::new(Store::open(&config.data_dir)?);
    let http = reqwest::Client::builder().build()?;

    let state = AppState {
        config: config.clone(),
        store,
        http,
    };

    let coop_coep = config.coop_coep;
    let static_cfg = config.clone();

    let app = Router::new()
        .fallback(static_files::serve_static)
        .with_state(static_cfg)
        .merge(api::router(state))
        .layer(CorsLayer::permissive())
        .layer(middleware::from_fn(move |req: Request, next: Next| async move {
            let mut res: Response = next.run(req).await;
            if coop_coep {
                let h = res.headers_mut();
                h.insert(
                    "cross-origin-opener-policy",
                    HeaderValue::from_static("same-origin"),
                );
                h.insert(
                    "cross-origin-embedder-policy",
                    HeaderValue::from_static("require-corp"),
                );
            }
            res
        }));

    let addr: SocketAddr = format!("{}:{}", config.host, config.port).parse()?;
    let listener = tokio::net::TcpListener::bind(addr).await?;

    println!("▸ Flux GPUI Web Server v{}", env!("CARGO_PKG_VERSION"));
    println!("  URL:      http://localhost:{}", config.port);
    println!("  Web dist: {}", config.web_dist.display());
    if let Some(upstream) = &config.upstream_server {
        println!("  API mode: upstream proxy → {upstream}");
    } else {
        println!("  API mode: standalone SQLite ({})", config.data_dir.display());
    }
    if config.coop_coep {
        println!("  Headers:  COOP=same-origin, COEP=require-corp (GPUI Web isolated)");
    }

    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;

    Ok(())
}

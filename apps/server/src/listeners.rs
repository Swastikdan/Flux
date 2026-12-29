//! Bind and serve the local HTTP and optional LAN HTTPS listeners.

use std::net::{SocketAddr, TcpListener};
use std::time::Duration;

use anyhow::Context;
use axum::{Extension, Router};
use axum_server::tls_rustls::RustlsAcceptor;
use serde_json::json;

use crate::{config::Config, discovery, http, logger, runtime, tls};

/// FLUX_LOCAL_ONLY is a presence flag. Even an empty value or "0" keeps
/// listeners local. Unset it to allow the configured LAN bind address.
pub fn lan_enabled(cfg: &Config) -> bool {
    std::env::var("FLUX_LOCAL_ONLY").is_err() && cfg.bind_address == "0.0.0.0"
}

pub struct Listeners {
    local: TcpListener,
    lan: Option<axum_server::Server<SocketAddr, RustlsAcceptor>>,
    advertisement: Option<discovery::Advertisement>,
    pub port: u16,
}

impl Listeners {
    pub async fn bind(cfg: &Config, lan: bool) -> anyhow::Result<Self> {
        let port: u16 = std::env::var("PORT")
            .ok()
            .and_then(|p| p.parse().ok())
            .unwrap_or(cfg.port);
        let listener = TcpListener::bind(("127.0.0.1", port))?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();
        let mut lan_urls = Vec::new();
        let mut https_port = 0;
        let mut advertisement = None;
        let lan_server = if lan {
            let lan_port = match std::env::var("FLUX_LAN_PORT") {
                Ok(value) => value.parse().context("Invalid FLUX_LAN_PORT")?,
                Err(_) if cfg.https_port != 0 => cfg.https_port,
                Err(_) => port
                    .checked_add(1)
                    .context("Set FLUX_LAN_PORT when PORT is 65535")?,
            };
            let lan_listener = TcpListener::bind(("0.0.0.0", lan_port))?;
            lan_listener.set_nonblocking(true)?;
            let lan_port = lan_listener.local_addr()?.port();
            https_port = lan_port;
            let hostname = hostname::get()?.to_string_lossy().into_owned();
            let ips = tls::lan_ips()?;
            let tls_config = tls::load(&hostname, &ips).await?;
            let server = axum_server::from_tcp_rustls(lan_listener, tls_config)?;
            lan_urls = ips
                .iter()
                .map(|ip| format!("https://{ip}:{lan_port}"))
                .collect();
            println!(
                "▸ LAN certificate SHA-256: {}",
                tls::fingerprint().unwrap_or_default()
            );
            tls::watch();
            if !ips.is_empty() {
                match discovery::Advertisement::start(&hostname, &ips, lan_port) {
                    Ok(service) => advertisement = Some(service),
                    Err(err) => logger::write(
                        "warn",
                        "server",
                        "Local discovery unavailable",
                        Some(json!({ "message": err.to_string() })),
                    ),
                }
            }
            Some(server)
        } else {
            None
        };
        for url in &lan_urls {
            println!("▸ LAN → {url}");
            logger::write(
                "info",
                "server",
                "LAN playback address",
                Some(json!({ "url": url })),
            );
        }
        runtime::set(runtime::Binding {
            bind: if lan {
                "0.0.0.0".into()
            } else {
                "127.0.0.1".into()
            },
            port,
            https_port,
            lan_urls,
        });

        Ok(Self {
            local: listener,
            lan: lan_server,
            advertisement,
            port,
        })
    }

    pub async fn serve(
        self,
        app: Router,
        shutdown: impl Future<Output = ()>,
    ) -> std::io::Result<()> {
        let Self {
            local,
            lan: lan_server,
            mut advertisement,
            ..
        } = self;
        let local_handle = axum_server::Handle::new();
        let lan_handle = axum_server::Handle::new();
        let servers = async {
            let local = axum_server::from_tcp(local)?
                .handle(local_handle.clone())
                .serve(
                    app.clone()
                        .into_make_service_with_connect_info::<SocketAddr>(),
                );
            let secure = async {
                if let Some(server) = lan_server {
                    server
                        .handle(lan_handle.clone())
                        .serve(
                            app.layer(Extension(http::Https))
                                .into_make_service_with_connect_info::<SocketAddr>(),
                        )
                        .await?;
                }
                Ok(())
            };
            tokio::try_join!(local, secure)?;
            Ok::<_, std::io::Error>(())
        };
        tokio::pin!(servers);
        tokio::select! {
            result = &mut servers => result,
            _ = shutdown => {
                drop(advertisement.take());
                let deadline = Some(Duration::from_secs(2));
                local_handle.graceful_shutdown(deadline);
                lan_handle.graceful_shutdown(deadline);
                servers.await
            }
        }
    }
}

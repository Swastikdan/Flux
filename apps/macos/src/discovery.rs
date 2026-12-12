//! Finds Flux Servers on the local network. The server advertises its LAN
//! HTTPS listener over Bonjour as `_flux._tcp` with `id` and `tls` TXT records
//! (see `apps/server/src/discovery.rs`).

use std::time::{Duration, Instant};

use mdns_sd::{ServiceDaemon, ServiceEvent};

const SERVICE_TYPE: &str = "_flux._tcp.local.";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FoundServer {
    pub name: String,
    pub address: String,
    pub server_id: Option<String>,
}

/// Browses for `window`, then returns every resolved server (blocking).
pub fn scan(window: Duration) -> Vec<FoundServer> {
    let Ok(daemon) = ServiceDaemon::new() else {
        return Vec::new();
    };
    let mut found: Vec<FoundServer> = Vec::new();
    if let Ok(events) = daemon.browse(SERVICE_TYPE) {
        let deadline = Instant::now() + window;
        while let Some(left) = deadline.checked_duration_since(Instant::now()) {
            let Ok(event) = events.recv_timeout(left) else {
                break;
            };
            if let ServiceEvent::ServiceResolved(service) = event {
                if let Some(server) = found_server(
                    service.get_fullname(),
                    service.get_port(),
                    service.get_addresses_v4().into_iter().min(),
                    service.get_property_val_str("id"),
                    service.get_property_val_str("tls"),
                ) {
                    if !found.iter().any(|known| known.address == server.address) {
                        found.push(server);
                    }
                }
            }
        }
        let _ = daemon.stop_browse(SERVICE_TYPE);
    }
    if let Ok(status) = daemon.shutdown() {
        let _ = status.recv_timeout(Duration::from_secs(1));
    }
    found.sort_by(|a, b| a.name.cmp(&b.name));
    found
}

fn found_server(
    fullname: &str,
    port: u16,
    ip: Option<std::net::Ipv4Addr>,
    id: Option<&str>,
    tls: Option<&str>,
) -> Option<FoundServer> {
    if tls == Some("0") {
        return None;
    }
    let ip = ip?;
    let instance = fullname
        .strip_suffix(SERVICE_TYPE)
        .unwrap_or(fullname)
        .trim_end_matches('.');
    Some(FoundServer {
        name: instance
            .strip_prefix("Flux on ")
            .unwrap_or(instance)
            .trim_end_matches(".local")
            .to_string(),
        address: format!("https://{ip}:{port}"),
        server_id: id.map(str::to_string),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn advertisement_becomes_an_https_address() {
        let server = found_server(
            "Flux on studio._flux._tcp.local.",
            8766,
            Some([192, 168, 1, 20].into()),
            Some("abc"),
            Some("1"),
        )
        .expect("server");
        assert_eq!(server.name, "studio");
        assert_eq!(server.address, "https://192.168.1.20:8766");
        assert_eq!(server.server_id.as_deref(), Some("abc"));
    }

    /// Needs a LAN-enabled Flux Server on this network:
    /// `cargo test --release live_scan -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_scan_finds_a_server() {
        let found = scan(Duration::from_secs(4));
        println!("{found:?}");
        assert!(!found.is_empty());
    }

    #[test]
    fn skips_servers_without_tls_or_an_address() {
        assert!(found_server(
            "Flux on a._flux._tcp.local.",
            1,
            Some([10, 0, 0, 1].into()),
            None,
            Some("0")
        )
        .is_none());
        assert!(found_server("Flux on a._flux._tcp.local.", 1, None, None, None).is_none());
    }
}

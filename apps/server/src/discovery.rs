//! Bonjour discovery for the LAN HTTPS listener.

use std::net::Ipv4Addr;
use std::time::Duration;

use mdns_sd::{ServiceDaemon, ServiceInfo};

use crate::identity;

pub struct Advertisement {
    daemon: ServiceDaemon,
    name: String,
}

impl Advertisement {
    pub fn start(host: &str, ips: &[Ipv4Addr], port: u16) -> anyhow::Result<Self> {
        let id = identity::server_id();
        let addresses = ips
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join(",");
        let fqdn = host.trim_end_matches('.');
        let fqdn = if fqdn.ends_with(".local") {
            format!("{fqdn}.")
        } else {
            format!("{fqdn}.local.")
        };
        let service = ServiceInfo::new(
            "_flux._tcp.local.",
            &format!("Flux on {host}"),
            &fqdn,
            addresses.as_str(),
            port,
            &[("id", id.as_str()), ("tls", "1"), ("version", "1")][..],
        )?;
        let name = service.get_fullname().to_owned();
        let daemon = ServiceDaemon::new()?;
        daemon.register(service)?;
        Ok(Self { daemon, name })
    }
}

impl Drop for Advertisement {
    fn drop(&mut self) {
        if let Ok(status) = self.daemon.unregister(&self.name) {
            let _ = status.recv_timeout(Duration::from_secs(1));
        }
        if let Ok(status) = self.daemon.shutdown() {
            let _ = status.recv_timeout(Duration::from_secs(1));
        }
    }
}

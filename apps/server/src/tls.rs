//! The HTTPS listener's certificate: the installation's self-signed LAN
//! identity, or a supplied one that is reloaded when it is renewed.

mod certificate;

use std::net::{IpAddr, Ipv4Addr};
use std::sync::OnceLock;
use std::time::SystemTime;

use anyhow::Result;
use axum_server::tls_rustls::RustlsConfig;
use parking_lot::RwLock;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
use x509_parser::{extensions::GeneralName, pem::parse_x509_pem};

use self::certificate::{Source, current, source, stamp};
pub use self::certificate::{env_supplied, read_supplied};
use crate::logger;

/// The certificate the HTTPS listener is presenting right now.
struct Active {
    pem: String,
    fingerprint: String,
    supplied: bool,
    not_after: Option<String>,
    names: Vec<String>,
    /// Modification times of a supplied certificate and key, to spot renewals.
    stamp: Option<(SystemTime, SystemTime)>,
}

struct Listener {
    config: RustlsConfig,
    hostname: String,
    ips: Vec<Ipv4Addr>,
}

static ACTIVE: RwLock<Option<Active>> = RwLock::new(None);
static LISTENER: OnceLock<Listener> = OnceLock::new();

pub fn certificate_pem() -> Option<String> {
    ACTIVE.read().as_ref().map(|cert| cert.pem.clone())
}

pub fn fingerprint() -> Option<String> {
    ACTIVE.read().as_ref().map(|cert| cert.fingerprint.clone())
}

/// `{ source, notAfter, names }` for the admin status, or null when HTTPS is off.
pub fn summary() -> Value {
    match ACTIVE.read().as_ref() {
        Some(cert) => json!({
            "source": if cert.supplied { "supplied" } else { "self-signed" },
            "notAfter": cert.not_after,
            "names": cert.names,
        }),
        None => Value::Null,
    }
}

pub fn lan_ips() -> Result<Vec<Ipv4Addr>> {
    let mut ips: Vec<_> = if_addrs::get_if_addrs()?
        .into_iter()
        .filter_map(|iface| match iface.ip() {
            IpAddr::V4(ip) if !ip.is_loopback() => Some(ip),
            _ => None,
        })
        .collect();
    ips.sort_unstable();
    ips.dedup();
    Ok(ips)
}

fn remember(pem: String, stamp: Option<(SystemTime, SystemTime)>, supplied: bool) -> Result<()> {
    let (_, block) = parse_x509_pem(pem.as_bytes())
        .map_err(|err| anyhow::anyhow!("Invalid LAN certificate: {err}"))?;
    let fingerprint = Sha256::digest(&block.contents)
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect::<Vec<_>>()
        .join(":");
    let (not_after, names) = match block.parse_x509() {
        Ok(cert) => {
            let not_after =
                OffsetDateTime::from_unix_timestamp(cert.validity().not_after.timestamp())
                    .ok()
                    .and_then(|t| t.format(&Rfc3339).ok());
            let names = cert
                .subject_alternative_name()
                .ok()
                .flatten()
                .map(|san| {
                    san.value
                        .general_names
                        .iter()
                        .filter_map(|name| match name {
                            GeneralName::DNSName(dns) => Some(dns.to_string()),
                            GeneralName::IPAddress(b) if b.len() == 4 => {
                                Some(Ipv4Addr::new(b[0], b[1], b[2], b[3]).to_string())
                            }
                            _ => None,
                        })
                        .collect()
                })
                .unwrap_or_default();
            (not_after, names)
        }
        Err(_) => (None, Vec::new()),
    };
    *ACTIVE.write() = Some(Active {
        pem,
        fingerprint,
        supplied,
        not_after,
        names,
        stamp,
    });
    Ok(())
}

pub async fn load(hostname: &str, ips: &[Ipv4Addr]) -> Result<RustlsConfig> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let (pem, key, stamp) = current(hostname, ips).await?;
    let config = RustlsConfig::from_pem(pem.as_bytes().to_vec(), key).await?;
    let supplied = matches!(source()?, Source::Supplied(..));
    remember(pem, stamp, supplied)?;
    let _ = LISTENER.set(Listener {
        config: config.clone(),
        hostname: hostname.into(),
        ips: ips.to_vec(),
    });
    Ok(config)
}

/// Swap the running listener to whatever certificate is configured now.
/// A no-op when the HTTPS listener is off.
pub async fn apply() -> Result<()> {
    static RELOAD: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = RELOAD.lock().await;
    let Some(listener) = LISTENER.get() else {
        return Ok(());
    };
    let (pem, key, stamp) = current(&listener.hostname, &listener.ips).await?;
    listener
        .config
        .reload_from_pem(pem.as_bytes().to_vec(), key)
        .await?;
    let supplied = matches!(source()?, Source::Supplied(..));
    remember(pem, stamp, supplied)
}

/// Pick up renewed certificates (certbot, acme.sh, a proxy's export) without a restart.
pub fn watch() {
    tokio::spawn(async {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
            let Ok(Source::Supplied(cert, key)) = source() else {
                continue;
            };
            let seen = ACTIVE.read().as_ref().and_then(|a| a.stamp);
            if stamp(&cert, &key).is_none_or(|now| Some(now) == seen) {
                continue;
            }
            match apply().await {
                Ok(()) => logger::write("info", "server", "Reloaded the HTTPS certificate", None),
                Err(err) => logger::write(
                    "warn",
                    "server",
                    "Could not reload the HTTPS certificate",
                    Some(json!({ "message": format!("{err:#}") })),
                ),
            }
        }
    });
}

//! The HTTPS listener's certificate: the installation's self-signed LAN
//! identity, or a supplied one that is reloaded when it is renewed.

use std::fs;
use std::net::{IpAddr, Ipv4Addr};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::SystemTime;

use anyhow::{Context, Result, bail};
use axum_server::tls_rustls::RustlsConfig;
use parking_lot::RwLock;
use rcgen::{
    CertificateParams, DnType, ExtendedKeyUsagePurpose, IsCa, KeyPair, KeyUsagePurpose,
    SerialNumber,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use time::{Duration, OffsetDateTime, format_description::well_known::Rfc3339};
use x509_parser::{extensions::GeneralName, pem::parse_x509_pem};

use crate::{config, logger, paths};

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

fn reusable(pem: &str, ips: &[Ipv4Addr]) -> bool {
    let Ok((_, pem)) = parse_x509_pem(pem.as_bytes()) else {
        return false;
    };
    let Ok(cert) = pem.parse_x509() else {
        return false;
    };
    let now = OffsetDateTime::now_utc().unix_timestamp();
    if cert.validity().not_before.timestamp() > now
        || cert.validity().not_after.timestamp() <= now + 86_400
    {
        return false;
    }
    let san = cert.subject_alternative_name().ok().flatten();
    ips.iter().all(|ip| {
        san.as_ref().is_some_and(|san| {
            san.value
                .general_names
                .iter()
                .any(|name| matches!(name, GeneralName::IPAddress(bytes) if *bytes == ip.octets()))
        })
    })
}

fn write_private(path: &Path, contents: &str) -> Result<()> {
    use std::io::Write;
    let mut file = tempfile::NamedTempFile::new_in(
        path.parent().context("LAN certificate directory missing")?,
    )?;
    file.write_all(contents.as_bytes())?;
    file.persist(path)?;
    Ok(())
}

enum Source {
    SelfSigned,
    Supplied(PathBuf, PathBuf),
}

/// `FLUX_TLS_CERT`/`FLUX_TLS_KEY` win over the saved certificate paths.
fn source() -> Result<Source> {
    let env = |key| std::env::var_os(key).filter(|v| !v.is_empty()).map(PathBuf::from);
    match (env("FLUX_TLS_CERT"), env("FLUX_TLS_KEY")) {
        (Some(cert), Some(key)) => return Ok(Source::Supplied(cert, key)),
        (None, None) => {}
        _ => bail!("Set both FLUX_TLS_CERT and FLUX_TLS_KEY."),
    }
    let cfg = config::get();
    match (cfg.tls_cert_path.trim(), cfg.tls_key_path.trim()) {
        ("", "") => Ok(Source::SelfSigned),
        ("", _) | (_, "") => bail!("Set both the certificate and key paths."),
        (cert, key) => Ok(Source::Supplied(cert.into(), key.into())),
    }
}

pub fn env_supplied() -> bool {
    std::env::var_os("FLUX_TLS_CERT").is_some_and(|v| !v.is_empty())
}

fn stamp(cert: &Path, key: &Path) -> Option<(SystemTime, SystemTime)> {
    let modified = |p: &Path| fs::metadata(p).and_then(|m| m.modified()).ok();
    Some((modified(cert)?, modified(key)?))
}

/// Read a supplied pair and check that rustls accepts it.
pub async fn read_supplied(cert: &Path, key: &Path) -> Result<(String, Vec<u8>)> {
    let pem = fs::read_to_string(cert).with_context(|| format!("Could not read {}", cert.display()))?;
    let key = fs::read(key).with_context(|| format!("Could not read {}", key.display()))?;
    parse_x509_pem(pem.as_bytes())
        .map_err(|_| anyhow::anyhow!("{} is not a PEM certificate.", cert.display()))?;
    RustlsConfig::from_pem(pem.as_bytes().to_vec(), key.clone())
        .await
        .context("The certificate and key could not be used together")?;
    Ok((pem, key))
}

async fn self_signed(hostname: &str, ips: &[Ipv4Addr]) -> Result<(String, Vec<u8>)> {
    let data = paths::data_dir();
    let cert_path = data.join("lan-certificate.pem");
    let key_path = data.join("lan-key.pem");
    if let (Ok(pem), Ok(key)) = (fs::read_to_string(&cert_path), fs::read(&key_path))
        && reusable(&pem, ips)
        && RustlsConfig::from_pem(pem.as_bytes().to_vec(), key.clone()).await.is_ok()
    {
        return Ok((pem, key));
    }
    let now = OffsetDateTime::now_utc();
    let mut names = vec!["localhost".into(), hostname.into(), "127.0.0.1".into()];
    names.extend(ips.iter().map(ToString::to_string));
    let mut params = CertificateParams::new(names)?;
    params.distinguished_name = rcgen::DistinguishedName::new();
    params
        .distinguished_name
        .push(DnType::CommonName, "Flux Local Server");
    params.not_before = now - Duration::minutes(5);
    params.not_after = now + Duration::days(365);
    params.serial_number = Some(SerialNumber::from_slice(&rand::random::<[u8; 16]>()));
    params.is_ca = IsCa::ExplicitNoCa;
    params.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    let key = KeyPair::generate_for(&rcgen::PKCS_ECDSA_P256_SHA256)?;
    let pem = params.self_signed(&key)?.pem();
    let key = key.serialize_pem();
    write_private(&key_path, &key)?;
    write_private(&cert_path, &pem)?;
    Ok((pem, key.into_bytes()))
}

async fn current(hostname: &str, ips: &[Ipv4Addr]) -> Result<(String, Vec<u8>, Option<(SystemTime, SystemTime)>)> {
    match source()? {
        Source::Supplied(cert, key) => {
            let (pem, key_bytes) = read_supplied(&cert, &key).await?;
            Ok((pem, key_bytes, stamp(&cert, &key)))
        }
        Source::SelfSigned => {
            let (pem, key) = self_signed(hostname, ips).await?;
            Ok((pem, key, None))
        }
    }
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
            let not_after = OffsetDateTime::from_unix_timestamp(cert.validity().not_after.timestamp())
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
    *ACTIVE.write() = Some(Active { pem, fingerprint, supplied, not_after, names, stamp });
    Ok(())
}

pub async fn load(hostname: &str, ips: &[Ipv4Addr]) -> Result<RustlsConfig> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let (pem, key, stamp) = current(hostname, ips).await?;
    let config = RustlsConfig::from_pem(pem.as_bytes().to_vec(), key).await?;
    let supplied = matches!(source()?, Source::Supplied(..));
    remember(pem, stamp, supplied)?;
    let _ = LISTENER.set(Listener { config: config.clone(), hostname: hostname.into(), ips: ips.to_vec() });
    Ok(config)
}

/// Swap the running listener to whatever certificate is configured now.
/// A no-op when the HTTPS listener is off.
pub async fn apply() -> Result<()> {
    let Some(listener) = LISTENER.get() else { return Ok(()) };
    let (pem, key, stamp) = current(&listener.hostname, &listener.ips).await?;
    listener.config.reload_from_pem(pem.as_bytes().to_vec(), key).await?;
    let supplied = matches!(source()?, Source::Supplied(..));
    remember(pem, stamp, supplied)
}

/// Pick up renewed certificates (certbot, acme.sh, a proxy's export) without a restart.
pub fn watch() {
    tokio::spawn(async {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
            let Ok(Source::Supplied(cert, key)) = source() else { continue };
            let seen = ACTIVE.read().as_ref().and_then(|a| a.stamp);
            if stamp(&cert, &key).is_none_or(|now| Some(now) == seen) {
                continue;
            }
            match apply().await {
                Ok(()) => logger::write("info", "server", "Reloaded the HTTPS certificate", None),
                Err(err) => logger::write("warn", "server", "Could not reload the HTTPS certificate", Some(json!({ "message": format!("{err:#}") }))),
            }
        }
    });
}

//! The active LAN HTTPS certificate and the installation's persisted key pair.

use std::fs;
use std::net::{IpAddr, Ipv4Addr};
use std::path::Path;

use anyhow::{Context, Result, bail};
use axum_server::tls_rustls::RustlsConfig;
use rcgen::{
    CertificateParams, DnType, ExtendedKeyUsagePurpose, IsCa, KeyPair, KeyUsagePurpose,
    SerialNumber,
};
use sha2::{Digest, Sha256};
use time::{Duration, OffsetDateTime};
use x509_parser::{extensions::GeneralName, pem::parse_x509_pem};

use crate::paths;

static CERTIFICATE: std::sync::OnceLock<Certificate> = std::sync::OnceLock::new();

struct Certificate {
    pem: String,
    fingerprint: String,
}

pub fn certificate_pem() -> Option<&'static str> {
    CERTIFICATE.get().map(|cert| cert.pem.as_str())
}

pub fn fingerprint() -> Option<&'static str> {
    CERTIFICATE.get().map(|cert| cert.fingerprint.as_str())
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

pub async fn load(hostname: &str, ips: &[Ipv4Addr]) -> Result<RustlsConfig> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let data = paths::data_dir();
    let cert_path = data.join("lan-certificate.pem");
    let key_path = data.join("lan-key.pem");
    let supplied_cert = std::env::var_os("FLUX_TLS_CERT").filter(|v| !v.is_empty());
    let supplied_key = std::env::var_os("FLUX_TLS_KEY").filter(|v| !v.is_empty());
    let (pem, config) = match (supplied_cert, supplied_key) {
        (Some(cert), Some(key)) => {
            let pem = fs::read_to_string(cert).context("Read FLUX_TLS_CERT")?;
            let key = fs::read(key).context("Read FLUX_TLS_KEY")?;
            let config = RustlsConfig::from_pem(pem.as_bytes().to_vec(), key).await?;
            (pem, config)
        }
        (None, None) => {
            if let (Ok(pem), Ok(key)) = (fs::read_to_string(&cert_path), fs::read(&key_path))
                && reusable(&pem, ips)
                && let Ok(config) = RustlsConfig::from_pem(pem.as_bytes().to_vec(), key).await
            {
                (pem, config)
            } else {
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
                let config =
                    RustlsConfig::from_pem(pem.as_bytes().to_vec(), key.as_bytes().to_vec())
                        .await?;
                write_private(&key_path, &key)?;
                write_private(&cert_path, &pem)?;
                (pem, config)
            }
        }
        _ => bail!("Set both FLUX_TLS_CERT and FLUX_TLS_KEY."),
    };
    let (_, cert) = parse_x509_pem(pem.as_bytes())
        .map_err(|err| anyhow::anyhow!("Invalid LAN certificate: {err}"))?;
    let fingerprint = Sha256::digest(cert.contents)
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect::<Vec<_>>()
        .join(":");
    let _ = CERTIFICATE.set(Certificate { pem, fingerprint });
    Ok(config)
}

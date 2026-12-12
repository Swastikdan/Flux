//! Loads the configured certificate pair or maintains the local LAN certificate.

use std::fs;
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use anyhow::{Context, Result, bail};
use axum_server::tls_rustls::RustlsConfig;
use rcgen::{
    CertificateParams, DnType, ExtendedKeyUsagePurpose, IsCa, KeyPair, KeyUsagePurpose,
    SerialNumber,
};
use time::{Duration, OffsetDateTime};
use x509_parser::{extensions::GeneralName, pem::parse_x509_pem};

use crate::{config, paths};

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

pub(super) enum Source {
    SelfSigned,
    Supplied(PathBuf, PathBuf),
}

/// `FLUX_TLS_CERT`/`FLUX_TLS_KEY` win over the saved certificate paths.
pub(super) fn source() -> Result<Source> {
    let env = |key| {
        std::env::var_os(key)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    };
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

pub(super) fn stamp(cert: &Path, key: &Path) -> Option<(SystemTime, SystemTime)> {
    let modified = |p: &Path| fs::metadata(p).and_then(|m| m.modified()).ok();
    Some((modified(cert)?, modified(key)?))
}

/// Read a supplied pair and check that rustls accepts it.
pub async fn read_supplied(cert: &Path, key: &Path) -> Result<(String, Vec<u8>)> {
    let pem =
        fs::read_to_string(cert).with_context(|| format!("Could not read {}", cert.display()))?;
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
        && RustlsConfig::from_pem(pem.as_bytes().to_vec(), key.clone())
            .await
            .is_ok()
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

pub(super) async fn current(
    hostname: &str,
    ips: &[Ipv4Addr],
) -> Result<(String, Vec<u8>, Option<(SystemTime, SystemTime)>)> {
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

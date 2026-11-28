//! LAN HTTPS certificate. The Bun server generates a self-signed certificate
//! under the data directory; this reads the same files so a paired device's
//! trust survives the switch. Generating new certificates is ported later.

use std::path::PathBuf;

use sha2::{Digest, Sha256};

use crate::paths;

fn dir() -> PathBuf {
    paths::data_dir().join("tls")
}

pub fn certificate_pem() -> Option<String> {
    std::fs::read_to_string(dir().join("cert.pem")).ok()
}

/// SHA-256 of the certificate's DER bytes, colon-separated upper hex.
pub fn fingerprint() -> Option<String> {
    use base64::Engine;
    let pem = certificate_pem()?;
    let body: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
    let der = base64::engine::general_purpose::STANDARD.decode(body).ok()?;
    let digest = Sha256::digest(der);
    Some(digest.iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":"))
}

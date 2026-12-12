//! Trust for a Flux Server's generated LAN certificate.
//!
//! The server signs its LAN HTTPS listener with a self-signed certificate that
//! no public root covers. After the owner confirms its SHA-256 fingerprint, that
//! exact certificate is trusted on top of the normal roots, for API requests
//! here and (through a CA file) for mpv streams.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};

use base64::Engine;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::client::WebPkiServerVerifier;
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{DigitallySignedStruct, Error, RootCertStore, SignatureScheme};

/// A server certificate the user has seen or trusted.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PeerCertificate {
    pub fingerprint: String,
    pub der: Vec<u8>,
}

impl PeerCertificate {
    pub fn pem(&self) -> String {
        let body = base64::engine::general_purpose::STANDARD.encode(&self.der);
        let lines = body
            .as_bytes()
            .chunks(64)
            .map(|line| String::from_utf8_lossy(line).into_owned())
            .collect::<Vec<_>>();
        format!(
            "-----BEGIN CERTIFICATE-----\n{}\n-----END CERTIFICATE-----\n",
            lines.join("\n")
        )
    }

    pub fn from_pem(pem: &str) -> Option<Self> {
        let body: String = pem
            .lines()
            .filter(|line| !line.starts_with("-----"))
            .collect();
        let der = base64::engine::general_purpose::STANDARD
            .decode(body.trim())
            .ok()?;
        Some(Self {
            fingerprint: fingerprint(&der),
            der,
        })
    }
}

#[derive(Default)]
struct State {
    trusted: Vec<PeerCertificate>,
    /// The last certificate a server presented that nothing trusted.
    rejected: Option<PeerCertificate>,
}

fn state() -> &'static Mutex<State> {
    static STATE: OnceLock<Mutex<State>> = OnceLock::new();
    STATE.get_or_init(Mutex::default)
}

pub fn fingerprint(der: &[u8]) -> String {
    ring::digest::digest(&ring::digest::SHA256, der)
        .as_ref()
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect::<Vec<_>>()
        .join(":")
}

pub fn trust(certificate: PeerCertificate) {
    let mut state = state()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if !state.trusted.contains(&certificate) {
        state.trusted.push(certificate);
    }
}

/// The certificate behind the most recent "unknown issuer" failure, once.
pub fn take_rejected() -> Option<PeerCertificate> {
    state()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .rejected
        .take()
}

/// Writes the trusted certificate for mpv's `tls-ca-file`.
pub fn ca_file(certificate: &PeerCertificate) -> std::io::Result<PathBuf> {
    let path = std::env::temp_dir().join(format!(
        "flux-server-{}.pem",
        &certificate.fingerprint.replace(':', "")[..16]
    ));
    std::fs::write(&path, certificate.pem())?;
    Ok(path)
}

pub fn client_config() -> Arc<rustls::ClientConfig> {
    static CONFIG: OnceLock<Arc<rustls::ClientConfig>> = OnceLock::new();
    CONFIG
        .get_or_init(|| {
            let provider = Arc::new(rustls::crypto::ring::default_provider());
            let roots = RootCertStore {
                roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
            };
            let inner =
                WebPkiServerVerifier::builder_with_provider(Arc::new(roots), provider.clone())
                    .build()
                    .expect("web PKI verifier");
            let config = rustls::ClientConfig::builder_with_provider(provider)
                .with_safe_default_protocol_versions()
                .expect("TLS versions")
                .dangerous()
                .with_custom_certificate_verifier(Arc::new(PinnedVerifier { inner }))
                .with_no_client_auth();
            Arc::new(config)
        })
        .clone()
}

#[derive(Debug)]
struct PinnedVerifier {
    inner: Arc<WebPkiServerVerifier>,
}

impl ServerCertVerifier for PinnedVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, Error> {
        match self
            .inner
            .verify_server_cert(end_entity, intermediates, server_name, ocsp, now)
        {
            Ok(verified) => Ok(verified),
            Err(error) => {
                let peer = PeerCertificate {
                    fingerprint: fingerprint(end_entity),
                    der: end_entity.to_vec(),
                };
                let mut state = state()
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                if state
                    .trusted
                    .iter()
                    .any(|trusted| trusted.fingerprint == peer.fingerprint)
                {
                    return Ok(ServerCertVerified::assertion());
                }
                state.rejected = Some(peer);
                Err(error)
            }
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        self.inner.verify_tls12_signature(message, cert, dss)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        self.inner.verify_tls13_signature(message, cert, dss)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.inner.supported_verify_schemes()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pem_round_trips_and_keeps_the_fingerprint() {
        let der = vec![0x30, 0x03, 0x02, 0x01, 0x05];
        let cert = PeerCertificate {
            fingerprint: fingerprint(&der),
            der,
        };
        assert_eq!(PeerCertificate::from_pem(&cert.pem()), Some(cert.clone()));
        assert_eq!(cert.fingerprint.len(), 32 * 3 - 1);
    }
}

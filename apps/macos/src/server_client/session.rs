//! The signed-in Flux Server session for this local profile.

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

use crate::credentials::CredentialFile;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ServerUser {
    pub id: i64,
    pub username: String,
    #[serde(default)]
    pub role: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ServerDevice {
    pub id: String,
    #[serde(default)]
    pub name: String,
}

/// A signed-in server: address, bearer token, account and device.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ServerSession {
    pub address: String,
    pub server_id: String,
    pub token: String,
    pub user: ServerUser,
    pub device: ServerDevice,
    /// PEM of the server's LAN certificate, when the user trusted it by fingerprint.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub certificate: Option<String>,
}

impl ServerSession {
    fn file() -> CredentialFile {
        CredentialFile::new(&crate::catalog::data_dir(), "server.json")
    }

    pub fn load() -> Option<Self> {
        let json = Self::file().read().ok()??;
        serde_json::from_str(&json).ok()
    }

    pub fn save(&self) -> Result<()> {
        Self::file()
            .save(&serde_json::to_vec(self)?)
            .context("Couldn’t save the server session.")
    }

    pub fn clear() -> Result<()> {
        Self::file().clear()
    }

    pub fn trusted_certificate(&self) -> Option<crate::server_trust::PeerCertificate> {
        self.certificate
            .as_deref()
            .and_then(crate::server_trust::PeerCertificate::from_pem)
    }
}

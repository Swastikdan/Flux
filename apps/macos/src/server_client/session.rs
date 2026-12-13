//! The signed-in Flux Server session, stored in Keychain and read at most
//! once per launch.

use std::sync::Mutex;

use anyhow::{anyhow, Result};
use security_framework::passwords::{
    delete_generic_password, get_generic_password, set_generic_password,
};
use serde::{Deserialize, Serialize};

const SERVICE: &str = "com.flux.client.server";
const ACCOUNT: &str = "active";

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

/// Keychain asks before every read by a binary it doesn't trust yet, so the
/// session is read at most once per launch and kept in step with save/clear.
static CACHED: Mutex<Option<Option<ServerSession>>> = Mutex::new(None);

/// Self-test runs are unsigned dev builds, so Keychain would prompt for the
/// real session on every launch. They run signed out and leave it untouched.
static KEYCHAIN_OFF: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Runs this launch signed out without touching Keychain (self-tests).
pub fn skip_keychain() {
    KEYCHAIN_OFF.store(true, std::sync::atomic::Ordering::Relaxed);
}

pub(crate) fn keychain_off() -> bool {
    KEYCHAIN_OFF.load(std::sync::atomic::Ordering::Relaxed)
}

impl ServerSession {
    pub fn load() -> Option<Self> {
        let mut cached = CACHED.lock().unwrap_or_else(|poison| poison.into_inner());
        cached
            .get_or_insert_with(|| {
                if keychain_off() {
                    return None;
                }
                let bytes = get_generic_password(SERVICE, ACCOUNT).ok()?;
                serde_json::from_slice(&bytes).ok()
            })
            .clone()
    }

    pub fn save(&self) -> Result<()> {
        if !keychain_off() {
            let bytes = serde_json::to_vec(self)?;
            set_generic_password(SERVICE, ACCOUNT, &bytes).map_err(|error| {
                anyhow!("Couldn’t save the server session in Keychain: {error}")
            })?;
        }
        *CACHED.lock().unwrap_or_else(|poison| poison.into_inner()) = Some(Some(self.clone()));
        Ok(())
    }

    pub fn clear() {
        if !keychain_off() {
            let _ = delete_generic_password(SERVICE, ACCOUNT);
        }
        *CACHED.lock().unwrap_or_else(|poison| poison.into_inner()) = Some(None);
    }

    pub fn trusted_certificate(&self) -> Option<crate::server_trust::PeerCertificate> {
        self.certificate
            .as_deref()
            .and_then(crate::server_trust::PeerCertificate::from_pem)
    }
}

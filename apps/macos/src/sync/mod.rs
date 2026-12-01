//! Flux Sync for the Mac: watch progress and the watchlist, shared with the
//! other Flux apps through any backend that speaks the protocol in
//! `docs/SYNC.md` (the reference one signs in with Clerk).
//!
//! Off until the person signs in. Local edits land in a coalesced outbox in
//! the catalog database (`Catalog::queue_sync`); a background thread pushes
//! them and pulls everyone else's in one round trip, applies remote records
//! last-writer-wins, and parks records for titles this Mac does not have yet
//! until a later scan adds them. Records are keyed by what a title *is*
//! (`tmdb:movie:603`, `name:tv:some-show:s1e2`), the same keys
//! `packages/sync-client/src/keys.ts` produces, so every app agrees on them.
//!
//! - [`keys`]: sync keys and the local [`keys::Index`].
//! - [`client`]: the HTTP protocol client.
//! - [`records`]: outbox, apply and one sync round.
//! - [`service`]: sign-in and the background engine the UI talks to.

mod client;
mod keys;
mod records;
mod service;
#[cfg(test)]
mod tests;

use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::catalog::Catalog;
pub use client::normalize_url;
pub use service::{Phase, SyncService};

pub(super) const PROTOCOL: u64 = 1;
/// Settings key holding this Mac's sync [`Config`].
pub const CONFIG_SETTING: &str = "sync_config";
pub(super) const STATE_SETTING: &str = "sync_state";
/// A build can pre-fill the server field, like the mobile app.
const DEFAULT_URL: Option<&str> = option_env!("FLUX_SYNC_URL");

/// The connected Flux Server's built-in sync endpoint, trusting its pinned
/// LAN certificate for sync requests too.
pub(super) fn connected_server() -> Option<(String, crate::server_client::ServerSession)> {
    if cfg!(test) {
        return None;
    }
    let session = crate::server_client::ServerSession::load()?;
    if let Some(certificate) = session.trusted_certificate() {
        crate::server_trust::trust(certificate);
    }
    let url = normalize_url(&format!("{}/sync", session.address.trim_end_matches('/'))).ok()?;
    Some((url, session))
}

/// The hosted Flux Sync service this build was made for (`FLUX_SYNC_URL`).
pub fn hosted_url() -> Option<String> {
    DEFAULT_URL.map(str::trim).filter(|u| !u.is_empty()).and_then(|u| normalize_url(u).ok())
}

/// Server field default: the connected Flux Server, else the build's hosted service.
pub fn default_url() -> Option<String> {
    connected_server().map(|(url, _)| url).or_else(hosted_url)
}

/// Unix time in milliseconds.
pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

// MARK: Stored state

/// This Mac's sync sign-in: server, device and account.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Config {
    pub url: String,
    pub device_id: String,
    pub user_id: Option<String>,
    pub linked_at: i64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(super) struct State {
    pub(super) cursor: Option<String>,
    /// Server clock minus local clock, from the last round trip.
    pub(super) clock_offset: i64,
    pub(super) last_sync_at: Option<i64>,
}

pub(super) fn load<T: for<'de> Deserialize<'de>>(catalog: &Catalog, key: &str) -> Option<T> {
    catalog.setting(key).and_then(|raw| serde_json::from_str(&raw).ok())
}

pub(super) fn store<T: Serialize>(catalog: &Catalog, key: &str, value: &T) {
    if let Ok(raw) = serde_json::to_string(value) {
        catalog.set_setting(key, &raw);
    }
}

/// The saved sign-in, when this Mac is signed in to sync.
pub fn config(catalog: &Catalog) -> Option<Config> {
    load(catalog, CONFIG_SETTING)
}

/// "Just now", "12 min ago", "3 h ago", "2 days ago", like the mobile app.
pub fn since(at_ms: i64) -> String {
    let seconds = ((now_ms() - at_ms) / 1000).max(0);
    match seconds {
        0..=59 => "Just now".into(),
        60..=3599 => format!("{} min ago", seconds / 60),
        3600..=86_399 => format!("{} h ago", seconds / 3600),
        _ => match seconds / 86_400 {
            1 => "Yesterday".into(),
            days => format!("{days} days ago"),
        },
    }
}

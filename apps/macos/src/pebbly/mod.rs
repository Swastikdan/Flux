//! Pebbly Sync for macOS: watchlist, watch status (`watch-later` /
//! `watching` / `done` / `dropped`), and collections synced with Pebbly
//! (`https://pebbly.swastik.workers.dev`), matching the mobile app.

pub mod client;
mod service;
#[cfg(test)]
mod tests;

use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::catalog::Catalog;

pub use client::{
    base_url, PebblyCollection, PebblyCollectionChange, PebblyItem, PebblyPlaybackProgress,
    PebblyPlaybackProgressPush, PebblyPushItem,
};
pub use service::{PebblyService, Phase};

pub const CONFIG_SETTING: &str = "pebbly_config";
pub(super) const STATE_SETTING: &str = "pebbly_state";

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub url: String,
    pub linked_at: i64,
    pub last_sync_at: Option<i64>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct StoredState {
    #[serde(default)]
    pub(super) items: Vec<PebblyItem>,
    #[serde(default)]
    pub(super) pending: Vec<PebblyPushItem>,
    #[serde(default)]
    pub(super) collections: Option<Vec<PebblyCollection>>,
    #[serde(default)]
    pub(super) collection_queue: Vec<PebblyCollectionChange>,
    /// Maps Pebbly collection id -> local SQLite `collections.id`.
    #[serde(default)]
    pub(super) collection_map: std::collections::HashMap<String, i64>,
    #[serde(default)]
    pub(super) progress_queue: Vec<PebblyPlaybackProgressPush>,
    /// Last seen Pebbly progress timestamp (ms epoch) keyed by `movie:ID` / `tv:ID`.
    #[serde(default)]
    pub(super) progress_at: std::collections::HashMap<String, i64>,
}

pub(super) fn load<T: for<'de> Deserialize<'de>>(catalog: &Catalog, key: &str) -> Option<T> {
    catalog
        .setting(key)
        .and_then(|raw| serde_json::from_str(&raw).ok())
}

pub(super) fn store<T: Serialize>(catalog: &Catalog, key: &str, value: &T) {
    if let Ok(raw) = serde_json::to_string(value) {
        catalog.set_setting(key, &raw);
    }
}

pub fn config(catalog: &Catalog) -> Option<Config> {
    load(catalog, CONFIG_SETTING)
}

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

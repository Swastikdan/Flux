//! Centralized external service URLs, background intervals, limits, and the
//! shared pooled HTTP client for `flux-server`.
//!
//! Every external endpoint can be overridden via `FLUX_*` environment variables
//! so deployments, mirrors, and tests never require source edits.

use std::env;
use std::time::Duration;

use once_cell::sync::Lazy;

pub const SUBTITLE_MAX_BYTES: usize = 2 * 1024 * 1024;
pub const INTRODB_TIMEOUT: Duration = Duration::from_millis(2500);
pub const SUBTITLE_TIMEOUT: Duration = Duration::from_secs(10);
pub const TMDB_TIMEOUT: Duration = Duration::from_secs(20);
pub const ARTWORK_TIMEOUT: Duration = Duration::from_secs(30);

const DEFAULT_TMDB_API: &str = "https://api.themoviedb.org/3";
const DEFAULT_TMDB_IMAGES: &str = "https://image.tmdb.org/t/p/original";
const DEFAULT_INTRODB: &str = "https://api.introdb.app/segments";
const DEFAULT_THEINTRODB: &str = "https://api.theintrodb.org/v4/media";
const DEFAULT_SKIPDB: &str = "https://api.skipdb.tv/api/segments";
const DEFAULT_OPENSUBTITLES: &str = "https://opensubtitles-v3.strem.io/subtitles";
const DEFAULT_SCAN_INITIAL_DELAY_SECS: u64 = 120;
const DEFAULT_SCAN_INTERVAL_SECS: u64 = 15 * 60;

static HTTP_CLIENT: Lazy<reqwest::Client> = Lazy::new(|| {
    reqwest::Client::builder()
        .timeout(ARTWORK_TIMEOUT)
        .user_agent(format!("Flux/{}", crate::APP_VERSION))
        .pool_max_idle_per_host(6)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            let url = attempt.url();
            let downgrade = url.scheme() == "http"
                && attempt.previous().iter().any(|previous| previous.scheme() == "https");
            if attempt.previous().len() >= 5 || downgrade
                || !matches!(url.scheme(), "http" | "https")
                || !url.username().is_empty() || url.password().is_some()
            {
                attempt.error("Rejected external redirect")
            } else {
                attempt.follow()
            }
        }))
        .build()
        .expect("shared reqwest http client")
});

/// Shared pooled HTTP client with connection reuse across TMDB, artwork,
/// IntroDB, and OpenSubtitles requests. Pass per-request `.timeout(...)` when
/// tighter bounds are required.
pub fn client() -> &'static reqwest::Client {
    &HTTP_CLIENT
}

fn env_url(keys: &[&str], default: &str) -> String {
    for key in keys {
        if let Ok(val) = env::var(key) {
            let trimmed = val.trim().trim_end_matches('/');
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
    }
    default.to_string()
}

pub fn tmdb_api_base() -> String {
    env_url(
        &["FLUX_TMDB_API_URL", "VITE_PUBLIC_TMDB_API_URL"],
        DEFAULT_TMDB_API,
    )
}

pub fn tmdb_image_base() -> String {
    env_url(&["FLUX_TMDB_IMAGE_URL"], DEFAULT_TMDB_IMAGES)
}

pub fn introdb_url() -> String {
    env_url(&["FLUX_INTRODB_URL"], DEFAULT_INTRODB)
}

pub fn theintrodb_url() -> String {
    env_url(&["FLUX_THEINTRODB_URL"], DEFAULT_THEINTRODB)
}

pub fn skipdb_url() -> String {
    env_url(&["FLUX_SKIPDB_URL"], DEFAULT_SKIPDB)
}

pub fn opensubtitles_base() -> String {
    env_url(&["FLUX_OPENSUBTITLES_URL"], DEFAULT_OPENSUBTITLES)
}

pub fn scan_initial_delay() -> Duration {
    let secs = env::var("FLUX_SCAN_INITIAL_DELAY_SECS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(DEFAULT_SCAN_INITIAL_DELAY_SECS);
    Duration::from_secs(secs)
}

pub fn scan_interval() -> Duration {
    let secs = env::var("FLUX_SCAN_INTERVAL_SECS")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .filter(|&s| s >= 60)
        .unwrap_or(DEFAULT_SCAN_INTERVAL_SECS);
    Duration::from_secs(secs)
}

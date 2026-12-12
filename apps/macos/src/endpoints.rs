//! Centralized external service URLs, timeouts, and shared pooled `ureq::Agent`s
//! for the macOS native app. Every external endpoint supports `FLUX_*` env overrides.

use std::env;
use std::sync::OnceLock;
use std::time::Duration;

pub const DEFAULT_SERVER_ADDRESS: &str = "http://127.0.0.1:8765";
pub const SUBTITLE_MAX_BYTES: usize = 2 * 1024 * 1024;
pub const MARKER_TIMEOUT: Duration = Duration::from_millis(2500);
pub const TMDB_TIMEOUT: Duration = Duration::from_secs(12);
pub const SUBTITLE_SEARCH_TIMEOUT: Duration = Duration::from_secs(15);
pub const SUBTITLE_DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(20);
pub const UPDATE_CHECK_TIMEOUT: Duration = Duration::from_secs(10);

const DEFAULT_TMDB_API: &str = "https://api.themoviedb.org/3";
const DEFAULT_TMDB_IMAGES: &str = "https://image.tmdb.org/t/p/original";
const DEFAULT_INTRODB: &str = "https://api.introdb.app/segments";
const DEFAULT_THEINTRODB: &str = "https://api.theintrodb.org/v4/media";
const DEFAULT_SKIPDB: &str = "https://api.skipdb.tv/api/segments";
const DEFAULT_OPENSUBTITLES: &str = "https://opensubtitles-v3.strem.io/subtitles";
const DEFAULT_RELEASES_API: &str = "https://api.github.com/repos/Swastikdan/Flux/releases";
const DEFAULT_RELEASES_DOWNLOADS: &str = "https://github.com/Swastikdan/Flux/releases/download";

static NO_REDIRECT_AGENT: OnceLock<ureq::Agent> = OnceLock::new();
static STANDARD_AGENT: OnceLock<ureq::Agent> = OnceLock::new();

/// Shared connection-pooled HTTP agent with redirects disabled (TMDB, markers, subtitles).
pub fn no_redirect_agent() -> ureq::Agent {
    NO_REDIRECT_AGENT
        .get_or_init(|| {
            ureq::AgentBuilder::new()
                .redirects(0)
                .timeout(TMDB_TIMEOUT)
                .build()
        })
        .clone()
}

/// Shared connection-pooled HTTP agent with standard redirect handling (update checks).
pub fn standard_agent() -> ureq::Agent {
    STANDARD_AGENT
        .get_or_init(|| {
            ureq::AgentBuilder::new()
                .timeout(UPDATE_CHECK_TIMEOUT)
                .build()
        })
        .clone()
}

fn env_url(key: &str, default: &str) -> String {
    env::var(key)
        .ok()
        .map(|v| v.trim().trim_end_matches('/').to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| default.to_string())
}

pub fn tmdb_api_base() -> String {
    env_url("FLUX_TMDB_API_URL", DEFAULT_TMDB_API)
}

pub fn tmdb_image_base() -> String {
    env_url("FLUX_TMDB_IMAGE_URL", DEFAULT_TMDB_IMAGES)
}

pub fn introdb_url() -> String {
    env_url("FLUX_INTRODB_URL", DEFAULT_INTRODB)
}

pub fn theintrodb_url() -> String {
    env_url("FLUX_THEINTRODB_URL", DEFAULT_THEINTRODB)
}

pub fn skipdb_url() -> String {
    env_url("FLUX_SKIPDB_URL", DEFAULT_SKIPDB)
}

pub fn opensubtitles_base() -> String {
    env_url("FLUX_OPENSUBTITLES_URL", DEFAULT_OPENSUBTITLES)
}

pub fn releases_api() -> String {
    env_url("FLUX_RELEASES_API", DEFAULT_RELEASES_API)
}

pub fn releases_downloads() -> String {
    env_url("FLUX_RELEASES_DOWNLOAD_URL", DEFAULT_RELEASES_DOWNLOADS)
}

pub fn default_server_address() -> String {
    env_url("FLUX_DEFAULT_SERVER", DEFAULT_SERVER_ADDRESS)
}

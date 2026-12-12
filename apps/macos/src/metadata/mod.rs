//! Optional TMDB metadata and artwork for the local catalog, plus the
//! community IntroDB skip markers that need a matched IMDb id.
//!
//! Mirrors the Flux server pipeline (`apps/server/src/tmdb.rs`,
//! `skip-segments.ts`) and the shared local-metadata fetch
//! (`packages/local-library/src/metadata.ts`):
//!
//! - Bearer auth with a read-access token the user pastes into Settings
//!   (macOS Keychain, or `FLUX_TMDB_TOKEN` for development).
//! - SQLite response cache: 24 h for search, 7 d for details. Stale rows keep
//!   serving offline; only ancient search rows are pruned.
//! - ~1 request/second throttle and bounded retries on 429/5xx.
//! - Artwork downloaded once into the app data directory and never re-fetched
//!   while the file exists, so everything works offline after the first run.
//! - Manual matches win over automatic ones and survive rescans.
//!
//! Network is strictly opt-in: with no token the whole module is inert and
//! the catalog keeps working from filenames and sidecar artwork.
//!
//! - [`tmdb`]: the cached, throttled API client.
//! - [`enrich`]: matching titles and storing their details and artwork.
//! - [`markers`]: IntroDB skip markers.
//! - [`subtitles`]: online subtitle search and download.

mod enrich;
mod markers;
mod subtitles;
#[cfg(test)]
mod tests;
mod tmdb;

use std::time::Duration;

use crate::catalog::Catalog;
pub use enrich::{enrich_missing, enrich_title, refresh_metadata};
pub use markers::{clamp_window, fetch_skipdb, fetch_theintrodb, refresh_marker_file, refresh_markers};
pub use subtitles::{download_subtitle, search_subtitles, SubtitleResult};
pub use tmdb::Tmdb;

pub(super) const API_BASE: &str = "https://api.themoviedb.org/3";
pub(super) const IMAGE_BASE: &str = "https://image.tmdb.org/t/p/original";
/// Minimum gap between TMDB requests (about one per second).
pub const MIN_GAP_MS: u64 = 1050;

pub(super) fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// TMDB token, with an environment override for dev/tests.
pub fn token(catalog: &Catalog) -> Option<String> {
    std::env::var("FLUX_TMDB_TOKEN")
        .ok()
        .filter(|t| !t.trim().is_empty())
        .or_else(|| catalog.stored_tmdb_token())
        .or_else(bundled_token)
}

/// The TMDB token compiled into this build, if the build had one.
pub fn bundled_token() -> Option<String> {
    option_env!("FLUX_BUNDLED_TMDB_TOKEN").map(str::to_string).filter(|t| !t.trim().is_empty())
}

/// The TMDB HTTP agent: no redirects, 12 s timeout.
pub(super) fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().redirects(0).timeout(Duration::from_secs(12)).build()
}

/// Checks a TMDB read-access token against `/configuration`.
pub fn verify_token(token: &str) -> std::result::Result<(), String> {
    match agent().get(&format!("{API_BASE}/configuration")).set("Authorization", &format!("Bearer {}", token.trim())).call() {
        Ok(response) if response.status() == 200 => Ok(()),
        Ok(response) => Err(format!("TMDB answered {}. Try again later.", response.status())),
        Err(ureq::Error::Status(401, _)) => Err("TMDB rejected this token. Use the API Read Access Token (v4).".into()),
        Err(ureq::Error::Status(code, _)) => Err(format!("TMDB answered {code}. Try again later.")),
        Err(_) => Err("Couldn't reach TMDB. Check your connection.".into()),
    }
}

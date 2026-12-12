//! [`Tmdb`]: the throttled, cached TMDB API client.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{anyhow, Result};
use parking_lot::Mutex;
use rusqlite::{Connection, OptionalExtension};
use serde_json::Value;

use super::{agent, now_ms, token, MIN_GAP_MS};
use crate::catalog::Catalog;
use crate::endpoints;

const SEARCH_TTL_MS: i64 = 24 * 3600_000;
pub(super) const DETAIL_TTL_MS: i64 = 7 * 24 * 3600_000;
const RETRYABLE: [u16; 6] = [418, 429, 500, 502, 503, 504];

/// TMDB client sharing the catalog database for its response cache.
pub struct Tmdb {
    pub(super) agent: ureq::Agent,
    token: Option<String>,
    db: Arc<Mutex<Connection>>,
    last_request: AtomicU64,
    language: String,
    pub(super) region: String,
}

impl Tmdb {
    pub fn new(catalog: &Catalog) -> Self {
        Self {
            agent: agent(),
            token: token(catalog),
            db: catalog.db_handle(),
            last_request: AtomicU64::new(0),
            language: catalog
                .setting("metadata_language")
                .unwrap_or_else(|| "en-US".into()),
            region: catalog
                .setting("metadata_region")
                .unwrap_or_else(|| "US".into()),
        }
    }

    #[cfg(test)]
    pub(super) fn with_db(db: Arc<Mutex<Connection>>) -> Self {
        Self {
            agent: agent(),
            token: None,
            db,
            last_request: AtomicU64::new(0),
            language: "en-US".into(),
            region: "US".into(),
        }
    }

    pub fn has_token(&self) -> bool {
        self.token.is_some()
    }

    /// GET an api.themoviedb.org path with cache + throttle + retries. An
    /// offline failure falls back to a stale cached body when one exists.
    pub fn request(&self, path: &str, ttl_ms: i64) -> Result<Value> {
        let url = format!("{}{path}", endpoints::tmdb_api_base());
        let key = cache_key(&url);
        if let Some(hit) = self.cache_get(key, path, true) {
            return Ok(hit);
        }
        match self.request_live(&url) {
            Ok(body) => {
                let value: Value = serde_json::from_str(&body)?;
                self.cache_put(key, path, &body, ttl_ms);
                Ok(value)
            }
            Err(error) => self.cache_get(key, path, false).ok_or(error),
        }
    }

    fn request_live(&self, url: &str) -> Result<String> {
        let token = self.token.as_deref().ok_or_else(|| anyhow!("no-token"))?;
        let mut body = None;
        for attempt in 0..=2u32 {
            let gap = (self.last_request.load(Ordering::Relaxed) + MIN_GAP_MS)
                .saturating_sub(now_ms() as u64);
            if gap > 0 {
                std::thread::sleep(Duration::from_millis(gap));
            }
            self.last_request.store(now_ms() as u64, Ordering::Relaxed);
            match self
                .agent
                .get(url)
                .set("Authorization", &format!("Bearer {token}"))
                .set("accept", "application/json")
                .call()
            {
                Ok(response) if response.status() == 200 => {
                    body = Some(response.into_string()?);
                    break;
                }
                Err(ureq::Error::Status(code, response)) if RETRYABLE.contains(&code) => {
                    if attempt == 2 {
                        return Err(anyhow!("TMDB responded {code}"));
                    }
                    let retry_after = response
                        .header("retry-after")
                        .and_then(|v| v.parse::<u64>().ok())
                        .unwrap_or(60);
                    let backoff = if code == 429 {
                        retry_after.saturating_mul(1000)
                    } else {
                        500 * 2u64.pow(attempt)
                    };
                    std::thread::sleep(Duration::from_millis(backoff.min(15_000)));
                }
                Ok(response) => return Err(anyhow!("TMDB responded {}", response.status())),
                Err(ureq::Error::Status(code, _)) => return Err(anyhow!("TMDB responded {code}")),
                Err(error) => return Err(anyhow!(error.to_string())),
            }
        }
        body.ok_or_else(|| anyhow!("no response body"))
    }

    pub(super) fn cache_get(&self, key: u64, endpoint: &str, fresh: bool) -> Option<Value> {
        let row: String = self.db.lock().query_row(
            "SELECT body FROM tmdb_cache WHERE key = ?1 AND endpoint = ?2 AND (?3 = 0 OR expires_at > ?4)",
            rusqlite::params![key as i64, endpoint, fresh, now_ms()],
            |row| row.get(0),
        ).optional().ok().flatten()?;
        serde_json::from_str(&row).ok()
    }

    pub(super) fn cache_put(&self, key: u64, endpoint: &str, body: &str, ttl_ms: i64) {
        let _ = self.db.lock().execute(
            "INSERT INTO tmdb_cache(key, endpoint, body, expires_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(key) DO UPDATE SET body = excluded.body, endpoint = excluded.endpoint, expires_at = excluded.expires_at",
            rusqlite::params![key as i64, endpoint, body, now_ms() + ttl_ms],
        );
    }

    /// Drop expired search rows; details stay forever for offline use.
    pub fn prune(&self) {
        let _ = self.db.lock().execute(
            "DELETE FROM tmdb_cache WHERE endpoint LIKE '/search/%' AND expires_at < ?1",
            rusqlite::params![now_ms() - 30 * 24 * 3600_000],
        );
    }

    /// Search results, trying with the year first, then without, then with the
    /// simplified title (PRD 5.4 fallback chain).
    pub fn search(&self, kind: &str, query: &str, year: Option<u32>) -> Result<Vec<Value>> {
        let mut attempts = Vec::new();
        let mut push = |query: &str, year: Option<u32>| {
            let year_param = year
                .map(|year| {
                    if kind == "tv" {
                        format!("&first_air_date_year={year}")
                    } else {
                        format!("&year={year}")
                    }
                })
                .unwrap_or_default();
            let region = if kind == "movie" {
                format!("&region={}", url_encode(&self.region))
            } else {
                String::new()
            };
            attempts.push(format!(
                "/search/{kind}?query={}&include_adult=false{region}{year_param}",
                url_encode(query)
            ));
        };
        push(query, year);
        push(query, None);
        let simplified = query
            .split([':', '-', '–'])
            .next()
            .unwrap_or(query)
            .trim()
            .to_string();
        if !simplified.is_empty() && !simplified.eq_ignore_ascii_case(query) {
            push(&simplified, year);
        }
        for path in attempts {
            let value = self.request(&path, SEARCH_TTL_MS)?;
            let results = value
                .get("results")
                .and_then(|r| r.as_array())
                .cloned()
                .unwrap_or_default();
            if !results.is_empty() {
                return Ok(results);
            }
        }
        Ok(Vec::new())
    }

    /// Combined details + credits + age ratings used by the enrichment pass.
    pub fn detail(&self, kind: &str, id: i64) -> Result<Value> {
        // A show's `credits` lists only its latest season's regulars;
        // `aggregate_credits` covers every season.
        let credits = if kind == "tv" {
            "credits,aggregate_credits"
        } else {
            "credits"
        };
        self.request(&format!("/{kind}/{id}?append_to_response=videos,{credits},release_dates,content_ratings&language={}", url_encode(&self.language)), DETAIL_TTL_MS)
    }

    pub fn season(&self, id: i64, season: u32) -> Result<Value> {
        self.request(
            &format!("/tv/{id}/season/{season}?language=en-US"),
            DETAIL_TTL_MS,
        )
    }

    pub fn external_imdb_id(&self, kind: &str, id: i64) -> Result<Option<String>> {
        let value = self.request(&format!("/{kind}/{id}/external_ids"), DETAIL_TTL_MS)?;
        Ok(value
            .get("imdb_id")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .filter(|id| id.starts_with("tt")))
    }

    /// Best transparent title logo: language-neutral first, then English, then
    /// the highest-voted logo of any language.
    pub fn logo_path(&self, kind: &str, id: i64) -> Option<String> {
        let language = self.language.split('-').next().unwrap_or("en");
        let value = self
            .request(
                &format!(
                    "/{kind}/{id}/images?include_image_language={},en,null",
                    url_encode(language)
                ),
                DETAIL_TTL_MS,
            )
            .ok()?;
        let logos = value.get("logos")?.as_array()?.clone();
        let score = |logo: &Value| -> i64 {
            let lang = logo.get("iso_639_1").and_then(|v| v.as_str()).unwrap_or("");
            let votes = (logo
                .get("vote_average")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.)
                * 1000.) as i64
                + logo
                    .get("vote_count")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(0.) as i64;
            i64::from(lang == language) * 100_000_000
                + i64::from(lang.is_empty()) * 10_000_000
                + i64::from(lang == "en") * 1_000_000
                + votes
        };
        logos
            .iter()
            .max_by_key(|logo| score(logo))
            .and_then(|logo| {
                logo.get("file_path")
                    .and_then(|v| v.as_str())
                    .map(str::to_string)
            })
    }
}

/// FNV-1a: plenty for cache keys without another crate.
pub fn cache_key(url: &str) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in url.bytes() {
        hash ^= byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

pub(super) fn url_encode(text: &str) -> String {
    let mut out = String::new();
    for byte in text.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char)
            }
            other => out.push_str(&format!("%{other:02X}")),
        }
    }
    out
}

//! TMDB HTTP client: bearer auth, a SQLite response cache (shared with the
//! Bun server's `tmdb_cache` rows), a ~1 request/second throttle, bounded
//! retries honoring `Retry-After`, and a stale-cache fallback when offline.

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use once_cell::sync::Lazy;
use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use tokio::sync::Mutex as AsyncMutex;

use crate::config;
use crate::db::{self, RowExt};
use crate::endpoints;

const MIN_GAP: Duration = Duration::from_millis(1050);
const DAY_MS: i64 = 24 * 3600 * 1000;
const DETAIL_TTL: i64 = 7 * DAY_MS;

#[derive(Debug)]
pub struct TmdbError {
    pub message: String,
}

impl std::fmt::Display for TmdbError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for TmdbError {}

fn err(message: impl Into<String>) -> anyhow::Error {
    TmdbError {
        message: message.into(),
    }
    .into()
}

static THROTTLE: Lazy<AsyncMutex<Option<Instant>>> = Lazy::new(|| AsyncMutex::new(None));

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn token() -> Option<String> {
    config::tmdb_token(&config::get())
}

fn api_base() -> String {
    endpoints::tmdb_api_base()
}

fn cache_key(url: &str) -> String {
    hex::encode(Sha1::digest(url.as_bytes()))
}

fn cache_get(key: &str, allow_stale: bool) -> Option<String> {
    let conn = db::read();
    let row = db::one(
        &conn,
        "SELECT body, expires_at FROM tmdb_cache WHERE key = ?",
        [key],
    )?;
    (allow_stale || row.i64("expires_at").unwrap_or(0) >= now_ms())
        .then(|| row.str("body"))
        .flatten()
}

fn cache_put(key: &str, endpoint: &str, body: &str, ttl_ms: i64) {
    let conn = db::conn();
    db::exec(
        &conn,
        "INSERT INTO tmdb_cache (key, endpoint, body, expires_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET body = excluded.body, expires_at = excluded.expires_at",
        (key, endpoint, body, now_ms() + ttl_ms),
    );
}

pub fn clear_cache() -> i64 {
    let conn = db::conn();
    let n = db::one(&conn, "SELECT COUNT(*) AS n FROM tmdb_cache", [])
        .and_then(|r| r.i64("n"))
        .unwrap_or(0);
    db::exec(&conn, "DELETE FROM tmdb_cache", []);
    n
}

/// Drop search responses older than 30 days; details stay for offline use.
pub fn prune_cache() {
    let conn = db::conn();
    db::exec(
        &conn,
        "DELETE FROM tmdb_cache WHERE endpoint LIKE 'search/%' AND expires_at < ?",
        [now_ms() - 30 * DAY_MS],
    );
}

async fn request(path_and_query: &str, endpoint: &str, ttl_ms: i64) -> anyhow::Result<Value> {
    let token = token().ok_or_else(|| err("TMDB token is not configured"))?;
    let url = format!("{}{}", api_base(), path_and_query);
    let key = cache_key(&url);
    if let Some(hit) = cache_get(&key, false) {
        return Ok(serde_json::from_str(&hit)?);
    }
    match fetch(&url, &key, endpoint, ttl_ms, &token).await {
        Ok(v) => Ok(v),
        Err(e) => match cache_get(&key, true) {
            Some(stale) => Ok(serde_json::from_str(&stale)?),
            None => Err(e),
        },
    }
}

async fn fetch(
    url: &str,
    key: &str,
    endpoint: &str,
    ttl_ms: i64,
    token: &str,
) -> anyhow::Result<Value> {
    // Holding the throttle across the request serializes TMDB traffic.
    let mut last = THROTTLE.lock().await;
    for attempt in 0..=2u32 {
        if let Some(prev) = *last {
            let wait = MIN_GAP.saturating_sub(prev.elapsed());
            if !wait.is_zero() {
                tokio::time::sleep(wait).await;
            }
        }
        *last = Some(Instant::now());
        let res = endpoints::client()
            .get(url)
            .timeout(endpoints::TMDB_TIMEOUT)
            .bearer_auth(token)
            .header("accept", "application/json")
            .send()
            .await;
        let res = match res {
            Ok(r) => r,
            Err(e) if attempt < 2 => {
                crate::logger::write(
                    "warn",
                    "tmdb",
                    &format!("{endpoint} network error"),
                    Some(json!({ "attempt": attempt, "message": e.to_string() })),
                );
                tokio::time::sleep(Duration::from_millis(500 * 2u64.pow(attempt))).await;
                continue;
            }
            Err(e) => return Err(err(format!("TMDB is unreachable: {e}"))),
        };
        let status = res.status().as_u16();
        if res.status().is_success() {
            let body = res.text().await?;
            cache_put(key, endpoint, &body, ttl_ms);
            crate::logger::write("debug", "tmdb", &format!("{endpoint} {status}"), None);
            return Ok(serde_json::from_str(&body)?);
        }
        let retry_after: u64 = res
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse().ok())
            .unwrap_or(60);
        crate::logger::write(
            "warn",
            "tmdb",
            &format!("{endpoint} {status}"),
            Some(json!({ "attempt": attempt })),
        );
        if ![418, 429, 500, 502, 503, 504].contains(&status) || attempt == 2 {
            let message = if status == 429 {
                "TMDB rate limit reached".to_string()
            } else {
                format!("TMDB request failed ({status})")
            };
            return Err(err(message));
        }
        let backoff = if status == 429 {
            retry_after * 1000
        } else {
            500 * 2u64.pow(attempt)
        };
        tokio::time::sleep(Duration::from_millis(
            backoff.min(retry_after * 1000).min(15_000),
        ))
        .await;
    }
    Err(err("TMDB request failed after retries"))
}

// --- image configuration ---------------------------------------------------------

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageConfig {
    pub base_url: String,
    pub poster_size: String,
    pub backdrop_size: String,
    pub still_size: String,
    pub profile_size: String,
    pub logo_size: String,
}

const CONFIG_KEY: &str = "tmdb/images/config";

fn pick(sizes: &[String], prefs: &[&str], fallback_last: bool) -> String {
    prefs
        .iter()
        .find(|p| sizes.iter().any(|s| s == *p))
        .map(|s| s.to_string())
        .or_else(|| {
            if fallback_last {
                sizes.last().cloned()
            } else {
                None
            }
        })
        .unwrap_or_else(|| "original".into())
}

pub async fn image_config() -> anyhow::Result<ImageConfig> {
    if let Some(cached) =
        cache_get(CONFIG_KEY, false).and_then(|c| serde_json::from_str::<ImageConfig>(&c).ok())
    {
        return Ok(cached);
    }
    let v = request("/configuration", "configuration", 10_000).await?;
    let img = &v["images"];
    let list = |k: &str, default: &[&str]| -> Vec<String> {
        img[k]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|s| s.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_else(|| default.iter().map(|s| s.to_string()).collect())
    };
    let cfg = ImageConfig {
        base_url: img["secure_base_url"]
            .as_str()
            .or_else(|| img["base_url"].as_str())
            .ok_or_else(|| err("TMDB returned unexpected data"))?
            .to_string(),
        poster_size: pick(&list("poster_sizes", &[]), &["w780", "w500"], false),
        backdrop_size: pick(
            &list("backdrop_sizes", &[]),
            &["w1280", "original", "w780"],
            true,
        ),
        still_size: pick(
            &list("still_sizes", &["w300", "original"]),
            &["w300", "original"],
            true,
        ),
        profile_size: pick(
            &list("profile_sizes", &["h632", "w185", "original"]),
            &["h632", "w185"],
            false,
        ),
        logo_size: pick(
            &list("logo_sizes", &["w500", "original"]),
            &["w500", "original"],
            true,
        ),
    };
    cache_put(
        CONFIG_KEY,
        "configuration",
        &serde_json::to_string(&cfg)?,
        DAY_MS,
    );
    Ok(cfg)
}

pub async fn test_token() -> Value {
    match image_config().await {
        Ok(cfg) => {
            json!({ "ok": true, "message": format!("Connected — image base {}", cfg.base_url) })
        }
        Err(e) => {
            json!({ "ok": false, "message": e.downcast_ref::<TmdbError>().map(|t| t.message.clone()).unwrap_or_else(|| "TMDB is unreachable".into()) })
        }
    }
}

// --- endpoints ----------------------------------------------------------------------

fn language(lang: Option<&str>) -> String {
    lang.filter(|l| !l.is_empty())
        .map(String::from)
        .unwrap_or_else(|| config::get().metadata_language)
}

/// Search with year, then without, then a simplified title.
pub async fn search(
    kind: &str,
    query: &str,
    year: Option<i64>,
    lang: Option<&str>,
) -> anyhow::Result<Vec<Value>> {
    let lang = language(lang);
    let year_key = if kind == "tv" {
        "first_air_date_year"
    } else {
        "year"
    };
    let mk = |q: &str, y: Option<i64>| {
        let mut path = format!(
            "/search/{kind}?query={}&language={}",
            urlencoding::encode(q),
            urlencoding::encode(&lang)
        );
        if let Some(y) = y {
            path.push_str(&format!("&{year_key}={y}"));
        }
        path
    };
    let mut attempts = vec![mk(query, year), mk(query, None)];
    static TAIL: Lazy<regex::Regex> = Lazy::new(|| regex::Regex::new(r"[:\-–].*$").unwrap());
    static ARTICLE: Lazy<regex::Regex> =
        Lazy::new(|| regex::Regex::new(r"(?i)\s+(the|a|an)\s+").unwrap());
    let simplified = ARTICLE
        .replace(&TAIL.replace(query, ""), " ")
        .trim()
        .to_string();
    if !simplified.is_empty() && simplified.to_lowercase() != query.to_lowercase() {
        attempts.push(mk(&simplified, year));
    }
    for path in attempts {
        let v = request(&path, &format!("search/{kind}"), DAY_MS).await?;
        let results = v["results"].as_array().cloned().unwrap_or_default();
        if !results.is_empty() {
            return Ok(results);
        }
    }
    Ok(vec![])
}

/// Details + videos + credits + age ratings.
pub async fn detail(kind: &str, id: i64, lang: Option<&str>) -> anyhow::Result<Value> {
    let lang = language(lang);
    let v = request(&format!("/{kind}/{id}?append_to_response=videos,credits,release_dates,content_ratings&language={lang}"), &format!("detail/{kind}"), DETAIL_TTL).await?;
    if !v["id"].is_i64() {
        return Err(err("TMDB returned unexpected data"));
    }
    Ok(v)
}

pub async fn season(series_id: i64, season: i64, lang: Option<&str>) -> anyhow::Result<Vec<Value>> {
    let lang = language(lang);
    let v = request(
        &format!("/tv/{series_id}/season/{season}?language={lang}"),
        &format!("season/{series_id}/{season}"),
        DETAIL_TTL,
    )
    .await?;
    Ok(v["episodes"].as_array().cloned().unwrap_or_default())
}

#[derive(Default)]
pub struct Artwork {
    pub poster: Option<String>,
    pub backdrop: Option<String>,
    pub logo: Option<String>,
}

pub async fn artwork(
    kind: &str,
    id: i64,
    lang: Option<&str>,
    image_language: &str,
) -> anyhow::Result<Artwork> {
    let localized = !image_language.is_empty();
    let lang = if localized {
        image_language.to_owned()
    } else {
        language(lang)
    };
    let base = lang.split('-').next().unwrap_or("en").to_ascii_lowercase();
    let v = request(
        &format!(
            "/{kind}/{id}/images?include_image_language={}",
            urlencoding::encode(&format!("{lang},{base},en,null"))
        ),
        &format!("images/{kind}"),
        DETAIL_TTL,
    )
    .await?;
    Ok(select_artwork(&v, &lang, &base, localized))
}

fn select_artwork(images: &Value, lang: &str, base: &str, localized: bool) -> Artwork {
    let best = |key: &str| {
        images[key]
            .as_array()?
            .iter()
            .rev() // max_by keeps the last tie, so prefer TMDB’s first result.
            .filter_map(|image| {
                let path = image["file_path"].as_str().filter(|s| !s.is_empty())?;
                let rank = match image["iso_639_1"].as_str() {
                    Some(code) if code == base || code == lang => 3,
                    None => 2,
                    Some("en") => 1,
                    _ => 0,
                };
                // Inherited logos retain the previous vote-based ordering.
                let priority = if localized { rank } else { i32::from(rank > 0) };
                Some((priority, image, path))
            })
            .max_by(|a, b| {
                let score = |v: &Value, k: &str| v[k].as_f64().unwrap_or(0.0);
                a.0.cmp(&b.0)
                    .then_with(|| score(a.1, "vote_average").total_cmp(&score(b.1, "vote_average")))
                    .then_with(|| score(a.1, "vote_count").total_cmp(&score(b.1, "vote_count")))
            })
            .map(|(_, _, path)| path.to_owned())
    };
    Artwork {
        poster: if localized { best("posters") } else { None },
        backdrop: if localized { best("backdrops") } else { None },
        logo: best("logos"),
    }
}

/// Regional certification: configured region, then US, then the first rating.
pub use flux_media_core::tmdb::certification;

/// IMDb id used by subtitle and skip-marker services.
pub async fn external_imdb_id(kind: &str, id: i64) -> anyhow::Result<Option<String>> {
    let v = request(
        &format!("/{kind}/{id}/external_ids"),
        &format!("external-ids/{kind}"),
        DETAIL_TTL,
    )
    .await?;
    Ok(v["imdb_id"].as_str().map(String::from))
}

pub use flux_media_core::tmdb::year as year_of;

pub fn title_of(v: &Value) -> String {
    v["title"]
        .as_str()
        .or_else(|| v["name"].as_str())
        .unwrap_or("")
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::certification;

    #[test]
    fn explicit_image_language_beats_votes_without_changing_inherited_art() {
        let candidates = serde_json::json!([
            {"iso_639_1":"en","file_path":"/popular","vote_average":9},
            {"iso_639_1":"fr","file_path":"/local","vote_average":4}
        ]);
        let images =
            serde_json::json!({"posters":candidates,"backdrops":candidates,"logos":candidates});
        let art = super::select_artwork(&images, "fr-FR", "fr", true);
        assert_eq!(art.poster.as_deref(), Some("/local"));
        assert_eq!(art.backdrop.as_deref(), Some("/local"));
        assert_eq!(art.logo.as_deref(), Some("/local"));
        let inherited = super::select_artwork(&images, "fr-FR", "fr", false);
        assert!(inherited.poster.is_none() && inherited.backdrop.is_none());
        assert_eq!(inherited.logo.as_deref(), Some("/popular"));
    }

    use serde_json::json;

    #[test]
    fn certification_skips_blank_rows_and_uses_regional_fallback() {
        let movie = json!({"release_dates": {"results": [
            {"iso_3166_1": "GB", "release_dates": [{"certification": " "}]},
            {"iso_3166_1": "GB", "release_dates": [{"certification": ""}, {"certification": " 15 "}]},
            {"iso_3166_1": "US", "release_dates": [{"certification": "PG-13"}]}
        ]}});
        assert_eq!(
            certification(&movie, "movie", " gb ").as_deref(),
            Some("15")
        );
        assert_eq!(
            certification(&movie, "movie", "AU").as_deref(),
            Some("PG-13")
        );

        let tv = json!({"content_ratings": {"results": [
            {"iso_3166_1": "US", "rating": " "},
            {"iso_3166_1": "CA", "rating": "14+"}
        ]}});
        assert_eq!(certification(&tv, "tv", "").as_deref(), Some("14+"));
    }
}

//! Community skip markers from IntroDB, keyed by the IMDb id of a matched
//! title.

use std::time::Duration;

use anyhow::{anyhow, Result};
use serde_json::Value;

use super::tmdb::url_encode;
use super::{Tmdb, MIN_GAP_MS};
use crate::catalog::{Catalog, SegmentKind, SegmentWindow, SkipSegments};

const INTRODB_URL: &str = "https://api.introdb.app/segments";
const INTRODB_TIMEOUT_MS: u64 = 2500;

/// Fetches and stores IntroDB markers for one file, recording a failed
/// lookup so it is retried later.
pub fn refresh_marker_file(
    catalog: &Catalog,
    tmdb: &Tmdb,
    path: &std::path::Path,
    imdb: &str,
    season: Option<u32>,
    episode: Option<u32>,
    is_movie: bool,
) -> Result<SkipSegments> {
    let result = fetch_markers(tmdb, imdb, season, episode, is_movie);
    match &result {
        Ok(segments) => catalog.store_segments(path, imdb, segments, "introdb"),
        Err(_) => catalog.record_skip_lookup(path, "error", Some(imdb), 3600),
    }
    result
}

/// Looks up markers for every file missing them. Returns (checked, found,
/// failed); stops early when skip markers are turned off.
pub fn refresh_missing_markers(catalog: &Catalog) -> (usize, usize, usize) {
    let tmdb = Tmdb::new(catalog);
    let mut checked = 0;
    let mut found = 0;
    let mut failed = 0;
    for (path, imdb, season, episode, movie) in catalog.paths_missing_markers() {
        if catalog.setting("skip_markers").as_deref() == Some("off") {
            break;
        }
        checked += 1;
        match refresh_marker_file(catalog, &tmdb, &path, &imdb, season, episode, movie) {
            Ok(markers) if markers != SkipSegments::default() => found += 1,
            Ok(_) => {}
            Err(_) => failed += 1,
        }
        std::thread::sleep(Duration::from_millis(MIN_GAP_MS));
    }
    (checked, found, failed)
}

/// Fetch community markers for one file. `imdb` is the matched series or
/// movie IMDb id from TMDB. A 404 (nothing contributed yet) is an empty,
/// successful answer, exactly like the server's client.
pub fn fetch_markers(tmdb: &Tmdb, imdb: &str, season: Option<u32>, episode: Option<u32>, is_movie: bool) -> Result<SkipSegments> {
    let mut url = format!("{INTRODB_URL}?imdb_id={}", url_encode(imdb));
    if is_movie {
        url.push_str("&is_movie=true");
    } else {
        let (Some(season), Some(episode)) = (season, episode) else { return Ok(SkipSegments::default()) };
        url.push_str(&format!("&season={season}&episode={episode}"));
    }
    let response = tmdb
        .agent
        .get(&url)
        .timeout(Duration::from_millis(INTRODB_TIMEOUT_MS))
        .set("accept", "application/json")
        .call();
    match response {
        Ok(body) if body.status() == 200 => {
            let value: Value = serde_json::from_str(&body.into_string()?)?;
            Ok(SkipSegments {
                intro: normalize_segment(value.get("intro"), None, SegmentKind::Intro),
                recap: normalize_segment(value.get("recap"), None, SegmentKind::Recap),
                outro: normalize_segment(value.get("outro"), None, SegmentKind::Outro),
            })
        }
        Ok(response) => Err(anyhow!("IntroDB responded {}", response.status())),
        Err(ureq::Error::Status(404, _)) => Ok(SkipSegments::default()),
        Err(error) => Err(anyhow!(error.to_string())),
    }
}

/// Convert an IntroDB segment object to seconds, unclamped. Implausible
/// windows are rejected before they are ever stored; the file duration is
/// applied again at read time because another cut of the same episode may be
/// shorter.
pub fn normalize_segment(value: Option<&Value>, duration: Option<f64>, kind: SegmentKind) -> Option<SegmentWindow> {
    let value = value?;
    let (start, end) = flux_media_core::markers::times(value)?;
    let confidence = value.get("confidence").and_then(|v| v.as_f64());
    let submission_count = value.get("submission_count").and_then(|v| v.as_i64());
    clamp_window(start, end, duration, kind, confidence, submission_count)
}

/// A marker window in seconds, or `None` when it is implausible for its kind
/// and the file's duration (rules shared via `flux_media_core::markers`).
pub fn clamp_window(start: f64, end: f64, duration: Option<f64>, kind: SegmentKind, confidence: Option<f64>, submission_count: Option<i64>) -> Option<SegmentWindow> {
    let kind = match kind {
        SegmentKind::Intro => "intro",
        SegmentKind::Recap => "recap",
        SegmentKind::Outro => "outro",
    };
    let (start, end) = flux_media_core::markers::clamp(start, end, duration, kind)?;
    Some(SegmentWindow { start, end, confidence, submission_count })
}

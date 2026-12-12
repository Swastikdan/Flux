//! Community skip markers from IntroDB, TheIntroDB, and SkipDB.

use std::time::Duration;

use anyhow::{anyhow, Result};
use serde_json::Value;

use super::tmdb::url_encode;
use super::{Tmdb, MIN_GAP_MS};
use crate::catalog::{Catalog, SegmentKind, SegmentWindow, SkipSegments};
use crate::endpoints;

fn from_parsed(parsed: flux_media_core::markers::ParsedSegment) -> SegmentWindow {
    SegmentWindow {
        start: parsed.start,
        end: parsed.end,
        confidence: parsed.confidence,
        submission_count: parsed.submission_count,
    }
}

fn kind_name(kind: SegmentKind) -> &'static str {
    match kind {
        SegmentKind::Intro => "intro",
        SegmentKind::Recap => "recap",
        SegmentKind::Outro => "outro",
    }
}

fn fill_missing(
    target: &mut SkipSegments,
    sources: &mut [Option<&'static str>; 3],
    incoming: SkipSegments,
    source: &'static str,
) {
    for kind in SegmentKind::ALL {
        if target.kind(kind).is_none() {
            if let Some(window) = incoming.kind(kind) {
                target.set(kind, Some(window));
                sources[kind.index()] = Some(source);
            }
        }
    }
}

/// Fetches and stores IntroDB + TheIntroDB markers for one file, recording a
/// failed lookup so it is retried later.
pub fn refresh_marker_file(
    catalog: &Catalog,
    tmdb: &Tmdb,
    path: &std::path::Path,
    imdb: Option<&str>,
    tmdb_id: Option<i64>,
    season: Option<u32>,
    episode: Option<u32>,
    is_movie: bool,
    duration: Option<f64>,
) -> Result<SkipSegments> {
    let mut resolved_imdb = imdb.map(str::to_string);
    if resolved_imdb.is_none() && tmdb.has_token() {
        if let Some(id) = tmdb_id.filter(|id| *id > 0) {
            resolved_imdb = tmdb
                .external_imdb_id(if is_movie { "movie" } else { "tv" }, id)
                .ok()
                .flatten();
        }
    }

    let mut merged = SkipSegments::default();
    let mut sources = [None; 3];
    let mut any_ok = false;
    let mut last_err = None;

    if let Some(imdb_id) = resolved_imdb.as_deref() {
        match fetch_markers(tmdb, imdb_id, season, episode, is_movie) {
            Ok(seg) => {
                any_ok = true;
                fill_missing(&mut merged, &mut sources, seg, "introdb");
            }
            Err(err) => last_err = Some(err),
        }
    }

    if SegmentKind::ALL
        .into_iter()
        .any(|kind| merged.kind(kind).is_none())
    {
        match fetch_theintrodb(
            tmdb,
            resolved_imdb.as_deref(),
            tmdb_id,
            season,
            episode,
            is_movie,
            duration,
        ) {
            Ok(seg) => {
                any_ok = true;
                fill_missing(&mut merged, &mut sources, seg, "theintrodb");
            }
            Err(err) => last_err = Some(err),
        }
    }

    if any_ok {
        let lookup_id = resolved_imdb
            .as_deref()
            .map(str::to_string)
            .or_else(|| tmdb_id.map(|id| format!("tmdb:{id}")));
        catalog.store_merged_segments(path, lookup_id.as_deref(), &merged, sources)?;
        Ok(merged)
    } else {
        let lookup_id = resolved_imdb
            .as_deref()
            .map(str::to_string)
            .or_else(|| tmdb_id.map(|id| format!("tmdb:{id}")));
        catalog.record_skip_lookup(path, "error", lookup_id.as_deref(), 3600);
        Err(last_err.unwrap_or_else(|| anyhow!("No metadata ID available for skip lookup")))
    }
}

/// Explicit refresh bypasses the per-file lookup cache.
/// Returns (checked, found, failed).
pub fn refresh_markers(catalog: &Catalog) -> (usize, usize, usize) {
    let tmdb = Tmdb::new(catalog);
    let mut checked = 0;
    let mut found = 0;
    let mut failed = 0;
    for (path, imdb, tmdb_id, season, episode, movie) in catalog.marker_lookup_targets() {
        checked += 1;
        match refresh_marker_file(
            catalog,
            &tmdb,
            &path,
            imdb.as_deref(),
            tmdb_id,
            season,
            episode,
            movie,
            None,
        ) {
            Ok(markers) if markers != SkipSegments::default() => found += 1,
            Ok(_) => {}
            Err(_) => failed += 1,
        }
        std::thread::sleep(Duration::from_millis(MIN_GAP_MS));
    }
    if checked > failed {
        catalog.bump_metadata_epoch();
    }
    (checked, found, failed)
}

/// Fetch community markers for one file. `imdb` is the matched series or
/// movie IMDb id from TMDB. A 404 (nothing contributed yet) is an empty,
/// successful answer, exactly like the server's client.
fn fetch_markers(
    tmdb: &Tmdb,
    imdb: &str,
    season: Option<u32>,
    episode: Option<u32>,
    is_movie: bool,
) -> Result<SkipSegments> {
    let mut url = format!("{}?imdb_id={}", endpoints::introdb_url(), url_encode(imdb));
    if is_movie {
        url.push_str("&is_movie=true");
    } else {
        let (Some(season), Some(episode)) = (season, episode) else {
            return Ok(SkipSegments::default());
        };
        url.push_str(&format!("&season={season}&episode={episode}"));
    }
    let value = fetch_json(tmdb, &url)?;
    Ok(SkipSegments {
        intro: normalize_segment(value.get("intro"), None, SegmentKind::Intro),
        recap: normalize_segment(value.get("recap"), None, SegmentKind::Recap),
        outro: normalize_segment(value.get("outro"), None, SegmentKind::Outro),
    })
}

/// Fetches markers from TheIntroDB v4 using TMDB ID or IMDb ID.
pub fn fetch_theintrodb(
    tmdb: &Tmdb,
    imdb: Option<&str>,
    tmdb_id: Option<i64>,
    season: Option<u32>,
    episode: Option<u32>,
    is_movie: bool,
    duration: Option<f64>,
) -> Result<SkipSegments> {
    let id_param = if let Some(id) = tmdb_id.filter(|id| *id > 0) {
        format!("tmdb_id={id}")
    } else if let Some(imdb_id) = imdb.filter(|id| !id.is_empty()) {
        format!("imdb_id={}", url_encode(imdb_id))
    } else {
        return Ok(SkipSegments::default());
    };
    let base = endpoints::theintrodb_url();
    let url = if is_movie {
        format!("{base}?{id_param}&type=movie")
    } else {
        let (Some(season), Some(episode)) = (season, episode) else {
            return Ok(SkipSegments::default());
        };
        format!("{base}?{id_param}&season={season}&episode={episode}&type=tv")
    };
    let value = fetch_json(tmdb, &url)?;
    Ok(theintrodb_segments(&value, duration))
}

pub(super) fn theintrodb_segments(value: &Value, duration: Option<f64>) -> SkipSegments {
    SkipSegments {
        intro: flux_media_core::markers::theintrodb_segment(
            value,
            kind_name(SegmentKind::Intro),
            duration,
        )
        .map(from_parsed),
        recap: flux_media_core::markers::theintrodb_segment(
            value,
            kind_name(SegmentKind::Recap),
            duration,
        )
        .map(from_parsed),
        outro: flux_media_core::markers::theintrodb_segment(
            value,
            kind_name(SegmentKind::Outro),
            duration,
        )
        .map(from_parsed),
    }
}

/// SkipDB is used for read-only playback lookup. Its data is never imported
/// into the local marker catalog.
pub fn fetch_skipdb(
    tmdb: &Tmdb,
    imdb: &str,
    season: Option<u32>,
    episode: Option<u32>,
    is_movie: bool,
    duration: f64,
) -> Result<SkipSegments> {
    let mut url = format!(
        "{}?imdb_id={}&duration={duration:.3}&adjust=conservative",
        endpoints::skipdb_url(),
        url_encode(imdb)
    );
    if !is_movie {
        let (Some(season), Some(episode)) = (season, episode) else {
            return Ok(SkipSegments::default());
        };
        url.push_str(&format!("&season={season}&episode={episode}"));
    }
    let value = fetch_json(tmdb, &url)?;
    Ok(skipdb_segments(&value, duration))
}

pub(super) fn skipdb_segments(value: &Value, duration: f64) -> SkipSegments {
    SkipSegments {
        intro: flux_media_core::markers::skipdb_segment(
            value,
            kind_name(SegmentKind::Intro),
            duration,
        )
        .map(from_parsed),
        recap: flux_media_core::markers::skipdb_segment(
            value,
            kind_name(SegmentKind::Recap),
            duration,
        )
        .map(from_parsed),
        outro: flux_media_core::markers::skipdb_segment(
            value,
            kind_name(SegmentKind::Outro),
            duration,
        )
        .map(from_parsed),
    }
}

fn fetch_json(tmdb: &Tmdb, url: &str) -> Result<Value> {
    let response = tmdb
        .agent
        .get(url)
        .timeout(endpoints::MARKER_TIMEOUT)
        .set("accept", "application/json")
        .call();
    match response {
        Ok(body) if body.status() == 200 => Ok(serde_json::from_str(&body.into_string()?)?),
        Ok(response) => Err(anyhow!("Marker provider responded {}", response.status())),
        Err(ureq::Error::Status(404, _)) => Ok(Value::Null),
        Err(error) => Err(anyhow!(error.to_string())),
    }
}

/// Convert an IntroDB segment object to seconds, unclamped. Implausible
/// windows are rejected before they are ever stored; the file duration is
/// applied again at read time because another cut of the same episode may be
/// shorter.
pub fn normalize_segment(
    value: Option<&Value>,
    duration: Option<f64>,
    kind: SegmentKind,
) -> Option<SegmentWindow> {
    let value = value?;
    let (start, end) = flux_media_core::markers::times(value)?;
    let confidence = value.get("confidence").and_then(|v| v.as_f64());
    let submission_count = value.get("submission_count").and_then(|v| v.as_i64());
    clamp_window(start, end, duration, kind, confidence, submission_count)
}

/// A marker window in seconds, or `None` when it is implausible for its kind
/// and the file's duration (rules shared via `flux_media_core::markers`).
pub fn clamp_window(
    start: f64,
    end: f64,
    duration: Option<f64>,
    kind: SegmentKind,
    confidence: Option<f64>,
    submission_count: Option<i64>,
) -> Option<SegmentWindow> {
    let kind = match kind {
        SegmentKind::Intro => "intro",
        SegmentKind::Recap => "recap",
        SegmentKind::Outro => "outro",
    };
    let (start, end) = flux_media_core::markers::clamp(start, end, duration, kind)?;
    Some(SegmentWindow {
        start,
        end,
        confidence,
        submission_count,
    })
}

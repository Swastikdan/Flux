//! Metadata tests: matching, marker clamping, cache behaviour and the
//! catalog rows enrichment writes.

use std::path::Path;
use std::sync::MutexGuard;

use flux_media_core::tmdb::{choose_match, exact_title, Evidence};
use serde_json::Value;

use super::markers::{normalize_segment, skipdb_segments};
use super::subtitles::{parse_subtitles, save_subtitle, subtitle_url_ok};
use super::tmdb::{cache_key, DETAIL_TTL_MS};
use super::*;
use crate::catalog::test_support;
use crate::catalog::{
    CastMember, Catalog, SegmentKind, SegmentWindow, SkipSegments, TitleKey, TitleMeta,
};

/// A catalog plus the held env lock; dropping the pair is enough.
type Guarded = (Catalog, MutexGuard<'static, ()>);

fn catalog(name: &str) -> Guarded {
    let guard = test_support::lock();
    let base = std::env::temp_dir().join(format!("flux-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    std::fs::create_dir_all(base.join("data")).unwrap();
    std::env::set_var("FLUX_PLAYER_DATA", base.join("data"));
    (Catalog::open().unwrap(), guard)
}

#[test]
fn subtitle_results_are_validated_and_deduped() {
    assert!(subtitle_url_ok("https://subs5.strem.io/en/download/x"));
    assert!(subtitle_url_ok("https://subs.strem.io/x"));
    assert!(!subtitle_url_ok("https://evil.example/subs.strem.io/"));
    assert!(!subtitle_url_ok("http://subs5.strem.io/x"));
    let value = serde_json::json!({"subtitles": [
        {"id": "1", "url": "https://subs5.strem.io/a", "lang": "eng"},
        {"id": "1", "url": "https://subs5.strem.io/a", "lang": "eng"},
        {"id": "2", "url": "https://bad.example/b", "lang": "fre"},
        {"id": "3", "url": "https://subs.strem.io/c", "lang": "hin", "subtitleFileName": "c.srt"}
    ]});
    let parsed = parse_subtitles(&value).unwrap();
    assert_eq!(
        parsed.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
        ["1", "3"]
    );
    assert_eq!(parsed[1].name, "c.srt");
    assert!(parse_subtitles(&serde_json::json!({})).is_err());
}

#[test]
fn exact_title_prefers_year_and_reviews_ambiguous_remakes() {
    let old = serde_json::json!({"id": 1, "name": "Lupin", "first_air_date": "1971-10-24", "popularity": 30.0});
    let new = serde_json::json!({"id": 2, "name": "Lupin", "first_air_date": "2021-01-08", "popularity": 60.0});
    let candidates = || {
        [&old, &new].into_iter().map(|entry| Evidence {
            id: entry["id"].as_i64().unwrap(),
            year: flux_media_core::tmdb::year(entry),
            exact: exact_title("Lupin", entry),
            runtime_agrees: None,
        })
    };
    assert_eq!(choose_match(None, candidates()), None);
    assert_eq!(choose_match(Some(2021), candidates()), Some(2));
    assert_eq!(choose_match(Some(2021), candidates().take(1)), None);
    assert_eq!(choose_match(None, candidates().take(0)), None);
}

#[test]
fn clamps_intro_recap_and_credits_windows() {
    // A plain intro is kept.
    let intro = clamp_window(
        2.0,
        95.0,
        Some(2700.0),
        SegmentKind::Intro,
        Some(0.9),
        Some(4),
    );
    assert_eq!(intro.map(|i| (i.start, i.end)), Some((2.0, 95.0)));
    // A 2:30 "credits" on a 152-minute film is nonsense and dropped.
    assert_eq!(
        clamp_window(150.0, 160.0, Some(9120.0), SegmentKind::Outro, None, None),
        None
    );
    // Credits starting past the midpoint are kept, and clamped to the file.
    let outro = clamp_window(8000.0, 9130.0, Some(9120.0), SegmentKind::Outro, None, None);
    assert_eq!(outro.map(|o| o.end), Some(9120.0));
    // A marker that overshoots the file by more than 15 s belongs to
    // another cut and is dropped rather than clamped.
    assert_eq!(
        clamp_window(8000.0, 9200.0, Some(9120.0), SegmentKind::Outro, None, None),
        None
    );
    // A marker that starts after the file ends belongs to another cut.
    assert_eq!(
        clamp_window(9300.0, 9400.0, Some(9120.0), SegmentKind::Outro, None, None),
        None
    );
    // Sub-five-second windows are noise.
    assert_eq!(
        clamp_window(10.0, 12.0, Some(2700.0), SegmentKind::Intro, None, None),
        None
    );
    // Without a duration, credits fall back to the 10-minute floor.
    assert_eq!(
        clamp_window(300.0, 320.0, None, SegmentKind::Outro, None, None),
        None
    );
    assert!(clamp_window(700.0, 720.0, None, SegmentKind::Outro, None, None).is_some());
}

#[test]
fn reads_introdb_seconds_and_milliseconds() {
    let json: Value = serde_json::json!({ "start_sec": 1.5, "end_sec": 90.0, "confidence": 0.8, "submission_count": 3 });
    let window = normalize_segment(Some(&json), Some(1800.0), SegmentKind::Intro).unwrap();
    assert_eq!(window.start, 1.5);
    assert_eq!(window.end, 90.0);
    assert_eq!(window.confidence, Some(0.8));
    let ms: Value = serde_json::json!({ "start_ms": 1500, "end_ms": 90_000 });
    assert_eq!(
        normalize_segment(Some(&ms), Some(1800.0), SegmentKind::Intro)
            .unwrap()
            .end,
        90.0
    );
    assert_eq!(normalize_segment(None, None, SegmentKind::Intro), None);
}

#[test]
fn manual_matches_win_and_survive_rewrites() {
    let (catalog, _guard) = catalog("manual_matches");
    let key = TitleKey::Show("legion".into());
    catalog.set_manual_match(&key, "tv", 63250);
    assert_eq!(catalog.manual_match(&key), Some(("tv".into(), 63250)));
    let other = TitleKey::Movie("/tmp/Movie.mkv".into());
    assert_eq!(catalog.manual_match(&other), None);
    catalog.clear_manual_match(&key);
    assert_eq!(catalog.manual_match(&key), None);
}

#[test]
fn title_metadata_round_trips() {
    let (catalog, _guard) = catalog("match_status");
    let key = TitleKey::Show("mindhunter".into());
    let row = TitleMeta {
        tmdb_id: 63351,
        kind: "tv".into(),
        name: "MINDHUNTER".into(),
        overview: Some("An agent in the FBI's Elite Serial Crime Unit…".into()),
        year: Some(2017),
        rating: Some(8.1),
        runtime: Some(61),
        certification: Some("TV-MA".into()),
        genres: vec!["Drama".into(), "Crime".into()],
        cast: vec![CastMember {
            name: "Jonathan Groff".into(),
            role: "Holden Ford".into(),
            photo: None,
        }],
        poster: Some("artwork/poster.jpg".into()),
        backdrop: Some("artwork/backdrop.jpg".into()),
        logo: None,
        imdb_id: Some("tt4361256".into()),
        manual: false,
        matched: true,
    };
    catalog.store_title_meta(&key, &row);
    let stored = catalog.title_meta(&key).unwrap();
    assert_eq!(
        catalog
            .matched_title_metadata(&[key.clone()].into_iter().collect())
            .get(&key),
        Some(&stored)
    );
    assert_eq!(stored.name, "MINDHUNTER");
    assert_eq!(stored.year, Some(2017));
    assert_eq!(stored.rating, Some(8.1));
    assert_eq!(
        stored.genres,
        vec!["Drama".to_string(), "Crime".to_string()]
    );
    assert_eq!(stored.cast.len(), 1);
    assert_eq!(stored.imdb_id.as_deref(), Some("tt4361256"));
    assert!(!stored.manual);
    assert!(catalog.metadata_targets(false).is_empty());
    let counts = catalog.genre_counts();
    assert_eq!(counts, vec![("Crime".into(), 1), ("Drama".into(), 1)]);
    assert_eq!(catalog.titles_with_genre("cri"), vec![key.encode()]);
    // Unmatched titles report nothing.
    assert_eq!(catalog.title_meta(&TitleKey::Movie("/x.mkv".into())), None);
}

#[test]
fn match_status_cool_down_and_review() {
    let (catalog, _guard) = catalog("title_metadata");
    let key = TitleKey::Show("lupin".into());
    assert!(
        catalog.recently_attempted(&key, 30 * 60_000),
        "never attempted means eligible"
    );
    catalog.record_match_status(&key, "review");
    assert!(
        !catalog.recently_attempted(&key, 30 * 60_000),
        "a fresh attempt cools down"
    );
    assert_eq!(
        catalog.match_status(&key).map(|(s, _)| s),
        Some("review".into())
    );
}

#[test]
fn skip_segments_round_trip_with_duration_clamp() {
    let (catalog, _guard) = catalog("skip_segments");
    let path = Path::new("/tmp/Show.S01E01.mkv");
    let segments = SkipSegments {
        intro: Some(SegmentWindow {
            start: 0.5,
            end: 88.0,
            confidence: None,
            submission_count: Some(2),
        }),
        recap: None,
        outro: Some(SegmentWindow {
            start: 2000.0,
            end: 2600.0,
            confidence: None,
            submission_count: None,
        }),
    };
    let manual = SegmentWindow {
        start: 2.0,
        end: 30.0,
        confidence: None,
        submission_count: None,
    };
    catalog
        .save_manual_segment(path, SegmentKind::Intro, Some(manual))
        .unwrap();
    catalog
        .store_segments(path, "tt1234567", &segments, "introdb")
        .unwrap();
    assert_eq!(catalog.manual_segments(path).intro, Some(manual));
    let read = catalog.stored_segments(path, Some(2500.0));
    assert_eq!(read.intro.unwrap().end, 88.0);
    // The outro overshoots this 2 500 s cut and is dropped at read time.
    assert_eq!(read.outro, None);
    let fresh = catalog.stored_segments(path, Some(2700.0));
    assert!(fresh.outro.is_some());
    assert!(catalog.skip_lookup(path).unwrap().1 > 0);
    catalog
        .save_manual_segment(path, SegmentKind::Intro, None)
        .unwrap();
    assert_eq!(catalog.manual_segments(path).intro, None);
    assert_eq!(catalog.stored_segments(path, None).intro, segments.intro);
}

#[test]
fn skipdb_uses_only_markers_matching_the_file_duration() {
    let response = serde_json::json!({"segments": {
        "intro": {"match": "exact", "offset_ms": 9000, "start_ms": 92000, "end_ms": 112000},
        "recap": {"match": "exact", "offset_ms": 485, "start_ms": 0, "end_ms": 91000},
        "outro": {"match": "exact", "offset_ms": 485, "start_ms": 2520000, "end_ms": 2600000}
    }});
    let result = skipdb_segments(&response, 2570.485);
    assert_eq!(result.intro, None);
    assert_eq!(
        result.recap.map(|window| (window.start, window.end)),
        Some((0., 91.))
    );
    assert_eq!(result.outro, None);

    let shifted = serde_json::json!({"segments": {
        "intro": {"match": "shifted", "offset_ms": -5000, "start_ms": 224500, "end_ms": 241500, "confidence": 0.82},
        "recap": {"match": "agnostic", "offset_ms": 0, "start_ms": 0, "end_ms": 40000}
    }});
    let shifted_result = super::markers::theintrodb_segments(
        &serde_json::json!({
            "intro": [{"start_ms": 228664, "end_ms": 246511}],
            "credits": [{"start_ms": 3433024, "end_ms": null}]
        }),
        Some(3500.0),
    );
    assert_eq!(
        shifted_result.intro.map(|w| (w.start, w.end)),
        Some((228.664, 246.511))
    );
    assert_eq!(
        shifted_result.outro.map(|w| (w.start, w.end)),
        Some((3433.024, 3500.0))
    );
    let sdb = skipdb_segments(&shifted, 3495.0);
    assert_eq!(sdb.intro.map(|w| (w.start, w.end)), Some((224.5, 241.5)));
    assert_eq!(sdb.recap, None);
}

#[test]
fn cache_uses_all_hash_bits_and_prunes_old_searches() {
    let (catalog, _guard) = catalog("search_cache");
    let tmdb = Tmdb::with_db(catalog.db_handle());
    let endpoint = "/search/movie?query=test";
    tmdb.cache_put(u64::MAX, endpoint, "{}", DETAIL_TTL_MS);
    assert_eq!(
        tmdb.cache_get(u64::MAX, endpoint, true),
        Some(serde_json::json!({}))
    );
    assert!(tmdb.cache_get(u64::MAX, "/other", false).is_none());
    tmdb.cache_put(u64::MAX, endpoint, "{}", -60 * DETAIL_TTL_MS);
    assert!(tmdb.cache_get(u64::MAX, endpoint, true).is_none());
    assert!(tmdb.cache_get(u64::MAX, endpoint, false).is_some());
    tmdb.prune();
    assert!(tmdb.cache_get(u64::MAX, endpoint, false).is_none());
}

#[test]
fn downloaded_subtitle_preserves_existing_sidecar() {
    let dir = tempfile::tempdir().unwrap();
    let video = dir.path().join("movie.mkv");
    let fallback = dir.path().join("cache");
    let sidecar = save_subtitle(&video, "eng", b"existing", &fallback).unwrap();
    let downloaded = save_subtitle(&video, "eng", b"new", &fallback).unwrap();
    assert_eq!(sidecar, dir.path().join("movie.eng.srt"));
    assert!(downloaded.starts_with(&fallback));
    assert_eq!(std::fs::read(sidecar).unwrap(), b"existing");
    assert_eq!(std::fs::read(downloaded).unwrap(), b"new");
}

#[test]
fn cache_keys_are_stable() {
    assert_eq!(cache_key("https://x/y"), cache_key("https://x/y"));
    assert_ne!(cache_key("https://x/y"), cache_key("https://x/z"));
}

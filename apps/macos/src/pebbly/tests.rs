use super::client::{PebblyCollection, PebblyItem, PebblyMediaType, PebblyStatus, PebblyTitle};
use super::{PebblyService, StoredState};
use crate::catalog::{Catalog, LibraryKind, Mark, TitleKey, TitleMeta};

#[test]
fn apply_to_catalog_syncs_watchlist_and_collections_from_pebbly() {
    let _guard = crate::catalog::test_support::lock();
    let dir = tempfile::tempdir().unwrap();
    let catalog = Catalog::open_in(dir.path().to_path_buf()).unwrap();
    let movie = dir.path().join("The.Matrix.1999.mkv");
    std::fs::write(&movie, b"movie").unwrap();
    let lib = catalog
        .add_library(LibraryKind::Movies, dir.path())
        .unwrap();
    catalog.scan(Some(lib), false);
    let key = TitleKey::Movie(movie.clone());
    let pebbly = PebblyService::new(catalog.clone());
    let mut metas = std::collections::HashMap::new();
    metas.insert(
        key.clone(),
        TitleMeta {
            tmdb_id: 603,
            kind: "movie".into(),
            name: "The Matrix".into(),
            overview: None,
            year: Some(1999),
            rating: Some(8.7),
            runtime: None,
            certification: None,
            genres: vec![],
            cast: vec![],
            poster: None,
            backdrop: None,
            logo: None,
            imdb_id: None,
            manual: false,
            matched: true,
        },
    );
    pebbly.set_extra_metas(&metas);

    let mut state = StoredState {
        items: vec![PebblyItem {
            tmdb_id: 603,
            media_type: PebblyMediaType::Movie,
            in_watchlist: true,
            progress_status: Some(PebblyStatus::Watching),
            reaction: None,
            title: Some("The Matrix".into()),
            image: None,
            rating: None,
            release_date: None,
            overview: None,
            updated_at: 1000,
        }],
        collections: Some(vec![PebblyCollection {
            id: "col-1".into(),
            name: "Sci-Fi".into(),
            readonly: false,
            items: vec![PebblyTitle {
                tmdb_id: 603,
                media_type: PebblyMediaType::Movie,
                title: Some("The Matrix".into()),
                image: None,
                rating: None,
                release_date: None,
                overview: None,
            }],
        }]),
        ..Default::default()
    };

    assert!(pebbly.apply_to_catalog(&mut state, &[]));
    let personal = catalog.personal();
    assert!(personal.has(&key, Mark::Watchlist));
    assert_eq!(personal.collections.len(), 1);
    assert_eq!(personal.collections[0].name, "Sci-Fi");
    assert_eq!(personal.collections[0].titles, vec![key.clone()]);

    // Removing from Pebbly watchlist and deleting collection removes local copy.
    let previous = std::mem::take(&mut state.items);
    state.collections = Some(vec![]);
    assert!(pebbly.apply_to_catalog(&mut state, &previous));
    let personal = catalog.personal();
    assert!(!personal.has(&key, Mark::Watchlist));
    assert!(personal.collections.is_empty());
}

#[test]
fn playback_enrolls_new_titles_and_respects_pending_changes() {
    let title = PebblyTitle {
        tmdb_id: 603,
        media_type: PebblyMediaType::Movie,
        title: Some("The Matrix".into()),
        image: None,
        rating: None,
        release_date: None,
        overview: None,
    };
    let mut state = StoredState::default();
    assert_eq!(
        state.playback_status(&title, false),
        Some(PebblyStatus::Watching)
    );
    assert_eq!(
        state.playback_status(&title, true),
        Some(PebblyStatus::Done)
    );
    state.pending.push(super::PebblyPushItem {
        title: title.clone(),
        in_watchlist: true,
        progress_status: Some(PebblyStatus::Watching),
        reaction: None,
    });
    assert_eq!(state.playback_status(&title, false), None);
    assert_eq!(
        state.playback_status(&title, true),
        Some(PebblyStatus::Done)
    );
    state.pending[0].in_watchlist = false;
    assert_eq!(state.playback_status(&title, true), None);
}

#[test]
fn watchlist_overlays_pending_reactions_and_removals_without_local_files() {
    let mut state: StoredState = serde_json::from_value(serde_json::json!({
        "items": [
            {"tmdbId":42,"mediaType":"movie","inWatchlist":true,"reaction":"loved"},
            {"tmdbId":42,"mediaType":"tv","inWatchlist":true,"reaction":"mixed"}
        ],
        "pending": [
            {"tmdbId":42,"mediaType":"movie","inWatchlist":true,"reaction":null,"progressStatus":"done"},
            {"tmdbId":42,"mediaType":"tv","inWatchlist":true,"progressStatus":"watching"}
        ]
    })).unwrap();
    let encoded = serde_json::to_value(&state.pending).unwrap();
    assert_eq!(encoded[0].get("reaction"), Some(&serde_json::Value::Null));
    assert!(encoded[1].get("reaction").is_none());
    let movie = (PebblyMediaType::Movie, 42);
    let tv = (PebblyMediaType::Tv, 42);
    let items = state.watchlist();
    assert_eq!(items[&movie].reaction, None);
    assert_eq!(items[&movie].progress_status, Some(PebblyStatus::Done));
    assert_eq!(items[&tv].reaction.as_deref(), Some("mixed"));
    state.pending[1].reaction = Some(Some("liked".into()));
    state.pending[0].in_watchlist = false;
    let items = state.watchlist();
    assert!(!items.contains_key(&movie));
    assert_eq!(items[&tv].reaction.as_deref(), Some("liked"));
}

#[test]
fn playback_progress_payload_and_legacy_state() {
    let legacy: StoredState = serde_json::from_value(serde_json::json!({
        "items": [],
        "pending": []
    }))
    .unwrap();
    assert!(legacy.progress_queue.is_empty());
    assert!(legacy.progress_at.is_empty());

    let push = super::PebblyPlaybackProgressPush {
        tmdb_id: 550,
        media_type: PebblyMediaType::Movie,
        season: None,
        episode: None,
        position: 2052.5,
        duration: 8340.0,
        played: false,
        clear: false,
        title: Some("Fight Club".into()),
        image: None,
        release_date: None,
        updated_at: Some(1000),
    };
    let json = serde_json::to_value(&push).unwrap();
    assert_eq!(json["tmdbId"], 550);
    assert_eq!(json["mediaType"], "movie");
    assert_eq!(json["position"], 2052.5);
    assert_eq!(json["duration"], 8340.0);
    assert!(json.get("clear").is_none());
    assert!(json.get("played").is_none());
    assert!(json.get("season").is_none());

    let parsed: super::PebblyPlaybackProgress = serde_json::from_value(serde_json::json!({
        "tmdbId": 550,
        "mediaType": "movie",
        "season": null,
        "episode": null,
        "position": 2052.5,
        "duration": 8340.0,
        "played": false,
        "updatedAt": 2000
    }))
    .unwrap();
    assert_eq!(parsed.tmdb_id, 550);
    assert_eq!(parsed.updated_at, 2000);
}

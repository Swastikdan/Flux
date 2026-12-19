//! Catalog tests: reset rollback and incremental scanning.

use std::collections::BTreeSet;

use super::{shows, Catalog, LibraryKind, Mark, TitleKey};

#[test]
fn saved_episode_drops_out_of_continue_watching_at_credits() {
    let dir = tempfile::tempdir().unwrap();
    let media_dir = dir.path().join("TV");
    std::fs::create_dir(&media_dir).unwrap();
    let episode = media_dir.join("Test.Show.S01E01.mkv");
    std::fs::write(&episode, b"episode").unwrap();
    let catalog = Catalog::open_in(dir.path().join("data")).unwrap();
    catalog.add_library(LibraryKind::Shows, &media_dir).unwrap();
    catalog.scan(None, false);
    while catalog.status.lock().running {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }

    catalog.record_progress(&episode, 1044.0, 1200.0);
    assert!(catalog.items()[0].progress.unwrap().resumable());
    let credits = super::SegmentWindow {
        start: 1030.0,
        end: 1200.0,
        confidence: None,
        submission_count: None,
    };
    let segments = super::SkipSegments {
        outro: Some(credits),
        ..Default::default()
    };
    catalog
        .store_segments(&episode, "tt1234567", &segments, "introdb")
        .unwrap();

    let progress = catalog.snapshot().unwrap().items[0].progress.unwrap();
    assert_eq!(progress.position, 1044.0, "preserve the watch position");
    assert!(
        !progress.resumable(),
        "156 seconds left, but credits have started"
    );
    assert!(!catalog.progress(&episode).unwrap().resumable());

    let manual = super::SegmentWindow {
        start: 1080.0,
        ..credits
    };
    catalog
        .save_manual_segment(&episode, super::SegmentKind::Outro, Some(manual))
        .unwrap();
    assert!(
        catalog.items()[0].progress.unwrap().resumable(),
        "manual credits override community credits"
    );
    catalog.record_progress(&episode, manual.start, 1200.0);
    assert!(
        !catalog.items()[0].progress.unwrap().resumable(),
        "the exact credits start counts"
    );
}

#[test]
fn marker_refresh_includes_fresh_negative_lookups() {
    let dir = tempfile::tempdir().unwrap();
    let catalog = Catalog::open_in(dir.path().join("data")).unwrap();
    let movie = dir.path().join("Arrival (2016).mkv");
    std::fs::write(&movie, b"movie").unwrap();
    catalog
        .add_library(LibraryKind::Movies, dir.path())
        .unwrap();
    catalog.scan(None, false);
    while catalog.status.lock().running {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    catalog.db.lock().execute(
        "INSERT INTO title_metadata(title_key, tmdb_id, kind, name, genres, cast_json, imdb_id, fetched_at)
         VALUES (?1, 329865, 'movie', 'Arrival', '[]', '[]', 'tt2543164', 1)",
        [TitleKey::Movie(movie.clone()).encode()],
    ).unwrap();
    catalog.record_skip_lookup(&movie, "none", Some("tt2543164"), 3600);
    assert_eq!(
        catalog.marker_lookup_paths(),
        vec![(movie, "tt2543164".into(), None, None, true)]
    );
}

#[test]
fn reset_rolls_back_database_on_failure_and_reports_cache_cleanup_errors() {
    let dir = tempfile::tempdir().unwrap();
    let catalog = Catalog::open_in(dir.path().to_path_buf()).unwrap();
    let library = catalog
        .add_library(LibraryKind::Movies, dir.path())
        .unwrap();
    let title = TitleKey::Movie(dir.path().join("Fixture.mkv"));
    catalog.set_setting("subtitle_lang", "eng");
    catalog.set_manual_match(&title, "movie", 42);
    catalog.record_match_status(&title, "review");
    let (manual, review) = catalog.match_review_keys();
    assert!(manual.contains(&title));
    assert!(review.contains(&title));
    catalog
        .db
        .lock()
        .execute_batch(
            "CREATE TRIGGER fail_reset BEFORE DELETE ON match_status
         BEGIN SELECT RAISE(ABORT, 'reset fixture'); END;",
        )
        .unwrap();
    let artwork = dir.path().join("artwork");
    let previews = dir.path().join("previews");
    std::fs::write(&artwork, "blocks directory cleanup").unwrap();
    std::fs::create_dir(&previews).unwrap();

    assert!(catalog.reset_local_data().is_err());
    assert_eq!(catalog.manual_match(&title), Some(("movie".into(), 42)));
    assert!(previews.is_dir());

    catalog
        .db
        .lock()
        .execute_batch("DROP TRIGGER fail_reset")
        .unwrap();
    let warnings = catalog.reset_local_data().unwrap();
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].starts_with("artwork: "));
    assert!(!previews.exists());
    assert_eq!(catalog.manual_match(&title), None);
    assert!(catalog.match_review_keys().1.is_empty());
    assert_eq!(catalog.setting("subtitle_lang").as_deref(), Some("eng"));
    assert_eq!(catalog.libraries()[0].id, library);
}

#[test]
fn scans_groups_and_keeps_state_when_root_disappears() {
    let _guard = crate::catalog::test_support::lock();
    let base = std::env::temp_dir().join(format!("flux-catalog-{}", std::process::id()));
    let tv = base.join("TV/Test Show/Season 1");
    std::fs::create_dir_all(&tv).unwrap();
    std::fs::create_dir_all(base.join("data")).unwrap();
    std::os::unix::fs::symlink(base.join("TV"), tv.join("directory-loop")).unwrap();
    for name in [
        "Test.Show.S01E01.Pilot.mkv",
        "Test.Show.S01E02.Second.mkv",
        "Test.Show.S01E01.Pilot.sample.mkv",
    ] {
        std::fs::write(tv.join(name), name).unwrap();
    }
    std::env::set_var("FLUX_PLAYER_DATA", base.join("data"));
    let catalog = Catalog::open().unwrap();
    let roots = [base.join("TV"), base.join("TV Archive")];
    std::fs::create_dir_all(&roots[1]).unwrap();
    let id = catalog
        .add_library_with_folders(LibraryKind::Shows, &roots)
        .unwrap();
    let libraries = catalog.libraries();
    assert_eq!(libraries.len(), 1);
    assert_eq!(
        libraries[0]
            .roots
            .iter()
            .map(|root| root.path.clone())
            .collect::<Vec<_>>(),
        roots
    );
    catalog.scan(None, false);
    while catalog.status.lock().running {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    let items = catalog.items();
    assert_eq!(items.len(), 2, "sample files are skipped");
    let shows = shows(&items, &[id].into_iter().collect());
    assert_eq!(shows.len(), 1);
    assert_eq!(shows[0].title, "Test Show");
    assert_eq!(shows[0].next_up().unwrap().episode, Some(1));

    catalog.set_watched(&tv.join("Test.Show.S01E01.Pilot.mkv"), true);
    let shows = super::shows(&catalog.items(), &[id].into_iter().collect());
    assert_eq!(shows[0].next_up().unwrap().episode, Some(2));

    // Simulate a catalog written by an older parser, then force the
    // same-size episode to be parsed again by changing its stored mtime.
    let show = TitleKey::Show("test-show".into());
    let first_episode = tv.join("Test.Show.S01E01.Pilot.mkv");
    catalog
        .db
        .lock()
        .execute("UPDATE items SET title = 'Test-Show'", [])
        .unwrap();
    catalog.set_manual_match(&show, "tv", 63250);
    catalog
        .db
        .lock()
        .execute(
            "UPDATE items SET mtime = 0 WHERE path = ?1",
            [first_episode.display().to_string()],
        )
        .unwrap();
    catalog.scan(None, false);
    while catalog.status.lock().running {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert!(catalog.progress(&first_episode).unwrap().watched());
    assert_eq!(catalog.manual_match(&show), Some(("tv".into(), 63250)));
    assert_eq!(
        catalog
            .items()
            .iter()
            .find(|item| item.path == first_episode)
            .unwrap()
            .show_key(),
        "test-show"
    );

    let second_season = tv.parent().unwrap().join("Season 2");
    std::fs::create_dir_all(&second_season).unwrap();
    let third_episode = second_season.join("Different.Show.S01E03.Third [tmdbid-63250].mkv");
    std::fs::write(&third_episode, b"third").unwrap();
    catalog.scan(None, false);
    while catalog.status.lock().running {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    // Simulate the old filename-first grouping without changing size or mtime.
    let old_split = TitleKey::Show("different show".into());
    catalog.set_manual_match(&old_split, "tv", 999);
    catalog.record_progress(&third_episode, 40.0, 100.0);
    catalog
        .db
        .lock()
        .execute(
            "UPDATE items SET title = 'Different Show', season = 1 WHERE path = ?1",
            [third_episode.display().to_string()],
        )
        .unwrap();
    catalog.scan(None, false);
    while catalog.status.lock().running {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    let items = catalog.items();
    let third = items
        .iter()
        .find(|item| item.path == third_episode)
        .unwrap();
    assert_eq!(third.show_key(), "test-show");
    assert_eq!(third.season, Some(2));
    assert!(third.progress.is_some_and(|progress| progress.resumable()));
    assert_eq!(super::shows(&items, &[id].into_iter().collect()).len(), 1);
    assert_eq!(catalog.manual_match(&old_split), Some(("tv".into(), 999)));
    let targets = catalog.metadata_targets(true);
    assert_eq!(targets.len(), 1);
    assert_eq!(targets[0].explicit_ids, BTreeSet::from([63250]));

    // Unplug the root: a rescan keeps entries and watch state.
    std::fs::rename(base.join("TV"), base.join("TV-away")).unwrap();
    catalog.scan(None, false);
    while catalog.status.lock().running {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert_eq!(catalog.items().iter().filter(|i| !i.missing).count(), 3);
    assert!(!catalog.status.lock().errors.is_empty());
    std::fs::rename(base.join("TV-away"), base.join("TV")).unwrap();
    catalog.scan(None, false);
    while catalog.status.lock().running {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert_eq!(catalog.items().len(), 3, "no duplicates after reconnect");
    assert!(catalog.items().iter().any(|i| i.watched()));

    // Personal state: marks toggle, ratings clear on repeat, collections,
    // and history from finishing an episode.
    catalog.toggle_mark(&show, Mark::Watchlist);
    catalog.toggle_mark(&show, Mark::Favorite);
    catalog.toggle_mark(&show, Mark::Favorite);
    catalog.set_rating(&show, 4);
    let collection = catalog.create_collection("Weekend").unwrap();
    catalog.toggle_in_collection(collection, &show);
    let personal = catalog.personal();
    assert!(personal.has(&show, Mark::Watchlist));
    assert!(!personal.has(&show, Mark::Favorite));
    assert_eq!(personal.rating(&show), 4);
    assert_eq!(personal.collections[0].titles, vec![show.clone()]);
    assert_eq!(personal.history.len(), 1, "marking watched records history");
    assert_eq!(personal.history[0].label, "S1 E1 Pilot");
    catalog.remove_history(personal.history[0].id);
    catalog.set_rating(&show, 4);
    let personal = catalog.personal();
    assert!(personal.history.is_empty());
    assert_eq!(personal.rating(&show), 0);
    std::fs::remove_dir_all(base).unwrap();
}

#[test]
fn skip_behavior_learns_and_persists() {
    let dir = tempfile::tempdir().unwrap();
    let catalog = Catalog::open_in(dir.path().join("data")).unwrap();
    let key = "tmdb:tv:1399";
    for _ in 0..2 {
        let s = catalog.record_skip_behavior(
            key,
            super::SegmentKind::Intro,
            flux_media_core::markers::SkipBehaviorAction::Skip,
        );
        assert!(!s.auto_skip);
    }
    let s = catalog.record_skip_behavior(
        key,
        super::SegmentKind::Intro,
        flux_media_core::markers::SkipBehaviorAction::Skip,
    );
    assert!(s.auto_skip);
    assert!(catalog
        .skip_behavior(key)
        .is_auto_skip(super::SegmentKind::Intro));
    let w = catalog.record_skip_behavior(
        key,
        super::SegmentKind::Intro,
        flux_media_core::markers::SkipBehaviorAction::Watch,
    );
    assert!(!w.auto_skip);
    assert!(!catalog
        .skip_behavior(key)
        .is_auto_skip(super::SegmentKind::Intro));
}

#[test]
fn continue_watching_keeps_only_most_recent_episode_per_show() {
    use crate::catalog::{Item, ItemKind};
    use crate::media::Progress;
    use std::collections::HashSet;
    use std::path::PathBuf;

    let tv_libs = HashSet::from([1_i64]);
    let items = vec![
        Item {
            id: 1,
            library_id: 1,
            path: PathBuf::from("/tv/Show/S01E19.mkv"),
            title: "Show".into(),
            season: Some(1),
            episode: Some(19),
            progress: Some(Progress {
                position: 400.0,
                duration: 1200.0,
                updated: 100,
                ..Default::default()
            }),
            ..Default::default()
        },
        Item {
            id: 2,
            library_id: 1,
            path: PathBuf::from("/tv/Show/S01E21.mkv"),
            title: "Show".into(),
            season: Some(1),
            episode: Some(21),
            progress: Some(Progress {
                position: 300.0,
                duration: 1200.0,
                updated: 200,
                ..Default::default()
            }),
            ..Default::default()
        },
        Item {
            id: 3,
            library_id: 1,
            path: PathBuf::from("server://srv/series/show"),
            title: "Show".into(),
            kind: ItemKind::Series,
            progress: Some(Progress {
                position: 300.0,
                duration: 1200.0,
                updated: 300,
                ..Default::default()
            }),
            ..Default::default()
        },
        Item {
            id: 4,
            library_id: 2,
            path: PathBuf::from("/movies/Film.mkv"),
            title: "Film".into(),
            progress: Some(Progress {
                position: 500.0,
                duration: 5400.0,
                updated: 150,
                ..Default::default()
            }),
            ..Default::default()
        },
    ];
    let kept = crate::shell_ui::home::dedupe_continue_watching(&items, &tv_libs, |_| true);
    let ids: Vec<i64> = kept.into_iter().map(|i| i.id).collect();
    assert_eq!(ids, vec![2, 4]);
}

#[test]
fn chapter_kind_and_seek_guard_handle_opening_credits_and_scrubs() {
    assert_eq!(
        crate::app::playback::chapter_kind("Opening Credits"),
        Some(super::SegmentKind::Intro)
    );
    assert_eq!(
        crate::app::playback::chapter_kind("End Credits"),
        Some(super::SegmentKind::Outro)
    );
    assert!(!crate::app::tick::should_record_watch_segment(
        5.0, 25.0, 1.0
    ));
    assert!(crate::app::tick::should_record_watch_segment(
        15.0, 15.0, 1.0
    ));
}

#[test]
fn library_watch_coalesces_nested_changes_and_respects_auto_refresh() {
    use std::time::{Duration, Instant};

    let dir = tempfile::tempdir().unwrap();
    let movies = dir.path().join("Movies");
    let nested = movies.join("New");
    let shows = dir.path().join("Shows");
    std::fs::create_dir_all(&nested).unwrap();
    std::fs::create_dir(&shows).unwrap();
    let catalog = Catalog::open_in(dir.path().join("data")).unwrap();
    let id = catalog.add_library(LibraryKind::Movies, &movies).unwrap();
    let tv = catalog.add_library(LibraryKind::Shows, &shows).unwrap();
    catalog.set_auto_refresh(tv, false);
    let mut watches = super::LibraryWatches::default();
    watches.update(&catalog.libraries());

    std::fs::write(shows.join("Example.S01E01.mkv"), b"episode").unwrap();
    for name in ["First.mkv", "Second.mp4"] {
        std::fs::write(nested.join(name), b"movie").unwrap();
    }

    let started = Instant::now();
    loop {
        if let Some(changed) = watches.next_ready(Instant::now()) {
            assert_eq!(changed, id);
            assert!(started.elapsed() >= Duration::from_secs(2));
            catalog.scan(Some(changed), true);
            break;
        }
        assert!(
            started.elapsed() < Duration::from_secs(12),
            "no FSEvents delivery"
        );
        std::thread::sleep(Duration::from_millis(50));
    }
    while catalog.status.lock().running {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(catalog.items().len(), 2);
    assert_eq!(
        watches.next_ready(Instant::now() + Duration::from_secs(3)),
        None
    );
    catalog.set_auto_refresh(id, false);
    watches.update(&catalog.libraries());
    assert_eq!(
        watches.next_ready(Instant::now() + Duration::from_secs(6)),
        None
    );
}

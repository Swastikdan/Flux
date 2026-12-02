//! Sync tests: shared key format, address rules, and record round trips
//! against a temporary catalog.

use rusqlite::params;
use serde_json::{json, Value};

use super::keys::{episode_key, movie_key, series_key, slug, Index};
use super::records::{apply, deferred, outbox_len, outgoing, seed, Record, UNKNOWN_TIME};
use super::*;
use crate::catalog::{Mark, TitleKey};

/// A temporary catalog with one movie library holding `file_name`, indexed
/// as `title (year)`. Keep the guard and directory alive for the test.
fn movie_catalog(file_name: &str, title: &str, year: u32) -> (std::sync::MutexGuard<'static, ()>, tempfile::TempDir, Catalog, std::path::PathBuf) {
    let guard = crate::catalog::test_support::lock();
    let dir = tempfile::tempdir().unwrap();
    let catalog = Catalog::open_in(dir.path().to_path_buf()).unwrap();
    let library = catalog.add_library(crate::catalog::LibraryKind::Movies, dir.path()).unwrap();
    let file = dir.path().join(file_name);
    std::fs::write(&file, b"x").unwrap();
    catalog
        .db_handle()
        .lock()
        .execute(
            "INSERT INTO items(library_id, root_id, path, size, mtime, title, year, added_at)
             SELECT ?1, id, ?2, 1, 0, ?3, ?4, 0 FROM roots WHERE library_id = ?1",
            params![library, file.display().to_string(), title, year],
        )
        .unwrap();
    (guard, dir, catalog, file)
}

fn record(kind: &str, key: &str, value: Value, at: i64) -> Record {
    Record { kind: kind.into(), key: key.into(), deleted: value.is_null(), value, updated_at: at, device_id: None }
}

#[test]
fn keys_match_the_shared_client() {
    assert_eq!(slug("Léon: The Professional"), "leon-the-professional");
    assert_eq!(slug("  Fast & Furious 6 "), "fast-and-furious-6");
    assert_eq!(slug("Amélie (2001)"), "amelie-2001");
    assert_eq!(slug("¿Qué pasó?"), "que-paso");
    // Outputs of `keys.ts` `slug` for the same inputs.
    assert_eq!(slug("Señor Ávila"), "senor-avila");
    assert_eq!(slug("Ça brûle"), "ca-brule");
    assert_eq!(slug("Dvě Č ů ž"), "dve-c-u-z");
    assert_eq!(movie_key(Some(603), "The Matrix", Some(1999)).as_deref(), Some("tmdb:movie:603"));
    assert_eq!(movie_key(None, "The Matrix", Some(1999)).as_deref(), Some("name:movie:the-matrix:1999"));
    assert_eq!(movie_key(None, "The Matrix", None).as_deref(), Some("name:movie:the-matrix"));
    assert_eq!(movie_key(None, "!!", None), None);
    assert_eq!(episode_key(Some(1399), "Game of Thrones", 1, 2).as_deref(), Some("tmdb:tv:1399:s1e2"));
    assert_eq!(episode_key(None, "Some Show", 0, 3).as_deref(), Some("name:tv:some-show:s0e3"));
    assert_eq!(episode_key(None, "Some Show", 1, 0), None);
    assert_eq!(series_key(None, "Some Show").as_deref(), Some("name:tv:some-show"));
}

#[test]
fn server_addresses_follow_the_client_rules() {
    assert_eq!(normalize_url("sync.example.com/").unwrap(), "https://sync.example.com");
    assert_eq!(normalize_url(" HTTPS://Sync.Example.com/base/?x=1#y ").unwrap(), "https://sync.example.com/base");
    assert_eq!(normalize_url("http://localhost:8787").unwrap(), "http://localhost:8787");
    assert_eq!(normalize_url("http://127.0.0.1:8787/").unwrap(), "http://127.0.0.1:8787");
    assert!(normalize_url("http://sync.example.com").is_err());
    assert!(normalize_url("https://user:pass@sync.example.com").is_err());
    assert!(normalize_url("").is_err());
}

#[test]
fn remote_records_land_on_local_files_or_wait_for_them() {
    let (_guard, _dir, catalog, file) = movie_catalog("The Matrix (1999).mkv", "The Matrix", 1999);
    let index = Index::build(&catalog);
    let here = "name:movie:the-matrix:1999";
    assert!(apply(&catalog, &index, &[
        record("progress", here, json!({ "position": 600.0, "duration": 6000.0, "played": false }), 1_000_000),
        record("watchlist", here, Value::Bool(true), 1_000_000),
        record("progress", "tmdb:movie:1", json!({ "position": 5.0, "duration": 10.0, "played": false }), 1_000_000),
    ]));
    let progress = catalog.progress(&file).unwrap();
    assert_eq!((progress.position, progress.duration), (600.0, 6000.0));
    assert!(catalog.personal().has(&TitleKey::Movie(file.clone()), Mark::Watchlist));
    assert_eq!(deferred(&catalog).len(), 1, "a title not on this Mac waits");

    // Played elsewhere finishes it here; a tombstone clears the watchlist.
    apply(&catalog, &index, &[
        record("progress", here, json!({ "position": 0.0, "duration": null, "played": true }), 2_000_000),
        record("watchlist", here, Value::Null, 2_000_000),
    ]);
    assert!(catalog.progress(&file).unwrap().watched());
    assert!(!catalog.personal().has(&TitleKey::Movie(file.clone()), Mark::Watchlist));
}

#[test]
fn edits_are_queued_only_while_sync_is_on_and_push_with_their_sync_key() {
    let (_guard, _dir, catalog, file) = movie_catalog("Heat.mkv", "Heat", 1995);
    catalog.record_progress(&file, 30.0, 100.0);
    assert_eq!(outbox_len(&catalog), 0, "sync off: nothing queued");

    catalog.set_sync_on(true);
    seed(&catalog);
    catalog.toggle_mark(&TitleKey::Movie(file.clone()), Mark::Watchlist);
    let index = Index::build(&catalog);
    let mut records: Vec<Record> = outgoing(&catalog, &index, 0).into_iter().map(|o| o.record).collect();
    records.sort_by(|a, b| a.kind.cmp(&b.kind));
    assert_eq!(records.len(), 2);
    assert_eq!((records[0].kind.as_str(), records[0].key.as_str()), ("progress", "name:movie:heat:1995"));
    assert_eq!(records[0].value, json!({ "position": 30.0, "duration": 100.0, "played": false }));
    assert_eq!((records[1].kind.as_str(), records[1].value.clone()), ("watchlist", Value::Bool(true)));
}
#[test]
fn newest_record_wins_across_keys_and_local_edits_beat_older_remote_ones() {
    let (_guard, _dir, catalog, file) = movie_catalog("Heat (1995).mkv", "Heat", 1995);
    let index = Index::build(&catalog);
    let here = "name:movie:heat:1995";
    // Favorites and ratings sync too.
    apply(&catalog, &index, &[
        record("favorite", here, Value::Bool(true), 1_000_000),
        record("rating", here, json!(4), 1_000_000),
        record("progress", here, json!({ "position": 10.0, "duration": 100.0, "played": false }), 1_000_000),
    ]);
    let title = TitleKey::Movie(file.clone());
    assert!(catalog.personal().has(&title, Mark::Favorite));
    assert_eq!(catalog.personal().rating(&title), 4);
    // An edit made on this Mac after that wins over an older remote record.
    catalog.record_progress(&file, 50.0, 100.0);
    apply(&catalog, &index, &[record("progress", here, json!({ "position": 20.0, "duration": 100.0, "played": false }), 2_000_000)]);
    assert_eq!(catalog.progress(&file).unwrap().position, 50.0);
    // Two records for one file in a batch: the newer one lands.
    let later = (crate::catalog::now() + 60) * 1000;
    apply(&catalog, &index, &[
        record("progress", "name:movie:heat:1995", json!({ "position": 70.0, "duration": 100.0, "played": false }), later),
        record("progress", "name:movie:heat:1995", json!({ "position": 90.0, "duration": 100.0, "played": false }), later - 10),
    ]);
    assert_eq!(catalog.progress(&file).unwrap().position, 70.0);
    assert!(deferred(&catalog).is_empty());
}

#[test]
fn seeded_history_keeps_its_real_edit_time() {
    let (_guard, _dir, catalog, file) = movie_catalog("Heat.mkv", "Heat", 1995);
    catalog.record_progress(&file, 30.0, 100.0);
    catalog.set_rating(&TitleKey::Movie(file.clone()), 5);
    let edited = catalog.progress(&file).unwrap().updated as i64 * 1000;
    catalog.set_sync_on(true);
    seed(&catalog);
    let index = Index::build(&catalog);
    let records: Vec<Record> = outgoing(&catalog, &index, 0).into_iter().map(|o| o.record).collect();
    let progress = records.iter().find(|r| r.kind == "progress").unwrap();
    assert_eq!(progress.updated_at, edited);
    let rating = records.iter().find(|r| r.kind == "rating").unwrap();
    assert_eq!((rating.value.clone(), rating.updated_at), (json!(5), UNKNOWN_TIME));
}

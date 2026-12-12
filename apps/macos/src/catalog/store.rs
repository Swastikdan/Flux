//! Opening the database: schema, additive migrations, legacy progress
//! import, and read-only snapshots for the UI.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use anyhow::Result;
use parking_lot::Mutex;
use rusqlite::{params, Connection, OpenFlags};

use super::{
    data_dir, Catalog, EpisodeMeta, Item, Library, LibraryKind, Personal, ScanStatus, TitleKey,
    TitleMeta,
};

/// Everything the library UI renders, read in one consistent transaction.
pub struct CatalogSnapshot {
    pub(crate) libraries: Vec<Library>,
    pub(crate) items: Vec<Item>,
    pub(crate) personal: Personal,
    pub(crate) episode_metas: std::collections::HashMap<PathBuf, EpisodeMeta>,
    pub(crate) metas: std::collections::HashMap<TitleKey, TitleMeta>,
    /// Titles still being identified; see [`Catalog::identifying`].
    pub(crate) identifying: HashSet<TitleKey>,
}

impl Catalog {
    pub fn open() -> Result<Self> {
        Self::open_in(data_dir())
    }

    pub(crate) fn open_in(dir: PathBuf) -> Result<Self> {
        std::fs::create_dir_all(&dir)?;
        let db = Connection::open(dir.join("library.sqlite"))?;
        db.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA foreign_keys=ON;
             PRAGMA synchronous=NORMAL;
             PRAGMA cache_size=-16384;
             PRAGMA mmap_size=268435456;
             PRAGMA temp_store=MEMORY;
             PRAGMA busy_timeout=5000;
             CREATE TABLE IF NOT EXISTS libraries (
               id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL,
               auto_refresh INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS roots (
               id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
               path TEXT NOT NULL, UNIQUE(library_id, path));
             CREATE TABLE IF NOT EXISTS items (
               id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
               root_id INTEGER NOT NULL REFERENCES roots(id) ON DELETE CASCADE,
               path TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, mtime INTEGER NOT NULL,
               title TEXT NOT NULL, year INTEGER, season INTEGER, episode INTEGER, episode_title TEXT,
               poster TEXT, added_at INTEGER NOT NULL, missing INTEGER NOT NULL DEFAULT 0);
             CREATE INDEX IF NOT EXISTS items_library ON items(library_id);
             CREATE INDEX IF NOT EXISTS items_root ON items(root_id);
             CREATE TABLE IF NOT EXISTS progress (
               key TEXT PRIMARY KEY, path TEXT NOT NULL, position REAL NOT NULL, duration REAL NOT NULL,
               updated INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS marks (
               title_key TEXT NOT NULL, kind TEXT NOT NULL, created_at INTEGER NOT NULL,
               PRIMARY KEY(title_key, kind));
             CREATE TABLE IF NOT EXISTS ratings (title_key TEXT PRIMARY KEY, rating INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS collections (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS collection_items (
               collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
               title_key TEXT NOT NULL, added_at INTEGER NOT NULL, PRIMARY KEY(collection_id, title_key));
             CREATE TABLE IF NOT EXISTS history (
               id INTEGER PRIMARY KEY, path TEXT NOT NULL, title TEXT NOT NULL, label TEXT NOT NULL,
               watched_at INTEGER NOT NULL);",
        )?;
        // Additive migrations for databases created by earlier builds.
        let _ = db.execute("ALTER TABLE items ADD COLUMN backdrop TEXT", []);
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
        )?;
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS tmdb_cache (
               key INTEGER PRIMARY KEY, endpoint TEXT NOT NULL, body TEXT NOT NULL, expires_at INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS title_metadata (
               title_key TEXT PRIMARY KEY, tmdb_id INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
               overview TEXT, year INTEGER, rating REAL, runtime INTEGER, certification TEXT,
               genres TEXT NOT NULL DEFAULT '[]', cast_json TEXT NOT NULL DEFAULT '[]',
               poster_file TEXT, backdrop_file TEXT, logo_file TEXT, imdb_id TEXT,
               manual INTEGER NOT NULL DEFAULT 0, matched INTEGER NOT NULL DEFAULT 1, fetched_at INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS episode_metadata (
               path TEXT PRIMARY KEY, still_file TEXT, name TEXT, overview TEXT);
             CREATE TABLE IF NOT EXISTS manual_matches (
               title_key TEXT PRIMARY KEY, kind TEXT NOT NULL, tmdb_id INTEGER NOT NULL, created_at INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS match_status (
               title_key TEXT PRIMARY KEY, status TEXT NOT NULL, attempted_at INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS skip_segments (
               path TEXT NOT NULL, kind TEXT NOT NULL, start_seconds REAL NOT NULL, end_seconds REAL NOT NULL,
               confidence REAL, submission_count INTEGER, source TEXT NOT NULL, updated_at INTEGER NOT NULL,
               PRIMARY KEY(path, kind));
             CREATE TABLE IF NOT EXISTS local_skip_segments (
               path TEXT NOT NULL, kind TEXT NOT NULL, start_seconds REAL NOT NULL, end_seconds REAL NOT NULL,
               PRIMARY KEY(path, kind));
             CREATE TABLE IF NOT EXISTS skip_lookups (
               path TEXT PRIMARY KEY, status TEXT NOT NULL, imdb_id TEXT, expires_at INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS skip_behavior (
               series_key TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('intro', 'recap')),
               skip_count INTEGER NOT NULL DEFAULT 0, watch_count INTEGER NOT NULL DEFAULT 0,
               updated_at INTEGER NOT NULL, PRIMARY KEY(series_key, kind));",
        )?;
        db.set_prepared_statement_cache_capacity(256);
        let _ = db.execute_batch("PRAGMA optimize = 0x10002;");
        let credentials = Arc::new(crate::credentials::Credentials::new(&dir));
        let catalog = Self {
            credentials,
            db: Arc::new(Mutex::new(db)),
            dir,
            status: Arc::new(Mutex::new(ScanStatus::default())),
            metadata_work: Default::default(),
            identify_queued: Default::default(),
            metadata_epoch: Arc::new(AtomicU64::new(0)),
        };
        catalog.import_legacy_progress(&catalog.dir);
        Ok(catalog)
    }

    /// Uses a separate connection so reading a large library never holds the
    /// mutex that protects settings and playback writes.
    pub fn snapshot(&self) -> Result<CatalogSnapshot> {
        let db = Connection::open_with_flags(
            self.dir.join("library.sqlite"),
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        db.execute_batch(
            "PRAGMA query_only=ON;
             PRAGMA cache_size=-8192;
             PRAGMA temp_store=MEMORY;
             PRAGMA busy_timeout=5000;
             BEGIN DEFERRED;",
        )?;
        let reader = Self {
            db: Arc::new(Mutex::new(db)),
            ..self.clone()
        };
        let libraries = reader.libraries();
        let items = reader.items();
        let tv = libraries
            .iter()
            .filter(|library| library.kind == LibraryKind::Shows)
            .map(|library| library.id)
            .collect::<HashSet<_>>();
        let mut keys = HashSet::new();
        for item in &items {
            if !item.missing && tv.contains(&item.library_id) {
                keys.insert(TitleKey::Show(item.show_key()));
            }
            if item.season.is_none() {
                keys.insert(TitleKey::Movie(item.path.clone()));
            }
        }
        let personal = reader.personal();
        let episode_metas = reader.library_episode_metadata();
        let metas = reader.matched_title_metadata(&keys);
        let identifying = reader.identifying(&keys);
        Ok(CatalogSnapshot {
            libraries,
            items,
            personal,
            episode_metas,
            metas,
            identifying,
        })
    }

    /// Titles not yet tried against TMDB while a scan, or the identification
    /// pass that follows it, is running. The library hides them until the
    /// attempt ends, so a new title never shows its file name and then swaps
    /// to its real name and art. Once nothing is running (done, offline or no
    /// token) this is empty and every title shows with whatever it has.
    fn identifying(&self, keys: &HashSet<TitleKey>) -> HashSet<TitleKey> {
        let running =
            self.status.lock().running || self.identify_queued.load(Ordering::Relaxed) > 0;
        if !running || self.tmdb_token().is_none() {
            return HashSet::new();
        }
        let db = self.db.lock();
        let Ok(mut stmt) = db.prepare_cached(
            "SELECT title_key FROM match_status UNION SELECT title_key FROM title_metadata",
        ) else {
            return HashSet::new();
        };
        let attempted: HashSet<String> = stmt
            .query_map([], |r| r.get(0))
            .map(|rows| rows.flatten().collect())
            .unwrap_or_default();
        keys.iter()
            .filter(|key| !attempted.contains(&key.encode()))
            .cloned()
            .collect()
    }

    /// Keeps resume points recorded by the earlier per-file progress store.
    fn import_legacy_progress(&self, dir: &Path) {
        let legacy = dir.join("progress.tsv");
        let Ok(text) = std::fs::read_to_string(&legacy) else {
            return;
        };
        let mut db = self.db.lock();
        if let Ok(tx) = db.transaction() {
            for line in text.lines() {
                let parts: Vec<&str> = line.splitn(4, '\t').collect();
                if let [pos, dur, upd, key] = parts[..] {
                    let path = key.rsplit_once('#').map(|(p, _)| p).unwrap_or(key);
                    let _ = tx.execute(
                        "INSERT OR IGNORE INTO progress(key, path, position, duration, updated) VALUES (?1, ?2, ?3, ?4, ?5)",
                        params![key, path, pos.parse::<f64>().unwrap_or(0.0), dur.parse::<f64>().unwrap_or(0.0), upd.parse::<i64>().unwrap_or(0)],
                    );
                }
            }
            let _ = tx.commit();
        }
        let _ = std::fs::rename(&legacy, legacy.with_extension("tsv.imported"));
    }
}

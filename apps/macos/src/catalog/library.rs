//! Watch progress, the sync outbox hook, library and root management, and
//! reading scanned items.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;

use anyhow::Result;
use rusqlite::{params, OptionalExtension};

use crate::media::Progress;

use super::{now, progress_key, Catalog, Item, ItemKind, ItemSource, Library, LibraryKind, Root};

impl Catalog {
    // MARK: Watch state

    pub fn progress(&self, path: &Path) -> Option<Progress> {
        let mut progress = self.db
            .lock()
            .query_row(
                "SELECT position, duration, updated FROM progress WHERE key = ?1",
                params![progress_key(path)],
                |row| Ok(Progress { position: row.get(0)?, duration: row.get(1)?, updated: row.get::<_, i64>(2)? as u64, ..Default::default() }),
            )
            .optional()
            .ok()
            .flatten()?;
        progress.credits_start = self.credits_start(path, progress.duration);
        Some(progress)
    }

    pub fn record_progress(&self, path: &Path, position: f64, duration: f64) {
        if !(duration > 0.0 && position.is_finite()) {
            return;
        }
        let was_watched = self.progress(path).is_some_and(|p| p.watched());
        let now_watched = Progress { position, duration, credits_start: self.credits_start(path, duration), ..Default::default() }.watched();
        if now_watched && !was_watched {
            self.add_history(path);
        }
        let _ = self.db.lock().execute(
            "INSERT INTO progress(key, path, position, duration, updated) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(key) DO UPDATE SET position = excluded.position, duration = excluded.duration, updated = excluded.updated",
            params![progress_key(path), path.display().to_string(), position, duration, now()],
        );
        self.queue_sync("progress", &path.display().to_string());
    }

    pub fn set_watched(&self, path: &Path, watched: bool) {
        let duration = self.progress(path).map(|p| p.duration).filter(|d| *d > 0.0).unwrap_or(1.0);
        if watched {
            self.record_progress(path, duration, duration);
        } else {
            let _ = self.db.lock().execute("DELETE FROM progress WHERE key = ?1", params![progress_key(path)]);
            self.queue_sync("progress", &path.display().to_string());
        }
    }

    /// Queues a local edit for Flux Sync, if it is on. `local` is a file path
    /// (progress) or an encoded title key (watchlist, favorite, hidden, rating); the sync key is worked
    /// out when it is pushed, so a match that lands later still applies.
    pub(crate) fn queue_sync(&self, kind: &str, local: &str) {
        if !self.sync_on.load(Ordering::Relaxed) {
            return;
        }
        let _ = self.db.lock().execute(
            "INSERT INTO sync_outbox(kind, local, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(kind, local) DO UPDATE SET updated_at = MAX(excluded.updated_at, sync_outbox.updated_at + 1)",
            params![kind, local, crate::sync::now_ms()],
        );
        self.sync_edits.fetch_add(1, Ordering::Relaxed);
    }

    pub(crate) fn sync_edits(&self) -> u64 {
        self.sync_edits.load(Ordering::Relaxed)
    }

    pub(crate) fn set_sync_on(&self, on: bool) {
        self.sync_on.store(on, Ordering::Relaxed);
    }

    pub(crate) fn credentials(&self) -> &crate::credentials::Credentials {
        &self.credentials
    }

    // MARK: Libraries

    pub fn libraries(&self) -> Vec<Library> {
        let db = self.db.lock();
        let mut libraries: Vec<Library> = db
            .prepare("SELECT id, name, kind, auto_refresh, (SELECT COUNT(*) FROM items WHERE library_id = libraries.id AND missing = 0) FROM libraries ORDER BY id")
            .and_then(|mut stmt| {
                stmt.query_map([], |row| {
                    Ok(Library {
                        id: row.get(0)?,
                        name: row.get(1)?,
                        kind: LibraryKind::parse(&row.get::<_, String>(2)?),
                        auto_refresh: row.get::<_, i64>(3)? != 0,
                        roots: Vec::new(),
                        item_count: row.get(4)?,
                    })
                })?
                .collect()
            })
            .unwrap_or_default();
        for library in &mut libraries {
            library.roots = db
                .prepare("SELECT id, path FROM roots WHERE library_id = ?1 ORDER BY path")
                .and_then(|mut stmt| {
                    stmt.query_map(params![library.id], |row| {
                        let path = PathBuf::from(row.get::<_, String>(1)?);
                        Ok(Root { id: row.get(0)?, available: path.is_dir(), path })
                    })?
                    .collect()
                })
                .unwrap_or_default();
        }
        libraries
    }

    pub fn add_library(&self, kind: LibraryKind, folder: &Path) -> Result<i64> {
        self.add_library_with_folders(kind, &[folder])
    }

    pub fn add_library_with_folders(&self, kind: LibraryKind, folders: &[impl AsRef<Path>]) -> Result<i64> {
        let first = folders.first().ok_or_else(|| anyhow::anyhow!("Choose at least one folder"))?.as_ref();
        let name = first.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| kind.label().into());
        let mut db = self.db.lock();
        let transaction = db.transaction()?;
        transaction.execute("INSERT INTO libraries(name, kind, auto_refresh, created_at) VALUES (?1, ?2, 1, ?3)", params![name, kind.as_str(), now()])?;
        let id = transaction.last_insert_rowid();
        for folder in folders {
            transaction.execute(
                "INSERT OR IGNORE INTO roots(library_id, path) VALUES (?1, ?2)",
                params![id, folder.as_ref().display().to_string()],
            )?;
        }
        transaction.commit()?;
        Ok(id)
    }

    pub fn add_root(&self, library_id: i64, folder: &Path) -> Result<()> {
        self.db.lock().execute(
            "INSERT OR IGNORE INTO roots(library_id, path) VALUES (?1, ?2)",
            params![library_id, folder.display().to_string()],
        )?;
        Ok(())
    }

    /// Removes the folder from the library (and its catalog entries). Files
    /// on disk and watch progress are untouched.
    pub fn remove_root(&self, root_id: i64) {
        let _ = self.db.lock().execute("DELETE FROM roots WHERE id = ?1", params![root_id]);
    }

    pub fn remove_library(&self, library_id: i64) {
        let _ = self.db.lock().execute("DELETE FROM libraries WHERE id = ?1", params![library_id]);
    }

    /// Forgets catalog rows (and their watch progress) for deleted files.
    pub fn delete_items(&self, paths: &[PathBuf]) {
        let db = self.db.lock();
        for path in paths {
            let text = path.to_string_lossy();
            let _ = db.execute("DELETE FROM progress WHERE path = ?1", params![text]);
            let _ = db.execute("DELETE FROM items WHERE path = ?1", params![text]);
        }
    }

    pub fn set_auto_refresh(&self, library_id: i64, enabled: bool) {
        let _ = self.db.lock().execute("UPDATE libraries SET auto_refresh = ?2 WHERE id = ?1", params![library_id, enabled as i64]);
    }

    // MARK: Items

    pub fn items(&self) -> Vec<Item> {
        let mut items: Vec<Item> = self.db.lock().prepare(
            "SELECT i.id, i.library_id, i.path, i.title, i.year, i.season, i.episode, i.episode_title, i.poster, i.added_at, i.missing,
                    p.position, p.duration, p.updated, i.backdrop
             FROM items i LEFT JOIN progress p ON p.key = i.path || '#' || i.size
             ORDER BY i.title COLLATE NOCASE, i.season, i.episode, i.path",
        )
        .and_then(|mut stmt| {
            stmt.query_map([], |row| {
                let position: Option<f64> = row.get(11)?;
                Ok(Item {
                    id: row.get(0)?,
                    library_id: row.get(1)?,
                    path: PathBuf::from(row.get::<_, String>(2)?),
                    title: row.get(3)?,
                    year: row.get(4)?,
                    season: row.get(5)?,
                    episode: row.get(6)?,
                    episode_title: row.get(7)?,
                    poster: row.get::<_, Option<String>>(8)?.map(PathBuf::from),
                    backdrop: row.get::<_, Option<String>>(14)?.map(PathBuf::from),
                    added_at: row.get(9)?,
                    missing: row.get::<_, i64>(10)? != 0,
                    progress: position.map(|position| Progress {
                        position,
                        duration: row.get::<_, f64>(12).unwrap_or(0.0),
                        updated: row.get::<_, i64>(13).unwrap_or(0) as u64,
                        ..Default::default()
                    }),
                    kind: ItemKind::Playable,
                    source: ItemSource::Local,
                })
            })?
            .collect()
        })
        .unwrap_or_default();
        for item in &mut items {
            if let Some(progress) = &mut item.progress {
                progress.credits_start = self.credits_start(&item.path, progress.duration);
            }
        }
        items
    }

    /// Ids of the TV libraries.
    pub(crate) fn tv_library_ids_pub(&self) -> HashSet<i64> {
        self.db
            .lock()
            .prepare("SELECT id FROM libraries WHERE kind = 'tv'")
            .and_then(|mut stmt| stmt.query_map([], |r| r.get::<_, i64>(0)).map(|rows| rows.flatten().collect()))
            .unwrap_or_default()
    }
}

//! Key/value settings, the TMDB token, the metadata epoch and the shared
//! database handle for background workers.

use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use anyhow::{Context as _, Result};
use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension};

use super::{data_dir, Catalog};

impl Catalog {
    pub fn setting(&self, key: &str) -> Option<String> {
        self.db
            .lock()
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![key],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten()
    }

    pub fn set_setting(&self, key: &str, value: &str) {
        let _ = self.db.lock().execute(
            "INSERT INTO settings(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        );
    }

    // MARK: Metadata store

    /// Where an artwork download for a TMDB image path should live. TMDB
    /// paths are `/abcd1234….jpg`, so the file name alone is unique.
    pub fn artwork_cache_path(&self, image_path: &str) -> Option<PathBuf> {
        let name = image_path.strip_prefix('/')?;
        if name.is_empty()
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
            || !name.as_bytes()[0].is_ascii_alphanumeric()
        {
            return None;
        }
        Some(data_dir().join("artwork").join(name))
    }

    pub fn clear_tmdb_cache(&self) -> rusqlite::Result<usize> {
        self.db.lock().execute("DELETE FROM tmdb_cache", [])
    }

    /// Clears the catalog, watch progress, match history, TMDB cache,
    /// downloaded artwork and playback caches. Libraries, folders, personal
    /// lists, hand-made skip markers and preferences are kept.
    pub fn reset_local_data(&self) -> Result<Vec<String>> {
        let _metadata = self
            .metadata_work
            .try_lock()
            .ok_or_else(|| anyhow::anyhow!("Wait for metadata work to finish, then try again."))?;
        let scan = self.status.lock();
        anyhow::ensure!(
            !scan.running,
            "Wait for the library scan to finish, then try again."
        );
        let mut db = self.db.lock();
        let transaction = db.transaction()?;
        transaction.execute_batch(
            "DELETE FROM items; DELETE FROM progress; DELETE FROM history;
             DELETE FROM tmdb_cache; DELETE FROM title_metadata; DELETE FROM episode_metadata;
             DELETE FROM manual_matches; DELETE FROM match_status;
             DELETE FROM skip_segments; DELETE FROM skip_lookups;",
        )?;
        // Prevent a leftover legacy file from restoring cleared progress at startup.
        match std::fs::remove_file(self.dir.join("progress.tsv")) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error).context("remove legacy watch progress"),
        }
        transaction.commit()?;
        drop(db);
        drop(scan);
        let mut cleanup_errors = Vec::new();
        for sub in ["artwork", "previews"] {
            if let Err(error) = std::fs::remove_dir_all(self.dir.join(sub)) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    cleanup_errors.push(format!("{sub}: {error}"));
                }
            }
        }
        self.bump_metadata_epoch();
        Ok(cleanup_errors)
    }

    pub fn tmdb_token(&self) -> Option<String> {
        crate::metadata::token(self)
    }

    pub fn stored_tmdb_token(&self) -> Option<String> {
        self.credentials.token()
    }

    #[cfg_attr(test, allow(dead_code))]
    pub fn load_tmdb_token(&self) -> Result<()> {
        self.credentials.load(&self.dir.join("library.sqlite"))
    }

    pub fn set_tmdb_token(&self, token: &str) -> Result<()> {
        self.credentials
            .save(token.trim(), &self.dir.join("library.sqlite"))?;
        self.bump_metadata_epoch();
        Ok(())
    }

    /// Identifies a scan's new titles in the background. They stay hidden
    /// (see `identifying`) from now until this pass ends.
    pub fn identify_new_titles(&self) {
        self.identify_queued.fetch_add(1, Ordering::Relaxed);
        let catalog = self.clone();
        std::thread::spawn(move || {
            crate::metadata::enrich_missing(&catalog);
            catalog.identify_queued.fetch_sub(1, Ordering::Relaxed);
            catalog.bump_metadata_epoch();
        });
    }

    pub fn bump_metadata_epoch(&self) {
        self.metadata_epoch.fetch_add(1, Ordering::Relaxed);
    }

    pub fn metadata_epoch(&self) -> u64 {
        self.metadata_epoch.load(Ordering::Relaxed)
    }

    /// Handle for background workers that share the connection (the TMDB
    /// response cache lives in the same database).
    pub(crate) fn db_handle(&self) -> Arc<Mutex<Connection>> {
        self.db.clone()
    }
}

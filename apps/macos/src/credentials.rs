use std::fs;
use std::io::{ErrorKind, Write};
use std::os::unix::fs::DirBuilderExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use anyhow::{Context, Result};
use parking_lot::Mutex;
use rusqlite::{Connection, OptionalExtension};

static STORAGE_DISABLED: AtomicBool = AtomicBool::new(false);

/// Keep self-tests signed out without touching the user's saved credentials.
pub fn disable_storage() {
    STORAGE_DISABLED.store(true, Ordering::Relaxed);
}

pub(crate) struct CredentialFile(PathBuf);

impl CredentialFile {
    pub fn new(profile: &Path, name: &str) -> Self {
        Self(profile.join("credentials").join(name))
    }

    pub fn read(&self) -> Result<Option<String>> {
        if STORAGE_DISABLED.load(Ordering::Relaxed) {
            return Ok(None);
        }
        match fs::read_to_string(&self.0) {
            Ok(value) => Ok(Some(value)),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error).context("Couldn’t read saved credentials."),
        }
    }

    pub fn save(&self, bytes: &[u8]) -> Result<()> {
        if STORAGE_DISABLED.load(Ordering::Relaxed) {
            return Ok(());
        }
        let dir = self.0.parent().unwrap();
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(dir)?;
        // NamedTempFile creates an owner-only file. Replace atomically so a
        // failed write leaves the previous sign-in intact.
        let mut file = tempfile::NamedTempFile::new_in(dir)?;
        file.write_all(bytes)?;
        file.persist(&self.0)?;
        Ok(())
    }

    pub fn clear(&self) -> Result<()> {
        if STORAGE_DISABLED.load(Ordering::Relaxed) {
            return Ok(());
        }
        match fs::remove_file(&self.0) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error).context("Couldn’t remove saved credentials."),
        }
    }
}

pub struct Credentials {
    tmdb: CredentialFile,
    pebbly: CredentialFile,
    work: Mutex<()>,
    token: Mutex<Option<String>>,
}

impl Credentials {
    pub fn new(profile: &Path) -> Self {
        Self {
            tmdb: CredentialFile::new(profile, "tmdb"),
            pebbly: CredentialFile::new(profile, "pebbly"),
            work: Mutex::default(),
            token: Mutex::default(),
        }
    }

    pub fn token(&self) -> Option<String> {
        self.token.lock().clone()
    }

    pub fn load(&self, database: &Path) -> Result<()> {
        if STORAGE_DISABLED.load(Ordering::Relaxed) {
            return Ok(());
        }
        let _work = self.work.lock();
        let db = Connection::open(database)?;
        self.migrate(&db, self.tmdb.read()?, |token| {
            self.tmdb.save(token.as_bytes())
        })
    }

    fn migrate(
        &self,
        db: &Connection,
        mut token: Option<String>,
        write: impl FnOnce(&str) -> Result<()>,
    ) -> Result<()> {
        let legacy: Option<String> = db
            .query_row(
                "SELECT value FROM settings WHERE key = 'tmdb_token'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(legacy) = legacy
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            if token.is_none() {
                write(legacy)?;
                token = Some(legacy.to_owned());
            }
        }
        *self.token.lock() = token;
        if legacy.is_some() || self.token.lock().is_some() {
            remove_legacy_token(db)?;
        }
        Ok(())
    }

    pub fn save(&self, token: &str, database: &Path) -> Result<()> {
        let _work = self.work.lock();
        self.tmdb
            .save(token.as_bytes())
            .context("Couldn’t save the TMDB token.")?;
        *self.token.lock() = Some(token.to_owned());
        let db = Connection::open(database)?;
        remove_legacy_token(&db)
    }

    pub fn pebbly_token(&self) -> Option<String> {
        self.pebbly.read().ok().flatten()
    }

    pub fn set_pebbly_token(&self, token: &str) -> Result<()> {
        self.pebbly
            .save(token.as_bytes())
            .context("Couldn’t save the Pebbly link.")
    }

    pub fn delete_pebbly_token(&self) -> Result<()> {
        self.pebbly.clear()
    }
}

fn remove_legacy_token(db: &Connection) -> Result<()> {
    db.pragma_update(None, "secure_delete", true)?;
    db.execute_batch(
        "BEGIN IMMEDIATE;
         INSERT OR IGNORE INTO settings(key, value)
            SELECT 'tmdb_legacy_checkpoint_pending', 'yes'
            FROM settings WHERE key = 'tmdb_token';
         DELETE FROM settings WHERE key = 'tmdb_token';
         COMMIT;",
    )?;
    let pending = db.query_row(
        "SELECT EXISTS (SELECT 1 FROM settings WHERE key = 'tmdb_legacy_checkpoint_pending')",
        [],
        |row| row.get::<_, bool>(0),
    )?;
    if pending {
        let (busy, _, _): (i64, i64, i64) =
            db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })?;
        anyhow::ensure!(busy == 0, "The previous SQLite journal is busy. Close any other Flux instance to finish clearing it.");
        db.execute(
            "DELETE FROM settings WHERE key = 'tmdb_legacy_checkpoint_pending'",
            [],
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credentials_are_private_and_scoped_to_the_profile() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("library.sqlite");
        Connection::open(&db)
            .unwrap()
            .execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            .unwrap();
        let first = Credentials::new(dir.path());
        first.save("metadata", &db).unwrap();
        first.set_pebbly_token("old").unwrap();
        first.set_pebbly_token("linked").unwrap();
        let reopened = Credentials::new(dir.path());
        reopened.load(&db).unwrap();
        assert_eq!(reopened.token().as_deref(), Some("metadata"));
        assert_eq!(reopened.pebbly_token().as_deref(), Some("linked"));
        assert!(Credentials::new(&dir.path().join("other"))
            .pebbly_token()
            .is_none());
        for file in [&reopened.tmdb, &reopened.pebbly] {
            assert_eq!(
                fs::metadata(&file.0).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        reopened.delete_pebbly_token().unwrap();
        assert!(first.pebbly_token().is_none());
        assert_eq!(first.tmdb.read().unwrap().as_deref(), Some("metadata"));
    }

    #[test]
    fn legacy_token_is_deleted_only_after_a_successful_file_write() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.sqlite");
        let db = Connection::open(&path).unwrap();
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
            CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            INSERT INTO settings VALUES ('tmdb_token', 'legacy-token-for-test');",
        )
        .unwrap();
        let credentials = Credentials::new(dir.path());

        assert!(credentials
            .migrate(&db, None, |_| anyhow::bail!("Storage unavailable"))
            .is_err());
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM settings", [], |row| row
                .get::<_, u32>(0))
                .unwrap(),
            1
        );
        assert!(credentials.token().is_none());

        credentials
            .migrate(&db, None, |token| {
                assert_eq!(token, "legacy-token-for-test");
                Ok(())
            })
            .unwrap();
        assert_eq!(
            credentials.token().as_deref(),
            Some("legacy-token-for-test")
        );
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM settings", [], |row| row
                .get::<_, u32>(0))
                .unwrap(),
            0
        );
        for file in [&path, &path.with_extension("sqlite-wal")] {
            let bytes = std::fs::read(file).unwrap_or_default();
            assert!(!bytes
                .windows(21)
                .any(|bytes| bytes == b"legacy-token-for-test"));
        }
    }
}

//! Local library catalog: libraries, folder roots, scanned files and watch
//! state in one SQLite database in the app's data directory.
//!
//! Scanning runs on a background thread and is incremental: unchanged files
//! (same size and mtime) are skipped, new ones are identified from their
//! names, and files that disappear from a *reachable* root are marked missing
//! rather than deleted. An unreachable root (an unplugged drive) leaves its
//! entries and watch state untouched.
//!
//! - [`items`]: libraries, files and shows as the UI sees them.
//! - [`meta`]: title keys, TMDB details and skip-marker types.
//! - [`store`]: schema, migrations and snapshots.
//! - [`library`]: progress, libraries, roots and items.
//! - [`scan`]: background scanning and local artwork.
//! - [`settings`], [`titles`], [`segments`], [`personal`]: the rest of the
//!   `Catalog` API, by table.

mod items;
mod library;
mod meta;
mod personal;
mod scan;
mod segments;
mod settings;
mod store;
#[cfg(test)]
mod tests;
mod titles;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use parking_lot::Mutex;
use rusqlite::Connection;

pub use items::*;
pub use meta::*;
pub use personal::*;

/// Unix time in seconds.
pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// The app's data directory: `FLUX_PLAYER_DATA`, else Application Support
/// for this build variant.
pub fn data_dir() -> PathBuf {
    std::env::var_os("FLUX_PLAYER_DATA")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME").map(|home| {
                PathBuf::from(home)
                    .join("Library")
                    .join("Application Support")
                    .join(crate::variant::current().data_subdir())
            })
        })
        .unwrap_or_else(|| PathBuf::from("."))
}

/// Progress row key: the path plus the file size, so a replaced file starts
/// fresh.
pub(crate) fn progress_key(path: &Path) -> String {
    let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    format!("{}#{size}", path.display())
}

/// Handle to the catalog database and its background work. Cheap to clone;
/// clones share the connection and state.
#[derive(Clone)]
pub struct Catalog {
    db: Arc<Mutex<Connection>>,
    dir: PathBuf,
    pub status: Arc<Mutex<ScanStatus>>,
    pub(crate) metadata_work: Arc<Mutex<()>>,
    /// Identification passes queued after a scan and not yet finished.
    identify_queued: Arc<AtomicUsize>,
    /// Whether Flux Sync is on, so edits are queued for it.
    sync_on: Arc<AtomicBool>,
    /// Bumped on every queued sync edit, so the sync engine can skip
    /// counting the outbox while nothing changed.
    sync_edits: Arc<AtomicU64>,
    /// Bumped when background metadata or marker work changes the database,
    /// so the UI can reload without polling the network.
    metadata_epoch: Arc<AtomicU64>,
    credentials: Arc<crate::credentials::Credentials>,
}

#[cfg(test)]
pub(crate) mod test_support {
    use std::sync::{Mutex, MutexGuard};

    /// Catalogs read `FLUX_PLAYER_DATA`, which is process-global, so tests
    /// that set it run one at a time.
    static LOCK: Mutex<()> = Mutex::new(());

    pub fn lock() -> MutexGuard<'static, ()> {
        LOCK.lock().unwrap_or_else(|e| e.into_inner())
    }
}

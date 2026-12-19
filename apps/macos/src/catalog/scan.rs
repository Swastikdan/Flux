//! Background, incremental folder scanning and sidecar artwork lookup.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use anyhow::Result;
use rusqlite::params;

use crate::media::{self, Kind};

use super::{now, Catalog, Library, LibraryKind, Root, ScanStatus};

const POSTER_NAMES: [&str; 6] = ["poster", "folder", "cover", "show", "movie", "default"];
const IMAGE_EXTENSIONS: [&str; 4] = ["jpg", "jpeg", "png", "webp"];

const BACKDROP_NAMES: [&str; 4] = ["fanart", "backdrop", "background", "landscape"];

pub(super) fn is_artwork(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            IMAGE_EXTENSIONS
                .iter()
                .any(|candidate| ext.eq_ignore_ascii_case(candidate))
        })
}

/// Wide artwork: `Movie-fanart.jpg`, then `fanart.jpg` / `backdrop.jpg` in
/// the file's folder or the show folder above a season.
fn find_backdrop(path: &Path) -> Option<PathBuf> {
    let stem = path.file_stem()?.to_string_lossy().into_owned();
    let dir = path.parent()?;
    for ext in IMAGE_EXTENSIONS {
        for name in BACKDROP_NAMES {
            let candidate = dir.join(format!("{stem}-{name}.{ext}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    for folder in [Some(dir), dir.parent()].into_iter().flatten() {
        for name in BACKDROP_NAMES {
            for ext in IMAGE_EXTENSIONS {
                let candidate = folder.join(format!("{name}.{ext}"));
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

/// Local artwork: `Movie.poster.jpg`, `Movie.jpg`, then `poster.jpg` /
/// `folder.jpg` in the file's folder or the show folder above a season.
fn find_poster(path: &Path) -> Option<PathBuf> {
    let stem = path.file_stem()?.to_string_lossy().into_owned();
    let dir = path.parent()?;
    for ext in IMAGE_EXTENSIONS {
        for candidate in [
            dir.join(format!("{stem}-poster.{ext}")),
            dir.join(format!("{stem}.poster.{ext}")),
            dir.join(format!("{stem}.{ext}")),
        ] {
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    for folder in [Some(dir), dir.parent()].into_iter().flatten() {
        for name in POSTER_NAMES {
            for ext in IMAGE_EXTENSIONS {
                let candidate = folder.join(format!("{name}.{ext}"));
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

impl Catalog {
    // MARK: Scanning

    /// Scans every library (or one) on a background thread.
    /// `automatic` limits the scan to libraries with auto-refresh enabled.
    pub fn scan(&self, only: Option<i64>, automatic: bool) {
        {
            let mut status = self.status.lock();
            if status.running {
                return;
            }
            *status = ScanStatus {
                running: true,
                generation: status.generation,
                ..ScanStatus::default()
            };
        }
        let catalog = self.clone();
        let worker =
            std::thread::Builder::new()
                .name("flux-scan".into())
                .spawn(move || {
                    for library in catalog.libraries().into_iter().filter(|l| {
                        only.is_none_or(|id| id == l.id) && (!automatic || l.auto_refresh)
                    }) {
                        catalog.status.lock().library = Some(library.name.clone());
                        for root in &library.roots {
                            if let Err(error) = catalog.scan_root(&library, root) {
                                catalog
                                    .status
                                    .lock()
                                    .errors
                                    .push(format!("{}: {error}", root.path.display()));
                            }
                        }
                    }
                    let mut status = catalog.status.lock();
                    status.running = false;
                    status.current = None;
                    status.finished_at = Some(now());
                    status.generation += 1;
                });
        if let Err(error) = worker {
            let mut status = self.status.lock();
            status.running = false;
            status.finished_at = Some(now());
            status.errors.push(error.to_string());
            status.generation += 1;
        }
    }

    /// Keep a prior show key when its spelling matches the series folder.
    /// Filename-only layouts keep the existing unambiguous parser aliases.
    fn existing_show_titles(&self, library_id: i64) -> Result<HashMap<String, Option<String>>> {
        let rows = {
            let db = self.db.lock();
            let mut stmt = db.prepare(
                "SELECT i.path, r.path, i.title FROM items i JOIN roots r ON r.id = i.root_id
                 WHERE i.library_id = ?1 AND i.season IS NOT NULL ORDER BY i.id",
            )?;
            let rows = stmt.query_map([library_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        let mut titles = HashMap::new();
        for (path, root, stored_title) in rows {
            let (identity, has_folder) = media::identify_tv(Path::new(&path), Path::new(&root));
            if !matches!(identity.kind, Kind::Episode { .. })
                || (has_folder
                    && flux_media_core::tmdb::match_title(&identity.title)
                        != flux_media_core::tmdb::match_title(&stored_title))
            {
                continue;
            }
            let key = identity.title.to_lowercase();
            let entry = titles
                .entry(key.clone())
                .or_insert_with(|| Some(stored_title.clone()));
            if has_folder {
                if stored_title.to_lowercase() == key {
                    *entry = Some(stored_title);
                }
            } else if entry
                .as_ref()
                .is_some_and(|title| title.to_lowercase() != stored_title.to_lowercase())
            {
                *entry = None;
            }
        }
        Ok(titles)
    }

    fn scan_root(&self, library: &Library, root: &Root) -> Result<()> {
        if !root.path.is_dir() {
            anyhow::bail!("folder is not available; existing entries are kept");
        }
        let mut files = Vec::new();
        let mut stack = vec![root.path.clone()];
        while let Some(dir) = stack.pop() {
            for entry in std::fs::read_dir(&dir)? {
                let entry = entry?;
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if name.starts_with('.') {
                    continue;
                }
                let kind = entry.file_type()?;
                let path = entry.path();
                if kind.is_dir() {
                    // Nested directory symlinks can lead outside the root or back into it.
                    if !matches!(
                        name.to_lowercase().as_str(),
                        "extras"
                            | "featurettes"
                            | "behind the scenes"
                            | "sample"
                            | "samples"
                            | "trailers"
                    ) {
                        stack.push(path);
                    }
                } else if (kind.is_file() || (kind.is_symlink() && path.is_file()))
                    && media::is_video(&path)
                    && !name.to_lowercase().contains("sample")
                {
                    files.push(path);
                }
            }
        }

        let known: std::collections::HashMap<String, (i64, i64)> = {
            let db = self.db.lock();
            let mut stmt = db.prepare("SELECT path, size, mtime FROM items WHERE root_id = ?1")?;
            let rows = stmt.query_map(params![root.id], |row| {
                Ok((row.get::<_, String>(0)?, (row.get(1)?, row.get(2)?)))
            })?;
            rows.filter_map(|r| r.ok()).collect()
        };
        let mut seen = HashSet::new();
        let mut existing_show_titles = None;
        for path in files {
            let key = path.display().to_string();
            seen.insert(key.clone());
            {
                let mut status = self.status.lock();
                status.scanned += 1;
                status.current = path.file_name().map(|n| n.to_string_lossy().into_owned());
            }
            let Ok(meta) = std::fs::metadata(&path) else {
                continue;
            };
            let size = meta.len() as i64;
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            if library.kind == LibraryKind::Movies && known.get(&key) == Some(&(size, mtime)) {
                // Artwork can be added later without touching the video.
                let poster = find_poster(&path).map(|p| p.display().to_string());
                let backdrop = find_backdrop(&path).map(|p| p.display().to_string());
                self.db
                    .lock()
                    .prepare_cached(
                        "UPDATE items SET missing = 0, poster = ?2, backdrop = ?3
                     WHERE path = ?1 AND (missing != 0 OR poster IS NOT ?2 OR backdrop IS NOT ?3)",
                    )?
                    .execute(params![key, poster, backdrop])?;
                continue;
            }
            let (mut identity, has_folder) = if library.kind == LibraryKind::Shows {
                media::identify_tv(&path, &root.path)
            } else {
                (media::identify_movie(&path, &root.path), false)
            };
            let (year, season, episode, episode_title) = match identity.kind {
                Kind::Episode {
                    season,
                    episode,
                    episode_title,
                } => (None, Some(season), Some(episode), episode_title),
                Kind::Movie { year } => (year, None, None, None),
                Kind::Unknown => (None, None, None, None),
            };
            // In a TV library an unnumbered file stays playable as an extra
            // of its show; in a movie library numbering is ignored.
            let (season, episode) = if library.kind == LibraryKind::Movies {
                (None, None)
            } else {
                (season, episode)
            };
            let poster = find_poster(&path).map(|p| p.display().to_string());
            let backdrop = find_backdrop(&path).map(|p| p.display().to_string());
            let is_new = !known.contains_key(&key);
            if (is_new || has_folder) && season.is_some() {
                if existing_show_titles.is_none() {
                    existing_show_titles = Some(self.existing_show_titles(library.id)?);
                }
                if let Some(Some(title)) = existing_show_titles
                    .as_ref()
                    .and_then(|titles| titles.get(&identity.title.to_lowercase()))
                {
                    identity.title.clone_from(title);
                }
            }
            // Keep established keys for filename-only layouts.
            self.db.lock().execute(
                "INSERT INTO items(library_id, root_id, path, size, mtime, title, year, season, episode, episode_title, poster, added_at, missing, backdrop)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, ?13)
                 ON CONFLICT(path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime,
                   title = CASE WHEN NOT ?14 AND items.season IS NOT NULL AND excluded.season IS NOT NULL THEN items.title ELSE excluded.title END,
                   year = excluded.year,
                   season = excluded.season, episode = excluded.episode, episode_title = excluded.episode_title,
                   poster = excluded.poster, backdrop = excluded.backdrop, missing = 0
                 WHERE items.size != excluded.size OR items.mtime != excluded.mtime OR items.missing != 0
                    OR items.year IS NOT excluded.year OR items.season IS NOT excluded.season
                    OR items.episode IS NOT excluded.episode OR items.episode_title IS NOT excluded.episode_title
                    OR items.poster IS NOT excluded.poster OR items.backdrop IS NOT excluded.backdrop
                    OR ((?14 OR items.season IS NULL OR excluded.season IS NULL) AND items.title != excluded.title)",
                params![library.id, root.id, key, size, mtime, identity.title, year, season, episode, episode_title, poster, now(), backdrop, has_folder],
            )?;
            if is_new {
                self.status.lock().added += 1;
            }
        }
        // Gone from a reachable root: keep the row (and its progress) but hide it.
        let db = self.db.lock();
        let mut mark_missing =
            db.prepare_cached("UPDATE items SET missing = 1 WHERE path = ?1 AND missing = 0")?;
        for path in known.keys().filter(|p| !seen.contains(*p)) {
            mark_missing.execute(params![path])?;
        }
        Ok(())
    }
}

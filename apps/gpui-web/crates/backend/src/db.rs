//! Standalone SQLite catalog + batched folder scanner powered by `flux-media-core`.
//!
//! Uses WAL mode with separate reader/writer connections so catalog browsing
//! stays responsive during library scans, and batches file inserts into one
//! transaction per scan instead of one fsync per file.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use flux_gpui_shared::{
    CatalogRow, DetailResponse, FlagsUpdate, HomeResponse, ItemsResponse, LibraryInfo, MediaCard,
    MediaFileInfo, MediaMetadata, NextEpisodeInfo, PlayResponse, ProgressUpdate, ScanResponse,
    SeasonInfo, WatchProgress,
};
use flux_media_core::identify::{is_video, parse_path, MediaKind, Parsed};
use parking_lot::Mutex;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use uuid::Uuid;
use walkdir::WalkDir;

use crate::config::{HOME_CONTINUE_LIMIT, HOME_ROW_LIMIT, RESUME_MIN_SECONDS, SEARCH_LIMIT};

const CARD_SELECT: &str = r#"
    SELECT i.id, i.public_id, i.kind, i.name, i.year, i.season_number, i.episode_number,
           i.parent_id, p.public_id, p.name, i.overview,
           (SELECT mf.id FROM media_files mf WHERE mf.item_id = i.id ORDER BY mf.id DESC LIMIT 1) AS file_id,
           wp.position, wp.duration, wp.played,
           COALESCE(uf.watchlist, 0), COALESCE(uf.favorite, 0), COALESCE(uf.hidden, 0)
"#;

const CARD_JOINS: &str = r#"
    LEFT JOIN items p ON p.id = i.parent_id
    LEFT JOIN watch_progress wp ON wp.item_id = i.id
    LEFT JOIN user_flags uf ON uf.item_id = i.id
"#;

pub struct Store {
    writer: Mutex<Connection>,
    reader: Mutex<Connection>,
    server_id: String,
    session_token: String,
}

struct ScannedFile {
    lib_id: i64,
    path_str: String,
    size: i64,
    container: Option<String>,
    parsed: Parsed,
}

impl Store {
    pub fn open(data_dir: &Path) -> Result<Self> {
        std::fs::create_dir_all(data_dir)
            .with_context(|| format!("create data dir {}", data_dir.display()))?;
        let db_path = data_dir.join("flux-gpui.db");
        let writer = Connection::open(&db_path)
            .with_context(|| format!("open sqlite database {}", db_path.display()))?;

        writer.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;
            PRAGMA synchronous = NORMAL;
            PRAGMA cache_size = -16384;
            PRAGMA mmap_size = 268435456;
            PRAGMA temp_store = MEMORY;
            PRAGMA busy_timeout = 5000;

            CREATE TABLE IF NOT EXISTS meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS libraries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                kind TEXT NOT NULL DEFAULT 'auto',
                path TEXT NOT NULL UNIQUE,
                created_at INTEGER NOT NULL DEFAULT (unixepoch())
            );

            CREATE TABLE IF NOT EXISTS items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                public_id TEXT NOT NULL UNIQUE,
                library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
                kind TEXT NOT NULL,
                name TEXT NOT NULL,
                year INTEGER,
                parent_id INTEGER REFERENCES items(id) ON DELETE CASCADE,
                season_number INTEGER,
                episode_number INTEGER,
                overview TEXT,
                created_at INTEGER NOT NULL DEFAULT (unixepoch())
            );

            CREATE INDEX IF NOT EXISTS idx_items_kind ON items(kind);
            CREATE INDEX IF NOT EXISTS idx_items_parent ON items(parent_id);
            CREATE INDEX IF NOT EXISTS idx_items_lib_kind_name ON items(library_id, kind, lower(name));

            CREATE TABLE IF NOT EXISTS media_files (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                path TEXT NOT NULL UNIQUE,
                size INTEGER NOT NULL DEFAULT 0,
                container TEXT,
                duration REAL
            );

            CREATE INDEX IF NOT EXISTS idx_media_files_item ON media_files(item_id);

            CREATE TABLE IF NOT EXISTS watch_progress (
                item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
                position REAL NOT NULL DEFAULT 0,
                duration REAL,
                played INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL DEFAULT (unixepoch())
            );

            CREATE TABLE IF NOT EXISTS user_flags (
                item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
                watchlist INTEGER NOT NULL DEFAULT 0,
                favorite INTEGER NOT NULL DEFAULT 0,
                hidden INTEGER NOT NULL DEFAULT 0
            );
            "#,
        )?;
        writer.set_prepared_statement_cache_capacity(256);

        let server_id = load_or_create_meta(&writer, "server_id")?;
        let session_token = std::env::var("FLUX_SESSION_TOKEN")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or(load_or_create_meta(&writer, "session_token")?);

        let reader = Connection::open_with_flags(
            &db_path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .with_context(|| format!("open read-only sqlite connection {}", db_path.display()))?;
        reader.execute_batch(
            "PRAGMA query_only = ON;
             PRAGMA cache_size = -16384;
             PRAGMA mmap_size = 268435456;
             PRAGMA temp_store = MEMORY;
             PRAGMA busy_timeout = 5000;",
        )?;
        reader.set_prepared_statement_cache_capacity(256);

        Ok(Self {
            writer: Mutex::new(writer),
            reader: Mutex::new(reader),
            server_id,
            session_token,
        })
    }

    pub fn server_id(&self) -> &str {
        &self.server_id
    }

    pub fn session_token(&self) -> &str {
        &self.session_token
    }

    pub fn counts(&self) -> Result<(i64, i64)> {
        let conn = self.reader.lock();
        let items: i64 = conn.query_row(
            "SELECT COUNT(*) FROM items WHERE kind IN ('movie', 'series')",
            [],
            |r| r.get(0),
        )?;
        let libs: i64 = conn.query_row("SELECT COUNT(*) FROM libraries", [], |r| r.get(0))?;
        Ok((items, libs))
    }

    pub fn libraries(&self) -> Result<Vec<LibraryInfo>> {
        let conn = self.reader.lock();
        let mut stmt = conn.prepare_cached(
            r#"
            SELECT l.id, l.name, l.kind, l.path,
                   (SELECT COUNT(*) FROM items i WHERE i.library_id = l.id AND i.kind IN ('movie', 'series')) AS item_count
            FROM libraries l
            ORDER BY l.id ASC
            "#,
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(LibraryInfo {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    kind: r.get(2)?,
                    path: r.get(3)?,
                    item_count: r.get(4)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn add_library(&self, name: &str, kind: &str, path: &str) -> Result<LibraryInfo> {
        let trimmed_path = path.trim();
        anyhow::ensure!(!trimmed_path.is_empty(), "Folder path is required.");
        let canonical = PathBuf::from(trimmed_path);
        anyhow::ensure!(canonical.is_dir(), "Folder does not exist: {trimmed_path}");

        let clean_name = if name.trim().is_empty() {
            canonical
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "Library".to_string())
        } else {
            name.trim().to_string()
        };
        let clean_kind = match kind.to_ascii_lowercase().as_str() {
            "movies" | "movie" => "movies",
            "tv" | "shows" => "tv",
            "anime" => "anime",
            _ => "auto",
        };

        let conn = self.writer.lock();
        conn.execute(
            "INSERT INTO libraries (name, kind, path) VALUES (?1, ?2, ?3)",
            params![clean_name, clean_kind, trimmed_path],
        )?;
        Ok(LibraryInfo {
            id: conn.last_insert_rowid(),
            name: clean_name,
            kind: clean_kind.to_string(),
            path: trimmed_path.to_string(),
            item_count: 0,
        })
    }

    pub fn delete_library(&self, id: i64) -> Result<()> {
        let conn = self.writer.lock();
        conn.execute("DELETE FROM libraries WHERE id = ?1", params![id])?;
        Ok(())
    }

    /// Walks all libraries without holding any DB lock, then commits newly
    /// discovered files in a single SQLite transaction.
    pub fn scan_all(&self) -> Result<ScanResponse> {
        let libraries = self.libraries()?;
        let mut discovered = Vec::new();

        for lib in &libraries {
            let root = PathBuf::from(&lib.path);
            if !root.is_dir() {
                continue;
            }
            let kind = MediaKind::parse(&lib.kind);
            let roots = [lib.path.clone()];

            for entry in WalkDir::new(&root)
                .follow_links(true)
                .into_iter()
                .filter_map(Result::ok)
            {
                let path = entry.path();
                if !path.is_file() || !is_video(path) {
                    continue;
                }
                let parsed = parse_path(path, kind, &roots);
                let size = entry.metadata().map(|m| m.len() as i64).unwrap_or(0);
                let container = path
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_ascii_lowercase());
                discovered.push(ScannedFile {
                    lib_id: lib.id,
                    path_str: path.to_string_lossy().into_owned(),
                    size,
                    container,
                    parsed,
                });
            }
        }

        let scanned_files = discovered.len();
        if discovered.is_empty() {
            return Ok(ScanResponse {
                scanned_files: 0,
                added_items: 0,
                message: "Scanned 0 video files, added 0 new titles.".to_string(),
            });
        }

        let mut conn = self.writer.lock();
        let existing_paths: HashSet<String> = {
            let mut stmt = conn.prepare("SELECT path FROM media_files")?;
            let rows = stmt.query_map([], |r| r.get(0))?;
            rows.collect::<rusqlite::Result<HashSet<_>>>()?
        };

        let mut series_cache: HashMap<(i64, String), i64> = {
            let mut stmt = conn.prepare(
                "SELECT library_id, lower(name), id FROM items WHERE kind = 'series'",
            )?;
            let rows = stmt.query_map([], |r| Ok(((r.get(0)?, r.get(1)?), r.get(2)?)))?;
            rows.collect::<rusqlite::Result<HashMap<_, _>>>()?
        };

        let tx = conn.transaction()?;
        let mut added_items = 0usize;
        {
            let mut ins_item = tx.prepare_cached(
                "INSERT INTO items (public_id, library_id, kind, name, year, parent_id, season_number, episode_number)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            )?;
            let mut ins_file = tx.prepare_cached(
                "INSERT INTO media_files (item_id, path, size, container) VALUES (?1, ?2, ?3, ?4)",
            )?;

            for file in discovered {
                if existing_paths.contains(&file.path_str) {
                    continue;
                }
                let item_id = if let (Some(season), Some(episode)) =
                    (file.parsed.season, file.parsed.episode)
                {
                    let key = (file.lib_id, file.parsed.title.to_lowercase());
                    let series_id = match series_cache.get(&key).copied() {
                        Some(id) => id,
                        None => {
                            let pid = Uuid::new_v4().to_string();
                            ins_item.execute(params![
                                pid,
                                file.lib_id,
                                "series",
                                &file.parsed.title,
                                file.parsed.year,
                                Option::<i64>::None,
                                Option::<u32>::None,
                                Option::<u32>::None,
                            ])?;
                            let id = tx.last_insert_rowid();
                            series_cache.insert(key, id);
                            added_items += 1;
                            id
                        }
                    };
                    let ep_name = file
                        .parsed
                        .episode_title
                        .unwrap_or_else(|| format!("Episode {episode}"));
                    let pid = Uuid::new_v4().to_string();
                    ins_item.execute(params![
                        pid,
                        file.lib_id,
                        "episode",
                        ep_name,
                        file.parsed.year,
                        Some(series_id),
                        Some(season),
                        Some(episode),
                    ])?;
                    tx.last_insert_rowid()
                } else {
                    let pid = Uuid::new_v4().to_string();
                    ins_item.execute(params![
                        pid,
                        file.lib_id,
                        "movie",
                        &file.parsed.title,
                        file.parsed.year,
                        Option::<i64>::None,
                        Option::<u32>::None,
                        Option::<u32>::None,
                    ])?;
                    added_items += 1;
                    tx.last_insert_rowid()
                };

                ins_file.execute(params![
                    item_id,
                    &file.path_str,
                    file.size,
                    file.container
                ])?;
            }
        }
        tx.commit()?;

        Ok(ScanResponse {
            scanned_files,
            added_items,
            message: format!(
                "Scanned {scanned_files} video files, added {added_items} new titles."
            ),
        })
    }

    pub fn home(&self) -> Result<HomeResponse> {
        let conn = self.reader.lock();
        let continue_watching = query_continue_watching(&conn, HOME_CONTINUE_LIMIT)?;
        let watchlist = query_items(&conn, None, true, false, 0, HOME_CONTINUE_LIMIT)?.0;
        let shows = query_items(&conn, Some("series"), false, false, 0, HOME_ROW_LIMIT)?.0;
        let movies = query_items(&conn, Some("movie"), false, false, 0, HOME_ROW_LIMIT)?.0;

        let featured = continue_watching
            .first()
            .cloned()
            .or_else(|| movies.first().cloned())
            .or_else(|| shows.first().cloned());

        let mut rows = Vec::new();
        for (key, title, items) in [
            ("continue", "Continue watching", continue_watching),
            ("watchlist", "Watchlist", watchlist),
            ("recent-shows", "Recently added shows", shows),
            ("recent-movies", "Recently added movies", movies),
        ] {
            if !items.is_empty() {
                rows.push(CatalogRow {
                    key: key.into(),
                    title: title.into(),
                    items,
                });
            }
        }

        Ok(HomeResponse { featured, rows })
    }

    pub fn items(
        &self,
        kind: Option<&str>,
        watchlist_only: bool,
        favorite_only: bool,
        offset: usize,
        limit: usize,
    ) -> Result<ItemsResponse> {
        let conn = self.reader.lock();
        let (items, total) = query_items(&conn, kind, watchlist_only, favorite_only, offset, limit)?;
        Ok(ItemsResponse { items, total })
    }

    pub fn search(&self, query: &str) -> Result<Vec<MediaCard>> {
        let q = query.trim();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let pattern = format!("%{q}%");
        let conn = self.reader.lock();
        let sql = format!(
            "{CARD_SELECT} FROM items i {CARD_JOINS}
             WHERE i.kind IN ('movie', 'series')
               AND COALESCE(uf.hidden, 0) = 0
               AND lower(i.name) LIKE lower(?1)
             ORDER BY i.created_at DESC
             LIMIT ?2"
        );
        let mut stmt = conn.prepare_cached(&sql)?;
        let mut cards = stmt
            .query_map(params![pattern, SEARCH_LIMIT as i64], map_card)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        attach_series_play_targets(&conn, &mut cards)?;
        Ok(cards)
    }

    pub fn detail(&self, id: &str) -> Result<Option<DetailResponse>> {
        let conn = self.reader.lock();
        let item_row = if let Ok(num) = id.parse::<i64>() {
            let sql = format!("{CARD_SELECT} FROM items i {CARD_JOINS} WHERE i.id = ?1");
            conn.prepare_cached(&sql)?
                .query_row(params![num], map_card)
                .optional()?
        } else {
            let sql = format!("{CARD_SELECT} FROM items i {CARD_JOINS} WHERE i.public_id = ?1");
            conn.prepare_cached(&sql)?
                .query_row(params![id], map_card)
                .optional()?
        };

        let Some(mut item) = item_row else {
            return Ok(None);
        };

        let mut seasons = None;
        let mut episodes = None;
        if item.kind == "series" {
            let sql = format!(
                "{CARD_SELECT} FROM items i {CARD_JOINS}
                 WHERE i.parent_id = ?1 AND i.kind = 'episode'
                 ORDER BY COALESCE(i.season_number, 1) ASC, COALESCE(i.episode_number, 1) ASC"
            );
            let mut stmt = conn.prepare_cached(&sql)?;
            let eps = stmt
                .query_map(params![item.id], map_card)?
                .collect::<rusqlite::Result<Vec<_>>>()?;

            let mut season_map: BTreeMap<u32, SeasonInfo> = BTreeMap::new();
            for ep in &eps {
                let n = ep.season_number.unwrap_or(1);
                season_map.entry(n).or_insert_with(|| SeasonInfo {
                    id: n as i64,
                    number: n,
                    name: if n == 0 {
                        "Specials".to_string()
                    } else {
                        format!("Season {n}")
                    },
                    poster: None,
                });
            }
            if let Some(next_ep) = eps
                .iter()
                .find(|ep| !ep.watch.as_ref().is_some_and(|w| w.played))
                .or_else(|| eps.first())
            {
                item.play_file_id = next_ep.file_id;
                item.play_watch = next_ep.watch.clone();
                item.play_subtitle = Some(format!(
                    "S{} E{} · {}",
                    next_ep.season_number.unwrap_or(1),
                    next_ep.episode_number.unwrap_or(1),
                    next_ep.name
                ));
            }
            seasons = Some(season_map.into_values().collect());
            episodes = Some(eps);
        }

        let file = item.playable_file_id().and_then(|fid| {
            conn.prepare_cached(
                "SELECT id, item_id, duration, size, container FROM media_files WHERE id = ?1",
            )
            .ok()?
            .query_row(params![fid], |r| {
                Ok(MediaFileInfo {
                    file_id: r.get(0)?,
                    item_id: r.get(1)?,
                    duration: r.get(2)?,
                    size: r.get(3)?,
                    container: r.get(4)?,
                    width: None,
                    height: None,
                    video_codec: None,
                })
            })
            .optional()
            .ok()
            .flatten()
        });

        let metadata = Some(MediaMetadata {
            overview: item.overview.clone(),
            tagline: None,
            runtime: item.runtime,
            rating: item.rating,
            certification: None,
            genres: item.genres.clone(),
        });

        Ok(Some(DetailResponse {
            item,
            metadata,
            seasons,
            episodes,
            file,
        }))
    }

    pub fn play_manifest(&self, file_id: i64) -> Result<Option<PlayResponse>> {
        let conn = self.reader.lock();
        let row = conn
            .prepare_cached(
                r#"
                SELECT mf.id, mf.item_id, mf.duration,
                       i.name, i.kind, i.parent_id, i.season_number, i.episode_number,
                       p.name, wp.position, wp.duration, wp.played
                FROM media_files mf
                JOIN items i ON i.id = mf.item_id
                LEFT JOIN items p ON p.id = i.parent_id
                LEFT JOIN watch_progress wp ON wp.item_id = i.id
                WHERE mf.id = ?1
                "#,
            )?
            .query_row(params![file_id], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, Option<f64>>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, Option<i64>>(5)?,
                    r.get::<_, Option<u32>>(6)?,
                    r.get::<_, Option<u32>>(7)?,
                    r.get::<_, Option<String>>(8)?,
                    r.get::<_, Option<f64>>(9)?,
                    r.get::<_, Option<f64>>(10)?,
                    r.get::<_, Option<i64>>(11)?,
                ))
            })
            .optional()?;

        let Some((
            fid,
            item_id,
            file_dur,
            name,
            kind,
            parent_id,
            season_no,
            ep_no,
            parent_name,
            pos,
            wp_dur,
            played,
        )) = row
        else {
            return Ok(None);
        };

        let (title, subtitle) = if kind == "episode" {
            let show = parent_name.unwrap_or_else(|| name.clone());
            let sub = format!(
                "S{} E{} · {}",
                season_no.unwrap_or(1),
                ep_no.unwrap_or(1),
                name
            );
            (show, Some(sub))
        } else {
            (name, None)
        };

        let watch = pos.map(|position| {
            let duration = wp_dur.or(file_dur);
            let percent = duration
                .filter(|d| *d > 0.0)
                .map(|d| (position / d).clamp(0.0, 1.0))
                .unwrap_or(0.0);
            WatchProgress {
                position,
                duration,
                played: played.unwrap_or(0) != 0,
                percent,
            }
        });

        let next = if let (Some(pid), Some(s), Some(e)) = (parent_id, season_no, ep_no) {
            conn.prepare_cached(
                r#"
                SELECT mf.id, i.id, COALESCE(p.name, i.name), i.name, i.season_number, i.episode_number
                FROM items i
                JOIN media_files mf ON mf.item_id = i.id
                LEFT JOIN items p ON p.id = i.parent_id
                WHERE i.parent_id = ?1
                  AND i.kind = 'episode'
                  AND (COALESCE(i.season_number, 1) > ?2
                       OR (COALESCE(i.season_number, 1) = ?2 AND COALESCE(i.episode_number, 1) > ?3))
                ORDER BY COALESCE(i.season_number, 1) ASC, COALESCE(i.episode_number, 1) ASC
                LIMIT 1
                "#,
            )?
            .query_row(params![pid, s, e], |r| {
                let s_num: Option<u32> = r.get(4)?;
                let e_num: Option<u32> = r.get(5)?;
                let ep_title: String = r.get(3)?;
                Ok(NextEpisodeInfo {
                    file_id: r.get(0)?,
                    item_id: r.get(1)?,
                    title: r.get(2)?,
                    subtitle: format!(
                        "S{} E{} · {}",
                        s_num.unwrap_or(1),
                        e_num.unwrap_or(1),
                        ep_title
                    ),
                    season_number: s_num,
                    episode_number: e_num,
                })
            })
            .optional()?
        } else {
            None
        };

        let stream_path = format!("/api/stream/{fid}/original");
        Ok(Some(PlayResponse {
            file_id: fid,
            item_id: Some(item_id),
            title: Some(title),
            subtitle,
            stream_url: Some(stream_path.clone()),
            path: stream_path,
            duration: file_dur.or(wp_dur),
            watch,
            next,
        }))
    }

    pub fn file_path(&self, file_id: i64) -> Result<Option<PathBuf>> {
        let conn = self.reader.lock();
        let path: Option<String> = conn
            .prepare_cached("SELECT path FROM media_files WHERE id = ?1")?
            .query_row(params![file_id], |r| r.get(0))
            .optional()?;
        Ok(path.map(PathBuf::from))
    }

    pub fn update_progress(&self, update: &ProgressUpdate) -> Result<()> {
        let conn = self.writer.lock();
        conn.prepare_cached(
            r#"
            INSERT INTO watch_progress (item_id, position, duration, played, updated_at)
            VALUES (?1, ?2, ?3, ?4, unixepoch())
            ON CONFLICT(item_id) DO UPDATE SET
                position = excluded.position,
                duration = COALESCE(excluded.duration, watch_progress.duration),
                played = excluded.played,
                updated_at = unixepoch()
            "#,
        )?
        .execute(params![
            update.item_id,
            update.position.max(0.0),
            update.duration,
            i64::from(update.played),
        ])?;
        Ok(())
    }

    pub fn update_flags(&self, item_key: &str, update: &FlagsUpdate) -> Result<bool> {
        let conn = self.writer.lock();
        let item_id: Option<i64> = if let Ok(num) = item_key.parse::<i64>() {
            conn.query_row("SELECT id FROM items WHERE id = ?1", params![num], |r| r.get(0))
                .optional()?
        } else {
            conn.query_row(
                "SELECT id FROM items WHERE public_id = ?1",
                params![item_key],
                |r| r.get(0),
            )
            .optional()?
        };
        let Some(id) = item_id else {
            return Ok(false);
        };
        let (wl, fav, hid): (i64, i64, i64) = conn
            .query_row(
                "SELECT watchlist, favorite, hidden FROM user_flags WHERE item_id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?
            .unwrap_or((0, 0, 0));

        conn.execute(
            r#"
            INSERT INTO user_flags (item_id, watchlist, favorite, hidden)
            VALUES (?1, ?2, ?3, ?4)
            ON CONFLICT(item_id) DO UPDATE SET
                watchlist = excluded.watchlist,
                favorite = excluded.favorite,
                hidden = excluded.hidden
            "#,
            params![
                id,
                update.watchlist.map(i64::from).unwrap_or(wl),
                update.favorite.map(i64::from).unwrap_or(fav),
                update.hidden.map(i64::from).unwrap_or(hid),
            ],
        )?;
        Ok(true)
    }
}

fn load_or_create_meta(conn: &Connection, key: &str) -> Result<String> {
    if let Some(val) = conn
        .query_row("SELECT value FROM meta WHERE key = ?1", params![key], |r| {
            r.get(0)
        })
        .optional()?
    {
        return Ok(val);
    }
    let val = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT OR REPLACE INTO meta (key, value) VALUES (?1, ?2)",
        params![key, &val],
    )?;
    Ok(val)
}

fn query_continue_watching(conn: &Connection, limit: usize) -> Result<Vec<MediaCard>> {
    let sql = format!(
        "{CARD_SELECT}
         FROM watch_progress wp
         JOIN items i ON i.id = wp.item_id
         LEFT JOIN items p ON p.id = i.parent_id
         LEFT JOIN user_flags uf ON uf.item_id = i.id
         WHERE wp.position > ?1 AND wp.played = 0 AND COALESCE(uf.hidden, 0) = 0
         ORDER BY wp.updated_at DESC
         LIMIT ?2"
    );
    let mut stmt = conn.prepare_cached(&sql)?;
    let cards = stmt
        .query_map(params![RESUME_MIN_SECONDS, limit as i64], map_card)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(cards)
}

fn query_items(
    conn: &Connection,
    kind: Option<&str>,
    watchlist_only: bool,
    favorite_only: bool,
    offset: usize,
    limit: usize,
) -> Result<(Vec<MediaCard>, i64)> {
    let kind_filter = match kind {
        Some("movie" | "movies") => "i.kind = 'movie'",
        Some("series" | "shows" | "tv") => "i.kind = 'series'",
        _ => "i.kind IN ('movie', 'series')",
    };
    let wl_filter = if watchlist_only {
        "AND COALESCE(uf.watchlist, 0) = 1"
    } else {
        ""
    };
    let fav_filter = if favorite_only {
        "AND COALESCE(uf.favorite, 0) = 1"
    } else {
        ""
    };

    let count_sql = format!(
        "SELECT COUNT(*) FROM items i LEFT JOIN user_flags uf ON uf.item_id = i.id
         WHERE {kind_filter} AND COALESCE(uf.hidden, 0) = 0 {wl_filter} {fav_filter}"
    );
    let total: i64 = conn.query_row(&count_sql, [], |r| r.get(0))?;

    let sql = format!(
        "{CARD_SELECT} FROM items i {CARD_JOINS}
         WHERE {kind_filter} AND COALESCE(uf.hidden, 0) = 0 {wl_filter} {fav_filter}
         ORDER BY i.created_at DESC, i.id DESC
         LIMIT ?1 OFFSET ?2"
    );
    let mut stmt = conn.prepare_cached(&sql)?;
    let mut cards = stmt
        .query_map(params![limit as i64, offset as i64], map_card)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    attach_series_play_targets(conn, &mut cards)?;
    Ok((cards, total))
}

/// Resolves the next playable episode for all series cards in one batched query
/// instead of firing an N+1 query per series.
fn attach_series_play_targets(conn: &Connection, cards: &mut [MediaCard]) -> Result<()> {
    let series_ids: Vec<i64> = cards
        .iter()
        .filter(|c| c.kind == "series" && c.play_file_id.is_none())
        .map(|c| c.id)
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    if series_ids.is_empty() {
        return Ok(());
    }

    let placeholders = vec!["?"; series_ids.len()].join(",");
    let sql = format!(
        r#"
        SELECT parent_id, file_id FROM (
            SELECT ep.parent_id AS parent_id,
                   mf.id AS file_id,
                   ROW_NUMBER() OVER (
                       PARTITION BY ep.parent_id
                       ORDER BY COALESCE(wp.played, 0) ASC,
                                COALESCE(ep.season_number, 1) ASC,
                                COALESCE(ep.episode_number, 1) ASC
                   ) AS rn
            FROM items ep
            JOIN media_files mf ON mf.item_id = ep.id
            LEFT JOIN watch_progress wp ON wp.item_id = ep.id
            WHERE ep.parent_id IN ({placeholders}) AND ep.kind = 'episode'
        )
        WHERE rn = 1
        "#
    );
    let mut stmt = conn.prepare(&sql)?;
    let targets: HashMap<i64, i64> = stmt
        .query_map(rusqlite::params_from_iter(series_ids.iter()), |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
        })?
        .collect::<rusqlite::Result<HashMap<_, _>>>()?;

    for card in cards {
        if card.kind == "series" && card.play_file_id.is_none() {
            card.play_file_id = targets.get(&card.id).copied();
        }
    }
    Ok(())
}

fn map_card(r: &rusqlite::Row<'_>) -> rusqlite::Result<MediaCard> {
    let pos: Option<f64> = r.get(12)?;
    let dur: Option<f64> = r.get(13)?;
    let played: Option<i64> = r.get(14)?;
    let watch = pos.map(|position| {
        let percent = dur
            .filter(|d| *d > 0.0)
            .map(|d| (position / d).clamp(0.0, 1.0))
            .unwrap_or(0.0);
        WatchProgress {
            position,
            duration: dur,
            played: played.unwrap_or(0) != 0,
            percent,
        }
    });
    let file_id: Option<i64> = r.get(11)?;
    Ok(MediaCard {
        id: r.get(0)?,
        public_id: r.get(1)?,
        kind: r.get(2)?,
        name: r.get(3)?,
        year: r.get::<_, Option<i64>>(4)?.map(|y| y as u32),
        season_number: r.get::<_, Option<i64>>(5)?.map(|s| s as u32),
        episode_number: r.get::<_, Option<i64>>(6)?.map(|e| e as u32),
        file_id,
        play_file_id: file_id,
        parent_id: r.get(7)?,
        parent_public_id: r.get(8)?,
        parent_title: r.get(9)?,
        poster: None,
        backdrop: None,
        still: None,
        overview: r.get(10)?,
        rating: None,
        runtime: None,
        genres: Vec::new(),
        watch,
        play_watch: None,
        watchlist: r.get::<_, i64>(15)? != 0,
        favorite: r.get::<_, i64>(16)? != 0,
        hidden: r.get::<_, i64>(17)? != 0,
        play_subtitle: None,
    })
}

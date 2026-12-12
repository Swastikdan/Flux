//! Stored TMDB title and episode metadata, manual matches, match status,
//! and the queue of titles the metadata pass should visit.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};

use rusqlite::{params, OptionalExtension};

use super::{now, CastMember, Catalog, EnrichTarget, EpisodeMeta, TitleKey, TitleMeta};

impl Catalog {
    pub fn store_title_meta(&self, key: &TitleKey, meta: &TitleMeta) {
        let cast = serde_json::to_string(
            &meta.cast.iter().map(|c| serde_json::json!({ "name": c.name, "role": c.role, "photo": c.photo.as_ref().map(|p| p.display().to_string()) })).collect::<Vec<_>>(),
        )
        .unwrap_or_default();
        let genres = serde_json::to_string(&meta.genres).unwrap_or_default();
        let _ = self.db.lock().execute(
            "INSERT INTO title_metadata(title_key, tmdb_id, kind, name, overview, year, rating, runtime, certification,
                                        genres, cast_json, poster_file, backdrop_file, logo_file, imdb_id, manual, matched, fetched_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
             ON CONFLICT(title_key) DO UPDATE SET
               tmdb_id = excluded.tmdb_id, kind = excluded.kind, name = excluded.name, overview = excluded.overview,
               year = excluded.year, rating = excluded.rating, runtime = excluded.runtime, certification = excluded.certification,
               genres = excluded.genres, cast_json = excluded.cast_json, poster_file = excluded.poster_file,
               backdrop_file = excluded.backdrop_file, logo_file = excluded.logo_file, imdb_id = excluded.imdb_id,
               manual = excluded.manual, matched = excluded.matched, fetched_at = excluded.fetched_at",
            params![
                key.encode(),
                meta.tmdb_id,
                meta.kind,
                meta.name,
                meta.overview,
                meta.year.map(|y| y as i64),
                meta.rating,
                meta.runtime.map(|r| r as i64),
                meta.certification,
                genres,
                cast,
                meta.poster.as_ref().map(|p| p.display().to_string()),
                meta.backdrop.as_ref().map(|p| p.display().to_string()),
                meta.logo.as_ref().map(|p| p.display().to_string()),
                meta.imdb_id,
                meta.manual as i64,
                meta.matched as i64,
                now(),
            ],
        );
        self.bump_metadata_epoch();
    }

    const TITLE_META_COLUMNS: &str =
        "tmdb_id, kind, name, overview, year, rating, runtime, certification, genres, cast_json,
                        poster_file, backdrop_file, logo_file, imdb_id, manual, matched";

    fn read_title_meta(r: &rusqlite::Row<'_>) -> rusqlite::Result<TitleMeta> {
        let cast_json: String = r.get(9)?;
        let cast: Vec<serde_json::Value> = serde_json::from_str(&cast_json).unwrap_or_default();
        Ok(TitleMeta {
            tmdb_id: r.get(0)?,
            kind: r.get(1)?,
            name: r.get(2)?,
            overview: r.get(3)?,
            year: r.get::<_, Option<i64>>(4)?.map(|y| y as u32),
            rating: r.get(5)?,
            runtime: r.get::<_, Option<i64>>(6)?.map(|v| v as u32),
            certification: r.get(7)?,
            genres: serde_json::from_str(&r.get::<_, String>(8).unwrap_or_default())
                .unwrap_or_default(),
            cast: cast
                .iter()
                .map(|c| CastMember {
                    name: c
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or_default()
                        .to_string(),
                    role: c
                        .get("role")
                        .and_then(|v| v.as_str())
                        .unwrap_or_default()
                        .to_string(),
                    photo: c.get("photo").and_then(|v| v.as_str()).map(PathBuf::from),
                })
                .collect(),
            poster: r.get::<_, Option<String>>(10)?.map(PathBuf::from),
            backdrop: r.get::<_, Option<String>>(11)?.map(PathBuf::from),
            logo: r.get::<_, Option<String>>(12)?.map(PathBuf::from),
            imdb_id: r.get(13)?,
            manual: r.get::<_, i64>(14)? != 0,
            matched: r.get::<_, i64>(15)? != 0,
        })
    }

    /// Cached metadata for a title, if any.
    pub fn title_meta(&self, key: &TitleKey) -> Option<TitleMeta> {
        let query = format!(
            "SELECT {} FROM title_metadata WHERE title_key = ?1",
            Self::TITLE_META_COLUMNS
        );
        self.db
            .lock()
            .prepare_cached(&query)
            .ok()?
            .query_row(params![key.encode()], Self::read_title_meta)
            .optional()
            .ok()
            .flatten()
    }

    pub fn matched_title_metadata(
        &self,
        keys: &HashSet<TitleKey>,
    ) -> std::collections::HashMap<TitleKey, TitleMeta> {
        let db = self.db.lock();
        let query = format!(
            "SELECT {}, title_key FROM title_metadata WHERE matched != 0",
            Self::TITLE_META_COLUMNS
        );
        let Ok(mut stmt) = db.prepare_cached(&query) else {
            return Default::default();
        };
        let Ok(mut rows) = stmt.query([]) else {
            return Default::default();
        };
        let mut metas = std::collections::HashMap::new();
        while let Ok(Some(row)) = rows.next() {
            let Some(key) = row
                .get::<_, String>(16)
                .ok()
                .and_then(|key| TitleKey::decode(&key))
            else {
                continue;
            };
            if keys.contains(&key) {
                if let Ok(meta) = Self::read_title_meta(row) {
                    metas.insert(key, meta);
                }
            }
        }
        metas
    }

    pub fn library_episode_metadata(&self) -> std::collections::HashMap<PathBuf, EpisodeMeta> {
        let db = self.db.lock();
        let Ok(mut stmt) = db.prepare_cached(
            "SELECT e.path, e.still_file, e.name, e.overview
             FROM episode_metadata e JOIN items i ON i.path = e.path
             WHERE i.season IS NOT NULL AND (e.still_file IS NOT NULL OR e.name IS NOT NULL)",
        ) else {
            return Default::default();
        };
        let Ok(rows) = stmt.query_map([], |row| {
            Ok((
                PathBuf::from(row.get::<_, String>(0)?),
                EpisodeMeta {
                    still: row.get::<_, Option<String>>(1)?.map(PathBuf::from),
                    name: row.get(2)?,
                    overview: row.get(3)?,
                },
            ))
        }) else {
            return Default::default();
        };
        rows.flatten().collect()
    }

    pub fn store_episode_meta(
        &self,
        path: &Path,
        still: Option<String>,
        name: Option<String>,
        overview: Option<String>,
    ) {
        let _ = self.db.lock().execute(
            "INSERT INTO episode_metadata(path, still_file, name, overview) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(path) DO UPDATE SET still_file = COALESCE(excluded.still_file, still_file),
               name = COALESCE(excluded.name, name), overview = COALESCE(excluded.overview, overview)",
            params![path.display().to_string(), still, name, overview],
        );
    }

    /// Every local season of a show with its files: (season, [(path, episode)]).
    pub fn title_show_files(&self, key: &TitleKey) -> Vec<(u32, Vec<(PathBuf, Option<u32>)>)> {
        let TitleKey::Show(show) = key else {
            return Vec::new();
        };
        let mut seasons: BTreeMap<u32, Vec<(PathBuf, Option<u32>)>> = BTreeMap::new();
        for item in &self.items() {
            if item.missing || item.show_key() != *show || item.season.is_none() {
                continue;
            }
            seasons
                .entry(item.season.unwrap_or(0))
                .or_default()
                .push((item.path.clone(), item.episode));
        }
        seasons.into_iter().collect()
    }

    // MARK: Matching

    pub(crate) fn match_review_keys(&self) -> (HashSet<TitleKey>, HashSet<TitleKey>) {
        let db = self.db.lock();
        let keys = |query| -> rusqlite::Result<HashSet<TitleKey>> {
            let mut statement = db.prepare(query)?;
            let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
            let keys = rows
                .filter_map(|row| TitleKey::decode(&row.ok()?))
                .collect();
            Ok(keys)
        };
        (
            keys("SELECT title_key FROM manual_matches").unwrap_or_default(),
            keys("SELECT title_key FROM match_status WHERE status = 'review'").unwrap_or_default(),
        )
    }

    pub fn manual_match(&self, key: &TitleKey) -> Option<(String, i64)> {
        self.db
            .lock()
            .query_row(
                "SELECT kind, tmdb_id FROM manual_matches WHERE title_key = ?1",
                params![key.encode()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .ok()
            .flatten()
    }

    /// Record a corrected match and drop the derived metadata it replaces.
    pub fn set_manual_match(&self, key: &TitleKey, kind: &str, tmdb_id: i64) {
        // Only this title's episodes carry the old match; other shows keep theirs.
        let episodes: Vec<String> = self
            .title_show_files(key)
            .into_iter()
            .flat_map(|(_, files)| files)
            .map(|(path, _)| path.display().to_string())
            .collect();
        let db = self.db.lock();
        let _ = db.execute(
            "INSERT INTO manual_matches(title_key, kind, tmdb_id, created_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(title_key) DO UPDATE SET kind = excluded.kind, tmdb_id = excluded.tmdb_id, created_at = excluded.created_at",
            params![key.encode(), kind, tmdb_id, now()],
        );
        let _ = db.execute(
            "DELETE FROM title_metadata WHERE title_key = ?1 AND manual = 0",
            params![key.encode()],
        );
        for path in &episodes {
            let _ = db.execute(
                "DELETE FROM episode_metadata WHERE path = ?1",
                params![path],
            );
        }
        drop(db);
        self.bump_metadata_epoch();
    }

    pub fn clear_manual_match(&self, key: &TitleKey) {
        let db = self.db.lock();
        let _ = db.execute(
            "DELETE FROM manual_matches WHERE title_key = ?1",
            params![key.encode()],
        );
        let _ = db.execute(
            "DELETE FROM title_metadata WHERE title_key = ?1",
            params![key.encode()],
        );
        drop(db);
        self.bump_metadata_epoch();
    }

    /// (status, attempted_at) of the last automatic identity attempt.
    pub fn match_status(&self, key: &TitleKey) -> Option<(String, i64)> {
        self.db
            .lock()
            .query_row(
                "SELECT status, attempted_at FROM match_status WHERE title_key = ?1",
                params![key.encode()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .ok()
            .flatten()
    }

    pub fn record_match_status(&self, key: &TitleKey, status: &str) {
        let _ = self.db.lock().execute(
            "INSERT INTO match_status(title_key, status, attempted_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(title_key) DO UPDATE SET status = excluded.status, attempted_at = excluded.attempted_at",
            params![key.encode(), status, now()],
        );
        // An unmatched title stops being "identifying": show it now.
        self.bump_metadata_epoch();
    }

    /// Whether the title may be attempted again: never-attempted, or the last
    /// attempt is older than `cooldown_ms` (review results cool down too so
    /// ambiguous titles do not hammer the search endpoint).
    pub fn recently_attempted(&self, key: &TitleKey, cooldown_ms: i64) -> bool {
        match self.match_status(key) {
            Some((_, at)) => now() * 1000 - at * 1000 > cooldown_ms,
            None => true,
        }
    }

    /// Titles that want metadata: no stored row, or a stale attempt. Shows
    /// first (their artwork covers every episode card), then movies.
    pub fn metadata_targets(&self, refresh_all: bool) -> Vec<EnrichTarget> {
        let items = self.items();
        let tv = self.tv_library_ids_pub();
        let mut seen: HashSet<String> = HashSet::new();
        let mut explicit_ids: HashMap<TitleKey, BTreeSet<i64>> = Default::default();
        for item in items.iter().filter(|item| !item.missing) {
            if let Some(id) =
                flux_media_core::identify::extract_explicit_id(&item.path.to_string_lossy())
            {
                let key = if tv.contains(&item.library_id) {
                    if item.season.is_none() {
                        continue;
                    }
                    TitleKey::Show(item.show_key())
                } else {
                    TitleKey::Movie(item.path.clone())
                };
                explicit_ids.entry(key).or_default().insert(id);
            }
        }
        // Shows with no episode names or stills at all, such as after an
        // older build cleared every show's episodes on a manual match.
        let episode_meta = self.library_episode_metadata();
        let shows_with_episodes: HashSet<String> = items
            .iter()
            .filter(|item| episode_meta.contains_key(&item.path))
            .map(|item| item.show_key())
            .collect();
        let mut targets = Vec::new();
        let mut push = |key: TitleKey,
                        title: String,
                        year: Option<u32>,
                        is_show: bool,
                        targets: &mut Vec<EnrichTarget>| {
            if seen.contains(&key.encode()) {
                return;
            }
            seen.insert(key.encode());
            let needs = match self.title_meta(&key) {
                None => true,
                // Matched before artwork downloads worked: backfill the art.
                Some(meta) => {
                    meta.matched
                        && (meta.poster.is_none()
                            || meta.backdrop.is_none()
                            || meta.logo.is_none()
                            || matches!(&key, TitleKey::Show(show) if !shows_with_episodes.contains(show)))
                }
            };
            if refresh_all || (needs && self.recently_attempted(&key, 30 * 60_000)) {
                let explicit_ids = explicit_ids.remove(&key).unwrap_or_default();
                targets.push(EnrichTarget {
                    key,
                    title,
                    year,
                    is_show,
                    explicit_ids,
                });
            }
        };
        for item in items
            .iter()
            .filter(|i| !i.missing && tv.contains(&i.library_id) && i.season.is_some())
        {
            push(
                TitleKey::Show(item.show_key()),
                item.title.clone(),
                None,
                true,
                &mut targets,
            );
        }
        for item in items
            .iter()
            .filter(|i| !i.missing && !tv.contains(&i.library_id))
        {
            push(
                TitleKey::Movie(item.path.clone()),
                item.title.clone(),
                item.year,
                false,
                &mut targets,
            );
        }
        targets
    }

    /// (genre, title count) across matched titles, best-attended first.
    #[cfg(test)]
    pub fn genre_counts(&self) -> Vec<(String, usize)> {
        let db = self.db.lock();
        let mut counts: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
        let Ok(mut stmt) = db.prepare("SELECT genres FROM title_metadata WHERE matched = 1") else {
            return Vec::new();
        };
        let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) else {
            return Vec::new();
        };
        for row in rows.flatten() {
            for genre in serde_json::from_str::<Vec<String>>(&row).unwrap_or_default() {
                *counts.entry(genre).or_default() += 1;
            }
        }
        let mut list: Vec<(String, usize)> = counts.into_iter().collect();
        list.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        list
    }

    /// Title keys whose metadata carries a genre matching the query.
    #[cfg(test)]
    pub fn titles_with_genre(&self, genre: &str) -> Vec<String> {
        let needle = genre.to_lowercase();
        let db = self.db.lock();
        let Ok(mut stmt) =
            db.prepare("SELECT title_key, genres FROM title_metadata WHERE matched = 1")
        else {
            return Vec::new();
        };
        let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        else {
            return Vec::new();
        };
        rows.flatten()
            .filter(|(_, genres)| {
                serde_json::from_str::<Vec<String>>(genres)
                    .unwrap_or_default()
                    .iter()
                    .any(|g| g.to_lowercase().contains(&needle))
            })
            .map(|(key, _)| key)
            .collect()
    }
}

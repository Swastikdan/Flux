//! Skip markers per file: community (IntroDB) windows, manual overrides and
//! lookup bookkeeping.

use std::path::{Path, PathBuf};

use flux_media_core::markers::{apply_skip_behavior, SkipBehaviorAction, SkipBehaviorState};
use rusqlite::{params, OptionalExtension};

use super::{now, Catalog, SegmentKind, SegmentWindow, SkipBehaviorMap, SkipSegments, TitleKey};

impl Catalog {
    // MARK: Skip markers

    pub(super) fn credits_start(&self, path: &Path, duration: f64) -> Option<f64> {
        self.manual_segments(path)
            .outro
            .or_else(|| {
                if self.setting("skip_markers").as_deref() == Some("off") {
                    return None;
                }
                self.stored_segments(path, Some(duration)).outro
            })
            .map(|window| window.start)
    }

    #[cfg(test)]
    pub fn store_segments(
        &self,
        path: &Path,
        imdb: &str,
        segments: &SkipSegments,
        source: &str,
    ) -> rusqlite::Result<()> {
        self.store_merged_segments(path, Some(imdb), segments, [Some(source); 3])
    }

    pub fn store_merged_segments(
        &self,
        path: &Path,
        lookup_id: Option<&str>,
        segments: &SkipSegments,
        sources: [Option<&str>; 3],
    ) -> rusqlite::Result<()> {
        let mut db = self.db.lock();
        let tx = db.transaction()?;
        tx.execute(
            "DELETE FROM skip_segments WHERE path = ?1",
            params![path.display().to_string()],
        )?;
        for (idx, (kind, window)) in [
            ("intro", &segments.intro),
            ("recap", &segments.recap),
            ("outro", &segments.outro),
        ]
        .into_iter()
        .enumerate()
        {
            if let Some(window) = window {
                tx.execute(
                    "INSERT INTO skip_segments(path, kind, start_seconds, end_seconds, confidence, submission_count, source, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![path.display().to_string(), kind, window.start, window.end, window.confidence, window.submission_count, sources[idx].unwrap_or("introdb"), now()],
                )?;
            }
        }
        let found =
            segments.intro.is_some() || segments.recap.is_some() || segments.outro.is_some();
        write_skip_lookup(
            &tx,
            path,
            if found { "found" } else { "none" },
            lookup_id,
            if found { 30 * 24 * 3600 } else { 7 * 24 * 3600 },
        )?;
        tx.commit()
    }

    /// Cached markers clamped against the current file duration.
    pub fn stored_segments(&self, path: &Path, duration: Option<f64>) -> SkipSegments {
        let db = self.db.lock();
        let Ok(mut stmt) = db.prepare("SELECT kind, start_seconds, end_seconds, confidence, submission_count FROM skip_segments WHERE path = ?1") else {
            return SkipSegments::default();
        };
        let Ok(rows) = stmt.query_map(params![path.display().to_string()], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, f64>(1)?,
                r.get::<_, f64>(2)?,
                r.get::<_, Option<f64>>(3)?,
                r.get::<_, Option<i64>>(4)?,
            ))
        }) else {
            return SkipSegments::default();
        };
        let mut segments = SkipSegments::default();
        for (kind, start, end, confidence, submission_count) in rows.flatten() {
            let (kind, clamp_duration) = match kind.as_str() {
                "intro" => (SegmentKind::Intro, duration),
                "recap" => (SegmentKind::Recap, duration),
                "outro" => (SegmentKind::Outro, duration),
                _ => continue,
            };
            let window = crate::metadata::clamp_window(
                start,
                end,
                clamp_duration,
                kind,
                confidence,
                submission_count,
            );
            match kind {
                SegmentKind::Intro => segments.intro = window,
                SegmentKind::Recap => segments.recap = window,
                SegmentKind::Outro => segments.outro = window,
            }
        }
        segments
    }

    pub fn manual_segments(&self, path: &Path) -> SkipSegments {
        let db = self.db.lock();
        let mut segments = SkipSegments::default();
        for kind in SegmentKind::ALL {
            let window = db.query_row(
                "SELECT start_seconds, end_seconds FROM local_skip_segments WHERE path = ?1 AND kind = ?2",
                params![path.display().to_string(), kind.label()],
                |row| Ok(SegmentWindow { start: row.get(0)?, end: row.get(1)?, confidence: None, submission_count: None }),
            ).ok();
            segments.set(kind, window);
        }
        segments
    }

    pub fn save_manual_segment(
        &self,
        path: &Path,
        kind: SegmentKind,
        window: Option<SegmentWindow>,
    ) -> rusqlite::Result<()> {
        let path = path.display().to_string();
        let db = self.db.lock();
        if let Some(window) = window {
            db.execute(
                "INSERT INTO local_skip_segments(path, kind, start_seconds, end_seconds) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(path, kind) DO UPDATE SET start_seconds = excluded.start_seconds, end_seconds = excluded.end_seconds",
                params![path, kind.label(), window.start, window.end],
            )?;
        } else {
            db.execute(
                "DELETE FROM local_skip_segments WHERE path = ?1 AND kind = ?2",
                params![path, kind.label()],
            )?;
        }
        Ok(())
    }

    pub fn skip_lookup(&self, path: &Path) -> Option<(String, i64)> {
        self.db
            .lock()
            .query_row(
                "SELECT status, expires_at FROM skip_lookups WHERE path = ?1",
                params![path.display().to_string()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .ok()
            .flatten()
    }

    pub fn record_skip_lookup(
        &self,
        path: &Path,
        status: &str,
        imdb: Option<&str>,
        ttl_seconds: i64,
    ) {
        let _ = write_skip_lookup(&self.db.lock(), path, status, imdb, ttl_seconds);
    }

    pub fn skip_behavior(&self, series_key: &str) -> SkipBehaviorMap {
        let db = self.db.lock();
        let Ok(mut stmt) = db.prepare(
            "SELECT kind, skip_count, watch_count FROM skip_behavior WHERE series_key = ?1",
        ) else {
            return SkipBehaviorMap::default();
        };
        let Ok(rows) = stmt.query_map(params![series_key], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        }) else {
            return SkipBehaviorMap::default();
        };
        let mut map = SkipBehaviorMap::default();
        for (kind, skip_count, watch_count) in rows.flatten() {
            let state =
                SkipBehaviorState::from_counts(skip_count.max(0) as u32, watch_count.max(0) as u32);
            match kind.as_str() {
                "intro" => map.intro = state,
                "recap" => map.recap = state,
                _ => {}
            }
        }
        map
    }

    pub fn record_skip_behavior(
        &self,
        series_key: &str,
        kind: SegmentKind,
        action: SkipBehaviorAction,
    ) -> SkipBehaviorState {
        if !kind.is_learned() {
            return SkipBehaviorState::default();
        }
        let kind_str = kind.label();
        let db = self.db.lock();
        let current = db
            .query_row(
                "SELECT skip_count, watch_count FROM skip_behavior WHERE series_key = ?1 AND kind = ?2",
                params![series_key, kind_str],
                |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)),
            )
            .optional()
            .ok()
            .flatten()
            .map(|(s, w)| SkipBehaviorState::from_counts(s.max(0) as u32, w.max(0) as u32))
            .unwrap_or_default();
        let next = apply_skip_behavior(current, action);
        let _ = db.execute(
            "INSERT INTO skip_behavior(series_key, kind, skip_count, watch_count, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(series_key, kind) DO UPDATE SET
               skip_count = excluded.skip_count,
               watch_count = excluded.watch_count,
               updated_at = excluded.updated_at",
            params![
                series_key,
                kind_str,
                next.skip_count as i64,
                next.watch_count as i64,
                now()
            ],
        );
        next
    }

    /// Playable files with a matched IMDb id:
    /// (path, imdb, season, episode, is_movie).
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn marker_lookup_paths(&self) -> Vec<(PathBuf, String, Option<u32>, Option<u32>, bool)> {
        self.marker_lookup_targets()
            .into_iter()
            .filter_map(|(path, imdb, _, season, episode, is_movie)| {
                Some((path, imdb?, season, episode, is_movie))
            })
            .collect()
    }

    /// Playable files with a matched IMDb or TMDB id:
    /// (path, imdb, tmdb_id, season, episode, is_movie).
    pub fn marker_lookup_targets(
        &self,
    ) -> Vec<(
        PathBuf,
        Option<String>,
        Option<i64>,
        Option<u32>,
        Option<u32>,
        bool,
    )> {
        let mut out = Vec::new();
        let tv = self.tv_library_ids_pub();
        for item in self.items().into_iter().filter(|i| !i.missing) {
            let is_show = tv.contains(&item.library_id);
            let key = if is_show && item.season.is_some() && item.episode.is_some() {
                TitleKey::Show(item.show_key())
            } else if !is_show {
                TitleKey::Movie(item.path.clone())
            } else {
                continue;
            };
            let Some(meta) = self.title_meta(&key) else {
                continue;
            };
            let tmdb_id = (meta.tmdb_id > 0).then_some(meta.tmdb_id);
            if meta.imdb_id.is_none() && tmdb_id.is_none() {
                continue;
            }
            out.push((
                item.path,
                meta.imdb_id.clone(),
                tmdb_id,
                item.season,
                item.episode,
                !is_show,
            ));
        }
        out
    }
}

fn write_skip_lookup(
    db: &rusqlite::Connection,
    path: &Path,
    status: &str,
    imdb: Option<&str>,
    ttl_seconds: i64,
) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO skip_lookups(path, status, imdb_id, expires_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(path) DO UPDATE SET status = excluded.status, imdb_id = excluded.imdb_id, expires_at = excluded.expires_at",
        params![path.display().to_string(), status, imdb, now() + ttl_seconds],
    )?;
    Ok(())
}

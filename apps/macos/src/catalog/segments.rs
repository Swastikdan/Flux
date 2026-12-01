//! Skip markers per file: community (IntroDB) windows, manual overrides and
//! lookup bookkeeping.

use std::path::{Path, PathBuf};

use rusqlite::{params, OptionalExtension};

use super::{now, Catalog, SegmentKind, SegmentWindow, SkipSegments, TitleKey};

impl Catalog {
    // MARK: Skip markers

    pub fn store_segments(&self, path: &Path, imdb: &str, segments: &SkipSegments, source: &str) {
        let db = self.db.lock();
        let _ = db.execute("DELETE FROM skip_segments WHERE path = ?1", params![path.display().to_string()]);
        for (kind, window) in [("intro", &segments.intro), ("recap", &segments.recap), ("outro", &segments.outro)] {
            if let Some(window) = window {
                let _ = db.execute(
                    "INSERT INTO skip_segments(path, kind, start_seconds, end_seconds, confidence, submission_count, source, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![path.display().to_string(), kind, window.start, window.end, window.confidence, window.submission_count, source, now()],
                );
            }
        }
        let found = segments.intro.is_some() || segments.recap.is_some() || segments.outro.is_some();
        drop(db);
        self.record_skip_lookup(path, if found { "found" } else { "none" }, Some(imdb), if found { 30 * 24 * 3600 } else { 7 * 24 * 3600 });
    }

    /// Cached markers clamped against the current file duration.
    pub fn stored_segments(&self, path: &Path, duration: Option<f64>) -> SkipSegments {
        let db = self.db.lock();
        let Ok(mut stmt) = db.prepare("SELECT kind, start_seconds, end_seconds, confidence, submission_count FROM skip_segments WHERE path = ?1") else {
            return SkipSegments::default();
        };
        let Ok(rows) = stmt.query_map(params![path.display().to_string()], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, f64>(1)?, r.get::<_, f64>(2)?, r.get::<_, Option<f64>>(3)?, r.get::<_, Option<i64>>(4)?))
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
            let window = crate::metadata::clamp_window(start, end, clamp_duration, kind, confidence, submission_count);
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

    pub fn save_manual_segment(&self, path: &Path, kind: SegmentKind, window: Option<SegmentWindow>) -> rusqlite::Result<()> {
        let path = path.display().to_string();
        let db = self.db.lock();
        if let Some(window) = window {
            db.execute(
                "INSERT INTO local_skip_segments(path, kind, start_seconds, end_seconds) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(path, kind) DO UPDATE SET start_seconds = excluded.start_seconds, end_seconds = excluded.end_seconds",
                params![path, kind.label(), window.start, window.end],
            )?;
        } else {
            db.execute("DELETE FROM local_skip_segments WHERE path = ?1 AND kind = ?2", params![path, kind.label()])?;
        }
        Ok(())
    }

    pub fn skip_lookup(&self, path: &Path) -> Option<(String, i64)> {
        self.db
            .lock()
            .query_row("SELECT status, expires_at FROM skip_lookups WHERE path = ?1", params![path.display().to_string()], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .ok()
            .flatten()
    }

    pub fn record_skip_lookup(&self, path: &Path, status: &str, imdb: Option<&str>, ttl_seconds: i64) {
        let _ = self.db.lock().execute(
            "INSERT INTO skip_lookups(path, status, imdb_id, expires_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(path) DO UPDATE SET status = excluded.status, imdb_id = excluded.imdb_id, expires_at = excluded.expires_at",
            params![path.display().to_string(), status, imdb, now() + ttl_seconds],
        );
    }

    /// Playable files with a matched IMDb id but no fresh marker lookup:
    /// (path, imdb, season, episode, is_movie).
    pub fn paths_missing_markers(&self) -> Vec<(PathBuf, String, Option<u32>, Option<u32>, bool)> {
        let mut out = Vec::new();
        let tv = self.tv_library_ids_pub();
        for item in self.items().into_iter().filter(|i| !i.missing) {
            let is_show = tv.contains(&item.library_id);
            let key = if is_show && item.season.is_some() {
                TitleKey::Show(item.show_key())
            } else if !is_show {
                TitleKey::Movie(item.path.clone())
            } else {
                continue;
            };
            let Some(meta) = self.title_meta(&key) else { continue };
            let Some(imdb) = meta.imdb_id.clone() else { continue };
            let fresh = self.skip_lookup(&item.path).is_some_and(|(_, expires)| expires > now());
            if !fresh {
                out.push((item.path.clone(), imdb, item.season, item.episode, !is_show));
            }
        }
        out
    }
}

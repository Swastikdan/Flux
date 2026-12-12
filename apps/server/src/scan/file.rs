//! Indexing one video file: change detection, the `media_files` row,
//! ffprobe facts and `.nfo` TMDB ids.

use std::path::Path;
use std::time::{Duration, UNIX_EPOCH};

use once_cell::sync::Lazy;
use serde_json::json;

use super::items::ensure_items;
use crate::db::{self, RowExt};
use crate::parse::{self, Parsed};
use crate::{logger, media};

/// A file's modification time in milliseconds since the Unix epoch.
pub fn mtime_ms(meta: &std::fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// `S01E02` or `S01E02-E03` for multi-episode files.
fn range_tag(p: &Parsed) -> Option<String> {
    let e = p.episode?;
    let s = p.season.unwrap_or(0);
    Some(match p.episode_end {
        Some(end) => format!("S{s:02}E{e:02}-E{end:02}"),
        None => format!("S{s:02}E{e:02}"),
    })
}

/// Index one file. Returns whether anything changed; unchanged, already
/// matched files are skipped without probing.
pub(super) async fn process_file(
    path: &Path,
    kind: &str,
    roots: &[String],
    library_id: i64,
) -> anyhow::Result<bool> {
    let meta = tokio::fs::metadata(path).await?;
    let (size, mtime) = (meta.len() as i64, mtime_ms(&meta));
    let path_str = path.to_string_lossy().into_owned();
    let parsed = parse::parse_path(path, kind, roots);
    let folder_key = if kind == "movies" {
        parse::movie_folder_key(path, roots)
    } else {
        parse::tv_series_folder_key(path, roots)
    };

    let (existing, previous) = {
        let conn = db::conn();
        let existing = db::one(
            &conn,
            "SELECT * FROM media_files WHERE path = ?",
            [&path_str],
        );
        let previous = existing
            .as_ref()
            .and_then(|e| e.i64("item_id"))
            .and_then(|id| {
                db::one(
                    &conn,
                    "SELECT match_status, folder_key, tmdb_id, kind FROM items WHERE id=?",
                    [id],
                )
            });
        (existing, previous)
    };
    let same = existing
        .as_ref()
        .is_some_and(|e| e.i64("size") == Some(size) && e.i64("mtime") == Some(mtime));
    let probed = same
        && existing
            .as_ref()
            .and_then(|e| e.str("analysis_status"))
            .as_deref()
            == Some("probed");
    if probed
        && previous
            .as_ref()
            .and_then(|p| p.str("match_status"))
            .as_deref()
            == Some("matched")
        && existing
            .as_ref()
            .and_then(|e| e.str("folder_key"))
            .as_deref()
            == Some(folder_key.as_str())
        && previous
            .as_ref()
            .and_then(|p| p.str("folder_key"))
            .as_deref()
            == Some(folder_key.as_str())
        && (previous.as_ref().and_then(|p| p.str("kind")).as_deref() != Some("episode")
            || previous.as_ref().and_then(|p| p.i64("tmdb_id")).is_some())
    {
        return Ok(false);
    }

    let nfo_id =
        read_nfo_id(path.parent()).or_else(|| read_nfo_id(path.parent().and_then(Path::parent)));
    let file_id = {
        let conn = db::conn();
        match &existing {
            Some(e) => {
                db::exec(
                    &conn,
                    "UPDATE media_files SET size=?, mtime=?, unavailable=0, folder_key=?, episode_range=? WHERE id=?",
                    (size, mtime, &folder_key, range_tag(&parsed), e.id()),
                );
                e.id()
            }
            None => {
                conn.execute("INSERT INTO media_files (library_id, path, folder_key, size, mtime, episode_range) VALUES (?,?,?,?,?,?)", (library_id, &path_str, &folder_key, size, mtime, range_tag(&parsed)))?;
                conn.last_insert_rowid()
            }
        }
    };

    if !probed {
        match media::probe(path, Duration::from_secs(60)).await {
            Ok(facts) => {
                store_probe(file_id, &facts);
                if !facts.subtitles.is_empty() {
                    let row = {
                        let conn = db::conn();
                        db::one(&conn, "SELECT * FROM media_files WHERE id = ?", [file_id])
                    };
                    if let Some(row) = row {
                        tokio::spawn(async move { crate::subtitles::cache_embedded(&row).await });
                    }
                }
            }
            Err(err) => {
                let conn = db::conn();
                db::exec(
                    &conn,
                    "UPDATE media_files SET analysis_status='analysis_failed', analysis_error=? WHERE id=?",
                    (err.to_string(), file_id),
                );
                logger::write(
                    "warn",
                    "media",
                    "probe failed",
                    Some(json!({ "path": path_str, "message": err.to_string() })),
                );
            }
        }
    }
    ensure_items(
        file_id,
        path,
        kind,
        library_id,
        &parsed,
        &folder_key,
        existing.as_ref().and_then(|e| e.i64("item_id")),
        nfo_id,
    )
    .await;
    Ok(true)
}

/// Persist one probe result.
pub fn store_probe(file_id: i64, facts: &media::Probe) {
    let conn = db::conn();
    let v = facts.video.clone().unwrap_or_default();
    let has_video = facts.video.is_some();
    db::exec(
        &conn,
        "UPDATE media_files SET container=?, duration=?, bitrate=?, video_codec=?, video_profile=?, width=?, height=?, fps=?, hdr=?,
           audio_json=?, subtitles_json=?, chapters_json=?, analysis_status='probed', analysis_error=NULL, probed_at=? WHERE id=?",
        rusqlite::params![
            facts.container,
            facts.duration,
            facts.bitrate,
            v.codec,
            v.profile,
            has_video.then_some(v.width),
            has_video.then_some(v.height),
            v.fps,
            v.hdr,
            serde_json::to_string(&facts.audio).unwrap_or_else(|_| "[]".into()),
            serde_json::to_string(&facts.subtitles).unwrap_or_else(|_| "[]".into()),
            serde_json::to_string(&facts.chapters).unwrap_or_else(|_| "[]".into()),
            logger::now_iso(),
            file_id
        ],
    );
}

fn read_nfo_id(dir: Option<&Path>) -> Option<i64> {
    static TMDB: Lazy<regex::Regex> =
        Lazy::new(|| regex::Regex::new(r"(?i)<tmdbid>\s*(\d+)\s*</tmdbid>").unwrap());
    static UNIQUE: Lazy<regex::Regex> = Lazy::new(|| {
        regex::Regex::new(r#"(?i)<uniqueid[^>]*type=["']tmdb["'][^>]*>\s*(\d+)\s*</uniqueid>"#)
            .unwrap()
    });
    let entry = std::fs::read_dir(dir?).ok()?.flatten().find(|e| {
        e.file_name()
            .to_string_lossy()
            .to_lowercase()
            .ends_with(".nfo")
    })?;
    let text = std::fs::read_to_string(entry.path()).ok()?;
    TMDB.captures(&text)
        .or_else(|| UNIQUE.captures(&text))
        .and_then(|c| c[1].parse().ok())
}

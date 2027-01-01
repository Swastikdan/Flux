//! Subtitles: embedded text tracks extracted to WebVTT with FFmpeg (cached in
//! `subtitle_cache`), sidecar `.srt`/`.vtt` files next to the video, and
//! tracks downloaded from OpenSubtitles.

use std::path::{Path, PathBuf};
use std::time::Duration;

use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{Value, json};
use tokio::process::Command;

use crate::db::{self, Row, RowExt};
use crate::{logger, media, paths};

const TEXT_CODECS: &[&str] = &[
    "webvtt", "vtt", "srt", "subrip", "ass", "ssa", "mov_text", "text", "ttml", "usf",
];

pub fn cache_dir() -> PathBuf {
    paths::optimized_dir().join("subtitles")
}

pub fn is_text(codec: Option<&str>) -> bool {
    codec.is_none_or(|c| TEXT_CODECS.contains(&c))
}

fn embedded(row: &Row) -> Vec<Value> {
    row.str("subtitles_json")
        .and_then(|j| serde_json::from_str(&j).ok())
        .unwrap_or_default()
}

/// SRT (or already-WebVTT) text as a WebVTT document.
pub fn srt_to_vtt(text: &str) -> String {
    static COMMA: Lazy<Regex> = Lazy::new(|| Regex::new(r"(\d{1,2}:\d{2}:\d{2}),(\d{3})").unwrap());
    let body = text
        .replace('\u{FEFF}', "")
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let body = COMMA.replace_all(&body, "$1.$2");
    let body = body.trim();
    if body
        .get(..6)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("WEBVTT"))
    {
        return format!("{body}\n");
    }
    if body.is_empty() {
        "WEBVTT\n\n".into()
    } else {
        format!("WEBVTT\n\n{body}\n")
    }
}

pub struct Sidecar {
    pub label: String,
    pub language: Option<String>,
    pub path: PathBuf,
    pub ext: String,
}

/// Subtitle files beside the video that belong to it (not to a neighbour).
pub fn sidecars(row: &Row) -> Vec<Sidecar> {
    static FILE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(.+)\.(vtt|srt)$").unwrap());
    static EPISODE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\bs\d{1,2}e\d{1,2}\b").unwrap());
    let video = PathBuf::from(row.str("path").unwrap_or_default());
    let Some(dir) = video.parent() else {
        return vec![];
    };
    let base = video
        .file_stem()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let mut all: Vec<(Sidecar, bool)> = Vec::new();
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().to_lowercase();
        let Some(c) = FILE.captures(&name) else {
            continue;
        };
        let label = c[1].to_string();
        let belongs = label == base
            || label.starts_with(&format!("{base}."))
            || label.starts_with(&format!("{base} "))
            || label.starts_with(&format!("{base}-"))
            || base.starts_with(&format!("{label}."));
        if EPISODE.is_match(&label) && !belongs {
            continue;
        }
        all.push((
            Sidecar {
                language: flux_media_core::language::sidecar_language(
                    &entry.file_name().to_string_lossy(),
                ),
                label,
                path: dir.join(entry.file_name()),
                ext: c[2].to_string(),
            },
            belongs,
        ));
    }
    let any_preferred = all.iter().any(|(_, p)| *p);
    let mut chosen: Vec<Sidecar> = Vec::new();
    for (s, _) in all.into_iter().filter(|(_, p)| !any_preferred || *p) {
        match chosen.iter_mut().find(|e| e.label == s.label) {
            Some(existing) if s.ext == "vtt" && existing.ext == "srt" => *existing = s,
            Some(_) => {}
            None => chosen.push(s),
        }
    }
    chosen
}

/// Embedded, sidecar and downloaded tracks in menu order.
pub fn tracks(row: &Row) -> Vec<Value> {
    let mut out: Vec<Value> = embedded(row)
        .iter()
        .enumerate()
        .filter(|(_, t)| is_text(t["codec"].as_str()))
        .map(|(i, t)| {
            let lang = t["language"].as_str().filter(|l| !l.is_empty());
            json!({
                "track": format!("embedded-{i}"), "kind": "embedded", "language": lang, "codec": t["codec"],
                "title": t["title"].as_str().filter(|s| !s.is_empty()).or(lang).map(String::from).unwrap_or_else(|| format!("Embedded {}", i + 1)),
                "isDefault": t["isDefault"].as_bool().unwrap_or(false),
            })
        })
        .collect();
    out.extend(sidecars(row).into_iter().map(|s| json!({ "track": format!("sidecar-{}", s.label), "kind": "sidecar", "language": s.language, "title": s.label, "isDefault": false })));
    let conn = db::conn();
    out.extend(
        db::all(&conn, "SELECT track, language, title FROM downloaded_subtitles WHERE file_id = ? ORDER BY created_at DESC", [row.id()])
            .iter()
            .map(|d| json!({ "track": d.str("track"), "kind": "downloaded", "language": d.str("language"), "title": d.str("title"), "isDefault": false })),
    );
    out
}

fn cached_path(row: &Row, index: usize) -> PathBuf {
    cache_dir().join(format!(
        "{}-{}-{index}.vtt",
        row.id(),
        row.i64("mtime").unwrap_or(0)
    ))
}

fn cache_hit(row: &Row, index: usize) -> Option<PathBuf> {
    let conn = db::conn();
    let c = db::one(
        &conn,
        "SELECT path, source_mtime FROM subtitle_cache WHERE file_id = ? AND track_index = ?",
        (row.id(), index as i64),
    )?;
    let path = PathBuf::from(c.str("path")?);
    (c.i64("source_mtime") == row.i64("mtime") && path.is_file()).then_some(path)
}

fn record(row: &Row, index: usize, path: &Path, bytes: usize) {
    let conn = db::conn();
    db::exec(
        &conn,
        "INSERT INTO subtitle_cache (file_id, track_index, path, source_mtime, bytes) VALUES (?,?,?,?,?)
         ON CONFLICT(file_id, track_index) DO UPDATE SET path = excluded.path, source_mtime = excluded.source_mtime, bytes = excluded.bytes, created_at = datetime('now')",
        rusqlite::params![row.id(), index as i64, path.to_string_lossy(), row.i64("mtime").unwrap_or(0), bytes as i64],
    );
}

fn has_cues(vtt: &str) -> bool {
    vtt.trim_start().starts_with("WEBVTT") && vtt.contains("-->")
}

/// Extract every text track in one FFmpeg pass and cache the results.
pub async fn cache_embedded(row: &Row) -> usize {
    let tracks = embedded(row);
    let wanted: Vec<usize> = tracks
        .iter()
        .enumerate()
        .filter(|(i, t)| is_text(t["codec"].as_str()) && cache_hit(row, *i).is_none())
        .map(|(i, _)| i)
        .collect();
    if wanted.is_empty() {
        return 0;
    }
    let Some(ffmpeg) = media::ffmpeg() else {
        return 0;
    };
    if tokio::fs::create_dir_all(cache_dir()).await.is_err() {
        return 0;
    }
    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-v", "error", "-nostdin", "-y", "-i"])
        .arg(row.str("path").unwrap_or_default());
    let tmp: Vec<(usize, PathBuf)> = wanted
        .iter()
        .map(|i| (*i, cached_path(row, *i).with_extension("part.vtt")))
        .collect();
    for (i, path) in &tmp {
        cmd.args([
            "-map",
            &format!("0:s:{i}"),
            "-c:s",
            "webvtt",
            "-f",
            "webvtt",
        ])
        .arg(path);
    }
    let ok = tokio::time::timeout(Duration::from_secs(300), cmd.kill_on_drop(true).output())
        .await
        .ok()
        .and_then(Result::ok)
        .is_some();
    let mut written = 0;
    for (i, part) in tmp {
        let Ok(text) = tokio::fs::read_to_string(&part).await else {
            continue;
        };
        let _ = tokio::fs::remove_file(&part).await;
        if ok && has_cues(&text) {
            let out = cached_path(row, i);
            if tokio::fs::write(&out, &text).await.is_ok() {
                record(row, i, &out, text.len());
                written += 1;
            }
        }
    }
    if written > 0 {
        logger::write(
            "debug",
            "player",
            "embedded subtitles cached",
            Some(json!({ "fileId": row.id(), "tracks": written })),
        );
    }
    written
}

/// Cached WebVTT for one embedded track, extracting it when needed.
pub async fn embedded_track(row: &Row, index: usize) -> Option<PathBuf> {
    if let Some(p) = cache_hit(row, index) {
        return Some(p);
    }
    let info = embedded(row).get(index)?.clone();
    if !is_text(info["codec"].as_str()) {
        return None;
    }
    let ffmpeg = media::ffmpeg()?;
    tokio::fs::create_dir_all(cache_dir()).await.ok()?;
    let out = tokio::time::timeout(
        Duration::from_secs(120),
        Command::new(ffmpeg)
            .args(["-v", "quiet", "-nostdin", "-i"])
            .arg(row.str("path").unwrap_or_default())
            .args([
                "-map",
                &format!("0:s:{index}"),
                "-c:s",
                "webvtt",
                "-f",
                "webvtt",
                "-",
            ])
            .kill_on_drop(true)
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    if !out.status.success() || !has_cues(&text) {
        return None;
    }
    let path = cached_path(row, index);
    tokio::fs::write(&path, &text).await.ok()?;
    record(row, index, &path, text.len());
    Some(path)
}

pub fn downloaded_path(row: &Row, track: &str) -> Option<PathBuf> {
    let conn = db::conn();
    db::one(
        &conn,
        "SELECT path FROM downloaded_subtitles WHERE file_id = ? AND track = ?",
        (row.id(), track),
    )
    .and_then(|r| r.str("path"))
    .map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn srt_to_vtt_handles_multibyte_utf8_prefix_safely() {
        let converted = srt_to_vtt("a€€\n1\n00:00:01,000 --> 00:00:02,000\nHi");
        assert!(converted.starts_with("WEBVTT\n\n"));
        assert!(converted.contains("00:00:01.000 --> 00:00:02.000"));
        assert!(srt_to_vtt("webvtt\n\n00:00:01.000 --> 00:00:02.000\nHi").starts_with("webvtt\n"));
    }

    #[test]
    fn sidecars_includes_exact_stem_and_skips_neighbor_episode() {
        let dir = tempfile::tempdir().unwrap();
        let video = dir.path().join("Show S01E01.mkv");
        std::fs::write(&video, "").unwrap();
        std::fs::write(dir.path().join("Show S01E01.srt"), "").unwrap();
        std::fs::write(dir.path().join("Show S01E01.en.srt"), "").unwrap();
        std::fs::write(dir.path().join("Show S01E02.srt"), "").unwrap();

        let mut row = Row::new();
        row.insert("path".into(), json!(video.to_string_lossy()));
        let found: Vec<String> = sidecars(&row).into_iter().map(|s| s.label).collect();
        assert!(found.contains(&"show s01e01".to_string()));
        assert!(found.contains(&"show s01e01.en".to_string()));
        assert!(!found.contains(&"show s01e02".to_string()));
    }
}

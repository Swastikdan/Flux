//! Prepared playback: files a browser cannot play directly are remuxed or
//! transcoded into cached fast-start MP4s when playback requests them.
//! Per-language copies let browser viewers switch audio tracks.
//!
//! This module decides *how* to prepare a file; [`queue`] runs one job at a
//! time, [`encode`] drives FFmpeg, [`jobs`] prepares files and audio
//! variants, [`cache`] evicts copies and [`views`] reports state to the API.

mod cache;
mod encode;
mod jobs;
mod queue;
mod views;

use std::path::PathBuf;

use serde_json::Value;

use crate::db::{self, Row, RowExt};
use crate::{paths, playback};

pub use cache::clear_cache;
pub use encode::encode_args;
pub use queue::{
    ResetPause, cancel_all, enqueue, enqueue_variant, pause, resume, start, trickplay_should_yield,
    try_pause_for_reset, try_pause_for_trickplay,
};
pub use views::{status, variant_view, view};

/// How a file becomes a browser-compatible MP4.
#[derive(Clone, Debug)]
pub struct Plan {
    pub mode: &'static str,
    pub video_copy: bool,
    pub audio_copy: bool,
    pub audio_bitrate: Option<i64>,
}

fn h264_copyable(row: &Row) -> bool {
    let profile = row.str("video_profile").unwrap_or_default().to_lowercase();
    playback::canonical_codec(row.str("video_codec").as_deref()).as_deref() == Some("h264")
        && !["high 10", "high 4:2:2", "high 4:4:4"]
            .iter()
            .any(|p| profile.contains(p))
}

fn audio_tracks(row: &Row) -> Vec<Value> {
    row.str("audio_json")
        .and_then(|a| serde_json::from_str(&a).ok())
        .unwrap_or_default()
}

/// AAC bitrate: higher for surround sources.
pub fn preferred_audio_bitrate(channels: Option<i64>) -> i64 {
    if channels.is_some_and(|c| c > 2) {
        384_000
    } else {
        256_000
    }
}

/// Plan a browser-compatible MP4 after playback has requested preparation.
pub fn decide(row: &Row) -> Result<Plan, String> {
    let (path, reason) = playback::classify(row, None);
    if path == "unsupported" {
        return Err(reason);
    }
    let tracks = audio_tracks(row);
    let first_codec = playback::canonical_codec(tracks.first().and_then(|t| t["codec"].as_str()));
    let video_copy = h264_copyable(row);
    let has_audio = !tracks.is_empty();
    let audio_copy = has_audio && matches!(first_codec.as_deref(), Some("aac") | Some("mp3"));
    let channels = tracks.first().and_then(|t| t["channels"].as_i64());
    if video_copy && (audio_copy || !has_audio) {
        return Ok(Plan {
            mode: "remux",
            video_copy: true,
            audio_copy: true,
            audio_bitrate: None,
        });
    }
    if video_copy {
        return Ok(Plan {
            mode: "transcode",
            video_copy: true,
            audio_copy: false,
            audio_bitrate: Some(preferred_audio_bitrate(channels)),
        });
    }
    Ok(Plan {
        mode: "transcode",
        video_copy: false,
        audio_copy,
        audio_bitrate: (!audio_copy).then(|| preferred_audio_bitrate(channels)),
    })
}

/// Where a prepared copy lives; `suffix` distinguishes audio variants.
fn output_path(row: &Row, suffix: &str) -> PathBuf {
    let name = format!("{}-{}{suffix}.mp4", row.id(), row.i64("mtime").unwrap_or(0));
    paths::optimized_dir().join(name)
}

/// The prepared fast-start copy, when it matches the current source.
pub fn usable_path(row: &Row) -> Option<PathBuf> {
    let path = PathBuf::from(row.str("optimized_path")?);
    if row
        .i64("optimized_mtime")
        .is_some_and(|m| Some(m) != row.i64("mtime"))
    {
        return None;
    }
    std::fs::metadata(&path)
        .ok()
        .filter(|m| m.is_file() && m.len() > 0)
        .map(|_| path)
}

/// The prepared copy for one non-default audio track, when it matches the current source.
pub fn usable_variant(row: &Row, index: i64) -> Option<PathBuf> {
    if index <= 0 {
        return None;
    }
    let conn = db::conn();
    let v = db::one(
        &conn,
        "SELECT * FROM media_audio_variants WHERE file_id = ? AND audio_index = ?",
        (row.id(), index),
    )?;
    if v.str("status").as_deref() != Some("done") || v.i64("source_mtime") != row.i64("mtime") {
        return None;
    }
    let path = PathBuf::from(v.str("path")?);
    std::fs::metadata(&path)
        .ok()
        .filter(|m| m.is_file() && m.len() > 0)
        .map(|_| path)
}

/// The plan for a copy that carries audio track `index` instead of the first.
pub fn variant_plan(row: &Row, index: i64) -> Plan {
    let video_copy = h264_copyable(row);
    let track = audio_tracks(row)
        .get(index as usize)
        .cloned()
        .unwrap_or_default();
    let audio_copy = matches!(
        playback::canonical_codec(track["codec"].as_str()).as_deref(),
        Some("aac") | Some("mp3")
    );
    Plan {
        mode: if video_copy && audio_copy {
            "remux"
        } else {
            "transcode"
        },
        video_copy,
        audio_copy,
        audio_bitrate: (!audio_copy).then(|| preferred_audio_bitrate(track["channels"].as_i64())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Map, json};

    fn row(container: &str, video: &str, profile: &str, audio: &str) -> Row {
        let mut m = Map::new();
        m.insert("container".into(), json!(container));
        m.insert("video_codec".into(), json!(video));
        m.insert("video_profile".into(), json!(profile));
        m.insert(
            "audio_json".into(),
            json!(format!("[{{\"codec\":\"{audio}\",\"channels\":6}}]")),
        );
        m
    }

    #[test]
    fn decisions() {
        assert_eq!(
            decide(&row("matroska", "h264", "High", "aac"))
                .unwrap()
                .mode,
            "remux"
        );
        let ac3 = decide(&row("matroska", "h264", "High", "ac3")).unwrap();
        assert!(ac3.video_copy && !ac3.audio_copy && ac3.mode == "transcode");
        let hevc = decide(&row("matroska", "hevc", "Main 10", "aac")).unwrap();
        assert!(!hevc.video_copy && hevc.audio_copy);
        let ten_bit = decide(&row("matroska", "h264", "High 10", "aac")).unwrap();
        assert!(!ten_bit.video_copy);
        // A browser without VP9 can request conversion even when the default classifier supports it.
        assert!(
            !decide(&row("webm", "vp9", "Profile 0", "opus"))
                .unwrap()
                .video_copy
        );
    }
}

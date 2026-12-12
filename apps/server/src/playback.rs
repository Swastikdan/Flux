//! Playability classification: direct, remux, transcode or unsupported, from
//! probe facts refined by the browser's reported codecs.

use std::collections::HashSet;

use serde_json::Value;

use crate::db::{Row, RowExt};

pub struct Caps {
    pub video: Vec<String>,
    pub audio: Vec<String>,
}

/// `caps` query: JSON `{ videoCodecs, audioCodecs }`.
pub fn parse_caps(raw: Option<&str>) -> Option<Caps> {
    let v: Value = serde_json::from_str(raw?).ok()?;
    if !v.is_object() {
        return None;
    }
    if v["videoCodecs"].is_array() && v["audioCodecs"].is_array() {
        let list = |k: &str| -> Vec<String> {
            v[k].as_array()
                .into_iter()
                .flatten()
                .filter_map(|x| x.as_str().map(String::from))
                .collect()
        };
        return Some(Caps {
            video: list("videoCodecs"),
            audio: list("audioCodecs"),
        });
    }
    // Shorthand flags (`{ hevc: true, vp9: true, av1: true }`) on top of the
    // H.264 + AAC/MP3/Opus/FLAC baseline every browser has.
    let mut video: Vec<String> = ["h264", "avc", "avc1"].map(String::from).to_vec();
    let audio: Vec<String> = ["aac", "mp3", "opus", "flac"].map(String::from).to_vec();
    let on = |k: &str| v[k].as_bool() == Some(true);
    if on("hevc") {
        video.extend(["hevc", "h265"].map(String::from));
    }
    if on("vp9") {
        video.extend(["vp9", "vp8"].map(String::from));
    }
    if on("av1") {
        video.extend(["av1", "av01"].map(String::from));
    }
    Some(Caps { video, audio })
}

fn key(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect()
}

pub fn is_streamable_container(container: Option<&str>) -> bool {
    matches!(
        key(container.unwrap_or("")).as_str(),
        "mp4" | "m4v" | "webm" | "mov" | "mp4f"
    )
}

pub fn canonical_codec(codec: Option<&str>) -> Option<String> {
    let k: String = codec?
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    if k.is_empty() {
        return None;
    }
    let prefixed = [
        ("avc1", "h264"),
        ("h264", "h264"),
        ("hevc", "hevc"),
        ("h265", "hevc"),
        ("av01", "av1"),
        ("av1", "av1"),
        ("mp4a", "aac"),
        ("ec-3", "ec3"),
        ("ec3", "ec3"),
        ("eac3", "ec3"),
        ("ac-3", "ac3"),
        ("ac3", "ac3"),
    ];
    if let Some((_, c)) = prefixed.iter().find(|(p, _)| k.starts_with(p)) {
        return Some((*c).into());
    }
    Some(
        match k.as_str() {
            "avc" => "h264",
            "e_ac3" => "ec3",
            "ac_3" => "ac3",
            "dts-hd" => "dts",
            other => other,
        }
        .to_string(),
    )
}

fn set(caps: Option<&Caps>, video: bool) -> HashSet<String> {
    match caps {
        None if video => ["h264", "vp8", "vp9"]
            .iter()
            .map(|s| s.to_string())
            .collect(),
        None => ["aac", "mp3", "opus", "vorbis", "flac"]
            .iter()
            .map(|s| s.to_string())
            .collect(),
        Some(c) => (if video { &c.video } else { &c.audio })
            .iter()
            .map(|c| canonical_codec(Some(c)).unwrap_or_else(|| c.to_lowercase()))
            .collect(),
    }
}

/// `(path, reason)` for a file row.
pub fn classify(row: &Row, caps: Option<&Caps>) -> (&'static str, String) {
    let container_raw = row.str("container").unwrap_or_default();
    let container = key(&container_raw);
    let video = canonical_codec(row.str("video_codec").as_deref());
    let audio: Vec<Option<String>> = row
        .str("audio_json")
        .and_then(|j| serde_json::from_str::<Value>(&j).ok())
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
        .iter()
        .map(|t| canonical_codec(t["codec"].as_str()))
        .collect();
    let Some(video) = video else {
        return (
            "unsupported",
            "No video track was found in this file".into(),
        );
    };
    if !set(caps, true).contains(&video) {
        let label = match video.as_str() {
            "hevc" => "HEVC/H.265".to_string(),
            "av1" => "AV1".to_string(),
            other => other.to_uppercase(),
        };
        return (
            "transcode",
            format!(
                "Your browser doesn't support {label} video, so Flux will convert it while playing"
            ),
        );
    }
    if let Some(primary) = audio.first() {
        let ok = primary
            .as_ref()
            .is_some_and(|a| set(caps, false).contains(a));
        if !ok {
            let label = match primary.as_deref() {
                Some("ac3") | Some("ec3") => "Dolby Digital".to_string(),
                Some(other) => other.to_uppercase(),
                None => "UNKNOWN".into(),
            };
            return (
                "transcode",
                format!("Video plays directly, but the {label} audio track needs conversion"),
            );
        }
    }
    if is_streamable_container(Some(&container)) {
        return ("direct", "Plays directly in your browser".into());
    }
    if ["mkv", "matroska", "avi", "ts"].contains(&container.as_str()) {
        return (
            "remux",
            format!(
                "{} works after repacking to MP4 — no re-encoding, it's nearly instant",
                container.to_uppercase()
            ),
        );
    }
    let source = if container_raw.is_empty() {
        "source".to_string()
    } else {
        container_raw
    };
    (
        "transcode",
        format!("The {source} container isn't streamable, so Flux will transcode"),
    )
}

/// Content type for an original file served to native players.
pub fn mime_for_container(container: Option<&str>) -> &'static str {
    match key(container.unwrap_or("")).as_str() {
        "mkv" | "matroska" => "video/x-matroska",
        "webm" => "video/webm",
        "avi" => "video/x-msvideo",
        "ts" | "mpegts" | "m2ts" => "video/mp2t",
        "mov" => "video/quicktime",
        "mp4" | "m4v" | "mp4f" => "video/mp4",
        "flv" => "video/x-flv",
        "wmv" => "video/x-ms-wmv",
        "ogg" | "ogv" => "video/ogg",
        _ => "application/octet-stream",
    }
}

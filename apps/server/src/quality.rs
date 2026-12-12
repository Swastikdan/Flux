//! Lower-quality live streams for server titles: the original file is scaled
//! down and re-encoded to H.264/AAC on demand, so viewers on slow links or
//! weak devices can trade picture quality for bandwidth.
//!
//! Every live video encode holds a slot from a small shared pool, so a busy
//! server degrades to a clear "busy" error instead of starting more FFmpeg
//! encoders than its CPU can sustain.

use std::sync::Arc;
use std::time::Duration;

use once_cell::sync::Lazy;
use serde_json::{Value, json};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

use crate::db::{Row, RowExt};
use crate::encoder::Encoder;
use crate::{optimize, playback};

/// `(height, video bitrate)` for each selectable quality, highest first.
pub const TIERS: [(i64, i64); 4] = [
    (1080, 8_000_000),
    (720, 4_000_000),
    (480, 1_800_000),
    (360, 900_000),
];

/// The height class of a file: a 1920x800 scope film is still "1080p".
pub fn source_class(row: &Row) -> Option<i64> {
    let height = row.i64("height").filter(|h| *h > 0);
    let width = row.i64("width").filter(|w| *w > 0);
    match (width, height) {
        (Some(w), Some(h)) => Some(h.max(w * 9 / 16)),
        (None, Some(h)) => Some(h),
        (Some(w), None) => Some(w * 9 / 16),
        (None, None) => None,
    }
}

/// Tiers a file can be converted down to. A tier must be clearly smaller than
/// the source; re-encoding at the same size only costs CPU and picture.
pub fn tiers_for(row: &Row) -> Vec<(i64, i64)> {
    let Some(class) = source_class(row) else {
        return Vec::new();
    };
    if row.str("video_codec").is_none() {
        return Vec::new();
    }
    TIERS
        .iter()
        .copied()
        .filter(|(h, _)| *h * 10 < class * 9)
        .collect()
}

fn label(height: i64) -> String {
    if height >= 2160 {
        "4K".into()
    } else {
        format!("{height}p")
    }
}

/// Manifest entries: `Original` first, then each lower tier.
pub fn options(row: &Row) -> Vec<Value> {
    let tiers = tiers_for(row);
    if tiers.is_empty() {
        return Vec::new();
    }
    let original = source_class(row)
        .map(|c| format!("Original · {}", label(c)))
        .unwrap_or_else(|| "Original".into());
    let mut out = vec![
        json!({ "id": "original", "label": original, "height": row.i64("height"), "bitrate": Value::Null }),
    ];
    out.extend(tiers.iter().map(
        |(h, b)| json!({ "id": h.to_string(), "label": label(*h), "height": h, "bitrate": b }),
    ));
    out
}

/// `quality` query → selected tier height. `None` (or `original`) keeps the
/// source; an unknown or too-large tier is an error.
pub fn parse(row: &Row, raw: Option<&str>) -> Result<Option<(i64, i64)>, String> {
    let raw = raw
        .map(str::trim)
        .unwrap_or_default()
        .trim_end_matches(['p', 'P']);
    if raw.is_empty() || raw.eq_ignore_ascii_case("original") || raw == "auto" {
        return Ok(None);
    }
    let height: i64 = raw.parse().map_err(|_| "Unknown quality.".to_string())?;
    tiers_for(row)
        .into_iter()
        .find(|(h, _)| *h == height)
        .map(Some)
        .ok_or_else(|| format!("{} is not available for this file.", label(height)))
}

/// FFmpeg output arguments for a scaled live stream (input options excluded).
pub fn encode_args(
    row: &Row,
    (height, bitrate): (i64, i64),
    audio_index: Option<i64>,
    encoder: Encoder,
    threads: usize,
) -> Vec<String> {
    let index = audio_index.unwrap_or(0);
    let tracks: Vec<Value> = row
        .str("audio_json")
        .and_then(|a| serde_json::from_str(&a).ok())
        .unwrap_or_default();
    let track = tracks.get(index as usize).cloned().unwrap_or_default();
    let width = (height * 16 / 9 + 1) & !1;
    let mut a: Vec<String> = vec![
        "-map".into(),
        "0:v:0".into(),
        "-map".into(),
        audio_index
            .map(|i| format!("0:a:{i}"))
            .unwrap_or_else(|| "0:a:0?".into()),
        "-vf".into(),
        format!(
            "scale=w='min({width},iw)':h='min({height},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p"
        ),
    ];
    let rate = bitrate.to_string();
    let max = (bitrate * 3 / 2).to_string();
    let buffer = (bitrate * 2).to_string();
    if let Some(hardware) = encoder.hardware_bitrate_args(&rate, &max, &buffer) {
        a.extend(hardware);
    } else {
        let profile = encoder.profile;
        a.extend([
            "-c:v".into(),
            "libx264".into(),
            "-threads:v".into(),
            profile.threads(threads).to_string(),
            "-preset".into(),
            profile.x264_preset().into(),
            "-profile:v".into(),
            "high".into(),
            "-crf".into(),
            profile.live_crf().into(),
            "-maxrate".into(),
            max,
            "-bufsize".into(),
            buffer,
        ]);
    }
    // Keyframes every two seconds keep fragments small, so playback starts
    // and restarts after a seek quickly.
    a.extend(["-force_key_frames".into(), "expr:gte(t,n_forced*2)".into()]);
    let copy = matches!(
        playback::canonical_codec(track["codec"].as_str()).as_deref(),
        Some("aac")
    );
    if copy && height > 480 {
        a.extend(["-c:a".into(), "copy".into()]);
    } else if height <= 480 {
        a.extend(["-c:a", "aac", "-ac", "2", "-b:a", "128000"].map(String::from));
    } else {
        a.extend([
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            optimize::preferred_audio_bitrate(track["channels"].as_i64()).to_string(),
        ]);
    }
    a.extend(["-sn", "-dn", "-map_metadata", "-1"].map(String::from));
    a
}

// --- capacity ----------------------------------------------------------------------

fn cores() -> usize {
    std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
}

/// Concurrent live video encodes. `FLUX_MAX_LIVE_TRANSCODES` overrides the
/// default of one encoder per three cores (1–4).
pub fn max_live() -> usize {
    if let Some(n) = std::env::var("FLUX_MAX_LIVE_TRANSCODES")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .filter(|n| *n >= 1)
    {
        return n.min(32);
    }
    (cores() / 3).clamp(1, 4)
}

/// Encoder threads per live stream, so a full pool shares the machine.
pub fn live_threads() -> usize {
    (cores() / max_live()).clamp(1, 6)
}

static SLOTS: Lazy<Arc<Semaphore>> = Lazy::new(|| Arc::new(Semaphore::new(max_live())));

/// Wait briefly for an encoder slot. A seek restarts the stream, and the old
/// connection can take a moment to close and hand its slot back.
pub async fn acquire() -> Option<OwnedSemaphorePermit> {
    tokio::time::timeout(Duration::from_secs(6), SLOTS.clone().acquire_owned())
        .await
        .ok()?
        .ok()
}

/// Live encodes running now, for diagnostics.
pub fn active() -> usize {
    max_live().saturating_sub(SLOTS.available_permits())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::encoder::Profile;
    use serde_json::Map;

    const SOFTWARE: Encoder = Encoder {
        hardware: None,
        profile: Profile::Balanced,
    };

    fn row(width: i64, height: i64) -> Row {
        let mut m = Map::new();
        m.insert("width".into(), json!(width));
        m.insert("height".into(), json!(height));
        m.insert("video_codec".into(), json!("hevc"));
        m.insert(
            "audio_json".into(),
            json!("[{\"codec\":\"ac3\",\"channels\":6}]"),
        );
        m
    }

    #[test]
    fn tiers_stay_below_the_source() {
        let heights = |r: &Row| tiers_for(r).iter().map(|t| t.0).collect::<Vec<_>>();
        assert_eq!(heights(&row(3840, 2160)), vec![1080, 720, 480, 360]);
        assert_eq!(heights(&row(1920, 1080)), vec![720, 480, 360]);
        assert_eq!(heights(&row(1920, 800)), vec![720, 480, 360]);
        assert_eq!(heights(&row(1280, 720)), vec![480, 360]);
        assert!(heights(&row(640, 360)).is_empty());
        assert!(options(&row(640, 360)).is_empty());
        assert_eq!(options(&row(1920, 1080))[0]["id"], "original");
    }

    #[test]
    fn parses_requests() {
        let r = row(1920, 1080);
        assert_eq!(parse(&r, None).unwrap(), None);
        assert_eq!(parse(&r, Some("original")).unwrap(), None);
        assert_eq!(parse(&r, Some("720")).unwrap(), Some((720, 4_000_000)));
        assert_eq!(parse(&r, Some("480p")).unwrap(), Some((480, 1_800_000)));
        assert!(parse(&r, Some("1080")).is_err());
        assert!(parse(&r, Some("999")).is_err());
        assert!(parse(&r, Some("x")).is_err());
    }

    #[test]
    fn scales_and_converts_audio() {
        let args = encode_args(&row(1920, 1080), (720, 4_000_000), None, SOFTWARE, 2).join(" ");
        assert!(args.contains("min(1280,iw)") && args.contains("min(720,ih)"));
        assert!(args.contains("-c:v libx264") && args.contains("-maxrate 6000000"));
        assert!(args.contains("-c:a aac -b:a 384000"));
        let small = encode_args(&row(1920, 1080), (360, 900_000), Some(1), SOFTWARE, 2).join(" ");
        assert!(small.contains("0:a:1") && small.contains("-ac 2"));
    }
}

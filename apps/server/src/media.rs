//! FFmpeg discovery and ffprobe-based media probing.

use std::path::{Path, PathBuf};
use std::time::Duration;

use once_cell::sync::OnceCell;
use serde::Serialize;
use serde_json::Value;
use tokio::process::Command;

fn executable(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    {
        path.is_file()
    }
}

fn which(name: &str) -> Option<PathBuf> {
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|d| d.join(name))
            .find(|p| executable(p))
    })
}

fn tool_name(tool: &str) -> String {
    format!("{tool}{}", std::env::consts::EXE_SUFFIX)
}

fn resolve(tool: &str, env_key: &str) -> Option<PathBuf> {
    if let Some(explicit) = std::env::var_os(env_key).map(PathBuf::from) {
        if executable(&explicit) {
            return Some(explicit);
        }
    }
    let filename = tool_name(tool);
    let tool = filename.as_str();
    let mut candidates = Vec::new();
    if let Some(res) = std::env::var_os("FLUX_RESOURCES_DIR") {
        candidates.push(PathBuf::from(res).join("bin").join(tool));
    }
    if let Some(dir) = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(PathBuf::from))
    {
        candidates.push(dir.join(tool));
        candidates.push(dir.join("bin").join(tool));
        candidates.push(dir.join("../Resources/bin").join(tool));
    }
    candidates
        .into_iter()
        .find(|c| executable(c))
        .or_else(|| which(tool))
}

pub fn ffmpeg() -> Option<PathBuf> {
    static CACHE: OnceCell<Option<PathBuf>> = OnceCell::new();
    CACHE
        .get_or_init(|| resolve("ffmpeg", "FLUX_FFMPEG"))
        .clone()
}

/// `FLUX_FFPROBE`, an ffprobe beside the resolved ffmpeg, then the usual places.
pub fn ffprobe() -> Option<PathBuf> {
    static CACHE: OnceCell<Option<PathBuf>> = OnceCell::new();
    CACHE
        .get_or_init(|| {
            if let Some(sibling) =
                ffmpeg().and_then(|f| f.parent().map(|d| d.join(tool_name("ffprobe"))))
            {
                if executable(&sibling) && std::env::var_os("FLUX_FFPROBE").is_none() {
                    return Some(sibling);
                }
            }
            resolve("ffprobe", "FLUX_FFPROBE")
        })
        .clone()
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Video {
    pub codec: Option<String>,
    pub profile: Option<String>,
    pub width: i64,
    pub height: i64,
    pub fps: Option<f64>,
    pub hdr: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Audio {
    pub codec: String,
    pub channels: i64,
    pub language: String,
    pub is_default: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Subtitle {
    pub codec: Option<String>,
    pub language: String,
    pub title: Option<String>,
    pub is_default: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct Chapter {
    pub start: f64,
    pub end: f64,
    pub label: String,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Probe {
    pub container: Option<String>,
    pub duration: Option<f64>,
    pub bitrate: Option<i64>,
    pub video: Option<Video>,
    pub audio: Vec<Audio>,
    pub subtitles: Vec<Subtitle>,
    pub chapters: Vec<Chapter>,
}

fn classify_hdr(desc: &str) -> Option<String> {
    let lower = desc.to_lowercase();
    if lower.contains("smpte2084") || lower.contains("pq") || lower.contains("hdr10") {
        Some("HDR10".into())
    } else if lower.contains("arib-std-b67") || lower.contains("hlg") {
        Some("HLG".into())
    } else if lower.contains("bt2020") {
        Some("Wide color".into())
    } else {
        None
    }
}

fn num(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
}

fn parse(data: &Value) -> Probe {
    let format = &data["format"];
    let mut probe = Probe {
        container: format["format_name"]
            .as_str()
            .and_then(|s| s.split(',').next())
            .map(|s| s.trim().to_string()),
        duration: num(&format["duration"]),
        bitrate: num(&format["bit_rate"]).map(|b| b as i64),
        ..Default::default()
    };
    for s in data["streams"].as_array().into_iter().flatten() {
        let default = s["disposition"]["default"].as_i64() == Some(1);
        let language = s["tags"]["language"].as_str().unwrap_or("").to_string();
        match s["codec_type"].as_str() {
            Some("video") if probe.video.is_none() => {
                let fps = s["r_frame_rate"].as_str().and_then(|r| {
                    let (n, d) = r.split_once('/')?;
                    let (n, d): (f64, f64) = (n.parse().ok()?, d.parse().ok()?);
                    (n > 0.0 && d > 0.0).then(|| (n / d * 100.0).round() / 100.0)
                });
                let color = format!(
                    "{} {} {}",
                    s["color_space"].as_str().unwrap_or(""),
                    s["color_transfer"].as_str().unwrap_or(""),
                    s["color_primaries"].as_str().unwrap_or("")
                );
                if probe.bitrate.is_none() {
                    probe.bitrate = num(&s["bit_rate"]).map(|b| b as i64);
                }
                probe.video = Some(Video {
                    codec: s["codec_name"].as_str().map(str::to_lowercase),
                    profile: s["profile"].as_str().map(String::from),
                    width: s["width"].as_i64().unwrap_or(0),
                    height: s["height"].as_i64().unwrap_or(0),
                    fps,
                    hdr: classify_hdr(color.trim()),
                });
            }
            Some("audio") => probe.audio.push(Audio {
                codec: s["codec_name"].as_str().unwrap_or("unknown").to_lowercase(),
                channels: s["channels"].as_i64().unwrap_or(2),
                language,
                is_default: default,
            }),
            Some("subtitle") => probe.subtitles.push(Subtitle {
                codec: s["codec_name"].as_str().map(str::to_lowercase),
                language,
                title: s["tags"]["title"].as_str().map(String::from),
                is_default: default,
            }),
            _ => {}
        }
    }
    for (i, c) in data["chapters"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
    {
        let start = num(&c["start_time"]).unwrap_or(0.0);
        probe.chapters.push(Chapter {
            start,
            end: num(&c["end_time"]).unwrap_or(start),
            label: c["tags"]["title"]
                .as_str()
                .map(String::from)
                .unwrap_or_else(|| format!("Chapter {}", i + 1)),
        });
    }
    probe
}

/// Probe one file with ffprobe, or by parsing `ffmpeg -i` when only ffmpeg
/// is bundled; bounded by `timeout`.
pub async fn probe(path: &Path, timeout: Duration) -> anyhow::Result<Probe> {
    if !path.is_file() {
        anyhow::bail!("file not found");
    }
    if let Some(ffprobe) = ffprobe() {
        let output = tokio::time::timeout(
            timeout,
            Command::new(ffprobe)
                .args([
                    "-v",
                    "quiet",
                    "-print_format",
                    "json",
                    "-show_format",
                    "-show_streams",
                    "-show_chapters",
                ])
                .arg(path)
                .kill_on_drop(true)
                .output(),
        )
        .await
        .map_err(|_| anyhow::anyhow!("probe timed out"))??;
        if output.status.success() {
            if let Ok(data) = serde_json::from_slice::<Value>(&output.stdout) {
                let probe = parse(&data);
                if probe.video.is_some() || !probe.audio.is_empty() {
                    return Ok(probe);
                }
            }
        }
    }
    let ffmpeg = ffmpeg()
        .ok_or_else(|| anyhow::anyhow!("Neither ffprobe nor ffmpeg is available for probing"))?;
    let output = tokio::time::timeout(
        timeout,
        Command::new(ffmpeg)
            .args(["-hide_banner", "-i"])
            .arg(path)
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| anyhow::anyhow!("probe timed out"))??;
    let probe = parse_ffmpeg_stderr(&String::from_utf8_lossy(&output.stderr));
    if probe.video.is_none() && probe.audio.is_empty() {
        anyhow::bail!("no audio or video streams");
    }
    Ok(probe)
}

/// Facts from `ffmpeg -i` stderr (no ffprobe available).
pub fn parse_ffmpeg_stderr(text: &str) -> Probe {
    use once_cell::sync::Lazy;
    use regex::Regex;
    static INPUT: Lazy<Regex> = Lazy::new(|| Regex::new(r"Input #0,\s*([^,]+)").unwrap());
    static DURATION: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)").unwrap());
    static BITRATE: Lazy<Regex> = Lazy::new(|| Regex::new(r"bitrate:\s*(\d+)\s*kb/s").unwrap());
    static STREAM: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"Stream #0:\d+(?:\[0x[0-9a-fA-F]+\])?(?:\(([^)]+)\))?:\s*(Video|Audio|Subtitle):\s*([^\n\r]+)").unwrap()
    });
    static CODEC: Lazy<Regex> = Lazy::new(|| Regex::new(r"^([^\s(]+)(?:\s*\(([^)]+)\))?").unwrap());
    static DIM: Lazy<Regex> = Lazy::new(|| Regex::new(r"\b(\d{2,5})x(\d{2,5})\b").unwrap());
    static FPS: Lazy<Regex> = Lazy::new(|| Regex::new(r"([\d.]+)\s*fps").unwrap());
    static CHANNELS: Lazy<Regex> = Lazy::new(|| Regex::new(r"(\d+)\s*channels").unwrap());
    let mut probe = Probe {
        container: INPUT.captures(text).map(|c| c[1].trim().to_string()),
        duration: DURATION.captures(text).and_then(|c| {
            Some(
                c[1].parse::<f64>().ok()? * 3600.0
                    + c[2].parse::<f64>().ok()? * 60.0
                    + c[3].parse::<f64>().ok()?,
            )
        }),
        bitrate: BITRATE
            .captures(text)
            .and_then(|c| c[1].parse::<i64>().ok())
            .map(|k| k * 1000),
        ..Default::default()
    };
    for c in STREAM.captures_iter(text) {
        let lang = c.get(1).map(|m| m.as_str().to_string()).unwrap_or_default();
        let rest = c[3].to_string();
        let default = rest.contains("(default)");
        let first = rest.split(',').next().unwrap_or("").trim();
        match &c[2] {
            "Video" if probe.video.is_none() => {
                let codec = CODEC.captures(first);
                let (width, height) = DIM
                    .captures(&rest)
                    .map(|d| (d[1].parse().unwrap_or(0), d[2].parse().unwrap_or(0)))
                    .unwrap_or((0, 0));
                probe.video = Some(Video {
                    codec: codec.as_ref().map(|m| m[1].to_lowercase()),
                    profile: codec
                        .as_ref()
                        .and_then(|m| m.get(2))
                        .map(|m| m.as_str().to_string()),
                    width,
                    height,
                    fps: FPS.captures(&rest).and_then(|f| f[1].parse().ok()),
                    hdr: classify_hdr(&rest),
                });
            }
            "Audio" => {
                let channels = if rest.contains("stereo") {
                    2
                } else if rest.contains("mono") {
                    1
                } else if rest.contains("5.1") {
                    6
                } else if rest.contains("7.1") {
                    8
                } else {
                    CHANNELS
                        .captures(&rest)
                        .and_then(|m| m[1].parse().ok())
                        .unwrap_or(2)
                };
                probe.audio.push(Audio {
                    codec: first.split(' ').next().unwrap_or("").to_lowercase(),
                    channels,
                    language: lang,
                    is_default: default,
                });
            }
            "Subtitle" => probe.subtitles.push(Subtitle {
                codec: Some(first.split(' ').next().unwrap_or("").to_lowercase()),
                language: lang,
                title: None,
                is_default: default,
            }),
            _ => {}
        }
    }
    probe
}

#[cfg(test)]
mod tests {
    #[test]
    fn ffmpeg_stderr() {
        let text = "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'a.mp4':\n  Duration: 00:00:02.00, start: 0.000000, bitrate: 120 kb/s\n  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p, 160x90, 117 kb/s, 24 fps, 24 tbr (default)\n  Stream #0:1(eng): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 2 kb/s (default)";
        let p = super::parse_ffmpeg_stderr(text);
        assert_eq!(p.container.as_deref(), Some("mov"));
        assert_eq!(p.duration, Some(2.0));
        let v = p.video.unwrap();
        assert_eq!(
            (v.codec.as_deref(), v.width, v.height),
            (Some("h264"), 160, 90)
        );
        assert_eq!(p.audio[0].codec, "aac");
        assert_eq!(p.audio[0].language, "eng");
    }
}

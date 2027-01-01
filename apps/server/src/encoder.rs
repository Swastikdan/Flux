//! Video encoder choice for live streams and prepared copies: the hardware
//! H.264 encoder this machine offers (when enabled in settings), and the
//! energy-versus-speed profile every encode follows.

use std::sync::atomic::{AtomicBool, Ordering};

use once_cell::sync::OnceCell;
use serde_json::json;

use crate::{config, logger, media};

/// How much CPU/GPU an encode may spend.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Profile {
    /// Fewer threads and the cheapest presets: quieter, cooler, less power.
    Efficiency,
    Balanced,
    /// Every core and slower presets: faster conversions and a sharper picture.
    Performance,
}

impl Profile {
    pub fn parse(raw: &str) -> Self {
        match raw {
            "efficiency" => Self::Efficiency,
            "performance" => Self::Performance,
            _ => Self::Balanced,
        }
    }

    /// Scale a balanced thread budget.
    pub fn threads(self, balanced: usize) -> usize {
        match self {
            Self::Efficiency => (balanced / 2).max(1),
            Self::Balanced => balanced.max(1),
            Self::Performance => std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(4)
                .clamp(1, 16),
        }
    }

    pub fn x264_preset(self) -> &'static str {
        match self {
            Self::Efficiency => "superfast",
            Self::Balanced => "veryfast",
            Self::Performance => "faster",
        }
    }

    /// Live-stream CRF: a cheaper profile also spends fewer bits.
    pub fn live_crf(self) -> &'static str {
        match self {
            Self::Efficiency => "23",
            Self::Balanced => "21",
            Self::Performance => "19",
        }
    }

    fn nvenc_preset(self) -> &'static str {
        match self {
            Self::Efficiency => "p2",
            Self::Balanced => "p4",
            Self::Performance => "p6",
        }
    }

    fn qsv_preset(self) -> &'static str {
        match self {
            Self::Efficiency => "veryfast",
            Self::Balanced => "faster",
            Self::Performance => "medium",
        }
    }
}

/// The encoder one FFmpeg run uses.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Encoder {
    /// FFmpeg hardware H.264 encoder name, or `None` for libx264.
    pub hardware: Option<&'static str>,
    pub profile: Profile,
}

impl Encoder {
    /// What the server settings and this machine allow right now.
    pub fn current() -> Self {
        let cfg = config::get();
        let hardware = if cfg.hardware_acceleration && !FAILED.load(Ordering::Relaxed) {
            *DETECTED.get_or_init(detect)
        } else {
            None
        };
        Self {
            hardware,
            profile: Profile::parse(&cfg.transcode_profile),
        }
    }

    pub fn software(self) -> Self {
        Self {
            hardware: None,
            ..self
        }
    }

    /// Input options: decode on the GPU too when encoding on it.
    pub fn input_args(self) -> Vec<String> {
        if self.hardware.is_some() {
            vec!["-hwaccel".into(), "auto".into()]
        } else {
            Vec::new()
        }
    }

    /// Hardware video options for a bitrate-capped live stream.
    pub fn hardware_bitrate_args(self, rate: &str, max: &str, buffer: &str) -> Option<Vec<String>> {
        let name = self.hardware?;
        let mut a: Vec<String> = vec!["-c:v".into(), name.into()];
        match name {
            "h264_videotoolbox" => a.extend(["-allow_sw", "0"].map(String::from)),
            "h264_nvenc" => {
                a.extend(["-preset", self.profile.nvenc_preset(), "-rc", "vbr"].map(String::from))
            }
            _ => a.extend(["-preset", self.profile.qsv_preset()].map(String::from)),
        }
        a.extend(["-b:v", rate, "-maxrate", max, "-bufsize", buffer].map(String::from));
        Some(a)
    }

    /// Hardware video options for a quality-targeted prepared copy.
    pub fn hardware_quality_args(self) -> Option<Vec<String>> {
        let name = self.hardware?;
        let mut a: Vec<String> = vec!["-c:v".into(), name.into()];
        match name {
            "h264_videotoolbox" => {
                a.extend(["-q:v", "85", "-allow_sw", "0", "-pix_fmt", "yuv420p"].map(String::from))
            }
            "h264_nvenc" => a.extend(
                [
                    "-preset",
                    self.profile.nvenc_preset(),
                    "-rc",
                    "vbr",
                    "-cq",
                    "19",
                    "-b:v",
                    "0",
                    "-pix_fmt",
                    "yuv420p",
                ]
                .map(String::from),
            ),
            _ => a.extend(
                [
                    "-preset",
                    self.profile.qsv_preset(),
                    "-global_quality",
                    "20",
                    "-pix_fmt",
                    "nv12",
                ]
                .map(String::from),
            ),
        }
        Some(a)
    }
}

static DETECTED: OnceCell<Option<&'static str>> = OnceCell::new();
/// Set when a detected encoder cannot open (built into FFmpeg, but no GPU).
static FAILED: AtomicBool = AtomicBool::new(false);

fn detect() -> Option<&'static str> {
    if cfg!(target_os = "macos") {
        return Some("h264_videotoolbox");
    }
    let ffmpeg = media::ffmpeg()?;
    let output = std::process::Command::new(&ffmpeg)
        .args(["-hide_banner", "-encoders"])
        .output()
        .ok()?;
    let list = String::from_utf8_lossy(&output.stdout);
    // Being built into FFmpeg does not mean the GPU is there, so try it.
    let found = ["h264_nvenc", "h264_qsv"]
        .into_iter()
        .filter(|name| list.contains(name))
        .find(|name| {
            std::process::Command::new(&ffmpeg)
                .args(["-loglevel", "quiet", "-nostdin", "-f", "lavfi"])
                .args(["-i", "color=s=320x240:r=25", "-frames:v", "1"])
                .args(["-vf", "format=yuv420p", "-c:v", name, "-f", "null", "-"])
                .status()
                .is_ok_and(|status| status.success())
        });
    logger::write(
        "info",
        "playback",
        "hardware video encoder",
        Some(json!({ "encoder": found })),
    );
    found
}

/// A hardware encode failed to start. VideoToolbox can be briefly busy, so it
/// is retried next time; other encoders usually mean "no such GPU" and are
/// skipped until the server restarts.
pub fn hardware_failed(encoder: Encoder) {
    if encoder
        .hardware
        .is_some_and(|name| name != "h264_videotoolbox")
        && !FAILED.swap(true, Ordering::Relaxed)
    {
        logger::write(
            "warn",
            "playback",
            "hardware encoder unavailable; using software",
            Some(json!({ "encoder": encoder.hardware })),
        );
    }
}

/// Settings value names, for validation.
pub const PROFILES: [&str; 3] = ["efficiency", "balanced", "performance"];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profiles_scale_cost() {
        assert_eq!(Profile::parse("nonsense"), Profile::Balanced);
        assert_eq!(Profile::Efficiency.threads(4), 2);
        assert_eq!(Profile::Efficiency.threads(1), 1);
        assert_eq!(Profile::Balanced.threads(4), 4);
        assert!(Profile::Performance.threads(1) >= 1);
    }

    #[test]
    fn hardware_args_follow_encoder() {
        let software = Encoder {
            hardware: None,
            profile: Profile::Balanced,
        };
        assert!(software.hardware_bitrate_args("1", "2", "3").is_none());
        assert!(software.input_args().is_empty());
        let nvenc = Encoder {
            hardware: Some("h264_nvenc"),
            profile: Profile::Performance,
        };
        let args = nvenc
            .hardware_bitrate_args("1", "2", "3")
            .unwrap()
            .join(" ");
        assert!(
            args.starts_with("-c:v h264_nvenc -preset p6")
                && args.contains("-b:v 1 -maxrate 2 -bufsize 3")
        );
        assert_eq!(nvenc.input_args(), ["-hwaccel", "auto"]);
        let toolbox = Encoder {
            hardware: Some("h264_videotoolbox"),
            profile: Profile::Efficiency,
        };
        assert!(
            toolbox
                .hardware_quality_args()
                .unwrap()
                .join(" ")
                .contains("-q:v 85")
        );
    }
}

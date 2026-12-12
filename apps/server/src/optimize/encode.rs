//! FFmpeg arguments, progress parsing and the hardware-to-software fallback.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use serde_json::json;
use tokio::io::{AsyncBufReadExt, BufReader};

use super::Plan;
use super::queue::STATE;
use crate::encoder::Encoder;
use crate::{logger, media};

fn encoder_threads() -> usize {
    if let Some(n) = std::env::var("FLUX_ENCODE_THREADS")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .filter(|n| *n >= 1)
    {
        return n.min(16);
    }
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);
    cores.saturating_sub(1).clamp(1, 8)
}

pub(super) struct Encode<'a> {
    pub(super) source: &'a Path,
    pub(super) output: &'a Path,
    pub(super) plan: &'a Plan,
    pub(super) audio_index: Option<i64>,
    pub(super) duration: Option<f64>,
    pub(super) source_size: u64,
}

/// FFmpeg mapping and codec arguments for `plan` (shared with live conversion).
pub fn encode_args(plan: &Plan, audio_index: Option<i64>, encoder: Encoder) -> Vec<String> {
    let mut a = vec![
        "-map".into(),
        "0:v:0?".into(),
        "-map".into(),
        audio_index
            .map(|i| format!("0:a:{i}"))
            .unwrap_or_else(|| "0:a:0?".into()),
    ];
    let threads = encoder.profile.threads(encoder_threads()).to_string();
    if plan.video_copy {
        a.extend(["-c:v".into(), "copy".into()]);
    } else if let Some(hardware) = encoder.hardware_quality_args() {
        a.extend(hardware);
    } else {
        a.extend([
            "-c:v".into(),
            "libx264".into(),
            "-threads:v".into(),
            threads,
            "-preset".into(),
            encoder.profile.x264_preset().into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            "-crf".into(),
            "16".into(),
        ]);
    }
    if plan.audio_copy {
        a.extend(["-c:a".into(), "copy".into()]);
    } else {
        a.extend([
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            plan.audio_bitrate.unwrap_or(256_000).to_string(),
        ]);
    }
    a.extend(["-sn", "-dn", "-map_metadata", "-1"].map(String::from));
    a
}

fn args_for(e: &Encode, part: &Path, encoder: Encoder) -> Vec<String> {
    let mut a = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y"]
        .map(String::from)
        .to_vec();
    a.extend(encoder.input_args());
    a.push("-i".into());
    a.push(e.source.to_string_lossy().into_owned());
    a.extend(encode_args(e.plan, e.audio_index, encoder));
    a.extend(
        [
            "-movflags",
            "+faststart",
            "-progress",
            "pipe:1",
            "-nostats",
            "-f",
            "mp4",
        ]
        .map(String::from),
    );
    a.push(part.to_string_lossy().into_owned());
    a
}

/// Run FFmpeg, reporting progress; returns Err on failure or cancellation.
async fn run_ffmpeg(
    args: &[String],
    e: &Encode<'_>,
    part: &Path,
    mut report: impl FnMut(f64, Option<f64>, Option<i64>),
) -> anyhow::Result<()> {
    let ffmpeg = media::ffmpeg()
        .ok_or_else(|| anyhow::anyhow!("FFmpeg is not available on this machine"))?;
    let mut child = tokio::process::Command::new(ffmpeg)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()?;
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut stderr = child.stderr.take().unwrap();
    let err_task = tokio::spawn(async move {
        use tokio::io::AsyncReadExt;
        let mut buf = String::new();
        let _ = stderr.read_to_string(&mut buf).await;
        buf.chars().take(4000).collect::<String>()
    });
    let (mut decoded, mut speed, mut last) =
        (0.0f64, None::<f64>, Instant::now() - Duration::from_secs(1));
    loop {
        if STATE.lock().cancel {
            let _ = child.kill().await;
            anyhow::bail!("Preparation was preempted");
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_millis(250)) => continue,
            line = lines.next_line() => {
                let Ok(Some(line)) = line else { break };
                let (key, raw) = line.trim().split_once('=').unwrap_or((line.trim(), ""));
                match key {
                    "out_time_us" | "out_time_ms" => if let Ok(us) = raw.parse::<f64>() { decoded = decoded.max(us / 1_000_000.0) },
                    "speed" => if let Ok(s) = raw.trim_end_matches('x').parse::<f64>() { if s > 0.0 { speed = Some(s) } },
                    _ => continue,
                }
                if last.elapsed() < Duration::from_millis(400) { continue; }
                last = Instant::now();
                let fraction = match e.duration.filter(|d| *d > 0.0) {
                    Some(d) => decoded / d,
                    None => std::fs::metadata(part).map(|m| m.len() as f64 / e.source_size.max(1) as f64).unwrap_or(0.0),
                };
                let eta = match (e.duration, speed) { (Some(d), Some(s)) if d > 0.0 => Some(((d - decoded) / s).max(0.0).round() as i64), _ => None };
                report(fraction.clamp(0.0, 0.99), speed.map(|s| (s * 100.0).round() / 100.0), eta);
            }
        }
    }
    let status = child.wait().await?;
    if STATE.lock().cancel {
        anyhow::bail!("Preparation was preempted");
    }
    if !status.success() {
        let message = err_task.await.unwrap_or_default();
        anyhow::bail!(if message.trim().is_empty() {
            format!("FFmpeg exited {:?}", status.code())
        } else {
            message.trim().to_string()
        });
    }
    Ok(())
}

pub(super) async fn convert(
    e: &Encode<'_>,
    mut report: impl FnMut(f64, Option<f64>, Option<i64>),
) -> anyhow::Result<u64> {
    let part = PathBuf::from(format!("{}.part", e.output.display()));
    let mut encoder = Encoder::current();
    if e.plan.mode == "remux" || e.plan.video_copy {
        encoder = encoder.software();
    }
    let result = async {
        if let Err(err) = run_ffmpeg(&args_for(e, &part, encoder), e, &part, &mut report).await {
            if encoder.hardware.is_none() || STATE.lock().cancel {
                return Err(err);
            }
            crate::encoder::hardware_failed(encoder);
            logger::write(
                "warn",
                "optimizer",
                "hardware preparation unavailable; using software",
                Some(json!({ "message": err.to_string() })),
            );
            run_ffmpeg(
                &args_for(e, &part, encoder.software()),
                e,
                &part,
                &mut report,
            )
            .await?;
        }
        if let Some(expected) = e.duration.filter(|d| *d > 0.0) {
            if let Ok(probe) = media::probe(&part, Duration::from_secs(60)).await {
                if probe
                    .duration
                    .is_some_and(|actual| actual < expected - (expected * 0.01).max(1.0))
                {
                    anyhow::bail!("Prepared file is shorter than the source; verification failed");
                }
            }
        }
        let size = std::fs::metadata(&part)?.len();
        anyhow::ensure!(size > 0, "prepared file is empty");
        std::fs::rename(&part, e.output)?;
        Ok(size)
    }
    .await;
    if result.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    result
}

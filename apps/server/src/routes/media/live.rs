//! Live remux/transcode: FFmpeg writes fragmented MP4 straight to the
//! response, starting at a requested position. Video encodes go through
//! `live_runs` so viewers share them.

use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::{Path, Query};
use axum::http::{HeaderValue, Method, header};
use axum::response::Response;
use futures_util::{StreamExt, stream as body_stream};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio_util::io::ReaderStream;

use super::{conversion_plan, ensure_probed, openable};
use crate::db::{Row, RowExt};
use crate::encoder::Encoder;
use crate::http::{Ctx, api_error};
use crate::{live_runs, logger, media, optimize, quality};

#[derive(Deserialize)]
pub(super) struct LiveQuery {
    start: Option<f64>,
    audio: Option<i64>,
    quality: Option<String>,
}

pub(super) async fn live_conversion(
    ctx: Ctx,
    Path(file_id): Path<i64>,
    Query(q): Query<LiveQuery>,
) -> Response {
    let start = q.start.unwrap_or_default();
    let audio = q.audio.unwrap_or_default();
    if !start.is_finite() || start < 0.0 || audio < 0 {
        return api_error("Invalid playback position or audio track.", 422);
    }
    let Some(row) = openable(file_id) else {
        return api_error("File unavailable", 404);
    };
    let row = ensure_probed(row).await;
    if audio > 0
        && !row
            .str("audio_json")
            .and_then(|a| serde_json::from_str::<Vec<Value>>(&a).ok())
            .is_some_and(|tracks| (audio as usize) < tracks.len())
    {
        return api_error("Audio track not found.", 404);
    }
    let tier = match quality::parse(&row, q.quality.as_deref()) {
        Ok(tier) => tier,
        Err(reason) => return api_error(&reason, 422),
    };
    let plan = match tier {
        Some(_) => None,
        None => match conversion_plan(&row, audio) {
            Ok(plan) => Some(plan),
            Err(reason) => return api_error(&reason, 422),
        },
    };
    let encodes_video = plan.as_ref().is_none_or(|p| !p.video_copy);
    let response = Response::builder()
        .header(header::CONTENT_TYPE, "video/mp4")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCEPT_RANGES, "none")
        .header(
            "x-flux-source",
            plan.as_ref().map_or("transcode", |p| p.mode),
        );
    if ctx.method == Method::HEAD {
        return response.body(Body::empty()).unwrap();
    }
    let Some(ffmpeg) = media::ffmpeg() else {
        return api_error("FFmpeg is unavailable.", 503);
    };
    let start = clamp_start(&row, start);
    let failed = json!({ "fileId": row.id(), "audioIndex": audio, "quality": tier.map(|t| t.0) });
    let (key, build) = conversion(ffmpeg, row, tier, plan, audio);
    if encodes_video {
        // Re-encoding video is the expensive part: viewers share it, and only
        // so many run at once.
        let mut reader = live_runs::open(key, start, build);
        return match reader.next().await {
            Ok(Some(first)) => {
                let rest = body_stream::try_unfold(reader, |mut reader| async move {
                    match reader.next().await {
                        Ok(bytes) => Ok(bytes.map(|bytes| (bytes, reader))),
                        Err(_) => Err(std::io::Error::other("FFmpeg conversion ended early")),
                    }
                });
                let first = body_stream::once(async { Ok::<Bytes, std::io::Error>(first) });
                response.body(Body::from_stream(first.chain(rest))).unwrap()
            }
            Err(live_runs::End::Busy) => busy(failed),
            _ => not_started(failed),
        };
    }
    // Remuxes and audio-only conversions copy the video and stay unlimited.
    let Ok(mut child) = build(start, Encoder::current().software()).spawn() else {
        return not_started(failed);
    };
    let mut chunks = ReaderStream::new(child.stdout.take().expect("piped FFmpeg output"));
    // Wait for the first bytes so a failed start is an error, not a broken video.
    let Ok(Some(Ok(first))) = tokio::time::timeout(Duration::from_secs(15), chunks.next()).await
    else {
        return not_started(failed);
    };
    let rest = body_stream::try_unfold((chunks, child), |(mut chunks, mut child)| async move {
        if let Some(chunk) = chunks.next().await {
            return chunk.map(|bytes| Some((bytes, (chunks, child))));
        }
        if !child.wait().await?.success() {
            return Err(std::io::Error::other("FFmpeg conversion ended early"));
        }
        Ok(None)
    });
    let first = body_stream::once(async { Ok::<Bytes, std::io::Error>(first) });
    response.body(Body::from_stream(first.chain(rest))).unwrap()
}

fn clamp_start(row: &Row, start: f64) -> f64 {
    row.f64("duration")
        .filter(|d| *d > 0.0)
        .map_or(start, |d| start.min((d - 0.25).max(0.0)))
}

/// What identifies a conversion, and how to run it from any position.
fn conversion(
    ffmpeg: PathBuf,
    row: Row,
    tier: Option<(i64, i64)>,
    plan: Option<optimize::Plan>,
    audio: i64,
) -> (live_runs::Key, live_runs::Build) {
    let source = PathBuf::from(row.str("path").unwrap_or_default());
    let file = std::fs::metadata(&source).ok();
    let key = live_runs::Key {
        file: row.id(),
        size: file.as_ref().map_or(0, |m| m.len()),
        modified: file.and_then(|m| m.modified().ok()),
        audio,
        height: tier.map(|t| t.0),
        path: source.clone(),
        encoder: Encoder::current(),
    };
    let audio_index = (audio > 0).then_some(audio);
    let build = move |start: f64, encoder: Encoder| {
        let mut args = match (tier, plan.as_ref()) {
            (Some(tier), _) => {
                quality::encode_args(&row, tier, audio_index, encoder, quality::live_threads())
            }
            (None, Some(plan)) => optimize::encode_args(plan, audio_index, encoder),
            (None, None) => unreachable!("a plan exists whenever no tier was chosen"),
        };
        if plan.as_ref().is_none_or(|p| !p.video_copy) {
            // Regular keyframes keep fragments small and let viewers join.
            args.extend([
                "-force_key_frames".into(),
                format!("expr:gte(t,n_forced*{})", live_runs::GRID),
            ]);
        }
        ffmpeg_command(&ffmpeg, &source, start, encoder, args)
    };
    (key, Box::new(build))
}

/// Start the encode a player is about to ask for, so its first frames are
/// ready when the request arrives.
pub(super) fn warm(row: &Row, tier: Option<(i64, i64)>, audio: i64, position: f64) {
    let plan = match tier {
        Some(_) => None,
        None => match conversion_plan(row, audio) {
            Ok(plan) if !plan.video_copy => Some(plan),
            _ => return,
        },
    };
    let Some(ffmpeg) = media::ffmpeg() else {
        return;
    };
    // The same place the web player starts from.
    let resume = if position > 15.0 { position } else { 0.0 };
    let start = (clamp_start(row, resume) / live_runs::GRID).floor() * live_runs::GRID;
    let (key, build) = conversion(ffmpeg, row.clone(), tier, plan, audio);
    live_runs::warm(key, start, build);
}

fn ffmpeg_command(
    ffmpeg: &std::path::Path,
    source: &std::path::Path,
    start: f64,
    encoder: Encoder,
    args: Vec<String>,
) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(ffmpeg);
    command.args(["-hide_banner", "-loglevel", "error", "-nostdin"]);
    command.args(encoder.input_args());
    if start > 0.0 {
        command.arg("-ss").arg(format!("{start:.3}"));
    }
    // A chapter track never gets samples mid-stream, so with delay_moov
    // FFmpeg would hold the first fragment forever. The API serves chapters.
    command
        .arg("-i")
        .arg(source)
        .args(args)
        .args(["-map_chapters", "-1"])
        .args([
            "-movflags",
            "+delay_moov+frag_keyframe+default_base_moof",
            "-frag_duration",
            "500000",
            "-f",
            "mp4",
            "pipe:1",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    command
}

fn busy(mut detail: Value) -> Response {
    detail["slots"] = json!(quality::max_live());
    logger::write(
        "warn",
        "playback",
        "live conversion refused: encoder slots busy",
        Some(detail),
    );
    let mut busy = api_error(
        "The server is busy converting other streams. Try Original quality, or try again in a moment.",
        503,
    );
    busy.headers_mut()
        .insert(header::RETRY_AFTER, HeaderValue::from_static("5"));
    busy
}

fn not_started(detail: Value) -> Response {
    logger::write(
        "warn",
        "playback",
        "live conversion failed to start",
        Some(detail),
    );
    api_error("Could not start live conversion.", 500)
}

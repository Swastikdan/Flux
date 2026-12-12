//! Live remux/transcode: FFmpeg writes fragmented MP4 straight to the
//! response, starting at a requested position.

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
use crate::db::RowExt;
use crate::encoder::Encoder;
use crate::http::{Ctx, api_error};
use crate::{logger, media, optimize, quality};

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
    // Re-encoding video is the expensive part: cap how many run at once.
    // Remuxes and audio-only conversions copy the video and stay unlimited.
    let mut slot = if encodes_video {
        match quality::acquire().await {
            Some(slot) => Some(slot),
            None => {
                logger::write(
                    "warn",
                    "playback",
                    "live conversion refused: encoder slots busy",
                    Some(json!({ "fileId": row.id(), "slots": quality::max_live() })),
                );
                let mut busy = api_error(
                    "The server is busy converting other streams. Try Original quality, or try again in a moment.",
                    503,
                );
                busy.headers_mut()
                    .insert(header::RETRY_AFTER, HeaderValue::from_static("5"));
                return busy;
            }
        }
    } else {
        None
    };
    let source = PathBuf::from(row.str("path").unwrap_or_default());
    let start = row
        .f64("duration")
        .filter(|d| *d > 0.0)
        .map_or(start, |d| start.min((d - 0.25).max(0.0)));
    let preferred = if encodes_video {
        Encoder::current()
    } else {
        Encoder::current().software()
    };
    let attempts = if preferred.hardware.is_some() { 2 } else { 1 };
    for (attempt, encoder) in [preferred, preferred.software()]
        .into_iter()
        .take(attempts)
        .enumerate()
    {
        if attempt > 0 {
            crate::encoder::hardware_failed(preferred);
        }
        let mut command = tokio::process::Command::new(&ffmpeg);
        command.args(["-hide_banner", "-loglevel", "error", "-nostdin"]);
        command.args(encoder.input_args());
        if start > 0.0 {
            command.arg("-ss").arg(format!("{start:.3}"));
        }
        let audio_index = (audio > 0).then_some(audio);
        let args = match (tier, plan.as_ref()) {
            (Some(tier), _) => {
                quality::encode_args(&row, tier, audio_index, encoder, quality::live_threads())
            }
            (None, Some(plan)) => optimize::encode_args(plan, audio_index, encoder),
            (None, None) => unreachable!("a plan exists whenever no tier was chosen"),
        };
        // A chapter track never gets samples mid-stream, so with delay_moov
        // FFmpeg would hold the first fragment forever. The API serves chapters.
        command
            .arg("-i")
            .arg(&source)
            .args(args)
            .args(["-map_chapters", "-1"])
            .args([
                "-movflags",
                "+delay_moov+frag_keyframe+default_base_moof",
                "-frag_duration",
                "1000000",
                "-f",
                "mp4",
                "pipe:1",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        let Ok(mut child) = command.spawn() else {
            break;
        };
        let mut chunks = ReaderStream::new(child.stdout.take().expect("piped FFmpeg output"));
        // Wait for FFmpeg to write the first fragment so startup failures can
        // fall back to software before sending any data to the player.
        if let Ok(Some(Ok(first))) =
            tokio::time::timeout(Duration::from_secs(15), chunks.next()).await
        {
            // The encoder slot lives as long as the response body: it is
            // released when the stream finishes or the viewer disconnects.
            let slot = slot.take();
            let rest = body_stream::try_unfold(
                (chunks, child, slot),
                |(mut chunks, mut child, slot)| async move {
                    if let Some(chunk) = chunks.next().await {
                        return chunk.map(|bytes| Some((bytes, (chunks, child, slot))));
                    }
                    drop(slot);
                    if !child.wait().await?.success() {
                        return Err(std::io::Error::other("FFmpeg conversion ended early"));
                    }
                    Ok(None)
                },
            );
            let body = Body::from_stream(
                body_stream::once(async { Ok::<Bytes, std::io::Error>(first) }).chain(rest),
            );
            return response.body(body).unwrap();
        }
    }
    logger::write(
        "warn",
        "playback",
        "live conversion failed to start",
        Some(json!({ "fileId": row.id(), "audioIndex": audio, "quality": tier.map(|t| t.0) })),
    );
    api_error("Could not start live conversion.", 500)
}

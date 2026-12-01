//! Play manifests, live conversion, byte-range streaming, and downloads.

use std::path::{Path as FsPath, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::{Path, Query};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use futures_util::{StreamExt, stream as body_stream};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

use crate::db::{self, Row, RowExt};
use crate::encoder::Encoder;
use crate::http::{Ctx, api_error, ok};
use crate::{access, config, episodes, logger, media, optimize, playback, quality, scan, sessions, skip_segments, trickplay};

pub fn routes() -> Router {
    Router::new()
        .route("/api/play/{file_id}", get(play))
        .route("/api/playability/{file_id}", get(playability))
        .route("/api/skip-segments/{file_id}", get(skip_markers))
        .route("/api/trickplay/{file_id}/track.vtt", get(trickplay_track))
        .route("/api/trickplay/{file_id}/{filename}", get(trickplay_sprite))
        .route("/api/stream/{file_id}", get(stream))
        .route("/api/stream/{file_id}/original", get(original).head(original))
        .route("/api/stream/{file_id}/remux", get(live_conversion))
        .route("/api/stream/{file_id}/transcode", get(live_conversion))
        .route("/api/download/{file_id}/info", get(download_info))
        .route("/api/download/{file_id}", get(download))
}

/// A file id, or an item id resolving to its newest available file.
fn get_file(conn: &Connection, id: i64) -> Option<Row> {
    db::one(conn, "SELECT * FROM media_files WHERE id = ?", [id])
        .or_else(|| db::one(conn, "SELECT * FROM media_files WHERE item_id = ? AND unavailable = 0 ORDER BY id DESC LIMIT 1", [id]))
        .or_else(|| episodes::file_for_episode(conn, id))
}

fn openable(id: i64) -> Option<Row> {
    let conn = db::conn();
    let row = get_file(&conn, id)?;
    if PathBuf::from(row.str("path").unwrap_or_default()).is_file() {
        return Some(row);
    }
    db::exec(&conn, "UPDATE media_files SET unavailable = 1 WHERE id = ?", [row.id()]);
    None
}

/// Probe on demand when a file was never analyzed.
async fn ensure_probed(row: Row) -> Row {
    if row.str("video_codec").is_some() {
        return row;
    }
    let path = PathBuf::from(row.str("path").unwrap_or_default());
    if !path.is_file() {
        return row;
    }
    if let Ok(facts) = crate::media::probe(&path, std::time::Duration::from_secs(20)).await {
        scan::store_probe(row.id(), &facts);
        let conn = db::conn();
        return get_file(&conn, row.id()).unwrap_or(row);
    }
    row
}

fn watch_for(conn: &Connection, item_id: Option<i64>, user_id: i64) -> Value {
    let Some(id) = item_id else { return Value::Null };
    db::one(conn, "SELECT position_seconds, duration_seconds, played FROM watch_state WHERE item_id = ? AND user_id = ? LIMIT 1", (id, user_id))
        .map(|w| json!({ "position": w.f64("position_seconds").unwrap_or(0.0), "duration": w.f64("duration_seconds"), "played": w.truthy("played") }))
        .unwrap_or(Value::Null)
}

fn episode_subtitle(name: &str, season: i64, episode: i64) -> String {
    let code = format!("S{season:02}E{episode:02}");
    if name.is_empty() || name == code { code } else { format!("{code} · {name}") }
}

fn item_poster(conn: &Connection, item_id: i64, parent: Option<i64>) -> Option<String> {
    for id in [Some(item_id), parent].into_iter().flatten() {
        if let Some(a) = db::one(conn, "SELECT id, kind FROM artwork WHERE item_id = ? AND kind IN ('thumb','poster','backdrop') ORDER BY CASE kind WHEN 'thumb' THEN 0 WHEN 'poster' THEN 1 ELSE 2 END LIMIT 1", [id]) {
            return Some(format!("/api/images/{}", a.id()));
        }
    }
    None
}

/// Title, episode and next-episode context for the player.
fn item_context(conn: &Connection, row: &Row) -> Value {
    let duration = row.f64("duration");
    let empty = json!({ "title": "", "subtitle": null, "seasonNumber": null, "episodeNumber": null, "duration": duration, "nextFileId": null, "next": null, "parentItemId": null, "parentPublicId": null });
    let Some(item_id) = row.i64("item_id") else { return empty };
    let Some(item) = db::one(conn, "SELECT id, name, kind, parent_id, public_id, season_number, episode_number FROM items WHERE id = ?", [item_id]) else { return empty };
    let name = item.str("name").unwrap_or_default();
    let Some(parent_id) = item.i64("parent_id").filter(|_| item.str("kind").as_deref() == Some("episode")) else {
        let mut v = empty;
        v["title"] = json!(name);
        v["parentItemId"] = json!(item_id);
        v["parentPublicId"] = json!(item.str("public_id"));
        return v;
    };
    let parent = db::one(conn, "SELECT name, public_id FROM items WHERE id = ?", [parent_id]);
    let (season, episode) = (item.i64("season_number").unwrap_or(0), item.i64("episode_number").unwrap_or(0));
    let mut siblings = db::all(
        conn,
        "SELECT e.id AS item_id, e.name, e.season_number, e.episode_number,
           (SELECT f.id FROM media_files f WHERE f.item_id = e.id AND f.unavailable = 0 ORDER BY f.id DESC LIMIT 1) AS file_id
         FROM items e WHERE e.parent_id = ? AND e.kind = 'episode' ORDER BY e.season_number, e.episode_number",
        [parent_id],
    );
    for s in siblings.iter_mut() {
        if s.i64("file_id").is_none() {
            if let Some(f) = episodes::file_for_episode(conn, s.i64("item_id").unwrap_or(0)) {
                s.insert("file_id".into(), json!(f.id()));
            }
        }
    }
    let title = parent.as_ref().and_then(|p| p.str("name")).unwrap_or_else(|| name.clone());
    let index = siblings.iter().position(|s| s.i64("item_id") == Some(item_id));
    let next = index.and_then(|i| siblings[i + 1..].iter().find(|s| s.i64("file_id").is_some())).map(|n| {
        let nid = n.i64("item_id").unwrap_or(0);
        json!({
            "fileId": n.i64("file_id"), "itemId": nid, "title": title,
            "subtitle": episode_subtitle(&n.str("name").unwrap_or_else(|| "Next episode".into()), n.i64("season_number").unwrap_or(0), n.i64("episode_number").unwrap_or(0)),
            "poster": item_poster(conn, nid, Some(parent_id)),
            "seasonNumber": n.i64("season_number"), "episodeNumber": n.i64("episode_number"),
        })
    });
    json!({
        "title": title, "subtitle": episode_subtitle(&name, season, episode), "seasonNumber": season, "episodeNumber": episode,
        "duration": duration, "nextFileId": next.as_ref().map(|n| n["fileId"].clone()), "next": next,
        "parentItemId": parent_id, "parentPublicId": parent.and_then(|p| p.str("public_id")),
    })
}

fn chapters(row: &Row) -> Vec<Value> {
    let parsed: Vec<Value> = row.str("chapters_json").and_then(|c| serde_json::from_str(&c).ok()).unwrap_or_default();
    let mut out: Vec<Value> = parsed
        .iter()
        .enumerate()
        .filter_map(|(i, c)| {
            let start = c["start"].as_f64().filter(|s| *s >= 0.0)?;
            Some(json!({ "start": start, "end": c["end"].as_f64().unwrap_or(start), "label": c["label"].as_str().map(String::from).unwrap_or_else(|| format!("Chapter {}", i + 1)) }))
        })
        .collect();
    out.sort_by(|a, b| a["start"].as_f64().partial_cmp(&b["start"].as_f64()).unwrap_or(std::cmp::Ordering::Equal));
    out
}

#[derive(Deserialize)]
struct PlayQuery {
    caps: Option<String>,
    audio: Option<i64>,
    native: Option<String>,
    quality: Option<String>,
}

async fn play(ctx: Ctx, Path(file_id): Path<i64>, Query(q): Query<PlayQuery>) -> Response {
    let row = {
        let conn = db::conn();
        get_file(&conn, file_id)
    };
    let Some(row) = row else { return api_error("Not found", 404) };
    let row = ensure_probed(row).await;
    let native = matches!(q.native.as_deref(), Some("1") | Some("true"));
    let cfg = config::get();
    let audio: Vec<Value> = row.str("audio_json").and_then(|a| serde_json::from_str(&a).ok()).unwrap_or_default();
    let selected = q.audio.filter(|a| *a >= 0 && (*a as usize) < audio.len()).unwrap_or(0);
    let caps = playback::parse_caps(q.caps.as_deref());
    let (mut path, mut reason) = {
        let (p, r) = playback::classify(&row, caps.as_ref());
        (p.to_string(), r)
    };
    let original_direct = path == "direct";
    // A lower quality is always a live, scaled conversion of the original.
    let tier = quality::parse(&row, q.quality.as_deref()).ok().flatten();
    let prepared_primary = if native { None } else { optimize::usable_path(&row) };
    let prepared = match selected {
        0 => prepared_primary.clone(),
        n if !native => optimize::usable_variant(&row, n),
        _ => None,
    };
    if prepared.is_some() {
        path = "direct".into();
        reason = "Prepared for instant playback and seeking".into();
    }
    if native {
        path = "direct".into();
        reason = "Playing the original file in the native player".into();
    } else if let Some((height, _)) = tier {
        path = "transcode".into();
        reason = format!("Converting to {height}p while you watch");
    } else if prepared.is_none() && !cfg.prepare_before_playing && (selected > 0 || matches!(path.as_str(), "remux" | "transcode")) {
        match conversion_plan(&row, selected) {
            Ok(plan) => {
                path = plan.mode.into();
                reason = if plan.mode == "remux" { "Repacking for browser playback" } else { "Converting while you watch" }.into();
            }
            Err(error) => {
                path = "unsupported".into();
                reason = error;
            }
        }
    } else if prepared.is_none() && selected > 0 {
        optimize::enqueue_variant(row.id(), selected);
        let label = audio.get(selected as usize).and_then(|t| t["language"].as_str()).filter(|l| !l.is_empty()).unwrap_or("selected").to_uppercase();
        path = "unsupported".into();
        reason = format!("Preparing the {label} audio track.");
    } else if prepared.is_none() && (path == "remux" || path == "transcode") {
        optimize::enqueue(row.id());
        let state = {
            let conn = db::conn();
            get_file(&conn, row.id()).and_then(|r| r.str("optimized_status"))
        };
        path = "unsupported".into();
        reason = if matches!(state.as_deref(), Some("running") | Some("queued")) {
            "Flux is preparing this file so it plays smoothly in your browser. This is a one-time step.".into()
        } else {
            "This file must finish preparation before playback.".into()
        };
    }
    let user = ctx.user();
    let tracks_state: Vec<Value> = audio
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let mut t = t.clone();
            t["index"] = json!(i);
            t["prepared"] = json!(native || !cfg.prepare_before_playing || if i == 0 { prepared_primary.is_some() || original_direct } else { optimize::usable_variant(&row, i as i64).is_some() });
            t
        })
        .collect();
    let conn = db::conn();
    let item_id = row.i64("item_id");
    let watch = watch_for(&conn, item_id, user.as_ref().map(|u| u.id).unwrap_or(0));
    let context = item_context(&conn, &row);
    let versions: Vec<Value> = item_id
        .map(|id| db::all(&conn, "SELECT id, width, height, video_codec, hdr, size FROM media_files WHERE item_id = ? AND unavailable = 0 ORDER BY height DESC, size DESC, id DESC", [id]))
        .unwrap_or_default()
        .iter()
        .filter(|v| user.is_none() || access::can_access_file(&conn, user.as_ref(), v.id()))
        .map(|v| {
            let height = v.i64("height");
            let codec = v.str("video_codec");
            let hdr = v.str("hdr");
            let resolution = match height {
                None => "Unknown resolution".to_string(),
                Some(h) if h >= 2160 => "4K".into(),
                Some(h) => format!("{h}p"),
            };
            let label = [Some(resolution), hdr.clone(), codec.as_ref().map(|c| c.to_uppercase())].into_iter().flatten().collect::<Vec<_>>().join(" · ");
            json!({ "fileId": v.id(), "height": height, "codec": codec, "hdr": hdr, "size": v.i64("size").unwrap_or(0), "label": label })
        })
        .collect();
    drop(conn);
    sessions::begin(&ctx, Some(row.id()), item_id, watch["position"].as_f64().unwrap_or(0.0), context["duration"].as_f64());
    let fresh = { let conn = db::conn(); get_file(&conn, row.id()) }.unwrap_or_else(|| row.clone());
    // Queue scrub previews now so clients polling play data pick them up
    // within the session instead of on the next visit.
    trickplay::enqueue(&fresh, false);
    let optimization = if !native && selected > 0 { optimize::variant_view(&fresh, selected) } else { optimize::view(&fresh) };
    if !native && tier.is_none() && cfg.prepare_before_playing && path == "unsupported" && optimization["status"] == "done"
        && (if selected > 0 { optimize::usable_variant(&fresh, selected) } else { optimize::usable_path(&fresh) }).is_some()
    {
        path = "direct".into();
        reason = "Prepared for instant playback and seeking".into();
    }
    let mut out = json!({
        "path": path, "reason": reason, "fileId": row.id(), "itemId": item_id, "directPlayOnly": !native && tier.is_none() && cfg.prepare_before_playing,
        "audioTracks": tracks_state, "selectedAudioIndex": selected, "versions": versions,
        "title": context["title"], "subtitle": context["subtitle"], "seasonNumber": context["seasonNumber"], "episodeNumber": context["episodeNumber"],
        "duration": context["duration"], "nextFileId": context["nextFileId"], "next": context["next"],
        "parentItemId": context["parentItemId"], "parentPublicId": context["parentPublicId"],
        "watch": watch, "tracks": crate::subtitles::tracks(&row), "chapters": chapters(&row),
        "trickplay": trickplay::view(&fresh),
        "optimization": optimization,
        "qualities": quality::options(&row),
        "selectedQuality": tier.map(|(h, _)| h.to_string()).unwrap_or_else(|| "original".into()),
    });
    if native {
        out["native"] = json!({ "streamUrl": format!("/api/stream/{}/original", row.id()), "preferredAudioLanguage": cfg.preferred_audio_language });
    }
    ok(out)
}

#[derive(Deserialize)]
struct CapsQuery {
    caps: Option<String>,
}

async fn playability(ctx: Ctx, Path(file_id): Path<i64>, Query(q): Query<CapsQuery>) -> Response {
    let row = {
        let conn = db::conn();
        get_file(&conn, file_id)
    };
    let Some(row) = row else { return api_error("Not found", 404) };
    let row = ensure_probed(row).await;
    let (mut path, mut reason) = {
        let (p, r) = playback::classify(&row, playback::parse_caps(q.caps.as_deref()).as_ref());
        (p.to_string(), r)
    };
    if optimize::usable_path(&row).is_some() {
        path = "direct".into();
        reason = "Prepared for playback".into();
    } else if config::get().prepare_before_playing && matches!(path.as_str(), "remux" | "transcode") {
        path = "unsupported".into();
        reason = "Flux will prepare this file when playback is requested.".into();
    }
    let user_id = ctx.user().map(|user| user.id).unwrap_or(0);
    let watch = watch_for(&db::conn(), row.i64("item_id"), user_id);
    ok(json!({
        "path": path, "reason": reason, "fileId": row.id(), "itemId": row.i64("item_id"),
        "watch": watch, "trickplay": trickplay::view(&row),
    }))
}

async fn skip_markers(Path(id): Path<i64>) -> Response {
    let enabled = config::get().skip_segments_enabled;
    let mut segments = [None; 3];
    if enabled {
        let row = get_file(&db::conn(), id);
        if let Some(row) = row
            && let Some(item_id) = row.i64("item_id")
        {
            segments = skip_segments::get(item_id, row.f64("duration")).await;
        }
    }
    let [intro, recap, outro] = segments;
    ok(json!({ "enabled": enabled, "intro": intro, "recap": recap, "outro": outro }))
}

async fn trickplay_track(Path(id): Path<i64>) -> Response {
    let row = get_file(&db::conn(), id);
    let track = match row {
        Some(row) => trickplay::track(&row).await,
        None => "WEBVTT\n\n".into(),
    };
    ([(header::CONTENT_TYPE, "text/vtt; charset=utf-8"), (header::CACHE_CONTROL, "no-cache")], track).into_response()
}

async fn trickplay_sprite(Path((id, filename)): Path<(i64, String)>) -> Response {
    if !trickplay::valid_filename(&filename) {
        return api_error("Bad frame", 400);
    }
    let Some(row) = get_file(&db::conn(), id) else { return api_error("Not found", 404) };
    let Some(bytes) = trickplay::sprite(&row, &filename).await else { return api_error("Not found", 404) };
    ([(header::CONTENT_TYPE, "image/jpeg"), (header::CACHE_CONTROL, "public, max-age=31536000, immutable")], bytes).into_response()
}

/// Parse a single `bytes=` range against `size`; `Err` means 416.
fn parse_range(header: &str, size: u64) -> Result<(u64, u64), ()> {
    let spec = header.strip_prefix("bytes=").ok_or(())?;
    let (a, b) = spec.split_once('-').ok_or(())?;
    if a.is_empty() && b.is_empty() || spec.contains(',') {
        return Err(());
    }
    let (start, end) = if a.is_empty() {
        let suffix: u64 = b.parse().map_err(|_| ())?;
        if suffix == 0 || size == 0 {
            return Err(());
        }
        (size.saturating_sub(suffix), size - 1)
    } else {
        let start: u64 = a.parse().map_err(|_| ())?;
        let end = if b.is_empty() { size.saturating_sub(1) } else { b.parse::<u64>().map_err(|_| ())?.min(size.saturating_sub(1)) };
        (start, end)
    };
    if start > end || start >= size {
        return Err(());
    }
    Ok((start, end))
}

/// Serve a file with HTTP Range support, streaming from disk.
pub async fn range_response(method: &Method, headers: &HeaderMap, path: &FsPath, mime: &str, source: &str, ignore_range: bool) -> Response {
    let Ok(mut file) = tokio::fs::File::open(path).await else { return api_error("File unavailable", 404) };
    let size = file.metadata().await.map(|m| m.len()).unwrap_or(0);
    let range = if ignore_range { None } else { headers.get(header::RANGE).and_then(|v| v.to_str().ok()) };
    let mut builder = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header("x-flux-source", source);
    let (status, start, len) = match range {
        None => (StatusCode::OK, 0, size),
        Some(r) => match parse_range(r, size) {
            Ok((s, e)) => {
                builder = builder.header(header::CONTENT_RANGE, format!("bytes {s}-{e}/{size}")).header(header::CACHE_CONTROL, "no-store");
                (StatusCode::PARTIAL_CONTENT, s, e - s + 1)
            }
            Err(()) => {
                return Response::builder()
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                    .body(Body::empty())
                    .unwrap();
            }
        },
    };
    builder = builder.status(status).header(header::CONTENT_LENGTH, len);
    if method == Method::HEAD {
        return builder.body(Body::empty()).unwrap();
    }
    if start > 0 && file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
        return api_error("File unavailable", 404);
    }
    let body = Body::from_stream(ReaderStream::with_capacity(file.take(len), 256 * 1024));
    builder.body(body).unwrap()
}

#[derive(Deserialize)]
struct StreamQuery {
    audio: Option<i64>,
}

fn conversion_plan(row: &Row, audio_index: i64) -> Result<optimize::Plan, String> {
    let primary = optimize::decide(row)?;
    Ok(if audio_index > 0 { optimize::variant_plan(row, audio_index) } else { primary })
}

#[derive(Deserialize)]
struct LiveQuery {
    start: Option<f64>,
    audio: Option<i64>,
    quality: Option<String>,
}

async fn live_conversion(ctx: Ctx, Path(file_id): Path<i64>, Query(q): Query<LiveQuery>) -> Response {
    let start = q.start.unwrap_or_default();
    let audio = q.audio.unwrap_or_default();
    if !start.is_finite() || start < 0.0 || audio < 0 {
        return api_error("Invalid playback position or audio track.", 422);
    }
    let Some(row) = openable(file_id) else { return api_error("File unavailable", 404) };
    let row = ensure_probed(row).await;
    if audio > 0 && !row.str("audio_json")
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
        .header("x-flux-source", plan.as_ref().map_or("transcode", |p| p.mode));
    if ctx.method == Method::HEAD {
        return response.body(Body::empty()).unwrap();
    }
    let Some(ffmpeg) = media::ffmpeg() else { return api_error("FFmpeg is unavailable.", 503) };
    // Re-encoding video is the expensive part: cap how many run at once.
    // Remuxes and audio-only conversions copy the video and stay unlimited.
    let mut slot = if encodes_video {
        match quality::acquire().await {
            Some(slot) => Some(slot),
            None => {
                logger::write("warn", "playback", "live conversion refused: encoder slots busy", Some(json!({ "fileId": row.id(), "slots": quality::max_live() })));
                let mut busy = api_error("The server is busy converting other streams. Try Original quality, or try again in a moment.", 503);
                busy.headers_mut().insert(header::RETRY_AFTER, HeaderValue::from_static("5"));
                return busy;
            }
        }
    } else {
        None
    };
    let source = PathBuf::from(row.str("path").unwrap_or_default());
    let start = row.f64("duration").filter(|d| *d > 0.0)
        .map_or(start, |d| start.min((d - 0.25).max(0.0)));
    let preferred = if encodes_video { Encoder::current() } else { Encoder::current().software() };
    let attempts = if preferred.hardware.is_some() { 2 } else { 1 };
    for (attempt, encoder) in [preferred, preferred.software()].into_iter().take(attempts).enumerate() {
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
            (Some(tier), _) => quality::encode_args(&row, tier, audio_index, encoder, quality::live_threads()),
            (None, Some(plan)) => optimize::encode_args(plan, audio_index, encoder),
            (None, None) => unreachable!("a plan exists whenever no tier was chosen"),
        };
        // A chapter track never gets samples mid-stream, so with delay_moov
        // FFmpeg would hold the first fragment forever. The API serves chapters.
        command.arg("-i").arg(&source)
            .args(args)
            .args(["-map_chapters", "-1"])
            .args(["-movflags", "+delay_moov+frag_keyframe+default_base_moof",
                "-frag_duration", "1000000", "-f", "mp4", "pipe:1"])
            .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
        let Ok(mut child) = command.spawn() else { break };
        let mut chunks = ReaderStream::new(child.stdout.take().expect("piped FFmpeg output"));
        // Wait for FFmpeg to write the first fragment so startup failures can
        // fall back to software before sending any data to the player.
        if let Ok(Some(Ok(first))) = tokio::time::timeout(Duration::from_secs(15), chunks.next()).await {
            // The encoder slot lives as long as the response body: it is
            // released when the stream finishes or the viewer disconnects.
            let slot = slot.take();
            let rest = body_stream::try_unfold((chunks, child, slot), |(mut chunks, mut child, slot)| async move {
                if let Some(chunk) = chunks.next().await {
                    return chunk.map(|bytes| Some((bytes, (chunks, child, slot))));
                }
                drop(slot);
                if !child.wait().await?.success() {
                    return Err(std::io::Error::other("FFmpeg conversion ended early"));
                }
                Ok(None)
            });
            let body = Body::from_stream(body_stream::once(async { Ok::<Bytes, std::io::Error>(first) }).chain(rest));
            return response.body(body).unwrap();
        }
    }
    logger::write("warn", "playback", "live conversion failed to start", Some(json!({ "fileId": row.id(), "audioIndex": audio, "quality": tier.map(|t| t.0) })));
    api_error("Could not start live conversion.", 500)
}

async fn stream(ctx: Ctx, Path(file_id): Path<i64>, Query(q): Query<StreamQuery>) -> Response {
    let Some(row) = openable(file_id) else { return api_error("File unavailable", 404) };
    if let Some(index) = q.audio.filter(|a| *a > 0) {
        return match optimize::usable_variant(&row, index) {
            Some(p) => range_response(&ctx.method, &ctx.headers, &p, "video/mp4", "audio-variant", false).await,
            None => api_error("This audio track is still being prepared.", 409),
        };
    }
    let prepared = optimize::usable_path(&row);
    if prepared.is_none() && !playback::is_streamable_container(row.str("container").as_deref()) {
        return api_error("This file must finish preparation before playback.", 409);
    }
    let mime = if prepared.is_some() || row.str("container").map(|c| c.to_lowercase()).as_deref() != Some("webm") { "video/mp4" } else { "video/webm" };
    let (path, source) = match prepared {
        Some(p) => (p, "optimized"),
        None => (PathBuf::from(row.str("path").unwrap_or_default()), "original"),
    };
    range_response(&ctx.method, &ctx.headers, &path, mime, source, false).await
}

async fn original(ctx: Ctx, Path(file_id): Path<i64>) -> Response {
    let Some(row) = openable(file_id) else { return api_error("File unavailable", 404) };
    let path = PathBuf::from(row.str("path").unwrap_or_default());
    range_response(&ctx.method, &ctx.headers, &path, playback::mime_for_container(row.str("container").as_deref()), "original", false).await
}

async fn download_info(Path(file_id): Path<i64>) -> Response {
    let Some(row) = openable(file_id) else { return api_error("File unavailable", 404) };
    let path = PathBuf::from(row.str("path").unwrap_or_default());
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    ok(json!({ "fileId": row.id(), "filename": name, "size": row.i64("size"), "container": row.str("container") }))
}

async fn download(ctx: Ctx, Path(file_id): Path<i64>) -> Response {
    let Some(row) = openable(file_id) else { return api_error("File unavailable", 404) };
    let path = PathBuf::from(row.str("path").unwrap_or_default());
    let name: String = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "video".into());
    let ascii: String = name.chars().map(|c| if c.is_ascii() && c != '"' && c != '\\' { c } else { '_' }).collect();
    // A stale If-Range validator restarts from byte zero instead of resuming.
    let ignore = ctx.header("if-range").is_some();
    let mut resp = range_response(&ctx.method, &ctx.headers, &path, playback::mime_for_container(row.str("container").as_deref()), "original", ignore).await;
    if let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{ascii}\"")) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, v);
    }
    resp.into_response()
}

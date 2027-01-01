//! The play manifest (how a browser or native player should play a file),
//! the lighter playability check, skip markers and trickplay assets.

use axum::extract::{Path, Query};
use axum::http::header;
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::{Value, json};

use super::context::{chapters, item_context, watch_for};
use super::{conversion_plan, ensure_probed, get_file};
use crate::db::{self, RowExt};
use crate::http::{Ctx, api_error, ok};
use crate::{access, config, optimize, playback, quality, sessions, skip_segments, trickplay};

#[derive(Deserialize)]
pub(super) struct PlayQuery {
    caps: Option<String>,
    audio: Option<i64>,
    native: Option<String>,
    quality: Option<String>,
}

pub(super) async fn play(
    ctx: Ctx,
    Path(file_id): Path<i64>,
    Query(q): Query<PlayQuery>,
) -> Response {
    let row = {
        let conn = db::read();
        get_file(&conn, file_id)
    };
    let Some(row) = row else {
        return api_error("Not found", 404);
    };
    let row = ensure_probed(row).await;
    let native = matches!(q.native.as_deref(), Some("1") | Some("true"));
    let cfg = config::get();
    let audio: Vec<Value> = row
        .str("audio_json")
        .and_then(|a| serde_json::from_str(&a).ok())
        .unwrap_or_default();
    let selected = q
        .audio
        .filter(|a| *a >= 0 && (*a as usize) < audio.len())
        .unwrap_or(0);
    let caps = playback::parse_caps(q.caps.as_deref());
    let (mut path, mut reason) = {
        let (p, r) = playback::classify(&row, caps.as_ref());
        (p.to_string(), r)
    };
    let original_direct = path == "direct";
    // A lower quality is always a live, scaled conversion of the original.
    let tier = quality::parse(&row, q.quality.as_deref()).ok().flatten();
    let prepared_primary = if native {
        None
    } else {
        optimize::usable_path(&row)
    };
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
    } else if prepared.is_none()
        && !cfg.prepare_before_playing
        && (selected > 0 || matches!(path.as_str(), "remux" | "transcode"))
    {
        match conversion_plan(&row, selected) {
            Ok(plan) => {
                path = plan.mode.into();
                reason = if plan.mode == "remux" {
                    "Repacking for browser playback"
                } else {
                    "Converting while you watch"
                }
                .into();
            }
            Err(error) => {
                path = "unsupported".into();
                reason = error;
            }
        }
    } else if prepared.is_none() && selected > 0 {
        optimize::enqueue_variant(row.id(), selected);
        let label = audio
            .get(selected as usize)
            .and_then(|t| t["language"].as_str())
            .filter(|l| !l.is_empty())
            .unwrap_or("selected")
            .to_uppercase();
        path = "unsupported".into();
        reason = format!("Preparing the {label} audio track.");
    } else if prepared.is_none() && (path == "remux" || path == "transcode") {
        optimize::enqueue(row.id());
        let state = {
            let conn = db::read();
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
            t["prepared"] = json!(
                native
                    || !cfg.prepare_before_playing
                    || if i == 0 {
                        prepared_primary.is_some() || original_direct
                    } else {
                        optimize::usable_variant(&row, i as i64).is_some()
                    }
            );
            t
        })
        .collect();
    let conn = db::read();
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
    if !native && path == "transcode" {
        super::live::warm(
            &row,
            tier,
            selected,
            watch["position"]
                .as_f64()
                .filter(|_| watch["played"] != true)
                .unwrap_or(0.0),
        );
    }
    sessions::begin(
        &ctx,
        Some(row.id()),
        item_id,
        watch["position"].as_f64().unwrap_or(0.0),
        context["duration"].as_f64(),
    );
    let fresh = {
        let conn = db::read();
        get_file(&conn, row.id())
    }
    .unwrap_or_else(|| row.clone());
    // Queue scrub previews now so clients polling play data pick them up
    // within the session instead of on the next visit.
    trickplay::enqueue(&fresh, false);
    let optimization = if !native && selected > 0 {
        optimize::variant_view(&fresh, selected)
    } else {
        optimize::view(&fresh)
    };
    if !native
        && tier.is_none()
        && cfg.prepare_before_playing
        && path == "unsupported"
        && optimization["status"] == "done"
        && (if selected > 0 {
            optimize::usable_variant(&fresh, selected)
        } else {
            optimize::usable_path(&fresh)
        })
        .is_some()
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
pub(super) struct CapsQuery {
    caps: Option<String>,
}

pub(super) async fn playability(
    ctx: Ctx,
    Path(file_id): Path<i64>,
    Query(q): Query<CapsQuery>,
) -> Response {
    let row = {
        let conn = db::read();
        get_file(&conn, file_id)
    };
    let Some(row) = row else {
        return api_error("Not found", 404);
    };
    let row = ensure_probed(row).await;
    let (mut path, mut reason) = {
        let (p, r) = playback::classify(&row, playback::parse_caps(q.caps.as_deref()).as_ref());
        (p.to_string(), r)
    };
    if optimize::usable_path(&row).is_some() {
        path = "direct".into();
        reason = "Prepared for playback".into();
    } else if config::get().prepare_before_playing && matches!(path.as_str(), "remux" | "transcode")
    {
        path = "unsupported".into();
        reason = "Flux will prepare this file when playback is requested.".into();
    }
    let user_id = ctx.user().map(|user| user.id).unwrap_or(0);
    let watch = watch_for(&db::read(), row.i64("item_id"), user_id);
    ok(json!({
        "path": path, "reason": reason, "fileId": row.id(), "itemId": row.i64("item_id"),
        "watch": watch, "trickplay": trickplay::view(&row),
    }))
}

pub(super) async fn skip_markers(ctx: Ctx, Path(id): Path<i64>) -> Response {
    let enabled = config::get().skip_segments_enabled;
    let mut segments = [None; 3];
    let mut series_key = None;
    let mut behavior = json!({
        "intro": flux_media_core::markers::SkipBehaviorState::default(),
        "recap": flux_media_core::markers::SkipBehaviorState::default(),
    });
    let item_info = {
        let conn = db::read();
        let row = get_file(&conn, id);
        if let Some(row) = row
            && let Some(item_id) = row.i64("item_id")
        {
            series_key = skip_segments::series_key_for_item(&conn, item_id);
            if let Some(user) = ctx.user()
                && let Some(ref key) = series_key
            {
                behavior = skip_segments::read_behavior(&conn, user.id, key);
            }
            Some((item_id, row.f64("duration")))
        } else {
            None
        }
    };
    if enabled && let Some((item_id, duration)) = item_info {
        segments = skip_segments::get(item_id, duration).await;
    }
    let [intro, recap, outro] = segments;
    ok(json!({
        "enabled": enabled,
        "intro": intro,
        "recap": recap,
        "outro": outro,
        "seriesKey": series_key,
        "behavior": behavior,
    }))
}

#[derive(Deserialize)]
pub(super) struct SkipBehaviorBody {
    kind: String,
    action: flux_media_core::markers::SkipBehaviorAction,
}

pub(super) async fn report_skip_behavior(
    ctx: Ctx,
    Path(id): Path<i64>,
    axum::Json(body): axum::Json<SkipBehaviorBody>,
) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    if !matches!(body.kind.as_str(), "intro" | "recap") {
        return api_error("kind must be intro or recap", 422);
    }
    let conn = db::conn();
    let Some(row) = get_file(&conn, id) else {
        return api_error("Not found", 404);
    };
    let Some(item_id) = row.i64("item_id") else {
        return api_error("Not found", 404);
    };
    let Some(series_key) = skip_segments::series_key_for_item(&conn, item_id) else {
        return api_error("Not found", 404);
    };
    match skip_segments::record_behavior(&conn, user.id, &series_key, &body.kind, body.action) {
        Ok(state) => ok(json!({
            "seriesKey": series_key,
            "kind": body.kind,
            "skipCount": state.skip_count,
            "watchCount": state.watch_count,
            "autoSkip": state.auto_skip,
        })),
        Err(error) => api_error(&error.to_string(), 422),
    }
}

pub(super) async fn trickplay_track(Path(id): Path<i64>) -> Response {
    let row = get_file(&db::read(), id);
    let track = match row {
        Some(row) => trickplay::track(&row).await,
        None => "WEBVTT\n\n".into(),
    };
    (
        [
            (header::CONTENT_TYPE, "text/vtt; charset=utf-8"),
            (header::CACHE_CONTROL, "no-cache"),
        ],
        track,
    )
        .into_response()
}

pub(super) async fn trickplay_sprite(Path((id, filename)): Path<(i64, String)>) -> Response {
    if !trickplay::valid_filename(&filename) {
        return api_error("Bad frame", 400);
    }
    let Some(row) = get_file(&db::read(), id) else {
        return api_error("Not found", 404);
    };
    let Some(bytes) = trickplay::sprite(&row, &filename).await else {
        return api_error("Not found", 404);
    };
    (
        [
            (header::CONTENT_TYPE, "image/jpeg"),
            (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
        ],
        bytes,
    )
        .into_response()
}

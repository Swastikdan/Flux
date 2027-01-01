//! Item cards: the JSON shape every catalog list shares.

use std::collections::{HashMap, HashSet};

use rusqlite::Connection;
use serde_json::{Value, json};

use super::placeholders;
use crate::accounts::User;
use crate::db::{self, Row, RowExt};
use crate::{access, episodes, optimize, playback};

fn artwork_url(id: i64, kind: &str) -> String {
    if kind == "logo" {
        format!("/api/images/{id}?w=1600")
    } else {
        format!("/api/images/{id}")
    }
}

/// Decorate item rows with artwork, metadata, files, flags and watch state.
pub fn attach_art(conn: &Connection, rows: Vec<Row>, user: Option<&User>) -> Vec<Value> {
    let rows = access::filter_accessible_items(conn, user, rows);
    if rows.is_empty() {
        return vec![];
    }
    let user_id = user.map(|u| u.id).unwrap_or(0);
    let ids: Vec<i64> = rows.iter().map(|r| r.id()).collect();
    let ph = placeholders(ids.len());
    let p = || rusqlite::params_from_iter(ids.iter());

    let mut art: HashMap<i64, HashMap<String, String>> = HashMap::new();
    for a in db::all(
        conn,
        &format!(
            "SELECT id, item_id, kind FROM artwork WHERE item_id IN ({ph}) AND kind IN ('poster','backdrop','thumb','logo')"
        ),
        p(),
    ) {
        let kind = a.str("kind").unwrap_or_default();
        art.entry(a.i64("item_id").unwrap_or(0))
            .or_default()
            .insert(kind.clone(), artwork_url(a.id(), &kind));
    }
    let meta: HashMap<i64, Row> = db::all(conn, &format!("SELECT item_id, rating, runtime, overview, genres, certification FROM item_metadata WHERE item_id IN ({ph})"), p())
        .into_iter()
        .map(|m| (m.i64("item_id").unwrap_or(0), m))
        .collect();
    let watch: HashMap<i64, Row> = db::all(conn, &format!("SELECT item_id, position_seconds, duration_seconds, played FROM watch_state WHERE user_id = {user_id} AND item_id IN ({ph})"), p())
        .into_iter()
        .map(|w| (w.i64("item_id").unwrap_or(0), w))
        .collect();
    let flags: HashMap<i64, Row> = if user_id > 0 {
        db::all(conn, &format!("SELECT item_id, watchlist, favorite, hidden, rating FROM user_item_flags WHERE user_id = {user_id} AND item_id IN ({ph})"), p())
            .into_iter()
            .map(|f| (f.i64("item_id").unwrap_or(0), f))
            .collect()
    } else {
        HashMap::new()
    };
    let libraries: HashMap<_, _> = db::all(conn, "SELECT id, name, settings FROM libraries", [])
        .into_iter()
        .map(|l| {
            (
                l.id(),
                (
                    l.str("name").unwrap_or_default(),
                    crate::library_settings::LibrarySettings::parse(l.str("settings")),
                ),
            )
        })
        .collect();
    let mut files: HashMap<i64, i64> = HashMap::new();
    let mut first_part = HashMap::new();
    for f in db::all(
        conn,
        &format!(
            "SELECT id, item_id, library_id, path FROM media_files WHERE item_id IN ({ph}) AND unavailable = 0 ORDER BY id DESC"
        ),
        p(),
    ) {
        if user.is_some() && !access::can_access_file(conn, user, f.id()) {
            continue;
        }
        let item = f.i64("item_id").unwrap_or(0);
        files.entry(item).or_insert(f.id());
        if libraries
            .get(&f.i64("library_id").unwrap_or(0))
            .is_some_and(|(_, s)| s.multi_part)
            && let Some(path) = f.str("path")
            && let Some((_, number)) = crate::parse::movie_part(std::path::Path::new(&path))
            && number < *first_part.entry(item).or_insert(u32::MAX)
        {
            first_part.insert(item, number);
            files.insert(item, f.id());
        }
    }
    let parent_ids: Vec<i64> = rows
        .iter()
        .filter_map(|r| r.i64("parent_id"))
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let parents: HashMap<i64, Row> = if parent_ids.is_empty() {
        HashMap::new()
    } else {
        db::all(
            conn,
            &format!(
                "SELECT id, name, public_id FROM items WHERE id IN ({})",
                placeholders(parent_ids.len())
            ),
            rusqlite::params_from_iter(parent_ids.iter()),
        )
        .into_iter()
        .map(|r| (r.id(), r))
        .collect()
    };

    rows.iter()
        .map(|row| {
            let id = row.id();
            let kind = row.str("kind").unwrap_or_default();
            let library = row.i64("library_id").and_then(|id| libraries.get(&id));
            let folder = library.map(|(name, settings)| {
                if !settings.merge_folders && let Some(path) = row.str("root_path")
                    && let Some(leaf) = std::path::Path::new(&path).file_name() {
                    return format!("{name} / {}", leaf.to_string_lossy());
                }
                name.clone()
            });
            if !files.contains_key(&id) && kind == "episode" {
                if let Some(f) = episodes::file_for_episode(conn, id) {
                    if user.is_none() || access::can_access_file(conn, user, f.id()) {
                        files.insert(id, f.id());
                    }
                }
            }
            let w = watch.get(&id);
            let position = w.and_then(|w| w.f64("position_seconds")).unwrap_or(0.0);
            let duration = w.and_then(|w| w.f64("duration_seconds"));
            let played = w.is_some_and(|w| w.truthy("played"));
            let m = art.get(&id);
            let get = |k: &str| m.and_then(|m| m.get(k)).cloned();
            let md = meta.get(&id);
            let flag = flags.get(&id);
            let parent = row.i64("parent_id").and_then(|p| parents.get(&p));
            let watch_view = if played || position > 0.0 {
                let percent = match duration {
                    Some(d) if position > 0.0 && d > 0.0 => ((position / d * 100.0).round()).min(100.0),
                    _ if played => 100.0,
                    _ => 0.0,
                };
                json!({ "position": position, "duration": duration, "played": played, "percent": percent })
            } else {
                Value::Null
            };
            let genres: Value = md.and_then(|m| m.str("genres")).and_then(|g| serde_json::from_str(&g).ok()).unwrap_or_else(|| json!([]));
            json!({
                "id": id,
                "publicId": row.str("public_id"),
                "libraryFolder": folder,
                "excludeFromSearch": library.is_some_and(|(_, settings)| settings.exclude_from_search),
                "kind": kind,
                "name": row.str("name"),
                "year": row.i64("year"),
                "seasonNumber": row.i64("season_number"),
                "episodeNumber": row.i64("episode_number"),
                "fileId": files.get(&id),
                "parentId": row.i64("parent_id"),
                "parentTitle": parent.and_then(|p| p.str("name")),
                "parentPublicId": parent.and_then(|p| p.str("public_id")),
                "poster": get("poster").or_else(|| if kind == "episode" { get("thumb") } else { None }),
                "backdrop": get("backdrop").or_else(|| if kind == "episode" { get("thumb").or_else(|| get("poster")) } else { None }),
                "logo": get("logo"),
                "overview": md.and_then(|m| m.str("overview")),
                "rating": md.and_then(|m| m.f64("rating")),
                "runtime": md.and_then(|m| m.i64("runtime")),
                "genres": genres,
                "matchStatus": row.str("match_status").unwrap_or_default(),
                "tmdbId": row.i64("tmdb_id"),
                "certification": md.and_then(|m| m.str("certification")),
                "watchlist": flag.is_some_and(|f| f.truthy("watchlist")),
                "favorite": flag.is_some_and(|f| f.truthy("favorite")),
                "hidden": flag.is_some_and(|f| f.truthy("hidden")),
                "userRating": flag.and_then(|f| f.f64("rating")),
                "watch": watch_view,
            })
        })
        .collect()
}

/// Detail-page file facts with the likely play path.
pub fn file_info(row: &Row) -> Value {
    let (path, reason) = playback::classify(row, None);
    let audio: Value = row
        .str("audio_json")
        .and_then(|a| serde_json::from_str(&a).ok())
        .unwrap_or_else(|| json!([]));
    let subs = row
        .str("subtitles_json")
        .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok())
        .map(|v| v.len())
        .unwrap_or(0);
    json!({
        "fileId": row.id(), "itemId": row.i64("item_id"), "size": row.i64("size"), "container": row.str("container"),
        "duration": row.f64("duration"), "width": row.i64("width"), "height": row.i64("height"), "videoCodec": row.str("video_codec"),
        "videoProfile": row.str("video_profile"), "fps": row.f64("fps"), "hdr": row.str("hdr"), "audio": audio, "subtitleCount": subs,
        "analysisStatus": row.str("analysis_status"), "analysisError": row.str("analysis_error"),
        "likelyPlayPath": path, "likelyPlayReason": reason, "optimization": optimize::view(row),
    })
}

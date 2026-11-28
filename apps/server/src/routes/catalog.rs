//! What viewers browse: home rows, library grids, title detail, search,
//! history and watch state. File paths never leave the server here.

use std::collections::{HashMap, HashSet};

use axum::extract::{Path, Query};
use axum::response::Response;
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::accounts::User;
use crate::db::{self, Row, RowExt};
use crate::http::{Ctx, api_error, ok};
use crate::{access, episodes, optimize, playback, search, sessions};

pub fn routes() -> Router {
    Router::new()
        .route("/api/home", get(home))
        .route("/api/history", get(history).delete(clear_history))
        .route("/api/history/{item_id}", delete(delete_history))
        .route("/api/items", get(items))
        .route("/api/items/{id}", get(item_detail).delete(delete_item))
        .route("/api/items/{id}/similar", get(similar))
        .route("/api/people/{person_id}", get(person))
        .route("/api/items/{id}/flags", put(set_flags))
        .route("/api/search", get(search_route))
        .route("/api/progress", post(progress))
        .route("/api/watch/{item_id}/played", post(mark_played))
        .route("/api/watch/{item_id}", delete(clear_watch))
}

fn artwork_url(id: i64, kind: &str) -> String {
    if kind == "logo" { format!("/api/images/{id}?w=1600") } else { format!("/api/images/{id}") }
}

fn placeholders(n: usize) -> String {
    vec!["?"; n].join(",")
}

/// Decorate item rows with artwork, metadata, files, flags and watch state.
pub fn attach_art(conn: &Connection, rows: Vec<Row>, user: Option<&User>) -> Vec<Value> {
    let rows: Vec<Row> = match user {
        Some(u) => rows.into_iter().filter(|r| access::can_access_item(conn, Some(u), r.id())).collect(),
        None => rows,
    };
    if rows.is_empty() {
        return vec![];
    }
    let user_id = user.map(|u| u.id).unwrap_or(0);
    let ids: Vec<i64> = rows.iter().map(|r| r.id()).collect();
    let ph = placeholders(ids.len());
    let p = || rusqlite::params_from_iter(ids.iter());

    let mut art: HashMap<i64, HashMap<String, String>> = HashMap::new();
    for a in db::all(conn, &format!("SELECT id, item_id, kind FROM artwork WHERE item_id IN ({ph}) AND kind IN ('poster','backdrop','thumb','logo')"), p()) {
        let kind = a.str("kind").unwrap_or_default();
        art.entry(a.i64("item_id").unwrap_or(0)).or_default().insert(kind.clone(), artwork_url(a.id(), &kind));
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
    let mut files: HashMap<i64, i64> = HashMap::new();
    for f in db::all(conn, &format!("SELECT id, item_id FROM media_files WHERE item_id IN ({ph}) AND unavailable = 0 ORDER BY id DESC"), p()) {
        if user.is_some() && !access::can_access_file(conn, user, f.id()) {
            continue;
        }
        files.entry(f.i64("item_id").unwrap_or(0)).or_insert(f.id());
    }
    let parent_ids: Vec<i64> = rows.iter().filter_map(|r| r.i64("parent_id")).collect::<HashSet<_>>().into_iter().collect();
    let parents: HashMap<i64, Row> = if parent_ids.is_empty() {
        HashMap::new()
    } else {
        db::all(conn, &format!("SELECT id, name, public_id FROM items WHERE id IN ({})", placeholders(parent_ids.len())), rusqlite::params_from_iter(parent_ids.iter()))
            .into_iter()
            .map(|r| (r.id(), r))
            .collect()
    };

    rows.iter()
        .map(|row| {
            let id = row.id();
            let kind = row.str("kind").unwrap_or_default();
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

fn hidden_sql(user_id: i64) -> String {
    format!("AND NOT EXISTS (SELECT 1 FROM user_item_flags hf WHERE hf.user_id = {user_id} AND hf.hidden = 1 AND (hf.item_id = i.id OR (i.parent_id IS NOT NULL AND hf.item_id = i.parent_id)))")
}

fn episode_label(row: Option<&Row>) -> Option<String> {
    let r = row?;
    Some(format!("S{:02}E{:02}", r.i64("season_number")?, r.i64("episode_number")?))
}

/// The file a hero Play button opens: resume the last episode, else the first.
fn hero_playback(conn: &Connection, row: &Row, user: Option<&User>) -> Value {
    let accessible = |f: Option<Row>| f.map(|f| f.id()).filter(|id| user.is_none() || access::can_access_file(conn, user, *id));
    if row.str("kind").as_deref() == Some("series") {
        let watched = db::one(
            conn,
            "SELECT e.id AS item_id, e.season_number, e.episode_number, w.position_seconds, w.duration_seconds, w.played
             FROM watch_state w JOIN items e ON e.id = w.item_id AND e.kind = 'episode' AND e.parent_id = ?
             WHERE w.user_id = ? AND w.position_seconds > 0 ORDER BY w.updated_at DESC, w.item_id DESC LIMIT 1",
            (row.id(), user.map(|u| u.id).unwrap_or(0)),
        );
        if let Some(w) = &watched {
            if let Some(file) = accessible(episodes::file_for_episode(conn, w.i64("item_id").unwrap_or(0))) {
                let position = w.f64("position_seconds").unwrap_or(0.0);
                let duration = w.f64("duration_seconds");
                return json!({
                    "playFileId": file,
                    "playSubtitle": episode_label(Some(w)),
                    "playWatch": { "position": position, "duration": duration, "played": w.truthy("played"),
                                   "percent": duration.filter(|d| *d > 0.0).map(|d| (position / d * 100.0).min(100.0)).unwrap_or(0.0) },
                });
            }
        }
        for ep in db::all(conn, "SELECT id, season_number, episode_number FROM items WHERE parent_id = ? AND kind = 'episode' ORDER BY season_number, episode_number LIMIT 50", [row.id()]) {
            if let Some(file) = accessible(episodes::file_for_episode(conn, ep.id())) {
                return json!({ "playFileId": file, "playSubtitle": episode_label(Some(&ep)), "playWatch": null });
            }
        }
        return json!({ "playFileId": null, "playSubtitle": null, "playWatch": null });
    }
    let own = db::one(conn, "SELECT id FROM media_files WHERE item_id = ? AND unavailable = 0 ORDER BY height DESC, size DESC, id DESC LIMIT 1", [row.id()]);
    json!({ "playFileId": accessible(own), "playSubtitle": null, "playWatch": null })
}

fn next_up(conn: &Connection, user: Option<&User>) -> Vec<Value> {
    let user_id = user.map(|u| u.id).unwrap_or(0);
    let (mut played, mut started) = (HashSet::new(), HashSet::new());
    for w in db::all(conn, "SELECT item_id, position_seconds, played FROM watch_state WHERE user_id=?", [user_id]) {
        if w.truthy("played") {
            played.insert(w.i64("item_id").unwrap_or(0));
        } else if w.f64("position_seconds").unwrap_or(0.0) > 0.0 {
            started.insert(w.i64("item_id").unwrap_or(0));
        }
    }
    if played.is_empty() {
        return vec![];
    }
    let series: Vec<i64> = db::all(
        conn,
        &format!("SELECT DISTINCT parent_id FROM items JOIN watch_state ON watch_state.item_id = items.id WHERE watch_state.user_id = {user_id} AND items.kind = 'episode' AND items.parent_id IS NOT NULL AND (watch_state.played = 1 OR watch_state.position_seconds > 0)"),
        [],
    )
    .iter()
    .filter_map(|r| r.i64("parent_id"))
    .collect();
    if series.is_empty() {
        return vec![];
    }
    let hidden: HashSet<i64> = db::all(conn, "SELECT item_id FROM user_item_flags WHERE user_id=? AND hidden=1", [user_id]).iter().filter_map(|r| r.i64("item_id")).collect();
    let eps = db::all(conn, &format!("SELECT * FROM items WHERE kind = 'episode' AND parent_id IN ({}) ORDER BY parent_id, season_number, episode_number", placeholders(series.len())), rusqlite::params_from_iter(series.iter()));
    let mut by_series: Vec<(i64, Vec<Row>)> = Vec::new();
    for e in eps {
        let p = e.i64("parent_id").unwrap_or(0);
        match by_series.last_mut() {
            Some((id, list)) if *id == p => list.push(e),
            _ => by_series.push((p, vec![e])),
        }
    }
    let mut picks = Vec::new();
    for (parent, list) in by_series {
        if hidden.contains(&parent) {
            continue;
        }
        for pair in list.windows(2) {
            let (prev, ep) = (&pair[0], &pair[1]);
            let same = prev.i64("season_number") == ep.i64("season_number");
            let sequential = prev.i64("episode_number").map(|n| n + 1) == ep.i64("episode_number");
            if (!same || sequential) && played.contains(&prev.id()) && !started.contains(&ep.id()) && !played.contains(&ep.id()) {
                picks.push(ep.clone());
                break;
            }
        }
    }
    picks.truncate(20);
    attach_art(conn, picks, user)
}

async fn home(ctx: Ctx) -> Response {
    let user = ctx.user();
    let uid = user.as_ref().map(|u| u.id).unwrap_or(0);
    let conn = db::conn();
    let acc = access::access_sql(&conn, user.as_ref(), "i.id");
    let hidden = hidden_sql(uid);
    let featured_row = db::one(
        &conn,
        &format!("SELECT i.* FROM items i JOIN item_metadata m ON m.item_id = i.id JOIN artwork a ON a.item_id = i.id AND a.kind = 'backdrop'
                  WHERE {acc} AND i.kind = 'movie' AND i.match_status = 'matched' AND m.rating IS NOT NULL
                    AND NOT EXISTS (SELECT 1 FROM user_item_flags hf WHERE hf.user_id={uid} AND hf.item_id=i.id AND hf.hidden=1)
                  ORDER BY m.rating DESC, i.sort_title LIMIT 1"),
        [],
    )
    .or_else(|| {
        db::one(
            &conn,
            &format!("SELECT i.* FROM items i JOIN artwork a ON a.item_id = i.id AND a.kind = 'backdrop'
                      WHERE {acc} AND i.kind IN ('movie','series') AND i.match_status != 'unmatched'
                        AND NOT EXISTS (SELECT 1 FROM user_item_flags hf WHERE hf.user_id={uid} AND hf.item_id=i.id AND hf.hidden=1)
                      ORDER BY i.match_status = 'matched' DESC, i.added_at DESC, i.id DESC LIMIT 1"),
            [],
        )
    });
    let featured = featured_row.as_ref().and_then(|row| {
        let mut card = attach_art(&conn, vec![row.clone()], user.as_ref()).into_iter().next()?;
        for (k, v) in hero_playback(&conn, row, user.as_ref()).as_object()? {
            card[k] = v.clone();
        }
        Some(card)
    });
    let q = |sql: String| attach_art(&conn, db::all(&conn, &sql, []), user.as_ref());
    let cont = q(format!("SELECT i.* FROM items i JOIN watch_state w ON w.item_id = i.id WHERE w.user_id = {uid} AND w.position_seconds > 15 AND w.played = 0 AND w.duration_seconds IS NOT NULL AND w.position_seconds < w.duration_seconds * 0.95 {hidden} ORDER BY w.updated_at DESC LIMIT 50"));
    let next = next_up(&conn, user.as_ref());
    let flag_rows = |flag: &str| {
        if uid == 0 {
            return vec![];
        }
        q(format!("SELECT i.* FROM items i JOIN user_item_flags f ON f.item_id = i.id WHERE f.user_id = {uid} AND f.{flag} = 1 AND f.hidden = 0 AND i.kind IN ('movie','series') AND {acc} ORDER BY f.updated_at DESC LIMIT 20"))
    };
    let watchlist = flag_rows("watchlist");
    let favorites = flag_rows("favorite");
    let movies = q(format!("SELECT * FROM items i WHERE {acc} AND i.kind='movie' AND i.match_status='matched' {hidden} ORDER BY i.added_at DESC, i.id DESC LIMIT 20"));
    let shows = q(format!("SELECT * FROM items i WHERE {acc} AND i.kind='series' {hidden} ORDER BY i.added_at DESC, i.id DESC LIMIT 20"));
    let rows: Vec<Value> = [
        ("continue", "Continue watching", cont),
        ("next", "Next up", next),
        ("watchlist", "Watchlist", watchlist),
        ("favorites", "Favorites", favorites),
        ("recent-movies", "Recently added movies", movies),
        ("recent-shows", "Recently added shows", shows),
    ]
    .into_iter()
    .filter(|(_, _, items)| !items.is_empty())
    .map(|(key, title, items)| json!({ "key": key, "title": title, "items": items }))
    .collect();
    ok(json!({ "featured": featured, "rows": rows }))
}

#[derive(Deserialize)]
struct Page {
    limit: Option<i64>,
    offset: Option<i64>,
}

async fn history(ctx: Ctx, Query(page): Query<Page>) -> Response {
    let Some(user) = ctx.user() else { return ok(json!({ "items": [], "total": 0 })) };
    let limit = page.limit.unwrap_or(60).clamp(1, 500);
    let offset = page.offset.unwrap_or(0).max(0);
    let conn = db::conn();
    let acc = access::access_sql(&conn, Some(&user), "i.id");
    let where_sql = format!(
        "{acc} AND w.user_id = {uid} AND i.kind IN ('movie','episode') AND (w.position_seconds > 0 OR w.played = 1)
         AND NOT EXISTS (SELECT 1 FROM user_item_flags hf WHERE hf.user_id = {uid} AND hf.hidden = 1 AND (hf.item_id = i.id OR (i.parent_id IS NOT NULL AND hf.item_id = i.parent_id)))",
        uid = user.id
    );
    let rows = db::all(&conn, &format!("SELECT i.*, w.updated_at AS watched_at FROM items i JOIN watch_state w ON w.item_id = i.id WHERE {where_sql} ORDER BY w.updated_at DESC, i.id DESC LIMIT ? OFFSET ?"), (limit, offset));
    let total = db::one(&conn, &format!("SELECT COUNT(*) AS n FROM items i JOIN watch_state w ON w.item_id = i.id WHERE {where_sql}"), []).and_then(|r| r.i64("n")).unwrap_or(0);
    let watched: HashMap<i64, Option<String>> = rows.iter().map(|r| (r.id(), r.str("watched_at"))).collect();
    let items: Vec<Value> = attach_art(&conn, rows, Some(&user))
        .into_iter()
        .map(|mut c| {
            let id = c["id"].as_i64().unwrap_or(0);
            c["watchedAt"] = json!(watched.get(&id).cloned().flatten());
            c
        })
        .collect();
    ok(json!({ "items": items, "total": total }))
}

async fn delete_history(ctx: Ctx, Path(item_id): Path<i64>) -> Response {
    let Some(user) = ctx.user() else { return api_error("Sign in required.", 401) };
    db::exec(&db::conn(), "DELETE FROM watch_state WHERE user_id = ? AND item_id = ?", (user.id, item_id));
    ok(json!({ "ok": true }))
}

async fn clear_history(ctx: Ctx) -> Response {
    let Some(user) = ctx.user() else { return api_error("Sign in required.", 401) };
    db::exec(&db::conn(), "DELETE FROM watch_state WHERE user_id = ?", [user.id]);
    ok(json!({ "ok": true }))
}

fn truthy(v: &Option<String>) -> bool {
    v.as_deref().is_some_and(|s| s == "true" || s == "1")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ItemsQuery {
    library_id: Option<i64>,
    kind: Option<String>,
    year: Option<i64>,
    year_from: Option<i64>,
    year_to: Option<i64>,
    genre: Option<String>,
    min_rating: Option<f64>,
    max_runtime: Option<f64>,
    watchlist: Option<String>,
    favorite: Option<String>,
    hidden: Option<String>,
    min_user_rating: Option<f64>,
    unwatched: Option<String>,
    sort: Option<String>,
    q: Option<String>,
    limit: Option<i64>,
    offset: Option<i64>,
}

async fn items(ctx: Ctx, Query(q): Query<ItemsQuery>) -> Response {
    let user = ctx.user();
    let uid = user.as_ref().map(|u| u.id).unwrap_or(0);
    let conn = db::conn();
    let mut wh = vec![access::access_sql(&conn, user.as_ref(), "i.id"), "i.kind IN ('movie','series')".to_string()];
    let mut params: Vec<rusqlite::types::Value> = Vec::new();
    use rusqlite::types::Value as V;
    if let Some(k) = q.kind.as_ref().filter(|k| *k == "movie" || *k == "series") {
        wh.push("i.kind = ?".into());
        params.push(V::Text(k.clone()));
    }
    for (cond, val) in [("i.year = ?", q.year), ("i.year >= ?", q.year_from), ("i.year <= ?", q.year_to), ("i.library_id = ?", q.library_id)] {
        if let Some(v) = val {
            wh.push(cond.into());
            params.push(V::Integer(v));
        }
    }
    if truthy(&q.unwatched) {
        wh.push(format!("i.id NOT IN (SELECT item_id FROM watch_state WHERE user_id={uid} AND played = 1)"));
    }
    if let Some(text) = q.q.as_ref().filter(|t| !t.is_empty()) {
        wh.push("(i.name LIKE ? OR i.sort_title LIKE ?)".into());
        params.push(V::Text(format!("%{text}%")));
        params.push(V::Text(format!("%{text}%")));
    }
    if let Some(g) = &q.genre {
        wh.push("EXISTS (SELECT 1 FROM json_each(COALESCE(m.genres, '[]')) j WHERE j.value = ?)".into());
        params.push(V::Text(g.clone()));
    }
    if let Some(r) = q.min_rating {
        wh.push("m.rating IS NOT NULL AND m.rating >= ?".into());
        params.push(V::Real(r));
    }
    if let Some(r) = q.max_runtime {
        wh.push("m.runtime IS NOT NULL AND m.runtime <= ?".into());
        params.push(V::Real(r));
    }
    let flag = |f: &str| format!("EXISTS (SELECT 1 FROM user_item_flags f WHERE f.user_id={uid} AND f.item_id=i.id AND f.{f}=1)");
    if truthy(&q.watchlist) {
        wh.push(flag("watchlist"));
    }
    if truthy(&q.favorite) {
        wh.push(flag("favorite"));
    }
    if let Some(r) = q.min_user_rating {
        wh.push(format!("EXISTS (SELECT 1 FROM user_item_flags f WHERE f.user_id={uid} AND f.item_id=i.id AND f.rating >= ?)"));
        params.push(V::Real(r));
    }
    if truthy(&q.hidden) { wh.push(flag("hidden")) } else { wh.push(format!("NOT {}", flag("hidden"))) }
    let order = match q.sort.as_deref() {
        Some("userRating") => format!("COALESCE((SELECT f.rating FROM user_item_flags f WHERE f.user_id={uid} AND f.item_id=i.id), 0) DESC, i.sort_title"),
        Some("year") => "i.year DESC, i.sort_title".into(),
        Some("added") => "i.added_at DESC, i.id DESC".into(),
        Some("rating") => "m.rating DESC, i.sort_title".into(),
        _ => "i.sort_title".into(),
    };
    let limit = q.limit.unwrap_or(60).clamp(1, 5000);
    let offset = q.offset.unwrap_or(0).max(0);
    let where_sql = wh.join(" AND ");
    let total = db::one(&conn, &format!("SELECT COUNT(*) AS n FROM items i LEFT JOIN item_metadata m ON m.item_id = i.id WHERE {where_sql}"), rusqlite::params_from_iter(params.iter()))
        .and_then(|r| r.i64("n"))
        .unwrap_or(0);
    params.push(V::Integer(limit));
    params.push(V::Integer(offset));
    let rows = db::all(&conn, &format!("SELECT i.* FROM items i LEFT JOIN item_metadata m ON m.item_id = i.id WHERE {where_sql} ORDER BY {order} LIMIT ? OFFSET ?"), rusqlite::params_from_iter(params.iter()));
    ok(json!({ "items": attach_art(&conn, rows, user.as_ref()), "total": total }))
}

/// Detail-page file facts with the likely play path.
pub fn file_info(row: &Row) -> Value {
    let (path, reason) = playback::classify(row, None);
    let audio: Value = row.str("audio_json").and_then(|a| serde_json::from_str(&a).ok()).unwrap_or_else(|| json!([]));
    let subs = row.str("subtitles_json").and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok()).map(|v| v.len()).unwrap_or(0);
    json!({
        "fileId": row.id(), "itemId": row.i64("item_id"), "size": row.i64("size"), "container": row.str("container"),
        "duration": row.f64("duration"), "width": row.i64("width"), "height": row.i64("height"), "videoCodec": row.str("video_codec"),
        "videoProfile": row.str("video_profile"), "fps": row.f64("fps"), "hdr": row.str("hdr"), "audio": audio, "subtitleCount": subs,
        "analysisStatus": row.str("analysis_status"), "analysisError": row.str("analysis_error"),
        "likelyPlayPath": path, "likelyPlayReason": reason, "optimization": optimize::view(row),
    })
}

fn find_item(conn: &Connection, id: &str) -> Option<Row> {
    if let Ok(numeric) = id.parse::<i64>() {
        db::one(conn, "SELECT * FROM items WHERE id = ?", [numeric])
    } else {
        db::one(conn, "SELECT * FROM items WHERE public_id = ?", [id])
    }
}

async fn similar(ctx: Ctx, Path(id): Path<String>) -> Response {
    let user = ctx.user();
    let conn = db::conn();
    let Some(target) = find_item(&conn, &id)
        .filter(|row| access::can_access_item(&conn, user.as_ref(), row.id()))
    else { return api_error("Not found", 404) };
    let genres = db::one(&conn, "SELECT genres FROM item_metadata WHERE item_id=?", [target.id()])
        .and_then(|row| row.str("genres"))
        .filter(|genres| serde_json::from_str::<Vec<String>>(genres).is_ok())
        .unwrap_or_else(|| "[]".into());
    let rows = db::all(&conn,
        "SELECT * FROM (
            SELECT i.*,
                (SELECT COUNT(*) FROM json_each(CASE WHEN json_valid(m.genres) THEN m.genres ELSE '[]' END)
                 WHERE value IN (SELECT value FROM json_each(?2))) * 3
                + (SELECT COUNT(DISTINCT ip2.person_id)
                   FROM item_people ip1 JOIN item_people ip2 ON ip2.person_id=ip1.person_id
                   WHERE ip1.item_id=?1 AND ip2.item_id=i.id) AS affinity,
                COALESCE(m.rating, 0) AS similar_rating
            FROM items i LEFT JOIN item_metadata m ON m.item_id=i.id
            WHERE i.id<>?1 AND i.kind IN ('movie','series')
              AND NOT EXISTS (SELECT 1 FROM user_item_flags f WHERE f.user_id=?3 AND f.item_id=i.id AND f.hidden=1)
         ) WHERE affinity>0 ORDER BY affinity DESC, similar_rating DESC, added_at DESC",
        (target.id(), genres, user.as_ref().map_or(0, |user| user.id)),
    ).into_iter()
        .filter(|row| access::can_access_item(&conn, user.as_ref(), row.id()))
        .take(14).collect();
    ok(json!({ "items": attach_art(&conn, rows, user.as_ref()) }))
}

async fn person(ctx: Ctx, Path(id): Path<i64>) -> Response {
    let user = ctx.user();
    let conn = db::conn();
    let Some(person) = db::one(&conn, "SELECT id,name,profile_path FROM people WHERE id=?", [id])
    else { return api_error("Not found", 404) };
    let rows = db::all(&conn,
        "SELECT DISTINCT i.* FROM items i JOIN item_people ip ON ip.item_id=i.id
         WHERE ip.person_id=? AND ip.department='cast' AND i.kind IN ('movie','series')
         ORDER BY (i.year IS NULL), i.year DESC, i.name", [id]);
    ok(json!({
        "person": {
            "id": id,
            "name": person.str("name"),
            "photo": person.str("profile_path").filter(|path| !path.is_empty())
                .map(|_| format!("/api/people/{id}/photo?w=300")),
        },
        "items": attach_art(&conn, rows, user.as_ref()),
    }))
}

async fn delete_item(ctx: Ctx, Path(id): Path<String>) -> Response {
    if let Err(denied) = crate::http::require_local_owner(&ctx) {
        return denied;
    }
    const DESCENDANTS: &str = "WITH RECURSIVE descendants(id) AS (
        SELECT ? UNION ALL SELECT i.id FROM items i JOIN descendants d ON i.parent_id=d.id
    )";
    let (item, files) = {
        let conn = db::conn();
        let Some(item) = find_item(&conn, &id) else { return api_error("Title not found", 404) };
        let files = db::all(&conn, &format!("{DESCENDANTS}
            SELECT f.id,f.path,f.size,f.mtime FROM media_files f JOIN descendants d ON d.id=f.item_id
            ORDER BY f.id"), [item.id()]);
        (item, files)
    };
    let mut originals = Vec::new();
    for file in &files {
        let Some(path) = file.str("path") else { continue };
        let metadata = match tokio::fs::metadata(&path).await {
            Ok(metadata) if metadata.is_file() => metadata,
            Ok(_) => continue,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => return api_error("Could not read a source file. The title remains in the catalog.", 500),
        };
        if file.i64("size") != Some(metadata.len() as i64) || file.i64("mtime") != Some(crate::scan::mtime_ms(&metadata)) {
            return api_error("A source file changed since it was indexed. Rescan the library before deleting this title.", 409);
        }
        originals.push(path);
    }
    let permanent = !crate::config::get().move_originals_to_trash;
    for path in originals {
        if crate::trash::remove_original(std::path::Path::new(&path), permanent).await.is_err() {
            let message = if permanent {
                "Could not delete a source file. The title remains in the catalog."
            } else {
                "Could not move a source file to the recycle bin. The title remains in the catalog."
            };
            return api_error(message, 500);
        }
    }
    let result = (|| -> rusqlite::Result<()> {
        let mut conn = db::conn();
        let tx = conn.transaction()?;
        let public_id = item.str("public_id");
        if db::one(&tx, "SELECT public_id FROM items WHERE id=?", [item.id()])
            .is_some_and(|row| row.str("public_id") == public_id)
        {
            tx.execute(&format!("{DESCENDANTS} DELETE FROM media_files WHERE item_id IN (SELECT id FROM descendants)"), [item.id()])?;
            tx.execute(&format!("{DESCENDANTS} DELETE FROM item_search WHERE item_id IN (SELECT id FROM descendants)"), [item.id()])?;
            tx.execute("DELETE FROM items WHERE id=?", [item.id()])?;
        }
        tx.commit()
    })();
    if let Err(error) = result {
        crate::logger::write("error", "media", "could not remove title from catalog", Some(json!({
            "itemId": item.id(), "message": error.to_string(),
        })));
        return api_error("Could not remove title from the catalog.", 500);
    }
    crate::logger::write("info", "media", "title removed from catalog", Some(json!({ "itemId": item.id(), "indexedFiles": files.len() })));
    ok(json!({ "ok": true }))
}

async fn item_detail(ctx: Ctx, Path(id): Path<String>) -> Response {
    let user = ctx.user();
    let conn = db::conn();
    let row = find_item(&conn, &id);
    let Some(row) = row else { return api_error("Not found", 404) };
    let item_id = row.id();
    let kind = row.str("kind").unwrap_or_default();
    let Some(mut card) = attach_art(&conn, vec![row.clone()], user.as_ref()).into_iter().next() else { return api_error("Not found", 404) };
    let meta = db::one(&conn, "SELECT * FROM item_metadata WHERE item_id = ?", [item_id]);
    let cast: Vec<Value> = db::all(
        &conn,
        "SELECT p.id, p.name, p.profile_path, ip.character_name FROM item_people ip JOIN people p ON p.id = ip.person_id WHERE ip.item_id = ? AND ip.department = 'cast' ORDER BY ip.ord LIMIT 12",
        [item_id],
    )
    .iter()
    .map(|p| json!({ "id": p.id(), "name": p.str("name"), "character": p.str("character_name"), "photo": p.str("profile_path").map(|_| format!("/api/people/{}/photo?w=300", p.id())) }))
    .collect();
    let videos = db::all(
        &conn,
        "SELECT provider, key, name, type FROM videos WHERE item_id = ? ORDER BY CASE WHEN type = 'Trailer' THEN 0 WHEN type = 'Teaser' THEN 1 ELSE 2 END, official DESC, published_at DESC LIMIT 16",
        [item_id],
    );
    let trailer = videos.first().map(|v| json!({ "provider": v.str("provider"), "key": v.str("key"), "name": v.str("name") }));
    let extras: Vec<Value> = videos.iter().skip(1).map(|v| json!({ "provider": v.str("provider"), "key": v.str("key"), "name": v.str("name"), "type": v.str("type") })).collect();

    let (mut seasons, mut eps) = (Value::Null, Value::Null);
    if kind == "series" {
        let season_items = db::all(&conn, "SELECT * FROM items WHERE parent_id = ? AND kind = 'season' ORDER BY season_number", [item_id]);
        let mut nums: Vec<i64> = season_items.iter().filter_map(|s| s.i64("season_number")).collect();
        nums.extend(db::all(&conn, "SELECT DISTINCT season_number FROM items WHERE parent_id = ? AND kind = 'episode' AND season_number IS NOT NULL", [item_id]).iter().filter_map(|r| r.i64("season_number")));
        nums.sort();
        nums.dedup();
        let cards = attach_art(&conn, season_items.clone(), user.as_ref());
        let restricted = user.as_ref().is_some_and(|u| u.role != "admin");
        seasons = json!(nums
            .iter()
            .filter(|n| !restricted || cards.iter().any(|c| c["seasonNumber"].as_i64() == Some(**n)))
            .map(|n| {
                let item = season_items.iter().find(|s| s.i64("season_number") == Some(*n));
                let c = cards.iter().find(|c| c["seasonNumber"].as_i64() == Some(*n));
                json!({
                    "id": item.map(|i| i.id()).unwrap_or(*n),
                    "number": n,
                    "name": item.and_then(|i| i.str("name")).unwrap_or_else(|| if *n == 0 { "Specials".into() } else { format!("Season {n}") }),
                    "poster": c.map(|c| c["poster"].clone()).unwrap_or(Value::Null),
                })
            })
            .collect::<Vec<_>>());
        eps = json!(attach_art(&conn, db::all(&conn, "SELECT * FROM items WHERE parent_id = ? AND kind = 'episode' ORDER BY season_number, episode_number", [item_id]), user.as_ref()));
    }
    if kind == "episode" {
        if let Some(parent) = row.i64("parent_id").and_then(|p| db::one(&conn, "SELECT name, public_id FROM items WHERE id = ?", [p])) {
            card["parentTitle"] = json!(parent.str("name"));
            card["parentPublicId"] = json!(parent.str("public_id"));
        }
    }
    let mut file = if kind == "movie" || kind == "episode" {
        db::all(&conn, "SELECT * FROM media_files WHERE item_id = ? AND unavailable = 0 ORDER BY id DESC", [item_id])
            .into_iter()
            .find(|f| user.is_none() || access::can_access_file(&conn, user.as_ref(), f.id()))
    } else {
        None
    };
    if file.is_none() && kind == "episode" {
        file = episodes::file_for_episode(&conn, item_id).filter(|f| user.is_none() || access::can_access_file(&conn, user.as_ref(), f.id()));
    }
    let logo = db::one(&conn, "SELECT id FROM artwork WHERE item_id = ? AND kind = 'logo' LIMIT 1", [item_id]).map(|r| format!("/api/images/{}?w=1600", r.id()));
    let metadata = meta.map(|m| {
        json!({
            "overview": m.str("overview"), "tagline": m.str("tagline"), "runtime": m.i64("runtime"), "rating": m.f64("rating"),
            "certification": m.str("certification"),
            "genres": m.str("genres").and_then(|g| serde_json::from_str::<Value>(&g).ok()).unwrap_or_else(|| json!([])),
        })
    });
    ok(json!({
        "item": card, "logo": logo, "metadata": metadata, "cast": cast, "trailer": trailer, "extras": extras,
        "seasons": seasons, "episodes": eps, "file": file.as_ref().map(file_info),
        "tmdbType": row.str("tmdb_type"),
        "unmatched": kind != "episode" && row.str("match_status").as_deref() != Some("matched"),
        "matchReason": row.str("reason"),
    }))
}

#[derive(Deserialize)]
struct Flags {
    watchlist: Option<bool>,
    favorite: Option<bool>,
    hidden: Option<bool>,
    rating: Option<Option<f64>>,
}

async fn set_flags(ctx: Ctx, Path(id): Path<i64>, Json(body): Json<Flags>) -> Response {
    let Some(user) = ctx.user() else { return api_error("Sign in required.", 401) };
    let conn = db::conn();
    if !access::can_access_item(&conn, Some(&user), id) {
        return api_error("Not found", 404);
    }
    let current = db::one(&conn, "SELECT * FROM user_item_flags WHERE user_id=? AND item_id=?", (user.id, id)).unwrap_or_default();
    let pick = |v: Option<bool>, k: &str| v.map(|b| b as i64).unwrap_or_else(|| current.i64(k).unwrap_or(0));
    let rating = match body.rating {
        Some(r) => r,
        None => current.f64("rating"),
    };
    if rating.is_some_and(|r| !(0.0..=10.0).contains(&r)) {
        return api_error("Invalid request.", 422);
    }
    db::exec(
        &conn,
        "INSERT INTO user_item_flags (user_id, item_id, watchlist, favorite, hidden, rating, updated_at) VALUES (?,?,?,?,?,?,datetime('now'))
         ON CONFLICT(user_id, item_id) DO UPDATE SET watchlist=excluded.watchlist, favorite=excluded.favorite, hidden=excluded.hidden, rating=excluded.rating, updated_at=datetime('now')",
        rusqlite::params![user.id, id, pick(body.watchlist, "watchlist"), pick(body.favorite, "favorite"), pick(body.hidden, "hidden"), rating],
    );
    let row = db::one(&conn, "SELECT * FROM user_item_flags WHERE user_id=? AND item_id=?", (user.id, id)).unwrap_or_default();
    ok(json!({ "watchlist": row.truthy("watchlist"), "favorite": row.truthy("favorite"), "hidden": row.truthy("hidden"), "rating": row.f64("rating") }))
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
    limit: Option<i64>,
    offset: Option<i64>,
}

fn search_people(conn: &Connection, text: &str) -> Vec<Value> {
    db::all(conn, "SELECT id, name, profile_path FROM people WHERE name LIKE ? ORDER BY name LIMIT 8", [format!("%{}%", text.trim())])
        .iter()
        .map(|p| json!({ "id": p.id(), "name": p.str("name"), "photo": p.str("profile_path").map(|_| format!("/api/people/{}/photo?w=300", p.id())) }))
        .collect()
}

async fn search_route(ctx: Ctx, Query(q): Query<SearchQuery>) -> Response {
    let text = q.q.trim().to_string();
    let empty = |people: Vec<Value>| ok(json!({ "titles": [], "episodes": [], "people": people, "total": 0, "query": text, "items": [] }));
    if text.is_empty() {
        return empty(vec![]);
    }
    let user = ctx.user();
    let conn = db::conn();
    search::ensure(&conn);
    let limit = q.limit.unwrap_or(60).clamp(1, 120);
    let offset = q.offset.unwrap_or(0).max(0);
    let mut ids = search::search_ids(&conn, &text, limit * 3, offset);
    if ids.is_empty() {
        ids = search::fallback_ids(&conn, &text, limit * 3, offset);
    }
    if ids.is_empty() {
        return empty(search_people(&conn, &text));
    }
    let rows = db::all(&conn, &format!("SELECT * FROM items WHERE id IN ({})", placeholders(ids.len())), rusqlite::params_from_iter(ids.iter()));
    let cards = attach_art(&conn, rows, user.as_ref());
    let by_id: HashMap<i64, Value> = cards.into_iter().map(|c| (c["id"].as_i64().unwrap_or(0), c)).collect();
    let hidden: HashSet<i64> = user
        .as_ref()
        .map(|u| db::all(&conn, "SELECT item_id FROM user_item_flags WHERE user_id = ? AND hidden = 1", [u.id]).iter().filter_map(|r| r.i64("item_id")).collect())
        .unwrap_or_default();
    let visible: Vec<Value> = ids
        .iter()
        .filter_map(|id| by_id.get(id).cloned())
        .filter(|c| c["hidden"] != json!(true) && !c["parentId"].as_i64().is_some_and(|p| hidden.contains(&p)))
        .take(limit as usize)
        .collect();
    let (episodes, titles): (Vec<Value>, Vec<Value>) = visible.into_iter().partition(|c| c["kind"] == "episode");
    let all: Vec<Value> = titles.iter().chain(episodes.iter()).cloned().collect();
    ok(json!({ "titles": titles, "episodes": episodes, "people": search_people(&conn, &text), "total": all.len(), "query": text, "items": all }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProgressBody {
    item_id: Value,
    position: Value,
    duration: Option<Value>,
    #[serde(default)]
    played: bool,
    paused: Option<bool>,
}

fn number(v: &Value) -> Option<f64> {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse().ok()))
}

async fn progress(ctx: Ctx, Json(body): Json<ProgressBody>) -> Response {
    let user = ctx.user();
    let Some(item_id) = number(&body.item_id).map(|n| n.trunc() as i64).filter(|n| *n > 0) else {
        return api_error("itemId must be a positive number", 400);
    };
    let position = number(&body.position).unwrap_or(0.0).max(0.0);
    let duration = body.duration.as_ref().and_then(number);
    {
        let conn = db::conn();
        if !access::can_access_item(&conn, user.as_ref(), item_id) {
            return api_error("Not found", 404);
        }
        db::exec(
            &conn,
            "INSERT INTO watch_state (user_id, item_id, position_seconds, duration_seconds, played, updated_at) VALUES (?, ?,?,?,?,datetime('now'))
             ON CONFLICT(user_id,item_id) DO UPDATE SET position_seconds = excluded.position_seconds,
               duration_seconds = COALESCE(excluded.duration_seconds, watch_state.duration_seconds),
               played = CASE WHEN excluded.played = 1 THEN 1 ELSE watch_state.played END, updated_at = datetime('now')",
            rusqlite::params![user.as_ref().map(|u| u.id).unwrap_or(0), item_id, position, duration, body.played as i64],
        );
    }
    let stop = sessions::report(&ctx, Some(item_id), position, duration, body.played, body.paused.unwrap_or(false));
    ok(json!({ "ok": true, "stop": stop }))
}

#[derive(Deserialize)]
struct Played {
    played: bool,
}

async fn mark_played(ctx: Ctx, Path(item_id): Path<i64>, Json(body): Json<Played>) -> Response {
    let uid = ctx.user().map(|u| u.id).unwrap_or(0);
    let conn = db::conn();
    let Some(item) = db::one(&conn, "SELECT id, kind, parent_id, season_number FROM items WHERE id = ?", [item_id]) else { return api_error("Not found", 404) };
    let flag = body.played as i64;
    let set = |id: i64| {
        db::exec(
            &conn,
            "INSERT INTO watch_state (user_id, item_id, position_seconds, duration_seconds, played, updated_at) VALUES (?, ?, 0, NULL, ?, datetime('now'))
             ON CONFLICT(user_id,item_id) DO UPDATE SET position_seconds = 0, played = excluded.played, updated_at = datetime('now')",
            (uid, id, flag),
        );
    };
    set(item_id);
    let children = match item.str("kind").as_deref() {
        Some("series") => db::all(&conn, "SELECT id FROM items WHERE parent_id = ? AND kind = 'episode'", [item_id]),
        Some("season") => match (item.i64("parent_id"), item.i64("season_number")) {
            (Some(p), Some(s)) => db::all(&conn, "SELECT id FROM items WHERE parent_id = ? AND season_number = ? AND kind = 'episode'", (p, s)),
            _ => vec![],
        },
        _ => vec![],
    };
    for c in children {
        set(c.id());
    }
    ok(json!({ "ok": true, "played": body.played }))
}

async fn clear_watch(ctx: Ctx, Path(item_id): Path<i64>) -> Response {
    let uid = ctx.user().map(|u| u.id).unwrap_or(0);
    db::exec(&db::conn(), "DELETE FROM watch_state WHERE user_id=? AND item_id = ?", (uid, item_id));
    ok(json!({ "ok": true }))
}

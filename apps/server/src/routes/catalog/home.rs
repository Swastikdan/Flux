//! The home screen: featured hero, continue watching, next up and recent rows.

use std::collections::HashSet;

use axum::response::Response;
use rusqlite::Connection;
use serde_json::{Value, json};

use super::{attach_art, cached, hidden_sql, placeholders};
use crate::accounts::User;
use crate::db::{self, Row, RowExt};
use crate::http::Ctx;
use crate::{access, episodes};

fn episode_label(row: Option<&Row>) -> Option<String> {
    let r = row?;
    Some(format!(
        "S{:02}E{:02}",
        r.i64("season_number")?,
        r.i64("episode_number")?
    ))
}

/// The file a hero Play button opens: resume the last episode, else the first.
fn hero_playback(conn: &Connection, row: &Row, user: Option<&User>) -> Value {
    let accessible = |f: Option<Row>| {
        f.map(|f| f.id())
            .filter(|id| user.is_none() || access::can_access_file(conn, user, *id))
    };
    if row.str("kind").as_deref() == Some("series") {
        let watched = db::one(
            conn,
            "SELECT e.id AS item_id, e.season_number, e.episode_number, w.position_seconds, w.duration_seconds, w.played
             FROM watch_state w JOIN items e ON e.id = w.item_id AND e.kind = 'episode' AND e.parent_id = ?
             WHERE w.user_id = ? AND w.position_seconds > 0 ORDER BY w.updated_at DESC, w.item_id DESC LIMIT 1",
            (row.id(), user.map(|u| u.id).unwrap_or(0)),
        );
        if let Some(w) = &watched {
            if let Some(file) = accessible(episodes::file_for_episode(
                conn,
                w.i64("item_id").unwrap_or(0),
            )) {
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
        for ep in db::all(
            conn,
            "SELECT id, season_number, episode_number FROM items WHERE parent_id = ? AND kind = 'episode' ORDER BY season_number, episode_number LIMIT 50",
            [row.id()],
        ) {
            if let Some(file) = accessible(episodes::file_for_episode(conn, ep.id())) {
                return json!({ "playFileId": file, "playSubtitle": episode_label(Some(&ep)), "playWatch": null });
            }
        }
        return json!({ "playFileId": null, "playSubtitle": null, "playWatch": null });
    }
    let own = db::one(
        conn,
        "SELECT id FROM media_files WHERE item_id = ? AND unavailable = 0 ORDER BY height DESC, size DESC, id DESC LIMIT 1",
        [row.id()],
    );
    json!({ "playFileId": accessible(own), "playSubtitle": null, "playWatch": null })
}

/// The next unwatched episode of each series the user is part-way through.
fn next_up(conn: &Connection, user: Option<&User>) -> Vec<Value> {
    let user_id = user.map(|u| u.id).unwrap_or(0);
    let (mut played, mut started) = (HashSet::new(), HashSet::new());
    for w in db::all(
        conn,
        "SELECT item_id, position_seconds, played FROM watch_state WHERE user_id=?",
        [user_id],
    ) {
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
    let hidden: HashSet<i64> = db::all(
        conn,
        "SELECT item_id FROM user_item_flags WHERE user_id=? AND hidden=1",
        [user_id],
    )
    .iter()
    .filter_map(|r| r.i64("item_id"))
    .collect();
    let eps = db::all(
        conn,
        &format!(
            "SELECT * FROM items WHERE kind = 'episode' AND parent_id IN ({}) ORDER BY parent_id, season_number, episode_number",
            placeholders(series.len())
        ),
        rusqlite::params_from_iter(series.iter()),
    );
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
            if (!same || sequential)
                && played.contains(&prev.id())
                && !started.contains(&ep.id())
                && !played.contains(&ep.id())
            {
                picks.push(ep.clone());
                break;
            }
        }
    }
    picks.truncate(20);
    attach_art(conn, picks, user)
}

pub(super) async fn home(ctx: Ctx) -> Response {
    cached::respond(ctx, |ctx| Ok(build(ctx))).await
}

fn build(ctx: &Ctx) -> Value {
    let user = ctx.user();
    let uid = user.as_ref().map(|u| u.id).unwrap_or(0);
    let conn = db::read();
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
        let mut card = attach_art(&conn, vec![row.clone()], user.as_ref())
            .into_iter()
            .next()?;
        for (k, v) in hero_playback(&conn, row, user.as_ref()).as_object()? {
            card[k] = v.clone();
        }
        Some(card)
    });
    let q = |sql: String| attach_art(&conn, db::all(&conn, &sql, []), user.as_ref());
    let mut cont_rows = db::all(
        &conn,
        &format!(
            "SELECT i.* FROM items i JOIN watch_state w ON w.item_id = i.id WHERE w.user_id = {uid} AND w.position_seconds > 15 AND w.played = 0 AND w.duration_seconds IS NOT NULL AND w.position_seconds < w.duration_seconds * 0.95 {hidden} ORDER BY w.updated_at DESC LIMIT 100"
        ),
        [],
    );
    let mut seen_series = HashSet::new();
    cont_rows.retain(|row| {
        if row.str("kind").as_deref() == Some("episode")
            && let Some(parent_id) = row.i64("parent_id")
        {
            return seen_series.insert(parent_id);
        }
        true
    });
    cont_rows.truncate(50);
    let cont = attach_art(&conn, cont_rows, user.as_ref());
    let next = next_up(&conn, user.as_ref());
    let flag_rows = |flag: &str| {
        if uid == 0 {
            return vec![];
        }
        q(format!(
            "SELECT i.* FROM items i JOIN user_item_flags f ON f.item_id = i.id WHERE f.user_id = {uid} AND f.{flag} = 1 AND f.hidden = 0 AND i.kind IN ('movie','series') AND {acc} ORDER BY f.updated_at DESC LIMIT 20"
        ))
    };
    let watchlist = flag_rows("watchlist");
    let favorites = flag_rows("favorite");
    let movies = q(format!(
        "SELECT * FROM items i WHERE {acc} AND i.kind='movie' {hidden} ORDER BY i.added_at DESC, i.id DESC LIMIT 20"
    ));
    let shows = q(format!(
        "SELECT * FROM items i WHERE {acc} AND i.kind='series' {hidden} ORDER BY i.added_at DESC, i.id DESC LIMIT 20"
    ));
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
    json!({ "featured": featured, "rows": rows })
}

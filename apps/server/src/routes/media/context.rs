//! Player context for a file: title, episode labels, next episode, watch
//! position and chapters.

use rusqlite::Connection;
use serde_json::{Value, json};

use crate::db::{self, Row, RowExt};
use crate::episodes;

pub(super) fn watch_for(conn: &Connection, item_id: Option<i64>, user_id: i64) -> Value {
    let Some(id) = item_id else {
        return Value::Null;
    };
    db::one(conn, "SELECT position_seconds, duration_seconds, played FROM watch_state WHERE item_id = ? AND user_id = ? LIMIT 1", (id, user_id))
        .map(|w| json!({ "position": w.f64("position_seconds").unwrap_or(0.0), "duration": w.f64("duration_seconds"), "played": w.truthy("played") }))
        .unwrap_or(Value::Null)
}

pub(super) fn episode_subtitle(name: &str, season: i64, episode: i64) -> String {
    let code = format!("S{season:02}E{episode:02}");
    if name.is_empty() || name == code {
        code
    } else {
        format!("{code} · {name}")
    }
}

pub(super) fn item_poster(conn: &Connection, item_id: i64, parent: Option<i64>) -> Option<String> {
    for id in [Some(item_id), parent].into_iter().flatten() {
        if let Some(a) = db::one(
            conn,
            "SELECT id, kind FROM artwork WHERE item_id = ? AND kind IN ('thumb','poster','backdrop') ORDER BY CASE kind WHEN 'thumb' THEN 0 WHEN 'poster' THEN 1 ELSE 2 END LIMIT 1",
            [id],
        ) {
            return Some(format!("/api/images/{}", a.id()));
        }
    }
    None
}

/// Title, episode and next-episode context for the player.
pub(super) fn item_context(conn: &Connection, row: &Row) -> Value {
    let duration = row.f64("duration");
    let empty = json!({ "title": "", "subtitle": null, "seasonNumber": null, "episodeNumber": null, "duration": duration, "nextFileId": null, "next": null, "parentItemId": null, "parentPublicId": null });
    let Some(item_id) = row.i64("item_id") else {
        return empty;
    };
    let Some(item) = db::one(
        conn,
        "SELECT id, name, kind, parent_id, public_id, season_number, episode_number FROM items WHERE id = ?",
        [item_id],
    ) else {
        return empty;
    };
    let name = item.str("name").unwrap_or_default();
    let Some(parent_id) = item
        .i64("parent_id")
        .filter(|_| item.str("kind").as_deref() == Some("episode"))
    else {
        let mut v = empty;
        v["title"] = json!(name);
        v["parentItemId"] = json!(item_id);
        v["parentPublicId"] = json!(item.str("public_id"));
        return v;
    };
    let parent = db::one(
        conn,
        "SELECT name, public_id FROM items WHERE id = ?",
        [parent_id],
    );
    let (season, episode) = (
        item.i64("season_number").unwrap_or(0),
        item.i64("episode_number").unwrap_or(0),
    );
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
    let title = parent
        .as_ref()
        .and_then(|p| p.str("name"))
        .unwrap_or_else(|| name.clone());
    let index = siblings
        .iter()
        .position(|s| s.i64("item_id") == Some(item_id));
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

pub(super) fn chapters(row: &Row) -> Vec<Value> {
    let parsed: Vec<Value> = row
        .str("chapters_json")
        .and_then(|c| serde_json::from_str(&c).ok())
        .unwrap_or_default();
    let mut out: Vec<Value> = parsed
        .iter()
        .enumerate()
        .filter_map(|(i, c)| {
            let start = c["start"].as_f64().filter(|s| *s >= 0.0)?;
            Some(json!({ "start": start, "end": c["end"].as_f64().unwrap_or(start), "label": c["label"].as_str().map(String::from).unwrap_or_else(|| format!("Chapter {}", i + 1)) }))
        })
        .collect();
    out.sort_by(|a, b| {
        a["start"]
            .as_f64()
            .partial_cmp(&b["start"].as_f64())
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    out
}

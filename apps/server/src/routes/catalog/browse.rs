//! Library grids with filters, similar titles, people and search.

use std::collections::{HashMap, HashSet};

use axum::extract::{Path, Query};
use axum::response::Response;
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{attach_art, cached, find_item, placeholders};
use crate::db::{self, RowExt};
use crate::http::{Ctx, api_error};
use crate::{access, search};

fn truthy(v: &Option<String>) -> bool {
    v.as_deref().is_some_and(|s| s == "true" || s == "1")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ItemsQuery {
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

pub(super) async fn items(ctx: Ctx, Query(q): Query<ItemsQuery>) -> Response {
    cached::respond(ctx, move |ctx| Ok(list(ctx, q))).await
}

fn list(ctx: &Ctx, q: ItemsQuery) -> Value {
    let user = ctx.user();
    let uid = user.as_ref().map(|u| u.id).unwrap_or(0);
    let conn = db::read();
    let mut wh = vec![
        access::access_sql(&conn, user.as_ref(), "i.id"),
        "i.kind IN ('movie','series')".to_string(),
    ];
    let mut params: Vec<rusqlite::types::Value> = Vec::new();
    use rusqlite::types::Value as V;
    if let Some(k) = q.kind.as_ref().filter(|k| *k == "movie" || *k == "series") {
        wh.push("i.kind = ?".into());
        params.push(V::Text(k.clone()));
    }
    for (cond, val) in [
        ("i.year = ?", q.year),
        ("i.year >= ?", q.year_from),
        ("i.year <= ?", q.year_to),
        ("i.library_id = ?", q.library_id),
    ] {
        if let Some(v) = val {
            wh.push(cond.into());
            params.push(V::Integer(v));
        }
    }
    if truthy(&q.unwatched) {
        wh.push(format!(
            "i.id NOT IN (SELECT item_id FROM watch_state WHERE user_id={uid} AND played = 1)"
        ));
    }
    if let Some(text) = q.q.as_ref().filter(|t| !t.is_empty()) {
        wh.push("(i.name LIKE ? OR i.sort_title LIKE ?)".into());
        params.push(V::Text(format!("%{text}%")));
        params.push(V::Text(format!("%{text}%")));
    }
    if let Some(g) = &q.genre {
        wh.push(
            "EXISTS (SELECT 1 FROM json_each(COALESCE(m.genres, '[]')) j WHERE j.value = ?)".into(),
        );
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
    let flag = |f: &str| {
        format!(
            "EXISTS (SELECT 1 FROM user_item_flags f WHERE f.user_id={uid} AND f.item_id=i.id AND f.{f}=1)"
        )
    };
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
    if truthy(&q.hidden) {
        wh.push(flag("hidden"))
    } else {
        wh.push(format!("NOT {}", flag("hidden")))
    }
    let order = match q.sort.as_deref() {
        Some("userRating") => format!(
            "COALESCE((SELECT f.rating FROM user_item_flags f WHERE f.user_id={uid} AND f.item_id=i.id), 0) DESC, i.sort_title"
        ),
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
    let rows = db::all(
        &conn,
        &format!(
            "SELECT i.*, (SELECT lp.path FROM library_paths lp
              WHERE lp.library_id = i.library_id AND EXISTS (
                SELECT 1 FROM media_files f WHERE f.item_id IN (
                  SELECT i.id UNION ALL SELECT e.id FROM items e WHERE e.parent_id = i.id
                ) AND substr(f.path,1,length(lp.path)+1) = lp.path || '/'
              ) LIMIT 1) AS root_path
              FROM items i LEFT JOIN item_metadata m ON m.item_id = i.id WHERE {where_sql} ORDER BY {order} LIMIT ? OFFSET ?"
        ),
        rusqlite::params_from_iter(params.iter()),
    );
    json!({ "items": attach_art(&conn, rows, user.as_ref()), "total": total })
}

pub(super) async fn similar(ctx: Ctx, Path(id): Path<String>) -> Response {
    cached::respond(ctx, move |ctx| similar_to(ctx, &id)).await
}

fn similar_to(ctx: &Ctx, id: &str) -> Result<Value, Response> {
    let user = ctx.user();
    let conn = db::read();
    let Some(target) =
        find_item(&conn, id).filter(|row| access::can_access_item(&conn, user.as_ref(), row.id()))
    else {
        return Err(api_error("Not found", 404));
    };
    let genres = db::one(
        &conn,
        "SELECT genres FROM item_metadata WHERE item_id=?",
        [target.id()],
    )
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
    Ok(json!({ "items": attach_art(&conn, rows, user.as_ref()) }))
}

pub(super) async fn person(ctx: Ctx, Path(id): Path<i64>) -> Response {
    cached::respond(ctx, move |ctx| credits(ctx, id)).await
}

fn credits(ctx: &Ctx, id: i64) -> Result<Value, Response> {
    let user = ctx.user();
    let conn = db::read();
    let Some(person) = db::one(
        &conn,
        "SELECT id,name,profile_path FROM people WHERE id=?",
        [id],
    ) else {
        return Err(api_error("Not found", 404));
    };
    let rows = db::all(
        &conn,
        "SELECT DISTINCT i.* FROM items i JOIN item_people ip ON ip.item_id=i.id
         WHERE ip.person_id=? AND ip.department='cast' AND i.kind IN ('movie','series')
         ORDER BY (i.year IS NULL), i.year DESC, i.name",
        [id],
    );
    Ok(json!({
        "person": {
            "id": id,
            "name": person.str("name"),
            "photo": person.str("profile_path").filter(|path| !path.is_empty())
                .map(|_| format!("/api/people/{id}/photo?w=300")),
        },
        "items": attach_art(&conn, rows, user.as_ref()),
    }))
}

#[derive(Deserialize)]
pub(super) struct SearchQuery {
    q: String,
    limit: Option<i64>,
    offset: Option<i64>,
}

fn search_people(conn: &Connection, text: &str) -> Vec<Value> {
    db::all(
        conn,
        &format!(
            "SELECT id, name, profile_path FROM people WHERE name LIKE ?
             AND id IN (SELECT ip.person_id FROM item_people ip JOIN items i ON i.id = ip.item_id
                        WHERE i.library_id NOT IN ({}))
             ORDER BY name LIMIT 8",
            search::EXCLUDED_LIBRARIES
        ),
        [format!("%{}%", text.trim())],
    )
        .iter()
        .map(|p| json!({ "id": p.id(), "name": p.str("name"), "photo": p.str("profile_path").map(|_| format!("/api/people/{}/photo?w=300", p.id())) }))
        .collect()
}

pub(super) async fn search_route(ctx: Ctx, Query(q): Query<SearchQuery>) -> Response {
    cached::respond(ctx, move |ctx| Ok(find(ctx, q))).await
}

fn find(ctx: &Ctx, q: SearchQuery) -> Value {
    let text = q.q.trim().to_string();
    let empty = |people: Vec<Value>| json!({ "titles": [], "episodes": [], "people": people, "total": 0, "hasMore": false, "query": text, "items": [] });
    if text.is_empty() {
        return empty(vec![]);
    }
    let user = ctx.user();
    let conn = db::read();
    search::ensure(&conn);
    let limit = q.limit.unwrap_or(60).clamp(1, 120) as usize;
    let offset = q.offset.unwrap_or(0).max(0) as usize;
    // Only accumulate ranked IDs. Resolve visibility in bounded batches and
    // load expensive file, image and watch metadata for the requested page.
    let mut ids = search::search_ids(&conn, &text, -1, 0);
    if ids.is_empty() {
        ids = search::fallback_ids(&conn, &text, -1, 0);
    }
    let Some(viewer) = user.as_ref() else {
        return empty(vec![]);
    };
    let mut total = 0usize;
    let mut page = Vec::with_capacity(limit);
    for batch in ids.chunks(400) {
        let rows = db::all(
            &conn,
            &format!(
                "SELECT i.id FROM items i WHERE i.id IN ({})
                 AND NOT EXISTS (SELECT 1 FROM user_item_flags f WHERE f.user_id = {}
                     AND f.hidden = 1 AND f.item_id IN (i.id, i.parent_id))",
                placeholders(batch.len()),
                viewer.id
            ),
            rusqlite::params_from_iter(batch.iter()),
        );
        let allowed: HashSet<i64> = access::filter_accessible_items(&conn, Some(viewer), rows)
            .iter()
            .map(|row| row.id())
            .collect();
        for &id in batch {
            if !allowed.contains(&id) {
                continue;
            }
            if total >= offset && page.len() < limit {
                page.push(id);
            }
            total += 1;
        }
    }
    let mut by_id = HashMap::new();
    if !page.is_empty() {
        let rows = db::all(
            &conn,
            &format!(
                "SELECT * FROM items WHERE id IN ({})",
                placeholders(page.len())
            ),
            rusqlite::params_from_iter(page.iter()),
        );
        for card in attach_art(&conn, rows, Some(viewer)) {
            if let Some(id) = card["id"].as_i64() {
                by_id.insert(id, card);
            }
        }
    }
    let visible: Vec<Value> = page.iter().filter_map(|id| by_id.remove(id)).collect();
    let (episodes, titles): (Vec<Value>, Vec<Value>) =
        visible.into_iter().partition(|c| c["kind"] == "episode");
    let all: Vec<Value> = titles.iter().chain(episodes.iter()).cloned().collect();
    json!({ "titles": titles, "episodes": episodes, "people": search_people(&conn, &text), "total": total, "hasMore": offset + all.len() < total, "query": text, "items": all })
}

//! Per-user state: watch history, progress reports, played marks and flags
//! (watchlist, favorite, hidden, rating).

use std::collections::HashMap;

use axum::Json;
use axum::extract::{Path, Query};
use axum::response::Response;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{attach_art, hidden_sql};
use crate::db::{self, RowExt};
use crate::http::{Ctx, api_error, ok};
use crate::{access, sessions};

#[derive(Deserialize)]
pub(super) struct Page {
    limit: Option<i64>,
    offset: Option<i64>,
}

pub(super) async fn history(ctx: Ctx, Query(page): Query<Page>) -> Response {
    let Some(user) = ctx.user() else {
        return ok(json!({ "items": [], "total": 0 }));
    };
    let limit = page.limit.unwrap_or(60).clamp(1, 500);
    let offset = page.offset.unwrap_or(0).max(0);
    let conn = db::conn();
    let acc = access::access_sql(&conn, Some(&user), "i.id");
    let where_sql = format!(
        "{acc} AND w.user_id = {uid} AND i.kind IN ('movie','episode') AND (w.position_seconds > 0 OR w.played = 1) {hidden}",
        uid = user.id,
        hidden = hidden_sql(user.id),
    );
    let rows = db::all(
        &conn,
        &format!(
            "SELECT i.*, w.updated_at AS watched_at FROM items i JOIN watch_state w ON w.item_id = i.id WHERE {where_sql} ORDER BY w.updated_at DESC, i.id DESC LIMIT ? OFFSET ?"
        ),
        (limit, offset),
    );
    let total = db::one(&conn, &format!("SELECT COUNT(*) AS n FROM items i JOIN watch_state w ON w.item_id = i.id WHERE {where_sql}"), []).and_then(|r| r.i64("n")).unwrap_or(0);
    let watched: HashMap<i64, Option<String>> =
        rows.iter().map(|r| (r.id(), r.str("watched_at"))).collect();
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

pub(super) async fn delete_history(ctx: Ctx, Path(item_id): Path<i64>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    db::exec(
        &db::conn(),
        "DELETE FROM watch_state WHERE user_id = ? AND item_id = ?",
        (user.id, item_id),
    );
    crate::pebbly::push_item(user.id, item_id, 0.0, None, false, true);
    ok(json!({ "ok": true }))
}

pub(super) async fn clear_history(ctx: Ctx) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    db::exec(
        &db::conn(),
        "DELETE FROM watch_state WHERE user_id = ?",
        [user.id],
    );
    ok(json!({ "ok": true }))
}

#[derive(Deserialize)]
pub(super) struct Flags {
    watchlist: Option<bool>,
    favorite: Option<bool>,
    hidden: Option<bool>,
    rating: Option<Option<f64>>,
}

pub(super) async fn set_flags(ctx: Ctx, Path(id): Path<i64>, Json(body): Json<Flags>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    let conn = db::conn();
    if !access::can_access_item(&conn, Some(&user), id) {
        return api_error("Not found", 404);
    }
    let current = db::one(
        &conn,
        "SELECT * FROM user_item_flags WHERE user_id=? AND item_id=?",
        (user.id, id),
    )
    .unwrap_or_default();
    let pick = |v: Option<bool>, k: &str| {
        v.map(|b| b as i64)
            .unwrap_or_else(|| current.i64(k).unwrap_or(0))
    };
    let rating = match body.rating {
        Some(r) => r,
        None => current.f64("rating"),
    };
    if rating.is_some_and(|r| r.fract() != 0.0 || !(1.0..=5.0).contains(&r)) {
        return api_error("Invalid request.", 422);
    }
    db::exec(
        &conn,
        "INSERT INTO user_item_flags (user_id, item_id, watchlist, favorite, hidden, rating, updated_at) VALUES (?,?,?,?,?,?,datetime('now'))
         ON CONFLICT(user_id, item_id) DO UPDATE SET watchlist=excluded.watchlist, favorite=excluded.favorite, hidden=excluded.hidden, rating=excluded.rating, updated_at=datetime('now')",
        rusqlite::params![user.id, id, pick(body.watchlist, "watchlist"), pick(body.favorite, "favorite"), pick(body.hidden, "hidden"), rating],
    );
    let row = db::one(
        &conn,
        "SELECT * FROM user_item_flags WHERE user_id=? AND item_id=?",
        (user.id, id),
    )
    .unwrap_or_default();
    ok(
        json!({ "watchlist": row.truthy("watchlist"), "favorite": row.truthy("favorite"), "hidden": row.truthy("hidden"), "rating": row.f64("rating") }),
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ProgressBody {
    item_id: Value,
    position: Value,
    duration: Option<Value>,
    #[serde(default)]
    played: bool,
    paused: Option<bool>,
}

fn number(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
}

pub(super) async fn progress(ctx: Ctx, Json(body): Json<ProgressBody>) -> Response {
    let user = ctx.user();
    let Some(item_id) = number(&body.item_id)
        .map(|n| n.trunc() as i64)
        .filter(|n| *n > 0)
    else {
        return api_error("itemId must be a positive number", 400);
    };
    let Some(position) = number(&body.position).filter(|n| n.is_finite() && *n >= 0.0) else {
        return api_error("position must be a finite non-negative number", 400);
    };
    let duration = match body.duration.as_ref() {
        Some(v) => match number(v).filter(|n| n.is_finite() && *n > 0.0) {
            Some(d) => Some(d),
            None => return api_error("duration must be a finite positive number", 400),
        },
        None => None,
    };
    if !access::can_access_item(&db::read(), user.as_ref(), item_id) {
        return api_error("Not found", 404);
    }
    // One transaction for the watch state and the session, so a report costs
    // one commit.
    let stop = {
        let conn = db::conn_for(user.as_ref().map_or(0, |u| u.id));
        let Ok(tx) = conn.unchecked_transaction() else {
            return api_error("Could not save your progress.", 500);
        };
        let saved = db::exec(
            &tx,
            "INSERT INTO watch_state (user_id, item_id, position_seconds, duration_seconds, played, updated_at) VALUES (?, ?,?,?,?,datetime('now'))
             ON CONFLICT(user_id,item_id) DO UPDATE SET position_seconds = excluded.position_seconds,
               duration_seconds = COALESCE(excluded.duration_seconds, watch_state.duration_seconds),
               played = CASE WHEN excluded.played = 1 THEN 1 ELSE watch_state.played END, updated_at = datetime('now')",
            rusqlite::params![user.as_ref().map(|u| u.id).unwrap_or(0), item_id, position, duration, body.played as i64],
        );
        if !saved {
            return api_error("Could not save your progress.", 500);
        }
        let stop = sessions::report(
            &tx,
            &ctx,
            Some(item_id),
            position,
            duration,
            body.played,
            body.paused.unwrap_or(false),
        );
        if tx.commit().is_err() {
            return api_error("Could not save your progress.", 500);
        }
        stop
    };
    if let Some(u) = user.as_ref() {
        crate::pebbly::push_item(u.id, item_id, position, duration, body.played, false);
    }
    ok(json!({ "ok": true, "stop": stop }))
}

#[derive(Deserialize)]
pub(super) struct Played {
    played: bool,
}

pub(super) async fn mark_played(
    ctx: Ctx,
    Path(item_id): Path<i64>,
    Json(body): Json<Played>,
) -> Response {
    let uid = ctx.user().map(|u| u.id).unwrap_or(0);
    let conn = db::conn();
    let Some(item) = db::one(
        &conn,
        "SELECT id, kind, parent_id, season_number FROM items WHERE id = ?",
        [item_id],
    ) else {
        return api_error("Not found", 404);
    };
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
        Some("series") => db::all(
            &conn,
            "SELECT id FROM items WHERE parent_id = ? AND kind = 'episode'",
            [item_id],
        ),
        Some("season") => match (item.i64("parent_id"), item.i64("season_number")) {
            (Some(p), Some(s)) => db::all(
                &conn,
                "SELECT id FROM items WHERE parent_id = ? AND season_number = ? AND kind = 'episode'",
                (p, s),
            ),
            _ => vec![],
        },
        _ => vec![],
    };
    for c in children {
        set(c.id());
    }
    if uid > 0 {
        crate::pebbly::push_item(uid, item_id, 0.0, None, body.played, !body.played);
    }
    ok(json!({ "ok": true, "played": body.played }))
}

pub(super) async fn clear_watch(ctx: Ctx, Path(item_id): Path<i64>) -> Response {
    let uid = ctx.user().map(|u| u.id).unwrap_or(0);
    db::exec(
        &db::conn(),
        "DELETE FROM watch_state WHERE user_id=? AND item_id = ?",
        (uid, item_id),
    );
    if uid > 0 {
        crate::pebbly::push_item(uid, item_id, 0.0, None, false, true);
    }
    ok(json!({ "ok": true }))
}

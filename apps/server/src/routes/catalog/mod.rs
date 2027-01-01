//! What viewers browse: home rows, library grids, title detail, search,
//! history and watch state. File paths never leave the server here.
//!
//! Every list is rendered through [`attach_art`], which also enforces the
//! viewer's access rules, so handlers only choose which rows to show.

mod browse;
mod cached;
mod cards;
mod detail;
mod home;
mod watch;

use axum::Router;
use axum::routing::{delete, get, post, put};
use rusqlite::Connection;

use crate::db::{self, Row};

pub use cards::{attach_art, file_info};

pub fn routes() -> Router {
    Router::new()
        .route("/api/home", get(home::home))
        .route(
            "/api/history",
            get(watch::history).delete(watch::clear_history),
        )
        .route("/api/history/{item_id}", delete(watch::delete_history))
        .route("/api/items", get(browse::items))
        .route(
            "/api/items/{id}",
            get(detail::item_detail).delete(detail::delete_item),
        )
        .route("/api/items/{id}/similar", get(browse::similar))
        .route("/api/people/{person_id}", get(browse::person))
        .route("/api/items/{id}/flags", put(watch::set_flags))
        .route("/api/search", get(browse::search_route))
        .route("/api/progress", post(watch::progress))
        .route("/api/watch/{item_id}/played", post(watch::mark_played))
        .route("/api/watch/{item_id}", delete(watch::clear_watch))
}

fn placeholders(n: usize) -> String {
    vec!["?"; n].join(",")
}

/// SQL that hides titles the user flagged hidden, including episodes of a hidden series.
fn hidden_sql(user_id: i64) -> String {
    format!(
        "AND NOT EXISTS (SELECT 1 FROM user_item_flags hf WHERE hf.user_id = {user_id} AND hf.hidden = 1 AND (hf.item_id = i.id OR (i.parent_id IS NOT NULL AND hf.item_id = i.parent_id)))"
    )
}

/// An item by numeric id or public id.
fn find_item(conn: &Connection, id: &str) -> Option<Row> {
    if let Ok(numeric) = id.parse::<i64>() {
        db::one(conn, "SELECT * FROM items WHERE id = ?", [numeric])
    } else {
        db::one(conn, "SELECT * FROM items WHERE public_id = ?", [id])
    }
}

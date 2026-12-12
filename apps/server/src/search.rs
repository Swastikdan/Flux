//! FTS5 catalog search (`item_search`), rebuilt after scans and refreshed per
//! title after hydration or a manual match.

use std::sync::atomic::{AtomicBool, Ordering};

use rusqlite::Connection;

use crate::db::{self, RowExt};

static VERIFIED: AtomicBool = AtomicBool::new(false);

const ROW_SQL: &str = "SELECT i.id, i.name, i.sort_title, COALESCE(p.name, ''), COALESCE(m.overview, ''), COALESCE(m.genres, ''),
  COALESCE((SELECT group_concat(pp.name, ' ') FROM item_people ip JOIN people pp ON pp.id = ip.person_id WHERE ip.item_id = i.id), '')
  FROM items i LEFT JOIN items p ON p.id = i.parent_id LEFT JOIN item_metadata m ON m.item_id = i.id
  WHERE i.kind IN ('movie','series','episode')";

pub fn rebuild(conn: &Connection) {
    db::exec(conn, "DELETE FROM item_search", []);
    db::exec(
        conn,
        &format!(
            "INSERT INTO item_search(item_id, name, sort_title, parent_title, overview, genres, people) {ROW_SQL}"
        ),
        [],
    );
    VERIFIED.store(true, Ordering::Relaxed);
}

pub fn index_item(conn: &Connection, item_id: i64) {
    db::exec(conn, "DELETE FROM item_search WHERE item_id = ?", [item_id]);
    db::exec(
        conn,
        &format!(
            "INSERT INTO item_search(item_id, name, sort_title, parent_title, overview, genres, people) {ROW_SQL} AND i.id = ?"
        ),
        [item_id],
    );
}

pub fn invalidate() {
    VERIFIED.store(false, Ordering::Relaxed);
}

/// Rebuild lazily when an older database's index is out of step.
pub fn ensure(conn: &Connection) {
    if VERIFIED.load(Ordering::Relaxed) {
        return;
    }
    let count = |sql: &str| db::one(conn, sql, []).and_then(|r| r.i64("n")).unwrap_or(0);
    let items = count("SELECT COUNT(*) AS n FROM items WHERE kind IN ('movie','series','episode')");
    if items > 0 && items != count("SELECT COUNT(*) AS n FROM item_search") {
        rebuild(conn);
    }
    VERIFIED.store(true, Ordering::Relaxed);
}

fn terms(query: &str) -> Vec<String> {
    let folded: String = query
        .to_lowercase()
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect();
    folded
        .split_whitespace()
        .take(8)
        .map(String::from)
        .collect()
}

/// Each token is a prefix and all must match.
pub fn fts_query(query: &str) -> Option<String> {
    let t = terms(query);
    (!t.is_empty()).then(|| {
        t.iter()
            .map(|w| format!("\"{}\"*", w.replace('"', "\"\"")))
            .collect::<Vec<_>>()
            .join(" AND ")
    })
}

pub fn search_ids(conn: &Connection, query: &str, limit: i64, offset: i64) -> Vec<i64> {
    let Some(fts) = fts_query(query) else {
        return vec![];
    };
    db::all(conn, "SELECT item_id FROM item_search WHERE item_search MATCH ? ORDER BY bm25(item_search) LIMIT ? OFFSET ?", (fts, limit, offset))
        .iter()
        .filter_map(|r| r.i64("item_id"))
        .collect()
}

pub fn fallback_ids(conn: &Connection, query: &str, limit: i64, offset: i64) -> Vec<i64> {
    let like = format!("%{}%", query.trim());
    if like == "%%" {
        return vec![];
    }
    db::all(
        conn,
        "SELECT i.id AS item_id FROM items i LEFT JOIN items p ON p.id = i.parent_id LEFT JOIN item_metadata m ON m.item_id = i.id
         WHERE i.name LIKE ?1 OR p.name LIKE ?1 OR COALESCE(m.genres, '') LIKE ?1
            OR EXISTS (SELECT 1 FROM item_people ip JOIN people pp ON pp.id = ip.person_id WHERE ip.item_id = i.id AND pp.name LIKE ?1)
         ORDER BY CASE WHEN i.name LIKE ?1 THEN 0 WHEN p.name LIKE ?1 THEN 1 ELSE 2 END, i.sort_title
         LIMIT ?2 OFFSET ?3",
        (&like, limit, offset),
    )
    .iter()
    .filter_map(|r| r.i64("item_id"))
    .collect()
}

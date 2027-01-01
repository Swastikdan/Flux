//! FTS5 catalog search (`item_search`), rebuilt after scans and refreshed per
//! title after hydration or a manual match.

use std::sync::atomic::{AtomicBool, Ordering};

use rusqlite::Connection;

use crate::db::{self, RowExt};

static VERIFIED: AtomicBool = AtomicBool::new(false);

// FTS5 can seek by rowid. Keep it equal to item_id on every insert, as in migration 028.
const INSERT_SQL: &str = "INSERT INTO item_search(rowid, item_id, name, sort_title, parent_title, overview, genres, people)
SELECT i.id, i.id, i.name, i.sort_title, COALESCE(p.name, ''), COALESCE(m.overview, ''), COALESCE(m.genres, ''),
  COALESCE((SELECT group_concat(pp.name, ' ') FROM item_people ip JOIN people pp ON pp.id = ip.person_id WHERE ip.item_id = i.id), '')
FROM items i LEFT JOIN items p ON p.id = i.parent_id LEFT JOIN item_metadata m ON m.item_id = i.id
WHERE i.kind IN ('movie','series','episode')";

pub fn rebuild(conn: &Connection) {
    db::exec(conn, "DELETE FROM item_search", []);
    db::exec(conn, INSERT_SQL, []);
    VERIFIED.store(true, Ordering::Relaxed);
}

pub fn index_item(conn: &Connection, item_id: i64) {
    db::exec(conn, "DELETE FROM item_search WHERE rowid = ?", [item_id]);
    db::exec(conn, &format!("{INSERT_SQL} AND i.id = ?"), [item_id]);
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

// Apply at query time so changing visibility never requires rebuilding FTS.
pub const EXCLUDED_LIBRARIES: &str = "SELECT id FROM libraries
    WHERE CASE WHEN json_valid(settings) THEN json_extract(settings, '$.excludeFromSearch') END = 1";

pub fn search_ids(conn: &Connection, query: &str, limit: i64, offset: i64) -> Vec<i64> {
    let Some(fts) = fts_query(query) else {
        return vec![];
    };
    db::all(
        conn,
        &format!(
            "SELECT item_id FROM item_search JOIN items i ON i.id = item_search.rowid
        WHERE item_search MATCH ? AND i.library_id NOT IN ({EXCLUDED_LIBRARIES})
        ORDER BY bm25(item_search), item_id LIMIT ? OFFSET ?"
        ),
        (fts, limit, offset),
    )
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
        &format!("SELECT i.id AS item_id FROM items i LEFT JOIN items p ON p.id = i.parent_id LEFT JOIN item_metadata m ON m.item_id = i.id
         WHERE i.library_id NOT IN ({EXCLUDED_LIBRARIES}) AND (i.name LIKE ?1 OR p.name LIKE ?1 OR COALESCE(m.genres, '') LIKE ?1
            OR EXISTS (SELECT 1 FROM item_people ip JOIN people pp ON pp.id = ip.person_id WHERE ip.item_id = i.id AND pp.name LIKE ?1))
         ORDER BY CASE WHEN i.name LIKE ?1 THEN 0 WHEN p.name LIKE ?1 THEN 1 ELSE 2 END, i.sort_title, i.id
         LIMIT ?2 OFFSET ?3"),
        (&like, limit, offset),
    )
    .iter()
    .filter_map(|r| r.i64("item_id"))
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refresh_preserves_other_hits_after_upgrade_and_rebuild() -> rusqlite::Result<()> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(include_str!("../migrations/001_init.sql"))?;
        conn.execute_batch(include_str!("../migrations/019_search.sql"))?;
        // Legacy rowid 1 belongs to item 9. A direct delete without conversion
        // would erase the other movie and leave the stale name searchable.
        conn.execute_batch(
            "INSERT INTO libraries(id, name, type) VALUES (1, 'Movies', 'movies');
             INSERT INTO items(id, library_id, kind, name, sort_title) VALUES
               (1, 1, 'movie', 'Before', 'before'), (9, 1, 'movie', 'Keeper', 'keeper');
             INSERT INTO item_search(rowid, item_id, name) VALUES
               (1, 9, 'Keeper'), (2, 1, 'Before');",
        )?;
        conn.execute_batch(include_str!("../migrations/028_search_rowids.sql"))?;
        conn.execute_batch(include_str!("../migrations/030_library_settings.sql"))?;
        assert_eq!(search_ids(&conn, "before", 10, 0), vec![1]);
        for name in ["After", "Later"] {
            conn.execute(
                "UPDATE items SET name = ?1, sort_title = ?1 WHERE id = 1",
                [name],
            )?;
            index_item(&conn, 1);
            index_item(&conn, 1);
            assert_eq!(search_ids(&conn, name, 10, 0), vec![1]);
            assert_eq!(search_ids(&conn, "keeper", 10, 0), vec![9]);
            assert!(search_ids(&conn, "before", 10, 0).is_empty());
            rebuild(&conn);
            let keys: i64 = conn.query_row(
                "SELECT count(*) FROM item_search WHERE rowid = item_id",
                [],
                |row| row.get(0),
            )?;
            assert_eq!(keys, 2);
        }
        assert!(search_ids(&conn, "after", 10, 0).is_empty());
        conn.execute(
            "UPDATE libraries SET settings = ?",
            [r#"{"excludeFromSearch":true}"#],
        )?;
        assert!(search_ids(&conn, "keeper", 10, 0).is_empty());
        assert!(fallback_ids(&conn, "eeper", 10, 0).is_empty());
        conn.execute("UPDATE libraries SET settings = '{}'", [])?;
        assert_eq!(fallback_ids(&conn, "eeper", 10, 0), vec![9]);
        Ok(())
    }
}

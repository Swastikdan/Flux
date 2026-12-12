//! Multi-episode files (`S01E01-E02`) map later siblings back to one file.

use once_cell::sync::Lazy;
use regex::Regex;
use rusqlite::Connection;

use crate::db::{self, Row, RowExt};

pub fn parse_range(value: Option<&str>) -> Option<(i64, i64, i64)> {
    static RANGE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"(?i)S(\d+)\s*E(\d+)(?:\s*[-–E]+\s*E?(\d+))?").unwrap());
    let c = RANGE.captures(value?)?;
    let start: i64 = c[2].parse().ok()?;
    let end = c
        .get(3)
        .and_then(|m| m.as_str().parse().ok())
        .unwrap_or(start);
    Some((c[1].parse().ok()?, start, end.max(start)))
}

/// The item's own file, or a multi-episode file that covers it.
pub fn file_for_episode(conn: &Connection, item_id: i64) -> Option<Row> {
    if let Some(direct) = db::one(
        conn,
        "SELECT * FROM media_files WHERE item_id = ? AND unavailable = 0 ORDER BY height DESC, size DESC, id DESC LIMIT 1",
        [item_id],
    ) {
        return Some(direct);
    }
    let ep = db::one(
        conn,
        "SELECT parent_id, season_number, episode_number FROM items WHERE id = ? AND kind = 'episode'",
        [item_id],
    )?;
    let (parent, season, number) = (
        ep.i64("parent_id")?,
        ep.i64("season_number")?,
        ep.i64("episode_number")?,
    );
    db::all(
        conn,
        "SELECT f.* FROM media_files f JOIN items e ON e.id = f.item_id AND e.kind = 'episode'
         WHERE e.parent_id = ? AND e.season_number = ? AND f.episode_range IS NOT NULL AND f.unavailable = 0
         ORDER BY f.height DESC, f.size DESC, f.id DESC",
        (parent, season),
    )
    .into_iter()
    .find(|f| parse_range(f.str("episode_range").as_deref()).is_some_and(|(s, a, b)| s == season && a <= number && number <= b))
}

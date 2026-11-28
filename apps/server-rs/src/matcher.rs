//! TMDB matching entry point used by the scanner.
//!
//! The TMDB client and scoring are ported in a later step; until then a title
//! without a match is recorded as unmatched so it still appears in the library
//! and can be matched manually.

use std::path::Path;

use serde_json::json;

use crate::config;
use crate::db::{self, RowExt};
use crate::parse::Parsed;

pub async fn match_item(item_id: i64, _kind: &str, _parsed: &Parsed, _path: &Path, _nfo_id: Option<i64>) {
    let conn = db::conn();
    let Some(item) = db::one(&conn, "SELECT locked, match_status FROM items WHERE id=?", [item_id]) else { return };
    if item.truthy("locked") {
        return;
    }
    let reason = if config::get().tmdb_token.is_empty() { "TMDB unavailable: no TMDB token configured" } else { "no search results" };
    db::exec(&conn, "UPDATE items SET match_status='unmatched', score=NULL, tmdb_type=NULL, tmdb_id=NULL, reason=? WHERE id=?", (reason, item_id));
    crate::logger::write("debug", "matcher", "unmatched", Some(json!({ "itemId": item_id })));
}

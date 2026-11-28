//! Subtitle tracks for the play manifest. Extraction to WebVTT and the
//! `/api/subtitles` routes are ported in a later step; until then the
//! manifest lists no tracks rather than links that would fail.

use serde_json::Value;

use crate::db::Row;

pub fn tracks(_row: &Row) -> Vec<Value> {
    Vec::new()
}

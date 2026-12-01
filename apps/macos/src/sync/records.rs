//! Sync records: building the outgoing batch from the outbox, applying
//! remote records last-writer-wins, parking records for titles this Mac does
//! not have yet, and one push/pull [`round`].

use std::collections::HashMap;
use std::path::PathBuf;

use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::client::{Client, SyncError};
use super::keys::Index;
use super::{load, now_ms, store, State, STATE_SETTING};
use crate::catalog::{progress_key, Catalog, Mark, TitleKey};
use crate::media::Progress;

const MAX_CHANGES: usize = 500;
const MAX_PAGES: usize = 20;
const MAX_DEFERRED: i64 = 5000;
/// One bad response must not move the corrected clock by days.
const MAX_OFFSET_MS: i64 = 24 * 3600_000;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Record {
    pub(super) kind: String,
    pub(super) key: String,
    #[serde(default)]
    pub(super) value: Value,
    pub(super) updated_at: i64,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(super) deleted: bool,
    #[serde(default, skip_serializing)]
    pub(super) device_id: Option<String>,
}

impl Record {
    pub(super) fn id(&self) -> (String, String) {
        (self.kind.clone(), self.key.clone())
    }
    fn live(&self) -> Option<&Value> {
        (!self.deleted && !self.value.is_null()).then_some(&self.value)
    }
}

pub(super) struct Outgoing {
    local: String,
    stamp: i64,
    pub(super) record: Record,
}

fn progress_value(progress: &Progress) -> Value {
    json!({
        "position": (progress.position.max(0.0) * 10.0).round() / 10.0,
        "duration": (progress.duration > 0.0).then_some(progress.duration),
        "played": progress.watched(),
    })
}

/// Personal marks that sync, by record kind.
fn mark_of(kind: &str) -> Option<Mark> {
    match kind {
        "watchlist" => Some(Mark::Watchlist),
        "favorite" => Some(Mark::Favorite),
        "hidden" => Some(Mark::Hidden),
        _ => None,
    }
}

/// Last-writer-wins order shared with every client (`protocol.ts` `newer`).
fn newer(a: &Record, b: &Record) -> bool {
    if a.updated_at != b.updated_at {
        return a.updated_at > b.updated_at;
    }
    a.device_id.as_deref().unwrap_or("") > b.device_id.as_deref().unwrap_or("")
}

/// Edit time for history from before sync recorded one: loses to any known edit.
pub(super) const UNKNOWN_TIME: i64 = 1;

/// The outbox as records, oldest first: one per sync key, so an edit goes
/// out under a title's TMDB key and its name key. Edits with no sync key (a
/// file that is gone, a title with no name) are dropped from the outbox.
pub(super) fn outgoing(catalog: &Catalog, index: &Index, offset: i64) -> Vec<Outgoing> {
    let db = catalog.db_handle();
    let rows: Vec<(String, String, i64)> = {
        let db = db.lock();
        let Ok(mut stmt) = db.prepare("SELECT kind, local, updated_at FROM sync_outbox ORDER BY updated_at") else { return Vec::new() };
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map(|rows| rows.flatten().collect()).unwrap_or_default()
    };
    let personal = catalog.personal();
    let mut out: HashMap<(String, String), Outgoing> = HashMap::new();
    let mut unkeyed = Vec::new();
    for (kind, local, stamp) in rows {
        let title = || TitleKey::decode(&local);
        let (keys, value) = match kind.as_str() {
            "progress" => (
                index.progress_keys.get(&local),
                catalog.progress(std::path::Path::new(&local)).map(|p| progress_value(&p)),
            ),
            "rating" => (
                index.title_keys.get(&local),
                title().map(|t| personal.rating(&t)).filter(|r| (1..=5).contains(r)).map(|r| json!(r)),
            ),
            other => match mark_of(other) {
                Some(mark) => (index.title_keys.get(&local), title().filter(|t| personal.has(t, mark)).map(|_| Value::Bool(true))),
                None => (None, None),
            },
        };
        let Some(keys) = keys.filter(|keys| !keys.is_empty()) else {
            unkeyed.push((kind, local));
            continue;
        };
        // Seeded rows keep their real (possibly unknown) edit time; never shift those into the future.
        let updated_at = if stamp <= UNKNOWN_TIME { UNKNOWN_TIME } else { (stamp + offset).max(1) };
        for key in keys {
            let record = Record {
                deleted: value.is_none(),
                value: value.clone().unwrap_or(Value::Null),
                kind: kind.clone(),
                key: key.clone(),
                updated_at,
                device_id: None,
            };
            // Two copies of one title collapse into one record: the latest edit.
            match out.get(&(kind.clone(), key.clone())) {
                Some(existing) if existing.stamp >= stamp => {}
                _ => {
                    out.insert((kind.clone(), key.clone()), Outgoing { local: local.clone(), stamp, record });
                }
            }
        }
    }
    if !unkeyed.is_empty() {
        let db = db.lock();
        for (kind, local) in unkeyed {
            let _ = db.execute("DELETE FROM sync_outbox WHERE kind = ?1 AND local = ?2", params![kind, local]);
        }
    }
    let mut out: Vec<_> = out.into_values().collect();
    out.sort_by_key(|o| o.stamp);
    out
}

/// Queues every current watch state, mark and rating on sign-in, each with
/// its real edit time, so the backend keeps whichever device changed a title
/// last instead of whichever signed in last.
pub(super) fn seed(catalog: &Catalog) {
    let db = catalog.db_handle();
    let db = db.lock();
    let _ = db.execute(
        "INSERT OR IGNORE INTO sync_outbox(kind, local, updated_at) SELECT 'progress', path, MAX(updated * 1000, ?1) FROM progress",
        params![UNKNOWN_TIME],
    );
    let _ = db.execute(
        "INSERT OR IGNORE INTO sync_outbox(kind, local, updated_at)
         SELECT kind, title_key, MAX(created_at * 1000, ?1) FROM marks WHERE kind IN ('watchlist', 'favorite', 'hidden')",
        params![UNKNOWN_TIME],
    );
    let _ = db.execute(
        "INSERT OR IGNORE INTO sync_outbox(kind, local, updated_at) SELECT 'rating', title_key, ?1 FROM ratings",
        params![UNKNOWN_TIME],
    );
}

pub(super) fn outbox_len(catalog: &Catalog) -> usize {
    catalog.db_handle().lock().query_row("SELECT COUNT(*) FROM sync_outbox", [], |r| r.get::<_, i64>(0)).unwrap_or(0) as usize
}

/// Applies remote records to local files and titles; records for titles
/// not on this Mac are parked. Several records that land on one file or
/// title (its TMDB and name keys) resolve to the newest. Returns whether
/// anything local changed.
pub(super) fn apply(catalog: &Catalog, index: &Index, records: &[Record]) -> bool {
    let mut latest: HashMap<(String, String), &Record> = HashMap::new();
    for record in records {
        match latest.get(&record.id()) {
            Some(previous) if !newer(record, previous) => {}
            _ => {
                latest.insert(record.id(), record);
            }
        }
    }
    let mut files: HashMap<PathBuf, &Record> = HashMap::new();
    let mut titles: HashMap<(String, TitleKey), &Record> = HashMap::new();
    let mut parked: Vec<&Record> = Vec::new();
    let mut landed: Vec<&Record> = Vec::new();
    for record in latest.values().copied() {
        let kind = record.kind.as_str();
        let found = if kind == "progress" {
            index.paths.get(&record.key).map(|paths| {
                for path in paths {
                    if files.get(path).is_none_or(|held| newer(record, held)) {
                        files.insert(path.clone(), record);
                    }
                }
            })
        } else if kind == "rating" || mark_of(kind).is_some() {
            index.titles.get(&record.key).map(|keys| {
                for title in keys {
                    let target = (record.kind.clone(), title.clone());
                    if titles.get(&target).is_none_or(|held| newer(record, held)) {
                        titles.insert(target, record);
                    }
                }
            })
        } else {
            Some(()) // a kind this Mac does not use: nothing to do, nothing to park
        };
        if found.is_some() { landed.push(record) } else { parked.push(record) }
    }

    let db = catalog.db_handle();
    let db = db.lock();
    let mut changed = false;
    for (path, record) in files {
        changed |= apply_progress(&db, &path, record);
    }
    for ((kind, title), record) in titles {
        let encoded = title.encode();
        let count = if kind == "rating" {
            match record.live().and_then(Value::as_u64).filter(|r| (1..=5).contains(r)) {
                Some(rating) => db.execute(
                    "INSERT INTO ratings(title_key, rating) VALUES (?1, ?2)
                     ON CONFLICT(title_key) DO UPDATE SET rating = excluded.rating WHERE ratings.rating <> excluded.rating",
                    params![encoded, rating as i64],
                ),
                None => db.execute("DELETE FROM ratings WHERE title_key = ?1", params![encoded]),
            }
        } else {
            let mark = mark_of(&kind).map(Mark::as_str).unwrap_or_default();
            if record.live() == Some(&Value::Bool(true)) {
                db.execute(
                    "INSERT OR IGNORE INTO marks(title_key, kind, created_at) VALUES (?1, ?2, ?3)",
                    params![encoded, mark, (record.updated_at / 1000).max(1)],
                )
            } else {
                db.execute("DELETE FROM marks WHERE title_key = ?1 AND kind = ?2", params![encoded, mark])
            }
        };
        changed |= count.unwrap_or(0) > 0;
    }
    for record in landed {
        let _ = db.execute("DELETE FROM sync_deferred WHERE kind = ?1 AND key = ?2", params![record.kind, record.key]);
    }
    for record in parked {
        let value = record.live().map(Value::to_string);
        let _ = db.execute(
            "INSERT INTO sync_deferred(kind, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(kind, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
             WHERE excluded.updated_at >= sync_deferred.updated_at",
            params![record.kind, record.key, value, record.updated_at],
        );
    }
    let _ = db.execute(
        "DELETE FROM sync_deferred WHERE rowid IN (SELECT rowid FROM sync_deferred ORDER BY updated_at DESC LIMIT -1 OFFSET ?1)",
        params![MAX_DEFERRED],
    );
    changed
}

fn apply_progress(db: &rusqlite::Connection, path: &std::path::Path, record: &Record) -> bool {
    let key = progress_key(path);
    let local: Option<(f64, f64, i64)> = db
        .query_row("SELECT position, duration, updated FROM progress WHERE key = ?1", params![key], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()
        .ok()
        .flatten();
    // This Mac's own later edit wins over an older remote one.
    if local.is_some_and(|(_, _, updated)| updated.saturating_mul(1000) > record.updated_at) {
        return false;
    }
    let Some(value) = record.live() else {
        return db.execute("DELETE FROM progress WHERE key = ?1", params![key]).unwrap_or(0) > 0;
    };
    let position = value.get("position").and_then(Value::as_f64).filter(|p| p.is_finite() && *p >= 0.0);
    let played = value.get("played").and_then(Value::as_bool);
    let (Some(position), Some(played)) = (position, played) else { return false };
    let duration = value
        .get("duration")
        .and_then(Value::as_f64)
        .filter(|d| d.is_finite() && *d > 0.0)
        .or(local.map(|(_, d, _)| d).filter(|d| *d > 0.0))
        .unwrap_or(1.0);
    // Played elsewhere: finished here too, whatever the stored position.
    let position = if played { position.max(duration) } else { position.min(duration) };
    if local.is_some_and(|(p, d, _)| (p - position).abs() < 1.0 && (d - duration).abs() < 1.0) {
        return false;
    }
    db.execute(
        "INSERT INTO progress(key, path, position, duration, updated) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(key) DO UPDATE SET position = excluded.position, duration = excluded.duration, updated = excluded.updated",
        params![key, path.display().to_string(), position, duration, record.updated_at / 1000],
    )
    .unwrap_or(0)
        > 0
}

pub(super) fn deferred(catalog: &Catalog) -> Vec<Record> {
    let db = catalog.db_handle();
    let db = db.lock();
    let Ok(mut stmt) = db.prepare("SELECT kind, key, value, updated_at FROM sync_deferred") else { return Vec::new() };
    stmt.query_map([], |r| {
        let value: Option<String> = r.get(2)?;
        let value = value.and_then(|v| serde_json::from_str(&v).ok()).unwrap_or(Value::Null);
        Ok(Record { kind: r.get(0)?, key: r.get(1)?, deleted: value.is_null(), value, updated_at: r.get(3)?, device_id: None })
    })
    .map(|rows| rows.flatten().collect())
    .unwrap_or_default()
}

/// One sync: retry parked records, then push the outbox and pull remote
/// changes until the backend has nothing more. Returns whether local data
/// changed.
pub(super) fn round(catalog: &Catalog, client: &Client) -> Result<bool, SyncError> {
    let index = Index::build(catalog);
    let waiting: Vec<Record> = deferred(catalog).into_iter().filter(|r| match r.kind.as_str() {
        "progress" => index.paths.contains_key(&r.key),
        kind if kind == "rating" || mark_of(kind).is_some() => index.titles.contains_key(&r.key),
        _ => false,
    }).collect();
    let mut changed = !waiting.is_empty() && apply(catalog, &index, &waiting);
    for _ in 0..MAX_PAGES {
        let mut state: State = load(catalog, STATE_SETTING).unwrap_or_default();
        let batch: Vec<Outgoing> = outgoing(catalog, &index, state.clock_offset).into_iter().take(MAX_CHANGES).collect();
        let changes: Vec<&Record> = batch.iter().map(|o| &o.record).collect();
        let sent_at = now_ms();
        let response = client.call("POST", "/v1/sync", Some(json!({ "cursor": state.cursor, "changes": changes, "limit": MAX_CHANGES })))?;
        let received_at = now_ms();
        let invalid = || SyncError::new(0, "The sync server sent an invalid response.");
        let cursor = response.get("cursor").and_then(Value::as_str).ok_or_else(invalid)?.to_string();
        let incoming: Vec<Record> = serde_json::from_value(response.get("changes").cloned().ok_or_else(invalid)?).map_err(|_| invalid())?;
        if let Some(server) = response.get("serverTime").and_then(Value::as_f64) {
            let offset = server as i64 - (sent_at + received_at) / 2;
            state.clock_offset = offset.clamp(-MAX_OFFSET_MS, MAX_OFFSET_MS);
        }
        // Drop what was sent unless it was edited again while in flight.
        {
            let db = catalog.db_handle();
            let db = db.lock();
            for sent in &batch {
                let _ = db.execute(
                    "DELETE FROM sync_outbox WHERE kind = ?1 AND local = ?2 AND updated_at = ?3",
                    params![sent.record.kind, sent.local, sent.stamp],
                );
            }
        }
        // A local edit still waiting wins over an older remote record.
        let pending: HashMap<(String, String), i64> = outgoing(catalog, &index, state.clock_offset)
            .into_iter()
            .map(|o| (o.record.id(), o.record.updated_at))
            .collect();
        let incoming: Vec<Record> = incoming
            .into_iter()
            .filter(|remote| pending.get(&remote.id()).is_none_or(|local| *local <= remote.updated_at))
            .collect();
        changed |= apply(catalog, &index, &incoming);
        state.cursor = Some(cursor);
        state.last_sync_at = Some(received_at);
        store(catalog, STATE_SETTING, &state);
        let more = response.get("more").and_then(Value::as_bool).unwrap_or(false);
        let accepted = response.get("accepted").and_then(Value::as_u64).unwrap_or(0);
        if !more && (outbox_len(catalog) == 0 || accepted == 0) {
            break;
        }
    }
    Ok(changed)
}

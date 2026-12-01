//! `POST /sync/v1/sync`: validate pushed records, apply them last-writer-wins
//! and return everything other devices wrote since the cursor.

use std::collections::HashMap;

use axum::body::Bytes;
use axum::response::Response;
use rusqlite::{Connection, OptionalExtension};
use serde_json::{Value, json};

use super::{MAX_CHANGES, MAX_FUTURE_MS, MAX_KEY_LENGTH, MAX_PULL, MAX_VALUE_BYTES, Principal, limit, now_ms, principal, read_json};
use crate::db;
use crate::http::{Ctx, api_error, ok};

pub(super) async fn sync(ctx: Ctx, body: Bytes) -> Response {
    let principal = match principal(&ctx) { Ok(p) => p, Err(r) => return r };
    if let Err(r) = limit(&format!("sync:{}", principal.user_id), 120) { return r }
    let body = match read_json(&body) { Ok(b) => b, Err(r) => return r };
    let cursor = match parse_cursor(body.get("cursor")) { Some(c) => c, None => return api_error("Invalid cursor.", 400) };
    let pull_limit = body.get("limit").and_then(Value::as_f64).filter(|n| *n >= 1.0).map(|n| (n as i64).min(MAX_PULL)).unwrap_or(500);
    let changes = body.get("changes").and_then(Value::as_array).cloned().unwrap_or_default();
    if changes.len() > MAX_CHANGES {
        return api_error(&format!("Send at most {MAX_CHANGES} changes per request."), 413);
    }
    let result = tokio::task::spawn_blocking(move || {
        let mut conn = db::conn();
        apply(&mut conn, &principal, cursor, pull_limit, &changes, now_ms())
    })
    .await;
    match result {
        Ok(Ok(body)) => ok(body),
        _ => api_error("The sync server hit an error. Try again.", 500),
    }
}

fn parse_cursor(input: Option<&Value>) -> Option<i64> {
    match input {
        None | Some(Value::Null) => Some(0),
        Some(Value::String(s)) if s.is_empty() => Some(0),
        Some(Value::String(s)) if s.len() <= 15 && s.bytes().all(|b| b.is_ascii_digit()) => s.parse().ok(),
        _ => None,
    }
}

/// A valid pushed record: (kind, key, value JSON or None for a tombstone, updatedAt).
fn valid_record(record: &Value, now: i64) -> Option<(String, String, Option<String>, i64)> {
    let r = record.as_object()?;
    let kind = r.get("kind")?.as_str()?;
    let mut chars = kind.chars();
    let kind_ok = kind.len() <= 32
        && chars.next().is_some_and(|c| c.is_ascii_lowercase())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-');
    let key = r.get("key")?.as_str()?;
    let updated_at = r.get("updatedAt")?.as_f64().filter(|n| n.is_finite() && *n > 0.0)?;
    let deleted = match r.get("deleted") {
        None => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => return None,
    };
    if !kind_ok || key.is_empty() || key.chars().count() > MAX_KEY_LENGTH {
        return None;
    }
    let value = if deleted {
        None
    } else {
        let text = serde_json::to_string(r.get("value")?).ok()?;
        if text.len() > MAX_VALUE_BYTES {
            return None;
        }
        Some(text)
    };
    Some((kind.to_string(), key.to_string(), value, (updated_at.floor() as i64).min(now + MAX_FUTURE_MS)))
}

fn record(row: &rusqlite::Row) -> rusqlite::Result<(i64, Value)> {
    let value: Option<String> = row.get("value")?;
    let deleted: i64 = row.get("deleted")?;
    let mut out = json!({
        "kind": row.get::<_, String>("kind")?,
        "key": row.get::<_, String>("key")?,
        "value": if deleted != 0 { Value::Null } else { value.and_then(|v| serde_json::from_str(&v).ok()).unwrap_or(Value::Null) },
        "updatedAt": row.get::<_, i64>("updated_at")?,
        "deviceId": row.get::<_, String>("device_id")?,
    });
    if deleted != 0 {
        out["deleted"] = json!(true);
    }
    Ok((row.get("seq")?, out))
}

/// Push and pull in one transaction. Last writer wins on (updatedAt, deviceId).
fn apply(conn: &mut Connection, who: &Principal, cursor: i64, pull_limit: i64, input: &[Value], now: i64) -> rusqlite::Result<Value> {
    // Validate, clamp and de-duplicate (newest wins within one request).
    let mut order: Vec<(String, String)> = Vec::new();
    let mut pending: HashMap<(String, String), (Option<String>, i64)> = HashMap::new();
    for candidate in input {
        let Some((kind, key, value, updated_at)) = valid_record(candidate, now) else { continue };
        let id = (kind, key);
        match pending.get(&id) {
            Some((_, previous)) if *previous >= updated_at => continue,
            Some(_) => {}
            None => order.push(id.clone()),
        }
        pending.insert(id, (value, updated_at));
    }

    let tx = conn.transaction()?;
    tx.execute("INSERT OR IGNORE INTO sync_users (user_id, seq) VALUES (?, 0)", [who.user_id])?;
    let mut accepted = 0;
    let mut rejected = Vec::new();
    for id in &order {
        let (value, updated_at) = &pending[id];
        let current: Option<(i64, String)> = tx
            .query_row("SELECT updated_at, device_id FROM sync_records WHERE user_id = ? AND kind = ? AND key = ?", (who.user_id, &id.0, &id.1), |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        let wins = current.as_ref().is_none_or(|(at, device)| *updated_at > *at || (*updated_at == *at && who.device_id.as_str() > device.as_str()));
        if !wins {
            // Send the winner back when the pull below would not include it.
            let winner = tx
                .query_row(
                    "SELECT kind, key, value, deleted, updated_at, device_id, seq FROM sync_records
                     WHERE user_id = ? AND kind = ? AND key = ? AND device_id <> ? AND seq <= ?",
                    (who.user_id, &id.0, &id.1, &who.device_id, cursor),
                    record,
                )
                .optional()?;
            rejected.extend(winner.map(|(_, r)| r));
            continue;
        }
        let seq: i64 = tx.query_row("UPDATE sync_users SET seq = seq + 1 WHERE user_id = ? RETURNING seq", [who.user_id], |r| r.get(0))?;
        tx.execute(
            "INSERT INTO sync_records (user_id, kind, key, value, deleted, updated_at, device_id, seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (user_id, kind, key) DO UPDATE SET value = excluded.value, deleted = excluded.deleted,
               updated_at = excluded.updated_at, device_id = excluded.device_id, seq = excluded.seq",
            (who.user_id, &id.0, &id.1, value, value.is_none() as i64, updated_at, &who.device_id, seq),
        )?;
        accepted += 1;
    }
    let mut pulled = {
        let mut stmt = tx.prepare(
            "SELECT kind, key, value, deleted, updated_at, device_id, seq FROM sync_records
             WHERE user_id = ? AND seq > ? AND device_id <> ? ORDER BY seq LIMIT ?",
        )?;
        stmt.query_map((who.user_id, cursor, &who.device_id, pull_limit + 1), record)?.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let head: i64 = tx.query_row("SELECT seq FROM sync_users WHERE user_id = ?", [who.user_id], |r| r.get(0))?;
    tx.commit()?;
    let more = pulled.len() as i64 > pull_limit;
    pulled.truncate(pull_limit as usize);
    let next = if more { pulled.last().map(|(seq, _)| *seq).unwrap_or(cursor) } else { head.max(cursor) };
    let mut changes: Vec<Value> = pulled.into_iter().map(|(_, r)| r).collect();
    changes.extend(rejected);
    Ok(json!({ "cursor": next.to_string(), "changes": changes, "accepted": accepted, "more": more, "serverTime": now_ms() }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE users (id INTEGER PRIMARY KEY); INSERT INTO users (id) VALUES (1);").unwrap();
        conn.execute_batch(include_str!("../../../migrations/026_sync.sql")).unwrap();
        conn
    }

    fn who(device: &str) -> Principal {
        Principal { user_id: 1, auth_device: 1, device_id: device.into() }
    }

    fn change(key: &str, value: Value, at: i64) -> Value {
        json!({ "kind": "watchlist", "key": key, "value": value, "updatedAt": at })
    }

    const NOW: i64 = 1_764_480_000_000;

    #[test]
    fn pushes_reach_other_devices_but_not_the_writer() {
        let mut db = conn();
        let pushed = apply(&mut db, &who("device-a"), 0, 500, &[change("tmdb:tv:1", json!(true), NOW)], NOW).unwrap();
        assert_eq!(pushed["accepted"], 1);
        assert_eq!(pushed["changes"].as_array().unwrap().len(), 0);
        let pulled = apply(&mut db, &who("device-b"), 0, 500, &[], NOW).unwrap();
        assert_eq!(pulled["changes"][0]["key"], "tmdb:tv:1");
        assert_eq!(pulled["changes"][0]["deviceId"], "device-a");
        let again = apply(&mut db, &who("device-b"), pulled["cursor"].as_str().unwrap().parse().unwrap(), 500, &[], NOW).unwrap();
        assert_eq!(again["changes"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn older_write_loses_and_gets_the_winner_back() {
        let mut db = conn();
        apply(&mut db, &who("device-a"), 0, 500, &[change("k", json!(true), NOW)], NOW).unwrap();
        let b = apply(&mut db, &who("device-b"), 0, 500, &[], NOW).unwrap();
        let cursor = b["cursor"].as_str().unwrap().parse().unwrap();
        let stale = json!({ "kind": "watchlist", "key": "k", "value": null, "deleted": true, "updatedAt": NOW - 1 });
        let lost = apply(&mut db, &who("device-b"), cursor, 500, &[stale], NOW).unwrap();
        assert_eq!(lost["accepted"], 0);
        assert_eq!(lost["changes"][0]["value"], true);
        // Ties go to the larger device id.
        let tie = apply(&mut db, &who("device-z"), cursor, 500, &[change("k", json!(false), NOW)], NOW).unwrap();
        assert_eq!(tie["accepted"], 1);
    }

    #[test]
    fn tombstones_future_clamp_and_invalid_records() {
        let mut db = conn();
        let input = [
            json!({ "kind": "watchlist", "key": "gone", "deleted": true, "updatedAt": NOW }),
            change("future", json!(true), NOW + 3_600_000),
            json!({ "kind": "Bad", "key": "x", "value": 1, "updatedAt": NOW }),
            json!({ "kind": "watchlist", "key": "", "value": 1, "updatedAt": NOW }),
        ];
        assert_eq!(apply(&mut db, &who("device-a"), 0, 500, &input, NOW).unwrap()["accepted"], 2);
        let pulled = apply(&mut db, &who("device-b"), 0, 500, &[], NOW).unwrap();
        let changes = pulled["changes"].as_array().unwrap();
        assert_eq!(changes[0]["deleted"], true);
        assert_eq!(changes[1]["updatedAt"], NOW + MAX_FUTURE_MS);
    }

    #[test]
    fn pulls_page_with_more() {
        let mut db = conn();
        let input: Vec<Value> = (0..5).map(|i| change(&format!("k{i}"), json!(true), NOW)).collect();
        apply(&mut db, &who("device-a"), 0, 500, &input, NOW).unwrap();
        let first = apply(&mut db, &who("device-b"), 0, 2, &[], NOW).unwrap();
        assert_eq!(first["more"], true);
        assert_eq!(first["cursor"], "2");
        let rest = apply(&mut db, &who("device-b"), 2, 10, &[], NOW).unwrap();
        assert_eq!(rest["more"], false);
        assert_eq!(rest["changes"].as_array().unwrap().len(), 3);
        assert_eq!(rest["cursor"], "5");
    }

    #[test]
    fn cursors_parse() {
        assert_eq!(parse_cursor(Some(&json!("12"))), Some(12));
        assert_eq!(parse_cursor(Some(&json!(12))), None);
    }
}

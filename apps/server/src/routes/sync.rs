//! `/sync/v1/*`: the Flux Sync protocol (docs/SYNC.md) for this server's own
//! accounts, so clients can sync progress and lists without a separate
//! backend. A sync credential is an ordinary Flux device token: device sign-in
//! mints one for the signed-in user, and it shows up under Settings → Devices.

use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::body::Bytes;
use axum::extract::Path;
use axum::response::Response;
use axum::routing::{any, delete, get, post};
use axum::Router;
use rand::Rng;
use rusqlite::{Connection, OptionalExtension};
use serde_json::{Map, Value, json};

use crate::auth;
use crate::db;
use crate::http::{Ctx, api_error, ok};

const PROTOCOL: u32 = 1;
const MAX_BODY: usize = 1024 * 1024;
const MAX_CHANGES: usize = 500;
const MAX_VALUE_BYTES: usize = 16 * 1024;
const MAX_KEY_LENGTH: usize = 256;
const MAX_PULL: i64 = 1000;
const CODE_TTL_MS: i64 = 10 * 60_000;
const POLL_INTERVAL: i64 = 5;
/// Future timestamps are clamped so one device with a fast clock cannot win forever.
const MAX_FUTURE_MS: i64 = 5 * 60_000;
const USER_CODE_ALPHABET: &[u8] = b"BCDFGHJKLMNPQRSTVWXZ";

pub fn routes(ui: bool) -> Router {
    Router::new()
        .route("/sync", get(move |ctx: Ctx| info(ctx, ui)))
        .route("/sync/v1/info", get(move |ctx: Ctx| info(ctx, ui)))
        .route("/sync/v1/device/start", post(move |ctx: Ctx, body: Bytes| device_start(ctx, body, ui)))
        .route("/sync/v1/device/approve", post(device_approve))
        .route("/sync/v1/device/token", post(device_token))
        .route("/sync/v1/sync", post(sync))
        .route("/sync/v1/devices", get(list_devices))
        .route("/sync/v1/devices/{id}", delete(revoke_device))
        .route("/sync/v1/account", delete(delete_account))
        .route("/sync/{*rest}", any(|| async { api_error("Not found.", 404) }))
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Same rule as `/api/`: credentials only travel over HTTPS off this machine.
fn require_https(ctx: &Ctx) -> Result<(), Response> {
    if ctx.https || ctx.is_direct_loopback() { Ok(()) } else { Err(api_error("Use the server’s HTTPS address to sync.", 426)) }
}

fn read_json(body: &Bytes) -> Result<Map<String, Value>, Response> {
    if body.len() > MAX_BODY {
        return Err(api_error("Request body is too large.", 413));
    }
    if body.is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_slice(body) {
        Ok(Value::Object(map)) => Ok(map),
        _ => Err(api_error("Request body must be a JSON object.", 400)),
    }
}

fn limit(key: &str, per_minute: usize) -> Result<(), Response> {
    if auth::allowed(key, per_minute) { Ok(()) } else { Err(api_error("Too many requests. Try again shortly.", 429)) }
}

/// Who a sync request acts for.
struct Principal {
    user_id: i64,
    /// `auth_devices.id` of the credential, for revoking and `current`.
    auth_device: i64,
    /// Writer id stored on records: the client's `Flux-Device-Id`, else the credential's.
    device_id: String,
}

fn device_label(auth_device: i64) -> String {
    format!("fx_{auth_device}")
}

fn principal(ctx: &Ctx) -> Result<Principal, Response> {
    require_https(ctx)?;
    let device = ctx.token().and_then(|t| auth::verify(&t, ctx.remote_ip().as_deref()));
    let Some(device) = device else { return Err(api_error("Sign in again to keep syncing.", 401)) };
    let header = ctx.header("flux-device-id").filter(|id| {
        (8..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    });
    Ok(Principal {
        user_id: device.user_id,
        auth_device: device.id,
        device_id: header.map(String::from).unwrap_or_else(|| device_label(device.id)),
    })
}

// --- Info and device sign-in ------------------------------------------------------

/// The published address when one is set, so link pages work away from home.
fn public_origin(ctx: &Ctx) -> String {
    crate::config::public_url().unwrap_or_else(|| ctx.origin())
}

async fn info(ctx: Ctx, ui: bool) -> Response {
    let mut body = json!({
        "protocol": PROTOCOL,
        "name": "Flux Server",
        "auth": if ui { json!(["device", "token"]) } else { json!(["token"]) },
        "limits": { "maxChanges": MAX_CHANGES, "maxValueBytes": MAX_VALUE_BYTES, "maxKeyLength": MAX_KEY_LENGTH },
    });
    if ui {
        body["linkUrl"] = json!(format!("{}/link", public_origin(&ctx)));
    }
    ok(body)
}

fn user_code() -> String {
    let mut rng = rand::thread_rng();
    let letters: String = (0..8).map(|_| USER_CODE_ALPHABET[rng.gen_range(0..USER_CODE_ALPHABET.len())] as char).collect();
    format!("{}-{}", &letters[..4], &letters[4..])
}

fn normalize_user_code(input: Option<&Value>) -> Option<String> {
    let raw: String = input?.as_str()?.to_ascii_uppercase().chars().filter(|c| c.is_ascii_uppercase()).collect();
    (raw.len() == 8).then(|| format!("{}-{}", &raw[..4], &raw[4..]))
}

fn clean_name(input: Option<&Value>) -> String {
    let name: String = input.and_then(Value::as_str).unwrap_or("").chars().filter(|c| !c.is_control()).collect::<String>().trim().chars().take(64).collect();
    if name.is_empty() { "Flux device".into() } else { name }
}

async fn device_start(ctx: Ctx, body: Bytes, ui: bool) -> Response {
    if !ui {
        return api_error("Device sign-in needs the server’s web UI.", 404);
    }
    if let Err(r) = require_https(&ctx) { return r }
    if let Err(r) = limit(&format!("sync-start:{}", ctx.remote_ip().unwrap_or_default()), 10) { return r }
    let body = match read_json(&body) { Ok(b) => b, Err(r) => return r };
    let device_code = auth::new_token();
    let name = clean_name(body.get("name"));
    let now = now_ms();
    let conn = db::conn();
    db::exec(&conn, "DELETE FROM sync_device_codes WHERE expires_at < ?", [now]);
    let mut code = None;
    for _ in 0..3 {
        let candidate = user_code();
        let inserted = conn.execute(
            "INSERT INTO sync_device_codes (device_code_hash, user_code, name, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
            (auth::hash(&device_code), &candidate, &name, now, now + CODE_TTL_MS),
        );
        if inserted.is_ok() {
            code = Some(candidate);
            break;
        }
    }
    drop(conn);
    let Some(code) = code else { return api_error("Could not start sign-in. Try again.", 500) };
    let verification_uri = format!("{}/link", public_origin(&ctx));
    ok(json!({
        "deviceCode": device_code,
        "userCode": code,
        "verificationUri": verification_uri,
        "verificationUriComplete": format!("{verification_uri}?code={}", urlencoding::encode(&code)),
        "interval": POLL_INTERVAL,
        "expiresIn": CODE_TTL_MS / 1000,
    }))
}

/// A signed-in Flux user (web session cookie or bearer) approves a code.
async fn device_approve(ctx: Ctx, body: Bytes) -> Response {
    if let Err(r) = require_https(&ctx) { return r }
    let device = ctx.token().and_then(|t| auth::verify(&t, ctx.remote_ip().as_deref()));
    let Some(device) = device else { return api_error("Sign in to approve this device.", 401) };
    if let Err(r) = limit(&format!("sync-approve:{}", device.user_id), 10) { return r }
    let body = match read_json(&body) { Ok(b) => b, Err(r) => return r };
    let Some(code) = normalize_user_code(body.get("userCode")) else {
        return api_error("Enter the 8-letter code shown on your device.", 400);
    };
    let conn = db::conn();
    let name: Option<String> = conn
        .query_row(
            "UPDATE sync_device_codes SET user_id = ? WHERE user_code = ? AND expires_at >= ? AND user_id IS NULL RETURNING name",
            (device.user_id, &code, now_ms()),
            |r| r.get(0),
        )
        .optional()
        .unwrap_or(None);
    match name {
        Some(name) => ok(json!({ "ok": true, "name": name })),
        None => api_error("That code is invalid or has expired. Start again on your device.", 404),
    }
}

async fn device_token(ctx: Ctx, body: Bytes) -> Response {
    if let Err(r) = require_https(&ctx) { return r }
    if let Err(r) = limit(&format!("sync-poll:{}", ctx.remote_ip().unwrap_or_default()), 30) { return r }
    let body = match read_json(&body) { Ok(b) => b, Err(r) => return r };
    let Some(device_code) = body.get("deviceCode").and_then(Value::as_str).filter(|c| (20..=128).contains(&c.len())) else {
        return api_error("Invalid device code.", 400);
    };
    let hash = auth::hash(device_code);
    let row: Option<(Option<i64>, String, i64)> = {
        let conn = db::conn();
        conn.query_row("SELECT user_id, name, expires_at FROM sync_device_codes WHERE device_code_hash = ?", [&hash], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .optional()
        .unwrap_or(None)
    };
    let Some((user_id, name, expires_at)) = row else { return api_error("This sign-in code expired. Start again.", 410) };
    if expires_at < now_ms() {
        return api_error("This sign-in code expired. Start again.", 410);
    }
    let Some(user_id) = user_id else { return api_error("authorization_pending", 428) };
    // Delete first: a code mints exactly one credential.
    let removed = {
        let conn = db::conn();
        conn.execute("DELETE FROM sync_device_codes WHERE device_code_hash = ? AND user_id = ?", (&hash, user_id)).unwrap_or(0)
    };
    if removed == 0 {
        return api_error("This sign-in code was already used.", 410);
    }
    match auth::create_device(&name, ctx.remote_ip().as_deref(), user_id) {
        Ok(issued) => ok(json!({ "token": issued.token, "deviceId": device_label(issued.device.id), "userId": format!("flux:{user_id}") })),
        Err(_) => api_error("This account can no longer sign in.", 403),
    }
}

// --- Sync ----------------------------------------------------------------------------

async fn sync(ctx: Ctx, body: Bytes) -> Response {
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

// --- Devices and account ---------------------------------------------------------------

async fn list_devices(ctx: Ctx) -> Response {
    let principal = match principal(&ctx) { Ok(p) => p, Err(r) => return r };
    let conn = db::conn();
    let devices: Vec<Value> = db::all(
        &conn,
        "SELECT id, name, CAST(strftime('%s', created_at) AS INTEGER) * 1000 AS created,
                CAST(strftime('%s', last_seen) AS INTEGER) * 1000 AS seen
         FROM auth_devices WHERE user_id = ? AND revoked = 0 AND expires_at > datetime('now') ORDER BY created_at DESC",
        [principal.user_id],
    )
    .iter()
    .map(|row| {
        let id = row.get("id").and_then(Value::as_i64).unwrap_or(0);
        json!({
            "id": device_label(id),
            "name": row.get("name").cloned().unwrap_or(Value::Null),
            "createdAt": row.get("created").cloned().unwrap_or(Value::Null),
            "lastSeenAt": row.get("seen").cloned().unwrap_or(Value::Null),
            "current": id == principal.auth_device,
        })
    })
    .collect();
    ok(json!({ "devices": devices }))
}

async fn revoke_device(ctx: Ctx, Path(id): Path<String>) -> Response {
    let principal = match principal(&ctx) { Ok(p) => p, Err(r) => return r };
    let target = if id == "current" { Some(principal.auth_device) } else { id.strip_prefix("fx_").and_then(|n| n.parse::<i64>().ok()) };
    if let Some(target) = target {
        db::exec(&db::conn(), "UPDATE auth_devices SET revoked = 1 WHERE id = ? AND user_id = ?", (target, principal.user_id));
    }
    ok(json!({ "ok": true }))
}

/// Deletes this account's synced records. The Flux account and its devices stay.
async fn delete_account(ctx: Ctx) -> Response {
    let principal = match principal(&ctx) { Ok(p) => p, Err(r) => return r };
    let conn = db::conn();
    db::exec(&conn, "DELETE FROM sync_records WHERE user_id = ?", [principal.user_id]);
    db::exec(&conn, "DELETE FROM sync_users WHERE user_id = ?", [principal.user_id]);
    db::exec(&conn, "DELETE FROM sync_device_codes WHERE user_id = ?", [principal.user_id]);
    ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE users (id INTEGER PRIMARY KEY); INSERT INTO users (id) VALUES (1);").unwrap();
        conn.execute_batch(include_str!("../../migrations/026_sync.sql")).unwrap();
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
    fn user_codes_normalize() {
        assert_eq!(normalize_user_code(Some(&json!("bkmt qrzd"))), Some("BKMT-QRZD".into()));
        assert_eq!(normalize_user_code(Some(&json!("BKMT"))), None);
        assert_eq!(parse_cursor(Some(&json!("12"))), Some(12));
        assert_eq!(parse_cursor(Some(&json!(12))), None);
    }
}

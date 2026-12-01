//! `/sync/v1/*`: the Flux Sync protocol (docs/SYNC.md) for this server's own
//! accounts, so clients can sync progress and lists without a separate
//! backend. A sync credential is an ordinary Flux device token: device sign-in
//! mints one for the signed-in user, and it shows up under Settings → Devices.

//!
//! [`device`] handles device sign-in codes, [`records`] the push/pull sync
//! itself; this module holds shared request helpers, info and device/account
//! management.

mod device;
mod records;

use std::time::{SystemTime, UNIX_EPOCH};

use axum::body::Bytes;
use axum::extract::Path;
use axum::response::Response;
use axum::routing::{any, delete, get, post};
use axum::Router;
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
        .route("/sync/v1/device/start", post(move |ctx: Ctx, body: Bytes| device::device_start(ctx, body, ui)))
        .route("/sync/v1/device/approve", post(device::device_approve))
        .route("/sync/v1/device/token", post(device::device_token))
        .route("/sync/v1/sync", post(records::sync))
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

//! Device tokens, pairing codes and session cookies. Only SHA-256 hashes of
//! tokens and codes are stored.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use axum::http::HeaderMap;
use base64::Engine;
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use rand::{Rng, RngCore};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::accounts::{self, User};
use crate::db::{self, Row, RowExt};
use crate::http::Ctx;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: i64,
    pub user_id: i64,
    pub device_id: Option<String>,
    pub name: String,
    pub created_at: String,
    pub last_seen: Option<String>,
    pub last_ip: Option<String>,
}

pub fn hash(value: &str) -> String {
    hex::encode(Sha256::digest(value.as_bytes()))
}

/// Per-process token for the dev login link (`--dev-admin` only). Printed to
/// the terminal; `/api/auth/dev-login` is a 404 until this is set.
#[cfg(feature = "dev-admin")]
static DEV_LOGIN: std::sync::OnceLock<DevLogin> = std::sync::OnceLock::new();

#[cfg(feature = "dev-admin")]
struct DevLogin {
    link: String,
    session_secret: String,
}

#[cfg(feature = "dev-admin")]
fn short_dev_token() -> String {
    let mut bytes = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut bytes);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

#[cfg(feature = "dev-admin")]
pub fn enable_dev_login() {
    DEV_LOGIN.get_or_init(|| DevLogin {
        link: short_dev_token(),
        session_secret: new_token(),
    });
}

pub fn dev_login_token() -> Option<&'static str> {
    #[cfg(feature = "dev-admin")]
    return DEV_LOGIN.get().map(|dev| dev.link.as_str());
    #[cfg(not(feature = "dev-admin"))]
    None
}

// The same opaque token format is used for all devices. A dev session's stored
// hash also includes an unpersisted process secret, so it expires on restart.
fn dev_session_hash(_token: &str) -> Option<String> {
    #[cfg(feature = "dev-admin")]
    return DEV_LOGIN
        .get()
        .map(|dev| hash(&format!("{}.{_token}", dev.session_secret)));
    #[cfg(not(feature = "dev-admin"))]
    None
}

pub fn new_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn device(row: &Row) -> Device {
    Device {
        id: row.id(),
        user_id: row.i64("user_id").unwrap_or(0),
        device_id: row.str("device_id"),
        name: row.str("name").unwrap_or_else(|| "Device".into()),
        created_at: row.str("created_at").unwrap_or_default(),
        last_seen: row.str("last_seen"),
        last_ip: row.str("last_ip"),
    }
}

fn active_device(conn: &rusqlite::Connection, token: &str) -> Option<Row> {
    let raw = token.trim();
    if raw.is_empty() {
        return None;
    }
    db::one(conn,
        "SELECT id, user_id, device_id, name, created_at, last_seen, last_ip,
                (last_seen IS NULL OR last_seen <= datetime('now', '-1 minute')) AS touch_due
         FROM auth_devices WHERE token_hash IN (?, ?) AND revoked = 0 AND user_id IS NOT NULL
           AND expires_at > datetime('now') AND EXISTS(SELECT 1 FROM users WHERE users.id=auth_devices.user_id AND disabled=0)",
        (hash(raw), dev_session_hash(raw)))
}

/// Current device for a token without touching `last_seen`.
pub fn peek(token: &str) -> Option<Device> {
    active_device(&db::read(), token).as_ref().map(device)
}

/// A verified token and the account behind it.
#[derive(Clone)]
pub struct Session {
    pub device: Device,
    pub user: Option<User>,
}

struct CachedSession {
    session: Session,
    versions: db::Versions,
    checked: Instant,
}

/// Verified sessions by token hash. Any change to a device or account drops
/// them at once; the age limit keeps `last_seen` and expiry current.
static SESSIONS: Lazy<Mutex<HashMap<String, CachedSession>>> = Lazy::new(Default::default);
const SESSION_AGE: Duration = Duration::from_secs(30);

/// The session for a token that was verified moments ago, without SQLite.
pub fn recent_session(token: &str, remote_ip: Option<&str>) -> Option<Session> {
    let sessions = SESSIONS.lock();
    let cached = sessions.get(&hash(token.trim()))?;
    let current = cached.checked.elapsed() < SESSION_AGE
        && db::same(
            &cached.versions,
            &db::versions(),
            &[db::Area::Devices, db::Area::Accounts],
        )
        && (remote_ip.is_none() || remote_ip == cached.session.device.last_ip.as_deref());
    current.then(|| cached.session.clone())
}

/// Resolve a token to its device and account, recording activity.
pub fn session(token: &str, remote_ip: Option<&str>) -> Option<Session> {
    if let Some(session) = recent_session(token, remote_ip) {
        return Some(session);
    }
    let mut device = verify(token, remote_ip)?;
    if let Some(ip) = remote_ip {
        device.last_ip = Some(ip.to_string());
    }
    // Recording activity moved the version, so read it afterwards and look the
    // token up again: a revocation in between must not be cached as valid.
    let versions = db::versions();
    peek(token)?;
    let session = Session {
        user: accounts::get(device.user_id),
        device,
    };
    let mut sessions = SESSIONS.lock();
    if sessions.len() >= 1024 {
        sessions.retain(|_, s| s.checked.elapsed() < SESSION_AGE);
    }
    sessions.insert(
        hash(token.trim()),
        CachedSession {
            session: session.clone(),
            versions,
            checked: Instant::now(),
        },
    );
    Some(session)
}

/// Resolve a token and record activity at most once a minute.
fn verify(token: &str, remote_ip: Option<&str>) -> Option<Device> {
    // Almost every call only reads, so leave the writer alone until needed.
    let row = active_device(&db::read(), token)?;
    let device = device(&row);
    if row.truthy("touch_due") {
        db::exec(
            &db::conn(),
            "UPDATE auth_devices SET last_seen = datetime('now'), last_ip = COALESCE(?, last_ip), expires_at = datetime('now', '+30 days') WHERE id = ?",
            (remote_ip, device.id),
        );
    } else if let Some(ip) = remote_ip.filter(|ip| Some(*ip) != device.last_ip.as_deref()) {
        db::exec(
            &db::conn(),
            "UPDATE auth_devices SET last_ip = ? WHERE id = ?",
            (ip, device.id),
        );
    }
    Some(device)
}

pub struct Issued {
    pub token: String,
    pub device: Device,
}

/// Mint a device token for an active user.
pub fn create_device(name: &str, last_ip: Option<&str>, user_id: i64) -> anyhow::Result<Issued> {
    issue_device(name, last_ip, user_id, false)
}

#[cfg(feature = "dev-admin")]
pub fn create_dev_device(last_ip: Option<&str>, user_id: i64) -> anyhow::Result<Issued> {
    issue_device("Dev login", last_ip, user_id, true)
}

fn issue_device(
    name: &str,
    last_ip: Option<&str>,
    user_id: i64,
    dev: bool,
) -> anyhow::Result<Issued> {
    match accounts::get(user_id) {
        Some(u) if !u.disabled => {}
        _ => anyhow::bail!("An active user is required."),
    }
    let token = new_token();
    let token_hash = if dev {
        dev_session_hash(&token).ok_or_else(|| anyhow::anyhow!("Development login is disabled."))?
    } else {
        hash(&token)
    };
    let label: String = name.trim().chars().take(80).collect();
    let label = if label.is_empty() {
        "Device".to_string()
    } else {
        label
    };
    let conn = db::conn();
    conn.execute(
        "INSERT INTO auth_devices (device_id, name, token_hash, last_ip, user_id, expires_at) VALUES (NULL, ?, ?, ?, ?, datetime('now', '+30 days'))",
        (&label, &token_hash, last_ip, user_id),
    )?;
    let row = db::one(&conn, "SELECT id, user_id, device_id, name, created_at, last_seen, last_ip FROM auth_devices WHERE token_hash = ?", [token_hash])
        .ok_or_else(|| anyhow::anyhow!("device vanished"))?;
    Ok(Issued {
        token,
        device: device(&row),
    })
}

pub fn revoke(conn: &rusqlite::Connection, id: i64) -> bool {
    let found = db::one(
        conn,
        "SELECT id FROM auth_devices WHERE id = ? AND revoked = 0",
        [id],
    )
    .is_some();
    if found {
        db::exec(
            conn,
            "UPDATE auth_devices SET revoked = 1 WHERE id = ?",
            [id],
        );
    }
    found
}

pub fn list_devices() -> Vec<serde_json::Value> {
    let conn = db::conn();
    db::all(&conn, "SELECT id, user_id, device_id, name, created_at, last_seen, last_ip, revoked FROM auth_devices ORDER BY created_at DESC", [])
        .iter()
        .map(|r| {
            let mut v = serde_json::to_value(device(r)).unwrap_or_default();
            v["revoked"] = serde_json::json!(r.truthy("revoked"));
            v
        })
        .collect()
}

// --- pairing -------------------------------------------------------------------

pub fn create_pairing_code(user_id: i64) -> anyhow::Result<serde_json::Value> {
    let conn = db::conn();
    let code = loop {
        let candidate = format!("{:06}", rand::thread_rng().gen_range(0..1_000_000));
        if db::one(
            &conn,
            "SELECT id FROM auth_pairing WHERE code_hash = ? LIMIT 1",
            [hash(&candidate)],
        )
        .is_none()
        {
            break candidate;
        }
    };
    conn.execute("UPDATE auth_pairing SET used=1 WHERE user_id=?", [user_id])?;
    conn.execute(
        "DELETE FROM auth_pairing WHERE expires_at < datetime('now', '-1 day')",
        [],
    )?;
    conn.execute(
        "INSERT INTO auth_pairing (code_hash, label, user_id, expires_at) VALUES (?, 'New device', ?, datetime('now', '+10 minutes'))",
        (hash(&code), user_id),
    )?;
    let expires = db::one(
        &conn,
        "SELECT expires_at FROM auth_pairing WHERE code_hash = ? ORDER BY id DESC LIMIT 1",
        [hash(&code)],
    )
    .and_then(|r| r.str("expires_at"))
    .unwrap_or_default();
    Ok(serde_json::json!({ "code": code, "expiresAt": expires }))
}

pub fn redeem_pairing_code(code: &str, name: &str, last_ip: Option<&str>) -> Option<Issued> {
    let raw: String = code
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .collect();
    if raw.len() != 6 || !raw.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let user_id = {
        let conn = db::conn();
        db::one(
            &conn,
            "UPDATE auth_pairing SET used = 1 WHERE id = (
               SELECT id FROM auth_pairing WHERE code_hash = ? AND used = 0 AND expires_at > datetime('now')
                 AND EXISTS(SELECT 1 FROM users WHERE users.id=auth_pairing.user_id AND disabled=0)
               ORDER BY id DESC LIMIT 1)
             AND used = 0 AND expires_at > datetime('now') RETURNING user_id",
            [hash(&raw)],
        )?
        .i64("user_id")?
    };
    create_device(name, last_ip, user_id).ok()
}

static ATTEMPTS: Lazy<Mutex<HashMap<String, Vec<Instant>>>> = Lazy::new(Default::default);

/// In-memory sliding-window limiter (per key, per minute).
pub fn allowed(key: &str, limit: usize) -> bool {
    let mut map = ATTEMPTS.lock();
    if map.len() > 10_000 {
        map.retain(|_, times| times.iter().any(|t| t.elapsed() < Duration::from_secs(60)));
    }
    let times = map.entry(key.to_string()).or_default();
    times.retain(|t| t.elapsed() < Duration::from_secs(60));
    if times.len() >= limit {
        return false;
    }
    times.push(Instant::now());
    true
}

// --- request helpers ---------------------------------------------------------------

/// Bearer header first, then the `flux_session` cookie.
pub fn token_from_headers(headers: &HeaderMap) -> Option<String> {
    if let Some(value) = headers.get("authorization").and_then(|v| v.to_str().ok()) {
        let value = value.trim();
        if value.len() > 7 && value[..7].eq_ignore_ascii_case("bearer ") {
            let token = value[7..].trim();
            if !token.is_empty() {
                return Some(token.to_string());
            }
        }
    }
    let cookie = headers.get("cookie").and_then(|v| v.to_str().ok())?;
    cookie.split(';').find_map(|part| {
        let (key, value) = part.trim().split_once('=')?;
        (key == "flux_session" && !value.trim().is_empty()).then(|| percent_decode(value.trim()))
    })
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(b) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn request_user(headers: &HeaderMap) -> Option<User> {
    let device = peek(&token_from_headers(headers)?)?;
    accounts::get(device.user_id)
}

/// `SameSite=None; Secure` only for a cross-site HTTPS client.
pub fn session_cookie(ctx: &Ctx, token: &str) -> String {
    let cross_site = ctx.header("origin").is_some_and(|o| o != ctx.origin());
    let same_site = if cross_site && ctx.https {
        "None"
    } else {
        "Lax"
    };
    let mut parts = vec![
        format!("flux_session={token}"),
        "Path=/".into(),
        "HttpOnly".into(),
        format!("Max-Age={}", 60 * 60 * 24 * 30),
        format!("SameSite={same_site}"),
    ];
    if ctx.https {
        parts.push("Secure".into());
    }
    parts.join("; ")
}

pub fn clear_cookie(ctx: &Ctx) -> String {
    let mut parts = vec![
        "flux_session=".to_string(),
        "Path=/".into(),
        "HttpOnly".into(),
        "Max-Age=0".into(),
        format!("SameSite={}", if ctx.https { "None" } else { "Lax" }),
    ];
    if ctx.https {
        parts.push("Secure".into());
    }
    parts.join("; ")
}

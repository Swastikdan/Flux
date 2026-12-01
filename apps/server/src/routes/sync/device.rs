//! Device sign-in (RFC 8628 style): a device shows a short code, a signed-in
//! user approves it on `/link`, and the device polls for its credential.

use axum::body::Bytes;
use axum::response::Response;
use rand::Rng;
use rusqlite::OptionalExtension;
use serde_json::{Value, json};

use super::{CODE_TTL_MS, POLL_INTERVAL, USER_CODE_ALPHABET, device_label, limit, now_ms, public_origin, read_json, require_https};
use crate::auth;
use crate::db;
use crate::http::{Ctx, api_error, ok};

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

pub(super) async fn device_start(ctx: Ctx, body: Bytes, ui: bool) -> Response {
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
pub(super) async fn device_approve(ctx: Ctx, body: Bytes) -> Response {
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

pub(super) async fn device_token(ctx: Ctx, body: Bytes) -> Response {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_codes_normalize() {
        assert_eq!(normalize_user_code(Some(&json!("bkmt qrzd"))), Some("BKMT-QRZD".into()));
        assert_eq!(normalize_user_code(Some(&json!("BKMT"))), None);
    }
}

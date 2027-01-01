//! Signing in and out: password login, pairing codes, the development
//! one-click login and the current-session lookup.

use axum::Json;
#[cfg(feature = "dev-admin")]
use axum::extract::Query;
use axum::http::header;
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::json;

use super::{Credentials, bad_credentials, issued, password_task};
use crate::accounts;
use crate::auth;
use crate::db;
use crate::http::{Ctx, api_error, ok};
use crate::sessions;

pub(super) async fn me(ctx: Ctx) -> Response {
    let device = ctx.token().and_then(|t| auth::peek(&t));
    match device.as_ref().and_then(|d| accounts::get(d.user_id)) {
        Some(user) => ok(json!({ "authenticated": true, "device": device, "user": user })),
        None => (
            axum::http::StatusCode::UNAUTHORIZED,
            Json(json!({ "authenticated": false })),
        )
            .into_response(),
    }
}

pub(super) async fn login(ctx: Ctx, Json(body): Json<Credentials>) -> Response {
    if bad_credentials(&body) {
        return api_error("Invalid request.", 422);
    }
    let ip = ctx.remote_ip().unwrap_or_else(|| "unknown".into());
    if !auth::allowed("password-login", 120) || !auth::allowed(&format!("login:{ip}"), 12) {
        return api_error("Too many attempts. Wait a minute.", 429);
    }
    let (u, p) = (body.username.clone(), body.password.clone());
    let user = match password_task(move || accounts::login(&u, &p)).await {
        Ok(user) => user,
        Err(response) => return response,
    };
    let Some(user) = user else {
        return api_error("Incorrect username or password.", 401);
    };
    match auth::create_device(
        body.name.as_deref().unwrap_or("Signed-in device"),
        Some(&ip),
        user.id,
    ) {
        Ok(dev) => issued(&ctx, dev),
        Err(e) => api_error(&e.to_string(), 403),
    }
}

#[cfg(feature = "dev-admin")]
#[derive(Deserialize)]
pub(super) struct DevLogin {
    token: Option<String>,
}

/// One-click sign-in printed by `--dev-admin`: signs in as the dev admin and
/// redirects to the library. Direct loopback only, token random per run.
#[cfg(feature = "dev-admin")]
pub(super) async fn dev_login(ctx: Ctx, Query(q): Query<DevLogin>) -> Response {
    let Some(expected) = auth::dev_login_token() else {
        return api_error("Not found", 404);
    };
    if ctx.https || !ctx.is_direct_loopback() {
        return api_error("Dev login only works on this computer.", 403);
    }
    let given = q.token.unwrap_or_default();
    if given.is_empty() || auth::hash(&given) != auth::hash(expected) {
        return api_error("This dev login link is not valid for this server run.", 403);
    }
    let Some(user) = tokio::task::spawn_blocking(accounts::dev_login_user)
        .await
        .ok()
        .flatten()
    else {
        return api_error(
            "No administrator exists yet. Restart with a fresh FLUX_DATA_DIR.",
            409,
        );
    };
    let ip = ctx.remote_ip();
    match auth::create_dev_device(ip.as_deref(), user.id) {
        Ok(dev) => (
            axum::http::StatusCode::FOUND,
            [
                (header::LOCATION, "/".to_string()),
                (header::SET_COOKIE, auth::session_cookie(&ctx, &dev.token)),
                (header::CACHE_CONTROL, "no-store".to_string()),
            ],
        )
            .into_response(),
        Err(e) => api_error(&e.to_string(), 403),
    }
}

#[derive(Deserialize)]
pub(super) struct Pair {
    code: String,
    name: Option<String>,
}

pub(super) async fn pair(ctx: Ctx, Json(body): Json<Pair>) -> Response {
    let ip = ctx.remote_ip().unwrap_or_else(|| "unknown".into());
    if !auth::allowed("pairing-global", 120) || !auth::allowed(&format!("pair:{ip}"), 12) {
        return api_error("Too many attempts. Wait a minute.", 429);
    }
    match auth::redeem_pairing_code(
        &body.code,
        body.name.as_deref().unwrap_or("Paired device"),
        Some(&ip),
    ) {
        Some(dev) => {
            crate::log_info!(
                "auth",
                "device paired".to_string(),
                json!({ "id": dev.device.id, "name": dev.device.name })
            );
            issued(&ctx, dev)
        }
        None => api_error(
            "The pairing code is invalid, expired, or already used.",
            401,
        ),
    }
}

#[derive(Deserialize, Default)]
pub(super) struct Confirm {
    password: Option<String>,
}

pub(super) async fn pairing_code(ctx: Ctx, body: Option<Json<Confirm>>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in first.", 401);
    };
    if !auth::allowed(&format!("mint:{}", user.id), 12) {
        return api_error("Too many attempts. Wait a minute.", 429);
    }
    if let Some(password) = body.and_then(|b| b.0.password) {
        let name = user.username.clone();
        let confirmed = match password_task(move || accounts::login(&name, &password)).await {
            Ok(user) => user,
            Err(response) => return response,
        };
        if confirmed.is_none() {
            return api_error("Incorrect password.", 401);
        }
    }
    match auth::create_pairing_code(user.id) {
        Ok(v) => ok(v),
        Err(e) => api_error(&e.to_string(), 500),
    }
}

pub(super) async fn logout(ctx: Ctx) -> Response {
    if let Some(device) = ctx.token().and_then(|t| auth::peek(&t)) {
        sessions::stop_device(device.id);
        auth::revoke(&db::conn(), device.id);
    }
    (
        [(header::SET_COOKIE, auth::clear_cookie(&ctx))],
        Json(json!({ "ok": true })),
    )
        .into_response()
}

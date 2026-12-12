//! First-run setup: the owner account and the setup wizard's progress.

use axum::Json;
use axum::response::Response;
use serde::Deserialize;
use serde_json::json;

use super::{Credentials, bad_credentials, issued, password_task};
use crate::accounts;
use crate::auth;
use crate::db;
use crate::http::{Ctx, admin_required, api_error, ok};

pub(super) async fn setup() -> Response {
    ok(accounts::setup_state())
}

pub(super) async fn certificate(ctx: Ctx) -> Response {
    if ctx.user().is_none() {
        return api_error("Sign in first.", 401);
    }
    ok(
        json!({ "fingerprint": crate::tls::fingerprint(), "certificate": crate::tls::certificate_pem() }),
    )
}

/// Creates the administrator; only from the machine running Flux, and only once.
pub(super) async fn setup_owner(ctx: Ctx, Json(body): Json<Credentials>) -> Response {
    if bad_credentials(&body) {
        return api_error("Invalid request.", 422);
    }
    if !ctx.is_direct_loopback() {
        return api_error(
            "Create the owner account on the computer running Flux.",
            403,
        );
    }
    if accounts::has_owner() {
        return api_error("The owner account has already been created.", 409);
    }
    if !auth::allowed("owner-setup", 12) {
        return api_error("Too many attempts. Try again later.", 429);
    }
    if let Some(invalid) = accounts::validate(&body.username, &body.password) {
        return api_error(invalid, 400);
    }
    let (username, password) = (body.username.clone(), body.password.clone());
    let created =
        match password_task(move || accounts::create(&username, &password, "admin", true)).await {
            Ok(result) => result,
            Err(response) => return response,
        };
    match created {
        Ok(user) => match auth::create_device(
            body.name.as_deref().unwrap_or("Server owner"),
            ctx.remote_ip().as_deref(),
            user.id,
        ) {
            Ok(dev) => issued(&ctx, dev),
            Err(_) => api_error(
                "The owner account could not be created or already exists.",
                409,
            ),
        },
        _ => api_error(
            "The owner account could not be created or already exists.",
            409,
        ),
    }
}

#[derive(Deserialize)]
pub(super) struct Step {
    step: i64,
}

pub(super) async fn setup_progress(ctx: Ctx, Json(body): Json<Step>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    if !(1..=4).contains(&body.step) {
        return api_error("Invalid request.", 422);
    }
    if accounts::setup_state()["setupComplete"] == json!(true) {
        return api_error("Setup is already complete.", 409);
    }
    db::exec(
        &db::conn(),
        "UPDATE server_setup SET step = MAX(step,?) WHERE id=1",
        [body.step],
    );
    ok(accounts::setup_state())
}

pub(super) async fn setup_complete(ctx: Ctx) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    db::exec(
        &db::conn(),
        "UPDATE server_setup SET completed_at=COALESCE(completed_at,datetime('now')), step=4 WHERE id=1",
        [],
    );
    ok(accounts::setup_state())
}

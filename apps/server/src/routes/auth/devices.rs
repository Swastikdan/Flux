//! Signed-in devices: every device for admins, a user's own devices for them.

use axum::extract::Path;
use axum::response::Response;
use serde_json::{Value, json};

use crate::accounts;
use crate::auth;
use crate::db;
use crate::http::{Ctx, admin_required, api_error, ok};
use crate::sessions;

pub(super) async fn admin_devices(ctx: Ctx) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let users: std::collections::HashMap<i64, String> = accounts::list()
        .into_iter()
        .map(|u| (u.id, u.username))
        .collect();
    let devices: Vec<Value> = auth::list_devices()
        .into_iter()
        .map(|mut d| {
            let id = d["userId"].as_i64().unwrap_or(0);
            d["username"] = json!(
                users
                    .get(&id)
                    .cloned()
                    .unwrap_or_else(|| "Deleted account".into())
            );
            d
        })
        .collect();
    ok(json!({ "devices": devices }))
}

pub(super) async fn admin_revoke(ctx: Ctx, Path(id): Path<i64>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    sessions::stop_device(id);
    if !auth::revoke(&db::conn(), id) {
        return api_error("Unrevoked device not found.", 404);
    }
    ok(json!({ "ok": true }))
}

pub(super) async fn admin_delete_device(ctx: Ctx, Path(id): Path<i64>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let conn = db::conn();
    if db::one(
        &conn,
        "DELETE FROM auth_devices WHERE id = ? AND revoked = 1 RETURNING id",
        [id],
    )
    .is_none()
    {
        return api_error("Revoke the device before deleting its record.", 409);
    }
    ok(json!({ "ok": true }))
}

pub(super) async fn my_devices(ctx: Ctx) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in first.", 401);
    };
    let devices: Vec<Value> = auth::list_devices()
        .into_iter()
        .filter(|d| d["userId"].as_i64() == Some(user.id))
        .collect();
    ok(json!({ "devices": devices }))
}

pub(super) async fn revoke_mine(ctx: Ctx, Path(id): Path<i64>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in first.", 401);
    };
    sessions::stop_device(id);
    db::exec(
        &db::conn(),
        "UPDATE auth_devices SET revoked=1 WHERE id=? AND user_id=?",
        (id, user.id),
    );
    ok(json!({ "ok": true }))
}

pub(super) async fn delete_mine(ctx: Ctx, Path(id): Path<i64>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in first.", 401);
    };
    db::exec(
        &db::conn(),
        "DELETE FROM auth_devices WHERE id=? AND user_id=? AND revoked=1",
        (id, user.id),
    );
    ok(json!({ "ok": true }))
}

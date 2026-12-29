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

#[derive(Debug, PartialEq, Eq)]
pub(super) enum RevokeOutcome {
    Revoked,
    AlreadyRevoked,
    NotFound,
}

pub(super) fn revoke_owned(
    conn: &rusqlite::Connection,
    id: i64,
    user_id: i64,
) -> rusqlite::Result<RevokeOutcome> {
    let changed = conn.execute(
        "UPDATE auth_devices SET revoked=1 WHERE id=? AND user_id=? AND revoked=0",
        (id, user_id),
    )?;
    if changed > 0 {
        return Ok(RevokeOutcome::Revoked);
    }
    let exists: Option<i64> = conn
        .query_row(
            "SELECT id FROM auth_devices WHERE id=? AND user_id=?",
            (id, user_id),
            |row| row.get(0),
        )
        .ok();
    if exists.is_some() {
        Ok(RevokeOutcome::AlreadyRevoked)
    } else {
        Ok(RevokeOutcome::NotFound)
    }
}

pub(super) async fn revoke_mine(ctx: Ctx, Path(id): Path<i64>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in first.", 401);
    };
    let outcome = revoke_owned(&db::conn(), id, user.id);
    match outcome {
        Ok(RevokeOutcome::Revoked) => {
            sessions::stop_device(id);
            ok(json!({ "ok": true }))
        }
        Ok(RevokeOutcome::AlreadyRevoked) => ok(json!({ "ok": true })),
        Ok(RevokeOutcome::NotFound) => api_error("Device not found.", 404),
        Err(e) => {
            crate::log_error!(
                "db",
                format!("device revoke failed: {e}"),
                json!({ "deviceId": id, "userId": user.id })
            );
            api_error("Could not revoke the device.", 500)
        }
    }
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

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn revoke_owned_enforces_ownership_and_is_idempotent() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute(
            "CREATE TABLE auth_devices (id INTEGER PRIMARY KEY, user_id INTEGER, revoked INTEGER)",
            [],
        )
        .unwrap();
        conn.execute("INSERT INTO auth_devices VALUES (10, 1, 0)", [])
            .unwrap();

        // Another user cannot revoke user 1's device.
        assert_eq!(revoke_owned(&conn, 10, 2).unwrap(), RevokeOutcome::NotFound);
        let revoked: i64 = conn
            .query_row("SELECT revoked FROM auth_devices WHERE id=10", [], |r| r.get(0))
            .unwrap();
        assert_eq!(revoked, 0);

        // Missing device returns NotFound.
        assert_eq!(revoke_owned(&conn, 99, 1).unwrap(), RevokeOutcome::NotFound);

        // Owner transitions active -> revoked once; repeating is AlreadyRevoked.
        assert_eq!(revoke_owned(&conn, 10, 1).unwrap(), RevokeOutcome::Revoked);
        assert_eq!(
            revoke_owned(&conn, 10, 1).unwrap(),
            RevokeOutcome::AlreadyRevoked
        );

        // DB failure is returned as Err instead of NotFound.
        let empty = Connection::open_in_memory().unwrap();
        assert!(revoke_owned(&empty, 10, 1).is_err());
    }
}

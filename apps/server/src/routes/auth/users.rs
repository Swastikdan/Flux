//! Account management: password and avatar changes for the signed-in user;
//! user creation, roles, parental limits and access rules for admins.

use axum::Json;
use axum::extract::Path;
use axum::response::Response;
use serde::Deserialize;
use serde_json::{Value, json};

use super::{issued, password_task};
use crate::accounts;
use crate::auth;
use crate::db::{self, RowExt};
use crate::http::{Ctx, admin_required, api_error, ok};
use crate::sessions;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PasswordChange {
    password: String,
    new_password: String,
}

pub(super) async fn change_password(ctx: Ctx, Json(body): Json<PasswordChange>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in first.", 401);
    };
    if !auth::allowed(&format!("password:{}", user.id), 12) {
        return api_error("Too many attempts. Wait a minute.", 429);
    }
    if let Some(invalid) = accounts::validate(&user.username, &body.new_password) {
        return api_error(invalid, 400);
    }
    let name = user.username.clone();
    let hash = match password_task(move || {
        accounts::login(&name, &body.password).map(|_| accounts::hash_password(&body.new_password))
    })
    .await
    {
        Ok(Some(hash)) if !hash.is_empty() => hash,
        Ok(None) => return api_error("Incorrect password.", 401),
        Ok(Some(_)) => return api_error("The password operation failed.", 500),
        Err(response) => return response,
    };
    {
        let conn = db::conn();
        db::exec(
            &conn,
            "UPDATE users SET password_hash=? WHERE id=?",
            (&hash, user.id),
        );
        accounts::revoke_sessions(&conn, user.id);
    }
    sessions::stop_user(user.id);
    match auth::create_device("Signed-in device", None, user.id) {
        Ok(dev) => issued(&ctx, dev),
        Err(e) => api_error(&e.to_string(), 500),
    }
}

#[derive(Deserialize)]
pub(super) struct Avatar {
    avatar: Option<String>,
}

pub(super) async fn avatar(ctx: Ctx, Json(body): Json<Avatar>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in first.", 401);
    };
    let avatar = body.avatar.filter(|a| !a.is_empty());
    if let Some(a) = &avatar {
        let re = regex::Regex::new(r"(?i)^data:image/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/]+=*$")
            .unwrap();
        if !re.is_match(a) {
            return api_error("Use a PNG, JPEG, WebP, or GIF image.", 400);
        }
        if a.len() > 600_000 {
            return api_error("That profile photo is too large.", 413);
        }
    }
    db::exec(
        &db::conn(),
        "UPDATE users SET avatar=? WHERE id=?",
        (&avatar, user.id),
    );
    ok(json!({ "user": accounts::get(user.id) }))
}

pub(super) async fn list_users(ctx: Ctx) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    ok(json!({ "users": accounts::list() }))
}

#[derive(Deserialize)]
pub(super) struct NewUser {
    username: String,
    password: String,
    role: String,
}

pub(super) async fn create_user(ctx: Ctx, Json(body): Json<NewUser>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    if body.role != "user" && body.role != "admin" {
        return api_error("Invalid request.", 422);
    }
    if let Some(invalid) = accounts::validate(&body.username, &body.password) {
        return api_error(invalid, 400);
    }
    let created = match password_task(move || {
        accounts::create(&body.username, &body.password, &body.role, false)
    })
    .await
    {
        Ok(result) => result,
        Err(response) => return response,
    };
    match created {
        Ok(user) => {
            let conn = db::conn();
            for lib in db::all(&conn, "SELECT id FROM libraries", []) {
                db::exec(
                    &conn,
                    "INSERT OR IGNORE INTO access_rules(user_id,scope,target,allowed) VALUES(?,'library',?,1)",
                    (user.id, lib.id().to_string()),
                );
            }
            ok(json!({ "user": user }))
        }
        _ => api_error("That username is already taken.", 409),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct UserUpdate {
    role: String,
    disabled: bool,
    max_age: Option<i64>,
    block_unrated: bool,
}

pub(super) async fn update_user(
    ctx: Ctx,
    Path(id): Path<i64>,
    Json(body): Json<UserUpdate>,
) -> Response {
    let Some(actor) = ctx.user().filter(|u| u.role == "admin") else {
        return admin_required();
    };
    if accounts::get(id).is_none() {
        return api_error("User not found.", 404);
    }
    if body.role != "user" && body.role != "admin"
        || body.max_age.is_some_and(|a| !(0..=21).contains(&a))
    {
        return api_error("Invalid request.", 422);
    }
    if actor.id == id && (body.disabled || body.role != "admin") {
        return api_error(
            "You cannot disable or demote your own administrator account.",
            400,
        );
    }
    {
        let conn = db::conn();
        db::exec(
            &conn,
            "UPDATE users SET role=?,disabled=?,max_age=?,block_unrated=? WHERE id=?",
            (
                &body.role,
                body.disabled as i64,
                body.max_age,
                body.block_unrated as i64,
                id,
            ),
        );
        if body.disabled {
            accounts::revoke_sessions(&conn, id);
        }
    }
    if body.disabled {
        sessions::stop_user(id);
    }
    ok(json!({ "user": accounts::get(id) }))
}

pub(super) async fn get_rules(ctx: Ctx, Path(id): Path<i64>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let conn = db::conn();
    let rules: Vec<Value> = db::all(
        &conn,
        "SELECT scope,target,allowed FROM access_rules WHERE user_id=?",
        [id],
    )
    .into_iter()
    .map(Value::Object)
    .collect();
    ok(json!({ "rules": rules }))
}

#[derive(Deserialize)]
pub(super) struct Rule {
    scope: String,
    target: String,
    allowed: bool,
}

#[derive(Deserialize)]
pub(super) struct Rules {
    rules: Vec<Rule>,
}

fn replace_access_rules(
    conn: &mut rusqlite::Connection,
    user_id: i64,
    rules: &[Rule],
) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM access_rules WHERE user_id=?", [user_id])?;
    for r in rules {
        tx.execute(
            "INSERT INTO access_rules(user_id,scope,target,allowed) VALUES(?,?,?,?)",
            (user_id, &r.scope, &r.target, r.allowed as i64),
        )?;
    }
    tx.commit()
}

pub(super) async fn set_rules(ctx: Ctx, Path(id): Path<i64>, Json(body): Json<Rules>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    if accounts::get(id).is_none() {
        return api_error("User not found.", 404);
    }
    if body.rules.len() > 500
        || body.rules.iter().any(|r| {
            !["library", "folder", "item"].contains(&r.scope.as_str())
                || r.target.is_empty()
                || r.target.len() > 1000
        })
    {
        return api_error("Invalid request.", 422);
    }
    let mut conn = db::conn();
    if let Err(e) = replace_access_rules(&mut conn, id, &body.rules) {
        crate::log_error!(
            "db",
            format!("access rules replace failed: {e}"),
            json!({ "userId": id })
        );
        return api_error("Something went wrong on the server.", 500);
    }
    ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn replace_access_rules_rolls_back_on_midway_failure() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE access_rules (
                user_id INTEGER NOT NULL,
                scope TEXT NOT NULL,
                target TEXT NOT NULL CHECK (target != 'fail'),
                allowed INTEGER NOT NULL
             );
             INSERT INTO access_rules VALUES (7, 'library', '10', 1);",
        )
        .unwrap();

        let bad = vec![
            Rule {
                scope: "library".into(),
                target: "20".into(),
                allowed: true,
            },
            Rule {
                scope: "library".into(),
                target: "fail".into(),
                allowed: false,
            },
        ];
        assert!(replace_access_rules(&mut conn, 7, &bad).is_err());

        let remaining: Vec<String> = {
            let mut stmt = conn
                .prepare("SELECT target FROM access_rules WHERE user_id=7")
                .unwrap();
            stmt.query_map([], |r| r.get(0))
                .unwrap()
                .map(|r| r.unwrap())
                .collect()
        };
        assert_eq!(remaining, vec!["10"]);
    }
}

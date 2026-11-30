//! `/api/auth/*`: owner setup, password login, pairing codes, devices, users
//! and access rules.

use axum::extract::Path;
#[cfg(feature = "dev-admin")]
use axum::extract::Query;
use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::Semaphore;

use crate::accounts::{self, User};
use crate::auth;
use crate::db::{self, RowExt};
use crate::http::{Ctx, admin_required, api_error, ok};
use crate::sessions;

// Each Argon2 operation can use 64 MiB, so rate limiting alone cannot cap
// peak memory when many attempts arrive together.
static PASSWORD_TASKS: Semaphore = Semaphore::const_new(4);

async fn password_task<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, Response> {
    let permit = PASSWORD_TASKS.try_acquire().map_err(|_| api_error("The server is busy. Try again shortly.", 429))?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        work()
    }).await.map_err(|_| api_error("The password operation failed.", 500))
}

pub fn routes() -> Router {
    let router = Router::new();
    #[cfg(feature = "dev-admin")]
    let router = if auth::dev_login_token().is_some() {
        router.route("/api/auth/dev-login", get(dev_login))
    } else {
        router
    };
    router
        .route("/api/auth/setup", get(setup))
        .route("/api/auth/certificate", get(certificate))
        .route("/api/auth/setup/owner", post(setup_owner))
        .route("/api/auth/setup/progress", post(setup_progress))
        .route("/api/auth/setup/complete", post(setup_complete))
        .route("/api/auth/me", get(me))
        .route("/api/auth/login", post(login))
        .route("/api/auth/local", post(|| async { api_error("Sign in with your username and password.", 403) }))
        .route("/api/auth/pair", post(pair))
        .route("/api/auth/pairing-code", post(pairing_code))
        .route("/api/auth/logout", post(logout))
        .route("/api/auth/admin/devices", get(admin_devices))
        .route("/api/auth/admin/devices/{id}/revoke", post(admin_revoke))
        .route("/api/auth/admin/devices/{id}", axum::routing::delete(admin_delete_device))
        .route("/api/auth/devices", get(my_devices))
        .route("/api/auth/devices/{id}/revoke", post(revoke_mine))
        .route("/api/auth/devices/{id}", axum::routing::delete(delete_mine))
        .route("/api/auth/password", post(change_password))
        .route("/api/auth/avatar", put(avatar))
        .route("/api/auth/users", get(list_users).post(create_user))
        .route("/api/auth/users/{id}", put(update_user))
        .route("/api/auth/users/{id}/rules", get(get_rules).put(set_rules))
}

fn issued(ctx: &Ctx, value: auth::Issued) -> Response {
    let body = json!({
        "token": value.token,
        "device": value.device,
        "user": accounts::get(value.device.user_id),
        "serverId": crate::identity::server_id(),
    });
    (
        [(header::SET_COOKIE, auth::session_cookie(ctx, &value.token)), (header::CACHE_CONTROL, "no-store".to_string())],
        Json(body),
    )
        .into_response()
}

fn signed_in(ctx: &Ctx) -> Option<User> {
    ctx.user()
}

async fn setup() -> Response {
    ok(accounts::setup_state())
}

async fn certificate(ctx: Ctx) -> Response {
    if signed_in(&ctx).is_none() {
        return api_error("Sign in first.", 401);
    }
    ok(json!({ "fingerprint": crate::tls::fingerprint(), "certificate": crate::tls::certificate_pem() }))
}

#[derive(Deserialize)]
struct Credentials {
    username: String,
    password: String,
    name: Option<String>,
}

fn bad_credentials(c: &Credentials) -> bool {
    !(3..=40).contains(&c.username.chars().count()) || c.password.is_empty() || c.password.chars().count() > 128
}

async fn setup_owner(ctx: Ctx, Json(body): Json<Credentials>) -> Response {
    if bad_credentials(&body) {
        return api_error("Invalid request.", 422);
    }
    if !ctx.is_direct_loopback() {
        return api_error("Create the owner account on the computer running Flux.", 403);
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
    let created = match password_task(move || accounts::create(&username, &password, "admin", true)).await {
        Ok(result) => result,
        Err(response) => return response,
    };
    match created {
        Ok(user) => match auth::create_device(body.name.as_deref().unwrap_or("Server owner"), ctx.remote_ip().as_deref(), user.id) {
            Ok(dev) => issued(&ctx, dev),
            Err(_) => api_error("The owner account could not be created or already exists.", 409),
        },
        _ => api_error("The owner account could not be created or already exists.", 409),
    }
}

#[derive(Deserialize)]
struct Step {
    step: i64,
}

async fn setup_progress(ctx: Ctx, Json(body): Json<Step>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    if !(1..=4).contains(&body.step) {
        return api_error("Invalid request.", 422);
    }
    if accounts::setup_state()["setupComplete"] == json!(true) {
        return api_error("Setup is already complete.", 409);
    }
    db::exec(&db::conn(), "UPDATE server_setup SET step = MAX(step,?) WHERE id=1", [body.step]);
    ok(accounts::setup_state())
}

async fn setup_complete(ctx: Ctx) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    db::exec(&db::conn(), "UPDATE server_setup SET completed_at=COALESCE(completed_at,datetime('now')), step=4 WHERE id=1", []);
    ok(accounts::setup_state())
}

async fn me(ctx: Ctx) -> Response {
    let device = ctx.token().and_then(|t| auth::peek(&t));
    match device.as_ref().and_then(|d| accounts::get(d.user_id)) {
        Some(user) => ok(json!({ "authenticated": true, "device": device, "user": user })),
        None => (axum::http::StatusCode::UNAUTHORIZED, Json(json!({ "authenticated": false }))).into_response(),
    }
}

async fn login(ctx: Ctx, Json(body): Json<Credentials>) -> Response {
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
    let Some(user) = user else { return api_error("Incorrect username or password.", 401) };
    match auth::create_device(body.name.as_deref().unwrap_or("Signed-in device"), Some(&ip), user.id) {
        Ok(dev) => issued(&ctx, dev),
        Err(e) => api_error(&e.to_string(), 403),
    }
}

#[cfg(feature = "dev-admin")]
#[derive(Deserialize)]
struct DevLogin {
    token: Option<String>,
}

/// One-click sign-in printed by `--dev-admin`: signs in as the dev admin and
/// redirects to the library. Direct loopback only, token random per run.
#[cfg(feature = "dev-admin")]
async fn dev_login(ctx: Ctx, Query(q): Query<DevLogin>) -> Response {
    let Some(expected) = auth::dev_login_token() else { return api_error("Not found", 404) };
    if ctx.https || !ctx.is_direct_loopback() {
        return api_error("Dev login only works on this computer.", 403);
    }
    let given = q.token.unwrap_or_default();
    if given.is_empty() || auth::hash(&given) != auth::hash(expected) {
        return api_error("This dev login link is not valid for this server run.", 403);
    }
    let Some(user) = tokio::task::spawn_blocking(accounts::dev_login_user).await.ok().flatten() else {
        return api_error("No administrator exists yet. Restart with a fresh FLUX_DATA_DIR.", 409);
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
struct Pair {
    code: String,
    name: Option<String>,
}

async fn pair(ctx: Ctx, Json(body): Json<Pair>) -> Response {
    let ip = ctx.remote_ip().unwrap_or_else(|| "unknown".into());
    if !auth::allowed("pairing-global", 120) || !auth::allowed(&format!("pair:{ip}"), 12) {
        return api_error("Too many attempts. Wait a minute.", 429);
    }
    match auth::redeem_pairing_code(&body.code, body.name.as_deref().unwrap_or("Paired device"), Some(&ip)) {
        Some(dev) => {
            crate::log_info!("auth", "device paired".to_string(), json!({ "id": dev.device.id, "name": dev.device.name }));
            issued(&ctx, dev)
        }
        None => api_error("The pairing code is invalid, expired, or already used.", 401),
    }
}

#[derive(Deserialize, Default)]
struct Confirm {
    password: Option<String>,
}

async fn pairing_code(ctx: Ctx, body: Option<Json<Confirm>>) -> Response {
    let Some(user) = signed_in(&ctx) else { return api_error("Sign in first.", 401) };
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

async fn logout(ctx: Ctx) -> Response {
    if let Some(device) = auth::request_device(&ctx.headers) {
        sessions::stop_device(device.id);
        auth::revoke(&db::conn(), device.id);
    }
    ([(header::SET_COOKIE, auth::clear_cookie(&ctx))], Json(json!({ "ok": true }))).into_response()
}

async fn admin_devices(ctx: Ctx) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let users: std::collections::HashMap<i64, String> = accounts::list().into_iter().map(|u| (u.id, u.username)).collect();
    let devices: Vec<Value> = auth::list_devices()
        .into_iter()
        .map(|mut d| {
            let id = d["userId"].as_i64().unwrap_or(0);
            d["username"] = json!(users.get(&id).cloned().unwrap_or_else(|| "Deleted account".into()));
            d
        })
        .collect();
    ok(json!({ "devices": devices }))
}

async fn admin_revoke(ctx: Ctx, Path(id): Path<i64>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    sessions::stop_device(id);
    if !auth::revoke(&db::conn(), id) {
        return api_error("Unrevoked device not found.", 404);
    }
    ok(json!({ "ok": true }))
}

async fn admin_delete_device(ctx: Ctx, Path(id): Path<i64>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let conn = db::conn();
    if db::one(&conn, "DELETE FROM auth_devices WHERE id = ? AND revoked = 1 RETURNING id", [id]).is_none() {
        return api_error("Revoke the device before deleting its record.", 409);
    }
    ok(json!({ "ok": true }))
}

async fn my_devices(ctx: Ctx) -> Response {
    let Some(user) = signed_in(&ctx) else { return api_error("Sign in first.", 401) };
    let devices: Vec<Value> = auth::list_devices().into_iter().filter(|d| d["userId"].as_i64() == Some(user.id)).collect();
    ok(json!({ "devices": devices }))
}

async fn revoke_mine(ctx: Ctx, Path(id): Path<i64>) -> Response {
    let Some(user) = signed_in(&ctx) else { return api_error("Sign in first.", 401) };
    sessions::stop_device(id);
    db::exec(&db::conn(), "UPDATE auth_devices SET revoked=1 WHERE id=? AND user_id=?", (id, user.id));
    ok(json!({ "ok": true }))
}

async fn delete_mine(ctx: Ctx, Path(id): Path<i64>) -> Response {
    let Some(user) = signed_in(&ctx) else { return api_error("Sign in first.", 401) };
    db::exec(&db::conn(), "DELETE FROM auth_devices WHERE id=? AND user_id=? AND revoked=1", (id, user.id));
    ok(json!({ "ok": true }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PasswordChange {
    password: String,
    new_password: String,
}

async fn change_password(ctx: Ctx, Json(body): Json<PasswordChange>) -> Response {
    let Some(user) = signed_in(&ctx) else { return api_error("Sign in first.", 401) };
    if !auth::allowed(&format!("password:{}", user.id), 12) {
        return api_error("Too many attempts. Wait a minute.", 429);
    }
    if let Some(invalid) = accounts::validate(&user.username, &body.new_password) {
        return api_error(invalid, 400);
    }
    let name = user.username.clone();
    let hash = match password_task(move || {
        accounts::login(&name, &body.password).map(|_| accounts::hash_password(&body.new_password))
    }).await {
        Ok(Some(hash)) if !hash.is_empty() => hash,
        Ok(None) => return api_error("Incorrect password.", 401),
        Ok(Some(_)) => return api_error("The password operation failed.", 500),
        Err(response) => return response,
    };
    {
        let conn = db::conn();
        db::exec(&conn, "UPDATE users SET password_hash=? WHERE id=?", (&hash, user.id));
        accounts::revoke_sessions(&conn, user.id);
    }
    sessions::stop_user(user.id);
    match auth::create_device("Signed-in device", None, user.id) {
        Ok(dev) => issued(&ctx, dev),
        Err(e) => api_error(&e.to_string(), 500),
    }
}

#[derive(Deserialize)]
struct Avatar {
    avatar: Option<String>,
}

async fn avatar(ctx: Ctx, Json(body): Json<Avatar>) -> Response {
    let Some(user) = signed_in(&ctx) else { return api_error("Sign in first.", 401) };
    let avatar = body.avatar.filter(|a| !a.is_empty());
    if let Some(a) = &avatar {
        let re = regex::Regex::new(r"(?i)^data:image/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/]+=*$").unwrap();
        if !re.is_match(a) {
            return api_error("Use a PNG, JPEG, WebP, or GIF image.", 400);
        }
        if a.len() > 600_000 {
            return api_error("That profile photo is too large.", 413);
        }
    }
    db::exec(&db::conn(), "UPDATE users SET avatar=? WHERE id=?", (&avatar, user.id));
    ok(json!({ "user": accounts::get(user.id) }))
}

async fn list_users(ctx: Ctx) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    ok(json!({ "users": accounts::list() }))
}

#[derive(Deserialize)]
struct NewUser {
    username: String,
    password: String,
    role: String,
}

async fn create_user(ctx: Ctx, Json(body): Json<NewUser>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    if body.role != "user" && body.role != "admin" {
        return api_error("Invalid request.", 422);
    }
    if let Some(invalid) = accounts::validate(&body.username, &body.password) {
        return api_error(invalid, 400);
    }
    let created = match password_task(move || accounts::create(&body.username, &body.password, &body.role, false)).await {
        Ok(result) => result,
        Err(response) => return response,
    };
    match created {
        Ok(user) => {
            let conn = db::conn();
            for lib in db::all(&conn, "SELECT id FROM libraries", []) {
                db::exec(&conn, "INSERT OR IGNORE INTO access_rules(user_id,scope,target,allowed) VALUES(?,'library',?,1)", (user.id, lib.id().to_string()));
            }
            ok(json!({ "user": user }))
        }
        _ => api_error("That username is already taken.", 409),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UserUpdate {
    role: String,
    disabled: bool,
    max_age: Option<i64>,
    block_unrated: bool,
}

async fn update_user(ctx: Ctx, Path(id): Path<i64>, Json(body): Json<UserUpdate>) -> Response {
    let Some(actor) = signed_in(&ctx).filter(|u| u.role == "admin") else { return admin_required() };
    if accounts::get(id).is_none() {
        return api_error("User not found.", 404);
    }
    if body.role != "user" && body.role != "admin" || body.max_age.is_some_and(|a| !(0..=21).contains(&a)) {
        return api_error("Invalid request.", 422);
    }
    if actor.id == id && (body.disabled || body.role != "admin") {
        return api_error("You cannot disable or demote your own administrator account.", 400);
    }
    {
        let conn = db::conn();
        db::exec(&conn, "UPDATE users SET role=?,disabled=?,max_age=?,block_unrated=? WHERE id=?", (&body.role, body.disabled as i64, body.max_age, body.block_unrated as i64, id));
        if body.disabled {
            accounts::revoke_sessions(&conn, id);
        }
    }
    if body.disabled {
        sessions::stop_user(id);
    }
    ok(json!({ "user": accounts::get(id) }))
}

async fn get_rules(ctx: Ctx, Path(id): Path<i64>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let conn = db::conn();
    let rules: Vec<Value> = db::all(&conn, "SELECT scope,target,allowed FROM access_rules WHERE user_id=?", [id]).into_iter().map(Value::Object).collect();
    ok(json!({ "rules": rules }))
}

#[derive(Deserialize)]
struct Rule {
    scope: String,
    target: String,
    allowed: bool,
}

#[derive(Deserialize)]
struct Rules {
    rules: Vec<Rule>,
}

async fn set_rules(ctx: Ctx, Path(id): Path<i64>, Json(body): Json<Rules>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    if accounts::get(id).is_none() {
        return api_error("User not found.", 404);
    }
    if body.rules.len() > 500 || body.rules.iter().any(|r| !["library", "folder", "item"].contains(&r.scope.as_str()) || r.target.is_empty() || r.target.len() > 1000) {
        return api_error("Invalid request.", 422);
    }
    let mut conn = db::conn();
    let Ok(tx) = conn.transaction() else { return api_error("Something went wrong on the server.", 500) };
    let _ = tx.execute("DELETE FROM access_rules WHERE user_id=?", [id]);
    for r in &body.rules {
        let _ = tx.execute("INSERT INTO access_rules(user_id,scope,target,allowed) VALUES(?,?,?,?)", (id, &r.scope, &r.target, r.allowed as i64));
    }
    let _ = tx.commit();
    ok(json!({ "ok": true }))
}

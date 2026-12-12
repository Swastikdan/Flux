//! `/api/auth/*`: owner setup, password login, pairing codes, devices, users
//! and access rules.

mod devices;
mod session;
mod setup;
mod users;

use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::Semaphore;

use crate::accounts;
use crate::auth;
use crate::http::{Ctx, api_error};

// Each Argon2 operation can use 64 MiB, so rate limiting alone cannot cap
// peak memory when many attempts arrive together.
static PASSWORD_TASKS: Semaphore = Semaphore::const_new(4);

/// Run Argon2 work off the async workers, at most four at a time.
async fn password_task<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, Response> {
    let permit = PASSWORD_TASKS
        .try_acquire()
        .map_err(|_| api_error("The server is busy. Try again shortly.", 429))?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        work()
    })
    .await
    .map_err(|_| api_error("The password operation failed.", 500))
}

pub fn routes() -> Router {
    let router = Router::new();
    #[cfg(feature = "dev-admin")]
    let router = if auth::dev_login_token().is_some() {
        router.route("/api/auth/dev-login", get(session::dev_login))
    } else {
        router
    };
    router
        .route("/api/auth/setup", get(setup::setup))
        .route("/api/auth/certificate", get(setup::certificate))
        .route("/api/auth/setup/owner", post(setup::setup_owner))
        .route("/api/auth/setup/progress", post(setup::setup_progress))
        .route("/api/auth/setup/complete", post(setup::setup_complete))
        .route("/api/auth/me", get(session::me))
        .route("/api/auth/login", post(session::login))
        .route(
            "/api/auth/local",
            post(|| async { api_error("Sign in with your username and password.", 403) }),
        )
        .route("/api/auth/pair", post(session::pair))
        .route("/api/auth/pairing-code", post(session::pairing_code))
        .route("/api/auth/logout", post(session::logout))
        .route("/api/auth/admin/devices", get(devices::admin_devices))
        .route(
            "/api/auth/admin/devices/{id}/revoke",
            post(devices::admin_revoke),
        )
        .route(
            "/api/auth/admin/devices/{id}",
            delete(devices::admin_delete_device),
        )
        .route("/api/auth/devices", get(devices::my_devices))
        .route("/api/auth/devices/{id}/revoke", post(devices::revoke_mine))
        .route("/api/auth/devices/{id}", delete(devices::delete_mine))
        .route("/api/auth/password", post(users::change_password))
        .route("/api/auth/avatar", put(users::avatar))
        .route(
            "/api/auth/users",
            get(users::list_users).post(users::create_user),
        )
        .route("/api/auth/users/{id}", put(users::update_user))
        .route(
            "/api/auth/users/{id}/rules",
            get(users::get_rules).put(users::set_rules),
        )
}

/// The sign-in response: a new device token, also set as the session cookie.
fn issued(ctx: &Ctx, value: auth::Issued) -> Response {
    let body = json!({
        "token": value.token,
        "device": value.device,
        "user": accounts::get(value.device.user_id),
        "serverId": crate::identity::server_id(),
    });
    (
        [
            (header::SET_COOKIE, auth::session_cookie(ctx, &value.token)),
            (header::CACHE_CONTROL, "no-store".to_string()),
        ],
        Json(body),
    )
        .into_response()
}

#[derive(Deserialize)]
struct Credentials {
    username: String,
    password: String,
    name: Option<String>,
}

fn bad_credentials(c: &Credentials) -> bool {
    !(3..=40).contains(&c.username.chars().count())
        || c.password.is_empty()
        || c.password.chars().count() > 128
}

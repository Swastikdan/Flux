//! Request context and response helpers shared by every route module.

use std::net::SocketAddr;

use axum::extract::{ConnectInfo, FromRequestParts};
use axum::http::request::Parts;
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{Value, json};

use crate::accounts::User;
use crate::auth;

/// Marker inserted by the TLS listener so handlers know the scheme.
#[derive(Clone, Copy)]
pub struct Https;

/// The caller resolved once by the auth guard, so handlers that ask for the
/// user (often several times per request) never repeat the token lookups.
#[derive(Clone)]
pub struct ResolvedUser(pub Option<User>);

/// Everything a handler needs to know about the caller.
#[derive(Clone)]
pub struct Ctx {
    pub peer: Option<SocketAddr>,
    pub headers: HeaderMap,
    pub method: Method,
    pub uri: Uri,
    pub https: bool,
    resolved: Option<ResolvedUser>,
}

impl<S: Send + Sync> FromRequestParts<S> for Ctx {
    type Rejection = std::convert::Infallible;
    async fn from_request_parts(parts: &mut Parts, _: &S) -> std::result::Result<Self, Self::Rejection> {
        Ok(Ctx::from_parts(parts))
    }
}

impl Ctx {
    pub fn from_parts(parts: &Parts) -> Self {
        Ctx {
            peer: parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|c| c.0),
            headers: parts.headers.clone(),
            method: parts.method.clone(),
            uri: parts.uri.clone(),
            https: parts.extensions.get::<Https>().is_some(),
            resolved: parts.extensions.get::<ResolvedUser>().cloned(),
        }
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).and_then(|v| v.to_str().ok())
    }

    fn host(&self) -> Option<&str> {
        request_host(&self.headers, &self.uri)
    }

    pub fn remote_ip(&self) -> Option<String> {
        self.peer.map(|p| p.ip().to_string())
    }

    pub fn is_loopback(&self) -> bool {
        self.peer.is_some_and(|p| {
            let ip = p.ip();
            ip.is_loopback() || ip.to_string().starts_with("::ffff:127.0.0.1")
        })
    }

    /// Loopback caller, a loopback Host, and no proxy forwarding headers.
    pub fn is_direct_loopback(&self) -> bool {
        if !self.is_loopback() {
            return false;
        }
        let host = self.host().unwrap_or("");
        let hostname = if host.starts_with('[') {
            host.split(']').next().map(|h| format!("{h}]")).unwrap_or_default()
        } else {
            host.split(':').next().unwrap_or("").to_string()
        };
        if !["localhost", "127.0.0.1", "[::1]", "::1"].contains(&hostname.as_str()) {
            return false;
        }
        !["forwarded", "x-forwarded-for", "cf-connecting-ip", "x-real-ip", "x-forwarded-host"]
            .iter()
            .any(|h| self.headers.get(*h).is_some())
    }

    pub fn token(&self) -> Option<String> {
        auth::token_from_headers(&self.headers)
    }

    pub fn user(&self) -> Option<User> {
        if let Some(ResolvedUser(user)) = &self.resolved {
            return user.clone();
        }
        auth::request_user(&self.headers)
    }

    pub fn is_admin(&self) -> bool {
        self.user().is_some_and(|u| u.role == "admin")
    }

    /// The scheme+host the client used, for same-origin checks.
    pub fn origin(&self) -> String {
        let scheme = if self.https { "https" } else { "http" };
        format!("{scheme}://{}", self.host().unwrap_or("localhost"))
    }
}

pub fn request_host<'a>(headers: &'a HeaderMap, uri: &'a Uri) -> Option<&'a str> {
    headers.get(axum::http::header::HOST).and_then(|host| host.to_str().ok())
        .or_else(|| uri.authority().map(|authority| authority.as_str()))
}

/// `{ "error": message }` with a status, the shape every route returns.
pub fn api_error(message: &str, status: u16) -> Response {
    (
        StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_REQUEST),
        Json(json!({ "error": message })),
    )
        .into_response()
}

pub fn ok(value: Value) -> Response {
    Json(value).into_response()
}

pub fn admin_required() -> Response {
    api_error("Administrator access required.", 403)
}

/// Sensitive on-host operations require an administrator on a direct local connection.
pub fn require_local_owner(ctx: &Ctx) -> Result<(), Response> {
    if !ctx.is_direct_loopback() {
        return Err(api_error("This action is only available on the computer running Flux.", 403));
    }
    if !ctx.is_admin() {
        return Err(admin_required());
    }
    Ok(())
}

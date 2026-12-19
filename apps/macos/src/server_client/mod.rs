//! Client for an external Flux Server.
//!
//! The stable Mac client keeps its own local catalog and treats the server as
//! an external source. Credentials live in the local profile; catalog rows are fetched
//! over the public API and converted into display items by the app shell.
//!
//! - [`session`]: the locally saved [`ServerSession`].
//! - [`types`]: API response shapes.
//! - [`client`]: [`ServerClient`] calls for a signed-in session.
//! - This module: errors, the shared HTTP agent, and sign-in calls.

// The response types in `types` mirror the server's JSON API. Keeping the full
// shape documents the contract and lets the UI adopt fields it does not render
// yet, so unused fields are expected in this module.
#![allow(dead_code)]

mod client;
mod session;
#[cfg(test)]
mod tests;
mod types;

use std::fmt;
use std::sync::LazyLock;
use std::time::Duration;

use anyhow::{anyhow, Result};
use serde::de::DeserializeOwned;
use serde_json::Value;

pub use client::ServerClient;
pub use session::*;
pub use types::*;

#[derive(serde::Deserialize)]
struct Routes {
    status: &'static str,
    auth: &'static str,
    login: &'static str,
    pair: &'static str,
    home: &'static str,
    items: &'static str,
    play: &'static str,
    progress: &'static str,
}

static ROUTES: LazyLock<Routes> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../../packages/api-client/src/contracts/routes.json"
    ))
    .expect("invalid Flux API routes")
});

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const IO_TIMEOUT: Duration = Duration::from_secs(20);

/// A failed server call, with what the UI needs to react to it.
#[derive(Debug)]
pub struct ServerError {
    pub message: String,
    pub status: Option<u16>,
    pub unauthorized: bool,
    /// Set when the server presented a certificate the user has not trusted yet.
    pub certificate: Option<crate::server_trust::PeerCertificate>,
}

impl fmt::Display for ServerError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for ServerError {}

impl ServerError {
    pub(super) fn network(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            status: None,
            unauthorized: false,
            certificate: None,
        }
    }

    /// A transport failure, or an untrusted certificate the user can confirm.
    pub(super) fn transport(error: impl fmt::Display) -> Self {
        match crate::server_trust::take_rejected() {
            Some(certificate) => Self {
                message:
                    "This server uses its own certificate. Check the fingerprint, then trust it."
                        .into(),
                status: None,
                unauthorized: false,
                certificate: Some(certificate),
            },
            None => Self::network(format!("Could not reach the server: {error}")),
        }
    }
    fn status(status: u16, message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            status: Some(status),
            unauthorized: status == 401,
            certificate: None,
        }
    }
}

pub(super) fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .tls_config(crate::server_trust::client_config())
        .timeout_connect(CONNECT_TIMEOUT)
        .timeout_read(IO_TIMEOUT)
        .timeout_write(IO_TIMEOUT)
        .build()
}

pub(super) fn normalize_address(address: &str) -> Result<String> {
    let value = address.trim().split(['?', '#']).next().unwrap_or_default();
    if value.is_empty() || value.contains(char::is_whitespace) || value.contains('\\') {
        return Err(anyhow!("Enter a valid server address."));
    }
    let (scheme, rest) = match value.split_once("://") {
        Some((scheme, rest)) if scheme.eq_ignore_ascii_case("https") => ("https", rest),
        Some((scheme, rest)) if scheme.eq_ignore_ascii_case("http") => ("http", rest),
        Some(_) => return Err(anyhow!("Use an HTTP or HTTPS server address.")),
        None => ("", value),
    };
    let authority = rest.split('/').next().unwrap_or_default();
    if authority.is_empty() || authority.contains('@') || authority.starts_with(':') {
        return Err(anyhow!("Enter a server address without credentials."));
    }
    let host = authority.split_once(']').map_or_else(
        || authority.split(':').next().unwrap_or_default(),
        |(host, _)| host.trim_start_matches('['),
    );
    let local = host.eq_ignore_ascii_case("localhost")
        || host
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback());
    let scheme = match scheme {
        "" if local => "http",
        "" => "https",
        explicit => explicit,
    };
    Ok(format!("{scheme}://{}", rest.trim_end_matches('/')))
}

pub(super) fn read_error(response: ureq::Response) -> ServerError {
    let status = response.status();
    let message = response
        .into_json::<Value>()
        .ok()
        .and_then(|value| value["error"].as_str().map(str::to_owned))
        .unwrap_or_else(|| format!("The server returned HTTP {status}."));
    ServerError::status(status, message)
}

pub(super) fn call_response<T: DeserializeOwned>(
    response: Result<ureq::Response, ureq::Error>,
) -> Result<T, ServerError> {
    match response {
        Ok(response) => response.into_json::<T>().map_err(|error| {
            ServerError::network(format!("Could not read the server response: {error}"))
        }),
        Err(ureq::Error::Status(_, response)) => Err(read_error(response)),
        Err(ureq::Error::Transport(error)) => Err(ServerError::transport(error)),
    }
}

/// Reads `/api/server/status` to check an address is a Flux Server.
pub fn probe(address: &str) -> Result<Value, ServerError> {
    let address =
        normalize_address(address).map_err(|error| ServerError::network(error.to_string()))?;
    let url = format!("{address}{}", ROUTES.status);
    call_response(agent().get(&url).call())
}

/// Signs in with a username and password and returns a new session.
pub fn login(address: &str, username: &str, password: &str) -> Result<ServerSession, ServerError> {
    let address =
        normalize_address(address).map_err(|error| ServerError::network(error.to_string()))?;
    let url = format!("{address}{}{}", ROUTES.auth, ROUTES.login);
    let value: Value = call_response(agent().post(&url).send_json(serde_json::json!({
        "username": username.trim(),
        "password": password,
        "name": "Flux for Mac"
    })))?;
    session_from(address, value)
}

/// Signs in with a pairing code shown by the server and returns a new session.
pub fn pair(address: &str, code: &str) -> Result<ServerSession, ServerError> {
    let address =
        normalize_address(address).map_err(|error| ServerError::network(error.to_string()))?;
    let url = format!("{address}{}{}", ROUTES.auth, ROUTES.pair);
    let value: Value = call_response(agent().post(&url).send_json(serde_json::json!({
        "code": code.trim(),
        "name": "Flux for Mac"
    })))?;
    session_from(address, value)
}

pub(super) fn session_from(address: String, value: Value) -> Result<ServerSession, ServerError> {
    let token = value["token"].as_str().ok_or_else(|| {
        ServerError::network("The server returned an incomplete sign-in response.")
    })?;
    let user = value["user"]
        .as_object()
        .ok_or_else(|| ServerError::network("The server returned an incomplete account."))?;
    let device = value["device"]
        .as_object()
        .ok_or_else(|| ServerError::network("The server returned an incomplete device."))?;
    Ok(ServerSession {
        address,
        server_id: value["serverId"].as_str().unwrap_or_default().to_string(),
        token: token.to_string(),
        user: ServerUser {
            id: user["id"].as_i64().unwrap_or_default(),
            username: user["username"].as_str().unwrap_or_default().to_string(),
            role: user["role"].as_str().unwrap_or_default().to_string(),
        },
        device: ServerDevice {
            id: match &device["id"] {
                Value::String(id) => id.clone(),
                Value::Number(id) => id.to_string(),
                _ => {
                    return Err(ServerError::network(
                        "The server returned an incomplete device.",
                    ))
                }
            },
            name: device["name"].as_str().unwrap_or_default().to_string(),
        },
        certificate: None,
    })
}

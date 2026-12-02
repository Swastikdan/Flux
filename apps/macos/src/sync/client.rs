//! The sync protocol client: address rules and one authenticated JSON call.

use std::time::Duration;

use serde_json::Value;

use super::PROTOCOL;

/// A failed sync call: HTTP status (0 for network errors), message and
/// the server's `Retry-After`, if any.
#[derive(Debug, Clone)]
pub struct SyncError {
    pub(super) status: u16,
    pub(super) message: String,
    pub(super) retry_after: Option<u64>,
}

impl SyncError {
    pub(super) fn new(status: u16, message: impl Into<String>) -> Self {
        Self { status, message: message.into(), retry_after: None }
    }
    pub(super) fn unauthorized(&self) -> bool {
        matches!(self.status, 401 | 403)
    }
    pub(super) fn transient(&self) -> bool {
        matches!(self.status, 0 | 408 | 425 | 429) || self.status >= 500
    }
}

impl std::fmt::Display for SyncError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

/// `client.ts` `normalizeBackendUrl`: HTTPS (plain HTTP only on loopback),
/// no credentials, query or fragment, no trailing slash.
pub fn normalize_url(input: &str) -> Result<String, String> {
    let raw = input.trim();
    if raw.is_empty() {
        return Err("Enter a sync server address.".into());
    }
    let invalid = || "That sync server address is not a valid URL.".to_string();
    let (scheme, rest) = match raw.split_once("://") {
        Some((scheme, rest)) if !scheme.is_empty() && scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c)) => {
            (scheme.to_ascii_lowercase(), rest)
        }
        _ => ("https".to_string(), raw),
    };
    let rest = rest.split(['?', '#']).next().unwrap_or_default();
    let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
    if authority.contains('@') {
        return Err("Do not put credentials in the sync server address.".into());
    }
    let authority = authority.to_ascii_lowercase();
    let host = if authority.starts_with('[') {
        authority.split(']').next().map(|h| format!("{h}]")).unwrap_or_default()
    } else {
        authority.split(':').next().unwrap_or_default().to_string()
    };
    if host.is_empty() || host.contains(char::is_whitespace) {
        return Err(invalid());
    }
    let loopback = host == "localhost"
        || host == "[::1]"
        || (host.starts_with("127.") && host.split('.').count() == 4 && host.split('.').all(|part| part.parse::<u8>().is_ok()));
    if scheme != "https" && !(scheme == "http" && loopback) {
        return Err("Sync servers must use HTTPS.".into());
    }
    Ok(format!("{scheme}://{authority}/{path}").trim_end_matches('/').to_string())
}

pub(super) struct Client {
    pub(super) url: String,
    pub(super) token: Option<String>,
    pub(super) device: Option<String>,
}

impl Client {
    pub(super) fn call(&self, method: &str, path: &str, body: Option<Value>) -> Result<Value, SyncError> {
        // Web PKI, plus a Flux Server LAN certificate the user trusted by fingerprint.
        let agent = ureq::AgentBuilder::new().tls_config(crate::server_trust::client_config()).timeout(Duration::from_secs(20)).build();
        let mut request = agent
            .request(method, &format!("{}{path}", self.url))
            .set("Accept", "application/json")
            .set("Flux-Sync-Protocol", &PROTOCOL.to_string());
        if let Some(device) = &self.device {
            request = request.set("Flux-Device-Id", device);
        }
        if let Some(token) = &self.token {
            request = request.set("Authorization", &format!("Bearer {token}"));
        }
        let response = match body {
            Some(body) => request.send_json(body),
            None => request.call(),
        };
        match response {
            Ok(response) => response.into_json().map_err(|_| SyncError::new(0, "The sync server sent an invalid response.")),
            Err(ureq::Error::Status(status, response)) => {
                let retry_after = response.header("Retry-After").and_then(|value| value.trim().parse().ok());
                let message = response
                    .into_json::<Value>()
                    .ok()
                    .and_then(|body| body.get("error").and_then(Value::as_str).map(str::to_string))
                    .unwrap_or_else(|| format!("Sync server error ({status})."));
                Err(SyncError { status, message, retry_after })
            }
            Err(_) => Err(SyncError::new(0, "Could not reach the sync server.")),
        }
    }
}

//! Remote-access settings validation and the public reachability check.

use std::time::Instant;

use axum::response::Response;
use once_cell::sync::Lazy;
use serde_json::{Value, json};

use super::libraries::expand;
use crate::http::{Ctx, admin_required, api_error, ok};
use crate::{APP_VERSION, config};

/// Remote-access settings: validated here so a bad value never reaches config.json.
pub(super) async fn network_patch(
    body: &serde_json::Map<String, Value>,
    patch: &mut serde_json::Map<String, Value>,
) -> Result<(), Response> {
    if let Some(port) = body.get("httpsPort").filter(|v| !v.is_null()) {
        let Some(port) = port.as_u64().filter(|p| *p <= u64::from(u16::MAX)) else {
            return Err(api_error(
                "The HTTPS port must be between 1 and 65535, or 0 for the default.",
                422,
            ));
        };
        if port != 0 && port == u64::from(config::get().port) {
            return Err(api_error(
                "The HTTPS port must differ from the local port.",
                422,
            ));
        }
        patch.insert("httpsPort".into(), json!(port));
    }
    if let Some(proxies) = body.get("trustedProxies").filter(|v| !v.is_null()) {
        let list: Option<Vec<String>> = proxies.as_array().and_then(|items| {
            items
                .iter()
                .map(|v| {
                    v.as_str()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(String::from)
                })
                .collect()
        });
        let Some(list) = list else {
            return Err(api_error(
                "Trusted proxies must be a list of addresses.",
                422,
            ));
        };
        if let Some(bad) = list.iter().find(|p| config::Cidr::parse(p).is_none()) {
            return Err(api_error(
                &format!("“{bad}” is not an IP address or CIDR range."),
                422,
            ));
        }
        patch.insert("trustedProxies".into(), json!(list));
    }
    if let Some(url) = body.get("publicUrl").and_then(Value::as_str) {
        let url = if url.trim().is_empty() {
            String::new()
        } else {
            config::normalize_public_url(url).ok_or_else(|| {
                api_error(
                    "Use an https:// address without a path, like https://flux.example.com.",
                    422,
                )
            })?
        };
        patch.insert("publicUrl".into(), json!(url));
    }
    let cert = body
        .get("tlsCertPath")
        .and_then(Value::as_str)
        .map(str::trim);
    let key = body
        .get("tlsKeyPath")
        .and_then(Value::as_str)
        .map(str::trim);
    match (cert, key) {
        (None, None) => {}
        (Some(""), Some("")) => {
            patch.insert("tlsCertPath".into(), json!(""));
            patch.insert("tlsKeyPath".into(), json!(""));
        }
        (Some(cert), Some(key)) if !cert.is_empty() && !key.is_empty() => {
            if ![cert, key]
                .iter()
                .all(|p| p.starts_with('/') || p.starts_with("~/"))
            {
                return Err(api_error(
                    "Use full paths for the certificate and key.",
                    422,
                ));
            }
            let (cert, key) = (expand(cert), expand(key));
            if let Err(err) = crate::tls::read_supplied(&cert, &key).await {
                return Err(api_error(&format!("{err:#}"), 422));
            }
            patch.insert("tlsCertPath".into(), json!(cert.to_string_lossy()));
            patch.insert("tlsKeyPath".into(), json!(key.to_string_lossy()));
        }
        _ => {
            return Err(api_error(
                "Set both the certificate and key paths, or clear both.",
                422,
            ));
        }
    }
    Ok(())
}

/// Fetch this server's status through its public address, the way a remote client would.
pub(super) async fn reachability(ctx: Ctx) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let Some(url) = config::public_url() else {
        return api_error("Set a public address first.", 409);
    };
    ok(check_public_url(&url).await)
}

async fn check_public_url(url: &str) -> Value {
    static TRUSTED: Lazy<reqwest::Client> = Lazy::new(|| probe_client(false));
    static ANY_CERT: Lazy<reqwest::Client> = Lazy::new(|| probe_client(true));
    let target = format!("{url}/api/server/status");
    let started = Instant::now();
    let fail = |message: &str| json!({ "url": url, "reachable": false, "trusted": false, "message": message });
    let identify = |body: Option<Value>| {
        body.is_some_and(|b| b["serverId"].as_str() == Some(crate::identity::server_id().as_str()))
    };
    match TRUSTED.get(&target).send().await {
        Ok(res) if res.status().is_success() => {
            if identify(res.json().await.ok()) {
                json!({ "url": url, "reachable": true, "trusted": true, "latencyMs": started.elapsed().as_millis() as u64 })
            } else {
                fail("That address answers, but it is not this Flux server.")
            }
        }
        Ok(res) => fail(&format!(
            "That address answered with HTTP {}. Check the reverse proxy.",
            res.status().as_u16()
        )),
        Err(err) => {
            let detail = format!("{err:?}").to_lowercase();
            if detail.contains("certificate")
                || detail.contains("unknownissuer")
                || detail.contains("notvalidforname")
            {
                let same_server = match ANY_CERT.get(&target).send().await {
                    Ok(res) => identify(res.json().await.ok()),
                    Err(_) => false,
                };
                if same_server {
                    return json!({
                        "url": url, "reachable": true, "trusted": false,
                        "message": "Reachable, but the certificate is not trusted for this address, so browsers will warn. Use a certificate from a public authority such as Let’s Encrypt.",
                    });
                }
                return fail("The certificate is not valid for this address.");
            }
            if err.is_timeout() {
                return fail("Timed out. Check port forwarding on the router and the firewall.");
            }
            if detail.contains("dns") {
                return fail("This domain does not resolve. Check its DNS record.");
            }
            fail(
                "Could not connect. Check port forwarding, the firewall and the reverse proxy. Some routers cannot reach their own public address from inside the network; test from mobile data if this persists.",
            )
        }
    }
}

fn probe_client(accept_any_cert: bool) -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .danger_accept_invalid_certs(accept_any_cert)
        .user_agent(format!("Flux/{APP_VERSION} reachability"))
        .build()
        .expect("http client")
}

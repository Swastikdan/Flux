//! Request context and response helpers shared by every route module.

use std::net::{IpAddr, SocketAddr};

use axum::Json;
use axum::extract::{ConnectInfo, FromRequestParts};
use axum::http::request::Parts;
use axum::http::{Extensions, HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};

use crate::accounts::User;
use crate::auth;

/// Marker inserted by the TLS listener so handlers know the scheme.
#[derive(Clone, Copy)]
pub struct Https;

/// The caller resolved once by the auth guard, so handlers that ask for the
/// user (often several times per request) never repeat the token lookups.
#[derive(Clone)]
pub struct Resolved {
    pub user: Option<User>,
    pub device: Option<auth::Device>,
}

/// Everything a handler needs to know about the caller.
#[derive(Clone)]
pub struct Ctx {
    pub peer: Option<SocketAddr>,
    pub headers: HeaderMap,
    pub method: Method,
    pub uri: Uri,
    /// TLS here, or `X-Forwarded-Proto: https` from a trusted proxy.
    pub https: bool,
    /// The original client, unwrapped from X-Forwarded-For behind a trusted proxy.
    client: Option<IpAddr>,
    forwarded_host: Option<String>,
    resolved: Option<Resolved>,
}

impl<S: Send + Sync> FromRequestParts<S> for Ctx {
    type Rejection = std::convert::Infallible;
    async fn from_request_parts(
        parts: &mut Parts,
        _: &S,
    ) -> std::result::Result<Self, Self::Rejection> {
        Ok(Ctx::from_parts(parts))
    }
}

impl Ctx {
    pub fn from_parts(parts: &Parts) -> Self {
        let peer = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map(|c| c.0);
        let forwarded =
            peer.and_then(|p| forwarded(p.ip(), &parts.headers, crate::config::is_trusted_proxy));
        Ctx {
            peer,
            headers: parts.headers.clone(),
            method: parts.method.clone(),
            uri: parts.uri.clone(),
            https: parts.extensions.get::<Https>().is_some()
                || forwarded.as_ref().is_some_and(|f| f.https),
            client: forwarded
                .as_ref()
                .map(|f| f.client)
                .or(peer.map(|p| p.ip())),
            forwarded_host: forwarded.and_then(|f| f.host),
            resolved: parts.extensions.get::<Resolved>().cloned(),
        }
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).and_then(|v| v.to_str().ok())
    }

    fn host(&self) -> Option<&str> {
        self.forwarded_host
            .as_deref()
            .or_else(|| request_host(&self.headers, &self.uri))
    }

    pub fn remote_ip(&self) -> Option<String> {
        self.client.map(|ip| ip.to_canonical().to_string())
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
            host.split(']')
                .next()
                .map(|h| format!("{h}]"))
                .unwrap_or_default()
        } else {
            host.split(':').next().unwrap_or("").to_string()
        };
        if !["localhost", "127.0.0.1", "[::1]", "::1"].contains(&hostname.as_str()) {
            return false;
        }
        ![
            "forwarded",
            "x-forwarded-for",
            "cf-connecting-ip",
            "x-real-ip",
            "x-forwarded-host",
            "x-forwarded-proto",
        ]
        .iter()
        .any(|h| self.headers.get(*h).is_some())
    }

    pub fn token(&self) -> Option<String> {
        auth::token_from_headers(&self.headers)
    }

    pub fn user(&self) -> Option<User> {
        if let Some(resolved) = &self.resolved {
            return resolved.user.clone();
        }
        auth::request_user(&self.headers)
    }

    /// The signed-in device the guard verified.
    pub fn device(&self) -> Option<&auth::Device> {
        self.resolved.as_ref()?.device.as_ref()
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

/// What a trusted reverse proxy reports about the original request.
#[derive(Debug, PartialEq)]
struct Forwarded {
    client: IpAddr,
    https: bool,
    host: Option<String>,
}

fn first_value(headers: &HeaderMap, name: &str) -> Option<String> {
    let value = headers.get(name)?.to_str().ok()?.split(',').next()?.trim();
    (!value.is_empty()).then(|| value.to_string())
}

/// X-Forwarded-* from a trusted peer. The client is the rightmost
/// X-Forwarded-For entry that is not itself a trusted proxy, so a client
/// cannot spoof its address by sending its own header.
fn forwarded(
    peer: IpAddr,
    headers: &HeaderMap,
    trusted: impl Fn(IpAddr) -> bool,
) -> Option<Forwarded> {
    let any = ["x-forwarded-for", "x-forwarded-proto", "x-forwarded-host"]
        .iter()
        .any(|h| headers.contains_key(*h));
    if !any || !trusted(peer) {
        return None;
    }
    let chain: Vec<IpAddr> = headers
        .get_all("x-forwarded-for")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(','))
        .filter_map(|ip| ip.trim().parse::<IpAddr>().ok())
        .collect();
    let client = chain
        .iter()
        .rev()
        .find(|ip| !trusted(**ip))
        .or(chain.first())
        .copied()
        .unwrap_or(peer);
    Some(Forwarded {
        client,
        https: first_value(headers, "x-forwarded-proto")
            .is_some_and(|p| p.eq_ignore_ascii_case("https")),
        host: first_value(headers, "x-forwarded-host"),
    })
}

/// The Host the client used, after trusted-proxy unwrapping, for origin checks.
pub fn client_host(headers: &HeaderMap, uri: &Uri, extensions: &Extensions) -> Option<String> {
    extensions
        .get::<ConnectInfo<SocketAddr>>()
        .and_then(|c| forwarded(c.0.ip(), headers, crate::config::is_trusted_proxy))
        .and_then(|f| f.host)
        .or_else(|| request_host(headers, uri).map(String::from))
}

fn request_host<'a>(headers: &'a HeaderMap, uri: &'a Uri) -> Option<&'a str> {
    headers
        .get(axum::http::header::HOST)
        .and_then(|host| host.to_str().ok())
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

/// JSON smaller than one network packet gains nothing from gzip.
pub const MIN_GZIP: u64 = 1400;

pub fn gzip(bytes: &[u8]) -> Vec<u8> {
    use std::io::Write;
    let mut out = flate2::write::GzEncoder::new(
        Vec::with_capacity(bytes.len() / 6),
        flate2::Compression::new(4),
    );
    // Writing to memory cannot fail.
    let _ = out.write_all(bytes);
    out.finish().unwrap_or_default()
}

pub fn accepts(header_value: Option<&str>, encoding: &str) -> bool {
    let header = header_value.unwrap_or_default().to_ascii_lowercase();
    let wanted = |name: &str| {
        header.split(',').find_map(|part| {
            let mut it = part.split(';').map(str::trim);
            it.next().filter(|n| *n == name)?;
            let quality = it.find_map(|p| p.strip_prefix("q=")?.parse::<f32>().ok());
            Some(quality.unwrap_or(1.0) > 0.0)
        })
    };
    // What is said about this encoding wins over the wildcard.
    wanted(encoding).or_else(|| wanted("*")).unwrap_or(false)
}

pub fn accepts_gzip(headers: &HeaderMap) -> bool {
    accepts(
        headers
            .get(axum::http::header::ACCEPT_ENCODING)
            .and_then(|v| v.to_str().ok()),
        "gzip",
    )
}

/// Whether the client already holds the version named by `etag`.
pub fn not_modified(headers: &HeaderMap, etag: &str) -> bool {
    headers
        .get(axum::http::header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            let bare = etag.trim_start_matches("W/");
            v.split(',')
                .map(str::trim)
                .any(|t| t == "*" || t.trim_start_matches("W/") == bare)
        })
}

pub fn admin_required() -> Response {
    api_error("Administrator access required.", 403)
}

/// Sensitive on-host operations require an administrator on a direct local connection.
pub fn require_local_owner(ctx: &Ctx) -> Result<(), Response> {
    if !ctx.is_direct_loopback() {
        return Err(api_error(
            "This action is only available on the computer running Flux.",
            403,
        ));
    }
    if !ctx.is_admin() {
        return Err(admin_required());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Cidr;

    fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for (k, v) in pairs {
            map.append(*k, v.parse().unwrap());
        }
        map
    }

    fn trusted(ranges: &'static [&'static str]) -> impl Fn(IpAddr) -> bool {
        move |ip| ranges.iter().any(|r| Cidr::parse(r).unwrap().contains(ip))
    }

    #[test]
    fn ignores_forwarded_headers_from_untrusted_peers() {
        let h = headers(&[
            ("x-forwarded-for", "203.0.113.9"),
            ("x-forwarded-proto", "https"),
        ]);
        assert_eq!(
            forwarded("192.168.1.20".parse().unwrap(), &h, trusted(&["127.0.0.1"])),
            None
        );
    }

    #[test]
    fn unwraps_client_scheme_and_host_from_a_trusted_proxy() {
        let h = headers(&[
            ("x-forwarded-for", "198.51.100.7, 203.0.113.9"),
            ("x-forwarded-proto", "https"),
            ("x-forwarded-host", "flux.example.com"),
        ]);
        let f = forwarded("127.0.0.1".parse().unwrap(), &h, trusted(&["127.0.0.1"])).unwrap();
        // 198.51.100.7 was supplied by the client and is not believed.
        assert_eq!(f.client, "203.0.113.9".parse::<IpAddr>().unwrap());
        assert!(f.https);
        assert_eq!(f.host.as_deref(), Some("flux.example.com"));
    }

    #[test]
    fn skips_chained_trusted_proxies() {
        let h = headers(&[
            ("x-forwarded-for", "203.0.113.9, 10.0.0.5"),
            ("x-forwarded-proto", "http"),
        ]);
        let f = forwarded(
            "::ffff:127.0.0.1".parse().unwrap(),
            &h,
            trusted(&["127.0.0.1", "10.0.0.0/8"]),
        )
        .unwrap();
        assert_eq!(f.client, "203.0.113.9".parse::<IpAddr>().unwrap());
        assert!(!f.https);
    }

    #[test]
    fn cidr_matching() {
        let lan = Cidr::parse("192.168.0.0/16").unwrap();
        assert!(lan.contains("192.168.4.2".parse().unwrap()));
        assert!(!lan.contains("10.0.0.1".parse().unwrap()));
        assert!(
            Cidr::parse("0.0.0.0/0")
                .unwrap()
                .contains("8.8.8.8".parse().unwrap())
        );
        assert!(Cidr::parse("::1").unwrap().contains("::1".parse().unwrap()));
        assert!(
            Cidr::parse("fd00::/8")
                .unwrap()
                .contains("fd12::1".parse().unwrap())
        );
        assert_eq!(Cidr::parse("10.0.0.0/33"), None);
        assert_eq!(Cidr::parse("proxy.local"), None);
    }

    #[test]
    fn public_url_must_be_a_bare_https_origin() {
        use crate::config::normalize_public_url as n;
        assert_eq!(
            n(" https://Flux.Example.com/ ").as_deref(),
            Some("https://flux.example.com")
        );
        assert_eq!(
            n("https://flux.example.com:8443").as_deref(),
            Some("https://flux.example.com:8443")
        );
        assert_eq!(n("http://flux.example.com"), None);
        assert_eq!(n("https://flux.example.com/media"), None);
        assert_eq!(n("https://"), None);
    }
}

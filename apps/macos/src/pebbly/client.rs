//! HTTP client and protocol payloads for Pebbly (`/api/flux/*`).

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const PEBBLY_URL: &str = "https://pebbly.swastik.workers.dev";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PebblyStatus {
    WatchLater,
    Watching,
    Done,
    Dropped,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PebblyMediaType {
    Movie,
    Tv,
}

impl PebblyMediaType {
    pub fn from_kind(kind: &str) -> Self {
        if kind == "tv" || kind == "series" {
            Self::Tv
        } else {
            Self::Movie
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PebblyItem {
    pub tmdb_id: i64,
    pub media_type: PebblyMediaType,
    pub in_watchlist: bool,
    pub progress_status: Option<PebblyStatus>,
    #[serde(default)]
    pub reaction: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub image: Option<String>,
    #[serde(default)]
    pub rating: Option<f64>,
    #[serde(default)]
    pub release_date: Option<String>,
    #[serde(default)]
    pub overview: Option<String>,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PebblyTitle {
    pub tmdb_id: i64,
    pub media_type: PebblyMediaType,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rating: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub overview: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PebblyPushItem {
    #[serde(flatten)]
    pub title: PebblyTitle,
    pub in_watchlist: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress_status: Option<PebblyStatus>,
    // Omission preserves the reaction, explicit null clears it.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "reaction_edit"
    )]
    pub reaction: Option<Option<String>>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PebblyCollection {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub readonly: bool,
    #[serde(default)]
    pub items: Vec<PebblyTitle>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum PebblyCollectionChange {
    Create { id: String, name: String },
    Rename { id: String, name: String },
    Delete { id: String },
    Add { id: String, item: PebblyTitle },
    Remove { id: String, item: PebblyTitle },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PebblyPlaybackProgress {
    pub tmdb_id: i64,
    pub media_type: PebblyMediaType,
    #[serde(default)]
    pub season: Option<i64>,
    #[serde(default)]
    pub episode: Option<i64>,
    pub position: f64,
    pub duration: f64,
    #[serde(default)]
    pub played: bool,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub image: Option<String>,
    #[serde(default)]
    pub release_date: Option<String>,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PebblyPlaybackProgressPush {
    pub tmdb_id: i64,
    pub media_type: PebblyMediaType,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub season: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub episode: Option<i64>,
    pub position: f64,
    pub duration: f64,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub played: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub clear: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct LinkChallenge {
    pub url: String,
    pub device_code: String,
    pub user_code: String,
    pub verification_url: String,
    pub expires_at: i64,
    pub interval: u64,
}

#[derive(Clone, Debug, PartialEq)]
pub enum PollResult {
    Pending,
    Approved { token: String },
    Terminal(String),
}

#[derive(Clone, Debug)]
pub struct PebblyError {
    pub status: u16,
    pub message: String,
}

impl PebblyError {
    pub fn unauthorized(&self) -> bool {
        self.status == 401
    }

    pub fn terminal_collection_change(&self) -> bool {
        matches!(self.status, 400 | 403 | 409)
    }

    pub fn transient(&self) -> bool {
        matches!(self.status, 0 | 408 | 425 | 429) || self.status >= 500
    }
}

impl std::fmt::Display for PebblyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

pub fn base_url(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        PEBBLY_URL.to_string()
    } else {
        trimmed.trim_end_matches('/').to_string()
    }
}

#[derive(Clone)]
pub struct Client {
    pub url: String,
    pub token: Option<String>,
}

impl Client {
    pub fn new(url: &str, token: Option<String>) -> Self {
        Self {
            url: base_url(url),
            token,
        }
    }

    fn agent(&self) -> ureq::Agent {
        ureq::AgentBuilder::new()
            .tls_config(crate::server_trust::client_config())
            .timeout(Duration::from_secs(12))
            .build()
    }

    fn call_public(
        &self,
        method: &str,
        path: &str,
        body: Option<Value>,
    ) -> Result<(u16, Value), PebblyError> {
        let mut req = self.agent().request(method, &format!("{}{path}", self.url));
        if body.is_some() {
            req = req.set("Content-Type", "application/json");
        }
        let response = match body {
            Some(payload) => req.send_json(payload),
            None => req.call(),
        };
        match response {
            Ok(resp) => {
                let status = resp.status();
                let value = resp.into_json().unwrap_or(Value::Null);
                Ok((status, value))
            }
            Err(ureq::Error::Status(status, resp)) => {
                let value = resp.into_json().unwrap_or(Value::Null);
                Ok((status, value))
            }
            Err(_) => Err(PebblyError {
                status: 0,
                message: "Could not reach Pebbly. Check your connection.".into(),
            }),
        }
    }

    fn call_auth(
        &self,
        method: &str,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value, PebblyError> {
        let Some(token) = &self.token else {
            return Err(PebblyError {
                status: 401,
                message: "Pebbly is not connected.".into(),
            });
        };
        let mut req = self
            .agent()
            .request(method, &format!("{}{path}", self.url))
            .set("Authorization", &format!("Bearer {token}"));
        if body.is_some() {
            req = req.set("Content-Type", "application/json");
        }
        let response = match body {
            Some(payload) => req.send_json(payload),
            None => req.call(),
        };
        match response {
            Ok(resp) => resp.into_json().map_err(|_| PebblyError {
                status: 0,
                message: "Pebbly returned an invalid response.".into(),
            }),
            Err(ureq::Error::Status(401, _)) => Err(PebblyError {
                status: 401,
                message: "Pebbly rejected this device token. Link again in Settings.".into(),
            }),
            Err(ureq::Error::Status(status, resp)) => {
                let message = resp
                    .into_json::<Value>()
                    .ok()
                    .and_then(|v| v.get("error").and_then(Value::as_str).map(str::to_string))
                    .unwrap_or_else(|| format!("Pebbly returned {status}."));
                Err(PebblyError { status, message })
            }
            Err(_) => Err(PebblyError {
                status: 0,
                message: "Could not reach Pebbly. Check your connection.".into(),
            }),
        }
    }

    pub fn start_device_link(&self) -> Result<LinkChallenge, PebblyError> {
        let (status, body) = self.call_public(
            "POST",
            "/api/flux/device-code",
            Some(json!({ "deviceName": "Flux on Mac" })),
        )?;
        let field = |k: &str| body.get(k).and_then(Value::as_str).map(str::to_string);
        if !(200..300).contains(&status) {
            return Err(PebblyError {
                status,
                message: field("error").unwrap_or_else(|| format!("Pebbly returned {status}.")),
            });
        }
        let (Some(device_code), Some(user_code), Some(verification_url)) = (
            field("deviceCode"),
            field("userCode"),
            field("verificationUrl"),
        ) else {
            return Err(PebblyError {
                status,
                message: "Pebbly returned an invalid linking response.".into(),
            });
        };
        let now = super::now_ms();
        let expires_in = body
            .get("expiresIn")
            .and_then(Value::as_i64)
            .unwrap_or(600)
            .max(30);
        let expires_at = body
            .get("expiresAt")
            .and_then(Value::as_f64)
            .filter(|v| v.is_finite())
            .map(|v| {
                if v > 1e12 {
                    v as i64
                } else {
                    (v * 1000.0) as i64
                }
            })
            .unwrap_or(now + expires_in * 1000);
        let interval = body
            .get("interval")
            .and_then(Value::as_u64)
            .unwrap_or(2)
            .max(2);
        Ok(LinkChallenge {
            url: self.url.clone(),
            device_code,
            user_code,
            verification_url,
            expires_at,
            interval,
        })
    }

    pub fn cancel_device_link(&self, device_code: &str) {
        let _ = self.call_public(
            "DELETE",
            "/api/flux/device-code",
            Some(json!({ "deviceCode": device_code })),
        );
    }

    pub fn poll_device_link(&self, device_code: &str) -> Result<PollResult, PebblyError> {
        let (status_code, body) = self.call_public(
            "POST",
            "/api/flux/device-token",
            Some(json!({ "deviceCode": device_code })),
        )?;
        let status = body.get("status").and_then(Value::as_str);
        let error = body
            .get("error")
            .and_then(Value::as_str)
            .map(str::to_string);
        if status == Some("approved") {
            if let Some(token) = body
                .get("token")
                .and_then(Value::as_str)
                .filter(|t| !t.trim().is_empty())
            {
                return Ok(PollResult::Approved {
                    token: token.trim().to_string(),
                });
            }
        }
        if matches!(status, Some("authorization_pending") | Some("pending")) || status_code == 428 {
            return Ok(PollResult::Pending);
        }
        if matches!(status, Some("expired") | Some("expired_token"))
            || matches!(status_code, 404 | 410)
        {
            return Ok(PollResult::Terminal(error.unwrap_or_else(|| {
                "The linking code expired. Request a new code.".into()
            })));
        }
        if matches!(status, Some("consumed") | Some("invalid")) {
            return Ok(PollResult::Terminal(
                error.unwrap_or_else(|| "The linking code is no longer valid.".into()),
            ));
        }
        if (400..500).contains(&status_code) && status_code != 429 {
            return Ok(PollResult::Terminal(
                error.unwrap_or_else(|| format!("Pebbly returned {status_code}.")),
            ));
        }
        Err(PebblyError {
            status: status_code,
            message: error.unwrap_or_else(|| format!("Pebbly returned {status_code}.")),
        })
    }

    pub fn load_watchlist(&self) -> Result<Vec<PebblyItem>, PebblyError> {
        let body = self.call_auth("GET", "/api/flux/watchlist", None)?;
        let items = body.get("items").cloned().ok_or_else(|| PebblyError {
            status: 0,
            message: "Pebbly returned an invalid watchlist.".into(),
        })?;
        serde_json::from_value(items).map_err(|_| PebblyError {
            status: 0,
            message: "Pebbly returned an invalid watchlist.".into(),
        })
    }

    pub fn push_watchlist(&self, items: &[PebblyPushItem]) -> Result<Vec<PebblyItem>, PebblyError> {
        if items.is_empty() {
            return Ok(Vec::new());
        }
        let body = self.call_auth(
            "PATCH",
            "/api/flux/watchlist",
            Some(json!({ "items": items })),
        )?;
        let items = body.get("items").cloned().ok_or_else(|| PebblyError {
            status: 0,
            message: "Pebbly returned an invalid watchlist.".into(),
        })?;
        serde_json::from_value(items).map_err(|_| PebblyError {
            status: 0,
            message: "Pebbly returned an invalid watchlist.".into(),
        })
    }

    pub fn load_collections(
        &self,
        change: Option<&PebblyCollectionChange>,
    ) -> Result<Vec<PebblyCollection>, PebblyError> {
        let body = match change {
            Some(c) => self.call_auth(
                "PATCH",
                "/api/flux/collections",
                Some(serde_json::to_value(c).unwrap_or(Value::Null)),
            )?,
            None => self.call_auth("GET", "/api/flux/collections", None)?,
        };
        let collections = body
            .get("collections")
            .cloned()
            .ok_or_else(|| PebblyError {
                status: 0,
                message: "Pebbly returned invalid collections.".into(),
            })?;
        serde_json::from_value(collections).map_err(|_| PebblyError {
            status: 0,
            message: "Pebbly returned invalid collections.".into(),
        })
    }

    pub fn load_progress(&self) -> Result<Vec<PebblyPlaybackProgress>, PebblyError> {
        let body = self.call_auth("GET", "/api/flux/progress", None)?;
        let items = body.get("items").cloned().ok_or_else(|| PebblyError {
            status: 0,
            message: "Pebbly returned invalid playback progress.".into(),
        })?;
        serde_json::from_value(items).map_err(|_| PebblyError {
            status: 0,
            message: "Pebbly returned invalid playback progress.".into(),
        })
    }

    pub fn push_progress(
        &self,
        items: &[PebblyPlaybackProgressPush],
    ) -> Result<Vec<PebblyPlaybackProgress>, PebblyError> {
        if items.is_empty() {
            return Ok(Vec::new());
        }
        let body = self.call_auth(
            "PATCH",
            "/api/flux/progress",
            Some(json!({ "items": items })),
        )?;
        let items = body.get("items").cloned().ok_or_else(|| PebblyError {
            status: 0,
            message: "Pebbly returned invalid playback progress.".into(),
        })?;
        serde_json::from_value(items).map_err(|_| PebblyError {
            status: 0,
            message: "Pebbly returned invalid playback progress.".into(),
        })
    }
}

fn reaction_edit<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(deserializer).map(Some)
}

impl PebblyItem {
    pub fn metadata(&self) -> PebblyTitle {
        PebblyTitle {
            tmdb_id: self.tmdb_id,
            media_type: self.media_type,
            title: self.title.clone(),
            image: self.image.clone(),
            rating: self.rating,
            release_date: self.release_date.clone(),
            overview: self.overview.clone(),
        }
    }
}

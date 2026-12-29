//! Per-user Pebbly playback progress sync for Flux Server (Linux and macOS).
//! Mirrors exact resume checkpoints between `watch_state` and Pebbly's
//! `/api/flux/progress` endpoint so every connected Flux client shares the same
//! Continue Watching state.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::extract::Json;
use axum::response::Response;
use axum::routing::{get, post};
use axum::Router;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::db::{self, RowExt};
use crate::http::{api_error, ok, Ctx};
use crate::logger;

pub const PEBBLY_URL: &str = "https://pebbly.swastik.workers.dev";
const PREVIEW_URL: &str = "https://pebbly-preview.swastik.workers.dev";
const SYNC_INTERVAL: Duration = Duration::from_secs(20);
const HTTP_TIMEOUT: Duration = Duration::from_secs(12);

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn normalize_base_url(raw: Option<&str>) -> Option<String> {
    let trimmed = raw.unwrap_or(PEBBLY_URL).trim().trim_end_matches('/');
    let url = if trimmed.is_empty() {
        PEBBLY_URL
    } else {
        trimmed
    };
    if url.eq_ignore_ascii_case(PEBBLY_URL) || url.eq_ignore_ascii_case(PREVIEW_URL) {
        Some(url.to_string())
    } else {
        None
    }
}

fn http_client() -> reqwest::Client {
    static CLIENT: once_cell::sync::Lazy<reqwest::Client> = once_cell::sync::Lazy::new(|| {
        reqwest::Client::builder()
            .timeout(HTTP_TIMEOUT)
            .build()
            .expect("reqwest client")
    });
    CLIENT.clone()
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressItem {
    pub tmdb_id: i64,
    pub media_type: String,
    #[serde(default)]
    pub season: Option<i64>,
    #[serde(default)]
    pub episode: Option<i64>,
    pub position: f64,
    pub duration: f64,
    #[serde(default)]
    pub played: bool,
    #[serde(default)]
    pub clear: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Clone)]
struct Link {
    user_id: i64,
    url: String,
    token: String,
    last_sync_at: Option<i64>,
    last_error: Option<String>,
}

fn load_link(user_id: i64) -> Option<Link> {
    let row = db::one(
        &db::conn(),
        "SELECT user_id, url, token, last_sync_at, last_error FROM pebbly_links WHERE user_id = ?",
        [user_id],
    )?;
    Some(Link {
        user_id: row.i64("user_id")?,
        url: row.str("url")?,
        token: row.str("token")?,
        last_sync_at: row.i64("last_sync_at"),
        last_error: row.str("last_error"),
    })
}

fn all_links() -> Vec<Link> {
    db::all(
        &db::conn(),
        "SELECT user_id, url, token, last_sync_at, last_error FROM pebbly_links",
        [],
    )
    .into_iter()
    .filter_map(|row| {
        Some(Link {
            user_id: row.i64("user_id")?,
            url: row.str("url")?,
            token: row.str("token")?,
            last_sync_at: row.i64("last_sync_at"),
            last_error: row.str("last_error"),
        })
    })
    .collect()
}

fn status_json(user_id: i64) -> Value {
    match load_link(user_id) {
        Some(link) => json!({
            "connected": true,
            "url": link.url,
            "lastSyncAt": link.last_sync_at,
            "error": link.last_error,
        }),
        None => json!({
            "connected": false,
            "url": Value::Null,
            "lastSyncAt": Value::Null,
            "error": Value::Null,
        }),
    }
}

async fn fetch_progress(url: &str, token: &str) -> Result<Vec<ProgressItem>, String> {
    let resp = http_client()
        .get(format!("{url}/api/flux/progress"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|err| format!("Could not reach Pebbly: {err}"))?;
    if resp.status().as_u16() == 401 {
        return Err("Pebbly rejected this device token. Reconnect with a new token.".into());
    }
    if !resp.status().is_success() {
        return Err(format!("Pebbly returned HTTP {}.", resp.status().as_u16()));
    }
    let body: Value = resp
        .json()
        .await
        .map_err(|_| "Pebbly returned invalid playback progress.".to_string())?;
    let items = body
        .get("items")
        .cloned()
        .ok_or_else(|| "Pebbly returned invalid playback progress.".to_string())?;
    serde_json::from_value(items)
        .map_err(|_| "Pebbly returned invalid playback progress.".to_string())
}

async fn send_progress(
    url: &str,
    token: &str,
    items: &[ProgressItem],
) -> Result<Vec<ProgressItem>, String> {
    let resp = http_client()
        .patch(format!("{url}/api/flux/progress"))
        .bearer_auth(token)
        .json(&json!({ "items": items }))
        .send()
        .await
        .map_err(|err| format!("Could not reach Pebbly: {err}"))?;
    if resp.status().as_u16() == 401 {
        return Err("Pebbly rejected this device token. Reconnect with a new token.".into());
    }
    if !resp.status().is_success() {
        return Err(format!("Pebbly returned HTTP {}.", resp.status().as_u16()));
    }
    let body: Value = resp
        .json()
        .await
        .map_err(|_| "Pebbly returned invalid playback progress.".to_string())?;
    let items = body
        .get("items")
        .cloned()
        .ok_or_else(|| "Pebbly returned invalid playback progress.".to_string())?;
    serde_json::from_value(items)
        .map_err(|_| "Pebbly returned invalid playback progress.".to_string())
}

fn apply_remote_items(user_id: i64, items: &[ProgressItem]) -> usize {
    if items.is_empty() {
        return 0;
    }
    let mut sorted: Vec<&ProgressItem> = items.iter().collect();
    sorted.sort_by_key(|item| item.updated_at);
    let conn = db::conn();
    let mut applied = 0usize;
    for item in sorted {
        if item.tmdb_id <= 0 || (item.duration <= 0.0 && !item.played) {
            continue;
        }
        let media_type = if item.media_type == "tv" {
            "tv"
        } else {
            "movie"
        };
        let seen_at = db::one(
            &conn,
            "SELECT updated_at FROM pebbly_sync_state WHERE user_id = ? AND tmdb_type = ? AND tmdb_id = ?",
            (user_id, media_type, item.tmdb_id),
        )
        .and_then(|r| r.i64("updated_at"))
        .unwrap_or(0);
        if item.updated_at <= seen_at {
            continue;
        }
        let local_item_ids: Vec<i64> = if media_type == "tv" {
            let (Some(season), Some(episode)) = (item.season, item.episode) else {
                continue;
            };
            db::all(
                &conn,
                "SELECT e.id FROM items e
                 JOIN items s ON s.id = e.parent_id
                 WHERE e.kind = 'episode' AND s.kind = 'series' AND s.tmdb_id = ?
                   AND e.season_number = ? AND e.episode_number = ?",
                (item.tmdb_id, season, episode),
            )
            .into_iter()
            .map(|r| r.id())
            .collect()
        } else {
            db::all(
                &conn,
                "SELECT id FROM items WHERE kind = 'movie' AND tmdb_id = ?",
                [item.tmdb_id],
            )
            .into_iter()
            .map(|r| r.id())
            .collect()
        };
        if local_item_ids.is_empty() {
            continue;
        }
        let duration_opt = (item.duration > 0.0).then_some(item.duration);
        let position = if item.played {
            item.duration.max(0.0)
        } else {
            item.position.clamp(0.0, item.duration)
        };
        let updated_sec = (item.updated_at / 1000).max(0);
        for local_id in local_item_ids {
            db::exec(
                &conn,
                "INSERT INTO watch_state (user_id, item_id, position_seconds, duration_seconds, played, updated_at)
                 VALUES (?, ?, ?, ?, ?, datetime(?, 'unixepoch'))
                 ON CONFLICT(user_id, item_id) DO UPDATE SET
                   position_seconds = excluded.position_seconds,
                   duration_seconds = COALESCE(excluded.duration_seconds, watch_state.duration_seconds),
                   played = CASE WHEN excluded.played = 1 THEN 1 ELSE watch_state.played END,
                   updated_at = excluded.updated_at
                 WHERE excluded.updated_at >= watch_state.updated_at",
                rusqlite::params![user_id, local_id, position, duration_opt, item.played as i64, updated_sec],
            );
            applied += 1;
        }
        db::exec(
            &conn,
            "INSERT INTO pebbly_sync_state (user_id, tmdb_type, tmdb_id, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(user_id, tmdb_type, tmdb_id) DO UPDATE SET updated_at = excluded.updated_at",
            (user_id, media_type, item.tmdb_id, item.updated_at),
        );
    }
    applied
}

pub async fn sync_user(user_id: i64) -> Result<usize, String> {
    let Some(link) = load_link(user_id) else {
        return Ok(0);
    };
    match fetch_progress(&link.url, &link.token).await {
        Ok(items) => {
            let applied = apply_remote_items(user_id, &items);
            db::exec(
                &db::conn(),
                "UPDATE pebbly_links SET last_sync_at = ?, last_error = NULL WHERE user_id = ?",
                (now_ms(), user_id),
            );
            Ok(applied)
        }
        Err(err) => {
            db::exec(
                &db::conn(),
                "UPDATE pebbly_links SET last_error = ? WHERE user_id = ?",
                (&err, user_id),
            );
            Err(err)
        }
    }
}

pub fn start() {
    tokio::spawn(async {
        let mut interval = tokio::time::interval(SYNC_INTERVAL);
        loop {
            interval.tick().await;
            for link in all_links() {
                if let Err(err) = sync_user(link.user_id).await {
                    logger::write(
                        "warn",
                        "pebbly",
                        &format!("Pebbly sync failed for user {}: {err}", link.user_id),
                        None,
                    );
                }
            }
        }
    });
}

fn resolve_push_item(
    item_id: i64,
    position: f64,
    duration: Option<f64>,
    played: bool,
    clear: bool,
) -> Option<ProgressItem> {
    let conn = db::conn();
    let row = db::one(
        &conn,
        "SELECT id, kind, name, tmdb_id, parent_id, season_number, episode_number FROM items WHERE id = ?",
        [item_id],
    )?;
    let kind = row.str("kind")?;
    let updated_at = now_ms();
    if kind == "movie" {
        let tmdb_id = row.i64("tmdb_id").filter(|id| *id > 0)?;
        return Some(ProgressItem {
            tmdb_id,
            media_type: "movie".into(),
            season: None,
            episode: None,
            position: position.max(0.0),
            duration: duration.unwrap_or(0.0).max(0.0),
            played,
            clear,
            title: row.str("name"),
            updated_at,
        });
    }
    if kind == "episode" {
        let parent_id = row.i64("parent_id")?;
        let parent = db::one(
            &conn,
            "SELECT name, tmdb_id FROM items WHERE id = ? AND kind = 'series'",
            [parent_id],
        )?;
        let tmdb_id = parent.i64("tmdb_id").filter(|id| *id > 0)?;
        return Some(ProgressItem {
            tmdb_id,
            media_type: "tv".into(),
            season: row.i64("season_number"),
            episode: row.i64("episode_number"),
            position: position.max(0.0),
            duration: duration.unwrap_or(0.0).max(0.0),
            played,
            clear,
            title: parent.str("name"),
            updated_at,
        });
    }
    None
}

/// Best-effort async push of a local `watch_state` change to the user's linked Pebbly account.
pub fn push_item(
    user_id: i64,
    item_id: i64,
    position: f64,
    duration: Option<f64>,
    played: bool,
    clear: bool,
) {
    if user_id <= 0 {
        return;
    }
    let Some(link) = load_link(user_id) else {
        return;
    };
    let Some(payload) = resolve_push_item(item_id, position, duration, played, clear) else {
        return;
    };
    db::exec(
        &db::conn(),
        "INSERT INTO pebbly_sync_state (user_id, tmdb_type, tmdb_id, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, tmdb_type, tmdb_id) DO UPDATE SET updated_at = excluded.updated_at",
        (user_id, &payload.media_type, payload.tmdb_id, payload.updated_at),
    );
    tokio::spawn(async move {
        match send_progress(&link.url, &link.token, &[payload]).await {
            Ok(_) => {
                db::exec(
                    &db::conn(),
                    "UPDATE pebbly_links SET last_sync_at = ?, last_error = NULL WHERE user_id = ?",
                    (now_ms(), user_id),
                );
            }
            Err(err) => {
                db::exec(
                    &db::conn(),
                    "UPDATE pebbly_links SET last_error = ? WHERE user_id = ?",
                    (&err, user_id),
                );
            }
        }
    });
}

#[derive(Deserialize)]
struct ConnectBody {
    url: Option<String>,
    token: String,
}

async fn status_handler(ctx: Ctx) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    ok(status_json(user.id))
}

async fn connect_handler(ctx: Ctx, Json(body): Json<ConnectBody>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    let Some(url) = normalize_base_url(body.url.as_deref()) else {
        return api_error("Unsupported Pebbly URL.", 400);
    };
    let token = body.token.trim();
    if !token.starts_with("flux_") || token.len() < 16 {
        return api_error("Invalid Pebbly device token.", 400);
    }
    let items = match fetch_progress(&url, token).await {
        Ok(items) => items,
        Err(err) => return api_error(&err, 400),
    };
    let now = now_ms();
    db::exec(
        &db::conn(),
        "INSERT INTO pebbly_links (user_id, url, token, linked_at, last_sync_at, last_error)
         VALUES (?, ?, ?, ?, ?, NULL)
         ON CONFLICT(user_id) DO UPDATE SET
           url = excluded.url,
           token = excluded.token,
           linked_at = excluded.linked_at,
           last_sync_at = excluded.last_sync_at,
           last_error = NULL",
        rusqlite::params![user.id, &url, token, now, now],
    );
    apply_remote_items(user.id, &items);
    ok(status_json(user.id))
}

async fn disconnect_handler(ctx: Ctx) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    let conn = db::conn();
    db::exec(
        &conn,
        "DELETE FROM pebbly_links WHERE user_id = ?",
        [user.id],
    );
    db::exec(
        &conn,
        "DELETE FROM pebbly_sync_state WHERE user_id = ?",
        [user.id],
    );
    ok(status_json(user.id))
}

async fn sync_handler(ctx: Ctx) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    if load_link(user.id).is_none() {
        return api_error("Connect Pebbly first.", 400);
    }
    if let Err(err) = sync_user(user.id).await {
        return api_error(&err, 502);
    }
    ok(status_json(user.id))
}

pub fn routes() -> Router {
    Router::new()
        .route("/api/pebbly/status", get(status_handler))
        .route("/api/pebbly/connect", post(connect_handler))
        .route("/api/pebbly/disconnect", post(disconnect_handler))
        .route("/api/pebbly/sync", post(sync_handler))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_only_known_pebbly_origins() {
        assert_eq!(normalize_base_url(None).as_deref(), Some(PEBBLY_URL));
        assert_eq!(
            normalize_base_url(Some("https://pebbly.swastik.workers.dev/")).as_deref(),
            Some(PEBBLY_URL)
        );
        assert_eq!(
            normalize_base_url(Some(PREVIEW_URL)).as_deref(),
            Some(PREVIEW_URL)
        );
        assert!(normalize_base_url(Some("http://pebbly.swastik.workers.dev")).is_none());
        assert!(normalize_base_url(Some("https://evil.example.com")).is_none());
    }
}

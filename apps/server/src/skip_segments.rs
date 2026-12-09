//! Opt-in IntroDB timing windows shared by clients through the SQLite cache.

use std::collections::HashMap;
use std::sync::{Arc, Weak};
use std::time::Duration;

use futures_util::{StreamExt, stream};
use flux_media_core::markers::{SkipBehaviorAction, SkipBehaviorState, apply_skip_behavior};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{Value, json};
use tokio::sync::{Mutex as AsyncMutex, Semaphore};

use crate::db::{self, RowExt};
use crate::{config, logger, tmdb};

const KINDS: [&str; 3] = ["intro", "recap", "outro"];
const DAY_MS: i64 = 86_400_000;
const CONCURRENCY: usize = 3;
static CLIENT: Lazy<reqwest::Client> = Lazy::new(reqwest::Client::new);
static LIMIT: Semaphore = Semaphore::const_new(CONCURRENCY);
static SWEEP: AsyncMutex<()> = AsyncMutex::const_new(());
static IN_FLIGHT: Lazy<Mutex<HashMap<i64, Weak<AsyncMutex<()>>>>> = Lazy::new(Default::default);

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    start: f64,
    end: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    confidence: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    submission_count: Option<f64>,
}

pub type Segments = [Option<Window>; 3];

fn clamp(mut window: Window, duration: Option<f64>, kind: &str) -> Option<Window> {
    (window.start, window.end) = flux_media_core::markers::clamp(window.start, window.end, duration, kind)?;
    Some(window)
}

fn normalize(value: &Value, kind: &str) -> Option<Window> {
    let (start, end) = flux_media_core::markers::times(value)?;
    clamp(
        Window {
            start,
            end,
            confidence: value["confidence"].as_f64(),
            submission_count: value["submission_count"].as_f64(),
        },
        None,
        kind,
    )
}

fn now_ms() -> i64 {
    (time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000) as i64
}

pub fn read_stored(item: i64, duration: Option<f64>) -> Segments {
    let rows = db::all(
        &db::conn(),
        "SELECT * FROM skip_segments WHERE item_id=?",
        [item],
    );
    KINDS.map(|kind| {
        let row = rows.iter().find(|row| row["kind"] == kind)?;
        clamp(
            Window {
                start: row.f64("start_seconds")?,
                end: row.f64("end_seconds")?,
                confidence: row.f64("confidence"),
                submission_count: row.f64("submission_count"),
            },
            duration,
            kind,
        )
    })
}

fn fresh(item: i64) -> bool {
    db::one(
        &db::conn(),
        "SELECT 1 FROM skip_segment_lookups WHERE item_id=? AND expires_at>?",
        (item, now_ms()),
    )
    .is_some()
}

#[derive(PartialEq)]
struct Target {
    public_id: String,
    tmdb_id: i64,
    episode: Option<(i64, i64)>,
}

fn target(conn: &rusqlite::Connection, item: i64) -> Option<Target> {
    let row = db::one(
        conn,
        "SELECT i.*, s.tmdb_id AS series_tmdb_id
        FROM items i LEFT JOIN items s ON s.id=i.parent_id WHERE i.id=?",
        [item],
    )?;
    let public_id = row.str("public_id")?;
    match row.str("kind")?.as_str() {
        "movie" => Some(Target {
            public_id,
            tmdb_id: row.i64("tmdb_id")?,
            episode: None,
        }),
        "episode" => Some(Target {
            public_id,
            tmdb_id: row.i64("series_tmdb_id")?,
            episode: Some((row.i64("season_number")?, row.i64("episode_number")?)),
        }),
        _ => None,
    }
}

async fn request(imdb_id: &str, episode: Option<(i64, i64)>) -> anyhow::Result<Segments> {
    let mut query = vec![("imdb_id", imdb_id.to_owned())];
    if let Some((season, episode)) = episode {
        query.push(("season", season.to_string()));
        query.push(("episode", episode.to_string()));
    } else {
        query.push(("is_movie", "true".into()));
    }
    let response = CLIENT
        .get("https://api.introdb.app/segments")
        .query(&query)
        .header(reqwest::header::ACCEPT, "application/json")
        .timeout(Duration::from_millis(2500))
        .send()
        .await?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok([None; 3]);
    }
    let data: Value = response.error_for_status()?.json().await?;
    Ok(KINDS.map(|kind| normalize(&data[kind], kind)))
}

fn persist(
    item: i64,
    identity: &Target,
    imdb_id: Option<&str>,
    segments: Option<Segments>,
) -> anyhow::Result<()> {
    let mut conn = db::conn();
    // A rescan or manual match may have changed the item during the lookup.
    if target(&conn, item).as_ref() != Some(identity) {
        return Ok(());
    }
    let tx = conn.transaction()?;
    let (status, ttl) = match segments {
        None => ("error", 30 * 60_000),
        Some(windows) if windows.iter().any(Option::is_some) => ("found", 30 * DAY_MS),
        Some(_) => ("none", 7 * DAY_MS),
    };
    if let Some(windows) = segments {
        tx.execute("DELETE FROM skip_segments WHERE item_id=?", [item])?;
        for (kind, window) in KINDS.into_iter().zip(windows) {
            if let Some(window) = window {
                tx.execute("INSERT INTO skip_segments (item_id, kind, start_seconds, end_seconds, confidence, submission_count, updated_at)
                    VALUES (?,?,?,?,?,?,?)",
                    (item, kind, window.start, window.end, window.confidence, window.submission_count, logger::now_iso()))?;
            }
        }
    }
    let now = now_ms();
    tx.execute("INSERT INTO skip_segment_lookups (item_id, imdb_id, status, fetched_at, expires_at)
        VALUES (?,?,?,?,?) ON CONFLICT(item_id) DO UPDATE SET source='introdb',
        imdb_id=excluded.imdb_id, status=excluded.status, fetched_at=excluded.fetched_at, expires_at=excluded.expires_at",
        (item, imdb_id, status, now, now + ttl))?;
    tx.commit()?;
    Ok(())
}

pub async fn get(item: i64, duration: Option<f64>) -> Segments {
    if !config::get().skip_segments_enabled {
        return [None; 3];
    }
    if !fresh(item) {
        refresh_for_item(item).await;
    }
    read_stored(item, duration)
}

pub async fn refresh_for_item(item: i64) {
    if !config::get().skip_segments_enabled || fresh(item) {
        return;
    }
    let flight = {
        let mut flights = IN_FLIGHT.lock();
        flights.retain(|_, flight| flight.strong_count() > 0);
        if let Some(flight) = flights.get(&item).and_then(Weak::upgrade) {
            flight
        } else {
            let flight = Arc::new(AsyncMutex::new(()));
            flights.insert(item, Arc::downgrade(&flight));
            flight
        }
    };
    let _flight = flight.lock().await;
    if fresh(item) {
        return;
    }
    let Some(identity) = target(&db::conn(), item) else {
        return;
    };
    let Ok(_permit) = LIMIT.acquire().await else {
        return;
    };
    let kind = if identity.episode.is_some() {
        "tv"
    } else {
        "movie"
    };
    let (imdb_id, segments) = match tmdb::external_imdb_id(kind, identity.tmdb_id).await {
        Ok(Some(imdb_id)) => {
            let segments = request(&imdb_id, identity.episode).await;
            (Some(imdb_id), segments)
        }
        Ok(None) => (None, Ok([None; 3])),
        Err(error) => (None, Err(error)),
    };
    if let Err(error) = &segments {
        logger::write(
            "debug",
            "player",
            "skip marker lookup unavailable",
            Some(json!({ "itemId": item, "message": error.to_string() })),
        );
    }
    if let Err(error) = persist(item, &identity, imdb_id.as_deref(), segments.ok()) {
        logger::write(
            "warn",
            "player",
            "could not cache skip markers",
            Some(json!({ "itemId": item, "message": error.to_string() })),
        );
    }
}

pub async fn refresh_for_series(series: i64) {
    refresh(Some(series)).await;
}

pub async fn refresh_missing() -> Value {
    let _sweep = SWEEP.lock().await;
    refresh(None).await
}

async fn refresh(series: Option<i64>) -> Value {
    if !config::get().skip_segments_enabled {
        return json!({ "checked": 0, "found": 0 });
    }
    let rows = db::all(&db::conn(), "SELECT i.id FROM items i
        WHERE (?1 IS NULL OR (i.parent_id=?1 AND i.kind='episode'))
          AND i.match_status='matched'
          AND (i.kind='movie' OR (i.kind='episode' AND i.season_number IS NOT NULL AND i.episode_number IS NOT NULL))
          AND EXISTS (SELECT 1 FROM media_files f WHERE f.item_id=i.id AND f.unavailable=0)
          AND NOT EXISTS (SELECT 1 FROM skip_segment_lookups l WHERE l.item_id=i.id AND l.expires_at > ?2)
        ORDER BY CASE i.kind WHEN 'episode' THEN 1 ELSE 0 END, i.parent_id, i.season_number, i.episode_number",
        (series, now_ms()));
    let checked = rows.len();
    let found = stream::iter(rows.into_iter().map(|row| async move {
        let id = row.id();
        refresh_for_item(id).await;
        read_stored(id, None).iter().any(Option::is_some)
    }))
    .buffer_unordered(CONCURRENCY)
    .filter(|found| std::future::ready(*found))
    .count()
    .await;
    json!({ "checked": checked, "found": found })
}

pub fn series_key_for_item(conn: &rusqlite::Connection, item: i64) -> Option<String> {
    let row = db::one(
        conn,
        "SELECT i.id, i.kind, i.tmdb_id, i.parent_id, s.tmdb_id AS series_tmdb_id
         FROM items i LEFT JOIN items s ON s.id = i.parent_id WHERE i.id = ?",
        [item],
    )?;
    match row.str("kind")?.as_str() {
        "episode" => {
            if let Some(tmdb_id) = row.i64("series_tmdb_id").filter(|id| *id > 0) {
                Some(format!("tmdb:tv:{tmdb_id}"))
            } else {
                row.i64("parent_id").map(|parent| format!("item:{parent}"))
            }
        }
        "movie" => {
            if let Some(tmdb_id) = row.i64("tmdb_id").filter(|id| *id > 0) {
                Some(format!("tmdb:movie:{tmdb_id}"))
            } else {
                Some(format!("item:{item}"))
            }
        }
        _ => None,
    }
}

pub fn read_behavior(conn: &rusqlite::Connection, user_id: i64, series_key: &str) -> Value {
    let mut intro = SkipBehaviorState::default();
    let mut recap = SkipBehaviorState::default();
    for row in db::all(
        conn,
        "SELECT kind, skip_count, watch_count FROM user_skip_behavior WHERE user_id = ? AND series_key = ?",
        (user_id, series_key),
    ) {
        let state = SkipBehaviorState::from_counts(
            row.i64("skip_count").unwrap_or(0).max(0) as u32,
            row.i64("watch_count").unwrap_or(0).max(0) as u32,
        );
        match row.str("kind").as_deref() {
            Some("intro") => intro = state,
            Some("recap") => recap = state,
            _ => {}
        }
    }
    json!({
        "intro": intro,
        "recap": recap,
    })
}

pub fn record_behavior(
    conn: &rusqlite::Connection,
    user_id: i64,
    series_key: &str,
    kind: &str,
    action: SkipBehaviorAction,
) -> anyhow::Result<SkipBehaviorState> {
    anyhow::ensure!(matches!(kind, "intro" | "recap"), "unsupported segment kind");
    let current = db::one(
        conn,
        "SELECT skip_count, watch_count FROM user_skip_behavior WHERE user_id = ? AND series_key = ? AND kind = ?",
        (user_id, series_key, kind),
    )
    .map(|row| {
        SkipBehaviorState::from_counts(
            row.i64("skip_count").unwrap_or(0).max(0) as u32,
            row.i64("watch_count").unwrap_or(0).max(0) as u32,
        )
    })
    .unwrap_or_default();
    let next = apply_skip_behavior(current, action);
    conn.execute(
        "INSERT INTO user_skip_behavior (user_id, series_key, kind, skip_count, watch_count, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(user_id, series_key, kind) DO UPDATE SET
           skip_count = excluded.skip_count,
           watch_count = excluded.watch_count,
           updated_at = datetime('now')",
        (user_id, series_key, kind, next.skip_count as i64, next.watch_count as i64),
    )?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_windows_for_wrong_cuts() {
        let window = normalize(
            &json!({"start_ms": 10000, "end_ms": 24000, "submission_count": 2}),
            "intro",
        )
        .unwrap();
        assert_eq!(clamp(window, Some(20.0), "intro").unwrap().end, 20.0);
        assert!(clamp(window, Some(12.0), "intro").is_none());
        assert!(normalize(&json!({"start_sec": 0, "end_sec": 601}), "recap").is_none());
        assert!(normalize(&json!({"start_sec": 150, "end_sec": 300}), "outro").is_none());
    }

    #[test]
    fn persists_and_learns_user_skip_behavior() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE users (id INTEGER PRIMARY KEY);
             INSERT INTO users (id) VALUES (1);
             CREATE TABLE user_skip_behavior (
               user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
               series_key TEXT NOT NULL,
               kind TEXT NOT NULL CHECK (kind IN ('intro', 'recap')),
               skip_count INTEGER NOT NULL DEFAULT 0,
               watch_count INTEGER NOT NULL DEFAULT 0,
               updated_at TEXT NOT NULL DEFAULT (datetime('now')),
               PRIMARY KEY (user_id, series_key, kind)
             );",
        ).unwrap();
        for _ in 0..2 {
            let s = record_behavior(&conn, 1, "tmdb:tv:1399", "intro", SkipBehaviorAction::Skip).unwrap();
            assert!(!s.auto_skip);
        }
        let armed = record_behavior(&conn, 1, "tmdb:tv:1399", "intro", SkipBehaviorAction::Skip).unwrap();
        assert!(armed.auto_skip);
        assert_eq!(armed.skip_count, 3);

        let b = read_behavior(&conn, 1, "tmdb:tv:1399");
        assert_eq!(b["intro"]["autoSkip"], json!(true));
        assert_eq!(b["recap"]["autoSkip"], json!(false));

        let watched = record_behavior(&conn, 1, "tmdb:tv:1399", "intro", SkipBehaviorAction::Watch).unwrap();
        assert!(!watched.auto_skip);
        assert_eq!(watched.skip_count, 1);
        assert_eq!(watched.watch_count, 1);
    }
}

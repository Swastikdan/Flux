//! Opt-in IntroDB timing windows shared by clients through the SQLite cache.

use std::collections::HashMap;
use std::sync::{Arc, Weak};
use std::time::Duration;

use futures_util::{StreamExt, stream};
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
    if !window.start.is_finite()
        || !window.end.is_finite()
        || window.start < 0.0
        || window.end <= window.start
    {
        return None;
    }
    let duration = duration.filter(|value| value.is_finite() && *value > 0.0);
    if let Some(duration) = duration {
        if window.start >= duration || window.end > duration + 15.0 {
            return None;
        }
        window.end = window.end.min(duration);
    }
    let length = window.end - window.start;
    let plausible = match kind {
        "intro" => length <= 600.0 && window.start <= 1200.0,
        "recap" => length <= 600.0 && window.start <= 900.0,
        "outro" => {
            length <= 1800.0 && window.start >= duration.map_or(600.0, |d| (d / 2.0).min(600.0))
        }
        _ => false,
    };
    (length >= 5.0 && plausible).then_some(window)
}

fn normalize(value: &Value, kind: &str) -> Option<Window> {
    clamp(
        Window {
            start: value["start_sec"]
                .as_f64()
                .or_else(|| value["start_ms"].as_f64().map(|ms| ms / 1000.0))?,
            end: value["end_sec"]
                .as_f64()
                .or_else(|| value["end_ms"].as_f64().map(|ms| ms / 1000.0))?,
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
}

//! Writes TMDB metadata into `item_metadata`, `artwork`, `videos` and
//! `people`, plus episode names and stills for series.

use serde_json::{Value, json};

use crate::db::{self, RowExt};
use crate::library_settings::LibrarySettings;
use crate::tmdb::{self, ImageConfig};
use crate::{config, logger, parse, search};

fn library_metadata(item_id: i64) -> (Option<String>, LibrarySettings) {
    let conn = db::conn();
    db::one(
        &conn,
        "SELECT l.language, l.settings FROM items i JOIN libraries l ON l.id = i.library_id WHERE i.id = ?",
        [item_id],
    )
    .map(|r| (r.str("language"), LibrarySettings::parse(r.str("settings"))))
    .unwrap_or_default()
}

fn write_artwork(
    conn: &rusqlite::Connection,
    item_id: i64,
    kind: &str,
    path: Option<&str>,
    img: &ImageConfig,
) -> rusqlite::Result<()> {
    let Some(path) = path.filter(|p| !p.is_empty()) else {
        return Ok(());
    };
    let size = match kind {
        "backdrop" => &img.backdrop_size,
        "thumb" => &img.still_size,
        "logo" => &img.logo_size,
        _ => &img.poster_size,
    };
    conn.prepare_cached("INSERT INTO artwork (item_id, kind, source, url) VALUES (?,?,'tmdb',?)")?
        .execute((item_id, kind, format!("{}{}{}", img.base_url, size, path)))?;
    Ok(())
}

fn write_episode_artwork(
    conn: &rusqlite::Connection,
    ep_id: i64,
    still: Option<&str>,
    img: &ImageConfig,
) -> rusqlite::Result<()> {
    let Some(still) = still.filter(|s| !s.is_empty()) else {
        return Ok(());
    };
    conn.prepare_cached(
        "DELETE FROM artwork WHERE item_id = ? AND kind IN ('thumb', 'poster', 'backdrop')",
    )?
    .execute([ep_id])?;
    let thumb = format!("{}{}{}", img.base_url, img.still_size, still);
    let original = format!("{}original{}", img.base_url, still);
    for (kind, url) in [
        ("thumb", &thumb),
        ("poster", &original),
        ("backdrop", &original),
    ] {
        conn.prepare_cached(
            "INSERT INTO artwork (item_id, kind, source, url) VALUES (?,?,'tmdb',?)",
        )?
        .execute((ep_id, kind, url))?;
    }
    Ok(())
}

fn upsert_person(
    conn: &rusqlite::Connection,
    item_id: i64,
    tmdb_id: i64,
    name: &str,
    profile: Option<&str>,
    character: Option<&str>,
    department: &str,
    ord: i64,
) -> rusqlite::Result<()> {
    let person_id: i64 = conn
        .prepare_cached(
            "INSERT INTO people (tmdb_id, name, profile_path) VALUES (?,?,?) ON CONFLICT(tmdb_id) DO UPDATE SET name=excluded.name, profile_path=excluded.profile_path RETURNING id",
        )?
        .query_row((tmdb_id, name, profile), |row| row.get(0))?;
    conn.prepare_cached(
        "INSERT OR IGNORE INTO item_people (item_id, person_id, character_name, department, ord) VALUES (?,?,?,?,?)",
    )?
    .execute((item_id, person_id, character, department, ord))?;
    Ok(())
}

fn episode_name(season: i64, number: i64, title: Option<&str>) -> String {
    let code = format!("S{season:02}E{number:02}");
    match title.map(str::trim).filter(|t| !t.is_empty()) {
        Some(t) => format!("{code} · {t}"),
        None => code,
    }
}

fn store_episode(
    conn: &rusqlite::Connection,
    ep_id: i64,
    season: i64,
    ep: &Value,
    series_title: &str,
    img: &ImageConfig,
) {
    let name = episode_name(
        season,
        ep["episode_number"].as_i64().unwrap_or(0),
        ep["name"].as_str(),
    );
    let now = logger::now_iso();
    db::exec(
        conn,
        "UPDATE items SET name = ?, sort_title = ?, tmdb_id = ?, tmdb_type = 'tv', match_status = 'matched', matched_by = 'series', score = 1, refreshed_at = ? WHERE id = ?",
        rusqlite::params![
            name,
            parse::normalize_title(&format!("{series_title} {name}")),
            ep["id"].as_i64(),
            now,
            ep_id
        ],
    );
    let still = ep["still_path"].as_str();
    db::exec(
        conn,
        "INSERT INTO item_metadata (item_id, overview, runtime, rating, poster_path, backdrop_path, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(item_id) DO UPDATE SET overview = excluded.overview, runtime = excluded.runtime, rating = excluded.rating,
           poster_path = excluded.poster_path, backdrop_path = excluded.backdrop_path, updated_at = excluded.updated_at",
        rusqlite::params![ep_id, ep["overview"].as_str(), ep["runtime"].as_i64(), ep["vote_average"].as_f64(), still, still, now],
    );
    if let Err(e) = write_episode_artwork(conn, ep_id, still, img) {
        crate::log_error!(
            "db",
            format!("episode artwork write failed: {e}"),
            json!({ "episodeId": ep_id })
        );
    }
    search::index_item(conn, ep_id);
}

#[allow(clippy::too_many_arguments)]
fn persist_item_metadata(
    conn: &mut rusqlite::Connection,
    item_id: i64,
    full: &Value,
    img: &ImageConfig,
    logo: Option<&str>,
    certification: Option<&str>,
    title: &str,
    now: &str,
) -> rusqlite::Result<()> {
    let genres: Vec<&str> = full["genres"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|g| g["name"].as_str())
        .collect();
    let collection = &full["belongs_to_collection"];
    let tx = conn.transaction()?;
    tx.prepare_cached(
        "INSERT INTO item_metadata (item_id, overview, tagline, runtime, rating, certification, genres, poster_path, backdrop_path, popularity,
           collection_id, collection_name, collection_checked_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(item_id) DO UPDATE SET overview=excluded.overview, tagline=excluded.tagline, runtime=excluded.runtime, rating=excluded.rating,
           certification=excluded.certification, genres=excluded.genres, poster_path=excluded.poster_path, backdrop_path=excluded.backdrop_path,
           popularity=excluded.popularity, collection_id=excluded.collection_id, collection_name=excluded.collection_name,
           collection_checked_at=excluded.collection_checked_at, updated_at=excluded.updated_at",
    )?
    .execute(rusqlite::params![
        item_id,
        full["overview"].as_str(),
        full["tagline"].as_str(),
        full["runtime"].as_i64(),
        full["vote_average"].as_f64(),
        certification,
        json!(genres).to_string(),
        full["poster_path"].as_str(),
        full["backdrop_path"].as_str(),
        full["popularity"].as_f64(),
        collection["id"].as_i64(),
        collection["name"].as_str().map(str::trim).filter(|n| !n.is_empty()),
        now,
        now
    ])?;
    tx.prepare_cached("UPDATE items SET year=COALESCE(year, ?) WHERE id=?")?
        .execute((tmdb::year_of(full), item_id))?;
    tx.prepare_cached("DELETE FROM artwork WHERE item_id=?")?
        .execute([item_id])?;
    write_artwork(&tx, item_id, "poster", full["poster_path"].as_str(), img)?;
    write_artwork(&tx, item_id, "backdrop", full["backdrop_path"].as_str(), img)?;
    write_artwork(&tx, item_id, "logo", logo, img)?;
    tx.prepare_cached("DELETE FROM videos WHERE item_id=?")?
        .execute([item_id])?;
    for v in full["videos"]["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|v| v["site"] == "YouTube")
        .take(16)
    {
        tx.prepare_cached(
            "INSERT INTO videos (item_id, provider, key, name, type, official, published_at) VALUES (?,'youtube',?,?,?,?,?)",
        )?
        .execute(rusqlite::params![
            item_id,
            v["key"].as_str(),
            v["name"].as_str(),
            v["type"].as_str(),
            v["official"].as_bool().unwrap_or(false) as i64,
            v["published_at"].as_str()
        ])?;
    }
    tx.prepare_cached("DELETE FROM item_people WHERE item_id=?")?
        .execute([item_id])?;
    for m in full["credits"]["cast"]
        .as_array()
        .into_iter()
        .flatten()
        .take(12)
    {
        if let (Some(id), Some(name)) = (m["id"].as_i64(), m["name"].as_str()) {
            upsert_person(
                &tx,
                item_id,
                id,
                name,
                m["profile_path"].as_str(),
                m["character"].as_str(),
                "cast",
                m["order"].as_i64().unwrap_or(0),
            )?;
        }
    }
    for m in full["credits"]["crew"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| {
            matches!(
                c["job"].as_str(),
                Some("Director" | "Creator" | "Screenplay")
            )
        })
        .take(3)
    {
        if let (Some(id), Some(name)) = (m["id"].as_i64(), m["name"].as_str()) {
            upsert_person(
                &tx,
                item_id,
                id,
                name,
                None,
                Some(m["job"].as_str().unwrap_or("crew")),
                "crew",
                0,
            )?;
        }
    }
    tx.prepare_cached("UPDATE items SET name=COALESCE(NULLIF(?, ''), name), refreshed_at=? WHERE id=?")?
        .execute((title, now, item_id))?;
    tx.commit()
}

/// Fetch and persist one movie or series.
pub async fn item(item_id: i64, kind: &str, tmdb_id: i64) -> anyhow::Result<()> {
    let (language, settings) = library_metadata(item_id);
    let lang = language.as_deref();
    let mut full = tmdb::detail(kind, tmdb_id, lang).await?;
    let img = tmdb::image_config().await?;
    let art = tmdb::artwork(kind, tmdb_id, lang, &settings.image_language)
        .await
        .unwrap_or_default();
    if let Some(path) = art.poster {
        full["poster_path"] = Value::String(path);
    }
    if let Some(path) = art.backdrop {
        full["backdrop_path"] = Value::String(path);
    }
    let certification =
        tmdb::certification(&full, kind, settings.region(&config::get().metadata_region));
    let title = tmdb::title_of(&full);
    let now = logger::now_iso();
    {
        let mut conn = db::conn();
        persist_item_metadata(
            &mut conn,
            item_id,
            &full,
            &img,
            art.logo.as_deref(),
            certification.as_deref(),
            &title,
            &now,
        )?;
    }
    if kind == "tv" {
        episodes(item_id, tmdb_id, &title, Some(&full), lang).await;
    }
    {
        let conn = db::conn();
        search::index_item(&conn, item_id);
    }
    logger::write(
        "debug",
        "tmdb",
        "metadata hydrated",
        Some(json!({ "itemId": item_id, "tmdbId": tmdb_id, "type": kind })),
    );
    tokio::spawn(crate::artwork::prefetch_item(item_id));
    if config::get().skip_segments_enabled {
        if kind == "tv" {
            tokio::spawn(crate::skip_segments::refresh_for_series(item_id));
        } else {
            tokio::spawn(crate::skip_segments::refresh_for_item(item_id));
        }
    }
    Ok(())
}

/// Episode names, synopses and stills for every season present on disk.
pub async fn episodes(
    series_id: i64,
    tmdb_id: i64,
    series_title: &str,
    full: Option<&Value>,
    lang: Option<&str>,
) {
    let Ok(img) = tmdb::image_config().await else {
        return;
    };
    let seasons: Vec<i64> = {
        let conn = db::conn();
        if let Some(full) = full {
            for s in full["seasons"].as_array().into_iter().flatten() {
                let (Some(poster), Some(n)) =
                    (s["poster_path"].as_str(), s["season_number"].as_i64())
                else {
                    continue;
                };
                if let Some(row) = db::one(
                    &conn,
                    "SELECT id FROM items WHERE parent_id = ? AND kind = 'season' AND season_number = ?",
                    (series_id, n),
                ) {
                    db::exec(
                        &conn,
                        "DELETE FROM artwork WHERE item_id = ? AND kind = 'poster'",
                        [row.id()],
                    );
                    if let Err(e) = write_artwork(&conn, row.id(), "poster", Some(poster), &img) {
                        crate::log_error!(
                            "db",
                            format!("season artwork write failed: {e}"),
                            json!({ "seasonId": row.id() })
                        );
                    }
                }
            }
        }
        db::all(&conn, "SELECT DISTINCT season_number FROM items WHERE parent_id = ? AND season_number IS NOT NULL ORDER BY season_number", [series_id])
            .iter()
            .filter_map(|r| r.i64("season_number"))
            .collect()
    };
    for season in seasons {
        let eps = match tmdb::season(tmdb_id, season, lang).await {
            Ok(e) => e,
            Err(e) => {
                logger::write(
                    "warn",
                    "tmdb",
                    "season hydration skipped",
                    Some(json!({ "season": season, "message": e.to_string() })),
                );
                continue;
            }
        };
        let conn = db::conn();
        for ep in &eps {
            let Some(row) = db::one(
                &conn,
                "SELECT id FROM items WHERE parent_id = ? AND kind = 'episode' AND season_number = ? AND episode_number = ?",
                (
                    series_id,
                    season,
                    ep["episode_number"].as_i64().unwrap_or(-1),
                ),
            ) else {
                continue;
            };
            store_episode(&conn, row.id(), season, ep, series_title, &img);
        }
    }
    let conn = db::conn();
    db::exec(
        &conn,
        "UPDATE items SET match_status = 'matched', matched_by = 'series', tmdb_type = 'tv', score = 1 WHERE parent_id = ? AND kind = 'episode' AND match_status != 'matched'",
        [series_id],
    );
}

/// Hydrate one episode from its season (used when the scanner adds it).
pub async fn episode_item(ep_id: i64, series_id: i64, season: i64, number: i64) -> bool {
    let series = {
        let conn = db::conn();
        db::one(
            &conn,
            "SELECT tmdb_id, name FROM items WHERE id = ?",
            [series_id],
        )
    };
    let Some(tmdb_id) = series.as_ref().and_then(|s| s.i64("tmdb_id")) else {
        return false;
    };
    let (lang, _) = library_metadata(series_id);
    let Ok(eps) = tmdb::season(tmdb_id, season, lang.as_deref()).await else {
        return false;
    };
    let Some(ep) = eps
        .iter()
        .find(|e| e["episode_number"].as_i64() == Some(number))
    else {
        return false;
    };
    let Ok(img) = tmdb::image_config().await else {
        return false;
    };
    let conn = db::conn();
    store_episode(
        &conn,
        ep_id,
        season,
        ep,
        &series.and_then(|s| s.str("name")).unwrap_or_default(),
        &img,
    );
    true
}

/// Series whose episodes still lack TMDB data (all, or one series).
pub async fn missing_episodes(target: Option<i64>) -> usize {
    let list = {
        let conn = db::conn();
        match target {
            Some(id) => db::all(&conn, "SELECT id, tmdb_id, name FROM items WHERE id = ? AND kind = 'series' AND match_status = 'matched' AND tmdb_id IS NOT NULL", [id]),
            None => db::all(
                &conn,
                "SELECT DISTINCT s.id, s.tmdb_id, s.name FROM items s JOIN items e ON e.parent_id = s.id AND e.kind = 'episode'
                 LEFT JOIN item_metadata m ON m.item_id = e.id
                 WHERE s.kind = 'series' AND s.match_status = 'matched' AND s.tmdb_id IS NOT NULL AND (e.tmdb_id IS NULL OR m.item_id IS NULL)",
                [],
            ),
        }
    };
    let mut n = 0;
    for s in list {
        let (lang, _) = library_metadata(s.id());
        episodes(
            s.id(),
            s.i64("tmdb_id").unwrap_or(0),
            &s.str("name").unwrap_or_default(),
            None,
            lang.as_deref(),
        )
        .await;
        n += 1;
    }
    n
}

/// Re-fetch titles after a library's metadata preferences change.
pub async fn refresh_library(library_id: i64) {
    let rows = {
        let conn = db::conn();
        db::all(
            &conn,
            "SELECT id, tmdb_id, tmdb_type FROM items WHERE library_id = ? AND kind IN ('movie','series') AND tmdb_id IS NOT NULL AND tmdb_type IN ('movie','tv') ORDER BY id",
            [library_id],
        )
    };
    for r in rows {
        let _ = item(
            r.id(),
            &r.str("tmdb_type").unwrap_or_default(),
            r.i64("tmdb_id").unwrap_or(0),
        )
        .await;
    }
}

/// Startup backfills: logos and certifications for older libraries.
pub async fn backfill() {
    if tmdb::token().is_none() {
        return;
    }
    let (logos, certs) = {
        let conn = db::conn();
        (
            db::all(
                &conn,
                "SELECT i.id, i.tmdb_id, i.tmdb_type, l.language, l.settings FROM items i JOIN libraries l ON l.id = i.library_id
                 WHERE i.kind IN ('movie','series') AND i.tmdb_id IS NOT NULL AND i.tmdb_type IN ('movie','tv')
                   AND NOT EXISTS (SELECT 1 FROM artwork a WHERE a.item_id = i.id AND a.kind = 'logo') ORDER BY i.added_at DESC, i.id DESC LIMIT 50",
                [],
            ),
            db::all(
                &conn,
                "SELECT i.id, i.tmdb_id, i.tmdb_type, l.language, l.settings FROM items i JOIN libraries l ON l.id = i.library_id LEFT JOIN item_metadata m ON m.item_id = i.id
                 WHERE i.kind IN ('movie','series') AND i.tmdb_id IS NOT NULL AND i.tmdb_type IN ('movie','tv')
                   AND (m.certification IS NULL OR trim(m.certification) = '') ORDER BY i.added_at DESC, i.id DESC LIMIT 100",
                [],
            ),
        )
    };
    let Ok(img) = tmdb::image_config().await else {
        return;
    };
    for r in logos {
        match tmdb::artwork(
            &r.str("tmdb_type").unwrap_or_default(),
            r.i64("tmdb_id").unwrap_or(0),
            r.str("language").as_deref(),
            &LibrarySettings::parse(r.str("settings")).image_language,
        )
        .await
        .map(|art| art.logo)
        {
            Ok(Some(path)) => {
                if let Err(e) = write_artwork(&db::conn(), r.id(), "logo", Some(&path), &img) {
                    crate::log_error!(
                        "db",
                        format!("logo artwork write failed: {e}"),
                        json!({ "itemId": r.id() })
                    );
                }
            }
            Ok(None) => {}
            Err(_) => break,
        }
    }
    let region = config::get().metadata_region;
    for r in certs {
        let kind = r.str("tmdb_type").unwrap_or_default();
        let Ok(full) = tmdb::detail(
            &kind,
            r.i64("tmdb_id").unwrap_or(0),
            r.str("language").as_deref(),
        )
        .await
        else {
            break;
        };
        let settings = LibrarySettings::parse(r.str("settings"));
        if let Some(c) = tmdb::certification(&full, &kind, settings.region(&region)) {
            db::exec(
                &db::conn(),
                "INSERT INTO item_metadata (item_id, certification, updated_at) VALUES (?,?,?) ON CONFLICT(item_id) DO UPDATE SET certification = excluded.certification, updated_at = excluded.updated_at",
                (r.id(), c, logger::now_iso()),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn persist_item_metadata_rolls_back_artwork_on_midway_failure() {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE items (id INTEGER PRIMARY KEY, year INTEGER, name TEXT, refreshed_at TEXT);
             CREATE TABLE item_metadata (
                item_id INTEGER PRIMARY KEY, overview TEXT, tagline TEXT, runtime INTEGER, rating REAL,
                certification TEXT, genres TEXT, poster_path TEXT, backdrop_path TEXT, popularity REAL,
                collection_id INTEGER, collection_name TEXT, collection_checked_at TEXT, updated_at TEXT
             );
             CREATE TABLE artwork (
                id INTEGER PRIMARY KEY, item_id INTEGER, kind TEXT, source TEXT,
                url TEXT CHECK (url NOT LIKE '%/boom%')
             );
             CREATE TABLE videos (
                id INTEGER PRIMARY KEY, item_id INTEGER, provider TEXT, key TEXT, name TEXT,
                type TEXT, official INTEGER, published_at TEXT
             );
             CREATE TABLE people (id INTEGER PRIMARY KEY, tmdb_id INTEGER UNIQUE, name TEXT, profile_path TEXT);
             CREATE TABLE item_people (item_id INTEGER, person_id INTEGER, character_name TEXT, department TEXT, ord INTEGER);
             INSERT INTO items VALUES (1, 2020, 'Original', NULL);
             INSERT INTO artwork VALUES (1, 1, 'poster', 'tmdb', 'https://img/old.jpg');",
        )
        .unwrap();

        let img = ImageConfig {
            base_url: "https://img/".into(),
            poster_size: "w500".into(),
            backdrop_size: "w780".into(),
            still_size: "w300".into(),
            logo_size: "w300".into(),
            profile_size: "w185".into(),
        };
        let full = json!({
            "overview": "Updated",
            "poster_path": "/ok.jpg",
            "backdrop_path": "/boom.jpg",
            "genres": [],
            "videos": { "results": [] },
            "credits": { "cast": [], "crew": [] }
        });

        let result = persist_item_metadata(
            &mut conn,
            1,
            &full,
            &img,
            None,
            None,
            "New Title",
            "2026-12-29T00:00:00Z",
        );
        assert!(result.is_err());

        let urls: Vec<String> = {
            let mut stmt = conn.prepare("SELECT url FROM artwork WHERE item_id=1").unwrap();
            stmt.query_map([], |r| r.get(0))
                .unwrap()
                .map(|r| r.unwrap())
                .collect()
        };
        assert_eq!(urls, vec!["https://img/old.jpg"]);
        let name: String = conn
            .query_row("SELECT name FROM items WHERE id=1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, "Original");
    }
}

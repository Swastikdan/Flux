//! Movie, series, season and episode items for an indexed file, plus
//! sidecar artwork found next to it.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use crate::db::{self, RowExt};
use crate::matcher;
use crate::parse::{self, Parsed};

/// The series folder for an episode path, skipping a `Season N` folder.
pub fn series_dir(path: &Path) -> PathBuf {
    let parent = path.parent().unwrap_or(path);
    let name = parent
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    if parse::season_number_from_folder(&name).is_some() {
        parent.parent().unwrap_or(parent).to_path_buf()
    } else {
        parent.to_path_buf()
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn ensure_items(
    file_id: i64,
    path: &Path,
    kind: &str,
    library_id: i64,
    parsed: &Parsed,
    folder_key: &str,
    old_item: Option<i64>,
    nfo_id: Option<i64>,
) {
    if kind == "movies" {
        let Some(item) = ensure_title(library_id, "movie", folder_key, parsed) else {
            return;
        };
        {
            let conn = db::conn();
            db::exec(
                &conn,
                "UPDATE media_files SET item_id=? WHERE id=?",
                (item.0, file_id),
            );
            if let Some(old) = old_item.filter(|o| *o != item.0) {
                db::exec(
                    &conn,
                    "DELETE FROM items WHERE id=? AND kind='movie' AND folder_key='.' AND NOT EXISTS (SELECT 1 FROM media_files WHERE item_id=?)",
                    (old, old),
                );
            }
        }
        if item.1 {
            matcher::match_item(item.0, "movie", parsed, path, nfo_id).await;
        }
        attach_local_artwork(item.0, path.parent().unwrap_or(path), None);
        return;
    }
    let Some(series) = ensure_title(library_id, "series", folder_key, parsed) else {
        return;
    };
    {
        let conn = db::conn();
        db::exec(
            &conn,
            "UPDATE media_files SET item_id=? WHERE id=?",
            (series.0, file_id),
        );
    }
    if series.1 {
        matcher::match_item(series.0, "series", parsed, path, nfo_id).await;
    }
    let sdir = series_dir(path);
    attach_local_artwork(series.0, &sdir, None);
    let season_number = parsed.season.unwrap_or(0);
    if let Some(season) = ensure_season(series.0, season_number, parsed.year) {
        attach_local_artwork(season, &sdir, Some(season_number));
    }
    if let Some(episode) = parsed.episode {
        if let Some(ep) = ensure_episode(series.0, season_number, episode, &parsed.title) {
            let needs = {
                let conn = db::conn();
                db::exec(
                    &conn,
                    "UPDATE media_files SET item_id=? WHERE id=?",
                    (ep, file_id),
                );
                db::one(&conn, "SELECT tmdb_id FROM items WHERE id=?", [ep])
                    .and_then(|r| r.i64("tmdb_id"))
                    .is_none()
            };
            if needs {
                let series_id = series.0;
                tokio::spawn(async move {
                    crate::hydrate::episode_item(ep, series_id, season_number, episode).await
                });
            }
        }
        let end = parsed
            .episode_end
            .map(|e| e.min(episode + 9))
            .unwrap_or(episode);
        for n in episode + 1..=end {
            ensure_episode(series.0, season_number, n, &parsed.title);
        }
    }
}

/// Returns `(item id, needs matching)`.
fn ensure_title(
    library_id: i64,
    kind: &str,
    folder_key: &str,
    parsed: &Parsed,
) -> Option<(i64, bool)> {
    let conn = db::conn();
    if let Some(row) = db::one(
        &conn,
        "SELECT id, name, year, locked, match_status FROM items WHERE library_id=? AND kind=? AND folder_key=?",
        (library_id, kind, folder_key),
    ) {
        let mut renamed = false;
        if !row.truthy("locked")
            && row.str("match_status").as_deref() != Some("matched")
            && (row.str("name").as_deref() != Some(parsed.title.as_str())
                || row.i64("year") != parsed.year)
        {
            // A parser update must reach titles that were already scanned.
            // Matched and locked items keep their TMDB/manual identity.
            db::exec(
                &conn,
                "UPDATE items SET name=?, sort_title=?, year=?, match_status='unmatched', reason=NULL, score=NULL, tmdb_id=NULL, tmdb_type=NULL, matched_by=NULL WHERE id=?",
                (
                    &parsed.title,
                    parse::normalize_title(&parsed.title),
                    parsed.year,
                    row.id(),
                ),
            );
            renamed = true;
        }
        let needs = renamed
            || (!row.truthy("locked") && row.str("match_status").as_deref() != Some("matched"));
        return Some((row.id(), needs));
    }
    conn.query_row(
        "INSERT INTO items (library_id, kind, folder_key, name, sort_title, year) VALUES (?,?,?,?,?,?) RETURNING id",
        (library_id, kind, folder_key, &parsed.title, parse::normalize_title(&parsed.title), parsed.year),
        |row| row.get(0),
    )
    .ok()
    .map(|id| (id, true))
}

fn ensure_season(series: i64, number: i64, year: Option<i64>) -> Option<i64> {
    let conn = db::conn();
    if let Some(row) = db::one(
        &conn,
        "SELECT id FROM items WHERE parent_id=? AND kind='season' AND season_number=?",
        (series, number),
    ) {
        return Some(row.id());
    }
    let name = format!("Season {number}");
    use rusqlite::OptionalExtension;
    match conn
        .query_row(
            "INSERT INTO items (library_id, parent_id, kind, name, sort_title, season_number, year) SELECT library_id, id, 'season', ?, ?, ?, ? FROM items WHERE id=? RETURNING id",
            (&name, parse::normalize_title(&name), number, year, series),
            |row| row.get(0),
        )
        .optional()
    {
        Ok(Some(id)) => Some(id),
        Ok(None) => db::one(
            &conn,
            "SELECT id FROM items WHERE parent_id=? AND kind='season' AND season_number=?",
            (series, number),
        )
        .map(|r| r.id()),
        Err(e) => {
            crate::log_error!(
                "db",
                format!("season insert failed: {e}"),
                serde_json::json!({ "seriesId": series, "season": number })
            );
            db::one(
                &conn,
                "SELECT id FROM items WHERE parent_id=? AND kind='season' AND season_number=?",
                (series, number),
            )
            .map(|r| r.id())
        }
    }
}

fn ensure_episode(series: i64, season: i64, episode: i64, series_title: &str) -> Option<i64> {
    let conn = db::conn();
    if let Some(row) = db::one(
        &conn,
        "SELECT id, tmdb_id FROM items WHERE parent_id=? AND kind='episode' AND season_number=? AND episode_number=?",
        (series, season, episode),
    ) {
        return Some(row.id());
    }
    let name = format!("S{season:02}E{episode:02}");
    use rusqlite::OptionalExtension;
    match conn
        .query_row(
            "INSERT INTO items (library_id, parent_id, kind, name, sort_title, season_number, episode_number, match_status, matched_by)
             SELECT library_id, id, 'episode', ?, ?, ?, ?, 'matched', 'series' FROM items WHERE id=? RETURNING id",
            (&name, parse::normalize_title(&format!("{series_title} {name}")), season, episode, series),
            |row| row.get(0),
        )
        .optional()
    {
        Ok(Some(id)) => Some(id),
        Ok(None) => db::one(
            &conn,
            "SELECT id FROM items WHERE parent_id=? AND kind='episode' AND season_number=? AND episode_number=?",
            (series, season, episode),
        )
        .map(|r| r.id()),
        Err(e) => {
            crate::log_error!(
                "db",
                format!("episode insert failed: {e}"),
                serde_json::json!({ "seriesId": series, "season": season, "episode": episode })
            );
            db::one(
                &conn,
                "SELECT id FROM items WHERE parent_id=? AND kind='episode' AND season_number=? AND episode_number=?",
                (series, season, episode),
            )
            .map(|r| r.id())
        }
    }
}

/// Sidecar poster/fanart/logo images; only fills kinds without artwork.
pub fn attach_local_artwork(item: i64, dir: &Path, season: Option<i64>) {
    let conn = db::conn();
    let have: HashSet<String> = db::all(&conn, "SELECT kind FROM artwork WHERE item_id=?", [item])
        .iter()
        .filter_map(|r| r.str("kind"))
        .collect();
    let specs: [(&str, Vec<String>); 3] = [
        (
            "poster",
            match season {
                Some(n) => vec![
                    format!("season{n:02}-poster.jpg"),
                    format!("season{n:02}-poster.png"),
                ],
                None => vec![
                    "poster.jpg".into(),
                    "folder.jpg".into(),
                    "poster.png".into(),
                    "folder.png".into(),
                ],
            },
        ),
        (
            "backdrop",
            vec![
                "fanart.jpg".into(),
                "backdrop.jpg".into(),
                "fanart.png".into(),
                "backdrop.png".into(),
            ],
        ),
        ("logo", vec!["logo.png".into(), "logo.jpg".into()]),
    ];
    for (kind, files) in specs {
        if have.contains(kind) {
            continue;
        }
        if let Some(found) = files.iter().map(|f| dir.join(f)).find(|p| p.is_file()) {
            db::exec(
                &conn,
                "INSERT INTO artwork (item_id, kind, source, url) VALUES (?,?,'local',?)",
                (item, kind, found.to_string_lossy()),
            );
        }
    }
}

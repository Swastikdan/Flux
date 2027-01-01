//! Libraries and their roots, scans with live progress, and the folder
//! browser used to pick roots on the server's filesystem.

use std::convert::Infallible;
use std::path::{Path as FsPath, PathBuf};

use axum::Json;
use axum::extract::{Path, Query};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::{self, RowExt};
use crate::http::{Ctx, admin_required, api_error, ok};
use crate::library_settings::LibrarySettings;
use crate::{access, logger, parse, scan};

fn home() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/"))
}

/// A user-entered path: `~` expands to home, relative paths fall back to home.
pub(super) fn expand(raw: &str) -> PathBuf {
    if raw == "~" {
        return home();
    }
    if let Some(rest) = raw.strip_prefix("~/") {
        return normalize(&home().join(rest));
    }
    let p = PathBuf::from(raw);
    if p.is_absolute() {
        normalize(&p)
    } else {
        home()
    }
}

fn normalize(p: &FsPath) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            std::path::Component::ParentDir => {
                out.pop();
            }
            std::path::Component::CurDir => {}
            other => out.push(other),
        }
    }
    out
}

#[derive(Deserialize)]
pub(super) struct FolderQuery {
    path: Option<String>,
}

pub(super) async fn local_folders(ctx: Ctx, Query(q): Query<FolderQuery>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let target = expand(q.path.as_deref().filter(|p| !p.is_empty()).unwrap_or("~"));
    if target.exists() && !target.is_dir() {
        return api_error(&format!("{} is not a directory", target.display()), 400);
    }
    let mut entries: Vec<Value> = std::fs::read_dir(&target)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .filter(|e| e.path().is_dir())
        .map(|e| {
            let has_videos = std::fs::read_dir(e.path()).into_iter().flatten().flatten().any(|c| parse::is_video(&c.path()));
            json!({ "name": e.file_name().to_string_lossy(), "path": e.path(), "isDirectory": true, "hasVideos": has_videos })
        })
        .collect();
    entries.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    let parent = (target.as_os_str().len() > 1)
        .then(|| target.parent().map(PathBuf::from))
        .flatten();
    ok(json!({ "path": target, "parent": parent, "entries": entries }))
}

pub(super) async fn list_libraries(ctx: Ctx) -> Response {
    let user = ctx.user();
    let admin = user.as_ref().is_some_and(|u| u.role == "admin");
    let conn = db::conn();
    let rows = db::all(&conn, "SELECT * FROM libraries ORDER BY id", []);
    let libraries: Vec<Value> = rows
        .iter()
        .filter_map(|lib| {
            let id = lib.id();
            if !admin {
                let visible: Vec<_> = db::all(&conn, "SELECT id, match_status FROM items WHERE library_id=? AND kind IN ('movie','series')", [id])
                    .into_iter()
                    .filter(|i| access::can_access_item(&conn, user.as_ref(), i.id()))
                    .collect();
                if visible.is_empty() {
                    return None;
                }
                let matched = visible.iter().filter(|i| i.str("match_status").as_deref() == Some("matched")).count();
                return Some(json!({ "id": id, "name": lib.str("name"), "type": lib.str("type"), "language": lib.str("language"), "paths": [], "counts": { "items": matched, "review": 0, "unmatched": 0 } }));
            }
            let count = |status: &str| {
                db::one(&conn, "SELECT COUNT(*) AS n FROM items WHERE library_id = ? AND kind IN ('movie','series') AND match_status = ?", (id, status))
                    .and_then(|r| r.i64("n"))
                    .unwrap_or(0)
            };
            let paths: Vec<String> = db::all(&conn, "SELECT path FROM library_paths WHERE library_id = ?", [id]).iter().filter_map(|p| p.str("path")).collect();
            Some(json!({
                "id": id, "name": lib.str("name"), "type": lib.str("type"), "language": lib.str("language"), "paths": paths,
                "settings": LibrarySettings::parse(lib.str("settings")),
                "counts": { "items": count("matched"), "review": count("review"), "unmatched": count("unmatched") },
            }))
        })
        .collect();
    ok(json!({ "libraries": libraries }))
}

#[derive(Deserialize)]
pub(super) struct LibraryBody {
    name: String,
    #[serde(rename = "type")]
    kind: String,
    language: Option<String>,
    paths: Vec<String>,
    settings: Option<LibrarySettings>,
}

fn validate_roots(raw: &[String], others: &mut Vec<String>) -> Result<Vec<String>, Response> {
    let mut resolved = Vec::new();
    for p in raw {
        let current = expand(p);
        if !current.is_dir() && std::fs::read_dir(&current).is_err() {
            return Err(api_error(
                &format!("Path does not exist or is not a directory: {p}"),
                400,
            ));
        }
        let current = current.to_string_lossy().into_owned();
        if let Some(overlap) = others.iter().find(|e| {
            **e == current
                || current.starts_with(&format!("{e}/"))
                || e.starts_with(&format!("{current}/"))
        }) {
            return Err(api_error(
                &format!("This path overlaps an existing library root ({overlap})"),
                400,
            ));
        }
        others.push(current.clone());
        resolved.push(current);
    }
    Ok(resolved)
}

fn bad_library(body: &LibraryBody) -> bool {
    body.name.trim().is_empty()
        || !["movies", "tv"].contains(&body.kind.as_str())
        || body.settings.as_ref().is_some_and(|s| !s.valid())
        || body.paths.is_empty()
        || body.paths.iter().any(String::is_empty)
}

fn insert_library_tx(
    conn: &mut rusqlite::Connection,
    name: &str,
    kind: &str,
    language: &str,
    settings: Option<&LibrarySettings>,
    roots: &[String],
) -> rusqlite::Result<i64> {
    let tx = conn.transaction()?;
    let id: i64 = tx.query_row(
        "INSERT INTO libraries (name, type, language, settings) VALUES (?,?,?,?) RETURNING id",
        (
            name,
            kind,
            language,
            json!(settings.cloned().unwrap_or_default()).to_string(),
        ),
        |row| row.get(0),
    )?;
    for root in roots {
        tx.execute(
            "INSERT INTO library_paths (library_id, path) VALUES (?,?)",
            (id, root),
        )?;
    }
    tx.commit()?;
    Ok(id)
}

fn update_library_tx(
    conn: &mut rusqlite::Connection,
    id: i64,
    name: &str,
    kind: &str,
    language: &str,
    settings: Option<&LibrarySettings>,
    roots: &[String],
) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    tx.execute(
        "UPDATE libraries SET name = ?, type = ?, language = ?, settings = COALESCE(?, settings) WHERE id = ?",
        (name, kind, language, settings.map(|s| json!(s).to_string()), id),
    )?;
    tx.execute("DELETE FROM library_paths WHERE library_id = ?", [id])?;
    for root in roots {
        tx.execute(
            "INSERT INTO library_paths (library_id, path) VALUES (?, ?)",
            (id, root),
        )?;
    }
    tx.commit()
}

pub(super) async fn create_library(ctx: Ctx, Json(body): Json<LibraryBody>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    if bad_library(&body) {
        return api_error("Invalid request.", 422);
    }
    let id = {
        let mut conn = db::conn();
        let mut existing: Vec<String> = db::all(&conn, "SELECT path FROM library_paths", [])
            .iter()
            .filter_map(|r| r.str("path"))
            .collect();
        let roots = match validate_roots(&body.paths, &mut existing) {
            Ok(r) => r,
            Err(e) => return e,
        };
        let id = match insert_library_tx(
            &mut conn,
            body.name.trim(),
            &body.kind,
            body.language.as_deref().unwrap_or("en-US"),
            body.settings.as_ref(),
            &roots,
        ) {
            Ok(id) => id,
            Err(e) => {
                crate::log_error!(
                    "db",
                    format!("library create failed: {e}"),
                    json!({ "name": body.name })
                );
                return api_error("Could not create the library.", 500);
            }
        };
        logger::write(
            "info",
            "scanner",
            "library added",
            Some(json!({ "name": body.name, "paths": roots })),
        );
        id
    };
    scan::start(vec![id]);
    ok(json!({ "id": id }))
}

pub(super) async fn update_library(
    ctx: Ctx,
    Path(id): Path<i64>,
    Json(body): Json<LibraryBody>,
) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    if bad_library(&body) {
        return api_error("Invalid request.", 422);
    }
    let metadata_changed = {
        let mut conn = db::conn();
        let Some(lib) = db::one(
            &conn,
            "SELECT id, language, settings FROM libraries WHERE id = ?",
            [id],
        ) else {
            return api_error("Library not found.", 404);
        };
        let language = body
            .language
            .as_deref()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(String::from)
            .or_else(|| lib.str("language"))
            .unwrap_or_else(|| "en-US".into());
        let mut others: Vec<String> = db::all(
            &conn,
            "SELECT path FROM library_paths WHERE library_id != ?",
            [id],
        )
        .iter()
        .filter_map(|r| r.str("path"))
        .collect();
        let mut unique = body.paths.clone();
        unique.dedup();
        let roots = match validate_roots(&unique, &mut others) {
            Ok(r) => r,
            Err(e) => return e,
        };
        if let Err(e) = update_library_tx(
            &mut conn,
            id,
            body.name.trim(),
            &body.kind,
            &language,
            body.settings.as_ref(),
            &roots,
        ) {
            crate::log_error!(
                "db",
                format!("library update failed: {e}"),
                json!({ "libraryId": id })
            );
            return api_error("Could not update the library.", 500);
        }
        let old = LibrarySettings::parse(lib.str("settings"));
        lib.str("language").as_deref() != Some(language.as_str())
            || body.settings.as_ref().is_some_and(|new| {
                new.image_language != old.image_language
                    || new.certification_country != old.certification_country
            })
    };
    if metadata_changed {
        tokio::spawn(crate::hydrate::refresh_library(id));
    }
    scan::start(vec![id]);
    ok(json!({ "ok": true }))
}

pub(super) async fn delete_library(ctx: Ctx, Path(id): Path<i64>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    db::exec(&db::conn(), "DELETE FROM libraries WHERE id = ?", [id]);
    crate::search::invalidate();
    logger::write(
        "info",
        "scanner",
        "library removed",
        Some(json!({ "id": id })),
    );
    ok(json!({ "ok": true }))
}

pub(super) async fn scan_library(ctx: Ctx, Path(id): Path<i64>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    match scan::schedule(vec![id]) {
        Ok(scan_id) => ok(json!({ "scanId": scan_id, "queued": scan_id.is_none() })),
        Err(()) => api_error("Could not start library scan", 500),
    }
}

pub(super) async fn scan_events(Path(id): Path<i64>) -> Response {
    use futures_util::StreamExt;
    use tokio_stream::wrappers::errors::BroadcastStreamRecvError;
    let rx = tokio_stream::wrappers::BroadcastStream::new(scan::EVENTS.subscribe());
    let current = scan::CURRENT.lock().clone().filter(|p| p.scan_id == id);
    let revision = current.as_ref().map_or(0, |p| p.revision);
    let already_done = current.as_ref().is_none_or(|p| p.status != "running");
    let first = futures_util::stream::iter(current);
    let stream = if already_done {
        first.boxed()
    } else {
        let updates = futures_util::stream::unfold((rx, false, revision), move |(mut rx, done, revision)| async move {
            if done {
                return None;
            }
            loop {
                let msg = rx.next().await?;
                let progress = match msg {
                    Ok(p) if p.scan_id == id => p,
                    Err(BroadcastStreamRecvError::Lagged(_)) => {
                        match scan::CURRENT.lock().clone().filter(|p| p.scan_id == id) {
                            Some(p) => p,
                            None => return None,
                        }
                    }
                    _ => continue,
                };
                if progress.revision <= revision {
                    continue;
                }
                let finished = progress.status != "running";
                let revision = progress.revision;
                return Some((progress, (rx, finished, revision)));
            }
        });
        first.chain(updates).boxed()
    };
    let events = stream.map(|p| {
        Ok::<_, Infallible>(Event::default().data(serde_json::to_string(&p).unwrap_or_default()))
    });
    Sse::new(events)
        .keep_alive(KeepAlive::default())
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn library_create_and_update_roll_back_on_root_failure() {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE libraries (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, type TEXT, language TEXT, settings TEXT NOT NULL);
             CREATE TABLE library_paths (id INTEGER PRIMARY KEY AUTOINCREMENT, library_id INTEGER, path TEXT CHECK (path != '/bad'));",
        )
        .unwrap();

        // Failing root insert rolls back the library row too.
        assert!(
            insert_library_tx(
                &mut conn,
                "Movies",
                "movie",
                "en-US",
                None,
                &["/ok".into(), "/bad".into()]
            )
            .is_err()
        );
        let lib_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM libraries", [], |r| r.get(0))
            .unwrap();
        assert_eq!(lib_count, 0);

        // Successful create returns the inserted ID and paths.
        let settings = LibrarySettings {
            exclude_from_search: true,
            ..Default::default()
        };
        let id = insert_library_tx(
            &mut conn,
            "Movies",
            "movie",
            "en-US",
            Some(&settings),
            &["/ok".into()],
        )
        .unwrap();
        assert!(id > 0);
        update_library_tx(
            &mut conn,
            id,
            "Movies",
            "movie",
            "en-US",
            None,
            &["/ok".into()],
        )
        .unwrap();
        let raw = conn
            .query_row("SELECT settings FROM libraries WHERE id=?", [id], |r| {
                r.get(0)
            })
            .unwrap();
        assert!(LibrarySettings::parse(raw).exclude_from_search);

        // Failing root replacement rolls back DELETE and UPDATE.
        assert!(
            update_library_tx(
                &mut conn,
                id,
                "Renamed",
                "movie",
                "fr-FR",
                None,
                &["/bad".into()]
            )
            .is_err()
        );
        let (name, paths): (String, i64) = (
            conn.query_row("SELECT name FROM libraries WHERE id=?", [id], |r| r.get(0))
                .unwrap(),
            conn.query_row(
                "SELECT COUNT(*) FROM library_paths WHERE library_id=? AND path='/ok'",
                [id],
                |r| r.get(0),
            )
            .unwrap(),
        );
        assert_eq!(name, "Movies");
        assert_eq!(paths, 1);
    }
}

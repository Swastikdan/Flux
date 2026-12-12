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
        return home().join(rest);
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
        || body.paths.is_empty()
        || body.paths.iter().any(String::is_empty)
}

pub(super) async fn create_library(ctx: Ctx, Json(body): Json<LibraryBody>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    if bad_library(&body) {
        return api_error("Invalid request.", 422);
    }
    let id = {
        let conn = db::conn();
        let mut existing: Vec<String> = db::all(&conn, "SELECT path FROM library_paths", [])
            .iter()
            .filter_map(|r| r.str("path"))
            .collect();
        let roots = match validate_roots(&body.paths, &mut existing) {
            Ok(r) => r,
            Err(e) => return e,
        };
        db::exec(
            &conn,
            "INSERT INTO libraries (name, type, language) VALUES (?,?,?)",
            (
                body.name.trim(),
                &body.kind,
                body.language.as_deref().unwrap_or("en-US"),
            ),
        );
        let id = conn.last_insert_rowid();
        for root in &roots {
            db::exec(
                &conn,
                "INSERT INTO library_paths (library_id, path) VALUES (?,?)",
                (id, root),
            );
        }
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
    {
        let conn = db::conn();
        let Some(lib) = db::one(
            &conn,
            "SELECT id, language FROM libraries WHERE id = ?",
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
        db::exec(
            &conn,
            "UPDATE libraries SET name = ?, type = ?, language = ? WHERE id = ?",
            (body.name.trim(), &body.kind, &language, id),
        );
        if lib.str("language").as_deref() != Some(language.as_str()) {
            tokio::spawn(crate::hydrate::refresh_library(id));
        }
        db::exec(
            &conn,
            "DELETE FROM library_paths WHERE library_id = ?",
            [id],
        );
        for root in &roots {
            db::exec(
                &conn,
                "INSERT INTO library_paths (library_id, path) VALUES (?, ?)",
                (id, root),
            );
        }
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
    ok(json!({ "scanId": scan::start(vec![id]) }))
}

pub(super) async fn scan_events(Path(id): Path<i64>) -> Response {
    use futures_util::StreamExt;
    let current = scan::CURRENT.lock().clone().filter(|p| p.scan_id == id);
    let rx = tokio_stream::wrappers::BroadcastStream::new(scan::EVENTS.subscribe());
    let live = current.as_ref().is_some_and(|p| p.status == "running");
    let updates = rx
        .filter_map(move |msg| async move { msg.ok().filter(|p| p.scan_id == id) })
        .take_while(|_| async { true })
        .scan(false, |ended, p| {
            let out = if *ended { None } else { Some(p.clone()) };
            *ended = p.status != "running";
            async move { out }
        });
    let first = futures_util::stream::iter(current);
    let stream = if live {
        first.chain(updates).boxed()
    } else {
        first.boxed()
    };
    let events = stream.map(|p| {
        Ok::<_, Infallible>(Event::default().data(serde_json::to_string(&p).unwrap_or_default()))
    });
    Sse::new(events)
        .keep_alive(KeepAlive::default())
        .into_response()
}

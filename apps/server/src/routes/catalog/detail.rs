//! The title detail page and removing a title (and its source files).

use axum::extract::Path;
use axum::response::Response;
use serde_json::{Value, json};

use super::{attach_art, file_info, find_item};
use crate::db::{self, RowExt};
use crate::http::{Ctx, api_error, ok};
use crate::{access, episodes};

/// Deletes the title's source files (or moves them to the recycle bin), then
/// its catalog rows. Refuses when a file changed since it was indexed.
pub(super) async fn delete_item(ctx: Ctx, Path(id): Path<String>) -> Response {
    if let Err(denied) = crate::http::require_local_owner(&ctx) {
        return denied;
    }
    const DESCENDANTS: &str = "WITH RECURSIVE descendants(id) AS (
        SELECT ? UNION ALL SELECT i.id FROM items i JOIN descendants d ON i.parent_id=d.id
    )";
    let (item, files, roots) = {
        let conn = db::conn();
        let Some(item) = find_item(&conn, &id) else {
            return api_error("Title not found", 404);
        };
        let files = db::all(&conn, &format!("{DESCENDANTS}
            SELECT f.id,f.path,f.size,f.mtime FROM media_files f JOIN descendants d ON d.id=f.item_id
            ORDER BY f.id"), [item.id()]);
        let roots: Vec<String> = if item.str("kind").as_deref() == Some("series") {
            item.i64("library_id")
                .map(|library_id| {
                    db::all(
                        &conn,
                        "SELECT path FROM library_paths WHERE library_id = ?",
                        [library_id],
                    )
                    .into_iter()
                    .filter_map(|row| row.str("path"))
                    .collect()
                })
                .unwrap_or_default()
        } else {
            Vec::new()
        };
        (item, files, roots)
    };
    let mut originals = Vec::new();
    for file in &files {
        let Some(path) = file.str("path") else {
            continue;
        };
        let metadata = match tokio::fs::metadata(&path).await {
            Ok(metadata) if metadata.is_file() => metadata,
            Ok(_) => continue,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => {
                return api_error(
                    "Could not read a source file. The title remains in the catalog.",
                    500,
                );
            }
        };
        if file.i64("size") != Some(metadata.len() as i64)
            || file.i64("mtime") != Some(crate::scan::mtime_ms(&metadata))
        {
            return api_error(
                "A source file changed since it was indexed. Rescan the library before deleting this title.",
                409,
            );
        }
        originals.push(path);
    }
    let permanent = !crate::config::get().move_originals_to_trash;
    for path in &originals {
        if crate::trash::remove_original(std::path::Path::new(path), permanent)
            .await
            .is_err()
        {
            let message = if permanent {
                "Could not delete a source file. The title remains in the catalog."
            } else {
                "Could not move a source file to the recycle bin. The title remains in the catalog."
            };
            return api_error(message, 500);
        }
    }
    if item.str("kind").as_deref() == Some("series") {
        let file_paths: Vec<String> = files.iter().filter_map(|f| f.str("path")).collect();
        crate::trash::remove_empty_series_dirs(&file_paths, &roots, permanent).await;
    }
    let result = (|| -> rusqlite::Result<()> {
        let mut conn = db::conn();
        let tx = conn.transaction()?;
        let public_id = item.str("public_id");
        if db::one(&tx, "SELECT public_id FROM items WHERE id=?", [item.id()])
            .is_some_and(|row| row.str("public_id") == public_id)
        {
            tx.execute(&format!("{DESCENDANTS} DELETE FROM media_files WHERE item_id IN (SELECT id FROM descendants)"), [item.id()])?;
            tx.execute(&format!("{DESCENDANTS} DELETE FROM item_search WHERE item_id IN (SELECT id FROM descendants)"), [item.id()])?;
            tx.execute("DELETE FROM items WHERE id=?", [item.id()])?;
        }
        tx.commit()
    })();
    if let Err(error) = result {
        crate::logger::write(
            "error",
            "media",
            "could not remove title from catalog",
            Some(json!({
                "itemId": item.id(), "message": error.to_string(),
            })),
        );
        return api_error("Could not remove title from the catalog.", 500);
    }
    crate::logger::write(
        "info",
        "media",
        "title removed from catalog",
        Some(json!({ "itemId": item.id(), "indexedFiles": files.len() })),
    );
    ok(json!({ "ok": true }))
}

pub(super) async fn item_detail(ctx: Ctx, Path(id): Path<String>) -> Response {
    let user = ctx.user();
    let conn = db::conn();
    let row = find_item(&conn, &id);
    let Some(row) = row else {
        return api_error("Not found", 404);
    };
    let item_id = row.id();
    let kind = row.str("kind").unwrap_or_default();
    let Some(mut card) = attach_art(&conn, vec![row.clone()], user.as_ref())
        .into_iter()
        .next()
    else {
        return api_error("Not found", 404);
    };
    let meta = db::one(
        &conn,
        "SELECT * FROM item_metadata WHERE item_id = ?",
        [item_id],
    );
    let cast: Vec<Value> = db::all(
        &conn,
        "SELECT p.id, p.name, p.profile_path, ip.character_name FROM item_people ip JOIN people p ON p.id = ip.person_id WHERE ip.item_id = ? AND ip.department = 'cast' ORDER BY ip.ord LIMIT 12",
        [item_id],
    )
    .iter()
    .map(|p| json!({ "id": p.id(), "name": p.str("name"), "character": p.str("character_name"), "photo": p.str("profile_path").map(|_| format!("/api/people/{}/photo?w=300", p.id())) }))
    .collect();
    let videos = db::all(
        &conn,
        "SELECT provider, key, name, type FROM videos WHERE item_id = ? ORDER BY CASE WHEN type = 'Trailer' THEN 0 WHEN type = 'Teaser' THEN 1 ELSE 2 END, official DESC, published_at DESC LIMIT 16",
        [item_id],
    );
    let trailer = videos.first().map(
        |v| json!({ "provider": v.str("provider"), "key": v.str("key"), "name": v.str("name") }),
    );
    let extras: Vec<Value> = videos.iter().skip(1).map(|v| json!({ "provider": v.str("provider"), "key": v.str("key"), "name": v.str("name"), "type": v.str("type") })).collect();

    let (mut seasons, mut eps) = (Value::Null, Value::Null);
    if kind == "series" {
        let season_items = db::all(
            &conn,
            "SELECT * FROM items WHERE parent_id = ? AND kind = 'season' ORDER BY season_number",
            [item_id],
        );
        let mut nums: Vec<i64> = season_items
            .iter()
            .filter_map(|s| s.i64("season_number"))
            .collect();
        nums.extend(db::all(&conn, "SELECT DISTINCT season_number FROM items WHERE parent_id = ? AND kind = 'episode' AND season_number IS NOT NULL", [item_id]).iter().filter_map(|r| r.i64("season_number")));
        nums.sort();
        nums.dedup();
        let cards = attach_art(&conn, season_items.clone(), user.as_ref());
        let restricted = user.as_ref().is_some_and(|u| u.role != "admin");
        seasons = json!(nums
            .iter()
            .filter(|n| !restricted || cards.iter().any(|c| c["seasonNumber"].as_i64() == Some(**n)))
            .map(|n| {
                let item = season_items.iter().find(|s| s.i64("season_number") == Some(*n));
                let c = cards.iter().find(|c| c["seasonNumber"].as_i64() == Some(*n));
                json!({
                    "id": item.map(|i| i.id()).unwrap_or(*n),
                    "number": n,
                    "name": item.and_then(|i| i.str("name")).unwrap_or_else(|| if *n == 0 { "Specials".into() } else { format!("Season {n}") }),
                    "poster": c.map(|c| c["poster"].clone()).unwrap_or(Value::Null),
                })
            })
            .collect::<Vec<_>>());
        eps = json!(attach_art(
            &conn,
            db::all(
                &conn,
                "SELECT * FROM items WHERE parent_id = ? AND kind = 'episode' ORDER BY season_number, episode_number",
                [item_id]
            ),
            user.as_ref()
        ));
    }
    if kind == "episode" {
        if let Some(parent) = row
            .i64("parent_id")
            .and_then(|p| db::one(&conn, "SELECT name, public_id FROM items WHERE id = ?", [p]))
        {
            card["parentTitle"] = json!(parent.str("name"));
            card["parentPublicId"] = json!(parent.str("public_id"));
        }
    }
    let mut parts = Vec::new();
    let mut file = if kind == "movie" || kind == "episode" {
        let files = db::all(
            &conn,
            "SELECT * FROM media_files WHERE item_id = ? AND unavailable = 0 ORDER BY id DESC",
            [item_id],
        );
        let grouped = kind == "movie"
            && files.len() > 1
            && row
                .i64("library_id")
                .and_then(|id| db::one(&conn, "SELECT settings FROM libraries WHERE id = ?", [id]))
                .is_some_and(|lib| {
                    crate::library_settings::LibrarySettings::parse(lib.str("settings")).multi_part
                });
        let mut accessible = files
            .into_iter()
            .filter(|f| user.is_none() || access::can_access_file(&conn, user.as_ref(), f.id()));
        if grouped {
            let files: Vec<_> = accessible.collect();
            let mut numbered: Vec<_> = files
                .iter()
                .filter_map(|f| {
                    let path = f.str("path")?;
                    let (_, number) = crate::parse::movie_part(std::path::Path::new(&path))?;
                    Some((number, f))
                })
                .collect();
            numbered.sort_by_key(|(number, _)| *number);
            numbered.dedup_by_key(|(number, _)| *number);
            if numbered.len() > 1 {
                parts = numbered
                    .iter()
                    .map(|(number, f)| json!({ "number": number, "fileId": f.id() }))
                    .collect();
                card["fileId"] = json!(numbered[0].1.id());
                Some(numbered[0].1.clone())
            } else {
                files.into_iter().next()
            }
        } else {
            accessible.next()
        }
    } else {
        None
    };
    if file.is_none() && kind == "episode" {
        file = episodes::file_for_episode(&conn, item_id)
            .filter(|f| user.is_none() || access::can_access_file(&conn, user.as_ref(), f.id()));
    }
    let logo = db::one(
        &conn,
        "SELECT id FROM artwork WHERE item_id = ? AND kind = 'logo' LIMIT 1",
        [item_id],
    )
    .map(|r| format!("/api/images/{}?w=1600", r.id()));
    let metadata = meta.map(|m| {
        json!({
            "overview": m.str("overview"), "tagline": m.str("tagline"), "runtime": m.i64("runtime"), "rating": m.f64("rating"),
            "certification": m.str("certification"),
            "genres": m.str("genres").and_then(|g| serde_json::from_str::<Value>(&g).ok()).unwrap_or_else(|| json!([])),
        })
    });
    ok(json!({
        "item": card, "logo": logo, "metadata": metadata, "cast": cast, "trailer": trailer, "extras": extras,
        "seasons": seasons, "episodes": eps, "file": file.as_ref().map(file_info), "parts": parts,
        "tmdbType": row.str("tmdb_type"),
        "unmatched": kind != "episode" && row.str("match_status").as_deref() != Some("matched"),
        "matchReason": row.str("reason"),
    }))
}

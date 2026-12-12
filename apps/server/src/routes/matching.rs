//! Fix-matches screen: review queue, TMDB search and preview, manual
//! (locked) matches, metadata refresh and the file-name tester.

use axum::extract::{Path, Query};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::{self, RowExt};
use crate::http::{Ctx, admin_required, api_error, ok};
use crate::{hydrate, logger, parse, tmdb};

pub fn routes() -> Router {
    Router::new()
        .route("/api/matches/review", get(review))
        .route("/api/match/search", post(search))
        .route("/api/match/preview/{kind}/{tmdb_id}", get(preview))
        .route("/api/items/{id}/match", post(apply))
        .route("/api/items/{id}/refresh", post(refresh))
        .route("/api/match/test-name", post(test_name))
}

fn language_for(item_id: Option<i64>) -> Option<String> {
    let conn = db::conn();
    db::one(
        &conn,
        "SELECT l.language FROM items i JOIN libraries l ON l.id = i.library_id WHERE i.id = ?",
        [item_id?],
    )
    .and_then(|r| r.str("language"))
}

async fn image(path: Option<&str>, kind: &str) -> Option<String> {
    let path = path.filter(|p| !p.is_empty())?;
    let cfg = tmdb::image_config().await.ok()?;
    let size = if kind == "backdrop" {
        cfg.backdrop_size
    } else {
        cfg.poster_size
    };
    Some(format!("{}{}{}", cfg.base_url, size, path))
}

fn tmdb_error(e: anyhow::Error) -> Response {
    let message = e
        .downcast_ref::<tmdb::TmdbError>()
        .map(|t| t.message.clone())
        .unwrap_or_else(|| "TMDB request failed".into());
    api_error(&message, 502)
}

/// The folder that names a title: the show folder above a season folder.
fn title_folder(key: &str) -> String {
    key.rsplit('/')
        .find(|segment| !segment.is_empty() && parse::season_number_from_folder(segment).is_none())
        .map(String::from)
        .unwrap_or_else(|| basename(key))
}

fn basename(p: &str) -> String {
    std::path::Path::new(p)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| p.to_string())
}

#[derive(Deserialize)]
struct ReviewQuery {
    status: Option<String>,
    q: Option<String>,
    limit: Option<i64>,
}

async fn review(ctx: Ctx, Query(q): Query<ReviewQuery>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let filter = q.status.unwrap_or_else(|| "attention".into());
    if !["attention", "all", "matched", "review", "unmatched"].contains(&filter.as_str()) {
        return api_error("Invalid request.", 422);
    }
    let text = q.q.unwrap_or_default().trim().to_string();
    let limit = q.limit.unwrap_or(400).clamp(1, 1000);
    let mut wh = vec!["i.kind IN ('movie','series')".to_string()];
    let mut params: Vec<String> = vec![];
    if filter == "attention" {
        wh.push("i.match_status IN ('review','unmatched')".into());
    } else if filter != "all" {
        wh.push("i.match_status = ?".into());
        params.push(filter.clone());
    }
    if !text.is_empty() {
        wh.push("(i.name LIKE ? OR i.sort_title LIKE ? OR COALESCE(i.reason, '') LIKE ? OR EXISTS (SELECT 1 FROM media_files f WHERE f.item_id = i.id AND f.path LIKE ?))".into());
        params.extend(std::iter::repeat_n(format!("%{text}%"), 4));
    }
    let (rows, counts) = {
        let conn = db::conn();
        let mut p: Vec<rusqlite::types::Value> = params
            .into_iter()
            .map(rusqlite::types::Value::Text)
            .collect();
        p.push(rusqlite::types::Value::Integer(limit));
        let rows = db::all(
            &conn,
            &format!(
                "SELECT i.*, (SELECT f.path FROM media_files f WHERE f.item_id = i.id AND f.unavailable = 0 ORDER BY f.id DESC LIMIT 1) AS sample_path,
                   (SELECT name FROM items p WHERE p.id = i.parent_id) AS parent_name,
                   (SELECT id FROM artwork a WHERE a.item_id = i.id AND a.kind = 'poster' ORDER BY id LIMIT 1) AS poster_id
                 FROM items i WHERE {} ORDER BY CASE i.match_status WHEN 'review' THEN 0 WHEN 'unmatched' THEN 1 ELSE 2 END, i.sort_title LIMIT ?",
                wh.join(" AND ")
            ),
            rusqlite::params_from_iter(p.iter()),
        );
        let rows: Vec<(db::Row, Vec<db::Row>)> = rows
            .into_iter()
            .map(|r| {
                let c = db::all(
                    &conn,
                    "SELECT * FROM match_candidates WHERE item_id = ? ORDER BY position LIMIT 3",
                    [r.id()],
                );
                (r, c)
            })
            .collect();
        let mut counts = json!({ "all": 0, "matched": 0, "review": 0, "unmatched": 0 });
        for r in db::all(
            &conn,
            "SELECT match_status, COUNT(*) AS n FROM items WHERE kind IN ('movie','series') GROUP BY match_status",
            [],
        ) {
            let n = r.i64("n").unwrap_or(0);
            counts["all"] = json!(counts["all"].as_i64().unwrap_or(0) + n);
            if let Some(s) = r.str("match_status").filter(|s| counts.get(s).is_some()) {
                counts[s] = json!(n);
            }
        }
        counts["attention"] = json!(
            counts["review"].as_i64().unwrap_or(0) + counts["unmatched"].as_i64().unwrap_or(0)
        );
        (rows, counts)
    };
    let mut items = Vec::new();
    for (row, cands) in rows {
        let mut candidates = Vec::new();
        for c in cands {
            candidates.push(json!({
                "tmdbId": c.i64("tmdb_id"), "tmdbType": c.str("tmdb_type"), "title": c.str("title"), "year": c.i64("year"),
                "score": c.f64("score"), "reason": c.str("reason"), "poster": image(c.str("poster_path").as_deref(), "poster").await,
            }));
        }
        let sample = row.str("sample_path");
        let folder = row.str("folder_key");
        let original_name = match (&folder, &sample) {
            (Some(f), _) if !f.starts_with('/') => Some(title_folder(f)),
            (_, Some(s)) => Some(basename(s)),
            (Some(f), None) => Some(basename(f)),
            _ => None,
        };
        items.push(json!({
            "id": row.id(), "kind": row.str("kind"), "parentTitle": row.str("parent_name"), "name": row.str("name"), "year": row.i64("year"),
            "seasonNumber": row.i64("season_number"), "episodeNumber": row.i64("episode_number"), "matchStatus": row.str("match_status"),
            "score": row.f64("score"), "matchedBy": row.str("matched_by"), "tmdbId": row.i64("tmdb_id"), "reason": row.str("reason"),
            "fileName": sample.as_deref().map(basename), "originalName": original_name,
            "poster": row.i64("poster_id").map(|id| format!("/api/images/{id}?w=300")), "candidates": candidates,
        }));
    }
    ok(json!({ "items": items, "counts": counts, "filter": filter, "query": text }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchBody {
    #[serde(rename = "type")]
    kind: String,
    query: String,
    year: Option<Value>,
    item_id: Option<Value>,
}

fn num(v: &Option<Value>) -> Option<i64> {
    v.as_ref().and_then(|v| {
        v.as_i64()
            .or_else(|| v.as_f64().map(|f| f as i64))
            .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
    })
}

async fn search(ctx: Ctx, Json(body): Json<SearchBody>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    if !["movie", "tv"].contains(&body.kind.as_str()) || body.query.is_empty() {
        return api_error("Invalid request.", 422);
    }
    let lang = language_for(num(&body.item_id));
    match tmdb::search(&body.kind, &body.query, num(&body.year), lang.as_deref()).await {
        Ok(results) => {
            let mut out = Vec::new();
            for r in results.iter().take(6) {
                out.push(json!({
                    "tmdbId": r["id"], "type": body.kind, "title": tmdb::title_of(r), "year": tmdb::year_of(r),
                    "overview": r["overview"], "poster": image(r["poster_path"].as_str(), "poster").await,
                }));
            }
            ok(json!({ "results": out }))
        }
        Err(e) => tmdb_error(e),
    }
}

async fn preview(ctx: Ctx, Path((kind, tmdb_id)): Path<(String, i64)>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    match tmdb::detail(&kind, tmdb_id, None).await {
        Ok(full) => ok(json!({
            "tmdbId": full["id"], "type": kind, "title": tmdb::title_of(&full), "year": tmdb::year_of(&full),
            "overview": full["overview"], "runtime": full["runtime"], "rating": full["vote_average"],
            "poster": image(full["poster_path"].as_str(), "poster").await, "backdrop": image(full["backdrop_path"].as_str(), "backdrop").await,
        })),
        Err(e) => tmdb_error(e),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApplyBody {
    tmdb_id: Value,
    #[serde(rename = "type")]
    kind: String,
}

async fn apply(ctx: Ctx, Path(id): Path<i64>, Json(body): Json<ApplyBody>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let Some(tmdb_id) = num(&Some(body.tmdb_id)) else {
        return api_error("Invalid request.", 422);
    };
    let kind = {
        let conn = db::conn();
        db::one(&conn, "SELECT kind FROM items WHERE id = ?", [id]).and_then(|r| r.str("kind"))
    };
    let Some(kind) = kind else {
        return api_error("Not found", 404);
    };
    match (kind.as_str(), body.kind.as_str()) {
        ("episode", _) => {
            return api_error(
                "Cannot match individual episodes. Match the parent series instead.",
                400,
            );
        }
        ("movie", t) if t != "movie" => {
            return api_error("A movie cannot be matched as a TV show.", 400);
        }
        ("series", t) if t != "tv" => {
            return api_error("A TV series cannot be matched as a movie.", 400);
        }
        _ => {}
    }
    let full = match tmdb::detail(&body.kind, tmdb_id, language_for(Some(id)).as_deref()).await {
        Ok(f) => f,
        Err(e) => return tmdb_error(e),
    };
    let title = tmdb::title_of(&full);
    let matched_id = full["id"].as_i64().unwrap_or(tmdb_id);
    {
        let conn = db::conn();
        db::exec(
            &conn,
            "UPDATE items SET match_status = 'matched', tmdb_type = ?, tmdb_id = ?, score = 1, matched_by = 'manual', locked = 1, reason = 'manual match',
               year = COALESCE(?, year), name = CASE WHEN kind IN ('movie','series') THEN ? ELSE name END,
               sort_title = CASE WHEN kind IN ('movie','series') THEN ? ELSE sort_title END, refreshed_at = ? WHERE id = ?",
            rusqlite::params![body.kind, matched_id, tmdb::year_of(&full), title, parse::normalize_title(&title), logger::now_iso(), id],
        );
        db::exec(
            &conn,
            "DELETE FROM match_candidates WHERE item_id = ?",
            [id],
        );
    }
    logger::write(
        "info",
        "matcher",
        "manual match applied",
        Some(json!({ "itemId": id, "tmdbId": matched_id, "type": body.kind })),
    );
    match hydrate::item(id, &body.kind, matched_id).await {
        Ok(()) => ok(json!({ "ok": true })),
        Err(e) => tmdb_error(e),
    }
}

async fn refresh(ctx: Ctx, Path(id): Path<i64>) -> Response {
    if !ctx.is_admin() {
        return admin_required();
    }
    let row = {
        let conn = db::conn();
        db::one(&conn, "SELECT * FROM items WHERE id = ?", [id])
    };
    let Some(row) = row else {
        return api_error("Not found", 404);
    };
    let Some(tmdb_id) = row.i64("tmdb_id") else {
        return api_error("Item is not matched yet", 400);
    };
    match hydrate::item(id, &row.str("tmdb_type").unwrap_or_default(), tmdb_id).await {
        Ok(()) => ok(json!({ "ok": true })),
        Err(e) => tmdb_error(e),
    }
}

#[derive(Deserialize)]
struct TestName {
    name: String,
    #[serde(rename = "type")]
    kind: String,
}

async fn test_name(Json(body): Json<TestName>) -> Response {
    let p = parse::parse_path(
        std::path::Path::new(&body.name),
        &body.kind,
        &["/".to_string()],
    );
    ok(json!({ "parsed": {
        "title": p.title, "year": p.year, "season": p.season, "episode": p.episode,
        "episodeEnd": p.episode_end, "explicitId": p.explicit_id, "isSpecial": p.is_special,
    } }))
}

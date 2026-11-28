//! Shared ordered collections and read-only groups from TMDB metadata.

use axum::extract::{Path, Query};
use axum::response::Response;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::access;
use crate::accounts::User;
use crate::db::{self, Row, RowExt};
use crate::http::{Ctx, api_error, ok};

use super::catalog::attach_art;

pub fn routes() -> Router {
    Router::new()
        .route("/api/collections", get(list).post(create))
        .route("/api/collections/{id}", get(detail).delete(remove))
        .route("/api/collections/{id}/items", post(add))
        .route("/api/collections/{id}/items/{item_id}", delete(remove_item))
}

struct Collection {
    id: i64,
    name: String,
    description: Option<String>,
    members: Vec<Row>,
}

impl Collection {
    fn load(conn: &Connection, user: &User, id: i64) -> Option<Self> {
        if id == 0 {
            return None;
        }
        let (name, description, mut members) = if id < 0 {
            let mut members = db::all(
                conn,
                "SELECT i.*, m.collection_name FROM items i
                 JOIN item_metadata m ON m.item_id=i.id
                 WHERE m.collection_id=? AND i.kind='movie'
                 ORDER BY COALESCE(m.popularity,0) DESC, i.year, i.sort_title",
                [id.checked_neg()?],
            );
            members.retain(|row| access::can_access_item(conn, Some(user), row.id()));
            if members.is_empty() {
                return None;
            }
            let name = members
                .iter()
                .filter_map(|row| row.str("collection_name"))
                .max();
            (name, None, members)
        } else {
            let row = db::one(conn, "SELECT * FROM collections WHERE id=?", [id])?;
            let members = db::all(
                conn,
                "SELECT i.* FROM collection_items ci JOIN items i ON i.id=ci.item_id
                 WHERE ci.collection_id=? ORDER BY ci.position, ci.added_at",
                [id],
            );
            (row.str("name"), row.str("description"), members)
        };
        if id > 0 {
            members.retain(|row| access::can_access_item(conn, Some(user), row.id()));
        }
        Some(Self {
            id,
            name: name.unwrap_or_else(|| "Collection".into()),
            description,
            members,
        })
    }

    fn summary(&self, conn: &Connection, item_id: Option<i64>) -> Value {
        let poster = self.members.iter().find_map(|row| {
            db::one(
                conn,
                "SELECT id FROM artwork WHERE item_id=? AND kind='poster' ORDER BY id LIMIT 1",
                [row.id()],
            )
            .map(|art| format!("/api/images/{}?w=500", art.id()))
        });
        let mut summary = json!({
            "id": self.id, "name": self.name, "description": self.description,
            "count": self.members.len(), "poster": poster,
            "source": if self.id < 0 { "tmdb" } else { "custom" },
        });
        if let Some(item_id) = item_id {
            summary["contains"] = json!(self.members.iter().any(|row| row.id() == item_id));
        }
        summary
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListQuery {
    item_id: Option<i64>,
}

async fn list(ctx: Ctx, Query(query): Query<ListQuery>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    let conn = db::conn();
    let smart_ids = if query.item_id.is_none() {
        db::all(&conn, "SELECT -m.collection_id AS id FROM item_metadata m
            JOIN items i ON i.id=m.item_id AND i.kind='movie'
            WHERE m.collection_id>0 GROUP BY m.collection_id ORDER BY MIN(m.collection_name) COLLATE NOCASE", [])
    } else {
        Vec::new()
    };
    let custom_ids = db::all(
        &conn,
        "SELECT id FROM collections ORDER BY updated_at DESC, id DESC",
        [],
    );
    let collections: Vec<_> = smart_ids
        .into_iter()
        .chain(custom_ids)
        .filter_map(|row| Collection::load(&conn, &user, row.id()))
        .map(|entry| entry.summary(&conn, query.item_id))
        .collect();
    ok(json!({ "collections": collections }))
}

async fn detail(ctx: Ctx, Path(id): Path<i64>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    if id == 0 {
        return api_error("Invalid collection id.", 400);
    }
    let conn = db::conn();
    let Some(entry) = Collection::load(&conn, &user, id) else {
        return api_error("Collection not found.", 404);
    };
    let collection = entry.summary(&conn, None);
    let items = attach_art(&conn, entry.members, Some(&user));
    ok(json!({ "collection": collection, "items": items }))
}

#[derive(Deserialize)]
struct CreateBody {
    name: String,
    description: Option<String>,
}

async fn create(ctx: Ctx, Json(body): Json<CreateBody>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    if body.name.chars().count() > 120
        || body
            .description
            .as_ref()
            .is_some_and(|text| text.chars().count() > 500)
    {
        return api_error("Invalid request.", 422);
    }
    let name = body.name.trim();
    let description = body
        .description
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty());
    if name.is_empty() {
        return api_error("Enter a collection name.", 400);
    }
    let conn = db::conn();
    if !db::exec(
        &conn,
        "INSERT INTO collections (name,description,created_by) VALUES (?,?,?)",
        (name, description, user.id),
    ) {
        return api_error("Could not create the collection.", 500);
    }
    let entry = Collection {
        id: conn.last_insert_rowid(),
        name: name.into(),
        description: description.map(String::from),
        members: Vec::new(),
    };
    ok(json!({ "collection": entry.summary(&conn, None) }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AddBody {
    item_id: i64,
}

async fn add(ctx: Ctx, Path(id): Path<i64>, Json(body): Json<AddBody>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    let mut conn = db::conn();
    if db::one(&conn, "SELECT id FROM collections WHERE id=?", [id]).is_none() {
        return api_error("Collection not found.", 404);
    }
    if !access::can_access_item(&conn, Some(&user), body.item_id)
        || db::one(&conn, "SELECT id FROM items WHERE id=?", [body.item_id]).is_none()
    {
        return api_error("Title not found.", 404);
    }
    let result = (|| -> rusqlite::Result<()> {
        let tx = conn.transaction()?;
        tx.execute("INSERT OR IGNORE INTO collection_items (collection_id,item_id,position)
            VALUES (?1,?2,(SELECT COALESCE(MAX(position),-1)+1 FROM collection_items WHERE collection_id=?1))",
            (id, body.item_id))?;
        tx.execute(
            "UPDATE collections SET updated_at=datetime('now') WHERE id=?",
            [id],
        )?;
        tx.commit()
    })();
    if result.is_err() {
        return api_error("Could not update the collection.", 500);
    }
    ok(json!({ "ok": true }))
}

async fn remove_item(ctx: Ctx, Path((id, item)): Path<(i64, i64)>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    let mut conn = db::conn();
    if !access::can_access_item(&conn, Some(&user), item) {
        return api_error("Title not found.", 404);
    }
    let result = (|| -> rusqlite::Result<()> {
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM collection_items WHERE collection_id=? AND item_id=?",
            (id, item),
        )?;
        tx.execute(
            "UPDATE collections SET updated_at=datetime('now') WHERE id=?",
            [id],
        )?;
        tx.commit()
    })();
    if result.is_err() {
        return api_error("Could not update the collection.", 500);
    }
    ok(json!({ "ok": true }))
}

async fn remove(ctx: Ctx, Path(id): Path<i64>) -> Response {
    if ctx.user().is_none() {
        return api_error("Sign in required.", 401);
    }
    if !db::exec(&db::conn(), "DELETE FROM collections WHERE id=?", [id]) {
        return api_error("Could not delete the collection.", 500);
    }
    ok(json!({ "ok": true }))
}

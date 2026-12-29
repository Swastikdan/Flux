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
    let created_id: i64 = match conn.query_row(
        "INSERT INTO collections (name,description,created_by) VALUES (?,?,?) RETURNING id",
        (name, description, user.id),
        |row| row.get(0),
    ) {
        Ok(id) => id,
        Err(e) => {
            crate::log_error!("db", format!("collection create failed: {e}"), json!({}));
            return api_error("Could not create the collection.", 500);
        }
    };
    let entry = Collection {
        id: created_id,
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

#[derive(Debug, PartialEq, Eq)]
enum ManageError {
    ReadOnly,
    NotFound,
    Forbidden,
}

fn check_manage(conn: &Connection, user: &User, id: i64) -> rusqlite::Result<Result<(), ManageError>> {
    if id < 0 {
        return Ok(Err(ManageError::ReadOnly));
    }
    if id == 0 {
        return Ok(Err(ManageError::NotFound));
    }
    use rusqlite::OptionalExtension;
    let owner: Option<Option<i64>> = conn
        .query_row("SELECT created_by FROM collections WHERE id=?", [id], |row| {
            row.get(0)
        })
        .optional()?;
    let Some(created_by) = owner else {
        return Ok(Err(ManageError::NotFound));
    };
    if user.role == "admin" || created_by == Some(user.id) {
        Ok(Ok(()))
    } else {
        Ok(Err(ManageError::Forbidden))
    }
}

fn manage_error_response(err: ManageError) -> Response {
    match err {
        ManageError::ReadOnly => api_error("Generated collections are read-only.", 403),
        ManageError::NotFound => api_error("Collection not found.", 404),
        ManageError::Forbidden => api_error("Only the collection owner or an admin can edit it.", 403),
    }
}

async fn add(ctx: Ctx, Path(id): Path<i64>, Json(body): Json<AddBody>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    let mut conn = db::conn();
    let result = (|| -> rusqlite::Result<Result<(), Response>> {
        let tx = conn.transaction()?;
        if let Err(err) = check_manage(&tx, &user, id)? {
            return Ok(Err(manage_error_response(err)));
        }
        if !access::can_access_item(&tx, Some(&user), body.item_id)
            || db::one(&tx, "SELECT id FROM items WHERE id=?", [body.item_id]).is_none()
        {
            return Ok(Err(api_error("Title not found.", 404)));
        }
        tx.execute("INSERT OR IGNORE INTO collection_items (collection_id,item_id,position)
            VALUES (?1,?2,(SELECT COALESCE(MAX(position),-1)+1 FROM collection_items WHERE collection_id=?1))",
            (id, body.item_id))?;
        tx.execute(
            "UPDATE collections SET updated_at=datetime('now') WHERE id=?",
            [id],
        )?;
        tx.commit()?;
        Ok(Ok(()))
    })();
    match result {
        Ok(Ok(())) => ok(json!({ "ok": true })),
        Ok(Err(resp)) => resp,
        Err(e) => {
            crate::log_error!("db", format!("collection add failed: {e}"), json!({ "collectionId": id }));
            api_error("Could not update the collection.", 500)
        }
    }
}

async fn remove_item(ctx: Ctx, Path((id, item)): Path<(i64, i64)>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    let mut conn = db::conn();
    let result = (|| -> rusqlite::Result<Result<(), Response>> {
        let tx = conn.transaction()?;
        if let Err(err) = check_manage(&tx, &user, id)? {
            return Ok(Err(manage_error_response(err)));
        }
        if !access::can_access_item(&tx, Some(&user), item) {
            return Ok(Err(api_error("Title not found.", 404)));
        }
        tx.execute(
            "DELETE FROM collection_items WHERE collection_id=? AND item_id=?",
            (id, item),
        )?;
        tx.execute(
            "UPDATE collections SET updated_at=datetime('now') WHERE id=?",
            [id],
        )?;
        tx.commit()?;
        Ok(Ok(()))
    })();
    match result {
        Ok(Ok(())) => ok(json!({ "ok": true })),
        Ok(Err(resp)) => resp,
        Err(e) => {
            crate::log_error!("db", format!("collection remove item failed: {e}"), json!({ "collectionId": id }));
            api_error("Could not update the collection.", 500)
        }
    }
}

async fn remove(ctx: Ctx, Path(id): Path<i64>) -> Response {
    let Some(user) = ctx.user() else {
        return api_error("Sign in required.", 401);
    };
    let mut conn = db::conn();
    let result = (|| -> rusqlite::Result<Result<(), Response>> {
        let tx = conn.transaction()?;
        if let Err(err) = check_manage(&tx, &user, id)? {
            return Ok(Err(manage_error_response(err)));
        }
        tx.execute("DELETE FROM collections WHERE id=?", [id])?;
        tx.commit()?;
        Ok(Ok(()))
    })();
    match result {
        Ok(Ok(())) => ok(json!({ "ok": true })),
        Ok(Err(resp)) => resp,
        Err(e) => {
            crate::log_error!("db", format!("collection delete failed: {e}"), json!({ "collectionId": id }));
            api_error("Could not delete the collection.", 500)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_user(id: i64, role: &str) -> User {
        User {
            id,
            username: format!("u{id}"),
            role: role.into(),
            disabled: false,
            max_age: None,
            block_unrated: false,
            avatar: None,
        }
    }

    #[test]
    fn check_manage_enforces_owner_admin_and_readonly_rules() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute(
            "CREATE TABLE collections (id INTEGER PRIMARY KEY, created_by INTEGER)",
            [],
        )
        .unwrap();
        conn.execute("INSERT INTO collections VALUES (1, 10)", [])
            .unwrap();
        conn.execute("INSERT INTO collections VALUES (2, NULL)", [])
            .unwrap();

        let owner = test_user(10, "user");
        let other = test_user(20, "user");
        let admin = test_user(1, "admin");

        assert_eq!(check_manage(&conn, &owner, 1).unwrap(), Ok(()));
        assert_eq!(
            check_manage(&conn, &other, 1).unwrap(),
            Err(ManageError::Forbidden)
        );
        assert_eq!(check_manage(&conn, &admin, 1).unwrap(), Ok(()));

        // Ownerless collections are admin-only.
        assert_eq!(
            check_manage(&conn, &owner, 2).unwrap(),
            Err(ManageError::Forbidden)
        );
        assert_eq!(check_manage(&conn, &admin, 2).unwrap(), Ok(()));

        // Generated TMDB collections are always read-only, even for admins.
        assert_eq!(
            check_manage(&conn, &owner, -5).unwrap(),
            Err(ManageError::ReadOnly)
        );
        assert_eq!(
            check_manage(&conn, &admin, -5).unwrap(),
            Err(ManageError::ReadOnly)
        );

        assert_eq!(
            check_manage(&conn, &admin, 0).unwrap(),
            Err(ManageError::NotFound)
        );
        assert_eq!(
            check_manage(&conn, &admin, 99).unwrap(),
            Err(ManageError::NotFound)
        );
    }
}

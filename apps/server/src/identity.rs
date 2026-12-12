//! Stable opaque identity for this installation.

use crate::db::{self, RowExt};

pub fn server_id() -> String {
    let conn = db::conn();
    if let Some(id) = db::one(
        &conn,
        "SELECT server_id FROM server_identity WHERE id = 1",
        [],
    )
    .and_then(|r| r.str("server_id"))
    {
        return id;
    }
    db::exec(
        &conn,
        "INSERT OR IGNORE INTO server_identity (id, server_id) VALUES (1, ?)",
        [uuid::Uuid::new_v4().to_string()],
    );
    db::one(
        &conn,
        "SELECT server_id FROM server_identity WHERE id = 1",
        [],
    )
    .and_then(|r| r.str("server_id"))
    .unwrap_or_default()
}

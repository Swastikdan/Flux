//! User accounts. Password hashes are argon2id PHC strings, the same format
//! Bun.password wrote, so existing accounts keep working.

use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString, rand_core::OsRng};
use argon2::{Algorithm, Argon2, Params, Version};
use once_cell::sync::Lazy;
use regex::Regex;
use serde::Serialize;
use serde_json::{Value, json};

use crate::db::{self, Row, RowExt};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: i64,
    pub username: String,
    pub role: String,
    pub disabled: bool,
    pub max_age: Option<i64>,
    pub block_unrated: bool,
    pub avatar: Option<String>,
}

pub fn view(row: &Row) -> User {
    User {
        id: row.id(),
        username: row.str("username").unwrap_or_default(),
        role: row.str("role").unwrap_or_else(|| "user".into()),
        disabled: row.truthy("disabled"),
        max_age: row.i64("max_age"),
        block_unrated: row.truthy("block_unrated"),
        avatar: row.str("avatar"),
    }
}

pub fn get(id: i64) -> Option<User> {
    let conn = db::conn();
    db::one(&conn, "SELECT * FROM users WHERE id=?", [id]).map(|r| view(&r))
}

pub fn has_owner() -> bool {
    let conn = db::conn();
    db::one(&conn, "SELECT id FROM users LIMIT 1", []).is_some()
}

pub fn setup_state() -> Value {
    let conn = db::conn();
    let owner = db::one(&conn, "SELECT id FROM users LIMIT 1", []).is_some();
    let row = db::one(&conn, "SELECT * FROM server_setup WHERE id=1", []).unwrap_or_default();
    json!({
        "ownerCreated": owner,
        "setupComplete": row.str("completed_at").is_some(),
        "step": row.i64("step").unwrap_or(0),
    })
}

pub fn list() -> Vec<User> {
    let conn = db::conn();
    db::all(&conn, "SELECT * FROM users ORDER BY id", []).iter().map(view).collect()
}

static USERNAME: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{2,39}$").unwrap());

pub fn validate(username: &str, password: &str) -> Option<&'static str> {
    if !USERNAME.is_match(username) {
        return Some("Use 3–40 letters, numbers, dots, underscores or hyphens for the username.");
    }
    let len = password.chars().count();
    if !(12..=128).contains(&len) {
        return Some("Use a password between 12 and 128 characters.");
    }
    None
}

fn hasher() -> Argon2<'static> {
    Argon2::new(Algorithm::Argon2id, Version::V0x13, Params::new(65536, 3, 1, None).expect("argon2 params"))
}

pub fn hash_password(password: &str) -> String {
    let salt = SaltString::generate(&mut OsRng);
    hasher().hash_password(password.as_bytes(), &salt).map(|h| h.to_string()).unwrap_or_default()
}

fn verify(password: &str, hash: &str) -> bool {
    PasswordHash::new(hash)
        .map(|parsed| Argon2::default().verify_password(password.as_bytes(), &parsed).is_ok())
        .unwrap_or(false)
}

static DUMMY: Lazy<String> = Lazy::new(|| hash_password(&uuid::Uuid::new_v4().to_string()));

/// Create a user. `first` also claims the owner slot atomically.
pub fn create(username: &str, password: &str, role: &str, first: bool) -> anyhow::Result<User> {
    let hash = hash_password(password);
    let mut conn = db::conn();
    let tx = conn.transaction()?;
    if first && tx.query_row("SELECT COUNT(*) FROM users", [], |r| r.get::<_, i64>(0))? > 0 {
        anyhow::bail!("The server already has an owner.");
    }
    tx.execute("INSERT INTO users(username,password_hash,role) VALUES(?,?,?)", (username, &hash, role))?;
    let id = tx.last_insert_rowid();
    if first {
        tx.execute(
            "INSERT OR IGNORE INTO watch_state(user_id,item_id,position_seconds,duration_seconds,played,updated_at) SELECT ?,item_id,position_seconds,duration_seconds,played,updated_at FROM legacy_watch_state",
            [id],
        )?;
        tx.execute("UPDATE server_setup SET step=1 WHERE id=1", [])?;
    }
    tx.commit()?;
    drop(conn);
    get(id).ok_or_else(|| anyhow::anyhow!("user vanished"))
}

/// Verify credentials with equal cost for unknown usernames.
pub fn login(username: &str, password: &str) -> Option<User> {
    let row = {
        let conn = db::conn();
        db::one(&conn, "SELECT * FROM users WHERE username=?", [username])
    };
    let hash = row.as_ref().and_then(|r| r.str("password_hash"));
    let valid = verify(password, hash.as_deref().unwrap_or(&DUMMY));
    match row {
        Some(r) if valid && !r.truthy("disabled") => Some(view(&r)),
        _ => None,
    }
}

pub fn revoke_sessions(conn: &rusqlite::Connection, id: i64) {
    db::exec(conn, "UPDATE auth_devices SET revoked=1 WHERE user_id=?", [id]);
    db::exec(conn, "UPDATE auth_pairing SET used=1 WHERE user_id=?", [id]);
}

/// One-shot development owner (`--dev-admin`), never on LAN.
pub fn ensure_dev_admin() -> anyhow::Result<&'static str> {
    {
        let conn = db::conn();
        if db::one(&conn, "SELECT id FROM dev_bootstrap WHERE id=1", []).is_some() {
            return Ok("already-applied");
        }
        if db::one(&conn, "SELECT id FROM users WHERE username='admin' LIMIT 1", []).is_some() {
            return Ok("username-taken");
        }
    }
    let first = !has_owner();
    let hash = hash_password("admin");
    let conn = db::conn();
    conn.execute("INSERT INTO users(username,password_hash,role) VALUES('admin',?,'admin')", [&hash])?;
    let id = conn.last_insert_rowid();
    if first {
        conn.execute("UPDATE server_setup SET step=1 WHERE id=1", [])?;
    }
    conn.execute("INSERT INTO dev_bootstrap(id, user_id) VALUES(1, ?)", [id])?;
    conn.execute("UPDATE server_setup SET step=4, completed_at=COALESCE(completed_at, datetime('now')) WHERE id=1", [])?;
    Ok("created")
}

/// The account the dev login link signs in as: the bootstrapped dev admin
/// while active, else the first active administrator. Also completes setup so
/// the link always lands in the library instead of onboarding.
pub fn dev_login_user() -> Option<User> {
    let conn = db::conn();
    let row = db::one(
        &conn,
        "SELECT u.* FROM dev_bootstrap d JOIN users u ON u.id = d.user_id WHERE d.id = 1 AND u.disabled = 0",
        [],
    )
    .or_else(|| db::one(&conn, "SELECT * FROM users WHERE role='admin' AND disabled=0 ORDER BY id LIMIT 1", []))?;
    db::exec(&conn, "UPDATE server_setup SET step=4, completed_at=COALESCE(completed_at, datetime('now')) WHERE id=1", []);
    Some(view(&row))
}

pub fn dev_admin_uses_default_password() -> bool {
    let hash = {
        let conn = db::conn();
        db::one(&conn, "SELECT password_hash FROM users JOIN dev_bootstrap ON users.id = dev_bootstrap.user_id WHERE dev_bootstrap.id = 1 AND users.role = 'admin'", [])
            .and_then(|row| row.str("password_hash"))
    };
    hash.is_some_and(|hash| verify("admin", &hash))
}

//! SQLite access: one WAL-mode connection behind a mutex, numbered SQL
//! migrations embedded in the binary, and `Row` maps that mirror the loosely
//! typed rows the Bun server used.

use std::fs;
use std::path::PathBuf;

use include_dir::{Dir, include_dir};
use once_cell::sync::OnceCell;
use parking_lot::{Mutex, MutexGuard};
use rusqlite::types::ValueRef;
use rusqlite::{Connection, Params, Statement};
use serde_json::{Map, Value};

use crate::paths;

static MIGRATIONS: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/migrations");
static DB: OnceCell<Mutex<Connection>> = OnceCell::new();

pub type Row = Map<String, Value>;

pub fn file() -> PathBuf {
    paths::data_dir().join("library.sqlite")
}

pub fn open() -> anyhow::Result<()> {
    fs::create_dir_all(paths::data_dir())?;
    let conn = Connection::open(file())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(file(), fs::Permissions::from_mode(0o600));
    }
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA foreign_keys = ON;
         PRAGMA synchronous = NORMAL;
         PRAGMA cache_size = -16384;
         PRAGMA mmap_size = 268435456;
         PRAGMA temp_store = MEMORY;
         PRAGMA busy_timeout = 5000;",
    )?;
    // 16 MiB of private page cache: reads beyond it come from the shared,
    // reclaimable mmap/OS cache, so a large library no longer pins 64 MiB of
    // heap.
    conn.set_prepared_statement_cache_capacity(512);
    // Long-lived connection: let SQLite refresh planner stats when useful.
    let _ = conn.execute_batch("PRAGMA optimize = 0x10002;");
    DB.set(Mutex::new(conn)).map_err(|_| anyhow::anyhow!("database already open"))?;
    Ok(())
}

/// Lock the shared connection.
pub fn conn() -> MutexGuard<'static, Connection> {
    DB.get().expect("database not open").lock()
}

/// Apply pending migrations in filename order, each in its own transaction,
/// snapshotting an existing database first.
pub fn migrate() -> anyhow::Result<()> {
    let mut conn = conn();
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           file TEXT NOT NULL UNIQUE,
           applied TEXT NOT NULL DEFAULT (datetime('now')))",
    )?;
    let applied: Vec<String> = conn
        .prepare("SELECT file FROM schema_migrations")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let mut files: Vec<_> = MIGRATIONS
        .files()
        .filter(|f| f.path().extension().is_some_and(|e| e == "sql"))
        .collect();
    files.sort_by_key(|f| f.path().to_path_buf());
    let pending: Vec<_> = files
        .into_iter()
        .filter(|f| !applied.iter().any(|a| a == &f.path().to_string_lossy()))
        .collect();
    if !pending.is_empty() && !applied.is_empty() {
        backup(&conn, &pending.last().unwrap().path().to_string_lossy());
    }
    for file in pending {
        let name = file.path().to_string_lossy().to_string();
        let sql = file.contents_utf8().unwrap_or_default();
        // `journal_mode` cannot change inside a transaction; the connection
        // already runs in WAL, so drop those lines from the migration body.
        let body: String = sql
            .lines()
            .filter(|l| !l.trim_start().to_ascii_uppercase().starts_with("PRAGMA JOURNAL_MODE"))
            .collect::<Vec<_>>()
            .join("\n");
        let tx = conn.transaction()?;
        tx.execute_batch(&body).map_err(|e| anyhow::anyhow!("migration {name}: {e}"))?;
        tx.execute("INSERT OR IGNORE INTO schema_migrations (file) VALUES (?)", [&name])?;
        tx.commit()?;
    }
    Ok(())
}

fn backup(conn: &Connection, label: &str) {
    if std::env::var("NODE_ENV").as_deref() == Ok("test") || std::env::var("FLUX_SKIP_DB_BACKUP").as_deref() == Ok("1") {
        return;
    }
    let dir = paths::data_dir().join("backups");
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let stamp = crate::logger::now_iso().replace([':', '.'], "-");
    let target = dir.join(format!("library-before-{stamp}-{}.sqlite", label.trim_end_matches(".sql")));
    if let Err(e) = conn.execute("VACUUM INTO ?", [target.to_string_lossy()]) {
        eprintln!("[Flux] Could not snapshot the database before migrations: {e}");
        return;
    }
    let mut snaps: Vec<_> = fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("library-before-"))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    snaps.sort_by_key(|entry| std::cmp::Reverse(entry.0));
    for (_, old) in snaps.into_iter().skip(2) {
        let _ = fs::remove_file(old);
    }
}

fn value(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => Value::from(i),
        ValueRef::Real(f) => serde_json::Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => Value::String(String::from_utf8_lossy(b).into_owned()),
    }
}

fn map_rows<P: Params>(stmt: &mut Statement<'_>, params: P) -> rusqlite::Result<Vec<Row>> {
    let names: Vec<String> = stmt.column_names().map(String::from).collect();
    let mut rows = stmt.query(params)?;
    let mut out = Vec::new();
    while let Some(r) = rows.next()? {
        let mut m = Map::with_capacity(names.len());
        for (i, n) in names.iter().enumerate() {
            m.insert(n.clone(), value(r.get_ref(i)?));
        }
        out.push(m);
    }
    Ok(out)
}

/// All rows as JSON maps.
pub fn all<P: Params>(conn: &Connection, sql: &str, params: P) -> Vec<Row> {
    match conn.prepare_cached(sql).and_then(|mut s| map_rows(&mut s, params)) {
        Ok(rows) => rows,
        Err(e) => {
            crate::log_error!("db", format!("query failed: {e}"), serde_json::json!({ "sql": sql }));
            Vec::new()
        }
    }
}

/// First row, if any.
pub fn one<P: Params>(conn: &Connection, sql: &str, params: P) -> Option<Row> {
    all(conn, sql, params).into_iter().next()
}

/// Execute a write; errors are logged and returned as `false`.
pub fn exec<P: Params>(conn: &Connection, sql: &str, params: P) -> bool {
    match conn.prepare_cached(sql).and_then(|mut s| s.execute(params)) {
        Ok(_) => true,
        Err(e) => {
            crate::log_error!("db", format!("write failed: {e}"), serde_json::json!({ "sql": sql }));
            false
        }
    }
}

// --- row accessors ------------------------------------------------------------

pub trait RowExt {
    fn i64(&self, key: &str) -> Option<i64>;
    fn f64(&self, key: &str) -> Option<f64>;
    fn str(&self, key: &str) -> Option<String>;
    fn id(&self) -> i64 {
        self.i64("id").unwrap_or(0)
    }
    fn truthy(&self, key: &str) -> bool {
        self.i64(key).unwrap_or(0) != 0
    }
}

impl RowExt for Row {
    fn i64(&self, key: &str) -> Option<i64> {
        match self.get(key)? {
            Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)),
            Value::String(s) => s.parse().ok(),
            _ => None,
        }
    }
    fn f64(&self, key: &str) -> Option<f64> {
        match self.get(key)? {
            Value::Number(n) => n.as_f64(),
            Value::String(s) => s.parse().ok(),
            _ => None,
        }
    }
    fn str(&self, key: &str) -> Option<String> {
        match self.get(key)? {
            Value::Null => None,
            Value::String(s) => Some(s.clone()),
            other => Some(other.to_string()),
        }
    }
}

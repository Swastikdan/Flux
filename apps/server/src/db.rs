//! SQLite access: one WAL-mode connection behind a mutex, numbered SQL
//! migrations embedded in the binary, and `Row` maps that mirror the loosely
//! typed rows the Bun server used.
//!
//! Every write goes through [`conn`], so it also counts changes per
//! [`Area`]. Caches keep the [`Versions`] they were built from and are stale
//! as soon as one of those moves.

use std::collections::HashMap;
use std::fs;
use std::ops::{Deref, DerefMut};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

use include_dir::{Dir, include_dir};
use once_cell::sync::{Lazy, OnceCell};
use parking_lot::{Mutex, MutexGuard};
use rusqlite::hooks::Action;
use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags, Params, Statement};
use serde_json::{Map, Value};

use crate::paths;

const MAX_READ_CONNS: usize = 6;

/// What a write touched, as far as caches care.
#[derive(Clone, Copy)]
pub enum Area {
    /// Device tokens.
    Devices,
    /// Users and their access rules.
    Accounts,
    /// Watch state, flags and collections.
    Activity,
    /// Titles, files, artwork and every table not named elsewhere.
    Library,
}

const AREAS: usize = 4;

/// Change counters at one moment, indexed by [`Area`].
pub type Versions = [u64; AREAS];

static VERSIONS: [AtomicU64; AREAS] = [const { AtomicU64::new(0) }; AREAS];
/// Rows the update hook has seen, and the areas they belong to. Only touched
/// while the writer is locked.
static HOOKED: AtomicU64 = AtomicU64::new(0);
static TOUCHED: AtomicU64 = AtomicU64::new(0);

/// `None` for bookkeeping no cached response or decision reads.
fn area(table: &str) -> Option<Area> {
    Some(match table {
        "auth_devices" => Area::Devices,
        "users" | "access_rules" => Area::Accounts,
        "watch_state" | "user_item_flags" | "collections" | "collection_items" => Area::Activity,
        "playback_sessions"
        | "auth_pairing"
        | "tmdb_cache"
        | "scans"
        | "local_artwork"
        | "user_skip_behavior"
        | "skip_segments"
        | "skip_segment_lookups"
        | "pebbly_sync_state"
        | "subtitle_cache"
        | "trickplay"
        | "media_audio_variants" => {
            return None;
        }
        _ => Area::Library,
    })
}

/// Read before running the queries a cache entry is built from.
pub fn versions() -> Versions {
    std::array::from_fn(|i| VERSIONS[i].load(Ordering::Acquire))
}

/// Activity written through [`conn_for`], counted per account so one person's
/// progress reports do not outdate what everyone else sees.
static OWN_ACTIVITY: Lazy<Mutex<HashMap<i64, u64>>> = Lazy::new(Default::default);

/// [`versions`] for something only `user_id` sees.
pub fn versions_for(user_id: i64) -> Versions {
    let own = OWN_ACTIVITY.lock().get(&user_id).copied().unwrap_or(0);
    let mut versions = versions();
    versions[Area::Activity as usize] += own;
    versions
}

/// Whether nothing in `areas` changed between two readings.
pub fn same(a: &Versions, b: &Versions, areas: &[Area]) -> bool {
    areas
        .iter()
        .all(|area| a[*area as usize] == b[*area as usize])
}

/// The locked write connection. Changes are published when it is released,
/// after any transaction on it has ended, so a reader that sees the new
/// version also sees the new rows.
pub struct WriteConn {
    guard: MutexGuard<'static, Connection>,
    changes: u64,
    hooked: u64,
    /// The only account whose activity is written, when known.
    owner: Option<i64>,
}

impl Deref for WriteConn {
    type Target = Connection;

    fn deref(&self) -> &Connection {
        &self.guard
    }
}

impl DerefMut for WriteConn {
    fn deref_mut(&mut self) -> &mut Connection {
        &mut self.guard
    }
}

impl Drop for WriteConn {
    fn drop(&mut self) {
        let mut touched = TOUCHED.swap(0, Ordering::Relaxed);
        // SQLite skips the hook for whole-table deletes, so treat any row it
        // did not report as a change to everything.
        let changed = self.guard.total_changes() - self.changes;
        if changed > HOOKED.load(Ordering::Relaxed) - self.hooked {
            touched = u64::MAX;
        }
        let activity = 1 << Area::Activity as u64;
        if let Some(owner) = self.owner
            && touched & activity != 0
            && touched != u64::MAX
        {
            touched &= !activity;
            *OWN_ACTIVITY.lock().entry(owner).or_default() += 1;
        }
        for (i, version) in VERSIONS.iter().enumerate() {
            if touched & (1 << i) != 0 {
                version.fetch_add(1, Ordering::Release);
            }
        }
    }
}

static MIGRATIONS: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/migrations");
static DB: OnceCell<Mutex<Connection>> = OnceCell::new();
static READ_POOL: OnceCell<Mutex<Vec<Connection>>> = OnceCell::new();

pub type Row = Map<String, Value>;

/// RAII handle to a pooled read-only WAL connection; returns to `READ_POOL` on drop.
pub struct ReadConn(Option<Connection>);

impl Deref for ReadConn {
    type Target = Connection;

    fn deref(&self) -> &Self::Target {
        self.0.as_ref().expect("read connection present")
    }
}

impl Drop for ReadConn {
    fn drop(&mut self) {
        if let (Some(conn), Some(pool)) = (self.0.take(), READ_POOL.get()) {
            let mut guard = pool.lock();
            if guard.len() < MAX_READ_CONNS {
                guard.push(conn);
            }
        }
    }
}

fn open_read_conn() -> rusqlite::Result<Connection> {
    let conn = Connection::open_with_flags(
        file(),
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.execute_batch(
        "PRAGMA query_only = ON;
         PRAGMA cache_size = -8192;
         PRAGMA mmap_size = 268435456;
         PRAGMA temp_store = MEMORY;
         PRAGMA busy_timeout = 5000;",
    )?;
    conn.set_prepared_statement_cache_capacity(256);
    Ok(conn)
}

pub fn file() -> PathBuf {
    paths::data_dir().join("library.sqlite")
}

pub fn open() -> anyhow::Result<()> {
    fs::create_dir_all(paths::data_dir())?;
    let mut conn = Connection::open(file())?;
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
    conn.set_prepared_statement_cache_capacity(512);
    let _ = conn.execute_batch("PRAGMA optimize = 0x10002;");
    conn.update_hook(Some(|_: Action, _: &str, table: &str, _: i64| {
        HOOKED.fetch_add(1, Ordering::Relaxed);
        if let Some(area) = area(table) {
            TOUCHED.fetch_or(1 << area as u64, Ordering::Relaxed);
        }
    }))?;
    DB.set(Mutex::new(conn))
        .map_err(|_| anyhow::anyhow!("database already open"))?;
    let _ = READ_POOL.set(Mutex::new(Vec::with_capacity(MAX_READ_CONNS)));
    Ok(())
}

pub fn is_open() -> bool {
    DB.get().is_some()
}

/// Lock the shared write connection.
pub fn conn() -> WriteConn {
    let guard = DB.get().expect("database not open").lock();
    WriteConn {
        changes: guard.total_changes(),
        hooked: HOOKED.load(Ordering::Relaxed),
        owner: None,
        guard,
    }
}

/// The hook only sees this process. Another one writing to the same database
/// file, such as a second server, outdates everything within a second.
pub fn watch_other_writers() {
    // Changes only when some other connection wrote.
    let version = || one(&conn(), "PRAGMA data_version", []).and_then(|r| r.i64("data_version"));
    let mut seen = version();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(std::time::Duration::from_secs(1));
            let found = version();
            if found.is_none() || seen != found {
                for version in &VERSIONS {
                    version.fetch_add(1, Ordering::Release);
                }
            }
            seen = found;
        }
    });
}

/// [`conn`] for writes to one account's own watch state and flags.
pub fn conn_for(user_id: i64) -> WriteConn {
    let mut conn = conn();
    conn.owner = Some(user_id);
    conn
}

/// Checkout a concurrent WAL read-only connection without contending on the writer mutex.
pub fn read() -> ReadConn {
    if let Some(pool) = READ_POOL.get() {
        if let Some(conn) = pool.lock().pop() {
            return ReadConn(Some(conn));
        }
    }
    ReadConn(Some(
        open_read_conn().expect("open read-only sqlite connection"),
    ))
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
            .filter(|l| {
                !l.trim_start()
                    .to_ascii_uppercase()
                    .starts_with("PRAGMA JOURNAL_MODE")
            })
            .collect::<Vec<_>>()
            .join("\n");
        let tx = conn.transaction()?;
        tx.execute_batch(&body)
            .map_err(|e| anyhow::anyhow!("migration {name}: {e}"))?;
        tx.execute(
            "INSERT OR IGNORE INTO schema_migrations (file) VALUES (?)",
            [&name],
        )?;
        tx.commit()?;
    }
    Ok(())
}

fn backup(conn: &Connection, label: &str) {
    if std::env::var("NODE_ENV").as_deref() == Ok("test")
        || std::env::var("FLUX_SKIP_DB_BACKUP").as_deref() == Ok("1")
    {
        return;
    }
    let dir = paths::data_dir().join("backups");
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let stamp = crate::logger::now_iso().replace([':', '.'], "-");
    let target = dir.join(format!(
        "library-before-{stamp}-{}.sqlite",
        label.trim_end_matches(".sql")
    ));
    if let Err(e) = conn.execute("VACUUM INTO ?", [target.to_string_lossy()]) {
        eprintln!("[Flux] Could not snapshot the database before migrations: {e}");
        return;
    }
    let mut snaps: Vec<_> = fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("library-before-")
        })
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
        ValueRef::Real(f) => serde_json::Number::from_f64(f)
            .map(Value::Number)
            .unwrap_or(Value::Null),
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
    match conn
        .prepare_cached(sql)
        .and_then(|mut s| map_rows(&mut s, params))
    {
        Ok(rows) => rows,
        Err(e) => {
            crate::log_error!(
                "db",
                format!("query failed: {e}"),
                serde_json::json!({ "sql": sql })
            );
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
            crate::log_error!(
                "db",
                format!("write failed: {e}"),
                serde_json::json!({ "sql": sql })
            );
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

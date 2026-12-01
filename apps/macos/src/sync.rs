//! Flux Sync for the Mac: watch progress and the watchlist, shared with the
//! other Flux apps through any backend that speaks the protocol in
//! `docs/SYNC.md` (the reference one signs in with Clerk).
//!
//! Off until the person signs in. Local edits land in a coalesced outbox in
//! the catalog database (`Catalog::queue_sync`); a background thread pushes
//! them and pulls everyone else's in one round trip, applies remote records
//! last-writer-wins, and parks records for titles this Mac does not have yet
//! until a later scan adds them. Records are keyed by what a title *is*
//! (`tmdb:movie:603`, `name:tv:some-show:s1e2`), the same keys
//! `packages/sync-client/src/keys.ts` produces, so every app agrees on them.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use parking_lot::Mutex;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::catalog::{progress_key, Catalog, Mark, TitleKey};
use crate::media::Progress;

const PROTOCOL: u64 = 1;
pub const CONFIG_SETTING: &str = "sync_config";
const STATE_SETTING: &str = "sync_state";
/// A build can pre-fill the server field, like the mobile app.
const DEFAULT_URL: Option<&str> = option_env!("FLUX_SYNC_URL");

/// The connected Flux Server's built-in sync endpoint, trusting its pinned
/// LAN certificate for sync requests too.
fn connected_server() -> Option<(String, crate::server_client::ServerSession)> {
    if cfg!(test) {
        return None;
    }
    let session = crate::server_client::ServerSession::load()?;
    if let Some(certificate) = session.trusted_certificate() {
        crate::server_trust::trust(certificate);
    }
    let url = normalize_url(&format!("{}/sync", session.address.trim_end_matches('/'))).ok()?;
    Some((url, session))
}

/// The hosted Flux Sync service this build was made for (`FLUX_SYNC_URL`).
pub fn hosted_url() -> Option<String> {
    DEFAULT_URL.map(str::trim).filter(|u| !u.is_empty()).and_then(|u| normalize_url(u).ok())
}

/// Server field default: the connected Flux Server, else the build's hosted service.
pub fn default_url() -> Option<String> {
    connected_server().map(|(url, _)| url).or_else(hosted_url)
}
const MAX_CHANGES: usize = 500;
const MAX_PAGES: usize = 20;
const MAX_DEFERRED: i64 = 5000;
/// Progress is saved every few seconds while playing; push it in batches.
const PUSH_DELAY: Duration = Duration::from_secs(5);
const PULL_INTERVAL: Duration = Duration::from_secs(5 * 60);
/// One bad response must not move the corrected clock by days.
const MAX_OFFSET_MS: i64 = 24 * 3600_000;

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

// MARK: Keys

/// `keys.ts` `slug`: NFKD with combining marks dropped, lowercased, `&` as
/// "and", every other run of non-alphanumerics a single dash. The accent fold
/// covers the Latin letters NFKD decomposes; other characters become dashes
/// on both sides alike.
pub fn slug(text: &str) -> String {
    let mut folded = String::with_capacity(text.len());
    for c in text.chars() {
        folded.extend(fold_accent(c).to_lowercase());
    }
    let folded = folded.replace('&', " and ");
    let mut out = String::new();
    let mut dash = false;
    for c in folded.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if dash && !out.is_empty() {
                out.push('-');
            }
            dash = false;
            out.push(c);
        } else {
            dash = true;
        }
    }
    out.truncate(120);
    out
}

fn fold_accent(c: char) -> char {
    match c {
        'à'..='å' | 'À'..='Å' | 'ā' | 'Ā' | 'ă' | 'Ă' | 'ą' | 'Ą' => 'a',
        'ç' | 'Ç' | 'ć' | 'Ć' | 'ĉ' | 'Ĉ' | 'ċ' | 'Ċ' | 'č' | 'Č' => 'c',
        'ď' | 'Ď' => 'd',
        'è'..='ë' | 'È'..='Ë' | 'ē' | 'Ē' | 'ĕ' | 'Ĕ' | 'ė' | 'Ė' | 'ę' | 'Ę' | 'ě' | 'Ě' => 'e',
        'ĝ' | 'Ĝ' | 'ğ' | 'Ğ' | 'ġ' | 'Ġ' | 'ģ' | 'Ģ' => 'g',
        'ĥ' | 'Ĥ' => 'h',
        'ì'..='ï' | 'Ì'..='Ï' | 'ĩ' | 'Ĩ' | 'ī' | 'Ī' | 'ĭ' | 'Ĭ' | 'į' | 'Į' | 'İ' => 'i',
        'ĵ' | 'Ĵ' => 'j',
        'ķ' | 'Ķ' => 'k',
        'ĺ' | 'Ĺ' | 'ļ' | 'Ļ' | 'ľ' | 'Ľ' => 'l',
        'ñ' | 'Ñ' | 'ń' | 'Ń' | 'ņ' | 'Ņ' | 'ň' | 'Ň' => 'n',
        'ò'..='ö' | 'Ò'..='Ö' | 'ō' | 'Ō' | 'ŏ' | 'Ŏ' | 'ő' | 'Ő' => 'o',
        'ŕ' | 'Ŕ' | 'ŗ' | 'Ŗ' | 'ř' | 'Ř' => 'r',
        'ś' | 'Ś' | 'ŝ' | 'Ŝ' | 'ş' | 'Ş' | 'š' | 'Š' => 's',
        'ţ' | 'Ţ' | 'ť' | 'Ť' => 't',
        'ù'..='ü' | 'Ù'..='Ü' | 'ũ' | 'Ũ' | 'ū' | 'Ū' | 'ŭ' | 'Ŭ' | 'ů' | 'Ů' | 'ű' | 'Ű' | 'ų' | 'Ų' => 'u',
        'ŵ' | 'Ŵ' => 'w',
        'ý' | 'ÿ' | 'Ý' | 'ŷ' | 'Ŷ' | 'Ÿ' => 'y',
        'ź' | 'Ź' | 'ż' | 'Ż' | 'ž' | 'Ž' => 'z',
        other => other,
    }
}

pub fn movie_key(tmdb: Option<i64>, name: &str, year: Option<u32>) -> Option<String> {
    if let Some(id) = tmdb.filter(|id| *id > 0) {
        return Some(format!("tmdb:movie:{id}"));
    }
    let name = slug(name);
    if name.is_empty() {
        return None;
    }
    Some(match year.filter(|y| *y > 0) {
        Some(year) => format!("name:movie:{name}:{year}"),
        None => format!("name:movie:{name}"),
    })
}

pub fn series_key(tmdb: Option<i64>, name: &str) -> Option<String> {
    if let Some(id) = tmdb.filter(|id| *id > 0) {
        return Some(format!("tmdb:tv:{id}"));
    }
    let name = slug(name);
    (!name.is_empty()).then(|| format!("name:tv:{name}"))
}

pub fn episode_key(series_tmdb: Option<i64>, series: &str, season: u32, episode: u32) -> Option<String> {
    if episode == 0 {
        return None;
    }
    series_key(series_tmdb, series).map(|series| format!("{series}:s{season}e{episode}"))
}

/// Primary key first, then the name-only key when the primary is a TMDB
/// one: a Mac with a TMDB match and a device without one still agree on a
/// title (`keys.ts` / `local-library/src/sync.ts` do the same).
fn key_set(primary: Option<String>, alias: Option<String>) -> Vec<String> {
    let mut keys: Vec<String> = primary.into_iter().collect();
    if let Some(alias) = alias.filter(|alias| !keys.contains(alias)) {
        keys.push(alias);
    }
    keys
}

/// Sync keys for this Mac's library, both ways: what to push a local edit
/// as, and which local files and titles a remote record lands on.
#[derive(Default)]
struct Index {
    /// Local file path → its progress keys.
    progress_keys: HashMap<String, Vec<String>>,
    paths: HashMap<String, Vec<PathBuf>>,
    /// Encoded title key → its title keys (watchlist, favorite, hidden, rating).
    title_keys: HashMap<String, Vec<String>>,
    titles: HashMap<String, Vec<TitleKey>>,
}

impl Index {
    fn build(catalog: &Catalog) -> Self {
        let items: Vec<_> = catalog.items().into_iter().filter(|item| !item.missing).collect();
        let tv = catalog.tv_library_ids_pub();
        let episode = |item: &crate::catalog::Item| tv.contains(&item.library_id) && item.season.is_some();
        let keys: HashSet<TitleKey> = items
            .iter()
            .map(|item| if episode(item) { TitleKey::Show(item.show_key()) } else { TitleKey::Movie(item.path.clone()) })
            .collect();
        let metas = catalog.matched_title_metadata(&keys);
        let tmdb = |key: &TitleKey, kind: &str| metas.get(key).filter(|meta| meta.kind == kind).map(|meta| meta.tmdb_id);
        let mut index = Index::default();
        for item in &items {
            let (title, progress, watch) = if episode(item) {
                let title = TitleKey::Show(item.show_key());
                let id = tmdb(&title, "tv");
                let (season, number) = (item.season.unwrap_or(0), item.episode.unwrap_or(0));
                let progress = key_set(episode_key(id, &item.title, season, number), episode_key(None, &item.title, season, number));
                let watch = key_set(series_key(id, &item.title), series_key(None, &item.title));
                (title, progress, watch)
            } else {
                let title = TitleKey::Movie(item.path.clone());
                let keys = key_set(movie_key(tmdb(&title, "movie"), &item.title, item.year), movie_key(None, &item.title, item.year));
                (title, keys.clone(), keys)
            };
            if !progress.is_empty() {
                for key in &progress {
                    index.paths.entry(key.clone()).or_default().push(item.path.clone());
                }
                index.progress_keys.insert(item.path.display().to_string(), progress);
            }
            if !watch.is_empty() {
                for key in &watch {
                    let titles = index.titles.entry(key.clone()).or_default();
                    if !titles.contains(&title) {
                        titles.push(title.clone());
                    }
                }
                index.title_keys.insert(title.encode(), watch);
            }
        }
        index
    }
}

// MARK: Protocol client

#[derive(Debug, Clone)]
pub struct SyncError {
    status: u16,
    message: String,
    retry_after: Option<u64>,
}

impl SyncError {
    fn new(status: u16, message: impl Into<String>) -> Self {
        Self { status, message: message.into(), retry_after: None }
    }
    fn unauthorized(&self) -> bool {
        matches!(self.status, 401 | 403)
    }
    fn transient(&self) -> bool {
        matches!(self.status, 0 | 408 | 425 | 429) || self.status >= 500
    }
}

impl std::fmt::Display for SyncError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

/// `client.ts` `normalizeBackendUrl`: HTTPS (plain HTTP only on loopback),
/// no credentials, query or fragment, no trailing slash.
pub fn normalize_url(input: &str) -> Result<String, String> {
    let raw = input.trim();
    if raw.is_empty() {
        return Err("Enter a sync server address.".into());
    }
    let invalid = || "That sync server address is not a valid URL.".to_string();
    let (scheme, rest) = match raw.split_once("://") {
        Some((scheme, rest)) if !scheme.is_empty() && scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c)) => {
            (scheme.to_ascii_lowercase(), rest)
        }
        _ => ("https".to_string(), raw),
    };
    let rest = rest.split(['?', '#']).next().unwrap_or_default();
    let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
    if authority.contains('@') {
        return Err("Do not put credentials in the sync server address.".into());
    }
    let authority = authority.to_ascii_lowercase();
    let host = if authority.starts_with('[') {
        authority.split(']').next().map(|h| format!("{h}]")).unwrap_or_default()
    } else {
        authority.split(':').next().unwrap_or_default().to_string()
    };
    if host.is_empty() || host.contains(char::is_whitespace) {
        return Err(invalid());
    }
    let loopback = host == "localhost"
        || host == "[::1]"
        || (host.starts_with("127.") && host.split('.').count() == 4 && host.split('.').all(|part| part.parse::<u8>().is_ok()));
    if scheme != "https" && !(scheme == "http" && loopback) {
        return Err("Sync servers must use HTTPS.".into());
    }
    Ok(format!("{scheme}://{authority}/{path}").trim_end_matches('/').to_string())
}

struct Client {
    url: String,
    token: Option<String>,
    device: Option<String>,
}

impl Client {
    fn call(&self, method: &str, path: &str, body: Option<Value>) -> Result<Value, SyncError> {
        // Web PKI, plus a Flux Server LAN certificate the user trusted by fingerprint.
        let agent = ureq::AgentBuilder::new().tls_config(crate::server_trust::client_config()).timeout(Duration::from_secs(20)).build();
        let mut request = agent
            .request(method, &format!("{}{path}", self.url))
            .set("Accept", "application/json")
            .set("Flux-Sync-Protocol", &PROTOCOL.to_string());
        if let Some(device) = &self.device {
            request = request.set("Flux-Device-Id", device);
        }
        if let Some(token) = &self.token {
            request = request.set("Authorization", &format!("Bearer {token}"));
        }
        let response = match body {
            Some(body) => request.send_json(body),
            None => request.call(),
        };
        match response {
            Ok(response) => response.into_json().map_err(|_| SyncError::new(0, "The sync server sent an invalid response.")),
            Err(ureq::Error::Status(status, response)) => {
                let retry_after = response.header("Retry-After").and_then(|value| value.trim().parse().ok());
                let message = response
                    .into_json::<Value>()
                    .ok()
                    .and_then(|body| body.get("error").and_then(Value::as_str).map(str::to_string))
                    .unwrap_or_else(|| format!("Sync server error ({status})."));
                Err(SyncError { status, message, retry_after })
            }
            Err(_) => Err(SyncError::new(0, "Could not reach the sync server.")),
        }
    }
}

// MARK: Stored state

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Config {
    pub url: String,
    pub device_id: String,
    pub user_id: Option<String>,
    pub linked_at: i64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct State {
    cursor: Option<String>,
    /// Server clock minus local clock, from the last round trip.
    clock_offset: i64,
    last_sync_at: Option<i64>,
}

fn load<T: for<'de> Deserialize<'de>>(catalog: &Catalog, key: &str) -> Option<T> {
    catalog.setting(key).and_then(|raw| serde_json::from_str(&raw).ok())
}

fn store<T: Serialize>(catalog: &Catalog, key: &str, value: &T) {
    if let Ok(raw) = serde_json::to_string(value) {
        catalog.set_setting(key, &raw);
    }
}

pub fn config(catalog: &Catalog) -> Option<Config> {
    load(catalog, CONFIG_SETTING)
}

// MARK: Records

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    kind: String,
    key: String,
    #[serde(default)]
    value: Value,
    updated_at: i64,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    deleted: bool,
    #[serde(default, skip_serializing)]
    device_id: Option<String>,
}

impl Record {
    fn id(&self) -> (String, String) {
        (self.kind.clone(), self.key.clone())
    }
    fn live(&self) -> Option<&Value> {
        (!self.deleted && !self.value.is_null()).then_some(&self.value)
    }
}

struct Outgoing {
    local: String,
    stamp: i64,
    record: Record,
}

fn progress_value(progress: &Progress) -> Value {
    json!({
        "position": (progress.position.max(0.0) * 10.0).round() / 10.0,
        "duration": (progress.duration > 0.0).then_some(progress.duration),
        "played": progress.watched(),
    })
}

/// Personal marks that sync, by record kind.
fn mark_of(kind: &str) -> Option<Mark> {
    match kind {
        "watchlist" => Some(Mark::Watchlist),
        "favorite" => Some(Mark::Favorite),
        "hidden" => Some(Mark::Hidden),
        _ => None,
    }
}

/// Last-writer-wins order shared with every client (`protocol.ts` `newer`).
fn newer(a: &Record, b: &Record) -> bool {
    if a.updated_at != b.updated_at {
        return a.updated_at > b.updated_at;
    }
    a.device_id.as_deref().unwrap_or("") > b.device_id.as_deref().unwrap_or("")
}

/// Edit time for history from before sync recorded one: loses to any known edit.
const UNKNOWN_TIME: i64 = 1;

/// The outbox as records, oldest first: one per sync key, so an edit goes
/// out under a title's TMDB key and its name key. Edits with no sync key (a
/// file that is gone, a title with no name) are dropped from the outbox.
fn outgoing(catalog: &Catalog, index: &Index, offset: i64) -> Vec<Outgoing> {
    let db = catalog.db_handle();
    let rows: Vec<(String, String, i64)> = {
        let db = db.lock();
        let Ok(mut stmt) = db.prepare("SELECT kind, local, updated_at FROM sync_outbox ORDER BY updated_at") else { return Vec::new() };
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map(|rows| rows.flatten().collect()).unwrap_or_default()
    };
    let personal = catalog.personal();
    let mut out: HashMap<(String, String), Outgoing> = HashMap::new();
    let mut unkeyed = Vec::new();
    for (kind, local, stamp) in rows {
        let title = || TitleKey::decode(&local);
        let (keys, value) = match kind.as_str() {
            "progress" => (
                index.progress_keys.get(&local),
                catalog.progress(std::path::Path::new(&local)).map(|p| progress_value(&p)),
            ),
            "rating" => (
                index.title_keys.get(&local),
                title().map(|t| personal.rating(&t)).filter(|r| (1..=5).contains(r)).map(|r| json!(r)),
            ),
            other => match mark_of(other) {
                Some(mark) => (index.title_keys.get(&local), title().filter(|t| personal.has(t, mark)).map(|_| Value::Bool(true))),
                None => (None, None),
            },
        };
        let Some(keys) = keys.filter(|keys| !keys.is_empty()) else {
            unkeyed.push((kind, local));
            continue;
        };
        // Seeded rows keep their real (possibly unknown) edit time; never shift those into the future.
        let updated_at = if stamp <= UNKNOWN_TIME { UNKNOWN_TIME } else { (stamp + offset).max(1) };
        for key in keys {
            let record = Record {
                deleted: value.is_none(),
                value: value.clone().unwrap_or(Value::Null),
                kind: kind.clone(),
                key: key.clone(),
                updated_at,
                device_id: None,
            };
            // Two copies of one title collapse into one record: the latest edit.
            match out.get(&(kind.clone(), key.clone())) {
                Some(existing) if existing.stamp >= stamp => {}
                _ => {
                    out.insert((kind.clone(), key.clone()), Outgoing { local: local.clone(), stamp, record });
                }
            }
        }
    }
    if !unkeyed.is_empty() {
        let db = db.lock();
        for (kind, local) in unkeyed {
            let _ = db.execute("DELETE FROM sync_outbox WHERE kind = ?1 AND local = ?2", params![kind, local]);
        }
    }
    let mut out: Vec<_> = out.into_values().collect();
    out.sort_by_key(|o| o.stamp);
    out
}

/// Queues every current watch state, mark and rating on sign-in, each with
/// its real edit time, so the backend keeps whichever device changed a title
/// last instead of whichever signed in last.
fn seed(catalog: &Catalog) {
    let db = catalog.db_handle();
    let db = db.lock();
    let _ = db.execute(
        "INSERT OR IGNORE INTO sync_outbox(kind, local, updated_at) SELECT 'progress', path, MAX(updated * 1000, ?1) FROM progress",
        params![UNKNOWN_TIME],
    );
    let _ = db.execute(
        "INSERT OR IGNORE INTO sync_outbox(kind, local, updated_at)
         SELECT kind, title_key, MAX(created_at * 1000, ?1) FROM marks WHERE kind IN ('watchlist', 'favorite', 'hidden')",
        params![UNKNOWN_TIME],
    );
    let _ = db.execute(
        "INSERT OR IGNORE INTO sync_outbox(kind, local, updated_at) SELECT 'rating', title_key, ?1 FROM ratings",
        params![UNKNOWN_TIME],
    );
}

fn outbox_len(catalog: &Catalog) -> usize {
    catalog.db_handle().lock().query_row("SELECT COUNT(*) FROM sync_outbox", [], |r| r.get::<_, i64>(0)).unwrap_or(0) as usize
}

/// Applies remote records to local files and titles; records for titles
/// not on this Mac are parked. Several records that land on one file or
/// title (its TMDB and name keys) resolve to the newest. Returns whether
/// anything local changed.
fn apply(catalog: &Catalog, index: &Index, records: &[Record]) -> bool {
    let mut latest: HashMap<(String, String), &Record> = HashMap::new();
    for record in records {
        match latest.get(&record.id()) {
            Some(previous) if !newer(record, previous) => {}
            _ => {
                latest.insert(record.id(), record);
            }
        }
    }
    let mut files: HashMap<PathBuf, &Record> = HashMap::new();
    let mut titles: HashMap<(String, TitleKey), &Record> = HashMap::new();
    let mut parked: Vec<&Record> = Vec::new();
    let mut landed: Vec<&Record> = Vec::new();
    for record in latest.values().copied() {
        let kind = record.kind.as_str();
        let found = if kind == "progress" {
            index.paths.get(&record.key).map(|paths| {
                for path in paths {
                    if files.get(path).is_none_or(|held| newer(record, held)) {
                        files.insert(path.clone(), record);
                    }
                }
            })
        } else if kind == "rating" || mark_of(kind).is_some() {
            index.titles.get(&record.key).map(|keys| {
                for title in keys {
                    let target = (record.kind.clone(), title.clone());
                    if titles.get(&target).is_none_or(|held| newer(record, held)) {
                        titles.insert(target, record);
                    }
                }
            })
        } else {
            Some(()) // a kind this Mac does not use: nothing to do, nothing to park
        };
        if found.is_some() { landed.push(record) } else { parked.push(record) }
    }

    let db = catalog.db_handle();
    let db = db.lock();
    let mut changed = false;
    for (path, record) in files {
        changed |= apply_progress(&db, &path, record);
    }
    for ((kind, title), record) in titles {
        let encoded = title.encode();
        let count = if kind == "rating" {
            match record.live().and_then(Value::as_u64).filter(|r| (1..=5).contains(r)) {
                Some(rating) => db.execute(
                    "INSERT INTO ratings(title_key, rating) VALUES (?1, ?2)
                     ON CONFLICT(title_key) DO UPDATE SET rating = excluded.rating WHERE ratings.rating <> excluded.rating",
                    params![encoded, rating as i64],
                ),
                None => db.execute("DELETE FROM ratings WHERE title_key = ?1", params![encoded]),
            }
        } else {
            let mark = mark_of(&kind).map(Mark::as_str).unwrap_or_default();
            if record.live() == Some(&Value::Bool(true)) {
                db.execute(
                    "INSERT OR IGNORE INTO marks(title_key, kind, created_at) VALUES (?1, ?2, ?3)",
                    params![encoded, mark, (record.updated_at / 1000).max(1)],
                )
            } else {
                db.execute("DELETE FROM marks WHERE title_key = ?1 AND kind = ?2", params![encoded, mark])
            }
        };
        changed |= count.unwrap_or(0) > 0;
    }
    for record in landed {
        let _ = db.execute("DELETE FROM sync_deferred WHERE kind = ?1 AND key = ?2", params![record.kind, record.key]);
    }
    for record in parked {
        let value = record.live().map(Value::to_string);
        let _ = db.execute(
            "INSERT INTO sync_deferred(kind, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(kind, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
             WHERE excluded.updated_at >= sync_deferred.updated_at",
            params![record.kind, record.key, value, record.updated_at],
        );
    }
    let _ = db.execute(
        "DELETE FROM sync_deferred WHERE rowid IN (SELECT rowid FROM sync_deferred ORDER BY updated_at DESC LIMIT -1 OFFSET ?1)",
        params![MAX_DEFERRED],
    );
    changed
}

fn apply_progress(db: &rusqlite::Connection, path: &std::path::Path, record: &Record) -> bool {
    let key = progress_key(path);
    let local: Option<(f64, f64, i64)> = db
        .query_row("SELECT position, duration, updated FROM progress WHERE key = ?1", params![key], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()
        .ok()
        .flatten();
    // This Mac's own later edit wins over an older remote one.
    if local.is_some_and(|(_, _, updated)| updated.saturating_mul(1000) > record.updated_at) {
        return false;
    }
    let Some(value) = record.live() else {
        return db.execute("DELETE FROM progress WHERE key = ?1", params![key]).unwrap_or(0) > 0;
    };
    let position = value.get("position").and_then(Value::as_f64).filter(|p| p.is_finite() && *p >= 0.0);
    let played = value.get("played").and_then(Value::as_bool);
    let (Some(position), Some(played)) = (position, played) else { return false };
    let duration = value
        .get("duration")
        .and_then(Value::as_f64)
        .filter(|d| d.is_finite() && *d > 0.0)
        .or(local.map(|(_, d, _)| d).filter(|d| *d > 0.0))
        .unwrap_or(1.0);
    // Played elsewhere: finished here too, whatever the stored position.
    let position = if played { position.max(duration) } else { position.min(duration) };
    if local.is_some_and(|(p, d, _)| (p - position).abs() < 1.0 && (d - duration).abs() < 1.0) {
        return false;
    }
    db.execute(
        "INSERT INTO progress(key, path, position, duration, updated) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(key) DO UPDATE SET position = excluded.position, duration = excluded.duration, updated = excluded.updated",
        params![key, path.display().to_string(), position, duration, record.updated_at / 1000],
    )
    .unwrap_or(0)
        > 0
}

fn deferred(catalog: &Catalog) -> Vec<Record> {
    let db = catalog.db_handle();
    let db = db.lock();
    let Ok(mut stmt) = db.prepare("SELECT kind, key, value, updated_at FROM sync_deferred") else { return Vec::new() };
    stmt.query_map([], |r| {
        let value: Option<String> = r.get(2)?;
        let value = value.and_then(|v| serde_json::from_str(&v).ok()).unwrap_or(Value::Null);
        Ok(Record { kind: r.get(0)?, key: r.get(1)?, deleted: value.is_null(), value, updated_at: r.get(3)?, device_id: None })
    })
    .map(|rows| rows.flatten().collect())
    .unwrap_or_default()
}

/// One sync: retry parked records, then push the outbox and pull remote
/// changes until the backend has nothing more. Returns whether local data
/// changed.
fn round(catalog: &Catalog, client: &Client) -> Result<bool, SyncError> {
    let index = Index::build(catalog);
    let waiting: Vec<Record> = deferred(catalog).into_iter().filter(|r| match r.kind.as_str() {
        "progress" => index.paths.contains_key(&r.key),
        kind if kind == "rating" || mark_of(kind).is_some() => index.titles.contains_key(&r.key),
        _ => false,
    }).collect();
    let mut changed = !waiting.is_empty() && apply(catalog, &index, &waiting);
    for _ in 0..MAX_PAGES {
        let mut state: State = load(catalog, STATE_SETTING).unwrap_or_default();
        let batch: Vec<Outgoing> = outgoing(catalog, &index, state.clock_offset).into_iter().take(MAX_CHANGES).collect();
        let changes: Vec<&Record> = batch.iter().map(|o| &o.record).collect();
        let sent_at = now_ms();
        let response = client.call("POST", "/v1/sync", Some(json!({ "cursor": state.cursor, "changes": changes, "limit": MAX_CHANGES })))?;
        let received_at = now_ms();
        let invalid = || SyncError::new(0, "The sync server sent an invalid response.");
        let cursor = response.get("cursor").and_then(Value::as_str).ok_or_else(invalid)?.to_string();
        let incoming: Vec<Record> = serde_json::from_value(response.get("changes").cloned().ok_or_else(invalid)?).map_err(|_| invalid())?;
        if let Some(server) = response.get("serverTime").and_then(Value::as_f64) {
            let offset = server as i64 - (sent_at + received_at) / 2;
            state.clock_offset = offset.clamp(-MAX_OFFSET_MS, MAX_OFFSET_MS);
        }
        // Drop what was sent unless it was edited again while in flight.
        {
            let db = catalog.db_handle();
            let db = db.lock();
            for sent in &batch {
                let _ = db.execute(
                    "DELETE FROM sync_outbox WHERE kind = ?1 AND local = ?2 AND updated_at = ?3",
                    params![sent.record.kind, sent.local, sent.stamp],
                );
            }
        }
        // A local edit still waiting wins over an older remote record.
        let pending: HashMap<(String, String), i64> = outgoing(catalog, &index, state.clock_offset)
            .into_iter()
            .map(|o| (o.record.id(), o.record.updated_at))
            .collect();
        let incoming: Vec<Record> = incoming
            .into_iter()
            .filter(|remote| pending.get(&remote.id()).is_none_or(|local| *local <= remote.updated_at))
            .collect();
        changed |= apply(catalog, &index, &incoming);
        state.cursor = Some(cursor);
        state.last_sync_at = Some(received_at);
        store(catalog, STATE_SETTING, &state);
        let more = response.get("more").and_then(Value::as_bool).unwrap_or(false);
        let accepted = response.get("accepted").and_then(Value::as_u64).unwrap_or(0);
        if !more && (outbox_len(catalog) == 0 || accepted == 0) {
            break;
        }
    }
    Ok(changed)
}

// MARK: Service

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Phase {
    /// Not signed in on this Mac.
    #[default]
    Off,
    /// Waiting for the person to approve the code in the browser.
    Linking,
    Idle,
    Syncing,
    Offline,
    Error,
    /// The backend no longer accepts this Mac's sign-in.
    SignedOut,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Link {
    pub code: String,
    /// The approval page with the code pre-filled.
    pub url: String,
    /// The approval page's short address, to type on another device.
    pub page: String,
    /// When the code expires (ms epoch).
    pub expires_at: i64,
}

#[derive(Clone, Debug, Default)]
pub struct Status {
    pub phase: Phase,
    pub url: Option<String>,
    pub pending: usize,
    pub last_sync_at: Option<i64>,
    pub error: Option<String>,
    pub link: Option<Link>,
}

enum Command {
    Now,
    Stop,
}

struct Shared {
    status: Mutex<Status>,
    version: AtomicU64,
    engine: Mutex<Option<mpsc::Sender<Command>>>,
    link_cancel: Mutex<Option<Arc<AtomicBool>>>,
}

/// The sync engine and sign-in, shared with the UI. Cheap to clone; all
/// network work runs on background threads.
#[derive(Clone)]
pub struct SyncService {
    catalog: Catalog,
    shared: Arc<Shared>,
}

impl SyncService {
    /// Resumes sync when this Mac was signed in; does nothing otherwise.
    pub fn new(catalog: Catalog) -> Self {
        let service = Self {
            catalog,
            shared: Arc::new(Shared { status: Mutex::default(), version: AtomicU64::new(0), engine: Mutex::default(), link_cancel: Mutex::default() }),
        };
        if let Some(config) = config(&service.catalog) {
            let state: State = load(&service.catalog, STATE_SETTING).unwrap_or_default();
            service.update(|s| {
                s.url = Some(config.url.clone());
                s.last_sync_at = state.last_sync_at;
            });
            #[cfg(not(test))]
            match service.catalog.credentials().sync_token() {
                Some(token) => service.start_engine(config, token),
                None => service.update(|s| {
                    s.phase = Phase::SignedOut;
                    s.error = Some("Sign in again to keep syncing.".into());
                }),
            }
        }
        service
    }

    pub fn status(&self) -> Status {
        self.shared.status.lock().clone()
    }

    /// Changes whenever `status` does, so the UI redraws only then.
    pub fn version(&self) -> u64 {
        self.shared.version.load(Ordering::Relaxed)
    }

    fn update(&self, change: impl FnOnce(&mut Status)) {
        let mut status = self.shared.status.lock();
        let before = format!("{status:?}");
        change(&mut status);
        if format!("{status:?}") != before {
            self.shared.version.fetch_add(1, Ordering::Relaxed);
        }
    }

    /// Starts a browser sign-in: shows a code and the approval link, then
    /// waits for the approval in the background.
    pub fn link(&self, input: &str) {
        let url = match normalize_url(input) {
            Ok(url) => url,
            Err(error) => return self.update(|s| s.error = Some(error)),
        };
        let cancel = Arc::new(AtomicBool::new(false));
        if let Some(previous) = self.shared.link_cancel.lock().replace(cancel.clone()) {
            previous.store(true, Ordering::Relaxed);
        }
        self.update(|s| {
            s.phase = Phase::Linking;
            s.error = None;
            s.link = None;
        });
        let service = self.clone();
        std::thread::spawn(move || {
            let result = service.run_link(&url, &cancel);
            if cancel.load(Ordering::Relaxed) {
                return;
            }
            service.shared.link_cancel.lock().take();
            if let Err(error) = result {
                let signed_in = config(&service.catalog).is_some();
                service.update(|s| {
                    s.phase = if signed_in { Phase::SignedOut } else { Phase::Off };
                    s.link = None;
                    s.error = Some(error);
                });
            }
        });
    }

    fn run_link(&self, url: &str, cancel: &AtomicBool) -> Result<(), String> {
        let anonymous = Client { url: url.to_string(), token: None, device: None };
        let info = anonymous
            .call("GET", "/v1/info", None)
            .map_err(|_| "That address is not a Flux Sync server, or it is offline.".to_string())?;
        if info.get("protocol").and_then(Value::as_u64) != Some(PROTOCOL) {
            return Err("This sync server speaks a different protocol version. Update Flux or the server.".into());
        }
        let offers_device = info.get("auth").and_then(Value::as_array).is_some_and(|auth| auth.iter().any(|a| a == "device"));
        if !offers_device {
            return Err("This sync server does not offer account sign-in.".into());
        }
        let start = anonymous.call("POST", "/v1/device/start", Some(json!({ "name": "Flux on Mac" }))).map_err(|e| e.to_string())?;
        let field = |name: &str| start.get(name).and_then(Value::as_str).map(str::to_string);
        let (Some(device_code), Some(code), Some(complete)) = (field("deviceCode"), field("userCode"), field("verificationUriComplete")) else {
            return Err("The sync server sent an invalid response.".into());
        };
        let page = field("verificationUri").unwrap_or_else(|| complete.split('?').next().unwrap_or_default().to_string());
        let interval = start.get("interval").and_then(Value::as_u64).unwrap_or(5).max(2);
        let expires_in = start.get("expiresIn").and_then(Value::as_u64).unwrap_or(600);
        let deadline = Instant::now() + Duration::from_secs(expires_in);
        // Signed in to this Flux Server already: approve with that session
        // instead of a browser. The sync credential is minted separately, so
        // signing out of sync never signs this Mac out of the server.
        let server = connected_server().filter(|(server_url, _)| server_url == url);
        let approved = server.is_some_and(|(_, session)| {
            Client { url: url.to_string(), token: Some(session.token), device: None }
                .call("POST", "/v1/device/approve", Some(json!({ "userCode": code })))
                .is_ok()
        });
        // Show the code and the link; the person opens it here or on any
        // other device. Nothing opens on its own.
        if !approved {
            let expires_at = now_ms() + expires_in as i64 * 1000;
            self.update(|s| s.link = Some(Link { code, url: complete, page, expires_at }));
        }
        let mut poll_now = approved;
        while Instant::now() < deadline {
            if !std::mem::take(&mut poll_now) {
                std::thread::sleep(Duration::from_secs(interval));
            }
            if cancel.load(Ordering::Relaxed) {
                return Ok(());
            }
            let granted = match anonymous.call("POST", "/v1/device/token", Some(json!({ "deviceCode": device_code }))) {
                Ok(granted) => granted,
                // Not approved yet, or a network blip while the person is in the browser.
                Err(error) if error.status == 428 || error.transient() => continue,
                Err(error) => return Err(error.to_string()),
            };
            let token = granted.get("token").and_then(Value::as_str).ok_or("The sync server sent an invalid response.")?;
            let device_id = granted.get("deviceId").and_then(Value::as_str).ok_or("The sync server sent an invalid response.")?;
            self.catalog.credentials().set_sync_token(token).map_err(|e| e.to_string())?;
            let config = Config {
                url: url.to_string(),
                device_id: device_id.to_string(),
                user_id: granted.get("userId").and_then(Value::as_str).map(str::to_string),
                linked_at: now_ms(),
            };
            self.begin(&config);
            self.start_engine(config, token.to_string());
            return Ok(());
        }
        Err("The sign-in code expired. Try again.".into())
    }

    /// Saves a fresh sign-in and queues everything on this Mac for upload.
    fn begin(&self, config: &Config) {
        store(&self.catalog, CONFIG_SETTING, config);
        store(&self.catalog, STATE_SETTING, &State::default());
        let _ = self.catalog.db_handle().lock().execute_batch("DELETE FROM sync_outbox; DELETE FROM sync_deferred;");
        self.catalog.set_sync_on(true);
        seed(&self.catalog);
    }

    pub fn cancel_link(&self) {
        if let Some(cancel) = self.shared.link_cancel.lock().take() {
            cancel.store(true, Ordering::Relaxed);
        }
        let signed_in = config(&self.catalog).is_some();
        self.update(|s| {
            s.phase = if signed_in { Phase::SignedOut } else { Phase::Off };
            s.link = None;
        });
    }

    pub fn sync_now(&self) {
        if let Some(engine) = self.shared.engine.lock().as_ref() {
            let _ = engine.send(Command::Now);
        }
    }

    /// Signs this Mac out and forgets the sync state. Local data stays.
    pub fn sign_out(&self) {
        self.stop_engine();
        let config = config(&self.catalog);
        let token = self.catalog.credentials().sync_token();
        self.catalog.set_sync_on(false);
        self.catalog.credentials().delete_sync_token();
        {
            let db = self.catalog.db_handle();
            let db = db.lock();
            let _ = db.execute_batch("DELETE FROM sync_outbox; DELETE FROM sync_deferred;");
            let _ = db.execute("DELETE FROM settings WHERE key IN (?1, ?2)", params![CONFIG_SETTING, STATE_SETTING]);
        }
        self.update(|s| *s = Status::default());
        if let (Some(config), Some(token)) = (config, token) {
            std::thread::spawn(move || {
                let client = Client { url: config.url, token: Some(token), device: Some(config.device_id) };
                let _ = client.call("DELETE", "/v1/devices/current", None);
            });
        }
    }

    fn stop_engine(&self) {
        if let Some(engine) = self.shared.engine.lock().take() {
            let _ = engine.send(Command::Stop);
        }
    }

    fn start_engine(&self, config: Config, token: String) {
        self.stop_engine();
        let (tx, rx) = mpsc::channel();
        *self.shared.engine.lock() = Some(tx);
        self.update(|s| {
            s.phase = Phase::Idle;
            s.url = Some(config.url.clone());
            s.link = None;
            s.error = None;
        });
        let service = self.clone();
        std::thread::spawn(move || {
            let client = Client { url: config.url, token: Some(token), device: Some(config.device_id) };
            service.run_engine(&client, rx);
        });
    }

    /// Pushes edits a few seconds after they settle, pulls every five
    /// minutes and on request, and backs off after failures.
    fn run_engine(&self, client: &Client, commands: mpsc::Receiver<Command>) {
        let mut next_pull = Instant::now();
        let mut dirty_since: Option<Instant> = None;
        let mut retry_at: Option<Instant> = None;
        let mut failures = 0u32;
        // Count the outbox only after a sync or a new local edit, not on
        // every wakeup; `None` forces the first count.
        let mut counted: Option<u64> = None;
        loop {
            // Sleep until the next push or pull is due, waking at least every
            // PUSH_DELAY to notice new edits.
            let now = Instant::now();
            let mut wake = next_pull.min(now + PUSH_DELAY);
            if let Some(since) = dirty_since {
                wake = wake.min(since + PUSH_DELAY);
            }
            // After a failure nothing is due before the backoff ends.
            if let Some(at) = retry_at {
                wake = wake.max(at);
            }
            match commands.recv_timeout(wake.saturating_duration_since(now)) {
                Ok(Command::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => return,
                Ok(Command::Now) => {
                    next_pull = Instant::now();
                    retry_at = None;
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
            let edits = self.catalog.sync_edits();
            if counted != Some(edits) {
                counted = Some(edits);
                let pending = outbox_len(&self.catalog);
                self.update(|s| s.pending = pending);
                if pending == 0 {
                    dirty_since = None;
                } else if dirty_since.is_none() {
                    dirty_since = Some(Instant::now());
                }
            }
            let now = Instant::now();
            let due = now >= next_pull || dirty_since.is_some_and(|since| now - since >= PUSH_DELAY);
            if !due || retry_at.is_some_and(|at| now < at) {
                continue;
            }
            self.update(|s| s.phase = Phase::Syncing);
            match round(&self.catalog, client) {
                Ok(changed) => {
                    failures = 0;
                    retry_at = None;
                    next_pull = Instant::now() + PULL_INTERVAL;
                    if changed {
                        self.catalog.bump_metadata_epoch();
                    }
                    let pending = outbox_len(&self.catalog);
                    // Whatever the round left behind goes in the next push.
                    dirty_since = (pending > 0).then(Instant::now);
                    let last = load::<State>(&self.catalog, STATE_SETTING).and_then(|s| s.last_sync_at);
                    self.update(|s| {
                        s.phase = Phase::Idle;
                        s.error = None;
                        s.pending = pending;
                        s.last_sync_at = last;
                    });
                }
                Err(error) if error.unauthorized() => {
                    self.shared.engine.lock().take();
                    self.update(|s| {
                        s.phase = Phase::SignedOut;
                        s.error = Some("This Mac was signed out of sync. Sign in again to keep syncing.".into());
                    });
                    return;
                }
                Err(error) => {
                    failures += 1;
                    let backoff = error
                        .retry_after
                        .map(Duration::from_secs)
                        .unwrap_or_else(|| Duration::from_secs(5 * 2u64.pow(failures.min(8) - 1)).min(Duration::from_secs(15 * 60)));
                    // Client errors other than rate limiting will not fix themselves soon.
                    let backoff = if error.transient() { backoff } else { backoff.max(Duration::from_secs(30 * 60)) };
                    retry_at = Some(Instant::now() + backoff);
                    self.update(|s| {
                        s.phase = if error.status == 0 { Phase::Offline } else { Phase::Error };
                        s.error = Some(error.message.clone());
                    });
                }
            }
        }
    }
}

/// "Just now", "12 min ago", "3 h ago", "2 days ago", like the mobile app.
pub fn since(at_ms: i64) -> String {
    let seconds = ((now_ms() - at_ms) / 1000).max(0);
    match seconds {
        0..=59 => "Just now".into(),
        60..=3599 => format!("{} min ago", seconds / 60),
        3600..=86_399 => format!("{} h ago", seconds / 3600),
        _ => match seconds / 86_400 {
            1 => "Yesterday".into(),
            days => format!("{days} days ago"),
        },
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_match_the_shared_client() {
        assert_eq!(slug("Léon: The Professional"), "leon-the-professional");
        assert_eq!(slug("  Fast & Furious 6 "), "fast-and-furious-6");
        assert_eq!(slug("Amélie (2001)"), "amelie-2001");
        assert_eq!(slug("¿Qué pasó?"), "que-paso");
        // Outputs of `keys.ts` `slug` for the same inputs.
        assert_eq!(slug("Señor Ávila"), "senor-avila");
        assert_eq!(slug("Ça brûle"), "ca-brule");
        assert_eq!(slug("Dvě Č ů ž"), "dve-c-u-z");
        assert_eq!(movie_key(Some(603), "The Matrix", Some(1999)).as_deref(), Some("tmdb:movie:603"));
        assert_eq!(movie_key(None, "The Matrix", Some(1999)).as_deref(), Some("name:movie:the-matrix:1999"));
        assert_eq!(movie_key(None, "The Matrix", None).as_deref(), Some("name:movie:the-matrix"));
        assert_eq!(movie_key(None, "!!", None), None);
        assert_eq!(episode_key(Some(1399), "Game of Thrones", 1, 2).as_deref(), Some("tmdb:tv:1399:s1e2"));
        assert_eq!(episode_key(None, "Some Show", 0, 3).as_deref(), Some("name:tv:some-show:s0e3"));
        assert_eq!(episode_key(None, "Some Show", 1, 0), None);
        assert_eq!(series_key(None, "Some Show").as_deref(), Some("name:tv:some-show"));
    }

    #[test]
    fn server_addresses_follow_the_client_rules() {
        assert_eq!(normalize_url("sync.example.com/").unwrap(), "https://sync.example.com");
        assert_eq!(normalize_url(" HTTPS://Sync.Example.com/base/?x=1#y ").unwrap(), "https://sync.example.com/base");
        assert_eq!(normalize_url("http://localhost:8787").unwrap(), "http://localhost:8787");
        assert_eq!(normalize_url("http://127.0.0.1:8787/").unwrap(), "http://127.0.0.1:8787");
        assert!(normalize_url("http://sync.example.com").is_err());
        assert!(normalize_url("https://user:pass@sync.example.com").is_err());
        assert!(normalize_url("").is_err());
    }

    #[test]
    fn remote_records_land_on_local_files_or_wait_for_them() {
        let _guard = crate::catalog::test_support::lock();
        let dir = tempfile::tempdir().unwrap();
        let catalog = Catalog::open_in(dir.path().to_path_buf()).unwrap();
        let library = catalog.add_library(crate::catalog::LibraryKind::Movies, dir.path()).unwrap();
        let file = dir.path().join("The Matrix (1999).mkv");
        std::fs::write(&file, b"x").unwrap();
        catalog
            .db_handle()
            .lock()
            .execute(
                "INSERT INTO items(library_id, root_id, path, size, mtime, title, year, added_at)
                 SELECT ?1, id, ?2, 1, 0, 'The Matrix', 1999, 0 FROM roots WHERE library_id = ?1",
                params![library, file.display().to_string()],
            )
            .unwrap();
        let index = Index::build(&catalog);
        let record = |kind: &str, key: &str, value: Value, at: i64| Record {
            kind: kind.into(),
            key: key.into(),
            deleted: value.is_null(),
            value,
            updated_at: at,
            device_id: None,
        };
        let here = "name:movie:the-matrix:1999";
        assert!(apply(&catalog, &index, &[
            record("progress", here, json!({ "position": 600.0, "duration": 6000.0, "played": false }), 1_000_000),
            record("watchlist", here, Value::Bool(true), 1_000_000),
            record("progress", "tmdb:movie:1", json!({ "position": 5.0, "duration": 10.0, "played": false }), 1_000_000),
        ]));
        let progress = catalog.progress(&file).unwrap();
        assert_eq!((progress.position, progress.duration), (600.0, 6000.0));
        assert!(catalog.personal().has(&TitleKey::Movie(file.clone()), Mark::Watchlist));
        assert_eq!(deferred(&catalog).len(), 1, "a title not on this Mac waits");

        // Played elsewhere finishes it here; a tombstone clears the watchlist.
        apply(&catalog, &index, &[
            record("progress", here, json!({ "position": 0.0, "duration": null, "played": true }), 2_000_000),
            record("watchlist", here, Value::Null, 2_000_000),
        ]);
        assert!(catalog.progress(&file).unwrap().watched());
        assert!(!catalog.personal().has(&TitleKey::Movie(file.clone()), Mark::Watchlist));
    }

    #[test]
    fn edits_are_queued_only_while_sync_is_on_and_push_with_their_sync_key() {
        let _guard = crate::catalog::test_support::lock();
        let dir = tempfile::tempdir().unwrap();
        let catalog = Catalog::open_in(dir.path().to_path_buf()).unwrap();
        let library = catalog.add_library(crate::catalog::LibraryKind::Movies, dir.path()).unwrap();
        let file = dir.path().join("Heat.mkv");
        std::fs::write(&file, b"x").unwrap();
        catalog
            .db_handle()
            .lock()
            .execute(
                "INSERT INTO items(library_id, root_id, path, size, mtime, title, year, added_at)
                 SELECT ?1, id, ?2, 1, 0, 'Heat', 1995, 0 FROM roots WHERE library_id = ?1",
                params![library, file.display().to_string()],
            )
            .unwrap();
        catalog.record_progress(&file, 30.0, 100.0);
        assert_eq!(outbox_len(&catalog), 0, "sync off: nothing queued");

        catalog.set_sync_on(true);
        seed(&catalog);
        catalog.toggle_mark(&TitleKey::Movie(file.clone()), Mark::Watchlist);
        let index = Index::build(&catalog);
        let mut records: Vec<Record> = outgoing(&catalog, &index, 0).into_iter().map(|o| o.record).collect();
        records.sort_by(|a, b| a.kind.cmp(&b.kind));
        assert_eq!(records.len(), 2);
        assert_eq!((records[0].kind.as_str(), records[0].key.as_str()), ("progress", "name:movie:heat:1995"));
        assert_eq!(records[0].value, json!({ "position": 30.0, "duration": 100.0, "played": false }));
        assert_eq!((records[1].kind.as_str(), records[1].value.clone()), ("watchlist", Value::Bool(true)));
    }
    #[test]
    fn newest_record_wins_across_keys_and_local_edits_beat_older_remote_ones() {
        let _guard = crate::catalog::test_support::lock();
        let dir = tempfile::tempdir().unwrap();
        let catalog = Catalog::open_in(dir.path().to_path_buf()).unwrap();
        let library = catalog.add_library(crate::catalog::LibraryKind::Movies, dir.path()).unwrap();
        let file = dir.path().join("Heat (1995).mkv");
        std::fs::write(&file, b"x").unwrap();
        catalog
            .db_handle()
            .lock()
            .execute(
                "INSERT INTO items(library_id, root_id, path, size, mtime, title, year, added_at)
                 SELECT ?1, id, ?2, 1, 0, 'Heat', 1995, 0 FROM roots WHERE library_id = ?1",
                params![library, file.display().to_string()],
            )
            .unwrap();
        let index = Index::build(&catalog);
        let record = |kind: &str, key: &str, value: Value, at: i64| Record {
            kind: kind.into(),
            key: key.into(),
            deleted: value.is_null(),
            value,
            updated_at: at,
            device_id: None,
        };
        let here = "name:movie:heat:1995";
        // Favorites and ratings sync too.
        apply(&catalog, &index, &[
            record("favorite", here, Value::Bool(true), 1_000_000),
            record("rating", here, json!(4), 1_000_000),
            record("progress", here, json!({ "position": 10.0, "duration": 100.0, "played": false }), 1_000_000),
        ]);
        let title = TitleKey::Movie(file.clone());
        assert!(catalog.personal().has(&title, Mark::Favorite));
        assert_eq!(catalog.personal().rating(&title), 4);
        // An edit made on this Mac after that wins over an older remote record.
        catalog.record_progress(&file, 50.0, 100.0);
        apply(&catalog, &index, &[record("progress", here, json!({ "position": 20.0, "duration": 100.0, "played": false }), 2_000_000)]);
        assert_eq!(catalog.progress(&file).unwrap().position, 50.0);
        // Two records for one file in a batch: the newer one lands.
        let later = (crate::catalog::now() + 60) * 1000;
        apply(&catalog, &index, &[
            record("progress", "name:movie:heat:1995", json!({ "position": 70.0, "duration": 100.0, "played": false }), later),
            record("progress", "name:movie:heat:1995", json!({ "position": 90.0, "duration": 100.0, "played": false }), later - 10),
        ]);
        assert_eq!(catalog.progress(&file).unwrap().position, 70.0);
        assert!(deferred(&catalog).is_empty());
    }

    #[test]
    fn seeded_history_keeps_its_real_edit_time() {
        let _guard = crate::catalog::test_support::lock();
        let dir = tempfile::tempdir().unwrap();
        let catalog = Catalog::open_in(dir.path().to_path_buf()).unwrap();
        let library = catalog.add_library(crate::catalog::LibraryKind::Movies, dir.path()).unwrap();
        let file = dir.path().join("Heat.mkv");
        std::fs::write(&file, b"x").unwrap();
        catalog
            .db_handle()
            .lock()
            .execute(
                "INSERT INTO items(library_id, root_id, path, size, mtime, title, year, added_at)
                 SELECT ?1, id, ?2, 1, 0, 'Heat', 1995, 0 FROM roots WHERE library_id = ?1",
                params![library, file.display().to_string()],
            )
            .unwrap();
        catalog.record_progress(&file, 30.0, 100.0);
        catalog.set_rating(&TitleKey::Movie(file.clone()), 5);
        let edited = catalog.progress(&file).unwrap().updated as i64 * 1000;
        catalog.set_sync_on(true);
        seed(&catalog);
        let index = Index::build(&catalog);
        let records: Vec<Record> = outgoing(&catalog, &index, 0).into_iter().map(|o| o.record).collect();
        let progress = records.iter().find(|r| r.kind == "progress").unwrap();
        assert_eq!(progress.updated_at, edited);
        let rating = records.iter().find(|r| r.kind == "rating").unwrap();
        assert_eq!((rating.value.clone(), rating.updated_at), (json!(5), UNKNOWN_TIME));
    }
}

//! Background Pebbly sync engine, device linking, and local catalog reconciliation.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use rusqlite::params;

use crate::catalog::{now as now_sec, Catalog, TitleKey, TitleMeta};

use super::client::{
    Client, LinkChallenge, PebblyCollectionChange, PebblyMediaType, PebblyPushItem, PebblyStatus,
    PebblyTitle, PollResult, PEBBLY_URL,
};
use super::{
    base_url, config, load, now_ms, store, Config, StoredState, CONFIG_SETTING, STATE_SETTING,
};

const PULL_INTERVAL: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Phase {
    #[default]
    Off,
    Linking,
    Connected,
    Syncing,
    Error,
    SignedOut,
}

#[derive(Clone, Debug, Default)]
pub struct Status {
    pub phase: Phase,
    pub url: Option<String>,
    pub last_sync_at: Option<i64>,
    pub error: Option<String>,
    pub link: Option<LinkChallenge>,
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
    extra_metas: Mutex<HashMap<TitleKey, PebblyTitle>>,
    sync_lock: Mutex<()>,
}

#[derive(Clone)]
pub struct PebblyService {
    catalog: Catalog,
    shared: Arc<Shared>,
}

impl StoredState {
    pub(super) fn playback_status(&self, title: &PebblyTitle, done: bool) -> Option<PebblyStatus> {
        let target = if done {
            PebblyStatus::Done
        } else {
            PebblyStatus::Watching
        };
        let current = self.watch_entry(title.media_type, title.tmdb_id);
        if current.is_some_and(|(listed, status)| !listed || status == target) {
            return None;
        }
        Some(target)
    }

    // A removal (including one still queued) is distinct from a new title.
    fn watch_entry(
        &self,
        media_type: PebblyMediaType,
        tmdb_id: i64,
    ) -> Option<(bool, PebblyStatus)> {
        self.pending
            .iter()
            .rev()
            .find(|p| p.title.tmdb_id == tmdb_id && p.title.media_type == media_type)
            .map(|p| (p.in_watchlist, p.progress_status))
            .or_else(|| {
                self.items
                    .iter()
                    .find(|i| i.tmdb_id == tmdb_id && i.media_type == media_type)
                    .map(|i| (i.in_watchlist, i.progress_status))
            })
            .map(|(listed, status)| (listed, status.unwrap_or(PebblyStatus::WatchLater)))
    }
}

impl PebblyService {
    pub fn new(catalog: Catalog) -> Self {
        let service = Self {
            catalog,
            shared: Arc::new(Shared {
                status: Mutex::default(),
                version: AtomicU64::new(0),
                engine: Mutex::default(),
                link_cancel: Mutex::default(),
                extra_metas: Mutex::default(),
                sync_lock: Mutex::default(),
            }),
        };
        if let Some(cfg) = config(&service.catalog) {
            service.update(|s| {
                s.url = Some(cfg.url.clone());
                s.last_sync_at = cfg.last_sync_at;
            });
            #[cfg(not(test))]
            match service.catalog.credentials().pebbly_token() {
                Some(token) => service.start_engine(cfg, token),
                None => service.update(|s| {
                    s.phase = Phase::SignedOut;
                    s.error = Some("Link Pebbly again to keep syncing.".into());
                }),
            }
        }
        service
    }

    pub fn status(&self) -> Status {
        self.shared.status.lock().clone()
    }

    pub fn version(&self) -> u64 {
        self.shared.version.load(Ordering::Relaxed)
    }

    pub fn is_connected(&self) -> bool {
        // The sync session already holds the token read at startup or linking.
        // Status checks must not request Keychain access again.
        self.shared.engine.lock().is_some()
    }

    fn update(&self, change: impl FnOnce(&mut Status)) {
        let mut status = self.shared.status.lock();
        let before = format!("{status:?}");
        change(&mut status);
        if format!("{status:?}") != before {
            self.shared.version.fetch_add(1, Ordering::Relaxed);
        }
    }

    /// Updates in-memory metadata (including connected Flux Server titles)
    /// so Pebbly items match server and local titles by `(media_type, tmdb_id)`.
    pub fn set_extra_metas(&self, metas: &HashMap<TitleKey, TitleMeta>) {
        let mapped = metas
            .iter()
            .filter(|(_, m)| m.tmdb_id > 0)
            .map(|(k, m)| (k.clone(), pebbly_title_from_meta(m)))
            .collect();
        *self.shared.extra_metas.lock() = mapped;
    }

    pub fn start_link(&self, url: Option<&str>) {
        let target = base_url(url.unwrap_or(PEBBLY_URL));
        let cancel = Arc::new(AtomicBool::new(false));
        if let Some(prev) = self.shared.link_cancel.lock().replace(cancel.clone()) {
            prev.store(true, Ordering::Relaxed);
        }
        self.update(|s| {
            s.phase = Phase::Linking;
            s.url = Some(target.clone());
            s.error = None;
            s.link = None;
        });
        let service = self.clone();
        std::thread::spawn(move || {
            let client = Client::new(&target, None);
            let challenge = match client.start_device_link() {
                Ok(c) => c,
                Err(error) => {
                    if !cancel.load(Ordering::Relaxed) {
                        service.shared.link_cancel.lock().take();
                        service.update(|s| {
                            s.phase = Phase::Error;
                            s.link = None;
                            s.error = Some(error.message);
                        });
                    }
                    return;
                }
            };
            if cancel.load(Ordering::Relaxed) {
                client.cancel_device_link(&challenge.device_code);
                return;
            }
            service.update(|s| s.link = Some(challenge.clone()));
            let interval = Duration::from_secs(challenge.interval.max(2));
            while now_ms() < challenge.expires_at {
                std::thread::sleep(interval);
                if cancel.load(Ordering::Relaxed) {
                    client.cancel_device_link(&challenge.device_code);
                    return;
                }
                match client.poll_device_link(&challenge.device_code) {
                    Ok(PollResult::Pending) => continue,
                    Ok(PollResult::Approved { token }) => {
                        service.shared.link_cancel.lock().take();
                        if let Err(error) = service.finish_link(&target, &token) {
                            service.update(|s| {
                                s.phase = Phase::Error;
                                s.link = None;
                                s.error = Some(error);
                            });
                        }
                        return;
                    }
                    Ok(PollResult::Terminal(message)) => {
                        service.shared.link_cancel.lock().take();
                        service.update(|s| {
                            s.phase = Phase::Error;
                            s.link = None;
                            s.error = Some(message);
                        });
                        return;
                    }
                    Err(_) => continue,
                }
            }
            service.shared.link_cancel.lock().take();
            service.update(|s| {
                s.phase = Phase::Error;
                s.link = None;
                s.error = Some("The linking code expired. Request a new code.".into());
            });
        });
    }

    pub fn cancel_link(&self) {
        if let Some(cancel) = self.shared.link_cancel.lock().take() {
            cancel.store(true, Ordering::Relaxed);
        }
        let link = self.shared.status.lock().link.clone();
        if let Some(challenge) = link {
            std::thread::spawn(move || {
                Client::new(&challenge.url, None).cancel_device_link(&challenge.device_code)
            });
        }
        let connected = self.is_connected();
        self.update(|s| {
            s.phase = if connected {
                Phase::Connected
            } else {
                Phase::Off
            };
            s.link = None;
            s.error = None;
        });
    }

    pub fn finish_link(&self, url: &str, token: &str) -> Result<(), String> {
        let base = base_url(url);
        let token = token.trim().to_string();
        if token.is_empty() {
            return Err("Could not complete Pebbly link.".into());
        }
        self.catalog
            .credentials()
            .set_pebbly_token(&token)
            .map_err(|e| e.to_string())?;
        let cfg = Config {
            url: base,
            linked_at: now_ms(),
            last_sync_at: None,
        };
        store(&self.catalog, CONFIG_SETTING, &cfg);
        store(&self.catalog, STATE_SETTING, &StoredState::default());
        self.start_engine(cfg, token);
        Ok(())
    }

    pub fn disconnect(&self) {
        self.stop_engine();
        self.cancel_link();
        self.catalog.credentials().delete_pebbly_token();
        let db = self.catalog.db_handle();
        let db = db.lock();
        let _ = db.execute(
            "DELETE FROM settings WHERE key IN (?1, ?2)",
            params![CONFIG_SETTING, STATE_SETTING],
        );
        self.update(|s| *s = Status::default());
    }

    pub fn sync_now(&self) {
        if let Some(engine) = self.shared.engine.lock().as_ref() {
            let _ = engine.send(Command::Now);
        }
    }

    pub fn status_for(&self, key: &TitleKey, meta: Option<&TitleMeta>) -> Option<PebblyStatus> {
        if !self.is_connected() {
            return None;
        }
        let (media_type, tmdb_id) = self.tmdb_of(key, meta)?;
        let state: StoredState = load(&self.catalog, STATE_SETTING).unwrap_or_default();
        state
            .watch_entry(media_type, tmdb_id)
            .and_then(|(listed, status)| listed.then_some(status))
    }

    pub fn on_toggle_watchlist(
        &self,
        key: &TitleKey,
        in_watchlist: bool,
        meta: Option<&TitleMeta>,
    ) {
        if !self.is_connected() {
            return;
        }
        let Some(title) = self.pebbly_title(key, meta) else {
            return;
        };
        let status = if in_watchlist {
            Some(
                self.status_for(key, meta)
                    .unwrap_or(PebblyStatus::WatchLater),
            )
        } else {
            None
        };
        self.queue_watchlist(PebblyPushItem {
            title,
            in_watchlist,
            progress_status: status,
            reaction: None,
        });
    }

    /// Playback can be the first interaction with a matched Pebbly title.
    pub fn on_watch_state(&self, key: &TitleKey, done: bool, meta: Option<&TitleMeta>) {
        if !self.is_connected() {
            return;
        }
        let Some(title) = self.pebbly_title(key, meta) else {
            return;
        };
        let state: StoredState = load(&self.catalog, STATE_SETTING).unwrap_or_default();
        let Some(target) = state.playback_status(&title, done) else {
            return;
        };
        self.queue_watchlist(PebblyPushItem {
            title,
            in_watchlist: true,
            progress_status: Some(target),
            reaction: None,
        });
    }

    pub fn on_collection_created(&self, local_id: i64, name: &str) {
        if !self.is_connected() {
            return;
        }
        let pebbly_id = format!("mac-{local_id}-{}", now_ms());
        {
            let _guard = self.shared.sync_lock.lock();
            let mut state: StoredState = load(&self.catalog, STATE_SETTING).unwrap_or_default();
            state.collection_map.insert(pebbly_id.clone(), local_id);
            state.collection_queue.push(PebblyCollectionChange::Create {
                id: pebbly_id,
                name: name.to_string(),
            });
            store(&self.catalog, STATE_SETTING, &state);
        }
        self.sync_now();
    }

    pub fn on_collection_deleted(&self, local_id: i64) {
        if !self.is_connected() {
            return;
        }
        let changed = {
            let _guard = self.shared.sync_lock.lock();
            let mut state: StoredState = load(&self.catalog, STATE_SETTING).unwrap_or_default();
            let pebbly_id = state
                .collection_map
                .iter()
                .find(|(_, v)| **v == local_id)
                .map(|(k, _)| k.clone());
            if let Some(id) = pebbly_id {
                state.collection_map.remove(&id);
                state
                    .collection_queue
                    .push(PebblyCollectionChange::Delete { id });
                store(&self.catalog, STATE_SETTING, &state);
                true
            } else {
                false
            }
        };
        if changed {
            self.sync_now();
        }
    }

    pub fn on_collection_item_toggled(
        &self,
        local_id: i64,
        key: &TitleKey,
        added: bool,
        meta: Option<&TitleMeta>,
    ) {
        if !self.is_connected() {
            return;
        }
        let Some(item) = self.pebbly_title(key, meta) else {
            return;
        };
        let changed = {
            let _guard = self.shared.sync_lock.lock();
            let mut state: StoredState = load(&self.catalog, STATE_SETTING).unwrap_or_default();
            let pebbly_id = state
                .collection_map
                .iter()
                .find(|(_, v)| **v == local_id)
                .map(|(k, _)| k.clone());
            if let Some(id) = pebbly_id {
                let change = if added {
                    PebblyCollectionChange::Add { id, item }
                } else {
                    PebblyCollectionChange::Remove { id, item }
                };
                state.collection_queue.push(change);
                store(&self.catalog, STATE_SETTING, &state);
                true
            } else {
                false
            }
        };
        if changed {
            self.sync_now();
        }
    }

    fn queue_watchlist(&self, push: PebblyPushItem) {
        {
            let _guard = self.shared.sync_lock.lock();
            let mut state: StoredState = load(&self.catalog, STATE_SETTING).unwrap_or_default();
            state.pending.retain(|p| {
                !(p.title.tmdb_id == push.title.tmdb_id
                    && p.title.media_type == push.title.media_type)
            });
            state.pending.push(push);
            store(&self.catalog, STATE_SETTING, &state);
        }
        self.sync_now();
    }

    fn tmdb_of(&self, key: &TitleKey, meta: Option<&TitleMeta>) -> Option<(PebblyMediaType, i64)> {
        if let Some(m) = meta.filter(|m| m.tmdb_id > 0) {
            return Some((PebblyMediaType::from_kind(&m.kind), m.tmdb_id));
        }
        if let Some(t) = self.shared.extra_metas.lock().get(key) {
            return Some((t.media_type, t.tmdb_id));
        }
        let encoded = key.encode();
        let db = self.catalog.db_handle();
        let db = db.lock();
        db.query_row(
            "SELECT tmdb_id, kind FROM title_metadata WHERE title_key = ?1 AND tmdb_id > 0",
            params![encoded],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
        )
        .ok()
        .map(|(id, kind)| (PebblyMediaType::from_kind(&kind), id))
    }

    fn pebbly_title(&self, key: &TitleKey, meta: Option<&TitleMeta>) -> Option<PebblyTitle> {
        if let Some(m) = meta.filter(|m| m.tmdb_id > 0) {
            return Some(pebbly_title_from_meta(m));
        }
        if let Some(t) = self.shared.extra_metas.lock().get(key).cloned() {
            return Some(t);
        }
        let encoded = key.encode();
        let db = self.catalog.db_handle();
        let db = db.lock();
        db.query_row(
            "SELECT tmdb_id, kind, name, overview, year, rating FROM title_metadata WHERE title_key = ?1 AND tmdb_id > 0",
            params![encoded],
            |r| {
                Ok(PebblyTitle {
                    tmdb_id: r.get(0)?,
                    media_type: PebblyMediaType::from_kind(&r.get::<_, String>(1)?),
                    title: r.get::<_, Option<String>>(2)?,
                    image: None,
                    rating: r.get::<_, Option<f64>>(5)?,
                    release_date: r.get::<_, Option<i64>>(4)?.map(|y| format!("{y}-01-01")),
                    overview: r.get::<_, Option<String>>(3)?,
                })
            },
        )
        .ok()
    }

    fn stop_engine(&self) {
        if let Some(engine) = self.shared.engine.lock().take() {
            let _ = engine.send(Command::Stop);
        }
    }

    fn start_engine(&self, cfg: Config, token: String) {
        self.stop_engine();
        let (tx, rx) = mpsc::channel();
        *self.shared.engine.lock() = Some(tx);
        self.update(|s| {
            s.phase = Phase::Connected;
            s.url = Some(cfg.url.clone());
            s.last_sync_at = cfg.last_sync_at;
            s.link = None;
            s.error = None;
        });
        let service = self.clone();
        std::thread::spawn(move || {
            let client = Client::new(&cfg.url, Some(token));
            service.run_engine(&client, rx);
        });
    }

    fn run_engine(&self, client: &Client, rx: mpsc::Receiver<Command>) {
        let mut next_sync = Instant::now();
        loop {
            let now = Instant::now();
            match rx.recv_timeout(next_sync.saturating_duration_since(now)) {
                Ok(Command::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => return,
                Ok(Command::Now) => {}
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
            self.update(|s| s.phase = Phase::Syncing);
            match self.sync_round(client) {
                Ok(changed) => {
                    next_sync = Instant::now() + PULL_INTERVAL;
                    let synced_at = now_ms();
                    if let Some(mut cfg) = config(&self.catalog) {
                        cfg.last_sync_at = Some(synced_at);
                        store(&self.catalog, CONFIG_SETTING, &cfg);
                    }
                    if changed {
                        self.catalog.bump_metadata_epoch();
                    }
                    self.update(|s| {
                        s.phase = Phase::Connected;
                        s.last_sync_at = Some(synced_at);
                        s.error = None;
                    });
                }
                Err(error) => {
                    next_sync = Instant::now()
                        + if error.transient() {
                            Duration::from_secs(15)
                        } else {
                            PULL_INTERVAL
                        };
                    if error.unauthorized() {
                        self.update(|s| {
                            s.phase = Phase::SignedOut;
                            s.error = Some(error.message);
                        });
                        return;
                    }
                    self.update(|s| {
                        s.phase = Phase::Error;
                        s.error = Some(error.message);
                    });
                }
            }
        }
    }

    pub(super) fn sync_round(&self, client: &Client) -> Result<bool, super::client::PebblyError> {
        let _guard = self.shared.sync_lock.lock();
        let mut state: StoredState = load(&self.catalog, STATE_SETTING).unwrap_or_default();

        // 1. Watchlist: push any pending edits, then pull remote items.
        let items = if state.pending.is_empty() {
            client.load_watchlist()?
        } else {
            let batch = state.pending.clone();
            let pushed = client.push_watchlist(&batch)?;
            state.pending.retain(|item| {
                !batch.iter().any(|sent| {
                    sent.title.tmdb_id == item.title.tmdb_id
                        && sent.title.media_type == item.title.media_type
                        && sent.in_watchlist == item.in_watchlist
                        && sent.progress_status == item.progress_status
                })
            });
            if state.pending.is_empty() && !pushed.is_empty() {
                pushed
            } else {
                client.load_watchlist()?
            }
        };
        state.items = items;

        // 2. Collections: drain pending collection changes, then fetch latest.
        let mut collections = state.collections.clone();
        loop {
            let next_change = state.collection_queue.first().cloned();
            match client.load_collections(next_change.as_ref()) {
                Ok(latest) => {
                    collections = Some(latest);
                    if next_change.is_some() {
                        state.collection_queue.remove(0);
                    }
                    if state.collection_queue.is_empty() {
                        break;
                    }
                }
                Err(err) if next_change.is_some() && err.terminal_collection_change() => {
                    state.collection_queue.remove(0);
                    if state.collection_queue.is_empty() {
                        collections = client.load_collections(None).ok().or(collections);
                        break;
                    }
                }
                Err(err) if err.status == 404 => break,
                Err(err) => {
                    store(&self.catalog, STATE_SETTING, &state);
                    return Err(err);
                }
            }
        }
        state.collections = collections;

        let changed = self.apply_to_catalog(&mut state);
        store(&self.catalog, STATE_SETTING, &state);
        Ok(changed)
    }

    fn known_tmdb_index(&self) -> HashMap<(PebblyMediaType, i64), Vec<TitleKey>> {
        let mut index: HashMap<(PebblyMediaType, i64), Vec<TitleKey>> = HashMap::new();
        for (key, title) in self.shared.extra_metas.lock().iter() {
            index
                .entry((title.media_type, title.tmdb_id))
                .or_default()
                .push(key.clone());
        }
        let db = self.catalog.db_handle();
        let db = db.lock();
        if let Ok(mut stmt) =
            db.prepare("SELECT title_key, tmdb_id, kind FROM title_metadata WHERE tmdb_id > 0")
        {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                ))
            }) {
                for (raw_key, tmdb_id, kind) in rows.flatten() {
                    if let Some(key) = TitleKey::decode(&raw_key) {
                        let list = index
                            .entry((PebblyMediaType::from_kind(&kind), tmdb_id))
                            .or_default();
                        if !list.contains(&key) {
                            list.push(key);
                        }
                    }
                }
            }
        }
        index
    }

    pub(super) fn apply_to_catalog(&self, state: &mut StoredState) -> bool {
        let index = self.known_tmdb_index();
        let db = self.catalog.db_handle();
        let db = db.lock();
        let mut changed = false;

        // Apply Pebbly watchlist items (Pebbly is source of truth for matched titles).
        for item in &state.items {
            let Some(keys) = index.get(&(item.media_type, item.tmdb_id)) else {
                continue;
            };
            for key in keys {
                let encoded = key.encode();
                if item.in_watchlist {
                    let count = db
                        .execute(
                            "INSERT OR IGNORE INTO marks(title_key, kind, created_at) VALUES (?1, 'watchlist', ?2)",
                            params![encoded, (item.updated_at / 1000).max(now_sec())],
                        )
                        .unwrap_or(0);
                    changed |= count > 0;
                } else {
                    let count = db
                        .execute(
                            "DELETE FROM marks WHERE title_key = ?1 AND kind = 'watchlist'",
                            params![encoded],
                        )
                        .unwrap_or(0);
                    changed |= count > 0;
                }
            }
        }

        // Apply Pebbly collections for mapped / matched titles.
        if let Some(remote_collections) = &state.collections {
            let mut active_pebbly_ids = HashSet::new();
            for col in remote_collections {
                active_pebbly_ids.insert(col.id.clone());
                let local_id = match state.collection_map.get(&col.id).copied() {
                    Some(id)
                        if db
                            .query_row(
                                "SELECT 1 FROM collections WHERE id = ?1",
                                params![id],
                                |_| Ok(()),
                            )
                            .is_ok() =>
                    {
                        let count = db
                            .execute(
                                "UPDATE collections SET name = ?1 WHERE id = ?2 AND name <> ?1",
                                params![col.name, id],
                            )
                            .unwrap_or(0);
                        changed |= count > 0;
                        id
                    }
                    _ => {
                        if db
                            .execute(
                                "INSERT INTO collections(name, created_at) VALUES (?1, ?2)",
                                params![col.name, now_sec()],
                            )
                            .is_err()
                        {
                            continue;
                        }
                        let id = db.last_insert_rowid();
                        state.collection_map.insert(col.id.clone(), id);
                        changed = true;
                        id
                    }
                };
                let mut desired: Vec<String> = Vec::new();
                for entry in &col.items {
                    if let Some(keys) = index.get(&(entry.media_type, entry.tmdb_id)) {
                        for key in keys {
                            let enc = key.encode();
                            if !desired.contains(&enc) {
                                desired.push(enc);
                            }
                        }
                    }
                }
                let existing: Vec<String> = db
                    .prepare("SELECT title_key FROM collection_items WHERE collection_id = ?1")
                    .and_then(|mut s| {
                        s.query_map(params![local_id], |r| r.get(0))
                            .map(|rows| rows.flatten().collect())
                    })
                    .unwrap_or_default();
                for old in &existing {
                    if !desired.contains(old) {
                        let count = db
                            .execute("DELETE FROM collection_items WHERE collection_id = ?1 AND title_key = ?2", params![local_id, old])
                            .unwrap_or(0);
                        changed |= count > 0;
                    }
                }
                for enc in &desired {
                    if !existing.contains(enc) {
                        let count = db
                            .execute(
                                "INSERT OR IGNORE INTO collection_items(collection_id, title_key, added_at) VALUES (?1, ?2, ?3)",
                                params![local_id, enc, now_sec()],
                            )
                            .unwrap_or(0);
                        changed |= count > 0;
                    }
                }
            }
            let stale: Vec<(String, i64)> = state
                .collection_map
                .iter()
                .filter(|(pid, _)| !active_pebbly_ids.contains(*pid))
                .map(|(pid, lid)| (pid.clone(), *lid))
                .collect();
            for (pid, lid) in stale {
                state.collection_map.remove(&pid);
                let count = db
                    .execute("DELETE FROM collections WHERE id = ?1", params![lid])
                    .unwrap_or(0);
                changed |= count > 0;
            }
        }
        changed
    }
}

fn pebbly_title_from_meta(meta: &TitleMeta) -> PebblyTitle {
    PebblyTitle {
        tmdb_id: meta.tmdb_id,
        media_type: PebblyMediaType::from_kind(&meta.kind),
        title: (!meta.name.is_empty()).then(|| meta.name.clone()),
        image: None,
        rating: meta.rating,
        release_date: meta.year.map(|y| format!("{y}-01-01")),
        overview: meta.overview.clone(),
    }
}

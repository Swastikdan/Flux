//! [`SyncService`]: browser sign-in, sign-out, and the background engine
//! that pushes local edits and pulls remote ones on a schedule.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use rusqlite::params;
use serde_json::{json, Value};

use super::client::{normalize_url, Client};
use super::records::{outbox_len, round, seed};
use super::{config, connected_server, load, now_ms, store, Config, State, CONFIG_SETTING, PROTOCOL, STATE_SETTING};
use crate::catalog::Catalog;

/// Progress is saved every few seconds while playing; push it in batches.
const PUSH_DELAY: Duration = Duration::from_secs(5);
const PULL_INTERVAL: Duration = Duration::from_secs(5 * 60);

/// Where sync stands, as the Settings page shows it.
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

/// A browser sign-in waiting for approval.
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

/// What the Settings page draws for sync.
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

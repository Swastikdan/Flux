//! Lists the apps ask for again and again (home, grids, search). A response is
//! kept until something it was built from changes, and a client that already
//! has it gets an empty 304.

use std::collections::HashMap;
use std::sync::Arc;

use axum::body::{Body, Bytes};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::Response;
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::accounts;
use crate::db::{self, Area};
use crate::http::{Ctx, MIN_GZIP, accepts_gzip, api_error, gzip, not_modified};

const MAX_BYTES: usize = 32 * 1024 * 1024;
const SOURCES: [Area; 3] = [Area::Accounts, Area::Activity, Area::Library];

struct Entry {
    versions: db::Versions,
    etag: String,
    plain: Bytes,
    gzip: Option<Bytes>,
}

impl Entry {
    fn new(versions: db::Versions, value: &Value) -> Self {
        let plain = Bytes::from(value.to_string());
        Entry {
            versions,
            etag: format!("W/\"{}\"", &hex::encode(Sha256::digest(&plain))[..24]),
            gzip: (plain.len() as u64 >= MIN_GZIP).then(|| gzip(&plain).into()),
            plain,
        }
    }

    fn size(&self) -> usize {
        self.plain.len() + self.gzip.as_ref().map_or(0, Bytes::len)
    }

    fn respond(&self, ctx: &Ctx) -> Response {
        let response = Response::builder()
            .header(header::ETAG, &self.etag)
            .header(header::CACHE_CONTROL, "private, no-cache")
            .header(header::VARY, "Authorization, Cookie, Accept-Encoding");
        if not_modified(&ctx.headers, &self.etag) {
            return response
                .status(StatusCode::NOT_MODIFIED)
                .body(Body::empty())
                .unwrap();
        }
        let mut response = response
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::empty())
            .unwrap();
        *response.body_mut() = match &self.gzip {
            Some(packed) if accepts_gzip(&ctx.headers) => {
                response
                    .headers_mut()
                    .insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
                Body::from(packed.clone())
            }
            _ => Body::from(self.plain.clone()),
        };
        response
    }
}

/// Responses by account and address.
static ENTRIES: Lazy<Mutex<HashMap<(i64, String), Arc<Entry>>>> = Lazy::new(Default::default);

fn keep(key: (i64, String), entry: Arc<Entry>) {
    let mut entries = ENTRIES.lock();
    entries.remove(&key);
    let size = |entries: &HashMap<_, Arc<Entry>>| entries.values().map(|e| e.size()).sum::<usize>();
    if size(&entries) + entry.size() > MAX_BYTES || entries.len() >= 512 {
        // Activity is counted per account, so only compare the shared areas.
        entries.retain(|_, e| {
            db::same(
                &e.versions,
                &entry.versions,
                &[Area::Accounts, Area::Library],
            )
        });
        if size(&entries) + entry.size() > MAX_BYTES || entries.len() >= 512 {
            entries.clear();
        }
    }
    if entry.size() <= MAX_BYTES {
        entries.insert(key, entry);
    }
}

/// Answer from memory, or run `build` off the async workers and remember it.
/// `build` may only read the database, never files or the clock.
pub(super) async fn respond(
    ctx: Ctx,
    build: impl FnOnce(&Ctx) -> Result<Value, Response> + Send + 'static,
) -> Response {
    let account = ctx.user().map_or(0, |u| u.id);
    let key = (account, ctx.uri.to_string());
    let versions = db::versions_for(account);
    let kept = ENTRIES.lock().get(&key).cloned();
    if let Some(entry) = kept.filter(|e| db::same(&e.versions, &versions, &SOURCES)) {
        return entry.respond(&ctx);
    }
    tokio::task::spawn_blocking(move || match build(&ctx) {
        Ok(value) => {
            let entry = Arc::new(Entry::new(versions, &value));
            // The account may have changed between sign-in check and build.
            if accounts::get(account) == ctx.user() {
                keep(key, entry.clone());
            }
            entry.respond(&ctx)
        }
        Err(response) => response,
    })
    .await
    .unwrap_or_else(|_| api_error("Something went wrong on the server.", 500))
}

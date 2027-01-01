//! Artwork cache: the highest-resolution original of each TMDB image is
//! stored once (deduplicated by hash, indexed in `local_artwork`). The sizes
//! the apps ask for are made with it; any other size is made on demand.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Once};

use futures_util::StreamExt;
use image::{DynamicImage, GenericImageView, ImageFormat, imageops::FilterType};
use once_cell::sync::Lazy;
use sha2::{Digest, Sha256};
use tokio::sync::{Mutex as AsyncMutex, Semaphore};

use crate::db::{self, RowExt};
use crate::{endpoints, paths};

const MAX_PIXELS: u64 = 40_000_000;
const MAX_BYTES: usize = 35 * 1024 * 1024;

#[derive(Clone, Debug)]
pub struct Meta {
    pub original_path: PathBuf,
    pub width: u32,
}

/// One download per URL, or resize per picture, at a time.
static FLIGHTS: Lazy<parking_lot::Mutex<HashMap<String, Arc<AsyncMutex<()>>>>> =
    Lazy::new(Default::default);
static TABLE_READY: Once = Once::new();

fn originals_dir() -> PathBuf {
    paths::artwork_dir().join("originals")
}

fn derived_dir() -> PathBuf {
    paths::artwork_dir().join("derived")
}

fn ensure_table() {
    TABLE_READY.call_once(|| {
        let conn = db::conn();
        let _ = conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS local_artwork (url TEXT PRIMARY KEY, hash TEXT NOT NULL, original_path TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, format TEXT NOT NULL, size_bytes INTEGER NOT NULL);
             CREATE INDEX IF NOT EXISTS local_artwork_hash ON local_artwork(hash);",
        );
    });
}

/// `(canonical original URL, URL as stored)`.
pub fn normalize(url: &str) -> (String, String) {
    let mut u = url.trim().to_string();
    if !u.starts_with("http") {
        let base = endpoints::tmdb_image_base();
        u = format!("{base}{}{}", if u.starts_with('/') { "" } else { "/" }, u);
    }
    static SIZE: Lazy<regex::Regex> =
        Lazy::new(|| regex::Regex::new(r"/t/p/(w\d+|h\d+|original)/").unwrap());
    let canonical = if u.contains("image.tmdb.org/t/p/") {
        SIZE.replace(&u, "/t/p/original/").to_string()
    } else {
        u.clone()
    };
    (canonical, u)
}

pub fn preview_url(url: &str, kind: &str) -> String {
    static SIZE: Lazy<regex::Regex> =
        Lazy::new(|| regex::Regex::new(r"/t/p/(?:w\d+|h\d+|original)/").unwrap());
    if !url.contains("image.tmdb.org/t/p/") {
        return url.to_string();
    }
    let size = if kind == "backdrop" || kind == "logo" {
        "w300"
    } else {
        "w185"
    };
    SIZE.replace(url, format!("/t/p/{size}/").as_str())
        .to_string()
}

pub fn cached(url: &str) -> Option<Meta> {
    ensure_table();
    let (canonical, original) = normalize(url);
    let conn = db::read();
    let row = db::one(
        &conn,
        "SELECT * FROM local_artwork WHERE url = ? OR url = ? LIMIT 1",
        (&canonical, &original),
    )?;
    let path = PathBuf::from(row.str("original_path")?);
    path.is_file().then(|| Meta {
        original_path: path,
        width: row.i64("width").unwrap_or(0) as u32,
    })
}

/// TMDB serves small sizes itself. Until the original is stored, the nearest
/// one at least `width` wide saves downloading and decoding a full-size file.
pub fn sized_url(url: &str, width: u32) -> Option<String> {
    let (canonical, _) = normalize(url);
    let size = [185, 342, 500, 780, 1280]
        .into_iter()
        .find(|w| *w >= width)?;
    canonical
        .contains("image.tmdb.org/t/p/original/")
        .then(|| canonical.replace("/t/p/original/", &format!("/t/p/w{size}/")))
}

struct FlightGuard {
    key: String,
    lock: Option<Arc<AsyncMutex<()>>>,
}

impl Drop for FlightGuard {
    fn drop(&mut self) {
        let mut flights = FLIGHTS.lock();
        // Release our reference under the map lock so concurrent drops cannot
        // both see a waiter and leave an unused entry behind.
        drop(self.lock.take());
        if flights
            .get(&self.key)
            .is_some_and(|lock| Arc::strong_count(lock) == 1)
        {
            flights.remove(&self.key);
        }
    }
}

impl FlightGuard {
    fn new(key: String) -> Self {
        let lock = FLIGHTS.lock().entry(key.clone()).or_default().clone();
        FlightGuard {
            key,
            lock: Some(lock),
        }
    }

    async fn wait(&self) -> Option<tokio::sync::MutexGuard<'_, ()>> {
        Some(self.lock.as_ref()?.lock().await)
    }
}

/// Download and keep the original; `None` when offline or rejected.
pub async fn cache_original(url: &str) -> Option<Meta> {
    if let Some(m) = cached(url) {
        return Some(m);
    }
    let (canonical, original) = normalize(url);
    let flight = FlightGuard::new(canonical.clone());
    let _guard = flight.wait().await?;
    if let Some(m) = cached(url) {
        return Some(m);
    }
    download(&canonical, &original).await
}

async fn download(canonical: &str, original: &str) -> Option<Meta> {
    let mut res = endpoints::client()
        .get(canonical)
        .timeout(endpoints::ARTWORK_TIMEOUT)
        .send()
        .await
        .ok()
        .filter(|r| r.status().is_success())?;
    if !matches!(res.url().scheme(), "http" | "https") {
        return None;
    }
    if res
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|c| !c.to_ascii_lowercase().starts_with("image/"))
    {
        return None;
    }
    if res.content_length().unwrap_or(0) > MAX_BYTES as u64 {
        return None;
    }
    let mut data = Vec::new();
    while let Some(chunk) = res.chunk().await.ok()? {
        if data.len().saturating_add(chunk.len()) > MAX_BYTES {
            return None;
        }
        data.extend_from_slice(&chunk);
    }
    if data.is_empty() {
        return None;
    }
    let permit = DECODERS.acquire().await;
    let (data, format, width, height) = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let fmt = image::guess_format(&data).ok()?;
        let (w, h) = image::ImageReader::with_format(std::io::Cursor::new(&data), fmt)
            .into_dimensions()
            .ok()?;
        if w as u64 * h as u64 > MAX_PIXELS {
            return None;
        }
        let img = image::load_from_memory_with_format(&data, fmt).ok()?;
        let (w, h) = img.dimensions();
        Some((data, fmt, w, h))
    })
    .await
    .ok()??;
    if width as u64 * height as u64 > MAX_PIXELS {
        return None;
    }
    let (ext, name) = match format {
        ImageFormat::Png => ("png", "png"),
        ImageFormat::WebP => ("webp", "webp"),
        _ => ("jpg", "jpeg"),
    };
    let hash = hex::encode(Sha256::digest(&data))[..32].to_string();
    let _ = tokio::fs::create_dir_all(originals_dir()).await;
    let path = originals_dir().join(format!("{hash}.{ext}"));
    if !path.is_file() {
        let tmp = originals_dir().join(format!("{hash}.{}.tmp", uuid::Uuid::new_v4().simple()));
        if tokio::fs::write(&tmp, &data).await.is_ok() {
            if tokio::fs::rename(&tmp, &path).await.is_err() {
                let _ = tokio::fs::remove_file(&tmp).await;
                return None;
            }
        } else {
            return None;
        }
    }
    {
        let conn = db::conn();
        for u in [canonical, original] {
            db::exec(
                &conn,
                "INSERT OR REPLACE INTO local_artwork (url, hash, original_path, width, height, format, size_bytes) VALUES (?, ?, ?, ?, ?, ?, ?)",
                rusqlite::params![
                    u,
                    hash,
                    path.to_string_lossy(),
                    width,
                    height,
                    name,
                    data.len() as i64
                ],
            );
        }
    }
    Some(Meta {
        original_path: path,
        width,
    })
}

fn stem(original: &Path, width: u32, variant: Option<&str>) -> String {
    let base = original
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    // Stored originals are named by content. Files beside media are not, and
    // two folders may hold different pictures with the same name and date.
    let suffix = variant
        .map(|v| {
            let folder = hex::encode(Sha256::digest(original.to_string_lossy().as_bytes()));
            format!("_{v}_{}", &folder[..16])
        })
        .unwrap_or_default();
    format!("{base}{suffix}_w{width}")
}

fn derived(stem: &str) -> Option<PathBuf> {
    ["jpg", "png"]
        .iter()
        .map(|ext| derived_dir().join(format!("{stem}.{ext}")))
        .find(|p| p.is_file())
}

/// Shrink in two steps: a cheap average to twice the size, then a sharp filter
/// over the few pixels left.
fn shrink(img: &DynamicImage, width: u32) -> DynamicImage {
    let height = |w: u32| {
        (img.height() as f64 * w as f64 / img.width() as f64)
            .round()
            .max(1.0) as u32
    };
    if img.width() >= width * 3 {
        img.thumbnail_exact(width * 2, height(width * 2))
            .resize_exact(width, height(width), FilterType::CatmullRom)
    } else {
        img.resize_exact(width, height(width), FilterType::CatmullRom)
    }
}

fn save(img: &DynamicImage, stem: &str) -> Option<PathBuf> {
    std::fs::create_dir_all(derived_dir()).ok()?;
    let alpha = img.color().has_alpha();
    let ext = if alpha { "png" } else { "jpg" };
    let path = derived_dir().join(format!("{stem}.{ext}"));
    let tmp = derived_dir().join(format!(
        "{stem}.{}.tmp.{ext}",
        uuid::Uuid::new_v4().simple()
    ));
    let saved = if alpha {
        img.save_with_format(&tmp, ImageFormat::Png).is_ok()
    } else {
        std::fs::File::create(&tmp).ok().is_some_and(|file| {
            let mut writer = std::io::BufWriter::new(file);
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut writer, 86)
                .encode_image(&img.to_rgb8())
                .is_ok()
        })
    };
    if !saved || std::fs::rename(&tmp, &path).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return None;
    }
    Some(path)
}

/// Decoded originals are large, so only a few are in memory at once.
static DECODERS: Lazy<Semaphore> = Lazy::new(|| {
    Semaphore::new(
        std::thread::available_parallelism()
            .map_or(4, |n| n.get())
            .min(8),
    )
});

/// Make the missing `widths` of one original, largest first, with one decode.
async fn resize(original: &Path, widths: &[u32], variant: Option<&str>) {
    let flight = FlightGuard::new(original.to_string_lossy().into_owned());
    let _guard = flight.wait().await;
    let mut missing: Vec<(u32, String)> = widths
        .iter()
        .map(|w| (*w, stem(original, *w, variant)))
        .filter(|(_, stem)| derived(stem).is_none())
        .collect();
    missing.sort_by_key(|(width, _)| std::cmp::Reverse(*width));
    let Some((largest, _)) = missing.first() else {
        return;
    };
    // A stored size well above the request decodes faster than the original.
    let source = SHARED_SOURCES
        .iter()
        .filter(|w| **w >= largest * 2)
        .find_map(|w| derived(&stem(original, *w, variant)))
        .unwrap_or_else(|| original.to_path_buf());
    // Held by the decode itself, which goes on if the request is dropped.
    let permit = DECODERS.acquire().await;
    let _ = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let img = image::open(source).ok()?;
        let mut made: Vec<DynamicImage> = Vec::new();
        for (width, stem) in missing {
            if width >= img.width() {
                continue;
            }
            // Half of an already shrunk size or less loses nothing visible.
            let from = made.iter().rev().find(|m| m.width() >= width * 2);
            let smaller = shrink(from.unwrap_or(&img), width);
            save(&smaller, &stem)?;
            made.push(smaller);
        }
        Some(())
    })
    .await;
}

/// A resized copy at `width`, or the original when it is already smaller.
pub async fn derivative(original: &Path, width: u32, variant: Option<&str>) -> PathBuf {
    let stem = stem(original, width, variant);
    if let Some(path) = derived(&stem) {
        return path;
    }
    resize(original, &[width], variant).await;
    derived(&stem).unwrap_or_else(|| original.to_path_buf())
}

pub fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("avif") => "image/avif",
        _ => "image/jpeg",
    }
}

/// Sizes the web, TV and phone apps ask for, made as soon as the original is
/// stored so the first look at a page finds them ready.
fn sizes(kind: &str) -> &'static [u32] {
    match kind {
        "backdrop" => &[1600, 1280, 780, 480],
        "poster" => &[780, 500, 342],
        "logo" => &[600, 500],
        "thumb" => &[500, 300],
        _ => &[300],
    }
}

/// Sizes good enough to make smaller ones from, smallest first.
const SHARED_SOURCES: [u32; 3] = [780, 1280, 1600];

async fn prepare(url: &str, kind: &str) -> bool {
    let Some(meta) = cache_original(url).await else {
        return false;
    };
    let widths: Vec<u32> = sizes(kind)
        .iter()
        .copied()
        .filter(|w| *w < meta.width)
        .collect();
    resize(&meta.original_path, &widths, None).await;
    true
}

/// Store an original and its sizes after the response that needed it.
pub fn prepare_later(url: String, kind: String) {
    static QUEUED: Lazy<parking_lot::Mutex<HashSet<String>>> = Lazy::new(Default::default);
    static WORKERS: Semaphore = Semaphore::const_new(3);
    if !QUEUED.lock().insert(url.clone()) {
        return;
    }
    tokio::spawn(async move {
        let _permit = WORKERS.acquire().await;
        prepare(&url, &kind).await;
        QUEUED.lock().remove(&url);
    });
}

/// Pre-cache an item's (and its children's) artwork and cast photos.
pub async fn prefetch_item(item_id: i64) {
    let (art, cast) = {
        let conn = db::read();
        (
            db::all(
                &conn,
                "SELECT kind, url FROM artwork WHERE (item_id = ? OR item_id IN (SELECT id FROM items WHERE parent_id = ?)) AND source = 'tmdb'",
                (item_id, item_id),
            ),
            db::all(
                &conn,
                "SELECT p.profile_path FROM item_people ip JOIN people p ON p.id = ip.person_id WHERE ip.item_id = ? AND p.profile_path IS NOT NULL LIMIT 12",
                [item_id],
            ),
        )
    };
    for a in art {
        prepare(
            &a.str("url").unwrap_or_default(),
            &a.str("kind").unwrap_or_default(),
        )
        .await;
    }
    for c in cast {
        prepare(&c.str("profile_path").unwrap_or_default(), "person").await;
    }
}

/// Background pass caching every TMDB image not yet on disk.
pub async fn cache_missing() -> (usize, usize) {
    let tasks: Vec<(String, String)> = {
        let conn = db::read();
        let mut t: Vec<(String, String)> = db::all(
            &conn,
            "SELECT kind, url FROM artwork WHERE source = 'tmdb'",
            [],
        )
        .iter()
        .map(|a| {
            (
                a.str("url").unwrap_or_default(),
                a.str("kind").unwrap_or_default(),
            )
        })
        .collect();
        t.extend(
            db::all(
                &conn,
                "SELECT profile_path FROM people WHERE profile_path IS NOT NULL",
                [],
            )
            .iter()
            .filter_map(|p| p.str("profile_path"))
            .map(|p| (p, "person".to_string())),
        );
        t
    };
    // Leave cores free for playback and requests while this runs.
    let width = std::thread::available_parallelism()
        .map_or(2, |n| n.get() / 2)
        .clamp(1, 4);
    let results: Vec<bool> = futures_util::stream::iter(tasks)
        .map(|(url, kind)| async move { prepare(&url, &kind).await })
        .buffer_unordered(width)
        .collect()
        .await;
    let ok = results.iter().filter(|ready| **ready).count();
    (ok, results.len() - ok)
}

pub fn storage_stats() -> serde_json::Value {
    let scan = |dir: PathBuf| {
        std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| e.metadata().ok())
            .filter(|m| m.is_file())
            .fold((0u64, 0u64), |(c, b), m| (c + 1, b + m.len()))
    };
    let (oc, ob) = scan(originals_dir());
    let (dc, dbytes) = scan(derived_dir());
    serde_json::json!({ "originalsCount": oc, "originalsBytes": ob, "derivedCount": dc, "derivedBytes": dbytes, "totalBytes": ob + dbytes })
}

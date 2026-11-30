//! Library scanner: walks each root, probes new or changed files with
//! ffprobe, and builds movie / series / season / episode items. Unchanged,
//! already-matched files are skipped; a complete walk prunes missing files.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, UNIX_EPOCH};

use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::json;
use tokio::sync::broadcast;
use tokio::task::JoinSet;

use crate::db::{self, RowExt};
use crate::parse::{self, Parsed};
use crate::{config, logger, matcher, media};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub scan_id: i64,
    pub status: String,
    pub library_id: Option<i64>,
    pub library_name: Option<String>,
    pub files_seen: i64,
    pub files_updated: i64,
    pub issues: i64,
    pub current_file: Option<String>,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub error: Option<String>,
}

static START: Mutex<()> = Mutex::new(());
static RUNNING: AtomicBool = AtomicBool::new(false);
static QUEUED: Lazy<Mutex<HashSet<i64>>> = Lazy::new(Default::default);
pub static CURRENT: Lazy<Mutex<Option<Progress>>> = Lazy::new(Default::default);
pub static EVENTS: Lazy<broadcast::Sender<Progress>> = Lazy::new(|| broadcast::channel(256).0);

fn publish(p: &Progress) {
    *CURRENT.lock() = Some(p.clone());
    let _ = EVENTS.send(p.clone());
}

pub fn all_library_ids() -> Vec<i64> {
    let conn = db::conn();
    db::all(&conn, "SELECT id FROM libraries", []).iter().map(|r| r.id()).collect()
}

/// Start scanning; queues the libraries when a scan is already running.
pub fn start(library_ids: Vec<i64>) -> Option<i64> {
    let _start = START.lock();
    if RUNNING.swap(true, Ordering::SeqCst) {
        QUEUED.lock().extend(library_ids);
        return CURRENT.lock().as_ref().map(|p| p.scan_id);
    }
    let started_at = logger::now_iso();
    let scan_id = {
        let conn = db::conn();
        db::exec(&conn, "INSERT INTO scans (library_ids, status, started_at) VALUES (?, 'running', ?)", (json!(library_ids).to_string(), &started_at));
        conn.last_insert_rowid()
    };
    tokio::spawn(async move {
        run(scan_id, started_at, library_ids).await;
        RUNNING.store(false, Ordering::SeqCst);
        let next: Vec<i64> = QUEUED.lock().drain().collect();
        if !next.is_empty() {
            start(next);
        }
    });
    Some(scan_id)
}

pub fn is_running() -> bool {
    RUNNING.load(Ordering::SeqCst)
}

pub fn try_idle() -> Option<parking_lot::MutexGuard<'static, ()>> {
    let guard = START.try_lock()?;
    (!is_running()).then_some(guard)
}

/// Re-scan every library every 15 minutes, starting two minutes after boot.
pub fn start_periodic() {
    tokio::spawn(async {
        tokio::time::sleep(Duration::from_secs(120)).await;
        loop {
            if !all_library_ids().is_empty() && !RUNNING.load(Ordering::SeqCst) {
                logger::write("info", "scanner", "starting scheduled library scan", None);
                start(all_library_ids());
            }
            tokio::time::sleep(Duration::from_secs(15 * 60)).await;
        }
    });
}

async fn run(scan_id: i64, started_at: String, library_ids: Vec<i64>) {
    let progress = Arc::new(Mutex::new(Progress {
        scan_id,
        status: "running".into(),
        library_id: None,
        library_name: None,
        files_seen: 0,
        files_updated: 0,
        issues: 0,
        current_file: None,
        started_at,
        finished_at: None,
        error: None,
    }));
    publish(&progress.lock());
    crate::optimize::pause("scan");
    let concurrency = config::get().probe_concurrency.clamp(1, 16) as usize;
    let mut removed_total = 0usize;

    for library_id in library_ids {
        let (name, kind, roots) = {
            let conn = db::conn();
            let Some(lib) = db::one(&conn, "SELECT id, name, type FROM libraries WHERE id = ?", [library_id]) else { continue };
            let roots: Vec<String> = db::all(&conn, "SELECT path FROM library_paths WHERE library_id = ?", [library_id]).iter().filter_map(|r| r.str("path")).collect();
            (lib.str("name").unwrap_or_default(), lib.str("type").unwrap_or_else(|| "movies".into()), roots)
        };
        {
            let mut p = progress.lock();
            p.library_id = Some(library_id);
            p.library_name = Some(name);
            publish(&p);
        }
        let issues_before = progress.lock().issues;
        let mut complete = true;
        let mut seen: HashSet<String> = HashSet::new();
        let mut tasks = JoinSet::new();
        for root in &roots {
            if std::fs::symlink_metadata(root).is_err() {
                complete = false;
                logger::write("error", "scanner", "root unavailable, keeping records", Some(json!({ "root": root })));
                continue;
            }
            for entry in walkdir::WalkDir::new(root).follow_links(true).into_iter().filter_entry(|e| {
                !(e.file_type().is_dir() && e.depth() > 0 && {
                    let n = e.file_name().to_string_lossy();
                    parse::is_extra_folder(&n) || n == ".flux"
                })
            }) {
                let entry = match entry {
                    Ok(e) => e,
                    Err(err) => {
                        logger::write("warn", "scanner", "unreadable folder skipped", Some(json!({ "message": err.to_string() })));
                        progress.lock().issues += 1;
                        continue;
                    }
                };
                if !entry.file_type().is_file() || !parse::is_video(entry.path()) {
                    continue;
                }
                let path = entry.path().to_path_buf();
                seen.insert(path.to_string_lossy().into_owned());
                {
                    let mut p = progress.lock();
                    p.files_seen += 1;
                    p.current_file = path.strip_prefix(root).ok().map(|r| r.to_string_lossy().into_owned());
                    publish(&p);
                }
                if tasks.len() == concurrency && let Some(Err(err)) = tasks.join_next().await {
                    record_worker_failure(&progress, err);
                }
                let (progress, kind, roots) = (progress.clone(), kind.clone(), roots.clone());
                tasks.spawn(async move {
                    match process_file(&path, &kind, &roots, library_id).await {
                        Ok(changed) => {
                            let mut p = progress.lock();
                            if changed {
                                p.files_updated += 1;
                            }
                            publish(&p);
                        }
                        Err(err) => {
                            logger::write("error", "scanner", "file failed", Some(json!({ "path": path, "message": err.to_string() })));
                            let mut p = progress.lock();
                            p.issues += 1;
                            publish(&p);
                        }
                    }
                });
            }
        }
        while let Some(result) = tasks.join_next().await {
            if let Err(err) = result {
                record_worker_failure(&progress, err);
            }
        }
        crate::hydrate::missing_episodes(None).await;
        if !roots.is_empty() && complete && progress.lock().issues == issues_before {
            let removed = remove_missing(library_id, &seen);
            if removed > 0 {
                logger::write("info", "scanner", "removed missing media records", Some(json!({ "libraryId": library_id, "count": removed })));
            }
            removed_total += removed;
        }
    }

    crate::optimize::resume("scan");
    let mut p = progress.lock().clone();
    p.status = "done".into();
    p.finished_at = Some(logger::now_iso());
    {
        let conn = db::conn();
        db::exec(&conn, "UPDATE scans SET status='done', files_seen=?, files_updated=?, issues=?, finished_at=? WHERE id=?", (p.files_seen, p.files_updated, p.issues, &p.finished_at, scan_id));
        if p.files_updated > 0 || removed_total > 0 {
            crate::search::rebuild(&conn);
        }
    }
    crate::trickplay::enqueue_missing(false);
    logger::write("info", "scanner", "scan complete", Some(json!({ "files": p.files_seen, "updated": p.files_updated, "issues": p.issues })));
    publish(&p);
    tokio::spawn(async {
        tokio::time::sleep(Duration::from_secs(5)).await;
        crate::tmdb::prune_cache();
        crate::skip_segments::refresh_missing().await;
        crate::artwork::cache_missing().await;
    });
}

fn record_worker_failure(progress: &Mutex<Progress>, err: tokio::task::JoinError) {
    logger::write("error", "scanner", "file worker failed", Some(json!({ "message": err.to_string() })));
    let mut p = progress.lock();
    p.issues += 1;
    publish(&p);
}

pub fn mtime_ms(meta: &std::fs::Metadata) -> i64 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn range_tag(p: &Parsed) -> Option<String> {
    let e = p.episode?;
    let s = p.season.unwrap_or(0);
    Some(match p.episode_end {
        Some(end) => format!("S{s:02}E{e:02}-E{end:02}"),
        None => format!("S{s:02}E{e:02}"),
    })
}

async fn process_file(path: &Path, kind: &str, roots: &[String], library_id: i64) -> anyhow::Result<bool> {
    let meta = tokio::fs::metadata(path).await?;
    let (size, mtime) = (meta.len() as i64, mtime_ms(&meta));
    let path_str = path.to_string_lossy().into_owned();
    let parsed = parse::parse_path(path, kind, roots);
    let folder_key = if kind == "movies" { parse::movie_folder_key(path, roots) } else { parse::tv_series_folder_key(path, roots) };

    let (existing, previous) = {
        let conn = db::conn();
        let existing = db::one(&conn, "SELECT * FROM media_files WHERE path = ?", [&path_str]);
        let previous = existing.as_ref().and_then(|e| e.i64("item_id")).and_then(|id| db::one(&conn, "SELECT match_status, folder_key, tmdb_id, kind FROM items WHERE id=?", [id]));
        (existing, previous)
    };
    let same = existing.as_ref().is_some_and(|e| e.i64("size") == Some(size) && e.i64("mtime") == Some(mtime));
    let probed = same && existing.as_ref().and_then(|e| e.str("analysis_status")).as_deref() == Some("probed");
    if probed
        && previous.as_ref().and_then(|p| p.str("match_status")).as_deref() == Some("matched")
        && existing.as_ref().and_then(|e| e.str("folder_key")).as_deref() == Some(folder_key.as_str())
        && previous.as_ref().and_then(|p| p.str("folder_key")).as_deref() == Some(folder_key.as_str())
        && (previous.as_ref().and_then(|p| p.str("kind")).as_deref() != Some("episode") || previous.as_ref().and_then(|p| p.i64("tmdb_id")).is_some())
    {
        return Ok(false);
    }

    let nfo_id = read_nfo_id(path.parent()).or_else(|| read_nfo_id(path.parent().and_then(Path::parent)));
    let file_id = {
        let conn = db::conn();
        match &existing {
            Some(e) => {
                db::exec(&conn, "UPDATE media_files SET size=?, mtime=?, unavailable=0, folder_key=?, episode_range=? WHERE id=?", (size, mtime, &folder_key, range_tag(&parsed), e.id()));
                e.id()
            }
            None => {
                conn.execute("INSERT INTO media_files (library_id, path, folder_key, size, mtime, episode_range) VALUES (?,?,?,?,?,?)", (library_id, &path_str, &folder_key, size, mtime, range_tag(&parsed)))?;
                conn.last_insert_rowid()
            }
        }
    };

    if !probed {
        match media::probe(path, Duration::from_secs(60)).await {
            Ok(facts) => {
                store_probe(file_id, &facts);
                if !facts.subtitles.is_empty() {
                    let row = { let conn = db::conn(); db::one(&conn, "SELECT * FROM media_files WHERE id = ?", [file_id]) };
                    if let Some(row) = row {
                        tokio::spawn(async move { crate::subtitles::cache_embedded(&row).await });
                    }
                }
            }
            Err(err) => {
                let conn = db::conn();
                db::exec(&conn, "UPDATE media_files SET analysis_status='analysis_failed', analysis_error=? WHERE id=?", (err.to_string(), file_id));
                logger::write("warn", "media", "probe failed", Some(json!({ "path": path_str, "message": err.to_string() })));
            }
        }
    }
    ensure_items(file_id, path, kind, library_id, &parsed, &folder_key, existing.as_ref().and_then(|e| e.i64("item_id")), nfo_id).await;
    Ok(true)
}

/// Persist one probe result.
pub fn store_probe(file_id: i64, facts: &media::Probe) {
    let conn = db::conn();
    let v = facts.video.clone().unwrap_or_default();
    let has_video = facts.video.is_some();
    db::exec(
        &conn,
        "UPDATE media_files SET container=?, duration=?, bitrate=?, video_codec=?, video_profile=?, width=?, height=?, fps=?, hdr=?,
           audio_json=?, subtitles_json=?, chapters_json=?, analysis_status='probed', analysis_error=NULL, probed_at=? WHERE id=?",
        rusqlite::params![
            facts.container,
            facts.duration,
            facts.bitrate,
            v.codec,
            v.profile,
            has_video.then_some(v.width),
            has_video.then_some(v.height),
            v.fps,
            v.hdr,
            serde_json::to_string(&facts.audio).unwrap_or_else(|_| "[]".into()),
            serde_json::to_string(&facts.subtitles).unwrap_or_else(|_| "[]".into()),
            serde_json::to_string(&facts.chapters).unwrap_or_else(|_| "[]".into()),
            logger::now_iso(),
            file_id
        ],
    );
}

fn read_nfo_id(dir: Option<&Path>) -> Option<i64> {
    static TMDB: Lazy<regex::Regex> = Lazy::new(|| regex::Regex::new(r"(?i)<tmdbid>\s*(\d+)\s*</tmdbid>").unwrap());
    static UNIQUE: Lazy<regex::Regex> = Lazy::new(|| regex::Regex::new(r#"(?i)<uniqueid[^>]*type=["']tmdb["'][^>]*>\s*(\d+)\s*</uniqueid>"#).unwrap());
    let entry = std::fs::read_dir(dir?).ok()?.flatten().find(|e| e.file_name().to_string_lossy().to_lowercase().ends_with(".nfo"))?;
    let text = std::fs::read_to_string(entry.path()).ok()?;
    TMDB.captures(&text).or_else(|| UNIQUE.captures(&text)).and_then(|c| c[1].parse().ok())
}

pub fn series_dir(path: &Path) -> PathBuf {
    let parent = path.parent().unwrap_or(path);
    let name = parent.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if parse::season_number_from_folder(&name).is_some() { parent.parent().unwrap_or(parent).to_path_buf() } else { parent.to_path_buf() }
}

#[allow(clippy::too_many_arguments)]
async fn ensure_items(file_id: i64, path: &Path, kind: &str, library_id: i64, parsed: &Parsed, folder_key: &str, old_item: Option<i64>, nfo_id: Option<i64>) {
    if kind == "movies" {
        let Some(item) = ensure_title(library_id, "movie", folder_key, parsed) else { return };
        {
            let conn = db::conn();
            db::exec(&conn, "UPDATE media_files SET item_id=? WHERE id=?", (item.0, file_id));
            if let Some(old) = old_item.filter(|o| *o != item.0) {
                db::exec(&conn, "DELETE FROM items WHERE id=? AND kind='movie' AND folder_key='.' AND NOT EXISTS (SELECT 1 FROM media_files WHERE item_id=?)", (old, old));
            }
        }
        if item.1 {
            matcher::match_item(item.0, "movie", parsed, path, nfo_id).await;
        }
        attach_local_artwork(item.0, path.parent().unwrap_or(path), None);
        return;
    }
    let Some(series) = ensure_title(library_id, "series", folder_key, parsed) else { return };
    {
        let conn = db::conn();
        db::exec(&conn, "UPDATE media_files SET item_id=? WHERE id=?", (series.0, file_id));
    }
    if series.1 {
        matcher::match_item(series.0, "series", parsed, path, nfo_id).await;
    }
    let sdir = series_dir(path);
    attach_local_artwork(series.0, &sdir, None);
    let season_number = parsed.season.unwrap_or(0);
    let season = ensure_season(series.0, season_number, parsed.year);
    attach_local_artwork(season, &sdir, Some(season_number));
    if let Some(episode) = parsed.episode {
        if let Some(ep) = ensure_episode(series.0, season_number, episode, &parsed.title) {
            let needs = {
                let conn = db::conn();
                db::exec(&conn, "UPDATE media_files SET item_id=? WHERE id=?", (ep, file_id));
                db::one(&conn, "SELECT tmdb_id FROM items WHERE id=?", [ep]).and_then(|r| r.i64("tmdb_id")).is_none()
            };
            if needs {
                let series_id = series.0;
                tokio::spawn(async move { crate::hydrate::episode_item(ep, series_id, season_number, episode).await });
            }
        }
        let end = parsed.episode_end.map(|e| e.min(episode + 9)).unwrap_or(episode);
        for n in episode + 1..=end {
            ensure_episode(series.0, season_number, n, &parsed.title);
        }
    }
}

/// Returns `(item id, needs matching)`.
fn ensure_title(library_id: i64, kind: &str, folder_key: &str, parsed: &Parsed) -> Option<(i64, bool)> {
    let conn = db::conn();
    if let Some(row) = db::one(&conn, "SELECT id, name, year, locked, match_status FROM items WHERE library_id=? AND kind=? AND folder_key=?", (library_id, kind, folder_key)) {
        let mut renamed = false;
        if !row.truthy("locked")
            && row.str("match_status").as_deref() != Some("matched")
            && (row.str("name").as_deref() != Some(parsed.title.as_str()) || row.i64("year") != parsed.year)
        {
            // A parser update must reach titles that were already scanned.
            // Matched and locked items keep their TMDB/manual identity.
            db::exec(
                &conn,
                "UPDATE items SET name=?, sort_title=?, year=?, match_status='unmatched', reason=NULL, score=NULL, tmdb_id=NULL, tmdb_type=NULL, matched_by=NULL WHERE id=?",
                (&parsed.title, parse::normalize_title(&parsed.title), parsed.year, row.id()),
            );
            renamed = true;
        }
        let needs = renamed || (!row.truthy("locked") && row.str("match_status").as_deref() != Some("matched"));
        return Some((row.id(), needs));
    }
    conn.execute(
        "INSERT INTO items (library_id, kind, folder_key, name, sort_title, year) VALUES (?,?,?,?,?,?)",
        (library_id, kind, folder_key, &parsed.title, parse::normalize_title(&parsed.title), parsed.year),
    )
    .ok()?;
    Some((conn.last_insert_rowid(), true))
}

fn ensure_season(series: i64, number: i64, year: Option<i64>) -> i64 {
    let conn = db::conn();
    if let Some(row) = db::one(&conn, "SELECT id FROM items WHERE parent_id=? AND kind='season' AND season_number=?", (series, number)) {
        return row.id();
    }
    let name = format!("Season {number}");
    db::exec(
        &conn,
        "INSERT INTO items (library_id, parent_id, kind, name, sort_title, season_number, year) SELECT library_id, id, 'season', ?, ?, ?, ? FROM items WHERE id=?",
        (&name, parse::normalize_title(&name), number, year, series),
    );
    conn.last_insert_rowid()
}

fn ensure_episode(series: i64, season: i64, episode: i64, series_title: &str) -> Option<i64> {
    let conn = db::conn();
    if let Some(row) = db::one(&conn, "SELECT id, tmdb_id FROM items WHERE parent_id=? AND kind='episode' AND season_number=? AND episode_number=?", (series, season, episode)) {
        return Some(row.id());
    }
    let name = format!("S{season:02}E{episode:02}");
    db::exec(
        &conn,
        "INSERT INTO items (library_id, parent_id, kind, name, sort_title, season_number, episode_number, match_status, matched_by)
         SELECT library_id, id, 'episode', ?, ?, ?, ?, 'matched', 'series' FROM items WHERE id=?",
        (&name, parse::normalize_title(&format!("{series_title} {name}")), season, episode, series),
    );
    db::one(&conn, "SELECT id FROM items WHERE parent_id=? AND kind='episode' AND season_number=? AND episode_number=?", (series, season, episode)).map(|r| r.id())
}

/// Sidecar poster/fanart/logo images; only fills kinds without artwork.
pub fn attach_local_artwork(item: i64, dir: &Path, season: Option<i64>) {
    let conn = db::conn();
    let have: HashSet<String> = db::all(&conn, "SELECT kind FROM artwork WHERE item_id=?", [item]).iter().filter_map(|r| r.str("kind")).collect();
    let specs: [(&str, Vec<String>); 3] = [
        ("poster", match season {
            Some(n) => vec![format!("season{n:02}-poster.jpg"), format!("season{n:02}-poster.png")],
            None => vec!["poster.jpg".into(), "folder.jpg".into(), "poster.png".into(), "folder.png".into()],
        }),
        ("backdrop", vec!["fanart.jpg".into(), "backdrop.jpg".into(), "fanart.png".into(), "backdrop.png".into()]),
        ("logo", vec!["logo.png".into(), "logo.jpg".into()]),
    ];
    for (kind, files) in specs {
        if have.contains(kind) {
            continue;
        }
        if let Some(found) = files.iter().map(|f| dir.join(f)).find(|p| p.is_file()) {
            db::exec(&conn, "INSERT INTO artwork (item_id, kind, source, url) VALUES (?,?,'local',?)", (item, kind, found.to_string_lossy()));
        }
    }
}

/// Drop records (and their caches) for files absent from a complete walk.
fn remove_missing(library_id: i64, seen: &HashSet<String>) -> usize {
    let mut conn = db::conn();
    let missing: Vec<(i64, Option<String>)> = db::all(&conn, "SELECT id, path, optimized_path FROM media_files WHERE library_id = ?", [library_id])
        .iter()
        .filter(|r| !seen.contains(&r.str("path").unwrap_or_default()))
        .map(|r| (r.id(), r.str("optimized_path")))
        .collect();
    if missing.is_empty() {
        return 0;
    }
    let optimized_root = crate::paths::optimized_dir();
    for (_, prepared) in &missing {
        if let Some(p) = prepared.as_deref().map(PathBuf::from).filter(|p| p.starts_with(&optimized_root)) {
            let _ = std::fs::remove_file(p);
        }
    }
    let Ok(tx) = conn.transaction() else { return 0 };
    for (id, _) in &missing {
        let _ = tx.execute("DELETE FROM media_files WHERE id = ?", [id]);
    }
    let _ = tx.execute_batch(&format!(
        "DELETE FROM items WHERE library_id = {library_id} AND kind IN ('movie','episode') AND NOT EXISTS (SELECT 1 FROM media_files WHERE item_id = items.id);
         DELETE FROM items WHERE library_id = {library_id} AND kind = 'season' AND NOT EXISTS (SELECT 1 FROM items child WHERE child.parent_id = items.id);
         DELETE FROM items WHERE library_id = {library_id} AND kind = 'series' AND NOT EXISTS (SELECT 1 FROM items child WHERE child.parent_id = items.id) AND NOT EXISTS (SELECT 1 FROM media_files WHERE item_id = items.id);
         DELETE FROM people WHERE NOT EXISTS (SELECT 1 FROM item_people WHERE person_id = people.id);"
    ));
    let _ = tx.commit();
    missing.len()
}

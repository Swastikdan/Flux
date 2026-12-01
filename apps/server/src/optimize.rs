//! Prepared playback: files a browser cannot play directly are remuxed or
//! transcoded into cached fast-start MP4s when playback requests them.
//! Per-language copies let browser viewers switch audio tracks.

use std::collections::{HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::Notify;
use std::sync::Arc;

use crate::encoder::Encoder;

use crate::db::{self, Row, RowExt};
use crate::{config, logger, media, paths, playback, subtitles, trash};

// --- decision ----------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct Plan {
    pub mode: &'static str,
    pub video_copy: bool,
    pub audio_copy: bool,
    pub audio_bitrate: Option<i64>,
}

fn h264_copyable(row: &Row) -> bool {
    let profile = row.str("video_profile").unwrap_or_default().to_lowercase();
    playback::canonical_codec(row.str("video_codec").as_deref()).as_deref() == Some("h264")
        && !["high 10", "high 4:2:2", "high 4:4:4"].iter().any(|p| profile.contains(p))
}

fn audio_tracks(row: &Row) -> Vec<Value> {
    row.str("audio_json").and_then(|a| serde_json::from_str(&a).ok()).unwrap_or_default()
}

pub fn preferred_audio_bitrate(channels: Option<i64>) -> i64 {
    if channels.is_some_and(|c| c > 2) { 384_000 } else { 256_000 }
}

/// Plan a browser-compatible MP4 after playback has requested preparation.
pub fn decide(row: &Row) -> Result<Plan, String> {
    let (path, reason) = playback::classify(row, None);
    if path == "unsupported" {
        return Err(reason);
    }
    let tracks = audio_tracks(row);
    let first_codec = playback::canonical_codec(tracks.first().and_then(|t| t["codec"].as_str()));
    let video_copy = h264_copyable(row);
    let has_audio = !tracks.is_empty();
    let audio_copy = has_audio && matches!(first_codec.as_deref(), Some("aac") | Some("mp3"));
    let channels = tracks.first().and_then(|t| t["channels"].as_i64());
    if video_copy && (audio_copy || !has_audio) {
        return Ok(Plan { mode: "remux", video_copy: true, audio_copy: true, audio_bitrate: None });
    }
    if video_copy {
        return Ok(Plan { mode: "transcode", video_copy: true, audio_copy: false, audio_bitrate: Some(preferred_audio_bitrate(channels)) });
    }
    Ok(Plan {
        mode: "transcode",
        video_copy: false,
        audio_copy,
        audio_bitrate: (!audio_copy).then(|| preferred_audio_bitrate(channels)),
    })
}

fn output_path(row: &Row, suffix: &str) -> PathBuf {
    let name = format!("{}-{}{suffix}.mp4", row.id(), row.i64("mtime").unwrap_or(0));
    paths::optimized_dir().join(name)
}

/// The prepared fast-start copy, when it matches the current source.
pub fn usable_path(row: &Row) -> Option<PathBuf> {
    let path = PathBuf::from(row.str("optimized_path")?);
    if row.i64("optimized_mtime").is_some_and(|m| Some(m) != row.i64("mtime")) {
        return None;
    }
    std::fs::metadata(&path).ok().filter(|m| m.is_file() && m.len() > 0).map(|_| path)
}

pub fn usable_variant(row: &Row, index: i64) -> Option<PathBuf> {
    if index <= 0 {
        return None;
    }
    let conn = db::conn();
    let v = db::one(&conn, "SELECT * FROM media_audio_variants WHERE file_id = ? AND audio_index = ?", (row.id(), index))?;
    if v.str("status").as_deref() != Some("done") || v.i64("source_mtime") != row.i64("mtime") {
        return None;
    }
    let path = PathBuf::from(v.str("path")?);
    std::fs::metadata(&path).ok().filter(|m| m.is_file() && m.len() > 0).map(|_| path)
}

// --- queue state -------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Job {
    File(i64),
    Variant(i64, i64),
}

#[derive(Default)]
struct State {
    queue: VecDeque<Job>,
    current: Option<Job>,
    progress: f64,
    speed: Option<f64>,
    eta: Option<i64>,
    pause: HashSet<String>,
    cancel: bool,
}

static QUEUE_WRITES: Mutex<()> = Mutex::new(());
static STATE: Lazy<Mutex<State>> = Lazy::new(Default::default);
static WAKE: Lazy<Arc<Notify>> = Lazy::new(|| Arc::new(Notify::new()));

fn file_row(id: i64) -> Option<Row> {
    let conn = db::conn();
    db::one(&conn, "SELECT * FROM media_files WHERE id = ?", [id])
}

fn mark(file_id: i64, status: &str, patch: &[(&str, Value)]) {
    let mut sql = String::from("UPDATE media_files SET optimized_status = ?");
    let mut params: Vec<rusqlite::types::Value> = vec![rusqlite::types::Value::Text(status.into())];
    for (k, v) in patch {
        sql.push_str(&format!(", {k} = ?"));
        params.push(json_to_sql(v));
    }
    sql.push_str(" WHERE id = ?");
    params.push(rusqlite::types::Value::Integer(file_id));
    db::exec(&db::conn(), &sql, rusqlite::params_from_iter(params.iter()));
}

fn json_to_sql(v: &Value) -> rusqlite::types::Value {
    use rusqlite::types::Value as V;
    match v {
        Value::Null => V::Null,
        Value::Bool(b) => V::Integer(*b as i64),
        Value::Number(n) => n.as_i64().map(V::Integer).unwrap_or_else(|| V::Real(n.as_f64().unwrap_or(0.0))),
        Value::String(s) => V::Text(s.clone()),
        other => V::Text(other.to_string()),
    }
}

fn set_variant(row: &Row, index: i64, status: &str, patch: &[(&str, Value)]) {
    let conn = db::conn();
    db::exec(&conn, "INSERT OR IGNORE INTO media_audio_variants (file_id, audio_index, source_mtime, status) VALUES (?, ?, ?, ?)", (row.id(), index, row.i64("mtime").unwrap_or(0), status));
    let mut sql = String::from("UPDATE media_audio_variants SET source_mtime = ?, status = ?");
    let mut params: Vec<rusqlite::types::Value> = vec![rusqlite::types::Value::Integer(row.i64("mtime").unwrap_or(0)), rusqlite::types::Value::Text(status.into())];
    for (k, v) in patch {
        sql.push_str(&format!(", {k} = ?"));
        params.push(json_to_sql(v));
    }
    sql.push_str(", updated_at = datetime('now') WHERE file_id = ? AND audio_index = ?");
    params.push(rusqlite::types::Value::Integer(row.id()));
    params.push(rusqlite::types::Value::Integer(index));
    db::exec(&conn, &sql, rusqlite::params_from_iter(params.iter()));
}

pub fn try_pause_for_trickplay() -> bool {
    let mut state = STATE.lock();
    if state.current.is_some()
        || state.pause.contains("scan")
        || state.pause.contains("reset")
        || (state.pause.is_empty() && !state.queue.is_empty())
    {
        return false;
    }
    state.pause.insert("trickplay".into());
    true
}

pub fn trickplay_should_yield() -> bool {
    let state = STATE.lock();
    state.pause.contains("scan") || state.pause.contains("reset") || (state.pause.len() == 1 && !state.queue.is_empty())
}

pub struct ResetPause;

pub fn try_pause_for_reset() -> Option<ResetPause> {
    let _writes = QUEUE_WRITES.lock();
    let mut state = STATE.lock();
    if state.current.is_some() || !state.pause.insert("reset".into()) {
        return None;
    }
    Some(ResetPause)
}

impl ResetPause {
    pub fn discard_pending(&self) {
        let mut state = STATE.lock();
        state.queue.clear();
    }
}

impl Drop for ResetPause {
    fn drop(&mut self) {
        resume("reset");
    }
}

pub fn pause(reason: &str) {
    STATE.lock().pause.insert(reason.into());
}

pub fn resume(reason: &str) {
    let resumed = STATE.lock().pause.remove(reason);
    if resumed {
        kick();
    }
}

/// Stop the running encode and hold the queue until resumed.
pub fn cancel_all() {
    let mut s = STATE.lock();
    s.pause.insert("manual".into());
    if s.current.is_some() {
        s.cancel = true;
    }
}

/// Queue preparation when a browser needs a compatible stream.
pub fn enqueue(file_id: i64) {
    let _writes = QUEUE_WRITES.lock();
    let job = Job::File(file_id);
    {
        let s = STATE.lock();
        if s.pause.contains("reset") || s.current == Some(job) || s.queue.contains(&job) {
            return;
        }
    }
    let Some(row) = file_row(file_id) else { return };
    if row.truthy("unavailable") || row.str("analysis_status").as_deref() != Some("probed") || usable_path(&row).is_some() {
        return;
    }
    mark(file_id, "queued", &[("optimized_progress", json!(0)), ("optimized_error", Value::Null), ("optimized_speed", Value::Null), ("optimized_eta_seconds", Value::Null)]);
    STATE.lock().queue.push_back(job);
    kick();
}

/// Queue a copy for one audio language because a viewer selected it.
pub fn enqueue_variant(file_id: i64, index: i64) {
    let _writes = QUEUE_WRITES.lock();
    if STATE.lock().pause.contains("reset") {
        return;
    }
    let Some(row) = file_row(file_id) else { return };
    if row.truthy("unavailable") || row.str("analysis_status").as_deref() != Some("probed") || index < 1 || index as usize >= audio_tracks(&row).len() || usable_variant(&row, index).is_some() {
        return;
    }
    let job = Job::Variant(file_id, index);
    {
        let s = STATE.lock();
        if s.current == Some(job) || s.queue.contains(&job) {
            return;
        }
    }
    let conn = db::conn();
    let recent_fail = db::one(&conn, "SELECT 1 AS x FROM media_audio_variants WHERE file_id = ? AND audio_index = ? AND status = 'failed' AND updated_at > datetime('now', '-30 seconds')", (file_id, index)).is_some();
    drop(conn);
    if recent_fail {
        return;
    }
    set_variant(&row, index, "queued", &[("progress", json!(0)), ("eta_seconds", Value::Null), ("error", Value::Null), ("path", Value::Null), ("size", Value::Null)]);
    STATE.lock().queue.push_back(job);
    kick();
}

fn kick() {
    WAKE.notify_one();
}

/// The queue runner; started once at boot.
pub fn start() {
    {
        let conn = db::conn();
        db::exec(&conn, "UPDATE media_files SET optimized_status = 'none', optimized_progress = NULL, optimized_speed = NULL, optimized_eta_seconds = NULL, optimized_started_at = NULL WHERE optimized_status IN ('running','queued')", []);
        db::exec(&conn, "UPDATE media_audio_variants SET status = 'none', progress = NULL, eta_seconds = NULL, error = NULL WHERE status IN ('running','queued')", []);
    }
    let _ = std::fs::create_dir_all(paths::optimized_dir());
    for entry in std::fs::read_dir(paths::optimized_dir()).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().ends_with(".part") {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    tokio::spawn(async {
        loop {
            let next = {
                let _writes = QUEUE_WRITES.lock();
                let mut s = STATE.lock();
                let playback_during_scan = s.pause.len() == 1 && s.pause.contains("scan");
                if (!s.pause.is_empty() && !playback_during_scan) || s.current.is_some() {
                    None
                } else {
                    let job = s.queue.pop_front();
                    if let Some(j) = job {
                        s.current = Some(j);
                        s.cancel = false;
                        s.progress = 0.0;
                        s.speed = None;
                        s.eta = None;
                    }
                    job
                }
            };
            let Some(job) = next else {
                WAKE.notified().await;
                continue;
            };
            let result = match job {
                Job::File(id) => prepare_file(id).await,
                Job::Variant(id, index) => prepare_variant(id, index).await,
            };
            let cancelled = STATE.lock().cancel;
            match (&result, cancelled) {
                (Err(_), true) => {
                    STATE.lock().queue.push_front(job);
                    match job {
                        Job::File(id) => mark(id, "queued", &[("optimized_progress", json!(0)), ("optimized_speed", Value::Null), ("optimized_eta_seconds", Value::Null)]),
                        Job::Variant(id, index) => {
                            if let Some(row) = file_row(id) {
                                set_variant(&row, index, "queued", &[("progress", json!(0)), ("eta_seconds", Value::Null)]);
                            }
                        }
                    }
                }
                (Err(e), false) => {
                    logger::write("error", "optimizer", "job failed", Some(json!({ "job": format!("{job:?}"), "message": e.to_string() })));
                    match job {
                        Job::File(id) => mark(id, "failed", &[("optimized_error", json!(e.to_string())), ("optimized_progress", Value::Null), ("optimized_speed", Value::Null), ("optimized_eta_seconds", Value::Null), ("optimized_at", json!(logger::now_iso()))]),
                        Job::Variant(id, index) => {
                            if let Some(row) = file_row(id) {
                                set_variant(&row, index, "failed", &[("error", json!(e.to_string())), ("progress", Value::Null), ("eta_seconds", Value::Null)]);
                            }
                        }
                    }
                }
                _ => {}
            }
            if result.is_ok() {
                prune_cache(job);
            }
            let mut s = STATE.lock();
            s.current = None;
            s.cancel = false;
        }
    });
}

// --- running jobs --------------------------------------------------------------------

fn encoder_threads() -> usize {
    if let Some(n) = std::env::var("FLUX_ENCODE_THREADS").ok().and_then(|v| v.parse::<usize>().ok()).filter(|n| *n >= 1) {
        return n.min(16);
    }
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    cores.saturating_sub(1).clamp(1, 8)
}

struct Encode<'a> {
    source: &'a Path,
    output: &'a Path,
    plan: &'a Plan,
    audio_index: Option<i64>,
    duration: Option<f64>,
    source_size: u64,
}

pub fn encode_args(plan: &Plan, audio_index: Option<i64>, encoder: Encoder) -> Vec<String> {
    let mut a = vec!["-map".into(), "0:v:0?".into(), "-map".into(), audio_index.map(|i| format!("0:a:{i}")).unwrap_or_else(|| "0:a:0?".into())];
    let threads = encoder.profile.threads(encoder_threads()).to_string();
    if plan.video_copy {
        a.extend(["-c:v".into(), "copy".into()]);
    } else if let Some(hardware) = encoder.hardware_quality_args() {
        a.extend(hardware);
    } else {
        a.extend(["-c:v".into(), "libx264".into(), "-threads:v".into(), threads, "-preset".into(), encoder.profile.x264_preset().into(), "-pix_fmt".into(), "yuv420p".into(), "-crf".into(), "16".into()]);
    }
    if plan.audio_copy {
        a.extend(["-c:a".into(), "copy".into()]);
    } else {
        a.extend(["-c:a".into(), "aac".into(), "-b:a".into(), plan.audio_bitrate.unwrap_or(256_000).to_string()]);
    }
    a.extend(["-sn", "-dn", "-map_metadata", "-1"].map(String::from));
    a
}

fn args_for(e: &Encode, part: &Path, encoder: Encoder) -> Vec<String> {
    let mut a = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y"].map(String::from).to_vec();
    a.extend(encoder.input_args());
    a.push("-i".into());
    a.push(e.source.to_string_lossy().into_owned());
    a.extend(encode_args(e.plan, e.audio_index, encoder));
    a.extend(["-movflags", "+faststart", "-progress", "pipe:1", "-nostats", "-f", "mp4"].map(String::from));
    a.push(part.to_string_lossy().into_owned());
    a
}

/// Run FFmpeg, reporting progress; returns Err on failure or cancellation.
async fn run_ffmpeg(args: &[String], e: &Encode<'_>, part: &Path, mut report: impl FnMut(f64, Option<f64>, Option<i64>)) -> anyhow::Result<()> {
    let ffmpeg = media::ffmpeg().ok_or_else(|| anyhow::anyhow!("FFmpeg is not available on this machine"))?;
    let mut child = tokio::process::Command::new(ffmpeg).args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true).spawn()?;
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut stderr = child.stderr.take().unwrap();
    let err_task = tokio::spawn(async move {
        use tokio::io::AsyncReadExt;
        let mut buf = String::new();
        let _ = stderr.read_to_string(&mut buf).await;
        buf.chars().take(4000).collect::<String>()
    });
    let (mut decoded, mut speed, mut last) = (0.0f64, None::<f64>, Instant::now() - Duration::from_secs(1));
    loop {
        if STATE.lock().cancel {
            let _ = child.kill().await;
            anyhow::bail!("Preparation was preempted");
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_millis(250)) => continue,
            line = lines.next_line() => {
                let Ok(Some(line)) = line else { break };
                let (key, raw) = line.trim().split_once('=').unwrap_or((line.trim(), ""));
                match key {
                    "out_time_us" | "out_time_ms" => if let Ok(us) = raw.parse::<f64>() { decoded = decoded.max(us / 1_000_000.0) },
                    "speed" => if let Ok(s) = raw.trim_end_matches('x').parse::<f64>() { if s > 0.0 { speed = Some(s) } },
                    _ => continue,
                }
                if last.elapsed() < Duration::from_millis(400) { continue; }
                last = Instant::now();
                let fraction = match e.duration.filter(|d| *d > 0.0) {
                    Some(d) => decoded / d,
                    None => std::fs::metadata(part).map(|m| m.len() as f64 / e.source_size.max(1) as f64).unwrap_or(0.0),
                };
                let eta = match (e.duration, speed) { (Some(d), Some(s)) if d > 0.0 => Some(((d - decoded) / s).max(0.0).round() as i64), _ => None };
                report(fraction.clamp(0.0, 0.99), speed.map(|s| (s * 100.0).round() / 100.0), eta);
            }
        }
    }
    let status = child.wait().await?;
    if STATE.lock().cancel {
        anyhow::bail!("Preparation was preempted");
    }
    if !status.success() {
        let message = err_task.await.unwrap_or_default();
        anyhow::bail!(if message.trim().is_empty() { format!("FFmpeg exited {:?}", status.code()) } else { message.trim().to_string() });
    }
    Ok(())
}

async fn convert(e: &Encode<'_>, mut report: impl FnMut(f64, Option<f64>, Option<i64>)) -> anyhow::Result<u64> {
    let part = PathBuf::from(format!("{}.part", e.output.display()));
    let mut encoder = Encoder::current();
    if e.plan.mode == "remux" || e.plan.video_copy {
        encoder = encoder.software();
    }
    let result = async {
        if let Err(err) = run_ffmpeg(&args_for(e, &part, encoder), e, &part, &mut report).await {
            if encoder.hardware.is_none() || STATE.lock().cancel {
                return Err(err);
            }
            crate::encoder::hardware_failed(encoder);
            logger::write("warn", "optimizer", "hardware preparation unavailable; using software", Some(json!({ "message": err.to_string() })));
            run_ffmpeg(&args_for(e, &part, encoder.software()), e, &part, &mut report).await?;
        }
        if let Some(expected) = e.duration.filter(|d| *d > 0.0) {
            if let Ok(probe) = media::probe(&part, Duration::from_secs(60)).await {
                if probe.duration.is_some_and(|actual| actual < expected - (expected * 0.01).max(1.0)) {
                    anyhow::bail!("Prepared file is shorter than the source; verification failed");
                }
            }
        }
        let size = std::fs::metadata(&part)?.len();
        anyhow::ensure!(size > 0, "prepared file is empty");
        std::fs::rename(&part, e.output)?;
        Ok(size)
    }
    .await;
    if result.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    result
}

fn mtime_ms(meta: &std::fs::Metadata) -> i64 {
    meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

async fn prepare_file(file_id: i64) -> anyhow::Result<()> {
    let Some(row) = file_row(file_id) else { return Ok(()) };
    if row.truthy("unavailable") {
        mark(file_id, "skipped", &[("optimized_error", json!("Source file is unavailable"))]);
        return Ok(());
    }
    let source = PathBuf::from(row.str("path").unwrap_or_default());
    let Ok(meta) = std::fs::metadata(&source) else {
        mark(file_id, "failed", &[("optimized_error", json!("Source file is missing")), ("optimized_progress", Value::Null), ("optimized_at", json!(logger::now_iso()))]);
        return Ok(());
    };
    if Some(meta.len() as i64) != row.i64("size") || Some(mtime_ms(&meta)) != row.i64("mtime") {
        mark(file_id, "none", &[("optimized_error", Value::Null), ("optimized_progress", Value::Null)]);
        return Ok(());
    }
    if let Some(existing) = usable_path(&row) {
        mark(file_id, "done", &[("optimized_path", json!(existing.to_string_lossy())), ("optimized_progress", json!(1)), ("optimized_error", Value::Null)]);
        return Ok(());
    }
    let plan = match decide(&row) {
        Ok(p) => p,
        Err(reason) => {
            mark(file_id, "skipped", &[("optimized_path", Value::Null), ("optimized_size", Value::Null), ("optimized_progress", Value::Null), ("optimized_mtime", json!(row.i64("mtime"))), ("optimized_at", json!(logger::now_iso())), ("optimized_error", json!(reason))]);
            return Ok(());
        }
    };
    let output = output_path(&row, "");
    let needed = (meta.len() as f64 * if plan.mode == "remux" { 1.05 } else { 1.6 }) as u64 + 256 * 1024 * 1024;
    if trash::free_bytes(output.parent().unwrap_or(Path::new("/"))).is_some_and(|free| free < needed) {
        mark(file_id, "failed", &[("optimized_error", json!("Not enough free disk space to prepare this file")), ("optimized_progress", Value::Null), ("optimized_at", json!(logger::now_iso()))]);
        return Ok(());
    }
    let previous = row.str("optimized_path").map(PathBuf::from);
    logger::write("info", "optimizer", "preparing file", Some(json!({ "fileId": file_id, "mode": plan.mode, "videoCopy": plan.video_copy, "audioCopy": plan.audio_copy })));
    mark(file_id, "running", &[("optimized_mode", json!(plan.mode)), ("optimized_progress", json!(0)), ("optimized_error", Value::Null), ("optimized_speed", Value::Null), ("optimized_eta_seconds", Value::Null), ("optimized_started_at", json!(logger::now_iso()))]);
    let encode = Encode { source: &source, output: &output, plan: &plan, audio_index: None, duration: row.f64("duration"), source_size: meta.len() };
    let mut last = Instant::now() - Duration::from_secs(2);
    let size = convert(&encode, |progress, speed, eta| {
        {
            let mut s = STATE.lock();
            s.progress = progress;
            s.speed = speed;
            s.eta = eta;
        }
        if last.elapsed() >= Duration::from_millis(900) {
            last = Instant::now();
            db::exec(&db::conn(), "UPDATE media_files SET optimized_progress = ?, optimized_speed = ?, optimized_eta_seconds = ? WHERE id = ?", rusqlite::params![progress, speed, eta, file_id]);
        }
    })
    .await
    .inspect_err(|_| {
        let _ = std::fs::remove_file(&output);
    })?;
    if let Some(prev) = previous.filter(|p| *p != output && p.starts_with(paths::optimized_dir())) {
        trash::remove_prepared(&prev);
    }
    mark(
        file_id,
        "done",
        &[
            ("optimized_path", json!(output.to_string_lossy())),
            ("optimized_mode", json!(plan.mode)),
            ("optimized_size", json!(size)),
            ("optimized_mtime", json!(row.i64("mtime"))),
            ("optimized_progress", json!(1)),
            ("optimized_speed", Value::Null),
            ("optimized_eta_seconds", Value::Null),
            ("optimized_started_at", Value::Null),
            ("optimized_at", json!(logger::now_iso())),
            ("optimized_error", Value::Null),
        ],
    );
    if row.str("subtitles_json").is_some_and(|s| s != "[]") {
        tokio::spawn(async move { subtitles::cache_embedded(&row).await });
    }
    Ok(())
}

pub fn variant_plan(row: &Row, index: i64) -> Plan {
    let video_copy = h264_copyable(row);
    let track = audio_tracks(row).get(index as usize).cloned().unwrap_or_default();
    let audio_copy = matches!(playback::canonical_codec(track["codec"].as_str()).as_deref(), Some("aac") | Some("mp3"));
    Plan {
        mode: if video_copy && audio_copy { "remux" } else { "transcode" },
        video_copy,
        audio_copy,
        audio_bitrate: (!audio_copy).then(|| preferred_audio_bitrate(track["channels"].as_i64())),
    }
}

async fn prepare_variant(file_id: i64, index: i64) -> anyhow::Result<()> {
    let Some(row) = file_row(file_id) else { return Ok(()) };
    let source = PathBuf::from(row.str("path").unwrap_or_default());
    let meta = std::fs::metadata(&source).map_err(|_| anyhow::anyhow!("Source file is missing"))?;
    anyhow::ensure!(audio_tracks(&row).get(index as usize).is_some(), "That audio track no longer exists");
    let plan = variant_plan(&row, index);
    let output = output_path(&row, &format!("-a{index}"));
    let previous = db::one(&db::conn(), "SELECT path FROM media_audio_variants WHERE file_id = ? AND audio_index = ?", (file_id, index)).and_then(|r| r.str("path"));
    set_variant(&row, index, "running", &[("progress", json!(0)), ("eta_seconds", Value::Null), ("error", Value::Null), ("path", Value::Null), ("size", Value::Null)]);
    let encode = Encode { source: &source, output: &output, plan: &plan, audio_index: Some(index), duration: row.f64("duration"), source_size: meta.len() };
    let mut last = Instant::now() - Duration::from_secs(2);
    let size = convert(&encode, |progress, _speed, eta| {
        if last.elapsed() >= Duration::from_millis(900) {
            last = Instant::now();
            db::exec(&db::conn(), "UPDATE media_audio_variants SET progress = ?, eta_seconds = ?, updated_at = datetime('now') WHERE file_id = ? AND audio_index = ?", rusqlite::params![progress, eta, file_id, index]);
        }
    })
    .await
    .inspect_err(|_| {
        let _ = std::fs::remove_file(&output);
    })?;
    if let Some(prev) = previous.map(PathBuf::from).filter(|p| *p != output && p.starts_with(paths::optimized_dir())) {
        trash::remove_prepared(&prev);
    }
    set_variant(&row, index, "done", &[("progress", json!(1)), ("eta_seconds", Value::Null), ("path", json!(output.to_string_lossy())), ("size", json!(size)), ("error", Value::Null)]);
    Ok(())
}

const CACHE_ENTRIES: &str = "
    SELECT id AS file_id, 0 AS audio_index, optimized_path AS path, optimized_size AS size, optimized_at AS updated_at
    FROM media_files WHERE optimized_status = 'done' AND optimized_path IS NOT NULL
    UNION ALL
    SELECT file_id, audio_index, path, size, updated_at
    FROM media_audio_variants WHERE status = 'done' AND path IS NOT NULL";

/// Evict older central copies, keeping active titles and the just-prepared output available.
fn prune_cache(prepared: Job) {
    let _writes = QUEUE_WRITES.lock();
    let cap = config::get().optimize_max_cache_gb as u64 * 1024 * 1024 * 1024;
    let cache_dir = paths::optimized_dir();
    let conn = db::conn();
    let rows = db::all(&conn, &format!("SELECT * FROM ({CACHE_ENTRIES}) ORDER BY datetime(updated_at), file_id, audio_index"), []);
    let entries: Vec<_> = rows.iter().filter_map(|row| {
        let path = PathBuf::from(row.str("path")?);
        path.starts_with(&cache_dir).then_some((row, path))
    }).collect();
    let mut total: u64 = entries.iter().map(|(row, _)| row.i64("size").unwrap_or(0) as u64).sum();
    if total <= cap {
        return;
    }
    let active: HashSet<_> = db::all(
        &conn,
        "SELECT DISTINCT file_id FROM playback_sessions WHERE status IN ('playing', 'paused')
         AND updated_at > datetime('now', '-3 minutes')",
        [],
    ).iter().filter_map(|row| row.i64("file_id")).collect();
    for (row, path) in entries {
        if total <= cap {
            break;
        }
        let Some(file_id) = row.i64("file_id") else { continue };
        let audio = row.i64("audio_index").unwrap_or(0);
        let job = if audio == 0 { Job::File(file_id) } else { Job::Variant(file_id, audio) };
        if job == prepared || active.contains(&file_id) {
            continue;
        }
        if !trash::remove_prepared(&path) && path.exists() {
            continue;
        }
        total = total.saturating_sub(row.i64("size").unwrap_or(0) as u64);
        match job {
            Job::File(id) => {
                db::exec(&conn, "UPDATE media_files SET optimized_status = 'none', optimized_path = NULL,
                    optimized_size = NULL, optimized_progress = NULL, optimized_speed = NULL,
                    optimized_eta_seconds = NULL, optimized_error = NULL WHERE id = ?", [id]);
            }
            Job::Variant(id, index) => {
                db::exec(&conn, "DELETE FROM media_audio_variants WHERE file_id = ? AND audio_index = ?", (id, index));
            }
        }
    }
}

/// Delete every prepared copy; originals are untouched.
pub fn clear_cache() -> usize {
    let conn = db::conn();
    let mut removed = 0;
    for r in db::all(&conn, "SELECT optimized_path AS p FROM media_files WHERE optimized_path IS NOT NULL UNION ALL SELECT path AS p FROM media_audio_variants WHERE path IS NOT NULL", []) {
        if r.str("p").is_some_and(|p| trash::remove_prepared(Path::new(&p))) {
            removed += 1;
        }
    }
    for e in std::fs::read_dir(paths::optimized_dir()).into_iter().flatten().flatten() {
        let n = e.file_name().to_string_lossy().into_owned();
        if (n.ends_with(".mp4") || n.ends_with(".part")) && std::fs::remove_file(e.path()).is_ok() {
            removed += 1;
        }
    }
    db::exec(&conn, "UPDATE media_files SET optimized_status = 'none', optimized_path = NULL, optimized_size = NULL, optimized_progress = NULL, optimized_error = NULL, optimized_speed = NULL, optimized_eta_seconds = NULL, optimized_started_at = NULL, optimized_mtime = NULL", []);
    db::exec(&conn, "DELETE FROM media_audio_variants", []);
    removed
}

// --- views ----------------------------------------------------------------------------

fn queue_position(file_id: i64) -> Option<usize> {
    let s = STATE.lock();
    if s.current == Some(Job::File(file_id)) {
        return Some(0);
    }
    s.queue.iter().position(|j| *j == Job::File(file_id)).map(|i| i + 1)
}

pub fn view(row: &Row) -> Value {
    let status = row.str("optimized_status").unwrap_or_else(|| "none".into());
    json!({
        "status": status,
        "mode": row.str("optimized_mode"),
        "progress": row.f64("optimized_progress"),
        "size": row.i64("optimized_size"),
        "error": row.str("optimized_error"),
        "speed": row.f64("optimized_speed"),
        "etaSeconds": row.f64("optimized_eta_seconds"),
        "queuePosition": if status == "queued" { queue_position(row.id()).map(|p| json!(p)).unwrap_or(Value::Null) } else { Value::Null },
    })
}

pub fn variant_view(row: &Row, index: i64) -> Value {
    let v = db::one(&db::conn(), "SELECT * FROM media_audio_variants WHERE file_id = ? AND audio_index = ?", (row.id(), index));
    json!({
        "audioIndex": index,
        "status": v.as_ref().and_then(|v| v.str("status")).unwrap_or_else(|| "none".into()),
        "mode": variant_plan(row, index).mode,
        "progress": v.as_ref().and_then(|v| v.f64("progress")),
        "size": v.as_ref().and_then(|v| v.i64("size")),
        "error": v.as_ref().and_then(|v| v.str("error")),
        "speed": Value::Null,
        "etaSeconds": v.as_ref().and_then(|v| v.f64("eta_seconds")),
        "queuePosition": Value::Null,
    })
}

pub fn status(include_files: bool) -> Value {
    let (running, paused, manual, queued, current) = {
        let s = STATE.lock();
        let current = match s.current {
            Some(Job::File(id)) => json!({ "fileId": id, "progress": s.progress, "speed": s.speed, "etaSeconds": s.eta }),
            _ => Value::Null,
        };
        (s.current.is_some(), !s.pause.is_empty(), s.pause.contains("manual"), s.queue.len(), current)
    };
    let conn = db::conn();
    let mut counts = serde_json::Map::new();
    for k in ["none", "queued", "running", "done", "failed", "skipped"] {
        counts.insert(k.into(), json!(0));
    }
    for r in db::all(&conn, "SELECT optimized_status AS status, COUNT(*) AS n FROM media_files GROUP BY optimized_status", []) {
        counts.insert(r.str("status").unwrap_or_else(|| "none".into()), json!(r.i64("n").unwrap_or(0)));
    }
    let replaced = db::one(&conn, "SELECT COUNT(*) AS n FROM media_files WHERE optimized_status = 'skipped' AND optimized_error LIKE 'Original replaced with the prepared MP4%'", []).and_then(|r| r.i64("n")).unwrap_or(0);
    let skipped = counts.get("skipped").and_then(Value::as_i64).unwrap_or(0);
    counts.insert("replaced".into(), json!(replaced));
    counts.insert("skipped".into(), json!((skipped - replaced).max(0)));
    let cache = db::one(&conn, &format!("SELECT SUM(size) AS bytes FROM ({CACHE_ENTRIES})"), []).and_then(|r| r.i64("bytes")).unwrap_or(0);
    let mut out = json!({
        "enabled": true, "running": running, "paused": paused, "manuallyPaused": manual, "queued": queued, "current": current,
        "counts": counts, "cacheBytes": cache, "cacheDir": paths::optimized_dir(), "storage": "data",
    });
    if include_files {
        out["files"] = json!(db::all(
            &conn,
            "SELECT f.id, f.path, f.size, f.optimized_path, f.optimized_size, f.optimized_mtime, COALESCE(i.name, f.path) AS title
             FROM media_files f LEFT JOIN items i ON i.id = f.item_id WHERE f.optimized_status = 'done' ORDER BY f.id ASC",
            [],
        )
        .iter()
        .map(|r| json!({ "id": r.id(), "path": r.str("path"), "optimizedPath": r.str("optimized_path"), "size": r.i64("size"), "optimizedSize": r.i64("optimized_size").unwrap_or(0), "mtime": r.i64("optimized_mtime"), "title": r.str("title") }))
        .collect::<Vec<_>>());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Map;

    fn row(container: &str, video: &str, profile: &str, audio: &str) -> Row {
        let mut m = Map::new();
        m.insert("container".into(), json!(container));
        m.insert("video_codec".into(), json!(video));
        m.insert("video_profile".into(), json!(profile));
        m.insert("audio_json".into(), json!(format!("[{{\"codec\":\"{audio}\",\"channels\":6}}]")));
        m
    }

    #[test]
    fn decisions() {
        assert_eq!(decide(&row("matroska", "h264", "High", "aac")).unwrap().mode, "remux");
        let ac3 = decide(&row("matroska", "h264", "High", "ac3")).unwrap();
        assert!(ac3.video_copy && !ac3.audio_copy && ac3.mode == "transcode");
        let hevc = decide(&row("matroska", "hevc", "Main 10", "aac")).unwrap();
        assert!(!hevc.video_copy && hevc.audio_copy);
        let ten_bit = decide(&row("matroska", "h264", "High 10", "aac")).unwrap();
        assert!(!ten_bit.video_copy);
        // A browser without VP9 can request conversion even when the default classifier supports it.
        assert!(!decide(&row("webm", "vp9", "Profile 0", "opus")).unwrap().video_copy);
    }
}

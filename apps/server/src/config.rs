//! `config.json` in the data directory, read once and rewritten atomically.
//! The field names and defaults match the Bun server so the file is shared.

use std::fs;
use std::path::PathBuf;

use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{APP_VERSION, paths};

fn d_version() -> String { APP_VERSION.into() }
fn d_port() -> u16 { 8765 }
fn d_bind() -> String { "127.0.0.1".into() }
fn d_log() -> String { "info".into() }
fn d_lang() -> String { "en-US".into() }
fn d_audio() -> String { "en".into() }
fn d_region() -> String { "US".into() }
fn d_true() -> bool { true }
const DEFAULT_PLAYBACK_CACHE_GB: u32 = 10;
fn d_playback_cache() -> u32 { DEFAULT_PLAYBACK_CACHE_GB }
fn d_probe() -> u32 { 4 }
fn d_prefetch() -> u32 { 3 }
fn d_prefetch_mb() -> u32 { 100 }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    #[serde(default = "d_version")]
    pub version: String,
    #[serde(default = "d_port")]
    pub port: u16,
    #[serde(default = "d_bind")]
    pub bind_address: String,
    #[serde(default = "d_log")]
    pub log_level: String,
    #[serde(default = "d_lang")]
    pub metadata_language: String,
    #[serde(default = "d_audio")]
    pub preferred_audio_language: String,
    #[serde(default = "d_region")]
    pub metadata_region: String,
    #[serde(default)]
    pub skip_segments_enabled: bool,
    #[serde(default)]
    pub prepare_before_playing: bool,
    #[serde(default = "d_playback_cache")]
    pub optimize_max_cache_gb: u32,
    #[serde(default = "d_true")]
    pub move_originals_to_trash: bool,
    #[serde(default = "d_probe")]
    pub probe_concurrency: u32,
    #[serde(default)]
    pub tmdb_token: String,
    #[serde(default)]
    pub note: String,
    #[serde(default = "d_prefetch")]
    pub prefetch_max_concurrent: u32,
    #[serde(default = "d_prefetch_mb")]
    pub prefetch_max_cache_mb: u32,
}

impl Default for Config {
    fn default() -> Self {
        serde_json::from_value(json!({})).expect("defaults")
    }
}

static CONFIG: RwLock<Option<Config>> = RwLock::new(None);

fn file() -> PathBuf {
    paths::data_dir().join("config.json")
}

pub fn env_token() -> Option<String> {
    ["FLUX_TMDB_TOKEN", "VITE_PUBLIC_TMDB_ACCESS_TOKEN", "TMDB_TOKEN"]
        .iter()
        .find_map(|k| std::env::var(k).ok().filter(|v| !v.is_empty()))
}

/// TMDB read token baked in by release builds, used when neither settings nor
/// the environment supply one.
pub fn bundled_token() -> Option<&'static str> {
    option_env!("FLUX_TMDB_TOKEN").map(str::trim).filter(|t| !t.is_empty())
}

/// The token metadata lookups use: settings, then environment, then bundled.
pub fn tmdb_token(cfg: &Config) -> Option<String> {
    Some(cfg.tmdb_token.clone())
        .filter(|t| !t.is_empty())
        .or_else(env_token)
        .or_else(|| bundled_token().map(String::from))
}

pub fn init() -> anyhow::Result<Config> {
    fs::create_dir_all(paths::data_dir())?;
    let mut cfg: Config = fs::read_to_string(file())
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();
    cfg.probe_concurrency = cfg.probe_concurrency.clamp(1, 16);
    if cfg.optimize_max_cache_gb == 0 {
        cfg.optimize_max_cache_gb = DEFAULT_PLAYBACK_CACHE_GB;
    }
    let needs_token = cfg.tmdb_token.is_empty() && env_token().is_some();
    if needs_token {
        cfg.tmdb_token = env_token().unwrap_or_default();
    }
    *CONFIG.write() = Some(cfg.clone());
    if needs_token {
        write(&cfg)?;
    }
    Ok(cfg)
}

pub fn get() -> Config {
    if let Some(cfg) = CONFIG.read().clone() {
        return cfg;
    }
    init().unwrap_or_default()
}

fn write(cfg: &Config) -> anyhow::Result<()> {
    let path = file();
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(cfg)?)?;
    fs::rename(tmp, path)?;
    Ok(())
}

/// Merge a JSON patch (camelCase keys) and persist it.
pub fn save(patch: &Value) -> anyhow::Result<Config> {
    let mut merged = serde_json::to_value(get())?;
    if let (Some(base), Some(patch)) = (merged.as_object_mut(), patch.as_object()) {
        for (k, v) in patch {
            base.insert(k.clone(), v.clone());
        }
    }
    let mut cfg: Config = serde_json::from_value(merged)?;
    if cfg.optimize_max_cache_gb == 0 {
        cfg.optimize_max_cache_gb = DEFAULT_PLAYBACK_CACHE_GB;
    }
    write(&cfg)?;
    *CONFIG.write() = Some(cfg.clone());
    Ok(cfg)
}

/// Browser-safe settings: the TMDB token is replaced by whether it is set.
pub fn redacted(cfg: &Config) -> Value {
    let mut view = serde_json::to_value(cfg).unwrap_or_default();
    if let Some(obj) = view.as_object_mut() {
        obj.remove("tmdbToken");
        // Older clients still read these fields.
        obj.insert("autoOptimize".into(), json!(false));
        obj.insert("optimizeStorage".into(), json!("data"));
        obj.insert("replaceOriginal".into(), json!(false));
        obj.insert("localOnly".into(), json!(std::env::var("FLUX_LOCAL_ONLY").as_deref() == Ok("1")));
        obj.insert("directPlayOnly".into(), json!(false));
        obj.insert("hasTmdbToken".into(), json!(tmdb_token(cfg).is_some()));
        let env = env_token();
        let source = if !cfg.tmdb_token.is_empty() && env.as_deref() != Some(cfg.tmdb_token.as_str()) {
            "settings"
        } else if env.is_some() {
            "env"
        } else {
            "built-in"
        };
        obj.insert("tokenSource".into(), json!(source));
    }
    view
}

pub fn try_redacted() -> Option<Value> {
    CONFIG.try_read()?.as_ref().map(redacted)
}

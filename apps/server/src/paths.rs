//! Where Flux keeps its writable state. Mirrors the Bun server's rules so an
//! existing data folder opens unchanged.

use std::env;
use std::path::PathBuf;

fn home() -> PathBuf {
    env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn is_test() -> bool {
    env::var("NODE_ENV").as_deref() == Ok("test")
}

/// `bun run dev` sets FLUX_DEV=1 so development never touches the real library.
pub fn is_dev() -> bool {
    env::var("FLUX_DEV").as_deref() == Ok("1")
        && env::var_os("FLUX_DESKTOP").is_none()
        && env::var("NODE_ENV").as_deref() != Ok("production")
}

/// `FLUX_DATA_DIR`, then the platform data directory.
pub fn data_dir() -> PathBuf {
    if let Some(dir) = env::var_os("FLUX_DATA_DIR") {
        return PathBuf::from(dir);
    }
    if is_test() {
        return PathBuf::from("/tmp/flux-test");
    }
    if is_dev() {
        return PathBuf::from("/tmp/flux-dev");
    }
    let home = home();
    if cfg!(target_os = "macos") {
        home.join("Library/Application Support/Flux")
    } else if cfg!(windows) {
        env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join("AppData/Roaming"))
            .join("Flux")
    } else {
        env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".local/share"))
            .join("flux")
    }
}

/// `FLUX_LOG_DIR`, then the platform log directory.
pub fn log_dir() -> PathBuf {
    if let Some(dir) = env::var_os("FLUX_LOG_DIR") {
        return PathBuf::from(dir);
    }
    if is_test() {
        return PathBuf::from("/tmp/flux-test/logs");
    }
    if is_dev() {
        return PathBuf::from("/tmp/flux-dev/logs");
    }
    let home = home();
    if cfg!(target_os = "macos") {
        home.join("Library/Logs/Flux")
    } else if cfg!(windows) {
        env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join("AppData/Local"))
            .join("Flux/logs")
    } else {
        env::var_os("XDG_STATE_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".local/state"))
            .join("flux/logs")
    }
}

pub fn optimized_dir() -> PathBuf {
    data_dir().join("optimized")
}

pub fn artwork_dir() -> PathBuf {
    data_dir().join("artwork")
}

pub fn trickplay_dir() -> PathBuf {
    data_dir().join("trickplay")
}

/// Fragments of live conversions; emptied when the server starts.
pub fn live_dir() -> PathBuf {
    data_dir().join("live")
}

/// Built web UI: `FLUX_RESOURCES_DIR/web`, `FLUX_WEB_DIR`, beside the
/// executable, the macOS bundle's Resources, then the repo's `dist/web`
/// (from the working directory or this crate's checkout).
pub fn web_dir() -> Option<PathBuf> {
    let exe_dir = env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(PathBuf::from));
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(res) = env::var_os("FLUX_RESOURCES_DIR") {
        candidates.push(PathBuf::from(res).join("web"));
    }
    if let Some(web) = env::var_os("FLUX_WEB_DIR") {
        candidates.push(PathBuf::from(web));
    }
    if let Some(dir) = &exe_dir {
        candidates.push(dir.join("web"));
        candidates.push(dir.join("../Resources/web"));
    }
    if let Ok(cwd) = env::current_dir() {
        candidates.push(cwd.join("dist/web"));
    }
    // `bun run dev:server` and `cargo run` start from apps/server, not the repo root.
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../dist/web"));
    candidates
        .into_iter()
        .find(|c| c.join("index.html").is_file())
}

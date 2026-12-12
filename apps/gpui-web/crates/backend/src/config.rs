//! Runtime configuration and shared defaults for `flux-gpui-server`.

use std::env;
use std::path::PathBuf;

pub const DEFAULT_HOST: &str = "127.0.0.1";
pub const DEFAULT_PORT: u16 = 8765;
pub const DEFAULT_PAGE_LIMIT: usize = 60;
pub const MAX_PAGE_LIMIT: usize = 200;
pub const SEARCH_LIMIT: usize = 40;
pub const HOME_CONTINUE_LIMIT: usize = 12;
pub const HOME_ROW_LIMIT: usize = 14;
pub const RESUME_MIN_SECONDS: f64 = 5.0;

#[derive(Clone, Debug)]
pub struct Config {
    pub host: String,
    pub port: u16,
    pub data_dir: PathBuf,
    pub web_dist: PathBuf,
    pub upstream_server: Option<String>,
    pub coop_coep: bool,
}

impl Config {
    pub fn from_env() -> Self {
        let host = env::var("FLUX_HOST").unwrap_or_else(|_| DEFAULT_HOST.to_string());
        let port = env::var("PORT")
            .or_else(|_| env::var("FLUX_PORT"))
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(DEFAULT_PORT);

        let data_dir = env::var_os("FLUX_DATA_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.flux-data"));

        let web_dist = resolve_web_dist();

        let upstream_server = env::var("FLUX_UPSTREAM_SERVER")
            .ok()
            .map(|v| v.trim().trim_end_matches('/').to_string())
            .filter(|v| v.starts_with("http://") || v.starts_with("https://"));

        let coop_coep = !matches!(
            env::var("FLUX_DISABLE_COOP_COEP")
                .unwrap_or_default()
                .to_lowercase()
                .as_str(),
            "1" | "true" | "yes"
        );

        Self {
            host,
            port,
            data_dir,
            web_dist,
            upstream_server,
            coop_coep,
        }
    }

    pub fn is_loopback(&self) -> bool {
        matches!(self.host.as_str(), "127.0.0.1" | "::1" | "localhost")
    }
}

fn resolve_web_dist() -> PathBuf {
    if let Some(dir) = env::var_os("FLUX_WEB_DIST") {
        return PathBuf::from(dir);
    }
    let candidates = [
        env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|dir| dir.join("dist"))),
        env::current_dir().ok().map(|cwd| cwd.join("dist")),
        Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../dist")),
    ];
    for candidate in candidates.into_iter().flatten() {
        if candidate.join("index.html").is_file() {
            return candidate;
        }
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../dist")
}

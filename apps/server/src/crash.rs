//! Record Rust panics in the same report directory used by the Bun server.

use std::backtrace::Backtrace;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use serde_json::json;
use time::OffsetDateTime;

use crate::{APP_VERSION, config, logger, paths, scan};

pub fn dir() -> PathBuf {
    paths::log_dir().join("crash")
}

pub fn install() {
    let start = Instant::now();
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        // The panicking thread may own a server lock. Report with whatever
        // diagnostic state is immediately available.
        let message = info
            .payload()
            .downcast_ref::<String>()
            .map(String::as_str)
            .or_else(|| info.payload().downcast_ref::<&str>().copied())
            .unwrap_or("Rust panic");
        let pathname = dir();
        let timestamp = OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000;
        let active_scan = scan::CURRENT.try_lock().and_then(|scan| {
            scan.as_ref()
                .filter(|scan| scan.status == "running")
                .map(|scan| scan.scan_id)
        });
        let stack = format!("{}\n{}", info, Backtrace::force_capture());
        let report = json!({
            "ts": logger::now_iso(),
            "kind": "uncaughtException",
            "message": message,
            "stack": stack,
            "version": APP_VERSION,
            "bunVersion": "unknown",
            "os": if cfg!(target_os = "macos") { "darwin" } else if cfg!(windows) { "win32" } else { std::env::consts::OS },
            "arch": match std::env::consts::ARCH { "aarch64" => "arm64", "x86_64" => "x64", other => other },
            "uptimeSeconds": tenth(start.elapsed().as_secs_f64()),
            "memoryMB": memory_mb(),
            "activeScanJobId": active_scan,
            "lastLogs": logger::try_recent(),
            "config": config::try_redacted(),
        });
        if let Ok(file) = write_report(&pathname, timestamp, &report) {
            logger::try_crash_summary(message, &file);
        }
        default(info);
    }));
}

fn write_report(dir: &Path, millis: i128, report: &serde_json::Value) -> anyhow::Result<PathBuf> {
    use std::io::Write;

    fs::create_dir_all(dir)?;
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    temp.write_all(&serde_json::to_vec_pretty(report)?)?;
    // A few async jobs can panic in the same millisecond.
    for timestamp in millis..millis + 100 {
        let path = dir.join(format!("crash-{timestamp}.json"));
        match temp.persist_noclobber(&path) {
            Ok(_) => return Ok(path),
            Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
                temp = error.file
            }
            Err(error) => return Err(error.into()),
        }
    }
    anyhow::bail!("No crash filename available");
}

fn tenth(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

fn memory_mb() -> f64 {
    #[cfg(unix)]
    {
        let mut usage = std::mem::MaybeUninit::<libc::rusage>::uninit();
        // getrusage initializes the struct when it succeeds.
        if unsafe { libc::getrusage(libc::RUSAGE_SELF, usage.as_mut_ptr()) } == 0 {
            let usage = unsafe { usage.assume_init() };
            let units = if cfg!(target_os = "macos") {
                1.0
            } else {
                1024.0
            };
            return tenth(usage.ru_maxrss as f64 * units / 1_048_576.0);
        }
    }
    0.0
}

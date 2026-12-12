//! Prepared-copy locations and safe removal of originals (system Trash first,
//! a `.flux/trash` folder beside the media as the fallback).

use std::path::{Path, PathBuf};

use crate::{logger, paths};

pub const MEDIA_DIR: &str = ".flux";

fn is_prepared_artifact(path: &Path) -> bool {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if !name.ends_with(".mp4") && !name.ends_with(".part") {
        return false;
    }
    let in_media = path.parent().is_some_and(|p| {
        p.file_name().is_some_and(|n| n == "optimized")
            && p.parent()
                .and_then(|g| g.file_name())
                .is_some_and(|n| n == MEDIA_DIR)
    });
    in_media || path.starts_with(paths::optimized_dir())
}

/// Delete a Flux-generated file; never touches anything else.
pub fn remove_prepared(path: &Path) -> bool {
    is_prepared_artifact(path) && std::fs::remove_file(path).is_ok()
}

fn unique(path: PathBuf) -> PathBuf {
    if !path.exists() {
        return path;
    }
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ext = path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    let dir = path.parent().map(PathBuf::from).unwrap_or_default();
    (1..10_000)
        .map(|i| dir.join(format!("{stem} ({i}){ext}")))
        .find(|p| !p.exists())
        .unwrap_or(path)
}

fn move_to_local_trash(source: &Path) -> std::io::Result<PathBuf> {
    let dir = source
        .parent()
        .unwrap_or(Path::new("/"))
        .join(MEDIA_DIR)
        .join("trash");
    std::fs::create_dir_all(&dir)?;
    let stamp = logger::now_iso().replace([':', '.'], "-");
    let target = unique(dir.join(format!(
            "{stamp}-{}",
            source
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default()
        )));
    if std::fs::rename(source, &target).is_err() {
        std::fs::copy(source, &target)?;
        std::fs::remove_file(source)?;
    }
    Ok(target)
}

async fn move_to_system_trash(source: &Path) -> anyhow::Result<()> {
    if cfg!(target_os = "macos") {
        let script = "ObjC.import('Foundation');\nfunction run(argv) {\n  const url = $.NSURL.fileURLWithPath(argv[0]);\n  const ok = $.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(url, null, null);\n  if (!ok) throw new Error('macOS could not move the file to Trash');\n}";
        let out = tokio::process::Command::new("/usr/bin/osascript")
            .args(["-l", "JavaScript", "-e", script])
            .arg(source)
            .output()
            .await?;
        anyhow::ensure!(
            out.status.success(),
            "macOS could not move the file to Trash"
        );
        return Ok(());
    }
    for (cmd, args) in [("gio", vec!["trash", "--"]), ("trash-put", vec!["--"])] {
        if let Ok(out) = tokio::process::Command::new(cmd)
            .args(&args)
            .arg(source)
            .output()
            .await
        {
            if out.status.success() {
                return Ok(());
            }
        }
    }
    anyhow::bail!("No trash command is available")
}

/// `(trash path, method)` after removing an original per the owner's policy.
pub async fn remove_original(
    source: &Path,
    permanent: bool,
) -> anyhow::Result<(Option<PathBuf>, &'static str)> {
    if permanent {
        std::fs::remove_file(source)?;
        return Ok((None, "permanent"));
    }
    match move_to_system_trash(source).await {
        Ok(()) => Ok((None, "system")),
        Err(e) => {
            logger::write(
                "warn",
                "optimizer",
                "system trash unavailable; using the media-folder recycle bin",
                Some(serde_json::json!({ "message": e.to_string() })),
            );
            Ok((Some(move_to_local_trash(source)?), "local-trash"))
        }
    }
}

/// Free bytes on the filesystem holding `dir`.
pub fn free_bytes(dir: &Path) -> Option<u64> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let c = std::ffi::CString::new(dir.as_os_str().as_bytes()).ok()?;
        let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
        if unsafe { libc::statvfs(c.as_ptr(), &mut stat) } != 0 {
            return None;
        }
        Some(stat.f_bavail as u64 * stat.f_frsize as u64)
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
        None
    }
}

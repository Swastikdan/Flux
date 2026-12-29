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
    if path.components().any(|c| c == std::path::Component::ParentDir)
        || !path.symlink_metadata().is_ok_and(|m| m.is_file())
    {
        return false;
    }
    let Ok(real) = path.canonicalize() else { return false };
    let root = paths::optimized_dir();
    if path.starts_with(&root) {
        return root.canonicalize().is_ok_and(|dir| real.starts_with(dir));
    }
    if !in_media {
        return false;
    }
    // A library-local cache must resolve to the same two directories under
    // the actual media folder, even if the library itself is symlinked.
    path.ancestors().nth(3).and_then(|base| base.canonicalize().ok())
        .is_some_and(|base| real.parent() == Some(base.join(MEDIA_DIR).join("optimized").as_path()))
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

/// Returns true when `dir` is a real directory (not a symlink) holding only
/// ignorable dotfiles or a `.flux` directory without local trash backups.
fn is_empty_series_dir(dir: &Path) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(dir) else {
        return false;
    };
    if !meta.is_dir() {
        return false;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    for entry in entries {
        let Ok(entry) = entry else {
            return false;
        };
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.starts_with('.') {
            return false;
        }
        let Ok(file_type) = entry.file_type() else {
            return false;
        };
        if file_type.is_dir() {
            if name != MEDIA_DIR || entry.path().join("trash").exists() {
                return false;
            }
        }
    }
    true
}

/// Removes empty series directories left behind after deleting episode files,
/// walking up strictly inside the given library roots from deepest folder first.
pub async fn remove_empty_series_dirs(deleted_files: &[String], roots: &[String], permanent: bool) {
    let canonical_roots: Vec<PathBuf> = roots
        .iter()
        .filter_map(|root| std::fs::canonicalize(root).ok())
        .collect();
    if canonical_roots.is_empty() {
        return;
    }
    let mut dirs: Vec<PathBuf> = deleted_files
        .iter()
        .filter_map(|file| Path::new(file).parent())
        .filter_map(|parent| std::fs::canonicalize(parent).ok())
        .collect();
    dirs.sort();
    dirs.dedup();
    let mut candidates = std::collections::BTreeSet::<PathBuf>::new();
    for dir in dirs {
        let Some(root) = canonical_roots
            .iter()
            .filter(|root| dir.starts_with(root) && dir != **root)
            .max_by_key(|root| root.components().count())
        else {
            continue;
        };
        let mut cursor = dir.as_path();
        while cursor.starts_with(root) && cursor != root.as_path() {
            candidates.insert(cursor.to_path_buf());
            let Some(parent) = cursor.parent() else {
                break;
            };
            cursor = parent;
        }
    }
    let mut ordered: Vec<PathBuf> = candidates.into_iter().collect();
    ordered.sort_by_key(|p| std::cmp::Reverse(p.components().count()));
    for dir in ordered {
        if !is_empty_series_dir(&dir) {
            continue;
        }
        let removed = if permanent {
            std::fs::remove_dir_all(&dir).is_ok()
        } else {
            match move_to_system_trash(&dir).await {
                Ok(()) => true,
                Err(_) => std::fs::remove_dir_all(&dir).is_ok(),
            }
        };
        if !removed {
            logger::write(
                "warn",
                "media",
                "could not remove empty series folder",
                Some(serde_json::json!({ "path": dir.display().to_string() })),
            );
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_root(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("flux-trash-test-{name}-{nanos}"));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[cfg(unix)]
    #[test]
    fn prepared_cleanup_rejects_redirected_cache() {
        let root = temp_root("redirect");
        let cache = root.join(MEDIA_DIR).join("optimized");
        std::fs::create_dir_all(cache.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&root, &cache).unwrap();
        std::fs::write(root.join("movie.mp4"), b"original").unwrap();
        assert!(!remove_prepared(&cache.join("movie.mp4")));
        assert!(root.join("movie.mp4").exists());
        std::fs::remove_file(&cache).unwrap();
        std::fs::create_dir(&cache).unwrap();
        std::fs::write(cache.join("movie.mp4"), b"cache").unwrap();
        assert!(remove_prepared(&cache.join("movie.mp4")));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn removes_empty_season_and_show_folders_inside_root() {
        let root = temp_root("nested");
        let season = root.join("Show A").join("Season 1");
        std::fs::create_dir_all(&season).unwrap();
        std::fs::write(season.join(".DS_Store"), b"").unwrap();
        let ep = season.join("S01E01.mkv");
        let deleted = vec![ep.to_string_lossy().into_owned()];
        let roots = vec![root.to_string_lossy().into_owned()];

        remove_empty_series_dirs(&deleted, &roots, true).await;

        assert!(!season.exists());
        assert!(!root.join("Show A").exists());
        assert!(root.exists());
        std::fs::remove_dir_all(&root).ok();
    }

    #[tokio::test]
    async fn preserves_show_with_remaining_season_or_local_trash() {
        let root = temp_root("preserve");
        let season1 = root.join("Show B").join("Season 1");
        let season2 = root.join("Show B").join("Season 2");
        let trash_season = root.join("Show C").join("Season 1");
        std::fs::create_dir_all(&season1).unwrap();
        std::fs::create_dir_all(&season2).unwrap();
        std::fs::write(season2.join("S02E01.mkv"), b"video").unwrap();
        std::fs::create_dir_all(trash_season.join(MEDIA_DIR).join("trash")).unwrap();
        std::fs::write(
            trash_season
                .join(MEDIA_DIR)
                .join("trash")
                .join("S01E01.mkv"),
            b"backup",
        )
        .unwrap();

        let deleted = vec![
            season1.join("S01E01.mkv").to_string_lossy().into_owned(),
            trash_season
                .join("S01E01.mkv")
                .to_string_lossy()
                .into_owned(),
        ];
        let roots = vec![root.to_string_lossy().into_owned()];

        remove_empty_series_dirs(&deleted, &roots, true).await;

        assert!(!season1.exists());
        assert!(root.join("Show B").exists());
        assert!(season2.exists());
        assert!(trash_season.exists());
        std::fs::remove_dir_all(&root).ok();
    }
}

//! One scan run: walk each library root, index files with bounded
//! concurrency, then prune records for files that disappeared.

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use serde_json::json;
use tokio::task::JoinSet;

use super::file::process_file;
use super::{Progress, publish};
use crate::db::{self, RowExt};
use crate::{config, logger, parse};

pub(super) async fn run(initial: Progress, library_ids: Vec<i64>) {
    let scan_id = initial.scan_id;
    let progress = Arc::new(Mutex::new(initial));
    crate::optimize::pause("scan");
    let concurrency = config::get().probe_concurrency.clamp(1, 16) as usize;
    let mut removed_total = 0usize;

    for library_id in library_ids {
        let (name, kind, roots, settings) = {
            let conn = db::conn();
            let Some(lib) = db::one(
                &conn,
                "SELECT id, name, type, settings FROM libraries WHERE id = ?",
                [library_id],
            ) else {
                continue;
            };
            let roots: Vec<String> = db::all(
                &conn,
                "SELECT path FROM library_paths WHERE library_id = ?",
                [library_id],
            )
            .iter()
            .filter_map(|r| r.str("path"))
            .collect();
            (
                lib.str("name").unwrap_or_default(),
                lib.str("type").unwrap_or_else(|| "movies".into()),
                roots,
                crate::library_settings::LibrarySettings::parse(lib.str("settings")),
            )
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
                logger::write(
                    "error",
                    "scanner",
                    "root unavailable, keeping records",
                    Some(json!({ "root": root })),
                );
                continue;
            }
            let mut rules =
                super::rules::Rules::new(root.as_ref(), settings.plex_ignore, settings.sample_mb);
            for entry in walkdir::WalkDir::new(root)
                .follow_links(true)
                .into_iter()
                .filter_entry(|e| {
                    !rules.ignored(e)
                        && !(e.file_type().is_dir() && e.depth() > 0 && {
                            let n = e.file_name().to_string_lossy();
                            parse::is_extra_folder(&n) || n == ".flux"
                        })
                })
            {
                let entry = match entry {
                    Ok(e) => e,
                    Err(err) => {
                        logger::write(
                            "warn",
                            "scanner",
                            "unreadable folder skipped",
                            Some(json!({ "message": err.to_string() })),
                        );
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
                    p.current_file = path
                        .strip_prefix(root)
                        .ok()
                        .map(|r| r.to_string_lossy().into_owned());
                    publish(&p);
                }
                if tasks.len() == concurrency
                    && let Some(Err(err)) = tasks.join_next().await
                {
                    record_worker_failure(&progress, err);
                }
                let (progress, kind, roots) = (progress.clone(), kind.clone(), roots.clone());
                let settings = settings.clone();
                tasks.spawn(async move {
                    match process_file(&path, &kind, &roots, library_id, &settings).await {
                        Ok(changed) => {
                            let mut p = progress.lock();
                            if changed {
                                p.files_updated += 1;
                            }
                            publish(&p);
                        }
                        Err(err) => {
                            logger::write(
                                "error",
                                "scanner",
                                "file failed",
                                Some(json!({ "path": path, "message": err.to_string() })),
                            );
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
                logger::write(
                    "info",
                    "scanner",
                    "removed missing media records",
                    Some(json!({ "libraryId": library_id, "count": removed })),
                );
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
        db::exec(
            &conn,
            "UPDATE scans SET status='done', files_seen=?, files_updated=?, issues=?, finished_at=? WHERE id=?",
            (
                p.files_seen,
                p.files_updated,
                p.issues,
                &p.finished_at,
                scan_id,
            ),
        );
        if p.files_updated > 0 || removed_total > 0 {
            crate::search::rebuild(&conn);
        }
    }
    crate::trickplay::enqueue_missing(false);
    logger::write(
        "info",
        "scanner",
        "scan complete",
        Some(json!({ "files": p.files_seen, "updated": p.files_updated, "issues": p.issues })),
    );
    publish(&p);
    tokio::spawn(async {
        tokio::time::sleep(Duration::from_secs(5)).await;
        crate::tmdb::prune_cache();
        crate::skip_segments::refresh_missing().await;
        crate::artwork::cache_missing().await;
    });
}

fn record_worker_failure(progress: &Mutex<Progress>, err: tokio::task::JoinError) {
    logger::write(
        "error",
        "scanner",
        "file worker failed",
        Some(json!({ "message": err.to_string() })),
    );
    let mut p = progress.lock();
    p.issues += 1;
    publish(&p);
}

/// Drop records (and their caches) for files absent from a complete walk.
fn remove_missing(library_id: i64, seen: &HashSet<String>) -> usize {
    let mut conn = db::conn();
    let missing: Vec<(i64, Option<String>)> = db::all(
        &conn,
        "SELECT id, path, optimized_path FROM media_files WHERE library_id = ?",
        [library_id],
    )
    .iter()
    .filter(|r| !seen.contains(&r.str("path").unwrap_or_default()))
    .map(|r| (r.id(), r.str("optimized_path")))
    .collect();
    if missing.is_empty() {
        return 0;
    }
    let optimized_root = crate::paths::optimized_dir();
    for (_, prepared) in &missing {
        if let Some(p) = prepared
            .as_deref()
            .map(PathBuf::from)
            .filter(|p| p.starts_with(&optimized_root))
        {
            crate::trash::remove_prepared(&p);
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

//! Title enrichment: matching a local title to TMDB, then storing its
//! details, artwork, cast and per-episode stills in the catalog.

use std::io::Read;
use std::path::PathBuf;
use std::time::Duration;

use flux_media_core::tmdb::{choose_match, exact_title, Evidence};

use super::{Tmdb, MIN_GAP_MS};
use crate::catalog::{CastMember, Catalog, EnrichTarget, TitleKey, TitleMeta};
use crate::endpoints;

/// Enough cast to fill the Top cast grid beside a full Details list.
const MAX_CAST: usize = 20;

/// Downloads a TMDB image path into the artwork cache and returns the local
/// file. Existing files are never re-fetched, so cached art works offline and
/// re-scans stay cheap.
pub fn fetch_image(catalog: &Catalog, tmdb: &Tmdb, path: &str) -> Option<PathBuf> {
    let file = catalog.artwork_cache_path(path)?;
    if file.exists() {
        return Some(file);
    }
    let parent = file.parent()?;
    std::fs::create_dir_all(parent).ok()?;
    let response = tmdb
        .agent
        .get(&format!("{}{path}", endpoints::tmdb_image_base()))
        .call()
        .ok()?;
    if response.status() != 200 {
        return None;
    }
    let max = crate::assets::MAX_ARTWORK_FILE_BYTES;
    let mut partial = tempfile::NamedTempFile::new_in(parent).ok()?;
    let size = std::io::copy(
        &mut response.into_reader().take(max + 1),
        partial.as_file_mut(),
    )
    .ok()?;
    if !(64..=max).contains(&size) {
        return None;
    }
    if let Err(error) = partial.persist_noclobber(&file) {
        if error.error.kind() != std::io::ErrorKind::AlreadyExists {
            return None;
        }
    }
    Some(file)
}

/// How enriching one title ended.
pub enum EnrichOutcome {
    Matched,
    /// No exact candidate: parked for the manual-match flow.
    Review,
    /// No token configured — enrichment is inert.
    NoToken,
    /// TMDB is unreachable right now; try again later.
    Offline,
}

/// Enrich one title using an existing match, an explicit ID, or unambiguous
/// search evidence. Downloads artwork, stores `title_metadata`, and for shows
/// records episode stills and names per file.
pub fn enrich_title(catalog: &Catalog, tmdb: &Tmdb, target: &EnrichTarget) -> EnrichOutcome {
    let EnrichTarget {
        key,
        title,
        year,
        is_show,
        explicit_ids,
    } = target;
    let (year, is_show) = (*year, *is_show);
    if !tmdb.has_token() {
        return EnrichOutcome::NoToken;
    }
    let kind = if is_show { "tv" } else { "movie" };

    let (kind, id, manual) = if let Some((kind, id)) = catalog.manual_match(key) {
        (kind, id, true)
    } else if let Some(meta) = catalog.title_meta(key).filter(|m| m.matched) {
        (meta.kind, meta.tmdb_id, meta.manual)
    } else if explicit_ids.len() > 1 {
        catalog.record_match_status(key, "review");
        return EnrichOutcome::Review;
    } else if let Some(&id) = explicit_ids.first() {
        (kind.to_owned(), id, false)
    } else {
        let results = match tmdb.search(kind, title, year) {
            Ok(results) => results,
            Err(_) => return EnrichOutcome::Offline,
        };
        let candidates = results.iter().filter_map(|entry| {
            Some(Evidence {
                id: entry["id"].as_i64()?,
                year: flux_media_core::tmdb::year(entry),
                exact: exact_title(title, entry),
                runtime_agrees: None,
            })
        });
        let Some(id) = choose_match(year.map(i64::from), candidates) else {
            catalog.record_match_status(key, "review");
            return EnrichOutcome::Review;
        };
        (kind.to_owned(), id, false)
    };
    let detail = match tmdb.detail(&kind, id) {
        Ok(detail) if detail["id"].as_i64() == Some(id) => detail,
        Ok(_) => {
            catalog.record_match_status(key, "review");
            return EnrichOutcome::Review;
        }
        Err(_) => return EnrichOutcome::Offline,
    };

    let poster = detail
        .get("poster_path")
        .and_then(|v| v.as_str())
        .and_then(|p| fetch_image(catalog, tmdb, p));
    let backdrop = detail
        .get("backdrop_path")
        .and_then(|v| v.as_str())
        .and_then(|p| fetch_image(catalog, tmdb, p));
    let logo = tmdb
        .logo_path(&kind, id)
        .and_then(|p| fetch_image(catalog, tmdb, &p));

    let genres: Vec<String> = detail
        .get("genres")
        .and_then(|v| v.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|g| g.get("name").and_then(|v| v.as_str()).map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    let cast: Vec<CastMember> = detail
        .pointer("/aggregate_credits/cast")
        .and_then(|v| v.as_array())
        .filter(|list| !list.is_empty())
        .or_else(|| detail.pointer("/credits/cast").and_then(|v| v.as_array()))
        .map(|list| {
            list.iter()
                .take(MAX_CAST)
                .filter_map(|person| {
                    let name = person.get("name")?.as_str()?.to_string();
                    // Aggregate credits list a show's characters under `roles`.
                    let role = person
                        .get("character")
                        .or_else(|| person.pointer("/roles/0/character"))
                        .and_then(|v| v.as_str())
                        .unwrap_or_default()
                        .to_string();
                    let photo = person
                        .get("profile_path")
                        .and_then(|v| v.as_str())
                        .and_then(|p| fetch_image(catalog, tmdb, p));
                    Some(CastMember { name, role, photo })
                })
                .collect()
        })
        .unwrap_or_default();
    let imdb = tmdb.external_imdb_id(&kind, id).ok().flatten();
    let certification = flux_media_core::tmdb::certification(&detail, &kind, &tmdb.region);

    let name = detail
        .get(if kind == "tv" { "name" } else { "title" })
        .or_else(|| detail.get("original_name"))
        .and_then(|v| v.as_str())
        .unwrap_or(title)
        .to_string();
    let year_out = detail
        .get(if kind == "tv" {
            "first_air_date"
        } else {
            "release_date"
        })
        .and_then(|v| v.as_str())
        .and_then(|date| date.get(..4)?.parse::<u32>().ok())
        .or(year);

    catalog.store_title_meta(
        key,
        &TitleMeta {
            tmdb_id: id,
            kind: kind.clone(),
            name,
            overview: detail
                .get("overview")
                .and_then(|v| v.as_str())
                .map(str::to_string)
                .filter(|s| !s.is_empty()),
            year: year_out,
            rating: detail
                .get("vote_average")
                .and_then(|v| v.as_f64())
                .filter(|r| *r > 0.),
            runtime: detail
                .get("runtime")
                .and_then(|v| v.as_i64())
                .filter(|r| *r > 0)
                .map(|r| r as u32),
            certification,
            genres,
            cast,
            poster,
            backdrop,
            logo,
            imdb_id: imdb,
            manual,
            matched: true,
        },
    );
    if is_show {
        store_episode_details(catalog, tmdb, key, id);
    }
    EnrichOutcome::Matched
}

/// Episode names and stills for every local season of a matched show.
fn store_episode_details(catalog: &Catalog, tmdb: &Tmdb, key: &TitleKey, id: i64) {
    for (season, paths) in catalog.title_show_files(key) {
        if season == 0 {
            continue;
        }
        let Ok(episodes) = tmdb.season(id, season) else {
            continue;
        };
        let Some(list) = episodes.get("episodes").and_then(|v| v.as_array()) else {
            continue;
        };
        for (path, local_episode) in paths {
            let Some(local_episode) = local_episode else {
                continue;
            };
            let Some(entry) = list.iter().find(|e| {
                e.get("episode_number").and_then(|v| v.as_i64()) == Some(local_episode as i64)
            }) else {
                continue;
            };
            let still = entry
                .get("still_path")
                .and_then(|v| v.as_str())
                .and_then(|p| fetch_image(catalog, tmdb, p))
                .map(|p| p.display().to_string());
            let name = entry
                .get("name")
                .and_then(|v| v.as_str())
                .map(str::to_string);
            let overview = entry
                .get("overview")
                .and_then(|v| v.as_str())
                .map(str::to_string)
                .filter(|s| !s.is_empty());
            catalog.store_episode_meta(&path, still, name, overview);
        }
        std::thread::sleep(Duration::from_millis(MIN_GAP_MS));
    }
}

/// Enrich every title that has no stored metadata or whose last attempt is
/// stale. Called on a background thread after a scan or a token change.
pub fn enrich_missing(catalog: &Catalog) -> (usize, usize) {
    let (enriched, reviewed, _) = refresh_metadata(catalog, false);
    (enriched, reviewed)
}

/// Enriches titles that need it (every title with `refresh_all`). Returns
/// (matched, sent to review, interrupted by a missing token or network).
pub fn refresh_metadata(catalog: &Catalog, refresh_all: bool) -> (usize, usize, bool) {
    let _worker = catalog.metadata_work.lock();
    let tmdb = Tmdb::new(catalog);
    let mut enriched = 0;
    let mut reviewed = 0;
    let mut interrupted = !tmdb.has_token();
    if interrupted {
        return (0, 0, true);
    }
    for target in catalog.metadata_targets(refresh_all) {
        match enrich_title(catalog, &tmdb, &target) {
            EnrichOutcome::Matched => enriched += 1,
            EnrichOutcome::Review => reviewed += 1,
            EnrichOutcome::Offline | EnrichOutcome::NoToken => {
                interrupted = true;
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(MIN_GAP_MS));
    }
    tmdb.prune();
    catalog.bump_metadata_epoch();
    (enriched, reviewed, interrupted)
}

//! Sync keys: what a title *is*, in the format every Flux app shares
//! (`packages/sync-client/src/keys.ts`), and the [`Index`] that maps this
//! Mac's files and titles to and from those keys.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

use crate::catalog::{Catalog, TitleKey};

/// `keys.ts` `slug`: NFKD with combining marks dropped, lowercased, `&` as
/// "and", every other run of non-alphanumerics a single dash. The accent fold
/// covers the Latin letters NFKD decomposes; other characters become dashes
/// on both sides alike.
pub fn slug(text: &str) -> String {
    let mut folded = String::with_capacity(text.len());
    for c in text.chars() {
        folded.extend(fold_accent(c).to_lowercase());
    }
    let folded = folded.replace('&', " and ");
    let mut out = String::new();
    let mut dash = false;
    for c in folded.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if dash && !out.is_empty() {
                out.push('-');
            }
            dash = false;
            out.push(c);
        } else {
            dash = true;
        }
    }
    out.truncate(120);
    out
}

fn fold_accent(c: char) -> char {
    match c {
        'à'..='å' | 'À'..='Å' | 'ā' | 'Ā' | 'ă' | 'Ă' | 'ą' | 'Ą' => 'a',
        'ç' | 'Ç' | 'ć' | 'Ć' | 'ĉ' | 'Ĉ' | 'ċ' | 'Ċ' | 'č' | 'Č' => 'c',
        'ď' | 'Ď' => 'd',
        'è'..='ë' | 'È'..='Ë' | 'ē' | 'Ē' | 'ĕ' | 'Ĕ' | 'ė' | 'Ė' | 'ę' | 'Ę' | 'ě' | 'Ě' => 'e',
        'ĝ' | 'Ĝ' | 'ğ' | 'Ğ' | 'ġ' | 'Ġ' | 'ģ' | 'Ģ' => 'g',
        'ĥ' | 'Ĥ' => 'h',
        'ì'..='ï' | 'Ì'..='Ï' | 'ĩ' | 'Ĩ' | 'ī' | 'Ī' | 'ĭ' | 'Ĭ' | 'į' | 'Į' | 'İ' => 'i',
        'ĵ' | 'Ĵ' => 'j',
        'ķ' | 'Ķ' => 'k',
        'ĺ' | 'Ĺ' | 'ļ' | 'Ļ' | 'ľ' | 'Ľ' => 'l',
        'ñ' | 'Ñ' | 'ń' | 'Ń' | 'ņ' | 'Ņ' | 'ň' | 'Ň' => 'n',
        'ò'..='ö' | 'Ò'..='Ö' | 'ō' | 'Ō' | 'ŏ' | 'Ŏ' | 'ő' | 'Ő' => 'o',
        'ŕ' | 'Ŕ' | 'ŗ' | 'Ŗ' | 'ř' | 'Ř' => 'r',
        'ś' | 'Ś' | 'ŝ' | 'Ŝ' | 'ş' | 'Ş' | 'š' | 'Š' => 's',
        'ţ' | 'Ţ' | 'ť' | 'Ť' => 't',
        'ù'..='ü' | 'Ù'..='Ü' | 'ũ' | 'Ũ' | 'ū' | 'Ū' | 'ŭ' | 'Ŭ' | 'ů' | 'Ů' | 'ű' | 'Ű' | 'ų' | 'Ų' => 'u',
        'ŵ' | 'Ŵ' => 'w',
        'ý' | 'ÿ' | 'Ý' | 'ŷ' | 'Ŷ' | 'Ÿ' => 'y',
        'ź' | 'Ź' | 'ż' | 'Ż' | 'ž' | 'Ž' => 'z',
        other => other,
    }
}

pub fn movie_key(tmdb: Option<i64>, name: &str, year: Option<u32>) -> Option<String> {
    if let Some(id) = tmdb.filter(|id| *id > 0) {
        return Some(format!("tmdb:movie:{id}"));
    }
    let name = slug(name);
    if name.is_empty() {
        return None;
    }
    Some(match year.filter(|y| *y > 0) {
        Some(year) => format!("name:movie:{name}:{year}"),
        None => format!("name:movie:{name}"),
    })
}

pub fn series_key(tmdb: Option<i64>, name: &str) -> Option<String> {
    if let Some(id) = tmdb.filter(|id| *id > 0) {
        return Some(format!("tmdb:tv:{id}"));
    }
    let name = slug(name);
    (!name.is_empty()).then(|| format!("name:tv:{name}"))
}

pub fn episode_key(series_tmdb: Option<i64>, series: &str, season: u32, episode: u32) -> Option<String> {
    if episode == 0 {
        return None;
    }
    series_key(series_tmdb, series).map(|series| format!("{series}:s{season}e{episode}"))
}

/// Primary key first, then the name-only key when the primary is a TMDB
/// one: a Mac with a TMDB match and a device without one still agree on a
/// title (`keys.ts` / `local-library/src/sync.ts` do the same).
fn key_set(primary: Option<String>, alias: Option<String>) -> Vec<String> {
    let mut keys: Vec<String> = primary.into_iter().collect();
    if let Some(alias) = alias.filter(|alias| !keys.contains(alias)) {
        keys.push(alias);
    }
    keys
}

/// Sync keys for this Mac's library, both ways: what to push a local edit
/// as, and which local files and titles a remote record lands on.
#[derive(Default)]
pub(super) struct Index {
    /// Local file path → its progress keys.
    pub(super) progress_keys: HashMap<String, Vec<String>>,
    pub(super) paths: HashMap<String, Vec<PathBuf>>,
    /// Encoded title key → its title keys (watchlist, favorite, hidden, rating).
    pub(super) title_keys: HashMap<String, Vec<String>>,
    pub(super) titles: HashMap<String, Vec<TitleKey>>,
}

impl Index {
    pub(super) fn build(catalog: &Catalog) -> Self {
        let items: Vec<_> = catalog.items().into_iter().filter(|item| !item.missing).collect();
        let tv = catalog.tv_library_ids_pub();
        let episode = |item: &crate::catalog::Item| tv.contains(&item.library_id) && item.season.is_some();
        let keys: HashSet<TitleKey> = items
            .iter()
            .map(|item| if episode(item) { TitleKey::Show(item.show_key()) } else { TitleKey::Movie(item.path.clone()) })
            .collect();
        let metas = catalog.matched_title_metadata(&keys);
        let tmdb = |key: &TitleKey, kind: &str| metas.get(key).filter(|meta| meta.kind == kind).map(|meta| meta.tmdb_id);
        let mut index = Index::default();
        for item in &items {
            let (title, progress, watch) = if episode(item) {
                let title = TitleKey::Show(item.show_key());
                let id = tmdb(&title, "tv");
                let (season, number) = (item.season.unwrap_or(0), item.episode.unwrap_or(0));
                let progress = key_set(episode_key(id, &item.title, season, number), episode_key(None, &item.title, season, number));
                let watch = key_set(series_key(id, &item.title), series_key(None, &item.title));
                (title, progress, watch)
            } else {
                let title = TitleKey::Movie(item.path.clone());
                let keys = key_set(movie_key(tmdb(&title, "movie"), &item.title, item.year), movie_key(None, &item.title, item.year));
                (title, keys.clone(), keys)
            };
            if !progress.is_empty() {
                for key in &progress {
                    index.paths.entry(key.clone()).or_default().push(item.path.clone());
                }
                index.progress_keys.insert(item.path.display().to_string(), progress);
            }
            if !watch.is_empty() {
                for key in &watch {
                    let titles = index.titles.entry(key.clone()).or_default();
                    if !titles.contains(&title) {
                        titles.push(title.clone());
                    }
                }
                index.title_keys.insert(title.encode(), watch);
            }
        }
        index
    }
}

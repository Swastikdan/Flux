//! Shared filename identification for the Flux server, macOS app and mobile
//! clients.
//!
//! `spec/media.json` is the single source of truth for extensions, extras
//! folders and release tokens. The TypeScript package in the parent directory
//! imports the same file, and both implementations run the same fixture JSON
//! in their test suites.
//!
//! The parser never touches the filesystem, a database or the network.

//!
//! [`episode`] recognizes season/episode markers and [`clean`] turns raw
//! folder or file names into display titles.

mod clean;
mod episode;

use std::path::{Path, PathBuf};

use once_cell::sync::Lazy;
use regex::Regex;
use serde::Deserialize;

use crate::spec::SPEC;
use clean::{clean_episode_title, clean_title, extract_year};
use episode::{match_episode, EpisodeKind};

/// The library type a path is parsed for; `Auto` infers movie or series.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaKind {
    Movies,
    Tv,
    Anime,
    Auto,
}

impl MediaKind {
    pub fn parse(value: &str) -> Self {
        match value.to_ascii_lowercase().as_str() {
            "tv" => Self::Tv,
            "anime" => Self::Anime,
            "auto" => Self::Auto,
            _ => Self::Movies,
        }
    }

    fn is_series(self) -> bool {
        matches!(self, Self::Tv | Self::Anime)
    }
}

/// What a path says about its title.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Parsed {
    pub title: String,
    pub year: Option<i64>,
    pub season: Option<i64>,
    pub episode: Option<i64>,
    pub episode_end: Option<i64>,
    pub explicit_id: Option<i64>,
    pub is_special: bool,
    pub episode_title: Option<String>,
    /// True when the display title came from a folder rather than the file.
    pub title_from_folder: bool,
}

/// Version of the shared `spec/media.json` rules.
pub fn rules_version() -> u32 {
    SPEC.version
}

static EXTRA_FOLDERS: Lazy<Vec<String>> = Lazy::new(|| {
    SPEC.extra_folders
        .iter()
        .map(|v| v.to_lowercase())
        .collect()
});
static CATEGORY_FOLDERS: Lazy<Vec<String>> = Lazy::new(|| {
    SPEC.category_folders
        .iter()
        .map(|v| v.to_lowercase())
        .collect()
});

static SEASON_FOLDER: Lazy<Regex> = Lazy::new(|| {
    Regex::new(&format!("(?i){}", SPEC.season_folder_pattern)).expect("season folder pattern")
});
static SPECIALS_FOLDER: Lazy<Regex> = Lazy::new(|| {
    Regex::new(&format!("(?i){}", SPEC.specials_folder_pattern)).expect("specials folder pattern")
});

static EXPLICIT_ID: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)[\[{]tmdb(?:id)?\s*[=: -]\s*(\d+)[\]}]").unwrap());
static LEADING_BRACKET: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[\[(][^\])]+[\])]\s*").unwrap());
static CRC: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s*\[[0-9a-fA-F]{8}\]").unwrap());
static WHITESPACE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());
static ARTICLE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(the|a|an)\s+").unwrap());

pub fn is_video(path: &Path) -> bool {
    extension_in(path, &SPEC.video_extensions)
}

pub fn is_subtitle(path: &Path) -> bool {
    extension_in(path, &SPEC.subtitle_extensions)
}

fn extension_in(path: &Path, list: &[String]) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            let extension = extension.to_ascii_lowercase();
            list.iter()
                .any(|item| item.eq_ignore_ascii_case(&extension))
        })
}

pub fn is_extra_folder(name: &str) -> bool {
    let name = name.trim().to_lowercase();
    EXTRA_FOLDERS.iter().any(|folder| folder == &name)
}

pub fn is_category_folder(name: &str) -> bool {
    let name = name.trim().to_lowercase();
    CATEGORY_FOLDERS.iter().any(|folder| folder == &name)
}

pub fn season_number_from_folder(name: &str) -> Option<i64> {
    let name = name.trim();
    if SPECIALS_FOLDER.is_match(name) {
        return Some(0);
    }
    SEASON_FOLDER
        .captures(name)
        .and_then(|captures| captures.get(2))
        .and_then(|number| number.as_str().parse().ok())
}

pub fn extract_explicit_id(value: &str) -> Option<i64> {
    EXPLICIT_ID
        .captures(value)
        .and_then(|captures| captures.get(1))
        .and_then(|id| id.as_str().parse().ok())
}

/// Lowercase, punctuation to spaces, leading article removed. Used for sorting.
pub fn normalize_title(value: &str) -> String {
    let mut cleaned = String::with_capacity(value.len());
    for character in value.to_lowercase().chars() {
        if character.is_alphanumeric() || character == ' ' {
            cleaned.push(character);
        } else {
            cleaned.push(' ');
        }
    }
    let cleaned = WHITESPACE.replace_all(&cleaned, " ");
    let cleaned = ARTICLE.replace(&cleaned, "");
    cleaned.trim().to_string()
}

/// Lowercase letters and numbers only. Used for exact search comparison.
pub fn match_key(value: &str) -> String {
    value
        .to_lowercase()
        .chars()
        .filter(|character| character.is_alphanumeric())
        .collect()
}

/// Parse a path relative to a library root.
pub fn parse_path(path: &Path, kind: MediaKind, roots: &[String]) -> Parsed {
    let root = root_for(path, roots);
    let segments = segments(path, &root);
    let root_name = root
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .filter(|name| !name.is_empty());
    parse_segments(&segments, kind, root_name.as_deref())
}

/// Parse path segments where the last segment is the file name.
pub fn parse_segments(segments: &[String], kind: MediaKind, root_name: Option<&str>) -> Parsed {
    let Some(file_name) = segments.last() else {
        return Parsed::default();
    };
    let file_stem = clean_stem(file_name);
    let folders = &segments[..segments.len().saturating_sub(1)];
    let joined = segments.join("/");
    let explicit_id = extract_explicit_id(&joined).or_else(|| extract_explicit_id(&file_stem));

    let mut season_folder_index = None;
    for (index, folder) in folders.iter().enumerate().rev() {
        if season_number_from_folder(folder).is_some() {
            season_folder_index = Some(index);
            break;
        }
    }
    let root_season = root_name.and_then(season_number_from_folder);
    let season_from_folder = season_folder_index
        .and_then(|index| season_number_from_folder(&folders[index]))
        .or(root_season);
    let episode = match_episode(
        &file_stem,
        kind,
        season_folder_index.is_some() || root_season.is_some(),
    );
    let is_special = season_from_folder == Some(0)
        || episode
            .as_ref()
            .is_some_and(|episode| episode.season == 0 && season_folder_index.is_some());
    let show_kind = kind.is_series()
        || (kind == MediaKind::Auto
            && (episode.is_some() || season_folder_index.is_some() || root_season.is_some()));
    let series_folder = season_folder_index
        .filter(|index| *index > 0)
        .map(|index| folders[index - 1].as_str())
        .filter(|folder| !is_category_folder(folder));
    let root_title = root_name.filter(|name| !is_category_folder(name));
    let prefix = episode
        .as_ref()
        .filter(|episode| {
            !matches!(
                episode.kind,
                EpisodeKind::NamedSeason | EpisodeKind::LeadingSeason
            )
        })
        .map(|episode| &file_stem[..episode.index])
        .unwrap_or(&file_stem);

    let (raw, title_from_folder) = if show_kind {
        if episode
            .as_ref()
            .is_some_and(|episode| episode.kind == EpisodeKind::Bare)
        {
            if let Some(folder) = series_folder {
                (folder.to_string(), true)
            } else if let Some(folder) = folders.last() {
                (folder.clone(), true)
            } else if let Some(root) = root_title {
                (root.to_string(), true)
            } else {
                (file_stem.clone(), false)
            }
        } else if let Some(folder) = series_folder {
            (folder.to_string(), true)
        } else if season_folder_index == Some(0) && root_title.is_some() {
            (root_title.unwrap_or_default().to_string(), true)
        } else if !prefix.is_empty() {
            (prefix.to_string(), false)
        } else if let Some(folder) = folders.last() {
            (folder.clone(), true)
        } else {
            (file_stem.clone(), false)
        }
    } else {
        // A season folder ("S01") never names a title; look past it to the show.
        let folder = folders
            .iter()
            .rev()
            .find(|folder| !is_extra_folder(folder) && season_number_from_folder(folder).is_none());
        let usable = folder.filter(|folder| !(is_category_folder(folder) && !file_stem.is_empty()));
        if let Some(folder) = usable {
            (folder.clone(), true)
        } else if !prefix.is_empty() {
            (prefix.to_string(), false)
        } else {
            (file_stem.clone(), false)
        }
    };

    let mut year = extract_year(&raw);
    if year.is_none() && raw != file_stem {
        year = extract_year(&file_stem);
    }
    let title = clean_title(&raw, year, &file_stem);

    let season = match &episode {
        Some(episode) => season_from_folder.or(Some(episode.season)).or(Some(1)),
        None if show_kind => season_from_folder.or(Some(1)),
        None => None,
    };
    let episode_number = episode
        .as_ref()
        .map(|episode| episode.episode)
        .or(if show_kind { Some(1) } else { None });
    let rest = episode
        .as_ref()
        .filter(|episode| episode.end_index < file_stem.len())
        .map(|episode| &file_stem[episode.end_index..])
        .unwrap_or("");
    let episode_title = episode
        .as_ref()
        .and_then(|_| clean_episode_title(rest, year));

    Parsed {
        title,
        year,
        season,
        episode: episode_number,
        episode_end: episode.as_ref().and_then(|episode| episode.episode_end),
        explicit_id,
        is_special,
        episode_title,
        title_from_folder,
    }
}

fn root_for(path: &Path, roots: &[String]) -> PathBuf {
    roots
        .iter()
        .filter(|root| path.starts_with(root))
        .max_by_key(|root| root.len())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            path.ancestors()
                .last()
                .map(PathBuf::from)
                .unwrap_or_default()
        })
}

fn segments(path: &Path, root: &Path) -> Vec<String> {
    path.strip_prefix(root)
        .unwrap_or(path)
        .components()
        .map(|component| component.as_os_str().to_string_lossy().into_owned())
        .filter(|segment| !segment.is_empty())
        .collect()
}

fn clean_stem(name: &str) -> String {
    let stem = Path::new(name)
        .file_stem()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_else(|| name.to_string());
    let stem = LEADING_BRACKET.replace(&stem, "");
    CRC.replace(&stem, "").into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Fixtures {
        cases: Vec<Case>,
    }

    #[derive(Deserialize)]
    struct Case {
        name: String,
        path: String,
        kind: MediaKind,
        expected: serde_json::Value,
    }

    #[test]
    fn shared_filename_fixtures() {
        let fixtures: Fixtures =
            serde_json::from_str(include_str!("../../fixtures/filenames.json")).unwrap();
        for case in fixtures.cases {
            let parsed = parse_path(Path::new(&case.path), case.kind, &[]);
            let expected = case.expected.as_object().expect("expected object");
            for (key, value) in expected {
                match key.as_str() {
                    "title" => {
                        assert_eq!(parsed.title, value.as_str().unwrap(), "{} title", case.name)
                    }
                    "year" => assert_eq!(parsed.year, value.as_i64(), "{} year", case.name),
                    "season" => assert_eq!(parsed.season, value.as_i64(), "{} season", case.name),
                    "episode" => {
                        assert_eq!(parsed.episode, value.as_i64(), "{} episode", case.name)
                    }
                    "episodeEnd" => assert_eq!(
                        parsed.episode_end,
                        value.as_i64(),
                        "{} episodeEnd",
                        case.name
                    ),
                    "explicitId" => assert_eq!(
                        parsed.explicit_id,
                        value.as_i64(),
                        "{} explicitId",
                        case.name
                    ),
                    "episodeTitle" => assert_eq!(
                        parsed.episode_title.as_deref(),
                        value.as_str(),
                        "{} episodeTitle",
                        case.name
                    ),
                    "isSpecial" => assert_eq!(
                        parsed.is_special,
                        value.as_bool().unwrap(),
                        "{} isSpecial",
                        case.name
                    ),
                    other => panic!("unknown expected key {other}"),
                }
            }
        }
    }

    #[test]
    fn preserves_title_starting_with_e() {
        for marker in ["S01E01", "S01E01E02", "S01E01-E02"] {
            let parsed = parse_segments(&[format!("Show {marker} End.mkv")], MediaKind::Tv, None);
            assert_eq!(parsed.episode_title.as_deref(), Some("End"), "{marker}");
        }
    }

    #[test]
    fn parses_relative_paths() {
        let segments = [
            "Show".to_string(),
            "Season 2".to_string(),
            "Show.S02E03.mkv".to_string(),
        ];
        let parsed = parse_segments(&segments, MediaKind::Tv, None);
        assert_eq!(parsed.title, "Show");
        assert_eq!((parsed.season, parsed.episode), (Some(2), Some(3)));
    }

    #[test]
    fn normalizes_unicode_titles() {
        assert_eq!(
            normalize_title("Léon: The Professional"),
            "léon the professional"
        );
        assert_eq!(match_key("Léon: The Professional"), "léontheprofessional");
    }
}

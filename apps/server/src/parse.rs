//! File-name parser: turns paths into title/year/season/episode, with explicit
//! `[tmdbid-123]` tags winning over parsed names. Port of the Bun `parse.ts`.

use std::path::{Path, PathBuf};

use flux_media_core::filename;
use once_cell::sync::Lazy;
use regex::Regex;

#[derive(Clone, Debug, Default)]
pub struct Parsed {
    pub title: String,
    pub year: Option<i64>,
    pub season: Option<i64>,
    pub episode: Option<i64>,
    pub episode_end: Option<i64>,
    pub explicit_id: Option<i64>,
    pub is_special: bool,
}

pub const VIDEO_EXTENSIONS: &[&str] = &["mkv", "mp4", "m4v", "webm", "avi", "mov", "ts"];

pub fn is_video(path: &Path) -> bool {
    filename::is_video(path, VIDEO_EXTENSIONS)
}

pub static EXTRA_FOLDER: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(sample|extras?|featurettes?|behind[ ._-]the[ ._-]scenes?|trailers?)$").unwrap());
pub static SEASON_FOLDER: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(?:s\d{1,2}|season[\s._-]*\d+|specials)$").unwrap());

/// Lowercase, strip punctuation and leading articles: the sort/search key.
pub fn normalize_title(t: &str) -> String {
    static NON: Lazy<Regex> = Lazy::new(|| Regex::new(r"[^a-z0-9 ]+").unwrap());
    static ART: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(the|a|an)\s+").unwrap());
    static WS: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());
    let lower = t.to_lowercase();
    let s = NON.replace_all(&lower, " ");
    let s = ART.replace(&s, "");
    WS.replace_all(&s, " ").trim().to_string()
}

pub use filename::explicit_tmdb_id as extract_explicit_id;

fn title_and_year(source: &str, trusted_folder: bool) -> (String, Option<i64>) {
    let source = filename::without_tmdb_tag(source);
    let parsed_year = filename::year(&source);
    let title_source = parsed_year.as_ref().map_or(source.as_ref(), |(_, span)| &source[..span.start]);
    let title = if trusted_folder { filename::clean_title(title_source) } else { filename::release_title(title_source) };
    (title, parsed_year.map(|(year, _)| i64::from(year)))
}

fn stem(path: &Path) -> String {
    path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

fn root_for<'a>(path: &Path, roots: &'a [String]) -> PathBuf {
    let p = path.to_string_lossy();
    roots
        .iter()
        .find(|r| p.starts_with(r.as_str()))
        .map(PathBuf::from)
        .unwrap_or_else(|| path.parent().and_then(Path::parent).map(PathBuf::from).unwrap_or_default())
}

fn segments(path: &Path, root: &Path) -> Vec<String> {
    path.strip_prefix(root)
        .unwrap_or(path)
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .collect()
}

pub fn parse_path(path: &Path, library_type: &str, roots: &[String]) -> Parsed {
    let explicit_id = extract_explicit_id(&path.to_string_lossy());
    let file = stem(path);
    let root = root_for(path, roots);
    let segs = segments(path, &root);
    if library_type != "movies" {
        let root_name = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        return parse_tv(&segs, &file, explicit_id, &root_name);
    }
    parse_movie(&segs, &file, explicit_id)
}

fn parse_tv(segs: &[String], file: &str, explicit_id: Option<i64>, root_name: &str) -> Parsed {
    static SPECIAL: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(?:specials|s0{1,2}|season[\s._-]*0{1,2})$").unwrap());
    static SEASON_SUFFIX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)[\s._-]+(?:S\d{1,2}|Season[\s._-]*\d{1,2})$").unwrap());
    let season_idx = segs.iter().position(|s| SEASON_FOLDER.is_match(s.trim()));
    let is_special = season_idx.is_some_and(|i| SPECIAL.is_match(segs[i].trim()));
    let series_seg = match season_idx {
        Some(i) if i > 0 => segs[i - 1].clone(),
        None if segs.len() > 1 => segs[0].clone(),
        _ => root_name.to_string(),
    };
    let base = if series_seg.is_empty() { file } else { &series_seg };
    let (title, series_year) = title_and_year(base, !series_seg.is_empty());
    let title = SEASON_SUFFIX.replace(&title, "").to_string();
    let ep = filename::episode(file);
    Parsed {
        title: if title.is_empty() { file.to_string() } else { title },
        year: series_year,
        season: ep.as_ref().map(|e| i64::from(e.season)).or(is_special.then_some(0)),
        episode: ep.as_ref().map(|e| i64::from(e.first)),
        episode_end: ep.and_then(|e| e.last).map(i64::from),
        explicit_id,
        is_special,
    }
}

fn parse_movie(segs: &[String], file: &str, explicit_id: Option<i64>) -> Parsed {
    let folders = &segs[..segs.len().saturating_sub(1)];
    let folder = folders.iter().rev().find(|s| !EXTRA_FOLDER.is_match(s)).cloned().unwrap_or_default();
    let source = if folder.is_empty() { file } else { &folder };
    let (title, year) = title_and_year(source, !folder.is_empty());
    Parsed {
        title: if title.is_empty() { file.to_string() } else { title },
        year,
        explicit_id,
        ..Default::default()
    }
}

/// Groups the files of one movie folder.
pub fn movie_folder_key(path: &Path, roots: &[String]) -> String {
    let root = root_for(path, roots);
    let segs = segments(path, &root);
    let mut folder: Vec<String> = segs[..segs.len().saturating_sub(1)].to_vec();
    if folder.last().is_some_and(|f| EXTRA_FOLDER.is_match(f)) {
        folder.pop();
    }
    if folder.is_empty() { stem(path) } else { folder.join("/") }
}

/// Groups the files of one TV series.
pub fn tv_series_folder_key(path: &Path, roots: &[String]) -> String {
    let root = root_for(path, roots);
    let root_key = root.to_string_lossy().into_owned();
    let segs = segments(path, &root);
    if segs.len() == 1 {
        return root_key;
    }
    let mut dir: Vec<String> = segs[..segs.len() - 1].to_vec();
    if dir.last().is_some_and(|d| SEASON_FOLDER.is_match(d.trim())) {
        dir.pop();
        if dir.is_empty() {
            return root_key;
        }
    }
    if dir.is_empty() { root_key } else { dir.join("/") }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn movie_in_folder() {
        let roots = vec!["/m".to_string()];
        let p = parse_path(Path::new("/m/The Matrix (1999)/The.Matrix.1999.1080p.mkv"), "movies", &roots);
        assert_eq!(p.title, "The Matrix");
        assert_eq!(p.year, Some(1999));
    }

    #[test]
    fn movie_in_root() {
        let roots = vec!["/m".to_string()];
        let p = parse_path(Path::new("/m/Flux Smoke Test (2020).mp4"), "movies", &roots);
        assert_eq!(p.title, "Flux Smoke Test");
        assert_eq!(p.year, Some(2020));
        assert_eq!(movie_folder_key(Path::new("/m/Flux Smoke Test (2020).mp4"), &roots), "Flux Smoke Test (2020)");
    }

    #[test]
    fn tv_episode() {
        let roots = vec!["/tv".to_string()];
        let path = Path::new("/tv/Show Name (2010)/Season 01/Show.Name.S01E02-E03.mkv");
        let p = parse_path(path, "tv", &roots);
        assert_eq!(p.title, "Show Name");
        assert_eq!((p.season, p.episode, p.episode_end), (Some(1), Some(2), Some(3)));
        assert_eq!(tv_series_folder_key(path, &roots), "Show Name (2010)");
    }

    #[test]
    fn release_title_and_folder_identity_are_independent() {
        let roots = vec!["/m".to_string()];
        let cases = [
            ("Knives.Out.2019.2160p.mkv", "Knives Out", Some(2019)),
            ("Spider-Man.Homecoming.2017.mkv", "Spider-Man Homecoming", Some(2017)),
            ("Blade.Runner.2049.(2017).mkv", "Blade Runner 2049", Some(2017)),
            ("1917.mkv", "1917", None),
            ("The.French.Dispatch.2021.1080p.mkv", "The French Dispatch", Some(2021)),
        ];
        for (file, title, year) in cases {
            let path = Path::new("/m").join(file);
            let parsed = parse_path(&path, "movies", &roots);
            assert_eq!((parsed.title.as_str(), parsed.year), (title, year));
            assert_eq!(movie_folder_key(&path, &roots), path.file_stem().unwrap().to_str().unwrap());
        }
    }

    #[test]
    fn explicit_id_and_normalize() {
        assert_eq!(extract_explicit_id("Movie [tmdbid-603]"), Some(603));
        assert_eq!(normalize_title("The Lord of the Rings!"), "lord of the rings");
    }
}

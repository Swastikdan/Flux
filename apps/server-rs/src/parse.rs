//! File-name parser: turns paths into title/year/season/episode, with explicit
//! `[tmdbid-123]` tags winning over parsed names. Port of the Bun `parse.ts`.

use std::path::{Path, PathBuf};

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
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| VIDEO_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

pub static EXTRA_FOLDER: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^(sample|extras?|featurettes?|behind[ ._-]the[ ._-]scenes?|trailers?)$").unwrap());
pub static SEASON_FOLDER: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(?:s\d{1,2}|season[\s._-]*\d+|specials)$").unwrap());

static NOISE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\b(2160p|1080p|1080i|720p|480p|4k|uhd|bluray|blu-?ray|bdrip|brrip|web-?dl|webrip|web|hdtv|dvdrip|dvd|x264|x265|h\.?264|h\.?265|hevc|av1|aac|ac3|eac3|dts(?:-hd)?(?:-?ma)?|truehd|atmos|ddp?\d(?:\.\d)?|5\s?1|7\s?1|2\s?0|hdr(?:10)?(?:\+)?|dolby|vision|remux|proper|repack|extended|unrated|remastered|improved|internal|amzn|nf|atvp|hmax|dsnp|max|pcm|flac|true|dual(\s?audio)?|multi(\s?subs)?[^ ]*|hq|10bit|8bit)\b").unwrap()
});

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

/// Strip separators, release noise, resolution tags and trailing groups.
pub fn clean_name(raw: &str) -> String {
    static SEP: Lazy<Regex> = Lazy::new(|| Regex::new(r"[._]+").unwrap());
    static TAG: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[(?:\w+\s*[=:\-]\s*\w+)\]").unwrap());
    static PAREN: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\((?:[^)]*(?:1080p|720p|2160p|x26[45]|hevc|web|bluray)[^)]*)\)").unwrap());
    static GROUP: Lazy<Regex> = Lazy::new(|| Regex::new(r"-{1,2}\s*[^-()]*$").unwrap());
    static WS: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());
    let s = SEP.replace_all(raw, " ");
    let s = NOISE.replace_all(&s, " ");
    let s = TAG.replace_all(&s, " ");
    let s = PAREN.replace_all(&s, " ");
    let s = GROUP.replace_all(&s, " ");
    WS.replace_all(&s, " ").trim().to_string()
}

pub fn extract_explicit_id(text: &str) -> Option<i64> {
    static ID: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)[\[{]tmdb(?:id)?\s*[=:\-]\s*(\d+)[\]}]").unwrap());
    ID.captures(text).and_then(|c| c[1].parse().ok())
}

fn current_year() -> i64 {
    time::OffsetDateTime::now_utc().year() as i64
}

fn extract_year(text: &str) -> Option<i64> {
    // `(?=\s|$)` has no lookahead in the regex crate; check the next char.
    static YEAR: Lazy<Regex> = Lazy::new(|| Regex::new(r"\(?((?:19|20)\d{2})\)?").unwrap());
    for c in YEAR.captures_iter(text) {
        let whole = c.get(0).unwrap();
        let next = text[whole.end()..].chars().next();
        if next.is_none() || next.is_some_and(char::is_whitespace) {
            let y: i64 = c[1].parse().ok()?;
            return (1900..=current_year() + 1).contains(&y).then_some(y);
        }
    }
    None
}

fn extract_episode(text: &str) -> Option<(i64, i64, Option<i64>)> {
    static SXE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\bS(\d{1,2})\s*[._\s]*E(\d{1,3})(?:\s*[-–E]+\s*E?(\d{1,3}))?").unwrap());
    static NXN: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\b(\d{1,2})x(\d{1,3})\b").unwrap());
    if let Some(c) = SXE.captures(text) {
        return Some((c[1].parse().ok()?, c[2].parse().ok()?, c.get(3).and_then(|m| m.as_str().parse().ok())));
    }
    NXN.captures(text).and_then(|c| Some((c[1].parse().ok()?, c[2].parse().ok()?, None)))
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

static PAREN_YEAR: Lazy<Regex> = Lazy::new(|| Regex::new(r"\(\d{4}\)").unwrap());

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
    static SPECIAL: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)specials|^season[\s._-]*0{1,2}$").unwrap());
    static SEASON_SUFFIX: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)[\s._-]+(?:S\d{1,2}|Season[\s._-]*\d{1,2})$").unwrap());
    let season_idx = segs.iter().position(|s| SEASON_FOLDER.is_match(s.trim()));
    let is_special = season_idx.is_some_and(|i| SPECIAL.is_match(&segs[i]));
    let series_seg = match season_idx {
        Some(i) if i > 0 => segs[i - 1].clone(),
        _ if segs.len() > 1 => segs[0].clone(),
        _ => root_name.to_string(),
    };
    let series_year = extract_year(&series_seg);
    let base = if series_seg.is_empty() { file.to_string() } else { series_seg.clone() };
    let title = clean_name(&PAREN_YEAR.replace_all(&base, ""));
    let title = SEASON_SUFFIX.replace(&title, "").to_string();
    let ep = extract_episode(file).or_else(|| season_idx.and_then(|i| extract_episode(&segs[i])));
    Parsed {
        title: if title.is_empty() { file.to_string() } else { title },
        year: series_year,
        season: ep.map(|e| e.0).or(is_special.then_some(0)),
        episode: ep.map(|e| e.1),
        episode_end: ep.and_then(|e| e.2),
        explicit_id,
        is_special,
    }
}

fn parse_movie(segs: &[String], file: &str, explicit_id: Option<i64>) -> Parsed {
    static EXT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\.[a-z]{2,4}$").unwrap());
    let folders = &segs[..segs.len().saturating_sub(1)];
    let folder = folders.iter().rev().find(|s| !EXTRA_FOLDER.is_match(s)).cloned().unwrap_or_default();
    let source = if folder.is_empty() { EXT.replace(file, "").to_string() } else { folder };
    let year = extract_year(&source);
    let title = clean_name(&PAREN_YEAR.replace_all(&source, ""));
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
    fn explicit_id_and_normalize() {
        assert_eq!(extract_explicit_id("Movie [tmdbid-603]"), Some(603));
        assert_eq!(normalize_title("The Lord of the Rings!"), "lord of the rings");
    }
}

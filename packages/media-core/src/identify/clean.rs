//! Title cleanup: release-tag truncation, year extraction and separator
//! normalization.

use once_cell::sync::Lazy;
use regex::Regex;

use super::{EXPLICIT_ID, WHITESPACE};
use crate::spec::SPEC;

/// Release-group and quality tokens; everything after the first is noise.
static RELEASE_BOUNDARY: Lazy<Regex> = Lazy::new(|| {
    let mut tokens = SPEC.release_boundary_tokens.clone();
    tokens.sort_by_key(|token| std::cmp::Reverse(token.len()));
    let pattern = format!(
        r"(?i)\b(?:{})\b",
        tokens
            .iter()
            .map(|token| regex::escape(token))
            .collect::<Vec<_>>()
            .join("|")
    );
    Regex::new(&pattern).expect("release boundary tokens")
});

static PAREN_YEAR: Lazy<Regex> = Lazy::new(|| Regex::new(r"\(((?:19|20)\d{2})\)").unwrap());
static YEAR: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?:^|[ ._(\[-])((?:19|20)\d{2})(?:$|[ ._)\]-])").unwrap());

static TRAILING_GROUP: Lazy<Regex> = Lazy::new(|| Regex::new(r"-\s*[A-Z0-9]{2,}$").unwrap());
static PAREN_NOISE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\([^)]*(?:2160p|1080p|720p|480p|4k|uhd|x26[45]|hevc|web|bluray)[^)]*\)")
        .unwrap()
});

static SEPARATORS: Lazy<Regex> = Lazy::new(|| Regex::new(r"[._]+").unwrap());

static TRIM_TITLE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^[\s\-–—\[\](){}]+|[\s\-–—\[\](){}]+$").unwrap());

fn current_year() -> i64 {
    use time::OffsetDateTime;
    OffsetDateTime::now_utc().year() as i64
}

pub(super) fn extract_year(value: &str) -> Option<i64> {
    if let Some(captures) = PAREN_YEAR.captures(value) {
        return captures
            .get(1)
            .and_then(|year| year.as_str().parse().ok())
            .and_then(bounded_year);
    }
    let matches: Vec<_> = YEAR.captures_iter(value).collect();
    let last = matches.last()?;
    let whole = last.get(0)?;
    if matches.len() == 1 && whole.start() == 0 {
        return None;
    }
    last.get(1)?.as_str().parse().ok().and_then(bounded_year)
}

fn bounded_year(year: i64) -> Option<i64> {
    (1900..=current_year() + 1).contains(&year).then_some(year)
}

fn truncate_at_release(value: &str) -> String {
    RELEASE_BOUNDARY
        .find(value)
        .map(|found| value[..found.start()].to_string())
        .unwrap_or_else(|| value.to_string())
}

pub(super) fn clean_title(raw: &str, year: Option<i64>, fallback: &str) -> String {
    let mut title = strip_explicit_id(&truncate_at_release(raw));
    title = PAREN_NOISE.replace_all(&title, " ").into_owned();
    if let Some(year) = year {
        let pattern = format!(r"\(?\b{year}\b\)?");
        if let Ok(year_re) = Regex::new(&pattern) {
            title = year_re.replace_all(&title, " ").into_owned();
        }
    }
    title = SEPARATORS.replace_all(&title, " ").into_owned();
    title = TRAILING_GROUP.replace(&title, " ").into_owned();
    title = WHITESPACE.replace_all(&title, " ").into_owned();
    title = TRIM_TITLE.replace_all(&title, "").into_owned();
    if title.is_empty() {
        title = TRIM_TITLE
            .replace_all(
                &SEPARATORS.replace_all(&truncate_at_release(fallback), " "),
                "",
            )
            .trim()
            .to_string();
    }
    if title.is_empty() {
        fallback.to_string()
    } else {
        title
    }
}

fn strip_explicit_id(value: &str) -> String {
    EXPLICIT_ID.replace_all(value, " ").into_owned()
}

pub(super) fn clean_episode_title(raw: &str, year: Option<i64>) -> Option<String> {
    let mut title = truncate_at_release(raw);
    title = PAREN_NOISE.replace_all(&title, " ").into_owned();
    title = SEPARATORS.replace_all(&title, " ").into_owned();
    title = WHITESPACE.replace_all(&title, " ").into_owned();
    title = TRIM_TITLE.replace_all(&title, "").into_owned();
    if let Some(year) = year {
        let pattern = format!(r"\b{year}\b");
        if let Ok(year_re) = Regex::new(&pattern) {
            title = year_re.replace_all(&title, "").trim().to_string();
        }
    }
    (!title.is_empty() && !title.chars().all(|character| character.is_ascii_digit()))
        .then_some(title)
}

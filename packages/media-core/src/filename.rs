use regex::Regex;
use std::{ops::Range, path::Path, sync::LazyLock};

pub fn is_video(path: &Path, extensions: &[&str]) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            extensions
                .iter()
                .any(|allowed| extension.eq_ignore_ascii_case(allowed))
        })
}

static TMDB_TAG: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:\[tmdb(?:id)?\s*[=:\-]\s*(\d+)\]|\{tmdb(?:id)?\s*[=:\-]\s*(\d+)\})")
        .unwrap()
});

pub fn explicit_tmdb_id(text: &str) -> Option<i64> {
    TMDB_TAG
        .captures(text)
        .and_then(|capture| {
            capture
                .get(1)
                .or_else(|| capture.get(2))?
                .as_str()
                .parse::<i64>()
                .ok()
        })
        .filter(|id| *id > 0)
}

pub fn without_tmdb_tag(text: &str) -> std::borrow::Cow<'_, str> {
    TMDB_TAG.replace_all(text, " ")
}

pub fn clean_title(text: &str) -> String {
    text.replace(['.', '_'], " ")
        .trim_matches(|c: char| matches!(c, '-' | '–' | '[' | '(') || c.is_whitespace())
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Find a year following a title, keeping the span for removal from the name.
pub fn year(text: &str) -> Option<(u32, Range<usize>)> {
    static YEAR: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?:[\s._]+|^)(\([12]\d{3}\)|\[[12]\d{3}\]|(?:19|20)\d{2})").unwrap()
    });
    let max_year = (time::OffsetDateTime::now_utc().year() + 1) as u32;
    YEAR.captures_iter(text)
        .filter_map(|capture| {
            let token = capture.get(1)?;
            let start = capture.get(0)?.start();
            let suffix = &text[token.end()..];
            if start == 0
                || !suffix
                    .chars()
                    .next()
                    .is_none_or(|c| c.is_whitespace() || matches!(c, '.' | '_' | '-'))
            {
                return None;
            }
            let bracketed = token.as_str().starts_with(['(', '[']);
            let year = token
                .as_str()
                .trim_matches(['(', ')', '[', ']'])
                .parse::<u32>()
                .ok()?;
            ((1900..=max_year).contains(&year) && (bracketed || release_title(suffix).is_empty()))
                .then_some((bracketed, year, start..token.end()))
        })
        .max_by_key(|(bracketed, _, _)| *bracketed)
        .map(|(_, year, span)| (year, span))
}

#[derive(Debug)]
pub struct Episode {
    pub season: u32,
    pub first: u32,
    pub last: Option<u32>,
    pub span: Range<usize>,
}

pub fn episode(text: &str) -> Option<Episode> {
    static SXE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"(?i)(?:^|[\s._\-\[(])S(\d{1,2})[\s._-]*E(\d{1,3})(?:\s*(?:[-–]\s*E?|E)(\d{1,3}))?",
        )
        .unwrap()
    });
    static NXN: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)(?:^|[\s._\-\[(])(\d{1,2})x(\d{1,3})").unwrap());
    SXE.captures_iter(text)
        .chain(NXN.captures_iter(text))
        .find_map(|capture| {
            let span = capture.get(0)?.range();
            if text[span.end..].starts_with(|c: char| c.is_alphanumeric()) {
                return None;
            }
            let first = capture[2].parse().ok()?;
            let last = capture
                .get(3)
                .and_then(|number| number.as_str().parse().ok());
            Some(Episode {
                season: capture[1].parse().ok()?,
                first,
                last,
                span,
            })
        })
}

/// Strip trailing release information from filename text. Callers should use
/// the plain title cleaner for trusted folder names.
pub fn release_title(text: &str) -> String {
    static JUNK: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r"(?i)[\s._\-\[(](?:2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr\d*|dv|10bit|8bit|x26[45]|h\.?26[45]|hevc|avc|av1|web[\s._-]?dl|webrip|bluray|blu-ray|brrip|bdrip|hdtv|dvdrip|remux|repack|amzn|dsnp|hmax|atvp|aac\d?|ac3|eac3|ddp?\d?|dts|atmos|truehd|msubs?|esubs?|subbed|dubbed)(?:[\s._\-\])]|$).*$"
    ).unwrap()
    });
    clean_title(&JUNK.replace(&format!(" {text}"), ""))
}

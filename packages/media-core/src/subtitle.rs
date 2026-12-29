//! Normalized OpenSubtitles results for the server, macOS app and mobile.
//!
//! The Stremio addon is the same upstream for every client. Keeping URL
//! validation, name fallbacks, deduplication, language filtering and limits
//! here means the web proxy, macOS panel and mobile sheet show the same rows.

use std::collections::HashSet;
use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleResult {
    pub id: String,
    pub url: String,
    pub language: String,
    pub name: String,
}

pub const DEFAULT_LIMIT: usize = 60;

static STREMIO: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^https://subs\d*\.strem\.io/").unwrap());

pub fn url_ok(url: &str) -> bool {
    STREMIO.is_match(url)
}

fn base_language(language: &str) -> String {
    language
        .trim()
        .to_lowercase()
        .split(['-', '_'])
        .next()
        .unwrap_or_default()
        .to_string()
}

/// Parses the addon's `{ subtitles: [...] }`, keeping only valid, unique rows.
pub fn parse_results(
    value: &Value,
    language: Option<&str>,
    limit: usize,
) -> Result<Vec<SubtitleResult>, String> {
    let list = value
        .get("subtitles")
        .and_then(Value::as_array)
        .ok_or("Unexpected response from OpenSubtitles.")?;
    let wanted = language
        .and_then(|value| crate::language::language_identity(value).or_else(|| {
            let base = base_language(value);
            (!base.is_empty()).then_some(base)
        }));
    let limit = if limit == 0 { usize::MAX } else { limit };
    let mut seen = HashSet::new();
    let mut results = Vec::new();
    for entry in list {
        let (Some(id), Some(url), Some(lang)) = (
            entry.get("id").and_then(Value::as_str),
            entry.get("url").and_then(Value::as_str),
            entry.get("lang").and_then(Value::as_str),
        ) else {
            continue;
        };
        if !url_ok(url) {
            continue;
        }
        if let Some(wanted) = wanted.as_deref() {
            let entry_lang = crate::language::language_identity(lang).unwrap_or_else(|| base_language(lang));
            if entry_lang != wanted {
                continue;
            }
        }
        if !seen.insert(id.to_string()) {
            continue;
        }
        let name = ["subtitleFileName", "SubFileName", "name", "title"]
            .iter()
            .find_map(|key| entry.get(*key).and_then(Value::as_str))
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("Subtitle {id}"));
        results.push(SubtitleResult {
            id: id.to_string(),
            url: url.to_string(),
            language: lang.to_string(),
            name,
        });
        if results.len() >= limit {
            break;
        }
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Deserialize)]
    struct Fixtures {
        cases: Vec<Case>,
    }

    #[derive(serde::Deserialize)]
    struct Case {
        name: String,
        language: Option<String>,
        limit: usize,
        payload: Value,
        expected: Value,
    }

    #[test]
    fn shared_subtitle_fixtures() {
        let fixtures: Fixtures =
            serde_json::from_str(include_str!("../fixtures/subtitles.json")).unwrap();
        for case in fixtures.cases {
            let parsed = parse_results(&case.payload, case.language.as_deref(), case.limit)
                .unwrap_or_else(|error| panic!("{}: {error}", case.name));
            let actual = serde_json::to_value(&parsed).unwrap();
            assert_eq!(actual, case.expected, "{}", case.name);
        }
    }
}

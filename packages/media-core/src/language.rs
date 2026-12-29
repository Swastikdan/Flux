//! One language map and one sidecar-language rule for every Flux client.
//!
//! `spec/media.json` owns the codes. The TypeScript package reads the same map
//! through `mediaLanguageName`, and `@flux/media-text` re-exports it.

use std::sync::LazyLock;

use once_cell::sync::Lazy;
use regex::Regex;

use crate::spec::SPEC;

static LANGUAGE_CODES: Lazy<std::collections::BTreeMap<String, String>> = Lazy::new(|| {
    SPEC.language_names
        .iter()
        .map(|(code, name)| (code.to_lowercase(), name.clone()))
        .collect()
});

/// `eng`, `en-US`, or `English` → a reader-friendly language name.
pub fn language_name(value: &str) -> Option<String> {
    let raw = value.trim();
    if raw.is_empty() {
        return None;
    }
    let base = raw
        .to_lowercase()
        .split(['-', '_'])
        .next()
        .unwrap_or_default()
        .to_string();
    if let Some(name) = LANGUAGE_CODES.get(&base) {
        return Some(name.clone());
    }
    if matches!(base.as_str(), "und" | "mul" | "zxx") {
        return None;
    }
    if base.len() >= 2
        && base.len() <= 3
        && base
            .chars()
            .all(|character| character.is_ascii_alphabetic())
    {
        return None;
    }
    let mut characters = raw.chars();
    Some(characters.next()?.to_uppercase().collect::<String>() + characters.as_str())
}

/// `eng`, `en-US`, or `English` → a normalized BCP-47-ish tag.
pub fn language_tag(value: &str) -> Option<String> {
    let tag = value.trim().to_lowercase().replace('_', "-");
    if tag.is_empty()
        || matches!(
            tag.split('-').next().unwrap_or_default(),
            "und" | "mul" | "zxx" | "unknown"
        )
    {
        return None;
    }
    Some(tag)
}

static LANGUAGE_BY_NAME: LazyLock<std::collections::BTreeMap<String, String>> = LazyLock::new(|| {
    let mut map: std::collections::BTreeMap<String, String> = std::collections::BTreeMap::new();
    for (code, name) in LANGUAGE_CODES.iter() {
        let key = name.to_lowercase();
        map.entry(key)
            .and_modify(|existing| {
                if code.len() < existing.len() {
                    *existing = code.clone();
                }
            })
            .or_insert_with(|| code.clone());
    }
    map
});

/// Recognize both language tags and demuxers' human-readable language names.
pub fn language_identity(value: &str) -> Option<String> {
    let tag = language_tag(value)?;
    let base = tag.split('-').next().unwrap_or_default();
    if let Some(name) = LANGUAGE_CODES.get(base) {
        return LANGUAGE_BY_NAME.get(&name.to_lowercase()).cloned();
    }
    if let Some(code) = LANGUAGE_BY_NAME.get(&tag) {
        return Some(code.clone());
    }
    if (base.len() == 2 || base.len() == 3) && base.chars().all(|c| c.is_ascii_lowercase()) {
        Some(base.to_string())
    } else {
        Some(tag)
    }
}

static SIDECAR_SUFFIX: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$").unwrap());
static SIDECAR_TECHNICAL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)(?:\.(?:forced|sdh|cc))+$").unwrap());

/// Sidecars commonly end in .en-US.srt, .eng.forced.srt, or .hi.sdh.vtt.
pub fn sidecar_language(filename: &str) -> Option<String> {
    let stem = filename
        .rsplit_once('.')
        .map(|(stem, _)| stem)
        .unwrap_or(filename);
    let stem = SIDECAR_TECHNICAL.replace(stem, "");
    let suffix = stem.rsplit('.').next()?;
    if suffix == stem {
        return None;
    }
    let tag = suffix.replace('_', "-").to_lowercase();
    if !SIDECAR_SUFFIX.is_match(&tag) || language_name(&tag)?.is_empty() {
        return None;
    }
    Some(tag)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_sidecar_language_suffixes() {
        assert_eq!(
            sidecar_language("Movie.en-US.srt").as_deref(),
            Some("en-us")
        );
        assert_eq!(
            sidecar_language("Movie.pt-BR.sdh.vtt").as_deref(),
            Some("pt-br")
        );
        assert_eq!(
            sidecar_language("Movie.eng.forced.srt").as_deref(),
            Some("eng")
        );
        assert_eq!(sidecar_language("Movie.hi.sdh.vtt").as_deref(), Some("hi"));
        assert_eq!(sidecar_language("Movie.srt"), None);
        assert_eq!(sidecar_language("Movie.english.srt"), None);
    }

    #[test]
    fn maps_codes_and_names() {
        assert_eq!(language_name("eng").as_deref(), Some("English"));
        assert_eq!(language_name("en-US").as_deref(), Some("English"));
        assert_eq!(language_name("und"), None);
        assert_eq!(language_identity("en").as_deref(), Some("en"));
        assert_eq!(language_identity("eng").as_deref(), Some("en"));
        assert_eq!(language_identity("English").as_deref(), Some("en"));
        assert_eq!(language_identity("pt_BR").as_deref(), Some("pt"));
        assert_eq!(language_identity("klingon").as_deref(), Some("klingon"));
        assert_eq!(language_identity("es"), Some("es".into()));
        assert_ne!(language_identity("es"), language_identity("est"));
    }
}

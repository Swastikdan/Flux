use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct LibrarySettings {
    pub certification_country: String,
    pub image_language: String,
    pub exclude_from_search: bool,
    pub merge_folders: bool,
    pub scan_mode: String,
    pub sample_mb: u32,
    pub plex_ignore: bool,
    pub multi_part: bool,
}

impl Default for LibrarySettings {
    fn default() -> Self {
        Self {
            certification_country: String::new(),
            image_language: String::new(),
            exclude_from_search: false,
            merge_folders: false,
            scan_mode: "default".into(),
            sample_mb: 0,
            plex_ignore: false,
            multi_part: false,
        }
    }
}

impl LibrarySettings {
    pub fn parse(raw: Option<String>) -> Self {
        raw.and_then(|s| serde_json::from_str::<Self>(&s).ok())
            .filter(Self::valid)
            .unwrap_or_default()
    }

    pub fn valid(&self) -> bool {
        let code = |s: &str| s.len() == 2 && s.bytes().all(|b| b.is_ascii_alphabetic());
        let lang = &self.image_language;
        (self.certification_country.is_empty() || code(&self.certification_country))
            && (lang.is_empty()
                || code(lang)
                || lang
                    .split_once('-')
                    .is_some_and(|(l, r)| code(l) && code(r)))
            && matches!(self.scan_mode.as_str(), "default" | "files" | "folders")
    }

    pub fn region<'a>(&'a self, inherited: &'a str) -> &'a str {
        if self.certification_country.is_empty() {
            inherited
        } else {
            &self.certification_country
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_defaults_and_safe_overrides() {
        for raw in [None, Some("{}".into()), Some("invalid".into())] {
            let settings = LibrarySettings::parse(raw);
            assert_eq!(settings.scan_mode, "default");
            assert_eq!(settings.region("US"), "US");
            assert!(!settings.exclude_from_search);
        }
        let settings = LibrarySettings::parse(Some(
            r#"{"imageLanguage":"fr-FR","certificationCountry":"GB","sampleMb":10}"#.into(),
        ));
        assert_eq!(settings.region("US"), "GB");
        assert_eq!(settings.sample_mb, 10);
        for raw in [
            r#"{"scanMode":"other"}"#,
            r#"{"imageLanguage":"en&x"}"#,
            r#"{"certificationCountry":"USA"}"#,
        ] {
            assert!(
                !serde_json::from_str::<LibrarySettings>(raw)
                    .unwrap()
                    .valid()
            );
        }
    }
}

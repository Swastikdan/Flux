use std::collections::BTreeMap;

use once_cell::sync::Lazy;
use serde::Deserialize;

/// `spec/media.json` is the single rules file for every Flux client.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Spec {
    pub version: u32,
    pub video_extensions: Vec<String>,
    pub subtitle_extensions: Vec<String>,
    pub extra_folders: Vec<String>,
    pub category_folders: Vec<String>,
    pub release_boundary_tokens: Vec<String>,
    pub season_folder_pattern: String,
    pub specials_folder_pattern: String,
    pub language_names: BTreeMap<String, String>,
}

pub static SPEC: Lazy<Spec> = Lazy::new(|| {
    serde_json::from_str(include_str!("../spec/media.json"))
        .expect("packages/media-core/spec/media.json must be valid")
});

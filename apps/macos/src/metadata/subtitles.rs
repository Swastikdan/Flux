//! Online subtitle search (OpenSubtitles via the Stremio addon, like
//! mobile) and saving a chosen result beside the video.

use std::io::{Read, Write};
use std::path::PathBuf;

use serde_json::Value;

pub use flux_media_core::subtitle::SubtitleResult;

use crate::endpoints;

pub fn subtitle_url_ok(url: &str) -> bool {
    flux_media_core::subtitle::url_ok(url)
}

/// Parses the addon's `{ subtitles: [...] }`, keeping only valid, unique rows.
pub fn parse_subtitles(value: &Value) -> std::result::Result<Vec<SubtitleResult>, String> {
    flux_media_core::subtitle::parse_results(value, None, flux_media_core::subtitle::DEFAULT_LIMIT)
}

pub fn search_subtitles(
    imdb: &str,
    episode: Option<(u32, u32)>,
) -> std::result::Result<Vec<SubtitleResult>, String> {
    if !imdb
        .strip_prefix("tt")
        .is_some_and(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err("This title isn’t matched yet. Match it in Fix matches before searching for subtitles.".into());
    }
    let base = endpoints::opensubtitles_base();
    let url = match episode {
        Some((s, e)) => format!("{base}/series/{imdb}:{s}:{e}.json"),
        None => format!("{base}/movie/{imdb}.json"),
    };
    let response = endpoints::no_redirect_agent()
        .get(&url)
        .timeout(endpoints::SUBTITLE_SEARCH_TIMEOUT)
        .call()
        .map_err(|_| "Couldn’t reach OpenSubtitles. Try again.".to_string())?;
    if response.status() != 200 {
        return Err("Unexpected response from OpenSubtitles.".into());
    }
    let body = response
        .into_string()
        .map_err(|_| "Couldn’t read the response from OpenSubtitles. Try again.".to_string())?;
    let value: Value = serde_json::from_str(&body)
        .map_err(|_| "Unexpected response from OpenSubtitles.".to_string())?;
    parse_subtitles(&value)
}

/// Downloads a result next to the video as `{stem}.{lang}.srt` (or into the
/// app's data folder when that folder is read-only), so later scans import it.
pub fn download_subtitle(
    result: &SubtitleResult,
    video: &std::path::Path,
) -> std::result::Result<PathBuf, String> {
    if !subtitle_url_ok(&result.url) {
        return Err("This subtitle link isn’t valid. Try another result.".into());
    }
    let response = endpoints::no_redirect_agent()
        .get(&result.url)
        .timeout(endpoints::SUBTITLE_DOWNLOAD_TIMEOUT)
        .call()
        .map_err(|_| "Couldn’t download this subtitle.".to_string())?;
    if response.status() != 200 {
        return Err("Couldn’t download this subtitle.".into());
    }
    let mut bytes = Vec::new();
    response
        .into_reader()
        .take(endpoints::SUBTITLE_MAX_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Couldn’t download this subtitle.".to_string())?;
    let text = String::from_utf8_lossy(&bytes);
    if bytes.len() > endpoints::SUBTITLE_MAX_BYTES || !text.contains("-->") {
        return Err("This file isn’t a valid subtitle. Try another result.".into());
    }
    save_subtitle(
        video,
        &result.language,
        &bytes,
        &crate::catalog::data_dir().join("subtitles"),
    )
    .map_err(|_| "Couldn’t save the subtitle.".to_string())
}

pub(super) fn save_subtitle(
    video: &std::path::Path,
    language: &str,
    bytes: &[u8],
    fallback: &std::path::Path,
) -> std::io::Result<PathBuf> {
    let stem = video
        .file_stem()
        .unwrap_or_else(|| std::ffi::OsStr::new("subtitle"));
    let lang: String = language
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect();
    let mut file = stem.to_os_string();
    file.push(format!(".{lang}.srt"));
    if let Some(dir) = video.parent() {
        let beside = dir.join(file);
        let save = || -> std::io::Result<()> {
            let mut partial = tempfile::NamedTempFile::new_in(dir)?;
            partial.write_all(bytes)?;
            partial.persist_noclobber(&beside)?;
            Ok(())
        };
        if save().is_ok() {
            return Ok(beside);
        }
    }
    // A unique file also keeps same-named videos from sharing cached subtitles.
    std::fs::create_dir_all(fallback)?;
    let mut stored = tempfile::Builder::new()
        .prefix("subtitle-")
        .suffix(".srt")
        .tempfile_in(fallback)?;
    stored.write_all(bytes)?;
    let (_, path) = stored.keep()?;
    Ok(path)
}

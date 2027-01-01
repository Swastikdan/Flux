//! File-name parser: the server adapter over `flux-media-core::identify`.
//!
//! Directly re-exports shared filename/episode helpers and keeps only the
//! server-specific folder-key grouping helpers plus their focused tests.

use std::path::{Path, PathBuf};

use flux_media_core::identify::{self, MediaKind};

pub use flux_media_core::identify::{
    Parsed, extract_explicit_id, is_extra_folder, is_video, normalize_title,
    season_number_from_folder,
};

fn stem(path: &Path) -> String {
    path.file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn root_for(path: &Path, roots: &[String]) -> PathBuf {
    roots
        .iter()
        .filter(|root| path.starts_with(root))
        .max_by_key(|root| root.len())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            path.parent()
                .and_then(Path::parent)
                .map(PathBuf::from)
                .unwrap_or_default()
        })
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
    identify::parse_path(path, MediaKind::parse(library_type), roots)
}

/// Only an explicit trailing part marker groups movies. A sequel number alone is a title.
pub fn movie_part(path: &Path) -> Option<(String, u32)> {
    static PART: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| {
        regex::Regex::new(r"(?i)^(.+?)[ ._-]+(?:part|cd|disc|disk)[ ._-]*([0-9]{1,3})$").unwrap()
    });
    let stem = stem(path);
    let captures = PART.captures(&stem)?;
    let number = captures[2].parse().ok()?;
    (number > 0).then(|| (captures[1].to_string(), number))
}

pub fn scan_identity(
    path: &Path,
    kind: &str,
    roots: &[String],
    settings: &crate::library_settings::LibrarySettings,
) -> (Parsed, String) {
    let mut parsed = parse_path(path, kind, roots);
    let root = root_for(path, roots);
    let movie = kind == "movies";
    let folder = if movie {
        path.parent().unwrap_or(path).to_owned()
    } else {
        crate::scan::series_dir(path)
    };
    let part = if movie && settings.multi_part {
        movie_part(path)
    } else {
        None
    };
    let file_stem = part
        .as_ref()
        .map(|p| p.0.clone())
        .unwrap_or_else(|| stem(path));
    let preferred = match settings.scan_mode.as_str() {
        "folders" if folder != root => folder.file_name().map(|s| s.to_string_lossy().into_owned()),
        "files" => Some(file_stem.clone()),
        _ if part.is_some() && !parsed.title_from_folder => Some(file_stem.clone()),
        _ => None,
    };
    if let Some(name) = preferred {
        let from_folder = settings.scan_mode == "folders";
        let media_kind = if from_folder {
            MediaKind::Movies
        } else {
            MediaKind::parse(kind)
        };
        let candidate = identify::parse_segments(&[format!("{name}.mkv")], media_kind, None);
        if !candidate.title.is_empty() {
            parsed.title = candidate.title;
            parsed.year = candidate.year.or(parsed.year);
            parsed.title_from_folder = from_folder;
        }
    }
    let key = if !movie {
        tv_series_folder_key(path, roots)
    } else if part.is_some() || settings.scan_mode == "files" {
        path.with_file_name(file_stem)
            .to_string_lossy()
            .into_owned()
    } else {
        movie_folder_key(path, roots)
    };
    (parsed, key)
}

/// Groups the files of one movie folder.
pub fn movie_folder_key(path: &Path, roots: &[String]) -> String {
    let root = root_for(path, roots);
    let segs = segments(path, &root);
    let mut folder: Vec<String> = segs[..segs.len().saturating_sub(1)].to_vec();
    if folder.last().is_some_and(|f| is_extra_folder(f)) {
        folder.pop();
    }
    if folder.is_empty() {
        stem(path)
    } else {
        folder.join("/")
    }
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
    if dir
        .last()
        .is_some_and(|d| season_number_from_folder(d).is_some())
    {
        dir.pop();
        if dir.is_empty() {
            return root_key;
        }
    }
    if dir.is_empty() {
        root_key
    } else {
        dir.join("/")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grouped_parts_keep_directory_and_sequels_separate() {
        let roots = vec!["/m".to_string()];
        let settings = crate::library_settings::LibrarySettings {
            multi_part: true,
            ..Default::default()
        };
        let scan = |name: &str| scan_identity(Path::new(name), "movies", &roots, &settings);
        assert_eq!(scan("/m/Dune.Part 1.mkv").1, scan("/m/Dune.part2.mp4").1);
        assert_ne!(
            scan("/m/Dune.Part 1.mkv").1,
            scan("/m/Other/Dune.Part 1.mkv").1
        );
        assert!(movie_part(Path::new("Dune 2.mkv")).is_none());
        assert_eq!(scan("/m/Dune.Part 1.mkv").0.title, "Dune");
    }

    #[test]
    fn movie_in_folder() {
        let roots = vec!["/m".to_string()];
        let p = parse_path(
            Path::new("/m/The Matrix (1999)/The.Matrix.1999.1080p.mkv"),
            "movies",
            &roots,
        );
        assert_eq!(p.title, "The Matrix");
        assert_eq!(p.year, Some(1999));
    }

    #[test]
    fn movie_in_root() {
        let roots = vec!["/m".to_string()];
        let p = parse_path(Path::new("/m/Flux Smoke Test (2020).mp4"), "movies", &roots);
        assert_eq!(p.title, "Flux Smoke Test");
        assert_eq!(p.year, Some(2020));
        assert_eq!(
            movie_folder_key(Path::new("/m/Flux Smoke Test (2020).mp4"), &roots),
            "Flux Smoke Test (2020)"
        );
    }

    #[test]
    fn tv_episode() {
        let roots = vec!["/tv".to_string()];
        let path = Path::new("/tv/Show Name (2010)/Season 01/Show.Name.S01E02-E03.mkv");
        let p = parse_path(path, "tv", &roots);
        assert_eq!(p.title, "Show Name");
        assert_eq!(
            (p.season, p.episode, p.episode_end),
            (Some(1), Some(2), Some(3))
        );
        assert_eq!(tv_series_folder_key(path, &roots), "Show Name (2010)");
    }

    #[test]
    fn release_title_and_folder_identity_are_independent() {
        let roots = vec!["/m".to_string()];
        let cases = [
            ("Knives.Out.2019.2160p.mkv", "Knives Out", Some(2019)),
            (
                "Spider-Man.Homecoming.2017.mkv",
                "Spider-Man Homecoming",
                Some(2017),
            ),
            (
                "Blade.Runner.2049.(2017).mkv",
                "Blade Runner 2049",
                Some(2017),
            ),
            ("1917.mkv", "1917", None),
            (
                "The.French.Dispatch.2021.1080p.mkv",
                "The French Dispatch",
                Some(2021),
            ),
            ("Movie.Name.4K.mkv", "Movie Name", None),
        ];
        for (file, title, year) in cases {
            let path = Path::new("/m").join(file);
            let parsed = parse_path(&path, "movies", &roots);
            assert_eq!((parsed.title.as_str(), parsed.year), (title, year));
            assert_eq!(
                movie_folder_key(&path, &roots),
                path.file_stem().unwrap().to_str().unwrap()
            );
        }
    }

    #[test]
    fn explicit_id_and_normalize() {
        assert_eq!(extract_explicit_id("Movie [tmdbid-603]"), Some(603));
        assert_eq!(
            normalize_title("The Lord of the Rings!"),
            "lord of the rings"
        );
    }

    #[test]
    fn folder_keys_strip_extra_and_season_dirs() {
        let movie_roots = vec!["/m".to_string()];
        assert_eq!(
            movie_folder_key(Path::new("/m/Flux Smoke Test (2020).mp4"), &movie_roots),
            "Flux Smoke Test (2020)"
        );
        assert_eq!(
            movie_folder_key(
                Path::new("/m/The Matrix (1999)/Extras/Making.Of.mkv"),
                &movie_roots
            ),
            "The Matrix (1999)"
        );

        let tv_roots = vec!["/tv".to_string()];
        assert_eq!(
            tv_series_folder_key(
                Path::new("/tv/Show Name (2010)/Season 01/Show.Name.S01E02-E03.mkv"),
                &tv_roots
            ),
            "Show Name (2010)"
        );
    }
}

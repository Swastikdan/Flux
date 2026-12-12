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

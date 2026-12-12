//! Local media identification and watch progress.
//!
//! Identification works offline from the file name (and folder name for
//! "Season 1" style layouts): `Show.Name.S01E02.Episode.Title.1080p...mkv`,
//! `Show Name - 1x02 - Title.mp4`, `Movie Title (2019).mkv`.
//!
//! Progress is a small tab-separated file in Application Support, keyed by
//! the canonical path and size. It never touches the media folder.

use std::path::{Path, PathBuf};

use flux_media_core::identify::{self as shared_identify, MediaKind, Parsed};

#[derive(Clone, Debug, PartialEq)]
pub enum Kind {
    Episode {
        season: u32,
        episode: u32,
        episode_title: Option<String>,
    },
    Movie {
        year: Option<u32>,
    },
    Unknown,
}

#[derive(Clone, Debug)]
pub struct Identity {
    pub title: String,
    pub kind: Kind,
}

impl Identity {
    /// Second line under the title: "S1 E1 Welcome to Margrave" or "2019".
    pub fn subtitle(&self) -> Option<String> {
        match &self.kind {
            Kind::Episode {
                season,
                episode,
                episode_title,
            } => Some(match episode_title {
                Some(name) => format!("S{season} E{episode} {name}"),
                None => format!("S{season} E{episode}"),
            }),
            Kind::Movie { year: Some(year) } => Some(year.to_string()),
            _ => None,
        }
    }
}

fn identity_from_parsed(parsed: Parsed) -> Identity {
    let kind = if let Some(episode) = parsed.episode {
        Kind::Episode {
            season: parsed.season.unwrap_or(1).max(0) as u32,
            episode: episode.max(0) as u32,
            episode_title: parsed.episode_title,
        }
    } else if let Some(year) = parsed.year {
        Kind::Movie {
            year: Some(year as u32),
        }
    } else {
        Kind::Unknown
    };
    Identity {
        title: parsed.title,
        kind,
    }
}

pub fn identify(path: &Path) -> Identity {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    identity_from_parsed(shared_identify::parse_segments(
        &[name],
        MediaKind::Movies,
        None,
    ))
}

/// Identify a movie library file with its containing folder in scope.
pub fn identify_movie(path: &Path, root: &Path) -> Identity {
    let roots = [root.to_string_lossy().into_owned()];
    identity_from_parsed(shared_identify::parse_path(path, MediaKind::Movies, &roots))
}

/// Identify a TV library file using directory context within its scan root.
pub fn identify_tv(path: &Path, root: &Path) -> (Identity, bool) {
    let roots = [root.to_string_lossy().into_owned()];
    let parsed = shared_identify::parse_path(path, MediaKind::Tv, &roots);
    let from_folder = parsed.title_from_folder;
    (identity_from_parsed(parsed), from_folder)
}

pub fn is_video(path: &Path) -> bool {
    shared_identify::is_video(path)
}

/// The next episode of the same show in the same folder (or a sibling
/// "Season N+1" folder), by season and episode number.
pub fn next_episode(path: &Path) -> Option<PathBuf> {
    let current = identify(path);
    let Kind::Episode {
        season, episode, ..
    } = current.kind
    else {
        return None;
    };
    let dir = path.parent()?;
    let mut candidates: Vec<(u32, u32, PathBuf)> = Vec::new();
    let mut scan = |folder: &Path| {
        if let Ok(entries) = std::fs::read_dir(folder) {
            for entry in entries.flatten() {
                let candidate = entry.path();
                if !is_video(&candidate) || candidate == path {
                    continue;
                }
                let id = identify(&candidate);
                if let Kind::Episode {
                    season: s,
                    episode: e,
                    ..
                } = id.kind
                {
                    if id.title.eq_ignore_ascii_case(&current.title) && (s, e) > (season, episode) {
                        candidates.push((s, e, candidate));
                    }
                }
            }
        }
    };
    scan(dir);
    if let Some(parent) = dir.parent() {
        if dir
            .file_name()
            .is_some_and(|n| n.to_string_lossy().to_lowercase().starts_with("season"))
        {
            if let Ok(entries) = std::fs::read_dir(parent) {
                for entry in entries.flatten() {
                    if entry.path().is_dir() && entry.path() != dir {
                        scan(&entry.path());
                    }
                }
            }
        }
    }
    candidates.sort_by_key(|(s, e, _)| (*s, *e));
    candidates.into_iter().next().map(|(_, _, p)| p)
}

// MARK: - Watch progress

#[derive(Clone, Copy, Debug, Default)]
pub struct Progress {
    pub position: f64,
    pub duration: f64,
    pub updated: u64,
    pub credits_start: Option<f64>,
    pub played: bool,
}

impl Progress {
    pub fn fraction(&self) -> f64 {
        if self.duration > 0.0 {
            (self.position / self.duration).clamp(0.0, 1.0)
        } else {
            0.0
        }
    }
    pub fn reached_credits(&self) -> bool {
        self.credits_start
            .is_some_and(|start| start >= 0.0 && start < self.duration && self.position >= start)
    }

    /// A credits marker can mark a video finished before the usual
    /// time-based completion thresholds.
    pub fn watched(&self) -> bool {
        self.played
            || self.reached_credits()
            || (self.duration > 0.0
                && (self.fraction() >= 0.92
                    || (self.duration > 1200.0 && self.duration - self.position < 120.0)))
    }
    /// Worth offering to resume.
    pub fn resumable(&self) -> bool {
        self.position >= 30.0 && !self.watched()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifies_scene_episode() {
        let id = identify(Path::new(
            "/m/Reacher.S01E01.Welcome.to.Margrave.1080p.AMZN.WEB-DL.mkv",
        ));
        assert_eq!(id.title, "Reacher");
        assert_eq!(id.subtitle().unwrap(), "S1 E1 Welcome to Margrave");
    }

    #[test]
    fn identifies_episode_without_name() {
        let id = identify(Path::new(
            "/m/Lupin.S01E01.1080p.10Bit.Hindi.English.French.Msubs.MoviesMod.org.mkv",
        ));
        assert_eq!(id.title, "Lupin");
        assert_eq!(id.subtitle().unwrap(), "S1 E1");
    }

    #[test]
    fn identifies_x_style_and_movie() {
        let id = identify(Path::new("/m/The Office - 2x05 - Halloween.mp4"));
        assert_eq!(
            (id.title.as_str(), id.subtitle().unwrap().as_str()),
            ("The Office", "S2 E5 Halloween")
        );
        let movie = identify(Path::new("/m/Knives.Out.2019.2160p.BluRay.x265.mkv"));
        assert_eq!(
            (movie.title.as_str(), movie.kind),
            ("Knives Out", Kind::Movie { year: Some(2019) })
        );
    }

    #[test]
    fn identifies_underscored_episode_range_and_keeps_its_title() {
        let id = identify(Path::new("/m/Show_s01e02-e03_The Story.1080p.mkv"));
        assert_eq!(id.title, "Show");
        assert_eq!(id.subtitle().as_deref(), Some("S1 E2 The Story"));
        let movie = identify(Path::new("/m/Blade.Runner.2049.(2017).mkv"));
        assert_eq!(movie.title, "Blade Runner 2049");
        assert_eq!(movie.kind, Kind::Movie { year: Some(2017) });
    }

    #[test]
    fn tv_identity_uses_series_and_season_folders_before_filename() {
        let root = Path::new("/tv");
        let (id, from_folder) = identify_tv(
            Path::new("/tv/Series Name (2022)/S02/Other.Name.S01E03.Pilot.mkv"),
            root,
        );
        assert!(from_folder);
        assert_eq!(id.title, "Series Name");
        assert_eq!(
            id.kind,
            Kind::Episode {
                season: 2,
                episode: 3,
                episode_title: Some("Pilot".into())
            }
        );
        let (id, _) = identify_tv(
            Path::new("/tv/Series Name/Season 2/04 - Another Episode.mkv"),
            root,
        );
        assert_eq!(id.subtitle().as_deref(), Some("S2 E4 Another Episode"));
        let (id, from_folder) = identify_tv(Path::new("/tv/Filename.Show.S03E04.mkv"), root);
        assert!(!from_folder);
        assert_eq!(id.title, "Filename Show");
        assert_eq!(id.subtitle().as_deref(), Some("S3 E4"));
        let (id, _) = identify_tv(
            Path::new("/tv/Series Name/Specials/01.mkv"),
            Path::new("/tv/Series Name"),
        );
        assert_eq!(id.title, "Series Name");
        assert_eq!(id.subtitle().as_deref(), Some("S0 E1"));
        let (id, from_folder) = identify_tv(
            Path::new("/tv/Series Name/S02/Filename.Show.S01E04.mkv"),
            Path::new("/tv/Series Name/S02"),
        );
        assert!(!from_folder);
        assert_eq!(id.title, "Filename Show");
        assert_eq!(id.subtitle().as_deref(), Some("S2 E4"));
    }

    #[test]
    fn movie_uses_folder_context() {
        let id = identify_movie(Path::new("/m/The Matrix (1999)/movie.mkv"), Path::new("/m"));
        assert_eq!(id.title, "The Matrix");
        assert_eq!(id.kind, Kind::Movie { year: Some(1999) });
    }

    #[test]
    fn finds_next_episode() {
        let dir = std::env::temp_dir().join(format!("flux-next-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for name in [
            "Show.S01E01.mkv",
            "Show.S01E02.mkv",
            "Show.S01E10.mkv",
            "Other.S01E02.mkv",
        ] {
            std::fs::write(dir.join(name), b"").unwrap();
        }
        assert_eq!(
            next_episode(&dir.join("Show.S01E01.mkv")),
            Some(dir.join("Show.S01E02.mkv"))
        );
        assert_eq!(
            next_episode(&dir.join("Show.S01E02.mkv")),
            Some(dir.join("Show.S01E10.mkv"))
        );
        assert_eq!(next_episode(&dir.join("Show.S01E10.mkv")), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}

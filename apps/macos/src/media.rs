//! Local media identification and watch progress.
//!
//! Identification works offline from the file name (and folder name for
//! "Season 1" style layouts): `Show.Name.S01E02.Episode.Title.1080p...mkv`,
//! `Show Name - 1x02 - Title.mp4`, `Movie Title (2019).mkv`.
//!
//! Progress is a small tab-separated file in Application Support, keyed by
//! the canonical path and size. It never touches the media folder.

use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use flux_media_core::filename;
use regex::Regex;

pub const VIDEO_EXTENSIONS: [&str; 12] = ["mkv", "mp4", "m4v", "mov", "avi", "webm", "ts", "m2ts", "wmv", "flv", "mpg", "mpeg"];

#[derive(Clone, Debug, PartialEq)]
pub enum Kind {
    Episode { season: u32, episode: u32, episode_title: Option<String> },
    Movie { year: Option<u32> },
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
            Kind::Episode { season, episode, episode_title } => Some(match episode_title {
                Some(name) => format!("S{season} E{episode} {name}"),
                None => format!("S{season} E{episode}"),
            }),
            Kind::Movie { year: Some(year) } => Some(year.to_string()),
            _ => None,
        }
    }
}

pub fn identify(path: &Path) -> Identity {
    let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    static BRACKETS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[[^\]]*\]").unwrap());
    let stem = filename::without_tmdb_tag(&stem);
    let year = filename::year(&stem);
    let stem_without_tags = BRACKETS.replace_all(&stem, " ");
    if let Some(token) = filename::episode(&stem_without_tags) {
        let stem = &stem_without_tags;
        let mut title = filename::release_title(&stem[..token.span.start]);
        if title.is_empty() {
            // Numbered files with no series name use their containing show folder.
            title = path
                .ancestors()
                .skip(1)
                .filter_map(|dir| dir.file_name().map(|n| n.to_string_lossy().into_owned()))
                .find(|name| !name.to_lowercase().starts_with("season"))
                .map(|name| filename::release_title(&name))
                .unwrap_or_default();
        }
        let rest = filename::release_title(&stem[token.span.end..]);
        let rest = rest.trim_start_matches(|c: char| c == '-' || c.is_whitespace()).to_string();
        let episode_title = (!rest.is_empty() && !rest.chars().all(|c| c.is_ascii_digit())).then_some(rest);
        return Identity { title: strip_year(&title), kind: Kind::Episode { season: token.season, episode: token.first, episode_title } };
    }

    if let Some((year, span)) = year {
        let title = filename::release_title(&BRACKETS.replace_all(&stem[..span.start], " "));
        if !title.is_empty() {
            return Identity { title, kind: Kind::Movie { year: Some(year) } };
        }
    }
    let title = filename::release_title(&stem_without_tags);
    Identity { title: if title.is_empty() { stem_without_tags.into_owned() } else { title }, kind: Kind::Unknown }
}

/// Identify a TV library file using directory context within its scan root.
pub fn identify_tv(path: &Path, root: &Path) -> (Identity, bool) {
    static SEASON: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)^(?:s|season)[\s._-]*(\d{1,2})$").unwrap());
    static NUMBER: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)^e?(\d{1,3})(?:[\s._-]+|$)").unwrap());

    let mut identity = identify(path);
    let parent = path.parent().filter(|parent| parent.starts_with(root));
    let season_folder = parent.into_iter().flat_map(Path::ancestors)
        .take_while(|dir| dir.starts_with(root))
        .find_map(|dir| {
            let name = dir.file_name()?.to_str()?.trim();
            let season = if name.eq_ignore_ascii_case("specials") {
                0
            } else {
                SEASON.captures(name)?[1].parse().ok()?
            };
            Some((dir, season))
        });

    if let Some((_, folder_season)) = season_folder {
        match &mut identity.kind {
            Kind::Episode { season, .. } => *season = folder_season,
            _ => {
                let stem = path.file_stem().and_then(|stem| stem.to_str()).unwrap_or_default();
                if let Some(parts) = NUMBER.captures(stem) {
                    let episode_title = filename::release_title(&stem[parts.get(0).unwrap().end()..]);
                    if let Ok(episode) = parts[1].parse() {
                        identity.kind = Kind::Episode {
                            season: folder_season,
                            episode,
                            episode_title: (!episode_title.is_empty()).then_some(episode_title),
                        };
                    }
                }
            }
        }
    }

    let series_folder = match season_folder {
        Some((dir, _)) => dir.parent(),
        None if matches!(identity.kind, Kind::Episode { .. }) => parent,
        None => None,
    };
    let folder_title = series_folder.filter(|dir| dir.starts_with(root) && (*dir != root || season_folder.is_some()))
        .and_then(Path::file_name).and_then(|name| name.to_str())
        .map(|name| strip_year(&filename::clean_title(&filename::without_tmdb_tag(name))))
        .filter(|title| !title.is_empty() && !matches!(title.to_lowercase().as_str(), "tv" | "tv shows" | "shows" | "series" | "media"));
    if let Some(title) = folder_title {
        identity.title = title;
        (identity, true)
    } else {
        (identity, false)
    }
}

fn strip_year(title: &str) -> String {
    let Some((_, span)) = filename::year(title) else { return title.to_owned() };
    filename::clean_title(&format!("{} {}", &title[..span.start], &title[span.end..]))
}

pub fn is_video(path: &Path) -> bool {
    filename::is_video(path, &VIDEO_EXTENSIONS)
}

/// The next episode of the same show in the same folder (or a sibling
/// "Season N+1" folder), by season and episode number.
pub fn next_episode(path: &Path) -> Option<PathBuf> {
    let current = identify(path);
    let Kind::Episode { season, episode, .. } = current.kind else { return None };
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
                if let Kind::Episode { season: s, episode: e, .. } = id.kind {
                    if id.title.eq_ignore_ascii_case(&current.title) && (s, e) > (season, episode) {
                        candidates.push((s, e, candidate));
                    }
                }
            }
        }
    };
    scan(dir);
    if let Some(parent) = dir.parent() {
        if dir.file_name().is_some_and(|n| n.to_string_lossy().to_lowercase().starts_with("season")) {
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
}

impl Progress {
    pub fn fraction(&self) -> f64 {
        if self.duration > 0.0 { (self.position / self.duration).clamp(0.0, 1.0) } else { 0.0 }
    }
    /// Finished: past 92%, or within the credits (last two minutes) of
    /// anything longer than twenty minutes.
    pub fn watched(&self) -> bool {
        self.duration > 0.0 && (self.fraction() >= 0.92 || (self.duration > 1200.0 && self.duration - self.position < 120.0))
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
        let id = identify(Path::new("/m/Reacher.S01E01.Welcome.to.Margrave.1080p.AMZN.WEB-DL.mkv"));
        assert_eq!(id.title, "Reacher");
        assert_eq!(id.subtitle().unwrap(), "S1 E1 Welcome to Margrave");
    }

    #[test]
    fn identifies_episode_without_name() {
        let id = identify(Path::new("/m/Lupin.S01E01.1080p.10Bit.Hindi.English.French.Msubs.MoviesMod.org.mkv"));
        assert_eq!(id.title, "Lupin");
        assert_eq!(id.subtitle().unwrap(), "S1 E1");
    }

    #[test]
    fn identifies_x_style_and_movie() {
        let id = identify(Path::new("/m/The Office - 2x05 - Halloween.mp4"));
        assert_eq!((id.title.as_str(), id.subtitle().unwrap().as_str()), ("The Office", "S2 E5 Halloween"));
        let movie = identify(Path::new("/m/Knives.Out.2019.2160p.BluRay.x265.mkv"));
        assert_eq!((movie.title.as_str(), movie.kind), ("Knives Out", Kind::Movie { year: Some(2019) }));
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
        let (id, from_folder) = identify_tv(Path::new("/tv/Series Name (2022)/S02/Other.Name.S01E03.Pilot.mkv"), root);
        assert!(from_folder);
        assert_eq!(id.title, "Series Name");
        assert_eq!(id.kind, Kind::Episode { season: 2, episode: 3, episode_title: Some("Pilot".into()) });
        let (id, _) = identify_tv(Path::new("/tv/Series Name/Season 2/04 - Another Episode.mkv"), root);
        assert_eq!(id.subtitle().as_deref(), Some("S2 E4 Another Episode"));
        let (id, from_folder) = identify_tv(Path::new("/tv/Filename.Show.S03E04.mkv"), root);
        assert!(!from_folder);
        assert_eq!(id.title, "Filename Show");
        assert_eq!(id.subtitle().as_deref(), Some("S3 E4"));
        let (id, _) = identify_tv(Path::new("/tv/Series Name/Specials/01.mkv"), Path::new("/tv/Series Name"));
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
    fn finds_next_episode() {
        let dir = std::env::temp_dir().join(format!("flux-next-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["Show.S01E01.mkv", "Show.S01E02.mkv", "Show.S01E10.mkv", "Other.S01E02.mkv"] {
            std::fs::write(dir.join(name), b"").unwrap();
        }
        assert_eq!(next_episode(&dir.join("Show.S01E01.mkv")), Some(dir.join("Show.S01E02.mkv")));
        assert_eq!(next_episode(&dir.join("Show.S01E02.mkv")), Some(dir.join("Show.S01E10.mkv")));
        assert_eq!(next_episode(&dir.join("Show.S01E10.mkv")), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}

//! Season/episode markers in a cleaned file stem, from the strict `S01E02`
//! form down to a bare number inside a season folder.

use once_cell::sync::Lazy;
use regex::Regex;

use super::MediaKind;

static STANDARD_EPISODE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|[ ._-])s(\d{1,2})[ ._-]*e(\d{1,3})(?:\s*[-–E]+\s*E?(\d{1,3}))?").unwrap()
});
static X_EPISODE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)(?:^|[ ._-])(\d{1,2})x(\d{1,3})(?:v\d+)?(?:\b|$)").unwrap());
static ANIME_EPISODE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|[ ._-])(?:e|ep|episode)[ ._-]?(\d{1,3})(?:v\d+)?(?:\b|[ ._(\[])").unwrap()
});
static DASH_EPISODE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?:\s-\s|_)(\d{1,3})(?:v\d+)?(?:\b|[ ._(\[])").unwrap());
static BRACKET_EPISODE: Lazy<Regex> = Lazy::new(|| Regex::new(r"[\[(](\d{1,3})[\])]").unwrap());
static NAMED_EPISODE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)(?:^|[ ._-])(?:episode|ep)[ ._-]*(\d{1,3})(?:v\d+)?\b").unwrap());
static LEADING_EPISODE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^(\d{1,3})(?:\s*-\s*.*)?$").unwrap());
static BARE_EPISODE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\d{1,3}$").unwrap());

/// Which pattern matched; titles are taken differently for some kinds.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum EpisodeKind {
    Standard,
    X,
    Anime,
    Dash,
    Bracket,
    NamedSeason,
    LeadingSeason,
    Bare,
}

/// A matched marker and its byte span in the stem.
pub(super) struct EpisodeMatch {
    pub(super) season: i64,
    pub(super) episode: i64,
    pub(super) episode_end: Option<i64>,
    pub(super) index: usize,
    pub(super) end_index: usize,
    pub(super) kind: EpisodeKind,
}

fn episode_match(
    season: i64,
    episode: i64,
    episode_end: Option<i64>,
    captures: &regex::Captures<'_>,
    kind: EpisodeKind,
) -> EpisodeMatch {
    let whole = captures.get(0).unwrap();
    EpisodeMatch {
        season,
        episode,
        episode_end,
        index: whole.start(),
        end_index: whole.end(),
        kind,
    }
}

pub(super) fn match_episode(
    clean: &str,
    kind: MediaKind,
    has_season_folder: bool,
) -> Option<EpisodeMatch> {
    if let Some(captures) = STANDARD_EPISODE.captures(clean) {
        return Some(episode_match(
            captures.get(1)?.as_str().parse().ok()?,
            captures.get(2)?.as_str().parse().ok()?,
            captures
                .get(3)
                .and_then(|value| value.as_str().parse().ok()),
            &captures,
            EpisodeKind::Standard,
        ));
    }
    if let Some(captures) = X_EPISODE.captures(clean) {
        return Some(episode_match(
            captures.get(1)?.as_str().parse().ok()?,
            captures.get(2)?.as_str().parse().ok()?,
            None,
            &captures,
            EpisodeKind::X,
        ));
    }
    if matches!(kind, MediaKind::Tv | MediaKind::Anime | MediaKind::Auto) {
        if let Some(captures) = ANIME_EPISODE.captures(clean) {
            return Some(episode_match(
                1,
                captures.get(1)?.as_str().parse().ok()?,
                None,
                &captures,
                EpisodeKind::Anime,
            ));
        }
        if let Some(captures) = DASH_EPISODE.captures(clean) {
            return Some(episode_match(
                1,
                captures.get(1)?.as_str().parse().ok()?,
                None,
                &captures,
                EpisodeKind::Dash,
            ));
        }
        if let Some(captures) = BRACKET_EPISODE.captures(clean) {
            return Some(episode_match(
                1,
                captures.get(1)?.as_str().parse().ok()?,
                None,
                &captures,
                EpisodeKind::Bracket,
            ));
        }
    }
    if has_season_folder {
        if let Some(captures) = NAMED_EPISODE.captures(clean) {
            return Some(episode_match(
                0,
                captures.get(1)?.as_str().parse().ok()?,
                None,
                &captures,
                EpisodeKind::NamedSeason,
            ));
        }
        if let Some(captures) = LEADING_EPISODE.captures(clean) {
            let number = captures.get(1)?;
            return Some(EpisodeMatch {
                season: 0,
                episode: number.as_str().parse().ok()?,
                episode_end: None,
                index: 0,
                end_index: number.end(),
                kind: EpisodeKind::LeadingSeason,
            });
        }
    }
    if matches!(kind, MediaKind::Tv | MediaKind::Anime | MediaKind::Auto)
        && BARE_EPISODE.is_match(clean)
    {
        return Some(EpisodeMatch {
            season: 1,
            episode: clean.parse().ok()?,
            episode_end: None,
            index: 0,
            end_index: clean.len(),
            kind: EpisodeKind::Bare,
        });
    }
    None
}

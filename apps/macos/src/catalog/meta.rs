//! Title-level types: [`TitleKey`], stored TMDB details, enrichment
//! targets and skip-marker windows.

use std::collections::BTreeSet;
use std::path::PathBuf;

/// What a personal mark applies to: a movie file or a whole show.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum TitleKey {
    Movie(PathBuf),
    Show(String),
}

/// One credited person: cast member or key crew.
#[derive(Clone, Debug, PartialEq)]
pub struct CastMember {
    pub name: String,
    pub role: String,
    pub photo: Option<PathBuf>,
}

/// Stored TMDB details for a movie or a whole show.
#[derive(Clone, Debug, PartialEq)]
pub struct TitleMeta {
    pub tmdb_id: i64,
    /// `"movie"` or `"tv"`.
    pub kind: String,
    pub name: String,
    pub overview: Option<String>,
    pub year: Option<u32>,
    /// Community rating out of 10.
    pub rating: Option<f64>,
    /// Minutes.
    pub runtime: Option<u32>,
    /// Age rating such as `TV-MA` or `R`.
    pub certification: Option<String>,
    pub genres: Vec<String>,
    pub cast: Vec<CastMember>,
    pub poster: Option<PathBuf>,
    pub backdrop: Option<PathBuf>,
    pub logo: Option<PathBuf>,
    pub imdb_id: Option<String>,
    /// Set by the manual-match flow and never second-guessed by search.
    pub manual: bool,
    pub matched: bool,
}

/// TMDB episode details for one local file.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct EpisodeMeta {
    pub still: Option<PathBuf>,
    pub name: Option<String>,
    pub overview: Option<String>,
}

/// A title queued for the metadata pass.
#[derive(Clone, Debug)]
pub struct EnrichTarget {
    pub key: TitleKey,
    pub title: String,
    pub year: Option<u32>,
    pub is_show: bool,
    pub explicit_ids: BTreeSet<i64>,
}

/// Which community marker a window describes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SegmentKind {
    Intro,
    Recap,
    Outro,
}

impl SegmentKind {
    pub const ALL: [Self; 3] = [Self::Intro, Self::Recap, Self::Outro];

    pub fn label(self) -> &'static str {
        match self {
            Self::Intro => "intro",
            Self::Recap => "recap",
            Self::Outro => "credits",
        }
    }

    pub fn skip_label(self) -> &'static str {
        match self {
            Self::Intro => "Skip intro",
            Self::Recap => "Skip recap",
            Self::Outro => "Skip credits",
        }
    }

    pub fn watch_label(self) -> &'static str {
        match self {
            Self::Intro => "Watch intro",
            Self::Recap => "Watch recap",
            Self::Outro => "Watch credits",
        }
    }

    pub fn is_learned(self) -> bool {
        matches!(self, Self::Intro | Self::Recap)
    }

    pub fn index(self) -> usize {
        match self {
            Self::Intro => 0,
            Self::Recap => 1,
            Self::Outro => 2,
        }
    }
}

/// Learned auto-skip behavior for a series (intro and recap).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SkipBehaviorMap {
    pub intro: flux_media_core::markers::SkipBehaviorState,
    pub recap: flux_media_core::markers::SkipBehaviorState,
}

impl SkipBehaviorMap {
    pub fn get(self, kind: SegmentKind) -> flux_media_core::markers::SkipBehaviorState {
        match kind {
            SegmentKind::Intro => self.intro,
            SegmentKind::Recap => self.recap,
            SegmentKind::Outro => Default::default(),
        }
    }

    pub fn set(&mut self, kind: SegmentKind, state: flux_media_core::markers::SkipBehaviorState) {
        match kind {
            SegmentKind::Intro => self.intro = state,
            SegmentKind::Recap => self.recap = state,
            SegmentKind::Outro => {}
        }
    }

    pub fn is_auto_skip(self, kind: SegmentKind) -> bool {
        kind.is_learned() && self.get(kind).auto_skip
    }
}

/// One skip window in seconds.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SegmentWindow {
    pub start: f64,
    pub end: f64,
    pub confidence: Option<f64>,
    pub submission_count: Option<i64>,
}

/// Community skip markers for one file. `Default` is "checked, nothing found".
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SkipSegments {
    pub intro: Option<SegmentWindow>,
    pub recap: Option<SegmentWindow>,
    pub outro: Option<SegmentWindow>,
}

impl SkipSegments {
    pub fn kind(self, kind: SegmentKind) -> Option<SegmentWindow> {
        match kind {
            SegmentKind::Intro => self.intro,
            SegmentKind::Recap => self.recap,
            SegmentKind::Outro => self.outro,
        }
    }

    pub fn set(&mut self, kind: SegmentKind, window: Option<SegmentWindow>) {
        match kind {
            SegmentKind::Intro => self.intro = window,
            SegmentKind::Recap => self.recap = window,
            SegmentKind::Outro => self.outro = window,
        }
    }

    /// The window the playhead is inside right now, if any.
    pub fn active(self, position: f64) -> Option<(SegmentKind, SegmentWindow)> {
        SegmentKind::ALL.into_iter().find_map(|kind| {
            self.kind(kind)
                .filter(|w| position >= w.start && position < w.end)
                .map(|w| (kind, w))
        })
    }
}

impl TitleKey {
    pub fn encode(&self) -> String {
        match self {
            Self::Movie(path) => format!("m:{}", path.display()),
            Self::Show(key) => format!("s:{key}"),
        }
    }
    pub fn decode(value: &str) -> Option<Self> {
        match value.split_at_checked(2)? {
            ("m:", rest) => Some(Self::Movie(PathBuf::from(rest))),
            ("s:", rest) => Some(Self::Show(rest.to_string())),
            _ => None,
        }
    }
}

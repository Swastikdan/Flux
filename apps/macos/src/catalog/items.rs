//! Display types for libraries, folder roots, scanned files and shows, plus
//! grouping episodes into [`Show`]s.

use std::collections::{BTreeMap, HashSet};
use std::path::PathBuf;

use crate::media::Progress;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LibraryKind {
    Movies,
    Shows,
}

impl LibraryKind {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Movies => "movie",
            Self::Shows => "tv",
        }
    }
    pub(super) fn parse(value: &str) -> Self {
        if value == "tv" {
            Self::Shows
        } else {
            Self::Movies
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Self::Movies => "Movies",
            Self::Shows => "TV Shows",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Library {
    pub id: i64,
    pub name: String,
    pub kind: LibraryKind,
    pub auto_refresh: bool,
    pub roots: Vec<Root>,
    pub item_count: i64,
}

#[derive(Clone, Debug)]
pub struct Root {
    pub id: i64,
    pub path: PathBuf,
    pub available: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ItemKind {
    #[default]
    Playable,
    /// A server series card with no local file yet.
    Series,
}

/// The server-side identity behind a display item.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ServerRef {
    pub server_id: String,
    pub public_id: String,
    pub file_id: Option<i64>,
    pub item_id: Option<i64>,
    pub kind: String,
}

/// Where an item plays from.
#[derive(Clone, Debug, Default)]
pub enum ItemSource {
    #[default]
    Local,
    Server(ServerRef),
}

impl ItemSource {
    pub fn server(&self) -> Option<&ServerRef> {
        match self {
            Self::Server(reference) => Some(reference),
            Self::Local => None,
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct Item {
    pub id: i64,
    pub library_id: i64,
    pub path: PathBuf,
    pub title: String,
    pub year: Option<u32>,
    pub season: Option<u32>,
    pub episode: Option<u32>,
    pub episode_title: Option<String>,
    pub poster: Option<PathBuf>,
    pub backdrop: Option<PathBuf>,
    pub added_at: i64,
    pub missing: bool,
    pub progress: Option<Progress>,
    pub kind: ItemKind,
    pub source: ItemSource,
}

impl Item {
    pub fn show_key(&self) -> String {
        self.title.to_lowercase()
    }
    pub fn episode_label(&self) -> String {
        match (self.season, self.episode) {
            (Some(s), Some(e)) => match &self.episode_title {
                Some(name) => format!("S{s} E{e} · {name}"),
                None => format!("S{s} E{e}"),
            },
            _ => self.year.map(|y| y.to_string()).unwrap_or_default(),
        }
    }
    pub fn watched(&self) -> bool {
        self.progress.is_some_and(|p| p.watched())
    }
}

/// A series: every episode file with the same identified title.
#[derive(Clone, Debug)]
pub struct Show {
    pub key: String,
    pub title: String,
    pub poster: Option<PathBuf>,
    pub backdrop: Option<PathBuf>,
    pub seasons: BTreeMap<u32, Vec<Item>>,
    pub added_at: i64,
    pub remote: Option<ServerRef>,
}

impl Show {
    pub fn episodes(&self) -> impl Iterator<Item = &Item> {
        self.seasons.values().flatten()
    }
    pub fn unwatched(&self) -> usize {
        self.episodes().filter(|e| !e.watched()).count()
    }
    /// The episode to play next: in-progress first, else the first unwatched.
    pub fn next_up(&self) -> Option<&Item> {
        self.episodes()
            .find(|e| e.progress.is_some_and(|p| p.resumable()))
            .or_else(|| self.episodes().find(|e| !e.watched()))
    }
}

/// Progress of the running (or last) scan, shown in Settings.
#[derive(Clone, Debug, Default)]
pub struct ScanStatus {
    pub running: bool,
    pub library: Option<String>,
    pub scanned: usize,
    pub added: usize,
    pub current: Option<String>,
    pub errors: Vec<String>,
    pub finished_at: Option<i64>,
    pub generation: u64,
}

/// Groups TV library items into shows.
pub fn shows(items: &[Item], tv_libraries: &HashSet<i64>) -> Vec<Show> {
    let mut map: BTreeMap<String, Show> = BTreeMap::new();
    for item in items
        .iter()
        .filter(|i| tv_libraries.contains(&i.library_id) && !i.missing)
    {
        let show = map.entry(item.show_key()).or_insert_with(|| Show {
            key: item.show_key(),
            title: item.title.clone(),
            poster: None,
            backdrop: None,
            seasons: BTreeMap::new(),
            added_at: 0,
            remote: item.source.server().cloned(),
        });
        if show.poster.is_none() {
            show.poster = item.poster.clone();
        }
        if show.backdrop.is_none() {
            show.backdrop = item.backdrop.clone();
        }
        if item.kind == ItemKind::Series {
            show.remote = item.source.server().cloned();
            show.title = item.title.clone();
            show.added_at = show.added_at.max(item.added_at);
            continue;
        }
        if show.remote.is_none() {
            show.remote = item.source.server().cloned();
        }
        show.added_at = show.added_at.max(item.added_at);
        show.seasons
            .entry(item.season.unwrap_or(0))
            .or_default()
            .push(item.clone());
    }
    map.into_values().collect()
}

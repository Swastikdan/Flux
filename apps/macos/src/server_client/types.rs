//! Response types mirroring the server's JSON API (`docs/API.md`).

use serde::Deserialize;
use serde_json::Value;

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerWatch {
    #[serde(default)]
    pub position: f64,
    #[serde(default)]
    pub duration: Option<f64>,
    #[serde(default)]
    pub played: bool,
    #[serde(default)]
    pub percent: f64,
}

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerCard {
    #[serde(default)]
    pub id: i64,
    #[serde(default)]
    pub public_id: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub year: Option<u32>,
    #[serde(default)]
    pub season_number: Option<u32>,
    #[serde(default)]
    pub episode_number: Option<u32>,
    #[serde(default)]
    pub file_id: Option<i64>,
    #[serde(default)]
    pub play_file_id: Option<i64>,
    #[serde(default)]
    pub parent_id: Option<i64>,
    #[serde(default)]
    pub parent_public_id: Option<String>,
    #[serde(default)]
    pub parent_title: Option<String>,
    #[serde(default)]
    pub poster: Option<String>,
    #[serde(default)]
    pub backdrop: Option<String>,
    #[serde(default)]
    pub logo: Option<String>,
    #[serde(default)]
    pub still: Option<String>,
    #[serde(default)]
    pub overview: Option<String>,
    #[serde(default)]
    pub rating: Option<f64>,
    #[serde(default)]
    pub runtime: Option<u32>,
    #[serde(default)]
    pub genres: Vec<String>,
    #[serde(default)]
    pub tmdb_id: Option<i64>,
    #[serde(default)]
    pub match_status: String,
    #[serde(default)]
    pub watch: Option<ServerWatch>,
    #[serde(default)]
    pub watchlist: bool,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub hidden: bool,
    #[serde(default)]
    pub user_rating: Option<u8>,
    #[serde(default)]
    pub certification: Option<String>,
    #[serde(default)]
    pub play_subtitle: Option<String>,
    #[serde(default)]
    pub play_watch: Option<ServerWatch>,
}

impl ServerCard {
    pub fn is_episode(&self) -> bool {
        self.kind == "episode"
    }
    pub fn is_series(&self) -> bool {
        self.kind == "series"
    }
    pub fn display_title(&self) -> String {
        self.parent_title
            .clone()
            .unwrap_or_else(|| self.name.clone())
    }
    pub fn progress(&self) -> Option<&ServerWatch> {
        self.watch.as_ref().or(self.play_watch.as_ref())
    }
}

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerRow {
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub items: Vec<ServerCard>,
}

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerHome {
    #[serde(default)]
    pub featured: Option<ServerCard>,
    #[serde(default)]
    pub rows: Vec<ServerRow>,
}

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerItems {
    #[serde(default)]
    pub items: Vec<ServerCard>,
    #[serde(default)]
    pub total: i64,
}

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerSeason {
    #[serde(default)]
    pub id: i64,
    #[serde(default)]
    pub number: u32,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub poster: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerMetadata {
    #[serde(default)]
    pub overview: Option<String>,
    #[serde(default)]
    pub tagline: Option<String>,
    #[serde(default)]
    pub runtime: Option<u32>,
    #[serde(default)]
    pub rating: Option<f64>,
    #[serde(default)]
    pub certification: Option<String>,
    #[serde(default)]
    pub genres: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerCast {
    #[serde(default)]
    pub id: i64,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub character: Option<String>,
    #[serde(default)]
    pub photo: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerFile {
    #[serde(default)]
    pub file_id: i64,
    #[serde(default)]
    pub item_id: Option<i64>,
    #[serde(default)]
    pub duration: Option<f64>,
    #[serde(default)]
    pub size: i64,
    #[serde(default)]
    pub container: Option<String>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub video_codec: Option<String>,
    #[serde(default)]
    pub audio: Vec<Value>,
}

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerDetail {
    #[serde(default)]
    pub item: ServerCard,
    #[serde(default)]
    pub logo: Option<String>,
    #[serde(default)]
    pub metadata: Option<ServerMetadata>,
    #[serde(default)]
    pub cast: Vec<ServerCast>,
    #[serde(default)]
    pub seasons: Option<Vec<ServerSeason>>,
    #[serde(default)]
    pub episodes: Option<Vec<ServerCard>>,
    #[serde(default)]
    pub file: Option<ServerFile>,
    #[serde(default)]
    pub tmdb_type: Option<String>,
    #[serde(default)]
    pub unmatched: bool,
    #[serde(default)]
    pub match_reason: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerNext {
    #[serde(default)]
    pub file_id: i64,
    #[serde(default)]
    pub item_id: i64,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub poster: Option<String>,
    #[serde(default)]
    pub season_number: Option<u32>,
    #[serde(default)]
    pub episode_number: Option<u32>,
}

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerTrack {
    #[serde(default)]
    pub track: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub is_default: bool,
}

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerChapter {
    #[serde(default)]
    pub start: f64,
    #[serde(default)]
    pub end: f64,
    #[serde(default)]
    pub label: String,
}

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServerPlay {
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub reason: String,
    #[serde(default)]
    pub file_id: i64,
    #[serde(default)]
    pub item_id: Option<i64>,
    #[serde(default)]
    pub parent_item_id: Option<i64>,
    #[serde(default)]
    pub parent_public_id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub season_number: Option<u32>,
    #[serde(default)]
    pub episode_number: Option<u32>,
    #[serde(default)]
    pub duration: Option<f64>,
    #[serde(default)]
    pub next_file_id: Option<i64>,
    #[serde(default)]
    pub next: Option<ServerNext>,
    #[serde(default)]
    pub watch: Option<ServerWatch>,
    #[serde(default)]
    pub tracks: Vec<ServerTrack>,
    #[serde(default)]
    pub chapters: Vec<ServerChapter>,
    #[serde(default)]
    pub tmdb_id: Option<i64>,
    #[serde(default)]
    pub media_type: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerSkipBehaviorState {
    #[serde(default)]
    pub skip_count: u32,
    #[serde(default)]
    pub watch_count: u32,
    #[serde(default)]
    pub auto_skip: bool,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerSkipBehavior {
    #[serde(default)]
    pub intro: Option<ServerSkipBehaviorState>,
    #[serde(default)]
    pub recap: Option<ServerSkipBehaviorState>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerSkips {
    #[serde(default)]
    pub intro: Option<ServerSegment>,
    #[serde(default)]
    pub recap: Option<ServerSegment>,
    #[serde(default)]
    pub outro: Option<ServerSegment>,
    #[serde(default)]
    pub series_key: Option<String>,
    #[serde(default)]
    pub behavior: Option<ServerSkipBehavior>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct ServerSegment {
    #[serde(default)]
    pub start: f64,
    #[serde(default)]
    pub end: f64,
}

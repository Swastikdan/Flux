//! Playback state shared between libmpv's event thread and the UI: tracks,
//! chapters, the [`PlaybackState`] snapshot, and the event callback that
//! keeps it current.

use std::ffi::{c_char, c_int, c_void, CStr};
use std::sync::Arc;

use parking_lot::Mutex;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrackKind {
    Video,
    Audio,
    Subtitle,
}

#[derive(Clone, Debug)]
pub struct Track {
    pub id: i64,
    pub kind: TrackKind,
    pub title: Option<String>,
    pub lang: Option<String>,
    pub codec: Option<String>,
    pub channels: Option<String>,
    pub external: bool,
    pub forced: bool,
}

impl Track {
    /// "English · AAC 5.1", "Japanese · Commentary", "Sidecar · English (SRT)".
    pub fn label(&self) -> String {
        let language = self.lang.as_deref().map(language_name);
        let mut parts: Vec<String> = Vec::new();
        match (&self.title, language) {
            (Some(title), Some(lang)) if !title.eq_ignore_ascii_case(&lang) => {
                parts.push(lang);
                parts.push(title.clone());
            }
            (Some(title), _) => parts.push(title.clone()),
            (None, Some(lang)) => parts.push(lang),
            (None, None) => parts.push(format!("Track {}", self.id)),
        }
        parts.join(" · ")
    }

    pub fn detail(&self) -> String {
        let mut parts = Vec::new();
        if let Some(codec) = &self.codec {
            parts.push(codec_name(codec));
        }
        if let Some(channels) = &self.channels {
            parts.push(channels.clone());
        }
        if self.external {
            parts.push("Sidecar".into());
        }
        if self.forced {
            parts.push("Forced".into());
        }
        parts.join(" · ")
    }
}

fn codec_name(codec: &str) -> String {
    match codec {
        "subrip" => "SRT".into(),
        "ass" | "ssa" => "ASS".into(),
        "mov_text" => "TX3G".into(),
        "webvtt" => "WebVTT".into(),
        "hdmv_pgs_subtitle" => "PGS".into(),
        "dvd_subtitle" => "VobSub".into(),
        "eac3" => "E-AC-3".into(),
        other => other.to_uppercase(),
    }
}

pub fn language_name(code: &str) -> String {
    if code.eq_ignore_ascii_case("und") {
        return "Unknown".into();
    }
    flux_media_core::language::language_name(code).unwrap_or_else(|| code.to_string())
}

/// Stable key for grouping and filtering subtitle languages (`eng` == `en`).
pub fn language_key(code: &str) -> String {
    flux_media_core::language::language_identity(code).unwrap_or_else(|| code.to_lowercase())
}

pub fn same_language(left: &str, right: &str) -> bool {
    language_key(left) == language_key(right)
}

#[derive(Clone, Debug)]
pub struct Chapter {
    pub title: String,
    pub time: f64,
}

/// What the UI renders. Written by libmpv's event thread, read by GPUI.
#[derive(Clone, Debug)]
pub struct PlaybackState {
    pub position: f64,
    pub duration: f64,
    pub buffered: f64,
    pub paused: bool,
    pub buffering: bool,
    pub ended: bool,
    pub volume: f64,
    pub muted: bool,
    pub speed: f64,
    pub audio_id: Option<i64>,
    pub subtitle_id: Option<i64>,
    pub subtitle_delay: f64,
    pub subtitle_position: f64,
    pub title: Option<String>,
    pub tracks: Arc<[Track]>,
    pub chapters: Arc<[Chapter]>,
    pub loaded: bool,
    pub error: Option<String>,
    /// Bumped on every change so the UI can skip identical frames.
    pub revision: u64,
    pub(super) load_generation: u64,
    pub(super) tracks_dirty: bool,
    pub(super) chapters_dirty: bool,
}

impl Default for PlaybackState {
    fn default() -> Self {
        Self {
            position: 0.0,
            duration: 0.0,
            buffered: 0.0,
            paused: true,
            buffering: false,
            ended: false,
            volume: 100.0,
            muted: false,
            speed: 1.0,
            audio_id: None,
            subtitle_id: None,
            subtitle_delay: 0.0,
            subtitle_position: 100.0,
            title: None,
            tracks: Arc::from([]),
            chapters: Arc::from([]),
            loaded: false,
            error: None,
            revision: 0,
            load_generation: 0,
            tracks_dirty: false,
            chapters_dirty: false,
        }
    }
}

impl PlaybackState {
    pub fn tracks_of(&self, kind: TrackKind) -> impl Iterator<Item = &Track> {
        self.tracks.iter().filter(move |track| track.kind == kind)
    }
}

pub(super) type Shared = Arc<Mutex<PlaybackState>>;

pub(super) extern "C" fn on_event(
    context: *mut c_void,
    kind: c_int,
    name: *const c_char,
    text: *const c_char,
    number: f64,
) {
    if context.is_null() || name.is_null() || text.is_null() {
        return;
    }
    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        // SAFETY: the raw Arc reference created in NativePlayer::new stays live
        // until Drop has joined the native event thread.
        let state = unsafe { &*(context as *const Mutex<PlaybackState>) };
        let name = unsafe { CStr::from_ptr(name) }.to_string_lossy();
        let text = unsafe { CStr::from_ptr(text) }.to_string_lossy();
        let mut state = state.lock();
        state.revision += 1;
        match (kind, name.as_ref()) {
            (1, "time-pos") => state.position = number,
            (1, "duration") => state.duration = number,
            (1, "demuxer-cache-time") => state.buffered = number,
            (1, "volume") => state.volume = number,
            (1, "speed") => state.speed = number,
            (1, "sub-delay") => state.subtitle_delay = number,
            (1, "sub-pos") => state.subtitle_position = number,
            (2, "pause") => state.paused = number != 0.0,
            (2, "paused-for-cache") => state.buffering = number != 0.0,
            (2, "mute") => state.muted = number != 0.0,
            (2, "eof-reached") => state.ended = number != 0.0,
            (3, "aid") => state.audio_id = Some(number as i64),
            (3, "sid") => state.subtitle_id = Some(number as i64),
            // "no"/"auto" cannot be read as an integer: libmpv reports no value.
            (4, "changed:aid") => state.audio_id = None,
            (4, "changed:sid") => state.subtitle_id = None,
            (6, "media-title") => state.title = Some(text.into_owned()),
            (4, "loaded") => {
                state.loaded = true;
                state.ended = false;
                state.error = None;
            }
            (4, "ended") => state.ended = true,
            (4, "changed:track-list") => state.tracks_dirty = true,
            (4, "changed:chapter-list") => state.chapters_dirty = true,
            (5, _) => state.error = Some(text.into_owned()),
            _ => {}
        }
    }));
}

//! The Rust-callable player interface.
//!
//! The UI holds a [`Player`] and a
//! [`Preview`] directly: a handful of typed methods over the C ABI in
//! `native/flux_mpv.mm`, and a [`PlaybackState`] snapshot that libmpv's event
//! thread keeps current.

use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use anyhow::{anyhow, bail, Result};
use parking_lot::Mutex;

#[repr(C)]
struct RawPlayer {
    _private: [u8; 0],
}
#[repr(C)]
struct RawPreview {
    _private: [u8; 0],
}

type EventFn = extern "C" fn(*mut c_void, c_int, *const c_char, *const c_char, f64);

extern "C" {
    fn flux_player_create(
        libmpv: *const c_char,
        callback: EventFn,
        context: *mut c_void,
        error: *mut c_char,
        error_len: usize,
    ) -> *mut RawPlayer;
    fn flux_player_attach(player: *mut RawPlayer, out_view: *mut *mut c_void) -> c_int;
    fn flux_player_load(player: *mut RawPlayer, path: *const c_char, start: f64) -> c_int;
    fn flux_player_command(player: *mut RawPlayer, args: *const *const c_char) -> c_int;
    fn flux_player_set_property(player: *mut RawPlayer, name: *const c_char, value: *const c_char) -> c_int;
    fn flux_player_get_property(player: *mut RawPlayer, name: *const c_char) -> *mut c_char;
    fn flux_player_destroy(player: *mut RawPlayer);
    fn flux_pip_enter(player: *mut RawPlayer, near_view: *mut c_void) -> c_int;
    fn flux_pip_exit(player: *mut RawPlayer);
    fn flux_pip_active(player: *mut RawPlayer) -> c_int;
    fn flux_pip_frame(player: *mut RawPlayer, out: *mut f64) -> c_int;
    fn flux_free(value: *mut c_char);
    fn flux_error_string(code: c_int) -> *const c_char;
    fn flux_hide_cursor_until_moved();
    fn flux_window_frame(gpui_view: *mut c_void, out: *mut f64) -> c_int;
    fn flux_debug_mouse(gpui_view: *mut c_void, kind: c_int, x: f64, y: f64);
    fn flux_set_app_icon(bytes: *const u8, len: usize);

    fn flux_preview_create(
        libmpv: *const c_char,
        path: *const c_char,
        error: *mut c_char,
        error_len: usize,
    ) -> *mut RawPreview;
    fn flux_preview_frame(
        preview: *mut RawPreview,
        seconds: f64,
        width: c_int,
        height: c_int,
        stride: c_int,
        pixels: *mut c_void,
    ) -> c_int;
    fn flux_preview_get_property(preview: *mut RawPreview, name: *const c_char) -> *mut c_char;
    fn flux_preview_destroy(preview: *mut RawPreview);
}

fn mpv_error(code: c_int) -> anyhow::Error {
    let text = unsafe { CStr::from_ptr(flux_error_string(code)) };
    anyhow!("libmpv: {}", text.to_string_lossy())
}

fn check(code: c_int) -> Result<()> {
    if code < 0 {
        Err(mpv_error(code))
    } else {
        Ok(())
    }
}

fn cstring(value: &str) -> CString {
    CString::new(value.replace('\0', "")).expect("nul bytes removed")
}

/// Finds libmpv: explicit override, the
/// copy bundled in the app, then Homebrew.
pub fn find_libmpv() -> Result<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(path) = std::env::var("FLUX_LIBMPV") {
        candidates.push(PathBuf::from(path));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(contents) = exe.parent().and_then(Path::parent) {
            candidates.push(contents.join("Resources/bin/mpv-libs/libmpv.2.dylib"));
            candidates.push(contents.join("Frameworks/libmpv.2.dylib"));
        }
    }
    candidates.push("/opt/homebrew/opt/mpv/lib/libmpv.2.dylib".into());
    candidates.push("/opt/homebrew/lib/libmpv.2.dylib".into());
    candidates
        .into_iter()
        .find(|path| path.exists())
        .ok_or_else(|| anyhow!("libmpv was not found. Install it with `brew install mpv` or set FLUX_LIBMPV."))
}

/// Accepts only an existing regular file and returns its absolute path. URLs
/// never reach libmpv, which keeps the player strictly local.
pub fn local_media_path(path: &Path) -> Result<PathBuf> {
    let absolute = std::fs::canonicalize(path).map_err(|error| anyhow!("{}: {error}", path.display()))?;
    if !absolute.is_file() {
        bail!("{} is not a file", absolute.display());
    }
    Ok(absolute)
}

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
    tracks_dirty: bool,
    chapters_dirty: bool,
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

type Shared = Arc<Mutex<PlaybackState>>;

extern "C" fn on_event(context: *mut c_void, kind: c_int, name: *const c_char, text: *const c_char, number: f64) {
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
}

/// The playback core. Every method is cheap and non-blocking except where
/// libmpv itself blocks briefly on a command.
#[derive(Default)]
pub struct Player {
    native: std::cell::OnceCell<NativePlayer>,
}

struct NativePlayer {
    raw: *mut RawPlayer,
    /// The video `NSView`, retained by the native player.
    view: std::cell::Cell<Option<std::ptr::NonNull<c_void>>>,
    state: Shared,
    context: *const Mutex<PlaybackState>,
}

impl Player {
    /// Starts libmpv and returns its video `NSView`, not yet in any
    /// hierarchy, for the caller to show with GPUI's `NativeView`.
    pub fn initialize(&self, libmpv: &Path) -> Result<std::ptr::NonNull<c_void>> {
        if self.native.get().is_some() {
            bail!("The playback core is already running");
        }
        let native = NativePlayer::new(libmpv)?;
        let mut view = std::ptr::null_mut();
        match unsafe { flux_player_attach(native.raw, &mut view) } {
            0 => {}
            code => bail!("Could not create the video surface ({code})"),
        }
        let view = std::ptr::NonNull::new(view).ok_or_else(|| anyhow!("No video surface"))?;
        native.view.set(Some(view));
        let _ = self.native.set(native);
        Ok(view)
    }

    /// Moves the video view into a floating Picture in Picture window near
    /// `gpui_view`'s window. The view must already be out of every view
    /// hierarchy (drop its `NativeView` first). Playback continues untouched.
    pub fn enter_pip(&self, gpui_view: *mut c_void) -> Result<()> {
        match unsafe { flux_pip_enter(self.native()?.raw, gpui_view) } {
            0 => Ok(()),
            code => bail!("Could not open Picture in Picture ({code})"),
        }
    }

    /// Takes the video view out of the Picture in Picture window and closes
    /// it, returning the view for the caller to show again.
    pub fn exit_pip(&self) -> Option<std::ptr::NonNull<c_void>> {
        let native = self.native.get()?;
        unsafe { flux_pip_exit(native.raw) };
        native.view.get()
    }

    /// Whether the Picture in Picture window is open. It closes itself when
    /// the person closes or double-clicks it.
    pub fn pip_active(&self) -> bool {
        self.native.get().is_some_and(|native| unsafe { flux_pip_active(native.raw) } != 0)
    }

    /// The Picture in Picture window as (x, y, width, height) in top-left
    /// screen points.
    pub fn pip_frame(&self) -> Option<[f64; 4]> {
        let native = self.native.get()?;
        let mut out = [0.0; 4];
        (unsafe { flux_pip_frame(native.raw, out.as_mut_ptr()) } == 0).then_some(out)
    }

    fn native(&self) -> Result<&NativePlayer> {
        self.native.get().ok_or_else(|| anyhow!("No playback core"))
    }
}

impl NativePlayer {
    fn new(libmpv: &Path) -> Result<Self> {
        let state: Shared = Arc::new(Mutex::new(PlaybackState::default()));
        let context = Arc::into_raw(state.clone());
        let lib = cstring(&libmpv.to_string_lossy());
        let mut error = [0 as c_char; 512];
        let raw = unsafe { flux_player_create(lib.as_ptr(), on_event, context.cast_mut().cast(), error.as_mut_ptr(), error.len()) };
        if raw.is_null() {
            unsafe { drop(Arc::from_raw(context)) };
            let message = unsafe { CStr::from_ptr(error.as_ptr()) }.to_string_lossy().into_owned();
            bail!(message);
        }
        Ok(Self { raw, view: Default::default(), state, context })
    }
}

impl Player {
    pub fn load(&self, path: &Path, start: f64) -> Result<()> {
        let path = local_media_path(path)?;
        let native = self.native()?;
        let _ = self.command(&["set", "http-header-fields", ""]);
        let _ = self.command(&["set", "cache", "no"]);
        {
            let mut state = native.state.lock();
            *state = PlaybackState {
                revision: state.revision + 1,
                paused: false,
                volume: state.volume,
                muted: state.muted,
                speed: state.speed,
                subtitle_delay: state.subtitle_delay,
                subtitle_position: state.subtitle_position,
                ..PlaybackState::default()
            };
        }
        let path = cstring(&path.to_string_lossy());
        check(unsafe { flux_player_load(native.raw, path.as_ptr(), start) })
    }

    /// Loads an authenticated HTTP stream (Flux Server playback). libmpv
    /// receives the token in `http-header-fields`; the URL itself never
    /// contains credentials. With `ca_file` (a server certificate the user
    /// trusted), mpv verifies the server against it before sending the token.
    pub fn load_url(&self, url: &str, headers: &[(String, String)], ca_file: Option<&Path>, start: f64) -> Result<()> {
        let native = self.native()?;
        {
            let mut state = native.state.lock();
            *state = PlaybackState {
                revision: state.revision + 1,
                paused: false,
                volume: state.volume,
                muted: state.muted,
                speed: state.speed,
                subtitle_delay: state.subtitle_delay,
                subtitle_position: state.subtitle_position,
                ..PlaybackState::default()
            };
        }
        let fields = headers
            .iter()
            .map(|(name, value)| format!("{name}: {value}"))
            .collect::<Vec<_>>()
            .join(",");
        let _ = self.command(&["set", "http-header-fields", &fields]);
        match ca_file {
            Some(path) => {
                let _ = self.command(&["set", "tls-ca-file", &path.to_string_lossy()]);
                let _ = self.command(&["set", "tls-verify", "yes"]);
            }
            None => {
                let _ = self.command(&["set", "tls-ca-file", ""]);
                let _ = self.command(&["set", "tls-verify", "no"]);
            }
        }
        let _ = self.command(&["set", "cache", "yes"]);
        let _ = self.command(&["set", "demuxer-max-bytes", "67108864"]);
        let _ = self.command(&["set", "demuxer-max-back-bytes", "33554432"]);
        let _ = self.command(&["set", "demuxer-readahead-secs", "20"]);
        let url = cstring(url);
        check(unsafe { flux_player_load(native.raw, url.as_ptr(), start) })
    }

    /// A snapshot for rendering. Track and chapter lists are re-read lazily
    /// after libmpv reports that they changed.
    pub fn snapshot(&self) -> PlaybackState {
        let Some(native) = self.native.get() else { return PlaybackState::default() };
        let (tracks_dirty, chapters_dirty) = {
            let mut state = native.state.lock();
            (std::mem::take(&mut state.tracks_dirty), std::mem::take(&mut state.chapters_dirty))
        };
        if tracks_dirty {
            let tracks = self.read_tracks();
            let mut state = native.state.lock();
            state.tracks = tracks.into();
            state.revision += 1;
        }
        if chapters_dirty {
            let chapters = self.read_chapters();
            let mut state = native.state.lock();
            state.chapters = chapters.into();
            state.revision += 1;
        }
        native.state.lock().clone()
    }

    pub fn command(&self, args: &[&str]) -> Result<()> {
        let owned: Vec<CString> = args.iter().map(|arg| cstring(arg)).collect();
        let mut pointers: Vec<*const c_char> = owned.iter().map(|arg| arg.as_ptr()).collect();
        pointers.push(std::ptr::null());
        check(unsafe { flux_player_command(self.native()?.raw, pointers.as_ptr()) })
    }

    pub fn set(&self, name: &str, value: &str) -> Result<()> {
        let (name, value) = (cstring(name), cstring(value));
        check(unsafe { flux_player_set_property(self.native()?.raw, name.as_ptr(), value.as_ptr()) })
    }

    pub fn get(&self, name: &str) -> Option<String> {
        let name = cstring(name);
        let raw = unsafe { flux_player_get_property(self.native.get()?.raw, name.as_ptr()) };
        if raw.is_null() {
            return None;
        }
        let value = unsafe { CStr::from_ptr(raw) }.to_string_lossy().into_owned();
        unsafe { flux_free(raw) };
        Some(value)
    }

    // Typed playback commands.

    pub fn set_paused(&self, paused: bool) -> Result<()> {
        self.set("pause", if paused { "yes" } else { "no" })
    }
    pub fn toggle_pause(&self) -> Result<bool> {
        let ended = self.native()?.state.lock().ended;
        if ended {
            self.seek_to(0.0)?;
            self.set_paused(false)?;
            return Ok(false);
        }
        let paused = match self.get("pause").as_deref() {
            Some("yes") => false,
            Some("no") => true,
            _ => !self.native()?.state.lock().paused,
        };
        self.set_paused(paused)?;
        Ok(paused)
    }
    pub fn seek_to(&self, seconds: f64) -> Result<()> {
        self.command(&["seek", &format!("{:.3}", seconds.max(0.0)), "absolute+exact"])
    }
    /// Fast seek to the preceding keyframe, used while the scrub thumb moves.
    /// The exact frame is committed by a following [`Self::seek_to`].
    pub fn seek_to_keyframes(&self, seconds: f64) -> Result<()> {
        self.command(&["seek", &format!("{:.3}", seconds.max(0.0)), "absolute+keyframes"])
    }
    pub fn seek_by(&self, delta: f64) -> Result<()> {
        let state = self.native()?.state.lock().clone();
        let mut target = state.position + delta;
        if state.duration > 0.0 {
            target = target.min(state.duration);
        }
        self.seek_to(target.max(0.0))
    }
    pub fn set_volume(&self, volume: f64) -> Result<()> {
        self.set("volume", &format!("{:.0}", volume.clamp(0.0, 100.0)))
    }
    pub fn set_muted(&self, muted: bool) -> Result<()> {
        self.set("mute", if muted { "yes" } else { "no" })
    }
    pub fn set_speed(&self, speed: f64) -> Result<()> {
        self.set("speed", &format!("{speed:.2}"))
    }
    pub fn select_audio(&self, id: i64) -> Result<()> {
        self.set("aid", &id.to_string())
    }
    pub fn select_subtitle(&self, id: Option<i64>) -> Result<()> {
        match id {
            Some(id) => self.set("sid", &id.to_string()),
            None => self.set("sid", "no"),
        }
    }
    pub fn add_subtitle(&self, path: &Path) -> Result<()> {
        let path = local_media_path(path)?;
        self.command(&["sub-add", &path.to_string_lossy(), "select"])
    }
    pub fn set_subtitle_delay(&self, seconds: f64) -> Result<()> {
        self.set("sub-delay", &format!("{seconds:.3}"))
    }
    pub fn set_subtitle_position(&self, percent: f64) -> Result<()> {
        self.set("sub-pos", &format!("{:.0}", percent.clamp(0.0, 150.0)))
    }

    fn read_tracks(&self) -> Vec<Track> {
        let count: usize = self.get("track-list/count").and_then(|v| v.parse().ok()).unwrap_or(0);
        (0..count)
            .filter_map(|index| {
                let field = |name: &str| self.get(&format!("track-list/{index}/{name}")).filter(|v| !v.is_empty());
                let kind = match field("type")?.as_str() {
                    "video" => TrackKind::Video,
                    "audio" => TrackKind::Audio,
                    "sub" => TrackKind::Subtitle,
                    _ => return None,
                };
                if kind == TrackKind::Video && field("albumart").as_deref() == Some("yes") {
                    return None;
                }
                Some(Track {
                    id: field("id")?.parse().ok()?,
                    kind,
                    // Sidecar files get their file name as a title; the
                    // language and "Sidecar" detail say more.
                    title: field("title").filter(|title| {
                        field("external").as_deref() != Some("yes") || !title.contains('.')
                    }),
                    lang: field("lang"),
                    codec: field("codec"),
                    channels: field("demux-channel-count").and_then(|n| n.parse::<u32>().ok()).map(|count| {
                        match count {
                            1 => "Mono".into(),
                            2 => "Stereo".into(),
                            6 => "5.1".into(),
                            8 => "7.1".into(),
                            n => format!("{n} ch"),
                        }
                    }),
                    external: field("external").as_deref() == Some("yes"),
                    forced: field("forced").as_deref() == Some("yes"),
                })
            })
            .collect()
    }

    fn read_chapters(&self) -> Vec<Chapter> {
        let count: usize = self.get("chapter-list/count").and_then(|v| v.parse().ok()).unwrap_or(0);
        (0..count)
            .filter_map(|index| {
                let time = self.get(&format!("chapter-list/{index}/time"))?.parse().ok()?;
                let title = self
                    .get(&format!("chapter-list/{index}/title"))
                    .filter(|t| !t.is_empty())
                    .unwrap_or_else(|| format!("Chapter {}", index + 1));
                Some(Chapter { title, time })
            })
            .collect()
    }
}

impl Drop for NativePlayer {
    fn drop(&mut self) {
        unsafe {
            flux_player_destroy(self.raw);
            drop(Arc::from_raw(self.context));
        }
    }
}

/// The window frame as (x, y, width, height) in top-left screen points.
pub fn window_frame(gpui_view: *mut c_void) -> Option<[f64; 4]> {
    let mut out = [0.0; 4];
    (unsafe { flux_window_frame(gpui_view, out.as_mut_ptr()) } == 0).then_some(out)
}

/// Self-test hook: synthetic mouse event (0 move, 1 down, 2 up) at a point
/// in window content coordinates.
pub fn debug_mouse(gpui_view: *mut c_void, kind: i32, x: f64, y: f64) {
    unsafe { flux_debug_mouse(gpui_view, kind, x, y) }
}

pub fn hide_cursor_until_moved() {
    unsafe { flux_hide_cursor_until_moved() }
}

/// A preview frame: BGRA pixels, alpha forced opaque.
#[derive(Clone)]
pub struct PreviewFrame {
    pub seconds: f64,
    pub width: u32,
    pub height: u32,
    pub bgra: Vec<u8>,
}

/// Headless preview core over the same file. Independent of [`Player`]:
/// it has its own demuxer and decoder and never touches playback state.
pub struct Preview {
    raw: *mut RawPreview,
    width: u32,
    height: u32,
}

unsafe impl Send for Preview {}

impl Preview {
    /// Opens `path` for previews whose longest side is `max_side` pixels.
    pub fn open(libmpv: &Path, path: &Path, max_side: u32) -> Result<Self> {
        let path = local_media_path(path)?;
        let lib = cstring(&libmpv.to_string_lossy());
        let media = cstring(&path.to_string_lossy());
        let mut error = [0 as c_char; 512];
        let raw = unsafe { flux_preview_create(lib.as_ptr(), media.as_ptr(), error.as_mut_ptr(), error.len()) };
        if raw.is_null() {
            let message = unsafe { CStr::from_ptr(error.as_ptr()) }.to_string_lossy().into_owned();
            bail!(message);
        }
        let mut preview = Self { raw, width: max_side, height: max_side * 9 / 16 };
        // The first frame loads the file; afterwards the video size is known.
        preview.frame(0.0)?;
        let dimension = |name: &str| {
            let name = cstring(name);
            let raw = unsafe { flux_preview_get_property(preview.raw, name.as_ptr()) };
            if raw.is_null() {
                return None;
            }
            let value = unsafe { CStr::from_ptr(raw) }.to_string_lossy().parse::<f64>().ok();
            unsafe { flux_free(raw) };
            value
        };
        if let (Some(w), Some(h)) = (dimension("video-params/dw"), dimension("video-params/dh")) {
            if w > 0.0 && h > 0.0 {
                let scale = max_side as f64 / w.max(h);
                preview.width = ((w * scale).round() as u32).max(2) & !1;
                preview.height = ((h * scale).round() as u32).max(2) & !1;
            }
        }
        Ok(preview)
    }

    pub fn frame(&mut self, seconds: f64) -> Result<PreviewFrame> {
        let stride = self.width as usize * 4;
        let mut pixels = vec![0u8; stride * self.height as usize];
        check(unsafe {
            flux_preview_frame(
                self.raw,
                seconds,
                self.width as c_int,
                self.height as c_int,
                stride as c_int,
                pixels.as_mut_ptr() as *mut c_void,
            )
        })?;
        for alpha in pixels.iter_mut().skip(3).step_by(4) {
            *alpha = 255;
        }
        Ok(PreviewFrame { seconds, width: self.width, height: self.height, bgra: pixels })
    }
}

impl Drop for Preview {
    fn drop(&mut self) {
        unsafe { flux_preview_destroy(self.raw) }
    }
}

/// Shows Flux's app icon in the Dock when running an unbundled binary.
pub fn set_app_icon() {
    // A packaged app already has its bundle icon; skip decoding it at launch.
    if std::env::current_exe().is_ok_and(|exe| exe.to_string_lossy().contains(".app/Contents/MacOS/")) {
        return;
    }
    static ICON: &[u8] = include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../build/icon-mac.png"));
    unsafe { flux_set_app_icon(ICON.as_ptr(), ICON.len()) }
}

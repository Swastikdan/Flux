//! The player window: GPUI chrome drawn over the libmpv surface.
//!
//! Layout and behaviour follow the web player's cinema controls
//! (apps/web/src/components/videojs/video/layout/controls.tsx): a full-width
//! seek line with thumbnail previews, transport and time on the left,
//! utilities on the right, a gradient backdrop, and auto-hiding chrome.
//!
//! `PlayerView` state and small shared helpers live here; its behaviour is
//! split across submodules as separate `impl PlayerView` blocks:
//!
//! - [`setup`] and [`open`]: construction and opening media.
//! - [`playback`], [`commands`] and [`tick`]: what happens while playing.
//! - [`input`]: keyboard and pointer handling.
//! - [`seek_bar`], [`menus`], [`chrome`], [`dialogs`] and [`render`]: drawing.

mod chrome;
mod commands;
mod dialogs;
mod input;
mod menus;
mod open;
pub(crate) mod playback;
mod render;
mod seek_bar;
mod setup;
pub(crate) mod tick;

use std::cell::Cell;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Duration, Instant};

use gpui_kit::{
    App, Bounds, Context, FocusHandle, Hsla, Pixels, RenderImage, SharedString, Window,
};

use crate::catalog::{Catalog, Item, Library, Personal, TitleKey};
use crate::library_ui::Screen;
use crate::media::Identity;
use crate::mpv::{PlaybackState, Player};
use crate::personal_ui::{Sort, WatchFilter};
use crate::preview::PreviewService;
use crate::ui::icon::Icon;

const HIDE_AFTER: Duration = Duration::from_millis(2600);
const BACKGROUND_TICK: Duration = Duration::from_secs(2);
const SUBTITLE_EXTENSIONS: [&str; 6] = ["srt", "ass", "ssa", "vtt", "sub", "sup"];
const PREVIEW_WIDTH: f32 = 208.0;

/// A player menu, opened from its button in the chrome.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Menu {
    Audio,
    Subtitles,
    Speed,
    Chapters,
    /// Online subtitle search for the open file.
    SubtitleSearch,
    /// Subtitle size, look, sync and position.
    SubtitleStyle,
    /// The Settings root: rows that drill into the pages above.
    More,
}

/// Online subtitle search state, written by worker threads.
#[derive(Clone, Default)]
pub struct SubSearch {
    pub file: Option<PathBuf>,
    pub loading: bool,
    pub error: Option<String>,
    pub results: Vec<crate::metadata::SubtitleResult>,
    pub language: Option<String>,
    /// A finished download waiting for the UI thread to load it into mpv.
    pub ready: Option<PathBuf>,
    pub downloading: Option<String>,
}

#[derive(Clone)]
struct Osd {
    icon: Icon,
    text: SharedString,
    at: Instant,
}

#[derive(Clone, Copy)]
struct HeldSeek {
    key: char,
    started: Instant,
}

#[derive(Clone, Debug)]
pub struct AutoSkipCountdown {
    pub kind: crate::catalog::SegmentKind,
    pub end: f64,
    pub elapsed: Duration,
    pub last_tick: Instant,
}

/// Seconds the "Playing next" card waits before autoplay.
const AUTOPLAY_COUNTDOWN: Duration = Duration::from_secs(8);

/// The one window view: the player plus the library shell and Settings state.
/// libmpv draws the video beneath it.
pub struct PlayerView {
    pub player: Player,
    libmpv: Option<PathBuf>,
    pub media: Option<PathBuf>,
    previews: Option<PreviewService>,
    pub state: PlaybackState,
    focus: FocusHandle,
    pub gpui_view: usize,
    /// The libmpv surface, composited beneath the player chrome by GPUI.
    /// `None` while it shows in the Picture in Picture window.
    pub(crate) video: Option<gpui_kit::NativeView>,
    /// Kit `Select` states for the Settings preference pickers.
    pub(crate) setting_selects: Vec<(&'static str, crate::settings_ui::ChoiceSelect)>,
    pub(crate) select_subscriptions: Vec<gpui_kit::Subscription>,
    /// The masked Kit `Input` for the TMDB token; mirrors into `token_draft`.
    pub(crate) token_input: Option<gpui_kit::Entity<gpui_kit::component::input::InputState>>,
    /// Set after a save so the next frame clears the token field.
    pub(crate) token_clear: bool,
    /// The Kit dialog currently shown, mirrored from the dialog state flags.
    kit_dialog: Option<KitDialog>,
    /// The Reset button's focus: the alert dialog returns focus here.
    pub(crate) reset_focus: FocusHandle,

    last_activity: Instant,
    controls_visible: bool,
    cursor_hidden: bool,
    subs_raised: bool,
    pub menu: Option<Menu>,
    /// The menu an outside press just closed, so that press does not
    /// reopen it (its trigger) or play/pause (the picture).
    menu_dismissed: Option<(Menu, Instant)>,
    over_controls: bool,
    volume_hover: bool,
    volume_hover_until: Option<Instant>,
    dragging_volume: bool,
    osd: Option<Osd>,
    held_seek: Option<HeldSeek>,
    last_subtitle: Option<i64>,

    seek_bounds: Rc<Cell<Bounds<Pixels>>>,
    volume_bounds: Rc<Cell<Bounds<Pixels>>>,
    /// Pointer position over the seek bar as a fraction of the duration.
    pub hover_fraction: Option<f32>,
    /// Set while the seek thumb is being dragged. The picture follows on
    /// keyframes while dragging; `end_scrub` commits the exact position.
    pub scrub_fraction: Option<f32>,
    /// Whether a scrub started during playback and should resume on release.
    scrub_resume: bool,
    /// Last keyframe seek sent while dragging, for throttling.
    scrub_seek: Option<(Instant, f64)>,
    preview_image: Option<(i64, Arc<RenderImage>)>,
    retired_images: Vec<Arc<RenderImage>>,
    /// Keeps the chrome up regardless of activity (self-test screenshots).
    pub pin_controls: bool,
    pub identity: Option<Identity>,
    pub next_episode: Option<PathBuf>,
    pub(crate) standalone_file: bool,
    pub(crate) file_queue: std::collections::VecDeque<PathBuf>,
    pub catalog: Catalog,
    pub server: crate::server_ui::ServerState,
    pub local_items: Vec<Item>,
    pub server_items: Vec<Item>,
    pub open_generation: u64,
    pub remote_playback: Option<crate::server_ui::RemotePlayback>,
    pub screen: Screen,
    pub libraries: Vec<Library>,
    pub items: Vec<Item>,
    pub personal: Personal,
    pub search_query: String,
    pub search_focus: FocusHandle,
    pub collection_draft: String,
    pub collection_focus: FocusHandle,
    pub collection_picker: bool,
    pub collection_target: Option<TitleKey>,
    pub watch_query: String,
    pub watch_type_filter: Option<crate::pebbly::client::PebblyMediaType>,
    pub watch_target: Option<crate::pebbly::client::PebblyTitle>,
    pub watch_status_filter: Option<crate::pebbly::client::PebblyStatus>,
    pub watch_mood_filter: Option<&'static str>,
    pub rating_target: Option<TitleKey>,
    /// The title waiting for "Move to Trash" confirmation.
    pub delete_target: Option<TitleKey>,
    pub sort: Sort,
    pub watch_filter: WatchFilter,
    pub hero_index: usize,
    pub hero_paused: bool,
    pub hero_since: Instant,
    pub hero_prev: Option<usize>,
    pub shell_scroll: gpui_kit::ScrollHandle,
    pub(crate) catalog_loading: bool,
    pub(crate) catalog_reload_pending: bool,
    pub(crate) catalog_loaded: bool,
    pub(crate) catalog_load_error: Option<String>,
    pub metas: std::collections::HashMap<TitleKey, crate::catalog::TitleMeta>,
    /// Titles hidden while their first identification attempt is pending.
    pub identifying: std::collections::HashSet<TitleKey>,
    /// Pebbly Sync: watchlist, status and collections shared with mobile.
    pub pebbly: crate::pebbly::PebblyService,
    pebbly_seen: u64,
    pub token_draft: String,
    pub fix_filter: u8,
    pub fix_query: String,
    pub(crate) fix_matches: Option<crate::settings_ui::FixMatches>,
    pub(crate) fix_matches_scroll: gpui_kit::UniformListScrollHandle,
    pub fix_focus: FocusHandle,
    pub remap: Option<crate::settings_ui::Remap>,
    pub remap_focus: FocusHandle,
    pub(crate) resetting_local_data: bool,
    pub maintenance_message: String,
    /// (ok, message) from the last token check; written by a worker thread.
    pub token_status: Arc<parking_lot::Mutex<(bool, String)>>,
    token_seen: String,
    /// IntroDB markers for the open file; filled at open and by the lookup thread.
    pub segments: Arc<parking_lot::Mutex<Option<(PathBuf, crate::catalog::SkipSegments)>>>,
    pub manual_segments: crate::catalog::SkipSegments,
    pub skip_series_key: Option<String>,
    pub skip_behavior: crate::catalog::SkipBehaviorMap,
    pub remote_skip_behavior:
        Arc<parking_lot::Mutex<Option<(PathBuf, Option<String>, crate::catalog::SkipBehaviorMap)>>>,
    pub auto_skip: Option<AutoSkipCountdown>,
    pub dismissed_skips: [bool; 3],
    pub entered_segments: [Option<(Instant, f64)>; 2],
    pub marker_editor: Option<crate::marker_ui::MarkerEditor>,
    chapter_markers: bool,
    /// Autoplay countdown start once the episode ends; `None` when idle.
    pub autoplay_at: Option<Instant>,
    pub autoplay_cancelled: bool,
    /// The window was already fullscreen when playback started (from the
    /// library), so closing the player keeps it fullscreen.
    fullscreen_before_play: bool,
    pub last_screen: std::cell::RefCell<Option<Screen>>,
    pub sub_search: Arc<parking_lot::Mutex<SubSearch>>,
    autoplay_fired: bool,
    pub episode_metas: std::collections::HashMap<PathBuf, crate::catalog::EpisodeMeta>,
    metadata_epoch: u64,
    pub update_status: crate::updates::UpdateStatus,
    pub update_message: Option<String>,
    pub metadata_busy: bool,
    pub metadata_message: String,
    pub markers_busy: bool,
    pub markers_message: String,
    pub settings_section: crate::settings_ui::SettingsSection,
    pub selected_season: Option<u32>,
    pub viewport: gpui_kit::Size<Pixels>,
    pub add_library_open: bool,
    pub new_collection_open: bool,
    pub library_error: Option<String>,
    pub episode_menu: Option<(PathBuf, gpui_kit::Point<Pixels>)>,
    pub open_select: Option<&'static str>,
    pub hovered_card: Option<SharedString>,
    scan_progress: (u64, usize, bool),
    pub(crate) library_watches: crate::catalog::LibraryWatches,
    last_auto_scan: Instant,
    last_saved: Instant,
    last_saved_progress: Option<(f64, bool)>,
    was_paused: bool,
    sub_was_busy: bool,
    autoplay_enabled: bool,
    observed_segments: crate::catalog::SkipSegments,
    last_visible_playback: Option<tick::VisiblePlayback>,
}

fn white(alpha: f32) -> Hsla {
    Hsla {
        h: 0.,
        s: 0.,
        l: 1.,
        a: alpha,
    }
}

fn panel_bg() -> Hsla {
    crate::theme::media::overlay()
}

/// Subtitle sizes: mpv `sub-scale` and the "Aa" preview size.
const SUB_SIZES: [(f64, f32); 5] = [(0.7, 15.), (0.85, 19.), (1.0, 24.), (1.2, 29.), (1.45, 34.)];

fn black(alpha: f32) -> Hsla {
    Hsla {
        h: 0.,
        s: 0.,
        l: 0.,
        a: alpha,
    }
}

fn volume_icon(volume: f64, muted: bool) -> Icon {
    if muted || volume <= 0.0 {
        Icon::Mute
    } else if volume < 50.0 {
        Icon::VolumeLow
    } else {
        Icon::Volume
    }
}

/// Playback time as `m:ss`, or `h:mm:ss` from an hour up.
pub fn format_time(seconds: f64) -> String {
    let total = if seconds.is_finite() {
        seconds.max(0.0).floor() as u64
    } else {
        0
    };
    let (h, m, s) = (total / 3600, (total % 3600) / 60, total % 60);
    if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m}:{s:02}")
    }
}

fn trim_number(value: f64) -> String {
    let text = format!("{value:.2}");
    text.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn signed_seconds(value: f64) -> String {
    if value.abs() < 0.05 {
        "0.0s".into()
    } else {
        format!("{}{:.1}s", if value > 0.0 { "+" } else { "−" }, value.abs())
    }
}

fn display_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.display().to_string())
}

/// The dialogs `PlayerView` shows through the GPUI Kit dialog layer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum KitDialog {
    Remap,
    Marker,
    AddLibrary,
    Watchlist,
    Rating,
    Collection,
    NewCollection,
    DeleteTitle,
}

fn near_episode_end(state: &PlaybackState) -> bool {
    state.duration > 120.0 && state.duration - state.position <= 60.0
}

/// Starts the UI timer for the window; it re-arms itself at `tick_interval`.
pub fn start_ticking(window: &mut Window, cx: &mut Context<PlayerView>) {
    cx.observe_window_appearance(window, |_, _, cx| cx.notify())
        .detach();
    // Catch up at once when the window comes back from a slow background tick.
    cx.observe_window_activation(window, |view, window, cx| view.tick(window, cx))
        .detach();
    cx.spawn_in(window, async move |this, cx| loop {
        let Ok(next_delay) = this.update_in(cx, |view, window, cx| {
            view.tick(window, cx);
            view.tick_interval(window)
        }) else {
            break;
        };
        cx.background_executor().timer(next_delay).await;
    })
    .detach();
}

impl gpui_kit::Focusable for PlayerView {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

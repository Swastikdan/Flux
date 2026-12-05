//! The UI timer: pulling playback state, auto-hiding chrome, autoplay, and
//! resolving seek-bar preview frames.

use std::sync::Arc;
use std::time::{Duration, Instant};

use gpui_kit::{Context, RenderImage, SharedString, Window};
use image::{Frame, RgbaImage};

use crate::mpv::{self};
use crate::ui::icon::Icon;
use crate::preview;

use super::{near_episode_end, Menu, Osd, PlayerView, AUTOPLAY_COUNTDOWN, BACKGROUND_TICK, HIDE_AFTER};

impl PlayerView {
    /// Called ~30 times a second: pull playback state, animate the chrome,
    /// resolve preview frames.
    pub fn tick(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let previous_revision = self.state.revision;
        let mut overlay_changed = false;
        // The Picture in Picture window was closed or returned to the player.
        if self.video.is_none() && self.libmpv.is_some() && !self.player.pip_active() {
            self.restore_video(window, cx);
        }
        if self.media.is_some() {
            let previous_skip = self.skip_action();
            let state = self.player.snapshot();
            let duration_ready = |state: &mpv::PlaybackState| state.loaded && state.duration.is_finite() && state.duration > 0.;
            if !self.standalone_file && self.remote_playback.is_none()
                && !duration_ready(&self.state) && duration_ready(&state)
            {
                if let Some(path) = self.media.clone() {
                    self.refresh_playback_segments(&path, state.duration);
                }
            }
            let just_ended = state.ended && !self.state.ended;
            overlay_changed = self.state.buffering != state.buffering
                || self.state.ended != state.ended
                || self.state.error != state.error
                || (self.next_episode.is_some() && near_episode_end(&self.state) != near_episode_end(&state));
            self.state = state;
            overlay_changed |= previous_skip != self.skip_action();
            if self.state.loaded {
                let paused_now = self.state.paused || self.state.ended;
                if just_ended || (paused_now && !self.was_paused)
                    || self.last_saved.elapsed() > Duration::from_secs(5)
                {
                    self.save_progress();
                }
                self.was_paused = paused_now;
            }
        }
        if let Some(id) = self.state.subtitle_id {
            self.last_subtitle = Some(id);
        }

        let visible = self.controls_wanted();
        let visibility_changed = visible != self.controls_visible;
        self.controls_visible = visible;
        // Lift subtitles above the transport while the chrome is showing.
        let raise = visible && self.media.is_some();
        if raise != self.subs_raised {
            self.subs_raised = raise;
            let _ = self.player.set("sub-margin-y", if raise { "150" } else { "34" });
        }
        if !visible && !self.cursor_hidden && self.media.is_some() {
            mpv::hide_cursor_until_moved();
            self.cursor_hidden = true;
        }

        if !self.volume_hover && self.volume_hover_until.is_some_and(|t| Instant::now() > t) {
            self.volume_hover_until = None;
            overlay_changed = true;
        }
        // Library refresh: pick up finished scans, auto-refresh every 15 min.
        let scan_progress = {
            let status = self.catalog.status.lock();
            (status.generation, status.scanned, status.running)
        };
        let scan_finished = scan_progress.0 != self.scan_progress.0;
        let scan_changed = std::mem::replace(&mut self.scan_progress, scan_progress) != scan_progress;
        if self.last_auto_scan.elapsed() > Duration::from_secs(15 * 60) {
            self.last_auto_scan = Instant::now();
            self.start_auto_scan();
        }
        // A scan can add titles that parked sync records were waiting for.
        if scan_finished {
            self.sync.sync_now();
        }
        let sync_version = self.sync.version();
        if sync_version != self.sync_seen {
            self.sync_seen = sync_version;
            cx.notify();
        }
        let epoch = self.catalog.metadata_epoch();
        let meta_changed = epoch != self.metadata_epoch;
        self.metadata_epoch = epoch;
        // Queue identification before the reload so its snapshot already
        // hides the scan's new titles.
        if scan_finished && self.catalog.tmdb_token().is_some() {
            self.catalog.identify_new_titles();
        }
        if scan_finished || meta_changed {
            self.reload_catalog(cx);
        }
        let token_changed = {
            let status = self.token_status.lock();
            let changed = status.1 != self.token_seen;
            if changed {
                self.token_seen = status.1.clone();
            }
            changed
        };
        if token_changed {
            self.fix_matches = None;
        }
        let matches_loaded = self.load_fix_matches();
        let (sub_ready, sub_busy) = {
            let mut s = self.sub_search.lock();
            (s.ready.take(), s.loading || s.downloading.is_some())
        };
        if let Some(path) = sub_ready {
            self.add_subtitle(&path, cx);
            self.menu = Some(Menu::Subtitles);
        }
        overlay_changed |= std::mem::replace(&mut self.sub_was_busy, sub_busy) != sub_busy;
        let segments = self.segments.lock().as_ref().map(|(_, segments)| *segments).unwrap_or_default();
        overlay_changed |= std::mem::replace(&mut self.observed_segments, segments) != segments;
        let mut autoplay_tick = false;
        if self.media.is_some() && self.state.ended && self.next_episode.is_some() && self.autoplay_enabled && !self.autoplay_fired && !self.autoplay_cancelled {
            let started = *self.autoplay_at.get_or_insert_with(Instant::now);
            autoplay_tick = true;
            if started.elapsed() >= AUTOPLAY_COUNTDOWN {
                self.autoplay_fired = true;
                self.autoplay_at = None;
                self.play_next(window, cx);
            }
        }
        // The hero only rotates while someone can see it.
        if !window.is_window_active() {
            self.hero_since = Instant::now();
        }
        let hero_changed = self.media.is_none() && self.tick_hero();
        if let Some(osd) = &self.osd {
            let age = osd.at.elapsed();
            if age > Duration::from_millis(900) {
                self.osd = None;
                overlay_changed = true;
            } else if age < Duration::from_millis(250) || age >= Duration::from_millis(600) {
                overlay_changed = true;
            }
        }

        let previous_preview = self.preview_image.as_ref().map(|(key, _)| *key);
        self.update_preview_image(window);
        overlay_changed |= previous_preview != self.preview_image.as_ref().map(|(key, _)| *key);
        for image in self.retired_images.drain(..) {
            window.drop_image(image).ok();
        }
        // Input handlers redraw directly. The timer only redraws for visible
        // playback changes, animation, or background work that changed the UI.
        let playback_changed = self.media.is_some()
            && (visibility_changed || (visible && previous_revision != self.state.revision));
        if playback_changed || overlay_changed || scan_changed || hero_changed
            || meta_changed || token_changed || matches_loaded || autoplay_tick
        {
            cx.notify();
        }
    }

    /// Rescans auto-refresh libraries that have folders.
    pub(crate) fn start_auto_scan(&self) {
        if self.libraries.iter().any(|library| library.auto_refresh && !library.roots.is_empty()) {
            self.catalog.scan(None, true);
        }
    }

    pub(super) fn controls_wanted(&self) -> bool {
        self.media.is_none()
            || self.pin_controls
            || self.state.paused
            || self.state.ended
            || self.menu.is_some()
            || self.marker_editor.is_some()
            || self.over_controls
            || self.scrub_fraction.is_some()
            || self.dragging_volume
            || self.volume_hover
            || self.last_activity.elapsed() < HIDE_AFTER
    }

    /// How often the UI timer needs to wake. Smooth progress, fade-outs and
    /// preview decoding want ~30 Hz; steady playback with hidden chrome only
    /// needs a few wakeups a second to save progress and notice the ending.
    pub(super) fn tick_interval(&self, window: &Window) -> Duration {
        let playing = self.media.is_some() && !self.state.paused && !self.state.ended;
        // In the background with nothing playing, only slow work (scans,
        // sync, metadata) needs noticing; activation ticks immediately.
        if !playing && self.autoplay_at.is_none() && !window.is_window_active() {
            return BACKGROUND_TICK;
        }
        if self.media.is_none() {
            return Duration::from_millis(250);
        }
        let animating = self.scrub_fraction.is_some()
            || self.hover_fraction.is_some()
            || self.osd.is_some()
            || self.autoplay_at.is_some()
            || self.dragging_volume
            || self.volume_hover
            || self.sub_was_busy
            || self.state.buffering
            || (playing && self.controls_wanted());
        if animating {
            Duration::from_millis(33)
        } else {
            Duration::from_millis(250)
        }
    }

    pub(super) fn poke(&mut self) {
        self.last_activity = Instant::now();
        self.cursor_hidden = false;
    }

    pub(super) fn flash(&mut self, icon: Icon, text: impl Into<SharedString>) {
        self.osd = Some(Osd { icon, text: text.into(), at: Instant::now() });
    }

    /// The time under the pointer on the seek bar, for the thumbnail preview.
    /// `None` while scrubbing, when the picture itself follows the pointer.
    pub(crate) fn preview_seconds(&self) -> Option<f64> {
        // The trickplay plate is a hover affordance. While dragging, the
        // picture itself follows on keyframes, so the plate would only add
        // noise (and extra decode work).
        if self.scrub_fraction.is_some() {
            return None;
        }
        let fraction = self.hover_fraction?;
        (self.state.duration > 0.0).then(|| fraction as f64 * self.state.duration)
    }

    fn update_preview_image(&mut self, _window: &mut Window) {
        let (Some(seconds), Some(previews)) = (self.preview_seconds(), self.previews.as_ref()) else {
            return;
        };
        let wanted = preview::bucket(seconds);
        if self.preview_image.as_ref().is_some_and(|(key, _)| *key == wanted) {
            return;
        }
        let frame = previews.request(seconds).or_else(|| previews.nearest(seconds));
        let Some(frame) = frame else { return };
        let key = preview::bucket(frame.seconds);
        if self.preview_image.as_ref().is_some_and(|(current, _)| *current == key) {
            return;
        }
        let Some(buffer) = RgbaImage::from_raw(frame.width, frame.height, frame.bgra.clone()) else {
            return;
        };
        // RenderImage expects BGRA, which is what the preview core produces.
        let image = Arc::new(RenderImage::new(vec![Frame::new(buffer)]));
        self.retire_preview();
        self.preview_image = Some((key, image));
    }

    pub(super) fn retire_preview(&mut self) {
        if let Some((_, image)) = self.preview_image.take() {
            self.retired_images.push(image);
        }
    }
}

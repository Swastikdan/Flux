//! The UI timer: pulling playback state, auto-hiding chrome, autoplay, and
//! resolving seek-bar preview frames.

use std::sync::Arc;
use std::time::{Duration, Instant};

use gpui_kit::{Context, RenderImage, SharedString, Window};
use image::{Frame, RgbaImage};

use crate::mpv::{self};
use crate::preview;
use crate::ui::icon::Icon;

use super::{
    near_episode_end, Menu, Osd, PlayerView, AUTOPLAY_COUNTDOWN, BACKGROUND_TICK, HIDE_AFTER,
};

pub(crate) fn should_record_watch_segment(
    wall_elapsed: f64,
    played_delta: f64,
    speed: f64,
) -> bool {
    wall_elapsed >= 4.0
        && played_delta >= 3.0
        && played_delta <= wall_elapsed * speed.max(1.0) + 3.0
}

/// Subset of [`mpv::PlaybackState`] that can visibly change the player chrome.
#[derive(Clone, PartialEq, Eq)]
pub(crate) struct VisiblePlayback {
    loaded: bool,
    paused: bool,
    buffering: bool,
    ended: bool,
    position_sec: u64,
    duration_sec: u64,
    progress_px: i32,
    buffered_px: i32,
    volume_q: i64,
    muted: bool,
    speed_q: i64,
    audio_id: Option<i64>,
    subtitle_id: Option<i64>,
    sub_delay_q: i64,
    sub_pos_q: i64,
    title: Option<String>,
    tracks_ptr: usize,
    chapters_ptr: usize,
    chapter_index: Option<usize>,
    error: Option<String>,
}

impl PlayerView {
    pub(crate) fn visible_playback(&self) -> VisiblePlayback {
        let state = &self.state;
        let duration = state.duration.max(0.0);
        let bar_width = f32::from(self.seek_bounds.get().size.width).max(320.0);
        let px_of = |seconds: f64| {
            if duration > 0.0 {
                ((seconds / duration).clamp(0.0, 1.0) as f32 * bar_width).round() as i32
            } else {
                0
            }
        };
        VisiblePlayback {
            loaded: state.loaded,
            paused: state.paused,
            buffering: state.buffering,
            ended: state.ended,
            position_sec: if state.position.is_finite() {
                state.position.max(0.0).floor() as u64
            } else {
                0
            },
            duration_sec: if duration.is_finite() {
                duration.floor() as u64
            } else {
                0
            },
            progress_px: px_of(state.position),
            buffered_px: px_of(state.buffered),
            volume_q: state.volume.round() as i64,
            muted: state.muted,
            speed_q: (state.speed * 100.0).round() as i64,
            audio_id: state.audio_id,
            subtitle_id: state.subtitle_id,
            sub_delay_q: (state.subtitle_delay * 10.0).round() as i64,
            sub_pos_q: state.subtitle_position.round() as i64,
            title: state.title.clone(),
            tracks_ptr: Arc::as_ptr(&state.tracks) as *const () as usize,
            chapters_ptr: Arc::as_ptr(&state.chapters) as *const () as usize,
            chapter_index: state
                .chapters
                .iter()
                .rposition(|c| c.time <= state.position + 0.25),
            error: state.error.clone(),
        }
    }

    /// Called periodically: pull playback state, animate the chrome,
    /// resolve preview frames.
    pub fn tick(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let mut overlay_changed = false;
        // The Picture in Picture window was closed or returned to the player.
        if self.video.is_none() && self.libmpv.is_some() && !self.player.pip_active() {
            self.restore_video(window, cx);
        }
        if self.media.is_some() {
            let previous_skip = self.skip_action();
            let state = self.player.snapshot();
            let duration_ready = |state: &mpv::PlaybackState| {
                state.loaded && state.duration.is_finite() && state.duration > 0.
            };
            if !self.standalone_file
                && self.remote_playback.is_none()
                && !duration_ready(&self.state)
                && duration_ready(&state)
            {
                if let Some(path) = self.media.clone() {
                    self.refresh_playback_segments(&path, state.duration);
                }
            }
            let just_ended = state.ended && !self.state.ended;
            overlay_changed = self.state.buffering != state.buffering
                || self.state.ended != state.ended
                || self.state.error != state.error
                || (self.next_episode.is_some()
                    && near_episode_end(&self.state) != near_episode_end(&state));
            self.state = state;
            let remote_behavior = {
                let mut slot = self.remote_skip_behavior.lock();
                if slot
                    .as_ref()
                    .is_some_and(|(p, _, _)| self.media.as_ref() == Some(p))
                {
                    slot.take()
                } else {
                    None
                }
            };
            if let Some((_, series_key, behavior)) = remote_behavior {
                self.skip_series_key = series_key;
                self.skip_behavior = behavior;
                overlay_changed = true;
            }
            if just_ended && self.standalone_file && !self.file_queue.is_empty() {
                self.play_queued_file(window, cx);
                return;
            }
            if !self.standalone_file && self.state.loaded {
                let active = self.active_segment();
                for kind in [
                    crate::catalog::SegmentKind::Intro,
                    crate::catalog::SegmentKind::Recap,
                ] {
                    let idx = kind.index();
                    if active.is_some_and(|(k, _, _)| k == kind) {
                        if self.entered_segments[idx].is_none()
                            && !self.state.paused
                            && !self.state.buffering
                        {
                            self.entered_segments[idx] =
                                Some((Instant::now(), self.state.position));
                        }
                    } else if let Some((entered_at, entered_pos)) =
                        self.entered_segments[idx].take()
                    {
                        if !self.dismissed_skips[idx]
                            && !self.skip_behavior.is_auto_skip(kind)
                            && should_record_watch_segment(
                                entered_at.elapsed().as_secs_f64(),
                                self.state.position - entered_pos,
                                self.state.speed,
                            )
                        {
                            self.record_skip_behavior(
                                kind,
                                flux_media_core::markers::SkipBehaviorAction::Watch,
                            );
                        }
                    }
                }
                if let Some((kind, _, end)) =
                    active.filter(|(k, _, _)| self.skip_behavior.is_auto_skip(*k))
                {
                    let counting = !self.state.paused
                        && !self.state.buffering
                        && !self.state.ended
                        && self.menu.is_none()
                        && self.marker_editor.is_none()
                        && self.scrub_fraction.is_none();
                    let now = Instant::now();
                    let countdown_limit =
                        Duration::from_secs(flux_media_core::markers::AUTO_SKIP_COUNTDOWN_SECONDS);
                    let finished = match &mut self.auto_skip {
                        Some(cd) if cd.kind == kind => {
                            cd.end = end;
                            if counting {
                                cd.elapsed += now.saturating_duration_since(cd.last_tick);
                            }
                            cd.last_tick = now;
                            overlay_changed = true;
                            cd.elapsed >= countdown_limit
                        }
                        slot => {
                            *slot = Some(super::AutoSkipCountdown {
                                kind,
                                end,
                                elapsed: Duration::ZERO,
                                last_tick: now,
                            });
                            overlay_changed = true;
                            false
                        }
                    };
                    if finished {
                        self.run_skip(Some(kind), kind.skip_label(), end, window, cx);
                        overlay_changed = true;
                    }
                } else if self.auto_skip.take().is_some() {
                    overlay_changed = true;
                }
            } else if self.auto_skip.take().is_some() {
                overlay_changed = true;
            }
            overlay_changed |= previous_skip != self.skip_action();
            if self.state.loaded {
                let paused_now = self.state.paused || self.state.ended;
                if just_ended
                    || (paused_now && !self.was_paused)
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
            let _ = self
                .player
                .set("sub-margin-y", if raise { "150" } else { "34" });
        }
        if !visible && !self.cursor_hidden && self.media.is_some() {
            mpv::hide_cursor_until_moved();
            self.cursor_hidden = true;
        }

        if !self.volume_hover && self.volume_hover_until.is_some_and(|t| Instant::now() > t) {
            self.volume_hover_until = None;
            overlay_changed = true;
        }
        // Filesystem events drive refresh. Keep a fallback for missed events and offline roots.
        let scan_progress = {
            let status = self.catalog.status.lock();
            (status.generation, status.scanned, status.running)
        };
        let scan_finished = scan_progress.0 != self.scan_progress.0;
        let scan_changed =
            std::mem::replace(&mut self.scan_progress, scan_progress) != scan_progress;
        if !scan_progress.2 {
            if self.last_auto_scan.elapsed() > Duration::from_secs(15 * 60) {
                self.last_auto_scan = Instant::now();
                self.start_auto_scan();
            } else if let Some(id) = self.library_watches.next_ready(Instant::now()) {
                self.catalog.scan(Some(id), true);
            }
        }
        // A scan can add titles that parked sync records were waiting for.
        if scan_finished {
            self.pebbly.sync_now();
        }
        let pebbly_version = self.pebbly.version();
        if pebbly_version != self.pebbly_seen {
            self.pebbly_seen = pebbly_version;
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
        let segments = self
            .segments
            .lock()
            .as_ref()
            .map(|(_, segments)| *segments)
            .unwrap_or_default();
        overlay_changed |= std::mem::replace(&mut self.observed_segments, segments) != segments;
        let mut autoplay_tick = false;
        if self.media.is_some()
            && self.state.ended
            && self.next_episode.is_some()
            && self.autoplay_enabled
            && !self.autoplay_fired
            && !self.autoplay_cancelled
        {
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
        // Input handlers redraw directly. The timer only redraws when controls
        // are visible and their displayed values changed, or when background work
        // changed the UI.
        let visible_changed = if self.media.is_some() && visible {
            let current = self.visible_playback();
            let changed = self.last_visible_playback.as_ref() != Some(&current);
            self.last_visible_playback = Some(current);
            changed
        } else {
            self.last_visible_playback = None;
            false
        };
        let playback_changed = self.media.is_some() && (visibility_changed || visible_changed);
        if playback_changed
            || overlay_changed
            || scan_changed
            || hero_changed
            || meta_changed
            || token_changed
            || matches_loaded
            || autoplay_tick
        {
            cx.notify();
        }
    }

    /// Rescans auto-refresh libraries that have folders.
    pub(crate) fn start_auto_scan(&self) {
        if self
            .libraries
            .iter()
            .any(|library| library.auto_refresh && !library.roots.is_empty())
        {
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
    pub(crate) fn tick_interval(&self, window: &Window) -> Duration {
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
            || self.auto_skip.is_some()
            || self.dragging_volume
            || self.volume_hover
            || self.sub_was_busy
            || self.state.buffering;
        if animating {
            return Duration::from_millis(33);
        }
        let base = Duration::from_millis(250);
        if playing && self.controls_wanted() {
            let remaining = HIDE_AFTER.saturating_sub(self.last_activity.elapsed());
            if remaining > Duration::ZERO && remaining < base {
                return remaining.max(Duration::from_millis(16));
            }
        }
        base
    }

    pub(super) fn poke(&mut self) {
        self.last_activity = Instant::now();
        self.cursor_hidden = false;
    }

    pub(super) fn flash(&mut self, icon: Icon, text: impl Into<SharedString>) {
        self.osd = Some(Osd {
            icon,
            text: text.into(),
            at: Instant::now(),
        });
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
        let (Some(seconds), Some(previews)) = (self.preview_seconds(), self.previews.as_ref())
        else {
            return;
        };
        let wanted = preview::bucket(seconds);
        if self
            .preview_image
            .as_ref()
            .is_some_and(|(key, _)| *key == wanted)
        {
            return;
        }
        let frame = previews
            .request(seconds)
            .or_else(|| previews.nearest(seconds));
        let Some(frame) = frame else { return };
        let key = preview::bucket(frame.seconds);
        if self
            .preview_image
            .as_ref()
            .is_some_and(|(current, _)| *current == key)
        {
            return;
        }
        let Some(buffer) = RgbaImage::from_raw(frame.width, frame.height, frame.bgra.clone())
        else {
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

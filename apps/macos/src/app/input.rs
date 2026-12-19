//! Keyboard, pointer, scrubbing and drag-and-drop input for the player.

use std::time::{Duration, Instant};

use gpui_kit::{
    point, px, size, Bounds, Context, ExternalPaths, KeyDownEvent, KeyUpEvent, MouseMoveEvent,
    MouseUpEvent, Pixels, Point, Window,
};

use crate::mpv::TrackKind;
use crate::preview;
use crate::ui::icon::Icon;

use super::{format_time, HeldSeek, PlayerView, SUBTITLE_EXTENSIONS};

impl PlayerView {
    pub(super) fn on_key_down(
        &mut self,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let keystroke = &event.keystroke;
        let modifiers = keystroke.modifiers;
        if modifiers.platform || modifiers.control || modifiers.alt {
            return;
        }
        self.poke();
        let key = keystroke.key.as_str();
        if self.marker_editor.is_some() {
            if key == "escape" {
                self.marker_editor = None;
                window.focus(&self.focus, cx);
                cx.notify();
            }
            return;
        }
        if self.media.is_none() {
            if key == "escape" {
                self.open_select = None;
                self.add_library_open = false;
                self.collection_picker = false;
                self.collection_target = None;
                self.watch_target = None;
                self.rating_target = None;
                self.episode_menu = None;
                cx.notify();
            }
            if !self.add_library_open
                && self.watch_target.is_none()
                && self.rating_target.is_none()
                && (key == "enter" || key == "space")
            {
                self.prompt_open(window, cx);
            }
            return;
        }

        // Arrow/J/L seeking: 10 s per tap; holding accelerates exactly like
        // the web player (1, 2, 4, 8 s steps, then 30 s for local files).
        let seek = match key {
            "right" | "l" => Some(('r', 1.0)),
            "left" | "j" => Some(('l', -1.0)),
            _ => None,
        };
        if let Some((id, direction)) = seek {
            match self.held_seek {
                Some(held) if event.is_held && held.key == id => {
                    let elapsed = held.started.elapsed().as_millis();
                    let step = match elapsed {
                        0..350 => 1.0,
                        350..800 => 2.0,
                        800..1400 => 4.0,
                        1400..2200 => 8.0,
                        _ => 30.0,
                    };
                    self.seek_by(direction * step);
                }
                _ => {
                    self.held_seek = Some(HeldSeek {
                        key: id,
                        started: Instant::now(),
                    });
                    self.seek_by(direction * 10.0);
                }
            }
            cx.stop_propagation();
            cx.notify();
            return;
        }

        if event.is_held && !matches!(key, "up" | "down" | "." | ",") {
            return;
        }
        match key {
            "space" | "k" => self.toggle_pause(),
            "up" => self.change_volume(5.0),
            "down" => self.change_volume(-5.0),
            "m" => self.toggle_mute(),
            "f" => window.toggle_fullscreen(),
            "p" => self.toggle_pip(window, cx),
            "c" => self.toggle_subtitles(),
            "a" => self.cycle(TrackKind::Audio),
            "s" => self.cycle(TrackKind::Subtitle),
            "[" => self.set_speed(self.state.speed - 0.25),
            "]" => self.set_speed(self.state.speed + 0.25),
            "backspace" | "=" => self.set_speed(1.0),
            "z" => self.nudge_subtitle_delay(-0.1),
            "x" => self.nudge_subtitle_delay(0.1),
            "," if self.state.paused => {
                let _ = self.player.command(&["frame-back-step"]);
            }
            "." if self.state.paused => {
                let _ = self.player.command(&["frame-step"]);
            }
            "home" => {
                let _ = self.player.seek_to(0.0);
            }
            "end" if self.state.duration > 0.0 => {
                let _ = self.player.seek_to((self.state.duration - 1.0).max(0.0));
            }
            "escape" => {
                if self.menu.take().is_none() {
                    if window.is_fullscreen() {
                        window.toggle_fullscreen();
                    } else if self.standalone_file {
                        self.close_media(window, cx);
                    }
                }
            }
            digit if digit.len() == 1 && digit.as_bytes()[0].is_ascii_digit() => {
                let fraction = (digit.as_bytes()[0] - b'0') as f64 / 10.0;
                if self.state.duration > 0.0 {
                    let _ = self.player.seek_to(self.state.duration * fraction);
                    self.flash(Icon::Forward, format_time(self.state.duration * fraction));
                }
            }
            _ => return,
        }
        cx.stop_propagation();
        cx.notify();
    }

    pub(super) fn on_key_up(&mut self, event: &KeyUpEvent, _: &mut Window, _: &mut Context<Self>) {
        let id = match event.keystroke.key.as_str() {
            "right" | "l" => 'r',
            "left" | "j" => 'l',
            _ => return,
        };
        if self.held_seek.is_some_and(|held| held.key == id) {
            self.held_seek = None;
        }
    }

    pub(super) fn fraction_at(bounds: Bounds<Pixels>, position: Point<Pixels>) -> f32 {
        let width = f32::from(bounds.size.width);
        if width <= 0.0 {
            return 0.0;
        }
        ((f32::from(position.x) - f32::from(bounds.origin.x)) / width).clamp(0.0, 1.0)
    }

    pub(super) fn on_mouse_move(
        &mut self,
        event: &MouseMoveEvent,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.media.is_none() {
            return;
        }
        self.poke();
        let seek = self.seek_bounds.get();
        if self.scrub_fraction.is_some() {
            self.update_scrub(Self::fraction_at(seek, event.position));
        }
        // A generous vertical hit area keeps the preview up while the
        // pointer drifts just off the thin line.
        let hit = Bounds {
            origin: point(seek.origin.x, seek.origin.y - px(6.)),
            size: size(seek.size.width, seek.size.height + px(12.)),
        };
        self.hover_fraction = (hit.contains(&event.position) || self.scrub_fraction.is_some())
            .then(|| Self::fraction_at(seek, event.position));
        cx.notify();
    }

    pub fn begin_scrub(&mut self, fraction: f32) {
        self.scrub_fraction = Some(fraction);
        self.hover_fraction = Some(fraction);
        // Pause for the drag: a stationary, keyframe-seeked picture follows
        // the pointer without audio chatter or decoding every frame in
        // between. `end_scrub` restores playback. Read `pause` from mpv
        // rather than the last snapshot so a just-started playback still
        // resumes when the drag ends.
        let paused = self
            .player
            .get("pause")
            .map_or(self.state.paused, |value| value == "yes");
        self.scrub_resume = !paused && !self.state.ended;
        if self.scrub_resume {
            let _ = self.player.set_paused(true);
        }
        self.scrub_seek = None;
        self.update_scrub(fraction);
    }

    /// Moves the scrub position and seeks the picture to the nearest
    /// keyframe so the video follows the pointer immediately. Exact seeks
    /// wait for release; decoding to the exact frame during every drag event
    /// is what makes scrubbing feel slow on long-GOP files.
    pub(crate) fn update_scrub(&mut self, fraction: f32) {
        self.scrub_fraction = Some(fraction);
        self.hover_fraction = Some(fraction);
        if self.state.duration <= 0.0 {
            return;
        }
        let target = fraction as f64 * self.state.duration;
        // The plate is hidden during the drag, so a hover frame from the
        // previous position would appear stale on release. Drop it once the
        // drag leaves its 2 s bucket; the release position is requested anew.
        if self
            .preview_image
            .as_ref()
            .is_some_and(|(key, _)| *key != preview::bucket(target))
        {
            self.retire_preview();
        }
        let now = Instant::now();
        let due = self.scrub_seek.is_none_or(|(sent, last)| {
            now.duration_since(sent) >= Duration::from_millis(100) && (target - last).abs() >= 0.5
        });
        if due {
            let _ = self.player.seek_to_keyframes(target);
            self.scrub_seek = Some((now, target));
        }
    }

    pub fn end_scrub(&mut self) {
        if let Some(fraction) = self.scrub_fraction.take() {
            self.scrub_seek = None;
            if self.state.duration > 0.0 {
                let target = fraction as f64 * self.state.duration;
                let _ = self.player.seek_to(target);
                self.state.position = target;
            }
            if std::mem::take(&mut self.scrub_resume) {
                let _ = self.player.set_paused(false);
            }
        }
    }

    pub(super) fn on_mouse_up(&mut self, _: &MouseUpEvent, _: &mut Window, cx: &mut Context<Self>) {
        self.end_scrub();
        self.dragging_volume = false;
        cx.notify();
    }

    pub(super) fn set_volume_from(&mut self, position: Point<Pixels>) {
        let bounds = self.volume_bounds.get();
        let height = f32::from(bounds.size.height).max(1.0);
        let fraction =
            (1.0 - (f32::from(position.y) - f32::from(bounds.origin.y)) / height).clamp(0.0, 1.0);
        let volume = (fraction * 100.0).round() as f64;
        let _ = self.player.set_volume(volume);
        if self.state.muted && volume > 0.0 {
            let _ = self.player.set_muted(false);
        }
        self.state.volume = volume;
    }

    pub(super) fn on_drop_paths(
        &mut self,
        paths: &ExternalPaths,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let mut files = Vec::new();
        for path in paths.paths() {
            let is_subtitle = path
                .extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| {
                    SUBTITLE_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str())
                });
            if !is_subtitle {
                files.push(path.clone());
            }
        }
        if files.is_empty() && self.media.is_some() {
            for path in paths.paths() {
                self.add_subtitle(path, cx);
            }
        } else {
            self.open_files(files, window, cx);
        }
    }
}

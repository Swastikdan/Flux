//! Player commands shared by keys, buttons and menus: pause, seek, volume,
//! tracks, speed and subtitle adjustments.

use std::time::Duration;

use crate::mpv::TrackKind;
use crate::ui::icon::Icon;

use super::{signed_seconds, trim_number, volume_icon, Menu, PlayerView, SUB_SIZES};

impl PlayerView {
    pub(super) fn toggle_pause(&mut self) {
        if let Ok(paused) = self.player.toggle_pause() {
            self.flash(if paused { Icon::Pause } else { Icon::Play }, "");
        }
    }

    pub(super) fn seek_by(&mut self, delta: f64) {
        let _ = self.player.seek_by(delta);
        let icon = if delta < 0.0 {
            Icon::Back
        } else {
            Icon::Forward
        };
        self.flash(
            icon,
            format!(
                "{}{}s",
                if delta < 0.0 { "−" } else { "+" },
                delta.abs().round()
            ),
        );
    }

    pub(super) fn change_volume(&mut self, delta: f64) {
        let volume = (self.state.volume + delta).clamp(0.0, 100.0);
        let _ = self.player.set_volume(volume);
        if self.state.muted {
            let _ = self.player.set_muted(false);
        }
        self.flash(volume_icon(volume, false), format!("{volume:.0}%"));
    }

    pub(super) fn toggle_mute(&mut self) {
        let muted = !self.state.muted;
        let _ = self.player.set_muted(muted);
        self.flash(
            volume_icon(self.state.volume, muted),
            if muted { "Muted" } else { "Unmuted" },
        );
    }

    pub(super) fn toggle_subtitles(&mut self) {
        if self.state.subtitle_id.is_some() {
            let _ = self.player.select_subtitle(None);
            self.flash(Icon::Subtitles, "Subtitles off");
            return;
        }
        let subtitles: Vec<_> = self.state.tracks_of(TrackKind::Subtitle).cloned().collect();
        let choice = self
            .last_subtitle
            .and_then(|id| subtitles.iter().find(|track| track.id == id))
            .or_else(|| subtitles.first());
        match choice {
            Some(track) => {
                let _ = self.player.select_subtitle(Some(track.id));
                self.flash(Icon::SubtitlesOn, track.label());
            }
            None => self.flash(Icon::Subtitles, "No subtitles"),
        }
    }

    pub(super) fn cycle(&mut self, kind: TrackKind) {
        let tracks: Vec<_> = self.state.tracks_of(kind).cloned().collect();
        if tracks.is_empty() {
            return;
        }
        let current = if kind == TrackKind::Audio {
            self.state.audio_id
        } else {
            self.state.subtitle_id
        };
        let index = current.and_then(|id| tracks.iter().position(|t| t.id == id));
        let next = match (kind, index) {
            (TrackKind::Subtitle, Some(i)) if i + 1 == tracks.len() => None,
            (_, Some(i)) => Some(&tracks[(i + 1) % tracks.len()]),
            (_, None) => tracks.first(),
        };
        match (kind, next) {
            (TrackKind::Audio, Some(track)) => {
                let _ = self.player.select_audio(track.id);
                self.flash(Icon::Audio, track.label());
            }
            (_, Some(track)) => {
                let _ = self.player.select_subtitle(Some(track.id));
                self.flash(Icon::SubtitlesOn, track.label());
            }
            (_, None) => {
                let _ = self.player.select_subtitle(None);
                self.flash(Icon::Subtitles, "Subtitles off");
            }
        }
    }

    pub(super) fn set_speed(&mut self, speed: f64) {
        let speed = speed.clamp(0.25, 4.0);
        let _ = self.player.set_speed(speed);
        self.flash(Icon::Speed, format!("{}×", trim_number(speed)));
    }

    pub(super) fn nudge_subtitle_delay(&mut self, delta: f64) {
        let delay = ((self.state.subtitle_delay + delta) * 10.0).round() / 10.0;
        let _ = self.player.set_subtitle_delay(delay);
        self.flash(
            Icon::Subtitles,
            format!("Subtitle delay {}", signed_seconds(delay)),
        );
    }

    pub(super) fn nudge_subtitle_position(&mut self, delta: f64) {
        let position = (self.state.subtitle_position + delta).clamp(50.0, 100.0);
        let _ = self.player.set_subtitle_position(position);
        self.flash(Icon::Subtitles, format!("Subtitle position {position:.0}%"));
    }

    pub(super) fn sub_style_index(&self, key: &str, default: usize) -> usize {
        self.catalog
            .setting(key)
            .and_then(|v| v.parse().ok())
            .unwrap_or(default)
    }

    /// Pushes the saved subtitle size to mpv.
    pub fn apply_subtitle_style(&self) {
        let scale = SUB_SIZES
            .get(self.sub_style_index("sub_size", 2))
            .map(|s| s.0)
            .unwrap_or(1.0);
        let _ = self.player.set("sub-scale", &scale.to_string());
    }

    /// Self-test hook: open a player menu as its trigger would.
    pub fn toggle_menu_for_test(&mut self, menu: Menu) {
        self.toggle_menu(menu);
    }

    pub(super) fn menu_just_dismissed(&self) -> Option<Menu> {
        self.menu_dismissed
            .filter(|(_, at)| at.elapsed() < Duration::from_millis(400))
            .map(|(menu, _)| menu)
    }

    pub(super) fn toggle_menu(&mut self, menu: Menu) {
        let reopening = self
            .menu_just_dismissed()
            .is_some_and(|closed| closed == menu || (menu == Menu::More && closed != Menu::Speed));
        self.menu = if self.menu == Some(menu) || reopening {
            None
        } else {
            Some(menu)
        };
        self.poke();
    }
}

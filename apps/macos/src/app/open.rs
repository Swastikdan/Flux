//! Opening media: local files (with resume points and previews) and
//! authenticated Flux Server streams.

use std::path::{Path, PathBuf};
use std::time::Instant;

use gpui_kit::{prelude::*, Context, Window};

use crate::media::{self};
use crate::mpv::{self, PlaybackState};
use crate::preview::PreviewService;
use crate::ui::icon::Icon;

use super::{format_time, PlayerView};

impl PlayerView {
    /// Opens a local file: playback and the independent preview core.
    pub fn open(&mut self, path: &Path, window: &mut Window, cx: &mut Context<Self>) {
        self.open_at(path, None, window, cx);
    }

    /// Finder, Open and drops replace the temporary queue in selection order.
    pub fn open_files(
        &mut self,
        mut paths: Vec<PathBuf>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if paths.len() > 1 {
            paths.retain(|path| media::is_video(path));
        }
        if paths.is_empty() {
            return;
        }
        self.file_queue = paths.into();
        self.play_queued_file(window, cx);
    }

    pub(super) fn play_queued_file(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(path) = self.file_queue.pop_front() {
            self.open_local(&path, Some(0.0), true, window, cx);
        }
    }

    /// Starts an authenticated Flux Server stream without a local file.
    fn open_remote(
        &mut self,
        remote: crate::catalog::ServerRef,
        start: Option<f64>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.open_generation = self.open_generation.wrapping_add(1);
        let generation = self.open_generation;
        let Some(file_id) = remote.file_id else {
            self.state.error = Some("This server title has no playable file.".into());
            cx.notify();
            return;
        };
        let Some(client) = self.server.client.clone() else {
            self.state.error = Some("Connect to Flux Server first.".into());
            cx.notify();
            return;
        };
        if self.media.is_none() {
            self.fullscreen_before_play = window.is_fullscreen();
        }
        self.save_progress();
        self.open_select = None;
        self.episode_menu = None;
        self.collection_picker = false;
        self.collection_target = None;
        self.watch_target = None;
        self.rating_target = None;
        if self.libmpv.is_none() {
            let libmpv = match mpv::find_libmpv() {
                Ok(libmpv) => libmpv,
                Err(error) => {
                    self.state.error = Some(error.to_string());
                    cx.notify();
                    return;
                }
            };
            let view = match self.player.initialize(&libmpv) {
                Ok(view) => view,
                Err(error) => {
                    self.state.error = Some(error.to_string());
                    cx.notify();
                    return;
                }
            };
            self.video = match unsafe { gpui_kit::NativeView::new(view, window, cx) } {
                Ok(view) => Some(view),
                Err(error) => {
                    self.state.error = Some(error.to_string());
                    cx.notify();
                    return;
                }
            };
            self.libmpv = Some(libmpv);
        }
        let path = crate::server_ui::file_path(&remote.server_id, file_id);
        self.media = Some(path.clone());
        self.remote_playback = None;
        self.previews = None;
        self.state = PlaybackState::default();
        self.state.buffering = true;
        self.state.error = None;
        self.poke();
        cx.notify();
        let expected_path = path.clone();
        let work =
            cx.background_spawn(async move { client.play(file_id).map(|play| (client, play)) });
        cx.spawn_in(window, async move |view, cx| {
            let result = work.await;
            view.update_in(cx, |this, window, cx| {
                if this.open_generation != generation
                    || this.media.as_ref() != Some(&expected_path)
                    || !this.state.buffering
                    || this.remote_playback.is_some()
                {
                    return;
                }
                match result {
                    Ok((client, play)) => {
                        this.start_remote_playback(client, play, path, start, window, cx)
                    }
                    Err(error) => {
                        this.state.buffering = false;
                        this.state.error = Some(error.message);
                        cx.notify();
                    }
                }
            })
            .ok();
        })
        .detach();
    }

    fn start_remote_playback(
        &mut self,
        client: crate::server_client::ServerClient,
        play: crate::server_client::ServerPlay,
        path: PathBuf,
        start: Option<f64>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let url = client.stream_url(play.file_id);
        let headers = client.stream_headers();
        let ca_file = match client.session.trusted_certificate() {
            Some(certificate) => match crate::server_trust::ca_file(&certificate) {
                Ok(path) => Some(path),
                Err(error) => {
                    self.state.buffering = false;
                    self.state.error = Some(format!(
                        "Could not prepare the trusted server certificate: {error}"
                    ));
                    cx.notify();
                    return;
                }
            },
            None => None,
        };
        let pref = |key: &str| self.catalog.setting(key).filter(|value| !value.is_empty());
        let _ = self.player.set(
            "alang",
            &pref("audio_lang").unwrap_or_else(|| "auto".into()),
        );
        let _ = self.player.set(
            "slang",
            &pref("subtitle_lang").unwrap_or_else(|| "auto".into()),
        );
        self.apply_subtitle_style();
        let _ = self.player.set(
            "sid",
            if pref("subtitles_on").as_deref() == Some("no") {
                "no"
            } else {
                "auto"
            },
        );
        let resume = start
            .or_else(|| {
                play.watch
                    .as_ref()
                    .filter(|watch| !watch.played && watch.position >= 30.0)
                    .map(|watch| (watch.position - 3.0).max(0.0))
            })
            .unwrap_or(0.0);
        match self
            .player
            .load_url(&url, &headers, ca_file.as_deref(), resume)
        {
            Ok(()) => {
                let title = play.title.clone().unwrap_or_else(|| "Flux".into());
                window.set_window_title(&title);
                let year = self
                    .server_items
                    .iter()
                    .find(|item| item.path == path)
                    .and_then(|item| item.year);
                let kind = match (play.season_number, play.episode_number) {
                    (Some(season), Some(episode)) => media::Kind::Episode {
                        season,
                        episode,
                        episode_title: play.subtitle.clone(),
                    },
                    _ => media::Kind::Movie { year },
                };
                self.identity = Some(media::Identity { title, kind });
                let server_id = client.session.server_id.clone();
                self.standalone_file = false;
                self.file_queue.clear();
                self.next_episode = play
                    .next
                    .as_ref()
                    .map(|next| crate::server_ui::file_path(&server_id, next.file_id))
                    .or_else(|| {
                        play.next_file_id
                            .map(|id| crate::server_ui::file_path(&server_id, id))
                    });
                self.remote_playback = Some(crate::server_ui::RemotePlayback {
                    client: client.clone(),
                    item_id: play.item_id.unwrap_or_default(),
                    file_id: play.file_id,
                });
                self.autoplay_at = None;
                self.autoplay_cancelled = false;
                self.autoplay_fired = false;
                self.autoplay_enabled = self.setting_on("autoplay");
                self.sub_search = Default::default();
                self.sub_was_busy = false;
                self.was_paused = true;
                self.last_saved = Instant::now();
                self.last_saved_progress = None;
                self.state = self.player.snapshot();
                self.marker_editor = None;
                self.chapter_markers =
                    self.catalog.setting("chapter_markers").as_deref() != Some("off");
                self.segments = Default::default();
                self.manual_segments = Default::default();
                self.skip_series_key = None;
                self.skip_behavior = Default::default();
                *self.remote_skip_behavior.lock() = None;
                self.auto_skip = None;
                self.dismissed_skips = [false; 3];
                self.entered_segments = [None; 2];
                let slot = self.segments.clone();
                let behavior_slot = self.remote_skip_behavior.clone();
                let file_id = play.file_id;
                let segment_path = path.clone();
                std::thread::spawn(move || {
                    if let Ok(skips) = client.skips(file_id) {
                        *slot.lock() = Some((
                            segment_path.clone(),
                            crate::server_ui::skip_segments(&skips),
                        ));
                        *behavior_slot.lock() = Some((
                            segment_path,
                            skips.series_key.clone(),
                            crate::server_ui::skip_behavior(&skips),
                        ));
                    }
                });
                self.media = Some(path);
                self.retire_preview();
                self.menu = None;
                self.last_subtitle = None;
                self.poke();
                if resume > 0.0 {
                    self.flash(Icon::Play, format!("Resuming from {}", format_time(resume)));
                }
            }
            Err(error) => {
                self.state.buffering = false;
                self.state.error = Some(error.to_string());
            }
        }
        cx.notify();
    }

    /// Opens at `start` seconds, or at the saved resume point when `None`.
    pub fn open_at(
        &mut self,
        path: &Path,
        start: Option<f64>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if let Some(remote) = crate::server_ui::parse_server_path(path) {
            self.open_remote(remote, start, window, cx);
            return;
        }
        self.open_local(path, start, false, window, cx);
    }

    fn open_local(
        &mut self,
        path: &Path,
        start: Option<f64>,
        standalone: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.open_generation = self.open_generation.wrapping_add(1);
        if self.media.is_none() {
            self.fullscreen_before_play = window.is_fullscreen();
        }
        self.save_progress();
        self.open_select = None;
        self.episode_menu = None;
        self.collection_picker = false;
        self.collection_target = None;
        self.watch_target = None;
        self.rating_target = None;
        let resolved = match mpv::local_media_path(path).and_then(|path| {
            if self.libmpv.is_none() {
                let libmpv = mpv::find_libmpv()?;
                let view = self.player.initialize(&libmpv)?;
                // SAFETY: a fresh NSView outside any hierarchy, kept alive by the player.
                self.video = Some(unsafe { gpui_kit::NativeView::new(view, window, cx) }?);
                self.libmpv = Some(libmpv);
            }
            Ok(path)
        }) {
            Ok(path) => path,
            Err(error) => {
                self.state.error = Some(error.to_string());
                cx.notify();
                return;
            }
        };
        // Resume where this file was left, unless it was finished.
        let start = start.unwrap_or_else(|| {
            self.catalog
                .progress(&resolved)
                .filter(|p| p.resumable())
                .map(|p| (p.position - 3.0).max(0.0))
                .unwrap_or(0.0)
        });
        // Playback preferences from Settings.
        let pref = |key: &str| self.catalog.setting(key).filter(|v| !v.is_empty());
        let _ = self.player.set(
            "alang",
            &pref("audio_lang").unwrap_or_else(|| "auto".into()),
        );
        let _ = self.player.set(
            "slang",
            &pref("subtitle_lang").unwrap_or_else(|| "auto".into()),
        );
        self.apply_subtitle_style();
        let _ = self.player.set(
            "sid",
            if pref("subtitles_on").as_deref() == Some("no") {
                "no"
            } else {
                "auto"
            },
        );
        match self.player.load(&resolved, start) {
            Ok(()) => {
                let episode = self
                    .items
                    .iter()
                    .find(|item| {
                        !standalone && !item.missing && (item.path == path || item.path == resolved)
                    })
                    .and_then(|item| Some((item, item.season?, item.episode?)));
                let identity = episode.map_or_else(
                    || media::identify(&resolved),
                    |(item, season, episode)| media::Identity {
                        title: item.title.clone(),
                        kind: media::Kind::Episode {
                            season,
                            episode,
                            episode_title: item.episode_title.clone(),
                        },
                    },
                );
                self.next_episode = if standalone {
                    None
                } else if let Some((item, ..)) = episode {
                    self.catalog_next(&item.path)
                } else {
                    media::next_episode(&resolved)
                };
                let path = resolved;
                window.set_window_title(&identity.title);
                self.standalone_file = standalone;
                if !standalone {
                    self.file_queue.clear();
                }
                self.remote_playback = None;
                self.identity = Some(identity);
                self.autoplay_at = None;
                self.autoplay_cancelled = false;
                self.autoplay_fired = false;
                self.autoplay_enabled = !standalone && self.setting_on("autoplay");
                self.sub_search = Default::default();
                self.sub_was_busy = false;
                self.was_paused = true;
                self.last_saved = Instant::now();
                self.last_saved_progress = None;
                self.state = self.player.snapshot();
                self.marker_editor = None;
                self.chapter_markers =
                    self.catalog.setting("chapter_markers").as_deref() != Some("off");
                *self.remote_skip_behavior.lock() = None;
                self.auto_skip = None;
                self.dismissed_skips = [false; 3];
                self.entered_segments = [None; 2];
                if standalone {
                    self.segments = Default::default();
                    self.manual_segments = Default::default();
                    self.skip_series_key = None;
                    self.skip_behavior = Default::default();
                } else {
                    self.load_segments(&path);
                    self.load_local_skip_behavior(&path);
                    if self.state.loaded
                        && self.state.duration.is_finite()
                        && self.state.duration > 0.
                    {
                        self.refresh_playback_segments(&path, self.state.duration);
                    }
                }
                if start > 0.0 {
                    self.flash(Icon::Play, format!("Resuming from {}", format_time(start)));
                }
                self.previews = (!standalone).then(|| {
                    PreviewService::new(self.libmpv.clone().expect("initialized playback"), &path)
                });
                self.media = Some(path);
                self.retire_preview();
                self.menu = None;
                self.last_subtitle = None;
                self.poke();
            }
            Err(error) => self.state.error = Some(error.to_string()),
        }
        cx.notify();
    }
}

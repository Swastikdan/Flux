//! Playback features beyond the transport: skip markers, online subtitles,
//! saving progress, Picture in Picture, closing and next episode, and file
//! prompts.

use std::path::{Path, PathBuf};
use std::time::Instant;

use gpui_kit::{Context, PathPromptOptions, Window};

use crate::catalog::{SegmentKind, TitleKey};
use crate::library_ui::Screen;
use crate::mpv::{self, PlaybackState};
use crate::ui::icon::Icon;

use super::{display_name, PlayerView, SubSearch};

pub(crate) fn chapter_kind(title: &str) -> Option<SegmentKind> {
    let title = title.to_lowercase();
    let has = |words: &[&str]| {
        words.iter().any(|word| {
            title
                .split(|c: char| !c.is_alphanumeric())
                .any(|w| w == *word)
                || title.contains(word) && word.len() > 4
        })
    };
    if has(&["recap", "previously"]) {
        Some(SegmentKind::Recap)
    } else if has(&["intro", "opening", "op"]) {
        Some(SegmentKind::Intro)
    } else if has(&["credits", "credit", "outro", "ending", "closing", "ed"]) {
        Some(SegmentKind::Outro)
    } else {
        None
    }
}

impl PlayerView {
    fn find_catalog_item(&self, path: &Path) -> Option<&crate::catalog::Item> {
        self.items
            .iter()
            .find(|i| !i.missing && i.path == path)
            .or_else(|| {
                self.items.iter().find(|i| {
                    !i.missing && std::fs::canonicalize(&i.path).ok().as_deref() == Some(path)
                })
            })
    }
    /// Whether the on/off setting `key` is on.
    pub fn setting_on(&self, key: &str) -> bool {
        self.catalog.setting(key).as_deref() == Some("on")
    }

    /// Use cached markers immediately while libmpv reads the file duration.
    pub(super) fn load_segments(&mut self, path: &Path) {
        let catalog_path = self
            .find_catalog_item(path)
            .map(|i| i.path.clone())
            .unwrap_or_else(|| path.to_path_buf());
        self.segments = Default::default();
        self.manual_segments = self.catalog.manual_segments(&catalog_path);
        if self.catalog.setting("skip_markers").as_deref() == Some("off") {
            return;
        }
        *self.segments.lock() = Some((
            path.to_path_buf(),
            self.catalog.stored_segments(&catalog_path, None),
        ));
    }

    pub(super) fn load_local_skip_behavior(&mut self, path: &Path) {
        self.skip_series_key = self
            .find_catalog_item(path)
            .map(|item| {
                let is_movie = !self.tv_library_ids().contains(&item.library_id);
                let key = if is_movie {
                    TitleKey::Movie(item.path.clone())
                } else {
                    TitleKey::Show(item.show_key())
                };
                if let Some(meta) = self.metas.get(&key).filter(|m| m.tmdb_id > 0) {
                    if is_movie {
                        format!("tmdb:movie:{}", meta.tmdb_id)
                    } else {
                        format!("tmdb:tv:{}", meta.tmdb_id)
                    }
                } else if is_movie {
                    format!("movie:{}", item.path.display())
                } else {
                    format!("show:{}", item.show_key())
                }
            })
            .or_else(|| {
                self.identity
                    .as_ref()
                    .map(|id| format!("show:{}", id.title.to_lowercase()))
            });
        self.skip_behavior = self
            .skip_series_key
            .as_deref()
            .map(|key| self.catalog.skip_behavior(key))
            .unwrap_or_default();
    }

    pub(super) fn record_skip_behavior(
        &mut self,
        kind: SegmentKind,
        action: flux_media_core::markers::SkipBehaviorAction,
    ) {
        if self.standalone_file || !kind.is_learned() {
            return;
        }
        let next =
            flux_media_core::markers::apply_skip_behavior(self.skip_behavior.get(kind), action);
        self.skip_behavior.set(kind, next);
        if let Some(remote) = &self.remote_playback {
            let client = remote.client.clone();
            let file_id = remote.file_id;
            let kind_str = kind.label().to_string();
            let action_str = match action {
                flux_media_core::markers::SkipBehaviorAction::Skip => "skip",
                flux_media_core::markers::SkipBehaviorAction::Watch => "watch",
            };
            std::thread::spawn(move || {
                let _ = client.report_skip_behavior(file_id, &kind_str, action_str);
            });
        } else if let Some(series_key) = &self.skip_series_key {
            let updated = self.catalog.record_skip_behavior(series_key, kind, action);
            self.skip_behavior.set(kind, updated);
        }
    }

    pub(super) fn refresh_playback_segments(&mut self, path: &Path, duration: f64) {
        if self.catalog.setting("skip_markers").as_deref() == Some("off") {
            return;
        }
        let Some(item) = self.find_catalog_item(path).cloned() else {
            return;
        };
        let is_movie = !self.tv_library_ids().contains(&item.library_id);
        let key = if is_movie {
            TitleKey::Movie(item.path.clone())
        } else {
            TitleKey::Show(item.show_key())
        };
        let Some(meta) = self.metas.get(&key) else {
            return;
        };
        let imdb = meta.imdb_id.clone();
        let tmdb_id = (meta.tmdb_id > 0).then_some(meta.tmdb_id);
        if imdb.is_none() && tmdb_id.is_none() {
            return;
        }
        let catalog_path = item.path.clone();
        let fresh = self
            .catalog
            .skip_lookup(&catalog_path)
            .is_some_and(|(_, expires)| expires > crate::catalog::now());
        let cached = self.catalog.stored_segments(&catalog_path, Some(duration));
        let manual = self.manual_segments;
        let missing = move |segments: crate::catalog::SkipSegments| {
            SegmentKind::ALL.map(|kind| {
                segments.kind(kind).is_none()
                    && !manual
                        .kind(kind)
                        .is_some_and(|window| window.end <= duration)
            })
        };
        if fresh && !missing(cached).contains(&true) {
            return;
        }
        let (catalog, slot, slot_path) = (
            self.catalog.clone(),
            self.segments.clone(),
            path.to_path_buf(),
        );
        std::thread::spawn(move || {
            let tmdb = crate::metadata::Tmdb::new(&catalog);
            let mut segments = cached;
            let mut imdb = imdb;
            if imdb.is_none() && tmdb.has_token() {
                if let Some(id) = tmdb_id {
                    imdb = tmdb
                        .external_imdb_id(if is_movie { "movie" } else { "tv" }, id)
                        .ok()
                        .flatten();
                }
            }
            if !fresh
                && crate::metadata::refresh_marker_file(
                    &catalog,
                    &tmdb,
                    &catalog_path,
                    imdb.as_deref(),
                    tmdb_id,
                    item.season,
                    item.episode,
                    is_movie,
                    Some(duration),
                )
                .is_ok()
            {
                segments = catalog.stored_segments(&catalog_path, Some(duration));
            }
            let publish = |segments| {
                let mut slot = slot.lock();
                if let Some((_, current)) = slot.as_mut().filter(|(active, _)| active == &slot_path)
                {
                    *current = segments;
                }
            };
            publish(segments);
            let mut still_missing = missing(segments);
            if fresh && still_missing.contains(&true) {
                if let Ok(fallback) = crate::metadata::fetch_theintrodb(
                    &tmdb,
                    imdb.as_deref(),
                    tmdb_id,
                    item.season,
                    item.episode,
                    is_movie,
                    Some(duration),
                ) {
                    let mut filled = false;
                    for (kind, needed) in SegmentKind::ALL.into_iter().zip(still_missing) {
                        if needed {
                            if let Some(window) = fallback.kind(kind) {
                                segments.set(kind, Some(window));
                                filled = true;
                            }
                        }
                    }
                    if filled {
                        publish(segments);
                        still_missing = missing(segments);
                    }
                }
            }
            if still_missing.contains(&true) {
                if let Some(imdb_id) = imdb.as_deref() {
                    if let Ok(fallback) = crate::metadata::fetch_skipdb(
                        &tmdb,
                        imdb_id,
                        item.season,
                        item.episode,
                        is_movie,
                        duration,
                    ) {
                        for (kind, needed) in SegmentKind::ALL.into_iter().zip(still_missing) {
                            if needed {
                                segments.set(kind, fallback.kind(kind));
                            }
                        }
                        publish(segments);
                    }
                }
            }
        });
    }

    /// The open file's skip markers with manual edits applied, clamped to
    /// the file's duration.
    pub fn effective_segments(&self) -> crate::catalog::SkipSegments {
        let mut segments = self
            .segments
            .lock()
            .as_ref()
            .map(|(_, segments)| *segments)
            .unwrap_or_default();
        for kind in crate::catalog::SegmentKind::ALL {
            if let Some(manual) = self
                .manual_segments
                .kind(kind)
                .filter(|window| self.state.duration <= 0. || window.end <= self.state.duration)
            {
                segments.set(kind, Some(manual));
            }
            if let Some(mut marker) = segments.kind(kind).filter(|_| self.state.duration > 0.) {
                marker.end = marker.end.min(self.state.duration);
                segments.set(kind, (marker.start < marker.end).then_some(marker));
            }
        }
        segments
    }

    /// Saved markers take precedence over named chapters.
    pub fn active_segment(&self) -> Option<(SegmentKind, &'static str, f64)> {
        if self.standalone_file {
            return None;
        }
        let candidate = self
            .effective_segments()
            .active(self.state.position)
            .map(|(kind, marker)| (kind, marker.end))
            .or_else(|| {
                self.chapter_markers
                    .then(|| self.chapter_skip_detail())
                    .flatten()
            })?;
        if self.dismissed_skips[candidate.0.index()] {
            return None;
        }
        Some((candidate.0, candidate.0.skip_label(), candidate.1))
    }

    pub fn skip_action(&self) -> Option<(&'static str, f64)> {
        self.active_segment().map(|(_, label, end)| (label, end))
    }

    /// Skip intro / skip credits: on credits with a next episode, play it.
    pub(super) fn run_skip(
        &mut self,
        kind: Option<SegmentKind>,
        label: &str,
        end: f64,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.auto_skip = None;
        if let Some(kind) = kind {
            self.dismissed_skips[kind.index()] = true;
            if kind.is_learned() {
                self.entered_segments[kind.index()] = None;
            }
        }
        if label.contains("credits") && self.next_episode.is_some() {
            self.autoplay_fired = true;
            self.play_next(window, cx);
        } else {
            let _ = self.player.seek_to(end);
        }
        if let Some(kind) = kind.filter(|k| k.is_learned()) {
            self.record_skip_behavior(kind, flux_media_core::markers::SkipBehaviorAction::Skip);
        }
        self.poke();
        cx.notify();
    }

    pub(super) fn cancel_auto_skip(&mut self, kind: SegmentKind, cx: &mut Context<Self>) {
        self.auto_skip = None;
        self.dismissed_skips[kind.index()] = true;
        if kind.is_learned() {
            self.entered_segments[kind.index()] = None;
        }
        self.record_skip_behavior(kind, flux_media_core::markers::SkipBehaviorAction::Watch);
        self.poke();
        cx.notify();
    }

    /// Starts an OpenSubtitles search for the open file (needs its IMDb id).
    pub(super) fn start_subtitle_search(&mut self, cx: &mut Context<Self>) {
        let Some(path) = self.media.clone() else {
            return;
        };
        {
            let current = self.sub_search.lock();
            if current.file.as_ref() == Some(&path)
                && (current.loading || !current.results.is_empty())
            {
                return;
            }
        }
        let item = self.items.iter().find(|i| i.path == path).cloned();
        let is_movie = item
            .as_ref()
            .is_none_or(|i| !self.tv_library_ids().contains(&i.library_id));
        let key = item.as_ref().map(|i| {
            if is_movie {
                TitleKey::Movie(i.path.clone())
            } else {
                TitleKey::Show(i.show_key())
            }
        });
        let imdb = key
            .and_then(|k| self.metas.get(&k))
            .and_then(|m| m.imdb_id.clone());
        let mut state = SubSearch {
            file: Some(path.clone()),
            language: self
                .catalog
                .setting("subtitle_lang")
                .filter(|l| !l.is_empty()),
            ..Default::default()
        };
        let Some(imdb) = imdb else {
            state.error =
                Some("Match this title to TMDB first. Open Settings → Fix matches, or connect TMDB in Settings → Metadata & markers.".into());
            *self.sub_search.lock() = state;
            cx.notify();
            return;
        };
        let episode = if is_movie {
            None
        } else {
            item.as_ref().and_then(|i| Some((i.season?, i.episode?)))
        };
        if !is_movie && episode.is_none() {
            state.error =
                Some("Flux needs a season and episode number to search for subtitles. Check the file name and rescan.".into());
            *self.sub_search.lock() = state;
            cx.notify();
            return;
        }
        state.loading = true;
        self.sub_was_busy = true;
        *self.sub_search.lock() = state;
        let slot = self.sub_search.clone();
        std::thread::spawn(move || {
            let result = crate::metadata::search_subtitles(&imdb, episode);
            let mut s = slot.lock();
            if s.file.as_ref() != Some(&path) {
                return;
            }
            s.loading = false;
            match result {
                Ok(results) if results.is_empty() => {
                    s.error = Some("No subtitles found for this title.".into())
                }
                Ok(results) => {
                    // Keep the preferred language only when results exist for it.
                    if s.language.as_ref().is_some_and(|l| {
                        !results.iter().any(|r| mpv::same_language(&r.language, l))
                    }) {
                        s.language = None;
                    }
                    s.results = results;
                }
                Err(e) => s.error = Some(e),
            }
        });
        cx.notify();
    }

    pub(super) fn download_subtitle_result(
        &mut self,
        result: crate::metadata::SubtitleResult,
        cx: &mut Context<Self>,
    ) {
        let Some(video) = self.media.clone() else {
            return;
        };
        let slot = self.sub_search.clone();
        {
            let mut state = slot.lock();
            if state.file.as_ref() != Some(&video) || state.downloading.is_some() {
                return;
            }
            state.downloading = Some(result.id.clone());
        }
        self.sub_was_busy = true;
        std::thread::spawn(move || {
            let outcome = crate::metadata::download_subtitle(&result, &video);
            let mut s = slot.lock();
            if s.file.as_ref() != Some(&video) || s.downloading.as_ref() != Some(&result.id) {
                return;
            }
            s.downloading = None;
            match outcome {
                Ok(path) => s.ready = Some(path),
                Err(e) => s.error = Some(e),
            }
        });
        cx.notify();
    }

    /// Records the current position for the open file.
    pub fn save_progress(&mut self) {
        if self.standalone_file {
            self.last_saved = Instant::now();
            return;
        }
        let Some(path) = self.media.clone() else {
            return;
        };
        if path.to_string_lossy().starts_with("server://") && self.remote_playback.is_none() {
            self.last_saved = Instant::now();
            return;
        }
        let state = self.player.snapshot();
        if state.loaded && state.duration > 0.0 {
            let marker = self.effective_segments().outro;
            let chapter = || {
                self.chapter_markers
                    .then(|| {
                        state
                            .chapters
                            .iter()
                            .find(|chapter| {
                                chapter.time >= state.duration / 2.0
                                    && chapter_kind(&chapter.title) == Some(SegmentKind::Outro)
                            })
                            .map(|chapter| chapter.time)
                    })
                    .flatten()
            };
            let credits_start = marker.map(|window| window.start).or_else(chapter);
            let reached_credits = crate::media::Progress {
                position: state.position,
                duration: state.duration,
                credits_start,
                ..Default::default()
            }
            .reached_credits();
            let played = state.ended || reached_credits || state.position / state.duration >= 0.95;
            // Local progress has no played flag. Save a completed position for
            // embedded credits chapters, which aren't present in the marker cache.
            let position = if state.ended
                || (self.remote_playback.is_none() && marker.is_none() && reached_credits)
            {
                state.duration
            } else {
                state.position
            };
            if self.last_saved_progress != Some((position, played)) {
                if let Some(remote) = &self.remote_playback {
                    if remote.item_id > 0 {
                        let client = remote.client.clone();
                        let item_id = remote.item_id;
                        let duration = state.duration;
                        std::thread::spawn(move || {
                            let _ = client.progress(item_id, position, Some(duration), played);
                        });
                        let now_ts = crate::catalog::now().max(0) as u64;
                        for item in &mut self.server_items {
                            if item.id == item_id {
                                let existing = item.progress.unwrap_or_default();
                                item.progress = Some(crate::media::Progress {
                                    position,
                                    duration,
                                    updated: now_ts,
                                    played: existing.played || played,
                                    credits_start,
                                });
                            }
                        }
                        self.refresh_display_items();
                    }
                } else {
                    self.catalog
                        .record_progress(&path, position, state.duration);
                    self.sync_local_progress_to_server(&path, position, state.duration, played);
                }
                if position >= 30.0 || played {
                    self.notify_pebbly_watch(std::slice::from_ref(&path), played);
                }
                self.notify_pebbly_progress(
                    &path,
                    position,
                    state.duration,
                    played,
                    state.paused || played,
                );
                self.last_saved_progress = Some((position, played));
            }
        }
        self.last_saved = Instant::now();
    }

    /// Marks one local or Flux Server item watched/unwatched and syncs to
    /// the server and Pebbly.
    pub fn set_item_watched(&mut self, path: &Path, watched: bool) {
        let paths = [path.to_path_buf()];
        self.set_items_watched(&paths, watched);
    }

    pub fn set_items_watched(&mut self, paths: &[PathBuf], watched: bool) {
        let mut server_ids = Vec::new();
        let now_ts = crate::catalog::now().max(0) as u64;
        for path in paths {
            let server_item_id = self
                .server_items
                .iter()
                .find(|item| &item.path == path)
                .and_then(|item| {
                    item.source
                        .server()
                        .and_then(|s| s.item_id)
                        .or(Some(item.id))
                });
            if let Some(item_id) = server_item_id {
                server_ids.push(item_id);
                for item in &mut self.server_items {
                    if &item.path == path {
                        if watched {
                            let duration = item
                                .progress
                                .map(|p| p.duration)
                                .filter(|d| *d > 0.0)
                                .unwrap_or(1.0);
                            item.progress = Some(crate::media::Progress {
                                position: duration,
                                duration,
                                updated: now_ts,
                                played: true,
                                ..Default::default()
                            });
                        } else {
                            item.progress = None;
                        }
                    }
                }
            } else {
                self.catalog.set_watched(path, watched);
                if let Some(id) = self.matching_server_item_id(path) {
                    server_ids.push(id);
                }
            }
        }
        if !server_ids.is_empty() {
            if let Some(client) = self.server.client.clone() {
                std::thread::spawn(move || {
                    for id in server_ids {
                        let _ = client.set_watched(id, watched);
                    }
                });
            }
        }
        self.refresh_display_items();
        if watched {
            self.notify_pebbly_watch(paths, true);
        }
        if let Some(first) = paths.first() {
            if !watched {
                self.notify_pebbly_progress_clear(first);
            }
        }
    }

    fn title_key_for_path(&self, path: &Path) -> Option<crate::catalog::TitleKey> {
        let item = self.items.iter().find(|i| i.path == path)?;
        let tv = self.tv_library_ids();
        if tv.contains(&item.library_id) || item.season.is_some() {
            Some(crate::catalog::TitleKey::Show(item.show_key()))
        } else {
            Some(crate::catalog::TitleKey::Movie(item.path.clone()))
        }
    }

    fn notify_pebbly_watch(&self, paths: &[PathBuf], played: bool) {
        if !self.pebbly.is_connected() {
            return;
        }
        let Some(key) = paths.first().and_then(|path| self.title_key_for_path(path)) else {
            return;
        };
        let meta = self.metas.get(&key);
        let done = match &key {
            crate::catalog::TitleKey::Movie(_) => played,
            crate::catalog::TitleKey::Show(show_key) => self
                .shows()
                .into_iter()
                .find(|s| &s.key == show_key)
                .is_some_and(|s| {
                    played
                        && s.episodes()
                            .all(|ep| ep.watched() || paths.contains(&ep.path))
                }),
        };
        self.pebbly.on_watch_state(&key, done, meta);
    }

    fn notify_pebbly_progress(
        &self,
        path: &Path,
        position: f64,
        duration: f64,
        played: bool,
        sync_immediately: bool,
    ) {
        if !self.pebbly.is_connected() {
            return;
        }
        let Some(item) = self.items.iter().find(|i| i.path == path) else {
            return;
        };
        let Some(key) = self.title_key_for_path(path) else {
            return;
        };
        let meta = self.metas.get(&key);
        self.pebbly.on_playback_progress(
            &key,
            item.season.map(i64::from),
            item.episode.map(i64::from),
            position,
            duration,
            played,
            false,
            meta,
            sync_immediately,
        );
    }

    fn notify_pebbly_progress_clear(&self, path: &Path) {
        if !self.pebbly.is_connected() {
            return;
        }
        let Some(key) = self.title_key_for_path(path) else {
            return;
        };
        let meta = self.metas.get(&key);
        self.pebbly
            .on_playback_progress(&key, None, None, 0.0, 0.0, false, true, meta, true);
    }

    fn matching_server_item_id(&self, local_path: &Path) -> Option<i64> {
        let local = self.local_items.iter().find(|i| i.path == local_path)?;
        let local_key = self.title_key_for_path(local_path)?;
        let local_tmdb = self
            .metas
            .get(&local_key)
            .map(|m| m.tmdb_id)
            .filter(|id| *id > 0);
        for candidate in &self.server_items {
            if local.season != candidate.season || local.episode != candidate.episode {
                continue;
            }
            if let Some(tmdb_id) = local_tmdb {
                let candidate_key = if candidate.season.is_some() {
                    crate::catalog::TitleKey::Show(candidate.show_key())
                } else {
                    crate::catalog::TitleKey::Movie(candidate.path.clone())
                };
                if self
                    .metas
                    .get(&candidate_key)
                    .is_some_and(|m| m.tmdb_id == tmdb_id)
                {
                    return candidate
                        .source
                        .server()
                        .and_then(|s| s.item_id)
                        .or(Some(candidate.id));
                }
            }
            if candidate.title.eq_ignore_ascii_case(&local.title) {
                return candidate
                    .source
                    .server()
                    .and_then(|s| s.item_id)
                    .or(Some(candidate.id));
            }
        }
        None
    }

    fn sync_local_progress_to_server(
        &mut self,
        local_path: &Path,
        position: f64,
        duration: f64,
        played: bool,
    ) {
        let Some(item_id) = self.matching_server_item_id(local_path) else {
            return;
        };
        let Some(client) = self.server.client.clone() else {
            return;
        };
        let now_ts = crate::catalog::now().max(0) as u64;
        for item in &mut self.server_items {
            if item.id == item_id {
                item.progress = Some(crate::media::Progress {
                    position,
                    duration,
                    updated: now_ts,
                    played,
                    ..Default::default()
                });
            }
        }
        self.refresh_display_items();
        std::thread::spawn(move || {
            let _ = client.progress(item_id, position, Some(duration), played);
        });
    }

    /// Moves the video into a floating Picture in Picture window, or back.
    /// The same libmpv core keeps playing throughout.
    pub fn toggle_pip(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.video.is_none() {
            self.restore_video(window, cx);
        } else if self.media.is_some() {
            // Dropping the handle takes the view out of this window.
            self.video = None;
            if let Err(error) = self
                .player
                .enter_pip(self.gpui_view as *mut std::ffi::c_void)
            {
                self.flash(Icon::Pip, error.to_string());
                self.restore_video(window, cx);
            }
        }
        cx.notify();
    }

    /// Shows the video in this window again after Picture in Picture.
    pub(super) fn restore_video(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.video.is_some() {
            return;
        }
        let Some(view) = self.player.exit_pip() else {
            return;
        };
        // SAFETY: the player's live video view, out of every hierarchy now.
        match unsafe { gpui_kit::NativeView::new(view, window, cx) } {
            Ok(video) => self.video = Some(video),
            Err(error) => self.state.error = Some(error.to_string()),
        }
        cx.notify();
    }

    /// Back to the start screen, keeping the watch position.
    pub fn close_media(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.restore_video(window, cx);
        self.save_progress();
        let _ = self.player.command(&["stop"]);
        self.open_generation = self.open_generation.wrapping_add(1);
        self.media = None;
        self.file_queue.clear();
        if std::mem::take(&mut self.standalone_file) {
            self.screen = Screen::Home;
        }
        self.remote_playback = None;
        self.previews = None;
        self.sub_search = Default::default();
        self.sub_was_busy = false;
        self.marker_editor = None;
        self.segments = Default::default();
        self.skip_series_key = None;
        self.skip_behavior = Default::default();
        *self.remote_skip_behavior.lock() = None;
        self.auto_skip = None;
        self.dismissed_skips = [false; 3];
        self.entered_segments = [None; 2];
        self.state = PlaybackState::default();
        self.identity = None;
        self.next_episode = None;
        self.menu = None;
        self.retire_preview();
        // Only undo fullscreen the player itself entered.
        if window.is_fullscreen() && !self.fullscreen_before_play {
            window.toggle_fullscreen();
        }
        window.set_window_title("Flux");
        self.reload_catalog(cx);
        cx.notify();
    }

    pub fn play_next(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.standalone_file {
            self.play_queued_file(window, cx);
        } else if let Some(next) = self.next_episode.clone() {
            self.open(&next, window, cx);
        }
    }

    /// A skip for the chapter under the playhead when it is an intro,
    /// recap or credits chapter. Returns (kind, end of the chapter).
    fn chapter_skip_detail(&self) -> Option<(SegmentKind, f64)> {
        let chapters = &self.state.chapters;
        let index = chapters
            .iter()
            .rposition(|c| c.time <= self.state.position + 0.1)?;
        let end = chapters
            .get(index + 1)
            .map(|c| c.time)
            .unwrap_or(self.state.duration);
        Some((chapter_kind(&chapters[index].title)?, end))
    }

    pub fn prompt_open(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let paths = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: true,
            prompt: Some("Open".into()),
        });
        cx.spawn_in(window, async move |this, cx| {
            if let Ok(Ok(Some(paths))) = paths.await {
                this.update_in(cx, |view, window, cx| view.open_files(paths, window, cx))
                    .ok();
            }
        })
        .detach();
    }

    pub(super) fn prompt_subtitle(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let paths = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: Some("Add Subtitles".into()),
        });
        cx.spawn_in(window, async move |this, cx| {
            if let Ok(Ok(Some(paths))) = paths.await {
                if let Some(path) = paths.into_iter().next() {
                    this.update(cx, |view, cx| view.add_subtitle(&path, cx))
                        .ok();
                }
            }
        })
        .detach();
    }

    pub fn add_subtitle(&mut self, path: &Path, cx: &mut Context<Self>) {
        match self.player.add_subtitle(path) {
            Ok(()) => self.flash(Icon::Subtitles, format!("Added {}", display_name(path))),
            Err(error) => self.flash(Icon::Subtitles, error.to_string()),
        }
        cx.notify();
    }
}

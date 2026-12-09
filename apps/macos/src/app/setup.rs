//! Building the player view: initial state, the libmpv surface, and the
//! saved credentials it loads at launch.

use std::cell::Cell;
use std::rc::Rc;
use std::time::Instant;

#[cfg(not(test))]
use gpui_kit::prelude::*;
use gpui_kit::{px, Bounds, Context, FocusHandle};

use crate::catalog::{Catalog, Personal};
use crate::personal_ui::{Sort, WatchFilter};
use crate::library_ui::Screen;
use crate::mpv::{PlaybackState, Player};
use crate::preview::PreviewService;

use super::PlayerView;

impl PlayerView {
    /// Builds the view and starts loading the catalog. `gpui_view` is the
    /// window's native view, used for libmpv and Picture in Picture.
    pub fn new(gpui_view: usize, catalog: Catalog, cx: &mut Context<Self>) -> Self {
        let launch_screen = std::env::var("FLUX_SCREEN").unwrap_or_default();
        let (screen, settings_section) = Screen::from_launch(&launch_screen);
        let mut view = Self {
            player: Player::default(),
            libmpv: None,
            media: None,
            previews: None,
            state: PlaybackState::default(),
            focus: cx.focus_handle(),
            gpui_view,
            video: None,
            setting_selects: Vec::new(),
            select_subscriptions: Vec::new(),
            token_input: None,
            token_clear: false,
            reset_focus: cx.focus_handle(),
            kit_dialog: None,
            last_activity: Instant::now(),
            controls_visible: true,
            cursor_hidden: false,
            subs_raised: false,
            menu: None,
            menu_dismissed: None,
            over_controls: false,
            volume_hover: false,
            volume_hover_until: None,
            dragging_volume: false,
            osd: None,
            held_seek: None,
            last_subtitle: None,
            seek_bounds: Rc::new(Cell::new(Bounds::default())),
            volume_bounds: Rc::new(Cell::new(Bounds::default())),
            hover_fraction: None,
            scrub_fraction: None,
            scrub_resume: false,
            scrub_seek: None,
            preview_image: None,
            retired_images: Vec::new(),
            pin_controls: false,
            identity: None,
            next_episode: None,
            standalone_file: false,
            catalog: catalog.clone(),
            server: crate::server_ui::ServerState::new(),
            local_items: Vec::new(),
            server_items: Vec::new(),
            remote_playback: None,
            screen,
            libraries: Vec::new(),
            items: Vec::new(),
            personal: Personal::default(),
            search_query: launch_screen.strip_prefix("search:").unwrap_or_default().to_string(),
            search_focus: cx.focus_handle(),
            collection_draft: String::new(),
            collection_focus: cx.focus_handle(),
            collection_picker: false,
            collection_target: None,
            rating_target: None,
            delete_target: None,
            sort: Sort::Added,
            watch_filter: WatchFilter::All,
            hero_index: 0,
            hero_paused: false,
            hero_since: Instant::now(),
            hero_prev: None,
            shell_scroll: gpui_kit::ScrollHandle::new(),
            catalog_loading: false,
            catalog_reload_pending: false,
            catalog_loaded: false,
            catalog_load_error: None,
            metas: Default::default(),
            identifying: Default::default(),
            sync: crate::sync::SyncService::new(catalog.clone()),
            sync_url: crate::sync::config(&catalog).map(|c| c.url).unwrap_or_default(),
            sync_default: crate::sync::default_url(),
            sync_custom: {
                let default = crate::sync::default_url();
                match crate::sync::config(&catalog) {
                    Some(config) => default.as_deref() != Some(config.url.as_str()),
                    None => default.is_none(),
                }
            },
            sync_url_input: None,
            sync_seen: 0,
            episode_metas: Default::default(),
            token_draft: String::new(),
            token_seen: String::new(),
            segments: Default::default(),
            manual_segments: Default::default(),
            skip_series_key: None,
            skip_behavior: Default::default(),
            remote_skip_behavior: Default::default(),
            auto_skip: None,
            dismissed_skips: [false; 3],
            entered_segments: [None; 2],
            marker_editor: None,
            chapter_markers: true,
            autoplay_at: None,
            autoplay_cancelled: false,
            fullscreen_before_play: false,
            last_screen: Default::default(),
            sub_search: Default::default(),
            autoplay_fired: false,
            fix_filter: 0,
            fix_query: String::new(),
            fix_matches: None,
            fix_matches_scroll: Default::default(),
            fix_focus: cx.focus_handle(),
            remap: None,
            remap_focus: cx.focus_handle(),
            resetting_local_data: false,
            maintenance_message: String::new(),
            token_status: Default::default(),
            metadata_epoch: catalog.metadata_epoch(),
            update_status: Default::default(),
            update_message: None,
            metadata_busy: false,
            metadata_message: String::new(),
            markers_busy: false,
            markers_message: String::new(),
            settings_section,
            selected_season: None,
            viewport: gpui_kit::size(px(1280.), px(760.)),
            add_library_open: false,
            new_collection_open: false,
            library_error: None,
            episode_menu: None,
            open_select: None,
            hovered_card: None,
            scan_progress: (0, 0, false),
            last_auto_scan: Instant::now(),
            last_saved: Instant::now(),
            last_saved_progress: None,
            was_paused: true,
            sub_was_busy: false,
            autoplay_enabled: false,
            observed_segments: Default::default(),
            last_visible_playback: None,
        };
        view.reload_catalog(cx);
        #[cfg(not(test))]
        view.load_credentials(cx);
        #[cfg(not(test))]
        if view.server.client.is_some() {
            view.server_refresh_catalog(cx);
        }
        #[cfg(not(test))]
        if std::env::var("FLUX_AUTO_UPDATE").as_deref() == Ok("1") {
            view.start_auto_update(cx);
        }
        view
    }

    #[cfg(not(test))]
    fn load_credentials(&self, cx: &mut Context<Self>) {
        let catalog = self.catalog.clone();
        let work = cx.background_spawn(async move { catalog.load_tmdb_token() });
        cx.spawn(async move |view, cx| {
            let result = work.await;
            view.update(cx, |this, cx| {
                if let Err(error) = result {
                    let mut status = this.token_status.lock();
                    if status.1.is_empty() {
                        *status = (false, error.to_string());
                    }
                } else if this.catalog.tmdb_token().is_some() && this.scan_progress.0 != 0 {
                    let catalog = this.catalog.clone();
                    cx.background_spawn(async move { crate::metadata::enrich_missing(&catalog); }).detach();
                }
                cx.notify();
            }).ok();
        }).detach();
    }

    pub fn focus_handle(&self) -> &FocusHandle {
        &self.focus
    }

    pub fn previews(&self) -> Option<&PreviewService> {
        self.previews.as_ref()
    }
}

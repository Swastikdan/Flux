//! Library catalog loading, display items and folder registration.

use std::collections::HashSet;
use std::path::PathBuf;

use gpui_kit::{prelude::*, Context, PathPromptOptions, Window};

use crate::app::PlayerView;
use crate::catalog::{self, Item, LibraryKind, Show};

impl PlayerView {
    pub fn tv_library_ids(&self) -> HashSet<i64> {
        let mut ids: HashSet<i64> = self
            .libraries
            .iter()
            .filter(|l| l.kind == LibraryKind::Shows)
            .map(|l| l.id)
            .collect();
        ids.insert(crate::server_ui::SERVER_TV_LIBRARY);
        ids
    }

    pub fn refresh_display_items(&mut self) {
        let mut items = self.local_items.clone();
        items.extend(self.server_items.clone());
        self.items = items;
    }

    pub fn shows(&self) -> Vec<Show> {
        catalog::shows(&self.items, &self.tv_library_ids())
    }

    pub(crate) fn movies(&self) -> Vec<Item> {
        let tv = self.tv_library_ids();
        self.items
            .iter()
            .filter(|i| !tv.contains(&i.library_id) && !i.missing)
            .cloned()
            .collect()
    }

    /// The catalog's next episode after `path`, by season and episode.
    pub fn catalog_next(&self, path: &std::path::Path) -> Option<PathBuf> {
        let shows = self.shows();
        let show = shows
            .iter()
            .find(|s| s.episodes().any(|e| e.path == path))?;
        let episodes: Vec<&Item> = show
            .episodes()
            .filter(|e| e.season.unwrap_or(0) > 0)
            .collect();
        let index = episodes.iter().position(|e| e.path == path)?;
        episodes.get(index + 1).map(|e| e.path.clone())
    }

    pub fn reload_catalog(&mut self, cx: &mut Context<Self>) {
        self.fix_matches = None;
        if self.catalog_loading {
            self.catalog_reload_pending = true;
            return;
        }
        self.catalog_loading = true;
        let catalog = self.catalog.clone();
        let work = cx.background_spawn(async move { catalog.snapshot() });
        cx.spawn(async move |view, cx| {
            let result = work.await;
            view.update(cx, |this, cx| {
                this.catalog_loading = false;
                if std::mem::take(&mut this.catalog_reload_pending) {
                    this.reload_catalog(cx);
                    return;
                }
                match result {
                    Ok(snapshot) => {
                        this.catalog_load_error = None;
                        this.fix_matches = None;
                        this.library_watches.update(&snapshot.libraries);
                        this.libraries = snapshot.libraries;
                        this.local_items = snapshot.items;
                        this.refresh_display_items();
                        this.personal = snapshot.personal;
                        this.episode_metas = snapshot.episode_metas;
                        this.metas = snapshot.metas;
                        this.identifying = snapshot.identifying;
                        if this.server.client.is_some() {
                            this.rebuild_server_meta();
                        }
                        this.pebbly.set_extra_metas(&this.metas);
                        if !this.catalog_loaded {
                            this.catalog_loaded = true;
                            this.start_auto_scan();
                            if let Some(path) =
                                this.media.as_ref().filter(|_| !this.standalone_file)
                            {
                                this.next_episode = this
                                    .catalog_next(path)
                                    .or_else(|| this.next_episode.clone());
                            }
                        }
                    }
                    Err(error) => {
                        this.catalog_load_error =
                            Some(format!("Couldn’t load the library: {error}"));
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    pub(super) fn add_library(
        &mut self,
        kind: LibraryKind,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.add_library_open = false;
        cx.notify();
        let paths = cx.prompt_for_paths(PathPromptOptions {
            files: false,
            directories: true,
            multiple: true,
            prompt: Some(format!("Add {} Folder", kind.label()).into()),
        });
        cx.spawn_in(window, async move |this, cx| {
            if let Ok(Ok(Some(paths))) = paths.await {
                this.update(cx, |view, cx| {
                    match view.catalog.add_library_with_folders(kind, &paths) {
                        Ok(id) => {
                            view.reload_catalog(cx);
                            view.catalog.scan(Some(id), false);
                        }
                        Err(error) => {
                            view.library_error = Some(format!("Couldn’t add library. {error}"));
                            view.add_library_open = true;
                        }
                    }
                    cx.notify();
                })
                .ok();
            }
        })
        .detach();
    }

    pub(crate) fn add_root(
        &mut self,
        library_id: i64,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let paths = cx.prompt_for_paths(PathPromptOptions {
            files: false,
            directories: true,
            multiple: true,
            prompt: Some("Add Folder".into()),
        });
        cx.spawn_in(window, async move |this, cx| {
            if let Ok(Ok(Some(paths))) = paths.await {
                this.update(cx, |view, cx| {
                    for path in paths {
                        let _ = view.catalog.add_root(library_id, &path);
                    }
                    view.reload_catalog(cx);
                    view.catalog.scan(Some(library_id), false);
                    cx.notify();
                })
                .ok();
            }
        })
        .detach();
    }
}

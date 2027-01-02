//! The personal library: search, sorting and filters, title cards, and the
//! watchlist, favorites, ratings, hidden titles, collections and history.
//!
//! This module owns the shared view types and title resolution (which
//! titles are visible, and how a key becomes a [`TitleView`]). The rest
//! lives in submodules as `impl PlayerView` blocks:
//!
//! - `grid`: the virtualized poster grid
//! - `fields`: single-line text fields and the TMDB token
//! - `actions`: rating and collection dialogs
//! - `screens`: search, mark-list and history screens
//! - `collections`: collections and the new-collection dialog

mod actions;
mod collections;
mod fields;
mod grid;
mod screens;
mod watchlist;

use std::path::PathBuf;

use gpui_kit::{div, prelude::*, px, Context};

use crate::app::PlayerView;
use crate::catalog::{Item, Mark, Show, TitleKey};
use crate::library_ui::{section_title, Screen};
use crate::theme;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Sort {
    Title,
    Added,
    Year,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WatchFilter {
    All,
    Unwatched,
    Watched,
}

/// Which single-line field a keystroke edits.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Field {
    Watchlist,
    Search,
    Collection,
    Token,
    MarkerStart,
    MarkerEnd,
    FixSearch,
    Remap,
}

/// A resolved title for cards and lists.
#[derive(Clone)]
pub struct TitleView {
    pub key: TitleKey,
    pub title: String,
    pub subtitle: String,
    watch_caption: Option<String>,
    pub poster: Option<PathBuf>,
    pub fraction: f64,
    pub watched: bool,
    pub added_at: i64,
    pub year: Option<u32>,
}

impl TitleView {
    pub fn from_movie(movie: &Item) -> Self {
        Self {
            key: TitleKey::Movie(movie.path.clone()),
            title: movie.title.clone(),
            watch_caption: None,
            subtitle: movie
                .year
                .map(|y| y.to_string())
                .unwrap_or_else(|| "Movie".into()),
            poster: movie.poster.clone(),
            fraction: movie.progress.map(|p| p.fraction()).unwrap_or(0.0),
            watched: movie.watched(),
            added_at: movie.added_at,
            year: movie.year,
        }
    }

    pub fn from_show(show: &Show) -> Self {
        let total = show.episodes().count();
        let unwatched = show.unwatched();
        Self {
            key: TitleKey::Show(show.key.clone()),
            title: show.title.clone(),
            watch_caption: None,
            subtitle: if unwatched == 0 {
                format!("{total} episode{} · Watched", if total == 1 { "" } else { "s" })
            } else {
                format!(
                    "{total} episode{} · {unwatched} unwatched",
                    if total == 1 { "" } else { "s" }
                )
            },
            poster: show.poster.clone(),
            fraction: 0.0,
            watched: unwatched == 0,
            added_at: show.added_at,
            year: None,
        }
    }
}

const POSTER_GAP: f32 = 20.;
/// Card titles take one line and end in an ellipsis when they do not fit.
pub(crate) const POSTER_TITLE_LINE: f32 = 18.;
pub(crate) const POSTER_SUBTITLE_LINE: f32 = 16.;
pub(crate) const POSTER_TEXT_GAP: f32 = 7.;

impl PlayerView {
    pub fn hidden(&self, key: &TitleKey) -> bool {
        self.personal.has(key, Mark::Hidden)
    }

    pub fn visible_movies(&self) -> Vec<Item> {
        self.movies()
            .into_iter()
            .filter(|m| self.listed(&TitleKey::Movie(m.path.clone())))
            .collect()
    }

    pub fn visible_shows(&self) -> Vec<Show> {
        self.shows()
            .into_iter()
            .filter(|s| self.listed(&TitleKey::Show(s.key.clone())))
            .collect()
    }

    /// Not hidden by the person and not mid-identification.
    fn listed(&self, key: &TitleKey) -> bool {
        !self.hidden(key) && !self.identifying.contains(key)
    }

    pub fn title_view(&self, key: &TitleKey) -> Option<TitleView> {
        match key {
            TitleKey::Movie(path) => self
                .items
                .iter()
                .find(|item| &item.path == path && !item.missing)
                .map(TitleView::from_movie),
            TitleKey::Show(show_key) => self
                .shows()
                .iter()
                .find(|show| &show.key == show_key)
                .map(TitleView::from_show),
        }
    }

    pub fn open_title(&mut self, key: &TitleKey, cx: &mut Context<Self>) {
        self.collection_picker = false;
        self.open_select = None;
        self.selected_season = None;
        if let TitleKey::Show(show_key) = key {
            if let Some(show) = self.shows().into_iter().find(|show| &show.key == show_key) {
                if let Some(remote) = show.remote.clone() {
                    self.fetch_server_episodes(remote, cx);
                }
            }
        }
        self.screen = match key {
            TitleKey::Movie(path) => Screen::Movie(path.clone()),
            TitleKey::Show(show) => Screen::Show(show.clone()),
        };
        cx.notify();
    }

    pub(crate) fn display_title<'a>(&'a self, key: &TitleKey, fallback: &'a str) -> &'a str {
        self.metas
            .get(key)
            .map(|meta| meta.name.as_str())
            .filter(|name| !name.is_empty())
            .unwrap_or(fallback)
    }

    /// Fills poster and the year caption from TMDB when matched.
    pub fn enrich_view(&self, mut t: TitleView) -> TitleView {
        if let Some(meta) = self.metas.get(&t.key) {
            t.title = self.display_title(&t.key, &t.title).to_owned();
            if meta.poster.is_some() {
                t.poster = meta.poster.clone();
            }
            if let Some(y) = meta.year.or(t.year) {
                t.subtitle = y.to_string();
            }
        }
        if let Some(caption) = t.watch_caption.take() {
            t.subtitle = caption;
        }
        t
    }

    pub fn sort_and_filter(&self, mut titles: Vec<TitleView>) -> Vec<TitleView> {
        titles.retain(|t| match self.watch_filter {
            WatchFilter::All => true,
            WatchFilter::Unwatched => !t.watched,
            WatchFilter::Watched => t.watched,
        });
        match self.sort {
            Sort::Title => titles.sort_by_key(|t| t.title.to_lowercase()),
            Sort::Added => titles.sort_by_key(|t| std::cmp::Reverse(t.added_at)),
            Sort::Year => titles.sort_by_key(|t| {
                (
                    std::cmp::Reverse(t.year.unwrap_or(0)),
                    t.title.to_lowercase(),
                )
            }),
        }
        titles
    }

    fn segment<T: Copy + PartialEq + 'static>(
        &self,
        id: &'static str,
        options: &[(T, &'static str)],
        current: T,
        cx: &mut Context<Self>,
        set: fn(&mut Self, T),
    ) -> impl IntoElement {
        crate::ui::controls::tabs(options.iter().map(|(value, label)| {
            let value = *value;
            crate::ui::controls::tab(format!("{id}-{label}"), *label, value == current)
                .on_click(cx.listener(move |this, _, _, cx| {
                    set(this, value);
                    cx.notify();
                }))
                .into_any_element()
        }))
        .p(px(2.))
        .rounded(px(theme::RADIUS_LG))
        .bg(theme::surface_secondary())
    }

    pub fn grid_toolbar(
        &self,
        title: &str,
        years: bool,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let mut sorts = vec![(Sort::Title, "Title"), (Sort::Added, "Recently added")];
        if years {
            sorts.push((Sort::Year, "Year"));
        }
        div()
            .flex()
            .flex_wrap()
            .items_center()
            .justify_between()
            .gap(px(10.))
            .child(section_title(title))
            .child(
                div()
                    .flex()
                    .gap(px(8.))
                    .child(self.segment("sort", &sorts, self.sort, cx, |this, v| this.sort = v))
                    .child(self.segment(
                        "filter",
                        &[
                            (WatchFilter::All, "All"),
                            (WatchFilter::Unwatched, "Unwatched"),
                            (WatchFilter::Watched, "Watched"),
                        ],
                        self.watch_filter,
                        cx,
                        |this, v| this.watch_filter = v,
                    )),
            )
    }
}

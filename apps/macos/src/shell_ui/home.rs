//! The Home page and its landscape cards (Continue Watching, episode tiles),
//! plus single-genre pages and the "no titles yet" state.

use std::path::PathBuf;

use gpui_kit::{
    div, linear_color_stop, linear_gradient, prelude::*, px, AnyElement, Context, SharedString,
    Window,
};

use crate::app::{format_time, PlayerView};
use crate::catalog::{Item, ItemKind, Mark, TitleKey};
use crate::library_ui::Screen;
use crate::personal_ui::TitleView;
use crate::theme;
use crate::ui::icon::{icon, Icon};

use super::{badge, cover, cover_r, cover_titled, empty_state, ink, progress_ring, snow, PAGE_X};

/// Keeps at most one resumable item per show or movie, preserving the order
/// of most recently updated progress first.
pub(crate) fn dedupe_continue_watching<'a, F: Fn(&Item) -> bool>(
    items: &'a [Item],
    tv_libraries: &std::collections::HashSet<i64>,
    include: F,
) -> Vec<&'a Item> {
    let mut candidates: Vec<&'a Item> = items
        .iter()
        .filter(|i| {
            !i.missing
                && i.kind != ItemKind::Series
                && i.progress.is_some_and(|p| p.resumable())
                && include(i)
        })
        .collect();
    candidates.sort_by_key(|i| std::cmp::Reverse(i.progress.map(|p| p.updated).unwrap_or(0)));
    let mut seen: std::collections::HashSet<TitleKey> = std::collections::HashSet::new();
    let mut out = Vec::with_capacity(candidates.len());
    for item in candidates {
        let key = if item.season.is_some() || tv_libraries.contains(&item.library_id) {
            TitleKey::Show(item.show_key())
        } else {
            TitleKey::Movie(item.path.clone())
        };
        if seen.insert(key) {
            out.push(item);
        }
    }
    out
}

impl PlayerView {
    /// Landscape Continue Watching card with episode and remaining badges.
    pub fn continue_card(&self, item: &Item, cx: &mut Context<Self>) -> impl IntoElement {
        let path = item.path.clone();
        let progress = item.progress.unwrap_or_default();
        let key = if item.season.is_some() {
            TitleKey::Show(item.show_key())
        } else {
            TitleKey::Movie(path.clone())
        };
        let title = self.display_title(&key, &item.title);
        let name = self
            .episode_metas
            .get(&path)
            .and_then(|meta| meta.name.as_deref())
            .or(item.episode_title.as_deref())
            .unwrap_or(title)
            .to_owned();
        let subtitle = if item.season.is_some() {
            title.to_owned()
        } else {
            item.year.map(|y| y.to_string()).unwrap_or_default()
        };
        let w = self.wide_card_width();
        // Same hover as poster and episode cards: the art grows inside its
        // frame under the shared veil.
        let group = SharedString::from(format!("cw-{}", item.id));
        div()
            .id(group.clone())
            .group(group.clone())
            .relative()
            .w(px(w))
            .h(px(w * 0.56))
            .flex_none()
            .cursor_pointer()
            .on_click(
                cx.listener(move |this, _, window, cx| this.play_item(path.clone(), window, cx)),
            )
            .child(self.lift(
                group.clone(),
                w,
                w * 0.56,
                14.,
                crate::ui::artwork::FrameTone::Page,
                div().child(cover_r(self.card_art(item), 14.)),
                cx,
            ))
            .child(
                div()
                    .absolute()
                    .inset_0()
                    .rounded(px(14.))
                    .bg(linear_gradient(
                        180.,
                        linear_color_stop(ink(0.0), 0.5),
                        linear_color_stop(ink(0.8), 1.),
                    )),
            )
            .when_some(item.episode, |el, e| {
                el.child(
                    div()
                        .absolute()
                        .top(px(10.))
                        .left(px(10.))
                        .child(badge(format!("E{e}"))),
                )
            })
            .when(progress.duration > 0.0, |el| {
                el.child(
                    div()
                        .absolute()
                        .top(px(10.))
                        .right(px(10.))
                        .child(badge(format_time(progress.duration - progress.position))),
                )
            })
            .child(
                div()
                    .absolute()
                    .left(px(10.))
                    .right(px(10.))
                    .bottom(px(10.))
                    .flex()
                    .items_end()
                    .gap(px(8.))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .flex()
                            .flex_col()
                            .gap(px(2.))
                            .child(
                                div()
                                    .text_size(px(14.))
                                    .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                                    .text_color(snow(1.))
                                    .truncate()
                                    .child(name),
                            )
                            .child(
                                div()
                                    .text_size(px(11.))
                                    .text_color(snow(0.6))
                                    .truncate()
                                    .child(subtitle),
                            ),
                    )
                    .child(progress_ring(progress.fraction())),
            )
            .child(crate::ui::artwork::hover_veil(group, 14.))
    }

    /// Landscape episode card for Search and History: still, play on hover,
    /// show name, `S1 E2 · Title`, and an optional trailing caption.
    pub fn episode_tile(
        &self,
        id: SharedString,
        item: &Item,
        width: f32,
        caption: Option<String>,
        action: Option<AnyElement>,
        cx: &mut Context<Self>,
        on_click: impl Fn(&mut Self, &mut Window, &mut Context<Self>) + 'static,
    ) -> gpui_kit::Stateful<gpui_kit::Div> {
        let h = width * 0.5625;
        let progress = item
            .progress
            .filter(|p| p.position > 0.0 && p.duration > 0.0 && !item.watched());
        let name = self
            .episode_metas
            .get(&item.path)
            .and_then(|e| e.name.clone())
            .or(item.episode_title.clone());
        let code = match (item.season, item.episode) {
            (Some(s), Some(e)) => format!("S{s} E{e}"),
            _ => item.year.map(|y| y.to_string()).unwrap_or_default(),
        };
        let line = match name {
            Some(n) if !code.is_empty() => format!("{code} · {n}"),
            Some(n) => n,
            None => code,
        };
        let group = id.clone();
        let card = div()
            .id(id)
            .group(group.clone())
            .w(px(width))
            .flex_none()
            .flex()
            .flex_col()
            .gap(px(10.))
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, window, cx| on_click(this, window, cx)))
            .child(
                div()
                    .relative()
                    .w(px(width))
                    .h(px(h))
                    .child(self.lift(
                        group.clone(),
                        width,
                        h,
                        theme::RADIUS_LG,
                        crate::ui::artwork::FrameTone::Page,
                        div().child(cover_titled(
                            self.card_art(item),
                            &item.title,
                            theme::RADIUS_LG,
                        )),
                        cx,
                    ))
                    .child(
                        div()
                            .absolute()
                            .inset_0()
                            .rounded(px(theme::RADIUS_LG))
                            .flex()
                            .items_center()
                            .justify_center()
                            .bg(ink(0.35))
                            .opacity(0.)
                            .group_hover(group.clone(), |s| s.opacity(1.))
                            .child(
                                div()
                                    .size(px(44.))
                                    .rounded_full()
                                    .bg(snow(0.92))
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .child(icon(Icon::Play, 20., ink(1.))),
                            ),
                    )
                    .when_some(progress, |el, p| {
                        el.child(
                            div()
                                .absolute()
                                .left(px(10.))
                                .right(px(10.))
                                .bottom(px(10.))
                                .h(px(4.))
                                .rounded_full()
                                .bg(snow(0.3))
                                .child(
                                    div()
                                        .h_full()
                                        .rounded_full()
                                        .w(gpui_kit::relative(p.fraction() as f32))
                                        .bg(snow(1.)),
                                ),
                        )
                    })
                    .children(action.map(|a| {
                        div()
                            .absolute()
                            .top(px(8.))
                            .right(px(8.))
                            .opacity(0.)
                            .group_hover(group.clone(), |s| s.opacity(1.))
                            .child(a)
                    }))
                    .child(crate::ui::artwork::hover_veil(
                        group.clone(),
                        theme::RADIUS_LG,
                    )),
            )
            .child(
                div()
                    .flex()
                    .items_baseline()
                    .gap(px(8.))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .text_size(px(15.))
                            .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                            .text_color(theme::foreground())
                            .truncate()
                            .group_hover(group.clone(), |s| s.text_color(theme::accent()))
                            .child(item.title.clone()),
                    )
                    .children(caption.map(|c| {
                        div()
                            .flex_none()
                            .text_size(px(12.))
                            .text_color(theme::muted())
                            .child(c)
                    })),
            )
            .child(
                div()
                    .text_size(px(13.))
                    .text_color(theme::muted())
                    .truncate()
                    .child(line),
            );
        if item.episode.is_some() {
            self.episode_context(card, item.path.clone(), cx)
        } else {
            card
        }
    }

    /// Width for a four-up grid of landscape tiles.
    pub fn tile_width(&self) -> f32 {
        ((self.page_width() - 3. * 20.) / 4.).max(200.)
    }

    /// Landscape art for an item: episode still, then TMDB backdrop, then
    /// local sidecar art, then TMDB poster.
    pub fn card_art(&self, item: &Item) -> Option<PathBuf> {
        let key = if item.season.is_some() {
            TitleKey::Show(item.show_key())
        } else {
            TitleKey::Movie(item.path.clone())
        };
        let meta = self.metas.get(&key);
        self.episode_metas
            .get(&item.path)
            .and_then(|e| e.still.clone())
            .or_else(|| meta.and_then(|m| m.backdrop.clone()))
            .or_else(|| item.backdrop.clone())
            .or_else(|| {
                self.shows()
                    .into_iter()
                    .find(|s| s.key == item.show_key())
                    .and_then(|s| s.backdrop)
            })
            .or_else(|| meta.and_then(|m| m.poster.clone()))
            .or_else(|| item.poster.clone())
    }

    /// A TMDB genre's titles as their own page.
    pub fn render_genre_page(&self, genre: &str, cx: &mut Context<Self>) -> AnyElement {
        let titles: Vec<TitleView> = self
            .visible_shows()
            .iter()
            .map(TitleView::from_show)
            .chain(self.visible_movies().iter().map(TitleView::from_movie))
            .filter(|t| {
                self.metas
                    .get(&t.key)
                    .is_some_and(|m| m.genres.iter().any(|g| g == genre))
            })
            .collect();
        let titles = self.sort_and_filter(titles);
        let backdrop = titles
            .iter()
            .find_map(|t| self.metas.get(&t.key).and_then(|m| m.backdrop.clone()));
        let count = titles.len();
        div()
            .flex()
            .flex_col()
            .child(
                div()
                    .relative()
                    .h(px(300.))
                    .overflow_hidden()
                    .child(cover(backdrop))
                    .child(div().absolute().inset_0().bg(linear_gradient(90., linear_color_stop(ink(0.85), 0.), linear_color_stop(ink(0.2), 0.8))))
                    .child(div().absolute().inset_0().bg(linear_gradient(180., linear_color_stop(ink(0.3), 0.), linear_color_stop(theme::background(), 1.))))
                    .child(
                        div()
                            .absolute()
                            .left(px(PAGE_X))
                            .bottom(px(28.))
                            .flex()
                            .flex_col()
                            .gap(px(8.))
                            .child(div().text_size(px(12.)).font_weight(gpui_kit::FontWeight::SEMIBOLD).text_color(snow(0.6)).child("GENRE"))
                            .child(div().text_size(px(48.)).line_height(px(50.)).font_weight(gpui_kit::FontWeight::BLACK).text_color(snow(1.)).child(genre.to_string()))
                            .child(div().text_size(px(14.)).text_color(snow(0.7)).child(format!("{count} title{} in your library", if count == 1 { "" } else { "s" }))),
                    ),
            )
            .child(
                div().px(px(PAGE_X)).pt(px(12.)).pb(px(48.)).child(if titles.is_empty() {
                    empty_state(Icon::Film, "Nothing here yet", "Titles tagged with this genre appear once their details are fetched from TMDB.", None).into_any_element()
                } else {
                    self.title_grid("genre", titles, cx).into_any_element()
                }),
            )
            .into_any_element()
    }

    /// Shown when folders are added but nothing in them became a title yet:
    /// explains why, and offers the two things that fix it.
    pub(crate) fn no_titles_state(&self, cx: &mut Context<Self>) -> AnyElement {
        let scanning = self.catalog.status.lock().running;
        if scanning || !self.identifying.is_empty() {
            return empty_state(
                Icon::Refresh,
                if scanning {
                    "Scanning your folders…"
                } else {
                    "Identifying your titles…"
                },
                "Movies and shows appear here as soon as Flux recognizes them.",
                None,
            )
            .into_any_element();
        }
        let actions = div()
            .flex()
            .gap(px(8.))
            .child(
                crate::ui::button::Button::new("empty-add-folder", "Add a folder")
                    .icon(Icon::FolderPlus)
                    .primary()
                    .large()
                    .build()
                    .on_click(cx.listener(|this, _, window, cx| {
                        this.screen = Screen::Settings;
                        this.settings_section = crate::settings_ui::SettingsSection::Libraries;
                        this.add_library_open = true;
                        this.library_error = None;
                        window.focus(&this.focus_handle(), cx);
                        cx.notify();
                    })),
            )
            .child(
                crate::ui::button::Button::new("empty-rescan", "Rescan folders")
                    .icon(Icon::Refresh)
                    .large()
                    .build()
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.catalog.scan(None, false);
                        cx.notify();
                    })),
            );
        empty_state(
            Icon::Film,
            "No titles yet",
            "Your folders don't contain any movies or episodes Flux recognizes. Add a folder with video files, or rescan after copying some in.",
            Some(actions.into_any_element()),
        )
        .into_any_element()
    }

    /// Whether the catalog holds any title a person can see.
    pub(crate) fn has_visible_titles(&self) -> bool {
        !self.visible_movies().is_empty() || !self.visible_shows().is_empty()
    }

    pub(crate) fn continue_watching_items(&self, include: impl Fn(&Item) -> bool) -> Vec<&Item> {
        let tv = self.tv_library_ids();
        dedupe_continue_watching(&self.items, &tv, |item| {
            !self.hidden(&TitleKey::Movie(item.path.clone()))
                && !self.hidden(&TitleKey::Show(item.show_key()))
                && include(item)
        })
    }

    pub fn render_home_page(&self, cx: &mut Context<Self>) -> AnyElement {
        if self.libraries.is_empty() && self.server_items.is_empty() {
            return self.empty_page(self.render_welcome_public(cx));
        }
        if !self.has_visible_titles() {
            return self.empty_page(self.no_titles_state(cx));
        }
        let resuming = self.continue_watching_items(|_| true);

        let mut rows = div()
            .px(px(PAGE_X))
            .pt(px(8.))
            .pb(px(48.))
            .flex()
            .flex_col()
            .gap(px(48.));
        if !resuming.is_empty() {
            let cards: Vec<AnyElement> = resuming
                .iter()
                .take(12)
                .map(|i| self.continue_card(i, cx).into_any_element())
                .collect();
            rows = rows.child(
                self.section(
                    "Continue watching",
                    None,
                    div()
                        .id("row-continue")
                        .flex()
                        .gap(px(20.))
                        .overflow_x_scroll()
                        .children(cards),
                ),
            );
        }
        let watchlist: Vec<_> = self
            .personal
            .marked(Mark::Watchlist)
            .iter()
            .filter_map(|k| self.title_view(k))
            .collect();
        if !watchlist.is_empty() {
            rows = rows.child(self.section(
                "Watchlist",
                Some(self.see_all("see-watchlist", Screen::Watchlist, cx)),
                self.title_grid(
                    "home-watchlist",
                    watchlist.into_iter().take(7).collect(),
                    cx,
                ),
            ));
        }
        let mut shows: Vec<_> = self
            .visible_shows()
            .iter()
            .map(TitleView::from_show)
            .collect();
        shows.sort_by_key(|t| std::cmp::Reverse(t.added_at));
        if !shows.is_empty() {
            rows = rows.child(self.section(
                "Recently added shows",
                Some(self.see_all("see-shows", Screen::Shows, cx)),
                self.title_grid("home-shows", shows.into_iter().take(7).collect(), cx),
            ));
        }
        let mut movies: Vec<_> = self
            .visible_movies()
            .iter()
            .map(TitleView::from_movie)
            .collect();
        movies.sort_by_key(|t| std::cmp::Reverse(t.added_at));
        if !movies.is_empty() {
            rows = rows.child(self.section(
                "Recently added movies",
                Some(self.see_all("see-movies", Screen::Movies, cx)),
                self.title_grid("home-movies", movies.into_iter().take(7).collect(), cx),
            ));
        }
        div()
            .flex()
            .flex_col()
            .children(self.render_hero(cx))
            .child(rows)
            .into_any_element()
    }
}

//! The Library page: category and genre cards, play counts, and the
//! Continue Watching shelf.

use std::collections::HashMap;

use gpui_kit::{
    div, linear_color_stop, linear_gradient, prelude::*, px, AnyElement, Context, Hsla,
    SharedString,
};

use crate::app::PlayerView;
use crate::catalog::{Mark, TitleKey};
use crate::library_ui::Screen;
use crate::personal_ui::{Sort, TitleView, WatchFilter};
use crate::theme;
use crate::ui::icon::{icon, Icon};

use super::{cover_r, empty_state, h2, ink, menu_item, snow, white, with_alpha, PAGE_X};

impl PlayerView {
    /// Count finished plays and the current progress once for each catalog item.
    fn library_play_counts(&self) -> HashMap<TitleKey, usize> {
        let mut history = HashMap::new();
        for entry in &self.personal.history {
            *history.entry(entry.path.as_path()).or_insert(0) += 1;
        }
        let mut plays = HashMap::new();
        for item in &self.items {
            let count = history.get(item.path.as_path()).copied().unwrap_or(0)
                + usize::from(item.progress.is_some());
            if count > 0 {
                plays.insert(TitleKey::Movie(item.path.clone()), count);
                if item.season.is_some() {
                    *plays.entry(TitleKey::Show(item.show_key())).or_insert(0) += count;
                }
            }
        }
        plays
    }

    fn category_card(
        &self,
        id: &'static str,
        icon_name: Icon,
        title: &str,
        count: usize,
        tint: Hsla,
        screen: Screen,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        div()
            .id(id)
            .group(id)
            .relative()
            .flex_1()
            .min_w(px(176.))
            .h(px(152.))
            .p(px(18.))
            .rounded(px(theme::RADIUS_XL))
            .overflow_hidden()
            .border_1()
            .border_color(theme::border())
            .bg(linear_gradient(
                135.,
                linear_color_stop(with_alpha(tint, 0.32), 0.),
                linear_color_stop(theme::surface(), 0.9),
            ))
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, _, cx| {
                this.screen = screen.clone();
                cx.notify();
            }))
            .flex()
            .flex_col()
            .justify_between()
            .child(icon(icon_name, 26., theme::foreground()))
            .child(
                div()
                    .absolute()
                    .right(px(-14.))
                    .bottom(px(-18.))
                    .child(icon(icon_name, 110., white(0.06))),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(3.))
                    .child(
                        div()
                            .text_size(px(14.))
                            .font_weight(gpui_kit::FontWeight::BOLD)
                            .text_color(theme::foreground())
                            .child(title.to_string()),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(5.))
                            .text_size(px(11.))
                            .text_color(theme::muted())
                            .child(format!(
                                "{count} title{}",
                                if count == 1 { "" } else { "s" }
                            ))
                            .child(icon(Icon::ArrowRight, 13., theme::muted())),
                    ),
            )
            .child(crate::ui::artwork::hover_veil(
                SharedString::from(id),
                theme::RADIUS_XL,
            ))
    }

    fn genre_card(
        &self,
        index: usize,
        genre: String,
        _count: usize,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let lower = genre.to_lowercase();
        let (icon_name, tint) = if lower.contains("drama") {
            (Icon::Drama, gpui_kit::hsla(0.07, 0.6, 0.35, 1.))
        } else if lower.contains("crime") {
            (Icon::Shield, gpui_kit::hsla(0.6, 0.1, 0.3, 1.))
        } else if lower.contains("action") || lower.contains("adventure") || lower.contains("war") {
            (Icon::Swords, gpui_kit::hsla(0.6, 0.5, 0.35, 1.))
        } else if lower.contains("mystery") || lower.contains("thriller") {
            (Icon::Eye, gpui_kit::hsla(0.66, 0.5, 0.35, 1.))
        } else if lower.contains("sci-fi") || lower.contains("fantasy") || lower.contains("science")
        {
            (Icon::WandSparkles, gpui_kit::hsla(0.74, 0.5, 0.35, 1.))
        } else if lower.contains("comedy")
            || lower.contains("family")
            || lower.contains("animation")
        {
            (Icon::Smile, gpui_kit::hsla(0.13, 0.6, 0.35, 1.))
        } else {
            (Icon::Film, gpui_kit::hsla(0.55, 0.3, 0.3, 1.))
        };
        let query = genre.clone();
        let group = SharedString::from(format!("genre-{index}"));
        div()
            .id(group.clone())
            .group(group.clone())
            .relative()
            .flex_none()
            .w(px(((self.page_width() - 4. * 16.) / 5.).max(150.)))
            .h(px(128.))
            .p(px(16.))
            .rounded(px(14.))
            .overflow_hidden()
            .border_1()
            .border_color(white(0.08))
            .bg(linear_gradient(
                135.,
                linear_color_stop(
                    with_alpha(tint, if theme::is_light() { 0.22 } else { 0.45 }),
                    0.,
                ),
                linear_color_stop(theme::surface(), 0.85),
            ))
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, _, cx| {
                this.screen = Screen::Genre(query.clone());
                cx.notify();
            }))
            .flex()
            .flex_col()
            .justify_end()
            .child(
                div()
                    .absolute()
                    .right(px(-12.))
                    .bottom(px(-18.))
                    .child(icon(icon_name, 104., white(0.07))),
            )
            .child(
                div()
                    .text_size(px(20.))
                    .line_height(px(24.))
                    .font_weight(gpui_kit::FontWeight::BOLD)
                    .text_color(theme::foreground())
                    .child(genre),
            )
            .child(crate::ui::artwork::hover_veil(group, 14.))
    }

    /// The Library's Flux Server tab when the server is saved but did not
    /// answer: says so instead of looking like an empty library.
    fn server_offline_state(&self, cx: &mut Context<Self>) -> AnyElement {
        if self.server.busy {
            return empty_state(
                Icon::Refresh,
                "Connecting to Flux Server…",
                "Its titles appear here once it answers.",
                None,
            )
            .into_any_element();
        }
        let actions = div()
            .flex()
            .gap(px(8.))
            .child(
                crate::ui::button::Button::new("offline-retry", "Try again")
                    .icon(Icon::Refresh)
                    .primary()
                    .large()
                    .build()
                    .on_click(cx.listener(|this, _, _, cx| this.server_refresh_catalog(cx))),
            )
            .child(
                crate::ui::button::Button::new("offline-settings", "Server settings")
                    .icon(Icon::Server)
                    .large()
                    .build()
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.screen = Screen::Settings;
                        this.settings_section = crate::settings_ui::SettingsSection::Server;
                        cx.notify();
                    })),
            );
        let address = self
            .server
            .address
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .to_string();
        empty_state(
            Icon::Server,
            "Flux Server isn't connected",
            &format!("Flux couldn't reach {address}. Check that the server is running and on this network."),
            Some(actions.into_any_element()),
        )
        .into_any_element()
    }

    pub fn render_library_page(&self, cx: &mut Context<Self>) -> AnyElement {
        let has_server = self.server.client.is_some();
        if !has_server {
            if self.libraries.is_empty() && self.server_items.is_empty() {
                return self.empty_page(self.render_welcome_public(cx));
            }
            if !self.has_visible_titles() {
                return self.empty_page(self.no_titles_state(cx));
            }
        }
        // The source tabs narrow only this page; Home and the rest of the app
        // always show every title.
        let source = if has_server {
            self.server.filter
        } else {
            crate::server_ui::SOURCE_ALL
        };
        let in_source = |remote: bool| match source {
            crate::server_ui::SOURCE_LOCAL => !remote,
            crate::server_ui::SOURCE_SERVER => remote,
            _ => true,
        };
        let movies: Vec<_> = self
            .visible_movies()
            .iter()
            .filter(|m| in_source(m.source.server().is_some()))
            .map(TitleView::from_movie)
            .collect();
        let shows: Vec<_> = self
            .visible_shows()
            .iter()
            .filter(|s| in_source(s.remote.is_some()))
            .map(TitleView::from_show)
            .collect();
        let empty_source = (movies.is_empty() && shows.is_empty()).then(|| {
            if source != crate::server_ui::SOURCE_LOCAL && !self.server.online {
                self.server_offline_state(cx)
            } else if source == crate::server_ui::SOURCE_SERVER {
                empty_state(
                    Icon::Server,
                    "Nothing on this server yet",
                    "Titles appear here once Flux Server finishes scanning its libraries.",
                    None,
                )
                .into_any_element()
            } else {
                self.no_titles_state(cx)
            }
        });
        let (movie_count, show_count) = (movies.len(), shows.len());
        let mut all: Vec<_> = movies.into_iter().chain(shows).collect();
        let plays = self.library_play_counts();
        let mut top: Vec<_> = all
            .iter()
            .filter_map(|title| plays.get(&title.key).map(|count| (*count, title.clone())))
            .collect();
        top.sort_by_key(|(plays, t)| (std::cmp::Reverse(*plays), t.title.to_lowercase()));
        top.truncate(10);
        all = self.sort_and_filter(all);
        let sort_label = match self.sort {
            Sort::Title => "Title",
            Sort::Added => "Recently added",
            Sort::Year => "Year",
        };
        let unwatched = self.watch_filter == WatchFilter::Unwatched;
        let sort_open = self.open_select == Some("lib-sort");
        let source_filter = has_server.then(|| {
            crate::ui::controls::segmented(
                "lib-source",
                [("All", None), ("This Mac", None), ("Flux Server", None)],
                self.server.filter as usize,
                {
                    let view = cx.entity().downgrade();
                    move |index, _, cx| {
                        view.update(cx, |this, cx| this.server_set_filter(index as u8, cx))
                            .ok();
                    }
                },
            )
            // Same height as the Unwatched and sort pills beside it.
            .h(px(37.))
            .items_center()
        });
        let resuming: Vec<AnyElement> = self
            .continue_watching_items(|i| in_source(i.source.server().is_some()))
            .into_iter()
            .take(12)
            .map(|i| self.continue_card(i, cx).into_any_element())
            .collect();
        let mut genre_counts: std::collections::HashMap<String, usize> = Default::default();
        for meta in self.metas.values() {
            for g in &meta.genres {
                *genre_counts.entry(g.clone()).or_default() += 1;
            }
        }
        let mut genre_counts: Vec<(String, usize)> = genre_counts.into_iter().collect();
        genre_counts.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        genre_counts.truncate(5);
        let genre_list_empty = genre_counts.is_empty();
        let genres: Vec<AnyElement> = genre_counts
            .into_iter()
            .enumerate()
            .map(|(i, (g, n))| self.genre_card(i, g, n, cx).into_any_element())
            .collect();

        let top_cards: Vec<AnyElement> = top
            .into_iter()
            .enumerate()
            .map(|(index, (_, t))| {
                let key = t.key.clone();
                let meta_image = self.metas.get(&t.key).and_then(|m| m.backdrop.clone());
                let card_w = self.wide_card_width() * 0.95;
                let image = meta_image.or(match &t.key {
                    TitleKey::Movie(p) => self
                        .items
                        .iter()
                        .find(|i| &i.path == p)
                        .and_then(|i| i.backdrop.clone())
                        .or(t.poster.clone()),
                    TitleKey::Show(k) => self
                        .shows()
                        .into_iter()
                        .find(|s| &s.key == k)
                        .and_then(|s| s.backdrop)
                        .or(t.poster.clone()),
                });
                // Prime-style rank: a huge grey numeral behind the card's
                // left edge, the 16:9 card overlapping it.
                let card_h = card_w * 0.5625;
                let rank = (index + 1).to_string();
                let num_w = if rank.len() > 1 { 190. } else { 112. };
                let group = SharedString::from(format!("top-{index}"));
                div()
                    .id(group.clone())
                    .group(group.clone())
                    .relative()
                    .flex_none()
                    .w(px(num_w + card_w - 34.))
                    .h(px(card_h + 8.))
                    .cursor_pointer()
                    .on_click(cx.listener(move |this, _, _, cx| this.open_title(&key, cx)))
                    .child(
                        div()
                            .absolute()
                            .left_0()
                            .bottom(px(-22.))
                            .text_size(px(card_h * 0.95))
                            .line_height(px(card_h))
                            .font_weight(gpui_kit::FontWeight::BLACK)
                            .text_color(with_alpha(
                                theme::muted(),
                                if theme::is_light() { 0.45 } else { 0.55 },
                            ))
                            .child(rank),
                    )
                    .child(
                        div().absolute().right_0().top(px(4.)).child(
                            div()
                                .relative()
                                .w(px(card_w))
                                .h(px(card_h))
                                .child(self.lift(
                                    group.clone(),
                                    card_w,
                                    card_h,
                                    theme::RADIUS_LG,
                                    crate::ui::artwork::FrameTone::Page,
                                    div().child(cover_r(image, theme::RADIUS_LG)),
                                    cx,
                                ))
                                .child(
                                    div()
                                        .absolute()
                                        .left_0()
                                        .right_0()
                                        .bottom_0()
                                        .h(px(card_h * 0.5))
                                        .rounded_b(px(theme::RADIUS_LG))
                                        .bg(linear_gradient(
                                            180.,
                                            linear_color_stop(ink(0.), 0.),
                                            linear_color_stop(ink(0.75), 1.),
                                        )),
                                )
                                .child(
                                    div()
                                        .absolute()
                                        .left(px(14.))
                                        .right(px(14.))
                                        .bottom(px(12.))
                                        .text_size(px(15.))
                                        .font_weight(gpui_kit::FontWeight::BOLD)
                                        .text_color(snow(1.))
                                        .truncate()
                                        .child(self.display_title(&t.key, &t.title).to_owned()),
                                )
                                .child(crate::ui::artwork::hover_veil(
                                    group.clone(),
                                    theme::RADIUS_LG,
                                )),
                        ),
                    )
                    .into_any_element()
            })
            .collect();

        let toolbar =
            div()
                .flex()
                .flex_wrap()
                .items_center()
                .justify_between()
                .gap(px(13.))
                .child(div().when_some(source_filter, |el, control| el.child(control)))
                .child(div().flex().items_center().gap(px(11.)).when(
                    empty_source.is_none(),
                    |el| {
                        el.child(
                            div()
                                .id("lib-unwatched")
                                .h(px(37.))
                                .px(px(14.))
                                .flex()
                                .items_center()
                                .rounded_full()
                                .cursor_pointer()
                                .text_size(px(11.))
                                .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                                .bg(if unwatched {
                                    theme::foreground()
                                } else {
                                    theme::default()
                                })
                                .text_color(if unwatched {
                                    theme::background()
                                } else {
                                    theme::muted()
                                })
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.watch_filter =
                                        if this.watch_filter == WatchFilter::Unwatched {
                                            WatchFilter::All
                                        } else {
                                            WatchFilter::Unwatched
                                        };
                                    cx.notify();
                                }))
                                .child("Unwatched"),
                        )
                        .child(
                            crate::ui::menu::select_trigger("lib-sort", sort_label, sort_open)
                                .h(px(37.))
                                .min_w(px(168.))
                                .rounded_full()
                                .text_size(px(13.))
                                .on_click(cx.listener(|this, _, window, cx| {
                                    window.focus(&this.focus_handle(), cx);
                                    this.toggle_select("lib-sort");
                                    cx.notify();
                                }))
                                .when(sort_open, |el| {
                                    el.child(crate::ui::menu::popup(
                                        [
                                            (Sort::Added, "Recently added"),
                                            (Sort::Title, "Title"),
                                            (Sort::Year, "Year"),
                                        ]
                                        .into_iter()
                                        .map(|(value, label)| {
                                            menu_item(
                                                format!("sort-{label}"),
                                                None,
                                                label,
                                                self.sort == value,
                                            )
                                            .on_click(cx.listener(move |this, _, _, cx| {
                                                cx.stop_propagation();
                                                this.sort = value;
                                                this.open_select = None;
                                                cx.notify();
                                            }))
                                            .into_any_element()
                                        })
                                        .collect(),
                                        180.,
                                        None,
                                    ))
                                }),
                        )
                    },
                ));
        let page = div()
            .px(px(PAGE_X))
            .pt(px(84.))
            .pb(px(48.))
            .flex()
            .flex_col()
            .gap(px(40.))
            .child(toolbar);
        if let Some(state) = empty_source {
            return page
                .child(div().pt(px(64.)).child(state))
                .into_any_element();
        }
        page.child(self.section("All titles", None, self.title_grid("library-all", all, cx)))
            .when(!genres.is_empty(), |el| {
                el.child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(14.))
                        .child(h2("Categories"))
                        .child(
                            div()
                                .text_size(px(15.))
                                .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                                .text_color(theme::foreground())
                                .child("Genres"),
                        )
                        .child(
                            div()
                                .id("library-genres")
                                .flex()
                                .gap(px(16.))
                                .overflow_x_scroll()
                                .children(genres),
                        ),
                )
            })
            .when(genre_list_empty, |el| {
                el.child(
                    self.section(
                        "Categories",
                        Some(
                            div()
                                .text_size(px(11.))
                                .text_color(theme::muted())
                                .child("Browse by type")
                                .into_any_element(),
                        ),
                        div()
                            .flex()
                            .flex_wrap()
                            .gap(px(14.))
                            .child(self.category_card(
                                "cat-movies",
                                Icon::Film,
                                "Movies",
                                movie_count,
                                theme::warning(),
                                Screen::Movies,
                                cx,
                            ))
                            .child(self.category_card(
                                "cat-shows",
                                Icon::Tv,
                                "TV Shows",
                                show_count,
                                theme::accent(),
                                Screen::Shows,
                                cx,
                            ))
                            .child(self.category_card(
                                "cat-watchlist",
                                Icon::Bookmark,
                                "Watchlist",
                                self.personal.marked(Mark::Watchlist).len(),
                                theme::success(),
                                Screen::Watchlist,
                                cx,
                            ))
                            .child(self.category_card(
                                "cat-favorites",
                                Icon::Heart,
                                "Favorites",
                                self.personal.marked(Mark::Favorite).len(),
                                theme::danger(),
                                Screen::Favorites,
                                cx,
                            ))
                            .child(self.category_card(
                                "cat-collections",
                                Icon::FolderHeart,
                                "Collections",
                                self.personal.collections.len(),
                                theme::segment(),
                                Screen::Collections,
                                cx,
                            )),
                    ),
                )
            })
            .when(!top_cards.is_empty(), |el| {
                el.child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(14.))
                        .child(
                            div()
                                .flex()
                                .items_center()
                                .gap(px(8.))
                                .child(icon(Icon::TrendingUp, 22., theme::accent()))
                                .child(h2("Top 10 in your library")),
                        )
                        .child(
                            div()
                                .id("row-top")
                                .flex()
                                .gap(px(28.))
                                .overflow_x_scroll()
                                .pb(px(24.))
                                .children(top_cards),
                        ),
                )
            })
            .when(!resuming.is_empty(), |el| {
                el.child(
                    self.section(
                        "Continue watching",
                        None,
                        div()
                            .id("lib-continue")
                            .flex()
                            .gap(px(20.))
                            .overflow_x_scroll()
                            .children(resuming),
                    ),
                )
            })
            .into_any_element()
    }
}

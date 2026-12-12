//! Personal screens: a movie's page, search results, the watchlist,
//! favorites and hidden lists, and watch history.

use std::path::PathBuf;

use gpui_kit::{div, prelude::*, px, App, Context, SharedString, Window};

use crate::app::{format_time, PlayerView};
use crate::catalog::{Item, Mark, TitleKey};
use crate::library_ui::{progress_bar, section_title, Screen};
use crate::theme;
use crate::ui::icon::{icon, Icon};

use super::{Field, TitleView};

fn matches(query: &str, haystacks: &[&str]) -> bool {
    let words: Vec<String> = query
        .to_lowercase()
        .split_whitespace()
        .map(String::from)
        .collect();
    let joined = haystacks.join(" ").to_lowercase().replace(['.', '_'], " ");
    !words.is_empty() && words.iter().all(|w| joined.contains(w.as_str()))
}

impl PlayerView {
    pub fn render_movie(
        &self,
        path: &PathBuf,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> gpui_kit::AnyElement {
        let Some(movie) = self.items.iter().find(|i| &i.path == path).cloned() else {
            return div()
                .text_color(theme::muted())
                .child("This movie is no longer in your library.")
                .into_any_element();
        };
        let key = TitleKey::Movie(path.clone());
        let resumable = movie.progress.filter(|p| p.resumable());
        let watched = movie.watched();
        let play_path = path.clone();
        let restart_path = path.clone();
        let toggle_path = path.clone();
        div()
            .flex()
            .gap(px(26.))
            .child(self.poster(movie.poster.clone(), &movie.title, 240., 360.))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .flex_col()
                    .gap(px(11.))
                    .pt(px(10.))
                    .child(
                        div()
                            .text_size(px(29.))
                            .font_weight(gpui_kit::FontWeight::BOLD)
                            .text_color(theme::foreground())
                            .child(movie.title.clone()),
                    )
                    .child(
                        div().text_size(px(12.)).text_color(theme::muted()).child(
                            [
                                movie.year.map(|y| y.to_string()),
                                movie
                                    .progress
                                    .filter(|p| p.duration > 0.0)
                                    .map(|p| format_time(p.duration)),
                                movie.missing.then(|| "File unavailable".to_string()),
                            ]
                            .into_iter()
                            .flatten()
                            .collect::<Vec<_>>()
                            .join(" · "),
                        ),
                    )
                    .when_some(resumable, |el, p| {
                        el.child(
                            div()
                                .flex()
                                .items_center()
                                .gap(px(8.))
                                .child(div().w(px(192.)).child(progress_bar(p.fraction())))
                                .child(div().text_size(px(10.)).text_color(theme::muted()).child(
                                    format!("{} left", format_time(p.duration - p.position)),
                                )),
                        )
                    })
                    .child(
                        div()
                            .flex()
                            .gap(px(8.))
                            .child(
                                self.button(
                                    "movie-play",
                                    resumable.map_or_else(
                                        || "Play".into(),
                                        |progress| {
                                            format!(
                                                "Resume from {}",
                                                format_time(progress.position)
                                            )
                                        },
                                    ),
                                    true,
                                )
                                .on_click(cx.listener(
                                    move |this, _, window, cx| {
                                        this.play_item(play_path.clone(), window, cx)
                                    },
                                )),
                            )
                            .when(resumable.is_some(), |el| {
                                el.child(
                                    self.button("movie-restart", "Start Over", false).on_click(
                                        cx.listener(move |this, _, window, cx| {
                                            this.open_at(&restart_path, Some(0.0), window, cx);
                                        }),
                                    ),
                                )
                            })
                            .child(
                                self.button(
                                    "movie-watched",
                                    if watched {
                                        "Mark Unwatched"
                                    } else {
                                        "Mark Watched"
                                    },
                                    false,
                                )
                                .on_click(cx.listener(
                                    move |this, _, _, cx| {
                                        this.set_item_watched(&toggle_path, !watched);
                                        this.reload_catalog(cx);
                                        cx.notify();
                                    },
                                )),
                            ),
                    )
                    .child(self.title_actions(&key, window, cx))
                    .child(
                        div()
                            .pt(px(6.))
                            .text_size(px(10.))
                            .text_color(theme::muted())
                            .child(path.display().to_string()),
                    ),
            )
            .into_any_element()
    }

    pub fn render_search(&self, window: &Window, cx: &mut Context<Self>) -> gpui_kit::AnyElement {
        let query = self.search_query.trim().to_string();
        let field = self.text_field(
            "search-page",
            Field::Search,
            &self.search_focus,
            &self.search_query,
            "Search your films and shows…",
            window,
            cx,
        );
        let clear: Option<crate::ui::controls::ClearHandler> = (!self.search_query.is_empty())
            .then(|| {
                let view = cx.entity().downgrade();
                let focus = self.search_focus.clone();
                Box::new(move |window: &mut Window, cx: &mut App| {
                    window.focus(&focus, cx);
                    view.update(cx, |this, cx| {
                        this.search_query.clear();
                        cx.notify();
                    })
                    .ok();
                }) as crate::ui::controls::ClearHandler
            });
        let mut page =
            div()
                .flex()
                .flex_col()
                .gap(px(28.))
                .child(crate::ui::controls::search_clearable(
                    field,
                    "search-clear",
                    clear,
                ));
        if query.is_empty() {
            let resuming = self.continue_watching_items(|_| true);
            if !resuming.is_empty() {
                let cards: Vec<gpui_kit::AnyElement> = resuming
                    .iter()
                    .take(12)
                    .map(|i| self.continue_card(i, cx).into_any_element())
                    .collect();
                page = page.child(
                    self.section(
                        "Jump back in",
                        None,
                        div()
                            .id("row-jump")
                            .flex()
                            .gap(px(20.))
                            .overflow_x_scroll()
                            .children(cards),
                    ),
                );
            }
            let mut all: Vec<TitleView> = self
                .visible_shows()
                .iter()
                .map(TitleView::from_show)
                .chain(self.visible_movies().iter().map(TitleView::from_movie))
                .collect();
            all.sort_by_key(|t| std::cmp::Reverse(t.added_at));
            all.truncate(8);
            if !all.is_empty() {
                page = page.child(self.section(
                    "Recently added",
                    Some(self.see_all("search-see-all", Screen::Library, cx)),
                    self.title_grid("search-recent", all, cx),
                ));
            }
            return page.into_any_element();
        }
        // Genre and cast matches from TMDB metadata, like the web search.
        let meta_hit = |key: &TitleKey| {
            self.metas.get(key).is_some_and(|m| {
                let mut hay = vec![m.name.as_str()];
                hay.extend(m.genres.iter().map(String::as_str));
                hay.extend(m.cast.iter().map(|c| c.name.as_str()));
                hay.iter().any(|h| matches(&query, &[h]))
            })
        };
        let movies: Vec<TitleView> = self
            .visible_movies()
            .iter()
            .filter(|m| {
                matches(
                    &query,
                    &[
                        &m.title,
                        &m.path
                            .file_name()
                            .map(|n| n.to_string_lossy().into_owned())
                            .unwrap_or_default(),
                    ],
                ) || meta_hit(&TitleKey::Movie(m.path.clone()))
            })
            .map(TitleView::from_movie)
            .collect();
        let shows = self.visible_shows();
        let show_hits: Vec<TitleView> = shows
            .iter()
            .filter(|s| matches(&query, &[&s.title]) || meta_hit(&TitleKey::Show(s.key.clone())))
            .map(TitleView::from_show)
            .collect();
        let episodes: Vec<Item> = shows
            .iter()
            .flat_map(|s| s.episodes().cloned().collect::<Vec<_>>())
            .filter(|e| {
                let file = e
                    .path
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                let tmdb_name = self
                    .episode_metas
                    .get(&e.path)
                    .and_then(|m| m.name.clone())
                    .unwrap_or_default();
                matches(
                    &query,
                    &[
                        e.episode_title.as_deref().unwrap_or_default(),
                        &tmdb_name,
                        &file,
                    ],
                ) && !matches(&query, &[&e.title])
            })
            .take(40)
            .collect();
        if movies.is_empty() && show_hits.is_empty() && episodes.is_empty() {
            return page.child(crate::shell_ui::empty_state(Icon::Search, "No matches", &format!("Nothing in your library matches “{query}”. Try a title, genre or cast name."), None)).into_any_element();
        }
        if !show_hits.is_empty() {
            page = page.child(section_title("TV Shows")).child(self.title_grid(
                "search-show",
                show_hits,
                cx,
            ));
        }
        if !movies.is_empty() {
            page = page.child(section_title("Movies")).child(self.title_grid(
                "search-movie",
                movies,
                cx,
            ));
        }
        if !episodes.is_empty() {
            let w = self.tile_width();
            let rows: Vec<_> = episodes
                .into_iter()
                .map(|e| {
                    let path = e.path.clone();
                    self.episode_tile(
                        SharedString::from(format!("search-ep-{}", e.id)),
                        &e,
                        w,
                        None,
                        None,
                        cx,
                        move |this, window, cx| this.play_item(path.clone(), window, cx),
                    )
                    .into_any_element()
                })
                .collect();
            page = page.child(section_title("Episodes")).child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap_x(px(20.))
                    .gap_y(px(28.))
                    .children(rows),
            );
        }
        page.into_any_element()
    }

    pub fn render_mark_list(
        &self,
        mark: Mark,
        title: &str,
        empty: &str,
        cx: &mut Context<Self>,
    ) -> gpui_kit::AnyElement {
        let mut keys = self.personal.marked(mark);
        keys.sort_by_key(|k| k.encode());
        let titles: Vec<TitleView> = keys.iter().filter_map(|k| self.title_view(k)).collect();
        let none = titles.is_empty();
        div()
            .flex()
            .flex_col()
            .gap(px(14.))
            .when(none, |el| {
                el.child(crate::shell_ui::empty_state(
                    match mark {
                        Mark::Watchlist => Icon::Bookmark,
                        Mark::Favorite => Icon::Heart,
                        _ => Icon::EyeOff,
                    },
                    &format!("No {} yet", title.to_lowercase()),
                    empty,
                    None,
                ))
            })
            .child(self.title_grid(&format!("list-{title}"), titles, cx))
            .into_any_element()
    }

    pub fn render_history(&self, cx: &mut Context<Self>) -> gpui_kit::AnyElement {
        let count = self.personal.history.len();
        let mut page = div().flex().flex_col().gap(px(18.));
        if count == 0 {
            return page
                .child(crate::shell_ui::empty_state(Icon::Clock, "Nothing watched yet", "Finish a movie or an episode and it appears here, newest first, so you can rewatch it in a click.", None))
                .into_any_element();
        }
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let group_of = |at: i64| match (now - at) / 86400 {
            0 => "Today",
            1 => "Yesterday",
            2..7 => "This week",
            7..31 => "This month",
            _ => "Earlier",
        };
        let mut current: Option<&str> = None;
        let mut group = div().flex().flex_wrap().gap_x(px(20.)).gap_y(px(28.));
        let mut groups: Vec<gpui_kit::AnyElement> = Vec::new();
        let flush = |label: &str, body: gpui_kit::Div| {
            div()
                .flex()
                .flex_col()
                .gap(px(10.))
                .child(
                    div()
                        .text_size(px(13.))
                        .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                        .text_color(theme::muted())
                        .child(label.to_string()),
                )
                .child(body)
                .into_any_element()
        };
        for entry in &self.personal.history {
            let label = group_of(entry.watched_at);
            if current != Some(label) {
                if let Some(prev) = current {
                    groups.push(flush(
                        prev,
                        std::mem::replace(
                            &mut group,
                            div().flex().flex_wrap().gap_x(px(20.)).gap_y(px(28.)),
                        ),
                    ));
                }
                current = Some(label);
            }
            let id = entry.id;
            let path = entry.path.clone();
            let ago = now - entry.watched_at;
            let when = match ago {
                ..60 => "Just now".to_string(),
                60..3600 => format!("{} min ago", ago / 60),
                3600..86400 => format!("{} h ago", ago / 3600),
                86400..172800 => "Yesterday".to_string(),
                _ => format!("{} days ago", ago / 86400),
            };
            let w = self.tile_width();
            let item = self
                .items
                .iter()
                .find(|i| i.path == entry.path)
                .cloned()
                .unwrap_or_else(|| crate::catalog::Item {
                    path: entry.path.clone(),
                    title: entry.title.clone(),
                    ..Default::default()
                });
            let remove = div()
                .id(SharedString::from(format!("history-remove-{id}")))
                .cursor_pointer()
                .relative()
                .child(crate::ui::interact::fill_layer(
                    SharedString::from(format!("history-remove-fill-{id}")),
                    999.,
                    crate::ui::interact::Fill::new(
                        gpui_kit::hsla(0., 0., 0., 0.6),
                        theme::danger(),
                        theme::danger_hover(),
                    ),
                ))
                .size(px(30.))
                .flex()
                .items_center()
                .justify_center()
                .rounded_full()
                .on_click(cx.listener(move |this, _, _, cx| {
                    cx.stop_propagation();
                    this.catalog.remove_history(id);
                    this.reload_catalog(cx);
                    cx.notify();
                }))
                .child(icon(Icon::Trash, 14., gpui_kit::hsla(0., 0., 1., 1.)))
                .into_any_element();
            group = group.child(self.episode_tile(
                SharedString::from(format!("history-{id}")),
                &item,
                w,
                Some(when),
                Some(remove),
                cx,
                move |this, window, cx| this.open_at(&path, Some(0.0), window, cx),
            ));
        }
        if let Some(label) = current {
            groups.push(flush(label, group));
        }
        page = page.children(groups);
        page.into_any_element()
    }
}

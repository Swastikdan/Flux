//! Continue Watching, Next Up and Recently Added in the sidebar layout.

use std::collections::HashSet;
use std::path::PathBuf;

use gpui_kit::{div, prelude::*, px, Context, SharedString};

use crate::app::{format_time, PlayerView};
use crate::catalog::Item;
use crate::theme;
use crate::ui::icon::{icon, Icon};

use super::{progress_bar, section_title, Screen};

impl PlayerView {
    /// Landscape card: Continue Watching / Next Up.
    fn wide_card(&self, item: &Item, caption: String, cx: &mut Context<Self>) -> impl IntoElement {
        let path = item.path.clone();
        let fraction = item.progress.map(|p| p.fraction()).unwrap_or(0.0);
        let remaining = item
            .progress
            .filter(|p| p.duration > 0.0)
            .map(|p| format!("{} left", format_time(p.duration - p.position)));
        div()
            .id(SharedString::from(format!("wide-{}", item.id)))
            .w(px(240.))
            .flex_none()
            .flex()
            .flex_col()
            .gap(px(6.))
            .cursor_pointer()
            .on_click(
                cx.listener(move |this, _, window, cx| this.play_item(path.clone(), window, cx)),
            )
            .child(
                div()
                    .relative()
                    .w(px(240.))
                    .h(px(135.))
                    .rounded(px(theme::RADIUS_LG))
                    .overflow_hidden()
                    .bg(theme::surface_secondary())
                    .border_1()
                    .border_color(theme::border())
                    .when_some(item.poster.clone(), |el, poster| {
                        el.child(crate::assets::artwork_cover(poster, theme::RADIUS_LG))
                    })
                    .child(
                        div()
                            .absolute()
                            .inset_0()
                            .flex()
                            .items_center()
                            .justify_center()
                            .child(
                                div()
                                    .size(px(38.))
                                    .rounded_full()
                                    .bg(gpui_kit::Hsla {
                                        a: 0.55,
                                        ..theme::background()
                                    })
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .child(icon(Icon::Play, 22., theme::foreground())),
                            ),
                    )
                    .when(fraction > 0.0, |el| {
                        el.child(
                            div()
                                .absolute()
                                .left(px(8.))
                                .right(px(8.))
                                .bottom(px(8.))
                                .child(progress_bar(fraction)),
                        )
                    }),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .child(
                        div()
                            .text_size(px(12.))
                            .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                            .text_color(theme::foreground())
                            .truncate()
                            .child(item.title.clone()),
                    )
                    .child(
                        div()
                            .text_size(px(10.))
                            .text_color(theme::muted())
                            .truncate()
                            .child(match remaining {
                                Some(left) if !caption.is_empty() => format!("{caption} · {left}"),
                                Some(left) => left,
                                None => caption,
                            }),
                    ),
            )
    }

    fn row(
        &self,
        id: &'static str,
        title: &str,
        children: Vec<gpui_kit::AnyElement>,
    ) -> impl IntoElement {
        div()
            .flex()
            .flex_col()
            .gap(px(11.))
            .child(section_title(title))
            .child(
                div()
                    .id(id)
                    .flex()
                    .gap(px(13.))
                    .overflow_x_scroll()
                    .pb(px(5.))
                    .children(children),
            )
    }

    pub(super) fn render_home(&self, cx: &mut Context<Self>) -> gpui_kit::AnyElement {
        if self.libraries.is_empty() && self.server_items.is_empty() {
            return self.render_welcome(cx).into_any_element();
        }
        let continue_watching = self.continue_watching_items(|_| true);

        let shows = self.visible_shows();
        let resuming: HashSet<PathBuf> = continue_watching.iter().map(|i| i.path.clone()).collect();
        let mut next_up: Vec<(u64, Item)> = shows
            .iter()
            .filter(|s| s.episodes().any(|e| e.watched()))
            .filter_map(|s| {
                let next = s.next_up()?;
                let last = s
                    .episodes()
                    .filter_map(|e| e.progress.map(|p| p.updated))
                    .max()
                    .unwrap_or(0);
                (!resuming.contains(&next.path)).then(|| (last, next.clone()))
            })
            .collect();
        next_up.sort_by_key(|(updated, _)| std::cmp::Reverse(*updated));

        let mut recent: Vec<(
            i64,
            String,
            String,
            Option<PathBuf>,
            Option<PathBuf>,
            Option<String>,
        )> = Vec::new();
        for movie in self.visible_movies() {
            recent.push((
                movie.added_at,
                movie.title.clone(),
                movie.year.map(|y| y.to_string()).unwrap_or_default(),
                movie.poster.clone(),
                Some(movie.path.clone()),
                None,
            ));
        }
        for show in &shows {
            recent.push((
                show.added_at,
                show.title.clone(),
                format!("{} episodes", show.episodes().count()),
                show.poster.clone(),
                None,
                Some(show.key.clone()),
            ));
        }
        recent.sort_by_key(|r| std::cmp::Reverse(r.0));
        recent.truncate(20);

        let mut page = div().flex().flex_col().gap(px(29.));
        if !continue_watching.is_empty() {
            let cards = continue_watching
                .iter()
                .take(20)
                .map(|i| self.wide_card(i, i.episode_label(), cx).into_any_element())
                .collect();
            page = page.child(self.row("continue", "Continue Watching", cards));
        }
        if !next_up.is_empty() {
            let cards = next_up
                .iter()
                .take(20)
                .map(|(_, i)| self.wide_card(i, i.episode_label(), cx).into_any_element())
                .collect();
            page = page.child(self.row("next-up", "Next Up", cards));
        }
        if !recent.is_empty() {
            let cards = recent
                .into_iter()
                .enumerate()
                .map(|(index, (_, title, subtitle, poster, path, show))| {
                    self.poster_card(
                        format!("recent-{index}"),
                        title,
                        subtitle,
                        poster,
                        0.0,
                        false,
                        cx,
                        move |this, window, cx| {
                            let _ = &window;
                            if let Some(path) = &path {
                                this.screen = Screen::Movie(path.clone());
                                cx.notify();
                            } else if let Some(key) = &show {
                                this.screen = Screen::Show(key.clone());
                                cx.notify();
                            }
                        },
                    )
                    .into_any_element()
                })
                .collect();
            page = page.child(self.row("recent", "Recently Added", cards));
        }
        if self.items.is_empty() {
            let scanning = self.catalog.status.lock().running;
            page = page.child(if scanning {
                crate::ui::empty::EmptyState::new(Icon::Refresh, "Scanning your folders…")
                    .body("Movies and shows appear here as soon as Flux recognizes them.")
                    .tone(crate::ui::empty::EmptyTone::Busy)
            } else {
                crate::ui::empty::EmptyState::new(Icon::Film, "No videos yet")
                    .body("Flux didn't find any video files in your library folders.")
            });
        }
        page.into_any_element()
    }
}

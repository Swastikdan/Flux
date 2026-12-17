//! Pieces shared by title pages: the title hero, the cast and Details
//! panels, and the per-episode context menu.

use std::path::PathBuf;

use gpui_kit::{div, prelude::*, px, AnyElement, Context, Hsla, TestSupportExt as _};

use crate::app::{format_time, PlayerView};
use crate::catalog::{Mark, TitleKey};
use crate::pebbly::client::PebblyStatus;
use crate::theme;
use crate::ui::icon::Icon;

use super::{cover, display_genres, menu_item, PAGE_X};

impl PlayerView {
    pub(super) fn title_hero(
        &self,
        key: &TitleKey,
        title: &str,
        mut meta: Vec<String>,
        image: Option<PathBuf>,
        play: Option<(PathBuf, Option<f64>)>,
        watched: bool,
        on_watched: impl Fn(&mut Self, &mut Context<Self>) + 'static,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let (in_watchlist, favorite, hidden) = (
            self.personal.has(key, Mark::Watchlist),
            self.personal.has(key, Mark::Favorite),
            self.personal.has(key, Mark::Hidden),
        );
        if let Some(status) = self.pebbly.status_for(key, self.metas.get(key)) {
            let label = match status {
                PebblyStatus::WatchLater => "Watch later",
                PebblyStatus::Watching => "Watching",
                PebblyStatus::Done => "Done",
                PebblyStatus::Dropped => "Dropped",
            };
            meta.push(label.into());
        }
        let delete_key = key.clone();
        let (watchlist_key, favorite_key, hide_key, collection_key, rating_key) = (
            key.clone(),
            key.clone(),
            key.clone(),
            key.clone(),
            key.clone(),
        );
        let title = self.display_title(key, title);
        let marker_path = match key {
            TitleKey::Movie(path) => self
                .items
                .iter()
                .any(|item| item.path == *path && !item.missing && item.source.server().is_none())
                .then(|| path.clone()),
            TitleKey::Show(_) => None,
        };
        let actions = div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap(px(10.))
            .when_some(play, |el, (path, resume_at)| {
                let restart = path.clone();
                el.child(
                    self.pill_button(
                        "title-play",
                        Some(Icon::Play),
                        match resume_at {
                            Some(at) => format!("Resume  {}", format_time(at)),
                            None => "Play".into(),
                        },
                        true,
                    )
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.play_item(path.clone(), window, cx)
                    })),
                )
                .when(resume_at.is_some(), |el| {
                    el.child(
                        self.pill_button("title-restart", Some(Icon::Restart), "Start over", false)
                            .on_click(cx.listener(move |this, _, window, cx| {
                                this.open_at(&restart, Some(0.0), window, cx)
                            })),
                    )
                })
            })
            .child(
                self.circle_button("title-watchlist", Icon::Bookmark, in_watchlist)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.catalog.toggle_mark(&watchlist_key, Mark::Watchlist);
                        let meta = this.metas.get(&watchlist_key).cloned();
                        this.pebbly.on_toggle_watchlist(
                            &watchlist_key,
                            !in_watchlist,
                            meta.as_ref(),
                        );
                        this.reload_catalog(cx);
                        cx.notify();
                    })),
            )
            .child(
                self.circle_button("title-favorite", Icon::Star, favorite)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.catalog.toggle_mark(&favorite_key, Mark::Favorite);
                        this.reload_catalog(cx);
                        cx.notify();
                    })),
            )
            .child(
                div()
                    .relative()
                    .child(
                        self.circle_button(
                            "title-more",
                            Icon::Ellipsis,
                            self.open_select == Some("title-more"),
                        )
                        .on_click(cx.listener(|this, _, window, cx| {
                            window.focus(&this.focus_handle(), cx);
                            this.toggle_select("title-more");
                            cx.notify();
                        })),
                    )
                    .when(self.open_select == Some("title-more"), |el| {
                        let mut rows = vec![
                            menu_item(
                                "title-watched",
                                Some(Icon::CircleCheck),
                                if watched {
                                    "Remove from watched"
                                } else {
                                    "Mark as watched"
                                },
                                false,
                            )
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.open_select = None;
                                on_watched(this, cx);
                                this.reload_catalog(cx);
                                cx.notify();
                            }))
                            .into_any_element(),
                            menu_item(
                                "title-hide",
                                Some(Icon::EyeOff),
                                if hidden {
                                    "Unhide"
                                } else {
                                    "Hide from library"
                                },
                                false,
                            )
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.open_select = None;
                                this.catalog.toggle_mark(&hide_key, Mark::Hidden);
                                this.reload_catalog(cx);
                                cx.notify();
                            }))
                            .into_any_element(),
                            menu_item("title-rate", Some(Icon::Star), "Rate title", false)
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.open_select = None;
                                    this.rating_target = Some(rating_key.clone());
                                    cx.notify();
                                }))
                                .into_any_element(),
                            menu_item(
                                "title-collection",
                                Some(Icon::FolderHeart),
                                "Add to collection",
                                false,
                            )
                            .on_click(cx.listener(move |this, _, window, cx| {
                                this.open_select = None;
                                this.collection_picker = true;
                                this.collection_target = Some(collection_key.clone());
                                window.focus(&this.collection_focus.clone(), cx);
                                cx.notify();
                            }))
                            .into_any_element(),
                            menu_item("title-delete", Some(Icon::Trash), "Delete…", false)
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.open_select = None;
                                    this.delete_target = Some(delete_key.clone());
                                    cx.notify();
                                }))
                                .into_any_element(),
                        ];
                        if let Some(path) = marker_path {
                            rows.insert(
                                rows.len() - 1,
                                menu_item(
                                    "movie-edit-markers",
                                    Some(Icon::SkipForward),
                                    "Edit skip markers…",
                                    false,
                                )
                                .on_click(cx.listener(move |this, _, window, cx| {
                                    this.open_marker_editor(path.clone(), window, cx)
                                }))
                                .into_any_element(),
                            );
                        }
                        el.child(crate::ui::menu::popup(rows, 222., None))
                    }),
            );
        div()
            .relative()
            .mx(px(-PAGE_X))
            .mt(px(-84.))
            .h(px(self.hero_height()))
            .overflow_hidden()
            .child(cover(
                self.metas
                    .get(key)
                    .and_then(|m| m.backdrop.clone())
                    .or(image),
            ))
            .child(self.hero_content(key, title, meta, actions, None))
    }

    fn panel(
        &self,
        title: &str,
        icon_name: Option<Icon>,
        body: impl IntoElement,
    ) -> impl IntoElement {
        crate::ui::surface::card()
            .flex_1()
            .child(crate::ui::surface::card_header(
                icon_name,
                title.to_owned(),
                None,
                None,
            ))
            .child(div().p(px(11.)).child(body))
    }

    /// Top cast as a grid: as many columns as fit `width`, `rows` rows.
    fn cast_panel(&self, key: &TitleKey, width: f32, rows: usize) -> Option<AnyElement> {
        let cast = self
            .metas
            .get(key)
            .map(|m| m.cast.clone())
            .filter(|c| !c.is_empty())?;
        const MIN_CELL: f32 = 200.;
        const GAP: f32 = 8.;
        // Panel border, body padding and grid padding.
        let inner = (width - 2. - 2. * 11. - 2. * 11.).max(MIN_CELL);
        let columns = ((inner + GAP) / (MIN_CELL + GAP)).floor().clamp(1., 5.) as usize;
        let cell = (inner - GAP * (columns as f32 - 1.)) / columns as f32;
        let cells = cast.into_iter().take(columns * rows).map(|person| {
            div()
                .w(px(cell))
                .flex()
                .items_center()
                .gap(px(11.))
                .py(px(6.))
                .child(
                    div()
                        .size(px(40.))
                        .flex_none()
                        .rounded_full()
                        .overflow_hidden()
                        .bg(theme::surface_secondary())
                        .relative()
                        .map(|el| match person.photo.clone() {
                            Some(p) => el.child(crate::assets::artwork_cover(p, 20.)),
                            // No photo: a head-and-shoulders silhouette, so the
                            // slot still reads as a person.
                            None => {
                                let tone = Hsla {
                                    a: 0.45,
                                    ..theme::muted()
                                };
                                el.child(
                                    div()
                                        .absolute()
                                        .top(px(9.))
                                        .left(px(13.5))
                                        .size(px(13.))
                                        .rounded_full()
                                        .bg(tone),
                                )
                                .child(
                                    div()
                                        .absolute()
                                        .top(px(25.))
                                        .left(px(9.))
                                        .w(px(22.))
                                        .h(px(11.))
                                        .rounded_t(px(11.))
                                        .bg(tone),
                                )
                            }
                        }),
                )
                .child(
                    div()
                        .min_w_0()
                        .flex()
                        .flex_col()
                        .child(
                            div()
                                .text_size(px(13.))
                                .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                                .text_color(theme::foreground())
                                .truncate()
                                .child(person.name),
                        )
                        .child(
                            div()
                                .text_size(px(11.))
                                .text_color(theme::muted())
                                .truncate()
                                .child(person.role),
                        ),
                )
        });
        let grid = div()
            .px(px(11.))
            .flex()
            .flex_wrap()
            .gap(px(GAP))
            .children(cells);
        Some(self.panel("Top cast", None, grid).into_any_element())
    }

    /// Top cast takes most of the row; Details a quarter beside it, or
    /// both stack on narrow windows.
    pub(super) fn title_info(&self, key: &TitleKey, details: impl IntoElement) -> impl IntoElement {
        const GAP: f32 = 22.;
        let width = self.page_width();
        let wide = width >= 900.;
        let details_w = if wide { (width / 4.).max(260.) } else { width };
        let cast_w = if wide { width - details_w - GAP } else { width };
        // Side by side, both panels share one height: the cast fills as many
        // rows as the Details list is tall (~38 px a fact, ~52 px a cast row).
        let facts = self.detail_count(key);
        let rows = if wide {
            ((facts as f32 * 38.) / 52.).floor().max(2.) as usize
        } else {
            2
        };
        let cast = self.cast_panel(key, cast_w, rows);
        let has_cast = cast.is_some();
        div()
            .flex()
            .when(!wide, |el| el.flex_col())
            .when(wide, |el| el.items_stretch())
            .gap(px(GAP))
            .children(cast.map(|cast| div().min_w_0().flex_1().flex().flex_col().child(cast)))
            .child(
                div()
                    .min_w_0()
                    .flex()
                    .flex_col()
                    .when(wide && has_cast, |el| el.flex_none().w(px(details_w)))
                    .when(!wide || !has_cast, |el| el.w_full())
                    .child(self.panel("Details", Some(Icon::List), details)),
            )
    }

    /// Facts `title_details` shows from TMDB, plus the usual two extras.
    fn detail_count(&self, key: &TitleKey) -> usize {
        let Some(m) = self.metas.get(key) else {
            return 2;
        };
        [
            m.year.is_some(),
            !m.genres.is_empty(),
            m.runtime.is_some(),
            m.certification.is_some(),
            m.rating.is_some_and(|r| r > 0.),
        ]
        .into_iter()
        .filter(|b| *b)
        .count()
            + 2
    }

    /// Title facts for the Details panel: TMDB fields first, then `extra`.
    pub(super) fn title_details(
        &self,
        key: &TitleKey,
        extra: Vec<(&str, String)>,
    ) -> impl IntoElement {
        let meta = self.metas.get(key);
        let mut rows: Vec<(&str, String)> = Vec::new();
        if let Some(m) = meta {
            if let Some(y) = m.year {
                rows.push(("Released", y.to_string()));
            }
            if !m.genres.is_empty() {
                rows.push((
                    "Genres",
                    display_genres(&m.genres).collect::<Vec<_>>().join(", "),
                ));
            }
            if let Some(r) = m.runtime {
                rows.push(("Runtime", format!("{r} min")));
            }
            if let Some(c) = m.certification.clone() {
                rows.push(("Rated", c));
            }
            if let Some(r) = m.rating.filter(|r| *r > 0.0) {
                rows.push(("TMDB rating", format!("{r:.1} / 10")));
            }
        }
        rows.extend(extra.into_iter().filter(|(_, v)| !v.is_empty()));
        div()
            .flex()
            .flex_col()
            .children(rows.into_iter().map(|(l, v)| Self::detail_row(l, v)))
    }

    fn detail_row(label: &str, value: String) -> impl IntoElement {
        // Label and value share a line; a long value wraps under its label.
        div()
            .flex()
            .flex_wrap()
            .items_baseline()
            .justify_between()
            .gap_x(px(16.))
            .gap_y(px(2.))
            .px(px(11.))
            .py(px(9.))
            .child(
                div()
                    .flex_none()
                    .text_size(px(12.))
                    .text_color(theme::muted())
                    .child(label.to_string()),
            )
            .child(
                div()
                    .min_w_0()
                    .text_size(px(13.))
                    .text_color(theme::foreground())
                    .text_right()
                    .child(value),
            )
    }

    pub(super) fn render_episode_menu(&self, cx: &mut Context<Self>) -> Option<impl IntoElement> {
        let (path, position) = self.episode_menu.as_ref()?;
        let item = self.items.iter().find(|item| &item.path == path)?;
        let play = path.clone();
        let watch = path.clone();
        let watched = item.watched();
        let resume = item.progress.is_some_and(|progress| progress.resumable());
        let mut rows = Vec::new();
        if !item.missing {
            let label = if resume {
                "Continue watching"
            } else if watched {
                "Play again"
            } else {
                "Play"
            };
            rows.push(
                menu_item("episode-play", Some(Icon::Play), label, false)
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.play_item(play.clone(), window, cx)
                    }))
                    .into_any_element(),
            );
        }
        rows.push(
            menu_item(
                "episode-watched",
                Some(Icon::CircleCheck),
                if watched {
                    "Remove from watched"
                } else {
                    "Mark as watched"
                },
                false,
            )
            .on_click(cx.listener(move |this, _, _, cx| {
                this.set_item_watched(&watch, !watched);
                this.episode_menu = None;
                this.reload_catalog(cx);
                cx.notify();
            }))
            .into_any_element(),
        );
        if !watched && item.progress.is_some_and(|progress| progress.position > 0.) {
            let path = path.clone();
            rows.push(
                menu_item(
                    "episode-clear",
                    Some(Icon::Restart),
                    "Clear watch progress",
                    false,
                )
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.set_item_watched(&path, false);
                    this.episode_menu = None;
                    this.reload_catalog(cx);
                    cx.notify();
                }))
                .into_any_element(),
            );
        }
        if !item.missing && item.source.server().is_none() {
            let path = path.clone();
            rows.push(
                menu_item(
                    "episode-edit-markers",
                    Some(Icon::SkipForward),
                    "Edit skip markers…",
                    false,
                )
                .on_click(cx.listener(move |this, _, window, cx| {
                    this.open_marker_editor(path.clone(), window, cx)
                }))
                .into_element()
                .test_support()
                .into_any_element(),
            );
        }
        Some(crate::ui::menu::popup(rows, 232., Some(*position)))
    }

    pub(super) fn episode_context(
        &self,
        card: gpui_kit::Stateful<gpui_kit::Div>,
        path: PathBuf,
        cx: &mut Context<Self>,
    ) -> gpui_kit::Stateful<gpui_kit::Div> {
        card.on_mouse_down(
            gpui_kit::MouseButton::Right,
            cx.listener(move |this, event: &gpui_kit::MouseDownEvent, window, cx| {
                cx.stop_propagation();
                window.focus(&this.focus_handle(), cx);
                this.open_select = None;
                this.episode_menu = Some((path.clone(), event.position));
                cx.notify();
            }),
        )
    }
}

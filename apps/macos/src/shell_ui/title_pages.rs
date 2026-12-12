//! Full show and movie pages, composed from the title hero, episodes and
//! the info panels in `title`.

use std::path::PathBuf;

use gpui_kit::{div, prelude::*, px, AnyElement, Context, SharedString};

use crate::app::PlayerView;
use crate::catalog::TitleKey;
use crate::personal_ui::TitleView;
use crate::theme;
use crate::ui::icon::{icon, Icon};

use super::{badge, cover_r, empty_state, h2, menu_item, PAGE_X};

impl PlayerView {
    pub fn render_show_page(&self, key: &str, cx: &mut Context<Self>) -> AnyElement {
        let Some(show) = self.shows().into_iter().find(|s| s.key == key) else {
            return self.empty_page(empty_state(
                Icon::Tv,
                "Show not found",
                "This show is no longer in your library.",
                None,
            ));
        };
        let title_key = TitleKey::Show(show.key.clone());
        let next = show.next_up().cloned();
        let seasons: Vec<u32> = show.seasons.keys().copied().collect();
        let season = self
            .selected_season
            .filter(|s| seasons.contains(s))
            .or_else(|| next.as_ref().and_then(|n| n.season))
            .or(seasons.first().copied())
            .unwrap_or(0);
        let all_watched = show.unwatched() == 0;
        let paths: Vec<PathBuf> = show.episodes().map(|e| e.path.clone()).collect();
        let tm = self.metas.get(&title_key);
        let meta = vec![
            tm.and_then(|m| m.year)
                .map(|y| y.to_string())
                .unwrap_or_default(),
            tm.and_then(|m| m.runtime)
                .map(|r| format!("{r} min"))
                .unwrap_or_default(),
            tm.and_then(|m| m.certification.clone()).unwrap_or_default(),
            format!(
                "{} season{}",
                seasons.iter().filter(|s| **s > 0).count(),
                if seasons.len() == 1 { "" } else { "s" }
            ),
            "TV Show".into(),
        ];
        let hero = self.title_hero(
            &title_key,
            &show.title,
            meta,
            show.backdrop.clone().or(show.poster.clone()),
            next.as_ref().map(|n| {
                (
                    n.path.clone(),
                    n.progress.filter(|p| p.resumable()).map(|p| p.position),
                )
            }),
            all_watched,
            move |this, _| {
                this.set_items_watched(&paths, !all_watched);
            },
            cx,
        );

        let season_name = |s: u32| {
            if s == 0 {
                "Extras".to_string()
            } else {
                format!("Season {s}")
            }
        };
        let season_open = self.open_select == Some("season");
        let season_picker =
            crate::ui::menu::select_trigger("season-picker", season_name(season), season_open)
                .h(px(44.))
                .w(px(148.))
                .px(px(16.))
                .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                .on_click(cx.listener(|this, _, window, cx| {
                    window.focus(&this.focus_handle(), cx);
                    this.toggle_select("season");
                    cx.notify();
                }))
                .when(season_open && seasons.len() > 1, |el| {
                    el.child(crate::ui::menu::popup(
                        seasons
                            .iter()
                            .map(|s| {
                                let s = *s;
                                menu_item(format!("season-{s}"), None, season_name(s), s == season)
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.selected_season = Some(s);
                                        this.open_select = None;
                                        cx.notify();
                                    }))
                                    .into_any_element()
                            })
                            .collect(),
                        200.,
                        None,
                    ))
                });

        // Episodes take the full width; cast and details follow below, so a
        // short season leaves no empty column beside a tall cast list.
        let episode_width = self.page_width();
        let columns = ((episode_width + 24.) / 244.).floor().clamp(2., 4.);
        let card_w = ((episode_width - (columns - 1.) * 24.) / columns).floor();
        let season_eps = show.seasons.get(&season).cloned().unwrap_or_default();
        let episode_count = season_eps.len();
        let runtime = self.metas.get(&title_key).and_then(|m| m.runtime);
        let mut episodes = div().flex().flex_wrap().gap_x(px(24.)).gap_y(px(36.));
        for episode in season_eps {
            let play = episode.path.clone();
            let menu_path = episode.path.clone();
            let watched = episode.watched();
            let progress = episode
                .progress
                .filter(|p| p.position > 0.0 && !watched && p.duration > 0.0);
            let em = self
                .episode_metas
                .get(&episode.path)
                .cloned()
                .unwrap_or_default();
            let show_art = self
                .metas
                .get(&title_key)
                .and_then(|m| m.backdrop.clone())
                .or(show.backdrop.clone());
            let number = episode.episode.unwrap_or(0);
            let name = em
                .name
                .clone()
                .or(episode.episode_title.clone())
                .unwrap_or_else(|| format!("Episode {number}"));
            let minutes = episode
                .progress
                .filter(|p| p.duration > 0.0)
                .map(|p| (p.duration / 60.).round() as u32)
                .or(runtime);
            let group = SharedString::from(format!("ep-{}", episode.id));
            episodes = episodes.child(
                self.episode_context(
                    div()
                        .id(SharedString::from(format!("episode-{}", episode.id)))
                        .group(group.clone())
                        .w(px(card_w))
                        .flex_none()
                        .flex()
                        .flex_col()
                        .gap(px(10.))
                        .cursor_pointer()
                        .on_click(cx.listener(move |this, _, window, cx| {
                            this.play_item(play.clone(), window, cx)
                        })),
                    episode.path.clone(),
                    cx,
                )
                .child(
                    div()
                        .relative()
                        .w(px(card_w))
                        .h(px(card_w * 0.5625))
                        .child(
                            self.lift(
                                group.clone(),
                                card_w,
                                card_w * 0.5625,
                                theme::RADIUS_LG,
                                crate::ui::artwork::FrameTone::Page,
                                div().child(cover_r(
                                    em.still
                                        .clone()
                                        .or(episode.backdrop.clone())
                                        .or(show_art)
                                        .or(episode.poster.clone()),
                                    theme::RADIUS_LG,
                                )),
                                cx,
                            ),
                        )
                        .child(
                            div()
                                .absolute()
                                .inset_0()
                                .rounded(px(theme::RADIUS_LG))
                                .flex()
                                .items_center()
                                .justify_center()
                                .bg(gpui_kit::hsla(0., 0., 0., 0.35))
                                .opacity(0.)
                                .group_hover(group.clone(), |s| s.opacity(1.))
                                .child(
                                    div()
                                        .size(px(48.))
                                        .rounded_full()
                                        .bg(gpui_kit::hsla(0., 0., 1., 0.92))
                                        .flex()
                                        .items_center()
                                        .justify_center()
                                        .child(icon(
                                            Icon::Play,
                                            22.,
                                            gpui_kit::hsla(0., 0., 0., 1.),
                                        )),
                                ),
                        )
                        .when_some(progress, |el, p| {
                            let left = ((p.duration - p.position) / 60.).ceil().max(1.) as u32;
                            el.child(
                                div()
                                    .absolute()
                                    .right(px(8.))
                                    .bottom(px(12.))
                                    .child(badge(format!("{left} min left"))),
                            )
                            .child(
                                div()
                                    .absolute()
                                    .left_0()
                                    .right_0()
                                    .bottom_0()
                                    .h(px(4.))
                                    .bg(gpui_kit::hsla(0., 0., 1., 0.3))
                                    .child(
                                        div()
                                            .h_full()
                                            .w(gpui_kit::relative(p.fraction() as f32))
                                            .bg(gpui_kit::hsla(0., 0., 1., 1.)),
                                    ),
                            )
                        })
                        .child(crate::ui::artwork::hover_veil(
                            group.clone(),
                            theme::RADIUS_LG,
                        )),
                )
                .child(
                    div()
                        .text_size(px(17.))
                        .font_weight(gpui_kit::FontWeight::BOLD)
                        .text_color(theme::foreground())
                        .truncate()
                        .group_hover(group.clone(), |s| s.text_color(theme::accent()))
                        .child(format!("{number}. {name}")),
                )
                .when_some(em.overview.clone().filter(|o| !o.is_empty()), |el, o| {
                    el.child(
                        div()
                            .text_size(px(14.))
                            .line_height(px(20.))
                            .text_color(theme::muted())
                            .line_clamp(2)
                            .text_ellipsis()
                            .child(o),
                    )
                })
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(12.))
                        .text_size(px(13.))
                        .text_color(theme::muted())
                        .when_some(minutes, |el, m| el.child(format!("{m}min")))
                        .when(watched, |el| {
                            el.child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap(px(5.))
                                    .child(icon(Icon::CircleCheck, 14., theme::foreground()))
                                    .child("Watched"),
                            )
                        })
                        .child(div().flex_1())
                        .child(
                            crate::ui::button::Button::icon_only(
                                format!("episode-more-{}", episode.id),
                                Icon::Ellipsis,
                            )
                            .small()
                            .build()
                            .tooltip("Episode options")
                            .on_click(cx.listener(
                                move |this, event: &gpui_kit::ClickEvent, window, cx| {
                                    cx.stop_propagation();
                                    window.focus(&this.focus_handle(), cx);
                                    this.open_select = None;
                                    this.episode_menu = Some((menu_path.clone(), event.position()));
                                    cx.notify();
                                },
                            )),
                        ),
                ),
            );
        }

        let details = self.title_details(
            &title_key,
            vec![
                (
                    "Seasons",
                    seasons.iter().filter(|s| **s > 0).count().to_string(),
                ),
                ("Episodes", show.episodes().count().to_string()),
            ],
        );

        let others: Vec<_> = self
            .visible_shows()
            .iter()
            .filter(|s| s.key != show.key)
            .take(6)
            .map(TitleView::from_show)
            .collect();

        let season_header = div()
            .flex()
            .flex_col()
            .gap(px(20.))
            .child(if seasons.len() > 1 {
                season_picker.into_any_element()
            } else {
                h2(season_name(season)).into_any_element()
            })
            .child(
                div()
                    .text_size(px(16.))
                    .text_color(theme::muted())
                    .child(format!(
                        "{episode_count} episode{}",
                        if episode_count == 1 { "" } else { "s" }
                    )),
            );
        let body = div()
            .flex()
            .flex_col()
            .gap(px(29.))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(20.))
                    .child(season_header)
                    .child(episodes),
            )
            .child(self.title_info(&title_key, details));
        div()
            .px(px(PAGE_X))
            .pt(px(84.))
            .pb(px(48.))
            .flex()
            .flex_col()
            .gap(px(29.))
            .child(hero)
            .child(body)
            .when(!others.is_empty(), |el| {
                el.child(self.section("More like this", None, self.title_grid("more", others, cx)))
            })
            .into_any_element()
    }

    pub fn render_movie_page(&self, path: &PathBuf, cx: &mut Context<Self>) -> AnyElement {
        let Some(movie) = self.items.iter().find(|i| &i.path == path).cloned() else {
            return self.empty_page(empty_state(
                Icon::Film,
                "Movie not found",
                "This movie is no longer in your library.",
                None,
            ));
        };
        let key = TitleKey::Movie(path.clone());
        let watched = movie.watched();
        let toggle = path.clone();
        let meta = vec![
            movie.year.map(|y| y.to_string()).unwrap_or_default(),
            self.metas
                .get(&TitleKey::Movie(path.clone()))
                .and_then(|m| m.runtime)
                .map(|r| format!("{r} min"))
                .or(movie
                    .progress
                    .filter(|p| p.duration > 0.0)
                    .map(|p| format!("{} min", (p.duration / 60.0).round())))
                .unwrap_or_default(),
            self.metas
                .get(&TitleKey::Movie(path.clone()))
                .and_then(|m| m.certification.clone())
                .unwrap_or_default(),
            "Movie".into(),
            if movie.missing {
                "File unavailable".into()
            } else {
                String::new()
            },
        ];
        let hero = self.title_hero(
            &key,
            &movie.title,
            meta,
            movie.backdrop.clone().or(movie.poster.clone()),
            Some((
                path.clone(),
                movie.progress.filter(|p| p.resumable()).map(|p| p.position),
            )),
            watched,
            move |this, _| this.set_item_watched(&toggle, !watched),
            cx,
        );
        let size = std::fs::metadata(path)
            .map(|m| format!("{:.2} GB", m.len() as f64 / 1e9))
            .unwrap_or_default();
        let details = self.title_details(&key, vec![("Size", size)]);
        let others: Vec<_> = self
            .visible_movies()
            .iter()
            .filter(|m| &m.path != path)
            .take(6)
            .map(TitleView::from_movie)
            .collect();
        div()
            .px(px(PAGE_X))
            .pt(px(84.))
            .pb(px(48.))
            .flex()
            .flex_col()
            .gap(px(29.))
            .child(hero)
            .child(self.title_info(&key, details))
            .when(!others.is_empty(), |el| {
                el.child(self.section(
                    "More like this",
                    None,
                    self.title_grid("more-movies", others, cx),
                ))
            })
            .into_any_element()
    }
}

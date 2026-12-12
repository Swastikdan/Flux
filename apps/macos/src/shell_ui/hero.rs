//! The Home hero carousel (which titles are featured, auto-advance, the
//! slide itself) and the responsive page metrics derived from the window.

use std::time::{Duration, Instant};

use gpui_kit::{
    div, linear_color_stop, linear_gradient, prelude::*, px, Animation, AnimationExt, AnyElement,
    Context, ObjectFit, SharedString,
};

use crate::app::PlayerView;
use crate::catalog::{Mark, TitleKey};
use crate::library_ui::Screen;
use crate::theme;
use crate::ui::icon::{icon, Icon};
use crate::ui::motion::MotionSpec;

use super::{cover, display_genres, hero_fade, ink, snow, Hero, PAGE_X};

/// How long a Home hero slide stays before the carousel advances.
const HERO_INTERVAL: Duration = Duration::from_secs(8);

impl PlayerView {
    pub fn heroes(&self) -> Vec<Hero> {
        let mut heroes: Vec<Hero> = Vec::new();
        let resuming = self.continue_watching_items(|_| true);
        let tv = self.tv_library_ids();
        for item in resuming {
            let key = if item.season.is_some() || tv.contains(&item.library_id) {
                TitleKey::Show(item.show_key())
            } else {
                TitleKey::Movie(item.path.clone())
            };
            if self.hidden(&key) || heroes.iter().any(|h| h.key == key) {
                continue;
            }
            let code = match (item.season, item.episode) {
                (Some(s), Some(e)) => format!("S{s:02}E{e:02}"),
                _ => String::new(),
            };
            heroes.push(Hero {
                key,
                title: item.title.clone(),
                meta: vec![
                    code,
                    item.year.map(|y| y.to_string()).unwrap_or_default(),
                    if item.season.is_some() {
                        "TV Show".into()
                    } else {
                        "Movie".into()
                    },
                ],
                image: item.backdrop.clone().or(item.poster.clone()),
                play: item.path.clone(),
                resume: true,
                progress: item.progress,
                genres: Vec::new(),
                logo: None,
            });
        }
        let mut recent: Vec<Hero> = Vec::new();
        for show in self.visible_shows() {
            if let Some(next) = show.next_up() {
                recent.push(Hero {
                    key: TitleKey::Show(show.key.clone()),
                    title: show.title.clone(),
                    meta: vec![
                        format!("{} episodes", show.episodes().count()),
                        "TV Show".into(),
                    ],
                    image: show.backdrop.clone().or(show.poster.clone()),
                    play: next.path.clone(),
                    resume: false,
                    progress: None,
                    genres: Vec::new(),
                    logo: None,
                });
            }
        }
        for movie in self.visible_movies() {
            if !movie.watched() {
                recent.push(Hero {
                    key: TitleKey::Movie(movie.path.clone()),
                    title: movie.title.clone(),
                    meta: vec![
                        movie.year.map(|y| y.to_string()).unwrap_or_default(),
                        "Movie".into(),
                    ],
                    image: movie.backdrop.clone().or(movie.poster.clone()),
                    play: movie.path.clone(),
                    resume: false,
                    progress: None,
                    genres: Vec::new(),
                    logo: None,
                });
            }
        }
        for hero in recent {
            if heroes.len() >= 5 {
                break;
            }
            if !heroes.iter().any(|h| h.key == hero.key) {
                heroes.push(hero);
            }
        }
        for hero in &mut heroes {
            if let Some(meta) = self.metas.get(&hero.key) {
                if !meta.name.is_empty() {
                    hero.title = meta.name.clone();
                }
                hero.genres = display_genres(&meta.genres).collect();
                hero.logo = meta.logo.clone();
                if meta.backdrop.is_some() {
                    hero.image = meta.backdrop.clone();
                }
                let kind = hero.meta.last().cloned().unwrap_or_default();
                let code = if hero.resume {
                    hero.meta.first().cloned().unwrap_or_default()
                } else {
                    String::new()
                };
                hero.meta = vec![
                    code,
                    meta.year.map(|y| y.to_string()).unwrap_or_default(),
                    kind,
                ];
            }
        }
        heroes
    }

    /// Advances the carousel; called from the UI tick.
    pub fn tick_hero(&mut self) -> bool {
        if self.screen != Screen::Home
            || self.hero_paused
            || self.hero_since.elapsed() <= HERO_INTERVAL
        {
            return false;
        }
        let count = self.heroes().len().max(1);
        let previous = self.hero_index;
        self.hero_prev = Some(previous);
        self.hero_index = (previous + 1) % count;
        self.hero_since = Instant::now();
        self.hero_index != previous
    }

    pub(super) fn render_hero(&self, cx: &mut Context<Self>) -> Option<impl IntoElement> {
        let heroes = self.heroes();
        let hero_h = self.hero_height();
        let count = heroes.len();
        let index = self.hero_index % count.max(1);
        let hero = heroes.get(index)?.clone();
        let previous = self
            .hero_prev
            .filter(|p| *p != index && *p < count)
            .and_then(|p| heroes.get(p).cloned());
        let in_watchlist = self.personal.has(&hero.key, Mark::Watchlist);
        let (play, details, mark) = (hero.play.clone(), hero.key.clone(), hero.key.clone());
        let go = |this: &mut Self, to: usize| {
            if to != this.hero_index {
                this.hero_prev = Some(this.hero_index);
                this.hero_index = to;
            }
            this.hero_since = Instant::now();
        };
        let arrow = |id: &'static str, name: Icon, step: isize| {
            div()
                .id(id)
                .size(px(40.))
                .rounded_full()
                .flex()
                .items_center()
                .justify_center()
                .cursor_pointer()
                .relative()
                .child(crate::ui::interact::fill_layer(
                    SharedString::from(format!("{id}-fill")),
                    999.,
                    crate::ui::interact::Fill::new(ink(0.25), ink(0.55), ink(0.7)),
                ))
                .border_1()
                .border_color(snow(0.15))
                .on_click(cx.listener(move |this, _, _, cx| {
                    let count = this.heroes().len().max(1) as isize;
                    let to = ((this.hero_index as isize + step).rem_euclid(count)) as usize;
                    go(this, to);
                    cx.notify();
                }))
                .child(icon(name, 22., snow(0.85)))
        };
        // hero-copy-in: each child rises 12px and fades in over 700ms with a
        // 60ms stagger, keyed by slide so it replays on every change.
        let rise = move |child: AnyElement, n: usize| {
            let delay = Duration::from_millis(60 * n as u64);
            div().relative().child(child).with_animations(
                SharedString::from(format!("hero-copy-{index}-{n}")),
                vec![
                    Animation::new(delay.max(Duration::from_millis(1))).with_easing(|_| 0.),
                    MotionSpec::hero().animation(),
                ],
                |el, step, t| {
                    let t = if step == 0 { 0. } else { t };
                    el.opacity(t).top(px(12. * (1. - t)))
                },
            )
        };
        let mut copy: Vec<AnyElement> = Vec::new();
        if !hero.genres.is_empty() {
            copy.push(
                div()
                    .flex()
                    .gap(px(8.))
                    .children(hero.genres.iter().map(|g| {
                        div()
                            .h(px(28.))
                            .px(px(12.))
                            .flex()
                            .items_center()
                            .rounded_full()
                            .border_1()
                            .border_color(snow(0.16))
                            .bg(ink(0.35))
                            .text_size(px(11.))
                            .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                            .text_color(snow(0.88))
                            .child(g.clone())
                    }))
                    .into_any_element(),
            );
        }
        let compact = f32::from(self.viewport.height) < 530.;
        copy.push(match hero.logo.clone() {
            Some(logo) => div()
                .h(px(if compact { 64. } else { 96. }))
                .max_w(px(380.))
                .py(px(4.))
                .flex()
                .items_end()
                .child(
                    crate::assets::artwork_image(logo, 380., if compact { 64. } else { 96. })
                        .h_full()
                        .max_w(px(380.))
                        .object_fit(ObjectFit::Contain),
                )
                .into_any_element(),
            // Without a logo the title is set in type, sized to sit where a
            // logo would (about its height), not as a shouting headline.
            None => div()
                .max_w(px(560.))
                .truncate()
                .text_size(px(if compact { 26. } else { 34. }))
                .line_height(px(if compact { 30. } else { 40. }))
                .font_weight(gpui_kit::FontWeight::BOLD)
                .text_color(snow(1.))
                .child(hero.title.clone())
                .into_any_element(),
        });
        copy.push(
            div()
                .flex()
                .items_center()
                .gap(px(9.))
                .text_size(px(13.))
                .font_weight(gpui_kit::FontWeight::MEDIUM)
                .text_color(snow(0.72))
                .children(
                    hero.meta
                        .iter()
                        .filter(|m| !m.is_empty())
                        .enumerate()
                        .map(|(i, m)| {
                            let bold = i == 0 && hero.resume;
                            div()
                                .flex()
                                .items_center()
                                .gap(px(9.))
                                .when(i > 0, |el| {
                                    el.child(div().size(px(3.)).rounded_full().bg(snow(0.36)))
                                })
                                .child(
                                    div()
                                        .when(bold, |el| {
                                            el.font_weight(gpui_kit::FontWeight::SEMIBOLD)
                                                .text_color(snow(1.))
                                        })
                                        .child(m.clone()),
                                )
                        }),
                )
                .into_any_element(),
        );
        copy.push(
            div()
                .pt(px(10.))
                .flex()
                .gap(px(10.))
                .child(self.hero_play_button(&hero).px(px(22.)).on_click(
                    cx.listener(move |this, _, window, cx| {
                        this.play_item(play.clone(), window, cx)
                    }),
                ))
                .child(
                    self.pill_button("hero-details", None, "Details", false)
                        .on_click(cx.listener(move |this, _, _, cx| this.open_title(&details, cx))),
                )
                .child(
                    self.circle_button("hero-bookmark", Icon::Bookmark, in_watchlist)
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.catalog.toggle_mark(&mark, Mark::Watchlist);
                            this.reload_catalog(cx);
                            cx.notify();
                        })),
                )
                .into_any_element(),
        );
        let dots = (count > 1).then(|| {
            div()
                .absolute()
                .left(px(PAGE_X))
                .bottom(px(30.))
                .flex()
                .items_center()
                .gap(px(8.))
                .child(
                    div()
                        .id("hero-pause")
                        .mr(px(4.))
                        .size(px(28.))
                        .rounded_full()
                        .flex()
                        .items_center()
                        .justify_center()
                        .cursor_pointer()
                        .border_1()
                        .border_color(snow(0.15))
                        .relative()
                        .child(crate::ui::interact::fill_layer(
                            "hero-pause-fill",
                            999.,
                            crate::ui::interact::Fill::new(ink(0.3), ink(0.55), ink(0.7)),
                        ))
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.hero_paused = !this.hero_paused;
                            this.hero_since = Instant::now();
                            cx.notify();
                        }))
                        .child(icon(
                            if self.hero_paused {
                                Icon::Play
                            } else {
                                Icon::Pause
                            },
                            12.,
                            snow(0.8),
                        )),
                )
                .children((0..count).map(|i| {
                    let active = i == index;
                    let was_active = self.hero_prev == Some(i);
                    // Dot width eases 300ms between 8 (dot) and 20 (pill).
                    div()
                        .id(SharedString::from(format!("hero-dot-{i}")))
                        .h(px(6.))
                        .rounded_full()
                        .cursor_pointer()
                        .bg(if active { snow(1.) } else { snow(0.4) })
                        .on_click(cx.listener(move |this, _, _, cx| {
                            go(this, i);
                            cx.notify();
                        }))
                        .with_animation(
                            SharedString::from(format!("hero-dot-{i}-{index}")),
                            MotionSpec::slow().animation(),
                            move |el, t| {
                                let w = if active {
                                    8. + 12. * t
                                } else if was_active {
                                    20. - 12. * t
                                } else {
                                    8.
                                };
                                el.w(px(w))
                            },
                        )
                }))
        });
        let copy: Vec<_> = copy
            .into_iter()
            .enumerate()
            .map(|(n, c)| rise(c, n))
            .collect();
        Some(
            div()
                .relative()
                .w_full()
                .h(px(hero_h))
                .overflow_hidden()
                .bg(theme::background())
                .when_some(previous.map(|p| p.image), |el, image| {
                    el.child(cover(image))
                })
                // Crossfade: the incoming slide fades in over the outgoing one.
                .child(
                    div()
                        .absolute()
                        .inset_0()
                        .child(cover(hero.image.clone()))
                        .with_animation(
                            SharedString::from(format!("hero-crossfade-{index}")),
                            MotionSpec::hero().animation(),
                            |el, t| el.opacity(t),
                        ),
                )
                // `.hero-scrim`: left-to-right legibility wash, a light top
                // band under the nav and a deep fade into the page.
                .child(div().absolute().inset_0().bg(linear_gradient(
                    90.,
                    linear_color_stop(ink(0.78), 0.),
                    linear_color_stop(ink(0.0), 0.62),
                )))
                .child(
                    div()
                        .absolute()
                        .left_0()
                        .right_0()
                        .top_0()
                        .h(px(150.))
                        .bg(linear_gradient(
                            180.,
                            linear_color_stop(ink(0.5), 0.),
                            linear_color_stop(ink(0.0), 1.),
                        )),
                )
                .child(hero_fade())
                .child(
                    div()
                        .absolute()
                        .left(px(PAGE_X))
                        .right(px(PAGE_X))
                        .bottom(px(if compact { 66. } else { 88. }))
                        .max_w(px(704.))
                        .flex()
                        .flex_col()
                        .gap(px(16.))
                        .children(copy),
                )
                .children(dots)
                // Prev/next sit bottom-right, level with the dots, so the copy
                // can share the page's left edge without an arrow over it.
                .when(count > 1, |el| {
                    el.child(
                        div()
                            .absolute()
                            .right(px(PAGE_X))
                            .bottom(px(24.))
                            .flex()
                            .gap(px(8.))
                            .child(arrow("hero-prev", Icon::ChevronLeft, -1))
                            .child(arrow("hero-next", Icon::ChevronRight, 1)),
                    )
                }),
        )
    }

    /// Keep playback actions above the fold in short tiled windows.
    pub fn hero_height(&self) -> f32 {
        let h = f32::from(self.viewport.height);
        (h * 0.68).clamp(if h < 530. { 370. } else { 440. }, 832.)
    }

    /// Usable page width (window minus page gutters), for responsive rows.
    pub fn page_width(&self) -> f32 {
        let w = f32::from(self.viewport.width);
        (if w > 100. { w } else { 1280. }) - 2. * PAGE_X
    }

    /// Landscape card width: ~4.3 cards per row like the web app.
    pub fn wide_card_width(&self) -> f32 {
        ((self.page_width() - 3. * 20.) / 4.15).clamp(220., 460.)
    }
}

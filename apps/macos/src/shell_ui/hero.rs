//! The Home hero carousel (which titles are featured, auto-advance, the
//! slide itself) and the responsive page metrics derived from the window.

use std::time::{Duration, Instant};

use gpui_kit::{
    div, linear_color_stop, linear_gradient, prelude::*, px, AnimationExt, Context, Div, ObjectFit,
    SharedString,
};

use crate::app::PlayerView;
use crate::catalog::{Mark, TitleKey};
use crate::library_ui::Screen;
use crate::theme;
use crate::ui::motion::MotionSpec;
use crate::ui::{button::Button, icon::Icon};

use super::{cover, display_genres, dot_join, hero_fade, ink, snow, Hero, PAGE_X};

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
        let narrow = self.page_width() < 700.;
        let arrow = |id: &'static str, name: Icon, step: isize| {
            Button::icon_only(id, name)
                .media(false)
                .icon_size(if narrow { 18. } else { 22. })
                .build_div()
                .size(px(if narrow { 32. } else { 40. }))
                .on_click(cx.listener(move |this, _, _, cx| {
                    let count = this.heroes().len().max(1) as isize;
                    let to = ((this.hero_index as isize + step).rem_euclid(count)) as usize;
                    go(this, to);
                    cx.notify();
                }))
        };
        let actions = div()
            .flex()
            .items_center()
            .gap(px(10.))
            .child(self.hero_play_button(&hero).px(px(22.)).on_click(
                cx.listener(move |this, _, window, cx| this.play_item(play.clone(), window, cx)),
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
            );
        let controls = (count > 1).then(|| {
            let limit = if narrow { 3 } else { 5 };
            let first = index
                .saturating_sub(limit / 2)
                .min(count.saturating_sub(limit));
            div()
                .flex()
                .items_center()
                .gap(px(if narrow { 4. } else { 8. }))
                .child(
                    Button::icon_only(
                        "hero-pause",
                        if self.hero_paused {
                            Icon::Play
                        } else {
                            Icon::Pause
                        },
                    )
                    .media(false)
                    .small()
                    .icon_size(12.)
                    .build_div()
                    .mr(px(4.))
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.hero_paused = !this.hero_paused;
                        this.hero_since = Instant::now();
                        cx.notify();
                    })),
                )
                .children((first..count.min(first + limit)).map(|i| {
                    let active = i == index;
                    let was_active = self.hero_prev == Some(i);
                    // Dot width eases 300ms between 8 (dot) and 20 (pill).
                    div()
                        .id(SharedString::from(format!("hero-dot-{i}")))
                        .h(px(32.))
                        .flex()
                        .items_center()
                        .cursor_pointer()
                        .child(div().w_full().h(px(6.)).rounded_full().bg(if active {
                            snow(1.)
                        } else {
                            snow(0.5)
                        }))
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
                .child(arrow("hero-prev", Icon::ChevronLeft, -1).ml(px(8.)))
                .child(arrow("hero-next", Icon::ChevronRight, 1))
        });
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
                .child(self.hero_content(&hero.key, &hero.title, hero.meta, actions, controls)),
        )
    }

    pub(super) fn hero_inset(&self) -> f32 {
        (self.page_width() * 0.04).clamp(PAGE_X, 80.)
    }

    pub(super) fn hero_bottom(&self) -> f32 {
        (self.hero_height() * 0.12).clamp(36., 76.)
    }

    pub(super) fn hero_content(
        &self,
        key: &TitleKey,
        title: &str,
        mut facts: Vec<String>,
        actions: Div,
        controls: Option<Div>,
    ) -> Div {
        let metadata = self.metas.get(key);
        let narrow = self.page_width() < 700.;
        let compact = self.hero_height() < 400.;
        let scope = key.encode();
        let width = (self.page_width() * 0.46)
            .clamp(410., 570.)
            .min(self.page_width() + 2. * (PAGE_X - self.hero_inset()));
        let logo_w = (width * 0.68).min(360.);
        let logo_h = if compact { 60. } else { 96. };
        let heading = match metadata.and_then(|m| m.logo.clone()) {
            Some(logo) => div().h(px(logo_h)).flex().items_end().child(
                crate::assets::artwork_image(logo, logo_w, logo_h)
                    .h_full()
                    .max_w(px(logo_w))
                    .object_fit(ObjectFit::Contain),
            ),
            None => div()
                .line_clamp(if compact { 1 } else { 2 })
                .text_ellipsis()
                .text_size(px(if compact { 30. } else { 42. }))
                .line_height(px(if compact { 34. } else { 46. }))
                .font_weight(gpui_kit::FontWeight::BOLD)
                .text_color(snow(1.))
                .child(title.to_owned()),
        };
        if let Some(m) = metadata {
            facts.extend(display_genres(&m.genres));
        }
        let summary = metadata
            .and_then(|m| m.overview.as_deref())
            .filter(|s| !s.trim().is_empty());
        let description = div()
            .w(px(width))
            .flex()
            .flex_col()
            .gap(px(if compact { 8. } else { 12. }))
            .child(heading)
            .child(
                div()
                    .truncate()
                    .text_size(px(13.))
                    .line_height(px(18.))
                    .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                    .text_color(snow(0.86))
                    .child(dot_join(facts)),
            )
            .when_some(summary, |el, text| {
                el.child(
                    div()
                        .line_clamp(if compact || self.screen == Screen::Home {
                            2
                        } else {
                            3
                        })
                        .text_ellipsis()
                        .text_size(px(15.))
                        .line_height(px(21.))
                        .text_color(snow(0.82))
                        .child(text.to_owned()),
                )
            });
        div()
            .absolute()
            .inset_0()
            .child(div().absolute().inset_0().bg(linear_gradient(
                90.,
                linear_color_stop(ink(0.86), 0.12),
                linear_color_stop(ink(0.), if narrow { 1. } else { 0.68 }),
            )))
            .child(
                div()
                    .absolute()
                    .left_0()
                    .right_0()
                    .top_0()
                    .h(px(140.))
                    .bg(linear_gradient(
                        180.,
                        linear_color_stop(ink(0.52), 0.),
                        linear_color_stop(ink(0.), 1.),
                    )),
            )
            .child(hero_fade())
            .child(
                div()
                    .absolute()
                    .left(px(self.hero_inset()))
                    .right(px(self.hero_inset()))
                    .bottom(px(self.hero_bottom()))
                    .flex()
                    .flex_col()
                    .gap(px(if compact { 16. } else { 24. }))
                    .child(description.relative().with_animation(
                        SharedString::from(format!("hero-copy-{scope}")),
                        MotionSpec::hero().animation(),
                        |el, t| el.opacity(t).top(px(10. * (1. - t))),
                    ))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .justify_between()
                            .flex_wrap()
                            .gap(px(12.))
                            .child(actions)
                            .children(controls),
                    ),
            )
    }

    pub fn hero_height(&self) -> f32 {
        let h = f32::from(self.viewport.height);
        (h * 0.62).clamp(if h < 530. { 344. } else { 404. }, 720.)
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

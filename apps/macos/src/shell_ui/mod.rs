//! The Flux shell, laid out like the web app: a floating top navigation over
//! scrolling pages (Home, Library, genre and title pages).
//!
//! This module holds the shared page metrics and the small painting helpers
//! every shell page uses; each page or region lives in its own submodule as
//! an `impl PlayerView` block:
//!
//! - `frame`: the scroll container, page router and top navigation
//! - `blocks`: actions over artwork and titled sections
//! - `hero`: the Home hero carousel and responsive page metrics
//! - `home`: Home rows, landscape cards and genre pages
//! - `library`: the Library page
//! - `title` and `title_pages`: show and movie pages
//! - `loading`: the first-paint skeleton
//! - `delete`: the delete-title dialog

mod blocks;
mod delete;
mod frame;
mod hero;
pub(crate) mod home;
mod library;
mod loading;
mod title;
mod title_pages;

use std::path::PathBuf;
use std::time::Duration;

use gpui_kit::{
    div, linear_color_stop, linear_gradient, prelude::*, px, Animation, AnimationExt, AnyElement,
    Context, Hsla, SharedString, Window,
};

use crate::app::PlayerView;
use crate::catalog::TitleKey;
use crate::theme;
use crate::ui::motion::{MotionSpec, TweenExt};

/// The page's horizontal inset. Hero copy, rows, panels and titles all
/// start on this edge so every page shares one left line.
pub const PAGE_X: f32 = 24.;

/// A featured title in the Home carousel.
#[derive(Clone)]
pub struct Hero {
    pub key: TitleKey,
    pub title: String,
    pub meta: Vec<String>,
    pub image: Option<PathBuf>,
    pub play: PathBuf,
    pub resume: bool,
    /// Watch progress of the slide's play target, for the resume pill.
    pub progress: Option<crate::media::Progress>,
    pub genres: Vec<String>,
    pub logo: Option<PathBuf>,
}

fn with_alpha(color: Hsla, a: f32) -> Hsla {
    Hsla { a, ..color }
}

fn white(a: f32) -> Hsla {
    with_alpha(theme::foreground(), a)
}

static NAV_OVER: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// True while the top bar floats transparent over hero artwork.
fn nav_over() -> bool {
    NAV_OVER.load(std::sync::atomic::Ordering::Relaxed)
}

/// Nav ink: white over artwork, the theme's foreground elsewhere.
fn nav_ink(a: f32) -> Hsla {
    if nav_over() {
        snow(a)
    } else {
        with_alpha(theme::foreground(), a)
    }
}

/// Fixed white and black for copy and scrims over artwork, which stay dark
/// in both themes.
fn snow(a: f32) -> Hsla {
    gpui_kit::hsla(0., 0., 1., a)
}

fn ink(a: f32) -> Hsla {
    gpui_kit::hsla(0., 0., 0.02, a)
}

fn h2(text: impl Into<SharedString>) -> impl IntoElement {
    div()
        .text_size(px(22.))
        .font_weight(gpui_kit::FontWeight::BOLD)
        .text_color(theme::foreground())
        .child(text.into())
}

fn dot_join(parts: Vec<String>) -> String {
    parts
        .into_iter()
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join("  ·  ")
}

/// Cover image that fills its box, or a tinted placeholder.
fn cover(image: Option<PathBuf>) -> impl IntoElement {
    cover_r(image, 0.)
}

/// `cover` with rounded image corners: GPUI images don't clip to a parent's radius.
fn cover_r(image: Option<PathBuf>, radius: f32) -> impl IntoElement {
    div()
        .rounded(px(radius))
        .absolute()
        .inset_0()
        .bg(theme::surface_secondary())
        .when_some(image, |el, path| {
            el.child(crate::assets::artwork_cover(path, radius))
        })
}

/// `cover_r` that names the title on the placeholder, so a card without
/// artwork (or whose image failed to load) reads as the title, not a blank.
fn cover_titled(image: Option<PathBuf>, title: &str, radius: f32) -> impl IntoElement {
    div()
        .rounded(px(radius))
        .absolute()
        .inset_0()
        .bg(theme::surface_secondary())
        .child(title_placeholder(title, 15.).rounded(px(radius)))
        .when_some(image, |el, path| {
            el.child(crate::assets::artwork_cover(path, radius))
        })
}

/// The title written across an empty artwork slot.
pub(crate) fn title_placeholder(title: &str, size: f32) -> gpui_kit::Div {
    div()
        .absolute()
        .inset_0()
        .p(px(12.))
        .flex()
        .flex_col()
        .justify_center()
        .items_center()
        .bg(linear_gradient(
            160.,
            linear_color_stop(theme::surface_tertiary(), 0.),
            linear_color_stop(theme::surface_secondary(), 1.),
        ))
        .child(
            div()
                .text_center()
                .text_size(px(size))
                .line_height(px(size * 1.25))
                .font_weight(gpui_kit::FontWeight::BOLD)
                .text_color(crate::ui::surface::alpha(theme::foreground(), 0.82))
                .line_clamp(4)
                .child(title.to_string()),
        )
}

/// `hero-copy-in`: rise 12px and fade in over 700ms, staggered 60ms per child.
fn rise(child: AnyElement, scope: impl std::fmt::Display, n: usize) -> impl IntoElement {
    let delay = Duration::from_millis(60 * n as u64).max(Duration::from_millis(1));
    div().relative().child(child).with_animations(
        SharedString::from(format!("copy-{scope}-{n}")),
        vec![
            Animation::new(delay).with_easing(|_| 0.),
            MotionSpec::hero().animation(),
        ],
        |el, step, t| {
            let t = if step == 0 { 0. } else { t };
            el.opacity(t).top(px(12. * (1. - t)))
        },
    )
}

/// Rendered width of a single line of Archivo text.
fn text_width(window: &Window, text: &str, size: f32, weight: gpui_kit::FontWeight) -> f32 {
    let font = gpui_kit::Font {
        weight,
        ..gpui_kit::font("Archivo")
    };
    let run = gpui_kit::TextRun {
        len: text.len(),
        font,
        color: theme::foreground(),
        background_color: None,
        underline: None,
        strikethrough: None,
    };
    f32::from(
        window
            .text_system()
            .shape_line(SharedString::from(text.to_string()), px(size), &[run], None)
            .width,
    )
}

/// The one empty state; see `ui::empty`.
pub use crate::ui::empty::empty_state;

/// One height for every action over artwork: Play, Details, watchlist,
/// favorite and more, on Home and on title pages.
const HERO_ACTION: f32 = 48.;

impl PlayerView {
    /// Card art that grows 3% while hovered and eases back when the pointer
    /// leaves, without moving the cards around it. The fixed-size frame clips
    /// the growth; the caller keeps badges, progress and hover layers outside
    /// this layer so only the artwork moves.
    pub fn lift(
        &self,
        key: SharedString,
        w: f32,
        h: f32,
        radius: f32,
        tone: crate::ui::artwork::FrameTone,
        art: gpui_kit::Div,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let hovered = self.hovered_card.as_ref() == Some(&key);
        let place = move |el: gpui_kit::Div, t: f32| {
            let (dw, dh) = (w * 0.015 * t, h * 0.015 * t);
            el.absolute()
                .left(px(-dw))
                .top(px(-dh))
                .w(px(w + 2. * dw))
                .h(px(h + 2. * dh))
        };
        let art = art.with_tween(
            SharedString::from(format!("lift-{key}")),
            if hovered { 1. } else { 0. },
            MotionSpec::base(),
            move |el, t| place(el, t),
        );
        let k = key.clone();
        div()
            .id(gpui_kit::ElementId::Name(SharedString::from(format!(
                "lift-{key}"
            ))))
            .relative()
            .flex_none()
            .w(px(w))
            .h(px(h))
            .on_hover(cx.listener(move |this, over: &bool, _, cx| {
                if *over {
                    if this.hovered_card.as_ref() != Some(&k) {
                        this.hovered_card = Some(k.clone());
                        cx.notify();
                    }
                } else if this.hovered_card.as_ref() == Some(&k) {
                    this.hovered_card = None;
                    cx.notify();
                }
            }))
            .child(
                crate::ui::artwork::framed(radius, tone, art)
                    .w(px(w))
                    .h(px(h)),
            )
            .into_any_element()
    }

    /// A page that is nothing but an empty state. It fills the window and
    /// centers the state in the area below the top nav, so every empty page
    /// puts it in the same place whatever the screen.
    pub(crate) fn empty_page(&self, state: impl IntoElement) -> AnyElement {
        let nav = 67.;
        div()
            .w_full()
            .h(px(f32::from(self.viewport.height).max(480.)))
            .pt(px(nav))
            .px(px(PAGE_X))
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .child(div().w_full().mt(px(-nav / 2.)).child(state))
            .into_any_element()
    }

    pub fn toggle_select(&mut self, key: &'static str) {
        self.open_select = (self.open_select != Some(key)).then_some(key);
    }
}

/// One row of a `dropdown`.
pub fn menu_item(
    id: impl Into<SharedString>,
    icon_name: Option<crate::ui::icon::Icon>,
    label: impl Into<SharedString>,
    selected: bool,
) -> crate::ui::menu::MenuRow {
    let row = crate::ui::menu::MenuRow::action(id, label).selected(selected);
    match icon_name {
        Some(icon) => row.icon(icon),
        None => row,
    }
}

/// At most three genres for display, with TMDB's paired TV genres
/// ("Action & Adventure", "Sci-Fi & Fantasy") cut to their first word so a
/// long list never spills across the hero or the Details panel.
fn display_genres(genres: &[String]) -> impl Iterator<Item = String> + '_ {
    genres
        .iter()
        .take(3)
        .map(|g| g.split(" & ").next().unwrap_or(g).to_string())
}

fn genre_chip(name: String) -> impl IntoElement {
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
        .child(name)
}

/// Bottom of a hero into the page. Dark pages take a long fade; a light page
/// gets a dark shadow band first, then a short dissolve, so the art never
/// turns into a grey wash.
fn hero_fade() -> impl IntoElement {
    let bg = theme::background();
    if theme::is_light() {
        div()
            .absolute()
            .inset_0()
            .child(div().absolute().inset_0().bg(linear_gradient(
                180.,
                linear_color_stop(ink(0.0), 0.35),
                linear_color_stop(ink(0.55), 0.82),
            )))
            .child(
                div()
                    .absolute()
                    .left_0()
                    .right_0()
                    .bottom_0()
                    .h(px(90.))
                    .bg(linear_gradient(
                        180.,
                        linear_color_stop(with_alpha(bg, 0.), 0.),
                        linear_color_stop(bg, 1.),
                    )),
            )
    } else {
        div().absolute().inset_0().bg(linear_gradient(
            180.,
            linear_color_stop(ink(0.0), 0.5),
            linear_color_stop(bg, 1.),
        ))
    }
}

fn badge(text: impl Into<SharedString>) -> impl IntoElement {
    div()
        .px(px(6.))
        .py(px(2.))
        .rounded(px(theme::RADIUS))
        .bg(ink(0.72))
        .text_size(px(10.))
        .font_weight(gpui_kit::FontWeight::SEMIBOLD)
        .text_color(snow(1.))
        .child(text.into())
}

/// 20×20 progress ring (r=8, 2px): white/28 track, white fill from 12 o'clock.
pub fn progress_ring(fraction: f64) -> impl IntoElement {
    let fraction = fraction.clamp(0.0, 1.0) as f32;
    gpui_kit::canvas(
        |_, _, _| (),
        move |bounds, _, window, _| {
            let center = bounds.center();
            let stroke = |from: f32, to: f32, color: Hsla, window: &mut Window| {
                if to <= from {
                    return;
                }
                let mut builder = gpui_kit::PathBuilder::stroke(px(2.));
                let steps = ((to - from) * 48.).ceil().max(2.) as usize;
                for step in 0..=steps {
                    let a = (from + (to - from) * step as f32 / steps as f32)
                        * std::f32::consts::TAU
                        - std::f32::consts::FRAC_PI_2;
                    let p =
                        gpui_kit::point(center.x + px(8. * a.cos()), center.y + px(8. * a.sin()));
                    if step == 0 {
                        builder.move_to(p)
                    } else {
                        builder.line_to(p)
                    }
                }
                if let Ok(path) = builder.build() {
                    window.paint_path(path, color);
                }
            };
            stroke(0., 1., white(0.28), window);
            stroke(0., fraction.max(0.02), theme::foreground(), window);
        },
    )
    .size(px(20.))
}

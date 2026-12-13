//! The shell frame: the scrolling page router, its entrance animation, and
//! the floating top navigation that turns solid once the page scrolls.

use gpui_kit::TestSupportExt as _;
use gpui_kit::{div, img, prelude::*, px, AnimationExt, AnyElement, Context, SharedString, Window};

use crate::app::PlayerView;
use crate::catalog::TitleKey;
use crate::library_ui::Screen;
use crate::theme;
use crate::ui::icon::{icon, Icon};
use crate::ui::motion::{MotionSpec, TweenExt};

use super::{nav_ink, text_width, NAV_OVER, PAGE_X};

impl PlayerView {
    fn nav_icon(
        &self,
        id: &'static str,
        icon_name: Icon,
        label: &'static str,
        screen: Screen,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let active = match (&self.screen, &screen) {
            (
                Screen::Movies
                | Screen::Shows
                | Screen::Movie(_)
                | Screen::Show(_)
                | Screen::Genre(_),
                Screen::Library,
            ) => true,
            (Screen::Watchlist | Screen::Favorites | Screen::Hidden, Screen::Collections) => true,
            (a, b) => a == b,
        };
        let label_w = text_width(window, label, 13., gpui_kit::FontWeight::SEMIBOLD).ceil() + 1.;
        let fill = if super::nav_over() {
            crate::ui::interact::Fill::on_media(
                if active {
                    theme::media::default()
                } else {
                    nav_ink(0.)
                },
                theme::media::segment(),
            )
        } else {
            crate::ui::interact::Fill::from_rest(if active {
                theme::default()
            } else {
                nav_ink(0.)
            })
            .with_hover(if active {
                theme::segment()
            } else {
                theme::surface_secondary()
            })
        };
        div()
            .id(id)
            .relative()
            .child(crate::ui::interact::fill_layer(
                SharedString::from(format!("{id}-fill")),
                999.,
                fill,
            ))
            .h(px(34.))
            .px(px(12.))
            .flex()
            .items_center()
            .rounded_full()
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, _, cx| {
                this.screen = screen.clone();
                cx.notify();
            }))
            .child(icon(
                icon_name,
                18.,
                nav_ink(if active { 1. } else { 0.82 }),
            ))
            // The label opens and closes as one interruptible tween, so moving
            // between pages slides the pills instead of snapping the nav.
            .child(
                div()
                    .overflow_hidden()
                    .whitespace_nowrap()
                    .text_size(px(13.))
                    .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                    .text_color(nav_ink(1.))
                    .child(label)
                    .with_tween(
                        SharedString::from(format!("nav-label-{id}")),
                        if active { 1. } else { 0. },
                        MotionSpec::base(),
                        move |el, t| el.w(px(label_w * t)).ml(px(6. * t)).opacity(t),
                    ),
            )
    }

    fn page_title(&self) -> Option<String> {
        Some(match &self.screen {
            Screen::Home => return None,
            Screen::Library | Screen::Movies | Screen::Shows => "Library".into(),
            Screen::Movie(path) => self
                .items
                .iter()
                .find(|i| &i.path == path)
                .map(|i| {
                    self.display_title(&TitleKey::Movie(path.clone()), &i.title)
                        .to_owned()
                })
                .unwrap_or_default(),
            Screen::Show(key) => self
                .shows()
                .into_iter()
                .find(|s| &s.key == key)
                .map(|s| {
                    self.display_title(&TitleKey::Show(key.clone()), &s.title)
                        .to_owned()
                })
                .unwrap_or_default(),
            Screen::Search => "Search".into(),
            Screen::Genre(g) => g.clone(),
            Screen::Watchlist | Screen::Favorites | Screen::Hidden | Screen::Collections => {
                "Collections".into()
            }
            Screen::History => "History".into(),
            Screen::Libraries | Screen::Settings => "Settings".into(),
        })
    }

    fn render_top_nav(
        &self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> gpui_kit::Stateful<gpui_kit::Div> {
        // Room for the traffic lights while windowed.
        let left_inset = if window.is_fullscreen() { 0. } else { 64. };
        let title = self.page_title();
        let compact = self.page_width() < 790.;
        // The nav floats over the scrolling page: occlude so clicks and hover
        // on it never reach the cards scrolled beneath it.
        div()
            .id("top-nav")
            .relative()
            .occlude()
            .h(px(67.))
            .flex_none()
            .px(px(if compact { 16. } else { 24. }))
            .flex()
            .items_center()
            .gap(px(8.))
            .bg(theme::background())
            .child(
                div().flex_1().min_w_0().child(
                    div()
                        .pl(px(left_inset))
                        .flex()
                        .items_center()
                        .gap(px(10.))
                        .min_w_0()
                        .child(match title.clone() {
                            None => img("icons/flux-logo.svg").size(px(28.)).into_any_element(),
                            Some(_) => div()
                                .id("nav-back")
                                .relative()
                                .child(crate::ui::interact::fill_layer(
                                    "nav-back-fill",
                                    999.,
                                    crate::ui::interact::Fill::new(
                                        nav_ink(0.),
                                        nav_ink(0.12),
                                        nav_ink(0.2),
                                    ),
                                ))
                                .flex_none()
                                .size(px(26.))
                                .flex()
                                .items_center()
                                .justify_center()
                                .rounded_full()
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.go_back();
                                    cx.notify();
                                }))
                                .child(icon(Icon::ArrowLeft, 20., nav_ink(1.)))
                                .into_any_element(),
                        })
                        .child(
                            div()
                                .min_w_0()
                                .text_size(px(if compact { 15. } else { 20. }))
                                .font_weight(gpui_kit::FontWeight::BOLD)
                                .text_color(nav_ink(1.))
                                .truncate()
                                .child(title.unwrap_or_else(|| "Flux".into())),
                        ),
                ),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(3.))
                    .flex_none()
                    .child(self.nav_icon("top-home", Icon::Home, "Home", Screen::Home, window, cx))
                    .child(self.nav_icon(
                        "top-library",
                        Icon::Library,
                        "Library",
                        Screen::Library,
                        window,
                        cx,
                    ))
                    .child(self.nav_icon(
                        "top-collections",
                        Icon::FolderHeart,
                        "Collections",
                        Screen::Collections,
                        window,
                        cx,
                    ))
                    .child(self.nav_icon(
                        "top-history",
                        Icon::Clock,
                        "History",
                        Screen::History,
                        window,
                        cx,
                    )),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .justify_end()
                    .items_center()
                    .gap(px(8.))
                    .child(
                        div()
                            .flex()
                            .flex_none()
                            .items_center()
                            .gap(px(3.))
                            .child(self.nav_icon(
                                "top-search",
                                Icon::Search,
                                "Search",
                                Screen::Search,
                                window,
                                cx,
                            ))
                            .child(self.nav_icon(
                                "top-settings",
                                Icon::Settings,
                                "Settings",
                                Screen::Settings,
                                window,
                                cx,
                            )),
                    ),
            )
    }

    fn go_back(&mut self) {
        self.screen = match &self.screen {
            Screen::Movie(_)
            | Screen::Show(_)
            | Screen::Movies
            | Screen::Shows
            | Screen::Genre(_) => Screen::Library,
            _ => Screen::Home,
        };
    }
}

impl PlayerView {
    pub fn render_shell(&self, window: &Window, cx: &mut Context<Self>) -> impl IntoElement {
        let personal_lists = self.catalog_loaded
            && matches!(
                self.screen,
                Screen::Watchlist | Screen::Favorites | Screen::Hidden | Screen::Collections
            );
        let page: AnyElement = match self.screen.clone() {
            _ if !self.catalog_loaded
                && !matches!(self.screen, Screen::Settings | Screen::Libraries) =>
            {
                match self.catalog_load_error.as_deref() {
                    Some(error) => div()
                        .px(px(PAGE_X))
                        .pt(px(84.))
                        .child(error.to_owned())
                        .into_any_element(),
                    None => self.render_loading_page(),
                }
            }

            Screen::Home => self.render_home_page(cx),
            Screen::Library => self.render_library_page(cx),
            Screen::Genre(genre) => self.render_genre_page(&genre, cx),
            Screen::Show(key) => self.render_show_page(&key, cx),
            Screen::Movie(path) => self.render_movie_page(&path, cx),
            Screen::Settings | Screen::Libraries => self.render_settings_page(window, cx),
            screen if personal_lists => self.render_list_screen(screen, window, cx),
            other => div()
                .px(px(PAGE_X))
                .pt(px(84.))
                .pb(px(38.))
                .child(self.render_list_screen(other, window, cx))
                .into_any_element(),
        };
        let page = div().relative().child(page).with_animation(
            SharedString::from(format!("page-{:?}", self.screen)),
            MotionSpec::page().animation(),
            |el, t| {
                el.opacity(t)
                    .top(px(crate::ui::motion::PAGE_RISE * (1. - t)))
            },
        );
        // Keep the tabs outside the screen-keyed entrance animation.
        let page = if personal_lists {
            div()
                .px(px(PAGE_X))
                .pt(px(84.))
                .pb(px(38.))
                .flex()
                .flex_col()
                .gap(px(19.))
                .child(self.render_personal_tabs(cx))
                .child(page)
                .into_any_element()
        } else {
            page.into_any_element()
        };
        // The web app scrolls the page under a floating header; at the top of a
        // hero page it is transparent over the art, elsewhere a solid scrim.
        // A new page starts at the top; carrying the old scroll offset over
        // made pages open mid-way and then jump.
        {
            let mut last = self.last_screen.borrow_mut();
            if last.as_ref() != Some(&self.screen) {
                if last.is_some() {
                    self.shell_scroll
                        .set_offset(gpui_kit::point(px(0.), px(0.)));
                }
                *last = Some(self.screen.clone());
            }
        }
        let hero_page = matches!(
            self.screen,
            Screen::Home | Screen::Show(_) | Screen::Movie(_)
        );
        // Like the web header, turn solid as soon as the page moves: the hero
        // copy is bottom-anchored, so it reaches a clear bar long before the
        // hero itself scrolls away.
        let on_home = hero_page && self.shell_scroll.offset().y > px(-12.);
        NAV_OVER.store(on_home, std::sync::atomic::Ordering::Relaxed);
        div()
            .absolute()
            .inset_0()
            .bg(theme::background())
            .text_color(theme::foreground())
            .child(
                div()
                    .id("shell-scroll")
                    .track_scroll(&self.shell_scroll)
                    .absolute()
                    .inset_0()
                    .overflow_y_scroll()
                    .child(page),
            )
            .child(
                self.render_top_nav(window, cx)
                    .when(on_home, |el| {
                        el.bg(gpui_kit::hsla(0., 0., 0., 0.))
                            .border_color(gpui_kit::hsla(0., 0., 0., 0.))
                    })
                    .test_support(),
            )
            .when(
                self.open_select.is_some() || self.episode_menu.is_some(),
                |el| {
                    el.child(
                        gpui_kit::deferred(
                            div()
                                .id("dismiss-popup")
                                .absolute()
                                .inset_0()
                                .occlude()
                                .on_mouse_down(
                                    gpui_kit::MouseButton::Left,
                                    cx.listener(|this, _, _, cx| {
                                        this.open_select = None;
                                        this.episode_menu = None;
                                        cx.notify();
                                    }),
                                )
                                .on_mouse_down(
                                    gpui_kit::MouseButton::Right,
                                    cx.listener(|this, _, _, cx| {
                                        this.open_select = None;
                                        this.episode_menu = None;
                                        cx.notify();
                                    }),
                                ),
                        )
                        .with_priority(1),
                    )
                },
            )
            .children(self.render_episode_menu(cx))
    }
}

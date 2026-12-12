//! Navigation and screen dispatch for the sidebar library layout.

use gpui_kit::{div, prelude::*, px, Context, SharedString, Window};

use crate::app::PlayerView;
use crate::catalog::Mark;
use crate::personal_ui::Field;
use crate::theme;

use super::Screen;

impl PlayerView {
    fn nav_item(
        &self,
        id: &'static str,
        label: &'static str,
        screen: Screen,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let active = match (&self.screen, &screen) {
            (Screen::Show(_), Screen::Shows) | (Screen::Movie(_), Screen::Movies) => true,
            (a, b) => a == b,
        };
        div()
            .id(id)
            .relative()
            .child(crate::ui::interact::fill_layer(
                SharedString::from(format!("{id}-fill")),
                theme::RADIUS,
                if active {
                    crate::ui::interact::Fill::from_rest(theme::default())
                } else {
                    crate::ui::interact::Fill::from_rest(crate::ui::interact::clear())
                        .with_hover(theme::default_soft())
                },
            ))
            .px(px(10.))
            .py(px(7.))
            .rounded(px(theme::RADIUS))
            .cursor_pointer()
            .text_size(px(12.))
            .font_weight(if active {
                gpui_kit::FontWeight::SEMIBOLD
            } else {
                gpui_kit::FontWeight::MEDIUM
            })
            .text_color(if active {
                theme::foreground()
            } else {
                theme::muted()
            })
            .on_click(cx.listener(move |this, _, _, cx| {
                this.screen = screen.clone();
                cx.notify();
            }))
            .child(label)
    }

    #[allow(dead_code)]
    pub fn render_library(&self, window: &Window, cx: &mut Context<Self>) -> impl IntoElement {
        let content = match self.screen.clone() {
            Screen::Home => self.render_home(cx),
            Screen::Movies => self.render_movies(cx),
            Screen::Shows => self.render_shows(cx),
            Screen::Show(key) => self.render_show(&key, window, cx),
            Screen::Movie(path) => self.render_movie(&path, window, cx),
            Screen::Search => self.render_search(window, cx),
            Screen::Watchlist => self.render_mark_list(
                Mark::Watchlist,
                "Watchlist",
                "Add titles from their page to watch later.",
                cx,
            ),
            Screen::Favorites => self.render_mark_list(
                Mark::Favorite,
                "Favorites",
                "Titles you favorite appear here.",
                cx,
            ),
            Screen::Hidden => self.render_mark_list(
                Mark::Hidden,
                "Hidden",
                "Hidden titles stay out of Home and the grids. Open one to unhide it.",
                cx,
            ),
            Screen::Collections => self.render_collections(window, cx),
            Screen::History => self.render_history(cx),
            Screen::Genre(genre) => self.render_genre_page(&genre, cx),
            Screen::Libraries | Screen::Library | Screen::Settings => self.render_libraries(cx),
        };
        let scanning = self.catalog.status.lock().running;
        let top_inset = if window.is_fullscreen() { 18. } else { 44. };
        div()
            .absolute()
            .inset_0()
            .flex()
            .bg(theme::background())
            .text_color(theme::foreground())
            .child(
                div()
                    .w(px(176.))
                    .flex_none()
                    .h_full()
                    .pt(px(top_inset))
                    .px(px(11.))
                    .pb(px(13.))
                    .bg(theme::surface())
                    .border_r_1()
                    .border_color(theme::separator())
                    .flex()
                    .flex_col()
                    .gap(px(3.))
                    .child(
                        div()
                            .px(px(10.))
                            .pb(px(14.))
                            .text_size(px(19.))
                            .font_weight(gpui_kit::FontWeight::BLACK)
                            .text_color(theme::foreground())
                            .child("Flux"),
                    )
                    .child(div().pb(px(8.)).child(self.text_field(
                        "nav-search",
                        Field::Search,
                        &self.search_focus,
                        &self.search_query,
                        "Search",
                        window,
                        cx,
                    )))
                    .child(self.nav_item("nav-home", "Home", Screen::Home, cx))
                    .child(self.nav_item("nav-movies", "Movies", Screen::Movies, cx))
                    .child(self.nav_item("nav-shows", "TV Shows", Screen::Shows, cx))
                    .child(
                        div()
                            .px(px(10.))
                            .pt(px(13.))
                            .pb(px(3.))
                            .text_size(px(10.))
                            .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                            .text_color(theme::muted())
                            .child("Your library"),
                    )
                    .child(self.nav_item("nav-watchlist", "Watchlist", Screen::Watchlist, cx))
                    .child(self.nav_item("nav-favorites", "Favorites", Screen::Favorites, cx))
                    .child(self.nav_item("nav-collections", "Collections", Screen::Collections, cx))
                    .child(self.nav_item("nav-history", "History", Screen::History, cx))
                    .child(self.nav_item("nav-hidden", "Hidden", Screen::Hidden, cx))
                    .child(div().h(px(10.)))
                    .child(self.nav_item("nav-libraries", "Libraries", Screen::Libraries, cx))
                    .child(div().flex_1())
                    .child(
                        div()
                            .id("nav-open")
                            .relative()
                            .child(crate::ui::interact::fill_layer(
                                "nav-open-fill",
                                theme::RADIUS,
                                crate::ui::interact::Fill::from_rest(crate::ui::interact::clear())
                                    .with_hover(theme::default_soft()),
                            ))
                            .px(px(10.))
                            .py(px(7.))
                            .rounded(px(theme::RADIUS))
                            .cursor_pointer()
                            .text_size(px(11.))
                            .text_color(theme::muted())
                            .on_click(
                                cx.listener(|this, _, window, cx| this.prompt_open(window, cx)),
                            )
                            .child("Open File…  ⌘O"),
                    )
                    .when(scanning, |el| {
                        el.child(
                            div()
                                .px(px(10.))
                                .pt(px(5.))
                                .text_size(px(10.))
                                .text_color(theme::muted())
                                .child("Scanning library…"),
                        )
                    }),
            )
            .child(
                div()
                    .id("library-scroll")
                    .flex_1()
                    .min_w_0()
                    .h_full()
                    .overflow_y_scroll()
                    .pt(px(top_inset + 8.))
                    .px(px(29.))
                    .pb(px(38.))
                    .child(content),
            )
    }
}

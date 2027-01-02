//! Library screen routing, poster grids, list tabs and the Add Library dialog.

mod cards;
mod catalog_state;

use std::path::PathBuf;

use gpui_kit::{div, prelude::*, px, Context, Window};

use crate::app::PlayerView;
use crate::catalog::{LibraryKind, Mark};
use crate::personal_ui::TitleView;
use crate::settings_ui::SettingsSection;
use crate::theme;
use crate::ui::icon::Icon;

#[derive(Clone, Debug, PartialEq)]
pub enum Screen {
    Home,
    Movies,
    Shows,
    Show(String),
    Movie(PathBuf),
    Search,
    /// Titles in one TMDB genre, from the Library's genre tiles.
    Genre(String),
    Watchlist,
    Favorites,
    Collections,
    History,
    Hidden,
    Libraries,
    Library,
    Settings,
}

impl Screen {
    /// Start page for screenshot checks: `FLUX_SCREEN=library`, `show:<key>`,
    /// `genre:<name>`, `search:<query>`, `history`, `collections`, `settings:<section>`.
    pub(crate) fn from_launch(value: &str) -> (Self, SettingsSection) {
        if let Some(section) = SettingsSection::from_launch_screen(value) {
            return (Self::Settings, section);
        }
        let (kind, arg) = value.split_once(':').unwrap_or((value, ""));
        let screen = match kind {
            "library" => Screen::Library,
            "show" => Screen::Show(arg.to_string()),
            "movie" => Screen::Movie(PathBuf::from(arg)),
            "genre" => Screen::Genre(arg.to_string()),
            "search" => Screen::Search,
            "history" => Screen::History,
            "collections" => Screen::Collections,
            _ => Screen::Home,
        };
        (screen, SettingsSection::default())
    }
}

#[cfg(test)]
mod tests {
    use super::{Screen, SettingsSection};

    #[test]
    fn launch_screen_opens_the_requested_settings_section() {
        for (name, section) in [
            ("overview", SettingsSection::Overview),
            ("playback", SettingsSection::Playback),
            ("libraries", SettingsSection::Libraries),
            ("matches", SettingsSection::FixMatches),
            ("metadata", SettingsSection::Metadata),
            ("maintenance", SettingsSection::Maintenance),
            ("sync", SettingsSection::Sync),
        ] {
            assert_eq!(
                Screen::from_launch(&format!("settings:{name}")),
                (Screen::Settings, section)
            );
            if section != SettingsSection::Overview {
                assert_eq!(Screen::from_launch(name), (Screen::Settings, section));
            }
        }
        assert_eq!(
            Screen::from_launch("settings"),
            (Screen::Settings, SettingsSection::Overview)
        );
        assert_eq!(
            Screen::from_launch("settings:unknown"),
            (Screen::Settings, SettingsSection::Overview)
        );
        assert_eq!(
            Screen::from_launch("library"),
            (Screen::Library, SettingsSection::Overview)
        );
    }
}

pub(crate) fn section_title(text: &str) -> impl IntoElement {
    div()
        .text_size(px(16.))
        .font_weight(gpui_kit::FontWeight::BOLD)
        .text_color(theme::foreground())
        .child(text.to_string())
}

pub(crate) fn progress_bar(fraction: f64) -> impl IntoElement {
    div()
        .h(px(3.))
        .w_full()
        .rounded_full()
        .bg(gpui_kit::Hsla {
            a: 0.25,
            ..theme::foreground()
        })
        .child(
            div()
                .h_full()
                .rounded_full()
                .w(gpui_kit::relative(fraction as f32))
                .bg(theme::accent()),
        )
}

impl PlayerView {
    fn render_welcome(&self, cx: &mut Context<Self>) -> impl IntoElement {
        crate::ui::empty::EmptyState::new(Icon::Film, "Welcome to Flux")
            .body("Add your movie and TV folders to build your library. Your video files stay on this Mac.")
            .action(crate::ui::button::Button::new("add-library", "Add library").icon(Icon::FolderPlus).primary().large().build().on_click(cx.listener(|this, _, window, cx| {
                this.add_library_open = true;
                this.library_error = None;
                window.focus(&this.focus_handle(), cx);
                cx.notify();
            })))
            .action(crate::ui::button::Button::new("welcome-open", "Open a file").icon(Icon::Film).large().build().on_click(cx.listener(|this, _, window, cx| this.prompt_open(window, cx))))
    }

    pub(super) fn render_movies(&self, cx: &mut Context<Self>) -> gpui_kit::AnyElement {
        let titles: Vec<_> = self
            .visible_movies()
            .iter()
            .map(TitleView::from_movie)
            .collect();
        let titles = self.sort_and_filter(titles);
        let empty = titles.is_empty();
        div()
            .flex()
            .flex_col()
            .gap(px(14.))
            .child(self.grid_toolbar("Movies", true, cx))
            .when(empty && !self.has_visible_titles(), |el| {
                el.child(self.no_titles_state(cx))
            })
            .when(empty && self.has_visible_titles(), |el| {
                el.child(crate::shell_ui::empty_state(
                    Icon::Search,
                    "Nothing matches",
                    "No movies here. Try a different filter.",
                    None,
                ))
            })
            .child(self.title_grid("movie", titles, cx))
            .into_any_element()
    }

    pub(super) fn render_shows(&self, cx: &mut Context<Self>) -> gpui_kit::AnyElement {
        let titles: Vec<_> = self
            .visible_shows()
            .iter()
            .map(TitleView::from_show)
            .collect();
        let titles = self.sort_and_filter(titles);
        let empty = titles.is_empty();
        div()
            .flex()
            .flex_col()
            .gap(px(14.))
            .child(self.grid_toolbar("TV Shows", false, cx))
            .when(empty && !self.has_visible_titles(), |el| {
                el.child(self.no_titles_state(cx))
            })
            .when(empty && self.has_visible_titles(), |el| {
                el.child(crate::shell_ui::empty_state(
                    Icon::Search,
                    "Nothing matches",
                    "No shows here. Try a different filter.",
                    None,
                ))
            })
            .child(self.title_grid("show", titles, cx))
            .into_any_element()
    }

    pub fn render_add_library(
        &self,
        cx: &mut Context<Self>,
    ) -> Option<crate::ui::controls::DialogParts> {
        self.add_library_open.then(|| {
            let choices = div()
                .flex()
                .flex_col()
                .gap(px(6.))
                .when_some(self.library_error.clone(), |el, error| {
                    el.child(
                        div()
                            .text_size(px(13.))
                            .text_color(theme::danger())
                            .child(error),
                    )
                })
                .children(
                    [
                        (LibraryKind::Movies, Icon::Film),
                        (LibraryKind::Shows, Icon::Tv),
                    ]
                    .into_iter()
                    .map(|(kind, icon)| {
                        crate::ui::menu::MenuRow::navigation(
                            kind.label(),
                            icon,
                            kind.label(),
                            "Choose folders",
                        )
                        .on_click(cx.listener(
                            move |this, _, window, cx| {
                                this.add_library(kind, window, cx);
                            },
                        ))
                    }),
                );
            crate::ui::controls::dialog(
                "Add a Library",
                choices,
                self.button("cancel-library", "Cancel", false)
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.add_library_open = false;
                        cx.notify();
                    })),
            )
        })
    }

    pub fn render_welcome_public(&self, cx: &mut Context<Self>) -> impl IntoElement {
        self.render_welcome(cx)
    }

    pub fn render_personal_tabs(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let targets = [
            Screen::Watchlist,
            Screen::Favorites,
            Screen::Collections,
            Screen::Hidden,
        ];
        let selected = targets
            .iter()
            .position(|target| *target == self.screen)
            .unwrap_or(0);
        let view = cx.entity().downgrade();
        let tabs = crate::ui::controls::segmented(
            "lists",
            [
                ("Watchlist", Some(self.watchlist_count())),
                (
                    "Favorites",
                    Some(self.personal.marked(Mark::Favorite).len()),
                ),
                ("Collections", Some(self.personal.collections.len())),
                ("Hidden", Some(self.personal.marked(Mark::Hidden).len())),
            ],
            selected,
            move |index, _, cx| {
                view.update(cx, |this, cx| {
                    if this.screen != targets[index] {
                        this.screen = targets[index].clone();
                        cx.notify();
                    }
                })
                .ok();
            },
        );
        div().flex().child(tabs)
    }

    /// Screens that keep the simple list layout inside the new shell.
    pub fn render_list_screen(
        &self,
        screen: Screen,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> gpui_kit::AnyElement {
        match screen {
            Screen::Movies => self.render_movies(cx),
            Screen::Shows => self.render_shows(cx),
            Screen::Search => self.render_search(window, cx),
            Screen::Watchlist if self.pebbly.is_connected() => {
                self.render_pebbly_watchlist(window, cx)
            }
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
            _ => div().into_any_element(),
        }
    }
}

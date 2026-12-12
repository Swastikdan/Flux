//! Show episodes and folder management in the sidebar layout.

use gpui_kit::{div, prelude::*, px, Context, MouseButton, SharedString, Window};

use crate::app::PlayerView;
use crate::catalog::TitleKey;
use crate::theme;
use crate::ui::icon::{icon, Icon};

use super::{progress_bar, section_title};

impl PlayerView {
    pub(super) fn render_show(
        &self,
        key: &str,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> gpui_kit::AnyElement {
        let Some(show) = self.shows().into_iter().find(|s| s.key == key) else {
            return div()
                .text_color(theme::muted())
                .child("This show is no longer in your library.")
                .into_any_element();
        };
        let next = show.next_up().cloned();
        let mut page = div().flex().flex_col().gap(px(22.)).child(
            div()
                .flex()
                .gap(px(22.))
                .child(self.poster(show.poster.clone(), &show.title, 200., 300.))
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .justify_end()
                        .gap(px(8.))
                        .child(
                            div()
                                .text_size(px(27.))
                                .font_weight(gpui_kit::FontWeight::BOLD)
                                .text_color(theme::foreground())
                                .child(show.title.clone()),
                        )
                        .child(
                            div()
                                .text_size(px(12.))
                                .text_color(theme::muted())
                                .child(format!(
                                    "{} season{} · {} episodes · {} unwatched",
                                    show.seasons.keys().filter(|s| **s > 0).count(),
                                    if show.seasons.len() == 1 { "" } else { "s" },
                                    show.episodes().count(),
                                    show.unwatched()
                                )),
                        )
                        .child(self.title_actions(&TitleKey::Show(show.key.clone()), window, cx))
                        .when_some(next, |el, next| {
                            let path = next.path.clone();
                            let resume = next.progress.is_some_and(|p| p.resumable());
                            el.child(
                                self.button(
                                    "show-play",
                                    format!(
                                        "{} {}",
                                        if resume { "Resume" } else { "Play" },
                                        next.episode_label()
                                    ),
                                    true,
                                )
                                .on_click(cx.listener(
                                    move |this, _, window, cx| {
                                        this.play_item(path.clone(), window, cx)
                                    },
                                )),
                            )
                        }),
                ),
        );
        for (season, episodes) in &show.seasons {
            let mut list = div().flex().flex_col().gap(px(3.));
            for episode in episodes {
                let path = episode.path.clone();
                let toggle_path = episode.path.clone();
                let watched = episode.watched();
                let fraction = episode.progress.map(|p| p.fraction()).unwrap_or(0.0);
                list = list.child(
                    div()
                        .id(SharedString::from(format!("ep-{}", episode.id)))
                        .relative()
                        .child(crate::ui::interact::fill_layer(
                            SharedString::from(format!("ep-fill-{}", episode.id)),
                            theme::RADIUS_LG,
                            crate::ui::interact::Fill::from_rest(crate::ui::interact::clear())
                                .with_hover(theme::surface()),
                        ))
                        .flex()
                        .items_center()
                        .gap(px(13.))
                        .p(px(10.))
                        .rounded(px(theme::RADIUS_LG))
                        .cursor_pointer()
                        .on_click(cx.listener(move |this, _, window, cx| {
                            this.play_item(path.clone(), window, cx)
                        }))
                        .child(
                            div()
                                .w(px(35.))
                                .text_size(px(12.))
                                .text_color(theme::muted())
                                .child(
                                    episode
                                        .episode
                                        .map(|e| e.to_string())
                                        .unwrap_or_else(|| "—".into()),
                                ),
                        )
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .flex()
                                .flex_col()
                                .gap(px(5.))
                                .child(
                                    div()
                                        .text_size(px(12.))
                                        .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                                        .text_color(theme::foreground())
                                        .truncate()
                                        .child(episode.episode_title.clone().unwrap_or_else(
                                            || {
                                                episode
                                                    .path
                                                    .file_name()
                                                    .map(|n| n.to_string_lossy().into_owned())
                                                    .unwrap_or_default()
                                            },
                                        )),
                                )
                                .when(fraction > 0.0 && !watched, |el| {
                                    el.child(div().w(px(176.)).child(progress_bar(fraction)))
                                }),
                        )
                        .child(
                            div()
                                .id(SharedString::from(format!("ep-watched-{}", episode.id)))
                                .relative()
                                .child(crate::ui::interact::fill_layer(
                                    SharedString::from(format!("ep-watched-fill-{}", episode.id)),
                                    999.,
                                    crate::ui::interact::Fill::from_rest(
                                        crate::ui::interact::clear(),
                                    )
                                    .with_hover(theme::default()),
                                ))
                                .h(px(24.))
                                .px(px(8.))
                                .flex()
                                .items_center()
                                .gap(px(5.))
                                .rounded_full()
                                .text_size(px(10.))
                                .text_color(if watched {
                                    theme::accent()
                                } else {
                                    theme::muted()
                                })
                                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    cx.stop_propagation();
                                    this.set_item_watched(&toggle_path, !watched);
                                    this.reload_catalog(cx);
                                    cx.notify();
                                }))
                                .child(icon(
                                    Icon::Check,
                                    14.,
                                    if watched {
                                        theme::accent()
                                    } else {
                                        theme::muted()
                                    },
                                ))
                                .child(if watched { "Watched" } else { "Mark watched" }),
                        ),
                );
            }
            page = page.child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(8.))
                    .child(section_title(&if *season == 0 {
                        "Specials & Extras".to_string()
                    } else {
                        format!("Season {season}")
                    }))
                    .child(list),
            );
        }
        page.into_any_element()
    }

    fn add_library_button(&self, cx: &mut Context<Self>) -> impl IntoElement {
        self.button("add-library", "Add a Library", true)
            .on_click(cx.listener(|this, _, window, cx| {
                this.add_library_open = true;
                this.library_error = None;
                window.focus(&this.focus_handle(), cx);
                cx.notify();
            }))
    }

    pub(super) fn render_libraries(&self, cx: &mut Context<Self>) -> gpui_kit::AnyElement {
        let status = self.catalog.status.lock().clone();
        let mut page = div().flex().flex_col().gap(px(16.)).child(
            div().flex().items_center().justify_end().child(
                div()
                    .flex()
                    .flex_wrap()
                    .gap(px(8.))
                    .child(self.add_library_button(cx))
                    .child(
                        self.button(
                            "lib-scan-all",
                            if status.running {
                                "Scanning…"
                            } else {
                                "Rescan All"
                            },
                            false,
                        )
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.catalog.scan(None, false);
                            cx.notify();
                        })),
                    ),
            ),
        );
        if status.running || !status.errors.is_empty() || status.finished_at.is_some() {
            page = page.child(
                div()
                    .p(px(11.))
                    .rounded(px(theme::RADIUS_LG))
                    .bg(theme::surface())
                    .border_1()
                    .border_color(theme::border())
                    .flex()
                    .flex_col()
                    .gap(px(5.))
                    .child(
                        div()
                            .text_size(px(11.))
                            .text_color(theme::foreground())
                            .child(if status.running {
                                format!(
                                    "Scanning {} — {} files checked, {} new",
                                    status.library.clone().unwrap_or_default(),
                                    status.scanned,
                                    status.added
                                )
                            } else {
                                format!(
                                    "Last scan: {} files checked, {} new",
                                    status.scanned, status.added
                                )
                            }),
                    )
                    .when_some(
                        status.current.clone().filter(|_| status.running),
                        |el, current| {
                            el.child(
                                div()
                                    .text_size(px(10.))
                                    .text_color(theme::muted())
                                    .truncate()
                                    .child(current),
                            )
                        },
                    )
                    .children(status.errors.iter().map(|error| {
                        div()
                            .text_size(px(10.))
                            .text_color(theme::danger())
                            .child(error.clone())
                    })),
            );
        }
        if self.libraries.is_empty() {
            page = page.child(crate::shell_ui::empty_state(
                Icon::Library,
                "No libraries yet",
                "Add a Movies or TV folder to start building your library.",
                None,
            ));
        }
        for library in &self.libraries {
            let id = library.id;
            let auto = library.auto_refresh;
            let mut card = div()
                .id(SharedString::from(format!("library-card-{id}")))
                .relative()
                .child(crate::ui::interact::fill_layer(
                    SharedString::from(format!("library-card-fill-{id}")),
                    theme::RADIUS_XL,
                    crate::ui::interact::Fill::new(
                        theme::surface(),
                        theme::surface_secondary(),
                        theme::surface_secondary(),
                    ),
                ))
                .p(px(14.))
                .rounded(px(theme::RADIUS_XL))
                .border_1()
                .border_color(theme::border())
                .flex()
                .flex_col()
                .gap(px(10.))
                .child(
                    div()
                        .flex()
                        .flex_wrap()
                        .gap(px(10.))
                        .items_center()
                        .justify_between()
                        .child(
                            div()
                                .flex()
                                .flex_col()
                                .min_w_0()
                                .gap(px(2.))
                                .child(
                                    div()
                                        .text_size(px(14.))
                                        .font_weight(gpui_kit::FontWeight::BOLD)
                                        .text_color(theme::foreground())
                                        .child(library.name.clone()),
                                )
                                .child(div().text_size(px(10.)).text_color(theme::muted()).child(
                                    format!(
                                        "{} · {} items",
                                        library.kind.label(),
                                        library.item_count
                                    ),
                                )),
                        )
                        .child(
                            div()
                                .flex()
                                .gap(px(6.))
                                .flex_wrap()
                                .child(
                                    self.button(
                                        format!("lib-auto-{id}"),
                                        if auto {
                                            "Auto-refresh: On"
                                        } else {
                                            "Auto-refresh: Off"
                                        },
                                        false,
                                    )
                                    .on_click(cx.listener(
                                        move |this, _, _, cx| {
                                            this.catalog.set_auto_refresh(id, !auto);
                                            this.reload_catalog(cx);
                                            cx.notify();
                                        },
                                    )),
                                )
                                .child(
                                    self.button(format!("lib-root-{id}"), "Add Folder", false)
                                        .on_click(cx.listener(move |this, _, window, cx| {
                                            this.add_root(id, window, cx)
                                        })),
                                )
                                .child(
                                    self.button(format!("lib-scan-{id}"), "Rescan", false)
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            this.catalog.scan(Some(id), false);
                                            cx.notify();
                                        })),
                                )
                                .child(
                                    crate::ui::button::Button::new(
                                        format!("lib-remove-{id}"),
                                        "Remove",
                                    )
                                    .danger_text()
                                    .build()
                                    .on_click(cx.listener(
                                        move |this, _, _, cx| {
                                            this.catalog.remove_library(id);
                                            this.reload_catalog(cx);
                                            cx.notify();
                                        },
                                    )),
                                ),
                        ),
                );
            for root in &library.roots {
                let root_id = root.id;
                card = card.child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(8.))
                        .px(px(10.))
                        .py(px(6.))
                        .rounded(px(theme::RADIUS))
                        .bg(theme::surface_secondary())
                        .child(icon(Icon::Folder, 16., theme::muted()))
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .text_size(px(10.))
                                .text_color(theme::foreground())
                                .truncate()
                                .child(root.path.display().to_string()),
                        )
                        .when(!root.available, |el| {
                            el.child(
                                div()
                                    .text_size(px(10.))
                                    .text_color(theme::warning())
                                    .child("Unavailable — entries kept"),
                            )
                        })
                        .child(
                            div()
                                .id(SharedString::from(format!("root-remove-{root_id}")))
                                .text_size(px(10.))
                                .text_color(theme::muted())
                                .cursor_pointer()
                                .hover(|s| s.text_color(theme::danger()))
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.catalog.remove_root(root_id);
                                    this.reload_catalog(cx);
                                    cx.notify();
                                }))
                                .child("Remove folder"),
                        ),
                );
            }
            page = page.child(card);
        }
        page.into_any_element()
    }
}

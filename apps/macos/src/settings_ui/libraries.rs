//! The Libraries section: library folders, scan status and scan errors.

use gpui_kit::{div, prelude::*, px, AnyElement, Context, SharedString};

use crate::app::PlayerView;
use crate::theme;
use crate::ui::button::Button;
use crate::ui::icon::{icon, Icon};
use crate::ui::surface::{self, badge, card, card_header, Tone, PAD};

impl PlayerView {
    pub(super) fn render_libraries_settings(&self, cx: &mut Context<Self>) -> AnyElement {
        let status = self.catalog.status.lock().clone();
        let actions = div()
            .flex()
            .gap(px(8.))
            .child(
                Button::new(
                    "lib-scan-all",
                    if status.running {
                        "Scanning…"
                    } else {
                        "Rescan all"
                    },
                )
                .icon(Icon::Refresh)
                .build()
                .on_click(cx.listener(|this, _, _, cx| {
                    this.catalog.scan(None, false);
                    cx.notify();
                })),
            )
            .child(
                Button::new("add-library", "Add library")
                    .icon(Icon::FolderPlus)
                    .primary()
                    .build()
                    .on_click(cx.listener(|this, _, window, cx| {
                        this.add_library_open = true;
                        this.library_error = None;
                        window.focus(&this.focus_handle(), cx);
                        cx.notify();
                    })),
            );
        let header = card_header(
            Some(Icon::Library),
            "On this Mac",
            None,
            Some(actions.into_any_element()),
        );
        let mut card = card().flex().flex_col().child(header);
        if self.libraries.is_empty() {
            card = card.child(
                div().child(
                    crate::ui::empty::EmptyState::new(Icon::Library, "No libraries yet")
                        .body("Add a Movies or TV folder to start building your library.")
                        .section(),
                ),
            );
        }
        for library in &self.libraries {
            let id = library.id;
            let auto = library.auto_refresh;
            let kind_icon = if library.kind == crate::catalog::LibraryKind::Shows {
                Icon::Tv
            } else {
                Icon::Film
            };
            let paths = div()
                .flex()
                .flex_col()
                .gap(px(3.))
                .children(library.roots.iter().map(|root| {
                    let root_id = root.id;
                    div()
                        .flex()
                        .items_center()
                        .gap(px(8.))
                        .child(
                            div()
                                .min_w_0()
                                .truncate()
                                .font_family("Menlo")
                                .text_size(px(11.))
                                .text_color(if root.available {
                                    theme::muted()
                                } else {
                                    theme::warning()
                                })
                                .child(root.path.display().to_string()),
                        )
                        .when(!root.available, |el| {
                            el.child(
                                div()
                                    .flex_none()
                                    .text_size(px(11.))
                                    .text_color(theme::warning())
                                    .child("Unavailable"),
                            )
                        })
                        .when(library.roots.len() > 1, |el| {
                            el.child(
                                div()
                                    .id(SharedString::from(format!("root-remove-{root_id}")))
                                    .flex_none()
                                    .cursor_pointer()
                                    .child(icon(Icon::Close, 12., theme::muted()))
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.catalog.remove_root(root_id);
                                        this.reload_catalog(cx);
                                        cx.notify();
                                    })),
                            )
                        })
                }));
            card = card.child(
                div()
                    .px(px(PAD))
                    .py(px(12.))
                    .flex()
                    .items_center()
                    .gap(px(12.))
                    .child(surface::icon_tile(kind_icon, 36.))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .flex()
                            .flex_col()
                            .gap(px(2.))
                            .child(surface::title(library.name.clone()))
                            .child(paths),
                    )
                    .child(
                        div()
                            .flex_none()
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .child(
                                div()
                                    .min_w(px(24.))
                                    .mr(px(6.))
                                    .text_size(px(13.))
                                    .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                                    .text_color(theme::muted())
                                    .child(library.item_count.to_string()),
                            )
                            .child(
                                badge(
                                    if auto {
                                        "Auto-refresh on"
                                    } else {
                                        "Auto-refresh off"
                                    },
                                    if auto { Tone::Success } else { Tone::Neutral },
                                )
                                .id(SharedString::from(format!("lib-auto-{id}")))
                                .cursor_pointer()
                                .on_click(cx.listener(
                                    move |this, _, _, cx| {
                                        this.catalog.set_auto_refresh(id, !auto);
                                        this.reload_catalog(cx);
                                        cx.notify();
                                    },
                                )),
                            )
                            .child(
                                Button::icon_only(format!("lib-root-{id}"), Icon::FolderPlus)
                                    .build()
                                    .on_click(cx.listener(move |this, _, window, cx| {
                                        this.add_root(id, window, cx)
                                    })),
                            )
                            .child(
                                Button::icon_only(format!("lib-scan-{id}"), Icon::Refresh)
                                    .build()
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.catalog.scan(Some(id), false);
                                        cx.notify();
                                    })),
                            )
                            .child(
                                Button::icon_only(format!("lib-remove-{id}"), Icon::Trash)
                                    .danger_hover()
                                    .build()
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.catalog.remove_library(id);
                                        this.reload_catalog(cx);
                                        cx.notify();
                                    })),
                            ),
                    ),
            );
        }
        let scan_line = if status.running {
            Some(format!(
                "Scanning {} — {} file{} checked, {} new",
                status.library.clone().unwrap_or_default(),
                status.scanned,
                if status.scanned == 1 { "" } else { "s" },
                status.added
            ))
        } else {
            status.finished_at.map(|_| {
                format!(
                    "Last scan: {} file{} checked, {} new",
                    status.scanned,
                    if status.scanned == 1 { "" } else { "s" },
                    status.added
                )
            })
        };
        div()
            .flex()
            .flex_col()
            .gap(px(12.))
            .child(card)
            .when_some(scan_line, |el, line| {
                el.child(
                    div()
                        .px(px(6.))
                        .text_size(px(12.))
                        .text_color(theme::muted())
                        .child(line),
                )
            })
            .children(status.errors.iter().map(|error| {
                div()
                    .px(px(6.))
                    .text_size(px(12.))
                    .text_color(theme::danger())
                    .child(error.clone())
            }))
            .into_any_element()
    }
}

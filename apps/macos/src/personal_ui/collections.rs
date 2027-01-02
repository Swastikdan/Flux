//! Collections: the collections screen and creating a new collection.

use gpui_kit::{div, prelude::*, px, Context, Window};

use crate::app::PlayerView;
use crate::theme;
use crate::ui::icon::{icon, Icon};

use super::{Field, TitleView};

impl PlayerView {
    /// Creates a collection named by the draft (adding the title being
    /// collected, if any) and clears the draft.
    pub fn create_collection_from_draft(&mut self, cx: &mut Context<Self>) {
        let name = self.collection_draft.trim().to_string();
        if name.is_empty() {
            return;
        }
        if let Some(id) = self.catalog.create_collection(&name) {
            self.pebbly.on_collection_created(id, &name);
            if let Some(key) = self.collection_target.clone() {
                self.catalog.toggle_in_collection(id, &key);
                let meta = self.metas.get(&key).cloned();
                self.pebbly
                    .on_collection_item_toggled(id, &key, true, meta.as_ref());
            }
            self.collection_draft.clear();
            self.reload_catalog(cx);
        }
    }

    /// New collection: a name field in a modal; Create or Return saves.
    pub fn render_new_collection_dialog(
        &self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> Option<crate::ui::controls::DialogParts> {
        use crate::ui::button::Button;
        if !self.new_collection_open {
            return None;
        }
        let body = div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(
                div()
                    .text_size(px(13.))
                    .text_color(theme::muted())
                    .child("Group movies and shows into lists. Add titles from any title page."),
            )
            .child(
                self.text_field(
                    "collection-create",
                    Field::Collection,
                    &self.collection_focus,
                    &self.collection_draft,
                    "e.g. Weekend picks",
                    window,
                    cx,
                )
                .h(px(38.))
                .px(px(14.))
                .rounded_full()
                .text_size(px(14.)),
            );
        let footer = div()
            .flex()
            .gap(px(8.))
            .child(
                Button::new("collection-create-cancel", "Cancel")
                    .build()
                    .on_click(cx.listener(|this, _, window, cx| {
                        this.new_collection_open = false;
                        this.collection_draft.clear();
                        window.focus(&this.focus_handle(), cx);
                        cx.notify();
                    })),
            )
            .child(
                Button::new("collection-create-save", "Create")
                    .primary()
                    .build()
                    .disabled(self.collection_draft.trim().is_empty())
                    .on_click(cx.listener(|this, _, window, cx| {
                        this.create_collection_from_draft(cx);
                        this.new_collection_open = false;
                        window.focus(&this.focus_handle(), cx);
                        cx.notify();
                    })),
            );
        Some(crate::ui::controls::dialog("New collection", body, footer))
    }

    pub fn render_collections(
        &self,
        _window: &Window,
        cx: &mut Context<Self>,
    ) -> gpui_kit::AnyElement {
        use crate::ui::button::Button;
        let open = |cx: &mut Context<Self>| {
            Button::new("collection-new", "New collection")
                .primary()
                .icon(Icon::Plus)
                .build()
                .on_click(cx.listener(|this, _, window, cx| {
                    this.new_collection_open = true;
                    window.focus(&this.collection_focus, cx);
                    cx.notify();
                }))
        };
        let page = div().flex().flex_col().gap(px(16.));
        if self.personal.collections.is_empty() {
            let new_button = open(cx);
            return page
                .child(crate::shell_ui::empty_state(
                    Icon::FolderHeart,
                    "No collections yet",
                    "Create lists to organize movies and shows. Watchlist, Favorites, and Hidden are in the tabs above.",
                    Some(new_button.into_any_element()),
                ))
                .into_any_element();
        }
        let mut page = page.child(div().flex().justify_end().child(open(cx)));
        for collection in &self.personal.collections {
            let id = collection.id;
            let titles: Vec<TitleView> = collection
                .titles
                .iter()
                .filter_map(|k| self.title_view(k))
                .collect();
            let count = match titles.len() {
                1 => "1 title".to_string(),
                n => format!("{n} titles"),
            };
            page = page.child(
                crate::ui::surface::card()
                    .p(px(16.))
                    .flex()
                    .flex_col()
                    .gap(px(14.))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(12.))
                            .child(
                                div()
                                    .size(px(36.))
                                    .flex_none()
                                    .rounded(px(10.))
                                    .bg(theme::surface_secondary())
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .child(icon(Icon::FolderHeart, 18., theme::muted())),
                            )
                            .child(
                                div()
                                    .flex_1()
                                    .min_w_0()
                                    .flex()
                                    .flex_col()
                                    .child(
                                        div()
                                            .text_size(px(15.))
                                            .font_weight(gpui_kit::FontWeight::BOLD)
                                            .text_color(theme::foreground())
                                            .truncate()
                                            .child(collection.name.clone()),
                                    )
                                    .child(
                                        div()
                                            .text_size(px(12.))
                                            .text_color(theme::muted())
                                            .child(count),
                                    ),
                            )
                            .child(
                                Button::icon_only(format!("collection-delete-{id}"), Icon::Trash)
                                    .danger_hover()
                                    .small()
                                    .build()
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.catalog.delete_collection(id);
                                        this.pebbly.on_collection_deleted(id);
                                        this.reload_catalog(cx);
                                        cx.notify();
                                    })),
                            ),
                    )
                    .when(titles.is_empty(), |el| {
                        el.child(
                            div()
                                .text_size(px(12.))
                                .text_color(theme::muted())
                                .child("Empty. Use Add to collection on a title page."),
                        )
                    })
                    .when(!titles.is_empty(), |el| {
                        el.child(self.title_grid(&format!("collection-{id}"), titles, cx))
                    }),
            );
        }
        page.into_any_element()
    }
}

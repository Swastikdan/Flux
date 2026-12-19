//! Rating and add-to-collection dialogs.

use gpui_kit::{div, prelude::*, px, Context, SharedString, Window};

use crate::app::PlayerView;
use crate::catalog::TitleKey;
use crate::theme;

use super::Field;

impl PlayerView {
    fn rating_stars(&self, key: &TitleKey, cx: &mut Context<Self>) -> impl IntoElement {
        let encoded = key.encode();
        let rating = self.personal.rating(key);
        div()
            .flex()
            .items_center()
            .gap(px(4.))
            .children((1..=5u8).map(|star| {
                let key = key.clone();
                div()
                    .id(SharedString::from(format!("star-{star}-{encoded}")))
                    .relative()
                    .child(crate::ui::interact::fill_layer(
                        SharedString::from(format!("star-fill-{star}-{encoded}")),
                        6.,
                        crate::ui::interact::Fill::from_rest(crate::ui::interact::clear())
                            .with_hover(theme::default()),
                    ))
                    .px(px(6.))
                    .rounded(px(6.))
                    .cursor_pointer()
                    .text_size(px(18.))
                    .text_color(if star <= rating {
                        theme::foreground()
                    } else {
                        theme::muted()
                    })
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.catalog.set_rating(&key, star);
                        this.reload_catalog(cx);
                        cx.notify();
                    }))
                    .child("★")
            }))
    }

    pub fn render_rating_dialog(
        &self,
        cx: &mut Context<Self>,
    ) -> Option<crate::ui::controls::DialogParts> {
        let key = self.rating_target.as_ref()?;
        Some(crate::ui::controls::dialog(
            "Rate title",
            self.rating_stars(key, cx),
            self.button("rating-done", "Done", true)
                .on_click(cx.listener(|this, _, _, cx| {
                    this.rating_target = None;
                    cx.notify();
                })),
        ))
    }

    pub fn render_collection_dialog(
        &self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> Option<crate::ui::controls::DialogParts> {
        let key = self
            .collection_target
            .as_ref()
            .filter(|_| self.collection_picker)?;
        let items = self.personal.collections.iter().map(|collection| {
            let id = collection.id;
            let key = key.clone();
            let member = collection.titles.contains(&key);
            crate::ui::menu::MenuRow::collection(
                format!("collection-choice-{id}"),
                collection.name.clone(),
                member,
            )
            .on_click(cx.listener(move |this, _, _, cx| {
                this.catalog.toggle_in_collection(id, &key);
                let meta = this.metas.get(&key).cloned();
                this.pebbly
                    .on_collection_item_toggled(id, &key, !member, meta.as_ref());
                this.reload_catalog(cx);
                cx.notify();
            }))
        });
        let body = div()
            .flex()
            .flex_col()
            .gap(px(10.))
            .when(!self.personal.collections.is_empty(), |el| {
                el.child(
                    div()
                        .id("collection-choices")
                        .max_h(px(156.))
                        .overflow_y_scroll()
                        .flex()
                        .flex_col()
                        .gap(px(crate::ui::menu::ITEM_GAP))
                        .children(items),
                )
            })
            .child(self.text_field(
                "collection-dialog-name",
                Field::Collection,
                &self.collection_focus,
                &self.collection_draft,
                "New collection name, then Return",
                window,
                cx,
            ));
        Some(crate::ui::controls::dialog(
            "Add to collection",
            body,
            self.button("collection-done", "Done", true)
                .on_click(cx.listener(|this, _, window, cx| {
                    this.collection_picker = false;
                    this.collection_target = None;
                    this.collection_draft.clear();
                    window.focus(&this.focus_handle(), cx);
                    cx.notify();
                })),
        ))
    }
}

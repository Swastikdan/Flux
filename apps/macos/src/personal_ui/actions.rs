//! Per-title actions: watchlist, favorite, hide and collection chips, star
//! ratings, and the rating and add-to-collection dialogs.

use gpui_kit::{div, prelude::*, px, Context, SharedString, Window};

use crate::app::PlayerView;
use crate::catalog::{Mark, TitleKey};
use crate::theme;

use super::Field;

impl PlayerView {
    fn chip(&self, id: String, label: String, active: bool) -> gpui_kit::Stateful<gpui_kit::Div> {
        let fill = if active {
            crate::ui::interact::Fill::from_rest(theme::foreground())
                .with_hover(crate::ui::surface::alpha(theme::foreground(), 0.88))
        } else {
            crate::ui::interact::Fill::from_rest(theme::default()).with_hover(theme::segment())
        };
        div()
            .id(SharedString::from(id.clone()))
            .relative()
            .child(crate::ui::interact::fill_layer(
                SharedString::from(format!("{id}-fill")),
                theme::RADIUS_LG,
                fill,
            ))
            .h(px(29.))
            .px(px(11.))
            .flex()
            .items_center()
            .gap(px(5.))
            .rounded(px(theme::RADIUS_LG))
            .cursor_pointer()
            .text_size(px(11.))
            .font_weight(gpui_kit::FontWeight::SEMIBOLD)
            .when(active, |el| el.text_color(theme::background()))
            .when(!active, |el| el.text_color(theme::foreground()))
            .child(label)
    }

    /// Watchlist, Favorite, rating, Hide and Add to Collection.
    pub fn title_actions(
        &self,
        key: &TitleKey,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let encoded = key.encode();
        let mut row = div().flex().flex_wrap().items_center().gap(px(6.));
        for (mark, label) in [
            (Mark::Watchlist, "Watchlist"),
            (Mark::Favorite, "Favorite"),
            (Mark::Hidden, "Hidden"),
        ] {
            let active = self.personal.has(key, mark);
            let key = key.clone();
            let text = match (mark, active) {
                (Mark::Hidden, false) => "Hide".to_string(),
                _ => label.to_string(),
            };
            row = row.child(
                self.chip(format!("mark-{label}-{encoded}"), text, active)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.catalog.toggle_mark(&key, mark);
                        if mark == Mark::Watchlist {
                            let meta = this.metas.get(&key).cloned();
                            this.pebbly
                                .on_toggle_watchlist(&key, !active, meta.as_ref());
                        }
                        this.reload_catalog(cx);
                        cx.notify();
                    })),
            );
        }
        let in_collections = self
            .personal
            .collections
            .iter()
            .filter(|c| c.titles.contains(key))
            .count();
        let picker_key = key.clone();
        row = row.child(self.rating_stars(key, cx)).child(
            self.chip(
                format!("collections-{encoded}"),
                if in_collections > 0 {
                    format!(
                        "In {in_collections} collection{}",
                        if in_collections == 1 { "" } else { "s" }
                    )
                } else {
                    "Add to Collection".into()
                },
                in_collections > 0 || self.collection_picker,
            )
            .on_click(cx.listener(move |this, _, window, cx| {
                this.collection_picker = !this.collection_picker;
                this.collection_target = Some(picker_key.clone());
                if this.collection_picker {
                    window.focus(&this.collection_focus.clone(), cx);
                }
                cx.notify();
            })),
        );
        let mut column = div().flex().flex_col().gap(px(10.)).child(row);
        if self.collection_picker {
            let mut picker = crate::ui::menu::panel(crate::ui::menu::MenuTone::App)
                .id("collection-picker")
                .overflow_y_scroll()
                .w(px(288.));
            for collection in &self.personal.collections {
                let id = collection.id;
                let key = key.clone();
                let member = collection.titles.contains(&key);
                picker = picker.child(
                    crate::ui::menu::MenuRow::collection(
                        format!("pick-{id}"),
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
                    })),
                );
            }
            let draft = self.collection_draft.clone();
            picker = picker.child(
                div()
                    .px(px(4.))
                    .pt(px(4.))
                    .pb(px(2.))
                    .child(self.text_field(
                        "new-collection",
                        Field::Collection,
                        &self.collection_focus,
                        &draft,
                        "New collection name, then Return",
                        window,
                        cx,
                    )),
            );
            column = column.child(picker);
        }
        column
    }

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

//! The Maintenance & diagnostics section, including the confirmed reset of
//! local data.

use gpui_kit::{div, prelude::*, px, AnyElement, Context, Window};

use crate::app::PlayerView;
use crate::theme;
use crate::ui::button::Button;
use crate::ui::icon::Icon;
use crate::ui::surface::{alpha, body, card, card_header, STACK};

impl PlayerView {
    pub(super) fn render_maintenance(&self, cx: &mut Context<Self>) -> AnyElement {
        let reset = card()
            .border_color(alpha(theme::danger(), 0.35))
            .child(card_header(
                Some(Icon::Trash),
                "Reset local data",
                None,
                Some(
                    Button::new(
                        "reset-data",
                        if self.resetting_local_data {
                            "Resetting…"
                        } else {
                            "Reset"
                        },
                    )
                    .danger()
                    .build()
                    .track_focus(&self.reset_focus)
                    .on_click(cx.listener(|this, _, window, cx| {
                        if !this.resetting_local_data {
                            // Focus first, so the dialog returns focus here.
                            window.focus(&this.reset_focus, cx);
                            this.confirm_reset(window, cx);
                        }
                    }))
                    .into_any_element(),
                ),
            ));
        div()
            .flex()
            .flex_col()
            .gap(px(STACK))
            .child(reset)
            .when(!self.maintenance_message.is_empty(), |el| {
                el.child(
                    div()
                        .px(px(4.))
                        .child(body(self.maintenance_message.clone())),
                )
            })
            .into_any_element()
    }

    fn reset_local_data(&mut self, cx: &mut Context<Self>) {
        if self.resetting_local_data {
            return;
        }
        self.resetting_local_data = true;
        self.maintenance_message.clear();
        let catalog = self.catalog.clone();
        let reset = cx.background_spawn(async move { catalog.reset_local_data() });
        cx.spawn(async move |this, cx| {
            let result = reset.await;
            this.update(cx, |this, cx| {
                this.resetting_local_data = false;
                this.maintenance_message = match result {
                    Ok(errors) => {
                        this.reload_catalog(cx);
                        this.catalog.scan(None, false);
                        if errors.is_empty() {
                            "Local data cleared. Rescanning your libraries…".into()
                        } else {
                            format!(
                                "Local data cleared and rescanning. Couldn’t delete: {}.",
                                errors.join("; ")
                            )
                        }
                    }
                    Err(error) => format!("Couldn’t reset local data: {error:#}"),
                };
                cx.notify();
            })
            .ok();
        })
        .detach();
        cx.notify();
    }

    /// Flux's dialog frame, like every other confirmation: focus trapped,
    /// Escape cancels, focus returns to the Reset button afterwards.
    fn confirm_reset(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        use crate::ui::button::Button;
        use gpui_kit::component::WindowExt as _;
        let view = cx.entity().downgrade();
        window.open_dialog(cx, move |dialog, _, _| {
            let view = view.clone();
            let body = crate::ui::surface::body(
                "Watch history, progress, matches, downloaded skip markers, cached artwork, and previews are removed and can’t be undone. Libraries, folders, lists, custom skip markers, and settings stay.",
            );
            let footer = div()
                .flex()
                .gap(px(8.))
                .child(Button::new("reset-cancel", "Cancel").build().on_click(|_, window, cx| window.close_dialog(cx)))
                .child(Button::new("reset-confirm", "Reset").danger().build().on_click(move |_, window, cx| {
                    window.close_dialog(cx);
                    view.update(cx, |this, cx| this.reset_local_data(cx)).ok();
                }));
            crate::ui::controls::open_kit_dialog(dialog, crate::ui::controls::dialog("Reset local data?", body, footer))
        });
    }
}

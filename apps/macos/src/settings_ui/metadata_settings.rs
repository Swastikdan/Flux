//! The Metadata & episode markers section and its background refresh jobs.

use gpui_kit::{div, prelude::*, px, AnyElement, Context, Window};

use crate::app::PlayerView;
use crate::theme;
use crate::ui::button::Button;
use crate::ui::icon::Icon;
use crate::ui::surface::{self, body, caption, card, card_header, row, rows, Tone, STACK};

impl PlayerView {
    fn run_marker_refresh(&mut self, cx: &mut Context<Self>) {
        if self.markers_busy {
            return;
        }
        if self.catalog.setting("skip_markers").as_deref() == Some("off") {
            self.markers_message = "Turn on community skip markers to refresh them.".into();
            cx.notify();
            return;
        }
        self.markers_busy = true;
        self.markers_message = "Looking up community markers…".into();
        cx.notify();
        let catalog = self.catalog.clone();
        let work = cx.background_spawn(async move { crate::metadata::refresh_markers(&catalog) });
        cx.spawn(async move |this, cx| {
            let (checked, found, failed) = work.await;
            this.update(cx, |this, cx| {
                this.markers_busy = false;
                this.markers_message = match (checked, failed) {
                    (0, _) => "No local files are matched yet. Refresh metadata first.".into(),
                    (checked, failed) if checked == failed => {
                        format!(
                            "Couldn’t check markers for {failed} file{}. Try again.",
                            if failed == 1 { "" } else { "s" }
                        )
                    }
                    (_, 0) => format!(
                        "Checked {checked} file{}. Found markers for {found}.",
                        if checked == 1 { "" } else { "s" }
                    ),
                    _ => format!(
                        "Found markers for {found} of {checked} file{}. Couldn’t check {failed}.",
                        if checked == 1 { "" } else { "s" }
                    ),
                };
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn run_metadata_job(&mut self, cx: &mut Context<Self>) {
        if self.metadata_busy {
            return;
        }
        self.metadata_busy = true;
        self.metadata_message = "Refreshing metadata…".into();
        cx.notify();
        let catalog = self.catalog.clone();
        let work = cx.background_spawn(async move {
            let (refreshed, unmatched, interrupted) =
                crate::metadata::refresh_metadata(&catalog, true);
            if interrupted {
                format!(
                    "Refreshed {refreshed} title{} before TMDB stopped responding. Try again later.",
                    if refreshed == 1 { "" } else { "s" }
                )
            } else {
                format!(
                    "Refreshed {refreshed} title{}. {unmatched} couldn’t be matched.",
                    if refreshed == 1 { "" } else { "s" }
                )
            }
        });
        cx.spawn(async move |this, cx| {
            let message = work.await;
            this.update(cx, |this, cx| {
                this.metadata_busy = false;
                this.metadata_message = message;
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    pub(super) fn render_metadata_settings(
        &self,
        _window: &Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let (ok, message) = self.token_status.lock().clone();
        let connected = crate::metadata::token(&self.catalog).is_some();
        let field = match &self.token_input {
            Some(input) => gpui_kit::component::input::Input::new(input)
                .mask_toggle()
                .aria_label("TMDB token")
                .flex_1()
                .min_w_0()
                .into_any_element(),
            None => div().into_any_element(),
        };
        let skip = self.catalog.setting("skip_markers").as_deref() != Some("off");
        let chapters = self.catalog.setting("chapter_markers").as_deref() != Some("off");
        let busy = self.metadata_busy;

        // Builds ship with a TMDB key, so there is nothing to paste. A key
        // someone saved earlier still takes precedence and stays editable.
        let built_in = crate::metadata::bundled_token().is_some()
            && self.catalog.stored_tmdb_token().is_none();
        let token = if built_in {
            div().child(caption(
                "Flux includes a TMDB key, so title details load automatically.",
            ))
        } else {
            div()
                .flex()
                .flex_col()
                .gap(px(8.))
                .child(
                    div().flex().items_center().gap(px(8.)).child(field).child(
                        Button::new("set-token-save", "Save & test")
                            .build()
                            .on_click(cx.listener(|this, _, _, cx| this.save_token(cx))),
                    ),
                )
                .when(!message.is_empty(), |el| {
                    el.child(caption(message).when(!ok, |el| el.text_color(theme::danger())))
                })
        };
        let tmdb = card()
            .child(card_header(
                Some(Icon::Film),
                "TMDB metadata",
                None,
                Some(
                    if connected {
                        surface::status("Connected", Tone::Success)
                    } else {
                        surface::status("Not connected", Tone::Neutral)
                    }
                    .into_any_element(),
                ),
            ))
            .children(rows(vec![
                token.into_any_element(),
                row(
                    "Metadata language",
                    None,
                    self.setting_select("metadata_language"),
                )
                .into_any_element(),
                row("Region", None, self.setting_select("metadata_region")).into_any_element(),
                row(
                    "Refresh metadata",
                    None,
                    Button::new(
                        "metadata-refresh",
                        if busy { "Working…" } else { "Refresh" },
                    )
                    .icon(Icon::Refresh)
                    .build()
                    .loading(busy)
                    .on_click(cx.listener(|this, _, _, cx| {
                        if crate::metadata::token(&this.catalog).is_some() {
                            this.run_metadata_job(cx);
                        } else {
                            this.metadata_message = "Connect TMDB to refresh metadata.".into();
                            cx.notify();
                        }
                    })),
                )
                .into_any_element(),
                row(
                    "Clear TMDB cache",
                    None,
                    Button::new("metadata-clear", "Clear cache")
                        .outline()
                        .build()
                        .on_click(cx.listener(|this, _, _, cx| {
                            if !this.metadata_busy {
                                this.metadata_message = match this.catalog.clear_tmdb_cache() {
                                    Ok(count) => format!(
                                        "Cleared {count} cached TMDB item{}.",
                                        if count == 1 { "" } else { "s" }
                                    ),
                                    Err(_) => "Couldn’t clear the TMDB cache.".into(),
                                };
                                cx.notify();
                            }
                        })),
                )
                .into_any_element(),
            ]));

        let markers = card()
            .child(card_header(
                Some(Icon::SkipForward),
                "Intro, recap & credits",
                None,
                None,
            ))
            .children(rows(vec![
                row(
                    "Community skip markers",
                    Some("IntroDB, TheIntroDB & SkipDB".into()),
                    self.toggle("set-skip", skip, cx, move |this| {
                        this.catalog
                            .set_setting("skip_markers", if skip { "off" } else { "on" })
                    }),
                )
                .into_any_element(),
                row(
                    "Video chapters",
                    None,
                    self.toggle("set-chapter-markers", chapters, cx, move |this| {
                        this.catalog
                            .set_setting("chapter_markers", if chapters { "off" } else { "on" })
                    }),
                )
                .into_any_element(),
                row(
                    "Refresh markers",
                    None,
                    Button::new(
                        "markers-refresh",
                        if self.markers_busy {
                            "Working…"
                        } else {
                            "Refresh"
                        },
                    )
                    .icon(Icon::Refresh)
                    .build()
                    .loading(self.markers_busy)
                    .on_click(cx.listener(|this, _, _, cx| this.run_marker_refresh(cx))),
                )
                .into_any_element(),
            ]))
            .when(!self.markers_message.is_empty(), |el| {
                el.child(
                    body(self.markers_message.clone())
                        .px(px(surface::PAD))
                        .pb(px(12.)),
                )
            });
        div()
            .flex()
            .flex_col()
            .gap(px(STACK))
            .when(!self.metadata_message.is_empty(), |el| {
                el.child(div().px(px(4.)).child(body(self.metadata_message.clone())))
            })
            .child(tmdb)
            .child(markers)
            .into_any_element()
    }
}

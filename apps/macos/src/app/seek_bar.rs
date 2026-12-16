//! The seek line with its thumbnail preview, and the volume popover.

use std::time::{Duration, Instant};

use gpui_kit::{
    canvas, div, img, prelude::*, px, Context, MouseButton, MouseDownEvent, MouseMoveEvent,
    MouseUpEvent, ScrollEvent, TestSupportExt as _,
};

use crate::theme;

use super::{black, format_time, panel_bg, volume_icon, white, PlayerView, PREVIEW_WIDTH};

impl PlayerView {
    pub(super) fn render_seek_bar(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let duration = self.state.duration.max(0.0);
        let progress = if duration > 0.0 {
            (self.state.position / duration).clamp(0.0, 1.0) as f32
        } else {
            0.0
        };
        let buffered = if duration > 0.0 {
            (self.state.buffered / duration).clamp(0.0, 1.0) as f32
        } else {
            0.0
        };
        let shown = self.scrub_fraction.unwrap_or(progress);
        let engaged = self.hover_fraction.is_some() || self.scrub_fraction.is_some();
        let track_height = if engaged { 6. } else { 3. };
        let bounds_cell = self.seek_bounds.clone();

        let chapter_marks = self
            .state
            .chapters
            .iter()
            .filter(|chapter| chapter.time > 0.5 && duration > 0.0)
            .map(|chapter| {
                div()
                    .absolute()
                    .top_0()
                    .bottom_0()
                    .left(gpui_kit::relative((chapter.time / duration) as f32))
                    .w(px(3.))
                    .bg(black(0.85))
            })
            .collect::<Vec<_>>();

        div()
            .id("seek-bar")
            .test_support()
            .relative()
            .h(px(26.))
            .w_full()
            .flex()
            .items_center()
            .cursor_pointer()
            .child(
                canvas(move |bounds, _, _| bounds_cell.set(bounds), |_, _, _, _| {})
                    .absolute()
                    .size_full(),
            )
            .child(
                div()
                    .relative()
                    .w_full()
                    .h(px(track_height))
                    .rounded_full()
                    .overflow_hidden()
                    .bg(white(0.22))
                    .child(
                        div()
                            .absolute()
                            .top_0()
                            .bottom_0()
                            .left_0()
                            .w(gpui_kit::relative(buffered))
                            .bg(white(0.28)),
                    )
                    .when_some(
                        self.hover_fraction
                            .filter(|_| self.scrub_fraction.is_none()),
                        |el, hover| {
                            el.child(
                                div()
                                    .absolute()
                                    .top_0()
                                    .bottom_0()
                                    .left(gpui_kit::relative(hover.min(shown)))
                                    .w(gpui_kit::relative((hover - shown).abs()))
                                    .bg(white(0.35)),
                            )
                        },
                    )
                    .child(
                        div()
                            .absolute()
                            .top_0()
                            .bottom_0()
                            .left_0()
                            .w(gpui_kit::relative(shown))
                            .bg(white(0.97)),
                    )
                    .children(chapter_marks),
            )
            .child(
                div()
                    .absolute()
                    .top(px(13. - 7.))
                    .left(gpui_kit::relative(shown))
                    .ml(px(-7.))
                    .size(px(14.))
                    .rounded_full()
                    .bg(white(1.0))
                    .shadow_md()
                    .opacity(if engaged { 1.0 } else { 0.0 }),
            )
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, event: &MouseDownEvent, _, cx| {
                    cx.stop_propagation();
                    let fraction = Self::fraction_at(this.seek_bounds.get(), event.position);
                    this.begin_scrub(fraction);
                    cx.notify();
                }),
            )
    }

    pub(super) fn render_preview(&self) -> Option<impl IntoElement> {
        let seconds = self.preview_seconds()?;
        let seek = self.seek_bounds.get();
        let width = f32::from(seek.size.width);
        if width <= 0.0 {
            return None;
        }
        let fraction = self.scrub_fraction.or(self.hover_fraction)?;
        let aspect = self
            .preview_image
            .as_ref()
            .map(|(_, image)| {
                let s = image.size(0);
                s.height.0 as f32 / s.width.0.max(1) as f32
            })
            .unwrap_or(9.0 / 16.0);
        let height = PREVIEW_WIDTH * aspect;
        let center = fraction * width;
        let left = (center - PREVIEW_WIDTH / 2.0).clamp(0.0, (width - PREVIEW_WIDTH).max(0.0));
        let chapter = self
            .state
            .chapters
            .iter()
            .rev()
            .find(|chapter| chapter.time <= seconds)
            .map(|chapter| chapter.title.clone());
        let image = self.preview_image.as_ref().map(|(_, image)| image.clone());
        let radius = 10.;

        Some(
            div()
                .absolute()
                .left(px(left))
                .bottom(px(30.))
                .w(px(PREVIEW_WIDTH))
                .flex()
                .flex_col()
                .items_center()
                .gap(px(6.))
                .child(
                    div()
                        .w(px(PREVIEW_WIDTH))
                        .h(px(height))
                        .rounded(px(radius))
                        .overflow_hidden()
                        .bg(black(0.85))
                        .border_1()
                        .border_color(white(0.16))
                        .shadow_lg()
                        .when_some(image, |el, image| {
                            el.child(img(image).size_full().rounded(px(radius - 1.)))
                        })
                        .when(self.preview_image.is_none(), |el| {
                            el.flex().items_center().justify_center().child(
                                div().text_xs().text_color(white(0.5)).child(
                                    if self.previews.as_ref().and_then(|p| p.failure()).is_some() {
                                        "No preview"
                                    } else {
                                        "Loading…"
                                    },
                                ),
                            )
                        }),
                )
                .child(
                    div()
                        .flex()
                        .gap(px(6.))
                        .px(px(8.))
                        .py(px(3.))
                        .rounded(px(6.))
                        .bg(black(0.7))
                        .text_sm()
                        .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                        .text_color(white(0.95))
                        .when_some(chapter, |el, title| {
                            el.child(div().text_color(white(0.65)).child(title))
                        })
                        .child(format_time(seconds)),
                ),
        )
    }

    fn set_volume_hover(&mut self, hovered: bool) {
        // One popover at a time: the volume panel replaces an open menu
        // instead of opening underneath it.
        if hovered && !self.volume_hover {
            self.menu = None;
        }
        self.volume_hover = hovered;
        // A short grace period lets the pointer cross the gap between the
        // speaker button and the popover below it.
        self.volume_hover_until = (!hovered).then(|| Instant::now() + Duration::from_millis(280));
    }

    /// Self-test hook: show the volume popover as if hovered.
    pub fn debug_open_volume(&mut self) {
        self.volume_hover = true;
    }

    fn volume_open(&self) -> bool {
        self.volume_hover || self.dragging_volume || self.volume_hover_until.is_some()
    }

    /// Speaker button with a vertical slider that drops down beneath it.
    pub(super) fn render_volume(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let level = if self.state.muted {
            0.0
        } else {
            (self.state.volume as f32 / 100.0).clamp(0.0, 1.0)
        };
        let open = self.volume_open();
        let bounds_cell = self.volume_bounds.clone();
        let dragging = self.dragging_volume;
        let player = cx.entity().downgrade();
        div()
            .relative()
            .child(
                self.icon_button(
                    "mute",
                    volume_icon(self.state.volume, self.state.muted),
                    22.,
                    open,
                    cx,
                    |this, _, _| this.toggle_mute(),
                )
                .on_hover(cx.listener(|this, hovered: &bool, _, cx| {
                    this.set_volume_hover(*hovered);
                    cx.notify();
                })),
            )
            .when(open, |el| {
                el.child(
                    gpui_kit::deferred(
                        div()
                            .id("volume-popover")
                            .occlude()
                            .absolute()
                            .top(px(46.))
                            .left(px(-2.))
                            .w(px(44.))
                            .h(px(148.))
                            .py(px(14.))
                            .rounded(px(theme::RADIUS_LG))
                            .bg(panel_bg())
                            .flex()
                            .justify_center()
                            .cursor_pointer()
                            .on_hover(cx.listener(|this, hovered: &bool, _, cx| {
                                this.set_volume_hover(*hovered);
                                cx.notify();
                            }))
                            .on_mouse_down(
                                MouseButton::Left,
                                cx.listener(|this, event: &MouseDownEvent, _, cx| {
                                    cx.stop_propagation();
                                    this.dragging_volume = true;
                                    this.set_volume_from(event.position);
                                    cx.notify();
                                }),
                            )
                            .on_scroll(cx.listener(|this, event: &ScrollEvent, _, cx| {
                                cx.stop_propagation();
                                let delta = f32::from(event.delta.pixel_delta(px(16.)).y);
                                if delta.abs() > 0.5 {
                                    this.change_volume(if delta > 0.0 { 2.0 } else { -2.0 });
                                    cx.notify();
                                }
                            }))
                            .child(
                                div()
                                    .relative()
                                    .w(px(4.))
                                    .h_full()
                                    .rounded_full()
                                    .bg(white(0.22))
                                    .child(
                                        canvas(
                                            move |bounds, _, _| bounds_cell.set(bounds),
                                            move |_, _, window, _| {
                                                // Track the drag at window level: GPUI only sends
                                                // element mouse-move listeners to hovered elements,
                                                // and this occluding popover hides the player layer
                                                // that otherwise follows the pointer.
                                                if !dragging {
                                                    return;
                                                }
                                                let moved = player.clone();
                                                window.on_mouse_event(
                                                    move |event: &MouseMoveEvent, phase, _, cx| {
                                                        if phase == gpui_kit::DispatchPhase::Capture
                                                        {
                                                            let _ = moved.update(cx, |this, cx| {
                                                                if this.dragging_volume {
                                                                    this.poke();
                                                                    this.set_volume_from(
                                                                        event.position,
                                                                    );
                                                                    cx.notify();
                                                                }
                                                            });
                                                        }
                                                    },
                                                );
                                                let released = player.clone();
                                                window.on_mouse_event(
                                                    move |event: &MouseUpEvent, phase, _, cx| {
                                                        if phase == gpui_kit::DispatchPhase::Capture
                                                            && event.button == MouseButton::Left
                                                        {
                                                            let _ =
                                                                released.update(cx, |this, cx| {
                                                                    this.dragging_volume = false;
                                                                    cx.notify();
                                                                });
                                                        }
                                                    },
                                                );
                                            },
                                        )
                                        .absolute()
                                        .size_full(),
                                    )
                                    .child(
                                        div()
                                            .absolute()
                                            .left_0()
                                            .right_0()
                                            .bottom_0()
                                            .h(gpui_kit::relative(level))
                                            .rounded_full()
                                            .bg(theme::foreground()),
                                    )
                                    .child(
                                        div()
                                            .absolute()
                                            .left(px(-5.))
                                            .bottom(gpui_kit::relative(level))
                                            .mb(px(-7.))
                                            .size(px(14.))
                                            .rounded_full()
                                            .bg(theme::foreground()),
                                    ),
                            ),
                    )
                    .with_priority(3),
                )
            })
    }
}

//! The [`Render`] implementation that layers the video, chrome, menus and
//! overlays.

use std::time::Duration;

use gpui_kit::{
    div, prelude::*, px, rgba, ClickEvent, Context, ExternalPaths, MouseButton, ScrollEvent, Window,
};

use crate::theme;
use crate::ui::icon::{icon, Icon};
use crate::ui::motion::{Easing, MotionSpec, TweenExt};

use super::{black, white, PlayerView};

impl Render for PlayerView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        crate::assets::begin_artwork_frame(window, cx);
        self.ensure_setting_selects(window, cx);
        self.sync_kit_dialog(window, cx);
        let has_media = self.media.is_some();
        let chrome_target = if self.controls_wanted() { 1.0 } else { 0.0 };
        // Flux for Mac ships dark only until a light theme is actually needed.
        if theme::set_light(false) {
            cx.defer(|cx| theme::apply_kit_theme(cx));
        }
        self.viewport = window.viewport_size();

        div()
            .id("player")
            .track_focus(&self.focus)
            .key_context("Player")
            .size_full()
            .relative()
            .overflow_hidden()
            .font_family("Archivo")
            // No background: the libmpv surface underneath shows through.
            .on_key_down(cx.listener(Self::on_key_down))
            .on_key_up(cx.listener(Self::on_key_up))
            .on_mouse_move(cx.listener(Self::on_mouse_move))
            .on_mouse_up(MouseButton::Left, cx.listener(Self::on_mouse_up))
            .on_mouse_up_out(MouseButton::Left, cx.listener(Self::on_mouse_up))
            .on_drop(cx.listener(|this, paths: &ExternalPaths, window, cx| {
                this.on_drop_paths(paths, window, cx)
            }))
            .on_scroll(cx.listener(|this, event: &ScrollEvent, _, cx| {
                if this.media.is_none() {
                    return;
                }
                let delta = f32::from(event.delta.pixel_delta(px(16.)).y);
                if delta.abs() > 0.5 {
                    this.poke();
                    this.change_volume(if delta > 0.0 { 2.0 } else { -2.0 });
                    cx.notify();
                }
            }))
            .when(!has_media, |el| el.child(self.render_shell(window, cx)))
            .when_some(self.video.clone().filter(|_| has_media), |el, video| {
                el.child(div().absolute().inset_0().child(video))
            })
            .when(has_media && self.video.is_none(), |el| {
                el.child(
                    div()
                        .absolute()
                        .inset_0()
                        .bg(black(1.0))
                        .flex()
                        .items_center()
                        .justify_center()
                        .child(icon(Icon::Pip, 56., white(0.35))),
                )
            })
            .when(has_media, |el| {
                el.child(
                    // Click the picture to play/pause, double-click for fullscreen.
                    div()
                        .id("surface")
                        .absolute()
                        .inset_0()
                        .on_click(cx.listener(|this, event: &ClickEvent, window, cx| {
                            if this.menu.take().is_some() || this.menu_just_dismissed().is_some() {
                                cx.notify();
                                return;
                            }
                            match event.click_count() {
                                1 => this.toggle_pause(),
                                2 => {
                                    this.toggle_pause();
                                    this.osd = None;
                                    window.toggle_fullscreen();
                                }
                                _ => {}
                            }
                            cx.notify();
                        })),
                )
                .when(self.state.buffering, |el| {
                    el.child(
                        div()
                            .absolute()
                            .inset_0()
                            .flex()
                            .items_center()
                            .justify_center()
                            .child(
                                div()
                                    .px(px(14.))
                                    .py(px(6.))
                                    .rounded_full()
                                    .bg(black(0.6))
                                    .text_sm()
                                    .text_color(white(0.9))
                                    .child("Buffering…"),
                            ),
                    )
                })
                .children(self.render_osd())
                .when(self.standalone_file, |el| {
                    el.child(
                        div()
                            .absolute()
                            .top(px(if window.is_fullscreen() { 16. } else { 36. }))
                            .left(px(16.))
                            .child(
                                self.icon_button(
                                    "close",
                                    Icon::Close,
                                    24.,
                                    false,
                                    cx,
                                    Self::close_media,
                                )
                                .w(px(90.))
                                .gap(px(6.))
                                .bg(black(0.65))
                                .text_sm()
                                .text_color(white(0.95))
                                .child("Close"),
                            ),
                    )
                })
                .when(!self.standalone_file, |el| {
                    el.child(
                        // Above the video: GPUI 0.3 only calls mouse listeners on
                        // hovered elements, and the native video view blocks hover
                        // for everything painted before it (the player root).
                        div()
                            .id("player-chrome-layer")
                            .absolute()
                            .inset_0()
                            .on_mouse_move(cx.listener(Self::on_mouse_move))
                            .on_mouse_up(MouseButton::Left, cx.listener(Self::on_mouse_up))
                            .on_mouse_up_out(MouseButton::Left, cx.listener(Self::on_mouse_up))
                            .on_scroll(cx.listener(|this, event: &ScrollEvent, _, cx| {
                                let delta = f32::from(event.delta.pixel_delta(px(16.)).y);
                                if delta.abs() > 0.5 {
                                    this.poke();
                                    this.change_volume(if delta > 0.0 { 2.0 } else { -2.0 });
                                    cx.notify();
                                }
                            }))
                            .child(self.render_header(window, cx))
                            .child(self.render_footer(cx))
                            .with_tween(
                                "player-chrome",
                                chrome_target,
                                MotionSpec::new(
                                    Duration::from_millis(if chrome_target > 0.5 {
                                        180
                                    } else {
                                        220
                                    }),
                                    Duration::ZERO,
                                    Easing::Standard,
                                ),
                                |el, t| el.opacity(t),
                            ),
                    )
                })
                .children(self.render_up_next(cx))
                .children(self.render_actions(cx))
                .when_some(self.menu.filter(|_| self.controls_wanted()), |el, menu| {
                    el.child(self.render_menu(menu, cx))
                })
            })
            .when_some(self.state.error.clone(), |el, error| {
                el.child(
                    div()
                        .absolute()
                        .top(px(44.))
                        .left_0()
                        .right_0()
                        .flex()
                        .justify_center()
                        .child(
                            div()
                                .max_w(px(520.))
                                .px(px(16.))
                                .py(px(10.))
                                .rounded(px(12.))
                                .bg(rgba(0x3a1416f0))
                                .border_1()
                                .border_color(rgba(0xdb3b3e66))
                                .text_sm()
                                .text_color(white(0.95))
                                .child(error),
                        ),
                )
            })
    }
}

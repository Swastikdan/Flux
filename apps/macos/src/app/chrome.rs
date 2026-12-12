//! Player chrome: on-screen messages, the header, the footer transport,
//! the "Up next" card and the skip / next-episode actions.

use gpui_kit::{
    div, linear_color_stop, linear_gradient, prelude::*, px, rgba, Context, MouseButton, Window,
};

use crate::ui::icon::{icon, Icon};

use super::{
    black, format_time, near_episode_end, trim_number, white, Menu, PlayerView, AUTOPLAY_COUNTDOWN,
};

impl PlayerView {
    pub(super) fn render_osd(&self) -> Option<impl IntoElement> {
        let osd = self.osd.clone()?;
        let age = osd.at.elapsed().as_secs_f32();
        let opacity = if age < 0.6 {
            1.0
        } else {
            (1.0 - (age - 0.6) / 0.3).max(0.0)
        };
        let scale = 1.0 + (0.12 * (1.0 - (age / 0.25).min(1.0)));
        Some(
            div()
                .absolute()
                .inset_0()
                .flex()
                .items_center()
                .justify_center()
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .items_center()
                        .gap(px(8.))
                        .opacity(opacity)
                        .child(
                            div()
                                .size(px(72. * scale))
                                .rounded_full()
                                .bg(black(0.55))
                                .flex()
                                .items_center()
                                .justify_center()
                                .child(icon(osd.icon, 32. * scale, white(1.0))),
                        )
                        .when(!osd.text.is_empty(), |el| {
                            el.child(
                                div()
                                    .px(px(12.))
                                    .py(px(4.))
                                    .rounded_full()
                                    .bg(black(0.55))
                                    .text_sm()
                                    .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                                    .text_color(white(0.95))
                                    .child(osd.text),
                            )
                        }),
                ),
        )
    }

    pub(super) fn icon_button(
        &self,
        id: &'static str,
        icon_name: Icon,
        size_px: f32,
        active: bool,
        cx: &mut Context<Self>,
        on_click: impl Fn(&mut Self, &mut Window, &mut Context<Self>) + 'static,
    ) -> gpui_kit::Stateful<gpui_kit::Div> {
        div()
            .id(id)
            .size(px(size_px + 18.))
            .flex()
            .items_center()
            .justify_center()
            .rounded_full()
            .cursor_pointer()
            .when(active, |el| el.bg(white(0.16)))
            .hover(|style| style.bg(white(0.12)))
            .active(|style| style.bg(white(0.2)))
            .on_click(cx.listener(move |this, _, window, cx| {
                cx.stop_propagation();
                this.poke();
                on_click(this, window, cx);
                cx.notify();
            }))
            .relative()
            .child(icon(icon_name, size_px, white(0.95)))
            // The web player labels its seek buttons with the step.
            .when(matches!(icon_name, Icon::Back | Icon::Forward), |el| {
                el.child(
                    div()
                        .absolute()
                        .inset_0()
                        .flex()
                        .items_center()
                        .justify_center()
                        .text_size(px(size_px * 0.32))
                        .font_weight(gpui_kit::FontWeight::BOLD)
                        .text_color(white(0.95))
                        .child("10"),
                )
            })
    }

    /// Top: close + title/episode on the left, utilities on the right.
    pub(super) fn render_header(
        &self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let identity = self.identity.clone();
        let title = identity
            .as_ref()
            .map(|i| i.title.clone())
            .or_else(|| self.state.title.clone())
            .unwrap_or_default();
        let subtitle = identity.as_ref().and_then(|i| i.subtitle());
        let menu = self.menu;
        let fullscreen = window.is_fullscreen();
        // Leave room for the traffic lights when windowed.
        let top = if fullscreen { 28. } else { 44. };

        div()
            .absolute()
            .top_0()
            .left_0()
            .right_0()
            .pt(px(top))
            .pb(px(70.))
            .px(px(28.))
            .bg(linear_gradient(
                180.,
                linear_color_stop(black(0.75), 0.),
                linear_color_stop(black(0.0), 1.),
            ))
            .flex()
            .items_start()
            .justify_between()
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .child(
                div()
                    .flex()
                    .items_start()
                    .gap(px(14.))
                    .min_w_0()
                    .child(self.icon_button(
                        "close",
                        Icon::Close,
                        24.,
                        false,
                        cx,
                        |this, window, cx| this.close_media(window, cx),
                    ))
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(6.))
                            .pt(px(2.))
                            .min_w_0()
                            .child(
                                div()
                                    .text_size(px(30.))
                                    .line_height(px(36.))
                                    .font_weight(gpui_kit::FontWeight::BOLD)
                                    .text_color(white(1.0))
                                    .truncate()
                                    .child(title),
                            )
                            .when_some(subtitle, |el, subtitle| {
                                el.child(
                                    div()
                                        .text_size(px(18.))
                                        .font_weight(gpui_kit::FontWeight::MEDIUM)
                                        .text_color(white(0.92))
                                        .truncate()
                                        .child(subtitle),
                                )
                            }),
                    ),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .flex_none()
                    .child(self.icon_button(
                        "subtitles",
                        if self.state.subtitle_id.is_some() {
                            Icon::SubtitlesOn
                        } else {
                            Icon::Subtitles
                        },
                        22.,
                        self.state.subtitle_id.is_some(),
                        cx,
                        |this, _, _| this.toggle_subtitles(),
                    ))
                    .child(self.render_volume(cx))
                    .child(self.icon_button(
                        "pip",
                        Icon::Pip,
                        22.,
                        self.video.is_none(),
                        cx,
                        Self::toggle_pip,
                    ))
                    .child(self.icon_button(
                        "fullscreen",
                        if fullscreen {
                            Icon::FullscreenExit
                        } else {
                            Icon::Fullscreen
                        },
                        22.,
                        false,
                        cx,
                        |_, window, _| window.toggle_fullscreen(),
                    ))
                    .child(
                        div()
                            .id("speed")
                            .h(px(40.))
                            .min_w(px(40.))
                            .px(px(8.))
                            .flex()
                            .items_center()
                            .justify_center()
                            .rounded_full()
                            .cursor_pointer()
                            .text_size(px(18.))
                            .font_weight(gpui_kit::FontWeight::MEDIUM)
                            .text_color(white(0.95))
                            .when(menu == Some(Menu::Speed), |el| el.bg(white(0.16)))
                            .hover(|style| style.bg(white(0.12)))
                            .on_click(cx.listener(|this, _, _, cx| {
                                cx.stop_propagation();
                                this.toggle_menu(Menu::Speed);
                                cx.notify();
                            }))
                            .child(format!("{}x", trim_number(self.state.speed))),
                    )
                    .child(self.icon_button(
                        "more",
                        Icon::More,
                        22.,
                        menu == Some(Menu::More),
                        cx,
                        |this, _, _| this.toggle_menu(Menu::More),
                    )),
            )
    }

    /// Bottom: time · seek line · duration, centred transport, and the
    /// "Up next" card: a preview in the last minute, and the autoplay
    /// countdown (Cancel / Play now) once the episode ends.
    pub(super) fn render_up_next(&self, cx: &mut Context<Self>) -> Option<impl IntoElement> {
        let next = self.next_episode.clone()?;
        let state = &self.state;
        if !(near_episode_end(state) || state.ended) || self.autoplay_cancelled && state.ended {
            return None;
        }
        let item = self.items.iter().find(|i| i.path == next);
        let em = self.episode_metas.get(&next);
        let still = em
            .and_then(|m| m.still.clone())
            .or_else(|| item.and_then(|i| i.backdrop.clone().or(i.poster.clone())));
        let code = item
            .and_then(|i| i.episode)
            .map(|e| format!("Episode {e}"))
            .unwrap_or_else(|| "Next episode".into());
        let name = em
            .and_then(|m| m.name.clone())
            .or_else(|| item.and_then(|i| i.episode_title.clone()));
        let countdown = self.autoplay_at.map(|at| {
            AUTOPLAY_COUNTDOWN
                .saturating_sub(at.elapsed())
                .as_secs_f32()
                .ceil() as u32
        });
        let button = |id: &'static str, label: &'static str, primary: bool| {
            div()
                .id(id)
                .h(px(32.))
                .px(px(16.))
                .flex()
                .items_center()
                .rounded_full()
                .cursor_pointer()
                .text_size(px(13.))
                .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                .when(primary, |el| {
                    el.bg(white(0.97))
                        .text_color(black(0.95))
                        .hover(|s| s.bg(white(0.85)))
                })
                .when(!primary, |el| {
                    el.bg(rgba(0x27272ae6))
                        .text_color(white(0.97))
                        .hover(|s| s.bg(rgba(0x3f3f46f0)))
                })
                .child(label)
        };
        Some(
            div()
                .absolute()
                .right(px(28.))
                .bottom(px(150.))
                .w(px(340.))
                .p(px(10.))
                .flex()
                .gap(px(12.))
                .rounded(px(14.))
                .bg(rgba(0x18181bf0))
                .border_1()
                .border_color(white(0.08))
                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                .child(
                    div()
                        .relative()
                        .w(px(128.))
                        .h(px(72.))
                        .flex_none()
                        .rounded(px(8.))
                        .overflow_hidden()
                        .bg(white(0.08))
                        .when_some(still, |el, p| el.child(crate::assets::artwork_cover(p, 8.))),
                )
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .flex()
                        .flex_col()
                        .gap(px(4.))
                        .child(div().text_size(px(11.)).text_color(white(0.6)).child(
                            match countdown {
                                Some(n) => format!("Playing next in {n}s"),
                                None => "Up next".into(),
                            },
                        ))
                        .child(
                            div()
                                .text_size(px(14.))
                                .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                                .text_color(white(0.97))
                                .truncate()
                                .child(match name {
                                    Some(n) => format!("{code} · {n}"),
                                    None => code,
                                }),
                        )
                        .child(
                            div()
                                .pt(px(4.))
                                .flex()
                                .gap(px(8.))
                                .child(button("up-next-play", "Play now", true).on_click(
                                    cx.listener(|this, _, window, cx| {
                                        cx.stop_propagation();
                                        this.autoplay_fired = true;
                                        this.play_next(window, cx);
                                    }),
                                ))
                                .when(countdown.is_some(), |el| {
                                    el.child(button("up-next-cancel", "Cancel", false).on_click(
                                        cx.listener(|this, _, _, cx| {
                                            cx.stop_propagation();
                                            this.autoplay_cancelled = true;
                                            this.autoplay_at = None;
                                            cx.notify();
                                        }),
                                    ))
                                }),
                        ),
                ),
        )
    }

    pub(super) fn render_footer(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let state = &self.state;
        let shown = self
            .scrub_fraction
            .map(|f| f as f64 * state.duration)
            .unwrap_or(state.position);
        let playing = !(state.paused || state.ended);
        let time = |text: String| {
            div()
                .flex_none()
                .min_w(px(58.))
                .text_size(px(18.))
                .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                .text_color(white(0.96))
                .child(text)
        };

        div()
            .id("footer")
            .absolute()
            .left_0()
            .right_0()
            .bottom_0()
            .pt(px(110.))
            .px(px(28.))
            .pb(px(18.))
            .bg(linear_gradient(
                180.,
                linear_color_stop(black(0.0), 0.),
                linear_color_stop(black(0.8), 1.),
            ))
            .on_hover(cx.listener(|this, hovered: &bool, _, cx| {
                this.over_controls = *hovered;
                cx.notify();
            }))
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_click(|_, _, cx| cx.stop_propagation())
            .flex()
            .flex_col()
            .gap(px(10.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(18.))
                    .child(time(format_time(shown)))
                    .child(
                        div()
                            .relative()
                            .flex_1()
                            .child(self.render_seek_bar(cx))
                            .children(self.render_preview()),
                    )
                    .child(time(format_time(state.duration))),
            )
            .child(
                div()
                    .relative()
                    .h(px(64.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(28.))
                            .child(self.icon_button(
                                "back",
                                Icon::Back,
                                28.,
                                false,
                                cx,
                                |this, _, _| this.seek_by(-10.0),
                            ))
                            .child(
                                div()
                                    .id("play")
                                    .size(px(64.))
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .rounded_full()
                                    .cursor_pointer()
                                    .bg(rgba(0x27272ad9))
                                    .hover(|style| style.bg(rgba(0x3f3f46e6)))
                                    .active(|style| style.bg(rgba(0x52525bf0)))
                                    .occlude()
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        cx.stop_propagation();
                                        this.poke();
                                        this.toggle_pause();
                                        cx.notify();
                                    }))
                                    .child(icon(
                                        if playing { Icon::Pause } else { Icon::Play },
                                        30.,
                                        white(1.0),
                                    )),
                            )
                            .child(self.icon_button(
                                "forward",
                                Icon::Forward,
                                28.,
                                false,
                                cx,
                                |this, _, _| this.seek_by(10.0),
                            )),
                    ),
            )
    }

    /// Next Episode / Skip actions, bottom right. Painted above the chrome
    /// and kept on screen while it is hidden, so a skip is always one click.
    pub(super) fn render_actions(&self, cx: &mut Context<Self>) -> Option<impl IntoElement> {
        let visible = self.controls_wanted();
        let skip = self.active_segment();
        let auto_skip = self.auto_skip.as_ref();
        let next = self.next_episode.is_some() && visible;
        if skip.is_none() && auto_skip.is_none() && !next {
            return None;
        }
        let action = |id: &'static str, label: String, primary: bool| {
            div()
                .id(id)
                .h(px(40.))
                .px(px(20.))
                .flex()
                .items_center()
                .rounded_full()
                .cursor_pointer()
                .text_size(px(16.))
                .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                .when(primary, |el| {
                    el.bg(white(0.97))
                        .text_color(black(0.95))
                        .hover(|s| s.bg(white(0.85)))
                })
                .when(!primary, |el| {
                    el.bg(rgba(0x27272ae6))
                        .text_color(white(0.97))
                        .hover(|s| s.bg(rgba(0x3f3f46f0)))
                })
                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                .child(label)
        };
        Some(
            div()
                .absolute()
                .right(px(28.))
                // Level with the transport row, or lower when the chrome is hidden.
                .bottom(px(if !visible {
                    40.
                } else if f32::from(self.viewport.width) < 900. {
                    128.
                } else {
                    31.
                }))
                .flex()
                .items_center()
                .gap(px(12.))
                .when(next, |el| {
                    el.child(
                        action("next", "Next Episode".into(), false).on_click(cx.listener(
                            |this, _, window, cx| {
                                cx.stop_propagation();
                                this.autoplay_fired = true;
                                this.play_next(window, cx);
                            },
                        )),
                    )
                })
                .when_some(auto_skip, |el, cd| {
                    let total = flux_media_core::markers::AUTO_SKIP_COUNTDOWN_SECONDS as f32;
                    let progress = (cd.elapsed.as_secs_f32() / total).clamp(0.0, 1.0);
                    let remaining = (total - cd.elapsed.as_secs_f32()).ceil().max(1.0) as u64;
                    let kind = cd.kind;
                    let end = cd.end;
                    el.child(
                        action("watch-intro", kind.watch_label().into(), false).on_click(
                            cx.listener(move |this, _, _, cx| {
                                cx.stop_propagation();
                                this.cancel_auto_skip(kind, cx);
                            }),
                        ),
                    )
                    .child(
                        div()
                            .id("skip-intro")
                            .h(px(40.))
                            .px(px(20.))
                            .relative()
                            .overflow_hidden()
                            .flex()
                            .items_center()
                            .rounded_full()
                            .cursor_pointer()
                            .bg(white(0.97))
                            .text_color(black(0.95))
                            .hover(|s| s.bg(white(0.85)))
                            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                            .on_click(cx.listener(move |this, _, window, cx| {
                                cx.stop_propagation();
                                this.run_skip(Some(kind), kind.skip_label(), end, window, cx);
                            }))
                            .child(
                                div()
                                    .absolute()
                                    .top_0()
                                    .bottom_0()
                                    .left_0()
                                    .w(gpui_kit::relative(progress))
                                    .bg(rgba(0x00000024)),
                            )
                            .child(
                                div()
                                    .relative()
                                    .text_size(px(16.))
                                    .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                                    .child(format!("{} · {remaining}s", kind.skip_label())),
                            ),
                    )
                })
                .when(auto_skip.is_none(), |el| {
                    el.when_some(skip, |el, (kind, label, end)| {
                        el.child(
                            action("skip-intro", label.into(), true).on_click(cx.listener(
                                move |this, _, window, cx| {
                                    cx.stop_propagation();
                                    this.run_skip(Some(kind), label, end, window, cx);
                                },
                            )),
                        )
                    })
                }),
        )
    }
}

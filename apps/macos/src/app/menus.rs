//! Player menus: audio, subtitles, speed, chapters, subtitle search and
//! style, and the Settings root.

use std::time::Instant;

use gpui_kit::{
    div, prelude::*, px, rgba, Context, MouseButton, ScrollEvent, SharedString, Window,
};

use crate::mpv::{self, TrackKind};
use crate::theme;
use crate::ui::icon::{icon, Icon};

use super::{format_time, signed_seconds, trim_number, white, Menu, PlayerView, SUB_SIZES};

impl PlayerView {
    /// A track row: canonical media-tone radio row with an optional detail.
    fn menu_row(
        &self,
        id: impl Into<SharedString>,
        label: String,
        detail: String,
        selected: bool,
        cx: &mut Context<Self>,
        on_click: impl Fn(&mut Self, &mut Window, &mut Context<Self>) + 'static,
    ) -> crate::ui::menu::MenuRow {
        let row = crate::ui::menu::MenuRow::radio(id, label, selected)
            .tone(crate::ui::menu::MenuTone::Media);
        let row = if detail.is_empty() {
            row
        } else {
            row.detail(detail)
        };
        row.on_click(cx.listener(move |this, _, window, cx| {
            cx.stop_propagation();
            on_click(this, window, cx);
            cx.notify();
        }))
    }

    fn stepper(
        &self,
        id: &'static str,
        label: &'static str,
        value: String,
        cx: &mut Context<Self>,
        minus: impl Fn(&mut Self) + 'static,
        plus: impl Fn(&mut Self) + 'static,
    ) -> impl IntoElement {
        let small = |id: String, name: Icon| {
            div()
                .id(SharedString::from(id))
                .size(px(26.))
                .flex()
                .items_center()
                .justify_center()
                .rounded_full()
                .cursor_pointer()
                .bg(white(0.08))
                .hover(|style| style.bg(white(0.18)))
                .child(icon(name, 14., white(0.9)))
        };
        div()
            .flex()
            .items_center()
            .justify_between()
            .px(px(10.))
            .py(px(5.))
            .child(div().text_sm().text_color(white(0.75)).child(label))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .child(
                        small(format!("{id}-minus"), Icon::Minus).on_click(cx.listener(
                            move |this, _, _, cx| {
                                cx.stop_propagation();
                                minus(this);
                                cx.notify();
                            },
                        )),
                    )
                    .child(
                        div()
                            .w(px(52.))
                            .text_center()
                            .text_sm()
                            .text_color(white(0.95))
                            .child(value),
                    )
                    .child(
                        small(format!("{id}-plus"), Icon::Plus).on_click(cx.listener(
                            move |this, _, _, cx| {
                                cx.stop_propagation();
                                plus(this);
                                cx.notify();
                            },
                        )),
                    ),
            )
    }

    fn settings_row(
        &self,
        id: &'static str,
        icon_name: crate::ui::icon::Icon,
        label: &'static str,
        value: String,
        cx: &mut Context<Self>,
        page: Menu,
    ) -> crate::ui::menu::MenuRow {
        crate::ui::menu::MenuRow::navigation(id, icon_name, label, value)
            .tone(crate::ui::menu::MenuTone::Media)
            .on_click(cx.listener(move |this, _, _, cx| {
                cx.stop_propagation();
                this.menu = Some(page);
                cx.notify();
            }))
    }

    pub(super) fn render_menu(&self, menu: Menu, cx: &mut Context<Self>) -> impl IntoElement {
        let divider = || crate::ui::menu::divider(crate::ui::menu::MenuTone::Media);
        let title = match menu {
            Menu::More => "Settings",
            Menu::Audio => "Audio",
            Menu::Subtitles => "Subtitles",
            Menu::Speed => "Speed",
            Menu::Chapters => "Chapters",
            Menu::SubtitleSearch => "Search subtitles",
            Menu::SubtitleStyle => "Subtitles Settings",
        };
        let header = div()
            .relative()
            .h(px(40.))
            .flex()
            .items_center()
            .justify_center()
            .child(
                div()
                    .text_size(px(14.))
                    .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                    .text_color(white(0.96))
                    .child(title),
            )
            .when(menu != Menu::More && menu != Menu::Speed, |el| {
                el.child(
                    div()
                        .id("menu-back")
                        .absolute()
                        .left(px(0.))
                        .size(px(28.))
                        .flex()
                        .items_center()
                        .justify_center()
                        .rounded_full()
                        .cursor_pointer()
                        .hover(|style| style.bg(white(0.1)))
                        .on_click(cx.listener(|this, _, _, cx| {
                            cx.stop_propagation();
                            this.menu = Some(
                                if this.menu == Some(Menu::SubtitleStyle)
                                    || this.menu == Some(Menu::SubtitleSearch)
                                {
                                    Menu::Subtitles
                                } else {
                                    Menu::More
                                },
                            );
                            cx.notify();
                        }))
                        .child(icon(Icon::ChevronLeft, 18., white(0.96))),
                )
            });

        let mut panel = crate::ui::menu::panel(crate::ui::menu::MenuTone::Media)
            .id("menu")
            .absolute()
            .right(px(28.))
            .top(px(92.))
            // The root list stays compact; pages with wide controls or long
            // rows widen the panel while they are open.
            .w(px(match menu {
                Menu::More => 300.,
                Menu::Audio | Menu::Subtitles | Menu::Chapters => 340.,
                Menu::SubtitleSearch | Menu::SubtitleStyle => 400.,
                Menu::Speed => 440.,
            }))
            .max_h((self.viewport.height - px(104.)).min(px(560.)))
            .overflow_y_scroll()
            .occlude()
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_mouse_down_out(cx.listener(|this, _, _, cx| {
                if let Some(menu) = this.menu.take() {
                    this.menu_dismissed = Some((menu, Instant::now()));
                    cx.notify();
                }
            }))
            .on_scroll(|_: &ScrollEvent, _, cx| cx.stop_propagation())
            .child(header);

        let track_label = |kind: TrackKind, id: Option<i64>| {
            id.and_then(|id| self.state.tracks_of(kind).find(|t| t.id == id))
                .map(|t| {
                    t.lang
                        .as_deref()
                        .map(mpv::language_name)
                        .unwrap_or_else(|| t.label())
                })
        };

        match menu {
            Menu::More => {
                panel = panel
                    .child(
                        self.settings_row(
                            "set-subtitles",
                            Icon::Subtitles,
                            "Subtitles",
                            track_label(TrackKind::Subtitle, self.state.subtitle_id)
                                .unwrap_or_else(|| "Off".into()),
                            cx,
                            Menu::Subtitles,
                        ),
                    )
                    .child(
                        self.settings_row(
                            "set-audio",
                            Icon::Audio,
                            "Audio",
                            track_label(TrackKind::Audio, self.state.audio_id)
                                .unwrap_or_else(|| "—".into()),
                            cx,
                            Menu::Audio,
                        ),
                    )
                    .child(divider())
                    .child(self.settings_row(
                        "set-speed",
                        Icon::Speed,
                        "Speed",
                        format!("{}×", trim_number(self.state.speed)),
                        cx,
                        Menu::Speed,
                    ));
                if !self.state.chapters.is_empty() {
                    let current = self
                        .state
                        .chapters
                        .iter()
                        .rposition(|c| c.time <= self.state.position + 0.25)
                        .map(|i| self.state.chapters[i].title.clone())
                        .unwrap_or_default();
                    panel = panel.child(self.settings_row(
                        "set-chapters",
                        Icon::Chapters,
                        "Chapters",
                        current,
                        cx,
                        Menu::Chapters,
                    ));
                }
            }
            Menu::Audio => {
                for track in self
                    .state
                    .tracks_of(TrackKind::Audio)
                    .cloned()
                    .collect::<Vec<_>>()
                {
                    let id = track.id;
                    panel = panel.child(self.menu_row(
                        SharedString::from(format!("audio-{id}")),
                        track.label(),
                        track.detail(),
                        self.state.audio_id == Some(id),
                        cx,
                        move |this, _, _| {
                            let _ = this.player.select_audio(id);
                        },
                    ));
                }
            }
            Menu::Subtitles => {
                panel = panel.child(self.menu_row(
                    "sub-off",
                    "Off".into(),
                    String::new(),
                    self.state.subtitle_id.is_none(),
                    cx,
                    |this, _, _| {
                        let _ = this.player.select_subtitle(None);
                    },
                ));
                for track in self
                    .state
                    .tracks_of(TrackKind::Subtitle)
                    .cloned()
                    .collect::<Vec<_>>()
                {
                    let id = track.id;
                    panel = panel.child(self.menu_row(
                        SharedString::from(format!("sub-{id}")),
                        track.label(),
                        track.detail(),
                        self.state.subtitle_id == Some(id),
                        cx,
                        move |this, _, _| {
                            let _ = this.player.select_subtitle(Some(id));
                        },
                    ));
                }
                panel = panel
                    .child(self.menu_row(
                        "sub-add",
                        "Add subtitle file…".into(),
                        "SRT, ASS, VTT".into(),
                        false,
                        cx,
                        |this, window, cx| {
                            this.menu = None;
                            this.prompt_subtitle(window, cx);
                        },
                    ))
                    .child(self.menu_row(
                        "sub-search",
                        "Search subtitles…".into(),
                        "OpenSubtitles".into(),
                        false,
                        cx,
                        |this, _, cx| {
                            this.menu = Some(Menu::SubtitleSearch);
                            this.start_subtitle_search(cx);
                        },
                    ))
                    .child(divider())
                    .child(self.settings_row(
                        "set-sub-style",
                        Icon::Cog,
                        "Subtitles Settings",
                        String::new(),
                        cx,
                        Menu::SubtitleStyle,
                    ));
            }
            Menu::SubtitleStyle => {
                let size = self.sub_style_index("sub_size", 2);
                let label = |text: &'static str| {
                    div()
                        .px(px(14.))
                        .pt(px(6.))
                        .pb(px(10.))
                        .text_size(px(17.))
                        .font_weight(gpui_kit::FontWeight::BOLD)
                        .text_color(white(0.96))
                        .child(text)
                };
                let sizes = div().px(px(14.)).flex().items_end().gap(px(16.)).children(
                    SUB_SIZES.iter().enumerate().map(|(i, (_, font))| {
                        div()
                            .id(SharedString::from(format!("sub-size-{i}")))
                            .cursor_pointer()
                            .text_size(px(*font))
                            .font_weight(gpui_kit::FontWeight::MEDIUM)
                            .text_color(if i == size { white(0.97) } else { white(0.4) })
                            .hover(|s| s.text_color(white(0.8)))
                            .on_click(cx.listener(move |this, _, _, cx| {
                                cx.stop_propagation();
                                this.catalog.set_setting("sub_size", &i.to_string());
                                this.apply_subtitle_style();
                                cx.notify();
                            }))
                            .child("Aa")
                    }),
                );
                panel = panel
                    .child(label("Size"))
                    .child(sizes)
                    .child(divider())
                    .child(self.stepper(
                        "sub-delay",
                        "Sync",
                        signed_seconds(self.state.subtitle_delay),
                        cx,
                        |this| this.nudge_subtitle_delay(-0.1),
                        |this| this.nudge_subtitle_delay(0.1),
                    ))
                    .child(self.stepper(
                        "sub-pos",
                        "Position",
                        format!("{:.0}%", self.state.subtitle_position),
                        cx,
                        |this| this.nudge_subtitle_position(-5.0),
                        |this| this.nudge_subtitle_position(5.0),
                    ));
            }
            Menu::SubtitleSearch => {
                let s = self.sub_search.lock().clone();
                if s.loading {
                    panel = panel.child(
                        div()
                            .p(px(18.))
                            .flex()
                            .items_center()
                            .gap(px(10.))
                            .text_size(px(14.))
                            .text_color(theme::muted())
                            .child(
                                gpui_kit::component::spinner::Spinner::new().color(theme::muted()),
                            )
                            .child("Searching OpenSubtitles…"),
                    );
                }
                if let Some(error) = &s.error {
                    panel = panel.child(
                        div()
                            .p(px(14.))
                            .text_size(px(13.))
                            .text_color(theme::danger())
                            .child(error.clone()),
                    );
                }
                if !s.results.is_empty() {
                    // Only languages the search returned, most results first,
                    // the preferred language leading.
                    let mut counts: Vec<(String, usize)> = Vec::new();
                    for r in &s.results {
                        let key = mpv::language_key(&r.language);
                        match counts.iter_mut().find(|(l, _)| *l == key) {
                            Some((_, n)) => *n += 1,
                            None => counts.push((key, 1)),
                        }
                    }
                    let preferred = self.catalog.setting("subtitle_lang");
                    counts.sort_by_key(|(l, n)| {
                        (
                            !preferred
                                .as_deref()
                                .is_some_and(|p| mpv::same_language(l, p)),
                            std::cmp::Reverse(*n),
                        )
                    });
                    let langs: Vec<String> = counts.into_iter().map(|(l, _)| l).collect();
                    let chip =
                        |id: SharedString, label: String, active: bool, value: Option<String>| {
                            div()
                                .id(id)
                                .flex_none()
                                .h(px(28.))
                                .px(px(11.))
                                .flex()
                                .items_center()
                                .rounded_full()
                                .cursor_pointer()
                                .text_size(px(12.))
                                .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                                .bg(if active {
                                    theme::foreground()
                                } else {
                                    theme::default()
                                })
                                .text_color(if active {
                                    theme::background()
                                } else {
                                    theme::foreground()
                                })
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    cx.stop_propagation();
                                    this.sub_search.lock().language = value.clone();
                                    cx.notify();
                                }))
                                .child(label)
                        };
                    panel = panel.child(
                        div()
                            .id("sub-langs")
                            .mt(px(8.))
                            .mx(px(4.))
                            .mb(px(10.))
                            .pb(px(6.))
                            .flex()
                            .flex_none()
                            .gap(px(6.))
                            .overflow_x_scroll()
                            .child(chip(
                                "sub-lang-all".into(),
                                "All".into(),
                                s.language.is_none(),
                                None,
                            ))
                            .children(langs.into_iter().map(|l| {
                                chip(
                                    SharedString::from(format!("sub-lang-{l}")),
                                    mpv::language_name(&l),
                                    s.language
                                        .as_deref()
                                        .is_some_and(|pref| mpv::same_language(pref, &l)),
                                    Some(l),
                                )
                            })),
                    );
                    for result in s
                        .results
                        .iter()
                        .filter(|r| {
                            s.language
                                .as_ref()
                                .is_none_or(|l| mpv::same_language(&r.language, l))
                        })
                        .take(60)
                        .cloned()
                    {
                        let busy = s.downloading.as_deref() == Some(result.id.as_str());
                        let detail = if busy {
                            "Downloading…".to_string()
                        } else {
                            mpv::language_name(&result.language)
                        };
                        panel = panel.child(self.menu_row(
                            SharedString::from(format!("sub-result-{}", result.id)),
                            result.name.clone(),
                            detail,
                            false,
                            cx,
                            move |this, _, cx| {
                                this.download_subtitle_result(result.clone(), cx);
                            },
                        ));
                    }
                }
            }
            Menu::Speed => {
                panel = panel.child(div().px(px(4.)).pb(px(4.)).flex().gap(px(8.)).children(
                    [0.75, 1.0, 1.25, 1.5, 2.0].into_iter().map(|speed: f64| {
                        let selected = (self.state.speed - speed).abs() < 0.01;
                        div()
                            .id(SharedString::from(format!("speed-{speed}")))
                            .relative()
                            .flex_1()
                            .h(px(44.))
                            .rounded(px(8.))
                            .cursor_pointer()
                            .bg(white(if selected { 0.18 } else { 0.08 }))
                            .border_2()
                            .border_color(if selected {
                                white(0.97)
                            } else {
                                rgba(0x00000000).into()
                            })
                            .hover(|s| s.bg(white(0.16)))
                            .flex()
                            .items_center()
                            .justify_center()
                            .text_size(px(15.))
                            .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                            .text_color(white(0.96))
                            .on_click(cx.listener(move |this, _, _, cx| {
                                cx.stop_propagation();
                                this.set_speed(speed);
                                this.menu = None;
                                cx.notify();
                            }))
                            .child(format!("{}×", trim_number(speed)))
                    }),
                ));
            }
            Menu::Chapters => {
                let current = self
                    .state
                    .chapters
                    .iter()
                    .rposition(|c| c.time <= self.state.position + 0.25);
                for (index, chapter) in self.state.chapters.iter().enumerate() {
                    let time = chapter.time;
                    panel = panel.child(self.menu_row(
                        SharedString::from(format!("chapter-{index}")),
                        chapter.title.clone(),
                        format_time(time),
                        current == Some(index),
                        cx,
                        move |this, _, _| {
                            let _ = this.player.seek_to(time);
                        },
                    ));
                }
            }
        }
        panel
    }
}

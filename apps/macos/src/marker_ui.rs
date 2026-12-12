use std::path::PathBuf;

use gpui_kit::{div, prelude::*, px, Context, FocusHandle, TestSupportExt as _, Window};

use crate::{
    app::PlayerView,
    catalog::{SegmentKind, SegmentWindow},
    personal_ui::Field,
    theme,
    ui::controls,
};

pub struct MarkerEditor {
    path: PathBuf,
    duration: Option<f64>,
    kind: SegmentKind,
    pub start: String,
    pub end: String,
    pub error: Option<String>,
    start_focus: FocusHandle,
    end_focus: FocusHandle,
}

impl PlayerView {
    pub fn open_marker_editor(
        &mut self,
        path: PathBuf,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(item) = self
            .items
            .iter()
            .find(|item| item.path == path && !item.missing && item.source.server().is_none())
        else {
            return;
        };
        if self.media.is_some() {
            return;
        }
        let duration = item
            .progress
            .map(|progress| progress.duration)
            .filter(|duration| duration.is_finite() && *duration > 1.);
        self.open_select = None;
        self.episode_menu = None;
        self.marker_editor = Some(MarkerEditor {
            path,
            duration,
            kind: SegmentKind::Intro,
            start: String::new(),
            end: String::new(),
            error: None,
            start_focus: cx.focus_handle(),
            end_focus: cx.focus_handle(),
        });
        self.select_marker(SegmentKind::Intro);
        window.focus(&self.focus_handle(), cx);
        cx.notify();
    }

    fn select_marker(&mut self, kind: SegmentKind) {
        if let Some(editor) = &mut self.marker_editor {
            let window = self
                .catalog
                .manual_segments(&editor.path)
                .kind(kind)
                .or_else(|| {
                    if self.catalog.setting("skip_markers").as_deref() == Some("off") {
                        return None;
                    }
                    self.catalog
                        .stored_segments(&editor.path, editor.duration)
                        .kind(kind)
                });
            editor.kind = kind;
            editor.start = window
                .map(|w| format!("{:.2}", w.start))
                .unwrap_or_default();
            editor.end = window.map(|w| format!("{:.2}", w.end)).unwrap_or_default();
            editor.error = None;
        }
    }

    pub fn save_marker(&mut self, reset: bool, cx: &mut Context<Self>) {
        let Some(editor) = &mut self.marker_editor else {
            return;
        };
        let marker = if reset {
            None
        } else {
            let parse = || {
                let start = marker_time(&editor.start)?;
                let end = marker_time(&editor.end)?;
                (end > start && editor.duration.is_none_or(|duration| end <= duration)).then_some(
                    SegmentWindow {
                        start,
                        end,
                        confidence: None,
                        submission_count: None,
                    },
                )
            };
            let Some(marker) = parse() else {
                editor.error = Some(
                    "Enter a start before the end. Use seconds or M:SS within the video.".into(),
                );
                cx.notify();
                return;
            };
            Some(marker)
        };
        match self
            .catalog
            .save_manual_segment(&editor.path, editor.kind, marker)
        {
            Ok(()) => {
                self.marker_editor = None;
                self.reload_catalog(cx);
            }
            Err(error) => editor.error = Some(format!("Couldn’t save marker. {error}")),
        }
        cx.notify();
    }

    pub fn render_marker_editor(
        &self,
        cx: &mut Context<Self>,
        window: &Window,
    ) -> Option<controls::DialogParts> {
        let editor = self.marker_editor.as_ref()?;
        let tabs = controls::tabs(
            [
                (SegmentKind::Intro, "Intro"),
                (SegmentKind::Recap, "Recap"),
                (SegmentKind::Outro, "Credits"),
            ]
            .into_iter()
            .map(|(kind, label)| {
                controls::tab(label, label, kind == editor.kind)
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.select_marker(kind);
                        window.focus(&this.focus_handle(), cx);
                        cx.notify();
                    }))
                    .test_support()
                    .into_any_element()
            }),
        );
        let row = |start: bool, cx: &mut Context<Self>| {
            let (id, label, value, focus, field) = if start {
                (
                    "marker-start",
                    "Start",
                    &editor.start,
                    &editor.start_focus,
                    Field::MarkerStart,
                )
            } else {
                (
                    "marker-end",
                    "End",
                    &editor.end,
                    &editor.end_focus,
                    Field::MarkerEnd,
                )
            };
            div()
                .flex()
                .items_center()
                .gap(px(8.))
                .child(div().w(px(40.)).text_size(px(13.)).child(label))
                .child(
                    self.text_field(id, field, focus, value, "Seconds or M:SS", window, cx)
                        .flex_1()
                        .min_w_0(),
                )
        };
        let body = div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(tabs)
            .child(row(true, cx))
            .child(row(false, cx))
            .when_some(editor.error.clone(), |el, error| {
                el.child(
                    div()
                        .text_size(px(12.))
                        .text_color(theme::danger())
                        .child(error),
                )
            });
        let footer = div()
            .flex()
            .flex_wrap()
            .gap(px(8.))
            .when(
                self.catalog
                    .manual_segments(&editor.path)
                    .kind(editor.kind)
                    .is_some(),
                |el| {
                    el.child(
                        self.button("marker-reset", "Reset to default", false)
                            .on_click(cx.listener(|this, _, window, cx| {
                                this.save_marker(true, cx);
                                window.focus(&this.focus_handle(), cx);
                            })),
                    )
                },
            )
            .child(
                self.button("marker-cancel", "Cancel", false)
                    .on_click(cx.listener(|this, _, window, cx| {
                        this.marker_editor = None;
                        window.focus(&this.focus_handle(), cx);
                        cx.notify();
                    })),
            )
            .child(
                self.button("marker-save", "Save marker", true)
                    .on_click(cx.listener(|this, _, window, cx| {
                        this.save_marker(false, cx);
                        if this.marker_editor.is_none() {
                            window.focus(&this.focus_handle(), cx);
                        }
                    })),
            );
        Some(controls::dialog("Edit markers", body, footer))
    }
}

fn marker_time(input: &str) -> Option<f64> {
    let input = input.trim();
    let value = if let Some((minutes, seconds)) = input.split_once(':') {
        let minutes = minutes.parse::<u32>().ok()?;
        let seconds = seconds.parse::<f64>().ok()?;
        if !(0. ..60.).contains(&seconds) {
            return None;
        }
        f64::from(minutes) * 60. + seconds
    } else {
        input.parse::<f64>().ok()?
    };
    (value.is_finite() && value >= 0.).then_some(value)
}

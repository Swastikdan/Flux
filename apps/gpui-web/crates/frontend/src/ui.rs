//! Reusable GPUI Web UI primitives shared across all Flux screens.

use gpui_kit::{div, prelude::*, px, Div, ElementId, FontWeight, Hsla, SharedString, Stateful};

use crate::assets::{icon, Icon};
use crate::theme;

pub fn primary_button(
    id: impl Into<ElementId>,
    ic: Option<Icon>,
    label: impl Into<SharedString>,
) -> Stateful<Div> {
    let mut el = div()
        .id(id)
        .flex()
        .items_center()
        .gap(px(8.))
        .px(px(16.))
        .h(px(38.))
        .rounded(px(theme::RADIUS))
        .bg(theme::accent())
        .text_color(theme::accent_foreground())
        .text_sm()
        .font_weight(FontWeight::SEMIBOLD)
        .cursor_pointer()
        .hover(|s| s.opacity(0.9));
    if let Some(kind) = ic {
        el = el.child(icon(kind, 15., theme::accent_foreground()));
    }
    el.child(label.into())
}

pub fn secondary_button(
    id: impl Into<ElementId>,
    ic: Option<Icon>,
    label: impl Into<SharedString>,
) -> Stateful<Div> {
    let mut el = div()
        .id(id)
        .flex()
        .items_center()
        .gap(px(8.))
        .px(px(14.))
        .h(px(38.))
        .rounded(px(theme::RADIUS))
        .bg(theme::surface_secondary())
        .border_1()
        .border_color(theme::border())
        .text_color(theme::foreground())
        .text_sm()
        .font_weight(FontWeight::MEDIUM)
        .cursor_pointer()
        .hover(|s| s.bg(theme::default()));
    if let Some(kind) = ic {
        el = el.child(icon(kind, 15., theme::foreground()));
    }
    el.child(label.into())
}

pub fn icon_button(
    id: impl Into<ElementId>,
    ic: Icon,
    size: f32,
    tint: Hsla,
    bg: Hsla,
) -> Stateful<Div> {
    div()
        .id(id)
        .flex()
        .items_center()
        .justify_center()
        .size(px(36.))
        .rounded(px(theme::RADIUS))
        .bg(bg)
        .cursor_pointer()
        .hover(|s| s.opacity(0.88))
        .child(icon(ic, size, tint))
}

pub fn filter_chip(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    active: bool,
) -> Stateful<Div> {
    div()
        .id(id)
        .px(px(14.))
        .h(px(34.))
        .flex()
        .items_center()
        .rounded(px(theme::RADIUS))
        .bg(if active {
            theme::accent()
        } else {
            theme::surface_secondary()
        })
        .text_color(if active {
            theme::accent_foreground()
        } else {
            theme::foreground()
        })
        .text_sm()
        .font_weight(FontWeight::MEDIUM)
        .cursor_pointer()
        .hover(|s| s.opacity(0.9))
        .child(label.into())
}

pub fn section_header(title: impl Into<SharedString>, trailing: Option<SharedString>) -> Div {
    let mut row = div()
        .flex()
        .items_center()
        .justify_between()
        .mb(px(12.))
        .child(
            div()
                .text_base()
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(theme::foreground())
                .child(title.into()),
        );
    if let Some(meta) = trailing {
        row = row.child(div().text_xs().text_color(theme::muted()).child(meta));
    }
    row
}

pub fn banner(text: impl Into<SharedString>, tone: Hsla) -> Div {
    div()
        .px(px(14.))
        .py(px(10.))
        .rounded(px(theme::RADIUS))
        .bg(theme::surface())
        .border_1()
        .border_color(tone)
        .text_sm()
        .text_color(tone)
        .child(text.into())
}

pub fn empty_panel(ic: Icon, heading: impl Into<SharedString>, detail: impl Into<SharedString>) -> Div {
    div()
        .flex()
        .flex_col()
        .items_center()
        .justify_center()
        .gap(px(10.))
        .py(px(56.))
        .px(px(24.))
        .rounded(px(theme::RADIUS_XL))
        .bg(theme::surface())
        .border_1()
        .border_color(theme::border())
        .child(
            div()
                .size(px(48.))
                .rounded(px(theme::RADIUS_LG))
                .bg(theme::surface_secondary())
                .flex()
                .items_center()
                .justify_center()
                .child(icon(ic, 22., theme::brand())),
        )
        .child(
            div()
                .text_lg()
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(theme::foreground())
                .child(heading.into()),
        )
        .child(
            div()
                .text_sm()
                .text_color(theme::muted())
                .child(detail.into()),
        )
}

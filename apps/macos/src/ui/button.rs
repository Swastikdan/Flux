//! The one button. Every clickable pill or icon square in the app should be a
//! [`Button`]: pick a [`Variant`] for meaning and a [`Size`] for density.
//!
//! ```ignore
//! Button::new("save", "Save").primary().build().on_click(...)
//! Button::new("rescan", "Rescan").icon(Icon::Refresh).build()
//! Button::icon_only("remove", Icon::Trash).ghost().danger_hover().build()
//! ```
//!
//! Variants follow shadcn/ui: `Primary` for the one main action in a view,
//! `Secondary` for everything else, `Outline` on busy surfaces, `Ghost` for
//! toolbars and row actions, `Danger` for destructive confirmation, `Glass`
//! for controls over artwork (hero, player).

use std::{cell::Cell, rc::Rc};

use gpui_kit::{
    div, prelude::*, px, AnyElement, Div, ElementId, FontWeight, Hsla, SharedString, Stateful,
};

pub use gpui_kit::component::button::Button as KitButton;

use crate::{
    theme,
    ui::icon::{icon, Icon},
    ui::interact::{clear, press_layer, Fill, PRESS_SCALE},
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Variant {
    Primary,
    #[default]
    Secondary,
    Outline,
    Ghost,
    Danger,
    /// Borderless 14% white tint, for use over artwork (hero, player). The
    /// same secondary-on-art pill as mobile (`bg-foreground/12`) and web
    /// (`.hero-icon`).
    Glass,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Size {
    /// 28px: row actions, chips beside text.
    Sm,
    /// 32px: the default in settings, toolbars and dialogs.
    #[default]
    Md,
    /// 48px: hero and empty-state calls to action (the web hero pill; mobile
    /// uses 52 for touch).
    Lg,
}

impl Size {
    pub fn height(self) -> f32 {
        match self {
            Size::Sm => 28.,
            Size::Md => 32.,
            Size::Lg => 48.,
        }
    }
    /// Horizontal padding of labeled buttons.
    pub fn pad(self) -> f32 {
        match self {
            Size::Sm => 12.,
            Size::Md => 16.,
            Size::Lg => 24.,
        }
    }
    /// Space between the icon and the label.
    fn gap(self) -> f32 {
        match self {
            Size::Sm => 6.,
            Size::Md => 7.,
            Size::Lg => 9.,
        }
    }
    fn text(self) -> f32 {
        match self {
            Size::Sm => 12.,
            Size::Md => 13.,
            Size::Lg => 14.,
        }
    }
    fn icon(self) -> f32 {
        match self {
            Size::Sm => 14.,
            Size::Md => 15.,
            Size::Lg => 18.,
        }
    }
}

/// Colors for one variant: (background, hover background, text, border).
fn paint(variant: Variant) -> (Hsla, Hsla, Hsla, Option<Hsla>) {
    let clear = gpui_kit::hsla(0., 0., 0., 0.);
    match variant {
        Variant::Primary => (
            theme::accent(),
            theme::accent_hover(),
            theme::accent_foreground(),
            None,
        ),
        Variant::Secondary => (
            theme::default(),
            theme::segment(),
            theme::foreground(),
            None,
        ),
        Variant::Outline => (
            clear,
            theme::default_soft(),
            theme::foreground(),
            Some(theme::border()),
        ),
        Variant::Ghost => (clear, theme::default(), theme::foreground(), None),
        Variant::Danger => (
            theme::danger(),
            theme::danger_hover(),
            gpui_kit::white(),
            None,
        ),
        Variant::Glass => (
            gpui_kit::hsla(0., 0., 1., 0.14),
            gpui_kit::hsla(0., 0., 1., 0.22),
            gpui_kit::hsla(0., 0., 1., 1.),
            None,
        ),
    }
}

#[must_use]
pub struct Button {
    id: SharedString,
    label: Option<SharedString>,
    icon: Option<Icon>,
    variant: Variant,
    size: Size,
    danger_hover: bool,
    danger_text: bool,
    selected: bool,
    progress: Option<f32>,
}

impl Button {
    pub fn new(id: impl Into<SharedString>, label: impl Into<SharedString>) -> Self {
        Self {
            id: id.into(),
            label: Some(label.into()),
            icon: None,
            variant: Variant::default(),
            size: Size::default(),
            danger_hover: false,
            danger_text: false,
            selected: false,
            progress: None,
        }
    }

    /// A square (or round, for `Glass`) button with only an icon.
    pub fn icon_only(id: impl Into<SharedString>, name: Icon) -> Self {
        Self {
            id: id.into(),
            label: None,
            icon: Some(name),
            variant: Variant::Ghost,
            size: Size::default(),
            danger_hover: false,
            danger_text: false,
            selected: false,
            progress: None,
        }
    }

    pub fn icon(mut self, name: Icon) -> Self {
        self.icon = Some(name);
        self
    }
    pub fn variant(mut self, variant: Variant) -> Self {
        self.variant = variant;
        self
    }
    pub fn primary(self) -> Self {
        self.variant(Variant::Primary)
    }
    pub fn outline(self) -> Self {
        self.variant(Variant::Outline)
    }
    pub fn ghost(self) -> Self {
        self.variant(Variant::Ghost)
    }
    pub fn danger(self) -> Self {
        self.variant(Variant::Danger)
    }
    pub fn glass(self) -> Self {
        self.variant(Variant::Glass)
    }
    pub fn size(mut self, size: Size) -> Self {
        self.size = size;
        self
    }
    pub fn small(self) -> Self {
        self.size(Size::Sm)
    }
    pub fn large(self) -> Self {
        self.size(Size::Lg)
    }
    /// Ghost icon buttons that delete: tint red on hover.
    pub fn danger_hover(mut self) -> Self {
        self.danger_hover = true;
        self
    }
    /// Destructive secondary action ("Remove"): red label, neutral fill.
    pub fn danger_text(mut self) -> Self {
        self.danger_text = true;
        self
    }
    /// Pressed/on state for toggle-like icon buttons.
    pub fn selected(mut self, selected: bool) -> Self {
        self.selected = selected;
        self
    }

    /// A short progress track between the icon and the label, for resume
    /// actions ("33 min left"). Drawn by [`Button::build_div`] only.
    pub fn progress(mut self, fraction: f32) -> Self {
        self.progress = Some(fraction.clamp(0., 1.));
        self
    }

    /// Fills for this button: (fill, text, border). Selected inverts.
    fn colors(&self) -> (Fill, Hsla, Option<Hsla>) {
        let (rest, hover, fg, border) = paint(self.variant);
        let media = self.variant == Variant::Glass;
        let (rest, fg) = match (self.selected, media) {
            (true, true) => (
                gpui_kit::hsla(0., 0., 1., 0.96),
                gpui_kit::hsla(0., 0., 0.02, 1.),
            ),
            (true, false) => (theme::foreground(), theme::background()),
            _ => (rest, fg),
        };
        let fill = if media && !self.selected {
            Fill::on_media(rest)
        } else if self.selected {
            Fill::from_rest(rest).with_hover(Hsla { a: 0.85, ..rest })
        } else {
            Fill::from_rest(rest).with_hover(hover)
        };
        let fill = if self.danger_hover {
            fill.with_hover(Hsla {
                a: 0.15,
                ..theme::danger()
            })
        } else {
            fill
        };
        let fg = if self.danger_text {
            theme::danger()
        } else {
            fg
        };
        (fill, fg, border)
    }

    fn radius(&self) -> f32 {
        if self.label.is_some() || self.variant == Variant::Glass {
            999.
        } else {
            theme::RADIUS
        }
    }

    /// The GPUI Kit button for this preset: Kit focus ring, keyboard
    /// activation (Space/Enter) and sizing, with Flux's fill painted behind it
    /// by `ui::interact` so hover and press ease like the rest of the app.
    /// Chain `.on_click(...)`, `.disabled(..)`, `.loading(..)` as on a Kit
    /// button.
    pub fn build(self) -> FluxButton {
        use gpui_kit::component::{
            button::{ButtonRounded, ButtonVariants as _},
            Sizable as _,
        };
        let (fill, fg, border) = self.colors();
        let radius = self.radius();
        let icon_only = self.label.is_none();
        // The Kit button stays transparent in every state (see
        // `theme::apply_kit_theme`); the fill layer owns all color.
        let mut button = KitButton::new(ElementId::Name(self.id.clone())).secondary();
        button = match self.size {
            Size::Sm => button.small(),
            Size::Md => button,
            Size::Lg => button.large(),
        };
        let icon_color = if icon_only
            && !self.selected
            && matches!(self.variant, Variant::Ghost | Variant::Outline)
        {
            theme::muted()
        } else {
            fg
        };
        let press = Rc::new(Cell::new(0.));
        if icon_only {
            if let Some(name) = self.icon {
                // The Kit's own icon sizes, drawn here so the glyph can shrink
                // with the press.
                let glyph = match self.size {
                    Size::Sm => 14.,
                    Size::Md => 16.,
                    Size::Lg => 24.,
                };
                button = button.px(px(0.)).child(pressed(press.clone(), move |s| {
                    gpui_kit::component::Icon::empty()
                        .path(name.path())
                        .text_color(icon_color)
                        .with_size(gpui_kit::component::Size::Size(px(glyph * s)))
                        .into_any_element()
                }));
            }
        } else {
            let label = self.label.clone().unwrap_or_default();
            // Flux's own padding and icon gap, so every labeled button
            // breathes the same way whatever the Kit default is.
            let kit_gap = if self.size == Size::Sm { 4. } else { 8. };
            let gap = kit_gap + self.size.gap() - 4.;
            let (text, glyph, name) = (self.size.text(), self.size.icon(), self.icon);
            button = button
                .px(px(self.size.pad()))
                .accessibility_label(label.clone())
                .child(pressed(press.clone(), move |s| {
                    div()
                        .flex()
                        .items_center()
                        .gap(px(gap * s))
                        .when_some(name, |row, name| row.child(icon(name, glyph * s, fg)))
                        .child(
                            div()
                                .whitespace_nowrap()
                                .text_size(px(text * s))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(fg)
                                .child(label.clone()),
                        )
                        .into_any_element()
                }));
        }
        // Height comes from Flux's size tokens, not the Kit's, so buttons and
        // the status pills beside them (`surface::status`) line up.
        let h = self.size.height();
        let button = button
            .h(px(h))
            .when(icon_only, |b| b.w(px(h)))
            .rounded(ButtonRounded::Size(px(radius)))
            .when(self.danger_hover, |b| b.accessibility_label("Remove"));
        FluxButton {
            id: self.id,
            kit: button,
            fill,
            border,
            radius,
            inactive: false,
            press,
        }
    }

    /// The hand-drawn button, for `Glass` (over artwork), which the Kit has
    /// no variant for. Returns `Stateful<Div>` to chain `.on_click`; its fill
    /// is an animated layer, so don't set `.bg()` on the result.
    pub fn build_div(self) -> Stateful<Div> {
        let (fill, fg, border) = self.colors();
        let radius = self.radius();
        let h = self.size.height();
        let icon_size = self.size.icon();
        let icon_color = if self.danger_hover
            || self.label.is_some()
            || self.selected
            || self.variant == Variant::Glass
        {
            fg
        } else {
            theme::muted()
        };
        let press = Rc::new(Cell::new(0.));
        let (gap, text, name, label, progress) = (
            self.size.gap(),
            self.size.text(),
            self.icon,
            self.label.clone(),
            self.progress,
        );
        let base = div()
            .id(ElementId::Name(self.id.clone()))
            .relative()
            .flex_none()
            .h(px(h))
            .flex()
            .items_center()
            .justify_center()
            .cursor_pointer()
            .text_color(fg)
            .rounded(px(radius))
            .child(press_layer(
                SharedString::from(format!("{}-fill", self.id)),
                radius,
                fill,
                border,
                press.clone(),
            ))
            // The visible border lives in the press layer; this one only keeps the layout.
            .when(border.is_some(), |el| el.border_1().border_color(clear()))
            .child(pressed(press, move |s| {
                div()
                    .flex()
                    .items_center()
                    .gap(px(gap * s))
                    .when_some(name, |row, name| {
                        row.child(icon(name, icon_size * s, icon_color))
                    })
                    .when_some(progress, |row, fraction| {
                        row.child(
                            div()
                                .w(px(40. * s))
                                .h(px(6. * s))
                                .rounded_full()
                                .overflow_hidden()
                                .bg(Hsla {
                                    a: fg.a * 0.25,
                                    ..fg
                                })
                                .child(
                                    div()
                                        .h_full()
                                        .w(px(40. * fraction * s))
                                        .rounded_full()
                                        .bg(fg),
                                ),
                        )
                    })
                    .when_some(label.clone(), |row, label| {
                        row.child(
                            div()
                                .whitespace_nowrap()
                                .text_size(px(text * s))
                                .font_weight(FontWeight::SEMIBOLD)
                                .child(label),
                        )
                    })
                    .into_any_element()
            }));
        match self.label {
            Some(_) => base.px(px(self.size.pad())),
            None => base.w(px(h)),
        }
    }
}

/// A built [`Button`]: the Kit button plus Flux's animated fill behind it.
#[must_use]
pub struct FluxButton {
    id: SharedString,
    kit: KitButton,
    fill: Fill,
    border: Option<Hsla>,
    radius: f32,
    inactive: bool,
    press: Rc<Cell<f32>>,
}

impl FluxButton {
    pub fn on_click(
        mut self,
        handler: impl Fn(&gpui_kit::ClickEvent, &mut gpui_kit::Window, &mut gpui_kit::App) + 'static,
    ) -> Self {
        self.kit = self.kit.on_click(handler);
        self
    }
    pub fn disabled(mut self, disabled: bool) -> Self {
        use gpui_kit::component::Disableable as _;
        self.kit = self.kit.disabled(disabled);
        self.inactive = self.inactive || disabled;
        self
    }
    pub fn loading(mut self, loading: bool) -> Self {
        self.kit = self.kit.loading(loading);
        self
    }
    pub fn track_focus(mut self, focus: &gpui_kit::FocusHandle) -> Self {
        self.kit = self.kit.track_focus(focus);
        self
    }
    pub fn tooltip(mut self, tooltip: impl Into<SharedString>) -> Self {
        self.kit = self.kit.tooltip(tooltip);
        self
    }
}

impl IntoElement for FluxButton {
    type Element = Div;
    fn into_element(self) -> Div {
        let layer = press_layer(
            SharedString::from(format!("{}-fill", self.id)),
            self.radius,
            self.fill,
            self.border,
            self.press,
        )
        .disabled(self.inactive);
        div()
            .relative()
            .flex_none()
            .when(self.inactive, |el| el.opacity(0.5))
            .child(layer)
            // The Kit gives non-link buttons the arrow cursor; every Flux
            // button shows the pointer, and a disabled one says so.
            .child(if self.inactive {
                self.kit.cursor_not_allowed()
            } else {
                self.kit.cursor_pointer()
            })
    }
}

/// Button content that shrinks with the press. `build` is called with the
/// current scale (1 at rest, [`PRESS_SCALE`] fully pressed) each frame the
/// press layer animates. An invisible copy at full size keeps the button's
/// layout fixed, so neighbours never shift while it is pressed; the scaled
/// copy is centered over it.
fn pressed(press: Rc<Cell<f32>>, build: impl Fn(f32) -> AnyElement + 'static) -> Pressed {
    Pressed {
        press,
        build: Box::new(build),
    }
}

struct Pressed {
    press: Rc<Cell<f32>>,
    build: Box<dyn Fn(f32) -> AnyElement>,
}

impl gpui_kit::Element for Pressed {
    type RequestLayoutState = AnyElement;
    type PrepaintState = ();

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _id: Option<&gpui_kit::GlobalElementId>,
        _inspector_id: Option<&gpui_kit::InspectorElementId>,
        window: &mut gpui_kit::Window,
        cx: &mut gpui_kit::App,
    ) -> (gpui_kit::LayoutId, AnyElement) {
        // The press layer is an earlier sibling, so it has already sampled
        // this frame's press amount.
        let scale = 1. - (1. - PRESS_SCALE) * self.press.get();
        let mut content = div()
            .relative()
            .child(div().opacity(0.).child((self.build)(1.)))
            .child(
                div()
                    .absolute()
                    .inset_0()
                    .flex()
                    .items_center()
                    .justify_center()
                    .child((self.build)(scale)),
            )
            .into_any_element();
        (content.request_layout(window, cx), content)
    }

    fn prepaint(
        &mut self,
        _id: Option<&gpui_kit::GlobalElementId>,
        _inspector_id: Option<&gpui_kit::InspectorElementId>,
        _bounds: gpui_kit::Bounds<gpui_kit::Pixels>,
        content: &mut AnyElement,
        window: &mut gpui_kit::Window,
        cx: &mut gpui_kit::App,
    ) {
        content.prepaint(window, cx);
    }

    fn paint(
        &mut self,
        _id: Option<&gpui_kit::GlobalElementId>,
        _inspector_id: Option<&gpui_kit::InspectorElementId>,
        _bounds: gpui_kit::Bounds<gpui_kit::Pixels>,
        content: &mut AnyElement,
        _prepaint: &mut (),
        window: &mut gpui_kit::Window,
        cx: &mut gpui_kit::App,
    ) {
        content.paint(window, cx);
    }
}

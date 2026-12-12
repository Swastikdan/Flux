//! The one empty state.
//!
//! Every page, card and list that has nothing to show uses [`EmptyState`], so
//! "nothing here" always looks and reads the same: an icon in a ringed tile, a
//! short title that names what's missing, one sentence on how to fill it, and
//! the actions that do.
//!
//! ```ignore
//! EmptyState::new(Icon::Library, "No libraries yet")
//!     .body("Add a Movies or TV folder to start building your library.")
//!     .action(add_button)
//!     .size(EmptySize::Section)
//! ```
//!
//! Extend by adding a builder method (a new size, a tone, a footnote), never
//! by hand-drawing another empty block in a screen.

use gpui_kit::{div, prelude::*, px, AnyElement, Div, FontWeight, Hsla, SharedString};

use crate::{
    theme,
    ui::icon::{icon, Icon},
};

/// How much room the empty state takes.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum EmptySize {
    /// A whole page with nothing on it.
    #[default]
    Page,
    /// Inside a card, a list or one section of a page.
    Section,
}

impl EmptySize {
    fn pad_y(self) -> f32 {
        match self {
            EmptySize::Page => 88.,
            EmptySize::Section => 36.,
        }
    }
    fn tile(self) -> f32 {
        match self {
            EmptySize::Page => 60.,
            EmptySize::Section => 44.,
        }
    }
    fn title(self) -> f32 {
        match self {
            EmptySize::Page => 19.,
            EmptySize::Section => 15.,
        }
    }
    fn body(self) -> f32 {
        match self {
            EmptySize::Page => 14.,
            EmptySize::Section => 13.,
        }
    }
}

/// What the icon says about the state.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum EmptyTone {
    /// Nothing yet: the normal case.
    #[default]
    Neutral,
    /// Work in progress (scanning, fetching): the icon takes the accent.
    Busy,
    /// Something needs fixing (offline folder, failed fetch).
    Attention,
}

impl EmptyTone {
    fn icon(self) -> Hsla {
        match self {
            EmptyTone::Neutral => theme::muted(),
            EmptyTone::Busy => theme::accent(),
            EmptyTone::Attention => theme::warning(),
        }
    }
}

#[must_use]
pub struct EmptyState {
    icon: Icon,
    title: SharedString,
    body: Option<SharedString>,
    actions: Vec<AnyElement>,
    size: EmptySize,
    tone: EmptyTone,
}

impl EmptyState {
    pub fn new(icon: Icon, title: impl Into<SharedString>) -> Self {
        Self {
            icon,
            title: title.into(),
            body: None,
            actions: Vec::new(),
            size: EmptySize::Page,
            tone: EmptyTone::Neutral,
        }
    }

    pub fn body(mut self, body: impl Into<SharedString>) -> Self {
        self.body = Some(body.into());
        self
    }

    /// Add an action. The first one should be the primary button.
    pub fn action(mut self, action: impl IntoElement) -> Self {
        self.actions.push(action.into_any_element());
        self
    }

    pub fn action_opt(self, action: Option<impl IntoElement>) -> Self {
        match action {
            Some(action) => self.action(action),
            None => self,
        }
    }

    pub fn size(mut self, size: EmptySize) -> Self {
        self.size = size;
        self
    }

    /// Shorthand for [`EmptySize::Section`].
    pub fn section(self) -> Self {
        self.size(EmptySize::Section)
    }

    pub fn tone(mut self, tone: EmptyTone) -> Self {
        self.tone = tone;
        self
    }

    fn build(self) -> Div {
        let size = self.size;
        let tile = size.tile();
        let ring = tile + 20.;
        div()
            .w_full()
            .py(px(size.pad_y()))
            .px(px(16.))
            .flex()
            .flex_col()
            .items_center()
            .gap(px(6.))
            .child(
                // The ring is the empty state's signature: a soft halo that
                // frames the icon without competing with real content.
                div()
                    .size(px(ring))
                    .mb(px(if size == EmptySize::Page { 12. } else { 8. }))
                    .rounded(px(ring * 0.32))
                    .border_1()
                    .border_color(crate::ui::surface::alpha(theme::border(), 0.6))
                    .flex()
                    .items_center()
                    .justify_center()
                    .child(
                        div()
                            .size(px(tile))
                            .rounded(px(tile * 0.3))
                            .bg(theme::surface_secondary())
                            .border_1()
                            .border_color(theme::border())
                            .flex()
                            .items_center()
                            .justify_center()
                            .child(icon(self.icon, (tile * 0.43).round(), self.tone.icon())),
                    ),
            )
            .child(
                div()
                    .text_size(px(size.title()))
                    .font_weight(FontWeight::BOLD)
                    .text_color(theme::foreground())
                    .text_center()
                    .child(self.title),
            )
            .when_some(self.body, |el, body| {
                el.child(
                    div()
                        .max_w(px(420.))
                        .text_size(px(size.body()))
                        .line_height(px(size.body() * 1.5))
                        .text_color(theme::muted())
                        .text_center()
                        .child(body),
                )
            })
            .when(!self.actions.is_empty(), |el| {
                el.child(
                    div()
                        .pt(px(if size == EmptySize::Page { 16. } else { 12. }))
                        .flex()
                        .flex_wrap()
                        .justify_center()
                        .gap(px(8.))
                        .children(self.actions),
                )
            })
    }
}

impl IntoElement for EmptyState {
    type Element = Div;
    fn into_element(self) -> Div {
        self.build()
    }
}

/// The page-size empty state with one optional action. Kept for the call
/// sites that predate the builder.
pub fn empty_state(
    icon_name: Icon,
    title: &str,
    body: &str,
    action: Option<AnyElement>,
) -> EmptyState {
    EmptyState::new(icon_name, title.to_string())
        .body(body.to_string())
        .action_opt(action)
}

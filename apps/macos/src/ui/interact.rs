//! One interaction feel for every clickable surface.
//!
//! GPUI's `.hover()` and `.active()` styles switch instantly, which is what
//! made buttons, tabs and rows feel bolted on next to the eased top-nav
//! labels. Everything clickable in Flux goes through this module instead:
//!
//! - [`Feel`] is the timing: how fast hover fades in, fades out, how quickly a
//!   press lands and how long the release takes. [`Feel::standard`] is the app
//!   default; pass another to `interactive_with` for a different character.
//! - [`Phase`] is what an animator receives: eased `hover` and `press`
//!   amounts in `0..=1`.
//! - [`Fill`] turns a resting color into its hover and pressed colors with one
//!   rule (a light wash on dark, an ink wash on light), so every surface
//!   reacts by the same amount. Override any of the three when a control
//!   needs to.
//!
//! ```ignore
//! let fill = Fill::from_rest(theme::default());
//! div().id("chip").child("Watchlist")
//!     .interactive("chip-feel", move |el, p| el.bg(fill.at(p)))
//! ```

use std::{cell::Cell, panic::Location, rc::Rc, time::Instant};

use gpui_kit::{
    AnyElement, App, Bounds, DispatchPhase, Element, ElementId, GlobalElementId, Hitbox,
    HitboxBehavior, Hsla, InspectorElementId, IntoElement, LayoutId, MouseButton, MouseDownEvent,
    MouseMoveEvent, MouseUpEvent, Pixels, Rgba, Window,
};

use super::motion::{MotionSpec, TweenState};
use crate::theme;

// MARK: Tokens

/// Wash laid over a surface while hovered, as alpha of white (dark theme) or
/// ink (light theme).
pub const HOVER_WASH_DARK: f32 = 0.09;
pub const HOVER_WASH_LIGHT: f32 = 0.055;
/// Wash while pressed. Stronger than hover so a click reads as a click.
pub const PRESS_WASH_DARK: f32 = 0.16;
pub const PRESS_WASH_LIGHT: f32 = 0.11;

/// Timing for hover and press.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Feel {
    pub hover_in: MotionSpec,
    pub hover_out: MotionSpec,
    pub press_in: MotionSpec,
    pub release: MotionSpec,
}

impl Feel {
    /// The app default: hover arrives quickly and leaves a little slower, a
    /// press lands almost at once and releases gently.
    pub const fn standard() -> Self {
        Self {
            hover_in: MotionSpec::fast(),
            hover_out: MotionSpec::base(),
            press_in: MotionSpec::instant(),
            release: MotionSpec::slow(),
        }
    }

    /// Dense lists and rows where the pointer sweeps across many items:
    /// shorter fades so the trail behind the pointer doesn't smear.
    pub const fn quick() -> Self {
        Self {
            hover_in: MotionSpec::instant(),
            hover_out: MotionSpec::fast(),
            press_in: MotionSpec::instant(),
            release: MotionSpec::base(),
        }
    }
}

impl Default for Feel {
    fn default() -> Self {
        Self::standard()
    }
}

/// Eased interaction amounts handed to an animator.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Phase {
    pub hover: f32,
    pub press: f32,
}

impl Phase {
    pub const REST: Phase = Phase {
        hover: 0.,
        press: 0.,
    };

    /// Rest → hover → pressed.
    pub fn mix(self, rest: Hsla, hover: Hsla, press: Hsla) -> Hsla {
        mix(mix(rest, hover, self.hover), press, self.press)
    }

    /// The larger of hover and press, for single-amount effects.
    pub fn level(self) -> f32 {
        self.hover.max(self.press)
    }
}

/// Mix two colors in sRGB. A fully transparent end takes the other end's
/// color, so fading from `transparent` never passes through grey.
pub fn mix(from: Hsla, to: Hsla, t: f32) -> Hsla {
    if t <= 0. {
        return from;
    }
    if t >= 1. {
        return to;
    }
    let (mut a, mut b): (Rgba, Rgba) = (from.to_rgb(), to.to_rgb());
    if a.a == 0. {
        a = Rgba { a: 0., ..b };
    }
    if b.a == 0. {
        b = Rgba { a: 0., ..a };
    }
    let l = |x: f32, y: f32| x + (y - x) * t;
    Rgba {
        r: l(a.r, b.r),
        g: l(a.g, b.g),
        b: l(a.b, b.b),
        a: l(a.a, b.a),
    }
    .into()
}

/// `wash` composited over `base` (source-over).
fn over(base: Hsla, wash: Hsla) -> Hsla {
    let (b, w): (Rgba, Rgba) = (base.to_rgb(), wash.to_rgb());
    let a = w.a + b.a * (1. - w.a);
    if a <= 0. {
        return base;
    }
    let c = |x: f32, y: f32| (y * w.a + x * b.a * (1. - w.a)) / a;
    Rgba {
        r: c(b.r, w.r),
        g: c(b.g, w.g),
        b: c(b.b, w.b),
        a,
    }
    .into()
}

fn wash(alpha: f32) -> Hsla {
    if theme::is_light() {
        gpui_kit::hsla(0., 0., 0.02, alpha)
    } else {
        gpui_kit::hsla(0., 0., 1., alpha)
    }
}

/// A surface's three fills.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Fill {
    pub rest: Hsla,
    pub hover: Hsla,
    pub press: Hsla,
}

impl Fill {
    pub fn new(rest: Hsla, hover: Hsla, press: Hsla) -> Self {
        Self { rest, hover, press }
    }

    /// Hover and press derived from `rest` by the app-wide wash rule.
    pub fn from_rest(rest: Hsla) -> Self {
        let (h, p) = if theme::is_light() {
            (HOVER_WASH_LIGHT, PRESS_WASH_LIGHT)
        } else {
            (HOVER_WASH_DARK, PRESS_WASH_DARK)
        };
        Self {
            rest,
            hover: over(rest, wash(h)),
            press: over(rest, wash(p)),
        }
    }

    /// Media controls keep their contrast in either window theme.
    pub fn on_media(rest: Hsla, hover: Hsla) -> Self {
        Self {
            rest,
            hover,
            press: over(
                hover,
                gpui_kit::hsla(0., 0., if rest.l > 0.5 { 0. } else { 1. }, 0.09),
            ),
        }
    }

    pub fn with_hover(mut self, hover: Hsla) -> Self {
        self.hover = hover;
        self.press = over(
            hover,
            wash(if theme::is_light() {
                PRESS_WASH_LIGHT - HOVER_WASH_LIGHT
            } else {
                PRESS_WASH_DARK - HOVER_WASH_DARK
            }),
        );
        self
    }

    pub fn at(&self, phase: Phase) -> Hsla {
        phase.mix(self.rest, self.hover, self.press)
    }
}

// MARK: Fill layer

/// A fill that sits behind a control's content and animates with the
/// pointer. Make it the *first* child of a `.relative()` control and leave
/// the control's own background unset; the content paints on top.
///
/// ```ignore
/// div().id("see-all").relative().px(px(13.)).rounded_full()
///     .child(fill_layer("see-all-fill", 999., Fill::from_rest(clear())))
///     .child("See all")
/// ```
pub fn fill_layer(id: impl Into<ElementId>, radius: f32, fill: Fill) -> Interactive<gpui_kit::Div> {
    fill_layer_with(id, radius, fill, Feel::standard())
}

/// [`fill_layer`] with another [`Feel`] (menus and dense lists use
/// [`Feel::quick`]).
pub fn fill_layer_with(
    id: impl Into<ElementId>,
    radius: f32,
    fill: Fill,
    feel: Feel,
) -> Interactive<gpui_kit::Div> {
    use gpui_kit::{div, prelude::*, px};
    div()
        .absolute()
        .inset_0()
        .rounded(px(radius))
        .interactive_with(id, feel, move |el, p| el.bg(fill.at(p)))
}

/// How far a pressed button's body contracts: 96% of its size.
pub const PRESS_SCALE: f32 = 0.96;

/// [`fill_layer`] for buttons: the body (fill and optional border) contracts
/// to [`PRESS_SCALE`] while pressed and eases back on release, and the eased
/// press amount is shared through `press` so the label can shrink with it.
/// The layer itself stays full size so its hitbox never shrinks out from
/// under the pointer; only the painted body inside it moves. Insets are
/// fractions of the button, so the contraction is a true proportional scale.
pub fn press_layer(
    id: impl Into<ElementId>,
    radius: f32,
    fill: Fill,
    border: Option<Hsla>,
    press: Rc<Cell<f32>>,
) -> Interactive<gpui_kit::Div> {
    use gpui_kit::{div, prelude::*, px, relative};
    div().absolute().inset_0().interactive(id, move |el, p| {
        press.set(p.press);
        let inset = relative((1. - PRESS_SCALE) / 2. * p.press);
        el.child(
            div()
                .absolute()
                .top(inset)
                .bottom(inset)
                .left(inset)
                .right(inset)
                .rounded(px(radius))
                .bg(fill.at(p))
                .when_some(border, |body, color| body.border_1().border_color(color)),
        )
    })
}

/// Fully transparent, for controls with no resting fill.
pub fn clear() -> Hsla {
    gpui_kit::hsla(0., 0., 0., 0.)
}

// MARK: Element

struct State {
    hovered: Rc<Cell<bool>>,
    pressed: Rc<Cell<bool>>,
    hover: TweenState,
    press: TweenState,
}

/// Wraps an element and re-styles it every frame from its eased hover and
/// press amounts. It tracks the pointer itself, so it needs no view state and
/// never interferes with the child's own click handlers.
pub struct Interactive<E> {
    id: ElementId,
    feel: Feel,
    disabled: bool,
    element: Option<E>,
    animator: Box<dyn Fn(E, Phase) -> E + 'static>,
    source: &'static Location<'static>,
}

impl<E> Interactive<E> {
    /// Stop reacting (disabled controls): the animator sees the rest phase.
    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }
}

pub trait InteractExt: IntoElement + Sized + 'static {
    /// Animate this element with the app's standard [`Feel`].
    #[track_caller]
    fn interactive(
        self,
        id: impl Into<ElementId>,
        animator: impl Fn(Self, Phase) -> Self + 'static,
    ) -> Interactive<Self> {
        self.interactive_with(id, Feel::standard(), animator)
    }

    #[track_caller]
    fn interactive_with(
        self,
        id: impl Into<ElementId>,
        feel: Feel,
        animator: impl Fn(Self, Phase) -> Self + 'static,
    ) -> Interactive<Self> {
        Interactive {
            id: id.into(),
            feel,
            disabled: false,
            element: Some(self),
            animator: Box::new(animator),
            source: Location::caller(),
        }
    }
}

impl<E: IntoElement + 'static> InteractExt for E {}

pub struct Layout {
    child: AnyElement,
    hovered: Rc<Cell<bool>>,
    pressed: Rc<Cell<bool>>,
}

impl<E: IntoElement + 'static> Element for Interactive<E> {
    type RequestLayoutState = Layout;
    type PrepaintState = Hitbox;

    fn id(&self) -> Option<ElementId> {
        Some(self.id.clone())
    }

    fn source_location(&self) -> Option<&'static Location<'static>> {
        Some(self.source)
    }

    fn request_layout(
        &mut self,
        global_id: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Layout) {
        let global_id = global_id.expect("Interactive elements need an id");
        let feel = self.feel;
        let disabled = self.disabled;
        let element = self.element.take().expect("Interactive rendered twice");
        let animator = &self.animator;
        window.with_element_state(global_id, |state: Option<State>, window| {
            let now = Instant::now();
            let mut state = state.unwrap_or_else(|| State {
                hovered: Rc::new(Cell::new(false)),
                pressed: Rc::new(Cell::new(false)),
                hover: TweenState::new(0., feel.hover_in, now),
                press: TweenState::new(0., feel.press_in, now),
            });
            let hovered = !disabled && state.hovered.get();
            let pressed = hovered && state.pressed.get();
            let hover_target = if hovered { 1. } else { 0. };
            let press_target = if pressed { 1. } else { 0. };
            let hover_spec = if hovered {
                feel.hover_in
            } else {
                feel.hover_out
            };
            let press_spec = if pressed { feel.press_in } else { feel.release };
            let hover_done = state.hover.advance(hover_target, hover_spec, now);
            let press_done = state.press.advance(press_target, press_spec, now);
            let phase = Phase {
                hover: state.hover.value().clamp(0., 1.),
                press: state.press.value().clamp(0., 1.),
            };
            let mut child = animator(element, phase).into_any_element();
            let layout_id = child.request_layout(window, cx);
            if !(hover_done && press_done) {
                window.request_animation_frame();
            }
            let layout = Layout {
                child,
                hovered: state.hovered.clone(),
                pressed: state.pressed.clone(),
            };
            ((layout_id, layout), state)
        })
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        layout: &mut Layout,
        window: &mut Window,
        cx: &mut App,
    ) -> Hitbox {
        // Inserted before the child, so the child's own hitbox stays on top.
        // `Normal` never blocks it: both see the pointer.
        let hitbox = window.insert_hitbox(bounds, HitboxBehavior::Normal);
        layout.child.prepaint(window, cx);
        hitbox
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        layout: &mut Layout,
        hitbox: &mut Hitbox,
        window: &mut Window,
        cx: &mut App,
    ) {
        layout.child.paint(window, cx);
        if self.disabled {
            return;
        }
        let view = window.current_view();
        let (hovered, pressed) = (layout.hovered.clone(), layout.pressed.clone());
        let hit = hitbox.clone();
        window.on_mouse_event(move |_: &MouseMoveEvent, phase, window, cx| {
            if phase == DispatchPhase::Capture {
                let now = hit.is_hovered(window);
                if now != hovered.get() {
                    hovered.set(now);
                    cx.notify(view);
                }
            }
        });
        let (down, hit) = (pressed.clone(), hitbox.clone());
        window.on_mouse_event(move |event: &MouseDownEvent, phase, window, cx| {
            if phase == DispatchPhase::Capture
                && event.button == MouseButton::Left
                && hit.is_hovered(window)
            {
                down.set(true);
                cx.notify(view);
            }
        });
        window.on_mouse_event(move |_: &MouseUpEvent, phase, _, cx| {
            if phase == DispatchPhase::Capture && pressed.get() {
                pressed.set(false);
                cx.notify(view);
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mix_from_transparent_keeps_the_target_color() {
        let white = gpui_kit::hsla(0., 0., 1., 1.);
        let half = mix(gpui_kit::hsla(0., 0., 0., 0.), white, 0.5).to_rgb();
        assert!((half.r - 1.).abs() < 1e-4);
        assert!((half.a - 0.5).abs() < 1e-4);
    }

    #[test]
    fn hover_and_press_get_progressively_lighter_on_dark() {
        theme::set_light(false);
        let fill = Fill::from_rest(gpui_kit::hsla(0., 0., 0.1, 1.));
        assert!(fill.hover.l > fill.rest.l);
        assert!(fill.press.l > fill.hover.l);
    }
}

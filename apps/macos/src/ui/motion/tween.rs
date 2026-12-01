//! The target-driven [`Tween`] element and the per-element state it keeps
//! across frames.

use std::{
    panic::Location,
    time::Instant,
};

use gpui_kit::{
    AnyElement, App, Bounds, Element, ElementId, GlobalElementId, InspectorElementId, IntoElement,
    LayoutId, Pixels, Window,
};

use super::{lerp, MotionSpec, MIN_DURATION};

/// State for a tween, kept across frames by GPUI's element-state store.
///
/// The fields are private outside `motion` (its tests read them): the element
/// owns the transition lifecycle, and callers only see the sampled value
/// through their animator.
#[derive(Clone, Copy, Debug)]
pub(crate) struct TweenState {
    pub(super) value: f32,
    pub(super) from: f32,
    pub(super) target: f32,
    pub(super) started: Instant,
    pub(super) delay_until: Instant,
    pub(super) done: bool,
}

impl TweenState {
    /// The last sampled value.
    pub(crate) fn value(&self) -> f32 {
        self.value
    }

    /// Start a new tween at zero. A target of zero is already settled, so it
    /// does not schedule any frames.
    pub(crate) fn new(target: f32, spec: MotionSpec, now: Instant) -> Self {
        let mut state = Self {
            value: 0.0,
            from: 0.0,
            target,
            started: now,
            delay_until: now.checked_add(spec.delay).unwrap_or(now),
            done: false,
        };

        if state.from == state.target {
            state.value = state.target;
            state.done = true;
        }

        state
    }

    /// Advance the tween to `now`, rebasing if the requested target changed.
    ///
    /// Returns `true` when the tween is settled and no more animation frames
    /// are needed.
    pub(crate) fn advance(&mut self, target: f32, spec: MotionSpec, now: Instant) -> bool {
        if self.target != target {
            // Interruption: continue from wherever the old tween is now rather
            // than snapping back to 0 or 1.
            self.from = self.value;
            self.target = target;
            self.started = now;
            self.delay_until = now.checked_add(spec.delay).unwrap_or(now);
            self.done = false;
        }

        if self.done {
            return true;
        }

        // A target equal to the current start value needs no frames. This also
        // covers the common "animate from 0 to 0" mount case.
        if self.from == self.target {
            self.value = self.target;
            self.done = true;
            return true;
        }

        let elapsed = now.saturating_duration_since(self.started);
        let delay = self.delay_until.saturating_duration_since(self.started);
        if elapsed < delay {
            self.value = self.from;
            return false;
        }

        let active = elapsed.saturating_sub(delay);
        let duration = spec.duration.max(MIN_DURATION);
        let t = (active.as_secs_f32() / duration.as_secs_f32()).clamp(0.0, 1.0);

        self.value = lerp(self.from, self.target, spec.easing.sample(t));
        self.done = t >= 1.0;

        self.done
    }
}

/// A target-driven element that interpolates a value and rewrites its child
/// with an animator closure.
///
/// This is modeled on GPUI's `AnimationElement`, with two differences that
/// matter for interactive UI:
///
/// - It animates toward a caller-supplied target instead of always running
///   `0 -> 1`.
/// - When the target changes mid-flight, it rebases from the current value and
///   resets the delay, so a hover or menu can reverse without a snap.
///
/// Frames are requested only while the tween is active. A settled tween costs
/// nothing until its target changes again.
///
/// The free [`tween`] function creates a tween without a child because its
/// signature is animator-only. Attach the child with [`Tween::child`], or use
/// [`TweenExt::with_tween`] for the natural element-first form:
///
/// ```ignore
/// div()
///     .opacity(0.5)
///     .with_tween("menu", if open { 1.0 } else { 0.0 }, MotionSpec::overlay_in(), |el, t| {
///         el.opacity(0.5 + 0.5 * t)
///     })
/// ```
pub struct Tween<E> {
    id: ElementId,
    target: f32,
    spec: MotionSpec,
    element: Option<E>,
    animator: Box<dyn Fn(E, f32) -> E + 'static>,
    source: Option<&'static Location<'static>>,
}

impl<E: IntoElement + 'static> Tween<E> {
    /// Create a tween with no child yet.
    #[track_caller]
    pub fn new(
        id: impl Into<ElementId>,
        target: f32,
        spec: MotionSpec,
        animator: impl Fn(E, f32) -> E + 'static,
    ) -> Self {
        Self {
            id: id.into(),
            target,
            spec,
            element: None,
            animator: Box::new(animator),
            source: Some(Location::caller()),
        }
    }

    /// Attach the element that the animator rewrites each frame.
    #[must_use]
    pub fn child(mut self, element: E) -> Self {
        self.element = Some(element);
        self
    }
}

/// Create a target-driven tween.
///
/// The returned tween has no child yet; attach one with [`Tween::child`]:
///
/// ```ignore
/// tween("card-hover", if hovered { 1.0 } else { 0.0 }, MotionSpec::fast(), |el, t| {
///     el.opacity(0.85 + 0.15 * t)
/// })
/// .child(card)
/// ```
#[track_caller]
pub fn tween<E: IntoElement + 'static>(
    id: impl Into<ElementId>,
    target: f32,
    spec: MotionSpec,
    animator: impl Fn(E, f32) -> E + 'static,
) -> Tween<E> {
    Tween::new(id, target, spec, animator)
}

/// Element-first convenience for building tweens.
///
/// This mirrors GPUI's `with_animation` extension and lets `E` be inferred
/// from the element itself.
pub trait TweenExt: IntoElement + Sized + 'static {
    /// Wrap this element in a [`Tween`] targeting `target`.
    #[track_caller]
    fn with_tween(
        self,
        id: impl Into<ElementId>,
        target: f32,
        spec: MotionSpec,
        animator: impl Fn(Self, f32) -> Self + 'static,
    ) -> Tween<Self> {
        Tween::new(id, target, spec, animator).child(self)
    }
}

impl<E: IntoElement + 'static> TweenExt for E {}

impl<E: IntoElement + 'static> Element for Tween<E> {
    type RequestLayoutState = AnyElement;
    type PrepaintState = ();

    fn id(&self) -> Option<ElementId> {
        Some(self.id.clone())
    }

    fn source_location(&self) -> Option<&'static Location<'static>> {
        self.source
    }

    fn request_layout(
        &mut self,
        global_id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Self::RequestLayoutState) {
        let global_id = global_id.expect("Tween elements must be given an ElementId");
        let target = self.target;
        let spec = self.spec;
        let element = self.element.take();
        let animator = &self.animator;

        window.with_element_state(global_id, |state, window| {
            let now = Instant::now();
            let mut state = state.unwrap_or_else(|| TweenState::new(target, spec, now));
            let done = state.advance(target, spec, now);
            let value = state.value;

            let element = element.expect("Tween must have a child before it is rendered");
            let mut element = animator(element, value).into_any_element();
            let layout_id = element.request_layout(window, cx);

            if !done {
                window.request_animation_frame();
            }

            ((layout_id, element), state)
        })
    }

    fn prepaint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        _bounds: Bounds<Pixels>,
        request_layout: &mut Self::RequestLayoutState,
        window: &mut Window,
        cx: &mut App,
    ) {
        request_layout.prepaint(window, cx);
    }

    fn paint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        _bounds: Bounds<Pixels>,
        request_layout: &mut Self::RequestLayoutState,
        _prepaint: &mut Self::PrepaintState,
        window: &mut Window,
        cx: &mut App,
    ) {
        request_layout.paint(window, cx);
    }
}

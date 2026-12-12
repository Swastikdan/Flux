//! Time-based motion primitives for the Flux UI.
//!
//! This module follows `docs/MOTION.md` sections 4 and 5. It owns the shared
//! durations, curves and the target-driven [`Tween`]; screens should not name
//! raw UI durations or easing functions themselves.
//!
//! The foundation here is deliberately small:
//!
//! - [`Easing`] samples the exact CSS cubic-beziers used by the web app.
//! - [`MotionSpec`] groups a duration, delay and easing into a token.
//! - [`Tween`] animates toward a target and rebases from its current value when
//!   that target changes, so interactions are interruptible.
//! - [`PresenceState`] is the mount/unmount bookkeeping an exit helper needs.
//!   A full `Presence` element is intentionally not included yet; the tween
//!   element is the part the rest of the engine builds on.

mod bezier;
mod presence;
#[cfg(test)]
mod tests;
mod tween;

pub use tween::TweenExt;
pub(crate) use tween::TweenState;
// Kit API not yet used by a screen (see `ui`'s incremental adoption note).
#[allow(unused_imports)]
pub use presence::{presence_target, PresenceState};
#[allow(unused_imports)]
pub use tween::{tween, Tween};

use std::time::Duration;

use bezier::cubic_bezier;

/// How far (px) a page rises while it fades in with [`MotionSpec::page`].
pub const PAGE_RISE: f32 = 10.;

/// The shortest tween duration the engine will run.
///
/// A zero duration would divide by zero while sampling. One millisecond is
/// effectively a cut, but keeps the math well-defined.
const MIN_DURATION: Duration = Duration::from_millis(1);

/// A cubic-bezier UI easing curve.
///
/// The control points match the web app's tokens. [`Easing::Linear`] and
/// [`Easing::OutQuint`] are specialized so they do not pay for a bezier solve.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Easing {
    /// `cubic-bezier(0.23, 1, 0.32, 1)` — entrances, hovers and most
    /// transitions.
    Standard,
    /// `cubic-bezier(0.16, 1, 0.30, 1)` — overlays and page content.
    Enter,
    /// `cubic-bezier(0.40, 0, 1, 1)` — dismissals.
    Exit,
    /// `cubic-bezier(0.65, 0, 0.35, 1)` — size and position moves.
    InOut,
    /// Linear; use for continuous rotation (the spinner), not for UI fades.
    Linear,
    /// `1 - (1 - t)^5`, the ease-out-quint approximation used by the current
    /// hero and card animations.
    OutQuint,
}

impl Easing {
    /// Sample the easing curve at `t`.
    ///
    /// `t` is clamped to `0..=1` and the result is clamped to `0..=1` as well.
    /// The output clamp matters for opacity and colors; a spring, if added
    /// later, can be allowed to overshoot in its animator instead.
    pub fn sample(self, t: f32) -> f32 {
        let t = t.clamp(0.0, 1.0);

        let value = match self {
            Easing::Linear => t,
            Easing::OutQuint => 1.0 - (1.0 - t).powi(5),
            Easing::Standard => cubic_bezier(0.23, 1.0, 0.32, 1.0, t),
            Easing::Enter => cubic_bezier(0.16, 1.0, 0.30, 1.0, t),
            Easing::Exit => cubic_bezier(0.40, 0.0, 1.0, 1.0, t),
            Easing::InOut => cubic_bezier(0.65, 0.0, 0.35, 1.0, t),
        };

        value.clamp(0.0, 1.0)
    }
}

/// A duration, delay and easing curve for one transition.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MotionSpec {
    /// How long the transition runs, excluding the delay.
    pub duration: Duration,
    /// How long to wait before sampling the curve.
    pub delay: Duration,
    /// The curve applied to normalized progress.
    pub easing: Easing,
}

impl MotionSpec {
    /// Build a custom spec.
    pub const fn new(duration: Duration, delay: Duration, easing: Easing) -> Self {
        Self {
            duration,
            delay,
            easing,
        }
    }

    /// 90 ms: press feedback, icon swaps and focus rings.
    pub const fn instant() -> Self {
        Self::new(Duration::from_millis(90), Duration::ZERO, Easing::Standard)
    }

    /// 140 ms: hover, chip/tab selection and tiny fades.
    pub const fn fast() -> Self {
        Self::new(Duration::from_millis(140), Duration::ZERO, Easing::Standard)
    }

    /// 200 ms: buttons, fields, toggles and chevrons.
    pub const fn base() -> Self {
        Self::new(Duration::from_millis(200), Duration::ZERO, Easing::Standard)
    }

    /// 300 ms: dots, selected indicators and page content.
    pub const fn slow() -> Self {
        Self::new(Duration::from_millis(300), Duration::ZERO, Easing::Standard)
    }

    /// 180 ms enter: menus, popovers, dropdowns and the volume panel.
    pub const fn overlay_in() -> Self {
        Self::new(Duration::from_millis(180), Duration::ZERO, Easing::Enter)
    }

    /// 140 ms exit. Exits are intentionally faster than entrances.
    pub const fn overlay_out() -> Self {
        Self::new(Duration::from_millis(140), Duration::ZERO, Easing::Exit)
    }

    /// 240 ms enter: a page or settings section arriving. Pair with
    /// [`PAGE_RISE`]: fade from 0 and rise into place.
    pub const fn page() -> Self {
        Self::new(Duration::from_millis(240), Duration::ZERO, Easing::Enter)
    }

    /// 700 ms: the hero crossfade and hero copy timeline.
    pub const fn hero() -> Self {
        Self::new(Duration::from_millis(700), Duration::ZERO, Easing::Standard)
    }
}

impl MotionSpec {
    /// A one-shot GPUI [`gpui_kit::Animation`] for `with_animation`, using this
    /// token's duration and curve. A delay is not representable here; use
    /// `with_animations` with a leading hold step, or a [`Tween`].
    pub fn animation(self) -> gpui_kit::Animation {
        let easing = self.easing;
        gpui_kit::Animation::new(self.duration.max(MIN_DURATION))
            .with_easing(move |t| easing.sample(t))
    }

    /// The same token, repeating (spinners).
    pub fn repeating(self) -> gpui_kit::Animation {
        self.animation().repeat()
    }

    /// The same token with another duration (rare; prefer a named token).
    pub const fn with_duration(mut self, duration: Duration) -> Self {
        self.duration = duration;
        self
    }
}

/// Linear interpolation. `t` is not clamped; callers animating opacity should
/// pass an eased value from [`Easing::sample`] or clamp it themselves.
pub fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// A damped spring for values that follow a moving target, such as a
/// selection pill. Unlike a [`Tween`] it keeps its velocity when the target
/// changes, so a quick second click bends the motion instead of restarting it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Spring {
    pub stiffness: f32,
    pub damping: f32,
}

impl Spring {
    /// Brisk with a slight overshoot: the edge leading a selection move.
    pub const LEAD: Spring = Spring {
        stiffness: 520.,
        damping: 34.,
    };
    /// Softer and later: the trailing edge, which catches up and settles.
    pub const TRAIL: Spring = Spring {
        stiffness: 300.,
        damping: 29.,
    };

    /// Advance `value`/`velocity` toward `target` by `dt` seconds. Returns
    /// `true` once settled, snapping exactly onto the target.
    pub fn step(self, value: &mut f32, velocity: &mut f32, target: f32, dt: f32) -> bool {
        // Fixed substeps keep semi-implicit Euler stable on slow frames.
        const STEP: f32 = 1. / 240.;
        let mut left = dt.clamp(0., 1. / 20.);
        while left > 0. {
            let h = left.min(STEP);
            *velocity += (self.stiffness * (target - *value) - self.damping * *velocity) * h;
            *value += *velocity * h;
            left -= h;
        }
        let settled = (target - *value).abs() < 0.05 && velocity.abs() < 0.5;
        if settled {
            *value = target;
            *velocity = 0.;
        }
        settled
    }
}

//! Reusable UI building blocks for the Flux player.
//!
//! This module has no dependency on `PlayerView`, the catalog, playback or any
//! feature screen. Screens pass display data and callbacks in; components
//! return elements. See `docs/UI_KIT.md` and `docs/MOTION.md`.
//!
//! The kit is being introduced incrementally. Icons, menus, artwork frames and
//! motion land first; the rest of the catalog follows in the documented
//! phases.

// The kit intentionally exposes more variants than the current screens use
// while it is adopted incrementally.
#![allow(dead_code)]

pub mod artwork;
pub mod button;
pub mod empty;
pub mod icon;
pub mod interact;
pub mod menu;
pub mod motion;
pub mod surface;

/// Common imports for screens composing the kit.
#[allow(unused_imports)]
pub mod prelude {
    pub use super::artwork::FrameTone;
    pub use super::button::{Button, Size, Variant};
    pub use super::empty::{EmptySize, EmptyState, EmptyTone};
    pub use super::icon::{icon, Icon};
    pub use super::interact::{Feel, Fill, InteractExt, Phase};
    pub use super::menu::{MenuRow, MenuTone};
    pub use super::motion::{Easing, MotionSpec, TweenExt};
    pub use super::surface::{self, Tone};
}

pub mod controls;

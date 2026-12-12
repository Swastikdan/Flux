//! Flux HeroUI v3 dark and light sRGB theme tokens and layout/playback metrics
//! for GPUI Web.

#![allow(dead_code)]

use std::sync::atomic::{AtomicBool, Ordering};

use gpui_kit::{hsla, px, rgb, rgba, Hsla};

static LIGHT: AtomicBool = AtomicBool::new(false);

pub fn set_light(light: bool) -> bool {
    LIGHT.swap(light, Ordering::Relaxed) != light
}

pub fn is_light() -> bool {
    LIGHT.load(Ordering::Relaxed)
}

macro_rules! token {
    ($($name:ident = $dark:expr, $light:expr;)*) => {
        $(pub fn $name() -> Hsla { rgb(if is_light() { $light } else { $dark }).into() })*
    };
}

token! {
    background = 0x060607, 0xf5f5f6;
    foreground = 0xfcfcfc, 0x18181b;
    surface = 0x18181b, 0xffffff;
    surface_secondary = 0x232325, 0xefeff1;
    surface_tertiary = 0x262728, 0xe7e7ea;
    overlay = 0x18181b, 0xffffff;
    muted = 0x9f9fa9, 0x71717a;
    default = 0x27272a, 0xe6e6e9;
    accent = 0xfcfcfc, 0x18181b;
    accent_foreground = 0x060607, 0xfcfcfc;
    brand = 0x0485f7, 0x0485f7;
    success = 0x17c964, 0x12a150;
    warning = 0xf7b750, 0xd9921f;
    danger = 0xdb3b3e, 0xd92d30;
    segment = 0x46464c, 0xd4d4d8;
    border = 0x28282c, 0xe2e2e5;
}

pub fn default_soft() -> Hsla {
    rgba(if is_light() { 0xe6e6e980 } else { 0x27272a80 }).into()
}

pub fn scrim(alpha: f32) -> Hsla {
    hsla(0., 0., 0., alpha)
}

pub fn snow(alpha: f32) -> Hsla {
    hsla(0., 0., 1., alpha)
}

pub const RADIUS: f32 = 8.0;
pub const RADIUS_LG: f32 = 12.0;
pub const RADIUS_XL: f32 = 16.0;

/// Centralized layout, pagination, and playback thresholds (no scattered magic numbers).
pub mod metrics {
    pub const NAV_HEIGHT: f32 = 60.0;
    pub const PAGE_MAX_WIDTH: f32 = 1360.0;
    pub const CARD_WIDTH: f32 = 176.0;
    pub const CARD_HEIGHT: f32 = 252.0;
    pub const LIBRARY_PAGE_LIMIT: usize = 120;
    pub const PLAYER_TICK_MS: u64 = 500;
    pub const PROGRESS_REPORT_STEP_SEC: f64 = 5.0;
    pub const RESUME_MIN_SEC: f64 = 5.0;
    pub const PLAYED_RATIO: f64 = 0.92;
    pub const SEEK_STEP_SEC: f64 = 10.0;
}

pub fn apply_kit_theme(cx: &mut gpui_kit::App) {
    use gpui_kit::component::theme::{Theme, ThemeMode};
    let light = is_light();
    if Theme::global(cx).mode.is_dark() == light {
        Theme::change(
            if light {
                ThemeMode::Light
            } else {
                ThemeMode::Dark
            },
            None,
            cx,
        );
    }
    Theme::update(cx, |t| {
        t.font_family = "Archivo".into();
        t.font_size = px(14.);
        t.radius = px(RADIUS);
        t.radius_lg = px(RADIUS_LG);
        t.background = background();
        t.foreground = foreground();
        t.border = border();
        t.input = border();
        t.ring = accent();
        t.caret = accent();
        t.muted = surface_secondary();
        t.muted_foreground = muted();
        t.popover = overlay();
        t.popover_foreground = foreground();
        t.primary = accent();
        t.primary_foreground = accent_foreground();
        t.secondary = default();
        t.secondary_foreground = foreground();
        t.danger = danger();
        t.success = success();
        t.warning = warning();
    });
}

//! Flux tonal palette. Artwork and video always use the dark values.

#![allow(dead_code)]

use gpui_kit::{rgb, Hsla};

use std::sync::atomic::{AtomicBool, Ordering};

static LIGHT: AtomicBool = AtomicBool::new(false);

/// Switches every token to the light (`true`) or dark set. Set once per
/// frame from the `theme` setting (`light`, `dark` or `system`).
/// Returns `true` when the theme changed, so the caller can refresh the Kit
/// theme with [`apply_kit_theme`].
pub fn set_light(light: bool) -> bool {
    LIGHT.swap(light, Ordering::Relaxed) != light
}

pub fn is_light() -> bool {
    LIGHT.load(Ordering::Relaxed)
}

macro_rules! token {
    ($($name:ident = $dark:expr, $light:expr;)*) => {
        pub mod media {
            use gpui_kit::{rgb, Hsla};
            $(pub fn $name() -> Hsla { rgb($dark).into() })*
        }
        $(pub fn $name() -> Hsla {
            if is_light() { rgb($light).into() } else { media::$name() }
        })*
    };
}

token! {
    background = 0x060607, 0xf5f5f6;
    foreground = 0xfcfcfc, 0x18181b;
    surface = 0x141418, 0xffffff;
    surface_secondary = 0x1f1f26, 0xefeff1;
    surface_tertiary = 0x2a2a34, 0xe7e7ea;
    overlay = 0x1f1f26, 0xffffff;
    muted = 0xa6a6b2, 0x71717a;
    default = 0x32323d, 0xe6e6e9;
    // Monochrome accent: primary actions follow the text colour.
    accent = 0xfcfcfc, 0x18181b;
    accent_foreground = 0x18181b, 0xfcfcfc;
    success = 0x17c964, 0x12a150;
    warning = 0xf7b750, 0xd9921f;
    danger = 0xdb3b3e, 0xd92d30;
    accent_hover = 0xe4e4e7, 0x3f3f46;
    danger_hover = 0xc23336, 0xbf2629;
    segment = 0x3c3c49, 0xd4d4d8;
    border = 0x40404d, 0xe2e2e5;
    separator = 0x2a2a34, 0xebebed;
}

/// `--default` at 50%: soft buttons and hovered rows.
pub fn default_soft() -> Hsla {
    Hsla {
        a: 0.5,
        ..default()
    }
}

pub const RADIUS: f32 = 8.0;
pub const RADIUS_LG: f32 = 12.0;
pub const RADIUS_XL: f32 = 16.0;

/// Copy Flux's tokens into the GPUI Kit theme so Kit components (Button,
/// Switch, Select, Input, dialogs) draw in Flux's colors. Call after
/// `gpui_kit::init` and whenever the light/dark setting changes.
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
        let soft = default_soft();
        t.font_family = "Schibsted Grotesk".into();
        t.font_size = gpui_kit::px(14.);
        t.radius = gpui_kit::px(RADIUS);
        t.radius_lg = gpui_kit::px(RADIUS_LG);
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
        t.overlay = gpui_kit::hsla(0., 0., 0., 0.55);
        t.accent = soft;
        t.accent_foreground = foreground();
        t.list_hover = soft;
        t.list_active = default();
        t.list_active_border = gpui_kit::hsla(0., 0., 0., 0.);
        t.selection = gpui_kit::Hsla {
            a: 0.35,
            ..accent()
        };
        t.primary = accent();
        t.primary_hover = accent_hover();
        t.primary_active = accent_hover();
        t.primary_foreground = accent_foreground();
        t.secondary = default();
        t.secondary_hover = segment();
        t.secondary_active = segment();
        t.secondary_foreground = foreground();
        t.button_primary = accent();
        t.button_primary_hover = accent_hover();
        t.button_primary_active = accent_hover();
        t.button_primary_foreground = accent_foreground();
        t.button = default();
        t.button_hover = segment();
        t.button_active = segment();
        t.button_foreground = foreground();
        // Flux buttons are Kit `secondary` buttons kept transparent in every
        // state: `ui::interact` paints their fill behind them so hover and
        // press ease instead of snapping. See `ui::button::Button::build`.
        let clear = gpui_kit::hsla(0., 0., 0., 0.);
        t.button_secondary = clear;
        t.button_secondary_hover = clear;
        t.button_secondary_active = clear;
        t.button_secondary_foreground = foreground();
        t.danger = danger();
        t.danger_hover = danger_hover();
        t.danger_active = danger_hover();
        t.danger_foreground = gpui_kit::white();
        t.button_danger = danger();
        t.button_danger_hover = danger_hover();
        t.button_danger_active = danger_hover();
        t.button_danger_foreground = gpui_kit::white();
        t.success = success();
        t.warning = warning();
        t.switch = segment();
        // Kit draws a checked track in `primary`, which is Flux's monochrome
        // accent: near-white in dark mode. The thumb takes the accent's ink so
        // it stays visible on it, as HeroUI's selected thumb does.
        t.switch_thumb = accent_foreground();
        t.tab_bar = surface();
        t.tab_bar_segmented = surface();
        t.tab_active = foreground();
        t.tab_active_foreground = background();
        t.tab_foreground = muted();
        t.scrollbar_thumb = segment();
        t.skeleton = surface_secondary();
    });
}

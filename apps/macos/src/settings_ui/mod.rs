//! The Settings page: a section sidebar beside the selected section.
//!
//! This module owns the section list, the page frame and the state types the
//! sections share. Each section renders from its own submodule as an
//! `impl PlayerView` block:
//!
//! - `controls`: preference switches, pickers, cards and rows
//! - `overview`: the Overview section and app updates
//! - `server_settings` / `server_catalog`: Flux Server UI and its catalog
//! - `sync_settings`: Flux Sync sign-in and status
//! - `libraries`: library folders and scan status
//! - `fix_matches` / `remap`: reviewing and correcting title matches
//! - `metadata_settings`: TMDB token, language and marker lookups
//! - `maintenance`: diagnostics and resetting local data

mod controls;
mod fix_matches;
mod libraries;
mod maintenance;
mod metadata_settings;
mod overview;
mod remap;
mod server_catalog;
mod server_settings;
mod sync_settings;

pub use controls::ChoiceSelect;

use gpui_kit::{div, prelude::*, px, AnimationExt, AnyElement, Context, SharedString, Window};

use crate::app::PlayerView;
use crate::catalog::TitleKey;
use crate::library_ui::Screen;
use crate::shell_ui::PAGE_X;
use crate::theme;
use crate::ui::icon::Icon;
use crate::ui::interact::InteractExt as _;
use crate::ui::motion::MotionSpec;
use crate::ui::surface::STACK;

/// A Settings sidebar entry; the page shows one at a time.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SettingsSection {
    #[default]
    Overview,
    Playback,
    Libraries,
    FixMatches,
    Metadata,
    Maintenance,
    Server,
    Sync,
}

impl SettingsSection {
    /// Maps a `FLUX_SCREEN` launch value (`settings`, `settings:sync`, …) to a
    /// section; `None` when the value isn't a settings screen.
    pub(crate) fn from_launch_screen(screen: &str) -> Option<Self> {
        let section = screen.strip_prefix("settings:");
        Some(match section.unwrap_or(screen) {
            "settings" => Self::Overview,
            "playback" => Self::Playback,
            "appearance" => Self::Overview,
            "libraries" => Self::Libraries,
            "matches" => Self::FixMatches,
            "metadata" => Self::Metadata,
            "maintenance" => Self::Maintenance,
            "server" => Self::Server,
            "sync" => Self::Sync,
            _ if section.is_some() => Self::Overview,
            _ => return None,
        })
    }
}

#[derive(Clone)]
struct RemapResult {
    id: i64,
    kind: String,
    name: String,
    year: Option<String>,
    overview: String,
}

pub(crate) struct FixMatches {
    rows: Vec<MatchRow>,
    visible: Vec<usize>,
    attention: usize,
}

struct MatchRow {
    key: TitleKey,
    title: String,
    year: Option<u32>,
    poster: Option<std::path::PathBuf>,
    is_show: bool,
    manual: bool,
    state: u8, // 0 matched, 1 needs attention, 2 not matched
    detail: String,
    source: String,
    /// What Flux actually found on disk: the movie's file name, or the
    /// show's folder and episode count. Remapping changes what this maps to.
    origin: String,
}

/// The open "Remap" dialog for one title.
pub struct Remap {
    pub key: TitleKey,
    pub title: String,
    pub year: Option<u32>,
    pub is_show: bool,
    pub query: String,
    /// The file or folder being remapped, shown in the dialog.
    pub origin: String,
    manual: bool,
    results: Vec<RemapResult>,
    busy: bool,
    search_task: Option<gpui_kit::Task<()>>,
    pub message: Option<String>,
}

impl Remap {
    pub(crate) fn set_query(&mut self, query: String) {
        if self.query != query {
            self.query = query;
            self.search_task = None;
            self.busy = false;
            self.results.clear();
            self.message = None;
        }
    }
}

/// The settings select width.
const SELECT_W: f32 = 200.;

impl PlayerView {
    pub(crate) fn render_settings_page(
        &self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let compact = self.page_width() < 850.;
        let section = if self.screen == Screen::Libraries {
            SettingsSection::Libraries
        } else {
            self.settings_section
        };

        let content: AnyElement = match section {
            SettingsSection::Playback => {
                let subs_on = self.catalog.setting("subtitles_on").as_deref() != Some("no");
                let autoplay = self.catalog.setting("autoplay").as_deref() == Some("on");
                div()
                    .flex()
                    .flex_col()
                    .gap(px(STACK))
                    .child(self.settings_card(
                        Icon::Captions,
                        "Subtitles",
                        vec![
                            Self::setting_row(
                                "Turn on subtitles",
                                self.toggle("set-subs-on", subs_on, cx, move |this| {
                                    this.catalog.set_setting(
                                        "subtitles_on",
                                        if subs_on { "no" } else { "yes" },
                                    )
                                }),
                            ),
                            Self::setting_row(
                                "Preferred subtitle language",
                                self.setting_select("subtitle_lang"),
                            ),
                        ],
                    ))
                    .child(self.settings_card(
                        Icon::AudioLines,
                        "Audio language",
                        vec![Self::setting_row(
                            "Preferred audio language",
                            self.setting_select("audio_lang"),
                        )],
                    ))
                    .child(self.settings_card(
                        Icon::SkipForward,
                        "Episodes",
                        vec![Self::setting_row(
                            "Autoplay next episode",
                            self.toggle("set-autoplay", autoplay, cx, move |this| {
                                this.catalog
                                    .set_setting("autoplay", if autoplay { "off" } else { "on" })
                            }),
                        )],
                    ))
                    .into_any_element()
            }
            SettingsSection::Metadata => self.render_metadata_settings(window, cx),
            SettingsSection::Overview => self.render_overview(cx),
            SettingsSection::FixMatches => self.render_fix_matches(window, cx),
            SettingsSection::Maintenance => self.render_maintenance(cx),
            SettingsSection::Server => self.render_server_settings(cx),
            SettingsSection::Libraries => self.render_libraries_settings(cx),
            SettingsSection::Sync => self.render_sync_settings(cx),
        };
        let heading = match section {
            SettingsSection::Playback => "Playback",
            SettingsSection::Libraries => "Libraries",
            SettingsSection::Metadata => "Metadata & episode markers",
            SettingsSection::Overview => "Overview",
            SettingsSection::FixMatches => "Fix matches",
            SettingsSection::Maintenance => "Maintenance & diagnostics",
            SettingsSection::Server => "Flux Server",
            SettingsSection::Sync => "Pebbly sync",
        };
        div()
            .when(section == SettingsSection::FixMatches, |el| {
                el.h(self.viewport.height).min_h(px(440.))
            })
            .px(px(PAGE_X))
            .pt(px(86.))
            .pb(px(38.))
            .flex()
            .gap(px(if compact { 16. } else { 28. }))
            .when(compact, |el| el.flex_col())
            .child(self.render_settings_nav(section, compact, cx))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .min_h_0()
                    .flex()
                    .flex_col()
                    .gap(px(16.))
                    .child(crate::library_ui::section_title(heading))
                    .child(content)
                    .with_animation(
                        SharedString::from(format!("settings-{section:?}")),
                        MotionSpec::page().animation(),
                        |el, t| {
                            el.relative()
                                .opacity(t)
                                .top(px(crate::ui::motion::PAGE_RISE * (1. - t)))
                        },
                    ),
            )
            .into_any_element()
    }

    fn render_settings_nav(
        &self,
        section: SettingsSection,
        compact: bool,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let item = |id: &'static str,
                    label: &'static str,
                    target: SettingsSection,
                    cx: &mut Context<Self>| {
            let active = section == target;
            let fill = if active {
                crate::ui::interact::Fill::from_rest(theme::default_soft())
                    .with_hover(theme::default_soft())
            } else {
                crate::ui::interact::Fill::from_rest(crate::ui::interact::clear())
                    .with_hover(theme::default_soft())
            };
            div()
                .id(id)
                .relative()
                .child(crate::ui::interact::fill_layer(
                    SharedString::from(format!("{id}-fill")),
                    theme::RADIUS,
                    fill,
                ))
                .h(px(32.))
                .px(px(12.))
                .flex()
                .items_center()
                .rounded(px(theme::RADIUS))
                .cursor_pointer()
                .text_size(px(13.))
                .when(active, |el| {
                    el.text_color(theme::foreground())
                        .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                })
                .when(!active, |el| {
                    el.text_color(theme::muted())
                        .font_weight(gpui_kit::FontWeight::MEDIUM)
                })
                .child(label)
                .on_click(cx.listener(move |this, _, _, cx| {
                    if !active {
                        this.shell_scroll
                            .set_offset(gpui_kit::point(px(0.), px(0.)));
                        this.open_select = None;
                    }
                    this.settings_section = target;
                    this.screen = Screen::Settings;
                    this.remap = None;
                    cx.notify();
                }))
                .interactive(SharedString::from(format!("{id}-feel")), move |el, p| {
                    if active {
                        el
                    } else {
                        el.text_color(crate::ui::interact::mix(
                            theme::muted(),
                            theme::foreground(),
                            p.hover,
                        ))
                    }
                })
        };
        // Group headings outrank the 13px items they head: larger, bolder
        // and in full ink, so the sidebar reads as headings with choices.
        let group = |text: &'static str| {
            div()
                .text_size(px(15.))
                .font_weight(gpui_kit::FontWeight::BOLD)
                .text_color(theme::foreground())
                .px(px(12.))
                .pt(px(20.))
                .pb(px(6.))
                .child(text)
        };
        div()
            .flex_none()
            .flex()
            .gap(px(2.))
            .when(!compact, |el| el.w(px(184.)).flex_col())
            .when(compact, |el| el.flex_wrap())
            .when(!compact, |el| el.child(group("Settings").pt(px(0.))))
            .child(item(
                "settings-overview",
                "Overview",
                SettingsSection::Overview,
                cx,
            ))
            .child(item(
                "settings-playback",
                "Playback",
                SettingsSection::Playback,
                cx,
            ))
            .child(item(
                "settings-sync",
                "Pebbly sync",
                SettingsSection::Sync,
                cx,
            ))
            .when(!compact, |el| el.child(group("Library")))
            .child(item(
                "settings-libraries",
                "Libraries",
                SettingsSection::Libraries,
                cx,
            ))
            .child(item(
                "settings-matches",
                "Fix matches",
                SettingsSection::FixMatches,
                cx,
            ))
            .child(item(
                "settings-metadata",
                "Metadata & markers",
                SettingsSection::Metadata,
                cx,
            ))
            .when(!compact, |el| el.child(group("Server")))
            .when(self.server_enabled(), |el| {
                el.child(item(
                    "settings-server",
                    "Flux Server",
                    SettingsSection::Server,
                    cx,
                ))
            })
            .child(item(
                "settings-maintenance",
                "Maintenance",
                SettingsSection::Maintenance,
                cx,
            ))
            .into_any_element()
    }
}

//! The Overview section: Flux app updates (including auto-update), library
//! and server counts, and shortcuts to finish setup.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::Duration;

use gpui_kit::{div, prelude::*, px, relative, AnyElement, Context, Hsla};
use parking_lot::Mutex;

use crate::app::PlayerView;
use crate::theme;
use crate::ui::button::Button;
use crate::ui::icon::{icon, Icon};
use crate::ui::surface::{self, caption, card, card_header, Tone, PAD, STACK};

use super::SettingsSection;

impl PlayerView {
    pub(crate) fn install_update(&mut self, download: String, cx: &mut Context<Self>) {
        if matches!(
            self.update_status,
            crate::updates::UpdateStatus::Downloading { .. }
                | crate::updates::UpdateStatus::Installing
        ) {
            return;
        }
        self.update_status = crate::updates::UpdateStatus::Downloading { percent: None };
        self.update_message = None;
        cx.notify();
        let done = Arc::new(AtomicBool::new(false));
        let done_bg = done.clone();
        let progress = Arc::new(Mutex::new(crate::updates::UpdateProgress::Downloading {
            downloaded: 0,
            total: None,
        }));
        let progress_bg = progress.clone();
        let work = cx.background_spawn(async move {
            let result = crate::updates::install_with_progress(&download, |next| {
                *progress_bg.lock() = next;
            });
            done_bg.store(true, Ordering::Release);
            result
        });
        cx.spawn(async move |view, cx| {
            while !done.load(Ordering::Acquire) {
                let next_status = match *progress.lock() {
                    crate::updates::UpdateProgress::Downloading { downloaded, total } => {
                        crate::updates::UpdateStatus::Downloading {
                            percent: crate::updates::UpdateProgress::download_percent(
                                downloaded, total,
                            ),
                        }
                    }
                    crate::updates::UpdateProgress::Installing => {
                        crate::updates::UpdateStatus::Installing
                    }
                };
                if view
                    .update(cx, |this, cx| {
                        if this.update_status != next_status {
                            this.update_status = next_status;
                            cx.notify();
                        }
                    })
                    .is_err()
                {
                    return;
                }
                cx.background_executor()
                    .timer(Duration::from_millis(80))
                    .await;
            }
            let result = work.await;
            view.update(cx, |this, cx| match result {
                Ok(_) => {
                    this.update_status = crate::updates::UpdateStatus::Idle;
                    cx.quit();
                }
                Err(error) => {
                    this.update_status = crate::updates::UpdateStatus::Failed;
                    this.update_message = Some(error.to_string());
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    #[cfg_attr(test, allow(dead_code))]
    pub(crate) fn start_auto_update(&mut self, cx: &mut Context<Self>) {
        self.update_status = crate::updates::UpdateStatus::Checking;
        self.update_message = None;
        cx.notify();
        let work = cx.background_spawn(async { crate::updates::check() });
        cx.spawn(async move |view, cx| {
            let result = work.await;
            view.update(cx, |this, cx| match result {
                Ok(crate::updates::UpdateStatus::Available { download, .. }) => {
                    this.install_update(download, cx);
                }
                Ok(status) => {
                    this.update_status = status;
                    cx.notify();
                }
                Err(error) => {
                    this.update_status = crate::updates::UpdateStatus::Failed;
                    this.update_message = Some(error.to_string());
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    pub(super) fn render_overview(&self, cx: &mut Context<Self>) -> AnyElement {
        use crate::updates::UpdateStatus;
        // One status and one action per state: the version badge always,
        // then either a result (up to date / available / failed) or a single
        // busy button while checking or installing.
        let checking = matches!(self.update_status, UpdateStatus::Checking);
        let downloading = match self.update_status {
            UpdateStatus::Downloading { percent } => Some(percent),
            _ => None,
        };
        let installing = matches!(self.update_status, UpdateStatus::Installing);
        let status = match &self.update_status {
            UpdateStatus::Idle
            | UpdateStatus::Checking
            | UpdateStatus::Downloading { .. }
            | UpdateStatus::Installing => None,
            UpdateStatus::Current => Some(("Up to date".to_string(), Tone::Success)),
            UpdateStatus::Available { version, .. } => {
                Some((format!("Flux {version} available"), Tone::Accent))
            }
            UpdateStatus::Failed => Some((
                self.update_message
                    .clone()
                    .unwrap_or_else(|| "Couldn’t update".into()),
                Tone::Danger,
            )),
        };
        let download = match &self.update_status {
            UpdateStatus::Available { download, .. } => Some(download.clone()),
            _ => None,
        };
        let notes = match &self.update_status {
            UpdateStatus::Available { notes, .. } => {
                let summary = crate::updates::notes_summary(notes);
                (!summary.is_empty()).then_some(summary)
            }
            _ => None,
        };
        let progress_fraction = if installing {
            Some(1.0)
        } else {
            downloading.flatten().map(|pct| f32::from(pct) / 100.0)
        };
        let action: AnyElement = if let Some(percent) = downloading {
            let label = match percent {
                Some(pct) => format!("Downloading… {pct}%"),
                None => "Downloading…".to_string(),
            };
            Button::new("update-downloading", label)
                .primary()
                .build()
                .loading(true)
                .into_any_element()
        } else if installing {
            Button::new("update-installing", "Installing…")
                .primary()
                .build()
                .loading(true)
                .into_any_element()
        } else if let Some(url) = download {
            Button::new("install-update", "Update now")
                .primary()
                .build()
                .on_click(cx.listener(move |this, _, _, cx| this.install_update(url.clone(), cx)))
                .into_any_element()
        } else {
            let label = match self.update_status {
                UpdateStatus::Checking => "Checking…",
                UpdateStatus::Failed => "Try again",
                _ => "Check for updates",
            };
            Button::new("check-update", label)
                .build()
                .loading(checking)
                .on_click(cx.listener(|this, _, _, cx| {
                    if matches!(this.update_status, UpdateStatus::Checking) {
                        return;
                    }
                    this.update_status = UpdateStatus::Checking;
                    this.update_message = None;
                    cx.notify();
                    let check = cx.background_spawn(async {
                        crate::updates::check().unwrap_or(UpdateStatus::Failed)
                    });
                    cx.spawn(async move |this, cx| {
                        let status = check.await;
                        this.update(cx, |this, cx| {
                            this.update_status = status;
                            cx.notify();
                        })
                        .ok();
                    })
                    .detach();
                }))
                .into_any_element()
        };
        let actions = div()
            .flex()
            .items_center()
            .gap(px(8.))
            .when_some(status, |el, (text, tone)| {
                el.child(surface::status(text, tone))
            })
            .child(action);
        let updates = card()
            .child(card_header(
                Some(Icon::FluxLogo),
                "Flux app updates",
                None,
                Some(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(8.))
                        .child(surface::status(
                            format!("v{}", crate::updates::version()),
                            Tone::Neutral,
                        ))
                        .child(actions)
                        .into_any_element(),
                ),
            ))
            .when_some(progress_fraction, |el, fraction| {
                el.child(
                    div()
                        .w_full()
                        .h(px(3.))
                        .bg(theme::surface_secondary())
                        .child(div().h_full().w(relative(fraction)).bg(theme::accent())),
                )
            })
            .when_some(notes, |el, notes| {
                el.child(
                    div()
                        .id("update-notes")
                        .max_h(px(132.))
                        .overflow_y_scroll()
                        .px(px(PAD))
                        .py(px(12.))
                        .flex()
                        .flex_col()
                        .gap(px(3.))
                        .child(
                            div()
                                .text_size(px(11.))
                                .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                                .text_color(theme::muted())
                                .child("What's new"),
                        )
                        .child(caption(notes)),
                )
            });

        let connected = crate::metadata::token(&self.catalog).is_some();
        let scanning = self.catalog.status.lock().running;
        let library_count = self.libraries.len();
        let unavailable = self
            .libraries
            .iter()
            .flat_map(|library| library.roots.iter())
            .filter(|root| !root.available)
            .count();
        // Four equal soft cells, each one line: icon, label, then the value
        // right beside it.
        let tile = |value: String, label: &'static str, name: Icon, tone: Option<Hsla>| {
            div()
                .flex_1()
                .min_w(px(150.))
                .h(px(52.))
                .px(px(PAD))
                .flex()
                .items_center()
                .gap(px(8.))
                .rounded(px(theme::RADIUS_LG))
                .bg(theme::surface_secondary())
                .child(icon(name, 15., theme::muted()))
                .child(
                    div()
                        .text_size(px(13.))
                        .font_weight(gpui_kit::FontWeight::MEDIUM)
                        .text_color(theme::muted())
                        .child(label),
                )
                .child(
                    div()
                        .text_size(px(15.))
                        .font_weight(gpui_kit::FontWeight::BOLD)
                        .text_color(tone.unwrap_or_else(theme::foreground))
                        .child(value),
                )
        };
        let tiles = div()
            .flex()
            .flex_wrap()
            .gap(px(8.))
            .px(px(PAD))
            .pb(px(PAD))
            .child(tile(
                self.movies().len().to_string(),
                "Movies",
                Icon::Film,
                None,
            ))
            .child(tile(
                self.shows().len().to_string(),
                "TV shows",
                Icon::Tv,
                None,
            ))
            .child(tile(
                library_count.to_string(),
                "Libraries",
                Icon::Library,
                None,
            ))
            .child(tile(
                if connected { "On".into() } else { "Off".into() },
                "TMDB metadata",
                Icon::WandSparkles,
                Some(if connected {
                    theme::success()
                } else {
                    theme::muted()
                }),
            ));
        let (status_text, status_tone) = if scanning {
            ("Scanning your folders…".to_string(), Tone::Accent)
        } else if library_count == 0 {
            ("No folders yet".to_string(), Tone::Neutral)
        } else if unavailable > 0 {
            (
                format!(
                    "{unavailable} folder{} offline",
                    if unavailable == 1 { "" } else { "s" }
                ),
                Tone::Warning,
            )
        } else {
            ("Ready".to_string(), Tone::Success)
        };
        let actions = div()
            .flex()
            .items_center()
            .gap(px(8.))
            .child(surface::status(status_text, status_tone))
            .child(
                {
                    let b = Button::new(
                        "overview-libraries",
                        if library_count == 0 {
                            "Add a folder"
                        } else {
                            "Manage libraries"
                        },
                    )
                    .icon(Icon::FolderPlus);
                    if library_count == 0 {
                        b.primary()
                    } else {
                        b
                    }
                }
                .build()
                .on_click(cx.listener(|this, _, window, cx| {
                    this.settings_section = SettingsSection::Libraries;
                    if this.libraries.is_empty() {
                        this.add_library_open = true;
                        this.library_error = None;
                        window.focus(&this.focus_handle(), cx);
                    }
                    cx.notify();
                })),
            );
        let mut summary = card()
            .child(card_header(
                Some(Icon::Monitor),
                "This Mac",
                None,
                Some(actions.into_any_element()),
            ))
            .child(tiles);
        if !connected {
            summary = summary.child(
                div()
                    .px(px(PAD))
                    .py(px(12.))
                    .flex()
                    .items_center()
                    .gap(px(12.))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .text_size(px(13.))
                            .font_weight(gpui_kit::FontWeight::MEDIUM)
                            .text_color(theme::foreground())
                            .child("TMDB metadata is off"),
                    )
                    .child(
                        Button::new("overview-metadata", "Set up metadata")
                            .build()
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.settings_section = SettingsSection::Metadata;
                                cx.notify();
                            })),
                    ),
            );
        }
        div()
            .flex()
            .flex_col()
            .gap(px(STACK))
            .child(updates)
            .child(summary)
            .child(self.render_server_switch(true, cx))
            .into_any_element()
    }
}

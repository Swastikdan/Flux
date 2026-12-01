//! The Sync section. The sync engine itself lives in `crate::sync`.

use gpui_kit::{div, prelude::*, px, AnyElement, Context};

use crate::app::PlayerView;
use crate::theme;
use crate::ui::icon::Icon;
use crate::ui::button::Button;
use crate::ui::surface::{badge, body, caption, Tone};

use super::SELECT_W;

impl PlayerView {
    /// Flux Sync: the default server (the hosted service, or the connected
    /// Flux Server) or a custom one, a browser sign-in that shows the code
    /// and the link to copy, then status and controls. See `sync.rs`.
    pub(super) fn render_sync_settings(&self, cx: &mut Context<Self>) -> AnyElement {
        use crate::sync::Phase;
        let status = self.sync.status();
        let error = status.error.clone().map(|e| div().text_size(px(12.)).text_color(theme::danger()).child(e).into_any_element());
        let copy = |id: &'static str, label: &'static str, text: String| {
            Button::new(id, label).small().build().on_click(cx.listener(move |_, _, _, cx| {
                cx.write_to_clipboard(gpui_kit::ClipboardItem::new_string(text.clone()));
            }))
        };
        let hosted = crate::sync::hosted_url();
        let default_label = match (&self.sync_default, &hosted) {
            (Some(default), Some(hosted)) if default == hosted => "Flux Sync",
            (Some(_), _) => "This Flux Server",
            _ => "Default",
        };
        let mut items: Vec<AnyElement> = Vec::new();
        match status.phase {
            Phase::Off => {
                let custom = self.sync_custom || self.sync_default.is_none();
                let choice = div()
                    .flex()
                    .gap(px(8.))
                    .when_some(self.sync_default.clone(), |el, _| {
                        el.child(Button::new("sync-server-default", default_label).icon(Icon::Server).selected(!custom).build().on_click(
                            cx.listener(|this, _, _, cx| {
                                this.sync_custom = false;
                                cx.notify();
                            }),
                        ))
                    })
                    .child(Button::new("sync-server-custom", "Custom server").icon(Icon::Cog).selected(custom).build().on_click(cx.listener(
                        |this, _, _, cx| {
                            this.sync_custom = true;
                            cx.notify();
                        },
                    )));
                items.push(Self::setting_row("Sync server", choice));
                if custom {
                    let field = match &self.sync_url_input {
                        Some(input) => gpui_kit::component::input::Input::new(input).aria_label("Sync server address").w(px(SELECT_W + 80.)).into_any_element(),
                        None => div().into_any_element(),
                    };
                    items.push(Self::setting_row("Address", field));
                } else if let Some(default) = &self.sync_default {
                    items.push(Self::setting_row("Address", caption(default.trim_start_matches("https://").to_string())));
                }
                let ready = !custom || !self.sync_url.trim().is_empty();
                let sign_in = Button::new("sync-sign-in", "Sign in").primary().build().on_click(cx.listener(|this, _, _, cx| {
                    let target = if this.sync_custom || this.sync_default.is_none() {
                        this.sync_url.clone()
                    } else {
                        this.sync_default.clone().unwrap_or_default()
                    };
                    this.sync.link(&target);
                    cx.notify();
                }));
                items.push(Self::setting_row(
                    "Account",
                    div().flex().items_center().gap(px(10.)).when(ready, |el| el.child(sign_in)).when(!ready, |el| el.child(caption("Enter the server address first"))),
                ));
                items.push(
                    caption("You get a short code and a link to approve it in any browser. Change the server here at any time; to run your own, see the Flux Sync self-hosting guide.")
                        .into_any_element(),
                );
            }
            Phase::Linking => match status.link.clone() {
                None => items.push(Self::setting_row("Sign-in", caption("Connecting…"))),
                Some(link) => {
                    let page = link.url.clone();
                    items.push(Self::setting_row(
                        "1 · Open on any device",
                        div()
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .child(body(link.page.clone()))
                            .child(copy("sync-copy-link", "Copy link", link.url.clone()))
                            .child(Button::new("sync-open", "Open").small().primary().build().on_click(cx.listener(move |_, _, _, cx| cx.open_url(&page)))),
                    ));
                    items.push(Self::setting_row(
                        "2 · Sign in, then enter",
                        div()
                            .flex()
                            .items_center()
                            .gap(px(10.))
                            .child(
                                div()
                                    .text_size(px(24.))
                                    .font_weight(gpui_kit::FontWeight::BOLD)
                                    .font_family("Menlo")
                                    .text_color(theme::foreground())
                                    .child(link.code.clone()),
                            )
                            .child(copy("sync-copy-code", "Copy code", link.code.clone())),
                    ));
                    let minutes = ((link.expires_at - crate::sync::now_ms()) / 60_000).max(1);
                    items.push(Self::setting_row(
                        "Waiting for approval",
                        div()
                            .flex()
                            .items_center()
                            .gap(px(10.))
                            .child(caption(format!("Code expires in about {minutes} min")))
                            .child(Button::new("sync-cancel", "Cancel").small().build().on_click(cx.listener(|this, _, _, cx| {
                                this.sync.cancel_link();
                                cx.notify();
                            }))),
                    ));
                }
            },
            phase => {
                let (label, tone) = match phase {
                    Phase::Syncing => ("Syncing…", Tone::Neutral),
                    Phase::Offline => ("Offline", Tone::Warning),
                    Phase::Error => ("Will retry", Tone::Warning),
                    Phase::SignedOut => ("Signed out", Tone::Danger),
                    _ => ("Up to date", Tone::Success),
                };
                items.push(Self::setting_row("Status", badge(label, tone)));
                if let Some(url) = status.url.clone() {
                    let name = if self.sync_default.as_deref() == Some(url.as_str()) { default_label.to_string() } else { "Custom server".to_string() };
                    items.push(Self::setting_row(
                        "Server",
                        div()
                            .flex()
                            .items_center()
                            .gap(px(10.))
                            .child(body(format!("{name} · {}", url.trim_start_matches("https://"))))
                            .child(Button::new("sync-change-server", "Change").small().build().on_click(cx.listener(|this, _, _, cx| {
                                // Signs this Mac out of the current server; local data stays.
                                this.sync.sign_out();
                                this.sync_custom = true;
                                cx.notify();
                            }))),
                    ));
                }
                items.push(Self::setting_row("Last synced", body(match status.last_sync_at {
                    Some(at) => crate::sync::since(at),
                    None => "Never".into(),
                })));
                if status.pending > 0 {
                    items.push(Self::setting_row("Waiting to sync", body(format!("{} change{}", status.pending, if status.pending == 1 { "" } else { "s" }))));
                }
                let signed_out = phase == Phase::SignedOut;
                let again = status.url.clone().unwrap_or_default();
                let buttons = div()
                    .flex()
                    .gap(px(8.))
                    .when(signed_out, |el| {
                        el.child(Button::new("sync-sign-in-again", "Sign in again").primary().build().on_click(cx.listener(move |this, _, _, cx| {
                            this.sync.link(&again);
                            cx.notify();
                        })))
                    })
                    .when(!signed_out, |el| {
                        el.child(Button::new("sync-now", "Sync now").icon(Icon::Refresh).build().on_click(cx.listener(|this, _, _, cx| {
                            this.sync.sync_now();
                            cx.notify();
                        })))
                    })
                    .child(Button::new("sync-sign-out", "Sign out").build().on_click(cx.listener(|this, _, _, cx| {
                        this.sync.sign_out();
                        cx.notify();
                    })));
                items.push(Self::setting_row("Controls", buttons.into_any_element()));
            }
        }
        if let Some(error) = error {
            items.push(error);
        }
        self.settings_card(Icon::Refresh, "Watch progress, lists and ratings", items).into_any_element()
    }
}

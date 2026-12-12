//! The Pebbly sync section. The sync engine itself lives in `crate::pebbly`.

use gpui_kit::{div, prelude::*, px, AnyElement, Context};

use crate::app::PlayerView;
use crate::theme;
use crate::ui::button::Button;
use crate::ui::icon::Icon;
use crate::ui::surface::{badge, body, caption, Tone};

impl PlayerView {
    /// Pebbly sync: links with a short device code on pebbly.swastik.workers.dev
    /// and keeps watchlist, watch statuses, and collections in sync.
    pub(super) fn render_sync_settings(&self, cx: &mut Context<Self>) -> AnyElement {
        use crate::pebbly::Phase;
        let status = self.pebbly.status();
        let error = status.error.clone().map(|e| {
            div()
                .text_size(px(12.))
                .text_color(theme::danger())
                .child(e)
                .into_any_element()
        });
        let copy = |id: &'static str, label: &'static str, text: String| {
            Button::new(id, label)
                .small()
                .build()
                .on_click(cx.listener(move |_, _, _, cx| {
                    cx.write_to_clipboard(gpui_kit::ClipboardItem::new_string(text.clone()));
                }))
        };
        let mut items: Vec<AnyElement> = Vec::new();
        match status.phase {
            Phase::Off => {
                let sign_in = Button::new("pebbly-connect", "Continue on Pebbly")
                    .primary()
                    .build()
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.pebbly.start_link(None);
                        cx.notify();
                    }));
                items.push(Self::setting_row("Account", sign_in));
                items.push(
                    caption("Sync your watchlist, watch statuses, and collections with Pebbly (pebbly.swastik.workers.dev).")
                        .into_any_element(),
                );
            }
            Phase::Linking => match status.link.clone() {
                None => items.push(Self::setting_row(
                    "Pebbly link",
                    caption("Requesting code…"),
                )),
                Some(link) => {
                    let page = link.verification_url.clone();
                    items.push(Self::setting_row(
                        "1 · Open Pebbly",
                        div()
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .child(body(link.url.trim_start_matches("https://").to_string()))
                            .child(copy(
                                "pebbly-copy-link",
                                "Copy link",
                                link.verification_url.clone(),
                            ))
                            .child(
                                Button::new("pebbly-open", "Open")
                                    .small()
                                    .primary()
                                    .build()
                                    .on_click(cx.listener(move |_, _, _, cx| cx.open_url(&page))),
                            ),
                    ));
                    items.push(Self::setting_row(
                        "2 · Enter code",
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
                                    .child(link.user_code.clone()),
                            )
                            .child(copy(
                                "pebbly-copy-code",
                                "Copy code",
                                link.user_code.clone(),
                            )),
                    ));
                    let minutes = ((link.expires_at - crate::pebbly::now_ms()) / 60_000).max(1);
                    items.push(Self::setting_row(
                        "Waiting for approval",
                        div()
                            .flex()
                            .items_center()
                            .gap(px(10.))
                            .child(caption(format!("Code expires in about {minutes} min")))
                            .child(
                                Button::new("pebbly-cancel", "Cancel")
                                    .small()
                                    .build()
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        this.pebbly.cancel_link();
                                        cx.notify();
                                    })),
                            ),
                    ));
                }
            },
            phase => {
                let (label, tone) = match phase {
                    Phase::Syncing => ("Syncing…", Tone::Neutral),
                    Phase::Error => ("Will retry", Tone::Warning),
                    Phase::SignedOut => ("Signed out", Tone::Danger),
                    _ => ("Connected", Tone::Success),
                };
                items.push(Self::setting_row("Status", badge(label, tone)));
                if let Some(url) = status.url.clone() {
                    items.push(Self::setting_row(
                        "Server",
                        body(url.trim_start_matches("https://").to_string()),
                    ));
                }
                items.push(Self::setting_row(
                    "Last synced",
                    body(match status.last_sync_at {
                        Some(at) => crate::pebbly::since(at),
                        None => "Never".into(),
                    }),
                ));
                let signed_out = phase == Phase::SignedOut;
                let buttons = div()
                    .flex()
                    .gap(px(8.))
                    .when(signed_out, |el| {
                        el.child(
                            Button::new("pebbly-reconnect", "Link again")
                                .primary()
                                .build()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.pebbly.start_link(None);
                                    cx.notify();
                                })),
                        )
                    })
                    .when(!signed_out, |el| {
                        el.child(
                            Button::new("pebbly-sync-now", "Sync now")
                                .icon(Icon::Refresh)
                                .build()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.pebbly.sync_now();
                                    cx.notify();
                                })),
                        )
                    })
                    .child(
                        Button::new("pebbly-disconnect", "Disconnect")
                            .build()
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.pebbly.disconnect();
                                cx.notify();
                            })),
                    );
                items.push(Self::setting_row("Controls", buttons.into_any_element()));
            }
        }
        if let Some(error) = error {
            items.push(error);
        }
        self.settings_card(
            Icon::Refresh,
            "Watchlist, watch statuses and collections",
            items,
        )
        .into_any_element()
    }
}

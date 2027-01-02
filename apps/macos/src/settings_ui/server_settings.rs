//! The Flux Server section: the on/off switch, LAN discovery, the sign-in
//! form and connection details, and trusting a server's LAN certificate.

use gpui_kit::{div, prelude::*, px, AnyElement, Context};

use crate::app::PlayerView;
use crate::theme;
use crate::ui::button::Button;
use crate::ui::icon::Icon;
use crate::ui::surface::{self, badge, body, caption, card, card_header, Tone, PAD, STACK};

use super::{SettingsSection, SELECT_W};

impl PlayerView {
    /// Whether Flux Server is turned on: the switch is on, or a server is
    /// already connected (a saved session from before the switch existed).
    pub(crate) fn server_enabled(&self) -> bool {
        self.server.client.is_some()
            || self.catalog.setting("server_enabled").as_deref() == Some("on")
    }

    fn set_server_enabled(&mut self, on: bool, cx: &mut Context<Self>) {
        self.catalog
            .set_setting("server_enabled", if on { "on" } else { "off" });
        if !on {
            if self.server.client.is_some() {
                self.server_disconnect(cx);
            }
            if self.settings_section == SettingsSection::Server {
                self.settings_section = SettingsSection::Overview;
            }
        }
        cx.notify();
    }

    /// The Flux Server card: a switch that adds the server to Settings. On
    /// the overview, a server that is switched on but not connected asks to
    /// be connected.
    pub(super) fn render_server_switch(
        &self,
        overview: bool,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let enabled = self.server_enabled();
        let connected = self.server.client.is_some();
        let switch = gpui_kit::component::switch::Switch::new("server-enabled")
            .cursor_pointer()
            .checked(enabled)
            .accessibility_label("Use a Flux Server")
            .on_change(cx.listener(|this, on: &bool, _, cx| this.set_server_enabled(*on, cx)));
        let status = match (enabled, connected) {
            (_, true) => Some(surface::status("Connected", Tone::Success)),
            (true, false) => Some(surface::status("Not connected", Tone::Neutral)),
            (false, _) => None,
        };
        let trailing = div()
            .flex()
            .items_center()
            .gap(px(10.))
            .children(status)
            .child(switch);
        let mut card = card().child(card_header(
            Some(Icon::Server),
            "Flux Server",
            None,
            Some(trailing.into_any_element()),
        ));
        if overview && enabled {
            let (text, label, primary) = if connected {
                ("Server settings", "Manage server", false)
            } else {
                ("No server connected yet", "Connect a server", true)
            };
            let button = Button::new("overview-server", label).icon(if connected {
                Icon::Server
            } else {
                Icon::Plus
            });
            let button = if primary { button.primary() } else { button };
            card = card.child(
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
                            .child(text),
                    )
                    .child(button.build().on_click(cx.listener(|this, _, _, cx| {
                        this.settings_section = SettingsSection::Server;
                        this.shell_scroll
                            .set_offset(gpui_kit::point(px(0.), px(0.)));
                        cx.notify();
                    }))),
            );
        }
        card.into_any_element()
    }

    /// Looks for Flux Servers advertising on the local network (Bonjour).
    pub(super) fn server_scan(&mut self, cx: &mut Context<Self>) {
        if self.server.scanning {
            return;
        }
        self.server.scanning = true;
        self.server.scanned = true;
        cx.notify();
        let work = cx.background_spawn(async move {
            crate::discovery::scan(std::time::Duration::from_secs(3))
        });
        cx.spawn(async move |view, cx| {
            let found = work.await;
            view.update(cx, |this, cx| {
                this.server.scanning = false;
                this.server.discovered = found;
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// The servers found on this network, as buttons that fill in the address.
    fn render_discovered(&self, cx: &mut Context<Self>) -> AnyElement {
        let refresh = Button::icon_only("server-scan", Icon::Refresh)
            .build()
            .on_click(cx.listener(|this, _, _, cx| this.server_scan(cx)));
        let mut row = div()
            .flex()
            .flex_wrap()
            .items_center()
            .justify_end()
            .gap(px(8.));
        if self.server.discovered.is_empty() {
            row = row.child(caption(if self.server.scanning {
                "Searching…"
            } else {
                "None found"
            }));
        }
        for (index, server) in self.server.discovered.iter().enumerate() {
            let address = server.address.clone();
            let selected = self.server.address.trim() == address;
            let button = Button::new(format!("server-found-{index}"), server.name.clone())
                .icon(Icon::Server);
            let button = if selected { button.primary() } else { button };
            row = row.child(
                button
                    .build()
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.server.address = address.clone();
                        if let Some(inputs) = &this.server.inputs {
                            inputs
                                .address
                                .update(cx, |input, cx| input.set_value(&address, window, cx));
                        }
                        cx.notify();
                    })),
            );
        }
        row.child(refresh).into_any_element()
    }

    pub(super) fn render_server_settings(&self, cx: &mut Context<Self>) -> AnyElement {
        if !self.server_enabled() {
            return card()
                .child(
                    crate::ui::empty::EmptyState::new(Icon::Server, "Flux Server is off")
                        .body("Turn it on to connect this Mac to a Flux Server and watch its titles here.")
                        .action(Button::new("server-turn-on", "Turn on Flux Server").primary().build().on_click(cx.listener(|this, _, _, cx| this.set_server_enabled(true, cx))))
                        .section(),
                )
                .into_any_element();
        }
        let page = self.render_server_details(cx);
        div()
            .flex()
            .flex_col()
            .gap(px(STACK))
            .child(self.render_server_switch(false, cx))
            .child(page)
            .into_any_element()
    }

    fn render_server_details(&self, cx: &mut Context<Self>) -> AnyElement {
        let connected = self.server.client.is_some();
        let inputs = self.server.inputs.as_ref();
        let field = |entity: Option<&gpui_kit::Entity<gpui_kit::component::input::InputState>>,
                     secret: bool| {
            match entity {
                // Rows keep their control at its own width, so a field needs
                // a fixed one (flex_1 inside a flex_none slot collapses to 0).
                Some(input) => gpui_kit::component::input::Input::new(input)
                    .when(secret, |input| input.mask_toggle())
                    .aria_label("Server field")
                    .w(px(SELECT_W + 80.))
                    .into_any_element(),
                None => div().into_any_element(),
            }
        };
        if connected {
            let address = self.server.address.clone();
            let username = self
                .server
                .client
                .as_ref()
                .map(|client| client.session.user.username.clone())
                .unwrap_or_default();
            let count = self.server_items.len();
            let buttons = div()
                .flex()
                .gap(px(8.))
                .child(
                    Button::new(
                        "server-refresh",
                        if self.server.busy {
                            "Refreshing…"
                        } else {
                            "Refresh"
                        },
                    )
                    .icon(Icon::Refresh)
                    .build()
                    .on_click(cx.listener(|this, _, _, cx| this.server_refresh_catalog(cx))),
                )
                .child(
                    Button::new("server-disconnect", "Disconnect")
                        .build()
                        .on_click(cx.listener(|this, _, _, cx| this.server_disconnect(cx))),
                );
            let status = if self.server.online {
                badge("Connected", Tone::Success)
            } else if self.server.busy {
                badge("Checking…", Tone::Neutral)
            } else {
                badge("Not reachable", Tone::Danger)
            };
            return div()
                .flex()
                .flex_col()
                .gap(px(STACK))
                .child(self.settings_card(
                    Icon::Server,
                    "Connection",
                    vec![
                            Self::setting_row(
                                "Status",
                                div()
                                    .flex()
                                    .items_center()
                                    .gap(px(8.))
                                    .child(status)
                                    .when(self.server.online, |el| {
                                        el.child(badge(
                                            format!("{count} title{}", if count == 1 { "" } else { "s" }),
                                            Tone::Neutral,
                                        ))
                                    }),
                            ),
                            Self::setting_row("Server", body(address)),
                            Self::setting_row("Account", body(username)),
                            Self::setting_row("Actions", buttons.into_any_element()),
                        ],
                ))
                .into_any_element();
        }

        let address = field(inputs.map(|inputs| &inputs.address), false);
        let code = field(inputs.map(|inputs| &inputs.code), false);
        let username = field(inputs.map(|inputs| &inputs.username), false);
        let password = field(inputs.map(|inputs| &inputs.password), true);
        let auth = crate::ui::controls::segmented(
            "server-auth",
            [("Pairing code", None), ("Account", None)],
            self.server.auth_mode as usize,
            {
                let view = cx.entity().downgrade();
                move |index, _, cx| {
                    view.update(cx, |this, cx| {
                        this.server.auth_mode = index as u8;
                        cx.notify();
                    })
                    .ok();
                }
            },
        );
        let secret = if self.server.auth_mode == 0 {
            code
        } else {
            div()
                .flex()
                .flex_col()
                .gap(px(8.))
                .child(username)
                .child(password)
                .into_any_element()
        };
        let connect = Button::new(
            "server-connect",
            if self.server.busy {
                "Connecting…"
            } else {
                "Connect"
            },
        )
        .icon(Icon::Play)
        .primary()
        .build()
        .on_click(cx.listener(|this, _, _, cx| this.server_connect(cx)));
        let error = self.server.error.clone().map(|error| {
            caption(error)
                .text_color(theme::danger())
                .into_any_element()
        });
        div()
            .flex()
            .flex_col()
            .gap(px(STACK))
            .child(
                self.settings_card(
                    Icon::Server,
                    "Connection",
                    vec![
                        Self::setting_row("On this network", self.render_discovered(cx)),
                        Self::setting_row("Server address", address),
                        Self::setting_row("Sign in with", auth.into_any_element()),
                        Self::setting_row(
                            if self.server.auth_mode == 0 {
                                "Pairing code"
                            } else {
                                "Account"
                            },
                            secret,
                        ),
                    ]
                    .into_iter()
                    .chain(self.render_certificate_row(cx))
                    .chain([div()
                        .flex()
                        .items_center()
                        .justify_end()
                        .gap(px(12.))
                        .child(div().flex_1().min_w_0().children(error))
                        .child(connect)
                        .into_any_element()])
                    .collect(),
                ),
            )
            .into_any_element()
    }

    /// Shown when the server presented its own LAN certificate: the user
    /// compares the fingerprint with the one in Flux Server, then trusts it.
    fn render_certificate_row(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let certificate = self.server.pending_certificate.clone()?;
        let fingerprint = certificate.fingerprint.clone();
        let (first, second) = fingerprint.split_at(fingerprint.len().min(48));
        let trust = Button::new("server-trust", "Trust and connect")
            .icon(Icon::Server)
            .primary()
            .build()
            .on_click(cx.listener(move |this, _, _, cx| {
                crate::server_trust::trust(certificate.clone());
                this.server.trusted_certificate = Some(certificate.clone());
                this.server.pending_certificate = None;
                this.server_connect(cx);
            }));
        Some(Self::setting_row(
            "Certificate",
            div()
                .flex()
                .flex_col()
                .items_end()
                .gap(px(8.))
                .child(caption(first.to_string()).font_family("Menlo"))
                .child(caption(second.trim_start_matches(':').to_string()).font_family("Menlo"))
                .child(trust)
                .into_any_element(),
        ))
    }
}

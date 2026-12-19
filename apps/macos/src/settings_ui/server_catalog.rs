//! Connecting to Flux Server and mirroring its catalog: sign-in, catalog
//! refresh, server cards merged into the local display items, episode
//! fetches, sign-out and the source filter.

use gpui_kit::{prelude::*, Context};

use crate::app::PlayerView;
use crate::catalog::TitleKey;
use crate::server_client::{self, ServerClient, ServerSession};
use crate::server_ui::{self};

impl PlayerView {
    pub(super) fn server_connect(&mut self, cx: &mut Context<Self>) {
        if self.server.busy {
            return;
        }
        let address = self.server.address.trim().to_string();
        let code = self.server.code.trim().to_string();
        let username = self.server.username.trim().to_string();
        let password = self.server.password.clone();
        let mode = self.server.auth_mode;
        if address.is_empty() {
            self.server.error = Some("Enter the server address.".into());
            cx.notify();
            return;
        }
        if mode == 0 && code.is_empty() {
            self.server.error = Some("Enter the pairing code.".into());
            cx.notify();
            return;
        }
        if mode == 1 && (username.is_empty() || password.is_empty()) {
            self.server.error = Some("Enter the username and password.".into());
            cx.notify();
            return;
        }
        self.server.busy = true;
        self.server.error = None;
        self.server.pending_certificate = None;
        self.server.status = "Connecting…".into();
        cx.notify();
        let trusted = self.server.trusted_certificate.clone();
        let work = cx.background_spawn(async move {
            let mut session = if mode == 0 {
                server_client::pair(&address, &code)
            } else {
                server_client::login(&address, &username, &password)
            }?;
            session.certificate = trusted.map(|certificate| certificate.pem());
            let client = ServerClient::new(session.clone());
            let (home, cards, episodes) = server_ui::fetch_catalog(&client)?;
            let mut artwork = std::collections::HashMap::new();
            server_ui::download_catalog_art(&client, &cards, &mut artwork);
            Ok::<_, server_client::ServerError>((session, home, cards, episodes, artwork))
        });
        cx.spawn(async move |view, cx| {
            let result = work.await;
            view.update(cx, |this, cx| {
                this.server.busy = false;
                match result {
                    Ok((session, home, cards, episodes, artwork)) => {
                        if let Err(error) = session.save() {
                            this.server.error = Some(error.to_string());
                        }
                        this.server.address = session.address.clone();
                        this.server.client = Some(ServerClient::new(session.clone()));
                        this.server.home = Some(home);
                        this.server.cards = cards;
                        this.server.artwork = artwork;
                        this.server.episodes = episodes;
                        this.server.episodes_loading.clear();
                        this.server.status = format!("Connected to {}", session.address);
                        this.server.online = true;
                        this.server.filter = server_ui::SOURCE_ALL;
                        this.apply_server_cards();
                    }
                    Err(error) => {
                        this.server.status = "Not connected".into();
                        this.server.pending_certificate = error.certificate;
                        this.server.error = Some(error.message);
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    pub(crate) fn server_refresh_catalog(&mut self, cx: &mut Context<Self>) {
        let Some(client) = self.server.client.clone() else {
            return;
        };
        self.server.busy = true;
        self.server.error = None;
        self.server.status = "Refreshing server library…".into();
        cx.notify();
        let work = cx.background_spawn(async move {
            let result = server_ui::fetch_catalog(&client)?;
            let mut artwork = std::collections::HashMap::new();
            server_ui::download_catalog_art(&client, &result.1, &mut artwork);
            Ok::<_, server_client::ServerError>((result.0, result.1, result.2, artwork))
        });
        cx.spawn(async move |view, cx| {
            let result = work.await;
            view.update(cx, |this, cx| {
                this.server.busy = false;
                match result {
                    Ok((home, cards, episodes, artwork)) => {
                        this.server.home = Some(home);
                        this.server.cards = cards;
                        this.server.artwork = artwork;
                        this.server.episodes = episodes;
                        this.server.episodes_loading.clear();
                        this.server.status = "Connected".into();
                        this.server.online = true;
                        this.apply_server_cards();
                    }
                    Err(error) => {
                        this.server.online = false;
                        this.server.status = "Not reachable".into();
                        this.server.error = Some(error.message);
                        if error.unauthorized {
                            if let Err(error) = ServerSession::clear() {
                                this.server.error = Some(error.to_string());
                            }
                            this.server.client = None;
                            this.server.cards.clear();
                            this.server.episodes.clear();
                            this.server_items.clear();
                            this.server.filter = server_ui::SOURCE_LOCAL;
                            this.refresh_display_items();
                            this.server.status = "Signed out".into();
                        }
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn apply_server_cards(&mut self) {
        let server_id = self
            .server
            .client
            .as_ref()
            .map(|client| client.session.server_id.clone())
            .unwrap_or_default();
        let mut items: Vec<crate::catalog::Item> = self
            .server
            .cards
            .iter()
            .map(|card| server_ui::card_to_item(&server_id, card, &self.server.artwork))
            .collect();
        for episodes in self.server.episodes.values() {
            for card in episodes {
                let item = server_ui::card_to_item(&server_id, card, &self.server.artwork);
                if !items.iter().any(|existing| existing.path == item.path) {
                    items.push(item);
                }
            }
        }
        self.server_items = items;
        self.rebuild_server_meta();
        self.pebbly.set_extra_metas(&self.metas);
        self.refresh_display_items();
    }

    pub(crate) fn rebuild_server_meta(&mut self) {
        let server_id = self
            .server
            .client
            .as_ref()
            .map(|client| client.session.server_id.clone())
            .unwrap_or_default();
        let cards = self.server.cards.clone();
        for card in cards {
            if card.is_episode() {
                continue;
            }
            let path = server_ui::card_path(&server_id, &card);
            let key = if card.is_series() {
                TitleKey::Show(card.name.to_lowercase())
            } else {
                TitleKey::Movie(path.clone())
            };
            if self.metas.contains_key(&key) {
                continue;
            }
            let item = self.server_items.iter().find(|item| item.path == path);
            self.metas.insert(
                key,
                crate::catalog::TitleMeta {
                    tmdb_id: card.tmdb_id.unwrap_or(0),
                    kind: if card.is_series() {
                        "tv".into()
                    } else {
                        "movie".into()
                    },
                    name: card.name.clone(),
                    overview: card.overview.clone(),
                    year: card.year,
                    rating: card.rating,
                    runtime: card.runtime,
                    certification: card.certification.clone(),
                    genres: card.genres.clone(),
                    cast: Vec::new(),
                    poster: item.and_then(|item| item.poster.clone()),
                    backdrop: item.and_then(|item| item.backdrop.clone()),
                    logo: None,
                    imdb_id: None,
                    manual: false,
                    matched: true,
                },
            );
        }
    }

    pub(crate) fn fetch_server_episodes(
        &mut self,
        remote: crate::catalog::ServerRef,
        cx: &mut Context<Self>,
    ) {
        if remote.kind != "series"
            || !self
                .server
                .episodes_loading
                .insert(remote.public_id.clone())
        {
            return;
        }
        let Some(client) = self.server.client.clone() else {
            self.server.episodes_loading.remove(&remote.public_id);
            return;
        };
        let id = remote.public_id.clone();
        let work = cx.background_spawn(async move { client.detail(&id) });
        cx.spawn(async move |view, cx| {
            let result = work.await;
            view.update(cx, |this, cx| {
                this.server.episodes_loading.remove(&remote.public_id);
                match result {
                    Ok(detail) => {
                        let server_id = remote.server_id.clone();
                        let episodes = detail.episodes.clone().unwrap_or_default();
                        let items = server_ui::detail_episode_items(
                            &server_id,
                            &detail,
                            &this.server.artwork,
                        );
                        this.server
                            .episodes
                            .insert(remote.public_id.clone(), episodes);
                        for item in items {
                            if let Some(existing) = this
                                .server_items
                                .iter_mut()
                                .find(|existing| existing.path == item.path)
                            {
                                existing.progress = item.progress;
                            } else {
                                this.server_items.push(item);
                            }
                        }
                        this.rebuild_server_meta();
                        this.pebbly.set_extra_metas(&this.metas);
                        this.refresh_display_items();
                    }
                    Err(error) => {
                        this.server.error = Some(error.message);
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    pub(super) fn server_disconnect(&mut self, cx: &mut Context<Self>) {
        if let Err(error) = ServerSession::clear() {
            self.server.error = Some(error.to_string());
            cx.notify();
            return;
        }
        self.server.client = None;
        self.server.home = None;
        self.server.cards.clear();
        self.server.episodes.clear();
        self.server_items.clear();
        self.server.filter = server_ui::SOURCE_LOCAL;
        self.server.online = false;
        self.server.status = "Not connected".into();
        self.server.error = None;
        self.refresh_display_items();
        cx.notify();
    }

    pub(crate) fn server_set_filter(&mut self, filter: u8, cx: &mut Context<Self>) {
        self.server.filter = filter;
        self.refresh_display_items();
        cx.notify();
    }
}

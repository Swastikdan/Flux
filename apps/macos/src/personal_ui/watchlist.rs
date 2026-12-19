//! Pebbly owns matched titles, including titles with no playable file in Flux.
use gpui_kit::{div, prelude::*, px, AnyElement, Context, TestSupportExt as _, Window};

use crate::app::PlayerView;
use crate::catalog::{Mark, TitleKey};
use crate::pebbly::client::{PebblyItem, PebblyMediaType, PebblyPushItem, PebblyStatus};
use crate::ui::menu::MenuRow;

use super::TitleView;

const STATUSES: [(PebblyStatus, &str); 4] = [
    (PebblyStatus::WatchLater, "Watch Later"),
    (PebblyStatus::Watching, "Watching"),
    (PebblyStatus::Done, "Watched"),
    (PebblyStatus::Dropped, "Dropped"),
];
const MOODS: [(&str, &str); 4] = [
    ("loved", "Loved"),
    ("liked", "Liked"),
    ("mixed", "Mixed"),
    ("not-for-me", "Not for me"),
];

fn description(item: &PebblyItem) -> String {
    let status = item.progress_status.unwrap_or(PebblyStatus::WatchLater);
    let label = STATUSES.iter().find(|(s, _)| *s == status).unwrap().1;
    match MOODS
        .iter()
        .find(|(v, _)| Some(*v) == item.reaction.as_deref())
    {
        Some((_, mood)) => format!("{label} · {mood}"),
        None => label.to_owned(),
    }
}

impl PlayerView {
    fn watch_id(&self, key: &TitleKey) -> Option<(PebblyMediaType, i64)> {
        let meta = self.metas.get(key).filter(|m| m.tmdb_id > 0)?;
        Some((PebblyMediaType::from_kind(&meta.kind), meta.tmdb_id))
    }

    pub(crate) fn watch_label(&self, key: &TitleKey) -> Option<String> {
        self.pebbly
            .watchlist()?
            .get(&self.watch_id(key)?)
            .map(description)
    }

    pub(crate) fn is_watchlisted(&self, key: &TitleKey) -> bool {
        if self.pebbly.is_connected() && self.watch_id(key).is_some() {
            self.watch_label(key).is_some()
        } else {
            self.personal.has(key, Mark::Watchlist)
        }
    }

    pub(crate) fn edit_watchlist(&mut self, key: &TitleKey, cx: &mut Context<Self>) {
        if self.pebbly.is_connected() && self.watch_id(key).is_some() {
            self.watch_target = self.pebbly.pebbly_title(key, self.metas.get(key));
        } else {
            self.catalog.toggle_mark(key, Mark::Watchlist);
            self.reload_catalog(cx);
        }
        cx.notify();
    }

    pub(crate) fn render_watch_dialog(
        &self,
        cx: &mut Context<Self>,
    ) -> Option<crate::ui::controls::DialogParts> {
        let title = self.watch_target.as_ref()?;
        let Some(items) = self.pebbly.watchlist() else {
            return Some(crate::ui::controls::dialog(
                "Watchlist",
                div().child("Loading watchlist…"),
                div(),
            ));
        };
        let current = items.get(&(title.media_type, title.tmdb_id));
        let status = current.map(|item| item.progress_status.unwrap_or(PebblyStatus::WatchLater));
        let mood = current.and_then(|item| item.reaction.as_deref());
        let mut body = div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .children(title.title.clone());
        for (value, label) in STATUSES {
            if value == PebblyStatus::Dropped && title.media_type != PebblyMediaType::Tv {
                continue;
            }
            let title = title.clone();
            body = body.child(
                MenuRow::radio(format!("status-{value:?}"), label, status == Some(value))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.pebbly.queue_watchlist(PebblyPushItem {
                            title: title.clone(),
                            in_watchlist: true,
                            progress_status: Some(value),
                            reaction: None,
                        });
                        cx.notify();
                    }))
                    .into_element()
                    .test_support(),
            );
        }
        if status.is_some() {
            let mut reactions = div().flex().flex_wrap().gap(px(6.));
            for (value, label) in MOODS {
                let selected = mood == Some(value);
                let title = title.clone();
                reactions = reactions.child(
                    self.button(format!("mood-{value}"), label, selected)
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.pebbly.queue_watchlist(PebblyPushItem {
                                title: title.clone(),
                                in_watchlist: true,
                                progress_status: status,
                                reaction: Some((!selected).then(|| value.to_string())),
                            });
                            cx.notify();
                        })),
                );
            }
            body = body.child(reactions);
            let title = title.clone();
            body = body.child(
                MenuRow::action("watch-remove", "Remove from Watchlist")
                    .danger(true)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.pebbly.queue_watchlist(PebblyPushItem {
                            title: title.clone(),
                            in_watchlist: false,
                            progress_status: None,
                            reaction: None,
                        });
                        this.watch_target = None;
                        cx.notify();
                    }))
                    .into_element()
                    .test_support(),
            );
        }
        Some(crate::ui::controls::dialog(
            "Watchlist",
            body,
            self.button("watch-done", "Done", true)
                .on_click(cx.listener(|this, _, _, cx| {
                    this.watch_target = None;
                    cx.notify();
                })),
        ))
    }

    fn device_watchlist(&self) -> Vec<TitleKey> {
        let linked = self.pebbly.is_connected();
        self.personal
            .marked(Mark::Watchlist)
            .into_iter()
            .filter(|key| !linked || self.watch_id(key).is_none())
            .collect()
    }

    pub(crate) fn watchlist_count(&self) -> usize {
        self.device_watchlist().len() + self.pebbly.watchlist().map_or(0, |items| items.len())
    }

    pub(crate) fn watchlist_titles(&self) -> Vec<TitleView> {
        let items = self.pebbly.watchlist();
        let device: std::collections::HashSet<_> = self.device_watchlist().into_iter().collect();
        if device.is_empty() && items.as_ref().is_none_or(|list| list.is_empty()) {
            return Vec::new();
        }
        // Group episodes once for the whole page, even for large TV watchlists.
        let mut seen = std::collections::HashSet::new();
        let mut titles = Vec::new();
        let mut include = |key: &TitleKey| {
            if device.contains(key) {
                return Some(None);
            }
            let id = self.watch_id(key)?;
            let item = items.as_ref()?.get(&id)?;
            seen.insert(id).then_some(Some(item))
        };
        for movie in self.items.iter().filter(|movie| !movie.missing) {
            if let Some(item) = include(&TitleKey::Movie(movie.path.clone())) {
                titles.push((TitleView::from_movie(movie), item));
            }
        }
        for show in self.shows() {
            if let Some(item) = include(&TitleKey::Show(show.key.clone())) {
                titles.push((TitleView::from_show(&show), item));
            }
        }
        titles.sort_by_key(|(_, item)| std::cmp::Reverse(item.map(|i| i.updated_at)));
        titles
            .into_iter()
            .map(|(mut view, item)| {
                view.watch_caption = item.map(description);
                view
            })
            .collect()
    }

    pub(crate) fn render_pebbly_watchlist(
        &self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let Some(items) = self.pebbly.watchlist() else {
            return div()
                .child(
                    self.pebbly
                        .status()
                        .error
                        .unwrap_or_else(|| "Loading watchlist…".into()),
                )
                .into_any_element();
        };
        let search = self.text_field(
            "watchlist-search",
            super::Field::Watchlist,
            &self.search_focus,
            &self.watch_query,
            "Search watchlist…",
            window,
            cx,
        );
        let query = self.watch_query.trim().to_lowercase();
        let mut filters = div().flex().flex_wrap().gap(px(6.));
        for (status, label) in STATUSES {
            let active = self.watch_status_filter == Some(status);
            filters = filters.child(
                self.button(format!("filter-{status:?}"), label, active)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.watch_status_filter = (!active).then_some(status);
                        cx.notify();
                    })),
            );
        }
        for (kind, label) in [
            (PebblyMediaType::Movie, "Movies"),
            (PebblyMediaType::Tv, "TV Shows"),
        ] {
            let active = self.watch_type_filter == Some(kind);
            filters = filters.child(
                self.button(format!("filter-{kind:?}"), label, active)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.watch_type_filter = (!active).then_some(kind);
                        cx.notify();
                    })),
            );
        }
        for (mood, label) in MOODS.into_iter().chain([("", "No mood")]) {
            let active = self.watch_mood_filter == Some(mood);
            filters = filters.child(
                self.button(format!("filter-{mood}"), label, active)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.watch_mood_filter = (!active).then_some(mood);
                        cx.notify();
                    })),
            );
        }
        let matches = |item: &PebblyItem| {
            self.watch_type_filter
                .is_none_or(|kind| item.media_type == kind)
                && self
                    .watch_status_filter
                    .is_none_or(|s| s == item.progress_status.unwrap_or(PebblyStatus::WatchLater))
                && self
                    .watch_mood_filter
                    .is_none_or(|m| m == item.reaction.as_deref().unwrap_or_default())
        };
        let mut titles = self.watchlist_titles();
        let local: std::collections::HashSet<_> = titles
            .iter()
            .filter_map(|v| self.watch_id(&v.key))
            .collect();
        titles.retain(|view| {
            let kind = match view.key {
                TitleKey::Movie(_) => PebblyMediaType::Movie,
                TitleKey::Show(_) => PebblyMediaType::Tv,
            };
            self.display_title(&view.key, &view.title)
                .to_lowercase()
                .contains(&query)
                && self
                    .watch_id(&view.key)
                    .and_then(|id| items.get(&id))
                    .map_or(
                        self.watch_status_filter.is_none()
                            && self.watch_mood_filter.unwrap_or_default().is_empty()
                            && self.watch_type_filter.is_none_or(|filter| filter == kind),
                        matches,
                    )
        });
        let mut remote: Vec<_> = items
            .iter()
            .filter(|(id, item)| {
                !local.contains(*id)
                    && matches(item)
                    && item
                        .title
                        .as_deref()
                        .unwrap_or_default()
                        .to_lowercase()
                        .contains(&query)
            })
            .collect();
        remote.sort_by_key(|(_, item)| std::cmp::Reverse(item.updated_at));
        let mut page = div()
            .flex()
            .flex_col()
            .gap(px(12.))
            .child(search)
            .child(filters);
        if let Some(error) = self.pebbly.status().error {
            page = page.child(error);
        }
        if titles.is_empty() && remote.is_empty() {
            page = page.child(
                if !query.is_empty()
                    || self.watch_type_filter.is_some()
                    || self.watch_status_filter.is_some()
                    || self.watch_mood_filter.is_some()
                {
                    "No matching titles"
                } else {
                    "Your watchlist is empty"
                },
            );
        }
        page.child(self.title_grid("list-Watchlist", titles, cx))
            .children(remote.into_iter().map(|((kind, id), item)| {
                let title = item.metadata();
                let media = if *kind == PebblyMediaType::Tv {
                    "TV Show"
                } else {
                    "Movie"
                };
                MenuRow::radio(
                    format!("pebbly-{kind:?}-{id}"),
                    item.title
                        .clone()
                        .unwrap_or_else(|| format!("{media} #{id}")),
                    false,
                )
                .detail(format!("{media} · {}", description(item)))
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.watch_target = Some(title.clone());
                    cx.notify();
                }))
                .into_element()
                .test_support()
            }))
            .into_any_element()
    }
}

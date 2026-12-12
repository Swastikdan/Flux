//! The Fix matches section: every title with how it was matched, filtered
//! by state and search, with a Remap action per row.

use gpui_kit::{div, prelude::*, px, AnyElement, Context, Window};

use crate::app::PlayerView;
use crate::catalog::TitleKey;
use crate::library_ui::Screen;
use crate::personal_ui::Field;
use crate::theme;
use crate::ui::button::Button;
use crate::ui::icon::{icon, Icon};
use crate::ui::surface::{alpha, badge, body, card, Tone, STACK};

use super::{FixMatches, MatchRow, Remap, SettingsSection};

/// Describes the files behind a title for the Fix matches list.
fn origin_label(is_show: bool, paths: &[&std::path::Path]) -> String {
    let name = |path: &std::path::Path| {
        path.file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default()
    };
    if !is_show {
        let Some(path) = paths.first() else {
            return String::new();
        };
        let folder = path.parent().map(name).filter(|f| !f.is_empty());
        return match folder {
            Some(folder) => format!("{folder}/{}", name(path)),
            None => name(path),
        };
    }
    // Episodes usually sit in "Show/Season 1/…"; name the show folder.
    let folder = paths.first().and_then(|path| {
        let parent = path.parent()?;
        let parent_name = name(parent).to_lowercase();
        let season_dir = parent_name.starts_with("season")
            || parent_name.starts_with("series ")
            || parent_name == "specials"
            || parent_name
                .trim_start_matches('s')
                .chars()
                .all(|c| c.is_ascii_digit())
                && !parent_name.is_empty();
        Some(if season_dir {
            parent.parent().map(name).unwrap_or_else(|| name(parent))
        } else {
            name(parent)
        })
    });
    let count = paths.len();
    let episodes = format!("{count} episode file{}", if count == 1 { "" } else { "s" });
    match folder.filter(|f| !f.is_empty()) {
        Some(folder) => format!("{folder}/ · {episodes}"),
        None => episodes,
    }
}

impl PlayerView {
    pub(crate) fn load_fix_matches(&mut self) -> bool {
        if self.screen != Screen::Settings
            || self.settings_section != SettingsSection::FixMatches
            || self.fix_matches.is_some()
        {
            return false;
        }
        let (manual_keys, review_keys) = self.catalog.match_review_keys();
        let connected = self.catalog.tmdb_token().is_some();
        let mut rows: Vec<MatchRow> = Vec::new();
        let mut push = |key: TitleKey,
                        title: String,
                        year: Option<u32>,
                        poster: Option<std::path::PathBuf>,
                        is_show: bool,
                        origin: String| {
            let meta = self.metas.get(&key).filter(|m| m.matched);
            let manual = manual_keys.contains(&key);
            let review = review_keys.contains(&key);
            let (state, detail, source) = match meta {
                Some(meta) => (
                    0,
                    format!(
                        "Matched to “{}”{}",
                        meta.name,
                        meta.year.map(|y| format!(" ({y})")).unwrap_or_default()
                    ),
                    if manual || meta.manual {
                        format!("TMDB {} · Set by you", meta.tmdb_id)
                    } else {
                        format!("TMDB {}", meta.tmdb_id)
                    },
                ),
                None if review => (
                    1,
                    "Several TMDB results fit this title".into(),
                    "Choose the right one with Remap".into(),
                ),
                None => (
                    2,
                    "No TMDB match yet".into(),
                    if connected {
                        "Refresh metadata or remap it by hand".into()
                    } else {
                        "Connect TMDB in Metadata & markers".into()
                    },
                ),
            };
            let poster = meta.and_then(|m| m.poster.clone()).or(poster);
            let year = meta.and_then(|m| m.year).or(year);
            rows.push(MatchRow {
                key,
                title,
                year,
                poster,
                is_show,
                manual,
                state,
                detail,
                source,
                origin,
            });
        };
        for show in self.shows() {
            let view = crate::personal_ui::TitleView::from_show(&show);
            let paths: Vec<&std::path::Path> = show.episodes().map(|e| e.path.as_path()).collect();
            let origin = origin_label(true, &paths);
            push(
                TitleKey::Show(show.key.clone()),
                show.title.clone(),
                view.year,
                view.poster,
                true,
                origin,
            );
        }
        for movie in self.movies() {
            let origin = origin_label(false, &[movie.path.as_path()]);
            push(
                TitleKey::Movie(movie.path.clone()),
                movie.title.clone(),
                movie.year,
                movie.poster.clone(),
                false,
                origin,
            );
        }
        rows.sort_by(|a, b| {
            a.state
                .cmp(&b.state)
                .reverse()
                .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
        });
        let attention = rows.iter().filter(|row| row.state != 0).count();
        self.fix_matches = Some(FixMatches {
            rows,
            attention,
            visible: Vec::new(),
        });
        self.filter_fix_matches();
        true
    }

    pub(crate) fn filter_fix_matches(&mut self) {
        let query = self.fix_query.trim().to_lowercase();
        if let Some(matches) = &mut self.fix_matches {
            matches.visible = matches
                .rows
                .iter()
                .enumerate()
                .filter(|(_, row)| match self.fix_filter {
                    1 => row.state != 0,
                    2 => row.state == 0,
                    _ => true,
                })
                .filter(|(_, row)| {
                    query.is_empty()
                        || row.title.to_lowercase().contains(&query)
                        || row.detail.to_lowercase().contains(&query)
                        || row.origin.to_lowercase().contains(&query)
                })
                .map(|(index, _)| index)
                .collect();
        }
        self.fix_matches_scroll
            .0
            .borrow()
            .base_handle
            .set_offset(gpui_kit::point(px(0.), px(0.)));
    }

    pub(super) fn render_fix_matches(&self, window: &Window, cx: &mut Context<Self>) -> AnyElement {
        let Some(matches) = &self.fix_matches else {
            return body("Loading titles…").into_any_element();
        };
        let total = matches.rows.len();
        let attention = matches.attention;
        let matched = total - attention;
        let filter = self.fix_filter;

        let view = cx.entity().downgrade();
        let tabs = crate::ui::controls::segmented(
            "fix-filter",
            [
                ("All titles", Some(total)),
                ("Needs attention", Some(attention)),
                ("Matched", Some(matched)),
            ],
            filter as usize,
            move |index, _, cx| {
                view.update(cx, |this, cx| {
                    this.fix_filter = index as u8;
                    this.filter_fix_matches();
                    cx.notify();
                })
                .ok();
            },
        );
        let clear: Option<crate::ui::controls::ClearHandler> =
            (!self.fix_query.is_empty()).then(|| {
                let view = cx.entity().downgrade();
                Box::new(move |_: &mut Window, cx: &mut gpui_kit::App| {
                    view.update(cx, |this, cx| {
                        this.fix_query.clear();
                        this.filter_fix_matches();
                        cx.notify();
                    })
                    .ok();
                }) as crate::ui::controls::ClearHandler
            });
        let search = crate::ui::controls::search_compact_clearable(
            self.text_field(
                "fix-search",
                Field::FixSearch,
                &self.fix_focus,
                &self.fix_query,
                "Search titles, files or matches…",
                window,
                cx,
            ),
            "fix-search-clear",
            clear,
        )
        .w(px(280.));
        let toolbar = div()
            .flex()
            .flex_wrap()
            .items_center()
            .justify_between()
            .gap(px(12.))
            .child(tabs)
            .child(search);

        let list = if matches.visible.is_empty() {
            card()
                .child(if total == 0 {
                    crate::ui::empty::EmptyState::new(Icon::Library, "Nothing to match yet")
                        .body("Add a library to see its titles here.")
                        .section()
                } else {
                    crate::ui::empty::EmptyState::new(Icon::Search, "Nothing matches")
                        .body("No titles match this filter. Try another tab or search.")
                        .section()
                })
                .into_any_element()
        } else {
            gpui_kit::uniform_list(
                "fix-matches-list",
                matches.visible.len(),
                cx.processor(|this, range: std::ops::Range<usize>, _, cx| {
                    let Some(matches) = &this.fix_matches else {
                        return Vec::new();
                    };
                    range
                        .filter_map(|index| matches.visible.get(index))
                        .map(|&index| this.render_match_row(&matches.rows[index], cx))
                        .collect::<Vec<_>>()
                }),
            )
            .track_scroll(&self.fix_matches_scroll)
            .flex_1()
            .min_h_0()
            .into_any_element()
        };
        div()
            .flex_1()
            .min_h_0()
            .flex()
            .flex_col()
            .gap(px(STACK))
            .child(toolbar)
            .child(list)
            .into_any_element()
    }

    fn render_match_row(&self, row: &MatchRow, cx: &mut Context<Self>) -> AnyElement {
        let (label, tone) = match row.state {
            0 => ("Matched", Tone::Success),
            1 => ("Needs attention", Tone::Warning),
            _ => ("Not matched", Tone::Neutral),
        };
        let poster = self.poster(row.poster.clone(), &row.title, 40., 60.);
        let key = row.key.clone();
        let (title, year, is_show, manual, origin) = (
            row.title.clone(),
            row.year,
            row.is_show,
            row.manual,
            row.origin.clone(),
        );
        // Fixed line heights keep the card inside its uniform-list slot; GPUI's
        // default (~1.6em) made lines overflow into the gap below.
        let line = |text: String, size: f32, height: f32, color| {
            div()
                .truncate()
                .text_size(px(size))
                .line_height(px(height))
                .text_color(color)
                .child(text)
        };
        let row_card = card()
            .h_full()
            .px(px(14.))
            .py(px(10.))
            .flex()
            .items_center()
            .gap(px(14.))
            .child(div().flex_none().child(poster))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .flex_col()
                    .gap(px(4.))
                    .child(
                        div()
                            .flex()
                            .items_baseline()
                            .gap(px(8.))
                            .min_w_0()
                            .child(
                                line(row.title.clone(), 14., 18., theme::foreground())
                                    .font_weight(gpui_kit::FontWeight::SEMIBOLD),
                            )
                            .when_some(row.year, |el, y| {
                                el.child(
                                    div()
                                        .flex_none()
                                        .text_size(px(13.))
                                        .line_height(px(18.))
                                        .text_color(theme::muted())
                                        .child(y.to_string()),
                                )
                            }),
                    )
                    .child(
                        div()
                            .flex()
                            .gap(px(6.))
                            .min_w_0()
                            .child(line(
                                row.detail.clone(),
                                12.,
                                16.,
                                alpha(theme::foreground(), 0.8),
                            ))
                            .child(
                                div()
                                    .flex_none()
                                    .text_size(px(12.))
                                    .line_height(px(16.))
                                    .text_color(theme::muted())
                                    .child(format!("· {}", row.source)),
                            ),
                    )
                    .when(!row.origin.is_empty(), |el| {
                        el.child(
                            div()
                                .flex()
                                .items_center()
                                .gap(px(6.))
                                .min_w_0()
                                .child(div().flex_none().child(icon(
                                    if row.is_show {
                                        Icon::Folder
                                    } else {
                                        Icon::Film
                                    },
                                    11.,
                                    theme::muted(),
                                )))
                                .child(line(row.origin.clone(), 12., 16., theme::muted())),
                        )
                    }),
            )
            .child(badge(label, tone))
            .child(
                Button::new(format!("remap-{}", key.encode()), "Remap")
                    .build()
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.remap = Some(Remap {
                            key: key.clone(),
                            title: title.clone(),
                            year,
                            is_show,
                            query: title.clone(),
                            origin: origin.clone(),
                            manual,
                            results: Vec::new(),
                            busy: false,
                            search_task: None,
                            message: None,
                        });
                        window.focus(&this.remap_focus, cx);
                        this.remap_search(cx);
                    })),
            );
        div()
            .h(px(92.))
            .pb(px(10.))
            .child(row_card)
            .into_any_element()
    }
}

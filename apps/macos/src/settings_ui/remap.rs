//! The Remap dialog: search TMDB for the right title and apply the choice
//! to a title's files.

use gpui_kit::{div, prelude::*, px, Context, SharedString, Window};

use crate::app::PlayerView;
use crate::catalog::EnrichTarget;
use crate::personal_ui::Field;
use crate::theme;
use crate::ui::surface::{self, body};

use super::RemapResult;

impl PlayerView {
    pub fn remap_search(&mut self, cx: &mut Context<Self>) {
        let Some(remap) = &mut self.remap else { return };
        let query = remap.query.trim().to_string();
        if query.is_empty() || remap.busy {
            return;
        }
        if crate::metadata::token(&self.catalog).is_none() {
            remap.message = Some("Connect TMDB in Metadata & markers to search.".into());
            cx.notify();
            return;
        }
        remap.busy = true;
        remap.results.clear();
        remap.message = None;
        let kind = if remap.is_show { "tv" } else { "movie" };
        let catalog = self.catalog.clone();
        cx.notify();
        let work = cx.background_spawn(async move {
            let tmdb = crate::metadata::Tmdb::new(&catalog);
            tmdb.search(kind, &query, None).map(|results| {
                results
                    .iter()
                    .filter_map(|r| {
                        Some(RemapResult {
                            id: r.get("id")?.as_i64()?,
                            kind: kind.to_string(),
                            name: r
                                .get("title")
                                .or_else(|| r.get("name"))
                                .and_then(|v| v.as_str())
                                .unwrap_or("Untitled")
                                .to_string(),
                            year: r
                                .get("release_date")
                                .or_else(|| r.get("first_air_date"))
                                .and_then(|v| v.as_str())
                                .and_then(|d| d.get(..4))
                                .map(str::to_string),
                            overview: r
                                .get("overview")
                                .and_then(|v| v.as_str())
                                .unwrap_or_default()
                                .to_string(),
                        })
                    })
                    .take(12)
                    .collect::<Vec<_>>()
            })
        });
        remap.search_task = Some(cx.spawn(async move |this, cx| {
            let result = work.await;
            this.update(cx, |this, cx| {
                if let Some(remap) = &mut this.remap {
                    remap.busy = false;
                    match result {
                        Ok(results) => {
                            if results.is_empty() {
                                remap.message =
                                    Some("No TMDB results. Try a different spelling.".into());
                            }
                            remap.results = results;
                        }
                        Err(_) => {
                            remap.message =
                                Some("Couldn’t reach TMDB. Try again in a moment.".into())
                        }
                    }
                }
                cx.notify();
            })
            .ok();
        }));
    }

    fn apply_remap(&mut self, choice: Option<RemapResult>, cx: &mut Context<Self>) {
        let Some(remap) = self.remap.take() else {
            return;
        };
        match &choice {
            Some(choice) => self
                .catalog
                .set_manual_match(&remap.key, &choice.kind, choice.id),
            None => self.catalog.clear_manual_match(&remap.key),
        }
        self.metadata_message = format!("Updating “{}”…", remap.title);
        cx.notify();
        let catalog = self.catalog.clone();
        let work = cx.background_spawn(async move {
            let _worker = catalog.metadata_work.lock();
            let tmdb = crate::metadata::Tmdb::new(&catalog);
            let target = catalog
                .metadata_targets(true)
                .into_iter()
                .find(|target| target.key == remap.key)
                .unwrap_or_else(|| EnrichTarget {
                    key: remap.key,
                    title: remap.title,
                    year: remap.year,
                    is_show: remap.is_show,
                    explicit_ids: Default::default(),
                });
            crate::metadata::enrich_title(&catalog, &tmdb, &target);
            catalog.bump_metadata_epoch();
        });
        cx.spawn(async move |this, cx| {
            work.await;
            this.update(cx, |this, cx| {
                this.reload_catalog(cx);
                this.metadata_message.clear();
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    pub fn render_remap_dialog(
        &self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> Option<crate::ui::controls::DialogParts> {
        let remap = self.remap.as_ref()?;
        let manual = remap.manual;
        let field = self
            .text_field(
                "remap-query",
                Field::Remap,
                &self.remap_focus,
                &remap.query,
                "Search TMDB",
                window,
                cx,
            )
            .flex_1()
            .h(px(36.));
        let results = div()
            .id("remap-results")
            .max_h(px(320.))
            .overflow_y_scroll()
            .flex()
            .flex_col()
            .gap(px(4.))
            // Kit Skeleton rows while the first TMDB results load, laid out
            // like the result rows below: the name/year/TMDB id line, then a
            // two-line overview, with the same padding and 3px gap.
            .when(remap.busy && remap.results.is_empty(), |el| {
                use gpui_kit::component::skeleton::Skeleton;
                el.children((0..3).map(|_| {
                    div()
                        .px(px(12.))
                        .py(px(10.))
                        .flex()
                        .flex_col()
                        .gap(px(3.))
                        .child(
                            div()
                                .h(px(22.))
                                .flex()
                                .items_center()
                                .gap(px(8.))
                                .child(Skeleton::new().h(px(14.)).w(px(180.)).rounded(px(4.)))
                                .child(
                                    Skeleton::new()
                                        .secondary()
                                        .h(px(11.))
                                        .w(px(34.))
                                        .rounded(px(4.)),
                                )
                                .child(
                                    Skeleton::new()
                                        .secondary()
                                        .h(px(10.))
                                        .w(px(72.))
                                        .rounded(px(4.)),
                                ),
                        )
                        .child(
                            div().h(px(19.)).flex().items_center().child(
                                Skeleton::new()
                                    .secondary()
                                    .h(px(11.))
                                    .w_full()
                                    .rounded(px(4.)),
                            ),
                        )
                        .child(
                            div().h(px(19.)).flex().items_center().child(
                                Skeleton::new()
                                    .secondary()
                                    .h(px(11.))
                                    .w(px(260.))
                                    .rounded(px(4.)),
                            ),
                        )
                }))
            })
            .children(remap.results.iter().map(|result| {
                let choice = result.clone();
                div()
                    .id(SharedString::from(format!(
                        "remap-result-{}-{}",
                        result.kind, result.id
                    )))
                    .px(px(12.))
                    .py(px(10.))
                    .rounded(px(theme::RADIUS_LG))
                    .cursor_pointer()
                    .hover(|s| s.bg(theme::default()))
                    .flex()
                    .flex_col()
                    .gap(px(3.))
                    .child(
                        div()
                            .flex()
                            .gap(px(8.))
                            .items_baseline()
                            .child(
                                div()
                                    .text_size(px(14.))
                                    .font_weight(gpui_kit::FontWeight::SEMIBOLD)
                                    .text_color(theme::foreground())
                                    .child(result.name.clone()),
                            )
                            .when_some(result.year.clone(), |el, y| {
                                el.child(
                                    div().text_size(px(12.)).text_color(theme::muted()).child(y),
                                )
                            })
                            .child(
                                div()
                                    .text_size(px(11.))
                                    .text_color(theme::muted())
                                    .child(format!("TMDB {}", result.id)),
                            ),
                    )
                    .when(!result.overview.is_empty(), |el| {
                        el.child(
                            div()
                                .text_size(px(12.))
                                .line_clamp(2)
                                .text_color(theme::muted())
                                .child(result.overview.clone()),
                        )
                    })
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.apply_remap(Some(choice.clone()), cx);
                        window.focus(&this.focus_handle(), cx);
                    }))
            }));
        let body = div()
            .flex()
            .flex_col()
            .gap(px(12.))
            .child(body(format!(
                "Choose the TMDB title for “{}”.",
                remap.title
            )))
            .when(!remap.origin.is_empty(), |el| {
                el.child(
                    div()
                        .px(px(12.))
                        .py(px(10.))
                        .rounded(px(theme::RADIUS_LG))
                        .bg(theme::surface_secondary())
                        .flex()
                        .flex_col()
                        .gap(px(4.))
                        .child(surface::label(if remap.is_show {
                            "You are remapping this folder"
                        } else {
                            "You are remapping this file"
                        }))
                        .child(
                            div()
                                .font_family("Menlo")
                                .text_size(px(12.))
                                .text_color(theme::foreground())
                                .child(remap.origin.clone()),
                        ),
                )
            })
            .child(
                div().flex().gap(px(8.)).child(field).child(
                    self.button(
                        "remap-search",
                        if remap.busy { "Searching…" } else { "Search" },
                        true,
                    )
                    .loading(remap.busy)
                    .on_click(cx.listener(|this, _, _, cx| this.remap_search(cx))),
                ),
            )
            .when_some(remap.message.clone(), |el, message| el.child(body(message)))
            .child(results);
        let footer = div()
            .flex()
            .gap(px(8.))
            .when(manual, |el| {
                el.child(
                    self.button("remap-clear", "Use automatic match", false)
                        .on_click(cx.listener(|this, _, window, cx| {
                            this.apply_remap(None, cx);
                            window.focus(&this.focus_handle(), cx);
                        })),
                )
            })
            .child(
                self.button("remap-cancel", "Cancel", false)
                    .on_click(cx.listener(|this, _, window, cx| {
                        this.remap = None;
                        window.focus(&this.focus_handle(), cx);
                        cx.notify();
                    })),
            );
        Some(crate::ui::controls::dialog("Remap title", body, footer))
    }
}

//! The poster grid: a custom element that lays out title cards in as many
//! columns as fit and only builds the rows inside the scroll viewport.

use gpui_kit::{
    point, prelude::*, px, relative, size, AnyElement, App, AvailableSpace, Bounds, Context,
    Element, ElementId, GlobalElementId, InspectorElementId, LayoutId, Pixels, SharedString, Style,
    WeakEntity, Window,
};

use crate::app::PlayerView;

use super::{TitleView, POSTER_GAP, POSTER_SUBTITLE_LINE, POSTER_TEXT_GAP, POSTER_TITLE_LINE};

struct TitleGrid {
    id: SharedString,
    titles: Vec<TitleView>,
    view: WeakEntity<PlayerView>,
    poster: f32,
}

impl TitleGrid {
    fn columns(width: f32, poster: f32) -> usize {
        (((width + POSTER_GAP) / (poster + POSTER_GAP)).floor() as usize).max(1)
    }

    fn card_height(poster: f32) -> f32 {
        poster * 1.5 + POSTER_TITLE_LINE + POSTER_SUBTITLE_LINE + 2. * POSTER_TEXT_GAP
    }

    fn visible_rows(rows: usize, stride: f32, top: f32, bottom: f32) -> std::ops::Range<usize> {
        let first = ((top / stride).floor() as usize)
            .saturating_sub(1)
            .min(rows);
        let last = ((bottom / stride).ceil() as usize)
            .saturating_add(1)
            .min(rows);
        first..last
    }
}

impl Element for TitleGrid {
    type RequestLayoutState = ();
    type PrepaintState = Vec<AnyElement>;

    fn id(&self) -> Option<ElementId> {
        Some(self.id.clone().into())
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        _: &mut App,
    ) -> (LayoutId, ()) {
        let poster = self.poster;
        let count = self.titles.len();
        let mut style = Style::default();
        style.size.width = relative(1.).into();
        (
            window.request_measured_layout(style, move |known, available, _, _| {
                let width = known.width.unwrap_or_else(|| match available.width {
                    AvailableSpace::Definite(width) => width,
                    _ => px(poster),
                });
                let rows = count.div_ceil(Self::columns(f32::from(width), poster));
                let height = rows as f32 * Self::card_height(poster)
                    + rows.saturating_sub(1) as f32 * POSTER_GAP;
                size(width, px(height))
            }),
            (),
        )
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) -> Vec<AnyElement> {
        // The shell owns scrolling. Reserve the whole grid in layout and build
        // the rows that intersect its clip, with one extra row at each edge.
        let clip = window.content_mask().bounds;
        if !clip.intersects(&bounds) {
            return Vec::new();
        }
        let columns = Self::columns(f32::from(bounds.size.width), self.poster);
        let height = Self::card_height(self.poster);
        let stride = height + POSTER_GAP;
        let rows = Self::visible_rows(
            self.titles.len().div_ceil(columns),
            stride,
            f32::from(clip.top() - bounds.top()),
            f32::from(clip.bottom() - bounds.top()),
        );
        let start = (rows.start * columns).min(self.titles.len());
        let end = (rows.end * columns).min(self.titles.len());
        let mut cards = self
            .view
            .update(cx, |view, cx| {
                self.titles[start..end]
                    .iter()
                    .map(|title| {
                        let title = view.enrich_view(title.clone());
                        let key = title.key;
                        view.poster_card(
                            format!("{}-{}", self.id, key.encode()),
                            title.title,
                            title.subtitle,
                            title.poster,
                            title.fraction,
                            title.watched,
                            cx,
                            move |view, _, cx| view.open_title(&key, cx),
                        )
                        .into_any_element()
                    })
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        for (index, card) in (start..end).zip(&mut cards) {
            let offset = point(
                px((index % columns) as f32 * (self.poster + POSTER_GAP)),
                px((index / columns) as f32 * stride),
            );
            card.prepaint_as_root(
                bounds.origin + offset,
                size(px(self.poster).into(), px(height).into()),
                window,
                cx,
            );
        }
        cards
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut (),
        cards: &mut Vec<AnyElement>,
        window: &mut Window,
        cx: &mut App,
    ) {
        for card in cards {
            card.paint(window, cx);
        }
    }
}

impl PlayerView {
    pub fn title_grid(
        &self,
        id_prefix: &str,
        titles: Vec<TitleView>,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        TitleGrid {
            id: SharedString::from(id_prefix.to_owned()),
            titles,
            view: cx.entity().downgrade(),
            poster: self.poster_width(),
        }
    }
}

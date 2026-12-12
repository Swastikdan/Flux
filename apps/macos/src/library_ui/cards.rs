//! Shared library poster cards, artwork and play actions.

use std::path::PathBuf;

use gpui_kit::{div, prelude::*, px, Context, SharedString, Window};

use crate::app::PlayerView;
use crate::personal_ui::{POSTER_SUBTITLE_LINE, POSTER_TEXT_GAP, POSTER_TITLE_LINE};
use crate::theme;
use crate::ui::icon::{icon, Icon};

use super::progress_bar;

impl PlayerView {
    /// Dialog and page action. See `ui::button` for the variants.
    pub(crate) fn button(
        &self,
        id: impl Into<SharedString>,
        label: impl Into<SharedString>,
        primary: bool,
    ) -> crate::ui::button::FluxButton {
        let button = crate::ui::button::Button::new(id, label);
        if primary { button.primary() } else { button }.build()
    }

    /// Poster width: ~8 per row like the web grid.
    pub(crate) fn poster_width(&self) -> f32 {
        ((self.page_width() - 7. * 20.) / 8.).clamp(112., 200.)
    }

    pub(crate) fn poster(
        &self,
        poster: Option<PathBuf>,
        title: &str,
        width: f32,
        height: f32,
    ) -> gpui_kit::Div {
        div()
            .w(px(width))
            .h(px(height))
            .rounded(px(10.))
            .overflow_hidden()
            .bg(theme::surface_secondary())
            // The title sits under the art: it shows when there is no poster
            // or the image cannot be loaded, and is covered once it paints.
            // Thumbnails are too small to set the title in; they show a film
            // glyph on the same gradient instead of clipped letters.
            .when(width >= 80., |el| {
                el.child(crate::shell_ui::title_placeholder(title, 14.).rounded(px(10.)))
            })
            .when(width < 80., |el| {
                el.child(
                    div()
                        .absolute()
                        .inset_0()
                        .rounded(px(10.))
                        .bg(theme::surface_tertiary())
                        .flex()
                        .items_center()
                        .justify_center()
                        .child(icon(Icon::Film, (width * 0.4).round(), theme::muted())),
                )
            })
            .when_some(poster, |el, path| {
                el.child(crate::assets::artwork_cover(path, 10.))
            })
            .relative()
    }

    pub(crate) fn play_item(&mut self, path: PathBuf, window: &mut Window, cx: &mut Context<Self>) {
        self.open(&path, window, cx);
    }

    /// Portrait card for movies and shows, matching the web app's poster
    /// cards: 2:3 art, title and meta caption below.
    pub(crate) fn poster_card(
        &self,
        id: String,
        title: String,
        subtitle: String,
        poster: Option<PathBuf>,
        fraction: f64,
        watched: bool,
        cx: &mut Context<Self>,
        on_click: impl Fn(&mut Self, &mut Window, &mut Context<Self>) + 'static,
    ) -> impl IntoElement {
        let width = self.poster_width();
        let group = SharedString::from(format!("poster-{id}"));
        let card = div()
            .id(SharedString::from(id))
            .group(group.clone())
            .w(px(width))
            .flex_none()
            .flex()
            .flex_col()
            .gap(px(POSTER_TEXT_GAP))
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, window, cx| on_click(this, window, cx)))
            .child(
                div()
                    .relative()
                    .w(px(width))
                    .h(px(width * 1.5))
                    .child(self.lift(
                        group.clone(),
                        width,
                        width * 1.5,
                        10.,
                        crate::ui::artwork::FrameTone::Page,
                        div().child(self.poster(poster, &title, width, width * 1.5).size_full()),
                        cx,
                    ))
                    .when(watched, |el| {
                        el.child(
                            div()
                                .absolute()
                                .top(px(7.))
                                .right(px(7.))
                                .size(px(20.))
                                .rounded_full()
                                .bg(gpui_kit::hsla(0., 0., 1., 0.96))
                                .flex()
                                .items_center()
                                .justify_center()
                                .child(icon(Icon::Check, 14., gpui_kit::hsla(0., 0., 0.02, 1.))),
                        )
                    })
                    .when(fraction > 0.0 && !watched, |el| {
                        el.child(
                            div()
                                .absolute()
                                .left(px(7.))
                                .right(px(7.))
                                .bottom(px(7.))
                                .child(progress_bar(fraction)),
                        )
                    })
                    .child(crate::ui::artwork::hover_veil(group.clone(), 10.)),
            )
            .child(
                div()
                    .text_size(px(14.))
                    .line_height(px(POSTER_TITLE_LINE))
                    .truncate()
                    .font_weight(gpui_kit::FontWeight::MEDIUM)
                    .text_color(theme::foreground())
                    .group_hover(group.clone(), |s| s.text_color(theme::accent()))
                    .child(title),
            )
            .child(
                div()
                    .text_size(px(12.))
                    .line_height(px(POSTER_SUBTITLE_LINE))
                    .text_color(theme::muted())
                    .truncate()
                    .child(subtitle),
            );
        #[cfg(test)]
        let card = gpui_kit::test::TestSupportExt::test_support(card);
        card
    }
}

//! The first-paint skeleton shown while the catalog loads.

use gpui_kit::{div, prelude::*, px, AnyElement};

use crate::app::PlayerView;
use crate::library_ui::Screen;
use crate::theme;

use super::{hero_fade, HERO_ACTION, PAGE_X};

impl PlayerView {
    /// First paint while the catalog loads. Home mirrors `render_hero` (genre
    /// pills, logo, meta line and the Play / Details / bookmark actions on the
    /// hero gutter) and the shelves below it; other screens get the poster
    /// grid. Every box uses the real card sizes and gaps, so content lands in
    /// place instead of pushing the page around.
    pub(super) fn render_loading_page(&self) -> AnyElement {
        use gpui_kit::component::skeleton::Skeleton;
        let line = |w: f32, line_h: f32, bar_h: f32| {
            div()
                .h(px(line_h))
                .flex()
                .items_center()
                .child(Skeleton::new().h(px(bar_h)).w(px(w)).rounded(px(4.)))
        };
        let poster = self.poster_width();
        let columns = (((self.page_width() + 20.) / (poster + 20.)).floor() as usize).max(1);
        let poster_card = move || {
            div()
                .w(px(poster))
                .flex_none()
                .flex()
                .flex_col()
                .gap(px(crate::personal_ui::POSTER_TEXT_GAP))
                .child(
                    Skeleton::new()
                        .w(px(poster))
                        .h(px(poster * 1.5))
                        .rounded(px(10.)),
                )
                .child(
                    div()
                        .h(px(crate::personal_ui::POSTER_TITLE_LINE))
                        .child(line(
                            poster * 0.78,
                            crate::personal_ui::POSTER_TITLE_LINE,
                            12.,
                        )),
                )
                .child(line(
                    poster * 0.36,
                    crate::personal_ui::POSTER_SUBTITLE_LINE,
                    9.,
                ))
        };
        let section = |title_w: f32, see_all: bool, body: AnyElement| {
            div()
                .flex()
                .flex_col()
                .gap(px(18.))
                .child(
                    div()
                        .flex()
                        .items_center()
                        .justify_between()
                        .child(line(title_w, 36., 20.))
                        .when(see_all, |el| {
                            el.child(Skeleton::new().h(px(30.)).w(px(84.)).rounded_full())
                        }),
                )
                .child(body)
        };
        let poster_row = || {
            div()
                .flex()
                .gap(px(20.))
                .overflow_hidden()
                .children((0..columns.min(7)).map(|_| poster_card()))
                .into_any_element()
        };

        if !matches!(self.screen, Screen::Home) {
            return div()
                .px(px(PAGE_X))
                .pt(px(84.))
                .pb(px(48.))
                .child(section(
                    180.,
                    false,
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(20.))
                        .children((0..3).map(|_| poster_row()))
                        .into_any_element(),
                ))
                .into_any_element();
        }

        let hero_h = self.hero_height();
        let compact = f32::from(self.viewport.height) < 530.;
        let hero = div()
            .relative()
            .w_full()
            .h(px(hero_h))
            .overflow_hidden()
            .bg(theme::background())
            .child(
                div()
                    .absolute()
                    .inset_0()
                    .child(Skeleton::new().size_full().rounded(px(0.))),
            )
            .child(hero_fade())
            .child(
                div()
                    .absolute()
                    .left(px(PAGE_X))
                    .right(px(PAGE_X))
                    .bottom(px(if compact { 66. } else { 88. }))
                    .max_w(px(704.))
                    .flex()
                    .flex_col()
                    .gap(px(16.))
                    .child(div().flex().gap(px(8.)).children(
                        [64., 84., 72.].map(|w| Skeleton::new().h(px(28.)).w(px(w)).rounded_full()),
                    ))
                    .child(
                        div().py(px(4.)).child(
                            Skeleton::new()
                                .h(px(if compact { 68. } else { 112. }))
                                .w(px(if compact { 240. } else { 360. }))
                                .rounded(px(10.)),
                        ),
                    )
                    .child(line(240., 21., 13.))
                    .child(
                        div()
                            .pt(px(10.))
                            .flex()
                            .gap(px(10.))
                            .child(
                                Skeleton::new()
                                    .h(px(HERO_ACTION))
                                    .w(px(118.))
                                    .rounded_full(),
                            )
                            .child(Skeleton::new().h(px(HERO_ACTION)).w(px(96.)).rounded_full())
                            .child(Skeleton::new().size(px(HERO_ACTION)).rounded_full()),
                    ),
            );
        let wide = self.wide_card_width();
        let continue_row = div()
            .flex()
            .gap(px(20.))
            .overflow_hidden()
            .children((0..4).map(|_| {
                Skeleton::new()
                    .w(px(wide))
                    .h(px(wide * 0.56))
                    .flex_none()
                    .rounded(px(12.))
            }))
            .into_any_element();
        let rows = div()
            .px(px(PAGE_X))
            .pt(px(8.))
            .pb(px(48.))
            .flex()
            .flex_col()
            .gap(px(48.))
            .child(section(220., false, continue_row))
            .child(section(250., true, poster_row()))
            .child(section(260., true, poster_row()));
        div()
            .flex()
            .flex_col()
            .child(hero)
            .child(rows)
            .into_any_element()
    }
}

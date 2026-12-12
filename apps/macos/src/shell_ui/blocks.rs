//! Shared building blocks for shell pages: pill and circle actions over
//! artwork, the hero Play button, and titled sections with "See all" links.

use gpui_kit::{div, prelude::*, px, AnyElement, Context, SharedString};

use crate::app::PlayerView;
use crate::library_ui::Screen;
use crate::theme;
use crate::ui::icon::{icon, Icon};

use super::{h2, Hero, HERO_ACTION};

impl PlayerView {
    /// Hero/title-page action over artwork. See `ui::button`.
    pub fn pill_button(
        &self,
        id: impl Into<SharedString>,
        icon_name: Option<Icon>,
        label: impl Into<SharedString>,
        primary: bool,
    ) -> gpui_kit::Stateful<gpui_kit::Div> {
        let button = crate::ui::button::Button::new(id, label)
            .large()
            .variant(if primary {
                crate::ui::button::Variant::Primary
            } else {
                crate::ui::button::Variant::Glass
            });
        match icon_name {
            Some(name) => button.icon(name),
            None => button,
        }
        .build_div()
        .h(px(HERO_ACTION))
    }

    /// The hero's primary action: a resumable slide shows how far in it is
    /// and the minutes left; anything else is a plain Play.
    pub(super) fn hero_play_button(&self, hero: &Hero) -> gpui_kit::Stateful<gpui_kit::Div> {
        let resume = hero.progress.filter(|p| hero.resume && p.duration > 0.0);
        let Some(progress) = resume else {
            return self.pill_button(
                "hero-play",
                Some(Icon::Play),
                if hero.resume {
                    "Continue watching"
                } else {
                    "Play"
                },
                true,
            );
        };
        let left = ((progress.duration - progress.position).max(0.0) / 60.0)
            .ceil()
            .max(1.0) as u32;
        crate::ui::button::Button::new("hero-play", format!("{left} min left"))
            .large()
            .primary()
            .icon(Icon::Play)
            .progress(progress.fraction() as f32)
            .build_div()
            .h(px(HERO_ACTION))
    }

    /// Round icon action over artwork; `active` fills it white.
    pub fn circle_button(
        &self,
        id: impl Into<SharedString>,
        icon_name: Icon,
        active: bool,
    ) -> gpui_kit::Stateful<gpui_kit::Div> {
        crate::ui::button::Button::icon_only(id, icon_name)
            .glass()
            .large()
            .selected(active)
            .build_div()
            .size(px(HERO_ACTION))
    }

    /// "See all" link that opens `screen`, for a section header's action.
    pub(crate) fn see_all(
        &self,
        id: &'static str,
        screen: Screen,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        div()
            .id(id)
            .relative()
            .child(crate::ui::interact::fill_layer(
                SharedString::from(format!("{id}-fill")),
                999.,
                crate::ui::interact::Fill::from_rest(crate::ui::interact::clear())
                    .with_hover(theme::default()),
            ))
            .h(px(30.))
            .px(px(13.))
            .flex()
            .items_center()
            .gap(px(5.))
            .rounded_full()
            .cursor_pointer()
            .border_1()
            .border_color(theme::border())
            .text_size(px(11.))
            .font_weight(gpui_kit::FontWeight::SEMIBOLD)
            .text_color(theme::foreground())
            .on_click(cx.listener(move |this, _, _, cx| {
                this.screen = screen.clone();
                cx.notify();
            }))
            .child("See all")
            .child(icon(Icon::ArrowRight, 14., theme::foreground()))
            .into_any_element()
    }

    /// A titled page section with an optional header action.
    pub(crate) fn section(
        &self,
        title: &str,
        action: Option<AnyElement>,
        body: impl IntoElement,
    ) -> impl IntoElement {
        div()
            .flex()
            .flex_col()
            .gap(px(18.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(h2(title.to_string()))
                    .children(action),
            )
            .child(body)
    }
}

use gpui_kit::{div, prelude::*, px, AnyElement, Div, SharedString, Stateful, TestSupportExt as _};

use crate::{
    theme,
    ui::icon::{icon, Icon},
    ui::interact::{clear, fill_layer, Fill},
};

pub fn tabs(items: impl IntoIterator<Item = AnyElement>) -> Div {
    div().flex().flex_wrap().gap(px(4.)).children(items)
}

pub fn tab(
    id: impl Into<SharedString>,
    label: impl Into<SharedString>,
    active: bool,
) -> Stateful<Div> {
    let id: SharedString = id.into();
    // An inactive tab lights up under the pointer: the standard wash behind
    // it and its label brightening to full ink. Never a translucent grey,
    // which over the segment track read as the tab fading out.
    let fill = if active {
        Fill::from_rest(theme::default())
    } else {
        Fill::from_rest(clear())
    };
    div()
        .id(gpui_kit::ElementId::Name(id.clone()))
        .relative()
        .child(fill_layer(
            SharedString::from(format!("{id}-fill")),
            theme::RADIUS_LG,
            fill,
        ))
        .h(px(38.))
        .px(px(12.))
        .flex()
        .items_center()
        .gap(px(8.))
        .rounded(px(theme::RADIUS_LG))
        .cursor_pointer()
        .text_size(px(13.))
        .text_color(if active {
            theme::foreground()
        } else {
            theme::muted()
        })
        .when(active, |el| el.font_weight(gpui_kit::FontWeight::SEMIBOLD))
        .when(!active, |el| {
            el.hover(|s| s.text_color(theme::foreground()))
        })
        .child(label.into())
}

/// The app's one search field: a pill with a leading magnifier. `search` is
/// the page-sized field; `search_compact` the same field for toolbars.
pub fn search(field: Stateful<Div>) -> Div {
    search_sized(field, 48., 20., 15., None)
}

pub fn search_compact(field: Stateful<Div>) -> Div {
    search_sized(field, 36., 16., 13., None)
}

/// [`search`] with a clear button on the right while it holds text.
/// `on_clear` empties the query; pass `None` when the field is empty.
pub fn search_clearable(
    field: Stateful<Div>,
    id: &'static str,
    on_clear: Option<ClearHandler>,
) -> Div {
    search_sized(
        field,
        48.,
        20.,
        15.,
        on_clear.map(|f| clear_button(id, 32., f)),
    )
}

pub fn search_compact_clearable(
    field: Stateful<Div>,
    id: &'static str,
    on_clear: Option<ClearHandler>,
) -> Div {
    search_sized(
        field,
        36.,
        16.,
        13.,
        on_clear.map(|f| clear_button(id, 26., f)),
    )
}

pub type ClearHandler = Box<dyn Fn(&mut gpui_kit::Window, &mut gpui_kit::App) + 'static>;

fn clear_button(id: &'static str, size: f32, on_clear: ClearHandler) -> AnyElement {
    div()
        .id(id)
        .relative()
        .size(px(size))
        .flex()
        .items_center()
        .justify_center()
        .rounded_full()
        .cursor_pointer()
        .child(fill_layer(
            SharedString::from(format!("{id}-fill")),
            999.,
            Fill::from_rest(clear()).with_hover(theme::default()),
        ))
        .child(icon(Icon::Close, (size * 0.5).round(), theme::muted()))
        .on_click(move |_, window, cx| on_clear(window, cx))
        .into_any_element()
}

fn search_sized(
    field: Stateful<Div>,
    height: f32,
    glyph: f32,
    text: f32,
    trailing: Option<AnyElement>,
) -> Div {
    let inset = (height - glyph) / 2.;
    // Space for the clear button is always reserved so text never reflows
    // when it appears.
    let right = height - 4.;
    div()
        .relative()
        .child(
            field
                .h(px(height))
                .pl(px(inset + glyph + 10.))
                .pr(px(right))
                .rounded_full()
                .bg(theme::surface())
                .text_size(px(text)),
        )
        .child(
            div()
                .absolute()
                .left(px(inset + 2.))
                .top(px(inset))
                .child(icon(Icon::Search, glyph, theme::muted())),
        )
        .when_some(trailing, |el, button| {
            el.child(
                div()
                    .absolute()
                    .top_0()
                    .bottom_0()
                    .right(px(6.))
                    .flex()
                    .items_center()
                    .child(button),
            )
        })
}

/// A segmented control: options in a pill track, the selected one raised
/// on a pill that springs across to a new selection.
/// Each option is `(label, count)`.
pub fn segmented(
    id: &'static str,
    options: impl IntoIterator<Item = (&'static str, Option<usize>)>,
    selected: usize,
    on_select: impl Fn(usize, &mut gpui_kit::Window, &mut gpui_kit::App) + 'static,
) -> Div {
    let options: Vec<_> = options.into_iter().collect();
    let on_select = std::rc::Rc::new(on_select);
    // One option's look, shared by the clickable row and the active-color
    // copy painted inside the pill, so the two line up exactly.
    let option = |label: &'static str, count: Option<usize>, color| {
        div()
            .h(px(30.))
            .px(px(14.))
            .flex()
            .items_center()
            .gap(px(6.))
            .rounded_full()
            .text_size(px(13.))
            .font_weight(gpui_kit::FontWeight::SEMIBOLD)
            .text_color(color)
            .child(label)
            .when_some(count, |el, n| {
                el.child(
                    div()
                        .text_size(px(11.))
                        .text_color(theme::muted())
                        .child(n.to_string()),
                )
            })
    };
    let row = || div().flex().items_center().gap(px(2.));
    let track = row().children(options.iter().enumerate().map(|(index, &(label, count))| {
        let on_select = on_select.clone();
        // The sliding pill is the selected fill, so only resting options hover.
        let fill = if index == selected {
            Fill::from_rest(clear())
        } else {
            Fill::from_rest(clear()).with_hover(theme::default_soft())
        };
        option(label, count, theme::muted())
            .id(gpui_kit::ElementId::NamedInteger(id.into(), index as u64))
            .relative()
            .child(fill_layer(
                gpui_kit::ElementId::NamedInteger(format!("{id}-fill").into(), index as u64),
                999.,
                fill,
            ))
            .cursor_pointer()
            .on_click(move |_, window, cx| on_select(index, window, cx))
            .test_support()
    }));
    let active = row().children(
        options
            .iter()
            .map(|&(label, count)| option(label, count, theme::foreground())),
    );
    div()
        .flex()
        .p(px(3.))
        .rounded_full()
        .bg(theme::surface())
        .child(SlidingPill::new(
            SharedString::from(format!("{id}-pill")),
            selected,
            track,
            active,
        ))
}

/// Paints a pill under the selected child of `track`, measured each frame.
/// `active` is the same row in the selected text color, painted clipped to
/// the pill: a label lights up only where the pill covers it, so the color
/// travels with the pill instead of switching before it arrives.
/// Its left and right edges are separate springs; the edge in the direction
/// of travel leads, so the pill stretches toward the new option and then
/// settles onto it. Edges are kept relative to the track so scrolling never
/// drags the pill behind.
struct SlidingPill {
    id: SharedString,
    selected: usize,
    track: Option<Div>,
    active: Option<Div>,
    children: std::rc::Rc<std::cell::RefCell<Vec<gpui_kit::Bounds<gpui_kit::Pixels>>>>,
    pill: std::rc::Rc<std::cell::Cell<Option<gpui_kit::Bounds<gpui_kit::Pixels>>>>,
}

#[derive(Clone, Copy)]
struct PillState {
    left: f32,
    right: f32,
    left_velocity: f32,
    right_velocity: f32,
    last: std::time::Instant,
}

impl SlidingPill {
    fn new(id: SharedString, selected: usize, track: Div, active: Div) -> Self {
        Self {
            id,
            selected,
            track: Some(track),
            active: Some(active),
            children: Default::default(),
            pill: Default::default(),
        }
    }
}

impl gpui_kit::Element for SlidingPill {
    type RequestLayoutState = AnyElement;
    type PrepaintState = Option<gpui_kit::Bounds<gpui_kit::Pixels>>;

    fn id(&self) -> Option<gpui_kit::ElementId> {
        Some(self.id.clone().into())
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _id: Option<&gpui_kit::GlobalElementId>,
        _inspector_id: Option<&gpui_kit::InspectorElementId>,
        window: &mut gpui_kit::Window,
        cx: &mut gpui_kit::App,
    ) -> (gpui_kit::LayoutId, AnyElement) {
        let children = self.children.clone();
        let track = self
            .track
            .take()
            .expect("a sliding pill lays out once")
            .on_children_prepainted(move |bounds, _, _| *children.borrow_mut() = bounds);
        let active = self
            .active
            .take()
            .expect("a sliding pill lays out once")
            .absolute()
            .top_0()
            .left_0();
        let mut layers = div()
            .relative()
            .child(track)
            .child(Clipped {
                mask: self.pill.clone(),
                child: active.into_any_element(),
            })
            .into_any_element();
        (layers.request_layout(window, cx), layers)
    }

    fn prepaint(
        &mut self,
        id: Option<&gpui_kit::GlobalElementId>,
        _inspector_id: Option<&gpui_kit::InspectorElementId>,
        bounds: gpui_kit::Bounds<gpui_kit::Pixels>,
        track: &mut AnyElement,
        window: &mut gpui_kit::Window,
        cx: &mut gpui_kit::App,
    ) -> Self::PrepaintState {
        use crate::ui::motion::Spring;
        track.prepaint(window, cx);
        let target = *self.children.borrow().get(self.selected)?;
        let origin = f32::from(bounds.origin.x);
        let (to_left, to_right) = (
            f32::from(target.origin.x) - origin,
            f32::from(target.right()) - origin,
        );
        let id = id.expect("a sliding pill has an id");
        let (left, right) = window.with_element_state(id, |state: Option<PillState>, window| {
            let now = std::time::Instant::now();
            let mut state = state.unwrap_or(PillState {
                left: to_left,
                right: to_right,
                left_velocity: 0.,
                right_velocity: 0.,
                last: now,
            });
            let dt = now.saturating_duration_since(state.last).as_secs_f32();
            state.last = now;
            let rightward = (to_left + to_right) > (state.left + state.right);
            let (left_spring, right_spring) = if rightward {
                (Spring::TRAIL, Spring::LEAD)
            } else {
                (Spring::LEAD, Spring::TRAIL)
            };
            let left_done =
                left_spring.step(&mut state.left, &mut state.left_velocity, to_left, dt);
            let right_done =
                right_spring.step(&mut state.right, &mut state.right_velocity, to_right, dt);
            if !(left_done && right_done) {
                window.request_animation_frame();
            }
            ((state.left, state.right), state)
        });
        let pill = gpui_kit::Bounds::new(
            gpui_kit::point(px(origin + left), target.origin.y),
            gpui_kit::size(px((right - left).max(0.)), target.size.height),
        );
        self.pill.set(Some(pill));
        Some(pill)
    }

    fn paint(
        &mut self,
        _id: Option<&gpui_kit::GlobalElementId>,
        _inspector_id: Option<&gpui_kit::InspectorElementId>,
        _bounds: gpui_kit::Bounds<gpui_kit::Pixels>,
        track: &mut AnyElement,
        pill: &mut Self::PrepaintState,
        window: &mut gpui_kit::Window,
        cx: &mut gpui_kit::App,
    ) {
        if let Some(pill) = *pill {
            let radius = pill.size.height / 2.;
            window.paint_quad(gpui_kit::fill(pill, theme::default()).corner_radii(radius));
        }
        track.paint(window, cx);
    }
}

/// Paints `child` only inside `mask`, which [`SlidingPill`] fills in during
/// prepaint; nothing is painted before the pill has been placed.
struct Clipped {
    mask: std::rc::Rc<std::cell::Cell<Option<gpui_kit::Bounds<gpui_kit::Pixels>>>>,
    child: AnyElement,
}

impl gpui_kit::Element for Clipped {
    type RequestLayoutState = ();
    type PrepaintState = ();

    fn id(&self) -> Option<gpui_kit::ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _id: Option<&gpui_kit::GlobalElementId>,
        _inspector_id: Option<&gpui_kit::InspectorElementId>,
        window: &mut gpui_kit::Window,
        cx: &mut gpui_kit::App,
    ) -> (gpui_kit::LayoutId, ()) {
        (self.child.request_layout(window, cx), ())
    }

    fn prepaint(
        &mut self,
        _id: Option<&gpui_kit::GlobalElementId>,
        _inspector_id: Option<&gpui_kit::InspectorElementId>,
        _bounds: gpui_kit::Bounds<gpui_kit::Pixels>,
        _: &mut (),
        window: &mut gpui_kit::Window,
        cx: &mut gpui_kit::App,
    ) {
        self.child.prepaint(window, cx);
    }

    fn paint(
        &mut self,
        _id: Option<&gpui_kit::GlobalElementId>,
        _inspector_id: Option<&gpui_kit::InspectorElementId>,
        _bounds: gpui_kit::Bounds<gpui_kit::Pixels>,
        _: &mut (),
        _: &mut (),
        window: &mut gpui_kit::Window,
        cx: &mut gpui_kit::App,
    ) {
        if let Some(bounds) = self.mask.get() {
            window.with_content_mask(Some(gpui_kit::ContentMask { bounds }), |window| {
                self.child.paint(window, cx)
            });
        }
    }
}

/// The parts of a dialog. Screens return these; `PlayerView` shows them in a
/// GPUI Kit `Dialog` (focus trap, Escape, overlay, entrance motion) through
/// [`open_kit_dialog`].
pub struct DialogParts {
    pub title: &'static str,
    pub body: AnyElement,
    pub footer: AnyElement,
}

pub fn dialog(
    title: &'static str,
    body: impl IntoElement,
    footer: impl IntoElement,
) -> DialogParts {
    DialogParts {
        title,
        body: body.into_any_element(),
        footer: footer.into_any_element(),
    }
}

/// Fill a Kit `Dialog` from [`DialogParts`]. The Kit supplies the focus
/// trap, Escape and overlay; the panel keeps Flux's modal look (raised
/// overlay surface, large radius, 22 px padding, no close cross: the footer
/// carries Cancel).
pub fn open_kit_dialog(
    dialog: gpui_kit::component::dialog::Dialog,
    parts: DialogParts,
) -> gpui_kit::component::dialog::Dialog {
    dialog
        .close_button(false)
        .centered()
        .w(px(440.))
        .p(px(22.))
        .bg(theme::overlay())
        .rounded(px(theme::RADIUS_XL))
        .shadow_lg()
        .title(
            div()
                .text_size(px(20.))
                .font_weight(gpui_kit::FontWeight::BOLD)
                .text_color(theme::foreground())
                .child(parts.title),
        )
        .child(div().text_color(theme::foreground()).child(parts.body))
        .footer(div().flex().justify_end().gap(px(8.)).child(parts.footer))
}

//! Single-line text fields (search, TMDB token, collection names, server
//! sign-in) and saving the TMDB token.

use gpui_kit::{div, prelude::*, px, Context, FocusHandle, KeyDownEvent, Window};

use crate::app::PlayerView;
use crate::library_ui::Screen;
use crate::theme;

use super::Field;

impl PlayerView {
    /// Verifies the drafted TMDB token off the UI thread, saves it, then
    /// enriches the library in the background.
    pub fn save_token(&mut self, cx: &mut Context<Self>) {
        let token = self.token_draft.trim().to_string();
        if token.is_empty() {
            return;
        }
        *self.token_status.lock() = (true, "Checking token…".into());
        let (status, catalog) = (self.token_status.clone(), self.catalog.clone());
        std::thread::spawn(move || match crate::metadata::verify_token(&token) {
            Ok(()) => {
                if let Err(error) = catalog.set_tmdb_token(&token) {
                    *status.lock() = (false, error.to_string());
                    return;
                }
                *status.lock() = (true, "Connected. Fetching artwork and details…".into());
                let (enriched, review) = crate::metadata::enrich_missing(&catalog);
                catalog.bump_metadata_epoch();
                *status.lock() = (
                    true,
                    format!(
                        "Connected. Matched {enriched} title{}{}.",
                        if enriched == 1 { "" } else { "s" },
                        if review > 0 {
                            format!(", {review} need{} review", if review == 1 { "s" } else { "" })
                        } else {
                            String::new()
                        }
                    ),
                );
            }
            Err(message) => *status.lock() = (false, message),
        });
        self.token_draft.clear();
        self.token_clear = true;
        cx.notify();
    }

    /// Minimal single-line editing: typing, Backspace, ⌘⌫ to clear, ⌘V to
    /// paste, Enter to submit, Escape to clear. Keystrokes never reach the
    /// player shortcuts while a field has focus.
    pub fn on_field_key(
        &mut self,
        field: Field,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        cx.stop_propagation();
        let keystroke = &event.keystroke;
        let mods = keystroke.modifiers;
        let mut text = match field {
            Field::Watchlist => self.watch_query.clone(),
            Field::Search => self.search_query.clone(),
            Field::Collection => self.collection_draft.clone(),
            Field::Token => self.token_draft.clone(),
            Field::FixSearch => self.fix_query.clone(),
            Field::Remap => match &self.remap {
                Some(r) => r.query.clone(),
                None => return,
            },
            Field::MarkerStart | Field::MarkerEnd => {
                let Some(editor) = &self.marker_editor else {
                    return;
                };
                if field == Field::MarkerStart {
                    editor.start.clone()
                } else {
                    editor.end.clone()
                }
            }
        };
        match keystroke.key.as_str() {
            "backspace" if mods.platform || mods.alt => text.clear(),
            "backspace" => {
                text.pop();
            }
            "escape" if matches!(field, Field::MarkerStart | Field::MarkerEnd) => {
                self.marker_editor = None;
                window.focus(&self.focus_handle(), cx);
                cx.notify();
                return;
            }
            "escape" if field == Field::Collection && self.collection_picker => {
                self.collection_picker = false;
                self.collection_target = None;
                self.collection_draft.clear();
                window.focus(&self.focus_handle(), cx);
                cx.notify();
                return;
            }
            "escape" => text.clear(),
            "enter" => {
                if matches!(field, Field::MarkerStart | Field::MarkerEnd) {
                    self.save_marker(false, cx);
                    if self.marker_editor.is_none() {
                        window.focus(&self.focus_handle(), cx);
                    }
                    return;
                }
                if field == Field::Token {
                    self.save_token(cx);
                    return;
                }
                if field == Field::Remap {
                    self.remap_search(cx);
                    return;
                }
                if field == Field::Collection {
                    self.collection_draft = text;
                    self.create_collection_from_draft(cx);
                    if self.collection_draft.is_empty() {
                        self.new_collection_open = false;
                    }
                    cx.notify();
                    return;
                }
            }
            "v" if mods.platform => {
                if let Some(paste) = cx.read_from_clipboard().and_then(|c| c.text()) {
                    text.push_str(paste.lines().next().unwrap_or_default());
                }
            }
            _ if mods.platform || mods.control => return,
            _ => {
                if let Some(typed) = keystroke
                    .key_char
                    .as_ref()
                    .filter(|c| !c.chars().any(char::is_control))
                {
                    text.push_str(typed);
                } else {
                    return;
                }
            }
        }
        match field {
            Field::Watchlist => self.watch_query = text,
            Field::Search => {
                self.search_query = text;
                if self.screen != Screen::Search {
                    self.screen = Screen::Search;
                }
            }
            Field::Collection => self.collection_draft = text,
            Field::Token => self.token_draft = text,
            Field::FixSearch => {
                self.fix_query = text;
                self.filter_fix_matches();
            }
            Field::Remap => {
                if let Some(remap) = &mut self.remap {
                    remap.set_query(text);
                }
            }
            Field::MarkerStart | Field::MarkerEnd => {
                if let Some(editor) = &mut self.marker_editor {
                    if field == Field::MarkerStart {
                        editor.start = text;
                    } else {
                        editor.end = text;
                    }
                    editor.error = None;
                }
            }
        }
        cx.notify();
    }

    pub fn text_field(
        &self,
        id: &'static str,
        field: Field,
        focus: &FocusHandle,
        value: &str,
        placeholder: &'static str,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> gpui_kit::Stateful<gpui_kit::Div> {
        let focused = focus.is_focused(window);
        let focus_for_click = focus.clone();
        div()
            .id(id)
            .track_focus(focus)
            .h(px(30.))
            .px(px(10.))
            .flex()
            .items_center()
            .gap(px(6.))
            .rounded(px(theme::RADIUS_LG))
            .bg(theme::surface_secondary())
            .border_1()
            .border_color(if focused {
                theme::accent()
            } else {
                theme::border()
            })
            .cursor_text()
            .text_size(px(12.))
            .on_click(cx.listener(move |_, _, window, cx| {
                window.focus(&focus_for_click, cx);
                cx.stop_propagation();
            }))
            .on_key_down(cx.listener(move |this, event: &KeyDownEvent, window, cx| {
                this.on_field_key(field, event, window, cx)
            }))
            .when(value.is_empty() && focused, |el| {
                el.child(div().flex_none().w(px(2.)).h(px(14.)).bg(theme::accent()))
            })
            .child(if value.is_empty() {
                div()
                    .text_color(theme::muted())
                    .child(placeholder)
                    .into_any_element()
            } else {
                div()
                    .flex()
                    .items_center()
                    .min_w_0()
                    .text_color(theme::foreground())
                    .child(value.to_string())
                    .when(focused, |el| {
                        el.child(div().ml(px(1.)).w(px(2.)).h(px(14.)).bg(theme::accent()))
                    })
                    .into_any_element()
            })
    }
}

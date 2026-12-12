//! Preference controls shared by the settings sections: Kit switches and
//! language/region pickers bound to catalog settings, plus card and row
//! layout helpers.

use gpui_kit::{div, prelude::*, px, AnyElement, Context, SharedString, Window};

use crate::app::PlayerView;
use crate::server_ui::ServerInputs;
use crate::ui::icon::Icon;
use crate::ui::surface::{card, card_header, row, rows};

use super::{SettingsSection, SELECT_W};

const LANGUAGES: [(&str, &str); 34] = [
    ("", "Default"),
    ("eng", "English"),
    ("hin", "Hindi"),
    ("ara", "Arabic"),
    ("ben", "Bengali"),
    ("chi", "Chinese"),
    ("cze", "Czech"),
    ("dan", "Danish"),
    ("dut", "Dutch"),
    ("fin", "Finnish"),
    ("fre", "French"),
    ("ger", "German"),
    ("gre", "Greek"),
    ("heb", "Hebrew"),
    ("hun", "Hungarian"),
    ("ind", "Indonesian"),
    ("ita", "Italian"),
    ("jpn", "Japanese"),
    ("kor", "Korean"),
    ("mal", "Malayalam"),
    ("mar", "Marathi"),
    ("nor", "Norwegian"),
    ("pol", "Polish"),
    ("por", "Portuguese"),
    ("rum", "Romanian"),
    ("rus", "Russian"),
    ("spa", "Spanish"),
    ("swe", "Swedish"),
    ("tam", "Tamil"),
    ("tel", "Telugu"),
    ("tha", "Thai"),
    ("tur", "Turkish"),
    ("ukr", "Ukrainian"),
    ("vie", "Vietnamese"),
];

const METADATA_LANGUAGES: [(&str, &str); 7] = [
    ("en-US", "English (US)"),
    ("en-GB", "English (UK)"),
    ("hi-IN", "Hindi (India)"),
    ("ja-JP", "Japanese"),
    ("ko-KR", "Korean"),
    ("fr-FR", "French"),
    ("es-ES", "Spanish"),
];
const METADATA_REGIONS: [(&str, &str); 6] = [
    ("US", "United States"),
    ("IN", "India"),
    ("GB", "United Kingdom"),
    ("CA", "Canada"),
    ("AU", "Australia"),
    ("JP", "Japan"),
];

/// One option of a preference picker: a stored code and its label.
#[derive(Clone)]
pub struct Choice {
    code: &'static str,
    name: &'static str,
}

impl gpui_kit::component::select::SelectItem for Choice {
    type Value = &'static str;
    fn value(&self) -> &&'static str {
        &self.code
    }
    fn title(&self) -> SharedString {
        self.name.into()
    }
}

pub type ChoiceSelect = gpui_kit::Entity<gpui_kit::component::select::SelectState<Vec<Choice>>>;

impl PlayerView {
    /// A Kit `Switch` bound to a preference. `flip` writes the new value.
    pub(super) fn toggle(
        &self,
        id: &'static str,
        on: bool,
        cx: &mut Context<Self>,
        flip: impl Fn(&mut Self) + 'static,
    ) -> impl IntoElement {
        gpui_kit::component::switch::Switch::new(id)
            .cursor_pointer()
            .checked(on)
            .accessibility_label(id)
            .on_change(cx.listener(move |this, _: &bool, _, cx| {
                flip(this);
                cx.notify();
            }))
    }

    /// Creates the Kit `Select` states for the preference pickers once, with
    /// subscriptions that write the chosen code to the catalog. Called from
    /// `render`, which has the window the states need.
    pub(crate) fn ensure_setting_selects(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        use gpui_kit::component::input::{InputEvent, InputState};
        use gpui_kit::component::{
            select::{SelectEvent, SelectState},
            IndexPath,
        };
        if self.server.inputs.is_none() {
            let initial_address = self.server.address.clone();
            let initial_code = self.server.code.clone();
            let initial_username = self.server.username.clone();
            let initial_password = self.server.password.clone();
            let address =
                cx.new(|cx| InputState::new(window, cx).placeholder("http://127.0.0.1:8765"));
            address.update(cx, |input, cx| {
                input.set_value(&initial_address, window, cx)
            });
            let code = cx.new(|cx| InputState::new(window, cx).placeholder("Pairing code"));
            code.update(cx, |input, cx| input.set_value(&initial_code, window, cx));
            let username = cx.new(|cx| InputState::new(window, cx).placeholder("Username"));
            username.update(cx, |input, cx| {
                input.set_value(&initial_username, window, cx)
            });
            let password = cx.new(|cx| {
                InputState::new(window, cx)
                    .masked(true)
                    .placeholder("Password")
            });
            password.update(cx, |input, cx| {
                input.set_value(&initial_password, window, cx)
            });
            let subscription = cx.subscribe_in(
                &address,
                window,
                |this, input, event: &InputEvent, _, cx| {
                    if matches!(event, InputEvent::Change) {
                        this.server.address = input.read(cx).value().to_string();
                    }
                },
            );
            self.select_subscriptions.push(subscription);
            let subscription =
                cx.subscribe_in(&code, window, |this, input, event: &InputEvent, _, cx| {
                    if matches!(event, InputEvent::Change) {
                        this.server.code = input.read(cx).value().to_string();
                    }
                });
            self.select_subscriptions.push(subscription);
            let subscription = cx.subscribe_in(
                &username,
                window,
                |this, input, event: &InputEvent, _, cx| {
                    if matches!(event, InputEvent::Change) {
                        this.server.username = input.read(cx).value().to_string();
                    }
                },
            );
            self.select_subscriptions.push(subscription);
            let subscription = cx.subscribe_in(
                &password,
                window,
                |this, input, event: &InputEvent, _, cx| {
                    if matches!(event, InputEvent::Change) {
                        this.server.password = input.read(cx).value().to_string();
                    }
                },
            );
            self.select_subscriptions.push(subscription);
            self.server.inputs = Some(ServerInputs {
                address,
                code,
                username,
                password,
            });
        }
        if self.settings_section == SettingsSection::Server
            && self.server_enabled()
            && self.server.client.is_none()
            && !self.server.scanned
        {
            self.server_scan(cx);
        }
        if self.token_clear {
            self.token_clear = false;
            if let Some(input) = &self.token_input {
                input.update(cx, |input, cx| input.set_value("", window, cx));
            }
        }
        if !self.setting_selects.is_empty() {
            return;
        }
        let token = cx.new(|cx| {
            InputState::new(window, cx)
                .masked(true)
                .placeholder("Paste your TMDB API Read Access Token")
        });
        let subscription = cx.subscribe_in(
            &token,
            window,
            |this, input, event: &InputEvent, _, cx| match event {
                InputEvent::Change => this.token_draft = input.read(cx).value().to_string(),
                InputEvent::PressEnter { .. } => this.save_token(cx),
                _ => {}
            },
        );
        self.token_input = Some(token);
        self.select_subscriptions.push(subscription);
        let pickers: [(
            &'static str,
            &'static str,
            &'static [(&'static str, &'static str)],
        ); 4] = [
            ("subtitle_lang", "", &LANGUAGES),
            ("audio_lang", "", &LANGUAGES),
            ("metadata_language", "en-US", &METADATA_LANGUAGES),
            ("metadata_region", "US", &METADATA_REGIONS),
        ];
        for (setting, fallback, options) in pickers {
            let current = self
                .catalog
                .setting(setting)
                .unwrap_or_else(|| fallback.into());
            let items: Vec<Choice> = options
                .iter()
                .map(|(code, name)| Choice { code, name })
                .collect();
            let selected = items
                .iter()
                .position(|choice| choice.code == current)
                .map(IndexPath::new);
            let state = cx.new(|cx| SelectState::new(items, selected, window, cx));
            let subscription = cx.subscribe_in(
                &state,
                window,
                move |this, _, event: &SelectEvent<Vec<Choice>>, _, cx| {
                    let SelectEvent::Confirm(Some(code)) = event else {
                        return;
                    };
                    this.catalog.set_setting(setting, code);
                    if setting.starts_with("metadata_") {
                        this.metadata_message =
                            "Refresh metadata to apply this to existing titles.".into();
                    }
                    cx.notify();
                },
            );
            self.setting_selects.push((setting, state));
            self.select_subscriptions.push(subscription);
        }
    }

    /// Whether a preference picker holds focus; while its menu is open the
    /// Kit moves focus into the menu list. Used by the self-test.
    pub(crate) fn select_focused(
        &self,
        setting: &str,
        window: &Window,
        cx: &gpui_kit::App,
    ) -> bool {
        use gpui_kit::Focusable as _;
        self.setting_selects
            .iter()
            .find(|(name, _)| *name == setting)
            .is_some_and(|(_, state)| state.read(cx).focus_handle(cx).contains_focused(window, cx))
    }

    /// The Kit `Select` for a preference created by [`Self::ensure_setting_selects`].
    pub(super) fn setting_select(&self, setting: &'static str) -> AnyElement {
        match self
            .setting_selects
            .iter()
            .find(|(name, _)| *name == setting)
        {
            Some((_, state)) => gpui_kit::component::select::Select::new(state)
                .id(setting)
                .w(px(SELECT_W))
                .menu_max_h(px(320.))
                .accessibility_label(setting)
                .into_any_element(),
            None => div().into_any_element(),
        }
    }

    pub(super) fn settings_card(
        &self,
        icon_name: Icon,
        title: &str,
        items: Vec<AnyElement>,
    ) -> impl IntoElement {
        card()
            .child(card_header(Some(icon_name), title.to_string(), None, None))
            .children(rows(items))
    }

    pub(super) fn setting_row(label: &str, control: impl IntoElement) -> AnyElement {
        row(label.to_string(), None, control).into_any_element()
    }
}

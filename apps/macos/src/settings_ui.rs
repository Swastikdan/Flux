//! Settings navigation, preference controls, and library maintenance.

use gpui_kit::{div, prelude::*, px, AnimationExt, AnyElement, Context, Hsla, SharedString, Window};

use crate::app::PlayerView;
use crate::catalog::{EnrichTarget, TitleKey};
use crate::library_ui::Screen;
use crate::personal_ui::Field;
use crate::shell_ui::PAGE_X;
use crate::server_client::{self, ServerClient, ServerSession};
use crate::server_ui::{self, ServerInputs};
use crate::ui::motion::MotionSpec;
use crate::ui::interact::InteractExt as _;
use crate::theme;
use crate::ui::icon::{icon, Icon};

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
    ("en-US", "English (US)"), ("en-GB", "English (UK)"), ("hi-IN", "Hindi (India)"),
    ("ja-JP", "Japanese"), ("ko-KR", "Korean"), ("fr-FR", "French"), ("es-ES", "Spanish"),
];
const METADATA_REGIONS: [(&str, &str); 6] = [
    ("US", "United States"), ("IN", "India"), ("GB", "United Kingdom"),
    ("CA", "Canada"), ("AU", "Australia"), ("JP", "Japan"),
];

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SettingsSection {
    #[default]
    Overview,
    Playback,
    Libraries,
    FixMatches,
    Metadata,
    Maintenance,
    Server,
    Sync,
}

impl SettingsSection {
    pub(crate) fn from_launch_screen(screen: &str) -> Option<Self> {
        let section = screen.strip_prefix("settings:");
        Some(match section.unwrap_or(screen) {
            "settings" => Self::Overview,
            "playback" => Self::Playback,
            "appearance" => Self::Overview,
            "libraries" => Self::Libraries,
            "matches" => Self::FixMatches,
            "metadata" => Self::Metadata,
            "maintenance" => Self::Maintenance,
            "server" => Self::Server,
            "sync" => Self::Sync,
            _ if section.is_some() => Self::Overview,
            _ => return None,
        })
    }
}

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

#[derive(Clone)]
struct RemapResult {
    id: i64,
    kind: String,
    name: String,
    year: Option<String>,
    overview: String,
}

pub(crate) struct FixMatches {
    rows: Vec<MatchRow>,
    visible: Vec<usize>,
    attention: usize,
}

struct MatchRow {
    key: TitleKey,
    title: String,
    year: Option<u32>,
    poster: Option<std::path::PathBuf>,
    is_show: bool,
    manual: bool,
    state: u8, // 0 matched, 1 needs attention, 2 not matched
    detail: String,
    source: String,
    /// What Flux actually found on disk: the movie's file name, or the
    /// show's folder and episode count. Remapping changes what this maps to.
    origin: String,
}

/// Describes the files behind a title for the Fix matches list.
fn origin_label(is_show: bool, paths: &[&std::path::Path]) -> String {
    let name = |path: &std::path::Path| path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if !is_show {
        let Some(path) = paths.first() else { return String::new() };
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
        let season_dir = parent_name.starts_with("season") || parent_name.starts_with("series ") || parent_name == "specials"
            || parent_name.trim_start_matches('s').chars().all(|c| c.is_ascii_digit()) && !parent_name.is_empty();
        Some(if season_dir { parent.parent().map(name).unwrap_or_else(|| name(parent)) } else { name(parent) })
    });
    let count = paths.len();
    let episodes = format!("{count} episode file{}", if count == 1 { "" } else { "s" });
    match folder.filter(|f| !f.is_empty()) {
        Some(folder) => format!("{folder}/ · {episodes}"),
        None => episodes,
    }
}

/// The open "Remap" dialog for one title.
pub struct Remap {
    pub key: TitleKey,
    pub title: String,
    pub year: Option<u32>,
    pub is_show: bool,
    pub query: String,
    /// The file or folder being remapped, shown in the dialog.
    pub origin: String,
    manual: bool,
    results: Vec<RemapResult>,
    busy: bool,
    search_task: Option<gpui_kit::Task<()>>,
    pub message: Option<String>,
}

impl Remap {
    pub(crate) fn set_query(&mut self, query: String) {
        if self.query != query {
            self.query = query;
            self.search_task = None;
            self.busy = false;
            self.results.clear();
            self.message = None;
        }
    }
}

use crate::ui::button::Button;
use crate::ui::surface::{self, alpha, badge, body, caption, card, card_header, row, rows, Tone, PAD, STACK};

/// The settings select width.
const SELECT_W: f32 = 200.;

impl PlayerView {
    // MARK: Settings

    /// A Kit `Switch` bound to a preference. `flip` writes the new value.
    fn toggle(&self, id: &'static str, on: bool, cx: &mut Context<Self>, flip: impl Fn(&mut Self) + 'static) -> impl IntoElement {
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
        use gpui_kit::component::{select::{SelectEvent, SelectState}, IndexPath};
        use gpui_kit::component::input::{InputEvent, InputState};
        if self.sync_url_input.is_none() {
            let initial = self.sync_url.clone();
            let input = cx.new(|cx| InputState::new(window, cx).placeholder("https://sync.example.com"));
            input.update(cx, |input, cx| input.set_value(&initial, window, cx));
            let subscription = cx.subscribe_in(&input, window, |this, input, event: &InputEvent, _, cx| {
                if matches!(event, InputEvent::Change) {
                    this.sync_url = input.read(cx).value().to_string();
                }
            });
            self.select_subscriptions.push(subscription);
            self.sync_url_input = Some(input);
        }
        if self.server.inputs.is_none() {
            let initial_address = self.server.address.clone();
            let initial_code = self.server.code.clone();
            let initial_username = self.server.username.clone();
            let initial_password = self.server.password.clone();
            let address = cx.new(|cx| InputState::new(window, cx).placeholder("http://127.0.0.1:8765"));
            address.update(cx, |input, cx| input.set_value(&initial_address, window, cx));
            let code = cx.new(|cx| InputState::new(window, cx).placeholder("Pairing code"));
            code.update(cx, |input, cx| input.set_value(&initial_code, window, cx));
            let username = cx.new(|cx| InputState::new(window, cx).placeholder("Username"));
            username.update(cx, |input, cx| input.set_value(&initial_username, window, cx));
            let password = cx.new(|cx| InputState::new(window, cx).masked(true).placeholder("Password"));
            password.update(cx, |input, cx| input.set_value(&initial_password, window, cx));
            let subscription = cx.subscribe_in(&address, window, |this, input, event: &InputEvent, _, cx| {
                if matches!(event, InputEvent::Change) {
                    this.server.address = input.read(cx).value().to_string();
                }
            });
            self.select_subscriptions.push(subscription);
            let subscription = cx.subscribe_in(&code, window, |this, input, event: &InputEvent, _, cx| {
                if matches!(event, InputEvent::Change) {
                    this.server.code = input.read(cx).value().to_string();
                }
            });
            self.select_subscriptions.push(subscription);
            let subscription = cx.subscribe_in(&username, window, |this, input, event: &InputEvent, _, cx| {
                if matches!(event, InputEvent::Change) {
                    this.server.username = input.read(cx).value().to_string();
                }
            });
            self.select_subscriptions.push(subscription);
            let subscription = cx.subscribe_in(&password, window, |this, input, event: &InputEvent, _, cx| {
                if matches!(event, InputEvent::Change) {
                    this.server.password = input.read(cx).value().to_string();
                }
            });
            self.select_subscriptions.push(subscription);
            self.server.inputs = Some(ServerInputs { address, code, username, password });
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
        let token = cx.new(|cx| InputState::new(window, cx).masked(true).placeholder("Paste your TMDB API Read Access Token"));
        let subscription = cx.subscribe_in(&token, window, |this, input, event: &InputEvent, _, cx| match event {
            InputEvent::Change => this.token_draft = input.read(cx).value().to_string(),
            InputEvent::PressEnter { .. } => this.save_token(cx),
            _ => {}
        });
        self.token_input = Some(token);
        self.select_subscriptions.push(subscription);
        let pickers: [(&'static str, &'static str, &'static [(&'static str, &'static str)]); 4] = [
            ("subtitle_lang", "", &LANGUAGES),
            ("audio_lang", "", &LANGUAGES),
            ("metadata_language", "en-US", &METADATA_LANGUAGES),
            ("metadata_region", "US", &METADATA_REGIONS),
        ];
        for (setting, fallback, options) in pickers {
            let current = self.catalog.setting(setting).unwrap_or_else(|| fallback.into());
            let items: Vec<Choice> = options.iter().map(|(code, name)| Choice { code, name }).collect();
            let selected = items.iter().position(|choice| choice.code == current).map(IndexPath::new);
            let state = cx.new(|cx| SelectState::new(items, selected, window, cx));
            let subscription = cx.subscribe_in(&state, window, move |this, _, event: &SelectEvent<Vec<Choice>>, _, cx| {
                let SelectEvent::Confirm(Some(code)) = event else { return };
                this.catalog.set_setting(setting, code);
                if setting.starts_with("metadata_") {
                    this.metadata_message = "Refresh metadata to apply this to existing titles.".into();
                }
                cx.notify();
            });
            self.setting_selects.push((setting, state));
            self.select_subscriptions.push(subscription);
        }
    }

    /// Whether a preference picker holds focus; while its menu is open the
    /// Kit moves focus into the menu list. Used by the self-test.
    pub(crate) fn select_focused(&self, setting: &str, window: &Window, cx: &gpui_kit::App) -> bool {
        use gpui_kit::Focusable as _;
        self.setting_selects
            .iter()
            .find(|(name, _)| *name == setting)
            .is_some_and(|(_, state)| state.read(cx).focus_handle(cx).contains_focused(window, cx))
    }

    /// The Kit `Select` for a preference created by [`Self::ensure_setting_selects`].
    fn setting_select(&self, setting: &'static str) -> AnyElement {
        match self.setting_selects.iter().find(|(name, _)| *name == setting) {
            Some((_, state)) => gpui_kit::component::select::Select::new(state)
                .id(setting)
                .w(px(SELECT_W))
                .menu_max_h(px(320.))
                .accessibility_label(setting)
                .into_any_element(),
            None => div().into_any_element(),
        }
    }

    fn settings_card(&self, icon_name: Icon, title: &str, items: Vec<AnyElement>) -> impl IntoElement {
        card().child(card_header(Some(icon_name), title.to_string(), None, None)).children(rows(items))
    }

    fn setting_row(label: &str, control: impl IntoElement) -> AnyElement {
        row(label.to_string(), None, control).into_any_element()
    }

    fn run_metadata_job(&mut self, markers: bool, cx: &mut Context<Self>) {
        if self.metadata_busy {
            return;
        }
        self.metadata_busy = true;
        self.metadata_message = if markers { "Looking up markers…" } else { "Refreshing metadata…" }.into();
        cx.notify();
        let catalog = self.catalog.clone();
        let work = cx.background_spawn(async move {
            if markers {
                let (checked, found, failed) = crate::metadata::refresh_missing_markers(&catalog);
                if checked == 0 {
                    "No missing markers for titles matched to IMDb.".into()
                } else {
                    format!("Checked {checked} files. Found markers for {found}. Couldn’t check {failed}.")
                }
            } else {
                let (refreshed, unmatched, interrupted) = crate::metadata::refresh_metadata(&catalog, true);
                if interrupted {
                    format!("Refreshed {refreshed} titles before losing the connection to TMDB.")
                } else {
                    format!("Refreshed {refreshed} titles. {unmatched} couldn’t be matched.")
                }
            }
        });
        cx.spawn(async move |this, cx| {
            let message = work.await;
            this.update(cx, |this, cx| {
                this.metadata_busy = false;
                this.metadata_message = message;
                cx.notify();
            }).ok();
        }).detach();
    }

    pub(crate) fn render_settings_page(&self, window: &Window, cx: &mut Context<Self>) -> AnyElement {
        let compact = self.page_width() < 850.;
        let section = if self.screen == Screen::Libraries { SettingsSection::Libraries } else { self.settings_section };

        let content: AnyElement = match section {
            SettingsSection::Playback => {
                let subs_on = self.catalog.setting("subtitles_on").as_deref() != Some("no");
                let autoplay = self.catalog.setting("autoplay").as_deref() == Some("on");
                div()
                    .flex()
                    .flex_col()
                    .gap(px(STACK))
                    .child(self.settings_card(
                        Icon::Captions,
                        "Subtitles",
                        vec![
                            Self::setting_row("Turn on subtitles", self.toggle("set-subs-on", subs_on, cx, move |this| this.catalog.set_setting("subtitles_on", if subs_on { "no" } else { "yes" }))),
                            Self::setting_row("Preferred subtitle language", self.setting_select("subtitle_lang")),
                        ],
                    ))
                    .child(self.settings_card(Icon::AudioLines, "Audio language", vec![Self::setting_row("Preferred audio language", self.setting_select("audio_lang"))]))
                    .child(self.settings_card(
                        Icon::SkipForward,
                        "Episodes",
                        vec![
                            Self::setting_row("Autoplay next episode", self.toggle("set-autoplay", autoplay, cx, move |this| this.catalog.set_setting("autoplay", if autoplay { "off" } else { "on" }))),
                        ],
                    ))
                    .into_any_element()
            }
            SettingsSection::Metadata => self.render_metadata_settings(window, cx),
            SettingsSection::Overview => self.render_overview(cx),
            SettingsSection::FixMatches => self.render_fix_matches(window, cx),
            SettingsSection::Maintenance => self.render_maintenance(cx),
            SettingsSection::Server => self.render_server_settings(cx),
            SettingsSection::Libraries => self.render_libraries_settings(cx),
            SettingsSection::Sync => self.render_sync_settings(cx),
        };
        let heading = match section {
            SettingsSection::Playback => "Playback",
            SettingsSection::Libraries => "Libraries",
            SettingsSection::Metadata => "Metadata & episode markers",
            SettingsSection::Overview => "Overview",
            SettingsSection::FixMatches => "Fix matches",
            SettingsSection::Maintenance => "Maintenance & diagnostics",
            SettingsSection::Server => "Flux Server",
            SettingsSection::Sync => "Sync",
        };
        div()
            .when(section == SettingsSection::FixMatches, |el| el.h(self.viewport.height).min_h(px(440.)))
            .px(px(PAGE_X))
            .pt(px(86.))
            .pb(px(38.))
            .flex()
            .gap(px(if compact { 16. } else { 28. }))
            .when(compact, |el| el.flex_col())
            .child(self.render_settings_nav(section, compact, cx))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .min_h_0()
                    .flex()
                    .flex_col()
                    .gap(px(16.))
                    .child(crate::library_ui::section_title(heading))
                    .child(content)
                    .with_animation(SharedString::from(format!("settings-{section:?}")), MotionSpec::page().animation(), |el, t| el.relative().opacity(t).top(px(crate::ui::motion::PAGE_RISE * (1. - t)))),
            )
            .into_any_element()
    }

    // MARK: Sidebar

    fn render_settings_nav(&self, section: SettingsSection, compact: bool, cx: &mut Context<Self>) -> AnyElement {
        let item = |id: &'static str, label: &'static str, target: SettingsSection, cx: &mut Context<Self>| {
            let active = section == target;
            let fill = if active {
                crate::ui::interact::Fill::from_rest(theme::default_soft()).with_hover(theme::default_soft())
            } else {
                crate::ui::interact::Fill::from_rest(crate::ui::interact::clear()).with_hover(theme::default_soft())
            };
            div()
                .id(id)
                .relative()
                .child(crate::ui::interact::fill_layer(SharedString::from(format!("{id}-fill")), theme::RADIUS, fill))
                .h(px(32.))
                .px(px(12.))
                .flex()
                .items_center()
                .rounded(px(theme::RADIUS))
                .cursor_pointer()
                .text_size(px(13.))
                .when(active, |el| el.text_color(theme::foreground()).font_weight(gpui_kit::FontWeight::SEMIBOLD))
                .when(!active, |el| el.text_color(theme::muted()).font_weight(gpui_kit::FontWeight::MEDIUM))
                .child(label)
                .on_click(cx.listener(move |this, _, _, cx| {
                    if !active {
                        this.shell_scroll.set_offset(gpui_kit::point(px(0.), px(0.)));
                        this.open_select = None;
                    }
                    this.settings_section = target;
                    this.screen = Screen::Settings;
                    this.remap = None;
                    cx.notify();
                }))
                .interactive(SharedString::from(format!("{id}-feel")), move |el, p| {
                    if active { el } else { el.text_color(crate::ui::interact::mix(theme::muted(), theme::foreground(), p.hover)) }
                })
        };
        // Group headings outrank the 13px items they head: larger, bolder
        // and in full ink, so the sidebar reads as headings with choices.
        let group = |text: &'static str| {
            div().text_size(px(15.)).font_weight(gpui_kit::FontWeight::BOLD).text_color(theme::foreground()).px(px(12.)).pt(px(20.)).pb(px(6.)).child(text)
        };
        div()
            .flex_none()
            .flex()
            .gap(px(2.))
            .when(!compact, |el| el.w(px(184.)).flex_col())
            .when(compact, |el| el.flex_wrap())
            .when(!compact, |el| el.child(group("Settings").pt(px(0.))))
            .child(item("settings-overview", "Overview", SettingsSection::Overview, cx))
            .child(item("settings-playback", "Playback", SettingsSection::Playback, cx))
            .child(item("settings-sync", "Sync", SettingsSection::Sync, cx))
            .when(!compact, |el| el.child(group("Library")))
            .child(item("settings-libraries", "Libraries", SettingsSection::Libraries, cx))
            .child(item("settings-matches", "Fix matches", SettingsSection::FixMatches, cx))
            .child(item("settings-metadata", "Metadata & markers", SettingsSection::Metadata, cx))
            .when(!compact, |el| el.child(group("Server")))
            .when(self.server_enabled(), |el| el.child(item("settings-server", "Flux Server", SettingsSection::Server, cx)))
            .child(item("settings-maintenance", "Maintenance", SettingsSection::Maintenance, cx))
            .into_any_element()
    }

    // MARK: Overview

    pub(crate) fn install_update(&mut self, download: String, cx: &mut Context<Self>) {
        self.update_status = crate::updates::UpdateStatus::Installing;
        self.update_message = None;
        cx.notify();
        let work = cx.background_spawn(async move { crate::updates::install(&download) });
        cx.spawn(async move |view, cx| {
            let result = work.await;
            view.update(cx, |this, cx| match result {
                Ok(_) => {
                    this.update_status = crate::updates::UpdateStatus::Idle;
                    cx.quit();
                }
                Err(error) => {
                    this.update_status = crate::updates::UpdateStatus::Failed;
                    this.update_message = Some(error.to_string());
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    #[cfg_attr(test, allow(dead_code))]
    pub(crate) fn start_auto_update(&mut self, cx: &mut Context<Self>) {
        self.update_status = crate::updates::UpdateStatus::Checking;
        self.update_message = None;
        cx.notify();
        let work = cx.background_spawn(async { crate::updates::check() });
        cx.spawn(async move |view, cx| {
            let result = work.await;
            view.update(cx, |this, cx| match result {
                Ok(crate::updates::UpdateStatus::Available { download, .. }) => {
                    this.install_update(download, cx);
                }
                Ok(status) => {
                    this.update_status = status;
                    cx.notify();
                }
                Err(error) => {
                    this.update_status = crate::updates::UpdateStatus::Failed;
                    this.update_message = Some(error.to_string());
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    fn render_overview(&self, cx: &mut Context<Self>) -> AnyElement {
        use crate::updates::UpdateStatus;
        // One status and one action per state: the version badge always,
        // then either a result (up to date / available / failed) or a single
        // busy button while checking or installing.
        let checking = matches!(self.update_status, UpdateStatus::Checking);
        let installing = matches!(self.update_status, UpdateStatus::Installing);
        let status = match &self.update_status {
            UpdateStatus::Idle | UpdateStatus::Checking | UpdateStatus::Installing => None,
            UpdateStatus::Current => Some(("Up to date".to_string(), Tone::Success)),
            UpdateStatus::Available { version, .. } => Some((format!("Flux {version} available"), Tone::Accent)),
            UpdateStatus::Failed => Some((self.update_message.clone().unwrap_or_else(|| "Couldn’t update".into()), Tone::Danger)),
        };
        let download = match &self.update_status {
            UpdateStatus::Available { download, .. } => Some(download.clone()),
            _ => None,
        };
        let notes = match &self.update_status {
            UpdateStatus::Available { notes, .. } => {
                let summary = crate::updates::notes_summary(notes);
                (!summary.is_empty()).then_some(summary)
            }
            _ => None,
        };
        let action: AnyElement = if installing {
            Button::new("install-update", "Installing…").primary().build().loading(true).into_any_element()
        } else if let Some(url) = download {
            Button::new("install-update", "Update now")
                .primary()
                .build()
                .on_click(cx.listener(move |this, _, _, cx| this.install_update(url.clone(), cx)))
                .into_any_element()
        } else {
            let label = match self.update_status {
                UpdateStatus::Checking => "Checking…",
                UpdateStatus::Failed => "Try again",
                _ => "Check for updates",
            };
            Button::new("check-update", label)
                .build()
                .loading(checking)
                .on_click(cx.listener(|this, _, _, cx| {
                    if matches!(this.update_status, UpdateStatus::Checking) {
                        return;
                    }
                    this.update_status = UpdateStatus::Checking;
                    this.update_message = None;
                    cx.notify();
                    let check = cx.background_spawn(async { crate::updates::check().unwrap_or(UpdateStatus::Failed) });
                    cx.spawn(async move |this, cx| {
                        let status = check.await;
                        this.update(cx, |this, cx| {
                            this.update_status = status;
                            cx.notify();
                        })
                        .ok();
                    })
                    .detach();
                }))
                .into_any_element()
        };
        let actions = div()
            .flex()
            .items_center()
            .gap(px(8.))
            .when_some(status, |el, (text, tone)| el.child(surface::status(text, tone)))
            .child(action);
        let updates = card()
            .child(card_header(
                Some(Icon::FluxLogo),
                "Flux app updates",
                None,
                Some(div().flex().items_center().gap(px(8.)).child(surface::status(format!("v{}", crate::updates::version()), Tone::Neutral)).child(actions).into_any_element()),
            ))
            .when_some(notes, |el, notes| {
                el.child(
                    div()
                        .id("update-notes")
                        .max_h(px(132.))
                        .overflow_y_scroll()
                        .px(px(PAD))
                        .py(px(12.))
                        .flex()
                        .flex_col()
                        .gap(px(3.))
                        .child(div().text_size(px(11.)).font_weight(gpui_kit::FontWeight::SEMIBOLD).text_color(theme::muted()).child("What's new"))
                        .child(caption(notes)),
                )
            });

        let connected = crate::metadata::token(&self.catalog).is_some();
        let scanning = self.catalog.status.lock().running;
        let library_count = self.libraries.len();
        let unavailable = self.libraries.iter().flat_map(|library| library.roots.iter()).filter(|root| !root.available).count();
        // Four equal soft cells, each one line: icon, label, then the value
        // right beside it.
        let tile = |value: String, label: &'static str, name: Icon, tone: Option<Hsla>| {
            div()
                .flex_1()
                .min_w(px(150.))
                .h(px(52.))
                .px(px(PAD))
                .flex()
                .items_center()
                .gap(px(8.))
                .rounded(px(theme::RADIUS_LG))
                .bg(theme::surface_secondary())
                .child(icon(name, 15., theme::muted()))
                .child(div().text_size(px(13.)).font_weight(gpui_kit::FontWeight::MEDIUM).text_color(theme::muted()).child(label))
                .child(div().text_size(px(15.)).font_weight(gpui_kit::FontWeight::BOLD).text_color(tone.unwrap_or_else(theme::foreground)).child(value))
        };
        let tiles = div()
            .flex()
            .flex_wrap()
            .gap(px(8.))
            .px(px(PAD))
            .pb(px(PAD))
            .child(tile(self.movies().len().to_string(), "Movies", Icon::Film, None))
            .child(tile(self.shows().len().to_string(), "TV shows", Icon::Tv, None))
            .child(tile(library_count.to_string(), "Libraries", Icon::Library, None))
            .child(tile(
                if connected { "On".into() } else { "Off".into() },
                "TMDB metadata",
                Icon::WandSparkles,
                Some(if connected { theme::success() } else { theme::muted() }),
            ));
        let (status_text, status_tone) = if scanning {
            ("Scanning your folders…".to_string(), Tone::Accent)
        } else if library_count == 0 {
            ("No folders yet".to_string(), Tone::Neutral)
        } else if unavailable > 0 {
            (format!("{unavailable} folder{} offline", if unavailable == 1 { "" } else { "s" }), Tone::Warning)
        } else {
            ("Ready".to_string(), Tone::Success)
        };
        let actions = div()
            .flex()
            .items_center()
            .gap(px(8.))
            .child(surface::status(status_text, status_tone))
            .child({ let b = Button::new("overview-libraries", if library_count == 0 { "Add a folder" } else { "Manage libraries" }).icon(Icon::FolderPlus); if library_count == 0 { b.primary() } else { b } }.build().on_click(cx.listener(|this, _, window, cx| {
                this.settings_section = SettingsSection::Libraries;
                if this.libraries.is_empty() {
                    this.add_library_open = true;
                    this.library_error = None;
                    window.focus(&this.focus_handle(), cx);
                }
                cx.notify();
            })));
        let mut summary = card().child(card_header(
            Some(Icon::Monitor),
            "This Mac",
            None,
            Some(actions.into_any_element()),
        )).child(tiles);
        if !connected {
            summary = summary.child(
                div()
                    .px(px(PAD))
                    .py(px(12.))
                    .flex()
                    .items_center()
                    .gap(px(12.))
                    .child(div().flex_1().min_w_0().text_size(px(13.)).font_weight(gpui_kit::FontWeight::MEDIUM).text_color(theme::foreground()).child("TMDB metadata is off"))
                    .child(Button::new("overview-metadata", "Set up metadata").build().on_click(cx.listener(|this, _, _, cx| {
                        this.settings_section = SettingsSection::Metadata;
                        cx.notify();
                    }))),
            );
        }
        div()
            .flex()
            .flex_col()
            .gap(px(STACK))
            .child(updates)
            .child(summary)
            .child(self.render_server_switch(true, cx))
            .into_any_element()
    }

    // MARK: Flux Server switch

    /// Whether Flux Server is turned on: the switch is on, or a server is
    /// already connected (a saved session from before the switch existed).
    pub(crate) fn server_enabled(&self) -> bool {
        self.server.client.is_some() || self.catalog.setting("server_enabled").as_deref() == Some("on")
    }

    fn set_server_enabled(&mut self, on: bool, cx: &mut Context<Self>) {
        self.catalog.set_setting("server_enabled", if on { "on" } else { "off" });
        if !on {
            if self.server.client.is_some() {
                self.server_disconnect(cx);
            }
            if self.settings_section == SettingsSection::Server {
                self.settings_section = SettingsSection::Overview;
            }
        }
        cx.notify();
    }

    /// The Flux Server card: a switch that adds the server to Settings. On
    /// the overview, a server that is switched on but not connected asks to
    /// be connected.
    fn render_server_switch(&self, overview: bool, cx: &mut Context<Self>) -> AnyElement {
        let enabled = self.server_enabled();
        let connected = self.server.client.is_some();
        let switch = gpui_kit::component::switch::Switch::new("server-enabled")
            .cursor_pointer()
            .checked(enabled)
            .accessibility_label("Use a Flux Server")
            .on_change(cx.listener(|this, on: &bool, _, cx| this.set_server_enabled(*on, cx)));
        let status = match (enabled, connected) {
            (_, true) => Some(surface::status("Connected", Tone::Success)),
            (true, false) => Some(surface::status("Not connected", Tone::Neutral)),
            (false, _) => None,
        };
        let trailing = div().flex().items_center().gap(px(10.)).children(status).child(switch);
        let mut card = card().child(card_header(Some(Icon::Server), "Flux Server", None, Some(trailing.into_any_element())));
        if overview && enabled {
            let (text, label, primary) = if connected {
                ("Server settings", "Manage server", false)
            } else {
                ("No server connected yet", "Connect a server", true)
            };
            let button = Button::new("overview-server", label).icon(if connected { Icon::Server } else { Icon::Plus });
            let button = if primary { button.primary() } else { button };
            card = card.child(
                div()
                    .px(px(PAD))
                    .py(px(12.))
                    .flex()
                    .items_center()
                    .gap(px(12.))
                    .child(div().flex_1().min_w_0().text_size(px(13.)).font_weight(gpui_kit::FontWeight::MEDIUM).text_color(theme::foreground()).child(text))
                    .child(button.build().on_click(cx.listener(|this, _, _, cx| {
                        this.settings_section = SettingsSection::Server;
                        this.shell_scroll.set_offset(gpui_kit::point(px(0.), px(0.)));
                        cx.notify();
                    }))),
            );
        }
        card.into_any_element()
    }

    /// Looks for Flux Servers advertising on the local network (Bonjour).
    fn server_scan(&mut self, cx: &mut Context<Self>) {
        if self.server.scanning {
            return;
        }
        self.server.scanning = true;
        self.server.scanned = true;
        cx.notify();
        let work = cx.background_spawn(async move { crate::discovery::scan(std::time::Duration::from_secs(3)) });
        cx.spawn(async move |view, cx| {
            let found = work.await;
            view.update(cx, |this, cx| {
                this.server.scanning = false;
                this.server.discovered = found;
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// The servers found on this network, as buttons that fill in the address.
    fn render_discovered(&self, cx: &mut Context<Self>) -> AnyElement {
        let refresh = Button::icon_only("server-scan", Icon::Refresh)
            .build()
            .on_click(cx.listener(|this, _, _, cx| this.server_scan(cx)));
        let mut row = div().flex().flex_wrap().items_center().justify_end().gap(px(8.));
        if self.server.discovered.is_empty() {
            row = row.child(caption(if self.server.scanning { "Searching…" } else { "None found" }));
        }
        for (index, server) in self.server.discovered.iter().enumerate() {
            let address = server.address.clone();
            let selected = self.server.address.trim() == address;
            let button = Button::new(format!("server-found-{index}"), server.name.clone()).icon(Icon::Server);
            let button = if selected { button.primary() } else { button };
            row = row.child(button.build().on_click(cx.listener(move |this, _, window, cx| {
                this.server.address = address.clone();
                if let Some(inputs) = &this.server.inputs {
                    inputs.address.update(cx, |input, cx| input.set_value(&address, window, cx));
                }
                cx.notify();
            })));
        }
        row.child(refresh).into_any_element()
    }

    // MARK: Libraries

    fn server_connect(&mut self, cx: &mut Context<Self>) {
        if self.server.busy {
            return;
        }
        let address = self.server.address.trim().to_string();
        let code = self.server.code.trim().to_string();
        let username = self.server.username.trim().to_string();
        let password = self.server.password.clone();
        let mode = self.server.auth_mode;
        if address.is_empty() {
            self.server.error = Some("Enter the server address.".into());
            cx.notify();
            return;
        }
        if mode == 0 && code.is_empty() {
            self.server.error = Some("Enter the pairing code.".into());
            cx.notify();
            return;
        }
        if mode == 1 && (username.is_empty() || password.is_empty()) {
            self.server.error = Some("Enter the username and password.".into());
            cx.notify();
            return;
        }
        self.server.busy = true;
        self.server.error = None;
        self.server.pending_certificate = None;
        self.server.status = "Connecting…".into();
        cx.notify();
        let trusted = self.server.trusted_certificate.clone();
        let work = cx.background_spawn(async move {
            let mut session = if mode == 0 {
                server_client::pair(&address, &code)
            } else {
                server_client::login(&address, &username, &password)
            }?;
            session.certificate = trusted.map(|certificate| certificate.pem());
            let client = ServerClient::new(session.clone());
            let (home, cards) = server_ui::fetch_catalog(&client)?;
            let mut artwork = std::collections::HashMap::new();
            server_ui::download_catalog_art(&client, &cards, &mut artwork);
            Ok::<_, server_client::ServerError>((session, home, cards, artwork))
        });
        cx.spawn(async move |view, cx| {
            let result = work.await;
            view.update(cx, |this, cx| {
                this.server.busy = false;
                match result {
                    Ok((session, home, cards, artwork)) => {
                        if let Err(error) = session.save() {
                            this.server.error = Some(error.to_string());
                        }
                        this.server.address = session.address.clone();
                        this.server.client = Some(ServerClient::new(session.clone()));
                        this.server.home = Some(home);
                        this.server.cards = cards;
                        this.server.artwork = artwork;
                        this.server.episodes.clear();
                        this.server.status = format!("Connected to {}", session.address);
                        this.server.filter = server_ui::SOURCE_ALL;
                        this.apply_server_cards();
                    }
                    Err(error) => {
                        this.server.status = "Not connected".into();
                        this.server.pending_certificate = error.certificate;
                        this.server.error = Some(error.message);
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    pub(crate) fn server_refresh_catalog(&mut self, cx: &mut Context<Self>) {
        let Some(client) = self.server.client.clone() else {
            return;
        };
        self.server.busy = true;
        self.server.error = None;
        self.server.status = "Refreshing server library…".into();
        cx.notify();
        let work = cx.background_spawn(async move {
            let result = server_ui::fetch_catalog(&client)?;
            let mut artwork = std::collections::HashMap::new();
            server_ui::download_catalog_art(&client, &result.1, &mut artwork);
            Ok::<_, server_client::ServerError>((result.0, result.1, artwork))
        });
        cx.spawn(async move |view, cx| {
            let result = work.await;
            view.update(cx, |this, cx| {
                this.server.busy = false;
                match result {
                    Ok((home, cards, artwork)) => {
                        this.server.home = Some(home);
                        this.server.cards = cards;
                        this.server.artwork = artwork;
                        this.server.episodes.clear();
                        this.server.status = "Connected".into();
                        this.apply_server_cards();
                    }
                    Err(error) => {
                        if error.unauthorized {
                            ServerSession::clear();
                            this.server.client = None;
                            this.server.cards.clear();
                            this.server.episodes.clear();
                            this.server_items.clear();
                            this.server.filter = server_ui::SOURCE_LOCAL;
                            this.refresh_display_items();
                            this.server.status = "Signed out".into();
                        }
                        this.server.error = Some(error.message);
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn apply_server_cards(&mut self) {
        let server_id = self
            .server
            .client
            .as_ref()
            .map(|client| client.session.server_id.clone())
            .unwrap_or_default();
        let mut items: Vec<crate::catalog::Item> = self
            .server
            .cards
            .iter()
            .map(|card| server_ui::card_to_item(&server_id, card, &self.server.artwork))
            .collect();
        for episodes in self.server.episodes.values() {
            for card in episodes {
                let item = server_ui::card_to_item(&server_id, card, &self.server.artwork);
                if !items.iter().any(|existing| existing.path == item.path) {
                    items.push(item);
                }
            }
        }
        self.server_items = items;
        self.rebuild_server_meta();
        self.refresh_display_items();
    }

    pub(crate) fn rebuild_server_meta(&mut self) {
        let server_id = self
            .server
            .client
            .as_ref()
            .map(|client| client.session.server_id.clone())
            .unwrap_or_default();
        let cards = self.server.cards.clone();
        for card in cards {
            if card.is_episode() {
                continue;
            }
            let path = server_ui::card_path(&server_id, &card);
            let key = if card.is_series() {
                TitleKey::Show(card.name.to_lowercase())
            } else {
                TitleKey::Movie(path.clone())
            };
            if self.metas.contains_key(&key) {
                continue;
            }
            let item = self.server_items.iter().find(|item| item.path == path);
            self.metas.insert(
                key,
                crate::catalog::TitleMeta {
                    tmdb_id: card.tmdb_id.unwrap_or(0),
                    kind: if card.is_series() { "tv".into() } else { "movie".into() },
                    name: card.name.clone(),
                    overview: card.overview.clone(),
                    year: card.year,
                    rating: card.rating,
                    runtime: card.runtime,
                    certification: card.certification.clone(),
                    genres: card.genres.clone(),
                    cast: Vec::new(),
                    poster: item.and_then(|item| item.poster.clone()),
                    backdrop: item.and_then(|item| item.backdrop.clone()),
                    logo: None,
                    imdb_id: None,
                    manual: false,
                    matched: true,
                },
            );
        }
    }

    pub(crate) fn fetch_server_episodes(&mut self, remote: crate::catalog::ServerRef, cx: &mut Context<Self>) {
        if remote.kind != "series" || self.server.episodes.contains_key(&remote.public_id) {
            return;
        }
        let Some(client) = self.server.client.clone() else {
            return;
        };
        self.server.episodes.insert(remote.public_id.clone(), Vec::new());
        let id = remote.public_id.clone();
        let work = cx.background_spawn(async move { client.detail(&id) });
        cx.spawn(async move |view, cx| {
            let result = work.await;
            view.update(cx, |this, cx| {
                match result {
                    Ok(detail) => {
                        let server_id = remote.server_id.clone();
                        let episodes = detail.episodes.clone().unwrap_or_default();
                        let items = server_ui::detail_episode_items(
                            &server_id,
                            &detail,
                            &this.server.artwork,
                        );
                        this.server
                            .episodes
                            .insert(remote.public_id.clone(), episodes);
                        for item in items {
                            if !this
                                .server_items
                                .iter()
                                .any(|existing| existing.path == item.path)
                            {
                                this.server_items.push(item);
                            }
                        }
                        this.rebuild_server_meta();
                        this.refresh_display_items();
                    }
                    Err(error) => {
                        this.server.episodes.remove(&remote.public_id);
                        this.server.error = Some(error.message);
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn server_disconnect(&mut self, cx: &mut Context<Self>) {
        ServerSession::clear();
        self.server.client = None;
        self.server.home = None;
        self.server.cards.clear();
        self.server.episodes.clear();
        self.server_items.clear();
        self.server.filter = server_ui::SOURCE_LOCAL;
        self.server.status = "Not connected".into();
        self.server.error = None;
        self.refresh_display_items();
        cx.notify();
    }

    pub(crate) fn server_set_filter(&mut self, filter: u8, cx: &mut Context<Self>) {
        self.server.filter = filter;
        self.refresh_display_items();
        cx.notify();
    }

    // MARK: Sync

    /// Flux Sync: the default server (the hosted service, or the connected
    /// Flux Server) or a custom one, a browser sign-in that shows the code
    /// and the link to copy, then status and controls. See `sync.rs`.
    fn render_sync_settings(&self, cx: &mut Context<Self>) -> AnyElement {
        use crate::sync::Phase;
        let status = self.sync.status();
        let error = status.error.clone().map(|e| div().text_size(px(12.)).text_color(theme::danger()).child(e).into_any_element());
        let copy = |id: &'static str, label: &'static str, text: String| {
            Button::new(id, label).small().build().on_click(cx.listener(move |_, _, _, cx| {
                cx.write_to_clipboard(gpui_kit::ClipboardItem::new_string(text.clone()));
            }))
        };
        let hosted = crate::sync::hosted_url();
        let default_label = match (&self.sync_default, &hosted) {
            (Some(default), Some(hosted)) if default == hosted => "Flux Sync",
            (Some(_), _) => "This Flux Server",
            _ => "Default",
        };
        let mut items: Vec<AnyElement> = Vec::new();
        match status.phase {
            Phase::Off => {
                let custom = self.sync_custom || self.sync_default.is_none();
                let choice = div()
                    .flex()
                    .gap(px(8.))
                    .when_some(self.sync_default.clone(), |el, _| {
                        el.child(Button::new("sync-server-default", default_label).icon(Icon::Server).selected(!custom).build().on_click(
                            cx.listener(|this, _, _, cx| {
                                this.sync_custom = false;
                                cx.notify();
                            }),
                        ))
                    })
                    .child(Button::new("sync-server-custom", "Custom server").icon(Icon::Cog).selected(custom).build().on_click(cx.listener(
                        |this, _, _, cx| {
                            this.sync_custom = true;
                            cx.notify();
                        },
                    )));
                items.push(Self::setting_row("Sync server", choice));
                if custom {
                    let field = match &self.sync_url_input {
                        Some(input) => gpui_kit::component::input::Input::new(input).aria_label("Sync server address").w(px(SELECT_W + 80.)).into_any_element(),
                        None => div().into_any_element(),
                    };
                    items.push(Self::setting_row("Address", field));
                } else if let Some(default) = &self.sync_default {
                    items.push(Self::setting_row("Address", caption(default.trim_start_matches("https://").to_string())));
                }
                let ready = !custom || !self.sync_url.trim().is_empty();
                let sign_in = Button::new("sync-sign-in", "Sign in").primary().build().on_click(cx.listener(|this, _, _, cx| {
                    let target = if this.sync_custom || this.sync_default.is_none() {
                        this.sync_url.clone()
                    } else {
                        this.sync_default.clone().unwrap_or_default()
                    };
                    this.sync.link(&target);
                    cx.notify();
                }));
                items.push(Self::setting_row(
                    "Account",
                    div().flex().items_center().gap(px(10.)).when(ready, |el| el.child(sign_in)).when(!ready, |el| el.child(caption("Enter the server address first"))),
                ));
                items.push(
                    caption("You get a short code and a link to approve it in any browser. Change the server here at any time; to run your own, see the Flux Sync self-hosting guide.")
                        .into_any_element(),
                );
            }
            Phase::Linking => match status.link.clone() {
                None => items.push(Self::setting_row("Sign-in", caption("Connecting…"))),
                Some(link) => {
                    let page = link.url.clone();
                    items.push(Self::setting_row(
                        "1 · Open on any device",
                        div()
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .child(body(link.page.clone()))
                            .child(copy("sync-copy-link", "Copy link", link.url.clone()))
                            .child(Button::new("sync-open", "Open").small().primary().build().on_click(cx.listener(move |_, _, _, cx| cx.open_url(&page)))),
                    ));
                    items.push(Self::setting_row(
                        "2 · Sign in, then enter",
                        div()
                            .flex()
                            .items_center()
                            .gap(px(10.))
                            .child(
                                div()
                                    .text_size(px(24.))
                                    .font_weight(gpui_kit::FontWeight::BOLD)
                                    .font_family("Menlo")
                                    .text_color(theme::foreground())
                                    .child(link.code.clone()),
                            )
                            .child(copy("sync-copy-code", "Copy code", link.code.clone())),
                    ));
                    let minutes = ((link.expires_at - crate::sync::now_ms()) / 60_000).max(1);
                    items.push(Self::setting_row(
                        "Waiting for approval",
                        div()
                            .flex()
                            .items_center()
                            .gap(px(10.))
                            .child(caption(format!("Code expires in about {minutes} min")))
                            .child(Button::new("sync-cancel", "Cancel").small().build().on_click(cx.listener(|this, _, _, cx| {
                                this.sync.cancel_link();
                                cx.notify();
                            }))),
                    ));
                }
            },
            phase => {
                let (label, tone) = match phase {
                    Phase::Syncing => ("Syncing…", Tone::Neutral),
                    Phase::Offline => ("Offline", Tone::Warning),
                    Phase::Error => ("Will retry", Tone::Warning),
                    Phase::SignedOut => ("Signed out", Tone::Danger),
                    _ => ("Up to date", Tone::Success),
                };
                items.push(Self::setting_row("Status", badge(label, tone)));
                if let Some(url) = status.url.clone() {
                    let name = if self.sync_default.as_deref() == Some(url.as_str()) { default_label.to_string() } else { "Custom server".to_string() };
                    items.push(Self::setting_row(
                        "Server",
                        div()
                            .flex()
                            .items_center()
                            .gap(px(10.))
                            .child(body(format!("{name} · {}", url.trim_start_matches("https://"))))
                            .child(Button::new("sync-change-server", "Change").small().build().on_click(cx.listener(|this, _, _, cx| {
                                // Signs this Mac out of the current server; local data stays.
                                this.sync.sign_out();
                                this.sync_custom = true;
                                cx.notify();
                            }))),
                    ));
                }
                items.push(Self::setting_row("Last synced", body(match status.last_sync_at {
                    Some(at) => crate::sync::since(at),
                    None => "Never".into(),
                })));
                if status.pending > 0 {
                    items.push(Self::setting_row("Waiting to sync", body(format!("{} change{}", status.pending, if status.pending == 1 { "" } else { "s" }))));
                }
                let signed_out = phase == Phase::SignedOut;
                let again = status.url.clone().unwrap_or_default();
                let buttons = div()
                    .flex()
                    .gap(px(8.))
                    .when(signed_out, |el| {
                        el.child(Button::new("sync-sign-in-again", "Sign in again").primary().build().on_click(cx.listener(move |this, _, _, cx| {
                            this.sync.link(&again);
                            cx.notify();
                        })))
                    })
                    .when(!signed_out, |el| {
                        el.child(Button::new("sync-now", "Sync now").icon(Icon::Refresh).build().on_click(cx.listener(|this, _, _, cx| {
                            this.sync.sync_now();
                            cx.notify();
                        })))
                    })
                    .child(Button::new("sync-sign-out", "Sign out").build().on_click(cx.listener(|this, _, _, cx| {
                        this.sync.sign_out();
                        cx.notify();
                    })));
                items.push(Self::setting_row("Controls", buttons.into_any_element()));
            }
        }
        if let Some(error) = error {
            items.push(error);
        }
        self.settings_card(Icon::Refresh, "Watch progress, lists and ratings", items).into_any_element()
    }

    fn render_server_settings(&self, cx: &mut Context<Self>) -> AnyElement {
        if !self.server_enabled() {
            return card()
                .child(
                    crate::ui::empty::EmptyState::new(Icon::Server, "Flux Server is off")
                        .body("Turn it on to connect this Mac to a Flux Server and watch its titles here.")
                        .action(Button::new("server-turn-on", "Turn on Flux Server").primary().build().on_click(cx.listener(|this, _, _, cx| this.set_server_enabled(true, cx))))
                        .section(),
                )
                .into_any_element();
        }
        let page = self.render_server_details(cx);
        div().flex().flex_col().gap(px(STACK)).child(self.render_server_switch(false, cx)).child(page).into_any_element()
    }

    fn render_server_details(&self, cx: &mut Context<Self>) -> AnyElement {
        let connected = self.server.client.is_some();
        let inputs = self.server.inputs.as_ref();
        let field = |entity: Option<&gpui_kit::Entity<gpui_kit::component::input::InputState>>, secret: bool| {
            match entity {
                // Rows keep their control at its own width, so a field needs
                // a fixed one (flex_1 inside a flex_none slot collapses to 0).
                Some(input) => gpui_kit::component::input::Input::new(input)
                    .when(secret, |input| input.mask_toggle())
                    .aria_label("Server field")
                    .w(px(SELECT_W + 80.))
                    .into_any_element(),
                None => div().into_any_element(),
            }
        };
        if connected {
            let address = self.server.address.clone();
            let username = self
                .server
                .client
                .as_ref()
                .map(|client| client.session.user.username.clone())
                .unwrap_or_default();
            let count = self.server_items.len();
            let buttons = div()
                .flex()
                .gap(px(8.))
                .child(
                    Button::new(
                        "server-refresh",
                        if self.server.busy { "Refreshing…" } else { "Refresh" },
                    )
                    .icon(Icon::Refresh)
                    .build()
                    .on_click(cx.listener(|this, _, _, cx| this.server_refresh_catalog(cx))),
                )
                .child(
                    Button::new("server-disconnect", "Disconnect")
                        .build()
                        .on_click(cx.listener(|this, _, _, cx| this.server_disconnect(cx))),
                );
            let source = crate::ui::controls::segmented(
                "server-source",
                [("All", None), ("This Mac", None), ("Flux Server", None)],
                self.server.filter as usize,
                {
                    let view = cx.entity().downgrade();
                    move |index, _, cx| {
                        view.update(cx, |this, cx| {
                            this.server_set_filter(index as u8, cx);
                        })
                        .ok();
                    }
                },
            );
            return div()
                .flex()
                .flex_col()
                .gap(px(STACK))
                .child(self.settings_card(
                    Icon::Server,
                    "Connection",
                    vec![
                        Self::setting_row(
                            "Status",
                            div()
                                .flex()
                                .items_center()
                                .gap(px(8.))
                                .child(badge("Connected", Tone::Success))
                                .child(badge(format!("{count} titles"), Tone::Neutral)),
                        ),
                        Self::setting_row("Server", body(address)),
                        Self::setting_row("Account", body(username)),
                        Self::setting_row("Controls", buttons.into_any_element()),
                        Self::setting_row("Library source", source.into_any_element()),
                    ],
                ))
                .into_any_element();
        }

        let address = field(inputs.map(|inputs| &inputs.address), false);
        let code = field(inputs.map(|inputs| &inputs.code), false);
        let username = field(inputs.map(|inputs| &inputs.username), false);
        let password = field(inputs.map(|inputs| &inputs.password), true);
        let auth = crate::ui::controls::segmented(
            "server-auth",
            [("Pairing code", None), ("Account", None)],
            self.server.auth_mode as usize,
            {
                let view = cx.entity().downgrade();
                move |index, _, cx| {
                    view.update(cx, |this, cx| {
                        this.server.auth_mode = index as u8;
                        cx.notify();
                    })
                    .ok();
                }
            },
        );
        let secret = if self.server.auth_mode == 0 {
            code
        } else {
            div()
                .flex()
                .flex_col()
                .gap(px(8.))
                .child(username)
                .child(password)
                .into_any_element()
        };
        let connect = Button::new(
            "server-connect",
            if self.server.busy { "Connecting…" } else { "Connect" },
        )
        .icon(Icon::Play)
        .primary()
        .build()
        .on_click(cx.listener(|this, _, _, cx| this.server_connect(cx)));
        let error = self
            .server
            .error
            .clone()
            .map(|error| caption(error).text_color(theme::danger()).into_any_element());
        div()
            .flex()
            .flex_col()
            .gap(px(STACK))
            .child(self.settings_card(
                Icon::Server,
                "Connection",
                vec![
                    Self::setting_row("On this network", self.render_discovered(cx)),
                    Self::setting_row("Server address", address),
                    Self::setting_row("Sign in with", auth.into_any_element()),
                    Self::setting_row(if self.server.auth_mode == 0 { "Pairing code" } else { "Account" }, secret),
                ]
                .into_iter()
                .chain(self.render_certificate_row(cx))
                .chain([
                    div()
                        .flex()
                        .items_center()
                        .justify_end()
                        .gap(px(12.))
                        .child(div().flex_1().min_w_0().children(error))
                        .child(connect)
                        .into_any_element(),
                ])
                .collect(),
            ))
            .into_any_element()
    }

    /// Shown when the server presented its own LAN certificate: the user
    /// compares the fingerprint with the one in Flux Server, then trusts it.
    fn render_certificate_row(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let certificate = self.server.pending_certificate.clone()?;
        let fingerprint = certificate.fingerprint.clone();
        let (first, second) = fingerprint.split_at(fingerprint.len().min(48));
        let trust = Button::new("server-trust", "Trust and connect")
            .icon(Icon::Server)
            .primary()
            .build()
            .on_click(cx.listener(move |this, _, _, cx| {
                crate::server_trust::trust(certificate.clone());
                this.server.trusted_certificate = Some(certificate.clone());
                this.server.pending_certificate = None;
                this.server_connect(cx);
            }));
        Some(Self::setting_row(
            "Certificate",
            div()
                .flex()
                .flex_col()
                .items_end()
                .gap(px(8.))
                .child(caption(first.to_string()).font_family("Menlo"))
                .child(caption(second.trim_start_matches(':').to_string()).font_family("Menlo"))
                .child(trust)
                .into_any_element(),
        ))
    }

    fn render_libraries_settings(&self, cx: &mut Context<Self>) -> AnyElement {
        let status = self.catalog.status.lock().clone();
        let actions = div()
            .flex()
            .gap(px(8.))
            .child(Button::new("lib-scan-all", if status.running { "Scanning…" } else { "Rescan all" }).icon(Icon::Refresh).build().on_click(cx.listener(|this, _, _, cx| {
                this.catalog.scan(None, false);
                cx.notify();
            })))
            .child(Button::new("add-library", "Add library").icon(Icon::FolderPlus).primary().build().on_click(cx.listener(|this, _, window, cx| {
                this.add_library_open = true;
                this.library_error = None;
                window.focus(&this.focus_handle(), cx);
                cx.notify();
            })));
        let header = card_header(Some(Icon::Library), "On this Mac", None, Some(actions.into_any_element()));
        let mut card = card().flex().flex_col().child(header);
        if self.libraries.is_empty() {
            card = card.child(div().child(
                crate::ui::empty::EmptyState::new(Icon::Library, "No libraries yet").body("Add a Movies or TV folder to start building your library.").section(),
            ));
        }
        for library in &self.libraries {
            let id = library.id;
            let auto = library.auto_refresh;
            let kind_icon = if library.kind == crate::catalog::LibraryKind::Shows { Icon::Tv } else { Icon::Film };
            let paths = div().flex().flex_col().gap(px(3.)).children(library.roots.iter().map(|root| {
                let root_id = root.id;
                div()
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .child(div().min_w_0().truncate().font_family("Menlo").text_size(px(11.)).text_color(if root.available { theme::muted() } else { theme::warning() }).child(root.path.display().to_string()))
                    .when(!root.available, |el| el.child(div().flex_none().text_size(px(11.)).text_color(theme::warning()).child("Unavailable")))
                    .when(library.roots.len() > 1, |el| {
                        el.child(
                            div()
                                .id(SharedString::from(format!("root-remove-{root_id}")))
                                .flex_none()
                                .cursor_pointer()
                                .child(icon(Icon::Close, 12., theme::muted()))
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.catalog.remove_root(root_id);
                                    this.reload_catalog(cx);
                                    cx.notify();
                                })),
                        )
                    })
            }));
            card = card.child(
                div()
                    .px(px(PAD))
                    .py(px(12.))
                    .flex()
                    .items_center()
                    .gap(px(12.))
                    .child(surface::icon_tile(kind_icon, 36.))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .flex()
                            .flex_col()
                            .gap(px(2.))
                            .child(surface::title(library.name.clone()))
                            .child(paths),
                    )
                    .child(
                        div()
                            .flex_none()
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .child(div().min_w(px(24.)).mr(px(6.)).text_size(px(13.)).font_weight(gpui_kit::FontWeight::SEMIBOLD).text_color(theme::muted()).child(library.item_count.to_string()))
                            .child(
                                badge(if auto { "Auto-refresh on" } else { "Auto-refresh off" }, if auto { Tone::Success } else { Tone::Neutral })
                                    .id(SharedString::from(format!("lib-auto-{id}")))
                                    .cursor_pointer()
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.catalog.set_auto_refresh(id, !auto);
                                        this.reload_catalog(cx);
                                        cx.notify();
                                    })),
                            )
                            .child(Button::icon_only(format!("lib-root-{id}"), Icon::FolderPlus).build().on_click(cx.listener(move |this, _, window, cx| this.add_root(id, window, cx))))
                            .child(Button::icon_only(format!("lib-scan-{id}"), Icon::Refresh).build().on_click(cx.listener(move |this, _, _, cx| {
                                this.catalog.scan(Some(id), false);
                                cx.notify();
                            })))
                            .child(Button::icon_only(format!("lib-remove-{id}"), Icon::Trash).danger_hover().build().on_click(cx.listener(move |this, _, _, cx| {
                                this.catalog.remove_library(id);
                                this.reload_catalog(cx);
                                cx.notify();
                            }))),
                    ),
            );
        }
        let scan_line = if status.running {
            Some(format!("Scanning {} — {} files checked, {} new", status.library.clone().unwrap_or_default(), status.scanned, status.added))
        } else {
            status.finished_at.map(|_| format!("Last scan: {} files checked, {} new", status.scanned, status.added))
        };
        div()
            .flex()
            .flex_col()
            .gap(px(12.))
            .child(card)
            .when_some(scan_line, |el, line| el.child(div().px(px(6.)).text_size(px(12.)).text_color(theme::muted()).child(line)))
            .children(status.errors.iter().map(|error| div().px(px(6.)).text_size(px(12.)).text_color(theme::danger()).child(error.clone())))
            .into_any_element()
    }

    // MARK: Fix matches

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
        let mut push = |key: TitleKey, title: String, year: Option<u32>, poster: Option<std::path::PathBuf>, is_show: bool, origin: String| {
            let meta = self.metas.get(&key).filter(|m| m.matched);
            let manual = manual_keys.contains(&key);
            let review = review_keys.contains(&key);
            let (state, detail, source) = match meta {
                Some(meta) => (
                    0,
                    format!("Matched to “{}”{}", meta.name, meta.year.map(|y| format!(" ({y})")).unwrap_or_default()),
                    if manual || meta.manual { format!("TMDB {} · Set by you", meta.tmdb_id) } else { format!("TMDB {}", meta.tmdb_id) },
                ),
                None if review => (1, "Several TMDB results fit this title".into(), "Choose the right one with Remap".into()),
                None => (2, "No TMDB match yet".into(), if connected { "Refresh metadata or remap it by hand".into() } else { "Connect TMDB in Metadata & markers".into() }),
            };
            let poster = meta.and_then(|m| m.poster.clone()).or(poster);
            let year = meta.and_then(|m| m.year).or(year);
            rows.push(MatchRow { key, title, year, poster, is_show, manual, state, detail, source, origin });
        };
        for show in self.shows() {
            let view = crate::personal_ui::TitleView::from_show(&show);
            let paths: Vec<&std::path::Path> = show.episodes().map(|e| e.path.as_path()).collect();
            let origin = origin_label(true, &paths);
            push(TitleKey::Show(show.key.clone()), show.title.clone(), view.year, view.poster, true, origin);
        }
        for movie in self.movies() {
            let origin = origin_label(false, &[movie.path.as_path()]);
            push(TitleKey::Movie(movie.path.clone()), movie.title.clone(), movie.year, movie.poster.clone(), false, origin);
        }
        rows.sort_by(|a, b| a.state.cmp(&b.state).reverse().then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase())));
        let attention = rows.iter().filter(|row| row.state != 0).count();
        self.fix_matches = Some(FixMatches { rows, attention, visible: Vec::new() });
        self.filter_fix_matches();
        true
    }

    pub(crate) fn filter_fix_matches(&mut self) {
        let query = self.fix_query.trim().to_lowercase();
        if let Some(matches) = &mut self.fix_matches {
            matches.visible = matches.rows.iter().enumerate()
                .filter(|(_, row)| match self.fix_filter {
                    1 => row.state != 0,
                    2 => row.state == 0,
                    _ => true,
                })
                .filter(|(_, row)| query.is_empty()
                    || row.title.to_lowercase().contains(&query)
                    || row.detail.to_lowercase().contains(&query)
                    || row.origin.to_lowercase().contains(&query))
                .map(|(index, _)| index)
                .collect();
        }
        self.fix_matches_scroll.0.borrow().base_handle.set_offset(gpui_kit::point(px(0.), px(0.)));
    }

    fn render_fix_matches(&self, window: &Window, cx: &mut Context<Self>) -> AnyElement {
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
            [("All titles", Some(total)), ("Needs attention", Some(attention)), ("Matched", Some(matched))],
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
        let clear: Option<crate::ui::controls::ClearHandler> = (!self.fix_query.is_empty()).then(|| {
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
            self.text_field("fix-search", Field::FixSearch, &self.fix_focus, &self.fix_query, "Search titles, files or matches…", window, cx),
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
            card().child(if total == 0 {
                crate::ui::empty::EmptyState::new(Icon::Library, "Nothing to match yet").body("Add a library to see its titles here.").section()
            } else {
                crate::ui::empty::EmptyState::new(Icon::Search, "Nothing matches").body("No titles match this filter. Try another tab or search.").section()
            }).into_any_element()
        } else {
            gpui_kit::uniform_list(
                "fix-matches-list",
                matches.visible.len(),
                cx.processor(|this, range: std::ops::Range<usize>, _, cx| {
                    let Some(matches) = &this.fix_matches else { return Vec::new() };
                    range.filter_map(|index| matches.visible.get(index))
                        .map(|&index| this.render_match_row(&matches.rows[index], cx))
                        .collect::<Vec<_>>()
                }),
            )
            .track_scroll(&self.fix_matches_scroll)
            .flex_1()
            .min_h_0()
            .into_any_element()
        };
        div().flex_1().min_h_0().flex().flex_col().gap(px(STACK)).child(toolbar).child(list).into_any_element()
    }

    fn render_match_row(&self, row: &MatchRow, cx: &mut Context<Self>) -> AnyElement {
        let (label, tone) = match row.state {
            0 => ("Matched", Tone::Success),
            1 => ("Needs attention", Tone::Warning),
            _ => ("Not matched", Tone::Neutral),
        };
        let poster = self.poster(row.poster.clone(), &row.title, 40., 60.);
        let key = row.key.clone();
        let (title, year, is_show, manual, origin) = (row.title.clone(), row.year, row.is_show, row.manual, row.origin.clone());
        // Fixed line heights keep the card inside its uniform-list slot; GPUI's
        // default (~1.6em) made lines overflow into the gap below.
        let line = |text: String, size: f32, height: f32, color| {
            div().truncate().text_size(px(size)).line_height(px(height)).text_color(color).child(text)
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
                            .child(line(row.title.clone(), 14., 18., theme::foreground()).font_weight(gpui_kit::FontWeight::SEMIBOLD))
                            .when_some(row.year, |el, y| el.child(div().flex_none().text_size(px(13.)).line_height(px(18.)).text_color(theme::muted()).child(y.to_string()))),
                    )
                    .child(
                        div()
                            .flex()
                            .gap(px(6.))
                            .min_w_0()
                            .child(line(row.detail.clone(), 12., 16., alpha(theme::foreground(), 0.8)))
                            .child(div().flex_none().text_size(px(12.)).line_height(px(16.)).text_color(theme::muted()).child(format!("· {}", row.source))),
                    )
                    .when(!row.origin.is_empty(), |el| {
                        el.child(
                            div()
                                .flex()
                                .items_center()
                                .gap(px(6.))
                                .min_w_0()
                                .child(div().flex_none().child(icon(if row.is_show { Icon::Folder } else { Icon::Film }, 11., theme::muted())))
                                .child(line(row.origin.clone(), 12., 16., theme::muted())),
                        )
                    }),
            )
            .child(badge(label, tone))
            .child(Button::new(format!("remap-{}", key.encode()), "Remap").build().on_click(cx.listener(move |this, _, window, cx| {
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
            })));
        div().h(px(92.)).pb(px(10.)).child(row_card).into_any_element()
    }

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
                            name: r.get("title").or_else(|| r.get("name")).and_then(|v| v.as_str()).unwrap_or("Untitled").to_string(),
                            year: r.get("release_date").or_else(|| r.get("first_air_date")).and_then(|v| v.as_str()).and_then(|d| d.get(..4)).map(str::to_string),
                            overview: r.get("overview").and_then(|v| v.as_str()).unwrap_or_default().to_string(),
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
                                remap.message = Some("No TMDB results. Try a different spelling.".into());
                            }
                            remap.results = results;
                        }
                        Err(_) => remap.message = Some("Couldn’t reach TMDB. Try again in a moment.".into()),
                    }
                }
                cx.notify();
            })
            .ok();
        }));
    }

    fn apply_remap(&mut self, choice: Option<RemapResult>, cx: &mut Context<Self>) {
        let Some(remap) = self.remap.take() else { return };
        match &choice {
            Some(choice) => self.catalog.set_manual_match(&remap.key, &choice.kind, choice.id),
            None => self.catalog.clear_manual_match(&remap.key),
        }
        self.metadata_message = format!("Updating “{}”…", remap.title);
        cx.notify();
        let catalog = self.catalog.clone();
        let work = cx.background_spawn(async move {
            let _worker = catalog.metadata_work.lock();
            let tmdb = crate::metadata::Tmdb::new(&catalog);
            let target = catalog.metadata_targets(true).into_iter().find(|target| target.key == remap.key)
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

    pub fn render_remap_dialog(&self, window: &Window, cx: &mut Context<Self>) -> Option<crate::ui::controls::DialogParts> {
        let remap = self.remap.as_ref()?;
        let manual = remap.manual;
        let field = self.text_field("remap-query", Field::Remap, &self.remap_focus, &remap.query, "Search TMDB", window, cx).flex_1().h(px(36.));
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
                    div().px(px(12.)).py(px(10.)).flex().flex_col().gap(px(3.))
                        .child(
                            div().h(px(22.)).flex().items_center().gap(px(8.))
                                .child(Skeleton::new().h(px(14.)).w(px(180.)).rounded(px(4.)))
                                .child(Skeleton::new().secondary().h(px(11.)).w(px(34.)).rounded(px(4.)))
                                .child(Skeleton::new().secondary().h(px(10.)).w(px(72.)).rounded(px(4.))),
                        )
                        .child(div().h(px(19.)).flex().items_center().child(Skeleton::new().secondary().h(px(11.)).w_full().rounded(px(4.))))
                        .child(div().h(px(19.)).flex().items_center().child(Skeleton::new().secondary().h(px(11.)).w(px(260.)).rounded(px(4.))))
                }))
            })
            .children(remap.results.iter().map(|result| {
                let choice = result.clone();
                div()
                    .id(SharedString::from(format!("remap-result-{}-{}", result.kind, result.id)))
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
                            .child(div().text_size(px(14.)).font_weight(gpui_kit::FontWeight::SEMIBOLD).text_color(theme::foreground()).child(result.name.clone()))
                            .when_some(result.year.clone(), |el, y| el.child(div().text_size(px(12.)).text_color(theme::muted()).child(y)))
                            .child(div().text_size(px(11.)).text_color(theme::muted()).child(format!("TMDB {}", result.id))),
                    )
                    .when(!result.overview.is_empty(), |el| el.child(div().text_size(px(12.)).line_clamp(2).text_color(theme::muted()).child(result.overview.clone())))
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.apply_remap(Some(choice.clone()), cx);
                        window.focus(&this.focus_handle(), cx);
                    }))
            }));
        let body = div()
            .flex()
            .flex_col()
            .gap(px(12.))
            .child(body(format!("Choose the TMDB title for “{}”.", remap.title)))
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
                        .child(surface::label(if remap.is_show { "You are remapping this folder" } else { "You are remapping this file" }))
                        .child(div().font_family("Menlo").text_size(px(12.)).text_color(theme::foreground()).child(remap.origin.clone())),
                )
            })
            .child(
                div().flex().gap(px(8.)).child(field).child(self.button("remap-search", if remap.busy { "Searching…" } else { "Search" }, true).loading(remap.busy).on_click(cx.listener(|this, _, _, cx| this.remap_search(cx)))),
            )
            .when_some(remap.message.clone(), |el, message| el.child(body(message)))
            .child(results);
        let footer = div()
            .flex()
            .gap(px(8.))
            .when(manual, |el| {
                el.child(self.button("remap-clear", "Use automatic match", false).on_click(cx.listener(|this, _, window, cx| {
                    this.apply_remap(None, cx);
                    window.focus(&this.focus_handle(), cx);
                })))
            })
            .child(self.button("remap-cancel", "Cancel", false).on_click(cx.listener(|this, _, window, cx| {
                this.remap = None;
                window.focus(&this.focus_handle(), cx);
                cx.notify();
            })));
        Some(crate::ui::controls::dialog("Remap title", body, footer))
    }

    // MARK: Metadata & markers

    fn render_metadata_settings(&self, _window: &Window, cx: &mut Context<Self>) -> AnyElement {
        let (ok, message) = self.token_status.lock().clone();
        let connected = crate::metadata::token(&self.catalog).is_some();
        let field = match &self.token_input {
            Some(input) => gpui_kit::component::input::Input::new(input)
                .mask_toggle()
                .aria_label("TMDB token")
                .flex_1()
                .min_w_0()
                .into_any_element(),
            None => div().into_any_element(),
        };
        let skip = self.catalog.setting("skip_markers").as_deref() != Some("off");
        let chapters = self.catalog.setting("chapter_markers").as_deref() != Some("off");
        let busy = self.metadata_busy;

        // Builds ship with a TMDB key, so there is nothing to paste. A key
        // someone saved earlier still takes precedence and stays editable.
        let built_in = crate::metadata::bundled_token().is_some() && self.catalog.stored_tmdb_token().is_none();
        let token = if built_in {
            div().child(caption("Flux includes a TMDB key, so metadata works out of the box."))
        } else { div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(div().flex().items_center().gap(px(8.)).child(field).child(Button::new("set-token-save", "Save & test").build().on_click(cx.listener(|this, _, _, cx| this.save_token(cx)))))
            .when(!message.is_empty(), |el| el.child(caption(message).when(!ok, |el| el.text_color(theme::danger()))))
        };
        let tmdb = card()
            .child(card_header(
                Some(Icon::Film),
                "TMDB metadata",
                None,
                Some(if connected { surface::status("Connected", Tone::Success) } else { surface::status("Not connected", Tone::Neutral) }.into_any_element()),
            ))
            .children(rows(vec![
                token.into_any_element(),
                row("Metadata language", None, self.setting_select("metadata_language")).into_any_element(),
                row("Region", None, self.setting_select("metadata_region")).into_any_element(),
                row(
                    "Refresh metadata",
                    None,
                    Button::new("metadata-refresh", if busy { "Working…" } else { "Refresh" }).icon(Icon::Refresh).build().loading(busy).on_click(cx.listener(|this, _, _, cx| {
                        if crate::metadata::token(&this.catalog).is_some() {
                            this.run_metadata_job(false, cx);
                        } else {
                            this.metadata_message = "Connect TMDB to refresh metadata.".into();
                            cx.notify();
                        }
                    })),
                )
                .into_any_element(),
                row(
                    "Clear TMDB cache",
                    None,
                    Button::new("metadata-clear", "Clear cache").outline().build().on_click(cx.listener(|this, _, _, cx| {
                        if !this.metadata_busy {
                            this.metadata_message = match this.catalog.clear_tmdb_cache() {
                                Ok(count) => format!("Cleared {count} cached TMDB responses."),
                                Err(_) => "Couldn’t clear the TMDB cache.".into(),
                            };
                            cx.notify();
                        }
                    })),
                )
                .into_any_element(),
            ]));

        let markers = card()
            .child(card_header(Some(Icon::SkipForward), "Intro, recap & credits", None, None))
            .children(rows(vec![
                row(
                    "Community skip markers",
                    None,
                    self.toggle("set-skip", skip, cx, move |this| this.catalog.set_setting("skip_markers", if skip { "off" } else { "on" })),
                )
                .into_any_element(),
                row(
                    "Video chapters",
                    None,
                    self.toggle("set-chapter-markers", chapters, cx, move |this| this.catalog.set_setting("chapter_markers", if chapters { "off" } else { "on" })),
                )
                .into_any_element(),
                row(
                    "Refresh markers",
                    None,
                    Button::new("markers-refresh", "Refresh").icon(Icon::Refresh).build().on_click(cx.listener(move |this, _, _, cx| {
                        if skip {
                            this.run_metadata_job(true, cx);
                        } else {
                            this.metadata_message = "Turn on community skip markers to refresh them.".into();
                            cx.notify();
                        }
                    })),
                )
                .into_any_element(),
            ]));
        div()
            .flex()
            .flex_col()
            .gap(px(STACK))
            .when(!self.metadata_message.is_empty(), |el| el.child(div().px(px(4.)).child(body(self.metadata_message.clone()))))
            .child(tmdb)
            .child(markers)
            .into_any_element()
    }

    // MARK: Maintenance

    fn render_maintenance(&self, cx: &mut Context<Self>) -> AnyElement {
        let reset = card().border_color(alpha(theme::danger(), 0.35)).child(card_header(
            Some(Icon::Trash),
            "Reset local data",
            None,
            Some(
                Button::new("reset-data", if self.resetting_local_data { "Resetting…" } else { "Reset" })
                    .danger()
                    .build()
                    .track_focus(&self.reset_focus)
                    .on_click(cx.listener(|this, _, window, cx| {
                        if !this.resetting_local_data {
                            // Focus first, so the dialog returns focus here.
                            window.focus(&this.reset_focus, cx);
                            this.confirm_reset(window, cx);
                        }
                    }))
                    .into_any_element(),
            ),
        ));
        div()
            .flex()
            .flex_col()
            .gap(px(STACK))
            .child(reset)
            .when(!self.maintenance_message.is_empty(), |el| el.child(div().px(px(4.)).child(body(self.maintenance_message.clone()))))
            .into_any_element()
    }

    fn reset_local_data(&mut self, cx: &mut Context<Self>) {
        if self.resetting_local_data {
            return;
        }
        self.resetting_local_data = true;
        self.maintenance_message.clear();
        let catalog = self.catalog.clone();
        let reset = cx.background_spawn(async move { catalog.reset_local_data() });
        cx.spawn(async move |this, cx| {
            let result = reset.await;
            this.update(cx, |this, cx| {
                this.resetting_local_data = false;
                this.maintenance_message = match result {
                    Ok(errors) => {
                        this.reload_catalog(cx);
                        this.catalog.scan(None, false);
                        if errors.is_empty() {
                            "Local data cleared. Rescanning your libraries…".into()
                        } else {
                            format!("Catalog cleared and rescanning. Couldn’t clear {}.", errors.join("; "))
                        }
                    }
                    Err(error) => format!("Couldn’t reset local data: {error:#}"),
                };
                cx.notify();
            }).ok();
        }).detach();
        cx.notify();
    }

    /// Flux's dialog frame, like every other confirmation: focus trapped,
    /// Escape cancels, focus returns to the Reset button afterwards.
    fn confirm_reset(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        use crate::ui::button::Button;
        use gpui_kit::component::WindowExt as _;
        let view = cx.entity().downgrade();
        window.open_dialog(cx, move |dialog, _, _| {
            let view = view.clone();
            let body = crate::ui::surface::body(
                "Watch progress, matches and cached artwork are removed and can’t be restored. Libraries, folders and preferences stay.",
            );
            let footer = div()
                .flex()
                .gap(px(8.))
                .child(Button::new("reset-cancel", "Cancel").build().on_click(|_, window, cx| window.close_dialog(cx)))
                .child(Button::new("reset-confirm", "Reset").danger().build().on_click(move |_, window, cx| {
                    window.close_dialog(cx);
                    view.update(cx, |this, cx| this.reset_local_data(cx)).ok();
                }));
            crate::ui::controls::open_kit_dialog(dialog, crate::ui::controls::dialog("Reset local data?", body, footer))
        });
    }
}

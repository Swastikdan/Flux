//! Root GPUI Web application view for Flux.
//!
//! Renders the full catalog shell (Home, Library, Watchlist, Search, Title Detail,
//! Settings) and a transparent playback overlay over the browser's `<video>` stage.
//! Background polling is spawned only while playback is active and cancelled on close.

use std::time::Duration;

use flux_gpui_shared::{
    DetailResponse, FlagsUpdate, HomeResponse, LibraryInfo, MediaCard, PlayResponse,
    ProgressUpdate, ServerStatus,
};
use gpui_kit::{
    div, img, linear_color_stop, linear_gradient, prelude::*, px, relative, AnyElement, Context,
    ElementId, FocusHandle, FontWeight, KeyDownEvent, SharedString, Stateful, Task, Window,
};

use crate::api;
use crate::assets::{icon, Icon};
use crate::theme::{self, metrics};
use crate::ui;
use crate::video::{self, VideoSnapshot};

#[derive(Clone, Debug, PartialEq, Eq)]
enum Screen {
    Home,
    Library,
    Watchlist,
    Search,
    Detail(String),
    Settings,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum LibraryFilter {
    All,
    Movies,
    Shows,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum InputField {
    Search,
    LoginUser,
    LoginPass,
    LibName,
    LibPath,
}

pub struct FluxWebApp {
    root_focus: FocusHandle,
    search_focus: FocusHandle,
    login_user_focus: FocusHandle,
    login_pass_focus: FocusHandle,
    lib_name_focus: FocusHandle,
    lib_path_focus: FocusHandle,

    screen: Screen,
    library_filter: LibraryFilter,

    status: Option<ServerStatus>,
    authenticated: bool,
    loading: bool,
    notice: Option<String>,
    error: Option<String>,

    home: HomeResponse,
    library_items: Vec<MediaCard>,
    watchlist_items: Vec<MediaCard>,
    detail: Option<DetailResponse>,
    selected_season: Option<u32>,
    search_query: String,
    search_results: Vec<MediaCard>,
    libraries: Vec<LibraryInfo>,

    login_username: String,
    login_password: String,
    new_lib_name: String,
    new_lib_path: String,
    new_lib_kind: &'static str,

    playing: Option<PlayResponse>,
    video_state: VideoSnapshot,
    last_reported_sec: f64,
    ticker_task: Option<Task<()>>,
}

impl FluxWebApp {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let root_focus = cx.focus_handle();
        window.focus(&root_focus, cx);

        let app = Self {
            root_focus,
            search_focus: cx.focus_handle(),
            login_user_focus: cx.focus_handle(),
            login_pass_focus: cx.focus_handle(),
            lib_name_focus: cx.focus_handle(),
            lib_path_focus: cx.focus_handle(),
            screen: Screen::Home,
            library_filter: LibraryFilter::All,
            status: None,
            authenticated: true,
            loading: true,
            notice: None,
            error: None,
            home: HomeResponse::default(),
            library_items: Vec::new(),
            watchlist_items: Vec::new(),
            detail: None,
            selected_season: None,
            search_query: String::new(),
            search_results: Vec::new(),
            libraries: Vec::new(),
            login_username: String::new(),
            login_password: String::new(),
            new_lib_name: String::new(),
            new_lib_path: String::new(),
            new_lib_kind: "auto",
            playing: None,
            video_state: VideoSnapshot::default(),
            last_reported_sec: 0.0,
            ticker_task: None,
        };

        app.bootstrap(cx);
        app
    }

    fn bootstrap(&self, cx: &mut Context<Self>) {
        cx.spawn(async move |view, cx| {
            let status = api::server_status().await;
            let authed = api::auth_me().await.map(|m| m.authenticated).unwrap_or(true);
            let home = if authed {
                api::home().await
            } else {
                Ok(HomeResponse::default())
            };
            let libs = if authed {
                api::libraries().await.ok()
            } else {
                None
            };

            let _ = view.update(cx, |this, cx| {
                this.loading = false;
                this.authenticated = authed;
                match status {
                    Ok(s) => this.status = Some(s),
                    Err(err) => this.error = Some(err),
                }
                match home {
                    Ok(h) => this.home = h,
                    Err(err) => this.error = Some(err),
                }
                if let Some(resp) = libs {
                    this.libraries = resp.libraries;
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Spawns the playback clock & progress reporter only while a video is open;
    /// dropping `ticker_task` in `close_player` immediately halts idle wakeups.
    fn arm_player_ticker(&mut self, cx: &mut Context<Self>) {
        self.ticker_task = Some(cx.spawn(async move |view, cx| loop {
            cx.background_executor()
                .timer(Duration::from_millis(metrics::PLAYER_TICK_MS))
                .await;

            let snap = video::snapshot();
            let mut report: Option<ProgressUpdate> = None;

            let keep_running = view
                .update(cx, |this, cx| {
                    let Some(play) = &this.playing else {
                        return false;
                    };
                    this.video_state = snap;
                    if let Some(item_id) = play.item_id {
                        let delta = (snap.position - this.last_reported_sec).abs();
                        if delta >= metrics::PROGRESS_REPORT_STEP_SEC || snap.ended {
                            this.last_reported_sec = snap.position;
                            report = Some(build_progress(item_id, snap));
                        }
                    }
                    cx.notify();
                    true
                })
                .unwrap_or(false);

            if let Some(update) = report {
                let _ = api::report_progress(&update).await;
            }
            if !keep_running {
                break;
            }
        }));
    }

    fn refresh_home(&mut self, cx: &mut Context<Self>) {
        self.loading = true;
        self.error = None;
        cx.notify();
        cx.spawn(async move |view, cx| {
            let status = api::server_status().await.ok();
            let home = api::home().await;
            let _ = view.update(cx, |this, cx| {
                this.loading = false;
                if let Some(s) = status {
                    this.status = Some(s);
                }
                match home {
                    Ok(h) => this.home = h,
                    Err(err) => this.error = Some(err),
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn load_library(&mut self, filter: LibraryFilter, cx: &mut Context<Self>) {
        self.library_filter = filter;
        self.loading = true;
        self.error = None;
        cx.notify();
        let kind = match filter {
            LibraryFilter::All => None,
            LibraryFilter::Movies => Some("movie"),
            LibraryFilter::Shows => Some("series"),
        };
        cx.spawn(async move |view, cx| {
            let res = api::items(kind, false, metrics::LIBRARY_PAGE_LIMIT).await;
            let _ = view.update(cx, |this, cx| {
                this.loading = false;
                match res {
                    Ok(resp) => this.library_items = resp.items,
                    Err(err) => this.error = Some(err),
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn load_watchlist(&mut self, cx: &mut Context<Self>) {
        self.loading = true;
        self.error = None;
        cx.notify();
        cx.spawn(async move |view, cx| {
            let res = api::items(None, true, metrics::LIBRARY_PAGE_LIMIT).await;
            let _ = view.update(cx, |this, cx| {
                this.loading = false;
                match res {
                    Ok(resp) => this.watchlist_items = resp.items,
                    Err(err) => this.error = Some(err),
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn open_detail(&mut self, id: String, cx: &mut Context<Self>) {
        self.screen = Screen::Detail(id.clone());
        self.detail = None;
        self.selected_season = None;
        self.loading = true;
        self.error = None;
        cx.notify();

        cx.spawn(async move |view, cx| {
            let res = api::detail(&id).await;
            let _ = view.update(cx, |this, cx| {
                this.loading = false;
                match res {
                    Ok(detail) => {
                        this.selected_season = detail
                            .seasons
                            .as_ref()
                            .and_then(|s| s.first().map(|sec| sec.number));
                        this.detail = Some(detail);
                    }
                    Err(err) => this.error = Some(err),
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn run_search(&mut self, cx: &mut Context<Self>) {
        let q = self.search_query.trim().to_string();
        if q.is_empty() {
            self.search_results.clear();
            cx.notify();
            return;
        }
        self.loading = true;
        self.error = None;
        cx.notify();
        cx.spawn(async move |view, cx| {
            let res = api::search(&q).await;
            let _ = view.update(cx, |this, cx| {
                this.loading = false;
                match res {
                    Ok(resp) => this.search_results = resp.items,
                    Err(err) => this.error = Some(err),
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn start_playback(&mut self, file_id: i64, cx: &mut Context<Self>) {
        self.error = None;
        cx.spawn(async move |view, cx| {
            let res = api::play(file_id).await;
            let _ = view.update(cx, |this, cx| match res {
                Ok(manifest) => {
                    let start_pos = manifest
                        .watch
                        .as_ref()
                        .filter(|w| !w.played && w.position > metrics::RESUME_MIN_SEC)
                        .map(|w| w.position)
                        .unwrap_or(0.0);
                    video::open(&manifest.resolved_stream_url(), start_pos);
                    this.last_reported_sec = start_pos;
                    this.video_state = VideoSnapshot {
                        playing: true,
                        position: start_pos,
                        duration: manifest.duration.unwrap_or(0.0),
                        muted: false,
                        ended: false,
                    };
                    this.playing = Some(manifest);
                    this.arm_player_ticker(cx);
                    cx.notify();
                }
                Err(err) => {
                    this.error = Some(err);
                    cx.notify();
                }
            });
        })
        .detach();
    }

    fn close_player(&mut self, cx: &mut Context<Self>) {
        self.ticker_task = None;
        if let Some(play) = self.playing.take() {
            let snap = video::snapshot();
            video::close();
            if let Some(item_id) = play.item_id {
                let update = build_progress(item_id, snap);
                cx.spawn(async move |view, cx| {
                    let _ = api::report_progress(&update).await;
                    let _ = view.update(cx, |this, cx| this.refresh_home(cx));
                })
                .detach();
            }
        }
        cx.notify();
    }

    fn toggle_flag(
        &mut self,
        item_key: String,
        watchlist: Option<bool>,
        favorite: Option<bool>,
        cx: &mut Context<Self>,
    ) {
        let update = FlagsUpdate {
            watchlist,
            favorite,
            hidden: None,
        };
        if let Some(detail) = &mut self.detail {
            if let Some(w) = watchlist {
                detail.item.watchlist = w;
            }
            if let Some(f) = favorite {
                detail.item.favorite = f;
            }
        }
        cx.notify();
        cx.spawn(async move |view, cx| {
            if let Err(err) = api::update_flags(&item_key, &update).await {
                let _ = view.update(cx, |this, cx| {
                    this.error = Some(err);
                    cx.notify();
                });
            }
        })
        .detach();
    }

    fn submit_login(&mut self, cx: &mut Context<Self>) {
        let user = self.login_username.trim().to_string();
        let pass = self.login_password.clone();
        self.error = None;
        self.loading = true;
        cx.notify();
        cx.spawn(async move |view, cx| {
            let res = api::login(&user, &pass).await;
            let _ = view.update(cx, |this, cx| match res {
                Ok(_) => {
                    this.authenticated = true;
                    this.login_password.clear();
                    this.bootstrap(cx);
                }
                Err(err) => {
                    this.loading = false;
                    this.error = Some(err);
                    cx.notify();
                }
            });
        })
        .detach();
    }

    fn load_libraries(&mut self, cx: &mut Context<Self>) {
        cx.spawn(async move |view, cx| {
            if let Ok(resp) = api::libraries().await {
                let _ = view.update(cx, |this, cx| {
                    this.libraries = resp.libraries;
                    cx.notify();
                });
            }
        })
        .detach();
    }

    fn submit_add_library(&mut self, cx: &mut Context<Self>) {
        let path = self.new_lib_path.trim().to_string();
        if path.is_empty() {
            self.error = Some("Enter a folder path on the server.".to_string());
            cx.notify();
            return;
        }
        let name = self.new_lib_name.trim().to_string();
        let kind = self.new_lib_kind.to_string();
        self.loading = true;
        self.error = None;
        self.notice = None;
        cx.notify();

        cx.spawn(async move |view, cx| {
            let res = api::add_library(&name, &kind, &path).await;
            let libs = api::libraries().await.ok();
            let home = api::home().await.ok();
            let _ = view.update(cx, |this, cx| {
                this.loading = false;
                match res {
                    Ok(()) => {
                        this.new_lib_name.clear();
                        this.new_lib_path.clear();
                        this.notice = Some("Library added and scanned.".to_string());
                    }
                    Err(err) => this.error = Some(err),
                }
                if let Some(resp) = libs {
                    this.libraries = resp.libraries;
                }
                if let Some(h) = home {
                    this.home = h;
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn trigger_scan(&mut self, cx: &mut Context<Self>) {
        self.loading = true;
        self.error = None;
        self.notice = Some("Scanning media folders...".to_string());
        cx.notify();
        cx.spawn(async move |view, cx| {
            let scan = api::scan_libraries().await;
            let libs = api::libraries().await.ok();
            let home = api::home().await.ok();
            let _ = view.update(cx, |this, cx| {
                this.loading = false;
                match scan {
                    Ok(report) => this.notice = Some(report.message),
                    Err(err) => {
                        this.notice = None;
                        this.error = Some(err);
                    }
                }
                if let Some(resp) = libs {
                    this.libraries = resp.libraries;
                }
                if let Some(h) = home {
                    this.home = h;
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn remove_library(&mut self, id: i64, cx: &mut Context<Self>) {
        cx.spawn(async move |view, cx| {
            let res = api::delete_library(id).await;
            let libs = api::libraries().await.ok();
            let home = api::home().await.ok();
            let _ = view.update(cx, |this, cx| {
                if let Err(err) = res {
                    this.error = Some(err);
                }
                if let Some(resp) = libs {
                    this.libraries = resp.libraries;
                }
                if let Some(h) = home {
                    this.home = h;
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn on_field_key(&mut self, field: InputField, ev: &KeyDownEvent, cx: &mut Context<Self>) {
        let key = ev.keystroke.key.as_str();
        let target = match field {
            InputField::Search => &mut self.search_query,
            InputField::LoginUser => &mut self.login_username,
            InputField::LoginPass => &mut self.login_password,
            InputField::LibName => &mut self.new_lib_name,
            InputField::LibPath => &mut self.new_lib_path,
        };

        match key {
            "backspace" => {
                target.pop();
                cx.notify();
            }
            "enter" => match field {
                InputField::Search => self.run_search(cx),
                InputField::LoginUser | InputField::LoginPass => self.submit_login(cx),
                InputField::LibName | InputField::LibPath => self.submit_add_library(cx),
            },
            "escape" => {
                if matches!(field, InputField::Search) {
                    self.search_query.clear();
                    self.search_results.clear();
                    cx.notify();
                }
            }
            _ => {
                if let Some(ch) = &ev.keystroke.key_char {
                    if !ev.keystroke.modifiers.control && !ev.keystroke.modifiers.platform {
                        target.push_str(ch);
                        cx.notify();
                    }
                }
            }
        }
    }

    fn text_input(
        &self,
        id: &'static str,
        field: InputField,
        focus: &FocusHandle,
        value: &str,
        placeholder: &'static str,
        masked: bool,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> Stateful<gpui_kit::Div> {
        let focused = focus.is_focused(window);
        let focus_clone = focus.clone();
        let display: SharedString = if value.is_empty() {
            placeholder.into()
        } else if masked {
            "•".repeat(value.chars().count()).into()
        } else {
            value.to_string().into()
        };

        div()
            .id(id)
            .track_focus(focus)
            .on_click(move |_ev, window, cx| window.focus(&focus_clone, cx))
            .on_key_down(cx.listener(move |this, ev: &KeyDownEvent, _w, cx| {
                this.on_field_key(field, ev, cx);
            }))
            .flex()
            .items_center()
            .w_full()
            .h(px(40.))
            .px(px(12.))
            .rounded(px(theme::RADIUS))
            .bg(theme::surface_secondary())
            .border_1()
            .border_color(if focused {
                theme::brand()
            } else {
                theme::border()
            })
            .text_sm()
            .text_color(if value.is_empty() {
                theme::muted()
            } else {
                theme::foreground()
            })
            .cursor_text()
            .child(display)
    }

    fn nav_button(
        &self,
        id: &'static str,
        ic: Icon,
        label: &'static str,
        target: Screen,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let active = self.screen == target
            || (matches!(target, Screen::Library) && matches!(self.screen, Screen::Detail(_)));
        let tint = if active {
            theme::foreground()
        } else {
            theme::muted()
        };
        let target_click = target.clone();
        div()
            .id(id)
            .flex()
            .items_center()
            .gap(px(8.))
            .px(px(12.))
            .h(px(36.))
            .rounded(px(theme::RADIUS))
            .bg(if active {
                theme::surface_secondary()
            } else {
                theme::scrim(0.)
            })
            .text_color(tint)
            .text_sm()
            .font_weight(if active {
                FontWeight::SEMIBOLD
            } else {
                FontWeight::MEDIUM
            })
            .cursor_pointer()
            .hover(|s| s.bg(theme::surface_secondary()))
            .on_click(cx.listener(move |this, _ev, _w, cx| {
                this.error = None;
                this.screen = target_click.clone();
                match &target_click {
                    Screen::Home => this.refresh_home(cx),
                    Screen::Library => this.load_library(this.library_filter, cx),
                    Screen::Watchlist => this.load_watchlist(cx),
                    Screen::Settings => this.load_libraries(cx),
                    _ => {}
                }
                cx.notify();
            }))
            .child(icon(ic, 16., tint))
            .child(label)
    }

    fn render_top_nav(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let mode_label = self
            .status
            .as_ref()
            .and_then(|s| s.mode.clone())
            .unwrap_or_else(|| "flux".to_string());

        div()
            .flex()
            .items_center()
            .justify_between()
            .h(px(metrics::NAV_HEIGHT))
            .px(px(24.))
            .bg(theme::surface())
            .border_b_1()
            .border_color(theme::border())
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(24.))
                    .child(
                        div()
                            .id("brand-logo")
                            .flex()
                            .items_center()
                            .gap(px(10.))
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _ev, _w, cx| {
                                this.screen = Screen::Home;
                                this.refresh_home(cx);
                            }))
                            .child(img(Icon::FluxLogo.path()).size(px(26.)))
                            .child(
                                div()
                                    .text_lg()
                                    .font_weight(FontWeight::BOLD)
                                    .text_color(theme::foreground())
                                    .child("Flux"),
                            )
                            .child(
                                div()
                                    .px(px(7.))
                                    .py(px(2.))
                                    .rounded(px(6.))
                                    .bg(theme::surface_secondary())
                                    .text_xs()
                                    .text_color(theme::muted())
                                    .child("GPUI"),
                            ),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(4.))
                            .child(self.nav_button("nav-home", Icon::Home, "Home", Screen::Home, cx))
                            .child(self.nav_button(
                                "nav-library",
                                Icon::Library,
                                "Library",
                                Screen::Library,
                                cx,
                            ))
                            .child(self.nav_button(
                                "nav-watchlist",
                                Icon::Bookmark,
                                "Watchlist",
                                Screen::Watchlist,
                                cx,
                            ))
                            .child(self.nav_button(
                                "nav-search",
                                Icon::Search,
                                "Search",
                                Screen::Search,
                                cx,
                            ))
                            .child(self.nav_button(
                                "nav-settings",
                                Icon::Settings,
                                "Settings",
                                Screen::Settings,
                                cx,
                            )),
                    ),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .child(
                        div()
                            .text_xs()
                            .text_color(theme::muted())
                            .mr(px(4.))
                            .child(mode_label),
                    )
                    .child(
                        ui::icon_button(
                            "btn-refresh",
                            Icon::Refresh,
                            15.,
                            theme::muted(),
                            theme::surface_secondary(),
                        )
                        .on_click(cx.listener(|this, _ev, _w, cx| match this.screen {
                            Screen::Home => this.refresh_home(cx),
                            Screen::Library => this.load_library(this.library_filter, cx),
                            Screen::Watchlist => this.load_watchlist(cx),
                            Screen::Settings => this.trigger_scan(cx),
                            _ => this.refresh_home(cx),
                        })),
                    )
                    .child(
                        ui::icon_button(
                            "btn-theme",
                            if theme::is_light() {
                                Icon::Moon
                            } else {
                                Icon::Sun
                            },
                            15.,
                            theme::foreground(),
                            theme::surface_secondary(),
                        )
                        .on_click(cx.listener(|_this, _ev, _w, cx| {
                            theme::set_light(!theme::is_light());
                            theme::apply_kit_theme(cx);
                            cx.notify();
                        })),
                    ),
            )
    }

    fn media_card(
        &self,
        prefix: &'static str,
        card: &MediaCard,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let key = card.route_key();
        let subtitle = card
            .play_subtitle
            .clone()
            .or_else(|| card.year.map(|y| y.to_string()))
            .unwrap_or_else(|| card.kind.clone());
        let progress = card
            .watch
            .as_ref()
            .map(|w| w.percent)
            .filter(|p| *p > 0.01 && *p < 0.99);
        let fallback_icon = if card.kind == "series" {
            Icon::Tv
        } else {
            Icon::Film
        };
        let card_id = ElementId::Name(SharedString::from(format!("{prefix}-{}", card.id)));

        div()
            .id(card_id)
            .flex()
            .flex_col()
            .gap(px(8.))
            .w(px(metrics::CARD_WIDTH))
            .cursor_pointer()
            .on_click(cx.listener(move |this, _ev, _w, cx| {
                this.open_detail(key.clone(), cx);
            }))
            .child(
                div()
                    .relative()
                    .w(px(metrics::CARD_WIDTH))
                    .h(px(metrics::CARD_HEIGHT))
                    .rounded(px(theme::RADIUS_LG))
                    .overflow_hidden()
                    .bg(theme::surface_secondary())
                    .border_1()
                    .border_color(theme::border())
                    .when_some(card.poster.clone(), |el, url| {
                        el.child(img(url).size_full().object_fit(gpui_kit::ObjectFit::Cover))
                    })
                    .when(card.poster.is_none(), |el| {
                        el.flex()
                            .flex_col()
                            .items_center()
                            .justify_center()
                            .gap(px(10.))
                            .px(px(14.))
                            .child(icon(fallback_icon, 28., theme::muted()))
                            .child(
                                div()
                                    .text_sm()
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .text_color(theme::foreground())
                                    .child(card.name.clone()),
                            )
                    })
                    .when(card.watchlist, |el| {
                        el.child(
                            div()
                                .absolute()
                                .top(px(8.))
                                .right(px(8.))
                                .p(px(5.))
                                .rounded(px(6.))
                                .bg(theme::scrim(0.7))
                                .child(icon(Icon::Bookmark, 13., theme::brand())),
                        )
                    })
                    .when_some(progress, |el, pct| {
                        el.child(
                            div()
                                .absolute()
                                .bottom(px(0.))
                                .left(px(0.))
                                .right(px(0.))
                                .h(px(4.))
                                .bg(theme::scrim(0.6))
                                .child(
                                    div()
                                        .h_full()
                                        .w(relative(pct as f32))
                                        .bg(theme::brand()),
                                ),
                        )
                    }),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .child(
                        div()
                            .text_sm()
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(theme::foreground())
                            .truncate()
                            .child(card.name.clone()),
                    )
                    .child(
                        div()
                            .text_xs()
                            .text_color(theme::muted())
                            .truncate()
                            .child(subtitle),
                    ),
            )
            .into_any_element()
    }

    fn render_card_grid(
        &self,
        prefix: &'static str,
        cards: &[MediaCard],
        cx: &mut Context<Self>,
    ) -> gpui_kit::Div {
        div()
            .flex()
            .flex_wrap()
            .gap(px(18.))
            .children(cards.iter().map(|c| self.media_card(prefix, c, cx)))
    }

    fn render_home(&self, cx: &mut Context<Self>) -> AnyElement {
        if self.home.rows.is_empty() && self.home.featured.is_none() {
            return div()
                .flex()
                .flex_col()
                .gap(px(16.))
                .child(
                    ui::empty_panel(
                        Icon::Film,
                        "Your Flux library is ready",
                        "Add a local media folder in Settings or point FLUX_UPSTREAM_SERVER at an existing Flux NAS server.",
                    )
                    .child(
                        div()
                            .flex()
                            .gap(px(10.))
                            .mt(px(12.))
                            .child(
                                ui::primary_button(
                                    "home-add-lib",
                                    Some(Icon::FolderPlus),
                                    "Add media folder",
                                )
                                .on_click(cx.listener(|this, _ev, _w, cx| {
                                    this.screen = Screen::Settings;
                                    this.load_libraries(cx);
                                    cx.notify();
                                })),
                            )
                            .child(
                                ui::secondary_button(
                                    "home-rescan",
                                    Some(Icon::Refresh),
                                    "Scan libraries",
                                )
                                .on_click(cx.listener(|this, _ev, _w, cx| this.trigger_scan(cx))),
                            ),
                    ),
                )
                .into_any_element();
        }

        let mut root = div().flex().flex_col().gap(px(28.));

        if let Some(hero) = &self.home.featured {
            let play_id = hero.playable_file_id();
            let detail_key = hero.route_key();
            let meta_line = [
                hero.year.map(|y| y.to_string()),
                Some(hero.kind.to_uppercase()),
                hero.play_subtitle.clone(),
            ]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" · ");

            root = root.child(
                div()
                    .relative()
                    .w_full()
                    .min_h(px(280.))
                    .rounded(px(theme::RADIUS_XL))
                    .overflow_hidden()
                    .bg(theme::surface())
                    .border_1()
                    .border_color(theme::border())
                    .when_some(hero.backdrop.clone(), |el, url| {
                        el.child(
                            img(url)
                                .absolute()
                                .inset_0()
                                .size_full()
                                .object_fit(gpui_kit::ObjectFit::Cover),
                        )
                    })
                    .child(
                        div()
                            .absolute()
                            .inset_0()
                            .bg(linear_gradient(
                                90.,
                                linear_color_stop(theme::scrim(0.88), 0.0),
                                linear_color_stop(theme::scrim(0.25), 1.0),
                            )),
                    )
                    .child(
                        div()
                            .relative()
                            .flex()
                            .flex_col()
                            .justify_end()
                            .gap(px(12.))
                            .p(px(28.))
                            .max_w(px(640.))
                            .child(
                                div()
                                    .text_xs()
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .text_color(theme::brand())
                                    .child(meta_line),
                            )
                            .child(
                                div()
                                    .text_3xl()
                                    .font_weight(FontWeight::BOLD)
                                    .text_color(theme::snow(0.98))
                                    .child(hero.name.clone()),
                            )
                            .when_some(hero.overview.clone(), |el, ov| {
                                el.child(
                                    div()
                                        .text_sm()
                                        .text_color(theme::snow(0.78))
                                        .child(ov),
                                )
                            })
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap(px(10.))
                                    .mt(px(4.))
                                    .when_some(play_id, |el, fid| {
                                        el.child(
                                            ui::primary_button(
                                                "hero-play",
                                                Some(Icon::Play),
                                                "Play",
                                            )
                                            .on_click(cx.listener(move |this, _ev, _w, cx| {
                                                this.start_playback(fid, cx);
                                            })),
                                        )
                                    })
                                    .child(
                                        ui::secondary_button("hero-details", None, "Details")
                                            .on_click(cx.listener(move |this, _ev, _w, cx| {
                                                this.open_detail(detail_key.clone(), cx);
                                            })),
                                    ),
                            ),
                    ),
            );
        }

        for row in &self.home.rows {
            root = root.child(
                div()
                    .flex()
                    .flex_col()
                    .child(ui::section_header(
                        row.title.clone(),
                        Some(format!("{} items", row.items.len()).into()),
                    ))
                    .child(self.render_card_grid("home", &row.items, cx)),
            );
        }

        root.into_any_element()
    }

    fn render_library(&self, cx: &mut Context<Self>) -> AnyElement {
        let header = div()
            .flex()
            .items_center()
            .justify_between()
            .mb(px(20.))
            .child(
                div()
                    .text_2xl()
                    .font_weight(FontWeight::BOLD)
                    .text_color(theme::foreground())
                    .child("Library"),
            )
            .child(
                div()
                    .flex()
                    .gap(px(8.))
                    .children([
                        ("flt-all", "All", LibraryFilter::All),
                        ("flt-movies", "Movies", LibraryFilter::Movies),
                        ("flt-shows", "Shows", LibraryFilter::Shows),
                    ]
                    .into_iter()
                    .map(|(id, label, filter)| {
                        ui::filter_chip(id, label, self.library_filter == filter).on_click(
                            cx.listener(move |this, _ev, _w, cx| {
                                this.load_library(filter, cx);
                            }),
                        )
                    })),
            );

        let body = if self.library_items.is_empty() {
            ui::empty_panel(
                Icon::Library,
                "No titles in this view",
                "Scan a library folder from Settings to populate your catalog.",
            )
            .into_any_element()
        } else {
            self.render_card_grid("lib", &self.library_items, cx)
                .into_any_element()
        };

        div().flex().flex_col().child(header).child(body).into_any_element()
    }

    fn render_watchlist(&self, cx: &mut Context<Self>) -> AnyElement {
        let body = if self.watchlist_items.is_empty() {
            ui::empty_panel(
                Icon::Bookmark,
                "Watchlist is empty",
                "Bookmark any movie or show from its detail page to save it here.",
            )
            .into_any_element()
        } else {
            self.render_card_grid("wl", &self.watchlist_items, cx)
                .into_any_element()
        };

        div()
            .flex()
            .flex_col()
            .gap(px(20.))
            .child(
                div()
                    .text_2xl()
                    .font_weight(FontWeight::BOLD)
                    .text_color(theme::foreground())
                    .child("Watchlist"),
            )
            .child(body)
            .into_any_element()
    }

    fn render_search(&self, window: &Window, cx: &mut Context<Self>) -> AnyElement {
        let results = if self.search_query.trim().is_empty() {
            ui::empty_panel(
                Icon::Search,
                "Search your catalog",
                "Type a title and press Enter to search movies and shows.",
            )
            .into_any_element()
        } else if self.search_results.is_empty() {
            ui::empty_panel(
                Icon::Search,
                "No matching titles",
                format!("Nothing matched \"{}\".", self.search_query.trim()),
            )
            .into_any_element()
        } else {
            self.render_card_grid("srch", &self.search_results, cx)
                .into_any_element()
        };

        div()
            .flex()
            .flex_col()
            .gap(px(20.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(10.))
                    .child(self.text_input(
                        "search-input",
                        InputField::Search,
                        &self.search_focus,
                        &self.search_query,
                        "Search movies and TV shows...",
                        false,
                        window,
                        cx,
                    ))
                    .child(
                        ui::primary_button("search-go", Some(Icon::Search), "Search")
                            .on_click(cx.listener(|this, _ev, _w, cx| this.run_search(cx))),
                    ),
            )
            .child(results)
            .into_any_element()
    }

    fn render_detail(&self, cx: &mut Context<Self>) -> AnyElement {
        let Some(detail) = &self.detail else {
            return ui::empty_panel(Icon::Film, "Loading title...", "Fetching metadata and episodes.")
                .into_any_element();
        };

        let item = &detail.item;
        let play_id = item.playable_file_id();
        let route_key_wl = item.route_key();
        let route_key_fav = item.route_key();
        let next_wl = !item.watchlist;
        let next_fav = !item.favorite;
        let overview = detail
            .metadata
            .as_ref()
            .and_then(|m| m.overview.clone())
            .or_else(|| item.overview.clone());

        let mut root = div()
            .flex()
            .flex_col()
            .gap(px(24.))
            .child(
                ui::secondary_button("detail-back", Some(Icon::ArrowLeft), "Back").on_click(
                    cx.listener(|this, _ev, _w, cx| {
                        this.screen = Screen::Home;
                        cx.notify();
                    }),
                ),
            )
            .child(
                div()
                    .flex()
                    .gap(px(24.))
                    .p(px(24.))
                    .rounded(px(theme::RADIUS_XL))
                    .bg(theme::surface())
                    .border_1()
                    .border_color(theme::border())
                    .child(
                        div()
                            .w(px(190.))
                            .h(px(275.))
                            .rounded(px(theme::RADIUS_LG))
                            .overflow_hidden()
                            .bg(theme::surface_secondary())
                            .flex_shrink_0()
                            .flex()
                            .items_center()
                            .justify_center()
                            .when_some(item.poster.clone(), |el, url| {
                                el.child(img(url).size_full().object_fit(gpui_kit::ObjectFit::Cover))
                            })
                            .when(item.poster.is_none(), |el| {
                                el.child(icon(
                                    if item.kind == "series" {
                                        Icon::Tv
                                    } else {
                                        Icon::Film
                                    },
                                    36.,
                                    theme::muted(),
                                ))
                            }),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(12.))
                            .flex_1()
                            .child(
                                div()
                                    .text_3xl()
                                    .font_weight(FontWeight::BOLD)
                                    .text_color(theme::foreground())
                                    .child(item.name.clone()),
                            )
                            .when_some(item.play_subtitle.clone(), |el, sub| {
                                el.child(div().text_sm().text_color(theme::brand()).child(sub))
                            })
                            .when_some(overview, |el, ov| {
                                el.child(div().text_sm().text_color(theme::muted()).child(ov))
                            })
                            .child(
                                div()
                                    .flex()
                                    .flex_wrap()
                                    .gap(px(10.))
                                    .mt(px(8.))
                                    .when_some(play_id, |el, fid| {
                                        el.child(
                                            ui::primary_button(
                                                "detail-play",
                                                Some(Icon::Play),
                                                "Play",
                                            )
                                            .on_click(cx.listener(move |this, _ev, _w, cx| {
                                                this.start_playback(fid, cx);
                                            })),
                                        )
                                    })
                                    .child(
                                        ui::secondary_button(
                                            "detail-wl",
                                            Some(Icon::Bookmark),
                                            if item.watchlist {
                                                "In Watchlist"
                                            } else {
                                                "Watchlist"
                                            },
                                        )
                                        .on_click(cx.listener(move |this, _ev, _w, cx| {
                                            this.toggle_flag(
                                                route_key_wl.clone(),
                                                Some(next_wl),
                                                None,
                                                cx,
                                            );
                                        })),
                                    )
                                    .child(
                                        ui::secondary_button(
                                            "detail-fav",
                                            Some(Icon::Heart),
                                            if item.favorite {
                                                "Favorited"
                                            } else {
                                                "Favorite"
                                            },
                                        )
                                        .on_click(cx.listener(move |this, _ev, _w, cx| {
                                            this.toggle_flag(
                                                route_key_fav.clone(),
                                                None,
                                                Some(next_fav),
                                                cx,
                                            );
                                        })),
                                    ),
                            ),
                    ),
            );

        if let (Some(seasons), Some(episodes)) = (&detail.seasons, &detail.episodes) {
            let active_season = self
                .selected_season
                .or_else(|| seasons.first().map(|s| s.number))
                .unwrap_or(1);

            let season_bar = div()
                .flex()
                .flex_wrap()
                .gap(px(8.))
                .children(seasons.iter().map(|s| {
                    let num = s.number;
                    ui::filter_chip(
                        ElementId::Name(SharedString::from(format!("season-{num}"))),
                        s.name.clone(),
                        num == active_season,
                    )
                    .on_click(cx.listener(move |this, _ev, _w, cx| {
                        this.selected_season = Some(num);
                        cx.notify();
                    }))
                }));

            let ep_rows = episodes
                .iter()
                .filter(|ep| ep.season_number.unwrap_or(1) == active_season)
                .map(|ep| {
                    let fid = ep.playable_file_id();
                    let ep_label = format!(
                        "E{} · {}",
                        ep.episode_number.unwrap_or(1),
                        ep.name
                    );
                    div()
                        .id(ElementId::Name(SharedString::from(format!("ep-{}", ep.id))))
                        .flex()
                        .items_center()
                        .justify_between()
                        .px(px(16.))
                        .py(px(12.))
                        .rounded(px(theme::RADIUS))
                        .bg(theme::surface())
                        .border_1()
                        .border_color(theme::border())
                        .cursor_pointer()
                        .hover(|s| s.bg(theme::surface_secondary()))
                        .when_some(fid, |el, id| {
                            el.on_click(cx.listener(move |this, _ev, _w, cx| {
                                this.start_playback(id, cx);
                            }))
                        })
                        .child(
                            div()
                                .text_sm()
                                .font_weight(FontWeight::MEDIUM)
                                .text_color(theme::foreground())
                                .child(ep_label),
                        )
                        .child(icon(Icon::Play, 15., theme::muted()))
                });

            root = root
                .child(season_bar)
                .child(div().flex().flex_col().gap(px(8.)).children(ep_rows));
        }

        root.into_any_element()
    }

    fn render_settings(&self, window: &Window, cx: &mut Context<Self>) -> AnyElement {
        let kind_bar = div()
            .flex()
            .gap(px(8.))
            .children(["auto", "movies", "tv", "anime"].into_iter().map(|kind| {
                ui::filter_chip(
                    ElementId::Name(SharedString::from(format!("lib-kind-{kind}"))),
                    kind,
                    self.new_lib_kind == kind,
                )
                .on_click(cx.listener(move |this, _ev, _w, cx| {
                    this.new_lib_kind = kind;
                    cx.notify();
                }))
            }));

        let lib_rows: Vec<_> = self.libraries.iter().map(|lib| {
            let id = lib.id;
            div()
                .flex()
                .items_center()
                .justify_between()
                .px(px(16.))
                .py(px(12.))
                .rounded(px(theme::RADIUS))
                .bg(theme::surface_secondary())
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(2.))
                        .child(
                            div()
                                .text_sm()
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(theme::foreground())
                                .child(format!("{} ({})", lib.name, lib.kind)),
                        )
                        .child(
                            div()
                                .text_xs()
                                .text_color(theme::muted())
                                .child(format!("{} · {} titles", lib.path, lib.item_count)),
                        ),
                )
                .child(
                    ui::icon_button(
                        ElementId::Name(SharedString::from(format!("del-lib-{id}"))),
                        Icon::Trash,
                        15.,
                        theme::danger(),
                        theme::surface(),
                    )
                    .on_click(cx.listener(move |this, _ev, _w, cx| {
                        this.remove_library(id, cx);
                    })),
                )
        }).collect();

        div()
            .flex()
            .flex_col()
            .gap(px(24.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .text_2xl()
                            .font_weight(FontWeight::BOLD)
                            .text_color(theme::foreground())
                            .child("Settings & Libraries"),
                    )
                    .child(
                        ui::secondary_button("settings-scan", Some(Icon::Refresh), "Scan all")
                            .on_click(cx.listener(|this, _ev, _w, cx| this.trigger_scan(cx))),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(12.))
                    .p(px(20.))
                    .rounded(px(theme::RADIUS_XL))
                    .bg(theme::surface())
                    .border_1()
                    .border_color(theme::border())
                    .child(ui::section_header("Add Media Folder", None))
                    .child(self.text_input(
                        "lib-name-input",
                        InputField::LibName,
                        &self.lib_name_focus,
                        &self.new_lib_name,
                        "Display name (optional)",
                        false,
                        window,
                        cx,
                    ))
                    .child(self.text_input(
                        "lib-path-input",
                        InputField::LibPath,
                        &self.lib_path_focus,
                        &self.new_lib_path,
                        "Absolute folder path on host (e.g. /Volumes/Media/Movies)",
                        false,
                        window,
                        cx,
                    ))
                    .child(kind_bar)
                    .child(
                        div().mt(px(4.)).child(
                            ui::primary_button(
                                "add-lib-submit",
                                Some(Icon::FolderPlus),
                                "Add & Scan Folder",
                            )
                            .on_click(cx.listener(|this, _ev, _w, cx| {
                                this.submit_add_library(cx);
                            })),
                        ),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(10.))
                    .p(px(20.))
                    .rounded(px(theme::RADIUS_XL))
                    .bg(theme::surface())
                    .border_1()
                    .border_color(theme::border())
                    .child(ui::section_header(
                        "Configured Libraries",
                        Some(format!("{} folders", self.libraries.len()).into()),
                    ))
                    .children(lib_rows),
            )
            .into_any_element()
    }

    fn render_login(&self, window: &Window, cx: &mut Context<Self>) -> AnyElement {
        div()
            .size_full()
            .flex()
            .items_center()
            .justify_center()
            .bg(theme::background())
            .child(
                div()
                    .w(px(380.))
                    .p(px(28.))
                    .rounded(px(theme::RADIUS_XL))
                    .bg(theme::surface())
                    .border_1()
                    .border_color(theme::border())
                    .flex()
                    .flex_col()
                    .gap(px(14.))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(10.))
                            .child(img(Icon::FluxLogo.path()).size(px(28.)))
                            .child(
                                div()
                                    .text_xl()
                                    .font_weight(FontWeight::BOLD)
                                    .text_color(theme::foreground())
                                    .child("Sign in to Flux"),
                            ),
                    )
                    .when_some(self.error.clone(), |el, err| {
                        el.child(ui::banner(err, theme::danger()))
                    })
                    .child(self.text_input(
                        "login-user",
                        InputField::LoginUser,
                        &self.login_user_focus,
                        &self.login_username,
                        "Username",
                        false,
                        window,
                        cx,
                    ))
                    .child(self.text_input(
                        "login-pass",
                        InputField::LoginPass,
                        &self.login_pass_focus,
                        &self.login_password,
                        "Password or session token",
                        true,
                        window,
                        cx,
                    ))
                    .child(
                        ui::primary_button("login-submit", Some(Icon::Server), "Sign in").on_click(
                            cx.listener(|this, _ev, _w, cx| this.submit_login(cx)),
                        ),
                    ),
            )
            .into_any_element()
    }

    fn render_player_overlay(&self, play: &PlayResponse, cx: &mut Context<Self>) -> AnyElement {
        let snap = self.video_state;
        let pct = if snap.duration > 0.0 {
            (snap.position / snap.duration).clamp(0.0, 1.0) as f32
        } else {
            0.0
        };
        let next_ep = play.next.clone();

        div()
            .size_full()
            .flex()
            .flex_col()
            .justify_between()
            .p(px(24.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .px(px(16.))
                    .py(px(12.))
                    .rounded(px(theme::RADIUS_LG))
                    .bg(theme::scrim(0.72))
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .child(
                                div()
                                    .text_base()
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .text_color(theme::snow(0.98))
                                    .child(play.title.clone().unwrap_or_else(|| "Now Playing".into())),
                            )
                            .when_some(play.subtitle.clone(), |el, sub| {
                                el.child(div().text_xs().text_color(theme::snow(0.7)).child(sub))
                            }),
                    )
                    .child(
                        ui::icon_button(
                            "player-close",
                            Icon::Close,
                            16.,
                            theme::snow(0.95),
                            theme::snow(0.14),
                        )
                        .on_click(cx.listener(|this, _ev, _w, cx| this.close_player(cx))),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(12.))
                    .p(px(16.))
                    .rounded(px(theme::RADIUS_LG))
                    .bg(theme::scrim(0.76))
                    .child(
                        div()
                            .w_full()
                            .h(px(6.))
                            .rounded(px(3.))
                            .bg(theme::snow(0.22))
                            .overflow_hidden()
                            .child(div().h_full().w(relative(pct)).bg(theme::brand())),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .justify_between()
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap(px(8.))
                                    .child(
                                        ui::icon_button(
                                            "player-back10",
                                            Icon::Back,
                                            16.,
                                            theme::snow(0.95),
                                            theme::snow(0.14),
                                        )
                                        .on_click(cx.listener(|_this, _ev, _w, _cx| {
                                            video::seek_by(-metrics::SEEK_STEP_SEC);
                                        })),
                                    )
                                    .child(
                                        ui::icon_button(
                                            "player-toggle",
                                            if snap.playing {
                                                Icon::Pause
                                            } else {
                                                Icon::Play
                                            },
                                            16.,
                                            theme::snow(0.95),
                                            theme::brand(),
                                        )
                                        .on_click(cx.listener(|_this, _ev, _w, _cx| {
                                            video::toggle_play();
                                        })),
                                    )
                                    .child(
                                        ui::icon_button(
                                            "player-fwd10",
                                            Icon::Forward,
                                            16.,
                                            theme::snow(0.95),
                                            theme::snow(0.14),
                                        )
                                        .on_click(cx.listener(|_this, _ev, _w, _cx| {
                                            video::seek_by(metrics::SEEK_STEP_SEC);
                                        })),
                                    )
                                    .child(
                                        ui::icon_button(
                                            "player-mute",
                                            if snap.muted {
                                                Icon::Mute
                                            } else {
                                                Icon::Volume
                                            },
                                            16.,
                                            theme::snow(0.95),
                                            theme::snow(0.14),
                                        )
                                        .on_click(cx.listener(|_this, _ev, _w, _cx| {
                                            video::toggle_mute();
                                        })),
                                    )
                                    .child(
                                        div()
                                            .text_xs()
                                            .text_color(theme::snow(0.82))
                                            .ml(px(6.))
                                            .child(format!(
                                                "{} / {}",
                                                format_time(snap.position),
                                                format_time(snap.duration)
                                            )),
                                    ),
                            )
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap(px(8.))
                                    .when_some(next_ep, |el, next| {
                                        let fid = next.file_id;
                                        el.child(
                                            ui::primary_button(
                                                "player-next",
                                                Some(Icon::SkipForward),
                                                "Next episode",
                                            )
                                            .on_click(cx.listener(move |this, _ev, _w, cx| {
                                                this.start_playback(fid, cx);
                                            })),
                                        )
                                    })
                                    .child(
                                        ui::icon_button(
                                            "player-fs",
                                            Icon::Fullscreen,
                                            16.,
                                            theme::snow(0.95),
                                            theme::snow(0.14),
                                        )
                                        .on_click(cx.listener(|_this, _ev, _w, _cx| {
                                            video::toggle_fullscreen();
                                        })),
                                    ),
                            ),
                    ),
            )
            .into_any_element()
    }
}

impl Render for FluxWebApp {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if let Some(play) = self.playing.clone() {
            return div()
                .id("flux-player-stage")
                .track_focus(&self.root_focus)
                .size_full()
                .on_key_down(cx.listener(|this, ev: &KeyDownEvent, _w, cx| {
                    match ev.keystroke.key.as_str() {
                        "escape" => this.close_player(cx),
                        "space" | "k" => video::toggle_play(),
                        "left" | "j" => video::seek_by(-metrics::SEEK_STEP_SEC),
                        "right" | "l" => video::seek_by(metrics::SEEK_STEP_SEC),
                        "m" => video::toggle_mute(),
                        "f" => video::toggle_fullscreen(),
                        _ => {}
                    }
                }))
                .child(self.render_player_overlay(&play, cx))
                .into_any_element();
        }

        if !self.authenticated {
            return self.render_login(window, cx);
        }

        let content = match &self.screen {
            Screen::Home => self.render_home(cx),
            Screen::Library => self.render_library(cx),
            Screen::Watchlist => self.render_watchlist(cx),
            Screen::Search => self.render_search(window, cx),
            Screen::Detail(_) => self.render_detail(cx),
            Screen::Settings => self.render_settings(window, cx),
        };

        div()
            .id("flux-web-root")
            .track_focus(&self.root_focus)
            .size_full()
            .flex()
            .flex_col()
            .bg(theme::background())
            .text_color(theme::foreground())
            .font_family("Archivo")
            .child(self.render_top_nav(cx))
            .child(
                div()
                    .id("flux-scroll-body")
                    .flex_1()
                    .overflow_y_scroll()
                    .px(px(28.))
                    .py(px(24.))
                    .child(
                        div()
                            .w_full()
                            .max_w(px(metrics::PAGE_MAX_WIDTH))
                            .mx_auto()
                            .flex()
                            .flex_col()
                            .gap(px(16.))
                            .when_some(self.error.clone(), |el, err| {
                                el.child(ui::banner(err, theme::danger()))
                            })
                            .when_some(self.notice.clone(), |el, note| {
                                el.child(ui::banner(note, theme::brand()))
                            })
                            .child(content),
                    ),
            )
            .into_any_element()
    }
}

fn build_progress(item_id: i64, snap: VideoSnapshot) -> ProgressUpdate {
    let dur = (snap.duration > 0.0).then_some(snap.duration);
    ProgressUpdate {
        item_id,
        position: snap.position,
        duration: dur,
        played: snap.ended || dur.is_some_and(|d| snap.position / d >= metrics::PLAYED_RATIO),
    }
}

fn format_time(seconds: f64) -> String {
    let total = seconds.max(0.0) as u64;
    let h = total / 3600;
    let m = (total % 3600) / 60;
    let s = total % 60;
    if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m}:{s:02}")
    }
}

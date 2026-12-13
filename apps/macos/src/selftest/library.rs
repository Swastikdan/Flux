//! `--library-test`: library screens, next-up playback and Continue
//! Watching on the real window.

use std::path::PathBuf;
use std::time::{Duration, Instant};

use gpui_kit::{px, size, Context, Keystroke, Window};

use crate::app::PlayerView;

use super::{click, key, mouse_click, screenshot, sleep, wait_until, Report};

/// Falls back to an empty value on the Home screen when the view is gone.
trait PairDefault<A: Default, B> {
    fn unwrap_or_default_pair(self) -> (A, B);
}

impl<A: Default> PairDefault<A, crate::library_ui::Screen>
    for anyhow::Result<(A, crate::library_ui::Screen)>
{
    fn unwrap_or_default_pair(self) -> (A, crate::library_ui::Screen) {
        self.unwrap_or((A::default(), crate::library_ui::Screen::Home))
    }
}

/// `--library-test DIR`: waits for the initial scan, screenshots each library
/// screen, plays the show's next-up episode with the settings menu and volume
/// popover open, closes back to Home and checks Continue Watching.
pub fn run_library(dir: PathBuf, window: &mut Window, cx: &mut Context<PlayerView>) {
    cx.spawn_in(window, async move |this, cx| {
        let mut report = Report {
            checks: Vec::new(),
            screenshots: Vec::new(),
        };
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(20) {
            let ready = this
                .update(cx, |v, _| {
                    !v.catalog.status.lock().running && !v.items.is_empty()
                })
                .unwrap_or(false);
            if ready {
                break;
            }
            sleep(cx, 200).await;
        }
        sleep(cx, 500).await;
        let (items, shows, libraries) = this
            .update(cx, |v, _| {
                (v.items.len(), v.shows().len(), v.libraries.len())
            })
            .unwrap_or_default();
        report.check(
            "scan populates catalog",
            items > 0,
            format!("{libraries} libraries, {items} items, {shows} shows"),
        );
        screenshot(&this, cx, &dir, "lib-1-home", &mut report).await;
        this.update_in(cx, |_, window, _| window.resize(size(px(640.), px(390.))))
            .ok();
        screenshot(&this, cx, &dir, "lib-1-home-compact", &mut report).await;
        this.update_in(cx, |_, window, _| window.resize(size(px(1280.), px(760.))))
            .ok();
        for (name, screen) in [
            ("lib-2-library", crate::library_ui::Screen::Library),
            ("lib-3-shows", crate::library_ui::Screen::Shows),
            ("lib-5-settings", crate::library_ui::Screen::Settings),
            ("lib-5b-libraries", crate::library_ui::Screen::Libraries),
        ] {
            this.update(cx, |v, cx| {
                v.screen = screen;
                cx.notify();
            })
            .ok();
            screenshot(&this, cx, &dir, name, &mut report).await;
        }
        {
            use crate::settings_ui::SettingsSection as S;
            for (name, section) in [
                ("set-overview", S::Overview),
                ("set-libraries", S::Libraries),
                ("set-matches", S::FixMatches),
                ("set-metadata", S::Metadata),
                ("set-maintenance", S::Maintenance),
            ] {
                this.update(cx, |v, cx| {
                    v.screen = crate::library_ui::Screen::Settings;
                    v.settings_section = section;
                    cx.notify();
                })
                .ok();
                screenshot(&this, cx, &dir, name, &mut report).await;
                if section == S::FixMatches {
                    let row_laid_out = this
                        .update(cx, |v, _| {
                            v.fix_matches_scroll.0.borrow().last_item_size.is_some()
                        })
                        .unwrap_or(false);
                    report.check(
                        "Fix Matches lays out virtual rows",
                        row_laid_out,
                        format!("laid out {row_laid_out}"),
                    );
                }
            }
            // Libraries stays reachable from every section (it used to vanish).
            this.update(cx, |v, cx| {
                v.settings_section = S::Overview;
                cx.notify();
            })
            .ok();
        }
        this.update_in(cx, |v, window, cx| {
            v.screen = crate::library_ui::Screen::Settings;
            v.settings_section = crate::settings_ui::SettingsSection::Playback;
            window.resize(size(px(640.), px(390.)));
            cx.notify();
        })
        .ok();
        sleep(cx, 350).await;
        let quarter = cx.update(|window, _| window.viewport_size()).ok();
        report.check(
            "quarter-screen window",
            quarter == Some(size(px(640.), px(390.))),
            format!("{quarter:?}"),
        );
        // The wrapped settings nav pushes the dropdown below the fold.
        this.update(cx, |v, cx| {
            v.shell_scroll
                .set_offset(gpui_kit::point(px(0.), px(-100.)));
            cx.notify();
        })
        .ok();
        sleep(cx, 250).await;
        click(&this, cx, 503., 214.).await;
        let subtitle_open = this
            .update_in(cx, |v, window, cx| {
                v.select_focused("subtitle_lang", window, cx)
            })
            .unwrap_or(false);
        report.check(
            "subtitle dropdown opens with a stationary pointer",
            subtitle_open,
            format!("open {subtitle_open}"),
        );
        screenshot(&this, cx, &dir, "lib-quarter-subtitle-menu", &mut report).await;
        // Kit menu rows: Default, then English at about y=52 in this window.
        click(&this, cx, 502., 52.).await;
        let selected = this
            .update(cx, |v, _| v.catalog.setting("subtitle_lang"))
            .ok()
            .flatten();
        report.check(
            "subtitle menu selects a language",
            selected.as_deref() == Some("eng"),
            format!("{selected:?}"),
        );
        this.update_in(cx, |v, window, cx| {
            v.open_select = None;
            v.shell_scroll.set_offset(gpui_kit::point(px(0.), px(0.)));
            window.resize(size(px(640.), px(760.)));
            cx.notify();
        })
        .ok();
        sleep(cx, 350).await;
        let half = cx.update(|window, _| window.viewport_size()).ok();
        report.check(
            "half-screen window",
            half == Some(size(px(640.), px(760.))),
            format!("{half:?}"),
        );
        click(&this, cx, 495., 428.).await;
        let audio_open = this
            .update_in(cx, |v, window, cx| {
                v.select_focused("audio_lang", window, cx)
            })
            .unwrap_or(false);
        report.check(
            "audio dropdown opens with a stationary pointer",
            audio_open,
            format!("open {audio_open}"),
        );
        screenshot(&this, cx, &dir, "lib-half-audio-menu", &mut report).await;
        this.update(cx, |v, cx| {
            v.open_select = None;
            v.screen = crate::library_ui::Screen::Settings;
            v.settings_section = crate::settings_ui::SettingsSection::Libraries;
            cx.notify();
        })
        .ok();
        sleep(cx, 250).await;
        screenshot(&this, cx, &dir, "lib-half-libraries", &mut report).await;
        click(&this, cx, 540., 240.).await;
        let adding = this.update(cx, |v, _| v.add_library_open).unwrap_or(false);
        report.check(
            "Add a Library opens the type picker",
            adding,
            format!("open {adding}"),
        );
        screenshot(&this, cx, &dir, "lib-half-add-library", &mut report).await;
        this.update_in(cx, |v, window, cx| {
            v.add_library_open = false;
            v.screen = crate::library_ui::Screen::Settings;
            window.resize(size(px(1280.), px(390.)));
            cx.notify();
        })
        .ok();
        screenshot(&this, cx, &dir, "lib-horizontal-half-settings", &mut report).await;
        let horizontal = cx.update(|window, _| window.viewport_size()).ok();
        report.check(
            "horizontal half-screen window",
            horizontal == Some(size(px(1280.), px(390.))),
            format!("{horizontal:?}"),
        );

        this.update(cx, |v, cx| {
            v.settings_section = crate::settings_ui::SettingsSection::Overview;
            cx.notify();
        })
        .ok();
        sleep(cx, 300).await;
        click(&this, cx, 1158., 169.).await;
        let started = Instant::now();
        let update_status = loop {
            use crate::updates::UpdateStatus;
            match this.update(cx, |v, _| v.update_status.clone()) {
                Ok(UpdateStatus::Current) => break Some("Up to date".to_string()),
                Ok(UpdateStatus::Available { version, .. }) => {
                    break Some(format!("Update available: {version}"))
                }
                Ok(UpdateStatus::Failed) => break Some("Network error shown".into()),
                Ok(UpdateStatus::Checking) if started.elapsed() < Duration::from_secs(15) => {
                    sleep(cx, 150).await
                }
                _ => break None,
            }
        };
        report.check(
            "Check for updates displays a result",
            update_status.is_some(),
            format!("{update_status:?}"),
        );
        screenshot(&this, cx, &dir, "lib-settings-updates", &mut report).await;
        this.update_in(cx, |_, window, _| window.resize(size(px(1280.), px(760.))))
            .ok();

        let first_show = this
            .update(cx, |v, _| {
                v.shows()
                    .first()
                    .map(|s| (s.key.clone(), s.next_up().map(|e| e.path.clone())))
            })
            .ok()
            .flatten();
        if let Some((show_key, next)) = first_show {
            this.update(cx, |v, cx| {
                v.screen = crate::library_ui::Screen::Show(show_key);
                cx.notify();
            })
            .ok();
            screenshot(&this, cx, &dir, "lib-4-show", &mut report).await;
            this.update_in(cx, |_, window, _| window.resize(size(px(640.), px(390.))))
                .ok();
            screenshot(&this, cx, &dir, "lib-4-show-compact", &mut report).await;
            this.update_in(cx, |_, window, _| window.resize(size(px(1280.), px(760.))))
                .ok();
            // Start from no progress so the menu always has two rows (Play,
            // then the watched toggle) whatever earlier runs left behind.
            this.update(cx, |v, cx| {
                if let Some(path) = v
                    .shows()
                    .first()
                    .and_then(|s| s.episodes().next().map(|e| e.path.clone()))
                {
                    v.catalog.set_watched(&path, false);
                    v.reload_catalog(cx);
                }
                cx.notify();
            })
            .ok();
            sleep(cx, 200).await;
            mouse_click(&this, cx, 120., 671., true).await;
            let episode_menu = this
                .update(cx, |v, _| {
                    v.episode_menu.as_ref().map(|(path, _)| path.clone())
                })
                .ok()
                .flatten();
            report.check(
                "right-click opens the episode action menu",
                episode_menu.is_some(),
                format!("{episode_menu:?}"),
            );
            screenshot(&this, cx, &dir, "lib-episode-context", &mut report).await;
            if let Some(episode) = episode_menu {
                click(&this, cx, 160., 605.).await;
                let watched = this
                    .update(cx, |v, _| {
                        v.catalog.progress(&episode).is_some_and(|p| p.watched())
                    })
                    .unwrap_or(false);
                report.check(
                    "episode menu marks watched",
                    watched,
                    format!("watched {watched}"),
                );
                mouse_click(&this, cx, 120., 671., true).await;
                let reopened = this
                    .update(cx, |v, _| v.episode_menu.is_some())
                    .unwrap_or(false);
                click(&this, cx, 160., 605.).await;
                let progress = this
                    .update(cx, |v, _| v.catalog.progress(&episode))
                    .ok()
                    .flatten();
                let removed = progress.as_ref().is_none_or(|p| !p.watched());
                report.check(
                    "episode menu removes watched state",
                    removed,
                    format!(
                        "menu reopened {reopened}, progress {:?}",
                        progress.map(|p| (p.position, p.watched()))
                    ),
                );
            }
            key(&this, cx, "escape").await;
            if let Some(path) = next {
                this.update_in(cx, |v, window, cx| v.open(&path, window, cx))
                    .ok();
                let loaded = wait_until(&this, cx, 10_000, |s| s.loaded && s.position > 1.5).await;
                let next = this
                    .update(cx, |v, _| v.next_episode.clone())
                    .ok()
                    .flatten();
                report.check(
                    "plays next-up from show page",
                    loaded,
                    format!("next episode: {next:?}"),
                );
                this.update(cx, |v, cx| {
                    let _ = v.player.seek_to(40.0);
                    v.pin_controls = true;
                    v.menu = Some(crate::app::Menu::More);
                    cx.notify();
                })
                .ok();
                screenshot(&this, cx, &dir, "lib-6-player-settings", &mut report).await;
                this.update(cx, |v, cx| {
                    v.menu = None;
                    v.debug_open_volume();
                    cx.notify();
                })
                .ok();
                screenshot(&this, cx, &dir, "lib-7-player-volume", &mut report).await;
                this.update_in(cx, |v, window, cx| {
                    v.pin_controls = false;
                    v.close_media(window, cx);
                    v.screen = crate::library_ui::Screen::Home;
                })
                .ok();
                sleep(cx, 600).await;
                let resumable = this
                    .update(cx, |v, _| {
                        v.items
                            .iter()
                            .filter(|i| i.progress.is_some_and(|p| p.resumable()))
                            .count()
                    })
                    .unwrap_or(0);
                report.check(
                    "Continue Watching after closing mid-episode",
                    resumable > 0,
                    format!("{resumable} resumable"),
                );
                screenshot(&this, cx, &dir, "lib-8-home-continue", &mut report).await;
            }
        }
        // Search: open the page from the top bar, focus its field and type
        // through real key dispatch.
        this.update(cx, |v, cx| {
            v.screen = crate::library_ui::Screen::Search;
            cx.notify();
        })
        .ok();
        sleep(cx, 200).await;
        cx.update(|window, cx| {
            if let Some(view) = this.upgrade() {
                let focus = view.read(cx).search_focus.clone();
                window.focus(&focus, cx);
            }
        })
        .ok();
        for key in ["s", "e", "c", "o", "n", "d"] {
            cx.update(|window, cx| {
                window.dispatch_keystroke(Keystroke::parse(key).unwrap(), cx);
            })
            .ok();
            sleep(cx, 60).await;
        }
        sleep(cx, 300).await;
        let (query, screen) = this
            .update(cx, |v, _| (v.search_query.clone(), v.screen.clone()))
            .unwrap_or_default_pair();
        report.check(
            "typing in search opens results",
            query == "second" && screen == crate::library_ui::Screen::Search,
            format!("query {query:?}, screen {screen:?}"),
        );
        screenshot(&this, cx, &dir, "lib-9-search", &mut report).await;

        // Personal lists and a movie page.
        let movie = this
            .update(cx, |v, _| {
                v.visible_movies()
                    .into_iter()
                    .find(|m| m.year.is_some())
                    .map(|m| m.path)
            })
            .ok()
            .flatten();
        if let Some(path) = movie {
            this.update(cx, |v, cx| {
                let key = crate::catalog::TitleKey::Movie(path.clone());
                v.catalog.toggle_mark(&key, crate::catalog::Mark::Watchlist);
                v.catalog.set_rating(&key, 4);
                if let Some(id) = v.catalog.create_collection("Weekend Picks") {
                    v.catalog.toggle_in_collection(id, &key);
                }
                v.catalog.set_watched(&path, true);
                v.reload_catalog(cx);
                v.screen = crate::library_ui::Screen::Movie(path.clone());
                cx.notify();
            })
            .ok();
            screenshot(&this, cx, &dir, "lib-10-movie", &mut report).await;
            let (watchlist, collections, history) = this
                .update(cx, |v, _| {
                    (
                        v.personal.marked(crate::catalog::Mark::Watchlist).len(),
                        v.personal.collections.len(),
                        v.personal.history.len(),
                    )
                })
                .unwrap_or_default();
            report.check(
                "watchlist, collection, history persist",
                watchlist == 1 && collections == 1 && history >= 1,
                format!("watchlist {watchlist}, collections {collections}, history {history}"),
            );
            for (name, screen) in [
                ("lib-11-watchlist", crate::library_ui::Screen::Watchlist),
                ("lib-12-collections", crate::library_ui::Screen::Collections),
                ("lib-13-history", crate::library_ui::Screen::History),
            ] {
                this.update(cx, |v, cx| {
                    v.screen = screen;
                    cx.notify();
                })
                .ok();
                screenshot(&this, cx, &dir, name, &mut report).await;
            }
        }
        let _ = std::fs::write(dir.join("library-report.json"), report.json());
        cx.update(|_, cx| cx.quit()).ok();
    })
    .detach();
}

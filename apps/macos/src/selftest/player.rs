//! `--self-test`: playback, track switching, shortcuts, seek previews,
//! resize, fullscreen and Picture in Picture on the real window.

use std::path::PathBuf;
use std::time::{Duration, Instant};

use gpui_kit::{px, size, Context, WeakEntity, Window};

use crate::app::PlayerView;
use crate::mpv::TrackKind;

use super::{
    capture, click, get, key, play_button_point, screenshot, sleep, state, time_pos, wait_until,
    Cx, Report,
};

/// Runs the playback self-test and quits once the report is written.
pub fn run(report_path: PathBuf, window: &mut Window, cx: &mut Context<PlayerView>) {
    cx.spawn_in(window, async move |this, cx| {
        let dir = report_path.parent().map(PathBuf::from).unwrap_or_default();
        let mut report = Report {
            checks: Vec::new(),
            screenshots: Vec::new(),
        };

        // 1. Playback starts from the filesystem path.
        let loaded = wait_until(&this, cx, 15_000, |s| s.loaded && s.duration > 0.0).await;
        let s = state(&this, cx);
        report.check(
            "loads local file",
            loaded,
            format!("duration {:.2}s, title {:?}", s.duration, s.title),
        );
        let start = s.position;
        let playing = wait_until(&this, cx, 6_000, |s| s.position > start + 0.8).await;
        report.check(
            "plays",
            playing,
            format!("position advanced to {:.2}s", state(&this, cx).position),
        );

        // 1b. The on-screen play button pauses and resumes.
        let (px_, py_) = play_button_point(cx);
        // Let the chrome auto-hide first: the click must still land.
        sleep(cx, 3_200).await;
        let before = state(&this, cx).paused;
        click(&this, cx, px_, py_).await;
        let toggled = wait_until(&this, cx, 1_500, |s| s.paused != before).await;
        let paused_at = state(&this, cx).position;
        sleep(cx, 2_000).await;
        let paused = state(&this, cx);
        let icon_paused = this
            .update(cx, |view, _| view.state.paused)
            .unwrap_or(before);
        report.check(
            "play button stays paused",
            toggled && icon_paused && paused.paused && (paused.position - paused_at).abs() < 0.15,
            format!(
                "paused {} at {:.2}s (started pause at {paused_at:.2}s)",
                paused.paused, paused.position
            ),
        );
        click(&this, cx, px_, py_).await;
        let back = wait_until(&this, cx, 1_500, |s| s.paused == before).await;
        let resumed_at = state(&this, cx).position;
        let advancing = wait_until(&this, cx, 3_000, |s| {
            !s.paused && s.position > resumed_at + 0.8
        })
        .await;
        report.check(
            "play button resumes",
            back && advancing,
            format!(
                "paused {}, position {:.2}s",
                state(&this, cx).paused,
                state(&this, cx).position
            ),
        );

        // Check playback with a marker saved in the catalog, as the dashboard does.
        let (middle, _) = play_button_point(cx);
        let marker = this
            .update(cx, |view, cx| {
                let Some(path) = view.media.clone() else {
                    return false;
                };
                let intro = crate::catalog::SegmentWindow {
                    start: 0.,
                    end: 24.,
                    confidence: None,
                    submission_count: None,
                };
                view.catalog
                    .save_manual_segment(&path, crate::catalog::SegmentKind::Intro, Some(intro))
                    .unwrap();
                view.manual_segments = view.catalog.manual_segments(&path);
                cx.notify();
                view.skip_action()
                    .is_some_and(|(label, end)| label == "Skip intro" && end == 24.)
            })
            .unwrap_or(false);
        report.check(
            "saved intro marker offers Skip intro",
            marker,
            format!("active {marker}"),
        );
        if marker {
            screenshot(&this, cx, &dir, "skip-intro", &mut report).await;
            click(&this, cx, 2. * middle - 92., py_ + 1.).await;
            let skipped = wait_until(&this, cx, 1_500, |s| s.position >= 23.9).await;
            report.check(
                "Skip intro seeks to marker end",
                skipped,
                format!("position {:.2}s", state(&this, cx).position),
            );
        }
        this.update(cx, |v, cx| {
            if let Some(path) = &v.media {
                let _ =
                    v.catalog
                        .save_manual_segment(path, crate::catalog::SegmentKind::Intro, None);
                v.manual_segments = Default::default();
            }
            cx.notify();
        })
        .ok();

        // 1c. An open menu closes on a press anywhere outside it, including
        // the header above it, and that press does not pause playback.
        this.update(cx, |view, cx| {
            view.toggle_menu_for_test(crate::app::Menu::More);
            cx.notify();
        })
        .ok();
        sleep(cx, 300).await;
        let paused_before = state(&this, cx).paused;
        let (w, _) = play_button_point(cx);
        click(&this, cx, w, 60.0).await;
        let closed = this
            .update(cx, |view, _| view.menu.is_none())
            .unwrap_or(false);
        report.check(
            "menu closes on header press",
            closed && state(&this, cx).paused == paused_before,
            format!("menu closed {closed}, paused {}", state(&this, cx).paused),
        );

        // 1d. The Up Next card's Play now opens the next episode even though
        // it sits over the (hidden) footer.
        let next = this
            .update(cx, |view, _| view.next_episode.clone())
            .ok()
            .flatten();
        if let Some(next) = next {
            let duration = state(&this, cx).duration;
            this.update(cx, |view, _| {
                let _ = view.player.seek_to(duration - 40.0);
            })
            .ok();
            sleep(cx, 3_200).await;
            let (w, h) = cx
                .update(|window, _| {
                    let size = window.viewport_size();
                    (f32::from(size.width), f32::from(size.height))
                })
                .unwrap_or((0.0, 0.0));
            click(&this, cx, w - 178.0, h - 168.0).await;
            sleep(cx, 800).await;
            let now = this.update(cx, |view, _| view.media.clone()).ok().flatten();
            report.check(
                "up next Play now opens next episode",
                now.as_ref() == Some(&next),
                format!("now {:?}", now.map(|p| p.display().to_string())),
            );
            let _ = wait_until(&this, cx, 15_000, |s| s.loaded && s.duration > 0.0).await;
        }

        // 2. Tracks.
        let _ = wait_until(&this, cx, 3_000, |s| !s.tracks.is_empty()).await;
        let s = state(&this, cx);
        let audio: Vec<_> = s.tracks_of(TrackKind::Audio).cloned().collect();
        let subs: Vec<_> = s.tracks_of(TrackKind::Subtitle).cloned().collect();
        report.check(
            "track list",
            !audio.is_empty(),
            format!(
                "audio: [{}]; subtitles: [{}]",
                audio
                    .iter()
                    .map(|t| format!("#{} {} ({})", t.id, t.label(), t.detail()))
                    .collect::<Vec<_>>()
                    .join(", "),
                subs.iter()
                    .map(|t| format!("#{} {} ({})", t.id, t.label(), t.detail()))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        );

        for track in &audio {
            let id = track.id;
            this.update(cx, |view, _| view.player.select_audio(id)).ok();
            let before = state(&this, cx).position;
            let switched = wait_until(&this, cx, 2_000, |s| s.audio_id == Some(id)).await;
            let advancing = wait_until(&this, cx, 2_000, |s| s.position > before + 0.3).await;
            let lang = get(&this, cx, "current-tracks/audio/lang").unwrap_or_default();
            report.check(
                &format!("audio track #{id}"),
                switched && advancing,
                format!(
                    "aid={:?} lang={lang} still playing={advancing}",
                    state(&this, cx).audio_id
                ),
            );
        }

        // 3. Subtitles, embedded and sidecar: each must render text at a cue.
        this.update(cx, |view, _| view.player.set_paused(true)).ok();
        for track in &subs {
            let id = track.id;
            this.update(cx, |view, _| {
                let _ = view.player.select_subtitle(Some(id));
                let _ = view.player.seek_to(3.0);
            })
            .ok();
            let _ = wait_until(&this, cx, 2_000, |s| s.subtitle_id == Some(id)).await;
            sleep(cx, 500).await;
            let text = get(&this, cx, "sub-text").unwrap_or_default();
            report.check(
                &format!(
                    "subtitle #{id} {}",
                    if track.external {
                        "sidecar"
                    } else {
                        "embedded"
                    }
                ),
                !text.trim().is_empty(),
                format!("{} → {:?}", track.label(), text),
            );
        }

        // 4. Preview scrubbing never moves playback.
        this.update(cx, |view, _| {
            let _ = view.player.set_paused(true);
            let _ = view.player.seek_to(5.0);
        })
        .ok();
        sleep(cx, 700).await;
        let anchor = time_pos(&this, cx);
        let duration = state(&this, cx).duration;
        let mut shown = 0;
        for fraction in [0.1f32, 0.3, 0.5, 0.7, 0.9] {
            this.update(cx, |view, cx| {
                view.hover_fraction = Some(fraction);
                cx.notify();
            })
            .ok();
            let wanted = crate::preview::bucket(fraction as f64 * duration);
            let started = Instant::now();
            while started.elapsed() < Duration::from_secs(5) {
                let ready = this
                    .update(cx, |view, _| {
                        view.previews()
                            .is_some_and(|p| p.request(fraction as f64 * duration).is_some())
                    })
                    .unwrap_or(false);
                if ready {
                    shown += 1;
                    break;
                }
                sleep(cx, 40).await;
            }
            let _ = wanted;
        }
        let after_hover = time_pos(&this, cx);
        report.check(
            "hover previews generated",
            shown == 5,
            format!(
                "{shown}/5 frames, {} decoded by the preview core, {} from the disk cache",
                this.update(cx, |v, _| v.previews().map(|p| p.generated()).unwrap_or(0))
                    .unwrap_or(0),
                this.update(cx, |v, _| v.previews().map(|p| p.from_disk()).unwrap_or(0))
                    .unwrap_or(0)
            ),
        );
        report.check(
            "hover previews leave position alone",
            (after_hover - anchor).abs() < 0.01,
            format!("time-pos {anchor:.3}s before, {after_hover:.3}s after"),
        );

        this.update(cx, |view, cx| {
            view.begin_scrub(0.2);
            cx.notify();
        })
        .ok();
        sleep(cx, 400).await;
        this.update(cx, |view, cx| {
            view.update_scrub(0.75);
            cx.notify();
        })
        .ok();
        sleep(cx, 900).await;
        let during_drag = time_pos(&this, cx);
        report.check(
            "drag scrubbing follows on keyframes",
            (during_drag - 0.75 * duration).abs() < 15.0,
            format!(
                "time-pos {during_drag:.3}s near target {:.1}s",
                0.75 * duration
            ),
        );
        let plate_hidden = this
            .update(cx, |view, _| view.preview_seconds().is_none())
            .unwrap_or(false);
        report.check(
            "trickplay plate hidden while scrubbing",
            plate_hidden,
            format!("hidden {plate_hidden}"),
        );
        this.update(cx, |view, cx| {
            view.end_scrub();
            cx.notify();
        })
        .ok();
        let plate_returned = this
            .update(cx, |view, _| view.preview_seconds().is_some())
            .unwrap_or(false);
        report.check(
            "trickplay plate returns on hover",
            plate_returned,
            format!("shown {plate_returned}"),
        );
        this.update(cx, |view, cx| {
            view.hover_fraction = None;
            cx.notify();
        })
        .ok();
        let target = 0.75 * duration;
        let started = Instant::now();
        let mut released = time_pos(&this, cx);
        while started.elapsed() < Duration::from_secs(3) && (released - target).abs() >= 1.0 {
            sleep(cx, 100).await;
            released = time_pos(&this, cx);
        }
        report.check(
            "release commits the seek",
            (released - 0.75 * duration).abs() < 1.0,
            format!("time-pos {released:.2}s, target {:.2}s", 0.75 * duration),
        );

        // 5. Shortcuts through real key dispatch.
        this.update(cx, |view, _| {
            let _ = view.player.seek_to(10.0);
        })
        .ok();
        sleep(cx, 500).await;
        let paused = state(&this, cx).paused;
        key(&this, cx, "space").await;
        report.check(
            "Space toggles play",
            state(&this, cx).paused != paused,
            format!("paused {paused} → {}", state(&this, cx).paused),
        );
        key(&this, cx, "k").await;
        report.check(
            "K toggles play",
            state(&this, cx).paused == paused,
            format!("paused → {}", state(&this, cx).paused),
        );
        let before = time_pos(&this, cx);
        key(&this, cx, "right").await;
        let after = time_pos(&this, cx);
        report.check(
            "→ seeks +10s",
            (after - before - 10.0).abs() < 1.5,
            format!("{before:.2}s → {after:.2}s"),
        );
        key(&this, cx, "j").await;
        let back = time_pos(&this, cx);
        report.check(
            "J seeks −10s",
            (after - back - 10.0).abs() < 1.5,
            format!("{after:.2}s → {back:.2}s"),
        );
        let volume = state(&this, cx).volume;
        key(&this, cx, "down").await;
        report.check(
            "↓ lowers volume",
            state(&this, cx).volume < volume,
            format!("{volume} → {}", state(&this, cx).volume),
        );
        key(&this, cx, "m").await;
        let muted = state(&this, cx).muted;
        key(&this, cx, "m").await;
        report.check(
            "M toggles mute",
            muted && !state(&this, cx).muted,
            format!("muted {muted}"),
        );
        if !subs.is_empty() {
            let sid = state(&this, cx).subtitle_id;
            key(&this, cx, "c").await;
            let toggled = state(&this, cx).subtitle_id;
            key(&this, cx, "c").await;
            report.check(
                "C toggles subtitles",
                sid != toggled,
                format!("{sid:?} → {toggled:?} → {:?}", state(&this, cx).subtitle_id),
            );
        }
        if audio.len() > 1 {
            let aid = state(&this, cx).audio_id;
            key(&this, cx, "a").await;
            report.check(
                "A cycles audio",
                state(&this, cx).audio_id != aid,
                format!("{aid:?} → {:?}", state(&this, cx).audio_id),
            );
        }
        key(&this, cx, "]").await;
        report.check(
            "] raises speed",
            (state(&this, cx).speed - 1.25).abs() < 0.01,
            format!("{}", state(&this, cx).speed),
        );
        key(&this, cx, "backspace").await;

        // Exercise the actual speed button and menu hit targets.
        let (middle, _) = play_button_point(cx);
        let width = middle * 2.0;
        click(&this, cx, width - 94.0, 64.0).await;
        let speed_open = this
            .update(cx, |view, _| view.menu == Some(crate::app::Menu::Speed))
            .unwrap_or(false);
        click(&this, cx, width - 160.0, 165.0).await;
        let speed_closed = this
            .update(cx, |view, _| view.menu.is_none())
            .unwrap_or(false);
        let speed = state(&this, cx).speed;
        report.check(
            "speed button opens the menu and applies 1.5×",
            speed_open && speed_closed && (speed - 1.5).abs() < 0.01,
            format!("menu opened {speed_open}, closed {speed_closed}, speed {speed}"),
        );
        key(&this, cx, "backspace").await;

        // 6. Controls over video through resize and fullscreen.
        if let Some(sub) = subs.first() {
            let id = sub.id;
            this.update(cx, |view, _| {
                let _ = view.player.select_subtitle(Some(id));
            })
            .ok();
        }
        this.update(cx, |view, cx| {
            let _ = view.player.seek_to(3.0);
            let _ = view.player.set_paused(false);
            view.pin_controls = true;
            view.hover_fraction = Some(0.42);
            cx.notify();
        })
        .ok();
        sleep(cx, 1200).await;
        screenshot(&this, cx, &dir, "1-windowed", &mut report).await;
        for (index, (w, h)) in [(820.0f32, 500.0f32), (1600., 920.)]
            .into_iter()
            .enumerate()
        {
            this.update_in(cx, |_, window, _| window.resize(size(px(w), px(h))))
                .ok();
            sleep(cx, 900).await;
            let bounds = this.update_in(cx, |_, window, _| window.bounds()).ok();
            let playing = {
                let p = state(&this, cx).position;
                wait_until(&this, cx, 1_500, |s| s.position > p + 0.2).await
            };
            report.check(
                &format!("resize to {w}×{h}"),
                playing,
                format!(
                    "window {:?}, still playing {playing}",
                    bounds.map(|b| b.size)
                ),
            );
            screenshot(
                &this,
                cx,
                &dir,
                &format!("{}-resized-{w}x{h}", index + 2),
                &mut report,
            )
            .await;
        }

        key(&this, cx, "f").await;
        let started = Instant::now();
        let mut fullscreen = false;
        while started.elapsed() < Duration::from_secs(5) && !fullscreen {
            sleep(cx, 200).await;
            fullscreen = this
                .update_in(cx, |_, window, _| window.is_fullscreen())
                .unwrap_or(false);
        }
        sleep(cx, 800).await;
        let p = state(&this, cx).position;
        let playing = wait_until(&this, cx, 1_500, |s| s.position > p + 0.2).await;
        report.check(
            "F enters fullscreen",
            fullscreen && playing,
            format!("fullscreen {fullscreen}, playing {playing}"),
        );
        screenshot(&this, cx, &dir, "4-fullscreen", &mut report).await;
        this.update(cx, |view, cx| {
            view.hover_fraction = None;
            view.menu = Some(crate::app::Menu::More);
            cx.notify();
        })
        .ok();
        screenshot(&this, cx, &dir, "5-fullscreen-audio-menu", &mut report).await;
        this.update(cx, |view, cx| {
            view.menu = Some(crate::app::Menu::Subtitles);
            cx.notify();
        })
        .ok();
        screenshot(&this, cx, &dir, "6-fullscreen-subtitle-menu", &mut report).await;
        this.update(cx, |view, cx| {
            view.menu = None;
            cx.notify();
        })
        .ok();
        key(&this, cx, "escape").await;
        sleep(cx, 2000).await;
        let windowed = !this
            .update_in(cx, |_, window, _| window.is_fullscreen())
            .unwrap_or(true);
        report.check(
            "Escape leaves fullscreen",
            windowed,
            format!("windowed {windowed}"),
        );

        // 6b. Picture in Picture: the same core keeps playing in a floating
        // window, survives loading another file, and returns to the player
        // by shortcut or when the floating window closes itself.
        let pip = |this: &WeakEntity<PlayerView>, cx: &mut Cx| {
            this.update(cx, |view, _| {
                (view.player.pip_active(), view.video.is_some())
            })
            .unwrap_or((false, true))
        };
        let sid = state(&this, cx).subtitle_id;
        key(&this, cx, "p").await;
        sleep(cx, 900).await;
        let (active, embedded) = pip(&this, cx);
        let p = state(&this, cx).position;
        let playing = wait_until(&this, cx, 1_500, |s| s.position > p + 0.2).await;
        report.check(
            "P enters Picture in Picture",
            active && !embedded && playing && state(&this, cx).subtitle_id == sid,
            format!("floating {active}, embedded {embedded}, playing {playing}, subtitle {sid:?}"),
        );
        let frame = this
            .update(cx, |view, _| view.player.pip_frame())
            .ok()
            .flatten();
        capture(frame, &dir, "6b-pip-window", &mut report);
        screenshot(&this, cx, &dir, "6c-pip-player", &mut report).await;
        if let Some(media) = this.update(cx, |view, _| view.media.clone()).ok().flatten() {
            this.update_in(cx, |view, window, cx| {
                view.open_at(&media, Some(5.0), window, cx)
            })
            .ok();
            let reloaded = wait_until(&this, cx, 6_000, |s| s.loaded && s.position > 5.2).await;
            let (active, _) = pip(&this, cx);
            report.check(
                "next file plays in Picture in Picture",
                reloaded && active,
                format!("playing {reloaded}, floating {active}"),
            );
        }
        key(&this, cx, "p").await;
        let (active, embedded) = pip(&this, cx);
        let p = state(&this, cx).position;
        let playing = wait_until(&this, cx, 1_500, |s| s.position > p + 0.2).await;
        report.check(
            "P returns the video",
            !active && embedded && playing,
            format!("floating {active}, embedded {embedded}, playing {playing}"),
        );
        screenshot(&this, cx, &dir, "6d-pip-returned", &mut report).await;
        key(&this, cx, "p").await;
        // What closing the floating window does, without its title bar.
        this.update(cx, |view, _| view.player.exit_pip()).ok();
        sleep(cx, 400).await;
        let (active, embedded) = pip(&this, cx);
        report.check(
            "closing Picture in Picture returns the video",
            !active && embedded,
            format!("floating {active}, embedded {embedded}"),
        );

        // 7. Auto-hide after inactivity while playing.
        this.update(cx, |view, cx| {
            view.pin_controls = false;
            cx.notify();
        })
        .ok();
        sleep(cx, 3800).await;
        screenshot(&this, cx, &dir, "7-controls-hidden", &mut report).await;

        let _ = std::fs::write(&report_path, report.json());
        eprintln!("[self-test] report written to {}", report_path.display());
        cx.update(|_, cx| cx.quit()).ok();
    })
    .detach();
}

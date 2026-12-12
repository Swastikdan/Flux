//! `--self-test REPORT.json`: drives the real window through playback,
//! track switching, shortcuts, seek previews, resize and fullscreen, writes a
//! JSON report plus window screenshots next to it, then quits.
//!
//! Keystrokes go through GPUI's normal dispatch (`Window::dispatch_keystroke`),
//! so they exercise the same handlers a person pressing keys would.
//!
//! - [`player`]: `--self-test`, the playback walkthrough.
//! - [`library`]: `--library-test`, the library walkthrough.
//! - This module: the JSON [`Report`] and the input and screenshot helpers
//!   both share.

mod library;
mod player;

use std::ffi::c_void;
use std::fmt::Write as _;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use gpui_kit::{AsyncWindowContext, Keystroke, WeakEntity};

use crate::app::PlayerView;
use crate::mpv::{self, PlaybackState};

pub use library::run_library;
pub use player::run;

/// Pass/fail checks and screenshot paths, written out as JSON at the end.
pub(super) struct Report {
    pub(super) checks: Vec<(String, bool, String)>,
    pub(super) screenshots: Vec<String>,
}

impl Report {
    pub(super) fn check(&mut self, name: &str, ok: bool, detail: impl Into<String>) {
        let detail = detail.into();
        eprintln!(
            "[self-test] {} {name}: {detail}",
            if ok { "PASS" } else { "FAIL" }
        );
        self.checks.push((name.into(), ok, detail));
    }

    pub(super) fn json(&self) -> String {
        let escape = |s: &str| {
            s.replace('\\', "\\\\")
                .replace('"', "\\\"")
                .replace('\n', "\\n")
        };
        let mut out = String::from("{\n  \"passed\": ");
        let _ = write!(
            out,
            "{},\n  \"checks\": [\n",
            self.checks.iter().all(|(_, ok, _)| *ok)
        );
        for (index, (name, ok, detail)) in self.checks.iter().enumerate() {
            let _ = write!(
                out,
                "    {{\"name\": \"{}\", \"ok\": {ok}, \"detail\": \"{}\"}}{}\n",
                escape(name),
                escape(detail),
                if index + 1 == self.checks.len() {
                    ""
                } else {
                    ","
                }
            );
        }
        out.push_str("  ],\n  \"screenshots\": [");
        out.push_str(
            &self
                .screenshots
                .iter()
                .map(|s| format!("\"{}\"", escape(s)))
                .collect::<Vec<_>>()
                .join(", "),
        );
        out.push_str("]\n}\n");
        out
    }
}

pub(super) type Cx = AsyncWindowContext;

pub(super) async fn sleep(cx: &mut Cx, ms: u64) {
    cx.background_executor()
        .timer(Duration::from_millis(ms))
        .await;
}

pub(super) fn state(this: &WeakEntity<PlayerView>, cx: &mut Cx) -> PlaybackState {
    this.update(cx, |view, _| view.player.snapshot())
        .unwrap_or_default()
}

pub(super) fn get(this: &WeakEntity<PlayerView>, cx: &mut Cx, name: &str) -> Option<String> {
    this.update(cx, |view, _| view.player.get(name))
        .ok()
        .flatten()
}

pub(super) fn time_pos(this: &WeakEntity<PlayerView>, cx: &mut Cx) -> f64 {
    get(this, cx, "time-pos")
        .and_then(|v| v.parse().ok())
        .unwrap_or(f64::NAN)
}

pub(super) async fn wait_until(
    this: &WeakEntity<PlayerView>,
    cx: &mut Cx,
    timeout_ms: u64,
    mut predicate: impl FnMut(&PlaybackState) -> bool,
) -> bool {
    let started = Instant::now();
    while started.elapsed() < Duration::from_millis(timeout_ms) {
        if predicate(&state(this, cx)) {
            return true;
        }
        sleep(cx, 50).await;
    }
    false
}

pub(super) async fn key(this: &WeakEntity<PlayerView>, cx: &mut Cx, keystroke: &'static str) {
    let keystroke = Keystroke::parse(keystroke).expect("keystroke");
    let _ = this;
    cx.update(|window, cx| {
        cx.activate(true);
        window.activate_window();
    })
    .ok();
    cx.update(|window, cx| {
        window.dispatch_keystroke(keystroke, cx);
    })
    .ok();
    sleep(cx, 350).await;
}

/// Clicks at window point (x, y) through the window's real NSEvent path,
/// so it goes through GPUI hit-testing exactly like a person's click.
pub(super) async fn click(this: &WeakEntity<PlayerView>, cx: &mut Cx, x: f32, y: f32) {
    mouse_click(this, cx, x, y, false).await;
}

pub(super) async fn mouse_click(
    this: &WeakEntity<PlayerView>,
    cx: &mut Cx,
    x: f32,
    y: f32,
    right: bool,
) {
    let Ok(view) = this.update(cx, |view, _| view.gpui_view) else {
        return;
    };
    let (down, up) = if right { (3, 4) } else { (1, 2) };
    for (kind, wait) in [(0, 120u64), (down, 60), (up, 0)] {
        mpv::debug_mouse(view as *mut c_void, kind, x as f64, y as f64);
        sleep(cx, wait).await;
    }
    sleep(cx, 400).await;
}

/// Window-space centre of the transport's play button.
pub(super) fn play_button_point(cx: &mut Cx) -> (f32, f32) {
    cx.update(|window, _| {
        let size = window.viewport_size();
        (
            f32::from(size.width) / 2.0,
            f32::from(size.height) - 18.0 - 32.0,
        )
    })
    .unwrap_or((0.0, 0.0))
}

pub(super) async fn screenshot(
    this: &WeakEntity<PlayerView>,
    cx: &mut Cx,
    dir: &PathBuf,
    name: &str,
    report: &mut Report,
) {
    // Region capture records whatever is on screen there, so the player
    // must be the frontmost window first.
    cx.update(|window, cx| {
        cx.activate(true);
        window.activate_window();
    })
    .ok();
    sleep(cx, 700).await;
    // Capture the window's screen rectangle: what a person would see,
    // including the libmpv surface beneath GPUI's layer.
    let frame = this
        .update(cx, |view, _| {
            mpv::window_frame(view.gpui_view as *mut c_void)
        })
        .ok()
        .flatten();
    capture(frame, dir, name, report);
}

/// Captures a top-left screen rectangle to `dir/name.png`.
pub(super) fn capture(frame: Option<[f64; 4]>, dir: &PathBuf, name: &str, report: &mut Report) {
    let path = dir.join(format!("{name}.png"));
    let Some([x, y, w, h]) = frame else {
        report.check(&format!("screenshot {name}"), false, "no window frame");
        return;
    };
    let status = std::process::Command::new("/usr/sbin/screencapture")
        .args(["-x", &format!("-R{x:.0},{y:.0},{w:.0},{h:.0}")])
        .arg(&path)
        .status();
    match status {
        Ok(status) if status.success() && path.exists() => {
            report.screenshots.push(path.display().to_string())
        }
        other => report.check(&format!("screenshot {name}"), false, format!("{other:?}")),
    }
}

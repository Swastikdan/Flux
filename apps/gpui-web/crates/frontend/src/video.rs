//! Bridge to the HTML5 `<video id="flux-video">` element layered beneath the
//! transparent GPUI Web canvas.
//!
//! This mirrors `apps/macos` where `libmpv` draws underneath GPUI's transparent
//! Metal layer, allowing GPUI to render crisp playback controls directly over
//! hardware-decoded browser video.

#[derive(Clone, Copy, Debug, Default)]
pub struct VideoSnapshot {
    pub playing: bool,
    pub position: f64,
    pub duration: f64,
    pub muted: bool,
    pub ended: bool,
}

#[cfg(target_arch = "wasm32")]
mod imp {
    use super::VideoSnapshot;
    use wasm_bindgen::JsCast;
    use web_sys::{HtmlElement, HtmlVideoElement};

    fn stage() -> Option<HtmlElement> {
        web_sys::window()?
            .document()?
            .get_element_by_id("flux-video-stage")?
            .dyn_into::<HtmlElement>()
            .ok()
    }

    fn video() -> Option<HtmlVideoElement> {
        web_sys::window()?
            .document()?
            .get_element_by_id("flux-video")?
            .dyn_into::<HtmlVideoElement>()
            .ok()
    }

    pub fn open(url: &str, start_position: f64) {
        if let Some(el) = stage() {
            let _ = el.class_list().add_1("active");
        }
        if let Some(v) = video() {
            v.set_src(url);
            v.load();
            if start_position > 1.0 {
                v.set_current_time(start_position);
            }
            let _ = v.play();
        }
    }

    pub fn toggle_play() {
        if let Some(v) = video() {
            if v.paused() {
                let _ = v.play();
            } else {
                let _ = v.pause();
            }
        }
    }

    pub fn seek_by(delta: f64) {
        if let Some(v) = video() {
            let dur = v.duration();
            let max = if dur.is_finite() && dur > 0.0 { dur } else { f64::MAX };
            let target = (v.current_time() + delta).clamp(0.0, max);
            v.set_current_time(target);
        }
    }

    #[allow(dead_code)]
    pub fn seek_to(seconds: f64) {
        if let Some(v) = video() {
            let dur = v.duration();
            let max = if dur.is_finite() && dur > 0.0 { dur } else { f64::MAX };
            v.set_current_time(seconds.clamp(0.0, max));
        }
    }

    pub fn toggle_mute() {
        if let Some(v) = video() {
            v.set_muted(!v.muted());
        }
    }

    pub fn toggle_fullscreen() {
        let Some(doc) = web_sys::window().and_then(|w| w.document()) else {
            return;
        };
        if doc.fullscreen_element().is_some() {
            doc.exit_fullscreen();
        } else if let Some(root) = doc.document_element() {
            let _ = root.request_fullscreen();
        }
    }

    pub fn snapshot() -> VideoSnapshot {
        let Some(v) = video() else {
            return VideoSnapshot::default();
        };
        let pos = v.current_time();
        let dur = v.duration();
        VideoSnapshot {
            playing: !v.paused() && !v.ended(),
            position: if pos.is_finite() { pos.max(0.0) } else { 0.0 },
            duration: if dur.is_finite() && dur > 0.0 { dur } else { 0.0 },
            muted: v.muted(),
            ended: v.ended(),
        }
    }

    pub fn close() {
        if let Some(v) = video() {
            let _ = v.pause();
            v.set_src("");
            v.load();
        }
        if let Some(el) = stage() {
            let _ = el.class_list().remove_1("active");
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod imp {
    use super::VideoSnapshot;
    pub fn open(_url: &str, _start_position: f64) {}
    pub fn toggle_play() {}
    pub fn seek_by(_delta: f64) {}
    #[allow(dead_code)]
    pub fn seek_to(_seconds: f64) {}
    pub fn toggle_mute() {}
    pub fn toggle_fullscreen() {}
    pub fn snapshot() -> VideoSnapshot {
        VideoSnapshot::default()
    }
    pub fn close() {}
}

pub use imp::{close, open, seek_by, snapshot, toggle_fullscreen, toggle_mute, toggle_play};

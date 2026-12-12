//! The Rust-callable player interface.
//!
//! The UI holds a [`Player`] and a
//! [`Preview`] directly: a handful of typed methods over the C ABI in
//! `native/flux_mpv.mm`, and a [`PlaybackState`] snapshot that libmpv's event
//! thread keeps current.
//!
//! - [`ffi`]: the raw C declarations.
//! - [`state`]: tracks, chapters and the shared [`PlaybackState`].
//! - [`player`]: the playback core and its commands.
//! - [`preview`]: the independent thumbnail decoder.

mod ffi;
mod player;
mod preview;
mod state;

use std::ffi::{c_int, c_void, CStr, CString};
use std::path::{Path, PathBuf};

use anyhow::{anyhow, bail, Result};

use ffi::*;
pub use player::Player;
pub use preview::{Preview, PreviewFrame};
pub use state::{
    language_key, language_name, same_language, Chapter, PlaybackState, Track, TrackKind,
};

fn mpv_error(code: c_int) -> anyhow::Error {
    let text = unsafe { CStr::from_ptr(flux_error_string(code)) };
    anyhow!("libmpv: {}", text.to_string_lossy())
}

fn check(code: c_int) -> Result<()> {
    if code < 0 {
        Err(mpv_error(code))
    } else {
        Ok(())
    }
}

fn cstring(value: &str) -> CString {
    CString::new(value.replace('\0', "")).expect("nul bytes removed")
}

/// Finds libmpv: explicit override, the
/// copy bundled in the app, then Homebrew.
pub fn find_libmpv() -> Result<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(path) = std::env::var("FLUX_LIBMPV") {
        candidates.push(PathBuf::from(path));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(contents) = exe.parent().and_then(Path::parent) {
            candidates.push(contents.join("Resources/bin/mpv-libs/libmpv.2.dylib"));
            candidates.push(contents.join("Frameworks/libmpv.2.dylib"));
        }
    }
    candidates.push("/opt/homebrew/opt/mpv/lib/libmpv.2.dylib".into());
    candidates.push("/opt/homebrew/lib/libmpv.2.dylib".into());
    candidates
        .into_iter()
        .find(|path| path.exists())
        .ok_or_else(|| {
            anyhow!("libmpv was not found. Install it with `brew install mpv` or set FLUX_LIBMPV.")
        })
}

/// Accepts only an existing regular file and returns its absolute path. URLs
/// never reach libmpv, which keeps the player strictly local.
pub fn local_media_path(path: &Path) -> Result<PathBuf> {
    let absolute =
        std::fs::canonicalize(path).map_err(|error| anyhow!("{}: {error}", path.display()))?;
    if !absolute.is_file() {
        bail!("{} is not a file", absolute.display());
    }
    Ok(absolute)
}

/// The window frame as (x, y, width, height) in top-left screen points.
pub fn window_frame(gpui_view: *mut c_void) -> Option<[f64; 4]> {
    let mut out = [0.0; 4];
    (unsafe { flux_window_frame(gpui_view, out.as_mut_ptr()) } == 0).then_some(out)
}

/// Self-test hook: synthetic mouse event (0 move, 1 down, 2 up) at a point
/// in window content coordinates.
pub fn debug_mouse(gpui_view: *mut c_void, kind: i32, x: f64, y: f64) {
    unsafe { flux_debug_mouse(gpui_view, kind, x, y) }
}

pub fn hide_cursor_until_moved() {
    unsafe { flux_hide_cursor_until_moved() }
}

/// Shows Flux's app icon in the Dock when running an unbundled binary.
pub fn set_app_icon() {
    // A packaged app already has its bundle icon; skip decoding it at launch.
    if std::env::current_exe()
        .is_ok_and(|exe| exe.to_string_lossy().contains(".app/Contents/MacOS/"))
    {
        return;
    }
    static ICON: &[u8] = include_bytes!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../build/icon-mac.png"
    ));
    unsafe { flux_set_app_icon(ICON.as_ptr(), ICON.len()) }
}

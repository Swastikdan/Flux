//! Raw C ABI exported by the AppKit and libmpv sources in `native/`.
//!
//! Only the safe wrappers in [`crate::mpv`] call these; nothing else in the
//! app should reach for them directly.

use std::ffi::{c_char, c_int, c_void};

#[repr(C)]
pub(super) struct RawPlayer {
    _private: [u8; 0],
}
#[repr(C)]
pub(super) struct RawPreview {
    _private: [u8; 0],
}

pub(super) type EventFn = extern "C" fn(*mut c_void, c_int, *const c_char, *const c_char, f64);

extern "C" {
    pub(super) fn flux_player_create(
        libmpv: *const c_char,
        callback: EventFn,
        context: *mut c_void,
        error: *mut c_char,
        error_len: usize,
    ) -> *mut RawPlayer;
    pub(super) fn flux_player_attach(player: *mut RawPlayer, out_view: *mut *mut c_void) -> c_int;
    pub(super) fn flux_player_load(
        player: *mut RawPlayer,
        path: *const c_char,
        start: f64,
    ) -> c_int;
    pub(super) fn flux_player_command(player: *mut RawPlayer, args: *const *const c_char) -> c_int;
    pub(super) fn flux_player_set_property(
        player: *mut RawPlayer,
        name: *const c_char,
        value: *const c_char,
    ) -> c_int;
    pub(super) fn flux_player_get_property(
        player: *mut RawPlayer,
        name: *const c_char,
    ) -> *mut c_char;
    pub(super) fn flux_player_destroy(player: *mut RawPlayer);
    pub(super) fn flux_pip_enter(player: *mut RawPlayer, near_view: *mut c_void) -> c_int;
    pub(super) fn flux_pip_exit(player: *mut RawPlayer);
    pub(super) fn flux_pip_active(player: *mut RawPlayer) -> c_int;
    pub(super) fn flux_pip_frame(player: *mut RawPlayer, out: *mut f64) -> c_int;
    pub(super) fn flux_free(value: *mut c_char);
    pub(super) fn flux_error_string(code: c_int) -> *const c_char;
    pub(super) fn flux_hide_cursor_until_moved();
    pub(super) fn flux_window_frame(gpui_view: *mut c_void, out: *mut f64) -> c_int;
    pub(super) fn flux_debug_mouse(gpui_view: *mut c_void, kind: c_int, x: f64, y: f64);
    pub(super) fn flux_set_app_icon(bytes: *const u8, len: usize);

    pub(super) fn flux_preview_create(
        libmpv: *const c_char,
        path: *const c_char,
        error: *mut c_char,
        error_len: usize,
    ) -> *mut RawPreview;
    pub(super) fn flux_preview_frame(
        preview: *mut RawPreview,
        seconds: f64,
        width: c_int,
        height: c_int,
        stride: c_int,
        pixels: *mut c_void,
    ) -> c_int;
    pub(super) fn flux_preview_get_property(
        preview: *mut RawPreview,
        name: *const c_char,
    ) -> *mut c_char;
    pub(super) fn flux_preview_destroy(preview: *mut RawPreview);
}

//! [`Preview`]: a headless libmpv core that decodes seek-bar thumbnails.

use std::ffi::{c_char, c_int, c_void, CStr};
use std::path::Path;

use anyhow::{bail, Result};

use super::ffi::*;
use super::{check, cstring, local_media_path};

/// A preview frame: BGRA pixels, alpha forced opaque.
#[derive(Clone)]
pub struct PreviewFrame {
    pub seconds: f64,
    pub width: u32,
    pub height: u32,
    pub bgra: Vec<u8>,
}

/// Headless preview core over the same file. Independent of [`Player`]:
/// it has its own demuxer and decoder and never touches playback state.
pub struct Preview {
    raw: *mut RawPreview,
    width: u32,
    height: u32,
}

unsafe impl Send for Preview {}

impl Preview {
    /// Opens `path` for previews whose longest side is `max_side` pixels.
    pub fn open(libmpv: &Path, path: &Path, max_side: u32) -> Result<Self> {
        let path = local_media_path(path)?;
        let lib = cstring(&libmpv.to_string_lossy());
        let media = cstring(&path.to_string_lossy());
        let mut error = [0 as c_char; 512];
        let raw = unsafe {
            flux_preview_create(
                lib.as_ptr(),
                media.as_ptr(),
                error.as_mut_ptr(),
                error.len(),
            )
        };
        if raw.is_null() {
            let message = unsafe { CStr::from_ptr(error.as_ptr()) }
                .to_string_lossy()
                .into_owned();
            bail!(message);
        }
        let mut preview = Self {
            raw,
            width: max_side,
            height: max_side * 9 / 16,
        };
        // The first frame loads the file; afterwards the video size is known.
        preview.frame(0.0)?;
        let dimension = |name: &str| {
            let name = cstring(name);
            let raw = unsafe { flux_preview_get_property(preview.raw, name.as_ptr()) };
            if raw.is_null() {
                return None;
            }
            let value = unsafe { CStr::from_ptr(raw) }
                .to_string_lossy()
                .parse::<f64>()
                .ok();
            unsafe { flux_free(raw) };
            value
        };
        if let (Some(w), Some(h)) = (dimension("video-params/dw"), dimension("video-params/dh")) {
            if w > 0.0 && h > 0.0 {
                let scale = max_side as f64 / w.max(h);
                preview.width = ((w * scale).round() as u32).max(2) & !1;
                preview.height = ((h * scale).round() as u32).max(2) & !1;
            }
        }
        Ok(preview)
    }

    pub fn frame(&mut self, seconds: f64) -> Result<PreviewFrame> {
        let stride = self.width as usize * 4;
        let mut pixels = vec![0u8; stride * self.height as usize];
        check(unsafe {
            flux_preview_frame(
                self.raw,
                seconds,
                self.width as c_int,
                self.height as c_int,
                stride as c_int,
                pixels.as_mut_ptr() as *mut c_void,
            )
        })?;
        for alpha in pixels.iter_mut().skip(3).step_by(4) {
            *alpha = 255;
        }
        Ok(PreviewFrame {
            seconds,
            width: self.width,
            height: self.height,
            bgra: pixels,
        })
    }
}

impl Drop for Preview {
    fn drop(&mut self) {
        unsafe { flux_preview_destroy(self.raw) }
    }
}

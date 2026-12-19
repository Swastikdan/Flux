//! Coalesce filesystem notifications without walking idle libraries.

use std::ffi::{c_char, c_void, CStr, CString, OsStr};
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::ptr::NonNull;
use std::time::{Duration, Instant};

use super::Library;

extern "C" {
    fn flux_watch_library(paths: *const *const c_char, count: usize) -> *mut c_void;
    fn flux_take_library_change(handle: *mut c_void) -> bool;
    fn flux_stop_library_watch(handle: *mut c_void);
}

#[no_mangle]
unsafe extern "C" fn flux_is_library_file(path: *const c_char) -> bool {
    // FSEvents supplies a nul-terminated path valid for the callback.
    let path = Path::new(OsStr::from_bytes(
        unsafe { CStr::from_ptr(path) }.to_bytes(),
    ));
    crate::media::is_video(path) || super::scan::is_artwork(path)
}

struct Watch {
    id: i64,
    roots: Vec<PathBuf>,
    handle: NonNull<c_void>,
    changed_at: Option<Instant>,
}

impl Drop for Watch {
    fn drop(&mut self) {
        // This Watch owns the retained native handle.
        unsafe { flux_stop_library_watch(self.handle.as_ptr()) }
    }
}

#[derive(Default)]
pub(crate) struct LibraryWatches(Vec<Watch>);

impl LibraryWatches {
    pub fn update(&mut self, libraries: &[Library]) {
        let mut old = std::mem::take(&mut self.0);
        for library in libraries.iter().filter(|library| library.auto_refresh) {
            let roots: Vec<_> = library
                .roots
                .iter()
                .filter(|root| root.available)
                .map(|root| root.path.clone())
                .collect();
            if roots.is_empty() {
                continue;
            }
            if let Some(index) = old
                .iter()
                .position(|w| w.id == library.id && w.roots == roots)
            {
                self.0.push(old.swap_remove(index));
                continue;
            }
            let names: Vec<_> = roots
                .iter()
                .filter_map(|path| CString::new(path.as_os_str().as_bytes()).ok())
                .collect();
            let paths: Vec<_> = names.iter().map(|name| name.as_ptr()).collect();
            // The bridge copies paths synchronously. Unsupported volumes still
            // get the periodic scan.
            let handle = unsafe { flux_watch_library(paths.as_ptr(), paths.len()) };
            if let Some(handle) = NonNull::new(handle) {
                self.0.push(Watch {
                    id: library.id,
                    roots,
                    handle,
                    changed_at: None,
                });
            }
        }
    }

    /// Called by the existing UI timer. Leave queued changes intact while
    /// another scan runs, including events arriving during that scan.
    pub fn next_ready(&mut self, now: Instant) -> Option<i64> {
        for watch in &mut self.0 {
            if unsafe { flux_take_library_change(watch.handle.as_ptr()) } {
                watch.changed_at = Some(now);
            }
            if watch
                .changed_at
                .is_some_and(|at| now.duration_since(at) >= Duration::from_secs(2))
            {
                watch.changed_at = None;
                return Some(watch.id);
            }
        }
        None
    }
}

//! [`Player`]: the libmpv playback core behind the video surface, plus
//! Picture in Picture and the typed playback commands the UI sends.

use std::ffi::{c_char, c_void, CStr, CString};
use std::path::Path;
use std::sync::Arc;

use anyhow::{anyhow, bail, Result};
use parking_lot::Mutex;

use super::ffi::*;
use super::state::{on_event, Shared};
use super::{check, cstring, local_media_path, Chapter, PlaybackState, Track, TrackKind};

/// The playback core. Every method is cheap and non-blocking except where
/// libmpv itself blocks briefly on a command.
#[derive(Default)]
pub struct Player {
    native: std::cell::OnceCell<NativePlayer>,
}

struct NativePlayer {
    raw: *mut RawPlayer,
    /// The video `NSView`, retained by the native player.
    view: std::cell::Cell<Option<std::ptr::NonNull<c_void>>>,
    state: Shared,
    context: *const Mutex<PlaybackState>,
}

impl Player {
    /// Starts libmpv and returns its video `NSView`, not yet in any
    /// hierarchy, for the caller to show with GPUI's `NativeView`.
    pub fn initialize(&self, libmpv: &Path) -> Result<std::ptr::NonNull<c_void>> {
        if self.native.get().is_some() {
            bail!("The playback core is already running");
        }
        let native = NativePlayer::new(libmpv)?;
        let mut view = std::ptr::null_mut();
        match unsafe { flux_player_attach(native.raw, &mut view) } {
            0 => {}
            code => bail!("Could not create the video surface ({code})"),
        }
        let view = std::ptr::NonNull::new(view).ok_or_else(|| anyhow!("No video surface"))?;
        native.view.set(Some(view));
        let _ = self.native.set(native);
        Ok(view)
    }

    /// Moves the video view into a floating Picture in Picture window near
    /// `gpui_view`'s window. The view must already be out of every view
    /// hierarchy (drop its `NativeView` first). Playback continues untouched.
    pub fn enter_pip(&self, gpui_view: *mut c_void) -> Result<()> {
        match unsafe { flux_pip_enter(self.native()?.raw, gpui_view) } {
            0 => Ok(()),
            code => bail!("Could not open Picture in Picture ({code})"),
        }
    }

    /// Takes the video view out of the Picture in Picture window and closes
    /// it, returning the view for the caller to show again.
    pub fn exit_pip(&self) -> Option<std::ptr::NonNull<c_void>> {
        let native = self.native.get()?;
        unsafe { flux_pip_exit(native.raw) };
        native.view.get()
    }

    /// Whether the Picture in Picture window is open. It closes itself when
    /// the person closes or double-clicks it.
    pub fn pip_active(&self) -> bool {
        self.native
            .get()
            .is_some_and(|native| unsafe { flux_pip_active(native.raw) } != 0)
    }

    /// The Picture in Picture window as (x, y, width, height) in top-left
    /// screen points.
    pub fn pip_frame(&self) -> Option<[f64; 4]> {
        let native = self.native.get()?;
        let mut out = [0.0; 4];
        (unsafe { flux_pip_frame(native.raw, out.as_mut_ptr()) } == 0).then_some(out)
    }

    fn native(&self) -> Result<&NativePlayer> {
        self.native.get().ok_or_else(|| anyhow!("No playback core"))
    }
}

impl NativePlayer {
    fn new(libmpv: &Path) -> Result<Self> {
        let state: Shared = Arc::new(Mutex::new(PlaybackState::default()));
        let context = Arc::into_raw(state.clone());
        let lib = cstring(&libmpv.to_string_lossy());
        let mut error = [0 as c_char; 512];
        let raw = unsafe {
            flux_player_create(
                lib.as_ptr(),
                on_event,
                context.cast_mut().cast(),
                error.as_mut_ptr(),
                error.len(),
            )
        };
        if raw.is_null() {
            unsafe { drop(Arc::from_raw(context)) };
            let message = unsafe { CStr::from_ptr(error.as_ptr()) }
                .to_string_lossy()
                .into_owned();
            bail!(message);
        }
        Ok(Self {
            raw,
            view: Default::default(),
            state,
            context,
        })
    }

    /// Clears per-file state before a load, keeping the person's volume,
    /// mute, speed and subtitle adjustments.
    fn reset_for_load(&self) {
        let mut state = self.state.lock();
        *state = PlaybackState {
            revision: state.revision + 1,
            load_generation: state.load_generation.wrapping_add(1),
            paused: false,
            volume: state.volume,
            muted: state.muted,
            speed: state.speed,
            subtitle_delay: state.subtitle_delay,
            subtitle_position: state.subtitle_position,
            ..PlaybackState::default()
        };
    }
}

impl Player {
    pub fn load(&self, path: &Path, start: f64) -> Result<()> {
        let path = local_media_path(path)?;
        let native = self.native()?;
        let _ = self.command(&["set", "http-header-fields", ""]);
        let _ = self.command(&["set", "tls-ca-file", ""]);
        let _ = self.command(&["set", "tls-verify", "yes"]);
        let _ = self.command(&["set", "cache", "no"]);
        native.reset_for_load();
        let path = cstring(&path.to_string_lossy());
        check(unsafe { flux_player_load(native.raw, path.as_ptr(), start) })
    }

    /// Loads an authenticated HTTP stream (Flux Server playback). libmpv
    /// receives the token in `http-header-fields`; the URL itself never
    /// contains credentials. With `ca_file` (a server certificate the user
    /// trusted), mpv verifies the server against it; otherwise system roots
    /// are used. Verification is never disabled and configuration errors abort
    /// before loading.
    pub fn load_url(
        &self,
        url: &str,
        headers: &[(String, String)],
        ca_file: Option<&Path>,
        start: f64,
    ) -> Result<()> {
        let native = self.native()?;
        native.reset_for_load();
        let fields = headers
            .iter()
            .map(|(name, value)| format!("{name}: {value}"))
            .collect::<Vec<_>>()
            .join(",");
        self.command(&["set", "http-header-fields", &fields])?;
        for (option, value) in tls_options(ca_file) {
            self.command(&["set", option, &value])?;
        }
        self.command(&["set", "cache", "yes"])?;
        let url = cstring(url);
        check(unsafe { flux_player_load(native.raw, url.as_ptr(), start) })
    }

    /// A snapshot for rendering. Track and chapter lists are re-read lazily
    /// after libmpv reports that they changed.
    pub fn snapshot(&self) -> PlaybackState {
        let Some(native) = self.native.get() else {
            return PlaybackState::default();
        };
        let (generation, tracks_dirty, chapters_dirty) = {
            let mut state = native.state.lock();
            (
                state.load_generation,
                std::mem::take(&mut state.tracks_dirty),
                std::mem::take(&mut state.chapters_dirty),
            )
        };
        if tracks_dirty {
            let tracks = self.read_tracks();
            let mut state = native.state.lock();
            if state.load_generation == generation && !state.tracks_dirty {
                state.tracks = tracks.into();
                state.revision += 1;
            }
        }
        if chapters_dirty {
            let chapters = self.read_chapters();
            let mut state = native.state.lock();
            if state.load_generation == generation && !state.chapters_dirty {
                state.chapters = chapters.into();
                state.revision += 1;
            }
        }
        native.state.lock().clone()
    }

    pub fn command(&self, args: &[&str]) -> Result<()> {
        let owned: Vec<CString> = args.iter().map(|arg| cstring(arg)).collect();
        let mut pointers: Vec<*const c_char> = owned.iter().map(|arg| arg.as_ptr()).collect();
        pointers.push(std::ptr::null());
        check(unsafe { flux_player_command(self.native()?.raw, pointers.as_ptr()) })
    }

    pub fn set(&self, name: &str, value: &str) -> Result<()> {
        let (name, value) = (cstring(name), cstring(value));
        check(unsafe {
            flux_player_set_property(self.native()?.raw, name.as_ptr(), value.as_ptr())
        })
    }

    pub fn get(&self, name: &str) -> Option<String> {
        let name = cstring(name);
        let raw = unsafe { flux_player_get_property(self.native.get()?.raw, name.as_ptr()) };
        if raw.is_null() {
            return None;
        }
        let value = unsafe { CStr::from_ptr(raw) }
            .to_string_lossy()
            .into_owned();
        unsafe { flux_free(raw) };
        Some(value)
    }

    // Typed playback commands.

    pub fn set_paused(&self, paused: bool) -> Result<()> {
        self.set("pause", if paused { "yes" } else { "no" })
    }
    pub fn toggle_pause(&self) -> Result<bool> {
        let ended = self.native()?.state.lock().ended;
        if ended {
            self.seek_to(0.0)?;
            self.set_paused(false)?;
            return Ok(false);
        }
        let paused = match self.get("pause").as_deref() {
            Some("yes") => false,
            Some("no") => true,
            _ => !self.native()?.state.lock().paused,
        };
        self.set_paused(paused)?;
        Ok(paused)
    }
    pub fn seek_to(&self, seconds: f64) -> Result<()> {
        self.command(&[
            "seek",
            &format!("{:.3}", seconds.max(0.0)),
            "absolute+exact",
        ])
    }
    /// Fast seek to the preceding keyframe, used while the scrub thumb moves.
    /// The exact frame is committed by a following [`Self::seek_to`].
    pub fn seek_to_keyframes(&self, seconds: f64) -> Result<()> {
        self.command(&[
            "seek",
            &format!("{:.3}", seconds.max(0.0)),
            "absolute+keyframes",
        ])
    }
    pub fn seek_by(&self, delta: f64) -> Result<()> {
        let state = self.native()?.state.lock().clone();
        let mut target = state.position + delta;
        if state.duration > 0.0 {
            target = target.min(state.duration);
        }
        self.seek_to(target.max(0.0))
    }
    pub fn set_volume(&self, volume: f64) -> Result<()> {
        self.set("volume", &format!("{:.0}", volume.clamp(0.0, 100.0)))
    }
    pub fn set_muted(&self, muted: bool) -> Result<()> {
        self.set("mute", if muted { "yes" } else { "no" })
    }
    pub fn set_speed(&self, speed: f64) -> Result<()> {
        self.set("speed", &format!("{speed:.2}"))
    }
    pub fn select_audio(&self, id: i64) -> Result<()> {
        self.set("aid", &id.to_string())
    }
    pub fn select_subtitle(&self, id: Option<i64>) -> Result<()> {
        match id {
            Some(id) => self.set("sid", &id.to_string()),
            None => self.set("sid", "no"),
        }
    }
    pub fn add_subtitle(&self, path: &Path) -> Result<()> {
        let path = local_media_path(path)?;
        self.command(&["sub-add", &path.to_string_lossy(), "select"])
    }
    pub fn set_subtitle_delay(&self, seconds: f64) -> Result<()> {
        self.set("sub-delay", &format!("{seconds:.3}"))
    }
    pub fn set_subtitle_position(&self, percent: f64) -> Result<()> {
        self.set("sub-pos", &format!("{:.0}", percent.clamp(0.0, 150.0)))
    }

    fn read_tracks(&self) -> Vec<Track> {
        let count: usize = self
            .get("track-list/count")
            .and_then(|v| v.parse().ok())
            .unwrap_or(0);
        (0..count)
            .filter_map(|index| {
                let field = |name: &str| {
                    self.get(&format!("track-list/{index}/{name}"))
                        .filter(|v| !v.is_empty())
                };
                let kind = match field("type")?.as_str() {
                    "video" => TrackKind::Video,
                    "audio" => TrackKind::Audio,
                    "sub" => TrackKind::Subtitle,
                    _ => return None,
                };
                if kind == TrackKind::Video && field("albumart").as_deref() == Some("yes") {
                    return None;
                }
                Some(Track {
                    id: field("id")?.parse().ok()?,
                    kind,
                    // Sidecar files get their file name as a title; the
                    // language and "Sidecar" detail say more.
                    title: field("title").filter(|title| {
                        field("external").as_deref() != Some("yes") || !title.contains('.')
                    }),
                    lang: field("lang"),
                    codec: field("codec"),
                    channels: field("demux-channel-count")
                        .and_then(|n| n.parse::<u32>().ok())
                        .map(|count| match count {
                            1 => "Mono".into(),
                            2 => "Stereo".into(),
                            6 => "5.1".into(),
                            8 => "7.1".into(),
                            n => format!("{n} ch"),
                        }),
                    external: field("external").as_deref() == Some("yes"),
                    forced: field("forced").as_deref() == Some("yes"),
                })
            })
            .collect()
    }

    fn read_chapters(&self) -> Vec<Chapter> {
        let count: usize = self
            .get("chapter-list/count")
            .and_then(|v| v.parse().ok())
            .unwrap_or(0);
        (0..count)
            .filter_map(|index| {
                let time = self
                    .get(&format!("chapter-list/{index}/time"))?
                    .parse()
                    .ok()?;
                let title = self
                    .get(&format!("chapter-list/{index}/title"))
                    .filter(|t| !t.is_empty())
                    .unwrap_or_else(|| format!("Chapter {}", index + 1));
                Some(Chapter { title, time })
            })
            .collect()
    }
}

impl Drop for NativePlayer {
    fn drop(&mut self) {
        unsafe {
            flux_player_destroy(self.raw);
            drop(Arc::from_raw(self.context));
        }
    }
}

fn tls_options(ca_file: Option<&Path>) -> [(&'static str, String); 2] {
    let ca = ca_file
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_default();
    [("tls-ca-file", ca), ("tls-verify", "yes".into())]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tls_options_keeps_verification_enabled_for_public_https() {
        assert_eq!(
            tls_options(None),
            [
                ("tls-ca-file", String::new()),
                ("tls-verify", "yes".into()),
            ]
        );
    }

    #[test]
    fn tls_options_uses_pinned_ca_with_verification_enabled() {
        let ca = Path::new("/tmp/private-server.pem");
        assert_eq!(
            tls_options(Some(ca)),
            [
                ("tls-ca-file", "/tmp/private-server.pem".into()),
                ("tls-verify", "yes".into()),
            ]
        );
    }
}

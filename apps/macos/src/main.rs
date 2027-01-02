//! Flux Beta: local playback for Apple Silicon macOS on GPUI + libmpv.
//!
//! Usage: `flux-player [FILE ...] [--self-test REPORT.json]`

mod app;
mod assets;
mod catalog;
mod credentials;
mod discovery;
mod endpoints;
mod library_ui;
mod marker_ui;
mod media;
mod metadata;
mod mpv;
mod pebbly;
mod personal_ui;
mod preview;
mod selftest;
mod server_client;
mod server_trust;
mod server_ui;
mod settings_ui;
mod shell_ui;
mod theme;
mod ui;
#[cfg(test)]
mod ui_tests;
mod updates;
mod variant;

use std::cell::{Cell, RefCell};
use std::ffi::OsString;
use std::os::unix::ffi::OsStringExt;
use std::path::PathBuf;
use std::rc::Rc;

use gpui_kit::{
    actions, prelude::*, px, size, App, Bounds, KeyBinding, Menu, MenuItem, TitlebarOptions,
    WindowBackgroundAppearance, WindowBounds, WindowOptions,
};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};

use app::PlayerView;

actions!(flux, [Quit, Open]);

struct Args {
    files: Vec<PathBuf>,
    self_test: Option<PathBuf>,
    library_test: Option<PathBuf>,
    add_libraries: Vec<(catalog::LibraryKind, PathBuf)>,
}

fn parse_args() -> Args {
    let mut args = Args {
        files: Vec::new(),
        self_test: None,
        library_test: None,
        add_libraries: Vec::new(),
    };
    let mut iter = std::env::args().skip(1);
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--self-test" => args.self_test = iter.next().map(PathBuf::from),
            "--library-test" => args.library_test = iter.next().map(PathBuf::from),
            // `--add-library tv=/path` or `movies=/path` (used by tests and scripts).
            "--add-library" => {
                if let Some((kind, path)) = iter.next().as_deref().and_then(|v| v.split_once('=')) {
                    let kind = if kind == "tv" {
                        catalog::LibraryKind::Shows
                    } else {
                        catalog::LibraryKind::Movies
                    };
                    args.add_libraries.push((kind, PathBuf::from(path)));
                }
            }
            "-h" | "--help" => {
                println!("Usage: flux-player [FILE ...] [--self-test REPORT.json]");
                std::process::exit(0);
            }
            _ if !arg.starts_with('-') => args.files.push(PathBuf::from(arg)),
            other => eprintln!("Ignoring unknown option {other}"),
        }
    }
    args
}

fn local_file_url(url: &str) -> Option<PathBuf> {
    let rest = url.strip_prefix("file://")?;
    let path = if rest.starts_with('/') {
        rest
    } else {
        rest.strip_prefix("localhost")?
    };
    if !path.starts_with('/') {
        return None;
    }
    let mut bytes = path.bytes();
    let mut decoded = Vec::with_capacity(path.len());
    while let Some(byte) = bytes.next() {
        let byte = if byte == b'%' {
            let high = char::from(bytes.next()?).to_digit(16)?;
            let low = char::from(bytes.next()?).to_digit(16)?;
            (high * 16 + low) as u8
        } else {
            byte
        };
        if byte == 0 {
            return None;
        }
        decoded.push(byte);
    }
    Some(PathBuf::from(OsString::from_vec(decoded)))
}

fn main() {
    let args = parse_args();
    let app_name = variant::current().name();
    type OpenFiles = Box<dyn Fn(Vec<PathBuf>)>;
    let pending = Rc::new(Cell::new(None::<Vec<PathBuf>>));
    let open_files: Rc<RefCell<Option<OpenFiles>>> = Default::default();
    let app = gpui_kit::application().with_assets(assets::Assets);
    app.on_open_urls({
        let pending = pending.clone();
        let open_files = open_files.clone();
        move |urls| {
            let paths: Vec<_> = urls.iter().filter_map(|url| local_file_url(url)).collect();
            if paths.is_empty() {
                return;
            };
            if let Some(open) = open_files.borrow().as_ref() {
                open(paths);
            } else {
                let mut files = pending.take().unwrap_or_default();
                files.extend(paths);
                pending.set(Some(files));
            }
        }
    });
    app.run(move |cx: &mut App| {
        // Kit first: theme, Root overlays, component keybindings.
        gpui_kit::init(cx);
        theme::apply_kit_theme(cx);
        cx.set_global(assets::ArtworkCache::default());
        cx.background_executor()
            .spawn(async {
                preview::prune_disk_cache();
            })
            .detach();
        mpv::set_app_icon();
        // Schibsted Grotesk, the web app's UI font (SIL OFL, assets/fonts/OFL.txt).
        let fonts: Vec<std::borrow::Cow<'static, [u8]>> = vec![
            include_bytes!("../assets/fonts/SchibstedGrotesk_400Regular.ttf")
                .as_slice()
                .into(),
            include_bytes!("../assets/fonts/SchibstedGrotesk_500Medium.ttf")
                .as_slice()
                .into(),
            include_bytes!("../assets/fonts/SchibstedGrotesk_600SemiBold.ttf")
                .as_slice()
                .into(),
            include_bytes!("../assets/fonts/SchibstedGrotesk_700Bold.ttf")
                .as_slice()
                .into(),
            include_bytes!("../assets/fonts/SchibstedGrotesk_800ExtraBold.ttf")
                .as_slice()
                .into(),
            include_bytes!("../assets/fonts/SchibstedGrotesk_900Black.ttf")
                .as_slice()
                .into(),
        ];
        if let Err(error) = cx.text_system().add_fonts(fonts) {
            eprintln!("fonts: {error}");
        }
        cx.on_action(|_: &Quit, cx| cx.quit());
        cx.bind_keys([
            KeyBinding::new("cmd-q", Quit, None),
            KeyBinding::new("cmd-o", Open, None),
        ]);
        cx.set_menus(vec![
            Menu {
                name: app_name.into(),
                disabled: false,
                items: vec![MenuItem::action(format!("Quit {app_name}"), Quit)],
            },
            Menu {
                name: "File".into(),
                disabled: false,
                items: vec![MenuItem::action("Open…", Open)],
            },
        ]);
        cx.on_window_closed(|cx, _| cx.quit()).detach();

        let bounds = Bounds::centered(None, size(px(1280.), px(760.)), cx);
        let files = pending.take().unwrap_or(args.files);
        let self_test = args.self_test.clone();
        let library_test = args.library_test.clone();
        if self_test.is_some() || library_test.is_some() {
            credentials::disable_storage();
        }
        let add_libraries = args.add_libraries.clone();
        // `gpui_kit::open_window` mounts the Kit Root (dialogs, tooltips,
        // notifications) around the player view.
        let (window, view) = gpui_kit::open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                titlebar: Some(TitlebarOptions {
                    title: Some(app_name.into()),
                    appears_transparent: true,
                    traffic_light_position: Some(gpui_kit::point(px(14.), px(14.))),
                }),
                // GPUI 0.3 makes the Metal layer opaque for `Opaque`, hiding the libmpv
                // view beneath it. Every screen paints its own background.
                window_background: WindowBackgroundAppearance::Transparent,
                window_min_size: Some(size(px(600.), px(360.))),
                ..Default::default()
            },
            cx,
            move |window, cx: &mut App| {
                // GPUI draws into a layer-backed NSView inside the
                // window's content view; the video surface goes directly
                // beneath it.
                let gpui_view = match window.window_handle().map(|h| h.as_raw()) {
                    Ok(RawWindowHandle::AppKit(handle)) => handle.ns_view.as_ptr(),
                    _ => std::ptr::null_mut(),
                };
                let catalog = catalog::Catalog::open().expect("open the library database");
                for (kind, path) in &add_libraries {
                    if !catalog
                        .libraries()
                        .iter()
                        .any(|l| l.roots.iter().any(|r| &r.path == path))
                    {
                        let _ = catalog.add_library(*kind, path);
                    }
                }
                let view = cx.new(|cx| PlayerView::new(gpui_view as usize, catalog, cx));
                view.update(cx, |view, cx| {
                    window.focus(view.focus_handle(), cx);
                    cx.observe_window_bounds(window, |view, _, cx| {
                        view.episode_menu = None;
                        cx.notify();
                    })
                    .detach();
                    if self_test.is_some() {
                        if let Some(file) = files.first() {
                            view.open(file, window, cx);
                        }
                    } else {
                        view.open_files(files, window, cx);
                    }
                    app::start_ticking(window, cx);
                    if let Some(dir) = &library_test {
                        selftest::run_library(dir.clone(), window, cx);
                    }
                    if let Some(report) = &self_test {
                        selftest::run(report.clone(), window, cx);
                    }
                });
                view
            },
        )
        .expect("open window");

        *open_files.borrow_mut() = Some(Box::new({
            let app = cx.to_async();
            let view = view.downgrade();
            move |paths| {
                let view = view.clone();
                app.spawn(async move |cx| {
                    window
                        .update(cx, |_, window, cx| {
                            view.update(cx, |view, cx| {
                                window.activate_window();
                                window.focus(view.focus_handle(), cx);
                                view.open_files(paths, window, cx);
                            })
                            .ok();
                        })
                        .ok();
                })
                .detach();
            }
        }));
        if let Some(paths) = pending.take() {
            if let Some(open) = open_files.borrow().as_ref() {
                open(paths);
            }
        }

        cx.on_action(move |_: &Open, cx| {
            let view = view.clone();
            window
                .update(cx, |_, window, cx| {
                    view.update(cx, |view, cx| view.prompt_open(window, cx))
                })
                .ok();
        });
        cx.activate(true);
    });
}

#[cfg(test)]
mod tests {
    use super::local_file_url;
    use std::path::Path;

    #[test]
    fn finder_urls_decode_local_paths_only() {
        assert_eq!(
            local_file_url("file:///tmp/A%20%23%20%C3%A9+%2520.mp4").as_deref(),
            Some(Path::new("/tmp/A # é+%20.mp4"))
        );
        assert_eq!(
            local_file_url("file://localhost/a.mp4").as_deref(),
            Some(Path::new("/a.mp4"))
        );
        for invalid in [
            "https://example.com/a.mp4",
            "file://server/a.mp4",
            "file:///a%00.mp4",
            "file:///a%GG.mp4",
        ] {
            assert!(local_file_url(invalid).is_none());
        }
    }
}

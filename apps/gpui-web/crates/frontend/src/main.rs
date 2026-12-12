//! GPUI Web entrypoint for Flux (`wasm32-unknown-unknown` via Trunk, or native preview).

mod api;
mod app;
mod assets;
mod theme;
mod ui;
mod video;

use gpui_kit::{App, AppContext, WindowBackgroundAppearance, WindowOptions};

fn main() {
    #[cfg(target_arch = "wasm32")]
    console_error_panic_hook::set_once();

    gpui_kit::application()
        .with_assets(assets::Assets::new())
        .run(|cx: &mut App| {
            gpui_kit::init(cx);
            theme::apply_kit_theme(cx);
            assets::register_fonts(cx);

            gpui_kit::open_window(
                WindowOptions {
                    window_background: WindowBackgroundAppearance::Transparent,
                    ..Default::default()
                },
                cx,
                |window, cx| cx.new(|cx| app::FluxWebApp::new(window, cx)),
            )
            .expect("open GPUI Web window");
        });
}

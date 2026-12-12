//! Embedded SVG icons and Archivo brand fonts for GPUI Web.
//!
//! Because WebAssembly cannot query host operating system font catalogs,
//! all Archivo weights are bundled directly from `apps/macos/assets/fonts`.

use std::borrow::Cow;

use anyhow::Result;
use gpui_kit::{prelude::*, px, svg, App, AssetSource, Hsla, SharedString, Svg};

include!(concat!(env!("OUT_DIR"), "/icons.rs"));

pub struct Assets {
    #[cfg(target_family = "wasm")]
    fallback: gpui_kit::assets::Assets,
}

impl Assets {
    pub fn new() -> Self {
        Self {
            #[cfg(target_family = "wasm")]
            fallback: gpui_kit::assets::Assets::default(),
        }
    }
}

impl AssetSource for Assets {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        match ICONS.binary_search_by_key(&path, |(name, _)| *name) {
            Ok(idx) => Ok(Some(Cow::Borrowed(ICONS[idx].1))),
            Err(_) => {
                #[cfg(not(target_family = "wasm"))]
                {
                    gpui_kit::assets::Assets.load(path)
                }
                #[cfg(target_family = "wasm")]
                {
                    self.fallback.load(path)
                }
            }
        }
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        let mut names: Vec<SharedString> = ICONS
            .iter()
            .filter(|(name, _)| name.starts_with(path))
            .map(|(name, _)| SharedString::from(*name))
            .collect();
        #[cfg(not(target_family = "wasm"))]
        names.extend(gpui_kit::assets::Assets.list(path)?);
        #[cfg(target_family = "wasm")]
        names.extend(self.fallback.list(path)?);
        Ok(names)
    }
}

pub fn register_fonts(cx: &mut App) {
    let fonts: Vec<Cow<'static, [u8]>> = vec![
        include_bytes!("../../../../macos/assets/fonts/Archivo_400Regular.ttf")
            .as_slice()
            .into(),
        include_bytes!("../../../../macos/assets/fonts/Archivo_500Medium.ttf")
            .as_slice()
            .into(),
        include_bytes!("../../../../macos/assets/fonts/Archivo_600SemiBold.ttf")
            .as_slice()
            .into(),
        include_bytes!("../../../../macos/assets/fonts/Archivo_700Bold.ttf")
            .as_slice()
            .into(),
        include_bytes!("../../../../macos/assets/fonts/Archivo_800ExtraBold.ttf")
            .as_slice()
            .into(),
        include_bytes!("../../../../macos/assets/fonts/Archivo_900Black.ttf")
            .as_slice()
            .into(),
    ];
    let _ = cx.text_system().add_fonts(fonts);
}

pub fn icon(kind: Icon, size: f32, color: Hsla) -> Svg {
    svg().path(kind.path()).size(px(size)).text_color(color)
}

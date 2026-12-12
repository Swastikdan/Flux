//! Embeds the Flux Keyline SVG icon set directly from `apps/macos/assets/icons`
//! and generates a compile-time `Icon` enum so GPUI Web never relies on raw
//! icon path strings.

use std::path::{Path, PathBuf};

fn to_pascal(stem: &str) -> String {
    stem.split('-')
        .filter(|part| !part.is_empty())
        .map(|part| {
            let mut chars = part.chars();
            match chars.next() {
                Some(first) => first.to_ascii_uppercase().to_string() + chars.as_str(),
                None => String::new(),
            }
        })
        .collect()
}

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let icons_dir = manifest
        .join("../../../macos/assets/icons")
        .canonicalize()
        .expect("apps/macos/assets/icons directory must exist");

    println!("cargo:rerun-if-changed={}", icons_dir.display());

    let mut names: Vec<String> = std::fs::read_dir(&icons_dir)
        .expect("read apps/macos/assets/icons")
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|n| n.ends_with(".svg"))
        .collect();
    names.sort();

    let mut entries = String::new();
    let mut variants = String::new();
    let mut arms = String::new();

    for name in &names {
        let stem = name.trim_end_matches(".svg");
        let variant = to_pascal(stem);
        let full = icons_dir.join(name);
        let full_str = full.to_string_lossy().replace('\\', "/");
        entries.push_str(&format!(
            "(\"icons/{name}\", include_bytes!(\"{full_str}\")),\n"
        ));
        variants.push_str(&format!("    {variant},\n"));
        arms.push_str(&format!("            Self::{variant} => \"icons/{name}\",\n"));
    }

    let generated = format!(
        "const ICONS: &[(&str, &[u8])] = &[\n{entries}];\n\n\
         #[allow(dead_code)]\n\
         #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]\n\
         pub enum Icon {{\n{variants}}}\n\n\
         #[allow(dead_code)]\n\
         impl Icon {{\n\
             pub const fn path(self) -> &'static str {{\n\
                 match self {{\n{arms}        }}\n\
             }}\n\
         }}\n"
    );

    let out = Path::new(&std::env::var("OUT_DIR").unwrap()).join("icons.rs");
    std::fs::write(out, generated).expect("write OUT_DIR/icons.rs");
}

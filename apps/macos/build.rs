//! Compiles the Objective-C++ libmpv bridge against the vendored mpv headers.
fn main() {
    let headers = "include";
    println!("cargo:rerun-if-changed=native");
    println!("cargo:rerun-if-changed={headers}/mpv");
    cc::Build::new()
        .cpp(true)
        .file("native/mpv_api.mm")
        .file("native/flux_mpv.mm")
        .file("native/flux_mpv_preview.mm")
        .file("native/flux_window.mm")
        .file("native/flux_watch.mm")
        .file("native/flux_artwork.mm")
        .include(headers)
        .flag("-std=c++17")
        .flag("-fobjc-arc")
        .flag("-Wno-deprecated-declarations")
        .compile("flux_mpv");
    for framework in [
        "AppKit",
        "OpenGL",
        "QuartzCore",
        "Foundation",
        "CoreGraphics",
        "CoreServices",
        "ImageIO",
        "WebKit",
        "IOKit",
    ] {
        println!("cargo:rustc-link-lib=framework={framework}");
    }
    println!("cargo:rustc-link-lib=c++");

    bundle_tmdb_token();

    // Embed every icon in assets/icons (extracted from the web app by
    // tools/extract-icons.ts).
    println!("cargo:rerun-if-changed=assets/icons");
    let mut names: Vec<String> = std::fs::read_dir("assets/icons")
        .expect("assets/icons")
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|n| n.ends_with(".svg"))
        .collect();
    names.sort();
    let manifest = std::env::var("CARGO_MANIFEST_DIR").unwrap();
    let entries: String = names
        .iter()
        .map(|n| format!("(\"icons/{n}\", include_bytes!(\"{manifest}/assets/icons/{n}\")),\n"))
        .collect();
    let out = std::path::Path::new(&std::env::var("OUT_DIR").unwrap()).join("icons.rs");
    std::fs::write(
        out,
        format!("const ICONS: &[(&str, &[u8])] = &[\n{entries}];\n"),
    )
    .unwrap();
}

/// Bakes a TMDB read-access token into the binary so people never have to
/// paste one. `FLUX_TMDB_TOKEN`/`TMDB_TOKEN` in the build environment win;
/// otherwise the repository's ignored `.env` supplies it. The token is not a
/// secret worth protecting: TMDB read tokens are free and rate-limited.
fn bundle_tmdb_token() {
    println!("cargo:rerun-if-env-changed=FLUX_TMDB_TOKEN");
    println!("cargo:rerun-if-env-changed=TMDB_TOKEN");
    println!("cargo:rerun-if-changed=../../.env");
    let from_env = [
        "FLUX_TMDB_TOKEN",
        "TMDB_TOKEN",
        "VITE_PUBLIC_TMDB_ACCESS_TOKEN",
    ]
    .iter()
    .find_map(|key| std::env::var(key).ok().filter(|v| !v.trim().is_empty()));
    let token = from_env.or_else(|| {
        let text = std::fs::read_to_string("../../.env").ok()?;
        [
            "FLUX_TMDB_TOKEN",
            "TMDB_TOKEN",
            "VITE_PUBLIC_TMDB_ACCESS_TOKEN",
        ]
        .iter()
        .find_map(|key| {
            text.lines().find_map(|line| {
                let value = line
                    .trim()
                    .strip_prefix(key)?
                    .trim_start()
                    .strip_prefix('=')?;
                let value = value.trim().trim_matches('"').trim_matches('\'');
                (!value.is_empty()).then(|| value.to_string())
            })
        })
    });
    if let Some(token) = token {
        println!("cargo:rustc-env=FLUX_BUNDLED_TMDB_TOKEN={}", token.trim());
    }
}

# Flux for Mac

Flux for Mac is the native Rust app for Apple Silicon macOS. It uses GPUI,
SQLite, and libmpv to browse local libraries and play original files directly.

## Run

From the repository root, with Rust and Xcode including the Metal toolchain installed:

```sh
brew install mpv
bun run dev:mac        # cd apps/macos && cargo run --locked --release
```

Append `-- /path/to/video.mkv` to open a file at launch. Run cargo from
`apps/macos` so it picks up the pinned toolchain in `rust-toolchain.toml`. `FLUX_LIBMPV` overrides
the libmpv path. Beta uses the existing Rust player's
data directory at `~/Library/Application Support/Flux Player`. The catalog and
the app's saved preferences live in `library.sqlite`. Set `FLUX_PLAYER_DATA`
to use a separate directory for both. Set `FLUX_SCREEN=settings:playback`
to open a specific Settings section for local checks.

The profile’s `credentials/` directory holds the optional TMDB token, Pebbly
device token and Flux Server session in unencrypted, owner-only files. Keep
this directory private and exclude it from shared backups. After upgrading
from a Keychain build, reconnect the server, relink Pebbly and re-enter any
custom TMDB token as needed. Flux leaves old Keychain entries untouched.

Libraries with auto-refresh enabled use macOS FSEvents to detect changes in
their folders and subfolders. Flux waits for two seconds of quiet before
scanning the affected library. Startup and 15-minute scans cover missed
events and volumes that do not deliver notifications.

## Stable app

The stable client is packaged as `Flux.app` with bundle ID
`com.flux.desktop` and version 1.1.0. It keeps its native catalog in
`~/Library/Application Support/Flux/Player`, separate from the standalone
Flux Server store in the parent directory.

The client can connect to an external Flux Server from **Settings → Flux
Server** with a pairing code or username/password. The server library is
available as an external source and is merged with the local Movies and TV
libraries; a source filter switches between All, This Mac, and Flux Server.

The server is a separate app: `Flux Server.app` runs the bundled backend and
web UI from the menu bar. The client never starts or bundles that server.

```sh
bun run build:mac
bun run build:server:mac
bun run build:mac-apps
```

`build:server:mac` needs `bun run build:server` first so the packaging step can
bundle the server executable, FFmpeg, migrations, and web UI. The stable
client uses the `flux-v*` update channel.

## Updates

The stable client checks `flux-v*` GitHub releases, and Beta checks
`flux-beta-v*`. **Update now** downloads the matching DMG, mounts it, copies
the new app after the current process exits, and relaunches it. The helper
waits for the old process so the running bundle is never replaced underneath
the player.

For local release testing, point `FLUX_UPDATE_FEED` at a JSON manifest:

```json
{"version":"1.1.1","download":"file:///absolute/path/Flux-1.1.1-mac-arm64.dmg"}
```

Set `FLUX_AUTO_UPDATE=1` to run the same check and install path at launch.
The DMG is currently verified by the release workflow but the in-app installer
does not parse `SHA256SUMS` yet.

## Package for macOS

On Apple Silicon, install native Bun and Rust, Xcode with the Metal toolchain,
and Homebrew mpv. From the repository root:

```sh
bun run build:mac:beta
```

This writes `Flux Beta.app` and `Flux-Beta-<version>-mac-arm64.dmg` to
`dist/player-mac/`, using the version in `Cargo.toml`. The app's bundle ID is
`com.flux.beta`. Open the DMG and drag the app to Applications. The app carries
libmpv and its dependent dylibs, so Homebrew is only needed on the build machine.
The executable lives inside the app at `Contents/MacOS/flux-player`.

Set `FLUX_LIBMPV_SOURCE` to an alternate arm64 `libmpv.2.dylib` to package a
different runtime. The build reports the highest macOS deployment target of
the executable and bundled dylibs and writes it to the app's `Info.plist`.
Choose a libmpv build and dependencies that support the oldest macOS version
you want to run. The package is ad-hoc signed for local testing. Downloaded
copies may require Gatekeeper approval.

## Releases

The [Release workflow](../../.github/workflows/release.yml) runs the locked Rust
tests and packages `Flux.app` as a DMG when a `main` → `release` pull request
that touches this folder is merged.

## Layout

| File | Role |
| --- | --- |
| `native/flux_mpv.mm` | Playback core, event thread and `NSOpenGLView` surface under GPUI |
| `native/mpv_api.mm`, `native/flux_mpv_preview.mm` | Shared libmpv loader and headless scrub-preview core |
| `native/flux_window.mm` | AppKit window utilities and self-test mouse events |
| `src/mpv.rs` | Rust-callable player interface |
| `src/preview.rs` | Seek previews off the playback core, latest-request-wins, cached |
| `src/catalog.rs` | SQLite libraries, roots, items, watch progress; incremental background scan |
| `src/variant.rs` | Beta and stable Flux client identities, data paths, and update channels |
| `src/server_client/` | External Flux Server API client, pairing/password sign-in, profile-local session |
| `src/server_ui.rs` | Server display items, source paths, and artwork cache |
| `src/media.rs` | Filename identification (`S01E02`, `1x02`, `Movie (2019)`), next episode |
| `src/app.rs` | Player chrome, shortcuts, menus |
| `src/library_ui/` | Library routing, poster grids, list tabs and Add Library dialog |
| `src/personal_ui/` | Search, sort/filters, watchlist, favorites, ratings, hidden, collections, history |
| `src/shell_ui/` | Top navigation, Home hero carousel, Library page, title hero pages |
| `src/settings_ui.rs` | Settings navigation, preference controls, and library maintenance |
| `src/theme.rs` | Flux HeroUI dark/light tokens |
| `assets/icons/` | Shared Keyline icon set; regenerate with `bun apps/macos/tools/extract-icons.ts` from the repo root |

## Verify

From `apps/macos`, so `rust-toolchain.toml` picks the Rust version that
GPUI Kit needs:

```sh
cargo test --locked --release -- --test-threads=1
cargo run -- "/path/Multi Audio.mkv" --self-test /tmp/flux/report.json
cargo run -- --add-library tv=/path/TV --add-library movies=/path/Movies --library-test /tmp/flux
```

The self-tests drive the real window (shortcuts via GPUI key dispatch,
track switching, previews, resize, fullscreen, library flows), write a JSON
report and screenshots, then quit. Wrap them in
`sandbox-exec -p '(version 1)(allow default)(deny network*)'` to prove offline
playback. Screenshots need Screen Recording permission and an unobstructed
window.

The unit tests include GPUI Kit UI integration tests (`src/ui_tests.rs`). They
open the real Settings view in a headless window and check Tab order, Escape
on dialogs, focus restoration, and that preferences survive a relaunch.
Reusable controls are listed in the [UI module](src/ui/mod.rs).

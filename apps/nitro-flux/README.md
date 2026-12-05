# Flux for NitroUI

A native reimplementation of the Flux mobile app built with
[NitroUI](https://nitro-ui.com), React and TypeScript. It mirrors the current
mobile UI: onboarding modes, a cinematic home carousel, continue watching,
library browsing, search, title pages with seasons and episodes, a player
surface, watchlist, collections, episode calendar, storage, remote control and
the full settings tree.

This app is standalone and excluded from the root Bun workspace so its
NitroUI/React versions and generated native projects stay independent. It has
its own `bun.lock` and `node_modules`.

## Run

```sh
cd apps/nitro-flux
bun install
bun run start
```

Press `a` for Android or `i` for iOS. The native projects live in `android/`
and `ios/` and are checked in. Android needs JDK 17, Android SDK 36, NDK
29.0.14206865, CMake 3.22.1 and Ninja; iOS needs Xcode 27 on an Apple Silicon
Mac.

Build without a device:

```sh
ANDROID_HOME=/path/to/android-sdk \
GRADLE_USER_HOME=/path/to/gradle-cache \
bun run nitro-ui android --build-only --abi arm64-v8a
```

## Verify

```sh
bun run typecheck
bun run nitro-ui bundle --output .build/app.js --platform android \
  --android-assets-dir .build/android-assets
```

## Source map

| Path | Purpose |
| --- | --- |
| `src/App.tsx` | Root stack, bottom tabs, native tab icons |
| `src/state.tsx` | Preferences, watchlist, progress, downloads, hidden titles |
| `src/data/catalog.ts` | Demo library, seasons, episodes, collections, air dates |
| `src/theme.ts` | Archivo typography, light/dark palette, gradients |
| `src/components` | Header, pressable, posters, rails, hero carousel, settings controls |
| `src/screens` | Home, Libraries, Search, Settings, Title, Player and library tools |

Artwork is loaded from TMDB's public image CDN with native `ImageLoader` and
`fetch`. Online mode uses the live TMDB catalog (Home shelves, search, title
details, seasons and recommendations). The bundled library, progress and
watchlist records are local demo data so the interface can be exercised without
a media server; preferences, progress and collections persist through the
`FluxStorage` Nitro module (SharedPreferences / UserDefaults).

## Current scope

- All primary tabs, title pages, collections, calendar, storage, remote,
  settings pages, onboarding and server connection screens are implemented and
  interactive.
- A paired Flux Server contributes its real catalog: Home shelves, Libraries,
  Search, title details, seasons and episodes. Pairing codes and account login
  use the server's `/api/auth` endpoints, and the session persists through
  `FluxStorage`.
- Server titles stream from `/api/stream` with the paired bearer token. Watch
  progress and watchlist changes are written back to the server. Direct
  playback is attempted first; if the codec is unsupported, the player falls
  back to the server's live 720p transcode.
- Hybrid and Fully online modes also fetch the live TMDB catalog; local mode
  keeps the bundled library.
- Local titles play in a native AVPlayer / ExoPlayer surface with real
  progress, seeking, speed, locking, episode switching and landscape playback.
  `Add media folder` opens the native folder picker, recursively scans video
  files (`FluxLibrary`), persists the folder and feeds the scanned paths into
  Home, Libraries, Search and the player. When metadata is enabled, scans match
  recognizable titles against TMDB and group matching movies into collections.
  Storage can delete individual videos after confirmation.
- Online titles open the same Vidy iframe used by the mobile app in a native
  WKWebView / Android WebView.
- Tabs switch with a short shift/fade instead of a hard cut, with no swipe
  gesture between them. Page headers use the tightened Archivo Black face,
  skeleton groups pulse natively, and bottom sheets slide up from the bottom
  edge.
- `bun run build:android` produces the release APK and prints its SHA-256.
  `bun run icons` regenerates the full, adaptive and monochrome Flux Beta icons
  from `src/assets/brand`. The installed app is named **Flux Beta**.
- Android can discover Flux servers over NSD and pair with a self-signed
  server after fingerprint confirmation. Native playback can show skip buttons
  or automatically skip available intro, recap and credits markers.
- The Android beta supports Movy account sign-in and creation, native transfers
  into selected movie and TV folders, and GitHub APK updates through Android’s installer.

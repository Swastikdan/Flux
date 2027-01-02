# Flux for Android (NitroUI)

The Flux mobile app is built with
[NitroUI](https://nitro-ui.com), React and TypeScript. It includes folder and server setup, the Home carousel,
continue watching,
library browsing, search, title pages with seasons and episodes, a player
surface, watchlist, collections, episode calendar, storage and
the full settings tree.

This app is standalone and excluded from the root Bun workspace so its
NitroUI/React versions and generated native projects stay independent. It has
its own `bun.lock` and `node_modules`.

## Discovery and playback

Choose **Discover titles** without connecting a library. Search shows trending titles and metadata from TMDB when online metadata is enabled. Add your own folders or pair a Flux Server to play videos. Only paired servers can supply offline downloads. Discovery does not supply video streams or downloads.

Android tries available device decoders for local files, including MKV. A paired server can also prepare or convert incompatible tracks. Direct playback previews nearby keyframes while dragging and seeks precisely on release. Live conversions restart at the chosen position on release.

## App updates

| Kind | Android phone | Mac |
| --- | --- | --- |
| Automatic | UI updates download by themselves and apply on the next start | With **Auto update** on, UI updates apply at next launch and native updates replace Flux when it quits |
| Optional | A new APK shows in **Settings → About**, installed with **Install** | With **Auto update** off, Flux offers the update once at launch, with notes. **Later** skips that version |
| Required | A dialog blocks the app below `FLUX_MIN_ANDROID_BUILD` | A dialog blocks the app below `FLUX_MIN_MAC_VERSION` |

Both minimums are GitHub repository variables. Leave them unset unless older
versions must stop working. They take effect with the next release of that app.

The Mac app finds updates through GitHub Releases and checks the SHA-256 digest
and code signature before replacing itself. `scripts/release-notes.sh` writes the
notes and minimum version it reads into the release. Development builds are never updated.

### Mac UI updates

The first Mac release ships a DMG. Later releases compare the native sources,
Nitro framework and asset catalog against the signed baseline in
`mac-latest/mac.txt`. Matching builds publish `Flux-Mac.hbc` and `mac.txt` on the
versioned GitHub release. The previous DMG remains available for fresh installs.
A changed native input or missing baseline produces a new DMG. Change a tracked
Mac native input to force a full build.

The existing release keystore signs the Mac manifest in GitHub Actions. Its
certificate fingerprint must match `FluxUpdateSigner` in `macos/Info.plist`.
The app verifies the signature, native build and bytecode digest before staging
and again at launch. It keeps the signed app intact and runs the update from
Application Support. If React fails to confirm startup, the next launch uses
the previous confirmed UI or the bundled one. Publish fixes with a higher build
number and keep persisted data readable by the previous UI.

### Android phone updates

Merge a pull request into `main` to release. The first release installs the
loader via APK. The Android job compares native inputs, the compiled NitroUI
framework and packaged assets against the last published phone manifest.
Matching builds ship only Hermes bytecode for phones. A changed native input
or missing baseline produces a full APK. To force a native release, change a
tracked Android build input. Keep persisted data readable by the prior build
so startup recovery remains safe.

GitHub Releases hosts versioned files and the signed `android-latest/phone.txt`
pointer. Signing uses the existing Android keystore. The manifest binds the APK
build, update build and SHA-256 digest. Phones check immediately at launch and again on foreground entry after a
60-second cooldown. Check in Settings requests both UI and APK updates and
bypasses the cooldown. Concurrent UI checks share the in-flight request.
Compatible updates stage in private storage. Restart to update reloads the
verified UI on request. Otherwise it activates at the next cold start.
If React fails to confirm startup, the next launch uses the last confirmed
bundle or embedded APK. Publish a revert with a higher build number to roll
back a confirmed update. Automatic UI checks are independent of the
APK check preference. Native changes still use the Android installer.

## Android transition

Flux Android releases ship as `Flux-Android-<version>.apk` on GitHub. The
production package is `app.flux.local`. It installs separately from `app.flux.android`, Flux Beta
(`com.example.fluxnitro`) or Flux Legacy (`app.flux.mobile`). The first stable
install starts with a fresh local profile because those apps use different
package IDs and signing keys. Reconnect your Flux Server or Pebbly account
and add local folders again. Existing downloads and local-only history stay
with their original app.

NitroUI is the only mobile app built from this repository. If you need data
from an earlier install, reopen that app before removing it.

## Android signing

Use a private release keystore for `app.flux.local` and keep an encrypted,
recoverable copy outside the repository. Keep using that certificate for
subsequent GitHub APKs. Store the base64-encoded keystore as the GitHub secret
`FLUX_ANDROID_KEYSTORE_BASE64` and add secrets
`FLUX_ANDROID_STORE_PASSWORD`, `FLUX_ANDROID_KEY_ALIAS`, and
`FLUX_ANDROID_KEY_PASSWORD`. Set the repository variable
`FLUX_ANDROID_CERT_SHA256` to the expected certificate SHA-256 in lowercase,
without separators. The release job checks that fingerprint and the package
ID before it stages the artifact.

For local production builds, provide the same password and alias variables
and set `FLUX_ANDROID_KEYSTORE` to the absolute keystore path. The build rejects
the checked-in Beta certificate. For a disposable device build, use
`FLUX_ANDROID_TEST_SIGNING=1 bun run build:mobile`. The test package is
`app.flux.local.test`. Debug builds use `app.flux.local.dev`.

## Offline playback and Google Cast

Download Flux Server movies from their title pages and episodes from their
episode menus. **Settings → Downloads** shows progress, cancellation, removal, and
offline playback. A transfer interrupted by Android can be retried from the
beginning.
Downloaded originals require codecs the phone supports.

Open the settings drawer while playing a local MP4 or M4V to choose a Google
Cast receiver on the same Wi-Fi network. The drawer controls playback and
seeking. Closing it ends the Cast session.

## Run

```sh
cd apps/mobile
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

From the repository root, run `bun run build:check:mobile`.

## Source map

| Path | Purpose |
| --- | --- |
| `src/App.tsx` | Root stack, bottom tabs, native tab icons |
| `src/state.tsx` | Preferences, watchlist, progress, hidden titles |
| `src/data/catalog.ts` | Local and server library, seasons, episodes, collections, air dates |
| `src/theme.ts` | Schibsted Grotesk typography, dark palette, gradients |
| `src/components` | Header, pressable, posters, rails, hero carousel, settings controls |
| `src/screens` | Home, Libraries, Search, Settings, Title, Player and library tools |

Preferences, progress and collections persist through the
`FluxStorage` Nitro module (SharedPreferences / UserDefaults).

## Shared NitroUI screens and data

Android phones, Nitro TV and NitroUI Desktop use the same primary screens in
`src/screens/TabPage.tsx`. Keep navigation, window layout and input handling in
the platform shells. Build the screen once with the shared components and
keep playback engine details in the native modules.

- Define query keys in `src/query.ts`. Include every input that changes the
  result, such as language, rating region, media kind and account identity.
  Keep credentials out of keys.
- Reuse the same query options for screens, prefetches and imperative reads.
  See `catalogQuery` and `onlineTitleQuery` in `src/online.ts`, `useCatalogSearch`
  for debounced input, and `artworkQuery` in `src/remote-image.ts`.
- The app restores the saved catalog after the first frame. Queries use a
  five-minute freshness window by default. The snapshot keeps up to 80 entries
  for 24 hours. When adding a persisted query, validate its key and payload,
  scope any title registration to the active locale and cover clearing it in
  `tests/query-persistence.test.ts`. Server searches, preview access and image
  bytes stay out of this snapshot.
- Library scans and watch progress belong to `src/state.tsx`. A playable
  local file opens while the player checks for a synced resume position.

## Current scope

- All primary tabs, title pages, collections, calendar, storage,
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
- Local titles play in a native AVPlayer / ExoPlayer surface with real
  progress, seeking, speed, locking, episode switching and landscape playback.
  `Add media folder` opens the native folder picker, recursively scans video
  files (`FluxLibrary`), persists the folder and feeds the scanned paths into
  Home, Libraries, Search and the player. When metadata is enabled, scans match
  recognizable titles against TMDB and group matching movies into collections.
  Storage can delete individual videos after confirmation.
- Tabs switch with a short shift/fade instead of a hard cut, with no swipe
  gesture between them. Page headers use the tightened Schibsted Grotesk Bold face,
  skeleton groups pulse natively, and bottom sheets slide up from the bottom
  edge.
- `bun run build:android` produces the release APK and prints its SHA-256.
  `bun run icons` regenerates the full, adaptive and monochrome Flux icons
  from `src/assets/brand`. The installed app is named **Flux** on Android.
- Android can discover Flux servers over NSD and pair with a self-signed
  server after fingerprint confirmation. Native playback can show skip buttons
  or automatically skip available intro, recap and credits markers.
- The Android app supports GitHub APK updates through Android’s installer.

## Flux Nitro for macOS (experimental)

This target uses the mobile React screens, NitroUI Desktop and the existing
AppKit/libmpv sources from `apps/macos`. Its bundle ID is `com.flux.nitro`.
Preferences and libraries are separate from the shipping player. Keep the full
repository checkout because SwiftPM resolves the existing native sources from it.

Use a Mac with Xcode, Swift 6.4 or newer, Bun, and Homebrew mpv. Install the
root workspace first, then install the independent mobile workspace.

```sh
bun install --frozen-lockfile
cd apps/mobile
bun install --frozen-lockfile
bun run macos:prepare
bun run macos:start
```

Press `d` to launch the debug app. Debug playback looks for
`/opt/homebrew/opt/mpv/lib/libmpv.2.dylib`. Set `FLUX_LIBMPV` for other locations.
For a local release DMG use `bun run macos:package` in this directory.
Set `FLUX_LIBMPV_SOURCE` to override the packaging source. The packaging script
embeds the dylibs, signs locally and verifies the disk image under
`macos/build/release`. A plain release build alone lacks the bundled player.
Distribution signing and notarization remain separate.

### Before switching players

- Build and launch on a Mac. Verify Fast Refresh, resizing, saved window bounds,
  menu shortcuts, folder selection and Finder changes. Check a second launch.
- Play local MKV and HEVC/HDR files with networking disabled. Check audio tracks,
  dual subtitles, seeking, local previews, fullscreen, PiP with P, display sleep
  and cleanup after closing. Repeat on a Mac without Homebrew using the DMG.
- Check server playback and authenticated images. Discovery, custom certificate
  trust, offline downloads, Finder opening, automatic updates, zoom and subtitle
  preview still need implementation or validation on Apple platforms.
- Run native Android and iOS regression tests. Compare launch time, memory,
  playback CPU and image size with the existing player before release changes.

## Flux Nitro for TV (experimental)

`FLUX_ANDROID_TV=1` builds the same app for Android TV, Google TV and Fire TV. It
uses the desktop shell with a remote in place of the pointer. Its package is
`app.flux.tv.nitro`, so it installs beside the shipping app in `apps/tv`.

```sh
FLUX_ANDROID_TV=1 FLUX_ANDROID_TEST_SIGNING=1 bun run build:mobile
```

- `android/app/src/tv` holds the manifest and launcher banner.
- `RemoteFocus.kt` draws the focus ring, keeps focused controls on screen and
  refocuses when a screen or menu opens or closes.
- `src/desktop.tsx` exports `tv` and `useRemoteKeys`. The newest screen or menu
  gets each key first.
- Many Fire TV sticks are 32-bit. Build for them with
  `FLUX_ANDROID_ABI=armeabi-v7a`. The NitroUI patches in `patches/` add that ABI
  and let Android versions before 12 draw without shadows.
- Automatic updates and adding subtitle files are not available.

The **Flux Nitro TV** workflow builds a 64-bit and a 32-bit APK. A `nitro-tv-v*`
tag publishes both as a prerelease.

### Android updates

Update `apps/mobile/release-notes.txt` with each mobile change. The signed channel carries up to 768 bytes of notes for the APK and the latest UI. Set the repository variable `FLUX_MIN_ANDROID_BUILD` to the lowest supported APK build code to require an upgrade on compatible clients. Leave it unset for optional updates. Publish again to change the policy. The minimum cannot exceed the published native build.

The normal release uses `android-latest`. For beta builds set `FLUX_ANDROID_CHANNEL=beta` in repository variables before verification and keep it unchanged through publication. This selects a separate signed `android-beta` pointer and marks the GitHub release as a prerelease. Reset to stable for normal publication. Install the matching APK to change channels.

For new small UI assets use `bun apps/mobile/scripts/ota-asset.ts icon.svg > apps/mobile/src/assets/star.ts` and import the generated module. SVG input needs Inkscape and is rasterized at 4x. Images and fonts travel with signed JavaScript. Keep existing native resources for unchanged artwork. Replacing packaged Android drawables, launcher icons or native fonts requires an APK.

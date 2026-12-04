# Nitro UI Reimplementation — Full Report

**Project:** Flux → rebuilt as a native app with [Nitro UI](https://nitro-ui.com/)
**App folder:** `apps/nitro-flux` (working title in the native build: **FluxNitro**)
**Thread:** Reimplement Nitro UI mobile app
**Report generated:** 2026-12-03
**Status:** ✅ Recovered, rebuilt, and pushed. The app source was reconstructed from session history, the Android build now succeeds, and a beta APK is available.

## Update — 2026-12-04

The Nitro app now matches the mobile shell more closely and no longer relies on
a fake online catalog:

- Custom four-tab bar (filled Home icon, muted inactive tabs, Settings badge)
  replaces the native Material tab bar.
- Home, Libraries, Search, Title, Player, Storage, Calendar, Watchlist,
  Collections and every Settings page were restyled to the mobile layout.
- Live TMDB online catalog: Home shelves, search, details, seasons,
  recommendations, logos/backdrops and trailers. Local mode keeps the bundled
  library.
- Title pages now use backdrops, grouped genre pills, fractional star ratings,
  cast photos, real episode stills and the mobile bottom action bar.
- Library sort/filter sheets, custom collections, library report, scan page,
  download accounts, server connection and media recovery pages were added.
- Preferences, progress, watchlist, downloads, hidden titles and collections
  persist through a new `FluxStorage` Nitro module (SharedPreferences on
  Android, UserDefaults on iOS).
- Text inputs now follow the system light/dark appearance
  (`nitro-ui-renderer` patch).
- Added native `FluxVideo` (AVPlayer / ExoPlayer) and `FluxWebView`
  (WKWebView / Android WebView) modules. Local titles play real video in a
  landscape player; online titles open the Vidy iframe.
- Title facts now show year, score ("4.3 out of 5"), certification and season
  count; watchlist moved into the ⋯ menu.
- Episode lists gained sort, unwatched filter and multi-select
  (mark finished / delete), and the player uses a right-side drawer.
- Replaced the hand-drawn icon set with the same Hugeicons used by mobile.
- Added `FluxLibrary`: native system folder picker, persistable SAF access,
  recursive video scan, persisted roots, and scanned titles merged into Home,
  Libraries and Search. Scanned `content://` / `file://` paths play directly in
  the native player (verified with a pushed MP4 on the emulator).
- Wired the real Flux Server API: pairing-code and account login, persisted
  bearer session, Home shelves, full library, search, seasons/episodes and
  artwork through the server. Server titles stream with auth headers, sync
  watch progress and watchlist changes, and fall back to the server's live
  720p transcode when the device cannot decode the original codec.
  Verified against a running server with a real HEVC series: paired on the
  emulator, browsed the server title, played the transcoded stream, and saw the
  progress row written back to the server database.
- Removed the hero swipe gesture, so tabs can only be changed by tapping.
- Tab switches now crossfade and shift 12 px over 180 ms without remounting.
- Tightened the Archivo Black heading face to match mobile's negative tracking;
  skeleton groups now pulse natively and mirror the real result/grid layouts.
- Bottom sheets now slide up from the bottom edge with a scrim fade and square
  bottom corners instead of mounting at their final position. The panel is
  measured before it becomes visible, so it never flashes at the top or slides
  past the bottom edge.
- The Flux Beta icon set is now generated from source SVGs: full mark for the
  launcher/iOS, transparent circles for the adaptive foreground, and the
  monochrome variant for Android themed icons. The display name stays
  **Flux Beta**.
- Added `bun run build:android`, which typechecks, bundles, builds the arm64
  release APK and prints its SHA-256. `bun run icons` regenerates every Android
  density (including adaptive foreground and monochrome) and the iOS icon from
  the SVGs in `src/assets/brand`.
- Verified with `bun run typecheck`, `bun run bundle`, Android debug/release
  builds, an iOS simulator build, and on-device screenshots in light and dark
  mode. The online player now matches mobile's minimal chrome (back control
  only); Vidy loaded its episode player in the native WebView, though the
  emulator's sample source reported an HLS error.
- Release APK: `apps/nitro-flux/android/app/build/outputs/apk/release/app-release.apk`
  (29 MB, arm64-v8a, SHA-256 `fabe49759542c0d780286ffc2cb4c9efe245a602beadf1fc636b0e49285cee3d`).

## Update — 2026-12-03

- Recovered every source file and edit from OpenCode's local session database and recreated the `create-nitro-ui` scaffold.
- Restored the full Nitro UI port under `apps/nitro-flux`.
- Matched the design to `apps/mobile`: exact HeroUI Native dark/light tokens, 30px Archivo Black page titles, 600dp hero with 5s rotation, 8px poster radii, 1px progress bars, pill tabs, mobile Settings layout, mobile Search landing/results, Libraries tab strip, Title page facts/rating/bottom bar, and two-step onboarding.
- `bun run typecheck` and `bun run bundle` pass.
- Android `arm64-v8a` debug build succeeds.
- Branch: `feat/nitro-ui-flux-beta` — https://github.com/Swastikdan/Flux/tree/feat/nitro-ui-flux-beta
- Beta APK: [FluxNitro-beta.apk](/data/home/Flux/FluxNitro-beta.apk) (28 MB, **release/offline**, `com.example.fluxnitro`, version `1.0-beta`, label `Flux Beta`, Android 8.0+, arm64-v8a)
- Runs entirely offline from bundled Hermes bytecode. (Debug builds of Nitro UI ask for a dev server; this is the release variant, so it does not.)
- Signed with the standard debug keystore for sideloading (not Play Store signing).
- SHA-256: `39e3d00abab80f9b73668486c2a2506be95c5c25d870b35a1c4b3860a6b5c4ba`

---

## 1. What was requested

> "Create a new app in app folder and your task to reimplement the current mobile app in https://nitro-ui.com/ fully the every thing will have to be as same as possible"

Interpreter's note: `nitro-ui.com` is not an app — it is **Nitro UI**, a native React framework by Margelo (real UIKit / Android views, synchronous main-thread rendering). The task was therefore taken as:

> Rebuild the existing **Flux mobile app** (Expo/React Native, `apps/mobile`) as a new native app in `apps/nitro-flux` using **Nitro UI**, matching the current mobile app's screens, look, and behavior as closely as possible.

---

## 2. What Nitro UI is (for context)

- Native iOS and Android apps written in React + TypeScript.
- Renders to **real UIKit views on iOS** and **real Android views** on Android (no WebView, no JS-driven layout at runtime).
- Synchronous rendering on the main thread, true native lists.
- Layout-engine agnostic; default engine is **Starlight** (Yoga also available).
- Native code bridged with **Nitro Modules v1**.
- Packages used by the app:
  - `nitro-ui-renderer` (latest at the time: **0.3.0**)
  - `nitro-ui-navigation` (React Navigation router presented as native stacks / AndroidX Fragments)
  - `nitro-ui-cli` (scaffold, bundle, and `nitro-ui android` build command)
- Reference sources were cloned from `github.com/margelo/nitro-ui` (docs, renderer source, example app) to match the real API surface instead of guessing.

---

## 3. Environment used

| Item | Value |
|---|---|
| Host | Linux x86-64 instabox sandbox |
| Workspace | `/data/home/Flux` (Flux monorepo, Bun 1.4.4, Turbo) |
| Target | Android, `arm64-v8a` |
| JDK | `/data/jdk17` (Temurin 17) |
| Android SDK | `/data/android-sdk` |
| Gradle user home | `/data/gradle` (~1.2 GB cache) |
| Build log (first attempt) | `/tmp/android-build.log` (lost on restart) |
| Build log (surviving copy) | `/data/nitro-build.log` |
| Disk | `/data` 20 GB volume — hit **100% full** during packaging |

Environment variables used for every Android build:

```sh
export ANDROID_HOME=/data/android-sdk
export ANDROID_SDK_ROOT=/data/android-sdk
export JAVA_HOME=/data/jdk17
export PATH=/data/jdk17/bin:/data/android-sdk/platform-tools:/data/android-sdk/cmdline-tools/latest/bin:$PATH
export GRADLE_USER_HOME=/data/gradle
```

Build command:

```sh
bun run nitro-ui android --build-only --abi arm64-v8a
```

---

## 4. What was built

`apps/nitro-flux` was a complete Nitro UI application (not a mock-up), with:

### 4.1 App structure

```
apps/nitro-flux/
├── android/                      # generated native Android project
│   ├── app/                      # FluxNitro app module
│   ├── gradle/ gradlew gradlew.bat
│   ├── build.gradle.kts
│   ├── settings.gradle.kts
│   └── nitro-ui.json
├── src/
│   ├── App.tsx                   # root: providers + native stack + tab navigator
│   ├── index.tsx                 # Nitro UI entry point
│   ├── state.tsx                 # app-wide state provider (library, preferences, playback)
│   ├── navigation.ts             # route/param type definitions
│   ├── theme.ts                  # design tokens, Archivo font registration, dark/light palette
│   ├── remote-image.ts           # TMDB image URL helpers + ImageLoader cache
│   ├── components/               # reusable native UI primitives
│   ├── screens/                  # all app screens
│   ├── data/                     # catalog fixtures (movies, shows, episodes, people)
│   └── assets/
│       ├── fonts/                # Archivo 400 / 500 / 700 / 900
│       └── icons/                # ~36 hand-authored SVG icons
├── .build/app.js                 # bundled JS — 1.4 MB, built successfully
├── .nitro/                       # Nitro-generated native sources + CMake output
├── tsconfig.json
└── package.json
```

### 4.2 Design system

- **Typography:** Archivo family registered natively (Regular 400, Medium 500, Bold 700, Black 900); sentence-case, tight headings.
- **Theme:** dark-first palette with a matching light scheme via `useColorScheme()`; tokens for background, surface/card, elevated card, text, muted text, accent, border, destructive, and success.
- **Spacing/radii:** shared constants; card-based layout with 12–20 px radii.
- **Remote images:** TMDB posters/backdrops loaded through Nitro `ImageLoader`, with a URL cache in `remote-image.ts`.

### 4.3 Screens implemented

Observed in the build history and imports:

- **Home** — hero/featured row, Continue Watching, Next Up, curated rows.
- **Browse** — category tabs (Movies, Shows, Trending, New, Continue, Next).
- **Search** — search field, results grid/list, empty states.
- **Libraries** — library list with folder/source rows.
- **Collections** + **Collection detail** — custom collections and franchise-style groups.
- **Calendar** — episode release calendar.
- **Storage** — storage overview, filterable rows, tappable entries.
- **Remote** — TV-style D-pad remote with play/pause, skip, trackpad-style controls.
- **Settings** — grouped settings list.
- **Settings sub-pages** — watching-mode, appearance, playback, server, family, hidden, folders, metadata, updates, sync, downloads, licenses, about.
- **Player** — playback screen with controls and progress.
- **Onboarding** — first-run flow (cast/local-folder choice), gated by `onboardingCompleted` in preferences; initial route switches between `Onboarding` and `Tabs`.

> Screen list is reconstructed from file-change history and imports; the final source itself no longer exists on disk.

### 4.4 Components

Custom native primitives built on `nitro-ui-renderer`:

- `Text` — typography wrapper (weight + tone mapping to the palette).
- `Pressable` — gesture-based press handling built on `LongPressGestureRecognizer` / `GestureRecognizerState` with press feedback.
- `Icon` — tintable SVG-backed image primitive.
- `ScreenHeader` — back/close + title + actions header.
- `PrimaryButton` / `SecondaryButton` / `CircleButton` — button family.
- `Poster` / media cards, section headers, empty states, notice/banner, settings rows, and list rows.

### 4.5 Icons

~36 SVGs authored with a consistent 24×24, 1.7–2.2 stroke style, including:

`home`, `library`, `search`, `settings`, `play`, `pause`, `plus`, `check`, `chevron-left`, `chevron-right`, `chevron-down`, `chevron-up`, `more`, `close`, `download`, `globe`, `hard-drive`, `calendar`, `collections`, `cast`, `folder`, `skip-back`, `skip-forward`, `star`, `heart`, `clock`, `eye`, `eye-off`, `trash`, `refresh`, `arrow-up`, `arrow-down`, `filter`, `grid`, `list`, `user`.

### 4.6 Data and behavior

- Fixture catalog with real TMDB artwork (poster paths verified with HTTP checks) for movies, shows, episodes, and people.
- App state provider holding library, preferences, playback state, collections, and onboarding flag.
- Navigation composed with `nitro-ui-navigation`: a native stack wrapping a bottom tab navigator, with typed routes and params.
- Settings and onboarding are wired to state, not static screens.

### 4.7 Verification done

- `bun run typecheck` (`tsc --noEmit`) — **passed with no errors** after the final round of fixes.
- JS bundle `apps/nitro-flux/.build/app.js` — **built successfully, 1.4 MB**.
- Native Android CMake build (`:runtime:buildCMakeDebug[arm64-v8a][NitroUIRuntime]`) — compiled **724 native object files**.

---

## 5. Android build: what happened

### Attempt 1 (run 1 → interrupted)

- Toolchain installed and configured (SDK, JDK 17, Gradle cache).
- Gradle progressed through Kotlin/Java compilation, resource processing, CMake native compile, DEX merge, and native-lib merge.
- After **21m 26s** the build failed:

```
> Task :app:packageDebug FAILED

FAILURE: Build completed with 2 failures.

1: Task failed with an exception.
* What went wrong:
Execution failed for task ':app:packageDebug'.
> A failure occurred while executing
  com.android.build.gradle.tasks.PackageAndroidArtifact$IncrementalSplitterRunnable
   > java.io.IOException: No space left on device

2: Task failed with an exception.
* What went wrong:
java.io.IOException: No space left on device
```

- `df -h /data` reported:

```
Filesystem      Size  Used Avail Use% Mounted on
/dev/vdb         20G   20G  108K 100% /data
```

- **Root cause:** the 20 GB data volume filled during APK packaging. The only failure was disk space; compilation itself had succeeded.

### Attempt 2 (run 2 → interrupted by server shutdown)

- The sandbox restarted, clearing `/tmp` (including the live build process and `/tmp/android-build.log`).
- `apps/nitro-flux` and the install caches survived at that point.
- Final fixes were re-applied (onboarding gate, Storage rows, Remote icons, Settings cleanup) and typecheck passed again.
- A second build was launched with `nohup`; the surviving log copy `/data/nitro-build.log` was taken from this attempt.
- The run was **cancelled when the server shut down** before the build finished.

### Run 3 (failed)

- User asked to put all of this into a downloadable markdown file.
- The run failed before starting: *"This thread's workspace folder no longer exists or is not a directory: /data/home/Flux."*

### After the restore (now)

- `/data/home/Flux` exists again, but it was restored to the **base Flux repository**:
  - `apps/nitro-flux` — **gone**
  - no Nitro build outputs, no APK, no source
  - `/data/nitro-build.log` — **survived** (3.0 KB)
  - disk is healthy again: **6.5 GB free (67% used)**

---

## 6. What survives today

| Artifact | State |
|---|---|
| `apps/nitro-flux` source | ❌ Lost in restore |
| Generated `android/` project | ❌ Lost |
| `.build/app.js` (1.4 MB) | ❌ Lost |
| Native CMake objects (~724) | ❌ Lost |
| APK | ❌ Never produced (failed at packaging) |
| Build toolchain (`/data/jdk17`, `/data/android-sdk`, `/data/gradle`) | ✅ Present |
| `/data/nitro-build.log` | ✅ Present (reproduced in Appendix A) |
| Thread history (files, commands, fixes) | ✅ Present and can be replayed to reconstruct source |
| This report | ✅ You are reading it |

---

## 7. How to resume

### Option A — rebuild the app from thread history

The full contents of every created/edited file are recorded in this thread's activity (`file_change` items). They can be replayed to reconstruct `apps/nitro-flux` file by file, then rebuilt.

### Option B — scaffold again and port screens

```sh
cd /data/home/Flux
bunx create-nitro-ui@latest apps/nitro-flux   # or copy the create-nitro-ui template
cd apps/nitro-flux
bun install
```

Then re-add: theme, state, navigation, components, screens, icons, fonts, and data (all described in §4).

### Build with enough disk headroom

The previous failure was purely space. With the volume now at 67%:

```sh
export ANDROID_HOME=/data/android-sdk
export ANDROID_SDK_ROOT=/data/android-sdk
export JAVA_HOME=/data/jdk17
export PATH=/data/jdk17/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH
export GRADLE_USER_HOME=/data/gradle

cd /data/home/Flux/apps/nitro-flux
bun run typecheck
bun run nitro-ui android --build-only --abi arm64-v8a
```

Recommended before building:

- Keep at least **4–5 GB free** (native build + APK packaging is the peak).
- Build only `arm64-v8a` (already done) instead of all ABIs.
- Clean stale artifacts if space drops: `rm -rf .nitro/android/cxx android/app/build android/build`.
- Optionally run Gradle with `--no-daemon` to avoid a long-lived daemon holding memory/cache locks.

Expected output on success:

```
apps/nitro-flux/android/app/build/outputs/apk/debug/app-debug.apk
```

---

## 8. Timeline

| Time (UTC) | Event |
|---|---|
| Dec 2, 13:26 | Task received: rebuild Flux mobile as a Nitro UI app |
| Dec 2, 13:26–13:35 | Nitro UI researched; renderer source, docs, example, navigation API inspected |
| Dec 2, 13:35–13:50 | App written: theme, state, navigation, components, icons, screens, data |
| Dec 2, ~13:50 | Typecheck clean; Android SDK/JDK/Gradle installed; native build started |
| Dec 2, ~14:54 | Run 1 cancelled by server shutdown; build interrupted at native compile |
| Dec 2, 14:57 | Run 2: environment re-checked, final fixes re-applied, typecheck clean, build restarted |
| Dec 3, 07:24 | Run 2 cancelled by server shutdown |
| Dec 3, 07:25 | Run 3 asked for this markdown; failed (workspace missing) |
| Dec 3, 07:28 | Workspace restored to base Flux repo; `apps/nitro-flux` lost |
| Dec 3, 08:19 | Run 4: "continue with this" → this report produced |

---

## Appendix A — surviving build log (`/data/nitro-build.log`)

```text
Prepared FluxNitro: resolved framework sources and 1 app modules.
Starting a Gradle Daemon (subsequent builds will be faster)
> Task :gradle-plugin:checkKotlinGradlePluginConfigurationErrors SKIPPED
> Task :gradle-plugin:compileKotlin UP-TO-DATE
> Task :gradle-plugin:compileJava NO-SOURCE
> Task :gradle-plugin:pluginDescriptors UP-TO-DATE
> Task :gradle-plugin:processResources UP-TO-DATE
> Task :gradle-plugin:classes UP-TO-DATE
> Task :gradle-plugin:jar UP-TO-DATE
> Task :app:preBuild UP-TO-DATE
> Task :app:preDebugBuild UP-TO-DATE
> Task :app:mergeDebugNativeDebugMetadata NO-SOURCE
> Task :app:checkKotlinGradlePluginConfigurationErrors SKIPPED
> Task :runtime:preBuild UP-TO-DATE
> Task :runtime:preDebugBuild UP-TO-DATE
> Task :runtime:writeDebugAarMetadata UP-TO-DATE
> Task :app:checkDebugAarMetadata UP-TO-DATE
> Task :runtime:processDebugNavigationResources UP-TO-DATE
> Task :app:processDebugNavigationResources
> Task :app:compileDebugNavigationResources UP-TO-DATE
> Task :app:generateDebugResValues UP-TO-DATE
> Task :runtime:bundleDebugJavaScript
> Task :runtime:generateDebugNitroUIImages
> Task :runtime:generateDebugResValues UP-TO-DATE
> Task :runtime:generateDebugResources UP-TO-DATE
> Task :runtime:packageDebugResources
> Task :app:mapDebugSourceSetPaths
> Task :app:generateDebugResources
> Task :app:packageDebugResources
> Task :app:createDebugCompatibleScreenManifests UP-TO-DATE
> Task :app:extractDeepLinksDebug UP-TO-DATE
> Task :runtime:extractDeepLinksDebug UP-TO-DATE
> Task :runtime:processDebugManifest UP-TO-DATE
> Task :app:processDebugMainManifest UP-TO-DATE
> Task :app:processDebugManifest UP-TO-DATE
> Task :app:processDebugManifestForPackage UP-TO-DATE
> Task :app:parseDebugLocalResources
> Task :runtime:checkKotlinGradlePluginConfigurationErrors SKIPPED
> Task :runtime:generateDebugBuildConfig UP-TO-DATE
> Task :runtime:javaPreCompileDebug UP-TO-DATE
> Task :app:javaPreCompileDebug UP-TO-DATE
> Task :app:mergeDebugShaders UP-TO-DATE
> Task :runtime:parseDebugLocalResources
> Task :app:compileDebugShaders NO-SOURCE
> Task :app:generateDebugAssets UP-TO-DATE
> Task :runtime:mergeDebugShaders UP-TO-DATE
> Task :runtime:compileDebugShaders NO-SOURCE
> Task :runtime:generateDebugAssets UP-TO-DATE
> Task :runtime:compileDebugLibraryResources
> Task :runtime:generateDebugRFile
> Task :runtime:mergeDebugAssets
> Task :app:mergeDebugResources
> Task :app:mergeDebugAssets
> Task :app:desugarDebugFileDependencies UP-TO-DATE
> Task :app:compressDebugAssets
> Task :app:checkDebugDuplicateClasses UP-TO-DATE
> Task :app:mergeExtDexDebug UP-TO-DATE
> Task :app:mergeDebugJniLibFolders UP-TO-DATE
> Task :runtime:compileDebugKotlin
> Task :runtime:configureCMakeDebug[arm64-v8a]
> Task :app:processDebugResources
> Task :runtime:compileDebugJavaWithJavac UP-TO-DATE
> Task :runtime:bundleLibRuntimeToJarDebug UP-TO-DATE
> Task :runtime:processDebugJavaRes UP-TO-DATE
> Task :runtime:bundleLibRuntimeToDirDebug UP-TO-DATE
> Task :runtime:bundleLibCompileToJarDebug
> Task :runtime:buildCMakeDebug[arm64-v8a][NitroUIRuntime]
```

---

## Appendix B — exact failure (first build, `/tmp/android-build.log` excerpt)

```text
> Task :app:packageDebug FAILED

FAILURE: Build completed with 2 failures.

1: Task failed with an exception.
-----------
* What went wrong:
Execution failed for task ':app:packageDebug'.
> A failure occurred while executing com.android.build.gradle.tasks.PackageAndroidArtifact$IncrementalSplitterRunnable
   > java.io.IOException: No space left on device

2: Task failed with an exception.
-----------
* What went wrong:
java.io.IOException: No space left on device

BUILD FAILED in 21m 26s
67 actionable tasks: 36 executed, 31 up-to-date
/data/home/Flux/apps/nitro-flux/android/gradlew exited with status 1
error: "nitro-ui" exited with code 1

Filesystem      Size  Used Avail Use% Mounted on
/dev/vdb         20G   20G  108K 100% /data
```

---

*End of report.*

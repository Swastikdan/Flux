# Flux Android startup and performance audit

Reviewed on December 6, 2026 at `bc56f7f`, with the Android worktree edits present during the review. Scope covers the two phone apps, Flux Mobile (Expo) and Flux Beta (Nitro), from app entry through Home, catalog, folder scans, sync, images, playback, and downloads where supported.

The code links and commands in this report refer to the two-app layout at the
reviewed revision. The current phone app lives in `apps/mobile`.

## Implementation

- Mobile now hands off the splash to a visible app shell, restores required state independently of network replay, and waits for the matching verified LAN catalog before sending saved server progress. Device and online shelves become usable independently. Pending requests and speculative queues are bounded, and stale results are scoped to their source and family policy.
- Beta validates saved state, provides a root recovery screen, moves query restore and catalog indexing past the initial frame, and publishes Home shelves independently of detail and artwork warm-up. The existing worktree correction for the artwork deadlock is retained. Disposable title and artwork caches have explicit bounds.
- Android SAF directory listing, media file inspection, and Cast file I/O move to native worker code. Mobile batches local catalog parsing, scan reconciliation, and thumbnail maintenance. Destroyed download workers stop network calls and drain before a replacement can write.
- Both players now surface otherwise silent startup failures. Beta shimmers stop for hidden routes, scrub position uses native translation with label updates only when the rendered text changes, and Mobile's carousel fill uses a transform with the same timing.
- Beta runtime bundle copy/evaluation, large LAN response materialization, background shimmer scheduling, and visible shimmer batching still need a frame trace before tuning. The code changes remove known blocking and retention paths. Device measurements are needed to quantify frame pacing and memory over time.

## Verification after implementation

- `bun test apps/mobile/tests packages/local-library/tests` passed 232 tests.
- `bun run turbo run typecheck typecheck:tests lint:strict --filter=@flux/mobile`, `bun run --cwd apps/nitro-flux typecheck`, `bun run arch:check`, and `git diff --check` passed.
- Read-only Bun fixtures verified Beta's progressive Home and failed-shelf retention, saved-state validation, locale isolation, and artwork request limits. Expo fixtures verified progressive TMDB shelves and cancellation of one subscriber while a shared detail request remains active.
- InstaBox built the Expo release Kotlin modules `flux-media` and `flux-downloads` and exported the Expo Android bundle. Nitro's Android JS bundle and x86_64 release APK also built.
- The InstaBox Android device still reported offline after the build. Launch behavior, frame timing, and memory over repeated use remain unverified on device.

## What could cause the reported symptoms before the fixes

- **Flux Mobile can stay behind its native splash.** Startup awaits a connectivity probe without a deadline and a separate bootstrap awaits playback progress replay. A slow or unreachable saved LAN server can keep the splash up while queued writes are attempted.
- **Either Home can stay on a skeleton with usable data.** Mobile's combined catalog waits for LAN even after local data resolves. Beta's online Home waits for all shelves, hero metadata, and the first hero's artwork, even when titles are already available.
- **Beta has two distinct failure paths.** A committed artwork query can wait on itself forever. The current worktree already routes the query function directly to the loader, which breaks that cycle. Separately, a syntactically valid but invalid saved preference such as JSON `null` throws during root initialization.
- **Playback has separate loading gaps.** Beta can stay on “Loading playback…” after a native player error, and an unresponsive online embed can leave the screen black in either app.

These are reproducible logic defects or failure paths identified in source. The phone's exact failure, including whether Android logged an application not responding (ANR), a process crash, or a low-memory kill, still needs a device trace.

## Fix order

P0 covers launch and Home availability. P1 covers bounded work, native lifecycle, and playback recovery. P2 covers frame cost and requires before/after traces for changes whose user impact is still unmeasured.

### P0 · Make startup and Home usable

| App | Finding and evidence | Proposed fix and regression check |
| --- | --- | --- |
| Mobile | The native splash stays above the JS loading screen until storage, fonts, and Client readiness settle. Local restore awaits the first connectivity fetch. Client readiness awaits progress replay. The queue sends records serially and writes the full history after each acknowledgement. A LAN request can take up to 10 s. [Splash and providers](../apps/mobile/src/core/mobile-provider.tsx#L23) · [Connectivity](../apps/mobile/src/shared/lib/connectivity-state.ts#L28) · [Local restore](../apps/mobile/src/core/library/local-runtime.ts#L137) · [Client bootstrap](../apps/mobile/src/core/client/client-provider.tsx#L126) · [Progress replay](../apps/mobile/src/core/client/progress-queue.ts#L150) · [Transport](../apps/mobile/src/core/server/transport.ts#L183) | Hide splash after a visible JS shell lays out. Gate protected content on required preferences, family policy, and local state. Put connectivity and server replay behind the shell. Replay only for the matching server and account and coalesce acknowledgement writes while keeping pending work durable. Test a held connectivity probe and queued progress against an unreachable LAN. |
| Mobile | The update provider can still replace routes with full-screen loading while it awaits installed package info and saved update policy. [Update provider](../apps/mobile/src/features/updates/update-provider.tsx#L40) · [Render gate](../apps/mobile/src/features/updates/update-provider.tsx#L206) | Surface a recoverable wait or error if local startup reads stall. Keep the mandatory minimum-version rule in force. Test held and rejected local reads and an enforced update. |
| Mobile | Merged Home, library pages, and search await LAN alongside the device. Catalog requests check for prior cancellation but omit the signal from key network calls. A pending online request can also hide Home when a usable hero exists. [Merged catalog](../apps/mobile/src/core/server/merged-catalog.ts#L87) · [LAN catalog](../apps/mobile/src/core/server/server-catalog.ts#L142) · [Home loading guard](../apps/mobile/src/features/home/home-screen.tsx#L262) | Render device results as soon as available and merge LAN results as they settle. Propagate cancellation to the transport and discard obsolete source results. Test server failure, rapid searches, and an available local hero or shelf while online data is pending. |
| Mobile | Uncached online Home waits for six shelf requests and their retries before presenting any rows. A 12 s attempt can retry twice. Partial successes can overwrite the previous Home snapshot. [Shelf requests](../apps/mobile/src/features/remote/lib/tmdb-home.ts#L129) · [Retry logic](../apps/mobile/src/features/remote/lib/tmdb-client.ts#L39) | Publish successful shelves as they arrive and preserve each previous shelf on its own failure. Bound retries for the first usable view and respect cancellation during backoff. Test a fast shelf alongside a stalled one and verify prior data survives partial failure. |
| Beta | Online Home waits for its slowest shelf, all featured details, and first-hero art/logo before it publishes anything. The progress callback is unused. Home's full skeleton can also hide existing local shelves while online Home is pending. [Home fetch](../apps/nitro-flux/src/online.ts#L330) · [Enrichment barrier](../apps/nitro-flux/src/online.ts#L371) · [Loading guard](../apps/nitro-flux/src/screens/HomeScreen.tsx#L175) | Publish available rows and eligible hero metadata immediately. Enrich artwork and details after first content. Preserve family filters and the existing artwork reveal. Keep usable local or cached shelves visible and retain successful rows on partial failure. Test held hero artwork and slow shelves with warm and cold caches. |
| Beta | The committed artwork query calls `warmArtwork`, which calls `fetchQuery` for its own pending key. The worktree already replaces the query function with the direct loader. [Artwork observer](../apps/nitro-flux/src/components/ArtworkImage.tsx#L38) · [Artwork loader](../apps/nitro-flux/src/remote-image.ts#L106) | Verify the existing fix in a release build and cover simultaneous image mount and warm-up, plus missing URLs, slow fetches, and retry. Avoid reintroducing nested calls for the same query key. |
| Beta | `readJson` checks syntax only. Initializers dereference saved preferences and call array/object operations on saved watchlist, titles, progress, and roots. A malformed but parseable record can stop the root before navigation renders. [Storage](../apps/nitro-flux/src/storage.ts#L28) · [Preference normalization](../apps/nitro-flux/src/state.tsx#L255) · [Provider initialization](../apps/nitro-flux/src/state.tsx#L426) | Validate expected shapes and required fields, isolate one bad record from the rest of startup, and provide a recoverable root fallback. Check supported legacy shapes and invalid values while preserving existing saved folders, progress, and parental restrictions. |

### P1 · Bound startup work, memory, and native lifetimes

| App | Finding and evidence | Proposed fix and regression check |
| --- | --- | --- |
| Beta | Hermes runs on Android's main Looper in the installed Nitro runtime 0.3.0. Native startup copies and evaluates the bundle before making the app window visible. Flux hydrates and registers persisted queries at module import, then reads numerous saved blobs and builds the full scanned catalog during root render. The 80-entry query persistence cap limits items but imposes no byte budget. [Native launch](../apps/nitro-flux/.nitro/native/nitro-ui-runtime/android/src/main/java/com/margelo/nitroui/runtime/NitroActivity.kt#L59) · [Hermes](../apps/nitro-flux/.nitro/native/nitro-ui-runtime/android/src/main/java/com/margelo/nitroui/runtime/JSRuntime.kt#L13) · [Query restore and persistence](../apps/nitro-flux/src/query.ts#L59) · [Catalog build](../apps/nitro-flux/src/state.tsx#L695) | Restore minimal route and policy state before first paint, then batch larger catalog work. Bound disposable cache input and defer or consolidate whole-cache writes. Trace native bundle copy and evaluation separately before proposing runtime changes. Verify startup with an upgraded install, large cache, and large catalog. |
| Mobile | Initial library restore reads and parses all rows and computes their signatures together. Startup also kicks off a scan. Android folder walking still does synchronous directory/stat calls on JS, and full-root reconcile can block JS between yields. [SQLite restore](../apps/mobile/src/core/library/library-database.ts#L85) · [Launch scan](../apps/mobile/src/core/mobile-provider.tsx#L71) · [SAF walk](../apps/mobile/src/core/library/local-files.ts#L42) · [Reconcile](../packages/local-library/src/library.ts#L458) | Page and yield through restore and reconcile, move blocking document-provider calls to native background work, and schedule one eligible scan after the usable shell. Test a slow SAF provider, large roots, background/foreground, and revoked permission. |
| Beta | Online titles and their cached seasons stay reachable in a process-wide registry after queries expire. Artwork has count and byte limits, but retained loader promises, active views, and native decode memory can sit outside that accounting. An evicted request can also finish after removal. LAN JSON is read as a whole string in the native bridge. [Title registry](../apps/nitro-flux/src/data/catalog.ts#L61) · [Season data](../apps/nitro-flux/src/online.ts#L574) · [Artwork accounting](../apps/nitro-flux/src/remote-image.ts#L48) · [Native reads](../apps/nitro-flux/Modules/FluxLibrary/android/src/main/java/com/margelo/nitro/app/fluxlibrary/FluxLan.kt#L145) | Bound disposable titles and artwork with explicit ownership, pin saved/currently used entries, limit active artwork requests, and profile large LAN payloads before changing their fetch strategy. Check that navigation cycles stop growing retained JS arrays and native artwork memory, and that saved titles still resolve offline. |
| Mobile | Pending artwork and detail prefetch queues can grow without bound even though worker counts and dedup sets are capped. Season requests bypass the detail worker budget. Local and LAN prefetch can outlive the initiating screen. Home accumulates hero details, and LAN retains title cards and series episode arrays beyond the main detail cache. [Remote prefetch](../apps/mobile/src/features/remote/lib/prefetch.ts#L11) · [Local and LAN prefetch](../apps/mobile/src/core/library/title-prefetch.ts#L34) · [Hero enrichment](../apps/mobile/src/features/remote/lib/use-remote-home.ts#L188) · [LAN caches](../apps/mobile/src/core/server/server-catalog.ts#L52) | Cap queued jobs by visible or next-needed cards, include follow-up requests in the same budget, and cancel obsolete jobs without cancelling a shared visible subscriber. Align index lifetimes with their cache owners. Test fast scrolling, repeated searches, and many series visits with stale jobs and retained-object counts tracked. |
| Mobile | The native video bridge explicitly runs Android content-provider file queries and opens on the main thread for picked video, external playback, and Cast setup. Local preview also lists, stats, and sorts the cache directory synchronously after each new thumbnail. [Media module](../apps/mobile/modules/flux-media/android/src/main/java/expo/modules/fluxmedia/FluxMediaModule.kt#L115) · [URI resolution](../apps/mobile/modules/flux-media/android/src/main/java/expo/modules/fluxmedia/FluxMediaModule.kt#L220) · [Cast setup](../apps/mobile/modules/flux-media/android/src/main/java/expo/modules/fluxmedia/FluxMediaModule.kt#L255) · [Preview cache](../apps/mobile/src/features/player/components/local-thumbnail.tsx#L19) | Dispatch provider I/O to a worker and keep UI/Cast operations on main. Schedule bounded preview-cache maintenance away from scrubbing. Trace a slow provider and a populated thumbnail cache. |
| Mobile | Download service destruction releases locks but does not invalidate the active worker or cancel its network calls. Pause and cancel do both. A worker can keep the service reachable and write after teardown. [Service teardown](../apps/mobile/modules/flux-downloads/android/src/main/java/expo/modules/fluxdownloads/DownloadService.kt#L172) · [Existing cancellation](../apps/mobile/modules/flux-downloads/android/src/main/java/expo/modules/fluxdownloads/DownloadService.kt#L710) | Cancel calls and invalidate that run during teardown, preserving resumable state and the intentional background download on app-task removal. Test stopping and restarting a slow transfer with no duplicate writer. |
| Both | Beta's native player reports progress and end, while the UI waits for positive duration and gets no native player error for a failed source. Only direct LAN playback has a timed fallback. In both online players, loading the wrapper can leave a silent iframe with no route to recovery. Mobile can also leave the WebView mounted behind its background cover. [Beta native events](../apps/nitro-flux/Modules/FluxVideo/android/src/main/java/com/margelo/nitro/app/fluxvideo/HybridFluxVideo.kt#L42) · [Beta readiness and fallback](../apps/nitro-flux/src/screens/PlayerScreen.tsx#L479) · [Beta online player](../apps/nitro-flux/src/screens/RemotePlayerScreen.tsx#L45) · [Mobile online player](../apps/mobile/src/features/remote/remote-player-screen.tsx#L206) | Surface terminal native errors, distinguish media readiness from duration, and add a cancellable opening deadline for silent sources or embeds with Retry and Back. Apply background policy to the actual embed. Existing normal player disposal is present. Test revoked URI, unsupported media, failed transcode, silent embed, rotation, and repeated early exits. |

### P2 · Reduce animation work while keeping the same motion

| App | Finding and evidence | Proposed fix and regression check |
| --- | --- | --- |
| Beta | Home can mount 20 independent shimmer blocks. Each can measure and start its own Android animator and can remain subscribed in a previously visited hidden tab. Android's renderer uses `ValueAnimator` on the main Looper. Cleanup on unmount exists. [Home skeleton](../apps/nitro-flux/src/components/Skeleton.tsx#L10) · [Shimmer scheduler](../apps/nitro-flux/src/components/Shimmer.tsx#L36) · [Mounted tabs](../apps/nitro-flux/src/screens/TabsScreen.tsx#L184) · [Android animator](../apps/nitro-flux/.nitro/native/nitro-ui-renderer/android/src/main/java/com/margelo/nitro/renderer/HybridAnimator.kt#L64) | Pause offscreen and background animations and reuse measured geometry. If traces show synchronized animator cost, consolidate visible animation work while preserving the 15° gradient, 17 stops, 900 ms sweep, and 500 ms gap. Compare visuals and frame timelines under slow artwork and rapid tab switches. |
| Beta | Scrubbing reads track geometry twice per move, sends fresh preview state to the whole player, changes preview layout, and resets an auto-hide timer. Brightness dragging also updates player-wide state and HUD height. [Scrub handler](../apps/nitro-flux/src/components/PlayerTimeline.tsx#L198) · [Auto-hide](../apps/nitro-flux/src/screens/PlayerScreen.tsx#L402) · [HUD and preview](../apps/nitro-flux/src/components/PlayerOverlays.tsx#L150) | Cache track geometry per layout, use native translation/scale for continuous movement, update text on displayed time changes, and key timers to gesture lifecycle. Keep gestures, timing, haptics, and cancellation behavior. Measure repeated scrub and brightness drags during playback. |
| Mobile | Hero progress animates layout width each frame during the five-second countdown. Home also sends scroll events to JS at 16 ms intervals to track an 8 dp threshold. [Indicator](../apps/mobile/src/features/home/components/hero-carousel.tsx#L28) · [Home scrolling](../apps/mobile/src/features/home/home-screen.tsx#L312) | Use a left-anchored transform with the same pill, linear fill, and five-second cadence. Move the threshold check off JS only if the fling trace shows material cost. Compare hero motion and reduced-motion behavior. |

## Verification during the audit

- From the repository root, `bun test apps/mobile/tests/connectivity.test.ts apps/mobile/tests/progress-debounce.test.ts apps/mobile/tests/server-merge-routing.test.ts apps/mobile/tests/server-transport.test.ts apps/mobile/tests/server-catalog-unit.test.ts apps/mobile/tests/serialize-records.test.ts` passed **36 tests across 6 files**.
- Read-only Bun fixtures ran the current Home functions with held promises. Beta waited for artwork after metadata had resolved and produced no intermediate data. Mobile waited for LAN after device results had resolved. Beta preference normalization threw on JSON `null`. Additional Mobile fixtures reproduced the pending initial connectivity read, LAN cancellation failing to interrupt an active request, and three full-history persists for three progress acknowledgements.
- A focused fixture using the installed TanStack Query core reproduced the committed Beta same-key artwork query staying pending without calling the underlying loader. The direct loader call pattern present in the worktree resolved. This checked the query pattern independently of the Android renderer.
- InstaBox `android` was running. `adb devices -l` showed `emulator-5554 offline`. `adb reconnect offline` and the loopback ADB transport also failed to establish a usable connection. No APK was installed and no app data was changed. Native startup, crash/ANR logs, frame timing, and memory measurements remain unverified.

## Acceptance after approval

1. Verify the target APK build identity and record a release baseline before edits. Exercise cold and warm launch, fresh and upgraded data, offline or captive networks, reachable and unreachable LAN, large libraries and caches, and optional sync with pending work. Use an ARM64 phone alongside the InstaBox smoke device where available.
2. Confirm navigation and existing local content become usable without optional network work. A missing source or bad saved record should lead to a visible, actionable recovery state. Verify saved folders, history, family filtering, and mandatory updates through restart.
3. Measure startup to the first drawn frame and to usable content, then compare repeated runs under the same conditions. Use Perfetto to distinguish Android main-thread work from JS work and logcat/application exit info to distinguish a stall, crash, and low-memory kill. Record frame timing across Home scroll, tab switches, details, and player gestures. [Android startup measurement](https://developer.android.com/topic/performance/issues/launch-time)
4. Repeat search, poster browsing, playback open/close, foreground/background, and download start/stop. Check retained object counts and native resources as well as PSS at matched idle checkpoints after warm-up. Expect a plateau across repeated cycles and investigate any sustained growth with a heap or allocation trace. [Android memory diagnostics](https://developer.android.com/tools/dumpsys)
5. Run focused regressions for affected paths and the Android release smoke checks in InstaBox. Compare current animations in screen recordings and verify interaction, timing, and reduced-motion behavior on device.

## Android phone cutover

The phone APK comes from NitroUI in `apps/mobile`. See the [transition
notes](../apps/mobile/README.md#android-transition) for package identity,
retained data, and signing.

The Android runtime now caches its packaged bytecode in Android's code cache,
which the OS invalidates on upgrades. The first launch populates the cache
atomically. Subsequent process starts evaluate the existing file without
recopying the APK asset on the main thread. The connected-server startup
request waits until the initial render is scheduled. Connectivity and Pebbly
polling skip background work while the Activity is stopped. The existing
startup error boundary now logs the error and component stack for logcat.

### Cutover verification

- `bun run build:mobile` built the release APK on InstaBox `build` from
  `bc56f7f` plus the current Android changes. Android 16/API 36 identified it
  as ARM64, `com.example.fluxnitro`, with the launcher name Flux.
- `adb install -r` upgraded the existing local Beta APK from version code 1
  to validation build 2. Home opened without repeating onboarding. Three
  Home-to-app resumes retained the process, and Home reopened after an
  ADB-requested background kill. A clean offline launch showed onboarding,
  and configured offline Home showed the connectivity message and tabs.
  The Android crash buffer stayed empty through the checks.
- Three configured cold starts reported 494–559 ms of Android `TotalTime`.
  Three same-process resumes reported 139–146 ms of `WaitTime`. The older
  local Beta recorded 524–676 ms and 91–141 ms respectively. These small
  samples did not establish a speedup. They measure Android launch and
  resume, with content visibility checked separately by screenshot.
- Nitro types and bundle, script types, architecture, workflow lint, nine
  release and delivery tests, and 232 Expo and shared-library tests passed.
  Physical-device profiling, sustained memory, and large libraries were
  outside this emulator smoke test.

## Android release signing and feature verification

The stable package is now `app.flux.android`. The earlier Beta in-place
upgrade check applies to the old debug-signed package only. The stable
package installed alongside Beta on the Android 16 ARM64 emulator.

- InstaBox built the explicit test package and the stable package using a
  disposable signing key. APK verification matched the stable package and
  the disposable key's certificate. Builds without credentials or with the
  checked-in Beta certificate were rejected. The production secrets and
  certificate variable are absent from GitHub as of this check.
- A real local Flux Server provided a synthetic MP4. The app paired, queued
  the file, survived a Home-to-app interruption, and produced a byte-for-byte
  matching download. The video played with airplane mode on and the server
  ADB reverse removed. Removing the download deleted the device file.
- The Cast receiver picker opened from offline playback after Wi-Fi was
  restored. The online episode menu opened the Movy sign-in dialog. There
  was no physical Cast receiver or Movy test account for a live transfer.
## Follow-up for the current NitroUI app

Home already publishes online shelves as they arrive, retains usable local
content while remote sources load, and loads hero details separately. Home and
its shelf screen now share a single refresh through TanStack Query. Successful
empty results clear old shelves, while failed or malformed responses retain
cached items. Online search forwards cancellation to the request. Home builds
one library ID index for Continue Watching.

| Priority | Finding | Next change and proof |
| --- | --- | --- |
| 1 | Online playback shows Retry after a silent embed but leaves the WebView mounted on timeout. [Remote player](../apps/mobile/src/screens/RemotePlayerScreen.tsx#L54) | End the timed-out attempt and detach the WebView, then create a fresh one on Retry. Test silent embeds, late events, playback progress flush, Retry, and Back. |
| 2 | Every tab-dock animation frame calls `setWeights` and changes `flexGrow` and label padding. Android runs this animation through React and Yoga on each frame. [Tab dock](../apps/mobile/src/screens/TabsScreen.tsx#L87) | Resolve tab layout once per selection and animate the pill and label with native translation, scale, and opacity. Preserve the 230 ms cubic ease-out, tab hit targets, and interruption from the current visual position. Trace rapid tab changes while Home is loading and compare React commits and missed frames. |
| 3 | Each visible shimmer block has its own gradient layer and animator. The stack and tab already gate hidden screens, while app background and reduced-motion settings still need explicit handling. [Shimmer](../apps/mobile/src/components/Shimmer.tsx#L34) | Keep stable placeholder geometry and stop sweeps when the app backgrounds or the system requests reduced motion. Preserve the 900 ms sweep and 500 ms gap for foreground motion. Measure a loading Home frame trace before combining gradients across blocks. |
| 4 | The persisted query cache is capped, but a write scans and serializes the query set on the app thread. Artwork tracks encoded bytes, with active views able to retain decoded bitmaps beyond that budget. [Query persistence](../apps/mobile/src/query.ts#L106) · [Artwork cache](../apps/mobile/src/remote-image.ts#L54) | Measure serialization time and decoded image memory under sustained scrolling. If writes affect frame time, skip unchanged entries and batch writes after interaction. Test reopening offline, repeated browse cycles, and retained PSS after leaving artwork-heavy screens. |
| 5 | Retained tabs subscribe to a single app context. Progress and sync updates can therefore wake screens that do not use the changed field. [App state](../apps/mobile/src/state.tsx#L1465) · [Mounted tabs](../apps/mobile/src/screens/TabsScreen.tsx#L284) | Profile during playback and sync. Start by isolating progress subscriptions if they dominate commits. Keep the existing native lists and tab scroll state, and verify Continue Watching still updates after playback. |

### Implemented follow-up

- The remote player releases the current WebView on timeout or load error.
  Retry creates a fresh attempt. Each attempt ignores late events and flushes
  its latest progress on close.
- The tab dock calculates its layout once per selection and moves its pill and
  label with native translation, scale, and opacity. Rapid switches start from
  the pill’s displayed position.
- Shimmer retains its foreground sweep. App visibility and the system motion
  setting pause the scheduler and its native animators.
- Query persistence reuses unchanged serialization. The artwork cache checks
  its encoded-byte budget when a fetch settles, and reused loaders route
  requests back through the tracked entry. Decoded-image reuse stays enabled.
- Playback progress has its own subscription. Regular progress ticks leave
  settings and navigation context consumers alone, and saved title metadata
  is rebuilt only when the online progress IDs or other catalog inputs change.

### Android verification

The test-signed ARM64 release APK passed first-run setup, rapid tab switches,
Search and Settings, same-process warm resume, and a cold restart on Android
16. An instrumented APK with a silent first embed and a scripted retry
confirmed WebView destruction after 20 seconds, creation of a new WebView on
Retry, and persistence of the final progress event on Back. Screenshots of a
delayed catalog confirmed animated shimmer with system animations enabled and
static placeholders with animations disabled. The app resumed in the same
process after backgrounding.

The InstaBox Bun benchmark measured 30 cache flushes with 80 cached queries
and one changed entry per flush. Median time fell from 0.36 ms to 0.10 ms.
This measures serialization and payload assembly with storage mocked.

The matched emulator exercise measured 61 ms before and 57 ms after at the
95th percentile, and 38 ms before and 42 ms after at the median. App PSS after
the artwork workload was 131 MiB before and 134 MiB after. These emulator runs
do not establish a device-wide frame pacing or memory improvement.

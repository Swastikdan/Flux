# Flux Beta performance and motion plan

**Outcome** — Show usable Home content sooner, keep large catalogs smooth, make seeking precise, and give transitions consistent feedback on Android and iOS.

**Scope** — The shipping NitroUI app in `apps/nitro-flux`. Keep the existing renderer, navigation stack, and playback engines. Start with the current NitroUI 0.3.0 APIs and the app's existing patterns.

**Audit baseline** — Commit `a456c7f`. Typecheck passed and the installed Android `1.0-beta` opened to Home on the emulator. Physical-device performance remains unmeasured. The working tree already contains hero, artwork fade, and skeleton changes. Review those changes before implementing the artwork and motion steps below.

## Execution order

| Order | Work | Primary measure |
| --- | --- | --- |
| 0 | Capture a release-build baseline | Median interaction latency and p95 frame overrun |
| 1 | Publish usable Home data early | Cold launch to first actionable Home content |
| 2 | Recycle large catalog screens | Frame overrun, blank cells, and memory during a fast fling |
| 3 | Implement continuous timeline seeking | Drag responsiveness and seek accuracy |
| 4 | Right-size artwork and prefetch | Title artwork latency, request bytes, and memory after repeated browsing |
| 5 | Shorten play to first frame | Tap to first frame by playback source |
| 6 | Refine sheets, tabs, hero, and Back | Rapid reversal, reduced motion, and scroll restoration |

## 0. Record the baseline

- From the repository root, run `bun run --cwd apps/nitro-flux typecheck`. For a standalone Android release APK, use `bun run --cwd apps/nitro-flux build:android`.
- On a mid-range Android phone, record matched runs of cold launch to actionable Home, a fast fling through a large Browse grid, a long drag across the player timeline, and Play to the first visible frame. Use the same app data, artwork cache condition, network, device, and refresh rate for comparisons.
- Capture median latency and p95 frame overrun. Track first actionable Home content separately from Android's activity launch time. Run warm-cache and cold-cache journeys separately. Repeat the navigation, player, and reduced-motion checks on an iPhone before shipping.
- Save the device model, OS, build commit, fixture, and trace alongside the measurements. An emulator run is suitable for smoke checks.

[Android performance metrics](https://developer.android.com/topic/performance/views/benchmarking/macrobenchmark-metrics-views)

## 1. Publish usable Home data early

**Files** — [Online catalog](src/online.ts), [Home](src/screens/HomeScreen.tsx), [Search](src/screens/SearchScreen.tsx), [app state](src/state.tsx).

1. Reuse a single Trending request for Home and the Search landing screen. Keep request deduplication and publish cached Trending immediately. Publish fresh Trending and featured titles when that request resolves, then merge the remaining Home shelves as their data arrives. Keep cached shelves on partial failures.
2. Publish paired-server Home when its response is usable. Merge the full catalog and watchlist independently. Guard each update by the active session and preserve unauthorized-session handling, source filters, and family visibility.
3. Skip writes for unchanged hydrated state. Preserve persistence for actual edits and migrations. Profile startup with a large local library before moving any hydration off the first-render path.

**Proof** — Stall one nonessential TMDB shelf and the server watchlist endpoint in controlled runs. Home becomes actionable while those requests are pending. Check cold cache, warm cache, partial failure, offline launch, and switching servers while requests are in flight.

## 2. Recycle large catalog screens

**Files** — [Browse](src/screens/BrowseScreen.tsx), [catalog shelves](src/components/CatalogRow.tsx), [online lists](src/screens/OnlineListScreen.tsx), [Search](src/screens/SearchScreen.tsx), [Title](src/screens/TitleScreen.tsx).

1. Convert Browse first. Use a bounded vertical NitroUI `List` with a persistent data source and one cell per grid row. Preserve the current columns, gaps, safe areas, and card actions.
2. Use stable record identities. Keep callbacks working after cell reuse and update a bound row when any rendered field changes, including artwork URL, title name, progress, or episode label. Publish batch changes as one data-source update.
3. Verify Browse before applying the pattern to OnlineList and Search. Use typed cells for Search headers, titles, and episodes. Virtualize long episode sections with a single vertical scroll owner so they can recycle while the title header scrolls naturally.

**Proof** — Fling through a large library, open a recycled card, return to the same scroll position, then update one visible title. Check that artwork, labels, action targets, and progress stay attached to the correct record. Compare frame overrun and memory to the baseline.

[NitroUI List](https://nitro-ui.com/docs/components/list)

## 3. Implement continuous timeline seeking

**Files** — [Player screen](src/screens/PlayerScreen.tsx), [FluxVideo module](Modules/FluxVideo/src/FluxVideo.nitro.ts) if a native change is needed.

1. Replace the 20 tap zones with one measured tap-and-pan control. Track a clamped preview position and update the fill and thumb with native scale and translation during drag. Keep per-move updates out of screen-level React state. Update time labels when their displayed values change.
2. Commit a single seek on release. On gesture cancellation, restore the current playback position. Give screen-reader users the current position and increment and decrement actions that use the configured seek step.
3. Scope playback progress updates to the timeline and labels that display them. Preserve resume, progress saving, episode switching, direct play, and server-transcode seeking. Check whether track queries can be triggered by change events before replacing the existing polling.

**Proof** — Tap accurately on a two-hour title, drag slowly and quickly, cancel a drag, seek near both bounds, and seek with TalkBack or VoiceOver. Repeat with local playback and both server playback paths.

[NitroUI gestures](https://nitro-ui.com/docs/gestures)

## 4. Right-size artwork and prefetch

**Files** — [Artwork cache](src/remote-image.ts), [image component](src/components/ArtworkImage.tsx), [poster](src/components/Poster.tsx), [Home](src/screens/HomeScreen.tsx), [Title](src/screens/TitleScreen.tsx).

1. Reuse the same artwork URL calculation for prefetch and display. Choose source sizes for poster, logo, and hero roles while honoring the poster-size setting and preserving authenticated server headers.
2. Use URL-aware recycling keys and view-sized native decoding where supported by the current image path. Check the in-progress fade implementation for eager decoding and stale responses before changing it. Bound speculative work and use retained bytes to limit the image cache.
3. Extract ambient color from a small image after the main artwork can appear. Cache the result and ignore completions for a superseded title.

**Proof** — On a cold cache, open a prewarmed title and verify reuse of the exact request. Fling through posters and confirm there is no stale artwork or visible drop in image quality. Compare downloaded bytes, time to visible art, and memory after opening and closing several titles.

[NitroUI Image](https://nitro-ui.com/docs/components/image)

## 5. Shorten play to first frame

**Files** — [Orientation hook](src/player-layout.ts), [native player](src/screens/PlayerScreen.tsx), [online player](src/screens/RemotePlayerScreen.tsx).

1. Replace per-frame orientation polling with the NitroUI view-controller size notification and keep a bounded timeout for refused or delayed rotation. Unsubscribe on exit and ignore obsolete callbacks.
2. Overlap source preparation with rotation where the native surface permits it. Load each source once. Keep loading feedback until the first visible frame or the existing error path, with the correct resume position and track defaults.

**Proof** — Measure Play to first frame for local, direct server, transcoded server, and online WebView sources separately. Check rapid Back, a rotation that fails or is delayed, and reopening the same title.

## 6. Refine transitions

**Files** — [Bottom sheet](src/components/BottomSheet.tsx), [tabs](src/screens/TabsScreen.tsx), [press feedback](src/components/Pressable.tsx), [hero](src/components/HeroCarousel.tsx), [player drawer](src/screens/PlayerScreen.tsx), [stack](src/App.tsx).

1. Make sheets and tabs interruptible. Retain native animator handles, cancel superseded transitions, and continue from the current visual state on reversal. Position the sheet after measurement. Use native completion when available, or a guarded fallback tied to the current transition. Keep tab scroll positions and suspend work for hidden pages.
2. Apply system reduced motion to tabs, sheets, drawer translation, press scaling, and hero autoplay. Preserve immediate selection feedback. Verify keyboard and screen-reader focus when a sheet opens or dismisses.
3. Compare the in-progress hero transition with a **180 ms ease-out opacity crossfade**. Keep the old artwork visible until the new artwork is ready. Pause autoplay off Home and while the app is backgrounded.
4. Give the player drawer a right-edge translation and independent scrim fade. Start with a **220 ms ease-out** panel motion and **160 ms** scrim fade, with an opacity-only or immediate reduced-motion path.
5. Verify predictive Back cancellation and scroll restoration with the current Android stack. Once those pass, prototype one Browse-to-Title shared poster. Fall back to the regular push when the source cell is unavailable or recycled.

**Proof** — Rapidly switch tabs, reverse a sheet mid-exit, switch the hero several times before artwork loads, and open and dismiss the player drawer while video plays. Repeat with system motion reduced. On Android, cancel and commit predictive Back from both edges and confirm the Browse grid returns to its previous position.

[NitroUI animations](https://nitro-ui.com/docs/animations) · [Predictive Back](https://nitro-ui.com/docs/navigation/android-predictive-back) · [Shared elements](https://nitro-ui.com/docs/navigation/shared-element-transitions)

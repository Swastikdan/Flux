# Flux Mobile — Gestures & Mobile-Native Audit

Read-only audit of `apps/mobile` (NitroUI native Android/iOS app, `nitro-ui-renderer` 0.6.1) covering gesture physics/handling (`$gestures`) and platform-level native polish (`$mobile-native`).

> **Scope note:** `apps/mobile` is a native app, not a web app. Web-only `$mobile-native` rules (`:hover`, `-webkit-tap-highlight-color`, `100dvh`/`100svh`, CSS `touch-action`, `user-select`, `viewport-fit=cover`, `<meta name="theme-color">`) do not apply directly and are evaluated through their native equivalents below.

---

## Summary of Priority Tiers

| Tier | Focus | Scope |
| --- | --- | --- |
| **P0** | Direct bugs causing wrong actions, dropped feedback, or stuck state | App JS only (quick wins) |
| **P1** | Track/release physics, reduced motion, hit targets, safe areas | App JS + Android `MainActivity`/`FluxVideo` |
| **P2** | Missing gestures & polish upgrades | App JS |
| **P3** | Framework/patch-level fixes (velocity springs, multi-touch pan, tap coords, `TextInput` flags) | `apps/mobile/patches/nitro-ui-renderer@0.6.1.patch` / upstream |

---

## P0 — Concrete Bugs (Fix First)

### 1. `BottomSheet`: Flick-back still dismisses or expands
- **Where:** [apps/mobile/src/components/BottomSheet.tsx:167-185](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/BottomSheet.tsx#L167-L185)
- **What's wrong:** Dismissal and expand check `y > 72 || velocity.y > 620` (and `y < -52 || velocity.y < -520`, `y > 92 || velocity.y > 760`) without checking direction agreement. Pulling past the distance threshold and flicking back upward to cancel still closes the sheet.
- **How to fix:** Require a flick back toward rest to cancel, even past the distance threshold, and only let velocity trigger dismissal when moving in the dismissal direction:

```ts
const FLICK_CANCEL_V = 200

// Non-scrollable sheet:
const flickedBack = velocity.y < -FLICK_CANCEL_V
if (!flickedBack && (y > 72 || velocity.y > 620)) closeSheet()
else springBack()

// Scrollable sheet (collapsed):
const flickedUp = velocity.y < -FLICK_CANCEL_V
const flickedDown = velocity.y > FLICK_CANCEL_V
if (!flickedDown && (y < -52 || velocity.y < -520)) expandSheet()
else if (!flickedUp && (y > 92 || velocity.y > 760)) closeSheet()
else springBack()

// Scrollable sheet (expanded):
if (velocity.y >= -FLICK_CANCEL_V && (y > 84 || velocity.y > 650)) setExpanded(null)
else springBack()
```

### 2. `HeroCarousel`: Vertical scroll suppresses hero taps & `Failed` state freezes rotation
- **Where:** [apps/mobile/src/components/HeroCarousel.tsx:358-383](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/HeroCarousel.tsx#L358-L383)
- **What's wrong:**
  1. Line 360 sets `swipeEndedAt.current = Date.now()` inside `gestureRecognizerShouldBegin` **before** checking whether the pan is accepted. Any vertical scroll starting on the hero suppresses taps for `320ms`.
  2. `onPan` only clears `interacting` on `Ended` and `Cancelled`, ignoring `GestureRecognizerState.Failed` — leaving auto-advance stuck.
  3. Threshold check `Math.abs(x) < 48 && Math.abs(velocity.x) < 480` ignores opposite flick-back direction.
- **How to fix:**
  1. Remove `swipeEndedAt.current = Date.now()` from `gestureRecognizerShouldBegin` (only update it in `onPan` on `Ended` when a swipe actually resolves).
  2. Treat `GestureRecognizerState.Failed` the same as `Cancelled`:
     ```ts
     if (
       state !== GestureRecognizerState.Ended &&
       state !== GestureRecognizerState.Cancelled &&
       state !== GestureRecognizerState.Failed
     ) return
     setInteracting(false)
     if (state !== GestureRecognizerState.Ended) return
     ```
  3. Reject flick-back before switching slide:
     ```ts
     if (x !== 0 && velocity.x !== 0 && Math.sign(x) !== Math.sign(velocity.x) && Math.abs(velocity.x) > 200) return
     ```

### 3. `Pressable`: `Failed` gesture state leaves long-press timer & pressed style stuck
- **Where:** [apps/mobile/src/components/Pressable.tsx:121-126](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/Pressable.tsx#L121-L126)
- **What's wrong:** The handler exits early unless `state` is `Ended` or `Cancelled`. When a gesture transitions to `GestureRecognizerState.Failed`, the `520ms` long-press timer is never cleared and the scale/opacity animation is never restored.
- **How to fix:** Include `GestureRecognizerState.Failed` in the cleanup branch:
  ```ts
  if (
    state !== GestureRecognizerState.Ended &&
    state !== GestureRecognizerState.Cancelled &&
    state !== GestureRecognizerState.Failed
  ) return
  ```

### 4. `PlayerTimeline`: Cancelled scrub fires a spurious seek
- **Where:** [apps/mobile/src/components/PlayerTimeline.tsx:297-305](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/PlayerTimeline.tsx#L297-L305)
- **What's wrong:** On `Cancelled`/`Failed` (e.g., when a second finger lands for pinch-to-zoom and `MainActivity` sends `ACTION_CANCEL`), `onPan` calls `onSeekRef.current(startFractionRef.current * total)` even though scrubbing never seeked during `Changed`. That can trigger an unnecessary seek/rebuffer glitch.
- **How to fix:** Only restore the visuals on cancel; drop the `onSeekRef.current(...)` call:
  ```ts
  if (state === GestureRecognizerState.Cancelled || state === GestureRecognizerState.Failed) {
    if (!scrubbingRef.current) return
    scrubbingRef.current = false
    cancelEligibleRef.current = false
    lastPanAtRef.current = Date.now()
    setEmphasis(false)
    onScrubStateRef.current?.(null)
    applyVisuals(total > 0 ? positionRef.current / total : 0, total)
  }
  ```
  Apply the same cleanup to the `if (cancelled)` branch on `Ended` (lines 288-293) if the video position hasn't been touched during scrub.

### 5. `PlayerOverlays` (`SubtitleEditor`): React re-render on every drag frame
- **Where:** [apps/mobile/src/components/PlayerOverlays.tsx:555-618](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/PlayerOverlays.tsx#L555-L618)
- **What's wrong:** `pan.onPan` calls `setPreview(value)` on every `GestureRecognizerState.Changed` event, re-rendering the editor overlay continuously during drag.
- **How to fix:**
  1. Attach a `ref` (`subtitleBoxRef`) to the positioned subtitle container and a `currentPctRef`.
  2. During `Changed`, compute `deltaY = recognizer.translation(view).y`, clamp to `[0, 90]`, and write `subtitleBoxRef.current?.setTranslation(0, offsetY, 0)` directly (no `setState`).
  3. Commit `setPreview(value)` and `commit.current(value)` only on `Ended` (and reset `setTranslation(0, 0, 0)` in `useLayoutEffect` / on `Cancelled` / `Failed`).

### 6. `PlayerScreen`: Side gesture recognizers recreated when `ended` flips
- **Where:** [apps/mobile/src/screens/PlayerScreen.tsx:1541-1584](file:///Users/swastik/GitHub/Flux/apps/mobile/src/screens/PlayerScreen.tsx#L1541-L1584)
- **What's wrong:** `makeSideGestures` depends on `[ended]`, so when playback reaches the end (or restarts), both `leftGestures` and `rightGestures` are disposed and recreated mid-interaction.
- **How to fix:** Keep `endedRef.current = ended` and read `endedRef.current` inside `longPress.onLongPress`, changing `makeSideGestures` deps to `[]`.

### 7. `SwipeTabs`: `resolveTabSwipeTarget` ignores flick-back direction
- **Where:** [apps/mobile/src/components/SwipeTabs.tsx:79-86](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/SwipeTabs.tsx#L79-L86)
- **What's wrong:** Swiping past `34px` and flicking back still switches tabs because `direction` only uses `x !== 0 ? x : velocity.x` without checking if velocity opposes translation.
- **How to fix:**
  ```ts
  if (x !== 0 && velocity.x !== 0 && Math.sign(x) !== Math.sign(velocity.x) && Math.abs(velocity.x) > 200) {
    return undefined
  }
  ```

---

## P1 — Physics, Reduced Motion, Hit Targets & Safe Areas

### 8. `BottomSheet`: Drag zone, scrim sync, expand jump, offscreen exit, interruptibility
- **Where:** [apps/mobile/src/components/BottomSheet.tsx](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/BottomSheet.tsx)
- **What's wrong:**
  1. `dragGesture` is only attached to the `22px`/`28px` handle strip (lines 393, 412), below the 44–48dp target minimum. You cannot drag from the title header or non-scrollable content.
  2. `springBack()` (lines 103-118) runs a spring (`0.34, 0.72`) on the panel and a separate un-tracked `animate(0.18, EaseOut)` on the scrim — they drift apart and the next drag cannot cancel the scrim animation.
  3. `expandSheet()` (lines 120-132) resets `translation` to `0` and snaps into the expanded card layout.
  4. Closing only translates `14px`/`32px` with opacity fade (lines 266-306) instead of sliding offscreen, and `shouldBegin` blocks dragging when `!open` (line 136), so closing sheets cannot be caught mid-flight.
- **How to fix:**
  1. Move `gestureRecognizers={[dragGesture]}` onto the sheet header wrapper (handle + title row) and onto the body wrapper for non-scrollable sheets (or the whole sheet container, since `nitro-ui-renderer@0.6.1.patch`'s `canHitScrollableDescendant` already yields when dragging inside a scrolled `ScrollView`). Ensure the handle's tap target is at least `44–48dp` tall.
  2. Track the scrim animation inside `dragScrimAnim.current` (cancel it in `Began` and `stopAnimations()`), and use the same spring/duration family as the panel (e.g., `background.animate(0.22, AnimationCurve.EaseOut, ...)` or a single synchronized timing curve when reduced motion is active).
  3. Slide dismissed bottom-attached sheets down by their measured height (`panel.getFrame().height + insets.bottom`) instead of `SCROLL_SHEET_SLIDE = 32` (keep the opacity fade only if Android `VisibleImageView` icon clipping still occurs off-bounds — verify on device first).
  4. When closing starts, keep `dragGesture` enabled until `closeTimer` completes; if `Began` fires during close, cancel `closeTimer` and keep the sheet open (only if you expose an `onCancelClose` / keep state controlled cleanly, otherwise leave as fast non-interruptible close for `150ms`).

### 9. Reduced Motion (`MotionAllowed`) missing across most animated/gesture components
- **Where:**
  - Checked today: `Pressable.tsx`, `TabsScreen.tsx`, `SwipeTabs.tsx` (`PillTabBar` only), `Shimmer.tsx`.
  - **Missing:**
    - [BottomSheet.tsx](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/BottomSheet.tsx)
    - [PullToRefresh.tsx](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/PullToRefresh.tsx)
    - [SwipeTabs.tsx](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/SwipeTabs.tsx) (`useTabSwipe` lines 140-156, 172 and `TabContentTransition`)
    - [CenterMenuModal.tsx](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/CenterMenuModal.tsx)
    - [Toggle.tsx](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/Toggle.tsx)
    - [PlayerTimeline.tsx](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/PlayerTimeline.tsx)
    - [PlayerOverlays.tsx](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/PlayerOverlays.tsx)
    - [PlayerScreen.tsx](file:///Users/swastik/GitHub/Flux/apps/mobile/src/screens/PlayerScreen.tsx) (episode drawer)
- **How to fix:** Read `const motionAllowed = useContext(MotionAllowed)` in each component. Keep direct 1:1 finger tracking enabled (user-driven), and when `!motionAllowed` replace springs, bounces, and slides on release/open/close with instant position changes or short (`0.12s`) opacity-only fades.

### 10. `PullToRefresh`: Hard pull cap & mismatched release animation
- **Where:** [apps/mobile/src/components/PullToRefresh.tsx:335-356](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/PullToRefresh.tsx#L335-L356), [386](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/PullToRefresh.tsx#L386)
- **What's wrong:**
  1. `Math.min(MAX_PULL, y * 0.52)` hits a hard wall at `112px`.
  2. On cancel/release, `content` uses `animateSpring(0.28, 0.84)` while `pill` uses `animate(0.16, AnimationCurve.EaseOut)` — they finish out of sync.
  3. `stickyBackdrop` flips opacity abruptly (`0`/`1`) on a `300ms` timer instead of following pull progress.
- **How to fix:**
  1. Use asymptotic rubber-banding instead of a hard cap:
     ```ts
     const pull = y <= 0 ? 0 : MAX_PULL * (1 - Math.exp(-y * 0.55 / MAX_PULL))
     ```
  2. Animate `content` and `pill` back with the same curve/spring parameters (e.g., both `animateSpring(0.26, 0.86, ...)` or both `animate(0.18, EaseOut, ...)` when `!motionAllowed`).
  3. Drive `backdrop.opacity` smoothly from `Math.min(1, pull / 28)` during `Changed` rather than jumping on a timer.

### 11. `HeroCarousel`: Sub-44dp pagination & pause controls
- **Where:** [apps/mobile/src/components/HeroCarousel.tsx:800-828](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/HeroCarousel.tsx#L800-L828)
- **What's wrong:** Both the pause button and the pagination dots set `enforceMinSize={false}` with `height: 28` (`width: 28` for pause, `12–28` wide for dots).
- **How to fix:** Keep the visual dot/icon small, expand the transparent touch area to `height: 44` (and `width: 44` for pause, with negative vertical margin or adjusting `OVERLAY_HEIGHT` padding so layout doesn't bloat).

### 12. `CenterMenuModal`: Missing safe-area & keyboard insets
- **Where:** [apps/mobile/src/components/CenterMenuModal.tsx:128-146](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/CenterMenuModal.tsx#L128-L146)
- **What's wrong:** Unlike `BottomSheet.tsx`, `CenterMenuModal` never calls `useSafeAreaInsets()` or `useKeyboardInset()`, so tall menus or menus near a keyboard/cutout can sit under system UI.
- **How to fix:** Add `paddingTop: insets.top + 16` and `paddingBottom: Math.max(insets.bottom, 16) + keyboardInset + 16` on the root centering container, matching `BottomSheet.tsx:335-336`.

### 13. Pinch-to-zoom edge behavior (`MainActivity.kt` + `HybridFluxVideo.kt`)
- **Where:**
  - [apps/mobile/android/app/src/main/java/com/example/fluxnitro/MainActivity.kt:52-68](file:///Users/swastik/GitHub/Flux/apps/mobile/android/app/src/main/java/com/example/fluxnitro/MainActivity.kt#L52-L68)
  - [apps/mobile/Modules/FluxVideo/android/src/main/java/com/margelo/nitro/app/fluxvideo/HybridFluxVideo.kt:396-413](file:///Users/swastik/GitHub/Flux/apps/mobile/Modules/FluxVideo/android/src/main/java/com/margelo/nitro/app/fluxvideo/HybridFluxVideo.kt#L396-L413)
- **What's wrong:**
  1. `zoom` hard-clamps to `[0.5f, 4f]` with no snap-back when pinching below `1f` or above `4f`.
  2. `pinching` stays `true` until the next `ACTION_DOWN` even if fingers lift and another gesture starts cleanly; also `dispatchTouchEvent` intercepts globally on the Activity rather than checking whether touch started on the video area.
- **How to fix:**
  1. In `MainActivity.kt`, reset `pinching = false` on `ACTION_UP` and `ACTION_CANCEL` (as well as `ACTION_DOWN`).
  2. In `HybridFluxVideo.kt`, snap `zoom` back to `1f` (if `< 1f`) or `3f`/`4f` (if above max) with a short `ValueAnimator` (`180ms`, `DecelerateInterpolator`) when the pinch ends (add an `onScaleEnd` callback in `SimpleOnScaleGestureListener`).
  3. Optionally add a quick reset action (e.g., toast/button or fit toggle) when `zoom != 1f`.

---

## P2 — Interaction & Feel Upgrades

### 14. `HeroCarousel` & `TabSwipeArea`: Add 1:1 drag tracking
- **Where:**
  - [apps/mobile/src/components/HeroCarousel.tsx:358-383](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/HeroCarousel.tsx#L358-L383)
  - [apps/mobile/src/components/SwipeTabs.tsx:194-196](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/SwipeTabs.tsx#L194-L196), [279-306](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/SwipeTabs.tsx#L279-L306)
- **What's wrong:**
  - `HeroCarousel` shows zero movement while dragging.
  - `TabSwipeArea` shows zero movement while dragging.
  - `useTabSwipe` damps translation to `x * 0.28` clamped at `±52px` everywhere, even in the middle of a drag toward an adjacent tab.
- **How to fix:**
  - In `useTabSwipe`, track closer to `1:1` when an adjacent tab exists in the drag direction, and apply rubber-band resistance (`~0.2`) only past the first/last tab.
  - Pass an optional `contentRef` into `TabSwipeArea` (or reuse `useTabSwipe`) when you want live tracking on `TitleScreen`.
  - In `HeroCarousel`, translate `incomingArt`/`contentRef` slightly with damped resistance during `Changed` (or crossfade-scrub opacity by drag fraction) and settle cleanly on `Ended`/`Cancelled`/`Failed`.

### 15. `PlayerScreen`: Swipe-to-dismiss episode drawer
- **Where:** [apps/mobile/src/screens/PlayerScreen.tsx:1249-1335](file:///Users/swastik/GitHub/Flux/apps/mobile/src/screens/PlayerScreen.tsx#L1249-L1335), [2565-2580](file:///Users/swastik/GitHub/Flux/apps/mobile/src/screens/PlayerScreen.tsx#L2565-L2580)
- **What's wrong:** The episode drawer slides in from the right, so users naturally expect to swipe right to dismiss it — right now only scrim tap / close button work.
- **How to fix:** Attach a horizontal `PanGestureRecognizer` on `drawerPanel` (`Math.abs(x) > Math.abs(y) * 1.2 && x > 0` in `shouldBegin`). Translate `panel` by `Math.max(0, x)` and derive `scrim.opacity = Math.max(0, 1 - x / drawerWidth)` during `Changed`. On `Ended`, dismiss if not flicking left and (`x > drawerWidth * 0.35 || velocity.x > 600`); otherwise spring back to `0`.

### 16. `LabsSettings`: Smooth drag-to-reorder swaps & rubber-band bounds
- **Where:** [apps/mobile/src/screens/LabsSettings.tsx:420-452](file:///Users/swastik/GitHub/Flux/apps/mobile/src/screens/LabsSettings.tsx#L420-L452)
- **What's wrong:**
  - Dragged row hard-clamps to `[minOffset, maxOffset]` (no edge resistance).
  - Sibling rows jump immediately with `setTranslation(0, shift, 0)`.
  - On release, `resetTranslations()` snaps everything back with no settle animation.
- **How to fix:**
  1. Rubber-band outside `[minOffset, maxOffset]` with `0.2` resistance.
  2. When `targetIndex` changes, animate sibling shifts with `node.animateSpring(0.22, 0.86, () => node.setTranslation(0, shift, 0))` (cancel prior animator per row).
  3. On `Ended` when `fromIndex === targetIndex` or cancelled, spring the dragged row back to `0` before clearing `draggingKey`.

### 17. `TitleScreen` (`ArtworkViewer`): Add swipe-down-to-dismiss
- **Where:** [apps/mobile/src/screens/TitleScreen.tsx:4608-4621](file:///Users/swastik/GitHub/Flux/apps/mobile/src/screens/TitleScreen.tsx#L4608-L4621)
- **What's wrong:** Fullscreen artwork only closes via tap or back button; users expect swipe-down-to-dismiss on media viewers (and optionally pinch-to-zoom).
- **How to fix:** Add a vertical `PanGestureRecognizer` alongside `useTabSwipe` (`Math.abs(y) > Math.abs(x) * 1.2 && y > 0`). Translate `contentRef` by `y`, scale down slightly (`1 - Math.min(0.12, y / 1200)`), fade backdrop opacity by drag fraction, and close if not flicking up and (`y > 110 || velocity.y > 700`).

### 18. Navigation pop transition polish
- **Where:** [apps/mobile/patches/nitro-ui-navigation@0.6.1.patch:152-174](file:///Users/swastik/GitHub/Flux/apps/mobile/patches/nitro-ui-navigation@0.6.1.patch#L152-L174)
- **What's wrong:** `startPopTransition` runs in `125ms`, which feels slightly abrupt compared to the push slide-in, and `clearPopTransition()` snaps `translationX = 0` immediately if interrupted by another nav action.
- **How to fix:** Tune duration slightly upward (`180–220ms`) and test side-by-side with the push transition on a real 120Hz Android device.

---

## P3 — `nitro-ui-renderer` Patch / Upstream Improvements

All four items below require updating [apps/mobile/patches/nitro-ui-renderer@0.6.1.patch](file:///Users/swastik/GitHub/Flux/apps/mobile/patches/nitro-ui-renderer@0.6.1.patch) (and matching iOS Swift files if parity is needed) or contributing upstream to `nitro-ui-renderer`.

### 19. Reset & handle stale velocity and multi-touch in `HybridPanGestureRecognizer.kt`
- **Where:** [HybridPanGestureRecognizer.kt:55-110](file:///Users/swastik/GitHub/Flux/apps/mobile/node_modules/nitro-ui-renderer/android/src/main/java/com/margelo/nitro/renderer/HybridPanGestureRecognizer.kt#L55-L110)
- **What's wrong:**
  1. `ACTION_DOWN` never clears `vx`/`vy`.
  2. If a finger pauses before lifting, `ACTION_UP` doesn't check elapsed time since the last `ACTION_MOVE` — so it still reports the previous fast velocity.
  3. `ACTION_POINTER_DOWN` and `ACTION_POINTER_UP` are unhandled, so lifting a second finger can cause `dx`/`dy` jumps or delay `maximumNumberOfTouches` enforcement.
- **How to fix:**
  1. Reset `vx = 0.0; vy = 0.0; lastMoveTime = event.eventTime` in `ACTION_DOWN` and `cancel()`.
  2. Track `lastMoveTime` on `ACTION_MOVE`; in `ACTION_UP`, if `event.eventTime - lastMoveTime > 50L`, zero out `vx = 0.0; vy = 0.0` before emitting `ENDED`.
  3. Handle `ACTION_POINTER_DOWN` (cancel if `event.pointerCount > maximumNumberOfTouches`) and `ACTION_POINTER_UP` (cancel if remaining touches `< minimumNumberOfTouches` or re-anchor `startX`/`startY` from the remaining pointer).

### 20. Support initial velocity in `HybridAnimator.animateSpring`
- **Where:** [HybridAnimator.kt:85-105](file:///Users/swastik/GitHub/Flux/apps/mobile/node_modules/nitro-ui-renderer/android/src/main/java/com/margelo/nitro/renderer/HybridAnimator.kt#L85-L105)
- **What's wrong:** `startSpring()` always starts at `velocity = 0f`, so flung sheets/cards cannot inherit release velocity.
- **How to fix:** Add an optional `initialVelocity?: number` parameter to `animateSpring(duration, damping, changes, initialVelocity)` (in normalized units/sec or scaled by total travel), pass it to `next.setStartVelocity(startVelocity)` on Android and `UISpringTimingParameters(dampingRatio:initialVelocity:)` on iOS.

### 21. Expose tap coordinates on `TapGestureRecognizer`
- **Where:** [HybridTapGestureRecognizer.kt](file:///Users/swastik/GitHub/Flux/apps/mobile/node_modules/nitro-ui-renderer/android/src/main/java/com/margelo/nitro/renderer/HybridTapGestureRecognizer.kt) and [PlayerTimeline.tsx:207-220](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/PlayerTimeline.tsx#L207-L220)
- **What's wrong:** Because tap/pan events lack touch location, `PlayerTimeline` creates **48 adjacent overlay views and 48 `TapGestureRecognizer`s** for tap-to-seek, and drag scrubbing cannot start from the finger's X position on mobile.
- **How to fix:** Add `location(inParent: HybridViewSpec): Point` (matching `translation`/`velocity` in `HybridPanGestureRecognizer`) to both `HybridTapGestureRecognizer` and `HybridPanGestureRecognizer`. Then collapse `PlayerTimeline` from 48 tap views down to 1 view + 1 tap recognizer, and initialize `dragOrigin` from `location.x / width` on `Began`.

### 22. Expose native `TextInput` keyboard, autocapitalize, and secure-entry props
- **Where:**
  - [HybridTextInput.kt](file:///Users/swastik/GitHub/Flux/apps/mobile/node_modules/nitro-ui-renderer/android/src/main/java/com/margelo/nitro/renderer/HybridTextInput.kt)
  - [SearchField.tsx:40-45](file:///Users/swastik/GitHub/Flux/apps/mobile/src/components/SearchField.tsx#L40-L45)
  - [ServerConnectScreen.tsx:255-295](file:///Users/swastik/GitHub/Flux/apps/mobile/src/screens/ServerConnectScreen.tsx#L255-L295)
- **What's wrong:** `HybridTextInput.kt` only exposes `placeholder`, `setText`, `focus`, `blur`, and event listeners. As a result:
  - Server URL field can't use `url` keyboard / disable autocapitalize & autocorrect.
  - Pairing code field can't use `numeric` keyboard.
  - Username field can't disable autocapitalize & autocorrect.
  - Password field can't mask input (`secureTextEntry` / `TYPE_TEXT_VARIATION_PASSWORD`).
  - Search field can't set `returnKeyType="search"` / `IME_ACTION_SEARCH`.
- **How to fix:** Extend `HybridTextInputSpec` (Android `EditorInfo.inputType` / `imeOptions` + iOS `keyboardType` / `returnKeyType` / `autocapitalizationType` / `autocorrectionType` / `isSecureTextEntry`), then wire them into `SearchField.tsx` and `ServerConnectScreen.tsx`'s `Field` component.

---

## Already Working Well

- **Immediate press-down feedback & touch target floor:** `Pressable.tsx` responds on `Began` (`0.09s EaseOut`) and enforces `48dp` minimum touch targets by default.
- **Nested scroll disambiguation:** `canHitScrollableDescendant` in `nitro-ui-renderer@0.6.1.patch` prevents `PullToRefresh` and `TabSwipe` from hijacking inner scroll containers (native equivalent of `overscroll-behavior` / `touch-action`).
- **Edge-to-edge & theme sync:** Transparent system bars in [styles.xml:8-9](file:///Users/swastik/GitHub/Flux/apps/mobile/android/app/src/main/res/values/styles.xml#L8-L9), paired `values/colors.xml` + `values-notnight/colors.xml`, `syncSystemTheme` in [HybridFluxStorage.kt:339-349](file:///Users/swastik/GitHub/Flux/apps/mobile/Modules/FluxStorage/android/src/main/java/com/margelo/nitro/app/fluxstorage/HybridFluxStorage.kt#L339-L349), and `useSafeAreaInsets()` across `Screen.tsx`, `TopFade.tsx`, `BottomSheet.tsx`, `TabsScreen.tsx`, and `HomeScreen.tsx`.
- **Zero-rerender timeline scrub:** `PlayerTimeline.tsx` drives fill/thumb via `ViewRef.setTranslation`, updates time text only when integer seconds change, and includes a haptic cancel zone (`CANCEL_SEEK_SECONDS = 1.5`).
- **Predictive back enabled:** `android:enableOnBackInvokedCallback="true"` in [AndroidManifest.xml:21](file:///Users/swastik/GitHub/Flux/apps/mobile/android/app/src/main/AndroidManifest.xml#L21) with `OnBackPressedCallback` in `nitro-ui-navigation@0.6.1.patch`.

---

## Verification Checklist (Needs Real Hardware)

All findings above are from static source inspection. Verify on a real Android device (ideally 120Hz) and iOS device after applying fixes:

- [ ] `BottomSheet`: Pull past threshold and flick back up — confirms it cancels instead of dismissing.
- [ ] `BottomSheet`: Drag inside a scrolled `ScrollView` vs from header/handle — confirms no hijack and easy dismiss.
- [ ] `HeroCarousel`: Vertical scroll starting on hero followed immediately by a tap opens the title without being swallowed.
- [ ] `PlayerTimeline` + pinch: Start scrubbing with one finger, drop a second finger to pinch — confirms no spurious seek jump.
- [ ] `PullToRefresh` inside `SwipeTabs` & nested horizontal `CatalogRow` carousels — confirms `canHitScrollableDescendant` yields cleanly on diagonal drags.
- [ ] `MotionAllowed`: Toggle Android Animator Duration Scale to `0` (or iOS Reduce Motion on) — confirms sheets, tabs, toggles, and pull-to-refresh drop bounces/slides.

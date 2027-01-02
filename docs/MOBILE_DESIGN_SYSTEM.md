# Flux Mobile Design System

Authoritative guide for **Flux Android / NitroUI** (`apps/mobile`). Future agents and contributors must follow these tokens, icon rules, and reusable components so every screen stays cohesive.

- **Component library barrel**: `import { ... } from '@/ui'` ([index.ts](../apps/mobile/src/ui/index.ts))
- **Theme source of truth**: [theme.ts](../apps/mobile/src/theme.ts) and [colors.xml](../apps/mobile/android/app/src/main/res/values/colors.xml)
- **Interactive preview**: open [mobile-design-system.html](./audits/mobile-design-system.html) in any browser (zero external dependencies; works offline)

---

## 1. Color Palette

Flux is always dark on phones, Android TV and Mac, whatever the system setting. People choose a theme in Settings → Appearance (General on desktop).

- Themes live in `themes` in [theme.ts](../apps/mobile/src/theme.ts). Every theme is dark and keeps the neutral greys below. Only `brand`, the accent, changes.
- Use `brand` with `onBrand` for main actions, progress and controls that are on. An accent must have at least 4.5:1 contrast against both `tonal` and `onBrand`.
- Keep text and icons on artwork white.

The table shows the default Flux theme. Always read colors from `useColors()` (exported from `@/ui` / `@/theme`) instead of hardcoding hex values. Never reintroduce blue/purple-tinted greys.

| Token | Hex | Android Resource | Role |
| --- | --- | --- | --- |
| `canvas` | `#060606` | `flux_canvas` | App & screen background |
| `backdrop` | `#000000` | — | True black behind hero scrims and video |
| `surfaceLow` | `#141414` | — | Subtle sunken elements, dark overlays |
| `surface` | `#18181A` | `flux_surface` | Grouped settings cards, sheets, default circle buttons |
| `elevated` | `#232325` | — | Nested controls, active segmented tabs, card badges |
| `tonal` | `#2C2C2E` | `flux_tonal` | Pills, tonal buttons, overlay circular controls |
| `hover` | `#3A3A3D` | — | Pressed / active tonal state |
| `line` | `#3C3C3F` | `flux_line` | Hairline borders (`0.75dp`) and outlines |
| `ink` / `onTonal` / `brand` | `#FCFCFC` | `flux_ink` / `flux_accent` | Primary text, primary CTA fill, active switch fill |
| `onBrand` | `#181818` | `flux_on_accent` | Text/icon on `brand` (`#FCFCFC`) surfaces, ON switch cutout |
| `muted` / `quiet` | `#A6A6A8` | `flux_muted` | Secondary text, inactive icons, section labels |
| `danger` | `#DB3B3E` | — | Destructive actions and error notices |
| `success` | `#17C964` | — | Completed / success states |
| `amber` | `#F7B750` | — | Warning / highlight accents |

Keep `theme.ts`, `colors.xml`, and `PlayerScreen.tsx` overlay constants aligned when changing any token.

---

## 2. Typography

All text uses the **`<Text>`** component from `@/ui` backed by the **Schibsted Grotesk** files currently imported by [theme.ts](../apps/mobile/src/theme.ts):

| Weight prop | Font asset | Typical usage |
| --- | --- | --- |
| `regular` | `SchibstedGrotesk_400Regular.ttf` | Body copy, subtitles, descriptions (`12–14dp`) |
| `medium` | `SchibstedGrotesk_500Medium.ttf` | Row labels, chips, section headers (`12–15dp`) |
| `bold` | `SchibstedGrotesk_600SemiBold.ttf` | Buttons, empty-state titles, active tabs (`14–24dp`) |
| `black` | `SchibstedGrotesk_700Bold.ttf` | Page titles (`26–30dp`), hero headlines |

Use `tone="default" | "muted" | "quiet"` rather than repeating `color={colors.muted}`.

---

## 3. Icon Library (Solar Icons v2)

All icons live in `apps/mobile/src/assets/icons/*.svg` and are sourced from **Solar Icons v2** (`@solar-icons/static@2.8.0`, https://solar-icons.dev/icons?style=bold).

### Rules
1. **Bold vs. Linear**:
   - Use **Bold** (filled solid silhouettes) for active bottom-tab icons (`*-filled.svg`), media playback controls (`play`, `pause`, `skip-*`), ratings (`star`), `volume`, back buttons (`arrow-left`), and overflow dots (`more`).
   - Use **Linear** (`stroke-width="2"`) for inactive tab icons, navigation chevrons, settings rows, forms, and action outlines.
2. **Navigation**:
   - Use `BackButton` for page, tab, player and modal back actions. It matches title details with a 22dp Solar Bold arrow inside a 48dp outlined circle.
   - Use horizontal chevrons for previous and next items in galleries and shelves.
3. **Overflow menu**:
   - `more.svg` uses horizontal `menu-dots` (Solar Bold `•••`).
4. **Android `tintColor` normalization** (required when adding any new SVG):
   - Always use explicit `#000000` for `fill`/`stroke` — never `currentColor`.
   - Strip Solar `class="..."` attributes and unused `stroke-width` on Bold icons.
   - For Linear icons, put `stroke-width="2"` on both `<svg>` and every stroked shape element (`<path>`, `<circle>`, etc.).
   - Render icons exclusively via `<Icon source={...} size={...} color={...} />` from `@/ui`.

### Mapping Summary (59 Icons: 16 Bold, 43 Linear)

| Style | Flux file → Solar slug |
| --- | --- |
| **Bold (16)** | `arrow-left` → `arrow-left`, `more` → `menu-dots`, `home-filled` → `home-2`, `library-filled` → `library`, `search-filled` → `magnifier`, `settings-filled` → `settings`, `play` → `play`, `pause` → `pause`, `skip-back` → `skip-previous`, `skip-forward` → `skip-next`, `star` → `star`, `volume` → `volume-loud` *(tab & media solids)* |
| **Linear (43)** | `home` → `home-2`, `library` → `library`, `search` → `magnifier`, `settings` → `settings`, `alert-triangle` → `danger-triangle`, `arrow-up-down` → `sort-vertical`, `bookmark` → `bookmark`, `calendar` → `calendar`, `cast` → `screencast`, `check` → `check`, `chevron-down/left/right/up` → `alt-arrow-*`, `clock` → `clock-circle`, `close` → `close`, `cloud` → `cloud`, `collections` → `layers`, `download` → `download-minimalistic`, `explore` → `compass`, `eye` → `eye`, `eye-off` → `eye-off`, `film` → `video-frame`, `folder` → `folder`, `fullscreen` → `full-screen`, `globe` → `global`, `hard-drive` → `ssd-round`, `headphones` → `headphones-round`, `info` → `info-circle`, `link` → `link`, `list-video` → `playlist`, `lock` → `lock-keyhole`, `minus` → `minus`, `mood-liked` → `smile-circle`, `mood-loved` → `heart`, `mood-mixed` → `expressionless-circle`, `mood-none` → `forbidden-circle`, `mood-not-for-me` → `sad-circle`, `plus` → `add`, `refresh` → `refresh`, `server-stack` → `server`, `sliders` → `tuning-2`, `speed` → `speedometer-middle`, `subtitles` → `subtitles`, `trash` → `trash-bin-trash`, `tv` → `tv`, `user` → `user-rounded` |

*(Check exact SVGs visually in [mobile-design-system.html](./audits/mobile-design-system.html).)*

---

## 4. Switch (`<Toggle>`) Spec

`<Toggle>` ([Toggle.tsx](../apps/mobile/src/components/Toggle.tsx)) implements the Playback settings capsule-cutout switch:

- **Dimensions**: `regular` = `52 × 26dp` (`rim: 2`, stadium thumb `28 × 22dp`, travel `20dp`); `compact` = `44 × 22dp` (`rim: 2`, thumb `24 × 18dp`, travel `16dp`).
- **ON (`value = true`)**: Solid `colors.brand` (`#FCFCFC`) outer pill with a dark `colors.onBrand` (`#181818`) stadium cutout slid to the **right**, leaving a solid white left fill and a crisp `2dp` white rim around the top/right/bottom.
- **OFF (`value = false`)**: Dark `colors.surface` (`#18181A`) inner fill, crisp `2dp` neutral rim (`mixHex(colors.line, colors.muted, 0.3)`), and a `colors.muted` (`#A6A6A8`) stadium thumb slid to the **left**.
- **Motion & haptics**: Spring translation (`animateSpring(0.28, 0.72)`) with `toggleOn` / `toggleOff` haptics. Uses nested `View` layers (no `borderWidth` + `padding` box-model drift across Yoga/Android).
- **Extensible props**: `size`, `disabled`, `activeColor`, `activeThumbColor`, `inactiveTrackColor`, `inactiveBorderColor`, `inactiveThumbColor`.

---

## 5. Reusable UI Component Library (`@/ui`)

Always import shared UI from **`@/ui`** ([apps/mobile/src/ui/index.ts](../apps/mobile/src/ui/index.ts)) rather than hand-coding buttons, pills, toggles, rows, headers, or sheets inside screens.

| Category | Exports | Rules |
| --- | --- | --- |
| **Theme** | `useColors`, `fonts`, `shadows`, `motion`, `alphaColor`, `mixHex`, `rgba`, `gradient`, `artworkFadeToCanvas` | Never inline surface hex values in screens |
| **Primitives** | `SearchField`, `Text`, `Icon`, `Pressable`, `Toggle` | Use `Pressable` for tactile scale + haptics |
| **Actions & Selection** | `ActionBar`, `BackButton`, `Button`, `PrimaryButton`, `SecondaryButton`, `ButtonGroup`, `CircleButton`, `Chip`, `SegmentedControl` | Pills use `cornerRadius: 999`; joined group items use `10dp` |
| **Settings & Overlays** | `SettingsSectionLabel`, `SettingsGroup`, `SettingsRow`, `BottomSheet`, `SheetRow`, `FloatingMenu`, `FloatingMenuItem`, `anchorOf`, `CenterMenuModal`, `Notice`, `EmptyState` | Group outer radius `20dp`, inner row radius `6dp`, gap `2.5dp` |
| **Chrome & Tabs** | `PageHeader`, `TabHeader`, `TopFade`, `FactBar`, `SwipeTabBar`, `TabSwipeArea`, `TabContentTransition`, `useTabSwipe`, `useTabSwipeController` | `PageHeader` and `TabHeader` share `BackButton` with title details |
| **Feedback & Brand** | `FluxMark`, `FluxLogo`, `FluxSpinner`, `PullToRefresh`, `ShimmerBlock`, `MotionProvider` | Prefer `ShimmerBlock` skeletons over bare spinners |

### Extending Components
When a new screen needs a slight variation:
1. **Add an optional prop** (e.g., `size`, `variant`, or color override with a theme default) to the existing component in `apps/mobile/src/components/`.
2. **Export any new prop type** from `@/ui` if external callers need it.
3. **Never copy-paste** a component into a screen file or fork a parallel implementation.
4. Keep minimum touch targets at **`48dp`** where practical (headers, circle buttons, action rows).
5. Run `bun run arch:check && bun run build:check:mobile` after changes (and update [mobile-design-system.html](./audits/mobile-design-system.html) when tokens, icons, or core primitives change).

---

## 6. Radii & Spacing Defaults

Use `metrics` from `@/ui` for screen layout. [layout-metrics.ts](../apps/mobile/src/layout-metrics.ts) also owns grid calculations and shelf insets.

| Role | Value | Application |
| --- | --- | --- |
| `gutter` | 20dp | Align headings, first cards, forms and loading states. Apply once at the container. |
| `sectionGap` | 12dp | Separate settings groups. Section labels add space above the next topic. |
| `rowInset`, `rowPadding` | 16dp horizontal, 14dp vertical | Align settings rows and notices. Allow wrapped text to increase height. |
| `groupRadius`, `rowRadius`, `groupGap` | 20dp, 6dp, 2.5dp | Clip the whole group and let the background separate related rows. |
| `hairline` | 0.75dp | Use with `colors.line` on sheets, fields and outlined actions. Keep selection rings and switch rims distinct. |

For horizontal lists whose cells include trailing `GRID_GAP`, use `railPadding` from `@/layout-metrics`. The final gap counts toward the right gutter.

Use `SearchField` for title, catalog, watchlist and settings queries. Its input has a 52dp minimum height. The clear control keeps a 48dp touch target around a 28dp visible circle.

### Desktop (macOS and Android TV)

Desktop uses the same groups, pills, radii and colours as the phone. These parts differ:

- **Cards**: take sizes from `desktopCards(width, 'poster' | 'wide')`. Posters fit eight to a row between 112 and 200; wide cards fit just over four. The gap is `desktopGap` (20).
- **Wide cards**: text, episode badge and progress ring sit on the artwork.
- **Hover**: `Pressable` shades any control that has a fill or rounded shape. Use `hoverFill` to change or disable the shade, and `tooltip` to name icon-only controls. Do not add hover state to individual controls.
- **Section actions**: pass a compact tonal `Button` as the `action` of `SettingsSection`, so it sits on the right of the heading.
- **Form and dialog actions**: wrap them in `ActionBar`, main action first. Desktop puts them on the right with the main action last; phones stack them full width.
- **Confirmations**: use `ConfirmPrompt` inside `BottomSheet` for delete and hide prompts.
- **Title and hero actions**: join Play, Trailer, Watchlist and More in one `ButtonGroup`, as on the phone. Only the first action is white.
- **Button sizes**: 44 (`large`) on artwork, 38 in an `ActionBar`, 34 (`compact`) in rows and section headings. Secondary buttons are tonal without an outline.
- **Dialogs**: `DesktopDialog` raises surface colours one step so rows stand out from the panel.

- **Full pill**: `cornerRadius: 999` (`Button`, `CircleButton`, `Chip`, `SegmentedControl`, `Toggle`)
- **Joined button segments**: `10dp` inside a `999dp` `ButtonGroup`
- **Screen horizontal padding**: `20dp` for content/headers, `16dp` for overlay controls on hero artwork
- **Row heights**: `66dp` minimum for `SettingsRow`, `52dp` regular button, `48dp` compact button / `CircleButton`

# Testing

## Pull-request checks

Run `bun run check` from the root with FFmpeg on `PATH`. The
[release workflow](../.github/workflows/release.yml) runs the matching checks on
every `main` → `release` pull request.
It checks workspace boundaries, typechecks every app and shared package plus
scripts and mobile tests, runs strict mobile lint and the workspace and release
script tests, and exercises the playback smoke flow. The web typecheck builds
the web assets because the build generates the TanStack route tree.

To share Turbo's build and TypeScript check cache across release PR runs, set
`TURBO_TEAM` as a GitHub Actions variable and `TURBO_TOKEN` as an Actions
secret for your [Turborepo Remote Cache](https://turborepo.dev/docs/guides/ci-vendors/github-actions).
Rust checks, test suites, and playback smoke still execute on the CI runner.
Release build handoffs expire after 3 days and Android E2E failure screenshots
after 7 days. Published downloads remain available on GitHub Releases.
If a publish retry happens after the handoff expires, rerun all jobs to rebuild
the release files.

### Focused checks

| Command | Scope |
| --- | --- |
| `bun run test:server` | Rust server unit tests (`cargo test --release`) |
| `bun run test:native` | Android logic and local-library suites |
| `bun run test:native:coverage` | Android and local-library suites with the coverage floor |
| `bun run typecheck:tests` | Android test types |
| `bun run bundle:native` | Android Metro export for route, asset, and native config checks |

### Playback smoke

`bun run smoke:playback` needs FFmpeg with libx264 on `PATH` and a Rust toolchain; it builds and runs `apps/server`. It generates a
short MP4, starts a fresh loopback server with its own database and logs, creates
an owner, and registers and scans the fixture folder through the public API.
It uses the session cookie to verify the playback manifest and compare a
byte-range response with the original file. It cleans up the server and its
temporary directory on exit. This check does not require an existing Flux
instance, a browser, credentials for TMDB, or personal media.

### Android phone launch checks

Build on InstaBox with `FLUX_ANDROID_TEST_SIGNING=1 bun run build:mobile`, then use
a test phone or an ARM64 Android 16 emulator. Install with `adb install -r`.
Force-stop `app.flux.android.test`, then run
`adb shell am start -W -n app.flux.android.test/com.example.fluxnitro.MainActivity` for a cold launch.
Press Home and rerun the start command to measure a hot resume. Check that the
screen and app PID survive resume. Use `adb logcat -b crash -d` for native or
runtime crashes. For the React error boundary, look for `Flux render failed`
in the main logcat buffer. Use `adb exec-out screencap -p` for a screenshot. An app that
opens its activity can still be blank, so inspect the screen after both runs.

To check downloads, pair with an isolated Flux Server containing a test
video. Queue the original, background the app, and verify the file plays
from Downloads with networking off. Test Google Cast with a receiver on
the same Wi-Fi using a local MP4. Verify play, pause, seek, and stop.

### Build checks

After installing the root and `apps/nitro-flux` dependencies,
`bun run build:check:mobile` typechecks, tests, and bundles Flux Android.
The Movy tests cover registration, sign-in, option lookup, and duplicate
download taps against mocked provider responses.
`bun run build:check:mobile:legacy` runs the Expo backup's typechecks, strict
lint, tests and Metro export. `bun run build:check` runs the full contributor
check and adds the legacy Metro export and server bundle assembly.
Neither command builds a signed installer or needs a device or emulator.

## Why the tests are typechecked separately

`apps/mobile/tsconfig.json` excludes `tests/` so the app build does not carry
`bun:test` types. That also means the tests were never typechecked, and a
signature change could break them silently: Bun strips types, so the failure
only appeared when the affected path happened to run. `typecheck:tests` closes
that gap using `apps/mobile/tests/tsconfig.json`.

## Coverage floor

`bun scripts/test-native.ts` runs the suite, writes
`.build/coverage/native/lcov.info` and fails when totals drop below the floor
in that script. Bun 1.4 accepts `--coverage-threshold` but does not enforce it,
so the check is done from the lcov report.

The floor is set just below the current numbers on purpose. **Raise it when
coverage improves. Do not lower it to make a branch green** — if a change
genuinely cannot be tested, say so in the pull request instead.

Coverage only measures what the unit suite imports. Screens are not imported by
any test, so their absence does not lower the number.

## Adding tests

Put a test next to the layer it covers, in `apps/mobile/tests/<subject>.test.ts`
when it is pure logic. Keep pure decision logic out of screens so it stays
testable without a renderer — `features/*/lib/` exists for that reason, and
`architecture.test.ts` enforces the direction of the imports.

Prefer a test that fails when the behaviour breaks over a test that restates the
implementation. If a test only pins a literal that never changes independently,
it is probably not worth keeping.

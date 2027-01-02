# Testing

## Pull-request checks

Run `bun run check` from the root with FFmpeg on `PATH`. The
[release workflow](../.github/workflows/release.yml) runs the matching checks on
every `main` → `release` pull request.
It checks workspace boundaries, typechecks the root workspaces and scripts,
runs workspace and release script tests, and exercises the playback smoke flow.
The release workflow also runs the standalone NitroUI checks for Android changes. The web typecheck builds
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
| `bun run test:native` | Android logic and shared package suites |
| `bun run typecheck:native` | NitroUI Android app types |
| `bun run bundle:native` | NitroUI Android bundle and assets |

`bun run build:check:mobile` runs the three NitroUI checks through Turborepo, so
unchanged ones replay from the cache. List new inputs under the matching `//#` task in `turbo.json`.

### Playback smoke

`bun run smoke:playback` needs FFmpeg with libx264 on `PATH` and a Rust toolchain; it builds and runs `apps/server`. It generates a
short MP4, starts a fresh loopback server with its own database and logs, creates
an owner, and registers and scans the fixture folder through the public API.
It uses the session cookie to verify the playback manifest and compare a
byte-range response with the original file. It cleans up the server and its
temporary directory on exit. This check does not require an existing Flux
instance, a browser, credentials for TMDB, or personal media.

### Android phone launch checks

The [Android E2E workflow](../.github/workflows/android-e2e.yml) runs the
first-run smoke flow on an emulator.

Build on InstaBox with `FLUX_ANDROID_TEST_SIGNING=1 bun run build:mobile`, then use
a test phone or an ARM64 Android 16 emulator. Install with `adb install -r`.
Force-stop `app.flux.local.test`, then run
`adb shell am start -W -n app.flux.local.test/com.example.fluxnitro.MainActivity` for a cold launch.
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

After installing the root and `apps/mobile` dependencies,
`bun run build:check:mobile` typechecks, tests, and bundles Flux Android.
The Movy tests cover registration, sign-in, option lookup, and duplicate
download taps against mocked provider responses.
`bun run build:check` adds the Android check and server bundle assembly to the
full contributor check. The Android check runs without a device or emulator.

## Adding tests

Put NitroUI logic tests in `apps/mobile/tests/<subject>.test.ts`. Keep pure
decision logic out of screens so it can run without a renderer.

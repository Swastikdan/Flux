# Flux

A stripped-down, local-first media player for movies and TV shows—with an optional lightweight server when you want browser playback or LAN streaming.

Watch local folders directly on macOS and Android without running a backend, or drop in the single-binary **Flux Server** to stream your library across your local network.

## 1-Month Build Challenge

The review demo takes a local video folder from first-run setup to browser playback. It uses generated clips and a published Flux Server release, so you can try it without sharing your own library. [Run the demo and read the Codex Evidence Pack](docs/BUILD_CHALLENGE.md).

## Why Flux

A simpler alternative to Plex and Emby—no vendor accounts, cloud relays, ad-supported feeds, or heavy server stacks:

* **Local first:** Native macOS (`libmpv`) and Android apps play local folders directly with no server required.
* **Tiny optional server:** One Rust binary + SQLite + FFmpeg when you want browser or LAN playback.
* **Browser playback:** Direct plays compatible files, converts incompatible tracks live, and offers an opt-in cache for playback copies.
* **Private by default:** Loopback-only setup, LAN HTTPS, revocable pairing tokens, and opt-in OpenSubtitles and skip-marker lookups.
* **Metadata out of the box:** Releases ship with a built-in TMDB token; add your own in **Settings** to replace it.

## How it works

### 1. Local-first playback (no server required)

* **macOS (`apps/mobile`)**: Native NitroUI app with `libmpv`. It replaces the [earlier Rust app](docs/migrations/MAC_MIGRATION.md). Point it at local media folders for direct playback, or connect it to a Flux Server as a client.
* **Android (`apps/mobile`)**: Native NitroUI app for title discovery, local folders and Flux Server. See the [Android transition](apps/mobile/README.md#android-transition) for install and migration details.

### 2. Optional server & browser UI (`apps/server`)

* One Rust process (`axum` + `tokio` + SQLite) with FFmpeg child processes serves the HTTP API, embedded static web UI (`apps/web`), artwork, subtitles, and byte-range streams.
* Ships as a standalone archive (macOS Apple Silicon, Linux x64), a macOS menu bar app (`Flux Server.app`), or a headless API server (`--no-ui`).

### macOS (unsigned builds)

macOS releases are currently unsigned. If Gatekeeper blocks the app or server on first launch (for example, showing an "unidentified developer" or "app is damaged" warning), remove the quarantine attribute before opening:

```sh
# Local macOS app
xattr -dr com.apple.quarantine /Applications/Flux.app

# Optional macOS menu bar server
xattr -dr com.apple.quarantine "/Applications/Flux Server.app"

# Standalone server folder (if extracted from the .tar.gz archive)
xattr -dr com.apple.quarantine /path/to/flux-server
```

## Key features

* **Predictable playback preparation**: Browser-compatible files direct-play via HTTP byte ranges. Other files use live remuxing or conversion by default. The opt-in **Prepare before playing** setting creates reusable MP4s in the server cache and preserves the source files. See [browser playback conversion](docs/PLAYBACK_PREPARATION.md).
* **Focused library tools**: Instant SQLite FTS5 search (titles, episodes, people, genres), Continue Watching, Next Up, watch history, watchlists, favorites, 1–5 star ratings, custom collections, TMDB franchise groups, and local genre/cast recommendations.
* **Subtitles, scrubbing & skipping**: Embedded and sidecar WebVTT tracks, built-in OpenSubtitles search/download, trickplay scrub-preview sprites, chapters, alternate versions, and opt-in community intro/recap/credits skip markers.
* **LAN security by default**: Loopback-only initial setup, automatic LAN TLS (`https://<address>:<port+1>`) with mDNS/Bonjour discovery, short-lived pairing codes that mint hashed revocable Bearer tokens, live session monitoring, and remote session stop.
* **Optional sync** uses Pebbly to share watchlists and watch status between the Mac and Android apps.
* **Offline source downloads**: Resumable `HEAD`/byte-range downloads (`/api/download/:fileId`) for native clients.

## Adding a server (Quick start)

### 1. Download and start

Grab `flux-server-macos-arm64.tar.gz` or `flux-server-linux-x64.tar.gz` along with `SHA256SUMS` from the release page:

```sh
# Verify checksum (macOS: shasum -a 256 -c SHA256SUMS --ignore-missing)
sha256sum -c SHA256SUMS --ignore-missing

archive=flux-server-macos-arm64.tar.gz # Use flux-server-linux-x64.tar.gz on Linux.
mkdir -p flux-server
tar -xzf "$archive" -C flux-server
cd flux-server
./flux-server
```

Keep `flux-server`, `ffmpeg`, and `web/` together in the same folder. The server binary embeds the migrations. Runtime state (`library.sqlite`, `config.json`, caches, and automatic pre-migration backups) lives outside the archive and can be configured with:

* `PORT` — HTTP loopback port (default `8765`; LAN HTTPS uses `PORT + 1` or `FLUX_LAN_PORT`)
* `FLUX_DATA_DIR` — data directory override
* `FLUX_LOG_DIR` — log directory override
* `FLUX_NO_UI=1` or `--no-ui` — run headless (API only)

### 2. First-run setup

1. Open `http://localhost:8765/setup` on the server machine (owner creation is restricted to loopback).
2. Create the owner account and add your movie or TV root folders—scanning starts automatically.
3. Open `http://localhost:8765` to browse and watch in the bundled web UI.

### 3. Enable LAN access & pair devices

1. In **Settings → Server → Network & security**, set **LAN Access (Bind Address)** to `0.0.0.0`.
2. Restart the server and note the printed `https://<address>:<port+1>` URL (cleartext HTTP never leaves localhost).
3. Accept the self-signed LAN certificate on your client device (on Android, download `/api/server/certificate` and install it as a user CA).
4. Generate a one-time pairing code in **Settings → Devices** to connect the macOS app or other native clients.

For access away from home, put Flux behind a reverse proxy such as Caddy, or give it your own certificate, then set its public address in **Settings → Server → Network → Remote access** ([remote access](docs/SERVER_SETUP.md#remote-access)).

You can also run the server and web UI together with [Docker Compose](docs/SERVER_SETUP.md#docker-compose).

See [docs/SERVER_SETUP.md](docs/SERVER_SETUP.md) for `Flux Server.app`, backups, migrations, headless services, and troubleshooting.

## TV app (Android TV, Google TV, Fire TV)

Flux for TV plays online titles, your Flux Servers, or both (**Settings → Source**: Online, Server or Hybrid). It isn't in an app store, so you install the APK once and it updates itself after that.

**Fire TV (Fire TV Stick, Cube, Fire TV smart TVs)**

1. On the Fire TV, open **Settings → My Fire TV → Developer options** and turn on **Install unknown apps** for **Downloader**. If Developer options is missing, open **Settings → My Fire TV → About** and press OK on the device name seven times.
2. Install **Downloader** (by AFTVnews) from the Amazon Appstore.
3. Open Downloader, enter `https://github.com/Swastikdan/Flux/releases/download/tv-latest/Flux-tv.apk` and press **Go**.
4. Choose **Install** when the download finishes, then **Done**. Downloader offers to delete the APK file afterwards; you can.

**Android TV and Google TV (Chromecast with Google TV, Sony, TCL, Nvidia Shield…)**

1. Install **Downloader** (by AFTVnews) from the Play Store, or use any file manager that can open an APK.
2. In Downloader, enter the same link as above and press **Go**.
3. When asked, allow Downloader to install unknown apps, then choose **Install**.

Flux appears in your apps row (on Fire TV, under **Your Apps & Channels**). The first time it opens, choose **Online** or **Server**; for a server, use a pairing code from **Settings → Devices** on the server and confirm its certificate fingerprint on the TV. You can add more servers later in **Settings → Servers**.

**Updates:** Flux checks for a new version when it starts. When one has downloaded, a dot appears on the Settings icon. Open **Settings → Updates → Install** and confirm the system prompt. On Fire TV, also turn on **Install unknown apps** for **Flux** the first time.

**Installing from a computer (adb):** turn on **ADB debugging** in the TV's developer options, then:

```bash
adb connect <tv-ip>:5555
```

```bash
adb install -r Flux-tv-<version>.apk
```

## Repository layout

| Path | Description |
| --- | --- |
| `apps/server` | Standalone Rust server (`axum`, `tokio`, SQLite) and embedded web UI |
| `apps/web` | Static browser SPA served by `apps/server` |
| `apps/macos` | Previous macOS app (Rust, GPUI + `libmpv`), [being retired](docs/migrations/MAC_MIGRATION.md) |
| `apps/server-macos` | macOS menu bar wrapper (`Flux Server.app`) |
| `apps/mobile` | macOS, Android phone and iOS app (NitroUI; standalone `bun.lock`, excluded from root Bun workspaces) |
| `apps/tv` | Android TV / Google TV / Fire TV app (Kotlin, Compose for TV) |
| `packages/api-client` | Shared routes for Mac, Android, and web, plus TypeScript requests and response types |
| `packages/media-core` | Media identification rules for Rust and TypeScript |
| `packages/media-text` | Web media labels and formatting |
| `packages/tsconfig` | Base TypeScript configuration |
| `apps/landing` | Astro downloads site and user guide ([live](https://flux.swastik.workers.dev/)). |
| `packages/itch-downloads` | itch.io release lookups, download redirects and Worker deployment. |

## Develop locally

**Prerequisites:** Bun, a Rust toolchain, and FFmpeg (with `libx264` on `PATH` for playback smoke tests).

For manual server or web runs, point `FLUX_DATA_DIR` and `FLUX_LOG_DIR` at an ignored directory inside your worktree so development state stays separate from your personal library.

Run the commands below from the repository root. The Mac and phone apps also
need their standalone dependencies installed with
`(cd apps/mobile && bun install --frozen-lockfile)`.

```sh
# Interactive monorepo hub, folder map, and environment doctor
bun run flux                         # Interactive menu for dev, build, check, test, doctor, map
bun run flux map                     # List all apps/* and packages/* folders and commands
bun run doctor                       # Check Bun, Rust, FFmpeg, Xcode/mpv, Java, and Android SDK

# Interactive prompts (TTY) or direct targets
bun run dev                          # Ask which dev server to start (server, macos, mobile, tv, landing, all)
bun run dev -- server --admin        # Rust server (/tmp/flux-dev, dev-admin) + Vite web UI
bun run build                        # Ask which build to run (or pass: server, web, server:mac, macos, mobile, tv, landing, all)
bun run check                        # Ask which check to run in TTY; runs full PR check in CI
bun run test                         # Ask which test suite to run in TTY; runs Turbo tests in CI
```

The landing site reads `apps/landing/.dev.vars` for `ITCH_API_KEY`. Without it, local download cards link to GitHub releases instead of the release files.

```sh
# Direct Turborepo and CI shortcuts
bun run check -- quick               # Boundaries, format check, TS/scripts typechecks, package & script tests
bun run smoke:playback               # End-to-end scan + byte-range playback smoke test
bun run format                       # Biome and rustfmt
bun run turbo run typecheck --filter=@flux/<name>

# Direct release & verification aliases (used by CI)
bun run build:server                 # Build Web UI + Rust server + FFmpeg into dist/server
bun run build:server:mac             # Build server bundle + Flux Server.app DMG (via Turborepo)
bun run build:mac                    # Flux.app + DMG (NitroUI)
bun run build:mac:rust               # Previous Rust Flux.app
bun run build:mobile                 # Nitro Android APK
bun run build:worker                 # Astro downloads site and Worker bundle
```

See [docs/TESTING.md](docs/TESTING.md) for test commands and mobile build checks (`bun run build:check:mobile`).

## Release

PRs affecting the download Worker or shared files validate the Worker. Deployment builds the production bundle. Worker changes merged into `main` deploy automatically through the Flux download Worker workflow. It also supports manual deployment from `main`. Configure `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` and `ITCH_API_KEY` as Actions secrets. Worker-only changes do not reserve an app version.

Open a pull request into `main`. Direct pushes are blocked by the GitHub ruleset. The Validation workflow runs tests, type checks and platform checks for affected apps. After merge, the Release workflow builds versioned packages and publishes them together on GitHub Releases. Changes limited to documentation or the Worker do not normally trigger an app release.

Each release contains the apps that changed. When the Mac player is unchanged, the release also includes its last DMG under the original version number.

Server releases include `flux-server-windows-x64.zip`. Extract the ZIP and run `flux-server.exe` alongside the included FFmpeg and web folder. Mobile releases target Android and ship an APK or a compatible over-the-air update.

The release plan links to successful checks reused from earlier pushes to the same PR. A TV-only fix runs TV validation and skips unrelated workspace checks.

If a job fails without a code change, use **Re-run failed jobs** in GitHub Actions while the artifacts are available. For a code fix, push to the open PR or open another PR into `main` if it already merged. Publication includes changes since the last release tag. When a build failed before publication, Flux can reuse unchanged packages with the same version and build number for one day. On a new merge, missing or expired packages rebuild automatically. Shared inputs and workflow changes invalidate reuse.

Run `bun run build:check` for workspace checks, the Worker build, the Android check, and server assembly. Run `bun run build:check:mobile` for the Android typecheck, tests, and bundle.

Mac jobs run on GitHub first. When GitHub has no Mac free or cancels the
job, the workflow runs the same work on CircleCI. Configure an API-triggered
CircleCI pipeline for this repository using `.circleci/config.yml`. Set the
GitHub Actions secret `CIRCLECI_TOKEN` and repository variables
`CIRCLECI_PROJECT_SLUG` and `CIRCLECI_PIPELINE_DEFINITION_ID`. Set
`FLUX_TMDB_TOKEN` in the CircleCI project to bundle the same TMDB token in the
macOS server. The release workflow still requires a successful macOS result
and publishes the packages from GitHub.

## Documentation

* [Architecture](docs/ARCHITECTURE.md) — process model, auth, playback pipeline, mobile library, and SQLite schema
* [Server setup & migration](docs/SERVER_SETUP.md) — installation, LAN TLS, `Flux Server.app`, backups, and upgrades
* [Playback preparation](docs/PLAYBACK_PREPARATION.md) — live browser conversion, opt-in background preparation, cache layout, and original replacement
* [Server API](docs/API.md) — pairing, playback manifest, subtitles, catalog, and admin endpoints
* [Mac app migration](docs/migrations/MAC_MIGRATION.md) — moving from the Rust app to NitroUI, and when the Rust app goes away
* [Testing](docs/TESTING.md) — CI checks, focused suites, and coverage rules

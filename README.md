# Flux

Flux is a self-hosted personal media server for your own movie and TV collection. Point it at folders of video files and it scans, identifies, organizes, and streams them to a browser, a native Mac app, or an offline Android app, with no account, no cloud, and no subscription.

## Repository layout

```
apps/
  server/         Rust backend (axum + SQLite): HTTP API, scanner, TMDB matching, streaming
  web/            Browser UI (React + Vite), served by the backend
  server-macos/   Flux Server.app: menu bar wrapper that runs the backend on macOS
  macos/          Flux for Mac: native Rust app (GPUI + libmpv)
  mobile/         Flux for Android (Expo)
legacy/
  server/         Previous Bun backend, kept until every feature is ported (not released)
packages/
  api-client/     Shared HTTP contracts and transport
  local-library/  Offline catalog logic shared by the Android app
  media-text/     Title and filename parsing
  tsconfig/       Shared TypeScript config
scripts/          Build, packaging, and release tooling
```

## Develop locally

Use **Bun 1.4.4**, **Node.js 22** and a stable **Rust** toolchain. Install FFmpeg (with ffprobe) on `PATH`. From the repo root:

```sh
SKIP_FFMPEG=true bun install --frozen-lockfile
```

### Web and server

```sh
FLUX_DATA_DIR="$PWD/.data/dev" FLUX_LOG_DIR="$PWD/.data/dev/logs" bun run dev
```

Open http://localhost:5173/setup, create an owner, and add a folder with a video. The Rust backend listens on `8765` (`PORT` changes it) and keeps development data in `/tmp/flux-dev` unless `FLUX_DATA_DIR` is set. `bun run dev:admin` also creates a development-only owner (admin/admin) on a fresh database.

### Mac app

```sh
brew install mpv
cargo run --locked --release --manifest-path apps/macos/Cargo.toml
```

### Android

Install JDK 17 and the Android SDK, start an emulator or connect a device, then:

```sh
bun run android:mobile
```

### Verify a change

| Command | Purpose |
| --- | --- |
| `bun run check` | Typechecks, lint, tests, and the playback smoke test |
| `bun run smoke:playback` | Fresh setup, library scan, and byte-range playback with a generated fixture |
| `bun run test:server`, `bun run test:native` | Focused workspace tests (`test:server` runs `cargo test`) |
| `bun run build:check:mobile` | Mobile checks plus Metro export |

## Running the server

```sh
./flux-server            # web UI + API
./flux-server --no-ui    # API only
```

Keep `web/` and FFmpeg next to the executable; migrations are built in. `PORT` (default `8765`) sets the port, `FLUX_DATA_DIR` the data folder, and `FLUX_LOG_LEVEL` the log level. See [docs/SERVER_SETUP.md](docs/SERVER_SETUP.md) for LAN access, pairing, backups, and upgrades.

## Build

| Command | Output |
| --- | --- |
| `bun run build:server` | Backend with embedded web UI |
| `bun run build:server:mac` | `Flux Server.app` + DMG under `dist/server-mac` |
| `bun run build:mac` | `Flux.app` (Rust) + DMG under `dist/player-mac` |
| `bun run build:mobile` | Android APK under `.build/native` |

## Releases

Releases are published only by merging a pull request from `main` into `release`.

1. Open a pull request from `main` to `release`. The [Release workflow](.github/workflows/release.yml) runs the checks and comments which apps the change touches: Android (`apps/mobile`), Mac (`apps/macos`), and backend (`apps/server`, `apps/web`, `apps/server-macos`).
2. Merge it. The touched apps are built and published as one GitHub release with a `SHA256SUMS` file. Android also updates the `mobile-latest` update policy.

Set the `TMDB_TOKEN` repository secret so release builds ship with metadata enabled.

## Docs

| Doc | What it covers |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System diagram, process model, auth, playback pipeline |
| [docs/API.md](docs/API.md) | HTTP API reference |
| [docs/PLAYBACK_PREPARATION.md](docs/PLAYBACK_PREPARATION.md) | Remux/transcode, storage modes, Trash policy |
| [docs/SERVER_SETUP.md](docs/SERVER_SETUP.md) | Standalone server setup and operations |
| [docs/TESTING.md](docs/TESTING.md) | Test suites and focused checks |

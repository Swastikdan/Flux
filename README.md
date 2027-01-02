# Flux

Flux plays movies and TV shows from folders on your Mac or Android phone. To watch in a browser or share one library across devices, run Flux Server on the computer that holds your files.

[Download Flux](https://flux.swastik.workers.dev/#downloads) · [Release notes and checksums](https://github.com/Swastikdan/Flux/releases) · [Try the sample library](docs/BUILD_CHALLENGE.md)

[![Flux playing the same movie on a Mac, an Android phone, a TV and in a browser](docs/launch-video.webp)](https://flux.swastik.workers.dev/#video)

[Watch the launch video](https://flux.swastik.workers.dev/#video) (36 seconds, with music). Film scenes are from [Blender Studio](https://studio.blender.org/films/), licensed [CC BY](https://creativecommons.org/licenses/by/4.0/).

## Play your first video

| Device | What to install | First step |
| --- | --- | --- |
| Apple silicon Mac, macOS 26 or later | [Flux for Mac](https://flux.swastik.workers.dev/docs/install-macos) | Drag Flux into Applications, open it, then add a Movies or TV folder. |
| ARM64 phone, Android 8 or later | [Flux for Android](https://flux.swastik.workers.dev/docs/install-android) | Install the APK, tap **Add media folder**, then choose a folder on your phone. |
| Android TV, Google TV or Fire TV | [Flux TV APK](https://github.com/Swastikdan/Flux/releases/download/tv-latest/Flux-tv.apk) | Open the APK with a file manager or Downloader. Choose **Server** to connect to your library. |
| Web browser | [Flux Server](#set-up-flux-server) | Start the server on the computer with your videos, then open `http://localhost:8765/setup` on that computer. |

The Mac builds are ad hoc signed and lack Apple notarization. If macOS blocks the app, follow the [first launch instructions](https://flux.swastik.workers.dev/docs/install-macos). On Android, you may need to allow your browser or file manager to install the APK. If you used Flux Beta, read the [Android migration notes](apps/mobile/README.md#android-transition) before uninstalling it.

Keep movies and shows in separate folders. Include the year for a movie and the season and episode for a show. For example, name a movie `Orbit (2025).mkv` and an episode `Orbit S01E03.mkv`. You can play a file even if Flux can't match its title.

## Key features

- **Local playback.** Watch files on your Mac or phone without a server or a Flux account.
- **Library browsing.** Search by title or cast, make collections and pick up a movie from Continue Watching.
- **Offline viewing.** Download videos from Flux Server to your Android phone before you go offline.
- **Browser playback.** Flux Server streams the original file when the browser supports it. Otherwise, it can convert the video during playback. Scanning a folder doesn't start a conversion. [Playback preparation](docs/PLAYBACK_PREPARATION.md) explains how to cache a compatible copy and keep the original.

## Set up Flux Server

Install Flux Server once, on the computer that can read your media folders. Keep it running while you watch from another device.

1. [Download the server](https://flux.swastik.workers.dev/#downloads) for macOS, Linux or Windows. For an archive, extract the whole folder so the executable, FFmpeg and web files stay together.
2. Open **Flux Server.app** on a Mac, run `./flux-server` from the extracted folder on macOS or Linux, or open `flux-server.exe` on Windows.
3. On the same computer, open `http://localhost:8765/setup`. Create the owner account and add your media folders.
4. Open `http://localhost:8765` to browse the library. To connect a phone, Mac or TV, [enable local network access and pair the device](docs/SERVER_SETUP.md#lan-access-and-pairing). Use the HTTPS address the server prints after it restarts.

See [Server setup and migration](docs/SERVER_SETUP.md) for checksum verification, Docker, remote access, backups and upgrades.

## Develop locally

Install Bun, Rust and FFmpeg. Playback smoke tests need FFmpeg with `libx264` on your `PATH`. Run these commands from the repository root.

```sh
bun install --frozen-lockfile
bun run doctor
```

The Mac and Android phone apps share a separate workspace. Install its dependencies before working on either app.

```sh
(cd apps/mobile && bun install --frozen-lockfile)
```

For local server and web sessions, keep test libraries and logs separate from your personal library. Set these paths in the shell where you start Flux.

```sh
export FLUX_DATA_DIR="$PWD/.data/dev"
export FLUX_LOG_DIR="$PWD/.data/logs"
bun run dev
```

| Task | Command |
| --- | --- |
| Explore the workspaces | `bun run flux map` |
| Choose a build target | `bun run build` |
| Run quick checks | `bun run check -- quick` |
| Choose a test suite | `bun run test` |
| Check playback end to end | `bun run smoke:playback` |
| Check the phone app and bundle | `bun run build:check:mobile` |

### Where to work

| Area | Source | Guide |
| --- | --- | --- |
| Mac and Android phone apps | [apps/mobile](apps/mobile) | [Mobile development](apps/mobile/README.md) · [Mac migration](docs/migrations/MAC_MIGRATION.md) |
| TV app | [apps/tv](apps/tv) | [Testing](docs/TESTING.md) |
| Browser player | [apps/web](apps/web) | [Playback preparation](docs/PLAYBACK_PREPARATION.md) |
| Server and Mac menu bar app | [apps/server](apps/server) · [apps/server-macos](apps/server-macos) | [Server API](docs/API.md) |
| Shared clients and media libraries | [packages](packages) | [Architecture](docs/ARCHITECTURE.md) |
| Download site and user guide | [apps/landing](apps/landing) · [Download Worker](packages/itch-downloads) | [Live site](https://flux.swastik.workers.dev/) |

For the scripted demo, [the build challenge guide](docs/BUILD_CHALLENGE.md) walks through setup and browser playback with generated clips. You can leave your own library untouched.

## Release

Open a pull request against `main`. Validation checks the affected apps. After merge, the Release workflow builds and publishes changed packages on [GitHub Releases](https://github.com/Swastikdan/Flux/releases). Documentation and download site changes alone normally skip the app release.

- **Mac builds** run on GitHub first. If a runner is unavailable or the job is canceled, the workflow can run the same task on CircleCI. The latest release may carry forward a previous Mac DMG under its original version.
- **Android updates** ship as an APK or a compatible over-the-air update. The TV app checks for updates at startup. To check manually, open **Settings → Updates**.
- **Failed jobs** can reuse unchanged packages for the same version and build number for up to one day. Choose **Re-run failed jobs** in GitHub Actions if the source hasn't changed. Submit code fixes through a pull request.

### CI configuration

For Mac builds, connect an API-triggered CircleCI pipeline to [the CircleCI config](.circleci/config.yml). Set `CIRCLECI_TOKEN` as a GitHub Actions secret and `CIRCLECI_PROJECT_SLUG` and `CIRCLECI_PIPELINE_DEFINITION_ID` as repository variables. Set `FLUX_TMDB_TOKEN` in CircleCI to include the TMDB token in the Mac server.

The download Worker deploys from `main` with the GitHub Actions secrets `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` and `ITCH_API_KEY`. For local development, put `ITCH_API_KEY` in `apps/landing/.dev.vars`. Without it, the download cards link to GitHub Releases.

See [Testing](docs/TESTING.md) for focused checks and [the release workflow](.github/workflows/release.yml) for packaging and publication.

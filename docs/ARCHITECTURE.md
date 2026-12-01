# Architecture

How Flux's processes, data, auth, and playback fit together. For the HTTP contract, see `API.md`.

## Code entry points

| Area | Start here |
| --- | --- |
| Browser playback | The [watch route](../apps/web/src/routes/watch/$fileId.tsx) mounts the [browser player](../apps/web/src/components/player/browser-watch-player.tsx). Neighboring hooks handle live seeking, media recovery, subtitle cues, and episode navigation. |
| Web offline cache | [Asset prefetch](../apps/web/src/lib/asset-prefetch.ts) owns the fetch queue and cache budget. The [metadata index](../apps/web/src/lib/asset-prefetch-index.ts) stores asset sizes, access times, and the reconciliation timestamp. |
| Mobile playback | The [playback screen](../apps/mobile/src/features/player/playback-screen.tsx) coordinates the native player, source changes, and progress. [Components](../apps/mobile/src/features/player/components/) render controls and overlays. [Hooks](../apps/mobile/src/features/player/hooks/) handle track preferences, skip markers, gestures, and episode lists. |
| Mac player | [PlayerView](../apps/macos/src/app/mod.rs) holds app state. Playback, window rendering, setup, and the UI update loop live beside it. The [native bridge](../apps/macos/native/) contains separate playback and preview cores. [Shell pages](../apps/macos/src/shell_ui/mod.rs) and [settings pages](../apps/macos/src/settings_ui/mod.rs) are grouped by screen. |
| TV player | The [player screen](../apps/tv/app/src/main/java/app/flux/tv/ui/screens/Player.kt) owns the Media3 session and remote focus. [Controls](../apps/tv/app/src/main/java/app/flux/tv/ui/screens/PlayerControls.kt) render the transport and timeline. [Tracks](../apps/tv/app/src/main/java/app/flux/tv/ui/screens/PlayerTracks.kt) build and render audio and subtitle choices. |
| Server HTTP | [Route composition](../apps/server/src/routes/mod.rs) applies shared guards. The auth, admin, catalog, media, and sync modules register their endpoints. The [TLS listener](../apps/server/src/tls.rs) delegates certificate loading to its [certificate module](../apps/server/src/tls/certificate.rs). |
| Server background work | The [scanner](../apps/server/src/scan/mod.rs) schedules catalog scans. The [optimizer](../apps/server/src/optimize/mod.rs) prepares media for playback, and [trickplay](../apps/server/src/trickplay/mod.rs) generates scrub-preview sprites. |
| Local library | [LocalLibrary](../packages/local-library/src/library.ts) owns mutations, scanning, and persistence. [Catalog views](../packages/local-library/src/catalog-view.ts) project cards and title details from a shared snapshot. |
| Hosted Flux Sync | The [worker router](../services/sync/src/index.ts) dispatches to handlers for record sync, device linking, account management, and the Clerk proxy. |

## System overview

```text
┌─────────────┐     ┌──────────────────────────────┐     ┌────────────────┐
│ media       │     │        FLUX SERVER          │     │  clients       │
│ folders     │     │  (Rust/tokio process +       │     │                │
│             │     │   FFmpeg child processes)    │     │  web UI (SPA)  │
│ .mkv/.mp4/  │────▶│                              │────▶│  Mac app       │
│ .avi …      │     │  scanner → SQLite catalog    │     │  (Rust + mpv)  │
└─────────────┘     │  TMDB matcher + hydration    │     │  LAN browser   │
                    │  optimizer (remux/transcode) │     └────────────────┘
                    │  trickplay generator         │
                    │  Axum API + static web UI    │     ┌────────────────┐
                    │  pairing auth (Bearer/cookie)│     │ mobile         │
                    └──────────────────────────────┘     │ device DB and  │
                                                         │ server access  │
                                                         └────────────────┘
```

- The **server** (`apps/server`) is one Rust process (axum + tokio + SQLite) serving the API and the built web UI. Media probing runs `ffprobe`/`ffmpeg` as child processes so HTTP stays responsive.
- The **web UI** (`apps/web`) is a static single-file build embedded into (and served by) the server. In development, Vite serves the web UI and proxies `/api/*` to the server.
- The **Mac app** (`apps/macos`) is a native Rust app (GPUI + libmpv) that plays local folders directly and can also connect to a Flux server as a client.
- The **mobile app** (`apps/mobile`) has its own on-device SQLite library and can also connect to a Flux Server.

## Process model (server)

Boot order (`apps/server/src/main.rs`): migrations (`src/db.rs`, embedded `migrations/`) → config (`src/config.rs`, `FLUX_DATA_DIR/config.json`) → HTTP (`src/routes/`) → background jobs (unprobed-file scan, periodic rescans, artwork pre-cache, logo/certification backfills).

| Process | Entry | Job |
| --- | --- | --- |
| Server | `src/main.rs` and `src/routes/mod.rs` | HTTP API, static UI, scheduled scans and backfills |
| Media jobs | `src/media.rs`, `src/subtitles.rs` | `ffprobe` analysis and subtitle extraction |
| Preparation workers | `src/optimize/`, `src/trickplay/` | Remux, audio and full transcodes, and trickplay sprites |

State lives in SQLite (`FLUX_DATA_DIR`, see `src/paths.rs`). Prepared MP4s live in the server data directory. Config is a JSON file read/written atomically (`src/config.rs`). The settings API returns the redacted configuration.

Two listeners exist when LAN is enabled (`bindAddress: "0.0.0.0"`): loopback cleartext HTTP on `PORT` (default `8765`) plus an HTTPS listener on the configured port (default `PORT+1`). The HTTPS listener uses a generated LAN certificate or the configured certificate (`src/tls.rs`) and advertises over mDNS (`src/discovery.rs`).

## Auth model

1. First run: owner account is created in the local UI (`/setup`).
2. Owner creates a short-lived pairing code in device settings (`src/routes/auth/`).
3. Client sends `POST /api/auth/pair { code, name }` → receives a long-lived Bearer `token` + stable `serverId`.
4. API/artwork/subtitle/stream requests carry `Authorization: Bearer <token>`.
5. Browser `<video>` elements can't set headers, so browser playback uses an HttpOnly session cookie minted at login instead. Native tokens are never stored by the browser client.

Guards: `src/access.rs` (viewer/admin access rules), `src/auth.rs` (Bearer/session verification), applied in `src/routes/mod.rs`. Cross-origin browser access additionally requires an exact origin in `FLUX_ALLOWED_ORIGINS` and a browser that accepts the server cert + cross-site cookie. Clients should pin `serverId` from `GET /api/server/status` after pairing and warn on mismatch.

## Playback pipeline

```text
GET /api/play/:fileId ──► manifest: path, resume, versions, chapters,
                          audio/subs tracks, trickplay URLs
        │
        ├─ direct play (browser-can-play) ──► GET /api/stream/:fileId (byte ranges)
        ├─ prepared MP4 (remux/audio/full) ──► optimizer queue ──► cache ──► stream
        ├─ live remux/transcode ──► FFmpeg ──► fragmented MP4
        ├─ subtitles ──► GET /api/subtitles/:fileId[/:track] (WebVTT; embedded + sidecar)
        ├─ scrub previews ──► trickplay VTT + JPEG sprites (src/trickplay/)
        ├─ skip ──► community intro/recap/credits markers (src/skip_segments.rs, opt-in)
        └─ progress ──► POST /api/progress
```

Key rules (see `API.md`, `PLAYBACK_PREPARATION.md`):

- Browser playback requests queue preparation for incompatible files. The preparation worker runs one job at a time.
- `GET /api/stream/:fileId/remux` and `/transcode` stream live fragmented MP4. The transcode endpoint accepts a lower quality tier, and both accept a start position for seeking.
- Downloads (`GET /api/download/:fileId`) serve the existing source with `HEAD`/range support for native resume; the client owns storage and progress.

## Data model (SQLite)

Core tables (see `src/db.rs` + `src/migrations/`):

- `items` — movies, series, seasons, episodes (kind, parent links, match status, TMDB ids, flags: watchlist/favorite/hidden/rating).
- `media_files` — probed files (path, container, video/audio codecs, analysis status, preparation state).
- `artwork` — posters/backdrops/logos/stills per item (TMDB URLs + local cache state).
- `subtitles` / sidecar rows — embedded + external tracks surfaced as WebVTT.
- `watch_progress`, `history` — resume positions and watched entries per user.
- `collections`, `devices`/`tokens`, `skip_segments`, `tmdb_cache` — user collections, paired-device credentials, community markers, TMDB response cache.

Search runs on SQLite FTS5 with a `LIKE` fallback (`src/search.rs`). Matching is TMDB-first with a manual-override path (`src/matcher.rs`, `src/routes/matching.rs`, `src/hydrate.rs`).

## Mobile catalog sources

For the on-device library, Storage Access folders → on-device `flux-library.db` (`packages/local-library` owns indexing/metadata/skip contracts; `src/core/library` adapts them to Expo SQLite) → expo-video playback of original URIs. Filename parsing, subtitle result normalization and language labels come from `packages/media-core`, which the Rust server and macOS app consume through the same rules file. TMDB artwork/metadata and IntroDB skip markers are cached enrichments that work offline after first fetch.

The [server catalog adapter](../apps/mobile/src/core/server/server-catalog.ts) provides the same catalog interface for connected Flux Servers. Mobile uses `@/` for its own source and workspace package names for shared code.

# Flux Server (Rust)

The Flux backend. It replaces the Bun server, which now lives in `legacy/server`. It keeps the same
HTTP API, data folder, `config.json` and SQLite database (migrations in
`migrations/` are shared and applied the same way), and serves the same
browser UI from `dist/web`.

## Run

```sh
bun run build:web
bun run dev            # Rust server (data in /tmp/flux-dev) + Vite web UI
bun run dev:server     # builds the web UI and serves it on :8765
```

`PORT`, `FLUX_DATA_DIR`, `FLUX_LOG_DIR`, `FLUX_LOG_LEVEL`, `FLUX_WEB_DIR`,
`FLUX_FFMPEG`, `FLUX_NO_UI` / `--no-ui` and `--dev-admin` behave as they do in
the Bun server. ffprobe is found beside `FLUX_FFMPEG`, in
`FLUX_RESOURCES_DIR/bin`, beside the executable, or on `PATH`.

When Settings enables LAN access, Flux keeps HTTP on loopback and serves HTTPS
on `FLUX_LAN_PORT` (the HTTP port plus one by default). It advertises
`_flux._tcp.local.` over Bonjour. Set `FLUX_LOCAL_ONLY` to disable the LAN
listener. To supply a certificate, set both `FLUX_TLS_CERT` and `FLUX_TLS_KEY`.
Otherwise Flux generates and reuses the certificate and key in the data
directory. See the [LAN setup guide](../../docs/SERVER_SETUP.md#lan-access-and-pairing).

## Check

```sh
bun run test:server       # cargo test --release
bun run smoke:playback    # builds this server and runs the playback check
```

## Port status

The Rust server implements all legacy API routes.

- Boot, config, data/log paths, JSON-lines log with rotation, migrations with
  pre-migration snapshots, server identity
- Auth: owner setup, password login (argon2id, compatible with existing
  hashes), pairing codes, device tokens and cookies, devices, users, access
  rules, rate limits, HTTPS-required and access guards, CORS
- LAN access: HTTPS, generated or supplied certificates, certificate fingerprint
  and download, Bonjour discovery
- Libraries, scanner (walk, ffprobe, movie/series/season/episode items, local
  sidecar art, NFO ids, pruning), scan SSE progress, folder browser, settings
- Catalog: home rows, library grid with filters, title detail, search (FTS5),
  history, watch progress and played state, item flags, title deletion, custom and
  TMDB collections, similar titles, and person filmography
- Playback: play manifest, playability, byte-range streaming of prepared or
  original files, native original stream, downloads, playback sessions,
  playback diagnostics
- TMDB: cached and throttled client, matcher (Jaro-Winkler, year, runtime and
  popularity scoring with the same thresholds), metadata hydration for movies,
  series, seasons and episodes, logos, cast, trailers, certifications,
  backfills, review queue, TMDB search/preview, manual locked matches, refresh
- Artwork: local original cache (`local_artwork`), resized derivatives,
  `/api/images`, people photos, background pre-caching, storage stats
- Preparation: remux/transcode queue with playback preemption, progress and
  ETA, VideoToolbox with software fallback on macOS, duration verification,
  per-language audio copies, media-folder storage, replace-original with
  Trash, cache cap, cancel/resume/run/clear
- Subtitles: embedded text tracks to WebVTT via FFmpeg (cached), sidecar
  `.srt`/`.vtt`, OpenSubtitles search and download
- Trickplay: background sprite generation, WebVTT cues and queue controls
- Skip markers: opt-in IntroDB lookup and SQLite cache for intro, recap and outro
- Maintenance: filtered logs, SSE log tail, crash reports and local database reset

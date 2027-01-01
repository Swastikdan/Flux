# Browser playback conversion

Flux streams compatible files directly. When the browser needs a compatible
MP4, Flux sends playable fragments as FFmpeg produces them. Playback can start
as soon as the browser has buffered the first fragments.

The macOS app uses mpv to play local files directly and streams original
files from Flux Server. The conversion and preparation settings apply to
browser playback.

- **Remux** copies compatible video and audio into an MP4.
- **Audio conversion** keeps compatible video and converts the audio to AAC.
- **Video conversion** encodes video as H.264. Compatible AAC or MP3 audio is
  copied as-is. Other audio is converted to AAC.

A browser can request a different audio track during playback. Live conversion
uses the selected track and can restart at a new position when you seek. On
macOS, video encoding tries VideoToolbox first and falls back to software if
it cannot start. Original media stays intact.

## Opt-in preparation and cache

Turn on **Prepare before playing** in **Settings → Maintenance → Playback
cache** to wait for a compatible MP4 before starting playback. Flux prepares
the selected audio track when needed. Both playback modes reuse compatible
copies already in the cache.

Prepared copies are stored in `FLUX_DATA_DIR/optimized`, which defaults to
`~/Library/Application Support/Flux/optimized` on macOS. Scans and server
restarts leave conversion idle.

The cache target defaults to 10 GiB. After preparation, Flux evicts older copies
as needed. Active titles and the just-prepared copy can temporarily put storage
above the target. Change the target or select **Clear Cache** under **Settings
→ Maintenance → Playback cache**. Clear Cache also removes tracked copies made
beside media by older versions. Original media is preserved.

The server prepares one playback copy at a time. On macOS, video encoding
tries VideoToolbox first. The software fallback uses multiple threads on
multicore machines. Set `FLUX_ENCODE_THREADS` (1–16) to override the software
encoder's thread count. Progress appears in the player and in
`GET /api/server/status`.

Viewers can also pick a lower quality (1080p, 720p, 480p or 360p, always
below the source) in the web player and in the Android app for server titles.
These are live, scaled conversions of the original.
`FLUX_MAX_LIVE_TRANSCODES` limits how many live video encodes run at once
(default one per three cores, 1–4). Each one gets an equal share of the
machine's cores.

Live video encodes are shared. While one runs, Flux keeps its output in
`FLUX_DATA_DIR/live`, so seeking back, replaying, or a second viewer of the same
file, audio track and quality does not encode it again. Players reuse it when
they start on an even second. The folder uses at most 2 GB or a tenth of the
free space, drops the least recently watched video first, and is emptied when
the server starts. Set `FLUX_LIVE_CACHE_MB` to change the limit; `0` turns disk
use off.

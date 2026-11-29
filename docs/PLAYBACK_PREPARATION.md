# On-demand playback preparation

Flux streams compatible files directly. If a browser needs a compatible MP4,
Flux prepares one when playback is requested:

- **Remux** copies compatible video and audio into an MP4.
- **Audio conversion** keeps compatible video and converts the audio to AAC.
- **Video conversion** encodes video as H.264. Compatible AAC or MP3 audio is
  copied as-is. Other audio is converted to AAC.

First playback starts when the MP4 is ready. Later plays reuse the cached copy.
A browser can request a different audio track during playback. Flux prepares a
copy for that track when needed. Preparation leaves all original media intact.

## Server cache

New copies are stored in `FLUX_DATA_DIR/optimized`, which defaults to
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

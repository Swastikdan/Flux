/// Playability classification and streaming (PRD 5.6, 5.8).
///
/// Scanner probe facts give a *likely* path; the browser's reported codec
/// capability refines it right before playback. Four outcomes:
/// - `direct`      — browser can decode, container is streamable, serve bytes.
/// - `remux`       — codecs are decodable but the container is not (MKV with
///                   H.264+AAC); copy packets into fragmented MP4.
/// - `transcode`   — codecs themselves are unsupported; re-encode on demand.
/// - `unsupported` — none of the above is reliable; never claim it will play.

/// `hls` is retained only for wire compatibility with the frozen player, which
/// can still report it in diagnostics; the server never emits it.
export type PlayPath = "direct" | "remux" | "transcode" | "hls" | "unsupported";
export interface BrowserCaps {
  videoCodecs: string[];   // e.g. ["avc1", "h264", "hevc", "vp9", "av1"]
  audioCodecs: string[];   // e.g. ["aac", "mp3", "flac", "opus", "ac3", "ec3", "dts"]
}

/** Conservative codec tables when a browser cannot report capabilities. */
const CONSERVATIVE_VIDEO = new Set(["h264", "avc", "avc1", "vp8", "vp9"]);
const CONSERVATIVE_AUDIO = new Set(["aac", "mp3", "opus", "vorbis", "flac"]);

/** MKV/AVI/TS cannot be served as-is; MP4/WebM/mov(mostly) can. */
const STREAMABLE_CONTAINERS = new Set(["mp4", "m4v", "webm", "mov", "mp4f"]);

export function isStreamableContainer(container: string | null): boolean {
  return STREAMABLE_CONTAINERS.has((container ?? "").toLowerCase().replace(/[^a-z0-9]/g, ""));
}

const CODEC_ALIASES: Record<string, string> = {
  aac: "aac", mp4a: "aac", mp3: "mp3", opus: "opus", vorbis: "vorbis",
  flac: "flac", ac3: "ac3", ac_3: "ac3", eac3: "ec3", e_ac3: "ec3", ec3: "ec3",
  dts: "dts", "dts-hd": "dts", truehd: "truehd", pcm: "pcm", alac: "alac",
  h264: "h264", avc: "h264", avc1: "h264", hevc: "hevc", h265: "hevc",
  vp8: "vp8", vp9: "vp9", av01: "av1", av1: "av1", theora: "theora",
};

export function canonicalCodec(codec: string | null | undefined): string | null {
  if (!codec) return null;
  const key = codec.toLowerCase().replace(/[^a-z0-9-]/g, "");
  if (key.startsWith("avc1") || key.startsWith("h264")) return "h264";
  if (key.startsWith("hevc") || key.startsWith("h265")) return "hevc";
  if (key.startsWith("av01") || key.startsWith("av1")) return "av1";
  if (key.startsWith("mp4a")) return "aac";
  if (key.startsWith("ec-3") || key.startsWith("ec3") || key.startsWith("eac3")) return "ec3";
  if (key.startsWith("ac-3") || key.startsWith("ac3")) return "ac3";
  return CODEC_ALIASES[key] ?? key;
}

function setOf(caps: BrowserCaps | null, kind: "video" | "audio"): Set<string> {
  if (!caps) return kind === "video" ? CONSERVATIVE_VIDEO : CONSERVATIVE_AUDIO;
  const reported = kind === "video" ? caps.videoCodecs : caps.audioCodecs;
  return new Set(reported.map((c) => canonicalCodec(c) ?? c.toLowerCase()));
}

export interface FileFacts {
  container: string | null;
  videoCodec: string | null;
  audioJson: string | null;
  subtitlesJson: string | null;
}

/** Adapter for a `media_files` row, so every caller classifies the same facts. */
export function rowPlayabilityFacts(row: {
  container?: unknown;
  video_codec?: unknown;
  audio_json?: unknown;
  subtitles_json?: unknown;
}): FileFacts {
  return {
    container: (row.container as string | null) ?? "",
    videoCodec: (row.video_codec as string | null) ?? null,
    audioJson: (row.audio_json as string | null) ?? "[]",
    subtitlesJson: (row.subtitles_json as string | null) ?? "[]",
  };
}

/**
 * Classify before playback, refining probe facts with the browser's report.
 * Reason strings are written for people, shown in the player status chip.
 */
export function classifyPlayability(
  facts: FileFacts,
  caps: BrowserCaps | null,
): { path: PlayPath; reason: string } {
  const container = (facts.container ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const video = canonicalCodec(facts.videoCodec);
  const audioTracks: Array<{ codec: string }> = facts.audioJson
    ? JSON.parse(facts.audioJson) : [];
  const audio = audioTracks.map((t) => canonicalCodec(t.codec));

  const videoOk = video !== null && setOf(caps, "video").has(video);
  const hasAudio = audio.length > 0;
  const primaryAudio = hasAudio ? audio[0]! : null;
  const audioWouldWork = primaryAudio !== null && setOf(caps, "audio").has(primaryAudio);

  if (!video) return { path: "unsupported", reason: "No video track was found in this file" };
  if (!videoOk) {
    const label = video === "hevc" ? "HEVC/H.265" : video === "av1" ? "AV1" : video.toUpperCase();
    return { path: "transcode", reason: `Your browser doesn't support ${label} video, so Flux will convert it while playing` };
  }
  if (hasAudio && !audioWouldWork) {
    const label = primaryAudio === "ac3" || primaryAudio === "ec3" ? "Dolby Digital" : primaryAudio?.toUpperCase();
    return { path: "transcode", reason: `Video plays directly, but the ${label} audio track needs conversion` };
  }
  if (isStreamableContainer(container)) {
    return { path: "direct", reason: "Plays directly in your browser" };
  }
  if (container === "mkv" || container === "matroska" || container === "avi" || container === "ts") {
    return { path: "remux", reason: `${container.toUpperCase()} works after repacking to MP4 — no re-encoding, it's nearly instant` };
  }
  return { path: "transcode", reason: `The ${facts.container ?? "source"} container isn't streamable, so Flux will transcode` };
}

/**
 * Video bitrate for a real re-encode.
 *
 * The owner plays locally and asked for source quality, so this never lowers
 * the resolution and never targets a bitrate below what the source used. A
 * codec change (HEVC → AVC) loses some efficiency, hence the headroom factor.
 * The cap only guards against pathological probe values.
 */
export function preferredVideoBitrate(height: number | null, sourceBitrate: number | null): number {
  const floor = !height
    ? 6_000_000
    : height > 1600 ? 20_000_000
      : height > 1000 ? 10_000_000
        : height > 600 ? 5_000_000
          : 2_500_000;
  const fromSource = sourceBitrate && sourceBitrate > 0
    ? Math.round(sourceBitrate * 1.6)
    : 0;
  return Math.min(60_000_000, Math.max(floor, fromSource));
}

/** Audio bitrate for a real re-encode; surround gets more room than stereo. */
export function preferredAudioBitrate(channels: number | null): number {
  return channels && channels > 2 ? 384_000 : 256_000;
}

/**
 * Content type for the *original* file, used by the native player. The browser
 * stream route only ever serves streamable containers or prepared MP4s; mpv
 * reads MKV and friends directly, so the container must be labelled honestly.
 */
export function mimeForContainer(container: string | null): string {
  const key = (container ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  switch (key) {
    case "mkv":
    case "matroska":
    case "webm":
      return key === "webm" ? "video/webm" : "video/x-matroska";
    case "avi":
      return "video/x-msvideo";
    case "ts":
    case "mpegts":
      return "video/mp2t";
    case "m2ts":
      return "video/mp2t";
    case "mov":
      return "video/quicktime";
    case "mp4":
    case "m4v":
    case "mp4f":
      return "video/mp4";
    case "flv":
      return "video/x-flv";
    case "wmv":
      return "video/x-ms-wmv";
    case "ogg":
    case "ogv":
      return "video/ogg";
    default:
      return "application/octet-stream";
  }
}

/** Compute a quick HTTP Range response for the watch player, backed by a lazy file slice. */export function rangeResponse(request: Request, file: Blob, size: number, mime = "video/mp4"): Promise<Response> {
  const range = request.headers.get("range");
  if (!range) {
    return Promise.resolve(new Response(request.method === "HEAD" ? null : file, {
      headers: { "Content-Length": String(size), "Accept-Ranges": "bytes", "Content-Type": mime },
    }));
  }
  const m = range.match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) {
    return Promise.resolve(new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${size}` },
    }));
  }
  let start: number;
  let end: number;
  if (!m[1]) {
    const suffixLength = Number(m[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0 || size <= 0) {
      return Promise.resolve(new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } }));
    }
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) {
    return Promise.resolve(new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${size}` },
    }));
  }
  const headers = {
    "Content-Type": mime,
    "Content-Length": String(end - start + 1),
    "Content-Range": `bytes ${start}-${end}/${size}`,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
  };
  return Promise.resolve(new Response(request.method === "HEAD" ? null : file.slice(start, end + 1), {
    status: 206,
    headers,
  }));
}

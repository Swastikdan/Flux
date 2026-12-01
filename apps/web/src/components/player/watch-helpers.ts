/// Small helpers for the browser player: per-series skip memory (so repeated
/// intro/recap/next-episode skips become automatic) and the diagnostics path.
import type { PlayPath } from "@flux/api-client";

const NEXT_SKIP_KEY = "flux:next-episode-skips:v1";
const SEGMENT_SKIP_KEY = "flux:segment-skips:v1";

function readSegmentSkips(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(SEGMENT_SKIP_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

export function segmentSkipCount(series: string, kind: "intro" | "recap"): number {
  if (typeof localStorage === "undefined") return 0;
  return readSegmentSkips()[`${series}:${kind}`] ?? 0;
}

export function rememberSegmentSkip(series: string, kind: "intro" | "recap" | "outro"): void {
  if (typeof localStorage === "undefined") return;
  const skips = readSegmentSkips();
  const key = `${series}:${kind}`;
  skips[key] = (skips[key] ?? 0) + 1;
  localStorage.setItem(SEGMENT_SKIP_KEY, JSON.stringify(skips));
}


/** Playback path for diagnostics; `unsupported` never reaches the element. */
export function diagnosticPlaybackPath(path: PlayPath | null): Exclude<PlayPath, "unsupported"> | undefined {
  return path && path !== "unsupported" ? path : undefined;
}

function readNextSkips(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(NEXT_SKIP_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

export function getNextSkipCount(series: string): number {
  if (typeof localStorage === "undefined") return 0;
  return readNextSkips()[series] ?? 0;
}

export function rememberNextSkip(series: string): void {
  if (typeof localStorage === "undefined") return;
  const skips = readNextSkips();
  skips[series] = (skips[series] ?? 0) + 1;
  localStorage.setItem(NEXT_SKIP_KEY, JSON.stringify(skips));
}

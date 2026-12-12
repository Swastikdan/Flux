/// Small helpers for the browser player: per-series skip memory (so repeated
/// intro/recap/next-episode skips become automatic) and the diagnostics path.
import {
  applySkipBehavior,
  AUTO_SKIP_THRESHOLD,
  type LearnedSkipKind,
  type PlayPath,
  type SkipBehaviorAction,
  type SkipBehaviorState,
} from "@flux/api-client";

const NEXT_SKIP_KEY = "flux:next-episode-skips:v1";
const SEGMENT_SKIP_KEY = "flux:segment-skips:v1";

type StoredSegmentBehavior = number | SkipBehaviorState;

function readSegmentSkips(): Record<string, StoredSegmentBehavior> {
  try {
    return JSON.parse(localStorage.getItem(SEGMENT_SKIP_KEY) ?? "{}") as Record<
      string,
      StoredSegmentBehavior
    >;
  } catch {
    return {};
  }
}

export function getLocalSkipBehavior(series: string, kind: LearnedSkipKind): SkipBehaviorState {
  if (typeof localStorage === "undefined" || !series) {
    return { skipCount: 0, watchCount: 0, autoSkip: false };
  }
  const entry = readSegmentSkips()[`${series}:${kind}`];
  if (typeof entry === "number") {
    const skipCount = Math.max(0, Math.min(4, Math.floor(entry)));
    return { skipCount, watchCount: 0, autoSkip: skipCount >= AUTO_SKIP_THRESHOLD };
  }
  if (entry && typeof entry === "object") {
    const skipCount = Math.max(0, Math.min(4, Math.floor(entry.skipCount ?? 0)));
    const watchCount = Math.max(0, Math.floor(entry.watchCount ?? 0));
    return { skipCount, watchCount, autoSkip: skipCount >= AUTO_SKIP_THRESHOLD };
  }
  return { skipCount: 0, watchCount: 0, autoSkip: false };
}

export function saveLocalSkipBehavior(
  series: string,
  kind: LearnedSkipKind,
  state: SkipBehaviorState,
): void {
  if (typeof localStorage === "undefined" || !series) return;
  const skips = readSegmentSkips();
  skips[`${series}:${kind}`] = state;
  localStorage.setItem(SEGMENT_SKIP_KEY, JSON.stringify(skips));
}

export function recordLocalSkipBehavior(
  series: string,
  kind: LearnedSkipKind,
  action: SkipBehaviorAction,
): SkipBehaviorState {
  const next = applySkipBehavior(getLocalSkipBehavior(series, kind), action);
  saveLocalSkipBehavior(series, kind, next);
  return next;
}

/** Playback path for diagnostics; `unsupported` never reaches the element. */
export function diagnosticPlaybackPath(
  path: PlayPath | null,
): Exclude<PlayPath, "unsupported"> | undefined {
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

export type SkipMarkerKind = "intro" | "recap" | "outro";
export type SkipMarkers = Record<SkipMarkerKind, { start: number; end: number } | null>;

/** Validate community markers against their kind and the actual local runtime. */
export function validatedSkipMarkers(data: unknown, duration: number | null = null): SkipMarkers {
  const result: SkipMarkers = { intro: null, recap: null, outro: null };
  if (typeof data !== "object" || data === null) return result;
  const segments: Partial<Record<keyof SkipMarkers, unknown>> = data;
  for (const kind of ["intro", "recap", "outro"] as const) {
    const value = segments[kind];
    if (typeof value !== "object" || value === null) continue;
    const marker: Partial<Record<"start" | "start_sec" | "start_ms" | "end" | "end_sec" | "end_ms", unknown>> = value;
    const start = typeof marker.start === "number" ? marker.start : typeof marker.start_sec === "number" ? marker.start_sec : typeof marker.start_ms === "number" ? marker.start_ms / 1000 : NaN;
    let end = typeof marker.end === "number" ? marker.end : typeof marker.end_sec === "number" ? marker.end_sec : typeof marker.end_ms === "number" ? marker.end_ms / 1000 : NaN;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) continue;
    if (duration && (start >= duration || end > duration + 15)) continue;
    if (duration) end = Math.min(end, duration);
    const length = end - start;
    if (length < 5 || length > (kind === "outro" ? 1800 : 600)) continue;
    if (kind === "intro" && start > 1200 || kind === "recap" && start > 900
      || kind === "outro" && start < (duration ? Math.min(duration / 2, 600) : 600)) continue;
    result[kind] = { start, end };
  }
  return result;
}

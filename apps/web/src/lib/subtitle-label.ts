import type { SubtitleTrack } from "@flux/api-client/contracts/playback";
import { cleanSubtitleName, mediaLanguageName } from "@flux/media-text";

export { cleanSubtitleName, subtitleTrackLabel } from "@flux/media-text";

/** Only number otherwise indistinguishable tracks, in their original playback order. */
export function subtitleMenuLabels(tracks: SubtitleTrack[]) {
  const counts = new Map<string, number>();
  return tracks.map((track) => {
    const language = mediaLanguageName(track.language);
    const title = cleanSubtitleName(track.title);
    const generic = /^(?:embedded|subtitle|track|sub)\s*#?\d+$|\.(org|com|net|tv|io)\b/i.test(
      title,
    );
    const name = !generic && title.toLowerCase() !== track.language?.toLowerCase() ? title : "";
    const primary = language || name || "Unknown language";
    const flags = track.title.match(/\b(?:forced|sdh|cc|commentary)\b/gi) ?? [];
    const format = track.codec?.replace(/^subrip$/i, "SRT").toUpperCase();
    const detail = [
      name && !name.toLowerCase().includes(primary.toLowerCase()) && name,
      ...flags.filter((flag) => !primary.toLowerCase().includes(flag.toLowerCase())),
      track.kind === "sidecar" && "External",
      track.kind === "downloaded" && "Downloaded",
      format,
      track.isDefault && "Default",
    ].filter(Boolean);
    const label = [primary, ...detail].join(" · ");
    const count = (counts.get(label) ?? 0) + 1;
    counts.set(label, count);
    return count === 1 ? label : `${label} · Variant ${count}`;
  });
}

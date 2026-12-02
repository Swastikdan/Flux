/**
 * Source and display helpers for the local playback screen.
 */
import type { Playability } from "@/core/library/catalog-api";

/** What the player should load; a new object (or `revision`) reloads it. */
export interface SourceChoice {
  path: string;
  audio: number;
  start: number;
  maxHeight?: number;
  uri?: string;
  autoplay?: boolean;
  revision: number;
  /** Flux Server quality tier (`"720"`) while `uri` is a live scaled stream. */
  quality?: string;
  /** Source seconds where `uri` starts; live streams restart at each seek. */
  offset?: number;
}

/**
 * The chrome's title: `S1:E2 "Name"` for episodes (with any leading episode
 * code stripped from the subtitle), otherwise the title itself.
 */
export function playbackChromeTitle(manifest: Playability) {
  if (manifest.seasonNumber != null && manifest.episodeNumber != null) {
    const cleaned = (manifest.subtitle || "")
      .replace(
        /^(?:S\d+[\s._-]*E\d+|Season\s*\d+\s*Episode\s*\d+|Episode\s*\d+)\s*[:·._-]?\s*/i,
        "",
      )
      .trim();
    return `S${manifest.seasonNumber}:E${manifest.episodeNumber}${
      cleaned ? ` "${cleaned}"` : ""
    }`;
  }
  return manifest.title || "Flux";
}

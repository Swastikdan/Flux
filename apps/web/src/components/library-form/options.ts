/// Static choices and pure helpers for the library wizard: media types,
/// default names, metadata languages, folder shortcuts, and path crumbs.
import { Film, FolderOpen, HardDrive, Home, Tv } from "@keyline-icons/react";

export type MediaType = "movies" | "tv";

export const MEDIA_TYPES: Array<{
  value: MediaType;
  title: string;
  description: string;
  detail: string;
  icon: typeof Film;
}> = [
  {
    value: "movies",
    title: "Movies",
    description: "Feature films, documentaries, and concert films.",
    detail: "Poster wall and single-file playback",
    icon: Film,
  },
  {
    value: "tv",
    title: "TV shows",
    description: "Series with seasons and episodes.",
    detail: "Season grouping and next-episode tracking",
    icon: Tv,
  },
];

export const DEFAULT_NAMES: Record<MediaType, string> = {
  movies: "Movies",
  tv: "TV Shows",
};

export const TYPE_LABEL: Record<MediaType, string> = {
  movies: "Movies",
  tv: "TV shows",
};

export const LANGUAGE_OPTIONS = [
  ["en-US", "English (US)"],
  ["en-GB", "English (UK)"],
  ["hi-IN", "Hindi (India)"],
  ["ja-JP", "Japanese"],
  ["ko-KR", "Korean"],
  ["fr-FR", "French"],
  ["es-ES", "Spanish"],
  ["de-DE", "German"],
  ["pt-BR", "Portuguese (Brazil)"],
] as const;

export const SHORTCUTS = [
  { label: "Home", path: "~", icon: Home },
  { label: "Movies", path: "~/Movies", icon: Film },
  { label: "TV", path: "~/TV", icon: Tv },
  { label: "Downloads", path: "~/Downloads", icon: HardDrive },
  { label: "Desktop", path: "~/Desktop", icon: FolderOpen },
  { label: "Volumes", path: "/Volumes", icon: HardDrive },
];

export function isMediaType(value: string | null | undefined): value is MediaType {
  return value === "movies" || value === "tv";
}

/** Split an absolute or home-relative path into clickable browser crumbs. */
export function pathCrumbs(raw: string): Array<{ label: string; path: string }> {
  if (!raw) return [];
  if (raw === "~") return [{ label: "Home", path: "~" }];
  if (raw.startsWith("~/")) {
    const parts = raw.slice(2).split("/").filter(Boolean);
    const crumbs = [{ label: "Home", path: "~" }];
    let cursor = "~";
    for (const part of parts) {
      cursor += `/${part}`;
      crumbs.push({ label: part, path: cursor });
    }
    return crumbs;
  }
  const parts = raw.split("/").filter(Boolean);
  const crumbs = [{ label: "Computer", path: "/" }];
  let cursor = "";
  for (const part of parts) {
    cursor += `/${part}`;
    crumbs.push({ label: part, path: cursor });
  }
  return crumbs;
}

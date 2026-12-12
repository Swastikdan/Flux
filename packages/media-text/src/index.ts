// Shared display text for media tracks.
//
// The web player and the Android app both turn ffprobe language codes and
// subtitle titles into the same labels. The language map and tag matching
// live in `@flux/media-core`, which the server and macOS app also read from
// `spec/media.json`.

import {
  findLanguageTrack,
  languageIdentity,
  languageNames,
  languageOptions,
  languageTag,
  mediaLanguageName,
  sidecarLanguage,
} from "@flux/media-core";

export { findLanguageTrack, languageIdentity, languageNames, languageTag, mediaLanguageName };

export const mediaLanguageOptions = languageOptions;
export const subtitleFilenameLanguage = sidecarLanguage;

const TECHNICAL_SUBTITLE_TOKENS = new Set([
  "subrip",
  "srt",
  "vtt",
  "webvtt",
  "ass",
  "ssa",
  "mov_text",
  "text",
  "default",
  "forced",
  "sdh",
  "cc",
  "embedded",
  "sidecar",
  "external",
]);

/** Remove codec/format clutter such as `(subrip, Default)` from a track title. */
export function cleanSubtitleName(title: string | null | undefined): string {
  return (title ?? "")
    .replace(/\s*\(([^)]*)\)/g, (whole, inner: string) => {
      const tokens = inner
        .split(",")
        .map((token) => token.trim().toLowerCase())
        .filter(Boolean);
      return tokens.length > 0 && tokens.every((token) => TECHNICAL_SUBTITLE_TOKENS.has(token))
        ? ""
        : whole;
    })
    .replace(/\s{2,}/g, " ")
    .replace(/\s*[-–—]\s*$/, "")
    .trim();
}

/** `MoviesMod.org (subrip, Default)` + `gre` → `MoviesMod.org · Greek`. */
export function subtitleTrackLabel(track: {
  title?: string | null;
  language?: string | null;
}): string {
  const language = mediaLanguageName(track.language);
  const name = cleanSubtitleName(track.title);
  const titleIsCode = Boolean(name) && name.toLowerCase() === (track.language ?? "").toLowerCase();
  const displayName = name && !titleIsCode ? name : (language ?? name ?? "Subtitle");
  if (!language || language.toLowerCase() === displayName.toLowerCase()) return displayName;
  return `${displayName} · ${language}`;
}
